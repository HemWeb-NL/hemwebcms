'use strict';
// Payment providers of the webshop. Each provider (./mollie.js, ./stripe.js, ./paypal.js, ./skrill.js, ./bank.js,
// ./tikkie.js, ./rabo.js, ./paynl.js, ./revolut.js, ./bunq.js, ./kraken.js):
//   id, name, about            label and a line for the shop owner
//   methods                    what customers can pay with (a line for the settings screen)
//   methodList                 [{ id, name, desc, param }] the payment methods the owner can switch on one by one. The
//                              first is the provider's own page (or its only method) and is on by default; the others
//                              go straight to one method (param: the provider's code for it)
//   fields                     settings [{ name, label, secret, mode (one per test/live), placeholder, hint, check(v, mode) }]
//   manual                     true: no payment page (bank transfer); the shop owner marks the order as paid
//   payLink                    true: no return to the shop (Tikkie); the order page shows the payment link
//   create(ctx)                → { id, redirect, payUrl } a payment for an order (ctx: order, cart, cfg, mode, urls, lang,
//                                description, site, customer, method)
//   fetch(order, cfg)          → { id, status, method } the payment as the provider knows it, or null when it cannot be asked
//   returned(query, cfg, order)→ a signed status on the return address (Rabo Smart Pay), or null
//   refund(order, cfg, cents)  → { id, status } (absent: refunded in the provider's own dashboard)
//   webhook(raw, req, cfgFor)  → { by: 'payment_id' | 'number', value, payment? } the order the message is about, or
//                                { list: [those] } for a batch (payment: a status the provider signed, used as is;
//                                otherwise the CMS asks the provider)
//   webhookReply               the body the provider wants back (Pay.: TRUE)
//   test(cfg, mode, { webhook })→ { message, save? } the credentials work (save: values to store, e.g. a token it made)
//   offers(cfg, method)        → false: this method cannot be offered right now (Kraken: the coin's market is closed)
//   view(order, cfg)           → what the order page shows while the payment waits for the customer (Kraken: coin,
//                                network, amount, address), also in /shop-api/order/:token/status as `payment`
//   action(order, cfg, body)   → the customer acting on the order page (POST /shop-api/order/:token/pay)
//   viewExtra(raw), saveExtra(input, cur) → settings of its own beyond the fields (Kraken: the coins and the payout)
//   lookup(cfg, mode, body)    → the settings screen asks the provider something (POST /shop/payments/:id/lookup)
//   publicName                 → the name customers see, where it differs from the provider's (Kraken: Crypto)
//   icons(cfg, method)         → optional: [{ name, icon }] logos shown with the method at checkout (Kraken: the coins)
// cfg.mode (not enumerable) is the mode the settings are for.
// Statuses: paid, open, canceled, expired, failed, refunded.
// Settings live in the 'shop' setting under payments.<id>; per-mode values are stored as test_<field> / live_<field>,
// secrets encrypted. Mollie keeps its keys where they always were (test_key / live_key) so older sites keep working.
// Payment methods (payments.methods.<key>, key = provider id for the first method, provider:method for the others):
//   { enabled, label, fee_fixed_cents, fee_percent, charge: 'customer' | 'included', min_cents, max_cents }
// The fee is what the provider charges the shop. charge 'customer': the customer pays it at checkout as "payment
// costs" (raised so that the provider's percentage over it is covered too); 'included': it stays in the prices and is
// only recorded, so the finance overview shows the net revenue.
const security = require('../../../core/security');

// listed one by one (not require('./' + id)): the production build bundles only what it can see
const PROVIDERS = [require('./mollie'), require('./stripe'), require('./paypal'), require('./skrill'), require('./tikkie'), require('./rabo'),
  require('./paynl'), require('./revolut'), require('./bunq'), require('./kraken'), require('./bank')];
const byId = Object.fromEntries(PROVIDERS.map((p) => [p.id, p]));
const get = (id) => byId[id] || null;

const ERR = (status, message) => Object.assign(new Error(message), { status });

// the provider's settings for one mode, secrets decrypted
function cfgFor(s, id, mode) {
  const p = get(id);
  if (!p) return {};
  if (id === 'mollie') return { key: security.decrypt(mode === 'live' ? s.live_key : s.test_key) };
  const raw = (s.payments && s.payments[id]) || {};
  const out = {};
  for (const f of p.fields) {
    const v = f.mode ? raw[`${mode}_${f.name}`] : raw[f.name];
    out[f.name] = f.secret ? security.decrypt(v || '') : (v ?? f.default ?? '');
  }
  Object.defineProperty(out, 'mode', { value: mode });
  return out;
}
const enabled = (s, id) => {
  const raw = (s.payments && s.payments[id]) || {};
  if (id === 'mollie') return raw.enabled !== false; // on by default: the shop always had Mollie
  return !!raw.enabled;
};
// on, and complete for the shop's current mode
const ready = (s, id) => enabled(s, id) && !!get(id) && get(id).ready(cfgFor(s, id, s.mode));

