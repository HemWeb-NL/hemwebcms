'use strict';
// Local selling in the webshop (src/modules/shop/local.js): opening hours and ordering only while open, delivery
// areas by postal code, a minimum age (age question, date of birth, ID at delivery), Dutch addresses looked up from
// postal code + house number (PDOK, faked here), deposit and the price per item, the catalog filters, and the
// Opening hours and Delivery check blocks with the map of the delivery area.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startServer, client } = require('./helpers');
const L = require('../src/modules/shop/local');

// ---------------------------------------------------------------- the rules on their own
const week = (o) => ({ tz: 'Europe/Amsterdam', week: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [], ...o }, exceptions: [] });

test('opening hours: open, closed, past midnight, exceptions and the next opening', () => {
  const h = L.normalizeHours(week({ wed: [['16:00', '23:00']], fri: [['20:00', '02:00']], sat: [['12:00', '18:00']] }));
  // Wednesday 18 November 2026, 20:00 in Amsterdam (19:00 UTC)
  let s = L.openState(h, new Date('2026-11-18T19:00:00Z'));
  assert.equal(s.open, true); assert.equal(s.until, '23:00');
  s = L.openState(h, new Date('2026-11-18T14:00:00Z')); // 15:00: opens later today
  assert.equal(s.open, false); assert.deepEqual([s.next.day, s.next.time], [0, '16:00']);
  assert.equal(L.nextLabel(s.next, 'nl'), 'vandaag om 16:00');
  s = L.openState(h, new Date('2026-11-18T22:30:00Z')); // 23:30: next is Friday 20:00
  assert.equal(s.open, false); assert.equal(L.nextLabel(s.next, 'en'), 'Friday at 20:00'); assert.equal(L.nextLabel(s.next, 'nl'), 'vrijdag om 20:00');
  // Saturday 01:30 is still Friday night
  s = L.openState(h, new Date('2026-11-21T00:30:00Z'));
  assert.equal(s.open, true); assert.equal(s.until, '02:00');
  assert.equal(L.openState(h, new Date('2026-11-21T01:30:00Z')).open, false, 'closed at 02:30');
  // Christmas closed, a Wednesday with other hours
  const x = L.normalizeHours({ ...h, exceptions: [{ date: '2026-12-25', ranges: [], note: 'Kerst' }, { date: '2026-11-25', ranges: [['18:00', '21:00']] }] });
  assert.equal(L.openState(x, new Date('2026-11-25T16:00:00Z')).open, false, '17:00 on the special Wednesday');
  assert.equal(L.openState(x, new Date('2026-11-25T17:30:00Z')).open, true);
  // the week as text, equal days together
  const lines = L.weekLines(L.normalizeHours(week({ mon: [['16:00', '23:00']], tue: [['16:00', '23:00']], wed: [['16:00', '23:00']] })), 'nl');
  assert.deepEqual(lines.map((l) => `${l.days}: ${l.hours}`), ['Maandag – woensdag: 16:00–23:00', 'Donderdag – zondag: gesloten']);
  // no schedule: always open; bad times are refused
  assert.equal(L.openState(null).open, true);
  assert.throws(() => L.normalizeHours(week({ mon: [['25:00', '23:00']] })), /09:00/);
});

test('delivery areas, postal codes, age and house numbers', () => {
  const areas = L.normalizeAreas([{ name: 'Den Haag', from: '2491', to: '2599' }, { name: 'Ypenburg', from: 2496, to: 2497 }, { name: 'Delft', from: 2600, to: 2629 }, { name: 'Off', from: 3000, to: 3099, active: false }]);
  assert.equal(L.areaFor(areas, '2611 AB').name, 'Delft');
  assert.equal(L.areaFor(areas, '2497AA').name, 'Ypenburg', 'the smaller area wins');
  assert.equal(L.areaFor(areas, '2511CV').name, 'Den Haag');
  assert.equal(L.areaFor(areas, '3011AA'), null, 'a switched-off area does not count');
  assert.throws(() => L.normalizeAreas([{ name: 'X', from: 2700, to: 2600 }]), /lower than the first/);
  assert.equal(L.normalizePostcode(' 2611 ab '), '2611AB'); assert.equal(L.normalizePostcode('0611AB'), null); assert.equal(L.formatPostcode('2611AB'), '2611 AB');
  const now = new Date('2026-11-18T12:00:00Z');
  assert.equal(L.ageOn('2008-11-18', now), 18); assert.equal(L.ageOn('2008-11-19', now), 17); assert.equal(L.ageOn('2008-02-30', now), null); assert.equal(L.ageOn('2030-01-01', now), null);
  assert.deepEqual(L.splitStreet('Markt 87'), { street: 'Markt', number: 87, addition: '' });
  assert.deepEqual(L.splitStreet('Oude Delft 12-2'), { street: 'Oude Delft', number: 12, addition: '2' });
  assert.deepEqual(L.splitStreet('Hippolytusbuurt 4A'), { street: 'Hippolytusbuurt', number: 4, addition: 'A' });
});

