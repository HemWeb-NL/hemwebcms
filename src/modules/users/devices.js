'use strict';
/*
 * Signing in from a new device (10 Dec 2026).
 *
 * A password sign-in to the CMS from a browser that this account has not signed in from before does not start a
 * session. The user gets an e-mail (template "user_new_device") with the device, the IP address and where that is
 * (when known, from the network itself: no look-ups at other services), the time, a "Continue signing in" button and a
 * "This wasn't me" link. The sign-in completes only through that button:
 *  - The browser that asked shows a waiting page. It holds a random secret in an HttpOnly cookie (hw_wait, sent only
 *    to /admin/api/auth) and asks every few seconds whether the sign-in was confirmed (POST /auth/device/wait). The
 *    pending sign-in is bound to that browser (its cookie and its user-agent).
 *  - The e-mail holds another random token, valid once for 15 minutes, in the #fragment of the address, so it never
 *    reaches a request log; only its SHA-256 is stored. The page it opens asks for a click first (a mail scanner that
 *    opens links signs nobody in). Clicked in the browser that asked: signed in right there. Clicked elsewhere (a
 *    phone): the waiting browser continues by itself.
 *  - "This wasn't me" blocks the attempt (and ends the session if it had already gone through), and refuses new
 *    attempts for this account from that network for an hour.
 *  - A browser that signed in gets a long-lived device cookie per user: hw_dev_<user id> = <row id>.<secret>.<HMAC>;
 *    the database keeps only the SHA-256 of the secret. Known devices sign in as before. Users → Devices lists them,
 *    with "Forget".
 * The check is off by default and on only when an administrator switches it on (Settings → Signing in from a new
 * device; 10 Dec 2026). It is off anyway with HEMWEB_DEVICE_CHECK=off in
 * .env (for when the mail server is down and nobody can get in), while no SMTP server is set up or the e-mail template
 * is switched off (nobody could confirm), and for addresses that cannot receive mail (example.com, .invalid, .test,
 * .localhost: tests, the self-tests and local copies; .local, .internal, .lan and other names of local networks). Sign-in with Google, Microsoft, Apple or Firebase is checked by
 * that provider and is not asked again; API keys and the setup wizard do not sign in through here.
 */
const crypto = require('crypto');
const db = require('../../core/db');
const config = require('../../core/config');
const security = require('../../core/security');

const TEMPLATE = 'user_new_device';
const TTL = 15 * 60e3;                // the e-mail's link and the waiting page
const DEVICE_MAX_AGE = 400 * 86400;   // seconds: browsers keep a cookie at most 400 days
const MAX_DEVICES = 30;               // per user; the oldest go first
const PATH = '/admin/api/auth';
const WAIT = 'hw_wait';
const devCookie = (uid) => `hw_dev_${uid}`;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const rnd = () => crypto.randomBytes(32).toString('base64url');
const KEY = Buffer.from(crypto.hkdfSync('sha256', config.APP_SECRET, 'hemweb', 'device-cookie-v1', 32));
const mac = (s) => crypto.createHmac('sha256', KEY).update(String(s)).digest('base64url');
const cookie = (name, value, maxAge) => `${name}=${value}; Path=${PATH}; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAge)}${security.SECURE ? '; Secure' : ''}`;
// addresses that cannot receive mail: never asked, they could never confirm. RFC 2606/6761 (example, invalid, test,
// localhost), and the names of local networks that no mail server on the internet delivers to (10 Dec 2026: Theorie
// Delft's administrator was r…@beheer.theoriedelft.local and could not sign in): .local (RFC 6762), .home.arpa
// (RFC 8375), .internal, .lan, .localdomain, .intranet, .corp, .private, and a domain without a dot
const NO_MAIL = /@(?:(?:[^@]*\.)?(?:example\.(?:com|net|org)|example|invalid|test|localhost|local|localdomain|home\.arpa|internal|intranet|lan|corp|private)|[^@.]+)$/i;
const GONE = 'This link has expired or was already used. Sign in again to get a new e-mail.';

