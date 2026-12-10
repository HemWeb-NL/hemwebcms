'use strict';
// Custom merch suppliers (against a stand-in): CJdropshipping print on demand (your design sent as podProperties, the
// print file served at an unguessable address), Contrado (products added by their code, a lighter ships without fuel,
// orders by hand with the print file, its countries), TrepStar (USB sticks by product ID: manual by default, a draft
// kept in the CMS, test orders until "Live", status and tracking, duplicates) and new Printify products from a
// blueprint with an image of the media library.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, client } = require('./helpers');
const { dropshipMock } = require('./fixtures/dropship-mock');

let srv, admin, dm, logo;
const customer = { name: 'Sanne de Vries', email: 'sanne@example.com', phone: '0612345678', street: 'Kerkstraat 12a', postal_code: '2611 AB', city: 'Delft', country: 'NL' };
const SCREEN = { 'x-hemweb-screen': '1', Accept: 'text/html' };
const FORM = { ...SCREEN, 'Content-Type': 'application/x-www-form-urlencoded' };

// a transparent PNG logo (the print file), uploaded to the media library: stored as WebP, the original kept
let LOGO_PNG;
async function upload(buf, name) {
  const fd = new FormData();
  fd.append('files', new Blob([buf], { type: 'image/png' }), name);
  const r = await fetch(srv.base + '/admin/api/media', { method: 'POST', body: fd, headers: { Cookie: admin.cookieHeader(), 'X-CSRF-Token': admin.csrf, Origin: srv.base, 'User-Agent': admin.ua } });
  const j = await r.json();
  assert.equal(r.status, 201, JSON.stringify(j));
  return j.saved[0];
}

before(async () => {
  dm = await dropshipMock();
  srv = await startServer({ ...dm.env });
  admin = client(srv.base); await admin.login();
  await admin.put('/admin/api/shop/settings', { provider: { id: 'bank', enabled: true, account_name: 'HemWeb B.V.', iban: 'NL91ABNA0417164300' } });
  const sharp = require('sharp');
  LOGO_PNG = await sharp({ create: { width: 300, height: 200, channels: 4, background: { r: 0, g: 160, b: 60, alpha: 0.6 } } }).png().toBuffer();
  logo = await upload(LOGO_PNG, 'pepe-logo.png');
  // the address suppliers fetch the print files from
  assert.equal((await admin.put('/admin/api/shop/settings', { public_url: 'https://pepe.example' })).status, 200);
  process.env.NODE_ENV = 'test';
  process.env.DATA_DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'hemweb-sup-unit-'));
});
after(async () => { await srv.stop(); dm.close(); });

const shopProducts = async () => (await admin.get('/admin/api/shop/products')).json.products;
async function paidOrder(productId, extra = {}) {
  const co = await client(srv.base).post('/shop-api/checkout', { items: [{ id: productId, qty: 1 }], customer: { ...customer, ...extra }, provider: 'bank' });
  assert.equal(co.status, 200, co.text);
  const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  assert.equal((await admin.put(`/admin/api/shop/orders/${o.id}/status`, { status: 'paid' })).status, 200);
  let row;
  for (let i = 0; i < 50 && !row; i++) { await new Promise((r) => setTimeout(r, 100)); row = (await admin.get('/admin/api/dropship/orders')).json.orders.find((x) => x.order_id === o.id); }
  assert.ok(row, 'the supplier order is there');
  return { o, row };
}

