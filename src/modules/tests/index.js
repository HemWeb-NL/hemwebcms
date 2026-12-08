'use strict';
/*
 * Tests in the CMS (Admin → Tests): three suites the site owner runs with one click, and that can run every night.
 *   unit        – the CMS's own building blocks, in this process (unit.js)
 *   functional  – the site and the CMS over HTTP, as visitors and browsers see them (functional.js)
 *   crawler     – follows every link of the site and reports broken links, missing files, slow pages … (crawler.js)
 * Runs are kept (the last 50). A nightly run that finds new failures becomes a notification.
 * HEMWEB_TESTS_NIGHTLY=off switches the nightly run off.
 */
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const internal = require('../../core/internal');

const PERM = 'tests.run';
const SUITES = {
  unit: { name: 'Unit tests', description: 'The building blocks of the CMS: security, content and every block, pages and menus, languages, themes, email, forms, shop, database, users and roles, modules and maintenance.' },
  functional: { name: 'Functional tests', description: 'The site and the CMS used for real: every page, speed, headers, sign-in, sessions and roles, editing and publishing, media, forms, shop, email, statistics, security and the server.' },
  crawler: { name: 'Website crawler', description: 'Opens every page of the site and follows every link: broken links, missing files, errors, slow pages, missing titles and alt texts.' },
};
// test suites of modules (module.tests: { name, description, dir, files, env, timeout }): the module's own tests (node --test),
// run in a separate process with their own data, never the site's
const fs = require('fs');
const path = require('path');
const mods = () => require('../../core/modules');
function suites() {
  const out = { ...SUITES };
  for (const m of mods().list()) if (m.tests && m.tests.dir && mods().isEnabled(m.id)) out['module:' + m.id] = { name: m.tests.name || `${m.name}: tests`, description: m.tests.description || `The tests of the ${m.name} module.`, module: m };
  return out;
}
const ANSI = /\x1b\[[0-9;]*m/g;
// the variables of the running site that a module's tests must not see (its data folders, its port)
// (HEMWEB_UPLOAD_DIR: the site's own images folder; a test must never write there)
// Tests run with the computer's own variables only (paths, temp folders, user, locale, proxy, git and npm settings), not
// the site's: on a live server process.env also holds everything from its .env (the HemWeb link, HEMWEB_CMS_EXTERNAL,
// mail, secrets …), and tests that start their own CMS would then behave like that site (on hemweb.nl the CI's run of
// the CMS tests failed 17 times: "'external' !== 'git'", "Linked to https://hemweb.nl as the live site"). What a run
// needs from the site is passed in t.env (the CI: CMS_DIR, HEMWEB_CMS).
const SYSTEM_ENV = /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES.*|COMMONPROGRAMFILES.*|PROGRAMW6432|ALLUSERSPROFILE|PUBLIC|USER|USERNAME|USERDOMAIN|LOGNAME|SHELL|LANG|LANGUAGE|LC_[A-Z]+|TZ|OS|NUMBER_OF_PROCESSORS|PROCESSOR_[A-Z_]+|COMPUTERNAME|HTTPS?_PROXY|NO_PROXY|ALL_PROXY|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|GIT_[A-Z_]+|NPM_CONFIG_[A-Z_]+|XDG_[A-Z_]+|TERM|CI|HEMWEB_TEST_[A-Z_]+)$/i;
const testEnv = (extra = {}) => {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (SYSTEM_ENV.test(k)) env[k] = v;
  for (const [k, v] of Object.entries(extra)) { if (v === null || v === undefined || v === '') delete env[k]; else env[k] = String(v); }
  env.NODE_ENV = 'test';
  return env;
};
function runModuleTests(m, onProgress) { return runNodeTests({ ...m.tests, name: m.name }, onProgress); }

