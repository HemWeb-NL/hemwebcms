'use strict';
// Printful (api.printful.com): print on demand. You design products in Printful (a "Manual order / API" store);
// they are listed here and imported with their mockups. A private token (Printful → Settings → API) goes in
// "Authorization: Bearer"; an account-level token also needs the store id (X-PF-Store-Id).
// Orders: created as a draft (confirm=false; you confirm in Printful or here) or confirmed at once (charged to the
// card or credit on your Printful account).
const { request, cents, list, text, httpsUrl, SupplierError } = require('./common');

const BASE = 'https://api.printful.com';
const NAME = 'Printful';
const pf = (cfg, path, opts = {}) => request(NAME, BASE + path, { ...opts, headers: { Authorization: `Bearer ${cfg.api_key}`, ...(cfg.store_id ? { 'X-PF-Store-Id': String(cfg.store_id) } : {}), ...(opts.headers || {}) } }).then((r) => (r && r.result !== undefined ? r.result : r));

// the production cost of a catalogue variant (cached for a day)
const costs = new Map();
async function cost(cfg, variantId) {
  const hit = costs.get(variantId);
  if (hit && Date.now() - hit.at < 24 * 3600e3) return hit.c;
  const r = await pf(cfg, `/products/variant/${encodeURIComponent(variantId)}`).catch(() => null);
  const c = { cents: cents(r && r.variant && r.variant.price), currency: (r && r.variant && r.variant.currency) || 'USD' };
  costs.set(variantId, { at: Date.now(), c });
  return c;
}

module.exports = {
  id: 'printful', name: NAME, currency: 'USD', site: 'https://www.printful.com',
  help: 'Create a private token under Printful → Settings → API (access to your store, orders and products). Design the products in Printful first; here you import them into the shop.',
  fields: [
    { name: 'api_key', label: 'Private token', secret: true },
    { name: 'store_id', label: 'Store id (only for an account-level token)' },
  ],
  ready: (cfg) => Boolean(cfg.api_key),
  async test(cfg) { const s = await pf(cfg, '/stores').catch(() => pf(cfg, '/store')); const st = list(s)[0] || s || {}; return { message: `Connected to Printful${st.name ? ` (store ${st.name})` : ''}` }; },

  async search(cfg, { q, page = 1 }) {
    const r = await request(NAME, BASE + '/store/products', { query: { search: q || undefined, limit: 20, offset: (Math.max(1, +page) - 1) * 20 }, headers: { Authorization: `Bearer ${cfg.api_key}`, ...(cfg.store_id ? { 'X-PF-Store-Id': String(cfg.store_id) } : {}) } });
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    const items = list(r && r.result).filter((p) => words.every((w) => String(p.name).toLowerCase().includes(w))).map((p) => ({ id: String(p.id), title: text(p.name, 150), image: httpsUrl(p.thumbnail_url), cost_cents: null, currency: 'USD' }));
    const total = r && r.paging ? +r.paging.total : items.length;
    return { items, page: +page, more: total > Math.max(1, +page) * 20, note: items.length ? undefined : 'Printful lists the products you designed in your Printful store; create them there first.' };
  },

  async product(cfg, id) {
    const r = await pf(cfg, `/store/products/${encodeURIComponent(id)}`);
    if (!r || !r.sync_product) throw new SupplierError(`${NAME}: product ${id} not found`, 404);
    const variants = [];
    for (const v of list(r.sync_variants)) {
      const c = await cost(cfg, v.variant_id);
      const preview = list(v.files).find((f) => f.type === 'preview') || list(v.files)[0];
      variants.push({ id: String(v.id), sku: text(v.sku, 80), name: text(v.name, 150).replace(new RegExp('^' + String(r.sync_product.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[-/]\\s*'), ''), cost_cents: c.cents, retail_cents: cents(v.retail_price), stock: v.availability_status && v.availability_status !== 'active' ? 0 : null, image: httpsUrl(preview && preview.preview_url) || httpsUrl(v.product && v.product.image) });
    }
    const images = [...new Set([httpsUrl(r.sync_product.thumbnail_url), ...variants.map((v) => v.image)].filter(Boolean))].slice(0, 8);
    return { id: String(r.sync_product.id), title: text(r.sync_product.name, 150), description: '', images, currency: (await cost(cfg, list(r.sync_variants)[0] && list(r.sync_variants)[0].variant_id)).currency || 'USD', url: '', variants };
  },

  async createOrder(cfg, { order, lines, auto }) {
    const c = order.customer || {};
    const r = await request(NAME, BASE + '/orders', { method: 'POST', query: { confirm: auto ? 'true' : 'false' }, headers: { Authorization: `Bearer ${cfg.api_key}`, ...(cfg.store_id ? { 'X-PF-Store-Id': String(cfg.store_id) } : {}) },
      json: { external_id: String(order.number).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32), recipient: { name: c.name || '', address1: c.street || '', address2: c.address2 || '', city: c.city || '', state_code: c.region || undefined, country_code: c.country || 'NL', zip: c.postal_code || '', email: c.email || '', phone: c.phone || '' },
        items: lines.map((l) => ({ sync_variant_id: +l.variant_id, quantity: l.qty })) } });
    const o = r && r.result;
    if (!o || !o.id) throw new SupplierError(`${NAME}: the order was not created`);
    return { supplier_order_id: String(o.id), status: auto ? 'confirmed' : 'draft', message: `Printful order ${o.id}${auto ? ' confirmed: it goes into production' : ' saved as a draft: confirm it here or in Printful'}` };
  },
  async confirmOrder(cfg, id) { await pf(cfg, `/orders/${encodeURIComponent(id)}/confirm`, { method: 'POST' }); return { status: 'confirmed', message: `Printful order ${id} confirmed: it goes into production` }; },
  async orderStatus(cfg, id) {
    const o = await pf(cfg, `/orders/${encodeURIComponent(id)}`);
    return { status: text(o && o.status, 40), tracking: list(o && o.shipments).map((s) => ({ carrier: text(s.carrier || s.service, 60), code: text(s.tracking_number, 80), url: httpsUrl(s.tracking_url) })).filter((t) => t.code || t.url) };
  },
};
