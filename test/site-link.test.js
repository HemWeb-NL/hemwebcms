'use strict';
// A website folder of its own that is not in git yet (the server was installed while its repository or deploy key
// could not be made) is linked to its repository: the files are downloaded into the folder, local files that differ
// are kept first, .env and data stay, and from then on the normal website updates work.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { startServer, client, tmpDir, TARGET, wait } = require('./helpers');

const g = (args, cwd) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString().trim();

test('Website link: an unlinked website folder becomes a checkout of its repository', async () => {
  const work = tmpDir('link-work'), bare = tmpDir('link-repo') + '.git', root = tmpDir('link-root');
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'linked-site', version: '1.0.0', dependencies: {} }));
  fs.writeFileSync(path.join(work, '.gitignore'), '.env\ndata/\nnode_modules/\nthemes/\n');
  fs.mkdirSync(path.join(work, 'modules', 'own'), { recursive: true });
  fs.writeFileSync(path.join(work, 'modules', 'own', 'README.md'), 'from the repository');
  fs.writeFileSync(path.join(work, 'page.txt'), 'from the repository');
  g(['init', '-q', '-b', 'main'], work); g(['add', '.'], work); g(['commit', '-qm', 'Site'], work);
  g(['clone', '-q', '--bare', work, bare]);
  const sha = g(['rev-parse', 'HEAD'], work);

  // the folder on the server: themes, its own .env, a file that differs from the repository and one git doesn't know
  fs.cpSync(path.join(TARGET, 'themes'), path.join(root, 'themes'), { recursive: true });
  fs.writeFileSync(path.join(root, '.env'), 'KEEP=1\n');
  fs.writeFileSync(path.join(root, 'page.txt'), 'made on the server');
  fs.writeFileSync(path.join(root, 'notes.txt'), 'only here');
  const dataDir = path.join(root, 'data');
  const env = { HEMWEB_ROOT: root, DATA_DIR: dataDir, PUBLIC_DIR: path.join(TARGET, 'public'), HEMWEB_NPM: path.join(__dirname, 'fixtures', 'fake-npm.js'), HEMWEB_SUPERVISED: '1' };
  const srv = await startServer(env, { dataDir });
  try {
    const admin = client(srv.base); await admin.login();
    let st = (await admin.get('/admin/api/updates/site')).json;
    assert.equal(st.applies, false);
    assert.equal(st.adoptable, true, 'a folder of its own that can be linked');
    // without a repository there is nothing to link to
    assert.equal((await admin.post('/admin/api/updates/site/link', { restart: false })).status, 400);
    assert.equal((await admin.put('/admin/api/updates/site/settings', { repo: 'file://' + bare, branch: 'main' })).status, 200);
    assert.equal((await admin.post('/admin/api/updates/site/link', { restart: false })).status, 202);
    let job; for (let i = 0; i < 200; i++) { job = (await admin.get('/admin/api/updates/site')).json.job; if (job && job.finished) break; await wait(100); }
    assert.equal(job.state, 'done', job.log);
    assert.equal(g(['rev-parse', 'HEAD'], root), sha);
    assert.equal(fs.readFileSync(path.join(root, 'page.txt'), 'utf8'), 'from the repository');
    assert.equal(fs.readFileSync(path.join(root, 'modules', 'own', 'README.md'), 'utf8'), 'from the repository');
    assert.equal(fs.readFileSync(path.join(root, '.env'), 'utf8'), 'KEEP=1\n', '.env stays');
    assert.equal(fs.readFileSync(path.join(root, 'notes.txt'), 'utf8'), 'only here', 'files git does not know stay');
    // the file that differed is kept in the data folder
    const kept = fs.readdirSync(path.join(dataDir, 'site-link'));
    assert.equal(kept.length, 1);
    assert.equal(fs.readFileSync(path.join(dataDir, 'site-link', kept[0], 'page.txt'), 'utf8'), 'made on the server');

    // from now on it is a website of its own in git: the normal updates
    st = (await admin.get('/admin/api/updates/site')).json;
    assert.equal(st.applies, true);
    assert.equal(st.installed.name, 'linked-site');
    assert.equal(st.history[0].state, 'linked');
    assert.equal((await admin.post('/admin/api/updates/site/link', { restart: false })).status, 400, 'linked once');
    fs.writeFileSync(path.join(work, 'page.txt'), 'version 2'); g(['commit', '-qam', 'Two'], work); g(['push', '-q', bare, 'main'], work);
    assert.equal((await admin.post('/admin/api/updates/site/check', {})).json.available, true);
  } finally { await srv.stop(); }
});

test('Website link: a repository that holds .env or data/ is refused', async () => {
  const work = tmpDir('link2-work'), bare = tmpDir('link2-repo') + '.git', root = tmpDir('link2-root');
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'bad-site', version: '1.0.0' }));
  fs.writeFileSync(path.join(work, '.env'), 'SECRET=from-git\n');
  g(['init', '-q', '-b', 'main'], work); g(['add', '.'], work); g(['commit', '-qm', 'Bad'], work);
  g(['clone', '-q', '--bare', work, bare]);
  fs.cpSync(path.join(TARGET, 'themes'), path.join(root, 'themes'), { recursive: true });
  fs.writeFileSync(path.join(root, '.env'), 'KEEP=1\n');
  const dataDir = path.join(root, 'data');
  const srv = await startServer({ HEMWEB_ROOT: root, DATA_DIR: dataDir, PUBLIC_DIR: path.join(TARGET, 'public'), HEMWEB_SUPERVISED: '1' }, { dataDir });
  try {
    const admin = client(srv.base); await admin.login();
    await admin.put('/admin/api/updates/site/settings', { repo: 'file://' + bare, branch: 'main' });
    assert.equal((await admin.post('/admin/api/updates/site/link', { restart: false })).status, 202);
    let job; for (let i = 0; i < 200; i++) { job = (await admin.get('/admin/api/updates/site')).json.job; if (job && job.finished) break; await wait(100); }
    assert.equal(job.state, 'failed');
    assert.match(job.error, /belong to this server only \(\.env\)/);
    assert.equal(fs.readFileSync(path.join(root, '.env'), 'utf8'), 'KEEP=1\n');
  } finally { await srv.stop(); }
});
