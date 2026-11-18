'use strict';
/*
 * Password scheme
 * ---------------
 * 1. Client side (browser, public/admin/hash.js):
 *      clientHash = PBKDF2-SHA256(password, "hemweb-cms|" + siteSalt, 50 000 iterations) -> 64 hex chars
 *    The plaintext password never leaves the browser. The server rejects anything
 *    that is not a 64-char hex digest.
 * 2. Server side:
 *      peppered = HMAC-SHA256(PEPPER, clientHash)        (pepper: secret in .env, not in the DB)
 *      stored   = scrypt(peppered, per-user random salt, N=32768, r=8, p=1)
 *    Verification is constant time.
 */
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');

const CLIENT_ITERATIONS = 50000;
const SCRYPT = { N: 32768, r: 8, p: 1, len: 64 };

// The site's own salt for the browser-side hash: random on the first start, or the one HemWeb made for this site
// (PASSWORD_SALT in .env, shared by its live, test and develop copies like PASSWORD_PEPPER). Only used when the site has
// none yet: changing it later would lock everyone out.
function siteSalt() {
  let s = db.getSetting('client_salt');
  if (!s) {
    const given = String(process.env.PASSWORD_SALT || '').trim().toLowerCase();
    s = /^[0-9a-f]{32,128}$/.test(given) ? given : crypto.randomBytes(16).toString('hex');
    db.setSetting('client_salt', s);
  }
  return s;
}
function clientParams() { return { algo: 'PBKDF2-SHA256', iterations: CLIENT_ITERATIONS, salt: 'hemweb-cms|' + siteSalt() }; }

// Same computation as the browser; used only for seeding the first admin from .env and CLI tools.
function clientHash(password) {
  return crypto.pbkdf2Sync(String(password), clientParams().salt, CLIENT_ITERATIONS, 32, 'sha256').toString('hex');
}
const isClientHash = (h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h);

function scrypt(input, salt) {
  return new Promise((res, rej) => crypto.scrypt(input, salt, SCRYPT.len,
    { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 128 * SCRYPT.N * SCRYPT.r * 2 },
    (e, k) => e ? rej(e) : res(k)));
}
const pepper = (h) => crypto.createHmac('sha256', config.PEPPER).update(h).digest();

async function hashPassword(cHash) {
  if (!isClientHash(cHash)) throw Object.assign(new Error('Password must be hashed client side'), { status: 400 });
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pepper(cHash), salt);
  return { pass_hash: `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${key.toString('base64')}`, pass_salt: salt.toString('hex') };
}
async function verifyPassword(cHash, user) {
  // SSO-only accounts have no usable password hash
  if (!isClientHash(cHash) || !user || !String(user.pass_hash).startsWith('scrypt$')) {
    await scrypt(pepper('0'.repeat(64)), crypto.randomBytes(16)); // equalise timing
    return false;
  }
  const [, N, r, p, b64] = String(user.pass_hash).split('$');
  const expected = Buffer.from(b64 || '', 'base64');
  const key = await new Promise((res, rej) => crypto.scrypt(pepper(cHash), Buffer.from(user.pass_salt, 'hex'), expected.length || 64,
    { N: +N, r: +r, p: +p, maxmem: 128 * +N * +r * 2 }, (e, k) => e ? rej(e) : res(k)));
  return expected.length === key.length && crypto.timingSafeEqual(expected, key);
}

