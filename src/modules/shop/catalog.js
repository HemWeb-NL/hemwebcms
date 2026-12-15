'use strict';
// The shop's product cards, the product page and the buy form (10 Dec 2026).
//
//   rows(d, { where, args, order, limit })  products for a list: one row per product (a product with variants once,
//                                           its first variant for sale), with the family's lowest and highest price;
//                                           colours: true (15 Dec 2026, shop setting colour_cards) one row per colour;
//                                           split: splitOn() one row per value of each option that makes its own product
//   categories(d, where, args)               the categories with the number of products (variants counted once)
//   card(p, o)                               a product card: photo, name, price ("from" for variants), Buy button
//   buyForm(fam, o)                          the options (size, colour …), quantity, total and "Add to cart": on the
//                                           product page and in the buy dialog (/shop-api/product/:id/buy)
//   productPage(o)                           breadcrumb, categories, photo gallery, buy form, description, related
//   swatches(d, list)                        (15 Dec 2026) the colours of each product of a list, for the cards
//   catNav(tree, o)                          (15 Dec 2026) the category menu: parents with their children
// The behaviour is in /shop-assets/shop.js ([data-buy], [data-buy-form], [data-gallery]). Texts through T (the
// page's language), icons from ./icons.js.
const V = require('./variants');
const { icon } = require('./icons');
const seo = require('./seo');   // photos with their alt text and size (webshop SEO, 10 Dec 2026)
const colours = require('./colours');   // a colour's swatch (15 Dec 2026)

const FAM = "CASE WHEN group_key = '' OR group_key IS NULL THEN 'p' || id ELSE 'g' || group_key END";
// (15 Dec 2026) each colour as its own product (shop setting colour_cards): a product's colour (its Colour option, ''
// for none) and the key of its card: a product with variants once per colour, one without a colour once
const COLOUR = "(CASE WHEN json_valid(options) THEN trim(COALESCE(json_extract(options, '$.Colour'), '')) ELSE '' END)";

