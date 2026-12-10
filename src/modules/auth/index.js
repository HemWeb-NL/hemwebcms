'use strict';
/*
 * Login providers: Sign in with Google, Microsoft and Apple (OpenID Connect, authorization
 * code flow with PKCE + nonce) and Firebase Authentication. Everything is configured in
 * /admin → Login providers; secrets are encrypted at rest.
 *
 * Accounts are linked by (provider, subject). A first sign-in links to an existing CMS user
 * only when the provider vouches for the email address (verified email), or when the
 * signed-in user links the provider from "My account". Optionally new users can be created
 * automatically for allowed email domains.
 */
const crypto = require('crypto');
const express = require('express');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const security = require('../../core/security');
const jwt = require('./jwt');

const err = (status, message) => Object.assign(new Error(message), { status });
const MS_MULTI = ['common', 'organizations', 'consumers'];
// the tenant of all personal Microsoft accounts (outlook.com, hotmail.com and other addresses confirmed with Microsoft)
const MS_CONSUMERS = '9188040d-6c67-4c5b-b112-36a304b66dad';
const env = (k) => process.env[k] || '';

const PROVIDERS = {
  google: {
    label: 'Google', scope: 'openid email profile', pkce: true,
    discovery: () => env('HEMWEB_OIDC_DISCOVERY_GOOGLE') || 'https://accounts.google.com/.well-known/openid-configuration',
    issuer: (d) => (p) => p.iss === d.issuer || p.iss === 'accounts.google.com',
    verified: (p) => p.email_verified === true || p.email_verified === 'true',
    extra: { prompt: 'select_account' },
  },
  microsoft: {
    label: 'Microsoft', scope: 'openid email profile', pkce: true,
    discovery: (c) => env('HEMWEB_OIDC_DISCOVERY_MICROSOFT') || `https://login.microsoftonline.com/${encodeURIComponent(c.tenant || 'common')}/v2.0/.well-known/openid-configuration`,
    // Multi-tenant discovery documents use a {tenantid} placeholder in the issuer
    issuer: (d) => (p) => p.iss === String(d.issuer).replace('{tenantid}', p.tid || ''),
    // Email claims from arbitrary tenants are not proof of ownership, see "nOAuth".
    // A personal account's address is its Microsoft sign-in name, confirmed by Microsoft (10 Dec 2026: as hemweb.nl and
    // TheorieDelft trusted it); the issuer check above ties tid to the signed token.
    verified: (p, c) => p.tid === MS_CONSUMERS || p.xms_edov === true || p.xms_edov === 1 || p.xms_edov === 'true' || !MS_MULTI.includes(c.tenant || 'common'),
    email: (p) => p.email || p.preferred_username || '',
    extra: { prompt: 'select_account' },
  },
  apple: {
    label: 'Apple', scope: 'name email', pkce: false, formPost: true,
    discovery: () => env('HEMWEB_OIDC_DISCOVERY_APPLE') || 'https://appleid.apple.com/.well-known/openid-configuration',
    issuer: (d) => d.issuer,
    verified: (p) => p.email_verified === true || p.email_verified === 'true',
  },
};
const FIREBASE_CERTS = () => env('HEMWEB_FIREBASE_CERTS_URL') || 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const FIREBASE_PROVIDERS = { google: 'google.com', microsoft: 'microsoft.com', apple: 'apple.com' };

