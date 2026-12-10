'use strict';
// Payments for a site's own module (src/modules/shop/module-pay.js, 10 Dec 2026): a site module (here "payer", the way
// TheorieDelft does it) takes payments through the shop's checkout. One way to pay in total: straight to the provider;
// several: the order page lets the customer choose, with the logos and never the provider's name. Paid, the order is
// completed without the shop's order mails and the module hears of it; refunds go through the provider; the customer
// goes back to the module's page. A shop without a storefront hides the products, cart and accounts.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, mockMollie, tmpDir, ROOT } = require('./helpers');

let srv, admin, mm, site;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, tries = 40) {
  for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('waited in vain for ' + what);
}

before(async () => {
  mm = await mockMollie();
  site = tmpDir('site-modpay');
  fs.mkdirSync(path.join(site, 'themes', 'plain'), { recursive: true });
  fs.mkdirSync(path.join(site, 'modules', 'payer'), { recursive: true });
  fs.writeFileSync(path.join(site, 'package.json'), JSON.stringify({ name: 'payer-site', private: true, version: '1.0.0' }));
  fs.writeFileSync(path.join(site, 'themes', 'plain', 'theme.js'),
    "module.exports = { name: 'Plain', layout: (c) => '<!doctype html><html lang=\"nl\"><body>' + c.content + c.foot + '</body></html>' };\n");
  // the site's module: its routes call the shop's pay API and remember what the shop told it
  fs.writeFileSync(path.join(site, 'modules', 'payer', 'index.js'), `
const seen = [];
module.exports = { id: 'payer', name: 'Payer', description: 'test module that sells', migrations: [{
  id: 'payer_001_site', version: '1.16.0', order: 900, description: 'theme and language',
  up(d) { d.prepare("INSERT INTO settings (key, value) VALUES ('site', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ name: 'Payer', language: 'nl', theme: 'plain' })); } }],
  setup(ctx) {
    const pay = () => ctx.modules.list().find((m) => m.id === 'shop').pay;
    pay().onChange('payer', (p, kind) => seen.push({ id: p.id, kind, status: p.status, refunded: p.refunded_cents, meta: p.meta }));
    const j = ctx.express.json();
    const run = (fn) => async (req, res) => { try { res.json(await fn(req)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } };
    ctx.app.get('/payer/options', run((req) => pay().options(req.query.cents ? +req.query.cents : undefined, { lang: 'nl' })));
    ctx.app.post('/payer/start', j, run((req) => pay().start({ source: 'payer', ...req.body })));
    ctx.app.get('/payer/get/:id', run((req) => pay().get(req.params.id)));
    ctx.app.post('/payer/refund/:id', j, run((req) => pay().refund(req.params.id, req.body.cents, req.body.note)));
    ctx.app.get('/payer/refunds/:id', run((req) => pay().refunds(req.params.id)));
    ctx.app.get('/payer/seen', run(() => seen));
    ctx.app.get('/payer/hosts', run(() => pay().formHosts()));
    ctx.app.get('/payer/klaar', (req, res) => res.send('terug bij de module'));
  } };
`);
  srv = await startServer({ HEMWEB_ROOT: site, PUBLIC_DIR: path.join(ROOT, 'public'), HEMWEB_NO_SEED: '1', MOLLIE_API_BASE: mm.base }, { dataDir: path.join(site, 'data') });
  admin = client(srv.base); await admin.login();
});
after(async () => { await srv.stop(); mm.close(); });

const save = (b) => admin.put('/admin/api/shop/settings', b);
const start = (b) => client(srv.base).post('/payer/start', { cents: 4995, vat_rate: 21, description: 'Theoriecursus Auto', customer: { name: 'Sanne de Vries', email: 'sanne@example.com' },
  meta: { order_id: 7 }, returnUrl: `${srv.base}/payer/klaar`, base: srv.base, ...b });
const seen = async () => (await client(srv.base).get('/payer/seen')).json;
const adminOrder = async (number) => {
  const o = (await admin.get('/admin/api/shop/orders')).json.orders.find((x) => x.number === number);
  return (await admin.get('/admin/api/shop/orders/' + o.id)).json;
};

test('no payment methods yet: nothing to offer, starting says so', async () => {
  assert.deepEqual((await client(srv.base).get('/payer/options')).json, []);
  const r = await start({});
  assert.equal(r.status, 503);
  assert.match(r.json.error, /not set up/);
});

