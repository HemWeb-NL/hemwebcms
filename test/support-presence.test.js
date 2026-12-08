'use strict';
// Live chat presence: opening the CMS does not make someone available for visitors. They are online only
// after switching it on themselves, and offline again when they switch it off or sign out.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { startServer, client, UA } = require('./helpers');

let srv, admin;
before(async () => {
  srv = await startServer();
  admin = client(srv.base); await admin.login();
  const form = (url, fields) => admin.req('POST', url, new URLSearchParams(fields).toString(), { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Hemweb-Screen': '1', Accept: 'text/html' });
  const f = await form('/admin/screen/support/settings', { enabled: '1', provider: 'bridge', handover: '1' });
  assert.ok(f.status < 400, f.text);
});
after(() => srv.stop());

const sock = (c) => new Promise((resolve, reject) => {
  const s = io(srv.base, { transports: ['websocket'], reconnection: false, extraHeaders: { Cookie: c.cookieHeader(), 'User-Agent': UA, Origin: srv.base } });
  const me = new Promise((r) => s.once('support:me', r));
  s.on('connect', () => resolve({ s, me })); s.on('connect_error', reject);
});
const emit = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));
const online = async () => (await client(srv.base).get('/support/config')).json.online;

test('entering the CMS does not put anyone online; switching it on and off does', async () => {
  const { s, me } = await sock(admin);
  assert.deepEqual(await me, { online: false, enabled: true });
  assert.equal(await online(), false);
  assert.deepEqual(await emit(s, 'support:online', { online: true }), { online: true });
  assert.equal(await online(), true);
  assert.deepEqual(await emit(s, 'support:online', { online: false }), { online: false });
  assert.equal(await online(), false);
  s.disconnect();
});

test('signing out makes someone offline again', async () => {
  const { s, me } = await sock(admin);
  await me;
  await emit(s, 'support:online', { online: true });
  assert.equal(await online(), true);
  assert.equal((await admin.post('/admin/api/auth/logout', {})).status, 200);
  assert.equal(await online(), false);
  s.disconnect();
  // signing in again does not switch it back on
  await admin.login();
  const again = await sock(admin);
  assert.equal((await again.me).online, false);
  assert.equal(await online(), false);
  again.s.disconnect();
});

test('the AI only (handover off): visitors never see a person online, also when someone is', async () => {
  const form = (url, fields) => admin.req('POST', url, new URLSearchParams(fields).toString(), { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Hemweb-Screen': '1', Accept: 'text/html' });
  assert.ok((await form('/admin/screen/support/settings', { enabled: '1', provider: 'bridge' })).status < 400);   // (no "handover": off)
  const { s, me } = await sock(admin);
  await me;
  await emit(s, 'support:online', { online: true });
  assert.equal(await online(), false, '/support/config');
  const visitor = client(srv.base);
  const start = await visitor.post('/support/start', { lang: 'en', page: '/' });
  assert.equal(start.status, 200);
  assert.equal(start.json.online, false, 'a new chat');
  const poll = await visitor.get(`/support/thread?thread=${start.json.thread}&token=${start.json.token}`);
  assert.equal(poll.status, 200, poll.text); assert.equal(poll.json.online, false, 'polling');
  await emit(s, 'support:online', { online: false });
  // a person again: handover on
  assert.ok((await form('/admin/screen/support/settings', { enabled: '1', provider: 'bridge', handover: '1' })).status < 400);
  s.disconnect();
});
