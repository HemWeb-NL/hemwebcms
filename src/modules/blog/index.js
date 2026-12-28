'use strict';
/*
 * Blog: posts with a cover photo, a category and a rich text body, per language.
 *
 *   Admin      Blog (server-rendered screens, core/screens.js): posts, the editor, settings
 *   Website    /blog (or /<lang>/blog on a site with several languages): the overview with categories and pages,
 *              /blog/<slug> a post, /blog/feed.xml (RSS); /blog-sitemap.xml every post (listed in robots.txt)
 *   Block      "Blog: latest posts" for any page (the home page, a news section)
 *   Updates    when the CMS is updated, a post on what is new in that version (Settings: off by default; as a draft or
 *              published), made from the descriptions of the migrations of the new version(s)
 *
 * Themes     a theme may render the overview and the posts in its own design: theme.blog = { list(data, req), post(data,
 *              req) } → { html, title?, description?, extra? } (falls back to the module's own markup when it returns
 *              nothing); theme.blog.styles === false leaves out the module's stylesheet
 * Modules    other modules read the posts (module.posts: published, url, adopt), e.g. for their own sitemap or search;
 *              a saved or deleted post is an event ('changed', what: 'blog') so they can empty their caches
 *
 * The body is sanitized on save and on render (an allow-list: text, headings, lists, quotes, links, code, tables and
 * images from the site's own media or https). The module carries its own Dutch texts (NL below), so it adds nothing
 * to the CMS's shared dictionary.
 */
const blocks = require('../../core/blocks');
const db = require('../../core/db');
const i18n = require('../../core/i18n');
const rbac = require('../../core/rbac');
const render = require('../../core/render');
const config = require('../../core/config');
const security = require('../../core/security');
const migrator = require('../../core/migrator');
const changelog = require('../../core/changelog');
const events = require('../../core/events');
const fs = require('fs');
const path = require('path');
const { minifyCss } = require('../../core/cssmin');
// the blog's styles, inlined into the page head (3 kB minified: one request less that would hold up the first paint)
let blogCss = null;
const inlineCss = () => {
  if (blogCss === null) { try { blogCss = minifyCss(fs.readFileSync(path.join(config.PUBLIC_DIR, 'site', 'blog.css'), 'utf8')).replace(/<\/style/gi, '<\\/style'); } catch { blogCss = ''; } }
  return blogCss;
};

const { esc } = security;
const d = () => db.get();
const PERM = 'blog.manage';

// ---------------------------------------------------------------- texts (English is the source, Dutch below)
const NL = {
  Blog: 'Blog', Posts: 'Berichten', 'New post': 'Nieuw bericht', Settings: 'Instellingen', Title: 'Titel', Category: 'Categorie',
  Language: 'Taal', Status: 'Status', Date: 'Datum', Draft: 'Concept', Published: 'Gepubliceerd', Edit: 'Bewerken', View: 'Bekijken',
  Delete: 'Verwijderen', Save: 'Opslaan', 'Back to posts': 'Terug naar de berichten', 'All categories': 'Alle categorieën',
  'All languages': 'Alle talen', 'All posts': 'Alle berichten', 'No posts yet.': 'Nog geen berichten.',
  'Write the first post': 'Schrijf het eerste bericht', 'Address (slug)': 'Adres (slug)', 'Made from the title when empty': 'Wordt uit de titel gemaakt als je het leeg laat',
  'Publish date': 'Publicatiedatum', 'Summary': 'Samenvatting', 'One or two sentences: shown on the overview and in search results.': 'Een of twee zinnen: te zien in het overzicht en in zoekresultaten.',
  'Cover photo': 'Omslagfoto', Choose: 'Kiezen', Remove: 'Verwijderen', 'Photo description': 'Beschrijving van de foto', 'For screen readers and search engines.': 'Voor schermlezers en zoekmachines.',
  Text: 'Tekst', Author: 'Auteur', Saved: 'Opgeslagen', 'Delete this post?': 'Dit bericht verwijderen?', 'Post deleted.': 'Bericht verwijderd.',
  'Not found': 'Niet gevonden', Forbidden: 'Geen toegang', 'Blog settings': 'Blog-instellingen',
  'Title of the blog': 'Titel van de blog', 'Intro of the blog': 'Intro van de blog', 'Address of the blog': 'Adres van de blog',
  'Posts per page': 'Berichten per pagina', Categories: 'Categorieën',
  'One per line: key | name in English | name in Dutch': 'Eén per regel: sleutel | naam in het Engels | naam in het Nederlands',
  'Posts on CMS updates': 'Berichten over CMS-updates', 'Write a post when the CMS is updated, with what is new': 'Schrijf een bericht als het CMS is bijgewerkt, met wat er nieuw is',
  'Publish it straight away (otherwise it waits as a draft)': 'Meteen publiceren (anders wacht het als concept)',
  'Category of those posts': 'Categorie van die berichten', 'Read more': 'Lees verder', 'Read the post': 'Lees het bericht', 'More posts': 'Meer berichten',
  Previous: 'Vorige', Next: 'Volgende', 'Page {}': 'Pagina {}', 'Latest posts': 'Laatste berichten', 'Updates of the blog': 'Updates van de blog',
  'Blog: latest posts': 'Blog: laatste berichten', 'The newest posts, from all or one category': 'De nieuwste berichten, uit alle of één categorie',
  Heading: 'Kop', Intro: 'Intro', 'Number of posts': 'Aantal berichten', 'Link to all posts': 'Link naar alle berichten', 'Text of the link': 'Tekst van de link',
  'HemWeb CMS {}': 'HemWeb CMS {}', 'What is new in HemWeb CMS {}': 'Wat is er nieuw in HemWeb CMS {}',
  'HemWeb CMS has been updated to version {}. This is what changed:': 'HemWeb CMS is bijgewerkt naar versie {}. Dit is er veranderd:',
  'HemWeb CMS has been updated to version {}.': 'HemWeb CMS is bijgewerkt naar versie {}.',
  'The update is on every site that runs HemWeb CMS.': 'De update staat op elke site die op HemWeb CMS draait.',
  News: 'Nieuws', Projects: 'Projecten', Updates: 'Updates', minutes: 'minuten', 'Bold': 'Vet', 'Italic': 'Cursief', 'Heading 2': 'Kop 2', 'Heading 3': 'Kop 3',
  'List': 'Lijst', 'Numbered list': 'Genummerde lijst', 'Quote': 'Citaat', 'Link': 'Link', 'Image': 'Afbeelding', 'Code': 'Code', 'Address of the link': 'Adres van de link',
  'Preview: this post is not published.': 'Voorbeeld: dit bericht is niet gepubliceerd.', 'Search engines see this text': 'Zoekmachines zien deze tekst',
  '{} min read': '{} min lezen', Filter: 'Filteren', 'by {}': 'door {}',
  'Button under the post': 'Knop onder het bericht', 'Text of the button': 'Tekst van de knop', 'Link of the button': 'Link van de knop',
  'A page of this site (/…) or an https:// address. Both empty: no button.': 'Een pagina van deze site (/…) of een https://-adres. Allebei leeg: geen knop.',
  Search: 'Zoeken', 'Search in the posts': 'Zoeken in de berichten', 'Search engines': 'Zoekmachines',
  'Title in search engines': 'Titel in zoekmachines', 'Description in search engines': 'Omschrijving in zoekmachines',
  'Empty: the title of the blog': 'Leeg: de titel van de blog', 'Empty: the intro of the blog': 'Leeg: de intro van de blog',
};
const T = (lang, s, ...a) => { let out = String(lang || '').startsWith('nl') ? (NL[s] ?? s) : s; for (const x of a) out = out.replace('{}', x); return out; };
const uiLang = (req) => (req.user && req.user.ui_lang) || i18n.defaultLang();

