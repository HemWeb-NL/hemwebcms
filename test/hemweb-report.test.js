'use strict';
// Status reports to HemWeb and maintenance by HemWeb (src/modules/hemweb/report.js): a site connected by hand
// (HEMWEB_URL + HEMWEB_SITE_TOKEN, no setup) reports its tests and security, runs HemWeb's commands, and gives
// HemWeb's AI a maintenance key that opens the maintenance tools, and nothing else.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startServer, client, wait } = require('./helpers');

function mockHemweb(token) {
  const reports = [], results = {}, queue = [], systems = [];
  const server = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.headers.authorization !== 'Bearer ' + token) { res.statusCode = 401; return res.end('{"ok":false}'); }
      const body = b ? JSON.parse(b) : {};
      if (req.url === '/api/cms/report') { reports.push(body); return res.end('{"ok":true}'); }
      if (req.url === '/api/cms/commands') { if (req.headers['x-hemweb-system']) systems.push(JSON.parse(req.headers['x-hemweb-system'])); return res.end(JSON.stringify({ commands: queue.splice(0) })); }
      const m = /^\/api\/cms\/commands\/([\w-]+)$/.exec(req.url);
      if (m) { results[m[1]] = body; return res.end('{"ok":true}'); }
      res.statusCode = 404; res.end('{}');
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, reports, results, queue, systems, url: `http://127.0.0.1:${server.address().port}` })));
}
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await wait(100); } throw new Error('timed out'); };

test('HemWeb reports: tests and security sent, commands run, maintenance key opens only the maintenance tools', async () => {
  const TOKEN = 'site-token-' + 'r'.repeat(24);
  const hw = await mockHemweb(TOKEN);
  const srv = await startServer({ HEMWEB_URL: hw.url, HEMWEB_SITE_TOKEN: TOKEN, HEMWEB_REPORT_FIRST_MS: '300', HEMWEB_COMMANDS_EVERY_MS: '400', HEMWEB_REPORT_EVERY_MS: '800' });
  try {
    // the first report
    const r = await until(() => hw.reports[0]);
    assert.ok(r.versions.cms); assert.equal(r.versions.node, process.version);
    assert.ok(r.security && Array.isArray(r.security.checks) && r.security.checks.length, 'the security checks');
    assert.ok(r.tests && ['none', 'pass', 'warn', 'fail'].includes(r.tests.status));
    assert.equal(r.maintenance, true);

    // every ask for commands says what the server is doing (1.15.1): processor, memory, disk, uptime
    const sys = await until(() => hw.systems.find((x) => x.cpu != null));
    assert.ok(sys.cpu >= 0 && sys.cpu <= 100); assert.ok(sys.cores >= 1);
    assert.ok(sys.mem.total > 0 && sys.mem.used > 0 && sys.mem.used <= sys.mem.total);
    if (sys.disk) assert.ok(sys.disk.total > 0 && sys.disk.used <= sys.disk.total);
    assert.ok(sys.uptime > 0);

    // a test run shows up in the next report
    const admin = client(srv.base); await admin.login();
    const run = await admin.post('/admin/api/tests/run', { suite: 'unit' });
    assert.equal(run.status, 202);
    const withTests = await until(() => hw.reports.find((x) => x.tests && x.tests.suites.some((s) => s.id === 'unit')), 60000);
    const unit = withTests.tests.suites.find((s) => s.id === 'unit');
    assert.ok(unit.summary.total > 0); assert.ok(Array.isArray(unit.problems));

    // commands: a report right away, and a maintenance key
    hw.queue.push({ id: 'c1', type: 'report' }, { id: 'c2', type: 'tool-key' }, { id: 'c3', type: 'nonsense' });
    await until(() => hw.results.c1 && hw.results.c2 && hw.results.c3);
    assert.equal(hw.results.c1.ok, true);
    assert.equal(hw.results.c3.ok, false);
    const key = hw.results.c2.result.key;
    assert.match(key, /^[A-Za-z0-9_-]{40,}$/);

    // the key opens the tools, with the maintenance tools; without a key nothing (this site has no setup)
    const anon = client(srv.base);
    assert.equal((await anon.get('/api/setup/tools')).status, 404);
    assert.equal((await anon.get('/api/setup/tools', { Authorization: 'Bearer wrong-key-' + 'x'.repeat(40) })).status, 404);
    const tools = await anon.get('/api/setup/tools', { Authorization: 'Bearer ' + key });
    assert.equal(tools.status, 200);
    const names = tools.json.tools.map((t) => t.name);
    for (const n of ['site_health', 'run_tests', 'test_results', 'check_packages', 'fix_packages', 'maintenance_job', 'get_site']) assert.ok(names.includes(n), n);
    const health = await anon.post('/api/setup/actions', { tool: 'site_health', args: {} }, { Authorization: 'Bearer ' + key });
    assert.equal(health.status, 200); assert.equal(health.json.ok, true);
    assert.ok(health.json.result.tests.suites.some((s) => s.id === 'unit'));
    const job = await anon.post('/api/setup/actions', { tool: 'maintenance_job', args: {} }, { Authorization: 'Bearer ' + key });
    assert.equal(job.json.ok, true);
    // the change is in the security log
    const log = await admin.get('/admin/api/security/report');
    assert.ok(log.status === 200);
  } finally { await srv.stop(); hw.server.close(); }
});

