'use strict';
// BigBuy (api.bigbuy.eu, sandbox api.sandbox.bigbuy.eu): EU wholesaler, prices in EUR. The API key (BigBuy → Synchronise
// → API) goes in "Authorization: Bearer". The catalogue has no keyword search: products are listed per category
// (taxonomy), so a search needs a category; the lists are cached (BigBuy limits how often they may be fetched).
// Orders: "check" first (prices, stock, carrier), then create, paid from the BigBuy wallet ("moneybox"). In draft mode
// the order is checked and waits in the CMS until you confirm it; then it is created and paid.
const { request, cents, list, text, httpsUrl, SupplierError, splitName } = require('./common');

const NAME = 'BigBuy';
const base = (cfg) => (cfg.sandbox ? 'https://api.sandbox.bigbuy.eu' : 'https://api.bigbuy.eu');
const bb = (cfg, path, opts = {}) => request(NAME, base(cfg) + path, { ...opts, headers: { Authorization: `Bearer ${cfg.api_key}`, ...(opts.headers || {}) } });

// per taxonomy: names, prices and images, kept for 6 hours
const cache = new Map();
async function catalogue(cfg, taxonomy, lang) {
  const key = `${cfg.sandbox ? 's' : 'l'}:${taxonomy}:${lang}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.items;
  const q = { parentTaxonomy: taxonomy };
  const [prods, info, imgs] = await Promise.all([
    bb(cfg, '/rest/catalog/products.json', { query: q }),
    bb(cfg, '/rest/catalog/productsinformation.json', { query: { ...q, isoCode: lang } }),
    bb(cfg, '/rest/catalog/productsimages.json', { query: q }).catch(() => []),
  ]);
  const names = new Map(list(info).map((i) => [String(i.id), i]));
  const pics = new Map(list(imgs).map((i) => [String(i.id), list(i.images)]));
  const items = list(prods).filter((p) => p.active !== 0 && p.active !== false).map((p) => {
    const inf = names.get(String(p.id)) || {}, im = pics.get(String(p.id)) || [];
    return { id: String(p.id), sku: String(p.sku || ''), title: text(inf.name || p.sku, 150), description: String(inf.description || ''), cost_cents: cents(p.wholesalePrice), retail_cents: cents(p.retailPrice), images: (im.find((x) => x.isCover) ? [im.find((x) => x.isCover), ...im.filter((x) => !x.isCover)] : im).map((x) => httpsUrl(x.url)).filter(Boolean), weight_grams: p.weight ? Math.round(+p.weight * 1000) : null };
  });
  cache.set(key, { at: Date.now(), items });
  return items;
}
const findCached = (id) => { for (const { items } of cache.values()) { const p = items.find((x) => x.id === String(id) || x.sku === String(id)); if (p) return p; } return null; };

async function stockOf(cfg, sku) {
  const r = await bb(cfg, '/rest/catalog/productsstockbyreference.json', { method: 'POST', json: { product_stock_request: { products: [{ sku }] } } }).catch(() => null);
  const row = list(r).find((x) => String(x.sku) === String(sku));
  return row ? list(row.stocks).reduce((n, s) => n + (+s.quantity || 0), 0) : null;
}

const orderBody = (order, lines, carrier, payment) => {
  const c = order.customer || {}, n = splitName(c.name);
  return { order: {
    internalReference: order.number, language: (order.lang || 'nl').slice(0, 2), paymentMethod: payment, carriers: carrier ? [{ name: carrier }] : [],
    shippingAddress: { firstName: n.first, lastName: n.last || n.first, country: c.country || 'NL', postcode: c.postal_code || '', town: c.city || '', address: [c.street, c.address2].filter(Boolean).join(', '), phone: c.phone || '', email: c.email || '', comment: '' },
    products: lines.map((l) => ({ reference: l.sku, quantity: l.qty })),
  } };
};

module.exports = {
  id: 'bigbuy', name: NAME, currency: 'EUR', site: 'https://www.bigbuy.eu',
  help: 'Your API key is under BigBuy → Synchronise → API (a sandbox key works with "Sandbox" on). BigBuy has no keyword search: pick a category, then search within it. Orders are paid from your BigBuy wallet.',
  fields: [
    { name: 'api_key', label: 'API key', secret: true },
    { name: 'sandbox', label: 'Sandbox (test) account', type: 'checkbox' },
  ],
  ready: (cfg) => Boolean(cfg.api_key),
  needsCategory: true,
  async test(cfg) { const t = await bb(cfg, '/rest/catalog/taxonomies.json', { query: { firstLevel: '' } }); return { message: `Connected to BigBuy (${list(t).length} main categories)` }; },
  async categories(cfg, ctx) { return list(await bb(cfg, '/rest/catalog/taxonomies.json', { query: { isoCode: ctx.lang || 'en' } })).map((t) => ({ id: String(t.id), name: text(t.name, 120), parent: t.parentTaxonomy ? String(t.parentTaxonomy) : '' })); },

  async search(cfg, { q, page = 1, category }, ctx) {
    if (!category) return { items: [], page: 1, more: false, note: 'BigBuy has no keyword search: choose a category (GET /dropship/categories?provider=bigbuy) and search within it.' };
    const all = await catalogue(cfg, category, ctx.lang || 'en');
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    const hits = all.filter((p) => words.every((w) => (p.title + ' ' + p.sku).toLowerCase().includes(w)));
    const from = (Math.max(1, +page) - 1) * 20;
    return { items: hits.slice(from, from + 20).map((p) => ({ id: p.id, title: p.title, image: p.images[0] || '', cost_cents: p.cost_cents, currency: 'EUR' })), page: +page, more: hits.length > from + 20 };
  },

  async product(cfg, id, ctx) {
    let p = findCached(id);
    if (!p) {
      const [prod, info, img] = await Promise.all([
        bb(cfg, `/rest/catalog/product/${encodeURIComponent(id)}.json`),
        bb(cfg, `/rest/catalog/productinformation/${encodeURIComponent(id)}.json`, { query: { isoCode: ctx.lang || 'en' } }).catch(() => null),
        bb(cfg, `/rest/catalog/productimages/${encodeURIComponent(id)}.json`).catch(() => null),
      ]);
      if (!prod || !prod.id) throw new SupplierError(`${NAME}: product ${id} not found`, 404);
      const inf = list(info)[0] || {}, ims = list(img && img.images);
      p = { id: String(prod.id), sku: String(prod.sku || ''), title: text(inf.name || prod.sku, 150), description: String(inf.description || ''), cost_cents: cents(prod.wholesalePrice), images: ims.map((x) => httpsUrl(x.url)).filter(Boolean), weight_grams: prod.weight ? Math.round(+prod.weight * 1000) : null };
    }
    const stock = await stockOf(cfg, p.sku);
    return { id: p.id, title: p.title, description: p.description, images: p.images, currency: 'EUR', url: '', weight_grams: p.weight_grams,
      variants: [{ id: p.id, sku: p.sku, name: '', cost_cents: p.cost_cents, stock, image: p.images[0] || '' }] };
  },

  async shipping(cfg, { country, postcode, lines }) {
    const r = await bb(cfg, '/rest/shipping/orders.json', { method: 'POST', json: { order: { delivery: { isoCountry: country, postcode: postcode || '' }, products: lines.map((l) => ({ reference: l.sku, quantity: l.qty })) } } });
    const opts = list(r && r.shippingOptions).map((o) => ({ name: o.shippingService && (o.shippingService.serviceName || o.shippingService.name), cents: cents(o.cost), days: o.shippingService && o.shippingService.delay })).filter((o) => o.name);
    if (!opts.length) throw new SupplierError(`${NAME}: no carrier delivers this to ${country}`);
    return opts.sort((a, b) => (a.cents ?? 1e9) - (b.cents ?? 1e9))[0];
  },

  // draft: check only (BigBuy has no unpaid orders through the API); the order is created when you confirm
  async createOrder(cfg, { order, lines, auto }) {
    const c = order.customer || {};
    const ship = await module.exports.shipping(cfg, { country: c.country || 'NL', postcode: c.postal_code, lines });
    const body = orderBody(order, lines, ship.name, 'moneybox');
    const check = await bb(cfg, '/rest/order/check/multishipping.json', { method: 'POST', json: body });
    const errors = list(check && check.errors);
    if (errors.length) throw new SupplierError(`${NAME}: ${text(errors[0].message || JSON.stringify(errors[0]), 200)}`);
    const total = list(check && check.orders).reduce((n, o) => n + (cents(o.total) || 0), 0);
    if (!auto) return { supplier_order_id: '', status: 'draft', data: { body }, message: `Checked with BigBuy: € ${(total / 100).toFixed(2)} via ${ship.name}. Confirm to place and pay it from your BigBuy wallet.` };
    const r = await bb(cfg, '/rest/order/create/multishipping.json', { method: 'POST', json: body });
    const ids = list(r && r.orders).map((o) => o.id || o.orderId).filter(Boolean);
    return { supplier_order_id: ids.join(',') || order.number, status: 'confirmed', message: `BigBuy order ${ids.join(', ') || ''} placed and paid from your wallet (${ship.name})` };
  },
  async confirmOrder(cfg, id, ctx, row) {
    const body = row && row.data && row.data.body;
    if (!body) throw new SupplierError(`${NAME}: send the order again first`);
    const r = await bb(cfg, '/rest/order/create/multishipping.json', { method: 'POST', json: body });
    const ids = list(r && r.orders).map((o) => o.id || o.orderId).filter(Boolean);
    return { supplier_order_id: ids.join(','), status: 'confirmed', message: `BigBuy order ${ids.join(', ')} placed and paid from your wallet` };
  },
  async orderStatus(cfg, id) {
    const first = String(id).split(',')[0];
    const o = await bb(cfg, `/rest/order/${encodeURIComponent(first)}.json`);
    const t = await bb(cfg, `/rest/tracking/order/${encodeURIComponent(first)}.json`).catch(() => null);
    const tracks = list(t).flatMap((x) => list(x.trackings || x)).filter((x) => x && (x.trackingNumber || x.statusUrl));
    return { status: text(o && (o.status || o.statusName), 40), tracking: tracks.map((x) => ({ carrier: text(x.carrier && (x.carrier.name || x.carrier), 60), code: text(x.trackingNumber, 80), url: httpsUrl(x.statusUrl) })) };
  },
  _cache: cache,
};
