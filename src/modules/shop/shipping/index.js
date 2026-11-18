'use strict';
// Shipping connections of the webshop. Each connection (./sendcloud.js, ./myparcel.js, ./postnl.js, ./dhl.js):
//   id, name, about, carriers, setup     labels and help for the shop owner
//   multi                                 true: one account for several carriers
//   fields                                settings [{ name, label, secret, type (select|check), options, default, check(v) }]
//   ready(cfg)                            the settings are complete
//   test(cfg, { webhookUrl })             → a sentence: the connection works
//   points(cfg, q)                        → pick-up points near q { country, postal_code, number, street, city, limit }
//   create({ order, cfg, sender, weight, pt }) → { ref, parcel_ref, carrier, tracking_number, tracking_url, status, status_text, label }
//   label(ship, cfg)                      → the label PDF again (Buffer)
//   fetch(ship, cfg, order)               → { status, status_text, tracking_number?, tracking_url? }
//   cancel(ship, cfg)                     → { status, status_text } (absent: labels that are never handed over cost nothing)
//   webhook(raw, req, cfg)                → { by: 'ref' | 'parcel_ref', value } (null: not from the provider)
// Statuses: see ./common.js. Settings live in the 'shop' setting under shipping; secrets are encrypted.
const security = require('../../../core/security');
const common = require('./common');

// listed one by one (not require('./' + id)): the production build bundles only what it can see
const PROVIDERS = [require('./sendcloud'), require('./myparcel'), require('./postnl'), require('./dhl')];
const byId = Object.fromEntries(PROVIDERS.map((p) => [p.id, p]));
const get = (id) => byId[id] || null;
const ERR = (status, message) => Object.assign(new Error(message), { status });

const DEFAULTS = { providers: {}, label_provider: '', points: false, points_provider: '', points_cents: null, points_label: '', weight_grams: 1000, ship_status: true,
  sender: { name: '', company: '', street: '', postal_code: '', city: '', country: 'NL', phone: '', email: '' } };
const conf = (s) => ({ ...DEFAULTS, ...((s && s.shipping) || {}), sender: { ...DEFAULTS.sender, ...(((s && s.shipping) || {}).sender || {}) } });

function cfgFor(s, id) {
  const p = get(id);
  if (!p) return {};
  const raw = conf(s).providers[id] || {};
  const out = {};
  for (const f of p.fields) out[f.name] = f.secret ? security.decrypt(raw[f.name] || '') : (raw[f.name] ?? f.default ?? '');
  return out;
}
const enabled = (s, id) => !!(conf(s).providers[id] || {}).enabled;
const ready = (s, id) => !!get(id) && enabled(s, id) && get(id).ready(cfgFor(s, id));
const readyIds = (s) => PROVIDERS.map((p) => p.id).filter((id) => ready(s, id));

// the connection that makes labels: the owner's choice, else the first one that is ready
function labelProvider(s) {
  const c = conf(s);
  if (c.label_provider && ready(s, c.label_provider)) return get(c.label_provider);
  const id = readyIds(s)[0];
  return id ? get(id) : null;
}
// the connection that gives pick-up points (only when the owner switched them on)
function pointsProvider(s) {
  const c = conf(s);
  if (!c.points) return null;
  const id = c.points_provider && ready(s, c.points_provider) && get(c.points_provider).points ? c.points_provider : readyIds(s).find((x) => get(x).points);
  return id ? get(id) : null;
}

function view(s) {
  const c = conf(s);
  return {
    label_provider: c.label_provider, points: !!c.points, points_provider: c.points_provider, points_cents: c.points_cents, points_label: c.points_label,
    weight_grams: c.weight_grams, sender: c.sender, ship_status: c.ship_status !== false,
    active_label: (labelProvider(s) || {}).id || '', active_points: (pointsProvider(s) || {}).id || '',
    providers: PROVIDERS.map((p) => {
      const raw = c.providers[p.id] || {};
      const values = {}, stored = {};
      for (const f of p.fields) {
        if (f.secret) { const v = security.decrypt(raw[f.name] || ''); stored[f.name] = v ? security.mask(v) : ''; }
        else values[f.name] = raw[f.name] ?? f.default ?? '';
      }
      return { id: p.id, name: p.name, about: p.about, carriers: p.carriers, setup: p.setup, multi: !!p.multi, enabled: !!raw.enabled, ready: p.ready(cfgFor(s, p.id)),
        points: !!p.points, webhook: !!p.webhook, cancels: !!p.cancels, fields: p.fields.map(({ check, ...f }) => f), values, stored };
    }),
  };
}

