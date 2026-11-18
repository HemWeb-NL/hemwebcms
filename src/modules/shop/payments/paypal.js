'use strict';
// PayPal Checkout (PayPal balance, cards and Pay Later through PayPal): Orders API v2.
// The customer approves the payment at PayPal and comes back; the CMS then captures it. Webhooks only point at
// an order: the CMS asks PayPal for its state (and captures an approved order the customer did not return from).
const { call, PayError, decimal } = require('./http');

const API = (mode) => (process.env.HEMWEB_PAYPAL_API || (mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com')).replace(/\/$/, '');
const tokens = new Map(); // client id → { token, exp }
async function token(cfg, mode) {
  const k = mode + ':' + cfg.client_id, c = tokens.get(k);
  if (c && c.exp > Date.now() + 60e3) return c.token;
  const r = await call('PayPal', API(mode) + '/v1/oauth2/token', { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(cfg.client_id + ':' + cfg.secret).toString('base64') }, form: { grant_type: 'client_credentials' } });
  if (!r.access_token) throw new PayError('PayPal', 'the client ID or secret was refused', 400);
  tokens.set(k, { token: r.access_token, exp: Date.now() + (Number(r.expires_in) || 3000) * 1000 });
  return r.access_token;
}
const H = async (cfg, mode, extra = {}) => ({ Authorization: 'Bearer ' + await token(cfg, mode), Prefer: 'return=representation', ...extra });
const LOCALE = { nl: 'nl-NL', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', it: 'it-IT' };

const capturesOf = (o) => (o.purchase_units || []).flatMap((u) => (u.payments && u.payments.captures) || []);
function normal(o) {
  const cap = capturesOf(o)[0];
  let status = 'open';
  if (o.status === 'COMPLETED') {
    const cs = cap ? cap.status : 'COMPLETED';
    status = cs === 'COMPLETED' ? 'paid' : cs === 'REFUNDED' ? 'refunded' : cs === 'PARTIALLY_REFUNDED' ? 'paid' : ['DECLINED', 'FAILED'].includes(cs) ? 'failed' : 'open';
  } else if (o.status === 'VOIDED') status = 'canceled';
  return { id: o.id, status, method: 'paypal', capture: cap ? cap.id : '', approved: o.status === 'APPROVED' };
}

module.exports = {
  id: 'paypal', name: 'PayPal', checkoutName: 'PayPal',
  about: 'PayPal on its own: customers pay with their PayPal balance, a linked card or bank, or Pay Later.',
  methods: 'PayPal, cards through PayPal, Pay Later',
  methodList: [{ id: 'paypal', name: 'PayPal' }],
  fields: [
    { name: 'client_id', label: 'Client ID', mode: true, placeholder: 'A…', hint: 'developer.paypal.com → Apps & Credentials (Sandbox for test, Live for live) → your app.' },
    { name: 'secret', label: 'Secret', secret: true, mode: true, placeholder: 'E…' },
  ],
  webhookPath: true,
  ready: (cfg) => !!(cfg.client_id && cfg.secret),
  async create({ order, cart, cfg, mode, urls, lang, description, site }) {
    const cur = cart.currency || 'EUR';
    const items = cart.lines.map((l) => ({ name: String(l.name).slice(0, 127), quantity: String(l.qty), unit_amount: { currency_code: cur, value: decimal(l.unit_cents) } }));
    if (cart.deposit_cents) items.push({ name: cart.deposit_label || 'Deposit', quantity: '1', unit_amount: { currency_code: cur, value: decimal(cart.deposit_cents) } });
    const body = {
      intent: 'CAPTURE',
      purchase_units: [{
        reference_id: order.number, invoice_id: order.number, custom_id: String(order.id), description: description.slice(0, 127),
        amount: { currency_code: cur, value: decimal(cart.total_cents), breakdown: { item_total: { currency_code: cur, value: decimal(cart.subtotal_cents + (cart.deposit_cents || 0)) }, shipping: { currency_code: cur, value: decimal(cart.shipping_cents) }, ...(cart.payment_fee_cents ? { handling: { currency_code: cur, value: decimal(cart.payment_fee_cents) } } : {}) } },
        items,
      }],
      payment_source: { paypal: { experience_context: {
        brand_name: String(site || '').slice(0, 127) || undefined, locale: LOCALE[lang] || 'en-US', user_action: 'PAY_NOW',
        shipping_preference: 'NO_SHIPPING', payment_method_preference: 'IMMEDIATE_PAYMENT_REQUIRED', return_url: urls.ret, cancel_url: urls.cancel,
      } } },
    };
    const o = await call('PayPal', API(mode) + '/v2/checkout/orders', { method: 'POST', headers: await H(cfg, mode, { 'PayPal-Request-Id': 'hw-create-' + order.token }), json: body });
    const link = (o.links || []).find((l) => l.rel === 'payer-action' || l.rel === 'approve');
    if (!link) throw new PayError('PayPal', 'no approval page was returned', 502);
    return { id: o.id, redirect: link.href };
  },
  // an approved order is captured here: when the customer returns, or when a webhook or the order page asks
  async fetch(order, cfg) {
    const mode = order.payment_mode;
    let o = await call('PayPal', `${API(mode)}/v2/checkout/orders/${encodeURIComponent(order.payment_id)}`, { headers: await H(cfg, mode) });
    if (o.status === 'APPROVED') {
      try { o = await call('PayPal', `${API(mode)}/v2/checkout/orders/${encodeURIComponent(order.payment_id)}/capture`, { method: 'POST', headers: await H(cfg, mode, { 'PayPal-Request-Id': 'hw-capture-' + order.token }), json: {} }); }
      catch (e) {
        // INSTRUMENT_DECLINED: the customer's funding source was refused; they can pick another at PayPal
        if (e.detail && Array.isArray(e.detail.details) && e.detail.details.some((d) => d.issue === 'INSTRUMENT_DECLINED')) return { id: order.payment_id, status: 'failed', method: 'paypal' };
        throw e;
      }
    }
    return normal(o);
  },
  async refund(order, cfg, cents) {
    const mode = order.payment_mode;
    const o = await call('PayPal', `${API(mode)}/v2/checkout/orders/${encodeURIComponent(order.payment_id)}`, { headers: await H(cfg, mode) });
    const cap = capturesOf(o)[0];
    if (!cap) throw new PayError('PayPal', 'this order was not paid', 400);
    const r = await call('PayPal', `${API(mode)}/v2/payments/captures/${encodeURIComponent(cap.id)}/refund`, { method: 'POST', headers: await H(cfg, mode, { 'PayPal-Request-Id': `hw-refund-${order.token}-${cents}` }),
      json: { amount: { currency_code: order.currency || 'EUR', value: decimal(cents) }, invoice_id: order.number + '-R' + Date.now().toString(36), note_to_payer: `Refund ${order.number}` } });
    return { id: r.id, status: r.status };
  },
  // CHECKOUT.ORDER.APPROVED / PAYMENT.CAPTURE.* events: only used to find the order
  webhook(raw) {
    let ev; try { ev = JSON.parse(raw.toString('utf8')); } catch { return null; }
    const r = ev.resource || {};
    const id = /^CHECKOUT\.ORDER\./.test(ev.event_type || '') ? r.id : r.supplementary_data && r.supplementary_data.related_ids && r.supplementary_data.related_ids.order_id;
    if (id && /^[A-Z0-9]{8,30}$/.test(id)) return { by: 'payment_id', value: id };
    return r.invoice_id ? { by: 'number', value: String(r.invoice_id).replace(/-R[a-z0-9]+$/, '') } : null;
  },
  async test(cfg, mode) { await token(cfg, mode); return { message: `Connected to PayPal (${mode === 'live' ? 'live' : 'sandbox'}).` }; },
};
