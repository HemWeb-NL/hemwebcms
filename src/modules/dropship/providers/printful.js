'use strict';
// Printful (api.printful.com, API v1): print on demand. You design products in Printful (a "Manual order / API" store:
// hoodies, t-shirts, mugs, stickers, pins, caps …); they are listed here and imported with their mockups, a category
// and the description of the Printful product they are printed on. A private token (developers.printful.com → Your
// tokens) goes in "Authorization: Bearer"; an account-level token also needs the store id (X-PF-Store-Id).
//   catalog      every product of the store as { id, title, category } ("import new products by themselves")
//   shipping     the countries Printful ships to (GET /countries) and its shipping rates (POST /shipping/rates) for an
//                address or, in the background, a sample address per country; a sync variant is asked by the
//                catalogue variant behind it (GET /store/variants/{id} → variant_id, kept)
//   orders       created as a draft (confirm=false; you confirm in Printful or here) or confirmed at once (charged to
//                the card or credit on your Printful account); external_id is the shop order, so a retry finds it
// Calls are spaced (Printful allows 120 a minute); a 429 stops the background questions for a while.
const { request, cents, list, text, httpsUrl, SupplierError } = require('./common');
const V = require('../../shop/variants');   // a phone case's Size named Model (15 Dec 2026)

const BASE = 'https://api.printful.com';
const NAME = 'Printful';
const DAY = 864e5;
const STATES = new Set(['US', 'CA', 'AU', 'JP']);        // where Printful uses state codes
const NEEDS_STATE = new Set(['US', 'CA', 'AU']);         // where an address needs one
const isTest = () => process.env.NODE_ENV === 'test';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// one call every half second at most (not in tests)
let nextAt = 0;
async function pace(gap = 500) {
  if (isTest()) return;
  const now = Date.now(), at = Math.max(now, nextAt);
  nextAt = at + gap;
  if (at > now) await sleep(at - now);
}
const headers = (cfg) => ({ Authorization: `Bearer ${cfg.api_key}`, ...(cfg.store_id ? { 'X-PF-Store-Id': String(cfg.store_id).trim() } : {}) });
async function raw(cfg, path, opts = {}) {
  await pace();
  try { return await request(NAME, BASE + path, { ...opts, headers: { ...headers(cfg), ...(opts.headers || {}) } }); }
  catch (e) { if (e.providerStatus === 404 || e.providerStatus === 429) e.status = e.providerStatus; throw e; }
}
const pf = (cfg, path, opts) => raw(cfg, path, opts).then((r) => (r && r.result !== undefined ? r.result : r));
const fresh = (map, key, ms) => { const h = map.get(key); return h && Date.now() - h.at < ms ? h : null; };

// ------------------------------------------------------------------ the Printful catalogue
// the production cost of a catalogue variant (cached for a day), when the catalogue product does not list it
const costs = new Map();
async function cost(cfg, variantId) {
  const hit = fresh(costs, variantId, DAY);
  if (hit) return hit.c;
  const r = await pf(cfg, `/products/variant/${encodeURIComponent(variantId)}`).catch(() => null);
  const c = { cents: cents(r && r.variant && r.variant.price), currency: (r && ((r.variant && r.variant.currency) || (r.product && r.product.currency))) || 'USD' };
  costs.set(variantId, { at: Date.now(), c });
  return c;
}
// a catalogue product (what a design is printed on: type, title, description, its variants with their prices), a day
const catProducts = new Map();
async function catalogProduct(cfg, id) {
  if (!id) return null;
  const hit = fresh(catProducts, String(id), DAY);
  if (hit) return hit.v;
  let v = null;
  try { const r = await pf(cfg, `/products/${encodeURIComponent(id)}`); if (r && r.product) v = { product: r.product, variants: list(r.variants) }; }
  catch (e) { if (e.status === 429) throw e; }
  catProducts.set(String(id), { at: v ? Date.now() : Date.now() - DAY + 600e3, v });   // not found: asked again in 10 minutes
  return v;
}
// the titles of Printful's catalogue categories (main_category_id → "Men's T-shirts", "Mugs" …), a day
let catTitles = { at: 0, map: new Map() };
async function categoryTitles(cfg) {
  if (Date.now() - catTitles.at < DAY) return catTitles.map;
  try {
    const r = await pf(cfg, '/categories');
    const all = Array.isArray(r) ? r : list(r && r.categories);
    catTitles = { at: Date.now(), map: new Map(all.filter((c) => c && c.id).map((c) => [+c.id, text(c.title, 80)])) };
  } catch { catTitles = { at: Date.now() - DAY + 3600e3, map: catTitles.map }; }
  return catTitles.map;
}

