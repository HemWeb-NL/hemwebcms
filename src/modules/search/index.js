'use strict';
/*
 * Site search and sitemaps, standard on every site.
 *
 *   /search?q=…        (/<lang>/search on a site with several languages) the results page: server-rendered (works
 *                      without JavaScript), in the site's theme, per language, a filter per kind, 20 a page, noindex.
 *   /search.json?q=…&lang=…   the instant search: the best results grouped by kind, with the words to mark; a
 *                      few milliseconds on the server (Server-Timing), for the box that searches while you type.
 *   the instant search on every page: the theme's search button (ctx.searchHref, or any element with
 *                      data-cms-search-open), "/" or Ctrl/Cmd+K open a search window; a search form of the site
 *                      (role="search", action …/search) gets its results under the field while typing (public/site/search.js).
 *   /sitemap.xml       every published page (with its translations as hreflang), blog post and product, for
 *                      search engines; announced in robots.txt.
 *   /sitemap           (/<lang>/sitemap) the same as a readable page for visitors.
 * A site module that announces its own /sitemap.xml in robots.txt keeps it (this one steps aside).
 *
 * The index (engine.js) is in memory: built when the CMS starts, and when content changes only what changed is
 * taken out and put back (sources.js). Pages, blog posts and categories, products and product categories are built
 * in; a site module adds its own content and special lookups (10 Dec 2026):
 *
 *   const search = require('<cms>/src/modules/search');      // e.g. createRequire(<CODE_DIR>/server.js)('./src/modules/search')
 *   search.addSource({
 *     id: 'games',                                  // unique
 *     kinds: { game: { en: 'Games', nl: 'Games' } }, // the kinds its documents have, with their name per language
 *     list() { return [{ id, url, title, text, kind: 'game', lang: 'en', description?, keywords?, image?, meta?, boost?, external? }]; },
 *     changed?: emitter,                            // an EventEmitter ('change'), or fn(callback); or call refresh('games')
 *     version?: () => 'v1',                         // cheap: when it returns something else, list() is read again
 *     events?: ['blog'],                            // the CMS's changes (ctx.events 'changed': page, blog …) it follows
 *     enabled?: () => true,                         // false: its documents are left out
 *     replaces?: ['posts'],                         // built-in sources it takes the place of (pages, posts, products)
 *     order?: 30,                                   // where its kinds come in the results (pages 10, products 20, posts 40)
 *   });
 *   search.addQueryHook({ id: 'explorer', run(q, { lang }) { return { url, title, text?, exact? } | [...] | null; } });
 *       a lookup before the index (a block height, an order number …): shown first as "Go to"; exact: the results page
 *       sends the visitor straight there.
 *   search.query(q, { lang, kinds, limit, offset }) → { took, total, counts, items: [{ url, title, kind, … }] }
 *   search.refresh(id?), search.removeSource(id), search.kinds(), search.publishedPages(), search.blockText(blocks)
 *
 * Switched off (the module, or "Site search" under Search in the admin), /search, /search.json and the search button
 * are gone (a site module's own /search can answer instead).
 */
const db = require('../../core/db');
const i18n = require('../../core/i18n');
const config = require('../../core/config');
const { esc } = require('../../core/security');
const engine = require('./engine');
const sources = require('./sources');
const stats = require('./stats');
const { T, browser } = require('./strings');

const NL_ADMIN = (() => { try { return require('./i18n-search.nl.json'); } catch { return {}; } })();
const A = (L, s, ...a) => { let x = String(L || '').startsWith('nl') ? (NL_ADMIN[s] ?? s) : s; for (const v of a) x = x.replace('{}', v); return x; };
const strip = sources.strip;
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mods = () => require('../../core/modules');
const on = (id) => { try { return mods().isEnabled(id) && mods().list().some((m) => m.id === id); } catch { return false; } };
const base = () => String((db.getSetting('site', {}) || {}).public_url || config.SITE_URL || '').replace(/\/$/, '');
const prefix = (lang) => (i18n.multi() ? '/' + lang : '');
const PER_PAGE = 20;

// ---------- settings (Search in the admin) ----------
function settings() {
  const s = db.getSetting('search', {}) || {};
  return { enabled: s.enabled !== false, excluded: Array.isArray(s.excluded) ? s.excluded.map(String) : [], synonyms: String(s.synonyms || ''), log: s.log !== false };
}
/** The public search is on: the module and its switch. */
function publicOn() { return on('search') && settings().enabled; }

