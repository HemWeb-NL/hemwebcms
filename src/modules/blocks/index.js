'use strict';
// Content block types + fixed blocks (shared blocks used in theme regions and on pages).
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const blocks = require('../../core/blocks');
const pages = require('../pages');

const err = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const link = (l, cls, f, path) => l && l.url ? `<a class="${cls}" href="${blocks.helpers.esc(l.url)}"${f ? f(path, 'link') : ''}>${blocks.helpers.esc(l.label || 'Read more')}</a>` : (f && f('x') ? `<a class="${cls} cms-empty" href="#"${f(path, 'link')}>+ Button</a>` : '');

// The site's contact details (Settings → Contact details), shared by the contact, map and form blocks
const ICON = {
  email: '<path d="M4 6h16v12H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M4 7l8 6 8-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  phone: '<path d="M6.6 3.5h3l1.5 4-2 1.3a11 11 0 0 0 6.1 6.1l1.3-2 4 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  address: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="9.5" r="2.5" fill="currentColor"/>',
  hours: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  company: '<path d="M4 20V6l8-3 8 3v14M9 20v-5h6v5M8 9h1M11.5 9h1M15 9h1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
};
const lines = (v) => { const s = String(v || '').trim(); return (s.includes('\n') ? s.split(/\r?\n/) : s.split(/,\s*/)).map(x => x.trim()).filter(Boolean); };
const telHref = (p) => 'tel:' + String(p).replace(/[^\d+]/g, '');
function contactDetails(site, d, h, edit, t = (x, ...a) => a.reduce((o, v) => o.replace('{}', v), x)) {
  const show = Array.isArray(d.show) ? d.show : ['email', 'phone', 'address', 'hours'];
  const row = (k, label, html) => `<li class="b-contact__${k}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg><div><span class="b-contact__label">${label}</span>${html}</div></li>`;
  const out = [];
  if (show.includes('email') && site.email) out.push(row('email', t('Email'), `<a href="mailto:${h.esc(site.email)}">${h.esc(site.email)}</a>`));
  if (show.includes('phone') && site.phone) out.push(row('phone', t('Phone'), `<a href="${h.esc(telHref(site.phone))}">${h.esc(site.phone)}</a>`));
  if (show.includes('address') && site.address) out.push(row('address', t('Address'), `<address>${lines(site.address).map(h.esc).join('<br>')}</address>`));
  const local = (() => { try { return require('../shop/local'); } catch { return null; } })();
  const opening = site.opening && local && (local.hasHours(site.opening) || (site.opening.exceptions || []).length) ? site.opening : null;
  if (show.includes('hours') && opening) {
    // the week (Settings → Opening hours), and the different days of the coming three weeks from its agenda
    const week = local.weekLines(opening, site.language);
    const today = new Date().toISOString().slice(0, 10), until = new Date(Date.now() + 21 * 864e5).toISOString().slice(0, 10);
    const soon = (opening.exceptions || []).filter((x) => x.date >= today && x.date <= until).slice(0, 6);
    const day = (iso) => { const [y, m, dd] = iso.split('-'); return String(site.language).startsWith('nl') ? `${+dd}-${+m}` : `${y}-${m}-${dd}`; };
    out.push(row('hours', t('Opening hours'), `<p>${week.map((l) => `${h.esc(l.days)}: ${h.esc(l.hours)}`).join('<br>')}</p>` +
      (soon.length ? `<p class="b-contact__special">${soon.map((x) => `${h.esc(day(x.date))}${x.note ? ' (' + h.esc(x.note) + ')' : ''}: ${x.ranges.length ? h.esc(x.ranges.map(([a1, b1]) => `${a1}–${b1}`).join(', ')) : t('closed')}`).join('<br>')}</p>` : '')));
  } else if (show.includes('hours') && site.hours) out.push(row('hours', t('Opening hours'), `<p>${String(site.hours).trim().split(/\r?\n/).map(h.esc).join('<br>')}</p>`));
  else if (show.includes('hours')) {
    // no text under Settings: the shop's opening hours (Shop → Delivery & opening hours), when it has them
    let week = [];
    try { const shop = require('../shop'); week = shop.local.weekLines(shop.settings().hours, site.language); } catch { /* no shop */ }
    if (week.length) out.push(row('hours', t('Opening hours'), `<p>${week.map((l) => `${h.esc(l.days)}: ${h.esc(l.hours)}`).join('<br>')}</p>`));
  }
  if (show.includes('company') && (site.company_id || site.vat_id)) out.push(row('company', t('Company details'), `<p>${[site.company_id && t('CoC') + ' ' + h.esc(site.company_id), site.vat_id && t('VAT') + ' ' + h.esc(site.vat_id)].filter(Boolean).join('<br>')}</p>`));
  const name = show.includes('name') && site.name ? `<p class="b-contact__company">${h.esc(site.name)}</p>` : '';
  const btns = d.buttons && (site.email || site.phone) ? `<div class="actions">${site.email ? `<a class="btn btn-red" href="mailto:${h.esc(site.email)}">${t('Send an email')}</a>` : ''}${site.phone ? `<a class="btn btn-ghost-dark" href="${h.esc(telHref(site.phone))}">${t('Call {}', h.esc(site.phone))}</a>` : ''}</div>` : '';
  if (!out.length && !name) return edit ? `<p class="cms-ph">${t('No contact details yet. Fill them in under Settings → Contact details.')}</p>` : '';
  return `${name}<ul class="b-contact__list">${out.join('')}</ul>${btns}`;
}