// ---------------------------------------------------------------- settings
const DEFAULTS = {
  slug: 'blog', per_page: 9,
  titles: {}, intros: {}, seo_titles: {}, seo_descriptions: {},   // per language
  categories: [{ key: 'news', en: 'News', nl: 'Nieuws' }, { key: 'projects', en: 'Projects', nl: 'Projecten' }, { key: 'updates', en: 'Updates', nl: 'Updates' }],
  cms_posts: false, cms_publish: false, cms_category: 'updates', last_cms_version: '',
};
const settings = () => ({ ...DEFAULTS, ...(db.getSetting('blog', {}) || {}) });
const saveSettings = (s) => db.setSetting('blog', s);
const catName = (key, lang, s = settings()) => { const c = s.categories.find((x) => x.key === key); return c ? (c[lang] || c.en || c.nl || key) : ''; };
const slugify = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'post';
const baseOf = (lang, s = settings()) => `${i18n.multi() ? '/' + (lang || i18n.defaultLang()) : ''}/${s.slug}`;
const postUrl = (p, s = settings()) => `${baseOf(p.lang, s)}/${p.slug}`;
const origin = (req) => ((db.getSetting('site', {}) || {}).public_url || config.SITE_URL || (req ? `${req.protocol}://${req.get('host')}` : '')).replace(/\/$/, '');
const nowIso = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const dateOf = (p) => (p.published_at || p.created_at || '').replace('T', ' ');
const fmtDate = (s, lang) => { const t = new Date(String(s).replace(' ', 'T') + 'Z'); return Number.isNaN(+t) ? '' : t.toLocaleDateString(lang === 'nl' ? 'nl-NL' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: process.env.TZ || 'Europe/Amsterdam' }); };
// publish dates are stored in UTC; the editor shows and takes them in the site's time zone
const TZ = () => process.env.TZ || 'Europe/Amsterdam';
function tzOffsetMin(utcMs) {   // minutes the time zone is ahead of UTC at that moment
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ(), hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - utcMs) / 60000);
}
const toLocalInput = (utc) => { if (!utc) return ''; const ms = Date.parse(String(utc).replace(' ', 'T') + 'Z'); if (Number.isNaN(ms)) return ''; return new Date(ms + tzOffsetMin(ms) * 60000).toISOString().slice(0, 16); };
const fromLocalInput = (v) => { const ms = Date.parse(String(v) + ':00Z'); if (Number.isNaN(ms)) return null; const utc = ms - tzOffsetMin(ms) * 60000; return new Date(utc - (tzOffsetMin(utc) - tzOffsetMin(ms)) * 60000).toISOString().slice(0, 19).replace('T', ' '); };
const readMinutes = (html) => Math.max(1, Math.round(String(html || '').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length / 200));
// the button under a post: a page of this site or an https address
const CTA_URL = /^(\/(?!\/)[^\s"'<>]*|https:\/\/[^\s"'<>]+)$/i;
const ctaOk = (p) => !!(p && p.cta_label && CTA_URL.test(p.cta_url || ''));

// a theme may render the blog in its own design (see the top of this file); null: the module's own markup
function viaTheme(kind, data, req) {
  let t = null;
  try { t = require('../../core/themes').active(); } catch { return null; }
  const fn = t && t.blog && t.blog[kind];
  if (typeof fn !== 'function') return null;
  const r = fn(data, req);
  if (!r) return null;
  return typeof r === 'string' ? { html: r } : (r.html ? r : null);
}
// a post as themes and other modules get it: its address, date, category name, minutes of reading and the clean text
const view = (p, lang, s = settings()) => ({ ...p, url: postUrl(p, s), date: dateOf(p), date_text: fmtDate(dateOf(p), lang), category_name: p.category ? catName(p.category, lang, s) : '',
  read_minutes: readMinutes(p.body), body: cleanBody(p.body), cta: ctaOk(p) ? { label: p.cta_label, url: p.cta_url } : null });

// ---------------------------------------------------------------- the body: an allow-list (the CMS's own, plus images and code)
const IMG_SRC = /^(\/uploads\/[^"'<>\s]+|\/[a-z0-9/_.-]+\.(?:webp|png|jpe?g|gif|svg|avif)|https:\/\/[^"'<>\s]+)$/i;
function cleanBody(html) {
  // images and figures first (the CMS's sanitizer keeps no images): replaced by markers, put back after
  const keep = [];
  let s = String(html || '').slice(0, 400000)
    .replace(/<(script|style|iframe|object|embed|template)[\s\S]*?<\/\1>/gi, '')
    .replace(/<img\b([^>]*)>/gi, (m, attrs) => {
      const a = {}; attrs.replace(/([a-z-]+)\s*=\s*("([^"]*)"|'([^']*)')/gi, (_, n, __, x, y) => { a[n.toLowerCase()] = x ?? y ?? ''; });
      if (!IMG_SRC.test(a.src || '')) return '';
      keep.push(`<img src="${esc(a.src)}" alt="${esc(a.alt || '')}" loading="lazy">`);
      return `\u0000${keep.length - 1}\u0000`;
    })
    .replace(/<(\/?)(figure|figcaption|pre|hr)\b[^>]*>/gi, (m, close, tag) => { keep.push(`<${close}${tag.toLowerCase()}>`); return `\u0000${keep.length - 1}\u0000`; });
  s = security.sanitizeHtml(s);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[+i] || '').trim();
}

// ---------------------------------------------------------------- posts
const row = (p) => p && ({ ...p, lang: p.lang || i18n.defaultLang() });
const published = (lang) => d().prepare(`SELECT * FROM blog_posts WHERE status = 'published' AND lang = ? AND (published_at IS NULL OR published_at <= ?) ORDER BY published_at DESC, id DESC`).all(lang, nowIso()).map(row);
const latest = (lang, n, cat) => published(lang).filter((p) => !cat || p.category === cat).slice(0, n);

function card(p, lang, s, { heading = 'h3' } = {}) {
  const url = postUrl(p, s);
  return `<article class="card blog-card">
  <a class="blog-card__link" href="${esc(url)}">
    ${p.cover ? `<img class="blog-card__img" src="${esc(p.cover)}" alt="${esc(p.cover_alt || '')}" loading="lazy">` : '<span class="blog-card__img blog-card__img--none" aria-hidden="true"></span>'}
    <span class="blog-meta">${p.category ? `<span class="blog-cat">${esc(catName(p.category, lang, s))}</span>` : ''}<time datetime="${esc(dateOf(p).slice(0, 10))}">${esc(fmtDate(dateOf(p), lang))}</time></span>
    <${heading} class="blog-card__title">${esc(p.title)}</${heading}>
    ${p.excerpt ? `<p class="blog-card__text">${esc(p.excerpt)}</p>` : ''}
    <span class="blog-card__more">${esc(T(lang, 'Read more'))}</span>
  </a>
</article>`;
}

// ---------------------------------------------------------------- website
function overview(req, res, lang, { cat = '', pageNo = 1 } = {}) {
  const s = settings();
  const all = published(lang).filter((p) => !cat || p.category === cat);
  const per = Math.max(1, Math.min(48, +s.per_page || 9));
  const pages = Math.max(1, Math.ceil(all.length / per)), n = Math.min(Math.max(1, pageNo), pages);
  const list = all.slice((n - 1) * per, n * per);
  const base = baseOf(lang, s), catPath = lang === 'nl' ? 'categorie' : 'category';
  const title = (s.titles || {})[lang] || T(lang, 'Blog');
  const intro = (s.intros || {})[lang] || '';
  const used = new Set(published(lang).map((p) => p.category).filter(Boolean));
  const chips = s.categories.filter((c) => used.has(c.key));
  const href = (k, p = 1) => `${k ? `${base}/${catPath}/${encodeURIComponent(k)}` : base}${p > 1 ? `?page=${p}` : ''}`;
  const seoTitle = cat ? `${catName(cat, lang, s)} | ${title}` : ((s.seo_titles || {})[lang] || title);
  const seoDesc = (!cat && (s.seo_descriptions || {})[lang]) || intro || title;
  const extra = { blog: true, feed: `${base}/feed.xml` };
  const themed = viaTheme('list', { lang, title, intro, seo: { title: seoTitle, description: seoDesc }, base, feed: extra.feed, cat, category_name: cat ? catName(cat, lang, s) : '',
    posts: list.map((p) => view(p, lang, s)), categories: chips.map((c) => ({ key: c.key, name: c[lang] || c.en || c.key, url: href(c.key), active: c.key === cat })), all_url: href(''),
    page: n, pages, prev: n > 1 ? href(cat, n - 1) : null, next: n < pages ? href(cat, n + 1) : null, path: req.path, T: (x, ...a) => T(lang, x, ...a) }, req);
  if (themed) return render.custom(req, res, { title: themed.title || seoTitle, description: themed.description || seoDesc, html: themed.html, extra: { ...extra, ...(themed.extra || {}) } });
  const html = `<section class="page-head blog-head"><div class="wrap">
  <h1>${esc(cat ? catName(cat, lang, s) : title)}</h1>${intro && !cat ? `<p class="lead">${esc(intro)}</p>` : ''}
  ${chips.length > 1 ? `<nav class="blog-filter" aria-label="${esc(T(lang, 'Filter'))}"><a href="${esc(href(''))}"${!cat ? ' aria-current="page"' : ''}>${esc(T(lang, 'All posts'))}</a>${chips.map((c) => `<a href="${esc(href(c.key))}"${c.key === cat ? ' aria-current="page"' : ''}>${esc(c[lang] || c.en || c.key)}</a>`).join('')}</nav>` : ''}
</div></section>
<section class="sec blog-list"><div class="wrap">
  ${list.length ? `<div class="blog-grid">${list.map((p) => card(p, lang, s, { heading: 'h2' })).join('\n')}</div>` : `<p class="blog-empty">${esc(T(lang, 'No posts yet.'))}</p>`}
  ${pages > 1 ? `<nav class="blog-pages" aria-label="${esc(T(lang, 'Blog'))}">${n > 1 ? `<a class="btn btn-line" rel="prev" href="${esc(href(cat, n - 1))}">${esc(T(lang, 'Previous'))}</a>` : ''}<span>${esc(T(lang, 'Page {}', `${n} / ${pages}`))}</span>${n < pages ? `<a class="btn btn-line" rel="next" href="${esc(href(cat, n + 1))}">${esc(T(lang, 'Next'))}</a>` : ''}</nav>` : ''}
</div></section>`;
  render.custom(req, res, { title: seoTitle, description: seoDesc, html, extra });
}

function single(req, res, next, lang, slug) {
  const s = settings();
  const p = row(d().prepare('SELECT * FROM blog_posts WHERE lang = ? AND slug = ?').get(lang, slug));
  const preview = p && req.query.preview === '1' && rbac.can(req.user, PERM);
  if (!p || (!preview && (p.status !== 'published' || (p.published_at && p.published_at > nowIso())))) return next();
  const o = origin(req), url = o + postUrl(p, s), abs = (u) => (/^https?:\/\//.test(u) ? u : o + u);
  const more = latest(lang, 4).filter((x) => x.id !== p.id).slice(0, 3);
  const ld = { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: p.title, description: p.excerpt || undefined, image: p.cover ? abs(p.cover) : undefined,
    datePublished: dateOf(p).replace(' ', 'T') + 'Z', dateModified: (p.updated_at || dateOf(p)).replace(' ', 'T') + 'Z', inLanguage: lang, mainEntityOfPage: url,
    author: p.author ? { '@type': 'Person', name: p.author } : { '@type': 'Organization', name: (db.getSetting('site', {}) || {}).name || '' },
    articleSection: p.category ? catName(p.category, lang, s) : undefined };
  // the language menu: a post's slug is its own in every language, so the other languages' blogs (a theme that knows
  // the post's translations hands those over instead)
  const alternates = Object.fromEntries(i18n.languages().filter((c) => c !== lang).map((c) => [c, baseOf(c, s)]));
  const extra = { blog: true, feed: `${baseOf(lang, s)}/feed.xml`, og: { type: 'article', image: p.cover ? abs(p.cover) : '' }, alternates };
  const themed = viaTheme('post', { lang, post: view(p, lang, s), more: more.map((x) => view(x, lang, s)), base: baseOf(lang, s), feed: extra.feed, url, jsonld: ld,
    preview: !!(preview && p.status !== 'published'), blog_title: (s.titles || {})[lang] || T(lang, 'Blog'), path: req.path, T: (x, ...a) => T(lang, x, ...a) }, req);
  if (themed) return render.custom(req, res, { title: themed.title || p.title, description: themed.description || p.excerpt || p.title, noindex: !!preview, html: themed.html, extra: { ...extra, ...(themed.extra || {}), alternates: (themed.extra && themed.extra.alternates) || alternates } });
  const html = `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
${preview && p.status !== 'published' ? `<p class="blog-preview">${esc(T(lang, 'Preview: this post is not published.'))}</p>` : ''}
<article class="blog-post">
  <header class="page-head blog-post__head"><div class="wrap">
    <p class="blog-meta">${p.category ? `<a class="blog-cat" href="${esc(`${baseOf(lang, s)}/${lang === 'nl' ? 'categorie' : 'category'}/${encodeURIComponent(p.category)}`)}">${esc(catName(p.category, lang, s))}</a>` : ''}<time datetime="${esc(dateOf(p).slice(0, 10))}">${esc(fmtDate(dateOf(p), lang))}</time><span>${esc(T(lang, '{} min read', readMinutes(p.body)))}</span></p>
    <h1>${esc(p.title)}</h1>
    ${p.excerpt ? `<p class="lead">${esc(p.excerpt)}</p>` : ''}
    ${p.author ? `<p class="blog-author">${esc(T(lang, 'by {}', p.author))}</p>` : ''}
  </div></header>
  ${p.cover ? `<figure class="blog-cover"><div class="wrap"><img src="${esc(p.cover)}" alt="${esc(p.cover_alt || '')}" fetchpriority="high"></div></figure>` : ''}
  <div class="sec blog-body"><div class="wrap"><div class="prose">${cleanBody(p.body)}</div>${ctaOk(p) ? `<p class="blog-cta"><a class="btn btn-red" href="${esc(p.cta_url)}">${esc(p.cta_label)}</a></p>` : ''}</div></div>
</article>
${more.length ? `<section class="sec blog-more"><div class="wrap"><h2 class="sec-title">${esc(T(lang, 'More posts'))}</h2><div class="blog-grid">${more.map((x) => card(x, lang, s)).join('\n')}</div>
  <p class="blog-more__all"><a class="btn btn-line" href="${esc(baseOf(lang, s))}">${esc(T(lang, 'All posts'))}</a></p></div></section>` : ''}`;
  render.custom(req, res, { title: p.title, description: p.excerpt || p.title, noindex: !!preview, html, extra });
}

function feed(req, res, lang) {
  const s = settings(), o = origin(req), x = (v) => esc(v);
  const items = published(lang).slice(0, 30);
  const title = (s.titles || {})[lang] || T(lang, 'Blog');
  res.type('application/rss+xml').set('Cache-Control', 'public, max-age=600').send(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>${x(`${title} | ${(db.getSetting('site', {}) || {}).name || ''}`)}</title><link>${x(o + baseOf(lang, s))}</link><description>${x((s.intros || {})[lang] || title)}</description><language>${x(lang)}</language>
<atom:link href="${x(o + baseOf(lang, s) + '/feed.xml')}" rel="self" type="application/rss+xml"/>
${items.map((p) => `<item><title>${x(p.title)}</title><link>${x(o + postUrl(p, s))}</link><guid isPermaLink="true">${x(o + postUrl(p, s))}</guid><pubDate>${new Date(dateOf(p).replace(' ', 'T') + 'Z').toUTCString()}</pubDate>${p.category ? `<category>${x(catName(p.category, lang, s))}</category>` : ''}<description>${x(p.excerpt || '')}</description></item>`).join('\n')}
</channel></rss>`);
}

// ---------------------------------------------------------------- posts on CMS updates
// What changed between two versions, in a language: the release notes (core/changelog.js) of every version after
// `from` up to `now`; a version without notes gives the descriptions of its migrations (the CMS's own, not a site's).
function cmsChanges(from, now, lang) {
  const out = [];
  const inRange = (v) => (!from || migrator.cmpVersion(v, from) > 0) && migrator.cmpVersion(v, now) <= 0;
  const noted = changelog.versions().filter(inRange);
  for (const v of noted.sort((a, b) => migrator.cmpVersion(b, a))) for (const text of changelog.notes(v, lang)) out.push({ text, version: v });
  try {
    const own = new Set(require('../../core/modules').list().filter((m) => m.external).flatMap((m) => (m.migrations || []).map((x) => x.id)));
    d().prepare('SELECT id, version, description FROM _migrations').all()
      .filter((m) => !own.has(m.id) && m.description && inRange(m.version) && !noted.includes(m.version))
      .sort((a, b) => migrator.cmpVersion(b.version, a.version))
      .forEach((m) => out.push({ text: m.description, version: m.version }));
  } catch { /* no migrations table */ }
  return out;
}
function cmsPostBody(lang, now, changes) {
  const intro = changes.length ? T(lang, 'HemWeb CMS has been updated to version {}. This is what changed:', now) : T(lang, 'HemWeb CMS has been updated to version {}.', now);
  return `<p>${esc(intro)}</p>
${changes.length ? `<ul>${changes.map((m) => `<li>${esc(m.text)}${m.version !== now ? ` <span>(${esc(m.version)})</span>` : ''}</li>`).join('')}</ul>` : ''}
<p>${esc(T(lang, 'The update is on every site that runs HemWeb CMS.'))}</p>`;
}
// A post written before this version had its notes ("This is what changed:" and then nothing, 8 Dec 2026): filled
// in once the notes are there, unless someone edited it.
function repairCmsPosts(now) {
  let rows = [];
  try { rows = d().prepare("SELECT id, lang, body FROM blog_posts WHERE source = 'cms-update' AND source_ref = ?").all(now); } catch { return; }
  for (const r of rows) {
    // untouched: the intro ending in ":" and the closing line, nothing between
    if (!/^\s*<p>[^<]*:<\/p>\s*<p>[^<]*<\/p>\s*$/.test(String(r.body || ''))) continue;
    const notes = changelog.notes(now, r.lang).map((text) => ({ text, version: now }));
    if (!notes.length) continue;
    d().prepare('UPDATE blog_posts SET body = ? WHERE id = ?').run(cleanBody(cmsPostBody(r.lang, now, notes)), r.id);
    console.log(`[blog] Filled in what changed in the post on HemWeb CMS ${now} (${r.lang})`);
  }
}

function cmsUpdatePost() {
  const s = settings(), now = config.CMS_VERSION;
  repairCmsPosts(now);
  if (!s.last_cms_version) { saveSettings({ ...s, last_cms_version: now }); return; }   // a new site: nothing to tell yet
  if (migrator.cmpVersion(now, s.last_cms_version) <= 0) return;
  const from = s.last_cms_version;
  saveSettings({ ...s, last_cms_version: now });
  if (!s.cms_posts) return;
  // one post in every language of the site, with what changed since the site's last version
  for (const lang of i18n.languages()) {
    if (d().prepare("SELECT 1 FROM blog_posts WHERE source = 'cms-update' AND source_ref = ? AND lang = ?").get(now, lang)) continue;
    const body = cmsPostBody(lang, now, cmsChanges(from, now, lang));
    let slug = slugify(`hemweb-cms-${now}`), k = 2;
    while (d().prepare('SELECT 1 FROM blog_posts WHERE lang = ? AND slug = ?').get(lang, slug)) slug = slugify(`hemweb-cms-${now}-${k++}`);
    d().prepare(`INSERT INTO blog_posts (lang, slug, title, excerpt, body, category, status, published_at, author, source, source_ref) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(lang, slug, T(lang, 'What is new in HemWeb CMS {}', now), T(lang, 'HemWeb CMS has been updated to version {}. This is what changed:', now).replace(/:$/, '.'), cleanBody(body),
        s.cms_category || '', s.cms_publish ? 'published' : 'draft', s.cms_publish ? nowIso() : null, 'HemWeb', 'cms-update', now);
  }
  console.log(`[blog] Wrote ${s.cms_publish ? 'published' : 'draft'} posts on HemWeb CMS ${now}`);
}

// ---------------------------------------------------------------- admin screens
const layout = (L, body) => `<div class="blog-admin">${body}</div>`;
const field = (label, input, hint = '') => `<label class="field"><span>${esc(label)}</span>${input}${hint ? `<small class="muted">${esc(hint)}</small>` : ''}</label>`;
const opt = (v, label, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(label)}</option>`;
const statusLabel = (L, p) => (p.status === 'published' ? T(L, 'Published') : T(L, 'Draft'));

function listScreen(req, res) {
  const L = uiLang(req), s = settings();
  const q = { lang: String(req.query.lang || ''), cat: String(req.query.cat || ''), status: String(req.query.status || ''), q: String(req.query.q || '').trim().slice(0, 100) };
  const where = [], args = [];
  if (q.lang) { where.push('lang = ?'); args.push(q.lang); }
  if (q.cat) { where.push('category = ?'); args.push(q.cat); }
  if (q.status) { where.push('status = ?'); args.push(q.status); }
  if (q.q) { where.push("(title LIKE ? ESCAPE '\\' OR excerpt LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')"); const like = `%${q.q.replace(/[\\%_]/g, (c) => '\\' + c)}%`; args.push(like, like, like); }
  const posts = d().prepare(`SELECT * FROM blog_posts${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY COALESCE(published_at, created_at) DESC, id DESC LIMIT 500`).all(...args).map(row);
  const multi = i18n.multi();
  res.screen(layout(L, `<div class="blog-bar">
  <form class="blog-filters" method="get" action="/admin/screen/blog/">
    ${multi ? `<select name="lang" onchange="this.form.requestSubmit()">${opt('', T(L, 'All languages'), q.lang)}${i18n.languages().map((l) => opt(l, i18n.NAMES[l], q.lang)).join('')}</select>` : ''}
    <select name="cat" onchange="this.form.requestSubmit()">${opt('', T(L, 'All categories'), q.cat)}${s.categories.map((c) => opt(c.key, c[L] || c.en || c.key, q.cat)).join('')}</select>
    <select name="status" onchange="this.form.requestSubmit()">${opt('', T(L, 'Status'), q.status)}${opt('published', T(L, 'Published'), q.status)}${opt('draft', T(L, 'Draft'), q.status)}</select>
    <input type="search" name="q" value="${esc(q.q)}" placeholder="${esc(T(L, 'Search in the posts'))}" aria-label="${esc(T(L, 'Search'))}">
  </form>
  <span class="blog-bar__end"><a class="btn" href="/admin/screen/blog/settings">${esc(T(L, 'Settings'))}</a> <a class="btn btn-red" href="/admin/screen/blog/new">${esc(T(L, 'New post'))}</a></span>
</div>
<div class="card">
${posts.length ? `<table class="table blog-table"><thead><tr><th></th><th>${esc(T(L, 'Title'))}</th><th>${esc(T(L, 'Category'))}</th>${multi ? `<th>${esc(T(L, 'Language'))}</th>` : ''}<th>${esc(T(L, 'Status'))}</th><th>${esc(T(L, 'Date'))}</th><th></th></tr></thead><tbody>
${posts.map((p) => `<tr><td class="blog-thumb">${p.cover ? `<img src="${esc(p.cover)}" alt="">` : ''}</td><td><a href="/admin/screen/blog/${p.id}"><strong>${esc(p.title)}</strong></a><br><span class="muted small">${esc(postUrl(p, s))}</span></td>
<td>${esc(catName(p.category, L, s))}</td>${multi ? `<td>${esc(p.lang.toUpperCase())}</td>` : ''}<td><span class="pill ${p.status === 'published' ? 'pill-ok' : ''}">${esc(statusLabel(L, p))}</span></td><td class="small">${esc(fmtDate(dateOf(p), L))}</td>
<td class="blog-actions"><a class="btn btn-sm" href="/admin/screen/blog/${p.id}">${esc(T(L, 'Edit'))}</a> <a class="btn btn-sm btn-ghost" href="${esc(postUrl(p, s))}${p.status === 'published' ? '' : '?preview=1'}" target="_blank" rel="noopener">${esc(T(L, 'View'))}</a></td></tr>`).join('\n')}
</tbody></table>` : `<div class="blog-empty"><p>${esc(T(L, 'No posts yet.'))}</p><p><a class="btn btn-red" href="/admin/screen/blog/new">${esc(T(L, 'Write the first post'))}</a></p></div>`}
</div>`), { title: T(L, 'Blog') });
}

function editScreen(req, res, p, note = '') {
  const L = uiLang(req), s = settings(), isNew = !p.id;
  const tools = [['bold', 'B', 'Bold'], ['italic', 'I', 'Italic'], ['h2', 'H2', 'Heading 2'], ['h3', 'H3', 'Heading 3'], ['insertUnorderedList', '•', 'List'], ['insertOrderedList', '1.', 'Numbered list'], ['blockquote', '“”', 'Quote'], ['createLink', '🔗', 'Link'], ['image', '🖼', 'Image'], ['code', '</>', 'Code']];
  res.screen(layout(L, `<p><a href="/admin/screen/blog/">← ${esc(T(L, 'Back to posts'))}</a></p>
${note ? `<p class="blog-note">${esc(note)}</p>` : ''}
<form class="blog-edit" method="post" action="/admin/screen/blog/${isNew ? 'new' : p.id}" data-blog-edit data-link-prompt="${esc(T(L, 'Address of the link'))}">
<div class="blog-edit__main card">
  ${field(T(L, 'Title'), `<input name="title" required maxlength="200" value="${esc(p.title || '')}" class="blog-title-input">`)}
  ${field(T(L, 'Summary'), `<textarea name="excerpt" rows="2" maxlength="400">${esc(p.excerpt || '')}</textarea>`, T(L, 'One or two sentences: shown on the overview and in search results.'))}
  <div class="field"><span>${esc(T(L, 'Text'))}</span>
    <div class="rte blog-rte"><div class="rte-bar">${tools.map(([c, l, t]) => `<button type="button" data-blog-cmd="${c}" title="${esc(T(L, t))}" aria-label="${esc(T(L, t))}">${esc(l)}</button>`).join('')}</div>
    <div class="rte-area prose" contenteditable="true" data-blog-body>${cleanBody(p.body || '')}</div></div>
    <textarea name="body" hidden>${esc(p.body || '')}</textarea>
  </div>
</div>
<aside class="blog-edit__side card">
  ${field(T(L, 'Status'), `<select name="status">${opt('draft', T(L, 'Draft'), p.status || 'draft')}${opt('published', T(L, 'Published'), p.status)}</select>`)}
  ${field(T(L, 'Publish date'), `<input type="datetime-local" name="published_at" value="${esc(toLocalInput(p.published_at))}">`)}
  ${field(T(L, 'Category'), `<select name="category">${opt('', '—', p.category)}${s.categories.map((c) => opt(c.key, c[L] || c.en || c.key, p.category)).join('')}</select>`)}
  ${i18n.multi() ? field(T(L, 'Language'), `<select name="lang">${i18n.languages().map((l) => opt(l, i18n.NAMES[l], p.lang || i18n.defaultLang())).join('')}</select>`) : ''}
  ${field(T(L, 'Address (slug)'), `<input name="slug" maxlength="80" value="${esc(p.slug || '')}" pattern="[a-z0-9-]*">`, T(L, 'Made from the title when empty'))}
  <div class="field"><span>${esc(T(L, 'Cover photo'))}</span>
    <div class="blog-cover-pick" data-blog-cover>${p.cover ? `<img src="${esc(p.cover)}" alt="">` : ''}<input type="hidden" name="cover" value="${esc(p.cover || '')}">
    <button type="button" class="btn btn-sm" data-blog-pick>${esc(T(L, 'Choose'))}</button> <button type="button" class="btn btn-sm btn-ghost" data-blog-clear${p.cover ? '' : ' hidden'}>${esc(T(L, 'Remove'))}</button></div></div>
  ${field(T(L, 'Photo description'), `<input name="cover_alt" maxlength="200" value="${esc(p.cover_alt || '')}">`, T(L, 'For screen readers and search engines.'))}
  ${field(T(L, 'Author'), `<input name="author" maxlength="120" value="${esc(p.author ?? (isNew ? (req.user.name || '') : ''))}">`)}
  <div class="field"><span>${esc(T(L, 'Button under the post'))}</span>
    <input name="cta_label" maxlength="80" value="${esc(p.cta_label || '')}" placeholder="${esc(T(L, 'Text of the button'))}" aria-label="${esc(T(L, 'Text of the button'))}">
    <input name="cta_url" maxlength="300" value="${esc(p.cta_url || '')}" placeholder="/…" aria-label="${esc(T(L, 'Link of the button'))}">
    <small class="muted">${esc(T(L, 'A page of this site (/…) or an https:// address. Both empty: no button.'))}</small></div>
  <p class="blog-edit__buttons"><button class="btn btn-red">${esc(T(L, 'Save'))}</button>${!isNew ? ` <a class="btn btn-ghost" href="${esc(postUrl(p, s))}${p.status === 'published' ? '' : '?preview=1'}" target="_blank" rel="noopener">${esc(T(L, 'View'))}</a>` : ''}</p>
</aside>
</form>
${!isNew ? `<form method="post" action="/admin/screen/blog/${p.id}/delete" data-blog-delete data-confirm="${esc(T(L, 'Delete this post?'))}"><button class="btn btn-sm btn-ghost blog-del">${esc(T(L, 'Delete'))}</button></form>` : ''}`), { title: isNew ? T(L, 'New post') : p.title });
}

function savePost(req, id) {
  const b = req.body || {}, s = settings();
  const lang = i18n.languages().includes(b.lang) ? b.lang : (id ? row(d().prepare('SELECT * FROM blog_posts WHERE id = ?').get(id))?.lang : i18n.defaultLang()) || i18n.defaultLang();
  const title = String(b.title || '').trim().slice(0, 200);
  if (!title) throw Object.assign(new Error('A title is needed'), { status: 400 });
  let slug = slugify(b.slug || title), k = 2;
  while (d().prepare('SELECT 1 FROM blog_posts WHERE lang = ? AND slug = ? AND id <> ?').get(lang, slug, id || 0)) slug = `${slugify(b.slug || title).slice(0, 74)}-${k++}`;
  const status = b.status === 'published' ? 'published' : 'draft';
  const raw = String(b.published_at || '').slice(0, 16);
  let at = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw) ? fromLocalInput(raw) : null;
  if (!at && status === 'published') at = nowIso();
  const cover = String(b.cover || '').trim();
  const vals = { lang, slug, title, excerpt: String(b.excerpt || '').trim().slice(0, 400), body: cleanBody(b.body), cover: IMG_SRC.test(cover) ? cover : '',
    cover_alt: String(b.cover_alt || '').trim().slice(0, 200), category: s.categories.some((c) => c.key === b.category) ? b.category : '', status, published_at: at, author: String(b.author || '').trim().slice(0, 120) };
  const ctaUrl = String(b.cta_url || '').trim().slice(0, 300), ctaLabel = String(b.cta_label || '').trim().slice(0, 80);
  if (ctaLabel && ctaUrl && !CTA_URL.test(ctaUrl)) throw Object.assign(new Error('The link of the button must be a page of this site (/…) or an https:// address'), { status: 400 });
  Object.assign(vals, { cta_label: ctaLabel && ctaUrl ? ctaLabel : '', cta_url: ctaLabel && ctaUrl ? ctaUrl : '' });
  if (id) {
    d().prepare(`UPDATE blog_posts SET lang=@lang, slug=@slug, title=@title, excerpt=@excerpt, body=@body, cover=@cover, cover_alt=@cover_alt, category=@category, status=@status, published_at=@published_at, author=@author, cta_label=@cta_label, cta_url=@cta_url, updated_at=datetime('now') WHERE id=@id`).run({ ...vals, id });
    return id;
  }
  return d().prepare(`INSERT INTO blog_posts (lang, slug, title, excerpt, body, cover, cover_alt, category, status, published_at, author, cta_label, cta_url, source) VALUES (@lang,@slug,@title,@excerpt,@body,@cover,@cover_alt,@category,@status,@published_at,@author,@cta_label,@cta_url,'manual')`).run(vals).lastInsertRowid;
}

function settingsScreen(req, res, note = '') {
  const L = uiLang(req), s = settings();
  res.screen(layout(L, `<p><a href="/admin/screen/blog/">← ${esc(T(L, 'Back to posts'))}</a></p>${note ? `<p class="blog-note">${esc(note)}</p>` : ''}
<form class="card blog-settings" method="post" action="/admin/screen/blog/settings">
  <h2>${esc(T(L, 'Blog settings'))}</h2>
  ${i18n.languages().map((l) => `${field(`${T(L, 'Title of the blog')} (${l.toUpperCase()})`, `<input name="title_${l}" maxlength="120" value="${esc((s.titles || {})[l] || '')}" placeholder="${esc(T(l, 'Blog'))}">`)}
  ${field(`${T(L, 'Intro of the blog')} (${l.toUpperCase()})`, `<textarea name="intro_${l}" rows="2" maxlength="400">${esc((s.intros || {})[l] || '')}</textarea>`)}
  ${field(`${T(L, 'Title in search engines')} (${l.toUpperCase()})`, `<input name="seo_title_${l}" maxlength="120" value="${esc((s.seo_titles || {})[l] || '')}">`, T(L, 'Empty: the title of the blog'))}
  ${field(`${T(L, 'Description in search engines')} (${l.toUpperCase()})`, `<textarea name="seo_description_${l}" rows="2" maxlength="300">${esc((s.seo_descriptions || {})[l] || '')}</textarea>`, T(L, 'Empty: the intro of the blog'))}`).join('')}
  ${field(T(L, 'Address of the blog'), `<input name="slug" maxlength="40" pattern="[a-z0-9-]+" value="${esc(s.slug)}">`, baseOf(i18n.defaultLang(), s))}
  ${field(T(L, 'Posts per page'), `<input type="number" name="per_page" min="1" max="48" value="${esc(s.per_page)}">`)}
  ${field(T(L, 'Categories'), `<textarea name="categories" rows="4">${esc(s.categories.map((c) => `${c.key} | ${c.en || ''} | ${c.nl || ''}`).join('\n'))}</textarea>`, T(L, 'One per line: key | name in English | name in Dutch'))}
  <h3>${esc(T(L, 'Posts on CMS updates'))}</h3>
  <label class="check"><input type="checkbox" name="cms_posts" value="1"${s.cms_posts ? ' checked' : ''}> ${esc(T(L, 'Write a post when the CMS is updated, with what is new'))}</label>
  <label class="check"><input type="checkbox" name="cms_publish" value="1"${s.cms_publish ? ' checked' : ''}> ${esc(T(L, 'Publish it straight away (otherwise it waits as a draft)'))}</label>
  ${field(T(L, 'Category of those posts'), `<select name="cms_category">${opt('', '—', s.cms_category)}${s.categories.map((c) => opt(c.key, c[L] || c.en || c.key, s.cms_category)).join('')}</select>`)}
  <p><button class="btn btn-red">${esc(T(L, 'Save'))}</button></p>
</form>`), { title: T(L, 'Blog settings') });
}

// ---------------------------------------------------------------- the module
module.exports = {
  id: 'blog', name: 'Blog',
  description: 'Blog: posts with a cover photo, categories and a rich text body per language, an overview with pages, RSS, a "latest posts" block and (optionally) a post on every CMS update.',
  permissions: { [PERM]: 'Write and publish blog posts' },
  admin: [{ id: 'blog', label: 'Blog', icon: 'file', perm: PERM, order: 12, group: 'Content', screen: '/' }],
  migrations: [{
    id: 'blog_001_initial', version: '1.12.0', order: 60, description: 'Blog: posts with categories, a cover photo and RSS, and a block with the latest posts',
    up(db1) {
      db1.exec(`
        CREATE TABLE IF NOT EXISTS blog_posts (id INTEGER PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', slug TEXT NOT NULL, title TEXT NOT NULL,
          excerpt TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT '', cover_alt TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', published_at TEXT, author TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL DEFAULT 'manual', source_ref TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (lang, slug));
        CREATE INDEX IF NOT EXISTS blog_posts_list ON blog_posts(lang, status, published_at);`);
      // editors (who may change pages) may also write posts
      for (const r of db1.prepare('SELECT id, permissions FROM roles').all()) {
        let p = []; try { p = JSON.parse(r.permissions || '[]'); } catch {}
        if (!p.includes('*') && p.includes('pages.edit') && !p.includes(PERM)) db1.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify([...p, PERM]), r.id);
      }
    },
  }, {
    id: 'blog_002_cta', version: '1.12.0', order: 61, description: 'Blog: a button under a post (text and link), search in the posts, the blog in the theme’s own design',
    up(db1) {
      const cols = new Set(db1.prepare('PRAGMA table_info(blog_posts)').all().map((c) => c.name));
      if (!cols.has('cta_label')) db1.exec("ALTER TABLE blog_posts ADD COLUMN cta_label TEXT NOT NULL DEFAULT ''");
      if (!cols.has('cta_url')) db1.exec("ALTER TABLE blog_posts ADD COLUMN cta_url TEXT NOT NULL DEFAULT ''");
    },
  }],

  blocks: {
    'blog-posts': {
      label: 'Blog: latest posts', icon: 'file', group: 'Content', description: 'The newest posts, from all or one category',
      fields: [
        { name: 'title', type: 'text', label: 'Heading' },
        { name: 'lead', type: 'textarea', label: 'Intro' },
        { name: 'category', type: 'text', label: 'Category (key, empty: all)' },
        { name: 'count', type: 'number', label: 'Number of posts', default: 3 },
        { name: 'link', type: 'text', label: 'Text of the link to all posts' },
        ...blocks.COLLECTION_FIELDS({ cols: 3 }),
      ],
      defaults: { title: 'Latest posts', count: 3, link: 'All posts' },
      render(dt, ctx) {
        const { f, h } = ctx, lang = ctx.lang || i18n.defaultLang(), s = settings();
        const list = latest(lang, Math.max(1, Math.min(12, +dt.count || 3)), String(dt.category || '').trim());
        if (!list.length && !ctx.edit) return '';
        return `<section class="sec b-blog"><div class="wrap">
  ${dt.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(dt.title)}</h2>` : ''}
  ${dt.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${h.esc(dt.lead)}</p>` : ''}
  ${list.length ? h.collection(list.map((p) => card(p, lang, s)), { cols: dt.cols || 3, layout: dt.layout, mobile: dt.mobile, autoplay: dt.autoplay, cls: 'cards blog-grid', label: dt.title || 'Blog', t: ctx.t }) : `<p class="muted">${h.esc(T(lang, 'No posts yet.'))}</p>`}
  ${dt.link || f('link') ? `<p class="blog-more__all"><a class="btn btn-line" href="${h.esc(baseOf(lang, s))}"${f('link')}>${h.esc(dt.link)}</a></p>` : ''}
</div></section>`;
      },
    },
  },

  // the blog's own styles on every page (also where the block is used), and its RSS feed on blog pages
  pageHead(ctx) {
    let own = true;
    try { const t = require('../../core/themes').active(); own = !(t && t.blog && t.blog.styles === false); } catch {}
    const css = own ? inlineCss() : '';
    return `${own ? (css ? `<style data-blog-css>${css}</style>` : `<link rel="stylesheet" href="${esc(require('../../core/assets').siteAsset('blog.css'))}">`) : ''}${ctx.extra && ctx.extra.feed ? `<link rel="alternate" type="application/rss+xml" href="${esc(ctx.extra.feed)}">` : ''}`;
  },
  robots: () => ['Sitemap: ' + origin() + '/blog-sitemap.xml'],

  setup({ app, screens }) {
    // ---- website: /blog, /<lang>/blog (the address can be changed in the settings)
    const langOk = (l) => (i18n.multi() ? (i18n.languages().includes(l) ? l : null) : i18n.defaultLang());
    const match = (req) => {
      const s = settings(), parts = req.path.split('/').filter(Boolean);
      const lang = i18n.multi() ? langOk(parts.shift()) : i18n.defaultLang();
      if (!lang || parts[0] !== s.slug) return null;
      return { lang, rest: parts.slice(1) };
    };
    app.get('/blog-sitemap.xml', (req, res) => {
      const s = settings(), o = origin(req);
      const rows = d().prepare("SELECT * FROM blog_posts WHERE status = 'published' AND (published_at IS NULL OR published_at <= ?) ORDER BY published_at DESC").all(nowIso()).map(row);
      const langs = [...new Set(rows.map((p) => p.lang))];
      res.type('application/xml').set('Cache-Control', 'public, max-age=600').send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${langs.map((l) => `<url><loc>${esc(o + baseOf(l, s))}</loc></url>`).join('\n')}
${rows.map((p) => `<url><loc>${esc(o + postUrl(p, s))}</loc><lastmod>${esc(String(p.updated_at || dateOf(p)).slice(0, 10))}</lastmod></url>`).join('\n')}
</urlset>`);
    });
    app.get(/^\/(?:[a-z]{2}\/)?[a-z0-9-]+(?:\/.*)?$/, (req, res, next) => {
      const m = match(req);
      if (!m) return next();
      const [a, b] = m.rest, pageNo = Math.max(1, parseInt(req.query.page, 10) || 1);
      try {
        if (!a) return overview(req, res, m.lang, { pageNo });
        if (a === 'feed.xml' && !b) return feed(req, res, m.lang);
        if ((a === 'categorie' || a === 'category') && b) return settings().categories.some((c) => c.key === b) ? overview(req, res, m.lang, { cat: b, pageNo }) : next();
        if (!b) return single(req, res, next, m.lang, a);
        return next();
      } catch (e) { return next(e); }
    });

    // ---- a post when the CMS has been updated (on start, after the migrations)
    setImmediate(() => { try { cmsUpdatePost(); } catch (e) { console.error('[blog] update post:', e.message); } });

    // ---- admin screens
    if (!screens) return;
    const need = (req, res, next) => (rbac.can(req.user, PERM) ? next() : res.screen(`<div class="card"><p>${esc(T(uiLang(req), 'Forbidden'))}</p></div>`, { status: 403 }));
    screens.use(need);
    screens.use(require('express').urlencoded({ extended: false, limit: '2mb' }));
    screens.get('/', listScreen);
    screens.get('/settings', (req, res) => settingsScreen(req, res));
    screens.post('/settings', (req, res) => {
      const b = req.body || {}, s = settings(), L = uiLang(req);
      const cats = String(b.categories || '').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[0])
        .map(([key, en, nl]) => ({ key: slugify(key).slice(0, 30), en: (en || key).slice(0, 60), nl: (nl || en || key).slice(0, 60) })).slice(0, 30);
      const titles = {}, intros = {}, seoTitles = {}, seoDescs = {};
      for (const l of i18n.languages()) {
        titles[l] = String(b[`title_${l}`] || '').trim().slice(0, 120); intros[l] = String(b[`intro_${l}`] || '').trim().slice(0, 400);
        seoTitles[l] = String(b[`seo_title_${l}`] || '').trim().slice(0, 120); seoDescs[l] = String(b[`seo_description_${l}`] || '').trim().slice(0, 300);
      }
      saveSettings({ ...s, titles, intros, seo_titles: seoTitles, seo_descriptions: seoDescs, slug: slugify(b.slug || 'blog').slice(0, 40) || 'blog', per_page: Math.max(1, Math.min(48, parseInt(b.per_page, 10) || 9)),
        categories: cats.length ? cats : s.categories, cms_posts: b.cms_posts === '1', cms_publish: b.cms_publish === '1', cms_category: String(b.cms_category || '') });
      settingsScreen(req, res, T(L, 'Saved'));
    });
    screens.get('/new', (req, res) => editScreen(req, res, { status: 'draft' }));
    screens.post('/new', (req, res, next) => { try { const id = savePost(req, 0); events.changed('blog', id, 'saved'); res.redirect(`/admin/screen/blog/${id}?saved=1`); } catch (e) { next(e); } });
    screens.get('/:id', (req, res) => {
      const p = row(d().prepare('SELECT * FROM blog_posts WHERE id = ?').get(+req.params.id || 0));
      if (!p) return res.screen(`<div class="card"><p>${esc(T(uiLang(req), 'Not found'))}</p></div>`, { status: 404 });
      editScreen(req, res, p, req.query.saved ? T(uiLang(req), 'Saved') : '');
    });
    screens.post('/:id', (req, res, next) => { try { const id = +req.params.id || 0; if (!d().prepare('SELECT 1 FROM blog_posts WHERE id = ?').get(id)) return next(); savePost(req, id); events.changed('blog', id, 'saved'); res.redirect(`/admin/screen/blog/${id}?saved=1`); } catch (e) { next(e); } });
    screens.post('/:id/delete', (req, res) => { d().prepare('DELETE FROM blog_posts WHERE id = ?').run(+req.params.id || 0); events.changed('blog', +req.params.id || 0, 'deleted'); res.redirect('/admin/screen/blog/'); });
  },

  // other modules (a site's own sitemap or search, a site that brings posts it had): the published posts and their addresses
  posts: {
    published: (lang = i18n.defaultLang()) => published(lang).map((p) => view(p, lang)),
    url: (p) => postUrl(row(p)),
    settings: () => settings(),
    saveSettings: (next) => saveSettings({ ...settings(), ...next }),
    /** Posts a site had elsewhere, taken over once: { slug, title, excerpt, body, cover, cover_alt, author, status, published_at, cta_label, cta_url, source_ref, lang? }.
     *  A post with the same source and source_ref, or the same address, is left alone. → the number added. */
    adopt(list, source = 'import') {
      let n = 0;
      d().transaction(() => {
        for (const x of list || []) {
          const lang = i18n.languages().includes(x.lang) ? x.lang : i18n.defaultLang();
          const slug = slugify(x.slug || x.title);
          if (x.source_ref && d().prepare('SELECT 1 FROM blog_posts WHERE source = ? AND source_ref = ?').get(source, String(x.source_ref))) continue;
          if (d().prepare('SELECT 1 FROM blog_posts WHERE lang = ? AND slug = ?').get(lang, slug)) continue;
          const cover = String(x.cover || '').trim(), ctaUrl = String(x.cta_url || '').trim(), ctaLabel = String(x.cta_label || '').trim();
          d().prepare(`INSERT INTO blog_posts (lang, slug, title, excerpt, body, cover, cover_alt, category, status, published_at, author, cta_label, cta_url, source, source_ref, created_at, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE(?, datetime('now')),COALESCE(?, datetime('now')))`).run(lang, slug, String(x.title || slug).slice(0, 200), String(x.excerpt || '').slice(0, 400),
            cleanBody(x.body), IMG_SRC.test(cover) ? cover : '', String(x.cover_alt || '').slice(0, 200), String(x.category || ''), x.status === 'published' ? 'published' : 'draft', x.published_at || null,
            String(x.author || '').slice(0, 120), ctaLabel && CTA_URL.test(ctaUrl) ? ctaLabel.slice(0, 80) : '', ctaLabel && CTA_URL.test(ctaUrl) ? ctaUrl.slice(0, 300) : '', source, String(x.source_ref || ''),
            x.created_at || null, x.updated_at || null);
          n++;
        }
      })();
      if (n) events.changed('blog', null, 'adopted');
      return n;
    },
  },
  // for tests
  _test: { cleanBody, slugify, cmsUpdatePost, settings },
};
