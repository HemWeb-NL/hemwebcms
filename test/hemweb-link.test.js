'use strict';
// The link with HemWeb made in the admin (HemWeb link → link code, src/modules/hemweb/link.js): no .env. A wrong code
// is refused, a code HemWeb doesn't know is not kept, a good one starts the reports at once and the key is stored
// encrypted; maintenance can be switched off; unlinking stops it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startServer, client, wait } = require('./helpers');

function mockHemweb(token) {
  const reports = [];
  const server = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.headers.authorization !== 'Bearer ' + token) { res.statusCode = 401; return res.end('{"ok":false}'); }
      if (req.url === '/api/cms/report') { reports.push(JSON.parse(b || '{}')); return res.end('{"ok":true}'); }
      if (req.url === '/api/cms/commands') return res.end('{"commands":[]}');
      res.statusCode = 404; res.end('{}');
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, reports, url: `http://127.0.0.1:${server.address().port}` })));
}
const code = (u, t, e = 'test') => 'hwc1.' + Buffer.from(JSON.stringify({ u, t, e })).toString('base64url');

test('HemWeb link: made in the admin with a link code, checked with HemWeb, key encrypted, maintenance toggle, unlink', async () => {
  const TOKEN = 'site-token-' + 'k'.repeat(24);
  const hw = await mockHemweb(TOKEN);
  const srv = await startServer({ HEMWEB_COMMANDS_EVERY_MS: '400', HEMWEB_REPORT_EVERY_MS: '800' });
  try {
    const c = client(srv.base); await c.login();
    const screen = (p = '') => c.get('/admin/screen/hemweb/link' + p, { 'X-Hemweb-Screen': '1', Accept: 'text/html' });
    const form = (p, body) => c.req('POST', '/admin/screen/hemweb/link' + p, body, { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Hemweb-Screen': '1' });

    // in the menu, not linked
    const boot = (await c.get('/admin/api/bootstrap')).json;
    assert.ok(boot.sections.some((s) => s.id === 'hemweb-link' || (s.module === 'hemweb' && s.screen === '/link')), 'the menu item');
    assert.match((await screen()).text, /not linked to HemWeb/);

    // not a code; a code HemWeb doesn't know (not kept)
    assert.match((await form('', 'code=HEMWEB_URL%3Dx')).text, /not a link code/);
    assert.match((await form('', 'code=' + encodeURIComponent(code(hw.url, 'wrong-token-' + 'w'.repeat(24))))).text, /does not know this code/);
    assert.match((await screen()).text, /not linked to HemWeb/);
    assert.equal(hw.reports.length, 0);

    // the right code: linked, the first report straight away, as the test site
    const ok = await form('', 'code=' + encodeURIComponent(code(hw.url + '/', TOKEN)));
    assert.equal(ok.status, 200);
    assert.match(ok.text, /HemWeb has received the first report/);
    assert.equal(hw.reports.length >= 1, true);
    assert.equal(hw.reports[0].environment, 'test');
    assert.equal(hw.reports[0].maintenance, true);
    assert.match((await screen()).text, new RegExp(`Linked to ${hw.url.replace(/[.]/g, '\\.')} as the test site`));
    // the key never in the screen, and encrypted in the database
    assert.doesNotMatch((await screen()).text, new RegExp(TOKEN));
    const Database = require('../src/core/sqlite');
    const row = new Database(require('path').join(srv.dataDir, 'cms.sqlite'), { readonly: true }).prepare("SELECT value FROM settings WHERE key = 'hemweb_link'").get();
    assert.ok(row && !row.value.includes(TOKEN) && /"token":"v1:/.test(row.value));

    // maintenance off: in the next report
    await form('/maintenance', '');
    const n = hw.reports.length;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !hw.reports.slice(n).some((r) => r.maintenance === false)) await wait(100);
    assert.ok(hw.reports.slice(n).some((r) => r.maintenance === false), 'maintenance off reported');

    // unlink: no more reports
    assert.match((await form('/remove', '')).text, /no longer linked/);
    await wait(300);
    const m = hw.reports.length;
    await wait(1500);
    assert.equal(hw.reports.length, m);
  } finally { await srv.stop(); hw.server.close(); }
});