const BLOCKS = {
  hero: {
    label: 'Hero', icon: 'star', group: 'Layout', description: 'Large heading with intro and button',
    fields: [
      { name: 'eyebrow', type: 'text', label: 'Small heading above', max: 80 },
      { name: 'title', type: 'text', label: 'Heading', max: 200 },
      { name: 'lead', type: 'textarea', label: 'Intro', max: 600 },
      { name: 'button', type: 'link', label: 'Button' },
      { name: 'secondary', type: 'link', label: 'Second button' },
      { name: 'image', type: 'image', label: 'Image (optional)' },
      { name: 'style', type: 'select', label: 'Style', options: [['dark', 'Dark with network'], ['light', 'Light']], default: 'dark' },
    ],
    defaults: { title: 'A strong heading', lead: 'One or two sentences that explain what this page is about.', style: 'dark' },
    render(d, { f, h }) {
      return `<section class="b-hero b-hero--${h.esc(d.style || 'dark')}">
  ${d.style !== 'light' ? '<canvas class="net" aria-hidden="true"></canvas>' : ''}
  <div class="wrap b-hero__inner">
    <div class="b-hero__text">
      ${d.eyebrow || f('eyebrow') ? `<p class="eyebrow"${f('eyebrow')}>${h.esc(d.eyebrow)}</p>` : ''}
      <h1${f('title')}>${h.esc(d.title)}</h1>
      ${d.lead || f('lead') ? `<p class="lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
      <div class="actions">${link(d.button, 'btn btn-red', f, 'button')}${link(d.secondary, 'btn btn-ghost', f, 'secondary')}</div>
    </div>
    ${d.image ? `<figure class="b-hero__media"${f('image', 'image')}>${h.img(d.image, '')}</figure>` : ''}
  </div>
</section>`;
    },
  },

  richtext: {
    label: 'Text', icon: 'text', group: 'Content', description: 'Formatted text with headings, lists and links',
    fields: [
      { name: 'html', type: 'richtext', label: 'Text' },
      { name: 'width', type: 'select', label: 'Width', options: [['narrow', 'Narrow'], ['wide', 'Wide']], default: 'narrow' },
    ],
    defaults: { html: '<h2>A heading</h2><p>Some text.</p>', width: 'narrow' },
    render(d, { f, h }) {
      return `<section class="sec b-text"><div class="wrap ${d.width === 'wide' ? '' : 'wrap-narrow'} prose"${f('html', 'richtext')}>${h.sanitizeHtml(d.html)}</div></section>`;
    },
  },

  image: {
    label: 'Image', icon: 'image', group: 'Content', description: 'A single image with caption',
    fields: [
      { name: 'src', type: 'image', label: 'Image' },
      { name: 'alt', type: 'text', label: 'Alternative text (for screen readers)' },
      { name: 'caption', type: 'text', label: 'Caption' },
      { name: 'wide', type: 'checkbox', label: 'Full width' },
    ],
    defaults: { src: '', alt: '', caption: '' },
    render(d, { f, h }) {
      return `<section class="sec b-image"><figure class="wrap ${d.wide ? '' : 'wrap-narrow'}">
  <div class="b-image__frame"${f('src', 'image')}>${d.src ? h.img(d.src, d.alt) : '<span class="cms-ph">Click to choose an image, or drop one here</span>'}</div>
  ${d.caption || f('caption') ? `<figcaption${f('caption')}>${h.esc(d.caption)}</figcaption>` : ''}
</figure></section>`;
    },
  },

  cards: {
    label: 'Cards', icon: 'grid', group: 'Content', description: 'Grid of cards, e.g. services or features',
    fields: [
      { name: 'title', type: 'text', label: 'Heading' },
      { name: 'lead', type: 'textarea', label: 'Intro' },
      { name: 'items', type: 'list', label: 'Cards', max: 12, fields: [
        { name: 'image', type: 'image', label: 'Image (optional)' },
        { name: 'title', type: 'text', label: 'Title' },
        { name: 'text', type: 'textarea', label: 'Text' },
        { name: 'link', type: 'link', label: 'Link' },
      ] },
      { name: 'tone', type: 'select', label: 'Background', options: [['light', 'Light'], ['slab', 'Grey slab (diagonal)']], default: 'light' },
      ...blocks.COLLECTION_FIELDS(),
    ],
    defaults: { title: 'What we do', items: [{ title: 'First', text: 'Short description.' }, { title: 'Second', text: 'Short description.' }, { title: 'Third', text: 'Short description.' }] },
    render(d, { f, h, t }) {
      const items = (d.items || []).map((it, i) => `<article class="card${it.image ? ' card--media' : ''}">
      ${it.image ? `<figure class="card-media"${f(`items.${i}.image`, 'image')}>${h.img(it.image, '')}</figure>` : ''}
      <h3${f(`items.${i}.title`)}>${h.esc(it.title)}</h3>
      <p${f(`items.${i}.text`, 'textarea')}>${h.esc(it.text)}</p>
      ${link(it.link, 'card-link', f, `items.${i}.link`)}
    </article>`);
      return `<section class="sec b-cards${d.tone === 'slab' ? ' sec-slab' : ''}"><div class="wrap">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  ${d.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
  ${h.collection(items, { cols: d.cols, layout: d.layout, mobile: d.mobile, autoplay: d.autoplay, label: d.title || t('Cards'), t })}
</div></section>`;
    },
  },

  contact: {
    label: 'Contact details', icon: 'mail', group: 'Content', description: 'Email, phone, address and opening hours from the site settings',
    fields: [
      { name: '_note', type: 'html', html: '<p class="small muted" style="margin:0">The details come from <a href="#/settings">Settings → Contact details</a>, so they are the same everywhere and change in one place.</p>' },
      { name: 'title', type: 'text', label: 'Heading' },
      { name: 'text', type: 'textarea', label: 'Text above the details' },
      { name: 'show', type: 'checks', label: 'Show', options: [['name', 'Company name'], ['email', 'Email'], ['phone', 'Phone'], ['address', 'Address'], ['hours', 'Opening hours'], ['company', 'Chamber of Commerce and VAT number']], default: ['email', 'phone', 'address', 'hours'] },
      { name: 'layout', type: 'select', label: 'Layout', options: [['list', 'List with icons'], ['cards', 'Cards next to each other'], ['compact', 'Compact (for the footer)']], default: 'list' },
      { name: 'buttons', type: 'checkbox', label: 'Buttons to email and call', default: false },
    ],
    defaults: { title: 'Contact details', show: ['email', 'phone', 'address', 'hours'], layout: 'list' },
    render(d, ctx) {
      const { f, h, site } = ctx;
      return `<section class="sec b-contact b-contact--${h.esc(d.layout || 'list')}"><div class="wrap${d.layout === 'compact' ? '' : ' wrap-narrow'}">
  ${d.title || f('title') ? `<h2 class="${d.layout === 'compact' ? 'b-contact__name' : 'sec-title'}"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  ${d.text || f('text') ? `<p class="sec-lead"${f('text', 'textarea')}>${h.esc(d.text)}</p>` : ''}
  ${contactDetails(site || {}, d, h, ctx.edit, ctx.t)}
</div></section>`;
    },
  },

  map: {
    label: 'Map', icon: 'map', group: 'Content', description: 'A map with your address, loaded only after a click (privacy friendly)',
    fields: [
      { name: 'title', type: 'text', label: 'Heading' },
      { name: 'query', type: 'text', label: 'Address or place', hint: 'Leave empty to use the address from the site settings.' },
      { name: 'provider', type: 'select', label: 'Map', options: [['google', 'Google Maps (by address)'], ['osm', 'OpenStreetMap (by coordinates)']], default: 'google' },
      { name: 'lat', type: 'text', label: 'OpenStreetMap: latitude', placeholder: '52.0116', max: 20 },
      { name: 'lng', type: 'text', label: 'OpenStreetMap: longitude', placeholder: '4.3571', max: 20 },
      { name: 'zoom', type: 'select', label: 'Zoom', options: [['12', 'City'], ['14', 'Neighbourhood'], ['16', 'Street'], ['18', 'Building']], default: '16' },
      { name: 'height', type: 'select', label: 'Height', options: [['sm', 'Low'], ['md', 'Medium'], ['lg', 'High']], default: 'md' },
      { name: 'consent', type: 'select', label: 'Loading', options: [['click', 'After a click (no data to the map service before that)'], ['auto', 'Straight away']], default: 'click' },
      { name: 'details', type: 'checkbox', label: 'Show the contact details on the map', default: true },
      { name: 'wide', type: 'checkbox', label: 'Full width' },
    ],
    defaults: { title: '', provider: 'google', zoom: '16', height: 'md', consent: 'click', details: true },
    render(d, ctx) {
      const { f, h, site = {}, t } = ctx;
      const q = String(d.query || site.address || '').trim();
      const lat = parseFloat(d.lat), lng = parseFloat(d.lng), z = Math.max(3, Math.min(19, +d.zoom || 16));
      const osm = d.provider === 'osm' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
      let src = '', route = '';
      if (osm) {
        const span = 360 / Math.pow(2, z) * 1.6;
        const bbox = [lng - span, lat - span / 2, lng + span, lat + span / 2].map(x => x.toFixed(5)).join(',');
        src = `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat.toFixed(6)},${lng.toFixed(6)}`;
        route = `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lng.toFixed(6)}#map=${z}/${lat.toFixed(5)}/${lng.toFixed(5)}`;
      } else if (q) {
        src = `https://maps.google.com/maps?q=${encodeURIComponent(q)}&z=${z}&output=embed`;
        route = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q)}`;
      }
      const service = osm ? 'OpenStreetMap' : 'Google Maps';
      const frame = src ? (d.consent === 'auto' && !ctx.edit
        ? `<iframe src="${h.esc(src)}" title="${h.esc(t('Map: {}', q || service))}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>`
        : `<div class="b-map__gate" data-map-src="${h.esc(src)}" data-map-title="${h.esc(t('Map: {}', q || service))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="9.5" r="2.6" fill="currentColor"/></svg><p>${h.esc(q)}</p><button type="button" class="btn btn-red btn-sm" data-map-load>${t('Show the map')}</button><small>${t('The map is loaded from {}, which can place cookies.', service)}</small></div>`)
        : `<div class="b-map__gate"><p>${ctx.edit ? t('Enter an address in the panel, or fill in the address under Settings.') : ''}</p></div>`;
      return `<section class="sec b-map b-map--${h.esc(d.height || 'md')}"><div class="wrap${d.wide ? ' wrap-wide' : ''}">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  <div class="b-map__box">${frame}
    ${d.details ? `<aside class="b-map__card card">${contactDetails(site, { show: ['name', 'address', 'phone', 'email'] }, h, false, t)}${route ? `<a class="btn btn-ghost-dark btn-sm" href="${h.esc(route)}" target="_blank" rel="noopener">${t('Plan a route')}</a>` : ''}</aside>` : ''}
  </div>
</div></section>`;
    },
  },

  packages: {
    label: 'Packages', icon: 'tag', group: 'Content', description: 'Price packages next to each other, one highlighted',
    fields: [
      { name: 'title', type: 'text', label: 'Heading' },
      { name: 'lead', type: 'textarea', label: 'Intro' },
      { name: 'items', type: 'list', label: 'Packages', max: 8, fields: [
        { name: 'name', type: 'text', label: 'Name' },
        { name: 'badge', type: 'text', label: 'Label, e.g. “Most chosen”' },
        { name: 'price', type: 'text', label: 'Price, e.g. € 49' },
        { name: 'period', type: 'text', label: 'Per, e.g. / month' },
        { name: 'text', type: 'textarea', label: 'Short description' },
        { name: 'features', type: 'textarea', label: 'What is included (one per line, start with - for “not included”)' },
        { name: 'button', type: 'link', label: 'Button' },
        { name: 'highlight', type: 'checkbox', label: 'Highlight this package' },
      ] },
      { name: 'note', type: 'text', label: 'Small print below the packages' },
      { name: 'tone', type: 'select', label: 'Background', options: [['light', 'Light'], ['slab', 'Grey slab (diagonal)']], default: 'light' },
      ...blocks.COLLECTION_FIELDS({ mobile: 'carousel' }),
    ],
    defaults: { title: 'Packages', lead: 'Pick what suits you. You can switch at any time.', mobile: 'carousel', items: [
      { name: 'Start', price: '€ 29', period: '/ month', text: 'For a simple website.', features: 'Hosting and SSL\nWeekly backups\n- Webshop', button: { label: 'Choose Start', url: '/contact' } },
      { name: 'Business', badge: 'Most chosen', price: '€ 59', period: '/ month', text: 'For growing companies.', features: 'Hosting and SSL\nDaily backups\nWebshop', button: { label: 'Choose Business', url: '/contact' }, highlight: true },
      { name: 'Pro', price: '€ 119', period: '/ month', text: 'For web applications.', features: 'Own server\nDaily backups\nWebshop\nPriority support', button: { label: 'Choose Pro', url: '/contact' } },
    ] },
    render(d, { f, h, t }) {
      const items = (d.items || []).map((it, i) => {
        const feats = String(it.features || '').split('\n').map(x => x.trim()).filter(Boolean).map(x => {
          const no = /^[-–]/.test(x);
          return `<li class="${no ? 'is-no' : 'is-yes'}"><svg viewBox="0 0 24 24" aria-hidden="true">${no ? '<path d="M7 7l10 10M17 7L7 17" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' : '<path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'}</svg><span>${no ? `<span class="sr">${t('Not included:')} </span>` : ''}${h.esc(x.replace(/^[-–]\s*/, ''))}</span></li>`;
        }).join('');
        return `<article class="card package${it.highlight ? ' is-featured' : ''}">
      ${it.badge || f(`items.${i}.badge`) ? `<span class="package__badge"${f(`items.${i}.badge`)}>${h.esc(it.badge)}</span>` : ''}
      <h3${f(`items.${i}.name`)}>${h.esc(it.name)}</h3>
      <p class="package__price"><strong${f(`items.${i}.price`)}>${h.esc(it.price)}</strong> <span${f(`items.${i}.period`)}>${h.esc(it.period)}</span></p>
      ${it.text || f(`items.${i}.text`) ? `<p class="package__text"${f(`items.${i}.text`, 'textarea')}>${h.esc(it.text)}</p>` : ''}
      <ul class="package__list"${f(`items.${i}.features`, 'textarea')}>${feats}</ul>
      <div class="package__foot">${link(it.button, it.highlight ? 'btn btn-red' : 'btn btn-ghost-dark', f, `items.${i}.button`)}</div>
    </article>`;
      });
      return `<section class="sec b-packages${d.tone === 'slab' ? ' sec-slab' : ''}"><div class="wrap">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  ${d.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
  ${h.collection(items, { cols: d.cols, layout: d.layout, mobile: d.mobile, autoplay: d.autoplay, cls: 'cards packages', label: d.title || t('Packages'), t })}
  ${d.note || f('note') ? `<p class="package__note"${f('note')}>${h.esc(d.note)}</p>` : ''}
</div></section>`;
    },
  },

  cta: {
    label: 'Call to action', icon: 'megaphone', group: 'Layout', description: 'Dark closing band with a button',
    fields: [
      { name: 'title', type: 'text', label: 'Heading' },
      { name: 'text', type: 'textarea', label: 'Text' },
      { name: 'button', type: 'link', label: 'Button' },
    ],
    defaults: { title: 'Ready to start?', text: 'Tell us what you need and get a quote within two working days.', button: { label: 'Get in touch', url: '/contact' } },
    render(d, { f, h }) {
      return `<section class="closing"><div class="wrap closing__inner">
  <h2${f('title')}>${h.esc(d.title)}</h2>
  ${d.text || f('text') ? `<p${f('text', 'textarea')}>${h.esc(d.text)}</p>` : ''}
  <div class="actions">${link(d.button, 'btn btn-red', f, 'button')}</div>
</div></section>`;
    },
  },

  faq: {
    label: 'FAQ', icon: 'help', group: 'Content', description: 'Questions that open on click',
    fields: [
      { name: 'title', type: 'text', label: 'Heading' },
      { name: 'items', type: 'list', label: 'Questions', max: 30, fields: [
        { name: 'q', type: 'text', label: 'Question' },
        { name: 'a', type: 'textarea', label: 'Answer' },
      ] },
    ],
    defaults: { title: 'Frequently asked questions', items: [{ q: 'A question?', a: 'The answer.' }] },
    render(d, { f, h, edit }) {
      return `<section class="sec b-faq"><div class="wrap wrap-narrow">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  ${(d.items || []).map((it, i) => `<details class="faq"${edit ? ' open' : ''}><summary${f(`items.${i}.q`)}>${h.esc(it.q)}</summary><p${f(`items.${i}.a`, 'textarea')}>${h.esc(it.a)}</p></details>`).join('')}
</div></section>`;
    },
  },

  fixed: {
    label: 'Fixed block', icon: 'pin', group: 'Shared', description: 'Places a shared fixed block (edit once, shown everywhere)',
    fields: [{ name: 'key', type: 'fixed', label: 'Fixed block' }],
    defaults: { key: '' },
    render(d, ctx) {
      if (!d.key) return ctx.edit ? '<div class="cms-ph wrap">Choose a fixed block in the panel</div>' : '';
      return ctx.fixed(d.key);
    },
  },
  // video (library or YouTube) and music: media-blocks.js
  video: require('./media-blocks').video,
  audio: require('./media-blocks').audio,
};

