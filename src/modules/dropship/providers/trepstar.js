'use strict';
// TrepStar (US): custom-printed USB sticks (and discs) made one at a time with your artwork and data, no minimum order.
// HTTP Gateway API (https://trepstar.com/http-gateway-api.asp): plain text and XML, an API key (TrepStar → account
// settings, at the bottom) in API_KEY.
//   products   made in the TrepStar dashboard (artwork, data, packaging); its API has no product list and CreateProduct
//              is only given on request, so a product is added here by its TrepStar product ID with its cost
//              (Dropshipping → Custom products) and imported like any supplier product
//   orders     SubmitProductOrder at /custdata.asp (several products: productid and quantity joined with "x"); the
//              answer holds "[SUCCESS]" or "[ERRORMSGBEGIN] ERRCODE#nnnnnn [FAILURE] … [ERRORMSGEND]". mode=test orders
//              show in the dashboard but are never made; mode=prod is billed to your TrepStar balance (on hold while
//              it is empty). The invoice (our order number) is the order's reference: a duplicate (000035) is the same order.
//              TrepStar has no draft: "draft" here keeps the order in the CMS until you confirm it, then it is sent.
//   status     getOrderStatusByInvoice at /custdataXML.asp: OrderStatus ERROR, HOLD, PROCESSING or SHIPPED, the
//              shipping method and the TrackingID (USPS, followed at endicia.com). Over 1000 calls a day cost $0.01 each.
//   shipping   from the US (USPS; tracking may stop at the border unless Priority); the countries are yours to set.
//              US and Canadian addresses need a state or province.
// Not in the documentation, to check with your account: whether the order answer carries TrepStar's own order number,
// and the customs value TrepStar uses for EU orders (its default is $6.00 unless the price is put on the customs form).
const { request, text, SupplierError } = require('./common');
const custom = require('../custom');

const BASE = 'https://www.trepstar.com';
const NAME = 'TrepStar';
const METHODS = ['standard', 'rtrackstandard', 'priority'];
const ERRORS = { '000002': 'invalid access', '000010': 'the product ID is empty', '000013': 'the name is empty', '000035': 'duplicate order', '000553': 'the API key is missing', '000555': 'this product does not belong to your account', '000661': 'the API key does not match', '003101': 'more than 250 items' };

