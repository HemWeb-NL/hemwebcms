'use strict';
/*
 * Security: automatic checks of the Node.js packages for known vulnerabilities (npm audit) and a security report.
 *
 * Packages: every day (and with "Check now") the CMS runs `npm audit --omit=dev` for its own packages and for every
 * custom module with a package.json (modules/<id>/). New vulnerabilities become a notification for everyone who may
 * see the security report. HEMWEB_AUDIT=off switches the daily check off; HEMWEB_AUDIT_HOURS sets the interval.
 *
 * Report: the package results, a list of checks (HTTPS, production mode, Node.js support, backups, accounts, …),
 * the security log of the period and the IP addresses with the most failed sign-ins. It can be downloaded and,
 * if switched on, is mailed every week to the people who may see it.
 */
const fs = require('fs');
const path = require('path');
const config = require('../../core/config');
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const ui = require('../../core/ui-i18n');

const PERM = 'security.view';
const SEV = ['critical', 'high', 'moderate', 'low', 'info'];
const err = (status, message) => Object.assign(new Error(message), { status });
const d = () => db.get();

// ---------- npm audit ----------
const { npm } = require('./npm');
// the places with packages: the CMS itself and every custom module with a package.json
function scopes() {
  // a site that is a project of its own next to the CMS (modules/updates/site.js): the CMS's own folder, and the site's
  const own = (() => { try { return require('../updates/site').applies(); } catch { return false; } })();
  const siteDir = own ? require('../updates/site').dir() : null;
  const siteName = () => { try { return JSON.parse(fs.readFileSync(path.join(siteDir, 'package.json'), 'utf8')).name || 'Website'; } catch { return 'Website'; } };
  const out = own ? [{ id: 'cms', name: 'HemWeb CMS', dir: path.resolve(__dirname, '..', '..', '..') }, { id: 'site', name: siteName(), dir: siteDir }]
    : [{ id: 'cms', name: 'HemWeb CMS', dir: config.ROOT }];
  const mods = path.join(config.ROOT, 'modules');
  try { for (const m of fs.readdirSync(mods)) if (fs.existsSync(path.join(mods, m, 'package.json'))) out.push({ id: 'module:' + m, name: m, dir: path.join(mods, m) }); } catch {}
  return out.filter((s) => fs.existsSync(path.join(s.dir, 'package.json')));
}
// npm's report → { counts, items: [{ package, severity, title, url, range, fix }] }
function parse(report) {
  const counts = Object.fromEntries(SEV.map((s) => [s, 0]));
  const items = [];
  for (const [name, v] of Object.entries(report.vulnerabilities || {})) {
    const via = (v.via || []).filter((x) => x && typeof x === 'object');
    const fix = v.fixAvailable === true ? 'Update available' : v.fixAvailable && v.fixAvailable.name ? `Update ${v.fixAvailable.name} to ${v.fixAvailable.version}${v.fixAvailable.isSemVerMajor ? ' (major version)' : ''}` : 'No fix yet';
    const advisories = via.length ? via : [{ title: `Through ${(v.via || []).filter((x) => typeof x === 'string').join(', ') || 'a dependency'}`, url: '', severity: v.severity }];
    for (const a of advisories) items.push({ package: name, severity: a.severity || v.severity, title: String(a.title || '').slice(0, 300), url: /^https:\/\//.test(a.url || '') ? a.url : '', range: String(a.range || v.range || '').slice(0, 120), fix, direct: !!v.isDirect });
    counts[v.severity] = (counts[v.severity] || 0) + 1;
  }
  items.sort((a, b) => SEV.indexOf(a.severity) - SEV.indexOf(b.severity) || a.package.localeCompare(b.package));
  return { counts, total: Object.keys(report.vulnerabilities || {}).length, items: items.slice(0, 300) };
}
async function auditScope(s) {
  const base = { id: s.id, name: s.name };
  try {
    // npm audit needs a lock file; make one without touching node_modules when it is missing
    if (!fs.existsSync(path.join(s.dir, 'package-lock.json')) && !fs.existsSync(path.join(s.dir, 'npm-shrinkwrap.json'))) {
      const l = await npm(['install', '--package-lock-only', '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'], s.dir);
      if (l.code !== 0) return { ...base, status: 'error', error: 'Could not read the installed packages: ' + l.out.trim().split('\n').slice(-2).join(' ').slice(0, 300) };
    }
    const r = await npm(['audit', '--omit=dev', '--json'], s.dir);
    let report = null; try { report = JSON.parse(r.out.slice(r.out.indexOf('{'))); } catch {}
    if (!report || (report.error && !report.vulnerabilities)) return { ...base, status: 'error', error: (report && report.error && (report.error.summary || report.error.code)) || 'npm audit did not answer (is the server online?)' };
    const p = parse(report);
    return { ...base, status: p.total ? 'vulnerable' : 'ok', ...p };
  } catch (e) { return { ...base, status: 'error', error: e.message }; }
}

let running = null;
async function audit({ by = 'schedule' } = {}) {
  if (running) return running;
  running = (async () => {
    const before = db.getSetting('security_audit', null);
    const results = [];
    for (const s of scopes()) results.push(await auditScope(s));
    const counts = Object.fromEntries(SEV.map((s) => [s, results.reduce((n, r) => n + ((r.counts && r.counts[s]) || 0), 0)]));
    const result = { checked_at: new Date().toISOString(), by, total: results.reduce((n, r) => n + (r.total || 0), 0), counts, errors: results.filter((r) => r.status === 'error').length, scopes: results };
    db.setSetting('security_audit', result);
    // only what is new is worth a notification
    const known = new Set(((before && before.scopes) || []).flatMap((r) => (r.items || []).map((i) => `${r.id}|${i.package}|${i.title}`)));
    const fresh = results.flatMap((r) => (r.items || []).filter((i) => !known.has(`${r.id}|${i.package}|${i.title}`)).map((i) => ({ ...i, scope: r.name })));
    if (fresh.length) {
      const worst = SEV.find((s) => fresh.some((i) => i.severity === s));
      const names = [...new Set(fresh.map((i) => i.package))];
      require('../notifications').send({ type: 'security', title: 'New vulnerability in {} package(s): {}', args: [String(names.length), names.slice(0, 4).join(', ') + (names.length > 4 ? ' …' : '')], body: `${worst} · ${[...new Set(fresh.map((i) => i.scope))].join(', ')}`, link: '#/tests/security' });
    }
    return result;
  })().finally(() => { running = null; });
  return running;
}

// ---------- the report ----------
const EVENTS = {
  login: 'Sign-ins', login_failed: 'Failed sign-ins', logout: 'Sign-outs', password_changed: 'Passwords changed', password_reset_requested: 'Password resets requested',
  password_reset: 'Passwords reset with a link', password_reset_unknown: 'Password resets for unknown addresses', csrf_rejected: 'Requests without a valid security token',
  cross_site_request_blocked: 'Blocked requests from other sites', session_rejected_browser_mismatch: 'Sessions refused: other browser', session_rejected_ip_mismatch: 'Sessions refused: other network',
  session_idle_timeout: 'Sessions ended after inactivity', session_expired: 'Sessions expired', session_user_disabled: 'Sessions of disabled users ended', sessions_revoked: 'Sessions ended by an administrator',
  session_revoked: 'Sessions ended by an administrator', setup_code_rejected: 'Wrong setup codes', setup_completed: 'Setup completed', form_spam: 'Spam stopped in forms', hemweb_setup_tool: 'Changes by the AI',
};
const WARN_EVENTS = ['login_failed', 'csrf_rejected', 'cross_site_request_blocked', 'session_rejected_browser_mismatch', 'session_rejected_ip_mismatch', 'setup_code_rejected', 'password_reset_unknown'];
// Node.js release lines and the end of their support
const NODE_EOL = { 18: '2025-04-30', 20: '2026-04-30', 22: '2027-04-30', 24: '2028-04-30', 26: '2029-04-30' };

function checks(audit, ev) {
  const out = [];
  const add = (id, status, label, detail) => out.push({ id, status, label, detail });
  const site = db.getSetting('site', {}) || {};
  const url = site.public_url || config.SITE_URL || '';
  add('https', /^https:\/\//.test(url) ? 'ok' : config.PRODUCTION ? 'fail' : 'warn', 'The site uses HTTPS', url || 'No public address set (Settings → Website)');
  add('production', config.PRODUCTION ? 'ok' : 'warn', 'Runs in production mode', config.PRODUCTION ? 'NODE_ENV=production' : 'Set NODE_ENV=production in .env on the live server');
  const major = +process.versions.node.split('.')[0], eol = NODE_EOL[major];
  const nodeOk = eol ? new Date(eol) > new Date() : major > 26;
  add('node', major % 2 === 1 ? 'warn' : nodeOk ? 'ok' : 'fail', 'Node.js still gets security updates', `Node.js ${process.version}${eol ? ` · supported until ${eol}` : ''}${major % 2 === 1 ? ' · odd versions are short-lived: use an even (LTS) version' : ''}`);
  if (!audit) add('packages', 'warn', 'Packages checked for known vulnerabilities', 'Not checked yet');
  else {
    const age = (Date.now() - new Date(audit.checked_at).getTime()) / 3600e3;
    const bad = audit.counts.critical + audit.counts.high;
    add('packages', audit.total ? (bad ? 'fail' : 'warn') : audit.errors ? 'warn' : age > 72 ? 'warn' : 'ok', 'No known vulnerabilities in the packages',
      audit.total ? `${audit.total} vulnerable package(s): ${SEV.filter((s) => audit.counts[s]).map((s) => `${audit.counts[s]} ${s}`).join(', ')}` : audit.errors ? 'The check could not finish for every part' : `Checked ${audit.checked_at.slice(0, 16).replace('T', ' ')}`);
  }
  let backups = [];
  try { backups = fs.readdirSync(config.BACKUP_DIR).filter((f) => f.endsWith('.sqlite')).map((f) => fs.statSync(path.join(config.BACKUP_DIR, f)).mtimeMs); } catch {}
  const last = backups.length ? Math.max(...backups) : 0, days = last ? Math.floor((Date.now() - last) / 864e5) : null;
  add('backups', last && days <= 7 ? 'ok' : 'warn', 'A recent backup of the database', last ? `Last backup ${days === 0 ? 'today' : days + ' day(s) ago'} · System → Create backup` : 'No backup yet · System → Create backup');
  const users = d().prepare('SELECT u.email, u.active, u.last_login, u.created_at, r.permissions FROM users u JOIN roles r ON r.id = u.role_id').all();
  const admins = users.filter((u) => u.active && /"\*"/.test(u.permissions));
  add('admins', admins.length <= 3 ? 'ok' : 'warn', 'A small number of administrators', `${admins.length} active user(s) with every permission`);
  const stale = users.filter((u) => u.active && new Date(String(u.last_login || u.created_at).replace(' ', 'T') + 'Z') < new Date(Date.now() - 90 * 864e5));
  add('stale', stale.length ? 'warn' : 'ok', 'No unused accounts', stale.length ? `${stale.length} active account(s) not used for 90 days: ${stale.slice(0, 5).map((u) => u.email).join(', ')}` : 'Every active account was used in the last 90 days');
  add('env', process.env.ADMIN_PASSWORD ? 'warn' : 'ok', 'No start password left in .env', process.env.ADMIN_PASSWORD ? 'Remove ADMIN_PASSWORD from .env: it was only needed for the first start' : 'ADMIN_PASSWORD is not set');
  // quantum computers (core/pqc.js): the key exchange of connections can be recorded now and broken later; stored data
  // uses symmetric cryptography only, which stays safe
  const pq = require('../../core/pqc').status();
  add('pq_tls', pq.tls ? 'ok' : 'warn', 'Connections are protected against quantum computers',
    pq.tls ? 'HTTPS and the connections of the CMS use the post-quantum key exchange X25519MLKEM768 (ML-KEM-768 with X25519)'
      : 'This Node.js has no ML-KEM (OpenSSL 3.5 or newer): update Node.js under Security → Maintenance');
  add('pq_data', 'ok', 'Stored data is safe from quantum computers', 'Secrets: AES-256-GCM; passwords: scrypt; sessions, links and form tokens: 256-bit random values and HMAC-SHA-256');
  let gitKey = false;
  try { gitKey = !!require('../updates').fullSettings().key; } catch {}
  if (gitKey) add('pq_ssh', pq.ssh.length ? 'ok' : 'warn', 'Updates are fetched with a post-quantum key exchange',
    pq.ssh.length ? `git over SSH: ${pq.ssh[0]}` : 'The ssh on this server has no post-quantum key exchange: install OpenSSH 9.0 or newer');
  const failed24 = d().prepare("SELECT COUNT(*) n FROM security_log WHERE event = 'login_failed' AND created_at >= datetime('now', '-1 day')").get().n;
  add('logins', failed24 > 25 ? 'warn' : 'ok', 'No large number of failed sign-ins', `${failed24} failed sign-in(s) in the last 24 hours`);
  void ev;
  return out;
}

function report(days = 30) {
  days = Math.max(1, Math.min(365, +days || 30));
  const since = `-${days} days`;
  const audit = db.getSetting('security_audit', null);
  const ev = d().prepare('SELECT event, COUNT(*) n FROM security_log WHERE created_at >= datetime(\'now\', ?) GROUP BY event ORDER BY n DESC').all(since)
    .map((r) => ({ event: r.event, label: EVENTS[r.event] || r.event.replace(/_/g, ' '), count: r.n, warn: WARN_EVENTS.includes(r.event) }));
  const ips = d().prepare("SELECT ip, COUNT(*) n, MAX(created_at) last FROM security_log WHERE event = 'login_failed' AND created_at >= datetime('now', ?) AND ip != '' GROUP BY ip ORDER BY n DESC LIMIT 10").all(since);
  const recent = d().prepare(`SELECT id, event, email, ip, detail, created_at FROM security_log WHERE event IN (${WARN_EVENTS.map(() => '?').join(',')}, 'password_changed', 'sessions_revoked', 'session_revoked', 'setup_completed') ORDER BY id DESC LIMIT 50`).all(...WARN_EVENTS)
    .map((r) => ({ ...r, label: EVENTS[r.event] || r.event, detail: String(r.detail || '').slice(0, 200) }));
  const list = checks(audit, ev);
  const status = list.some((c) => c.status === 'fail') ? 'fail' : list.some((c) => c.status === 'warn') ? 'warn' : 'ok';
  const site = db.getSetting('site', {}) || {};
  return { generated_at: new Date().toISOString(), site: site.name || '', version: config.CMS_VERSION, days, status, checks: list, packages: audit, running: !!running, events: ev, failed_ips: ips, recent, settings: settings() };
}
const settings = () => ({ weekly_email: true, ...(db.getSetting('security', {}) || {}) });

// ---------- the weekly email ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])).replace(/\{\{/g, '{ {');
async function weekly(force = false) {
  const st = db.getSetting('security_weekly', {}) || {};
  if (!force && (!settings().weekly_email || (st.sent_at && Date.now() - new Date(st.sent_at).getTime() < 7 * 864e5 - 3600e3))) return { sent: 0 };
  const r = report(7);
  const mail = require('../mail');
  const users = d().prepare('SELECT u.email, u.name, u.ui_lang, r.permissions FROM users u JOIN roles r ON r.id = u.role_id WHERE u.active = 1').all()
    .filter((u) => { try { return rbac.can({ permissions: JSON.parse(u.permissions) }, PERM); } catch { return false; } });
  const base = ((db.getSetting('site', {}) || {}).public_url || config.SITE_URL || '').replace(/\/$/, '');
  let sent = 0;
  for (const u of users) {
    const L = u.ui_lang || (db.getSetting('site', {}) || {}).language || 'en', T = (s, ...a) => ui.t(L, s, ...a);
    const icon = { ok: '✅', warn: '⚠️', fail: '⛔' };
    const html = `<p>${esc(T('The security report of {} for the last 7 days.', r.site || 'your site'))}</p>` +
      `<p><strong>${esc(T(r.status === 'ok' ? 'Everything looks good.' : r.status === 'warn' ? 'A few things need attention.' : 'Something needs your attention now.'))}</strong></p>` +
      `<ul>${r.checks.map((c) => `<li>${icon[c.status]} ${esc(T(c.label))} <span style="color:#5D636C">· ${esc(ui.tr(L, c.detail))}</span></li>`).join('')}</ul>` +
      (r.events.length ? `<p><strong>${esc(T('Security log'))}</strong></p><ul>${r.events.slice(0, 10).map((e) => `<li>${esc(T(e.label))}: ${e.count}</li>`).join('')}</ul>` : '');
    const template = { key: 'security_report', enabled: true, subject: T('Security report for {}', r.site || 'your site'), preheader: T('Packages, sign-ins and settings of the last 7 days'),
      design: mail.normalizeDesign({ settings: {}, blocks: [{ type: 'header', data: { title: '{{site.name}}', bg: '#17191E' } }, { type: 'heading', data: { text: T('Weekly security report') } },
        { type: 'text', data: { html } }, ...(base ? [{ type: 'button', data: { button: { label: T('Open the full report'), url: base + '/admin/#/tests/security' } } }] : [])] }) };
    const res = await mail.send('security_report', u.email, {}, { template });
    if (res.status === 'sent' || res.status === 'logged') sent++;
  }
  db.setSetting('security_weekly', { sent_at: new Date().toISOString(), sent });
  return { sent };
}

module.exports = {
  id: 'security', name: 'Security', core: true,
  description: 'Daily check of the Node.js packages (npm audit) for the CMS and custom modules, and the security report.',
  permissions: { [PERM]: 'See the security report and package vulnerabilities' },
  // no menu item of its own: the second tab of Tests (#/tests/security), one panel for the health of the site
  admin: [],
  audit, report, weekly, parse,

  // Captcha (1.15.1, src/core/captcha.js): its settings on Integrations, the provider's sources in the CSP, and the
  // script that puts the widget in the forms that ask for it
  settingsPanels: [require('../../core/captcha').panel],
  cspExtras(req) {
    const c = require('../../core/captcha');
    if (/^\/admin(\/|$)/.test(req.path || '')) return c.needed('admin') ? c.csp() : null;
    return c.csp();
  },
  pageFoot(ctx) {
    if (ctx.draft || (ctx.req && ctx.req.query && ctx.req.query.cms_theme)) return '';
    const cfg = require('../../core/captcha').publicConfig();
    if (!cfg) return '';
    const attr = JSON.stringify(cfg).replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/</g, '&lt;');
    return `<script src="/site-assets/captcha.js?v=${encodeURIComponent(config.CMS_VERSION)}" defer data-config='${attr}'></script>`;
  },

  setup({ api }) {
    if (process.env.HEMWEB_AUDIT !== 'off' && process.env.NODE_ENV !== 'test') {
      const hours = Math.max(1, +process.env.HEMWEB_AUDIT_HOURS || 24);
      const due = () => { const a = db.getSetting('security_audit', null); return !a || Date.now() - new Date(a.checked_at).getTime() > hours * 3600e3 - 60e3; };
      const tick = () => { if (due()) audit().catch((e) => console.error('[security] audit:', e.message)); weekly().catch((e) => console.error('[security] weekly:', e.message)); };
      setTimeout(tick, 90e3).unref();
      setInterval(tick, 3600e3).unref();
    }
    api.get('/security/report', rbac.requirePerm(PERM), (req, res) => res.json(report(req.query.days)));
    api.get('/security/report.json', rbac.requirePerm(PERM), (req, res) => {
      res.attachment(`security-report-${new Date().toISOString().slice(0, 10)}.json`).type('json').send(JSON.stringify(report(req.query.days), null, 2));
    });
    // runs in the background (minutes); the report shows running: true until it is done
    api.post('/security/audit', rbac.requirePerm(PERM), (req, res) => {
      audit({ by: req.user.name || req.user.email }).catch((e) => console.error('[security] audit:', e.message));
      res.status(202).json({ running: true });
    });
    api.put('/security/settings', rbac.requirePerm(PERM), (req, res) => {
      db.setSetting('security', { ...settings(), weekly_email: !!req.body?.weekly_email });
      res.json({ settings: settings() });
    });
    // ---- maintenance (system.update): fix vulnerabilities, update npm / Node.js, rebuild, restart ----
    const M = require('./maintenance'), SYS = rbac.requirePerm('system.update');
    const by = (req) => req.user.name || req.user.email;
    const go = (fn) => async (req, res, next) => { try { res.status(202).json({ job: await fn(req) }); } catch (e) { next(e); } };
    // an installed CMS (core/packaged.js): its packages and Node.js come with the installer, never changed here
    const own = (fn) => (req, res, next) => { const P = require('../../core/packaged'); if (P.kind()) return res.status(400).json({ error: P.how() }); return fn(req, res, next); };
    api.get('/security/maintenance', SYS, async (_req, res, next) => { try { res.json(await M.versions()); } catch (e) { next(e); } });
    api.get('/security/maintenance/job', SYS, (_req, res) => res.json({ job: M.view() }));
    api.post('/security/maintenance/fix', SYS, own(go((req) => M.fixPackages({ major: !!req.body?.major, restart: !!req.body?.restart, by: by(req) }))));
    api.post('/security/maintenance/rebuild', SYS, own(go((req) => M.rebuild({ restart: req.body?.restart !== false, by: by(req) }))));
    api.post('/security/maintenance/npm', SYS, own(go((req) => M.updateNpm({ by: by(req) }))));
    api.post('/security/maintenance/node', SYS, own(go((req) => M.updateNode({ by: by(req) }))));
    api.post('/security/maintenance/restart', SYS, (req, res) => res.status(202).json(M.restartServer(by(req))));

    api.post('/security/weekly-test', rbac.requirePerm(PERM), async (_req, res, next) => {
      try { res.json(await weekly(true)); } catch (e) { next(e); }
    });
    void err;
  },
};