test('CJ print on demand: the design goes with the order as podProperties; the print file is the original upload', async () => {
  assert.equal((await admin.put('/admin/api/dropship/settings', { providers: { cj: { enabled: true, api_key: 'CJ-good-key', order_mode: 'auto' } } })).status, 200);
  const det = (await admin.get('/admin/api/dropship/product?provider=cj&id=P-POD')).json.product;
  assert.equal(det.pod, true, 'a customisable product is marked');
  const imp = await admin.post('/admin/api/dropship/import', { provider: 'cj', id: 'P-POD', images: false });
  assert.equal(imp.status, 200, imp.text);
  const pid = imp.json.imported[0].product_id;

  // a design needs an image of the media library (or a text), and an area for CJ
  let r = await admin.put(`/admin/api/dropship/products/${pid}/design`, { image: '/uploads/nope.webp', area: 'LogoArea' });
  assert.equal(r.status, 400); assert.match(r.json.error, /media library/);
  r = await admin.put(`/admin/api/dropship/products/${pid}/design`, { image: logo.url, area: 'LogoArea' });
  assert.equal(r.status, 200, r.text);
  const file = r.json.design.print_file;
  assert.match(file, new RegExp(`^https://pepe\\.example/print-files/[a-f0-9]{32}/${logo.id}\\.png$`), file);

  // the print file is public by its token, and it is the original PNG (not the library's WebP)
  const local = srv.base + new URL(file).pathname;
  const got = await fetch(local);
  assert.equal(got.status, 200); assert.equal(got.headers.get('content-type'), 'image/png');
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(LOGO_PNG), 'the original bytes');
  assert.equal((await fetch(local.replace(/[a-f0-9]{32}/, '0'.repeat(32)))).status, 404, 'a wrong token finds nothing');
  assert.equal((await fetch(local.replace(`/${logo.id}.png`, `/${logo.id + 999}.png`))).status, 404, 'only the design\'s own images');

  const { row } = await paidOrder(pid);
  assert.equal(row.status, 'confirmed', row.message); assert.match(row.message, /with your design on 1 product/);
  const sent = dm.calls.filter((c) => c.path.endsWith('createOrderV2')).at(-1).json;
  assert.equal(sent.products.length, 1);
  assert.equal(sent.products[0].vid, 'V-USB16');
  assert.equal(typeof sent.products[0].podProperties, 'string', 'CJ takes it as a JSON text');
  assert.deepEqual(JSON.parse(sent.products[0].podProperties), [{ areaName: 'LogoArea', links: [file], type: '1' }]);

  // text only (podText), and a design without its area: refused before anything is ordered at CJ
  r = await admin.put(`/admin/api/dropship/products/${pid}/design`, { kind: 'text', text: 'PEPE', area: 'LogoArea' });
  assert.equal(r.status, 200, r.text);
  await paidOrder(pid);
  assert.deepEqual(JSON.parse(dm.calls.filter((c) => c.path.endsWith('createOrderV2')).at(-1).json.products[0].podProperties), [{ areaName: 'LogoArea', podText: 'PEPE' }]);
  await admin.put(`/admin/api/dropship/products/${pid}/design`, { image: logo.id, area: '' });
  const n = dm.calls.filter((c) => c.path.endsWith('createOrderV2')).length;
  const { row: failed } = await paidOrder(pid);
  assert.equal(failed.status, 'failed'); assert.match(failed.message, /design area/);
  assert.equal(dm.calls.filter((c) => c.path.endsWith('createOrderV2')).length, n, 'nothing sent to CJ');
  // no design: a plain order without podProperties
  assert.equal((await admin.del(`/admin/api/dropship/products/${pid}/design`)).json.ok, true);
  await paidOrder(pid);
  assert.deepEqual(dm.calls.filter((c) => c.path.endsWith('createOrderV2')).at(-1).json.products, [{ vid: 'V-USB16', quantity: 1 }]);
});

test('CJ podProperties: POD 3.0 needs a preview, at most 500 characters', () => {
  const { podProperties } = require('../src/modules/dropship/providers/cj')._test;
  assert.equal(podProperties(null), null);
  assert.equal(podProperties({ kind: 'pod3', links: ['https://x.nl/a.png'], preview: 'https://x.nl/b.png' }), '[{"links":["https://x.nl/a.png"],"effectImgs":["https://x.nl/b.png"]}]');
  assert.throws(() => podProperties({ kind: 'pod3', links: ['https://x.nl/a.png'], preview: '' }), /preview/);
  assert.throws(() => podProperties({ kind: 'image', area: 'LogoArea', links: ['https://x.nl/' + 'a'.repeat(500) + '.png'] }), /500 characters/);
});

