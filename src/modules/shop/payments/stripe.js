'use strict';
// Stripe Checkout (cards, iDEAL, Bancontact, Apple Pay, Google Pay, Klarna, SEPA …): a hosted payment page.
// The webhook is signed (Stripe-Signature, HMAC-SHA256 with the endpoint's signing secret); the CMS still asks
// Stripe for the session itself before it changes an order.
const crypto = require('crypto');
const { call, PayError } = require('./http');

const API = () => (process.env.HEMWEB_STRIPE_API || 'https://api.stripe.com').replace(/\/$/, '');
const auth = (key) => ({ Authorization: 'Bearer ' + key, 'Stripe-Version': '2024-06-20' });
const LOCALES = ['nl', 'en', 'de', 'fr', 'es', 'it'];

// line items as form fields: line_items[0][price_data][unit_amount]=…
function sessionForm({ order, cart, urls, lang, customer, method }) {
  const f = new URLSearchParams();
  f.set('mode', 'payment');
  if (method && method.param) f.set('payment_method_types[0]', method.param);
  f.set('success_url', urls.ret);
  f.set('cancel_url', urls.cancel);
  f.set('client_reference_id', order.number);
  if (customer.email) f.set('customer_email', customer.email);
  f.set('locale', LOCALES.includes(lang) ? lang : 'auto');
  f.set('metadata[order_id]', String(order.id)); f.set('metadata[number]', order.number);
  f.set('payment_intent_data[metadata][order_id]', String(order.id)); f.set('payment_intent_data[metadata][number]', order.number);
  f.set('payment_intent_data[description]', order.description || order.number);
  const cur = String(cart.currency || 'EUR').toLowerCase();
  const lines = cart.lines.map((l) => ({ name: l.name, cents: l.unit_cents, qty: l.qty }));
  if (cart.deposit_cents) lines.push({ name: cart.deposit_label || 'Deposit', cents: cart.deposit_cents, qty: 1 });
  if (cart.shipping_cents) lines.push({ name: cart.shipping_label || 'Shipping', cents: cart.shipping_cents, qty: 1 });
  if (cart.payment_fee_cents) lines.push({ name: cart.payment_fee_label || 'Payment costs', cents: cart.payment_fee_cents, qty: 1 });
  lines.forEach((l, i) => {
    f.set(`line_items[${i}][quantity]`, String(l.qty));
    f.set(`line_items[${i}][price_data][currency]`, cur);
    f.set(`line_items[${i}][price_data][unit_amount]`, String(Math.round(l.cents)));
    f.set(`line_items[${i}][price_data][product_data][name]`, String(l.name).slice(0, 250));
  });
  return f;
}

function normal(s) {
  const pi = s.payment_intent && typeof s.payment_intent === 'object' ? s.payment_intent : null;
  const charge = pi && pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  let status = 'open';
  if (s.payment_status === 'paid' || s.payment_status === 'no_payment_required') status = 'paid';
  else if (s.status === 'expired') status = 'expired';
  else if (pi && pi.status === 'canceled') status = 'canceled';
  if (status === 'paid' && charge && charge.refunded) status = 'refunded';
  return { id: s.id, status, method: (charge && charge.payment_method_details && charge.payment_method_details.type) || '', intent: pi ? pi.id : (typeof s.payment_intent === 'string' ? s.payment_intent : '') };
}

// Stripe-Signature: t=…,v1=… (one or more v1 during a secret roll); five minutes of tolerance
function verify(raw, header, secret, now = Date.now()) {
  const parts = String(header || '').split(',').map((x) => x.split('='));
  const t = (parts.find((p) => p[0] === 't') || [])[1];
  const sigs = parts.filter((p) => p[0] === 'v1').map((p) => p[1]);
  if (!t || !sigs.length) return false;
  if (Math.abs(now / 1000 - Number(t)) > 300) return false;
  const want = crypto.createHmac('sha256', secret).update(`${t}.${raw.toString('utf8')}`).digest('hex');
  return sigs.some((s) => s.length === want.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want)));
}

