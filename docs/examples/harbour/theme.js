'use strict';
// Harbour: a calm theme for a restaurant or a small business. Its own layout, header, footer and look; the XMS's
// built-in blocks keep their markup and get Harbour's colours and fonts (assets/style.css); the hero is its own.
module.exports = {
  name: 'Harbour',
  requires: '>=1.16.0',                                   // the oldest XMS this theme works with
  menus: { main: 'Main menu', footer: 'Footer menu' },    // the menus under Navigation
  regions: { announcement: 'Announcement bar', footer: 'Footer' },   // fixed blocks the layout places
  templates: { default: 'Default', landing: 'Landing page (no menu)' },   // chosen per page (Page settings)

  // the whole page around the content; c is the page context (see the manual, "Make your own theme")
  layout(c) {
    const { esc } = c;
    const T = c.t;                                         // the XMS's own words in the page's language
    const link = (it) => `<li${it.active ? ' class="on"' : ''}><a href="${esc(it.href)}"${it.active ? ' aria-current="page"' : ''}${it.new_tab ? ' target="_blank" rel="noopener"' : ''}>${esc(it.label)}</a>${
      it.children.length ? `<ul>${it.children.map(link).join('')}</ul>` : ''}</li>`;
    const announcement = c.fixed('announcement');
    const landing = c.template === 'landing';
    return `<!doctype html>
<html lang="${esc(c.lang || c.site.language || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(c.title)}${c.title !== c.site.name ? ' · ' + esc(c.site.name) : ''}</title>
${c.description ? `<meta name="description" content="${esc(c.description)}">` : ''}
${c.noindex ? '<meta name="robots" content="noindex">' : ''}
<link rel="icon" href="${c.site.logo && /\.svg$/i.test(c.site.logo) ? esc(c.site.logo) : c.asset('icon.svg')}" type="image/svg+xml">
<link rel="stylesheet" href="/theme/hemweb/blocks.css">
${c.shopEnabled ? '<link rel="stylesheet" href="/theme/hemweb/shop.css">' : ''}
<link rel="stylesheet" href="${c.asset('style.css')}">
${c.head}
</head>
<body class="tpl-${esc(c.template || 'default')}${c.edit ? ' is-editing' : ''}">
<a class="skip" href="#main">${T('Skip to content')}</a>
${announcement ? `<div class="hb-announce">${announcement}</div>` : ''}
<header class="hb-head">
  <div class="wrap hb-head__row">
    <a class="hb-brand" href="${esc(c.homeHref || '/')}">${c.site.logo ? `<img src="${esc(c.site.logo)}" alt="">` : ''}<span>${esc(c.site.name)}</span></a>
    ${landing ? '' : `<button class="hb-menu" type="button" aria-expanded="false" aria-controls="hb-nav">${T('Menu')}</button>
    <nav class="hb-nav" id="hb-nav" aria-label="${T('Main')}"><ul>${c.nav('main').map(link).join('')}</ul>
      ${c.languages.length > 1 ? `<span class="hb-lang">${c.languages.map((l) => `<a href="${esc(l.href)}" hreflang="${esc(l.code)}"${l.current ? ' aria-current="true"' : ''}>${esc(l.code.toUpperCase())}</a>`).join('')}</span>` : ''}
      ${c.searchHref ? `<a class="hb-icon" href="${esc(c.searchHref)}" aria-label="${T('Search')}">⌕</a>` : ''}
      ${c.shopEnabled ? `<a class="hb-icon" href="/cart" aria-label="${T('Cart')}">🛒</a>` : ''}
    </nav>`}
  </div>
</header>
<main id="main">
${c.content}
</main>
<footer class="hb-foot">
  <div class="wrap hb-foot__grid">
    <div>${c.fixed('footer')}</div>
    <ul class="hb-foot__nav">${c.nav('footer').map((i) => `<li><a href="${esc(i.href)}">${esc(i.label)}</a></li>`).join('')}</ul>
  </div>
  <div class="wrap hb-foot__base">© ${new Date().getFullYear()} ${esc(c.site.name)}
    <button type="button" class="hb-linkbtn" data-consent-open hidden>${T('Cookie settings')}</button></div>
</footer>
<script src="${c.asset('theme.js')}" defer></script>
${c.foot}
</body>
</html>`;
  },

  // a block of the XMS drawn by the theme itself: the same fields, Harbour's own markup
  blocks: {
    // the hero's fields (eyebrow, title, lead, button, secondary, image) stay the XMS's own; f(field) makes each one
    // clickable in the editor, also when it is empty (f() then returns attributes, so an empty field still shows)
    hero(d, { f, h }) {
      const btn = (b, cls, name) => (b && b.url ? `<a class="btn ${cls}" href="${h.esc(b.url)}"${f(name, 'link')}>${h.esc(b.label || 'Read more')}</a>` : '');
      return `<section class="hb-hero">
  <div class="wrap hb-hero__inner">
    <div class="hb-hero__text">
      ${d.eyebrow || f('eyebrow') ? `<p class="hb-hero__eyebrow"${f('eyebrow')}>${h.esc(d.eyebrow)}</p>` : ''}
      <h1${f('title')}>${h.esc(d.title)}</h1>
      ${d.lead || f('lead') ? `<p class="hb-hero__lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
      <div class="actions">${btn(d.button, 'btn-red', 'button')}${btn(d.secondary, 'btn-ghost', 'secondary')}</div>
    </div>
    ${d.image ? `<figure class="hb-hero__img"${f('image', 'image')}>${h.img(d.image, '')}</figure>` : ''}
  </div>
</section>`;
    },
  },
};
