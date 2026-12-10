'use strict';
/*
 * Social media (10 Dec 2026).
 *   Settings   Settings → Social media: the site's profiles on Facebook, Instagram, LinkedIn, TikTok, Reddit, Snapchat,
 *              X (Twitter) and YouTube (a full address or just the name), whether the footer shows them, and the image a
 *              shared page shows when it has none of its own.
 *   Blocks     "Share buttons" (share): WhatsApp, Telegram, email, text message, Facebook, X, LinkedIn, Reddit, Pinterest,
 *              copy the link and the phone's own share menu. "Social media links" (social-links): the profiles above.
 *   Themes     ctx.socialLinks: the profiles as a row of icons for the footer ('' when there are none or the footer
 *              should not show them). The HemWeb theme shows it under the footer text.
 *   Pages      every public page gets the Open Graph and X card tags a shared link needs for its preview (title,
 *              description, address, image), and the home page the organisation with its profiles (schema.org
 *              sameAs). A tag the theme writes itself is left alone, so a theme with its own tags keeps them.
 */
const db = require('../../core/db');
const config = require('../../core/config');
const { esc, safeUrl } = require('../../core/security');
const icons = require('./icons');

const err = (status, message) => Object.assign(new Error(message), { status });

// ---------------------------------------------------------------- profiles
// hosts: the addresses that belong to the network; from(name): the address of a profile given by its name
const NETWORKS = {
  facebook: { name: 'Facebook', hosts: ['facebook.com', 'fb.com', 'fb.me'], example: 'https://www.facebook.com/yourpage', from: (n) => `https://www.facebook.com/${n}` },
  instagram: { name: 'Instagram', hosts: ['instagram.com', 'instagr.am'], example: 'https://www.instagram.com/yourname', from: (n) => `https://www.instagram.com/${n}/` },
  linkedin: { name: 'LinkedIn', hosts: ['linkedin.com', 'lnkd.in'], example: 'https://www.linkedin.com/company/yourcompany',
    from: (n) => `https://www.linkedin.com/${/^(in|company|school|showcase)\//.test(n) ? n : 'company/' + n}/` },
  tiktok: { name: 'TikTok', hosts: ['tiktok.com'], example: 'https://www.tiktok.com/@yourname', from: (n) => `https://www.tiktok.com/@${n}` },
  reddit: { name: 'Reddit', hosts: ['reddit.com', 'redd.it'], example: 'https://www.reddit.com/r/yourcommunity',
    from: (n) => `https://www.reddit.com/${/^r\//.test(n) ? n : 'user/' + n.replace(/^(u|user)\//, '')}/` },
  snapchat: { name: 'Snapchat', hosts: ['snapchat.com'], example: 'https://www.snapchat.com/add/yourname', from: (n) => `https://www.snapchat.com/add/${n}` },
  x: { name: 'X (Twitter)', hosts: ['x.com', 'twitter.com'], example: 'https://x.com/yourname', from: (n) => `https://x.com/${n}` },
  youtube: { name: 'YouTube', hosts: ['youtube.com', 'youtu.be'], example: 'https://www.youtube.com/@yourchannel', from: (n) => `https://www.youtube.com/@${n}` },
  // added 10 Dec 2026 for the sites that link to them (pepecoin.be, hemweb.nl, …)
  whatsapp: { name: 'WhatsApp', hosts: ['wa.me', 'whatsapp.com'], example: '+31 6 12345678', from: (n) => `https://wa.me/${n.replace(/\D/g, '')}` },
  telegram: { name: 'Telegram', hosts: ['t.me', 'telegram.me'], example: 'https://t.me/yourchannel', from: (n) => `https://t.me/${n}` },
  discord: { name: 'Discord', hosts: ['discord.gg', 'discord.com'], example: 'https://discord.gg/yourinvite', from: (n) => `https://discord.gg/${n}` },
  pinterest: { name: 'Pinterest', hosts: ['pinterest.com', 'pinterest.nl', 'pin.it'], example: 'https://www.pinterest.com/yourname', from: (n) => `https://www.pinterest.com/${n}/` },
  threads: { name: 'Threads', hosts: ['threads.net', 'threads.com'], example: 'https://www.threads.net/@yourname', from: (n) => `https://www.threads.net/@${n}` },
  bluesky: { name: 'Bluesky', hosts: ['bsky.app'], example: 'yourname.bsky.social', from: (n) => `https://bsky.app/profile/${n}` },
  mastodon: { name: 'Mastodon', hosts: null, example: '@yourname@mastodon.social', from: (n) => { const m = /^([\w.]+)@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(n); if (!m) throw err(400, 'Mastodon: fill in the address of your profile or @name@server'); return `https://${m[2].toLowerCase()}/@${m[1]}`; } },
  github: { name: 'GitHub', hosts: ['github.com'], example: 'https://github.com/yourname', from: (n) => `https://github.com/${n}` },
  twitch: { name: 'Twitch', hosts: ['twitch.tv'], example: 'https://www.twitch.tv/yourchannel', from: (n) => `https://www.twitch.tv/${n}` },
};
const ORDER = Object.keys(NETWORKS);

