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
      results.push({ group: t.group, name: t.name, status: e.skip ? 'skip' : e.warn ? 'warn' : 'fail', ms: Date.now() - t0, message: String(e.message || e).replace(/\n\s*\n/g, '\n').slice(0, 1000) });
    }
    if (running) running.progress = { done: results.length, total: list.length };
  }
  const n = (s) => results.filter((r) => r.status === s).length;
  return { summary: { total: results.length, passed: n('pass'), failed: n('fail'), warnings: n('warn'), skipped: n('skip') }, results };
}

function client() {
  const base = `http://127.0.0.1:${internal.port()}`;
  return {
    base,
    internal: internal.headers(),
    // the admin API as the site's administrator: { status, json }
    api: (method, p, body) => internal.call(method, p, body),
    async get(p, { method = 'GET', headers = {}, body } = {}) {
      const t0 = Date.now();
      const r = await fetch(base + p, { method, headers: { 'User-Agent': 'HemwebCMS-Tests/1.0', ...headers }, body, redirect: 'manual', signal: AbortSignal.timeout(30e3) });
      const text = await r.text();
      return { status: r.status, headers: r.headers, text, ms: Date.now() - t0 };
    },
  };
}

function run(suite, { by = 'schedule', external = false } = {}) {
  if (running) throw Object.assign(new Error('Tests are already running'), { status: 409 });
  if (!SUITES[suite]) throw Object.assign(new Error('Unknown test suite'), { status: 400 });
  if (!internal.port()) throw Object.assign(new Error('The CMS is not listening yet'), { status: 503 });
  const id = d().prepare("INSERT INTO test_runs (suite, status, by) VALUES (?, 'running', ?)").run(suite, String(by).slice(0, 100)).lastInsertRowid;
  running = { id, suite, progress: { done: 0 } };
  const t0 = Date.now();
  (async () => {
    let out;
    try {
      if (suite === 'unit') out = await runTests(require('./unit'), {});
      else if (suite === 'functional') out = await runTests(require('./functional'), client());
      else out = await require('./crawler').crawl({ base: client().base, external, onProgress: (p) => { if (running) running.progress = p; } });
    } catch (e) { out = { summary: { failed: 1 }, error: e.message, results: [] }; }
    const s = out.summary || {};
    const status = (s.failed || s.errors || out.error) ? 'fail' : (s.warnings ? 'warn' : 'pass');
    d().prepare("UPDATE test_runs SET status = ?, summary = ?, results = ?, ms = ?, finished_at = datetime('now') WHERE id = ?").run(status, JSON.stringify(s), JSON.stringify(out), Date.now() - t0, id);
    d().prepare('DELETE FROM test_runs WHERE id NOT IN (SELECT id FROM test_runs ORDER BY id DESC LIMIT 50)').run();
    running = null;
    if (io) io.to('admins').emit('tests:done', { id, suite, status });
    if (status === 'fail' && by === 'schedule') {
      const prev = d().prepare("SELECT status FROM test_runs WHERE suite = ? AND id < ? AND status != 'running' ORDER BY id DESC LIMIT 1").get(suite, id);
      if (!prev || prev.status !== 'fail') require('../notifications').send({ type: 'tests', title: 'The nightly {} found problems', args: [SUITES[suite].name], body: s.errors !== undefined ? `${s.errors} error(s) on ${s.pages} page(s)` : `${s.failed} of ${s.total} failed`, link: '#/tests/' + id });
    }
  })().catch((e) => { console.error('[tests]', e); running = null; });
  return id;
}

const row = (r, full) => r && ({ id: r.id, suite: r.suite, status: r.status, by: r.by, started_at: r.started_at, finished_at: r.finished_at, ms: r.ms,
  summary: (() => { try { return JSON.parse(r.summary || '{}'); } catch { return {}; } })(), ...(full ? { results: (() => { try { return JSON.parse(r.results || '{}'); } catch { return {}; } })() } : {}) });
const settings = () => ({ nightly: true, external: false, ...(db.getSetting('tests', {}) || {}) });

module.exports = {
  id: 'tests', name: 'Tests', core: true,
  description: 'Unit tests, functional tests and a crawler that checks the whole website for errors; by hand or every night.',
  permissions: { [PERM]: 'Run the automated tests and the website crawler' },
  admin: [{ id: 'tests', label: 'Tests', icon: 'check', perm: PERM, order: 95, group: 'Admin' }],
  SUITES, run,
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
        for (const s of ['unit', 'functional', 'crawler']) {
          try { await run(s, { external: st.external }); } catch { return; }
          while (running) await new Promise((r) => setTimeout(r, 2000));
        }
      }, 5 * 60e3).unref();
    }

    api.get('/tests', rbac.requirePerm(PERM), (_req, res) => {
      const last = (s) => row(d().prepare("SELECT * FROM test_runs WHERE suite = ? ORDER BY id DESC LIMIT 1").get(s));
      res.json({
        suites: Object.entries(SUITES).map(([id, s]) => ({ id, ...s, last: last(id) })),
        runs: d().prepare('SELECT * FROM test_runs ORDER BY id DESC LIMIT 30').all().map((r) => row(r)),
        running: running && { id: running.id, suite: running.suite, progress: running.progress },
        settings: settings(),
      });
    });
    api.get('/tests/runs/:id', rbac.requirePerm(PERM), (req, res) => {
      const r = row(d().prepare('SELECT * FROM test_runs WHERE id = ?').get(+req.params.id), true);
      if (!r) return res.status(404).json({ error: 'Not found' });
      res.json({ run: r, progress: running && running.id === r.id ? running.progress : null });
    });
    api.get('/tests/runs/:id/download', rbac.requirePerm(PERM), (req, res) => {
      const r = row(d().prepare('SELECT * FROM test_runs WHERE id = ?').get(+req.params.id), true);
      if (!r) return res.status(404).json({ error: 'Not found' });
      res.attachment(`test-${r.suite}-${r.id}.json`).type('json').send(JSON.stringify(r, null, 2));
    });
    // { suite: 'unit' | 'functional' | 'crawler' }
    api.post('/tests/run', rbac.requirePerm(PERM), (req, res, next) => {
      try { res.status(202).json({ id: run(String(req.body?.suite || ''), { by: req.user.name || req.user.email, external: req.body?.external ?? settings().external }) }); } catch (e) { next(e); }
    });
    api.put('/tests/settings', rbac.requirePerm(PERM), (req, res) => {
      db.setSetting('tests', { nightly: !!req.body?.nightly, external: !!req.body?.external });
      res.json({ settings: settings() });
    });
  },
};