function describe(ua) {
  ua = String(ua || '');
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const o = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return o ? `${b} on ${o}` : b;
}
const siteLang = () => ((db.getSetting('site', {}) || {}).language === 'nl' ? 'nl' : 'en');
function publicBase(req) {
  const site = db.getSetting('site', {}) || {};
  return (site.public_url || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}
const maskEmail = (e) => { const [n, dom] = String(e || '').split('@'); return dom ? `${n.slice(0, 1)}***@${dom}` : '***'; };

// where the request comes from, without asking anyone: the local network, or the country a trusted proxy in front of
// the site (Cloudflare) put in CF-IPCountry; otherwise unknown (the e-mail shows the IP address in any case)
function place(req, lang = siteLang()) {
  const ip = String(req.ip || '').replace(/^::ffff:/, '');
  if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(ip)) return lang === 'nl' ? 'Lokaal netwerk' : 'Local network';
  const viaProxy = Array.isArray(req.ips) && req.ips.length > 0;   // X-Forwarded-For from a proxy the site trusts
  const cc = viaProxy ? String(req.get('cf-ipcountry') || '').toUpperCase() : '';
  if (/^[A-Z]{2}$/.test(cc) && cc !== 'XX' && cc !== 'T1') { try { return new Intl.DisplayNames([lang], { type: 'region' }).of(cc) || cc; } catch { return cc; } }
  return lang === 'nl' ? 'Onbekend' : 'Unknown';
}
function when(ms, lang = siteLang()) {
  const tz = (db.getSetting('site', {}) || {}).timezone || 'Europe/Amsterdam';
  try { return new Date(ms).toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: tz, timeZoneName: 'short' }); }
  catch { return new Date(ms).toISOString(); }
}

// ---------- is the check on? ----------
// off unless an administrator switched it on (10 Dec 2026: off by default; it was on by default earlier that day)
function settings() { const s = db.getSetting('login_security', {}) || {}; return { device_check: s.device_check === true }; }
function smtpReady() { try { const m = require('../mail').settings(); return m.transport === 'smtp' && Boolean(m.host); } catch { return false; } }
function templateOn() { try { const t = require('../mail').loadTemplate('key', TEMPLATE); return Boolean(t && t.enabled); } catch { return false; } }
const REASONS = {
  '': 'On: signing in with a password from a new device needs the link in the e-mail.',
  env: 'Off: switched off on the server (HEMWEB_DEVICE_CHECK=off in .env).',
  setting: 'Off: switch it on under Settings → Signing in from a new device (off by default).',
  smtp: 'Off automatically: no SMTP server is set up (Mail → SMTP settings), so the e-mail could not be sent and nobody could sign in from a new device.',
  template: 'Off automatically: the e-mail template "Sign-in from a new device" is switched off (Mail → Email templates).',
};
function state() {
  const env = String(process.env.HEMWEB_DEVICE_CHECK || '').toLowerCase() === 'off';
  const s = settings(), smtp = smtpReady(), template = templateOn();
  const reason = env ? 'env' : !s.device_check ? 'setting' : !smtp ? 'smtp' : !template ? 'template' : '';
  return { setting: s.device_check, smtp, template, env, active: !reason, reason, message: REASONS[reason] };
}
const needed = (user) => Boolean(user) && !NO_MAIL.test(String(user.email || '')) && state().active;