// ------------------------------------------------------------------ options that make their own product (15 Dec 2026)
// Generalised from the colour cards: each value of these options (shop setting split_options, default Colour and Model)
// a card of its own; a phone case in 2 finishes for 30 phones is 60 cards, a hoodie one per colour; sizes never. The
// names an option may be stored under (a supplier's own, a site's language) count as that option.
const ALIASES = {
  Colour: ['Colour', 'Color', 'Kleur', 'Couleur', 'Farbe'],
  Model: ['Model', 'Phone model', 'Phone Model', 'Device', 'Toestel', 'Modell', 'Modèle', 'Models'],
};
const DEFAULT_SPLIT = ['Colour', 'Model'];
// the name an option is split under: Colour and Model for each of their names, else its own
function canonical(name) {
  const n = String(name || '').trim();
  if (!n) return '';
  if (ALIASES.Colour.some((a) => a.toLowerCase() === n.toLowerCase()) || V.kindOf(V.optionName(n)) === 'colour') return 'Colour';
  if (ALIASES.Model.some((a) => a.toLowerCase() === n.toLowerCase()) || V.isModelName(n)) return 'Model';
  return n;
}
const isSizeName = (n) => V.optionName(n) === 'Size';
// the parameter of a card's address for an option: ?colour=, ?model=, else its name (?material=)
const paramOf = (name) => { const c = canonical(name); return c === 'Colour' ? 'colour' : c === 'Model' ? 'model' : c.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'option'; };
// names → [{ name, keys (the names it is stored under), param }]: each once, never a size, at most 4
function splitSpec(names) {
  const out = [];
  for (const raw of Array.isArray(names) ? names : []) {
    const name = canonical(raw);
    if (!name || isSizeName(name) || out.some((x) => x.name === name)) continue;
    out.push({ name, keys: ALIASES[name] ? ALIASES[name].slice() : [name], param: paramOf(name) });
    if (out.length >= 4) break;
  }
  return out;
}
const COLOUR_SPEC = splitSpec(['Colour']);
// rows()'s o.colours (true: the colours, as before 15 Dec) or o.split (a spec, or names)
const specOf = (x) => (Array.isArray(x) ? (x.length && typeof x[0] === 'object' ? x : splitSpec(x)) : x ? COLOUR_SPEC : []);
// the shop's setting: the options that make their own product. colour_cards (on unless switched off) keeps working:
// off, a colour never makes its own product
function splitNames(s = null) {
  if (!s) { try { s = require('../../core/db').getSetting('shop', {}) || {}; } catch { s = {}; } }
  const list = Array.isArray(s.split_options) ? s.split_options : DEFAULT_SPLIT;
  return splitSpec(list).filter((x) => !(x.name === 'Colour' && s.colour_cards === false)).map((x) => x.name);
}
const splitOn = (s = null) => splitSpec(splitNames(s));
// an option's value in SQL ('' for none), under any of its names
const jpath = (k) => `'$."${String(k).replace(/["\\]/g, '').replace(/'/g, "''")}"'`;
const optSql = (keys) => `(CASE WHEN json_valid(options) THEN trim(COALESCE(${keys.map((k) => `json_extract(options, ${jpath(k)})`).join(', ')}, '')) ELSE '' END)`;
// the key of a card in SQL: the product, and with options that make their own product each of their values
const cardSql = (x) => { const spec = specOf(x); return spec.length ? `CASE WHEN group_key = '' OR group_key IS NULL THEN 'p' || id ELSE 'g' || group_key${spec.map((o) => ` || char(31) || lower(${optSql(o.keys)})`).join('')} END` : FAM; };
const CARD = cardSql(true);
// o.colours: one row per colour of a product with two or more colours (card_colour: that colour, its own prices, stock
// and photo); off, one row per product as before. o.split (15 Dec 2026): the options that make their own product
// (splitOn()): one row per combination of their values (card_options: { Colour: 'Glossy', Model: 'iPhone 11' }, only
// the options the product has two or more values of; card_query: '?colour=Glossy&model=iPhone%2011')
function rows(d, { where = ['active = 1'], args = [], order = 'sort, id', limit = 0, exclude = null, colours = false, split = null } = {}) {
  const spec = specOf(split != null ? split : colours);
  const w = [...where]; const a = [...args];
  if (exclude) { w.push(`${FAM} != ?`); a.push(exclude); }
  const cols = spec.length ? spec.map((o, i) => `${optSql(o.keys)} card_o${i}`).join(', ') : "'' card_o0";
  const list = d.prepare(`SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY fam ORDER BY CASE WHEN stock = 0 THEN 1 ELSE 0 END, ${order}) fam_rn,
      MIN(price_cents) OVER (PARTITION BY fam) fam_min, MAX(price_cents) OVER (PARTITION BY fam) fam_max, COUNT(*) OVER (PARTITION BY fam) fam_n,
      SUM(CASE WHEN stock IS NULL OR stock > 0 THEN 1 ELSE 0 END) OVER (PARTITION BY fam) fam_avail,
      FIRST_VALUE(image) OVER (PARTITION BY fam ORDER BY CASE WHEN image IS NULL OR image = '' THEN 1 ELSE 0 END, CASE WHEN stock = 0 THEN 1 ELSE 0 END, sort, id) fam_img
    FROM (SELECT *, ${cardSql(spec)} fam, ${cols} FROM products WHERE ${w.join(' AND ')})) WHERE fam_rn = 1 ORDER BY ${order}${limit ? ' LIMIT ' + (+limit) : ''}`).all(...a);
  for (const r of list) { if (!r.image && r.fam_img) r.image = r.fam_img; delete r.fam_img; delete r.fam_rn; }
  // an option a product has one value of only makes no card of its own: no colour in its name or link
  const many = spec.length ? manyValues(d, list.filter((r) => r.group_key).map((r) => r.group_key), spec) : new Map();
  for (const r of list) {
    const o = {};
    spec.forEach((x, i) => { const v = r['card_o' + i]; if (v && r.group_key && many.has(r.group_key) && many.get(r.group_key).has(i)) o[x.name] = String(v); });
    for (let i = 0; i < Math.max(1, spec.length); i++) delete r['card_o' + i];
    r.card_options = o;
    r.card_colour = o.Colour || '';
    r.card_query = queryOf(o);
  }
  return list;
}
// the products (group keys) of a list with two or more values of each option of a spec → Map(group → Set(index))
function manyValues(d, groups, spec) {
  const out = new Map(), list = [...new Set(groups.filter(Boolean))];
  spec.forEach((x, idx) => {
    const val = optSql(x.keys);
    for (let i = 0; i < list.length; i += 400) {
      const part = list.slice(i, i + 400);
      for (const r of d.prepare(`SELECT group_key, COUNT(DISTINCT lower(${val})) n FROM products WHERE active = 1 AND ${val} != '' AND group_key IN (${part.map(() => '?').join(',')}) GROUP BY group_key`).all(...part)) {
        if (r.n > 1) { if (!out.has(r.group_key)) out.set(r.group_key, new Set()); out.get(r.group_key).add(idx); }
      }
    }
  });
  return out;
}
// the products (group keys) of a list that come in two or more colours (counting the variants for sale)
function manyColours(d, groups) {
  return new Set(manyValues(d, groups, COLOUR_SPEC).keys());
}
// { Colour: 'Glossy', Model: 'iPhone 11' } → '?colour=Glossy&model=iPhone%2011' ('' for none)
function queryOf(o) {
  const e = Object.entries(o || {}).filter(([, v]) => v);
  return e.length ? '?' + e.map(([k, v]) => `${paramOf(k)}=${encodeURIComponent(v)}`).join('&') : '';
}
// the options chosen in an address (?colour=Black&model=iPhone%2012) for a family (variants.family()) → { [its option's
// own name]: its value as the product has it }; values it does not have are left out
function chosenFrom(fam, query) {
  const out = {};
  if (!fam || !query) return out;
  for (const o of fam.options) {
    const p = paramOf(o.name);
    let want = query[p];
    if (want == null && p === 'colour') want = query.color;
    if (Array.isArray(want)) want = want[0];
    want = String(want == null ? '' : want).trim().slice(0, 80).toLowerCase();
    if (!want) continue;
    const v = o.values.find((x) => String(x).toLowerCase() === want);
    if (v != null) out[o.name] = v;
  }
  return out;
}
// the option names the shop's products use, sizes left out, each under its split name, Colour and Model always first
// → [{ name, products }] (products: how many products have it)
function optionNames(d) {
  const counts = new Map(DEFAULT_SPLIT.map((n) => [n, new Set()]));
  try {
    for (const r of d.prepare("SELECT DISTINCT j.key k, CASE WHEN products.group_key = '' OR products.group_key IS NULL THEN 'p' || products.id ELSE 'g' || products.group_key END f FROM products, json_each(products.options) j WHERE json_valid(products.options) AND json_type(products.options) = 'object'").all()) {
      const n = canonical(r.k);
      if (!n || isSizeName(n)) continue;
      if (!counts.has(n)) counts.set(n, new Set());
      counts.get(n).add(r.f);
    }
  } catch { /* no options column */ }
  return [...counts].map(([name, set]) => ({ name, products: set.size })).slice(0, 12);
}
// ------------------------------------------------------------------ Size → Model, once (15 Dec 2026)
// Products imported before the import named a phone case's phones its Model (pepecoin.be: "Pepecoin iPhone Case" with
// Size "iPhone 11" … "iPhone 13 Pro Max"): every product (group) whose Size values are all device models gets the
// option named Model in each of its variants. Nothing else is touched: a product with a real size among them, or with
// a Model already, stays. Done once per site (setting MODEL_FIX); running it again changes nothing.
const MODEL_FIX = 'shop_size_to_model';
function sizeToModel(d, { force = false } = {}) {
  const dbm = require('../../core/db');
  if (!force && dbm.getSetting(MODEL_FIX, null)) return { ok: true, done: true, products: 0, variants: 0 };
  let all = [];
  try { all = d.prepare("SELECT id, group_key, options FROM products WHERE options IS NOT NULL AND options != ''").all(); } catch { all = []; }
  const fams = new Map();
  for (const r of all) { const k = r.group_key ? 'g' + r.group_key : 'p' + r.id; if (!fams.has(k)) fams.set(k, []); fams.get(k).push({ id: r.id, o: V.readOptions(r) }); }
  const todo = [];
  for (const list of fams.values()) {
    const sized = list.filter((x) => x.o.Size != null && x.o.Size !== '');
    if (!sized.length || !sized.every((x) => V.isDevice(x.o.Size))) continue;
    if (list.some((x) => Object.keys(x.o).some((k) => V.isModelName(k)))) continue;
    todo.push(sized);
  }
  const up = d.prepare("UPDATE products SET options = ?, updated_at = datetime('now') WHERE id = ?");
  let variants = 0;
  d.transaction(() => { for (const list of todo) for (const x of list) { up.run(JSON.stringify(V.renameKey(x.o, 'Size', 'Model')), x.id); variants++; } })();
  dbm.setSetting(MODEL_FIX, { at: new Date().toISOString(), products: todo.length, variants });
  console.log(`[shop] phone models: Size named Model in ${todo.length} product${todo.length === 1 ? '' : 's'} (${variants} variant${variants === 1 ? '' : 's'})`);
  // the search and every page with products read them again
  if (variants) try { require('../../core/events').changed('product'); } catch { /* no events */ }
  return { ok: true, products: todo.length, variants };
}

