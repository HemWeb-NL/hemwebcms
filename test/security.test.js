'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { io } = require('socket.io-client');
const { startServer, client, ADMIN, UA } = require('./helpers');

let srv;
before(async () => { srv = await startServer({ HEMWEB_NO_SEED: '' }); });
after(() => srv.stop());

test('security headers are set on site and admin', async () => {
  for (const url of ['/', '/admin/']) {
    const r = await client(srv.base).get(url);
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'.*frame-ancestors 'self'.*object-src 'none'/);
    assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(!r.headers.get('x-powered-by'));
  }
});

test('passwords: server refuses plaintext, stores scrypt(pepper(client hash)) with a per-user salt', async () => {
  const c = client(srv.base);
  const plain = await c.post('/admin/api/auth/login', { email: ADMIN.email, hash: ADMIN.password });
  assert.equal(plain.status, 401);
  await c.login();
  const Database = require('../src/core/sqlite');
  const db = new Database(path.join(srv.dataDir, 'cms.sqlite'), { readonly: true });
  const u = db.prepare('SELECT pass_hash, pass_salt FROM users WHERE email = ?').get(ADMIN.email);
  db.close();
  const clientHash = await c.hash(ADMIN.password);
  assert.match(u.pass_hash, /^scrypt\$32768\$8\$1\$/);
  assert.ok(!u.pass_hash.includes(clientHash) && u.pass_salt.length === 32);
});

test('login: generic error, throttling, new HttpOnly SameSite=Strict session cookie each time', async () => {
  const c = client(srv.base);
  const bad = await c.post('/admin/api/auth/login', { email: 'nobody@example.com', hash: 'a'.repeat(64) });
  assert.equal(bad.status, 401);
  assert.equal(bad.json.error, 'Email address or password is incorrect');
  const r1 = await c.login();
  const cookie = r1.setCookies.find(s => s.startsWith('hw_sid='));
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/);
  const first = c.jar.hw_sid;
  await c.login(); // signing in again (session fixation protection): a different token
  assert.notEqual(c.jar.hw_sid, first);
  // the replaced session is gone
  const old = client(srv.base); old.jar.hw_sid = first;
  assert.equal((await old.get('/admin/api/auth/me')).status, 401);
  // throttle: 8 failures for an address block further tries
  const t = client(srv.base);
  for (let i = 0; i < 8; i++) await t.post('/admin/api/auth/login', { email: 'victim@example.com', hash: 'b'.repeat(64) });
  assert.equal((await t.post('/admin/api/auth/login', { email: 'victim@example.com', hash: 'b'.repeat(64) })).status, 429);
});

test('CSRF token required for state-changing requests', async () => {
  const c = client(srv.base); await c.login();
  const token = c.csrf;
  c.csrf = null;
  const no = await c.post('/admin/api/pages', { title: 'x' });
  assert.equal(no.status, 403);
  const wrong = await c.post('/admin/api/pages', { title: 'x' }, { 'X-CSRF-Token': 'nope' });
  assert.equal(wrong.status, 403);
  c.csrf = token;
  assert.equal((await c.post('/admin/api/pages', { title: 'CSRF ok' })).status, 201);
});

