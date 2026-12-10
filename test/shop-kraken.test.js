'use strict';
// Paying in crypto through Kraken (payments/kraken.js): the quote with every fee and minimum, the coin on the order
// page, test mode (simulated), and live against a stand-in Kraken with signed calls: the deposit, the market sale, the
// SEPA withdrawal to the withdrawal key; the order is paid as soon as the crypto is in, the sale and payout follow.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startServer, client } = require('./helpers');
const { krakenMock } = require('./fixtures/kraken-mock');

let srv, admin, km, mug, cg;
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
  // a stand-in for CoinGecko's list of coins and a logo
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64)]);
  cg = { hits: 0 };
  cg.server = require('http').createServer((req, res) => {
    const base = `http://localhost:${cg.server.address().port}`;
    if (req.url.startsWith('/api/v3/coins/markets')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(/page=1/.test(req.url) ? [{ symbol: 'hype', image: base + '/coins/images/1/large/hype.png' }, { symbol: 'evil', image: 'https://evil.example/x.png' }] : [])); }
    if (req.url === '/coins/images/1/large/hype.png') { cg.hits++; res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(png); }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => cg.server.listen(0, r));
  srv = await startServer({ HEMWEB_COINGECKO_API: `http://localhost:${cg.server.address().port}`, HEMWEB_KRAKEN_API: km.base, HEMWEB_KRAKEN_CACHE_SCALE: '0', HEMWEB_KRAKEN_POLL_MS: '400' });
  admin = client(srv.base); await admin.login();
  const products = (await admin.get('/admin/api/shop/products')).json.products;
  mug = products.find((p) => p.slug === 'network-h-mug') || products.find((p) => p.stock !== 0);
});
after(async () => { await srv.stop(); km.close(); cg.server.close(); });

test('test mode: choose a coin, underpaid, simulated payment, paid once the crypto is in; then sold and paid out', async () => {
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
  // the amount: the order + 2.5% + the exchange fee and the SEPA fee, at the bid
  const eur = (await admin.get('/admin/api/shop/orders')).json.orders[0].total_cents / 100;
  assert.equal(p.fees.surchargePct, 2.5);
  assert.ok(Math.abs(p.fees.surcharge - Math.round(eur * 2.5) / 100) < 0.011, 'a 2.5% surcharge');
  assert.ok(p.total >= eur * 1.025 + 0.09, `€ ${p.total} covers € ${eur} + 2.5% + fees`);
  assert.equal(p.wallet, null, 'no browser wallet in test mode (the address is not real)');
  page = (await shopper.get('/order/' + t)).text;
  assert.match(page, /class="cx-qr"/, 'the QR code as a preview in test mode'); assert.match(page, /a preview, the address is not a real one/);
  assert.match(page, /Send exactly/); assert.match(page, new RegExp(p.amount.replace('.', '\\.'))); assert.match(page, /data-simulate/);
  // the order's amounts in the coin being paid at this payment's own price, and its total without the euro price when
  // that coin is chosen (10 Dec 2026)
  assert.match(page, /<span data-cents="\d+" data-coin-inline data-fixed="[A-Z]+:[\d.]+">/, 'the order lines carry their amount in the coin');
  assert.match(page, /data-hide-in="[A-Z]+"> = <\/span>/, 'the euro total hides while the coin is chosen');

  r = await shopper.post(`/shop-api/order/${t}/pay`, { action: 'simulate', amount: (Number(p.amount) / 2).toFixed(8) });
  assert.equal(r.status, 200, r.text);
  let s = await status(shopper, t);
  assert.equal(s.status, 'pending_payment'); assert.equal(s.payment.status, 'underpaid'); assert.ok(Number(s.payment.left) > 0);
  assert.match((await shopper.get('/order/' + t)).text, /still missing/);
  r = await shopper.post(`/shop-api/order/${t}/pay`, { action: 'simulate', amount: s.payment.left });
  s = await until(async () => { const x = await status(shopper, t); return x.status === 'paid' && x; }, 'the order to be paid');
  const o = (await admin.get('/admin/api/shop/orders')).json.orders.find((x) => x.status === 'paid');
  const detail = (await admin.get('/admin/api/shop/orders/' + o.id)).json;
  // then sold and paid out by themselves
  const ev = await until(async () => { const e = (await admin.get('/admin/api/shop/orders/' + o.id)).json.events.map((x) => x.message).join('\n'); return /Kraken: paid/.test(e) && e; }, 'the payout');
  assert.ok(detail.events.length); assert.match(ev, /selling the crypto/); assert.match(ev, /withdrawal is on its way/);
  assert.equal(km.st.calls.filter((c) => c.params).length, 0, 'test mode never signs a call to Kraken');
});

