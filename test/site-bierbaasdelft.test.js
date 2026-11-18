'use strict';
// The Bier Baas Delft site on HemWeb CMS (sites/bierbaasdelft): an empty site imports the old shop (44 products with
// photos, 5 categories, 31 delivery areas, pages, menus, theme, shop settings) and works as before: the photo header
// with the postal code check, category pages, products with the price per bottle and deposit, the delivery area with
// map and a page per place, the age question, ordering only during opening hours, the old addresses moved (301),
// and a sitemap.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { startServer, client } = require('./helpers');

const SITE = path.join(__dirname, '..', 'sites', 'bierbaasdelft');
let srv, admin, pdok;
before(async () => {
  pdok = http.createServer((req, res) => {
    const q = new URL(req.url, 'http://x').searchParams.get('q') || '';
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ response: { docs: /postcode:2611AB and huisnummer:87/.test(q) ? [{ straatnaam: 'Markt', huisnummer: 87, postcode: '2611AB', woonplaatsnaam: 'Delft' }] : [] } }));
  });
  await new Promise((r) => pdok.listen(0, r));
  // Wednesday 18 November 2026, 20:00 in Delft: open
  srv = await startServer({ HEMWEB_ROOT: SITE, HEMWEB_TEST_NOW: '2026-11-18T19:00:00Z', HEMWEB_PDOK_URL: `http://localhost:${pdok.address().port}/free`, HEMWEB_PC4_URL: 'http://localhost:9/none' });
  admin = client(srv.base); await admin.login();
});
after(async () => { await srv.stop(); pdok.close(); });
const anon = () => client(srv.base);

test('an empty site becomes the Bier Baas Delft shop', async () => {
  assert.match(srv.log(), /\[bierbaas\] Imported 44 products, 51 photos and 31 delivery areas, with pages, menus and the theme/);
  assert.doesNotMatch(srv.log(), /\[seed\] Example website/, 'no example site on top');
  const products = (await admin.get('/admin/api/shop/products')).json.products;
  assert.equal(products.length, 44);
  assert.ok(products.every((p) => /^\/uploads\/.+\.webp$/.test(p.image)), 'every product has its photo');
  const krat = products.find((p) => p.slug === 'heineken-pilsener-krat');
  assert.deepEqual([krat.brand, krat.category, krat.units, krat.unit_label, krat.deposit_cents, krat.vat_rate, krat.summary], ['Heineken', 'Kratten', 24, 'fles', 390, 21, '24 flesjes van 30 cl · 5% · Pilsener']);
  assert.equal(products.find((p) => p.category === 'Alcoholvrij').vat_rate, 9, 'alcohol-free: low VAT rate');
  assert.equal(products.find((p) => p.category === 'Blikken').unit_label, 'blik');
  const s = (await admin.get('/admin/api/shop/settings')).json.settings;
  assert.deepEqual([s.min_age, s.areas_only, s.address_lookup, s.phone_required, s.order_hours_only, s.shipping_cents, s.countries, s.areas.length], [18, true, true, true, true, 0, 'NL', 31]);
  assert.equal((await anon().get('/uploads/bbd-hero-1800.webp')).status, 200);
  assert.equal((await anon().get('/module-assets/bierbaas/bierbaas.css')).status, 200);
  const media = (await admin.get('/admin/api/media')).json;
  assert.ok((media.media || media.items || media).length >= 51, 'the photos are in the media library');
});

