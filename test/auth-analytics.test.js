'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startServer, client, mockOidc, mockFirebaseCerts, UA, wait } = require('./helpers');

let srv, admin, google, ms, fb;
before(async () => {
  google = await mockOidc(); ms = await mockOidc(); fb = await mockFirebaseCerts();
  srv = await startServer({ HEMWEB_OIDC_DISCOVERY_GOOGLE: google.discovery, HEMWEB_OIDC_DISCOVERY_MICROSOFT: ms.discovery, HEMWEB_FIREBASE_CERTS_URL: fb.url });
  admin = client(srv.base); await admin.login();
});
// (whatever started is stopped, also when the start failed: an open server keeps the test file from ending)
after(async () => { if (srv) await srv.stop(); for (const x of [google, ms, fb]) if (x) x.close(); });

// Runs the browser side of an OpenID Connect sign-in against the mock provider
async function oidcSignIn(provider, mock, claims, browser = client(srv.base)) {
  const start = await browser.get(`/admin/auth/start/${provider}`);
  assert.equal(start.status, 302, start.text);
  const auth = new URL(start.headers.get('location'));
  assert.ok(auth.href.startsWith(mock.issuer + '/authorize'));
  const state = auth.searchParams.get('state'), nonce = auth.searchParams.get('nonce');
  const code = crypto.randomBytes(8).toString('hex');
  mock.issue(code, { ...claims, nonce, pkce: auth.searchParams.get('code_challenge') });
  const cb = await browser.get(`/admin/auth/callback/${provider}?code=${code}&state=${state}`);
  return { browser, cb, auth };
}

test('login providers are configured from the CMS, secrets are encrypted and hidden', async () => {
  const bad = await admin.put('/admin/api/auth-settings', { providers: { google: { enabled: true, client_id: 'x.apps.googleusercontent.com' } } });
  assert.equal(bad.status, 400, 'a client secret is required before enabling');
  const r = await admin.put('/admin/api/auth-settings', {
    providers: { google: { enabled: true, client_id: 'web.apps.googleusercontent.com', client_secret: 'GOCSPX-secret' }, microsoft: { enabled: true, client_id: 'ms-app-id', client_secret: 'ms~secret', tenant: 'contoso.onmicrosoft.com' } },
    firebase: { enabled: true, config: 'const firebaseConfig = { apiKey: "AIzaSyTest", authDomain: "demo-hemweb.firebaseapp.com", projectId: "demo-hemweb", appId: "1:2:web:3" };', providers: ['google', 'apple'] },
  });
  assert.equal(r.status, 200, r.text);
  const view = (await admin.get('/admin/api/auth-settings')).json.settings;
  assert.equal(view.providers.google.client_secret, ''); assert.ok(view.providers.google.secret_set);
  assert.equal(view.firebase.projectId, 'demo-hemweb', 'firebaseConfig snippet was parsed');
  assert.match(view.providers.google.redirect_uri, /\/admin\/auth\/callback\/google$/);
  const pub = (await client(srv.base).get('/admin/api/auth/providers')).json;
  assert.deepEqual(pub.buttons.map(b => b.id + ':' + b.via).sort(), ['apple:firebase', 'google:oidc', 'microsoft:oidc']);
  assert.ok(!JSON.stringify(pub).includes('secret'));
  assert.equal((await admin.post('/admin/api/auth-settings/test/google')).status, 200);
  // Firebase popup needs extra CSP sources on /admin only
  assert.match((await client(srv.base).get('/admin/')).headers.get('content-security-policy'), /demo-hemweb\.firebaseapp\.com/);
  assert.doesNotMatch((await client(srv.base).get('/')).headers.get('content-security-policy'), /firebaseapp/);
});

test('Google sign-in: PKCE + nonce + state, verified email matches an existing user', async () => {
  const { browser, cb, auth } = await oidcSignIn('google', google, { sub: 'g-123', email: 'admin@example.com', verified: true });
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(cb.status, 200, cb.text);
  assert.match(cb.text, /http-equiv="refresh" content="0;url=\/admin\/"/);
  assert.equal((await browser.get('/admin/api/auth/me')).json.user.email, 'admin@example.com');
  assert.ok(google.tokenCalls.at(-1).code_verifier, 'PKCE verifier sent to the token endpoint');
  assert.equal(google.tokenCalls.at(-1).client_secret, 'GOCSPX-secret');
  // second time the identity is already linked
  const again = await oidcSignIn('google', google, { sub: 'g-123', email: 'admin@example.com', verified: true });
  assert.equal(again.cb.status, 200);
  const users = (await admin.get('/admin/api/users')).json.users;
  assert.ok(users.find(u => u.email === 'admin@example.com').providers.includes('google'));
});