test('Kraken or a market closed: not offered, and checkout says why', async () => {
  const shopper = client(srv.base);
  // the status is checked in the background: waited for (a slow server takes longer than a fixed pause), and the
  // stand-in exchange is put back afterwards whatever happens, so the next tests start from an open market
  const cfgNow = async () => JSON.parse(/id="hw-checkout">([^<]+)</.exec((await shopper.get('/cart')).text)[1]);
  km.st.status = 'maintenance';
  try {
    const cfg = await until(async () => { const c = await cfgNow(); return c.providers.some((p) => p.id === 'kraken') ? null : c; }, 'crypto no longer offered');
    assert.ok(!cfg.providers.some((p) => p.id === 'kraken'), 'not offered while Kraken is in maintenance');
    const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken' });
    assert.equal(co.status, 400);
  } finally { km.st.status = 'online'; }
  await until(async () => (await cfgNow()).providers.some((p) => p.id === 'kraken'), 'crypto offered again');
  km.st.pairStatus.XETHZEUR = 'cancel_only';
  try {
    await save({ methods: { 'kraken:eth': { enabled: true } } });
    await shopper.get('/cart'); await sleep(600);
    const co2 = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken:eth' });
    assert.equal(co2.status, 400, 'no market orders on ETH/EUR now');
  } finally { delete km.st.pairStatus.XETHZEUR; }
  await shopper.get('/cart'); await sleep(300);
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
  await until(async () => km.st.calls.some((c) => c.method === 'Withdraw'), 'the sale and the withdrawal');
  const order = km.st.calls.find((c) => c.method === 'AddOrder').params;
  assert.deepEqual([order.pair, order.type, order.ordertype, order.oflags, order.volume], ['USDCEUR', 'sell', 'market', 'fciq', Number(p.amount).toFixed(8)]);
  const w = km.st.calls.find((c) => c.method === 'Withdraw').params;
  assert.equal(w.key, 'My bank'); assert.equal(w.asset, 'EUR');
  const eur = (await admin.get('/admin/api/shop/orders')).json.orders[0].total_cents / 100;
  assert.ok(Number(w.amount) - 0.09 >= eur * 1.025 - 0.02, `€ ${w.amount} withdrawn: the order and the 2.5% after the SEPA fee`);
  const iWithdraw = km.st.calls.findIndex((c) => c.method === 'Withdraw'), iInfo = km.st.calls.findIndex((c) => c.method === 'WithdrawInfo' && c.params.amount === w.amount);
  assert.ok(iInfo >= 0 && iInfo < iWithdraw, 'withdrawable checked first');
  assert.ok(km.st.calls.filter((c) => c.method === 'SystemStatus').length > 0, 'Kraken asked whether it is online');
});