const COUNTRY = /^[A-Z]{2}$/;
// saves { provider: { id, enabled, <field> } } and/or the general shipping settings ('-' clears a secret)
function save(s, input) {
  const c = conf(s);
  const next = { ...c, providers: { ...c.providers }, sender: { ...c.sender } };
  if (input.provider && typeof input.provider === 'object') {
    const p = get(String(input.provider.id));
    if (!p) throw ERR(404, 'Unknown shipping connection');
    const cur = { ...(next.providers[p.id] || {}) };
    const inp = input.provider;
    if (inp.enabled !== undefined) cur.enabled = !!inp.enabled;
    for (const f of p.fields) {
      if (inp[f.name] === undefined) continue;
      let v = f.type === 'check' ? (inp[f.name] === true || inp[f.name] === 'true' ? 'true' : '') : String(inp[f.name]).trim();
      if (f.secret) {
        if (!v) continue;
        if (v === '-') { cur[f.name] = ''; continue; }
        cur[f.name] = security.encrypt(v.slice(0, 2000));
        continue;
      }
      if (f.type === 'select' && v && !f.options.some((o) => o[0] === v)) throw ERR(400, `${p.name}: choose one of the options`);
      v = v.slice(0, 200);
      if (v && f.check) { const bad = f.check(v); if (bad) throw ERR(400, `${p.name}: ${bad}`); }
      cur[f.name] = v;
    }
    next.providers[p.id] = cur;
  }
  if (input.label_provider !== undefined) next.label_provider = byId[input.label_provider] ? input.label_provider : '';
  if (input.points_provider !== undefined) next.points_provider = byId[input.points_provider] && byId[input.points_provider].points ? input.points_provider : '';
  if (input.points !== undefined) next.points = !!input.points;
  if (input.ship_status !== undefined) next.ship_status = !!input.ship_status;
  if (input.points_label !== undefined) next.points_label = String(input.points_label).trim().slice(0, 80);
  if (input.points_cents !== undefined) next.points_cents = input.points_cents === null || input.points_cents === '' ? null : Math.max(0, Math.round(+input.points_cents || 0));
  if (input.weight_grams !== undefined) {
    const w = Math.round(+input.weight_grams);
    if (!Number.isFinite(w) || w < 1 || w > 70000) throw ERR(400, 'Weight: a number of grams between 1 and 70000');
    next.weight_grams = w;
  }
  if (input.sender && typeof input.sender === 'object') {
    for (const k of Object.keys(DEFAULTS.sender)) if (input.sender[k] !== undefined) next.sender[k] = String(input.sender[k]).trim().slice(0, 120);
    next.sender.country = (next.sender.country || 'NL').toUpperCase();
    if (!COUNTRY.test(next.sender.country)) throw ERR(400, 'Sender country: a two-letter code such as NL');
    if (next.sender.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.sender.email)) throw ERR(400, 'Sender email: enter a valid email address');
  }
  return { ...s, shipping: next };
}

// the carriers whose points customers see, for the checkout ("PostNL, DHL")
const NAMES = { postnl: 'PostNL', dhl: 'DHL', dhlforyou: 'DHL', dpd: 'DPD', ups: 'UPS', gls: 'GLS', bpost: 'bpost' };
function pointCarriers(s) {
  const p = pointsProvider(s);
  if (!p) return '';
  const cfg = cfgFor(s, p.id);
  const list = p.id === 'sendcloud' ? String(cfg.point_carriers || 'postnl, dhl').split(/[\s,;]+/).filter(Boolean) : p.id === 'myparcel' ? [cfg.carrier || 'postnl'] : [p.id];
  return [...new Set(list.map((c) => NAMES[c.toLowerCase()] || c))].join(', ');
}
// the order's weight: the products' weights, or the default weight
function weight(order, s, d) {
  const c = conf(s);
  let g = 0, unknown = false;
  for (const l of order.items || []) {
    const p = d.prepare('SELECT weight_grams FROM products WHERE id = ?').get(l.id);
    if (p && p.weight_grams) g += p.weight_grams * l.qty; else unknown = true;
  }
  return Math.max(1, unknown && !g ? c.weight_grams : g || c.weight_grams);
}

// the sender: the shipping settings, filled up from the site's own details
function sender(s, site) {
  const c = conf(s).sender;
  return { ...c, name: c.name || c.company || (site && site.name) || '', company: c.company || (site && site.name) || '', email: c.email || (site && site.email) || '', phone: c.phone || (site && site.phone) || '' };
}
const senderReady = (snd) => !!(snd.street && snd.postal_code && snd.city && (snd.name || snd.company));

module.exports = { PROVIDERS, get, cfgFor, enabled, ready, readyIds, labelProvider, pointsProvider, pointCarriers, view, save, conf, weight, sender, senderReady, ...common };
