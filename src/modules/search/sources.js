'use strict';
/*
 * What the site search finds (10 Dec 2026): sources of documents, kept in one index (engine.js).
 *
 * Built in: the published pages (per language), the blog's posts and categories (per language), the shop's products
 * and product categories. A site module adds its own with addSource() (see index.js for the API). Each source is read
 * when the CMS starts and again when it changes: on the CMS's 'changed' events (pages, blog, settings), when its
 * version() is different (checked at most every 2 s, before a search) or when the module calls refresh(id). Only the
 * documents that changed are taken out of the index and put back in.
 */
const crypto = require('crypto');
const db = require('../../core/db');
const i18n = require('../../core/i18n');
const engine = require('./engine');

const strip = (h) => String(h || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const mods = () => require('../../core/modules');
const on = (id) => { try { return mods().isEnabled(id) && mods().list().some((m) => m.id === id); } catch { return false; } };
const SKIP = /^(image|src|url|href|link|icon|style|variant|layout|align|bg|color|id|type|width|height|source|sort|cols|form|provider|zoom|ratio|show|lat|lng|tone|mobile|consent|price_source|query)$/i;
const HEAD = /^(title|heading|headline|eyebrow|subtitle|question|name|label|tag|kicker)$/i;

/** The text of a page's blocks: { headings, text } (headings: titles, questions, names). */
function blockText(v, out = { headings: [], text: [] }, key = '') {
  if (typeof v === 'string') {
    if (v.includes(' ') || !/^(\/|https?:|#|mailto:|tel:|[a-z0-9_-]+$)/i.test(v)) (HEAD.test(key) ? out.headings : out.text).push(strip(v));
  } else if (Array.isArray(v)) v.forEach((x) => blockText(x, out, key));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!SKIP.test(k)) blockText(x, out, k);
  return out;
}

/**
 * The published pages with their blocks, for sources of site modules too: [{ id, lang, url, title, description, blocks }].
 * A page under an unpublished parent is left out.
 */
function publishedPages() {
  const pages = require('../pages');
  const list = db.get().prepare('SELECT id, parent_id, slug, title, status, lang, translation_of, published, meta_title, meta_description FROM pages').all();
  const byId = new Map(list.map((p) => [p.id, p]));
  const paths = pages.paths(list.map(({ published, ...p }) => p));
  const visible = (p) => { let cur = p, g = 0; while (cur && g++ < 30) { if (cur.status !== 'published') return false; cur = cur.parent_id && byId.get(cur.parent_id); } return true; };
  return list.filter((p) => paths.has(p.id) && p.published && visible(p)).map((p) => ({
    id: p.id, lang: i18n.langOf(p), url: paths.get(p.id), title: p.meta_title || p.title, name: p.title, description: p.meta_description || '',
    blocks: db.json.parse(p.published, []),
  }));
}

// ---------------------------------------------------------------- the built-in sources
// the other addresses of a product with variants (15 Dec 2026), for the fast search's alts: per value of its colour, its
// model and each other option that makes its own product (two or more values), and per colour with each model →
// [{ words: 'Glossy iPhone 13', query: '?colour=Glossy&model=iPhone%2013', image }]; the photo of its first variant for
// sale with one
function optionAlts(V, list) {
  let C = null;
  try { C = require('../shop/catalog'); } catch { return []; }
  const split = new Set(['Colour', 'Model', ...(() => { try { return C.splitNames(); } catch { return []; } })()]);
  const names = [];
  for (const v of list) for (const k of Object.keys(V.readOptions(v))) { const n = C.canonical(k); if (split.has(n) && !names.some((x) => x.key === k)) names.push({ key: k, name: n }); }
  const values = (k) => [...new Set(list.map((v) => V.readOptions(v)[k]).filter((x) => x != null && x !== '').map(String))];
  const opts = names.map((x) => ({ ...x, values: values(x.key) })).filter((x) => x.values.length > 1);
  if (!opts.length) return [];
  const photo = (want) => {
    const fit = list.filter((v) => { const o = V.readOptions(v); return Object.entries(want).every(([k, x]) => String(o[k]) === x); });
    const v = fit.find((x) => x.image && x.stock !== 0) || fit.find((x) => x.image);
    return v ? v.image : '';
  };
  const out = [];
  const add = (pairs) => { const o = Object.fromEntries(pairs.map(([x, v]) => [x.name, v])); out.push({ words: pairs.map(([, v]) => v).join(' '), query: C.queryOf(o), image: photo(Object.fromEntries(pairs.map(([x, v]) => [x.key, v]))) }); };
  for (const x of opts) for (const v of x.values) add([[x, v]]);
  const col = opts.find((x) => x.name === 'Colour'), mod = opts.find((x) => x.name === 'Model');
  if (col && mod) for (const c of col.values) for (const m of mod.values) add([[col, c], [mod, m]]);
  return out.slice(0, 200);
}

const BUILT_IN = [
  {
    id: 'pages', kinds: { page: 'Pages' }, order: 10, events: ['page', 'settings', 'menu'],
    version: () => { const r = db.get().prepare('SELECT COUNT(*) n, MAX(updated_at) u FROM pages').get(); return `${r.n}|${r.u}`; },
    list() {
      const homes = i18n.homeIds();
      return publishedPages().map((p) => {
        const t = blockText(p.blocks);
        return { id: p.id, url: p.url, title: p.title, kind: 'page', lang: p.lang, description: p.description, keywords: t.headings.join(' · '), text: t.text.join(' '),
          boost: homes.has(p.id) ? 1.1 : 1 };
      });
    },
  },
  {
    id: 'posts', kinds: { post: 'Blog posts', category: 'Categories' }, order: 40, events: ['blog', 'settings'],
    enabled: () => on('blog'),
    // published posts, also the ones whose publishing time has come since
    version: () => { try { const r = db.get().prepare("SELECT COUNT(*) n, MAX(updated_at) u FROM blog_posts WHERE status = 'published' AND (published_at IS NULL OR published_at <= ?)").get(new Date().toISOString().slice(0, 19).replace('T', ' ')); return `${r.n}|${r.u}`; } catch { return ''; } },
    list() {
      const blog = require('../blog').posts;
      const s = blog.settings();
      const out = [];
      for (const lang of i18n.languages()) {
        const posts = blog.published(lang);
        for (const p of posts) {
          out.push({ id: `${lang}:${p.id}`, url: p.url, title: p.title, kind: 'post', lang, description: p.excerpt || '', keywords: [p.category_name, p.author].filter(Boolean).join(' · '),
            text: strip(p.body), image: p.cover || '', meta: p.date_text || '' });
        }
        const used = new Map();
        for (const p of posts) if (p.category) used.set(p.category, (used.get(p.category) || 0) + 1);
        const base = `${i18n.multi() ? '/' + lang : ''}/${s.slug || 'blog'}`;
        for (const c of s.categories || []) {
          if (!used.has(c.key)) continue;
          const name = c[lang] || c.en || c.nl || c.key;
          out.push({ id: `cat:${lang}:${c.key}`, url: `${base}/category/${c.key}`, title: name, kind: 'category', lang, keywords: name, text: '', meta: String(used.get(c.key)), boost: 0.9 });
        }
      }
      return out;
    },
  },
  {
    id: 'products', kinds: { product: 'Products', category: 'Categories' }, order: 20, events: ['settings', 'product'],
    enabled: () => on('shop') && (db.getSetting('shop', {}) || {}).storefront !== false,
    version: () => {
      try {
        const r = db.get().prepare('SELECT COUNT(*) n, MAX(updated_at) u, SUM(active) a FROM products').get();
        // translations and the category tree (15 Dec 2026)
        const x = (sql) => { try { const o = db.get().prepare(sql).get(); return `${o.n}|${o.u}`; } catch { return ''; } };
        return `${r.n}|${r.u}|${r.a}|${x('SELECT COUNT(*) n, MAX(updated_at) u FROM shop_product_i18n')}|${x('SELECT COUNT(*) n, MAX(updated_at) u FROM shop_categories')}|${(() => { try { return require('../shop/catalog').splitNames().join(','); } catch { return (db.getSetting('shop', {}) || {}).colour_cards !== false; } })()}`;
      } catch { return ''; }
    },
    list() {
      let rows = [];
      try { rows = db.get().prepare('SELECT * FROM products WHERE active = 1 ORDER BY sort, id').all(); } catch { return []; }
      const cur = (db.getSetting('shop', {}) || {}).currency || 'EUR';
      const money = (c) => { try { return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: cur }).format(c / 100); } catch { return (c / 100).toFixed(2); } };
      // a product with variants (the shop's group_key: a T-shirt in black and white, S … 3XL) is one result: the address,
      // name and photo of its first variant for sale (the product's own address), its options as keywords, its prices
      let V = null;
      try { V = require('../shop/variants'); } catch { /* an older shop without variants */ }
      const groups = new Map();
      for (const p of rows) { const k = p.group_key ? 'g:' + p.group_key : 'id:' + p.id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
      // translated products (the shop's ./translate.js, 15 Dec 2026): one result per language of the site, in its words
      let TR = null, C = null;
      try { TR = require('../shop/translate'); if (!TR.hasTable()) TR = null; } catch { TR = null; }
      try { C = require('../shop/categories'); if (!C.hasTable()) C = null; } catch { C = null; }
      const langs = i18n.languages(), many = langs.length > 1;
      const catWords = (c, lang) => { if (!c) return ''; if (!C) return c; return C.pathOf(c, { lang }).map((x) => x.label).join(' · '); };
      const out = [];
      for (const list of groups.values()) {
        const p0 = list[0];
        const opts = [];
        if (V) for (const v of list) for (const x of Object.values(V.readOptions(v))) if (x && !opts.includes(String(x))) opts.push(String(x));
        const prices = list.map((v) => v.price_cents).filter((c) => c > 0);
        const min = prices.length ? Math.min(...prices) : 0, max = prices.length ? Math.max(...prices) : 0;
        const id = list.length > 1 ? 'g:' + p0.group_key : p0.id;
        // its colours (15 Dec 2026): searching "black hoodie" leads to the product with black chosen, with its photo; and
        // its models and other options that make their own product ("iphone 13 case" → ?model=iPhone%2013), each colour
        // with each model too ("glossy iphone 13")
        const altList = V && list.length > 1 ? optionAlts(V, list) : [];
        const alts = (url) => (altList.length ? altList.map((a) => ({ words: a.words, url: url + a.query, image: a.image })) : undefined);
        const doc = (p, lang, url) => ({ id: lang ? `${lang}:${id}` : id, url, title: V && list.length > 1 ? V.baseName(p) : p.name, kind: 'product', lang, description: strip(p.summary),
          keywords: [catWords(p.category, lang || i18n.defaultLang()), p.brand, ...opts].filter(Boolean).join(' · '), text: strip(p.description), image: p.image || '',
          meta: min ? (max > min ? `${money(min)} – ${money(max)}` : money(min)) : '', alts: alts(url) });
        const tr = TR ? langs.map((l) => TR.localize([p0], l)[0]) : [];
        if (!tr.some((x) => x && x._lang)) { out.push(doc(p0, '', '/product/' + p0.slug)); continue; }
        if (!many) { out.push(doc(tr[0], '', '/product/' + p0.slug)); continue; }
        langs.forEach((l, i) => out.push(doc(tr[i], l, (i === 0 ? '' : '/' + l) + '/product/' + p0.slug)));
      }
      // the product categories: the page with the products block that lets visitors choose a category (?cat=)
      const shopPage = productsPage();
      if (shopPage) {
        // the tree (15 Dec 2026): a parent counts the products under it, its children name it in their keywords
        if (C) {
          // counted as the shop counts them: every colour of a product with colour cards on (15 Dec 2026), every model …
          const split = (() => { try { return require('../shop/catalog').splitOn(); } catch { return []; } })();
          for (const n of C.tree(db.get(), { lang: shopPage.lang, split }).flat) out.push({ id: 'cat:' + n.category.toLowerCase(), url: `${shopPage.url}?cat=${encodeURIComponent(n.category)}`, title: n.label, kind: 'category', lang: shopPage.lang,
            keywords: [n.label, n.category !== n.label ? n.category : '', ...C.pathOf(n.category, { lang: shopPage.lang }).slice(0, -1).map((x) => x.label)].filter(Boolean).join(' · '), text: '', meta: String(n.n), boost: 0.9 });
        } else {
          const cats = new Map();
          for (const list of groups.values()) { const c = String(list[0].category || '').trim(); if (c) { const k = c.toLowerCase(); if (!cats.has(k)) cats.set(k, { name: c, n: 0 }); cats.get(k).n++; } }
          for (const [k, c] of cats) out.push({ id: 'cat:' + k, url: `${shopPage.url}?cat=${encodeURIComponent(c.name)}`, title: c.name, kind: 'category', lang: shopPage.lang, keywords: c.name, text: '', meta: String(c.n), boost: 0.9 });
        }
      }
      return out;
    },
  },
];

/** The published page with a products block that has its filters on (the shop's overview), or null. */
function productsPage() {
  try {
    for (const p of publishedPages()) if ((Array.isArray(p.blocks) ? p.blocks : []).some((b) => b && b.type === 'products' && b.data && b.data.filters && !b.hidden)) return p;
  } catch { /* no pages */ }
  return null;
}

// ---------------------------------------------------------------- the registry
const index = engine.createIndex();
const sources = new Map();       // id → { def, dirty, seen: Map(key → hash), version, checked }
let started = false;
let lastBuild = { at: null, ms: 0 };
const KIND_ORDER = new Map();

function addSource(def) {
  if (!def || typeof def.id !== 'string' || !/^[a-z0-9][a-z0-9_.-]{0,40}$/i.test(def.id)) throw new Error('search.addSource: an id (letters, digits, - _ .) is needed');
  if (typeof def.list !== 'function') throw new Error(`search.addSource(${def.id}): list() is needed`);
  const old = sources.get(def.id);
  const entry = { def, dirty: true, seen: old ? old.seen : new Map(), version: null, checked: 0 };
  sources.set(def.id, entry);
  let n = 50;
  for (const k of Object.keys(def.kinds || {})) if (!KIND_ORDER.has(k)) KIND_ORDER.set(k, def.order != null ? def.order : n++);
  // changed: an EventEmitter ('change' or 'changed') or a function that takes a callback
  const ping = () => refresh(def.id);
  try {
    if (def.changed && typeof def.changed.on === 'function') { def.changed.on('change', ping); def.changed.on('changed', ping); }
    else if (typeof def.changed === 'function') def.changed(ping);
  } catch (e) { console.error(`[search] ${def.id}: ${e.message}`); }
  if (started) schedule();
  return { refresh: ping, remove: () => removeSource(def.id) };
}

function removeSource(id) {
  const s = sources.get(id);
  if (!s) return false;
  for (const key of s.seen.keys()) index.remove(key);
  sources.delete(id);
  return true;
}

/** Marks a source (or every source) to be read again; it is, shortly after and before the next search. */
function refresh(id) {
  for (const [sid, s] of sources) if (!id || sid === id) s.dirty = true;
  schedule();
}

let timer = null;
function schedule() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; try { sync(); } catch (e) { console.error('[search] index:', e.message); } }, 150);
  if (timer.unref) timer.unref();
}

