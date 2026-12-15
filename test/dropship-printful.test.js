'use strict';
// Printful (against a stand-in): the store's products come in by themselves with a shop category, the mockups and a
// description; can Printful ship to an address (its countries, its shipping rates, a state where one is needed); the
// background question per country; and a cart with a Shopify store's product and a Printful product: only the countries
// both ship to, an address either refuses is refused naming the product, and one paid order goes to both as two orders.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, client } = require('./helpers');
const { dropshipMock } = require('./fixtures/dropship-mock');

let srv, admin, dm, pfp;
const cfg = { api_key: 'pf-token' };
const customer = { name: 'Sanne de Vries', email: 'sanne@example.com', phone: '0612345678', street: 'Kerkstraat 12a', postal_code: '2611 AB', city: 'Delft', country: 'NL' };

before(async () => {
  dm = await dropshipMock();
  const I = (n) => `${dm.base}/img/${n}.png`;
  // the catalogue products the designs are printed on, and the store's products
  dm.printful.catalog = {
    146: { product: { id: 146, type: 'HOODIE', type_name: 'Hoodie', title: 'Unisex Heavy Blend Hoodie | Gildan 18500', main_category_id: 7, currency: 'EUR', description: 'A soft hoodie for cold days.\n\n• 50% cotton, 50% polyester\n• Double-lined hood\n• Pouch pocket' }, variants: [{ id: 5001, price: '21.50', color_code: '#0B0B0B' }, { id: 5002, price: '22.00', color_code: '20304f' }] },
    19: { product: { id: 19, type: 'MUG', type_name: 'Mug', title: 'White Glossy Mug', main_category_id: 112, currency: 'EUR', description: 'A sturdy ceramic mug.' }, variants: [{ id: 1320, price: '6.95' }] },
    358: { product: { id: 358, type: 'STICKER', type_name: 'Kiss Cut Sticker', title: 'Kiss-Cut Stickers', main_category_id: 202, currency: 'EUR', description: '' }, variants: [{ id: 10163, price: '2.29' }] },
    1001: { product: { id: 1001, type: 'BUTTON', type_name: 'Pin Buttons', title: 'Pin Buttons', main_category_id: 230, currency: 'EUR', description: 'Round pins.' }, variants: [{ id: 16000, price: '3.10' }] },
    257: { product: { id: 257, type: 'T-SHIRT', type_name: 'T-Shirt', title: 'Youth Staple Tee | Bella + Canvas 3001Y', main_category_id: 15, currency: 'EUR', description: 'For kids.' }, variants: [{ id: 9575, price: '10.50' }] },
  };
  dm.printful.products.push(
    { id: 600, name: 'Pepe hoodie', thumbnail_url: I('hoodie'), variants: [
      { id: 9101, variant_id: 5001, product_id: 146, name: 'Pepe hoodie - Black / M', sku: 'HOOD-BLK-M', retail_price: '45.00', files: [{ type: 'default', preview_url: I('design') }, { type: 'preview', preview_url: I('hoodie-black') }] },
      { id: 9102, variant_id: 5002, product_id: 146, name: 'Pepe hoodie - Navy / M', sku: 'HOOD-NVY-M', files: [{ type: 'preview', preview_url: I('hoodie-navy') }] }] },
    { id: 601, name: 'Pepe mug', thumbnail_url: I('mug'), variants: [{ id: 9201, variant_id: 1320, product_id: 19, name: 'Pepe mug', files: [{ type: 'preview', preview_url: I('mug') }] }] },
    { id: 602, name: 'Pepe sticker', thumbnail_url: I('sticker'), variants: [{ id: 9301, variant_id: 10163, product_id: 358, name: 'Pepe sticker - 3x3' }] },
    { id: 603, name: 'Pepe pin', thumbnail_url: I('pin'), variants: [{ id: 9401, variant_id: 16000, product_id: 1001, name: 'Pepe pin' }] },
    { id: 604, name: 'Pepe kids tee', thumbnail_url: I('kids'), variants: [{ id: 9501, variant_id: 9575, product_id: 257, name: 'Pepe kids tee - S' }] },
  );
  dm.printful.pageMax = 2;   // so the store's products come in pages
  srv = await startServer({ ...dm.env });
  admin = client(srv.base); await admin.login();
  await admin.put('/admin/api/shop/settings', { provider: { id: 'bank', enabled: true, account_name: 'HemWeb B.V.', iban: 'NL91ABNA0417164300' } });
  // the provider itself, in this process, against the same stand-in (its own data folder)
  process.env.NODE_ENV = 'test';
  process.env.HEMWEB_DROPSHIP_MOCK = dm.base;
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hemweb-pf-unit-'));
  pfp = require('../src/modules/dropship/providers/printful');
});
after(async () => { await srv.stop(); dm.close(); });