// synonyms: one group a line, "laptop, notebook, computer"; every word of a group finds the others
let synCache = { src: null, map: new Map() };
function synonyms() {
  const src = settings().synonyms;
  if (synCache.src === src) return synCache.map;
  const map = new Map();
  for (const line of src.split(/\r?\n/)) {
    const group = line.split(/[,;=|]/).map((x) => engine.fold(x).trim()).filter(Boolean);
    if (group.length < 2) continue;
    for (const w of group) {
      const key = engine.queryTokens(w)[0];
      if (!key) continue;
      map.set(key, [...new Set([...(map.get(key) || []), ...group.filter((x) => x !== w)])]);
    }
  }
  synCache = { src, map };
  return map;
}

// ---------- special lookups (site modules) ----------
const hooks = new Map();
function addQueryHook(h) {
  if (!h || typeof h.id !== 'string' || typeof h.run !== 'function') throw new Error('search.addQueryHook: { id, run(q, { lang }) } is needed');
  hooks.set(h.id, h);
  return () => hooks.delete(h.id);
}
function runHooks(q, lang) {
  const out = [];
  for (const h of hooks.values()) {
    try {
      const r = h.run(q, { lang });
      for (const x of [].concat(r || [])) if (x && x.url && x.title && /^(\/(?!\/)|https?:\/\/)/.test(String(x.url))) out.push({ url: String(x.url), title: String(x.title), text: String(x.text || ''), exact: Boolean(x.exact), kind: 'goto', hook: h.id });
    } catch (e) { console.error(`[search] hook ${h.id}: ${e.message}`); }
  }
  return out.slice(0, 3);
}

// ---------- searching ----------
function search(q, { lang = i18n.defaultLang(), kinds = null, limit = 10, offset = 0 } = {}) {
  const t0 = process.hrtime.bigint();
  sources.fresh();
  const r = sources.index.query(q, { lang, kinds, exclude: settings().excluded, limit, offset, synonyms: synonyms() });
  const took = Number(process.hrtime.bigint() - t0) / 1e6;
  return { ...r, took };
}

/** A result as the browser and the results page get it: the title and a snippet, each with the places to mark. */
function item(r, res) {
  const d = r.doc;
  const sn = engine.snippet(d, res.tokens, res.terms);
  const at = engine.alt(d, res.tokens);   // a product's colour named in the query: that colour (15 Dec 2026)
  return { url: at.url, title: d.title, tm: engine.marks(d.title, res.tokens, res.terms), s: sn.text, sm: sn.marks, kind: d.kind, image: at.image, meta: d.meta || '', ...(d.external ? { ext: 1 } : {}) };
}

/** The public API: search.query(q, { lang, kinds, limit, offset }). */
function query(q, opts = {}) {
  const res = search(q, opts);
  return { took: res.took, total: res.total, counts: res.counts, items: res.items.map((r) => ({ ...item(r, res), score: r.score, description: r.doc.description })) };
}

const kindLabel = (kind, lang) => sources.kindLabel(kind, lang, T);
// one result's kind on the results page: "Page", not the group's "Pages" (unless a site module names the kind)
const ONE = { page: 'Page', post: 'Blog post', product: 'Product', category: 'Category' };
const itemLabel = (kind, lang) => (ONE[kind] && ['pages', 'posts', 'products'].includes(sources.kindOwner(kind)) ? T(lang, ONE[kind]) : kindLabel(kind, lang));
const marked = (text, ranges) => {
  let out = '', pos = 0;
  for (const [a, b] of ranges || []) { if (a < pos) continue; out += esc(text.slice(pos, a)) + '<mark>' + esc(text.slice(a, b)) + '</mark>'; pos = b; }
  return out + esc(text.slice(pos));
};
const langOf = (req) => (i18n.multi() ? (i18n.languages().includes(req.params.lang) ? req.params.lang : i18n.preferred(req.get('accept-language'))) : i18n.defaultLang());
const searchPath = (lang) => `${prefix(lang)}/search`;
const pageUrl = (lang, p) => { const u = new URLSearchParams(); if (p.q) u.set('q', p.q); if (p.kind) u.set('kind', p.kind); if (p.page > 1) u.set('page', String(p.page)); const s = u.toString(); return searchPath(lang) + (s ? '?' + s : ''); };