// ------------------------------------------------------------------ shop categories
// a readable shop category from the Printful product type (first match wins: kids' clothes go under Kids, a long
// sleeve shirt under Long sleeves before T-shirts …); the names are the shop categories products are imported into
const CATEGORIES = [
  ['Kids', /\b(kids?|youth|toddlers?|baby|babies|infants?|onesies?|bodysuits?|children'?s?)\b/i],
  ['Hoodies & sweatshirts', /hoodie|hooded|sweatshirt|crew ?neck|zip[- ]?up|pullover|fleece/i],
  ['Tank tops', /\btanks?\b|tank ?tops?|racerback|muscle shirt/i],
  ['Long sleeves', /long[- ]?sleeve/i],
  ['T-shirts', /t-?shirts?|\btees?\b|\bpolos?\b|crop tops?|\bshirts?\b|\bjerseys?\b/i],
  ['Beanies', /beanie|knit (?:hat|cap)|pom[- ]?pom/i],
  ['Caps & hats', /\bcaps?\b|\bhats?\b|snapback|trucker|visor|headwear/i],
  ['Mugs', /\bmugs?\b/i],
  ['Bottles & tumblers', /bottle|tumbler|flask|drinkware|\bglass(?:es)?\b|can cooler|koozie/i],
  ['Stickers', /sticker|decal/i],
  ['Pins & badges', /\bpins?\b|badges?|pin ?buttons?|button pins?/i],
  ['Phone cases', /phone|iphone|samsung|galaxy|pixel/i],
  ['Accessories', /backpack|fanny|duffle|drawstring|laptop|wallet|bandana|face mask|scarf|keychain|airpods|jewel|necklace|bracelet/i],
  ['Tote bags', /\btotes?\b|\bbags?\b/i],
  ['Socks', /\bsocks?\b/i],
  ['Posters & prints', /poster|canvas|framed|wall art|art prints?|photo paper|metal prints?|giclee|matte paper/i],
  ['Home & living', /pillow|cushion|blanket|towel|apron|candle|coaster|mouse ?pad|desk mat|puzzle|ornament|\brugs?\b|doormat|placemat|notebook|journal|postcard|greeting|\bcards?\b|magnet|\bflags?\b|\bhome\b|living|kitchen/i],
  ['Clothing', /jacket|windbreaker|bomber|\bvests?\b|jogger|sweatpants|pants|leggings|shorts|skirt|dress|swim|bikini|underwear|briefs|robe|apparel|clothing|wear\b/i],
];
const FALLBACK = 'Accessories';
const categoryFrom = (s) => { for (const [name, re] of CATEGORIES) if (re.test(String(s || ''))) return name; return ''; };
// the catalogue product first (its type, title and catalogue category), else the names in the store
function categoryOf(cp, catTitle, names) {
  // the title without its " | Bella + Canvas 3001" (a brand named Canvas is no poster)
  const main = cp ? [cp.type_name, String(cp.type || '').replace(/[-_]+/g, ' '), String(cp.title || '').split('|')[0], catTitle].filter(Boolean).join(' · ') : '';
  return categoryFrom(main) || categoryFrom(names) || FALLBACK;
}
// Printful's plain-text description → a few paragraphs and a list ("• 100% cotton"), at most about 1500 characters
function describe(s) {
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let t = String(s || '').replace(/\r/g, '').replace(/<[^>]*>/g, ' ').trim();
  if (!t) return '';
  if (t.length > 1500) { t = t.slice(0, 1500); const cut = Math.max(t.lastIndexOf('\n'), t.lastIndexOf('. ')); t = cut > 600 ? t.slice(0, cut + 1) : t + '…'; }
  const out = [];
  for (const block of t.split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).filter(Boolean);
    let ul = [];
    const flush = () => { if (ul.length) out.push(`<ul>${ul.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`); ul = []; };
    let para = [];
    for (const l of lines) {
      const m = /^(?:[•·*\-–]\s*)(.+)$/.exec(l);
      if (m) { if (para.length) { out.push(`<p>${esc(para.join(' '))}</p>`); para = []; } ul.push(m[1]); }
      else { flush(); para.push(l); }
    }
    flush();
    if (para.length) out.push(`<p>${esc(para.join(' '))}</p>`);
  }
  return out.join('\n');
}

// ------------------------------------------------------------------ sync variant → catalogue variant
// the shop keeps the sync variant (what is ordered); shipping rates need the catalogue variant behind it. Kept in
// memory and in the settings (dropship_printful_variants), so it survives a restart; else asked once.
const VKEY = 'dropship_printful_variants';
const vmap = new Map();
const dbm = () => { try { return require('../../../core/db'); } catch { return null; } };
function rememberVariant(syncId, catId) {
  const k = String(syncId || ''), id = +catId;
  if (!k || !id || vmap.get(k) === id) return;
  vmap.set(k, id);
  try {
    const db = dbm(), all = { ...(db.getSetting(VKEY, {}) || {}) };
    if (all[k] === id) return;
    all[k] = id;
    const keys = Object.keys(all);
    for (const old of keys.slice(0, Math.max(0, keys.length - 5000))) delete all[old];
    db.setSetting(VKEY, all);
  } catch { /* only in memory */ }
}
async function catalogVariant(cfg, syncId) {
  const k = String(syncId || '');
  if (!k) return null;
  if (vmap.has(k)) return vmap.get(k);
  try { const all = dbm().getSetting(VKEY, {}) || {}; if (+all[k]) { vmap.set(k, +all[k]); return +all[k]; } } catch { /* ask Printful */ }
  const r = await pf(cfg, `/store/variants/${encodeURIComponent(k)}`);
  const id = +(r && (r.variant_id || (r.product && r.product.variant_id)));
  if (id) rememberVariant(k, id);
  return id || null;
}

// the store product's category (one look at the product and its catalogue product; kept for a week)
const spCats = new Map();
async function categoryFor(cfg, sp) {
  const hit = fresh(spCats, String(sp.id), 7 * DAY);
  if (hit) return hit.v;
  let r = null;
  try { r = await pf(cfg, `/store/products/${encodeURIComponent(sp.id)}`); } catch (e) { if (e.status === 429) throw e; }
  const svs = list(r && r.sync_variants);
  for (const v of svs) rememberVariant(v.id, v.variant_id);
  const sv = svs[0], pid = sv && sv.product && sv.product.product_id;
  const cp = pid ? await catalogProduct(cfg, pid) : null;
  const titles = cp ? await categoryTitles(cfg) : new Map();
  const v = categoryOf(cp && cp.product, cp && titles.get(+cp.product.main_category_id), `${sp.name || ''} ${(sv && sv.product && sv.product.name) || ''}`);
  if (r) spCats.set(String(sp.id), { at: Date.now(), v });
  return v;
}

// ------------------------------------------------------------------ countries and addresses
// the countries Printful ships to, with their states (GET /countries), a day; null when unknown
let countriesCache = { at: 0, v: null };
async function countries(cfg) {
  if (Date.now() - countriesCache.at < DAY) return countriesCache.v;
  try {
    const r = await pf(cfg, '/countries');
    // the documentation's example swaps code and name: take whichever is a two-letter code
    const all = list(r).map((c) => {
      const code = [c && c.code, c && c.name].map((x) => String(x || '').trim()).find((x) => /^[A-Z]{2}$/.test(x));
      return code ? { code, states: list(c.states).map((s) => ({ code: text(s.code, 10), name: text(s.name, 80) })) } : null;
    }).filter(Boolean);
    countriesCache = { at: Date.now(), v: all.length ? all : countriesCache.v };
  } catch { countriesCache = { at: Date.now() - DAY + 600e3, v: countriesCache.v }; }   // asked again in 10 minutes
  return countriesCache.v;
}
// the state code Printful wants (US, CA, AU, JP): the region as a code, or its name looked up
async function stateCode(cfg, cc, region) {
  const reg = String(region || '').trim();
  if (!STATES.has(cc) || !reg) return '';
  const c = ((await countries(cfg).catch(() => null)) || []).find((x) => x.code === cc);
  const hit = c && c.states.find((s) => s.code.toUpperCase() === reg.toUpperCase() || s.name.toLowerCase() === reg.toLowerCase());
  return hit ? hit.code : reg.toUpperCase().slice(0, 10);
}
function recipientOf(a, cc, st) {
  return { address1: text(a.street, 100) || undefined, address2: text(a.address2, 100) || undefined, city: text(a.city, 100) || undefined, country_code: cc, state_code: st || undefined, zip: text(a.postal_code, 20) || undefined };
}
// a sample address of a country for the background questions: its example postal code and first state
function sample(cc) {
  let f = null;
  try { f = require('../../shop/address-formats').format(cc); } catch { f = null; }
  const st = STATES.has(cc) && f && Array.isArray(f.regions) && f.regions[0] ? f.regions[0][0] : '';
  return { country_code: cc, ...(st ? { state_code: st } : {}), ...(f && f.example ? { zip: f.example } : {}) };
}
// a refused address in Printful's words → { ok: false, reason: 'country' } or { ok: false, field, message }; null when
// Printful could not be asked (no answer, a bad token, too many questions) or the refusal is not about the address
function refusal(e) {
  const st = e && e.providerStatus;
  if (!st || st === 401 || st === 403 || st === 404 || st === 429 || st >= 500) return null;
  const msg = text(String(e.message || '').replace(/^Printful:\s*/, ''), 200);
  if (/\bstate\b|province/i.test(msg)) return { ok: false, field: 'region', message: msg };
  if (/\bzip\b|postal|post ?code/i.test(msg)) return { ok: false, field: 'postal_code', message: msg };
  if (/\bcity\b/i.test(msg)) return { ok: false, field: 'city', message: msg };
  if (/countr/i.test(msg) || (/recipient|ship/i.test(msg) && /not (?:available|supported|possible)|can(?:not|'t)|unable|restricted|does not/i.test(msg))) return { ok: false, reason: 'country', message: msg };
  if (/address/i.test(msg)) return { ok: false, field: 'street', message: msg };
  return null;
}
const rates = (cfg, recipient, items) => pf(cfg, '/shipping/rates', { method: 'POST', json: { recipient, items } });

// the shop order as Printful's external_id: unique per order (its number and id), at most 32 characters
function externalId(order) {
  const num = String(order.number || '').replace(/[^A-Za-z0-9_-]/g, '');
  const tail = order.id ? `-${order.id}` : '';
  return ((num.slice(0, 32 - tail.length) + tail).replace(/^-/, '') || `order${Date.now()}`).slice(0, 32);
}

module.exports = {
  id: 'printful', name: NAME, currency: 'USD', site: 'https://www.printful.com',
  help: 'Make a private token at developers.printful.com → Your tokens (Printful → Settings → API) for your store, with the scopes orders (read and write) and sync_products (read), and paste it here; a token for your whole account also needs the store id. Design the products in your Printful store first; here you import them into the shop with their mockups and a category (T-shirts, Hoodies & sweatshirts, Mugs, Stickers …). Tick "Import new products by themselves" to keep the whole store in your shop. Before a customer pays, Printful is asked whether it ships to the address; with products of another supplier in the same cart, the checkout only offers the countries both ship to, and each supplier gets its own order.',
  fields: [
    { name: 'api_key', label: 'Private token', secret: true },
    { name: 'store_id', label: 'Store id (only for an account-level token)' },
    { name: 'auto_import', label: 'Import new products by themselves and hide the ones the store stops selling', type: 'checkbox' },
  ],
  ready: (cfg) => Boolean(cfg.api_key),
  CATEGORIES: CATEGORIES.map(([name]) => name),
  categoryOf,
  async test(cfg) { const s = await pf(cfg, '/stores').catch(() => pf(cfg, '/store')); const st = list(s)[0] || s || {}; return { message: `Connected to Printful${st.name ? ` (store ${st.name})` : ''}` }; },

  async search(cfg, { q, page = 1 }) {
    const r = await raw(cfg, '/store/products', { query: { search: q || undefined, limit: 20, offset: (Math.max(1, +page) - 1) * 20 } });
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    const items = list(r && r.result).filter((p) => !p.is_ignored && words.every((w) => String(p.name).toLowerCase().includes(w))).map((p) => ({ id: String(p.id), title: text(p.name, 150), image: httpsUrl(p.thumbnail_url), cost_cents: null, currency: 'USD' }));
    const total = r && r.paging ? +r.paging.total : items.length;
    return { items, page: +page, more: total > Math.max(1, +page) * 20, note: items.length ? undefined : 'Printful lists the products you designed in your Printful store; create them there first.' };
  },

  // every product of the store, 100 at a time (for "import new products by themselves"): [{ id, title, category }]
  async catalog(cfg) {
    const out = [];
    for (let offset = 0, n = 0; n < 50; n++) {
      const r = await raw(cfg, '/store/products', { query: { limit: 100, offset } });
      const got = list(r && r.result);
      for (const p of got) if (p && p.id && !p.is_ignored) out.push({ id: String(p.id), title: text(p.name, 150), category: await categoryFor(cfg, p) });
      offset += got.length;
      const total = r && r.paging && Number.isFinite(+r.paging.total) ? +r.paging.total : null;
      if (!got.length || (total !== null ? offset >= total : got.length < 100)) break;
    }
    return out;
  },

  async product(cfg, id) {
    let r;
    try { r = await pf(cfg, `/store/products/${encodeURIComponent(id)}`); }
    catch (e) { if (e.status === 404) throw new SupplierError(`${NAME}: product ${id} not found`, 404); throw e; }
    if (!r || !r.sync_product) throw new SupplierError(`${NAME}: product ${id} not found`, 404);
    const sp = r.sync_product, svs = list(r.sync_variants).filter((v) => !v.is_ignored);
    // the catalogue products behind the variants (usually one): their prices, description and type
    const cps = new Map();
    for (const v of svs) {
      rememberVariant(v.id, v.variant_id);
      const pid = v.product && v.product.product_id;
      if (pid && !cps.has(String(pid))) cps.set(String(pid), await catalogProduct(cfg, pid));
    }
    const first = [...cps.values()].find(Boolean) || null;
    let currency = (first && first.product.currency) || '';
    const variants = [];
    for (const v of svs) {
      const cp = cps.get(String(v.product && v.product.product_id));
      const cv = cp && cp.variants.find((x) => +x.id === +v.variant_id);
      let c = cv ? cents(cv.price) : null;
      if (c === null) { const x = await cost(cfg, v.variant_id); c = x.cents; currency = currency || x.currency; }
      const preview = list(v.files).find((f) => f.type === 'preview') || list(v.files)[0];
      variants.push({ id: String(v.id), sku: text(v.sku, 80), name: text(v.name, 150).replace(new RegExp('^' + String(sp.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[-/]\\s*'), ''), cost_cents: c, retail_cents: cents(v.retail_price),
        stock: v.availability_status && v.availability_status !== 'active' ? 0 : null, image: httpsUrl(preview && preview.preview_url) || httpsUrl(v.product && v.product.image),
        // its colour's own code for the swatch on the shop's cards ('#1c2541', 15 Dec 2026)
        color_code: /^#?[0-9a-f]{6}$/i.test(String((cv && cv.color_code) || v.color_code || '')) ? '#' + String((cv && cv.color_code) || v.color_code).replace('#', '').toLowerCase() : '',
        // its colour and size as Printful names them (10 Dec 2026), when it does
        options: Object.fromEntries([['Colour', v.color || (cv && cv.color)], ['Size', v.size || (cv && cv.size)]].filter(([, x]) => x).map(([k, x]) => [k, text(x, 60)])) });
    }
    // a phone case's sizes are the phones it fits (Size "iPhone 11"): its Model (15 Dec 2026), for Printful's type
    // PHONE-CASE or when every size is a phone
    const named = V.modelOptions(variants.map((v) => v.options), { type: first ? [first.product.type, first.product.type_name, first.product.title] : [], title: sp.name });
    variants.forEach((v, i) => { v.options = named[i]; });
    // the mockups of every variant (each colour), the store's thumbnail first
    const mockups = svs.flatMap((v) => list(v.files).filter((f) => f.type === 'preview').map((f) => httpsUrl(f.preview_url)));
    const images = [...new Set([httpsUrl(sp.thumbnail_url), ...mockups, ...variants.map((v) => v.image)].filter(Boolean))].slice(0, 10);
    const titles = first ? await categoryTitles(cfg).catch(() => new Map()) : new Map();
    const category = categoryOf(first && first.product, first && titles.get(+first.product.main_category_id), `${sp.name || ''} ${(svs[0] && svs[0].product && svs[0].product.name) || ''}`);
    spCats.set(String(sp.id), { at: Date.now(), v: category });
    // type: what the catalogue product is ("Hoodie · Unisex Heavy Blend Hoodie", "HOODIE"), for the shop's category tree
    const type = first ? [[first.product.type_name, String(first.product.title || '').split('|')[0].trim()].filter(Boolean).join(' · '), String(first.product.type || '')].filter(Boolean) : [];
    return { id: String(sp.id), title: text(sp.name, 150), type, description: describe(first && first.product.description), images, category, currency: currency || 'USD', url: '', variants };
  },

  // the countries Printful ships to (null: unknown)
  async shipList(cfg) { const c = await countries(cfg); return c ? c.map((x) => x.code) : null; },
  // can a product (one sync variant) be shipped to each of these countries? Printful's rates for a sample address, one
  // country at a time, spaced: [{ country, ok: true | false | null (Printful did not answer) }]
  async shipProbe(cfg, { variant_id, countries: want = [] }) {
    const none = (l) => l.map((cc) => ({ country: cc, ok: null }));
    let vid;
    try { vid = await catalogVariant(cfg, variant_id); } catch (e) { return e.status === 404 ? [] : none(want); }
    if (!vid) return [];
    const listed = await module.exports.shipList(cfg).catch(() => null);
    const out = [];
    for (let i = 0; i < want.length; i++) {
      const cc = String(want[i]).toUpperCase();
      if (listed && !listed.includes(cc)) { out.push({ country: cc, ok: false }); continue; }
      if (i) await sleep(isTest() ? 0 : 1000);
      try { out.push({ country: cc, ok: list(await rates(cfg, sample(cc), [{ variant_id: vid, quantity: 1 }])).length > 0 }); }
      catch (e) {
        if (e.providerStatus === 429) { out.push(...none(want.slice(i))); break; }   // too many questions: the rest later
        const ref = refusal(e);
        // refused for the country itself, or only for the sample address (the country is fine)
        out.push({ country: cc, ok: ref ? ref.reason !== 'country' : null });
      }
    }
    return out;
  },
  // before payment: does Printful ship these variants to this address? Its countries, then its shipping rates for the
  // address. Printful that cannot be asked (no answer, a bad token) does not block the order: { ok: true, unchecked: true }
  async checkShipping(cfg, { address = {}, lines = [] }) {
    const cc = String(address.country || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(cc)) return { ok: true, unchecked: true };
    const listed = await module.exports.shipList(cfg).catch(() => null);
    if (listed && !listed.includes(cc)) return { ok: false, reason: 'country' };
    const st = await stateCode(cfg, cc, address.region);
    if (NEEDS_STATE.has(cc) && !st) return { ok: false, field: 'region', message: 'choose your state or province' };
    if (!lines.length) return { ok: true };
    const items = [];
    try {
      for (const l of lines) {
        const vid = await catalogVariant(cfg, l.variant_id);
        if (!vid) return { ok: true, unchecked: true };
        items.push({ variant_id: vid, quantity: Math.max(1, +l.qty || 1) });
      }
    } catch { return { ok: true, unchecked: true }; }
    let r;
    try { r = await rates(cfg, recipientOf(address, cc, st), items); }
    catch (e) { return refusal(e) || { ok: true, unchecked: true }; }
    const got = list(r).map((x) => ({ name: text(x.name, 80), cents: cents(x.rate), currency: x.currency || 'USD' })).filter((x) => Number.isFinite(x.cents));
    if (!got.length) return { ok: false, reason: 'country' };
    return { ok: true, rates: got };
  },

  async createOrder(cfg, { order, lines, auto }) {
    const c = order.customer || {}, cc = String(c.country || 'NL').toUpperCase();
    const st = await stateCode(cfg, cc, c.region);
    if (NEEDS_STATE.has(cc) && !st) throw new SupplierError(`${NAME}: the address has no state or province, which Printful needs for ${cc}`);
    const ext = externalId(order);
    const body = { external_id: ext,
      recipient: { name: c.name || '', company: c.company || undefined, address1: c.street || '', address2: c.address2 || '', city: c.city || '', state_code: st || undefined, country_code: cc, zip: c.postal_code || '', email: c.email || '', phone: c.phone || '' },
      items: lines.map((l) => ({ sync_variant_id: +l.variant_id, quantity: l.qty })) };
    let o;
    try { o = await pf(cfg, '/orders', { method: 'POST', query: { confirm: auto ? 'true' : 'false' }, json: body }); }
    catch (e) {
      if (!/external.?id|already exist/i.test(e.message)) throw e;
      // sent before (a retry after a timeout): that order, confirmed now when it should be
      o = await pf(cfg, `/orders/@${encodeURIComponent(ext)}`);
      if (auto && o && o.id && o.status === 'draft') { await pf(cfg, `/orders/${encodeURIComponent(o.id)}/confirm`, { method: 'POST' }); o.status = 'pending'; }
    }
    if (!o || !o.id) throw new SupplierError(`${NAME}: the order was not created`);
    const draft = o.status ? o.status === 'draft' : !auto;
    return { supplier_order_id: String(o.id), status: draft ? 'draft' : 'confirmed', data: { external_id: ext }, message: `Printful order ${o.id}${draft ? ' saved as a draft: confirm it here or in Printful' : ' confirmed: it goes into production'}` };
  },
  async confirmOrder(cfg, id) { await pf(cfg, `/orders/${encodeURIComponent(id)}/confirm`, { method: 'POST' }); return { status: 'confirmed', message: `Printful order ${id} confirmed: it goes into production` }; },
  async orderStatus(cfg, id) {
    const o = await pf(cfg, `/orders/${encodeURIComponent(id)}`);
    return { status: text(o && o.status, 40), confirmed: !!o && !['draft', 'failed', 'canceled', 'cancelled'].includes(String(o.status)), tracking: list(o && o.shipments).map((s) => ({ carrier: text(s.carrier || s.service, 60), code: text(s.tracking_number, 80), url: httpsUrl(s.tracking_url) })).filter((t) => t.code || t.url) };
  },
  _test: { describe, categoryFrom, externalId, refusal, reset() { costs.clear(); catProducts.clear(); spCats.clear(); vmap.clear(); catTitles = { at: 0, map: new Map() }; countriesCache = { at: 0, v: null }; } },
};