const links = async () => (await admin.get('/admin/api/dropship/products')).json.products;
const prods = async () => (await admin.get('/admin/api/shop/products')).json.products;
const ratesCalls = () => dm.calls.filter((c) => c.path === '/api.printful.com/shipping/rates');

test('Printful: the whole store comes in by itself, page by page, with a shop category, mockups and a description', async () => {
  let r = await admin.put('/admin/api/dropship/settings', { providers: { printful: { enabled: true, api_key: 'pf-token', order_mode: 'draft', auto_import: true } } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.settings.providers.printful.auto_import, true);
  assert.ok(!JSON.stringify(r.json).includes('pf-token'), 'the token is never shown');
  const fields = (await admin.get('/admin/api/dropship/providers')).json.providers.find((p) => p.id === 'printful').fields;
  assert.deepEqual(fields.find((f) => f.name === 'auto_import'), { name: 'auto_import', label: 'Import new products by themselves and hide the ones the store stops selling', secret: false, type: 'checkbox' });

  r = await admin.post('/admin/api/dropship/sync', {});
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.added, 6, r.text);
  const pages = dm.calls.filter((c) => c.path === '/api.printful.com/store/products').map((c) => [c.query.limit, c.query.offset]);
  assert.deepEqual(pages.slice(0, 3), [['100', '0'], ['100', '2'], ['100', '4']], 'every page, 100 at a time');

  const ls = await links(), ps = await prods();
  const catOf = (spid) => [...new Set(ls.filter((l) => l.supplier_product_id === spid).map((l) => ps.find((p) => p.id === l.product_id).category))];
  assert.deepEqual(catOf('555'), ['T-shirts'], 'no catalogue product: from its name');
  // the shop's category tree (15 Dec 2026): a leaf from the catalogue product's type, under its parent
  assert.deepEqual(catOf('600'), ['Hoodies']);
  assert.deepEqual(catOf('601'), ['Mugs']);
  assert.deepEqual(catOf('602'), ['Stickers']);
  assert.deepEqual(catOf('603'), ['Pins & badges']);
  assert.deepEqual(catOf('604'), ['Kids']);
  const tree = (await admin.get('/admin/api/shop/categories')).json.categories;
  const parentOf = (n) => (tree.find((c) => c.name === n) || {}).parent;
  assert.deepEqual(['T-shirts', 'Hoodies', 'Kids', 'Mugs', 'Stickers', 'Pins & badges'].map(parentOf), ['Clothing', 'Clothing', 'Clothing', 'Accessories', 'Accessories', 'Accessories']);

  // the hoodie: both colours, the cost from the catalogue, the catalogue's description as paragraphs and a list
  const hood = ls.filter((l) => l.supplier_product_id === '600').sort((a, b) => a.id - b.id);
  assert.deepEqual(hood.map((l) => [l.supplier_variant_id, l.cost_cents]), [['9101', 2150], ['9102', 2200]]);
  const hp = ps.find((p) => p.id === hood[0].product_id);
  assert.equal(hp.name, 'Pepe hoodie – Black / M');
  // each colour's own code from Printful, for the swatches on the shop's cards (15 Dec 2026)
  assert.deepEqual(hood.map((l) => ps.find((p) => p.id === l.product_id).colour_hex), ['#0b0b0b', '#20304f']);
  assert.ok(hood.every((l) => ps.find((p) => p.id === l.product_id).category_manual === 0), 'sorted by the import, not by hand');
  const desc = hp.description;
  assert.match(desc, /<p>A soft hoodie for cold days\.<\/p>/); assert.match(desc, /<li>Double-lined hood<\/li>/);
  assert.match(hp.image, /^\/uploads\//, 'the mockup is in the media library');
  // the product as listed for import: every mockup once (not the print file), its category
  const det = (await admin.get('/admin/api/dropship/product?provider=printful&id=600')).json.product;
  assert.deepEqual(det.images, [`${dm.base}/img/hoodie.png`, `${dm.base}/img/hoodie-black.png`, `${dm.base}/img/hoodie-navy.png`]);
  assert.equal(det.category, 'Hoodies & sweatshirts');

  // the store stops selling the mug: hidden; back again: shown
  const mug = dm.printful.products.splice(dm.printful.products.findIndex((x) => x.id === 601), 1)[0];
  r = await admin.post('/admin/api/dropship/sync', {});
  assert.equal(r.json.hidden, 1, r.text);
  dm.printful.products.push(mug);
  r = await admin.post('/admin/api/dropship/sync', {});
  assert.equal(r.json.shown, 1, r.text); assert.equal(r.json.added, 0, r.text);
});

test('Printful provider: catalog(), categories, description', async () => {
  const cat = await pfp.catalog(cfg);
  assert.deepEqual(cat.map((x) => [x.id, x.category]), [['555', 'T-shirts'], ['600', 'Hoodies & sweatshirts'], ['602', 'Stickers'], ['603', 'Pins & badges'], ['604', 'Kids'], ['601', 'Mugs']]);
  assert.deepEqual(Object.keys(cat[1]).sort(), ['category', 'id', 'title']);
  const c = (title, type_name = '') => pfp.categoryOf({ title, type_name }, '', '');
  assert.equal(c('Unisex Staple T-Shirt | Bella + Canvas 3001', 'T-Shirt'), 'T-shirts');
  assert.equal(c('Unisex Long Sleeve Tee'), 'Long sleeves');
  assert.equal(c('Unisex Tank Top'), 'Tank tops');
  assert.equal(c('Dad hat'), 'Caps & hats');
  assert.equal(c('Pom-Pom Knit Cap'), 'Beanies');
  assert.equal(c('Stainless steel water bottle'), 'Bottles & tumblers');
  assert.equal(c('Enhanced Matte Paper Poster (in)'), 'Posters & prints');
  assert.equal(c('Tough Case for iPhone®'), 'Phone cases');
  assert.equal(c('Eco Tote Bag'), 'Tote bags');
  assert.equal(c('Sublimated socks'), 'Socks');
  assert.equal(c('Basic Pillow'), 'Home & living');
  assert.equal(c('Something else'), 'Accessories');
  assert.ok(pfp.CATEGORIES.includes('Hoodies & sweatshirts') && pfp.CATEGORIES.includes('Pins & badges'));
  assert.equal(pfp._test.describe('<b>x</b> & y'), '<p>x &amp; y</p>');
});

test('Printful provider: its countries, rates for an address, a state where needed, and the background question', async () => {
  assert.deepEqual(await pfp.shipList(cfg), ['NL', 'BE', 'DE', 'FR', 'US', 'CA']);
  const line = [{ name: 'Pepe hoodie', qty: 2, product_id: '600', variant_id: '9101' }];
  let r = await pfp.checkShipping(cfg, { address: customer, lines: line });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.rates[0].cents, 439);
  const sent = ratesCalls().at(-1).json;
  assert.deepEqual(sent.items, [{ variant_id: 5001, quantity: 2 }], 'asked by the catalogue variant');
  assert.equal(sent.recipient.country_code, 'NL'); assert.equal(sent.recipient.zip, '2611 AB'); assert.equal(sent.recipient.state_code, undefined);
  // not one of Printful's countries
  assert.deepEqual(await pfp.checkShipping(cfg, { address: { ...customer, country: 'RU' }, lines: line }), { ok: false, reason: 'country' });
  // refused by Printful for the country, or no rates at all
  dm.printful.refuse.DE = "Recipient: This product can't be shipped to Germany";
  r = await pfp.checkShipping(cfg, { address: { ...customer, country: 'DE', postal_code: '10115', city: 'Berlin' }, lines: line });
  assert.equal(r.ok, false); assert.equal(r.reason, 'country');
  dm.printful.noRates = ['FR'];
  assert.deepEqual(await pfp.checkShipping(cfg, { address: { ...customer, country: 'FR', postal_code: '75001', city: 'Paris' }, lines: line }), { ok: false, reason: 'country' });
  // the US needs a state; its name is sent as Printful's code; a ZIP code it refuses
  const us = { ...customer, street: '350 Fifth Avenue', city: 'New York', postal_code: '10118', country: 'US' };
  r = await pfp.checkShipping(cfg, { address: us, lines: line });
  assert.equal(r.ok, false); assert.equal(r.field, 'region');
  r = await pfp.checkShipping(cfg, { address: { ...us, region: 'New York' }, lines: line });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(ratesCalls().at(-1).json.recipient.state_code, 'NY');
  r = await pfp.checkShipping(cfg, { address: { ...us, region: 'NY', postal_code: '00000' }, lines: line });
  assert.equal(r.ok, false); assert.equal(r.field, 'postal_code'); assert.match(r.message, /Invalid ZIP code/);
  // Printful cannot be asked: no block
  dm.printful.down = true;
  r = await pfp.checkShipping(cfg, { address: customer, lines: line });
  assert.equal(r.ok, true); assert.equal(r.unchecked, true);
  dm.printful.down = false;
  // per country, with a sample address (the US: its first state); too many questions: the rest unknown
  const n0 = ratesCalls().length;
  const got = await pfp.shipProbe(cfg, { variant_id: '9101', countries: ['NL', 'DE', 'FR', 'US', 'RU'] });
  assert.deepEqual(got, [{ country: 'NL', ok: true }, { country: 'DE', ok: false }, { country: 'FR', ok: false }, { country: 'US', ok: true }, { country: 'RU', ok: false }]);
  assert.equal(ratesCalls().length, n0 + 4, 'a country Printful does not list is not asked');
  assert.equal(ratesCalls().at(-1).json.recipient.state_code, 'AL');
  dm.printful.limited = true;
  assert.deepEqual(await pfp.shipProbe(cfg, { variant_id: '9101', countries: ['NL', 'BE'] }), [{ country: 'NL', ok: null }, { country: 'BE', ok: null }]);
  dm.printful.limited = false;
  dm.printful.refuse = {}; dm.printful.noRates = [];
});