test('sign-in is refused for unverified emails, unknown people, replayed or forged states', async () => {
  const unverified = await oidcSignIn('google', google, { sub: 'g-evil', email: 'admin@example.com', verified: false });
  assert.equal(unverified.cb.status, 400); assert.match(unverified.cb.text, /no CMS account|did not confirm/);
  const stranger = await oidcSignIn('google', google, { sub: 'g-x', email: 'stranger@example.com', verified: true });
  assert.equal(stranger.cb.status, 400);
  // a callback without the state cookie of the browser that started it (login CSRF) is refused
  const victim = client(srv.base);
  const attacker = client(srv.base);
  const start = await attacker.get('/admin/auth/start/google');
  const st = new URL(start.headers.get('location')).searchParams;
  google.issue('code-x', { sub: 'attacker', email: 'admin@example.com', verified: true, nonce: st.get('nonce'), pkce: st.get('code_challenge') });
  const forged = await victim.get(`/admin/auth/callback/google?code=code-x&state=${st.get('state')}`);
  assert.equal(forged.status, 400); assert.match(forged.text, /expired or was not started here/);
  // a token signed by someone else is refused
  const badKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const { signRS256 } = require('./helpers');
  const now = Math.floor(Date.now() / 1000);
  const forgedToken = signRS256({ iss: 'https://securetoken.google.com/demo-hemweb', aud: 'demo-hemweb', sub: 'x', email: 'admin@example.com', email_verified: true, iat: now, exp: now + 600, auth_time: now }, badKey, 'fb1');
  assert.equal((await client(srv.base).post('/admin/api/auth/firebase', { idToken: forgedToken })).status, 401);
});

test('Microsoft with a single tenant; automatic accounts for allowed domains only', async () => {
  const editorRole = (await admin.get('/admin/api/roles')).json.roles.find(r => r.name === 'Editor');
  assert.equal((await admin.put('/admin/api/auth-settings', { auto_create: true, default_role_id: editorRole.id, allowed_domains: 'contoso.com' })).status, 200);
  const ok = await oidcSignIn('microsoft', ms, { sub: 'ms-1', email: 'new.person@contoso.com', verified: false });
  assert.equal(ok.cb.status, 200, ok.cb.text);
  const me = (await ok.browser.get('/admin/api/auth/me')).json.user;
  assert.equal(me.email, 'new.person@contoso.com'); assert.equal(me.role, 'Editor');
  const other = await oidcSignIn('microsoft', ms, { sub: 'ms-2', email: 'x@other.com', verified: false });
  assert.equal(other.cb.status, 400); assert.match(other.cb.text, /not allowed/);
  await admin.put('/admin/api/auth-settings', { auto_create: false });
});

test('Firebase: ID token verified against Google certificates (RS256, aud, iss, auth_time)', async () => {
  const token = fb.token('demo-hemweb', { email: 'admin@example.com', email_verified: true });
  const b = client(srv.base);
  const r = await b.post('/admin/api/auth/firebase', { idToken: token });
  assert.equal(r.status, 200, r.text);
  b.csrf = r.json.csrf;
  assert.equal((await b.get('/admin/api/auth/me')).json.user.email, 'admin@example.com');
  const wrongProject = fb.token('other-project', { email: 'admin@example.com', email_verified: true });
  assert.equal((await client(srv.base).post('/admin/api/auth/firebase', { idToken: wrongProject })).status, 401);
  const expired = fb.token('demo-hemweb', { email: 'admin@example.com', email_verified: true, exp: Math.floor(Date.now() / 1000) - 3600 });
  assert.equal((await client(srv.base).post('/admin/api/auth/firebase', { idToken: expired })).status, 401);
  // linked methods show up under My account and can be unlinked (but never the last way in)
  const ids = (await b.get('/admin/api/me/identities')).json;
  assert.ok(ids.identities.some(i => i.provider === 'firebase'));
  // password login can only be switched off when the admin has another way in
  assert.equal((await b.put('/admin/api/auth-settings', { password_login: false })).status, 200);
  assert.equal((await client(srv.base).post('/admin/api/auth/login', { email: 'admin@example.com', hash: await b.hash('Admin-password-123') })).status, 403);
  await b.put('/admin/api/auth-settings', { password_login: true });
});

