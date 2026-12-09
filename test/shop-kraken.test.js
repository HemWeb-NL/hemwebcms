'use strict';
// Paying in crypto through Kraken (payments/kraken.js): the quote with every fee and minimum, the coin on the order
// page, test mode (simulated), and live against a stand-in Kraken with signed calls: the deposit, the market sale, the
// SEPA withdrawal to the withdrawal key, and the order paid only once that withdrawal went out.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startServer, client } = require('./helpers');
const { krakenMock } = require('./fixtures/kraken-mock');

let srv, admin, km, mug;
const SECRET = crypto.randomBytes(64).toString('base64');
const customer = { name: 'Sanne de Vries', email: 'sanne@example.com', phone: '0612345678', street: 'Kerkstraat 1', postal_code: '2611 AB', city: 'Delft', country: 'NL' };
const save = (b) => admin.put('/admin/api/shop/settings', b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tokenOf = (co) => co.json.redirect.split('/').pop();
const status = async (shopper, t) => (await shopper.get(`/shop-api/order/${t}/status`)).json;
async function until(fn, what, tries = 40) {
  for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await sleep(150); }
  throw new Error('waited in vain for ' + what);
}

before(async () => {
  km = await krakenMock({ key: 'live-key', secret: SECRET });
  srv = await startServer({ HEMWEB_KRAKEN_API: km.base, HEMWEB_KRAKEN_CACHE_SCALE: '0', HEMWEB_KRAKEN_POLL_MS: '400' });
  admin = client(srv.base); await admin.login();
  const products = (await admin.get('/admin/api/shop/products')).json.products;
  mug = products.find((p) => p.slug === 'network-h-mug') || products.find((p) => p.stock !== 0);
});
after(async () => { await srv.stop(); km.close(); });

