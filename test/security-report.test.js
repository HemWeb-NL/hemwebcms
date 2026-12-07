'use strict';
// Package vulnerability checks (npm audit, with a stand-in for npm) and the security report.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, tmpDir, TARGET, wait } = require('./helpers');

test('security: package audit of the CMS and custom modules, notifications, report, download, weekly mail', async () => {
  const root = tmpDir('site');
  fs.symlinkSync(path.join(TARGET, 'themes'), path.join(root, 'themes'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'site', version: '1.0.0', dependencies: { express: '^4.0.0' } }));
  fs.mkdirSync(path.join(root, 'modules', 'shopx'), { recursive: true });
  fs.writeFileSync(path.join(root, 'modules', 'shopx', 'package.json'), JSON.stringify({ name: 'shopx', dependencies: { 'left-pad': '1.0.0' }, scripts: { build: 'echo build' } }));
  fs.writeFileSync(path.join(root, 'modules', 'shopx', 'index.js'), "module.exports = { id: 'shopx', name: 'Shop X' };");
  const srv = await startServer({ HEMWEB_ROOT: root, PUBLIC_DIR: path.join(TARGET, 'public'), NODE_PATH: path.join(TARGET, 'node_modules'), HEMWEB_NPM: path.join(__dirname, 'fixtures', 'fake-npm.js'), HEMWEB_SUPERVISED: '1' });
  try {
    const admin = client(srv.base); await admin.login();
    // a failed sign-in for the log
    await client(srv.base).post('/admin/api/auth/login', { email: 'admin@example.com', hash: 'wrong' });

    let r = (await admin.get('/admin/api/security/report')).json;
    assert.equal(r.packages, null);
    assert.ok(r.checks.find((c) => c.id === 'packages' && c.status === 'warn'));
    assert.ok(r.checks.find((c) => c.id === 'https'));
    // quantum computers: the key exchange of connections (OpenSSL 3.5+), and stored data (symmetric only)
    assert.equal(r.checks.find((c) => c.id === 'pq_tls').status, require('tls').getCiphers && (() => { try { require('tls').createSecureContext({ ecdhCurve: 'X25519MLKEM768' }); return 'ok'; } catch { return 'warn'; } })());
    assert.equal(r.checks.find((c) => c.id === 'pq_data').status, 'ok');
    assert.ok(r.events.some((e) => e.event === 'login_failed' && e.count >= 1 && e.warn), JSON.stringify(r.events));
    assert.ok(r.failed_ips.length >= 1);

    // check now: runs in the background
    assert.equal((await admin.post('/admin/api/security/audit', {})).status, 202);
    for (let i = 0; i < 40; i++) { r = (await admin.get('/admin/api/security/report')).json; if (r.packages && !r.running) break; await wait(150); }
    const a = r.packages;
    assert.equal(a.total, 1, JSON.stringify(a));
    assert.deepEqual(a.scopes.map((s) => [s.id, s.status]), [['cms', 'ok'], ['module:shopx', 'vulnerable']]);
    const v = a.scopes[1].items[0];
    assert.deepEqual([v.package, v.severity, v.url, v.fix], ['left-pad', 'high', 'https://github.com/advisories/GHSA-test-0001', 'Update left-pad to 1.3.1']);
    assert.equal(r.checks.find((c) => c.id === 'packages').status, 'fail', 'a high vulnerability needs action');
    assert.equal(r.status, 'fail');
    assert.ok(fs.existsSync(path.join(root, 'package-lock.json')), 'a lock file was made for the audit');

    // a notification, once per new vulnerability
    let n = (await admin.get('/admin/api/notifications')).json.items.filter((x) => x.type === 'security');
    assert.equal(n.length, 1); assert.deepEqual(n[0].args, ['1', 'left-pad']); assert.equal(n[0].link, '#/tests/security');
    await admin.post('/admin/api/security/audit', {});
    for (let i = 0; i < 40; i++) { r = (await admin.get('/admin/api/security/report')).json; if (!r.running) break; await wait(150); }
    n = (await admin.get('/admin/api/notifications')).json.items.filter((x) => x.type === 'security');
    assert.equal(n.length, 1, 'nothing new, no new notification');

    // download and weekly mail
    const dl = await admin.get('/admin/api/security/report.json?days=7');
    assert.match(dl.headers.get('content-disposition'), /attachment; filename="security-report-\d{4}-\d\d-\d\d\.json"/);
    assert.equal(JSON.parse(dl.text).days, 7);
    assert.equal((await admin.put('/admin/api/security/settings', { weekly_email: false })).json.settings.weekly_email, false);
    const sent = await admin.post('/admin/api/security/weekly-test', {});
    assert.equal(sent.json.sent, 1, sent.text);
    const log = (await admin.get('/admin/api/mail/log')).json;
    const mail = (log.log || log.entries || log.items || []).find((m) => /Security report/.test(m.subject));
    assert.ok(mail, JSON.stringify(log).slice(0, 300));

    // maintenance: fix the vulnerable packages, rebuild, restart
    const v0 = (await admin.get('/admin/api/security/maintenance')).json;
    assert.equal(v0.node.current, process.version); assert.equal(v0.npm.current, '10.9.0'); assert.equal(v0.service, 'service');
    const follow = async () => { for (let i = 0; i < 100; i++) { const j = (await admin.get('/admin/api/security/maintenance/job')).json.job; if (j.finished) return j; await wait(150); } throw new Error('maintenance did not finish'); };
    assert.equal((await admin.post('/admin/api/security/maintenance/fix', { major: false, restart: false })).status, 202);
    assert.equal((await admin.post('/admin/api/security/maintenance/rebuild', {})).status, 409, 'one task at a time');
    let job = await follow();
    assert.equal(job.state, 'done', JSON.stringify(job));
    assert.deepEqual(job.result.scopes.map((x) => [x.name, x.status, x.after]), [['HemWeb CMS', 'ok', 0], ['shopx', 'fixed', 0]]);
    assert.match(job.log, /npm audit fix --omit=dev/);
    assert.equal((await admin.get('/admin/api/security/report')).json.packages.total, 0, 'the report shows the new state');
    assert.ok(fs.readdirSync(path.join(srv.dataDir, 'package-backups')).some((f) => f.startsWith('module_shopx-')), 'package files were backed up first');
    assert.equal((await admin.post('/admin/api/security/maintenance/rebuild', { restart: false })).status, 202);
    job = await follow();
    assert.equal(job.state, 'done', JSON.stringify(job));
    assert.equal((await admin.get('/admin/api/security/maintenance')).json.last.kind, 'rebuild');

    // only for people who may see it
    const roles = (await admin.get('/admin/api/roles')).json.roles;
    await admin.post('/admin/api/users', { email: 'sec-ed@example.com', role_id: roles.find((x) => x.name === 'Editor').id, hash: await admin.hash('Editor-pass-555') });
    const ed = client(srv.base); await ed.login('sec-ed@example.com', 'Editor-pass-555');
    assert.equal((await ed.get('/admin/api/security/report')).status, 403);
    assert.equal((await ed.post('/admin/api/security/audit', {})).status, 403);
    assert.equal((await ed.post('/admin/api/security/maintenance/restart', {})).status, 403);

    // restart: the CMS saves and stops with exit code 1, so the service starts it again
    const exited = new Promise((r) => srv.child.once('exit', (code) => r(code)));
    assert.equal((await admin.post('/admin/api/security/maintenance/restart', {})).status, 202);
    assert.equal(await exited, 1);
  } finally { if (srv.child.exitCode === null) await srv.stop(); }
});