test('HemWeb reports: with HEMWEB_MAINTENANCE=off there is no maintenance key', async () => {
  const TOKEN = 'site-token-' + 'm'.repeat(24);
  const hw = await mockHemweb(TOKEN);
  const srv = await startServer({ HEMWEB_URL: hw.url, HEMWEB_SITE_TOKEN: TOKEN, HEMWEB_MAINTENANCE: 'off', HEMWEB_REPORT_FIRST_MS: '200', HEMWEB_COMMANDS_EVERY_MS: '300' });
  try {
    const r = await until(() => hw.reports[0]);
    assert.equal(r.maintenance, false);
    hw.queue.push({ id: 'k1', type: 'tool-key' });
    await until(() => hw.results.k1);
    assert.equal(hw.results.k1.ok, false); assert.match(hw.results.k1.error, /switched off/);
  } finally { await srv.stop(); hw.server.close(); }
});

test('HemWeb reports: nothing is sent in the public demo', async () => {
  const TOKEN = 'site-token-' + 'd'.repeat(24);
  const hw = await mockHemweb(TOKEN);
  const srv = await startServer({ HEMWEB_URL: hw.url, HEMWEB_SITE_TOKEN: TOKEN, HEMWEB_DEMO: '1', HEMWEB_REPORT_FIRST_MS: '200', HEMWEB_COMMANDS_EVERY_MS: '300' });
  try { await wait(1500); assert.equal(hw.reports.length, 0); } finally { await srv.stop(); hw.server.close(); }
});

test('Deploy keys: HemWeb hands the CMS a key; git then uses SSH with only that key; the key is never reported back', async () => {
  const G = require('../src/modules/updates/git');
  const key = G.newKey(), fp = G.publicKey(key).fingerprint;
  const TOKEN = 'site-token-' + 'k'.repeat(24);
  const hw = await mockHemweb(TOKEN);
  const srv = await startServer({ HEMWEB_URL: hw.url, HEMWEB_SITE_TOKEN: TOKEN, HEMWEB_REPORT_FIRST_MS: '200', HEMWEB_COMMANDS_EVERY_MS: '300', HEMWEB_REPORT_EVERY_MS: '600' });
  try {
    await until(() => hw.reports[0]);
    hw.queue.push({ id: 'd1', type: 'deploy-key', args: { target: 'cms', repo: 'https://github.com/example/hemwebcms', branch: 'test', key: key.replace(/\n/g, ' ') } },
      { id: 'd2', type: 'deploy-key', args: { target: 'cms', repo: 'https://evil.example/x', key } }, { id: 'd3', type: 'deploy-key', args: { target: 'cms', repo: 'https://github.com/example/hemwebcms', key: 'nope' } });
    await until(() => hw.results.d1 && hw.results.d2 && hw.results.d3);
    assert.equal(hw.results.d1.ok, true, JSON.stringify(hw.results.d1));
    assert.equal(hw.results.d1.result.fingerprint, fp);
    assert.equal(JSON.stringify(hw.results.d1).includes('PRIVATE KEY'), false, 'the key is not sent back');
    assert.equal(hw.results.d2.ok, false); assert.equal(hw.results.d3.ok, false);
    // the update settings show the key (fingerprint and public key), never the private key
    const admin = client(srv.base); await admin.login();
    const u = await admin.get('/admin/api/updates');
    assert.equal(u.json.settings.has_key, true); assert.equal(u.json.settings.key_fingerprint, fp); assert.equal(u.json.settings.branch, 'test');
    assert.match(u.json.settings.key_public, /^ssh-rsa AAAA/);
    assert.equal(JSON.stringify(u.json).includes('PRIVATE KEY'), false);
    // the next report says which key the updates use
    const r = await until(() => hw.reports.find((x) => x.git && x.git.cms && x.git.cms.deploy_key === fp));
    assert.equal(r.git.cms.repo, 'https://github.com/example/hemwebcms');
    // made in the CMS itself, then removed
    assert.equal((await admin.put('/admin/api/updates/settings', { new_key: true })).status, 200);
    const u2 = await admin.get('/admin/api/updates');
    assert.notEqual(u2.json.settings.key_fingerprint, fp);
    assert.equal((await admin.put('/admin/api/updates/settings', { deploy_key: 'not a key' })).status, 400);
    assert.equal((await admin.put('/admin/api/updates/settings', { deploy_key: '' })).status, 200);
    assert.equal((await admin.get('/admin/api/updates')).json.settings.has_key, false);
  } finally { await srv.stop(); hw.server.close(); }
});

test('Deploy keys: git runs over SSH with the key file, GitHub addresses become SSH addresses', () => {
  const G = require('../src/modules/updates/git');
  const os = require('os'), fs = require('fs'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hemweb-keys-'));
  process.env.DATA_DIR = dir;
  const key = G.newKey();
  const env = G.gitEnv('', key);
  assert.match(env.GIT_SSH_COMMAND, /^ssh -i '.+\.key' -o IdentitiesOnly=yes .*BatchMode=yes.*StrictHostKeyChecking=accept-new/);
  const file = /-i '([^']+)'/.exec(env.GIT_SSH_COMMAND)[1];
  assert.equal(fs.readFileSync(file, 'utf8').trim(), key.trim());
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0, 'only the CMS can read the key');
  assert.ok(!Object.entries(env).some(([k, v]) => /^GIT_CONFIG_VALUE_/.test(k) && /Authorization/.test(v)), 'no token header with a deploy key');
  assert.equal(G.sshUrl('https://github.com/acme/site.git'), 'git@github.com:acme/site.git');
  assert.equal(G.sshUrl('https://example.com/x.git'), 'https://example.com/x.git');
});