// a profile as typed (an address, "www.…", "@name" or "name") → its https address; '' for empty; an error for
// an address of another site
function profileUrl(id, input) {
  const net = NETWORKS[id];
  let v = String(input ?? '').trim();
  if (!v) return '';
  if (v.length > 300) throw err(400, `${net.name}: that address is too long`);
  // WhatsApp: a phone number in any notation
  if (id === 'whatsapp' && /^\+?[\d\s().-]{8,20}$/.test(v)) return net.from(v);
  // Mastodon: @name@server
  if (id === 'mastodon' && /^@?[\w.]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(v)) return net.from(v.replace(/^@/, ''));
  const looksLikeUrl = /^[a-z]+:\/\//i.test(v) || /^(www\.|m\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(v) || (net.hosts || []).some((h) => v.toLowerCase() === h || v.toLowerCase() === 'www.' + h);
  if (!looksLikeUrl) {
    if (id === 'mastodon') return net.from(v);
    const n = v.replace(/^@/, '').replace(/\/+$/, '');
    if (!/^[\w.\-]+(\/[\w.\-]+)?$/.test(n)) throw err(400, `${net.name}: fill in the address of the page (for example ${net.example}) or just the name`);
    return net.from(n);
  }
  if (!/^[a-z]+:\/\//i.test(v)) v = 'https://' + v;
  let u;
  try { u = new URL(v); } catch { throw err(400, `${net.name}: that is not an address`); }
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|web|nl|en)\./, '');
  if (!/^https?:$/.test(u.protocol) || (net.hosts && !net.hosts.some((h) => host === h || host.endsWith('.' + h)))) throw err(400, `${net.name}: that is not a ${net.name} address (for example ${net.example})`);
  u.protocol = 'https:';
  u.hash = '';
  return safeUrl(u.toString());
}

const DEFAULTS = { profiles: {}, footer: true, share_image: '', share: null };
function settings() {
  const s = { ...DEFAULTS, ...(db.getSetting('social', {}) || {}) };
  s.profiles = Object.fromEntries(ORDER.filter((k) => s.profiles && s.profiles[k]).map((k) => [k, String(s.profiles[k])]));
  return s;
}
// the profiles that are filled in, in a fixed order: [{ id, name, url }]
const profiles = (s = settings()) => ORDER.filter((k) => s.profiles[k]).map((k) => ({ id: k, name: NETWORKS[k].name, url: s.profiles[k] }));
// the X account for twitter:site ("@name"), from the X profile's address
function xHandle(s = settings()) {
  const m = /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/@?([A-Za-z0-9_]{1,15})\/?$/.exec(s.profiles.x || '');
  return m ? '@' + m[1] : '';
}

