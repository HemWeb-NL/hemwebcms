'use strict';
// Website updates: a site that is a git checkout of its own (HEMWEB_ROOT next to the CMS) is updated from its
// repository with an access token: check, fast-forward, never over changes on the server, restore.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { startServer, client, tmpDir, TARGET, wait } = require('./helpers');

const g = (args, cwd) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString().trim();

test('Website update: check, update from the repository, refuse local changes, restore', async () => {
  // the repository of the site, and the site on the server: a clone of it
  const work = tmpDir('site-work'), bare = tmpDir('site-repo') + '.git', root = tmpDir('site-root');
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'example-site', version: '1.0.0', dependencies: {} }));
  fs.writeFileSync(path.join(work, 'page.txt'), 'version 1');
  g(['init', '-q', '-b', 'main'], work); g(['add', '.'], work); g(['commit', '-qm', 'Version 1'], work);
  g(['clone', '-q', '--bare', work, bare]);
  fs.rmSync(root, { recursive: true, force: true });
  g(['clone', '-q', bare, root]);
  fs.cpSync(path.join(TARGET, 'themes'), path.join(root, 'themes'), { recursive: true });
  fs.appendFileSync(path.join(root, '.git', 'info', 'exclude'), '\nthemes/\ndata/\n');
  const v1 = g(['rev-parse', 'HEAD'], root);

  const dataDir = path.join(root, 'data');
  const env = { HEMWEB_ROOT: root, DATA_DIR: dataDir, PUBLIC_DIR: path.join(TARGET, 'public'), HEMWEB_NPM: path.join(__dirname, 'fixtures', 'fake-npm.js'), HEMWEB_SUPERVISED: '1' };
  const srv = await startServer(env, { dataDir });
  try {
    const admin = client(srv.base); await admin.login();
    let st = (await admin.get('/admin/api/updates/site')).json;
    assert.equal(st.applies, true);
    assert.equal(st.installed.name, 'example-site');
    assert.equal(st.installed.sha, v1);
    assert.equal(st.settings.repo, bare, 'the checkout’s own origin by default');
    assert.equal(st.settings.branch, 'main');
    // the CMS's own updates are not about this folder
    assert.notEqual((await admin.get('/admin/api/updates')).json.mode, undefined);

    // an access token is stored encrypted and never sent back
    assert.equal((await admin.put('/admin/api/updates/site/settings', { repo: 'file://' + bare, branch: 'main', token: 'site-token-1' })).status, 200);
    st = (await admin.get('/admin/api/updates/site')).json;
    assert.equal(st.settings.has_token, true);
    assert.equal(JSON.stringify(st).includes('site-token-1'), false);

    // a new version in the repository
    fs.writeFileSync(path.join(work, 'page.txt'), 'version 2');
    fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'example-site', version: '2.0.0', dependencies: {} }));
    g(['commit', '-qam', 'Version 2'], work); g(['push', '-q', bare, 'main'], work);
    const v2 = g(['rev-parse', 'HEAD'], work);
    const c = (await admin.post('/admin/api/updates/site/check', {})).json;
    assert.equal(c.latest.sha, v2);
    assert.equal(c.available, true);

    // changes made on the server: never updated over them
    fs.writeFileSync(path.join(root, 'page.txt'), 'edited on the server');
    const run = async () => {
      assert.equal((await admin.post('/admin/api/updates/site/install', { restart: false })).status, 202);
      let job; for (let i = 0; i < 200; i++) { job = (await admin.get('/admin/api/updates/site')).json.job; if (job && job.finished) break; await wait(100); }
      return job;
    };
    let job = await run();
    assert.equal(job.state, 'failed');
    assert.match(job.error, /changes that are not in git \(page\.txt\)/);
    assert.equal(fs.readFileSync(path.join(root, 'page.txt'), 'utf8'), 'edited on the server', 'the change on the server is kept');
    g(['checkout', '--', 'page.txt'], root);

    // the update: fast-forward to the new version, waiting for the next start
    job = await run();
    assert.equal(job.state, 'done', job.log);
    assert.equal(job.pct, 1, 'the progress bar is full');
    assert.equal(fs.readFileSync(path.join(root, 'page.txt'), 'utf8'), 'version 2');
    assert.equal(g(['rev-parse', 'HEAD'], root), v2);
    const pending = JSON.parse(fs.readFileSync(path.join(dataDir, 'site-update', 'pending.json'), 'utf8'));
    assert.deepEqual([pending.state, pending.from, pending.to], ['applied', v1, v2]);
    assert.equal(JSON.stringify(job).includes('site-token-1'), false, 'the token is not in the log');
    // the packages changed: installed at the next start, before anything loads them (a running server keeps them open on Windows)
    assert.match(job.log, /installed when the server starts again/);
    const queued = JSON.parse(fs.readFileSync(path.join(dataDir, 'package-install', 'pending.json'), 'utf8'));
    assert.deepEqual(queued.map((x) => x.dir), [fs.realpathSync(root) === root ? root : path.resolve(root)]);
  } finally { await srv.stop(); }

  // the next start confirms it; then the previous version can be put back
  const srv2 = await startServer(env, { dataDir });
  try {
    const admin = client(srv2.base); await admin.login();
    let st = (await admin.get('/admin/api/updates/site')).json;
    assert.equal(st.history[0].state, 'done');
    assert.equal(st.can_restore, true);
    assert.equal(fs.existsSync(path.join(dataDir, 'site-update', 'pending.json')), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'package-install', 'pending.json')), false);
    assert.deepEqual(st.packages.last.results.map((x) => x.code), [0]);
    const exited = new Promise((r) => srv2.child.once('exit', r));
    assert.equal((await admin.post('/admin/api/updates/site/restore', {})).status, 202);
    await exited;
    assert.equal(g(['rev-parse', 'HEAD'], root), v1);
    assert.equal(fs.readFileSync(path.join(root, 'page.txt'), 'utf8'), 'version 1');
  } finally { if (srv2.child.exitCode === null) await srv2.stop(); }
});

