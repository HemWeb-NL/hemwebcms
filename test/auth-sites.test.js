'use strict';
// Sign-in providers per sign-in (src/modules/auth/sites.js, 10 Dec 2026): which providers the admin's own sign-in and the
// websites' sign-ins (registerPurpose) offer, in which order; a site's own redirect address; a site's keys moved once.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, mockOidc, tmpDir } = require('./helpers');

// ---------------------------------------------------------------- in process: sites.js on a database of its own
test('providersFor: per sign-in order and switched-off providers; a provider set up later shows everywhere; adoptKeys once', () => {
  process.env.DATA_DIR = tmpDir('auth-sites');
  const db = require('../src/core/db');
  db.get().exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)');
  const security = require('../src/core/security');
  const { create } = require('../src/modules/auth/sites');
  const DEF = { google: { enabled: false, client_id: '', client_secret: '' }, microsoft: { enabled: false, client_id: '', client_secret: '', tenant: 'common' }, apple: { enabled: false, client_id: '' } };
  const settings = () => { const s = db.getSetting('auth', {}) || {}; const providers = {}; for (const k of Object.keys(DEF)) providers[k] = { ...DEF[k], ...((s.providers || {})[k] || {}) }; return { ...s, providers }; };
  const PROVIDERS = { google: { label: 'Google' }, microsoft: { label: 'Microsoft' }, apple: { label: 'Apple' } };
  const purposes = new Map();
  const told = [];
  purposes.set('hemweb', { label: 'hemweb.nl', allowed: () => true, changed: (list) => told.push(list.map((p) => p.id).join(',')),
    callbacks: { google: '/api/auth/oauth/google/callback', microsoft: '/api/auth/oauth/microsoft/callback', apple: '//evil.example/x' } });
  purposes.set('dotdot', { allowed: () => true, callbacks: { microsoft: '/a/../b' } });
  purposes.set('closed', { allowed: () => false });
  const sites = create({ settings, PROVIDERS, purposes, publicBase: () => 'https://site.example' });
  const ids = (p, req) => sites.providersFor(p, req).map((x) => x.id);

  db.setSetting('auth', { providers: { google: { enabled: true, client_id: 'g-own', client_secret: security.encrypt('g-secret') } } });
  assert.deepEqual(ids('hemweb'), ['google']);
  assert.deepEqual(sites.providersFor('hemweb')[0], { id: 'google', name: 'Google', label: 'Google', start: '/admin/auth/start/google?for=hemweb' });
  assert.equal(sites.providersFor('admin')[0].start, '/admin/auth/start/google');
  assert.deepEqual(ids('closed', {}), [], 'not available for this request: no buttons');
  assert.deepEqual(ids('../x'), [], 'no made-up sign-ins');

  // the keys of a site (its settings or .env) into Login providers: only where none are set, once, not on the admin sign-in
  const moved = sites.adoptKeys({ google: { client_id: 'g-site', client_secret: 'x' }, microsoft: { client_id: 'm-site', client_secret: 'm-secret', tenant: 'consumers' } }, { from: 'hemweb' });
  assert.deepEqual(moved, ['microsoft']);
  const s = settings();
  assert.equal(s.providers.google.client_id, 'g-own', 'the XMS’s own key stays');
  assert.equal(s.providers.microsoft.client_id, 'm-site');
  assert.equal(s.providers.microsoft.tenant, 'consumers');
  assert.notEqual(s.providers.microsoft.client_secret, 'm-secret', 'stored encrypted');
  assert.equal(security.decrypt(s.providers.microsoft.client_secret), 'm-secret');
  assert.deepEqual(ids('hemweb'), ['google', 'microsoft']);
  assert.deepEqual(ids('admin'), ['google'], 'a provider switched on by a site is not offered on the admin sign-in');
  db.setSetting('auth', { providers: { ...db.getSetting('auth').providers, microsoft: { enabled: false } } });
  assert.deepEqual(sites.adoptKeys({ microsoft: { client_id: 'm2', client_secret: 'y' } }, { from: 'hemweb' }), [], 'once per site');
  db.setSetting('auth', { providers: { ...db.getSetting('auth').providers, microsoft: s.providers.microsoft } });

  // order and switched-off providers per sign-in; a sign-in switched off offers none
  db.setSetting('auth_sites', { ...db.getSetting('auth_sites'), purposes: { hemweb: { order: ['microsoft', 'google'] }, theoriedelft: { enabled: false } } });
  assert.deepEqual(ids('hemweb'), ['microsoft', 'google']);
  assert.deepEqual(ids('theoriedelft'), []);
  assert.deepEqual(ids('shop'), ['google', 'microsoft'], 'a sign-in without settings: every provider that is on');
  // Apple set up later: on every website sign-in that did not switch it off, after the ordered ones
  db.setSetting('auth', { providers: { ...db.getSetting('auth').providers, apple: { enabled: true, client_id: 'com.example.web' } } });
  assert.deepEqual(ids('hemweb'), ['microsoft', 'google', 'apple']);

  // a site's own redirect address: only for the app taken from that site (Google here is the XMS's own), only a path
  assert.equal(sites.callbackPath('hemweb', 'microsoft'), '/api/auth/oauth/microsoft/callback');
  assert.equal(sites.callbackPath('hemweb', 'google'), null, 'the XMS’s own app: its own redirect address');
  assert.equal(sites.callbackPath('hemweb', 'apple'), null);
  assert.equal(sites.callbackPath('dotdot', 'microsoft'), null);
  db.setSetting('auth', { providers: { ...db.getSetting('auth').providers, microsoft: { ...db.getSetting('auth').providers.microsoft, client_id: 'another-app' } } });
  assert.equal(sites.callbackPath('hemweb', 'microsoft'), null, 'another app: the XMS’s own redirect address');
  sites.notify();
  assert.deepEqual(told, ['microsoft,google,apple'], 'sites are told what they offer');
});

