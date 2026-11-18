'use strict';
// Payment providers of the webshop. Each provider (./mollie.js, ./stripe.js, ./paypal.js, ./skrill.js, ./bank.js):
//   id, name, about            label and a line for the shop owner
//   methods                    what customers can pay with (shown at checkout)
//   fields                     settings [{ name, label, secret, mode (one per test/live), placeholder, hint, check(v, mode) }]
//   manual                     true: no payment page (bank transfer); the shop owner marks the order as paid
//   create(ctx)                → { id, redirect } a payment for an order (ctx: order, cart, cfg, mode, urls, lang, description, site)
//   fetch(order, cfg)          → { id, status, method } the payment as the provider knows it, or null when it cannot be asked
//   refund(order, cfg, cents)  → { id, status } (absent: refunded in the provider's own dashboard)
//   webhook(raw, req, cfgFor)  → { by: 'payment_id' | 'number', value, payment? } the order the message is about
//                                (payment: a status the provider signed, used as is; otherwise the CMS asks the provider)
//   test(cfg, mode)            → a sentence: the credentials work
// Statuses: paid, open, canceled, expired, failed, refunded.
// Settings live in the 'shop' setting under payments.<id>; per-mode values are stored as test_<field> / live_<field>,
// secrets encrypted. Mollie keeps its keys where they always were (test_key / live_key) so older sites keep working.
const security = require('../../../core/security');

// listed one by one (not require('./' + id)): the production build bundles only what it can see
const PROVIDERS = [require('./mollie'), require('./stripe'), require('./paypal'), require('./skrill'), require('./bank')];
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
  return out;
}
const enabled = (s, id) => {
  const raw = (s.payments && s.payments[id]) || {};
  if (id === 'mollie') return raw.enabled !== false; // on by default: the shop always had Mollie
  return !!raw.enabled;
};
// on, and complete for the shop's current mode
const ready = (s, id) => enabled(s, id) && !!get(id) && get(id).ready(cfgFor(s, id, s.mode));

// what checkout offers, in the owner's order
function available(s) {
  const order = Array.isArray(s.payments && s.payments.order) ? s.payments.order : [];
  const ids = [...order.filter((x) => byId[x]), ...PROVIDERS.map((p) => p.id).filter((x) => !order.includes(x))];
  return ids.filter((id) => ready(s, id)).map((id) => {
    const p = get(id), raw = (s.payments && s.payments[id]) || {};
    return { id, name: raw.label || p.checkoutName || p.name, methods: raw.methods_text || p.methods, manual: !!p.manual };
  });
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
      values, stored, webhook: p.webhookPath ? true : false, setup: p.setup || '' };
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
  next.payments[id] = cur;
  if (Array.isArray(input.order)) next.payments.order = input.order.filter((x) => byId[x]);
  return next;
}

// a status from a provider applied to an order: the next order status (or null: no change)
const TO_ORDER = { paid: 'paid', open: 'pending_payment', canceled: 'canceled', expired: 'expired', failed: 'failed', refunded: 'refunded' };

module.exports = { PROVIDERS, get, cfgFor, enabled, ready, available, view, save, TO_ORDER };
