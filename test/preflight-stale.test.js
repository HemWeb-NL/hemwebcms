'use strict';
// The start-up install (src/core/preflight.js): an update that changes only package versions (no new names in
// package.json) is installed too, for the CMS's folder and for a site of its own.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-preflight-'));
process.env.DATA_DIR = path.join(tmp, 'data');
process.env.HEMWEB_ROOT = tmp;
// "npm install": puts every non-dev package of package-lock.json in node_modules at its version, and counts the runs
const npm = path.join(tmp, 'npm.js');
fs.writeFileSync(npm, `const fs = require('fs'), path = require('path');
fs.appendFileSync(path.join(process.cwd(), 'npm-runs'), process.argv.slice(2).join(' ') + '\\n');
if (process.env.FAKE_NPM_FAIL) process.exit(1);
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
for (const [k, p] of Object.entries(lock.packages)) if (k && !p.dev) { fs.mkdirSync(k, { recursive: true }); fs.writeFileSync(path.join(k, 'package.json'), JSON.stringify({ name: k.split('node_modules/').pop(), version: p.version })); }
`);
process.env.HEMWEB_NPM = npm;
const preflight = require('../src/core/preflight');

function project(name, lockPackages, installed) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, dependencies: { a: '^1.0.0' }, devDependencies: { t: '^1.0.0' } }));
  fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { name }, ...lockPackages } }));
  for (const [k, v] of Object.entries(installed)) { fs.mkdirSync(path.join(dir, k), { recursive: true }); fs.writeFileSync(path.join(dir, k, 'package.json'), JSON.stringify({ version: v })); }
  return dir;
}
const runs = (dir) => { try { return fs.readFileSync(path.join(dir, 'npm-runs'), 'utf8').trim().split('\n').filter(Boolean).length; } catch { return 0; } };
const LOCK = {
  'node_modules/a': { version: '1.1.0' },
  'node_modules/a/node_modules/b': { version: '2.0.1' },
  'node_modules/t': { version: '1.0.0', dev: true },
  'node_modules/@img/win': { version: '0.1.0', optional: true },
};

test('stale() sees changed versions and new packages underneath, not dev or optional ones', () => {
  const dir = project('versions', LOCK, { 'node_modules/a': '1.0.0' });
  assert.deepEqual(preflight.missing(dir), [], 'every name of package.json is there');
  assert.deepEqual(preflight.stale(dir), ['a 1.0.0 → 1.1.0', 'b']);
  const ok = project('in-step', LOCK, { 'node_modules/a': '1.1.0', 'node_modules/a/node_modules/b': '2.0.1' });
  assert.deepEqual(preflight.stale(ok), []);
  const noLock = project('no-lock', {}, {});
  fs.rmSync(path.join(noLock, 'package-lock.json'));
  assert.deepEqual(preflight.stale(noLock), ['a'], 'without a lock file: the missing names');
});

test('at the start the CMS and the site are brought in step with their lock files, once', () => {
  const cms = project('cms', LOCK, { 'node_modules/a': '1.0.0', 'node_modules/a/node_modules/b': '2.0.1' });
  const site = project('site', LOCK, { 'node_modules/a': '1.1.0', 'node_modules/a/node_modules/b': '2.0.0' });
  const fine = project('fine', LOCK, { 'node_modules/a': '1.1.0', 'node_modules/a/node_modules/b': '2.0.1' });
  const lines = [];
  const r = preflight.run((l) => lines.push(l), { root: [cms, site, fine] });
  assert.equal(r.length, 2);
  assert.ok(r.every((x) => x.code === 0 && x.args.includes('--omit=dev')));
  assert.deepEqual([preflight.stale(cms), preflight.stale(site)], [[], []]);
  assert.equal(runs(fine), 0, 'a folder in step is left alone');
  assert.ok(lines.some((l) => /a 1\.0\.0 → 1\.1\.0/.test(l)), lines.join('\n'));
  // in step now: nothing more to do
  assert.equal(preflight.run(() => {}, { root: [cms, site] }), null);
  assert.equal(runs(cms), 1);
});

test('a failing install is tried once a day, not at every start', () => {
  const dir = project('failing', LOCK, { 'node_modules/a': '1.0.0' });
  process.env.FAKE_NPM_FAIL = '1';
  try {
    const lines = [];
    assert.equal(preflight.run((l) => lines.push(l), { root: dir })[0].code, 1);
    assert.ok(lines.some((l) => /could not install/.test(l)));
    assert.equal(preflight.run(() => {}, { root: dir }), null);
    assert.equal(runs(dir), 1);
  } finally { delete process.env.FAKE_NPM_FAIL; }
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