const ICON = '<svg class="cms-search-ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 16l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const EXT = '<svg class="cms-search-ext" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path d="M14 5h5v5M19 5l-8 8M17 14v5H5V7h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function searchHtml({ q, lang, kind, page }) {
  const hooksFound = q ? runHooks(q, lang) : [];
  const res = q ? search(q, { lang, kinds: kind ? [kind] : null, limit: PER_PAGE, offset: (page - 1) * PER_PAGE }) : { total: 0, items: [], counts: {} };
  const all = Object.values(res.counts || {}).reduce((a, b) => a + b, 0);
  const pages = Math.max(1, Math.ceil(res.total / PER_PAGE));
  const order = Object.keys(res.counts || {}).sort((a, b) => sources.kindOrder(a) - sources.kindOrder(b));
  const count = !q ? '' : all === 1 ? T(lang, '1 result for “{}”', esc(q)) : all ? T(lang, '{} results for “{}”', all, esc(q)) : T(lang, 'Nothing found for “{}”.', esc(q));
  return `<section class="page-head cms-search-head"><div class="wrap">
  <h1>${esc(T(lang, 'Search'))}</h1>
  <form class="cms-search-form" action="${searchPath(lang)}" method="get" role="search">
    <label class="sr" for="cms-search-q">${esc(T(lang, 'Search this site'))}</label>
    <input id="cms-search-q" type="search" name="q" value="${esc(q)}" placeholder="${esc(T(lang, 'What are you looking for?'))}" autocomplete="off" maxlength="100"${q ? '' : ' autofocus'}>
    ${kind ? `<input type="hidden" name="kind" value="${esc(kind)}">` : ''}
    <button class="btn btn-red" type="submit">${esc(T(lang, 'Search'))}</button>
  </form></div></section>
<section class="cms-search-results"><div class="wrap">
  ${hooksFound.length ? `<ul class="cms-search-goto">${hooksFound.map((h) => `<li><a href="${esc(h.url)}"><span class="cms-search-kind">${esc(T(lang, 'Go to'))}</span><strong>${esc(h.title)}</strong>${h.text ? `<span>${esc(h.text)}</span>` : ''}</a></li>`).join('')}</ul>` : ''}
  ${q ? `<p class="cms-search-count" role="status">${count}${res.took != null && q ? ` <small>(${res.took < 1 ? '<1' : Math.round(res.took)} ms)</small>` : ''}</p>` : ''}
  ${order.length > 1 ? `<nav class="cms-search-kinds" aria-label="${esc(T(lang, 'Filter by kind'))}"><a href="${esc(pageUrl(lang, { q }))}"${kind ? '' : ' aria-current="true"'}>${esc(T(lang, 'Everything'))} <span>${all}</span></a>${order.map((k) => `<a href="${esc(pageUrl(lang, { q, kind: k }))}"${k === kind ? ' aria-current="true"' : ''}>${esc(kindLabel(k, lang))} <span>${res.counts[k]}</span></a>`).join('')}</nav>` : ''}
  ${res.items.length ? `<ol class="cms-search-list" start="${(page - 1) * PER_PAGE + 1}">${res.items.map((r) => {
    const x = item(r, res);
    return `<li class="cms-search-item">${x.image ? `<img src="${esc(x.image)}" alt="" loading="lazy">` : ''}<div><span class="cms-search-kind">${esc(itemLabel(x.kind, lang))}${x.meta ? ` · ${esc(x.meta)}` : ''}</span><h2><a href="${esc(x.url)}"${x.ext ? ' target="_blank" rel="noopener"' : ''}>${marked(x.title, x.tm)}</a>${x.ext ? EXT : ''}</h2>${x.s ? `<p>${marked(x.s, x.sm)}</p>` : ''}</div></li>`;
  }).join('')}</ol>`
    : q && !hooksFound.length ? `<p>${esc(T(lang, 'Try other words, or look in the'))} <a href="${prefix(lang)}/sitemap">${esc(T(lang, 'sitemap'))}</a>.</p>` : ''}
  ${pages > 1 ? `<nav class="cms-search-pages" aria-label="${esc(T(lang, 'Search result pages'))}">${page > 1 ? `<a rel="prev" href="${esc(pageUrl(lang, { q, kind, page: page - 1 }))}">← ${esc(T(lang, 'Previous'))}</a>` : '<span></span>'}<span>${esc(T(lang, 'Page {} of {}', page, pages))}</span>${page < pages ? `<a rel="next" href="${esc(pageUrl(lang, { q, kind, page: page + 1 }))}">${esc(T(lang, 'Next'))} →</a>` : '<span></span>'}</nav>` : ''}
</div></section>`;
}