test('Contrado: a Zippo added by its code ships without fuel, to its countries only, ordered by hand with the print file', async () => {
  let r = await admin.put('/admin/api/dropship/settings', { providers: { contrado: { enabled: true, countries: 'NL, BE, DE, GB' } } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.settings.providers.contrado.ready, true, 'no key needed');
  assert.equal(r.json.settings.providers.contrado.order_mode, 'manual', 'by hand unless chosen otherwise');
  const prov = (await admin.get('/admin/api/dropship/providers')).json.providers.find((p) => p.id === 'contrado');
  assert.ok(prov && /Zippo/.test(prov.help));

  r = await admin.post('/admin/api/dropship/items', { provider: 'contrado', id: 'nope id!', title: 'x', cost: '1' });
  assert.equal(r.status, 400); assert.match(r.json.error, /product id/);
  r = await admin.post('/admin/api/dropship/items', { provider: 'cj', id: 'X1', title: 'x', cost: '1' });
  assert.equal(r.status, 400, 'CJ lists its own products');
  r = await admin.post('/admin/api/dropship/items', { provider: 'contrado', id: 'ZIPPO-CHROME', title: 'Pepe Zippo lighter', cost: '84.00', currency: 'USD', image: logo.url, url: 'https://www.contrado.com/custom-lighters', countries: '', description: 'Genuine Zippo with the Pepe logo.', design: { image: logo.id } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.item.no_fuel, true, 'a lighter is marked by itself');
  assert.equal(r.json.imported.length, 1);
  const pid = r.json.imported[0].product_id;
  assert.equal(r.json.imported[0].cost_cents, Math.round(8400 / 1.1));
  const prod = (await shopProducts()).find((p) => p.id === pid);
  assert.equal(prod.image, logo.url, 'the photo from the media library');
  assert.match(prod.description, /Genuine Zippo/); assert.match(prod.description, /Ships without fuel/);
  assert.ok((await admin.get(`/admin/api/dropship/products/${pid}/design`)).json.design.print_file);
  assert.deepEqual((await admin.get('/admin/api/dropship/search?provider=contrado&q=zippo')).json.items.map((i) => i.id), ['ZIPPO-CHROME']);

  // the countries: the shop offers only Contrado's; an address elsewhere is refused before payment
  assert.equal((await admin.put('/admin/api/shop/settings', { countries: 'NL,BE,DE,FR' })).status, 200);
  const shopper = client(srv.base);
  const sc = await shopper.post('/shop-api/ship-countries', { items: [{ id: pid, qty: 1 }], country: 'NL' });
  assert.equal(sc.status, 200, sc.text); assert.deepEqual(sc.json.countries, ['NL', 'BE', 'DE'], sc.text);
  const co = await shopper.post('/shop-api/checkout', { items: [{ id: pid, qty: 1 }], customer: { ...customer, street: '1 rue de Rivoli', postal_code: '75001', city: 'Paris', country: 'FR' }, provider: 'bank' });
  assert.equal(co.status, 400, co.text); assert.match(co.json.error, /Pepe Zippo lighter cannot be shipped to this country/);

  // paid: listed to order by hand, with the product code, the print file and the address; no "place and pay"
  const { row } = await paidOrder(pid);
  assert.equal(row.status, 'manual');
  assert.match(row.message, /contrado\.com: 1× Pepe Zippo lighter \(Contrado ZIPPO-CHROME, print file https:\/\/pepe\.example\/print-files\/[a-f0-9]{32}\/\d+\.png\)/);
  assert.match(row.message, /Kerkstraat 12A/);
  const page = (await admin.get('/admin/screen/dropship/orders', SCREEN)).text;
  assert.match(page, /Order at contrado\.com/); assert.match(page, /https:\/\/www\.contrado\.com\/custom-lighters/);
  const conf = await admin.post(`/admin/api/dropship/orders/${row.id}/confirm`, {});
  assert.equal(conf.json.results[0].status, 'manual', 'confirming cannot place it either');
  // ordered by hand, then shipped: the shop order ships
  let m = await admin.post(`/admin/api/dropship/orders/${row.id}/ordered`, { supplier_order_id: 'CON-123' });
  assert.equal(m.json.results[0].status, 'confirmed');
  m = await admin.post(`/admin/api/dropship/orders/${row.id}/ordered`, { tracking_code: 'RM123GB', carrier: 'Royal Mail' });
  assert.equal(m.json.results[0].status, 'shipped');

  // the cost changes: the sync follows; the item removed: not for sale any more
  await admin.post('/admin/api/dropship/items', { provider: 'contrado', id: 'ZIPPO-CHROME', title: 'Pepe Zippo lighter', cost: '88.00', currency: 'USD', import: false });
  await admin.post('/admin/api/dropship/sync', { product_id: pid });
  assert.equal((await admin.get('/admin/api/dropship/products')).json.products.find((l) => l.product_id === pid).cost_cents, Math.round(8800 / 1.1));
  assert.equal((await admin.del('/admin/api/dropship/items/contrado/ZIPPO-CHROME')).json.ok, true);
  await admin.post('/admin/api/dropship/sync', { product_id: pid });
  assert.equal((await shopProducts()).find((p) => p.id === pid).stock, 0);
  await admin.put('/admin/api/shop/settings', { countries: '' });
});

test('TrepStar: USB sticks by product ID; manual by default, a draft kept here, test orders until live, status and tracking', async () => {
  let r = await admin.put('/admin/api/dropship/settings', { providers: { trepstar: { enabled: true, api_key: 'ts-wrong' } } });
  assert.equal(r.json.settings.providers.trepstar.order_mode, 'manual');
  assert.ok(!JSON.stringify(r.json).includes('ts-wrong'), 'the key is never shown');
  r = await admin.post('/admin/api/dropship/test', { provider: 'trepstar' });
  assert.equal(r.status, 400); assert.match(r.json.error, /Incorrect email or password/);
  await admin.put('/admin/api/dropship/settings', { providers: { trepstar: { api_key: 'ts-key', mail_method: 'rtrackstandard' } } });
  r = await admin.post('/admin/api/dropship/test', { provider: 'trepstar' });
  assert.equal(r.status, 200, r.text); assert.match(r.json.message, /test orders/);

  r = await admin.post('/admin/api/dropship/items', { provider: 'trepstar', id: '139610', title: 'Pepe USB stick 16 GB', cost: '10.00', currency: 'USD', price_cents: 2495, image: logo.id });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.item.no_fuel, false);
  const pid = r.json.imported[0].product_id;
  assert.equal(r.json.imported[0].price_cents, 2495, 'the price set on the item');

  // manual: nothing sent
  const n = () => dm.calls.filter((c) => c.path === '/www.trepstar.com/custdata.asp').length;
  const before = n();
  let { o, row } = await paidOrder(pid);
  assert.equal(row.status, 'manual'); assert.equal(n(), before);
  // as a draft: kept in the CMS (TrepStar has no drafts), still nothing sent
  r = await admin.post('/admin/api/dropship/orders/forward', { order_id: o.id, mode: 'draft' });
  assert.equal(r.json.results[0].status, 'draft', r.text); assert.equal(n(), before);
  // confirmed: sent as a test order
  r = await admin.post(`/admin/api/dropship/orders/${row.id}/confirm`, {});
  assert.equal(r.status, 200, r.text);
  row = r.json.results[0];
  assert.equal(row.status, 'confirmed'); assert.match(row.message, /TEST order/);
  assert.equal(row.supplier_order_id, o.number);
  const sent = Object.fromEntries(new URLSearchParams(dm.calls.filter((c) => c.path === '/www.trepstar.com/custdata.asp').at(-1).body));
  assert.equal(sent.mode, 'test'); assert.equal(sent.productid, '139610'); assert.equal(sent.quantity, '1'); assert.equal(sent.invoice, o.number);
  assert.equal(sent.addr, 'Kerkstraat 12A'); assert.equal(sent.country, 'NL'); assert.equal(sent.zip, '2611 AB'); assert.equal(sent.typeMailMethod, 'rtrackstandard');
  assert.equal(sent.bSendOrderNotificationEmail, '0', 'the customer gets the shop\'s mail, not TrepStar\'s');
  assert.equal(sent.source, 'cdfulfill'); assert.equal(sent.ordermethod, 'url');

  // status: processing (a test order), then shipped with a USPS tracking number
  r = await admin.post(`/admin/api/dropship/orders/${row.id}/refresh`, {});
  assert.equal(r.json.order.status, 'confirmed'); assert.equal(r.json.order.supplier_status, 'processing: test order');
  dm.trepstar.status[o.number] = { status: 'SHIPPED', err: '0', method: 'standard+tracking', tracking: '9400111' };
  r = await admin.post(`/admin/api/dropship/orders/${row.id}/refresh`, {});
  assert.equal(r.json.order.status, 'shipped');
  assert.deepEqual(r.json.order.tracking, [{ carrier: 'USPS (standard+tracking)', code: '9400111', url: 'https://www.endicia.com/tracking/?pic=9400111' }]);

  // live: mode=prod; sent twice (a retry): TrepStar's "duplicate" is the same order
  await admin.put('/admin/api/dropship/settings', { providers: { trepstar: { live: true, order_mode: 'auto' } } });
  ({ o, row } = await paidOrder(pid));
  assert.equal(row.status, 'confirmed', row.message); assert.match(row.message, /placed/);
  assert.equal(Object.fromEntries(new URLSearchParams(dm.calls.filter((c) => c.path === '/www.trepstar.com/custdata.asp').at(-1).body)).mode, 'prod');
  r = await admin.post('/admin/api/dropship/orders/forward', { order_id: o.id, mode: 'auto' });
  assert.equal(r.json.results[0].status, 'confirmed'); assert.match(r.json.results[0].message, /sent before/);

  // a product of another account: refused with TrepStar's reason
  await admin.post('/admin/api/dropship/items', { provider: 'trepstar', id: '555000', title: 'Not mine', cost: '9' });
  const other = (await admin.get('/admin/api/dropship/products')).json.products.find((l) => l.provider === 'trepstar' && l.supplier_product_id === '555000');
  ({ row } = await paidOrder(other.product_id));
  assert.equal(row.status, 'failed'); assert.match(row.message, /does not belong to this account\. \(000555\)/);

  // a US address needs a state
  assert.equal((await admin.put('/admin/api/shop/settings', { countries: 'NL,BE,US' })).status, 200);
  const co = await client(srv.base).post('/shop-api/checkout', { items: [{ id: pid, qty: 1 }], customer: { ...customer, street: '1 Main St', postal_code: '10001', city: 'New York', country: 'US', region: '' }, provider: 'bank' });
  assert.equal(co.status, 400, co.text); assert.match(co.json.error, /state/i, "the shop (and TrepStar) need the state");
  await admin.put('/admin/api/shop/settings', { countries: '' });
});

test('TrepStar provider: its error answers', () => {
  const { failure, invoiceOf } = require('../src/modules/dropship/providers/trepstar')._test;
  assert.equal(failure('<b>[SUCCESS]</b>'), null);
  assert.deepEqual(failure('[ERRORMSGBEGIN] ERRCODE#000013 [FAILURE] Name was blank. [ERRORMSGEND]'), { code: '000013', message: 'Name was blank.' });
  assert.equal(failure('Server error').code, '');
  assert.equal(invoiceOf({ number: 'HW-2026-0001<x>' }), 'HW-2026-0001x');
});

test('Printify: a new product from a blueprint with an image of the media library, then imported', async () => {
  assert.equal((await admin.put('/admin/api/dropship/settings', { providers: { printify: { enabled: true, api_key: 'pfy-token', order_mode: 'draft' } } })).status, 200);
  let r = await admin.get('/admin/api/dropship/printify/blueprints?q=keychain');
  assert.equal(r.status, 200, r.text); assert.deepEqual(r.json.blueprints.map((b) => b.id), [5341]);
  r = await admin.get('/admin/api/dropship/printify/providers?blueprint=5341');
  assert.deepEqual(r.json.providers.map((p) => p.id), [26, 99]);
  r = await admin.get('/admin/api/dropship/printify/variants?blueprint=5341&print_provider=99');
  assert.deepEqual(r.json.positions, ['front']);

  r = await admin.post('/admin/api/dropship/printify/create', { blueprint_id: 5341, print_provider_id: 99, title: 'Pepe keychain', price_cents: 1200, image: logo.id, position: 'back' });
  assert.equal(r.status, 400); assert.match(r.json.error, /no print area "back"/);
  r = await admin.post('/admin/api/dropship/printify/create', { blueprint_id: 5341, print_provider_id: 99, title: 'Pepe keychain', price_cents: 1200, image: logo.id, variants: [70001] });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.printify_product_id, 'pfy1'); assert.equal(r.json.imported.length, 1);
  assert.equal(r.json.imported[0].cost_cents, Math.round(450 / 1.1));
  const up = dm.printify.uploads.at(-1).body;
  assert.ok(Buffer.from(up.contents, 'base64').equals(LOGO_PNG), 'the original PNG is uploaded'); assert.match(up.file_name, /\.png$/);
  const made = dm.printify.products.at(-1).body;
  assert.equal(made.blueprint_id, 5341); assert.equal(made.print_provider_id, 99);
  assert.deepEqual(made.variants, [{ id: 70001, price: 1200, is_enabled: true }]);
  assert.deepEqual(made.print_areas, [{ variant_ids: [70001], placeholders: [{ position: 'front', images: [{ id: 'img1', x: 0.5, y: 0.5, scale: 1, angle: 0 }] }] }]);
  // no print provider given: the first one
  r = await admin.post('/admin/api/dropship/printify/create', { blueprint_id: 5341, title: 'Pepe keychain 2', price_cents: 1300, image: logo.url, import: false });
  assert.equal(r.status, 200, r.text); assert.equal(dm.printify.products.at(-1).body.print_provider_id, 26);
  assert.equal(dm.printify.products.at(-1).body.variants.length, 2, 'all variants');
});

