'use strict';
// Server side rendering of pages through the active theme. Three modes:
//   public   published content only
//   preview  ?cms_preview=1, drafts without editor markers (signed-in users with pages.view)
//   edit     ?cms_edit=1, drafts with editor markers + frame script (pages.edit)
const blocks = require('./blocks');
const themes = require('./themes');
const rbac = require('./rbac');
const db = require('./db');
const config = require('./config');
const { esc } = require('./security');
const live = require('./realtime');
const i18n = require('./i18n');
const ui = require('./ui-i18n');

let pagesMod, navMod, fixedMod, modules;
function deps() {
  if (!pagesMod) {
    pagesMod = require('../modules/pages');
    navMod = require('../modules/navigation');
    fixedMod = require('../modules/blocks');
    modules = require('./modules');
  }
}

function mode(req) {
  if (req.query.cms_edit === '1' && rbac.can(req.user, 'pages.edit')) return 'edit';
  if ((req.query.cms_edit === '1' || req.query.cms_preview === '1') && rbac.can(req.user, 'pages.view')) return 'preview';
  return 'public';
}

// the version in the addresses of a theme's files: the CMS version and what the files are now (size and time), so a
// changed stylesheet is a new address and no browser keeps an old copy (also after a fix within one CMS version)
const assetVersions = new Map();
function assetVersion(theme) {
  if (assetVersions.has(theme.id)) return assetVersions.get(theme.id);
  let v = config.CMS_VERSION;
  try {
    const fs = require('fs'), path = require('path'), h = require('crypto').createHash('sha1');
    for (const f of fs.readdirSync(theme.assetDir).sort()) { const st = fs.statSync(path.join(theme.assetDir, f)); if (st.isFile()) h.update(`${f}|${st.size}|${st.mtimeMs}\n`); }
    v += '-' + h.digest('hex').slice(0, 8);
  } catch { /* a theme without its own files */ }
  assetVersions.set(theme.id, v);
  return v;
}

