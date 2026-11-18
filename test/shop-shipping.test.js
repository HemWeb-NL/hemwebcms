'use strict';
// Shipping in the webshop: Sendcloud, MyParcel, PostNL and DHL Parcel (against a stand-in), labels made from an
// order, track & trace for the customer, status updates (signed Sendcloud messages, checks for PostNL/DHL) and
// pick-up points at checkout.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { shipMock } = require('./fixtures/ship-mock');

let srv, admin, sm, mug;
const customer = { name: 'Sanne de Vries', email: 'sanne@example.com', phone: '0612345678', street: 'Kerkstraat 12a', postal_code: '2611 AB', city: 'Delft', country: 'NL' };
before(async () => {
  sm = await shipMock();
  srv = await startServer({ ...sm.env, HEMWEB_SHIP_POLL_MS: '3600000' });
  admin = client(srv.base); await admin.login();
  mug = (await admin.get('/admin/api/shop/products')).json.products.find((p) => p.slug === 'network-h-mug');
  await admin.put('/admin/api/shop/settings', { provider: { id: 'bank', enabled: true, account_name: 'HemWeb B.V.', iban: 'NL91ABNA0417164300' } });
});
after(async () => { await srv.stop(); sm.close(); });

const save = (shipping) => admin.put('/admin/api/shop/settings', { shipping });
const lastOrder = async () => (await admin.get('/admin/api/shop/orders')).json.orders[0];
// a paid order (bank transfer marked as paid)
async function paidOrder(extra = {}) {
  const r = await client(srv.base).post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'bank', ...extra });
  assert.equal(r.status, 200, r.text);
  const o = await lastOrder();
  assert.equal((await admin.put(`/admin/api/shop/orders/${o.id}/status`, { status: 'paid' })).status, 200);
  return o;
}
const label = (id, body = {}) => admin.post(`/admin/api/shop/orders/${id}/shipments`, body);
const last = (prefix) => [...sm.calls].reverse().find((c) => c.path.startsWith(prefix));

test('shipping settings: validated, secrets hidden, each connection can be tested', async () => {
  assert.equal((await save({ provider: { id: 'fedex' } })).status, 404);
  assert.match((await save({ provider: { id: 'postnl', customer_code: 'not a code!' } })).json.error, /customer code/);
  assert.match((await save({ sender: { country: 'Netherlands' } })).json.error, /two-letter/);
  assert.match((await save({ weight_grams: 0 })).json.error, /grams/);
  let r = await save({ provider: { id: 'sendcloud', enabled: true, public_key: 'pub-key', secret_key: 'sendcloud-secret' } });
  assert.equal(r.status, 200, r.text);
  await save({ provider: { id: 'myparcel', enabled: true, api_key: 'myparcel-key', carrier: 'postnl' } });
  await save({ provider: { id: 'postnl', enabled: true, api_key: 'postnl-key', customer_code: 'DEVC', customer_number: '11223344', sandbox: true } });
  await save({ provider: { id: 'dhl', enabled: true, user_id: 'dhl-user', api_key: 'dhl-key', account_id: '01234567', parcel_type: 'SMALL' } });
  r = await save({ sender: { company: 'HemWeb B.V.', name: 'Mark', street: 'Markt 1', postal_code: '2611 GS', city: 'Delft', country: 'nl', email: 'shop@example.com' }, weight_grams: 750 });
  const v = r.json.settings.shipping;
  assert.equal(v.sender.country, 'NL'); assert.equal(v.weight_grams, 750); assert.equal(v.sender_ready, true);
  assert.deepEqual(v.providers.map((p) => [p.id, p.enabled, p.ready]), [['sendcloud', true, true], ['myparcel', true, true], ['postnl', true, true], ['dhl', true, true]]);
  assert.equal(v.active_label, 'sendcloud', 'the first ready connection makes labels');
  assert.doesNotMatch(JSON.stringify(r.json), /sendcloud-secret|myparcel-key|postnl-key|dhl-key/, 'secrets never go back to the browser');
  assert.equal(v.providers.find((p) => p.id === 'postnl').values.sandbox, 'true');
  for (const id of ['sendcloud', 'myparcel', 'postnl', 'dhl']) {
    const t = await admin.post('/admin/api/shop/settings/shipping-test', { provider: id });
    assert.equal(t.status, 200, id + ': ' + t.text);
  }
  // a refused key says so
  await save({ provider: { id: 'dhl', api_key: 'wrong-key' } });
  const bad = await admin.post('/admin/api/shop/settings/shipping-test', { provider: 'dhl' });
  assert.equal(bad.status, 400); assert.match(bad.json.error, /DHL/);
  await save({ provider: { id: 'dhl', api_key: 'dhl-key' } });
});

