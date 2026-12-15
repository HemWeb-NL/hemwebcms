'use strict';
// Prices in other currencies (Shop settings → "Prices in other currencies", payments/fx-rates.js and
// public/shop/coin-price.js, 15 Dec 2026): the ECB's rates read and crossed through the euro, the display arithmetic per
// currency (yen without decimals), nothing fetched while the feature is off, the rates kept in the database, and the
// picker on the product page, in the header and at checkout only while it is on.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startServer, client, tmpDir } = require('./helpers');
const { krakenMock } = require('./fixtures/kraken-mock');

const ECB_XML = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
  <gesmes:subject>Reference rates</gesmes:subject>
  <Cube>
    <Cube time='2026-12-14'>
      <Cube currency='USD' rate='1.0800'/><Cube currency='JPY' rate='162.00'/><Cube currency='GBP' rate='0.8500'/>
      <Cube currency='CHF' rate='0.9400'/><Cube currency='CAD' rate='1.5000'/><Cube currency='AUD' rate='1.6500'/>
      <Cube currency='NZD' rate='1.8000'/><Cube currency='SEK' rate='11.20'/><Cube currency='KRW' rate='1500.00'/>
      <Cube currency='HUF' rate='400.00'/>
    </Cube>
  </Cube>
</gesmes:Envelope>`;

// ---------------------------------------------------------------- in process
test('the ECB’s rates: parsed from the daily XML; any cross goes through the euro (GBP → JPY)', () => {
  const fx = require('../src/modules/shop/payments/fx-rates');
  const got = fx.parseEcb(ECB_XML);
  assert.equal(got.date, '2026-12-14');
  assert.equal(got.rates.USD, 1.08); assert.equal(got.rates.JPY, 162); assert.equal(Object.keys(got.rates).length, 10);
  assert.equal(fx.parseEcb('<html>maintenance</html>'), null, 'no rates: nothing');
  // £ 10 in yen: 10 / 0.85 × 162
  assert.ok(Math.abs(fx.cross(10, 'GBP', 'JPY', got.rates) - 1905.882) < 0.01);
  assert.ok(Math.abs(fx.rate('GBP', 'JPY', got.rates) - 190.588) < 0.01);
  assert.equal(fx.cross(10, 'EUR', 'USD', got.rates), 10.8);
  assert.ok(Math.abs(fx.cross(10.8, 'USD', 'EUR', got.rates) - 10) < 1e-9);
  assert.equal(fx.cross(10, 'GBP', 'XXX', got.rates), null, 'a currency without a rate');
  // the setting: off by default, the majors when switched on, unknown codes refused
  assert.deepEqual(fx.config({}), { enabled: false, fiat: fx.MAJORS, crypto: false });
  assert.deepEqual(fx.normalize({ enabled: true, fiat: [] }), { enabled: true, fiat: fx.MAJORS, crypto: false });
  assert.deepEqual(fx.normalize({ fiat: 'usd, sek' }, { enabled: true }).fiat, ['USD', 'SEK']);
  assert.throws(() => fx.normalize({ fiat: ['USD', 'XYZ'] }), /Unknown currency: XYZ/);
  assert.equal(fx.MAJORS.length, 8); assert.equal(fx.WIDER.length, 16);
});

test('display arithmetic: through the euro, each currency with its own decimals (yen none), coins readable', () => {
  const m = require('../public/shop/coin-price.js');
  const rates = { fiat: { USD: 1.08, JPY: 162, GBP: 0.85, KRW: 1500 }, coins: { BTC: 80000, PEP: 0.00012 } };
  // € 22,95
  assert.ok(Math.abs(m.convert(2295, 'EUR', 'USD', rates) - 24.786) < 1e-9);
  assert.equal(m.format(m.convert(2295, 'EUR', 'USD', rates), 'USD', 'en-US', true), '$24.79');
  assert.equal(m.format(m.convert(2295, 'EUR', 'JPY', rates), 'JPY', 'en-US', true), '¥3,718', 'yen: no decimals');
  assert.equal(m.format(m.convert(2295, 'EUR', 'KRW', rates), 'KRW', 'en-US', true), '₩34,425');
  assert.equal(m.format(m.convert(2295, 'EUR', 'GBP', rates), 'GBP', 'en-GB', true), '£19.51');
  assert.equal(m.format(m.convert(2295, 'EUR', 'BTC', rates), 'BTC', 'en-US', false), '0.0002869 BTC');
  assert.equal(m.format(m.convert(2295, 'EUR', 'PEP', rates), 'PEP', 'en-US', false), '191,250 PEP');
  // a shop in pounds: £ 10,00 in yen is a cross through the euro
  assert.equal(m.format(m.convert(1000, 'GBP', 'JPY', rates), 'JPY', 'en-US', true), '¥1,906');
  assert.equal(m.convert(1000, 'GBP', 'GBP', rates), 10);
  assert.equal(m.convert(1000, 'EUR', 'CHF', rates), null, 'no rate: nothing shown');
  assert.equal(m.isFiat('JPY', rates), true); assert.equal(m.isFiat('BTC', rates), false);
});

test('nothing is fetched while the feature is off; switched on: once, then kept (also in the database)', async () => {
  process.env.DATA_DIR = tmpDir('fx');
  const db = require('../src/core/db');
  db.get().exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)');
  const fx = require('../src/modules/shop/payments/fx-rates');
  fx._reset();
  const real = global.fetch, calls = [];
  global.fetch = async (url) => { calls.push(String(url)); return new Response(ECB_XML, { status: 200, headers: { 'Content-Type': 'text/xml' } }); };
  const envWas = process.env.HEMWEB_ECB_URL;
  process.env.HEMWEB_ECB_URL = 'https://ecb.test/eurofxref-daily.xml';
  try {
    // off (nothing set, then switched off explicitly): no fetch, no rates
    assert.equal(fx.needsFiat(), false); assert.equal(fx.needsCrypto(), false); assert.equal(fx.displayOn(), false);
    assert.equal(await fx.fiatRates(), null);
    db.setSetting('shop', { display_currency: { enabled: false, fiat: ['USD', 'GBP'], crypto: true } });
    assert.equal(await fx.fiatRates(), null);
    assert.equal(fx.slot(), '', 'no picker');
    assert.equal(calls.length, 0, 'not one request while off');
    // on: fetched on the first need, kept for the next
    db.setSetting('shop', { display_currency: { enabled: true, fiat: ['USD', 'GBP', 'JPY'], crypto: false } });
    assert.equal(calls.length, 0, 'switching on fetches nothing by itself');
    const r = await fx.fiatRates();
    assert.equal(calls.length, 1); assert.equal(calls[0], 'https://ecb.test/eurofxref-daily.xml');
    assert.equal(r.rates.GBP, 0.85); assert.equal(r.date, '2026-12-14');
    await fx.fiatRates();
    assert.equal(calls.length, 1, 'kept: not fetched again within 6 hours');
    assert.equal(db.getSetting('shop_fx_rates').rates.JPY, 162, 'kept in the database');
    assert.match(fx.slot(), /data-currency-picker/);
    // after a restart (memory empty): the stored rates, without a request
    fx._reset();
    assert.equal((await fx.fiatRates()).rates.USD, 1.08);
    assert.equal(calls.length, 1);
    // a failed refresh keeps the last good rates
    global.fetch = async (url) => { calls.push(String(url)); return new Response('down', { status: 503 }); };
    const old = db.getSetting('shop_fx_rates');
    db.setSetting('shop_fx_rates', { ...old, at: Date.now() - 7 * 3600e3 });
    fx._reset();
    const kept = await fx.fiatRates();
    assert.equal(calls.length, 2, 'stale: tried once');
    assert.equal(kept.rates.GBP, 0.85, 'the last good rates stay');
    await fx.fiatRates();
    assert.equal(calls.length, 2, 'not tried again within the hour');
    // off again: nothing, not even with old rates in the database
    db.setSetting('shop', { display_currency: { enabled: false } });
    fx._reset();
    assert.equal(await fx.fiatRates(), null);
    assert.equal(calls.length, 2);
  } finally {
    global.fetch = real;
    if (envWas === undefined) delete process.env.HEMWEB_ECB_URL; else process.env.HEMWEB_ECB_URL = envWas;
    db.close();
  }
});

// ---------------------------------------------------------------- a running shop
let srv, admin, km, ecb, mug, dataDir;
const save = (b) => admin.put('/admin/api/shop/settings', b);
async function boot() {
  srv = await startServer({ HEMWEB_KRAKEN_API: km.base, HEMWEB_KRAKEN_CACHE_SCALE: '0', HEMWEB_ECB_URL: `http://127.0.0.1:${ecb.address().port}/eurofxref-daily.xml` }, { dataDir });
  admin = client(srv.base); await admin.login();
}
before(async () => {
  km = await krakenMock({ key: 'live-key' });
  ecb = http.createServer((req, res) => { ecb.hits++; if (ecb.down) { res.writeHead(503); return res.end(); } res.writeHead(200, { 'Content-Type': 'text/xml' }); res.end(ECB_XML); });
  ecb.hits = 0;
  await new Promise((r) => ecb.listen(0, '127.0.0.1', r));
  dataDir = tmpDir('fx-srv');
  await boot();
  const products = (await admin.get('/admin/api/shop/products')).json.products;
  mug = products.find((p) => p.slug === 'network-h-mug') || products.find((p) => p.stock !== 0);
});
after(async () => { await srv.stop(); km.close(); ecb.close(); });

