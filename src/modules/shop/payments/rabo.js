'use strict';
// Rabo Smart Pay (formerly Rabo OmniKassa): iDEAL, cards, Bancontact and PayPal on the Rabobank payment page.
//   - access token: GET /gatekeeper/refresh with the refresh token from the Smart Pay dashboard (valid about an hour);
//   - order announcement: POST /order/server/api/v2/order → { redirectUrl, omnikassaOrderId };
//   - the customer comes back with ?order_id=…&status=…&signature=… (HMAC-SHA512 of "order_id,status", keyed with the
//     base64-decoded signing key), which the CMS checks before it believes the status;
//   - the webhook only says "there are new results" (signed the same way over authentication,expiry,eventName,poiId);
//     the CMS then pulls them with the token from the message (status pull, up to 100 per call).
// Rabobank allows the order-details call only as a backup, so the order page does not poll Rabobank: the status
// comes from the return and the status pull. Refunds are made in the Smart Pay dashboard.
const crypto = require('crypto');
const { call, PayError } = require('./http');

const API = (mode) => (process.env.HEMWEB_RABO_API || (mode === 'live' ? 'https://api.pay.rabobank.nl/omnikassa-api' : 'https://api.pay-sandbox.rabobank.nl/omnikassa-api')).replace(/\/$/, '');
const STATUS = { COMPLETED: 'paid', CANCELLED: 'canceled', EXPIRED: 'expired', IN_PROGRESS: 'open', FAILURE: 'failed' };

// access tokens per refresh token, until a minute before they expire
const tokens = new Map();
async function token(cfg, mode) {
  const key = mode + ':' + cfg.refresh_token;
  const hit = tokens.get(key);
  if (hit && hit.until > Date.now() + 60000) return hit.token;
  const r = await call('Rabo Smart Pay', API(mode) + '/gatekeeper/refresh', { headers: { Authorization: 'Bearer ' + cfg.refresh_token } });
  if (!r.token) throw new PayError('Rabo Smart Pay', 'no access token was returned', 502);
  tokens.set(key, { token: r.token, until: r.validUntil ? Date.parse(r.validUntil) || Date.now() + 3000000 : Date.now() + 3000000 });
  return r.token;
}

