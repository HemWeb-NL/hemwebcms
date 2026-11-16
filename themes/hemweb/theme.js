'use strict';
// HemWeb house-style theme for Hemweb CMS, with 50 presets (see presets.js).
const presets = require('./presets');
const LOGO = (title) => `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="32" fill="var(--dark)"/><g stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".92"><line x1="19" y1="17" x2="19" y2="47"/><line x1="45" y1="17" x2="45" y2="47"/><line x1="19" y1="32" x2="45" y2="32"/></g><g stroke="var(--red)" stroke-width="2.4" stroke-linecap="round"><line x1="19" y1="17" x2="45" y2="47"/><line x1="45" y1="17" x2="19" y2="47"/></g><g fill="#fff"><circle cx="19" cy="17" r="4.2"/><circle cx="19" cy="47" r="4.2"/><circle cx="45" cy="17" r="4.2"/><circle cx="45" cy="47" r="4.2"/><circle cx="19" cy="32" r="3.4"/></g><circle cx="32" cy="32" r="5.6" fill="var(--red)"/></svg>`;
module.exports = {
  presets: presets.PRESETS,
  presetsLib: presets,
  defaultPreset: presets.DEFAULT,
  name: 'HemWeb',
  requires: '>=1.2.0',
  menus: { main: 'Main menu', footer: 'Footer menu' },
  regions: { announcement: 'Announcement bar', footer: 'Footer' },
  templates: { default: 'Default', landing: 'Landing page (no announcement bar)' },

  layout(c) {
    const { esc } = c;
    const preset = presets.resolve(c.preset, c.site.theme_custom);
    const navItem = (it, depth = 0) => {
      const kids = it.children.length ? `<ul class="nav-sub">${it.children.map(k => navItem(k, depth + 1)).join('')}</ul>` : '';
      return `<li class="${it.children.length ? 'has-sub' : ''}${it.active ? ' is-active' : ''}${it.hidden ? ' is-hidden' : ''}">
        <a href="${esc(it.href)}"${it.active ? ' aria-current="page"' : ''}${it.new_tab ? ' target="_blank" rel="noopener"' : ''}>${esc(it.label)}</a>${kids}</li>`;
    };
    const main = c.nav('main');
    const foot = c.nav('footer');
    const announcement = c.template === 'landing' ? '' : c.fixed('announcement');
    return `<!doctype html>
<html lang="${esc(c.site.language || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(c.title)}${c.title !== c.site.name ? ' · ' + esc(c.site.name) : ''}</title>
${c.description ? `<meta name="description" content="${esc(c.description)}">` : ''}
${c.noindex ? '<meta name="robots" content="noindex">' : ''}
<meta name="generator" content="Hemweb CMS ${esc(c.version)}">
<meta name="theme-color" content="${esc(preset.tokens.dark)}">
<link rel="icon" href="${c.asset('favicon.svg')}" type="image/svg+xml">
<link rel="preload" href="/fonts/figtree-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/bricolage-grotesque-latin-800-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${c.asset('site.css')}">
<link rel="stylesheet" href="${c.asset('variants.css')}">
<link rel="stylesheet" href="${c.asset('blocks.css')}">
<style id="theme-preset">${presets.css(preset)}</style>
${c.head}
</head>
<body class="tpl-${esc(c.template || 'default')} ${esc(presets.bodyClasses(preset))}${c.edit ? ' is-editing' : ''}">
<a class="skip" href="#main">Skip to content</a>
${announcement ? `<div class="announce">${announcement}</div>` : ''}
<header class="site-head" data-head>
  <div class="wrap head-row">
    <a class="brand" href="${esc(c.homeHref || '/')}" aria-label="${esc(c.site.name)} home">${LOGO()}<span>${esc(c.site.name)}</span></a>
    <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav" data-nav-toggle><span></span><span></span><span></span><span class="sr">Menu</span></button>
    <nav class="site-nav" id="site-nav" aria-label="Main">
      <ul>${main.map(i => navItem(i)).join('')}</ul>
      <div class="head-actions">
        ${c.languages && c.languages.length > 1 ? `<nav class="lang-switch" aria-label="Language">${c.languages.map(l => `<a href="${esc(l.href)}" hreflang="${esc(l.code)}" lang="${esc(l.code)}"${l.current ? ' aria-current="true"' : ''} title="${esc(l.name)}">${esc(l.code.toUpperCase())}</a>`).join('')}</nav>` : ''}
        ${c.shopEnabled ? `<a class="cart-btn" href="/cart" aria-label="Cart"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="10" cy="20" r="1.4" fill="currentColor"/><circle cx="17" cy="20" r="1.4" fill="currentColor"/></svg><span class="cart-count" data-cart-count hidden>0</span></a>` : ''}
        <a class="lock-btn" href="/admin/" aria-label="Sign in to the CMS" title="Sign in"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2"/></svg></a>
      </div>
    </nav>
  </div>
  <div class="read-progress" aria-hidden="true"><i data-progress></i></div>
</header>
<main id="main">
${c.content}
</main>
<footer class="site-foot">
  <div class="wrap foot-grid">
    <div class="foot-brand"><span style="width:44px;flex:none;display:block">${LOGO()}</span>${c.fixed('footer')}</div>
    ${foot.length ? `<nav aria-label="Footer"><ul class="foot-nav">${foot.map(i => `<li><a href="${esc(i.href)}">${esc(i.label)}</a></li>`).join('')}</ul></nav>` : ''}
  </div>
  <div class="wrap foot-base"><span>© ${new Date().getFullYear()} ${esc(c.site.name)}</span><span><button type="button" class="consent-link" data-consent-open hidden>Cookie settings</button> <a class="made-by" href="https://hemweb.nl" rel="noopener">Realized by HemWeb</a></span></div>
</footer>
<script src="${c.asset('site.js')}" defer></script>
<script src="${c.asset('effects.js')}" defer></script>
${c.foot}
</body>
</html>`;
  },
};