// the shop setting "Show each colour as its own product" (colour_cards): on unless switched off
const colourCards = () => { try { return (require('../../core/db').getSetting('shop', {}) || {}).colour_cards !== false; } catch { return true; } };
// the key of a card: the product, or with colours on the product and its colour (rows() hands it as p.fam)
const cardKey = (p) => p.fam || famKey(p);
// the product page's address; on a site in several languages in the page's language (/fr/product/…)
function productHref(slug, lang) {
  let pre = '';
  try { const i18n = require('../../core/i18n'); if (lang && i18n.multi() && i18n.languages().includes(lang)) pre = '/' + lang; } catch { /* one language */ }
  return `${pre}/product/${slug}`;
}
const famKey = (p) => (p.group_key ? 'g' + p.group_key : 'p' + p.id);
function categories(d, where = ['active = 1'], args = [], { colours = false } = {}) {
  return d.prepare(`SELECT category, COUNT(DISTINCT ${cardSql(colours)}) n FROM products WHERE ${where.join(' AND ')} AND category != '' GROUP BY lower(category) ORDER BY MIN(sort), category`).all(...args);
}
// the address of a card: the product page, with its colour chosen for a colour's card (?colour=Black), and (15 Dec 2026)
// every option that makes its own product (?colour=Glossy&model=iPhone%2011)
const cardOptions = (p) => (p.card_options && Object.keys(p.card_options).length ? p.card_options : p.card_colour ? { Colour: p.card_colour } : {});
const cardHref = (p, lang) => productHref(p.slug, lang) + queryOf(cardOptions(p));

