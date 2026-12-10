'use strict';
/*
 * Connections of the social module with the platforms (Facebook, Instagram, Google, YouTube, LinkedIn, X, …).
 *
 * A connector is a file in ./connectors/<id>.js that exports one definition (or an array of them):
 *
 *   {
 *     id: 'facebook', name: 'Facebook', brand: 'facebook',          // brand: a key of icons.BRANDS (or a SIGNS key)
 *     docs: 'https://developers.facebook.com/apps',                 // where a site owner makes the app / the key
 *     help: 'Make an app at … add the product …',                   // a short how-to (English; Dutch via nl.json)
 *     fields: [{ name: 'app_id', label: 'App ID' }, { name: 'app_secret', label: 'App secret', secret: true }],
 *                                                                   // a field with options: [[value, label]] is a choice
 *                                                                   // (the first one until another is saved)
 *     optional: ['api_key'],                                        // fields that may stay empty
 *     oauth: {                                                      // only for platforms that sign in a user/page
 *       authorizeUrl({ creds, redirectUri, state, codeChallenge }) → url,
 *       async exchange({ creds, code, redirectUri, codeVerifier, http }) → tokens,   // { access_token, refresh_token?, expires_at? (ms), … }
 *       async refresh?({ creds, tokens, http }) → tokens,
 *       pkce?: true,                                                // send a PKCE code challenge (S256)
 *     },
 *     async accounts?(conn) → [{ id, name, picture?, extra? }],     // pages / channels / profiles to pick after signing in
 *     async test(conn) → { message },                               // checks the keys or the connection
 *
 *     // what it can do (each optional); conn = await use(id):
 *     async videos?(conn, { source, limit }) → [{ id, title, url, thumb, published, duration? }],
 *     async reviews?(conn) → [{ id, author, avatar?, rating (1-5|null), text, date (ISO), url?, reply? }],
 *     async feed?(conn, { limit }) → [{ id, text, url, image?, video?, date (ISO), likes?, comments? }],
 *     async publish?(conn, post) → { id, url },                     // post: { text, link?, image? (absolute URL), images?, title? }
 *     statusNote?(conn) → '',                                       // a line about the connection as it is (connection page)
 *     limits?: { text: 280, images: 4, needsImage: true, link: true, format?: 'tall' },   // format 'tall': 9:16 images
 *                                                                   // from post sources (TikTok, stories); else 4:5
 *     publish may answer { id, url, note }: note is what the site owner still has to do (shown with the post)
 *   }
 *
 * conn: { id, def, creds, tokens, account, http, saveTokens(tokens), settings }
 * Keys and tokens are stored encrypted (setting social_connections); secrets are never sent back to a browser.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('../../core/db');
const security = require('../../core/security');

const err = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const KEY = 'social_connections';

// ---------------------------------------------------------------- registry
const connectors = new Map();
function register(def) {
  if (!def || !/^[a-z][a-z0-9-]{0,30}$/.test(def.id || '')) throw new Error('A connector needs an id');
  connectors.set(def.id, { fields: [], optional: [], ...def });
}
function load(dir = path.join(__dirname, 'connectors')) {
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort(); } catch { return; }
  for (const f of files) {
    try { const d = require(path.join(dir, f)); for (const x of Array.isArray(d) ? d : [d]) register(x); }
    catch (e) { console.error(`[social] connector ${f}: ${e.message}`); }
  }
}
// tests: extra connectors from files (HEMWEB_SOCIAL_CONNECTORS=/path/a.js,/path/b.js), only with NODE_ENV=test
function loadTestConnectors() {
  if (process.env.NODE_ENV !== 'test' || !process.env.HEMWEB_SOCIAL_CONNECTORS) return;
  for (const f of process.env.HEMWEB_SOCIAL_CONNECTORS.split(',').filter(Boolean)) { const d = require(f); for (const x of Array.isArray(d) ? d : [d]) register(x); }
}
const get = (id) => connectors.get(id);
const list = () => [...connectors.values()];

// ---------------------------------------------------------------- http (replaceable in tests)
let fetchImpl = (...a) => globalThis.fetch(...a);
function setFetch(fn) { fetchImpl = fn || ((...a) => globalThis.fetch(...a)); }
/**
 * http(url, { method, headers, query, json, form, body, timeout, raw })
 * → the parsed JSON (or text); throws { status, message } with the platform's own error message.
 */
