'use strict';
/*
 * Dropshipping: products from suppliers in the webshop, orders sent on to them.
 *
 *   Suppliers   CJdropshipping, BigBuy, Printful, Printify, AliExpress and any Shopify store (providers/*.js). Keys are stored encrypted.
 *   Import      search a supplier, import a product (each variant becomes a shop product), photos into the media
 *               library, the price from the cost: markup, minimum profit, VAT and rounding (or a price you set).
 *               Supplier prices in another currency are converted with the ECB rates.
 *   Sync        every few hours: stock and cost of imported products; prices follow the cost unless set by hand.
 *   Orders      when an order is paid, its dropshipped lines go to their supplier, per supplier as you choose:
 *               manual (only listed here), draft (created unpaid/on hold at the supplier, you confirm) or automatic
 *               (placed and paid from your supplier balance). Tracking codes come back onto the order.
 *
 * Admin API (dropship.manage) under /admin/api/dropship: providers, settings, test, categories, search, product,
 * import, products, sync, orders and their send/confirm/refresh. The AI builder uses the same (tools dropship_*).
 */
const crypto = require('crypto');
const express = require('express');
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const config = require('../../core/config');
const security = require('../../core/security');
const internal = require('../../core/internal');
const { esc } = security;
const common = require('./providers/common');

const PERM = 'dropship.manage';
// written out one by one: the release build (dist) bundles only requires it can read, not require('./providers/' + id)
const PROVIDERS = [require('./providers/cj'), require('./providers/bigbuy'), require('./providers/printful'), require('./providers/printify'), require('./providers/aliexpress'), require('./providers/shopify'), require('./providers/contrado'), require('./providers/trepstar')];
// designs on supplier products, products added by their supplier id, new Printify products (custom.js)
const custom = require('./custom');
// the shop's category tree (15 Dec 2026): where an imported product goes
const shopCategories = () => { try { return require('../shop/categories'); } catch { return { forImport: ({ category }) => String(category || '') }; } };
const byId = (id) => PROVIDERS.find((p) => p.id === id);
const d = () => db.get();
const err = (status, message) => Object.assign(new Error(message), { status });
const MODES = { manual: 'Manual: only list the order here', draft: 'Draft: create it unpaid / on hold at the supplier, you confirm', auto: 'Automatic: place and pay it at once' };

// ------------------------------------------------------------------ settings (secrets encrypted)
const DEFAULTS = { after_payout: false, country: 'NL', currency: 'EUR', lang: 'en', markup_pct: 80, min_profit_cents: 300, vat_rate: 21, round_cents: 95, sync_hours: 6, images_per_product: 4, max_variants: 20, fx: {}, providers: {} };
const settings = () => { const s = { ...DEFAULTS, ...(db.getSetting('dropship', {}) || {}) }; s.providers = { ...(s.providers || {}) }; return s; };
const dec = (v) => { try { return v ? security.decrypt(v) : ''; } catch { return ''; } };
function cfgFor(id, s = settings()) {
  const p = byId(id), raw = s.providers[id] || {};
  if (!p) return null;
  const c = { enabled: !!raw.enabled, order_mode: MODES[raw.order_mode] ? raw.order_mode : p.defaultMode || 'draft' };
  for (const f of p.fields) c[f.name] = f.secret ? dec(raw[f.name]) : f.type === 'checkbox' ? !!raw[f.name] : raw[f.name] || '';
  return c;
}
function publicSettings(s = settings()) {
  return { ...s, providers: Object.fromEntries(PROVIDERS.map((p) => {
    const raw = s.providers[p.id] || {}, c = cfgFor(p.id, s);
    return [p.id, { enabled: c.enabled, order_mode: c.order_mode, ready: p.ready(c), ...Object.fromEntries(p.fields.map((f) => [f.name, f.secret ? (raw[f.name] ? security.mask ? security.mask(c[f.name]) : '••••' : '') : c[f.name]])) }];
  })) };
}
function saveSettings(b) {
  const s = settings();
  const num = (v, min, max, def) => { const n = Number(v); return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def; };
  if (b.country !== undefined) s.country = String(b.country).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) || 'NL';
  if (b.currency !== undefined) s.currency = String(b.currency).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'EUR';
  if (b.lang !== undefined) s.lang = String(b.lang).toLowerCase().replace(/[^a-z]/g, '').slice(0, 2) || 'en';
  if (b.after_payout !== undefined) s.after_payout = b.after_payout === true || b.after_payout === 1 || b.after_payout === '1' || b.after_payout === 'on';
  for (const [k, min, max] of [['markup_pct', 0, 1000], ['min_profit_cents', 0, 100000], ['vat_rate', 0, 30], ['round_cents', 0, 99], ['sync_hours', 0, 168], ['images_per_product', 0, 10], ['max_variants', 1, 100]]) if (b[k] !== undefined) s[k] = num(b[k], min, max, DEFAULTS[k]);
  if (b.fx && typeof b.fx === 'object') s.fx = Object.fromEntries(Object.entries(b.fx).filter(([k, v]) => /^[A-Z]{3}$/.test(k) && +v > 0).map(([k, v]) => [k, +v]));
  for (const p of PROVIDERS) {
    const inp = b.providers && b.providers[p.id];
    if (!inp) continue;
    const cur = { ...(s.providers[p.id] || {}) };
    if (inp.enabled !== undefined) cur.enabled = !!inp.enabled && inp.enabled !== '0';
    if (inp.order_mode !== undefined && MODES[inp.order_mode]) cur.order_mode = inp.order_mode;
    for (const f of p.fields) {
      if (inp[f.name] === undefined) continue;
      const v = typeof inp[f.name] === 'string' ? inp[f.name].trim() : inp[f.name];
      if (f.secret) { if (v === '' || /^•+/.test(v) || /\*{3,}/.test(v)) continue; cur[f.name] = v === '-' ? '' : security.encrypt(String(v).slice(0, 2000)); }   // empty = keep; "-" = remove
      else if (f.type === 'checkbox') cur[f.name] = !!v && v !== '0';
      else cur[f.name] = String(v).slice(0, 200);
    }
    s.providers[p.id] = cur;
  }
  db.setSetting('dropship', s);
  return s;
}

// tokens the suppliers hand out (CJ access token, AliExpress OAuth), encrypted as one blob
const store = {
  all() { try { return JSON.parse(dec(db.getSetting('dropship_tokens', '')) || '{}'); } catch { return {}; } },
  get(k) { return this.all()[k]; },
  set(k, v) { const a = this.all(); a[k] = v; db.setSetting('dropship_tokens', security.encrypt(JSON.stringify(a))); },
};
const ctxFor = (s = settings()) => ({ store, country: s.country, currency: s.currency, lang: s.lang });

function ready(id) {
  const p = byId(id);
  if (!p) throw err(404, 'Unknown supplier: use ' + PROVIDERS.map((x) => x.id).join(', '));
  const c = cfgFor(id);
  if (!p.ready(c)) throw err(400, `${p.name}: fill in its API details under Dropshipping → Settings first`);
  return { p, c };
}

// ------------------------------------------------------------------ prices
// cost (in the shop currency, excl. VAT) → the shop price incl. VAT: markup, at least the minimum profit, VAT, rounded up to .95
function priceFor(costCents, s = settings(), markupPct = s.markup_pct) {
  if (!Number.isFinite(costCents) || costCents <= 0) return null;
  let p = Math.max(costCents * (1 + markupPct / 100), costCents + s.min_profit_cents);
  p = p * (1 + s.vat_rate / 100);
  if (s.round_cents > 0) { const whole = Math.ceil((p - s.round_cents) / 100); p = whole * 100 + s.round_cents; }
  return Math.round(p);
}
const toShop = (cents, from, s = settings()) => common.convert(cents, from, s.currency, s.fx);

// ------------------------------------------------------------------ import
const linkOf = (provider, product, variant) => d().prepare('SELECT * FROM dropship_links WHERE provider = ? AND supplier_product_id = ? AND supplier_variant_id = ?').get(provider, String(product), String(variant));
const shopCall = async (method, path, body) => {
  const r = await internal.call(method, path, body);
  if (r.status >= 400) throw err(r.status, (r.json && r.json.error) || `The shop answered ${r.status}`);
  return r.json;
};

// a supplier photo in the media library: the one imported from the same address before (media.source_url), else
// imported now; null when it cannot be fetched
async function supplierPhoto(url, { name = '', credit = '', userId = null } = {}) {
  try { return await require('../media/remote').importOnce(url, { name, alt: name, credit, license: 'Supplier product photo', source: url, userId }); }
  catch { return null; }
}
// the photo of a variant (a colour's own mockup), by its address (10 Dec 2026: a colour whose mockup was in the gallery
// as well got the gallery's first photo, the black one, so every colour showed black): the gallery's photo from that
// address when the gallery has it, else that photo on its own (from the library when imported before, else imported now:
// at most `max` downloads per product), else null (the caller uses the gallery's first). seen: address → media row (or
// null: it could not be fetched) of what is known already.
function variantPhotos(seen = new Map(), meta = () => ({}), max = 30) {
  const known = new Map(seen);
  let fetched = 0;
  return async (v) => {
    const src = v && v.image;
    if (!src) return null;
    if (known.has(src)) return known.get(src);
    let m = require('../media/remote').bySource(src);
    if (!m && fetched < max) { fetched++; m = await supplierPhoto(src, meta(v)); }
    known.set(src, m || null);
    return m || null;
  };
}