test('home page: photo header with postal code check, offers, categories, opening hours, 18+', async () => {
  const t = (await anon().get('/')).text;
  assert.match(t, /<html lang="nl">/);
  assert.match(t, /<title>Bier Baas Delft: krat ijskoud bier/);
  assert.match(t, /class="bbd-hero"[\s\S]*srcset="\/uploads\/bbd-hero-1200\.webp 1200w, \/uploads\/bbd-hero-1800\.webp 1800w, \/uploads\/bbd-hero-2400\.webp 2400w"/);
  assert.match(t, /<form class="bbd-check" method="get" action="\/bezorgen#delivery-check"/);
  assert.match(t, /Nu ijskoud in de koeling/);
  assert.match(t, /class="bbd-cat" href="\/assortiment\/kratten"/);
  assert.match(t, /Nu open, tot 23:00/);
  assert.match(t, /data-age-gate hidden[\s\S]*Ben je 18 jaar of ouder\?/);
  assert.match(t, /Alleen voor 18 jaar en ouder/, 'the 18+ bar');
  assert.match(t, /Geen 18, geen alcohol/);
  assert.match(t, /"@type":"LiquorStore"/);
  assert.match(t, /href="\/module-assets\/bierbaas\/bierbaas\.css/);
  assert.match(t, /--red:#1B3A8C/, 'Delft blue');
  for (const label of ['Assortiment', 'Aanbiedingen', 'Bezorggebied', 'Contact', 'Mijn account']) assert.match(t, new RegExp(`>${label}</a>`), label);
});

test('catalog, category pages and product pages', async () => {
  let t = (await anon().get('/assortiment')).text;
  assert.equal((t.match(/class="card product"/g) || []).length, 44);
  assert.match(t, /€\s?1,87 per fles/);
  assert.match(t, /\+ €\s?3,90 statiegeld/);
  t = (await anon().get('/assortiment?q=hertog')).text;
  assert.ok((t.match(/class="card product"/g) || []).length >= 3); assert.doesNotMatch(t, />Heineken Pilsener krat</);
  t = (await anon().get('/assortiment/wijn')).text;
  assert.match(t, /<h1[^>]*>Wijn</); assert.doesNotMatch(t, /Heineken/);
  t = (await anon().get('/product/heineken-pilsener-krat')).text;
  assert.match(t, /<p class="product__brand">Heineken<\/p>/); assert.match(t, /"@type":"Product"/); assert.match(t, /og:type" content="product"/);
});

test('the old addresses move permanently', async () => {
  const r = async (u) => { const x = await anon().get(u); return [x.status, x.headers.get('location')]; };
  assert.deepEqual(await r('/bier/heineken-pilsener-krat'), [301, '/product/heineken-pilsener-krat']);
  assert.deepEqual(await r('/wijn/campo-viejo-rioja-tempranillo'), [301, '/product/campo-viejo-rioja-tempranillo']);
  assert.deepEqual(await r('/winkelmand'), [301, '/cart']);
  assert.deepEqual(await r('/afrekenen'), [301, '/cart#details']);
  assert.deepEqual(await r('/info?postcode=2611AB'), [301, '/bezorgen?postcode=2611AB']);
  assert.deepEqual(await r('/assortiment?sort=korting'), [301, '/assortiment?sort=sale#products']);
  assert.equal((await anon().get('/product/heineken-pilsener-krat')).status, 200);
});

test('delivery area: postal code check, map, a page per place, sitemap', async () => {
  let t = (await anon().get('/bezorgen?postcode=2611ab')).text;
  assert.match(t, /Goed nieuws: we bezorgen op 2611 AB \(Delft\)/);
  assert.match(t, /<svg class="dmap"/, 'the map from the imported postal code areas');
  assert.match(t, /<div class="dmap-live" data-dmap="\/shop-api\/delivery-map\.geojson" data-focus="Delft" data-postcode="2611"/, 'the interactive map, on the checked postal code');
  assert.match(t, /<script src="\/site-assets\/vendor\/leaflet\/leaflet\.js" defer><\/script><script src="\/site-assets\/delivery-map\.js" defer>/);
  // no two place names on top of each other in the drawn map
  const boxes = [...t.matchAll(/<text x="([\d.]+)" y="([\d.]+)" dominant-baseline="middle">([^<]+)<\/text>/g)].map(([, x, y, n]) => [+x - n.length * 4.5, +y - 10, +x + n.length * 4.5, +y + 10]);
  assert.ok(boxes.length >= 5);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [a, b] = [boxes[i], boxes[j]];
    assert.ok(!(a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]), 'labels overlap');
  }
  const geo = await anon().get('/shop-api/delivery-map.geojson');
  assert.equal(geo.status, 200); assert.match(geo.headers.get('content-type'), /geo\+json/);
  const g = JSON.parse(geo.text);
  assert.equal(g.type, 'FeatureCollection');
  const delft = g.features.find((f) => f.properties.postcode === 2611);
  assert.deepEqual(delft.properties, { postcode: 2611, area: 'Delft', active: true }); assert.equal(delft.geometry.type, 'MultiPolygon');
  assert.ok(!g.features.some((f) => f.properties.postcode === 1012), 'only postal codes in a delivery area');
  assert.equal((await anon().get('/site-assets/vendor/leaflet/leaflet.js')).status, 200);
  assert.match((await anon().get('/privacy')).text, /achtergrondkaart rechtstreeks bij PDOK/);
  assert.match(t, /href="\/bezorgen\/den-haag">Bier bezorgen in Den Haag/);
  assert.match((await anon().get('/bezorgen?postcode=1012AB')).text, /Helaas, op 1012 AB bezorgen we nog niet/);
  t = (await anon().get('/bezorgen/delft')).text;
  assert.match(t, /<h1[^>]*>Bier bezorgen in Delft</); assert.match(t, /postcodes 2600 tot en met 2629/);
  assert.equal((await anon().get('/bezorgen/atlantis')).status, 404);
  const map = (await anon().get('/sitemap.xml')).text;
  assert.match(map, /<loc>[^<]+\/product\/heineken-pilsener-krat<\/loc>/); assert.match(map, /\/bezorgen\/delft</); assert.match(map, /\/assortiment\/kratten</);
});

test('ordering: open hours, 18+, area and address checked, deposit charged', async () => {
  await admin.put('/admin/api/shop/settings', { provider: { id: 'bank', enabled: true, account_name: 'Bier Baas Delft', iban: 'nl91 abna 0417 1643 00', days: '5' } });
  const krat = (await admin.get('/admin/api/shop/products')).json.products.find((p) => p.slug === 'heineken-pilsener-krat');
  const c = anon();
  const body = { items: [{ id: krat.id, qty: 2 }], delivery: 'ship', provider: 'bank', id_check: true, terms: true,
    customer: { name: 'Sanne', email: 'sanne@example.com', phone: '0612345678', street: 'Markt 87', postal_code: '2611 AB', city: 'Delft', country: 'NL', birthdate: '1995-04-01' } };
  assert.match((await c.post('/shop-api/checkout', { ...body, customer: { ...body.customer, birthdate: '2010-01-01' } })).json.error, /18 jaar/);
  assert.match((await c.post('/shop-api/checkout', { ...body, customer: { ...body.customer, postal_code: '1012 AB' } })).json.error, /bezorgen nog niet/);
  const r = await c.post('/shop-api/checkout', body);
  assert.equal(r.status, 200, r.text);
  const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  assert.match(o.number, /^BBD-\d{4}-0001$/);
  assert.equal(o.total_cents, 2 * krat.price_cents + 2 * 390, 'free delivery, deposit on top');
  // closed: Wednesday until 19:00 only → ordering waits for Thursday
  const hours = (await admin.get('/admin/api/shop/settings')).json.settings.hours;
  await admin.put('/admin/api/shop/settings', { hours: { ...hours, week: { ...hours.week, wed: [['16:00', '19:00']] } } });
  const closed = await c.post('/shop-api/checkout', body);
  assert.equal(closed.status, 403); assert.equal(closed.json.error, 'We zijn nu gesloten. Je kunt weer bestellen morgen om 16:00.');
  await admin.put('/admin/api/shop/settings', { hours });
});

test('phones: the closed menu’s submenu (the categories) cannot be tapped through the checkout', async () => {
  // the bug: under the closed menu the category links stayed visibility: visible, so a tap on the checkout form
  // landed on "Wijn" or "Alcoholvrij"; they now inherit the menu's hidden state
  const t = (await anon().get('/cart')).text;
  const css = /href="(\/theme\/hemweb\/site\.css\?v=[^"]+)"/.exec(t)[1];
  assert.match(css, /\?v=\d+\.\d+\.\d+-[0-9a-f]{8}$/, 'the stylesheet address changes with its content');
  const body = (await anon().get(css)).text;
  const mobile = body.slice(body.indexOf('@media (max-width: 64rem)'));
  assert.match(mobile, /\.nav-sub, \.has-sub:hover > \.nav-sub, \.has-sub:focus-within > \.nav-sub \{[^}]*visibility: inherit/);
  assert.doesNotMatch(mobile.slice(0, mobile.indexOf('}\n}')), /\.nav-sub \{[^}]*visibility: visible/);
});

