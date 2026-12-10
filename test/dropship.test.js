'use strict';
// Dropshipping (CJdropshipping, Printful and a Shopify store against a stand-in): keys stored encrypted, search, import as shop
// products with photos and the price from the markup rules, a paid order sent on to the supplier (automatic and
// draft + confirm), tracking back on the order, the stock/price sync; and free images (Openverse, Wikimedia) and the
// AI's guide to every feature.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { dropshipMock } = require('./fixtures/dropship-mock');

let srv, admin, dm;
const customer = { name: 'Sanne de Vries', email: 'sanne@example.com', phone: '0612345678', street: 'Kerkstraat 12a', postal_code: '2611 AB', city: 'Delft', country: 'NL' };
before(async () => {
  dm = await dropshipMock();
  srv = await startServer({ ...dm.env });
  admin = client(srv.base); await admin.login();
  await admin.put('/admin/api/shop/settings', { provider: { id: 'bank', enabled: true, account_name: 'HemWeb B.V.', iban: 'NL91ABNA0417164300' } });
});
after(async () => { await srv.stop(); dm.close(); });

const saveCj = (extra = {}) => admin.put('/admin/api/dropship/settings', { providers: { cj: { enabled: true, api_key: 'CJ-good-key', order_mode: 'auto', ...extra } } });

test('supplier keys are kept encrypted and never shown; a wrong key is reported', async () => {
  let r = await admin.put('/admin/api/dropship/settings', { providers: { cj: { enabled: true, api_key: 'CJ-wrong-key' } } });
  assert.equal(r.status, 200);
  assert.notEqual(r.json.settings.providers.cj.api_key, 'CJ-wrong-key');
  r = await admin.post('/admin/api/dropship/test', { provider: 'cj' });
  assert.equal(r.status, 400); assert.match(r.json.error, /Invalid API key/);
  r = await saveCj();
  assert.equal(r.json.settings.providers.cj.ready, true);
  assert.ok(!JSON.stringify(r.json).includes('CJ-good-key'));
  r = await admin.post('/admin/api/dropship/test', { provider: 'cj' });
  assert.equal(r.status, 200, r.text); assert.match(r.json.message, /Connected/);
  // an empty key field keeps the saved key
  r = await admin.put('/admin/api/dropship/settings', { providers: { cj: { api_key: '' } } });
  assert.equal(r.json.settings.providers.cj.ready, true);
  assert.equal((await client(srv.base).get('/admin/api/dropship/settings')).status, 401);
});