// ------------------------------------------------------------------ the card
function unitLine(p, h, t) {
  const bits = [];
  if (p.units > 1) bits.push(t('{} per {}', h.money(Math.round(p.price_cents / p.units)), h.esc(t(p.unit_label || 'item'))));
  if (p.deposit_cents > 0) bits.push(t('+ {} deposit', h.money(p.deposit_cents)));
  return bits.length ? `<small class="price-unit">${bits.join(' · ')}</small>` : '';
}
// ------------------------------------------------------------------ colour swatches (15 Dec 2026)
// the colours of the products of a list (families with a Colour option of two or more values) → Map(famKey → [{ value,
// hex, id, image, out }]): per colour its first variant for sale with a photo (each colour has its own photo since the
// variant photos were put right), in the order of the variants
const SWATCHES = 8;
function swatches(d, list) {
  const out = new Map();
  const groups = [...new Set((list || []).filter((p) => p && p.group_key).map((p) => p.group_key))];
  if (!groups.length) return out;
  const cols = (() => { try { return new Set(d.prepare('PRAGMA table_info(products)').all().map((r) => r.name)); } catch { return new Set(); } })();
  const rowsOf = new Map();
  for (let i = 0; i < groups.length; i += 400) {
    const part = groups.slice(i, i + 400);
    for (const r of d.prepare(`SELECT id, group_key, image, options, stock, ${cols.has('colour_hex') ? 'colour_hex' : "'' colour_hex"} FROM products WHERE active = 1 AND group_key IN (${part.map(() => '?').join(',')}) ORDER BY sort, id`).all(...part)) {
      if (!rowsOf.has(r.group_key)) rowsOf.set(r.group_key, []);
      rowsOf.get(r.group_key).push(r);
    }
  }
  for (const [g, rs] of rowsOf) {
    const by = new Map();
    for (const r of rs) {
      const o = V.readOptions(r), name = Object.keys(o).find((k) => V.kindOf(k) === 'colour');
      if (!name || !o[name]) continue;
      const v = o[name];
      if (!by.has(v)) by.set(v, []);
      by.get(v).push(r);
    }
    if (by.size < 2) continue;
    const list2 = [];
    for (const [value, vs] of by) {
      const pick = vs.find((x) => x.stock !== 0 && x.image) || vs.find((x) => x.image) || vs.find((x) => x.stock !== 0) || vs[0];
      list2.push({ value, hex: colours.hexOf(value, (vs.find((x) => x.colour_hex) || {}).colour_hex), id: pick.id, image: pick.image || '', out: vs.every((x) => x.stock === 0) });
    }
    out.set('g' + g, list2);
  }
  return out;
}
// the swatches on a card: buttons (hover or focus shows that colour's photo, a click or tap chooses it: the card's links
// and Buy button go to that colour), at most SWATCHES, then "+N" (to the product page)
function swatchRow(p, list, { h, t, url }) {
  if (!list || list.length < 2) return '';
  const cur = V.readOptions(p), name = Object.keys(cur).find((k) => V.kindOf(k) === 'colour');
  const now = name ? cur[name] : list[0].value;
  const shown = list.slice(0, SWATCHES), more = list.length - shown.length;
  const sep = url.includes('?') ? '&' : '?';
  // the colour itself is drawn by the dot inside the button, with its colour in the dot's own style attribute: a theme's
  // rules for buttons (background, padding, a radius, a height) or a theme still holding a shop.css from before the
  // swatches cannot turn it into a grey dash (pepecoin.be, 15 Dec 2026); the size and the round shape also in the
  // button's own style, as the fallback (the shop's stylesheet sets them with !important)
  const base = 'box-sizing:border-box;width:1.5rem;height:1.5rem;min-width:0;min-height:0;padding:3px;margin:0;border:0;border-radius:50%;background:transparent;line-height:0;vertical-align:middle';
  return `<div class="product__swatches" role="group" aria-label="${h.esc(t('Colours: {}', list.length))}" data-swatches>${shown.map((s) => {
    const label = s.out ? `${s.value} (${t('Sold out')})` : s.value;
    const dot = s.hex ? `background-color:${s.hex}` : 'background-color:#eceef1';
    return `<button type="button" class="swatch${s.hex ? '' : ' is-unknown'}${s.hex && colours.isLight(s.hex) ? ' is-light' : ''}${s.out ? ' is-out' : ''}" data-swatch="${s.id}" data-img="${h.esc(s.image)}" data-href="${h.esc(url + sep + 'colour=' + encodeURIComponent(s.value))}" aria-label="${h.esc(label)}" title="${h.esc(label)}" aria-pressed="${s.value === now}" style="${base}${s.hex ? `;--sw:${s.hex}` : ''}"><span class="swatch__dot" aria-hidden="true" style="display:grid;place-items:center;width:100%;height:100%;border-radius:50%;${dot}">${s.hex ? '' : `<span>${h.esc(String(s.value).trim().charAt(0).toUpperCase())}</span>`}</span></button>`;
  }).join('')}${more > 0 ? `<a class="swatch-more" href="${h.esc(url)}" aria-label="${h.esc(t('{} more colours', more))}">+${more}</a>` : ''}</div>`;
}

// o: { h, t, show: ['image', 'summary', 'price', 'button', 'badge', 'category'], buttonText, swatches (this product's,
// from swatches()), catLabel (its category's name in the page's language) }
// A colour's card (p.card_colour, rows() with colours on): that colour's photo, prices and stock, its name after the
// product's ("Surfer hoodie – Black", o.colourName: the colour in the page's language), the product page and the Buy
// button with that colour chosen, no swatches.
// (15 Dec 2026) Any option that makes its own product likewise: "Pepecoin iPhone Case – iPhone 11" (a finish too only
// where the product has more than one), its link and Buy button with each of them chosen (data-buy-with).
function card(p, { h, t, show = ['image', 'summary', 'price', 'button', 'badge'], buttonText = '', lang = '', swatches: sw = null, catLabel = '', colourName = null }) {
  const on = (k) => show.includes(k);
  const opts = cardOptions(p), split = Object.keys(opts).length > 0;
  const colour = opts.Colour || '', model = opts.Model || '';
  const name = V.baseName(p) + Object.entries(opts).map(([k, v]) => ' – ' + (k === 'Colour' ? (colourName && colourName(v)) || v : v)).join(''), url = cardHref(p, lang);
  const out = p.fam_avail !== undefined ? !p.fam_avail : p.stock === 0;
  const from = p.fam_min !== undefined && p.fam_min !== p.fam_max;
  const cents = from ? p.fam_min : p.price_cents;
  const sale = !from && p.compare_cents > p.price_cents;
  const badge = on('badge') ? (out ? `<span class="product__badge is-out">${t('Sold out')}</span>` : sale ? `<span class="product__badge">−${Math.round((1 - p.price_cents / p.compare_cents) * 100)}%</span>` : '') : '';
  const label = buttonText && buttonText !== 'Add to cart' ? h.esc(buttonText) : t('Buy');
  return `<article class="card product${colour ? ' is-colour' : ''}${model ? ' is-model' : ''}${split && !colour && !model ? ' is-option' : ''}" data-product="${p.id}"${colour ? ` data-colour="${h.esc(colour)}"` : ''}${model ? ` data-model="${h.esc(model)}"` : ''}>
      ${on('image') ? `<a href="${h.esc(url)}" class="product__img" tabindex="-1" aria-hidden="true">${p.image ? seo.img(p.image, split ? name : seo.alt(p)) : '<span class="product__ph"></span>'}${badge}</a>` : badge ? `<div class="product__badges">${badge}</div>` : ''}
      ${colour ? '' : swatchRow(p, sw, { h, t, url })}
      ${on('category') && p.category ? `<p class="product__cat">${h.esc(catLabel || p.category)}</p>` : ''}
      <h3><a href="${h.esc(url)}">${h.esc(name)}</a></h3>
      ${on('summary') && p.summary ? `<p>${h.esc(p.summary)}</p>` : ''}
      ${on('price') || on('button') ? `<div class="product__foot">${on('price') ? `<span class="price-wrap">${from ? `<span class="price-from">${tk(t, 'from (price)')}</span> ` : ''}<strong class="price" data-cents="${cents}">${h.money(cents)}</strong>${sale ? ` <s class="price-was">${h.money(p.compare_cents)}</s>` : ''}${unitLine(p, h, t)}</span>` : '<span></span>'}
      ${on('button') ? (out ? (on('badge') ? '' : `<span class="badge">${t('Sold out')}</span>`) : `<button type="button" class="btn btn-red btn-sm product__buy" data-buy="${p.id}" data-add-to-cart="${p.id}" data-name="${h.esc(name)}" data-url="${h.esc(url)}"${split ? ` data-buy-with="${h.esc(queryOf(opts).slice(1))}"` : ''} aria-haspopup="dialog">${icon('bag')}<span>${label}</span></button>`) : ''}</div>` : ''}
    </article>`;
}