const DEFAULTS = {
  password_login: true, auto_create: false, default_role_id: null, allowed_domains: '',
  providers: {
    google: { enabled: false, client_id: '', client_secret: '' },
    microsoft: { enabled: false, client_id: '', client_secret: '', tenant: 'common' },
    apple: { enabled: false, client_id: '', team_id: '', key_id: '', private_key: '' },
  },
  firebase: { enabled: false, apiKey: '', authDomain: '', projectId: '', appId: '', messagingSenderId: '', providers: ['google'] },
};
function settings() {
  const s = db.getSetting('auth', {}) || {};
  const out = { ...DEFAULTS, ...s, providers: {}, firebase: { ...DEFAULTS.firebase, ...(s.firebase || {}) } };
  for (const k of Object.keys(PROVIDERS)) out.providers[k] = { ...DEFAULTS.providers[k], ...(s.providers?.[k] || {}) };
  return out;
}
function publicBase(req) {
  const site = db.getSetting('site', {}) || {};
  return (site.public_url || config.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}
const redirectUri = (req, id) => `${publicBase(req)}/admin/auth/callback/${id}`;

// ---- discovery cache ----
const discCache = new Map();
async function discover(id, cfg) {
  const url = PROVIDERS[id].discovery(cfg);
  const c = discCache.get(url);
  if (c && Date.now() - c.at < 3600e3) return c.doc;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw err(502, `${PROVIDERS[id].label}: could not load the OpenID configuration (${res.status})`);
  const doc = await res.json();
  discCache.set(url, { at: Date.now(), doc });
  return doc;
}

function appleClientSecret(c) {
  const pem = security.decrypt(c.private_key);
  if (!pem) throw err(400, 'Apple: no private key (.p8) configured');
  const now = Math.floor(Date.now() / 1000);
  try {
    return jwt.signES256({ iss: c.team_id, iat: now, exp: now + 3600, aud: 'https://appleid.apple.com', sub: c.client_id }, pem, c.key_id);
  } catch (e) { throw err(400, 'Apple: the private key could not be read. Paste the full contents of the .p8 file.'); }
}
const clientSecret = (id, c) => id === 'apple' ? appleClientSecret(c) : security.decrypt(c.client_secret);

// ---- pending OAuth states (single process, 10 minutes) ----
const pending = new Map();
// Other sign-ins that use the same providers and redirect addresses (the webshop's customer accounts):
// registerPurpose('shop', { allowed(req) → bool, async finish({ req, res, provider, claims, email, verified, name, next }),
//   fail(req, res, message, { provider, reason, next }) })
// Optional (10 Dec 2026): label (its name under Admin → Sign-in providers), callbacks: { google: '/own/path' } (a site's
// own redirect address, already registered at the provider; its route calls handleCallback(req, res, { purpose })),
// changed(providers) (told when what it offers changes). fail's reason: cancelled, provider, state, off, or the code of
// an error finish threw (err.code). Which providers a purpose offers: providersFor(purpose) (sites.js).
const purposes = new Map();
const registerPurpose = (name, handler) => purposes.set(name, handler);
// which providers each sign-in offers, in which order (Admin → Sign-in providers, sites.js; 10 Dec 2026)
const sites = require('./sites').create({ settings: () => settings(), PROVIDERS, purposes, publicBase });
let callbackHandler = null;   // set in setup: the OIDC callback, also for sites' own redirect addresses
setInterval(() => { const now = Date.now(); for (const [k, v] of pending) if (v.exp < now) pending.delete(k); }, 60e3).unref();

function stateCookie(req, value, maxAge, cookiePath = '/admin/auth') {
  const https = publicBase(req).startsWith('https');
  // Apple posts the callback cross-site (form_post); that needs SameSite=None, which needs Secure.
  // cookiePath: a site's own redirect address (registerPurpose callbacks), else the XMS's /admin/auth
  return `hw_oauth=${value}; Path=${cookiePath}; HttpOnly; Max-Age=${maxAge}; ${https ? 'SameSite=None; Secure' : 'SameSite=Lax'}`;
}

// ---- account resolution ----
function resolveUser({ provider, subject, email, verified, name }, linkUserId) {
  const d = db.get();
  email = String(email || '').trim().toLowerCase();
  const found = d.prepare('SELECT * FROM user_identities WHERE provider = ? AND subject = ?').get(provider, subject);
  if (found) {
    if (linkUserId && found.user_id !== linkUserId) throw err(409, 'This account is already linked to another CMS user');
    const u = d.prepare('SELECT * FROM users WHERE id = ?').get(found.user_id);
    if (!u?.active) throw err(403, 'This CMS account is disabled');
    d.prepare("UPDATE user_identities SET last_used = datetime('now'), email = ? WHERE id = ?").run(email, found.id);
    return u;
  }
  const s = settings();
  let user = null;
  if (linkUserId) user = d.prepare('SELECT * FROM users WHERE id = ?').get(linkUserId);
  else if (email && verified) user = d.prepare('SELECT * FROM users WHERE email = ?').get(email);

  if (!user && !linkUserId && s.auto_create && email && verified) {
    const domains = String(s.allowed_domains || '').split(/[\s,]+/).map(x => x.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
    const domain = email.split('@')[1];
    if (domains.length && !domains.includes(domain)) throw err(403, `Sign-in for @${domain} addresses is not allowed on this site`);
    const role = s.default_role_id && d.prepare('SELECT * FROM roles WHERE id = ?').get(s.default_role_id);
    if (!role) throw err(403, 'Automatic accounts are on, but no default role is set');
    if (role.permissions.includes('"*"')) throw err(403, 'The default role for new accounts may not be Administrator');
    const r = d.prepare("INSERT INTO users (email, name, role_id, pass_hash, pass_salt) VALUES (?,?,?,'sso-only','')").run(email, String(name || '').slice(0, 100), role.id);
    user = d.prepare('SELECT * FROM users WHERE id = ?').get(r.lastInsertRowid);
  }
  if (!user) throw err(403, email ? `There is no CMS account for ${email}${verified ? '' : ' (or the provider did not confirm this email address)'}. Ask an administrator to invite you.` : 'The provider did not share an email address.');
  if (!user.active) throw err(403, 'This CMS account is disabled');
  d.prepare('INSERT INTO user_identities (user_id, provider, subject, email, last_used) VALUES (?,?,?,?,datetime(\'now\'))').run(user.id, provider, subject, email);
  return user;
}

function finishPage(res, { ok, message, to = '/admin/' }) {
  const url = ok ? to : `/admin/#/login?error=${encodeURIComponent(message)}`;
  // A same-site meta refresh, so the SameSite=Strict session cookie is sent on the next request.
  res.status(ok ? 200 : 400).type('html').send(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${security.esc(url)}">
<title>Signing in…</title><body style="font:16px system-ui;background:#17191E;color:#fff;display:grid;place-items:center;height:100vh;margin:0">
<p>${ok ? 'Signing you in…' : security.esc(message)} <a style="color:#FF3B2F" href="${security.esc(url)}">Continue</a></p>`);
}

module.exports = {
  id: 'auth', name: 'Login providers', core: true,
  description: 'Sign in with Google, Microsoft, Apple or Firebase Authentication.',
  permissions: { 'auth.manage': 'Configure login providers and Firebase' },
  admin: [{ id: 'login-providers', label: 'Login providers', icon: 'key', perm: 'auth.manage', order: 85 },
    // which providers each sign-in offers (sites.js): a server-rendered screen
    { id: 'sign-in-providers', label: 'Sign-in providers', icon: 'users', perm: 'auth.manage', order: 86, group: 'Admin', screen: '/sites' }],
  settings, resolveUser, PROVIDERS, registerPurpose,
  // the sign-in buttons of a sign-in ('admin', 'shop', a site's purpose): [{ id, name, label, start }], in the order and
  // with the providers set under Admin → Sign-in providers (10 Dec 2026)
  providersFor: (purpose, req) => sites.providersFor(purpose, req),
  // a site's own Google/Microsoft keys into Login providers, once (sites.js)
  adoptKeys: (keys, opts) => sites.adoptKeys(keys, opts),
  // the OIDC callback for a site's own redirect address (registerPurpose callbacks): its route calls this
  handleCallback: (req, res, opts) => (callbackHandler ? callbackHandler(req, res, opts) : res.status(404).end()),
  // the providers that are switched on (for sign-in buttons elsewhere, such as the webshop)
  enabledProviders: () => Object.entries(settings().providers).filter(([, c]) => c.enabled && c.client_id).map(([id]) => ({ id, label: PROVIDERS[id].label })),

  // Extra Content-Security-Policy sources needed for the Firebase popup on the login page
  cspExtras(req) {
    if (!req.path.startsWith('/admin')) return null;
    const f = settings().firebase;
    if (!f.enabled) return null;
    const domain = /^[a-z0-9.-]+$/i.test(f.authDomain) ? `https://${f.authDomain}` : '';
    return {
      script: ['https://apis.google.com', 'https://www.gstatic.com'],
      frame: [domain, 'https://*.firebaseapp.com', 'https://apis.google.com', 'https://accounts.google.com'].filter(Boolean),
      connect: ['https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com', 'https://www.googleapis.com', 'https://apis.google.com'],
    };
  },

  setup({ app, api, live, screens }) {
    live.registerForm('auth-settings', 'auth.manage');
    if (screens) sites.screen(screens);
    // ----- public: what can the login page show? -----
    api.get('/auth/providers', (_req, res) => {
      const s = settings();
      // the admin's own sign-in: the providers and order of Admin → Sign-in providers
      const buttons = sites.providersFor('admin').map((p) => ({ id: p.id, label: p.label, via: 'oidc' }));
      let firebase = null;
      if (s.firebase.enabled && s.firebase.apiKey && s.firebase.projectId) {
        const { apiKey, authDomain, projectId, appId, messagingSenderId } = s.firebase;
        firebase = { config: { apiKey, authDomain, projectId, appId, messagingSenderId }, providers: (s.firebase.providers || []).filter(p => FIREBASE_PROVIDERS[p]) };
        for (const p of firebase.providers) if (!buttons.some(b => b.id === p)) buttons.push({ id: p, label: PROVIDERS[p].label, via: 'firebase' });
      }
      // modules' own sign-in pages (module.loginLinks: [{ label, url }], an address on this site)
      const links = require('../../core/modules').list().filter((m) => require('../../core/modules').isEnabled(m.id))
        .flatMap((m) => (m.loginLinks || []).filter((l) => l && l.label && /^\/(?!\/)/.test(String(l.url || ''))).map((l) => ({ label: String(l.label), url: String(l.url) })));
      res.json({ password: s.password_login !== false || !(buttons.length || links.length), buttons, links, firebase });
    });

    // ----- OIDC: start -----
    app.get('/admin/auth/start/:provider', async (req, res) => {
      try {
        const id = req.params.provider;
        const c = settings().providers[id];
        if (!PROVIDERS[id] || !c?.enabled || !c.client_id) throw err(404, 'This login provider is not enabled');
        const purpose = req.query.for && purposes.has(String(req.query.for)) ? String(req.query.for) : null;
        if (purpose && !purposes.get(purpose).allowed(req)) throw err(404, 'This sign-in is not available');
        // only a provider this sign-in offers (Admin → Sign-in providers; the admin's own sign-in and linking: 'admin')
        if (!sites.offers(purpose || 'admin', id)) throw err(404, 'This login provider is not enabled');
        const next = purpose && /^\/(?!\/)[^\s]*$/.test(String(req.query.next || '')) ? String(req.query.next) : null;
        const linking = !purpose && req.query.link === '1';
        if (linking && !req.user) throw err(401, 'Sign in first to link an account');
        const doc = await discover(id, c);
        const state = crypto.randomBytes(24).toString('base64url');
        const nonce = crypto.randomBytes(16).toString('base64url');
        const verifier = crypto.randomBytes(32).toString('base64url');
        // a site's own redirect address for this provider (registerPurpose callbacks), else the XMS's
        const cb = purpose ? sites.callbackPath(purpose, id) : null;
        const ru = cb ? publicBase(req) + cb : redirectUri(req, id);
        pending.set(state, { id, nonce, verifier, link: linking ? req.user.id : null, purpose, next, cb, ru, exp: Date.now() + 600e3 });
        const p = new URLSearchParams({ client_id: c.client_id, redirect_uri: ru, response_type: 'code', scope: PROVIDERS[id].scope, state, nonce, ...(PROVIDERS[id].extra || {}) });
        if (PROVIDERS[id].pkce) { p.set('code_challenge', crypto.createHash('sha256').update(verifier).digest('base64url')); p.set('code_challenge_method', 'S256'); }
        if (PROVIDERS[id].formPost) p.set('response_mode', 'form_post');
        res.setHeader('Set-Cookie', stateCookie(req, state, 600, cb || undefined));
        res.redirect(doc.authorization_endpoint + '?' + p);
      } catch (e) {
        if (req.query.for && purposes.has(String(req.query.for))) {
          const next = /^\/(?!\/)[^\s]*$/.test(String(req.query.next || '')) ? String(req.query.next) : null;
          return purposes.get(String(req.query.for)).fail(req, res, e.message, { provider: String(req.params.provider || ''), reason: e.status === 404 ? 'off' : 'other', next });
        }
        finishPage(res, { ok: false, message: e.message });
      }
    });

    // ----- OIDC: callback (GET for Google/Microsoft, POST form_post for Apple) -----
    // opts.purpose: the sign-in whose own redirect address this is (handleCallback), for failures without a state
    const callback = async (req, res, opts = {}) => {
      const q = { ...req.query, ...(req.body || {}) };
      let purposeFailed = null;
      const failInfo = { provider: String(req.params.provider || ''), next: null };
      try {
        const id = req.params.provider;
        const st = pending.get(String(q.state || ''));
        pending.delete(String(q.state || ''));
        if (st && st.purpose) { purposeFailed = purposes.get(st.purpose); failInfo.next = st.next || null; }
        if (q.error) throw Object.assign(err(400, `${PROVIDERS[id]?.label || 'Provider'}: ${q.error_description || q.error}`), { reason: q.error === 'access_denied' ? 'cancelled' : 'provider' });
        const cookie = security.parseCookies(req.headers.cookie).hw_oauth;
        if (!st || st.id !== id || st.exp < Date.now() || cookie !== q.state) throw Object.assign(err(400, 'The sign-in request expired or was not started here. Please try again.'), { reason: 'state' });
        res.setHeader('Set-Cookie', stateCookie(req, '', 0, st.cb || undefined));
        const c = settings().providers[id];
        const doc = await discover(id, c);
        const body = new URLSearchParams({ grant_type: 'authorization_code', code: String(q.code || ''), redirect_uri: st.ru || redirectUri(req, id), client_id: c.client_id, client_secret: clientSecret(id, c) });
        if (PROVIDERS[id].pkce) body.set('code_verifier', st.verifier);
        const tr = await fetch(doc.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body, signal: AbortSignal.timeout(15000) });
        const tokens = await tr.json().catch(() => ({}));
        // the provider's error code (invalid_client: a wrong secret; invalid_grant; …) goes to a site's fail() as its reason
        if (!tr.ok || !tokens.id_token) throw Object.assign(err(400, `${PROVIDERS[id].label}: ${tokens.error_description || tokens.error || 'sign-in was refused'}`), { reason: /^[a-z_]{2,40}$/.test(String(tokens.error || '')) ? tokens.error : 'token' });
        const issuer = PROVIDERS[id].issuer(doc);
        const claims = await jwt.verify(tokens.id_token, { keysUrl: doc.jwks_uri, issuer, audience: c.client_id, nonce: st.nonce });
        let name = claims.name || '';
        if (id === 'apple' && q.user) { try { const u = JSON.parse(q.user); name = [u.name?.firstName, u.name?.lastName].filter(Boolean).join(' '); } catch {} }
        if (st.purpose) {
          res.setHeader('Set-Cookie', stateCookie(req, '', 0, st.cb || undefined));
          return await purposes.get(st.purpose).finish({ req, res, provider: id, claims, email: (PROVIDERS[id].email || (p => p.email))(claims), verified: PROVIDERS[id].verified(claims, c), name, next: st.next });
        }
        const user = resolveUser({ provider: id, subject: claims.sub, email: (PROVIDERS[id].email || (p => p.email))(claims), verified: PROVIDERS[id].verified(claims, c), name }, st.link);
        const { token } = security.createSession(user.id, req, id);
        db.get().prepare("UPDATE users SET last_login = datetime('now') WHERE id = ?").run(user.id);
        res.setHeader('Set-Cookie', [stateCookie(req, '', 0), security.cookieHeader(token, security.TTL / 1000)]);
        finishPage(res, { ok: true, to: st.link ? '/admin/#/account' : '/admin/' });
      } catch (e) {
        console.warn('[auth] callback:', e.message);
        // a failed sign-in for the webshop goes back to the shop, not to the CMS
        if (!purposeFailed && opts && opts.purpose && purposes.has(opts.purpose)) purposeFailed = purposes.get(opts.purpose);
        if (purposeFailed) return purposeFailed.fail(req, res, e.message, { ...failInfo, reason: e.reason || (/^[a-z_]{2,40}$/.test(String(e.code || '')) ? e.code : 'other') });
        finishPage(res, { ok: false, message: e.message });
      }
    };
    const urlencoded = express.urlencoded({ extended: false, limit: '20kb' });
    app.all('/admin/auth/callback/:provider', urlencoded, (req, res) => callback(req, res));
    // a site's own redirect address (registerPurpose callbacks) is answered by the same handler (module.handleCallback)
    callbackHandler = (req, res, opts) => urlencoded(req, res, (e) => (e ? res.status(400).end() : callback(req, res, opts)));

    // ----- Firebase: the browser signs in with the Firebase SDK and posts the ID token -----
    api.post('/auth/firebase', async (req, res, next) => {
      try {
        const f = settings().firebase;
        if (!f.enabled || !f.projectId) throw err(404, 'Firebase sign-in is not enabled');
        const linking = !!req.body.link;
        if (linking) {
          if (!req.user) throw err(401, 'Sign in first to link an account');
          if (!rbac.safeEqual(req.get('x-csrf-token'), req.session.csrf)) throw err(403, 'Invalid CSRF token');
        }
        const t = security.throttle('fb:' + req.ip, 30);
        if (t.blocked) throw err(429, 'Too many attempts. Try again later.');
        t.hit();
        let claims;
        try {
          claims = await jwt.verify(String(req.body.idToken || ''), { keysUrl: FIREBASE_CERTS(), issuer: `https://securetoken.google.com/${f.projectId}`, audience: f.projectId });
        } catch (e) { throw err(401, 'Firebase: ' + e.message); }
        if (claims.auth_time && claims.auth_time > Math.floor(Date.now() / 1000) + 120) throw err(401, 'Firebase: invalid auth_time');
        if (Date.now() / 1000 - (claims.auth_time || 0) > 600) throw err(401, 'Firebase: sign-in is too old, please sign in again');
        const user = resolveUser({ provider: 'firebase', subject: claims.sub, email: claims.email, verified: claims.email_verified === true, name: claims.name }, linking ? req.user.id : null);
        const { token, csrf } = security.createSession(user.id, req, 'firebase');
        db.get().prepare("UPDATE users SET last_login = datetime('now') WHERE id = ?").run(user.id);
        res.setHeader('Set-Cookie', security.cookieHeader(token, security.TTL / 1000));
        res.json({ ok: true, csrf });
      } catch (e) { next(e); }
    });

    // ----- My account: linked sign-in methods -----
    api.get('/me/identities', rbac.requireAuth, (req, res) => {
      const u = db.get().prepare('SELECT pass_hash FROM users WHERE id = ?').get(req.user.id);
      res.json({ identities: db.get().prepare('SELECT id, provider, email, created_at, last_used FROM user_identities WHERE user_id = ? ORDER BY id').all(req.user.id),
        has_password: String(u?.pass_hash).startsWith('scrypt$'), password_login: settings().password_login !== false });
    });
    api.delete('/me/identities/:id', rbac.requireAuth, (req, res, next) => {
      try {
        const d = db.get();
        const ids = d.prepare('SELECT id FROM user_identities WHERE user_id = ?').all(req.user.id);
        const u = d.prepare('SELECT pass_hash FROM users WHERE id = ?').get(req.user.id);
        const canPassword = String(u.pass_hash).startsWith('scrypt$') && settings().password_login !== false;
        if (ids.length <= 1 && !canPassword) throw err(400, 'This is your only way to sign in. Set a password or link another account first.');
        d.prepare('DELETE FROM user_identities WHERE id = ? AND user_id = ?').run(+req.params.id, req.user.id);
        res.json({ ok: true });
      } catch (e) { next(e); }
    });

    // ----- admin: configuration -----
    const view = (req) => {
      const s = settings();
      const providers = {};
      for (const [id, c] of Object.entries(s.providers)) {
        const secret = id === 'apple' ? security.decrypt(c.private_key) : security.decrypt(c.client_secret);
        providers[id] = { ...c, client_secret: '', private_key: '', secret_set: !!secret, secret_masked: id === 'apple' ? (secret ? 'Private key stored (.p8)' : '') : security.mask(secret), redirect_uri: redirectUri(req, id) };
      }
      return { ...s, providers, base_url: publicBase(req), firebase_authorized_domain: new URL(publicBase(req)).hostname };
    };
    api.get('/auth-settings', rbac.requirePerm('auth.manage'), (req, res) => res.json({ settings: view(req), roles: db.get().prepare('SELECT id, name, permissions FROM roles').all().map(r => ({ id: r.id, name: r.name, admin: r.permissions.includes('"*"') })) }));

    api.put('/auth-settings', rbac.requirePerm('auth.manage'), (req, res, next) => {
      try {
        const cur = settings(), b = req.body || {}, next_ = JSON.parse(JSON.stringify(cur));
        for (const k of ['password_login', 'auto_create']) if (b[k] !== undefined) next_[k] = !!b[k];
        if (b.allowed_domains !== undefined) next_.allowed_domains = String(b.allowed_domains).slice(0, 500);
        if (b.default_role_id !== undefined) next_.default_role_id = b.default_role_id ? +b.default_role_id : null;
        for (const id of Object.keys(PROVIDERS)) {
          const inp = b.providers?.[id];
          if (!inp) continue;
          const c = next_.providers[id];
          for (const k of ['client_id', 'tenant', 'team_id', 'key_id']) if (inp[k] !== undefined) c[k] = String(inp[k]).trim().slice(0, 300);
          if (inp.enabled !== undefined) c.enabled = !!inp.enabled;
          if (typeof inp.client_secret === 'string' && inp.client_secret.trim()) c.client_secret = inp.client_secret.trim() === '-' ? '' : security.encrypt(inp.client_secret.trim());
          if (typeof inp.private_key === 'string' && inp.private_key.trim()) {
            const pem = inp.private_key.trim();
            if (pem !== '-') { try { crypto.createPrivateKey(pem); } catch { throw err(400, 'Apple: paste the complete .p8 private key, including the BEGIN/END lines'); } }
            c.private_key = pem === '-' ? '' : security.encrypt(pem);
          }
          if (id === 'microsoft' && c.tenant && !/^[a-z0-9.-]{1,100}$/i.test(c.tenant)) throw err(400, 'Microsoft: tenant must be common, organizations, consumers, a tenant ID or a domain');
          if (id === 'apple' && c.enabled && (!/^[A-Z0-9]{10}$/.test(c.team_id) || !/^[A-Z0-9]{10}$/.test(c.key_id))) throw err(400, 'Apple: Team ID and Key ID are 10 characters (letters and digits)');
          if (c.enabled && !c.client_id) throw err(400, `${PROVIDERS[id].label}: enter the client ID before enabling`);
          if (c.enabled && id !== 'apple' && !security.decrypt(c.client_secret)) throw err(400, `${PROVIDERS[id].label}: enter the client secret before enabling`);
          if (c.enabled && id === 'apple' && !security.decrypt(c.private_key)) throw err(400, 'Apple: add the private key before enabling');
        }
        if (b.firebase) {
          const f = next_.firebase;
          for (const k of ['apiKey', 'authDomain', 'projectId', 'appId', 'messagingSenderId']) if (b.firebase[k] !== undefined) f[k] = String(b.firebase[k]).trim().slice(0, 200);
          if (b.firebase.enabled !== undefined) f.enabled = !!b.firebase.enabled;
          if (Array.isArray(b.firebase.providers)) f.providers = b.firebase.providers.filter(p => FIREBASE_PROVIDERS[p]);
          if (b.firebase.config) { // paste of the firebaseConfig object from the Firebase console
            const m = {}; String(b.firebase.config).replace(/(apiKey|authDomain|projectId|appId|messagingSenderId)\s*:\s*["']([^"']+)["']/g, (_, k, v) => { m[k] = v; });
            Object.assign(f, m);
          }
          if (f.enabled && (!f.apiKey || !f.projectId || !f.authDomain)) throw err(400, 'Firebase: apiKey, authDomain and projectId are required');
          if (f.projectId && !/^[a-z0-9-]{4,40}$/.test(f.projectId)) throw err(400, 'Firebase: that does not look like a project ID');
        }
        // Lock-out protection: password login can only be switched off when the current user can sign in another way.
        if (next_.password_login === false) {
          const anyOn = Object.values(next_.providers).some(c => c.enabled) || next_.firebase.enabled;
          const linked = db.get().prepare('SELECT COUNT(*) c FROM user_identities WHERE user_id = ?').get(req.user.id).c;
          if (!anyOn || !linked) throw err(400, 'Before switching off password login, enable a provider and link it to your own account under My account');
        }
        db.setSetting('auth', next_);
        sites.notify();   // sites that name their providers (TheorieDelft's privacy text)
        res.json({ settings: view(req) });
      } catch (e) { next(e); }
    });

    // Checks configuration without signing in
    api.post('/auth-settings/test/:provider', rbac.requirePerm('auth.manage'), async (req, res, next) => {
      try {
        const id = req.params.provider, s = settings();
        if (id === 'firebase') {
          const f = s.firebase;
          if (!f.apiKey || !f.projectId) throw err(400, 'Fill in the Firebase configuration first');
          const keys = await jwt.jwks(FIREBASE_CERTS());
          return res.json({ ok: true, message: `Firebase configuration looks complete (${keys.size} Google signing keys reachable). Add ${new URL(publicBase(req)).hostname} to Authentication → Settings → Authorized domains in the Firebase console.` });
        }
        if (!PROVIDERS[id]) throw err(404, 'Unknown provider');
        const c = s.providers[id];
        const doc = await discover(id, c);
        if (id === 'apple') appleClientSecret(c);
        else if (!security.decrypt(c.client_secret)) throw err(400, 'No client secret stored');
        res.json({ ok: true, message: `${PROVIDERS[id].label} is reachable (issuer ${doc.issuer}). Register this redirect URI: ${redirectUri(req, id)}` });
      } catch (e) { next(e); }
    });
  },
};
