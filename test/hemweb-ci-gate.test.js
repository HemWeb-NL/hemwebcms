'use strict';
// HemWeb's pipeline on a site it installed (HEMWEB_CI=on): continuous integration is on by default and shows up in the
// report, and "run-tests" with { wait: true } answers only when the full suite has run, with its results (the gate
// HemWeb uses before promoting develop → test and publishing test → live).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startServer, client, wait } = require('./helpers');

function mockHemweb(token) {
  const reports = [], results = {}, queue = [];
  const server = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.headers.authorization !== 'Bearer ' + token) { res.statusCode = 401; return res.end('{"ok":false}'); }
      const body = b ? JSON.parse(b) : {};
      if (req.url === '/api/cms/report') { reports.push(body); return res.end('{"ok":true}'); }
      if (req.url === '/api/cms/commands') return res.end(JSON.stringify({ commands: queue.splice(0) }));
      const m = /^\/api\/cms\/commands\/([\w-]+)$/.exec(req.url);
      if (m) { results[m[1]] = body; return res.end('{"ok":true}'); }
      res.statusCode = 404; res.end('{}');
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, reports, results, queue, url: `http://127.0.0.1:${server.address().port}` })));
}
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await wait(100); } throw new Error('timed out'); };

test('HEMWEB_CI=on: CI on by default and in the report; run-tests { wait } returns the results', { timeout: 300000 }, async () => {
  const TOKEN = 'site-token-' + 'g'.repeat(24);
  const hw = await mockHemweb(TOKEN);
  const srv = await startServer({ HEMWEB_URL: hw.url, HEMWEB_SITE_TOKEN: TOKEN, HEMWEB_CI: 'on', HEMWEB_REPORT_FIRST_MS: '300', HEMWEB_COMMANDS_EVERY_MS: '400', HEMWEB_REPORT_EVERY_MS: '800' });
  try {
    const r = await until(() => hw.reports[0]);
    assert.ok(r.ci, 'the report has the CI state');
    assert.equal(r.ci.enabled, true, 'on by default with HEMWEB_CI=on');
    const admin = client(srv.base); await admin.login();
    const st = await admin.get('/admin/api/updates/ci');
    if (st.status === 200) assert.equal(st.json.settings.enabled, true);

    hw.queue.push({ id: 'g1', type: 'run-tests', args: { wait: true, by: 'HemWeb (test gate)' } });
    const res = await until(() => hw.results.g1, 280000);
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.ok(['pass', 'warn', 'fail'].includes(res.result.status));
    const ids = res.result.suites.map((x) => x.id);
    for (const s of ['unit', 'functional', 'crawler']) assert.ok(ids.includes(s), `${s} ran`);
  } finally { await srv.stop(); hw.server.close(); }
});
