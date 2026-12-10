'use strict';
// Kraken: customers pay in crypto; the shop gets euros in its bank account, or keeps the euros or the coins. Per payment
//   1. the CMS checks that Kraken is online, the coin's deposits are enabled and (when it sells) its EUR market takes
//      market orders;
//   2. quotes: the order amount + the crypto surcharge (10% by default) + every fee of the way out (deposit fee, trading
//      fee, withdrawal fee), at Kraken's best bid, and at least every minimum on the way (deposit, order volume and
//      value, withdrawal);
//   3. asks Kraken for a deposit address and shows the customer the coin, the network, the amount and the address, with
//      a time limit (30 minutes by default) and its progress, a browser-wallet button (MetaMask and the like, Ethereum)
//      and links for wallet apps (bitcoin:, litecoin:, dogecoin:, ethereum:, solana:, …);
//   4. waits until Kraken has credited the deposit (DepositStatus: Success, not on hold);
//   5. then, depending on the payout the shop owner chose (Shop → Payments → Kraken):
//        bank    sells it for euros (market order, only while Kraken and the market are open), waits until they can be
//                withdrawn and sends them by SEPA to the bank account saved in Kraken under a name; paid once that
//                withdrawal went out without an error (Settled / Success);
//        eur     sells it for euros and keeps them at Kraken; paid once sold;
//        coin    keeps the coin at Kraken; paid once credited;
//        wallet  keeps the coin and withdraws it to the shop's own wallet saved in Kraken (per coin); paid once that
//                withdrawal went out without an error.
//   6. A failed withdrawal is retried up to three times, an hour apart, and the owner is notified; nothing is sent or
//      ordered meanwhile.
// The time limit: nothing seen on the address by then → the payment expires (and the order). A deposit that still
// arrives later (watched for a week) is processed when, at that moment's price, it still covers the order; the order
// then becomes paid after all. Otherwise the owner is told.
// The coins are the shop owner's to choose: the built-in list (reputable coins plus Pepecoin; nothing that needs a
// tag or memo) or coins of their own (any Kraken asset with its deposit method, EUR pair, decimals, wallet type and
// icon). Each coin is also a payment method (fees, order amounts) under Payment methods.
// Test mode (the shop's test mode): Kraken's real prices and market status, simulated deposits, sales and withdrawals,
// a button on the order page that "pays"; no API key is needed and nothing is traded.
// The state of each payment is kept in the setting 'shop_kraken_pay' and moved along every minute (index.js) and
// whenever the order page asks. The engine (createCryptoPay) is used by hemweb.nl too, with its own store.
// Customers never see the name of the exchange: their texts say crypto, the coin and the network.
const crypto = require('crypto');
const db = require('../../../core/db');
const { createKraken, createFakeKraken } = require('./kraken-api');
const { PayError } = require('./http');

