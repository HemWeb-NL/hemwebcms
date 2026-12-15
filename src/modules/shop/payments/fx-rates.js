'use strict';
// Prices in other currencies (Shop settings → "Prices in other currencies", 10 Dec 2026). Visitors switch the prices
// they see to another currency: the forex majors (and every cross between them), a wider list of currencies, and, when
// the crypto checkout is on, its coins. Display only: orders, totals, VAT and the crypto checkout stay in the shop's
// own currency.
//
// The setting (db setting 'shop', key display_currency), for a site module to switch it on in code too:
//   { enabled: true, fiat: ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD'], crypto: true }
//
// Fiat rates are the ECB's daily euro reference rates (public, no key). They are fetched lazily, on the first request
// that needs them while something is switched on, then at most every 6 hours; the last good set is kept in the
// database (setting 'shop_fx_rates'), so a restart has rates. Nothing is fetched when nothing is switched on: no timer,
// no fetch at start.
const db = require('../../../core/db');

const ECB_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const STORE = 'shop_fx_rates';
// the majors: any pair between two of them is a major or a cross
const MAJORS = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD'];
// the wider list a shop can add (every one of them is among the ECB's reference rates)
const WIDER = ['SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'CNY', 'HKD', 'SGD', 'INR', 'KRW', 'MXN', 'BRL', 'ZAR', 'TRY', 'ILS'];
const KNOWN = [...MAJORS, ...WIDER];
const FRESH = 6 * 3600e3, RETRY = 3600e3;

const shop = () => db.getSetting('shop', {}) || {};
const baseOf = (s) => String((s && s.currency) || 'EUR').toUpperCase();

// the setting as the shop uses it: off unless switched on; switched on without a list: the majors
function config(s = shop()) {
  const d = (s && s.display_currency) || {};
  const fiat = Array.isArray(d.fiat) ? [...new Set(d.fiat.map((c) => String(c || '').toUpperCase()).filter((c) => KNOWN.includes(c)))] : MAJORS.slice();
  return { enabled: d.enabled === true, fiat, crypto: d.crypto === true };
}
// what the admin (or a module) sends, cleaned up; unknown codes are refused
function normalize(input, cur) {
  const was = config({ display_currency: cur || {} });
  const b = input && typeof input === 'object' ? input : {};
  const out = { ...was };
  if (b.enabled !== undefined) out.enabled = !!b.enabled;
  if (b.crypto !== undefined) out.crypto = !!b.crypto;
  if (b.fiat !== undefined) {
    const list = (Array.isArray(b.fiat) ? b.fiat : String(b.fiat || '').split(/[\s,;]+/)).map((c) => String(c || '').trim().toUpperCase()).filter(Boolean);
    const bad = list.filter((c) => !KNOWN.includes(c));
    if (bad.length) throw Object.assign(new Error(`Unknown currency: ${bad.join(', ')}`), { status: 400 });
    out.fiat = [...new Set(list)];
  }
  // switched on with nothing chosen: the majors
  if (out.enabled && !out.fiat.length && !out.crypto) out.fiat = MAJORS.slice();
  return out;
}

// the crypto checkout is on (its coins are what "crypto" lists)
function cryptoCheckout(s) {
  try { return require('./index').enabled(s, 'kraken'); } catch { return false; }
}
// the older "Also show prices in" coin (Payments → Kraken → price_coin)
const priceCoin = (s) => {
  const v = String((((s || {}).payments || {}).kraken || {}).price_coin || '').trim();
  return v === '*' || /^[A-Za-z0-9]{2,10}$/.test(v) ? v.toUpperCase() : '';
};
// the "Crypto converter" block: noted when a page shows it, so its rates may be fetched (a day after its last showing)
let converterAt = 0;
const usedConverter = () => { converterAt = Date.now(); };
const converterOn = () => converterAt > 0 && Date.now() - converterAt < 24 * 3600e3;

// what is switched on, so what may be fetched
function displayOn(s = shop()) { const c = config(s); return c.enabled && (c.fiat.some((x) => x !== baseOf(s)) || (c.crypto && cryptoCheckout(s))); }
function needsFiat(s = shop()) {
  const c = config(s);
  return (c.enabled && (c.fiat.some((x) => x !== baseOf(s)) || (baseOf(s) !== 'EUR' && c.crypto))) || !!priceCoin(s) || converterOn();
}
function needsCrypto(s = shop()) {
  const c = config(s);
  return (c.enabled && c.crypto && cryptoCheckout(s)) || !!priceCoin(s) || converterOn();
}

// ---------- the ECB's rates ----------
// <Cube time="2026-12-09"><Cube currency="USD" rate="1.0832"/>…: { date, rates: { USD: 1.0832, … } } (units for one euro)
function parseEcb(xml) {
  const text = String(xml || '');
  const rates = {};
  for (const m of text.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)) if (+m[2] > 0) rates[m[1]] = +m[2];
  if (Object.keys(rates).length < 5) return null;
  const d = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(text);
  return { date: d ? d[1] : null, rates };
}
// an amount in one currency in another, through the euro (the ECB's rates are per euro): GBP → JPY = / GBP × JPY
function cross(amount, from, to, rates) {
  const r = { ...(rates || {}), EUR: 1 };
  const a = r[String(from).toUpperCase()], b = r[String(to).toUpperCase()];
  if (!(a > 0) || !(b > 0) || !Number.isFinite(+amount)) return null;
  return (+amount / a) * b;
}
// units of `to` for one unit of `from`
const rate = (from, to, rates) => cross(1, from, to, rates);