test('pick-up points at checkout: searched, priced, checked, stored with the order', async () => {
  const shopper = client(srv.base);
  assert.equal((await shopper.get('/shop-api/points?postal_code=2611AB')).status, 404, 'off until the owner switches them on');
  let r = await save({ points: true, points_provider: 'sendcloud', points_cents: 395, points_label: 'Afhaalpunt' });
  assert.equal(r.json.settings.shipping.active_points, 'sendcloud');
  const page = (await shopper.get('/cart')).text;
  const cfg = JSON.parse(/id="hw-checkout">([^<]+)</.exec(page)[1]);
  assert.equal(cfg.points.label, 'Afhaalpunt'); assert.equal(cfg.points.cents, 395);
  assert.match(page, /data-point-search/);
  assert.equal((await shopper.get('/shop-api/points')).status, 400, 'a postal code is needed');
  assert.equal((await shopper.get('/shop-api/points?postal_code=1000&country=US')).status, 400);
  r = await shopper.get('/shop-api/points?postal_code=2611AB&number=12');
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.points.map((p) => [p.id, p.carrier]), [['10001', 'postnl'], ['10002', 'dhl']]);
  assert.equal(r.json.points[0].hours[0].open, '09:00'); assert.equal(r.json.points[0].distance, 240);
  const q = last('/sendcloud/service-points').query;
  assert.equal(q.address_postal_code, '2611AB'); assert.equal(q.address_house_number, '12');
  // the price of delivery to a point
  const cart = (await shopper.post('/shop-api/cart', { items: [{ id: mug.id, qty: 1 }], delivery: 'point' })).json;
  assert.equal(cart.delivery, 'point'); assert.equal(cart.shipping_cents, 395);
  // a point that was never offered is refused
  r = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer: { name: 'Piet', email: 'piet@example.com' }, provider: 'bank', delivery: 'point', point: { id: '99999' } });
  assert.equal(r.status, 400); assert.match(r.json.error, /pick-up point/);
  // no address needed: the point is the address
  r = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer: { name: 'Piet Jansen', email: 'piet@example.com', phone: '0611111111' }, provider: 'bank', delivery: 'point', point: { id: '10001', postal_code: '2611GS' } });
  assert.equal(r.status, 200, r.text);
  const o = (await admin.get('/admin/api/shop/orders/' + (await lastOrder()).id)).json.order;
  assert.equal(o.delivery, 'point'); assert.equal(o.shipping_cents, 395); assert.equal(o.total_cents, mug.price_cents + 395);
  assert.equal(o.point.name, 'Primera Markt'); assert.equal(o.point.provider, 'sendcloud');
  assert.match((await shopper.get(r.json.redirect)).text, /Primera Markt/);
});

