'use strict';
// Webmail: when signing in to the mail server fails, the error says where it stopped and what that usually means,
// instead of imapflow's bare "Unexpected close" (stand-in IMAP servers that fail in different ways).
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const imap = require('../src/modules/webmail/imap');

// a stand-in mail server: behave(socket) decides what it does
function server(behave) {
  return new Promise((resolve) => {
    const s = net.createServer((c) => { c.on('error', () => {}); behave(c); });
    s.listen(0, '127.0.0.1', () => resolve({ port: s.address().port, close: () => new Promise((r) => s.close(r)) }));
  });
}
// an IMAP server that answers CAPABILITY and LOGIN
const imapLike = (greeting, login) => (c) => {
  c.write(greeting + '\r\n');
  c.on('data', (d) => {
    for (const l of String(d).split(/\r\n/).filter(Boolean)) {
      const [tag, cmd] = l.split(' ');
      if (/CAPABILITY/i.test(cmd)) c.write(`* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\n${tag} OK done\r\n`);
      else if (/LOGIN/i.test(cmd)) { if (login === 'close') c.destroy(); else c.write(`${tag} ${login}\r\n`); }
      else if (/LOGOUT/i.test(cmd)) { c.write(`* BYE\r\n${tag} OK\r\n`); c.end(); }
      else c.write(`${tag} BAD\r\n`);
    }
  });
};
const acct = (port, extra = {}) => ({ id: 'x' + port, imap_host: '127.0.0.1', imap_port: port, imap_secure: false, imap_user: 'info@hemweb.nl', imap_pass: '', ...extra });

test('a server that hangs up at once: the IP range, auto-ban or connection limit', async () => {
  const s = await server((c) => c.destroy());
  try {
    const d = await imap.diagnose(acct(s.port));
    assert.equal(d.ok, false);
    assert.match(d.conclusion, /hangs up as soon as webmail connects/);
    assert.match(d.conclusion, /127\.0\.0\.1 \(localhost\) does not allow IMAP/);
    assert.deepEqual(d.steps.map((x) => x[0]), ['✓', '✗']);
  } finally { await s.close(); }
});

test('nothing on the port, a port that expects TLS, a BYE and a non-IMAP server', async () => {
  const free = await server(() => {}); const port = free.port; await free.close();
  assert.match((await imap.diagnose(acct(port))).conclusion, /Nothing answers on 127\.0\.0\.1:\d+/);
  const silent = await server(() => {});
  try { assert.match((await imap.diagnose(acct(silent.port), { timeout: 3000 })).conclusion, /probably expects TLS/); } finally { await silent.close(); }
  const bye = await server((c) => { c.write('* BYE Too many connections from your IP\r\n'); c.end(); });
  try { assert.match((await imap.diagnose(acct(bye.port))).conclusion, /refuses the connection: "\* BYE Too many connections/); } finally { await bye.close(); }
  const smtp = await server((c) => c.write('220 mail.hemweb.nl ESMTP\r\n'));
  try { assert.match((await imap.diagnose(acct(smtp.port))).conclusion, /not an IMAP server .*220 mail\.hemweb\.nl ESMTP/); } finally { await smtp.close(); }
});

test('TLS switched on for a plain port', async () => {
  const s = await server(imapLike('* OK IMAPrev1', 'OK'));
  try { assert.match((await imap.diagnose(acct(s.port, { imap_secure: true }))).conclusion, /does not use TLS|does not greet/); } finally { await s.close(); }
});

test('the sign-in: refused, hung up, and fine', async () => {
  const no = await server(imapLike('* OK IMAPrev1', 'NO Invalid user name or password.'));
  try {
    const d = await imap.diagnose(acct(no.port));
    assert.match(d.conclusion, /does not accept the user name or password for info@hemweb\.nl/);
    assert.ok(d.steps.some((x) => /greeting: "\* OK IMAPrev1"/.test(x)));
    assert.ok(!JSON.stringify(d).includes('LOGIN'), 'the command (with the password) is not shown');
  } finally { await no.close(); }
  const hang = await server(imapLike('* OK IMAPrev1', 'close'));
  try { assert.match((await imap.diagnose(acct(hang.port))).conclusion, /hangs up when webmail signs in.*disabled/); } finally { await hang.close(); }
  const ok = await server(imapLike('* OK IMAPrev1', 'OK LOGIN completed'));
  try { const d = await imap.diagnose(acct(ok.port)); assert.equal(d.ok, true); assert.ok(d.steps.at(-1).includes('signed in')); } finally { await ok.close(); }
});

test('webmail shows where it connected and why it failed, not "Unexpected close"', async () => {
  const s = await server((c) => c.destroy());
  const warn = console.warn; const logged = []; console.warn = (m) => logged.push(m);
  try {
    await assert.rejects(imap.run(acct(s.port), null, async () => 'never'), (e) => {
      assert.equal(e.status, 502);
      assert.match(e.message, /^Could not sign in to the mail server \(127\.0\.0\.1:\d+, without encryption, as info@hemweb\.nl\): The mail server hangs up/);
      assert.ok(Array.isArray(e.steps) && e.steps.length === 2);
      return true;
    });
    assert.match(logged.join('\n'), /\[webmail\] sign-in to 127\.0\.0\.1:\d+, .* failed: .*\| ✓ connected \| ✗ the server hung up/);
  } finally { console.warn = warn; imap.drop('x' + s.port); await s.close(); }
});
