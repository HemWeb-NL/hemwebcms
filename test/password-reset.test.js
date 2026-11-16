'use strict';
// Forgotten password: a one-time link by e-mail, valid for an hour; the same answer for unknown addresses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, mockSmtp, wait } = require('./helpers');

test('forgotten password: e-mail link, new password, link used once, sessions ended', async () => {
  const smtp = await mockSmtp();
  const srv = await startServer();
  try {
    const admin = client(srv.base);
    await admin.login();
    assert.equal((await admin.put('/admin/api/mail/settings', { transport: 'smtp', host: 'localhost', port: smtp.port, security: 'none', from_email: 'cms@example.com', from_name: 'CMS' })).status, 200);
    const editor = (await admin.get('/admin/api/roles')).json;
    const role = (editor.roles || editor).find((r) => r.name === 'Editor');
    assert.equal((await admin.post('/admin/api/users', { email: 'ed@example.com', name: 'Ed', role_id: role.id, hash: await admin.hash('Old-password-123') })).status, 201);
    const old = client(srv.base);
    await old.login('ed@example.com', 'Old-password-123');

    const anon = client(srv.base);
    // unknown address: the same answer, no mail
    assert.deepEqual((await anon.post('/admin/api/auth/forgot', { email: 'nobody@example.com' })).json, { ok: true });
    assert.deepEqual((await anon.post('/admin/api/auth/forgot', { email: 'ED@example.com' })).json, { ok: true });
    await wait(() => smtp.messages.length >= 1, 5000);
    assert.equal(smtp.messages.length, 1);
    const raw = smtp.messages[0].raw.replace(/=\r?\n/g, '').replace(/=3D/g, '=');
    assert.match(smtp.messages[0].to.join(), /ed@example\.com/);
    const token = /#\/reset\?token=([A-Za-z0-9_-]{20,})/.exec(raw)[1];

    assert.equal((await anon.post('/admin/api/auth/reset', { token: 'wrong', hash: await anon.hash('New-password-123') })).status, 400);
    const r = await anon.post('/admin/api/auth/reset', { token, hash: await anon.hash('New-password-123') });
    assert.equal(r.status, 200);
    assert.equal(r.json.email, 'ed@example.com');
    // the link works once; the old password and the old sessions no longer work
    assert.equal((await anon.post('/admin/api/auth/reset', { token, hash: await anon.hash('Other-password-123') })).status, 400);
    assert.equal((await old.get('/admin/api/auth/me')).status, 401);
    await assert.rejects(client(srv.base).login('ed@example.com', 'Old-password-123'));
    await client(srv.base).login('ed@example.com', 'New-password-123');
  } finally {
    await srv.stop(); smtp.close();
  }
});