// ---------- known devices ----------
function readDevice(req, uid) {
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(String(security.parseCookies(req.headers.cookie)[devCookie(uid)] || ''));
  if (!m) return null;
  const want = Buffer.from(mac(`${uid}.${m[1]}.${m[2]}`)), got = Buffer.from(m[3]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  const row = db.get().prepare('SELECT * FROM user_devices WHERE id = ? AND user_id = ?').get(+m[1], uid);
  return row && row.token_hash === sha(m[2]) ? row : null;
}
// whether this browser is a known device of this user (and notes that it was used)
function known(req, uid) {
  const row = readDevice(req, uid);
  if (row) db.get().prepare("UPDATE user_devices SET last_used = datetime('now'), ip = ? WHERE id = ?").run(String(req.ip || '').slice(0, 64), row.id);
  return Boolean(row);
}
// after a sign-in: this browser becomes a known device of the user → { id, cookie } (the Set-Cookie value), or null
function addDevice(req, uid, email) {
  if (NO_MAIL.test(String(email || ''))) return null;
  try {
    if (known(req, uid)) return null;
    const secret = rnd(), d = db.get();
    const r = d.prepare("INSERT INTO user_devices (user_id, token_hash, label, ip, last_used) VALUES (?,?,?,?,datetime('now'))")
      .run(uid, sha(secret), describe(req.headers['user-agent']).slice(0, 100), String(req.ip || '').slice(0, 64));
    d.prepare('DELETE FROM user_devices WHERE user_id = ? AND id NOT IN (SELECT id FROM user_devices WHERE user_id = ? ORDER BY id DESC LIMIT ?)').run(uid, uid, MAX_DEVICES);
    const id = Number(r.lastInsertRowid);
    return { id, cookie: cookie(devCookie(uid), `${id}.${secret}.${mac(`${uid}.${id}.${secret}`)}`, DEVICE_MAX_AGE) };
  } catch (e) { console.warn('[users] device:', e.message); return null; }
}
const remember = (req, uid, email) => { const x = addDevice(req, uid, email); return x ? x.cookie : null; };

// ---------- the e-mail and the pending sign-in ----------
const info = (req) => ({ ip: req.ip, ua: req.get('user-agent') });
async function ask(req, res, user, method) {
  const d = db.get(), now = Date.now(), ip = String(req.ip || ''), ua = String(req.headers['user-agent'] || ''), lang = siteLang();
  // "this wasn't me" from this network in the last hour
  if (security.throttle(`devdeny:${user.id}:${security.ipPrefix(ip)}`, 1, 3600e3).blocked) {
    security.audit('login_device_blocked', { userId: user.id, email: user.email, ...info(req), detail: 'refused: blocked from the e-mail in the last hour' });
    return res.status(403).json({ error: 'A sign-in from here was blocked from the e-mail. Try again later, or ask an administrator.' });
  }
  const t = security.throttle('devmail:' + user.id, 5);
  if (t.blocked) return res.status(429).json({ error: 'Too many sign-in e-mails were sent. Try again in 15 minutes.' });
  t.hit();
  d.prepare('DELETE FROM login_approvals WHERE expires_ms < ?').run(now - 86400e3);
  // a new attempt from the same browser replaces its earlier one
  const prev = security.parseCookies(req.headers.cookie)[WAIT];
  if (prev) d.prepare("DELETE FROM login_approvals WHERE wait_hash = ? AND status = 'pending'").run(sha(prev));
  const wait = rnd(), token = rnd(), where = place(req, lang), device = describe(ua);
  d.prepare(`INSERT INTO login_approvals (user_id, wait_hash, token_hash, method, ip, ua, ua_hash, place, created_ms, expires_ms)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(user.id, sha(wait), sha(token), String(method || 'password').slice(0, 40), ip.slice(0, 64), ua.slice(0, 300), security.uaHash(ua), where.slice(0, 100), now, now + TTL);
  const base = publicBase(req);
  const sent = await require('../mail').send(TEMPLATE, user.email, {
    user: { name: user.name || user.email, email: user.email },
    device: { name: device, ip, place: where, time: when(now, lang) },
    continue_url: `${base}/admin/#/device?token=${token}`, deny_url: `${base}/admin/#/device?token=${token}&deny=1`, minutes: TTL / 60e3,
  }).catch((e) => ({ status: 'failed', error: e.message }));
  if (sent.status !== 'sent') {
    d.prepare('DELETE FROM login_approvals WHERE token_hash = ?').run(sha(token));
    security.audit('login_device_mail_failed', { userId: user.id, email: user.email, ...info(req), detail: String(sent.error || sent.status) });
    return res.status(503).json({ error: 'You are signing in from a new device, and the e-mail to confirm it could not be sent. Try again in a moment, or ask an administrator to check the mail settings.' });
  }
  security.audit('login_device_check', { userId: user.id, email: user.email, ...info(req), detail: `${device} · ${where}: e-mail sent` });
  res.setHeader('Set-Cookie', cookie(WAIT, wait, TTL / 1000));
  return res.status(202).json({ device_check: true, email: maskEmail(user.email), minutes: TTL / 60e3 });
}

