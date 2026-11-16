'use strict';
// Email designer: block types that render to email-safe HTML (tables + inline styles).
const { esc, sanitizeHtml, safeUrl } = require('../../core/security');
const { normData, newId } = require('../../core/blocks');

const FONT = "'Figtree', 'Segoe UI', Arial, Helvetica, sans-serif";
const HEAD_FONT = "'Bricolage Grotesque', 'Segoe UI', Arial, Helvetica, sans-serif";

// Replaces {{a.b}} with values. In edit mode the raw tokens stay visible so they can be edited.
function fill(str, vars, { edit = false, html = false, raw = false } = {}) {
  const s = String(str ?? '');
  if (edit) return html || raw ? s : esc(s);
  // an empty value takes the space before it along: "Hello {{customer.name}}," → "Hello," without a name
  const out = s.replace(/([ \t]?)\{\{\s*([a-z0-9_.]+)\s*\}\}/gi, (_, space, path) => {
    const v = path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), vars);
    if (v == null || v === '') return '';
    return space + (html ? esc(v) : String(v));
  });
  return html || raw ? out : esc(out);
}

const SETTINGS_FIELDS = [
  { name: 'background', type: 'text', label: 'Page background', default: '#F5F6F8' },
  { name: 'content_bg', type: 'text', label: 'Content background', default: '#FFFFFF' },
  { name: 'accent', type: 'text', label: 'Accent colour (buttons, links)', default: '#E10600' },
  { name: 'text_color', type: 'text', label: 'Text colour', default: '#22262D' },
  { name: 'width', type: 'number', label: 'Width (px)', default: 600 },
];