// ---- secrets at rest (Mollie API keys) : AES-256-GCM ----
const encKey = crypto.hkdfSync('sha256', config.APP_SECRET, 'hemweb', 'secrets-v1', 32);
function encrypt(text) {
  if (!text) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(encKey), iv);
  const out = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), out]).toString('base64');
}
function decrypt(blob) {
  if (!blob || !String(blob).startsWith('v1:')) return '';
  try {
    const raw = Buffer.from(blob.slice(3), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(encKey), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch { return ''; }
}
const mask = (s) => s ? s.slice(0, 5) + '•'.repeat(Math.max(4, s.length - 9)) + s.slice(-4) : '';

// ---- sessions (anti hijacking) ----
// * 256-bit random token in an HttpOnly, SameSite=Strict cookie (__Host- prefixed over HTTPS); only its SHA-256 is stored.
// * New session on every sign-in (no fixation); token rotated every 15 minutes with a short grace period for parallel requests.
// * Bound to the browser (user-agent hash) and optionally to the IP subnet (SESSION_IP_BINDING=subnet|strict|off).
// * Idle timeout (SESSION_IDLE_MINUTES, default 120) and absolute lifetime (SESSION_MAX_HOURS, default 24).
// * A request that fails the binding destroys the session and is written to the security log.
const SECURE = config.PRODUCTION || config.SITE_URL.startsWith('https') || process.env.COOKIE_SECURE === '1';
const COOKIE = SECURE ? '__Host-hw_sid' : 'hw_sid';
const IDLE = 60000 * Math.max(5, +process.env.SESSION_IDLE_MINUTES || 120);
const TTL = 3600000 * Math.max(1, +process.env.SESSION_MAX_HOURS || 24);
const ROTATE = 15 * 60000, GRACE = 30000;
const IP_BINDING = ['strict', 'subnet', 'off'].includes(process.env.SESSION_IP_BINDING) ? process.env.SESSION_IP_BINDING : 'subnet';
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const uaHash = (ua) => sha('ua|' + String(ua || '').slice(0, 400)).slice(0, 32);
function ipPrefix(ip) {
  ip = String(ip || '').replace(/^::ffff:/, '');
  if (IP_BINDING === 'strict') return ip;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return ip.split('.').slice(0, 3).join('.') + '.0/24';
  if (ip.includes(':')) return ip.split(':').slice(0, 3).join(':') + '::/48';
  return ip;
}

function audit(event, { userId = null, email = '', ip = '', ua = '', detail = '' } = {}) {
  try {
    const d = db.get();
    d.prepare('INSERT INTO security_log (user_id, email, event, ip, ua, detail) VALUES (?,?,?,?,?,?)').run(userId, String(email).slice(0, 200), event, String(ip).slice(0, 64), String(ua).slice(0, 200), String(detail).slice(0, 500));
    d.prepare('DELETE FROM security_log WHERE id < (SELECT IFNULL(MAX(id),0) - 20000 FROM security_log)').run();
  } catch {}
}

function createSession(userId, req, method = 'password') {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const ua = String(req.headers['user-agent'] || '');
  // Session fixation: drop whatever session the browser presented before signing in
  const old = parseCookies(req.headers.cookie)[COOKIE];
  if (old) db.get().prepare('DELETE FROM sessions WHERE id = ?').run(sha(old));
  db.get().prepare(`INSERT INTO sessions (id, user_id, csrf, ip, ua, expires_at, ua_hash, ip_prefix, created_ms, last_seen, rotated_ms, method)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(sha(token), userId, csrf, req.ip, ua.slice(0, 200), now + TTL, uaHash(ua), ipPrefix(req.ip), now, now, now, method);
  const u = db.get().prepare('SELECT email FROM users WHERE id = ?').get(userId);
  audit('login', { userId, email: u?.email, ip: req.ip, ua, detail: method });
  return { token, csrf };
}
function cookieHeader(token, maxAge = TTL / 1000) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAge)}${SECURE ? '; Secure' : ''}`;
}
function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch {} }
  }
  return out;
}

const SESSION_SQL = `SELECT s.rowid AS rid, s.*, u.email, u.name, u.role_id, u.active, u.ui_lang, r.permissions, r.name AS role_name
  FROM sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id`;

/** Validates a session row against the client. Returns the row or null (and destroys it when hijacking is suspected). */
function check(s, { ip, ua }, via) {
  const now = Date.now();
  const d = db.get();
  if (!s) return null;
  const kill = (why) => { d.prepare('DELETE FROM sessions WHERE rowid = ?').run(s.rid); audit(why, { userId: s.user_id, email: s.email, ip, ua, detail: via }); return null; };
  if (!s.active) return kill('session_user_disabled');
  if (s.expires_at < now) return kill('session_expired');
  if (s.last_seen + IDLE < now) return kill('session_idle_timeout');
  if (s.ua_hash && s.ua_hash !== uaHash(ua)) return kill('session_rejected_browser_mismatch');
  if (IP_BINDING !== 'off' && s.ip_prefix && s.ip_prefix !== ipPrefix(ip)) return kill('session_rejected_ip_mismatch');
  if (now - s.last_seen > 30000) d.prepare('UPDATE sessions SET last_seen = ? WHERE rowid = ?').run(now, s.rid);
  return s;
}
function shape(s) {
  let perms; try { perms = JSON.parse(s.permissions); } catch { perms = []; }
  return { rid: s.rid, sid: s.id, csrf: s.csrf, method: s.method, user: { id: s.user_id, email: s.email, name: s.name, roleId: s.role_id, role: s.role_name, permissions: perms, ui_lang: s.ui_lang || '' } };
}

/**
 * Reads and validates the session of a request. With `res`, rotates the token when due.
 * @param req express request or { headers, ip }
 */
