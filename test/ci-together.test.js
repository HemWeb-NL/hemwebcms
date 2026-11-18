'use strict';
// Automatic updates: when the CMS and the website both have a new commit, they are tested together (the CMS's tests
// and the website's tests on the new CMS, one run) and installed together, with one restart; the console shows
// every step.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { client, tmpDir, TARGET, wait } = require('./helpers');

const g = (args, cwd) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString().trim();
const CMS_TEST = (marker) => `const { test } = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const path = require('path');
test('the CMS works', () => { assert.equal(fs.readFileSync(path.join(__dirname, '..', 'marker.txt'), 'utf8'), '${marker}'); });\n`;
const SITE_TEST = `const { test } = require('node:test'); const assert = require('node:assert'); const fs = require('fs'); const path = require('path');
test('the site works on the new CMS', () => { assert.equal(fs.readFileSync(path.join(process.env.HEMWEB_CMS, 'marker.txt'), 'utf8'), '2'); assert.equal(fs.readFileSync(path.join(__dirname, '..', 'site.txt'), 'utf8'), 'B'); });\n`;

// a server that runs a CMS from its own git checkout (as on a server set up with git clone)
function start(cms, env) {
  const child = spawn(process.execPath, [path.join(cms, 'server.js')], { cwd: cms, env: { ...process.env, PORT: '0', ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD: 'Admin-password-123', NODE_ENV: 'test', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Server did not start:\n' + log)), 30000);
    const on = (d) => { log += d; const m = /running on http:\/\/localhost:(\d+)/.exec(log); if (m) { clearTimeout(t); resolve({ child, base: `http://localhost:${m[1]}`, log: () => log, stop: () => new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill('SIGTERM'); }) }); } };
    child.stdout.on('data', on); child.stderr.on('data', on);
    child.on('exit', (c) => { clearTimeout(t); reject(new Error(`Server exited (${c}):\n${log}`)); });
  });
}

