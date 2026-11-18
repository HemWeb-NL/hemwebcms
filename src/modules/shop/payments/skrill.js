'use strict';
// Skrill Quick Checkout (Skrill wallet, cards, Rapid Transfer, Paysafecard, Neteller and local methods).
// The CMS asks Skrill for a session (prepare_only=1) and sends the customer to pay.skrill.com/?sid=…
// Skrill posts the result to the status address, signed with md5sig = MD5(merchant_id, transaction_id,
// MD5(secret word) in upper case, mb_amount, mb_currency, status) in upper case. With the MQI password the CMS
// can also ask Skrill for a payment's status (Merchant Query Interface) and refund it (refund.pl: prepare → sid → refund).
const crypto = require('crypto');
const { call, PayError, decimal } = require('./http');

const PAY = () => (process.env.HEMWEB_SKRILL_PAY || 'https://pay.skrill.com').replace(/\/$/, '');
const MQI = () => process.env.HEMWEB_SKRILL_MQI || 'https://www.skrill.com/app/query.pl';
const REFUND = () => process.env.HEMWEB_SKRILL_REFUND || 'https://www.skrill.com/app/refund.pl';
const tag = (xml, t) => { const m = new RegExp(`<${t}>([^<]*)</${t}>`).exec(String(xml)); return m ? m[1].trim() : ''; };
const md5 = (s) => crypto.createHash('md5').update(String(s), 'utf8').digest('hex');
const LANG = { nl: 'NL', de: 'DE', fr: 'FR', es: 'ES', it: 'IT', pl: 'PL' };
// Skrill status → payment status: 2 processed, 0 pending, -1 cancelled, -2 failed, -3 chargeback
const STATUS = { 2: 'paid', 0: 'open', '-1': 'canceled', '-2': 'failed', '-3': 'refunded' };

function signature(f, secretWord) {
  return md5(`${f.merchant_id || ''}${f.transaction_id || ''}${md5(secretWord).toUpperCase()}${f.mb_amount || ''}${f.mb_currency || ''}${f.status || ''}`).toUpperCase();
}

