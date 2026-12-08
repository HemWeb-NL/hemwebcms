'use strict';
// A site that isn't set up yet (no users: the setup wizard hasn't run) and shows HemWeb's landing page: the tests skip
// what needs an administrator, a home page or a real "not found" page, with the reason, instead of failing (8 Dec 2026:
// zoekly.com and zoekly.nl, built on their test sites, showed dozens of failures in HemWeb's monitor).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startServer, wait } = require('./helpers');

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

test('a site that is not set up yet (with the landing page): no failures, the tests say why they skip', { timeout: 240000 }, async () => {
  const TOKEN = 'site-token-' + 'n'.repeat(24);
  const hw = await mockHemweb(TOKEN);
  const srv = await startServer({ ADMIN_EMAIL: '', ADMIN_PASSWORD: '', HEMWEB_LANDING: 'on', HEMWEB_URL: hw.url, HEMWEB_SITE_TOKEN: TOKEN,
    HEMWEB_REPORT_FIRST_MS: '300', HEMWEB_COMMANDS_EVERY_MS: '400', HEMWEB_REPORT_EVERY_MS: '800' });
  try {
    await until(() => hw.reports[0]);
    hw.queue.push({ id: 'n1', type: 'run-tests', args: { wait: true, by: 'test' } });
    const res = await until(() => hw.results.n1, 230000);
    assert.equal(res.ok, true, JSON.stringify(res).slice(0, 2000));
    const suites = res.result.suites;
    for (const s of ['unit', 'functional', 'crawler']) assert.ok(suites.some((x) => x.id === s), `${s} ran`);
    const failing = suites.filter((x) => x.status === 'fail');
    assert.deepEqual(failing.map((x) => x.id), [], JSON.stringify(failing).slice(0, 3000));
  } finally { await srv.stop(); hw.server.close(); }
});
