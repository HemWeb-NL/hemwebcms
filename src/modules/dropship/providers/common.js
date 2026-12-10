'use strict';
// Shared helpers for the dropshipping suppliers: HTTP with the supplier's own error message, prices as cents,
// exchange rates (ECB, cached; a supplier in USD is shown and priced in the shop's currency), and the shapes
// every supplier returns:
//   search  → { items: [{ id, title, image, cost_cents, currency }], page, more, note? }
//   product → { id, title, description, images: [url], currency, url, variants: [{ id, sku, name, cost_cents, stock, image }] }
const { call } = require('../../shop/payments/http');

class SupplierError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// tests send every supplier address to one stand-in: <mock>/<host><path>
const mockUrl = (url) => { const m = process.env.NODE_ENV === 'test' && process.env.HEMWEB_DROPSHIP_MOCK; if (!m) return url; const u = new URL(url); return `${m.replace(/\/$/, '')}/${u.host}${u.pathname}${u.search}`; };

// A supplier call: { method, query, json, headers, form }. Errors become SupplierError with the supplier's name.
async function request(name, url, { query, ...opts } = {}) {
  const u = new URL(mockUrl(url));
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  try { return await call(name, u.toString(), { timeout: 30000, ...opts }); }
  // the supplier's own HTTP status (providerStatus: 404, 429 …) and answer (detail) go along for whoever needs them
  catch (e) { throw Object.assign(new SupplierError(e.message, e.status || 502), { providerStatus: e.providerStatus, detail: e.detail }); }
}

// "12.5", 12.5, "12.50 -- 15.00", "$3.20" → cents of the first number
function cents(v) {
  if (v === null || v === undefined || v === '') return null;
  const m = /-?\d+(?:[.,]\d+)?/.exec(String(v));
  if (!m) return null;
  const n = Math.round(parseFloat(m[0].replace(',', '.')) * 100);
  return Number.isFinite(n) ? n : null;
}
const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : typeof v === 'string' && /^\s*\[/.test(v) ? (() => { try { return JSON.parse(v); } catch { return []; } })() : [v]);
const text = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const httpsUrl = (u) => (/^\/\//.test(String(u || '')) ? 'https:' + u : /^https?:\/\//.test(String(u || '')) ? String(u) : '');

// ---- exchange rates: euro reference rates of the ECB (no key), cached for 12 hours ----
let fx = { at: 0, rates: { EUR: 1 } };
async function rates(manual = {}) {
  if (Date.now() - fx.at > 12 * 3600e3) {
    try {
      const r = await fetch(mockUrl('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml'), { signal: AbortSignal.timeout(10000) });
      const xml = await r.text();
      const got = { EUR: 1 };
      for (const m of xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)) got[m[1]] = +m[2];
      if (got.USD) fx = { at: Date.now(), rates: got };
      else fx.at = Date.now() - 11 * 3600e3;   // try again in an hour
    } catch { fx.at = Date.now() - 11 * 3600e3; }
  }
  return { ...fx.rates, ...Object.fromEntries(Object.entries(manual || {}).filter(([, v]) => +v > 0).map(([k, v]) => [k, +v])) };
}
// amount in `from` → cents in `to` (rates are "1 EUR = x CUR")
async function convert(amountCents, from, to, manual) {
  if (amountCents === null || amountCents === undefined) return null;
  from = String(from || 'EUR').toUpperCase(); to = String(to || 'EUR').toUpperCase();
  if (from === to) return amountCents;
  const r = await rates(manual);
  if (!r[from] || !r[to]) throw new SupplierError(`No exchange rate for ${from} → ${to}; set one under Dropshipping settings`);
  return Math.round(amountCents / r[from] * r[to]);
}

// first and last name from one name
const splitName = (n) => { const p = String(n || '').trim().split(/\s+/); return { first: p.length > 1 ? p.slice(0, -1).join(' ') : p[0] || '', last: p.length > 1 ? p[p.length - 1] : '' }; };
const COUNTRIES = { NL: 'Netherlands', BE: 'Belgium', DE: 'Germany', FR: 'France', LU: 'Luxembourg', AT: 'Austria', ES: 'Spain', IT: 'Italy', PT: 'Portugal', IE: 'Ireland', DK: 'Denmark', SE: 'Sweden', FI: 'Finland', PL: 'Poland', CZ: 'Czech Republic', GB: 'United Kingdom', US: 'United States', CH: 'Switzerland', NO: 'Norway' };

module.exports = { SupplierError, request, mockUrl, cents, list, text, httpsUrl, rates, convert, splitName, COUNTRIES, _fx: (v) => { fx = v; } };