// ---------- what is public, for the sitemaps: pages, blog posts, products ----------
function publicPages() {
  const list = db.get().prepare('SELECT id, translation_of, published_at, updated_at FROM pages').all();
  const byId = new Map(list.map((p) => [p.id, p]));
  return sources.publishedPages().map((p) => { const r = byId.get(p.id) || {}; return { id: p.id, group: r.translation_of || p.id, lang: p.lang, title: p.title, url: p.url, lastmod: (r.published_at || r.updated_at || '').slice(0, 10), description: p.description, text: sources.blockText(p.blocks).text.join(' ') }; });
}
function blogPosts(lang) {
  if (!on('blog')) return [];
  try { return require('../blog').posts.published(lang).map((p) => ({ lang, title: p.title, url: p.url, lastmod: String(p.updated_at || p.published_at || '').slice(0, 10) })); } catch { return []; }
}
function products() {
  if (!on('shop')) return [];
  try { return db.get().prepare('SELECT slug, name, updated_at FROM products WHERE active = 1').all().map((p) => ({ title: p.name, url: '/product/' + p.slug, lastmod: String(p.updated_at || '').slice(0, 10) })); } catch { return []; }
}

// another route for /sitemap.xml on the same app (a site module set up after this one)
const appRoutes = (req, p) => { const st = (req && req.app && ((req.app._router && req.app._router.stack) || (req.app.router && req.app.router.stack))) || []; return st.filter((l) => l.route && [].concat(l.route.path).includes(p)).length; };
const otherSitemap = (req) => (req ? appRoutes(req, '/sitemap.xml') > 1 : false) || Boolean(mods().runtimeRoute && mods().runtimeRoute('/sitemap.xml')) || mods().list().some((m) => m.id !== 'search' && typeof m.robots === 'function' && mods().isEnabled(m.id) && (() => { try { return (m.robots() || []).some((l) => /^sitemap:\s*\S*\/sitemap\.xml\s*$/i.test(l)); } catch { return false; } })());

