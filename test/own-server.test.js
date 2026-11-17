'use strict';
// A site with its own server (start({ serve }), e.g. HTTPS from the launcher): the CMS calls itself on a local HTTP
// listener (the tests), and live editing (socket.io) answers there as well as on the site's server.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawn } = require('child_process');
const { client, tmpDir, TARGET, ADMIN, wait } = require('./helpers');

test('own server: the site, live editing and the CMS’s own tests', async () => {
  const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'own-server.js')], {
    cwd: TARGET, env: { ...process.env, HEMWEB_ROOT: TARGET, DATA_DIR: tmpDir('own'), PORT: '0', ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  try {
    const port = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('did not start:\n' + log)), 20000);
      const on = (d) => { log += d; const m = /running on own-server \(port (\d+)/.exec(log); if (m) { clearTimeout(t); resolve(+m[1]); } };
      child.stdout.on('data', on); child.stderr.on('data', on);
    });
    const base = `http://localhost:${port}`;
    assert.equal((await fetch(base + '/socket.io/socket.io.min.js')).status, 200);
    const admin = client(base); await admin.login();
    const id = (await admin.post('/admin/api/tests/run', { suite: 'functional' })).json.id;
    let run;
    for (let i = 0; i < 300; i++) { run = (await admin.get('/admin/api/tests/runs/' + id)).json.run; if (run.status !== 'running') break; await wait(200); }
    const find = (name) => run.results.results.find((x) => x.name === name);
    assert.equal(find('Live editing (websocket server) answers').status, 'pass', find('Live editing (websocket server) answers').message);
    const scripts = run.results.results.find((x) => /scripts and translations/.test(x.name));
    assert.ok(scripts, run.results.results.map((x) => x.name).join('\n'));
    assert.equal(scripts.status, 'pass', scripts.message);
  } finally { child.kill('SIGTERM'); await new Promise((r) => { child.once('exit', r); setTimeout(r, 4000); }); }
});