const sign = (fields, key) => crypto.createHmac('sha512', Buffer.from(String(key || ''), 'base64')).update(fields.map((x) => String(x ?? '')).join(',')).digest('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a.toLowerCase()), Buffer.from(b.toLowerCase()));
// merchantOrderId: letters and digits, at most 24
const orderId = (number) => String(number).replace(/[^A-Za-z0-9]/g, '').slice(-24);
const LANG = { nl: 'NL', de: 'DE', fr: 'FR' };

function result(o) {
  const tx = Array.isArray(o.transactions) ? o.transactions : [];
  const ok = tx.find((t) => t.status === 'SUCCESS') || tx[0];
  return { id: o.omnikassaOrderId, status: STATUS[o.orderStatus] || 'open', method: ok && ok.paymentBrand ? String(ok.paymentBrand).toLowerCase() : '', number: o.merchantOrderId };
}

module.exports = {
  id: 'rabo', name: 'Rabo Smart Pay', checkoutName: 'iDEAL, card or Bancontact (Rabobank)',
  about: 'Rabobank’s payment page (formerly Rabo OmniKassa): iDEAL, Visa, Mastercard, Maestro, V PAY, Bancontact and PayPal with a Rabo Smart Pay contract.',
  methods: 'iDEAL, credit card, Bancontact, PayPal',
  methodList: [
    { id: 'page', name: 'All methods on the Rabobank page', desc: 'iDEAL, credit card, Bancontact, PayPal' },
    { id: 'ideal', name: 'iDEAL', param: 'IDEAL' },
    { id: 'cards', name: 'Credit card', param: 'CARDS', desc: 'Visa, Mastercard, Maestro, V PAY' },
    { id: 'bancontact', name: 'Bancontact', param: 'BANCONTACT' },
    { id: 'paypal', name: 'PayPal', param: 'PAYPAL' },
  ],
  setup: 'Smart Pay dashboard → Self-service → API details: copy the refresh token and the signing key. Add the status address below as the webhook URL.',
  fields: [
    { name: 'refresh_token', label: 'Refresh token', secret: true, mode: true, placeholder: 'eyJ…', hint: 'Smart Pay dashboard → Self-service → API details.' },
    { name: 'signing_key', label: 'Signing key', secret: true, mode: true, placeholder: 'base64 key', hint: 'Shown next to the refresh token. The CMS uses it to check the messages from Rabobank.',
      check: (v) => (/^[A-Za-z0-9+/=]{16,}$/.test(v) ? null : 'the signing key is a base64 text from the dashboard') },
  ],
  webhookPath: true,
  refundNote: 'Rabobank needs a signed client certificate for refunds: refund in the Smart Pay dashboard',
  sign, orderId,
  ready: (cfg) => !!(cfg.refresh_token && cfg.signing_key),
  async create({ order, cart, cfg, mode, urls, lang, description, method, customer }) {
    const body = {
      timestamp: new Date().toISOString(), merchantOrderId: orderId(order.number),
      description: String(description || order.number).slice(0, 35),
      amount: { currency: cart.currency || 'EUR', amount: Math.round(cart.total_cents) },
      language: LANG[lang] || 'EN', merchantReturnURL: urls.ret, skipHppResultPage: true,
    };
    if (method && method.param) { body.paymentBrand = method.param; body.paymentBrandForce = 'FORCE_ONCE'; }
    if (customer && customer.email) body.customerInformation = { emailAddress: customer.email, fullName: String(customer.name || '').slice(0, 128) };
    const r = await call('Rabo Smart Pay', API(mode) + '/order/server/api/v2/order', { method: 'POST', headers: { Authorization: 'Bearer ' + (await token(cfg, mode)) }, json: body });
    if (!r.redirectUrl) throw new PayError('Rabo Smart Pay', 'no payment page was returned', 502);
    return { id: r.omnikassaOrderId || '', redirect: r.redirectUrl };
  },
  // no polling (see above): null tells the CMS that the status comes from the return and the webhook
  async fetch() { return null; },
  // back from the payment page: ?order_id=<merchantOrderId>&status=COMPLETED&signature=…
  returned(query, cfg, order) {
    const id = String(query.order_id || ''), st = String(query.status || ''), sig = String(query.signature || '');
    if (!id || !st || !sig || id !== orderId(order.number)) return null;
    if (!same(sign([id, st], cfg.signing_key), sig)) return null;
    return { id: order.payment_id, status: STATUS[st] || 'open', method: '' };
  },
  // { authentication, expiry, eventName, poiId, signature } → pull the results with the token in the message
  async webhook(raw, req, cfgFor) {
    let n; try { n = JSON.parse(raw.toString('utf8')); } catch { return null; }
    if (!n || typeof n.authentication !== 'string' || typeof n.signature !== 'string') return null;
    const fields = [n.authentication, n.expiry, n.eventName, n.poiId];
    const mode = ['live', 'test'].find((m) => cfgFor(m).signing_key && same(sign(fields, cfgFor(m).signing_key), n.signature));
    if (!mode) throw Object.assign(new Error('Rabo Smart Pay: invalid webhook signature'), { status: 400 });
    const list = [];
    for (let i = 0; i < 20; i++) {
      const r = await call('Rabo Smart Pay', `${API(mode)}/order/server/api/v2/events/results/${encodeURIComponent(n.eventName || 'merchant.order.status.changed')}`, { headers: { Authorization: 'Bearer ' + n.authentication } });
      for (const o of r.orderResults || []) if (o.omnikassaOrderId) list.push({ by: 'payment_id', value: o.omnikassaOrderId, payment: result(o) });
      if (!r.moreOrderResultsAvailable) break;
    }
    return { list };
  },
  async test(cfg, mode) {
    const t = await token(cfg, mode);
    let brands = [];
    try { brands = ((await call('Rabo Smart Pay', API(mode) + '/order/server/api/payment-brands', { headers: { Authorization: 'Bearer ' + t } })).paymentBrands || []).filter((b) => /^active$/i.test(b.status || 'Active')).map((b) => b.name); } catch { /* not every contract may list them */ }
    return { message: `Connected (${mode}).${brands.length ? ' Payment methods switched on: ' + brands.join(', ') : ''}`, methods: brands.map((b) => ({ id: b, description: b })) };
  },
};
