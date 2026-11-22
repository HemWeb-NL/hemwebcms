'use strict';
// The tests of a site (or of the CMS) on a server: the server installed only what runs (npm ci --omit=dev), so the
// devDependencies the tests need are not there. The test runner puts them in a folder of its own in the CMS's data, at
// the versions of the lock file, without changing the installed folder, and installs them again only when those change.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir('test-packages-data');
process.env.HEMWEB_NPM = path.join(__dirname, 'fixtures', 'fake-npm.js');
const tests = require('../src/modules/tests');

test('a site’s tests get the devDependencies the server did not install, never in its own folder', async () => {
  const site = tmpDir('test-packages-site');
  fs.mkdirSync(path.join(site, 'test'), { recursive: true });
  fs.mkdirSync(path.join(site, 'node_modules', 'runtime-pkg'), { recursive: true });
  fs.writeFileSync(path.join(site, 'node_modules', 'runtime-pkg', 'package.json'), JSON.stringify({ name: 'runtime-pkg', version: '1.0.0' }));
  const write = (devVersion) => {
    fs.writeFileSync(path.join(site, 'package.json'), JSON.stringify({ name: 'klant-site', dependencies: { 'runtime-pkg': '^1.0.0' }, devDependencies: { 'dev-only-pkg': '^1.0.0', '@scope/tool': '^2.0.0' } }));
    fs.writeFileSync(path.join(site, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/runtime-pkg': { version: '1.0.0' }, 'node_modules/dev-only-pkg': { version: devVersion, dev: true }, 'node_modules/@scope/tool': { version: '2.0.1', dev: true } } }));
  };
  write('1.4.2');
  fs.writeFileSync(path.join(site, 'test', 'uses-dev.test.js'), `const { test } = require('node:test'); const assert = require('node:assert');
test('the devDependencies are there', () => { assert.ok(require('dev-only-pkg').version.startsWith('1.')); assert.equal(require('@scope/tool').version, '2.0.1'); });\n`);

  let log = '';
  const run = () => tests.runNodeTests({ dir: site, files: ['test'], name: 'Site', log: (x) => { log += x; } });
  let r = await run();
  assert.equal(r.summary.failed, 0, JSON.stringify(r.results) + log);
  assert.equal(r.summary.passed, 1);
  assert.match(log, /npm adds @scope\/tool@2\.0\.1, dev-only-pkg@1\.4\.2 in a folder of their own/);
  assert.ok(!fs.existsSync(path.join(site, 'node_modules', 'dev-only-pkg')), 'the installed folder is not changed');
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR, 'test-packages', 'klant-site', 'node_modules', 'dev-only-pkg', 'package.json')));

  // the next run: nothing installed again
  log = '';
  r = await run();
  assert.equal(r.summary.passed, 1);
  assert.doesNotMatch(log, /npm adds/);

  // a new version in the lock file: installed again
  write('1.5.0');
  log = '';
  r = await run();
  assert.equal(r.summary.passed, 1);
  assert.match(log, /dev-only-pkg@1\.5\.0/);
  assert.equal(require(path.join(process.env.DATA_DIR, 'test-packages', 'klant-site', 'node_modules', 'dev-only-pkg')).version, '1.5.0');

  // everything installed (as in a CI copy): nothing to add
  assert.equal(await tests.devPackages(path.join(process.env.DATA_DIR, 'test-packages', 'klant-site')), null);
});