async function importProduct(b, userId = null) {
  const { p, c } = ready(String(b.provider || ''));
  const s = settings(), ctx = ctxFor(s);
  const prod = await p.product(c, String(b.id || ''), ctx);
  let vars = prod.variants.filter((v) => v.cost_cents !== null || b.price_cents);
  if (Array.isArray(b.variants) && b.variants.length) { const want = b.variants.map(String); vars = vars.filter((v) => want.includes(v.id) || want.includes(v.sku)); }
  else if (b.variants === 'first' || b.variants === 'cheapest') vars = vars.sort((x, y) => (x.cost_cents ?? 1e12) - (y.cost_cents ?? 1e12)).slice(0, 1);
  const max = Math.max(1, Math.min(+b.max_variants || s.max_variants, 100));
  const skipped = vars.length > max ? vars.length - max : 0;
  vars = vars.slice(0, max);
  if (!vars.length) throw err(400, `${p.name}: this product has no variant with a price to import`);
  // photos: the product's (shared by its variants) and a variant's own when it has one; each remembers the address it
  // came from, so a variant's own photo that is in the gallery too (Printful: every colour's mockup) is that photo
  const nImg = b.images === false ? 0 : Math.max(0, Math.min(+(b.images_per_product ?? s.images_per_product), 10));
  const gallery = [], seen = new Map();
  for (const u of prod.images.slice(0, nImg)) {
    const m = await supplierPhoto(u, { name: prod.title, credit: p.name, userId });
    seen.set(u, m);
    if (m) gallery.push({ src: u, media: m });   // a missing photo: skipped (the others keep their address)
  }
  const photoOf = variantPhotos(seen, (v) => ({ name: `${prod.title} ${v.name || ''}`.trim(), credit: p.name, userId }));
  const markup = b.markup_pct !== undefined && b.markup_pct !== '' ? Math.max(0, Math.min(+b.markup_pct, 1000)) : s.markup_pct;
  // the variants of one supplier product are one product in the shop (10 Dec 2026): one group, and what makes each
  // different as options (Colour, Size), from the supplier's own option names or from the names ("Black / M")
  const group = `ds:${p.id}:${prod.id}`.slice(0, 120);
  // the category (15 Dec 2026): one chosen for this import stays as it is (the owner's); else a category of the shop's
  // tree from the supplier's type and name (Clothing › Hoodies, made when missing), or the supplier's own when nothing fits
  const chosen = String(b.category || '').trim().slice(0, 80);
  const category = chosen || shopCategories().forImport({ type: prod.type, title: prod.title, category: b.supplier_category || prod.category || '' });
  // a phone case's phones are its Model, not its Size (15 Dec 2026: "iPhone 11", "Samsung Galaxy S20")
  const opts = variantOptions(prod.variants, { category: [category, prod.category, b.supplier_category].filter(Boolean).join(' · '), type: prod.type, title: prod.title });
  const out = [];
  for (const v of vars) {
    const own = nImg && v.image ? await photoOf(v) : null;
    const cost = v.cost_cents === null ? null : await toShop(v.cost_cents, prod.currency || p.currency, s);
    const manual = b.price_cents !== undefined && b.price_cents !== '' && b.price_cents !== null;
    const price = manual ? Math.round(+b.price_cents) : priceFor(cost, s, markup);
    if (!price) continue;
    const name = vars.length > 1 && v.name ? `${prod.title} – ${v.name}` : prod.title;
    const img = (own || (gallery[0] && gallery[0].media) || {}).url || '';
    const body = { name: name.slice(0, 150), summary: b.summary !== undefined ? String(b.summary).slice(0, 300) : '', description: b.description !== undefined ? String(b.description) : prod.description, price_cents: price, vat_rate: [0, 9, 21].includes(+s.vat_rate) ? +s.vat_rate : 21,
      stock: v.stock === null || v.stock === undefined ? null : Math.max(0, v.stock), image: img, category: String(category || '').slice(0, 80), ...(chosen ? {} : { category_source: 'auto' }), active: b.active === undefined ? true : !!b.active, weight_grams: prod.weight_grams || null,
      group_key: group, options: opts.get(v.id) || {}, images: gallery.map((g) => g.media.url).filter(Boolean), ...(v.color_code ? { colour_hex: v.color_code } : {}) };
    const existing = linkOf(p.id, prod.id, v.id);
    let product;
    if (existing && d().prepare('SELECT 1 FROM products WHERE id = ?').get(existing.product_id)) product = (await shopCall('PUT', `/shop/products/${existing.product_id}`, body)).product;
    else product = (await shopCall('POST', '/shop/products', body)).product;
    d().prepare(`INSERT INTO dropship_links (product_id, provider, supplier_product_id, supplier_variant_id, sku, title, cost_cents, currency, stock, auto_price, markup_pct, images, synced_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))
      ON CONFLICT(product_id) DO UPDATE SET provider=excluded.provider, supplier_product_id=excluded.supplier_product_id, supplier_variant_id=excluded.supplier_variant_id, sku=excluded.sku, title=excluded.title,
        cost_cents=excluded.cost_cents, currency=excluded.currency, stock=excluded.stock, auto_price=excluded.auto_price, markup_pct=excluded.markup_pct, images=excluded.images, synced_at=excluded.synced_at`)
      .run(product.id, p.id, prod.id, v.id, v.sku || '', prod.title.slice(0, 150), cost, s.currency, body.stock, manual ? 0 : 1, markup, JSON.stringify(gallery.map((g) => g.media.url)));
    out.push({ product_id: product.id, name: product.name, url: product.url, price_cents: price, cost_cents: cost, stock: body.stock, variant: v.name || null });
  }
  // the variants of this product not imported again this time (only some chosen) follow: their Size is the Model too
  if ([...opts.values()].some((o) => o && o.Model)) renameInGroup(group, 'Size', 'Model');
  return { ok: true, supplier: p.name, title: prod.title, imported: out, images: gallery.length, skipped_variants: skipped, note: skipped ? `Only the first ${max} variants were imported (max_variants).` : undefined };
}

// the options of a supplier product's variants → Map(variant id → { Colour: 'Black', Size: 'M' }): the supplier's own
// (variant.options, when every variant has them), else split from the variant names (shop/variants.js). (15 Dec 2026)
// Sizes that are phones ("iPhone 11"), or the sizes of a phone case (hint: { category, type, title }), are the Model.
function variantOptions(variants, hint = {}) {
  const V = require('../shop/variants');
  const list = Array.isArray(variants) ? variants : [];
  const own = list.map((v) => V.parseOptions(v && v.options));
  let opts;
  if (list.length && own.every((o) => Object.keys(o).length)) opts = own;
  else {
    const split = V.splitNames(list.map((v) => v.name || '')) || [];
    opts = list.map((v, i) => (list.length > 1 || (v.name && split[i] && (split[i].Size || split[i].Colour || split[i].Model)) ? split[i] || {} : {}));
  }
  opts = V.modelOptions(opts, hint);
  return new Map(list.map((v, i) => [v.id, opts[i]]));
}
// an option renamed in every variant of a shop product (group) that has it and not the new name already
function renameInGroup(group, from, to) {
  const V = require('../shop/variants');
  let n = 0;
  for (const r of d().prepare('SELECT id, options FROM products WHERE group_key = ?').all(group)) {
    const o = V.readOptions(r);
    if (!(from in o) || to in o) continue;
    d().prepare("UPDATE products SET options = ?, updated_at = datetime('now') WHERE id = ?").run(JSON.stringify(V.renameKey(o, from, to)), r.id);
    n++;
  }
  return n;
}

// ------------------------------------------------------------------ sync (stock, cost, price)
let syncing = false;
async function sync({ productId = null, limit = 300 } = {}) {
  if (syncing && !productId) return { ok: false, busy: true };
  syncing = !productId;
  const s = settings(), ctx = ctxFor(s);
  const links = productId ? d().prepare('SELECT * FROM dropship_links WHERE product_id = ?').all(+productId) : d().prepare('SELECT * FROM dropship_links ORDER BY synced_at LIMIT ?').all(limit);
  const groups = new Map();
  for (const l of links) { const k = l.provider + '\u0000' + l.supplier_product_id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); }
  let updated = 0, failed = 0, added = 0, hidden = 0, shown = 0; const errors = [];
  try {
    for (const ls of groups.values()) {
      const p = byId(ls[0].provider), c = cfgFor(ls[0].provider, s);
      if (!p || !c.enabled || !p.ready(c)) continue;
      try {
        const prod = await p.product(c, ls[0].supplier_product_id, ctx);
        for (const l of ls) {
          const v = prod.variants.find((x) => x.id === l.supplier_variant_id || (l.sku && x.sku === l.sku));
          const stock = v ? (v.stock === null || v.stock === undefined ? null : Math.max(0, v.stock)) : 0;
          const cost = v && v.cost_cents !== null ? await toShop(v.cost_cents, prod.currency || p.currency, s) : l.cost_cents;
          const price = l.auto_price && cost ? priceFor(cost, s, l.markup_pct ?? s.markup_pct) : null;
          d().prepare(`UPDATE products SET stock = ?, ${price ? 'price_cents = ?, ' : ''}updated_at = datetime('now') WHERE id = ?`).run(...[stock, ...(price ? [price] : []), l.product_id]);
          d().prepare("UPDATE dropship_links SET stock = ?, cost_cents = ?, synced_at = datetime('now'), error = CASE WHEN error = ? THEN error ELSE '' END WHERE id = ?").run(stock, cost, GONE, l.id);
          updated++;
        }
      } catch (e) {
        failed += ls.length; errors.push(`${p.name} ${ls[0].supplier_product_id}: ${e.message}`);
        if (e.status === 404) for (const l of ls) d().prepare("UPDATE products SET stock = 0, updated_at = datetime('now') WHERE id = ?").run(l.product_id);   // gone at the supplier: not for sale
        d().prepare("UPDATE dropship_links SET synced_at = datetime('now'), error = CASE WHEN error = ? THEN error ELSE ? END WHERE provider = ? AND supplier_product_id = ?").run(GONE, String(e.message).slice(0, 300), ls[0].provider, ls[0].supplier_product_id);
      }
    }
    if (!productId) {
      const r = await autoImport(s).catch((e) => ({ added: 0, hidden: 0, shown: 0, errors: [e.message] }));
      added = r.added; hidden = r.hidden; shown = r.shown; errors.push(...r.errors);
      await refreshOrders().catch(() => {});
    }
  } finally { if (!productId) syncing = false; }
  return { ok: true, updated, failed, added, hidden, shown, errors: errors.slice(0, 10) };
}

