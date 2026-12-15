'use strict';
// CJdropshipping (API 2.0, developers.cjdropshipping.com). The API key (CJ → My CJ → Authorization → API) is swapped
// for an access token (valid 180 days, refreshable); the token goes in the CJ-Access-Token header.
// Prices are in USD. Orders: createOrderV2 with payType 3 (created, not paid: a draft you pay in CJ) or 2 (paid from
// your CJ balance at once). The shipping method is the cheapest CJ offers for the destination (or the one you set).
// Print on demand (CJ POD, productType 7): a product with your design attached (Dropshipping → Custom products) is
// ordered with products[].podProperties, a JSON text of at most 500 characters (shopping.html, createOrderV2):
//   POD 2.0 image   [{"areaName":"LogoArea","links":["https://…/logo.png"],"type":"1"}]   (links: transparent PNG)
//   POD 3.0 image   [{"links":["https://…/print.png"],"effectImgs":["https://…/preview.jpg"]}]  (exactly one preview)
//   text only       [{"areaName":"LogoArea","podText":"SLM"}]   (not for POD 3.0; never mixed with links)
// The design area's name differs per product (e.g. LogoArea, Front, Design Area): the owner fills it in as CJ shows it.
// To check with your account: which of your CJ products are POD 2.0 or 3.0 (product query: customizationVersion 5 is
// POD 3.0) and the area names they use; CJ's documentation gives no list of them.
const { request, cents, list, text, httpsUrl, SupplierError, COUNTRIES } = require('./common');

const BASE = 'https://developers.cjdropshipping.com/api2.0/v1';
const NAME = 'CJdropshipping';

async function token(cfg, ctx, fresh = false) {
  const saved = ctx.store.get('cj') || {};
  if (!fresh && saved.key === cfg.api_key && saved.accessToken && Date.parse(saved.accessTokenExpiryDate || 0) > Date.now() + 3600e3) return saved.accessToken;
  let r;
  if (saved.key === cfg.api_key && saved.refreshToken && Date.parse(saved.refreshTokenExpiryDate || 0) > Date.now() + 3600e3) {
    r = await request(NAME, BASE + '/authentication/refreshAccessToken', { method: 'POST', json: { refreshToken: saved.refreshToken } }).catch(() => null);
  }
  if (!r || !r.data || !r.data.accessToken) r = await request(NAME, BASE + '/authentication/getAccessToken', { method: 'POST', json: { apiKey: cfg.api_key } });
  if (!r.data || !r.data.accessToken) throw new SupplierError(`${NAME}: ${r.message || 'the API key was not accepted'}`);
  ctx.store.set('cj', { key: cfg.api_key, ...r.data });
  return r.data.accessToken;
}

async function cj(cfg, ctx, path, opts = {}, retry = true) {
  const tok = await token(cfg, ctx);
  let r;
  try { r = await request(NAME, BASE + path, { ...opts, headers: { 'CJ-Access-Token': tok, ...(opts.headers || {}) } }); }
  catch (e) { if (retry && /401|token/i.test(e.message)) { ctx.store.set('cj', { ...(ctx.store.get('cj') || {}), accessToken: '' }); return cj(cfg, ctx, path, opts, false); } throw e; }
  if (r && (r.result === false || (r.code && +r.code !== 200))) {
    if (retry && /token/i.test(String(r.message))) { ctx.store.set('cj', { ...(ctx.store.get('cj') || {}), accessToken: '' }); return cj(cfg, ctx, path, opts, false); }
    throw new SupplierError(`${NAME}: ${r.message || 'request refused'}`);
  }
  return r.data;
}

