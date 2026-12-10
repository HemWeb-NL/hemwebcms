'use strict';
// Contrado (UK): print on demand with no minimum order, including genuine Zippo lighters printed in full colour (sent
// unfilled: no fuel, wick and flint included), bags, homeware and clothing. https://www.contrado.com/print-on-demand-api
//
// What is public (10 Dec 2026): Contrado has a REST API ("Helix", e.g. https://api.contrado.app/helix/v1) for its
// catalogue, product sync, design upload, orders and tracking, with a token made under My Account → API Integration
// (developer access) and webhooks signed with HMAC-SHA256. Its documentation (https://api.contrado.app/helix/docs) is
// only open with a Contrado developer account, so the paths, fields and authentication header are NOT known here and
// nothing is guessed: the CMS does not call Contrado's API.
//   products   added by their Contrado product code with what they cost you, a photo and your print file
//              (Dropshipping → Custom products), then imported like any supplier product; a lighter is marked
//              "ships without fuel" (gas lighters are dangerous goods, UN 1057, and Contrado sends them empty)
//   orders     always by hand: a paid order is listed under Supplier orders with the product codes, your print file
//              and the address, and a link to Contrado; you add Contrado's order number and later the tracking, which
//              ships the shop order and mails your customer
//   shipping   the countries you set (Contrado ships worldwide from the UK; EU orders are imports: VAT and customs)
// To check with your account before automating: the Helix API's order endpoint and fields, how a design is attached,
// test orders, and the order statuses and tracking it returns.
const custom = require('../custom');
const { SupplierError } = require('./common');

const NAME = 'Contrado';
const SITE = 'https://www.contrado.com';

module.exports = {
  id: 'contrado', name: NAME, currency: 'GBP', site: SITE,
  help: 'Print on demand from the UK with no minimum, including genuine Zippo lighters with your print (sent without fuel). Add a product by its Contrado product code under Dropshipping → Custom products, with what it costs you, a photo and your print file. Contrado\'s API documentation needs a Contrado developer account, so orders are placed by hand: a paid order is listed under Supplier orders with the address and your print file; add Contrado\'s order number and later the tracking there. Shipped from the UK: orders to the EU are imports.',
  byId: true, designs: true, defaultMode: 'manual',
  fields: [
    { name: 'countries', label: 'Ships to (country codes, comma separated; empty: everywhere)', placeholder: 'NL, BE, DE, FR, GB' },
  ],
  ready: () => true,
  // no API connection (see above): placing and status are by hand
  canPlace: () => false,
  async test() { return { message: 'Contrado is ready: orders are placed by hand at contrado.com (its API needs a Contrado developer account)' }; },
  async search(cfg, { q }) { return custom.itemSearch('contrado', q); },
  async product(cfg, id, ctx) {
    try { return custom.itemProduct(NAME, 'contrado', id, ctx); }
    catch (e) { throw new SupplierError(e.message, e.status || 400); }
  },
  ...custom.shipHelpers('contrado'),

  // the order to place at Contrado: its product page (or contrado.com) and the address to ship to
  cartLink(cfg, { order, lines }) {
    const it = lines.length === 1 ? custom.items.get('contrado', lines[0].variant_id) : null;
    return { cart: (it && it.url) || SITE + '/', host: 'contrado.com', addr: custom.addressOf((order && order.customer) || {}) };
  },
  // the CMS cannot place it: everything you need to order it by hand (the product codes, your print files, the address)
  manualMessage(cfg, { order, lines }) {
    const what = lines.map((l) => {
      const d = l.design;
      return `${l.qty}× ${l.name} (Contrado ${l.variant_id}${d && d.image ? `, print file ${d.image}` : ''}${d && d.text ? `, text "${d.text}"` : ''})`;
    }).join('; ');
    return `order by hand at contrado.com: ${what}; ship to ${custom.addressOf((order && order.customer) || {})}`;
  },
  async createOrder(cfg, { order, lines }) {
    return { supplier_order_id: '', status: 'manual', data: { cart: module.exports.cartLink(cfg, { order, lines }).cart }, message: module.exports.manualMessage(cfg, { order, lines }) };
  },
  async confirmOrder() { throw new SupplierError(`${NAME}: orders are placed by hand at contrado.com; then add its order number here`); },
};