// ---------- payment methods ----------
const keyOf = (p, m, i) => (i === 0 ? p.id : `${p.id}:${m.id}`);
const methodsOf = (p) => (p.methodList && p.methodList.length ? p.methodList : [{ id: 'page', name: p.checkoutName || p.name, desc: p.methods }]);
function parseKey(key) {
  const [pid, mid] = String(key || '').split(':');
  const p = get(pid);
  if (!p) return null;
  const list = methodsOf(p);
  const i = mid ? list.findIndex((m) => m.id === mid) : 0;
  return i < 0 ? null : { provider: p, method: list[i], index: i, key: keyOf(p, list[i], i) };
}
const num = (v, lo, hi) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : 0; };
const intOrNull = (v) => (v === null || v === undefined || v === '' ? null : Math.max(0, Math.round(Number(v)) || 0));
// every method as its own choice at checkout (10 Dec 2026, like hemweb.nl): a provider with several methods (iDEAL,
// credit card, Bancontact, …) shows each of them instead of its one "all methods" page, with that page's fees and
// order amounts, unless the owner set a method on its own (Payment methods and fees). Methods marked split: false
// (Apple Pay, Klarna: they need the provider's page) and providers marked noSplit (crypto: the coin is picked under
// it) stay as they are. Shop setting methods_split = false switches it off (Payments → Payment methods and fees).
const splits = (s, p) => !!p && s.methods_split !== false && !p.noSplit && methodsOf(p).length > 1;
// a method's settings with the defaults filled in
function rule(s, key, index) {
  const all = (s.payments && s.payments.methods) || {};
  let r = all[key] || {};
  if (index > 0 && !all[key]) {
    const k = parseKey(key);
    if (k && splits(s, k.provider) && k.method.param && k.method.split !== false) {
      const base = all[k.provider.id] || {};
      if (base.enabled === undefined || base.enabled) r = { ...base, enabled: true, label: '' };
    }
  }
  return {
    enabled: r.enabled === undefined ? index === 0 : !!r.enabled, label: r.label || '',
    fee_fixed_cents: Math.max(0, Math.round(+r.fee_fixed_cents || 0)), fee_percent: num(r.fee_percent, 0, 50),
    charge: r.charge === 'customer' ? 'customer' : 'included',
    min_cents: intOrNull(r.min_cents), max_cents: intOrNull(r.max_cents),
  };
}
// fees on an amount (cents): { fee_cents: what the customer pays extra, cost_cents: what the provider charges the shop }
function fees(r, base) {
  const f = r.fee_fixed_cents || 0, p = (r.fee_percent || 0) / 100;
  if (!f && !p) return { fee_cents: 0, cost_cents: 0 };
  if (r.charge === 'customer') {
    const fee = Math.ceil((f + p * base) / (1 - p));
    return { fee_cents: fee, cost_cents: Math.round(f + p * (base + fee)) };
  }
  return { fee_cents: 0, cost_cents: Math.round(f + p * base) };
}
// every method of every provider, in the owner's order (method_order, then the provider order)
function allMethods(s) {
  const order = Array.isArray(s.payments && s.payments.order) ? s.payments.order : [];
  const provs = [...order.filter((x) => byId[x]).map(get), ...PROVIDERS.filter((p) => !order.includes(p.id))];
  const list = [];
  for (const p of provs) methodsOf(p).forEach((m, i) => list.push({ key: keyOf(p, m, i), provider: p, method: m, index: i }));
  const mo = Array.isArray(s.payments && s.payments.method_order) ? s.payments.method_order : [];
  const pos = (k) => { const i = mo.indexOf(k); return i < 0 ? Infinity : i; };
  return list.map((x, i) => ({ ...x, at: i })).sort((a, b) => (pos(a.key) - pos(b.key)) || (a.at - b.at));
}
// what checkout offers for an amount (or for any amount when base is undefined)
function available(s, base) {
  const out = [];
  for (const x of allMethods(s)) {
    if (!ready(s, x.provider.id)) continue;
    const r = rule(s, x.key, x.index);
    if (!r.enabled) continue;
    // split into its methods: the "all methods" page only when none of them is offered
    if (x.index === 0 && splits(s, x.provider) && methodsOf(x.provider).some((m, i) => i > 0 && rule(s, keyOf(x.provider, m, i), i).enabled)) continue;
    if (x.provider.offers && !x.provider.offers(cfgFor(s, x.provider.id, s.mode), x.method)) continue;
    if (base !== undefined && ((r.min_cents !== null && base < r.min_cents) || (r.max_cents !== null && r.max_cents > 0 && base > r.max_cents))) continue;
    const raw = (s.payments && s.payments[x.provider.id]) || {};
    const single = methodsOf(x.provider).length === 1 || x.index === 0;
    out.push({
      id: x.key, provider: x.provider.id, method: x.method.id,
      name: r.label || (x.index === 0 ? raw.label || x.provider.checkoutName || x.provider.name : x.method.name),
      methods: x.method.desc || (single ? x.provider.methods : ''), by: x.provider.publicName ? '' : x.provider.name,
      // logos of what the method takes (Kraken: every coin that can be paid with right now)
      icons: x.provider.icons ? x.provider.icons(cfgFor(s, x.provider.id, s.mode), x.method) : null,
      manual: !!x.provider.manual, fee: r.charge === 'customer' ? { fixed_cents: r.fee_fixed_cents, percent: r.fee_percent } : null,
      min_cents: r.min_cents, max_cents: r.max_cents,
    });
  }
  return out;
}
// the settings screen of the methods: every method of every provider, with its settings and whether it can be offered
function methodsView(s) {
  return allMethods(s).map((x) => ({
    key: x.key, provider: x.provider.id, provider_name: x.provider.name, method: x.method.id, name: x.method.name, desc: x.method.desc || '',
    primary: x.index === 0, provider_on: enabled(s, x.provider.id), ready: ready(s, x.provider.id), ...rule(s, x.key, x.index),
  }));
}
// saves { key: { enabled, label, fee_fixed_cents, fee_percent, charge, min_cents, max_cents } } and an optional order
function saveMethods(s, input, order) {
  const next = { ...s, payments: { ...(s.payments || {}) } };
  const methods = { ...(next.payments.methods || {}) };
  for (const [key, v] of Object.entries(input || {})) {
    const k = parseKey(key);
    if (!k || k.key !== key) throw ERR(400, `Unknown payment method ${key}`);
    if (v === null) { delete methods[key]; continue; }   // back to the default (a single method: as its provider's page)
    if (!v || typeof v !== 'object') continue;
    const cur = rule(next, key, k.index), out = { ...cur };
    if (v.enabled !== undefined) out.enabled = !!v.enabled;
    if (v.label !== undefined) out.label = String(v.label).trim().slice(0, 60);
    if (v.fee_fixed_cents !== undefined) {
      const n = Math.round(Number(v.fee_fixed_cents));
      if (!Number.isFinite(n) || n < 0 || n > 10000) throw ERR(400, 'The fixed fee is between € 0 and € 100');
      out.fee_fixed_cents = n;
    }
    if (v.fee_percent !== undefined) {
      const n = Number(String(v.fee_percent).replace(',', '.'));
      if (!Number.isFinite(n) || n < 0 || n > 20) throw ERR(400, 'The percentage is between 0 and 20');
      out.fee_percent = Math.round(n * 1000) / 1000;
    }
    if (v.charge !== undefined) out.charge = v.charge === 'customer' ? 'customer' : 'included';
    for (const f of ['min_cents', 'max_cents']) if (v[f] !== undefined) out[f] = intOrNull(v[f]);
    if (out.min_cents !== null && out.max_cents !== null && out.max_cents > 0 && out.max_cents < out.min_cents) throw ERR(400, 'The maximum order amount is below the minimum');
    methods[key] = out;
  }
  next.payments.methods = methods;
  if (Array.isArray(order)) next.payments.method_order = order.filter((k) => { const x = parseKey(k); return x && x.key === k; });
  return next;
}
// the method a checkout asked for: a key, or a provider id (its first method that is on)
function choose(s, wanted, base) {
  const offered = available(s, base);
  const w = String(wanted || '');
  return offered.find((o) => o.id === w) || offered.find((o) => o.provider === w) || null;
}
// the fees of a method for an amount
function feeFor(s, key, base) {
  const k = parseKey(key);
  if (!k) return { fee_cents: 0, cost_cents: 0 };
  return fees(rule(s, k.key, k.index), base);
}