test('Sendcloud: a label for a pick-up point order, the customer is told, signed status messages', async () => {
  const o = await lastOrder();
  assert.equal(o.delivery, 'point');
  assert.equal((await admin.put(`/admin/api/shop/orders/${o.id}/status`, { status: 'paid' })).status, 200);
  const r = await label(o.id);
  assert.equal(r.status, 201, r.text);
  const sh = r.json.shipment;
  assert.equal(sh.provider, 'sendcloud'); assert.match(sh.tracking_number, /^3SSCLD/); assert.equal(sh.status, 'announced'); assert.equal(sh.has_label, true);
  assert.equal(r.json.order.status, 'shipped', 'the order is shipped');
  const req = sm.sc.get(sh.ref).request;
  assert.equal(req.to_service_point.id, 10001);
  assert.equal(req.ship_with.properties.shipping_option_code, 'postnl:standard/service-point', 'a service-point option of the point’s carrier');
  assert.equal(req.from_address.address_line_1, 'Markt'); assert.equal(req.from_address.house_number, '1');
  assert.equal(req.parcels[0].weight.value, '0.750', 'the default weight');
  // the label
  const pdf = await admin.get(`/admin/api/shop/shipments/${sh.id}/label`);
  assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.text, /^%PDF/);
  assert.equal((await client(srv.base).get(`/admin/api/shop/shipments/${sh.id}/label`)).status, 401, 'only for the shop staff');
  // the customer gets the track & trace link by mail and on the order page
  const mail = (await admin.get('/admin/api/mail/log')).json.log.find((m) => m.template_key === 'order_shipped');
  assert.ok(mail, 'a shipping notice'); assert.equal(mail.to_email, 'piet@example.com');
  assert.match((await admin.get('/admin/mail-log/' + mail.id)).text, /tracking\.sendcloud\.sc/);
  const order = (await admin.get('/admin/api/shop/orders/' + o.id)).json.order;
  const page = (await client(srv.base).get('/order/' + order.token)).text;
  assert.match(page, /Track your parcel/); assert.match(page, new RegExp(sh.tracking_number));
  // status messages: a wrong signature is refused, a signed one is checked with Sendcloud
  sm.set('sendcloud', sh.ref, 'DELIVERED');
  const forged = sm.sendcloudHook('not-the-secret', sh.parcel_ref);
  let w = await fetch(srv.base + '/shop-api/ship/sendcloud/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Sendcloud-Signature': forged.sig }, body: forged.raw });
  assert.equal(w.status, 400);
  assert.equal((await admin.get('/admin/api/shop/orders/' + o.id)).json.shipments[0].status, 'announced');
  const hook = sm.sendcloudHook('sendcloud-secret', sh.parcel_ref);
  w = await fetch(srv.base + '/shop-api/ship/sendcloud/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Sendcloud-Signature': hook.sig }, body: hook.raw });
  assert.equal(w.status, 200);
  const after = (await admin.get('/admin/api/shop/orders/' + o.id)).json;
  assert.equal(after.shipments[0].status, 'delivered'); assert.equal(after.order.status, 'completed', 'delivered: the order is completed');
  assert.ok(after.events.some((e) => e.type === 'shipping' && /Delivered/.test(e.message)));
  // a delivered parcel cannot be cancelled
  assert.equal((await admin.post(`/admin/api/shop/shipments/${sh.id}/cancel`, {})).status, 400);
});

test('MyParcel: home delivery, the street split into street and number, cancel', async () => {
  await save({ label_provider: 'myparcel' });
  const o = await paidOrder();
  const r = await label(o.id);
  assert.equal(r.status, 201, r.text);
  const sh = r.json.shipment;
  assert.equal(sh.provider, 'myparcel'); assert.match(sh.tracking_number, /^3SMYPA/); assert.match(sh.tracking_url, /myparcel\.me\/track-trace/);
  const req = sm.mp.get(sh.ref).request;
  assert.deepEqual([req.recipient.street, req.recipient.number, req.recipient.number_suffix, req.recipient.postal_code], ['Kerkstraat', '12', 'a', '2611 AB']);
  assert.equal(req.carrier, 1); assert.equal(req.reference_identifier, o.number); assert.equal(req.options.delivery_type, undefined);
  // the status as MyParcel reports it
  sm.set('myparcel', sh.ref, 3);
  assert.equal((await admin.post(`/admin/api/shop/shipments/${sh.id}/refresh`, {})).json.shipment.status, 'in_transit');
  sm.set('myparcel', sh.ref, 2);
  const c = await admin.post(`/admin/api/shop/shipments/${sh.id}/cancel`, {});
  assert.equal(c.status, 200); assert.equal(c.json.shipment.status, 'canceled');
  assert.equal((await admin.post(`/admin/api/shop/shipments/${sh.id}/cancel`, {})).status, 400, 'only once');
  // a new label for the same order
  const again = await label(o.id);
  assert.equal(again.status, 201);
  assert.equal((await admin.get('/admin/api/shop/orders/' + o.id)).json.shipments.length, 2);
});