// suppliers with "import new products by themselves" (a catalog() list): new products are imported, products the
// supplier stopped selling are hidden in the shop, and shown again when they come back
const GONE = 'No longer sold by the supplier';
async function autoImport(s = settings(), { max = 50 } = {}) {
  let added = 0, hidden = 0, shown = 0; const errors = [];
  for (const p of PROVIDERS) {
    const c = cfgFor(p.id, s);
    if (!p.catalog || !c.enabled || !c.auto_import || !p.ready(c)) continue;
    let cat;
    try { cat = await p.catalog(c, ctxFor(s)); } catch (e) { errors.push(`${p.name}: ${e.message}`); continue; }
    if (!Array.isArray(cat) || !cat.length) continue;   // an empty list is more likely a hiccup than an empty store
    const ids = new Set(cat.map((x) => String(x.id)));
    const links = d().prepare('SELECT l.*, pr.active FROM dropship_links l JOIN products pr ON pr.id = l.product_id WHERE l.provider = ?').all(p.id);
    const have = new Set(links.map((l) => l.supplier_product_id));
    for (const l of links) {
      if (!ids.has(l.supplier_product_id) && l.active) { d().prepare("UPDATE products SET active = 0, stock = 0, updated_at = datetime('now') WHERE id = ?").run(l.product_id); d().prepare('UPDATE dropship_links SET stock = 0, error = ? WHERE id = ?').run(GONE, l.id); hidden++; }
      else if (ids.has(l.supplier_product_id) && !l.active && l.error === GONE) { d().prepare("UPDATE products SET active = 1, updated_at = datetime('now') WHERE id = ?").run(l.product_id); d().prepare("UPDATE dropship_links SET error = '' WHERE id = ?").run(l.id); shown++; }
    }
    for (const item of cat) {
      if (have.has(String(item.id)) || added >= max) continue;
      try { const r = await importProduct({ provider: p.id, id: item.id, supplier_category: item.category || '' }); if (r.imported.length) added++; }
      catch (e) { errors.push(`${p.name} ${item.id}: ${e.message}`); }
    }
  }
  return { added, hidden, shown, errors };
}

