'use strict';
// The webshop's payment methods (Stripe, PayPal, Skrill, bank transfer next to Mollie), delivery and pick-up,
// and customer accounts (password, Google sign-in through the CMS's login providers, addresses, orders).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startServer, client, mockOidc } = require('./helpers');
const { payMock } = require('./fixtures/pay-mock');

let srv, admin, pm, google, mug, hoodie;
before(async () => {
  pm = await payMock(); google = await mockOidc();
  srv = await startServer({ HEMWEB_STRIPE_API: pm.base, HEMWEB_PAYPAL_API: pm.base, HEMWEB_SKRILL_PAY: pm.base + '/skrill', HEMWEB_SKRILL_MQI: pm.base + '/skrill/query.pl', HEMWEB_SKRILL_REFUND: pm.base + '/skrill/refund.pl', HEMWEB_OIDC_DISCOVERY_GOOGLE: google.discovery });
  admin = client(srv.base); await admin.login();
  const products = (await admin.get('/admin/api/shop/products')).json.products;
  mug = products.find((p) => p.slug === 'network-h-mug'); hoodie = products.find((p) => p.slug !== 'network-h-mug' && p.stock !== 0);
});
after(async () => { await srv.stop(); pm.close(); google.close(); });

const customer = { name: 'Sanne de Vries', email: 'sanne@example.com', phone: '0612345678', street: 'Kerkstraat 1', postal_code: '2611 AB', city: 'Delft', country: 'NL' };
const save = (b) => admin.put('/admin/api/shop/settings', b);
const order = async (number) => (await admin.get('/admin/api/shop/orders')).json.orders.find((o) => o.number === number);
const byToken = async (url) => { const t = url.split('/').pop(); return (await admin.get('/admin/api/shop/orders')).json.orders.find((o) => o.id && t); };

