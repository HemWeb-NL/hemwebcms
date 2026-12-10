'use strict';
// Prices also in a coin (for example PEP): set under Payments → Kraken (crypto) → "Also show prices in". Every price
// on the site gets its worth in that coin beside it, and visitors can switch the site to list prices in the coin.
// The rate is Kraken's public mid price of the coin's euro market (no key needed), cached for a few minutes.
// Display only: orders are in euros and are paid in any coin through the crypto checkout at the rate of that moment.
const db = require('../../../core/db');
const { createKraken } = require('./kraken-api');

const raw = () => (((db.getSetting('shop', {}) || {}).payments || {}).kraken) || {};
const SCALE = () => (process.env.HEMWEB_KRAKEN_CACHE_SCALE !== undefined ? Number(process.env.HEMWEB_KRAKEN_CACHE_SCALE) : 1);
const KR = { BTC: 'XBT', DOGE: 'XDG' };   // Kraken's own codes for a few coins

// a coin symbol, or "*": visitors choose any currency (a menu with euros, dollars and every coin of the checkout)
function symbol() {
  const s = String(raw().price_coin || '').trim().toUpperCase();
  return s === '*' || /^[A-Z0-9]{2,10}$/.test(s) ? s : '';
}
// the coin's name, icon and euro market: from the shop's coin list when it has the coin, else Kraken's <code>EUR
function coinInfo(sym) {
  const k = require('./kraken');
  const r = raw();
  const coins = Array.isArray(r.coins) && r.coins.length ? r.coins : k.DEFAULT_COINS;
  const c = coins.find((x) => String(x.symbol || '').toUpperCase() === sym && !x.via && /Z?EUR$/.test(String(x.pair || '')));
  return { symbol: sym, name: (c && c.name) || sym, icon: k.iconUrl((c && c.icon) || sym.toLowerCase(), sym), pair: (c && c.pair) || `${KR[sym] || sym}EUR` };
}

const cache = new Map();   // pair → { at, eur }
const pending = new Map();
async function rate(sym = symbol()) {
  if (!sym) return null;
  const info = coinInfo(sym), hit = cache.get(info.pair);
  if (hit && Date.now() - hit.at < 5 * 60e3 * SCALE()) return { ...info, eur: hit.eur, at: hit.at };
  if (!pending.has(info.pair)) {
    pending.set(info.pair, (async () => {
      try {
        const t = await createKraken().ticker(info.pair);
        const bid = Number(t && t.b && t.b[0]), ask = Number(t && t.a && t.a[0]);
        const eur = bid > 0 && ask > 0 ? (bid + ask) / 2 : bid > 0 ? bid : ask;
        if (eur > 0) cache.set(info.pair, { at: Date.now(), eur });
      } catch (e) { console.warn(`[coin-price] ${info.pair}: ${e.message}`); }
      finally { pending.delete(info.pair); }
    })());
  }
  await pending.get(info.pair);
  const now = cache.get(info.pair);
  // an old rate is still shown for an hour when Kraken cannot be reached
  return now && Date.now() - now.at < 3600e3 * Math.max(SCALE(), 1) ? { ...info, eur: now.eur, at: now.at } : null;
}

// every coin of the crypto checkout with its euro price, and the dollar: for a site's currency menu and converter
// (/shop-api/coin-rates). Kraken's public mid prices, fetched together (a coin without a euro market through its second
// market), kept for two minutes.
let all = null, allBusy = null;
async function allRates() {
  if (all && Date.now() - all.at < 120e3 * SCALE()) return all;
  if (allBusy) return allBusy;
  allBusy = (async () => {
    const shop = db.getSetting('shop', {}) || {};
    const pay = require('./index'), k = require('./kraken');
    let coins = [];
    try { if (pay.enabled(shop, 'kraken')) coins = k.rateCoins(pay.cfgFor(shop, 'kraken', shop.mode)) || []; } catch { coins = []; }
    const pairs = [...new Set(['ZEURZUSD', ...coins.flatMap((c) => [c.pair, c.via].filter(Boolean))])];
    const kr = createKraken(), t = {};
    for (let i = 0; i < pairs.length; i += 25) {
      try { Object.assign(t, await kr.pub('Ticker', { pair: pairs.slice(i, i + 25).join(',') })); }
      catch { for (const p of pairs.slice(i, i + 25)) { try { const r = await kr.ticker(p); if (r) t[p] = r; } catch { /* that market is not there */ } } }
    }
    const mid = (p) => { const r = t[p]; const b = Number(r && r.b && r.b[0]), a = Number(r && r.a && r.a[0]); return b > 0 && a > 0 ? (a + b) / 2 : b > 0 ? b : a > 0 ? a : null; };
    const out = [];
    for (const c of coins) {
      const m = mid(c.pair), v = c.via ? mid(c.via) : 1;
      if (m > 0 && v > 0) out.push({ symbol: c.symbol, name: c.name, icon: c.icon, eur: m * v });
    }
    const next = { at: Date.now(), eur_usd: mid('ZEURZUSD'), coins: out };
    if (out.length || !all) all = next;
    return all;
  })().finally(() => { allBusy = null; });
  return allBusy;
}