async function ts(path, params) {
  const r = await request(NAME, BASE + path, { method: 'POST', form: params, raw: true });
  return String(r || '');
}
// "[ERRORMSGBEGIN] ERRCODE#000555 [FAILURE] message [ERRORMSGEND]" → { code, message }; null when it succeeded
function failure(body) {
  if (/\[SUCCESS\]/.test(body)) return null;
  const m = /\[ERRORMSGBEGIN\]\s*ERRCODE#(\d+)\s*\[FAILURE\]\s*([\s\S]*?)\s*\[ERRORMSGEND\]/.exec(body);
  return m ? { code: m[1], message: text(m[2], 200) || ERRORS[m[1]] || 'refused' } : { code: '', message: text(body.replace(/<[^>]*>/g, ' '), 200) || 'no answer' };
}
const tag = (xml, name) => { const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i').exec(xml); return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : ''; };
async function status(cfg, invoice) {
  const xml = await ts('/custdataXML.asp', { function: 'getOrderStatusByInvoice', API_KEY: cfg.api_key, Invoice: invoice });
  const sec = (/<Status1>([\s\S]*?)<\/Status1>/i.exec(xml) || [, xml])[1];
  return { err: tag(sec, 'ErrorNum'), errDesc: tag(sec, 'ErrorDesc'), status: tag(sec, 'OrderStatus'), statusErr: tag(sec, 'OrderStatusErrNum'), statusErrDesc: tag(sec, 'OrderStatusErrDesc'), method: tag(sec, 'ShippingMethod'), shipDate: tag(sec, 'ShipDate'), tracking: tag(sec, 'TrackingID') };
}
const invoiceOf = (order) => String(order.number || order.id || '').replace(/[^A-Za-z0-9 _./-]/g, '').slice(0, 50);

module.exports = {
  id: 'trepstar', name: NAME, currency: 'USD', site: 'https://trepstar.com',
  help: 'Custom USB sticks one at a time, made in the US. Make the product in your TrepStar dashboard (artwork, data, packaging), then add it here by its TrepStar product ID under Dropshipping → Custom products. Your API key is under TrepStar → account settings (at the bottom). Orders go as test orders (never made) until you tick "Live orders"; live orders are paid from your TrepStar balance. Shipped from the US by USPS: EU orders are imports.',
  byId: true, defaultMode: 'manual',
  fields: [
    { name: 'api_key', label: 'API key', secret: true },
    { name: 'live', label: 'Live orders (unticked: test orders that TrepStar never makes)', type: 'checkbox' },
    { name: 'mail_method', label: 'Shipping (standard, rtrackstandard or priority; empty: your account\'s default)', placeholder: 'rtrackstandard' },
    { name: 'countries', label: 'Ships to (country codes, comma separated; empty: everywhere)', placeholder: 'NL, BE, DE, US' },
  ],
  ready: (cfg) => Boolean(cfg.api_key),
  // the key is checked with a status question for an order that does not exist: 300 (not found) means the key works
  async test(cfg) {
    const r = await status(cfg, 'hemweb-connection-test');
    if (r.err === '200' || r.err === '100') throw new SupplierError(`${NAME}: ${r.errDesc || 'the API key was not accepted'}`);
    return { message: `Connected to TrepStar${cfg.live ? '' : ' (test orders: tick "Live orders" to place real ones)'}` };
  },
  async search(cfg, { q }) { return custom.itemSearch('trepstar', q); },
  async product(cfg, id, ctx) {
    try { return custom.itemProduct(NAME, 'trepstar', id, ctx); }
    catch (e) { throw new SupplierError(e.message, e.status || 400); }
  },
  ...custom.shipHelpers('trepstar'),
  async checkShipping(cfg, { address = {}, lines = [] }) {
    const r = await custom.shipHelpers('trepstar').checkShipping(cfg, { address, lines });
    const cc = String(address.country || '').toUpperCase();
    if (r.ok && ['US', 'CA'].includes(cc) && !String(address.region || '').trim()) return { ok: false, field: 'region', message: 'choose your state or province' };
    return r;
  },

  async createOrder(cfg, { order, lines, auto }) {
    const c = order.customer || {}, cc = String(c.country || 'NL').toUpperCase();
    const inv = invoiceOf(order);
    if (!auto) return { supplier_order_id: '', status: 'draft', data: { invoice: inv }, message: `ready to send to ${NAME} as order ${inv}: confirm it here` };
    if (['US', 'CA'].includes(cc) && !String(c.region || '').trim()) throw new SupplierError(`${NAME}: the address has no state or province, which TrepStar needs for ${cc}`);
    if (lines.reduce((n, l) => n + (+l.qty || 1), 0) > 250) throw new SupplierError(`${NAME}: at most 250 items in one order`);
    const mode = cfg.live ? 'prod' : 'test';
    const method = METHODS.includes(String(cfg.mail_method || '').trim().toLowerCase()) ? String(cfg.mail_method).trim().toLowerCase() : undefined;
    const params = {
      API_KEY: cfg.api_key, productid: lines.map((l) => String(l.variant_id || l.product_id)).join('x'), quantity: lines.map((l) => Math.max(1, Math.min(250, +l.qty || 1))).join('x'),
      invoice: inv, mode, ordermethod: 'url', source: 'cdfulfill', bSendOrderNotificationEmail: '0', nprice: '0', bUsePriceOnCustomsForm: '0',
      name: text(c.name, 75), co: text(c.company, 50), addr: text([c.street, c.address2].filter(Boolean).join(' '), 100), city: text(c.city, 50), st: text(c.region, 25), zip: text(c.postal_code, 20), country: cc, email: text(c.email, 75),
      ...(method ? { typeMailMethod: method } : {}),
    };
    for (const k of Object.keys(params)) if (params[k] === '') delete params[k];
    const f = failure(await ts('/custdata.asp', params));
    if (f && f.code !== '000035') throw new SupplierError(`${NAME}: ${f.message}${f.code ? ` (${f.code})` : ''}`);
    const again = f ? ' (it was sent before)' : '';
    return { supplier_order_id: inv, status: 'confirmed', data: { invoice: inv, mode },
      message: mode === 'test' ? `${NAME} TEST order ${inv} sent${again}: it is never made; tick "Live orders" under Dropshipping → Settings for real orders` : `${NAME} order ${inv} placed${again}: paid from your TrepStar balance (on hold while it is empty)` };
  },
  // a draft is only kept in the CMS: confirming sends it
  async confirmOrder(cfg, id, ctx) { throw new SupplierError(`${NAME}: send the order again with "Place and pay now"`); },
  async orderStatus(cfg, id) {
    const r = await status(cfg, id);
    if (r.err && r.err !== '0') return { status: r.err === '300' ? 'not found' : text(r.errDesc || `error ${r.err}`, 40), tracking: [] };
    const st = String(r.status || '').toUpperCase();
    const note = r.statusErr === '20' ? 'test order' : r.statusErr === '10' ? 'address error' : '';
    const code = text(r.tracking, 80);
    return { status: text([st.toLowerCase(), note].filter(Boolean).join(': '), 40), confirmed: ['PROCESSING', 'SHIPPED'].includes(st),
      tracking: code ? [{ carrier: `USPS${r.method ? ` (${text(r.method, 30)})` : ''}`, code, url: `https://www.endicia.com/tracking/?pic=${encodeURIComponent(code)}` }] : [] };
  },
  _test: { failure, invoiceOf },
};