// a line's design (dropship custom.js designFor) → CJ's podProperties text; null without a design
function podProperties(design) {
  if (!design) return null;
  let v;
  if (design.kind === 'text') {
    if (!design.text) return null;
    if (!design.area) throw new SupplierError(`${NAME}: fill in the design area (as CJ names it, e.g. LogoArea) of the product's design under Dropshipping → Custom products`);
    v = [{ areaName: design.area, podText: design.text }];
  } else if (design.kind === 'pod3') {
    if (!design.links.length || !design.preview) throw new SupplierError(`${NAME}: a POD 3.0 design needs a print file and a preview image`);
    v = [{ links: design.links, effectImgs: [design.preview] }];
  } else {
    if (!design.links.length) return null;
    if (!design.area) throw new SupplierError(`${NAME}: fill in the design area (as CJ names it, e.g. LogoArea) of the product's design under Dropshipping → Custom products`);
    v = [{ areaName: design.area, links: design.links, type: '1' }];
  }
  if ([...(v[0].links || []), ...(v[0].effectImgs || [])].some((u) => !/^https?:\/\//.test(u))) throw new SupplierError(`${NAME}: CJ fetches your print file from the site: fill in the shop's public address (Shop → Settings) first`);
  const s = JSON.stringify(v);
  if (s.length > 500) throw new SupplierError(`${NAME}: the design's details are longer than the 500 characters CJ takes (a shorter site address or area name helps)`);
  return s;
}

const stockOf = (v) => {
  const inv = list(v.inventories || v.inventory);
  if (inv.length) return inv.reduce((n, i) => n + (+i.totalInventory || +i.totalInventoryNum || +i.storageNum || 0), 0);
  return v.inventoryNum !== undefined ? +v.inventoryNum : null;
};

module.exports = {
  id: 'cj', name: NAME, currency: 'USD', site: 'https://cjdropshipping.com',
  help: 'Your API key is under CJ → My CJ → Authorization → API. CJ prices are in US dollars; orders are paid from your CJ balance (automatic) or left unpaid in CJ (draft). Print-on-demand products print your design: attach it under Dropshipping → Custom products.',
  designs: true,
  fields: [
    { name: 'api_key', label: 'API key', secret: true },
    { name: 'from_country', label: 'Ship from (warehouse country, e.g. CN, DE, NL)', placeholder: 'CN' },
    { name: 'logistic', label: 'Shipping method (empty: the cheapest)', placeholder: 'CJPacket Ordinary' },
  ],
  ready: (cfg) => Boolean(cfg.api_key),
  async test(cfg, ctx) { await token(cfg, ctx, true); return { message: 'Connected to CJdropshipping' }; },

  async search(cfg, { q, page = 1 }, ctx) {
    const data = await cj(cfg, ctx, '/product/listV2', { query: { keyWord: q, page, size: 20 } });
    const items = [];
    for (const c of list(data && data.content)) for (const p of list(c.productList)) items.push({ id: String(p.id), title: text(p.nameEn), image: httpsUrl(p.bigImage), cost_cents: cents(p.sellPrice), currency: 'USD' });
    return { items, page: +page, more: Boolean(data && +data.totalPages > +page) };
  },

  async product(cfg, id, ctx) {
    const p = await cj(cfg, ctx, '/product/query', { query: { pid: id, countryCode: ctx.country } });
    if (!p) throw new SupplierError(`${NAME}: product ${id} not found`, 404);
    const images = [...new Set([p.bigImage, ...list(p.productImageSet), ...list(p.productImage)].map(httpsUrl).filter(Boolean))];
    return {
      id: String(p.pid), title: text(p.productNameEn, 150), type: text(p.categoryName, 120), description: String(p.description || ''), images, currency: 'USD',
      url: `https://cjdropshipping.com/product/-p-${encodeURIComponent(p.pid)}.html`, weight_grams: Math.round(+p.productWeight || 0) || null,
      // a customisable (print on demand) product: attach your design before selling it (customizationVersion 5: POD 3.0)
      pod: +p.customization === 1 || String(p.productType) === '7' || +p.customizationVersion > 0, pod3: +p.customizationVersion === 5,
      variants: list(p.variants).map((v) => ({ id: String(v.vid), sku: text(v.variantSku, 80), name: text(v.variantNameEn || v.variantKey, 120), cost_cents: cents(v.variantSellPrice ?? p.sellPrice), stock: stockOf(v), image: httpsUrl(v.variantImage) })),
    };
  },

  // the cheapest (or chosen) CJ shipping method to the customer's country
  async shipping(cfg, { country, lines }, ctx) {
    const data = await cj(cfg, ctx, '/logistic/freightCalculate', { method: 'POST', json: { startCountryCode: (cfg.from_country || 'CN').toUpperCase(), endCountryCode: country, products: lines.map((l) => ({ quantity: l.qty, vid: l.variant_id })) } });
    const opts = list(data).map((o) => ({ name: o.logisticName, cents: cents(o.logisticPrice), days: o.logisticAging })).filter((o) => o.name);
    if (!opts.length) throw new SupplierError(`${NAME}: no shipping method to ${country}`);
    const want = cfg.logistic && opts.find((o) => o.name.toLowerCase() === String(cfg.logistic).toLowerCase());
    return want || opts.sort((a, b) => (a.cents ?? 1e9) - (b.cents ?? 1e9))[0];
  },

  async createOrder(cfg, { order, lines, auto }, ctx) {
    const c = order.customer || {};
    lines.forEach((l) => podProperties(l.design));   // a design CJ cannot take: refused before anything is made
    const ship = await module.exports.shipping(cfg, { country: c.country || 'NL', lines }, ctx);
    const data = await cj(cfg, ctx, '/shopping/order/createOrderV2', { method: 'POST', json: {
      orderNumber: `${order.number}-cj`, shippingCountryCode: c.country || 'NL', shippingCountry: COUNTRIES[c.country] || c.country || 'Netherlands',
      shippingProvince: c.region || c.city || '', shippingCity: c.city || '', shippingAddress: c.street || '', shippingAddress2: c.address2 || '', shippingZip: c.postal_code || '',
      shippingCustomerName: c.name || '', shippingPhone: c.phone || '', email: c.email || '', logisticName: ship.name, fromCountryCode: (cfg.from_country || 'CN').toUpperCase(),
      payType: auto ? 2 : 3, remark: `Order ${order.number}`,
      products: lines.map((l) => { const pod = podProperties(l.design); return { vid: l.variant_id, quantity: l.qty, ...(pod ? { podProperties: pod } : {}) }; }),
    } });
    const oid = data && (data.orderId || data.orderNum || data.cjOrderId);
    if (!oid) throw new SupplierError(`${NAME}: the order was not created`);
    const pods = lines.filter((l) => l.design && podProperties(l.design)).length;
    return { supplier_order_id: String(oid), status: auto ? 'confirmed' : 'draft', message: `${NAME} order ${oid} (${ship.name})${pods ? `, with your design on ${pods} product${pods === 1 ? '' : 's'}` : ''}${auto ? ', paid from your CJ balance' : ': pay it in CJ (My CJ → Orders) or confirm it here'}` };
  },

  async confirmOrder(cfg, id, ctx) {
    await cj(cfg, ctx, '/shopping/order/confirmOrder', { method: 'PATCH', json: { orderId: id } }).catch(() => null);
    await cj(cfg, ctx, '/shopping/pay/payBalance', { method: 'POST', json: { orderId: id } });
    return { status: 'confirmed', message: `${NAME} order ${id} paid from your CJ balance` };
  },

  async orderStatus(cfg, id, ctx) {
    const o = await cj(cfg, ctx, '/shopping/order/getOrderDetail', { query: { orderId: id } });
    const track = o && (o.trackNumber || o.trackingNumber);
    return { status: text(o && o.orderStatus, 40), tracking: track ? [{ carrier: text(o.logisticName, 60), code: text(track, 80), url: httpsUrl(o.trackingUrl) || `https://www.cjpacket.com/?trackingNumber=${encodeURIComponent(track)}` }] : [] };
  },
  _test: { podProperties },
};
