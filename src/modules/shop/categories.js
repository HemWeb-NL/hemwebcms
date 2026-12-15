'use strict';
/*
 * Shop categories as a tree (15 Dec 2026): Clothing › Hoodies, T-shirts …; Accessories › Mugs, Stickers …; Home › Pillows,
 * Posters & prints …, for every site with the CMS's shop (pepecoin.be's merch first).
 *
 *   Storage     products.category stays the product's category by its name (so every existing reader keeps working:
 *               the volume discount, the feed, the search, a site's own code); the table shop_categories holds the
 *               tree: a name (unique, any case), an optional parent, an order, the default tree's key ('hoodies') and
 *               the name per language ({ "nl": "Kleding", "en": "Clothing" }). Every category a product uses has a row
 *               (made when the product is saved). products.category_manual: the owner chose the product's category
 *               by hand, so nothing moves it by itself.
 *   Shop pages  a parent shows its children's products too (?cat=Clothing), the menu shows parents with their children
 *               (a panel per parent, also on phones), breadcrumbs Shop › Clothing › Hoodies, SEO and the search follow.
 *   Import      the dropshipping import puts a supplier product in a leaf of the default tree from the supplier's
 *               product type and name (Printful "HOODIE", Shopify product_type …), making that category and its parent
 *               when missing. Setting shop_categories.auto (on by default) switches that off.
 *   Sorting     sortProducts(): products in a supplier's flat category (as imported before) or without one go into the
 *               tree, once by itself after the update (supplier products only) and from the admin's button (also the
 *               owner's products without a category). Idempotent; never a product whose category was chosen by hand.
 *
 * Admin API (shop.products) under /admin/api/shop/categories: GET (the tree), POST (new), PUT /:id (rename, move,
 * order, names), POST /:id/move ({ dir: 'up' | 'down' }), DELETE /:id, POST /sort-products, POST /defaults,
 * GET/PUT /settings ({ auto }).
 */
const db = require('../../core/db');
const rbac = require('../../core/rbac');

const err = (status, message) => Object.assign(new Error(message), { status });
const FAM = "CASE WHEN group_key = '' OR group_key IS NULL THEN 'p' || id ELSE 'g' || group_key END";
const lc = (s) => String(s == null ? '' : s).trim().toLowerCase();
const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 80);

