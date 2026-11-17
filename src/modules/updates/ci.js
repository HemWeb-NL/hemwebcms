'use strict';
/*
 * Continuous integration (System → Continuous integration, permission system.update): watches the branch of the CMS
 * and of the website (when the site is a project of its own), and tests every new commit before it goes live.
 *
 *   watch     every few minutes: the newest commit of each branch (the same checks as the updates, with their tokens)
 *   test      a new commit is downloaded into data/ci/ (never over the running site), its packages are installed
 *             there, and its tests run there:
 *               the website   its own tests (module.tests), against the CMS that runs now
 *               the CMS       its own tests, and the website's tests against the new CMS
 *             the run is in Tests (history), as "CI: the website" / "CI: the CMS"
 *   deploy    (when switched on) only a commit whose tests passed is installed: exactly that commit, then the server
 *             restarts, and after the start all test suites run again on the live site (src/app.js)
 *   notify    a failed commit becomes a notification; it is not tested again until a newer commit arrives
 *   runtime   (switch "runtime") Node.js and npm as well: a newer Node.js LTS is tested with the CMS and the website
 *             before it is installed, a newer npm is installed and checked (modules/updates/runtime.js)
 */
const fs = require('fs');
const path = require('path');
const config = require('../../core/config');
const db = require('../../core/db');
const { git } = require('./git');

const CODE_DIR = path.resolve(__dirname, '..', '..', '..');
const WORK = () => path.join(config.DATA_DIR, 'ci');
const DEFAULTS = { enabled: false, interval: 5, deploy: true, runtime: true };
const settings = () => ({ ...DEFAULTS, ...(db.getSetting('ci', {}) || {}) });
const state = () => db.getSetting('ci_state', {}) || {};
const setState = (k, v) => db.setSetting('ci_state', { ...state(), [k]: { ...(state()[k] || {}), ...v } });
let busy = null;   // { target, sha, step, pct (0…1, for the progress bar) }

function saveSettings(b) {
  const next = { ...settings(), enabled: !!b.enabled, deploy: b.deploy !== false, runtime: b.runtime !== undefined ? !!b.runtime : settings().runtime, interval: Math.max(2, Math.min(240, Number(b.interval) || DEFAULTS.interval)) };
  db.setSetting('ci', next);
  return next;
}

const site = () => require('./site');
const cms = () => require('./index');
// what can be watched: the website (its own git checkout), and the CMS when it runs from a git checkout
function targets() {
  const out = [];
  if (site().applies()) out.push('site');
  const u = cms().status ? cms().status() : null;
  if (!u || u.mode === 'git' || (u.mode === 'external' && u.code_git)) out.push('cms');
  if (settings().runtime) out.push('runtime');
  return out;
}
// the tests of the website: the module that declares them for the site folder (module.tests)
function siteTests() {
  const root = path.resolve(config.ROOT);
  const m = require('../../core/modules').list().find((x) => x.tests && x.tests.dir && path.resolve(x.tests.dir) === root);
  return m ? { ...m.tests, name: m.name, id: m.id } : { dir: root, files: ['test'], name: 'Website' };
}

// The packages of a commit, from the ones installed now (live: the folder of the running CMS or site). The same lock
// file: the installed packages are used as they are (a link, nothing is installed); changed packages: a copy of the
// installed ones, and npm installs only what changed. So native packages (better-sqlite3, sharp) are never built from
// source here: that needs build tools (Python, a compiler) a server does not have.
async function npmInstall(dir, live, log) {
  const { npm } = require('../security/npm');
  const mods = path.join(live, 'node_modules'), here = path.join(dir, 'node_modules');
  const read = (d, f) => { try { return fs.readFileSync(path.join(d, f), 'utf8'); } catch { return null; } };
  const same = (f) => read(dir, f) === read(live, f);
  if (fs.existsSync(mods)) {
    if (same('package.json') && same('package-lock.json')) {
      fs.symlinkSync(mods, here, 'junction');
      log('The packages did not change: the installed packages are used.\n');
      return { code: 0, out: '' };
    }
    log('The packages changed: npm installs what changed, on a copy of the installed packages.\n');
    fs.cpSync(mods, here, { recursive: true, verbatimSymlinks: true });
  }
  return npm(['install', '--no-audit', '--no-fund'], dir, 25 * 60e3, log);
}
// removes a test folder; its node_modules may be a link to the installed packages, which stay
function clean(dir) {
  const here = path.join(dir, 'node_modules');
  try { if (fs.lstatSync(here).isSymbolicLink()) { try { fs.unlinkSync(here); } catch { fs.rmdirSync(here); } } } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
}