test('cross-site requests are blocked by the origin check (even without a session)', async () => {
  const c = client(srv.base); await c.login();
  const r = await c.post('/admin/api/pages', { title: 'evil' }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  const login = await client(srv.base).post('/admin/api/auth/login', { email: ADMIN.email, hash: 'c'.repeat(64) }, { Origin: 'https://evil.example' });
  assert.equal(login.status, 403);
});

test('session hijacking: a stolen cookie from another browser is rejected and destroyed', async () => {
  const c = client(srv.base); await c.login();
  const thief = client(srv.base, { ua: 'Mozilla/5.0 (Windows NT 10.0) Attacker' });
  thief.jar.hw_sid = c.jar.hw_sid;
  assert.equal((await thief.get('/admin/api/auth/me')).status, 401);
  // the session was destroyed, so the real user has to sign in again
  assert.equal((await c.get('/admin/api/auth/me')).status, 401);
  await c.login();
  const log = (await c.get('/admin/api/security-log')).json.log;
  assert.ok(log.some(l => l.event === 'session_rejected_browser_mismatch'));
});

test('sessions: list, revoke others, logout', async () => {
  const a = client(srv.base); await a.login();
  const b = client(srv.base); await b.login();
  const list = (await a.get('/admin/api/me/sessions')).json.sessions;
  assert.ok(list.length >= 2 && list.filter(s => s.current).length === 1);
  const r = await a.post('/admin/api/me/sessions/revoke-others');
  assert.ok(r.json.revoked >= 1);
  assert.equal((await b.get('/admin/api/auth/me')).status, 401);
  assert.equal((await a.post('/admin/api/auth/logout')).status, 200);
  assert.equal((await a.get('/admin/api/auth/me')).status, 401);
});

test('RBAC: an Editor can edit pages but not manage users, mail or shop settings', async () => {
  const admin = client(srv.base); await admin.login();
  const roles = (await admin.get('/admin/api/roles')).json.roles;
  const editor = roles.find(r => r.name === 'Editor');
  assert.ok(editor.permissions.includes('pages.edit'));
  const created = await admin.post('/admin/api/users', { email: 'ed@example.com', name: 'Ed', role_id: editor.id, hash: await admin.hash('Editor-pass-123') });
  assert.equal(created.status, 201);
  const ed = client(srv.base); await ed.login('ed@example.com', 'Editor-pass-123');
  assert.equal((await ed.get('/admin/api/pages')).status, 200);
  assert.equal((await ed.post('/admin/api/pages', { title: 'By editor' })).status, 201);
  for (const u of ['/admin/api/users', '/admin/api/mail/settings', '/admin/api/shop/settings', '/admin/api/auth-settings', '/admin/api/system'])
    assert.equal((await ed.get(u)).status, 403, u);
  // the last administrator cannot be removed or demoted
  const me = (await admin.get('/admin/api/auth/me')).json.user;
  assert.equal((await admin.put('/admin/api/users/' + me.id, { role_id: editor.id })).status, 400);
});

test('websocket: requires a valid session and the same origin', async () => {
  const c = client(srv.base); await c.login();
  const tryConnect = (opts) => new Promise((resolve) => {
    const s = io(srv.base, { transports: ['websocket'], reconnection: false, ...opts });
    s.on('connect', () => { s.close(); resolve('ok'); });
    s.on('connect_error', (e) => { s.close(); resolve(e.message); });
  });
  assert.equal(await tryConnect({ extraHeaders: { 'User-Agent': UA } }), 'unauthorized');
  assert.equal(await tryConnect({ extraHeaders: { Cookie: c.cookieHeader(), 'User-Agent': UA, Origin: 'https://evil.example' } }), 'forbidden origin');
  assert.equal(await tryConnect({ extraHeaders: { Cookie: c.cookieHeader(), 'User-Agent': UA, Origin: srv.base } }), 'ok');
});

test('API keys are encrypted at rest', async () => {
  const c = client(srv.base); await c.login();
  const key = 'test_abcdefghijklmnopqrstuvwxyz1234';
  assert.equal((await c.put('/admin/api/shop/settings', { test_key: key })).status, 200);
  const view = (await c.get('/admin/api/shop/settings')).json.settings;
  assert.equal(view.test_key, ''); assert.ok(view.test_key_set);
  const Database = require('../src/core/sqlite');
  const db = new Database(path.join(srv.dataDir, 'cms.sqlite'), { readonly: true });
  const raw = db.prepare("SELECT value FROM settings WHERE key = 'shop'").get().value;
  db.close();
  assert.ok(!raw.includes(key) && raw.includes('v1:'));
});

test('rich text is sanitised (no scripts or event handlers)', async () => {
  const c = client(srv.base); await c.login();
  const p = (await c.post('/admin/api/pages', { title: 'XSS test' })).json.page;
  await c.put(`/admin/api/pages/${p.id}/draft`, { blocks: [{ type: 'richtext', data: { html: '<p onclick="x()">Hi<script>alert(1)</script><a href="javascript:alert(1)">l</a><img src=x onerror=alert(1)></p>' } }] });
  const page = (await c.get('/admin/api/pages/' + p.id)).json.page;
  const html = page.draft[0].data.html;
  assert.ok(!/script|onclick|onerror|javascript:|<img/i.test(html), html);
});
