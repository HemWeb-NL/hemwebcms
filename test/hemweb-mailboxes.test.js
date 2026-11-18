'use strict';
// A HemWeb server: the setup wizard makes the owner's email addresses on the server's mail server (through the
// mailbox tool HemWeb installed), fills the CMS account with the first one and connects them all to webmail.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startServer, client, tmpDir } = require('./helpers');

test('setup wizard on a HemWeb server: email addresses on the mail server, account, webmail ready', async () => {
  const TOKEN = 'Setup-Token_mail-' + 'm'.repeat(24);
  const store = path.join(tmpDir('mailboxes'), 'store.json');
  const srv = await startServer({ ADMIN_EMAIL: '', ADMIN_PASSWORD: '', SETUP_TOKEN: TOKEN, HEMWEB_URL: 'http://127.0.0.1:9', HEMWEB_SITE_TOKEN: 'site-' + 'q'.repeat(24),
    SITE_LANG: 'nl', SITE_DOMAIN: 'bakkerij.test', OWNER_NAME: 'Jan Bakker', OWNER_EMAIL: 'jan@gmail.test', HEMWEB_NO_SEED: '1', HEMWEB_REPORTS: 'off', HEMWEB_WEBMAIL_NO_WATCH: '1',
    MAILBOX_TOOL: path.join(__dirname, 'fixtures', 'mailbox-tool.js'), MAILBOX_STORE: store, IMAP_HOST: '127.0.0.1', IMAP_PORT: '1143', PASSWORD_SALT: 'ab12'.repeat(8) });
  try {
    const owner = client(srv.base);
    const st = (await owner.get('/admin/api/setup/status')).json;
    assert.deepEqual(st.hemweb.mailboxes && st.hemweb.mailboxes.domain, 'bakkerij.test', 'the wizard asks for addresses on the site’s domain');
    assert.equal((await owner.get('/admin/api/auth/params')).json.salt, 'hemweb-cms|' + 'ab12'.repeat(8), 'the salt HemWeb made for this site');
    assert.ok(st.hemweb.mailboxes.reserved.includes('noreply'));
    await owner.post('/admin/api/setup/verify', { code: TOKEN });
    const finish = async (mailboxes, email = 'info@bakkerij.test') => owner.post('/admin/api/setup/finish', { code: TOKEN, admin: { name: 'Jan Bakker', email, hash: await owner.hash('Bakker-wachtwoord-1') },
      site: { name: 'Bakkerij Jan', language: 'nl' }, theme_preset: 'signal', content: 'empty', modules: {}, mail: { transport: 'log' }, shop: {}, analytics: {}, mailboxes });

    // mistakes are refused before anything is stored
    for (const [boxes, re] of [
      [[{ local: 'info', password: 'kort' }], /at least 10 characters/],
      [[{ local: 'noreply', password: 'Een-lang-wachtwoord-1' }], /used by the server itself/],
      [[{ local: 'in fo', password: 'Een-lang-wachtwoord-1' }], /not a valid email address/],
      [[{ local: 'info', password: 'Een-lang-wachtwoord-1' }, { local: 'INFO', password: 'Een-lang-wachtwoord-2' }], /appears twice/],
      [[{ local: 'refuse', password: 'Een-lang-wachtwoord-1' }], /refused/],
    ]) {
      const r = await finish(boxes);
      assert.notEqual(r.status, 200, JSON.stringify(boxes));
      assert.match(r.json.error, re);
    }
    assert.equal((await owner.get('/admin/api/setup/status')).json.needed, true, 'still not set up');

    const done = await finish([{ local: 'info', password: 'Brood-wachtwoord-123' }, { local: 'jan', password: 'Deeg-wachtwoord-4567' }]);
    assert.equal(done.status, 200, done.text);
    owner.csrf = done.json.csrf;
    const boxes = JSON.parse(fs.readFileSync(store, 'utf8'));
    assert.deepEqual(Object.keys(boxes).sort(), ['info@bakkerij.test', 'jan@bakkerij.test'], 'both mailboxes are on the mail server');
    assert.equal(boxes['jan@bakkerij.test'].password, 'Deeg-wachtwoord-4567');

    // the owner's account has the new address, and webmail has both mailboxes on the local mail server
    const me = (await owner.get('/admin/api/auth/me')).json;
    assert.equal((me.user || me).email, 'info@bakkerij.test');
    const acc = (await owner.get('/admin/api/webmail/accounts')).json;
    const list = acc.accounts || acc;
    assert.deepEqual(list.map((a) => a.email).sort(), ['info@bakkerij.test', 'jan@bakkerij.test']);
    const info = list.find((a) => a.email === 'info@bakkerij.test');
    assert.equal(info.imap_host, '127.0.0.1'); assert.equal(info.imap_port, 1143); assert.equal(info.imap_secure, false);
    assert.equal(info.smtp_mode, 'own'); assert.equal(info.smtp_security, 'none'); assert.equal(info.from_name, 'Jan Bakker');
    assert.ok(info.has_imap_pass && info.has_smtp_pass, 'the passwords are stored (encrypted)');
    const db = fs.readFileSync(path.join(srv.dataDir, 'cms.sqlite'));
    assert.ok(!db.includes(Buffer.from('Brood-wachtwoord-123')), 'not in plain text');
  } catch (e) { console.log(srv.log().slice(-3000)); throw e; } finally { await srv.stop(); }
});
