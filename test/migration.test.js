'use strict';
// Builds a site exactly as HemWeb CMS 1.0.0 left it, then starts the current CMS on it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, tmpDir } = require('./helpers');
const CURRENT_VERSION = require('../src/core/config').CMS_VERSION;
const CURRENT_VERSION_RE = CURRENT_VERSION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function makeSite(version, seedFn) {
  const dataDir = tmpDir('old');
  // run the real migration history up to `version`, in a child process so config picks up DATA_DIR
  const script = `
    process.env.DATA_DIR = ${JSON.stringify(dataDir)};
    process.env.HEMWEB_VERSION_OVERRIDE = ${JSON.stringify(version)};
    const db = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'core', 'db'))});
    const migrator = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'core', 'migrator'))});
    const modules = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'core', 'modules'))});
    const all = [...require(${JSON.stringify(path.join(__dirname, '..', 'src', 'migrations'))}), ...modules.migrations()];
    const d = db.open();
    migrator.migrate(d, all, { target: ${JSON.stringify(version)} });
    (${seedFn.toString()})(d);
    db.close();`;
  require('child_process').execFileSync(process.execPath, ['-e', script], { stdio: 'inherit' });
  return dataDir;
}

test('a 1.0.0 site (old content format, old roles) is backed up and migrated to the current version', async () => {
  const dataDir = makeSite('1.0.0', (d) => {
    // content exactly as 1.0.0 stored it: flat blocks without ids, "text" blocks, hero.subtitle/button_text
    const content = JSON.stringify([
      { type: 'hero', title: 'Old site', subtitle: 'Made with 1.0', button_text: 'Contact', button_url: '/contact' },
      { type: 'text', html: '<p>Hello from <strong>1.0.0</strong></p>' },
      { type: 'cards', title: 'Services', items: [{ title: 'A', text: 'aa' }] },
    ]);
    const home = d.prepare("INSERT INTO pages (slug, title, status, content) VALUES ('home','Home','published',?)").run(content).lastInsertRowid;
    d.prepare("INSERT INTO pages (parent_id, slug, title, status, content) VALUES (?, 'about','About','draft','[]')").run(home);
    d.prepare("INSERT INTO fixed_blocks (key, name, content) VALUES ('footer','Footer',?)").run(JSON.stringify([{ type: 'text', html: '<p>Old footer</p>' }]));
    d.prepare("INSERT INTO settings (key, value) VALUES ('site', ?)").run(JSON.stringify({ name: 'Old site', home_page_id: home, theme: 'hemweb' }));
    d.prepare("INSERT INTO roles (name, permissions) VALUES ('Writer', '[\"content.edit\"]')").run();
  });
  const meta0 = new (require('../src/core/sqlite'))(path.join(dataDir, 'cms.sqlite'), { readonly: true });
  assert.equal(meta0.prepare("SELECT value FROM meta WHERE key='cms_version'").get().value, '1.0.0');
  meta0.close();

  const srv = await startServer({ HEMWEB_NO_SEED: '1' }, { dataDir });
  try {
    assert.match(srv.log(), new RegExp(`Upgraded site from 1\\.0\\.0 to ${CURRENT_VERSION_RE} \\(\\d+ migrations\\)`));
    // a backup of the 1.0.0 database was made before migrating
    const backups = fs.readdirSync(path.join(dataDir, 'backups'));
    assert.ok(backups.some(f => new RegExp(`^cms-1\\.0\\.0-to-${CURRENT_VERSION_RE}-`).test(f)), backups.join());

    const c = client(srv.base); await c.login();
    const sys = (await c.get('/admin/api/system')).json;
    assert.equal(sys.siteVersion, CURRENT_VERSION); assert.equal(sys.createdWith, '1.0.0'); assert.equal(sys.pending.length, 0);

    // content converted to the new block format
    const pages = (await c.get('/admin/api/pages')).json.tree;
    const home = (await c.get('/admin/api/pages/' + pages[0].id)).json.page;
    assert.deepEqual(home.draft.map(b => b.type), ['hero', 'richtext', 'cards']);
    assert.ok(home.draft.every(b => /^[a-f0-9]{12}$/.test(b.id)));
    assert.equal(home.draft[0].data.lead, 'Made with 1.0');
    assert.deepEqual(home.draft[0].data.button, { label: 'Contact', url: '/contact' });
    assert.equal(home.status, 'published'); assert.ok(!home.has_changes);
    assert.equal(pages[0].children[0].path, '/about');

    // old role names became granular permissions
    const writer = (await c.get('/admin/api/roles')).json.roles.find(r => r.name === 'Writer');
    for (const p of ['pages.view', 'pages.edit', 'nav.manage', 'blocks.manage', 'media.manage']) assert.ok(writer.permissions.includes(p), p);

    // modules added after 1.0.0 were installed (shop, mail templates, analytics, login providers)
    assert.ok((await c.get('/admin/api/mail/templates')).json.templates.length >= 4);
    assert.equal((await c.get('/admin/api/shop/products')).status, 200);
    assert.equal((await c.get('/admin/api/analytics/summary')).status, 200);

    // the public site renders the migrated content, including the migrated fixed footer
    const html = (await c.get('/')).text;
    assert.match(html, /Old site/); assert.match(html, /Hello from <strong>1\.0\.0<\/strong>/); assert.match(html, /Old footer/);
  } finally { await srv.stop(); }
});

test('a 1.2.0 site gets only the migrations through the current CMS version', async () => {
  const dataDir = makeSite('1.2.0', (d) => {
    d.prepare("INSERT INTO pages (slug, title, status, draft, published) VALUES ('home','Home','published','[]','[]')").run();
  });
  const srv = await startServer({ HEMWEB_NO_SEED: '1' }, { dataDir });
  try {
    assert.match(srv.log(), new RegExp(`Upgraded site from 1\\.2\\.0 to ${CURRENT_VERSION_RE} \\(\\d+ migrations\\)`));
  } finally { await srv.stop(); }
});

test('a database written by a newer CMS is refused (no silent downgrade)', async () => {
  const dataDir = makeSite('1.3.0', (d) => { d.prepare("UPDATE meta SET value = '9.0.0' WHERE key = 'cms_version'").run(); });
  await assert.rejects(startServer({ HEMWEB_NO_SEED: '1' }, { dataDir }), /newer than this CMS/);
});