module.exports = {
  id: 'skrill', name: 'Skrill', checkoutName: 'Skrill',
  about: 'Skrill wallet, cards, Rapid Transfer, Paysafecard and Neteller on Skrill’s Quick Checkout.',
  methods: 'Skrill, cards, Rapid Transfer, Paysafecard',
  methodList: [{ id: 'page', name: 'Skrill' }],
  fields: [
    { name: 'pay_to_email', label: 'Skrill merchant email', mode: true, placeholder: 'shop@example.com', hint: 'For test mode, use the test merchant account Skrill gives you.',
      check: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : 'enter the email address of the merchant account') },
    { name: 'secret_word', label: 'Secret word', secret: true, mode: true, hint: 'Skrill account → Settings → Developer settings → Secret word. Used to check that status messages really come from Skrill.' },
    { name: 'mqi_password', label: 'MQI/API password (optional)', secret: true, mode: true, hint: 'Lets the CMS ask Skrill for the status of a payment when a status message is late. Developer settings → API/MQI password (allow this server’s IP address).' },
  ],
  webhookPath: true,
  signature,
  canRefund: (cfg) => !!cfg.mqi_password,
  refundNote: 'Add the MQI/API password to refund from the order.',
  // refund.pl: prepare (email, MD5 of the MQI password, our transaction_id, amount) → <sid>; refund (sid) → <status>
  async refund(order, cfg, cents, { note } = {}) {
    if (!cfg.mqi_password) throw new PayError('Skrill', 'add the MQI/API password to refund from the CMS', 400);
    const base = { email: cfg.pay_to_email, password: md5(cfg.mqi_password) };
    const prep = await call('Skrill', REFUND(), { method: 'POST', form: { action: 'prepare', ...base, transaction_id: order.number, amount: decimal(cents), refund_note: String(note || 'Refund ' + order.number).slice(0, 100) }, raw: true });
    const sid = tag(prep, 'sid');
    if (!sid) throw new PayError('Skrill', tag(prep, 'error_msg') || 'the refund could not be prepared', 400);
    const done = await call('Skrill', REFUND(), { method: 'POST', form: { action: 'refund', sid }, raw: true });
    const st = tag(done, 'status');
    if (st === '-2' || tag(done, 'error')) throw new PayError('Skrill', tag(done, 'error') || 'the refund failed', 400);
    return { id: tag(done, 'mb_transaction_id') || sid, status: st === '2' ? 'processed' : 'pending' };
  },
  ready: (cfg) => !!(cfg.pay_to_email && cfg.secret_word),
  async create({ order, cart, cfg, urls, lang, site, customer }) {
    const f = new URLSearchParams({
      pay_to_email: cfg.pay_to_email, recipient_description: String(site || '').slice(0, 30), transaction_id: order.number,
      return_url: urls.ret, return_url_text: 'Back to the shop', cancel_url: urls.cancel, status_url: urls.webhook || '',
      language: LANG[lang] || 'EN', amount: decimal(cart.total_cents), currency: cart.currency || 'EUR', prepare_only: '1',
      detail1_description: 'Order', detail1_text: order.number, merchant_fields: 'hw_order', hw_order: order.number,
    });
    if (customer.email) f.set('pay_from_email', customer.email);
    if (!urls.webhook) f.delete('status_url');
    const sid = String(await call('Skrill', PAY() + '/', { method: 'POST', form: f, raw: true })).trim();
    if (!/^[A-Za-z0-9]{16,64}$/.test(sid)) throw new PayError('Skrill', 'the payment could not be prepared: ' + sid.slice(0, 120), 400);
    return { id: sid, redirect: `${PAY()}/?sid=${sid}` };
  },
  // only with the MQI password; otherwise the status message from Skrill decides
  async fetch(order, cfg) {
    if (!cfg.mqi_password) return null;
    const out = await call('Skrill', MQI(), { method: 'POST', form: { action: 'status_trn', email: cfg.pay_to_email, password: md5(cfg.mqi_password), trn_id: order.number }, raw: true });
    const lines = String(out).trim().split(/\r?\n/);
    if (!/^200\b/.test(lines[0] || '')) return null; // 403 Transaction not found: the customer did not pay yet
    const f = Object.fromEntries(new URLSearchParams(lines.slice(1).join('&')));
    return { id: f.mb_transaction_id || order.payment_id, status: STATUS[f.status] || 'open', method: f.payment_type || 'skrill' };
  },
  // the status message, checked with the secret word, the merchant address and the amount of the order
  webhook(raw, req, cfgFor, findOrder) {
    const f = Object.fromEntries(new URLSearchParams(raw.toString('utf8')));
    if (!f.transaction_id || !f.md5sig) return null;
    const order = findOrder('number', f.transaction_id);
    if (!order) return null;
    const cfg = cfgFor(order.payment_mode);
    if (!cfg.secret_word || f.md5sig.toUpperCase() !== signature(f, cfg.secret_word)) throw Object.assign(new Error('Skrill: the status message is not signed with the secret word'), { status: 400 });
    if (String(f.pay_to_email || '').toLowerCase() !== String(cfg.pay_to_email).toLowerCase()) throw Object.assign(new Error('Skrill: the status message is for another merchant account'), { status: 400 });
    const paid = Math.round(Number(f.amount || f.mb_amount) * 100);
    if (STATUS[f.status] === 'paid' && (paid !== order.total_cents || String(f.currency || f.mb_currency).toUpperCase() !== String(order.currency).toUpperCase())) {
      throw Object.assign(new Error(`Skrill: the amount paid (${f.amount} ${f.currency}) is not the order total`), { status: 400 });
    }
    return { by: 'number', value: f.transaction_id, payment: { id: f.mb_transaction_id || order.payment_id, status: STATUS[f.status] || 'open', method: f.payment_type || 'skrill' } };
  },
  async test(cfg, mode) {
    // a session for one cent is prepared and never used: it shows that the merchant account accepts payments
    const sid = String(await call('Skrill', PAY() + '/', { method: 'POST', form: { pay_to_email: cfg.pay_to_email, amount: '0.01', currency: 'EUR', prepare_only: '1', transaction_id: 'hw-test-' + Date.now() }, raw: true })).trim();
    if (!/^[A-Za-z0-9]{16,64}$/.test(sid)) throw new PayError('Skrill', 'the merchant account was refused: ' + sid.slice(0, 120), 400);
    return { message: `Skrill accepts payments for ${cfg.pay_to_email} (${mode}).` };
  },
};