function context(req, { page = null, title = '', description = '', noindex = false, m = 'public', extra = null } = {}) {
  deps();
  const theme = themes.active();
  // the page's language, or the language of the URL (404s, module pages); themes read site.language
  const lang = page ? i18n.langOf(page) : (i18n.fromPath(req.path) || i18n.defaultLang());
  const site = { name: 'HemWeb CMS', ...(db.getSetting('site', {}) || {}), language: lang };
  // theme editor preview: an unsaved own theme, for signed-in users who may change the theme
  if (req.query && typeof req.query.cms_custom === 'string' && req.query.cms_custom.length < 6000 && rbac.can(req.user, 'settings.manage')) {
    try { site.theme_custom = JSON.parse(Buffer.from(req.query.cms_custom, 'base64url').toString('utf8')); } catch {}
  }
  const edit = m === 'edit', draft = m !== 'public';
  const currentPath = req.path;
  const depth = { n: 0 };
  // other languages of this page (its published translations), else that language's home page
  const languages = [];
  if (i18n.multi()) {
    const map = pagesMod.paths();
    const tr = page ? pagesMod.translations(page.id) : [];
    // what stays when switching language: the query (a shop category, a search), without tracking parameters
    const qs = (() => {
      const q = new URLSearchParams(String(req.originalUrl || req.url || '').split('?')[1] || '');
      for (const k of [...q.keys()]) if (/^(utm_|fbclid$|gclid$|msclkid$|mc_)/.test(k)) q.delete(k);
      const s = q.toString();
      return s ? '?' + s : '';
    })();
    // a module page (no CMS page: a product, the search, …) under /<lang>/…: the same address in the other language,
    // unless the module named its translations (extra.alternates: { nl: '/nl/…' }, or the hreflang list
    // [{ lang, href }] a theme hands over) (15 Dec 2026). A module that names them knows its addresses differ per
    // language: a language it does not name goes to that language's home page, never a guessed address (28 Dec 2026:
    // a blog post's slug is its own in every language, /nl/news/<the English slug> was a 404).
    const altIn = extra && extra.alternates;
    const alt = Array.isArray(altIn)
      ? Object.fromEntries(altIn.filter((a) => a && typeof a.lang === 'string' && typeof a.href === 'string').map((a) => [a.lang, a.href]))
      : altIn && typeof altIn === 'object' ? altIn : null;
    const rest = !page && i18n.fromPath(req.path) ? req.path.replace(/^\/[a-z]{2}(?=\/|$)/, '') : null;
    for (const code of i18n.languages()) {
      const t = tr.find(x => x.lang === code && (draft || x.status === 'published'));
      let href = t && map.get(t.id) ? map.get(t.id) + qs : null;
      if (!href && alt && typeof alt[code] === 'string' && alt[code].startsWith('/')) href = alt[code];
      if (!href && rest && !alt) href = '/' + code + rest + qs;
      languages.push({ code, name: i18n.NAMES[code], current: code === lang, translated: Boolean(href), href: href || i18n.homeHref(code) });
    }
  }
  const ctx = {
    req, site, page, theme, edit, draft, version: config.CMS_VERSION, lang, languages, homeHref: i18n.homeHref(lang),
    // the CMS's own texts in the page's language (English or Dutch)
    t: (s, ...a) => ui.t(lang, s, ...a),
    // anything a module hands its theme for a page it renders (render.build({ extra })): SEO data, body classes, …
    extra: extra || {},
    path: currentPath,
    // theme preset: the site setting, or a preview chosen in the admin (signed-in users only)
    preset: (req.query && req.query.cms_theme && rbac.can(req.user, 'settings.manage') ? String(req.query.cms_theme) : site.theme_preset) || theme.defaultPreset,
    title: title || page?.meta_title || page?.title || site.name,
    description: description || page?.meta_description || site.tagline || '',
    noindex: noindex || draft || !!(req.query && req.query.cms_theme),
    asset: (p) => `/theme/${theme.id}/${String(p).replace(/^\/+/, '')}?v=${assetVersion(theme)}`,
    // a language without its own menu yet shows the main one, linking to the translated pages
    nav: (menu) => (navMod.isEmpty(i18n.keyFor(menu, lang)) && lang !== i18n.defaultLang()
      ? navMod.resolved(menu, { currentPath, edit: draft, lang })
      : navMod.resolved(i18n.keyFor(menu, lang), { currentPath, edit: draft })),
    // the shop's script on every page, unless the site has no storefront (only payments of its own module, 10 Dec 2026)
    shopEnabled: modules.isEnabled('shop') && (db.getSetting('shop', {}) || {}).storefront !== false,
    // the site's social media pages (module social): a row of icons for the theme's footer, '' when there are none
    socialLinks: modules.isEnabled('social') ? social().footerLinks({ t: (s, ...a) => ui.t(lang, s, ...a) }) : '',
    // the same as a list with each mark ({ id, name, short, url, svg, color }), for a theme's own markup
    socialProfiles: modules.isEnabled('social') ? social().profilesWithIcons() : [],
    // share buttons for the page (or opts.url) with the networks of Settings → Social media: shareButtons({ style, labels, title })
    shareButtons: (opts) => (modules.isEnabled('social') ? social().shareButtons(ctx, opts) : ''),
    // the site search (module search): the theme shows a search button in the header
    // (and the module's switch under Search in the admin; the button opens the instant search, 10 Dec 2026)
    searchHref: modules.isEnabled('search') && require('../modules/search').publicOn() ? `${i18n.multi() ? '/' + lang : ''}/search` : '',
    esc, h: blocks.helpers,
    fixed(key) {
      if (depth.n > 2) return '';
      const f = (lang !== i18n.defaultLang() && fixedMod.loadFixed(i18n.keyFor(key, lang))) || fixedMod.loadFixed(key);
      if (!f) return edit ? `<div class="cms-ph wrap">Fixed block "${esc(key)}" does not exist yet. Create it under Fixed blocks.</div>` : '';
      const list = draft ? (live.state('fixed:' + f.key)?.blocks || f.draft) : f.published;
      if (!list) return '';
      depth.n++;
      const html = blocks.renderList(list, ctx, 'fixed:' + f.key);
      depth.n--;
      return edit ? `<div class="cms-fixed" data-cms-fixed="${esc(f.key)}" data-cms-fixed-name="${esc(f.name)}">${html}</div>` : html;
    },
  };
  // the shop's currency picker for the theme's header (prices in other currencies, Shop settings): '' when it is off;
  // public/shop/coin-price.js fills it (15 Dec 2026)
  ctx.currencyPicker = ctx.shopEnabled && !edit ? require('../modules/shop/payments/fx-rates').slot(ctx.t, 'in-head') : '';
  ctx.head = edit ? '<link rel="stylesheet" href="/admin/assets/frame.css">' : '';
  // hreflang: translations of this page (absolute when the public address is known)
  if (page && !draft && languages.some(l => l.translated && !l.current)) {
    const origin = (site.public_url || config.SITE_URL || '').replace(/\/$/, '');
    for (const l of languages.filter(x => x.translated)) ctx.head += `<link rel="alternate" hreflang="${l.code}" href="${esc(origin + l.href)}">`;
    const def = languages.find(x => x.code === i18n.defaultLang() && x.translated);
    if (def) ctx.head += `<link rel="alternate" hreflang="x-default" href="${esc(origin + def.href)}">`;
  }
  ctx.foot = (edit ? '<script src="/admin/assets/frame.js" defer></script>' : '') + (ctx.shopEnabled ? `<script src="${require('./asset-version').url('/shop-assets/shop.js', 'shop/shop.js')}" defer></script>` : '');
  // Modules can add markup to every public page (analytics, consent banner, …)
  for (const mod of modules.list()) {
    if (!modules.isEnabled(mod.id)) continue;
    try {
      if (mod.pageHead) ctx.head += mod.pageHead(ctx) || '';
      if (mod.pageFoot) ctx.foot += mod.pageFoot(ctx) || '';
    } catch (e) { console.error(`[render] ${mod.id} page hook: ${e.message}`); }
  }
  return ctx;
}

