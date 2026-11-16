'use strict';
// The CMS in English and Dutch: the admin dictionary, each user's own language, Dutch website texts,
// Dutch form errors, and a Dutch install (example site, emails, contact form).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, wait } = require('./helpers');
const ui = require('../src/core/ui-i18n');

test('translator: words, sentences with values, HTML and block data', () => {
  assert.equal(ui.t('nl', 'Add to cart'), 'In winkelwagen');
  assert.equal(ui.t('en', 'Add to cart'), 'Add to cart');
  assert.equal(ui.t('nl', 'Go to {}', 2), 'Ga naar 2');
  assert.equal(ui.tr('nl', 'Delete “Team”? Menu items pointing to it are removed too.'), '‘Team’ verwijderen? Menu-items die ernaar verwijzen, worden ook verwijderd.');
  assert.equal(ui.html('nl', '<p>Thank you, {{customer.name}}!</p>'), '<p>Bedankt, {{customer.name}}!</p>');
  assert.deepEqual(ui.deep('nl', { title: 'What we do', button: { label: 'Read more', url: '/shop' } }), { title: 'Wat we doen', button: { label: 'Lees meer', url: '/shop' } });
  assert.equal(ui.tr('nl', 'My own text'), 'My own text', 'unknown text stays as it is');
  // every Dutch entry keeps the {{variables}} and {} of its English text
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'i18n', 'nl.json'), 'utf8'));
  for (const [en, nl] of Object.entries({ ...d.ui, ...d.content })) {
    assert.deepEqual((nl.match(/\{\{[^}]+\}\}/g) || []).sort(), (en.match(/\{\{[^}]+\}\}/g) || []).sort(), en);
    assert.equal((nl.match(/\{\}/g) || []).length, (en.match(/\{\}/g) || []).length, en);
  }
});

test('admin: Dutch dictionary served, each user picks the CMS language', async () => {
  const srv = await startServer();
  try {
    const admin = client(srv.base); await admin.login();
    const js = await client(srv.base).get('/admin/i18n.js');
    assert.equal(js.status, 200); assert.match(js.text, /^window\.HEMWEB_I18N=/); assert.match(js.text, /"Instellingen"/);
    assert.doesNotMatch(js.text, /<\/script/i);
    const shell = (await client(srv.base).get('/admin/')).text;
    assert.ok(shell.indexOf('/admin/i18n.js') < shell.indexOf('/admin/assets/admin.js'), 'dictionary loads before the admin');
    assert.equal((await admin.get('/admin/api/bootstrap')).json.user.ui_lang, '');
    assert.equal((await admin.put('/admin/api/auth/language', { lang: 'nl' })).status, 200);
    assert.equal((await admin.get('/admin/api/bootstrap')).json.user.ui_lang, 'nl');
    await admin.put('/admin/api/auth/language', { lang: 'xx' });
    assert.equal((await admin.get('/admin/api/auth/me')).json.user.ui_lang, '', 'unknown languages are ignored');
  } finally { await srv.stop(); }
});

test('a Dutch install: Dutch example site, website texts, form errors, emails and contact form', async () => {
  const srv = await startServer({ ADMIN_EMAIL: '', ADMIN_PASSWORD: '' });
  try {
    const anon = client(srv.base);
    const code = fs.readFileSync(path.join(srv.dataDir, 'setup-code.txt'), 'utf8').trim();
    const done = await anon.post('/admin/api/setup/finish', { code, admin: { name: 'Eigenaar', email: 'eigenaar@example.com', hash: await anon.hash('Eigen-wachtwoord-77') },
      site: { name: 'Bakkerij Bol', language: 'nl', email: 'hallo@bakkerijbol.nl', phone: '015 765 43 21', address: 'Oude Delft 10, 2611 BB Delft' },
      content: 'example', modules: {}, mail: { transport: 'log' }, shop: {}, analytics: {} });
    assert.equal(done.status, 200, done.text);
    anon.csrf = done.json.csrf;
    const visitor = client(srv.base);
    const home = (await visitor.get('/')).text;
    assert.match(home, /<html lang="nl">/);
    assert.match(home, /Webapplicaties op maat die gewoon werken/, 'example content in Dutch');
    assert.match(home, /href="\/over-ons"/); assert.match(home, /href="\/diensten\/hosting"/);
    assert.match(home, />Naar de inhoud</); assert.match(home, /Gerealiseerd door HemWeb/);
    assert.match(home, /In winkelwagen/);
    assert.equal((await visitor.get('/over-ons/werkwijze')).status, 200);
    const contact = (await visitor.get('/contact')).text;
    assert.match(contact, /Stuur ons een bericht/); assert.match(contact, />Naam</); assert.match(contact, /Toon de kaart/); assert.match(contact, /Openingstijden|Telefoon/);
    assert.match(contact, /name="_lang" value="nl"/);
    const nf = await visitor.get('/bestaat-niet');
    assert.equal(nf.status, 404); assert.match(nf.text, /Deze pagina bestaat niet/);
    assert.match((await visitor.get('/cart')).text, /Je winkelwagen/);
    // form errors in the page's language
    const t = /name="_t" value="([^"]+)"/.exec(contact)[1];
    await wait(2700);
    const r = await visitor.post('/forms/contact', { _t: t, _lang: 'nl', name: '', email: 'x' });
    assert.equal(r.status, 400); assert.equal(r.json.error, 'Controleer de gemarkeerde velden.'); assert.equal(r.json.fields.name, 'Dit veld is verplicht');
    // CMS-made emails and the contact form are Dutch, and stay editable
    const tpl = (await anon.get('/admin/api/mail/templates')).json.templates;
    assert.equal(tpl.find(x => x.key === 'order_paid').subject, 'Bedankt voor je bestelling {{order.number}}');
    const form = (await anon.get('/admin/api/forms')).json.forms.find(f => f.key === 'contact');
    const full = (await anon.get('/admin/api/forms/' + form.id)).json.form;
    assert.equal(full.fields.find(f => f.name === 'message').label, 'Bericht');
    assert.match(full.settings.success_message, /^Bedankt!/);
  } finally { await srv.stop(); }
});