module.exports = {
  id: 'stripe', name: 'Stripe', checkoutName: 'Card, iDEAL, Apple Pay or Google Pay (Stripe)',
  about: 'Cards, iDEAL, Bancontact, Apple Pay, Google Pay, Klarna and more on Stripe’s payment page.',
  methods: 'Credit card, iDEAL, Apple Pay, Google Pay, Alipay and more',
  methodList: [
    { id: 'page', name: 'All methods on the Stripe page', desc: 'Credit card, iDEAL, Apple Pay, Google Pay and more' },
    { id: 'card', name: 'Credit card', param: 'card', desc: 'Visa, Mastercard, American Express, Apple Pay, Google Pay' },
    { id: 'ideal', name: 'iDEAL', param: 'ideal' }, { id: 'bancontact', name: 'Bancontact', param: 'bancontact' },
    { id: 'klarna', name: 'Klarna', param: 'klarna', desc: 'Pay later', split: false }, { id: 'sepa_debit', name: 'SEPA Direct Debit', param: 'sepa_debit', split: false },
    { id: 'alipay', name: 'Alipay', param: 'alipay', split: false, desc: 'Alipay (支付宝): switch it on in Stripe under Settings → Payment methods' },
  ],
  fields: [
    { name: 'secret_key', label: 'Secret key', secret: true, mode: true, placeholder: 'sk_test_… / sk_live_…', hint: 'Dashboard → Developers → API keys. A restricted key (rk_…) with Checkout Sessions and Refunds write access works too.',
      check: (v, mode) => (new RegExp(`^(sk|rk)_${mode}_`).test(v) ? null : `the ${mode} key starts with sk_${mode}_ (or rk_${mode}_)`) },
    { name: 'webhook_secret', label: 'Webhook signing secret', secret: true, mode: true, placeholder: 'whsec_…', hint: 'Developers → Webhooks → add the address below, events checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.expired and charge.refunded.',
      check: (v) => (/^whsec_/.test(v) ? null : 'the signing secret starts with whsec_') },
  ],
  webhookPath: true,
  verify,
  ready: (cfg) => !!cfg.secret_key,
  async create(ctx) {
    const s = await call('Stripe', API() + '/v1/checkout/sessions', { method: 'POST', headers: { ...auth(ctx.cfg.secret_key), 'Idempotency-Key': 'hw-' + ctx.order.token }, form: sessionForm(ctx) });
    if (!s.url) throw new PayError('Stripe', 'no payment page was returned', 502);
    return { id: s.id, redirect: s.url };
  },
  async fetch(order, cfg) {
    const s = await call('Stripe', `${API()}/v1/checkout/sessions/${encodeURIComponent(order.payment_id)}?expand[]=payment_intent.latest_charge`, { headers: auth(cfg.secret_key) });
    return normal(s);
  },
  async refund(order, cfg, cents) {
    const now = normal(await call('Stripe', `${API()}/v1/checkout/sessions/${encodeURIComponent(order.payment_id)}?expand[]=payment_intent`, { headers: auth(cfg.secret_key) }));
    if (!now.intent) throw new PayError('Stripe', 'this payment has nothing to refund', 400);
    const r = await call('Stripe', API() + '/v1/refunds', { method: 'POST', headers: auth(cfg.secret_key), form: { payment_intent: now.intent, amount: String(Math.round(cents)), 'metadata[order]': order.number } });
    return { id: r.id, status: r.status };
  },
  // events about a Checkout Session carry its id; refunds carry the payment intent's metadata
  webhook(raw, req, cfgFor) {
    let ev; try { ev = JSON.parse(raw.toString('utf8')); } catch { return null; }
    const mode = ev.livemode ? 'live' : 'test';
    const secret = cfgFor(mode).webhook_secret;
    if (secret && !verify(raw, req.get('stripe-signature'), secret)) throw Object.assign(new Error('Stripe: invalid webhook signature'), { status: 400 });
    if (!secret) return null; // unsigned events are ignored: set the signing secret (the order page asks Stripe itself meanwhile)
    const o = ev.data && ev.data.object || {};
    if (/^cs_/.test(o.id || '')) return { by: 'payment_id', value: o.id };
    const number = o.metadata && o.metadata.number;
    return number ? { by: 'number', value: String(number) } : null;
  },
  async test(cfg, mode) {
    const r = await call('Stripe', API() + '/v1/checkout/sessions?limit=1', { headers: auth(cfg.secret_key) });
    return { message: `Connected (${mode})${r && r.object === 'list' ? '' : ''}. Payment methods are chosen in your Stripe dashboard (Settings → Payment methods).` };
  },
};
