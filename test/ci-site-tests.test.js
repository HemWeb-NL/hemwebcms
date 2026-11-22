'use strict';
// Automatic updates on a site laid out like HemWeb's own (the CMS runs a folder built from the website's repository,
// HEMWEB_ROOT; the repository is elsewhere, HEMWEB_SITE_DIR): the website's tests are found in the repository, from
// what its package.json lists under "hemweb": { "tests": [...] } (read from the commit being tested), and get the
// CMS being tested in CMS_DIR. A website without tests is not a failure: the round says so and installs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { client, tmpDir, TARGET, wait } = require('./helpers');

const g = (args, cwd) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString().trim();
const SITE_TEST = `import { test } from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path';
test('the website test gets the CMS', () => { assert.ok(fs.existsSync(path.join(process.env.CMS_DIR, 'server.js'))); });\n`;

function start(cms, env) {
  const child = spawn(process.execPath, [path.join(cms, 'server.js')], { cwd: cms, env: { ...process.env, PORT: '0', ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD: 'Admin-password-123', NODE_ENV: 'test', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Server did not start:\n' + log)), 30000);
    const on = (d) => { log += d; const m = /running on http:\/\/localhost:(\d+)/.exec(log); if (m) { clearTimeout(t); resolve({ child, base: `http://localhost:${m[1]}`, stop: () => new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill('SIGTERM'); }) }); } };
    child.stdout.on('data', on); child.stderr.on('data', on);
    child.on('exit', (c) => { clearTimeout(t); reject(new Error(`Server exited (${c}):\n${log}`)); });
  });
}

// one round: start it, wait until the website is installed (the server restarts), start again, the round's run
async function round(cms, env) {
  let srv = await start(cms, env);
  try {
    const admin = client(srv.base); await admin.login();
    assert.equal((await admin.post('/admin/api/updates/ci/run', {})).status, 202);
    for (let i = 0; i < 600 && srv.child.exitCode === null; i++) await wait(200);
    assert.notEqual(srv.child.exitCode, null, 'the website was installed (restart)');
  } finally { await srv.stop(); }
  srv = await start(cms, env);
  try {
    const admin = client(srv.base); await admin.login();
    const st = (await admin.get('/admin/api/updates/ci')).json;
    const run = (await admin.get(`/admin/api/tests/runs/${st.state.site.run}`)).json.run;
    return { st, run, admin, srv };
  } catch (e) { await srv.stop(); throw e; }
}

