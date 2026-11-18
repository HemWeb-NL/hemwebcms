'use strict';
// Revolut Business (Merchant API): cards, Revolut Pay, Apple Pay and Google Pay on Revolut's hosted checkout page.
//   - POST /api/orders (Bearer secret key, Revolut-Api-Version) → { id, state, checkout_url }
//   - GET /api/orders/{id} → state: pending | processing | authorised | completed | cancelled | failed
//   - POST /api/orders/{id}/refund { amount, currency }
//   - webhooks: Revolut-Signature "v1=<hex>" = HMAC-SHA256("v1.<Revolut-Request-Timestamp>.<raw body>") with the
//     webhook signing secret (wsk_…), timestamp within five minutes. "Test the details" registers the webhook when the
//     site has a public address and stores its signing secret.
// Sandbox: sandbox-merchant.revolut.com with the sandbox secret key.
const crypto = require('crypto');
const { call, PayError } = require('./http');

const VERSION = '2026-08-17';
const API = (mode) => (process.env.HEMWEB_REVOLUT_API || (mode === 'live' ? 'https://merchant.revolut.com' : 'https://sandbox-merchant.revolut.com')).replace(/\/$/, '');
const auth = (cfg) => ({ Authorization: 'Bearer ' + cfg.secret_key, 'Revolut-Api-Version': VERSION });
const STATE = { completed: 'paid', cancelled: 'canceled', failed: 'failed', pending: 'open', processing: 'open', authorised: 'open' };
const EVENTS = ['ORDER_COMPLETED', 'ORDER_AUTHORISED', 'ORDER_CANCELLED', 'ORDER_PAYMENT_DECLINED', 'ORDER_PAYMENT_FAILED'];

function verify(raw, header, stamp, secret, now = Date.now()) {
  if (!header || !stamp || !secret) return false;
  if (Math.abs(now - Number(stamp)) > 5 * 60 * 1000) return false;
  const want = 'v1=' + crypto.createHmac('sha256', secret).update(`v1.${stamp}.${raw.toString('utf8')}`).digest('hex');
  return String(header).split(',').map((s) => s.trim()).some((s) => s.length === want.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want)));
}

module.exports = {
  id: 'revolut', name: 'Revolut Business', checkoutName: 'Card, Revolut Pay, Apple Pay or Google Pay',
  about: 'Revolut’s hosted checkout for Revolut Business accounts: cards, Revolut Pay, Apple Pay and Google Pay.',
  methods: 'Credit card, Revolut Pay, Apple Pay, Google Pay',
  methodList: [{ id: 'page', name: 'Revolut checkout', desc: 'Credit card, Revolut Pay, Apple Pay, Google Pay' }],
  setup: 'Revolut Business → Merchant → APIs: the secret API key (sandbox and live each have their own). “Test the details” registers the status address and stores the signing secret.',
  fields: [
    { name: 'secret_key', label: 'Secret API key', secret: true, mode: true, placeholder: 'sk_…', hint: 'Revolut Business → Merchant → APIs → Merchant API.' },
    { name: 'webhook_secret', label: 'Webhook signing secret', secret: true, mode: true, placeholder: 'wsk_…', hint: 'Filled in automatically when the details are tested on a public site.',
      check: (v) => (/^wsk_/.test(v) ? null : 'the signing secret starts with wsk_') },
  ],
  webhookPath: true,
  verify,
  ready: (cfg) => !!cfg.secret_key,
  async create({ order, cart, cfg, mode, urls, description, customer }) {
    const body = { amount: Math.round(cart.total_cents), currency: cart.currency || 'EUR', description: String(description || order.number).slice(0, 255),
      merchant_order_data: { reference: order.number }, redirect_url: urls.ret };
    if (customer && customer.email) body.customer = { email: customer.email };
    const r = await call('Revolut', API(mode) + '/api/orders', { method: 'POST', headers: { ...auth(cfg), 'Idempotency-Key': 'hw-' + order.token }, json: body });
    if (!r.id || !r.checkout_url) throw new PayError('Revolut', 'no payment page was returned', 502);
    return { id: r.id, redirect: r.checkout_url };
  },
  async fetch(order, cfg) {
    const r = await call('Revolut', `${API(order.payment_mode)}/api/orders/${encodeURIComponent(order.payment_id)}`, { headers: auth(cfg) });
    let status = STATE[String(r.state || '').toLowerCase()] || 'open';
    const refunded = Number(r.refunded_amount || 0);
    if (status === 'paid' && refunded > 0 && refunded >= Number(r.amount || 0)) status = 'refunded';
    const pm = Array.isArray(r.payments) && r.payments.find((p) => p.payment_method);
    return { id: r.id, status, method: pm ? String(pm.payment_method.type || '').toLowerCase() : '' };
  },
  async refund(order, cfg, cents) {
    const r = await call('Revolut', `${API(order.payment_mode)}/api/orders/${encodeURIComponent(order.payment_id)}/refund`, { method: 'POST',
      headers: { ...auth(cfg), 'Idempotency-Key': `hw-r-${order.token}-${cents}` }, json: { amount: Math.round(cents), currency: order.currency || 'EUR', description: 'Refund ' + order.number } });
    return { id: r.id || '', status: r.state || 'processing' };
  },
  // { event, order_id, merchant_order_ext_ref }: signed; unsigned messages are ignored until the secret is set
  webhook(raw, req, cfgFor) {
    const sig = req.get('revolut-signature'), stamp = req.get('revolut-request-timestamp');
    const mode = ['live', 'test'].find((m) => cfgFor(m).webhook_secret && verify(raw, sig, stamp, cfgFor(m).webhook_secret));
    if (!mode) {
      if (cfgFor('live').webhook_secret || cfgFor('test').webhook_secret) throw Object.assign(new Error('Revolut: invalid webhook signature'), { status: 400 });
      return null;
    }
    let ev; try { ev = JSON.parse(raw.toString('utf8')); } catch { return null; }
    return ev && typeof ev.order_id === 'string' ? { by: 'payment_id', value: ev.order_id } : null;
  },
  async test(cfg, mode, ctx = {}) {
    const hooks = await call('Revolut', API(mode) + '/api/1.0/webhooks', { headers: auth(cfg) });
    const save = {};
    let note = '';
    if (ctx.webhook) {
      const have = (Array.isArray(hooks) ? hooks : []).find((h) => h.url === ctx.webhook);
      if (!have || !cfg.webhook_secret) {
        const h = have ? await call('Revolut', `${API(mode)}/api/1.0/webhooks/${encodeURIComponent(have.id)}`, { headers: auth(cfg) })
          : await call('Revolut', API(mode) + '/api/1.0/webhooks', { method: 'POST', headers: auth(cfg), json: { url: ctx.webhook, events: EVENTS } });
        if (h.signing_secret) { save[`${mode}_webhook_secret`] = h.signing_secret; note = ' The status address is registered at Revolut and its signing secret is saved.'; }
      }
    } else note = ' The status address is registered once the site has a public https address; meanwhile the order page asks Revolut.';
    return { message: `Connected (${mode}).${note}`, save };
  },
};
