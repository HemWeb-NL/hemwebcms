'use strict';
// Signing in from a new device (10 Dec 2026, src/modules/users/devices.js): a password sign-in from a browser the
// account has not used needs the button in an e-mail; known devices sign in as before; the link works once and for 15
// minutes; "this wasn't me" blocks it; the check is off while no SMTP server is set up.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { startServer, client, mockSmtp, wait } = require('./helpers');

let srv, smtp, admin, edId;
const ED = { email: 'ed@xms-devices.nl', password: 'Ed-password-12345' };
const JO = { email: 'jo@xms-devices.nl', password: 'Jo-password-12345' };
const KIM = { email: 'kim@xms-devices.nl', password: 'Kim-password-12345' };
const PANEL = '/admin/api/module-settings/users/new-device';
const raw = (m) => m.raw.replace(/=\r?\n/g, '').replace(/=3D/g, '=');
const tokenIn = (m) => (/#\/device\?token=([A-Za-z0-9_-]{20,})/.exec(raw(m)) || [])[1];
const sql = (q, ...a) => { const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(path.join(srv.dataDir, 'cms.sqlite')); try { return d.prepare(q).run(...a); } finally { d.close(); } };
const hasDev = (c, id) => Object.keys(c.jar).includes(`hw_dev_${id}`);
async function signIn(c, who) { const r = await c.post('/admin/api/auth/login', { email: who.email, hash: await c.hash(who.password) }); if (r.json && r.json.csrf) c.csrf = r.json.csrf; return r; }
async function mailFor(n) { await wait(() => smtp.messages.length >= n, 5000); return smtp.messages[n - 1]; }

before(async () => {
  smtp = await mockSmtp();
  srv = await startServer();
  admin = client(srv.base); await admin.login();
  const roles = (await admin.get('/admin/api/roles')).json.roles;
  const editor = roles.find((r) => r.name === 'Editor') || roles.find((r) => !r.system);
  let r = await admin.post('/admin/api/users', { email: ED.email, name: 'Ed', role_id: editor.id, hash: await admin.hash(ED.password) });
  assert.equal(r.status, 201, r.text); edId = r.json.id;
  for (const u of [JO, KIM]) {
    r = await admin.post('/admin/api/users', { email: u.email, name: u.email.split('@')[0], role_id: editor.id, hash: await admin.hash(u.password) });
    assert.equal(r.status, 201, r.text);
  }
});
after(async () => { await srv.stop(); smtp.close(); });

test('new device: off while no SMTP server is set up (and said so in the admin)', async () => {
  const c = client(srv.base);
  const r = await signIn(c, ED);
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.csrf);
  assert.ok(hasDev(c, edId), 'the browser is remembered for later');
  const list = await admin.get('/admin/api/users/devices');
  assert.equal(list.json.check.active, false);
  assert.equal(list.json.check.reason, 'setting', 'off by default');
  assert.ok(list.json.devices.some((x) => x.email === ED.email));
  const panel = async () => (await admin.get('/admin/api/module-settings?place=settings')).json.panels.find((x) => x.module === 'users' && x.id === 'new-device');
  const p = await panel();
  assert.ok(p, 'Settings has the panel');
  assert.equal(p.values.device_check, false, 'off by default');
  assert.match(JSON.stringify(p.fields), /off by default/);
  // switched on, but no mail server: still off, and the admin says why
  assert.equal((await admin.put(PANEL, { device_check: true })).status, 200);
  assert.equal((await admin.get('/admin/api/users/devices')).json.check.reason, 'smtp');
  assert.match(JSON.stringify((await panel()).fields), /no SMTP server/);
  assert.equal((await admin.put(PANEL, { device_check: false })).status, 200);
});