test('payment methods: validated, secrets encrypted and hidden, connection checks', async () => {
  assert.match((await save({ provider: { id: 'stripe', enabled: true, test_secret_key: 'sk_live_wrong' } })).json.error, /sk_test_/);
  assert.match((await save({ provider: { id: 'stripe', test_webhook_secret: 'nope' } })).json.error, /whsec_/);
  assert.match((await save({ provider: { id: 'bank', enabled: true, account_name: 'HemWeb', iban: 'NL00BANK0123456789' } })).json.error, /IBAN/);
  assert.match((await save({ provider: { id: 'skrill', test_pay_to_email: 'not-an-email' } })).json.error, /email address/);
  let r = await save({ provider: { id: 'stripe', enabled: true, test_secret_key: 'sk_test_51abcdef', test_webhook_secret: 'whsec_stripe_secret' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await save({ provider: { id: 'paypal', enabled: true, test_client_id: 'AcLientId', test_secret: 'paypal-secret' } });
  r = await save({ provider: { id: 'skrill', enabled: true, test_pay_to_email: 'demo@sun-fish.com', test_secret_word: 'mock-secret-word' } });
  r = await save({ provider: { id: 'bank', enabled: true, account_name: 'HemWeb B.V.', iban: 'nl91 abna 0417 1643 00', days: '5' } });
  assert.equal(r.status, 200);
  const view = r.json.settings;
  const stripe = view.providers.find((p) => p.id === 'stripe');
  assert.match(stripe.stored.test_secret_key, /^sk_te•+cdef$/, 'shown masked');
  assert.doesNotMatch(JSON.stringify(view), /sk_test_51abcdef|paypal-secret|mock-secret-word|whsec_stripe_secret/, 'secrets never go back to the browser');
  assert.match(stripe.webhook_url, /\/shop-api\/pay\/stripe\/webhook$/);
  const OLD = ['mollie', 'stripe', 'paypal', 'skrill', 'bank'];
  assert.deepEqual(view.providers.filter((p) => OLD.includes(p.id)).map((p) => [p.id, p.enabled, p.ready_test]), [['mollie', true, false], ['stripe', true, true], ['paypal', true, true], ['skrill', true, true], ['bank', true, true]]);
  assert.deepEqual(view.providers.filter((p) => !OLD.includes(p.id)).map((p) => [p.id, p.enabled]), [['tikkie', false], ['rabo', false], ['paynl', false], ['revolut', false], ['bunq', false], ['kraken', false]], 'the newer providers are off until set up');
  // the order at checkout is the owner's
  r = await save({ provider_order: ['bank', 'paypal', 'stripe', 'skrill', 'mollie'] });
  assert.deepEqual(r.json.settings.providers.map((p) => p.id).slice(0, 5), ['bank', 'paypal', 'stripe', 'skrill', 'mollie']);
  for (const id of ['stripe', 'paypal', 'skrill', 'bank']) {
    const t = await admin.post('/admin/api/shop/settings/test', { provider: id, mode: 'test' });
    assert.equal(t.status, 200, id + ': ' + JSON.stringify(t.json));
  }
  assert.equal((await admin.post('/admin/api/shop/settings/test', { provider: 'paypal', mode: 'live' })).status, 400, 'no live details yet');
  // in live mode only the methods with live details are offered (bank transfer has no test details of its own)
  assert.equal((await save({ mode: 'live' })).status, 200);
  const live = JSON.parse(/id="hw-checkout">([^<]+)</.exec((await client(srv.base).get('/cart')).text)[1]);
  assert.deepEqual(live.providers.map((p) => p.id), ['bank']);
  await save({ provider: { id: 'bank', enabled: false } });
  assert.equal((await save({ mode: 'test' })).status, 200);
  assert.equal((await save({ mode: 'live' })).status, 400, 'live mode needs a payment method with live details');
  await save({ provider: { id: 'bank', enabled: true } });
  // the checkout page offers them in that order (Mollie has no key: not offered)
  const page = (await client(srv.base).get('/cart')).text;
  const cfg = JSON.parse(/<script type="application\/json" id="hw-checkout">([^<]+)<\/script>/.exec(page)[1]);
  assert.deepEqual(cfg.providers.map((p) => p.id), ['bank', 'paypal', 'stripe:card', 'stripe:ideal', 'stripe:bancontact', 'skrill'], 'Stripe’s methods each on their own');
});

test('Stripe: checkout page, signed status messages, refund', async () => {
  const shopper = client(srv.base);
  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 2 }], customer, provider: 'stripe' });
  assert.equal(co.status, 200, co.text);
  const s = [...pm.stripe.values()].at(-1);
  assert.equal(s.amount_total, 2 * mug.price_cents + (2 * mug.price_cents >= 5000 ? 0 : 495), 'lines and shipping add up to the total');
  assert.equal(s.customer_email, customer.email); assert.match(s.success_url, /\/shop-api\/pay\/stripe\/return\//);
  assert.equal(pm.calls.find((c) => c.path === '/v1/checkout/sessions' && c.method === 'POST').headers['idempotency-key'].slice(0, 3), 'hw-');
  const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  assert.equal(o.payment_provider, 'stripe'); assert.equal(o.status, 'pending_payment');
  // an unsigned or wrongly signed event changes nothing
  s.status = 'complete'; s.payment_status = 'paid'; s.payment_intent = { id: 'pi_1', status: 'succeeded', latest_charge: { refunded: false, payment_method_details: { type: 'ideal' } } };
  const ev = JSON.stringify({ type: 'checkout.session.completed', livemode: false, data: { object: { id: s.id } } });
  const sign = (secret, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${ev}`).digest('hex')}`;
  let r = await fetch(srv.base + '/shop-api/pay/stripe/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sign('whsec_wrong') }, body: ev });
  assert.equal(r.status, 400);
  r = await fetch(srv.base + '/shop-api/pay/stripe/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sign('whsec_stripe_secret', Math.floor(Date.now() / 1000) - 3600) }, body: ev });
  assert.equal(r.status, 400, 'an old signature is refused');
  assert.equal((await order(o.number)).status, 'pending_payment');
  r = await fetch(srv.base + '/shop-api/pay/stripe/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sign('whsec_stripe_secret') }, body: ev });
  assert.equal(r.status, 200);
  const paid = (await admin.get('/admin/api/shop/orders/' + o.id)).json;
  assert.equal(paid.order.status, 'paid'); assert.equal(paid.order.payment_method, 'ideal'); assert.equal(paid.provider.can_refund, true);
  const ref = await admin.post(`/admin/api/shop/orders/${o.id}/refund`, {});
  assert.equal(ref.status, 200, ref.text); assert.equal(ref.json.order.status, 'refunded');
  assert.ok(pm.calls.some((c) => c.path === '/v1/refunds' && /payment_intent=pi_1/.test(c.body)));
});

test('PayPal: approve, come back, captured; cancelled at PayPal; refund', async () => {
  const shopper = client(srv.base);
  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'paypal' });
  assert.equal(co.status, 200, co.text);
  assert.match(co.json.redirect, /\/paypal\/approve\//);
  // PayPal sends the customer back after approval: the CMS captures
  let back = await fetch(co.json.redirect, { redirect: 'manual' });
  let r = await fetch(back.headers.get('location'), { redirect: 'manual' });
  assert.match(r.headers.get('location'), /^\/order\//);
  assert.match((await shopper.get(r.headers.get('location'))).text, /Thank you, your order is paid/);
  const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  assert.equal(o.status, 'paid'); assert.equal(o.payment_provider, 'paypal');
  assert.equal((await admin.post(`/admin/api/shop/orders/${o.id}/refund`, { amount_cents: 100 })).json.order.status, 'paid', 'a partial refund leaves it paid');
  // cancelled at PayPal: the order is cancelled, the cart stays
  const co2 = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'paypal' });
  back = await fetch(co2.json.redirect + '?result=cancel', { redirect: 'manual' });
  r = await fetch(back.headers.get('location'), { redirect: 'manual' });
  assert.match((await shopper.get(r.headers.get('location'))).text, /Payment cancelled/);
  // a webhook for an order the customer approved but never came back from: captured too
  const co3 = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'paypal' });
  const pp = [...pm.paypal.values()].at(-1); pp.status = 'APPROVED';
  r = await fetch(srv.base + '/shop-api/pay/paypal/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: pp.id } }) });
  assert.equal(r.status, 200);
  assert.equal((await admin.get('/admin/api/shop/orders')).json.orders[0].status, 'paid');
  assert.ok(co3.json.redirect);
});

test('Skrill: signed status message (forged and wrong amounts refused), status asked with MQI', async () => {
  const shopper = client(srv.base);
  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'skrill' });
  assert.equal(co.status, 200, co.text);
  assert.match(co.json.redirect, /\/skrill\/\?sid=[0-9a-f]{32}$/);
  const t = [...pm.skrill.values()].at(-1);
  assert.equal(t.pay_to_email, 'demo@sun-fish.com'); assert.equal(t.amount, (mug.price_cents / 100 + 4.95).toFixed(2));
  const post = (f) => fetch(srv.base + '/shop-api/pay/skrill/webhook', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(f).toString() });
  assert.equal((await post(pm.statusMessage(t, '2', 'wrong-word'))).status, 400, 'not signed with the secret word');
  assert.equal((await post(pm.statusMessage({ ...t, amount: '0.01' }, '2'))).status, 400, 'not the order total');
  const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  assert.equal(o.status, 'pending_payment');
  const ok = await post(pm.statusMessage(t, '2'));
  assert.equal(ok.status, 200); assert.equal(await ok.text(), 'OK');
  assert.equal((await order(o.number)).status, 'paid');
  // without the MQI password the CMS cannot refund at Skrill: the owner refunds there and records it
  const ref = await admin.post(`/admin/api/shop/orders/${o.id}/refund`, {});
  assert.equal(ref.status, 400); assert.match(ref.json.error, /MQI/);
  assert.equal((await admin.put(`/admin/api/shop/orders/${o.id}/status`, { status: 'refunded' })).json.order.status, 'refunded');
  // with the MQI password the CMS can ask Skrill itself
  await save({ provider: { id: 'skrill', test_mqi_password: 'mqi-password' } });
  const co2 = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'skrill' });
  [...pm.skrill.values()].at(-1).status = '2';
  assert.match((await shopper.get(co2.json.orderUrl)).text, /Thank you, your order is paid/);
  // …and refund through refund.pl (prepare, then refund)
  const o2 = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  assert.equal((await admin.get('/admin/api/shop/orders/' + o2.id)).json.provider.can_refund, true);
  const r2 = await admin.post(`/admin/api/shop/orders/${o2.id}/refund`, { amount_cents: 500, note: 'One mug was chipped' });
  assert.equal(r2.status, 200, r2.text); assert.equal(r2.json.order.status, 'paid'); assert.equal(r2.json.order.refunded_cents, 500);
  const done = [...pm.refunds.values()].at(-1);
  assert.equal(done.amount, '5.00'); assert.equal(done.note, 'One mug was chipped'); assert.equal(done.done, true);
});