test('Printful provider: orders carry the state code and a unique external id; sent twice, the same order', async () => {
  const order = { id: 41, number: 'HW-2026-0041', customer: { ...customer, street: '350 Fifth Avenue', city: 'New York', postal_code: '10118', country: 'US', region: 'California' } };
  const lines = [{ variant_id: '9101', qty: 1, name: 'Pepe hoodie' }];
  const r = await pfp.createOrder(cfg, { order, lines, auto: false });
  assert.equal(r.status, 'draft'); assert.equal(r.supplier_order_id, String(dm.printful.orders.at(-1).id));
  const body = dm.printful.orders.at(-1).body;
  assert.equal(body.external_id, 'HW-2026-0041-41');
  assert.equal(body.recipient.state_code, 'CA'); assert.equal(body.recipient.country_code, 'US');
  assert.deepEqual(body.items, [{ sync_variant_id: 9101, quantity: 1 }]);
  // again (a retry after a timeout): Printful refuses the same external id; the order already made is used and confirmed
  const again = await pfp.createOrder(cfg, { order, lines, auto: true });
  assert.equal(again.supplier_order_id, r.supplier_order_id); assert.equal(again.status, 'confirmed');
  await assert.rejects(pfp.createOrder(cfg, { order: { ...order, id: 42, customer: { ...order.customer, region: '' } }, lines }), /state or province/);
  assert.ok(pfp._test.externalId({ id: 123456, number: 'A-VERY-LONG-ORDER-PREFIX-2026-000123' }).length <= 32);
});

