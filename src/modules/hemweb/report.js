'use strict';
/*
 * Status reports to HemWeb, and maintenance by HemWeb. Active when .env has HEMWEB_URL and HEMWEB_SITE_TOKEN (sites
 * installed by HemWeb, or sites HemWeb maintains and that were connected by hand under HemWeb → Sites), not in the
 * public demo.
 *
 *   report     POST <HEMWEB_URL>/api/cms/report   (Bearer HEMWEB_SITE_TOKEN), every 5 minutes when something changed
 *              and at least every 6 hours:
 *              { site, versions, tests: the newest run of every suite with its problems, security: the checks and every
 *                vulnerable package, updates: a newer CMS? }
 *   commands   GET  <HEMWEB_URL>/api/cms/commands  every minute → { commands: [{ id, type }] }
 *              with the X-HemWeb-System header: what the server is doing (processor %, memory and disk used and total
 *              in bytes, uptime, load), for the server page in My HemWeb (1.15.1)
 *                report      a report right away
 *                run-tests   the full test suite (every suite after the other); { wait: true }: answers when it is done,
 *                            with the results (HemWeb's test gate before promoting or publishing)
 *                audit       the package check (npm audit of the CMS, the site and its modules)
 *                tool-key    a maintenance key (60 minutes) for HemWeb's AI: the site's AI tools plus the maintenance
 *                            tools below (not with HEMWEB_MAINTENANCE=off)
 *                deploy-key  { target: 'cms' | 'site', repo, branch, key }: the deploy key (read-only, one repository) the
 *                            updates of the CMS or of the website use from now on; HemWeb makes one per site and
 *                            repository and adds it on GitHub. The key is never sent back. A website folder that is
 *                            not in git yet (report git.linkable) is linked to the repository with it (site.js adopt).
 *                landing { on }, export-site, import-site { id }, site-update: test and live (publish.js)
 *              the result: POST <HEMWEB_URL>/api/cms/commands/<id> { ok, result } or { ok: false, error }
 *   tools      (maintenance keys only) site_health, run_tests, test_results, check_packages, fix_packages,
 *              maintenance_job: what HemWeb's AI uses to work on a ticket, a security report or failing tests
 *
 *   HEMWEB_REPORTS=off       nothing is sent and no commands are asked for
 *   HEMWEB_MAINTENANCE=off   no maintenance keys (reports, tests and package checks still work)
 * Every command is written to the security log (hemweb_command).
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const db = require('../../core/db');
const config = require('../../core/config');
const internal = require('../../core/internal');
const security = require('../../core/security');
const keys = require('./keys');
// HemWeb's dashboard is in Dutch: the names of the suites and checks in Dutch (the CMS's own dictionary)
const NL = (x) => { try { return require('../../core/ui-i18n').tr('nl', String(x || '')); } catch { return String(x || ''); } };

// the link with HemWeb: set in the admin (HemWeb → Koppeling) or, on a server HemWeb installed, in .env (link.js)
const link = require('./link');
const env = () => link.get();
const enabled = () => Boolean(env().url && env().token) && process.env.HEMWEB_DEMO !== '1' && process.env.HEMWEB_REPORTS !== 'off';
const maintenanceAllowed = () => enabled() && env().maintenance;
const EVERY = () => Number(process.env.HEMWEB_REPORT_EVERY_MS) || 5 * 60e3;
const POLL = () => Number(process.env.HEMWEB_COMMANDS_EVERY_MS) || 60e3;
const FULL = 6 * 3600e3;
const d = () => db.get();
const json = (s, fb) => { try { return JSON.parse(s || ''); } catch { return fb; } };

// ------------------------------------------------------------------ the report
function testsPart() {
  let rows = [];
  try {
    rows = d().prepare("SELECT t.* FROM test_runs t JOIN (SELECT suite, MAX(id) id FROM test_runs WHERE status != 'running' GROUP BY suite) m ON m.id = t.id ORDER BY t.suite").all();
  } catch { return null; }
  const T = require('../tests'), R = require('../tests/report');
  const nameOf = (s) => NL((T.SUITES[s] && T.SUITES[s].name) || s);
  const suites = rows.map((r) => {
    const run = { suite: r.suite, suite_name: nameOf(r.suite), status: r.status, results: json(r.results, {}) };
    return { id: r.suite, name: nameOf(r.suite), status: r.status, summary: json(r.summary, {}), started_at: r.started_at, finished_at: r.finished_at, by: r.by,
      problems: R.problems(run).slice(0, 40).map((p) => ({ level: p.level, group: p.group || '', name: String(p.name || '').slice(0, 200), message: String(p.message || '').slice(0, 600) })) };
  });
  const st = suites.map((s) => s.status);
  return { status: !suites.length ? 'none' : st.includes('fail') ? 'fail' : st.includes('warn') ? 'warn' : 'pass', running: T.isRunning(), suites };
}

function securityPart() {
  let r;
  try { r = require('../security').report(7); } catch { return null; }
  const a = r.packages;
  return {
    status: r.status,
    checks: (r.checks || []).map((c) => ({ id: c.id, status: c.status, label: NL(c.label), detail: NL(String(c.detail || '')).slice(0, 300) })),
    packages: a ? {
      checked_at: a.checked_at, total: a.total || 0, counts: a.counts || {}, errors: a.errors || 0,
      items: (a.scopes || []).flatMap((s) => (s.items || []).map((i) => ({ scope: s.name, package: i.package, severity: i.severity, title: i.title, fix: i.fix, url: i.url || '', direct: !!i.direct }))).slice(0, 120),
      scope_errors: (a.scopes || []).filter((s) => s.status === 'error').map((s) => ({ scope: s.name, error: String(s.error || '').slice(0, 300) })),
    } : null,
    failed_logins: ((r.events || []).find((e) => e.event === 'login_failed') || {}).count || 0,
  };
}

// continuous integration (modules/updates/ci.js): on or off, and what it last tested and installed per branch
function ciPart() {
  try {
    const ci = require('../updates/ci').status();
    const st = db.getSetting('ci_state', {}) || {};
    const one = (x) => x && { latest: x.latest || null, tested: x.tested || null, status: x.status || null, tested_at: x.tested_at || null, deployed: x.deployed || null, deployed_at: x.deployed_at || null, message: String(x.message || '').slice(0, 200), error: x.error || null };
    return { enabled: !!(ci && ci.settings ? ci.settings.enabled : (db.getSetting('ci', {}) || {}).enabled), site: one(st.site), cms: one(st.cms) };
  } catch { return null; }
}
function updatesPart() {
  const ck = db.getSetting('cms_update_check', null);
  return ck ? { checked_at: ck.checked_at, available: !!ck.available, latest: ck.latest ? { version: ck.latest.version || '', sha: ck.latest.sha || '', message: String(ck.latest.message || '').slice(0, 200) } : null } : null;
}

// which repositories the updates use, and with which deploy key (its fingerprint only)
function gitPart() {
  const one = (s) => s && { repo: s.repo || '', branch: s.branch || '', deploy_key: s.has_key ? s.key_fingerprint || 'set' : null, token: !!s.has_token };
  let cms = null, site = null;
  try { cms = one(require('../updates').settings()); } catch {}
  let linkable = false;
  try { const u = require('../updates/site'); if (u.applies()) site = one(u.settings()); else linkable = u.canAdopt(); } catch {}
  // linkable: a website folder of its own that is not in git yet; HemWeb sends its repository and deploy key
  return { cms, site, linkable };
}

// the npm on this server (asked once in a while; the report never waits for it)
let npmVersion = null, npmAsked = 0;
function npmVer() {
  if (Date.now() - npmAsked > 6 * 3600e3) {
    npmAsked = Date.now();
    try {
      const win = process.platform === 'win32';
      require('child_process').execFile(win ? 'npm.cmd' : 'npm', ['-v'], { timeout: 20000, shell: win, windowsHide: true }, (err, out) => {
        const v = String(out || '').trim().split('\n').pop();
        if (!err && /^\d+\.\d+/.test(v)) npmVersion = v;
      });
    } catch { /* no npm on the path */ }
  }
  return npmVersion;
}
function build() {
  const site = db.getSetting('site', {}) || {};
  let siteVersion = null;
  try { const u = require('../updates/site'); if (u.applies()) siteVersion = u.installed(); } catch {}
  return {
    site: { name: site.name || '', url: (site.public_url || config.SITE_URL || '').replace(/\/$/, ''), language: site.language || '' },
    versions: { cms: config.CMS_VERSION, site: siteVersion, node: process.version, npm: npmVer(), platform: process.platform },
    tests: testsPart(), security: securityPart(), updates: updatesPart(), git: gitPart(), ci: ciPart(),
    maintenance: maintenanceAllowed(),
    environment: ['test', 'develop'].includes(env().env) ? env().env : 'live',
    landing: (() => { try { return require('./publish').landingOn(); } catch { return false; } })(),
    published: (() => { try { const l = require('./publish').last(); return l ? { id: l.id, applied_at: l.applied_at || null, failed_at: l.failed_at || null, error: l.error || null } : null; } catch { return null; } })(),
  };
}