test('bank transfer: instructions on the page and by mail, marked as paid by the owner', async () => {
  const shopper = client(srv.base);
  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'bank' });
  assert.equal(co.status, 200); assert.equal(co.json.checkoutUrl, null); assert.match(co.json.redirect, /^\/order\//);
  const page = (await shopper.get(co.json.redirect)).text;
  assert.match(page, /NL91 ABNA 0417 1643 00/); assert.match(page, /HemWeb B\.V\./); assert.match(page, /within 5 days/);
  const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  assert.match(page, new RegExp(o.number));
  const log = (await admin.get('/admin/api/mail/log')).json.log;
  assert.ok(log.some((m) => m.template_key === 'order_bank_transfer' && m.to_email === customer.email));
  const d = (await admin.get('/admin/api/shop/orders/' + o.id)).json;
  assert.equal(d.provider.manual, true); assert.equal(d.provider.can_check, false);
  const before = (await admin.get('/admin/api/shop/products')).json.products.find((p) => p.id === mug.id).stock;
  assert.equal((await admin.put(`/admin/api/shop/orders/${o.id}/status`, { status: 'paid' })).json.order.status, 'paid');
  assert.equal((await admin.get('/admin/api/shop/products')).json.products.find((p) => p.id === mug.id).stock, before - 1, 'stock goes down when paid');
  assert.equal((await admin.put(`/admin/api/shop/orders/${o.id}/status`, { status: 'paid' })).status, 400, 'only once');
});

