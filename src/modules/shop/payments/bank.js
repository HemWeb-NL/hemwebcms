'use strict';
// Bank transfer: no payment page. The customer gets the account number and the order number to mention;
// the shop owner marks the order as paid when the money is in (Orders → the order → Mark as paid).
const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/;
function ibanOk(v) {
  const s = String(v).replace(/\s+/g, '').toUpperCase();
  if (!IBAN.test(s)) return false;
  const n = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let r = 0; for (const d of n) r = (r * 10 + +d) % 97;
  return r === 1;
}
const pretty = (v) => String(v).replace(/\s+/g, '').toUpperCase().replace(/(.{4})/g, '$1 ').trim();

module.exports = {
  id: 'bank', name: 'Bank transfer', checkoutName: 'Bank transfer',
  about: 'Customers transfer the amount themselves; you mark the order as paid when it arrives. No costs, but slower.',
  methods: 'Transfer to our bank account',
  methodList: [{ id: 'banktransfer', name: 'Bank transfer' }],
  refundNote: 'transfer the amount back from your bank account',
  manual: true,
  fields: [
    { name: 'account_name', label: 'Account holder', placeholder: 'HemWeb B.V.' },
    { name: 'iban', label: 'IBAN', placeholder: 'NL00 BANK 0123 4567 89', check: (v) => (ibanOk(v) ? null : 'this is not a valid IBAN') },
    { name: 'bic', label: 'BIC (optional)', placeholder: 'BANKNL2A' },
    { name: 'days', label: 'Pay within (days)', default: '7' },
  ],
  ibanOk, pretty,
  ready: (cfg) => !!(cfg.account_name && cfg.iban),
  async create() { return { id: null, redirect: null }; },
  async fetch() { return null; },
  // instructions for the order page and the e-mail
  instructions(cfg, order) {
    return { name: cfg.account_name, iban: pretty(cfg.iban), bic: cfg.bic || '', reference: order.number, days: Math.max(1, Math.min(60, parseInt(cfg.days, 10) || 7)) };
  },
  async test(cfg) { if (!ibanOk(cfg.iban)) throw Object.assign(new Error('Bank transfer: the IBAN is not valid'), { status: 400 }); return { message: `Customers will transfer to ${pretty(cfg.iban)} (${cfg.account_name}).` }; },
};