test('a cart with a Shopify product and a Printful product: the countries both ship to, a refusal names the product, two supplier orders', async () => {
  let r = await admin.put('/admin/api/dropship/settings', { providers: { shopify: { enabled: true, store_url: 'shop.example.com', currency: 'USD', order_mode: 'draft' }, printful: { auto_import: false } } });
  assert.equal(r.status, 200, r.text);
  const imp = await admin.post('/admin/api/dropship/import', { provider: 'shopify', id: 'frog-tee', images: false });
  assert.equal(imp.status, 200, imp.text);
  const tee = imp.json.imported.find((x) => x.variant === 'S');
  const hoodie = (await links()).find((l) => l.supplier_variant_id === '9101');
  assert.equal((await admin.put('/admin/api/shop/settings', { countries: 'NL,BE,DE,FR' })).status, 200);
  dm.printful.refuse = { DE: "Recipient: This product can't be shipped to Germany", BE: "Recipient: This product can't be shipped to Belgium" };
  const items = [{ id: tee.product_id, qty: 1 }, { id: hoodie.product_id, qty: 1 }];

  // the country list: the store ships to NL, BE (no rates for the tee) and DE; Printful not to DE and BE: only NL
  const shopper = client(srv.base);
  let sc;
  for (const want of ['NL', 'BE', 'DE', 'FR']) { sc = await shopper.post('/shop-api/ship-countries', { items, country: want }); assert.equal(sc.status, 200, sc.text); }
  assert.deepEqual(sc.json.countries, ['NL'], sc.text);
  assert.equal(sc.json.checking, false); assert.equal(sc.json.limited, true);
  // each alone: its own countries
  assert.deepEqual((await shopper.post('/shop-api/ship-countries', { items: [items[0]] })).json.countries, ['NL', 'DE']);
  assert.deepEqual((await shopper.post('/shop-api/ship-countries', { items: [items[1]] })).json.countries, ['NL', 'FR']);

  // at the checkout: an address either supplier refuses, with the product it is about
  const at = (extra) => ({ items, customer: { ...customer, ...extra }, provider: 'bank' });
  let co = await shopper.post('/shop-api/checkout', at({ street: 'Unter den Linden 1', postal_code: '10117', city: 'Berlin', country: 'DE' }));
  assert.equal(co.status, 400, co.text);
  assert.match(co.json.error, /Pepe hoodie – Black \/ M cannot be shipped to this country/); assert.doesNotMatch(co.json.error, /Frog tee/);
  co = await shopper.post('/shop-api/checkout', at({ street: '1 Rue de Rivoli', postal_code: '75001', city: 'Paris', country: 'FR' }));
  assert.equal(co.status, 400, co.text);
  assert.match(co.json.error, /Frog tee – S cannot be shipped to this country/); assert.doesNotMatch(co.json.error, /Pepe/);
  co = await shopper.post('/shop-api/checkout', at({ street: 'Grote Markt 1', postal_code: '1000', city: 'Brussel', country: 'BE' }));
  assert.equal(co.status, 400, co.text);
  assert.match(co.json.error, /Frog tee – S, Pepe hoodie – Black \/ M cannot be shipped to this country/, 'both refuse: both named');
  co = await shopper.post('/shop-api/checkout', at({ postal_code: '9999 ZZ' }));
  assert.equal(co.status, 400, co.text); assert.match(co.json.error, /Frog tee – S cannot be shipped to this address: postal code is not valid/);

  // Printful cannot be asked: no block, as with any supplier
  dm.printful.down = true;
  co = await shopper.post('/shop-api/checkout', at({}));
  dm.printful.down = false;
  assert.equal(co.status, 200, co.text);

  // paid: one order to each supplier with its own lines, the same address
  const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  assert.equal((await admin.put(`/admin/api/shop/orders/${o.id}/status`, { status: 'paid' })).status, 200);
  let rows = [];
  for (let i = 0; i < 50 && rows.length < 2; i++) { await new Promise((x) => setTimeout(x, 100)); rows = (await admin.get('/admin/api/dropship/orders')).json.orders.filter((x) => x.order_id === o.id); }
  assert.deepEqual(rows.map((x) => x.provider).sort(), ['printful', 'shopify']);
  const sh = rows.find((x) => x.provider === 'shopify'), pf = rows.find((x) => x.provider === 'printful');
  assert.deepEqual(sh.lines.map((l) => [l.variant_id, l.qty]), [['101', 1]]);
  assert.deepEqual(pf.lines.map((l) => [l.variant_id, l.qty]), [['9101', 1]]);
  assert.equal(sh.status, 'manual', 'no Admin API token: ordered by hand with the cart link');
  assert.equal(pf.status, 'draft'); assert.equal(pf.supplier_order_id, String(dm.printful.orders.at(-1).id));
  const sent = dm.printful.orders.at(-1).body;
  assert.deepEqual(sent.items, [{ sync_variant_id: 9101, quantity: 1 }]);
  assert.equal(sent.recipient.zip, '2611 AB'); assert.equal(sent.recipient.country_code, 'NL');
  assert.equal(sent.external_id, `${o.number.replace(/[^A-Za-z0-9_-]/g, '')}-${o.id}`);
  assert.match(sh.message, /shop\.example\.com\/cart\/101:1\?/);
  dm.printful.refuse = {};
});