// ---------------------------------------------------------------- the settings card (Settings → Social media)
const panel = {
  id: 'profiles', title: 'Social media', icon: 'megaphone', place: 'settings', perm: 'settings.manage',
  description: 'The pages of this site on social media. Fill in the address of a page or just its name; empty fields are left out. They show as icons in the footer and in the "Social media links" block, and search engines get them as the profiles of your organisation.',
  fields: () => [
    ...ORDER.map((k) => ({ name: k, type: 'text', label: NETWORKS[k].name, placeholder: NETWORKS[k].example })),
    { name: 'footer', type: 'checkbox', label: 'Show the icons in the footer of every page' },
    { name: 'share_image', type: 'image', label: 'Image when a page is shared', hint: 'Shown in WhatsApp, Facebook, LinkedIn, X and the like when someone shares a page without a photo of its own. Best 1200 × 630 pixels.' },
    { name: 'share', type: 'checks', label: 'Share buttons of the theme', columns: true, options: SHARE_IDS.map((k) => [k, k === 'native' ? 'More (the phone’s own share menu)' : SHARE[k].name]), hint: 'The buttons a theme shows to share a page (an article, a video). The Share buttons block has its own choice.' },
  ],
  get() {
    const s = settings();
    return { ...Object.fromEntries(ORDER.map((k) => [k, s.profiles[k] || ''])), footer: s.footer !== false, share_image: s.share_image || '', share: shareNetworks(s) };
  },
  save(v) {
    const cur = settings(), next = { ...cur, profiles: { ...cur.profiles } };
    for (const k of ORDER) if (v[k] !== undefined) { const u = profileUrl(k, v[k]); if (u) next.profiles[k] = u; else delete next.profiles[k]; }
    if (v.footer !== undefined) next.footer = v.footer === true || v.footer === 'true' || v.footer === 'on';
    if (v.share_image !== undefined) {
      const img = String(v.share_image || '').trim();
      if (img && !/^\/uploads\/[\w.\-]+$/.test(img) && !/^https:\/\/[^\s"'<>]+$/.test(img)) throw err(400, 'Choose the image from the media library');
      next.share_image = img;
    }
    if (Array.isArray(v.share)) next.share = v.share.filter((k) => SHARE[k]);
    db.setSetting('social', next);
    return panel.get();
  },
};

// ---------------------------------------------------------------- rendering
const T = (ctx) => ctx.t || ((x, ...a) => a.reduce((o, v) => o.replace('{}', v), x));
const pick = (v, list, dflt) => (list.includes(v) ? v : dflt);

// the row of profile icons (block and footer)
function linksHtml(list, { style = 'site', labels = 'icons', size = 'md', align = 'left', t = (x) => x, cls = '' } = {}) {
  if (!list.length) return '';
  const items = list.map((p) => {
    const label = t('{} (opens in a new window)', p.name);
    return `<li><a class="hw-soc hw-soc--${p.id}" href="${esc(p.url)}" target="_blank" rel="me noopener" aria-label="${esc(label)}" title="${esc(p.name)}">${icons.svg(p.id)}${labels === 'labels' ? `<span>${esc(p.name.replace(/ \(.*\)$/, ''))}</span>` : ''}</a></li>`;
  }).join('');
  return `<ul class="hw-socials hw-s-${pick(style, ['brand', 'site', 'outline'], 'site')} hw-s-${pick(size, ['sm', 'md', 'lg'], 'md')} hw-s-${pick(labels, ['icons', 'labels'], 'icons')} hw-s-${pick(align, ['left', 'center', 'right'], 'left')}${cls ? ' ' + cls : ''}">${items}</ul>`;
}
// for themes: the footer row, when the site has profiles and the footer should show them
function footerLinks(ctx) {
  const s = settings();
  if (s.footer === false) return '';
  return linksHtml(profiles(s), { style: 'site', size: 'sm', t: T(ctx), cls: 'hw-socials--foot' });
}

// where the site lives (for absolute addresses in share links and tags): the public address, the configured one,
// else the address of this request
function origin(ctx) {
  const o = String((ctx.site && ctx.site.public_url) || config.SITE_URL || '').replace(/\/+$/, '');
  if (o) return o;
  const req = ctx.req || {};
  const host = req.get ? req.get('host') : req.headers && req.headers.host;
  return host ? `${req.protocol || 'https'}://${host}` : '';
}
const abs = (ctx, u) => (!u ? '' : /^https?:\/\//i.test(u) ? u : origin(ctx) ? origin(ctx) + (u.startsWith('/') ? u : '/' + u) : '');

const SHARE = {
  whatsapp: { name: 'WhatsApp', href: (u, x) => `https://wa.me/?text=${encodeURIComponent(x ? `${x} ${u}` : u)}` },
  telegram: { name: 'Telegram', href: (u, x) => `https://t.me/share/url?url=${encodeURIComponent(u)}${x ? '&text=' + encodeURIComponent(x) : ''}` },
  email: { name: 'Email', href: (u, x, title) => `mailto:?subject=${encodeURIComponent(title || x || '')}&body=${encodeURIComponent(x ? `${x}\n\n${u}` : u)}` },
  sms: { name: 'Text message', href: (u, x) => `sms:?&body=${encodeURIComponent(x ? `${x} ${u}` : u)}` },
  facebook: { name: 'Facebook', href: (u) => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(u)}` },
  x: { name: 'X', href: (u, x) => `https://x.com/intent/tweet?url=${encodeURIComponent(u)}${x ? '&text=' + encodeURIComponent(x) : ''}` },
  linkedin: { name: 'LinkedIn', href: (u) => `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(u)}` },
  reddit: { name: 'Reddit', href: (u, x, title) => `https://www.reddit.com/submit?url=${encodeURIComponent(u)}${title || x ? '&title=' + encodeURIComponent(title || x) : ''}` },
  bluesky: { name: 'Bluesky', href: (u, x, title) => `https://bsky.app/intent/compose?text=${encodeURIComponent(`${x || title || ''} ${u}`.trim())}` },
  pinterest: { name: 'Pinterest', href: (u, x, title) => `https://www.pinterest.com/pin/create/button/?url=${encodeURIComponent(u)}${title || x ? '&description=' + encodeURIComponent(x || title) : ''}` },
  copy: { name: 'Copy link' },
  native: { name: 'More' },
};
const SHARE_IDS = Object.keys(SHARE);
const SHARE_DEFAULT = ['whatsapp', 'telegram', 'email', 'facebook', 'x', 'linkedin', 'copy', 'native'];
// the share buttons a theme shows (Settings → Social media), the default set until someone chooses
const shareNetworks = (s = settings()) => (Array.isArray(s.share) ? s.share.filter((k) => SHARE[k]) : SHARE_DEFAULT);

function shareHtml(d, ctx) {
  const t = T(ctx), h = ctx.h;
  const what = pick(d.what, ['page', 'home', 'custom'], 'page');
  const path = what === 'home' ? (ctx.homeHref || '/') : what === 'custom' ? '' : (ctx.path || '/');
  const url = what === 'custom' ? String(d.url || '') : abs(ctx, path);
  const text = String(d.text || '').trim();
  const title = what === 'page' ? String(ctx.title || '') : '';
  const chosen = (Array.isArray(d.networks) ? d.networks : SHARE_DEFAULT).filter((k) => SHARE[k]);
  const labels = pick(d.labels, ['icons', 'labels'], 'icons');
  const btn = (k) => {
    const name = t(SHARE[k].name);
    const aria = k === 'copy' ? t('Copy the link') : k === 'native' ? t('More ways to share') : k === 'email' ? t('Share by email') : k === 'sms' ? t('Share by text message') : t('Share on {}', name);
    const inner = `${icons.svg(k)}${k === 'copy' ? icons.svg('check', 'hw-done-i') : ''}${labels === 'labels' ? `<span>${esc(name)}</span>` : ''}`;
    if (k === 'copy') return `<li><button type="button" class="hw-soc hw-soc--copy" data-share-copy aria-label="${esc(aria)}" title="${esc(aria)}" data-done="${esc(t('Link copied'))}">${inner}</button></li>`;
    if (k === 'native') return `<li hidden data-share-native-li><button type="button" class="hw-soc hw-soc--native" data-share-native aria-label="${esc(aria)}" title="${esc(aria)}">${inner}</button></li>`;
    const href = url ? SHARE[k].href(url, text, title) : '#';
    const external = k !== 'email' && k !== 'sms';
    return `<li><a class="hw-soc hw-soc--${k}" href="${esc(href)}" data-share="${k}"${external ? ' target="_blank" rel="noopener noreferrer nofollow"' : ''} aria-label="${esc(aria)}" title="${esc(aria)}">${inner}</a></li>`;
  };
  const heading = String(d.title || '').trim();
  const list = `<ul class="hw-socials hw-share hw-s-${pick(d.style, ['brand', 'site', 'outline'], 'brand')} hw-s-${pick(d.size, ['sm', 'md', 'lg'], 'md')} hw-s-${labels} hw-s-${pick(d.align, ['left', 'center', 'right'], 'left')}">${chosen.map(btn).join('')}</ul>`;
  const data = `data-share-box data-share-what="${what}"${url ? ` data-share-url="${esc(url)}"` : ''}${text ? ` data-share-text="${esc(text)}"` : ''}${title ? ` data-share-title="${esc(title)}"` : ''}`;
  const script = `<script src="${esc(require('../../core/assets').siteAsset('share.js'))}" defer></script>`;
  return `<div class="hw-share-box hw-s-${pick(d.align, ['left', 'center', 'right'], 'left')}" ${data}>` +
    (heading || ctx.f('title') ? `<p class="hw-share-title"${ctx.f('title')}>${h.esc(heading)}</p>` : `<p class="hw-sr">${esc(t('Share this page'))}</p>`) +
    `${list}<p class="hw-share-note" role="status" aria-live="polite"></p></div>${ctx.edit ? '' : script}`;
}

const WIDTHS = { narrow: 'wrap wrap-narrow', normal: 'wrap', wide: 'wrap wrap-wide' };
const LOOK = [
  { name: 'style', type: 'select', label: 'Colours', options: [['brand', 'The colours of each service'], ['site', 'The colours of the site'], ['outline', 'Outlined']], default: 'brand' },
  { name: 'labels', type: 'select', label: 'Buttons', options: [['icons', 'Icons only'], ['labels', 'Icons with names']], default: 'icons' },
  { name: 'size', type: 'select', label: 'Size', options: [['sm', 'Small'], ['md', 'Normal'], ['lg', 'Large']], default: 'md' },
  { name: 'align', type: 'select', label: 'Place', options: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], default: 'left' },
  { name: 'width', type: 'select', label: 'Width', options: [['narrow', 'As wide as the text'], ['normal', 'Normal'], ['wide', 'Wide']], default: 'narrow' },
];

const blocks = {
  share: {
    label: 'Share buttons', icon: 'send', group: 'Content', description: 'Buttons to share the page on WhatsApp, Telegram, by email and on social media',
    fields: [
      { name: 'title', type: 'text', label: 'Heading', hint: 'For example “Share this page”. Empty: no heading.', max: 120 },
      { name: 'networks', type: 'checks', label: 'Buttons', columns: true, options: SHARE_IDS.map((k) => [k, k === 'native' ? 'More (the phone’s own share menu)' : SHARE[k].name]), default: SHARE_DEFAULT },
      { name: 'what', type: 'select', label: 'What is shared', options: [['page', 'The page the block is on'], ['home', 'The home page of the site'], ['custom', 'Another address']], default: 'page' },
      { name: 'url', type: 'url', label: 'Address to share', when: { field: 'what', is: ['custom'] } },
      { name: 'text', type: 'text', label: 'Message with the link', hint: 'Sent along on WhatsApp, Telegram, X and by email. Empty: only the link.', max: 280 },
      ...LOOK,
    ],
    defaults: { title: '', networks: SHARE_DEFAULT, what: 'page', url: '', text: '', style: 'brand', labels: 'icons', size: 'md', align: 'left', width: 'narrow' },
    render(d, ctx) {
      return `<section class="sec b-share"><div class="${WIDTHS[d.width] || WIDTHS.narrow}">${shareHtml(d, ctx)}</div></section>`;
    },
  },
  'social-links': {
    label: 'Social media links', icon: 'megaphone', group: 'Content', description: 'Icons that link to the site’s pages on Facebook, Instagram, LinkedIn, TikTok and more',
    fields: [
      { name: '_note', type: 'html', html: '<p class="small muted" style="margin:0">The pages come from <a href="#/settings">Settings → Social media</a>, so they are the same everywhere and change in one place.</p>' },
      { name: 'title', type: 'text', label: 'Heading', hint: 'For example “Follow us”. Empty: no heading.', max: 120 },
      ...LOOK.map((f) => (f.name === 'style' ? { ...f, default: 'site' } : f)),
    ],
    defaults: { title: '', style: 'site', labels: 'icons', size: 'md', align: 'left', width: 'narrow' },
    render(d, ctx) {
      const t = T(ctx), list = profiles();
      const heading = String(d.title || '').trim();
      const body = list.length ? linksHtml(list, { style: d.style || 'site', labels: d.labels, size: d.size, align: d.align, t })
        : ctx.edit ? `<p class="cms-ph">${esc(t('No social media yet. Fill them in under Settings → Social media.'))}</p>` : '';
      if (!body) return '';
      return `<section class="sec b-social"><div class="${WIDTHS[d.width] || WIDTHS.narrow}"><div class="hw-share-box hw-s-${pick(d.align, ['left', 'center', 'right'], 'left')}">` +
        (heading || ctx.f('title') ? `<p class="hw-share-title"${ctx.f('title')}>${ctx.h.esc(heading)}</p>` : '') + `${body}</div></div></section>`;
    },
  },
};

// ---------------------------------------------------------------- for themes and site modules
// c.socialProfiles: the profiles with their mark, for a theme that draws them in its own markup
const profilesWithIcons = () => profiles().map((p) => ({ ...p, short: p.name.replace(/ \(.*\)$/, ''), svg: icons.svg(p.id), color: (icons.BRANDS[p.id] || {}).hex || '' }));
// c.shareButtons({ networks, style, labels, size, align, title, text, what, url }): the share buttons in the
// theme's page, with the networks chosen under Settings → Social media unless the theme passes its own
function shareButtons(ctx, opts = {}) {
  const d = { title: '', what: 'page', url: '', text: '', style: 'brand', labels: 'icons', size: 'md', align: 'left', ...opts, networks: Array.isArray(opts.networks) ? opts.networks : shareNetworks() };
  if (opts.url) d.what = 'custom';
  return shareHtml(d, { ...ctx, f: () => '', h: ctx.h || { esc }, t: T(ctx) });
}
// a site module moving its own links into the settings: fills the profiles that are still empty (never overwrites
// what someone set), returns the ones it set; an address of the wrong site is skipped
function seedProfiles(values = {}) {
  const s = settings(), set = {};
  for (const [k, v] of Object.entries(values || {})) {
    if (!NETWORKS[k] || s.profiles[k] || !v) continue;
    try { const u = profileUrl(k, v); if (u) set[k] = u; } catch { /* not an address of that network */ }
  }
  if (Object.keys(set).length) db.setSetting('social', { ...(db.getSetting('social', {}) || {}), profiles: { ...s.profiles, ...set } });
  return set;
}

// ---------------------------------------------------------------- tags for shared links (Open Graph, X cards)
const IMG = /\/uploads\/[\w.\-]+\.(?:jpe?g|png|webp|gif)\b/i;
function pageImage(ctx, s) {
  if (ctx.extra && ctx.extra.image) return String(ctx.extra.image);
  const p = ctx.page;
  if (p && p.published) { const m = IMG.exec(typeof p.published === 'string' ? p.published : JSON.stringify(p.published)); if (m) return m[0]; }
  if (s.share_image) return s.share_image;
  if (ctx.site && ctx.site.logo && IMG.test(ctx.site.logo)) return ctx.site.logo;
  return '';
}
// og:locale wants language_TERRITORY
const LOCALES = { en: 'en_US', nl: 'nl_NL', de: 'de_DE', fr: 'fr_FR', es: 'es_ES', pt: 'pt_PT', it: 'it_IT', pl: 'pl_PL', tr: 'tr_TR', ru: 'ru_RU', uk: 'uk_UA', ar: 'ar_AR',
  hi: 'hi_IN', id: 'id_ID', vi: 'vi_VN', th: 'th_TH', ja: 'ja_JP', ko: 'ko_KR', zh: 'zh_CN' };
const attr = (v) => esc(String(v || '').replace(/\s+/g, ' ').trim());

// html: a whole page from a theme → the same page with the tags it misses, just before </head>
function addMeta(html, ctx, s) {
  if (!html || ctx.draft || ctx.edit) return html;
  const end = html.search(/<\/head>/i);
  if (end < 0) return html;
  const head = html.slice(0, end);
  const has = (key) => new RegExp(`<meta[^>]+(?:property|name)\\s*=\\s*["']${key.replace(/[.:]/g, '\\$&')}["']`, 'i').test(head);
  const site = ctx.site || {};
  const canon = /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i.exec(head) || /<link[^>]+href=["']([^"']+)["'][^>]*rel=["']canonical["']/i.exec(head);
  const url = canon ? canon[1] : abs(ctx, ctx.path || '/');
  s = s || settings();
  const image = abs(ctx, pageImage(ctx, s));
  const title = String(ctx.title || site.name || '');
  const tags = [];
  const add = (kind, key, value) => { if (value && !has(key)) tags.push(`<meta ${kind}="${key}" content="${attr(value)}">`); };
  add('property', 'og:type', (ctx.extra && ctx.extra.ogType) || 'website');
  add('property', 'og:site_name', site.name);
  add('property', 'og:title', title);
  add('property', 'og:description', ctx.description);
  add('property', 'og:url', url);
  add('property', 'og:image', image);
  add('property', 'og:locale', LOCALES[String(ctx.lang || site.language || '').slice(0, 2)] || '');
  add('name', 'twitter:card', image ? 'summary_large_image' : 'summary');
  add('name', 'twitter:site', xHandle(s));
  // the organisation and its profiles, on the home page
  const list = profiles(s);
  const home = ctx.page && site.home_page_id && +ctx.page.id === +site.home_page_id;
  if (home && list.length && !/"sameAs"/.test(head)) {
    const org = { '@context': 'https://schema.org', '@type': 'Organization', name: site.name || undefined, url: origin(ctx) || undefined, sameAs: list.map((p) => p.url) };
    if (site.logo) org.logo = abs(ctx, site.logo) || undefined;
    tags.push(`<script type="application/ld+json">${JSON.stringify(org).replace(/</g, '\\u003c')}</script>`);
  }
  return tags.length ? html.slice(0, end) + tags.join('\n') + '\n' + html.slice(end) : html;
}

// ---------------------------------------------------------------- connections and parts (videos, reviews, posts, feeds)
// connectors/<platform>.js: a platform (connect.js says what one exports); features/<part>.js: a part of Admin →
// Social media with its blocks, tables, screens and background work:
//   { id, label, order, summary, blocks: {}, migrations: [], screens(router, ui), setup(ctx, { connect, admin }), pageHead(ctx) }
const connect = require('./connect');
const admin = require('./admin');
connect.load();
connect.loadTestConnectors();
const FEATURES = (() => {
  const dir = require('path').join(__dirname, 'features');
  let files = [];
  try { files = require('fs').readdirSync(dir).filter((f) => f.endsWith('.js')).sort(); } catch { return []; }
  const out = [];
  for (const f of files) { try { out.push(require(require('path').join(dir, f))); } catch (e) { console.error(`[social] feature ${f}: ${e.message}`); } }
  return out;
})();
for (const f of FEATURES) Object.assign(blocks, f.blocks || {});

// ---------------------------------------------------------------- for site modules (SOURCES.md)
// ctx.modules.list().find((m) => m.id === 'social').api
const feature = (id) => FEATURES.find((f) => f.id === id);
const api = {
  connections: {
    // a platform's keys, sign-in and page from a module's older setup; only when that platform has nothing yet (never
    // overwrites what was set up here). Stored the same way as the Connections screens do (encrypted). → true when imported
    import(platform, { creds = {}, tokens = null, account = null } = {}) {
      const def = connect.get(String(platform || ''));
      if (!def) return false;
      const st = connect.status(def.id);
      if (st.signedIn && def.oauth) return false;
      if (Object.values(st.stored).some(Boolean) || connect.tokens(def.id)) return false;
      const values = {};
      for (const f of def.fields) if (creds && creds[f.name] !== undefined && creds[f.name] !== null) values[f.name] = String(creds[f.name]);
      if (!Object.keys(values).length && !tokens) return false;
      connect.setCreds(def.id, values);
      if (tokens && typeof tokens === 'object') connect.setTokens(def.id, tokens);
      if (account && account.id) connect.setAccount(def.id, account);
      return true;
    },
  },
  schedules: {
    // { name, active, platforms, every, interval, at_time, weekday, monthday, source, filters, caption, next_run_at } → id
    create: (values) => feature('automatic').createSchedule(values || {}),
  },
  history: {
    // { source, item, platform, url, externalId, at, text } → the post's id
    record: (values) => feature('posts').recordHistory(values || {}),
  },
  // the admin address of the composer with this item chosen
  composeUrl({ source, item, filters } = {}) {
    const src = require('./sources').get(source);
    const q = [['from', String(source || '')]];
    if (item !== undefined && item !== null && item !== '') q.push(['item', String(item)]);
    if (filters && typeof filters === 'object') q.push(...(src ? require('./sources').filterParams(src, { ...require('./sources').defaults(src), ...filters }) : Object.entries(filters).map(([k, v]) => ['f_' + k, String(v)])));
    return `/admin#/s/social/posts/new?${q.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`;
  },
};

module.exports = {
  id: 'social', name: 'Social media',
  description: 'The site’s social media pages (Settings → Social media), share buttons and social media links as blocks, the tags that give shared links a preview, and the connections with the platforms: videos, reviews, posts and feeds (Admin → Social media).',
  permissions: { [admin.PERM]: 'Manage social media: connections, videos, reviews and posts' },
  admin: [{ id: 'social', label: 'Social media', icon: 'megaphone', perm: admin.PERM, order: 16, group: 'Content', screen: '/' }],
  migrations: FEATURES.flatMap((f) => f.migrations || []),
  assetsDir: require('path').join(__dirname, 'assets'),
  adminAssets: { styles: ['social-admin.css'], scripts: ['social-admin.js'] },
  settingsPanels: [panel],
  blocks,
  setup(ctx) {
    if (ctx.app) require('./media-cache').route(ctx.app);
    admin.setup(ctx.screens, { features: FEATURES });
    for (const f of FEATURES) if (typeof f.setup === 'function') { try { f.setup(ctx, { connect, admin }); } catch (e) { console.error(`[social] ${f.id}: ${e.message}`); } }
    connect.startJobs();
  },
  // the styles of the buttons on every page (small, cached for a year); share.js comes with a share block
  pageHead(ctx) {
    let extra = '';
    for (const f of FEATURES) if (typeof f.pageHead === 'function') { try { extra += f.pageHead(ctx) || ''; } catch (e) { console.error(`[social] ${f.id} pageHead: ${e.message}`); } }
    return `<link rel="stylesheet" href="${esc(require('../../core/assets').siteAsset('social.css'))}">` + extra;
  },
  connect, adminUi: admin.ui, FEATURES, api, sources: require('./sources'),
  NETWORKS, SHARE, SHARE_DEFAULT, shareNetworks, profilesWithIcons, shareButtons, seedProfiles, settings, profiles, profileUrl, xHandle, linksHtml, footerLinks, shareHtml, addMeta, panel,
};