test('the Custom products screen: add an item by its id, attach a design', async () => {
  let page = await admin.get('/admin/screen/dropship/custom', SCREEN);
  assert.equal(page.status, 200);
  assert.match(page.text, /Add a product by its supplier id/); assert.match(page.text, /Designs on imported products/); assert.match(page.text, /New Printify product/);
  assert.match(page.text, /pepe-logo\.png/, 'the media library to choose from');
  const form = new URLSearchParams({ provider: 'contrado', id: 'TOTE-1', title: 'Pepe tote bag', cost: '19,50', currency: 'GBP', image: String(logo.id), design_image: String(logo.id), no_fuel: 'auto', countries: 'NL BE' });
  page = await admin.post('/admin/screen/dropship/custom/item', form.toString(), FORM);
  assert.equal(page.status, 200); assert.match(page.text, /Imported 1 product: Pepe tote bag/);
  const it = (await admin.get('/admin/api/dropship/items?provider=contrado')).json.items.find((x) => x.id === 'TOTE-1');
  assert.equal(it.cost_cents, 1950); assert.equal(it.no_fuel, false); assert.deepEqual(it.countries, ['NL', 'BE']);
  const link = (await admin.get('/admin/api/dropship/products')).json.products.find((l) => l.supplier_product_id === 'TOTE-1');
  assert.ok((await admin.get(`/admin/api/dropship/products/${link.product_id}/design`)).json.design.print_file, 'the print file is attached');
  page = await admin.post(`/admin/screen/dropship/custom/design/${link.product_id}`, new URLSearchParams({ kind: 'text', text: 'PEPE', area: 'Front', image: '', preview: '' }).toString(), FORM);
  assert.match(page.text, /Design saved/);
  assert.equal((await admin.get(`/admin/api/dropship/products/${link.product_id}/design`)).json.design.text, 'PEPE');
  assert.equal((await client(srv.base).get('/admin/api/dropship/items')).status, 401);
});
