'use strict';
// Payment management: methods on and off per provider, fees (included in the price or paid by the customer at
// checkout), the order amounts a method is offered for, and the finance overview; and the providers added in 1.12:
// ING Checkout (Pay.), Tikkie, Rabo Smart Pay, Revolut and bunq, against a stand-in for each (test/fixtures/bank-pay-mock.js).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { startServer, client } = require('./helpers');
const { bankPayMock, RABO_KEY, PAYNL_TOKEN } = require('./fixtures/bank-pay-mock');

let srv, admin, pm, mug;
before(async () => {
  pm = await bankPayMock();
  srv = await startServer({ ...pm.env });
  admin = client(srv.base); await admin.login();
  mug = (await admin.get('/admin/api/shop/products')).json.products.find((p) => p.slug === 'network-h-mug');
  // these tests are about one choice per provider; every method on its own (the default) has its own test below
  await admin.put('/admin/api/shop/settings', { methods_split: false });
});
after(async () => { await srv.stop(); pm.close(); });

const customer = { name: 'Sanne de Vries', email: 'sanne@example.com', phone: '0612345678', street: 'Kerkstraat 1', postal_code: '2611 AB', city: 'Delft', country: 'NL' };
const save = (b) => admin.put('/admin/api/shop/settings', b);
const latest = async () => (await admin.get('/admin/api/shop/orders')).json.orders[0];
const detail = async (id) => (await admin.get('/admin/api/shop/orders/' + id)).json;
const checkoutCfg = async () => JSON.parse(/id="hw-checkout">([^<]+)</.exec((await client(srv.base).get('/cart')).text)[1]);
const items = [{ id: () => mug.id, qty: 1 }];
const buy = (shopper, method, extra = {}) => shopper.post('/shop-api/checkout', { items: items.map((i) => ({ id: i.id(), qty: i.qty })), customer, method, ...extra });
const tokenOf = (o) => o.url ? o.url.split('/').pop() : null;
const local = (u) => { const x = new URL(u); return x.pathname + x.search; };