// the tags a shared link needs for its preview (module social), added to the theme's page where it has none
const social = () => require('../modules/social');
const withMeta = (html, ctx) => (modules.isEnabled('social') ? social().addMeta(html, ctx) : html);

// what a module or a block hands over for the page's head (the shop's SEO, 10 Dec 2026): extra.head (structured data,
// language links), extra.noindex (search results), extra.metaDescription (a category's description)
function seoExtra(ctx) {
  const x = ctx.extra;
  if (!x || ctx.edit) return;
  if (x.metaDescription) ctx.description = String(x.metaDescription);
  if (x.noindex) ctx.noindex = true;
  if (x.head) ctx.head += String(x.head);
}
// extra.canonical (the page's canonical address) and extra.meta ({ 'og:type': 'product', 'twitter:card': … }) take the
// place of the theme's own tags of the same name (a theme that writes og:type "website" itself), or are added
function seoTags(html, ctx) {
  const x = ctx.extra;
  if (!x || ctx.edit || (!x.canonical && !x.meta)) return html;
  const end = html.search(/<\/head>/i);
  if (end < 0) return html;
  let head = html.slice(0, end);
  const add = [];
  const put = (re, tag) => { let done = false; head = head.replace(re, () => (done ? '' : ((done = true), tag))); if (!done) add.push(tag); };
  if (x.canonical) put(/<link\b[^>]*\brel=["']canonical["'][^>]*>/gi, `<link rel="canonical" href="${esc(x.canonical)}">`);
  for (const [k, v] of Object.entries(x.meta || {})) {
    if (v === undefined || v === null || v === '' || !/^[\w:.-]+$/.test(k)) continue;
    const attr = /^(og|product|article|fb|profile|book):/.test(k) ? 'property' : 'name';
    put(new RegExp(`<meta\\b[^>]*\\b(?:property|name)=["']${k.replace(/[.:-]/g, '\\$&')}["'][^>]*>`, 'gi'), `<meta ${attr}="${esc(k)}" content="${esc(String(v))}">`);
  }
  return head + (add.length ? add.join('\n') + '\n' : '') + html.slice(end);
}

function send(res, ctx, status = 200) {
  // a block that narrows the page (the shop's category or search, 10 Dec 2026) puts that before the page's title, so
  // every such address has a title of its own
  if (ctx.extra && ctx.extra.subtitle && !ctx.edit) ctx.title = `${ctx.extra.subtitle} · ${ctx.title}`;
  seoExtra(ctx);
  const html = withMeta(seoTags(ctx.theme.layout(ctx), ctx), ctx);
  res.status(status).set('Cache-Control', ctx.draft ? 'no-store' : 'no-cache').type('html').send(html);
}

function page(req, res, p, m) {
  const ctx = context(req, { page: p, m });
  const list = m === 'public' ? p.published : (live.state('page:' + p.id)?.blocks || p.draft);
  ctx.template = p.template || 'default';
  ctx.content = blocks.renderList(list || [], ctx, 'page:' + p.id);
  send(res, ctx);
}

function custom(req, res, { title, description, html, noindex, status = 200, extra, template }) {
  const ctx = context(req, { title, description, noindex, m: 'public', extra });
  ctx.template = template || 'default';
  ctx.content = html;
  send(res, ctx, status);
}

/**
 * A module's page in the site's theme, as a string (for modules that cache pages or send them themselves):
 * build(req, { title, description, html, noindex, extra, template }) → the whole HTML document.
 */
function build(req, { title, description, html, noindex, extra, template } = {}) {
  const ctx = context(req, { title, description, noindex, m: 'public', extra });
  ctx.template = template || 'default';
  ctx.content = html;
  seoExtra(ctx);
  return withMeta(seoTags(ctx.theme.layout(ctx), ctx), ctx);
}

// a missing page has no translations: its language menu goes to each language's home page (no guessed address)
const NOT_FOUND_EXTRA = Object.freeze({ alternates: Object.freeze({}) });
function notFound(req, res) {
  deps();
  // a theme may bring its own 404 (in the visitor's language): theme.notFound(ctx) → { title, html }
  const t = themes.active();
  if (typeof t.notFound === 'function') {
    try {
      const ctx = context(req, { noindex: true });
      const r = t.notFound(ctx);
      if (r && r.html) return custom(req, res, { title: r.title || 'Page not found', noindex: true, status: 404, html: r.html, extra: NOT_FOUND_EXTRA });
    } catch (e) { console.error('[theme] notFound failed:', e.message); }
  }
  const l = i18n.fromPath(req.path) || i18n.defaultLang(), T = (x) => ui.t(l, x);
  custom(req, res, { title: T('Page not found'), noindex: true, status: 404, extra: NOT_FOUND_EXTRA, html: `<section class="page-head"><div class="wrap"><p class="eyebrow">404</p><h1>${T('This page does not exist')}</h1><p class="lead">${T('The page may have moved. Try the menu or go back to the')} <a href="${i18n.homeHref(l)}">${T('home page')}</a>.</p></div></section>` });
}

// Express handler for all site pages
function handler(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  deps();
  // several languages: "/" sends visitors to their language
  if (req.path === '/' && i18n.multi()) {
    res.set('Vary', 'Accept-Language');
    return res.redirect(302, i18n.homeHref(i18n.preferred(req.get('accept-language'))) + (req.originalUrl.slice(1) || ''));
  }
  const m = mode(req);
  const p = pagesMod.resolve(req.path, { draft: m !== 'public' });
  if (!p) {
    // links from before the site had several languages: /about → /nl/about
    if (i18n.multi() && !i18n.fromPath(req.path) && m === 'public') {
      const to = '/' + i18n.defaultLang() + req.path.replace(/\/+$/, '');
      const q = req.originalUrl.indexOf('?');
      if (pagesMod.resolve(to)) return res.redirect(301, to + (q >= 0 ? req.originalUrl.slice(q) : ''));
    }
    return next();
  }
  if (m === 'public' && !p.published) return next();
  page(req, res, p, m);
}

// Preview page for a single fixed block (used by the fixed block editor)
function fixedPreview(req, res, key, name) {
  const m = req.query.cms_edit === '1' && rbac.can(req.user, 'blocks.manage') ? 'edit' : 'preview';
  const ctx = context(req, { title: name, noindex: true, m });
  ctx.template = 'default';
  ctx.fixedKey = key;   // which fixed block is shown: a module's blocks can render for it as where it is used
  ctx.content = `<section class="page-head"><div class="wrap"><p class="eyebrow">Fixed block</p><h1>${esc(name)}</h1><p class="lead">Shown wherever this fixed block is placed.</p></div></section>` + ctx.fixed(key);
  send(res, ctx);
}

// Renders one block from a live document for the visual editor (edit markers on)
function liveBlock(owner, state, blockId, user) {
  deps();
  const [type, key] = [owner.slice(0, owner.indexOf(':')), owner.slice(owner.indexOf(':') + 1)];
  const page = type === 'page' ? pagesMod.load(+key) : null;
  const req = { path: page?.path || '/', query: { cms_edit: '1' }, user };
  const ctx = context(req, { page, m: 'edit' });
  if (type === 'fixed') ctx.fixedKey = key;
  const b = (state?.blocks || []).find(x => x.id === blockId);
  return b ? blocks.renderBlock(b, ctx, owner) : '';
}

module.exports = { handler, custom, build, notFound, context, mode, liveBlock, fixedPreview, seoTags };