// ------------------------------------------------------------------ the server's processor, memory and disk
// processor: the share of time the cores were busy since the last poll; memory: MemAvailable on Linux (what programs
// can still get, not counting the file cache), free memory elsewhere; disk: the system disk (/ or C:\)
let lastCpu = null;
function cpuTimes() {
  let busy = 0, idle = 0;
  for (const c of os.cpus()) for (const [k, v] of Object.entries(c.times)) { if (k === 'idle') idle += v; else busy += v; }
  return { busy, idle };
}
function systemPart() {
  const now = cpuTimes();
  let cpu = null;
  if (lastCpu) { const b = now.busy - lastCpu.busy, i = now.idle - lastCpu.idle; if (b + i > 0) cpu = Math.round((b / (b + i)) * 1000) / 10; }
  lastCpu = now;
  let total = os.totalmem(), avail = os.freemem();
  try {
    const m = fs.readFileSync('/proc/meminfo', 'utf8');
    const kb = (k) => Number((new RegExp('^' + k + ':\\s+(\\d+)', 'm').exec(m) || [])[1]) * 1024;
    if (kb('MemTotal')) { total = kb('MemTotal'); avail = kb('MemAvailable') || avail; }
  } catch { /* not Linux */ }
  let disk = null;
  try {
    const s = fs.statfsSync(process.platform === 'win32' ? (process.env.SystemDrive || 'C:') + '\\' : '/');
    disk = { total: s.blocks * s.bsize, used: (s.blocks - s.bfree) * s.bsize };
  } catch { /* not available */ }
  return { cpu, cores: os.cpus().length, mem: { total, used: Math.max(0, total - avail) }, disk, uptime: Math.round(os.uptime()), load: process.platform === 'win32' ? null : os.loadavg().map((x) => Math.round(x * 100) / 100) };
}

