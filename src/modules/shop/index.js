'use strict';
// Webshop module: products, cart, a step-by-step checkout, orders, customer accounts and payments through
// Mollie, Stripe, PayPal, Skrill or bank transfer (./payments), and shipping labels, track & trace and pick-up points
// through Sendcloud, MyParcel, PostNL or DHL (./shipping, ./shipments.js).
const crypto = require('crypto');
const captcha = require('../../core/captcha');   // Integrations → Captcha (1.15.1)
const express = require('express');
const blocks = require('../../core/blocks');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const security = require('../../core/security');
const ui = require('../../core/ui-i18n');
const pay = require('./payments');
const customers = require('./customers');
const ship = require('./shipping');
const local = require('./local');
const addr = require('./address-formats');
const lookup = require('./address-lookup');
const world = require('./countries');
const V = require('./variants');          // products with variants: sizes, colours (10 Dec 2026)
const catalog = require('./catalog');     // cards, the product page and the buy form (10 Dec 2026)
const { icon } = require('./icons');
const seo = require('./seo');             // webshop SEO: titles, canonical addresses, structured data, sitemap, feed (10 Dec 2026)
const fx = require('./payments/fx-rates');   // prices in other currencies (15 Dec 2026)
const CT = require('./categories');       // categories as a tree: Clothing › Hoodies (15 Dec 2026)
const TR = require('./translate');        // product texts per language, translated by Claude (15 Dec 2026)

const err = (status, message) => Object.assign(new Error(message), { status });
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'product';

const DEFAULTS = {
  checkout_enabled: true, mode: 'test', currency: 'EUR', test_key: '', live_key: '',
  shipping_cents: 495, free_shipping_from_cents: 5000, order_prefix: 'HW', public_url: '',
  locale: 'nl_NL', description: 'Order {number}', methods: [], terms_url: '',
  // the countries the shop delivers to: a list of ISO codes ('NL,BE,DE'), or '*' for every country in the world, and the
  // shop's own country, first in the country select at checkout (empty: the first of the list) (10 Dec 2026)
  countries: 'NL,BE,DE', country_default: '',
  pickup: false, pickup_label: '', pickup_address: '', pickup_note: '',
  accounts: true, guest_checkout: true,
  // false: no products, cart or customer accounts on the site; payments of the site's own module (./module-pay.js),
  // the order pages and the admin keep working (TheorieDelft sells through its own pages, 10 Dec 2026)
  storefront: true,
  payments: {},
  // local selling (./local.js): opening hours, delivery areas, minimum age, address lookup
  hours: null, order_hours_only: false, closed_message: '',
  areas: [], areas_only: false, map_box: '',
  min_age: 0, age_gate: true, age_text: '',
  address_lookup: false, phone_required: false,
  // address suggestions worldwide at checkout (./address-lookup.js): '' | photon | geoapify | google | mapbox
  address_provider: '', address_key: '',
  // ordering ahead (./local.js slots): customers choose a pick-up or delivery time within the opening hours; while the
  // shop is closed they can still order, for a later time
  order_ahead: false, ahead_days: 3, ahead_step: 15, ahead_lead: 30, ahead_last: 0,
  // discount for large orders: [{ min: quantity, percent }]; counted over the products of discount_categories
  // (comma separated; empty: all products), taken off the unit prices so every payment provider gets the same total
  volume_discounts: [], discount_categories: '', discount_label: '',
  // prices in other currencies for visitors (./payments/fx-rates.js): off by default; display only, orders stay in `currency`
  display_currency: { enabled: false, fiat: fx.MAJORS.slice(), crypto: false },
  // every colour of a product as a product of its own in the shop's lists (cards, counts, sorting; 15 Dec 2026): on;
  // off, one card per product with colour swatches
  colour_cards: true,
  // (15 Dec 2026) the options whose every value is a product of its own (catalog.splitOn): a phone case per phone, a
  // hoodie per colour; sizes never. Colour follows colour_cards (both kept in step when saved)
  split_options: ['Colour', 'Model'],
};
function settings() { return { ...DEFAULTS, ...(db.getSetting('shop', {}) || {}) }; }
// checks other modules add to the checkout before an order is made (dropshipping: can the supplier ship to this address?):
// async ({ customer, lines, delivery, s, T }) → nothing, or throw an error with status 400 and a message for the customer
const CHECKOUT_CHECKS = [];
const addCheckoutCheck = (fn) => { if (typeof fn === 'function' && !CHECKOUT_CHECKS.includes(fn)) CHECKOUT_CHECKS.push(fn); };
// where a cart can be shipped (10 Dec 2026): other modules tell which of the shop's countries the products of a cart
// cannot go to (dropshipping: the supplier's own shipping), so the checkout offers only countries it can deliver to.
// async ({ items, countries, want, s }) → null, or { blocked: [codes], only: [codes] | null, checking: bool }
const SHIP_FILTERS = [];
const addShipFilter = (fn) => { if (typeof fn === 'function' && !SHIP_FILTERS.includes(fn)) SHIP_FILTERS.push(fn); };
// the countries the shop delivers to, its own country first: the chosen default country, else the first of the list,
// else (every country, '*') the sender's country of the shipping settings (10 Dec 2026)
const countryList = (s) => {
  const raw = String(s.countries || 'NL').trim();
  const list = raw === '*' ? world.CODES.slice() : [...new Set(raw.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))];
  const home = String(s.country_default || (raw === '*' ? (((s.shipping || {}).sender || {}).country || 'NL') : '')).toUpperCase();
  return home && list.includes(home) ? [home, ...list.filter((c) => c !== home)] : list;
};
const accountsOn = (s) => s.accounts !== false;
// "now" for the opening hours; tests fix it with HEMWEB_TEST_NOW (only under NODE_ENV=test)
const now = () => (process.env.NODE_ENV === 'test' && process.env.HEMWEB_TEST_NOW ? new Date(process.env.HEMWEB_TEST_NOW) : new Date());
// the shop's own ordering hours, or else the site's opening hours (Settings → Opening hours)
const hoursOf = (s) => (s.hours && (local.hasHours(s.hours) || (s.hours.exceptions || []).length) ? s.hours : (db.getSetting('site', {}) || {}).opening || s.hours);
const hoursState = (s = settings()) => local.openState(hoursOf(s), now());
const siteLang = () => (db.getSetting('site', {}) || {}).language || 'en';
// may customers order right now? → { open, message, next }
const aheadOpts = (s) => ({ days: s.ahead_days, step: s.ahead_step, lead: s.ahead_lead, last: s.ahead_last });
const slotsOf = (s) => (s.order_ahead ? local.slots(hoursOf(s), now(), aheadOpts(s)) : []);
function orderWindow(s = settings(), lang = siteLang()) {
  const st = hoursState(s);
  const T = (x, ...a) => ui.t(lang, x, ...a);
  // closed, but customers may order for later: they have to choose a time
  if (s.order_ahead && st.configured && !st.open && slotsOf(s).length) {
    const when = local.nextLabel(st.next, lang);
    return { open: true, later: true, message: when ? T('We are closed right now. Choose a time from {} to pick up or have your order delivered.', when) : T('We are closed right now. Choose a time to pick up or have your order delivered.'), next: st.next, state: st };
  }
  if (!s.order_hours_only || !st.configured || st.open) return { open: true, message: '', state: st };
  const when = local.nextLabel(st.next, lang);
  const message = s.closed_message || (when ? T('We are closed right now. You can order again {}.', when) : T('We are closed right now.'));
  return { open: false, message, next: st.next, state: st };
}

const ORDER_STATUSES = ['pending_payment', 'paid', 'processing', 'shipped', 'completed', 'canceled', 'expired', 'failed', 'refunded'];
const PAID = ['paid', 'processing', 'shipped', 'completed'];

function productRow(p) { return p && { ...p, active: !!p.active, featured: !!p.featured, price: p.price_cents / 100, url: '/product/' + p.slug, group_key: p.group_key || '', options: V.readOptions(p), images: V.readImages(p) }; }
function loadOrder(where, v) {
  const o = db.get().prepare(`SELECT * FROM orders WHERE ${where} = ?`).get(v);
  return o && { ...o, customer: db.json.parse(o.customer, {}), items: db.json.parse(o.items, []), payment_provider: o.payment_provider || (o.payment_id ? 'mollie' : null), point: db.json.parse(o.pickup_point, null) };
}
function event(orderId, type, message) { db.get().prepare('INSERT INTO order_events (order_id, type, message) VALUES (?,?,?)').run(orderId, type, String(message).slice(0, 500)); }

// Totals are always computed server side from current product prices. delivery: 'ship' (default), 'point' (a carrier's
// pick-up point) or 'pickup' (at the shop). method: the payment method chosen (its key); when the owner lets customers
// pay the provider's fee, it is added as payment costs. method_fees: those costs for every method on offer.
function priceCart(items, s = settings(), { delivery = 'ship', method } = {}) {
  const d = db.get();
  const lines = [];
  for (const it of (Array.isArray(items) ? items : []).slice(0, 50)) {
    const qty = Math.max(1, Math.min(99, parseInt(it.qty, 10) || 1));
    const p = d.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(+it.id);
    if (!p) continue;
    if (p.stock !== null && p.stock < qty) throw err(409, `Only ${p.stock} × "${p.name}" in stock`);
    // a deposit (on bottles, crates, cans) is charged on top and follows the product's VAT rate
    const dep = (p.deposit_cents || 0) * qty;
    const vat = Math.round(p.price_cents * qty + dep - (p.price_cents * qty + dep) / (1 + p.vat_rate / 100));
    lines.push({ id: p.id, name: V.lineName(p), slug: p.slug, options: V.readOptions(p), image: p.image, qty, unit_cents: p.price_cents, total_cents: p.price_cents * qty, vat_rate: p.vat_rate, vat_cents: vat, stock: p.stock,
      deposit_cents: p.deposit_cents || 0, deposit_total_cents: dep, units: p.units || null, unit_label: p.unit_label || '', compare_cents: p.compare_cents > p.price_cents ? p.compare_cents : null, category: p.category || '' });
  }
  // a discount for large orders, taken off every unit price (so lines, totals and the payment providers agree)
  const vd = volumeDiscount(lines, s);
  if (vd.percent) for (const l of lines) {
    const unit = Math.round(l.unit_cents * (100 - vd.percent) / 100);
    l.list_cents = l.unit_cents; l.unit_cents = unit; l.total_cents = unit * l.qty;
    l.vat_cents = Math.round(l.total_cents + l.deposit_total_cents - (l.total_cents + l.deposit_total_cents) / (1 + l.vat_rate / 100));
  }
  for (const l of lines) delete l.category;
  const subtotal = lines.reduce((a, l) => a + l.total_cents, 0);
  const deposit = lines.reduce((a, l) => a + l.deposit_total_cents, 0);
  const pickup = delivery === 'pickup' && s.pickup;
  const point = !pickup && delivery === 'point' && !!ship.pointsProvider(s);
  const free = !!(s.free_shipping_from_cents && subtotal >= s.free_shipping_from_cents);
  const pc = ship.conf(s).points_cents;
  const shipping = !lines.length || pickup || free ? 0 : point ? (pc === null || pc === undefined ? s.shipping_cents : pc) : s.shipping_cents;
  const base = subtotal + deposit + shipping;
  const offered = lines.length ? pay.available(s, base) : [];
  const chosen = method ? pay.choose(s, method, base) : null;
  const f = chosen ? pay.feeFor(s, chosen.id, base) : { fee_cents: 0, cost_cents: 0 };
  // payment costs follow the standard VAT rate, like shipping
  const vat = lines.reduce((a, l) => a + l.vat_cents, 0) + Math.round(shipping - shipping / 1.21) + Math.round(f.fee_cents - f.fee_cents / 1.21);
  return { lines, subtotal_cents: subtotal, deposit_cents: deposit, shipping_cents: shipping, vat_cents: vat, total_cents: base + f.fee_cents, currency: s.currency,
    discount_cents: vd.percent ? lines.reduce((a, l) => a + (l.list_cents - l.unit_cents) * l.qty, 0) : 0, discount_percent: vd.percent, discount_label: vd.percent ? vd.label : '', discount_next: vd.next,
    payment_fee_cents: f.fee_cents, payment_cost_cents: f.cost_cents, payment_method: chosen ? chosen.id : null,
    method_fees: Object.fromEntries(offered.map((o) => [o.id, pay.feeFor(s, o.id, base).fee_cents])), methods_offered: offered.map((o) => o.id),
    delivery: pickup ? 'pickup' : point ? 'point' : 'ship', free_shipping_from_cents: s.free_shipping_from_cents || 0,
    to_free_cents: !pickup && s.free_shipping_from_cents && !free ? s.free_shipping_from_cents - subtotal : 0 };
}

// the tier of the volume discount for these lines -> { percent, label, count, next: { min, percent, missing } | null }
function volumeDiscount(lines, s = settings()) {
  const tiers = (Array.isArray(s.volume_discounts) ? s.volume_discounts : []).map((t) => ({ min: Math.max(1, parseInt(t.min, 10) || 0), percent: Math.max(0, Math.min(90, +t.percent || 0)) }))
    .filter((t) => t.min > 1 && t.percent > 0).sort((a, b) => a.min - b.min);
  if (!tiers.length) return { percent: 0, label: '', count: 0, next: null };
  // a main category counts the categories under it (Clothing: its hoodies and T-shirts too, 15 Dec 2026)
  const cats = [...new Set(String(s.discount_categories || '').split(',').map((c) => c.trim()).filter(Boolean).flatMap((c) => { try { return CT.namesUnder(c); } catch { return [c]; } }).map((c) => c.toLowerCase()))];
  const count = lines.filter((l) => !cats.length || cats.includes(String(l.category || '').toLowerCase())).reduce((a, l) => a + l.qty, 0);
  const hit = tiers.filter((t) => count >= t.min).pop();
  const up = tiers.find((t) => count < t.min);
  const percent = hit ? hit.percent : 0;
  return { percent, count, label: percent ? String(s.discount_label || 'Discount {}%').replace('{}', String(percent).replace('.', ',')) : '', next: up ? { min: up.min, percent: up.percent, missing: up.min - count } : null };
}