/** Tests one commit of one target in its own folder; { status, run, sha }. */
async function test(target, by) {
  const t = target === 'site' ? site() : cms();
  const s = target === 'site' ? site().fullSettings() : cms().fullSettings();
  const dir = path.join(WORK(), target);
  clean(dir);
  fs.mkdirSync(WORK(), { recursive: true });
  let log = '';
  const add = (x) => { log = (log + x).slice(-20000); };
  busy = { target, step: 'download', pct: 0.02 };
  const c = await git(['clone', '--depth', '1', '--branch', s.branch, s.repo, dir], { token: s.token, key: s.key, log: add, timeout: 15 * 60e3 });
  if (c.code !== 0) throw new Error('Downloading failed: ' + c.out.trim().split('\n').slice(-2).join(' '));
  const sha = (await git(['rev-parse', 'HEAD'], { cwd: dir })).out.trim();
  busy = { target, sha, step: 'packages', pct: 0.08 };
  const tests = require('../tests');
  const r = await tests.record(`ci:${target}`, `CI · ${sha.slice(0, 7)}`, async (progress) => {
    const inst = await npmInstall(dir, target === 'site' ? path.resolve(config.ROOT) : CODE_DIR, add);
    if (inst.code !== 0) return { summary: { failed: 1 }, error: 'Installing the packages failed:\n' + inst.out.slice(-1500), results: [] };
    busy = { target, sha, step: 'tests', pct: 0.2 };
    const runs = [];
    // the progress of each part, estimated from how many tests it had last time
    const siteEst = tests.estimate(siteTests().id ? 'module:' + siteTests().id : 'ci:site') || tests.estimate('ci:site');
    const parts = target === 'site' || !site().applies() ? 1 : 2;
    const part = (i, est) => (p) => { progress(p); if (busy) busy.pct = 0.2 + 0.78 * ((i + tests.fraction(p, est)) / parts); };
    if (target === 'site') {
      runs.push(['', await tests.runNodeTests({ ...siteTests(), dir, env: { ...(siteTests().env || {}), HEMWEB_CMS: CODE_DIR } }, part(0, siteEst))]);
    } else {
      runs.push(['CMS · ', await tests.runNodeTests({ dir, files: ['test'], name: 'Hemweb CMS' }, part(0, Math.max(0, tests.estimate('ci:cms') - (parts > 1 ? siteEst : 0))))]);
      // the website on the new CMS
      if (site().applies()) runs.push(['Website · ', await tests.runNodeTests({ ...siteTests(), env: { ...(siteTests().env || {}), HEMWEB_CMS: dir } }, part(1, siteEst))]);
    }
    const results = runs.flatMap(([prefix, o]) => (o.results || []).map((x) => ({ ...x, group: prefix + x.group })));
    const errors = runs.map(([, o]) => o.error).filter(Boolean);
    const n = (st) => results.filter((x) => x.status === st).length;
    return { summary: { total: results.length, passed: n('pass'), failed: n('fail') + errors.length, warnings: n('warn'), skipped: n('skip') }, results, ...(errors.length ? { error: errors.join('\n') } : {}) };
  });
  clean(dir);
  void t;
  return { sha, ...r };
}

/** One round: every watched branch with a commit that was not tested yet. */
async function poll({ by = 'CI', force = false } = {}) {
  if (busy) return { busy };
  const done = [];
  try {
    for (const target of targets()) {
      if (target === 'runtime') {
        const r = await runtimeRound(by, force);
        if (r) { done.push(r); if (r.restart) break; }
        continue;
      }
      const t = target === 'site' ? site() : cms();
      let ck;
      try { ck = await t.check(); } catch (e) { setState(target, { error: e.message, checked_at: new Date().toISOString() }); continue; }
      const sha = ck.latest && ck.latest.sha;
      setState(target, { checked_at: new Date().toISOString(), latest: sha, error: null });
      if (!sha || !ck.available) continue;
      if (!force && state()[target].tested === sha) continue;
      const r = await test(target, by);
      setState(target, { tested: r.sha, status: r.status, run: r.id, tested_at: new Date().toISOString(), message: ck.latest.message || '' });
      done.push({ target, ...r });
      const label = target === 'site' ? 'the website' : 'the CMS';
      if (r.status === 'fail') {
        require('../notifications').send({ type: 'tests', title: 'CI: a new commit of {} failed its tests ({})', args: [label, r.sha.slice(0, 7)], body: ck.latest.message || '', link: '#/tests/' + r.id });
        continue;
      }
      if (settings().deploy) {
        setState(target, { deployed: r.sha, deployed_at: new Date().toISOString() });
        require('../notifications').send({ type: 'updates', title: 'CI: {} is updated to {} (its tests passed)', args: [label, r.sha.slice(0, 7)], body: ck.latest.message || '', link: '#/system' });
        // exactly the tested commit; the server restarts, and all tests run again after the start
        t.update({ by: `CI ${r.sha.slice(0, 7)}`, sha: r.sha });
        break;   // one restart at a time; the other branch is next round
      }
    }
  } catch (e) { console.error('[ci]', e.message); } finally { busy = null; }
  return { done };
}