test('search, import with photos and the price from the rules, and a paid order goes to CJ', async () => {
  await saveCj();
  // cost in USD → EUR with the ECB rate (1.10), +80 %, at least € 3 profit, +21 % VAT, rounded up to ,95
  const s = await admin.get('/admin/api/dropship/search?provider=cj&q=case');
  assert.equal(s.status, 200, s.text);
  const item = s.json.items.find((i) => i.id === 'P-CASE');
  assert.equal(item.cost_shop_cents, 227); assert.equal(item.suggested_price_cents, 695);
  const det = (await admin.get('/admin/api/dropship/product?provider=cj&id=P-CASE')).json.product;
  assert.deepEqual(det.variants.map((v) => [v.id, v.name, v.stock]), [['V-BLACK', 'Black', 40], ['V-RED', 'Red', 5]]);

  const imp = await admin.post('/admin/api/dropship/import', { provider: 'cj', id: 'P-CASE', category: 'Phone cases' });
  assert.equal(imp.status, 200, imp.text);
  assert.equal(imp.json.imported.length, 2); assert.ok(imp.json.images >= 1);
  const prods = (await admin.get('/admin/api/shop/products')).json.products;
  const black = prods.find((p) => p.id === imp.json.imported[0].product_id);
  assert.equal(black.name, 'Clear phone case – Black'); assert.equal(black.price_cents, 695); assert.equal(black.stock, 40); assert.equal(black.category, 'Phone cases');
  // the variants are one product in the shop, the colour an option (10 Dec 2026)
  assert.equal(black.group_key, 'ds:cj:P-CASE'); assert.deepEqual(black.options, { Colour: 'Black' });
  assert.deepEqual(prods.find((p) => p.id === imp.json.imported[1].product_id).options, { Colour: 'Red' });
  assert.match(black.image, /^\/uploads\//, 'the photo is in the media library');
  assert.doesNotMatch(black.description, /<script/, 'supplier HTML is cleaned');
  // importing again updates the same products
  const again = await admin.post('/admin/api/dropship/import', { provider: 'cj', id: 'P-CASE', images: false });
  assert.deepEqual(again.json.imported.map((x) => x.product_id), imp.json.imported.map((x) => x.product_id));

  // a customer buys it; once paid, the order goes to CJ (automatic: paid from the CJ balance)
  const co = await client(srv.base).post('/shop-api/checkout', { items: [{ id: black.id, qty: 2 }], customer, provider: 'bank' });
  assert.equal(co.status, 200, co.text);
  const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  assert.equal((await admin.put(`/admin/api/shop/orders/${o.id}/status`, { status: 'paid' })).status, 200);
  let row;
  for (let i = 0; i < 40 && !row; i++) { await new Promise((r) => setTimeout(r, 100)); row = (await admin.get('/admin/api/dropship/orders')).json.orders.find((x) => x.order_id === o.id); }
  assert.ok(row, 'the supplier order is there');
  assert.equal(row.status, 'confirmed'); assert.match(row.supplier_order_id, /^CJ-ORDER-/);
  const sent = dm.calls.filter((c) => c.path.endsWith('createOrderV2')).at(-1).json;
  assert.equal(sent.payType, 2); assert.equal(sent.logisticName, 'CJPacket Ordinary'); assert.equal(sent.shippingZip, '2611 AB');
  assert.deepEqual(sent.products, [{ vid: 'V-BLACK', quantity: 2 }]);
  // tracking comes back onto the order
  const rf = await admin.post(`/admin/api/dropship/orders/${row.id}/refresh`, {});
  assert.equal(rf.json.order.status, 'shipped'); assert.equal(rf.json.order.tracking[0].code, 'CJTRACK123');
  const ev = (await admin.get('/admin/api/shop/orders/' + o.id)).json;
  assert.ok(JSON.stringify(ev).includes('CJTRACK123'), 'the tracking code is on the order');
});

test('draft mode: created unpaid at the supplier, confirmed by the owner', async () => {
  await saveCj({ order_mode: 'draft' });
  const prod = (await admin.get('/admin/api/dropship/products')).json.products.find((p) => p.supplier_variant_id === 'V-RED');
  await client(srv.base).post('/shop-api/checkout', { items: [{ id: prod.product_id, qty: 1 }], customer, provider: 'bank' });
  const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  await admin.put(`/admin/api/shop/orders/${o.id}/status`, { status: 'paid' });
  let row;
  for (let i = 0; i < 40 && !row; i++) { await new Promise((r) => setTimeout(r, 100)); row = (await admin.get('/admin/api/dropship/orders')).json.orders.find((x) => x.order_id === o.id); }
  assert.equal(row.status, 'draft');
  assert.equal(dm.calls.filter((c) => c.path.endsWith('createOrderV2')).at(-1).json.payType, 3, 'not paid');
  const c = await admin.post(`/admin/api/dropship/orders/${row.id}/confirm`, {});
  assert.equal(c.status, 200, c.text); assert.equal(c.json.results[0].status, 'confirmed');
  assert.ok(dm.calls.some((x) => x.path.endsWith('/shopping/pay/payBalance')));
  // the owner is told a draft waits
  const n = (await admin.get('/admin/api/notifications')).json;
  assert.ok(JSON.stringify(n).includes('waits for your confirmation'));
});

test('stock and price sync; a price set by hand stays', async () => {
  const before = (await admin.get('/admin/api/dropship/products')).json.products;
  const red = before.find((p) => p.supplier_variant_id === 'V-RED');
  await admin.put(`/admin/api/shop/products/${red.product_id}`, { stock: 0, price_cents: 1 });
  await admin.put(`/admin/api/dropship/products/${red.product_id}`, { auto_price: true });
  const r = await admin.post('/admin/api/dropship/sync', {});
  assert.equal(r.status, 200, r.text); assert.ok(r.json.updated >= 2);
  const p = (await admin.get('/admin/api/shop/products')).json.products.find((x) => x.id === red.product_id);
  assert.equal(p.stock, 5); assert.ok(p.price_cents > 600, 'the price follows the cost again');
  const imp = await admin.post('/admin/api/dropship/import', { provider: 'cj', id: 'P-CASE', variants: ['V-RED'], price_cents: 1295, images: false });
  assert.equal(imp.json.imported[0].price_cents, 1295);
  await admin.post('/admin/api/dropship/sync', {});
  assert.equal((await admin.get('/admin/api/shop/products')).json.products.find((x) => x.id === red.product_id).price_cents, 1295);
});

test('Printful: designed products import with their cost; orders as a draft', async () => {
  await admin.put('/admin/api/dropship/settings', { providers: { printful: { enabled: true, api_key: 'pf-token', order_mode: 'draft' } } });
  const s = await admin.get('/admin/api/dropship/search?provider=printful&q=tee');
  assert.equal(s.json.items[0].id, '555');
  const imp = await admin.post('/admin/api/dropship/import', { provider: 'printful', id: '555', images: false });
  assert.equal(imp.status, 200, imp.text);
  assert.equal(imp.json.imported[0].cost_cents, 925);
});

test('Shopify: a store\'s products with its prices; new ones come in by themselves, dropped ones are hidden; draft orders', async () => {
  let r = await admin.put('/admin/api/dropship/settings', { providers: { shopify: { enabled: true, store_url: 'shop.example.com', currency: 'USD', order_mode: 'draft' } } });
  assert.equal(r.status, 200, r.text);
  r = await admin.post('/admin/api/dropship/test', { provider: 'shopify' });
  assert.equal(r.status, 200, r.text); assert.match(r.json.message, /Frog shop: 2 products/);
  const s = await admin.get('/admin/api/dropship/search?provider=shopify&q=mug');
  assert.deepEqual(s.json.items.map((i) => i.id), ['frog-mug']);
  assert.equal(s.json.items[0].cost_cents, 1200);
  const imp = await admin.post('/admin/api/dropship/import', { provider: 'shopify', id: 'frog-tee', images: false });
  assert.equal(imp.status, 200, imp.text);
  assert.equal(imp.json.imported.length, 2);
  const small = imp.json.imported.find((x) => x.variant === 'S'), medium = imp.json.imported.find((x) => x.variant === 'M');
  assert.ok(Math.abs(small.cost_cents - 2273) <= 1, `$25 at 1.10 is about €22.73 (${small.cost_cents})`);
  assert.equal(medium.stock, 0, 'a sold-out size is not for sale');
  // one product with a size to choose (10 Dec 2026): S for sale, M sold out, nothing chosen for the customer
  const tee = (await admin.get('/admin/api/shop/products')).json.products.find((p) => p.id === small.product_id);
  assert.equal(tee.group_key, 'ds:shopify:frog-tee'); assert.deepEqual(tee.options, { Size: 'S' });
  const page = (await client(srv.base).get('/product/' + tee.slug)).text;
  assert.match(page, /data-opt="Size" data-kind="size" data-missing/);
  assert.match(page, /value="M" data-opt-input="Size" disabled/, 'the sold-out size cannot be chosen');
  assert.match(page, /data-buy-add[^>]*disabled/);
  const prods = async () => (await admin.get('/admin/api/shop/products')).json.products;
  assert.doesNotMatch((await prods()).find((p) => p.id === small.product_id).description, /<script/);

  // automatic: the mug comes in at the next update
  await admin.put('/admin/api/dropship/settings', { providers: { shopify: { auto_import: true } } });
  r = await admin.post('/admin/api/dropship/sync', {});
  assert.equal(r.status, 200, r.text); assert.equal(r.json.added, 1, r.text);
  const mugLink = (await admin.get('/admin/api/dropship/products')).json.products.find((p) => p.supplier_product_id === 'frog-mug');
  assert.ok(mugLink, 'the mug is imported');
  assert.ok((await prods()).find((p) => p.id === mugLink.product_id).active);
  // the store stops selling the mug: hidden; it comes back: shown again
  const mug = dm.shopify.products.pop();
  r = await admin.post('/admin/api/dropship/sync', {});
  assert.equal(r.json.hidden, 1, r.text);
  assert.ok(!(await prods()).find((p) => p.id === mugLink.product_id).active);
  dm.shopify.products.push(mug);
  r = await admin.post('/admin/api/dropship/sync', {});
  assert.equal(r.json.shown, 1, r.text); assert.equal(r.json.added, 0);
  assert.ok((await prods()).find((p) => p.id === mugLink.product_id).active);

  // before payment: the store's countries and its own shipping rates for the address
  assert.equal((await admin.put('/admin/api/shop/settings', { countries: 'NL,BE,DE,FR' })).status, 200);
  const shopper = client(srv.base);
  let co = await shopper.post('/shop-api/checkout', { items: [{ id: small.product_id, qty: 1 }], customer: { ...customer, street: '1 Rue de Rivoli', postal_code: '75001', city: 'Paris', country: 'FR' }, provider: 'bank' });
  assert.equal(co.status, 400, co.text); assert.match(co.json.error, /cannot be shipped to this country/);
  co = await shopper.post('/shop-api/checkout', { items: [{ id: small.product_id, qty: 1 }], customer: { ...customer, postal_code: '9999 ZZ' }, provider: 'bank' });
  assert.equal(co.status, 400, co.text); assert.match(co.json.error, /postal code is not valid/);
  const rateCall = dm.calls.filter((c) => c.path.endsWith('/cart/shipping_rates.json')).at(-1);
  assert.equal(rateCall.query['shipping_address[country]'], 'Netherlands');
  assert.deepEqual(dm.calls.filter((c) => c.path.endsWith('/cart/add.js')).at(-1).json.items, [{ id: 101, quantity: 1 }]);
  // the checkout offers only the countries the cart's products can be shipped to (10 Dec 2026): not France (not one of the
  // store's countries), not Belgium once the store has no rates for it; the visitor's chosen country is asked at once
  let sc = await shopper.post('/shop-api/ship-countries', { items: [{ id: small.product_id, qty: 1 }], country: 'NL' });
  assert.equal(sc.status, 200, sc.text);
  assert.ok(sc.json.countries.includes('NL') && !sc.json.countries.includes('FR'), sc.text);
  assert.equal(sc.json.limited, true);
  sc = await shopper.post('/shop-api/ship-countries', { items: [{ id: small.product_id, qty: 1 }], country: 'BE' });
  assert.ok(!sc.json.countries.includes('BE') && sc.json.countries.includes('NL'), sc.text);
  assert.equal(sc.json.checking, true, 'Germany is not asked yet');
  sc = await shopper.post('/shop-api/ship-countries', { items: [{ id: small.product_id, qty: 1 }], country: 'DE' });
  assert.deepEqual(sc.json.countries, ['NL', 'DE'], 'every country known: only where it can go: ' + sc.text);
  assert.equal(sc.json.checking, false);
  assert.equal((await shopper.post('/shop-api/ship-countries', { items: [] })).json.limited, false, 'nothing dropshipped: every country');
  // without a token: an order by hand with the store's cart link
  const buy = async () => {
    await client(srv.base).post('/shop-api/checkout', { items: [{ id: small.product_id, qty: 2 }], customer, provider: 'bank' });
    const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
    await admin.put(`/admin/api/shop/orders/${o.id}/status`, { status: 'paid' });
    let row;
    for (let i = 0; i < 40 && !row; i++) { await new Promise((x) => setTimeout(x, 100)); row = (await admin.get('/admin/api/dropship/orders')).json.orders.find((x) => x.order_id === o.id && x.provider === 'shopify'); }
    return row;
  };
  let row = await buy();
  assert.equal(row.status, 'manual');
  assert.match(row.message, /https:\/\/shop\.example\.com\/cart\/101:2\?/); assert.match(row.message, /Kerkstraat 12a, 2611 AB Delft/i);
  assert.match(row.message, /checkout%5Bshipping_address%5D%5Bzip%5D=2611\+AB/, 'the checkout is filled in with the address');
  // "Order at <store>" (10 Dec 2026): the filled-in checkout as a button, never with the customer's email; no "Place and
  // pay now" for it (the CMS cannot place it without the owner's token); then the store's order number and the tracking
  const SCR = { 'X-Hemweb-Screen': '1', Accept: 'text/html' };
  let scr = (await admin.get('/admin/screen/dropship/orders', SCR)).text;
  const btn = scr.match(/<a class="btn btn-sm btn-red" href="([^"]+)"[^>]*>Order at shop\.example\.com<\/a>/);
  assert.ok(btn, 'the button is there');
  assert.match(btn[1], /^https:\/\/shop\.example\.com\/cart\/101:2\?/);
  assert.doesNotMatch(btn[1], /sanne/, 'the store gets no email of the customer');
  assert.ok(!scr.includes(`/orders/${row.id}/confirm"`), 'no "Place and pay now" without the token');
  assert.match(scr, /Ship to: Sanne de Vries, Kerkstraat 12a, 2611 AB Delft/i);
  r = await admin.post(`/admin/api/dropship/orders/${row.id}/ordered`, {});
  assert.equal(r.status, 400, 'an order number or the tracking is needed');
  r = await admin.post(`/admin/api/dropship/orders/${row.id}/ordered`, { supplier_order_id: '#1001' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.results[0].status, 'confirmed'); assert.equal(r.json.results[0].supplier_order_id, '#1001');
  scr = (await admin.get('/admin/screen/dropship/orders', SCR)).text;
  assert.match(scr, /Shipped\? Add the tracking/);
  assert.equal((await admin.post(`/admin/api/dropship/orders/${row.id}/ordered`, { tracking_url: 'javascript:alert(1)' })).status, 400);
  r = await admin.post(`/admin/api/dropship/orders/${row.id}/ordered`, { carrier: 'USPS', tracking_code: '9400 1000', tracking_url: 'https://tools.usps.com/go/TrackConfirmAction?tLabels=94001000' });
  assert.equal(r.json.results[0].status, 'shipped');
  assert.deepEqual(r.json.results[0].tracking.map((t) => t.code), ['9400 1000']);
  const shipped = (await admin.get(`/admin/api/shop/orders/${row.order_id}`)).json;
  assert.equal((shipped.order || shipped).status, 'shipped', 'the shop order is shipped and the customer mailed');
  // the supplier set to "manual": the same button
  await admin.put('/admin/api/dropship/settings', { providers: { shopify: { order_mode: 'manual' } } });
  row = await buy();
  assert.equal(row.status, 'manual'); assert.match(row.message, /by hand \(shop\.example\.com\)/);
  assert.match((await admin.get('/admin/screen/dropship/orders', SCR)).text, new RegExp(`/orders/${row.id}/ordered`));
  await admin.put('/admin/api/dropship/settings', { providers: { shopify: { order_mode: 'draft' } } });
  // with the store owner's Admin API token: a draft order with the customer's address, confirmed, tracking back
  await admin.put('/admin/api/dropship/settings', { providers: { shopify: { admin_token: 'shpat-good' } } });
  r = await admin.post('/admin/api/dropship/test', { provider: 'shopify' });
  assert.match(r.json.message, /Admin API token works/);
  row = await buy();
  assert.equal(row.status, 'draft', JSON.stringify(row)); assert.equal(row.supplier_order_id, '55');
  const sent = dm.calls.filter((c) => c.path.endsWith('/draft_orders.json')).at(-1).json.draft_order;
  assert.deepEqual(sent.line_items, [{ variant_id: 101, quantity: 2 }]);
  assert.equal(sent.shipping_address.zip, '2611 AB'); assert.equal(sent.shipping_address.last_name, 'de Vries'); assert.equal(sent.email, 'sanne@example.com');
  const c = await admin.post(`/admin/api/dropship/orders/${row.id}/confirm`, {});
  assert.equal(c.status, 200, c.text); assert.equal(c.json.results[0].status, 'confirmed');
  assert.ok(dm.calls.some((x) => x.path.endsWith('/draft_orders/55/complete.json') && x.query.payment_pending === 'true'));
  const rf = await admin.post(`/admin/api/dropship/orders/${row.id}/refresh`, {});
  assert.equal(rf.json.order.status, 'shipped'); assert.equal(rf.json.order.tracking[0].code, '9400FROG');
  // the shop order is shipped too, and the customer gets the site's own shipping mail with the tracking (not the store's)
  {
    const { DatabaseSync: DS } = require('node:sqlite');
    let so, ml;
    for (let i = 0; i < 30; i++) {
      const db2 = new DS(require('path').join(srv.dataDir, 'cms.sqlite'));
      so = db2.prepare('SELECT status FROM orders WHERE id = ?').get(rf.json.order.order_id);
      ml = db2.prepare("SELECT to_email, html FROM mail_log WHERE template_key = 'order_shipped' ORDER BY id DESC").get();
      db2.close();
      if (ml) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(so.status, 'shipped'); assert.ok(ml, 'shipping mail'); assert.equal(ml.to_email, 'sanne@example.com'); assert.match(ml.html, /9400FROG/);
  }
  // you pay the store yourself with your own card: its invoice goes to your email, the store's mails too
  await admin.put('/admin/api/dropship/settings', { providers: { shopify: { pay_email: 'owner@example.com' } } });
  row = await buy();
  assert.equal(row.status, 'draft'); assert.match(row.message, /invoice went to owner@example\.com/);
  assert.equal(dm.calls.filter((c) => c.path.endsWith('/draft_orders.json')).at(-1).json.draft_order.email, 'owner@example.com');
  assert.equal(dm.calls.filter((c) => c.path.endsWith('/send_invoice.json')).at(-1).json.draft_order_invoice.to, 'owner@example.com');
  // still unpaid after a few hours (a card refused, a balance too low): the invoice again and a notification, every 6 hours
  dm.shopify.draftStatus = 'invoice_sent';
  const { DatabaseSync } = require('node:sqlite');
  const sq = new DatabaseSync(require('path').join(srv.dataDir, 'cms.sqlite'));
  sq.prepare("UPDATE dropship_orders SET created_at = datetime('now', '-7 hours') WHERE id = ?").run(row.id); sq.close();
  const invoices = () => dm.calls.filter((c) => c.path.endsWith('/send_invoice.json')).length, n0 = invoices();
  let rr = await admin.post(`/admin/api/dropship/orders/${row.id}/refresh`, {});
  assert.equal(rr.status, 200, rr.text); assert.equal(rr.json.order.status, 'draft'); assert.equal(invoices(), n0 + 1, 'the invoice again');
  rr = await admin.post(`/admin/api/dropship/orders/${row.id}/refresh`, {});
  assert.equal(invoices(), n0 + 1, 'not again within 6 hours');
  dm.shopify.draftStatus = null;
  await admin.put('/admin/api/dropship/settings', { providers: { shopify: { pay_email: '' } } });
  // with the token the products are read through the Admin API: the store may close its own shop
  dm.shopify.closed = true;
  r = await admin.post('/admin/api/dropship/sync', {});
  assert.equal(r.json.failed, 0, r.text); assert.equal(r.json.hidden, 0, r.text);
  assert.ok((await prods()).find((p) => p.id === mugLink.product_id).active);
  assert.equal((await prods()).find((p) => p.id === medium.product_id).stock, 0, 'still sold out');
  assert.ok(dm.calls.some((c) => c.path.endsWith('/admin/api/2024-10/products.json')));
  dm.shopify.closed = false;
});

test('free images: search (only free licences by default), add to the media library with credit', async () => {
  let r = await admin.get('/admin/api/free-images/search?q=bread');
  assert.equal(r.status, 200, r.text);
  const lic = r.json.items.map((i) => i.license);
  assert.ok(lic.includes('CC0') && lic.includes('Public domain'));
  assert.ok(!lic.some((l) => /BY-SA|Fair/.test(l)), 'no licences that need credit or are not free');
  r = await admin.get('/admin/api/free-images/search?q=bread&licence=attribution');
  assert.ok(r.json.items.some((i) => /BY-SA/.test(i.license)) && !r.json.items.some((i) => /Fair/.test(i.license)));
  r = await admin.post('/admin/api/free-images/import', { source: 'wikimedia', id: '11', alt: 'Rye bread' });
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.image.url, /^\/uploads\//); assert.equal(r.json.image.license, 'Public domain'); assert.match(r.json.image.credit, /Piet/);
  const media = (await admin.get('/admin/api/media')).json;
  assert.ok(JSON.stringify(media).includes('Rye bread'));
  // an image address: only real images; never this server
  r = await admin.post('/admin/api/free-images/import-url', { url: dm.base + '/img/x.png', alt: 'x', credit: 'Me' });
  assert.equal(r.status, 200, r.text);
  r = await admin.post('/admin/api/free-images/import-url', { url: 'ftp://example.org/x.png' });
  assert.equal(r.status, 400);
});

test('the AI guide lists every module with how to use it', async () => {
  const g = require('../src/modules/hemweb/guide');
  for (const id of ['shop', 'dropship', 'freeimages', 'pages', 'blog', 'forms', 'newsletter', 'support']) assert.ok(g.NOTES[id], id);
});
