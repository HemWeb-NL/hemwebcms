'use strict';
/*
 * Automatic updates (continuous integration; System → Automatic updates, permission system.update): watches the branch of the CMS
 * and of the website (when the site is a project of its own), and Node.js and npm, and tests what is new before it
 * goes live. Everything that has an update is tested and installed together, in one round:
 *
 *   look      every few minutes: the newest commit of each branch (the same checks as the updates, with their tokens),
 *             the newest Node.js LTS and npm
 *   test      together, in data/ci/run/ (never over the running site): the new commits are downloaded, their packages
 *             installed there (with a new Node.js: rebuilt for it); a new npm is tried on those packages; then the
 *             CMS's tests (when the CMS or Node.js changes) and the website's tests on that CMS (when anything but
 *             npm changes) run, with the new Node.js when there is one. One run in Tests: "Automatic updates: everything together"
 *             (or "… the website" / "… the CMS" / "… Node.js and npm" when only that has an update)
 *   install   (when switched on) only when everything passed: npm, the tested commits of the website and the CMS, then
 *             Node.js (its installer restarts the service) or one restart; after the start all test suites run again
 *             on the live site (src/app.js)
 *   notify    a failure becomes a notification; the same updates are not tested again until something new arrives
 *   console   every step with the output of git, npm and the tests, live (status().console), kept after the round
 */
const fs = require('fs');
const path = require('path');
const config = require('../../core/config');
const db = require('../../core/db');
const { git } = require('./git');

const CODE_DIR = path.resolve(__dirname, '..', '..', '..');
const WORK = () => path.join(config.DATA_DIR, 'ci');
// HEMWEB_CI=on (sites HemWeb installs: develop, test and live each watch their own branch) switches it on until
// someone changes it in System → Automatic updates
const DEFAULTS = { enabled: process.env.HEMWEB_CI === 'on', interval: 5, deploy: true, runtime: true };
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
  // (an installed CMS gets its Node.js with the installer's next version: core/packaged.js)
  if (settings().runtime && !require('../../core/packaged').kind()) out.push('runtime');
  return out;
}
// the tests of the website: the module that declares them for the site folder (module.tests), else what the website's
// package.json lists under "hemweb": { "tests": [files or folders] }, else its test folder
function siteTests(tested = null) {
  const root = path.resolve(config.ROOT), repo = path.resolve(site().dir());
  const m = require('../../core/modules').list().find((x) => x.tests && x.tests.dir && [root, repo].includes(path.resolve(x.tests.dir)));
  if (m) return { ...m.tests, name: m.name, id: m.id };
  let declared = null;
  // (from the version being tested: a commit that adds tests is tested with them)
  try { declared = JSON.parse(fs.readFileSync(path.join(tested || repo, 'package.json'), 'utf8')).hemweb?.tests; } catch { /* none */ }
  const files = [].concat(declared || []).map(String).filter((f) => f && !path.isAbsolute(f) && !f.split(/[\\/]/).includes('..'));
  return { dir: repo, files: files.length ? files : ['test'], name: 'Website' };
}