// ---------------------------------------------------------------- the XMS: the screen, the admin sign-in, the shop
let srv, admin, google, ms;
before(async () => {
  google = await mockOidc(); ms = await mockOidc();
  srv = await startServer({ HEMWEB_OIDC_DISCOVERY_GOOGLE: google.discovery, HEMWEB_OIDC_DISCOVERY_MICROSOFT: ms.discovery });
  admin = client(srv.base); await admin.login();
  const r = await admin.put('/admin/api/auth-settings', { providers: { google: { enabled: true, client_id: 'web.apps.googleusercontent.com', client_secret: 'GOCSPX-secret' }, microsoft: { enabled: true, client_id: 'ms-app-id', client_secret: 'ms~secret', tenant: 'contoso.onmicrosoft.com' } } });
  assert.equal(r.status, 200, r.text);
});
after(async () => { if (srv) await srv.stop(); for (const x of [google, ms]) if (x) x.close(); });

const SCREEN = { 'x-hemweb-screen': '1', Accept: 'text/html' };
const FORM = { ...SCREEN, 'Content-Type': 'application/x-www-form-urlencoded' };
const oidcButtons = async () => (await client(srv.base).get('/admin/api/auth/providers')).json.buttons.filter((b) => b.via === 'oidc').map((b) => b.id);
const shopOrder = async () => { const t = (await client(srv.base).get('/account', { Accept: 'text/html' })).text; return ['google', 'microsoft'].filter((id) => t.includes(`/account/auth/${id}`)).sort((a, b) => t.indexOf(`/account/auth/${a}`) - t.indexOf(`/account/auth/${b}`)); };