async function http(url, { method = 'GET', headers = {}, query, json, form, body, timeout = 15000, raw = false } = {}) {
  const u = new URL(url);
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  const h = { 'User-Agent': 'HemWeb-CMS (+https://hemweb.nl)', Accept: 'application/json', ...headers };
  let payload = body;
  if (json !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(json); }
  else if (form !== undefined) { h['Content-Type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(Object.entries(form).filter(([, v]) => v !== undefined && v !== null)).toString(); }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeout);
  let res;
  try { res = await fetchImpl(u.toString(), { method, headers: h, body: payload, signal: ac.signal, redirect: 'follow' }); }
  catch (e) { throw err(502, `${u.host} did not answer${e.name === 'AbortError' ? ' in time' : ''}`); }
  finally { clearTimeout(t); }
  if (raw) return res;
  const text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const m = data && typeof data === 'object' ? (data.error && (data.error.message || data.error.error_user_msg || (typeof data.error === 'string' ? data.error : '')) || data.error_description || data.message || data.detail || (data.errors && data.errors[0] && (data.errors[0].message || data.errors[0].detail))) : '';
    throw err(res.status === 401 || res.status === 403 ? res.status : 502, `${u.host}: ${String(m || text || res.statusText || res.status).slice(0, 300)}`, { upstream: res.status, data });
  }
  return data;
}

// ---------------------------------------------------------------- storage
const all = () => db.getSetting(KEY, {}) || {};
const saveAll = (x) => db.setSetting(KEY, x);
const rec = (id) => all()[id] || {};
function patch(id, fn) { const a = all(); a[id] = fn({ ...(a[id] || {}) }) || a[id]; saveAll(a); return a[id]; }

function creds(id) {
  const def = get(id), r = rec(id), out = {};
  for (const f of (def && def.fields) || []) {
    const v = (r.creds || {})[f.name];
    out[f.name] = v ? (f.secret ? safeDecrypt(v) : String(v)) : '';
  }
  return out;
}
function safeDecrypt(v) { try { return security.decrypt(v) || ''; } catch { return ''; } }
// values from a form: a secret left empty keeps the stored one
function setCreds(id, values) {
  const def = get(id);
  if (!def) throw err(404, 'Unknown platform');
  return patch(id, (r) => {
    const c = { ...(r.creds || {}) };
    for (const f of def.fields) {
      if (values[f.name] === undefined) continue;
      const v = String(values[f.name] || '').trim().slice(0, f.max || 2000);
      if (Array.isArray(f.options) && v && !f.options.some((o) => String(o[0]) === v)) continue;   // a choice: only one of its options
      if (f.secret) { if (v) c[f.name] = security.encrypt(v); else if (values[f.name + '__clear']) delete c[f.name]; }
      else if (v) c[f.name] = v; else delete c[f.name];
    }
    // other keys or another place/channel: the page or place chosen before may not belong to them any more
    if (def.accounts && JSON.stringify(c) !== JSON.stringify(r.creds || {}) && def.fields.some((f) => !f.secret && (c[f.name] || '') !== ((r.creds || {})[f.name] || ''))) delete r.account;
    r.creds = c;
    r.error = '';
    return r;
  });
}
function tokens(id) { const t = rec(id).tokens; if (!t) return null; try { return JSON.parse(safeDecrypt(t) || 'null'); } catch { return null; } }
function setTokens(id, t) { return patch(id, (r) => { r.tokens = t ? security.encrypt(JSON.stringify(t)) : undefined; if (t) { r.connected_at = r.connected_at || new Date().toISOString(); r.error = ''; } return r; }); }
// account.extra (a page's own token and the like) is kept encrypted
function setAccount(id, account) {
  return patch(id, (r) => {
    r.account = account ? { id: String(account.id), name: String(account.name || account.id).slice(0, 200), ...(account.picture ? { picture: String(account.picture).slice(0, 1000) } : {}),
      ...(account.extra ? { extra_enc: security.encrypt(JSON.stringify(account.extra)) } : {}) } : undefined;
    return r;
  });
}
function account(id) {
  const a = rec(id).account;
  if (!a) return null;
  const { extra_enc, ...pub } = a;
  if (!extra_enc) return pub;
  try { return { ...pub, extra: JSON.parse(safeDecrypt(extra_enc) || 'null') || undefined }; } catch { return pub; }
}
function setError(id, message) { return patch(id, (r) => { r.error = String(message || '').slice(0, 500); r.error_at = message ? new Date().toISOString() : undefined; return r; }); }
// per-connector settings a feature keeps (choices, not secrets): { channel, place_id, … }
function settings(id) { return rec(id).settings || {}; }
function setSettings(id, s) { return patch(id, (r) => { r.settings = { ...(r.settings || {}), ...s }; return r; }); }
function disconnect(id) { return patch(id, (r) => { delete r.tokens; delete r.account; delete r.connected_at; r.error = ''; return r; }); }
function forget(id) { const a = all(); delete a[id]; saveAll(a); }

// what the admin may see about a connection (no secrets)
function status(id) {
  const def = get(id), r = rec(id), c = creds(id);
  const required = def.fields.filter((f) => !(def.optional || []).includes(f.name));
  const configured = required.every((f) => c[f.name]);
  const signedIn = def.oauth ? !!r.tokens : configured;
  return {
    id, name: def.name, brand: def.brand || id, configured, connected: configured && signedIn && (!def.accounts || !!r.account),
    signedIn, needsAccount: !!(def.accounts && signedIn && !r.account), account: r.account ? { id: r.account.id, name: r.account.name, picture: r.account.picture } : null, error: r.error || '', error_at: r.error_at || '',
    connected_at: r.connected_at || '', oauth: !!def.oauth,
    can: ['videos', 'reviews', 'feed', 'publish'].filter((k) => typeof def[k] === 'function'),
    stored: Object.fromEntries(def.fields.map((f) => [f.name, f.secret ? !!(r.creds || {})[f.name] : c[f.name]])),
  };
}

// ---------------------------------------------------------------- using a connection
async function use(id) {
  const def = get(id);
  if (!def) throw err(404, 'Unknown platform');
  const st = status(id);
  if (!st.connected) throw err(409, `${def.name} is not connected. Connect it under Social media → Connections.`);
  let t = tokens(id);
  if (def.oauth && t && t.expires_at && t.expires_at < Date.now() + 60e3) {
    if (!def.oauth.refresh || !t.refresh_token) { setError(id, 'The sign-in has expired. Connect again.'); throw err(409, `${def.name}: the sign-in has expired. Connect again under Social media → Connections.`); }
    try { t = { ...t, ...(await def.oauth.refresh({ creds: creds(id), tokens: t, http })) }; setTokens(id, t); }
    catch (e) { setError(id, e.message); throw e; }
  }
  return { id, def, creds: creds(id), tokens: t, account: account(id), settings: settings(id), http, saveTokens: (x) => setTokens(id, { ...(tokens(id) || {}), ...x }) };
}
// what is stored, without checking that the connection is complete (choosing a page, testing keys)
const peek = (id) => ({ id, def: get(id), creds: creds(id), tokens: tokens(id), account: account(id), settings: settings(id), http, saveTokens: (x) => setTokens(id, { ...(tokens(id) || {}), ...x }) });
// the connected platforms that can do something: with('reviews') → [def]
const withCapability = (cap) => list().filter((d) => typeof d[cap] === 'function' && status(d.id).connected);
// run a capability and remember a failure on the connection
async function run(id, cap, ...args) {
  const conn = await use(id);
  try { const r = await conn.def[cap](conn, ...args); if (rec(id).error) setError(id, ''); return r; }
  catch (e) { setError(id, e.message); throw e; }
}

// ---------------------------------------------------------------- OAuth
const b64url = (b) => Buffer.from(b).toString('base64url');
function pkce() { const verifier = b64url(crypto.randomBytes(32)); return { verifier, challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) }; }
const newState = () => b64url(crypto.randomBytes(18));

// ---------------------------------------------------------------- background jobs (every n minutes, not in tests)
const jobs = [];
function every(name, minutes, fn) { jobs.push({ name, ms: Math.max(1, minutes) * 60e3, fn }); }
let timers = [];
function startJobs() {
  if (process.env.NODE_ENV === 'test' && !process.env.HEMWEB_SOCIAL_JOBS) return;
  for (const j of jobs) {
    const go = () => Promise.resolve().then(j.fn).catch((e) => console.error(`[social] ${j.name}: ${e.message}`));
    timers.push(setTimeout(go, 20e3 + Math.random() * 20e3).unref());
    timers.push(setInterval(go, j.ms).unref());
  }
}
const runJobs = async () => { for (const j of jobs) await j.fn(); };   // for tests

module.exports = { register, load, loadTestConnectors, get, list, http, setFetch, creds, setCreds, tokens, setTokens, setAccount, account, setError, settings, setSettings, disconnect, forget, status, use, peek, withCapability, run, pkce, newState, every, startJobs, runJobs, err };