const byToken = (t) => (typeof t === 'string' && /^[A-Za-z0-9_-]{20,100}$/.test(t) ? db.get().prepare('SELECT * FROM login_approvals WHERE token_hash = ?').get(sha(t)) : null);
const byWait = (req) => { const w = security.parseCookies(req.headers.cookie)[WAIT]; return w ? db.get().prepare('SELECT * FROM login_approvals WHERE wait_hash = ?').get(sha(w)) : null; };
// the browser that asked: its waiting cookie and its user-agent
const sameBrowser = (req, row) => { const w = byWait(req); return Boolean(w && w.id === row.id && w.ua_hash === security.uaHash(req.headers['user-agent'])); };

// the confirmed sign-in becomes a session in the browser that asked (once)
function complete(req, res, row) {
  const d = db.get();
  if (d.prepare("UPDATE login_approvals SET status = 'used' WHERE id = ? AND status = 'approved'").run(row.id).changes !== 1) {
    return res.status(410).json({ error: GONE, expired: true });
  }
  const user = d.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(row.user_id);
  if (!user) return res.status(403).json({ error: 'This account is disabled' });
  const { token, csrf } = security.createSession(user.id, req, row.method || 'password');
  d.prepare("UPDATE users SET last_login = datetime('now') WHERE id = ?").run(user.id);
  const cookies = [security.cookieHeader(token, security.TTL / 1000), cookie(WAIT, '', 0)];
  const dev = addDevice(req, user.id, user.email);
  if (dev) d.prepare('UPDATE login_approvals SET device_id = ? WHERE id = ?').run(dev.id, row.id);
  if (dev) { cookies.push(dev.cookie); security.audit('login_device_added', { userId: user.id, email: user.email, ...info(req), detail: describe(req.headers['user-agent']) }); }
  res.setHeader('Set-Cookie', cookies);
  return res.json({ ok: true, signed_in: true, csrf });
}

