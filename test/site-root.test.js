'use strict';
// A site that is a project of its own (a HemWeb server: HEMWEB_ROOT = the site's repository, with only its own
// themes/ and modules/): the CMS serves its admin and public files and uses its built-in themes from its own code folder.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startServer, client, tmpDir } = require('./helpers');

test('site folder apart from the CMS: admin, public files and built-in themes come from the CMS', async () => {
  const site = tmpDir('site-root');
  fs.mkdirSync(path.join(site, 'themes'), { recursive: true });
  fs.mkdirSync(path.join(site, 'modules'), { recursive: true });
  fs.writeFileSync(path.join(site, 'package.json'), JSON.stringify({ name: 'klant-nl', private: true, version: '1.0.0' }));
  const srv = await startServer({ HEMWEB_ROOT: site, DATA_DIR: path.join(site, 'data') }, { dataDir: path.join(site, 'data') });
  try {
    const admin = await fetch(srv.base + '/admin/');
    assert.equal(admin.status, 200);
    assert.match(await admin.text(), /<html/i);
    const home = await fetch(srv.base + '/');
    assert.equal(home.status, 200, 'the site renders with the built-in theme');
    const css = (await home.text()).match(/\/theme\/hemweb\/[^"']+\.css/);
    assert.ok(css, 'the page uses the hemweb theme');
    assert.equal((await fetch(srv.base + css[0])).status, 200, 'its files are served');
    const c = client(srv.base); await c.login();
    const themes = (await c.get('/admin/api/themes')).json;
    assert.equal(themes.theme, 'hemweb', 'the built-in theme is active');
    assert.ok(themes.presets.length > 10, 'with its presets');
    assert.ok(fs.existsSync(path.join(site, 'data', 'cms.sqlite')), 'the data stays in the site folder');
  } finally { await srv.stop(); }
});

test('a site with a theme of its own offers only its own themes, not the built-in ones', async () => {
  const site = tmpDir('site-own-theme');
  fs.mkdirSync(path.join(site, 'themes', 'klant'), { recursive: true });
  fs.mkdirSync(path.join(site, 'modules'), { recursive: true });
  fs.writeFileSync(path.join(site, 'themes', 'klant', 'theme.js'), "module.exports = { name: 'Klant', layout: (c) => '<!doctype html><html><body>' + c.content + '</body></html>' };\n");
  fs.writeFileSync(path.join(site, 'package.json'), JSON.stringify({ name: 'klant-nl', private: true, version: '1.0.0' }));
  const srv = await startServer({ HEMWEB_ROOT: site, DATA_DIR: path.join(site, 'data') }, { dataDir: path.join(site, 'data') });
  try {
    const c = client(srv.base); await c.login();
    assert.deepEqual((await c.get('/admin/api/settings')).json.themes.map((x) => x.id), ['klant']);
  } finally { await srv.stop(); }
});
