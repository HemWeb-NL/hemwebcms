'use strict';
/*
 * Webshop SEO (10 Dec 2026), for every site with the CMS's shop: pepecoin.be, Mo Pai Archive, customers' shops.
 *
 *   Product pages   a title and description of their own (name, price, site), the canonical address (a variant's
 *                   address and ?variant=/utm parameters point at the product), Open Graph / X product tags, JSON-LD
 *                   Product (or ProductGroup with its variants) with Offer, shipping details and the return policy
 *                   when the SEO settings give them, and a BreadcrumbList (Shop › Category › Product).
 *   Shop page       (a page with a products block with search and categories) the canonical address per category
 *                   (?cat=), a description per category, ItemList and BreadcrumbList; search results and thin or
 *                   empty categories are noindex.
 *   /shop-sitemap.xml  products (one address per product, its photos, translations as hreflang) and categories;
 *                   announced in robots.txt with the lines that keep crawlers out of accounts and search results.
 *   /shop-feed.xml  the product feed for Google Merchant Center (RSS 2.0, g: namespace).
 *   Admin           an SEO section in the product editor (own title, description, noindex, GTIN/MPN, condition),
 *                   the SEO settings card under Shop settings (public/admin/shop-seo-admin.js).
 *
 * The shop's own code calls in through a few small hooks (productPage, catalog, img, alt); extend() adds the
 * routes, the robots lines and the migration to the shop module. Reviews and ratings are never invented: the shop has
 * no product reviews, so there is no aggregateRating. Texts for customers never name payment services.
 */
const db = require('../../core/db');
const config = require('../../core/config');
const i18n = require('../../core/i18n');
const ui = require('../../core/ui-i18n');
const rbac = require('../../core/rbac');
const { esc } = require('../../core/security');

// Dutch for the texts of this file (English → Dutch); the CMS's dictionary for the rest
let NLX = {};
try { NLX = require('./i18n-shop-seo.nl.json'); } catch { /* none */ }
const T = (lang, s, ...a) => { let x = ui.norm(lang) === 'nl' ? (NLX[s] ?? ui.t('nl', s)) : s; for (const v of a) x = x.replace('{}', v); return x; };

// products with variants (./variants.js, when the shop has them)
let V = null;
try { V = require('./variants'); } catch { /* a shop without variants */ }

const shop = () => require('./index');
const money = (cents, currency) => require('../../core/blocks').helpers.money(cents, currency);
const xml = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ldJson = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
const strip = (h) => String(h || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
// at most n characters, cut at a word, with … when it was longer
function clip(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, Math.max(1, n - 1));
  const i = cut.lastIndexOf(' ');
  return (i > n * 0.6 ? cut.slice(0, i) : cut).replace(/[\s,.;:–-]+$/, '') + '…';
}

// ------------------------------------------------------------------ settings
const DEFAULTS = {
  structured_data: true,     // JSON-LD on product and shop pages
  social_tags: true,         // Open Graph / X product tags
  sitemap: true,             // /shop-sitemap.xml (and robots.txt)
  feed: true,                // /shop-feed.xml
  title_price: true,         // the price in a product page's title
  thin_category: 2,          // a category with fewer products is noindex (0: never)
  condition: 'new',          // new | refurbished | used
  brand: '',                 // for products without a brand of their own
  google_category: '',       // Google product category for the feed (id or "Apparel & Accessories > …")
  category_map: '',          // per shop category: "Hoodies = Apparel & Accessories > Clothing", one per line
  category_texts: '',        // a description per category: "Hoodies: Warm hoodies with …", one per line
  return_policy: '',         // '' (not given) | finite | unlimited | none
  return_days: 0,
  return_fees: 'free',       // free | customer
  return_method: 'mail',     // mail | store | kiosk
  handling_min: null, handling_max: null, transit_min: null, transit_max: null,   // working days
};
const settings = () => ({ ...DEFAULTS, ...(db.getSetting('shop_seo', {}) || {}) });
const intOrNull = (v, max = 365) => { if (v === '' || v === null || v === undefined) return null; const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : null; };
function saveSettings(b) {
  const cur = settings(), next = { ...cur };
  for (const k of ['structured_data', 'social_tags', 'sitemap', 'feed', 'title_price']) if (b[k] !== undefined) next[k] = !!b[k];
  if (b.thin_category !== undefined) next.thin_category = Math.max(0, Math.min(50, Math.round(+b.thin_category || 0)));
  if (b.condition !== undefined) next.condition = ['new', 'refurbished', 'used'].includes(b.condition) ? b.condition : 'new';
  for (const k of ['brand', 'google_category']) if (b[k] !== undefined) next[k] = String(b[k] || '').replace(/\s+/g, ' ').trim().slice(0, k === 'brand' ? 70 : 250);
  for (const k of ['category_map', 'category_texts']) if (b[k] !== undefined) next[k] = String(b[k] || '').replace(/\r/g, '').slice(0, 20000);
  if (b.return_policy !== undefined) next.return_policy = ['finite', 'unlimited', 'none'].includes(b.return_policy) ? b.return_policy : '';
  if (b.return_days !== undefined) next.return_days = intOrNull(b.return_days) || 0;
  if (b.return_fees !== undefined) next.return_fees = b.return_fees === 'customer' ? 'customer' : 'free';
  if (b.return_method !== undefined) next.return_method = ['mail', 'store', 'kiosk'].includes(b.return_method) ? b.return_method : 'mail';
  for (const k of ['handling_min', 'handling_max', 'transit_min', 'transit_max']) if (b[k] !== undefined) next[k] = intOrNull(b[k], 90);
  if (next.return_policy === 'finite' && !(next.return_days > 0)) throw Object.assign(new Error('Enter the number of days customers have to return a product'), { status: 400 });
  for (const [a, z] of [['handling_min', 'handling_max'], ['transit_min', 'transit_max']]) if (next[a] != null && next[z] != null && next[a] > next[z]) throw Object.assign(new Error('The minimum number of days cannot be more than the maximum'), { status: 400 });
  db.setSetting('shop_seo', next);
  return next;
}
// "Key = value" or "Key: value" lines → Map(lowercase key → value)
function lines(text, sep) {
  const m = new Map();
  for (const l of String(text || '').split('\n')) { const i = l.indexOf(sep); if (i > 0) { const k = l.slice(0, i).trim().toLowerCase(), v = l.slice(i + 1).trim(); if (k && v) m.set(k, v); } }
  return m;
}