const hashOf = (d) => crypto.createHash('sha1').update(JSON.stringify([d.url, d.title, d.kind, d.lang, d.description, d.keywords, d.text, d.image, d.meta, d.boost, d.external, d.alts || null])).digest('base64');

/** Which sources replace a built-in one (a site module's own articles instead of the blog's posts). */
const replaced = () => { const out = new Set(); for (const s of sources.values()) for (const r of [].concat(s.def.replaces || [])) out.add(r); return out; };

/** Reads the sources that changed and updates the index with what changed in them. */
function sync({ force = false } = {}) {
  started = true;
  const t0 = process.hrtime.bigint();
  const now = Date.now();
  const gone = replaced();
  let changed = 0;
  for (const [id, s] of sources) {
    const def = s.def;
    let active = !gone.has(id);
    try { if (active && typeof def.enabled === 'function') active = Boolean(def.enabled()); } catch { active = false; }
    if (!active) { if (s.seen.size) { for (const key of s.seen.keys()) index.remove(key); s.seen.clear(); changed++; } s.dirty = true; continue; }
    if (!force && !s.dirty && typeof def.version === 'function' && now - s.checked > 2000) {
      s.checked = now;
      let v = null; try { v = String(def.version()); } catch { v = null; }
      if (v !== s.version) s.dirty = true;
    }
    if (!force && !s.dirty) continue;
    let list = [];
    try {
      const v = typeof def.version === 'function' ? String(def.version()) : null;
      list = def.list() || [];
      s.version = v; s.checked = now;
    } catch (e) { console.error(`[search] source ${id}: ${e.message}`); s.dirty = false; continue; }
    s.dirty = false;
    const next = new Map();
    for (const raw of list) {
      if (!raw || !raw.url || !raw.title) continue;
      const doc = { ...raw, kind: raw.kind || Object.keys(def.kinds || {})[0] || id, lang: raw.lang != null ? raw.lang : (def.lang || ''), source: id,
        text: typeof raw.text === 'string' ? raw.text : '', keywords: Array.isArray(raw.keywords) ? raw.keywords.join(' · ') : (raw.keywords || raw.tags || raw.headings || '') };
      if (Array.isArray(doc.keywords)) doc.keywords = doc.keywords.join(' · ');
      const key = `${id}\u0000${raw.id != null ? raw.id : raw.url}`;
      if (next.has(key)) continue;
      const h = hashOf(doc);
      next.set(key, h);
      if (s.seen.get(key) !== h) { index.add({ ...doc, key }); changed++; }
    }
    for (const key of s.seen.keys()) if (!next.has(key)) { index.remove(key); changed++; }
    s.seen = next;
  }
  if (changed) setImmediate(() => index.warm());
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  if (changed || !lastBuild.at) lastBuild = { at: new Date().toISOString(), ms: Math.round(ms * 10) / 10, changed };
  return changed;
}