// ---------------------------------------------------------------- the shop with these rules
let srv, admin, pdok, pdokCalls = 0, crate, wine;
const ADDR = {
  '2611AB-87': [{ straatnaam: 'Markt', huisnummer: 87, postcode: '2611AB', woonplaatsnaam: 'Delft' }],
  '2611HN-4': [{ straatnaam: 'Hippolytusbuurt', huisnummer: 4, postcode: '2611HN', woonplaatsnaam: 'Delft' }, { straatnaam: 'Hippolytusbuurt', huisnummer: 4, huisletter: 'A', postcode: '2611HN', woonplaatsnaam: 'Delft' }],
};
const square = (x, y, d = 0.01) => [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]];

before(async () => {
  pdok = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    res.setHeader('Content-Type', 'application/json');
    if (u.pathname === '/pc4') return res.end(JSON.stringify({ features: [
      { properties: { postcode: 2611 }, geometry: { type: 'Polygon', coordinates: square(4.35, 52.01) } },
      { properties: { postcode: 2612 }, geometry: { type: 'Polygon', coordinates: square(4.36, 52.01) } },
      { properties: { postcode: 2700 }, geometry: { type: 'Polygon', coordinates: square(4.50, 52.06) } },
    ], links: [] }));
    pdokCalls++;
    if (u.searchParams.get('q') === 'postcode:9999XX and huisnummer:1') { res.statusCode = 503; return res.end('{}'); }
    const m = /postcode:(\w+) and huisnummer:(\d+)/.exec(u.searchParams.get('q') || '');
    res.end(JSON.stringify({ response: { docs: (m && ADDR[`${m[1]}-${m[2]}`]) || [] } }));
  });
  await new Promise((r) => pdok.listen(0, r));
  const base = `http://localhost:${pdok.address().port}`;
  // Wednesday 18 November 2026, 20:00 in Amsterdam
  srv = await startServer({ HEMWEB_TEST_NOW: '2026-11-18T19:00:00Z', HEMWEB_PDOK_URL: base + '/free', HEMWEB_PC4_URL: base + '/pc4' });
  admin = client(srv.base); await admin.login();
  const ok = async (r) => { assert.ok(r.status < 300, r.text); return r.json; };
  await ok(await admin.put('/admin/api/settings', { ...(await admin.get('/admin/api/settings')).json.site, language: 'nl' }));
  await ok(await admin.put('/admin/api/shop/settings', { provider: { id: 'bank', enabled: true, account_name: 'Bier Baas', iban: 'nl91 abna 0417 1643 00', days: '5' } }));
  crate = (await ok(await admin.post('/admin/api/shop/products', { name: 'Pils krat', price_cents: 4495, compare_cents: 4995, stock: 10, deposit_cents: 390, units: 24, unit_label: 'bottle', brand: 'Brouwerij', category: 'Kratten', summary: '24 flesjes van 30 cl' }))).product;
  wine = (await ok(await admin.post('/admin/api/shop/products', { name: 'Rode wijn', price_cents: 899, stock: 10, category: 'Wijn', brand: 'Wijnhuis' }))).product;
});
after(async () => { await srv.stop(); pdok.close(); });

const anon = () => client(srv.base);
const save = async (b) => { const r = await admin.put('/admin/api/shop/settings', b); assert.equal(r.status, 200, r.text); return r.json.settings; };
const buyer = { name: 'Sanne de Vries', email: 'sanne@example.com', phone: '0612345678', street: 'Markt 87', postal_code: '2611ab', city: 'x', country: 'NL', birthdate: '1990-05-01' };
const checkout = (c, extra = {}) => c.post('/shop-api/checkout', { items: [{ id: crate.id, qty: 2 }], customer: buyer, delivery: 'ship', provider: 'bank', id_check: true, ...extra });