// ---------- fixed blocks storage ----------
function loadFixed(key) {
  const r = db.get().prepare('SELECT * FROM fixed_blocks WHERE key = ?').get(key);
  return r && { ...r, draft: db.json.parse(r.draft, []), published: db.json.parse(r.published, null), has_changes: r.published !== r.draft };
}
const keyOk = (k) => /^[a-z0-9][a-z0-9-]{0,40}$/.test(k || '');

module.exports = {
  id: 'blocks', name: 'Blocks', core: true,
  description: 'Content block types and fixed blocks shared between pages.',
  permissions: { 'blocks.manage': 'Manage fixed blocks (header, footer and shared blocks)' },
  admin: [{ id: 'fixed', label: 'Fixed blocks', icon: 'pin', perm: 'blocks.manage', order: 20 }],
  blocks: BLOCKS,
  loadFixed, contactDetails,
  // maps load in an iframe from Google Maps or OpenStreetMap; YouTube videos from its privacy-enhanced address
  cspExtras: () => ({ frame: ['https://maps.google.com', 'https://www.google.com', 'https://www.openstreetmap.org', 'https://www.youtube-nocookie.com', 'https://www.youtube.com'] }),
  pageFoot: (ctx) => `<script src="${require('../../core/assets').siteAsset('blocks.js')}" defer></script>`,

  setup({ app, api, io, live, render }) {
    const d = () => db.get();
    const notify = (key, user, kind) => {
      io.to('admins').emit('fixed:changed', { key, by: user?.name || user?.email, userId: user?.id, kind });
      require('../../core/events').changed('fixed', key, kind);
      if (kind === 'draft') live.invalidate('fixed:' + key, user?.name || user?.email);
      if (kind === 'deleted') live.drop('fixed:' + key, 'This fixed block was deleted');
    };
    let lastPing = 0;
    live.register('fixed', {
      perm: 'blocks.manage',
      load: (key) => { const f = loadFixed(key); return f ? { blocks: f.draft } : null; },
      normalize: (st) => ({ blocks: blocks.normalize(st && st.blocks).filter(b => b.type !== 'fixed') }),
      save: (key, st) => {
        const r = d().prepare(`UPDATE fixed_blocks SET draft = ?, draft_rev = draft_rev + 1, updated_at = datetime('now') WHERE key = ?`).run(JSON.stringify(st.blocks), key);
        if (!r.changes) throw new Error('fixed block no longer exists');
        if (Date.now() - lastPing > 3000) { lastPing = Date.now(); io.to('admins').emit('fixed:changed', { key, kind: 'autosave' }); }
      },
      renderBlock: (key, st, blockId, socket) => render.liveBlock('fixed:' + key, st, blockId, socket.data.user),
    });
    live.registerForm('fixed-settings', 'blocks.manage');

    app.get('/admin/fixed-preview/:key', rbac.requirePerm('pages.view', 'blocks.manage'), (req, res) => {
      const f = loadFixed(req.params.key);
      if (!f) return res.status(404).end();
      render.fixedPreview(req, res, f.key, f.name);
    });

    // a theme can leave out block types it does not style (theme.hideBlocks: ['hero', …]); pages that have them still render
    api.get('/block-types', rbac.requireAuth, (_req, res) => {
      const hide = new Set(require('../../core/themes').active().hideBlocks || []);
      res.json({ types: blocks.list().filter((t) => !hide.has(t.type)) });
    });

    api.get('/fixed', rbac.requireAuth, (_req, res) => {
      const rows = d().prepare(`SELECT id, key, name, description, updated_at, draft_rev, (published IS NULL OR published != draft) has_changes, (published IS NOT NULL) has_published FROM fixed_blocks ORDER BY name`).all();
      // which pages use each fixed block
      const usage = {};
      for (const p of pages.all()) {
        const page = pages.load(p.id);
        for (const b of page.draft) if (b.type === 'fixed' && b.data?.key) (usage[b.data.key] ||= []).push({ id: p.id, title: p.title });
      }
      res.json({ fixed: rows.map(r => ({ ...r, has_changes: !!r.has_changes, used_on: usage[r.key] || [] })) });
    });

    api.get('/fixed/:key', rbac.requireAuth, (req, res) => {
      const f = loadFixed(req.params.key);
      if (!f) return res.status(404).json({ error: 'Fixed block not found' });
      res.json({ fixed: f });
    });

    api.post('/fixed', rbac.requirePerm('blocks.manage'), (req, res, next) => {
      try {
        const key = pages.slugify(req.body.key || req.body.name);
        if (!keyOk(key)) throw err(400, 'Use a short key with letters, digits and dashes');
        if (loadFixed(key)) throw err(409, 'A fixed block with this key already exists');
        const content = JSON.stringify(blocks.normalize([blocks.create(req.body.type || 'richtext')]));
        d().prepare('INSERT INTO fixed_blocks (key, name, description, draft) VALUES (?,?,?,?)')
          .run(key, String(req.body.name || key).slice(0, 80), String(req.body.description || '').slice(0, 300), content);
        notify(key, req.user, 'created');
        res.status(201).json({ fixed: loadFixed(key) });
      } catch (e) { next(e); }
    });

    api.put('/fixed/:key', rbac.requirePerm('blocks.manage'), (req, res, next) => {
      try {
        const f = loadFixed(req.params.key);
        if (!f) throw err(404, 'Fixed block not found');
        d().prepare('UPDATE fixed_blocks SET name = ?, description = ? WHERE id = ?')
          .run(String(req.body.name ?? f.name).slice(0, 80), String(req.body.description ?? f.description ?? '').slice(0, 300), f.id);
        res.json({ fixed: loadFixed(f.key) });
      } catch (e) { next(e); }
    });

    api.put('/fixed/:key/draft', rbac.requirePerm('blocks.manage'), async (req, res, next) => {
      try {
        await live.flush('fixed:' + req.params.key);
        const f = d().prepare('SELECT id, key, draft_rev FROM fixed_blocks WHERE key = ?').get(req.params.key);
        if (!f) throw err(404, 'Fixed block not found');
        if (req.body.rev !== undefined && +req.body.rev !== f.draft_rev && !req.body.force)
          throw err(409, 'This fixed block was changed by someone else in the meantime', { current: loadFixed(f.key) });
        // A fixed block cannot contain fixed blocks (prevents loops)
        const content = JSON.stringify(blocks.normalize(req.body.blocks).filter(b => b.type !== 'fixed'));
        d().prepare(`UPDATE fixed_blocks SET draft = ?, draft_rev = draft_rev + 1, updated_at = datetime('now') WHERE id = ?`).run(content, f.id);
        notify(f.key, req.user, 'draft');
        const after = loadFixed(f.key);
        res.json({ rev: after.draft_rev, has_changes: after.has_changes, blocks: after.draft });
      } catch (e) { next(e); }
    });

    api.post('/fixed/:key/publish', rbac.requirePerm('blocks.manage'), async (req, res, next) => {
      try {
        await live.flush('fixed:' + req.params.key);
        const f = loadFixed(req.params.key);
        if (!f) throw err(404, 'Fixed block not found');
        d().prepare('UPDATE fixed_blocks SET published = draft WHERE id = ?').run(f.id);
        pages.revision('fixed', f.id, JSON.stringify(f.draft), req.user.id, 'Published');
        notify(f.key, req.user, 'published');
        if (f.has_changes) require('../notifications').send({ type: 'content', title: '{} published the fixed block {}', args: [req.user.name || req.user.email, f.name], link: '#/edit/fixed/' + encodeURIComponent(f.key), exclude: req.user.id });
        res.json({ fixed: loadFixed(f.key) });
      } catch (e) { next(e); }
    });

    api.post('/fixed/:key/discard', rbac.requirePerm('blocks.manage'), (req, res, next) => {
      try {
        const f = loadFixed(req.params.key);
        if (!f?.published) throw err(400, 'Nothing published to go back to');
        d().prepare('UPDATE fixed_blocks SET draft = published, draft_rev = draft_rev + 1 WHERE id = ?').run(f.id);
        notify(f.key, req.user, 'draft');
        res.json({ fixed: loadFixed(f.key) });
      } catch (e) { next(e); }
    });

    api.delete('/fixed/:key', rbac.requirePerm('blocks.manage'), (req, res, next) => {
      try {
        const f = loadFixed(req.params.key);
        if (!f) throw err(404, 'Fixed block not found');
        d().prepare('DELETE FROM fixed_blocks WHERE id = ?').run(f.id);
        d().prepare("DELETE FROM revisions WHERE entity = 'fixed' AND entity_id = ?").run(f.id);
        notify(f.key, req.user, 'deleted');
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
  },
};