test('delivery: pick-up is free, countries are limited, terms must be accepted', async () => {
  await save({ pickup: true, pickup_label: 'Pick up at the studio', pickup_address: 'Markt 1, Delft', countries: 'nl, be', terms_url: '/terms', shipping_cents: 495, free_shipping_from_cents: 100000 });
  const shopper = client(srv.base);
  const ship = (await shopper.post('/shop-api/cart', { items: [{ id: mug.id, qty: 1 }] })).json;
  const pick = (await shopper.post('/shop-api/cart', { items: [{ id: mug.id, qty: 1 }], delivery: 'pickup' })).json;
  assert.equal(ship.shipping_cents, 495); assert.equal(pick.shipping_cents, 0); assert.equal(pick.delivery, 'pickup');
  assert.equal(ship.to_free_cents, 100000 - mug.price_cents);
  let r = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'bank' });
  assert.equal(r.status, 400); assert.match(r.json.error, /terms/);
  r = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer: { ...customer, country: 'DE' }, provider: 'bank', terms: true });
  assert.equal(r.status, 400); assert.match(r.json.error, /country/);
  // pick-up: no address needed, no shipping
  r = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer: { name: 'Piet', email: 'piet@example.com' }, delivery: 'pickup', provider: 'bank', terms: true });
  assert.equal(r.status, 200, r.text);
  const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  assert.equal(o.delivery, 'pickup'); assert.equal(o.total_cents, mug.price_cents);
  await save({ pickup: false, terms_url: '', countries: 'NL,BE,DE' });
});