/** Before a search: the sources that changed (checked at most every 2 s each). */
function fresh() {
  if (!started) return sync();
  let due = false;
  const now = Date.now();
  for (const s of sources.values()) if (s.dirty || (typeof s.def.version === 'function' && now - s.checked > 2000)) { due = true; break; }
  return due ? sync() : 0;
}

/** The kinds the sources have: [{ kind, label, source }] in their order. */
function kinds() {
  const gone = replaced();
  const out = [];
  for (const [id, s] of sources) {
    if (gone.has(id)) continue;
    for (const [kind, label] of Object.entries(s.def.kinds || { [id]: s.def.label || id })) if (!out.some((x) => x.kind === kind)) out.push({ kind, label, source: id });
  }
  return out.sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind));
}
const kindOrder = (k) => (KIND_ORDER.has(k) ? KIND_ORDER.get(k) : 99);

/** A kind's name in a language: the source's label ({ en, nl, … } or one text), else the kind itself. A source added
 *  later names a kind it shares with an earlier one (a site module calls the blog's posts "News"). */
function kindLabel(kind, lang, T) {
  for (const s of [...sources.values()].reverse()) {
    const l = (s.def.kinds || {})[kind];
    if (l == null) continue;
    if (typeof l === 'object') return l[lang] || l.en || Object.values(l)[0] || kind;
    return T ? T(lang, l) : l;
  }
  return kind;
}

/** The source that names a kind (the last one that declares it), e.g. 'pages', or a site module's. */
function kindOwner(kind) {
  for (const [id, s] of [...sources].reverse()) if ((s.def.kinds || {})[kind] != null) return id;
  return '';
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  require('../../core/events').on('changed', ({ what } = {}) => {
    // a source that listens for this change reads again; every other one checks its version() before the next search
    for (const [, s] of sources) { if ((s.def.events || []).includes(what) || what === 'settings') s.dirty = true; else s.checked = 0; }
    schedule();
  });
}

for (const def of BUILT_IN) addSource(def);

module.exports = { index, addSource, removeSource, refresh, sync, fresh, kinds, kindOrder, kindLabel, kindOwner, listen, publishedPages, blockText, strip, stats: () => ({ ...index.stats(), sources: sources.size, build: lastBuild }), _sources: sources };