test('products: deposit, price per item and brand; in the cart, the totals, the order and the payment', async () => {
  assert.deepEqual([crate.deposit_cents, crate.units, crate.unit_label, crate.brand], [390, 24, 'bottle', 'Brouwerij']);
  const cart = (await anon().post('/shop-api/cart', { items: [{ id: crate.id, qty: 2 }, { id: wine.id, qty: 1 }] })).json;
  assert.equal(cart.subtotal_cents, 2 * 4495 + 899);
  assert.equal(cart.deposit_cents, 780);
  assert.equal(cart.total_cents, cart.subtotal_cents + 780 + cart.shipping_cents, 'the deposit is part of the total');
  assert.equal(cart.lines[0].compare_cents, 4995);
  const page = (await anon().get('/product/' + crate.slug)).text;
  assert.match(page, /€\s?1,87 per fles/); assert.match(page, /\+ €\s?3,90 statiegeld/); assert.match(page, /Je bespaart €\s?5,00/);
  const ld = JSON.parse(/<script type="application\/ld\+json">([^<]+)<\/script>/.exec(page)[1]);
  assert.deepEqual([ld['@type'], ld.brand.name, ld.offers.price, ld.offers.availability], ['Product', 'Brouwerij', '44.95', 'https://schema.org/InStock']);
});

test('opening hours: the cart says when you can order, the checkout refuses while closed', async () => {
  await save({ hours: week({ wed: [['21:00', '02:00']], thu: [['16:00', '23:00']] }), order_hours_only: true });
  let h = (await anon().get('/shop-api/hours')).json;
  assert.equal(h.open, false); assert.equal(h.next_label, 'vandaag om 21:00');
  const cart = (await anon().post('/shop-api/cart', { items: [{ id: wine.id, qty: 1 }] })).json;
  assert.deepEqual(cart.ordering, { open: false, message: 'We zijn nu gesloten. Je kunt weer bestellen vandaag om 21:00.' });
  assert.match((await anon().get('/cart')).text, /class="ck-closed"[^>]*role="status">We zijn nu gesloten/);
  let r = await checkout(anon());
  assert.equal(r.status, 403); assert.match(r.json.error, /gesloten/);
  // an own text, then open: ordering works again
  await save({ closed_message: 'Even dicht! Vanaf 21:00 bezorgen we weer.' });
  assert.equal((await checkout(anon())).json.error, 'Even dicht! Vanaf 21:00 bezorgen we weer.');
  await save({ hours: week({ wed: [['16:00', '23:00']] }) });
  h = (await anon().get('/shop-api/hours')).json;
  assert.equal(h.open, true); assert.equal(h.until, '23:00');
  assert.deepEqual(h.week.map((l) => l.days), ['Maandag – dinsdag', 'Woensdag', 'Donderdag – zondag']);
  // ordering outside the hours is allowed again when the setting is off
  await save({ hours: week({ thu: [['16:00', '23:00']] }), order_hours_only: false });
  assert.equal((await anon().post('/shop-api/cart', { items: [] })).json.ordering.open, true);
  await save({ hours: week({ wed: [['16:00', '23:00']] }), order_hours_only: true });
});