const TYPES = {
  header: {
    label: 'Header', icon: 'star', description: 'Dark band with logo and red edge',
    fields: [
      { name: 'title', type: 'text', label: 'Logo text', default: 'HemWeb' },
      { name: 'logo', type: 'image', label: 'Logo image (optional)' },
      { name: 'bg', type: 'text', label: 'Background', default: '#17191E' },
    ],
    defaults: { title: 'HemWeb', bg: '#17191E' },
    render(d, { f, s, v, edit }) {
      return `<td style="background:${esc(d.bg || '#17191E')};padding:28px 36px;border-bottom:4px solid ${esc(s.accent)}">
  ${d.logo ? `<img${f('logo', 'image')} src="${esc(abs(d.logo, v))}" alt="${esc(d.title)}" height="36" style="display:block;height:36px;border:0">`
    : `<span${f('title')} style="font-family:${HEAD_FONT};font-size:24px;font-weight:800;color:#FFFFFF;letter-spacing:-0.5px">${fill(d.title, v, { edit })}</span>`}
</td>`;
    },
  },
  heading: {
    label: 'Heading', icon: 'text', description: 'Large heading',
    fields: [
      { name: 'text', type: 'text', label: 'Heading' },
      { name: 'align', type: 'select', label: 'Alignment', options: [['left', 'Left'], ['center', 'Centre']], default: 'left' },
    ],
    defaults: { text: 'Hello {{customer.name}}', align: 'left' },
    render(d, { f, s, v, edit }) {
      return `<td style="padding:32px 36px 8px;text-align:${d.align === 'center' ? 'center' : 'left'}">
  <h1${f('text')} style="margin:0;font-family:${HEAD_FONT};font-size:26px;line-height:1.25;color:${esc(s.text_color)}">${fill(d.text, v, { edit })}</h1>
</td>`;
    },
  },
  text: {
    label: 'Text', icon: 'text', description: 'Formatted text, variables like {{order.number}} allowed',
    fields: [{ name: 'html', type: 'richtext', label: 'Text' }],
    defaults: { html: '<p>Write your message here.</p>' },
    render(d, { f, s, v, edit }) {
      const html = fill(sanitizeHtml(d.html), v, { edit, html: true })
        .replace(/<p>/g, `<p style="margin:0 0 14px">`).replace(/<a /g, `<a style="color:${esc(s.accent)}" `);
      return `<td${f('html', 'richtext')} style="padding:12px 36px;font-family:${FONT};font-size:16px;line-height:1.6;color:${esc(s.text_color)}">${html}</td>`;
    },
  },
  button: {
    label: 'Button', icon: 'megaphone', description: 'Call to action button',
    fields: [
      { name: 'button', type: 'link', label: 'Button' },
      { name: 'align', type: 'select', label: 'Alignment', options: [['left', 'Left'], ['center', 'Centre']], default: 'left' },
    ],
    defaults: { button: { label: 'View your order', url: '{{order.url}}' }, align: 'left' },
    render(d, { f, s, v, edit }) {
      const b = d.button || { label: 'Button', url: '#' };
      const href = edit ? '#' : esc(safeUrl(fill(b.url, v, { raw: true })) || '#');
      return `<td style="padding:16px 36px 24px" align="${d.align === 'center' ? 'center' : 'left'}">
  <table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td style="background:${esc(s.accent)};border-radius:6px">
    <a${f('button', 'link')} href="${href}" style="display:inline-block;padding:14px 26px;font-family:${FONT};font-size:16px;font-weight:700;color:#FFFFFF;text-decoration:none">${fill(b.label, v, { edit })}</a>
  </td></tr></table>
</td>`;
    },
  },
  image: {
    label: 'Image', icon: 'image', description: 'Image, optionally linked',
    fields: [
      { name: 'src', type: 'image', label: 'Image' },
      { name: 'alt', type: 'text', label: 'Alternative text' },
      { name: 'href', type: 'text', label: 'Link (optional)' },
    ],
    defaults: { src: '', alt: '' },
    render(d, { f, s, v }) {
      const img = d.src ? `<img src="${esc(abs(d.src, v))}" alt="${esc(d.alt)}" width="${s.width - 72}" style="display:block;width:100%;max-width:${s.width - 72}px;height:auto;border:0;border-radius:8px">`
        : `<div style="padding:40px;background:#EDF0F3;border-radius:8px;text-align:center;font-family:${FONT};color:#5D636C">Click to choose an image, or drop one here</div>`;
      return `<td${f('src', 'image')} style="padding:12px 36px">${d.href ? `<a href="${esc(safeUrl(fill(d.href, v, { raw: true })))}">${img}</a>` : img}</td>`;
    },
  },
  order: {
    label: 'Order summary', icon: 'cart', description: 'Table with the order lines and totals (order mails)',
    fields: [{ name: 'title', type: 'text', label: 'Heading', default: 'Your order' }],
    defaults: { title: 'Your order {{order.number}}' },
    render(d, { f, s, v, edit }) {
      const o = v.order || {};
      const row = (a, b, bold) => `<tr><td style="padding:8px 0;border-bottom:1px solid #E0E3E8;font-family:${FONT};font-size:15px;color:${esc(s.text_color)};${bold ? 'font-weight:700' : ''}">${a}</td><td align="right" style="padding:8px 0;border-bottom:1px solid #E0E3E8;font-family:${FONT};font-size:15px;color:${esc(s.text_color)};${bold ? 'font-weight:700' : ''}">${b}</td></tr>`;
      const lines = (o.items || []).map(l => row(`${esc(l.qty)} × ${esc(l.name)}`, esc(l.total))).join('');
      return `<td style="padding:12px 36px">
  <p${f('title')} style="margin:0 0 8px;font-family:${HEAD_FONT};font-size:18px;font-weight:700;color:${esc(s.text_color)}">${fill(d.title, v, { edit })}</p>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
    ${lines}${row('Shipping', esc(o.shipping || ''))}${row('Total', esc(o.total || ''), true)}
  </table>
  <p style="margin:6px 0 0;font-family:${FONT};font-size:13px;color:#5D636C">Including ${esc(o.vat || '')} VAT</p>
</td>`;
    },
  },
  fields: {
    label: 'Form answers', icon: 'list', description: 'Table with the answers of a form submission (form mails)',
    fields: [{ name: 'title', type: 'text', label: 'Heading', default: 'The answers' }],
    defaults: { title: 'The answers' },
    render(d, { f, s, v, edit }) {
      const list = (v.submission && v.submission.fields) || [];
      const rows = list.map(x => `<tr><td valign="top" style="padding:8px 12px 8px 0;border-bottom:1px solid #E0E3E8;font-family:${FONT};font-size:14px;color:#5D636C;width:34%">${esc(x.label)}</td><td style="padding:8px 0;border-bottom:1px solid #E0E3E8;font-family:${FONT};font-size:15px;color:${esc(s.text_color)};white-space:pre-wrap">${esc(x.value)}</td></tr>`).join('');
      return `<td style="padding:12px 36px">
  <p${f('title')} style="margin:0 0 8px;font-family:${HEAD_FONT};font-size:18px;font-weight:700;color:${esc(s.text_color)}">${fill(d.title, v, { edit })}</p>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${rows}</table>
</td>`;
    },
  },
  note: {
    label: 'Highlighted note', icon: 'star', description: 'Text with a coloured bar on the left (a tip)',
    fields: [{ name: 'html', type: 'richtext', label: 'Text' }],
    defaults: { html: '<p>A tip for the reader.</p>' },
    render(d, { f, s, v, edit }) {
      const html = fill(sanitizeHtml(d.html), v, { edit, html: true }).replace(/<p>/g, '<p style="margin:0 0 8px">').replace(/<a /g, `<a style="color:${esc(s.accent)}" `);
      return `<td style="padding:12px 36px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
  <td width="5" style="width:5px;background:${esc(s.accent)};border-radius:3px"></td>
  <td${f('html', 'richtext')} style="padding:4px 0 4px 16px;font-family:${FONT};font-size:15px;line-height:1.55;color:${esc(s.text_color)}">${html}</td>
</tr></table></td>`;
    },
  },
  details: {
    label: 'Details table', icon: 'list', description: 'Label and value rows the system fills in (dates, prices, numbers)',
    fields: [
      { name: 'title', type: 'text', label: 'Heading (optional)' },
      { name: 'source', type: 'text', label: 'Data from the system (variable)', default: 'details' },
    ],
    defaults: { title: '', source: 'details' },
    render(d, { f, s, v, edit }) {
      // rows: [[label, value HTML, strong?]]: the value is HTML made by the system that sends the mail
      let rows = lookup(v, d.source);
      if (!Array.isArray(rows) || !rows.length) rows = edit ? [['…', esc(`{{${d.source}}}`)]] : [];
      if (!rows.length) return '<td style="height:0;line-height:0;font-size:0"></td>';
      const body = rows.filter(Array.isArray).map(([k, val, strong], i) => `<tr><td valign="top" style="padding:9px 12px 9px 20px;width:38%;font-family:${FONT};font-size:14px;line-height:1.45;color:#5D636C;${i ? 'border-top:1px solid #DDE3EC;' : ''}">${esc(k)}</td><td valign="top" style="padding:9px 20px 9px 0;font-family:${FONT};font-size:${strong ? 17 : 15}px;line-height:1.45;font-weight:${strong ? 800 : 600};color:${esc(s.text_color)};${i ? 'border-top:1px solid #DDE3EC;' : ''}">${String(val ?? '')}</td></tr>`).join('');
      return `<td style="padding:12px 36px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#EEF1F5;border-radius:12px">
  ${d.title || edit ? `<tr><td colspan="2"${f('title')} style="padding:14px 20px 2px;font-family:${FONT};font-size:13px;font-weight:800;color:#5D636C">${fill(d.title, v, { edit })}</td></tr>` : ''}${body}
</table></td>`;
    },
  },
  slot: {
    label: 'Content from the system', icon: 'grid', description: 'A part the system writes when it sends the mail (a schedule, an overview)',
    fields: [{ name: 'source', type: 'text', label: 'Data from the system (variable)', default: 'content' }],
    defaults: { source: 'content' },
    render(d, { v, edit }) {
      const html = lookup(v, d.source);
      if (typeof html === 'string' && html.trim()) return `<td style="padding:8px 36px;font-family:${FONT};font-size:16px;line-height:1.6">${html}</td>`;
      return edit ? `<td style="padding:8px 36px"><div style="padding:14px;border:1px dashed #C9CED6;border-radius:8px;font-family:${FONT};font-size:13px;color:#5D636C">Filled in by the system: ${esc(d.source)}</div></td>` : '<td style="height:0;line-height:0;font-size:0"></td>';
    },
  },
  divider: {
    label: 'Divider', icon: 'menu', description: 'Thin line',
    fields: [], defaults: {},
    render() { return `<td style="padding:12px 36px"><div style="height:1px;line-height:1px;background:#E0E3E8">&nbsp;</div></td>`; },
  },
  spacer: {
    label: 'Spacer', icon: 'menu', description: 'Empty space',
    fields: [{ name: 'height', type: 'number', label: 'Height (px)', default: 24 }],
    defaults: { height: 24 },
    render(d) { const h = Math.max(4, Math.min(120, +d.height || 24)); return `<td style="height:${h}px;line-height:${h}px;font-size:1px">&nbsp;</td>`; },
  },
  footer: {
    label: 'Footer', icon: 'pin', description: 'Small print with company details',
    fields: [{ name: 'text', type: 'textarea', label: 'Text' }],
    defaults: { text: '{{site.name}} · {{site.address}}\nYou receive this email because of your order or account.' },
    render(d, { f, v, edit }) {
      return `<td${f('text', 'textarea')} style="padding:24px 36px 32px;background:#EDF0F3;font-family:${FONT};font-size:13px;line-height:1.5;color:#5D636C;white-space:pre-line">${fill(d.text, v, { edit })}</td>`;
    },
  },
};

