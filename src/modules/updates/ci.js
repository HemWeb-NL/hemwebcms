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
 */
const fs = require('fs');
const path = require('path');
const config = require('../../core/config');
const db = require('../../core/db');
const { git } = require('./git');

const CODE_DIR = path.resolve(__dirname, '..', '..', '..');
const WORK = () => path.join(config.DATA_DIR, 'ci');
const DEFAULTS = { enabled: false, interval: 5, deploy: true };
const settings = () => ({ ...DEFAULTS, ...(db.getSetting('ci', {}) || {}) });
const state = () => db.getSetting('ci_state', {}) || {};
const setState = (k, v) => db.setSetting('ci_state', { ...state(), [k]: { ...(state()[k] || {}), ...v } });
let busy = null;   // { target, sha, step }

function saveSettings(b) {
  const next = { ...settings(), enabled: !!b.enabled, deploy: b.deploy !== false, interval: Math.max(2, Math.min(240, Number(b.interval) || DEFAULTS.interval)) };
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
  return out;
}
// the tests of the website: the module that declares them for the site folder (module.tests)
function siteTests() {
  const root = path.resolve(config.ROOT);
  const m = require('../../core/modules').list().find((x) => x.tests && x.tests.dir && path.resolve(x.tests.dir) === root);
  return m ? { ...m.tests, name: m.name } : { dir: root, files: ['test'], name: 'Website' };
}

async function npmInstall(dir, log) {
  const { npm } = require('../security/npm');
  const lock = fs.existsSync(path.join(dir, 'package-lock.json'));
  return npm([lock ? 'ci' : 'install', '--no-audit', '--no-fund'], dir, 25 * 60e3, log);
}

/** Tests one commit of one target in its own folder; { status, run, sha }. */
async function test(target, by) {
  const t = target === 'site' ? site() : cms();
  const s = target === 'site' ? site().fullSettings() : cms().fullSettings();
  const dir = path.join(WORK(), target);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(WORK(), { recursive: true });
  let log = '';
  const add = (x) => { log = (log + x).slice(-20000); };
  busy = { target, step: 'download' };
  const c = await git(['clone', '--depth', '1', '--branch', s.branch, s.repo, dir], { token: s.token, log: add, timeout: 15 * 60e3 });
  if (c.code !== 0) throw new Error('Downloading failed: ' + c.out.trim().split('\n').slice(-2).join(' '));
  const sha = (await git(['rev-parse', 'HEAD'], { cwd: dir })).out.trim();
  busy = { target, sha, step: 'packages' };
  const tests = require('../tests');
  const r = await tests.record(`ci:${target}`, `CI · ${sha.slice(0, 7)}`, async (progress) => {
    const inst = await npmInstall(dir, add);
    if (inst.code !== 0) return { summary: { failed: 1 }, error: 'Installing the packages failed:\n' + inst.out.slice(-1500), results: [] };
    busy = { target, sha, step: 'tests' };
    const runs = [];
    if (target === 'site') {
      runs.push(['', await tests.runNodeTests({ ...siteTests(), dir, env: { ...(siteTests().env || {}), HEMWEB_CMS: CODE_DIR } }, progress)]);
    } else {
      runs.push(['CMS · ', await tests.runNodeTests({ dir, files: ['test'], name: 'Hemweb CMS' }, progress)]);
      // the website on the new CMS
      if (site().applies()) runs.push(['Website · ', await tests.runNodeTests({ ...siteTests(), env: { ...(siteTests().env || {}), HEMWEB_CMS: dir } }, progress)]);
    }
    const results = runs.flatMap(([prefix, o]) => (o.results || []).map((x) => ({ ...x, group: prefix + x.group })));
    const errors = runs.map(([, o]) => o.error).filter(Boolean);
    const n = (st) => results.filter((x) => x.status === st).length;
    return { summary: { total: results.length, passed: n('pass'), failed: n('fail') + errors.length, warnings: n('warn'), skipped: n('skip') }, results, ...(errors.length ? { error: errors.join('\n') } : {}) };
  });
  fs.rmSync(dir, { recursive: true, force: true });
  void t;
  return { sha, ...r };
}

/** One round: every watched branch with a commit that was not tested yet. */
async function poll({ by = 'CI', force = false } = {}) {
  if (busy) return { busy };
  const done = [];
  try {
    for (const target of targets()) {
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