test('minimum age, phone, delivery areas and the address lookup at checkout', async () => {
  await save({ min_age: 18, age_gate: true, phone_required: true, address_lookup: true, areas_only: true,
    areas: [{ name: 'Delft', from: 2600, to: 2629 }, { name: 'Zoetermeer', from: 2700, to: 2729, active: false }] });
  const c = anon();
  const cfg = JSON.parse(/id="hw-checkout">([^<]+)</.exec((await c.get('/cart')).text)[1]);
  assert.deepEqual([cfg.min_age, cfg.phone_required, cfg.lookup, cfg.areas_only], [18, true, true, true]);
  // the age question is on every page
  assert.match((await c.get('/')).text, /data-age-gate hidden[\s\S]*Ben je 18 jaar of ouder\?/);
  // the rules, one by one
  assert.match((await checkout(c, { customer: { ...buyer, phone: '' } })).json.error, /telefoonnummer/);
  assert.match((await checkout(c, { customer: { ...buyer, birthdate: '' } })).json.error, /geboortedatum/);
  let r = await checkout(c, { customer: { ...buyer, birthdate: '2010-01-01' } });
  assert.equal(r.status, 403); assert.match(r.json.error, /18 jaar of ouder/);
  assert.match((await checkout(c, { id_check: false })).json.error, /ID/);
  assert.match((await checkout(c, { customer: { ...buyer, postal_code: '2711 AA' } })).json.error, /bezorgen nog niet op postcode 2711 AA/, 'Zoetermeer is switched off');
  assert.match((await checkout(c, { customer: { ...buyer, street: 'Markt 88' } })).json.error, /niet vinden/);
  assert.match((await checkout(c, { customer: { ...buyer, street: 'Hippolytusbuurt 4', postal_code: '2611HN' } })).json.error, /toevoeging.*–, A/);
  // the lookup and the area check for the browser
  let a = (await c.get('/shop-api/address?postcode=2611%20hn&number=4')).json;
  assert.deepEqual([a.found, a.street, a.city, a.additions, a.delivers, a.area], [true, 'Hippolytusbuurt', 'Delft', ['', 'A'], true, 'Delft']);
  assert.equal((await c.get('/shop-api/delivery?postcode=2711AA')).json.delivers, false);
  assert.equal((await c.get('/shop-api/delivery?postcode=nope')).status, 400);
  // PDOK down: the customer's own street and city are trusted
  a = (await c.get('/shop-api/address?postcode=9999XX&number=1')).json;
  assert.equal(a.reachable, false);
  // all good: the address comes from PDOK, the order keeps the date of birth and the area
  r = await checkout(c, { customer: { ...buyer, street: 'markt 87', city: 'Delf' } });
  assert.equal(r.status, 200, r.text);
  const list = (await admin.get('/admin/api/shop/orders')).json.orders;
  const o = (await admin.get('/admin/api/shop/orders/' + list[0].id)).json.order;
  assert.deepEqual([o.customer.street, o.customer.postal_code, o.customer.city, o.customer.birthdate, o.customer.area], ['Markt 87', '2611 AB', 'Delft', '1990-05-01', 'Delft']);
  assert.equal(o.deposit_cents, 780);
  assert.equal(o.total_cents, 2 * 4495 + 780 + o.shipping_cents);
  assert.match((await c.get(r.json.orderUrl)).text, /Statiegeld<\/span><span>(<span[^>]*>)?€\s?7,80/);
  // a hidden throttle: the lookup cannot be used to scrape addresses
  for (let i = 0; i < 60; i++) await c.get('/shop-api/address?postcode=2611AB&number=87');
  assert.equal((await c.get('/shop-api/address?postcode=2611AB&number=87')).status, 429);
  await save({ min_age: 0, phone_required: false, address_lookup: false, areas_only: false });
});

test('admin: settings validated, the delivery area tested and drawn', async () => {
  assert.match((await admin.put('/admin/api/shop/settings', { areas: [{ name: '', from: 2600 }] })).json.error, /name/);
  assert.match((await admin.put('/admin/api/shop/settings', { areas: [], areas_only: true })).json.error, /at least one delivery area/);
  assert.match((await admin.put('/admin/api/shop/settings', { map_box: 'here' })).json.error, /west,south,east,north/);
  assert.equal((await admin.get('/admin/api/shop/local/check?postcode=2612AA')).json.area, 'Delft');
  assert.equal((await admin.get('/admin/api/shop/local/check?postcode=3011AA')).json.area, null);
  assert.equal((await admin.get('/admin/api/shop/local/status')).json.open, true);
  await save({ map_box: '4.3,51.9,4.6,52.1' });
  const m = (await admin.get('/admin/api/shop/local/map')).json;
  assert.match(m.svg, /^<svg class="dmap"/);
  assert.equal((m.svg.match(/<title>26\d\d · Delft<\/title>/g) || []).length, 2, 'the two Delft postal codes are coloured');
  assert.doesNotMatch(m.svg, /2700 ·/, 'Zoetermeer is off: only drawn faintly');
  assert.equal(anon().csrf, null);
  assert.equal((await anon().get('/admin/api/shop/local/map')).status, 401);
});

