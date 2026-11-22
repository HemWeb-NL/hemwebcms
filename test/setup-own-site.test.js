'use strict';
// A site project that sets itself up on the first start (its own theme, menus, pages and modules, like the Mo Pai
// Archive): the setup wizard only makes the administrator and fills in the site's details and mail. The theme, the
// modules, the pages and the menus stay as the site made them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, tmpDir } = require('./helpers');

test('the wizard keeps the look, modules and pages of a site that set itself up', async () => {
  const site = tmpDir('site-own-setup');
  fs.mkdirSync(path.join(site, 'themes', 'archief'), { recursive: true });
  fs.mkdirSync(path.join(site, 'modules', 'archief'), { recursive: true });
  fs.writeFileSync(path.join(site, 'package.json'), JSON.stringify({ name: 'archief', private: true, version: '1.0.0' }));
  fs.writeFileSync(path.join(site, 'themes', 'archief', 'theme.js'),
    "module.exports = { name: 'Archief', layout: (c) => '<!doctype html><html><body class=\"archief-look\">' + c.content + '</body></html>' };\n");
  // the site's module: on the first start it chooses its theme, a page and its modules (as mopai_001_site does)
  fs.writeFileSync(path.join(site, 'modules', 'archief', 'index.js'), `
module.exports = { id: 'archief', name: 'Archief', description: 'test site', migrations: [{
  id: 'archief_001_site', version: '1.12.0', order: 900, description: 'the site sets itself up',
  up(d) {
    const put = (k, v) => d.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v));
    const page = JSON.stringify([{ id: 'b1', type: 'richtext', data: { html: '<p>Het archief</p>' } }]);
    const id = d.prepare("INSERT INTO pages (slug, title, status, draft, published, published_at) VALUES ('home','Archief','published',?,?,datetime('now'))").run(page, page).lastInsertRowid;
    put('site', { name: 'Het Archief', tagline: 'Alles wat er is', language: 'nl', theme: 'archief', home_page_id: id, footer_note: 'eigen instelling' });
    put('modules_disabled', ['newsletter', 'analytics']);
  } }] };
`);
  const srv = await startServer({ HEMWEB_ROOT: site, DATA_DIR: path.join(site, 'data'), ADMIN_EMAIL: '', ADMIN_PASSWORD: '' }, { dataDir: path.join(site, 'data') });
  try {
    const anon = client(srv.base);
    const status = (await anon.get('/admin/api/setup/status')).json;
    assert.equal(status.needed, true);
    assert.equal(status.site.theme, 'archief', 'the wizard hears the site set itself up');
    assert.equal(status.site.name, 'Het Archief');

    // what the wizard sends; theme, content, modules and a kind of site are ignored for such a site
    const r = await anon.post('/admin/api/setup/finish', {
      admin: { name: 'Beheerder', email: 'beheer@example.com', hash: await anon.hash('Archief-wachtwoord-77') },
      site: { name: 'Het Archief', email: 'info@example.com', phone: '015 123 45 67', language: 'en' },
      theme_preset: 'red', content: 'example', modules: { newsletter: true, analytics: true, shop: false }, mail: { transport: 'log' },
      analytics: { builtin: true }, plan: { kind: 'blog' },
    });
    assert.equal(r.status, 200, r.text);
    anon.csrf = r.json.csrf;
    const st = (await anon.get('/admin/api/settings')).json;
    assert.equal(st.site.theme, 'archief', 'the site keeps its own theme');
    assert.equal(st.site.footer_note, 'eigen instelling', 'and its own settings');
    assert.equal(st.site.language, 'nl', 'and its language');
    assert.equal(st.site.email, 'info@example.com', 'the details from the wizard are filled in');
    assert.equal(st.site.phone, '015 123 45 67');
    const on = (id) => (st.modules.find((m) => m.id === id) || {}).enabled;
    assert.equal(on('newsletter'), false, 'modules the site switched off stay off');
    assert.equal(on('analytics'), false);
    assert.equal(on('shop'), true, 'and the ones it uses stay on');
    const pages = (await anon.get('/admin/api/pages')).json;
    const flat = []; (function walk(list) { for (const p of list || []) { flat.push(p.slug); walk(p.children); } })(pages.tree);
    assert.deepEqual(flat, ['home'], 'no example or contact pages were added');
    const home = await client(srv.base).get('/');
    assert.match(home.text, /archief-look/, 'the site is shown in its own look');
    assert.match(home.text, /Het archief/);
  } finally { await srv.stop(); }
});
