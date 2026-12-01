'use strict';
// In production the CMS hides the text of a server error ("Something went wrong"), but webmail's own messages are
// written for the user and must come through: without them a mailbox that can't connect says nothing about why.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { startServer, client } = require('./helpers');

let srv, admin;
before(async () => { srv = await startServer({ NODE_ENV: 'production', HEMWEB_WEBMAIL_NO_WATCH: '1' }); admin = client(srv.base); await admin.login(); });
after(async () => { await srv.stop(); });

test('production: why a mailbox can\'t connect is shown, not "Something went wrong"', async () => {
  const port = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });   // nothing listens here
  const r = await admin.post('/admin/api/webmail/accounts/test', { name: 'Info', email: 'info@example.test', imap_host: '127.0.0.1', imap_port: port, imap_secure: false, imap_user: 'info@example.test', imap_pass: 'x', check_smtp: false });
  assert.equal(r.status, 502);
  assert.match(r.json.error, /Could not sign in to the mail server \(127\.0\.0\.1:\d+, without encryption, as info@example\.test\): Nothing answers on 127\.0\.0\.1:\d+/);
});