const site = () => ({ name: 'HemWeb CMS', ...(db.getSetting('site', {}) || {}) });
const shopSettings = () => shop().settings();
const storefront = () => { try { return shopSettings().storefront !== false; } catch { return false; } };
// the site's public address (the shop's own first), else the address the request came in on
function origin(req) {
  const s = (() => { try { return shopSettings(); } catch { return {}; } })();
  const set = String(s.public_url || site().public_url || config.SITE_URL || '').replace(/\/$/, '');
  if (set) return set;
  if (req && req.get) return `${req.protocol}://${req.get('host')}`;
  return `http://localhost:${config.PORT}`;
}
const abs = (base, u) => (!u ? '' : /^https?:\/\//i.test(u) ? u : base + (String(u).startsWith('/') ? '' : '/') + u);

// ------------------------------------------------------------------ a product's own SEO fields
const MIGRATION = {
  id: 'shop_seo_001', version: '1.16.0', order: 17, description: 'Webshop SEO: a product’s own search title, description, noindex, GTIN, MPN and condition',
  up(d) {
    d.exec(`CREATE TABLE IF NOT EXISTS shop_product_seo (
      product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE, title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
      noindex INTEGER NOT NULL DEFAULT 0, gtin TEXT NOT NULL DEFAULT '', mpn TEXT NOT NULL DEFAULT '', condition TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  },
};
const hasTable = (name) => { try { return !!db.get().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name); } catch { return false; } };
const EMPTY = { title: '', description: '', noindex: false, gtin: '', mpn: '', condition: '' };
function seoOf(id) {
  if (!hasTable('shop_product_seo')) return { ...EMPTY };
  const r = db.get().prepare('SELECT * FROM shop_product_seo WHERE product_id = ?').get(+id);
  return r ? { title: r.title, description: r.description, noindex: !!r.noindex, gtin: r.gtin, mpn: r.mpn, condition: r.condition } : { ...EMPTY };
}
function seoMap() {
  const m = new Map();
  if (!hasTable('shop_product_seo')) return m;
  for (const r of db.get().prepare('SELECT * FROM shop_product_seo').all()) m.set(r.product_id, { title: r.title, description: r.description, noindex: !!r.noindex, gtin: r.gtin, mpn: r.mpn, condition: r.condition });
  return m;
}
// GTIN-8/12/13/14 with a valid check digit
function validGtin(g) {
  if (!/^(\d{8}|\d{12,14})$/.test(g)) return false;
  const d = g.split('').map(Number), check = d.pop();
  const sum = d.reverse().reduce((s, x, i) => s + x * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === check;
}
function cleanSeo(b) {
  if (!b || typeof b !== 'object') return null;
  const out = {
    title: String(b.title || '').replace(/\s+/g, ' ').trim().slice(0, 150),
    description: String(b.description || '').replace(/\s+/g, ' ').trim().slice(0, 400),
    noindex: !!b.noindex,
    gtin: String(b.gtin || '').replace(/[\s-]/g, ''),
    mpn: String(b.mpn || '').trim().slice(0, 70),
    condition: ['new', 'refurbished', 'used'].includes(b.condition) ? b.condition : '',
  };
  if (out.gtin && !validGtin(out.gtin)) throw Object.assign(new Error('Enter a valid GTIN (the 8, 12, 13 or 14 digits under the barcode)'), { status: 400 });
  return out;
}
function saveSeo(id, s) {
  if (!s) return;
  const empty = !s.title && !s.description && !s.noindex && !s.gtin && !s.mpn && !s.condition;
  if (empty) { db.get().prepare('DELETE FROM shop_product_seo WHERE product_id = ?').run(+id); return; }
  db.get().prepare(`INSERT INTO shop_product_seo (product_id, title, description, noindex, gtin, mpn, condition) VALUES (@id, @title, @description, @noindex, @gtin, @mpn, @condition)
    ON CONFLICT(product_id) DO UPDATE SET title=excluded.title, description=excluded.description, noindex=excluded.noindex, gtin=excluded.gtin, mpn=excluded.mpn, condition=excluded.condition, updated_at=datetime('now')`)
    .run({ id: +id, ...s, noindex: s.noindex ? 1 : 0 });
}

// ------------------------------------------------------------------ products, variants, photos
let cols = null;
const hasCol = (c) => { if (!cols) { try { cols = new Set(db.get().prepare('PRAGMA table_info(products)').all().map((r) => r.name)); } catch { return false; } } return cols.has(c); };
const readJson = (v, fb) => { if (v && typeof v === 'object') return v; try { const o = JSON.parse(v || ''); return o ?? fb; } catch { return fb; } };
const optionsOf = (p) => (V ? V.readOptions(p) : ((o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {}))(readJson(p.options, {})));
const imagesOf = (p) => (V ? V.readImages(p) : ((a) => (Array.isArray(a) ? a.filter((u) => typeof u === 'string' && u) : []))(readJson(p.images, [])));
const variantText = (o) => Object.values(o || {}).filter(Boolean).join(' / ');
function baseName(p) {
  if (V) return V.baseName(p);
  const name = String(p.name || ''), vt = variantText(optionsOf(p));
  if (!vt) return name;
  for (const sep of [' – ', ' - ', ' — ', ' / ', ', ', ' ']) if (name.toLowerCase().endsWith((sep + vt).toLowerCase())) return name.slice(0, name.length - sep.length - vt.length).trim() || name;
  return name;
}
// a product's name with its variant ("Pepe hoodie – Black / M"): the alt text of its photo, a feed item's title
function alt(p) {
  if (!p) return '';
  if (V) return V.lineName(p);
  const vt = variantText(optionsOf(p));
  return vt && !String(p.name || '').toLowerCase().includes(vt.toLowerCase()) ? `${p.name} – ${vt}` : String(p.name || '');
}
// the photos the dropshipping module keeps of a supplier's product
function supplierImages(id) {
  if (!hasTable('dropship_links')) return [];
  try { const r = db.get().prepare('SELECT images FROM dropship_links WHERE product_id = ?').get(+id); return r ? readJson(r.images, []).filter((u) => typeof u === 'string' && u) : []; } catch { return []; }
}
// p (a products row) → { base, product, variants (for sale), images, min, max, canonical (the variant whose address is the product's) }
function family(p) {
  const d = db.get();
  const rows = hasCol('group_key') && p.group_key ? d.prepare('SELECT * FROM products WHERE group_key = ? AND (active = 1 OR id = ?) ORDER BY sort, id').all(p.group_key, p.id) : [p];
  const variants = rows.length ? rows : [p];
  const active = variants.filter((v) => v.active || v.id === p.id);
  const images = [];
  const add = (u) => { if (u && !images.includes(u)) images.push(u); };
  add(p.image); imagesOf(p).forEach(add);
  for (const v of variants) { add(v.image); imagesOf(v).forEach(add); }
  supplierImages(p.id).forEach(add);
  const prices = active.map((v) => v.price_cents);
  const canonical = variants.find((v) => v.active) || p;
  return { base: baseName(p), product: p, variants: active, images: images.slice(0, 24), min: Math.min(...prices), max: Math.max(...prices), canonical };
}

// ------------------------------------------------------------------ addresses
// product pages per language (/<lang>/product/<slug>) when the shop has them and the site has several languages
const langRoutes = () => { try { const f = shop().features; return i18n.multi() && Array.isArray(f) && f.includes('product-lang'); } catch { return false; } };
const productPath = (slug, lang) => (lang && langRoutes() ? `/${lang}/product/${slug}` : `/product/${slug}`);
// the shop page of a language: a published page with a products block, one with search and categories first
function shopPage(lang) {
  try {
    const rows = db.get().prepare(`SELECT id, lang, title, meta_title, published FROM pages WHERE status = 'published' AND published LIKE '%"type":"products"%' ORDER BY sort, id`).all();
    const filters = (r) => /"filters":\s*true/.test(r.published || '');
    const homes = (() => { try { return i18n.homeIds(); } catch { return new Set(); } })();
    const score = (r) => (filters(r) ? 4 : 0) + (homes.has(r.id) ? 0 : 1);
    const best = rows.filter((r) => !i18n.multi() || i18n.langOf(r) === lang).sort((a, b) => score(b) - score(a))[0];
    const href = best && require('../pages').pathOf(best.id);
    return href ? { id: best.id, href, title: best.meta_title || best.title, filters: filters(best) } : null;
  } catch { return null; }
}
const catPath = (sp, cat) => (sp && sp.filters && cat ? `${sp.href}?cat=${encodeURIComponent(cat)}` : '');

// ------------------------------------------------------------------ images
const dimsStmt = () => db.get().prepare('SELECT width, height, alt FROM media WHERE filename = ?');
function imageInfo(src) {
  const m = /^\/uploads\/([^/?#]+)$/.exec(String(src || ''));
  if (!m) return null;
  try { const r = dimsStmt().get(decodeURIComponent(m[1])); return r && r.width && r.height ? { width: r.width, height: r.height, alt: r.alt || '' } : null; } catch { return null; }
}
// an <img> with its size (no layout shift) and lazy loading, or eager with high priority for the first photo of a page
function img(src, altText, { eager = false, attrs = '' } = {}) {
  if (!src) return '';
  const safe = require('../../core/security').safeUrl(src);
  const info = imageInfo(src);
  const size = info ? ` width="${info.width}" height="${info.height}"` : '';
  return `<img src="${esc(safe)}" alt="${esc(altText)}"${size}${eager ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async"${attrs ? ' ' + attrs : ''}>`;
}

// ------------------------------------------------------------------ structured data parts
const AVAIL = (p) => (p.stock === 0 ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock');
const CONDITION = { new: 'https://schema.org/NewCondition', refurbished: 'https://schema.org/RefurbishedCondition', used: 'https://schema.org/UsedCondition' };
function countries(limit) {
  try { const s = shopSettings(); return shop().countryList(s).slice(0, limit); } catch { return ['NL']; }
}
// the cost of shipping one product to the door: free above the free-shipping amount
function shipCents(priceCents) {
  const s = shopSettings();
  const free = +s.free_shipping_from_cents || 0;
  return free > 0 && priceCents >= free ? 0 : Math.max(0, +s.shipping_cents || 0);
}
function shippingDetails(priceCents, currency, s = settings()) {
  if (s.handling_min == null || s.handling_max == null || s.transit_min == null || s.transit_max == null) return undefined;
  const rate = shipCents(priceCents);
  const q = (a, z) => ({ '@type': 'QuantitativeValue', minValue: a, maxValue: z, unitCode: 'DAY' });
  return countries(10).map((c) => ({ '@type': 'OfferShippingDetails',
    shippingRate: { '@type': 'MonetaryAmount', value: +(rate / 100).toFixed(2), currency },
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: c },
    deliveryTime: { '@type': 'ShippingDeliveryTime', handlingTime: q(s.handling_min, s.handling_max), transitTime: q(s.transit_min, s.transit_max) } }));
}
function returnPolicy(s = settings()) {
  if (!s.return_policy || (s.return_policy === 'finite' && !(s.return_days > 0))) return undefined;
  const list = countries(50);
  const p = { '@type': 'MerchantReturnPolicy', applicableCountry: list.length === 1 ? list[0] : list };
  if (s.return_policy === 'none') return { ...p, returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted' };
  p.returnPolicyCategory = s.return_policy === 'unlimited' ? 'https://schema.org/MerchantReturnUnlimitedWindow' : 'https://schema.org/MerchantReturnFiniteReturnWindow';
  if (s.return_policy === 'finite') p.merchantReturnDays = s.return_days;
  p.returnMethod = { mail: 'https://schema.org/ReturnByMail', store: 'https://schema.org/ReturnInStore', kiosk: 'https://schema.org/ReturnAtKiosk' }[s.return_method] || 'https://schema.org/ReturnByMail';
  p.returnFees = s.return_fees === 'customer' ? 'https://schema.org/ReturnFeesCustomerResponsibility' : 'https://schema.org/FreeReturn';
  return p;
}
const brandOf = (p, s = settings()) => String(p.brand || s.brand || '').trim();

// one offer: price, stock, condition, the seller, shipping and returns
function offer(x, { url, currency, own, s, seller }) {
  const o = { '@type': 'Offer', url, priceCurrency: currency, price: (x.price_cents / 100).toFixed(2), availability: AVAIL(x),
    itemCondition: CONDITION[own.condition || s.condition] || CONDITION.new, seller };
  if (x.compare_cents > x.price_cents) o.priceSpecification = { '@type': 'UnitPriceSpecification', priceType: 'https://schema.org/StrikethroughPrice', price: (x.compare_cents / 100).toFixed(2), priceCurrency: currency };
  const ship = shippingDetails(x.price_cents, currency, s);
  if (ship) o.shippingDetails = ship;
  const ret = returnPolicy(s);
  if (ret) o.hasMerchantReturnPolicy = ret;
  return o;
}

// ------------------------------------------------------------------ hook: the product page
/**
 * productPage(req, p, { lang, fam }) → { title, description, noindex, url, alt, extra } for render.custom (extra: canonical,
 * meta (Open Graph / X tags), head (JSON-LD, hreflang)):
 *   render.custom(req, res, { title: S.title, description: S.description, noindex: S.noindex, html, extra: S.extra })
 * fam: the product's family from ./variants.js (optional; worked out here otherwise).
 */
function productPage(req, p, { lang, fam, path: catTrail = null } = {}) {
  const s = settings(), st = site(), shopS = shopSettings();
  lang = lang || i18n.fromPath(req.path) || i18n.defaultLang();
  const base = origin(req);
  const F = family(p);
  // a product in the page's language (./translate.js): its variants' names too
  if (p._lang) { try { F.variants = require('./translate').localize(F.variants, p._lang); } catch { /* as they are */ } }
  if (fam && Array.isArray(fam.images) && fam.images.length) F.images = [...new Set([...fam.images, ...F.images])].slice(0, 24);
  const currency = shopS.currency || 'EUR';
  const canonLang = langRoutes() ? lang : null;
  const path = productPath(F.canonical.slug, canonLang);
  const url = base + path;
  const own = (() => { const a = seoOf(p.id); if (a.title || a.description || a.noindex || a.gtin || a.mpn || a.condition || F.canonical.id === p.id) return a; return seoOf(F.canonical.id); })();
  // the search title and description in the page's language, where they were translated
  if (p._seo) { if (p._seo.title) own.title = p._seo.title; if (p._seo.description) own.description = p._seo.description; }
  const many = F.variants.length > 1;
  const priceText = many && F.min !== F.max ? T(lang, 'from {}', money(F.min, currency)) : money(F.min, currency);
  const soldOut = F.variants.every((v) => v.stock === 0);
  const name = F.base;
  const title = own.title || (s.title_price && F.min > 0 ? `${name} – ${priceText}` : name);
  const text = p.summary || strip(p.description);
  const tail = `${priceText}${soldOut ? ' · ' + T(lang, 'Sold out') : ''} · ${st.name}`;
  const body = text ? clip(text, Math.max(60, 158 - tail.length - 2)) : '';
  const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);   // the tail starts a sentence after the text ("… print. From € 24,95")
  const description = own.description || (body ? `${body}${/[.!?…]$/.test(body) ? ' ' : '. '}${cap(tail)}` : `${name} – ${tail}`);
  const images = F.images.map((u) => abs(base, u));
  const head = [];
  if (langRoutes()) {
    for (const l of i18n.languages()) head.push(`<link rel="alternate" hreflang="${esc(l)}" href="${esc(base + productPath(F.canonical.slug, l))}">`);
    head.push(`<link rel="alternate" hreflang="x-default" href="${esc(base + productPath(F.canonical.slug, i18n.defaultLang()))}">`);
  }
  // the tags for shared links: they take the place of a theme's own (render.js, extra.meta)
  let meta = null;
  if (s.social_tags) {
    const info = imageInfo(F.images[0]);
    meta = { 'og:type': 'product', 'og:title': name, 'og:description': description, 'og:url': url, 'og:site_name': st.name,
      'og:image': images[0], 'og:image:width': info && info.width, 'og:image:height': info && info.height, 'og:image:alt': images[0] ? alt(p) : '',
      'product:price:amount': (F.min / 100).toFixed(2), 'product:price:currency': currency, 'product:availability': soldOut ? 'out of stock' : 'in stock',
      'product:condition': own.condition || s.condition, 'product:brand': brandOf(p, s), 'twitter:card': images[0] ? 'summary_large_image' : 'summary' };
  }
  if (s.structured_data) {
    const seller = { '@type': 'Organization', name: st.name, url: base };
    const desc = clip(strip(p.description) || p.summary || name, 5000);
    const brand = brandOf(p, s) ? { '@type': 'Brand', name: brandOf(p, s) } : undefined;
    const ids = (o) => { const x = {}; if (o.gtin) x.gtin = o.gtin; if (o.mpn) x.mpn = o.mpn; return x; };
    let ld;
    if (many) {
      const opts = F.variants.map(optionsOf);
      // (15 Dec 2026) only what Google takes for variesBy (size, color, material, pattern): a phone case's Model is left
      // out there (each variant's name still says it, "Pepecoin iPhone Case – Glossy / iPhone 11"), as is a "size" that
      // is a phone
      const dev = (v) => !!(V && V.isDevice && V.isDevice(v));
      const optOf = (o, k) => (o[k] != null && o[k] !== '' && !(k === 'Size' && dev(o[k])) ? String(o[k]) : undefined);
      const varies = [];
      if (opts.some((o) => optOf(o, 'Size'))) varies.push('https://schema.org/size');
      if (opts.some((o) => optOf(o, 'Colour'))) varies.push('https://schema.org/color');
      if (opts.some((o) => optOf(o, 'Material'))) varies.push('https://schema.org/material');
      if (opts.some((o) => optOf(o, 'Pattern'))) varies.push('https://schema.org/pattern');
      const map = seoMap();
      ld = { '@context': 'https://schema.org', '@type': 'ProductGroup', '@id': url + '#product', name, description: desc, url, brand, category: p.category || undefined,
        productGroupID: String(p.group_key || F.canonical.id), variesBy: varies.length ? varies : undefined, image: images.length ? images.slice(0, 10) : undefined,
        hasVariant: F.variants.slice(0, 100).map((v, i) => {
          const o = opts[i], vown = map.get(v.id) || EMPTY;
          return { '@type': 'Product', sku: String(v.id), name: alt(v), image: (v.image ? [abs(base, v.image), ...imagesOf(v).map((u) => abs(base, u))] : images.slice(0, 1)).slice(0, 10), ...ids(vown), size: optOf(o, 'Size'), color: optOf(o, 'Colour'), material: optOf(o, 'Material'), pattern: optOf(o, 'Pattern'),
            offers: offer(v, { url: `${url}?variant=${v.id}`, currency, own: vown.condition ? vown : own, s, seller }) };
        }) };
    } else {
      ld = { '@context': 'https://schema.org', '@type': 'Product', '@id': url + '#product', name, description: desc, url, sku: String(p.id), ...ids(own),
        image: images.length ? images.slice(0, 10) : undefined, brand, category: p.category || undefined, offers: offer(p, { url, currency, own, s, seller }) };
    }
    head.push(ldJson(ld));
    // Shop › Category › Product
    const sp = shopPage(lang);
    const crumbs = [];
    if (sp) crumbs.push({ name: sp.title, item: base + sp.href });
    else crumbs.push({ name: st.name, item: base + i18n.homeHref(lang) });
    // Shop › Clothing › Hoodies › Product (the category tree, 15 Dec 2026)
    const trail = Array.isArray(catTrail) && catTrail.length ? catTrail : p.category ? [{ category: p.category, label: p.category }] : [];
    for (const c of trail) if (catPath(sp, c.category)) crumbs.push({ name: c.label || c.category, item: base + catPath(sp, c.category) });
    crumbs.push({ name, item: url });
    head.push(ldJson({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.item })) }));
  }
  return { title, description, noindex: !!own.noindex, url, alt: alt(p), image: images[0] || '',
    extra: { canonical: url, ...(meta ? { meta } : {}), head: head.filter(Boolean).join('\n'), ogType: 'product', image: F.images[0] || '', og: { type: 'product', image: images[0] || '' } } };
}

// ------------------------------------------------------------------ hook: the products block on the shop page
/**
 * catalog(ctx, { d, list, cats, fcat, fq }) from the products block (with search and categories, d.filters): the
 * page's canonical address (its category, without sorting or tracking parameters), noindex for search results and
 * thin or unknown categories, a description per category, ItemList and BreadcrumbList. Once per page.
 */
function catalog(ctx, { d, list, cats, fcat, fq, path = [] }) {
  if (!ctx || ctx.edit || !ctx.extra || !d || !d.filters || ctx.extra.shopCatalog) return;
  ctx.extra.shopCatalog = true;
  const s = settings(), lang = ctx.lang || i18n.defaultLang(), st = site();
  const base = origin(ctx.req);
  const cat = fcat ? (cats || []).find((c) => String(c.category).toLowerCase() === String(fcat).toLowerCase()) : null;
  const head = [];
  if (fq) { ctx.extra.noindex = true; return; }   // search results: not for search engines
  if (fcat && (!cat || (s.thin_category > 0 && cat.n < s.thin_category))) ctx.extra.noindex = true;
  const pagePath = ctx.path || '/';
  const url = base + pagePath + (cat ? `?cat=${encodeURIComponent(cat.category)}` : '');
  if (!ctx.extra.noindex) ctx.extra.canonical = url;   // a page kept out of search engines points nowhere else
  const currency = (() => { try { return shopSettings().currency || 'EUR'; } catch { return 'EUR'; } })();
  if (cat) {
    const own = lines(s.category_texts, ':').get(String(cat.category).toLowerCase());
    const min = list.length ? Math.min(...list.map((p) => p.price_cents)) : 0;
    ctx.extra.metaDescription = own || (list.length ? T(lang, '{}: {} products at {}, from {}.', cat.label || cat.category, list.length, st.name, money(min, currency)) : '');
  }
  if (s.structured_data && list.length) {
    // one address per card, as the page lists them: a product with variants once, or with colour cards on
    // (15 Dec 2026) once per colour, with that colour chosen (?colour=; the product page's canonical address stays)
    const seen = new Set(), items = [];
    for (const p of list) {
      // (15 Dec 2026) every option that makes its own product likewise (?colour=Glossy&model=iPhone%2011: rows()'s card_query)
      const q = p.card_query != null ? p.card_query : p.card_colour ? '?colour=' + encodeURIComponent(p.card_colour) : '';
      const key = ((hasCol('group_key') && p.group_key) || 'id:' + p.id) + (q ? '\u001f' + q.toLowerCase() : '');
      if (seen.has(key)) continue;
      seen.add(key);
      const F = !(hasCol('group_key') && p.group_key) ? { canonical: p } : family(p);
      items.push(base + productPath(F.canonical.slug, langRoutes() ? lang : null) + q);
      if (items.length >= 50) break;
    }
    head.push(ldJson({ '@context': 'https://schema.org', '@type': 'ItemList', itemListElement: items.map((u, i) => ({ '@type': 'ListItem', position: i + 1, url: u })) }));
    const crumbs = [];
    const home = ctx.page && st.home_page_id && +ctx.page.id === +st.home_page_id;
    crumbs.push({ name: st.name, item: base + i18n.homeHref(lang) });
    if (ctx.page && !home) crumbs.push({ name: ctx.page.meta_title || ctx.page.title, item: base + pagePath });
    // a category under a parent: Shop › Clothing › Hoodies
    if (cat) {
      for (const c of (Array.isArray(path) ? path : []).slice(0, -1)) crumbs.push({ name: c.label || c.category, item: base + pagePath + `?cat=${encodeURIComponent(c.category)}` });
      crumbs.push({ name: cat.label || cat.category, item: url });
    }
    if (crumbs.length > 1) head.push(ldJson({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.item })) }));
  }
  ctx.extra.head = (ctx.extra.head || '') + head.join('\n');
}