const lookup = (vars, path) => String(path || '').split('.').reduce((o, k) => (o == null ? undefined : o[k]), vars);
const WHEN = /^[a-z0-9_.]{1,80}$/i;

// Absolute URLs for images in emails
// WebP images from the media library go to e-mails as JPEG/PNG (Outlook on Windows cannot show WebP): /uploads/email/<name>
function abs(src, v) {
  let s = safeUrl(src);
  const m = /^\/uploads\/([a-z0-9-]+)\.webp$/i.exec(s);
  if (m) s = '/uploads/email/' + m[1];
  return s.startsWith('/') ? (v.site?.url || '') + s : s;
}

function normalizeDesign(design) {
  const settings = normData(SETTINGS_FIELDS, design?.settings || {});
  for (const k of ['background', 'content_bg', 'accent', 'text_color']) if (!/^#[0-9a-f]{3,8}$/i.test(settings[k])) settings[k] = SETTINGS_FIELDS.find(f => f.name === k).default;
  settings.width = Math.max(480, Math.min(720, settings.width || 600));
  const blocks = (Array.isArray(design?.blocks) ? design.blocks : []).slice(0, 60).map(b => {
    const def = TYPES[b?.type];
    if (!def) return null;
    const data = normData(def.fields, b.data || def.defaults);
    // keep variable URLs such as {{order.url}} (checked again after filling in)
    const rawUrl = b.data?.button?.url;
    if (data.button && typeof rawUrl === 'string' && /^\{\{\s*[a-z0-9_.]+\s*\}\}$/i.test(rawUrl.trim())) data.button.url = rawUrl.trim();
    // when: the block shows only when this variable is set (a module's mail with parts that are not always there)
    if (typeof b.when === 'string' && WHEN.test(b.when)) return { id: /^[a-z0-9]{6,24}$/i.test(b.id || '') ? b.id : newId(), type: b.type, data, when: b.when };
    return { id: /^[a-z0-9]{6,24}$/i.test(b.id || '') ? b.id : newId(), type: b.type, data };
  }).filter(Boolean);
  return { settings, blocks };
}
function createBlock(type) {
  const def = TYPES[type];
  if (!def) throw Object.assign(new Error('Unknown mail block ' + type), { status: 400 });
  return { id: newId(), type, data: normData(def.fields, def.defaults) };
}

function row(b, s, vars, edit, owner) {
  const def = TYPES[b.type];
  const f = (path, kind = 'text') => edit ? ` data-cms-field="${esc(path)}" data-cms-kind="${kind}"` : '';
  const cell = def.render(b.data, { f, s, v: vars, edit });
  return edit ? `<tr class="cms-block" data-cms-block="${esc(b.id)}" data-cms-type="${esc(b.type)}" data-cms-owner="${esc(owner)}" data-cms-label="${esc(def.label + (b.when ? ' · only when needed' : ''))}">${cell}</tr>` : `<tr>${cell}</tr>`;
}
/** One block row, for live re-rendering in the editor */
function renderRow(design, blockId, vars, owner) {
  const { settings: s, blocks } = normalizeDesign(design);
  const b = blocks.find(x => x.id === blockId);
  return b ? row(b, s, vars, true, owner) : '';
}

/** Renders the full email document. edit=true adds the live-editor markers. */
function render(design, vars, { edit = false, subject = '', preheader = '', owner = 'mail' } = {}) {
  const { settings: s, blocks } = normalizeDesign(design);
  const ins = (i) => edit ? `<tr data-cms-unit><td><div class="cms-insert" data-cms-insert="${esc(owner)}" data-cms-index="${i}" hidden><button type="button" aria-label="Add block">+</button></div></td></tr>` : '';
  const rows = [ins(0)];
  blocks.forEach((b, i) => { if (edit || !b.when || lookup(vars, b.when)) rows.push(row(b, s, vars, edit, owner)); rows.push(ins(i + 1)); });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="x-apple-disable-message-reformatting">
<title>${esc(fill(subject, vars, { edit: false }).replace(/&amp;/g, '&'))}</title>
<style>@media (max-width:${s.width + 20}px){.container{width:100%!important;border-radius:0!important}} body{margin:0;padding:0}</style>
${edit ? '<link rel="stylesheet" href="/admin/assets/frame.css"><script src="/admin/assets/frame.js" defer></script>' : ''}
</head>
<body style="margin:0;padding:0;background:${esc(s.background)}">
<span style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;max-height:0;overflow:hidden">${esc(fill(preheader, vars).replace(/&amp;/g, '&'))}</span>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${esc(s.background)}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" class="container" width="${s.width}" cellspacing="0" cellpadding="0" border="0" style="width:${s.width}px;max-width:${s.width}px;background:${esc(s.content_bg)};border-radius:12px;overflow:hidden;box-shadow:0 1px 2px rgba(23,25,30,.06)">
${rows.join('\n')}
</table>
</td></tr></table>
</body></html>`;
}

function toText(html) {
  return String(html).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<title[\s\S]*?<\/title>/gi, '')
    .replace(/<span style="display:none[\s\S]*?<\/span>/i, '')
    .replace(/<a [^>]*href="([^"#][^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<(br|\/p|\/h1|\/tr|\/li)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}

const list = () => Object.entries(TYPES).map(([type, d]) => ({ type, label: d.label, icon: d.icon, description: d.description, fields: d.fields, defaults: d.defaults, group: 'Email' }));

module.exports = { TYPES, SETTINGS_FIELDS, render, renderRow, normalizeDesign, createBlock, fill, toText, list };