test('sorting supplier products into the category tree: an old flat category moves, the owner’s own choice stays (15 Dec 2026)', async () => {
  const ls = await links(), ps = await prods();
  const mugId = ls.find((l) => l.supplier_product_id === '601').product_id;
  const hood = ls.filter((l) => l.supplier_product_id === '600').map((l) => l.product_id);
  // as an older import left them: the hoodie in Printful's old flat category; the mug moved by the owner
  for (const id of hood) assert.equal((await admin.put('/admin/api/shop/products/' + id, { category: 'Hoodies & sweatshirts', category_source: 'auto' })).status, 200);
  await admin.put('/admin/api/shop/products/' + mugId, { category: 'Gifts' });
  let r = await admin.post('/admin/api/shop/categories/sort-products', {});
  assert.equal(r.status, 200, r.text);
  const now = await prods();
  assert.deepEqual([...new Set(hood.map((id) => now.find((p) => p.id === id).category))], ['Hoodies']);
  assert.equal(now.find((p) => p.id === mugId).category, 'Gifts', 'chosen by hand: never moved');
  assert.ok(!r.json.categories.some((c) => c.name === 'Hoodies & sweatshirts'), 'the empty old category is gone');
  r = await admin.post('/admin/api/shop/categories/sort-products', {});
  assert.equal(r.json.result.moved, 0, 'idempotent');
  assert.ok(ps.length);
});