test('automatic updates: a new CMS and a new website are tested together and installed together', async () => {
  // the CMS: a copy of this one in git, with one small test of its own
  const cmsWork = tmpDir('tog-cmsw'), cmsBare = tmpDir('tog-cmsr') + '.git', cms = tmpDir('tog-cms');
  for (const f of ['src', 'public', 'themes', 'modules', 'brand', 'scripts', 'server.js', 'package.json', 'package-lock.json']) if (fs.existsSync(path.join(TARGET, f))) fs.cpSync(path.join(TARGET, f), path.join(cmsWork, f), { recursive: true });
  fs.mkdirSync(path.join(cmsWork, 'test'));
  fs.writeFileSync(path.join(cmsWork, 'marker.txt'), '1');
  fs.writeFileSync(path.join(cmsWork, 'test', 'cms.test.js'), CMS_TEST('2'));
  fs.writeFileSync(path.join(cmsWork, '.gitignore'), 'node_modules\ndata/\n');
  g(['init', '-q', '-b', 'main'], cmsWork); g(['add', '.'], cmsWork); g(['commit', '-qm', 'CMS 1'], cmsWork);
  g(['clone', '-q', '--bare', cmsWork, cmsBare]);
  fs.rmSync(cms, { recursive: true, force: true }); g(['clone', '-q', cmsBare, cms]);
  fs.symlinkSync(path.join(TARGET, 'node_modules'), path.join(cms, 'node_modules'), 'junction');
  // the website: a project of its own in git, with a test that needs the new CMS
  const siteWork = tmpDir('tog-sitew'), siteBare = tmpDir('tog-siter') + '.git', root = tmpDir('tog-site');
  fs.mkdirSync(path.join(siteWork, 'test'));
  fs.writeFileSync(path.join(siteWork, 'package.json'), JSON.stringify({ name: 'tog-site', version: '1.0.0', dependencies: {} }));
  fs.writeFileSync(path.join(siteWork, 'site.txt'), 'A');
  fs.writeFileSync(path.join(siteWork, 'test', 'site.test.js'), SITE_TEST);
  g(['init', '-q', '-b', 'main'], siteWork); g(['add', '.'], siteWork); g(['commit', '-qm', 'Site A'], siteWork);
  g(['clone', '-q', '--bare', siteWork, siteBare]);
  fs.rmSync(root, { recursive: true, force: true }); g(['clone', '-q', siteBare, root]);
  fs.cpSync(path.join(TARGET, 'themes'), path.join(root, 'themes'), { recursive: true });
  fs.appendFileSync(path.join(root, '.git', 'info', 'exclude'), '\nthemes/\ndata/\nnode_modules/\n');
  const dataDir = path.join(root, 'data');
  const env = { HEMWEB_ROOT: root, DATA_DIR: dataDir, PUBLIC_DIR: path.join(cms, 'public'), HEMWEB_NPM: path.join(__dirname, 'fixtures', 'fake-npm.js'), HEMWEB_SUPERVISED: '1' };

  let srv = await start(cms, env);
  try {
    const admin = client(srv.base); await admin.login();
    assert.equal((await admin.put('/admin/api/updates/settings', { repo: 'file://' + cmsBare, branch: 'main' })).status, 200);
    assert.equal((await admin.put('/admin/api/updates/site/settings', { repo: 'file://' + siteBare, branch: 'main' })).status, 200);
    assert.equal((await admin.put('/admin/api/updates/ci', { enabled: true, deploy: true, interval: 5, runtime: false })).status, 200);
    // both get a new commit; the website's needs the new CMS
    fs.writeFileSync(path.join(cmsWork, 'marker.txt'), '2'); g(['commit', '-qam', 'CMS 2'], cmsWork); g(['push', '-q', cmsBare, 'main'], cmsWork);
    fs.writeFileSync(path.join(siteWork, 'site.txt'), 'B'); g(['commit', '-qam', 'Site B'], siteWork); g(['push', '-q', siteBare, 'main'], siteWork);
    const cms2 = g(['rev-parse', 'HEAD'], cmsWork), siteB = g(['rev-parse', 'HEAD'], siteWork);

    const exits = [];
    srv.child.on('exit', () => exits.push(Date.now()));
    assert.equal((await admin.post('/admin/api/updates/ci/run', {})).status, 202);
    let st, live = null;
    for (let i = 0; i < 600 && srv.child.exitCode === null; i++) {
      await wait(200);
      try { st = (await admin.get('/admin/api/updates/ci')).json; } catch { break; }
      // the console while it runs
      if (st.busy && st.console && st.console.status === 'running') live = st.console;
    }
    for (let i = 0; i < 100 && srv.child.exitCode === null; i++) await wait(100);
    assert.notEqual(srv.child.exitCode, null, 'the server restarts once everything is installed');
    assert.ok(live && live.sections.length, 'the console is there while it runs');
    assert.equal(g(['rev-parse', 'HEAD'], cms), cms2, 'the tested CMS commit is installed');
    assert.equal(g(['rev-parse', 'HEAD'], root), siteB, 'the tested website commit is installed');
  } finally { await srv.stop(); }

  // after the one restart: one run for both, the console of the round, nothing to do any more
  srv = await start(cms, env);
  try {
    const admin = client(srv.base); await admin.login();
    const st = (await admin.get('/admin/api/updates/ci')).json;
    assert.equal(st.state.cms.tested, st.state.cms.deployed);
    assert.equal(st.state.site.tested, st.state.site.deployed);
    assert.equal(st.state.cms.run, st.state.site.run, 'one run for both');
    const run = (await admin.get(`/admin/api/tests/runs/${st.state.site.run}`)).json.run;
    assert.equal(run.suite_name, 'Automatic updates: everything together');
    assert.deepEqual(run.results.results.map((x) => [x.group, x.name, x.status]), [['CMS · Cms', 'the CMS works', 'pass'], ['Website · Site', 'the site works on the new CMS', 'pass']]);
    const titles = st.console.sections.map((x) => x.title);
    assert.deepEqual(titles.map((t) => t.replace(/[0-9a-f]{7}/g, 'x')), ['Looking for updates', 'HemWeb CMS: downloading x', 'HemWeb CMS: packages', 'Website: downloading x', 'Website: packages',
      'Tests: HemWeb CMS x', 'Tests: website x on CMS x', 'Installing the website x', 'Installing the CMS x', 'Restarting']);
    assert.ok(st.console.sections.every((x) => x.status === 'ok'), JSON.stringify(st.console.sections.map((x) => [x.title, x.status])));
    assert.match(st.console.sections[0].text, /To test and install together: website [0-9a-f]{7}, CMS [0-9a-f]{7}/);
    assert.match(st.console.sections[5].text, /✓ Cms › the CMS works/);
    const notes = (await admin.get('/admin/api/notifications')).json.items || [];
    assert.ok(notes.some((n) => /installed \{\}/.test(n.title) && /website .*CMS/.test(JSON.stringify(n.args))), JSON.stringify(notes.map((n) => [n.title, n.args])));
    // nothing new: a round finds nothing to do
    assert.equal((await admin.post('/admin/api/updates/ci/run', {})).status, 202);
    let s2; for (let i = 0; i < 100; i++) { await wait(200); s2 = (await admin.get('/admin/api/updates/ci')).json; if (!s2.busy && s2.console && s2.console.started !== st.console.started) break; }
    assert.match(s2.console.sections[0].text, /Nothing new to test/);
  } finally { await srv.stop(); }
});