// The packages of a commit, from the ones installed now (live: the folder of the running CMS or site). The same lock
// file: the installed packages are used as they are (a link, nothing is installed); changed packages: a copy of the
// installed ones, and npm installs only what changed. So packages with a platform build (esbuild, sharp) are never built from
// source here: that needs build tools (Python, a compiler) a server does not have.
// A server installs only what runs (npm ci --omit=dev); the tests also need the devDependencies (socket.io-client, the
// test fonts, terser …). Those are added on a copy, never in the installed folder, with --include=dev (the service
// runs with NODE_ENV=production, which would leave them out again).
const devMissing = (dir, mods = path.join(dir, 'node_modules')) => {
  let pkg = {};
  try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { return false; }
  return Object.keys(pkg.devDependencies || {}).some((n) => !fs.existsSync(path.join(mods, n, 'package.json')));
};
async function npmInstall(dir, live, log) {
  const { npm } = require('../security/npm');
  const mods = path.join(live, 'node_modules'), here = path.join(dir, 'node_modules');
  const read = (d, f) => { try { return fs.readFileSync(path.join(d, f), 'utf8'); } catch { return null; } };
  const same = (f) => read(dir, f) === read(live, f);
  if (fs.existsSync(mods)) {
    const changed = !(same('package.json') && same('package-lock.json')), dev = devMissing(dir, mods);
    if (!changed && !dev) {
      fs.symlinkSync(mods, here, 'junction');
      log('The packages did not change: the installed packages are used.\n');
      return { code: 0, out: '' };
    }
    log(changed ? 'The packages changed: npm installs what changed, on a copy of the installed packages.\n'
      : 'The packages for the tests (devDependencies) are not installed here: npm adds them, on a copy of the installed packages.\n');
    fs.cpSync(mods, here, { recursive: true, verbatimSymlinks: true });
  }
  return npm(['install', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'], dir, 25 * 60e3, log);
}
// ---------- the console: what CI does, step by step, with the output of git, npm and the tests ----------
// { started, finished, by, status, sections: [{ title, status (running/ok/fail/skip), started, ms, text }] }
let con = null;
const CON_TEXT = 60e3;
// title: English with {} for args (the admin shows it translated: t and args)
function section(t, ...args) {
  if (!con) return { log() {}, done() {} };
  let i = 0;
  const x = { title: t.replace(/\{\}/g, () => String(args[i++] ?? '')), t, args: args.map(String), status: 'running', started: new Date().toISOString(), ms: null, text: '' };
  con.sections.push(x);
  if (con.sections.length > 80) con.sections.splice(1, con.sections.length - 80);
  const t0 = Date.now();
  return {
    log: (t) => { x.text += String(t); if (x.text.length > CON_TEXT) x.text = '…\n' + x.text.slice(-CON_TEXT * 0.8); },
    done: (status = 'ok', t) => { if (t) x.text += t; x.status = status; x.ms = Date.now() - t0; },
  };
}
function closeConsole(status) {
  if (!con) return;
  for (const x of con.sections) if (x.status === 'running') x.status = status === 'fail' ? 'fail' : 'ok';
  Object.assign(con, { status, finished: new Date().toISOString() });
  db.setSetting('ci_console', con);
}

// ---------- one round: everything that has an update is tested together, then installed together ----------
const now = () => new Date().toISOString();
const short = (x) => String(x || '').slice(0, 7);
const notify = (type, title, args, body, link) => { try { require('../notifications').send({ type, title, args, body: body || '', link }); } catch {} };
const LABEL = { site: 'the website', cms: 'the CMS' };
function describe(plan) {
  return [plan.site && `website ${short(plan.site.sha)}`, plan.cms && `CMS ${short(plan.cms.sha)}`, plan.node && `Node.js ${plan.node}`, plan.npm && `npm ${plan.npm}`].filter(Boolean).join(', ');
}

/** What has an update: { site: { sha, message }, cms: { sha, message }, node: 'v…', npm: '…' }. */
// force: also what was tested before ("Test the newest again")
// A commit that failed is not tested again until a newer commit arrives, unless what it was tested with changed: the
// website is tested on the CMS (and Node.js), the CMS on Node.js. When they failed together the cause may have been
// the other one, so the commit is tested again once the CMS or Node.js was installed since, or along with a new CMS
// commit or Node.js in the same round.
const WITH = { site: ['cms', 'runtime'], cms: ['runtime'] };
async function look(c, force) {
  const plan = {}, list = targets(), deploy = settings().deploy;
  const ok = (x) => x === 'pass' || x === 'warn';
  const retry = {};
  for (const target of ['site', 'cms']) {
    if (!list.includes(target)) continue;
    const t = target === 'site' ? site() : cms(), name = target === 'site' ? 'Website' : 'HemWeb CMS';
    let ck;
    try { ck = await t.check(); } catch (e) { setState(target, { error: e.message, checked_at: now() }); c.log(`${name}: ${e.message}\n`); continue; }
    const sha = ck.latest && ck.latest.sha;
    setState(target, { checked_at: now(), latest: sha, error: null });
    if (!sha || !ck.available) { c.log(`${name}: up to date${sha ? ` (${short(sha)})` : ''}\n`); continue; }
    const was = state()[target] || {};
    const since = !ok(was.status) && was.tested_at ? WITH[target].find((k) => (state()[k] || {}).deployed_at > was.tested_at) : null;
    // tested before: failed (not again until a newer commit or a newer CMS / Node.js), or passed and installed or not to be installed
    if (!force && was.tested === sha && !since && (!ok(was.status) || !deploy || was.deployed === sha)) {
      if (!ok(was.status)) retry[target] = { sha, message: ck.latest.message || '', name };
      c.log(`${name}: ${short(sha)} was tested already (${ok(was.status) ? 'passed' : 'failed'})\n`);
      continue;
    }
    if (!force && was.tested === sha && since) c.log(`${name}: ${short(sha)} failed before; ${since === 'cms' ? 'the CMS' : 'Node.js'} was installed since, so it is tested again\n`);
    else c.log(`${name}: new commit ${short(sha)}${ck.latest.message ? ` · ${ck.latest.message}` : ''}\n`);
    plan[target] = { sha, message: ck.latest.message || '', passed: was.tested === sha && ok(was.status) };
  }
  if (list.includes('runtime')) {
    try {
      const v = await require('./runtime').check();
      setState('runtime', { checked_at: now(), error: null, node_current: v.node.current, node_latest: v.node.latest || null, npm_current: v.npm.current || null, npm_latest: v.npm.latest || null });
      c.log(`Node.js: ${v.node.current}${v.node.update ? ` → ${v.node.latest}` : ' (up to date)'}\nnpm: ${v.npm.current || '–'}${v.npm.update ? ` → ${v.npm.latest}` : ' (up to date)'}\n`);
      const was = state().runtime || {};
      if (v.node.update && v.node.latest) {
        if (!force && (was.deployed === v.node.latest || (was.tested === v.node.latest && (!ok(was.status) || !deploy)))) c.log(`Node.js ${v.node.latest} was ${was.deployed === v.node.latest ? 'installed by CI already (see System → Node.js)' : `tested already (${ok(was.status) ? 'passed' : 'failed'})`}\n`);
        else { plan.node = v.node.latest; if (was.tested === v.node.latest && ok(was.status)) plan.nodePassed = true; }
      }
      // a newer npm (it has no tests of its own): tried once per version; with "install" off it is left alone
      if (v.npm.update && v.npm.latest && deploy) {
        if (!force && was.npm_tried === v.npm.latest) c.log(`npm ${v.npm.latest} was tried already (${was.npm_status === 'pass' ? 'installed' : 'failed'})\n`);
        else plan.npm = v.npm.latest;
      }
    } catch (e) { setState('runtime', { error: e.message, checked_at: now() }); c.log(`Node.js / npm: ${e.message}\n`); }
  }
  // a commit that failed is tried again together with a new version of what it is tested with
  for (const target of ['site', 'cms']) {
    const r = retry[target], by = r && WITH[target].find((k) => (k === 'runtime' ? plan.node : plan[k]));
    if (!r || !by) continue;
    c.log(`${r.name}: ${short(r.sha)} failed before; tested again with the new ${by === 'cms' ? 'CMS' : 'Node.js'}\n`);
    plan[target] = { sha: r.sha, message: r.message, passed: false };
  }
  return plan;
}

// the packages of a test folder: from the installed ones (npmInstall); with a new Node.js always an own copy (never the
// installed packages themselves), rebuilt for that Node.js
async function packages(dir, live, { node, fresh }, log) {
  const rt = require('./runtime');
  if (!node) {
    const r = await npmInstall(dir, live, log);
    if (r.code !== 0) throw new Error('Installing the packages failed:\n' + r.out.slice(-1500));
    return;
  }
  if (fs.existsSync(path.join(live, 'node_modules'))) { log('Copying the installed packages\n'); fs.cpSync(path.join(live, 'node_modules'), path.join(dir, 'node_modules'), { recursive: true, verbatimSymlinks: true }); }
  const read = (d, f) => { try { return fs.readFileSync(path.join(d, f), 'utf8'); } catch { return null; } };
  if ((fresh && ['package.json', 'package-lock.json'].some((f) => read(dir, f) !== read(live, f))) || devMissing(dir)) {
    log('The packages changed (or the ones for the tests are missing): npm installs what is needed\n');
    const r = await require('../security/npm').npm(['install', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'], dir, 25 * 60e3, log);
    if (r.code !== 0) throw new Error('Installing the packages failed:\n' + r.out.slice(-1500));
  }
  await rt.rebuild(node, dir, log);
}

// the new npm, tried on the packages (with the new Node.js when there is one): it must read what is installed
async function tryNpm(version, dirs, node, log) {
  const { npm } = require('../security/npm');
  const ls = ['ls', '--omit=dev', '--depth=0'];
  // tests: the npm that stands in for it (HEMWEB_NPM)
  if (process.env.HEMWEB_NPM) {
    for (const d of dirs) { const r = await npm(ls, d, 60e3, log); if (r.code !== 0) return `npm ${version} cannot read the packages in ${d}`; }
    return null;
  }
  const rt = require('./runtime');
  const into = path.join(WORK(), 'npm-' + version.replace(/[^\w.-]/g, ''));
  const cli = path.join(into, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (!fs.existsSync(cli)) {
    log(`Downloading npm ${version}\n`);
    const r = await npm(['install', `npm@${version}`, '--prefix', into, '--no-audit', '--no-fund'], WORK(), 10 * 60e3, log);
    if (r.code !== 0 || !fs.existsSync(cli)) return `npm ${version} could not be downloaded`;
  }
  const bin = node ? node.bin : process.execPath, env = node ? rt.envFor(node) : { ...process.env, ...require('../security/npm').env() };
  const v = await rt.run(bin, [cli, '-v'], { env, log, timeout: 60e3 });
  if (v.code !== 0) return `npm ${version} does not start${node ? ` with Node.js ${node.version}` : ''}:\n${v.out.slice(-800)}`;
  for (const d of dirs) {
    const before = await npm(ls, d, 2 * 60e3);
    log(`npm ls in ${d}\n`);
    const after = await rt.run(bin, [cli, ...ls], { cwd: d, env, log, timeout: 2 * 60e3 });
    if (after.code !== 0 && before.code === 0) return `npm ${version} cannot read the packages in ${d}:\n${after.out.slice(-800)}`;
  }
  return null;
}

/** Tests everything in the plan together, in data/ci/run/: { id, status, summary, error, cmsSha, siteSha }. */
async function testAll(plan, by) {
  const rt = require('./runtime'), tests = require('../tests');
  const dir = path.join(WORK(), 'run');
  rt.clean(dir); fs.mkdirSync(dir, { recursive: true });
  const kinds = [plan.site && 'site', plan.cms && 'cms', (plan.node || plan.npm) && 'runtime'].filter(Boolean);
  const suite = kinds.length === 1 ? 'ci:' + kinds[0] : 'ci:all';
  const siteOn = site().applies();
  const out = {};
  let npmBad = null;
  busy = { target: kinds.length === 1 ? kinds[0] : 'all', sha: describe(plan), step: 'download', pct: 0.02 };
  const at = (step, pct) => { busy = { ...busy, step, pct }; };
  try {
    const r = await tests.record(suite, `Automatic updates · ${describe(plan)}`.slice(0, 100), async (progress) => {
      let node = null;
      if (plan.node) {
        const c = section('Node.js {}: downloading', plan.node);
        try { node = await rt.fetchNode(plan.node, c.log); c.done(); } catch (e) { c.done('fail', e.message + '\n'); throw e; }
      }
      // the CMS: the new commit, or (with a new Node.js) a copy of the installed one, or the installed one itself
      const prep = async (target, live, item) => {
        const name = target === 'site' ? 'Website' : 'HemWeb CMS';
        const d = path.join(dir, target);
        if (item) {
          const s = target === 'site' ? site().fullSettings() : cms().fullSettings();
          const c = section(target === 'site' ? 'Website: downloading {}' : 'HemWeb CMS: downloading {}', short(item.sha));
          const g = await git(['clone', '--depth', '1', '--branch', s.branch, s.repo, d], { token: s.token, key: s.key, log: c.log, timeout: 15 * 60e3 });
          if (g.code !== 0) { c.done('fail'); throw new Error(`Downloading ${name} failed: ` + g.out.trim().split('\n').slice(-2).join(' ')); }
          // what was downloaded is what is tested and installed (a commit pushed since the check included)
          item.sha = (await git(['rev-parse', 'HEAD'], { cwd: d })).out.trim();
          c.done('ok', `${item.sha}\n`);
        } else if (node || devMissing(live)) {
          // a new Node.js, or an installation without the packages the tests need: the tests run on a copy
          const c = section(target === 'site' ? 'Website: a copy of the installed version' : 'HemWeb CMS: a copy of the installed version');
          try { await rt.copyCode(live, d, c.log); c.done(); } catch (e) { c.done('fail', e.message + '\n'); throw e; }
        } else return live;
        at('packages', 0.1);
        const c = section((target === 'site' ? 'Website: packages' : 'HemWeb CMS: packages') + (node ? ' for Node.js {}' : ''), ...(node ? [node.version] : []));
        try { await packages(d, live, { node, fresh: !!item }, c.log); c.done(); } catch (e) { c.done('fail', e.message + '\n'); throw e; }
        return d;
      };
      // (tests: HEMWEB_CI_CMS_SOURCE, a small stand-in for the installed CMS)
      const cmsLive = process.env.HEMWEB_CI_CMS_SOURCE || CODE_DIR;
      const cmsDir = await prep('cms', cmsLive, plan.cms);
      // the website's repository (on HemWeb's own site that is not the folder the CMS runs: HEMWEB_SITE_DIR)
      const siteDir = siteOn ? await prep('site', path.resolve(site().dir()), plan.site) : null;
      const extra = [];
      if (plan.npm) {
        at('npm', 0.18);
        const c = section('npm {}: trying it on the packages', plan.npm);
        const bad = npmBad = await tryNpm(plan.npm, [cmsDir, siteDir].filter(Boolean), node, c.log);
        c.done(bad ? 'fail' : 'ok', bad ? bad + '\n' : `npm ${plan.npm} works with the installed packages\n`);
        extra.push({ group: 'npm', name: `npm ${plan.npm} reads the installed packages`, status: bad ? 'fail' : 'pass', ms: 0, message: bad || '' });
      }
      // the tests: the CMS's own when the CMS or Node.js changes; the website's (on the CMS being tested) when anything
      // but npm changes
      const runs = [];
      const runCms = !!(plan.cms || plan.node), runSite = !!(siteOn && (plan.site || plan.cms || plan.node));
      const siteEst = tests.estimate(siteTests().id ? 'module:' + siteTests().id : 'ci:site') || tests.estimate('ci:site');
      const parts = [runCms && ['cms', Math.max(0, tests.estimate('ci:cms') - (runSite ? siteEst : 0))], runSite && ['site', siteEst]].filter(Boolean);
      const env = node ? { PATH: rt.envFor(node).PATH } : {};
      for (let i = 0; i < parts.length; i++) {
        const [which, est] = parts[i];
        at('tests', 0.2 + 0.78 * (i / parts.length));
        const part = (p) => { progress(p); if (busy) busy.pct = 0.2 + 0.78 * ((i + tests.fraction(p, est)) / parts.length); };
        if (which === 'cms') {
          const c = section('Tests: HemWeb CMS' + (plan.cms ? ' {}' : '') + (node ? ' on Node.js {}' : ''), ...[plan.cms && short(plan.cms.sha), node && node.version].filter(Boolean));
          const o = await tests.runNodeTests({ dir: cmsDir, files: ['test'], name: 'HemWeb CMS', node: node && node.bin, env, log: c.log }, part);
          c.done(o.error || (o.summary && o.summary.failed) ? 'fail' : 'ok', summaryLine(o));
          runs.push(['CMS · ', o]);
        } else {
          const st = siteTests(siteDir);
          const c = section('Tests: website' + (plan.site ? ' {}' : '') + (plan.cms ? ' on CMS {}' : '') + (node ? ' on Node.js {}' : ''), ...[plan.site && short(plan.site.sha), plan.cms && short(plan.cms.sha), node && node.version].filter(Boolean));
          // CMS_DIR / HEMWEB_CMS: the CMS being tested, for a website whose tests start it themselves
          let o = await tests.runNodeTests({ ...st, dir: siteDir, node: node && node.bin, env: { ...(st.env || {}), ...env, HEMWEB_CMS: cmsDir, CMS_DIR: cmsDir }, log: c.log }, part);
          // a website without tests: nothing failed (said in the results, not counted as a failure)
          if (o.error === 'No test files found') {
            c.log('The website has no tests: add a test folder, or list them in its package.json under "hemweb": { "tests": [...] }.\n');
            o = { summary: { total: 1, passed: 0, failed: 0, warnings: 0, skipped: 1 }, results: [{ group: 'Website', name: 'The website has no tests', status: 'skip', ms: 0, message: '' }] };
          }
          c.done(o.error || (o.summary && o.summary.failed) ? 'fail' : 'ok', summaryLine(o));
          runs.push([parts.length > 1 || runCms ? 'Website · ' : '', o]);
        }
      }
      const results = [...extra, ...runs.flatMap(([prefix, o]) => (o.results || []).map((x) => ({ ...x, group: prefix + x.group })))];
      const errors = runs.map(([, o]) => o.error).filter(Boolean);
      const n = (st) => results.filter((x) => x.status === st).length;
      return { summary: { total: results.length, passed: n('pass'), failed: n('fail') + errors.length, warnings: n('warn'), skipped: n('skip') }, results, plan: describe(plan), ...(node ? { node: node.version } : {}), ...(errors.length ? { error: errors.join('\n') } : {}) };
    });
    Object.assign(out, r, { npmBad });
  } finally { rt.clean(dir); }
  return out;
}
const summaryLine = (o) => {
  const s = o.summary || {};
  return `\n${s.passed || 0} passed, ${s.failed || 0} failed${s.skipped ? `, ${s.skipped} skipped` : ''}${o.error ? `\n${o.error}` : ''}\n`;
};

// waits for an update job (of the CMS or the website) to finish
async function finished(get, minutes = 30) {
  for (let i = 0; i < minutes * 120; i++) { const j = get(); if (!j || j.finished) return j; await new Promise((r) => setTimeout(r, 500)); }
  return get();
}

/**
 * Installs everything in the plan (all its tests passed), with one restart at the end: npm, the website and the CMS
 * (their files, without a restart each), then Node.js (its installer restarts the service) or one restart.
 */
async function install(plan, by) {
  const done = [], failed = [];
  const who = `Automatic updates · ${describe(plan)}`.slice(0, 100);
  busy = { ...(busy || {}), step: 'install', pct: 0.98 };
  if (plan.npm && plan.node) {
    // the installer of Node.js brings its own npm: the newer npm comes after the restart (the next round)
    section('npm').done('skip', `npm ${plan.npm} is installed after Node.js ${plan.node} (its installer brings its own npm)\n`);
  } else if (plan.npm) {
    const c = section('Installing npm {}', plan.npm);
    setState('runtime', { npm_tried: plan.npm });
    const r = await require('./runtime').updateNpm(plan.npm, { by: 'Automatic updates', log: c.log });
    setState('runtime', { npm_status: r.status, npm_error: r.error || null, npm_at: now(), ...(r.status === 'pass' ? { npm_deployed: plan.npm, npm_current: plan.npm } : {}) });
    c.done(r.status === 'pass' ? 'ok' : 'fail', r.status === 'pass' ? `npm ${r.before} → ${plan.npm}\n` : r.error + '\n');
    (r.status === 'pass' ? done : failed).push(`npm ${plan.npm}`);
  }
  let restart = false;
  for (const target of ['site', 'cms']) {
    const item = plan[target];
    if (!item) continue;
    const t = target === 'site' ? site() : cms(), name = target === 'site' ? 'website' : 'CMS';
    const c = section(target === 'site' ? 'Installing the website {}' : 'Installing the CMS {}', short(item.sha));
    let job;
    try {
      t.update({ by: who, sha: item.sha, restart: false });
      job = await finished(() => (target === 'site' ? site().status().job : cms().job()));
    } catch (e) { job = { state: 'failed', error: e.message }; }
    if (job && job.log) c.log(job.log);
    if (!job || job.state !== 'done') {
      c.done('fail', `${(job && job.error) || 'not installed'}\n`);
      setState(target, { error: (job && job.error) || 'not installed' });
      failed.push(`${name} ${short(item.sha)}`);
      continue;
    }
    c.done();
    setState(target, { deployed: item.sha, deployed_at: now() });
    done.push(`${name} ${short(item.sha)}`);
    restart = true;
  }
  if (plan.node) {
    const c = section('Installing Node.js {}', plan.node);
    setState('runtime', { deployed: plan.node, deployed_at: now() });
    const m = require('../security/maintenance');
    let job;
    try {
      // all test suites run again once the new Node.js has started (src/app.js)
      fs.mkdirSync(path.join(config.DATA_DIR, 'cms-update'), { recursive: true });
      fs.writeFileSync(path.join(config.DATA_DIR, 'cms-update', 'run-tests'), JSON.stringify({ node: plan.node, by: who }));
      m.updateNode({ by: who });
      job = await finished(() => m.view(), 2);
    } catch (e) { job = { state: 'failed', error: e.message }; }
    if (job && job.log) c.log(job.log);
    if (job && job.state === 'done') { c.done('ok', 'The service stops, Node.js is installed and the service starts again\n'); done.push(`Node.js ${plan.node}`); restart = false; }
    else {
      c.done('fail', `${(job && job.error) || 'not installed'}\n`);
      setState('runtime', { error: (job && job.error) || 'Node.js could not be installed' });
      failed.push(`Node.js ${plan.node}`);
      if (!restart) try { fs.rmSync(path.join(config.DATA_DIR, 'cms-update', 'run-tests'), { force: true }); } catch {}
    }
  }
  if (done.length) notify('updates', 'Automatic updates: installed {} (the tests passed)', [done.join(', ')], failed.length ? `Not installed: ${failed.join(', ')}` : '', '#/system');
  if (failed.length) notify('updates', 'Automatic updates: {} passed the tests but could not be installed', [failed.join(', ')], '', '#/system');
  if (restart) {
    section('Restarting').done('ok', 'The server restarts once with everything that was installed; then all test suites run again on the live site.\n');
    setTimeout(() => require('../security/maintenance').restartServer(who), 1500);
  }
  return { done, failed, restart: restart || done.some((x) => x.startsWith('Node.js')) };
}

// the record of a run for every update in it (what was tested, how it went)
function remember(plan, r) {
  const at = now();
  for (const target of ['site', 'cms']) if (plan[target]) setState(target, { tested: plan[target].sha, status: r.status, run: r.id, tested_at: at, message: plan[target].message });
  if (plan.node) setState('runtime', { tested: plan.node, status: r.status, run: r.id, tested_at: at });
  // npm: only when its own check failed (not when something else in the run did)
  if (plan.npm && r.npmBad) setState('runtime', { npm_tried: plan.npm, npm_status: 'fail', npm_error: r.npmBad, npm_at: at });
}
function failed(plan, r) {
  const only = Object.keys(plan).filter((k) => ['site', 'cms', 'node', 'npm'].includes(k));
  if (only.length === 1 && plan.site) notify('tests', 'Automatic updates: a new commit of {} failed its tests ({})', [LABEL.site, short(plan.site.sha)], plan.site.message, '#/tests/' + r.id);
  else if (only.length === 1 && plan.cms) notify('tests', 'Automatic updates: a new commit of {} failed its tests ({})', [LABEL.cms, short(plan.cms.sha)], plan.cms.message, '#/tests/' + r.id);
  else if (!plan.site && !plan.cms && plan.node) notify('tests', 'Automatic updates: Node.js {} failed the tests', [plan.node], '', '#/tests/' + r.id);
  else if (only.length === 1 && plan.npm) notify('updates', 'Automatic updates: npm {} could not be installed', [plan.npm], r.error || '', '#/tests/' + r.id);
  else notify('tests', 'Automatic updates: the updates failed their tests together ({})', [describe(plan)], '', '#/tests/' + r.id);
}

/** One round: what has an update is tested together and, when that passes, installed together (one restart). */
async function poll({ by = 'Automatic updates', force = false } = {}) {
  if (busy) return { busy };
  con = { started: now(), finished: null, by, status: 'running', sections: [] };
  busy = { target: 'check', sha: '', step: 'check', pct: 0.01 };
  let status = 'ok';
  const result = { done: [] };
  try {
    const c = section('Looking for updates');
    let plan = await look(c, force);
    if (!describe(plan)) { c.done('ok', 'Nothing new to test.\n'); return result; }
    c.done('ok', `To test${settings().deploy ? ' and install' : ''} together: ${describe(plan)}\n`);
    // all of it passed before (installing was off then): only installed now
    const passed = ['site', 'cms'].every((t) => !plan[t] || plan[t].passed) && (!plan.node || plan.nodePassed) && !plan.npm;
    let r;
    if (passed) { section('Tested already').done('ok', 'These updates passed their tests before.\n'); r = { status: 'pass' }; }
    else {
      r = await testAll(plan, by);
      remember(plan, r);
      result.done.push({ target: 'all', plan: describe(plan), ...r });
      // together they failed: the new commits are tried once more without the new Node.js / npm (which may be the cause)
      if (r.status === 'fail' && (plan.node || plan.npm) && (plan.site || plan.cms)) {
        failed({ node: plan.node, npm: plan.npm, site: plan.site, cms: plan.cms }, r);
        const code = { ...(plan.site ? { site: plan.site } : {}), ...(plan.cms ? { cms: plan.cms } : {}) };
        section('Trying again').done('ok', `Testing ${describe(code)} again, without ${[plan.node && `Node.js ${plan.node}`, plan.npm && `npm ${plan.npm}`].filter(Boolean).join(' and ')}\n`);
        plan = code;
        r = await testAll(plan, by);
        remember(plan, r);
        result.done.push({ target: 'all', plan: describe(plan), ...r });
        if (r.status === 'fail') failed(plan, r);
      } else if (r.status === 'fail') failed(plan, r);
    }
    if (r.status === 'fail') { status = 'fail'; section('Result').done('fail', 'The tests failed: nothing is installed.\n'); return result; }
    if (!settings().deploy) { section('Result').done('ok', 'The tests passed. Installing is off: nothing is installed.\n'); return result; }
    const inst = await install(plan, by);
    if (inst.failed.length) status = 'fail';
    result.done.push({ target: 'install', ...inst });
    if (inst.restart) result.restart = true;
  } catch (e) {
    status = 'fail';
    section('Error').done('fail', e.message + '\n');
    console.error('[ci]', e.message);
  } finally {
    closeConsole(status);
    busy = null;
  }
  return result;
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

// console: the round that runs now, or the last one
const status = () => ({ settings: settings(), state: state(), busy, targets: targets(), console: busy && con ? con : db.getSetting('ci_console', null) });

module.exports = { start, poll, status, saveSettings, testAll, install, look };
