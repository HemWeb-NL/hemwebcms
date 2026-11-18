'use strict';
// ABN AMRO Tikkie (Tikkie API v2): a payment request that the customer pays on Tikkie's page (iDEAL, or Wero once
// banks switch over). Tikkie sends nobody back to the shop, so the order page shows the Tikkie link and button and
// follows the status by itself; with a public address, Tikkie also posts a notification (unsigned: the CMS then asks
// Tikkie for the payment request itself).
// Sandbox: https://api-sandbox.abnamro.com/v2/tikkie, an API key from developer.abnamro.com; "Test the test details"
// makes a sandbox app token when none is set.
const { call, PayError } = require('./http');

const API = (mode) => (process.env.HEMWEB_TIKKIE_API || (mode === 'live' ? 'https://api.abnamro.com/v2/tikkie' : 'https://api-sandbox.abnamro.com/v2/tikkie')).replace(/\/$/, '');
const head = (cfg) => ({ 'API-Key': cfg.api_key, 'X-App-Token': cfg.app_token });
// Tikkie allows 35 characters for the description and the reference
const clip = (s) => String(s || '').replace(/[^\p{L}\p{N} .,:\-_#/()]/gu, '').slice(0, 35);
const day = (d) => d.toISOString().slice(0, 10);

function normal(r) {
  const paid = (r.numberOfPayments || 0) > 0 && (r.totalAmountPaidInCents || 0) >= (r.amountInCents || 1);
  const status = paid ? 'paid' : r.status === 'EXPIRED' ? 'expired' : r.status === 'CLOSED' || r.status === 'MAX_SUCCESSFUL_PAYMENTS_REACHED' ? 'canceled' : 'open';
  return { id: r.paymentRequestToken, status, method: 'tikkie', url: r.url || '' };
}

module.exports = {
  id: 'tikkie', name: 'Tikkie (ABN AMRO)', checkoutName: 'Tikkie',
  about: 'A Tikkie payment request: the customer pays with iDEAL on Tikkie’s page. You need a Tikkie Zakelijk account and an API key from the ABN AMRO developer portal.',
  methods: 'iDEAL through a Tikkie payment request',
  methodList: [{ id: 'tikkie', name: 'Tikkie', desc: 'iDEAL through a Tikkie payment request' }],
  setup: 'Live: an API key from developer.abnamro.com and the app token from the Tikkie Zakelijk portal (Settings → API tokens). Test: only the sandbox API key; “Test the test details” makes a sandbox app token.',
  fields: [
    { name: 'api_key', label: 'API key (ABN AMRO developer portal)', secret: true, mode: true, placeholder: 'API key', hint: 'developer.abnamro.com → My apps → the consumer key of your app.' },
    { name: 'app_token', label: 'App token (Tikkie)', secret: true, mode: true, placeholder: 'App token', hint: 'Tikkie Zakelijk → Settings → API tokens. Sandbox: leave empty and test the details.' },
    { name: 'days', label: 'Days to pay', placeholder: '2', default: '2', max: 2, check: (v) => (/^\d{1,2}$/.test(v) && +v >= 1 && +v <= 60 ? null : 'days to pay: a number from 1 to 60') },
  ],
  webhookPath: true,
  payLink: true, // the order page shows the Tikkie link: Tikkie does not send the customer back
  ready: (cfg) => !!(cfg.api_key && cfg.app_token),
  async create({ order, cart, cfg, mode, description }) {
    const days = Math.max(1, Math.min(60, +cfg.days || 2));
    const r = await call('Tikkie', API(mode) + '/paymentrequests', { method: 'POST', headers: head(cfg), json: {
      description: clip(description || order.number), amountInCents: Math.round(cart.total_cents), referenceId: clip(order.number),
      expiryDate: day(new Date(Date.now() + days * 86400000)) } });
    if (!r.paymentRequestToken || !r.url) throw new PayError('Tikkie', 'no payment request was returned', 502);
    return { id: r.paymentRequestToken, payUrl: r.url };
  },
  async fetch(order, cfg) { return normal(await call('Tikkie', `${API(order.payment_mode)}/paymentrequests/${encodeURIComponent(order.payment_id)}`, { headers: head(cfg) })); },
  // a refund goes back per payment of the request: the newest payments first until the amount is covered
  async refund(order, cfg, cents) {
    const base = `${API(order.payment_mode)}/paymentrequests/${encodeURIComponent(order.payment_id)}/payments`;
    const list = ((await call('Tikkie', base + '?pageNumber=0&pageSize=50', { headers: head(cfg) })).payments || []).filter((p) => p.paymentToken);
    if (!list.length) throw new PayError('Tikkie', 'this payment request has no payments to refund', 400);
    let left = Math.round(cents), last = null;
    for (const p of list) {
      if (left <= 0) break;
      const part = Math.min(left, p.amountInCents || left);
      last = await call('Tikkie', `${base}/${encodeURIComponent(p.paymentToken)}/refunds`, { method: 'POST', headers: head(cfg), json: { description: clip('Refund ' + order.number), amountInCents: part, referenceId: clip('R' + order.number) } });
      left -= part;
    }
    return { id: (last && last.refundToken) || '', status: (last && last.status) || 'PENDING' };
  },
  // { subscriptionId, notificationType: PAYMENT | REFUND, paymentRequestToken, paymentToken }
  webhook(raw) {
    let n; try { n = JSON.parse(raw.toString('utf8')); } catch { return null; }
    const token = n && typeof n.paymentRequestToken === 'string' ? n.paymentRequestToken : '';
    return /^[\w-]{4,80}$/.test(token) ? { by: 'payment_id', value: token } : null;
  },
  async test(cfg, mode, ctx = {}) {
    const save = {};
    let c = cfg;
    if (!c.app_token && mode === 'test') {
      const r = await call('Tikkie', API(mode) + '/sandboxapps', { method: 'POST', headers: { 'API-Key': c.api_key }, json: {} });
      if (!r.appToken) throw new PayError('Tikkie', 'the sandbox did not return an app token', 502);
      save.test_app_token = r.appToken; c = { ...c, app_token: r.appToken };
    }
    if (!c.app_token) throw new PayError('Tikkie', 'add the app token from the Tikkie portal', 400);
    await call('Tikkie', API(mode) + '/paymentrequests?pageNumber=0&pageSize=1', { headers: head(c) });
    let hook = '';
    if (ctx.webhook) {
      await call('Tikkie', API(mode) + '/paymentrequestssubscription', { method: 'POST', headers: head(c), json: { url: ctx.webhook } });
      hook = ' Tikkie now sends payment notifications to this site.';
    }
    return { message: `Connected (${mode}).${save.test_app_token ? ' A sandbox app token was made and saved.' : ''}${hook}`, save };
  },
};
