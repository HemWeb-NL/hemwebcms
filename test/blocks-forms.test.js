'use strict';
// 1.5: contact details from the settings, map, packages, product options, forms, link picker data, theme editor.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, wait } = require('./helpers');

let srv, admin;
before(async () => { srv = await startServer(); admin = client(srv.base); await admin.login(); });
after(() => srv.stop());

const tokenOf = (html, key = 'contact') => {
  const form = html.slice(html.indexOf(`action="/forms/${key}"`));
  return (/name="_t" value="([^"]+)"/.exec(form) || [])[1];
};

test('footer and contact page use the contact details from the settings; footer credit links to hemweb.nl', async () => {
  const s = (await admin.get('/admin/api/settings')).json.site;
  const put = await admin.put('/admin/api/settings', { ...s, email: 'info@bakkerij.nl', phone: '015 123 45 67', address: 'Markt 1\n2611 GP Delft', hours: 'Mon–Fri 9:00–17:00', company_id: '12345678' });
  assert.equal(put.status, 200, put.text);
  const home = (await client(srv.base).get('/')).text;
  const foot = home.slice(home.indexOf('<footer'));
  assert.match(foot, /mailto:info@bakkerij\.nl/);
  assert.match(foot, /href="tel:0151234567"/);
  assert.match(foot, /Markt 1<br>2611 GP Delft/);
  assert.doesNotMatch(home, /example\.com|Example street/);
  assert.match(foot, /<a class="made-by" href="https:\/\/hemweb\.nl"[^>]*>Realized by HemWeb<\/a>/);
  assert.doesNotMatch(foot, /Built with/);
  const contact = await client(srv.base).get('/contact');
  assert.match(contact.text, /mailto:info@bakkerij\.nl/);
  assert.match(contact.text, /Mon–Fri 9:00–17:00/);
  assert.match(contact.text, /action="\/forms\/contact"/, 'contact form on the contact page');
  // the map only contacts Google after a click
  assert.match(contact.text, /class="b-map__gate" data-map-src="https:\/\/maps\.google\.com\/maps\?q=Markt%201%0A2611%20GP%20Delft/);
  assert.doesNotMatch(contact.text, /<iframe[^>]+maps\.google/);
  assert.match(contact.headers.get('content-security-policy'), /frame-src 'self'[^;]*https:\/\/maps\.google\.com/);
});

test('the contact form: validation, spam protection, stored, mailed, exported', async () => {
  const visitor = client(srv.base);
  let html = (await visitor.get('/contact')).text;
  let t = tokenOf(html);
  assert.ok(t, 'signed time stamp in the form');
  const good = { _t: t, name: 'Sanne', email: 'sanne@example.org', phone: '', subject: 'A quote', message: '=HYPERLINK("x")\nPlease call me', privacy: 'yes' };
  // too fast: a bot
  let r = await visitor.post('/forms/contact', good);
  assert.equal(r.status, 400); assert.match(r.json.error, /quick/);
  await wait(2700);
  // missing fields and a wrong choice are reported per field
  r = await visitor.post('/forms/contact', { _t: t, name: '', email: 'nope', subject: 'Hack', message: '', privacy: '' });
  assert.equal(r.status, 400);
  assert.deepEqual(Object.keys(r.json.fields).sort(), ['email', 'message', 'name', 'privacy', 'subject']);
  // forged token and the hidden field: looks fine to the bot, nothing stored
  assert.equal((await visitor.post('/forms/contact', { ...good, _t: '1794000000000.forged' })).status, 200);
  assert.equal((await visitor.post('/forms/contact', { ...good, website_url: 'http://spam' })).status, 200);
  // a real message
  r = await visitor.post('/forms/contact', good, { Referer: srv.base + '/contact' });
  assert.equal(r.status, 200, r.text); assert.match(r.json.message, /Thank you/);
  // sent from another site: refused (CSRF)
  assert.equal((await client(srv.base).post('/forms/contact', good, { Origin: 'https://evil.example' })).status, 403);
  const forms = (await admin.get('/admin/api/forms')).json.forms;
  const f = forms.find(x => x.key === 'contact');
  assert.equal(f.total, 1); assert.equal(f.unread, 1);
  const subs = (await admin.get(`/admin/api/forms/${f.id}/submissions`)).json.submissions;
  assert.equal(subs[0].data.name, 'Sanne'); assert.equal(subs[0].data.privacy, true); assert.equal(subs[0].page, '/contact');
  assert.equal((await admin.put(`/admin/api/forms/${f.id}/submissions/${subs[0].id}`, { status: 'read' })).status, 200);
  // notification to the owner (reply-to the visitor) and a confirmation to the visitor
  await wait(300);
  const log = (await admin.get('/admin/api/mail/log')).json;
  const entries = log.log || log.entries || log.mails || [];
  assert.ok(entries.some(m => m.template_key === 'form_notification'), JSON.stringify(entries.map(m => m.template_key)));
  assert.ok(entries.some(m => m.template_key === 'form_confirmation' && m.to_email === 'sanne@example.org'));
  // CSV: formulas are neutralised
  const csv = await admin.get(`/admin/api/forms/${f.id}/export.csv`);
  assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.text, /"'=HYPERLINK\(""x""\)/);
  // visitors cannot read submissions
  assert.equal((await visitor.get(`/admin/api/forms/${f.id}/submissions`)).status, 401);
});

test('form builder: new form, fields normalised, placed with the Form block, without JavaScript too', async () => {
  const created = await admin.post('/admin/api/forms', { name: 'Quote request' });
  assert.equal(created.status, 201, created.text);
  const id = created.json.form.id;
  const saved = await admin.put(`/admin/api/forms/${id}`, { name: 'Quote request', fields: [
    { label: 'Your name', type: 'text', required: true }, { label: 'Your name', type: 'text' }, { label: 'Budget', type: 'radio', options: 'Small\nLarge', required: true },
    { label: 'Services', type: 'checkboxes', options: 'Design\nHosting' }, { label: 'Evil', type: '<script>' },
  ], settings: { submit_label: 'Request a quote', redirect: '//evil.example', notify: false, store: true } });
  assert.equal(saved.status, 200, saved.text);
  const fields = saved.json.form.fields;
  assert.deepEqual(fields.map(x => x.name), ['your_name', 'your_name_2', 'budget', 'services', 'evil']);
  assert.equal(fields[4].type, 'text'); assert.equal(saved.json.form.settings.redirect, '');
  // put it on a new page with the Form block
  const page = (await admin.post('/admin/api/pages', { title: 'Quote' })).json.page;
  const p = (await admin.get('/admin/api/pages/' + page.id)).json.page;
  await admin.put(`/admin/api/pages/${page.id}/draft`, { rev: p.draft_rev, blocks: [{ type: 'form', data: { form: 'quote-request', title: 'Ask for a quote', aside: 'contact' } }] });
  await admin.post(`/admin/api/pages/${page.id}/publish`);
  const visitor = client(srv.base);
  const html = (await visitor.get(page.path)).text;
  assert.match(html, /Request a quote<\/button>/); assert.match(html, /name="services\[\]" value="Hosting"/); assert.match(html, /b-form--aside/);
  await wait(2700);
  // a browser without JavaScript posts the form and is sent back to the page
  const r = await visitor.req('POST', '/forms/quote-request', `_t=${encodeURIComponent(tokenOf(html, 'quote-request'))}&your_name=Kees&budget=Large&services%5B%5D=Hosting&services%5B%5D=Nope`,
    { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/html', Referer: srv.base + page.path });
  assert.equal(r.status, 303); assert.equal(r.headers.get('location'), `${page.path}?form_sent=quote-request#hwf-quote-request`);
  const sub = (await admin.get(`/admin/api/forms/${id}/submissions`)).json.submissions[0];
  assert.deepEqual(sub.data.services, ['Hosting']); assert.equal(sub.data.budget, 'Large');
  assert.match((await visitor.get(page.path + '?form_sent=quote-request')).text, /hw-form__done/);
  // the preview used by the builder
  assert.match((await admin.post('/admin/api/forms/preview', { fields: [{ label: 'Q', type: 'email' }] })).json.html, /type="email"/);
  assert.equal((await admin.del(`/admin/api/forms/${id}`)).status, 200);
});

test('packages block, products block options and cards layout', async () => {
  const hosting = (await client(srv.base).get('/services/hosting')).text;
  assert.match(hosting, /class="card package is-featured"/);
  assert.match(hosting, /Most chosen/);
  assert.match(hosting, /class="is-no"/, 'not-included features are marked');
  assert.match(hosting, /m-carousel[^"]*" data-carousel/);
  // products: category, order, columns, phone carousel, image shape, sale price
  const page = (await admin.post('/admin/api/pages', { title: 'Merch' })).json.page;
  const p = (await admin.get('/admin/api/pages/' + page.id)).json.page;
  await admin.put(`/admin/api/pages/${page.id}/draft`, { rev: p.draft_rev, blocks: [
    { type: 'products', data: { title: 'Merch', source: 'category', category: 'merchandise', sort: 'price_desc', cols: '4', layout: 'carousel', mobile: 'scroll', ratio: 'square', show: ['image', 'price', 'badge'], more: { label: 'All products', url: '/shop' } } },
    { type: 'cards', data: { items: [{ title: 'A' }, { title: 'B' }], cols: '2', mobile: 'two' } },
  ] });
  await admin.post(`/admin/api/pages/${page.id}/publish`);
  const html = (await client(srv.base).get(page.path)).text;
  assert.match(html, /lay-carousel m-scroll" style="--cols:4" data-carousel/);
  assert.match(html, /ratio-square/);
  assert.ok(html.indexOf('HemWeb hoodie') < html.indexOf('Network H mug'), 'price high to low');
  assert.doesNotMatch(html, /Hours card/, 'other categories are left out');
  assert.doesNotMatch(html, /data-add-to-cart/, 'button switched off');
  assert.match(html, /<s class="price-was">/); assert.match(html, /product__badge">−25%/);
  assert.match(html, /href="\/shop"[^>]*>All products/);
  assert.match(html, /class="cards hw-coll lay-grid m-two" style="--cols:2"/);
  assert.match(html, /\/site-assets\/blocks\.js/);
  assert.equal((await client(srv.base).get('/site-assets/blocks.js')).status, 200);
});

test('theme editor: own colours and styles on top of a preset, live preview, contrast checks, saved and used', async () => {
  const g = (await admin.get('/admin/api/themes/custom')).json;
  assert.equal(g.presets.length, 50); assert.ok(g.colors.length >= 20); assert.ok(g.options.fx.length >= 12);
  const custom = { base: 'aurora', spec: { ...g.presets.find(p => p.id === 'aurora').spec, accent: '#0055FF', fx: 'stars', cards: 'brutal', font_size: '18', width: '1280', css: '.x{color:red}</style><script>',
    colors: { page: '#101820', head_bg: '#FFEE00', foot_bg: '#003300', ink: '#111111' } } };
  const pv = (await admin.post('/admin/api/themes/custom/preview', { custom })).json;
  assert.match(pv.css, /--red:#0055FF/i); assert.match(pv.css, /--page:#101820/i); assert.match(pv.css, /body \.site-head\{background:#FFEE00/);
  assert.match(pv.css, /--wrap:1280px/); assert.match(pv.css, /body\{font-size:18px\}/);
  assert.doesNotMatch(pv.css, /<\/style>|<script/, 'own CSS cannot break out of the style element');
  assert.match(pv.classes, /fx-stars/); assert.match(pv.classes, /cards-brutal/);
  assert.ok(pv.checks.every(c => c.ok), 'dark ink on a dark page is corrected: ' + JSON.stringify(pv.checks.filter(c => !c.ok)));
  // without the automatic correction the problem is reported
  const off = (await admin.post('/admin/api/themes/custom/preview', { custom: { ...custom, spec: { ...custom.spec, auto_contrast: false } } })).json;
  assert.ok(off.checks.some(c => !c.ok && c.label === 'Text on the page'));
  // visitors see nothing until it is saved
  assert.doesNotMatch((await client(srv.base).get('/')).text, /#FFEE00/i);
  assert.equal((await admin.put('/admin/api/themes/custom', { custom })).status, 200);
  const html = (await client(srv.base).get('/')).text;
  assert.match(html, /preset-custom/); assert.match(html, /fx-stars/); assert.match(html, /background:#FFEE00/i);
  const list = (await admin.get('/admin/api/themes')).json;
  assert.equal(list.current, 'custom'); assert.equal(list.custom.name, 'Custom');
  // back to a ready-made theme, and to the own theme again
  await admin.put('/admin/api/themes/preset', { preset: 'signal' });
  assert.match((await client(srv.base).get('/')).text, /preset-signal/);
  await admin.put('/admin/api/themes/preset', { preset: 'custom' });
  assert.match((await client(srv.base).get('/')).text, /preset-custom/);
  // the settings form cannot overwrite the saved theme
  const s = (await admin.get('/admin/api/settings')).json.site;
  await admin.put('/admin/api/settings', { ...s, theme_custom: { base: 'neon' } });
  assert.equal((await admin.get('/admin/api/settings')).json.site.theme_custom.base, 'aurora');
  await admin.put('/admin/api/themes/preset', { preset: 'signal' });
});

test('setup wizard with an empty site: footer, contact page and map use the details entered in the wizard', async () => {
  const s2 = await startServer({ ADMIN_EMAIL: '', ADMIN_PASSWORD: '' });
  try {
    const anon = client(s2.base);
    const code = fs.readFileSync(path.join(s2.dataDir, 'setup-code.txt'), 'utf8').trim();
    const body = { code, admin: { name: 'Owner', email: 'owner@example.com', hash: await anon.hash('Owner-password-77') },
      site: { name: 'Bakkerij Bol', language: 'nl', email: 'hallo@bakkerijbol.nl', phone: '+31 15 765 43 21', address: 'Oude Delft 10, 2611 BB Delft', hours: 'Di–Za 7:00–17:00' },
      content: 'empty', modules: {}, mail: { transport: 'log' }, shop: {}, analytics: {} };
    assert.equal((await anon.post('/admin/api/setup/finish', body)).status, 200);
    const home = (await client(s2.base).get('/')).text;
    assert.match(home, /mailto:hallo@bakkerijbol\.nl/); assert.match(home, /Oude Delft 10<br>2611 BB Delft/); assert.match(home, /href="\/contact"/);
    const contact = (await client(s2.base).get('/contact')).text;
    assert.match(contact, /action="\/forms\/contact"/); assert.match(contact, /Di–Za 7:00–17:00/); assert.match(contact, /data-map-src="https:\/\/maps\.google\.com\/maps\?q=Oude%20Delft%2010/);
  } finally { await s2.stop(); }
});

test('updating a 1.4 site replaces the demo address in the footer and on the contact page', async () => {
  // the example site of 1.4 had the address typed into the footer and the contact page
  const p = (await admin.get('/admin/api/pages')).json.tree.find(x => x.path === '/contact');
  const migr = require(path.join(__dirname, '..', 'src', 'migrations')).find(m => m.id === 'core_007_contact_details');
  const Database = require('better-sqlite3');
  const tmp = path.join(require('os').tmpdir(), `hw-mig-${Date.now()}.sqlite`);
  const d = new Database(tmp);
  d.exec("CREATE TABLE fixed_blocks (id INTEGER PRIMARY KEY, key TEXT, draft TEXT, published TEXT); CREATE TABLE pages (id INTEGER PRIMARY KEY, draft TEXT, published TEXT);");
  const old = JSON.stringify([{ id: 'aaaaaa', type: 'richtext', data: { html: '<h3>Hemweb Demo</h3><p>Example street 1<br><a href="mailto:hello@example.com">hello@example.com</a></p>' } }]);
  d.prepare("INSERT INTO fixed_blocks (key, draft, published) VALUES ('footer', ?, ?)").run(old, old);
  d.prepare('INSERT INTO pages (draft, published) VALUES (?, ?)').run(JSON.stringify([{ id: 'bbbbbb', type: 'hero', data: {} }, ...JSON.parse(old)]), old);
  migr.up(d);
  assert.deepEqual(JSON.parse(d.prepare('SELECT draft FROM fixed_blocks').get().draft).map(b => b.type), ['contact']);
  assert.deepEqual(JSON.parse(d.prepare('SELECT draft FROM pages').get().draft).map(b => b.type), ['hero', 'form', 'map']);
  d.close(); fs.unlinkSync(tmp);
  assert.ok(p, 'example contact page exists');
});