// ------------------------------------------------------------------ the photos of imported variants, put right once
// Products imported before 10 Dec 2026 could show the gallery's first photo for every colour (see variantPhotos). Once
// per site, shortly after the start: for every imported supplier product whose supplier is on, the supplier's product is
// fetched and each variant's photo set to its own. Only products.image changes, and only of a variant whose photo is one
// of its gallery's (what an import set): a photo chosen by hand stays, prices, names and stock are not touched. A supplier
// that cannot be reached is asked again later (the sync tick, at most once an hour); then it is done (PHOTO_FIX).
const PHOTO_FIX = 'dropship_variant_photos';
let fixing = false, fixTried = 0;
async function fixPhotos({ force = false } = {}) {
  if (fixing) return { ok: false, busy: true };
  if (!force && db.getSetting(PHOTO_FIX, null)) return { ok: true, done: true };
  fixing = true; fixTried = Date.now();
  const s = settings(), ctx = ctxFor(s), errors = [];
  let products = 0, fixed = 0;
  try {
    const rows = d().prepare('SELECT l.id, l.product_id, l.provider, l.supplier_product_id, l.supplier_variant_id, l.sku, l.title, l.images, p.image cur, p.images pimages FROM dropship_links l JOIN products p ON p.id = l.product_id ORDER BY l.id').all();
    const groups = new Map();
    for (const r of rows) { const k = r.provider + '\u0000' + r.supplier_product_id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const list = (j) => { try { const a = JSON.parse(j || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []; } catch { return []; } };
    for (const ls of groups.values()) {
      const p = byId(ls[0].provider), c = p && cfgFor(p.id, s);
      if (!p || !c.enabled || !p.ready(c)) continue;
      const gallery = new Set(ls.flatMap((l) => [...list(l.images), ...list(l.pimages)]));
      const todo = ls.filter((l) => l.cur && gallery.has(l.cur));
      if (!todo.length) continue;
      let prod;
      try { prod = await p.product(c, ls[0].supplier_product_id, ctx); }
      catch (e) { if (e.status !== 404) errors.push(`${p.name} ${ls[0].supplier_product_id}: ${e.message}`); continue; }   // gone at the supplier: nothing to put right
      const photoOf = variantPhotos(new Map(), (v) => ({ name: `${prod.title || ls[0].title} ${v.name || ''}`.trim(), credit: p.name }));
      let n = 0;
      for (const l of todo) {
        const v = (prod.variants || []).find((x) => x.id === l.supplier_variant_id || (l.sku && x.sku === l.sku));
        const m = v && v.image ? await photoOf(v) : null;
        if (!m || !m.url || m.url === l.cur) continue;
        d().prepare("UPDATE products SET image = ?, updated_at = datetime('now') WHERE id = ?").run(m.url, l.product_id);
        n++;
      }
      if (n) { products++; fixed += n; }
    }
    if (!errors.length) db.setSetting(PHOTO_FIX, { at: new Date().toISOString(), fixed });
    if (fixed || errors.length) console.log(`[dropship] variant photos: ${fixed} variant${fixed === 1 ? '' : 's'} of ${products} product${products === 1 ? '' : 's'} given their own photo${errors.length ? `; ${errors.length} supplier product${errors.length === 1 ? '' : 's'} not reached, tried again later (${errors[0]})` : ''}`);
  } finally { fixing = false; }
  return { ok: true, products, fixed, errors };
}

// ------------------------------------------------------------------ shipping: can the supplier deliver to this address?
async function checkShipping({ customer, lines, delivery, T = (x, ...a) => { let i = 0; return x.replace(/\{\}/g, () => a[i++]); } }) {
  if (delivery !== 'ship') return;
  const by = new Map();
  for (const it of lines || []) {
    const l = d().prepare('SELECT * FROM dropship_links WHERE product_id = ?').get(+it.id);
    if (!l) continue;
    if (!by.has(l.provider)) by.set(l.provider, []);
    by.get(l.provider).push({ name: it.name, qty: +it.qty || 1, product_id: l.supplier_product_id, variant_id: l.supplier_variant_id });
  }
  const s = settings();
  const cc = String((customer || {}).country || '').toUpperCase();
  // a cart with products of several suppliers (a Shopify store and Printful): every supplier is asked, at the same time
  const answers = await Promise.all([...by].map(async ([pid, ls]) => {
    const p = byId(pid), c = cfgFor(pid, s);
    if (!p || !p.checkShipping || !c.enabled || !p.ready(c)) return null;
    const r = await p.checkShipping(c, { address: customer, lines: ls }).catch(() => ({ ok: true, unchecked: true }));   // the supplier cannot be asked: no block
    // written down for the checkout's country list (one product: its answer; refused for the country: all of them)
    if (r && /^[A-Z]{2}$/.test(cc) && !r.unchecked && (r.ok === true || r.reason === 'country') && (ls.length === 1 || r.ok === true)) for (const x of ls) shipNote(pid, x.product_id, cc, r.ok === true);
    return r && r.ok === false ? { ls, r } : null;
  }));
  // refused by one or more of them: the products each refuses and why, in one message (the country first)
  const refused = answers.filter(Boolean);
  if (!refused.length) return;
  const names = (ls) => ls.map((x) => x.name).join(', ');
  const country = refused.filter((x) => x.r.reason === 'country'), address = refused.filter((x) => x.r.reason !== 'country');
  const parts = [];
  if (country.length) parts.push(T('{} cannot be shipped to this country.', country.map((x) => names(x.ls)).join(', ')));
  for (const x of address) parts.push(T('{} cannot be shipped to this address: {}', names(x.ls), x.r.message ? T(x.r.message) : T('check the address')));
  throw Object.assign(new Error(parts.join(' ')), { status: 400, field: country.length ? 'country' : address[0].r.field || 'postal_code' });
}

// ------------------------------------------------------------------ where each supplier product can go (10 Dec 2026)
// A supplier that can be asked per country (Shopify: the store's own shipping rates) is asked country by country in the
// background, a few at a time, and the answers are kept for two weeks (dropship_ship). The checkout then offers only
// the countries every product of the cart can be shipped to; the country a visitor has chosen is asked at once. The
// checkout's own check before payment writes its answer down too.
const SHIP_DAYS = 14;
const SHIP_FIRST = ['NL', 'BE', 'DE', 'FR', 'GB', 'US', 'CA', 'AU', 'ES', 'IT', 'AT', 'CH', 'IE', 'LU', 'DK', 'SE', 'NO', 'FI', 'PL', 'PT', 'CZ', 'NZ', 'JP'];
const shipWanted = new Map();   // provider|product → { provider, spid, variant, countries, at }: carts waiting for answers
let shipBusy = false;
const shipPause = new Map();   // provider → until when it is not asked (it said "too many questions" or did not answer)
const paused = (provider) => Date.now() < (shipPause.get(provider) || 0);
const shipOrder = (list, first = []) => [...new Set([...first.filter((c) => list.includes(c)), ...SHIP_FIRST.filter((c) => list.includes(c)), ...list])];
function shipKnown(provider, spid) {
  try {
    return new Map(d().prepare("SELECT country, ok FROM dropship_ship WHERE provider = ? AND supplier_product_id = ? AND checked_at > datetime('now', ?)")
      .all(provider, String(spid), `-${SHIP_DAYS} days`).map((r) => [r.country, !!r.ok]));
  } catch { return new Map(); }
}
function shipNote(provider, spid, country, ok) {
  try {
    d().prepare(`INSERT INTO dropship_ship (provider, supplier_product_id, country, ok, checked_at) VALUES (?,?,?,?, datetime('now'))
      ON CONFLICT(provider, supplier_product_id, country) DO UPDATE SET ok = excluded.ok, checked_at = excluded.checked_at`).run(provider, String(spid), country, ok ? 1 : 0);
  } catch { /* not kept */ }
}
// the cart's dropshipped products, one variant per supplier product
function shipLinks(items) {
  const seen = new Map();
  for (const it of items || []) {
    const l = d().prepare('SELECT provider, supplier_product_id, supplier_variant_id FROM dropship_links WHERE product_id = ?').get(+it.id);
    if (l && !seen.has(`${l.provider}|${l.supplier_product_id}`)) seen.set(`${l.provider}|${l.supplier_product_id}`, { provider: l.provider, spid: l.supplier_product_id, variant: l.supplier_variant_id });
  }
  return [...seen.values()];
}
async function shipAsk(p, c, link, countries) {
  if (!countries.length || paused(link.provider)) return 0;
  const got = await p.shipProbe(c, { variant_id: link.variant, countries }).catch(() => []);
  let n = 0;
  for (const g of got) {
    if (g.ok === null) { shipPause.set(link.provider, Date.now() + 120e3); continue; }   // the supplier did not answer: a pause for it (the others go on)
    shipNote(link.provider, link.spid, g.country, g.ok); n++;
  }
  return n;
}
// the shop's filter (shop.addShipFilter): the countries the cart's products cannot go to, or the only ones they can
async function shipFilter({ items, countries, want }) {
  const links = shipLinks(items);
  if (!links.length) return null;
  const s = settings(), blocked = new Set();
  let only = null, checking = false;
  for (const link of links) {
    const p = byId(link.provider), c = cfgFor(link.provider, s);
    if (!p || !p.shipProbe || !c || !c.enabled || !p.ready(c)) continue;
    const listed = p.shipList ? await p.shipList(c).catch(() => null) : null;
    if (listed) for (const cc of countries) if (!listed.includes(cc)) blocked.add(cc);
    const cand = countries.filter((cc) => !listed || listed.includes(cc));
    let known = shipKnown(link.provider, link.spid);
    // the visitor's country (else the shop's own) is asked at once when it is not known yet
    const now = [want, countries[0]].filter((cc, i, a) => cc && cand.includes(cc) && !known.has(cc) && a.indexOf(cc) === i);
    if (now.length && await shipAsk(p, c, link, now)) known = shipKnown(link.provider, link.spid);
    for (const [cc, ok] of known) if (!ok) blocked.add(cc);
    const open = cand.filter((cc) => !known.has(cc));
    if (open.length) { checking = true; shipWanted.set(`${link.provider}|${link.spid}`, { ...link, countries: shipOrder(open, [want]), at: Date.now() }); }
    else { const yes = cand.filter((cc) => known.get(cc)); only = only ? only.filter((x) => yes.includes(x)) : yes; }
  }
  return { blocked: [...blocked], only, checking };
}
// every quarter minute: a few countries of a product a cart waits for, else of any dropshipped product not known yet
async function shipCrawl() {
  if (shipBusy) return;
  shipBusy = true;
  try {
    const s = settings();
    let job = [...shipWanted.values()].filter((j) => !paused(j.provider)).sort((a, b) => b.at - a.at)[0];
    if (job) shipWanted.delete(`${job.provider}|${job.spid}`);
    if (!job) {
      let shop = null;
      try { shop = require('../shop'); } catch { return; }
      const countries = shop.countryList(shop.settings());
      for (const l of d().prepare('SELECT provider, supplier_product_id spid, MIN(supplier_variant_id) variant FROM dropship_links GROUP BY provider, supplier_product_id ORDER BY MIN(id)').all()) {
        const p = byId(l.provider), c = cfgFor(l.provider, s);
        if (!p || !p.shipProbe || !c || !c.enabled || !p.ready(c) || paused(l.provider)) continue;
        const listed = p.shipList ? await p.shipList(c).catch(() => null) : null;
        const known = shipKnown(l.provider, l.spid);
        const open = countries.filter((cc) => (!listed || listed.includes(cc)) && !known.has(cc));
        if (open.length) { job = { ...l, countries: shipOrder(open) }; break; }
      }
    }
    if (!job) return;
    const p = byId(job.provider), c = cfgFor(job.provider, s);
    if (!p || !p.shipProbe || !c || !c.enabled || !p.ready(c)) return;
    const known = shipKnown(job.provider, job.spid), open = job.countries.filter((cc) => !known.has(cc));
    await shipAsk(p, c, job, open.slice(0, 8));
    if (open.length > 8 && shipWanted.size < 200) shipWanted.set(`${job.provider}|${job.spid}`, { ...job, countries: open.slice(8), at: job.at || 0 });
  } catch (e) { console.error('[dropship] shipping countries:', e.message); }
  finally { shipBusy = false; }
}

// ------------------------------------------------------------------ orders to suppliers
const orderEvent = (orderId, message) => { try { d().prepare('INSERT INTO order_events (order_id, type, message) VALUES (?,?,?)').run(orderId, 'dropship', String(message).slice(0, 500)); } catch {} };
const notify = (title, args, body, link) => { try { require('../notifications').send({ type: 'dropship', title, args, body, link, perm: PERM }); } catch {} };
// crypto payments wait for their payout when the owner asks for that (Dropshipping → Settings)
const waitsForPayout = (o) => Boolean(settings().after_payout) && o.payment_provider === 'kraken';
const payoutDone = (id) => { try { return require('../shop/payments/kraken').payoutDone(id); } catch { return false; } };

const loadShopOrder = (id) => { const o = d().prepare('SELECT * FROM orders WHERE id = ?').get(+id); return o && { ...o, customer: db.json.parse(o.customer, {}), items: db.json.parse(o.items, []) }; };
const rowOut = (r) => r && { ...r, lines: db.json.parse(r.lines, []), tracking: db.json.parse(r.tracking, []), data: undefined };

function linesByProvider(order) {
  const by = new Map();
  for (const it of order.items || []) {
    const l = d().prepare('SELECT * FROM dropship_links WHERE product_id = ?').get(+it.id);
    if (!l) continue;
    if (!by.has(l.provider)) by.set(l.provider, []);
    by.get(l.provider).push({ shop_product_id: +it.id, name: it.name, qty: +it.qty || 1, product_id: l.supplier_product_id, variant_id: l.supplier_variant_id, sku: l.sku, design: custom.designFor(+it.id) });
  }
  return by;
}

// sends the dropshipped lines of a paid order on; mode: force a mode (a button) instead of the supplier's setting
async function forward(orderId, { provider = null, mode = null } = {}) {
  const order = loadShopOrder(orderId);
  if (!order) throw err(404, 'Order not found');
  const s = settings(), ctx = ctxFor(s), results = [];
  for (const [pid, lines] of linesByProvider(order)) {
    if (provider && pid !== provider) continue;
    const p = byId(pid), c = cfgFor(pid, s);
    const cur = d().prepare('SELECT * FROM dropship_orders WHERE order_id = ? AND provider = ?').get(order.id, pid);
    if (cur && ['draft', 'confirmed', 'shipped'].includes(cur.status) && !mode) { results.push(rowOut(cur)); continue; }
    const m = mode || (c.enabled && p.ready(c) ? c.order_mode : 'manual');
    const save = (status, message, extra = {}) => {
      d().prepare(`INSERT INTO dropship_orders (order_id, provider, status, supplier_order_id, lines, message, data, tracking) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(order_id, provider) DO UPDATE SET status = excluded.status, supplier_order_id = COALESCE(NULLIF(excluded.supplier_order_id, ''), dropship_orders.supplier_order_id), lines = excluded.lines, message = excluded.message, data = excluded.data, updated_at = datetime('now')`)
        .run(order.id, pid, status, extra.supplier_order_id || '', JSON.stringify(lines), String(message).slice(0, 1500), JSON.stringify(extra.data || {}), '[]');
      orderEvent(order.id, `${p.name}: ${message}`);
      return rowOut(d().prepare('SELECT * FROM dropship_orders WHERE order_id = ? AND provider = ?').get(order.id, pid));
    };
    if (m === 'manual') {
      const link = p.cartLink && p.ready(c) ? p.cartLink(c, { order, lines }) : null;
      results.push(save('manual', p.manualMessage ? p.manualMessage(c, { order, lines }) : `order ${lines.map((l) => `${l.qty}× ${l.name}`).join(', ')} by hand (${link ? link.host : p.name})`, { data: link ? { cart: link.cart } : {} }));
      if (link) notify('Order {} is ready to order at {}', [order.number, link.host], 'Open the filled-in checkout under Dropshipping → Supplier orders and pay it.', '#/s/dropship/orders');
      continue;
    }
    if (!p.ready(c)) { results.push(save('failed', 'no API details: fill them in under Dropshipping → Settings')); continue; }
    try {
      const r = await p.createOrder(c, { order, lines, auto: m === 'auto' }, ctx);
      results.push(save(r.status, r.message, { supplier_order_id: r.supplier_order_id, data: r.data }));
      if (r.status === 'manual' && r.data && r.data.cart && p.cartLink) notify('Order {} is ready to order at {}', [order.number, p.cartLink(c, { order, lines }).host], 'Open the filled-in checkout under Dropshipping → Supplier orders and pay it.', '#/s/dropship/orders');
      else if (r.status === 'draft') notify('Dropshipping order {} waits for your confirmation', [order.number], r.message, '#/s/dropship/orders');
    } catch (e) {
      results.push(save('failed', e.message));
      notify('Dropshipping order {} failed', [order.number], e.message, '#/s/dropship/orders');
    }
  }
  return results;
}

async function confirm(rowId) {
  const row = d().prepare('SELECT * FROM dropship_orders WHERE id = ?').get(+rowId);
  if (!row) throw err(404, 'Not found');
  if (row.status === 'manual' || row.status === 'failed' || (row.status === 'draft' && !row.supplier_order_id && row.provider !== 'bigbuy')) return forward(row.order_id, { provider: row.provider, mode: 'auto' });
  if (row.status !== 'draft') throw err(400, 'Only a draft can be confirmed');
  const { p, c } = ready(row.provider);
  const r = await p.confirmOrder(c, row.supplier_order_id, ctxFor(), { ...row, data: db.json.parse(row.data, {}) });
  d().prepare("UPDATE dropship_orders SET status = ?, supplier_order_id = COALESCE(NULLIF(?, ''), supplier_order_id), message = ?, updated_at = datetime('now') WHERE id = ?").run(r.status || 'confirmed', r.supplier_order_id || '', String(r.message || '').slice(0, 500), row.id);
  orderEvent(row.order_id, `${p.name}: ${r.message}`);
  return [rowOut(d().prepare('SELECT * FROM dropship_orders WHERE id = ?').get(row.id))];
}

// ordered by hand at the supplier (its cart link): the supplier's order number, and later the tracking, which ships the
// shop order and sends the customer the site's own shipping mail (10 Dec 2026)
async function markOrdered(rowId, inp = {}) {
  const row = d().prepare('SELECT * FROM dropship_orders WHERE id = ?').get(+rowId);
  if (!row) throw err(404, 'Not found');
  if (!['manual', 'failed', 'draft', 'confirmed'].includes(row.status)) throw err(400, 'This order is already shipped or cancelled');
  const p = byId(row.provider) || { name: row.provider };
  const ref = String(inp.supplier_order_id || '').trim().slice(0, 80);
  const t = { carrier: String(inp.carrier || '').trim().slice(0, 60), code: String(inp.tracking_code || '').trim().slice(0, 80), url: String(inp.tracking_url || '').trim().slice(0, 500) };
  if (t.url && !/^https:\/\/\S+$/i.test(t.url)) throw err(400, 'The tracking link must start with https://');
  const hasTrack = Boolean(t.code || t.url);
  if (!ref && !row.supplier_order_id && !hasTrack) throw err(400, 'Fill in the order number of the supplier, or the tracking');
  const data = { ...db.json.parse(row.data, {}), by_hand: true };
  const tracking = hasTrack ? [...db.json.parse(row.tracking, []).filter((x) => x.code !== t.code || !t.code), t] : db.json.parse(row.tracking, []);
  const msg = hasTrack ? `shipped: ${[t.carrier, t.code].filter(Boolean).join(' ') || t.url}` : `ordered by hand${ref ? ` (order ${ref})` : ''}`;
  d().prepare("UPDATE dropship_orders SET status = ?, supplier_order_id = COALESCE(NULLIF(?, ''), supplier_order_id), data = ?, tracking = ?, message = ?, updated_at = datetime('now') WHERE id = ?")
    .run(hasTrack ? 'shipped' : 'confirmed', ref, JSON.stringify(data), JSON.stringify(tracking), msg, row.id);
  orderEvent(row.order_id, `${p.name}: ${msg}${t.url ? ' ' + t.url : ''}`);
  if (hasTrack) await shippedToCustomer(row, t).catch((e) => console.error('[dropship] mail', e.message));
  return [rowOut(d().prepare('SELECT * FROM dropship_orders WHERE id = ?').get(row.id))];
}

async function refreshOrder(row) {
  const p = byId(row.provider), c = cfgFor(row.provider);
  if (!p || !p.ready(c) || !row.supplier_order_id || !p.orderStatus) return row;
  // ordered by hand (the cart link): its number is the store's, which the CMS cannot look up without the owner's token
  if (db.json.parse(row.data, {}).by_hand && p.canPlace && !p.canPlace(c)) return row;
  const r = await p.orderStatus(c, row.supplier_order_id, ctxFor());
  const old = db.json.parse(row.tracking, []);
  const tracking = (r.tracking || []).filter((t) => t.code || t.url);
  const shipped = tracking.length > 0 || /ship|deliver|transit|fulfil|finished|complete/i.test(r.status || '');
  d().prepare("UPDATE dropship_orders SET supplier_status = ?, tracking = ?, status = CASE WHEN ? THEN 'shipped' ELSE status END, updated_at = datetime('now') WHERE id = ?").run(String(r.status || '').slice(0, 60), JSON.stringify(tracking), shipped ? 1 : 0, row.id);
  for (const t of tracking.filter((t) => !old.some((o) => o.code === t.code))) orderEvent(row.order_id, `${p.name} shipped it: ${[t.carrier, t.code].filter(Boolean).join(' ')}${t.url ? ' ' + t.url : ''}`);
  // the supplier shipped it: the shop order is shipped too and the customer gets the site's own shipping mail with the
  // tracking, never the supplier's (10 Dec 2026)
  if (shipped && row.status !== 'shipped') shippedToCustomer(row, tracking[0] || null).catch((e) => console.error('[dropship] mail', e.message));
  // a draft paid at the supplier in the meantime (Shopify: its invoice paid): confirmed
  if (!shipped && r.confirmed && row.status === 'draft') {
    d().prepare("UPDATE dropship_orders SET status = 'confirmed' WHERE id = ?").run(row.id);
    orderEvent(row.order_id, `${p.name}: paid and confirmed at the supplier`);
  }
  // a draft you pay at the supplier yourself (Shopify: its invoice, with your own card) still unpaid after a few hours
  // (a card refused, a balance too low): the invoice again and a notification, every 6 hours, for 3 days
  else if (!shipped && row.status === 'draft' && p.remind && r.open) {
    const data = db.json.parse(row.data, {}), made = Date.parse(String(row.created_at).replace(' ', 'T') + 'Z');
    const last = Date.parse(data.remindedAt || '') || made;
    if (Date.now() - last > 6 * 3600e3 && Date.now() - made < 3 * 864e5) {
      const num = (d().prepare('SELECT number FROM orders WHERE id = ?').get(row.order_id) || {}).number || row.order_id;
      let msg;
      try { const m = await p.remind(c, row.supplier_order_id); msg = (m && m.message) || 'not paid yet'; }
      catch (e) { msg = `not paid yet, and the reminder failed: ${e.message}`; }
      d().prepare('UPDATE dropship_orders SET data = ? WHERE id = ?').run(JSON.stringify({ ...data, remindedAt: new Date().toISOString(), reminders: (data.reminders || 0) + 1 }), row.id);
      orderEvent(row.order_id, `${p.name}: ${msg}`);
      notify('Dropshipping order {} is not paid at the supplier yet', [num], msg, '#/s/dropship/orders');
    }
  }
  return d().prepare('SELECT * FROM dropship_orders WHERE id = ?').get(row.id);
}
async function shippedToCustomer(row, t) {
  const o = loadShopOrder(row.order_id);
  if (!o || !['paid', 'processing'].includes(o.status)) return;
  // other suppliers of the same order still to ship: wait for them
  if (d().prepare("SELECT COUNT(*) c FROM dropship_orders WHERE order_id = ? AND id <> ? AND status NOT IN ('shipped', 'cancelled')").get(o.id, row.id).c) return;
  d().prepare("UPDATE orders SET status = 'shipped', updated_at = datetime('now') WHERE id = ?").run(o.id);
  orderEvent(o.id, 'Shipped by the supplier');
  const shop = db.getSetting('shop', {}) || {}, site = db.getSetting('site', {}) || {};
  const base = (shop.public_url || site.public_url || config.SITE_URL || '').replace(/\/$/, '');
  const money = (c) => new Intl.NumberFormat('nl-NL', { style: 'currency', currency: o.currency || 'EUR' }).format((c || 0) / 100);
  const vars = { customer: o.customer, order: { number: o.number, status: 'shipped', url: `${base}/order/${o.token}`, total: money(o.total_cents), items: (o.items || []).map((l) => ({ qty: l.qty, name: l.name, total: money(l.total_cents) })) },
    shipment: { carrier: (t && t.carrier) || '', tracking_number: (t && t.code) || '', tracking_url: (t && t.url) || '' } };
  const r = await require('../mail').send('order_shipped', o.customer.email, vars);
  orderEvent(o.id, `Shipping notice to ${o.customer.email}: ${r.status}${r.error ? ' (' + r.error + ')' : ''}`);
}
async function refreshOrders() {
  for (const row of d().prepare("SELECT * FROM dropship_orders WHERE status IN ('draft', 'confirmed') AND supplier_order_id <> '' AND updated_at > datetime('now', '-60 days') LIMIT 100").all()) {
    try { await refreshOrder(row); } catch { /* next time */ }
  }
}

// ------------------------------------------------------------------ admin screens (server-rendered)
const money = (c, cur = 'EUR') => (c === null || c === undefined ? '–' : new Intl.NumberFormat('nl-NL', { style: 'currency', currency: cur }).format(c / 100));
const tabs = (cur) => `<nav class="ds-tabs">${[['', 'Find products'], ['products', 'Imported'], ['custom', 'Custom products'], ['orders', 'Supplier orders'], ['settings', 'Settings']].map(([p, l]) => `<a href="/admin/screen/dropship/${p}"${p === cur ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
const note = (n) => (n ? `<p class="ds-note">${esc(n)}</p>` : '');

function searchScreen(req, res, { result = null, note: n = '', error = '' } = {}) {
  const s = settings(), on = PROVIDERS.filter((p) => { const c = cfgFor(p.id, s); return c.enabled && p.ready(c); });
  const q = String(req.query.q || req.body?.q || ''), pv = String(req.query.provider || req.body?.provider || (on[0] && on[0].id) || '');
  const cats = req.categories || [];
  res.screen(`<div class="ds">${tabs('')}${note(n)}${error ? `<p class="form-status err">${esc(error)}</p>` : ''}
  ${on.length ? `<form class="card ds-search" method="get" action="/admin/screen/dropship/">
    <select name="provider">${on.map((p) => `<option value="${p.id}"${p.id === pv ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    ${byId(pv) && byId(pv).needsCategory ? `<select name="category"><option value="">Category…</option>${cats.map((c) => `<option value="${esc(c.id)}"${c.id === req.query.category ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>` : ''}
    <input name="q" value="${esc(q)}" placeholder="Search products, e.g. phone case" autocomplete="off">
    <button class="btn btn-red">Search</button></form>` : `<div class="card"><p>Switch on a supplier under <a href="/admin/screen/dropship/settings">Settings</a> first: CJdropshipping, BigBuy, Printful, Printify or AliExpress.</p></div>`}
  ${result ? `${result.note ? note(result.note) : ''}<div class="ds-grid">${result.items.map((it) => `<form class="card ds-item" method="post" action="/admin/screen/dropship/import">
      <input type="hidden" name="provider" value="${esc(pv)}"><input type="hidden" name="id" value="${esc(it.id)}"><input type="hidden" name="q" value="${esc(q)}">
      ${it.image ? `<img src="${esc(it.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="ds-noimg"></div>'}
      <strong>${esc(it.title)}</strong><span class="muted">cost ${money(it.cost_cents, it.currency)}${it.cost_cents ? ` · about ${money(priceFor(it.cost_cents, s), it.currency)} in your shop` : ''}</span>
      <label class="ds-inline"><select name="variants"><option value="all">All variants</option><option value="cheapest">Only the cheapest variant</option></select></label>
      <button class="btn btn-sm">Import</button></form>`).join('') || '<p class="muted">Nothing found.</p>'}</div>
    ${result.more ? `<p><a class="btn" href="/admin/screen/dropship/?provider=${encodeURIComponent(pv)}&q=${encodeURIComponent(q)}&category=${encodeURIComponent(req.query.category || '')}&page=${(+req.query.page || 1) + 1}">Next page</a></p>` : ''}` : ''}
  </div>`, { title: 'Dropshipping' });
}

function productsScreen(req, res, n = '') {
  const rows = d().prepare('SELECT l.*, p.name, p.price_cents, p.active, p.slug FROM dropship_links l JOIN products p ON p.id = l.product_id ORDER BY l.id DESC LIMIT 500').all();
  res.screen(`<div class="ds">${tabs('products')}${note(n)}
  <div class="card"><form method="post" action="/admin/screen/dropship/sync" class="ds-bar"><span>${rows.length} imported product${rows.length === 1 ? '' : 's'}</span><button class="btn btn-sm">Update stock and prices now</button></form>
  ${rows.length ? `<table class="table"><thead><tr><th>Product</th><th>Supplier</th><th>Cost</th><th>Price</th><th>Stock</th><th>Updated</th></tr></thead><tbody>
  ${rows.map((r) => `<tr><td><a href="#/products/${r.product_id}">${esc(r.name)}</a>${r.active ? '' : ' <span class="pill">off</span>'}${r.error ? `<br><small class="err">${esc(r.error)}</small>` : ''}</td><td>${esc((byId(r.provider) || {}).name || r.provider)}<br><small class="muted">${esc(r.supplier_product_id)}</small></td>
    <td>${money(r.cost_cents, r.currency)}</td><td>${money(r.price_cents, r.currency)}${r.auto_price ? '' : ' <small class="muted">(by hand)</small>'}</td><td>${r.stock === null ? '∞' : r.stock}</td><td class="small muted">${esc(String(r.synced_at || '').slice(0, 16))}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nothing imported yet: find products under "Find products".</p>'}</div></div>`, { title: 'Imported products' });
}

// the buttons of a supplier order: the store's filled-in checkout ("Order at <store>") when the CMS cannot place it
// itself, then "Ordered" with the supplier's order number and, later, the tracking
function actions(r) {
  const p = byId(r.provider), c = p ? cfgFor(r.provider) : null, data = db.json.parse(r.data, {});
  const canPlace = !p || !p.canPlace || p.canPlace(c);
  const open = ['manual', 'failed'].includes(r.status);
  let link = null;
  if (p && p.cartLink && p.ready(c) && (open || (r.status === 'confirmed' && data.by_hand))) {
    try { const o = loadShopOrder(r.order_id); link = o ? { ...p.cartLink(c, { order: o, lines: db.json.parse(r.lines, []) }), ...(data.cart && open ? { cart: data.cart } : {}) } : null; } catch { link = null; }
  }
  const out = [];
  if (link && open) out.push(`<a class="btn btn-sm btn-red" href="${esc(link.cart)}" target="_blank" rel="noopener noreferrer">Order at ${esc(link.host)}</a>`);
  if (['draft', 'manual', 'failed'].includes(r.status) && canPlace) out.push(`<form method="post" action="/admin/screen/dropship/orders/${r.id}/confirm"><button class="btn btn-sm${link ? '' : ' btn-red'}">${r.status === 'draft' ? 'Confirm and pay' : 'Place and pay now'}</button></form>`);
  if (['manual', 'failed'].includes(r.status) && canPlace) out.push(`<form method="post" action="/admin/screen/dropship/orders/${r.id}/draft"><button class="btn btn-sm">Send as draft</button></form>`);
  if (r.supplier_order_id && !data.by_hand) out.push(`<form method="post" action="/admin/screen/dropship/orders/${r.id}/refresh"><button class="btn btn-sm">Status</button></form>`);
  // by hand: the order number once you ordered, the tracking once it ships
  if (open || r.status === 'draft' || (r.status === 'confirmed' && data.by_hand)) {
    const first = r.status !== 'confirmed';
    out.push(`<details class="ds-byhand"${first ? '' : ' open'}><summary>${first ? 'Ordered by hand?' : 'Shipped? Add the tracking'}</summary>
      ${link && first ? `<p class="small muted">Ship to: ${esc(link.addr)}</p>` : ''}
      <form method="post" action="/admin/screen/dropship/orders/${r.id}/ordered">
        ${first ? `<label class="field"><span>Order number at the supplier</span><input name="supplier_order_id" maxlength="80" placeholder="#1001"></label>` : ''}
        <label class="field"><span>Tracking code${first ? ' (when it has shipped)' : ''}</span><input name="tracking_code" maxlength="80"></label>
        <label class="field"><span>Tracking link</span><input name="tracking_url" type="url" maxlength="500" placeholder="https://"></label>
        <label class="field"><span>Carrier</span><input name="carrier" maxlength="60" placeholder="USPS"></label>
        <button class="btn btn-sm">${first ? 'Save: ordered' : 'Save: shipped'}</button>
      </form></details>`);
  }
  return out.join('');
}

function ordersScreen(req, res, n = '') {
  const rows = d().prepare('SELECT r.*, o.number FROM dropship_orders r JOIN orders o ON o.id = r.order_id ORDER BY r.id DESC LIMIT 300').all();
  const label = { manual: 'By hand', draft: 'Draft: confirm', confirmed: 'Placed', shipped: 'Shipped', failed: 'Failed' };
  res.screen(`<div class="ds">${tabs('orders')}${note(n)}<div class="card">
  ${rows.length ? `<table class="table"><thead><tr><th>Order</th><th>Supplier</th><th>Status</th><th>What</th><th></th></tr></thead><tbody>
  ${rows.map((r) => { const lines = db.json.parse(r.lines, []), tr = db.json.parse(r.tracking, []); return `<tr><td><a href="#/orders/${r.order_id}">${esc(r.number)}</a></td><td>${esc((byId(r.provider) || {}).name || r.provider)}${r.supplier_order_id ? `<br><small class="muted">${esc(r.supplier_order_id)}</small>` : ''}</td>
    <td><span class="pill ${r.status === 'failed' ? 'pill-failed' : r.status === 'draft' ? 'pill-provisioning' : ''}">${esc(label[r.status] || r.status)}</span>${r.supplier_status ? `<br><small class="muted">${esc(r.supplier_status)}</small>` : ''}</td>
    <td>${lines.map((l) => `${l.qty}× ${esc(l.name)}`).join('<br>')}<br><small class="muted">${esc(r.message)}</small>${tr.map((t) => `<br><small>${esc(t.carrier)} ${t.url ? `<a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.code || 'track')}</a>` : esc(t.code)}</small>`).join('')}</td>
    <td class="ds-actions">${actions(r)}</td></tr>`; }).join('')}</tbody></table>` : '<p class="muted">No dropshipped orders yet. When a customer pays for an imported product, its order to the supplier shows here.</p>'}
  </div></div>`, { title: 'Supplier orders' });
}

function settingsScreen(req, res, n = '', error = '') {
  const s = settings(), pub = publicSettings(s), base = (config.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const fld = (label, input, hint = '') => `<label class="field"><span>${esc(label)}</span>${input}${hint ? `<small class="muted">${esc(hint)}</small>` : ''}</label>`;
  res.screen(`<div class="ds">${tabs('settings')}${note(n)}${error ? `<p class="form-status err">${esc(error)}</p>` : ''}
  <form class="card" method="post" action="/admin/screen/dropship/settings">
    <h2>Prices</h2>
    <p class="muted">Shop price = cost (in your currency) + markup, at least the minimum profit, plus VAT, rounded up to ,${String(s.round_cents).padStart(2, '0')}. A price you set by hand on import stays.</p>
    <div class="ds-cols">${fld('Markup %', `<input type="number" name="markup_pct" min="0" max="1000" value="${s.markup_pct}">`)}${fld('Minimum profit (cents)', `<input type="number" name="min_profit_cents" min="0" value="${s.min_profit_cents}">`)}${fld('VAT %', `<input type="number" name="vat_rate" min="0" max="30" value="${s.vat_rate}">`)}${fld('Round to cents (0: none)', `<input type="number" name="round_cents" min="0" max="99" value="${s.round_cents}">`)}</div>
    <div class="ds-cols">${fld('Ship to (country)', `<input name="country" maxlength="2" value="${esc(s.country)}">`)}${fld('Shop currency', `<input name="currency" maxlength="3" value="${esc(s.currency)}">`)}${fld('Product language', `<input name="lang" maxlength="2" value="${esc(s.lang)}">`)}${fld('Update every (hours, 0: never)', `<input type="number" name="sync_hours" min="0" max="168" value="${s.sync_hours}">`)}</div>
    <input type="hidden" name="after_payout" value="0"><label class="check"><input type="checkbox" name="after_payout" value="1"${s.after_payout ? ' checked' : ''}> Orders paid in crypto: order at the supplier only once the money is paid out to your bank</label>
    ${PROVIDERS.map((p) => { const v = pub.providers[p.id]; return `<fieldset class="ds-prov"><legend>${esc(p.name)} ${v.ready ? '<span class="pill">ready</span>' : ''}</legend>
      <p class="muted small">${esc(p.help)}</p>
      <label class="check"><input type="checkbox" name="${p.id}.enabled" value="1"${v.enabled ? ' checked' : ''}> Use ${esc(p.name)}</label>
      ${p.fields.map((f) => f.type === 'checkbox' ? `<label class="check"><input type="checkbox" name="${p.id}.${f.name}" value="1"${v[f.name] ? ' checked' : ''}> ${esc(f.label)}</label>` : fld(f.label, `<input name="${p.id}.${f.name}" type="text" class="key-input${f.secret ? ' is-secret' : ''}" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore data-bwignore data-form-type="other" value="${f.secret ? '' : esc(v[f.name])}" placeholder="${esc(f.secret ? (v[f.name] ? 'saved – leave empty to keep' : '') : f.placeholder || '')}">`)).join('')}
      ${fld('When a customer pays', `<select name="${p.id}.order_mode">${Object.entries(MODES).map(([k, l]) => `<option value="${k}"${v.order_mode === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}
      ${p.oauth ? `<p class="small">Callback URL for your AliExpress app: <code>${esc(base)}/admin/screen/dropship/aliexpress/callback</code> · ${v.ready ? `<a class="btn btn-sm" href="/admin/screen/dropship/aliexpress/connect" target="_top">Connect AliExpress</a>${store.get('aliexpress') ? ' <span class="pill">connected</span>' : ''}` : 'save the App Key and Secret first'}</p>` : ''}
      ${v.ready ? `<button class="btn btn-sm" name="test" value="${p.id}">Save and test</button>` : ''}</fieldset>`; }).join('')}
    <p><button class="btn btn-red">Save</button></p>
  </form></div>`, { title: 'Dropshipping settings' });
}

function formToSettings(b) {
  const out = { providers: {} };
  for (const k of ['markup_pct', 'min_profit_cents', 'vat_rate', 'round_cents', 'country', 'currency', 'lang', 'sync_hours']) if (b[k] !== undefined) out[k] = b[k];
  for (const p of PROVIDERS) {
    const v = { enabled: b[`${p.id}.enabled`] === '1', order_mode: b[`${p.id}.order_mode`] };
    for (const f of p.fields) v[f.name] = f.type === 'checkbox' ? b[`${p.id}.${f.name}`] === '1' : b[`${p.id}.${f.name}`];
    out.providers[p.id] = v;
  }
  return out;
}

// ------------------------------------------------------------------ the module
module.exports = {
  id: 'dropship', name: 'Dropshipping',
  description: 'Products from CJdropshipping, BigBuy, Printful, Printify and AliExpress in the webshop: search and import with photos and your markup, stock and prices kept up to date, and paid orders sent on to the supplier (manual, as a draft you confirm, or automatic) with tracking back on the order.',
  permissions: { [PERM]: 'Dropshipping: suppliers, imports and supplier orders' },
  admin: [{ id: 'dropship', label: 'Dropshipping', icon: 'box', perm: PERM, order: 41, screen: '/' }],
  adminAssets: { styles: ['dropship.css'] },
  assetsDir: require('path').join(__dirname, 'assets'),
  migrations: [{
    id: 'dropship_001_initial', version: '1.12.0', order: 80, description: 'Dropshipping: imported supplier products and the orders sent to suppliers',
    up(db1) {
      db1.exec(`
        CREATE TABLE IF NOT EXISTS dropship_links (id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL UNIQUE REFERENCES products(id) ON DELETE CASCADE,
          provider TEXT NOT NULL, supplier_product_id TEXT NOT NULL, supplier_variant_id TEXT NOT NULL DEFAULT '', sku TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
          cost_cents INTEGER, currency TEXT NOT NULL DEFAULT 'EUR', stock INTEGER, auto_price INTEGER NOT NULL DEFAULT 1, markup_pct REAL, images TEXT NOT NULL DEFAULT '[]',
          error TEXT NOT NULL DEFAULT '', synced_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE INDEX IF NOT EXISTS dropship_links_supplier ON dropship_links(provider, supplier_product_id);
        CREATE TABLE IF NOT EXISTS dropship_orders (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, provider TEXT NOT NULL,
          status TEXT NOT NULL, supplier_order_id TEXT NOT NULL DEFAULT '', supplier_status TEXT NOT NULL DEFAULT '', lines TEXT NOT NULL DEFAULT '[]', message TEXT NOT NULL DEFAULT '',
          data TEXT NOT NULL DEFAULT '{}', tracking TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(order_id, provider));`);
    },
  }, {
    id: 'dropship_002_ship_countries', version: '1.16.0', order: 81, description: 'Dropshipping: the countries each supplier product can be shipped to, as the supplier answered',
    up(db1) {
      db1.exec(`CREATE TABLE IF NOT EXISTS dropship_ship (provider TEXT NOT NULL, supplier_product_id TEXT NOT NULL, country TEXT NOT NULL, ok INTEGER NOT NULL,
          checked_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (provider, supplier_product_id, country));`);
    },
  }, {
    // 10 Dec 2026: the variants of one supplier product, imported as products of their own, become one product in the
    // shop: one group (shop_009_variants), the options split from their names ("Black / M" → Colour, Size) and the
    // supplier's photos as the gallery. Products grouped by hand already are left as they are.
    id: 'dropship_003_variant_groups', version: '1.16.0', order: 83, description: 'Dropshipping: the variants of a supplier product grouped as one product with options (size, colour)',
    up(db1) {
      const cols = db1.prepare('PRAGMA table_info(products)').all().map((c) => c.name);
      if (!cols.includes('group_key')) return;
      const V = require('../shop/variants');
      const rows = db1.prepare(`SELECT l.provider, l.supplier_product_id spid, l.title, l.images, p.id, p.name, p.group_key, p.options, p.images pimages
        FROM dropship_links l JOIN products p ON p.id = l.product_id ORDER BY l.provider, l.supplier_product_id, p.sort, p.id`).all();
      const groups = new Map();
      for (const r of rows) { const k = r.provider + '\u0000' + r.spid; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
      const up = db1.prepare('UPDATE products SET group_key = ?, options = ?, images = ? WHERE id = ?');
      for (const list of groups.values()) {
        if (list.some((r) => r.group_key)) continue;
        // the variant's part of the name: "Pepe hoodie – Black / M" → "Black / M"
        const names = list.map((r) => { const t = String(r.title || ''); return t && r.name.startsWith(t + ' – ') ? r.name.slice(t.length + 3) : ''; });
        const split = names.some(Boolean) ? V.splitNames(names) || [] : [];
        list.forEach((r, i) => {
          const o = split[i] && Object.keys(split[i]).length && (list.length > 1 || split[i].Size || split[i].Colour) ? JSON.stringify(split[i]) : '';
          let imgs = r.pimages || '';
          if (!imgs) { try { const a = JSON.parse(r.images || '[]'); if (Array.isArray(a) && a.length) imgs = JSON.stringify(a.filter((u) => typeof u === 'string').slice(0, 20)); } catch { /* none */ } }
          up.run(`ds:${r.provider}:${r.spid}`.slice(0, 120), o, imgs, r.id);
        });
      }
    },
  }, ...custom.migrations],

  setup({ api, app, screens, events }) {
    try { require('../notifications').TYPES.dropship = { label: 'Dropshipping orders that need you', perm: PERM }; } catch {}
    const need = rbac.requirePerm(PERM);
    const wrap = (fn) => async (req, res, next) => { try { res.json(await fn(req)); } catch (e) { next(e.status ? e : err(502, e.message)); } };

    api.get('/dropship/providers', need, (_req, res) => res.json({ providers: PROVIDERS.map((p) => ({ id: p.id, name: p.name, currency: p.currency, help: p.help, needs_category: !!p.needsCategory, oauth: !!p.oauth, fields: p.fields.map(({ name, label, secret, type }) => ({ name, label, secret: !!secret, type: type || 'text' })) })), modes: MODES, settings: publicSettings() }));
    api.get('/dropship/settings', need, (_req, res) => res.json({ settings: publicSettings() }));
    api.put('/dropship/settings', need, (req, res) => { saveSettings(req.body || {}); res.json({ settings: publicSettings() }); });
    api.post('/dropship/test', need, wrap(async (req) => { const { p, c } = ready(String(req.body.provider || '')); return { ok: true, ...(await p.test(c, ctxFor())) }; }));
    api.get('/dropship/categories', need, wrap(async (req) => { const { p, c } = ready(String(req.query.provider || '')); return { categories: p.categories ? await p.categories(c, ctxFor()) : [] }; }));
    api.get('/dropship/search', need, wrap(async (req) => {
      const { p, c } = ready(String(req.query.provider || ''));
      const r = await p.search(c, { q: String(req.query.q || '').slice(0, 120), page: Math.max(1, +req.query.page || 1), category: String(req.query.category || '') }, ctxFor());
      const s = settings();
      for (const it of r.items) { const cost = it.cost_cents === null ? null : await toShop(it.cost_cents, it.currency || p.currency, s).catch(() => null); it.cost_shop_cents = cost; it.suggested_price_cents = priceFor(cost, s); }
      return { supplier: p.name, ...r };
    }));
    api.get('/dropship/product', need, wrap(async (req) => {
      const { p, c } = ready(String(req.query.provider || ''));
      const prod = await p.product(c, String(req.query.id || ''), ctxFor());
      const s = settings();
      for (const v of prod.variants) { v.cost_shop_cents = v.cost_cents === null ? null : await toShop(v.cost_cents, prod.currency || p.currency, s).catch(() => null); v.suggested_price_cents = priceFor(v.cost_shop_cents, s); v.imported_as = (linkOf(p.id, prod.id, v.id) || {}).product_id || null; }
      return { supplier: p.name, product: { ...prod, description: String(prod.description).slice(0, 20000) } };
    }));
    api.post('/dropship/import', need, wrap((req) => importProduct(req.body || {}, req.user && req.user.id)));
    api.get('/dropship/products', need, (_req, res) => res.json({ products: d().prepare('SELECT l.*, p.name, p.price_cents, p.active FROM dropship_links l JOIN products p ON p.id = l.product_id ORDER BY l.id DESC').all() }));
    api.put('/dropship/products/:id', need, (req, res) => {
      const l = d().prepare('SELECT * FROM dropship_links WHERE product_id = ?').get(+req.params.id);
      if (!l) throw err(404, 'Not a dropshipped product');
      if (req.body.auto_price !== undefined) d().prepare('UPDATE dropship_links SET auto_price = ? WHERE id = ?').run(req.body.auto_price ? 1 : 0, l.id);
      if (req.body.markup_pct !== undefined) d().prepare('UPDATE dropship_links SET markup_pct = ? WHERE id = ?').run(Math.max(0, Math.min(+req.body.markup_pct || 0, 1000)), l.id);
      res.json({ link: d().prepare('SELECT * FROM dropship_links WHERE id = ?').get(l.id) });
    });
    api.post('/dropship/sync', need, wrap((req) => sync({ productId: req.body && req.body.product_id })));
    const hooks = { importProduct, byId, ready, providers: () => PROVIDERS, ctx: () => ctxFor(), tabs };
    custom.apiRoutes(api, need, hooks);
    custom.publicRoutes(app);
    api.get('/dropship/orders', need, (_req, res) => res.json({ orders: d().prepare('SELECT r.*, o.number FROM dropship_orders r JOIN orders o ON o.id = r.order_id ORDER BY r.id DESC LIMIT 300').all().map(rowOut) }));
    api.post('/dropship/orders/forward', need, wrap(async (req) => ({ results: await forward(+req.body.order_id, { provider: req.body.provider || null, mode: MODES[req.body.mode] ? req.body.mode : null }) })));
    api.post('/dropship/orders/:id/confirm', need, wrap(async (req) => ({ results: await confirm(+req.params.id) })));
    api.post('/dropship/orders/:id/ordered', need, wrap(async (req) => ({ results: await markOrdered(+req.params.id, req.body || {}) })));
    api.post('/dropship/orders/:id/refresh', need, wrap(async (req) => { const row = d().prepare('SELECT * FROM dropship_orders WHERE id = ?').get(+req.params.id); if (!row) throw err(404, 'Not found'); return { order: rowOut(await refreshOrder(row)) }; }));

    // a paid shop order: send its dropshipped lines on
    // with "after the payout" on, an order paid in crypto goes on only once the money is paid out to the bank (10 Dec 2026)
    const send = (id) => setImmediate(() => forward(id).catch((e) => console.error('[dropship]', e.message)));
    if (events) events.on('order:paid', (o) => {
      if (!o || !o.id) return;
      if (waitsForPayout(o) && !payoutDone(o.id)) return orderEvent(o.id, 'Dropshipping: ordered at the supplier once the crypto is paid out to your bank');
      send(o.id);
    });
    if (events) events.on('payment:payout', ({ orderId } = {}) => {
      const o = orderId && loadShopOrder(orderId);
      if (o && waitsForPayout(o) && ['paid', 'processing'].includes(o.status)) send(o.id);
    });
    // and in case the server restarted in between: paid crypto orders of the last two weeks that are paid out but not sent on yet
    const waiting = setInterval(() => {
      if (!settings().after_payout) return;
      try {
        for (const r of d().prepare("SELECT id FROM orders WHERE payment_provider = 'kraken' AND status IN ('paid', 'processing') AND paid_at > datetime('now', '-14 days') AND id NOT IN (SELECT order_id FROM dropship_orders)").all()) {
          if (payoutDone(r.id) && linesByProvider(loadShopOrder(r.id)).size) send(r.id);
        }
      } catch (e) { console.error('[dropship] payout check:', e.message); }
    }, 10 * 60e3);
    waiting.unref();

    // before an order is made: can each supplier ship to the customer's address? (Shopify: the store's countries and its
    // own shipping rates for the address; Printful: its countries and its shipping rates); refused with the supplier's
    // reason and the products it is about, so nobody pays for what cannot be delivered
    try { require('../shop').addCheckoutCheck(checkShipping); } catch (e) { console.error('[dropship] checkout check:', e.message); }
    // the checkout's countries: only where the cart's products can go; the answers asked in the background
    try { require('../shop').addShipFilter(shipFilter); } catch (e) { console.error('[dropship] ship filter:', e.message); }
    const crawl = setInterval(() => { shipCrawl().catch(() => {}); }, process.env.NODE_ENV === 'test' ? 3600e3 : 15e3);
    crawl.unref();

    // stock and prices every few hours
    // and the photos of variants imported before 10 Dec 2026, once (fixPhotos): a minute after the start, then with the
    // tick (at most once an hour) until every supplier answered
    const photos = () => fixPhotos().catch((e) => console.error('[dropship] variant photos:', e.message));
    const tick = setInterval(() => {
      const h = settings().sync_hours; const last = +db.getSetting('dropship_last_sync', 0) || 0;
      if (h > 0 && Date.now() - last > h * 3600e3) { db.setSetting('dropship_last_sync', Date.now()); sync().catch((e) => console.error('[dropship] sync', e.message)); }
      if (Date.now() - fixTried > 3600e3 && !db.getSetting(PHOTO_FIX, null)) photos();
    }, 10 * 60e3);
    tick.unref();
    const first = setTimeout(photos, process.env.NODE_ENV === 'test' ? 300 : 60e3);
    first.unref();

    if (!screens) return;
    screens.use((req, res, next) => (rbac.can(req.user, PERM) ? next() : res.screen('<div class="card"><p>No access</p></div>', { status: 403 })));
    screens.use(express.urlencoded({ extended: false, limit: '1mb' }));
    screens.get('/', async (req, res) => {
      const pv = String(req.query.provider || ''), q = String(req.query.q || '');
      try {
        if (pv) { const { p, c } = ready(pv); if (p.categories) req.categories = await p.categories(c, ctxFor()).catch(() => []); }
        if (pv && (q || req.query.category)) {
          const { p, c } = ready(pv);
          return searchScreen(req, res, { result: await p.search(c, { q, page: Math.max(1, +req.query.page || 1), category: String(req.query.category || '') }, ctxFor()) });
        }
        searchScreen(req, res);
      } catch (e) { searchScreen(req, res, { error: e.message }); }
    });
    screens.post('/import', async (req, res) => {
      try { const r = await importProduct({ provider: req.body.provider, id: req.body.id, variants: req.body.variants }, req.user.id); productsScreen(req, res, `Imported ${r.imported.length} product${r.imported.length === 1 ? '' : 's'} from ${r.supplier}: ${r.title}`); }
      catch (e) { searchScreen(req, res, { error: e.message }); }
    });
    screens.get('/products', (req, res) => productsScreen(req, res));
    custom.screenRoutes(screens, hooks);
    screens.post('/sync', async (req, res) => { const r = await sync(); productsScreen(req, res, r.busy ? 'An update is already running' : `Updated ${r.updated}${r.failed ? `, ${r.failed} failed` : ''}`); });
    screens.get('/orders', (req, res) => ordersScreen(req, res));
    screens.post('/orders/:id/:act', async (req, res) => {
      try {
        const row = d().prepare('SELECT * FROM dropship_orders WHERE id = ?').get(+req.params.id);
        if (!row) throw err(404, 'Not found');
        let r;
        if (req.params.act === 'confirm') r = await confirm(row.id);
        else if (req.params.act === 'draft') r = await forward(row.order_id, { provider: row.provider, mode: 'draft' });
        else if (req.params.act === 'refresh') r = [await refreshOrder(row)];
        else if (req.params.act === 'ordered') r = await markOrdered(row.id, req.body || {});
        else throw err(404, 'Unknown action');
        ordersScreen(req, res, (r && r[0] && r[0].message) || 'Done');
      } catch (e) { ordersScreen(req, res, e.message); }
    });
    screens.get('/settings', (req, res) => settingsScreen(req, res));
    screens.post('/settings', async (req, res) => {
      saveSettings(formToSettings(req.body || {}));
      if (req.body.test) { try { const { p, c } = ready(req.body.test); const r = await p.test(c, ctxFor()); return settingsScreen(req, res, `Saved. ${r.message}`); } catch (e) { return settingsScreen(req, res, 'Saved.', e.message); } }
      settingsScreen(req, res, 'Saved');
    });
    // AliExpress: sign in at AliExpress, which sends the owner back here with a code
    screens.get('/aliexpress/connect', (req, res) => {
      try {
        const { p, c } = ready('aliexpress');
        const state = crypto.randomBytes(16).toString('hex');
        db.setSetting('dropship_oauth_state', { state, at: Date.now(), user: req.user.id });
        const base = (config.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
        const url = p.authorizeUrl(c, `${base}/admin/screen/dropship/aliexpress/callback`, state);
        if (req.fromAdminApp) return res.screen(`<div class="card"><p><a class="btn btn-red" href="${esc(url)}" target="_top">Continue to AliExpress</a></p></div>`, { title: 'Connect AliExpress' });
        res.redirect(url);
      } catch (e) { settingsScreen(req, res, '', e.message); }
    });
    screens.get('/aliexpress/callback', async (req, res) => {
      const saved = db.getSetting('dropship_oauth_state', {}) || {};
      try {
        if (!req.query.code || !saved.state || saved.state !== req.query.state || Date.now() - saved.at > 15 * 60e3) throw err(400, 'This AliExpress link has expired or is not yours: connect again');
        db.setSetting('dropship_oauth_state', {});
        const { p, c } = ready('aliexpress');
        const r = await p.connect(c, String(req.query.code), ctxFor());
        settingsScreen(req, res, r.message);
      } catch (e) { settingsScreen(req, res, '', e.message); }
    });
  },

  // for the setup wizard: the suppliers and saving their settings
  providerInfo: () => PROVIDERS.map((p) => ({ id: p.id, name: p.name, help: p.help, fields: p.fields.map(({ name, label, secret, type, placeholder }) => ({ name, label, secret: !!secret, type: type || 'text', placeholder: placeholder || '' })) })),
  saveSettings,
  // for a site's own module (pepecoin.be: the shop's countries): is a supplier on with its keys, and where does it ship
  // to (its list of country codes; null: anywhere or unknown). Its settings and keys stay in here.
  supplier(id) {
    const p = byId(String(id || '')); if (!p) return null;
    const c = cfgFor(p.id), ready = Boolean(c && c.enabled && p.ready(c));
    return { id: p.id, name: p.name, ready, canShipList: typeof p.shipList === 'function', shipList: async () => (ready && p.shipList ? p.shipList(cfgFor(p.id)) : null) };
  },
  _test: { priceFor, settings, saveSettings, cfgFor, publicSettings, importProduct, variantOptions, variantPhotos, fixPhotos, sync, autoImport, checkShipping, forward, confirm, store, PROVIDERS },
};