// the settings screen: everything but the secrets
function view(s) {
  const order = Array.isArray(s.payments && s.payments.order) ? s.payments.order : [];
  const sorted = [...order.filter((x) => byId[x]).map(get), ...PROVIDERS.filter((p) => !order.includes(p.id))];
  return sorted.map((p) => {
    const raw = (s.payments && s.payments[p.id]) || {};
    const values = {}, stored = {};
    if (p.id === 'mollie') {
      for (const m of ['test', 'live']) { const k = security.decrypt(s[m + '_key']); stored[`${m}_key`] = k ? security.mask(k) : ''; }
    } else {
      for (const f of p.fields) {
        for (const k of f.mode ? ['test_' + f.name, 'live_' + f.name] : [f.name]) {
          if (f.secret) { const v = security.decrypt(raw[k] || ''); stored[k] = v ? security.mask(v) : ''; }
          else values[k] = raw[k] ?? f.default ?? '';
        }
      }
    }
    return { id: p.id, name: p.name, about: p.about, methods: p.methods, manual: !!p.manual, refunds: !!p.refund, enabled: enabled(s, p.id),
      ready_test: p.ready(cfgFor(s, p.id, 'test')), ready_live: p.ready(cfgFor(s, p.id, 'live')), label: raw.label || '',
      fields: p.id === 'mollie' ? [{ name: 'key', label: 'API key', secret: true, mode: true, placeholder: 'test_… / live_…' }] : p.fields.map(({ check, ...f }) => f),
      values, stored, webhook: p.webhookPath ? true : false, setup: p.setup || '', method_count: methodsOf(p).length, extra: p.viewExtra ? p.viewExtra(raw) : null };
  });
}