test('PostNL direct: label with the contract details, product weights, status checks; PostNL points', async () => {
  await admin.put('/admin/api/shop/products/' + mug.id, { weight_grams: 420 });
  await save({ label_provider: 'postnl' });
  const o = await paidOrder({ items: [{ id: mug.id, qty: 2 }] });
  const r = await label(o.id);
  assert.equal(r.status, 201, r.text);
  const sh = r.json.shipment;
  assert.match(sh.tracking_number, /^3SDEVC/); assert.equal(sh.sandbox, true);
  assert.match(sh.tracking_url, /jouw\.postnl\.nl\/track-and-trace\/3SDEVC\d+-NL-2611AB/);
  const body = sm.pn.get(sh.ref).request;
  assert.equal(body.Customer.CustomerCode, 'DEVC'); assert.equal(body.Customer.Address.Street, 'Markt');
  const s0 = body.Shipments[0];
  assert.equal(s0.ProductCodeDelivery, '3085'); assert.equal(s0.Dimension.Weight, '840', 'two mugs of 420 g');
  assert.deepEqual([s0.Addresses[0].Street, s0.Addresses[0].HouseNr, s0.Addresses[0].HouseNrExt, s0.Addresses[0].Zipcode, s0.Addresses[0].FirstName, s0.Addresses[0].Name], ['Kerkstraat', '12', 'a', '2611AB', 'Sanne', 'de Vries']);
  assert.equal(sm.calls.find((c) => c.path === '/postnl/v1/shipment').query.confirm, 'true');
  // PostNL sends nothing: the CMS asks
  sm.set('postnl', sh.ref, { PhaseCode: '3', PhaseDescription: 'Distribution', StatusCode: '7', StatusDescription: 'Shipment out for delivery' });
  let x = await admin.post(`/admin/api/shop/shipments/${sh.id}/refresh`, {});
  assert.equal(x.json.shipment.status, 'out_for_delivery'); assert.equal(x.json.shipment.status_text, 'Shipment out for delivery');
  sm.set('postnl', sh.ref, { PhaseCode: '4', PhaseDescription: 'Delivered', StatusCode: '11', StatusDescription: 'Shipment delivered' });
  x = await admin.post(`/admin/api/shop/shipments/${sh.id}/refresh`, {});
  assert.equal(x.json.shipment.status, 'delivered');
  assert.equal((await admin.get('/admin/api/shop/orders/' + o.id)).json.order.status, 'completed');
  // PostNL pick-up points: the point is address type 09 and the product code for points
  await save({ points_provider: 'postnl' });
  const shopper = client(srv.base);
  const pts = (await shopper.get('/shop-api/points?postal_code=2611AB')).json;
  assert.equal(pts.provider, 'postnl'); assert.equal(pts.points[0].id, '176227');
  assert.deepEqual(pts.points[0].hours.map((h) => [h.day, h.open, h.close]), [[1, '09:00', '18:00'], [2, '09:00', '12:00'], [2, '13:00', '18:00']]);
  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'bank', delivery: 'point', point: { id: '176227', postal_code: '2611GS' } });
  assert.equal(co.status, 200, co.text);
  const po = await lastOrder();
  await admin.put(`/admin/api/shop/orders/${po.id}/status`, { status: 'paid' });
  const pl = await label(po.id);
  assert.equal(pl.status, 201, pl.text);
  const pb = sm.pn.get(pl.json.shipment.ref).request.Shipments[0];
  assert.equal(pb.ProductCodeDelivery, '3533'); assert.equal(pb.DeliveryAddress, '09');
  assert.deepEqual(pb.Addresses.map((a) => a.AddressType), ['01', '09']); assert.equal(pb.Addresses[1].CompanyName, 'Primera Markt');
  await admin.put('/admin/api/shop/products/' + mug.id, { weight_grams: null });
});