function sessionFromRequest(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  const h = sha(token), now = Date.now();
  const ua = String(req.headers['user-agent'] || '');
  let s = db.get().prepare(`${SESSION_SQL} WHERE s.id = ?`).get(h);
  if (!s) s = db.get().prepare(`${SESSION_SQL} WHERE s.prev_id = ? AND s.prev_until > ?`).get(h, now); // just rotated
  s = check(s, { ip: req.ip || req.address, ua }, 'http');
  if (!s) return null;
  if (res && s.id === h && now - s.rotated_ms > ROTATE) {
    const fresh = crypto.randomBytes(32).toString('base64url');
    db.get().prepare('UPDATE sessions SET id = ?, prev_id = ?, prev_until = ?, rotated_ms = ? WHERE rowid = ?').run(sha(fresh), h, now + GRACE, now, s.rid);
    res.append('Set-Cookie', cookieHeader(fresh, (s.expires_at - now) / 1000));
    s.id = sha(fresh);
  }
  return shape(s);
}
// Backwards compatible helper (cookie header only, no IP/UA context available → used only by tests/tools)
function sessionFromCookie(cookieHeaderValue, info = {}) { return sessionFromRequest({ headers: { cookie: cookieHeaderValue, 'user-agent': info.ua || '' }, ip: info.ip }); }
/** For websockets: look a session up by its stable row id and re-validate it */
function sessionByRowId(rid, info) { const s = check(db.get().prepare(`${SESSION_SQL} WHERE s.rowid = ?`).get(rid), info, 'socket'); return s ? shape(s) : null; }

function destroySession(sid) { db.get().prepare('DELETE FROM sessions WHERE id = ?').run(sid); }
function purgeSessions() { const now = Date.now(); db.get().prepare('DELETE FROM sessions WHERE expires_at < ? OR last_seen < ?').run(now, now - IDLE); }

// ---- login throttling ----
const attempts = new Map();
function throttle(key, max = 8, windowMs = 15 * 60 * 1000) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter(t => now - t < windowMs);
  attempts.set(key, list);
  return { blocked: list.length >= max, hit() { list.push(now); }, reset() { attempts.delete(key); } };
}

// ---- HTML escaping for the renderer ----
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Allow-list sanitizer for rich text produced by the editor.
const ALLOWED = { p: [], br: [], strong: [], b: [], em: [], i: [], u: [], s: [], h2: [], h3: [], h4: [], ul: [], ol: [], li: [], blockquote: [], a: ['href', 'target'], span: [], code: [],
  // tables (a privacy statement, opening hours, a price list); without attributes
  table: [], thead: [], tbody: [], tr: [], th: [], td: [] };
function sanitizeHtml(html) {
  return String(html || '')
    .replace(/<(script|style|iframe|object|embed|template)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?([a-z0-9]+)([^>]*)>/gi, (m, tag, attrs) => {
      tag = tag.toLowerCase();
      if (!ALLOWED[tag]) return '';
      if (m.startsWith('</')) return `</${tag}>`;
      const keep = [];
      attrs.replace(/([a-z-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi, (_, n, __, a, b, c) => {
        n = n.toLowerCase(); let v = a ?? b ?? c ?? '';
        if (!ALLOWED[tag].includes(n)) return;
        if (n === 'href' && !/^(https?:|mailto:|tel:|\/|#)/i.test(v.trim())) return;
        if (n === 'target' && v !== '_blank') return;
        keep.push(`${n}="${esc(v)}"`);
      });
      if (tag === 'a' && keep.some(k => k.startsWith('target'))) keep.push('rel="noopener"');
      return `<${tag}${keep.length ? ' ' + keep.join(' ') : ''}>`;
    });
}
const safeUrl = (u) => {
  const s = String(u || '').trim();
  return /^(https?:\/\/|\/|#|mailto:|tel:)/i.test(s) ? s : (s ? '/' + s.replace(/^\/*/, '') : '');
};

// ---- request origin check (defence in depth next to the CSRF token) ----
// A state-changing browser request must come from this site: Origin (or Referer) must match the host.
function sameOrigin(req, extraAllowed = []) {
  const src = req.headers.origin || (req.headers.referer ? (() => { try { return new URL(req.headers.referer).origin; } catch { return 'invalid'; } })() : null);
  if (!src) return true; // non-browser clients (webhooks, curl) send neither
  if (src === 'null') return false;
  try {
    const u = new URL(src);
    const host = req.headers['x-forwarded-host'] && req.app?.get('trust proxy') ? req.headers['x-forwarded-host'] : req.headers.host;
    return u.host === host || extraAllowed.includes(u.origin);
  } catch { return false; }
}

module.exports = {
  clientParams, clientHash, isClientHash, hashPassword, verifyPassword,
  encrypt, decrypt, mask, createSession, cookieHeader, parseCookies, sessionFromCookie, sessionFromRequest, sessionByRowId,
  destroySession, purgeSessions, throttle, esc, sanitizeHtml, safeUrl, sameOrigin, audit, uaHash, ipPrefix,
  COOKIE, TTL, IDLE, SECURE,
};
