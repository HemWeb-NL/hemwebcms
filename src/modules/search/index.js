'use strict';
/*
 * Site search and sitemaps, standard on every site.
 *
 *   /search?q=…        (/<lang>/search on a site with several languages) searches the published pages, blog posts
 *                      and products of that language, in the site's theme; the theme shows a search button in the
 *                      header (ctx.searchHref) and there is a "Search box" block for pages.
 *   /sitemap.xml       every published page (with its translations as hreflang), blog post and product, for
 *                      search engines; announced in robots.txt.
 *   /sitemap           (/<lang>/sitemap) the same as a readable page for visitors.
 * A site module that announces its own /sitemap.xml in robots.txt keeps it (this one steps aside).
 */
const db = require('../../core/db');
const i18n = require('../../core/i18n');
const config = require('../../core/config');
const { esc } = require('../../core/security');

const NL = {
  Search: 'Zoeken', 'Search this site': 'Zoek op deze site', 'What are you looking for?': 'Waar ben je naar op zoek?', 'Nothing found for “{}”.': 'Niets gevonden voor “{}”.',
  '{} results for “{}”': '{} resultaten voor “{}”', '1 result for “{}”': '1 resultaat voor “{}”', Pages: 'Pagina’s', 'Blog posts': 'Blogberichten', Products: 'Producten', Sitemap: 'Sitemap',
  'All pages of this site': 'Alle pagina’s van deze site', 'Try other words, or look in the': 'Probeer andere woorden, of kijk in de', Page: 'Pagina', 'Blog post': 'Blogbericht', Product: 'Product',
  'Search box': 'Zoekvak', 'A search field that searches the whole site': 'Een zoekveld dat de hele site doorzoekt', Placeholder: 'Tekst in het veld',
};
const T = (lang, s, ...a) => { let x = String(lang).startsWith('nl') ? (NL[s] ?? s) : s; for (const v of a) x = x.replace('{}', v); return x; };
const strip = (h) => String(h || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const fold = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mods = () => require('../../core/modules');
const on = (id) => { try { return mods().isEnabled(id) && mods().list().some((m) => m.id === id); } catch { return false; } };
const base = () => String((db.getSetting('site', {}) || {}).public_url || config.SITE_URL || '').replace(/\/$/, '');
const prefix = (lang) => (i18n.multi() ? '/' + lang : '');

// every string in a block's data (titles, rich text, lists), as plain text
function blockText(v, out = []) {
  if (typeof v === 'string') { if (!/^(\/uploads\/|https?:\/\/|#|[a-z]+$)/i.test(v) || v.includes(' ')) out.push(strip(v)); }
  else if (Array.isArray(v)) v.forEach((x) => blockText(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!/^(image|src|url|href|link|icon|style|variant|layout|align|bg|color|id|type)$/i.test(k)) blockText(x, out);
  return out;
}

// ---------- what is public: pages, blog posts, products ----------
function publicPages() {
  const pages = require('../pages');
  const list = db.get().prepare("SELECT id, parent_id, slug, title, status, lang, translation_of, published, published_at, updated_at, meta_description, meta_title FROM pages").all();
  const byId = new Map(list.map((p) => [p.id, p]));
  const paths = pages.paths(list.map(({ published, ...p }) => p));
  const visible = (p) => { let cur = p, g = 0; while (cur && g++ < 30) { if (cur.status !== 'published') return false; cur = cur.parent_id && byId.get(cur.parent_id); } return true; };
  return list.filter((p) => paths.has(p.id) && visible(p) && p.published).map((p) => ({
    id: p.id, group: p.translation_of || p.id, lang: i18n.langOf(p), title: p.meta_title || p.title, url: paths.get(p.id), lastmod: (p.published_at || p.updated_at || '').slice(0, 10),
    text: blockText(db.json.parse(p.published, [])).join(' '), description: p.meta_description || '',
  }));
}
function blogPosts(lang) {
  if (!on('blog')) return [];
  try { return require('../blog').posts.published(lang).map((p) => ({ lang, title: p.title, url: p.url, lastmod: String(p.updated_at || p.published_at || '').slice(0, 10), text: strip(`${p.excerpt || ''} ${p.body || ''}`), description: p.excerpt || '', image: p.cover || '' })); } catch { return []; }
}
function products() {
  if (!on('shop')) return [];
  try { return db.get().prepare('SELECT slug, name, summary, description, image, category, brand, updated_at FROM products WHERE active = 1').all().map((p) => ({ title: p.name, url: '/product/' + p.slug, lastmod: String(p.updated_at || '').slice(0, 10), text: strip(`${p.summary} ${p.description} ${p.category} ${p.brand}`), description: p.summary || '', image: p.image || '' })); } catch { return []; }
}

// ---------- search ----------
function score(doc, words) {
  const t = fold(doc.title), x = fold(doc.text), d = fold(doc.description);
  let s = 0;
  for (const w of words) {
    const inT = t.includes(w), inX = x.includes(w) || d.includes(w);
    if (!inT && !inX) return 0;   // every word must be there
    s += (inT ? 10 : 0) + (t.startsWith(w) ? 5 : 0) + (inX ? 2 + Math.min(5, x.split(w).length - 1) : 0);
  }
  return s;
}
function snippet(text, words, n = 200) {
  const f = fold(text); let at = -1;
  for (const w of words) { const i = f.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) return text.slice(0, n) + (text.length > n ? '…' : '');
  const from = Math.max(0, at - 60);
  return (from ? '…' : '') + text.slice(from, from + n).trim() + (from + n < text.length ? '…' : '');
}
function search(q, lang) {
  const words = fold(q).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1).slice(0, 8);
  if (!words.length) return [];
  const docs = [
    ...publicPages().filter((p) => p.lang === lang).map((p) => ({ ...p, kind: 'page' })),
    ...blogPosts(lang).map((p) => ({ ...p, kind: 'post' })),
    ...products().map((p) => ({ ...p, kind: 'product' })),
  ];
  return docs.map((d) => ({ d, s: score(d, words) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 50)
    .map(({ d }) => ({ kind: d.kind, title: d.title, url: d.url, image: d.image || '', snippet: esc(snippet(d.description && !words.some((w) => fold(d.text).includes(w)) ? d.description : d.text || d.description, words)).replace(new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi'), '<mark>$1</mark>') }));
}

function searchHtml(q, lang) {
  const results = q ? search(q, lang) : [];
  const kind = { page: T(lang, 'Page'), post: T(lang, 'Blog post'), product: T(lang, 'Product') };
  return `<section class="page-head cms-search-head"><div class="wrap">
  <h1>${T(lang, 'Search')}</h1>
  <form class="cms-search-form" action="${prefix(lang)}/search" method="get" role="search">
    <label class="sr" for="cms-search-q">${T(lang, 'Search this site')}</label>
    <input id="cms-search-q" type="search" name="q" value="${esc(q)}" placeholder="${T(lang, 'What are you looking for?')}" autocomplete="off" maxlength="100"${q ? '' : ' autofocus'}>
    <button class="btn btn-red" type="submit">${T(lang, 'Search')}</button>
  </form></div></section>
<section class="cms-search-results"><div class="wrap">
  ${q ? `<p class="cms-search-count" role="status">${results.length === 1 ? T(lang, '1 result for “{}”', esc(q)) : results.length ? T(lang, '{} results for “{}”', results.length, esc(q)) : T(lang, 'Nothing found for “{}”.', esc(q))}</p>` : ''}
  ${results.length ? `<ol class="cms-search-list">${results.map((r) => `<li class="cms-search-item">${r.image ? `<img src="${esc(r.image)}" alt="" loading="lazy">` : ''}<div><span class="cms-search-kind">${kind[r.kind]}</span><h2><a href="${esc(r.url)}">${esc(r.title)}</a></h2><p>${r.snippet}</p></div></li>`).join('')}</ol>`
    : q ? `<p>${T(lang, 'Try other words, or look in the')} <a href="${prefix(lang)}/sitemap">${T(lang, 'Sitemap').toLowerCase()}</a>.</p>` : ''}
</div></section>`;
}

// ---------- sitemaps ----------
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
  for (const p of products()) urls.push(`<url><loc>${xml(origin + p.url)}</loc>${p.lastmod ? `<lastmod>${p.lastmod}</lastmod>` : ''}</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${[...new Set(urls)].join('\n')}\n</urlset>\n`;
}

function sitemapHtml(lang) {
  const pages = publicPages().filter((p) => p.lang === lang).sort((a, b) => a.url.localeCompare(b.url));
  const depth = (u) => Math.max(0, u.replace(prefix(lang), '').split('/').filter(Boolean).length - 1);
  const posts = blogPosts(lang), prods = products();
  const sec = (title, items) => (items.length ? `<section class="cms-sitemap-sec"><h2>${title}</h2><ul>${items.join('')}</ul></section>` : '');
  return `<section class="page-head"><div class="wrap"><h1>${T(lang, 'Sitemap')}</h1><p class="lead">${T(lang, 'All pages of this site')}</p></div></section>
<section class="cms-sitemap"><div class="wrap">
  ${sec(T(lang, 'Pages'), pages.map((p) => `<li class="d${Math.min(depth(p.url), 4)}"><a href="${esc(p.url)}">${esc(p.title)}</a></li>`))}
  ${sec(T(lang, 'Blog posts'), posts.map((p) => `<li><a href="${esc(p.url)}">${esc(p.title)}</a></li>`))}
  ${sec(T(lang, 'Products'), prods.slice(0, 1000).map((p) => `<li><a href="${esc(p.url)}">${esc(p.title)}</a></li>`))}
</div></section>`;
}

const STYLE = '<style>.cms-search-form{display:flex;gap:.5rem;flex-wrap:wrap;max-width:40rem;margin-top:1rem}.cms-search-form input{flex:1 1 14rem;min-width:0;font:inherit;padding:.7rem .9rem;border:1.5px solid currentColor;border-radius:12px;background:#fff;color:#1d1f23}.cms-search-results .wrap,.cms-sitemap .wrap{padding-top:1.5rem;padding-bottom:3rem}.cms-search-list{list-style:none;padding:0;margin:1rem 0;display:grid;gap:1.25rem;max-width:48rem}.cms-search-item{display:flex;gap:1rem;align-items:flex-start}.cms-search-item img{width:6rem;height:4.5rem;object-fit:cover;border-radius:8px;flex:none}.cms-search-item h2{font-size:1.15rem;margin:.1rem 0 .3rem}.cms-search-item p{margin:0;opacity:.85}.cms-search-kind{font-size:.8rem;opacity:.7}.cms-search-item mark{background:rgba(225,6,0,.15);color:inherit;padding:0 .1em;border-radius:3px}.cms-sitemap-sec{margin-bottom:2rem}.cms-sitemap-sec ul{columns:18rem;column-gap:2rem;padding-left:1.1rem}.cms-sitemap-sec li{break-inside:avoid;margin:.2rem 0}.cms-sitemap-sec li.d1{margin-left:1rem}.cms-sitemap-sec li.d2{margin-left:2rem}.cms-sitemap-sec li.d3,.cms-sitemap-sec li.d4{margin-left:3rem}.cms-search-box{display:flex;gap:.5rem;flex-wrap:wrap}.cms-search-box input{flex:1 1 14rem;min-width:0;font:inherit;padding:.7rem .9rem;border:1.5px solid #c9ccd1;border-radius:12px}</style>';

module.exports = {
  id: 'search', name: 'Search and sitemaps',
  description: 'Site search (/search: pages, blog posts and products of the visitor’s language, with a search button in the header and a search box block) and sitemaps: /sitemap.xml for search engines (with translations) and the readable /sitemap page.',
  permissions: {},
  blocks: {
    'search-box': {
      label: 'Search box', icon: 'search', group: 'Content', description: 'A search field that searches the whole site',
      fields: [{ name: 'title', type: 'text', label: 'Title' }, { name: 'placeholder', type: 'text', label: 'Placeholder' }],
      defaults: { title: '', placeholder: '' },
      render(data, ctx) {
        const lang = ctx.lang || i18n.defaultLang();
        return `<section class="block cms-search-block"><div class="wrap">${data.title ? `<h2${ctx.f ? ' ' + ctx.f('title') : ''}>${esc(data.title)}</h2>` : ''}<form class="cms-search-box" action="${prefix(lang)}/search" method="get" role="search"><label class="sr" for="sb-${esc(ctx.id || 'q')}">${T(lang, 'Search this site')}</label><input id="sb-${esc(ctx.id || 'q')}" type="search" name="q" placeholder="${esc(data.placeholder || T(lang, 'What are you looking for?'))}" maxlength="100"><button class="btn btn-red" type="submit">${T(lang, 'Search')}</button></form></div></section>`;
      },
    },
  },
  robots() { const b = base(); return b && !otherSitemap() ? [`Sitemap: ${b}/sitemap.xml`] : []; },
  setup({ app, render }) {
    const langOf = (req) => (i18n.multi() ? (i18n.languages().includes(req.params.lang) ? req.params.lang : i18n.preferred(req.get('accept-language'))) : i18n.defaultLang());
    app.get(['/search', '/:lang/search'], (req, res, next) => {
      if (req.params.lang && !i18n.languages().includes(req.params.lang)) return next();
      if (i18n.multi() && !req.params.lang) return res.redirect(302, `/${langOf(req)}/search${req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : ''}`);
      const lang = langOf(req), q = String(req.query.q || '').trim().slice(0, 100);
      render.custom(req, res, { title: q ? `${T(lang, 'Search')}: ${q}` : T(lang, 'Search'), noindex: true, html: STYLE + searchHtml(q, lang) });
    });
    app.get(['/sitemap', '/:lang/sitemap'], (req, res, next) => {
      if (req.params.lang && !i18n.languages().includes(req.params.lang)) return next();
      if (otherSitemap(req) && !req.params.lang && !i18n.multi()) return next();
      if (i18n.multi() && !req.params.lang) return res.redirect(302, `/${langOf(req)}/sitemap`);
      const lang = langOf(req);
      render.custom(req, res, { title: T(lang, 'Sitemap'), description: T(lang, 'All pages of this site'), html: STYLE + sitemapHtml(lang) });
    });
    app.get('/sitemap.xml', (req, res, next) => {
      if (otherSitemap(req)) return next();
      const origin = base() || `${req.protocol}://${req.get('host')}`;
      res.type('application/xml').set('Cache-Control', 'public, max-age=600').send(sitemapXml(origin));
    });
  },
  _test: { search, sitemapXml, publicPages, blockText },
};