// ------------------------------------------------------------------ the default tree
// names in the languages the CMS's sites use most; a site in another language gets the English ones
const N = (en, nl, de, fr, es) => ({ en, nl, de, fr, es });
const DEFAULT_TREE = [
  { key: 'clothing', names: N('Clothing', 'Kleding', 'Kleidung', 'Vêtements', 'Ropa'), children: [
    { key: 'tshirts', names: N('T-shirts', 'T-shirts', 'T-Shirts', 'T-shirts', 'Camisetas') },
    { key: 'long-sleeves', names: N('Long sleeves', 'Longsleeves', 'Langarmshirts', 'Manches longues', 'Manga larga') },
    { key: 'tank-tops', names: N('Tank tops', 'Tanktops', 'Tanktops', 'Débardeurs', 'Camisetas de tirantes') },
    { key: 'hoodies', names: N('Hoodies', 'Hoodies', 'Hoodies', 'Sweats à capuche', 'Sudaderas con capucha') },
    { key: 'sweatshirts', names: N('Sweatshirts & jumpers', 'Sweaters & truien', 'Sweatshirts & Pullover', 'Sweats & pulls', 'Sudaderas y jerséis') },
    { key: 'jackets', names: N('Jackets', 'Jassen', 'Jacken', 'Vestes', 'Chaquetas') },
    { key: 'bottoms', names: N('Trousers & shorts', 'Broeken & shorts', 'Hosen & Shorts', 'Pantalons & shorts', 'Pantalones y shorts') },
    { key: 'hats', names: N('Hats & caps', 'Petten & hoeden', 'Caps & Hüte', 'Casquettes & chapeaux', 'Gorras y sombreros') },
    { key: 'beanies', names: N('Beanies', 'Mutsen', 'Beanies', 'Bonnets', 'Gorros') },
    { key: 'socks', names: N('Socks', 'Sokken', 'Socken', 'Chaussettes', 'Calcetines') },
    { key: 'kids', names: N('Kids', 'Kinderen', 'Kinder', 'Enfants', 'Niños') },
  ] },
  { key: 'accessories', names: N('Accessories', 'Accessoires', 'Accessoires', 'Accessoires', 'Accesorios'), children: [
    { key: 'mugs', names: N('Mugs', 'Mokken', 'Tassen', 'Mugs', 'Tazas') },
    { key: 'drinkware', names: N('Bottles & tumblers', 'Flessen & bekers', 'Flaschen & Becher', 'Bouteilles & gobelets', 'Botellas y vasos') },
    { key: 'stickers', names: N('Stickers', 'Stickers', 'Sticker', 'Autocollants', 'Pegatinas') },
    { key: 'phone-cases', names: N('Phone cases', 'Telefoonhoesjes', 'Handyhüllen', 'Coques de téléphone', 'Fundas de móvil') },
    { key: 'bags', names: N('Bags', 'Tassen', 'Taschen', 'Sacs', 'Bolsas') },
    { key: 'pins', names: N('Pins & badges', 'Pins & buttons', 'Pins & Buttons', 'Pins & badges', 'Pins y chapas') },
    { key: 'jewellery', names: N('Jewellery', 'Sieraden', 'Schmuck', 'Bijoux', 'Joyería') },
  ] },
  { key: 'home', names: N('Home & living', 'Wonen', 'Wohnen', 'Maison', 'Hogar'), children: [
    { key: 'pillows', names: N('Pillows', 'Kussens', 'Kissen', 'Coussins', 'Cojines') },
    { key: 'posters', names: N('Posters & prints', 'Posters & prints', 'Poster & Drucke', 'Affiches & tirages', 'Pósteres y láminas') },
    { key: 'blankets', names: N('Blankets & towels', 'Dekens & handdoeken', 'Decken & Handtücher', 'Couvertures & serviettes', 'Mantas y toallas') },
    { key: 'desk', names: N('Mouse pads & desk mats', 'Muismatten & bureaumatten', 'Mauspads & Schreibtischunterlagen', 'Tapis de souris', 'Alfombrillas') },
    { key: 'stationery', names: N('Notebooks & cards', 'Notitieboeken & kaarten', 'Notizbücher & Karten', 'Carnets & cartes', 'Cuadernos y tarjetas') },
    { key: 'home-decor', names: N('Home decor', 'Woondecoratie', 'Wohndeko', 'Décoration', 'Decoración') },
  ] },
];
const KEYS = new Map();
DEFAULT_TREE.forEach((p, i) => { KEYS.set(p.key, { ...p, parent: null, sort: i * 100 }); (p.children || []).forEach((c, j) => KEYS.set(c.key, { ...c, parent: p.key, sort: j })); });

