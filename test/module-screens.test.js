'use strict';
// Site modules with their own admin screens (src/core/screens.js), files, menu group and webhooks that other sites post to.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, tmpDir, TARGET } = require('./helpers');

const MODULE = `'use strict';
const path = require('path');
const express = require('express');
module.exports = {
  id: 'demo', name: 'Demo', version: '2.0.0',
  permissions: { 'demo.view': 'See the demo' },
  admin: [{ id: 'demo-list', label: 'Lijst', icon: 'file', perm: 'demo.view', order: 90, group: 'Demo', screen: '/lijst' },
    // a page of the module in a frame; any of the permissions opens it; the admin starts on it
    { id: 'demo-frame', label: 'Pagina', icon: 'file', perm: ['demo.nope', 'demo.view'], order: 91, group: 'Demo', frame: '/demo-pagina', pinned: true }],
  adminHome: 'demo-frame',
  assetsDir: path.join(__dirname, 'assets'),
  adminAssets: { scripts: ['admin.js'], styles: ['admin.css'] },
  crossSiteAllowed: [/^\\/demo-hook$/],
  setup({ app, screens, rbac }) {
    screens.use(express.urlencoded({ extended: false }));
    const items = ['een'];
    screens.get('/lijst', (req, res) => {
      if (!rbac.can(req.user, 'demo.view')) return res.status(403).screen('<p>Niet toegestaan</p>', { title: 'Niet toegestaan' });
      res.screen('<ul>' + items.map((i) => '<li>' + i + '</li>').join('') + '</ul><form method="post" action="/admin/screen/demo/lijst"><input name="naam"><button>Toevoegen</button></form>', { title: 'Lijst (' + items.length + ')' });
    });
    screens.post('/lijst', (req, res) => { items.push(String(req.body.naam || '')); res.redirect(303, '/admin/screen/demo/lijst'); });
    screens.get('/export', (req, res) => res.attachment('lijst.csv').type('text/csv').send(items.join('\\n')));
    screens.get('/kapot', () => { const e = new Error('Dit kan niet'); e.status = 400; throw e; });
    app.post('/demo-hook', express.urlencoded({ extended: false }), (req, res) => res.json({ ok: true, id: req.body.id }));
  },
};`;

function site() {
  const root = tmpDir('site');
  fs.symlinkSync(path.join(TARGET, 'themes'), path.join(root, 'themes'), 'junction');   // a junction: no admin rights needed on Windows
  fs.mkdirSync(path.join(root, 'modules', 'demo', 'assets'), { recursive: true });
  fs.writeFileSync(path.join(root, 'modules', 'demo', 'index.js'), MODULE);
  fs.writeFileSync(path.join(root, 'modules', 'demo', 'assets', 'admin.js'), 'window.demoLoaded = true;');
  fs.writeFileSync(path.join(root, 'modules', 'demo', 'assets', 'admin.css'), '.demo{color:red}');
  return root;
}

test('module screens: in the admin app, forms with CSRF, downloads, errors, files, menu group, webhooks', async () => {
  const root = site();
  // the site's modules find the CMS's packages (in a real site they sit in its node_modules)
  const srv = await startServer({ HEMWEB_ROOT: root, PUBLIC_DIR: path.join(TARGET, 'public'), NODE_PATH: path.join(TARGET, 'node_modules') });
  try {
    const anon = client(srv.base);
    // not signed in: no screen, and a page load opens the admin app on it
    assert.equal((await anon.get('/admin/screen/demo/lijst', { 'X-Hemweb-Screen': '1' })).status, 401);
    const nav = await anon.get('/admin/screen/demo/lijst?x=1', { Accept: 'text/html' });
    assert.equal(nav.status, 302);
    assert.equal(nav.headers.get('location'), '/admin#/s/demo/lijst?x=1');

    const c = client(srv.base);
    await c.login();
    // the section in the menu, in its own group, with the module's scripts and styles
    const boot = (await c.get('/admin/api/bootstrap')).json;
    const sec = boot.sections.find((s) => s.id === 'demo-list');
    assert.deepEqual({ module: sec.module, screen: sec.screen, group: sec.group }, { module: 'demo', screen: '/lijst', group: 'Demo' });
    assert.deepEqual(boot.sections.find((s) => s.id === 'demo-frame').perm, ['demo.nope', 'demo.view']);
    assert.equal(boot.home, '#/f/demo-pagina');
    const own = (l) => l.filter((x) => x.startsWith('/module-assets/demo/'));
    // the address: the module's version and a fingerprint of the file, so a changed file is a new address (no stale copy
    // in the browser, also when the module's version stays the same)
    const js0 = own(boot.adminAssets.scripts), css0 = own(boot.adminAssets.styles);
    assert.match(js0[0], /^\/module-assets\/demo\/admin\.js\?v=2\.0\.0-[0-9a-f]{10}$/);
    assert.match(css0[0], /^\/module-assets\/demo\/admin\.css\?v=2\.0\.0-[0-9a-f]{10}$/);
    assert.match((await c.get('/module-assets/demo/admin.js')).text, /demoLoaded/);
    fs.writeFileSync(path.join(root, 'modules', 'demo', 'assets', 'admin.js'), 'window.demoLoaded = true; /* changed */');
    const js1 = own((await c.get('/admin/api/bootstrap')).json.adminAssets.scripts);
    assert.notEqual(js1[0], js0[0], 'a changed admin script gets a new address');

    // the screen, with its title
    const s = await c.get('/admin/screen/demo/lijst', { 'X-Hemweb-Screen': '1', Accept: 'text/html' });
    assert.equal(s.status, 200);
    assert.equal(decodeURIComponent(s.headers.get('x-screen-title')), 'Lijst (1)');
    assert.match(s.text, /<li>een<\/li>/);
    // a form: only with the session's CSRF token
    const form = (body, csrf) => c.req('POST', '/admin/screen/demo/lijst', body, { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Hemweb-Screen': '1', 'X-CSRF-Token': csrf });
    assert.equal((await form('naam=twee', 'wrong')).status, 403);
    const ok = await form('naam=twee', c.csrf);
    assert.equal(ok.status, 303);
    assert.equal(ok.headers.get('location'), '/admin/screen/demo/lijst');
    assert.match((await c.get('/admin/screen/demo/lijst', { 'X-Hemweb-Screen': '1' })).text, /<li>twee<\/li>/);
    // a download goes straight to the browser
    const csv = await c.get('/admin/screen/demo/export');
    assert.match(csv.headers.get('content-disposition'), /attachment; filename="lijst.csv"/);
    assert.equal(csv.text, 'een\ntwee');
    // an error is a message in the app
    const bad = await c.get('/admin/screen/demo/kapot', { 'X-Hemweb-Screen': '1' });
    assert.equal(bad.status, 400);
    assert.match(bad.text, /Dit kan niet/);

    // a webhook from another site (Mollie, a partner's server) is not blocked as cross-site
    const hook = await anon.req('POST', '/demo-hook', 'id=tr_1', { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://other.example' });
    assert.equal(hook.status, 200);
    assert.equal(hook.json.id, 'tr_1');
    // other paths still are
    assert.equal((await anon.req('POST', '/admin/api/auth/login', { email: 'x' }, { Origin: 'https://other.example' })).status, 403);

    // switched off: no screens
    await c.put('/admin/api/modules/demo', { enabled: false });
    assert.equal((await c.get('/admin/screen/demo/lijst', { 'X-Hemweb-Screen': '1' })).status, 404);
  } finally { await srv.stop(); }
});
