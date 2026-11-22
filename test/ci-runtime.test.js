'use strict';
// Continuous integration of Node.js and npm: a newer Node.js is tested with the CMS (and the website) before it is
// installed; a failing one is not installed; a newer npm is installed and checked.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, tmpDir, wait } = require('./helpers');

const TEST = (ok) => `const { test } = require('node:test'); const assert = require('node:assert'); const path = require('path');
test('runs with the new Node.js', () => { assert.equal(process.env.PATH.split(path.delimiter)[0], process.env.HEMWEB_TEST_EXPECT_NODE_DIR); assert.equal(${ok ? 1 : 2}, 1); });\n`;

test('CI: a new Node.js is tested first, a new npm is installed and checked', async () => {
  // a stand-in for the CMS (its tests) and for the downloaded Node.js (a link to this one, in its own folder)
  const cms = tmpDir('rt-cms');
  fs.mkdirSync(path.join(cms, 'test'), { recursive: true });
  fs.writeFileSync(path.join(cms, 'package.json'), JSON.stringify({ name: 'cms', version: '1.0.0' }));
  fs.writeFileSync(path.join(cms, 'test', 'node.test.js'), TEST(false));
  const nodeDir = tmpDir('rt-node'); fs.mkdirSync(nodeDir, { recursive: true });
  const nodeBin = path.join(nodeDir, process.platform === 'win32' ? 'node.exe' : 'node');
  // a link to this Node.js; on Windows without admin rights a symlink isn't allowed: a hard link, else a copy
  try { fs.symlinkSync(process.execPath, nodeBin); } catch { try { fs.linkSync(process.execPath, nodeBin); } catch { fs.copyFileSync(process.execPath, nodeBin); } }
  const state = path.join(tmpDir('rt-npm'), 'npm-version');
  fs.mkdirSync(path.dirname(state), { recursive: true });
  const srv = await startServer({ HEMWEB_TEST_NODE_LATEST: 'v99.0.0', HEMWEB_TEST_NPM_LATEST: '11.6.2', HEMWEB_CI_NODE_BIN: nodeBin, HEMWEB_CI_CMS_SOURCE: cms, HEMWEB_TEST_EXPECT_NODE_DIR: nodeDir,
    HEMWEB_NPM: path.join(__dirname, 'fixtures', 'fake-npm.js'), HEMWEB_FAKE_NPM_STATE: state });
  try {
    const admin = client(srv.base); await admin.login();
    assert.equal((await admin.put('/admin/api/updates/settings', { repo: 'file:///nonexistent/cms.git', branch: 'main' })).status, 200);
    assert.equal((await admin.put('/admin/api/updates/ci', { enabled: true, deploy: true, interval: 5, runtime: true })).status, 200);
    const round = async (force) => {
      assert.equal((await admin.post('/admin/api/updates/ci/run', { force })).status, 202);
      let st, pcts = [];
      for (let i = 0; i < 300; i++) { await wait(200); st = (await admin.get('/admin/api/updates/ci')).json; if (st.busy) pcts.push(st.busy.pct); else if (i > 2) break; }
      assert.ok(pcts.every((x) => typeof x === 'number' && x >= 0 && x <= 1), pcts.join());
      return st;
    };
    let st = (await admin.get('/admin/api/updates/ci')).json;
    assert.ok(st.targets.includes('runtime'));

    // the new Node.js fails the tests: not installed
    st = await round(false);
    assert.equal(st.state.runtime.node_latest, 'v99.0.0');
    assert.equal(st.state.runtime.tested, 'v99.0.0');
    assert.equal(st.state.runtime.status, 'fail');
    assert.equal(st.state.runtime.deployed, undefined, 'a failing Node.js is not installed');
    const run = (await admin.get(`/admin/api/tests/runs/${st.state.runtime.run}`)).json.run;
    assert.equal(run.suite_name, 'Automatic updates: Node.js and npm');
    // the new npm was tried on the packages too (with the new Node.js), and worked
    assert.deepEqual(run.results.results.map((x) => [x.group, x.status]), [['npm', 'pass'], ['CMS · Node', 'fail']]);
    assert.equal(st.state.runtime.npm_tried, undefined, 'npm is not blamed for the failure of Node.js');
    // the console: every step, with its output; the tests' step failed and shows which test
    const secs = st.console.sections;
    assert.equal(st.console.status, 'fail');
    assert.deepEqual(secs.map((x) => x.title).slice(0, 4), ['Looking for updates', 'Node.js v99.0.0: downloading', 'HemWeb CMS: a copy of the installed version', 'HemWeb CMS: packages for Node.js v99.0.0']);
    assert.match(secs[0].text, /To test and install together: Node\.js v99\.0\.0, npm 11\.6\.2/);
    const npmSec = secs.find((x) => /^npm 11\.6\.2: trying it/.test(x.title));
    assert.equal(npmSec.status, 'ok');
    const testSec = secs.find((x) => /^Tests: HemWeb CMS on Node\.js v99\.0\.0/.test(x.title));
    assert.equal(testSec.status, 'fail');
    assert.match(testSec.text, /✗ Node › runs with the new Node\.js/);
    assert.match(testSec.text, /0 passed, 1 failed/);
    assert.equal(secs[secs.length - 1].title, 'Result');
    assert.ok(((await admin.get('/admin/api/notifications')).json.items || []).some((n) => /Node\.js .* failed the tests/.test(n.title)));
    assert.equal((await admin.get('/admin/api/security/maintenance')).json.job, null, 'nothing installed');

    // fixed: the tests pass (with the new Node.js first on the PATH), and it is installed (in a test it never is: it says so)
    fs.writeFileSync(path.join(cms, 'test', 'node.test.js'), TEST(true));
    st = await round(true);
    assert.equal(st.state.runtime.status, 'pass', JSON.stringify(st.state.runtime));
    assert.equal(st.state.runtime.deployed, 'v99.0.0');
    const m = (await admin.get('/admin/api/security/maintenance')).json;
    assert.equal(m.job.kind, 'node');
    assert.match(st.state.runtime.error, /Windows/);

    // next round: Node.js is not tried again; npm is updated and checked
    st = await round(false);
    assert.equal(st.state.runtime.npm_status, 'pass', JSON.stringify(st.state.runtime));
    assert.equal(st.state.runtime.npm_deployed, '11.6.2');
    assert.equal(fs.readFileSync(state, 'utf8'), '11.6.2');
    assert.ok(((await admin.get('/admin/api/notifications')).json.items || []).some((n) => /installed \{\}/.test(n.title) && JSON.stringify(n).includes('npm 11.6.2')));
  } finally { await srv.stop(); }
});
