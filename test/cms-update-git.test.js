'use strict';
// CMS updates from git (the CMS runs from a git checkout, as on a server that was set up with git clone):
// git pull from the repository, the run-tests marker for after the restart; a package-lock.json that npm
// rewrote on the server does not stop the pull.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { startServer, client, tmpDir, TARGET, wait } = require('./helpers');

const g = (args, cwd) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString().trim();

test('CMS update from git: pull the newest commit', async () => {
  const work = tmpDir('cmsgit-work'), bare = tmpDir('cmsgit-repo') + '.git', root = tmpDir('cmsgit-root');
  fs.mkdirSync(path.join(work, 'src'));
  fs.writeFileSync(path.join(work, 'src', 'version.txt'), '1');
  fs.writeFileSync(path.join(work, 'package-lock.json'), '{ "lockfileVersion": 3, "v": 1 }\n');
  g(['init', '-q', '-b', 'main'], work); g(['add', '.'], work); g(['commit', '-qm', 'One'], work);
  g(['clone', '-q', '--bare', work, bare]);
  fs.rmSync(root, { recursive: true, force: true });
  g(['clone', '-q', bare, root]);
  fs.cpSync(path.join(TARGET, 'themes'), path.join(root, 'themes'), { recursive: true });
  fs.appendFileSync(path.join(root, '.git', 'info', 'exclude'), '\nthemes/\ndata/\n');
  const dataDir = path.join(root, 'data');
  const srv = await startServer({ HEMWEB_ROOT: root, DATA_DIR: dataDir, PUBLIC_DIR: path.join(TARGET, 'public'), HEMWEB_SUPERVISED: '1' }, { dataDir });
  try {
    const admin = client(srv.base); await admin.login();
    assert.equal((await admin.get('/admin/api/updates')).json.mode, 'git');
    assert.equal((await admin.put('/admin/api/updates/settings', { repo: 'file://' + bare, branch: 'main' })).status, 200);
    // npm rewrote the lock file on the server (the install after the last update, or "Fix vulnerabilities")
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{ "lockfileVersion": 3, "v": "rewritten by npm" }\n');
    fs.writeFileSync(path.join(work, 'src', 'version.txt'), '2');
    fs.writeFileSync(path.join(work, 'package-lock.json'), '{ "lockfileVersion": 3, "v": 2 }\n');
    g(['commit', '-qam', 'Two'], work); g(['push', '-q', bare, 'main'], work);
    const two = g(['rev-parse', 'HEAD'], work);
    assert.equal((await admin.post('/admin/api/updates/install', { restart: false })).status, 202);
    let job; for (let i = 0; i < 100; i++) { job = (await admin.get('/admin/api/updates')).json.job; if (job && job.finished) break; await wait(100); }
    assert.equal(job.state, 'done', job.error + '\n' + job.log);
    assert.equal(job.pct, 1);
    assert.equal(g(['rev-parse', 'HEAD'], root), two);
    assert.equal(fs.readFileSync(path.join(root, 'src', 'version.txt'), 'utf8'), '2');
    assert.ok(fs.existsSync(path.join(dataDir, 'cms-update', 'run-tests')), 'the tests run after the restart');
    // (git on Windows checks text files out with CRLF when core.autocrlf is on, as on the server)
    assert.equal(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8').replace(/\r\n/g, '\n'), '{ "lockfileVersion": 3, "v": 2 }\n', 'the lock file from git');
    const kept = fs.readdirSync(path.join(dataDir, 'package-backups')).filter((f) => f.startsWith('package-lock-'));
    assert.equal(kept.length, 1); assert.match(fs.readFileSync(path.join(dataDir, 'package-backups', kept[0]), 'utf8'), /rewritten by npm/);
    assert.match(job.log, /package-lock\.json was changed on this server by npm/);
    assert.equal(job.result.packages, true, 'the packages are installed again at the next start');
    assert.equal(g(['status', '--porcelain', '--untracked-files=no'], root), '');
  } finally { await srv.stop(); }
});
