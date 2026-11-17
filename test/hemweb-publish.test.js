'use strict';
// Test and live (src/modules/hemweb/publish.js): the live site shows a landing page until the first publish; the test
// site's snapshot (database, uploads, modules) becomes the live site at its next start; the live site keeps its own
// address and update settings (its own branch and deploy key).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { startServer, client, tmpDir, wait } = require('./helpers');

function mockHemweb(tokens) {
  const results = {}, queues = Object.fromEntries(tokens.map((t) => [t, []])), publishes = [];
  const server = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      const tok = String(req.headers.authorization || '').replace('Bearer ', '');
      if (!queues[tok]) { res.statusCode = 401; return res.end('{}'); }
      if (req.url === '/api/cms/report') return res.end('{"ok":true}');
      if (req.url === '/api/cms/commands') return res.end(JSON.stringify({ commands: queues[tok].splice(0) }));
      if (req.url === '/api/cms/publish') { if (req.method === 'POST') publishes.push(JSON.parse(b || '{}')); return res.end(JSON.stringify({ ok: true, live: 'https://bakkerij.test', running: false, last: null })); }
      const m = /^\/api\/cms\/commands\/([\w-]+)$/.exec(req.url);
      if (m) { results[m[1]] = JSON.parse(b || '{}'); return res.end('{"ok":true}'); }
      res.statusCode = 404; res.end('{}');
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, results, queues, publishes, url: `http://127.0.0.1:${server.address().port}` })));
}
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await wait(100); } throw new Error('timed out'); };

test('Test and live: landing page, publish screen on the test site, export and import, the live site keeps its own settings', async () => {
  const LIVE = 'live-token-' + 'l'.repeat(24), TEST = 'test-token-' + 't'.repeat(24);
  const hw = await mockHemweb([LIVE, TEST]);
  const share = tmpDir('publish'), liveData = tmpDir('live'), testData = tmpDir('test');
  const common = { HEMWEB_URL: hw.url, HEMWEB_PUBLISH_DIR: share, HEMWEB_REPORT_FIRST_MS: '200', HEMWEB_COMMANDS_EVERY_MS: '300', HEMWEB_SUPERVISED: '1' };
  let live = await startServer({ ...common, HEMWEB_SITE_TOKEN: LIVE, HEMWEB_LANDING: 'on', SITE_URL: 'http://live.localhost' }, { dataDir: liveData });
  const tst = await startServer({ ...common, HEMWEB_SITE_TOKEN: TEST, HEMWEB_ENV: 'test', SITE_URL: 'http://test.localhost' }, { dataDir: testData });
  try {
    // the live site: a landing page for visitors, the CMS keeps working
    const anon = client(live.base);
    const home = await anon.get('/', { Accept: 'text/html' });
    assert.equal(home.status, 200); assert.match(home.text, /Coming soon|Binnenkort online/); assert.match(home.headers.get('x-robots-tag') || '', /noindex/);
    assert.equal((await anon.get('/admin/')).status, 200);
    const la = client(live.base); await la.login();
    // the live site's own update settings: a deploy key on the main branch
    assert.equal((await la.put('/admin/api/updates/settings', { repo: 'https://github.com/example/hemwebcms', branch: 'main', new_key: true })).status, 200);
    const liveKey = (await la.get('/admin/api/updates')).json.settings.key_fingerprint;

    // the test site: content, and the publish screen for the customer
    const ta = client(tst.base); await ta.login();
    const st = (await ta.get('/admin/api/settings')).json.site;
    assert.equal((await ta.put('/admin/api/settings', { ...st, name: 'Bakkerij Jansen (getest)' })).status, 200);
    assert.equal((await ta.put('/admin/api/updates/settings', { repo: 'https://github.com/example/hemwebcms', branch: 'test', new_key: true })).status, 200);
    fs.mkdirSync(path.join(testData, 'uploads'), { recursive: true }); fs.writeFileSync(path.join(testData, 'uploads', 'brood.txt'), 'vers');
    const scr = await ta.get('/admin/screen/hemweb/publish', { 'X-Hemweb-Screen': '1' });
    assert.equal(scr.status, 200); assert.match(scr.text, /Publish to live/);
    const post = await ta.post('/admin/screen/hemweb/publish', {}, { 'X-Hemweb-Screen': '1' });
    assert.equal(post.status, 200); assert.equal(hw.publishes.length, 1);
    // the live site has no publish screen
    assert.equal((await la.get('/admin/screen/hemweb/publish', { 'X-Hemweb-Screen': '1' })).status, 404);

    // HemWeb: export on the test site, import on the live site
    hw.queues[TEST].push({ id: 'e1', type: 'export-site' });
    await until(() => hw.results.e1);
    assert.equal(hw.results.e1.ok, true, JSON.stringify(hw.results.e1));
    const id = hw.results.e1.result.id;
    assert.ok(fs.existsSync(path.join(share, id, 'cms.sqlite')));
    const exited = new Promise((r) => live.child.once('exit', r));
    hw.queues[LIVE].push({ id: 'i1', type: 'import-site', args: { id } });
    await until(() => hw.results.i1);
    assert.equal(hw.results.i1.ok, true, JSON.stringify(hw.results.i1));
    await exited;   // it restarts (a service would start it again: here the test does)
    live = await startServer({ ...common, HEMWEB_SITE_TOKEN: LIVE, HEMWEB_LANDING: 'on', SITE_URL: 'http://live.localhost' }, { dataDir: liveData });

    const after = client(live.base);
    const page = await after.get('/', { Accept: 'text/html' });
    assert.doesNotMatch(page.text, /Coming soon|Binnenkort online/, 'the landing page is gone');
    await after.login();
    const site = (await after.get('/admin/api/settings')).json.site;
    assert.equal(site.name, 'Bakkerij Jansen (getest)', 'the content of the test site');
    assert.equal(site.public_url, 'http://live.localhost', 'its own address');
    const upd = (await after.get('/admin/api/updates')).json.settings;
    assert.equal(upd.branch, 'main'); assert.equal(upd.key_fingerprint, liveKey, 'its own deploy key');
    assert.equal(fs.readFileSync(path.join(liveData, 'uploads', 'brood.txt'), 'utf8'), 'vers');
    assert.ok(fs.readdirSync(path.join(liveData, 'publish-backups')).length === 1, 'the previous live data is kept');
  } finally { await live.stop().catch(() => {}); await tst.stop(); hw.server.close(); }
});
