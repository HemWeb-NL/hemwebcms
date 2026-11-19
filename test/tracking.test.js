'use strict';
// Live delivery tracking: a driver starts a delivery, the customer gets a tracking link, the position is shown only
// while the delivery is under way, and "Delivered" completes the order.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let srv, admin, mug;
const customer = { name: 'Sanne de Vries', email: 'sanne@example.com', phone: '0612345678', street: 'Kerkstraat 12a', postal_code: '2611 AB', city: 'Delft', country: 'NL' };
before(async () => {
  srv = await startServer();
  admin = client(srv.base); await admin.login();
  mug = (await admin.get('/admin/api/shop/products')).json.products.find((p) => p.slug === 'network-h-mug');
  await admin.put('/admin/api/shop/settings', { provider: { id: 'bank', enabled: true, account_name: 'HemWeb B.V.', iban: 'NL91ABNA0417164300' } });
});
after(() => srv.stop());

test('a delivery from start to delivered, followed by the customer', async () => {
  await client(srv.base).post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'bank' });
  const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  assert.equal((await admin.put(`/admin/api/shop/orders/${o.id}/status`, { status: 'paid' })).status, 200);
  const list = (await admin.get('/admin/api/tracking/deliveries')).json.deliveries;
  assert.ok(list.some((x) => x.id === o.id), 'the paid order is in the list');
  const st = await admin.post(`/admin/api/tracking/deliveries/${o.id}/start`, {});
  assert.equal(st.status, 200, st.text);
  const token = st.json.trip.link.split('/track/')[1];
  // the customer is mailed the link
  const log = (await admin.get('/admin/api/mail/log')).json.log;
  assert.ok(log.some((m) => m.template_key === 'delivery_started' && m.to_email === customer.email));
  const anon = client(srv.base);
  let pub = (await anon.get('/track-api/' + token)).json;
  assert.equal(pub.status, 'on_the_way'); assert.equal(pub.lat, null);
  assert.equal((await admin.post(`/admin/api/tracking/trips/${st.json.trip.id}/position`, { lat: 52.0116, lng: 4.3571, accuracy: 12 })).status, 200);
  pub = (await anon.get('/track-api/' + token)).json;
  assert.equal(pub.lat, 52.0116); assert.equal(typeof pub.driver, 'string');
  assert.ok(!JSON.stringify(pub).includes('Kerkstraat'), 'the page shows no address');
  const page = await anon.get('/track/' + token);
  assert.equal(page.status, 200); assert.match(page.text, /data-track-map/); assert.match(page.text, /OpenStreetMap/);
  assert.equal((await anon.get('/track-api/nope')).status, 404);
  assert.equal((await anon.post(`/admin/api/tracking/trips/${st.json.trip.id}/position`, { lat: 1, lng: 1 })).status, 401);
  assert.equal((await admin.post(`/admin/api/tracking/deliveries/${o.id}/done`, {})).status, 200);
  pub = (await anon.get('/track-api/' + token)).json;
  assert.equal(pub.status, 'delivered'); assert.equal(pub.lat, null, 'no position after delivery');
  assert.equal((await admin.get('/admin/api/shop/orders/' + o.id)).json.order.status, 'completed');
});