function routes({ api, rbac, io }) {
  const d = () => db.get();
  const tokThrottle = (req) => security.throttle('devtoken:' + req.ip, 30);

  // the waiting page asks: confirmed yet?
  api.post('/auth/device/wait', (req, res) => {
    const t = security.throttle('devwait:' + req.ip, 600);
    if (t.blocked) return res.status(429).json({ error: 'Too many requests. Try again in a few minutes.' });
    t.hit();
    const row = byWait(req);
    const gone = () => { res.setHeader('Set-Cookie', cookie(WAIT, '', 0)); return res.status(410).json({ error: GONE, expired: true }); };
    if (!row) return gone();
    if (row.ua_hash !== security.uaHash(req.headers['user-agent'])) return res.status(410).json({ error: GONE, expired: true });   // not the browser that asked
    if (row.status === 'denied') { res.setHeader('Set-Cookie', cookie(WAIT, '', 0)); return res.status(403).json({ error: 'This sign-in was blocked from the e-mail.', denied: true }); }
    // confirmed in another tab of this browser: that tab signed in, and this one has the same session
    if (row.status === 'used') {
      if (req.user && req.user.id === row.user_id && req.session && !req.session.apiKey) { res.setHeader('Set-Cookie', cookie(WAIT, '', 0)); return res.json({ ok: true, csrf: req.session.csrf }); }
      return gone();
    }
    if (row.status === 'approved') return complete(req, res, row);
    if (row.expires_ms < Date.now()) return gone();
    return res.json({ waiting: true });
  });

  // the page the e-mail opens: what is asking (nothing happens yet)
  api.post('/auth/device/info', (req, res) => {
    const t = tokThrottle(req);
    if (t.blocked) return res.status(429).json({ error: 'Too many requests. Try again in 15 minutes.' });
    const row = byToken(req.body && req.body.token);
    if (!row) { t.hit(); return res.status(400).json({ error: GONE }); }
    const u = d().prepare('SELECT email FROM users WHERE id = ?').get(row.user_id);
    const status = row.status === 'pending' && row.expires_ms < Date.now() ? 'expired' : row.status;
    res.json({ status, email: maskEmail(u && u.email), device: describe(row.ua), ip: row.ip, place: row.place || '', time: new Date(row.created_ms).toISOString(), minutes: TTL / 60e3, same_browser: sameBrowser(req, row) });
  });

  // "Continue signing in"
  api.post('/auth/device/approve', (req, res) => {
    const t = tokThrottle(req);
    if (t.blocked) return res.status(429).json({ error: 'Too many requests. Try again in 15 minutes.' });
    const row = byToken(req.body && req.body.token);
    if (!row || row.status !== 'pending' || row.expires_ms < Date.now()) { t.hit(); return res.status(400).json({ error: GONE }); }
    if (d().prepare("UPDATE login_approvals SET status = 'approved', decided_ms = ? WHERE id = ? AND status = 'pending'").run(Date.now(), row.id).changes !== 1) return res.status(400).json({ error: GONE });
    const here = sameBrowser(req, row);
    const u = d().prepare('SELECT email FROM users WHERE id = ?').get(row.user_id);
    security.audit('login_device_approved', { userId: row.user_id, email: u && u.email, ...info(req), detail: `${describe(row.ua)} (${row.ip})${here ? ', in the same browser' : ', from another device'}` });
    if (here) return complete(req, res, { ...row, status: 'approved' });
    return res.json({ ok: true, approved: true });
  });

  // "This wasn't me": blocks the attempt (or ends the session it already became) and this network for an hour
  api.post('/auth/device/deny', (req, res) => {
    const t = tokThrottle(req);
    if (t.blocked) return res.status(429).json({ error: 'Too many requests. Try again in 15 minutes.' });
    const row = byToken(req.body && req.body.token);
    if (!row) { t.hit(); return res.status(400).json({ error: GONE }); }
    const u = d().prepare('SELECT id, email, name FROM users WHERE id = ?').get(row.user_id);
    let ended = 0;
    if (row.status !== 'denied') {
      d().prepare("UPDATE login_approvals SET status = 'denied', decided_ms = ? WHERE id = ?").run(Date.now(), row.id);
      if (row.status === 'used') {
        const gone = d().prepare('SELECT rowid rid FROM sessions WHERE user_id = ? AND ua_hash = ? AND created_ms >= ?').all(row.user_id, row.ua_hash, row.created_ms);
        for (const s of gone) d().prepare('DELETE FROM sessions WHERE rowid = ?').run(s.rid);
        ended = gone.length;
        if (gone.length && io) io.in('admins').fetchSockets().then((ss) => ss.filter((s) => gone.some((g) => g.rid === s.data.rid)).forEach((s) => { s.emit('session:ended'); s.disconnect(true); })).catch(() => {});
        if (row.device_id) d().prepare('DELETE FROM user_devices WHERE id = ? AND user_id = ?').run(row.device_id, row.user_id);   // and it is no known device
      }
      security.throttle(`devdeny:${row.user_id}:${security.ipPrefix(row.ip)}`, 1, 3600e3).hit();
      security.audit('login_device_denied', { userId: row.user_id, email: u && u.email, ...info(req), detail: `${describe(row.ua)} (${row.ip})${ended ? `, ${ended} session(s) ended` : ''}` });
      try { require('../notifications').send({ type: 'users', title: 'A sign-in of {} from a new device was blocked from the e-mail', args: [String((u && (u.name || u.email)) || '').slice(0, 100)], link: '#/users/devices', perm: 'users.manage' }); } catch { /* no notifications */ }
    }
    res.setHeader('Set-Cookie', cookie(WAIT, '', 0));
    res.json({ ok: true, ended });
  });

  // ---------- admin: the known devices per user, and forget one ----------
  api.get('/users/devices', rbac.requirePerm('users.manage'), (_req, res) => {
    const rows = d().prepare(`SELECT v.id, v.user_id, u.email, u.name, v.label, v.ip, v.created_at, v.last_used
      FROM user_devices v JOIN users u ON u.id = v.user_id ORDER BY u.email, v.last_used DESC`).all();
    res.json({ devices: rows, check: state() });
  });
  api.delete('/users/devices/:id', rbac.requirePerm('users.manage'), (req, res) => {
    const row = d().prepare('SELECT v.*, u.email FROM user_devices v JOIN users u ON u.id = v.user_id WHERE v.id = ?').get(+req.params.id);
    if (!row) return res.status(404).json({ error: 'Device not found' });
    d().prepare('DELETE FROM user_devices WHERE id = ?').run(row.id);
    security.audit('device_forgotten', { userId: row.user_id, email: row.email, ...info(req), detail: `${row.label} (by ${req.user.email})` });
    res.json({ ok: true });
  });
}