const tickers = () => km.st.calls.filter((c) => c.method === 'Ticker').length;

test('off by default: no picker, no rates, not one request to the markets', async () => {
  const pub = client(srv.base);
  const set = (await admin.get('/admin/api/shop/settings')).json.settings;
  assert.deepEqual(set.display_currency, { enabled: false, fiat: ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD'], crypto: false });
  assert.deepEqual(set.display_lists.wider.slice(0, 3), ['SEK', 'NOK', 'DKK']);
  assert.equal(set.display_rates.fiat_at, null);
  const t0 = tickers();
  for (const p of ['/', '/product/' + mug.slug, '/cart']) {
    const page = (await pub.get(p)).text;
    assert.doesNotMatch(page, /data-currency-picker/, p);
    assert.doesNotMatch(page, /data-display=/, p);
    assert.doesNotMatch(page, /coin-price\.js/, p);
  }
  const r = await pub.get('/shop-api/coin-rates');
  assert.equal(r.status, 404, r.text);
  assert.equal(ecb.hits, 0, 'the ECB was not asked');
  assert.equal(tickers(), t0, 'the exchange was not asked for prices');
  assert.equal((await admin.post('/admin/api/shop/currency-rates/refresh', {})).status, 400, 'refreshing needs the feature on');
  assert.equal(ecb.hits, 0);
});

test('switched on: the picker on the product page, in the header and at checkout; rates fetched lazily, once', async () => {
  assert.equal((await save({ display_currency: { enabled: true, fiat: ['USD', 'XYZ'] } })).status, 400, 'an unknown currency');
  let r = await save({ display_currency: { enabled: true } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.settings.display_currency.fiat, ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD'], 'the majors');
  assert.equal(ecb.hits, 0, 'switching on fetches nothing');
  const pub = client(srv.base);
  const product = (await pub.get('/product/' + mug.slug)).text;
  assert.match(product, /class="cur-pick in-head" data-currency-picker hidden/, 'in the theme’s header');
  assert.match(product, /class="cur-pick in-buy" data-currency-picker/, 'beside the price');
  const disp = JSON.parse(/data-display="([^"]+)"/.exec(product)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'"));
  assert.equal(disp.base, 'EUR'); assert.deepEqual(disp.fiat, ['EUR', 'USD', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD']);
  assert.equal(disp.crypto, false, 'crypto: off, and no crypto checkout');
  assert.doesNotMatch(product, /Kraken/);
  assert.equal(ecb.hits, 0, 'rendering a page fetches nothing');
  const cart = (await pub.get('/cart')).text;
  assert.match(cart, /cur-pick in-checkout/);
  const cfg = JSON.parse(/id="hw-checkout">([^<]+)</.exec(cart)[1]);
  assert.equal(cfg.pay_base, 'You pay {}');
  // the first need: the script asks for the rates
  r = await pub.get('/shop-api/coin-rates');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.base, 'EUR'); assert.equal(r.json.fiat.GBP, 0.85); assert.equal(r.json.fiat_date, '2026-12-14');
  assert.deepEqual(r.json.coins, [], 'no crypto asked for');
  assert.equal(ecb.hits, 1);
  await pub.get('/shop-api/coin-rates');
  assert.equal(ecb.hits, 1, 'kept');
  const st = (await admin.get('/admin/api/shop/settings')).json.settings.display_rates;
  assert.equal(st.fiat_date, '2026-12-14'); assert.ok(st.fiat_at); assert.equal(st.fiat_count, 10);
  // "Refresh rates now"
  r = await admin.post('/admin/api/shop/currency-rates/refresh', {});
  assert.equal(r.status, 200, r.text);
  assert.equal(ecb.hits, 2);
});

test('crypto too: the coins of the crypto checkout; orders stay in euros; the shop’s coin (PEP) still works', async () => {
  let r = await save({ provider: { id: 'kraken', enabled: true } });
  assert.equal(r.status, 200, r.text);
  r = await save({ display_currency: { crypto: true, fiat: ['USD', 'GBP', 'JPY', 'SEK'] } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.settings.display_currency, { enabled: true, fiat: ['USD', 'GBP', 'JPY', 'SEK'], crypto: true });
  const pub = client(srv.base);
  const cart = (await pub.get('/cart')).text;
  const cfg = JSON.parse(/id="hw-checkout">([^<]+)</.exec(cart)[1]);
  assert.equal(cfg.pay_base, 'You pay {} (in crypto at checkout)', 'the crypto checkout is the only way to pay');
  r = await pub.get('/shop-api/coin-rates');
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.coins.some((c) => c.symbol === 'BTC' && c.eur > 0), r.text.slice(0, 300));
  assert.equal(r.json.fiat.SEK, 11.2);
  // an order is in euros, whatever the visitor looks at
  const customer = { name: 'Sanne de Vries', email: 'sanne@example.com', phone: '0612345678', street: 'Kerkstraat 1', postal_code: '2611 AB', city: 'Delft', country: 'NL' };
  await pub.get('/cart');
  const co = await pub.post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], customer, method: 'kraken' });
  assert.equal(co.status, 200, co.text);
  const orders = (await admin.get('/admin/api/shop/orders')).json.orders;
  assert.equal(orders[0].currency, 'EUR');
  // the shop's own coin beside the prices (pepecoin.be) keeps working next to the picker
  r = await save({ provider: { id: 'kraken', price_coin: 'PEP' } });
  assert.equal(r.status, 200, r.text);
  const page = (await pub.get('/product/' + mug.slug)).text;
  assert.match(page, /data-coin="PEP" data-display=/);
  assert.match(page, /data-currency-picker/);
  assert.equal((await pub.get('/shop-api/coin-price')).json.symbol, 'PEP');
  // the feature off, the coin on: as before (the coin's switch, no picker)
  await save({ display_currency: { enabled: false } });
  const before = (await pub.get('/product/' + mug.slug)).text;
  assert.doesNotMatch(before, /data-currency-picker/);
  assert.match(before, /data-coin="PEP" data-icon=/);
  assert.equal((await pub.get('/shop-api/coin-rates')).status, 200, 'the coin still has its rates');
  await save({ provider: { id: 'kraken', price_coin: '' } });
  assert.equal((await pub.get('/shop-api/coin-rates')).status, 404, 'nothing on: no rates');
});

test('the rates survive a restart (kept in the database), without asking the ECB again', async () => {
  await save({ display_currency: { enabled: true, crypto: false } });
  await srv.stop();
  ecb.down = true;
  const hits = ecb.hits;
  await boot();
  const r = await client(srv.base).get('/shop-api/coin-rates');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.fiat.JPY, 162);
  assert.equal(ecb.hits, hits, 'fresh enough: not asked');
  ecb.down = false;
});