// ------------------------------------------------------------------ the category menu (15 Dec 2026)
// tree: categories.tree(); o: { h, t, href(category) → address, allHref, current (the chosen category), allLabel,
// cls }. A category without children is a link, as before; a parent opens a panel with "All <parent>" and its
// children (a <details>: works without script, on phones the panel spans the menu's width). Below the menu, while a
// parent or one of its children is chosen, that parent's children as a row of their own.
function catNav(tree, { h, t, href, allHref, current = '', allLabel = '', allCount = null, cls = '' }) {
  if (!tree || !tree.flat || tree.flat.length < 2) return '';
  const lc = (x) => String(x || '').toLowerCase();
  const cur = lc(current);
  const within = (n) => lc(n.category) === cur || (n.children || []).some(within);
  const link = (n, text) => `<a href="${h.esc(href(n.category))}"${lc(n.category) === cur ? ' aria-current="true"' : ''}>${text} <small>${n.n}</small></a>`;
  const items = tree.roots.map((n) => {
    if (!n.children.length) return link(n, h.esc(n.label));
    const open = within(n);
    return `<details class="shop-cat${open ? ' is-current' : ''}" data-shop-cat><summary${open ? ' aria-current="true"' : ''}><span>${h.esc(n.label)}</span> <small>${n.n}</small>${icon('chevron-down', 'shop-cat__chev')}</summary>
      <div class="shop-cat__panel">${link(n, h.esc(t('All {}', n.label)))}${n.children.map((c) => link(c, h.esc(c.label))).join('')}</div></details>`;
  });
  const top = tree.roots.find((n) => n.children.length && within(n));
  const sub = top ? `<nav class="shop-subcats" aria-label="${h.esc(top.label)}">${link(top, h.esc(t('All {}', top.label)))}${top.children.map((c) => link(c, h.esc(c.label))).join('')}</nav>` : '';
  const count = allCount == null ? '' : ` <small>${allCount}</small>`;
  return `<nav class="shop-cats${tree.roots.some((n) => n.children.length) ? ' shop-cats--tree' : ''}${cls ? ' ' + cls : ''}" aria-label="${t('Categories')}"><a href="${h.esc(allHref)}"${!cur ? ' aria-current="true"' : ''}>${icon('grid')}<span>${allLabel || t('All')}</span>${count}</a>${items.join('')}</nav>${sub}`;
}
// the breadcrumb of a category on the shop page: Shop › Clothing › Hoodies
function catCrumbs(path, { h, t, href, shopHref, shopLabel }) {
  if (!path || !path.length) return '';
  return `<nav class="crumbs shop-crumbs" aria-label="${t('Breadcrumb')}"><ol><li><a href="${h.esc(shopHref)}">${icon('bag')}<span>${h.esc(shopLabel || t('Shop'))}</span></a></li>${path.map((c, i) => `<li>${i === path.length - 1 ? `<span aria-current="page">${h.esc(c.label)}</span>` : `<a href="${h.esc(href(c.category))}">${h.esc(c.label)}</a>`}</li>`).join('')}</ol></nav>`;
}

