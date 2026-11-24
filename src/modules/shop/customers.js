'use strict';
// Customer accounts of the webshop (separate from CMS users): sign up with an email address and a password, or with
// Google, Microsoft or Apple (the CMS's login providers and their redirect addresses), saved addresses, order history,
// a forgotten-password link, deleting the account. Guest checkout stays possible (Shop settings → Customer accounts).
// Sessions: a random token in an HttpOnly cookie (SameSite=Lax, 30 days), stored as its SHA-256.
// Passwords: PBKDF2 (site salt) → HMAC pepper → scrypt, the same chain as CMS passwords.
const crypto = require('crypto');
const db = require('../../core/db');
const config = require('../../core/config');
const security = require('../../core/security');

const err = (status, message) => Object.assign(new Error(message), { status });
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const COOKIE = security.SECURE ? '__Host-hw_shop' : 'hw_shop';
const DAYS = 30;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const d = () => db.get();

const row = (c) => c && ({ id: c.id, email: c.email, name: c.name, phone: c.phone || '', verified: !!c.verified, marketing: !!c.marketing,
  addresses: db.json.parse(c.addresses, []), has_password: String(c.pass_hash || '').startsWith('scrypt$'), created_at: c.created_at, last_login_at: c.last_login_at });

// ---------- sessions ----------
function cookie(token, maxAge) { return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${security.SECURE ? '; Secure' : ''}`; }
function signIn(req, res, customerId, how) {
  const token = crypto.randomBytes(32).toString('base64url');
  const old = security.parseCookies(req.headers.cookie)[COOKIE];
  if (old) d().prepare('DELETE FROM customer_sessions WHERE id = ?').run(sha(old)); // no session fixation
  d().prepare('INSERT INTO customer_sessions (id, customer_id, expires_at, ip, ua) VALUES (?,?,?,?,?)').run(sha(token), customerId, Date.now() + DAYS * 864e5, String(req.ip || '').slice(0, 60), String(req.get('user-agent') || '').slice(0, 200));
  d().prepare("UPDATE customers SET last_login_at = datetime('now') WHERE id = ?").run(customerId);
  res.append('Set-Cookie', cookie(token, DAYS * 86400));
  security.audit('shop_customer_login', { ip: req.ip, ua: req.get('user-agent'), email: (d().prepare('SELECT email FROM customers WHERE id = ?').get(customerId) || {}).email, detail: how });
}
function signOut(req, res) {
  const t = security.parseCookies(req.headers.cookie)[COOKIE];
  if (t) d().prepare('DELETE FROM customer_sessions WHERE id = ?').run(sha(t));
  res.append('Set-Cookie', cookie('', 0));
}
// the signed-in customer of a request (or null); sliding: a session used in its last week is extended
function current(req) {
  if (req._customer !== undefined) return req._customer;
  const t = security.parseCookies(req.headers.cookie)[COOKIE];
  let c = null;
  if (t && /^[\w-]{30,60}$/.test(t)) {
    const s = d().prepare('SELECT * FROM customer_sessions WHERE id = ?').get(sha(t));
    if (s && s.expires_at > Date.now()) {
      c = d().prepare('SELECT * FROM customers WHERE id = ? AND disabled = 0').get(s.customer_id) || null;
      if (c && s.expires_at - Date.now() < 7 * 864e5) d().prepare('UPDATE customer_sessions SET expires_at = ? WHERE id = ?').run(Date.now() + DAYS * 864e5, s.id);
    }
  }
  req._customer = c;
  return c;
}
setInterval(() => { try { d().prepare('DELETE FROM customer_sessions WHERE expires_at < ?').run(Date.now()); d().prepare('DELETE FROM customer_tokens WHERE expires_at < ?').run(Date.now()); } catch { /* not migrated yet */ } }, 3600e3).unref();

// ---------- passwords ----------
const pwCheck = (pw) => { const s = String(pw || ''); if (s.length < 8) throw err(400, 'Choose a password of at least 8 characters'); if (s.length > 200) throw err(400, 'That password is too long'); return s; };
const hash = async (pw) => security.hashPassword(security.clientHash(pwCheck(pw)));
const verify = (pw, c) => security.verifyPassword(security.clientHash(String(pw || '')), c);

// one-time links (reset, confirm the address): only the hash is stored
function token(customerId, kind, hours) {
  const t = crypto.randomBytes(24).toString('base64url');
  d().prepare('DELETE FROM customer_tokens WHERE customer_id = ? AND kind = ?').run(customerId, kind);
  d().prepare('INSERT INTO customer_tokens (id, customer_id, kind, expires_at) VALUES (?,?,?,?)').run(sha(t), customerId, kind, Date.now() + hours * 3600e3);
  return t;
}
function useToken(t, kind) {
  const r = /^[\w-]{20,60}$/.test(String(t || '')) && d().prepare('SELECT * FROM customer_tokens WHERE id = ? AND kind = ?').get(sha(t), kind);
  if (!r || r.expires_at < Date.now()) return null;
  d().prepare('DELETE FROM customer_tokens WHERE id = ?').run(r.id);
  return d().prepare('SELECT * FROM customers WHERE id = ? AND disabled = 0').get(r.customer_id) || null;
}

// guest orders placed with this (confirmed) address belong to the account
function linkGuestOrders(c) {
  if (!c || !c.verified) return 0;
  return d().prepare("UPDATE orders SET customer_id = ? WHERE customer_id IS NULL AND lower(json_extract(customer, '$.email')) = lower(?)").run(c.id, c.email).changes;
}

// ---------- addresses ----------
const ADDR = ['name', 'street', 'address2', 'district', 'postal_code', 'city', 'region', 'country'];
function cleanAddress(a) {
  const o = {};
  for (const k of ADDR) o[k] = String((a && a[k]) || '').trim().slice(0, 150);
  o.country = (o.country || 'NL').toUpperCase().slice(0, 2);
  for (const k of ['address2', 'district', 'region']) if (!o[k]) delete o[k];
  // some countries have no postal codes (Hong Kong, the Emirates …)
  return o.street && o.city ? o : null;
}
// adds (or moves to the front) an address; at most 10
function rememberAddress(customerId, a) {
  const c = d().prepare('SELECT addresses FROM customers WHERE id = ?').get(customerId);
  const addr = cleanAddress(a); if (!c || !addr) return;
  const key = (x) => [x.street, x.postal_code, x.city, x.country].join('|').toLowerCase();
  const list = [addr, ...db.json.parse(c.addresses, []).filter((x) => key(x) !== key(addr))].slice(0, 10);
  d().prepare('UPDATE customers SET addresses = ? WHERE id = ?').run(JSON.stringify(list), customerId);
}

// "send me news" on the account: the newsletter (with its confirmation mail), when that module is there
function newsletter(email, name, on) { try { require('../newsletter').fromShop({ email, name, on }); } catch { /* no newsletter module */ } }

async function create({ email, name, password, phone, verified, marketing }) {
  email = String(email || '').trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 200) throw err(400, 'Enter a valid email address');
  if (d().prepare('SELECT 1 FROM customers WHERE email = ?').get(email)) throw err(409, 'There is already an account with this email address. Sign in, or ask for a new password.');
  const p = password ? await hash(password) : { pass_hash: '', pass_salt: '' };
  const r = d().prepare('INSERT INTO customers (email, name, phone, pass_hash, pass_salt, verified, marketing) VALUES (?,?,?,?,?,?,?)')
    .run(email, String(name || '').trim().slice(0, 150), String(phone || '').trim().slice(0, 40), p.pass_hash, p.pass_salt, verified ? 1 : 0, marketing ? 1 : 0);
  const c = d().prepare('SELECT * FROM customers WHERE id = ?').get(r.lastInsertRowid);
  linkGuestOrders(c);
  if (marketing) newsletter(c.email, c.name, true);
  return c;
}

// ---------- signing in with a name ----------
// A site module can let customers sign in with a name as well as their email address (a community name, a member
// number): addLoginName(fn) with fn(name) → { email } for the account to sign in to, { error, status } to refuse with
// a message of its own, or null when the name is unknown. With one registered, the sign-in form asks for an email
// address or a name.
const loginNames = [];
function addLoginName(fn) { if (typeof fn === 'function') loginNames.push(fn); }
const loginNamesOn = () => loginNames.length > 0;
async function byLogin(input) {
  const v = String(input || '').trim();
  if (!v || v.includes('@')) return { email: v.toLowerCase() };
  for (const fn of loginNames) {
    let r = null;
    try { r = await fn(v); } catch (e) { console.warn('[shop] sign-in name:', e.message); }
    if (r && (r.email || r.error)) return r.email ? { email: String(r.email).toLowerCase() } : r;
  }
  return null;
}

// ---------- social sign-in (through the auth module) ----------
function social({ provider, claims, email, verified, name }, currentId = null) {
  email = String(email || '').trim().toLowerCase();
  const found = d().prepare('SELECT * FROM customer_identities WHERE provider = ? AND subject = ?').get(provider, String(claims.sub));
  if (found && currentId && found.customer_id !== currentId) throw err(409, 'This account is already connected to another customer account');
  // signed in already: connect it to this account
  if (!found && currentId) {
    d().prepare('INSERT INTO customer_identities (customer_id, provider, subject, email) VALUES (?,?,?,?)').run(currentId, provider, String(claims.sub), email);
    return d().prepare('SELECT * FROM customers WHERE id = ?').get(currentId);
  }
  if (found) {
    const c = d().prepare('SELECT * FROM customers WHERE id = ?').get(found.customer_id);
    if (!c || c.disabled) throw err(403, 'This account is disabled. Please contact us.');
    return c;
  }
  if (!email) throw err(400, 'The provider did not share an email address');
  let c = d().prepare('SELECT * FROM customers WHERE email = ?').get(email);
  // an existing account is only joined when the provider vouches for the address (else anyone could take it over)
  if (c && !verified) throw err(409, `There is already an account for ${email}. Sign in with your password first.`);
  if (c && c.disabled) throw err(403, 'This account is disabled. Please contact us.');
  if (!c) {
    const r = d().prepare("INSERT INTO customers (email, name, verified, pass_hash, pass_salt) VALUES (?,?,?,'','')").run(email, String(name || '').slice(0, 150), verified ? 1 : 0);
    c = d().prepare('SELECT * FROM customers WHERE id = ?').get(r.lastInsertRowid);
  } else if (!c.verified) d().prepare('UPDATE customers SET verified = 1 WHERE id = ?').run(c.id);
  if (!c.name && name) d().prepare('UPDATE customers SET name = ? WHERE id = ?').run(String(name).slice(0, 150), c.id);
  d().prepare('INSERT INTO customer_identities (customer_id, provider, subject, email) VALUES (?,?,?,?)').run(c.id, provider, String(claims.sub), email);
  c = d().prepare('SELECT * FROM customers WHERE id = ?').get(c.id);
  linkGuestOrders(c);
  return c;
}

function baseUrl(req) {
  const site = db.getSetting('site', {}) || {};
  return (site.public_url || config.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}
// a page that moves on with a same-site request, so the SameSite cookie is sent (after a cross-site provider post)
function hop(res, to, message) {
  res.type('html').send(`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=${security.esc(to)}"><title>…</title><p style="font:16px system-ui">${security.esc(message || '')} <a href="${security.esc(to)}">Continue</a></p>`);
}

module.exports = { newsletter, COOKIE, current, signIn, signOut, create, social, hash, verify, token, useToken, linkGuestOrders, rememberAddress, cleanAddress, row, baseUrl, hop, EMAIL, addLoginName, loginNamesOn, byLogin };