// The packages for a folder's tests (its devDependencies: socket.io-client, esbuild …). A server installs only what runs
// (npm ci --omit=dev), and a test run never changes the installed folder: the missing ones go in a folder of their own
// in the CMS's data (test-packages/<package name>), at the versions of the folder's lock file, and the tests find them
// through NODE_PATH. Installed once; again only when those versions change. → that node_modules folder, or null.
// (Continuous integration tests copies that already have them: nothing is missing there.)
async function devPackages(dir, log = () => {}) {
  let pkg; try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { return null; }
  let lock = {}; try { lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8')).packages || {}; } catch { /* no lock: the ranges */ }
  const missing = Object.entries(pkg.devDependencies || {}).filter(([n]) => !fs.existsSync(path.join(dir, 'node_modules', n, 'package.json')));
  if (!missing.length) return null;
  const specs = missing.map(([n, range]) => `${n}@${(lock['node_modules/' + n] || {}).version || range}`).sort();
  const home = path.join(require('../../core/config').DATA_DIR, 'test-packages', String(pkg.name || path.basename(dir)).replace(/[^a-z0-9._-]+/gi, '-') || 'site');
  const mods = path.join(home, 'node_modules'), mark = path.join(home, '.packages'), want = JSON.stringify(specs);
  const nameOf = (s) => s.slice(0, s.lastIndexOf('@'));
  let have = ''; try { have = fs.readFileSync(mark, 'utf8'); } catch { /* first time */ }
  if (have === want && specs.every((s) => fs.existsSync(path.join(mods, nameOf(s), 'package.json')))) return mods;
  log(`The packages for the tests (devDependencies) are not installed in ${dir}: npm adds ${specs.join(', ')} in a folder of their own (${home}).\n`);
  fs.rmSync(home, { recursive: true, force: true });
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'package.json'), JSON.stringify({ name: 'hemweb-test-packages', private: true }));
  const r = await require('../security/npm').npm(['install', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund', ...specs], home, 25 * 60e3, log);
  if (r.code !== 0) { log(`npm could not install them (exit code ${r.code}): the tests that need them will fail.\n`); return null; }
  fs.writeFileSync(mark, want);
  return mods;
}

// node --test in a separate process: { dir, files, env, concurrency, timeout, name } → { summary, results }
async function runNodeTests(t, onProgress = () => {}) {
  const m = { name: t.name || 'Tests' };
  const dir = path.resolve(t.dir);
  const files = [].concat(t.files || ['test']).flatMap((f) => {
    const p = path.resolve(dir, f);
    try { if (fs.statSync(p).isDirectory()) return fs.readdirSync(p).filter((n) => /\.test\.[cm]?js$/.test(n)).sort().map((n) => path.join(p, n)); } catch { return []; }
    return [p];
  });
  if (!files.length) return Promise.resolve({ summary: { total: 0, passed: 0, failed: 0, warnings: 0, skipped: 0 }, results: [], error: 'No test files found' });
  const env = testEnv(t.env || {});
  // the devDependencies a server did not install: from their own folder (devPackages above)
  let extra = null;
  try { extra = await devPackages(dir, t.log); } catch (e) { if (t.log) t.log(`The packages for the tests: ${e.message}\n`); }
  if (extra) env.NODE_PATH = [extra, env.NODE_PATH].filter(Boolean).join(path.delimiter);
  const results = [];
  const groupOf = (file) => path.basename(file || '').replace(/(\.test)?\.[cm]?js$/, '').replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase()) || m.name;
  return new Promise((resolve) => {
    // t.node: another Node.js than this one (continuous integration tests a new version with it)
    // a test that leaves something open (a server that did not stop) would keep its file, and so the whole run, from
    // ending: the file ends when its tests are done (--test-force-exit), and one test may take at most 10 minutes
    const [maj, min] = (t.node ? '22.0' : process.versions.node).split('.').map(Number);
    const guard = maj > 22 || (maj === 22 && min >= 0) || (maj === 20 && min >= 14) ? ['--test-force-exit', `--test-timeout=${t.testTimeout || 10 * 60e3}`] : [];
    const child = require('child_process').spawn(t.node || process.execPath, ['--test', ...guard, `--test-concurrency=${t.concurrency || 1}`, '--test-reporter', require('url').pathToFileURL(path.join(__dirname, 'node-reporter.mjs')).href, '--test-reporter-destination', 'stdout', ...files],
      { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', err = '', current = '';
    const seenFiles = new Set();
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let x; try { x = JSON.parse(line); } catch { continue; }
        if (x.file) seenFiles.add(x.file);
        // a whole file (it did not load, or its process stopped) is named by its path: shown relative to the module
        const name = x.name && path.isAbsolute(x.name) ? path.relative(dir, x.name) : x.name;
        if (x.t === 'start') { current = name; } else {
          results.push({ group: groupOf(x.file), name, status: x.status, ms: x.ms, message: String(x.message || '').replace(ANSI, '') });
          // t.log: a line per test, as it finishes (the console of continuous integration)
          if (t.log) t.log(`${{ pass: '✓', fail: '✗', skip: '–', warn: '!' }[x.status] || '·'} ${groupOf(x.file)} › ${name} (${x.ms || 0} ms)\n${x.status === 'fail' && x.message ? String(x.message).replace(ANSI, '').split('\n').slice(0, 8).map((l) => '    ' + l).join('\n') + '\n' : ''}`);
        }
        onProgress({ done: results.length, files: files.length, file: seenFiles.size, current });
      }
    });
    child.stderr.on('data', (c) => { err = (err + c).slice(-4000); });
    if (t.log) t.log(`node --test ${files.length} file(s) in ${dir}${t.node ? ` with ${t.node}` : ''}\n`);
    const timer = setTimeout(() => child.kill('SIGKILL'), t.timeout || 45 * 60e3);
    child.on('close', (code) => {
      clearTimeout(timer);
      const n = (s) => results.filter((r) => r.status === s).length;
      const out = { summary: { total: results.length, passed: n('pass'), failed: n('fail'), warnings: n('warn'), skipped: n('skip') }, results };
      if (!results.length && code) out.error = (err || `The tests stopped (exit code ${code})`).replace(ANSI, '').trim().split('\n').slice(-12).join('\n');
      resolve(out);
    });
  });
}