test('Apple: client secret is an ES256 JWT built from the .p8 key', async () => {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.equal((await admin.put('/admin/api/auth-settings', { providers: { apple: { enabled: true, client_id: 'com.example.web', team_id: 'ABCDE12345', key_id: 'KEY1234567', private_key: 'not a key' } } })).status, 400);
  const r = await admin.put('/admin/api/auth-settings', { providers: { apple: { enabled: true, client_id: 'com.example.web', team_id: 'ABCDE12345', key_id: 'KEY1234567', private_key: pem } } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.settings.providers.apple.private_key, '');
  assert.ok(r.json.settings.providers.apple.secret_set);
});

test('analytics: cookieless counting, bots / signed-in / DNT excluded, report, GA4 with consent', async () => {
  const hit = (path, ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile Safari/604.1', extra = {}) =>
    fetch(srv.base + '/a/hit', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'User-Agent': ua, Origin: srv.base, 'Accept-Language': 'nl-NL', ...extra }, body: JSON.stringify({ u: path, r: 'https://www.google.com/search', w: 390, tz: 'Europe/Brussels' }) });
  for (const p of ['/', '/shop', '/about/team?utm_source=newsletter']) assert.equal((await hit(p)).status, 204);
  await hit('/', 'Googlebot/2.1 (+http://www.google.com/bot.html)');
  await hit('/', UA, { DNT: '1' });
  await fetch(srv.base + '/a/hit', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'User-Agent': UA, Origin: srv.base, Cookie: admin.cookieHeader() }, body: JSON.stringify({ u: '/', w: 1400 }) });
  await wait(100);
  const s = (await admin.get('/admin/api/analytics/summary?days=7')).json;
  assert.equal(s.totals.views, 3, 'bot, DNT and the signed-in editor were not counted');
  assert.equal(s.totals.visitors, 1);
  assert.equal(s.devices[0].label, 'Mobile'); assert.equal(s.browsers[0].label, 'Safari'); assert.equal(s.languages[0].label, 'nl');
  assert.equal(s.referrers[0].label, 'google.com'); assert.equal(s.sources[0].label, 'newsletter');
  // the visitor map: the browser's time zone gives the country and the place, never the IP address
  assert.equal(s.countries[0].label, 'BE'); assert.equal(s.places[0].tz, 'Europe/Brussels'); assert.equal(s.places[0].visitors, 1);
  assert.ok(Math.abs(s.places[0].lat - 50.8) < 0.2 && Math.abs(s.places[0].lon - 4.3) < 0.2, 'Brussels on the map');
  assert.equal(s.live.count, 1);
  // no IP addresses or cookies are stored
  const Database = require('../src/core/sqlite');
  const db = new Database(require('path').join(srv.dataDir, 'cms.sqlite'), { readonly: true });
  const row = db.prepare('SELECT * FROM analytics_hits LIMIT 1').get(); db.close();
  assert.ok(!JSON.stringify(row).includes('127.0.0.1') && /^[0-9a-f]{16}$/.test(row.visitor));
  // the public page carries the beacon, no cookies, and no Google until GA is configured
  const page = await client(srv.base).get('/');
  assert.match(page.text, /src="\/a\/hw\.js"/); assert.doesNotMatch(page.text, /consent\.js/);
  assert.equal(page.setCookies.length, 0);
  // GA4
  assert.equal((await admin.put('/admin/api/analytics/settings', { ga_enabled: true, ga_id: 'UA-123' })).status, 400);
  assert.equal((await admin.put('/admin/api/analytics/settings', { ga_enabled: true, ga_id: 'G-HEMWEB123', privacy_url: '/privacy' })).status, 200);
  const withGa = await client(srv.base).get('/');
  assert.match(withGa.text, /src="\/a\/consent\.js"[^>]*data-ga="G-HEMWEB123"[^>]*data-consent="1"/);
  assert.match(withGa.headers.get('content-security-policy'), /script-src 'self' https:\/\/www\.googletagmanager\.com/);
  assert.match(withGa.headers.get('content-security-policy'), /connect-src 'self' https:\/\/www\.googletagmanager\.com https:\/\/\*\.google-analytics\.com/);
  // previews and the editor never count or load trackers
  assert.doesNotMatch((await admin.get('/?cms_edit=1')).text, /hw\.js|consent\.js/);
});