function baseUrl(req) {
  const s = settings();
  return (s.public_url || (db.getSetting('site', {}) || {}).public_url || config.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}
const isPublic = (url) => /^https:\/\//.test(url) && !/localhost|127\.0\.0\.1|\.local\b/.test(url);

// Applies a provider's payment status ({ id, status: paid|open|canceled|expired|failed|refunded, method }) to an order.
function applyPayment(order, payment, io) {
  const d = db.get();
  let next = pay.TO_ORDER[payment.status] || order.status;
  // Never move an order backwards once it is being fulfilled
  if (['processing', 'shipped', 'completed', 'refunded'].includes(order.status) && next !== 'refunded') return loadOrder('id', order.id);
  if (next === 'pending_payment' && order.status !== 'pending_payment') return order;
  if (next === order.status) return order;
  const name = (pay.get(order.payment_provider) || {}).name || 'Payment';
  if (next === 'refunded') {
    const left = order.total_cents - (order.refunded_cents || 0);
    if (left > 0) return recordRefund(order, { cents: left, via: 'provider', ref: payment.id || '', status: 'refunded', note: `Refunded in the ${name} dashboard` }, io).order;
    return order;
  }
  // a module's payment (./module-pay.js) has nothing to ship: once paid it is completed (10 Dec 2026)
  const status = next === 'paid' && order.source ? 'completed' : next;
  d.transaction(() => {
    d.prepare(`UPDATE orders SET status = ?, payment_method = COALESCE(NULLIF(?, ''), payment_method), paid_at = CASE WHEN ? = 'paid' THEN datetime('now') ELSE paid_at END, updated_at = datetime('now') WHERE id = ?`).run(status, payment.method || '', next, order.id);
    event(order.id, 'payment', `${name} payment ${payment.id || ''} is ${payment.status}`.replace('  ', ' '));
    if (next === 'paid' && !order.stock_applied) {
      for (const l of order.items) {
        const r = d.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock IS NOT NULL').run(l.qty, l.id);
        if (r.changes) d.prepare('UPDATE products SET stock = 0 WHERE id = ? AND stock < 0').run(l.id);
      }
      d.prepare('UPDATE orders SET stock_applied = 1 WHERE id = ?').run(order.id);
    }
  })();
  const updated = loadOrder('id', order.id);
  if (io) io.to('admins').emit('order:updated', { id: order.id, number: order.number, status, total_cents: order.total_cents });
  if (next === 'paid') {
    // the shop's order mails; a module's payment: the module mails its own receipt
    if (!updated.source) sendOrderMails(updated).catch(e => console.error('[shop] mail', e.message));
    require('../notifications').send({ type: 'orders', title: 'New paid order {}', args: [updated.number], body: `${(updated.customer && updated.customer.name) || ''} · ${blocks.helpers.money(updated.total_cents, updated.currency)}`, link: '#/orders/' + updated.id });
    // other modules act on paid orders (dropshipping sends the order on to its suppliers)
    try { require('../../core/events').emit('order:paid', updated); } catch (e) { console.error('[shop] order:paid', e.message); }
  }
  if (updated.source) modulePay.changed(updated, modulePay.kindOf(next));
  return updated;
}

// Records a refund on an order: { cents, via: 'provider' | 'manual', ref, status, note, by, notify }. Keeps the refunded
// total, sets the order to refunded once all of it went back, and mails the customer (order_refunded) unless notify is false.
// origin 'module': made by the order's module itself (./module-pay.js), which then is not told about it again.
function recordRefund(order, { cents, via = 'manual', ref = '', status = '', note = '', by = '', notify = true, origin = '' }, io) {
  const d = db.get();
  const amount = Math.max(1, Math.min(Math.round(cents), order.total_cents - (order.refunded_cents || 0)));
  const p = pay.get(order.payment_provider);
  let id = null;
  d.transaction(() => {
    id = Number(d.prepare('INSERT INTO order_refunds (order_id, amount_cents, via, provider, ref, status, note, by_user) VALUES (?,?,?,?,?,?,?,?)')
      .run(order.id, amount, via, order.payment_provider || null, String(ref || '').slice(0, 120), String(status || '').slice(0, 40), String(note || '').slice(0, 500), String(by || '').slice(0, 120)).lastInsertRowid);
    d.prepare("UPDATE orders SET refunded_cents = refunded_cents + ?, status = CASE WHEN refunded_cents + ? >= total_cents THEN 'refunded' ELSE status END, updated_at = datetime('now') WHERE id = ?").run(amount, amount, order.id);
  })();
  const name = (p && p.name) || 'payment';
  event(order.id, 'refund', `${blocks.helpers.money(amount, order.currency)} refunded ${via === 'provider' ? 'through ' + name + (ref ? ' (' + ref + ')' : '') : 'by hand'}${by ? ' by ' + by : ''}${note ? ': ' + note : ''}`);
  const updated = loadOrder('id', order.id);
  if (io) io.to('admins').emit('order:updated', { id: order.id, number: order.number, status: updated.status });
  if (notify) sendRefundMail(updated, amount, note).catch((e) => console.error('[shop] mail', e.message));
  // a module's payment: the module hears of a refund made in the admin or at the provider (10 Dec 2026)
  if (updated.source && origin !== 'module') modulePay.changed(updated, 'refund');
  return { order: updated, amount, id };
}
async function sendRefundMail(o, cents, note) {
  const h = blocks.helpers;
  const vars = { ...orderMailVars(o), refund: { amount: h.money(cents, o.currency), total_refunded: h.money(o.refunded_cents, o.currency), full: o.refunded_cents >= o.total_cents ? 'yes' : '',
    note: note || '', method: pay.label(o.payment_option, o.payment_provider) || 'your payment' } };
  const r = await require('../mail').send('order_refunded', o.customer.email, vars);
  event(o.id, 'mail', `Refund notice to ${o.customer.email}: ${r.status}${r.error ? ' (' + r.error + ')' : ''}`);
}

// what the order page shows while a payment waits for the customer (Kraken: the coin, the amount, the address)
function payView(o) {
  const p = pay.get(o.payment_provider);
  if (!p || !p.view || !o.payment_id || o.status !== 'pending_payment') return null;
  try { return p.view(o, pay.cfgFor(settings(), p.id, o.payment_mode)); } catch (e) { console.warn(`[shop] ${p.name}: ${e.message}`); return null; }
}

// asks the order's provider for the payment and applies it (quietly: the provider may be unreachable)
async function refresh(order, io, { loud = false } = {}) {
  const p = pay.get(order.payment_provider);
  if (!p || !p.fetch || !order.payment_id) return order;
  try {
    const r = await p.fetch(order, pay.cfgFor(settings(), p.id, order.payment_mode));
    return r ? applyPayment(order, r, io) : order;
  } catch (e) { if (loud) throw e; console.warn(`[shop] ${p.name}: ${e.message}`); return order; }
}

function orderMailVars(o) {
  const h = blocks.helpers;
  const base = (settings().public_url || (db.getSetting('site', {}) || {}).public_url || config.SITE_URL || `http://localhost:${config.PORT}`).replace(/\/$/, '');
  return {
    customer: o.customer,
    order: { number: o.number, status: o.status, url: `${base}/order/${o.token}`, total: h.money(o.total_cents, o.currency), shipping: o.shipping_cents ? h.money(o.shipping_cents, o.currency) : 'Included', deposit: o.deposit_cents ? h.money(o.deposit_cents, o.currency) : '',
      payment_fee: o.payment_fee_cents ? h.money(o.payment_fee_cents, o.currency) : '', payment: pay.label(o.payment_option, o.payment_provider),
      vat: h.money(o.vat_cents, o.currency), items: o.items.map(l => ({ qty: l.qty, name: l.name, total: h.money(l.total_cents, o.currency) })) },
    point: o.point ? { name: o.point.name, address: `${o.point.street} ${o.point.number}, ${o.point.postal_code} ${o.point.city}`.trim() } : null,
    admin_url: `${base}/admin/#/orders/${o.id}`,
  };
}
async function sendOrderMails(o) {
  const mail = require('../mail');
  const vars = orderMailVars(o);
  const r = await mail.send('order_paid', o.customer.email, vars);
  event(o.id, 'mail', `Confirmation to ${o.customer.email}: ${r.status}${r.error ? ' (' + r.error + ')' : ''}`);
  const ms = mail.settings();
  const owner = ms.admin_email || (db.getSetting('site', {}) || {}).email;
  if (owner) await mail.send('order_admin', owner, vars);
}
// bank transfer: the customer gets the account and the reference right away
async function sendTransferMail(o) {
  const mail = require('../mail');
  const ins = pay.get('bank').instructions(pay.cfgFor(settings(), 'bank', o.payment_mode), o);
  const vars = { ...orderMailVars(o), bank: { ...ins, amount: blocks.helpers.money(o.total_cents, o.currency) } };
  const r = await mail.send('order_bank_transfer', o.customer.email, vars);
  event(o.id, 'mail', `Payment instructions to ${o.customer.email}: ${r.status}${r.error ? ' (' + r.error + ')' : ''}`);
  const owner = mail.settings().admin_email || (db.getSetting('site', {}) || {}).email;
  if (owner) await mail.send('order_admin', owner, vars);
}

const STATUS_COPY = {
  pending_payment: ['Waiting for payment', 'We have not received your payment yet. If you just paid, this page updates by itself.'],
  paid: ['Thank you, your order is paid', 'We have received your payment and will start on your order right away.'],
  processing: ['Your order is being prepared', 'We are preparing your order.'],
  shipped: ['Your order is on its way', 'Your order has been shipped.'],
  completed: ['Order completed', 'Thank you for your order.'],
  canceled: ['Payment cancelled', 'The payment was cancelled. Your cart is still saved, you can try again.'],
  expired: ['Payment expired', 'The payment expired. You can place the order again.'],
  failed: ['Payment failed', 'The payment did not go through. You can try again.'],
  refunded: ['Order refunded', 'This order has been refunded.'],
};

// "€ 1,87 per bottle · + € 3,90 deposit" under a price (units: bottles in a crate; unit_label: "bottle")
function unitLine(p, h, t) {
  const bits = [];
  if (p.units > 1) bits.push(t('{} per {}', h.money(Math.round(p.price_cents / p.units)), h.esc(t(p.unit_label || 'item'))));
  if (p.deposit_cents > 0) bits.push(t('+ {} deposit', h.money(p.deposit_cents)));
  return bits.length ? `<small class="price-unit">${bits.join(' · ')}</small>` : '';
}
// payments for a site's own module (TheorieDelft's courses and e-books): ./module-pay.js (10 Dec 2026)
const modulePay = require('./module-pay')({ settings, loadOrder, event, applyPayment, refresh, recordRefund, siteLang,
  base: () => (settings().public_url || (db.getSetting('site', {}) || {}).public_url || config.SITE_URL || `http://localhost:${config.PORT}`).replace(/\/$/, '') });

const CATALOG_SORTS = { manual: 'sort, id', newest: 'id DESC', price_asc: 'price_cents, id', price_desc: 'price_cents DESC, id', name: 'name COLLATE NOCASE, id', sale: 'CASE WHEN compare_cents > price_cents THEN 0 ELSE 1 END, (1.0 * price_cents / compare_cents), sort, id' };

module.exports = {
  id: 'shop', name: 'Webshop', version: '1.2.0',
  // the Dutch for the texts of the product page, the buy dialog and the shop's icons, and of the webshop SEO (the
  // product editor's search section, the SEO settings, the shop page per category) (10 Dec 2026), next to
  // src/i18n/nl.json (which goes first): core/modules.js gives every module's `strings` to core/ui-i18n.js
  strings: { nl: { ...require('./i18n-shop-ux.nl.json'), ...require('./i18n-shop-seo.nl.json'), ...require('./i18n-shop-catalog.nl.json') } },   // + the category tree and translations (15 Dec 2026)
  // what this shop can do, for site modules that work with older CMS versions too (pepecoin.be's merch section):
  // 'buy-dialog' ([data-buy] buttons open the buy dialog), 'product-lang' (/<lang>/product/<slug>), 'variants'
  features: ['buy-dialog', 'product-lang', 'variants'],
  description: 'Products, a step-by-step checkout, orders and customer accounts, with Mollie, Stripe, PayPal, Skrill, Tikkie, Rabo Smart Pay, ING Checkout, Revolut, bunq or bank transfer, payment methods with their own fees and a finance overview.',
  permissions: { 'shop.products': 'Manage products', 'shop.orders': 'View and handle orders', 'shop.settings': 'Change shop and payment settings', 'shop.customers': 'View and manage customer accounts' },
  admin: [
    { id: 'orders', label: 'Orders', icon: 'cart', perm: 'shop.orders', order: 40 },
    { id: 'products', label: 'Products', icon: 'box', perm: 'shop.products', order: 41 },
    { id: 'shop-categories', label: 'Categories', icon: 'list', perm: 'shop.products', order: 41 },
    { id: 'customers', label: 'Customers', icon: 'users', perm: 'shop.customers', order: 42 },
    { id: 'payments', label: 'Payments', icon: 'euro', perm: 'shop.settings', order: 43 },
    { id: 'finance', label: 'Finance', icon: 'chart', perm: 'shop.orders', order: 43 },
    { id: 'shop-settings', label: 'Shop settings', icon: 'card', perm: 'shop.settings', order: 43 },
    { id: 'shop-local', label: 'Delivery & opening hours', icon: 'map', perm: 'shop.settings', order: 44 },
  ],
  // payment providers post their status messages from their own servers
  crossSiteAllowed: [/^\/shop-api\/pay\/[a-z]+\/webhook$/, /^\/shop-api\/ship\/[a-z]+\/webhook$/],
  migrations: [{
    id: 'shop_001_initial', version: '1.2.0', order: 10, description: 'Webshop: products, orders, order events',
    up(d) {
      d.exec(`
        CREATE TABLE products (
          id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, summary TEXT DEFAULT '', description TEXT DEFAULT '',
          price_cents INTEGER NOT NULL DEFAULT 0, vat_rate REAL NOT NULL DEFAULT 21, stock INTEGER, image TEXT DEFAULT '',
          active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE orders (
          id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE, status TEXT NOT NULL,
          customer TEXT NOT NULL, items TEXT NOT NULL, note TEXT DEFAULT '',
          subtotal_cents INTEGER NOT NULL, shipping_cents INTEGER NOT NULL, vat_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
          currency TEXT NOT NULL DEFAULT 'EUR', payment_id TEXT, payment_mode TEXT, stock_applied INTEGER NOT NULL DEFAULT 0,
          paid_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE INDEX orders_payment ON orders(payment_id);
        CREATE TABLE order_events (
          id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          type TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
      `);
      if (!d.prepare("SELECT 1 FROM roles WHERE name = 'Shop manager'").get())
        d.prepare('INSERT INTO roles (name, description, permissions) VALUES (?,?,?)')
          .run('Shop manager', 'Handles products and orders', JSON.stringify(['shop.products', 'shop.orders', 'media.manage', 'pages.view']));
    },
  }, {
    id: 'shop_002_product_options', version: '1.5.0', order: 10, description: 'Products: category, "was" price and featured flag',
    up(d) {
      d.exec(`ALTER TABLE products ADD COLUMN category TEXT NOT NULL DEFAULT '';
        ALTER TABLE products ADD COLUMN compare_cents INTEGER;
        ALTER TABLE products ADD COLUMN featured INTEGER NOT NULL DEFAULT 0;
        CREATE INDEX products_category ON products(category);`);
    },
  }, {
    id: 'shop_003_payments_accounts', version: '1.11.0', order: 10, description: 'Webshop: Stripe, PayPal, Skrill and bank transfer, pick-up, customer accounts',
    up(d) {
      d.exec(`
        CREATE TABLE customers (
          id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
          pass_hash TEXT NOT NULL DEFAULT '', pass_salt TEXT NOT NULL DEFAULT '', verified INTEGER NOT NULL DEFAULT 0,
          addresses TEXT NOT NULL DEFAULT '[]', marketing INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')), last_login_at TEXT);
        CREATE TABLE customer_identities (
          id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
          provider TEXT NOT NULL, subject TEXT NOT NULL, email TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(provider, subject));
        CREATE TABLE customer_sessions (
          id TEXT PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
          expires_at INTEGER NOT NULL, ip TEXT, ua TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE customer_tokens (
          id TEXT PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
          kind TEXT NOT NULL, expires_at INTEGER NOT NULL);
        ALTER TABLE orders ADD COLUMN payment_provider TEXT;
        ALTER TABLE orders ADD COLUMN payment_method TEXT;
        ALTER TABLE orders ADD COLUMN delivery TEXT NOT NULL DEFAULT 'ship';
        ALTER TABLE orders ADD COLUMN customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL;
        UPDATE orders SET payment_provider = 'mollie' WHERE payment_id IS NOT NULL;
        CREATE INDEX orders_customer ON orders(customer_id);
      `);
      for (const r of d.prepare('SELECT id, permissions FROM roles').all()) {
        const p = JSON.parse(r.permissions || '[]');
        if (p.includes('shop.orders') && !p.includes('shop.customers')) { p.push('shop.customers'); d.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(p), r.id); }
      }
    },
  }, {
    id: 'shop_004_shipping', version: '1.11.0', order: 11, description: 'Webshop: shipping labels, track & trace and pick-up points (Sendcloud, MyParcel, PostNL, DHL)',
    up(d) {
      d.exec(`
        ALTER TABLE products ADD COLUMN weight_grams INTEGER;
        ALTER TABLE orders ADD COLUMN pickup_point TEXT;
        CREATE TABLE shipments (
          id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, provider TEXT NOT NULL, carrier TEXT NOT NULL DEFAULT '',
          ref TEXT NOT NULL DEFAULT '', parcel_ref TEXT NOT NULL DEFAULT '', tracking_number TEXT NOT NULL DEFAULT '', tracking_url TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'created', status_text TEXT NOT NULL DEFAULT '', weight_grams INTEGER, label_file TEXT, sandbox INTEGER NOT NULL DEFAULT 0,
          checked_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE INDEX shipments_order ON shipments(order_id);
        CREATE INDEX shipments_ref ON shipments(provider, ref);
        CREATE INDEX shipments_parcel ON shipments(provider, parcel_ref);
      `);
    },
  }, {
    id: 'shop_005_local', version: '1.12.0', order: 12, description: 'Webshop: deposit, units per package and brand on products; deposit on orders',
    up(d) {
      d.exec(`
        ALTER TABLE products ADD COLUMN deposit_cents INTEGER;
        ALTER TABLE products ADD COLUMN units INTEGER;
        ALTER TABLE products ADD COLUMN unit_label TEXT NOT NULL DEFAULT '';
        ALTER TABLE products ADD COLUMN brand TEXT NOT NULL DEFAULT '';
        ALTER TABLE orders ADD COLUMN deposit_cents INTEGER NOT NULL DEFAULT 0;
      `);
    },
  }, {
    id: 'shop_006_payment_methods', version: '1.12.0', order: 13, description: 'Webshop: payment methods with their own fees, payment costs and refunds on orders, the finance overview',
    up(d) {
      d.exec(`
        ALTER TABLE orders ADD COLUMN payment_option TEXT;
        ALTER TABLE orders ADD COLUMN payment_fee_cents INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE orders ADD COLUMN payment_cost_cents INTEGER;
        ALTER TABLE orders ADD COLUMN payment_url TEXT;
        ALTER TABLE orders ADD COLUMN payment_tx TEXT;
        ALTER TABLE orders ADD COLUMN refunded_cents INTEGER NOT NULL DEFAULT 0;
        UPDATE orders SET payment_option = payment_provider WHERE payment_provider IS NOT NULL;
        UPDATE orders SET refunded_cents = total_cents WHERE status = 'refunded';
        CREATE INDEX orders_created ON orders(created_at);
        CREATE TABLE order_refunds (
          id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, amount_cents INTEGER NOT NULL,
          via TEXT NOT NULL DEFAULT 'manual', provider TEXT, ref TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
          notified INTEGER NOT NULL DEFAULT 0, by_user TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE INDEX order_refunds_order ON order_refunds(order_id);
      `);
    },
  }, {
    id: 'shop_007_order_ahead', version: '1.12.0', order: 14, description: 'Webshop: a chosen pick-up or delivery time on orders, and the volume discount',
    up(d) {
      d.exec(`
        ALTER TABLE orders ADD COLUMN wanted_at TEXT;
        ALTER TABLE orders ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0;
      `);
    },
  }, {
    id: 'shop_008_module_orders', version: '1.16.0', order: 15, description: 'Webshop: payments of a site’s own module (where an order comes from, its payment id and where the customer goes back to)',
    up(d) {
      d.exec(`
        ALTER TABLE orders ADD COLUMN source TEXT NOT NULL DEFAULT '';
        ALTER TABLE orders ADD COLUMN source_id TEXT NOT NULL DEFAULT '';
        ALTER TABLE orders ADD COLUMN source_meta TEXT NOT NULL DEFAULT '{}';
        ALTER TABLE orders ADD COLUMN return_url TEXT NOT NULL DEFAULT '';
        CREATE INDEX orders_source_id ON orders(source_id);
      `);
    },
  }, {
    // 10 Dec 2026: a product with variants (a T-shirt in black and white, each in S … 3XL) is one product to the
    // customer: its variants share a group_key, options says what differs ({"Colour":"Black","Size":"M"}), images are
    // more photos. Products made before are products on their own; dropshipped ones are grouped by dropship_003.
    id: 'shop_009_variants', version: '1.16.0', order: 16, description: 'Webshop: products with variants (size, colour …) and more photos per product',
    up(d) {
      d.exec(`
        ALTER TABLE products ADD COLUMN group_key TEXT NOT NULL DEFAULT '';
        ALTER TABLE products ADD COLUMN options TEXT NOT NULL DEFAULT '';
        ALTER TABLE products ADD COLUMN images TEXT NOT NULL DEFAULT '';
        CREATE INDEX products_group ON products(group_key);
      `);
    },
  }],

  blocks: {
    products: {
      label: 'Products', icon: 'box', group: 'Shop', description: 'Products from the webshop as a grid, carousel or list',
      fields: [
        { name: 'title', type: 'text', label: 'Heading' },
        { name: 'lead', type: 'textarea', label: 'Intro' },
        { name: 'source', type: 'select', label: 'Which products', options: [['all', 'All products'], ['featured', 'Only featured products'], ['category', 'One category'], ['sale', 'Only products on sale']], default: 'all' },
        { name: 'category', type: 'text', label: 'Category (when showing one category)' },
        { name: 'sort', type: 'select', label: 'Order', options: [['manual', 'As sorted under Products'], ['newest', 'Newest first'], ['price_asc', 'Price, low to high'], ['price_desc', 'Price, high to low'], ['name', 'Name A–Z']], default: 'manual' },
        { name: 'limit', type: 'number', label: 'How many products (0 = all)', default: 0 },
        { name: 'filters', type: 'checkbox', label: 'Visitors can search, filter by category and sort' },
        { name: 'per_category', type: 'number', label: 'Per category at first (0 = one list)', hint: 'With search and categories on: every category under its own heading with this many products and a link to all of them. Searching or choosing a category shows everything that fits.', default: 0 },
        ...blocks.COLLECTION_FIELDS(),
        { name: 'ratio', type: 'select', label: 'Image shape', options: [['landscape', 'Landscape 4:3'], ['square', 'Square'], ['portrait', 'Portrait 3:4'], ['wide', 'Wide 16:9']], default: 'landscape' },
        { name: 'show', type: 'checks', label: 'Show', options: [['image', 'Image'], ['summary', 'Short description'], ['price', 'Price'], ['button', 'Buy button'], ['badge', 'Sale / sold out labels'], ['category', 'Category']], default: ['image', 'summary', 'price', 'button', 'badge'] },
        { name: 'button_text', type: 'text', label: 'Button text', hint: 'Empty: “Buy”. The button opens a window to choose the size, colour and quantity.', default: '' },
        { name: 'more', type: 'link', label: 'Button below the products, e.g. “View all”' },
      ],
      defaults: { title: 'Shop', limit: 0, source: 'all', sort: 'manual', ratio: 'landscape', show: ['image', 'summary', 'price', 'button', 'badge'], button_text: '' },
      render(d, ctx) {
        const { f, h, t } = ctx;
        const lim = Math.max(0, Math.min(100, +d.limit || 0));
        const where = ['active = 1'], args = [];
        if (d.source === 'featured') where.push('featured = 1');
        if (d.source === 'sale') where.push('compare_cents > price_cents');
        // a category with the categories under it (15 Dec 2026: Clothing shows its hoodies and T-shirts too)
        if (d.source === 'category' && d.category) { const f = CT.filterSql(String(d.category).trim()); where.push(f.sql); args.push(...f.args); }
        // search, category and sorting chosen by the visitor (?q=…&cat=…&sort=…), not while editing
        const q = d.filters && !ctx.edit && ctx.req && ctx.req.query ? ctx.req.query : {};
        const fq = String(q.q || '').trim().slice(0, 60), fcat = String(q.cat || '').trim().slice(0, 80), fsort = CATALOG_SORTS[q.sort] && q.sort !== 'manual' ? String(q.sort) : '';
        // a product with variants counts once (10 Dec 2026); with colour cards on (15 Dec 2026) once per colour, and once
        // per value of every option that makes its own product (a phone case per phone)
        const split = catalog.splitOn(settings());
        const perColour = split.some((x) => x.name === 'Colour');
        const ct = d.filters ? CT.tree(db.get(), { where, args, lang: ctx.lang, split }) : null;
        const cats = ct ? ct.flat : [];
        // every word somewhere in the name, summary, brand, category or options (15 Dec 2026: "black hoodie" finds the
        // black hoodie's card, its colour being an option)
        if (fq) for (const word of fq.split(/\s+/).filter(Boolean).slice(0, 6)) { where.push("(name LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR brand LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\' OR options LIKE ? ESCAPE '\\')"); const like = '%' + word.replace(/[\\%_]/g, (m) => '\\' + m) + '%'; args.push(like, like, like, like, like); }
        if (fcat) { const f = CT.filterSql(fcat); where.push(f.sql); args.push(...f.args); }
        const order = CATALOG_SORTS[fsort || d.sort] || 'sort, id';
        // the category or the search in the page's title (10 Dec 2026)
        if (ctx.extra && !ctx.edit && (fcat || fq)) { const cat = fcat && cats.find((c) => c.category.toLowerCase() === fcat.toLowerCase()); ctx.extra.subtitle = fcat ? (cat ? cat.label : fcat) : t('Search: {}', fq); }
        // one card per product: a product with variants once, with its lowest price (catalog.rows), its texts in the
        // page's language (./translate.js) and its colours (swatches); with colour cards on one card per colour, each
        // with that colour's photo and prices (no swatches)
        const list = TR.localize(catalog.rows(db.get(), { where, args, order, limit: lim, split }), ctx.lang);
        const sw = perColour ? new Map() : catalog.swatches(db.get(), list);
        const colourName = (v) => TR.colourName(v, ctx.lang);
        const catPath = fcat && ct && ct.find(fcat) ? CT.pathOf(ct.find(fcat).category, { lang: ctx.lang }) : [];
        seo.catalog(ctx, { d, list, cats, fcat, fq, path: catPath });   // the shop page: canonical per category, noindex for search, ItemList (./seo.js)
        const bar = d.filters ? (() => {
          const base = (ctx.path || '') + '';
          const raw = (extra) => { const u = new URLSearchParams(); if (fq) u.set('q', fq); if (fsort) u.set('sort', fsort); for (const [k, v] of Object.entries(extra)) { if (v) u.set(k, v); else u.delete(k); } const x = u.toString(); return base + (x ? '?' + x : '') + '#products'; };
          const sorts = [['manual', t('Popular')], ['price_asc', t('Price, low to high')], ['price_desc', t('Price, high to low')], ['name', t('Name A–Z')], ['sale', t('Offers first')]];
          return `<form class="shop-filter" method="get" action="${h.esc(base)}#products" role="search">
    <label class="shop-filter__q"><span class="sr">${t('Search')}</span><input type="search" name="q" value="${h.esc(fq)}" placeholder="${t('Search by name or brand')}" maxlength="60"></label>
    ${fcat ? `<input type="hidden" name="cat" value="${h.esc(fcat)}">` : ''}
    <label class="shop-filter__sort"><span class="sr">${t('Sort')}</span><select name="sort" data-autosubmit>${sorts.map(([v, l]) => `<option value="${v}"${(fsort || 'manual') === v ? ' selected' : ''}>${h.esc(l)}</option>`).join('')}</select></label>
    <button class="btn btn-ghost-dark btn-sm">${icon('search')}<span>${t('Search')}</span></button>
  </form>
  ${catalog.catNav(ct, { h, t, href: (c) => raw({ cat: c }), allHref: raw({ cat: '' }), current: fcat })}
  ${catPath.length > 1 ? catalog.catCrumbs(catPath, { h, t, href: (c) => raw({ cat: c }), shopHref: raw({ cat: '' }), shopLabel: d.title || t('Shop') }) : ''}
  ${fq || fcat ? `<p class="shop-filter__count">${t('{} products', list.length)}${fq ? ' · ' + t('for “{}”', h.esc(fq)) : ''} · <a href="${h.esc(base)}#products">${t('Show all')}</a></p>` : ''}`;
        })() : '';
        const show = Array.isArray(d.show) ? d.show : ['image', 'summary', 'price', 'button', 'badge'];
        // the card with its Buy button, which opens the buy dialog (catalog.card, shop.js)
        const card = (p) => catalog.card(p, { h, t, show, buttonText: d.button_text, lang: ctx.lang, swatches: sw.get(catalog.famKey(p)), catLabel: show.includes('category') && p.category ? CT.label(p.category, ctx.lang) : '', colourName });
        const cards = list.map(card);
        // (10 Dec 2026) every category under its own heading with its first products and a link to all of them, until the
        // visitor searches or chooses a category
        const per = Math.max(0, Math.min(48, Math.round(+d.per_category || 0)));
        const grouped = per && d.filters && !fq && !fcat && d.source !== 'category' && cats.length > 1 ? (() => {
          const by = new Map(), other = [];
          // per main category (15 Dec 2026): a hoodie under Clothing, with the T-shirts
          const topOf = new Map();
          for (const r of ct.roots) { const mark = (n) => { topOf.set(String(n.category).trim().toLowerCase(), r); n.children.forEach(mark); }; mark(r); }
          for (const p of list) { const k = String(p.category || '').trim().toLowerCase(), r = topOf.get(k); if (!k || !r) other.push(p); else { const rk = String(r.category).toLowerCase(); if (!by.has(rk)) by.set(rk, []); by.get(rk).push(p); } }
          const base = (ctx.path || '') + '';
          const linkTo = (cat) => { const u = new URLSearchParams(); if (fsort) u.set('sort', fsort); u.set('cat', cat); return h.esc(base + '?' + u.toString() + '#products'); };
          const groups = ct.roots.map((c) => ({ name: c.label, cat: c.category, items: by.get(String(c.category).trim().toLowerCase()) || [] })).filter((g) => g.items.length);
          if (other.length) groups.push({ name: t('Other'), items: other, all: false });
          return groups.map((g) => `<div class="shop-group">
    <div class="shop-group__head"><h3>${h.esc(g.name)} <small>${g.items.length}</small></h3>${g.items.length > per && g.all !== false ? `<a href="${linkTo(g.cat || g.name)}">${t('Show all {}', g.items.length)}</a>` : ''}</div>
    ${h.collection(g.items.slice(0, per).map(card), { cols: d.cols, layout: d.layout, mobile: d.mobile, autoplay: d.autoplay, label: g.name, t })}
  </div>`).join('\n  ');
        })() : '';
        // "Only products on sale" without any offers: nothing to show on the site (the editor keeps the block visible)
        if (!cards.length && d.source === 'sale' && !ctx.edit && !fq && !fcat) return '';
        const ratio = ['square', 'portrait', 'wide'].includes(d.ratio) ? d.ratio : 'landscape';
        return `<section class="sec b-products ratio-${ratio}"${d.filters ? ' id="products"' : ''}><div class="wrap">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  ${d.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
  ${bar}
  ${grouped || (cards.length ? h.collection(cards, { cols: d.cols, layout: d.layout, mobile: d.mobile, autoplay: d.autoplay, label: d.title || t('Products'), t }) : `<p>${fq || fcat ? t('No products found.') : t('No products yet.')}</p>`)}
  ${d.more && d.more.url ? `<div class="actions b-products__more">${`<a class="btn btn-ghost-dark" href="${h.esc(d.more.url)}"${f('more', 'link')}>${ctx.edit ? h.esc(d.more.label || t('View all')) : `${icon('bag')}<span>${h.esc(d.more.label || t('View all'))}</span>`}</a>`}</div>` : f('more') ? `<div class="actions b-products__more"><a class="btn btn-ghost-dark cms-empty" href="#"${f('more', 'link')}>+ Button</a></div>` : ''}
</div></section>`;
      },
    },

    opening_hours: {
      label: 'Opening hours', icon: 'calendar', group: 'Shop', description: 'The shop’s opening hours, with “open now” or when it opens again',
      fields: [
        { name: 'title', type: 'text', label: 'Heading' },
        { name: 'lead', type: 'textarea', label: 'Intro' },
        { name: 'status', type: 'checkbox', label: 'Show whether the shop is open now', default: true },
      ],
      defaults: { title: 'Opening hours', status: true },
      render(d, { f, h, t, lang, edit }) {
        const s = settings();
        const lines = local.weekLines(hoursOf(s), lang);
        if (!lines.length) return edit ? `<section class="sec"><div class="wrap"><p class="cms-ph">${t('Set the opening hours under Shop → Delivery & opening hours.')}</p></div></section>` : '';
        const st = hoursState(s);
        const badge = d.status === false ? '' : st.open
          ? `<p class="hours-now is-open"><i></i>${st.until ? t('Open now, until {}', st.until) : t('Open now')}</p>`
          : `<p class="hours-now is-closed"><i></i>${st.next ? t('Closed now · opens {}', local.nextLabel(st.next, lang)) : t('Closed now')}</p>`;
        const soon = ((hoursOf(s) || {}).exceptions || []).filter((x) => x.date >= new Date(now().getTime() - 864e5).toISOString().slice(0, 10)).slice(0, 6);
        return `<section class="sec b-hours"><div class="wrap">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  ${d.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
  <div class="card hours-card">${badge}
    <dl class="hours-list">${lines.map((l) => `<div${l.closed ? ' class="is-closed"' : ''}><dt>${h.esc(l.days)}</dt><dd>${h.esc(l.hours)}</dd></div>`).join('')}</dl>
    ${soon.length ? `<h3 class="hours-ex">${t('Different opening hours')}</h3><dl class="hours-list">${soon.map((x) => `<div><dt>${h.esc(x.date.split('-').reverse().join('-'))}${x.note ? ' · ' + h.esc(x.note) : ''}</dt><dd>${x.ranges.length ? x.ranges.map(([a, b]) => `${a}–${b}`).join(', ') : t('closed')}</dd></div>`).join('')}</dl>` : ''}
  </div>
</div></section>`;
      },
    },

    // euros, dollars and every coin of the crypto checkout at live rates (public/shop/converter.js, /shop-api/coin-rates)
    crypto_converter: {
      label: 'Crypto converter', icon: 'coins', group: 'Shop', description: 'Visitors convert euros, dollars and every coin of the crypto checkout at live rates, picked from lists with logos and a search',
      fields: [
        { name: 'title', type: 'text', label: 'Heading' },
        { name: 'lead', type: 'textarea', label: 'Intro' },
        { name: 'from', type: 'text', label: 'From (a coin symbol, for example BTC)' },
        { name: 'to', type: 'text', label: 'To (EUR, USD or a coin)' },
        { name: 'amount', type: 'text', label: 'Amount to start with' },
      ],
      defaults: { title: 'Crypto converter', lead: 'Euros, dollars and every coin you can pay with here, at live rates.', from: 'BTC', to: 'EUR', amount: '1' },
      render(d, { f, h, t, edit }) {
        const s = settings();
        if (!pay.enabled(s, 'kraken')) return edit ? `<section class="sec"><div class="wrap"><p class="cms-ph">${t('Switch on crypto payments under Shop → Payments → Kraken (crypto) first.')}</p></div></section>` : '';
        fx.usedConverter();   // a page shows the converter: its rates may be fetched (payments/fx-rates.js)
        const L = { search: t('Search a coin'), notFound: t('No coin found.'), none: t('The rates are not available right now.'), eur: t('Euro'), usd: t('US dollar'), rates: t('live rates of {time}') };
        const sym = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
        return `<section class="sec b-converter"><div class="wrap">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  ${d.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
  <link rel="stylesheet" href="/shop-assets/converter.css">
  <div class="hw-conv" data-converter data-from="${h.esc(sym(d.from))}" data-to="${h.esc(sym(d.to))}" data-labels="${h.esc(JSON.stringify(L))}">
    <div class="conv-row">
      <label class="conv-field"><span>${t('Amount')}</span><input type="text" inputmode="decimal" class="conv-amount" data-conv-amount value="${h.esc(String(d.amount || '1').slice(0, 20))}" autocomplete="off"></label>
      <div class="conv-field"><span>${t('From')}</span><div class="conv-pick" data-conv-from data-label="${h.esc(t('From'))}"></div></div>
    </div>
    <button type="button" class="conv-swap" data-conv-swap aria-label="${h.esc(t('Swap'))}" title="${h.esc(t('Swap'))}"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <div class="conv-row">
      <div class="conv-field"><span>${t('To')}</span><output class="conv-out" data-conv-out aria-live="polite">–</output></div>
      <div class="conv-field"><span>&nbsp;</span><div class="conv-pick" data-conv-to data-label="${h.esc(t('To'))}"></div></div>
    </div>
    <p class="conv-note" data-conv-note></p>
  </div>
  <script type="module" src="/shop-assets/converter.js"></script>
</div></section>`;
      },
    },

    delivery_check: {
      label: 'Delivery check', icon: 'pin', group: 'Shop', description: '“Do we deliver to you?”: visitors check their postal code against the delivery areas',
      fields: [
        { name: 'title', type: 'text', label: 'Heading' },
        { name: 'lead', type: 'textarea', label: 'Intro' },
        { name: 'list', type: 'checkbox', label: 'List the places we deliver to', default: true },
        { name: 'map', type: 'checkbox', label: 'Show the map of the delivery area' },
      ],
      defaults: { title: 'Do we deliver to you?', lead: 'Enter your postal code and see straight away.', list: true, map: false },
      render(d, { f, h, t, req, path: here, edit }) {
        const s = settings();
        const q = !edit && req && req.query ? req.query : {};
        const pc = q.postcode !== undefined ? local.normalizePostcode(q.postcode) : null;
        let result = '';
        if (q.postcode !== undefined) {
          const area = pc && local.areaFor(s.areas, pc);
          result = !pc ? `<p class="dc-result is-bad" role="status">${t('Enter a postal code like 2611 AB')}</p>`
            : area || !s.areas_only ? `<p class="dc-result is-ok" role="status">${t('Good news: we deliver to {}', h.esc(local.formatPostcode(pc)) + (area ? ' (' + h.esc(area.name) + ')' : ''))}</p>`
              : `<p class="dc-result is-bad" role="status">${t('Sorry, we do not deliver to {} yet.', h.esc(local.formatPostcode(pc)))}</p>`;
        }
        const names = local.areaNames(s.areas);
        const focusArea = (pc && (local.areaFor(s.areas, pc) || {}).name) || (d.focus || '');
        const map = d.map ? local.mapSvg(local.shapesFor(s.map_box, config.DATA_DIR), s.areas, { label: t('Map of the delivery area'), esc: h.esc }) : '';
        return `<section class="sec b-dcheck" id="delivery-check"><div class="wrap">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  ${d.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
  <form class="dc-form" method="get" action="${h.esc(here || '')}#delivery-check" data-delivery-check>
    <label><span class="sr">${t('Postal code')}</span><input name="postcode" value="${h.esc(pc ? local.formatPostcode(pc) : String(q.postcode || '').slice(0, 10))}" placeholder="2611 AB" autocomplete="postal-code" maxlength="8" required></label>
    <button class="btn btn-red">${t('Check')}</button>
  </form>
  <div data-dc-result aria-live="polite">${result}</div>
  ${map ? `<link rel="stylesheet" href="/site-assets/vendor/leaflet/leaflet.css"><figure class="dmap-wrap"><div class="dmap-live" data-dmap="/shop-api/delivery-map.geojson" data-focus="${h.esc(focusArea)}" data-postcode="${pc ? h.esc(pc.slice(0, 4)) : ''}" data-label="${h.esc(t('Map of the delivery area'))}">${map}</div><figcaption><span><i class="sw on"></i>${t('We deliver here')}</span><span class="dmap-credit">${t('Map: PDOK / Kadaster · postal code areas: CBS (CC BY 4.0)')}</span></figcaption></figure><script src="/site-assets/vendor/leaflet/leaflet.js" defer></script><script src="/site-assets/delivery-map.js" defer></script>` : d.map && edit ? `<p class="cms-ph">${t('The map appears once the map area is set and the postal code areas have been fetched (Shop → Delivery & opening hours).')}</p>` : ''}
  ${d.list !== false && names.length ? `<ul class="dc-places">${names.map((n) => `<li>${h.esc(n)}</li>`).join('')}</ul>` : ''}
</div></section>`;
      },
    },
  },

  settings, priceCart, applyPayment, refresh, countryList, orderWindow, hoursState, unitLine, local, addCheckoutCheck, addShipFilter,
  // a site's own module takes payments through this checkout (./module-pay.js)
  pay: modulePay, modulePay,
  // a form that starts a payment (the choice on a module's order page) is redirected to the provider's page
  cspExtras: () => ({ form: modulePay.formHosts() }),

  // the age question over every page (minimum age set): shown by shop.js until the visitor answers yes
  pageFoot(ctx) {
    const s = settings();
    // the icons and texts shop.js draws with (the cart's buttons, the buy dialog), in the page's language (10 Dec 2026)
    const boot = ctx.shopEnabled && !ctx.edit ? `<script type="application/json" id="hw-shop-boot">${JSON.stringify({ lang: ctx.lang || '',
      icons: Object.fromEntries(['minus', 'plus', 'trash', 'x', 'lock', 'arrow-right', 'arrow-left', 'check', 'cart'].map((k) => [k, icon(k)])),
      t: Object.fromEntries(['Close', 'Something went wrong', 'Loading…', 'added to your cart', 'View cart', 'Quantity', 'Less', 'More', 'Remove'].map((k) => [k, ctx.t(k)])) }).replace(/</g, '\\u003c')}</script>` : '';
    const coin = boot + require('./payments/coin-price').foot(ctx);   // prices also in a coin (for example PEP)
    if (!(s.min_age > 0) || s.age_gate === false || ctx.edit) return coin;
    const t = ctx.t, n = s.min_age;
    return coin + `<div class="age-gate" data-age-gate hidden role="dialog" aria-modal="true" aria-labelledby="age-gate-q">
  <div class="age-gate__box card">
    <span class="age-badge" aria-hidden="true">${n}+</span>
    <p class="age-gate__q" id="age-gate-q">${t('Are you {} or older?', n)}</p>
    <p>${ctx.esc(s.age_text || t('This shop sells alcohol. You must be {} or older to visit it.', n))}</p>
    <div class="actions"><button type="button" class="btn btn-red" data-age-yes>${t('Yes, I am {} or older', n)}</button><button type="button" class="btn btn-ghost-dark" data-age-no>${t('No')}</button></div>
    <p class="age-gate__no" data-age-sorry hidden>${t('Sorry, you cannot visit this shop yet.')}</p>
  </div>
</div>`;
  },

  setup({ app, api, io, gate, render, live }) {
    const d = () => db.get();
    // (15 Dec 2026) once per site, shortly after the start: a phone case's phones, imported as its Size, become its
    // Model (catalog.sizeToModel; only products whose sizes are all phones)
    const models = setTimeout(() => { try { catalog.sizeToModel(d()); } catch (e) { console.error('[shop] phone models:', e.message); } }, process.env.NODE_ENV === 'test' ? 300 : 5000);
    if (models.unref) models.unref();
    live.registerForm('product', 'shop.products');
    live.registerForm('shop-settings', 'shop.settings');
    const h = blocks.helpers;
    const pages = require('./pages');
    const shipments = require('./shipments')({ settings, loadOrder, event, mailVars: orderMailVars });
    const shipHook = (req, id) => { const base = baseUrl(req || { protocol: 'http', get: () => 'localhost:' + config.PORT }); return isPublic(base) ? `${base}/shop-api/ship/${id}/webhook` : ''; };

    // ================= admin: settings =================
    const publicSettings = (req) => {
      const s = settings();
      const t = security.decrypt(s.test_key), l = security.decrypt(s.live_key);
      const base = baseUrl(req || { protocol: 'http', get: () => 'localhost:' + config.PORT });
      const ak = security.decrypt(s.address_key || '');
      return { ...s, test_key: '', live_key: '', payments: undefined, test_key_set: !!t, live_key_set: !!l, test_key_masked: security.mask(t), live_key_masked: security.mask(l),
        address_key: '', address_key_masked: ak ? security.mask(ak) : '', address_providers: lookup.PROVIDERS,
        webhook_url: base + '/shop-api/pay/mollie/webhook', base_url: base, public: isPublic(base),
        providers: pay.view(s).map((p) => ({ ...p, webhook_url: p.webhook ? `${base}/shop-api/pay/${p.id}/webhook` : '' })),
        payment_methods: pay.methodsView(s),
        shipping: (() => { const v = ship.view(s); v.providers = v.providers.map((p) => ({ ...p, webhook_url: p.webhook ? `${base}/shop-api/ship/${p.id}/webhook` : '' })); v.sender_ready = ship.senderReady(ship.sender(s, db.getSetting('site', {}) || {})); return v; })(),
        login_providers: require('../auth').providersFor('shop'),
        // prices in other currencies (payments/fx-rates.js): the setting, the lists to choose from, when the rates were fetched
        display_currency: fx.config(s), display_lists: { majors: fx.MAJORS, wider: fx.WIDER }, display_rates: fx.status(), crypto_checkout: fx.cryptoCheckout(s),
        // the options that make their own product (15 Dec 2026): the names products use (sizes left out), with the setting
        split_options: catalog.splitNames(s), split_names: catalog.optionNames(d()) };
    };
    api.get('/shop/settings', gate, rbac.requirePerm('shop.settings'), (req, res) => res.json({ settings: publicSettings(req) }));

    api.put('/shop/settings', gate, rbac.requirePerm('shop.settings'), (req, res, next) => {
      try {
        const cur = settings(), b = req.body || {};
        let next_ = { ...cur };
        if (b.mode !== undefined) next_.mode = b.mode === 'live' ? 'live' : 'test';
        for (const k of ['checkout_enabled', 'pickup', 'accounts', 'guest_checkout', 'methods_split', 'storefront', 'colour_cards']) if (b[k] !== undefined) next_[k] = !!b[k];
        // the options that make their own product (15 Dec 2026): names (sizes never); Colour and colour_cards in step
        if (b.split_options !== undefined) {
          next_.split_options = catalog.splitSpec(Array.isArray(b.split_options) ? b.split_options.map((x) => String(x).slice(0, 40)) : String(b.split_options || '').split(',')).map((x) => x.name);
          if (b.colour_cards === undefined) next_.colour_cards = next_.split_options.includes('Colour');
          else if (next_.colour_cards && !next_.split_options.includes('Colour')) next_.split_options.unshift('Colour');
          else if (!next_.colour_cards) next_.split_options = next_.split_options.filter((x) => x !== 'Colour');
        } else if (b.colour_cards !== undefined) {
          const list = (Array.isArray(cur.split_options) ? cur.split_options : DEFAULTS.split_options).filter((x) => x !== 'Colour');
          next_.split_options = next_.colour_cards ? ['Colour', ...list] : list;
        }
        for (const k of ['shipping_cents', 'free_shipping_from_cents']) if (b[k] !== undefined) next_[k] = Math.max(0, Math.round(+b[k] || 0));
        for (const k of ['order_prefix', 'locale', 'description', 'terms_url', 'pickup_label']) if (b[k] !== undefined) next_[k] = String(b[k]).slice(0, 120);
        for (const k of ['pickup_address', 'pickup_note']) if (b[k] !== undefined) next_[k] = String(b[k]).slice(0, 500);
        // the countries: '*' (every country in the world) or ISO codes; codes no country has are refused (10 Dec 2026)
        if (b.countries !== undefined) {
          const raw = (Array.isArray(b.countries) ? b.countries.join(',') : String(b.countries)).trim();
          if (raw === '*') next_.countries = '*';
          else {
            const list = raw.toUpperCase().split(/[\s,;]+/).filter(Boolean);
            const bad = list.filter((c) => !/^[A-Z]{2}$/.test(c));
            if (bad.length || !list.length) throw err(400, 'Countries: two-letter codes separated by commas, such as NL, BE, DE');
            const unknown = list.filter((c) => !world.known(c));
            if (unknown.length) throw err(400, `Unknown country code: ${unknown.join(', ')}`);
            next_.countries = [...new Set(list)].join(',');
          }
        }
        if (b.country_default !== undefined) {
          const home = String(b.country_default || '').trim().toUpperCase();
          if (home && !world.known(home)) throw err(400, `Unknown country code: ${home}`);
          next_.country_default = home;
        }
        if (b.public_url !== undefined) next_.public_url = String(b.public_url).trim().replace(/\/$/, '').slice(0, 200);
        if (b.address_provider !== undefined) {
          if (b.address_provider && !lookup.get(b.address_provider)) throw err(400, 'Unknown address service');
          next_.address_provider = b.address_provider || '';
        }
        if (typeof b.address_key === 'string' && b.address_key.trim()) next_.address_key = b.address_key.trim() === '-' ? '' : security.encrypt(b.address_key.trim().slice(0, 500));
        if (b.public_url && !/^https?:\/\//.test(next_.public_url)) throw err(400, 'The public URL must start with https://');
        // the old Mollie fields (test_key, live_key) still work
        if (typeof b.test_key === 'string' || typeof b.live_key === 'string') next_ = pay.save(next_, 'mollie', { test_key: b.test_key, live_key: b.live_key });
        if (b.provider && typeof b.provider === 'object') next_ = pay.save(next_, String(b.provider.id), b.provider);
        if (Array.isArray(b.provider_order)) next_ = pay.save(next_, 'mollie', { order: b.provider_order });
        if ((b.methods && typeof b.methods === 'object') || Array.isArray(b.method_order)) next_ = pay.saveMethods(next_, b.methods || {}, b.method_order);
        if (b.shipping && typeof b.shipping === 'object') next_ = ship.save(next_, b.shipping);
        // prices in other currencies: { enabled, fiat: ['USD', …], crypto } (payments/fx-rates.js)
        if (b.display_currency !== undefined) next_.display_currency = fx.normalize(b.display_currency, cur.display_currency);
        // local selling
        if (b.hours !== undefined) next_.hours = b.hours ? local.normalizeHours(b.hours) : null;
        if (b.areas !== undefined) next_.areas = local.normalizeAreas(b.areas);
        for (const k of ['order_hours_only', 'areas_only', 'age_gate', 'address_lookup', 'phone_required']) if (b[k] !== undefined) next_[k] = !!b[k];
        if (b.min_age !== undefined) next_.min_age = Math.max(0, Math.min(25, parseInt(b.min_age, 10) || 0));
        // ordering ahead and the volume discount
        if (b.order_ahead !== undefined) next_.order_ahead = !!b.order_ahead;
        const int = (v, lo, hi, dflt) => Math.max(lo, Math.min(hi, Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : dflt));
        if (b.ahead_days !== undefined) next_.ahead_days = int(b.ahead_days, 1, 14, 3);
        if (b.ahead_step !== undefined) next_.ahead_step = int(b.ahead_step, 5, 120, 15);
        if (b.ahead_lead !== undefined) next_.ahead_lead = int(b.ahead_lead, 0, 24 * 60, 30);
        if (b.ahead_last !== undefined) next_.ahead_last = int(b.ahead_last, 0, 240, 0);
        if (b.volume_discounts !== undefined) {
          next_.volume_discounts = (Array.isArray(b.volume_discounts) ? b.volume_discounts : [])
            .map((t) => ({ min: parseInt(t && t.min, 10) || 0, percent: Math.round((parseFloat(String((t && t.percent) || 0).replace(',', '.')) || 0) * 100) / 100 }))
            .filter((t) => t.min > 1 || t.percent > 0);
          if (next_.volume_discounts.some((t) => t.min < 2 || t.percent <= 0 || t.percent > 90)) throw err(400, 'Discount: a quantity of at least 2 and a percentage between 0 and 90 on every row');
          next_.volume_discounts.sort((a, c) => a.min - c.min);
        }
        for (const k of ['discount_categories', 'discount_label']) if (b[k] !== undefined) next_[k] = String(b[k]).trim().slice(0, 200);
        for (const k of ['closed_message', 'age_text']) if (b[k] !== undefined) next_[k] = String(b[k]).trim().slice(0, 500);
        if (b.map_box !== undefined) {
          const box = String(b.map_box || '').replace(/\s+/g, '');
          if (box && !/^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/.test(box)) throw err(400, 'Map area: four numbers, west,south,east,north (for example 3.95,51.80,4.75,52.25)');
          next_.map_box = box;
        }
        if (next_.areas_only && !next_.areas.some((a) => a.active)) throw err(400, 'Add at least one delivery area before delivering only within them');
        if (next_.mode === 'live' && next_.checkout_enabled && pay.available(next_).length === 0 && cur.mode !== 'live') {
          throw err(400, 'Add the live details of at least one payment method before switching to live mode');
        }
        db.setSetting('shop', next_);
        res.json({ settings: publicSettings(req) });
      } catch (e) { next(e); }
    });

    // local selling: the state right now, a postal code against the areas, the map of the delivery area
    api.get('/shop/local/status', gate, rbac.requirePerm('shop.settings'), (req, res) => {
      const st = hoursState(), lang = req.user && req.user.ui_lang ? req.user.ui_lang : siteLang();
      res.json({ ...st, next_label: local.nextLabel(st.next, lang) });
    });
    api.get('/shop/local/check', gate, rbac.requirePerm('shop.settings'), (req, res, next) => {
      try {
        const pc = local.normalizePostcode(req.query.postcode);
        if (!pc) throw err(400, 'Enter a postal code like 2611 AB');
        const a = local.areaFor(settings().areas, pc);
        res.json({ postcode: local.formatPostcode(pc), area: a ? a.name : null });
      } catch (e) { next(e); }
    });
    api.get('/shop/local/map', gate, rbac.requirePerm('shop.settings'), async (req, res) => {
      const s = settings();
      if (!s.map_box) return res.json({ svg: '', error: 'Set the map area first' });
      let shapes = local.shapesFor(s.map_box, config.DATA_DIR);
      if (!shapes) { await local.waitForShapes(); shapes = local.shapesFor(s.map_box, config.DATA_DIR); }
      const svg = local.mapSvg(shapes, s.areas, { label: 'Delivery area', esc: h.esc });
      res.json({ svg, error: shapes ? (svg ? '' : 'No postal code areas of the delivery areas lie inside the map area') : 'The postal code areas could not be fetched from PDOK' });
    });

    // Checks a provider's details for test or live (Mollie also lists its switched-on payment methods)
    // checks the address service with one search
    api.post('/shop/settings/address-test', gate, rbac.requirePerm('shop.settings'), async (req, res, next) => {
      try {
        const s = settings();
        if (!s.address_provider) throw err(400, 'Choose an address service first');
        res.json({ ok: true, ...(await lookup.test(s, countryList(s)[0] || 'NL')) });
      } catch (e) { next(e.status ? e : err(502, e.message)); }
    });
    api.post('/shop/settings/test', gate, rbac.requirePerm('shop.settings'), async (req, res, next) => {
      try {
        const s = settings();
        const mode = req.body.mode === 'live' ? 'live' : req.body.mode === 'test' ? 'test' : s.mode;
        const id = pay.get(req.body.provider) ? req.body.provider : 'mollie';
        const p = pay.get(id), cfg = pay.cfgFor(s, id, mode);
        // Tikkie's sandbox needs only the API key: the test makes the app token
        const needs = id === 'tikkie' && mode === 'test' ? !!cfg.api_key : p.ready(cfg);
        if (!needs) throw err(400, `${p.name}: fill in the ${mode} details first`);
        const base = baseUrl(req);
        const r = await p.test(cfg, mode, { webhook: p.webhookPath && isPublic(base) ? `${base}/shop-api/pay/${id}/webhook` : '' });
        if (r.save && Object.keys(r.save).length) db.setSetting('shop', pay.save(settings(), id, r.save));
        res.json({ ok: true, mode, provider: id, message: r.message, methods: r.methods || [], settings: r.save && Object.keys(r.save).length ? publicSettings(req) : undefined });
      } catch (e) { next(e); }
    });
    // prices in other currencies: fetch the rates now (the ECB's, and the crypto prices when crypto is offered); only while
    // the feature is switched on, so a shop that does not show other currencies never asks the markets
    api.post('/shop/currency-rates/refresh', gate, rbac.requirePerm('shop.settings'), async (req, res, next) => {
      try {
        const s = settings();
        if (!fx.displayOn(s)) throw err(400, 'Switch on prices in other currencies first');
        const c = fx.config(s);
        const [f] = await Promise.all([fx.fiatRates({ force: true }), c.crypto && fx.cryptoCheckout(s) ? require('./payments/coin-price').allRates({ force: true }).catch(() => null) : null]);
        if (!f && c.fiat.some((x) => x !== fx.baseOf(s))) throw err(502, 'The exchange rates could not be fetched right now');
        res.json({ ok: true, rates: fx.status() });
      } catch (e) { next(e); }
    });
    // the settings screen asks a provider something (Kraken: an asset's deposit methods and EUR markets, the withdrawal
    // keys saved there), in the shop's current mode
    api.post('/shop/payments/:id/lookup', gate, rbac.requirePerm('shop.settings'), async (req, res, next) => {
      try {
        const p = pay.get(String(req.params.id));
        if (!p || !p.lookup) throw err(404, 'Nothing to look up for this provider');
        const s = settings(), mode = req.body.mode === 'live' || req.body.mode === 'test' ? req.body.mode : s.mode;
        res.json(await p.lookup(pay.cfgFor(s, p.id, mode), mode, req.body || {}));
      } catch (e) { next(e); }
    });

    // ================= admin: products =================
    api.get('/shop/products', gate, rbac.requirePerm('shop.products', 'shop.orders'), (_req, res) =>
      res.json({ products: d().prepare('SELECT * FROM products ORDER BY sort, id').all().map(productRow) }));

    const productInput = (b, cur = {}) => {
      const name = String(b.name ?? cur.name ?? '').trim().slice(0, 150);
      if (!name) throw err(400, 'Give the product a name');
      const price = Math.round(Number(b.price_cents ?? cur.price_cents ?? 0));
      if (!Number.isFinite(price) || price < 0 || price > 100000000) throw err(400, 'Enter a valid price');
      const stock = b.stock === '' || b.stock === null ? null : b.stock !== undefined ? Math.max(0, parseInt(b.stock, 10) || 0) : cur.stock ?? null;
      return {
        name, slug: slugify(b.slug || cur.slug || name), summary: String(b.summary ?? cur.summary ?? '').slice(0, 300),
        description: security.sanitizeHtml(b.description ?? cur.description ?? ''), price_cents: price,
        vat_rate: [0, 9, 21].includes(+b.vat_rate) ? +b.vat_rate : cur.vat_rate ?? 21, stock,
        image: security.safeUrl(b.image ?? cur.image ?? ''), active: (b.active ?? cur.active ?? true) ? 1 : 0, sort: +(b.sort ?? cur.sort ?? 0) || 0,
        category: String(b.category ?? cur.category ?? '').trim().slice(0, 80), featured: (b.featured ?? cur.featured ?? false) ? 1 : 0,
        weight_grams: (() => { const v = b.weight_grams !== undefined ? b.weight_grams : cur.weight_grams; const n = Math.round(Number(v)); return v === null || v === '' || v === undefined || !Number.isFinite(n) || n <= 0 ? null : Math.min(n, 70000); })(),
        compare_cents: (() => { const v = b.compare_cents !== undefined ? b.compare_cents : cur.compare_cents; const n = Math.round(Number(v)); return v === null || v === '' || !Number.isFinite(n) || n <= 0 ? null : n; })(),
        deposit_cents: (() => { const v = b.deposit_cents !== undefined ? b.deposit_cents : cur.deposit_cents; const n = Math.round(Number(v)); return v === null || v === '' || v === undefined || !Number.isFinite(n) || n <= 0 ? null : Math.min(n, 100000); })(),
        units: (() => { const v = b.units !== undefined ? b.units : cur.units; const n = parseInt(v, 10); return !Number.isFinite(n) || n <= 1 ? null : Math.min(n, 1000); })(),
        unit_label: String(b.unit_label ?? cur.unit_label ?? '').trim().slice(0, 30),
        brand: String(b.brand ?? cur.brand ?? '').trim().slice(0, 80),
        // the variant's colour for its swatch on the cards ('#1c2541'; a supplier's code, 15 Dec 2026)
        colour_hex: require('./colours').cleanHex(b.colour_hex !== undefined ? b.colour_hex : cur.colour_hex || ''),
        // variants (10 Dec 2026): the group its variants share, what makes it different, more photos
        group_key: String(b.group_key ?? cur.group_key ?? '').trim().replace(/\s+/g, ' ').slice(0, 120),
        options: (() => { const o = V.parseOptions(b.options !== undefined ? b.options : cur.options); return Object.keys(o).length ? JSON.stringify(o) : ''; })(),
        images: (() => {
          const v = b.images !== undefined ? b.images : V.readImages(cur);
          const list = (Array.isArray(v) ? v : String(v || '').split(/[\s,]+/)).map((u) => security.safeUrl(String(u || '').trim())).filter((u) => u && /^(https?:\/\/|\/)/.test(u));
          return list.length ? JSON.stringify([...new Set(list)].slice(0, 20)) : '';
        })(),
      };
    };

    api.post('/shop/products', gate, rbac.requirePerm('shop.products'), (req, res, next) => {
      try {
        const p = productInput(req.body);
        if (d().prepare('SELECT 1 FROM products WHERE slug = ?').get(p.slug)) p.slug += '-' + crypto.randomBytes(2).toString('hex');
        // the category chosen here is the owner's (an import says category_source: 'auto'), so nothing moves it by itself
        p.category_manual = p.category && req.body.category_source !== 'auto' ? 1 : 0;
        const r = d().prepare(`INSERT INTO products (slug, name, summary, description, price_cents, vat_rate, stock, image, active, sort, category, featured, compare_cents, weight_grams, deposit_cents, units, unit_label, brand, group_key, options, images, colour_hex, category_manual)
          VALUES (@slug, @name, @summary, @description, @price_cents, @vat_rate, @stock, @image, @active, @sort, @category, @featured, @compare_cents, @weight_grams, @deposit_cents, @units, @unit_label, @brand, @group_key, @options, @images, @colour_hex, @category_manual)`).run(p);
        CT.touch(p.category);   // every category in use is in the tree
        res.status(201).json({ product: productRow(d().prepare('SELECT * FROM products WHERE id = ?').get(r.lastInsertRowid)) });
      } catch (e) { next(e); }
    });

    api.put('/shop/products/:id', gate, rbac.requirePerm('shop.products'), (req, res, next) => {
      try {
        const cur = d().prepare('SELECT * FROM products WHERE id = ?').get(+req.params.id);
        if (!cur) throw err(404, 'Product not found');
        const p = productInput(req.body, cur);
        if (d().prepare('SELECT 1 FROM products WHERE slug = ? AND id != ?').get(p.slug, cur.id)) throw err(409, 'Another product already uses this URL');
        // a category changed here by hand is the owner's from now on; an import (category_source: 'auto') never changes that
        const moved = req.body.category !== undefined && String(p.category).toLowerCase() !== String(cur.category || '').toLowerCase();
        p.category_manual = req.body.category_source === 'auto' ? (cur.category_manual || 0) : moved ? (p.category ? 1 : 0) : (cur.category_manual || 0);
        if (req.body.category_source === 'auto' && cur.category_manual) p.category = cur.category;
        d().prepare(`UPDATE products SET slug=@slug, name=@name, summary=@summary, description=@description, price_cents=@price_cents,
          vat_rate=@vat_rate, stock=@stock, image=@image, active=@active, sort=@sort, category=@category, featured=@featured, compare_cents=@compare_cents, weight_grams=@weight_grams, deposit_cents=@deposit_cents, units=@units, unit_label=@unit_label, brand=@brand, group_key=@group_key, options=@options, images=@images, colour_hex=@colour_hex, category_manual=@category_manual, updated_at=datetime('now') WHERE id=@id`).run({ ...p, id: cur.id });
        CT.touch(p.category);
        res.json({ product: productRow(d().prepare('SELECT * FROM products WHERE id = ?').get(cur.id)) });
      } catch (e) { next(e); }
    });

    api.delete('/shop/products/:id', gate, rbac.requirePerm('shop.products'), (req, res) => {
      d().prepare('DELETE FROM products WHERE id = ?').run(+req.params.id);
      res.json({ ok: true });
    });

    // ================= admin: finance =================
    // Revenue, the payment costs customers paid, refunds and the providers' commission per payment method, for a period
    // (by the day the order was paid). Revenue: every paid order, refunded ones included; refunds (whole or in parts) are
    // taken off separately, and their commission still counts, as providers keep it. Orders from before 1.12 have no recorded commission: it is
    // estimated with the current rates (marked "estimated").
    const PAIDLIKE = ['paid', 'processing', 'shipped', 'completed'];
    const financeData = (q) => {
      const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
      const now = new Date();
      const from = day(q.from) || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      const to = day(q.to) || now.toISOString().slice(0, 10);
      const s = settings();
      const mode = ['test', 'live', 'all'].includes(q.mode) ? q.mode : s.mode === 'live' ? 'live' : 'test'; // the shop's own mode by default
      const rows = d().prepare(`SELECT id, number, status, total_cents, currency, payment_mode, payment_provider, payment_option, payment_fee_cents, payment_cost_cents, refunded_cents,
          COALESCE(paid_at, created_at) at FROM orders WHERE date(COALESCE(paid_at, created_at)) BETWEEN ? AND ?
          AND status IN ('paid','processing','shipped','completed','refunded') ${mode === 'all' ? '' : 'AND payment_mode = ?'} ORDER BY at, id`).all(from, to, ...(mode === 'all' ? [] : [mode]));
      const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
      const byDay = days <= 62;
      const blank = () => ({ orders: 0, gross_cents: 0, fee_cents: 0, cost_cents: 0, refunded_cents: 0, refunded_orders: 0, estimated: 0 });
      const totals = blank(), methods = new Map(), periods = new Map(), orders = [];
      for (const o of rows) {
        const key = o.payment_option || o.payment_provider || 'none';
        const fee = o.payment_fee_cents || 0;
        let cost = o.payment_cost_cents, est = false;
        if (cost === null || cost === undefined) { cost = o.payment_provider ? pay.feeFor(s, key, Math.max(0, o.total_cents - fee)).cost_cents : 0; est = true; }
        const back = Math.min(o.total_cents, o.refunded_cents || (o.status === 'refunded' ? o.total_cents : 0));
        const add = (t) => {
          t.orders++; t.gross_cents += o.total_cents; t.fee_cents += fee; t.cost_cents += cost;
          if (back) { t.refunded_orders++; t.refunded_cents += back; }
          if (est) t.estimated++;
        };
        add(totals);
        if (!methods.has(key)) { const k = pay.parseKey(key); methods.set(key, { key, name: pay.label(key, o.payment_provider) || 'No payment', provider: k ? k.provider.name : '', method: k ? k.method.name : '', ...blank() }); }
        add(methods.get(key));
        const pk = String(o.at).slice(0, byDay ? 10 : 7);
        if (!periods.has(pk)) periods.set(pk, { period: pk, ...blank() });
        add(periods.get(pk));
        orders.push({ id: o.id, number: o.number, at: o.at, status: o.status, mode: o.payment_mode, method: pay.label(key, o.payment_provider), total_cents: o.total_cents, fee_cents: fee, cost_cents: cost, refunded_cents: back, estimated: est, net_cents: o.total_cents - back - cost });
      }
      const net = (t) => ({ ...t, net_cents: t.gross_cents - t.refunded_cents - t.cost_cents, cost_percent: t.gross_cents ? Math.round((t.cost_cents / t.gross_cents) * 10000) / 100 : 0 });
      return { from, to, mode, currency: s.currency, by: byDay ? 'day' : 'month', totals: net(totals), methods: [...methods.values()].map(net).sort((a, b) => b.gross_cents - a.gross_cents),
        periods: [...periods.values()].map(net), orders,
        rates: pay.methodsView(s).filter((m) => m.ready && m.enabled).map((m) => ({ key: m.key, name: m.primary ? m.provider_name : `${m.name} · ${m.provider_name}`, fee_fixed_cents: m.fee_fixed_cents, fee_percent: m.fee_percent, charge: m.charge })) };
    };
    api.get('/shop/finance', gate, rbac.requirePerm('shop.orders'), (req, res) => res.json(financeData(req.query)));
    api.get('/shop/finance.csv', gate, rbac.requirePerm('shop.orders'), (req, res) => {
      const f = financeData(req.query);
      const q = (v) => { const t = String(v ?? ''); return /[",;\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
      const eur = (c) => (c / 100).toFixed(2);
      const lines = [['Order', 'Date', 'Status', 'Mode', 'Payment method', 'Total', 'Payment costs paid by the customer', 'Refunded', 'Commission', 'Commission estimated', 'Net'].join(',')]
        .concat(f.orders.map((o) => [o.number, o.at, o.status, o.mode, o.method, eur(o.total_cents), eur(o.fee_cents), eur(o.refunded_cents), eur(o.cost_cents), o.estimated ? 'yes' : 'no', eur(o.net_cents)].map(q).join(',')));
      res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="payments-${f.from}-${f.to}.csv"`).send('\ufeff' + lines.join('\r\n') + '\r\n');
    });

    // ================= admin: orders =================
    const providerInfo = (o) => {
      const p = pay.get(o.payment_provider);
      if (!p) return null;
      const cfg = pay.cfgFor(settings(), p.id, o.payment_mode || 'test');
      return { id: p.id, name: p.name, manual: !!p.manual, can_check: !!(p.fetch && o.payment_id && !p.manual), can_refund: !!(p.refund && o.payment_id && (!p.canRefund || p.canRefund(cfg))), refund_note: p.refundNote || '',
        method: pay.label(o.payment_option, o.payment_provider), fee_cents: o.payment_fee_cents || 0, cost_cents: o.payment_cost_cents, pay_url: o.payment_url || '' };
    };
    api.get('/shop/orders', gate, rbac.requirePerm('shop.orders'), (req, res) => {
      const status = ORDER_STATUSES.includes(req.query.status) ? req.query.status : null;
      const rows = d().prepare(`SELECT id, number, status, customer, total_cents, currency, payment_mode, payment_provider, payment_option, payment_fee_cents, payment_cost_cents, delivery, customer_id, created_at, paid_at FROM orders
        ${status ? 'WHERE status = ?' : ''} ORDER BY id DESC LIMIT 500`).all(...(status ? [status] : []));
      const stats = d().prepare(`SELECT COUNT(*) orders, IFNULL(SUM(CASE WHEN status IN ('paid','processing','shipped','completed') THEN total_cents END),0) revenue,
        SUM(status = 'paid') to_handle FROM orders`).get();
      res.json({ orders: rows.map(o => ({ ...o, customer: db.json.parse(o.customer, {}), provider_name: (pay.get(o.payment_provider) || {}).name || '', method_name: pay.label(o.payment_option, o.payment_provider) })), stats, statuses: ORDER_STATUSES });
    });

    api.get('/shop/orders/:id', gate, rbac.requirePerm('shop.orders'), (req, res) => {
      const o = loadOrder('id', +req.params.id);
      if (!o) return res.status(404).json({ error: 'Order not found' });
      const account = o.customer_id ? customers.row(d().prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id)) : null;
      const lp = ship.labelProvider(settings());
      res.json({ order: o, provider: providerInfo(o), refunds: d().prepare('SELECT * FROM order_refunds WHERE order_id = ? ORDER BY id').all(o.id), account, shipments: shipments.list(o.id), shipping: { provider: lp ? { id: lp.id, name: lp.name } : null, ready: ship.readyIds(settings()).map((id) => ({ id, name: ship.get(id).name })), weight_grams: ship.weight(o, settings(), d()) }, events: d().prepare('SELECT * FROM order_events WHERE order_id = ? ORDER BY id DESC').all(o.id), statuses: ORDER_STATUSES });
    });

    api.put('/shop/orders/:id/status', gate, rbac.requirePerm('shop.orders'), (req, res, next) => {
      try {
        const o = loadOrder('id', +req.params.id);
        if (!o) throw err(404, 'Order not found');
        const s = req.body.status;
        const who = req.user.name || req.user.email;
        // paid / refunded by hand: bank transfers, or a payment handled in the provider's own dashboard
        if (s === 'paid') {
          if (o.status !== 'pending_payment' && !['canceled', 'expired', 'failed'].includes(o.status)) throw err(400, 'Only an order that waits for payment can be marked as paid');
          event(o.id, 'status', `Marked as paid by ${who}`);
          return res.json({ order: applyPayment(o, { id: 'manual', status: 'paid', method: o.payment_provider === 'bank' ? 'banktransfer' : '' }, io) });
        }
        if (s === 'refunded') {
          if (!PAID.includes(o.status)) throw err(400, 'Only paid orders can be refunded');
          return res.json({ order: recordRefund(o, { cents: o.total_cents - (o.refunded_cents || 0), via: 'manual', note: String(req.body.note || ''), by: who, notify: req.body.notify !== false }, io).order });
        }
        if (!['processing', 'shipped', 'completed', 'canceled'].includes(s)) throw err(400, 'This status cannot be set by hand');
        if (s === 'canceled' && PAID.includes(o.status)) throw err(400, 'Refund a paid order instead of cancelling it');
        d().prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").run(s, o.id);
        event(o.id, 'status', `Status set to ${s} by ${who}`);
        io.to('admins').emit('order:updated', { id: o.id, number: o.number, status: s });
        if (o.source && s === 'canceled') modulePay.changed(loadOrder('id', o.id), 'canceled');
        res.json({ order: loadOrder('id', o.id) });
      } catch (e) { next(e); }
    });

    api.post('/shop/orders/:id/sync', gate, rbac.requirePerm('shop.orders'), async (req, res, next) => {
      try {
        const o = loadOrder('id', +req.params.id);
        const p = o && pay.get(o.payment_provider);
        if (!o || !p || !o.payment_id || !p.fetch || p.manual) throw err(400, 'This order has no online payment to check');
        const r = await p.fetch(o, pay.cfgFor(settings(), p.id, o.payment_mode));
        if (!r) throw err(400, p.id === 'rabo' ? 'Rabo Smart Pay sends the status itself (on the return and through the webhook); check the order in the Smart Pay dashboard' : `${p.name} cannot be asked about this payment (for Skrill: add the MQI password)`);
        res.json({ order: applyPayment(o, r, io), payment: { id: r.id, status: r.status, method: r.method, provider: p.name } });
      } catch (e) { next(e); }
    });

    // { amount_cents (default: what is left), note, manual: true when you paid it back yourself, notify (default true) }
    api.post('/shop/orders/:id/refund', gate, rbac.requirePerm('shop.orders'), async (req, res, next) => {
      try {
        const o = loadOrder('id', +req.params.id);
        if (!o) throw err(404, 'Order not found');
        if (!PAID.includes(o.status)) throw err(400, 'Only paid orders can be refunded');
        const left = o.total_cents - (o.refunded_cents || 0);
        const cents = req.body.amount_cents ? Math.round(+req.body.amount_cents) : left;
        if (!(cents >= 1)) throw err(400, 'Enter the amount to refund');
        if (cents > left) throw err(400, `At most ${h.money(left, o.currency)} can still be refunded`);
        const who = req.user.name || req.user.email, note = String(req.body.note || '').trim().slice(0, 500), notify = req.body.notify !== false;
        if (req.body.manual) return res.json({ ...recordRefund(o, { cents, via: 'manual', note, by: who, notify }, io), refund: { via: 'manual' } });
        const p = pay.get(o.payment_provider);
        const cfg = p && pay.cfgFor(settings(), p.id, o.payment_mode);
        if (!p || !o.payment_id || !p.refund || (p.canRefund && !p.canRefund(cfg))) throw err(400, `${p ? p.name : 'This payment'} cannot refund from the CMS${p && p.refundNote ? ' (' + p.refundNote + ')' : ''}: refund in your account there, then record it as refunded by hand`);
        const r = await p.refund(o, cfg, cents, { note });
        const out = recordRefund(o, { cents, via: 'provider', ref: r.id, status: r.status, note, by: who, notify }, io);
        res.json({ ...out, refund: { id: r.id, status: r.status, via: 'provider' } });
      } catch (e) { next(e); }
    });
    api.get('/shop/orders/:id/refunds', gate, rbac.requirePerm('shop.orders'), (req, res) =>
      res.json({ refunds: d().prepare('SELECT * FROM order_refunds WHERE order_id = ? ORDER BY id').all(+req.params.id) }));

    // ================= admin: customers =================
    api.get('/shop/customers', gate, rbac.requirePerm('shop.customers'), (req, res) => {
      const q = String(req.query.q || '').trim().toLowerCase().slice(0, 100);
      const rows = d().prepare(`SELECT c.*, (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id) orders,
          (SELECT IFNULL(SUM(total_cents), 0) FROM orders o WHERE o.customer_id = c.id AND o.status IN ('paid','processing','shipped','completed')) spent_cents,
          (SELECT group_concat(provider) FROM customer_identities i WHERE i.customer_id = c.id) providers
        FROM customers c ${q ? "WHERE lower(c.email) LIKE ? OR lower(c.name) LIKE ?" : ''} ORDER BY c.id DESC LIMIT 1000`).all(...(q ? ['%' + q + '%', '%' + q + '%'] : []));
      res.json({ customers: rows.map((c) => ({ ...customers.row(c), disabled: !!c.disabled, orders: c.orders, spent_cents: c.spent_cents, providers: c.providers ? c.providers.split(',') : [] })) });
    });
    api.get('/shop/customers/:id', gate, rbac.requirePerm('shop.customers'), (req, res) => {
      const c = d().prepare('SELECT * FROM customers WHERE id = ?').get(+req.params.id);
      if (!c) return res.status(404).json({ error: 'Customer not found' });
      res.json({ customer: { ...customers.row(c), disabled: !!c.disabled },
        identities: d().prepare('SELECT provider, email, created_at FROM customer_identities WHERE customer_id = ?').all(c.id),
        orders: d().prepare('SELECT id, number, status, total_cents, currency, created_at FROM orders WHERE customer_id = ? ORDER BY id DESC').all(c.id) });
    });
    api.put('/shop/customers/:id', gate, rbac.requirePerm('shop.customers'), (req, res, next) => {
      try {
        const c = d().prepare('SELECT * FROM customers WHERE id = ?').get(+req.params.id);
        if (!c) throw err(404, 'Customer not found');
        if (req.body.disabled !== undefined) {
          d().prepare('UPDATE customers SET disabled = ? WHERE id = ?').run(req.body.disabled ? 1 : 0, c.id);
          if (req.body.disabled) d().prepare('DELETE FROM customer_sessions WHERE customer_id = ?').run(c.id);
        }
        if (req.body.name !== undefined) d().prepare('UPDATE customers SET name = ? WHERE id = ?').run(String(req.body.name).slice(0, 150), c.id);
        security.audit('shop_customer_changed', { userId: req.user.id, email: req.user.email, ip: req.ip, detail: `${c.email}${req.body.disabled !== undefined ? (req.body.disabled ? ' disabled' : ' enabled') : ''}` });
        res.json({ customer: customers.row(d().prepare('SELECT * FROM customers WHERE id = ?').get(c.id)) });
      } catch (e) { next(e); }
    });
    api.post('/shop/customers/:id/reset', gate, rbac.requirePerm('shop.customers'), async (req, res, next) => {
      try {
        const c = d().prepare('SELECT * FROM customers WHERE id = ?').get(+req.params.id);
        if (!c) throw err(404, 'Customer not found');
        const t = customers.token(c.id, 'reset', 24);
        const r = await require('../mail').send('customer_password_reset', c.email, { customer: { name: c.name || c.email, email: c.email }, reset_url: `${baseUrl(req)}/account/reset?token=${t}` });
        res.json({ ok: r.status === 'sent', status: r.status, error: r.error || '' });
      } catch (e) { next(e); }
    });
    api.delete('/shop/customers/:id', gate, rbac.requirePerm('shop.customers'), (req, res) => {
      const c = d().prepare('SELECT email FROM customers WHERE id = ?').get(+req.params.id);
      d().prepare('DELETE FROM customers WHERE id = ?').run(+req.params.id); // orders stay (customer_id → NULL)
      if (c) security.audit('shop_customer_deleted', { userId: req.user.id, email: req.user.email, ip: req.ip, detail: c.email });
      res.json({ ok: true });
    });

    shipments.routes({ api, gate, publicSettingsExtra: (req) => ({ webhook: (id) => shipHook(req, id) }) });
    shipments.start(io);
    // crypto payments (payments/kraken.js) move on by themselves: deposit (the order is paid) → sale → SEPA withdrawal
    let krakenBusy = false;
    setInterval(async () => {
      if (krakenBusy) return;
      krakenBusy = true;
      try {
        const s = settings();
        if (pay.enabled(s, 'kraken')) pay.get('kraken').warm(pay.cfgFor(s, 'kraken', s.mode));
        // the sale and the payout of payments whose order is paid already
        if (pay.enabled(s, 'kraken')) await pay.get('kraken').tickAll(pay.cfgFor(s, 'kraken', s.mode));
        // also orders that expired in the last week: a payment that still arrives makes them paid after all
        for (const r of d().prepare("SELECT token FROM orders WHERE payment_provider = 'kraken' AND payment_id IS NOT NULL AND (status = 'pending_payment' OR (status = 'expired' AND updated_at > datetime('now', '-8 days')))").all()) {
          await refresh(loadOrder('token', r.token), io);
        }
      } catch (e) { console.warn('[shop] kraken:', e.message); } finally { krakenBusy = false; }
    }, +process.env.HEMWEB_KRAKEN_POLL_MS || 60e3).unref();

    // Starts the provider's payment for an order: the checkout, and a site module's payment (./module-pay.js).
    // { order, option (one of pay.available), cart (as priceCart), s, base, lang, description, coin } →
    // { redirect, checkoutUrl }. A method on its own that the provider account refuses: its page with every method.
    async function payOrder({ order, option, cart, s, base, lang, description, coin }) {
      const provider = pay.get(option.provider);
      const method = pay.parseKey(option.id).method;
      const { id: orderId, token, number } = order;
      const delivery = cart.delivery;
      const urls = {
        ret: provider.id === 'mollie' ? `${base}/order/${token}` : `${base}/shop-api/pay/${provider.id}/return/${token}`,
        cancel: `${base}/shop-api/pay/${provider.id}/cancel/${token}`,
        webhook: isPublic(base) ? `${base}/shop-api/pay/${provider.id}/webhook` : null, // providers cannot reach localhost: the order page asks instead
      };
      const desc = String(description || s.description.replace('{number}', number));
      let payment;
      const createWith = (m) => provider.create({ order: { ...order, description: desc }, cart: { ...cart, shipping_label: delivery === 'pickup' ? 'Pick-up' : delivery === 'point' ? 'Delivery to a pick-up point' : 'Shipping', deposit_label: T('Deposit'), payment_fee_label: T('Payment costs') },
        cfg: pay.cfgFor(s, provider.id, s.mode), mode: s.mode, urls, lang, customer: order.customer, method: m, description: desc.slice(0, 255), site: (db.getSetting('site', {}) || {}).name || '' });
      try {
        try { payment = await createWith(method); }
        catch (e) {
          // a method on its own that the provider account does not have switched on: its page with every method instead
          if (!method || !method.param || provider.noSplit || e.status === 429) throw e;
          event(orderId, 'payment', `${method.name} was refused (${String(e.message).slice(0, 120)}): the ${provider.name} page with every method instead`);
          payment = await createWith(pay.methodsOf(provider)[0]);
        }
      } catch (e) {
        d().prepare("UPDATE orders SET status = 'failed' WHERE id = ?").run(orderId);
        event(orderId, 'error', e.message);
        throw e;
      }
      if (payment.id) d().prepare('UPDATE orders SET payment_id = ? WHERE id = ?').run(payment.id, orderId);
      if (payment.tx) d().prepare('UPDATE orders SET payment_tx = ? WHERE id = ?').run(String(payment.tx).slice(0, 120), orderId);
      if (payment.payUrl) d().prepare('UPDATE orders SET payment_url = ? WHERE id = ?').run(String(payment.payUrl).slice(0, 500), orderId);
      event(orderId, 'payment', provider.manual ? `Waiting for a ${provider.name.toLowerCase()}` : `${provider.name} payment ${payment.id} created (${s.mode})`);
      // the coin picked at checkout (crypto): the pay box opens on it; one that cannot be paid with now is chosen on the order page
      if (provider.id === 'kraken' && provider.action && coin) {
        try { await provider.action(loadOrder('id', orderId), pay.cfgFor(s, provider.id, s.mode), { action: 'coin', coin: String(coin).slice(0, 24) }); }
        catch (e) { event(orderId, 'payment', `Coin ${String(coin).slice(0, 24)} not available right now: the customer chooses on the order page`); }
      }
      if (provider.id === 'bank') sendTransferMail(loadOrder('id', orderId)).catch((e) => console.error('[shop] mail', e.message));
      return { redirect: payment.redirect || `/order/${token}`, checkoutUrl: payment.redirect || null };
    }
    modulePay.attach({ io, payOrder });

    // ================= public: cart, checkout, payment =================
    const shopApi = express.Router();
    shopApi.use(gate);
    shipments.publicRoutes(shopApi);
    // provider status messages: the raw body (Stripe signs it), before any parsing
    const findOrder = (by, value, provider) => {
      if (by === 'payment_id') return loadOrder('payment_id', value);
      if (by === 'number') return loadOrder('number', value);
      if (by === 'payment_suffix') { const r = d().prepare("SELECT id FROM orders WHERE payment_provider = ? AND payment_id LIKE '%' || ? ORDER BY id DESC LIMIT 1").get(String(provider || ''), String(value).replace(/[%_]/g, '')); return r ? loadOrder('id', r.id) : null; }
      return null;
    };
    const webhook = async (req, res) => {
      const p = pay.get(req.params.provider);
      if (!p || !p.webhook) return res.status(404).end();
      try {
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
        const s = settings();
        const hit = await p.webhook(raw, req, (mode) => pay.cfgFor(s, p.id, mode), findOrder);
        const reply = p.id === 'skrill' ? 'OK' : p.webhookReply || '';
        for (const one of hit ? (Array.isArray(hit.list) ? hit.list : [hit]) : []) {
          const o = findOrder(one.by, one.value, p.id);
          if (!o || o.payment_provider !== p.id) continue; // unknown: nothing to do, nothing to leak
          if (one.payment) applyPayment(o, one.payment, io);
          else await refresh(o, io, { loud: true });
        }
        res.status(200).end(reply);
      } catch (e) {
        console.warn(`[shop] ${p.name} webhook: ${e.message}`);
        res.status(e.status === 400 ? 400 : 500).end(); // providers retry later on 5xx
      }
    };
    const raw = express.raw({ type: () => true, limit: '200kb' });
    shopApi.post('/pay/:provider/webhook', raw, webhook);
    shopApi.post('/mollie/webhook', raw, (req, res) => { req.params.provider = 'mollie'; webhook(req, res); }); // older sites registered this address
    shopApi.use(express.json({ limit: '50kb' }));
    shopApi.use(express.urlencoded({ extended: false, limit: '10kb' }));

    shipments.pointRoutes(shopApi, countryList);
    shopApi.post('/cart', (req, res, next) => {
      try {
        const s = settings(), w = orderWindow(s);
        res.json({ ...priceCart(req.body.items, s, { delivery: req.body.delivery, method: req.body.method }), ordering: { open: w.open, message: w.message, ...(w.later ? { later: true } : {}) },
          ahead: s.order_ahead ? { required: !!w.later, slots: slotsOf(s) } : null });
      } catch (e) { next(e); }
    });

    // ---- local selling: opening hours, delivery areas, address lookup ----
    shopApi.get('/hours', (req, res) => {
      const s = settings(), w = orderWindow(s), st = w.state, lang = siteLang();
      res.set('Cache-Control', 'no-store').json({ configured: st.configured, open: st.open, until: st.until, next: st.next, next_label: local.nextLabel(st.next, lang), today: st.today,
        ordering: { open: w.open, message: w.message, ...(w.later ? { later: true } : {}) }, slots: slotsOf(s), week: local.weekLines(hoursOf(s), lang) });
    });
    // the delivery area for the interactive map (the postal code areas themselves are public data from CBS)
    shopApi.get('/delivery-map.geojson', (req, res) => {
      const s = settings();
      const shapes = s.map_box ? local.shapesFor(s.map_box, config.DATA_DIR) : null;
      res.set('Cache-Control', 'public, max-age=600').type('application/geo+json').send(JSON.stringify(local.mapGeoJSON(shapes, s.areas)));
    });
    // the countries the products of a cart can all be shipped to (the checkout's country list follows it)
    shopApi.post('/ship-countries', async (req, res, next) => {
      try {
        const t = security.throttle('ship-countries:' + req.ip, 120, 10 * 60 * 1000);
        if (t.blocked) throw err(429, T('Too many requests. Please try again later.'));
        t.hit();
        const b = req.body || {}, s = settings(), all = countryList(s);
        const items = (Array.isArray(b.items) ? b.items : []).slice(0, 50).map((i) => ({ id: +(i && i.id), qty: Math.max(1, Math.min(99, +(i && i.qty) || 1)) })).filter((i) => i.id > 0);
        const want = /^[A-Z]{2}$/.test(String(b.country || '').toUpperCase()) ? String(b.country).toUpperCase() : '';
        const blocked = new Set();
        let only = null, checking = false;
        for (const f of SHIP_FILTERS) {
          const r = await Promise.resolve(f({ items, countries: all, want, s })).catch(() => null);
          if (!r) continue;
          for (const c of r.blocked || []) blocked.add(c);
          if (Array.isArray(r.only)) only = only ? only.filter((c) => r.only.includes(c)) : r.only.slice();
          if (r.checking) checking = true;
        }
        const countries = all.filter((c) => !blocked.has(c) && (!only || only.includes(c)));
        res.json({ countries, limited: countries.length < all.length, checking });
      } catch (e) { next(e); }
    });
    shopApi.get('/delivery', (req, res) => {
      const s = settings(), pc = local.normalizePostcode(req.query.postcode);
      if (!pc) return res.status(400).json({ error: T('Enter a postal code like 2611 AB') });
      const area = local.areaFor(s.areas, pc);
      res.json({ postcode: local.formatPostcode(pc), delivers: !s.areas_only || !!area, area: area ? area.name : null });
    });
    // address suggestions worldwide (./address-lookup.js); throttled per visitor
    const addressThrottle = (req) => { const t = security.throttle('addr-suggest:' + req.ip, 120, 10 * 60 * 1000); if (t.blocked) throw err(429, T('Too many requests. Please try again later.')); t.hit(); };
    const langOf = () => String((db.getSetting('site', {}) || {}).language || 'en').slice(0, 2);
    // ---- countries and address formats for any form on the site (10 Dec 2026; public/shop/address.js, the admin's
    // country picker). ?lang=nl for the names and labels (default: the site's language).
    // /countries: the shop's countries (?all=1: every country), sorted by name with the shop's own country first
    const reqLang = (req) => (/^[a-z]{2}$/.test(String(req.query.lang || '')) ? String(req.query.lang) : langOf());
    shopApi.get('/countries', (req, res) => {
      const s = settings(), lang = reqLang(req), mine = countryList(s), all = ['1', 'true'].includes(String(req.query.all));
      res.set('Cache-Control', 'public, max-age=300').json({ default: mine[0] || '', every: String(s.countries || '').trim() === '*',
        countries: world.list(lang, all ? world.CODES : mine, mine[0]),
        regions: world.REGIONS.map(([id]) => ({ id, name: world.regionName(id, lang) })),
        groups: world.GROUPS.map(([id, en, nl, codes]) => ({ id, name: lang === 'nl' ? nl : en, codes })) });
    });
    // /address-formats?country=FR or FR,DE or * (every country); without: the shop's countries. Each format holds the
    // rows of fields, their labels, the required fields, the postal code pattern and example and the regions.
    shopApi.get('/address-formats', (req, res) => {
      const lang = reqLang(req), q = String(req.query.country || '').trim().toUpperCase();
      const codes = q === '*' ? world.CODES : q ? [...new Set(q.split(/[\s,;]+/))].filter((c) => world.known(c)) : countryList(settings());
      if (!codes.length) return res.status(400).json({ error: 'Unknown country code' });
      const tr = (x) => ui.t(lang, x);
      const formats = Object.fromEntries(codes.map((cc) => [cc, { ...addr.localize(addr.format(cc), tr), name: world.name(cc, lang) }]));
      res.set('Cache-Control', 'public, max-age=300').json(codes.length === 1 ? { country: codes[0], format: formats[codes[0]], formats } : { formats });
    });
    shopApi.get('/address/suggest', async (req, res, next) => {
      try {
        const s = settings();
        if (!s.address_provider) return res.status(404).json({ error: 'Not found' });
        addressThrottle(req);
        const country = String(req.query.country || '').toUpperCase();
        if (country && !countryList(s).includes(country)) return res.json({ suggestions: [] });
        const session = /^[\w-]{8,64}$/.test(String(req.query.session || '')) ? String(req.query.session) : '';
        res.json({ suggestions: await lookup.suggest(s, { q: req.query.q, country, lang: langOf(), session }) });
      } catch (e) { if (!e.status) console.warn('[shop] address suggestions:', e.message); res.status(e.status === 429 || e.status === 404 ? e.status : 200).json(e.status === 429 || e.status === 404 ? { error: e.message } : { suggestions: [], unavailable: true }); }
    });
    shopApi.get('/address/place', async (req, res, next) => {
      try {
        const s = settings();
        if (!s.address_provider) return res.status(404).json({ error: 'Not found' });
        addressThrottle(req);
        const session = /^[\w-]{8,64}$/.test(String(req.query.session || '')) ? String(req.query.session) : '';
        res.json(await lookup.place(s, { id: req.query.id, lang: langOf(), session }));
      } catch (e) { next(e.status ? e : err(502, e.message)); }
    });
    shopApi.get('/address', async (req, res, next) => {
      try {
        const s = settings();
        if (!s.address_lookup) return res.status(404).json({ error: 'Not found' });
        const t = security.throttle('address:' + req.ip, 60, 10 * 60 * 1000);
        if (t.blocked) throw err(429, T('Too many requests. Please try again later.'));
        t.hit();
        const pc = local.normalizePostcode(req.query.postcode), nr = parseInt(req.query.number, 10);
        if (!pc) throw err(400, T('Enter a postal code like 2611 AB'));
        if (!(nr > 0)) throw err(400, T('Enter your house number'));
        const area = local.areaFor(s.areas, pc);
        let a;
        try { a = await local.lookupAddress(pc, nr); } catch (e) { return res.json({ postcode: local.formatPostcode(pc), reachable: false, delivers: !s.areas_only || !!area, area: area ? area.name : null }); }
        res.json({ postcode: local.formatPostcode(pc), reachable: true, found: a.found, street: a.street || '', city: a.city || '', additions: a.additions, delivers: !s.areas_only || !!area, area: area ? area.name : null });
      } catch (e) { next(e); }
    });
    // the extra rules of local selling, checked at checkout (customer is cleaned already)
    async function checkLocal(body, customer, delivery, s) {
      if (s.phone_required && !customer.phone) throw err(400, T('Enter your phone number, for the delivery'));
      if (s.min_age > 0) {
        const age = local.ageOn(customer.birthdate, now());
        if (age === null) throw err(400, T('Enter your date of birth'));
        if (age < s.min_age) throw err(403, T('You must be {} or older to order.', s.min_age));
        if (!body.id_check) throw err(400, T('Confirm that you will show your ID at delivery'));
      }
      if (delivery !== 'ship') return;
      const nl = (customer.country || 'NL') === 'NL';
      if (nl && (s.areas_only || s.address_lookup)) {
        const pc = local.normalizePostcode(customer.postal_code);
        if (!pc) throw err(400, T('Enter a postal code like 2611 AB'));
        customer.postal_code = local.formatPostcode(pc);
      }
      if (s.areas_only) {
        const area = local.areaFor(s.areas, customer.postal_code);
        if (!area || (customer.country || 'NL') !== 'NL') throw err(400, T('We do not deliver to postal code {} yet.', customer.postal_code));
        customer.area = area.name;
      }
      if (s.address_lookup && nl) {
        const parts = local.splitStreet(customer.street);
        if (!parts.number) throw err(400, T('Enter your street and house number'));
        let a = null;
        try { a = await local.lookupAddress(customer.postal_code, parts.number); } catch { a = null; } // the address service is down: trust the customer
        if (a && !a.found) throw err(400, T('We cannot find this address. Check the postal code and house number.'));
        if (a && a.additions.length && !(a.additions.length === 1 && a.additions[0] === '') && !local.matchAddition(a.additions, parts.addition))
          throw err(400, T('Choose the addition of your house number: {}', a.additions.map((x) => x || '–').join(', ')));
        if (a) { customer.street = `${a.street} ${parts.number}${parts.addition ? (/^\d/.test(parts.addition) ? '-' : '') + parts.addition.toUpperCase() : ''}`; customer.city = a.city; }
      }
    }

    const cleanCustomer = (c, delivery, s) => {
      const customer = {};
      for (const k of ['name', 'email', 'phone', 'street', 'postal_code', 'city', 'country']) customer[k] = String((c && c[k]) || '').trim().slice(0, 150);
      customer.email = customer.email.toLowerCase();
      if (s.min_age > 0) customer.birthdate = /^\d{4}-\d{2}-\d{2}$/.test(String(c && c.birthdate)) ? c.birthdate : '';
      if (!customer.name) throw err(400, 'Enter your name');
      if (!customers.EMAIL.test(customer.email)) throw err(400, 'Enter a valid email address');
      if (delivery === 'ship') {
        customer.country = (customer.country || countryList(s)[0] || 'NL').toUpperCase();
        if (!countryList(s).includes(customer.country)) throw err(400, 'We do not deliver to this country');
        // the address as its country writes it (./address-formats.js): the fields of that country, its postal code
        const { address, errors } = addr.compose(customer.country, c || {});
        if (errors.length) throw Object.assign(err(400, T(errors[0].message, ...(errors[0].args || []).map((x) => T(x)))), { field: errors[0].field });
        for (const k of ['street', 'address2', 'district', 'city', 'region', 'postal_code']) customer[k] = address[k] || '';
        for (const k of ['address2', 'district', 'region']) if (!customer[k]) delete customer[k];
      } else if (customer.street) customer.country = (customer.country || 'NL').toUpperCase().slice(0, 2);
      return customer;
    };

    shopApi.post('/checkout', async (req, res, next) => {
      try {
        { const c = await captcha.check(req, 'checkout'); if (!c.ok) throw err(c.status, c.error); }
        const s = settings();
        if (s.storefront === false) throw err(404, 'This site has no shop');
        if (!s.checkout_enabled) throw err(503, 'Checkout is closed at the moment');
        const win = orderWindow(s);
        if (!win.open) throw err(403, win.message);
        const t = security.throttle('checkout:' + req.ip, 20, 10 * 60 * 1000);
        if (t.blocked) throw err(429, 'Too many attempts, please wait a few minutes');
        t.hit();
        const delivery = req.body.delivery === 'pickup' && s.pickup ? 'pickup' : req.body.delivery === 'point' && ship.pointsProvider(s) ? 'point' : 'ship';
        const point = delivery === 'point' ? await shipments.checkPoint(s, req.body.point, countryList(s)) : null;
        let me = accountsOn(s) ? customers.current(req) : null;
        const customer = cleanCustomer(req.body.customer, delivery, s);
        if (me) customer.email = me.email; // orders of an account go to its own address
        await checkLocal(req.body, customer, delivery, s);
        // an account made during checkout (guest checkout, "create an account")
        if (!me && accountsOn(s) && req.body.create_account) {
          const c = await customers.create({ email: customer.email, name: customer.name, phone: customer.phone, password: req.body.password, marketing: !!req.body.marketing });
          customers.signIn(req, res, c.id, 'checkout');
          sendWelcome(req, c).catch(() => {});
          me = c;
        }
        if (!me && accountsOn(s) && s.guest_checkout === false) throw err(401, 'Sign in or create an account to order');
        if (s.terms_url && !req.body.terms) throw err(400, 'Please accept the terms and conditions');
        // the payment method: a key from the checkout (provider or provider:method); the first one when none is given
        const wanted = String(req.body.method || req.body.provider || '');
        // ordering ahead: a time within the opening hours; required while the shop is closed
        let slot = null;
        if (s.order_ahead && req.body.when && req.body.when !== 'asap') {
          slot = local.slotOf(hoursOf(s), now(), req.body.when, aheadOpts(s));
          if (!slot) throw err(400, T('This time is not available any more. Choose another time.'));
        }
        if (win.later && !slot) throw err(400, T('We are closed right now. Choose a time to pick up or have your order delivered.'));
        let cart = priceCart(req.body.items, s, { delivery });
        if (!cart.lines.length) throw err(400, 'Your cart is empty');
        const option = pay.choose(s, wanted || cart.methods_offered[0], cart.total_cents);
        if (!option) throw err(400, cart.methods_offered.length ? 'Choose how you want to pay' : pay.available(s).length ? 'This payment method is not available for this amount' : 'Payments are not set up yet');
        cart = priceCart(req.body.items, s, { delivery, method: option.id });
        for (const check of CHECKOUT_CHECKS) await check({ customer, lines: cart.lines, delivery, s, T });
        const provider = pay.get(option.provider);

        const token = crypto.randomBytes(18).toString('base64url');
        const year = new Date().getFullYear();
        const seq = d().prepare('SELECT COUNT(*) + 1 n FROM orders WHERE number LIKE ?').get(`${s.order_prefix}-${year}-%`).n;
        const number = `${s.order_prefix}-${year}-${String(seq).padStart(4, '0')}`;
        const r = d().prepare(`INSERT INTO orders (number, token, status, customer, items, note, subtotal_cents, shipping_cents, vat_cents, total_cents, currency, payment_mode, payment_provider, delivery, customer_id, deposit_cents,
            payment_option, payment_fee_cents, payment_cost_cents)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(number, token, 'pending_payment', JSON.stringify(customer), JSON.stringify(cart.lines.map(({ stock, ...l }) => l)),
          String(req.body.note || '').slice(0, 1000), cart.subtotal_cents, cart.shipping_cents, cart.vat_cents, cart.total_cents, cart.currency, s.mode, provider.id, delivery, me ? me.id : null, cart.deposit_cents || 0,
          option.id, cart.payment_fee_cents, cart.payment_cost_cents);
        const orderId = r.lastInsertRowid;
        if (slot || cart.discount_cents) d().prepare('UPDATE orders SET wanted_at = ?, discount_cents = ? WHERE id = ?').run(slot ? `${slot.date} ${slot.time}` : null, cart.discount_cents || 0, orderId);
        if (slot) event(orderId, 'created', `${delivery === 'pickup' ? 'Pick-up' : 'Delivery'} wanted at ${slot.date} ${slot.time}`);
        if (cart.discount_cents) event(orderId, 'created', `Volume discount ${cart.discount_percent}%: ${h.money(cart.discount_cents, cart.currency)}`);
        if (point) d().prepare('UPDATE orders SET pickup_point = ? WHERE id = ?').run(JSON.stringify(point), orderId);
        event(orderId, 'created', `Order placed by ${customer.email}${me ? ' (account)' : ''} · ${pay.label(option.id, provider.id)}${cart.payment_fee_cents ? ' (payment costs ' + h.money(cart.payment_fee_cents, cart.currency) + ')' : ''} · ${delivery === 'pickup' ? 'pick-up' : point ? 'pick-up point ' + point.name + ' (' + point.carrier + ')' : 'delivery'}`);
        if (me && delivery === 'ship' && req.body.save_address !== false) customers.rememberAddress(me.id, customer);
        if (me && (customer.phone && !me.phone)) d().prepare('UPDATE customers SET phone = ? WHERE id = ?').run(customer.phone, me.id);

        const lang = String((db.getSetting('site', {}) || {}).language || 'en').slice(0, 2);
        const payment = await payOrder({ order: loadOrder('id', orderId), option, cart, s, base: baseUrl(req), lang, coin: req.body.coin });
        io.to('admins').emit('order:created', { id: orderId, number, total_cents: cart.total_cents });
        res.json({ checkoutUrl: payment.checkoutUrl, redirect: payment.redirect, orderUrl: `/order/${token}` });
      } catch (e) { next(e); }
    });

    // back from the provider: ask it (PayPal captures here) and show the order
    shopApi.get('/pay/:provider/return/:token', async (req, res) => {
      let o = loadOrder('token', req.params.token);
      if (!o) return res.redirect('/cart');
      const p = pay.get(o.payment_provider);
      if (o.status === 'pending_payment' && p && p.returned) {
        const r = p.returned(req.query, pay.cfgFor(settings(), p.id, o.payment_mode), o);
        if (r) o = applyPayment(o, r, io);
      }
      if (o.status === 'pending_payment') await refresh(o, io);
      res.redirect(`/order/${o.token}`);
    });
    // cancelled at the provider: still unpaid there → the order is cancelled, the cart stays
    shopApi.get('/pay/:provider/cancel/:token', async (req, res) => {
      let o = loadOrder('token', req.params.token);
      if (!o) return res.redirect('/cart');
      if (o.status === 'pending_payment') {
        o = await refresh(o, io);
        if (o.status === 'pending_payment') {
          d().prepare("UPDATE orders SET status = 'canceled', updated_at = datetime('now') WHERE id = ?").run(o.id); event(o.id, 'payment', 'Cancelled by the customer at ' + ((pay.get(o.payment_provider) || {}).name || 'the payment page'));
          if (o.source) modulePay.changed(loadOrder('id', o.id), 'canceled');
        }
      }
      res.redirect(`/order/${o.token}`);
    });

    shopApi.get('/order/:token/status', async (req, res) => {
      let o = loadOrder('token', req.params.token);
      if (!o) return res.status(404).json({ error: 'Not found' });
      if (o.status === 'pending_payment') o = await refresh(o, io);
      res.json({ status: o.status, title: STATUS_COPY[o.status] && STATUS_COPY[o.status][0], payment: payView(o) });
    });
    // the customer acting on a payment from the order page (Kraken: choose a coin, a new price, a wallet's transaction,
    // and in test mode: simulate the payment)
    shopApi.post('/order/:token/pay', async (req, res, next) => {
      try {
        const o = loadOrder('token', req.params.token);
        if (!o) return res.status(404).json({ error: 'Not found' });
        const p = pay.get(o.payment_provider);
        if (!p || !p.action || o.status !== 'pending_payment') throw err(400, 'There is nothing to do for this order');
        const t = security.throttle('orderpay:' + req.ip, 60, 10 * 60 * 1000);
        if (t.blocked) throw err(429, 'Too many attempts, please wait a few minutes');
        t.hit();
        const r = await p.action(o, pay.cfgFor(settings(), p.id, o.payment_mode), req.body || {});
        await refresh(loadOrder('id', o.id), io);
        res.json(r || { ok: true });
      } catch (e) { next(e); }
    });

    // a site module's payment (./module-pay.js): the way to pay the customer chose on the order page (10 Dec 2026)
    shopApi.post('/order/:token/choose', async (req, res) => {
      const o = loadOrder('token', req.params.token);
      if (!o || !o.source) return res.status(404).json({ error: 'Not found' });
      const t = security.throttle('orderchoose:' + req.ip, 30, 10 * 60 * 1000);
      if (t.blocked) return res.redirect(303, `/order/${o.token}?e=busy`);
      t.hit();
      try {
        const r = await modulePay.pick(o, String((req.body || {}).method || ''), { base: baseUrl(req), retry: true });
        res.redirect(303, r.redirect);
      } catch (e) {
        console.warn(`[shop] ${o.number}: ${e.message}`);
        res.redirect(303, `/order/${o.token}?e=1`);
      }
    });

    // ---- customer accounts ----
    const T = (x, ...a) => ui.t((db.getSetting('site', {}) || {}).language, x, ...a);
    const needAccounts = (req, res, next) => (accountsOn(settings()) ? next() : res.status(404).json({ error: 'Customer accounts are off' }));
    const me = (req) => { const c = customers.current(req); if (!c) throw err(401, 'Please sign in'); return c; };
    async function sendWelcome(req, c) {
      const t = customers.token(c.id, 'verify', 72);
      const base = baseUrl(req);
      return require('../mail').send('customer_welcome', c.email, { customer: { name: c.name || c.email, email: c.email }, verify_url: `${base}/account/verify?token=${t}`, account_url: `${base}/account` });
    }
    const meJson = (req) => {
      const c = customers.current(req);
      if (!c) return { customer: null };
      return { customer: customers.row(c), providers: d().prepare('SELECT provider, email FROM customer_identities WHERE customer_id = ?').all(c.id),
        orders: d().prepare('SELECT id, number, token, status, total_cents, currency, created_at FROM orders WHERE customer_id = ? ORDER BY id DESC LIMIT 100').all(c.id).map(({ id, ...o }) => ({ ...o, parcels: shipments.publicList(id) })) };
    };
    shopApi.get('/account', needAccounts, (req, res) => res.json(meJson(req)));
    shopApi.post('/account/login', needAccounts, async (req, res, next) => {
      try {
        { const c = await captcha.check(req, 'login'); if (!c.ok) throw err(c.status, c.error); }
        const login = String(req.body.email || '').trim();
        const t = security.throttle('shoplogin:' + req.ip + ':' + login.toLowerCase(), 8), t2 = security.throttle('shoplogin-ip:' + req.ip, 30);
        if (t.blocked || t2.blocked) throw err(429, 'Too many attempts. Wait a few minutes or ask for a new password.');
        // an email address, or a name a site module knows (customers.addLoginName)
        const found = await customers.byLogin(login);
        if (found && found.error) { t.hit(); t2.hit(); throw err(found.status || 401, found.error); }
        const email = found ? found.email : login.toLowerCase();
        const c = d().prepare('SELECT * FROM customers WHERE email = ?').get(email);
        const ok = await customers.verify(req.body.password, c || {});
        if (!ok || !c || c.disabled) { t.hit(); t2.hit(); security.audit('shop_customer_login_failed', { ip: req.ip, ua: req.get('user-agent'), email }); throw err(401, c && c.disabled ? 'This account is disabled. Please contact us.' : 'The email address or password is not right'); }
        t.reset();
        customers.signIn(req, res, c.id, 'password');
        req._customer = c;
        res.json(meJson(req));
      } catch (e) { next(e); }
    });
    shopApi.post('/account/register', needAccounts, async (req, res, next) => {
      try {
        { const c = await captcha.check(req, 'login'); if (!c.ok) throw err(c.status, c.error); }
        const t = security.throttle('shopregister:' + req.ip, 10, 60 * 60 * 1000);
        if (t.blocked) throw err(429, 'Too many new accounts from this address. Please try again later.');
        t.hit();
        const c = await customers.create({ email: req.body.email, name: req.body.name, password: req.body.password, phone: req.body.phone, marketing: !!req.body.marketing });
        customers.signIn(req, res, c.id, 'register');
        req._customer = c;
        sendWelcome(req, c).catch((e) => console.warn('[shop] welcome mail', e.message));
        res.status(201).json(meJson(req));
      } catch (e) { next(e); }
    });
    shopApi.post('/account/logout', (req, res) => { customers.signOut(req, res); res.json({ ok: true }); });
    shopApi.post('/account/forgot', needAccounts, async (req, res, next) => {
      try {
        { const c = await captcha.check(req, 'login'); if (!c.ok) throw err(c.status, c.error); }
        const email = String(req.body.email || '').trim().toLowerCase();
        const t = security.throttle('shopforgot:' + req.ip, 6);
        if (t.blocked) throw err(429, 'Too many requests. Please try again later.');
        t.hit();
        const c = d().prepare('SELECT * FROM customers WHERE email = ? AND disabled = 0').get(email);
        if (c) {
          const tk = customers.token(c.id, 'reset', 1);
          require('../mail').send('customer_password_reset', c.email, { customer: { name: c.name || c.email, email: c.email }, reset_url: `${baseUrl(req)}/account/reset?token=${tk}` }).catch(() => {});
        }
        res.json({ ok: true }); // the same answer either way: no way to find out who has an account
      } catch (e) { next(e); }
    });
    shopApi.post('/account/reset', needAccounts, async (req, res, next) => {
      try {
        { const c = await captcha.check(req, 'login'); if (!c.ok) throw err(c.status, c.error); }
        const p = await customers.hash(req.body.password); // checks the length before the link is used up
        const c = customers.useToken(req.body.token, 'reset');
        if (!c) throw err(400, 'This link has expired or was used already. Ask for a new one.');
        d().prepare('UPDATE customers SET pass_hash = ?, pass_salt = ?, verified = 1 WHERE id = ?').run(p.pass_hash, p.pass_salt, c.id);
        d().prepare('DELETE FROM customer_sessions WHERE customer_id = ?').run(c.id);
        customers.linkGuestOrders({ ...c, verified: 1 });
        customers.signIn(req, res, c.id, 'reset');
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
    shopApi.put('/account', needAccounts, (req, res, next) => {
      try {
        const c = me(req), b = req.body || {};
        if (b.name !== undefined) d().prepare('UPDATE customers SET name = ? WHERE id = ?').run(String(b.name).trim().slice(0, 150), c.id);
        if (b.phone !== undefined) d().prepare('UPDATE customers SET phone = ? WHERE id = ?').run(String(b.phone).trim().slice(0, 40), c.id);
        if (b.marketing !== undefined && !!b.marketing !== !!c.marketing) { d().prepare('UPDATE customers SET marketing = ? WHERE id = ?').run(b.marketing ? 1 : 0, c.id); customers.newsletter(c.email, c.name, !!b.marketing); }
        if (Array.isArray(b.addresses)) d().prepare('UPDATE customers SET addresses = ? WHERE id = ?').run(JSON.stringify(b.addresses.map(customers.cleanAddress).filter(Boolean).slice(0, 10)), c.id);
        req._customer = undefined;
        res.json(meJson(req));
      } catch (e) { next(e); }
    });
    shopApi.post('/account/password', needAccounts, async (req, res, next) => {
      try {
        const c = me(req);
        if (String(c.pass_hash).startsWith('scrypt$') && !(await customers.verify(req.body.current, c))) throw err(400, 'Your current password is not right');
        const p = await customers.hash(req.body.password);
        d().prepare('UPDATE customers SET pass_hash = ?, pass_salt = ? WHERE id = ?').run(p.pass_hash, p.pass_salt, c.id);
        // other devices are signed out
        const cur = security.parseCookies(req.headers.cookie)[customers.COOKIE];
        d().prepare('DELETE FROM customer_sessions WHERE customer_id = ? AND id != ?').run(c.id, crypto.createHash('sha256').update(String(cur)).digest('hex'));
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
    shopApi.post('/account/verify-again', needAccounts, async (req, res, next) => {
      try { const c = me(req); if (!c.verified) await sendWelcome(req, c); res.json({ ok: true }); } catch (e) { next(e); }
    });
    shopApi.delete('/account', needAccounts, async (req, res, next) => {
      try {
        const c = me(req);
        if (String(c.pass_hash).startsWith('scrypt$') ? !(await customers.verify(req.body && req.body.password, c)) : String(req.body && req.body.email || '').toLowerCase() !== c.email) {
          throw err(400, String(c.pass_hash).startsWith('scrypt$') ? 'Enter your password to delete your account' : 'Type your email address to delete your account');
        }
        customers.signOut(req, res);
        d().prepare('DELETE FROM customers WHERE id = ?').run(c.id); // orders stay for the books, without the account
        security.audit('shop_customer_deleted', { ip: req.ip, email: c.email, detail: 'by the customer' });
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
    app.use('/shop-api', shopApi);

    // sign in with Google, Microsoft or Apple: through the CMS's providers and redirect addresses (which ones, in which
    // order: Admin → Sign-in providers, the auth module's sites.js)
    require('../auth').registerPurpose('shop', {
      label: 'Shop: customer accounts',
      allowed: () => require('../../core/modules').isEnabled('shop') && accountsOn(settings()),
      async finish({ req, res, provider, claims, email, verified, name, next }) {
        const cur = customers.current(req);
        const c = customers.social({ provider, claims, email, verified, name }, cur ? cur.id : null);
        customers.signIn(req, res, c.id, provider);
        customers.hop(res, next || '/account', T('Signing you in…'));
      },
      // back where the sign-in started (the checkout: /cart#details), with the reason; else the account page
      fail(req, res, message, info = {}) {
        const back = info && /^\/(?!\/)[^\s]*$/.test(String(info.next || '')) ? String(info.next) : '/account';
        const [path, hash] = back.split('#');
        customers.hop(res, `${path}${path.includes('?') ? '&' : '?'}error=${encodeURIComponent(message)}${hash ? '#' + hash : ''}`, message);
      },
    });

    // ---- public pages rendered through the theme layout (in the site's language) ----
    // the product page (10 Dec 2026): breadcrumb, the shop's categories, a photo gallery, the options (size, colour …),
    // quantity and "Add to cart", the description and more products of its category (catalog.productPage). Every
    // variant's address shows the product; ?variant=<id> (the cart's link) has every option of that variant chosen.
    // On a site in several languages also /<lang>/product/<slug>, in that language.
    app.get(['/product/:slug', '/:lang/product/:slug'], gate, (req, res, next) => {
      if (settings().storefront === false) return next(); // no shop on this site, only payments (10 Dec 2026)
      const i18n = require('../../core/i18n');
      if (req.params.lang && (!i18n.multi() || !i18n.languages().includes(req.params.lang))) return next();
      const lang = req.params.lang || i18n.fromPath(req.path) || i18n.defaultLang();
      const Tl = (x, ...a) => ui.t(lang, x, ...a);
      let p = d().prepare('SELECT * FROM products WHERE slug = ? AND active = 1').get(req.params.slug);
      if (!p) return next();
      const want = +req.query.variant || 0;
      if (want && want !== p.id && p.group_key) { const q = d().prepare('SELECT * FROM products WHERE id = ? AND group_key = ? AND active = 1').get(want, p.group_key); if (q) p = q; }
      // ?colour=Black (a card's colour swatch, 15 Dec 2026): that colour chosen, its size still to choose; and every option
      // of a card (?colour=Glossy&model=iPhone%2012): the variant with the most of them, each chosen in the buy form
      let chosen = !want && p.group_key ? catalog.chosenFrom(V.family(d(), p), req.query) : {};
      if (Object.keys(chosen).length) {
        const vs = d().prepare('SELECT * FROM products WHERE group_key = ? AND active = 1 ORDER BY CASE WHEN stock = 0 THEN 1 ELSE 0 END, sort, id').all(p.group_key);
        const score = (v) => { const o = V.readOptions(v); return Object.entries(chosen).filter(([k, x]) => o[k] === x).length; };
        let best = null, bs = 0;
        for (const v of vs) { const n = score(v); if (n > bs) { best = v; bs = n; } }
        if (best) { p = best; const o = V.readOptions(best); chosen = Object.fromEntries(Object.entries(chosen).filter(([k, x]) => o[k] === x)); }
      }
      // the texts in the page's language (./translate.js), the original where there is no translation
      p = TR.one(p, lang);
      const fam = TR.localizeFamily(V.family(d(), p), lang);
      const shop = pages.shopPage(lang);
      // with colour cards on (15 Dec 2026) the menu counts and the related products are per colour (and per phone …), as
      // in the shop
      const split = catalog.splitOn(settings());
      const perColour = split.some((x) => x.name === 'Colour');
      const tree = CT.tree(d(), { lang, split });
      const cats = tree.flat;
      const fk = catalog.famKey(p);
      // more from its category, then from the categories beside it (the same parent), then the rest; never this
      // product itself (none of its colours)
      const near = p.category ? CT.filterSql(p.category) : null;
      const more = (o) => catalog.rows(d(), { ...o, exclude: fk, split });
      let related = near ? more({ where: ['active = 1', near.sql], args: near.args, limit: 8 }) : [];
      const path = p.category ? CT.pathOf(p.category, { lang }) : [];
      if (related.length < 4 && path.length > 1) {
        const up = CT.filterSql(path[path.length - 2].category), seen = new Set(related.map(catalog.cardKey));
        related = related.concat(more({ where: ['active = 1', up.sql], args: up.args, limit: 8 }).filter((r) => !seen.has(catalog.cardKey(r))).slice(0, 8 - related.length));
      }
      if (related.length < 4) { const seen = new Set(related.map(catalog.cardKey)); related = related.concat(more({ where: ['active = 1'], order: 'featured DESC, sort, id', limit: 16 }).filter((r) => !seen.has(catalog.cardKey(r))).slice(0, 8 - related.length)); }
      related = TR.localize(related, lang);
      const colourName = (v) => TR.colourName(v, lang);
      // title, description, canonical address (every variant's address and ?variant= point at the product), Open Graph /
      // X product tags, JSON-LD Product or ProductGroup with its variants, breadcrumb and hreflang (./seo.js)
      const S = seo.productPage(req, p, { lang, fam, path });
      const html = catalog.productPage({ p: { ...p, description: security.sanitizeHtml(p.description || '') }, fam, T: Tl, h, cats, related, shop, all: !!want, lang, alt: S.alt, tree, path, swatches: perColour ? null : catalog.swatches(d(), related), colourName, chosen });
      render.custom(req, res, { title: S.title, description: S.description, noindex: S.noindex, html, extra: S.extra });
    });
    // the buy dialog's content for a product (shop.js opens it from a Buy button): its photo, name, options, quantity and
    // "Add to cart", in the page's language (?lang= or the X-Hemweb-Lang header)
    app.get('/shop-api/product/:id/buy', gate, (req, res) => {
      if (settings().storefront === false) return res.status(404).json({ error: 'Not found' });
      const p = d().prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(+req.params.id);
      if (!p) return res.status(404).json({ error: 'This product is no longer for sale' });
      const raw = String(req.query.lang || req.get('x-hemweb-lang') || '').toLowerCase().slice(0, 2);
      const lang = /^[a-z]{2}$/.test(raw) ? raw : siteLang();
      const Tl = (x, ...a) => ui.t(lang, x, ...a);
      const fam = TR.localizeFamily(V.family(d(), TR.one(p, lang)), lang);
      // the options of the card whose Buy button opened it (?model=iPhone%2012&colour=Glossy, 15 Dec 2026): chosen
      const chosen = catalog.chosenFrom(fam, req.query);
      res.set('Cache-Control', 'no-store').json({ id: p.id, name: fam.base, html: catalog.dialogBody(fam, { T: Tl, h, lang, catLabel: p.category ? CT.label(p.category, lang) : '', colourName: (v) => TR.colourName(v, lang), chosen }), close: Tl('Close') });
    });

    // coin logos for the crypto payments (payments/coin-logos.js), also for other sites
    require('./payments/coin-logos').routes(app);
    // the rate for prices shown in a coin (payments/coin-price.js)
    require('./payments/coin-price').routes(app);
    app.get('/cart', gate, (req, res, next) => {
      const s = settings();
      if (s.storefront === false) return next();
      const w = orderWindow(s);
      render.custom(req, res, { title: T('Cart'), html: pages.checkout({ s, T, h, ordering: { open: w.open, message: w.message, ...(w.later ? { later: true } : {}) }, ahead: s.order_ahead ? { required: !!w.later, slots: slotsOf(s) } : null, customer: accountsOn(s) ? customers.current(req) : null, providers: pay.available(s), social: accountsOn(s) ? require('../auth').providersFor('shop') : [], lang: (db.getSetting('site', {}) || {}).language || 'en',
        points: ship.pointsProvider(s) ? { label: ship.conf(s).points_label || T('Pick-up point'), cents: shipments.pointCents(s), carriers: ship.pointCarriers(s) } : null }), noindex: true });
    });

    app.get('/order/:token', gate, async (req, res, next) => {
      let o = loadOrder('token', req.params.token);
      if (!o) return next();
      // a site module's payment (./module-pay.js): back to the module once done, or the choice of how to pay
      if (o.source && await modulePay.page(req, res, o, { render, h, error: String(req.query.e || '').slice(0, 10) })) return;
      if (o.status === 'pending_payment') o = await refresh(o, io);
      const p = pay.get(o.payment_provider);
      const bank = p && p.id === 'bank' && o.status === 'pending_payment' ? p.instructions(pay.cfgFor(settings(), 'bank', o.payment_mode), o) : null;
      const s = settings();
      const signedIn = accountsOn(s) && customers.current(req);
      render.custom(req, res, { title: `${T('Order')} ${o.number}`, html: pages.order({ o, T, h, copy: (STATUS_COPY[o.status] || [o.status, '']).map((x) => T(x)), bank, provider: p, payLink: p && p.payLink && o.status === 'pending_payment' && o.payment_url ? o.payment_url : '', payView: payView(o), methodName: pay.label(o.payment_option, o.payment_provider), pickup: o.delivery === 'pickup' ? s : null, parcels: shipments.publicList(o.id), carrierName: shipments.carrierName, signedIn: !!signedIn && signedIn.id === o.customer_id })
        // without a storefront the shop's script is not on every page; the order page needs it (status, crypto)
        + (s.storefront === false ? '<script src="/shop-assets/shop.js" defer></script>' : ''), noindex: true });
    });

    // the account pages
    app.get('/account', gate, (req, res, next) => {
      const s = settings();
      if (!accountsOn(s) || s.storefront === false) return next();
      const c = customers.current(req);
      const data = c ? meJson(req) : null;
      render.custom(req, res, { title: c ? T('My account') : T('Sign in'), html: c ? pages.account({ data, T, h, s, countries: countryList(s), lang: (db.getSetting('site', {}) || {}).language || 'en' }) : pages.signIn({ T, h, names: customers.loginNamesOn(), social: require('../auth').providersFor('shop'), error: String(req.query.error || '').slice(0, 300), next: /^\/(?!\/)/.test(String(req.query.next || '')) ? String(req.query.next) : '/account' }), noindex: true });
    });
    app.get('/account/auth/:provider', gate, (req, res, next) => {
      if (settings().storefront === false) return next();
      const nxt = /^\/(?!\/)[^\s]*$/.test(String(req.query.next || '')) ? String(req.query.next) : '/account';
      res.redirect(`/admin/auth/start/${encodeURIComponent(req.params.provider)}?for=shop&next=${encodeURIComponent(nxt)}`);
    });
    app.get('/account/reset', gate, (req, res, next) => {
      if (!accountsOn(settings()) || settings().storefront === false) return next();
      render.custom(req, res, { title: T('Choose a new password'), html: pages.reset({ T, h, token: String(req.query.token || '').slice(0, 80) }), noindex: true });
    });
    app.get('/account/verify', gate, (req, res, next) => {
      if (!accountsOn(settings()) || settings().storefront === false) return next();
      const c = customers.useToken(req.query.token, 'verify');
      if (c) { d().prepare('UPDATE customers SET verified = 1 WHERE id = ?').run(c.id); customers.linkGuestOrders({ ...c, verified: 1 }); }
      res.redirect(c ? '/account?verified=1' : '/account?error=' + encodeURIComponent(T('This link has expired or was used already.')));
    });
  },
};

// webshop SEO (./seo.js): /shop-sitemap.xml, /shop-feed.xml, robots.txt lines, a product's SEO fields (10 Dec 2026)
seo.extend(module.exports);
// categories as a tree and product translations (15 Dec 2026): their tables, admin routes and background work
CT.extend(module.exports);
TR.extend(module.exports);
