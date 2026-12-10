'use strict';
// Mollie (iDEAL, cards, Bancontact, PayPal via Mollie and more): the Payments API v2.
const mollie = require('../mollie');

const STATUS = { paid: 'paid', open: 'open', pending: 'open', authorized: 'open', canceled: 'canceled', expired: 'expired', failed: 'failed' };
function normal(p) {
  let status = STATUS[p.status] || 'open';
  if (p.amountRefunded && Number(p.amountRefunded.value) > 0 && Number(p.amountRefunded.value) >= Number(p.amount.value)) status = 'refunded';
  return { id: p.id, status, method: p.method || '', raw: p.status };
}

module.exports = {
  id: 'mollie', name: 'Mollie', checkoutName: 'iDEAL, card or Bancontact (Mollie)',
  about: 'iDEAL, credit cards, Bancontact, Apple Pay, Klarna and more, through one Mollie account.',
  methods: 'iDEAL, credit card, Bancontact, Apple Pay and more',
  // the first entry is the provider's own page with every method switched on in Mollie; the others go straight to one
  methodList: [
    { id: 'page', name: 'All methods on the Mollie page', desc: 'iDEAL, credit card, Bancontact, Apple Pay and more' },
    { id: 'ideal', name: 'iDEAL', param: 'ideal' }, { id: 'creditcard', name: 'Credit card', param: 'creditcard', desc: 'Visa, Mastercard, American Express' },
    { id: 'bancontact', name: 'Bancontact', param: 'bancontact' }, { id: 'applepay', name: 'Apple Pay', param: 'applepay', split: false },
    { id: 'paypal', name: 'PayPal', param: 'paypal' }, { id: 'klarna', name: 'Klarna', param: 'klarna', desc: 'Pay later', split: false },
  ],
  fields: [],
  webhookPath: true,
  ready: (cfg) => !!cfg.key,
  async create({ order, cart, cfg, urls, description, lang, mode, method }) {
    const body = {
      amount: mollie.amount(cart.total_cents, cart.currency), description,
      redirectUrl: urls.ret, cancelUrl: urls.ret,
      metadata: { order_id: order.id, number: order.number },
      locale: { nl: 'nl_NL', de: 'de_DE', fr: 'fr_FR' }[lang] || 'en_US',
    };
    if (urls.webhook) body.webhookUrl = urls.webhook;
    if (method && method.param) body.method = method.param;
    const p = await mollie.client(cfg.key).createPayment(body);
    return { id: p.id, redirect: p._links && p._links.checkout && p._links.checkout.href, note: `(${mode})` };
  },
  async fetch(order, cfg) { return normal(await mollie.client(cfg.key).getPayment(order.payment_id)); },
  async refund(order, cfg, cents) {
    const r = await mollie.client(cfg.key).createRefund(order.payment_id, { amount: mollie.amount(cents, order.currency), description: `Refund ${order.number}` });
    return { id: r.id, status: r.status };
  },
  // Mollie posts id=tr_… and nothing else: the CMS asks Mollie for the payment itself
  webhook(raw) {
    const id = new URLSearchParams(raw.toString('utf8')).get('id') || '';
    return /^tr_[A-Za-z0-9]+$/.test(id) ? { by: 'payment_id', value: id } : null;
  },
  async test(cfg, mode) {
    const r = await mollie.client(cfg.key).listMethods();
    const list = ((r._embedded && r._embedded.methods) || []).map((m) => ({ id: m.id, description: m.description }));
    return { message: `Connected (${mode}). Payment methods switched on: ${list.map((m) => m.description).join(', ') || 'none'}`, methods: list };
  },
};