function sitemapXml(origin) {
  const pages = publicPages();
  const groups = new Map();
  for (const p of pages) { if (!groups.has(p.group)) groups.set(p.group, []); groups.get(p.group).push(p); }
  const urls = pages.map((p) => {
    const alts = i18n.multi() ? (groups.get(p.group) || []).filter((x) => x.lang) : [];
    return `<url><loc>${xml(origin + p.url)}</loc>${p.lastmod ? `<lastmod>${p.lastmod}</lastmod>` : ''}${alts.length > 1 ? alts.map((a) => `<xhtml:link rel="alternate" hreflang="${a.lang}" href="${xml(origin + a.url)}"/>`).join('') : ''}</url>`;
  });
  for (const lang of i18n.languages()) for (const p of blogPosts(lang)) urls.push(`<url><loc>${xml(origin + p.url)}</loc>${p.lastmod ? `<lastmod>${p.lastmod}</lastmod>` : ''}</url>`);
  // the shop's products and categories as its SEO gives them (one address per product, photos, languages), 10 Dec 2026
  const shopUrls = (() => { try { return on('shop') && require('../shop/seo').ownsProducts() ? require('../shop/seo').sitemapUrls(origin) : null; } catch { return null; } })();
  if (shopUrls) urls.push(...shopUrls);
  for (const p of shopUrls ? [] : products()) urls.push(`<url><loc>${xml(origin + p.url)}</loc>${p.lastmod ? `<lastmod>${p.lastmod}</lastmod>` : ''}</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml"${shopUrls ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"' : ''}>\n${[...new Set(urls)].join('\n')}\n</urlset>\n`;
}

function sitemapHtml(lang) {
  const pages = publicPages().filter((p) => p.lang === lang).sort((a, b) => a.url.localeCompare(b.url));
  const depth = (u) => Math.max(0, u.replace(prefix(lang), '').split('/').filter(Boolean).length - 1);
  const posts = blogPosts(lang), prods = products();
  const sec = (title, items) => (items.length ? `<section class="cms-sitemap-sec"><h2>${title}</h2><ul>${items.join('')}</ul></section>` : '');
  return `<section class="page-head"><div class="wrap"><h1>${esc(T(lang, 'Sitemap'))}</h1><p class="lead">${esc(T(lang, 'All pages of this site'))}</p></div></section>
<section class="cms-sitemap"><div class="wrap">
  ${sec(esc(T(lang, 'Pages')), pages.map((p) => `<li class="d${Math.min(depth(p.url), 4)}"><a href="${esc(p.url)}">${esc(p.title)}</a></li>`))}
  ${sec(esc(T(lang, 'Blog posts')), posts.map((p) => `<li><a href="${esc(p.url)}">${esc(p.title)}</a></li>`))}
  ${sec(esc(T(lang, 'Products')), prods.slice(0, 1000).map((p) => `<li><a href="${esc(p.url)}">${esc(p.title)}</a></li>`))}
</div></section>`;
}

const STYLE = '<style>.cms-search-form{display:flex;gap:.5rem;flex-wrap:wrap;max-width:40rem;margin-top:1rem}.cms-search-form input{flex:1 1 14rem;min-width:0;font:inherit;padding:.7rem .9rem;border:1.5px solid currentColor;border-radius:12px;background:#fff;color:#1d1f23}.cms-search-results .wrap,.cms-sitemap .wrap{padding-top:1.5rem;padding-bottom:3rem}.cms-search-count small{opacity:.6}.cms-search-kinds{display:flex;flex-wrap:wrap;gap:.4rem;margin:.5rem 0 1rem}.cms-search-kinds a{display:inline-flex;gap:.35rem;align-items:center;padding:.3rem .75rem;border:1px solid var(--cms-search-border,rgba(127,127,127,.35));border-radius:999px;text-decoration:none;color:inherit;font-size:.9rem}.cms-search-kinds a[aria-current]{background:var(--cms-search-accent,currentColor);border-color:var(--cms-search-accent,currentColor);color:var(--cms-search-accent-fg,#fff)}.cms-search-kinds a span{opacity:.7;font-variant-numeric:tabular-nums}.cms-search-goto{list-style:none;padding:0;margin:0 0 1rem;max-width:48rem}.cms-search-goto a{display:grid;gap:.15rem;padding:.8rem 1rem;border:1.5px solid var(--cms-search-accent,currentColor);border-radius:12px;text-decoration:none;color:inherit}.cms-search-goto span{opacity:.8}.cms-search-list{list-style:none;padding:0;margin:1rem 0;display:grid;gap:1.25rem;max-width:48rem}.cms-search-item{display:flex;gap:1rem;align-items:flex-start}.cms-search-item img{width:6rem;height:4.5rem;object-fit:cover;border-radius:8px;flex:none}.cms-search-item h2{font-size:1.15rem;margin:.1rem 0 .3rem}.cms-search-item h2 svg{margin-left:.3rem;vertical-align:-2px;opacity:.6}.cms-search-item p{margin:0;opacity:.85}.cms-search-kind{font-size:.8rem;opacity:.7}.cms-search-item mark,.cms-search-goto mark{background:var(--cms-search-mark,rgba(225,6,0,.15));color:inherit;padding:0 .1em;border-radius:3px}.cms-search-pages{display:flex;justify-content:space-between;align-items:center;gap:1rem;max-width:48rem;margin-top:1.5rem}.cms-sitemap-sec{margin-bottom:2rem}.cms-sitemap-sec ul{columns:18rem;column-gap:2rem;padding-left:1.1rem}.cms-sitemap-sec li{break-inside:avoid;margin:.2rem 0}.cms-sitemap-sec li.d1{margin-left:1rem}.cms-sitemap-sec li.d2{margin-left:2rem}.cms-sitemap-sec li.d3,.cms-sitemap-sec li.d4{margin-left:3rem}.cms-search-box{display:flex;gap:.5rem;flex-wrap:wrap}.cms-search-box input{flex:1 1 14rem;min-width:0;font:inherit;padding:.7rem .9rem;border:1.5px solid #c9ccd1;border-radius:12px}@media (max-width:640px){.cms-search-item img{width:3.5rem;height:3.5rem}}</style>';

// ---------- the browser's files (public/site/search.{js,css}): their version in the address, so an update reaches everyone
const assetUrl = (file) => require('../../core/asset-version').url(`/site-assets/${file}`, `site/${file}`);
const instant = (c) => publicOn() && !c.edit && !c.draft && !/^\/admin(\/|$)/.test(c.path || '');

// ---------- admin: Search (settings, the index, what visitors search) ----------
const uiLang = (req) => (req.user && req.user.ui_lang) || i18n.defaultLang();
const field = (label, input, hint = '') => `<label class="field"><span>${esc(label)}</span>${input}${hint ? `<small class="muted">${esc(hint)}</small>` : ''}</label>`;

function adminScreen(req, res, note = '') {
  const L = uiLang(req), s = settings(), st = sources.stats(), rep = stats.report(30), kinds = sources.kinds();
  sources.fresh();
  const t = (x, ...a) => esc(A(L, x, ...a));
  const table = (rows, cols) => (rows.length ? `<table class="table"><thead><tr>${cols.map((c) => `<th${c.r ? ' style="text-align:right"' : ''}>${t(c.label)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td${c.r ? ' style="text-align:right;font-variant-numeric:tabular-nums"' : ''}>${esc(c.get(r))}</td>`).join('')}</tr>`).join('')}</tbody></table>` : `<p class="muted">${t('Nothing yet.')}</p>`);
  res.screen(`<div class="search-admin">
${note ? `<p class="card" role="status">${esc(note)}</p>` : ''}
<form class="card" method="post" action="/admin/screen/search/">
  <h2>${t('Site search')}</h2>
  <label class="check"><input type="checkbox" name="enabled" value="1"${s.enabled ? ' checked' : ''}> ${t('Visitors can search the site (the search button, the search window and /search)')}</label>
  <h3>${t('What it finds')}</h3>
  ${kinds.map((k) => `<label class="check"><input type="checkbox" name="kind_${esc(k.kind)}" value="1"${s.excluded.includes(k.kind) ? '' : ' checked'}> ${esc(A(L, typeof k.label === 'object' ? (k.label[L] || k.label.en || k.kind) : k.label))} <small class="muted">(${esc(k.kind)})</small></label>`).join('')}
  ${field(A(L, 'Synonyms'), `<textarea name="synonyms" rows="5" placeholder="${esc(A(L, 'laptop, notebook, computer'))}">${esc(s.synonyms)}</textarea>`, A(L, 'One group per line, separated by commas: each word also finds the others.'))}
  <label class="check"><input type="checkbox" name="log" value="1"${s.log ? ' checked' : ''}> ${t('Keep what visitors search for (anonymous: no IP address, per day)')}</label>
  <p><button class="btn btn-red">${t('Save')}</button></p>
</form>
<div class="card">
  <h2>${t('The index')}</h2>
  <p>${t('{} documents, {} words, {} sources.', st.docs, st.terms, st.sources)} ${st.build && st.build.at ? t('Last change: {} ({} ms).', String(st.build.at).replace('T', ' ').slice(0, 19), st.build.ms) : ''}</p>
  <form method="post" action="/admin/screen/search/rebuild"><button class="btn">${t('Rebuild the index')}</button></form>
</div>
<div class="card">
  <h2>${t('What visitors search for')}</h2>
  <p class="muted">${t('The last {} days: {} searches, {} without results.', rep.days, rep.searches, rep.without)}</p>
  <h3>${t('Most searched')}</h3>
  ${table(rep.top, [{ label: 'Search', get: (r) => r.q }, { label: 'Times', get: (r) => r.n, r: 1 }, { label: 'Results', get: (r) => r.hits, r: 1 }])}
  <h3>${t('Without results')}</h3>
  ${table(rep.none, [{ label: 'Search', get: (r) => r.q }, { label: 'Times', get: (r) => r.n, r: 1 }])}
  <form method="post" action="/admin/screen/search/clear"><button class="btn">${t('Clear the report')}</button></form>
</div>
</div>`, { title: A(L, 'Search') });
}

// ---------------------------------------------------------------- the module
module.exports = {
  id: 'search', name: 'Search and sitemaps',
  description: 'Site search: instant results while typing (pages, blog posts, products, categories and what site modules add), the search button with "/" and Ctrl+K, the /search page per language and a report of what visitors search; and sitemaps: /sitemap.xml for search engines (with translations) and the readable /sitemap page.',
  permissions: {},
  admin: [{ id: 'search', label: 'Search', icon: 'search', perm: 'settings.manage', order: 60, group: 'Content', screen: '/' }],
  migrations: [stats.migration],
  blocks: {
    'search-box': {
      label: 'Search box', icon: 'search', group: 'Content', description: 'A search field that searches the whole site',
      fields: [{ name: 'title', type: 'text', label: 'Title' }, { name: 'placeholder', type: 'text', label: 'Placeholder' }],
      defaults: { title: '', placeholder: '' },
      render(data, ctx) {
        const lang = ctx.lang || i18n.defaultLang();
        return `<section class="block cms-search-block"><div class="wrap">${data.title ? `<h2${ctx.f ? ' ' + ctx.f('title') : ''}>${esc(data.title)}</h2>` : ''}<form class="cms-search-box" action="${prefix(lang)}/search" method="get" role="search"><label class="sr" for="sb-${esc(ctx.id || 'q')}">${esc(T(lang, 'Search this site'))}</label><input id="sb-${esc(ctx.id || 'q')}" type="search" name="q" placeholder="${esc(data.placeholder || T(lang, 'What are you looking for?'))}" maxlength="100" autocomplete="off"><button class="btn btn-red" type="submit">${esc(T(lang, 'Search'))}</button></form></div></section>`;
      },
    },
  },
  robots() { const b = base(); return b && !otherSitemap() ? [`Sitemap: ${b}/sitemap.xml`] : []; },

  // the instant search on every public page: its stylesheet, its texts and its script
  pageHead(c) { return instant(c) ? `<link rel="stylesheet" href="${assetUrl('search.css')}">` : ''; },
  pageFoot(c) {
    if (!instant(c)) return '';
    const lang = c.lang || i18n.defaultLang();
    // its settings on the script itself: no inline script, whatever the site's Content-Security-Policy
    return `<script src="${assetUrl('search.js')}" defer data-cms-search="${esc(JSON.stringify({ lang, page: searchPath(lang), endpoint: '/search.json', strings: browser(lang) }))}"></script>`;
  },

  setup({ app, render, screens, events }) {
    sources.listen();
    // the index is built right after the start, when the site modules have added their sources
    setTimeout(() => { try { sources.sync({ force: true }); } catch (e) { console.error('[search] index:', e.message); } }, 50).unref?.();
    const open = (req, res, next) => (publicOn() ? next() : next('route'));

    app.get('/search.json', open, (req, res) => {
      const t0 = process.hrtime.bigint();
      const q = String(req.query.q || '').trim().slice(0, 100);
      const lang = i18n.languages().includes(req.query.lang) ? req.query.lang : i18n.defaultLang();
      const limit = Math.max(1, Math.min(20, parseInt(req.query.limit, 10) || 8));
      // a search the visitor finished (chose a result, closed the window): kept for the report, nothing to send back
      if (req.query.log === '1') {
        if (q && settings().log) stats.log(q, lang, search(q, { lang, limit: 1 }).total);
        return res.status(204).set('Cache-Control', 'no-store').end();
      }
      const goto = q ? runHooks(q, lang) : [];
      const r = q ? search(q, { lang, limit }) : { total: 0, items: [], counts: {}, took: 0 };
      const groups = [];
      for (const x of r.items) {
        let g = groups.find((y) => y.kind === x.doc.kind);
        if (!g) groups.push((g = { kind: x.doc.kind, label: kindLabel(x.doc.kind, lang), items: [] }));
        g.items.push(item(x, r));
      }
      const took = Number(process.hrtime.bigint() - t0) / 1e6;
      res.set({ 'Cache-Control': 'private, max-age=30', 'Server-Timing': `search;dur=${took.toFixed(2)}`, 'X-Robots-Tag': 'noindex' });
      res.json({ q, lang, took: Math.round(took * 100) / 100, total: Object.values(r.counts).reduce((a, b) => a + b, 0), more: q ? pageUrl(lang, { q }) : searchPath(lang), goto, groups });
    });

    app.get(['/search', '/:lang/search'], open, (req, res, next) => {
      if (req.params.lang && !i18n.languages().includes(req.params.lang)) return next();
      if (i18n.multi() && !req.params.lang) return res.redirect(302, `/${langOf(req)}/search${req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : ''}`);
      const lang = langOf(req), q = String(req.query.q || '').trim().slice(0, 100);
      const kind = /^[a-z0-9_.-]{1,40}$/i.test(String(req.query.kind || '')) ? String(req.query.kind) : '';
      const page = Math.max(1, Math.min(500, parseInt(req.query.page, 10) || 1));
      // a block height, an order number …: straight there when a site module knows it for sure
      if (q && !kind && page === 1) { const exact = runHooks(q, lang).find((h) => h.exact); if (exact) return res.redirect(302, exact.url); }
      if (q && page === 1 && !kind && settings().log) stats.log(q, lang, search(q, { lang, limit: 1 }).total);
      res.set('X-Robots-Tag', 'noindex');
      render.custom(req, res, { title: q ? `${T(lang, 'Search')}: ${q}` : T(lang, 'Search'), noindex: true, html: STYLE + searchHtml({ q, lang, kind, page }) });
    });
    app.get(['/sitemap', '/:lang/sitemap'], (req, res, next) => {
      if (!on('search')) return next();
      if (req.params.lang && !i18n.languages().includes(req.params.lang)) return next();
      if (otherSitemap(req) && !req.params.lang && !i18n.multi()) return next();
      if (i18n.multi() && !req.params.lang) return res.redirect(302, `/${langOf(req)}/sitemap`);
      const lang = langOf(req);
      render.custom(req, res, { title: T(lang, 'Sitemap'), description: T(lang, 'All pages of this site'), html: STYLE + sitemapHtml(lang) });
    });
    app.get('/sitemap.xml', (req, res, next) => {
      if (!on('search') || otherSitemap(req)) return next();
      const origin = base() || `${req.protocol}://${req.get('host')}`;
      res.type('application/xml').set('Cache-Control', 'public, max-age=600').send(sitemapXml(origin));
    });

    // admin: Search
    if (screens) {
      const rbac = require('../../core/rbac');
      const need = (req, res, next) => (rbac.can(req.user, 'settings.manage') ? next() : res.screen(`<div class="card"><p>${esc(A(uiLang(req), 'Forbidden'))}</p></div>`, { status: 403 }));
      screens.use(need);
      screens.get('/', (req, res) => adminScreen(req, res, req.query.saved ? A(uiLang(req), 'Saved.') : req.query.cleared ? A(uiLang(req), 'The report is cleared.') : req.query.rebuilt ? A(uiLang(req), 'The index is rebuilt.') : ''));
      screens.post('/', require('express').urlencoded({ extended: false, limit: '200kb' }), (req, res) => {
        const b = req.body || {};
        const excluded = sources.kinds().map((k) => k.kind).filter((k) => !b['kind_' + k]);
        db.setSetting('search', { ...(db.getSetting('search', {}) || {}), enabled: Boolean(b.enabled), excluded, synonyms: String(b.synonyms || '').slice(0, 20000), log: Boolean(b.log) });
        try { events.changed('settings', 'search', 'saved'); } catch { /* no events */ }
        res.redirect('/admin/screen/search/?saved=1');
      });
      screens.post('/clear', (req, res) => { stats.clear(); res.redirect('/admin/screen/search/?cleared=1'); });
      screens.post('/rebuild', (req, res) => { sources.index.clear(); for (const s of sources._sources.values()) s.seen.clear(); sources.sync({ force: true }); res.redirect('/admin/screen/search/?rebuilt=1'); });
    }
  },

  // ---- for site modules (see the top of this file)
  addSource: sources.addSource, removeSource: sources.removeSource, refresh: sources.refresh, addQueryHook, query, kinds: sources.kinds,
  publishedPages: sources.publishedPages, blockText: sources.blockText, publicOn, settings,
  _test: { search, sitemapXml, publicPages, blockText: (v) => sources.blockText(v).text, engine, sources, stats, synonyms, runHooks },
};