test('one way to pay: straight to the provider; paid → completed, the module hears it, no shop mails; refunds', async () => {
  // Mollie with iDEAL only, no storefront (as TheorieDelft's setup does)
  assert.equal((await save({ test_key: 'test_modulepaymodulepaymodulepay', storefront: false, methods: { 'mollie:creditcard': { enabled: false }, 'mollie:bancontact': { enabled: false }, 'mollie:paypal': { enabled: false } } })).status, 200);
  const opts = (await client(srv.base).get('/payer/options?cents=4995')).json;
  assert.deepEqual(opts.map((o) => [o.id, o.name]), [['mollie:ideal', 'iDEAL']]);
  assert.deepEqual(opts[0].icons, [{ src: '/shop-assets/pay/ideal.svg', alt: 'iDEAL | Wero' }]);
  assert.equal((await client(srv.base).get('/shop-assets/pay/ideal.svg')).status, 200);
  assert.match((await client(srv.base).get('/payer/hosts')).text, /https:\/\/www\.mollie\.com/);
  // a start that misses what it needs
  assert.equal((await start({ customer: { name: 'X' } })).status, 400);
  assert.equal((await start({ cents: 0 })).status, 400);
  assert.equal((await start({ method: 'stripe:card' })).status, 400, 'a method that is not on');

  const r = await start({});
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.id, /^xms_[a-f0-9]{24}$/);
  assert.match(r.json.redirect, /^https:\/\/www\.mollie\.com\/checkout\/mock\//, 'one option: no choice, straight to the payment page');
  const created = mm.calls.filter((c) => c.method === 'POST' && c.url === '/v2/payments').at(-1).body;
  assert.equal(created.amount.value, '49.95');
  assert.equal(created.method, 'ideal');
  assert.equal(created.description, 'Theoriecursus Auto');
  assert.match(created.redirectUrl, new RegExp(`/order/${r.json.token}$`));
  let p = (await client(srv.base).get('/payer/get/' + r.json.id)).json;
  assert.deepEqual([p.status, p.amount_cents, p.price_cents, p.meta], ['open', 4995, 4995, { order_id: 7 }]);
  // back from the provider while it is still open: to the module's page (which shows the status)
  let back = await client(srv.base).get('/order/' + r.json.token, { Accept: 'text/html' });
  assert.equal(back.status, 303);
  assert.equal(back.headers.get('location'), `${srv.base}/payer/klaar`);

  mm.setStatus([...mm.payments.keys()].at(-1), 'paid');
  p = (await client(srv.base).get('/payer/get/' + r.json.id)).json;
  assert.equal(p.status, 'paid');
  const ev = await until(async () => (await seen()).find((e) => e.id === r.json.id && e.kind === 'paid'), 'the paid event');
  assert.deepEqual(ev.meta, { order_id: 7 });
  const o = await adminOrder(p.number);
  assert.equal(o.order.status, 'completed', 'nothing to ship: completed');
  assert.equal(o.order.source, 'payer');
  assert.equal(o.order.delivery, 'none');
  assert.ok(!o.events.some((e) => e.type === 'mail'), 'no order mails from the shop: the module sends its own');
  back = await client(srv.base).get('/order/' + r.json.token, { Accept: 'text/html' });
  assert.equal(back.headers.get('location'), `${srv.base}/payer/klaar`, 'paid: back to the module');

  // a part back through the provider, made by the module: no event back to it
  let rf = await client(srv.base).post('/payer/refund/' + r.json.id, { cents: 1000, note: 'Goodwill' });
  assert.equal(rf.status, 200, rf.text);
  assert.match(rf.json.id, /^xmsre_\d+$/);
  assert.equal(rf.json.status, 'pending');
  assert.ok(mm.calls.some((c) => c.method === 'POST' && /\/refunds$/.test(c.url) && c.body.amount.value === '10.00'));
  assert.equal((await client(srv.base).post('/payer/refund/' + r.json.id, { cents: 9999 })).status, 400, 'not more than is left');
  let list = (await client(srv.base).get('/payer/refunds/' + r.json.id)).json;
  assert.deepEqual(list.map((x) => [x.id, x.cents, x.status]), [[rf.json.id, 1000, 'pending']]);
  // the rest by hand in the admin: the module hears of it
  const left = await admin.post(`/admin/api/shop/orders/${o.order.id}/refund`, { manual: true, note: 'contant terug', notify: false });
  assert.equal(left.status, 200, left.text);
  assert.equal(left.json.order.status, 'refunded');
  await until(async () => (await seen()).find((e) => e.id === r.json.id && e.kind === 'refund'), 'the refund event');
  assert.equal((await seen()).filter((e) => e.id === r.json.id && e.kind === 'refund').length, 1, 'only the refund made in the admin');
  p = (await client(srv.base).get('/payer/get/' + r.json.id)).json;
  assert.deepEqual([p.status, p.refunded_cents], ['refunded', 4995]);
  list = (await client(srv.base).get('/payer/refunds/' + r.json.id)).json;
  assert.deepEqual(list.map((x) => [x.cents, x.status]), [[1000, 'pending'], [3995, 'manual']]);
});