test('automatic updates: the website\'s tests from its repository (package.json "hemweb.tests"), CMS_DIR, no tests = skipped', async () => {
  // the CMS: a git checkout without anything new
  const cmsWork = tmpDir('cst-cmsw'), cmsBare = tmpDir('cst-cmsr') + '.git', cms = tmpDir('cst-cms');
  for (const f of ['src', 'public', 'themes', 'modules', 'brand', 'scripts', 'server.js', 'package.json', 'package-lock.json']) if (fs.existsSync(path.join(TARGET, f))) fs.cpSync(path.join(TARGET, f), path.join(cmsWork, f), { recursive: true });
  fs.writeFileSync(path.join(cmsWork, '.gitignore'), 'node_modules\ndata/\n');
  g(['init', '-q', '-b', 'main'], cmsWork); g(['add', '.'], cmsWork); g(['commit', '-qm', 'CMS 1'], cmsWork);
  g(['clone', '-q', '--bare', cmsWork, cmsBare]);
  fs.rmSync(cms, { recursive: true, force: true }); g(['clone', '-q', cmsBare, cms]);
  fs.symlinkSync(path.join(TARGET, 'node_modules'), path.join(cms, 'node_modules'), 'junction');
  // the website's repository: no test folder; its tests live in tools/ and are listed in package.json (from commit B)
  const siteWork = tmpDir('cst-sitew'), siteBare = tmpDir('cst-siter') + '.git', repo = tmpDir('cst-repo'), run = tmpDir('cst-run');
  fs.writeFileSync(path.join(siteWork, 'package.json'), JSON.stringify({ name: 'cst-site', version: '1.0.0', dependencies: {} }));
  fs.writeFileSync(path.join(siteWork, 'site.txt'), 'A');
  g(['init', '-q', '-b', 'main'], siteWork); g(['add', '.'], siteWork); g(['commit', '-qm', 'Site A'], siteWork);
  g(['clone', '-q', '--bare', siteWork, siteBare]);
  fs.rmSync(repo, { recursive: true, force: true }); g(['clone', '-q', siteBare, repo]);
  // the folder the CMS runs (built from the repository by whoever starts the CMS; not a git checkout)
  fs.cpSync(path.join(TARGET, 'themes'), path.join(run, 'themes'), { recursive: true });
  const env = { HEMWEB_ROOT: run, HEMWEB_SITE_DIR: repo, DATA_DIR: path.join(run, 'data'), PUBLIC_DIR: path.join(cms, 'public'), HEMWEB_NPM: path.join(__dirname, 'fixtures', 'fake-npm.js'), HEMWEB_SUPERVISED: '1' };

  // settings and CI on (the repository is the site's own: its origin and branch)
  let srv = await start(cms, env);
  try {
    const admin = client(srv.base); await admin.login();
    assert.equal((await admin.put('/admin/api/updates/settings', { repo: 'file://' + cmsBare, branch: 'main' })).status, 200);
    assert.equal((await admin.put('/admin/api/updates/site/settings', { repo: 'file://' + siteBare, branch: 'main' })).status, 200);
    assert.equal((await admin.put('/admin/api/updates/ci', { enabled: true, deploy: true, interval: 5, runtime: false })).status, 200);
  } finally { await srv.stop(); }

  // commit B adds the tests and lists them: they run in this round already, with CMS_DIR
  fs.mkdirSync(path.join(siteWork, 'tools'));
  fs.writeFileSync(path.join(siteWork, 'tools', 'check.mjs'), SITE_TEST);
  fs.writeFileSync(path.join(siteWork, 'package.json'), JSON.stringify({ name: 'cst-site', version: '1.0.0', dependencies: {}, hemweb: { tests: ['tools/check.mjs'] } }));
  fs.writeFileSync(path.join(siteWork, 'site.txt'), 'B');
  g(['add', '.'], siteWork); g(['commit', '-qm', 'Site B'], siteWork); g(['push', '-q', siteBare, 'main'], siteWork);
  let r = await round(cms, env);
  try {
    assert.deepEqual(r.run.results.results.map((x) => [x.group, x.name, x.status]), [['Check', 'the website test gets the CMS', 'pass']]);
    assert.equal(g(['rev-parse', 'HEAD'], repo), g(['rev-parse', 'HEAD'], siteWork), 'commit B installed in the repository');
  } finally { await r.srv.stop(); }

  // commit C has no tests at all: skipped (not failed) and installed
  fs.rmSync(path.join(siteWork, 'tools'), { recursive: true, force: true });
  fs.writeFileSync(path.join(siteWork, 'package.json'), JSON.stringify({ name: 'cst-site', version: '1.0.0', dependencies: {} }));
  fs.writeFileSync(path.join(siteWork, 'site.txt'), 'C');
  g(['add', '-A', '.'], siteWork); g(['commit', '-qm', 'Site C'], siteWork); g(['push', '-q', siteBare, 'main'], siteWork);
  r = await round(cms, env);
  try {
    assert.deepEqual(r.run.results.results.map((x) => [x.group, x.name, x.status]), [['Website', 'The website has no tests', 'skip']]);
    assert.equal(r.run.results.summary.failed, 0);
    assert.equal(g(['rev-parse', 'HEAD'], repo), g(['rev-parse', 'HEAD'], siteWork), 'commit C installed');
  } finally { await r.srv.stop(); }
});
