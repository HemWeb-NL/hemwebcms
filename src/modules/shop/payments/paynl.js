'use strict';
// ING Checkout / Pay. ING has no payment API of its own for web shops: "ING Checkout" is ING's offer for business
// customers, run by the payment company Pay. (pay.nl). A regular Pay. account works the same way.
//   - Order:Create  POST https://connect.pay.nl/v1/orders (Basic auth: AT-code + API token) → links.redirect
//   - Order:Status  GET  https://connect.pay.nl/v1/orders/{id}/status → status.code / status.action
//   - the exchange (status message) is a POST to the exchange address; Pay. expects an answer that starts with TRUE.
//     The CMS does not trust its contents: it asks Pay. for the order status.
// Test mode sends integration.test = true (no real money). Refunds: PATCH rest.pay.nl/v2/transactions/{orderId}/refund.
const { call, PayError } = require('./http');

const API = () => (process.env.HEMWEB_PAYNL_API || 'https://connect.pay.nl').replace(/\/$/, '');
const REST = () => (process.env.HEMWEB_PAYNL_REST || 'https://rest.pay.nl').replace(/\/$/, '');
const auth = (cfg) => ({ Authorization: 'Basic ' + Buffer.from(`${cfg.token_code}:${cfg.api_token}`).toString('base64') });

// status codes of Pay. (100 PAID, 20–98 pending, negative: cancelled, expired, denied, failed, refunded)
function statusOf(code) {
  const c = Number(code);
  if (c === 100) return 'paid';
  if (c === -81) return 'refunded';
  if (c === -80) return 'expired';
  if (c === -60 || c === -63) return 'failed';
  if (c === -90 || c === -61 || c === -64) return 'canceled';
  return 'open';
}

module.exports = {
  id: 'paynl', name: 'ING Checkout (Pay.)', checkoutName: 'iDEAL, card or Bancontact',
  about: 'ING’s payment service for business customers, run by Pay.: iDEAL, Visa/Mastercard, Bancontact, PayPal, Apple Pay and more. A regular Pay. account works too.',
  methods: 'iDEAL, credit card, Bancontact, PayPal, Apple Pay',
  methodList: [
    { id: 'page', name: 'All methods on the payment page', desc: 'iDEAL, credit card, Bancontact, PayPal, Apple Pay' },
    { id: 'ideal', name: 'iDEAL', param: 10 },
    { id: 'creditcard', name: 'Credit card', param: 706, desc: 'Visa, Mastercard' },
    { id: 'bancontact', name: 'Bancontact', param: 436 },
    { id: 'paypal', name: 'PayPal', param: 138 },
    { id: 'applepay', name: 'Apple Pay', param: 2277, split: false },
  ],
  setup: 'ING Checkout / Pay. portal: Merchant → Company information for the AT-code and the API token; Settings → Sales locations for the SL-code. The status address is sent with every payment.',
  fields: [
    { name: 'token_code', label: 'Token code (AT-…)', placeholder: 'AT-1234-5678', check: (v) => (/^AT-\d{4}-\d{4}$/i.test(v) ? null : 'the token code looks like AT-1234-5678') },
    { name: 'api_token', label: 'API token', secret: true, placeholder: '40 characters', check: (v) => (/^[a-f0-9]{40}$/i.test(v) ? null : 'the API token is 40 characters (0-9, a-f)') },
    { name: 'service_id', label: 'Sales location (SL-…)', placeholder: 'SL-1234-5678', check: (v) => (/^SL-\d{4}-\d{4}$/i.test(v) ? null : 'the sales location looks like SL-1234-5678') },
  ],
  webhookPath: true,
  webhookReply: 'TRUE',
  ready: (cfg) => !!(cfg.token_code && cfg.api_token && cfg.service_id),
  async create({ order, cart, cfg, mode, urls, description, method, customer }) {
    const body = {
      serviceId: cfg.service_id, amount: { value: Math.round(cart.total_cents), currency: cart.currency || 'EUR' },
      description: String(description || order.number).slice(0, 32), reference: String(order.number).replace(/[^A-Za-z0-9-]/g, '').slice(0, 64),
      returnUrl: urls.ret, integration: { test: mode !== 'live' },
    };
    if (urls.webhook) body.exchangeUrl = urls.webhook;
    if (method && method.param) body.paymentMethod = { id: method.param };
    if (customer && customer.email) body.customer = { email: customer.email };
    const r = await call('Pay.', API() + '/v1/orders', { method: 'POST', headers: auth(cfg), json: body });
    const link = r.links && (r.links.redirect || r.links.checkout);
    if (!r.id || !link) throw new PayError('Pay.', 'no payment page was returned', 502);
    return { id: r.id, redirect: link, tx: r.orderId || '' };
  },
  async refund(order, cfg, cents, { note } = {}) {
    const id = order.payment_tx || order.payment_id;
    const r = await call('Pay.', `${REST()}/v2/transactions/${encodeURIComponent(id)}/refund`, { method: 'PATCH', headers: auth(cfg),
      json: { amount: { value: Math.round(cents), currency: order.currency || 'EUR' }, description: String(note || 'Refund ' + order.number).slice(0, 32) } });
    const last = Array.isArray(r.refundedTransactions) && r.refundedTransactions.at(-1);
    return { id: (last && last.refund && last.refund.id) || r.transactionId || '', status: 'processed' };
  },
  async fetch(order, cfg) {
    const r = await call('Pay.', `${API()}/v1/orders/${encodeURIComponent(order.payment_id)}/status`, { headers: auth(cfg) });
    const pm = Array.isArray(r.payments) && r.payments.find((p) => p.paymentMethod);
    const known = pm && module.exports.methodList.find((m) => m.param === Number(pm.paymentMethod.id));
    return { id: r.id || order.payment_id, status: statusOf(r.status && r.status.code), method: known ? known.id : pm ? String(pm.paymentMethod.id || '') : '', raw: r.status && r.status.action };
  },
  // { event, type, id, object: { id, … } } (new) or order_id=… (older sales locations)
  webhook(raw) {
    const text = raw.toString('utf8');
    let id = '';
    try { const j = JSON.parse(text); id = (j.object && j.object.id) || j.id || j.order_id || ''; }
    catch { const f = new URLSearchParams(text); id = f.get('object[id]') || f.get('order_id') || f.get('id') || ''; }
    id = String(id);
    return /^[\w-]{6,64}$/.test(id) ? { by: 'payment_id', value: id } : null;
  },
  async test(cfg, mode) {
    const r = await call('Pay.', `${REST()}/v2/services/config?serviceId=${encodeURIComponent(cfg.service_id)}`, { headers: auth(cfg) });
    const names = [];
    for (const o of r.checkoutOptions || []) for (const m of o.paymentMethods || []) if (m && m.name) names.push(m.name);
    for (const m of r.paymentMethods || []) if (m && m.name && !names.includes(m.name)) names.push(m.name);
    return { message: `Connected (${mode === 'live' ? 'live' : 'test mode: integration.test'}).${names.length ? ' Payment methods switched on: ' + [...new Set(names)].slice(0, 20).join(', ') : ''}` };
  },
};