test('DHL Parcel direct: label to the door or a ServicePoint, track & trace checks', async () => {
  await save({ label_provider: 'dhl', points_provider: 'dhl' });
  const o = await paidOrder();
  const r = await label(o.id, { weight_grams: 1200 });
  assert.equal(r.status, 201, r.text);
  const sh = r.json.shipment;
  assert.match(sh.tracking_number, /^JVGL/); assert.match(sh.tracking_url, /dhlparcel\.nl\/nl\/volg-uw-zending-0\?tt=JVGL\d+&pc=2611AB/);
  const b = sm.dhl.get(sh.ref).request;
  assert.equal(b.accountId, '01234567'); assert.equal(b.parcelTypeKey, 'SMALL'); assert.deepEqual(b.options, [{ key: 'DOOR' }]);
  assert.deepEqual([b.receiver.address.street, b.receiver.address.number, b.receiver.address.addition], ['Kerkstraat', '12', 'a']);
  assert.equal(b.shipper.name.companyName, 'HemWeb B.V.');
  assert.match(sm.calls.find((c) => c.path === '/dhl/labels').headers.authorization, /^Bearer dhl-token-dhl-user$/, 'the API key is exchanged for a token');
  sm.set('dhl', sh.ref, 'IN_DELIVERY');
  assert.equal((await admin.post(`/admin/api/shop/shipments/${sh.id}/refresh`, {})).json.shipment.status, 'out_for_delivery');
  sm.set('dhl', sh.ref, 'DELIVERED');
  assert.equal((await admin.post(`/admin/api/shop/shipments/${sh.id}/refresh`, {})).json.shipment.status, 'delivered');
  // a DHL ServicePoint
  const shopper = client(srv.base);
  const pts = (await shopper.get('/shop-api/points?postal_code=2611AB')).json;
  assert.equal(pts.points[0].id, '8004-NL-272403');
  await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'bank', delivery: 'point', point: { id: '8004-NL-272403' } });
  const po = await lastOrder();
  await admin.put(`/admin/api/shop/orders/${po.id}/status`, { status: 'paid' });
  const pl = await label(po.id);
  assert.equal(pl.status, 201, pl.text);
  assert.deepEqual(sm.dhl.get(pl.json.shipment.ref).request.options, [{ key: 'PS', input: '8004-NL-272403' }]);
});

test('labels are refused when they cannot be right', async () => {
  // not paid
  await client(srv.base).post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'bank' });
  const unpaid = await lastOrder();
  assert.match((await label(unpaid.id)).json.error, /paid/);
  // picked up at the shop
  await admin.put('/admin/api/shop/settings', { pickup: true, pickup_address: 'Markt 1, Delft' });
  await client(srv.base).post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer: { name: 'Kees', email: 'kees@example.com' }, provider: 'bank', delivery: 'pickup' });
  const pick = await lastOrder();
  await admin.put(`/admin/api/shop/orders/${pick.id}/status`, { status: 'paid' });
  assert.match((await label(pick.id)).json.error, /picked up/);
  await admin.put('/admin/api/shop/settings', { pickup: false });
  // the carrier refuses: the order keeps its status, the reason is in its history
  await save({ label_provider: 'sendcloud' });
  const o = await paidOrder({ customer: { ...customer, name: 'FAIL' } });
  const r = await label(o.id);
  assert.equal(r.status, 400); assert.match(r.json.error, /house number is missing/);
  const d = (await admin.get('/admin/api/shop/orders/' + o.id)).json;
  assert.equal(d.order.status, 'paid'); assert.equal(d.shipments.length, 0);
  assert.ok(d.events.some((e) => e.type === 'error' && /house number/.test(e.message)));
  // a connection that is switched off is not used
  for (const id of ['sendcloud', 'myparcel', 'postnl', 'dhl']) await save({ provider: { id, enabled: false } });
  assert.match((await label(o.id)).json.error, /shipping connection/);
  assert.equal((await client(srv.base).get('/shop-api/points?postal_code=2611AB')).status, 404, 'no points without a connection');
  const cart = (await client(srv.base).post('/shop-api/cart', { items: [{ id: mug.id, qty: 1 }], delivery: 'point' })).json;
  assert.equal(cart.delivery, 'ship', 'point delivery falls back to delivery to the door');
});