// ---------- Settings → Signing in from a new device ----------
const esc = security.esc;
const panel = {
  id: 'new-device', title: 'Signing in from a new device', icon: 'shield', place: 'settings', perm: 'users.manage',
  description: 'Someone who signs in to the CMS with a password from a browser that was not used for that account before gets an e-mail with a "Continue signing in" button, and the sign-in only completes through it (on that device or on another one, such as a phone). Browsers that were confirmed sign in as before; they are listed under Users → Devices.',
  fields: () => {
    const s = state();
    return [
      { name: 'device_check', type: 'checkbox', label: 'Ask for confirmation by e-mail when someone signs in from a new device' },
      { name: 'status', type: 'html', html: `<p class="small" style="margin:.4rem 0 0">${esc(s.message)} <a href="#/users/devices">${esc('Known devices')}</a></p><p class="small muted" style="margin:.3rem 0 0">${esc('Addresses that cannot receive mail (such as @example.com) are never asked. When the mail server is down and nobody can get in: HEMWEB_DEVICE_CHECK=off in .env switches the check off.')}</p>` },
    ];
  },
  get: () => ({ device_check: settings().device_check }),
  save(v, req) {
    const on = v.device_check === true || v.device_check === 'true' || v.device_check === 1 || v.device_check === 'on';
    db.setSetting('login_security', { ...(db.getSetting('login_security', {}) || {}), device_check: on });
    security.audit('device_check_settings', { userId: req && req.user && req.user.id, email: req && req.user && req.user.email, ip: req && req.ip, detail: on ? 'on' : 'off' });
    return panel.get();
  },
};

const migration = {
  id: 'users_003_devices', version: '1.16.0', order: 30, description: 'Signing in from a new device: known devices and sign-ins waiting for the e-mail',
  up(d) {
    d.exec(`CREATE TABLE user_devices (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '', ip TEXT DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')), last_used TEXT);
      CREATE INDEX user_devices_user ON user_devices(user_id);
      CREATE TABLE login_approvals (
        id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        wait_hash TEXT NOT NULL UNIQUE, token_hash TEXT NOT NULL UNIQUE, method TEXT NOT NULL DEFAULT 'password',
        ip TEXT DEFAULT '', ua TEXT DEFAULT '', ua_hash TEXT DEFAULT '', place TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'pending',
        device_id INTEGER, created_ms INTEGER NOT NULL, expires_ms INTEGER NOT NULL, decided_ms INTEGER);`);
  },
};

// 10 Dec 2026: the check is off by default; it came out on by default earlier that day, so no site chose it yet: switched
// off once everywhere (an administrator switches it on again under Settings → Signing in from a new device)
const migrationOff = {
  id: 'users_004_device_check_off', version: '1.16.0', order: 31, description: 'Signing in from a new device: off by default (switch it on under Settings)',
  up(d) {
    const row = d.prepare("SELECT value FROM settings WHERE key = 'login_security'").get();
    if (!row) return;
    let v = {}; try { v = JSON.parse(row.value) || {}; } catch { v = {}; }
    delete v.device_check;
    d.prepare("UPDATE settings SET value = ? WHERE key = 'login_security'").run(JSON.stringify(v));
  },
};

module.exports = { TEMPLATE, TTL, state, settings, needed, known, remember, ask, routes, panel, migration, migrationOff, describe, place, NO_MAIL };