// ---------- Node.js and npm ----------
const now = () => new Date().toISOString();
const notify = (type, title, args, body, link) => { try { require('../notifications').send({ type, title, args, body: body || '', link }); } catch {} };
async function runtimeRound(by, force) {
  const rt = require('./runtime');
  let v;
  try { v = await rt.check(); } catch (e) { setState('runtime', { error: e.message, checked_at: now() }); return null; }
  setState('runtime', { checked_at: now(), error: null, node_current: v.node.current, node_latest: v.node.latest || null, npm_current: v.npm.current || null, npm_latest: v.npm.latest || null });
  const st = state().runtime || {};
  // a newer Node.js: tested first (once per version), installed when its tests pass
  if (v.node.update && v.node.latest) {
    if (force || st.tested !== v.node.latest) {
      busy = { target: 'runtime', sha: `Node.js ${v.node.latest}`, step: 'download', pct: 0.02 };
      const r = await rt.test(v.node.latest, { by, siteTests, siteApplies: site().applies(), step: (s, pct) => { busy = { ...busy, step: s, pct }; } });
      setState('runtime', { tested: v.node.latest, status: r.status, run: r.id, tested_at: now() });
      if (r.status === 'fail') { notify('tests', 'CI: Node.js {} failed the tests', [v.node.latest], '', '#/tests/' + r.id); return { target: 'runtime', ...r }; }
    }
    const tested = state().runtime || {};
    if (settings().deploy && tested.status !== 'fail' && tested.deployed !== v.node.latest) {
      busy = { target: 'runtime', sha: `Node.js ${v.node.latest}`, step: 'install', pct: 0.98 };
      setState('runtime', { deployed: v.node.latest, deployed_at: now() });
      const m = require('../security/maintenance');
      try { m.updateNode({ by: `CI · Node.js ${v.node.latest}` }); } catch (e) { setState('runtime', { error: e.message }); return { target: 'runtime', status: 'fail', error: e.message }; }
      for (let i = 0; i < 240 && !(m.view() || {}).finished; i++) await new Promise((r) => setTimeout(r, 500));
      const job = m.view() || {};
      if (job.state !== 'done') {
        setState('runtime', { error: job.error || 'Node.js could not be installed' });
        notify('updates', 'CI: Node.js {} passed its tests but could not be installed', [v.node.latest], job.error, '#/system');
        return { target: 'runtime', status: 'fail', error: job.error };
      }
      notify('updates', 'CI: Node.js is updated to {} (its tests passed)', [v.node.latest], '', '#/system');
      return { target: 'runtime', status: 'pass', restart: true };
    }
  }
  // a newer npm (when Node.js has nothing to install now): installed, checked, the previous one back when it fails
  if (settings().deploy && v.npm.update && v.npm.latest && (force || st.npm_tried !== v.npm.latest)) {
    busy = { target: 'runtime', sha: `npm ${v.npm.latest}`, step: 'npm', pct: 0.3 };
    setState('runtime', { npm_tried: v.npm.latest });
    const r = await rt.updateNpm(v.npm.latest, { by: 'CI' });
    setState('runtime', { npm_status: r.status, npm_error: r.error || null, npm_at: now(), ...(r.status === 'pass' ? { npm_deployed: v.npm.latest, npm_current: v.npm.latest } : {}) });
    if (r.status === 'pass') notify('updates', 'CI: npm is updated to {}', [v.npm.latest], '', '#/system');
    else notify('updates', 'CI: npm {} could not be installed', [v.npm.latest], r.error, '#/system');
    return { target: 'runtime', npm: r };
  }
  return null;
}

let timer = null;
function start() {
  if (timer || process.env.NODE_ENV === 'test' && process.env.HEMWEB_CI !== 'on') return;
  let last = 0;
  timer = setInterval(() => {
    const s = settings();
    if (!s.enabled || busy || Date.now() - last < s.interval * 60e3) return;
    if (require('../tests').isRunning()) return;
    last = Date.now();
    poll().catch(() => {});
  }, 30e3);
  timer.unref();
}

const status = () => ({ settings: settings(), state: state(), busy, targets: targets() });

module.exports = { start, poll, status, saveSettings, test };