// what the supplier's product type or name says → a key of the default tree. In order: the first match wins (kids'
// clothes go under Kids, a hoodie before "shirt", a long sleeve before T-shirts). The parents last, for what fits no leaf.
const RULES = [
  ['kids', /\b(kids?|youth|toddlers?|baby|babies|infants?|onesies?|bodysuits?|children'?s?)\b/i],
  ['hoodies', /hoodie|hooded|\bhoody\b/i],
  ['sweatshirts', /sweatshirt|crew ?neck|\bpullover|jumper|sweater|fleece|\bsweats?\b(?! ?pants)/i],
  ['tank-tops', /\btanks?\b|tank ?tops?|racerback|muscle shirt/i],
  ['long-sleeves', /long[- ]?sleeve/i],
  ['jackets', /jacket|windbreaker|bomber|\bcoats?\b|\bvests?\b|\bparkas?\b/i],
  ['tshirts', /t-?shirts?|\btees?\b|\bpolos?\b|crop tops?|\bshirts?\b|\bjerseys?\b/i],
  ['bottoms', /jogger|sweat ?pants|\bpants\b|trousers|leggings|\bshorts\b|\bskirts?\b/i],
  ['socks', /\bsocks?\b/i],
  ['beanies', /beanie|knit (?:hat|cap)|pom[- ]?pom/i],
  ['hats', /\bcaps?\b|\bhats?\b|snapback|trucker|visor|headwear|bucket hat/i],
  ['mugs', /\bmugs?\b/i],
  ['drinkware', /bottle|tumbler|flask|drinkware|\bglass(?:es)?\b|can cooler|koozie/i],
  ['stickers', /sticker|decal/i],
  ['pins', /\bpins?\b|\bbadges?\b|pin ?buttons?|button pins?/i],
  ['phone-cases', /phone|iphone|samsung|galaxy|pixel|airpods/i],
  ['bags', /\btotes?\b|\bbags?\b|backpack|fanny|duffle|drawstring/i],
  ['jewellery', /jewel|necklace|bracelet|earring|pendant/i],
  ['pillows', /pillow|cushion/i],
  ['posters', /poster|canvas|framed|wall art|art prints?|photo paper|metal prints?|giclee|matte paper/i],
  ['blankets', /blanket|towel|\bthrows?\b/i],
  ['desk', /mouse ?pad|desk ?mat|gaming pad/i],
  ['stationery', /notebook|journal|postcard|greeting|\bcards?\b|stationery/i],
  ['home-decor', /candle|coaster|ornament|magnet|puzzle|apron|\brugs?\b|doormat|placemat|\bflags?\b|\bclocks?\b|home ?decor/i],
  ['clothing', /apparel|clothing|\bwear\b|dress|swim|bikini|underwear|briefs|\brobes?\b/i],
  ['accessories', /accessor|keychain|key ?ring|bandana|face mask|scarf|wallet|laptop|sleeve case/i],
  ['home', /\bhome\b|living|kitchen|\bwall\b/i],
];
// supplier product types (Printful's catalogue "type", Shopify's product_type, CJ's category …) as one token
const TYPES = {
  'T-SHIRT': 'tshirts', TSHIRT: 'tshirts', TSHIRTS: 'tshirts', TEE: 'tshirts', HOODIE: 'hoodies', HOODIES: 'hoodies', SWEATSHIRT: 'sweatshirts', 'TANK-TOP': 'tank-tops',
  'LONG-SLEEVE': 'long-sleeves', JACKET: 'jackets', HAT: 'hats', CAP: 'hats', EMBROIDERY: 'hats', BEANIE: 'beanies', KNITWEAR: 'beanies', SOCKS: 'socks', LEGGINGS: 'bottoms',
  MUG: 'mugs', BOTTLE: 'drinkware', TUMBLER: 'drinkware', STICKER: 'stickers', BUTTON: 'pins', PIN: 'pins', 'PHONE-CASE': 'phone-cases', PHONECASE: 'phone-cases',
  TOTE: 'bags', BAG: 'bags', BACKPACK: 'bags', 'FANNY-PACK': 'bags', JEWELRY: 'jewellery', PILLOW: 'pillows', CUSHION: 'pillows', POSTER: 'posters', 'FRAMED-POSTER': 'posters',
  CANVAS: 'posters', BLANKET: 'blankets', TOWEL: 'blankets', MOUSEPAD: 'desk', 'MOUSE-PAD': 'desk', NOTEBOOK: 'stationery', POSTCARD: 'stationery', ORNAMENT: 'home-decor',
};
// the categories the importers used to give (one flat list): the products still in one of these may be sorted into the tree
const LEGACY = new Set(['kids', 'hoodies & sweatshirts', 'tank tops', 'long sleeves', 't-shirts', 'beanies', 'caps & hats', 'mugs', 'bottles & tumblers', 'stickers',
  'pins & badges', 'phone cases', 'accessories', 'tote bags', 'socks', 'posters & prints', 'home & living', 'clothing', 'other']);

/**
 * classify(parts) → a key of the default tree, or '' when nothing fits. parts: texts in the order they are trusted (the
 * supplier's product type and title, the product's name, its current category); the first text that says something wins.
 */
function classify(parts) {
  const list = (Array.isArray(parts) ? parts : [parts]).map((x) => String(x == null ? '' : x).trim()).filter(Boolean);
  for (const s of list) {
    // "Unisex Heavy Blend Hoodie | Gildan 18500": the brand after the bar says nothing (a brand named Canvas is no poster)
    const text = s.split('|')[0].replace(/[-_]+/g, ' ');
    for (const [key, re] of RULES) if (re.test(text)) return key;
    const tok = s.toUpperCase().replace(/[\s_]+/g, '-');
    if (TYPES[tok]) return TYPES[tok];
  }
  return '';
}
const isLeafKey = (key) => !!(KEYS.get(key) && KEYS.get(key).parent);

// ------------------------------------------------------------------ settings
const SDEF = { auto: true };
const settings = () => ({ ...SDEF, ...(db.getSetting('shop_categories', {}) || {}) });
function saveSettings(b = {}) {
  const s = settings();
  if (b.auto !== undefined) s.auto = !!b.auto && b.auto !== '0';
  db.setSetting('shop_categories', s);
  return s;
}

// ------------------------------------------------------------------ the table
const MIGRATION = {
  id: 'shop_010_category_tree', version: '1.16.0', order: 18, description: 'Webshop: categories as a tree (a parent, an order, names per language), a category chosen by hand, a colour per variant',
  up(d) {
    d.exec(`CREATE TABLE IF NOT EXISTS shop_categories (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE, parent_id INTEGER REFERENCES shop_categories(id) ON DELETE SET NULL,
        sort INTEGER NOT NULL DEFAULT 0, key TEXT NOT NULL DEFAULT '', names TEXT NOT NULL DEFAULT '{}', auto INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE UNIQUE INDEX IF NOT EXISTS shop_categories_name ON shop_categories(name COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS shop_categories_parent ON shop_categories(parent_id);
      ALTER TABLE products ADD COLUMN category_manual INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE products ADD COLUMN colour_hex TEXT NOT NULL DEFAULT '';`);
    // every category in use becomes a top-level category, in the order the shop showed them
    const used = d.prepare(`SELECT MIN(trim(category)) name, MIN(sort) s FROM products WHERE trim(category) != '' GROUP BY lower(trim(category)) ORDER BY MIN(sort), MIN(trim(category))`).all();
    const ins = d.prepare('INSERT OR IGNORE INTO shop_categories (name, sort) VALUES (?, ?)');
    used.forEach((r, i) => ins.run(r.name, i));
  },
};
const hasTable = () => { try { return !!db.get().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shop_categories'").get(); } catch { return false; } };

const readNames = (v) => { try { const o = JSON.parse(v || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; } };
function rows(d = db.get()) {
  if (!hasTable()) return [];
  return d.prepare('SELECT * FROM shop_categories ORDER BY sort, name COLLATE NOCASE').all().map((r) => ({ ...r, names: readNames(r.names) }));
}
const siteLang = () => { try { return require('../../core/i18n').defaultLang(); } catch { return 'en'; } };
// a category's name in a language: its own name there, the default tree's, else its name
function labelOf(r, lang) {
  if (!r) return '';
  const l = String(lang || '').slice(0, 2);
  if (l && r.names && r.names[l]) return r.names[l];
  const def = r.key && KEYS.get(r.key);
  if (l && def && def.names[l] && lc(r.name) === lc(def.names[siteLang()] || def.names.en)) return def.names[l];
  return r.name;
}
const byName = (d, name) => (hasTable() && name ? d.prepare('SELECT * FROM shop_categories WHERE name = ? COLLATE NOCASE').get(clean(name)) : null);

// the row of a category, made (top level) when there is none: every category a product uses is in the tree
function touch(name, d = db.get()) {
  const n = clean(name);
  if (!n || !hasTable()) return null;
  const r = byName(d, n);
  if (r) return r;
  const max = d.prepare('SELECT COALESCE(MAX(sort), -1) m FROM shop_categories WHERE parent_id IS NULL').get().m;
  d.prepare('INSERT OR IGNORE INTO shop_categories (name, sort) VALUES (?, ?)').run(n, max + 1);
  return byName(d, n);
}

// every category products use gets its row (products written straight into the database, a site's own seed)
function touchAll(d = db.get()) {
  if (!hasTable()) return 0;
  let n = 0;
  for (const r of d.prepare("SELECT MIN(trim(category)) name FROM products WHERE trim(category) != '' GROUP BY lower(trim(category))").all()) if (!byName(d, r.name) && touch(r.name, d)) n++;
  return n;
}

/**
 * ensureKey(key) → the row of a category of the default tree (and its parent), made in the site's language when
 * missing. A category with that name that is there already gets the key; one at the top level that the owner did not
 * place is put under its parent.
 */
function ensureKey(key, d = db.get(), lang = siteLang()) {
  const def = KEYS.get(key);
  if (!def || !hasTable()) return null;
  const parent = def.parent ? ensureKey(def.parent, d, lang) : null;
  let r = d.prepare('SELECT * FROM shop_categories WHERE key = ?').get(key);
  if (!r) {
    const names = [def.names[lang], def.names.en, ...Object.values(def.names)].filter(Boolean);
    for (const n of names) { r = byName(d, n); if (r && (!r.key || r.key === key)) break; r = null; }
    if (r) d.prepare("UPDATE shop_categories SET key = ?, updated_at = datetime('now') WHERE id = ?").run(key, r.id);
  }
  if (!r) {
    let name = def.names[lang] || def.names.en;
    if (byName(d, name)) name = `${name} (${(KEYS.get(def.parent) || {}).names ? KEYS.get(def.parent).names[lang] || KEYS.get(def.parent).names.en : key})`;
    d.prepare('INSERT OR IGNORE INTO shop_categories (name, parent_id, sort, key, names) VALUES (?, ?, ?, ?, ?)').run(clean(name), parent ? parent.id : null, def.sort, key, JSON.stringify(def.names));
    r = d.prepare('SELECT * FROM shop_categories WHERE key = ?').get(key);
  } else if (parent && r.parent_id == null && r.auto && r.id !== parent.id) {
    d.prepare("UPDATE shop_categories SET parent_id = ?, updated_at = datetime('now') WHERE id = ?").run(parent.id, r.id);
    r = d.prepare('SELECT * FROM shop_categories WHERE id = ?').get(r.id);
  }
  if (r && (!r.names || r.names === '{}')) d.prepare('UPDATE shop_categories SET names = ? WHERE id = ?').run(JSON.stringify(def.names), r.id);
  return r;
}
function ensureDefaults(d = db.get()) { for (const k of KEYS.keys()) ensureKey(k, d); }

/**
 * For an imported supplier product: the category it goes in. { type, title, category (the supplier's), current } →
 * the name of a category of the tree (made when missing), or the supplier's category (flat, as before) when nothing fits
 * or automatic sorting is off.
 */
function forImport({ type = '', title = '', category = '', names = '' } = {}, d = db.get()) {
  const flat = clean(category);
  if (!settings().auto || !hasTable()) return flat;
  const key = classify([...[].concat(type || []), title, category, names]);
  const r = key ? ensureKey(key, d) : null;
  return r ? r.name : flat;
}

// ------------------------------------------------------------------ the tree with its products
/**
 * tree(d, { where, args, lang, empty }) → { roots: [node], flat: [node], find(name) }. A node: { id, key, category (its
 * name), label (in lang), parent (name), depth, own (products in it), n (with its children's), children: [node] }.
 * Products are counted once per product (variants together) among those `where` selects; without `empty` only
 * categories with products are in it. A category a product has without a row (made outside the shop) is at the top.
 */
// o.colours: count every colour of a product as a product of its own, as the shop shows them (shop setting colour_cards);
// o.split (15 Dec 2026): every value of the options that make their own product (catalog.splitOn(): colours, models)
function tree(d = db.get(), { where = ['active = 1'], args = [], lang = '', empty = false, colours = false, split = null } = {}) {
  const all = rows(d);
  const counts = new Map();
  const key = split != null || colours ? require('./catalog').cardSql(split != null ? split : colours) : FAM;
  for (const r of d.prepare(`SELECT lower(trim(category)) k, MIN(trim(category)) name, COUNT(DISTINCT ${key}) n FROM products WHERE ${where.join(' AND ')} AND trim(category) != '' GROUP BY lower(trim(category))`).all(...args)) counts.set(r.k, r);
  const nodes = new Map();
  for (const r of all) nodes.set(r.id, { id: r.id, key: r.key, category: r.name, label: labelOf(r, lang), parent_id: r.parent_id, sort: r.sort, own: (counts.get(lc(r.name)) || {}).n || 0, auto: !!r.auto, children: [] });
  let vid = 0;
  for (const [k, c] of counts) if (!all.some((r) => lc(r.name) === k)) nodes.set(`v${++vid}`, { id: null, key: '', category: c.name, label: c.name, parent_id: null, sort: 1e6, own: c.n, auto: true, children: [] });
  const roots = [];
  for (const n of nodes.values()) {
    const p = n.parent_id != null && nodes.get(n.parent_id);
    if (p && p !== n) p.children.push(n); else roots.push(n);
  }
  const order = (a, b) => a.sort - b.sort || a.label.localeCompare(b.label);
  const flat = [];
  const walk = (list, depth, parent, seen) => {
    list.sort(order);
    let sum = 0;
    for (const n of list) {
      if (seen.has(n)) continue;
      seen.add(n);
      n.depth = depth; n.parent = parent ? parent.category : '';
      const at = flat.length;
      flat.push(n);
      n.n = n.own + walk(n.children, depth + 1, n, seen);
      if (!empty && !n.n) flat.splice(at, 1);
      sum += n.n;
    }
    if (!empty) for (let i = list.length - 1; i >= 0; i--) if (!list[i].n) list.splice(i, 1);
    return sum;
  };
  walk(roots, 0, null, new Set());
  if (!empty) for (let i = roots.length - 1; i >= 0; i--) if (!roots[i].n) roots.splice(i, 1);
  const find = (name) => flat.find((x) => lc(x.category) === lc(name)) || null;
  return { roots, flat, find };
}

// a category and every category under it (names), for filtering products: Clothing → Clothing, Hoodies, T-shirts …
function namesUnder(name, d = db.get()) {
  const n = clean(name);
  if (!n) return [];
  const all = rows(d);
  const start = all.find((r) => lc(r.name) === lc(n));
  if (!start) return [n];
  const out = [start.name], queue = [start.id], seen = new Set([start.id]);
  while (queue.length) {
    const id = queue.shift();
    for (const r of all) if (r.parent_id === id && !seen.has(r.id)) { seen.add(r.id); out.push(r.name); queue.push(r.id); }
  }
  return out;
}
// → { sql: "lower(category) IN (?, ?)", args } for a products query
function filterSql(name, d = db.get()) {
  const list = namesUnder(name, d).map(lc);
  if (!list.length) return { sql: '1 = 0', args: [] };
  return { sql: `lower(trim(category)) IN (${list.map(() => '?').join(', ')})`, args: list };
}
// the categories from the top down to this one: [{ category, label, id, key }]
function pathOf(name, { lang = '' } = {}, d = db.get()) {
  const all = rows(d);
  let r = all.find((x) => lc(x.name) === lc(name));
  if (!r) return name ? [{ category: clean(name), label: clean(name), id: null, key: '' }] : [];
  const out = [];
  const seen = new Set();
  while (r && !seen.has(r.id)) { seen.add(r.id); out.unshift({ category: r.name, label: labelOf(r, lang), id: r.id, key: r.key }); r = r.parent_id != null ? all.find((x) => x.id === r.parent_id) : null; }
  return out;
}
const label = (name, lang, d = db.get()) => { const r = byName(d, name); return r ? labelOf({ ...r, names: readNames(r.names) }, lang) : clean(name); };
// the top-level category of a category (for grouping the shop page per main category)
const topOf = (name, d = db.get()) => { const p = pathOf(name, {}, d); return p.length ? p[0].category : ''; };

// ------------------------------------------------------------------ sorting existing products into the tree
let lastSort = null;
/**
 * sortProducts({ all }) → { families, moved, products, created, removed }. Supplier products (and with all: true also
 * the owner's own products without a category) whose category is empty, one the importers used to give (a flat list)
 * or a supplier's own flat one (a top-level category with nothing under it that the owner did not arrange) go into the
 * category of the tree their type and name say. Never a product whose category was chosen by hand
 * (products.category_manual); running it again changes nothing.
 */
function sortProducts({ all = false } = {}, d = db.get()) {
  if (!hasTable()) return { families: 0, moved: 0, products: 0, created: 0, removed: 0 };
  const before = d.prepare('SELECT COUNT(*) n FROM shop_categories').get().n;
  const links = new Map();
  try { for (const l of d.prepare('SELECT product_id, title FROM dropship_links').all()) links.set(l.product_id, l.title || ''); } catch { /* no dropshipping */ }
  const prods = d.prepare('SELECT id, name, category, group_key, category_manual FROM products ORDER BY sort, id').all();
  const fams = new Map();
  for (const p of prods) { const k = p.group_key ? 'g' + p.group_key : 'p' + p.id; if (!fams.has(k)) fams.set(k, []); fams.get(k).push(p); }
  const cats = rows(d);
  const kids = new Set(cats.filter((c) => c.parent_id != null).map((c) => c.parent_id));
  const flatSupplier = (name) => { const c = cats.find((x) => lc(x.name) === lc(name)); return !c || (c.parent_id == null && !kids.has(c.id) && c.auto && !c.key); };
  const V = require('./variants');
  let families = 0, moved = 0, products = 0;
  const upd = d.prepare("UPDATE products SET category = ?, updated_at = datetime('now') WHERE id = ? AND category_manual = 0");
  for (const list of fams.values()) {
    const first = list[0];
    if (list.some((p) => p.category_manual)) continue;
    const linked = list.some((p) => links.has(p.id));
    if (!linked && !all) continue;
    const cur = clean(first.category);
    const eligible = !cur || LEGACY.has(lc(cur)) || (linked && flatSupplier(cur));
    if (!eligible) continue;
    const supplierTitle = list.map((p) => links.get(p.id)).find(Boolean) || '';
    const key = classify([supplierTitle, V.baseName(first), cur]);
    if (!key) continue;
    families++;
    const r = ensureKey(key, d);
    if (!r || list.every((p) => lc(p.category) === lc(r.name))) continue;
    let n = 0;
    d.transaction(() => { for (const p of list) n += upd.run(r.name, p.id).changes; })();
    if (n) { moved++; products += n; }
  }
  // the importers' old flat categories that are empty now (and have nothing under them) go
  let removed = 0;
  for (const c of rows(d)) {
    if (!LEGACY.has(lc(c.name)) || c.key || !c.auto) continue;
    if (d.prepare('SELECT 1 FROM shop_categories WHERE parent_id = ?').get(c.id)) continue;
    if (d.prepare('SELECT 1 FROM products WHERE lower(trim(category)) = ?').get(lc(c.name))) continue;
    d.prepare('DELETE FROM shop_categories WHERE id = ?').run(c.id); removed++;
  }
  const created = Math.max(0, d.prepare('SELECT COUNT(*) n FROM shop_categories').get().n - before + removed);
  lastSort = { at: new Date().toISOString(), families, moved, products, created, removed };
  if (moved) changed();
  return lastSort;
}
const SORT_ONCE = 'shop_categories_sorted';
// once per site after this update: the supplier products into the tree (only with automatic sorting on)
function sortOnce() {
  try {
    if (!hasTable() || db.getSetting(SORT_ONCE, null) || !settings().auto) return null;
    const r = sortProducts({ all: false });
    db.setSetting(SORT_ONCE, { at: new Date().toISOString(), ...r });
    if (r.moved) console.log(`[shop] categories: ${r.products} supplier product${r.products === 1 ? '' : 's'} (${r.moved} product${r.moved === 1 ? '' : 's'}) sorted into the category tree`);
    return r;
  } catch (e) { console.error('[shop] categories:', e.message); return null; }
}
const changed = () => { try { require('../../core/events').changed('settings', 'shop_categories'); } catch { /* no events */ } };

// ------------------------------------------------------------------ admin
function adminView(d = db.get()) {
  const t = tree(d, { where: ['1 = 1'], empty: true });
  const lang = siteLang();
  const byId = new Map(rows(d).map((r) => [r.id, r]));
  return {
    categories: t.flat.map((n) => ({ id: n.id, name: n.category, label: byId.has(n.id) ? labelOf(byId.get(n.id), lang) : n.category, key: n.key, parent_id: n.parent_id ?? null, parent: n.parent, depth: n.depth, sort: n.sort,
      products: n.own, total: n.n, children: n.children.length, auto: n.auto, names: byId.has(n.id) ? byId.get(n.id).names : {} })),
    settings: settings(), last_sort: lastSort, defaults: DEFAULT_TREE.map((p) => ({ key: p.key, name: p.names[lang] || p.names.en, children: p.children.map((c) => c.names[lang] || c.names.en) })),
  };
}
function wouldLoop(d, id, parentId) {
  let cur = parentId, n = 0;
  while (cur != null && n++ < 100) { if (cur === id) return true; const r = d.prepare('SELECT parent_id FROM shop_categories WHERE id = ?').get(cur); cur = r ? r.parent_id : null; }
  return false;
}
function routes({ api, gate }) {
  const d = () => db.get();
  const need = rbac.requirePerm('shop.products');
  const one = (id) => { const r = d().prepare('SELECT * FROM shop_categories WHERE id = ?').get(+id); if (!r) throw err(404, 'Category not found'); return r; };
  const parentOf = (v, self) => {
    if (v === undefined) return undefined;
    if (v === null || v === '' || v === 0 || v === '0') return null;
    const p = one(v);
    if (self && (p.id === self || wouldLoop(d(), self, p.id))) throw err(400, 'A category cannot be put under itself or under one of its own categories');
    return p.id;
  };
  const wrap = (fn) => (req, res, next) => { try { const out = fn(req); res.json(out || adminView()); } catch (e) { next(e); } };
  api.get('/shop/categories', gate, rbac.requirePerm('shop.products', 'shop.settings'), (req, res) => res.json(adminView()));
  api.get('/shop/categories/settings', gate, need, (req, res) => res.json({ settings: settings() }));
  api.put('/shop/categories/settings', gate, need, wrap((req) => { saveSettings(req.body || {}); }));
  api.post('/shop/categories/sort-products', gate, need, wrap((req) => { const result = sortProducts({ all: !!(req.body && req.body.all) }); return { ...adminView(), result }; }));
  api.post('/shop/categories/defaults', gate, need, wrap(() => { ensureDefaults(); changed(); }));
  api.post('/shop/categories', gate, need, wrap((req) => {
    const b = req.body || {}, name = clean(b.name);
    if (!name) throw err(400, 'Give the category a name');
    if (byName(d(), name)) throw err(409, 'There is a category with this name already');
    const parent = parentOf(b.parent_id);
    const max = d().prepare(`SELECT COALESCE(MAX(sort), -1) m FROM shop_categories WHERE ${parent == null ? 'parent_id IS NULL' : 'parent_id = ?'}`).get(...(parent == null ? [] : [parent])).m;
    d().prepare('INSERT INTO shop_categories (name, parent_id, sort, auto) VALUES (?, ?, ?, 0)').run(name, parent ?? null, max + 1);
    changed();
  }));
  api.put('/shop/categories/:id', gate, need, wrap((req) => {
    const cur = one(req.params.id), b = req.body || {};
    const parent = parentOf(b.parent_id, cur.id);
    const name = b.name !== undefined ? clean(b.name) : cur.name;
    if (!name) throw err(400, 'Give the category a name');
    const other = byName(d(), name);
    if (other && other.id !== cur.id) throw err(409, 'There is a category with this name already');
    const names = b.names && typeof b.names === 'object' ? Object.fromEntries(Object.entries({ ...readNames(cur.names), ...b.names }).filter(([k, v]) => /^[a-z]{2}$/.test(k) && v != null && String(v).trim()).map(([k, v]) => [k, clean(v)])) : readNames(cur.names);
    if (name !== cur.name) names[siteLang()] = name;
    d().transaction(() => {
      d().prepare("UPDATE shop_categories SET name = ?, parent_id = ?, sort = ?, names = ?, auto = 0, updated_at = datetime('now') WHERE id = ?")
        .run(name, parent === undefined ? cur.parent_id : parent, b.sort !== undefined && Number.isFinite(+b.sort) ? Math.round(+b.sort) : cur.sort, JSON.stringify(names), cur.id);
      // a new name: the products in it follow (their category is the name)
      if (name !== cur.name) d().prepare("UPDATE products SET category = ?, updated_at = datetime('now') WHERE lower(trim(category)) = ?").run(name, lc(cur.name));
    })();
    changed();
  }));
  api.post('/shop/categories/:id/move', gate, need, wrap((req) => {
    const cur = one(req.params.id), dir = (req.body || {}).dir === 'up' ? -1 : 1;
    const sibs = d().prepare(`SELECT id, sort FROM shop_categories WHERE ${cur.parent_id == null ? 'parent_id IS NULL' : 'parent_id = ?'} ORDER BY sort, name COLLATE NOCASE`).all(...(cur.parent_id == null ? [] : [cur.parent_id]));
    const i = sibs.findIndex((s) => s.id === cur.id), j = i + dir;
    if (i < 0 || j < 0 || j >= sibs.length) return;
    [sibs[i], sibs[j]] = [sibs[j], sibs[i]];
    d().transaction(() => sibs.forEach((s, k) => d().prepare("UPDATE shop_categories SET sort = ?, auto = CASE WHEN id = ? THEN 0 ELSE auto END, updated_at = datetime('now') WHERE id = ?").run(k, cur.id, s.id)))();
    changed();
  }));
  // a category goes: its products and its own categories go to its parent (or have none at the top)
  api.delete('/shop/categories/:id', gate, need, wrap((req) => {
    const cur = one(req.params.id);
    const parent = cur.parent_id != null ? d().prepare('SELECT * FROM shop_categories WHERE id = ?').get(cur.parent_id) : null;
    d().transaction(() => {
      d().prepare("UPDATE products SET category = ?, updated_at = datetime('now') WHERE lower(trim(category)) = ?").run(parent ? parent.name : '', lc(cur.name));
      d().prepare('UPDATE shop_categories SET parent_id = ? WHERE parent_id = ?').run(parent ? parent.id : null, cur.id);
      d().prepare('DELETE FROM shop_categories WHERE id = ?').run(cur.id);
    })();
    changed();
  }));
}

// ------------------------------------------------------------------ the shop module gets the migration and the routes
function extend(mod) {
  if (mod.__categories) return mod;
  mod.__categories = true;
  mod.migrations = [...(mod.migrations || []), MIGRATION];
  const setup = mod.setup;
  mod.setup = function (ctx) {
    routes(ctx);
    // the one-time sorting, shortly after the start (the dropshipping tables are there by then)
    const t = setTimeout(() => { try { touchAll(); } catch (e) { console.error('[shop] categories:', e.message); } sortOnce(); }, process.env.NODE_ENV === 'test' ? 300 : 5000);
    if (t.unref) t.unref();
    return setup.call(this, ctx);
  };
  return mod;
}

module.exports = { extend, MIGRATION, DEFAULT_TREE, KEYS, RULES, TYPES, LEGACY, classify, isLeafKey, settings, saveSettings, rows, labelOf, label, touch, touchAll, ensureKey, ensureDefaults, forImport,
  tree, namesUnder, filterSql, pathOf, topOf, sortProducts, sortOnce, adminView, hasTable };
