'use strict';
/*
 * Node.js and npm in continuous integration (modules/updates/ci.js, the target "runtime"):
 *
 *   Node.js   a newer LTS is tested before it is installed: its official build (nodejs.org, SHA-256 checked) is
 *             unpacked into data/ci/node/, the CMS and the website are copied into data/ci/runtime/ as they run now
 *             (their git commit, or their files), their packages are copied too and rebuilt for the new Node.js
 *             (native packages such as better-sqlite3 get the ready-made build for that version), and all their
 *             tests run with the new Node.js. Only when they pass is it installed (Security → maintenance: the
 *             Windows installer, the service stops and starts again).
 *   npm       a newer npm is installed when Node.js is up to date (or its update did not pass), and checked
 *             afterwards: when npm no longer works for the installed packages, the previous npm is put back.
 *
 * Tests: HEMWEB_CI_NODE_BIN stands in for the downloaded Node.js; the newest versions come from
 * HEMWEB_TEST_NODE_LATEST / HEMWEB_TEST_NPM_LATEST (security/maintenance.js).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const config = require('../../core/config');
const { git } = require('./git');

const WIN = process.platform === 'win32';
const CODE_DIR = path.resolve(__dirname, '..', '..', '..');
const WORK = () => path.join(config.DATA_DIR, 'ci');
const maintenance = () => require('../security/maintenance');

/** The newest versions and what this server runs: { node: { current, latest, update }, npm: { … } }. */
async function check() { return maintenance().versions(); }

// ---------- the new Node.js, unpacked next to the tests ----------
function dist(version) {
  const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'ia32' ? 'x86' : 'x64';
  if (WIN) return { file: `node-${version}-win-${arch}.zip`, dir: `node-${version}-win-${arch}`, bin: 'node.exe', cli: path.join('node_modules', 'npm', 'bin', 'npm-cli.js') };
  const plat = process.platform === 'darwin' ? 'darwin' : 'linux';
  return { file: `node-${version}-${plat}-${arch}.tar.gz`, dir: `node-${version}-${plat}-${arch}`, bin: path.join('bin', 'node'), cli: path.join('lib', 'node_modules', 'npm', 'bin', 'npm-cli.js') };
}
async function fetchNode(version, log) {
  if (process.env.HEMWEB_CI_NODE_BIN) return { bin: process.env.HEMWEB_CI_NODE_BIN, cli: null, version };
  const d = dist(version), into = path.join(WORK(), 'node'), home = path.join(into, d.dir);
  const ready = () => ({ bin: path.join(home, d.bin), cli: path.join(home, d.cli), version });
  if (fs.existsSync(path.join(home, d.bin))) { log(`Node.js ${version} is already here\n`); return ready(); }
  // only the newest one is kept
  fs.rmSync(into, { recursive: true, force: true }); fs.mkdirSync(into, { recursive: true });
  const base = `https://nodejs.org/dist/${version}/`;
  log(`Downloading ${base}${d.file}\n`);
  const sums = await (await fetch(base + 'SHASUMS256.txt', { signal: AbortSignal.timeout(30e3) })).text();
  const want = (sums.split('\n').find((l) => l.trim().endsWith(' ' + d.file)) || '').split(/\s+/)[0];
  if (!/^[0-9a-f]{64}$/.test(want)) throw new Error('No checksum for ' + d.file);
  const buf = Buffer.from(await (await fetch(base + d.file, { signal: AbortSignal.timeout(15 * 60e3) })).arrayBuffer());
  if (crypto.createHash('sha256').update(buf).digest('hex') !== want) throw new Error('The download of Node.js does not match its SHA-256 checksum');
  log('SHA-256 ok\n');
  const archive = path.join(into, d.file); fs.writeFileSync(archive, buf);
  // tar unpacks zip files too (Windows 10 / Server 2019 and later)
  const t = await run('tar', ['-xf', archive, '-C', into], { log });
  fs.rmSync(archive, { force: true });
  if (t.code !== 0 || !fs.existsSync(path.join(home, d.bin))) throw new Error('Unpacking Node.js failed');
  return ready();
}

function run(cmd, args, { cwd, env, log = () => {}, timeout = 20 * 60e3 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: env || process.env, windowsHide: true });
    let out = '';
    const add = (x) => { const s = x.toString(); out = (out + s).slice(-200e3); log(s); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const t = setTimeout(() => { add(`\n[stopped after ${Math.round(timeout / 60e3)} minutes]\n`); child.kill('SIGKILL'); }, timeout);
    child.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: e.message }); });
    child.on('close', (code) => { clearTimeout(t); resolve({ code, out }); });
  });
}
// the environment for the new Node.js: its folder first on the PATH, so npm, node-gyp and child processes use it
function envFor(node) {
  const { env } = require('../security/npm');
  const e = { ...process.env, ...env() };
  e.PATH = path.dirname(node.bin) + path.delimiter + (process.env.PATH || '');
  if (WIN) e.Path = e.PATH;
  return e;
}