test('live: the order is paid once the crypto is in; a failed withdrawal tells the owner', async () => {
  km.st.withdrawResult = 'Failure';
  const shopper = client(srv.base);
  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken' });
  assert.equal(co.status, 200, co.text);
  const tok = tokenOf(co);
  assert.equal((await shopper.post(`/shop-api/order/${tok}/pay`, { action: 'coin', coin: 'BTC' })).status, 200);
  const p = (await status(shopper, tok)).payment;
  assert.ok(Number(p.amount) >= 0.0001, 'at least Kraken’s minimum BTC deposit');
  km.deposit('XBT', p.address, p.amount);
  await until(async () => (await status(shopper, tok)).status === 'paid', 'paid: the crypto is in at Kraken');
  const n = await until(async () => { const x = (await admin.get('/admin/api/notifications')).json.items; return x.some((y) => /Crypto payment/.test(y.title)) && x; }, 'the owner told about the failed withdrawal');
  assert.ok(n.some((x) => /Crypto payment/.test(x.title)), JSON.stringify(n.slice(0, 3)));
  km.st.withdrawResult = 'Success';
  await save({ mode: 'test' });
});

test('the coins and where the money goes are the shop owner’s; customers never see the exchange’s name', async () => {
  const shopper = client(srv.base);
  let r = await save({ provider: { id: 'kraken', coins: [{ id: 'X', name: '', symbol: 'X', asset: 'X', pair: 'X', network: '' }] } });
  assert.equal(r.status, 400); assert.match(r.json.error, /code is 2 to 12/);
  r = await save({ provider: { id: 'kraken', coins: [{ id: 'LINK', name: 'Chainlink', symbol: 'LINK', asset: 'LINK', pair: 'LINKEUR', network: 'Ethereum (ERC-20)', dp: 5, wallet: 'evm', token: 'nope' }] } });
  assert.match(r.json.error, /deposit method/);
  const coins = [
    { id: 'PEP', name: 'Pepecoin', symbol: 'PEP', asset: 'PEP', pair: 'PEPEUR', network: 'Pepecoin', method: 'Pepecoin', dp: 5, wallet: 'uri', uri: 'pepecoin', icon: 'pep' },
    { id: 'LINK', name: 'Chainlink', symbol: 'LINK', asset: 'LINK', pair: 'LINKEUR', network: 'Ethereum (ERC-20)', method: 'Chainlink (ERC20)', dp: 5, wallet: 'evm', chain: 1, token: '0x514910771AF9Ca656af840dff83E8264EcF986CA', decimals: 18, icon: 'link' },
  ];
  r = await save({ provider: { id: 'kraken', coins, payout: 'coin' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const k = r.json.settings.providers.find((p) => p.id === 'kraken');
  assert.deepEqual(k.extra.coins.map((c) => c.id), ['PEP', 'LINK']); assert.equal(k.extra.payout, 'coin'); assert.equal(k.extra.custom, true);
  assert.ok(r.json.settings.payment_methods.some((m) => m.key === 'kraken:link'), 'each coin is a payment method');
  // asking the exchange from the settings screen
  let l = await admin.post('/admin/api/shop/payments/kraken/lookup', { asset: 'PEP' });
  assert.equal(l.status, 200, l.text);
  assert.ok(l.json.pairs.some((x) => x.pair === 'PEPEUR')); assert.ok(l.json.methods.some((x) => x.method === 'Pepecoin'));
  l = await admin.post('/admin/api/shop/payments/kraken/lookup', { withdraw: 'EUR' });
  assert.equal(l.json.keys[0].key, 'Test bank account');
  // the coin without a market at the exchange is not offered; the rest is
  await shopper.get('/cart'); await sleep(300);
  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken' });
  assert.equal(co.status, 200, co.text);
  const t = tokenOf(co);
  let page = (await shopper.get('/order/' + t)).text;
  const box = page.slice(page.indexOf('class="crypto-box"'), page.indexOf('</script>', page.indexOf('class="crypto-box"')));
  assert.match(box, /data-coin="PEP"/); assert.doesNotMatch(box, /data-coin="LINK"/, 'no LINK/EUR market');
  assert.match(box, /\/coin-icons\/pep"/, 'coin logos');
  assert.match(box, /cx-steps/); assert.match(box, /data-timer/, 'the time left to pay');
  assert.doesNotMatch(box, /kraken/i, 'the exchange is not named');
  assert.doesNotMatch(page, /Kraken/, 'nowhere on the page');
  assert.equal((await shopper.post(`/shop-api/order/${t}/pay`, { action: 'coin', coin: 'PEP' })).status, 200);
  const p = (await status(shopper, t)).payment;
  assert.equal(p.fees.exchange, 0, 'kept as coins: nothing sold'); assert.equal(p.fees.withdrawal, 0);
  assert.equal(p.step, 1); assert.ok(Date.parse(p.deadline) > Date.now() + 25 * 60e3, 'thirty minutes to pay');
  await shopper.post(`/shop-api/order/${t}/pay`, { action: 'simulate' });
  await until(async () => (await status(shopper, t)).status === 'paid', 'paid once the coins are in');
  const o = (await admin.get('/admin/api/shop/orders')).json.orders[0];
  const ev = (await admin.get('/admin/api/shop/orders/' + o.id)).json.events.map((e) => e.message).join('\n');
  assert.match(ev, /paid/); assert.doesNotMatch(ev, /selling/);
  // back to the built-in coins and the bank
  r = await save({ provider: { id: 'kraken', coins: 'default', payout: 'bank' } });
  assert.equal(r.json.settings.providers.find((x) => x.id === 'kraken').extra.custom, false);
});

test('any coin: picked from the exchange’s list (searchable), converted through a second market, every conversion cost in the price', async () => {
  // the exchange's list: coins with a euro market, and ADA that goes through USDT
  let l = await admin.post('/admin/api/shop/payments/kraken/lookup', { catalog: true, mode: 'live' });
  assert.equal(l.status, 200, l.text);
  const atom = l.json.catalog.find((x) => x.asset === 'ADA');
  assert.deepEqual([atom.pair, atom.via], ['ADAUSDT', 'USDTEUR']);
  assert.ok(l.json.catalog.some((x) => x.symbol === 'BTC' && x.pair === 'XXBTZEUR' && !x.via));
  assert.ok(!l.json.catalog.some((x) => /^Z?(EUR|USD)$/.test(x.asset)), 'no fiat money');
  l = await admin.post('/admin/api/shop/payments/kraken/lookup', { asset: 'ADA', mode: 'live' });
  const coin = l.json.coins[0];
  assert.deepEqual([coin.pair, coin.via, coin.network, coin.symbol], ['ADAUSDT', 'USDTEUR', 'Cardano', 'ADA']);
  let r = await save({ provider: { id: 'kraken', coins: [coin, { ...l.json.coins[0], id: 'USDCX', name: 'USDC', symbol: 'USDC', asset: 'USDC', pair: 'USDCEUR', via: '', network: 'Ethereum (ERC-20)', method: 'USDC (ERC20)', icon: 'usdc', wallet: '' }], payout: 'bank' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await save({ methods: { 'kraken:ada': { enabled: true }, 'kraken:usdcx': { enabled: true } }, mode: 'live' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  // a thin order book for USDC: the price impact is counted
  km.st.depth.USDCEUR = [['0.86', '5', 0], ['0.85', '1000000000', 0]];
  const shopper = client(srv.base);
  await shopper.get('/cart'); await sleep(300);
  let co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken:usdcx' });
  assert.equal(co.status, 200, co.text);
  let p = (await status(shopper, tokenOf(co))).payment;
  assert.ok(p.fees.conversion > 0, 'selling into a thin book costs more: ' + JSON.stringify(p.fees));
  assert.ok((5 * 0.86 + (Number(p.amount) - 5) * 0.85) * 0.996 >= p.eur * 1.025, 'enough at the prices the book really gives');
  assert.match((await shopper.get('/order/' + tokenOf(co))).text, /Price difference while selling/);
  delete km.st.depth.USDCEUR;
  // ADA: sold for USDT, the USDT for euros, then to the bank
  co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken:ada' });
  assert.equal(co.status, 200, co.text);
  const tok = tokenOf(co);
  p = (await status(shopper, tok)).payment;
  assert.equal(p.fees.via, 'USDT'); assert.ok(p.fees.exchangePct > 0.79, 'two trading fees: ' + p.fees.exchangePct);
  assert.match((await shopper.get('/order/' + tok)).text, /Exchange fee via USDT/);
  const before = km.st.calls.length;
  km.deposit('ADA', p.address, p.amount);
  await until(async () => (await status(shopper, tok)).status === 'paid', 'paid once the ADA is in');
  await until(async () => km.st.calls.slice(before).some((c) => c.method === 'Withdraw'), 'both sales and the transfer');
  const orders = km.st.calls.slice(before).filter((c) => c.method === 'AddOrder').map((c) => c.params.pair);
  assert.deepEqual(orders, ['ADAUSDT', 'USDTEUR']);
  const w = km.st.calls.slice(before).find((c) => c.method === 'Withdraw').params;
  assert.ok(Number(w.amount) - 0.09 >= p.eur * 1.025 - 0.02, `€ ${w.amount} covers the order and the surcharge after both sales`);
  await save({ provider: { id: 'kraken', coins: 'default' }, mode: 'test' });
});

test('every coin automatically: open market, small spread, enough trade; thin books are refused per payment', async () => {
  let r = await save({ provider: { id: 'kraken', coins: 'default', payout: 'bank', auto: { on: true, max_spread: '1', min_volume: '1000', max_impact: '2' } }, mode: 'test' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.settings.providers.find((x) => x.id === 'kraken').extra.auto, { on: true, max_spread: 1, min_volume: 1000, max_impact: 2 });
  const shopper = client(srv.base);
  await shopper.get('/cart'); await sleep(400); await shopper.get('/cart'); await sleep(400);
  const co = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken' });
  assert.equal(co.status, 200, co.text);
  const t = tokenOf(co);
  const coins = (await status(shopper, t)).payment.coins || [];
  const page = (await shopper.get('/order/' + t)).text;
  assert.match(page, /data-coin="AUTO_ADA"/, 'ADA, not in the list, accepted automatically (through USDT)');
  assert.match(page, /data-coin-search/, 'many coins: a search field');
  assert.match(page, /https:\/\/hemweb\.nl\/coin-icons\/btc"/, 'logos from hemweb.nl');
  // a thin book: more than 2% price difference → refused for this payment
  km.st.depth.ADAUSDT = [['4', '0.1', 0], ['3', '1000000', 0]];
  r = await shopper.post(`/shop-api/order/${t}/pay`, { action: 'coin', coin: 'AUTO_ADA' });
  assert.equal(r.status, 400, 'too much price difference');
  delete km.st.depth.ADAUSDT;
  r = await shopper.post(`/shop-api/order/${t}/pay`, { action: 'coin', coin: 'AUTO_ADA' });
  assert.equal(r.status, 200, r.text);
  const p = (await status(shopper, t)).payment;
  assert.equal(p.symbol, 'ADA'); assert.ok(p.network, 'the network comes from the exchange');
  // a wide spread: the coin is not offered
  km.st.spread.ADAUSDT = 0.05;
  await save({ provider: { id: 'kraken', auto: { on: true, max_spread: '1', min_volume: '1000', max_impact: '2' } } });
  await shopper.get('/cart'); await sleep(400);
  const co2 = await shopper.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken' });
  assert.doesNotMatch((await shopper.get('/order/' + tokenOf(co2))).text, /data-coin="AUTO_ADA"/, 'a 5% spread is too wide');
  delete km.st.spread.ADAUSDT;
  await save({ provider: { id: 'kraken', auto: { on: false } } });
});

test('every coin has its logo: the bundled one, else its own (fetched once and kept), else a badge', async () => {
  const get = (p) => fetch(srv.base + p);
  let r = await get('/coin-icons/btc');
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /svg/);
  r = await get('/coin-icons/hype');
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /image\/png/);
  assert.equal((await get('/coin-icons/hype')).status, 200);
  assert.equal(cg.hits, 1, 'fetched once, then kept');
  r = await get('/coin-icons/evil');
  assert.match(await r.text(), /EVIL/, 'not from another host: a badge');
  r = await get('/coin-icons/zzzz');
  assert.match(r.headers.get('content-type'), /svg/); assert.match(await r.text(), /ZZZZ/);
  assert.equal((await get('/coin-icons/..%2Fetc')).status, 404);
});

test('prices also in a coin: the rate from the exchange, the script on every page, prices marked for it', async () => {
  const pub = client(srv.base);
  let r = await pub.get('/shop-api/coin-price');
  assert.equal(r.json.symbol, null);
  assert.equal((await save({ provider: { id: 'kraken', price_coin: 'pep!' } })).status, 400);
  assert.equal((await save({ provider: { id: 'kraken', price_coin: 'pep' } })).status, 200);
  r = await pub.get('/shop-api/coin-price');
  assert.equal(r.status, 200, r.text); assert.equal(r.json.symbol, 'PEP'); assert.equal(r.json.name, 'Pepecoin');
  // every coin of the checkout with its euro price, and the dollar, for a site's currency menu and converter
  const all = await pub.get('/shop-api/coin-rates');
  assert.equal(all.status, 200, all.text);
  const pep = all.json.coins.find((c) => c.symbol === 'PEP');
  assert.ok(pep && Math.abs(pep.eur / 0.00012 - 1) < 0.002, all.text.slice(0, 300));
  assert.ok(all.json.coins.every((c) => c.eur > 0 && c.icon && c.name));
  assert.equal(new Set(all.json.coins.map((c) => c.symbol)).size, all.json.coins.length, 'one per symbol');
  assert.ok(Math.abs(r.json.eur / 0.00012 - 1) < 0.002, r.text);
  const page = (await pub.get('/product/' + mug.slug)).text;
  assert.match(page, /<script src="\/shop-assets\/coin-price\.js\?v=[0-9a-f]{12}" defer data-css="\/shop-assets\/coin-price\.css\?v=[0-9a-f]{12}" data-coin="PEP"/);
  assert.match(page, new RegExp(`data-cents="${mug.price_cents}"`));
  assert.equal((await pub.get('/shop-assets/coin-price.js')).status, 200);
  assert.equal((await pub.get('/shop-assets/coin-price.css')).status, 200);
  // what paying in crypto costs, for the checkout's summary before ordering: the amount in the coin, with the surcharge
  const q = await pub.get('/shop-api/crypto-quote?coin=LTC&cents=1500');
  assert.equal(q.status, 200, q.text);
  assert.equal(q.json.symbol, 'LTC'); assert.equal(q.json.eur, 15);
  assert.ok(q.json.total > 15 && q.json.extra > 0 && Math.abs(q.json.total - 15 - q.json.extra) < 0.011, q.text);
  assert.ok(Number(q.json.amount) > 0 && q.json.surcharge_pct >= 0, q.text);
  assert.equal((await pub.get('/shop-api/crypto-quote?coin=LTC&cents=0')).status, 400);
  assert.equal((await pub.get('/shop-api/crypto-quote?coin=../x&cents=100')).status, 400);
  await save({ provider: { id: 'kraken', price_coin: '' } });
  assert.doesNotMatch((await pub.get('/product/' + mug.slug)).text, /coin-price\.js/);
  // the checkout shows a logo for every coin, and not the exchange's name
  const cart = (await pub.get('/cart')).text;
  assert.match(cart, /data-coin-icons/);
  assert.match(cart, /\/coin-icons\/btc/);
  // the coin can be picked at checkout, with a search; the order page then opens on it
  assert.match(cart, /data-coin-pick/); assert.match(cart, /name="coin" value="BTC"/);
  const co = await pub.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken', coin: 'LTC' });
  assert.equal(co.status, 200, co.text);
  const st = await status(pub, tokenOf(co));
  assert.equal(st.payment.coin, 'LTC', JSON.stringify(st.payment).slice(0, 200)); assert.equal(st.payment.status, 'awaiting');
  assert.doesNotMatch(cart, /Kraken/);
});
