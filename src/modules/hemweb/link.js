'use strict';
/*
 * The link with HemWeb: status reports, maintenance by HemWeb, "Publish to live" and the AI chat through HemWeb.
 *
 * Set in the admin (HemWeb → Koppeling) by pasting the link code HemWeb shows for the site (Beheer → Sites → a site →
 * Koppeling). The code holds HemWeb's address, this site's key and which copy this is (live, test or develop); it is
 * kept in the database with the key encrypted (core/security.js), so nothing goes into .env. A server HemWeb installed
 * itself still has HEMWEB_URL and HEMWEB_SITE_TOKEN in .env from its installer; a link set in the admin wins.
 *
 *   code   hwc1.<base64url of { u: HemWeb's address, t: the site key, e: 'live' | 'test' | 'develop' }>
 */
const db = require('../../core/db');
const security = require('../../core/security');

const KEY = 'hemweb_link';
const ENVS = ['live', 'test', 'develop'];
const trim = (u) => String(u || '').trim().replace(/\/+$/, '');

function stored() {
  const s = db.getSetting(KEY, null);
  if (!s || !s.url || !s.token) return null;
  let token = '';
  try { token = security.decrypt(s.token) || ''; } catch { token = ''; }
  return token ? { ...s, token } : null;
}

// what the module uses: { url, token, env, maintenance, source: 'cms' | 'env' | null }
function get() {
  const s = stored();
  if (s) return { url: trim(s.url), token: s.token, env: ENVS.includes(s.env) ? s.env : '', maintenance: s.maintenance !== false, source: 'cms', at: s.at || null };
  const url = trim(process.env.HEMWEB_URL), token = process.env.HEMWEB_SITE_TOKEN || '';
  return { url, token, env: process.env.HEMWEB_ENV || '', maintenance: process.env.HEMWEB_MAINTENANCE !== 'off', source: url && token ? 'env' : null, at: null };
}

// the code HemWeb shows → { url, token, env } or null
function parse(code) {
  const m = /^hwc1\.([A-Za-z0-9_-]{20,2000})$/.exec(String(code || '').replace(/\s+/g, ''));
  if (!m) return null;
  let j;
  try { j = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); } catch { return null; }
  const url = trim(j && j.u);
  let ok = false;
  try { const u = new URL(url); ok = u.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(u.hostname); } catch { ok = false; }
  if (!ok || typeof j.t !== 'string' || !/^[\w-]{16,200}$/.test(j.t)) return null;
  return { url, token: j.t, env: ENVS.includes(j.e) ? j.e : 'live' };
}

function save({ url, token, env, maintenance }, by = '') {
  const cur = stored();
  db.setSetting(KEY, {
    url: trim(url), token: security.encrypt(token), env: ENVS.includes(env) ? env : 'live',
    maintenance: maintenance !== undefined ? Boolean(maintenance) : cur ? cur.maintenance !== false : true,
    at: new Date().toISOString(), by: String(by || '').slice(0, 120),
  });
}
function setMaintenance(on) {
  const s = db.getSetting(KEY, null);
  if (!s) return false;
  db.setSetting(KEY, { ...s, maintenance: Boolean(on) });
  return true;
}
function clear() { db.setSetting(KEY, null); }

module.exports = { get, parse, save, setMaintenance, clear, stored: () => Boolean(stored()) };
