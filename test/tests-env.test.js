'use strict';
// Test runs (src/modules/tests: the Tests page, the nightly run, the CI's run of the CMS and website tests) get the
// computer's own variables only, never the site's .env: on hemweb.nl the CI's run of the CMS tests failed 17 times
// because the tests' own CMS copies saw the live site's HemWeb link, HEMWEB_CMS_EXTERNAL and the rest.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

test('a test run does not see the site\'s settings, only the computer\'s and what it is given', async () => {
  // (DATA_DIR: a folder anyone may make; loading the CMS creates it, also on a machine without root)
  const site = { HEMWEB_CMS_EXTERNAL: '1', HEMWEB_URL: 'https://hemweb.nl', HEMWEB_SITE_TOKEN: 'site-secret', SMTP_PASS: 'smtp-secret', PASSWORD_PEPPER: 'pepper', ADMIN_PASSWORD: 'start', DATA_DIR: path.join(os.tmpdir(), 'hemweb-envtest-live', 'data'), MAILBOX_TOOL: 'C:\\hemweb\\tools\\mailbox.ps1' };
  const before = {};
  for (const [k, v] of Object.entries(site)) { before[k] = process.env[k]; process.env[k] = v; }
  process.env.HEMWEB_TEST_TARGET = 'dist';
  try {
    const tests = require('../src/modules/tests');
    const env = tests.testEnv({ CMS_DIR: '/cms', DATA_DIR: '' });
    for (const k of Object.keys(site)) assert.equal(env[k], undefined, k + ' is not passed on');
    assert.equal(env.CMS_DIR, '/cms', 'what the caller passes is there');
    assert.equal(env.NODE_ENV, 'test');
    assert.ok(env.PATH || env.Path, 'the path is kept');
    assert.equal(env.HEMWEB_TEST_TARGET, 'dist', 'test switches are kept');

    // and in a real run
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hemweb-envtest-'));
    fs.writeFileSync(path.join(dir, 'env.test.js'), `const { test } = require('node:test'); const assert = require('node:assert');
test('clean', () => { for (const k of ${JSON.stringify(Object.keys(site))}) assert.equal(process.env[k], undefined, k); assert.equal(process.env.CMS_DIR, '/cms'); });`);
    const r = await tests.runNodeTests({ dir, files: ['env.test.js'], name: 'env', env: { CMS_DIR: '/cms' } });
    assert.equal(r.summary.failed, 0, JSON.stringify(r.results));
    assert.equal(r.summary.passed, 1);
  } finally {
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    delete process.env.HEMWEB_TEST_TARGET;
  }
});
