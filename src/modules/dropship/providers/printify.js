'use strict';
// Printify (api.printify.com/v1): print on demand through many print partners. A personal access token (Printify →
// My profile → Connections) goes in "Authorization: Bearer"; products live in a Printify shop (the first one,
// or the shop id you set). Prices and costs are in cents of the shop's currency.
// Orders: created and left "on hold" (draft; send to production here or in Printify) or sent to production at once.
// New products (10 Dec 2026, developers.printify.com): your image is uploaded (POST /uploads/images.json, base64
// "contents" or a "url"), then a product is made on a blueprint (what is printed on) and a print provider with the
// chosen variants and the image on a print area (POST /shops/{id}/products.json: variants [{ id, price, is_enabled }],
// print_areas [{ variant_ids, placeholders: [{ position, images: [{ id, x, y, scale, angle }] }] }]). The catalogue:
// GET /catalog/blueprints.json, /catalog/blueprints/{id}/print_providers.json and …/print_providers/{pp}/variants.json
// (variants with their placeholders: the print areas). It can then be imported and ordered like any Printify product.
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

const ids = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map((x) => +x).filter((x) => Number.isInteger(x) && x > 0))];
const num = (v, def, lo, hi) => { const n = parseFloat(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; };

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

  // ---- the catalogue and new products
  async blueprints(cfg, { q = '' } = {}) {
    const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
    return list(await pi(cfg, '/catalog/blueprints.json')).filter((b) => words.every((w) => `${b.title} ${b.brand} ${b.model}`.toLowerCase().includes(w)))
      .slice(0, 100).map((b) => ({ id: b.id, title: text(b.title, 150), brand: text(b.brand, 80), model: text(b.model, 80), image: httpsUrl(list(b.images)[0]) }));
  },
  async printProviders(cfg, blueprint) {
    if (!ids([blueprint]).length) throw new SupplierError(`${NAME}: choose a blueprint`);
    return list(await pi(cfg, `/catalog/blueprints/${+blueprint}/print_providers.json`)).map((p) => ({ id: p.id, title: text(p.title, 120), location: p.location || null }));
  },
  async blueprintVariants(cfg, blueprint, provider) {
    if (!ids([blueprint]).length || !ids([provider]).length) throw new SupplierError(`${NAME}: choose a blueprint and a print provider`);
    const r = await pi(cfg, `/catalog/blueprints/${+blueprint}/print_providers/${+provider}/variants.json`);
    const vs = list(r && r.variants).map((v) => ({ id: v.id, title: text(v.title, 120), options: v.options || {}, positions: list(v.placeholders).map((p) => p.position).filter(Boolean) }));
    return { variants: vs, positions: [...new Set(vs.flatMap((v) => v.positions))] };
  },
  // a new product with your image: { title, description, blueprint_id, print_provider_id (empty: the first),
  // variants (ids; empty: all, at most 100), price_cents (Printify's retail price), position ('front'), x, y, scale,
  // image: { file_name, contents (base64) | url } } → { id, title }
  async createProduct(cfg, b, ctx) {
    const s = await shopId(cfg, ctx);
    const blueprint = ids([b.blueprint_id])[0];
    if (!blueprint) throw new SupplierError(`${NAME}: fill in the blueprint id (the number in the product's address in Printify's catalogue)`);
    const title = text(b.title, 150);
    if (!title) throw new SupplierError(`${NAME}: fill in a name`);
    const price = Math.round(+b.price_cents);
    if (!(price > 0)) throw new SupplierError(`${NAME}: fill in the price at Printify (cents)`);
    let provider = ids([b.print_provider_id])[0];
    if (!provider) { const pp = await module.exports.printProviders(cfg, blueprint); if (!pp.length) throw new SupplierError(`${NAME}: no print provider makes blueprint ${blueprint}`); provider = pp[0].id; }
    const cat = await module.exports.blueprintVariants(cfg, blueprint, provider);
    const want = ids(b.variants);
    const vs = (want.length ? cat.variants.filter((v) => want.includes(v.id)) : cat.variants).slice(0, 100);
    if (!vs.length) throw new SupplierError(`${NAME}: none of these variants is made by print provider ${provider}`);
    const position = String(b.position || '').trim().toLowerCase() || (cat.positions.includes('front') ? 'front' : cat.positions[0] || 'front');
    if (cat.positions.length && !cat.positions.includes(position)) throw new SupplierError(`${NAME}: this product has no print area "${position}" (it has: ${cat.positions.join(', ')})`);
    const img = b.image || {};
    const up = await pi(cfg, '/uploads/images.json', { method: 'POST', json: img.contents ? { file_name: img.file_name || 'design.png', contents: img.contents } : { file_name: img.file_name || 'design.png', url: img.url } });
    if (!up || !up.id) throw new SupplierError(`${NAME}: the image was not uploaded`);
    const r = await pi(cfg, `/shops/${s}/products.json`, { method: 'POST', json: {
      title, description: String(b.description || title).slice(0, 5000), blueprint_id: blueprint, print_provider_id: provider,
      variants: vs.map((v) => ({ id: v.id, price, is_enabled: true })),
      print_areas: [{ variant_ids: vs.map((v) => v.id), placeholders: [{ position, images: [{ id: up.id, x: num(b.x, 0.5, 0, 1), y: num(b.y, 0.5, 0, 1), scale: num(b.scale, 1, 0.05, 5), angle: 0 }] }] }],
    } });
    if (!r || !r.id) throw new SupplierError(`${NAME}: the product was not created`);
    return { id: String(r.id), title: text(r.title || title, 150) };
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