test('phones: no sideways scrolling (footer, checkout steps, privacy tables)', async () => {
  // the privacy statement keeps its tables (rich text allows plain tables now) and they scroll inside the text
  const priv = (await anon().get('/privacy')).text;
  assert.match(priv, /<table><thead><tr><th>Gegevens<\/th><th>Waarvoor<\/th><th>Grondslag<\/th><\/tr><\/thead>/);
  assert.doesNotMatch(priv, /GegevensWaarvoorGrondslag/);
  const t = (await anon().get('/cart')).text;
  const site = (await anon().get(/href="(\/theme\/hemweb\/site\.css\?v=[^"]+)"/.exec(t)[1])).text;
  const shop = (await anon().get(/href="(\/theme\/hemweb\/shop\.css\?v=[^"]+)"/.exec(t)[1])).text;
  assert.match(site, /\.foot-brand \{ flex-wrap: wrap; \}/, 'footer blocks go below each other');
  assert.match(site, /\.prose table \{ display: block; max-width: 100%; overflow-x: auto;/);
  assert.match(shop, /@media \(max-width: 64rem\) \{\s*\.ck-grid \{ grid-template-columns: minmax\(0, 1fr\)/, 'the checkout column cannot grow past the screen');
  assert.match(shop, /\.ck-grid\.is-empty \{ grid-template-columns: minmax\(0, 1fr\); \}/);
});