let mem = null, busy = null, triedAt = 0;
// the last good set: in memory, else from the database
function stored() {
  if (mem) return mem;
  const v = db.getSetting(STORE, null);
  if (v && v.rates && typeof v.rates === 'object' && Object.keys(v.rates).length) mem = { at: +v.at || 0, date: v.date || null, rates: v.rates };
  return mem;
}
async function fetchEcb() {
  const url = process.env.HEMWEB_ECB_URL || ECB_URL;
  const r = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { Accept: 'application/xml, text/xml' } });
  if (!r.ok) throw new Error(`ECB: HTTP ${r.status}`);
  const got = parseEcb(await r.text());
  if (!got) throw new Error('ECB: no rates in the answer');
  return got;
}
// the rates (units per euro), or null. Only when something that shows them is switched on (or `force`, the admin's
// "Refresh rates now"); fetched when older than 6 hours, again an hour after a failure; the last good set otherwise.
async function fiatRates({ force = false } = {}) {
  if (!force && !needsFiat()) return null;
  // tests never reach the real ECB: only a stand-in (HEMWEB_ECB_URL) or a stubbed fetch in the test itself
  const offline = process.env.NODE_ENV === 'test' && !process.env.HEMWEB_ECB_URL && !force;
  const have = stored();
  const due = !have || Date.now() - have.at >= FRESH;
  if (offline || (!force && (!due || Date.now() - triedAt < RETRY))) return have;
  busy = busy || (async () => {
    triedAt = Date.now();
    try {
      const got = await fetchEcb();
      mem = { at: Date.now(), date: got.date, rates: got.rates };
      try { db.setSetting(STORE, mem); } catch (e) { console.warn(`[fx] could not keep the rates: ${e.message}`); }
    } catch (e) { console.warn(`[fx] ${e.message}`); }
    return stored();
  })().finally(() => { busy = null; });
  return busy;
}

// for the admin: when the rates were fetched
function status() {
  const f = stored();
  let crypto = null;
  try { crypto = require('./coin-price').cryptoAt(); } catch { crypto = null; }
  return { fiat_at: f && f.at ? new Date(f.at).toISOString() : null, fiat_date: (f && f.date) || null, fiat_count: f ? Object.keys(f.rates).length : 0,
    crypto_at: crypto ? new Date(crypto).toISOString() : null };
}

// the place for the currency picker (public/shop/coin-price.js fills it): '' when the feature is off
function slot(_t, cls = '') {
  if (!displayOn()) return '';
  // the button inside gets its own label ("Currency: GBP (British pound)") once the script fills it
  return `<div class="cur-pick${cls ? ' ' + cls : ''}" data-currency-picker hidden></div>`;
}

const _reset = () => { mem = null; busy = null; triedAt = 0; converterAt = 0; };

module.exports = { ECB_URL, MAJORS, WIDER, KNOWN, config, normalize, displayOn, needsFiat, needsCrypto, priceCoin, cryptoCheckout,
  usedConverter, parseEcb, cross, rate, fiatRates, status, slot, baseOf, _reset };
