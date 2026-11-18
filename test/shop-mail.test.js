'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, mockMollie, mockSmtp, wait } = require('./helpers');

let srv, admin, mollie, smtp;
before(async () => {
  mollie = await mockMollie(); smtp = await mockSmtp();
  srv = await startServer({ MOLLIE_API_BASE: mollie.base });
  admin = client(srv.base); await admin.login();
});
after(async () => { await srv.stop(); mollie.close(); smtp.close(); });

// decodes RFC 2047 encoded-words (=?UTF-8?Q?…?= / =?UTF-8?B?…?=), folded over several lines
function subjectOf(raw) {
  const m = /^Subject: (.*(?:\n[ \t].*)*)/m.exec(raw); if (!m) return '';
  return m[1].replace(/\n[ \t]/g, ' ').replace(/\?=\s+=\?/g, '?==?').replace(/=\?UTF-8\?([QB])\?([^?]*)\?=/gi, (_, enc, t) => enc.toUpperCase() === 'B'
    ? Buffer.from(t, 'base64').toString('utf8')
    : Buffer.from(t.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8'));
}
const customer = { name: 'Sanne de Vries', email: 'sanne@example.com', street: 'Kerkstraat 1', postal_code: '1234 AB', city: 'Delft', country: 'NL' };

test('Mollie settings: key validation, encrypted storage, connection check', async () => {
  assert.equal((await admin.put('/admin/api/shop/settings', { test_key: 'live_wrongkind' })).status, 400);
  assert.equal((await admin.put('/admin/api/shop/settings', { mode: 'live' })).status, 400, 'live mode needs a live key');
  assert.equal((await admin.put('/admin/api/shop/settings', { test_key: 'test_dHar4XY7LxsDOtmnkVtjNVWXLSlXsM' })).status, 200);
  const t = await admin.post('/admin/api/shop/settings/test', { mode: 'test' });
  assert.equal(t.status, 200); assert.deepEqual(t.json.methods.map(m => m.id), ['ideal', 'creditcard']);
  assert.equal(mollie.calls.at(-1).auth, 'Bearer test_dHar4XY7LxsDOtmnkVtjNVWXLSlXsM');
});

test('checkout → Mollie payment → paid via webhook → stock, mails, admin', async () => {
  // SMTP to the mock server
  assert.equal((await admin.put('/admin/api/mail/settings', { transport: 'smtp', host: 'localhost', port: smtp.port, security: 'none', from_email: 'shop@example.com', from_name: 'Demo shop', admin_email: 'owner@example.com' })).status, 200);
  const products = (await admin.get('/admin/api/shop/products')).json.products;
  const mug = products.find(p => p.slug === 'network-h-mug');
  const shopper = client(srv.base);
  // the cart is priced on the server: client prices are ignored
  const cart = (await shopper.post('/shop-api/cart', { items: [{ id: mug.id, qty: 2, price: 1 }] })).json;
  assert.equal(cart.subtotal_cents, 2 * mug.price_cents); assert.equal(cart.shipping_cents, 495);
  assert.equal((await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 999 }], customer })).status, 409, 'stock is checked');
  assert.equal((await shopper.post('/shop-api/checkout', { items: [], customer })).status, 400);
  assert.equal((await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 2 }], customer, }, { Origin: 'https://evil.example' })).status, 403);

  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 2 }], customer, note: 'Ring twice' });
  assert.equal(co.status, 200, co.text);
  assert.match(co.json.checkoutUrl, /^https:\/\/www\.mollie\.com\/checkout\//);
  const pay = [...mollie.payments.values()].at(-1);
  assert.equal(pay.amount.value, ((2 * mug.price_cents + 495) / 100).toFixed(2));
  assert.equal(pay.amount.currency, 'EUR');
  assert.match(pay.redirectUrl, /\/order\/[\w-]+$/);
  assert.equal(pay.webhookUrl, undefined, 'no webhook for a localhost address');

  // order page while pending
  const orderPath = co.json.orderUrl;
  assert.match((await shopper.get(orderPath)).text, /Waiting for payment/);

  // customer pays at Mollie; Mollie calls our webhook with only the id
  mollie.setStatus(pay.id, 'paid');
  const wh = await fetch(srv.base + '/shop-api/mollie/webhook', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'id=' + pay.id });
  assert.equal(wh.status, 200);
  assert.match((await shopper.get(orderPath)).text, /Thank you, your order is paid/);
  // a forged webhook for an unknown id does nothing and leaks nothing
  assert.equal((await fetch(srv.base + '/shop-api/mollie/webhook', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'id=tr_unknown' })).status, 200);

  const after = (await admin.get('/admin/api/shop/products')).json.products.find(p => p.id === mug.id);
  assert.equal(after.stock, mug.stock - 2);
  const orders = (await admin.get('/admin/api/shop/orders')).json;
  const order = orders.orders[0];
  assert.equal(order.status, 'paid'); assert.equal(orders.stats.to_handle, 1);

  // mails: customer confirmation and owner notification, through SMTP
  await wait(500);
  const subjects = smtp.messages.map(m => subjectOf(m.raw));
  assert.ok(subjects.some(s => /Thank you for your order HW-\d{4}-0001/.test(s)), subjects.join(' | '));
  assert.ok(subjects.some(s => /New paid order HW-\d{4}-0001 – € 32,85|New paid order HW-\d{4}-0001 – €\s?\d/.test(s)), subjects.join(' | '));
  const conf = smtp.messages.find(m => /Thank you for your order/.test(m.raw));
  assert.match(conf.to.join(), /sanne@example\.com/);
  assert.match(conf.raw, /Content-Type: text\/html/); assert.match(conf.raw, /Content-Type: text\/plain/);

  // status flow + refund through Mollie
  assert.equal((await admin.put(`/admin/api/shop/orders/${order.id}/status`, { status: 'shipped' })).status, 200);
  const ref = await admin.post(`/admin/api/shop/orders/${order.id}/refund`, {});
  assert.equal(ref.status, 200); assert.equal(ref.json.order.status, 'refunded');
  assert.ok(mollie.calls.some(c => c.url.endsWith('/refunds')));
  const detail = (await admin.get(`/admin/api/shop/orders/${order.id}`)).json;
  assert.ok(detail.events.some(e => e.type === 'refund'));
});