test('new device: needs the e-mail; the waiting browser continues when it is confirmed elsewhere; the link works once', async () => {
  assert.equal((await admin.put('/admin/api/mail/settings', { transport: 'smtp', host: 'localhost', port: smtp.port, security: 'none', from_email: 'cms@example.com', from_name: 'CMS' })).status, 200);
  // off by default (10 Dec 2026), also with a mail server: nobody is asked until an administrator switches it on
  assert.equal((await admin.get('/admin/api/users/devices')).json.check.active, false);
  assert.equal((await admin.get('/admin/api/users/devices')).json.check.reason, 'setting');
  const nobody = await signIn(client(srv.base, { ua: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0' }), ED);
  assert.equal(nobody.status, 200, 'off: signed in without an e-mail');
  assert.equal((await admin.put(PANEL, { device_check: true })).status, 200);
  assert.equal((await admin.get('/admin/api/users/devices')).json.check.active, true);
  const laptop = client(srv.base, { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36' });
  const n = smtp.messages.length;
  const r = await signIn(laptop, ED);
  assert.equal(r.status, 202, r.text);
  assert.equal(r.json.device_check, true);
  assert.equal(r.json.email, 'e***@xms-devices.nl');
  assert.equal(r.json.csrf, undefined, 'no session yet');
  assert.equal((await laptop.get('/admin/api/auth/me')).status, 401);
  const m = await mailFor(n + 1);
  assert.match(m.to.join(), /ed@xms-devices\.nl/);
  assert.match(raw(m), /Continue signing in/);
  assert.match(raw(m), /Chrome on Windows/);
  assert.match(raw(m), /deny=1/, 'the "this wasn\'t me" link');
  const token = tokenIn(m);
  assert.ok(token);
  assert.deepEqual((await laptop.post('/admin/api/auth/device/wait', {})).json, { waiting: true });
  // another browser cannot take over the waiting sign-in
  const ua = laptop.ua; laptop.ua = 'Something else'; assert.equal((await laptop.post('/admin/api/auth/device/wait', {})).status, 410); laptop.ua = ua;
  assert.equal((await laptop.post('/admin/api/auth/device/wait', {})).json.waiting, true, 'still waiting in its own browser');

  // the phone: what is asking, then confirm
  const phone = client(srv.base, { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1' });
  assert.equal((await phone.post('/admin/api/auth/device/info', { token: 'x'.repeat(43) })).status, 400);
  const info = await phone.post('/admin/api/auth/device/info', { token });
  assert.equal(info.status, 200, info.text);
  assert.equal(info.json.status, 'pending'); assert.equal(info.json.device, 'Chrome on Windows'); assert.equal(info.json.same_browser, false);
  const ok = await phone.post('/admin/api/auth/device/approve', { token });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(ok.json, { ok: true, approved: true });
  assert.equal((await phone.get('/admin/api/auth/me')).status, 401, 'the phone is not signed in by it');
  // the waiting browser gets the session and becomes a known device
  const w = await laptop.post('/admin/api/auth/device/wait', {});
  assert.equal(w.status, 200, w.text);
  assert.ok(w.json.csrf); laptop.csrf = w.json.csrf;
  assert.equal((await laptop.get('/admin/api/auth/me')).json.user.email, ED.email);
  assert.ok(hasDev(laptop, edId));
  // used: the link and the waiting page do nothing any more
  assert.equal((await phone.post('/admin/api/auth/device/approve', { token })).status, 400);
  assert.equal((await phone.post('/admin/api/auth/device/info', { token })).json.status, 'used');
  // a known device signs in as before, without an e-mail
  const before = smtp.messages.length;
  assert.equal((await laptop.post('/admin/api/auth/logout', {})).status, 200);
  const again = await signIn(laptop, ED);
  assert.equal(again.status, 200, again.text);
  assert.ok(again.json.csrf);
  assert.equal(smtp.messages.length, before, 'no mail for a known device');
  // a forged device cookie is a new device
  const forged = client(srv.base); forged.jar[`hw_dev_${edId}`] = laptop.jar[`hw_dev_${edId}`].replace(/.$/, (ch) => (ch === 'A' ? 'B' : 'A'));
  assert.equal((await signIn(forged, ED)).status, 202);
  // the security log
  const log = (await admin.get('/admin/api/security-log')).json.log.map((l) => l.event);
  for (const e of ['login_device_check', 'login_device_approved', 'login_device_added']) assert.ok(log.includes(e), e);
});

test('new device: confirmed in the browser that asked signs in right there', async () => {
  const c = client(srv.base);
  const n = smtp.messages.length;
  assert.equal((await signIn(c, ED)).status, 202);
  const token = tokenIn(await mailFor(n + 1));
  assert.equal((await c.post('/admin/api/auth/device/info', { token })).json.same_browser, true);
  const r = await c.post('/admin/api/auth/device/approve', { token });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.signed_in, true); assert.ok(r.json.csrf);
  assert.equal((await c.get('/admin/api/auth/me')).status, 200);
  assert.ok(hasDev(c, edId));
});

test('new device: an expired link fails, and so does its waiting page', async () => {
  const c = client(srv.base);
  const n = smtp.messages.length;
  assert.equal((await signIn(c, ED)).status, 202);
  const token = tokenIn(await mailFor(n + 1));
  sql("UPDATE login_approvals SET expires_ms = ? WHERE status = 'pending'", Date.now() - 1000);
  assert.equal((await c.post('/admin/api/auth/device/info', { token })).json.status, 'expired');
  const r = await client(srv.base).post('/admin/api/auth/device/approve', { token });
  assert.equal(r.status, 400); assert.match(r.json.error, /expired or was already used/);
  assert.equal((await c.post('/admin/api/auth/device/wait', {})).status, 410);
  assert.equal((await c.get('/admin/api/auth/me')).status, 401);
});

test('new device: "this wasn\'t me" blocks the attempt and this network for a while', async () => {
  const c = client(srv.base);
  const n = smtp.messages.length;
  assert.equal((await signIn(c, JO)).status, 202);
  const token = tokenIn(await mailFor(n + 1));
  const d = await client(srv.base).post('/admin/api/auth/device/deny', { token });
  assert.equal(d.status, 200, d.text);
  const w = await c.post('/admin/api/auth/device/wait', {});
  assert.equal(w.status, 403); assert.equal(w.json.denied, true);
  assert.equal((await client(srv.base).post('/admin/api/auth/device/approve', { token })).status, 400, 'cannot be confirmed afterwards');
  const again = await signIn(client(srv.base), JO);
  assert.equal(again.status, 403, again.text);
  assert.ok((await admin.get('/admin/api/security-log')).json.log.some((l) => l.event === 'login_device_denied'));
});

test('new device: switched off, nobody is asked; a forgotten device needs the e-mail again', async () => {
  assert.equal((await admin.put(PANEL, { device_check: false })).status, 200);
  assert.equal((await admin.get('/admin/api/users/devices')).json.check.reason, 'setting');
  const c = client(srv.base);
  assert.equal((await signIn(c, ED)).status, 200, 'off: signed in at once');
  assert.ok(hasDev(c, edId), 'and remembered');
  assert.equal((await admin.put(PANEL, { device_check: true })).status, 200);
  assert.equal((await admin.get('/admin/api/users/devices')).json.check.active, true);
  assert.equal((await c.post('/admin/api/auth/logout', {})).status, 200);
  assert.equal((await signIn(c, ED)).status, 200, 'a known device');
  const id = Math.max(...(await admin.get('/admin/api/users/devices')).json.devices.filter((x) => x.user_id === edId).map((x) => x.id));
  assert.equal((await admin.del('/admin/api/users/devices/' + id)).status, 200);
  assert.ok((await admin.get('/admin/api/security-log')).json.log.some((l) => l.event === 'device_forgotten'));
  assert.equal((await c.post('/admin/api/auth/logout', {})).status, 200);
  assert.equal((await signIn(c, ED)).status, 202, 'forgotten: the e-mail again');
});

test('new device: at most 5 e-mails per account in 15 minutes', async () => {
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await signIn(client(srv.base), KIM)).status);
  assert.deepEqual(codes, [202, 202, 202, 202, 202, 429]);
});

test('new device: sites that had it on by default are switched off once (users_004); other login settings stay', () => {
  const { migrationOff } = require('../src/modules/users/devices');
  const rows = { login_security: JSON.stringify({ device_check: true, keep: 1 }) };
  const d = { prepare: (sql) => ({
    get: () => (rows.login_security === undefined ? undefined : { value: rows.login_security }),
    run: (v) => { assert.match(sql, /^UPDATE settings/); rows.login_security = v; },
  }) };
  migrationOff.up(d);
  assert.deepEqual(JSON.parse(rows.login_security), { keep: 1 });
  delete rows.login_security;
  migrationOff.up(d);   // a site that never saved the setting: nothing to do
  assert.equal(rows.login_security, undefined);
});