const d = () => db.get();
let running = null;   // { id, suite, progress }
let io = null;

async function runTests(list, ctx) {
  const results = [];
  for (const t of list) {
    const t0 = Date.now();
    try {
      const note = await Promise.race([t.fn(ctx), new Promise((_, rej) => setTimeout(() => rej(new Error('Took longer than 60 seconds')), 60e3).unref())]);
      results.push({ group: t.group, name: t.name, status: 'pass', ms: Date.now() - t0, message: typeof note === 'string' ? note : '' });
    } catch (e) {
      results.push({ group: t.group, name: t.name, status: e.skip ? 'skip' : e.warn ? 'warn' : 'fail', ms: Date.now() - t0, message: String(e.message || e).replace(/\x1b\[[0-9;]*m/g, '').replace(/\n\s*\n/g, '\n').slice(0, 1000) });
    }
    if (running) running.progress = { done: results.length, total: list.length };
  }
  const n = (s) => results.filter((r) => r.status === s).length;
  return { summary: { total: results.length, passed: n('pass'), failed: n('fail'), warnings: n('warn'), skipped: n('skip') }, results };
}

// a reused connection that was closed under the request (the server's keep-alive ran out at the same moment)
const stale = (e) => ['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE'].includes(e?.cause?.code);
function client() {
  const base = `http://127.0.0.1:${internal.port()}`;
  return {
    base,
    internal: internal.headers(),
    // the admin API as the site's administrator: { status, json } (a site that isn't set up has none: skipped)
    api: async (method, p, body) => {
      const st = require('./site-state');
      if (st.notSetUp()) throw st.skip(st.NOT_SET_UP);
      return internal.call(method, p, body);
    },
    async get(p, { method = 'GET', headers = {}, body } = {}) {
      const t0 = Date.now();
      let r;
      // which address, and why: "fetch failed" alone doesn't say (the reason is in e.cause: ECONNRESET, a bad header …)
      const go = () => fetch(base + p, { method, headers: { 'User-Agent': 'HemwebCMS-Tests/1.0', ...headers }, body, redirect: 'manual', signal: AbortSignal.timeout(30e3) });
      // a kept-alive connection the server closed just as it was reused ("read ECONNRESET": hemweb.nl on Node 26, the
      // CMS's own test run reproduced it about one run in four): a GET is asked again once, as browsers do
      try { try { r = await go(); } catch (e) { if (!['GET', 'HEAD'].includes(method) || !stale(e)) throw e; r = await go(); } }
      catch (e) { throw new Error(`${method} ${p}: ${e.name === 'TimeoutError' ? 'took longer than 30 seconds' : e.message}${e.cause ? ` (${[e.cause.code, e.cause.message].filter(Boolean).join(': ')})` : ''}`, { cause: e }); }
      const text = await r.text();
      return { status: r.status, headers: r.headers, text, ms: Date.now() - t0 };
    },
  };
}

/** A run the CMS did not start from a suite (continuous integration): recorded like one, shown in the history. */
async function record(suite, by, fn) {
  while (running) await new Promise((r) => setTimeout(r, 2000));
  const id = d().prepare("INSERT INTO test_runs (suite, status, by) VALUES (?, 'running', ?)").run(suite, String(by).slice(0, 100)).lastInsertRowid;
  running = { id, suite, progress: { done: 0 } };
  const t0 = Date.now();
  let out;
  try { out = await fn((p) => { if (running) running.progress = p; }); } catch (e) { out = { summary: { failed: 1 }, error: e.message, results: [] }; }
  const s = out.summary || {};
  const status = (s.failed || out.error) ? 'fail' : (s.warnings ? 'warn' : 'pass');
  d().prepare("UPDATE test_runs SET status = ?, summary = ?, results = ?, ms = ?, finished_at = datetime('now') WHERE id = ?").run(status, JSON.stringify(s), JSON.stringify(out), Date.now() - t0, id);
  d().prepare('DELETE FROM test_runs WHERE id NOT IN (SELECT id FROM test_runs ORDER BY id DESC LIMIT 50)').run();
  running = null;
  if (io) io.to('admins').emit('tests:done', { id, suite, status });
  return { id, status, summary: s, error: out.error };
}
const isRunning = () => !!running;
const allRunning = () => !!all;
// names of runs that are no suite of their own
const NAMES = { 'ci:site': 'Automatic updates: the website', 'ci:cms': 'Automatic updates: the CMS', 'ci:runtime': 'Automatic updates: Node.js and npm', 'ci:all': 'Automatic updates: everything together' };
const nameOf = (suite) => (suites()[suite] || {}).name || NAMES[suite] || suite;

function run(suite, { by = 'schedule', external = false } = {}) {
  if (running) throw Object.assign(new Error('Tests are already running'), { status: 409 });
  const all = suites();
  if (!all[suite]) throw Object.assign(new Error('Unknown test suite'), { status: 400 });
  if (!internal.port()) throw Object.assign(new Error('The CMS is not listening yet'), { status: 503 });
  const id = d().prepare("INSERT INTO test_runs (suite, status, by) VALUES (?, 'running', ?)").run(suite, String(by).slice(0, 100)).lastInsertRowid;
  running = { id, suite, progress: { done: 0 } };
  const t0 = Date.now();
  (async () => {
    let out;
    try {
      if (suite === 'unit') out = await runTests(require('./unit'), {});
      else if (suite === 'functional') out = await runTests(require('./functional'), client());
      else if (all[suite].module) out = await runModuleTests(all[suite].module, (p) => { if (running) running.progress = p; });
      // a site that isn't set up has no pages yet: nothing to crawl (its "/" is the CMS's not-found page)
      else if (require('./site-state').notSetUp()) out = { summary: { pages: 0, files: 0, external: 0, errors: 0, warnings: 0, info: 0, skipped: 1, note: require('./site-state').NOT_SET_UP }, pages: [] };
      else out = await require('./crawler').crawl({ base: client().base, external, onProgress: (p) => { if (running) running.progress = p; } });
    } catch (e) { out = { summary: { failed: 1 }, error: e.message, results: [] }; }
    const s = out.summary || {};
    const status = (s.failed || s.errors || out.error) ? 'fail' : (s.warnings ? 'warn' : 'pass');
    d().prepare("UPDATE test_runs SET status = ?, summary = ?, results = ?, ms = ?, finished_at = datetime('now') WHERE id = ?").run(status, JSON.stringify(s), JSON.stringify(out), Date.now() - t0, id);
    d().prepare('DELETE FROM test_runs WHERE id NOT IN (SELECT id FROM test_runs ORDER BY id DESC LIMIT 50)').run();
    running = null;
    if (io) io.to('admins').emit('tests:done', { id, suite, status });
    if (status === 'fail' && (by === 'schedule' || by === AFTER_UPDATE)) {
      const prev = d().prepare("SELECT status FROM test_runs WHERE suite = ? AND id < ? AND status != 'running' ORDER BY id DESC LIMIT 1").get(suite, id);
      if (!prev || prev.status !== 'fail') require('../notifications').send({ type: 'tests', title: 'The nightly {} found problems', args: [all[suite].name], body: s.errors !== undefined ? `${s.errors} error(s) on ${s.pages} page(s)` : `${s.failed} of ${s.total} failed`, link: '#/tests/' + id });
    }
  })().catch((e) => { console.error('[tests]', e); running = null; });
  return id;
}

// every suite, one after the other (the nightly run, and after an update of the CMS or the website)
const AFTER_UPDATE = 'after update';
// the full suite (one button, the nightly run, after an update): every suite after the other; { by, suites, index }
let all = null;
async function runAll(by, { external = false } = {}) {
  if (all) throw Object.assign(new Error('The full test suite is already running'), { status: 409 });
  const list = Object.keys(suites());
  all = { by, suites: list, index: 0, started_at: new Date().toISOString() };
  try {
    for (const [i, s] of list.entries()) {
      Object.assign(all, { index: i, id: null });
      while (running) await new Promise((r) => setTimeout(r, 1000));
      try { all.id = run(s, { by, external }); } catch { return; }
      while (running) await new Promise((r) => setTimeout(r, 1000));
    }
  } finally { all = null; }
}

// ---------- progress (0…1) of a running suite, for the progress bars ----------
// est: how many tests (or pages) the suite had last time, for a run that does not know its total in advance
function estimate(suite, key = 'total') {
  try {
    const r = d().prepare("SELECT summary FROM test_runs WHERE suite = ? AND status != 'running' ORDER BY id DESC LIMIT 5").all(suite)
      .map((x) => JSON.parse(x.summary || '{}')).find((x) => !x.interrupted && x[key] > 0);
    return r ? r[key] : 0;
  } catch { return 0; }
}
function fraction(p, est) {
  if (!p) return 0;
  const clip = (x) => Math.max(0, Math.min(0.99, x || 0));
  if (p.step) {   // the crawler: the pages (most of the time), the files, the links to other sites
    if (p.step === 'pages') return clip(0.75 * (est ? p.done / est : p.done / (p.done + 30)));
    const f = p.total ? p.done / p.total : 0;
    return clip(p.step === 'files' ? 0.75 + 0.15 * f : 0.9 + 0.1 * f);
  }
  if (p.total) return clip(p.done / p.total);
  if (p.files) return clip(est ? p.done / est : Math.max(0, p.file - 0.5) / p.files);
  return 0;
}
const pctOf = (suite, p) => fraction(p, p && p.step ? estimate(suite, 'pages') : estimate(suite));
const allView = () => {
  if (!all) return null;
  // the suite that runs now: how far it is; one that has finished (the next starts in a moment): all of it
  const cur = !all.id ? 0 : running && running.id === all.id ? pctOf(running.suite, running.progress) : 1;
  all.pct = Math.max(all.pct || 0, Math.min(0.99, (all.index + cur) / all.suites.length));
  return { by: all.by, suites: all.suites, index: all.index, started_at: all.started_at, names: all.suites.map(nameOf), pct: all.pct };
};

const row = (r, full) => r && ({ id: r.id, suite: r.suite, suite_name: nameOf(r.suite), status: r.status, by: r.by, started_at: r.started_at, finished_at: r.finished_at, ms: r.ms,
  summary: (() => { try { return JSON.parse(r.summary || '{}'); } catch { return {}; } })(), ...(full ? { results: (() => { try { return JSON.parse(r.results || '{}'); } catch { return {}; } })() } : {}) });
const settings = () => ({ nightly: true, external: false, ...(db.getSetting('tests', {}) || {}) });

module.exports = {
  id: 'tests', name: 'Tests', core: true,
  description: 'Unit tests, functional tests and a crawler that checks the whole website for errors; by hand or every night.',
  permissions: { [PERM]: 'Run the automated tests and the website crawler' },
  // with the packages and security as a second tab (the security module's report)
  admin: [{ id: 'tests', label: 'Tests and security', icon: 'check', perm: [PERM, 'security.view'], order: 94, group: 'Admin' }],
  SUITES, run, runAll, AFTER_UPDATE, runNodeTests, devPackages, testEnv, record, isRunning, allRunning, fraction, estimate,
  progress: () => running && { suite: running.suite, progress: running.progress },
  migrations: [{
    id: 'tests_001', version: '1.7.0', description: 'Tests in the CMS: results of unit tests, functional tests and the crawler',
    up(d1) {
      d1.exec(`CREATE TABLE test_runs (id INTEGER PRIMARY KEY, suite TEXT NOT NULL, status TEXT NOT NULL, by TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '{}', results TEXT NOT NULL DEFAULT '{}', ms INTEGER NOT NULL DEFAULT 0,
        started_at TEXT NOT NULL DEFAULT (datetime('now')), finished_at TEXT);`);
    },
  }],

  setup(ctx) {
    io = ctx.io;
    const { api } = ctx;
    // a run that was busy when the CMS stopped
    try { d().prepare("UPDATE test_runs SET status = 'fail', summary = '{\"interrupted\":true}', finished_at = datetime('now') WHERE status = 'running'").run(); } catch {}
    // every night between 03:00 and 04:00 (server time): functional tests and the crawler
    if (process.env.HEMWEB_TESTS_NIGHTLY !== 'off' && process.env.NODE_ENV !== 'test') {
      setInterval(async () => {
        const st = settings();
        if (!st.nightly || new Date().getHours() !== 3) return;
        const last = d().prepare("SELECT started_at FROM test_runs WHERE by = 'schedule' ORDER BY id DESC LIMIT 1").get();
        if (last && Date.now() - new Date(last.started_at.replace(' ', 'T') + 'Z').getTime() < 20 * 3600e3) return;
        if (!all && !running) runAll('schedule', { external: st.external }).catch(() => {});
      }, 5 * 60e3).unref();
    }

    api.get('/tests', rbac.requirePerm(PERM), (_req, res) => {
      const last = (s) => row(d().prepare("SELECT * FROM test_runs WHERE suite = ? ORDER BY id DESC LIMIT 1").get(s));
      res.json({
        suites: Object.entries(suites()).map(([id, s]) => ({ id, name: s.name, description: s.description, last: last(id) })),
        runs: d().prepare('SELECT * FROM test_runs ORDER BY id DESC LIMIT 30').all().map((r) => row(r)),
        running: running && { id: running.id, suite: running.suite, progress: running.progress, pct: pctOf(running.suite, running.progress) },
        all: allView(),
        settings: settings(),
      });
    });
    api.get('/tests/runs/:id', rbac.requirePerm(PERM), (req, res) => {
      const r = row(d().prepare('SELECT * FROM test_runs WHERE id = ?').get(+req.params.id), true);
      if (!r) return res.status(404).json({ error: 'Not found' });
      const mine = running && running.id === r.id;
      res.json({ run: { ...r, suite_name: nameOf(r.suite) }, progress: mine ? running.progress : null, pct: mine ? pctOf(r.suite, running.progress) : null });
    });
    api.get('/tests/runs/:id/download', rbac.requirePerm(PERM), (req, res) => {
      const r = row(d().prepare('SELECT * FROM test_runs WHERE id = ?').get(+req.params.id), true);
      if (!r) return res.status(404).json({ error: 'Not found' });
      res.attachment(`test-${r.suite}-${r.id}.json`).type('json').send(JSON.stringify(r, null, 2));
    });
    // the complete report: the newest run of every suite with every result, the packages and security, the history
    // (report.js); ?format=json for the data, else one HTML file that prints to PDF
    api.get('/tests/report', rbac.requirePerm(PERM), (req, res, next) => {
      try {
        const config = require('../../core/config'), site = db.getSetting('site', {}) || {};
        const lang = String(req.query.lang || req.user.ui_lang || site.language || 'en').slice(0, 2);
        const newest = (s) => row(d().prepare("SELECT * FROM test_runs WHERE suite = ? AND status != 'running' ORDER BY id DESC LIMIT 1").get(s), true);
        const list = [...Object.keys(suites()), ...Object.keys(NAMES)].map((id) => ({ id, name: nameOf(id), run: newest(id) || null })).filter((x) => x.run || !NAMES[x.id]);
        const gitSha = (dir) => { try { return require('child_process').execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).toString().trim(); } catch { return ''; } };
        const upd = require('../updates/site');
        const versions = { cms: { name: 'HemWeb CMS', version: config.CMS_VERSION, sha: gitSha(path.resolve(__dirname, '..', '..', '..')) }, site: upd.applies() ? upd.installed() : null, node: process.version };
        const security = rbac.can(req.user, 'security.view') ? require('../security').report(30) : null;
        const R = require('./report');
        const data = R.data({ site: site.name || '', by: req.user.name || req.user.email, versions, suites: list, security,
          history: d().prepare("SELECT * FROM test_runs WHERE status != 'running' ORDER BY id DESC LIMIT 50").all().map((r) => row(r)) });
        const name = `test-report-${String(site.name || 'site').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'site'}-${data.generated_at.slice(0, 10)}`;
        if (req.query.format === 'json') return res.attachment(name + '.json').type('json').send(JSON.stringify(data, null, 2));
        res.attachment(name + '.html').type('html').send(R.html(data, lang));
      } catch (e) { next(e); }
    });
    // { suite: 'unit' | 'functional' | 'crawler' }
    api.post('/tests/run', rbac.requirePerm(PERM), (req, res, next) => {
      try { res.status(202).json({ id: run(String(req.body?.suite || ''), { by: req.user.name || req.user.email, external: req.body?.external ?? settings().external }) }); } catch (e) { next(e); }
    });
    // the full suite with one button: every suite after the other, and the packages checked at the same time
    api.post('/tests/run-all', rbac.requirePerm(PERM), (req, res) => {
      if (all || running) return res.status(409).json({ error: 'Tests are already running' });
      if (!internal.port()) return res.status(503).json({ error: 'The CMS is not listening yet' });
      runAll(req.user.name || req.user.email, { external: req.body?.external ?? settings().external }).catch((e) => console.error('[tests]', e.message));
      if (rbac.can(req.user, 'security.view')) require('../security').audit({ by: req.user.name || req.user.email }).catch(() => {});
      res.status(202).json({ all: allView() });
    });
    api.put('/tests/settings', rbac.requirePerm(PERM), (req, res) => {
      db.setSetting('tests', { nightly: !!req.body?.nightly, external: !!req.body?.external });
      res.json({ settings: settings() });
    });
  },
};