test('mail templates: variables, visual designer preview, test send, log', async () => {
  const list = (await admin.get('/admin/api/mail/templates')).json.templates;
  const tpl = list.find(t => t.key === 'order_paid');
  // edit preview shows raw {{variables}} and editor markers; normal preview fills in sample data
  const edit = (await admin.get(`/admin/mail-preview/${tpl.id}?edit=1`)).text;
  assert.match(edit, /\{\{customer\.name\}\}/); assert.match(edit, /data-cms-field=/);
  const prev = (await admin.get(`/admin/mail-preview/${tpl.id}`)).text;
  assert.match(prev, /Thank you, Sanne de Vries!/); assert.doesNotMatch(prev, /data-cms-/);
  // variables are HTML-escaped when filled in
  const full = (await admin.get(`/admin/api/mail/templates/${tpl.id}`)).json.template;
  const evil = { ...full, sample: { customer: { name: '<img src=x onerror=alert(1)>' }, order: {} } };
  await admin.put(`/admin/api/mail/templates/${tpl.id}`, { sample: evil.sample });
  assert.match((await admin.get(`/admin/mail-preview/${tpl.id}`)).text, /&lt;img src=x/);
  // custom template + test send
  const created = (await admin.post('/admin/api/mail/templates', { name: 'Newsletter', subject: 'Hello {{site.name}}' })).json.template;
  const sent = await admin.post(`/admin/api/mail/templates/${created.id}/send-test`, { to: 'me@example.com' });
  assert.equal(sent.json.status, 'sent');
  assert.ok(smtp.messages.some(m => subjectOf(m.raw) === 'Hello HemWeb Demo'));
  assert.equal((await admin.del(`/admin/api/mail/templates/${tpl.id}`)).status, 400, 'system templates cannot be deleted');
  const log = (await admin.get('/admin/api/mail/log')).json.log;
  assert.ok(log.filter(l => l.status === 'sent').length >= 3);
  // SMTP verify against the mock
  assert.equal((await admin.post('/admin/api/mail/settings/verify')).status, 200);
});