test('several ways to pay: the customer chooses on the order page; bank transfer; cancelling', async () => {
  assert.equal((await save({ provider: { id: 'bank', enabled: true, account_name: 'Payer B.V.', iban: 'NL91ABNA0417164300', days: '5' } })).status, 200);
  const opts = (await client(srv.base).get('/payer/options?cents=4995')).json;
  assert.deepEqual(opts.map((o) => o.id).sort(), ['bank', 'mollie:ideal']);
  assert.equal(opts.find((o) => o.id === 'bank').name, 'Bankoverschrijving', 'in the site’s language');

  const r = await start({});
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.redirect, `${srv.base}/order/${r.json.token}`, 'several: the order page, to choose');
  const shopper = client(srv.base);
  const page = await shopper.get('/order/' + r.json.token, { Accept: 'text/html' });
  assert.equal(page.status, 200);
  assert.match(page.text, /Kies hoe je wilt betalen/);
  assert.match(page.text, /action="\/shop-api\/order\/[\w-]+\/choose"/);
  assert.match(page.text, /value="mollie:ideal"[\s\S]*\/shop-assets\/pay\/ideal\.svg[\s\S]*iDEAL/);
  assert.match(page.text, /Bankoverschrijving/);
  assert.doesNotMatch(page.text.replace(/<[^>]*>/g, ' '), /Mollie/i, 'customers never see the provider');
  assert.match(page.headers.get('content-security-policy') || '', /form-action 'self'[^;]*https:\/\/www\.mollie\.com/, 'the choice may go on to the payment page');
  // no storefront: no cart, products or accounts, the order page has the shop's script
  assert.equal((await client(srv.base).get('/cart', { Accept: 'text/html' })).status, 404);
  assert.equal((await client(srv.base).get('/account', { Accept: 'text/html' })).status, 404);
  assert.equal((await client(srv.base).get('/', { Accept: 'text/html' })).text.includes('/shop-assets/shop.js'), false);
  assert.equal((await client(srv.base).post('/shop-api/checkout', { items: [], customer: {} })).status, 404);

  // a method that is not on: back to the choice, with a message
  let ch = await shopper.req('POST', `/shop-api/order/${r.json.token}/choose`, 'method=stripe%3Acard', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.equal(ch.status, 303);
  assert.equal(ch.headers.get('location'), `/order/${r.json.token}?e=1`);
  assert.match((await shopper.get(ch.headers.get('location'), { Accept: 'text/html' })).text, /Dat lukte niet/);
  // bank transfer: the order page shows the account and the reference
  ch = await shopper.req('POST', `/shop-api/order/${r.json.token}/choose`, 'method=bank', { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.equal(ch.status, 303);
  assert.equal(ch.headers.get('location'), `/order/${r.json.token}`);
  const bank = await shopper.get(`/order/${r.json.token}`, { Accept: 'text/html' });
  assert.equal(bank.status, 200);
  assert.match(bank.text, /NL91 ?ABNA/);
  assert.match(bank.text, /\/shop-assets\/shop\.js/);
  assert.equal((await client(srv.base).get('/payer/get/' + r.json.id)).json.status, 'open');
  // paid by hand in the admin
  const number = (await client(srv.base).get('/payer/get/' + r.json.id)).json.number;
  const o = await adminOrder(number);
  assert.equal(o.order.payment_provider, 'bank');
  assert.equal((await admin.put(`/admin/api/shop/orders/${o.order.id}/status`, { status: 'paid' })).status, 200);
  await until(async () => (await seen()).find((e) => e.id === r.json.id && e.kind === 'paid'), 'paid by bank transfer');
  assert.equal((await shopper.get(`/order/${r.json.token}`, { Accept: 'text/html' })).headers.get('location'), `${srv.base}/payer/klaar`);

  // the method asked for: straight there, without the choice
  const direct = await start({ method: 'mollie:ideal' });
  assert.match(direct.json.redirect, /^https:\/\/www\.mollie\.com\/checkout\/mock\//);

  // cancelled on the order page: back to the module, which hears it
  const c = await start({});
  const cancel = await shopper.get(`/shop-api/pay/choice/cancel/${c.json.token}`);
  assert.equal(cancel.headers.get('location'), `/order/${c.json.token}`);
  assert.equal((await shopper.get(`/order/${c.json.token}`, { Accept: 'text/html' })).headers.get('location'), `${srv.base}/payer/klaar`);
  assert.equal((await client(srv.base).get('/payer/get/' + c.json.id)).json.status, 'canceled');
  await until(async () => (await seen()).find((e) => e.id === c.json.id && e.kind === 'canceled'), 'the cancel event');
  // unknown ids
  assert.equal((await client(srv.base).get('/payer/get/xms_0000')).text, 'null');
});