// ------------------------------------------------------------------ the buy form
// is there a variant with this value of `name`, matching the other options chosen, and is it for sale?
// → 'ok' | 'out' (sold out) | 'none' (no such variant)
function avail(fam, sel, name, value) {
  let seen = false;
  for (const v of fam.variants) {
    const o = V.readOptions(v);
    if (o[name] !== value) continue;
    if (Object.entries(sel).some(([k, x]) => k !== name && x != null && o[k] !== x)) continue;
    seen = true;
    if (v.stock !== 0 && v.active !== 0) return 'ok';
  }
  return seen ? 'out' : 'none';
}
function match(fam, sel) {
  if (fam.options.some((o) => sel[o.name] == null)) return null;
  return fam.variants.find((v) => { const o = V.readOptions(v); return fam.options.every((x) => o[x.name] === sel[x.name]); }) || null;
}
// a text with a key of its own where the plain English word means something else elsewhere ("Size" of an image is
// "Formaat" in Dutch, of a T-shirt "Maat"): T('Size (option)'), English without the note
const tk = (T, key, ...a) => { const x = T(key, ...a); return x === key ? key.replace(/ \((option|price)\)$/, '') : x; };
const optLabel = (name, T) => tk(T, `${name} (option)`);
const chooseText = (o, T) => (o.kind === 'size' ? T('Choose a size') : o.kind === 'colour' ? T('Choose a colour') : o.kind === 'model' ? T('Choose a model') : T('Choose an option'));
// an option the customer must choose themselves (never preselected from the product shown): a size, and (15 Dec 2026)
// the phone a case is for
const mustChoose = (o) => o.kind === 'size' || o.kind === 'model';
function stockLine(v, fam, T) {
  if (!v) return fam.variants.some((x) => x.stock !== 0) ? ['in', T('In stock')] : ['out', T('Sold out')];
  if (v.stock === 0) return ['out', T('Sold out')];
  if (v.stock !== null && v.stock !== undefined && v.stock <= 5) return ['low', T('Only {} left', v.stock)];
  return ['in', T('In stock')];
}
// fam: variants.family(); o: { T, h, mode: 'page' | 'dialog', all: true to choose every option of fam.product
// (the cart's link to a variant), shopHref, lang }
let seq = 0;
// o.colourName(value): a colour in the page's language (the chip's text; its value stays); o.chosen (15 Dec 2026): the
// options chosen on the card that opened it ({ Model: 'iPhone 12' }, chosenFrom()), chosen here too
function buyForm(fam, { T, h, mode = 'page', all = false, shopHref = '/', lang = '', colourName = null, chosen = null }) {
  const show = (o, val) => (o.kind === 'colour' && colourName ? colourName(val) || val : val);
  const uid = `buy${fam.product.id}-${(++seq).toString(36)}`;
  const cur = V.readOptions(fam.product);
  const sel = {};
  for (const o of fam.options) {
    if (o.values.length === 1) sel[o.name] = o.values[0];
    else if (chosen && chosen[o.name] != null && o.values.includes(chosen[o.name])) sel[o.name] = chosen[o.name];
    else if (all || !mustChoose(o)) sel[o.name] = o.values.includes(cur[o.name]) ? cur[o.name] : null;
    else sel[o.name] = null;
  }
  // a preselected colour etc. that is sold out in every size stays chosen; a combination that does not exist is cleared
  for (const o of fam.options) if (sel[o.name] != null && avail(fam, sel, o.name, sel[o.name]) === 'none') sel[o.name] = null;
  const v = match(fam, sel);
  const missing = fam.options.find((o) => sel[o.name] == null);
  const shown = v || fam.product;
  const from = !v && fam.min !== fam.max;
  const cents = v ? v.price_cents : from ? fam.min : fam.product.price_cents;
  const was = v ? (v.compare_cents > v.price_cents ? v.compare_cents : 0) : !from && fam.product.compare_cents > fam.product.price_cents ? fam.product.compare_cents : 0;
  const max = (x) => (x && x.stock !== null && x.stock !== undefined ? Math.max(1, Math.min(99, x.stock)) : 99);
  const [sk, st] = stockLine(v, fam, T);
  const soldOut = (v && v.stock === 0) || (!v && !fam.variants.some((x) => x.stock !== 0));
  const data = {
    v: fam.variants.map((x) => ({ id: x.id, o: V.readOptions(x), p: x.price_cents, c: x.compare_cents > x.price_cents ? x.compare_cents : 0, s: x.stock, img: x.image || '', n: V.lineName(x) })),
    opts: fam.options.map((o) => {
      const labels = o.kind === 'colour' && colourName ? Object.fromEntries(o.values.map((v) => [v, show(o, v)]).filter(([v, l]) => l !== v)) : {};
      return { name: o.name, kind: o.kind, choose: chooseText(o, T), ...(Object.keys(labels).length ? { labels } : {}) };
    }),
    min: fam.min, max: fam.max,
    t: { in: T('In stock'), low: T('Only {} left', '{}'), out: T('Sold out'), none: T('Not available in this combination'), added: T('{} added to your cart', '{}'), cart: T('View cart') },
  };
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const fieldset = (o) => {
    const one = o.values.length === 1;
    return `<fieldset class="buy__opt is-${o.kind}${one ? ' is-one' : ''}" data-opt="${h.esc(o.name)}" data-kind="${o.kind}"${sel[o.name] == null ? ' data-missing' : ''}>
      <legend>${h.esc(optLabel(o.name, T))}${mustChoose(o) && !one ? ' <abbr class="buy__req" title="' + h.esc(T('required')) + '" aria-hidden="true">*</abbr>' : ''}<span class="buy__chosen" data-opt-chosen>${sel[o.name] != null ? ': ' + h.esc(show(o, sel[o.name])) : ''}</span></legend>
      <div class="buy__chips">${o.values.map((val) => {
        const a = avail(fam, { ...sel, [o.name]: null }, o.name, val);
        const id = `${uid}-${o.name.replace(/\W+/g, '')}-${o.values.indexOf(val)}`;
        return `<label class="buy__chip${a !== 'ok' ? ' is-' + a : ''}" for="${id}"><input type="radio" id="${id}" name="${h.esc(uid + '-' + o.name)}" value="${h.esc(val)}" data-opt-input="${h.esc(o.name)}"${sel[o.name] === val ? ' checked' : ''}${a !== 'ok' ? ' disabled' : ''}${mustChoose(o) && !one ? ' required' : ''}><span>${h.esc(show(o, val))}</span>${a === 'out' ? `<span class="sr"> (${T('Sold out')})</span>` : ''}</label>`;
      }).join('')}</div>
    </fieldset>`;
  };
  const done = `<div class="buy-done" data-buy-done hidden tabindex="-1">
    <p class="buy-done__msg">${icon('check', 'buy-done__ok')}<span><b>${T('Added to your cart')}</b><span data-buy-done-what></span></span></p>
    <div class="buy-done__actions"><a class="btn btn-red" href="/cart" data-buy-checkout>${icon('card')}<span>${T('Go to checkout')}</span></a>${mode === 'dialog'
      ? `<button type="button" class="btn btn-ghost-dark" data-buy-close>${icon('arrow-left')}<span>${T('Continue shopping')}</span></button>`
      : `<a class="btn btn-ghost-dark" href="${h.esc(shopHref)}">${icon('arrow-left')}<span>${T('Continue shopping')}</span></a>`}</div>
  </div>`;
  return `<form class="buy is-${mode}" data-buy-form data-product-id="${fam.product.id}" novalidate>
  <script type="application/json" data-buy-json>${json}</script>
  <div class="buy__price"><span class="price price-lg"><span class="price-from" data-buy-from${from ? '' : ' hidden'}>${tk(T, 'from (price)')}</span> <span data-cents="${cents}" data-buy-price>${h.money(cents)}</span></span><s class="price-was" data-buy-was${was ? '' : ' hidden'}>${was ? h.money(was) : ''}</s><small class="buy__vat">${T('incl. {}% VAT', shown.vat_rate)}</small>${mode === 'page' ? require('./payments/fx-rates').slot(T, 'in-buy') : ''}</div>
  ${unitLine(shown, h, T) ? `<p class="price-unit-lg">${unitLine(shown, h, T)}</p>` : ''}
  <p class="buy__stock is-${sk}" data-buy-stock>${icon(sk === 'out' ? 'x' : 'check')}<span>${h.esc(st)}</span></p>
  ${fam.options.map(fieldset).join('\n  ')}
  <p class="buy__hint" id="${uid}-hint" data-buy-hint role="status"${missing && !soldOut ? '' : ' hidden'}>${icon('ruler')}<span>${missing ? h.esc(chooseText(missing, T)) : ''}</span></p>
  <div class="buy__row">
    <div class="qty" data-qty>
      <button type="button" class="qty__btn" data-qty-step="-1" aria-label="${T('Less')}" disabled>${icon('minus')}</button>
      <input type="number" id="${uid}-qty" name="qty" value="1" min="1" max="${max(v)}" step="1" inputmode="numeric" aria-label="${T('Quantity')}" data-qty-input>
      <button type="button" class="qty__btn" data-qty-step="1" aria-label="${T('More')}">${icon('plus')}</button>
    </div>
    <p class="buy__total"><span>${T('Total')}</span> <b data-cents="${cents}" data-coin-inline data-buy-total>${h.money(cents)}</b></p>
  </div>
  <div class="buy__actions">
    <button type="submit" class="btn btn-red buy__add" data-buy-add aria-describedby="${uid}-hint"${missing || soldOut ? ' aria-disabled="true" disabled' : ''}>${icon('cart-plus')}<span>${T('Add to cart')}</span></button>
    ${mode === 'dialog' ? `<a class="btn btn-ghost-dark buy__view" href="${h.esc(productHref(fam.product.slug, lang) + queryOf(Object.fromEntries(Object.entries(chosen || {}).map(([k, v]) => [canonical(k), v]))))}">${icon('eye')}<span>${T('View product')}</span></a>` : `<a class="btn btn-ghost-dark buy__view" href="/cart">${icon('cart')}<span>${T('View cart')}</span></a>`}
  </div>
  ${done}
</form>`;
}