test('blocks: opening hours, delivery check with map, the catalog with search, categories and sorting', async () => {
  const made = await admin.post('/admin/api/pages', { title: 'Winkel' });
  assert.ok(made.status < 300, made.text);
  const home = (await admin.get('/admin/api/pages/' + (made.json.page || made.json).id)).json.page;
  const r = await admin.put(`/admin/api/pages/${home.id}/draft`, { rev: home.draft_rev, blocks: [
    { type: 'opening_hours', data: { title: 'Open', status: true } },
    { type: 'delivery_check', data: { title: 'Check', list: true, map: true } },
    { type: 'products', data: { title: 'Assortiment', filters: true, show: ['image', 'price', 'button', 'badge'] } },
  ] });
  assert.equal(r.status, 200, r.text);
  assert.equal((await admin.post(`/admin/api/pages/${home.id}/publish`)).status, 200);
  const path = home.path;
  let t = (await anon().get(path)).text;
  assert.match(t, /class="hours-now is-open"><i><\/i>Nu open, tot 23:00/);
  assert.match(t, /<dt>Woensdag<\/dt><dd>16:00–23:00<\/dd>/);
  assert.match(t, /<svg class="dmap"/); assert.match(t, /<li>Delft<\/li>/);
  assert.match(t, /€\s?1,87 per fles/, 'the price per bottle on the product card');
  assert.match(t, /aria-label="Categorieën"[\s\S]*Kratten <small>1<\/small>[\s\S]*Wijn <small>1<\/small>/);
  // a postal code checked without JavaScript
  t = (await anon().get(path + '?postcode=2612%20aa')).text;
  assert.match(t, /Goed nieuws: we bezorgen op 2612 AA \(Delft\)/);
  t = (await anon().get(path + '?postcode=3011AA')).text;
  assert.match(t, /Goed nieuws/, 'areas only is off: every postal code is fine');
  await save({ areas_only: true });
  assert.match((await anon().get(path + '?postcode=3011AA')).text, /Helaas, op 3011 AA bezorgen we nog niet/);
  // search, category, sort
  t = (await anon().get(path + '?q=wijn')).text;
  assert.match(t, /Rode wijn/); assert.doesNotMatch(t, /Pils krat<\/a>/); assert.match(t, /1 producten · voor ‘wijn’/);
  t = (await anon().get(path + '?cat=Kratten')).text;
  assert.match(t, /Pils krat/); assert.doesNotMatch(t, /Rode wijn<\/a>/);
  assert.match(t, /<title>Kratten · Winkel/, 'a category has a title of its own');
  t = (await anon().get(path + '?sort=price_asc')).text;
  assert.ok(t.indexOf('Rode wijn</a>') < t.indexOf('Pils krat</a>'), 'cheapest first');
  t = (await anon().get(path + '?q=%25')).text;
  assert.match(t, /Geen producten gevonden/, 'a % is searched for literally');
  // per category at first: a heading per category with its first products and a link to all of them (10 Dec 2026)
  const pg = (await admin.get('/admin/api/pages/' + home.id)).json.page;
  const r2 = await admin.put(`/admin/api/pages/${home.id}/draft`, { rev: pg.draft_rev, blocks: [
    { type: 'products', data: { title: 'Assortiment', filters: true, per_category: 1, show: ['image', 'price', 'button', 'badge'] } },
  ] });
  assert.equal(r2.status, 200, r2.text);
  assert.equal((await admin.post(`/admin/api/pages/${home.id}/publish`)).status, 200);
  t = (await anon().get(path)).text;
  assert.match(t, /class="shop-group"[\s\S]*<h3>Kratten <small>1<\/small><\/h3>[\s\S]*class="shop-group"[\s\S]*<h3>Wijn <small>1<\/small><\/h3>/);
  assert.match(t, /Pils krat<\/a>/); assert.match(t, /Rode wijn<\/a>/);
  t = (await anon().get(path + '?q=wijn')).text;
  assert.doesNotMatch(t, /class="shop-group"/, 'a search shows one list');
  assert.match(t, /Rode wijn<\/a>/);
  t = (await anon().get(path + '?cat=Kratten')).text;
  assert.doesNotMatch(t, /class="shop-group"/, 'a category shows all of it');
  // the cart's "Continue shopping" goes to this shop page, not the home page
  assert.ok((await anon().get('/cart')).text.includes(`href="${path}" data-shop-link`), 'the cart links to ' + path);
});