// ---------- the CMS and the site as they run now, with their packages for the new Node.js ----------
// git: a clone of the commit that runs (local, no network); otherwise a copy of the files
async function copyCode(src, dest, log) {
  if (fs.existsSync(path.join(src, '.git'))) {
    const c = await git(['clone', '--quiet', '--no-hardlinks', src, dest], { log });
    if (c.code !== 0) throw new Error(`Copying ${src} failed`);
    return;
  }
  fs.cpSync(src, dest, { recursive: true, filter: (p) => { const rel = path.relative(src, p); return !rel || !/^(data|\.git)([\\/]|$)|(^|[\\/])node_modules([\\/]|$)/.test(rel); } });
}
async function packagesFor(node, src, dest, log) {
  const mods = path.join(src, 'node_modules');
  if (!fs.existsSync(mods)) return;
  log(`Copying the packages of ${src}\n`);
  fs.cpSync(mods, path.join(dest, 'node_modules'), { recursive: true, verbatimSymlinks: true });
  log('Rebuilding the native packages for the new Node.js (npm rebuild)\n');
  const r = node.cli ? await run(node.bin, [node.cli, 'rebuild', '--no-audit', '--no-fund'], { cwd: dest, env: envFor(node), log })
    : await require('../security/npm').npm(['rebuild'], dest, 20 * 60e3, log);
  if (r.code !== 0) throw new Error('The packages could not be rebuilt for the new Node.js:\n' + r.out.slice(-1500));
}
function clean(dir) {
  try { for (const x of fs.readdirSync(dir)) { const nm = path.join(dir, x, 'node_modules'); try { if (fs.lstatSync(nm).isSymbolicLink()) fs.unlinkSync(nm); } catch {} } } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * Tests a Node.js version: { status, id, version }. step(name, pct) reports how far it is (for the progress bar).
 */
async function test(version, { by = 'CI', step = () => {}, siteTests, siteApplies } = {}) {
  const tests = require('../tests');
  const dir = path.join(WORK(), 'runtime');
  clean(dir); fs.mkdirSync(dir, { recursive: true });
  let log = '';
  const add = (x) => { log = (log + x).slice(-20000); };
  try {
    return await tests.record('ci:runtime', `${by} · Node.js ${version}`, async (progress) => {
      try {
        step('download', 0.03);
        const node = await fetchNode(version, add);
        step('packages', 0.12);
        const cmsDir = path.join(dir, 'cms');
        // (tests: HEMWEB_CI_CMS_SOURCE, a small stand-in for the CMS)
        const cmsSrc = process.env.HEMWEB_CI_CMS_SOURCE || CODE_DIR;
        await copyCode(cmsSrc, cmsDir, add);
        await packagesFor(node, cmsSrc, cmsDir, add);
        let siteDir = null;
        if (siteApplies) {
          siteDir = path.join(dir, 'site');
          await copyCode(path.resolve(config.ROOT), siteDir, add);
          await packagesFor(node, path.resolve(config.ROOT), siteDir, add);
        }
        const parts = siteDir ? 2 : 1, runs = [];
        const part = (i, est) => (p) => { progress(p); step('tests', 0.2 + 0.78 * ((i + tests.fraction(p, est)) / parts)); };
        const env = { PATH: envFor(node).PATH };
        step('tests', 0.2);
        runs.push(['CMS · ', await tests.runNodeTests({ dir: cmsDir, files: ['test'], name: 'Hemweb CMS', node: node.bin, env }, part(0, 0))]);
        if (siteDir) {
          const st = siteTests();
          runs.push(['Website · ', await tests.runNodeTests({ ...st, dir: siteDir, node: node.bin, env: { ...(st.env || {}), ...env, HEMWEB_CMS: cmsDir } }, part(1, tests.estimate(st.id ? 'module:' + st.id : 'ci:site')))]);
        }
        const results = runs.flatMap(([prefix, o]) => (o.results || []).map((x) => ({ ...x, group: prefix + x.group })));
        const errors = runs.map(([, o]) => o.error).filter(Boolean);
        const n = (s) => results.filter((x) => x.status === s).length;
        return { summary: { total: results.length, passed: n('pass'), failed: n('fail') + errors.length, warnings: n('warn'), skipped: n('skip') }, results, node: version, ...(errors.length ? { error: errors.join('\n') } : {}) };
      } catch (e) {
        return { summary: { failed: 1 }, error: e.message + (log ? '\n\n' + log.slice(-3000) : ''), results: [], node: version };
      }
    }).then((r) => ({ ...r, version }));
  } finally { clean(dir); }
}

/** Installs npm's newest version and checks it; puts the previous one back when npm no longer works here. */
async function updateNpm(latest, { by = 'CI', log = () => {} } = {}) {
  const { npm } = require('../security/npm');
  const version = async () => ((await npm(['-v'], CODE_DIR, 30e3)).out || '').trim().split('\n').pop();
  const before = await version();
  const lsBefore = (await npm(['ls', '--omit=dev', '--depth=0'], CODE_DIR, 2 * 60e3)).code;
  const m = maintenance();
  m.updateNpm({ by });
  for (let i = 0; i < 1200 && !(m.view() || {}).finished; i++) await new Promise((r) => setTimeout(r, 500));
  const job = m.view() || {};
  if (job.state !== 'done') return { status: 'fail', error: job.error || 'npm could not be updated', before };
  const after = await version();
  const lsAfter = (await npm(['ls', '--omit=dev', '--depth=0'], CODE_DIR, 2 * 60e3)).code;
  if (after !== latest || (lsAfter !== 0 && lsBefore === 0)) {
    log(`npm ${after} does not work here: npm ${before} is put back\n`);
    await npm(['install', '-g', `npm@${before}`, '--no-audit', '--no-fund'], CODE_DIR, 10 * 60e3, log);
    return { status: 'fail', error: after !== latest ? `npm ${latest} was not installed (npm says ${after})` : `npm ${after} cannot read the installed packages: npm ${before} is back`, before, after };
  }
  return { status: 'pass', before, after };
}

module.exports = { check, test, updateNpm, dist, fetchNode, WIN };