// the ECB's euro reference rates (about 30 currencies: every major and the crosses between them) for a site whose
// visitors pick any currency (10 Dec 2026); fetched at most every 6 hours, not in tests
let ecbFx = null, ecbAt = 0, ecbBusy = null;
function ecb() {
  if (process.env.NODE_ENV === 'test') return Promise.resolve(null);
  if (ecbFx && Date.now() - ecbAt < 6 * 3600e3) return Promise.resolve(ecbFx);
  ecbBusy = ecbBusy || (async () => {
    try {
      const r = await fetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', { signal: AbortSignal.timeout(10000) });
      const xml = r.ok ? await r.text() : '';
      const got = {};
      for (const m of xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)) if (+m[2] > 0) got[m[1]] = +m[2];
      if (Object.keys(got).length >= 10) { ecbFx = got; ecbAt = Date.now(); }
      else ecbAt = Date.now() - 5 * 3600e3;   // again in an hour
    } catch { ecbAt = Date.now() - 5 * 3600e3; }
    return ecbFx;
  })().finally(() => { ecbBusy = null; });
  return ecbBusy;
}

// the script on every public page (shop/index.js pageFoot)
function foot(ctx) {
  const sym = symbol();
  if (!sym || !ctx || !ctx.shopEnabled || ctx.edit) return '';
  const t = ctx.t || ((x) => x), esc = ctx.esc || ((x) => String(x));
  // versioned addresses: a new version reaches every visitor at once (core/asset-version.js)
  const av = require('../../../core/asset-version');
  const src = esc(av.url('/shop-assets/coin-price.js', 'shop/coin-price.js')), css = esc(av.url('/shop-assets/coin-price.css', 'shop/coin-price.css'));
  if (sym === '*') {
    allRates().catch(() => {});
    return `<script src="${src}" defer data-css="${css}" data-coin="*" data-label-menu="${esc(t('Currency'))}" data-label-search="${esc(t('Search a coin'))}" data-note="${esc(t('Worth at today’s rate. You pay the order amount; the checkout shows the exact amount in the coin you choose.'))}"></script>`;
  }
  rate(sym).catch(() => {});   // warm the cache for the script's request
  const info = coinInfo(sym);
  return `<script src="${src}" defer data-css="${css}" data-coin="${esc(sym)}" data-icon="${esc(info.icon)}" data-label-eur="${esc(t('Prices in euros'))}" data-label-coin="${esc(t('Prices in {}', info.name))}" data-note="${esc(t('Worth in {} at today’s rate. You pay the order amount; the checkout shows the exact amount in the coin you choose.', info.name))}"></script>`;
}

function routes(app) {
  app.get('/shop-api/coin-rates', async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    const [r, fiat] = await Promise.all([allRates().catch(() => null), ecb().catch(() => null)]);
    if (!r) return res.status(503).json({ error: 'no rates right now' });
    // fiat: units of each currency for one euro (the ECB's), for prices in pounds, yen, francs … (10 Dec 2026)
    res.json({ at: new Date(r.at).toISOString(), eur_usd: r.eur_usd, coins: r.coins, ...(fiat ? { fiat } : {}) });
  });
  // what paying in crypto costs (10 Dec 2026): for an amount in euros and a coin, the amount in the coin and what it is
  // worth with the crypto surcharge and the fees on the way; the checkout shows it before the order is placed. Kept a
  // minute per coin and amount.
  const quotes = new Map();
  app.get('/shop-api/crypto-quote', async (req, res) => {
    const coin = String(req.query.coin || '').trim().slice(0, 64), cents = Math.round(Number(req.query.cents));
    if (!/^[A-Za-z0-9._-]+$/.test(coin) || !(cents > 0 && cents <= 1e8)) return res.status(400).json({ error: 'coin and cents' });
    const key = `${coin}:${cents}`, hit = quotes.get(key);
    if (hit && Date.now() - hit.at < 60e3 * SCALE()) return res.json(hit.body);
    const shop = db.getSetting('shop', {}) || {};
    const pay = require('./index'), k = require('./kraken');
    if (!pay.enabled(shop, 'kraken')) return res.status(404).json({ error: 'no crypto checkout' });
    try {
      const q = await k.quoteFor(pay.cfgFor(shop, 'kraken', shop.mode), coin, cents / 100);
      const body = { coin: q.coin, symbol: q.symbol, name: q.name, network: q.network, amount: q.amount, eur: q.eur, total: q.total,
        extra: Math.round(Math.max(0, q.total - q.eur) * 100) / 100, surcharge_pct: q.fees.surchargePct, expires_at: q.expiresAt };
      if (quotes.size > 500) quotes.clear();
      quotes.set(key, { at: Date.now(), body });
      res.json(body);
    } catch (e) { res.status(e.status === 400 ? 400 : 503).json({ error: e.code === 'unavailable' ? 'this coin is not available right now' : 'no quote right now' }); }
  });
  app.get('/shop-api/coin-price', async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    const sym = symbol();
    if (!sym || sym === '*') return res.json({ symbol: sym || null });
    const r = await rate(sym).catch(() => null);
    if (!r) return res.status(503).json({ symbol: sym, error: 'no rate right now' });
    res.json({ symbol: r.symbol, name: r.name, icon: r.icon, eur: r.eur, at: new Date(r.at).toISOString() });
  });
}

module.exports = { symbol, rate, allRates, foot, routes, _cache: cache };