// ------------------------------------------------------------------ /shop-sitemap.xml
// the <url> entries of products and categories (also in the search module's /sitemap.xml)
function sitemapUrls(base) {
  const s = settings();
  const d = db.get();
  const rows = d.prepare('SELECT * FROM products WHERE active = 1 ORDER BY sort, id').all();
  const own = seoMap();
  const groups = new Map();
  for (const p of rows) { const k = (hasCol('group_key') && p.group_key) || 'id:' + p.id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
  const langs = langRoutes() ? i18n.languages() : [null];
  const urls = [];
  for (const list of groups.values()) {
    const first = list[0];
    if ((own.get(first.id) || {}).noindex) continue;
    const F = family(first);
    const lastmod = list.map((p) => String(p.updated_at || '').slice(0, 10)).sort().pop();
    const imgs = F.images.slice(0, 10).map((u) => `<image:image><image:loc>${xml(abs(base, u))}</image:loc></image:image>`).join('');
    const alts = langs.length > 1 ? langs.map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${xml(base + productPath(first.slug, l))}"/>`).join('') + `<xhtml:link rel="alternate" hreflang="x-default" href="${xml(base + productPath(first.slug, i18n.defaultLang()))}"/>` : '';
    for (const l of langs) urls.push(`<url><loc>${xml(base + productPath(first.slug, l))}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}${alts}${imgs}</url>`);
  }
  // categories on the shop page of every language; a parent with the products of the categories under it (15 Dec 2026)
  const counts = new Map();
  const under = new Map();   // category → the categories it covers (itself and those under it)
  try { for (const n of require('./categories').tree(d).flat) { const names = require('./categories').namesUnder(n.category).map((x) => x.toLowerCase()); for (const x of names) { if (!under.has(x)) under.set(x, new Set()); under.get(x).add(n.category); } } } catch { /* a flat list */ }
  // a category's products as the shop counts them: with colour cards on (15 Dec 2026) every colour of a product, and
  // every value of each option that makes its own product (a phone case per phone)
  const split = (() => { try { return require('./catalog').splitOn(); } catch { return []; } })();
  const cardKey = (p) => {
    const g = (hasCol('group_key') && p.group_key) || 'id:' + p.id;
    if (!split.length || !p.group_key) return g;
    const o = optionsOf(p);
    return g + split.map((x) => '\u001f' + String(x.keys.map((k) => o[k]).find((v) => v != null && v !== '') || '').trim().toLowerCase()).join('');
  };
  for (const p of rows) {
    const c = String(p.category || '').trim();
    if (!c) continue;
    for (const name of under.get(c.toLowerCase()) || [c]) {
      const k = name.toLowerCase();
      const cur = counts.get(k) || { name, keys: new Set(), lastmod: '' };
      cur.keys.add(cardKey(p));
      const lm = String(p.updated_at || '').slice(0, 10);
      if (lm > cur.lastmod) cur.lastmod = lm;
      counts.set(k, cur);
    }
  }
  const pagesBy = new Map();
  for (const l of i18n.multi() ? i18n.languages() : [i18n.defaultLang()]) { const sp = shopPage(l); if (sp && sp.filters) pagesBy.set(l, sp); }
  const distinct = [...new Map([...pagesBy].map(([l, sp]) => [sp.id, [l, sp]])).values()];
  for (const c of counts.values()) {
    const n = c.keys.size;
    if (s.thin_category > 0 && n < s.thin_category) continue;
    const alts = distinct.length > 1 ? distinct.map(([l, sp]) => `<xhtml:link rel="alternate" hreflang="${l}" href="${xml(base + catPath(sp, c.name))}"/>`).join('') : '';
    for (const [, sp] of distinct) urls.push(`<url><loc>${xml(base + catPath(sp, c.name))}</loc>${c.lastmod ? `<lastmod>${c.lastmod}</lastmod>` : ''}${alts}</url>`);
  }
  return [...new Set(urls)];
}
function sitemapXml(base) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${sitemapUrls(base).join('\n')}\n</urlset>\n`;
}

// ------------------------------------------------------------------ /shop-feed.xml (Google Merchant Center)
// → { xml, items, skipped: { image, price } }
function feed(base) {
  const s = settings(), shopS = shopSettings(), st = site();
  const currency = shopS.currency || 'EUR';
  const d = db.get();
  const rows = d.prepare('SELECT * FROM products WHERE active = 1 ORDER BY sort, id').all();
  const own = seoMap();
  const gcat = lines(s.category_map, '=');
  const ctry = countries(50);
  const items = [], skipped = { image: 0, price: 0 };
  const fams = new Map();
  const money2 = (c) => `${(c / 100).toFixed(2)} ${currency}`;
  for (const p of rows) {
    const o = own.get(p.id) || EMPTY;
    const key = (hasCol('group_key') && p.group_key) || '';
    if (!fams.has(key || 'id:' + p.id)) fams.set(key || 'id:' + p.id, family(p));
    const F = fams.get(key || 'id:' + p.id);
    const famOwn = own.get(F.canonical.id) || EMPTY;
    if (o.noindex || famOwn.noindex) continue;
    if (!(p.price_cents > 0)) { skipped.price++; continue; }
    const pics = [p.image, ...imagesOf(p), ...F.images].filter(Boolean);
    const images = [...new Set(pics)].map((u) => abs(base, u));
    if (!images.length) { skipped.image++; continue; }
    const many = F.variants.length > 1;
    const link = base + productPath(F.canonical.slug, langRoutes() ? i18n.defaultLang() : null) + (many ? `?variant=${p.id}` : '');
    const opts = optionsOf(p);
    const brand = brandOf(p, s);
    const g = [];
    const add = (k, v) => { if (v !== undefined && v !== null && v !== '') g.push(`<g:${k}>${xml(v)}</g:${k}>`); };
    add('id', String(p.id));
    g.push(`<title>${xml(clip(alt(p), 150))}</title>`);
    g.push(`<description>${xml(clip(strip(p.description) || p.summary || p.name, 5000))}</description>`);
    g.push(`<link>${xml(link)}</link>`);
    add('image_link', images[0]);
    for (const u of images.slice(1, 11)) add('additional_image_link', u);
    add('availability', p.stock === 0 ? 'out_of_stock' : 'in_stock');
    if (p.compare_cents > p.price_cents) { add('price', money2(p.compare_cents)); add('sale_price', money2(p.price_cents)); }
    else add('price', money2(p.price_cents));
    add('brand', brand);
    add('gtin', o.gtin);
    add('mpn', o.mpn);
    if (!o.gtin && !o.mpn) add('identifier_exists', 'no');
    add('condition', o.condition || s.condition || 'new');
    add('google_product_category', (p.category && gcat.get(String(p.category).toLowerCase())) || s.google_category);
    add('product_type', p.category);
    if (many) { add('item_group_id', key); add('size', opts.Size); add('color', opts.Colour); }
    if (p.weight_grams) add('shipping_weight', `${p.weight_grams} g`);
    const rate = shipCents(p.price_cents);
    for (const c of ctry) g.push(`<g:shipping><g:country>${xml(c)}</g:country><g:price>${xml(money2(rate))}</g:price></g:shipping>`);
    items.push(`<item>\n  ${g.join('\n  ')}\n</item>`);
  }
  const out = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n<channel>\n<title>${xml(st.name)}</title>\n<link>${xml(base + '/')}</link>\n<description>${xml(st.tagline || st.name)}</description>\n${items.join('\n')}\n</channel>\n</rss>\n`;
  return { xml: out, items: items.length, skipped };
}

