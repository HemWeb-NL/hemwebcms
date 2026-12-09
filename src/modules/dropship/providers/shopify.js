'use strict';
// Shopify: resell the products of a Shopify store (with the owner's permission). The catalogue is read from the
// store's public product feed (/products.json and /products/<handle>.js), so listing and importing needs no key.
// With an Admin API token of the store (scope read_products), the catalogue is read through the Admin API instead, so
// it keeps working when the store itself is closed or no longer listed.
// Orders:
// - with an Admin API token of that store (the owner makes a custom app with the scopes write_draft_orders and
//   read_orders): a draft order with the customer's address (draft), or a draft that is completed at once as an
//   order with payment pending (automatic), which the owner then ships;
// - without a token: the order is listed here with a cart link of that store and the address to fill in (by hand).
// The store's own prices are the cost; the shop price adds the margin and VAT from the dropshipping settings.
const { request, list, text, httpsUrl, SupplierError } = require('./common');

const NAME = 'Shopify';
const API = '2024-10';
const PAGE = 250;

const base = (cfg) => {
  let u = String(cfg.store_url || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try { const x = new URL(u); return x.protocol === 'https:' ? `https://${x.host}` : ''; } catch { return ''; }
};
const cur = (cfg) => (String(cfg.currency || '').toUpperCase().match(/^[A-Z]{3}$/) || ['USD'])[0];

// the store's details (currency, its myshopify.com address for the Admin API), cached for an hour
const metas = new Map();
async function meta(cfg) {
  const b = base(cfg), hit = metas.get(b);
  if (hit && Date.now() - hit.at < 3600e3) return hit.m;
  const m = await request(NAME, b + '/meta.json');
  if (!m || typeof m !== 'object') throw new SupplierError(`${NAME}: ${b} does not look like a Shopify store`, 502);
  metas.set(b, { at: Date.now(), m });
  return m;
}
async function admin(cfg, path, opts = {}) {
  if (!cfg.admin_token) throw new SupplierError(`${NAME}: no Admin API token`, 400);
  const m = await meta(cfg).catch(() => ({}));
  const host = /^[a-z0-9-]+\.myshopify\.com$/i.test(String(m.myshopify_domain || '')) ? m.myshopify_domain : new URL(base(cfg)).host;
  return request(NAME, `https://${host}/admin/api/${API}${path}`, { ...opts, headers: { 'X-Shopify-Access-Token': cfg.admin_token, ...(opts.headers || {}) } });
}

// the Admin API's products in the shape of the public feed (variants with "available", images with "src")
function fromAdmin(p) {
  const img = new Map(list(p.images).map((i) => [String(i.id), i.src]));
  return { id: p.id, handle: p.handle, title: p.title, product_type: p.product_type, vendor: p.vendor, tags: String(p.tags || '').split(',').map((t) => t.trim()).filter(Boolean),
    body_html: p.body_html || '', images: list(p.images).map((i) => ({ src: i.src })),
    variants: list(p.variants).map((v) => ({ id: v.id, title: v.title, sku: v.sku, price: v.price, image: img.get(String(v.image_id)) || '',
      available: !v.inventory_management || v.inventory_policy === 'continue' || +v.inventory_quantity > 0 })) };
}
// every active product through the Admin API (by since_id, 250 at a time), kept for ten minutes
const adminCache = new Map();
async function adminAll(cfg) {
  const k = base(cfg), hit = adminCache.get(k);
  if (hit && Date.now() - hit.at < 600e3) return hit.list;
  const out = [];
  let since = 0;
  for (let n = 0; n < 40; n++) {
    const r = await admin(cfg, '/products.json', { query: { limit: PAGE, status: 'active', since_id: since || undefined } });
    const got = list(r && r.products);
    out.push(...got.map(fromAdmin));
    if (got.length < PAGE) break;
    since = got[got.length - 1].id;
  }
  adminCache.set(k, { at: Date.now(), list: out });
  return out;
}
// one page of the catalogue: the Admin API with a token, else the store's public feed
async function page(cfg, n) {
  if (cfg.admin_token) return (await adminAll(cfg)).slice((n - 1) * PAGE, n * PAGE);
  const r = await request(NAME, base(cfg) + '/products.json', { query: { limit: PAGE, page: n } });
  return list(r && r.products);
}
const variantName = (v) => (/^default title$/i.test(String(v.title || '')) ? '' : text(v.title, 150));
const available = (p) => list(p.variants).some((v) => v.available !== false);

module.exports = {
  id: 'shopify', name: NAME, currency: 'USD', site: 'https://www.shopify.com',
  help: 'The address of a Shopify store whose products you may resell (for example https://shop.example.com). Listing and importing needs no key while the store is open. For orders that go to the store by themselves, the store owner makes a custom app (Settings → Apps and sales channels → Develop apps) with the scopes read_products, write_draft_orders and read_orders and gives you its Admin API access token; the products are then also read through it, so they stay available when the store itself is closed. Without a token you order by hand with the cart link on the order. Tick "Import new products by themselves" to keep the whole store in your shop: new products are added at the next update, and products the store stops selling are hidden.',
  fields: [
    { name: 'store_url', label: 'Store address', placeholder: 'https://shop.example.com' },
    { name: 'currency', label: 'Currency of the store prices (USD, EUR, …)', placeholder: 'USD' },
    { name: 'admin_token', label: 'Admin API access token (optional: orders, and products when the store is closed)', secret: true },
    { name: 'auto_import', label: 'Import new products by themselves and hide the ones the store stops selling', type: 'checkbox' },
  ],
  ready: (cfg) => Boolean(base(cfg)),
  currencyFor: cur,
  async test(cfg) {
    const m = await meta(cfg).catch((e) => { if (!cfg.admin_token) throw e; return {}; });
    const n = (await page(cfg, 1)).length;
    const warn = m.currency && String(m.currency).toUpperCase() !== cur(cfg) ? ` Note: the store shows prices in ${m.currency}; set the currency to ${m.currency}.` : '';
    let tok = '';
    if (cfg.admin_token) { const s = await admin(cfg, '/shop.json').catch((e) => ({ error: e.message })); tok = s && s.shop ? ', Admin API token works' : `, the Admin API token does not work (${(s && s.error) || 'no answer'})`; }
    return { message: `Connected to ${text(m.name, 80) || base(cfg)}: ${n >= PAGE ? `${PAGE}+` : n} products${tok}.${warn}` };
  },

  async search(cfg, { q, page: pg = 1 }) {
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    const got = await page(cfg, Math.max(1, +pg));
    const items = got.filter((p) => words.every((w) => `${p.title} ${p.product_type} ${list(p.tags).join(' ')} ${p.vendor}`.toLowerCase().includes(w)))
      .map((p) => { const v = list(p.variants)[0] || {}; const img = list(p.images)[0]; return { id: String(p.handle), title: text(p.title, 150), image: httpsUrl(img && img.src), cost_cents: v.price !== undefined ? Math.round(parseFloat(v.price) * 100) : null, currency: cur(cfg), available: available(p) }; });
    return { items, page: +pg, more: got.length >= PAGE, note: items.length ? undefined : 'Nothing found in this store.' };
  },

  // every product of the store (for "import new products by themselves"); null when the list could not be read
  async catalog(cfg) {
    const out = [];
    for (let n = 1; n <= 40; n++) {
      const got = await page(cfg, n);
      for (const p of got) if (p.handle) out.push({ id: String(p.handle), title: text(p.title, 150), category: text(p.product_type, 80), available: available(p) });
      if (got.length < PAGE) break;
    }
    return out;
  },

  async product(cfg, id) {
    const handle = String(id).replace(/[^A-Za-z0-9_\-%.]/g, '');
    if (cfg.admin_token) {
      const p = (await adminAll(cfg)).find((x) => x.handle === handle);
      if (!p) throw new SupplierError(`${NAME}: product ${id} not found`, 404);
      const variants = list(p.variants).map((v) => ({ id: String(v.id), sku: text(v.sku, 80), name: variantName(v), cost_cents: v.price !== undefined && v.price !== null ? Math.round(parseFloat(v.price) * 100) : null,
        stock: v.available ? null : 0, image: httpsUrl(v.image) }));
      return { id: String(p.handle), title: text(p.title, 150), description: String(p.body_html || ''), images: [...new Set(list(p.images).map((i) => httpsUrl(i.src)).filter(Boolean))].slice(0, 10), currency: cur(cfg), url: `${base(cfg)}/products/${encodeURIComponent(p.handle)}`, variants };
    }
    let r;
    try { r = await request(NAME, `${base(cfg)}/products/${encodeURIComponent(handle)}.js`); }
    catch (e) { if (e.status === 404) throw new SupplierError(`${NAME}: product ${id} not found`, 404); throw e; }
    if (!r || !r.id) throw new SupplierError(`${NAME}: product ${id} not found`, 404);
    // the .js feed gives prices in cents and whether a variant is in stock
    const variants = list(r.variants).map((v) => ({ id: String(v.id), sku: text(v.sku, 80), name: variantName(v), cost_cents: Number.isFinite(+v.price) ? Math.round(+v.price) : null,
      stock: v.available === false ? 0 : null, image: httpsUrl(v.featured_image && v.featured_image.src) }));
    const images = [...new Set(list(r.images).map(httpsUrl).filter(Boolean))].slice(0, 10);
    return { id: String(r.handle || handle), title: text(r.title, 150), description: String(r.description || ''), images, currency: cur(cfg), url: `${base(cfg)}/products/${encodeURIComponent(r.handle || handle)}`, variants };
  },

  async createOrder(cfg, { order, lines, auto }) {
    const c = order.customer || {};
    const [first, ...rest] = String(c.name || '').trim().split(/\s+/);
    const cart = `${base(cfg)}/cart/${lines.map((l) => `${encodeURIComponent(l.variant_id)}:${l.qty}`).join(',')}`;
    const addr = [c.name, c.company, c.street, c.address2, `${c.postal_code || ''} ${c.city || ''}`.trim(), c.country, c.email, c.phone].filter(Boolean).join(', ');
    if (!cfg.admin_token) {
      return { supplier_order_id: '', status: 'manual', data: { cart }, message: `order by hand at ${base(cfg)}: open ${cart} and send it to ${addr}` };
    }
    const r = await admin(cfg, '/draft_orders.json', { method: 'POST', json: { draft_order: {
      line_items: lines.map((l) => ({ variant_id: +l.variant_id, quantity: l.qty })),
      email: c.email || undefined, note: `Order ${order.number}`, tags: 'hemweb', use_customer_default_address: false,
      shipping_address: { first_name: first || '', last_name: rest.join(' '), company: c.company || '', address1: c.street || '', address2: c.address2 || '', city: c.city || '', zip: c.postal_code || '', province_code: c.region || undefined, country_code: c.country || 'NL', phone: c.phone || '' },
    } } });
    const dr = r && r.draft_order;
    if (!dr || !dr.id) throw new SupplierError(`${NAME}: the order was not created`);
    if (!auto) return { supplier_order_id: String(dr.id), status: 'draft', data: { cart }, message: `${NAME} draft order ${dr.name || dr.id} made: confirm it here or in the store` };
    const done = await module.exports.confirmOrder(cfg, String(dr.id));
    return { supplier_order_id: String(dr.id), status: done.status, data: { cart }, message: done.message };
  },
  async confirmOrder(cfg, id) {
    const r = await admin(cfg, `/draft_orders/${encodeURIComponent(id)}/complete.json`, { method: 'PUT', query: { payment_pending: 'true' } });
    const dr = r && r.draft_order;
    return { status: 'confirmed', message: `${NAME} order made from draft ${id}${dr && dr.order_id ? ` (order ${dr.order_id})` : ''}: the store ships it` };
  },
  async orderStatus(cfg, id) {
    const r = await admin(cfg, `/draft_orders/${encodeURIComponent(id)}.json`);
    const dr = r && r.draft_order;
    if (!dr) return { status: 'unknown', tracking: [] };
    if (!dr.order_id) return { status: text(dr.status, 40) || 'open', tracking: [] };
    const o = (await admin(cfg, `/orders/${encodeURIComponent(dr.order_id)}.json`)).order || {};
    const tracking = list(o.fulfillments).flatMap((f) => list(f.tracking_numbers).map((code, i) => ({ carrier: text(f.tracking_company, 60), code: text(code, 80), url: httpsUrl(list(f.tracking_urls)[i]) })));
    return { status: o.cancelled_at ? 'cancelled' : o.fulfillment_status === 'fulfilled' ? 'shipped' : text(o.fulfillment_status || o.financial_status, 40) || 'open', tracking };
  },
};