// the buy dialog's content (shop.js puts it in its <dialog>): photo, name, the buy form
function dialogBody(fam, { T, h, lang = '', catLabel = '', colourName = null, chosen = null }) {
  const img = fam.product.image || fam.images[0] || '';
  return `<div class="buy-dlg" data-buy-dlg>
  <div class="buy-dlg__img" data-buy-img>${img ? `<img src="${h.esc(img)}" alt="" width="480" height="480" decoding="async">` : '<span class="product__ph"></span>'}</div>
  <div class="buy-dlg__body">
    ${fam.product.category ? `<p class="buy-dlg__cat">${h.esc(catLabel || fam.product.category)}</p>` : ''}
    <h2 class="buy-dlg__title" id="buy-dlg-title">${h.esc(fam.base)}</h2>
    ${buyForm(fam, { T, h, mode: 'dialog', lang, colourName, chosen })}
  </div>
</div>`;
}

// ------------------------------------------------------------------ the product page
// the gallery's main photo: loaded first, with its alt text and its real size (the media library's) or a square
// (the gallery shows every variant's photos in it, so a product with variants has its own name as alt text)
const mainImg = (src, altText) => seo.img(src, altText, { eager: true, attrs: (seo.imageInfo(src) ? '' : 'width="900" height="900" ') + 'data-gallery-main' });
// o: { p, fam, T, h, cats, related, shop: { href, filters }, all, lang, alt (the main photo's alt text, ./seo.js),
// tree (categories.tree(): the menu with parents and children), path (the product's category from the top: Clothing ›
// Hoodies), swatches (the related products' colours) }
function productPage({ p, fam, T, h, cats = [], related = [], shop = { href: '/', filters: false }, all = false, lang = '', alt = '', tree = null, path = null, swatches: sw = null, colourName = null, chosen = null }) {
  const catHref = (c) => (shop.filters ? `${shop.href}?cat=${encodeURIComponent(c)}#products` : shop.href);
  const curCat = String(p.category || '').toLowerCase();
  const imgs = fam.images.length ? fam.images : [];
  const total = tree ? tree.roots.reduce((a, c) => a + c.n, 0) : cats.reduce((a, c) => a + c.n, 0);
  const trail = path && path.length ? path : p.category ? [{ category: p.category, label: p.category }] : [];
  const crumbs = `<nav class="crumbs" aria-label="${T('Breadcrumb')}"><ol>
    <li><a href="${h.esc(shop.href)}">${icon('bag')}<span>${T('Shop')}</span></a></li>
    ${trail.map((c) => `<li>${shop.filters ? `<a href="${h.esc(catHref(c.category))}">${h.esc(c.label)}</a>` : `<span>${h.esc(c.label)}</span>`}</li>`).join('')}
    <li><span aria-current="page">${h.esc(fam.base)}</span></li>
  </ol></nav>`;
  const catNav_ = !shop.filters ? '' : tree ? catNav(tree, { h, t: T, href: catHref, allHref: `${shop.href}#products`, current: p.category || '', allLabel: T('All products'), allCount: total, cls: 'pd-cats' })
    : cats.length > 1 ? `<nav class="shop-cats pd-cats" aria-label="${T('Categories')}">
    <a href="${h.esc(shop.href)}#products">${icon('grid')}<span>${T('All products')}</span> <small>${total}</small></a>${cats.map((c) => `<a href="${h.esc(catHref(c.category))}"${c.category.toLowerCase() === curCat ? ' aria-current="true"' : ''}>${h.esc(c.category)} <small>${c.n}</small></a>`).join('')}
  </nav>` : '';
  const catLabel = trail.length ? trail[trail.length - 1].label : p.category;
  const sale = fam.min === fam.max && p.compare_cents > p.price_cents;
  const gallery = `<div class="pd-gallery" data-gallery>
    <figure class="product-detail__img pd-main">${imgs.length ? mainImg(imgs[0], fam.variants.length > 1 || !alt ? fam.base : alt) : '<span class="product__ph"></span>'}${sale ? `<span class="product__badge">−${Math.round((1 - p.price_cents / p.compare_cents) * 100)}%</span>` : ''}
      ${imgs.length > 1 ? `<button type="button" class="pd-nav pd-prev" data-gallery-step="-1" aria-label="${T('Previous photo')}">${icon('chevron-left')}</button><button type="button" class="pd-nav pd-next" data-gallery-step="1" aria-label="${T('Next photo')}">${icon('chevron-right')}</button>` : ''}
    </figure>
    ${imgs.length > 1 ? `<ul class="pd-thumbs" aria-label="${T('Photos')}">${imgs.map((u, i) => `<li><button type="button" data-gallery-thumb="${h.esc(u)}" aria-label="${h.esc(T('Photo {} of {}', i + 1, imgs.length))}" aria-pressed="${i === 0}"><img src="${h.esc(u)}" alt="" loading="lazy" decoding="async" width="96" height="96"></button></li>`).join('')}</ul>` : ''}
  </div>`;
  const relHead = p.category && related.some((r) => String(r.category || '').toLowerCase() === curCat) ? T('More from {}', h.esc(catLabel)) : T('You may also like');
  return `<section class="page-head pd-head"><div class="wrap">${crumbs}<h1>${h.esc(fam.base)}</h1></div></section>
<section class="sec pd" data-product-page><div class="wrap">
  ${catNav_}
  <div class="product-detail">
    ${gallery}
    <div class="product-detail__info">
      ${p.brand ? `<p class="product__brand">${h.esc(p.brand)}</p>` : ''}
      ${p.summary ? `<p class="lead">${h.esc(p.summary)}</p>` : ''}
      ${sale ? `<p class="price-save">${T('You save {}', h.money(p.compare_cents - p.price_cents))}</p>` : ''}
      ${buyForm(fam, { T, h, mode: 'page', all, shopHref: shop.href, lang, colourName, chosen })}
      ${p.description ? `<div class="pd-desc"><h2 class="pd-h">${T('Description')}</h2><div class="prose">${p.description}</div></div>` : ''}
      <p class="pd-back"><a class="btn btn-ghost-dark btn-sm" href="${h.esc(shop.href)}">${icon('arrow-left')}<span>${T('Back to the shop')}</span></a></p>
    </div>
  </div>
  ${related.length ? `<section class="pd-related" aria-labelledby="pd-related-h">
    <div class="shop-group__head"><h2 id="pd-related-h">${relHead}</h2>${p.category && shop.filters ? `<a href="${h.esc(catHref(p.category))}">${T('View all')}${icon('arrow-right')}</a>` : ''}</div>
    ${h.collection(related.map((r) => card(r, { h, t: T, show: ['image', 'price', 'button', 'badge'], lang, swatches: sw && sw.get(famKey(r)), colourName })), { cols: 4, mobile: 'scroll', label: relHead, t: T })}
  </section>` : ''}
</div></section>`;
}

module.exports = { sizeToModel, MODEL_FIX, colourCards, splitNames, splitOn, splitSpec, canonical, paramOf, queryOf, chosenFrom, optionNames, ALIASES, DEFAULT_SPLIT, cardOptions, mustChoose,
  productHref, cardHref, cardKey, cardSql, COLOUR, CARD, manyColours, manyValues, rows, categories, famKey, card, unitLine, buyForm, dialogBody, productPage, avail, match, FAM, swatches, swatchRow, catNav, catCrumbs, SWATCHES };