test('test mode: choose a coin, underpaid, simulated payment, paid only after the withdrawal', async () => {
  let r = await save({ provider: { id: 'kraken', enabled: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const view = r.json.settings.providers.find((p) => p.id === 'kraken');
  assert.equal(view.ready_test, true, 'test mode needs no key');
  assert.equal(view.ready_live, false, 'live needs the keys');
  assert.ok(view.method_count > 8, 'a method per coin');
  const shopper = client(srv.base);
  await shopper.get('/cart'); await sleep(300);
  const cfg = JSON.parse(/id="hw-checkout">([^<]+)</.exec((await shopper.get('/cart')).text)[1]);
  assert.ok(cfg.providers.some((p) => p.id === 'kraken'), 'offered at checkout');

  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken' });
  assert.equal(co.status, 200, co.text);
  const t = tokenOf(co);
  let page = (await shopper.get('/order/' + t)).text;
  assert.match(page, /data-crypto=/); assert.match(page, /data-coin="BTC"/); assert.match(page, /data-coin="PEP"/);
  assert.match(page, /\/shop-assets\/crypto\.js/);
  assert.equal((await status(shopper, t)).payment.status, 'choose');
  assert.equal((await shopper.post(`/shop-api/order/${t}/pay`, { action: 'coin', coin: 'XRP' })).status, 400, 'no coins with a tag or memo');
  r = await shopper.post(`/shop-api/order/${t}/pay`, { action: 'coin', coin: 'ETH' });
  assert.equal(r.status, 200, r.text);
  const p = (await status(shopper, t)).payment;
  assert.equal(p.status, 'awaiting'); assert.equal(p.network, 'Ethereum'); assert.match(p.address, /^TEST-ETH-/);
  // the amount: the order + 10% + the exchange fee and the SEPA fee, at the bid
  const eur = (await admin.get('/admin/api/shop/orders')).json.orders[0].total_cents / 100;
  assert.equal(p.fees.surchargePct, 10);
  assert.ok(Math.abs(p.fees.surcharge - Math.round(eur * 10) / 100) < 0.011, 'a 10% surcharge');
  assert.ok(p.total >= eur * 1.1 + 0.09, `€ ${p.total} covers € ${eur} + 10% + fees`);
  assert.equal(p.wallet, null, 'no wallet buttons in test mode (the address is not real)');
  page = (await shopper.get('/order/' + t)).text;
  assert.match(page, /Send exactly/); assert.match(page, new RegExp(p.amount.replace('.', '\\.'))); assert.match(page, /data-simulate/);

  r = await shopper.post(`/shop-api/order/${t}/pay`, { action: 'simulate', amount: (Number(p.amount) / 2).toFixed(8) });
  assert.equal(r.status, 200, r.text);
  let s = await status(shopper, t);
  assert.equal(s.status, 'pending_payment'); assert.equal(s.payment.status, 'underpaid'); assert.ok(Number(s.payment.left) > 0);
  assert.match((await shopper.get('/order/' + t)).text, /still missing/);
  r = await shopper.post(`/shop-api/order/${t}/pay`, { action: 'simulate', amount: s.payment.left });
  s = await until(async () => { const x = await status(shopper, t); return x.status === 'paid' && x; }, 'the order to be paid');
  const o = (await admin.get('/admin/api/shop/orders')).json.orders.find((x) => x.status === 'paid');
  const detail = (await admin.get('/admin/api/shop/orders/' + o.id)).json;
  const ev = detail.events.map((e) => e.message).join('\n');
  assert.match(ev, /selling the crypto/); assert.match(ev, /withdrawal went out: paid/);
  assert.equal(km.st.calls.filter((c) => c.params).length, 0, 'test mode never signs a call to Kraken');
});

test('Kraken or a market closed: not offered, and checkout says why', async () => {
  const shopper = client(srv.base);
  km.st.status = 'maintenance';
  await shopper.get('/cart'); await sleep(300);
  const cfg = JSON.parse(/id="hw-checkout">([^<]+)</.exec((await shopper.get('/cart')).text)[1]);
  assert.ok(!cfg.providers.some((p) => p.id === 'kraken'), 'not offered while Kraken is in maintenance');
  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken' });
  assert.equal(co.status, 400);
  km.st.status = 'online';
  km.st.pairStatus.XETHZEUR = 'cancel_only';
  await save({ methods: { 'kraken:eth': { enabled: true } } });
  await shopper.get('/cart'); await sleep(300);
  const co2 = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken:eth' });
  assert.equal(co2.status, 400, 'no market orders on ETH/EUR now');
  delete km.st.pairStatus.XETHZEUR;
});

test('live: signed calls, a browser wallet on Ethereum, market sale, SEPA to the withdrawal key, then paid', async () => {
  let r = await save({ provider: { id: 'kraken', api_key: 'live-key', api_secret: 'not base64!' } });
  assert.match(r.json.error, /private key/);
  r = await save({ provider: { id: 'kraken', api_key: 'live-key', api_secret: SECRET, withdraw_key: 'Wrong name' }, methods: { 'kraken:usdc-eth': { enabled: true } } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.doesNotMatch(JSON.stringify(r.json), new RegExp(SECRET.slice(0, 20).replace(/[+/]/g, '.')), 'the private key never goes back');
  let t = await admin.post('/admin/api/shop/settings/test', { provider: 'kraken', mode: 'live' });
  assert.equal(t.status, 400); assert.match(t.json.error, /withdrawal key/);
  await save({ provider: { id: 'kraken', withdraw_key: 'My bank' } });
  t = await admin.post('/admin/api/shop/settings/test', { provider: 'kraken', mode: 'live' });
  assert.equal(t.status, 200, JSON.stringify(t.json)); assert.match(t.json.message, /My bank/);
  for (const id of ['mollie', 'stripe', 'paypal', 'skrill', 'bank']) await save({ provider: { id, enabled: false } });
  r = await save({ mode: 'live' });
  assert.equal(r.status, 200, JSON.stringify(r.json));

  const shopper = client(srv.base);
  await shopper.get('/cart'); await sleep(300);
  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 2 }], customer, method: 'kraken:usdc-eth' });
  assert.equal(co.status, 200, co.text);
  const tok = tokenOf(co);
  const p = (await status(shopper, tok)).payment;
  assert.equal(p.status, 'awaiting'); assert.equal(p.test, false); assert.equal(p.network, 'Ethereum (ERC-20)');
  assert.match(p.address, /^0x[0-9a-f]{40}$/);
  assert.ok(km.st.addresses['USDC (ERC20)'].includes(p.address), 'an address of the ERC-20 deposit method, not another network');
  assert.equal(p.wallet.evm.token, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'); assert.equal(p.wallet.evm.chain, 1);
  assert.ok(p.amount.split('.')[1].length <= 6, 'USDC has 6 decimals');
  const units = BigInt(p.amount.split('.')[0]) * 1000000n + BigInt((p.amount.split('.')[1] || '').padEnd(6, '0'));
  assert.equal(p.wallet.link, `ethereum:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48@1/transfer?address=${p.address}&uint256=${units}`);
  const page = (await shopper.get('/order/' + tok)).text;
  assert.match(page, /data-evm=/); assert.match(page, /data-wallet/); assert.match(page, /Open in your wallet app/);
  assert.doesNotMatch(page, /data-simulate/, 'no simulating in live mode');
  assert.equal((await shopper.post(`/shop-api/order/${tok}/pay`, { action: 'simulate' })).status, 400);
  assert.equal((await shopper.post(`/shop-api/order/${tok}/pay`, { action: 'wallet', tx: '0x' + 'ab'.repeat(32) })).status, 200);
  assert.match((await shopper.get('/order/' + tok)).text, /Your wallet sent transaction/);

  // the deposit: first seen, then credited; then sold at market and withdrawn
  const d = km.deposit('USDC', p.address, p.amount, 'Pending');
  assert.equal((await until(async () => { const x = await status(shopper, tok); return x.payment && x.payment.status === 'confirming' && x; }, 'confirming')).status, 'pending_payment');
  km.confirm(d);
  await until(async () => (await status(shopper, tok)).status === 'paid', 'the order to be paid');
  const order = km.st.calls.find((c) => c.method === 'AddOrder').params;
  assert.deepEqual([order.pair, order.type, order.ordertype, order.oflags, order.volume], ['USDCEUR', 'sell', 'market', 'fciq', Number(p.amount).toFixed(8)]);
  const w = km.st.calls.find((c) => c.method === 'Withdraw').params;
  assert.equal(w.key, 'My bank'); assert.equal(w.asset, 'EUR');
  const eur = (await admin.get('/admin/api/shop/orders')).json.orders[0].total_cents / 100;
  assert.ok(Number(w.amount) - 0.09 >= eur * 1.1 - 0.02, `€ ${w.amount} withdrawn: the order and the 10% after the SEPA fee`);
  const iWithdraw = km.st.calls.findIndex((c) => c.method === 'Withdraw'), iInfo = km.st.calls.findIndex((c) => c.method === 'WithdrawInfo' && c.params.amount === w.amount);
  assert.ok(iInfo >= 0 && iInfo < iWithdraw, 'withdrawable checked first');
  assert.ok(km.st.calls.filter((c) => c.method === 'SystemStatus').length > 0, 'Kraken asked whether it is online');
});

test('live: a failed withdrawal keeps the order unpaid and tells the owner', async () => {
  km.st.withdrawResult = 'Failure';
  const shopper = client(srv.base);
  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken' });
  assert.equal(co.status, 200, co.text);
  const tok = tokenOf(co);
  assert.equal((await shopper.post(`/shop-api/order/${tok}/pay`, { action: 'coin', coin: 'BTC' })).status, 200);
  const p = (await status(shopper, tok)).payment;
  assert.ok(Number(p.amount) >= 0.0001, 'at least Kraken’s minimum BTC deposit');
  km.deposit('XBT', p.address, p.amount);
  await until(async () => (await status(shopper, tok)).payment.status === 'attention', 'the failed withdrawal');
  assert.equal((await status(shopper, tok)).status, 'pending_payment', 'nothing is sent while the euros are not on their way');
  assert.match((await shopper.get('/order/' + tok)).text, /Your payment is in/);
  const n = (await admin.get('/admin/api/notifications')).json.items;
  assert.ok(n.some((x) => /Crypto payment/.test(x.title)), JSON.stringify(n.slice(0, 3)));
  km.st.withdrawResult = 'Success';
  await save({ mode: 'test' });
});