test('Website update: a site run from a build (HEMWEB_ROOT) with its repository elsewhere (HEMWEB_SITE_DIR)', async () => {
  // HemWeb's own site: the CMS runs an exported build of it, the code is a repository of its own
  const work = tmpDir('site2-work'), bare = tmpDir('site2-repo') + '.git', repo = tmpDir('site2-checkout'), run = tmpDir('site2-run');
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'built-site', version: '1.0.0', dependencies: {} }));
  g(['init', '-q', '-b', 'main'], work); g(['add', '.'], work); g(['commit', '-qm', 'One'], work);
  g(['clone', '-q', '--bare', work, bare]);
  fs.rmSync(repo, { recursive: true, force: true }); g(['clone', '-q', bare, repo]);
  const dataDir = tmpDir('site2-data');
  const srv = await startServer({ HEMWEB_ROOT: run, HEMWEB_SITE_DIR: repo, DATA_DIR: dataDir, HEMWEB_NPM: path.join(__dirname, 'fixtures', 'fake-npm.js'), HEMWEB_SUPERVISED: '1' }, { dataDir });
  try {
    const admin = client(srv.base); await admin.login();
    const st = (await admin.get('/admin/api/updates/site')).json;
    assert.equal(st.applies, true, 'the repository elsewhere is the website');
    assert.equal(st.installed.name, 'built-site');
    assert.equal(st.installed.sha, g(['rev-parse', 'HEAD'], repo));
    // the CMS's own updates stay with the CMS's folder
    const cms = (await admin.get('/admin/api/updates')).json;
    assert.equal(cms.mode, 'external');
    fs.writeFileSync(path.join(work, 'two.txt'), '2'); g(['add', '.'], work); g(['commit', '-qm', 'Two'], work); g(['push', '-q', bare, 'main'], work);
    assert.equal((await admin.post('/admin/api/updates/site/check', {})).json.available, true);
    assert.equal((await admin.post('/admin/api/updates/site/install', { restart: false })).status, 202);
    let job; for (let i = 0; i < 200; i++) { job = (await admin.get('/admin/api/updates/site')).json.job; if (job && job.finished) break; await wait(100); }
    assert.equal(job.state, 'done', JSON.stringify(job));
    assert.ok(fs.existsSync(path.join(repo, 'two.txt')), 'pulled into the repository');
    assert.ok(!fs.existsSync(path.join(run, 'two.txt')), 'not into the build the CMS runs');
  } finally { await srv.stop(); }
});