// ------------------------------------------------------------------ robots.txt
function robots() {
  if (!storefront()) return [];
  const out = ['Disallow: /account$', 'Disallow: /account?', 'Disallow: /account/', 'Disallow: /*?q=', 'Disallow: /*&q='];
  const s = settings();
  const set = (() => { try { return String(shopSettings().public_url || site().public_url || config.SITE_URL || '').replace(/\/$/, ''); } catch { return ''; } })();
  if (s.sitemap && set) out.push(`Sitemap: ${set}/shop-sitemap.xml`);
  return out;
}
// the search module's /sitemap.xml takes the shop's entries (sitemapUrls) while the shop's sitemap is on
const ownsProducts = () => storefront() && settings().sitemap !== false;

// ------------------------------------------------------------------ routes
function routes({ app, api, gate }) {
  const off = () => !storefront();
  app.get('/shop-sitemap.xml', gate, (req, res, next) => {
    if (off() || !settings().sitemap) return next();
    res.type('application/xml').set('Cache-Control', 'public, max-age=600').send(sitemapXml(origin(req)));
  });
  app.get('/shop-feed.xml', gate, (req, res, next) => {
    if (off() || !settings().feed) return next();
    res.type('application/xml').set({ 'Cache-Control': 'public, max-age=900', 'X-Robots-Tag': 'noindex' }).send(feed(origin(req)).xml);
  });

  // the product's SEO fields ride along with the product: { …, seo: { title, description, noindex, gtin, mpn, condition } }
  // in POST/PUT /shop/products(/:id), and every product the admin gets has them
  api.use('/shop/products', (req, res, next) => {
    if (!req.user || !rbac.can(req.user, 'shop.products') && !rbac.can(req.user, 'shop.orders')) return next();
    let incoming = null;
    if (req.body && typeof req.body === 'object' && 'seo' in req.body) {
      if (['POST', 'PUT'].includes(req.method) && rbac.can(req.user, 'shop.products')) { try { incoming = cleanSeo(req.body.seo); } catch (e) { return next(e); } }
      delete req.body.seo;
    }
    const json = res.json.bind(res);
    res.json = (body) => {
      try {
        if (res.statusCode < 400 && body && typeof body === 'object') {
          if (body.product && body.product.id) { if (incoming) saveSeo(body.product.id, incoming); body.product.seo = seoOf(body.product.id); }
          if (Array.isArray(body.products)) { const m = seoMap(); for (const p of body.products) if (p && p.id) p.seo = m.get(p.id) || { ...EMPTY }; }
        }
      } catch (e) { console.error('[shop seo] ' + e.message); }
      return json(body);
    };
    next();
  });

  const view = (req) => {
    const base = origin(req), f = (() => { try { return feed(base); } catch { return { items: 0, skipped: { image: 0, price: 0 } }; } })();
    return { settings: settings(), feed_url: base + '/shop-feed.xml', sitemap_url: base + '/shop-sitemap.xml', feed: { items: f.items, skipped: f.skipped },
      public: !!String(shopSettings().public_url || site().public_url || config.SITE_URL || '').trim() };
  };
  api.get('/shop/seo/settings', gate, rbac.requirePerm('shop.settings'), (req, res) => res.json(view(req)));
  api.put('/shop/seo/settings', gate, rbac.requirePerm('shop.settings'), (req, res, next) => {
    try { saveSettings(req.body || {}); res.json(view(req)); } catch (e) { next(e); }
  });
  // what the product editor's search preview needs, and the Dutch for the SEO screens
  api.get('/shop/seo/meta', gate, rbac.requirePerm('shop.products', 'shop.settings'), (req, res) => {
    const s = settings(), st = site();
    res.json({ site: st.name, base: origin(req), title_price: s.title_price, currency: shopSettings().currency || 'EUR', lang_routes: langRoutes(), lang: i18n.defaultLang(), nl: NLX });
  });
}

// ------------------------------------------------------------------ the shop module gets the routes, robots lines and the table
function extend(mod) {
  if (mod.__seo) return mod;
  mod.__seo = true;
  mod.migrations = [...(mod.migrations || []), MIGRATION];
  const robotsBefore = mod.robots;
  mod.robots = () => [...(typeof robotsBefore === 'function' ? robotsBefore() || [] : []), ...robots()];
  const setup = mod.setup;
  mod.setup = function (ctx) { routes(ctx); return setup.call(this, ctx); };
  return mod;
}

module.exports = { extend, productPage, catalog, img, alt, imageInfo, settings, saveSettings, sitemapXml, sitemapUrls, feed, robots, ownsProducts, seoOf, cleanSeo, validGtin, family, productPath, shopPage, clip, T, DEFAULTS };