// ------------------------------------------------------------------ talking to HemWeb
async function call(method, pathname, body, extra = {}) {
  const r = await fetch(env().url + pathname, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env().token}`, 'User-Agent': `HemwebCMS/${config.CMS_VERSION}`, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30e3),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `HemWeb answered ${r.status}`), { status: r.status });
  return j;
}

const state = { last: null, hash: '', sentAt: 0, error: null };
async function send(force = false) {
  if (!enabled()) return null;
  const report = build();
  const hash = crypto.createHash('sha256').update(JSON.stringify(report)).digest('hex');
  if (!force && hash === state.hash && Date.now() - state.sentAt < FULL) return null;
  try {
    const j = await call('POST', '/api/cms/report', { ...report, sent_at: new Date().toISOString() });
    Object.assign(state, { hash, sentAt: Date.now(), last: new Date().toISOString(), error: null });
    return j;
  } catch (e) { state.error = e.message; throw e; }
}

const COMMANDS = {
  report: async () => { await send(true); return { sent: true }; },
  'run-tests': async (c) => {
    const T = require('../tests');
    if (!(c && c.args && c.args.wait)) {
      T.runAll('HemWeb').catch((e) => console.error('[hemweb] tests:', e.message));
      return { started: true };
    }
    // the gate: a fresh full run (after one that is already going), then its results
    while (T.isRunning() || T.allRunning()) await new Promise((r) => setTimeout(r, 2000));
    const by = String(c.args.by || 'HemWeb').slice(0, 80);
    await T.runAll(by);
    const t = testsPart() || { status: 'none', suites: [] };
    send(true).catch(() => {});
    return { status: t.status, suites: t.suites.map((x) => ({ id: x.id, name: x.name, status: x.status, summary: x.summary, problems: x.problems.slice(0, 10) })) };
  },
  audit: async () => {
    require('../security').audit({ by: 'HemWeb' }).then(() => send(true)).catch((e) => console.error('[hemweb] audit:', e.message));
    return { started: true };
  },
  'deploy-key': async (c) => {
    const a = c.args || {}, G = require('../updates/git');
    const key = G.normKey(a.key);
    if (!G.isKey(key)) throw new Error('No valid private key');
    const repo = String(a.repo || '').trim(), branch = String(a.branch || '').trim().replace(/[^\w./-]/g, '').slice(0, 100);
    if (!/^(https:\/\/github\.com\/|git@github\.com:)[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Not a GitHub repository address');
    if (a.target === 'site') {
      const u = require('../updates/site');
      // a website folder that is not in git yet becomes a checkout of its repository with this key (site.js adopt)
      if (!u.applies()) {
        if (!u.canAdopt()) throw new Error('This site is not a project of its own in git');
        const job = u.adopt({ by: 'HemWeb', repo, branch: branch || 'main', key });
        return { target: 'site', repo, linking: true, job: job && job.id, fingerprint: (G.publicKey(key) || {}).fingerprint || null };
      }
      const cur = u.settings();
      u.saveSettings({ repo, branch: branch || cur.branch, deploy_key: key, auto_check: cur.auto_check, auto_install: cur.auto_install });
    } else require('../updates').saveDeployKey(repo, key, branch);
    const pk = G.publicKey(key);
    return { target: a.target === 'site' ? 'site' : 'cms', repo, fingerprint: pk ? pk.fingerprint : null };
  },
  landing: async (c) => require('./publish').setLanding((c.args || {}).on !== false),
  'export-site': async () => require('./publish').exportSite(),
  'import-site': async (c) => require('./publish').importSite({ id: (c.args || {}).id, by: 'HemWeb' }),
  'site-update': async () => {
    const u = require('../updates/site');
    if (!u.applies()) return { skipped: 'not a project of its own' };
    const job = u.update({ by: 'HemWeb: publish to live' });
    return { started: true, job: job && job.id };
  },
  'tool-key': async () => {
    if (!maintenanceAllowed()) throw new Error('Maintenance by HemWeb is switched off on this site (HemWeb → Koppeling)');
    const site = db.getSetting('site', {}) || {};
    return { key: keys.issue('maintenance', 60), minutes: 60, url: (site.public_url || config.SITE_URL || '').replace(/\/$/, '') };
  },
};
let polling = false;
async function poll() {
  if (!enabled() || polling) return;
  polling = true;
  try {
    let sys = ''; try { sys = JSON.stringify(systemPart()); } catch { /* skip */ }
    const j = await call('GET', '/api/cms/commands', undefined, sys ? { 'X-HemWeb-System': sys } : {});
    for (const c of (Array.isArray(j.commands) ? j.commands : []).slice(0, 10)) {
      const id = String(c.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64), run = COMMANDS[c.type];
      if (!id) continue;
      let out;
      try {
        if (!run) throw new Error('Unknown command');
        out = { ok: true, result: await run(c) };
        security.audit('hemweb_command', { detail: String(c.type) });
      } catch (e) { out = { ok: false, error: e.message }; }
      await call('POST', '/api/cms/commands/' + id, out).catch((e) => console.error('[hemweb] command result:', e.message));
    }
  } catch (e) { if (e.status !== 404) state.error = e.message; } finally { polling = false; }
}

// the timers run once; they do nothing while there is no link, so a link made later in the admin starts the reports
// (start({ now: true }) sends the first one right away)
let timers = null;
function start({ now = false } = {}) {
  npmVer();   // ask npm early, so the first reports already have its version
  if (!timers) {
    const a = setInterval(() => { if (enabled()) send().catch(() => {}); }, EVERY());
    const b = setInterval(() => { if (enabled()) poll(); }, POLL());
    timers = [a, b];
    for (const t of timers) t.unref();
  }
  if (!enabled()) return;
  const first = setTimeout(() => { send(true).catch(() => {}); poll(); }, now ? 500 : Number(process.env.HEMWEB_REPORT_FIRST_MS) || 20e3);
  first.unref();
}

// ------------------------------------------------------------------ maintenance tools
// For HemWeb's AI with a maintenance key only (index.js filters on scope).
function tools(tool) {
  const api = async (method, p, body) => { const r = await internal.call(method, p, body); if (r.status >= 400) throw Object.assign(new Error((r.json && r.json.error) || `HTTP ${r.status}`), { status: r.status }); return r.json; };
  const scoped = (name, description, props, required, run) => tool(name, description, props, required, run, 'maintenance');
  scoped('site_health', 'The health of this site: the newest run of every test suite with every failed test and warning, the security checks, every vulnerable package (with its fix), the versions of the CMS and Node.js and whether a newer CMS exists. Start here.', {}, null, () => build());
  scoped('run_tests', 'Starts the full test suite (unit, functional, crawler and the tests of the site\'s own modules), one suite after the other. Takes a few minutes: follow it with test_results.', {}, null, async () => api('POST', '/tests/run-all', {}));
  scoped('test_results', 'Whether tests are running now, and the newest result of every suite with every failed test and warning.', {}, null, () => testsPart());
  scoped('check_packages', 'Starts the package check (npm audit of the CMS, the site and its modules). Takes up to a few minutes; then read site_health.', {}, null, async () => api('POST', '/security/audit', {}));
  scoped('fix_packages', 'Updates vulnerable packages (npm audit fix), first only safe updates; with major: true also major versions when the safe updates are not enough. Checks that the packages still load and puts them back when they do not. With restart: true the server restarts when the CMS\'s own packages changed (the site is away for a few seconds). Follow it with maintenance_job.', {
    major: { type: 'boolean', description: 'Also major versions (may change behaviour; run the tests afterwards)' }, restart: { type: 'boolean', description: 'Restart when the CMS\'s packages changed (default true)' },
  }, null, async (a) => api('POST', '/security/maintenance/fix', { major: !!a.major, restart: a.restart !== false }));
  scoped('maintenance_job', 'The current or last maintenance job (package fixes, rebuilds): state, step, result and the end of its log.', {}, null, async () => api('GET', '/security/maintenance/job'));
}

module.exports = { enabled, maintenanceAllowed, build, send, poll, start, tools, state, systemPart };