test('customer accounts: sign up, sign in, addresses, orders, new password, delete', async () => {
  const c = client(srv.base);
  let r = await c.post('/shop-api/account/register', { name: 'Kees', email: 'kees@example.com', password: 'short' });
  assert.equal(r.status, 400);
  r = await c.post('/shop-api/account/register', { name: 'Kees', email: 'Kees@Example.com', password: 'Kees-pass-1234', marketing: true });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.customer.email, 'kees@example.com'); assert.equal(r.json.customer.verified, false);
  assert.equal((await client(srv.base).post('/shop-api/account/register', { name: 'X', email: 'kees@example.com', password: 'Another-pass-1' })).status, 409);
  const welcome = (await admin.get('/admin/api/mail/log')).json.log.find((m) => m.template_key === 'customer_welcome' && m.to_email === 'kees@example.com');
  assert.ok(welcome, 'a welcome mail with a confirmation link');
  // an order while signed in belongs to the account and remembers the address
  r = await c.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer: { ...customer, name: 'Kees', email: 'someone-else@example.com' }, provider: 'bank' });
  assert.equal(r.status, 200, r.text);
  const me = (await c.get('/shop-api/account')).json;
  assert.equal(me.orders.length, 1); assert.equal(me.customer.addresses[0].street, 'Kerkstraat 1');
  const o = (await admin.get('/admin/api/shop/orders/' + (await admin.get('/admin/api/shop/orders')).json.orders[0].id)).json;
  assert.equal(o.order.customer.email, 'kees@example.com', 'the account’s own address is used');
  assert.equal(o.account.email, 'kees@example.com');
  // the account page
  const page = (await c.get('/account')).text;
  assert.match(page, /Kerkstraat 1/); assert.match(page, new RegExp(me.orders[0].number));
  // details and addresses
  r = await c.req('PUT', '/shop-api/account', { phone: '0699999999', addresses: [{ street: 'Markt 2', postal_code: '1000 AA', city: 'Amsterdam', country: 'nl' }, { street: '' }] });
  assert.equal(r.json.customer.phone, '0699999999'); assert.deepEqual(r.json.customer.addresses.map((a) => a.country), ['NL']);
  // sign out, wrong password, sign in
  await c.post('/shop-api/account/logout', {});
  assert.equal((await c.get('/shop-api/account')).json.customer, null);
  assert.equal((await c.post('/shop-api/account/login', { email: 'kees@example.com', password: 'wrong-password' })).status, 401);
  assert.equal((await c.post('/shop-api/account/login', { email: 'KEES@example.com', password: 'Kees-pass-1234' })).status, 200);
  // forgotten password: the same answer for unknown addresses, a one-time link for known ones
  assert.deepEqual((await client(srv.base).post('/shop-api/account/forgot', { email: 'nobody@example.com' })).json, { ok: true });
  await client(srv.base).post('/shop-api/account/forgot', { email: 'kees@example.com' });
  const mail = (await admin.get('/admin/api/mail/log')).json.log.find((m) => m.template_key === 'customer_password_reset');
  const full = (await admin.get('/admin/mail-log/' + mail.id)).text;
  const token = /account\/reset\?token=([\w-]+)/.exec(full)[1];
  const other = client(srv.base);
  r = await other.post('/shop-api/account/reset', { token, password: 'New-pass-5678' });
  assert.equal(r.status, 200);
  assert.equal((await other.post('/shop-api/account/reset', { token, password: 'New-pass-9999' })).status, 400, 'the link works once');
  assert.equal((await c.get('/shop-api/account')).json.customer, null, 'other devices are signed out');
  assert.equal((await client(srv.base).post('/shop-api/account/login', { email: 'kees@example.com', password: 'New-pass-5678' })).status, 200);
  // the owner sees the customer
  const list = (await admin.get('/admin/api/shop/customers')).json.customers;
  const kees = list.find((x) => x.email === 'kees@example.com');
  assert.equal(kees.orders, 1); assert.equal(kees.verified, true, 'a reset link proves the address');
  // disabled by the owner: no more signing in
  await admin.put('/admin/api/shop/customers/' + kees.id, { disabled: true });
  assert.equal((await client(srv.base).post('/shop-api/account/login', { email: 'kees@example.com', password: 'New-pass-5678' })).status, 401);
  assert.equal((await other.get('/shop-api/account')).json.customer, null);
  await admin.put('/admin/api/shop/customers/' + kees.id, { disabled: false });
  // deleting the account keeps the order
  const k = client(srv.base); await k.post('/shop-api/account/login', { email: 'kees@example.com', password: 'New-pass-5678' });
  assert.equal((await k.req('DELETE', '/shop-api/account', { password: 'wrong' })).status, 400);
  assert.equal((await k.req('DELETE', '/shop-api/account', { password: 'New-pass-5678' })).status, 200);
  assert.ok(!(await admin.get('/admin/api/shop/customers')).json.customers.some((x) => x.email === 'kees@example.com'));
  assert.equal((await admin.get('/admin/api/shop/orders/' + o.order.id)).json.order.customer_id, null);
});

