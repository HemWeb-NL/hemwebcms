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

// A site whose webmail has a mailbox on the server's own mail server that the mail server doesn't have (hemweb.nl after
// its move: info@ in webmail, not in hMailServer → "550 Unknown user"): the CMS makes it, and never changes one that is there.
test('webmail: a mailbox on this server is made on the mail server when it is missing; existing ones are left alone', async () => {
  const store = path.join(tmpDir('mailboxes'), 'store.json');
  fs.writeFileSync(store, JSON.stringify({ 'jan@bakkerij.test': { password: 'Jans-eigen-wachtwoord', at: 'x' } }));
  const env = { SITE_DOMAIN: 'bakkerij.test', HEMWEB_REPORTS: 'off', HEMWEB_WEBMAIL_NO_WATCH: '1', MAILBOX_TOOL: path.join(__dirname, 'fixtures', 'mailbox-tool.js'), MAILBOX_STORE: store };
  const boxes = () => JSON.parse(fs.readFileSync(store, 'utf8'));
  const local = (email, imap_pass) => ({ name: email, email, imap_host: '127.0.0.1', imap_port: 9, imap_secure: false, imap_user: email, imap_pass, smtp_mode: 'own', smtp_host: '127.0.0.1', smtp_port: 9, smtp_security: 'none' });
  let srv = await startServer(env);
  const dataDir = srv.dataDir;
  try {
    const admin = client(srv.base); await admin.login();
    // added in webmail by the admin: made on the mail server with its password
    const r = await admin.post('/admin/api/webmail/accounts', local('info@bakkerij.test', 'Brood-wachtwoord-123'));
    assert.equal(r.status, 201, r.text);
    assert.equal(boxes()['info@bakkerij.test']?.password, 'Brood-wachtwoord-123', 'info@ is on the mail server');
    // an existing mailbox keeps its own password, whatever webmail is given
    assert.equal((await admin.post('/admin/api/webmail/accounts', local('jan@bakkerij.test', 'Iets-anders-ingevuld'))).status, 201);
    assert.equal(boxes()['jan@bakkerij.test'].password, 'Jans-eigen-wachtwoord', 'jan@ was not changed');
    // other domains and the server's own addresses are not touched
    assert.equal((await admin.post('/admin/api/webmail/accounts', local('piet@elders.test', 'Piets-wachtwoord-1'))).status, 201);
    assert.equal((await admin.post('/admin/api/webmail/accounts', local('noreply@bakkerij.test', 'Noreply-wachtwoord-1'))).status, 201);
    assert.deepEqual(Object.keys(boxes()).sort(), ['info@bakkerij.test', 'jan@bakkerij.test']);
    // a short password for a mailbox that has to be made: refused with the reason
    const short = await admin.post('/admin/api/webmail/accounts', local('kort@bakkerij.test', 'kort'));
    assert.equal(short.status, 400); assert.match(short.json.error, /at least 10 characters/);
  } finally { await srv.stop(); }

  // gone from the mail server (or never there, like a site moved onto the server): made again at the next start
  const s = boxes(); delete s['info@bakkerij.test']; fs.writeFileSync(store, JSON.stringify(s));
  srv = await startServer(env, { dataDir });
  try {
    let made = null;
    for (let i = 0; i < 40 && !made; i++) { await new Promise((ok) => setTimeout(ok, 250)); made = boxes()['info@bakkerij.test']; }
    assert.equal(made?.password, 'Brood-wachtwoord-123', 'info@ made again at start, with the password webmail has');
    assert.equal(boxes()['jan@bakkerij.test'].password, 'Jans-eigen-wachtwoord');
  } finally { await srv.stop(); }
});
