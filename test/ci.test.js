'use strict';
// Continuous integration: a new commit of the website is tested in its own folder; a commit whose tests pass is
// installed (and the server restarts), one that fails is not.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { startServer, client, tmpDir, TARGET, wait } = require('./helpers');

const g = (args, cwd) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString().trim();
// the site's tests use a package of the site: the installed packages are used in the test folder
const TEST = (ok) => `const { test } = require('node:test'); const assert = require('node:assert');\ntest('the site works', () => { assert.equal(require('ci-marker'), 'installed'); assert.equal(${ok ? 1 : 2}, 1); });\n`;

test('CI: a new commit is tested first; only a passing one is installed', async () => {
  const work = tmpDir('ci-work'), bare = tmpDir('ci-repo') + '.git', root = tmpDir('ci-root');
  fs.mkdirSync(path.join(work, 'test'));
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'ci-site', version: '1.0.0', dependencies: {} }));
  fs.writeFileSync(path.join(work, 'test', 'site.test.js'), TEST(true));
  g(['init', '-q', '-b', 'main'], work); g(['add', '.'], work); g(['commit', '-qm', 'Version 1'], work);
  g(['clone', '-q', '--bare', work, bare]);
  fs.rmSync(root, { recursive: true, force: true });
  g(['clone', '-q', bare, root]);
  fs.cpSync(path.join(TARGET, 'themes'), path.join(root, 'themes'), { recursive: true });
  fs.appendFileSync(path.join(root, '.git', 'info', 'exclude'), '\nthemes/\ndata/\nnode_modules/\n');
  fs.mkdirSync(path.join(root, 'node_modules', 'ci-marker'), { recursive: true });
  fs.writeFileSync(path.join(root, 'node_modules', 'ci-marker', 'index.js'), "module.exports = 'installed';");
  fs.writeFileSync(path.join(root, 'node_modules', 'ci-marker', 'package.json'), '{"name":"ci-marker","version":"1.0.0"}');
  const v1 = g(['rev-parse', 'HEAD'], root);
  const dataDir = path.join(root, 'data');
  const env = { HEMWEB_ROOT: root, DATA_DIR: dataDir, PUBLIC_DIR: path.join(TARGET, 'public'), HEMWEB_NPM: path.join(__dirname, 'fixtures', 'fake-npm.js'), HEMWEB_SUPERVISED: '1' };
  const pcts = [];   // the progress bar while a commit is tested
  const runCi = async (admin) => {
    assert.equal((await admin.post('/admin/api/updates/ci/run', {})).status, 202);
    let st; for (let i = 0; i < 300; i++) { await wait(200); st = (await admin.get('/admin/api/updates/ci')).json; if (st.busy) pcts.push(st.busy.pct); if (!st.busy && st.state.site && st.state.site.tested_at) break; }
    return st;
  };

  // a commit whose tests fail: tested, not installed
  let srv = await startServer(env, { dataDir });
  try {
    const admin = client(srv.base); await admin.login();
    assert.equal((await admin.put('/admin/api/updates/settings', { repo: 'file:///nonexistent/cms.git', branch: 'main' })).status, 200);
    assert.equal((await admin.put('/admin/api/updates/ci', { enabled: true, deploy: true, interval: 5 })).status, 200);
    fs.writeFileSync(path.join(work, 'test', 'site.test.js'), TEST(false)); g(['commit', '-qam', 'Broken'], work); g(['push', '-q', bare, 'main'], work);
    const broken = g(['rev-parse', 'HEAD'], work);
    const st = await runCi(admin);
    assert.equal(st.state.site.tested, broken);
    assert.equal(st.state.site.status, 'fail');
    assert.ok(pcts.every((x) => typeof x === 'number' && x >= 0 && x <= 1), pcts.join());
    assert.equal(g(['rev-parse', 'HEAD'], root), v1, 'a failed commit is not installed');
    const run = (await admin.get(`/admin/api/tests/runs/${st.state.site.run}`)).json.run;
    assert.equal(run.suite_name, 'Automatic updates: the website');
    assert.deepEqual(run.results.results.map((x) => [x.name, x.status]), [['the site works', 'fail']]);
    const notes = (await admin.get('/admin/api/notifications')).json.items || [];
    assert.ok(notes.some((n) => /failed its tests/.test(n.title)), 'a notification');

    // the fix: tested, passes, installed (the server restarts)
    fs.writeFileSync(path.join(work, 'test', 'site.test.js'), TEST(true)); g(['commit', '-qam', 'Fixed'], work); g(['push', '-q', bare, 'main'], work);
    const fixed = g(['rev-parse', 'HEAD'], work);
    const exited = new Promise((r) => srv.child.once('exit', r));
    const st2 = await runCi(admin);
    assert.equal(st2.state.site.tested, fixed);
    assert.equal(st2.state.site.status, 'pass');
    await exited;
    assert.equal(g(['rev-parse', 'HEAD'], root), fixed, 'exactly the tested commit is installed');
    assert.equal(fs.readFileSync(path.join(root, 'node_modules', 'ci-marker', 'index.js'), 'utf8'), "module.exports = 'installed';", 'the installed packages are left as they are');
    assert.ok(!fs.existsSync(path.join(dataDir, 'ci', 'run')), 'the test folder is removed');
  } finally { if (srv.child.exitCode === null) await srv.stop(); }

  // after the restart: nothing new to test
  srv = await startServer(env, { dataDir });
  try {
    const admin = client(srv.base); await admin.login();
    const st = (await admin.get('/admin/api/updates/ci')).json;
    assert.equal(st.state.site.deployed, g(['rev-parse', 'HEAD'], root));
    assert.equal((await admin.get('/admin/api/updates/site')).json.history[0].state, 'done');
  } finally { await srv.stop(); }
});