test('payment methods: on and off one by one, fees, order and order amounts', async () => {
  assert.match((await save({ provider: { id: 'paynl', enabled: true, token_code: 'AT-12', api_token: PAYNL_TOKEN, service_id: 'SL-1234-5678' } })).json.error, /AT-1234-5678/);
  assert.match((await save({ provider: { id: 'paynl', api_token: 'short' } })).json.error, /40 characters/);
  let r = await save({ provider: { id: 'paynl', enabled: true, token_code: 'AT-1234-5678', api_token: PAYNL_TOKEN, service_id: 'SL-1234-5678' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.doesNotMatch(JSON.stringify(r.json), new RegExp(PAYNL_TOKEN), 'the API token never goes back to the browser');
  const pm0 = r.json.settings.payment_methods.filter((m) => m.provider === 'paynl');
  assert.deepEqual(pm0.map((m) => [m.key, m.enabled]), [['paynl', true], ['paynl:ideal', false], ['paynl:creditcard', false], ['paynl:bancontact', false], ['paynl:paypal', false], ['paynl:applepay', false]],
    'the provider’s own page is on by default, the single methods are off');
  assert.ok(pm0.every((m) => m.ready && m.charge === 'included' && m.fee_fixed_cents === 0));
  assert.deepEqual((await checkoutCfg()).providers.map((p) => p.id), ['paynl']);

  // checks on what is saved
  assert.match((await save({ methods: { 'paynl:ideal': { fee_percent: 50 } } })).json.error, /between 0 and 20/);
  assert.match((await save({ methods: { 'paynl:nope': { enabled: true } } })).json.error, /Unknown payment method/);
  assert.match((await save({ methods: { 'paynl:ideal': { min_cents: 5000, max_cents: 1000 } } })).json.error, /below the minimum/);
  assert.match((await save({ methods: { 'paynl:ideal': { fee_fixed_cents: -1 } } })).json.error, /fixed fee/);

  r = await save({ methods: {
    paynl: { enabled: false },
    'paynl:ideal': { enabled: true, fee_fixed_cents: 29, charge: 'customer', label: 'iDEAL (Wero)' },
    'paynl:creditcard': { enabled: true, fee_fixed_cents: 25, fee_percent: 1.8, charge: 'included', min_cents: 2500 },
  }, method_order: ['paynl:creditcard', 'paynl:ideal'] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const cfg = await checkoutCfg();
  assert.deepEqual(cfg.providers.map((p) => p.id), ['paynl:creditcard', 'paynl:ideal'], 'in the owner’s order');
  const ideal = cfg.providers.find((p) => p.id === 'paynl:ideal');
  assert.equal(ideal.name, 'iDEAL (Wero)'); assert.equal(ideal.by, 'ING Checkout (Pay.)'); assert.deepEqual(ideal.fee, { fixed_cents: 29, percent: 0 });
  assert.equal(cfg.providers.find((p) => p.id === 'paynl:creditcard').fee, null, 'costs kept in the price are not shown to customers');
  const page = (await client(srv.base).get('/cart')).text;
  assert.match(page, /data-option="paynl:ideal"/); assert.match(page, /data-fee="paynl:ideal"/);

  // the cart: the costs of each method, and the methods offered for this amount
  const cart = (b) => client(srv.base).post('/shop-api/cart', { items: [{ id: mug.id, qty: 1 }], ...b });
  const plain = (await cart({})).json;
  const base = plain.subtotal_cents + plain.shipping_cents;
  assert.equal(plain.payment_fee_cents, 0); assert.equal(plain.total_cents, base);
  assert.deepEqual(plain.methods_offered, ['paynl:ideal'], 'credit card from € 25 only');
  assert.deepEqual(plain.method_fees, { 'paynl:ideal': 29 });
  let c = (await cart({ method: 'paynl:ideal' })).json;
  assert.equal(c.payment_method, 'paynl:ideal'); assert.equal(c.payment_fee_cents, 29); assert.equal(c.total_cents, base + 29);
  assert.equal(c.vat_cents, plain.vat_cents + Math.round(29 - 29 / 1.21), 'payment costs carry VAT like shipping');
  // a percentage is raised so that it is covered too: fee = (fixed + p × amount) / (1 − p)
  await save({ methods: { 'paynl:ideal': { fee_fixed_cents: 20, fee_percent: 1.5 } } });
  c = (await cart({ method: 'paynl:ideal' })).json;
  const fee = Math.ceil((20 + 0.015 * base) / 0.985);
  assert.equal(c.payment_fee_cents, fee);
  assert.ok(Math.abs(c.payment_cost_cents - c.payment_fee_cents) <= 1, 'the customer pays what the provider charges');
  const two = (await client(srv.base).post('/shop-api/cart', { items: [{ id: mug.id, qty: 2 }] })).json;
  assert.deepEqual(two.methods_offered, ['paynl:creditcard', 'paynl:ideal'], 'from € 25 credit card is offered');
  assert.equal(two.method_fees['paynl:creditcard'], 0);
  await save({ methods: { 'paynl:ideal': { fee_fixed_cents: 29, fee_percent: 0 } } });
});

test('ING Checkout (Pay.): payment method, test mode, return and exchange', async () => {
  const t = await admin.post('/admin/api/shop/settings/test', { provider: 'paynl', mode: 'test' });
  assert.equal(t.status, 200, JSON.stringify(t.json)); assert.match(t.json.message, /iDEAL, Visa Mastercard/);
  const shopper = client(srv.base);
  let co = await buy(shopper, 'paynl:ideal');
  assert.equal(co.status, 200, co.text);
  const sent = JSON.parse(pm.calls.filter((x) => x.path === '/paynl/v1/orders').at(-1).body);
  let o = await latest();
  assert.equal(o.payment_option, 'paynl:ideal'); assert.equal(o.payment_fee_cents, 29); assert.equal(o.method_name, 'iDEAL · ING Checkout (Pay.)');
  assert.equal(sent.amount.value, o.total_cents, 'Pay. is asked for the total with the payment costs');
  assert.deepEqual(sent.paymentMethod, { id: 10 }); assert.equal(sent.integration.test, true); assert.equal(sent.reference, o.number);
  assert.match(sent.returnUrl, /\/shop-api\/pay\/paynl\/return\//); assert.equal(sent.exchangeUrl, undefined, 'no exchange address on localhost');
  assert.ok(sent.description.length <= 32);
  const d = await detail(o.id);
  assert.equal(d.provider.fee_cents, 29); assert.equal(d.provider.cost_cents, 29); assert.equal(d.provider.method, 'iDEAL · ING Checkout (Pay.)');
  // paying on the page and coming back: the CMS asks Pay. for the status
  let page = await fetch(co.json.redirect, { redirect: 'manual' });
  let back = await shopper.get(local(page.headers.get('location')));
  assert.equal(back.status, 302); assert.match(back.headers.get('location'), /^\/order\//);
  assert.equal((await latest()).status, 'paid');
  // the exchange: Pay. posts, the CMS answers TRUE and asks Pay.
  co = await buy(shopper, 'paynl:creditcard');
  assert.equal(co.status, 400, 'credit card is not offered under € 25');
  co = await buy(shopper, 'paynl:ideal');
  o = await latest();
  await fetch(co.json.redirect, { redirect: 'manual' });
  const id = new URL(co.json.redirect).pathname.split('/').pop();
  const ex = await fetch(srv.base + '/shop-api/pay/paynl/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event: 'status_changed', type: 'order', version: 1, id: 'x', object: { id, status: { code: 100, action: 'PAID' } } }) });
  assert.equal(ex.status, 200); assert.equal(await ex.text(), 'TRUE');
  assert.equal((await detail(o.id)).order.status, 'paid');
  const unknown = await fetch(srv.base + '/shop-api/pay/paynl/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ object: { id: '00000000-0000-0000-0000-000000000000' } }) });
  assert.equal(unknown.status, 200, 'unknown orders: nothing to do, nothing to leak');
  // the order page names the method and the payment costs
  const op = await shopper.get('/order/' + d.order.token);
  assert.match(op.text, /Payment costs|Transactiekosten/); assert.match(op.text, /iDEAL · ING Checkout \(Pay\.\)/);
});

test('Tikkie: a sandbox app token, the payment link on the order page, notifications and refunds', async () => {
  let r = await save({ provider: { id: 'tikkie', enabled: true, test_api_key: 'tikkie-key', days: '3' } });
  let tk = r.json.settings.providers.find((p) => p.id === 'tikkie');
  assert.equal(tk.ready_test, false, 'no app token yet');
  assert.match((await save({ provider: { id: 'tikkie', days: '99' } })).json.error, /1 to 60/);
  const t = await admin.post('/admin/api/shop/settings/test', { provider: 'tikkie', mode: 'test' });
  assert.equal(t.status, 200, JSON.stringify(t.json)); assert.match(t.json.message, /sandbox app token was made/);
  tk = t.json.settings.providers.find((p) => p.id === 'tikkie');
  assert.equal(tk.ready_test, true); assert.match(tk.stored.test_app_token, /•/);
  assert.equal((await checkoutCfg()).providers.some((p) => p.id === 'tikkie'), true);

  const shopper = client(srv.base);
  let co = await buy(shopper, 'tikkie');
  assert.equal(co.status, 200, co.text);
  assert.equal(co.json.checkoutUrl, null, 'Tikkie sends nobody back: the order page has the link');
  let o = await latest();
  const pr = [...pm.tikkie.values()].at(-1);
  assert.equal(pr.amountInCents, o.total_cents); assert.equal(pr.referenceId, o.number);
  assert.equal(pr.expiryDate, new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10));
  const op = await shopper.get(co.json.redirect);
  assert.ok(op.text.includes(pr.url), 'the order page links to the Tikkie'); assert.match(op.text, /Pay with Tikkie|Betalen met Tikkie/);
  await fetch(pr.url);
  const st = await shopper.get(`/shop-api/order/${co.json.redirect.split('/').pop()}/status`);
  assert.equal(st.json.status, 'paid');
  // a notification: the CMS asks Tikkie
  co = await buy(shopper, 'tikkie');
  o = await latest();
  const pr2 = [...pm.tikkie.values()].at(-1);
  await fetch(pr2.url);
  const n = await fetch(srv.base + '/shop-api/pay/tikkie/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscriptionId: 'sub', notificationType: 'PAYMENT', paymentRequestToken: pr2.paymentRequestToken, paymentToken: 'pt' }) });
  assert.equal(n.status, 200);
  assert.equal((await detail(o.id)).order.status, 'paid');
  // a refund goes back per payment
  r = await admin.post(`/admin/api/shop/orders/${o.id}/refund`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(pr2.payments[0].refunds, [o.total_cents]);
  assert.equal((await detail(o.id)).order.status, 'refunded');
});

test('Rabo Smart Pay: a forced payment brand, the signed return, the webhook and the status pull', async () => {
  assert.match((await save({ provider: { id: 'rabo', enabled: true, test_signing_key: 'not base64!' } })).json.error, /base64/);
  let r = await save({ provider: { id: 'rabo', enabled: true, test_refresh_token: 'rabo-refresh', test_signing_key: RABO_KEY }, methods: { 'rabo:ideal': { enabled: true } } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const t = await admin.post('/admin/api/shop/settings/test', { provider: 'rabo', mode: 'test' });
  assert.equal(t.status, 200, JSON.stringify(t.json)); assert.match(t.json.message, /IDEAL, CARDS/); assert.doesNotMatch(t.json.message, /PAYPAL/);

  const shopper = client(srv.base);
  let co = await buy(shopper, 'rabo:ideal');
  assert.equal(co.status, 200, co.text);
  let o = await latest();
  const ann = [...pm.rabo.values()].at(-1);
  assert.equal(ann.paymentBrand, 'IDEAL'); assert.equal(ann.paymentBrandForce, 'FORCE_ONCE');
  assert.equal(ann.merchantOrderId, o.number.replace(/-/g, '')); assert.equal(ann.amount.amount, o.total_cents);
  assert.match(ann.merchantReturnURL, /\/shop-api\/pay\/rabo\/return\//);
  let page = await fetch(co.json.redirect, { redirect: 'manual' });
  await shopper.get(local(page.headers.get('location')));
  assert.equal((await detail(o.id)).order.status, 'paid', 'the signed return says COMPLETED');
  // a return with a wrong signature changes nothing; the order page does not poll Rabobank
  co = await buy(shopper, 'rabo');
  const second = await latest();
  page = await fetch(co.json.redirect + '?result=COMPLETED', { redirect: 'manual' });
  const forged = new URL(page.headers.get('location')); forged.searchParams.set('signature', 'ab'.repeat(64));
  await shopper.get(forged.pathname + forged.search);
  assert.equal((await detail(second.id)).order.status, 'pending_payment');
  assert.match((await admin.post(`/admin/api/shop/orders/${second.id}/sync`, {})).json.error, /Smart Pay dashboard/);
  // a third order is cancelled at Rabobank; the webhook brings both results (in two pulls)
  co = await buy(shopper, 'rabo');
  const third = await latest();
  await fetch(co.json.redirect + '?result=CANCELLED', { redirect: 'manual' });
  const bad = await fetch(srv.base + '/shop-api/pay/rabo/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pm.raboNotification(Buffer.from('another-key-0123456789').toString('base64'))) });
  assert.equal(bad.status, 400, 'a notification signed with another key');
  const pulls = pm.calls.filter((x) => /events\/results/.test(x.path)).length;
  const hook = await fetch(srv.base + '/shop-api/pay/rabo/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pm.raboNotification()) });
  assert.equal(hook.status, 200);
  assert.ok(pm.calls.filter((x) => /events\/results/.test(x.path)).length - pulls >= 2, 'pulled until no more results');
  assert.equal((await detail(second.id)).order.status, 'paid');
  assert.equal((await detail(third.id)).order.status, 'canceled');
});

test('Revolut: the webhook is registered and signed, refunds', async () => {
  await save({ provider: { id: 'revolut', enabled: true, test_secret_key: 'sk_mock_revolut_test' }, public_url: 'https://shop.example.com' });
  const t = await admin.post('/admin/api/shop/settings/test', { provider: 'revolut', mode: 'test' });
  assert.equal(t.status, 200, JSON.stringify(t.json)); assert.match(t.json.message, /registered at Revolut/);
  assert.equal(pm.hooks.revolut.at(-1).url, 'https://shop.example.com/shop-api/pay/revolut/webhook');
  assert.match(t.json.settings.providers.find((p) => p.id === 'revolut').stored.test_webhook_secret, /^wsk_/);
  const secret = pm.hooks.revolut.at(-1).signing_secret;
  assert.equal((await admin.post('/admin/api/shop/settings/test', { provider: 'revolut', mode: 'test' })).status, 200);
  assert.equal(pm.hooks.revolut.length, 1, 'testing again does not register a second webhook');

  const shopper = client(srv.base);
  const co = await buy(shopper, 'revolut');
  assert.equal(co.status, 200, co.text);
  const o = await latest();
  const ro = [...pm.revolut.values()].at(-1);
  assert.equal(ro.amount, o.total_cents); assert.equal(ro.merchant_order_data.reference, o.number); assert.equal(ro.customer.email, customer.email);
  assert.match(ro.redirect_url, /^https:\/\/shop\.example\.com\/shop-api\/pay\/revolut\/return\//);
  assert.ok(pm.calls.filter((x) => x.path === '/revolut/api/orders').every((x) => x.headers['revolut-api-version']));
  await fetch(co.json.redirect, { redirect: 'manual' });
  const post = (ev) => fetch(srv.base + '/shop-api/pay/revolut/webhook', { method: 'POST', headers: ev.headers, body: ev.raw });
  assert.equal((await post(pm.revolutEvent(ro.id, 'wsk_wrong'))).status, 400);
  assert.equal((await post(pm.revolutEvent(ro.id, secret, { at: Date.now() - 3600000 }))).status, 400, 'an old timestamp');
  assert.equal((await detail(o.id)).order.status, 'pending_payment');
  assert.equal((await post(pm.revolutEvent(ro.id, secret))).status, 200);
  assert.equal((await detail(o.id)).order.status, 'paid');
  let r = await admin.post(`/admin/api/shop/orders/${o.id}/refund`, { amount_cents: 500 });
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(ro.refunded_amount, 500);
  assert.equal((await detail(o.id)).order.status, 'paid', 'a partial refund keeps the order');
  r = await admin.post(`/admin/api/shop/orders/${o.id}/refund`, { amount_cents: o.total_cents - 500 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await detail(o.id)).order.status, 'refunded');
  await save({ public_url: '' });
});

test('bunq: the handshake once, signed requests, bunq.me links, a new session, callbacks', async () => {
  assert.match((await save({ provider: { id: 'bunq', enabled: true, iban: 'not an iban' } })).json.error, /IBAN/);
  await save({ provider: { id: 'bunq', enabled: true, test_api_key: 'bunq-key', iban: 'nl22 bunq 2025 0000 08' } });
  const t = await admin.post('/admin/api/shop/settings/test', { provider: 'bunq', mode: 'test' });
  assert.equal(t.status, 200, JSON.stringify(t.json)); assert.match(t.json.message, /NL22BUNQ2025000008/);
  assert.equal(pm.bunq.keys.length, 1);
  const shopper = client(srv.base);
  let co = await buy(shopper, 'bunq');
  assert.equal(co.status, 200, co.text);
  let o = await latest();
  const tab = [...pm.bunq.tabs.values()].at(-1);
  assert.equal(tab.monetary_account_id, 8); assert.equal(tab.amount, (o.total_cents / 100).toFixed(2));
  assert.equal(co.json.redirect, tab.bunqme_tab_share_url);
  assert.equal(pm.bunq.keys.length, 1, 'the installation is remembered');
  await fetch(tab.bunqme_tab_share_url, { redirect: 'manual' });
  assert.equal((await shopper.get(`/shop-api/order/${(await detail(o.id)).order.token}/status`)).json.status, 'paid');
  // the session ran out: a new one, and the payment link is still made
  pm.expireBunqSessions();
  co = await buy(shopper, 'bunq');
  assert.equal(co.status, 200, co.text);
  o = await latest();
  const tab2 = [...pm.bunq.tabs.values()].at(-1);
  await fetch(tab2.bunqme_tab_share_url, { redirect: 'manual' });
  const cb = await fetch(srv.base + '/shop-api/pay/bunq/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ NotificationUrl: { category: 'BUNQME_TAB', event_type: 'BUNQME_TAB_RESULT_INQUIRY_CREATED', object: { BunqMeTabResultInquiry: { bunq_me_tab_id: tab2.id } } } }) });
  assert.equal(cb.status, 200);
  assert.equal((await detail(o.id)).order.status, 'paid');
  assert.ok(pm.calls.filter((x) => x.path.startsWith('/bunq/') && x.body).every((x) => x.path === '/bunq/installation' || x.headers['x-bunq-client-signature']), 'every request with a body is signed');
});

test('refunds: through Pay., bunq or by hand, in parts, with an email each time; Rabo Smart Pay is recorded by hand', async () => {
  const shopper = client(srv.base);
  const refund = (id, b) => admin.post(`/admin/api/shop/orders/${id}/refund`, b);
  const mails = async () => (await admin.get('/admin/api/mail/log')).json.log.filter((m) => m.template_key === 'order_refunded');
  const before = (await mails()).length;
  // Pay.: part through Pay. (its own order id), the rest recorded by hand
  let co = await buy(shopper, 'paynl:ideal');
  let o = await latest();
  await fetch(co.json.redirect, { redirect: 'manual' });
  await shopper.get(`/shop-api/order/${(await detail(o.id)).order.token}/status`);
  assert.equal((await detail(o.id)).order.status, 'paid');
  assert.match((await refund(o.id, { amount_cents: o.total_cents + 1 })).json.error, /At most/);
  let r = await refund(o.id, { amount_cents: 500, note: 'Handle was chipped' });
  assert.equal(r.status, 200, r.text);
  const po = [...pm.paynl.values()].at(-1);
  assert.deepEqual(po.refunds, [500]);
  assert.equal(r.json.order.status, 'paid'); assert.equal(r.json.order.refunded_cents, 500);
  r = await refund(o.id, { manual: true, note: 'Rest paid back in the shop', notify: false });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.order.status, 'refunded'); assert.equal(r.json.order.refunded_cents, o.total_cents);
  const d = await detail(o.id);
  assert.deepEqual(d.refunds.map((x) => [x.via, x.amount_cents]), [['provider', 500], ['manual', o.total_cents - 500]]);
  assert.match(d.events.map((e) => e.message).join('\n'), /refunded through ING Checkout/);
  assert.equal((await refund(o.id, {})).status, 400, 'nothing left to refund');
  let m = await mails();
  assert.equal(m.length - before, 1, 'one email: the second refund was recorded without one');
  const html = (await admin.get('/admin/mail-log/' + m[0].id)).text;
  assert.match(html, /Handle was chipped/); assert.match(html, new RegExp(o.number));
  assert.match((await shopper.get('/order/' + d.order.token)).text, /Refunded|Terugbetaald/);
  // bunq: a payment back to the account the customer paid from
  co = await buy(shopper, 'bunq');
  o = await latest();
  await fetch(co.json.redirect, { redirect: 'manual' });
  await shopper.get(`/shop-api/order/${(await detail(o.id)).order.token}/status`);
  r = await refund(o.id, {});
  assert.equal(r.status, 200, r.text); assert.equal(r.json.order.status, 'refunded');
  const back = pm.bunq.payments.at(-1);
  assert.equal(back.counterparty_alias.value, 'NL91ABNA0417164300'); assert.equal(back.amount.value, (o.total_cents / 100).toFixed(2));
  // Rabo Smart Pay cannot refund from the CMS: the owner refunds in the dashboard and records it
  co = await buy(shopper, 'rabo');
  o = await latest();
  const page = await fetch(co.json.redirect, { redirect: 'manual' });
  await shopper.get(local(page.headers.get('location')));
  assert.equal((await detail(o.id)).provider.can_refund, false);
  r = await refund(o.id, { amount_cents: 300 });
  assert.equal(r.status, 400); assert.match(r.json.error, /Smart Pay dashboard/);
  r = await refund(o.id, { amount_cents: 300, manual: true });
  assert.equal(r.status, 200); assert.equal(r.json.order.refunded_cents, 300);
  assert.equal((await mails()).length - before, 3);
});

test('finance: revenue, payment costs and commission per method and period; CSV export', async () => {
  let f = (await admin.get('/admin/api/shop/finance?mode=test&from=2000-01-01&to=2100-12-31')).json;
  const orders = (await admin.get('/admin/api/shop/orders')).json.orders.filter((o) => o.payment_mode === 'test');
  const paid = orders.filter((o) => ['paid', 'processing', 'shipped', 'completed', 'refunded'].includes(o.status));
  const refunds = (await Promise.all(paid.map((o) => detail(o.id)))).map((x) => x.order.refunded_cents);
  assert.equal(f.by, 'month');
  assert.equal(f.totals.orders, paid.length, 'every paid order, refunded ones too');
  assert.equal(f.totals.gross_cents, paid.reduce((a, o) => a + o.total_cents, 0));
  assert.equal(f.totals.fee_cents, paid.reduce((a, o) => a + o.payment_fee_cents, 0));
  assert.equal(f.totals.refunded_cents, refunds.reduce((a, c) => a + c, 0)); assert.equal(f.totals.refunded_orders, refunds.filter(Boolean).length);
  assert.ok(f.totals.refunded_cents > 0);
  assert.equal(f.totals.cost_cents, paid.reduce((a, o) => a + (o.payment_cost_cents || 0), 0), 'commission of refunded orders still counts');
  assert.equal(f.totals.net_cents, f.totals.gross_cents - f.totals.refunded_cents - f.totals.cost_cents);
  assert.equal(f.totals.estimated, 0);
  const ideal = f.methods.find((m) => m.key === 'paynl:ideal');
  assert.equal(ideal.name, 'iDEAL · ING Checkout (Pay.)'); assert.equal(ideal.orders, 3); assert.equal(ideal.fee_cents, 87); assert.equal(ideal.cost_cents, 87);
  assert.equal(f.methods.reduce((a, m) => a + m.orders, 0), f.totals.orders);
  assert.equal(f.periods.reduce((a, p) => a + p.gross_cents, 0), f.totals.gross_cents);
  assert.ok(f.rates.some((x) => x.key === 'paynl:ideal' && x.charge === 'customer' && x.fee_fixed_cents === 29));
  assert.equal((await admin.get('/admin/api/shop/finance?mode=live&from=2000-01-01&to=2100-12-31')).json.totals.orders, 0, 'test payments are not live revenue');
  const day = new Date().toISOString().slice(0, 10);
  assert.equal((await admin.get(`/admin/api/shop/finance?mode=test&from=${day}&to=${day}`)).json.by, 'day');
  // an order from before the payment management (no recorded commission): estimated with the current rates
  const Database = require('../src/core/sqlite');
  const db = new Database(path.join(srv.dataDir, 'cms.sqlite'));
  const one = paid.find((o) => o.payment_option === 'paynl:ideal');
  db.prepare('UPDATE orders SET payment_cost_cents = NULL WHERE id = ?').run(one.id); db.close();
  f = (await admin.get('/admin/api/shop/finance?mode=test&from=2000-01-01&to=2100-12-31')).json;
  assert.equal(f.totals.estimated, 1);
  assert.equal(f.methods.find((m) => m.key === 'paynl:ideal').cost_cents, 87, 'the estimate uses the current rate');
  const csv = await admin.get('/admin/api/shop/finance.csv?mode=test&from=2000-01-01&to=2100-12-31');
  assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.text, /^﻿?Order,Date,Status,Mode,Payment method,Total,Payment costs paid by the customer,Refunded,Commission,Commission estimated,Net\r\n/);
  assert.ok(csv.text.includes(one.number + ','));
  assert.equal(csv.text.trim().split('\r\n').length, 1 + paid.length);
  // the screens are in the admin menu, behind the right permissions
  const anon = await client(srv.base).get('/admin/api/shop/finance');
  assert.equal(anon.status, 401);
});

test('every payment method on its own at checkout: the provider page split into its methods, with its fees', async () => {
  await save({ methods_split: true, provider: { id: 'paynl', enabled: true, token_code: 'AT-1234-5678', api_token: PAYNL_TOKEN, service_id: 'SL-1234-5678' },
    methods: { paynl: { enabled: true, fee_percent: 1, charge: 'customer' }, 'paynl:ideal': null, 'paynl:creditcard': null, 'paynl:bancontact': null, 'paynl:paypal': null, 'paynl:applepay': null } });
  const ids = (await checkoutCfg()).providers.map((p) => p.id).filter((id) => id.startsWith('paynl'));
  assert.deepEqual(ids.sort(), ['paynl:bancontact', 'paynl:creditcard', 'paynl:ideal', 'paynl:paypal'], 'each method on its own (in the owner’s order); Apple Pay needs the provider page');
  const ideal = (await checkoutCfg()).providers.find((p) => p.id === 'paynl:ideal');
  assert.deepEqual(ideal.fee, { fixed_cents: 0, percent: 1 }, 'the page’s fees');
  // one method switched off on its own stays off; the switch back gives one choice per provider again
  await save({ methods: { 'paynl:paypal': { enabled: false } } });
  assert.ok(!(await checkoutCfg()).providers.some((p) => p.id === 'paynl:paypal'));
  await save({ methods_split: false });
  assert.deepEqual((await checkoutCfg()).providers.map((p) => p.id).filter((id) => id.startsWith('paynl')), ['paynl']);
});