const ETH_L2 = /arbitrum|optimism|\bop\b|base|polygon|matic|bsc|bep|zksync|linea|unichain|scroll|avax|\bink\b|blast|mantle|celo|gnosis/i;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
// the built-in coins (used until the owner changes the list). match: Kraken's deposit method for exactly that network
// when no method is set; strict: no other method will do.
const DEFAULT_COINS = [
  { id: 'BTC', name: 'Bitcoin', symbol: 'BTC', asset: 'XBT', pair: 'XXBTZEUR', network: 'Bitcoin', dp: 8, wallet: 'uri', uri: 'bitcoin', icon: 'btc' },
  { id: 'ETH', name: 'Ether', symbol: 'ETH', asset: 'ETH', pair: 'XETHZEUR', network: 'Ethereum', dp: 8, wallet: 'evm', chain: 1, decimals: 18, icon: 'eth' },
  { id: 'LTC', name: 'Litecoin', symbol: 'LTC', asset: 'LTC', pair: 'XLTCZEUR', network: 'Litecoin', dp: 8, wallet: 'uri', uri: 'litecoin', icon: 'ltc' },
  { id: 'DOGE', name: 'Dogecoin', symbol: 'DOGE', asset: 'XDG', pair: 'XDGEUR', network: 'Dogecoin', dp: 8, wallet: 'uri', uri: 'dogecoin', icon: 'doge' },
  { id: 'SOL', name: 'Solana', symbol: 'SOL', asset: 'SOL', pair: 'SOLEUR', network: 'Solana', dp: 8, wallet: 'solana', icon: 'sol' },
  { id: 'USDC', name: 'USDC (Solana)', symbol: 'USDC', asset: 'USDC', pair: 'USDCEUR', network: 'Solana (SPL)', dp: 6, wallet: 'solana', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', icon: 'usdc' },
  { id: 'USDC_ETH', name: 'USDC (Ethereum)', symbol: 'USDC', asset: 'USDC', pair: 'USDCEUR', network: 'Ethereum (ERC-20)', dp: 6, wallet: 'evm', chain: 1, token: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6, icon: 'usdc' },
  { id: 'USDT', name: 'Tether (Tron)', symbol: 'USDT', asset: 'USDT', pair: 'USDTEUR', network: 'Tron (TRC-20)', dp: 6, wallet: '', icon: 'usdt' },
  { id: 'USDT_ETH', name: 'Tether (Ethereum)', symbol: 'USDT', asset: 'USDT', pair: 'USDTEUR', network: 'Ethereum (ERC-20)', dp: 6, wallet: 'evm', chain: 1, token: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6, icon: 'usdt' },
  { id: 'PEP', name: 'Pepecoin', symbol: 'PEP', asset: 'PEP', pair: 'PEPEUR', network: 'Pepecoin', dp: 8, wallet: 'uri', uri: 'pepecoin', icon: 'pep' },
].map((c) => ({ method: '', enabled: true, payout_key: '', ...c }));
const MATCH = {
  BTC: { re: [/^bitcoin$/i] }, ETH: { re: [/^ether \(hex\)$/i, /^ethereum( \(erc-?20\))?$/i, /^ether$/i], strict: true },
  LTC: { re: [/^litecoin$/i] }, DOGE: { re: [/^dogecoin$/i, /dogecoin/i] }, SOL: { re: [/^solana$/i], strict: true },
  USDC: { re: [/\(spl\)/i, /solana/i], strict: true }, USDC_ETH: { re: [/erc-?20/i, /^usdc$/i, /ethereum/i], strict: true },
  USDT: { re: [/trc-?20|tron/i], strict: true }, USDT_ETH: { re: [/erc-?20/i, /ethereum/i], strict: true }, PEP: { re: [/pepecoin/i, /^pep$/i] },
};
// coin logos: /coin-icons/<symbol> (payments/coin-logos.js: the bundled ones, else the coin's own logo, else a badge),
// served from hemweb.nl for every site (HEMWEB_COIN_ICONS; crypto.js falls back to the site's own route). An owner's coin
// can also use an https address of its own.
const ICON_LIST = require('./coin-icons');
const ICON_SET = new Set(ICON_LIST);
const ICONS = [...ICON_LIST];
const ICON_BASE = () => String(process.env.HEMWEB_COIN_ICONS ?? 'https://hemweb.nl/coin-icons/').replace(/([^/])$/, '$1/');
const iconFor = () => '';
const PAYOUTS = ['bank', 'eur', 'coin', 'wallet'];

// still waiting for something (the rest is done: paid, expired); expired payments are still watched for late deposits
const OPEN = ['choose', 'awaiting', 'confirming', 'underpaid', 'credited', 'selling', 'sold', 'withdrawing', 'attention'];
const DONE_DEPOSIT = (d) => d.status === 'Success' && !/hold/i.test(d['status-prop'] || '');
const r2 = (n) => Math.round(n * 100) / 100;
const ceilTo = (x, d) => { const f = 10 ** d; return Math.ceil(x * f - 1e-9) / f; };
const floorTo = (x, d) => { const f = 10 ** d; return Math.floor(x * f + 1e-9) / f; };
const num = (v) => (v == null || v === '' ? 0 : Number(v));
const trim = (s) => String(s).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const fixed = (n, d) => trim(Number(n).toFixed(d));
// an icon's address: the owner's own (https), else the logo service (by the icon's name or the coin's symbol)
// minutes a payment can take until Kraken credits it: the coin's own setting, else its network's usual time
const CONFIRM = { BTC: 60, BCH: 60, PEP: 60, LTC: 30, DOGE: 30, DASH: 30, ZEC: 30, XMR: 40, ETH: 15, SOL: 5, TRX: 5, ADA: 15, DOT: 10, AVAX: 5, NEAR: 5 };
function confirmMinutes(c, network) {
  const own = Number(c && c.confirm_minutes);
  if (own > 0) return Math.min(240, Math.max(1, own));
  if (CONFIRM[c.symbol]) return CONFIRM[c.symbol];
  const ch = require('./network-fee').chainOf({ ...c, network: network || c.network });
  return (ch && CONFIRM[ch.gas]) || 30;
}
const iconUrl = (icon, symbol) => {
  if (/^https:\/\//.test(icon || '')) return icon;
  const name = ICON_SET.has(icon) ? icon : String(symbol || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return ICON_BASE() + (name || 'generic');
};

// ======================================================================= the engine (also used by hemweb.nl)
// kraken: createKraken() or createFakeKraken(); store: { get(id), put(id, patch) → record, open() → records, all()? };
// conf(): { coins: [coin objects], payout, surcharge (%), minutes (time to pay), tolerance (% short that still counts),
// withdrawKey (bank), watchDays }; onChange(rec, prev): a status changed; onAdmin(rec, kind, text): something the owner
// should know. scale: how long things are cached (1 = as below; tests use 0).
function createCryptoPay({ kraken, store, conf, live = false, log = () => {}, onChange = () => {}, onAdmin = () => {}, scale = 1 }) {
  const cfg = () => {
    const c = conf() || {};
    const own = (Array.isArray(c.coins) && c.coins.length ? c.coins : DEFAULT_COINS).filter((x) => x && x.id && x.enabled !== false);
    const au = autoConf(c);
    // every other coin of the exchange whose market passes the checks (autoScan), after the shop's own coins
    const mine = new Set(own.map((x) => x.asset));
    const coins = au.on ? [...own, ...autoList.list.filter((x) => !mine.has(x.asset))] : own;
    return {
      coins, byId: Object.fromEntries(coins.map((x) => [x.id, x])), auto: au,
      payout: PAYOUTS.includes(c.payout) ? c.payout : 'bank',
      surcharge: Math.min(50, Math.max(0, Number(c.surcharge ?? 2.5))),
      minutes: Math.min(180, Math.max(10, Number(c.minutes) || 30)),
      tolerance: Math.min(5, Math.max(0, Number(c.tolerance ?? 0.5))),
      withdrawKey: String(c.withdrawKey || ''),
      watchDays: Math.max(1, Number(c.watchDays) || 7),
    };
  };
  // a coin as configured, also one that was switched off since (a payment already under way keeps going)
  const coinOf = (id) => cfg().byId[id] || ((conf() || {}).coins || DEFAULT_COINS).find((x) => x.id === id) || autoSeen.get(id) || null;

  // ---------------------------------------------------------------- every coin, automatically
  // With auto on, every coin the exchange trades is accepted while its market is open, the spread between the best bid
  // and ask is small, it trades enough in a day and (at the quote) its order book takes the amount without much price
  // difference. The markets are scanned every 10 minutes from the public ticker (no private calls); the deposit
  // method (the network) is asked only when a customer chooses the coin.
  const autoConf = (c) => { const a = c.auto || {}; return { on: !!a.on, maxSpread: Math.max(0.05, Number(a.max_spread) || 1), minVolume: Math.max(0, Number(a.min_volume ?? 100000)), maxImpact: Math.max(0.1, Number(a.max_impact) || 2) }; };
  let autoList = { at: 0, list: [], running: null };
  const autoSeen = new Map();
  async function autoScan(force = false) {
    const a = autoConf(conf() || {});
    if (!a.on) return [];
    if (autoList.running) return autoList.running;
    if (!force && Date.now() - autoList.at < 600e3 * scale && autoList.at) return autoList.list;
    autoList.running = (async () => {
      try {
        const [assets, pairs] = await Promise.all([kraken.pub('Assets'), kraken.pub('AssetPairs')]);
        const all = Object.entries(pairs || {}).filter(([n, p]) => !/\.d$/.test(n) && (!p.status || p.status === 'online'));
        const isEur = (p) => ['ZEUR', 'EUR'].includes(p.quote);
        const VIA = ['USDT', 'USDC', 'XXBT', 'XETH'];
        const toEur = Object.fromEntries(all.filter(([, p]) => isEur(p) && VIA.includes(p.base)).map(([n, p]) => [p.base, n]));
        const routes = new Map();
        for (const [n, p] of all) if (isEur(p) && !routes.has(p.base)) routes.set(p.base, { pair: n, p, via: '' });
        for (const q of VIA) for (const [n, p] of all) if (p.quote === q && toEur[q] && !routes.has(p.base)) routes.set(p.base, { pair: n, p, via: toEur[q] });
        const names = [...new Set([...[...routes.values()].map((r) => r.pair), ...Object.values(toEur)])];
        const tick = {};
        for (let i = 0; i < names.length; i += 80) Object.assign(tick, await kraken.pub('Ticker', { pair: names.slice(i, i + 80).join(',') }));
        const list = [];
        for (const [base, r] of routes) {
          const as = (assets || {})[base] || {}, alt = as.altname || base;
          if (FIAT.has(alt) || FIAT.has(base) || (as.status && as.status !== 'enabled')) continue;
          const t = tick[r.pair], t2 = r.via ? tick[r.via] : null;
          if (!t || (r.via && !t2)) continue;
          const bid = num(t.b && t.b[0]), ask = num(t.a && t.a[0]);
          if (!(bid > 0 && ask > 0)) continue;
          let spread = (ask - bid) / ((ask + bid) / 2) * 100, eurPer = (bid + ask) / 2;
          if (t2) { const b2 = num(t2.b && t2.b[0]), a2 = num(t2.a && t2.a[0]); if (!(b2 > 0 && a2 > 0)) continue; spread += (a2 - b2) / ((a2 + b2) / 2) * 100; eurPer *= (a2 + b2) / 2; }
          const volumeEur = num(t.v && t.v[1]) * eurPer;
          if (spread > a.maxSpread || volumeEur < a.minVolume) continue;
          const symbol = SYMBOL[alt] || alt;
          if (MEMO.has(symbol) || MEMO.has(alt)) continue;
          const coin = { id: 'AUTO_' + alt.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 7), auto: true, name: NAMES[symbol] || symbol, symbol, asset: alt, pair: r.pair, ...(r.via ? { via: r.via } : {}),
            network: '', method: '', dp: Math.min(8, Number(r.p.lot_decimals ?? 8)), wallet: URI[symbol] ? 'uri' : '', ...(URI[symbol] ? { uri: URI[symbol] } : {}),
            icon: iconFor(symbol), enabled: true, payout_key: '', spread: Math.round(spread * 100) / 100, volume: Math.round(volumeEur) };
          list.push(coin); autoSeen.set(coin.id, coin);
        }
        list.sort((x, y) => y.volume - x.volume);
        autoList = { at: Date.now(), list, running: null };
        return list;
      } catch (e) { log(`[kraken] scanning the markets: ${e.message}`); autoList = { ...autoList, at: Date.now(), running: null }; return autoList.list; }
    })();
    return autoList.running;
  }
  const sells = (payout) => payout === 'bank' || payout === 'eur';
  const cache = new Map();
  const cached = async (k, ms, fn) => { const c = cache.get(k); if (c && Date.now() - c.at < ms * scale) return c.v; const v = await fn(); cache.set(k, { at: Date.now(), v }); return v; };

  // Kraken's deposit method for a coin: the one set, else the built-in match for exactly that network
  async function depositMethod(c) {
    return cached(`dm:${c.id}:${c.asset}:${c.method}`, 600e3, async () => {
      const list = ((await kraken.depositMethods(c.asset)) || []).filter((m) => m && m.method && m['gen-address'] !== false);
      if (c.method) return list.find((m) => m.method.toLowerCase() === String(c.method).toLowerCase()) || null;
      if (c.auto) return list.find((m) => !/lightning/i.test(m.method) && !ETH_L2.test(m.method)) || list[0] || null;
      const usable = list.filter((m) => !(c.wallet === 'evm' && ETH_L2.test(m.method)));
      const mt = MATCH[c.id];
      if (mt) { for (const re of mt.re) { const m = usable.find((x) => re.test(x.method)); if (m) return m; } if (mt.strict) return null; }
      return usable.length === 1 ? usable[0] : null;   // own coins without a method: only when Kraken has just one
    });
  }
  // Kraken online, the asset enabled, its EUR market there (online when it sells), a deposit method for the network
  async function ready(id, payout = cfg().payout, deep = true) {
    const c = coinOf(id);
    if (!c || !cfg().byId[id]) return { ok: false, why: 'not offered' };
    try {
      const sys = await cached('sys', 30e3, () => kraken.systemStatus());
      if (!sys || sys.status !== 'online') return { ok: false, why: `Kraken is ${(sys && sys.status) || 'unreachable'}` };
      const pair = await cached('pair:' + c.pair, 60e3, () => kraken.assetPair(c.pair));
      if (!pair) return { ok: false, why: `no ${c.pair} market` };
      if (sells(payout) && pair.status && pair.status !== 'online') return { ok: false, why: `the ${c.pair} market is ${pair.status}` };
      // a coin without a euro market goes through a second market (for example ATOM → USDT → EUR)
      let via = null;
      if (c.via) {
        via = await cached('pair:' + c.via, 60e3, () => kraken.assetPair(c.via));
        if (!via) return { ok: false, why: `no ${c.via} market` };
        if (sells(payout) && via.status && via.status !== 'online') return { ok: false, why: `the ${c.via} market is ${via.status}` };
      }
      const asset = await cached('asset:' + c.asset, 300e3, () => kraken.asset(c.asset));
      if (asset && asset.status && asset.status !== 'enabled') return { ok: false, why: `${c.symbol} is ${asset.status} at Kraken` };
      if (!deep && c.auto) return { ok: true, pair, via };
      const method = await depositMethod(c);
      if (!method) return { ok: false, why: `no ${c.network || c.symbol} deposit method${c.method ? ' "' + c.method + '"' : ''} at Kraken` };
      return { ok: true, pair, via, method };
    } catch (e) { return { ok: false, why: e.message }; }
  }
  // what selling `volume` of the coin brings in, in euros at the best bid's terms: down the order book of the first market
  // (and of the second one), divided back to what that volume would bring at the best bids; null: the book is too thin
  const sweep = (bids, vol) => { let left = vol, got = 0; for (const [pr, v] of bids || []) { const t = Math.min(left, num(v)); got += t * num(pr); left -= t; if (left <= 1e-12) return got; } return null; };
  async function proceeds(c, volume) {
    const b1 = await cached('depth:' + c.pair, 20e3, () => kraken.depth(c.pair));
    const q = sweep(b1 && b1.bids, volume);
    if (q === null) return null;
    if (!c.via) return q;
    const b2 = await cached('depth:' + c.via, 20e3, () => kraken.depth(c.via));
    return sweep(b2 && b2.bids, q);
  }
  const viaName = (c) => { const m = /^(.*?)(Z?EUR)$/.exec(c.via || ''); return m ? m[1].replace(/^X(XBT|ETH)$/, '$1').replace(/^XBT$/, 'BTC') : c.via; };
  // the coin's price in euros at the best bids, through the second market when there is one
  async function bidOf(c) {
    const t = await kraken.ticker(c.pair);
    let bid = num(t && t.b && t.b[0]);
    if (c.via) { const t2 = await kraken.ticker(c.via); bid *= num(t2 && t2.b && t2.b[0]); }
    return bid;
  }
  async function online() {
    try { const s = await cached('sys', 30e3, () => kraken.systemStatus()); return s && s.status === 'online' ? { ok: true } : { ok: false, why: `Kraken is ${(s && s.status) || 'unreachable'}` }; }
    catch (e) { return { ok: false, why: e.message }; }
  }
  const pub = (c) => ({ id: c.id, name: c.name, symbol: c.symbol, network: c.network || '', icon: iconUrl(c.icon, c.symbol), auto: !!c.auto });
  async function available() {
    await autoScan();
    const out = [];
    for (const c of cfg().coins) { const r = await ready(c.id, undefined, !c.auto); if (r.ok) out.push(pub(c)); }
    return out;
  }

  // ---------------------------------------------------------------- the quote
  const tradeFeePct = (pair) => cached('fee:' + pair, 3600e3, async () => {
    try { const v = await kraken.tradeVolume(pair); const f = num(v && v.fees && v.fees[pair] && v.fees[pair].fee); if (f > 0) return f; } catch { /* the pair's own list */ }
    const p = await kraken.assetPair(pair);
    return num(p && p.fees && p.fees[0] && p.fees[0][1]) || 0.4;
  });
  // what a withdrawal costs and its minimum: euros to the bank key, or a coin to the shop's wallet key
  const withdrawTerms = (asset, key, amount) => cached(`wd:${asset}:${key}:${Math.ceil(amount * 100) / 100}`, 600e3, async () => {
    let fee = asset === 'EUR' ? 1 : 0, minimum = asset === 'EUR' ? 1 : 0;
    try { const m = (await kraken.withdrawMethods(asset)) || []; const w = (asset === 'EUR' && m.find((x) => /sepa/i.test(`${x.method} ${x.network}`))) || m[0]; if (w && w.minimum) minimum = num(w.minimum); } catch { /* defaults */ }
    if (key) { try { const i = await kraken.withdrawInfo(asset, key, String(Math.max(amount, minimum))); if (i && i.fee != null) fee = num(i.fee); } catch { /* defaults */ } }
    return { fee, minimum };
  });
  // what the customer sends for an order amount (EUR): the amount + the surcharge + every fee, at least every minimum
  async function quote(id, eur) {
    const r = await ready(id);
    const c = coinOf(id);
    if (!r.ok) throw Object.assign(new Error(`${(c && c.name) || id}: ${r.why}`), { code: 'unavailable', status: 400 });
    const { pair, via, method } = r, k = cfg();
    const bid = await bidOf(c);
    if (!(bid > 0)) throw Object.assign(new Error(`no price for ${c.symbol} in euros`), { code: 'unavailable', status: 400 });
    const depositFee = num(method.fee), depositMin = num(method.minimum), ordermin = num(pair.ordermin), costmin = num(pair.costmin);
    const lot = Number.isFinite(Number(pair.lot_decimals)) ? Number(pair.lot_decimals) : 8;
    const decimals = Math.min(lot, Number.isFinite(Number(c.dp)) ? Number(c.dp) : 8);
    const surcharge = r2(eur * k.surcharge / 100);
    const raised = [];
    let feePct = 0, wd = { fee: 0, minimum: 0 }, needed, sendCoin, conversion = 0;
    if (sells(k.payout)) {
      feePct = await tradeFeePct(c.pair);
      if (c.via) feePct = 100 * (1 - (1 - feePct / 100) * (1 - (await tradeFeePct(c.via)) / 100));
      if (k.payout === 'bank') wd = await withdrawTerms('EUR', k.withdrawKey, eur + surcharge);
      // the euros the sale must bring in so that after the trading fee (and the SEPA fee) the amount + surcharge are left
      needed = (eur + surcharge + wd.fee) / (1 - feePct / 100);
      let sellEur = needed;
      if (k.payout === 'bank') { const forW = (wd.minimum + wd.fee) / (1 - feePct / 100); if (sellEur < forW) { sellEur = forW; raised.push('withdrawal'); } }
      if (c.via) {
        // the first market's minimums are in the in-between coin, the second's in it and in euros
        const viaBid = bid / (num((await kraken.ticker(c.pair)).b[0]) || 1);
        const minEur = Math.max(costmin * viaBid, num(via.ordermin) * viaBid / (1 - feePct / 100), num(via.costmin) / (1 - feePct / 100));
        if (sellEur < minEur) { sellEur = minEur; raised.push('order value'); }
      } else if (sellEur < costmin) { sellEur = costmin; raised.push('order value'); }
      sendCoin = sellEur / bid;
      if (sendCoin < ordermin) { sendCoin = ordermin; raised.push('order size'); }
      // what selling that much really brings in: down the order book of each market, not only the best bid
      const atBest = sendCoin * bid;
      for (let i = 0; i < 6; i++) {
        const got = await proceeds(c, sendCoin);
        if (got === null) throw Object.assign(new Error(`not enough buyers for ${fixed(sendCoin, decimals)} ${c.symbol}`), { code: 'unavailable', status: 400 });
        if (got >= atBest - 1e-9) break;
        sendCoin *= (atBest / got) * 1.0005;
      }
      conversion = Math.max(0, sendCoin * bid - atBest);
      if (conversion / atBest * 100 > k.auto.maxImpact) throw Object.assign(new Error(`selling ${c.symbol} would cost ${fixed(conversion / atBest * 100, 2)}% in price difference`), { code: 'unavailable', status: 400 });
    } else {
      needed = eur + surcharge;
      sendCoin = needed / bid;
      if (k.payout === 'wallet') {
        wd = await withdrawTerms(c.asset, c.payout_key, sendCoin);
        sendCoin += wd.fee;
        if (sendCoin < wd.minimum + wd.fee) { sendCoin = wd.minimum + wd.fee; raised.push('withdrawal'); }
        wd = { fee: wd.fee * bid, minimum: wd.minimum };
        needed += wd.fee;
      }
    }
    let send = ceilTo(sendCoin + depositFee, decimals);
    if (send < depositMin) { send = ceilTo(depositMin, decimals); raised.push('deposit'); }
    const worth = (send - depositFee) * bid;
    const deadline = Date.now() + k.minutes * 60e3;
    return {
      coin: c.id, name: c.name, symbol: c.symbol, network: c.network || method.method, method: method.method, pair: c.pair, price: bid, decimals, payout: k.payout,
      eur: r2(eur), total: r2(worth + depositFee * bid), amount: fixed(send, decimals), amountNum: send, depositFee,
      fees: { surcharge, surchargePct: k.surcharge, exchange: r2(worth * feePct / 100), exchangePct: Math.round(feePct * 100) / 100, conversion: r2(conversion), via: c.via ? viaName(c) : null,
        withdrawal: r2(wd.fee), deposit: r2(depositFee * bid), minimum: r2(Math.max(0, worth - needed - conversion)) },
      raised, quotedAt: new Date().toISOString(), expiresAt: new Date(deadline).toISOString(),
    };
  }

  // ---------------------------------------------------------------- a payment
  async function address(c, method) {
    let list;
    try { list = await kraken.depositAddresses(c.asset, method, true); }
    catch (e) { log(`[kraken] a new ${c.symbol} address was refused (${e.message}): using an existing one`); list = await kraken.depositAddresses(c.asset, method, false); }
    const usable = (list || []).filter((a) => a && a.address && !a.tag && !a.memo && (c.wallet !== 'evm' || !live || EVM_ADDRESS.test(a.address)));
    // an address no open payment uses yet; else a shared one, told apart by its exact amount
    const busy = new Set(store.open().filter((p) => p.coin === c.id && p.address).map((p) => p.address));
    const free = usable.find((a) => !busy.has(a.address));
    if (free) return { address: free.address, shared: false };
    if (!usable[0]) throw Object.assign(new Error(`Kraken gave no ${c.name} deposit address`), { status: 502 });
    return { address: usable[0].address, shared: true };
  }
  async function fill(id, coin, eur, deadline) {
    const c = coinOf(coin);
    const q = await quote(coin, eur);
    if (deadline) q.expiresAt = deadline;      // the time limit runs from the order, not from choosing a coin
    const a = await address(c, q.method);
    if (a.shared) {
      const taken = new Set(store.open().filter((p) => p.id !== id && p.address === a.address && p.quote).map((p) => p.quote.amount));
      let k = 1, amt;
      do { amt = fixed(q.amountNum + k / 10 ** q.decimals, q.decimals); k++; } while (taken.has(amt) && k < 1000);
      q.amountNum = Number(amt); q.amount = amt;
    }
    return { coin, asset: c.asset, method: q.method, network: q.network, address: a.address, shared: a.shared, quote: q, payout: q.payout };
  }
  // a payment of `eur` (a number, euros); coin null: the customer chooses on the order page, within the time limit
  async function createPayment({ eur, coin = null, ref = null, lang = 'en', description = '' }) {
    const id = `kr_${crypto.randomBytes(9).toString('base64url')}`;
    const at = new Date().toISOString(), deadline = new Date(Date.now() + cfg().minutes * 60e3).toISOString();
    const base = { id, ref, lang, description: String(description).slice(0, 200), eur: r2(eur), status: 'choose', deadline, deposits: [], received: 0, mode: live ? 'live' : 'test', createdAt: at, log: [] };
    if (!coin) {
      const o = await online();
      if (!o.ok) throw Object.assign(new Error(o.why), { code: 'unavailable', status: 400 });
      return store.put(id, { ...base, payout: cfg().payout, log: [`${at} waiting for the customer to choose a coin (order € ${r2(eur).toFixed(2)}, pay before ${deadline})`] });
    }
    coin = String(coin).toUpperCase();
    const f = await fill(id, coin, eur, deadline);
    return store.put(id, { ...base, ...f, status: 'awaiting', log: [`${at} quote ${f.quote.amount} ${f.quote.symbol} on ${f.network} for € ${f.quote.total.toFixed(2)} (order € ${r2(eur).toFixed(2)}, payout ${f.payout})`] });
  }
  // a coin chosen or changed while nothing was received and the time limit still runs
  async function requote(id, coin) {
    const p = store.get(id);
    if (!p || !['choose', 'awaiting'].includes(p.status) || p.received > 0 || (p.deposits || []).length || timeUp(p)) return null;
    coin = String(coin || p.coin || '').toUpperCase();
    if (!coinOf(coin)) return null;
    const f = await fill(id, coin, p.eur, p.deadline || null);
    if (coin === p.coin && !p.shared && !f.shared) f.address = p.address;
    const previous = p.address && p.address !== f.address ? [...(p.previous || []), { coin: p.coin, asset: p.asset, method: p.method, address: p.address, until: new Date().toISOString() }].slice(-10) : p.previous;
    const next = store.put(id, { ...f, previous, status: 'awaiting', log: note(p, `${p.coin ? 'coin changed' : 'coin chosen'}: ${f.quote.amount} ${f.quote.symbol} on ${f.network} for € ${f.quote.total.toFixed(2)}`) });
    if (p.status !== 'awaiting') onChange(next, p.status);
    return next;
  }
  const deadlineOf = (p) => Date.parse(p.deadline || (p.quote && p.quote.expiresAt) || p.createdAt);
  const timeUp = (p) => Date.now() > deadlineOf(p);
  // how long a sent payment can take before Kraken sees it (the network's block time and Kraken's confirmations): a
  // payment sent just before the time limit is still waited for that long before it expires (10 Dec 2026)
  const graceOf = (p) => { const c = p.coin ? coinOf(p.coin) : null; return c ? confirmMinutes(c, p.network) * 60e3 * scale : 0; };
  const late = (p) => p.status === 'awaiting' && !p.received && !(p.deposits || []).length && timeUp(p) && Date.now() <= deadlineOf(p) + graceOf(p);
  // the payment for the shop: 'paid' as soon as the crypto is in at Kraken (credited); the sale and the payout follow by
  // themselves (tick), and a payout that fails is the owner's to look at (attention), not the customer's
  const RECEIVED = ['credited', 'selling', 'sold', 'withdrawing', 'attention', 'paid'];
  function status(p) { return RECEIVED.includes(p.status) ? 'paid' : p.status === 'expired' ? 'expired' : 'open'; }

  // what the customer sees: the step, the time left, and per step what to do
  const STEP = { choose: 0, awaiting: 1, underpaid: 1, confirming: 2, credited: 3, selling: 3, sold: 3, withdrawing: 3, attention: 3, paid: 4, expired: 1 };
  function publicView(p) {
    if (!p) return null;
    const q = p.quote || null, c = p.coin ? coinOf(p.coin) : null;
    const left = q && p.status === 'underpaid' ? fixed(Math.max(0, q.amountNum - num(p.received)), q.decimals) : null;
    const dl = deadlineOf(p);
    return {
      id: p.id, status: p.status, step: STEP[p.status] ?? 1, test: p.mode !== 'live', eur: p.eur,
      coin: p.coin || null, name: c ? c.name : null, symbol: c ? c.symbol : null, icon: c ? iconUrl(c.icon, c.symbol) : null, network: p.network || null, address: p.address || null,
      amount: q ? q.amount : null, total: q ? q.total : null, price: q ? q.price : null, fees: q ? q.fees : null, raised: q ? q.raised : [],
      createdAt: p.createdAt, deadline: new Date(dl).toISOString(), timed: ['choose', 'awaiting'].includes(p.status) && !p.received && Date.now() <= dl,
      expired: p.status === 'expired' || (p.status === 'choose' && Date.now() > dl) || (p.status === 'awaiting' && !p.received && Date.now() > dl + graceOf(p)),
      // the time to pay is over, but a payment sent in time can still be on its way: how long the network can take
      late: late(p), confirmMinutes: c ? confirmMinutes(c, p.network) : null,
      received: p.received ? String(p.received) : null, left, wallet: q && c ? walletInfo(p, c, q) : null, txid: p.walletTx || null,
      // what the customer's wallet adds on top when sending (to the network, not to the shop): an estimate
      networkFee: q && c ? require('./network-fee').estimate({ ...c, network: p.network || c.network }) : null,
      // what a wallet app scans: the payment link with the amount, or the address (in test mode too, as a preview: a test
      // address is not a real one, so a wallet refuses it; 10 Dec 2026)
      qr: q && c && p.address ? ((walletInfo(p, c, q) || {}).link || p.address) : null,
      processing: ['credited', 'selling', 'sold', 'withdrawing', 'attention'].includes(p.status),
    };
  }
  // how a wallet pays it: a browser wallet on Ethereum (evm), and a link for wallet apps
  function walletInfo(p, c, q) {
    const out = {};
    if (c.wallet === 'evm' && EVM_ADDRESS.test(p.address || '')) {
      const d = Number(c.decimals) || 18, chain = Number(c.chain) || 1;
      out.evm = { chain, token: c.token || null, decimals: d, to: p.address, amount: q.amount };
      out.link = c.token ? `ethereum:${c.token}@${chain}/transfer?address=${p.address}&uint256=${units(q.amount, d)}` : `ethereum:${p.address}@${chain}?value=${units(q.amount, d)}`;
    } else if (c.wallet === 'solana') {
      out.link = `solana:${p.address}?amount=${q.amount}${c.mint ? '&spl-token=' + c.mint : ''}`;
    } else if (c.wallet === 'uri' && c.uri) {
      out.link = `${c.uri}:${p.address}?amount=${q.amount}`;
    }
    // test mode: the wallet app link as a preview (its address is not real, so a wallet refuses it), never the browser wallet
    if (p.mode !== 'live') delete out.evm;
    return Object.keys(out).length ? out : null;
  }
  const units = (amount, d) => { const [i, f = ''] = String(amount).split('.'); return (BigInt(i || '0') * 10n ** BigInt(d) + BigInt((f + '0'.repeat(d)).slice(0, d) || '0')).toString(); };

  // ---------------------------------------------------------------- moving a payment along
  const note = (p, text) => [...(p.log || []), `${new Date().toISOString()} ${text}`].slice(-80);
  const set = (p, patch, text) => {
    const n = store.put(p.id, { ...patch, ...(text ? { log: note(p, text) } : {}) });
    if (patch.status && patch.status !== p.status) onChange(n, p.status);
    return n;
  };
  const payoutOf = (p) => (PAYOUTS.includes(p.payout) ? p.payout : 'bank');

  // a withdrawal (EUR to the bank key, or the coin to the shop's wallet key): asked, followed, retried
  async function withdrawStep(p, asset, key, amount, decimals) {
    const info = await kraken.withdrawInfo(asset, key, fixed(amount, decimals));
    const limit = num(info && info.limit), fee = num(info && info.fee);
    let amt = limit + 1e-9 >= amount ? amount : limit + fee + 1e-9 >= amount ? floorTo(limit, decimals) : null;
    if (amt === null) return p.waiting === 'limit' ? p : set(p, { waiting: 'limit' }, `waiting: ${fixed(limit, decimals)} ${asset} withdrawable of ${fixed(amount, decimals)}`);
    const w = await kraken.withdraw(asset, key, fixed(amt, decimals));
    if (!w || !w.refid) throw new Error('Kraken gave no withdrawal reference');
    const attempts = ((p.withdrawal && p.withdrawal.attempts) || 0) + 1;
    return set(p, { status: 'withdrawing', waiting: null, withdrawal: { refid: w.refid, asset, key, amount: amt, fee, status: 'Initial', attempts, at: new Date().toISOString() } },
      `withdrawal of ${fixed(amt, decimals)} ${asset} to "${key}" requested (${w.refid})`);
  }

  // the second market: sells what the first one brought in (the in-between coin) for euros, once the market is open
  async function placeVia(p, c) {
    const via = await kraken.assetPair(c.via);
    if (!via || (via.status && via.status !== 'online')) return p.waiting === 'via' ? p : set(p, { waiting: 'via' }, `waiting: the ${c.via} market is ${(via && via.status) || 'missing'}`);
    const decimals = Number.isFinite(Number(via.lot_decimals)) ? Number(via.lot_decimals) : 8;
    const bal = await kraken.balanceEx();
    const avail = bal && bal[via.base] ? num(bal[via.base].balance) - num(bal[via.base].hold_trade) : null;
    let volume = floorTo(num(p.sell.between), decimals);
    if (avail != null) volume = Math.min(volume, floorTo(avail, decimals));
    if (volume < num(via.ordermin)) return p.waiting === 'via-min' ? p : set(p, { waiting: 'via-min' }, `waiting: ${volume} on ${c.via}, the minimum order is ${via.ordermin}`);
    const res = await kraken.addOrder({ pair: c.via, type: 'sell', ordertype: 'market', volume: volume.toFixed(decimals), oflags: 'fciq', userref: parseInt(crypto.createHash('sha1').update(p.id + ':via').digest('hex').slice(0, 7), 16) });
    const txid = [].concat((res && res.txid) || [])[0];
    if (!txid) throw new Error('Kraken gave no order id');
    return set(p, { waiting: null, sell: { ...p.sell, txid, legs: [...p.sell.legs, { pair: c.via, txid, volume }] } }, `market sell order for ${volume} on ${c.via} (${txid})`);
  }

  async function step(p) {
    const k = cfg(), payout = payoutOf(p);
    // waiting for a coin: only the time limit
    if (p.status === 'choose') {
      if (timeUp(p)) return set(p, { status: 'expired' }, 'no coin chosen within the time limit: expired');
      return p;
    }
    const c = coinOf(p.coin);
    if (!c) return p;
    // 4. the deposit (also late ones on an expired payment, for a week)
    if (['awaiting', 'confirming', 'underpaid', 'expired'].includes(p.status)) {
      if (p.status === 'expired' && (!p.address || Date.now() > deadlineOf(p) + k.watchDays * 864e5)) return p;
      const since = Date.parse(p.createdAt) - 120e3;
      const list = ((await kraken.depositStatus(p.asset || c.asset, p.method)) || []).filter((d) => d.info === p.address && num(d.time) * 1000 >= since);
      const mine = p.shared ? list.filter((d) => fixed(num(d.amount), p.quote.decimals) === p.quote.amount) : list;
      const failed = mine.filter((d) => d.status === 'Failure');
      const credited = mine.filter(DONE_DEPOSIT), pending = mine.filter((d) => !DONE_DEPOSIT(d) && d.status !== 'Failure');
      const gross = credited.reduce((s, d) => s + num(d.amount), 0), fee = credited.reduce((s, d) => s + num(d.fee), 0);
      const deposits = mine.map((d) => ({ refid: d.refid, txid: d.txid, amount: d.amount, fee: d.fee, status: d.status, prop: d['status-prop'] || null, time: d.time }));
      if (failed.length && !credited.length && !pending.length && (p.deposits || []).length !== deposits.length) {
        onAdmin(p, 'deposit', `A ${c.name} deposit for this order failed at Kraken.`);
        return set(p, { deposits }, 'a deposit failed at Kraken');
      }
      if (!credited.length) {
        if (pending.length && ['awaiting', 'expired'].includes(p.status)) return set(p, { status: 'confirming', deposits }, `deposit seen${p.status === 'expired' ? ' after the time limit' : ''}: waiting for the confirmations`);
        if (!pending.length && p.status === 'awaiting' && Date.now() > deadlineOf(p) + graceOf(p)) return set(p, { status: 'expired' }, 'nothing arrived within the time limit and the network’s confirmation time: expired (the address is watched a week for a late payment)');
        return deposits.length !== (p.deposits || []).length ? set(p, { deposits }) : p;
      }
      let need = p.quote.amountNum * (1 - k.tolerance / 100);
      // paid after the time limit: it counts when, at that moment's price, it still brings in what the order needs
      const paidAt = Math.max(...credited.map((d) => num(d.time) * 1000));
      if (gross >= need && !p.lateChecked && paidAt > deadlineOf(p) + 60e3) {
        try {
          const fresh = await quote(p.coin, p.eur);
          if (gross < fresh.amountNum * (1 - k.tolerance / 100)) {
            need = fresh.amountNum * (1 - k.tolerance / 100);
            p = set(p, { lateChecked: true, quote: { ...p.quote, amount: fresh.amount, amountNum: fresh.amountNum, total: fresh.total, price: fresh.price } }, `paid after the time limit: ${fresh.amount} ${c.symbol} needed at the current price`);
          } else p = set(p, { lateChecked: true }, 'paid after the time limit, still enough at the current price');
        } catch { /* keep the old price */ }
      }
      if (gross < need) {
        if (p.status !== 'underpaid') onAdmin(p, 'underpaid', `${fixed(gross, 8)} ${c.symbol} received, ${p.quote.amount} ${c.symbol} needed${p.status === 'expired' ? ' (after the time limit)' : ''}. The customer was asked to send the rest.`);
        return set(p, { status: 'underpaid', received: gross, deposits }, p.status === 'underpaid' && p.received === gross ? '' : `underpaid: ${fixed(gross, 8)} of ${p.quote.amount} ${c.symbol}`);
      }
      if (pending.length) return set(p, { received: gross, deposits });
      if (gross > p.quote.amountNum * 1.005) onAdmin(p, 'overpaid', `${fixed(gross, 8)} ${c.symbol} received, ${p.quote.amount} ${c.symbol} asked: the rest goes along with the payout.`);
      p = set(p, { status: 'credited', received: gross, depositFee: fee, deposits, creditedAt: new Date().toISOString() }, `credited: ${fixed(gross, 8)} ${c.symbol} (deposit fee ${fixed(fee, 8)})`);
    }
    // 5. the payout
    if (p.status === 'credited' && payout === 'coin') return set(p, { status: 'paid', paidAt: new Date().toISOString() }, 'kept as ' + c.symbol + ' at Kraken: paid');
    if (p.status === 'credited' && payout === 'wallet') {
      if (!c.payout_key) return p.waiting === 'key' ? p : set(p, { waiting: 'key' }, `waiting: no wallet key for ${c.symbol} (Shop → Payments → Kraken)`);
      return withdrawStep(p, c.asset, c.payout_key, num(p.received) - num(p.depositFee), Number.isFinite(Number(c.dp)) ? Number(c.dp) : 8);
    }
    if (p.status === 'credited') {
      const r = await ready(p.coin, payout);
      if (!r.ok) return p.waiting === r.why ? p : set(p, { waiting: r.why }, `waiting to sell: ${r.why}`);
      const pair = r.pair, decimals = Number.isFinite(Number(pair.lot_decimals)) ? Number(pair.lot_decimals) : 8;
      const bal = await kraken.balanceEx();
      const key = pair.base || c.asset;
      const avail = bal && bal[key] ? num(bal[key].balance) - num(bal[key].hold_trade) : null;
      let volume = floorTo(num(p.received) - num(p.depositFee), decimals);
      if (avail != null) volume = Math.min(volume, floorTo(avail, decimals));
      if (volume < num(pair.ordermin)) return p.waiting === 'balance' ? p : set(p, { waiting: 'balance' }, `waiting: ${volume} ${c.symbol} available at Kraken, the minimum order is ${pair.ordermin}`);
      const res = await kraken.addOrder({ pair: c.pair, type: 'sell', ordertype: 'market', volume: volume.toFixed(decimals), oflags: 'fciq', userref: parseInt(crypto.createHash('sha1').update(p.id).digest('hex').slice(0, 7), 16) });
      const txid = [].concat((res && res.txid) || [])[0];
      if (!txid) throw new Error('Kraken gave no order id');
      p = set(p, { status: 'selling', sell: { txid, leg: 0, legs: [{ pair: c.pair, txid, volume }], volume, at: new Date().toISOString() }, waiting: null }, `market sell order for ${volume} ${c.symbol} on ${c.pair} (${txid})`);
    }
    if (p.status === 'selling') {
      const leg = p.sell.leg || 0, viaPair = leg === 0 && p.sell.legs && c.via ? c.via : null;
      // the second market: its order still to be placed (or placed again)
      if (!p.sell.txid && leg === 1) return placeVia(p, c);
      const o = ((await kraken.queryOrders(p.sell.txid)) || {})[p.sell.txid];
      if (!o) return p;
      if (o.status === 'closed') {
        const cost = num(o.cost), fee = num(o.fee), net = cost - fee;
        const legs = (p.sell.legs || [{ pair: c.pair, txid: p.sell.txid }]).map((x, i) => (i === leg ? { ...x, cost, fee, price: num(o.price) } : x));
        if (viaPair) {
          p = set(p, { sell: { ...p.sell, legs, leg: 1, txid: null, between: net } }, `sold for ${fixed(cost, 8)} on ${c.pair} (fee ${fixed(fee, 8)}): ${fixed(net, 8)} on to ${viaPair}`);
          return placeVia(p, c);
        }
        const eurNet = floorTo(net, 2);
        p = set(p, { status: 'sold', sell: { ...p.sell, legs, cost, fee, price: num(o.price), eurNet, doneAt: new Date().toISOString() } }, `sold for € ${cost.toFixed(2)} (trading fee € ${fee.toFixed(2)}): € ${eurNet.toFixed(2)}`);
        if (payout === 'eur') return set(p, { status: 'paid', paidAt: new Date().toISOString() }, 'kept as euros at Kraken: paid');
      } else if (['canceled', 'expired'].includes(o.status)) {
        if (leg === 1) return set(p, { sell: { ...p.sell, txid: null } }, `the ${c.via} order was ${o.status}: placing it again`);
        return set(p, { status: 'credited', sell: null }, `the sell order was ${o.status}: trying again`);
      } else return p;
    }
    if (p.status === 'sold' && payout === 'eur') return set(p, { status: 'paid', paidAt: new Date().toISOString() }, 'kept as euros at Kraken: paid');
    // 6. a failed withdrawal: again after an hour, three times at most
    if (p.status === 'attention' && p.withdrawal && (p.withdrawal.attempts || 1) < 3 && Date.now() > Date.parse(p.withdrawal.failedAt || 0) + 3600e3) {
      p = set(p, { status: payout === 'wallet' ? 'credited' : 'sold' }, 'trying the withdrawal again');
      if (payout === 'wallet') return step(p);
    }
    if (p.status === 'sold') {
      const key = k.withdrawKey;
      if (!key) return p.waiting === 'key' ? p : set(p, { waiting: 'key' }, 'waiting: no withdrawal key set (Shop → Payments → Kraken)');
      const bal = await kraken.balanceEx();
      const eurAvail = bal && bal.ZEUR ? num(bal.ZEUR.balance) - num(bal.ZEUR.hold_trade) : 0;
      if (eurAvail + 1e-9 < p.sell.eurNet) return p.waiting === 'eur' ? p : set(p, { waiting: 'eur' }, `waiting: € ${eurAvail.toFixed(2)} available of € ${p.sell.eurNet.toFixed(2)}`);
      p = await withdrawStep(p, 'EUR', key, p.sell.eurNet, 2);
    }
    if (p.status === 'withdrawing') {
      const asset = (p.withdrawal && p.withdrawal.asset) || 'EUR';
      const w = ((await kraken.withdrawStatus(asset)) || []).find((x) => x.refid === p.withdrawal.refid);
      if (!w) return p;
      const prop = String(w['status-prop'] || '');
      if (w.status === 'Failure' || /cancel|return|fail/i.test(prop)) {
        const left = 3 - (p.withdrawal.attempts || 1);
        onAdmin(p, 'withdrawal', `The withdrawal ${p.withdrawal.refid} of ${p.withdrawal.amount} ${asset} to "${p.withdrawal.key || ''}" failed at Kraken (${w.status}${prop ? ', ' + prop : ''}). Nothing was sent or ordered; it is still at Kraken. ${left > 0 ? `Tried again in an hour (${left} more ${left === 1 ? 'time' : 'times'}).` : 'Check the withdrawal key in Kraken, then withdraw it yourself and mark the order as paid.'}`);
        return set(p, { status: 'attention', withdrawal: { ...p.withdrawal, status: w.status, prop, failedAt: new Date().toISOString() } }, `the withdrawal failed: ${w.status} ${prop}`.trim());
      }
      if (['Settled', 'Success'].includes(w.status)) return set(p, { status: 'paid', paidAt: new Date().toISOString(), withdrawal: { ...p.withdrawal, status: w.status } }, `withdrawal ${w.status}: paid`);
      if (w.status !== p.withdrawal.status) return set(p, { withdrawal: { ...p.withdrawal, status: w.status } }, `withdrawal ${w.status}`);
    }
    return p;
  }

  // one payment, never twice at the same time and at most every `gap` ms (the order page asks every few seconds)
  const running = new Set(), lastRun = new Map();
  const watched = (p) => OPEN.includes(p.status) || (p.status === 'expired' && p.address && Date.now() < deadlineOf(p) + cfg().watchDays * 864e5);
  async function advance(id, { gap = 0 } = {}) {
    let p = store.get(id);
    if (!p || !watched(p) || running.has(id)) return p;
    if (gap && Date.now() - (lastRun.get(id) || 0) < gap * scale) return p;
    running.add(id); lastRun.set(id, Date.now());
    try { p = await step(p); }
    catch (e) { p = store.put(id, { lastError: e.message, log: note(p, 'error: ' + e.message) }); log(`[kraken] ${id}: ${e.message}`); }
    finally { running.delete(id); }
    return p;
  }
  // every payment still under way, and expired ones whose address is still watched
  const pending = () => (store.all ? store.all() : store.open()).filter(watched);
  async function tick() { const out = []; for (const p of pending()) out.push(await advance(p.id)); return out; }

  function simulateDeposit(id, amount = null, depositStatus = 'Success') {
    const p = store.get(id);
    if (live || !p || !p.address || !kraken.deposit) return false;
    kraken.deposit(p.asset || coinOf(p.coin).asset, p.address, amount ?? p.quote.amount, depositStatus);
    lastRun.delete(id);
    return true;
  }
  function walletSent(id, tx) {
    const p = store.get(id);
    if (!p || !['awaiting', 'underpaid'].includes(p.status) || !/^0x[0-9a-fA-F]{64}$/.test(String(tx || ''))) return null;
    return store.put(id, { walletTx: String(tx), log: note(p, `the customer's wallet sent ${tx}`) });
  }

  return { live, ready, online, available, autoScan, quote, createPayment, requote, status, publicView, advance, tick, pending, simulateDeposit, walletSent, step, cfg, coinOf };
}

// ======================================================================= the shop's settings: coins and payout
// payments.kraken: { coins: [coin], payout, withdraw_key, … }; a coin: { id, name, symbol, asset, pair, network,
// method, dp, wallet: '' | 'uri' | 'evm' | 'solana', uri, chain, token, decimals, mint, icon, enabled, payout_key }
const raw = () => (((db.getSetting('shop', {}) || {}).payments || {}).kraken) || {};
const coinsSetting = (r = raw()) => (Array.isArray(r.coins) && r.coins.length ? r.coins : DEFAULT_COINS);
const payoutSetting = (r = raw()) => (PAYOUTS.includes(r.payout) ? r.payout : 'bank');
const ERR = (m) => Object.assign(new Error(`Kraken: ${m}`), { status: 400 });
function cleanCoin(x, i) {
  const s = (v, max = 60) => String(v ?? '').trim().slice(0, max);
  const c = {
    id: s(x.id, 12).toUpperCase(), name: s(x.name, 40), symbol: s(x.symbol, 12).toUpperCase(), asset: s(x.asset, 16).toUpperCase(), pair: s(x.pair, 20).toUpperCase(),
    via: s(x.via, 20).toUpperCase(), network: s(x.network, 40), method: s(x.method, 80), dp: Math.round(num(x.dp === '' || x.dp == null ? 8 : x.dp)), wallet: ['uri', 'evm', 'solana'].includes(x.wallet) ? x.wallet : '',
    uri: s(x.uri, 20).toLowerCase(), chain: Math.round(num(x.chain || 1)), token: s(x.token, 42), decimals: Math.round(num(x.decimals || 18)), mint: s(x.mint, 64),
    icon: s(x.icon, 300), enabled: x.enabled !== false, payout_key: s(x.payout_key, 64),
  };
  const at = `coin ${i + 1} (${c.name || c.id || '?'})`;
  if (!/^[A-Z0-9_]{2,12}$/.test(c.id)) throw ERR(`${at}: the code is 2 to 12 letters, digits or _`);
  if (!c.name) throw ERR(`${at}: fill in a name`);
  if (!/^[A-Z0-9]{2,12}$/.test(c.symbol)) throw ERR(`${at}: the symbol is 2 to 12 letters or digits`);
  if (!/^[A-Z0-9.]{2,16}$/.test(c.asset)) throw ERR(`${at}: Kraken's asset code is needed (for example XBT, ETH, PEP)`);
  if (!/^[A-Z0-9.]{4,20}$/.test(c.pair)) throw ERR(`${at}: Kraken's market is needed (for example XXBTZEUR, PEPEUR, or ATOMUSDT with a second market)`);
  if (c.via && !/^[A-Z0-9.]{4,20}$/.test(c.via)) throw ERR(`${at}: the second market is a Kraken market into euros (for example USDTEUR)`);
  if (!c.network) throw ERR(`${at}: fill in the network customers send on`);
  if (!(c.dp >= 0 && c.dp <= 18)) throw ERR(`${at}: decimals are between 0 and 18`);
  if (!c.method && !MATCH[c.id]) throw ERR(`${at}: choose Kraken's deposit method (Load from Kraken)`);
  if (c.wallet === 'uri' && !/^[a-z][a-z0-9+.-]{1,19}$/.test(c.uri)) throw ERR(`${at}: the wallet link needs its scheme (for example bitcoin)`);
  if (c.wallet === 'evm' && c.token && !EVM_ADDRESS.test(c.token)) throw ERR(`${at}: the token contract is a 0x address of 40 hex characters`);
  if (c.wallet === 'evm' && !(c.chain >= 1)) throw ERR(`${at}: the chain id is a number (1 for Ethereum)`);
  if (c.wallet === 'evm' && !(c.decimals >= 0 && c.decimals <= 36)) throw ERR(`${at}: the token decimals are between 0 and 36`);
  if (c.wallet === 'solana' && c.mint && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(c.mint)) throw ERR(`${at}: the token mint is a Solana address`);
  if (c.icon === 'generic') c.icon = '';
  if (c.icon && !ICON_SET.has(c.icon) && !/^https:\/\/[^\s"'<>]+$/.test(c.icon)) throw ERR(`${at}: the icon is one of the built-in ones or an https address`);
  if (!c.via) delete c.via;
  for (const k of ['uri', 'chain', 'token', 'decimals', 'mint']) if (!c[k] || (k === 'uri' && c.wallet !== 'uri') || (['chain', 'token', 'decimals'].includes(k) && c.wallet !== 'evm') || (k === 'mint' && c.wallet !== 'solana')) delete c[k];
  return c;
}
function saveExtra(input, cur) {
  const out = {};
  if (input.coins !== undefined) {
    if (input.coins === 'default') out.coins = null;
    else {
      if (!Array.isArray(input.coins) || input.coins.length > 60) throw ERR('the coins are a list (60 at most)');
      const list = input.coins.map(cleanCoin);
      const ids = new Set();
      for (const c of list) { if (ids.has(c.id)) throw ERR(`the code ${c.id} is used twice`); ids.add(c.id); }
      out.coins = list;
    }
  }
  if (input.auto !== undefined) {
    const a = input.auto || {};
    const n = (v, lo, hi, d) => { const x = Number(String(v ?? '').replace(',', '.')); return v !== '' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
    out.auto = { on: !!a.on, max_spread: n(a.max_spread, 0.05, 10, 1), min_volume: Math.round(n(a.min_volume, 0, 1e9, 100000)), max_impact: n(a.max_impact, 0.1, 20, 2) };
  }
  if (input.payout !== undefined) {
    if (!PAYOUTS.includes(input.payout)) throw ERR('choose where the money goes');
    out.payout = input.payout;
  }
  const next = { ...cur, ...out };
  if (next.coins === null) delete next.coins;
  return next;
}

// ======================================================================= coins from Kraken
// Kraken's codes for a few coins differ from the usual symbol; fiat money is no coin
const SYMBOL = { XBT: 'BTC', XDG: 'DOGE' };
const NAMES = { BTC: 'Bitcoin', ETH: 'Ether', LTC: 'Litecoin', DOGE: 'Dogecoin', SOL: 'Solana', USDC: 'USDC', USDT: 'Tether', PEP: 'Pepecoin', ADA: 'Cardano', DOT: 'Polkadot',
  XMR: 'Monero', BCH: 'Bitcoin Cash', LINK: 'Chainlink', XLM: 'Stellar', TRX: 'Tron', ATOM: 'Cosmos', AVAX: 'Avalanche', DAI: 'Dai', ETC: 'Ethereum Classic', MATIC: 'Polygon',
  POL: 'Polygon', UNI: 'Uniswap', ZEC: 'Zcash', DASH: 'Dash', XTZ: 'Tezos', FIL: 'Filecoin', EOS: 'EOS', GRT: 'The Graph', MANA: 'Decentraland', MKR: 'Maker', SNX: 'Synthetix', YFI: 'yearn.finance', COMP: 'Compound', BAT: 'Basic Attention Token', SC: 'Siacoin', ZRX: '0x' };
const FIAT = new Set(['USD', 'ZUSD', 'EUR', 'ZEUR', 'GBP', 'ZGBP', 'CHF', 'CAD', 'ZCAD', 'AUD', 'ZAUD', 'JPY', 'ZJPY', 'AED', 'PLN', 'CZK', 'DKK', 'NOK', 'SEK']);
// coins whose deposits need a tag or memo (a deposit without one is lost): never accepted automatically, and a deposit
// address that comes with a tag or memo is refused for any coin
const MEMO = new Set(['XRP', 'XLM', 'EOS', 'HBAR', 'KAVA', 'STX', 'TON', 'BNB', 'XEM', 'IOST', 'ATOM', 'LUNA', 'LUNA2', 'OSMO', 'INJ', 'SEI', 'TIA', 'KUJI', 'SCRT', 'AKT', 'ALGO', 'XTZ', 'ICP', 'MINA', 'FLOW', 'NANO', 'XDC', 'HNT', 'SXP', 'WAXL', 'BAND', 'KSM', 'DYM', 'SAGA', 'NTRN', 'STRD', 'FET']);
const URI = { BTC: 'bitcoin', LTC: 'litecoin', DOGE: 'dogecoin', BCH: 'bitcoincash', PEP: 'pepecoin', DASH: 'dash', ZEC: 'zcash' };
let catalogCache = null;
async function catalog(k) {
  if (catalogCache && Date.now() - catalogCache.at < 3600e3 * SCALE()) return catalogCache.list;
  const [assets, pairs] = await Promise.all([k.pub('Assets'), k.pub('AssetPairs')]);
  const all = Object.entries(pairs || {}).filter(([name]) => !/\.d$/.test(name));
  const isEur = (p) => ['ZEUR', 'EUR'].includes(p.quote);
  // the markets into euros of the coins a coin without one can go through (in this order)
  const VIA = ['USDT', 'USDC', 'XXBT', 'XETH'];
  const toEur = Object.fromEntries(all.filter(([, p]) => isEur(p) && VIA.includes(p.base)).map(([name, p]) => [p.base, name]));
  const seen = new Map();
  const add = (base, name, p, via) => {
    const a = (assets || {})[base] || {};
    const alt = a.altname || base;
    if (FIAT.has(alt) || FIAT.has(base) || (a.status && a.status !== 'enabled') || seen.has(alt)) return;
    const symbol = SYMBOL[alt] || alt;
    seen.set(alt, { asset: alt, symbol, name: NAMES[symbol] || symbol, pair: name, via: via || '', status: p.status || 'online', lot_decimals: p.lot_decimals, ordermin: p.ordermin, icon: iconFor(symbol) });
  };
  for (const [name, p] of all) if (isEur(p)) add(p.base, name, p, '');
  for (const q of VIA) for (const [name, p] of all) if (p.quote === q && toEur[q]) add(p.base, name, p, toEur[q]);
  const list = [...seen.values()].sort((x, y) => x.symbol.localeCompare(y.symbol));
  catalogCache = { at: Date.now(), list };
  return list;
}
// a coin as Kraken describes it: one per deposit method (network)
function proposal(asset, pair, m, several, decimals) {
  const symbol = SYMBOL[asset] || asset, name = NAMES[symbol] || symbol, net = m.method;
  const evm = /erc-?20|^ether|ethereum/i.test(net) && !ETH_L2.test(net), sol = /\(spl\)|^solana$/i.test(net);
  const id = (symbol + (several ? '_' + net.replace(/[^A-Za-z0-9]+/g, '').slice(0, 6) : '')).toUpperCase().slice(0, 12);
  return {
    id, name: several ? `${name} (${net.replace(/^.*\((.*)\)$/, '$1')})` : name, symbol, asset, pair: pair.pair, ...(pair.via ? { via: pair.via } : {}), network: net, method: net,
    dp: Math.min(8, Number(pair.lot_decimals ?? decimals ?? 8)), wallet: symbol === 'ETH' && evm ? 'evm' : symbol === 'SOL' && sol ? 'solana' : URI[symbol] ? 'uri' : '',
    ...(symbol === 'ETH' && evm ? { chain: 1, decimals: 18 } : {}), ...(URI[symbol] ? { uri: URI[symbol] } : {}),
    icon: iconFor(symbol), enabled: true, payout_key: '', minimum: m.minimum, fee: m.fee,
  };
}

// ======================================================================= the CMS provider
const PAY = 'shop_kraken_pay', SIM = 'shop_kraken_sim';
const settingStore = (key) => {
  const all = () => db.getSetting(key, {}) || {};
  return {
    get: (id) => all()[id] || null,
    put(id, patch) {
      const a = { ...all() };
      a[id] = { ...(a[id] || {}), ...patch, updatedAt: new Date().toISOString() };
      const old = Date.now() - 183 * 864e5;
      for (const [k, v] of Object.entries(a)) if (!OPEN.includes(v.status) && Date.parse(v.updatedAt || v.createdAt || 0) < old) delete a[k];
      db.setSetting(key, a);
      return a[id];
    },
    open: () => Object.values(all()).filter((p) => OPEN.includes(p.status)),
    all: () => Object.values(all()),
  };
};
const store = settingStore(PAY);

// has the crypto payment of a shop order been paid out (the last step: to the bank, or kept as euros / coins)? (10 Dec 2026)
function payoutDone(orderId) {
  try { return (store.all ? store.all() : store.open()).some((r) => String(r.ref) === String(orderId) && r.status === 'paid'); } catch { return false; }
}
function orderEvent(rec, text) { try { if (rec.ref) db.get().prepare('INSERT INTO order_events (order_id, type, message) VALUES (?,?,?)').run(rec.ref, 'payment', String(text).slice(0, 500)); } catch { /* no shop tables */ } }
function notifyOwner(rec, kind, text) {
  orderEvent(rec, `Kraken: ${text}`);
  try {
    const o = rec.ref && db.get().prepare('SELECT number FROM orders WHERE id = ?').get(rec.ref);
    require('../../notifications').send({ type: 'orders', title: 'Crypto payment of order {} needs you', args: [o ? o.number : rec.id], body: text, link: rec.ref ? '#/orders/' + rec.ref : '' });
  } catch { /* notifications off */ }
}
const STEP_TEXT = { awaiting: 'waiting for the crypto payment', confirming: 'the crypto payment was seen, waiting for the network', underpaid: 'not enough crypto received yet', credited: 'the crypto is in at Kraken', selling: 'selling the crypto for euros', sold: 'sold', withdrawing: 'the withdrawal is on its way', attention: 'the withdrawal failed: see the notifications', paid: 'paid', expired: 'no crypto payment within the time limit: expired' };

function clientFor(cfg, mode) {
  const live = mode === 'live';
  const real = createKraken({ key: live ? cfg.api_key : '', secret: live ? cfg.api_secret : '' });
  return live ? real : createFakeKraken(real, { load: () => db.getSetting(SIM, null), save: (s) => db.setSetting(SIM, s) });
}
// the engine's settings from the shop's: also for hemweb.nl
function confFor(cfg, mode) {
  const r = raw();
  return { coins: coinsSetting(r), payout: payoutSetting(r), auto: r.auto || null, surcharge: num(cfg.surcharge === '' || cfg.surcharge == null ? 2.5 : cfg.surcharge), minutes: cfg.minutes,
    withdrawKey: cfg.withdraw_key || (mode === 'live' ? '' : 'Test bank account') };
}
const engines = new Map();
const SCALE = () => (process.env.HEMWEB_KRAKEN_CACHE_SCALE !== undefined ? Number(process.env.HEMWEB_KRAKEN_CACHE_SCALE) : 1);
function engineFor(cfg, mode) {
  const live = mode === 'live';
  const sig = live ? crypto.createHash('sha256').update(`${cfg.api_key}|${cfg.api_secret}`).digest('hex').slice(0, 12) : 'test';
  const k = `${mode}:${sig}`;
  if (engines.has(k)) { const e = engines.get(k); e.cfgRef.cfg = cfg; return e; }
  const cfgRef = { cfg };
  const e = createCryptoPay({
    kraken: clientFor(cfg, mode), store, live, log: (m) => console.warn(m), scale: SCALE(),
    conf: () => confFor(cfgRef.cfg, mode),
    onChange: (rec) => {
      orderEvent(rec, `Kraken: ${STEP_TEXT[rec.status] || rec.status}`);
      // the payout is done (paid out to the bank, or kept as the owner chose): dropshipping can order now (10 Dec 2026)
      if (rec.status === 'paid' && rec.ref) { try { require('../../../core/events').emit('payment:payout', { orderId: rec.ref }); } catch { /* no events */ } }
    },
    onAdmin: notifyOwner,
  });
  e.cfgRef = cfgRef;
  engines.set(k, e);
  return e;
}

// is Kraken ready per coin, kept up to date in the background (checkout's method list is synchronous)
const health = { test: { at: 0, coins: {} }, live: { at: 0, coins: {} } };
const checking = { test: null, live: null };
function warm(cfg, mode, force = false) {
  const h = health[mode];
  if (checking[mode] || (!force && Date.now() - h.at < 60e3 * SCALE())) return checking[mode];
  checking[mode] = (async () => {
    try {
      const e = engineFor(cfg, mode), coins = {};
      await e.autoScan();
      for (const c of e.cfg().coins) coins[c.id] = await e.ready(c.id, undefined, !c.auto);
      health[mode] = { at: Date.now(), coins };
    } catch { health[mode] = { at: Date.now(), coins: {} }; }
    finally { checking[mode] = null; }
  })();
  return checking[mode];
}
const modeOf = (cfg) => (cfg && cfg.mode === 'live' ? 'live' : 'test');
// live: the keys, and where the money goes (the bank key; for own wallets a key per coin)
function liveReady(cfg) {
  if (!(cfg.api_key && cfg.api_secret)) return false;
  const payout = payoutSetting();
  if (payout === 'bank') return !!cfg.withdraw_key;
  if (payout === 'wallet') return coinsSetting().filter((c) => c.enabled !== false).every((c) => c.payout_key);
  return true;
}
const slug = (id) => id.toLowerCase().replace(/_/g, '-');

module.exports = {
  payoutDone,
  id: 'kraken', name: 'Kraken (crypto)', publicName: 'Crypto', checkoutName: 'Crypto', noSplit: true,
  about: 'Customers pay in crypto from any wallet, also a browser wallet like MetaMask. The order counts as paid as soon as the crypto is in at Kraken; then Kraken sells it for euros and pays them out to your bank account, or keeps the euros or the coins, as you choose below. A surcharge (2.5% by default) and every fee are added to the amount the customer sends. Customers never see the name Kraken.',
  get methods() { return coinsSetting().filter((c) => c.enabled !== false).map((c) => c.name).join(', '); },
  // the first method: the customer chooses the coin on the order page; then one per coin
  get methodList() {
    const coins = coinsSetting().filter((c) => c.enabled !== false);
    return [{ id: 'crypto', name: 'Crypto', desc: coins.map((c) => c.name).join(', ') }, ...coins.map((c) => ({ id: slug(c.id), name: c.name, desc: `${c.symbol} · ${c.network}`, param: c.id }))];
  },
  refundNote: 'send the crypto back from Kraken yourself, or transfer euros to the customer',
  setup: 'Kraken → Settings → API → Create API key with: Query Funds, Deposit Funds, Create & Modify Orders, Query Open Orders & Trades, Query Closed Orders & Trades, Withdraw Funds. Save where the money goes in Kraken (Funding → Withdraw) under a name: your bank account, or your own wallet per coin. In test mode nothing is needed: payments are simulated.',
  fields: [
    { name: 'api_key', label: 'API key', secret: true, placeholder: 'API key', hint: 'Needed for live payments. The key can trade and withdraw: keep it only here.' },
    { name: 'api_secret', label: 'Private key', secret: true, placeholder: 'Private key', check: (v) => (/^[A-Za-z0-9+/=]{40,200}$/.test(v) ? null : 'the private key is the long base64 text Kraken shows once') },
    { name: 'withdraw_key', label: 'Withdrawal key', placeholder: 'My bank account', hint: 'The name of your bank account in Kraken (Funding → Withdraw → EUR). The euros go there when they are paid out to your bank.', max: 64 },
    { name: 'surcharge', label: 'Surcharge (%)', default: '2.5', hint: 'On top of the order amount, besides the fees.', check: (v) => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) && n >= 0 && n <= 50 ? null : 'the surcharge is between 0 and 50%'; } },
    { name: 'price_coin', label: 'Also show prices in', placeholder: 'PEP', max: 10, hint: 'A coin symbol, for example PEP or BTC: every price on the site also shows its worth in that coin at today’s rate, and visitors can switch to prices in the coin. Or * : visitors choose any currency (euros, dollars or any coin of the checkout) from a menu. Leave empty for euros only.', check: (v) => (v === '' || v === '*' || /^[A-Za-z0-9]{2,10}$/.test(v) ? null : 'a coin symbol such as PEP, or *') },
    { name: 'minutes', label: 'Time to pay (minutes)', default: '30', hint: 'The customer pays within this time; then the payment and the order expire. A payment that still arrives is processed when it covers the order.', check: (v) => { const n = Number(v); return Number.isInteger(n) && n >= 10 && n <= 180 ? null : 'between 10 and 180 minutes'; } },
  ],
  DEFAULT_COINS, ICONS, PAYOUTS, iconUrl, createCryptoPay, engineFor, clientFor, confFor, liveReady, store,

  ready(cfg) {
    const mode = modeOf(cfg);
    if (mode === 'live' && !liveReady(cfg)) return false;
    const h = health[mode];
    return !h.at || Object.values(h.coins).some((r) => r.ok);
  },
  offers(cfg, method) {
    const mode = modeOf(cfg), h = health[mode];
    warm(cfg, mode);
    if (!h.at) return true;
    if (!method || !method.param) return Object.values(h.coins).some((r) => r.ok);
    return !!(h.coins[method.param] && h.coins[method.param].ok);
  },
  warm: (cfg) => warm(cfg, modeOf(cfg)),
  // every payment still on its way (also of orders that are paid already: the sale and the payout), every minute
  tickAll: (cfg) => engineFor(cfg, modeOf(cfg)).tick(),
  // what the customer sends for an amount in a coin, with the surcharge and every fee (the checkout's summary)
  quoteFor: (cfg, coinId, eur) => engineFor(cfg, modeOf(cfg)).quote(coinId, eur),
  // the coins that can be paid with right now, one per symbol, with their markets: for the rates of a site's currency
  // menu and converter (coin-price.js allRates)
  rateCoins(cfg) {
    const mode = modeOf(cfg), h = health[mode];
    let coins = [];
    try { coins = engineFor(cfg, mode).cfg().coins; } catch { return []; }
    warm(cfg, mode);
    const seen = new Set();
    return coins.filter((c) => (!h.at || (h.coins[c.id] && h.coins[c.id].ok)) && c.pair && !seen.has(c.symbol) && seen.add(c.symbol))
      .map((c) => ({ symbol: c.symbol, name: String(c.name).replace(/ \(.*\)$/, ''), icon: iconUrl(c.icon, c.symbol), pair: c.pair, via: c.via || null }));
  },
  // the checkout shows every coin that can be paid with right now (also the automatic ones), one logo per symbol
  icons(cfg, method) {
    const mode = modeOf(cfg), h = health[mode];
    let coins = [];
    try { coins = engineFor(cfg, mode).cfg().coins; } catch { return null; }
    coins = coins.filter((c) => !h.at || (h.coins[c.id] && h.coins[c.id].ok));
    if (method && method.param) coins = coins.filter((c) => c.id === method.param);
    // every coin and network (the checkout lets the customer pick one, with a search)
    return coins.map((c) => ({ id: c.id, name: String(c.name).replace(/ \(.*\)$/, ''), symbol: c.symbol, network: c.network || '', icon: iconUrl(c.icon, c.symbol) }));
  },
  // the settings screen: the coins and the payout; saving them (index.js save())
  viewExtra: (r) => ({ coins: coinsSetting(r), payout: payoutSetting(r), auto: { on: !!(r.auto && r.auto.on), max_spread: (r.auto && r.auto.max_spread) || 1, min_volume: (r.auto && r.auto.min_volume) ?? 100000, max_impact: (r.auto && r.auto.max_impact) || 2 },
    custom: Array.isArray(r.coins) && r.coins.length > 0, icons: ICONS, iconBase: ICON_BASE(), defaults: DEFAULT_COINS, payouts: PAYOUTS }),
  saveExtra,
  // the settings screen asks Kraken: every coin with a euro market (catalog), one asset's deposit methods (networks) as
  // ready coins, and the withdrawal keys saved there
  async lookup(cfg, mode, body = {}) {
    const k = clientFor(cfg, mode);
    const asset = String(body.asset || '').trim().toUpperCase().slice(0, 16);
    const out = { asset };
    if (body.catalog) out.catalog = await catalog(k);
    if (asset) {
      const a = await k.asset(asset).catch(() => null);
      if (!a) throw ERR(`Kraken has no asset ${asset}`);
      out.decimals = a.display_decimals ?? a.decimals ?? null;
      const key = Object.keys((await k.pub('Assets', { asset }).catch(() => ({}))) || {})[0] || asset;
      const pairs = await k.pub('AssetPairs').catch(() => ({}));
      out.pairs = Object.entries(pairs || {}).filter(([, p]) => (p.base === key || p.base === asset) && ['ZEUR', 'EUR'].includes(p.quote)).map(([name, p]) => ({ pair: name, via: '', status: p.status || 'online', lot_decimals: p.lot_decimals, ordermin: p.ordermin }));
      if (!out.pairs.length) {
        // no euro market: through USDT, USDC, Bitcoin or Ether
        const toEur = Object.fromEntries(Object.entries(pairs || {}).filter(([, p]) => ['ZEUR', 'EUR'].includes(p.quote) && ['USDT', 'USDC', 'XXBT', 'XETH'].includes(p.base)).map(([n, p]) => [p.base, n]));
        out.pairs = ['USDT', 'USDC', 'XXBT', 'XETH'].flatMap((q) => Object.entries(pairs || {}).filter(([, p]) => (p.base === key || p.base === asset) && p.quote === q && toEur[q]).map(([name, p]) => ({ pair: name, via: toEur[q], status: p.status || 'online', lot_decimals: p.lot_decimals, ordermin: p.ordermin })));
      }
      try { out.methods = ((await k.depositMethods(asset)) || []).map((m) => ({ method: m.method, minimum: m.minimum, fee: m.fee, address: m['gen-address'] !== false })); }
      catch (e) { out.methods = []; out.methodsError = mode === 'live' ? e.message : ''; }
      // one coin per network, filled in from Kraken (the shop owner can still change its name, icon and wallet)
      const pair = (out.pairs || []).find((x) => x.status === 'online') || (out.pairs || [])[0];
      if (pair) out.coins = out.methods.filter((m) => m.address).map((m) => proposal(asset, pair, m, out.methods.filter((x) => x.address).length > 1, out.decimals));
    }
    const wa = String(body.withdraw || '').trim().toUpperCase().slice(0, 16);
    if (wa) {
      try {
        const list = mode === 'live' ? await k.priv('WithdrawAddresses', { asset: wa }) : [{ key: wa === 'EUR' ? 'Test bank account' : `Test ${wa} wallet`, method: wa === 'EUR' ? 'SEPA' : wa, verified: true }];
        out.keys = (list || []).map((x) => ({ key: x.key, method: x.method || '', verified: x.verified !== false }));
      } catch (e) { out.keys = []; out.keysError = e.message; }
    }
    return out;
  },

  async create({ order, cart, cfg, mode, method, lang, description }) {
    const e = engineFor(cfg, mode);
    const coin = method && method.param ? method.param : null;
    try {
      const rec = await e.createPayment({ eur: cart.total_cents / 100, coin, ref: order.id, lang, description });
      return { id: rec.id, redirect: null };
    } catch (err) {
      console.warn(`[kraken] order ${order.number}: ${err.message}`);
      throw new PayError('Crypto', 'paying in crypto is not possible right now. Choose another way to pay.', 400);
    }
  },
  async fetch(order, cfg) {
    const rec0 = store.get(order.payment_id);
    if (!rec0) return null;
    const e = engineFor(cfg, rec0.mode === 'live' ? 'live' : 'test');
    const rec = await e.advance(rec0.id, { gap: 15e3 });
    const c = rec.coin && e.coinOf(rec.coin);
    return { id: rec.id, status: e.status(rec), method: c ? c.name : 'Crypto' };
  },
  view(order, cfg) {
    const rec = store.get(order.payment_id);
    if (!rec) return null;
    const mode = rec.mode === 'live' ? 'live' : 'test';
    const e = engineFor(cfg, mode);
    const v = e.publicView(rec);
    v.lang = String((db.getSetting('site', {}) || {}).language || 'en').slice(0, 2);
    if (['choose', 'awaiting'].includes(rec.status) && !rec.received && !v.expired) {
      const h = health[mode];
      const s = db.getSetting('shop', {}) || {};
      const offered = require('./index').available(s, order.total_cents).filter((m) => m.provider === 'kraken').map((m) => m.method);
      v.coins = e.cfg().coins.filter((c) => (!h.at || (h.coins[c.id] && h.coins[c.id].ok)) && (offered.includes('crypto') || offered.includes(slug(c.id))))
        .map((c) => ({ id: c.id, name: c.name, symbol: c.symbol, network: c.network, icon: iconUrl(c.icon, c.symbol) }));
    }
    return v;
  },
  renderBox(v, { lang = 'en', token = '', payUrl = '', statusUrl = '', currency = 'EUR' } = {}) {
    const ui = require('../../../core/ui-i18n'), h = require('../../../core/blocks').helpers;
    const T = (x, ...a) => ui.t(lang, x, ...a);
    const html = require('../pages').cryptoBox({ ...v, lang }, { T, h, o: { token, currency } });
    return payUrl ? html.replace('<div class="crypto-box"', `<div class="crypto-box" data-pay-url="${h.esc(payUrl)}" data-status-url="${h.esc(statusUrl)}"`) : html;
  },
  async action(order, cfg, body) {
    const rec = store.get(order.payment_id);
    if (!rec) throw new PayError('Crypto', 'payment not found', 404);
    const e = engineFor(cfg, rec.mode === 'live' ? 'live' : 'test');
    const a = String((body && body.action) || '');
    if (a === 'coin') {
      const coin = String(body.coin || '').toUpperCase();
      const v = module.exports.view(order, cfg);
      if (!v.coins || !v.coins.some((c) => c.id === coin)) throw new PayError('Crypto', 'this coin is not available right now', 400);
      let next;
      try { next = await e.requote(rec.id, coin); } catch (err) { console.warn(`[kraken] ${rec.id}: ${err.message}`); throw new PayError('Crypto', 'this coin is not available right now', 400); }
      if (!next) throw new PayError('Crypto', 'the time to pay has run out', 400);
      return { ok: true };
    }
    if (a === 'wallet') { if (!e.walletSent(rec.id, body.tx)) throw new PayError('Crypto', 'not a transaction hash', 400); return { ok: true }; }
    if (a === 'simulate') {
      if (rec.mode === 'live') throw new PayError('Crypto', 'only in test mode', 400);
      if (!e.simulateDeposit(rec.id, body.amount || null)) throw new PayError('Crypto', 'choose a coin first', 400);
      await e.advance(rec.id);
      return { ok: true };
    }
    throw new PayError('Crypto', 'unknown action', 400);
  },
  async test(cfg, mode) {
    const e = engineFor(cfg, mode);
    const o = await e.online();
    if (!o.ok) throw new PayError('Kraken', o.why, 400);
    health[mode].at = 0; await warm(cfg, mode, true);
    const coins = await e.available();
    const off = e.cfg().coins.filter((c) => !coins.some((x) => x.id === c.id)).map((c) => `${c.name} (${(health[mode].coins[c.id] || {}).why || 'not available'})`);
    const offText = off.length ? ` Not available now: ${off.join('; ')}.` : '';
    const payout = payoutSetting();
    if (mode !== 'live') return { message: `Test mode: prices and market status are Kraken’s real ones, payments are simulated. Open now: ${coins.map((c) => c.name).join(', ') || 'none'}.${offText}` };
    if (!(cfg.api_key && cfg.api_secret)) throw new PayError('Kraken', 'fill in the API key and the private key', 400);
    const k = createKraken({ key: cfg.api_key, secret: cfg.api_secret });
    try { await k.balanceEx(); } catch (err) { throw new PayError('Kraken', `the API key does not work (${err.message})`, 400); }
    let where = '';
    if (payout === 'bank') {
      if (!cfg.withdraw_key) throw new PayError('Kraken', 'fill in the withdrawal key of your bank account', 400);
      try { const i = await k.withdrawInfo('EUR', cfg.withdraw_key, '10.00'); where = `The euros go to "${cfg.withdraw_key}"${i && i.fee != null ? ` (fee € ${num(i.fee).toFixed(2)})` : ''}.`; }
      catch (err) { throw new PayError('Kraken', `the withdrawal key "${cfg.withdraw_key}" does not work (${err.message}): check its name in Kraken and that the API key may withdraw`, 400); }
    } else if (payout === 'wallet') {
      for (const c of e.cfg().coins) {
        if (!c.payout_key) throw new PayError('Kraken', `${c.name} has no wallet key`, 400);
        try { await k.withdrawInfo(c.asset, c.payout_key, '1'); } catch (err) { if (!/minimum|amount/i.test(err.message)) throw new PayError('Kraken', `the wallet key "${c.payout_key}" of ${c.name} does not work (${err.message})`, 400); }
      }
      where = 'The coins go to your own wallets.';
    } else where = payout === 'eur' ? 'The euros stay at Kraken.' : 'The coins stay at Kraken.';
    return { message: `Connected. Kraken is online; customers can pay with ${coins.map((c) => c.name).join(', ') || 'no coin right now'}. ${where}${offText}` };
  },
};
