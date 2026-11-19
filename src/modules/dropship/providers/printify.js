'use strict';
// Printify (api.printify.com/v1): print on demand through many print partners. A personal access token (Printify →
// My profile → Connections) goes in "Authorization: Bearer"; products live in a Printify shop (the first one,
// or the shop id you set). Prices and costs are in cents of the shop's currency.
// Orders: created and left "on hold" (draft; send to production here or in Printify) or sent to production at once.
const { request, list, text, httpsUrl, SupplierError, splitName } = require('./common');

const BASE = 'https://api.printify.com/v1';
const NAME = 'Printify';
const pi = (cfg, path, opts = {}) => request(NAME, BASE + path, { ...opts, headers: { Authorization: `Bearer ${cfg.api_key}`, ...(opts.headers || {}) } });

async function shopId(cfg, ctx) {
  if (cfg.shop_id) return String(cfg.shop_id);
  const saved = ctx.store.get('printify') || {};
  if (saved.key === cfg.api_key && saved.shop) return saved.shop;
  const shops = list(await pi(cfg, '/shops.json'));
  if (!shops.length) throw new SupplierError(`${NAME}: this account has no shop; add one in Printify (choose "API" as the sales channel)`);
  ctx.store.set('printify', { key: cfg.api_key, shop: String(shops[0].id) });
  return String(shops[0].id);
}

module.exports = {
  id: 'printify', name: NAME, currency: 'USD', site: 'https://printify.com',
  help: 'Create a personal access token under Printify → My profile → Connections. Design the products in a Printify shop (sales channel "API" or "Other"); here you import them into the shop.',
  fields: [
    { name: 'api_key', label: 'Personal access token', secret: true },
    { name: 'shop_id', label: 'Shop id (empty: your first Printify shop)' },
  ],
  ready: (cfg) => Boolean(cfg.api_key),
  async test(cfg, ctx) { const s = await shopId(cfg, ctx); return { message: `Connected to Printify (shop ${s})` }; },

  async search(cfg, { q, page = 1 }, ctx) {
    const s = await shopId(cfg, ctx);
    const r = await pi(cfg, `/shops/${s}/products.json`, { query: { page, limit: 50 } });
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    const items = list(r && r.data).filter((p) => words.every((w) => String(p.title).toLowerCase().includes(w))).map((p) => {
      const img = list(p.images).find((i) => i.is_default) || list(p.images)[0];
      const en = list(p.variants).filter((v) => v.is_enabled !== false);
      return { id: String(p.id), title: text(p.title, 150), image: httpsUrl(img && img.src), cost_cents: en.length ? Math.min(...en.map((v) => +v.cost || 0)) : null, currency: 'USD' };
    });
    return { items, page: +page, more: Boolean(r && +r.last_page > +page), note: items.length ? undefined : 'Printify lists the products in your Printify shop; create them there first.' };
  },

  async product(cfg, id, ctx) {
    const s = await shopId(cfg, ctx);
    const p = await pi(cfg, `/shops/${s}/products/${encodeURIComponent(id)}.json`);
    if (!p || !p.id) throw new SupplierError(`${NAME}: product ${id} not found`, 404);
    const imgs = list(p.images);
    const imgFor = (vid) => { const i = imgs.find((x) => list(x.variant_ids).includes(vid)); return httpsUrl(i && i.src); };
    return {
      id: String(p.id), title: text(p.title, 150), description: String(p.description || ''), currency: 'USD', url: '',
      images: [...new Set([imgs.find((i) => i.is_default), ...imgs].filter(Boolean).map((i) => httpsUrl(i.src)).filter(Boolean))].slice(0, 8),
      variants: list(p.variants).filter((v) => v.is_enabled !== false).map((v) => ({ id: String(v.id), sku: text(v.sku, 80), name: text(v.title, 120), cost_cents: Math.round(+v.cost) || null, retail_cents: Math.round(+v.price) || null, stock: v.is_available === false ? 0 : null, image: imgFor(v.id) })),
    };
  },

  async createOrder(cfg, { order, lines, auto }, ctx) {
    const s = await shopId(cfg, ctx);
    const c = order.customer || {}, n = splitName(c.name);
    const r = await pi(cfg, `/shops/${s}/orders.json`, { method: 'POST', json: {
      external_id: String(order.number), label: String(order.number), shipping_method: 1, send_shipping_notification: false,
      line_items: lines.map((l) => ({ product_id: l.product_id, variant_id: +l.variant_id, quantity: l.qty })),
      address_to: { first_name: n.first, last_name: n.last || n.first, email: c.email || '', phone: c.phone || '', country: c.country || 'NL', region: c.region || '', address1: c.street || '', address2: c.address2 || '', city: c.city || '', zip: c.postal_code || '' },
    } });
    if (!r || !r.id) throw new SupplierError(`${NAME}: the order was not created`);
    if (auto) await pi(cfg, `/shops/${s}/orders/${r.id}/send_to_production.json`, { method: 'POST', json: {} });
    return { supplier_order_id: String(r.id), status: auto ? 'confirmed' : 'draft', message: `Printify order ${r.id}${auto ? ' sent to production' : ' created (on hold): send it to production here or in Printify'}` };
  },
  async confirmOrder(cfg, id, ctx) { const s = await shopId(cfg, ctx); await pi(cfg, `/shops/${s}/orders/${encodeURIComponent(id)}/send_to_production.json`, { method: 'POST', json: {} }); return { status: 'confirmed', message: `Printify order ${id} sent to production` }; },
  async orderStatus(cfg, id, ctx) {
    const s = await shopId(cfg, ctx);
    const o = await pi(cfg, `/shops/${s}/orders/${encodeURIComponent(id)}.json`);
    return { status: text(o && o.status, 40), tracking: list(o && o.shipments).map((x) => ({ carrier: text(x.carrier, 60), code: text(x.number, 80), url: httpsUrl(x.url) })).filter((t) => t.code || t.url) };
  },
};
