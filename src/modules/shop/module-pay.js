'use strict';
/*
 * Payments for a site's own module (10 Dec 2026). A site module that sells something of its own (TheorieDelft: its
 * courses, practice packages and e-books) lets its customers pay through this shop's checkout, with every payment method
 * the owner switched on under Shop → Payments (Mollie, Stripe, PayPal, bank transfer, bunq, crypto, …), instead of
 * talking to one payment provider itself. On the shop module as `pay` (and `modulePay`):
 *
 *   pay.options(cents, { lang })   → [{ id, name, provider, method, icons: [{ src, alt }], fee_cents, manual }] what a
 *                                    customer can pay this amount with now ([]: no payments set up, or checkout off)
 *   await pay.start({ source, meta, cents, vat_rate, description, customer: { name, email }, method, returnUrl, base, lang })
 *                                  → { id: 'xms_…', token, number, redirect }. One option in total, or the method asked
 *                                    for: straight to that provider's payment page. Several: the order page, where the
 *                                    customer chooses (/order/<token>).
 *   await pay.get(id)              → { id, status: open | paid | failed | canceled | expired | refunded, amount_cents,
 *                                    price_cents, fee_cents, refunded_cents, method, meta, number } (asks the provider
 *                                    while the payment is open), or null
 *   await pay.refund(id, cents, note) → { id: 'xmsre_…', status, cents } through the provider (no mail from the shop)
 *   pay.refunds(id)                → [{ id, cents, status, via, note, created_at }]
 *   pay.onChange(source, fn)       → fn(payment, kind) when one of the source's payments changes: kind is paid,
 *                                    canceled, expired, failed or 'refund' (a refund made in the admin or at the
 *                                    provider); pay.onPaid(source, fn): only when paid
 *   pay.formHosts()                → the payment pages' hosts, for a site's Content-Security-Policy form-action (a form
 *                                    that starts a payment is redirected there, and browsers check that redirect)
 * Such an order is an ordinary order (Orders, Finance, refunds in the admin) with one line, delivery 'none', no shipping
 * and none of the shop's order mails: the module sends its own. Once paid it is completed (there is nothing to ship).
 * After paying, or cancelling, the customer goes back to returnUrl. Customers never see the provider's name.
 */
const crypto = require('crypto');
const db = require('../../core/db');
const ui = require('../../core/ui-i18n');
const pay = require('./payments');

const err = (status, message) => Object.assign(new Error(message), { status });
const PAID = ['paid', 'processing', 'shipped', 'completed'];
const STATUS = { pending_payment: 'open', paid: 'paid', processing: 'paid', shipped: 'paid', completed: 'paid', canceled: 'canceled', expired: 'expired', failed: 'failed', refunded: 'refunded' };
// the logo of a payment method (public/shop/pay/<file>.svg), by the method's id at its provider
const ICON = { ideal: 'ideal', creditcard: 'card', card: 'card', cards: 'card', bancontact: 'bancontact', paypal: 'paypal', applepay: 'applepay', klarna: 'klarna',
  banktransfer: 'bank', sepa_debit: 'bank', tikkie: 'ideal', bunqme: 'ideal' };
const ALT = { ideal: 'iDEAL | Wero', card: 'Credit card', bancontact: 'Bancontact', paypal: 'PayPal', applepay: 'Apple Pay', klarna: 'Klarna', bank: 'Bank transfer', wallet: 'Pay online' };
// where each provider's payment page lives (for a form-action policy); providers without a page of their own (bank
// transfer, crypto, a payment link) show how to pay on the order page
const HOSTS = {
  mollie: ['https://www.mollie.com', 'https://*.mollie.com'], stripe: ['https://checkout.stripe.com'], paypal: ['https://www.paypal.com', 'https://www.sandbox.paypal.com'],
  skrill: ['https://pay.skrill.com'], rabo: ['https://*.rabobank.nl', 'https://*.rabobank.com', 'https://*.rabosmartpay.nl'], paynl: ['https://*.pay.nl'],
  revolut: ['https://*.revolut.com'], bunq: ['https://bunq.me', 'https://*.bunq.me', 'https://*.bunq.com'],
};
// Dutch for this file's texts, also before the CMS's own Dutch has them (src/i18n/nl.json goes first)
const NL = {
  'Credit card': 'Creditcard', 'Bank transfer': 'Bankoverschrijving', 'SEPA Direct Debit': 'SEPA-incasso', 'Pay online': 'Online betalen',
  'iDEAL, card or Bancontact': 'iDEAL, creditcard of Bancontact', 'Card, iDEAL or Bancontact': 'Creditcard, iDEAL of Bancontact', 'Card or Apple Pay': 'Creditcard of Apple Pay',
  'Choose how you want to pay': 'Kies hoe je wilt betalen', 'Order': 'Bestelling', 'payment costs': 'betaalkosten', 'Cancel and go back': 'Annuleren en teruggaan',
  'That did not work. Choose another way to pay or try again.': 'Dat lukte niet. Kies een andere manier van betalen of probeer het opnieuw.',
  'Paying online is not possible at the moment. Please try again later.': 'Online betalen kan op dit moment niet. Probeer het later opnieuw.',
  'Too many attempts, please wait a few minutes': 'Te veel pogingen, wacht een paar minuten',
};
function tt(lang, s, ...args) {
  const l = String(lang || 'en').slice(0, 2);
  let out = ui.t(l, s);
  if (out === s && l === 'nl' && NL[s]) out = NL[s];
  for (const a of args) out = out.replace('{}', a);
  return out;
}

