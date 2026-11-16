'use strict';
// CMS updates: check a repository, build the new version, trial start, install on restart, keep data, restore.
// The "repository" is a local git repository with a stand-in CMS whose build writes a tiny server.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { startServer, client, tmpDir, TARGET, wait } = require('./helpers');

const BUILD = `const fs = require('fs'); const path = require('path');
const d = path.join(__dirname, '..', 'dist'); fs.rmSync(d, { recursive: true, force: true });
const w = (f, s) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), s); };
w('server.js', "require('http').createServer((q, r) => r.end('new cms')).listen(process.env.PORT, '127.0.0.1', () => console.log('Hemweb CMS 99.0.0 running on http://localhost:' + process.env.PORT));");
w('package.json', JSON.stringify({ name: 'hemwebcms', version: '99.0.0', dependencies: {} }));
w('themes/hemweb/theme.js', 'module.exports = { name: "new theme" };');
w('modules/README.txt', 'modules');
w('public/admin/index.html', '<html></html>');`;

function fakeRepo() {
  const work = tmpDir('repo-work'), bare = tmpDir('repo') + '.git';
  fs.mkdirSync(path.join(work, 'build'), { recursive: true });
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'hemwebcms', version: '99.0.0', scripts: { build: 'node build/build.js' } }));
  fs.writeFileSync(path.join(work, 'build', 'build.js'), BUILD);
  const g = (args, cwd) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  g(['init', '-q', '-b', 'main'], work); g(['add', '.'], work); g(['commit', '-qm', 'Version 99'], work);
  g(['clone', '-q', '--bare', work, bare]);
  return 'file://' + bare;
}
// runs server.js once and waits for it to stop (an update being put in place stops the CMS)
const runOnce = (env) => new Promise((resolve) => {
  const c = spawn(process.execPath, [path.join(TARGET, 'server.js')], { env: { ...process.env, NODE_ENV: 'test', ...env } });
  let out = ''; c.stdout.on('data', (x) => (out += x)); c.stderr.on('data', (x) => (out += x));
  const t = setTimeout(() => c.kill(), 30e3);
  c.on('exit', (code) => { clearTimeout(t); resolve({ code, out }); });
});

test('CMS update: check, build, trial start, install on restart, data kept, restore', async () => {
  const repo = fakeRepo();
  const root = tmpDir('site');
  fs.cpSync(path.join(TARGET, 'themes'), path.join(root, 'themes'), { recursive: true });
  const dataDir = path.join(root, 'data');
  const env = { HEMWEB_ROOT: root, DATA_DIR: dataDir, PUBLIC_DIR: path.join(TARGET, 'public'), HEMWEB_NPM: path.join(__dirname, 'fixtures', 'fake-npm.js'), HEMWEB_SUPERVISED: '1' };
  let srv = await startServer(env, { dataDir });
  try {
    const admin = client(srv.base); await admin.login();
    assert.equal((await admin.put('/admin/api/updates/settings', { repo, branch: 'main', token: 'secret-token-1' })).status, 200);
    let st = (await admin.get('/admin/api/updates')).json;
    assert.equal(st.mode, 'built'); assert.equal(st.settings.has_token, true); assert.equal(JSON.stringify(st).includes('secret-token-1'), false, 'the token never leaves the server');
    const c = (await admin.post('/admin/api/updates/check', {})).json;
    assert.match(c.latest.sha, /^[0-9a-f]{40}$/);

    // build + trial start on a copy, staged for the next start
    assert.equal((await admin.post('/admin/api/updates/install', { restart: false })).status, 202);
    let job; for (let i = 0; i < 200; i++) { job = (await admin.get('/admin/api/updates/job')).json.job; if (job.finished) break; await wait(150); }
    assert.equal(job.state, 'done', job.log);
    assert.equal(job.result.to, '99.0.0');
    assert.match(job.log, /Trial start/); assert.match(job.log, /GET \/ → 200/);
    const pending = JSON.parse(fs.readFileSync(path.join(dataDir, 'cms-update', 'pending.json'), 'utf8'));
    assert.equal(pending.state, 'staged'); assert.ok(fs.existsSync(path.join(pending.staged, 'server.js')));
    assert.equal(fs.existsSync(path.join(root, 'server.js')), false, 'nothing replaced while running');
  } finally { await srv.stop(); }

  // next start: the new files go in place before anything loads, then the CMS restarts
  const r1 = await runOnce(env);
  assert.equal(r1.code, 1, r1.out); assert.match(r1.out, /\[update\] installing Hemweb CMS 99\.0\.0/);
  assert.match(fs.readFileSync(path.join(root, 'server.js'), 'utf8'), /new cms/);
  assert.match(fs.readFileSync(path.join(root, 'themes', 'hemweb', 'theme.js'), 'utf8'), /new theme/);
  assert.ok(fs.existsSync(path.join(dataDir, 'cms.sqlite')), 'the data is kept');
  const applied = JSON.parse(fs.readFileSync(path.join(dataDir, 'cms-update', 'pending.json'), 'utf8'));
  assert.equal(applied.state, 'applied');
  assert.ok(fs.existsSync(path.join(applied.backup, 'themes', 'hemweb', 'theme.js')), 'the old theme is in the backup');

  // the CMS starts (here: still from the test's own code) and confirms the update
  srv = await startServer(env, { dataDir });
  try {
    const admin = client(srv.base); await admin.login();
    const st = (await admin.get('/admin/api/updates')).json;
    assert.equal(st.history[0].state, 'done'); assert.equal(st.history[0].to, '99.0.0'); assert.equal(st.can_restore, true);
    assert.equal(st.pending, null);
    // restore the previous version
    const exited = new Promise((r) => srv.child.once('exit', r));
    assert.equal((await admin.post('/admin/api/updates/restore', {})).status, 202);
    assert.equal(await exited, 1);
  } finally { if (srv.child.exitCode === null) await srv.stop(); }
  const r2 = await runOnce(env);
  assert.equal(r2.code, 1, r2.out); assert.match(r2.out, /putting Hemweb CMS .* back/);
  assert.equal(fs.existsSync(path.join(root, 'server.js')), false, 'the files the update added are gone');
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'themes', 'hemweb', 'theme.js'), 'utf8'), /new theme/, 'the old theme is back');
});

test('CMS update: a CMS whose code runs from another folder (HEMWEB_CMS_EXTERNAL=1) does not install into the site folder', async () => {
  const root = tmpDir('site-ext');
  fs.cpSync(path.join(TARGET, 'themes'), path.join(root, 'themes'), { recursive: true });
  const dataDir = path.join(root, 'data');
  const srv = await startServer({ HEMWEB_ROOT: root, DATA_DIR: dataDir, PUBLIC_DIR: path.join(TARGET, 'public'), HEMWEB_CMS_EXTERNAL: '1' }, { dataDir });
  try {
    const admin = client(srv.base); await admin.login();
    const st = (await admin.get('/admin/api/updates')).json;
    assert.equal(st.mode, 'external'); assert.equal(st.can_restore, false);
    const r = await admin.post('/admin/api/updates/install', {});
    assert.equal(r.status, 400); assert.match(r.json.error, /not from the site folder/);
    assert.equal((await admin.post('/admin/api/updates/restore', {})).status, 400);
    assert.equal(fs.existsSync(path.join(dataDir, 'cms-update', 'pending.json')), false);
    assert.equal(fs.existsSync(path.join(root, 'server.js')), false);
  } finally { await srv.stop(); }
});
