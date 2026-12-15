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
const { request, mockUrl, list, text, httpsUrl, SupplierError } = require('./common');

const NAME = 'Shopify';
const API = '2024-10';
const PAGE = 250;

// the store's public feed is rate limited: a short pause between calls, and a few tries when it says "too many requests"
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastCall = 0;
async function pub(url, opts) {
  const test = process.env.NODE_ENV === 'test';
  for (let i = 0; ; i++) {
    const wait = lastCall + 700 - Date.now();
    if (wait > 0 && !test) await sleep(wait);
    lastCall = Date.now();
    try { return await request(NAME, url, opts); }
    catch (e) {
      if (i < 3 && (e.status === 429 || /too many requests/i.test(e.message))) { await sleep(test ? 5 : 4000 * (i + 1)); continue; }
      throw e;
    }
  }
}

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
  const m = await pub(b + '/meta.json');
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
    body_html: p.body_html || '', images: list(p.images).map((i) => ({ src: i.src })), options: list(p.options).map((o) => ({ name: o && o.name })),
    variants: list(p.variants).map((v) => ({ id: v.id, title: v.title, sku: v.sku, price: v.price, image: img.get(String(v.image_id)) || '', option1: v.option1, option2: v.option2, option3: v.option3,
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
  const r = await pub(base(cfg) + '/products.json', { query: { limit: PAGE, page: n } });
  return list(r && r.products);
}
const variantName = (v) => (/^default title$/i.test(String(v.title || '')) ? '' : text(v.title, 150));
// the store's own options of a variant ({ Color: 'Black', Size: 'M' }), from the product's option names and the
// variant's option1…3 (or its options list in the .js feed); {} for a product without options ("Title")
function variantOpts(p, v) {
  const names = list(p.options).map((o) => (typeof o === 'string' ? o : o && o.name)).map((n) => text(n, 40));
  const vals = Array.isArray(v.options) && v.options.length ? v.options : [v.option1, v.option2, v.option3];
  const out = {};
  names.forEach((n, i) => { const val = vals[i]; if (n && !/^title$/i.test(n) && val !== null && val !== undefined && String(val) !== '' && !/^default title$/i.test(String(val))) out[n] = text(val, 60); });
  return out;
}
const available = (p) => list(p.variants).some((v) => v.available !== false);

module.exports = {
  id: 'shopify', name: NAME, currency: 'USD', site: 'https://www.shopify.com',
  help: 'The address of a Shopify store whose products you may resell (for example https://shop.example.com). Listing and importing needs no key while the store is open. For orders that go to the store by themselves, the store owner makes a custom app (Settings → Apps and sales channels → Develop apps) with the scopes read_products, write_draft_orders and read_orders and gives you its Admin API access token; the products are then also read through it, so they stay available when the store itself is closed. Without a token you order by hand with the cart link on the order. Tick "Import new products by themselves" to keep the whole store in your shop: new products are added at the next update, and products the store stops selling are hidden.',
  fields: [
    { name: 'store_url', label: 'Store address', placeholder: 'https://shop.example.com' },
    { name: 'currency', label: 'Currency of the store prices (USD, EUR, …)', placeholder: 'USD' },
    { name: 'admin_token', label: 'Admin API access token (optional: orders, and products when the store is closed)', secret: true },
    { name: 'pay_email', label: 'Your email at the store: its invoices come here and you pay them with your own card (optional)', placeholder: 'you@example.com' },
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
        stock: v.available ? null : 0, image: httpsUrl(v.image), options: variantOpts(p, v) }));
      return { id: String(p.handle), title: text(p.title, 150), type: text(p.product_type, 80), description: String(p.body_html || ''), images: [...new Set(list(p.images).map((i) => httpsUrl(i.src)).filter(Boolean))].slice(0, 10), currency: cur(cfg), url: `${base(cfg)}/products/${encodeURIComponent(p.handle)}`, variants };
    }
    let r;
    try { r = await pub(`${base(cfg)}/products/${encodeURIComponent(handle)}.js`); }
    catch (e) { if (e.status === 404) throw new SupplierError(`${NAME}: product ${id} not found`, 404); throw e; }
    if (!r || !r.id) throw new SupplierError(`${NAME}: product ${id} not found`, 404);
    // the .js feed gives prices in cents and whether a variant is in stock
    const variants = list(r.variants).map((v) => ({ id: String(v.id), sku: text(v.sku, 80), name: variantName(v), cost_cents: Number.isFinite(+v.price) ? Math.round(+v.price) : null,
      stock: v.available === false ? 0 : null, image: httpsUrl(v.featured_image && v.featured_image.src), options: variantOpts(r, v) }));
    const images = [...new Set(list(r.images).map(httpsUrl).filter(Boolean))].slice(0, 10);
    return { id: String(r.handle || handle), title: text(r.title, 150), type: text(r.type || r.product_type, 80), description: String(r.description || ''), images, currency: cur(cfg), url: `${base(cfg)}/products/${encodeURIComponent(r.handle || handle)}`, variants };
  },

  // which countries the store ships to at all (meta.json's ships_to_countries); null when it ships anywhere ("*")
  async shipList(cfg) {
    const m = await meta(cfg);
    const to = m && Array.isArray(m.ships_to_countries) ? m.ships_to_countries.map((c) => String(c).toUpperCase()) : null;
    return to && to.length && !to.includes('*') ? to : null;
  },
  // can a product (one of its variants) be shipped to each of these countries? The store's own shipping rates through
  // its cart, one country at a time, slowly (10 Dec 2026): [{ country, ok: true | false | null (the store did not answer) }]
  async shipProbe(cfg, { variant_id, countries = [] }) {
    const b = base(cfg), test = process.env.NODE_ENV === 'test';
    const ua = { 'User-Agent': 'HemwebCMS dropshipping', Accept: 'application/json' };
    const none = (list) => list.map((cc) => ({ country: cc, ok: null }));
    let res;
    try { res = await fetch(mockUrl(b + '/cart/add.js'), { method: 'POST', headers: { ...ua, 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ id: +variant_id, quantity: 1 }] }), redirect: 'manual', signal: AbortSignal.timeout(10000) }); }
    catch { return none(countries); }
    if (!res.ok) return none(countries);
    const cookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || '']).map((x) => String(x).split(';')[0]).filter(Boolean).join('; ');
    let AF = null;
    try { AF = require('../../shop/address-formats'); } catch { /* no examples */ }
    const out = [];
    for (let i = 0; i < countries.length; i++) {
      const cc = countries[i];
      if (i) await sleep(test ? 0 : 1200);
      let name = cc;
      try { name = new Intl.DisplayNames(['en'], { type: 'region' }).of(cc) || cc; } catch { /* the code */ }
      // an example postal code and the first state or province, so a store that needs them still gives its rates
      let f = null;
      try { f = AF && AF.format(cc); } catch { f = null; }
      const q = new URLSearchParams({ 'shipping_address[country]': name });
      if (f && f.example) q.set('shipping_address[zip]', f.example);
      if (f && Array.isArray(f.regions) && f.regions[0]) q.set('shipping_address[province]', f.regions[0][1] || f.regions[0][0]);
      let r, j;
      try {
        r = await fetch(mockUrl(`${b}/cart/shipping_rates.json?${q}`), { headers: { ...ua, Cookie: cookie }, signal: AbortSignal.timeout(10000) });
        j = await r.json().catch(() => null);
      } catch { out.push({ country: cc, ok: null }); continue; }
      if (r.status === 429) { out.push(...none(countries.slice(i))); break; }   // too many questions: the rest later
      // refused for the country itself, or only for the address (the country is fine)
      if (r.status === 422 && j && typeof j === 'object') { const [field] = Object.entries(j)[0] || []; out.push({ country: cc, ok: field !== 'country' }); continue; }
      if (!r.ok || !j) { out.push({ country: cc, ok: null }); continue; }
      out.push({ country: cc, ok: list(j.shipping_rates).length > 0 });
    }
    return out;
  },

  // before payment: does the store ship to this address? Its countries (meta.json ships_to_countries), then its own
  // shipping rates for the address through the store's cart (a cart with these variants, rates for the address). A store
  // that cannot be asked (closed, unreachable) only has the country check.
  async checkShipping(cfg, { address = {}, lines = [] }) {
    const m = await meta(cfg).catch(() => null);
    const to = m && Array.isArray(m.ships_to_countries) ? m.ships_to_countries.map((c) => String(c).toUpperCase()) : null;
    const cc = String(address.country || '').toUpperCase();
    if (to && to.length && !to.includes('*') && !to.includes(cc)) return { ok: false, reason: 'country' };
    if (!lines.length) return { ok: true };
    const b = base(cfg);
    const ua = { 'User-Agent': 'HemwebCMS dropshipping', Accept: 'application/json' };
    let res;
    try {
      res = await fetch(mockUrl(b + '/cart/add.js'), { method: 'POST', headers: { ...ua, 'Content-Type': 'application/json' }, body: JSON.stringify({ items: lines.map((l) => ({ id: +l.variant_id, quantity: l.qty })) }), redirect: 'manual', signal: AbortSignal.timeout(10000) });
    } catch { return { ok: true, unchecked: true }; }
    if (!res.ok) return { ok: true, unchecked: true };
    const cookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || '']).map((x) => String(x).split(';')[0]).filter(Boolean).join('; ');
    let country = cc;
    try { country = new Intl.DisplayNames(['en'], { type: 'region' }).of(cc) || cc; } catch { /* the code */ }
    const q = new URLSearchParams({ 'shipping_address[country]': country, 'shipping_address[zip]': String(address.postal_code || ''), 'shipping_address[province]': String(address.region || '') });
    let r, j;
    try {
      r = await fetch(mockUrl(`${b}/cart/shipping_rates.json?${q}`), { headers: { ...ua, Cookie: cookie }, signal: AbortSignal.timeout(10000) });
      j = await r.json().catch(() => null);
    } catch { return { ok: true, unchecked: true }; }
    if (r.status === 422 && j && typeof j === 'object') {
      const [field, msgs] = Object.entries(j)[0] || [];
      if (field === 'country') return { ok: false, reason: 'country' };
      return { ok: false, field: field === 'zip' ? 'postal_code' : field === 'province' ? 'region' : 'postal_code', message: text(`${field === 'zip' ? 'postal code' : field || ''} ${list(msgs).join(', ')}`, 160) };
    }
    if (!r.ok || !j) return { ok: true, unchecked: true };
    const rates = list(j.shipping_rates).map((x) => ({ name: text(x.name, 80), cents: Math.round(parseFloat(x.price) * 100), currency: x.currency || cur(cfg) })).filter((x) => Number.isFinite(x.cents));
    if (!rates.length) return { ok: false, reason: 'country' };
    return { ok: true, rates };
  },

  // only with the store owner's Admin API token can the CMS place an order itself; without one you order by hand with
  // the cart link ("Order at <store>" under Dropshipping → Supplier orders)
  canPlace: (cfg) => Boolean(cfg.admin_token),
  // the store's cart with these products and its checkout filled in with the customer's shipping address: you only
  // confirm and pay (with your own card, saved in Shop Pay or your browser; the CMS never sees or keeps card details).
  // The checkout's email is yours (pay_email) or empty, never the customer's: the store mails you, not your customer.
  cartLink(cfg, { order, lines }) {
    const c = (order && order.customer) || {};
    const [first, ...rest] = String(c.name || '').trim().split(/\s+/);
    const fields = { 'checkout[email]': cfg.pay_email || '', 'checkout[shipping_address][first_name]': first || '', 'checkout[shipping_address][last_name]': rest.join(' '),
      'checkout[shipping_address][company]': c.company || '', 'checkout[shipping_address][address1]': c.street || '', 'checkout[shipping_address][address2]': c.address2 || '', 'checkout[shipping_address][city]': c.city || '',
      'checkout[shipping_address][zip]': c.postal_code || '', 'checkout[shipping_address][country]': c.country || '', 'checkout[shipping_address][province]': c.region || '', 'checkout[shipping_address][phone]': c.phone || '' };
    const pre = new URLSearchParams(Object.entries(fields).filter(([, v]) => v !== ''));
    const cart = `${base(cfg)}/cart/${lines.map((l) => `${encodeURIComponent(l.variant_id)}:${+l.qty || 1}`).join(',')}${String(pre) ? `?${pre}` : ''}`;
    const addr = [c.name, c.company, c.street, c.address2, `${c.postal_code || ''} ${c.city || ''}`.trim(), c.region, c.country, c.phone].filter(Boolean).join(', ');
    return { cart, host: base(cfg).replace(/^https:\/\//, ''), addr };
  },

  async createOrder(cfg, { order, lines, auto }) {
    const c = order.customer || {};
    const [first, ...rest] = String(c.name || '').trim().split(/\s+/);
    const { cart, host } = module.exports.cartLink(cfg, { order, lines });
    const addr = [c.name, c.company, c.street, c.address2, `${c.postal_code || ''} ${c.city || ''}`.trim(), c.country, c.email, c.phone].filter(Boolean).join(', ');
    if (!cfg.admin_token) {
      return { supplier_order_id: '', status: 'manual', data: { cart }, message: `order it at ${host} ("Order at ${host}" under Dropshipping → Supplier orders) for ${addr}: ${cart}` };
    }
    const r = await admin(cfg, '/draft_orders.json', { method: 'POST', json: { draft_order: {
      line_items: lines.map((l) => ({ variant_id: +l.variant_id, quantity: l.qty })),
      email: cfg.pay_email || c.email || undefined, note: `Order ${order.number}`, tags: 'hemweb', use_customer_default_address: false,
      shipping_address: { first_name: first || '', last_name: rest.join(' '), company: c.company || '', address1: c.street || '', address2: c.address2 || '', city: c.city || '', zip: c.postal_code || '', province_code: c.region || undefined, country_code: c.country || 'NL', phone: c.phone || '' },
    } } });
    const dr = r && r.draft_order;
    if (!dr || !dr.id) throw new SupplierError(`${NAME}: the order was not created`);
    // you pay the store yourself: its invoice (a checkout link) goes to your email, and you pay it with your own card
    if (cfg.pay_email) {
      await admin(cfg, `/draft_orders/${dr.id}/send_invoice.json`, { method: 'POST', json: { draft_order_invoice: { to: cfg.pay_email, subject: `Order ${order.number}`, custom_message: `Order ${order.number}: ship to ${addr}` } } });
      return { supplier_order_id: String(dr.id), status: 'draft', data: { cart, invoice: dr.invoice_url || '' }, message: `${NAME} draft order ${dr.name || dr.id} made; its invoice went to ${cfg.pay_email}: pay it with your card${dr.invoice_url ? ` (${dr.invoice_url})` : ''}` };
    }
    if (!auto) return { supplier_order_id: String(dr.id), status: 'draft', data: { cart }, message: `${NAME} draft order ${dr.name || dr.id} made: confirm it here or in the store` };
    const done = await module.exports.confirmOrder(cfg, String(dr.id));
    return { supplier_order_id: String(dr.id), status: done.status, data: { cart }, message: done.message };
  },
  // a draft you pay with the store's invoice, still unpaid: the invoice again (dropship refreshOrder, every 6 hours)
  async remind(cfg, id) { return cfg.pay_email ? module.exports.confirmOrder(cfg, id) : null; },
  async confirmOrder(cfg, id) {
    // paid by you through the store's invoice: confirming sends the invoice again
    if (cfg.pay_email) {
      await admin(cfg, `/draft_orders/${encodeURIComponent(id)}/send_invoice.json`, { method: 'POST', json: { draft_order_invoice: { to: cfg.pay_email } } });
      return { status: 'draft', message: `${NAME} invoice of draft order ${id} sent again to ${cfg.pay_email}: pay it with your card` };
    }
    const r = await admin(cfg, `/draft_orders/${encodeURIComponent(id)}/complete.json`, { method: 'PUT', query: { payment_pending: 'true' } });
    const dr = r && r.draft_order;
    return { status: 'confirmed', message: `${NAME} order made from draft ${id}${dr && dr.order_id ? ` (order ${dr.order_id})` : ''}: the store ships it` };
  },
  async orderStatus(cfg, id) {
    const r = await admin(cfg, `/draft_orders/${encodeURIComponent(id)}.json`);
    const dr = r && r.draft_order;
    if (!dr) return { status: 'unknown', tracking: [] };
    if (!dr.order_id) return { status: text(dr.status, 40) || 'open', open: ['open', 'invoice_sent'].includes(dr.status), tracking: [] };
    const o = (await admin(cfg, `/orders/${encodeURIComponent(dr.order_id)}.json`)).order || {};
    const tracking = list(o.fulfillments).flatMap((f) => list(f.tracking_numbers).map((code, i) => ({ carrier: text(f.tracking_company, 60), code: text(code, 80), url: httpsUrl(list(f.tracking_urls)[i]) })));
    return { status: o.cancelled_at ? 'cancelled' : o.fulfillment_status === 'fulfilled' ? 'shipped' : text(o.fulfillment_status || o.financial_status, 40) || 'open', confirmed: !o.cancelled_at, tracking };
  },
};