test('an account made at checkout; guest orders appear once the address is confirmed; accounts can be required', async () => {
  const g = client(srv.base);
  // a guest order first
  await g.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer: { ...customer, email: 'lisa@example.com', name: 'Lisa' }, provider: 'bank' });
  // then an account at checkout
  const r = await g.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer: { ...customer, email: 'lisa@example.com', name: 'Lisa' }, provider: 'bank', create_account: true, password: 'Lisa-pass-1234' });
  assert.equal(r.status, 200, r.text);
  let me = (await g.get('/shop-api/account')).json;
  assert.equal(me.customer.email, 'lisa@example.com'); assert.equal(me.orders.length, 1, 'the earlier guest order waits for the confirmation');
  const mail = (await admin.get('/admin/api/mail/log')).json.log.find((m) => m.template_key === 'customer_welcome' && m.to_email === 'lisa@example.com');
  const token = /account\/verify\?token=([\w-]+)/.exec((await admin.get('/admin/mail-log/' + mail.id)).text)[1];
  const v = await g.get('/account/verify?token=' + token);
  assert.equal(v.status, 302); assert.match(v.headers.get('location'), /verified=1/);
  me = (await g.get('/shop-api/account')).json;
  assert.equal(me.customer.verified, true); assert.equal(me.orders.length, 2);
  // accounts required: guests are asked to sign in
  await save({ guest_checkout: false });
  assert.equal((await client(srv.base).post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'bank' })).status, 401);
  assert.equal((await g.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, provider: 'bank' })).status, 200);
  await save({ guest_checkout: true, accounts: false });
  assert.equal((await client(srv.base).get('/account')).status, 404, 'accounts switched off');
  assert.equal((await client(srv.base).post('/shop-api/account/login', { email: 'lisa@example.com', password: 'Lisa-pass-1234' })).status, 404);
  await save({ accounts: true });
});

test('customers sign in with Google through the CMS’s login provider', async () => {
  await admin.put('/admin/api/auth-settings', { providers: { google: { enabled: true, client_id: 'web.apps.googleusercontent.com', client_secret: 'GOCSPX-secret' } } });
  assert.match((await client(srv.base).get('/account')).text, /Continue with Google/);
  const signIn = async (browser, claims, next = '/cart#details') => {
    const go = await browser.get('/account/auth/google?next=' + encodeURIComponent(next));
    assert.equal(go.status, 302);
    const start = await browser.get(go.headers.get('location'));
    assert.equal(start.status, 302, start.text);
    const a = new URL(start.headers.get('location'));
    assert.match(a.searchParams.get('redirect_uri'), /\/admin\/auth\/callback\/google$/, 'the redirect address the owner already registered');
    const code = crypto.randomBytes(6).toString('hex');
    google.issue(code, { ...claims, nonce: a.searchParams.get('nonce'), pkce: a.searchParams.get('code_challenge') });
    return browser.get(`/admin/auth/callback/google?code=${code}&state=${a.searchParams.get('state')}`);
  };
  const b = client(srv.base);
  const cb = await signIn(b, { sub: 'g-sanne', email: 'sanne.g@example.com', verified: true });
  assert.equal(cb.status, 200); assert.match(cb.text, /url=\/cart#details/);
  const me = (await b.get('/shop-api/account')).json;
  assert.equal(me.customer.email, 'sanne.g@example.com'); assert.equal(me.customer.verified, true); assert.equal(me.customer.has_password, false);
  assert.deepEqual(me.providers.map((p) => p.provider), ['google']);
  assert.equal((await b.get('/admin/api/auth/me')).status, 401, 'a shop customer is not signed in to the CMS');
  // an unconfirmed Google address cannot take over an existing account
  const evil = await signIn(client(srv.base), { sub: 'g-evil', email: 'sanne.g@example.com', verified: false }, '/account');
  assert.match(evil.text, /account\?error=/);
  // the same Google account again: the same customer
  const again = client(srv.base);
  await signIn(again, { sub: 'g-sanne', email: 'sanne.g@example.com', verified: true });
  assert.equal((await again.get('/shop-api/account')).json.customer.id, me.customer.id);
  // CMS administrators are not touched by shop sign-ins
  const adm = await signIn(client(srv.base), { sub: 'g-admin', email: 'admin@example.com', verified: true });
  assert.equal(adm.status, 200);
  assert.ok((await admin.get('/admin/api/shop/customers')).json.customers.some((x) => x.email === 'admin@example.com'), 'a customer account, not a CMS session');
});