// saves the posted settings of one provider: { enabled, label, test_<field>, live_<field>, <field> } ('-' clears a secret)
function save(s, id, input) {
  const p = get(id);
  if (!p) throw ERR(404, 'Unknown payment provider');
  const next = { ...s, payments: { ...(s.payments || {}) } };
  const cur = { ...(next.payments[id] || {}) };
  if (input.enabled !== undefined) cur.enabled = !!input.enabled;
  if (input.label !== undefined) cur.label = String(input.label).trim().slice(0, 60);
  if (id === 'mollie') {
    for (const m of ['test', 'live']) {
      const v = typeof input[`${m}_key`] === 'string' ? input[`${m}_key`].trim() : '';
      if (v === '-') next[`${m}_key`] = '';
      else if (v) {
        const kind = /^live_/.test(v) ? 'live' : /^test_/.test(v) ? 'test' : /^access_/.test(v) ? 'access' : null;
        if (kind !== m && kind !== 'access') throw ERR(400, `Mollie: the ${m} API key must start with "${m}_" (or use an "access_" token)`);
        next[`${m}_key`] = security.encrypt(v);
      }
    }
  } else {
    for (const f of p.fields) {
      for (const [k, mode] of f.mode ? [['test_' + f.name, 'test'], ['live_' + f.name, 'live']] : [[f.name, null]]) {
        if (input[k] === undefined) continue;
        let v = String(input[k]).trim();
        if (f.secret) {
          if (!v) continue;
          if (v === '-') { cur[k] = ''; continue; }
          if (f.check) { const bad = f.check(v, mode); if (bad) throw ERR(400, `${p.name}: ${bad}`); }
          cur[k] = security.encrypt(v.slice(0, 4000));
        } else {
          v = v.slice(0, f.max || 300);
          if (v && f.check) { const bad = f.check(v, mode); if (bad) throw ERR(400, `${p.name}: ${bad}`); }
          cur[k] = v;
        }
      }
    }
  }
  next.payments[id] = p.saveExtra ? p.saveExtra(input, cur) : cur;
  if (Array.isArray(input.order)) next.payments.order = input.order.filter((x) => byId[x]);
  return next;
}

// a status from a provider applied to an order: the next order status (or null: no change)
const TO_ORDER = { paid: 'paid', open: 'pending_payment', canceled: 'canceled', expired: 'expired', failed: 'failed', refunded: 'refunded' };

// a readable name of an order's payment method ("iDEAL · Mollie"), from the key stored at checkout
function label(key, provider) {
  const k = parseKey(key || provider);
  if (!k) return '';
  const name = k.provider.publicName || k.provider.name;
  return k.index === 0 ? name : `${k.method.name} · ${name}`;
}

module.exports = { PROVIDERS, get, cfgFor, enabled, ready, available, view, save, TO_ORDER,
  methodsOf, parseKey, rule, fees, feeFor, choose, methodsView, saveMethods, label, splits };
