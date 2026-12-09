'use strict';
/*
 * API keys: another program uses the admin API with `Authorization: Bearer hwx_…` instead of a signed-in browser.
 *
 * - A key belongs to a user and acts as that user, with the permissions of the user's role at the moment of the request
 *   (a user who is switched off or loses a permission takes their keys with them).
 * - Access 'read' allows GET only; 'write' allows everything the user may do.
 * - Only a SHA-256 hash of the key is stored; the key itself is shown once, when it is made.
 * - Keys work on /admin/api only, never on the admin pages, and not on signing in, passwords, sessions, app passwords or
 *   the keys themselves (BLOCKED); setting a user's password is refused too (modules/users).
 * - No CSRF token: a key is sent on purpose by a program, never by a browser on its own (no cookies).
 * - At most 600 requests a minute per key (HEMWEB_API_RATE), and 20 wrong keys in 15 minutes per IP address.
 */
const crypto = require('crypto');
const db = require('./db');
const security = require('./security');

const PREFIX = 'hwx_';
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
// paths a key may not use (relative to /admin/api)
const BLOCKED = [/^\/auth(\/|$)/, /^\/developer\/keys(\/|$)/, /^\/me(\/|$)/, /^\/calendar\/app-passwords(\/|$)/];

function make() {
  const secret = crypto.randomBytes(30).toString('base64url');   // 240 bits
  const key = PREFIX + secret;
  return { key, hash: sha(key), prefix: key.slice(0, PREFIX.length + 6) };
}

const rates = new Map();   // key id → [timestamps]
function rateOk(id) {
  const max = Math.max(10, +process.env.HEMWEB_API_RATE || 600), now = Date.now();
  const list = (rates.get(id) || []).filter((t) => now - t < 60000);
  if (list.length >= max) { rates.set(id, list); return Math.ceil((60000 - (now - list[0])) / 1000); }
  list.push(now); rates.set(id, list);
  return 0;
}

/**
 * The session of a request with an API key, or an error to answer with.
 * @returns {{ session } | { status, error, retry? }}
 */
function fromRequest(req) {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(String(req.headers.authorization || ''));
  const ip = req.ip;
  const gate = security.throttle('apikey:' + ip, 20);
  if (gate.blocked) return { status: 429, error: 'Too many wrong API keys from this address. Try again later.', retry: 900 };
  const fail = (why) => { gate.hit(); security.audit('api_key_rejected', { ip, ua: req.get && req.get('user-agent'), detail: `${why}: ${req.method} ${req.originalUrl}` }); return { status: 401, error: 'Invalid API key' }; };
  if (!m || !m[1].startsWith(PREFIX)) return fail('not a HemWeb API key');
  const sub = req.originalUrl.replace(/^\/admin\/api/, '').split('?')[0];
  if (BLOCKED.some((r) => r.test(sub))) return { status: 403, error: 'API keys cannot be used for signing in, passwords or API keys. Use the admin in a browser.' };
  const row = db.get().prepare(`SELECT k.*, u.email, u.name, u.role_id, u.active, u.ui_lang, r.name AS role_name, r.permissions
    FROM api_keys k JOIN users u ON u.id = k.user_id JOIN roles r ON r.id = u.role_id WHERE k.hash = ?`).get(sha(m[1]));
  if (!row) return fail('unknown key');
  if (row.revoked_at) return fail(`revoked key ${row.prefix}`);
  if (row.expires_at && row.expires_at < Date.now()) return fail(`expired key ${row.prefix}`);
  if (!row.active) return fail(`key ${row.prefix} of a switched-off user`);
  const wait = rateOk(row.id);
  if (wait) return { status: 429, error: 'Too many requests with this API key. Wait a moment.', retry: wait };
  const now = Date.now();
  if (!row.last_used_at || now - row.last_used_at > 60000 || row.last_ip !== ip) db.get().prepare('UPDATE api_keys SET last_used_at = ?, last_ip = ?, uses = uses + 1 WHERE id = ?').run(now, String(ip || '').slice(0, 64), row.id);
  else db.get().prepare('UPDATE api_keys SET uses = uses + 1 WHERE id = ?').run(row.id);
  let permissions = []; try { permissions = JSON.parse(row.permissions); } catch {}
  return { session: { apiKey: { id: row.id, access: row.access, prefix: row.prefix }, csrf: null,
    user: { id: row.user_id, email: row.email, name: row.name, roleId: row.role_id, role: row.role_name, permissions, ui_lang: row.ui_lang || '' } } };
}

// ---------- managing keys ----------
const shape = (r) => r && ({ id: r.id, name: r.name, prefix: r.prefix, access: r.access, created_at: r.created_at, expires_at: r.expires_at || null,
  last_used_at: r.last_used_at || null, last_ip: r.last_ip || '', uses: r.uses || 0, revoked_at: r.revoked_at || null,
  user: r.user_email ? { id: r.user_id, email: r.user_email, name: r.user_name || '' } : undefined,
  expired: !!(r.expires_at && r.expires_at < Date.now()) });

function list({ userId = null } = {}) {
  const rows = db.get().prepare(`SELECT k.*, u.email AS user_email, u.name AS user_name FROM api_keys k JOIN users u ON u.id = k.user_id
    ${userId ? 'WHERE k.user_id = ?' : ''} ORDER BY k.revoked_at IS NOT NULL, k.created_at DESC`).all(...(userId ? [userId] : []));
  return rows.map(shape);
}
function create(userId, { name, access = 'read', expiresDays = null } = {}) {
  name = String(name || '').trim().slice(0, 80);
  if (!name) throw Object.assign(new Error('Give the key a name, so you know later what uses it'), { status: 400 });
  if (!['read', 'write'].includes(access)) throw Object.assign(new Error('Access is read or write'), { status: 400 });
  const days = expiresDays === null || expiresDays === '' || expiresDays === undefined ? null : Math.round(+expiresDays);
  if (days !== null && !(days >= 1 && days <= 3650)) throw Object.assign(new Error('A key expires after 1 to 3650 days, or never'), { status: 400 });
  const active = db.get().prepare('SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ? AND revoked_at IS NULL').get(userId).n;
  if (active >= 25) throw Object.assign(new Error('At most 25 keys per user: revoke one you no longer use'), { status: 400 });
  const k = make(), now = Date.now();
  const r = db.get().prepare('INSERT INTO api_keys (user_id, name, prefix, hash, access, created_at, expires_at, uses) VALUES (?,?,?,?,?,?,?,0)')
    .run(userId, name, k.prefix, k.hash, access, now, days ? now + days * 86400000 : null);
  return { key: k.key, item: shape(db.get().prepare('SELECT k.*, u.email AS user_email, u.name AS user_name FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.id = ?').get(r.lastInsertRowid)) };
}
function get(id) { return db.get().prepare('SELECT * FROM api_keys WHERE id = ?').get(id); }
function revoke(id) { db.get().prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(Date.now(), id); }

module.exports = { PREFIX, fromRequest, list, create, get, revoke, BLOCKED, _sha: sha };
