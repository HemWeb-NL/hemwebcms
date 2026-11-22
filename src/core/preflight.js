'use strict';
/*
 * Package installs that wait for the next start. On Windows a running server keeps its native packages open
 * (better-sqlite3's .node file), so npm cannot replace them while the site runs ("EPERM: operation not permitted,
 * unlink …"). An update that changes the packages therefore queues the install (queue()) and restarts; the next start
 * runs it here (run()), before anything that loads a package. The launcher calls run() first: server.js, or the
 * launcher of a site that is a project of its own (TheorieDelft's hemweb.js).
 *
 *   <DATA_DIR>/package-install/pending.json   [{ dir, args, by, reason }]
 *   <DATA_DIR>/package-install/last.json      { at, results: [{ dir, args, code, out }] }   (shown with the updates)
 * Only fs, path and child_process: nothing here loads a package.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

function dataDir() {
  try { return require('./config').DATA_DIR; } catch { /* config not loadable yet */ }
  const root = process.env.HEMWEB_ROOT || process.cwd();
  return path.resolve(root, process.env.DATA_DIR || 'data');
}
const dir = () => path.join(dataDir(), 'package-install');
const file = (n) => path.join(dir(), n);
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };

/** An install of the packages in `folder` at the next start (one per folder; the newest wins). */
function queue({ dir: folder, args = ['install', '--ignore-scripts', '--no-audit', '--no-fund'], by = '', reason = '' }) {
  const list = (read(file('pending.json')) || []).filter((x) => path.resolve(x.dir) !== path.resolve(folder));
  list.push({ dir: path.resolve(folder), args, by, reason, at: new Date().toISOString() });
  write(file('pending.json'), list);
  return list;
}
const pending = () => read(file('pending.json')) || [];
const last = () => read(file('last.json'));

function npm(folder, args) {
  const fake = process.env.HEMWEB_NPM;
  const r = spawnSync(fake ? process.execPath : (process.platform === 'win32' ? 'npm.cmd' : 'npm'), fake ? [fake, ...args] : args, {
    cwd: folder, encoding: 'utf8', windowsHide: true, shell: !fake && process.platform === 'win32', timeout: 30 * 60e3, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, npm_config_cache: path.join(dataDir(), 'npm-cache'), npm_config_update_notifier: 'false', npm_config_fund: 'false', TEMP: os.tmpdir(), TMP: os.tmpdir() } });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}` };
}

/** The packages in package.json's dependencies that are not in node_modules (code pulled without npm install). */
function missing(folder) {
  let pkg; try { pkg = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')); } catch { return []; }
  return Object.keys(pkg.dependencies || {}).filter((n) => !fs.existsSync(path.join(folder, 'node_modules', n, 'package.json'))).sort();
}

/**
 * At the very start: runs the queued installs (npm, or the script in HEMWEB_NPM in tests). With { root } (the CMS's
 * own folder) it also installs packages that package.json needs but node_modules lacks: after a git pull, a copy from
 * Sourcetree or an update by hand. Tried once per set of missing packages, so a failing install never blocks every start.
 */
function run(log = console.log, { root } = {}) {
  let list;
  try { list = read(file('pending.json')); } catch { list = null; }
  const results = [];
  if (Array.isArray(list) && list.length) {
    fs.rmSync(file('pending.json'), { force: true });   // once: a failing install never blocks every start
    for (const x of list) {
      if (!x || !x.dir || !fs.existsSync(path.join(x.dir, 'package.json'))) continue;
      log(`[update] installing the packages in ${x.dir} (npm ${x.args.join(' ')})`);
      const r = npm(x.dir, x.args);
      results.push({ dir: x.dir, args: x.args, by: x.by, reason: x.reason, code: r.code, out: r.out.slice(-20000) });
      log(r.code === 0 ? '[update] packages installed' : `[update] installing the packages failed (exit code ${r.code}):\n${r.out.slice(-2000)}`);
    }
  }
  if (root && process.env.HEMWEB_NO_AUTO_INSTALL !== '1') {
    const miss = missing(root);
    const tried = read(file('auto.json'));
    if (miss.length && !(tried && tried.missing && tried.missing.join() === miss.join() && Date.now() - Date.parse(tried.at) < 864e5)) {
      write(file('auto.json'), { at: new Date().toISOString(), missing: miss });
      log(`[packages] ${miss.join(', ')} ${miss.length === 1 ? 'is' : 'are'} missing (package.json changed without npm install): installing`);
      const args = ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'];
      const r = npm(root, args);
      const still = missing(root);
      results.push({ dir: root, args, by: 'start', reason: 'missing packages: ' + miss.join(', '), code: r.code, out: r.out.slice(-20000) });
      log(r.code === 0 && !still.length ? '[packages] installed' : `[packages] could not install ${still.join(', ') || 'the packages'}: run npm install in ${root}\n${r.out.slice(-1500)}`);
    } else if (miss.length) log(`[packages] ${miss.join(', ')} still missing: run npm install in ${root}`);
  }
  if (!results.length) return null;
  write(file('last.json'), { at: new Date().toISOString(), results });
  return results;
}

module.exports = { queue, run, pending, last, missing };