/**
 * deps (from the shop module): settings, loadOrder, event, applyPayment, refresh, recordRefund, siteLang, base();
 * attach({ io, payOrder }) when the shop's routes are set up.
 */
module.exports = function modulePay(deps) {
  let io = null, payOrder = null;
  const handlers = new Map();   // source → [{ fn, only }]

  const siteLang = () => (deps.siteLang ? deps.siteLang() : 'en');
  const metaOf = (o) => { try { return JSON.parse(o.source_meta || '{}'); } catch { return {}; } };
  const byId = (id) => {
    if (!/^xms_[a-f0-9]{8,40}$/.test(String(id || ''))) return null;
    const r = db.get().prepare('SELECT id FROM orders WHERE source_id = ?').get(String(id));
    return r ? deps.loadOrder('id', r.id) : null;
  };

  // the name customers see: the owner's label, or the method's own name, never the provider's ("… (Mollie)" goes)
  function nameOf(o, lang) {
    const n = String(o.name || '').replace(/\s*\([^)]*\)\s*$/, '').trim() || o.name;
    return tt(lang, n);
  }
  function iconsOf(o, lang) {
    // crypto: the coins it takes right now (their own logos)
    if (Array.isArray(o.icons) && o.icons.length) return o.icons.slice(0, 4).map((c) => ({ src: c.icon, alt: c.name || c.symbol || '' }));
    const p = pay.get(o.provider);
    let ids = [o.method];
    // a provider's own page with several methods: the logos of the first of them
    if (p && o.method === 'page') ids = pay.methodsOf(p).slice(1).filter((m) => m.split !== false).map((m) => m.id);
    const files = [...new Set(ids.map((m) => ICON[m]).filter(Boolean))].slice(0, 3);
    if (!files.length) files.push(o.manual ? 'bank' : ['stripe', 'revolut'].includes(o.provider) ? 'card' : 'wallet');
    return files.map((f) => ({ src: `/shop-assets/pay/${f}.svg`, alt: tt(lang, ALT[f]) }));
  }
  const viewOf = (o, s, cents, lang) => ({
    id: o.id, name: nameOf(o, lang), provider: o.provider, method: o.method, icons: iconsOf(o, lang), manual: !!o.manual,
    fee_cents: cents === undefined ? 0 : pay.feeFor(s, o.id, cents).fee_cents,
  });

  function options(cents, { lang } = {}) {
    const s = deps.settings();
    if (s.checkout_enabled === false) return [];
    const amount = cents === undefined || cents === null ? undefined : Math.round(Number(cents));
    return pay.available(s, amount).map((o) => viewOf(o, s, amount, lang || siteLang()));
  }

  function nextNumber(s) {
    const year = new Date().getFullYear();
    const seq = db.get().prepare('SELECT COUNT(*) + 1 n FROM orders WHERE number LIKE ?').get(`${s.order_prefix}-${year}-%`).n;
    return `${s.order_prefix}-${year}-${String(seq).padStart(4, '0')}`;
  }

  async function start({ source, meta = {}, cents, vat_rate = 21, description = '', customer = {}, method = '', returnUrl = '', base = '', lang } = {}) {
    source = String(source || '');
    if (!/^[a-z0-9][a-z0-9_.-]{0,39}$/.test(source)) throw err(400, 'pay.start: source must be a short id such as "theoriedelft"');
    const amount = Math.round(Number(cents));
    if (!Number.isFinite(amount) || amount < 1 || amount > 100000000) throw err(400, 'pay.start: cents must be a positive amount in cents');
    const email = String(customer.email || '').trim().slice(0, 254);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw err(400, 'pay.start: the customer needs an e-mail address');
    const back = String(returnUrl || '').trim().slice(0, 500);
    if (back && !/^(https?:\/\/|\/(?!\/))/.test(back)) throw err(400, 'pay.start: returnUrl must be an http(s) address or a path on this site');
    const metaJson = JSON.stringify(meta && typeof meta === 'object' ? meta : {});
    if (metaJson.length > 4000) throw err(400, 'pay.start: meta is too long');
    const s = deps.settings();
    if (s.checkout_enabled === false) throw err(503, 'Checkout is closed at the moment');
    const offered = pay.available(s, amount);
    if (!offered.length) throw err(503, pay.available(s).length ? 'No payment method is available for this amount' : 'Payments are not set up yet');
    const chosen = method ? pay.choose(s, String(method), amount) : offered.length === 1 ? offered[0] : null;
    if (method && !chosen) throw err(400, 'This payment method is not available for this amount');

    const rate = Math.max(0, Math.min(100, Number(vat_rate) || 0));
    const line = { id: null, name: String(description || source).trim().slice(0, 200), qty: 1, unit_cents: amount, total_cents: amount, vat_rate: rate,
      vat_cents: Math.round(amount - amount / (1 + rate / 100)), deposit_cents: 0, deposit_total_cents: 0 };
    const token = crypto.randomBytes(18).toString('base64url');
    const id = 'xms_' + crypto.randomBytes(12).toString('hex');
    const who = { name: String(customer.name || '').trim().slice(0, 150), email };
    const r = db.get().prepare(`INSERT INTO orders (number, token, status, customer, items, note, subtotal_cents, shipping_cents, vat_cents, total_cents, currency, payment_mode, delivery,
        source, source_id, source_meta, return_url) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(nextNumber(s), token, 'pending_payment', JSON.stringify(who), JSON.stringify([line]), '', amount, 0, line.vat_cents, amount, s.currency || 'EUR', s.mode, 'none', source, id, metaJson, back);
    const order = deps.loadOrder('id', r.lastInsertRowid);
    deps.event(order.id, 'created', `Payment for ${source} by ${email}: ${line.name}`);
    if (io) io.to('admins').emit('order:created', { id: order.id, number: order.number, total_cents: amount });
    const root = String(base || deps.base()).replace(/\/$/, '');
    if (!chosen) return { id, token, number: order.number, redirect: `${root}/order/${token}` };
    const p = await pick(order, chosen.id, { base: root, lang });
    // bank transfer, crypto, a payment link: the order page (on this site) shows how to pay
    return { id, token, number: order.number, redirect: /^\/(?!\/)/.test(p.redirect) ? root + p.redirect : p.redirect };
  }

  // the customer's choice (or the only method): the fee on top, then the provider's payment. retry: a payment the
  // provider refuses leaves the order waiting for a choice (the order page), instead of failed.
  async function pick(o, key, { base, lang, retry = false } = {}) {
    if (!o || !o.source) throw err(404, 'Not found');
    if (o.status !== 'pending_payment' || o.payment_id || o.payment_provider) throw err(409, 'This order has a payment already');
    if (!payOrder) throw err(503, 'The shop is not ready yet');
    const s = deps.settings();
    const price = o.subtotal_cents;
    const option = pay.choose(s, String(key || ''), price);
    if (!option) throw err(400, 'This payment method is not available for this amount');
    const f = pay.feeFor(s, option.id, price);
    const line = o.items[0] || {};
    // payment costs follow the standard VAT rate, as at the checkout
    const vat = (line.vat_cents || 0) + Math.round(f.fee_cents - f.fee_cents / 1.21);
    const d = db.get();
    d.prepare("UPDATE orders SET payment_provider = ?, payment_option = ?, payment_fee_cents = ?, payment_cost_cents = ?, total_cents = ?, vat_cents = ?, payment_mode = ?, updated_at = datetime('now') WHERE id = ?")
      .run(option.provider, option.id, f.fee_cents, f.cost_cents, price + f.fee_cents, vat, s.mode, o.id);
    const order = deps.loadOrder('id', o.id);
    const cart = { lines: order.items, subtotal_cents: price, deposit_cents: 0, shipping_cents: 0, discount_cents: 0, vat_cents: vat, total_cents: price + f.fee_cents,
      currency: order.currency, payment_fee_cents: f.fee_cents, payment_cost_cents: f.cost_cents, delivery: 'none' };
    try {
      return await payOrder({ order, option, cart, s, base: base || deps.base(), lang: lang || siteLang(), description: line.name });
    } catch (e) {
      if (retry) {
        d.prepare("UPDATE orders SET status = 'pending_payment', payment_provider = NULL, payment_option = NULL, payment_id = NULL, payment_url = NULL, payment_fee_cents = 0, payment_cost_cents = NULL, total_cents = subtotal_cents, vat_cents = ?, updated_at = datetime('now') WHERE id = ?")
          .run(line.vat_cents || 0, o.id);
        deps.event(o.id, 'payment', 'The customer can choose another way to pay');
      }
      throw e;
    }
  }

  // what a module sees of its payment
  function out(o) {
    const k = pay.parseKey(o.payment_option || '');
    const method = o.payment_method || (k && k.method.id !== 'page' ? (k.method.param || k.method.id) : '') || '';
    return { id: o.source_id, number: o.number, token: o.token, source: o.source, status: STATUS[o.status] || 'open',
      amount_cents: o.total_cents, price_cents: o.subtotal_cents, fee_cents: o.payment_fee_cents || 0, refunded_cents: o.refunded_cents || 0,
      currency: o.currency || 'EUR', method, option: o.payment_option || '', meta: metaOf(o), paid_at: o.paid_at || null, created_at: o.created_at };
  }

  async function get(id) {
    let o = byId(id);
    if (!o) return null;
    if (o.status === 'pending_payment' && o.payment_id) o = await deps.refresh(o, io);
    return out(o);
  }

  async function refund(id, cents, note = '') {
    const o = byId(id);
    if (!o) throw err(404, 'Payment not found');
    if (!PAID.includes(o.status)) throw err(400, 'Only paid orders can be refunded');
    const left = o.total_cents - (o.refunded_cents || 0);
    const amount = Math.round(Number(cents));
    if (!(amount >= 1)) throw err(400, 'Enter the amount to refund');
    if (amount > left) throw err(400, `At most ${(left / 100).toFixed(2)} can still be refunded`);
    const p = pay.get(o.payment_provider);
    const cfg = p && pay.cfgFor(deps.settings(), p.id, o.payment_mode);
    if (!p || !o.payment_id || !p.refund || (p.canRefund && !p.canRefund(cfg))) {
      throw err(400, `${p ? p.name : 'This payment'} cannot refund from the CMS${p && p.refundNote ? ' (' + p.refundNote + ')' : ''}: refund it there, then record it by hand`);
    }
    const text = String(note || '').trim().slice(0, 500);
    const r = await p.refund(o, cfg, amount, { note: text });
    const rec = deps.recordRefund(o, { cents: amount, via: 'provider', ref: r.id, status: r.status, note: text, by: o.source, notify: false, origin: 'module' }, io);
    return { id: 'xmsre_' + rec.id, status: refundStatus({ via: 'provider', status: r.status }), cents: rec.amount };
  }
  // the provider's word for a refund in one of: refunded, pending, failed, canceled, manual (paid back by hand)
  function refundStatus(r) {
    if (r.via === 'manual') return 'manual';
    const st = String(r.status || '').toLowerCase();
    if (['refunded', 'succeeded', 'success', 'completed', 'paid', 'done'].includes(st)) return 'refunded';
    if (['failed', 'denied', 'declined', 'error'].includes(st)) return 'failed';
    if (['canceled', 'cancelled'].includes(st)) return 'canceled';
    if (['queued', 'processing'].includes(st)) return st;
    return 'pending';
  }
  function refunds(id) {
    const o = byId(id);
    if (!o) return [];
    return db.get().prepare('SELECT * FROM order_refunds WHERE order_id = ? ORDER BY id').all(o.id)
      .map((r) => ({ id: 'xmsre_' + r.id, cents: r.amount_cents, status: refundStatus(r), via: r.via, ref: r.ref, note: r.note, created_at: r.created_at }));
  }

  const listFor = (source) => { if (!handlers.has(source)) handlers.set(source, []); return handlers.get(source); };
  function onChange(source, fn) { if (typeof fn === 'function') listFor(String(source)).push({ fn }); }
  function onPaid(source, fn) { if (typeof fn === 'function') listFor(String(source)).push({ fn, only: 'paid' }); }
  // the shop tells the module (after the request, never in its way)
  function changed(o, kind) {
    if (!o || !o.source) return;
    const list = handlers.get(o.source) || [];
    if (!list.length) return;
    const v = out(o);
    for (const h of list) {
      if (h.only && h.only !== kind) continue;
      setImmediate(() => { Promise.resolve().then(() => h.fn(v, kind)).catch((e) => console.error(`[shop] ${o.source} payment ${v.id}:`, e.message)); });
    }
  }

  function formHosts() {
    const s = deps.settings();
    return [...new Set(pay.available(s).flatMap((o) => HOSTS[o.provider] || []))];
  }

  // The order page of such an order. Handled here (true): back to the module once the payment is done or waits at the
  // provider, or the choice of payment method; otherwise (false) the shop's order page shows how to pay (bank
  // transfer, crypto, a payment link).
  async function page(req, res, o, { render, h, error = '' }) {
    if (o.status === 'pending_payment' && o.payment_id) o = await deps.refresh(o, io);
    const back = o.return_url;
    if (o.status !== 'pending_payment') { if (back) { res.redirect(303, back); return true; } return false; }
    if (!o.payment_provider) { chooser(req, res, o, { render, h, error }); return true; }
    const p = pay.get(o.payment_provider);
    if (back && !(p && (p.manual || p.view || p.payLink))) { res.redirect(303, back); return true; }
    return false;
  }
  function chooser(req, res, o, { render, h, error }) {
    const lang = siteLang(), T = (x, ...a) => tt(lang, x, ...a);
    const price = o.subtotal_cents;
    const opts = options(price, { lang });
    const line = o.items[0] || {};
    const cards = opts.map((x) => `<button type="submit" name="method" value="${h.esc(x.id)}" class="xp-opt">
        <span class="xp-logos">${x.icons.map((i) => `<img src="${h.esc(i.src)}" alt="" height="24" loading="lazy" decoding="async">`).join('')}</span>
        <span class="xp-name">${h.esc(x.name)}${x.fee_cents ? `<small>+ ${h.money(x.fee_cents, o.currency)} ${h.esc(T('payment costs'))}</small>` : ''}</span>
        <span class="xp-go" aria-hidden="true">›</span></button>`).join('');
    const html = `<section class="page-head"><div class="wrap"><p class="eyebrow">${h.esc(T('Order'))} ${h.esc(o.number)}</p><h1>${h.esc(T('Choose how you want to pay'))}</h1></div></section>
<section class="sec"><div class="wrap wrap-narrow xp">
  <style>.xp-list{display:grid;gap:.6rem;margin:1.2rem 0}.xp-opt{display:flex;align-items:center;gap:.9rem;width:100%;padding:.85rem 1rem;border:1px solid rgba(0,0,0,.15);border-radius:10px;background:#fff;color:inherit;font:inherit;text-align:left;cursor:pointer}.xp-opt:hover,.xp-opt:focus-visible{border-color:currentColor}.xp-logos{display:flex;gap:.3rem;min-width:4.5rem}.xp-logos img{height:24px;width:auto}.xp-name{flex:1;font-weight:600}.xp-name small{display:block;font-weight:400;opacity:.75}.xp-go{font-size:1.4rem;opacity:.5}.xp-error{padding:.7rem 1rem;border-radius:8px;background:#fdecea;color:#8a1c12}</style>
  <p class="lead">${h.esc(line.name || '')} · <b>${h.money(price, o.currency)}</b></p>
  ${error ? `<p class="xp-error" role="alert">${h.esc(T(error === 'busy' ? 'Too many attempts, please wait a few minutes' : 'That did not work. Choose another way to pay or try again.'))}</p>` : ''}
  ${opts.length ? `<form method="post" action="/shop-api/order/${h.esc(o.token)}/choose" class="xp-list">${cards}</form>` : `<p>${h.esc(T('Paying online is not possible at the moment. Please try again later.'))}</p>`}
  <p><a href="/shop-api/pay/choice/cancel/${h.esc(o.token)}">${h.esc(T('Cancel and go back'))}</a></p>
</div></section>`;
    render.custom(req, res, { title: `${T('Order')} ${o.number}`, html, noindex: true });
  }

  return {
    options, start, get, refund, refunds, onChange, onPaid, formHosts,
    // for the shop module itself
    attach(x) { io = x.io || io; payOrder = x.payOrder || payOrder; },
    pick, page, changed, kindOf: (status) => STATUS[status] || status,
  };
};