test('Admin → Sign-in providers: the screen; the admin sign-in and the shop follow it', async () => {
  const page = await admin.get('/admin/screen/auth/sites', SCREEN);
  assert.equal(page.status, 200, page.text);
  assert.match(page.text, /Sign-in providers/);
  assert.match(page.text, /Shop: customer accounts/);
  assert.match(page.text, /\/admin\/auth\/callback\/google/, 'the redirect URIs to register');
  assert.ok(!page.text.includes('GOCSPX-secret') && !page.text.includes('ms~secret'), 'no secrets');
  assert.deepEqual(await oidcButtons(), ['google', 'microsoft']);
  assert.deepEqual(await shopOrder(), ['google', 'microsoft']);
  // the menu has it, for those who may configure sign-in
  const boot = (await admin.get('/admin/api/boot')).json;
  if (boot && boot.sections) assert.ok(boot.sections.some((s) => s.id === 'sign-in-providers' && s.screen === '/sites'));

  // without the CSRF token: refused
  const anon = client(srv.base);
  assert.notEqual((await anon.post('/admin/screen/auth/sites', 'on.shop=1', FORM)).status, 200);

  // the admin sign-in: Google only; the shop: Microsoft first
  const form = new URLSearchParams({ 'show.admin.google': '1', 'pos.admin.google': '1', 'pos.admin.microsoft': '2', 'pos.admin.apple': '3',
    'on.shop': '1', 'show.shop.google': '1', 'show.shop.microsoft': '1', 'show.shop.apple': '1', 'pos.shop.microsoft': '1', 'pos.shop.google': '2', 'pos.shop.apple': '3' }).toString();
  const saved = await admin.post('/admin/screen/auth/sites', form, FORM);
  assert.equal(saved.status, 200, saved.text);
  assert.match(saved.text, /Saved/);
  assert.deepEqual(await oidcButtons(), ['google']);
  assert.equal((await client(srv.base).get('/admin/auth/start/microsoft')).status, 400, 'a provider the admin sign-in does not offer cannot be started');
  assert.equal((await client(srv.base).get('/admin/auth/start/google')).status, 302);
  assert.deepEqual(await shopOrder(), ['microsoft', 'google']);
  assert.equal((await client(srv.base).get('/admin/auth/start/microsoft?for=shop&next=%2Faccount')).status, 302, 'the shop still offers Microsoft');

  // the shop's sign-in with providers switched off: no buttons, and a start goes back to the shop with a message
  const off = new URLSearchParams({ 'show.admin.google': '1', 'pos.admin.google': '1' }).toString();
  assert.equal((await admin.post('/admin/screen/auth/sites', off, FORM)).status, 200);
  assert.deepEqual(await shopOrder(), []);
  const refused = await client(srv.base).get('/admin/auth/start/google?for=shop&next=%2Faccount');
  assert.match(refused.text, /\/account\?error=/, 'back to the shop, not the admin');
});

test('a failed website sign-in reaches the site with the reason (cancelled at the provider)', async () => {
  const on = new URLSearchParams({ 'show.admin.google': '1', 'on.shop': '1', 'show.shop.google': '1', 'show.shop.microsoft': '1' }).toString();
  assert.equal((await admin.post('/admin/screen/auth/sites', on, FORM)).status, 200);
  const b = client(srv.base);
  const start = await b.get('/admin/auth/start/google?for=shop&next=%2Faccount');
  assert.equal(start.status, 302, start.text);
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const cancelled = await b.get(`/admin/auth/callback/google?error=access_denied&state=${state}`);
  assert.match(cancelled.text, /\/account\?error=/);
  // the whole way with a verified address: a shop customer, signed in
  const again = await b.get('/admin/auth/start/google?for=shop&next=%2Faccount');
  const q = new URL(again.headers.get('location')).searchParams;
  google.issue('shop-code', { sub: 'g-shopper', email: 'shopper@example.com', verified: true, nonce: q.get('nonce'), pkce: q.get('code_challenge') });
  const cb = await b.get(`/admin/auth/callback/google?code=shop-code&state=${q.get('state')}`);
  assert.ok([200, 302, 303].includes(cb.status), cb.text);
  assert.match(google.tokenCalls.at(-1).redirect_uri, /\/admin\/auth\/callback\/google$/, 'the XMS’s own redirect address for a sign-in without one of its own');
});
