'use strict';
// Email designer: block types that render to email-safe HTML (tables + inline styles).
const { esc, sanitizeHtml, safeUrl } = require('../../core/security');
const { normData, newId } = require('../../core/blocks');

const FONT = "'Figtree', 'Segoe UI', Arial, Helvetica, sans-serif";
const HEAD_FONT = "'Bricolage Grotesque', 'Segoe UI', Arial, Helvetica, sans-serif";

// Replaces {{a.b}} with values. In edit mode the raw tokens stay visible so they can be edited.
// a link to a variable in a text (10 Dec 2026): <a href="#{{deny_url}}"> (the sanitizer keeps only real addresses, and
// one that starts with # is one) becomes the variable's value, as a safe address (http(s), mailto, tel or a path)
function richText(html, v, edit) {
  const kept = String(html ?? '').replace(/href="#?\{\{\s*([a-z0-9_.]+)\s*\}\}"/gi, (_, p) => `href="#hw-var:${p}"`);
  return fill(sanitizeHtml(kept), v, { edit, html: true }).replace(/href="#hw-var:([a-z0-9_.]+)"/gi, (_, p) => {
    if (edit) return `href="#{{${p}}}"`;
    const val = p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), v);
    return `href="${esc(safeUrl(val == null ? '' : String(val)) || '#')}"`;
  });
}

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
  // a site's own look (e.g. a module's e-mails in the site's house style); empty = the CMS's
  { name: 'font', type: 'text', label: 'Text font (CSS font-family, optional)', default: '' },
  { name: 'heading_font', type: 'text', label: 'Heading font (CSS font-family, optional)', default: '' },
  { name: 'heading_color', type: 'text', label: 'Heading colour (optional)', default: '' },
  { name: 'button_text', type: 'text', label: 'Button text colour', default: '#FFFFFF' },
  { name: 'button_radius', type: 'number', label: 'Button corners (px)', default: 6 },
  { name: 'muted', type: 'text', label: 'Small print colour', default: '#5D636C' },
  { name: 'link_color', type: 'text', label: 'Link colour in the text (optional; the accent colour when empty)', default: '' },
  { name: 'radius', type: 'number', label: 'Corners of the e-mail (px)', default: 12 },
  { name: 'gutter', type: 'number', label: 'Space beside the text (px)', default: 36 },
  // for a dark design (10 Dec 2026): the thin lines in tables and the background of panels such as the details table
  { name: 'line', type: 'text', label: 'Line colour in tables (optional)', default: '' },
  { name: 'panel', type: 'text', label: 'Panel background (optional)', default: '' },
];
// the fonts and muted colour of a design (with the CMS's own when it has none)
const LN = (s) => s.line || '#E0E3E8', PN = (s) => s.panel || '#EEF1F5';
const F = (s) => s.font || FONT, H = (s) => s.heading_font || HEAD_FONT, M = (s) => s.muted || '#5D636C', L = (s) => s.link_color || s.accent, G = (s) => Math.max(8, Math.min(60, Number(s.gutter) || 36));

const TYPES = {
  header: {
    label: 'Header', icon: 'star', description: 'Dark band with logo and red edge',
    fields: [
      { name: 'title', type: 'text', label: 'Logo text', default: 'HemWeb' },
      { name: 'logo', type: 'image', label: 'Logo image (optional)' },
      { name: 'logo_width', type: 'number', label: 'Logo width (px, 0 = 36 px high)', default: 0 },
      { name: 'link', type: 'text', label: 'Logo links to (optional)' },
      { name: 'bg', type: 'text', label: 'Background', default: '#17191E' },
      { name: 'edge', type: 'select', label: 'Edge below', options: [['accent', 'Line in the accent colour'], ['image', 'Image (below)'], ['none', 'None']], default: 'accent' },
      { name: 'edge_image', type: 'image', label: 'Edge image (full width)' },
    ],
    defaults: { title: 'HemWeb', bg: '#17191E', edge: 'accent' },
    render(d, { f, s, v, edit }) {
      const w = Math.max(0, Math.min(400, +d.logo_width || 0));
      const logo = d.logo ? `<img${f('logo', 'image')} src="${esc(abs(d.logo, v))}" alt="${esc(fill(d.title, v))}" ${w ? `width="${w}" style="display:block;width:${w}px;height:auto;border:0"` : 'height="36" style="display:block;height:36px;border:0"'}>`
        : `<span${f('title')} style="font-family:${H(s)};font-size:24px;font-weight:800;color:#FFFFFF;letter-spacing:-0.5px">${fill(d.title, v, { edit })}</span>`;
      const href = !edit && d.link ? safeUrl(abs(fill(d.link, v, { raw: true }), v)) : '';
      const band = `<td style="background:${esc(d.bg || '#17191E')};padding:24px 32px 20px;${d.edge === 'accent' || !d.edge ? `border-bottom:4px solid ${esc(s.accent)}` : ''}">${href ? `<a href="${esc(href)}" style="text-decoration:none">${logo}</a>` : logo}</td>`;
      if (d.edge !== 'image' || !d.edge_image) return band;
      return `<td style="padding:0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>${band}</tr>
<tr><td${f('edge_image', 'image')} style="background:${esc(s.content_bg)};line-height:0;font-size:0"><img src="${esc(abs(d.edge_image, v))}" alt="" width="${s.width}" style="display:block;border:0;width:100%;max-width:${s.width}px;height:auto"></td></tr></table></td>`;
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
      return `<td style="padding:32px ${G(s)}px 8px;text-align:${d.align === 'center' ? 'center' : 'left'}">
  <h1${f('text')} style="margin:0;font-family:${H(s)};font-size:26px;line-height:1.25;font-weight:800;color:${esc(s.heading_color || s.text_color)}">${fill(d.text, v, { edit })}</h1>
</td>`;
    },
  },
  text: {
    label: 'Text', icon: 'text', description: 'Formatted text, variables like {{order.number}} allowed',
    fields: [{ name: 'html', type: 'richtext', label: 'Text' }],
    defaults: { html: '<p>Write your message here.</p>' },
    render(d, { f, s, v, edit }) {
      const html = richText(d.html, v, edit)
        .replace(/<p>/g, `<p style="margin:0 0 14px">`).replace(/<a /g, `<a style="color:${esc(L(s))}" `)
        .replace(/<p style="margin:0 0 14px">(?![\s\S]*<p style="margin:0 0 14px">)/, '<p style="margin:0">');   // the last paragraph: the space between blocks is the cell's
      return `<td${f('html', 'richtext')} style="padding:7px ${G(s)}px;font-family:${F(s)};font-size:16px;line-height:1.6;color:${esc(s.text_color)}">${html}</td>`;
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
      return `<td style="padding:16px ${G(s)}px 24px" align="${d.align === 'center' ? 'center' : 'left'}">
  <table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="${esc(s.accent)}" style="background:${esc(s.accent)};border-radius:${s.button_radius}px">
    <a${f('button', 'link')} href="${href}" style="display:inline-block;padding:14px 26px;font-family:${F(s)};font-size:16px;font-weight:800;line-height:1.2;color:${esc(s.button_text)};text-decoration:none;border-radius:${s.button_radius}px">${fill(b.label, v, { edit })}</a>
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
        : `<div style="padding:40px;background:#EDF0F3;border-radius:8px;text-align:center;font-family:${F(s)};color:${M(s)}">Click to choose an image, or drop one here</div>`;
      return `<td${f('src', 'image')} style="padding:12px ${G(s)}px">${d.href ? `<a href="${esc(safeUrl(fill(d.href, v, { raw: true })))}">${img}</a>` : img}</td>`;
    },
  },
  order: {
    label: 'Order summary', icon: 'cart', description: 'Table with the order lines and totals (order mails)',
    fields: [{ name: 'title', type: 'text', label: 'Heading', default: 'Your order' }],
    defaults: { title: 'Your order {{order.number}}' },
    render(d, { f, s, v, edit }) {
      const o = v.order || {};
      const row = (a, b, bold) => `<tr><td style="padding:8px 0;border-bottom:1px solid ${esc(LN(s))};font-family:${F(s)};font-size:15px;color:${esc(s.text_color)};${bold ? 'font-weight:700' : ''}">${a}</td><td align="right" style="padding:8px 0;border-bottom:1px solid ${esc(LN(s))};font-family:${F(s)};font-size:15px;color:${esc(s.text_color)};${bold ? 'font-weight:700' : ''}">${b}</td></tr>`;
      const lines = (o.items || []).map(l => row(`${esc(l.qty)} × ${esc(l.name)}`, esc(l.total))).join('');
      return `<td style="padding:12px ${G(s)}px">
  <p${f('title')} style="margin:0 0 8px;font-family:${H(s)};font-size:18px;font-weight:700;color:${esc(s.text_color)}">${fill(d.title, v, { edit })}</p>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
    ${lines}${row('Shipping', esc(o.shipping || ''))}${row('Total', esc(o.total || ''), true)}
  </table>
  <p style="margin:6px 0 0;font-family:${F(s)};font-size:13px;color:${M(s)}">Including ${esc(o.vat || '')} VAT</p>
</td>`;
    },
  },
  fields: {
    label: 'Form answers', icon: 'list', description: 'Table with the answers of a form submission (form mails)',
    fields: [{ name: 'title', type: 'text', label: 'Heading', default: 'The answers' }],
    defaults: { title: 'The answers' },
    render(d, { f, s, v, edit }) {
      const list = (v.submission && v.submission.fields) || [];
      const rows = list.map(x => `<tr><td valign="top" style="padding:8px 12px 8px 0;border-bottom:1px solid ${esc(LN(s))};font-family:${F(s)};font-size:14px;color:${M(s)};width:34%">${esc(x.label)}</td><td style="padding:8px 0;border-bottom:1px solid ${esc(LN(s))};font-family:${F(s)};font-size:15px;color:${esc(s.text_color)};white-space:pre-wrap">${esc(x.value)}</td></tr>`).join('');
      return `<td style="padding:12px ${G(s)}px">
  <p${f('title')} style="margin:0 0 8px;font-family:${H(s)};font-size:18px;font-weight:700;color:${esc(s.text_color)}">${fill(d.title, v, { edit })}</p>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${rows}</table>
</td>`;
    },
  },
  note: {
    label: 'Highlighted note', icon: 'star', description: 'Text with a coloured bar on the left (a tip)',
    fields: [{ name: 'html', type: 'richtext', label: 'Text' }],
    defaults: { html: '<p>A tip for the reader.</p>' },
    render(d, { f, s, v, edit }) {
      const html = richText(d.html, v, edit).replace(/<p>/g, '<p style="margin:0 0 8px">').replace(/<a /g, `<a style="color:${esc(L(s))}" `);
      return `<td style="padding:12px ${G(s)}px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
  <td width="5" style="width:5px;background:${esc(s.accent)};border-radius:3px"></td>
  <td${f('html', 'richtext')} style="padding:4px 0 4px 16px;font-family:${F(s)};font-size:15px;line-height:1.55;color:${esc(s.text_color)}">${html}</td>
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
      const body = rows.filter(Array.isArray).map(([k, val, strong], i) => `<tr><td valign="top" style="padding:9px 12px 9px 20px;width:38%;font-family:${F(s)};font-size:14px;line-height:1.45;color:${M(s)};${i ? `border-top:1px solid ${esc(s.line || '#DDE3EC')};` : ''}">${esc(k)}</td><td valign="top" style="padding:9px 20px 9px 0;font-family:${F(s)};font-size:${strong ? 17 : 15}px;line-height:1.45;font-weight:${strong ? 800 : 600};color:${esc(s.text_color)};${i ? `border-top:1px solid ${esc(s.line || '#DDE3EC')};` : ''}">${String(val ?? '')}</td></tr>`).join('');
      return `<td style="padding:12px ${G(s)}px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${esc(PN(s))};border-radius:12px">
  ${d.title || edit ? `<tr><td colspan="2"${f('title')} style="padding:14px 20px 2px;font-family:${F(s)};font-size:13px;font-weight:800;color:${M(s)}">${fill(d.title, v, { edit })}</td></tr>` : ''}${body}
</table></td>`;
    },
  },
  slot: {
    label: 'Content from the system', icon: 'grid', description: 'A part the system writes when it sends the mail (a schedule, an overview)',
    fields: [{ name: 'source', type: 'text', label: 'Data from the system (variable)', default: 'content' }],
    defaults: { source: 'content' },
    render(d, { s, v, edit }) {
      const html = lookup(v, d.source);
      if (typeof html === 'string' && html.trim()) return `<td style="padding:8px ${G(s)}px;font-family:${F(s)};font-size:16px;line-height:1.6">${html}</td>`;
      return edit ? `<td style="padding:8px ${G(s)}px"><div style="padding:14px;border:1px dashed #C9CED6;border-radius:8px;font-family:${F(s)};font-size:13px;color:${M(s)}">Filled in by the system: ${esc(d.source)}</div></td>` : '<td style="height:0;line-height:0;font-size:0"></td>';
    },
  },
  divider: {
    label: 'Divider', icon: 'menu', description: 'Thin line',
    fields: [], defaults: {},
    render(d, { s }) { return `<td style="padding:12px ${G(s)}px"><div style="height:1px;line-height:1px;background:${esc(LN(s))}">&nbsp;</div></td>`; },
  },
  spacer: {
    label: 'Spacer', icon: 'menu', description: 'Empty space',
    fields: [{ name: 'height', type: 'number', label: 'Height (px)', default: 24 }],
    defaults: { height: 24 },
    render(d) { const h = Math.max(4, Math.min(120, +d.height || 24)); return `<td style="height:${h}px;line-height:${h}px;font-size:1px">&nbsp;</td>`; },
  },
  footer: {
    label: 'Footer', icon: 'pin', description: 'Small print with company details',
    fields: [
      { name: 'title', type: 'text', label: 'Name in bold (optional)' },
      { name: 'text', type: 'textarea', label: 'Text' },
      { name: 'links', type: 'textarea', label: 'Links (one per line: text | address)' },
      { name: 'bg', type: 'text', label: 'Background', default: '#EDF0F3' },
      { name: 'color', type: 'text', label: 'Text colour', default: '#5D636C' },
      { name: 'link_color', type: 'text', label: 'Link colour (optional)' },
      { name: 'edge_image', type: 'image', label: 'Edge image above (optional, full width)' },
      { name: 'below', type: 'text', label: 'Line below the e-mail (optional)' },
    ],
    defaults: { text: '{{site.name}} · {{site.address}}\nYou receive this email because of your order or account.', bg: '#EDF0F3', color: '#5D636C' },
    render(d, { f, s, v, edit }) {
      const col = (x, def) => (/^#[0-9a-f]{3,8}$/i.test(x || '') ? x : def);
      const bg = col(d.bg, '#EDF0F3'), fg = col(d.color, '#5D636C'), lc = col(d.link_color, s.accent);
      const links = String(d.links || '').split(/\r?\n/).map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[0] && x[1])
        .map(([t, u]) => `<a href="${esc(edit ? '#' : safeUrl(abs(fill(u, v, { raw: true }), v)) || '#')}" style="color:${esc(lc)};font-weight:700;text-decoration:none">${fill(t, v, { edit })}</a>`).join('&nbsp;&nbsp;&nbsp;');
      const band = `<td style="padding:18px 32px 26px;background:${esc(bg)};font-family:${F(s)};font-size:13px;line-height:1.6;color:${esc(fg)}">
  ${d.title || edit ? `<p${f('title')} style="margin:0 0 4px;font-size:15px;font-weight:800;color:${bg.toLowerCase() === '#edf0f3' ? esc(s.text_color) : '#FFFFFF'}">${fill(d.title, v, { edit })}</p>` : ''}
  <p${f('text', 'textarea')} style="margin:0${links ? ' 0 12px' : ''};white-space:pre-line">${fill(d.text, v, { edit })}</p>
  ${links ? `<p${f('links', 'textarea')} style="margin:0">${links}</p>` : ''}
</td>`;
      if (!d.edge_image) return band;
      return `<td style="padding:0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td${f('edge_image', 'image')} style="background:${esc(s.content_bg)};line-height:0;font-size:0"><img src="${esc(abs(d.edge_image, v))}" alt="" width="${s.width}" style="display:block;border:0;width:100%;max-width:${s.width}px;height:auto"></td></tr><tr>${band}</tr></table></td>`;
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
  for (const k of ['heading_color', 'muted', 'button_text', 'link_color', 'line', 'panel']) if (settings[k] && !/^#[0-9a-f]{3,8}$/i.test(settings[k])) settings[k] = SETTINGS_FIELDS.find(f => f.name === k).default;
  if (!settings.button_text) settings.button_text = '#FFFFFF';
  // a font is a CSS font-family list: names, quotes, commas and spaces only
  for (const k of ['font', 'heading_font']) settings[k] = String(settings[k] || '').replace(/[^\w\s,'-]/g, '').slice(0, 200).trim();
  settings.button_radius = Math.max(0, Math.min(40, Number.isFinite(+settings.button_radius) ? +settings.button_radius : 6));
  settings.radius = Math.max(0, Math.min(40, Number.isFinite(+settings.radius) ? +settings.radius : 12));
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
// a dark design (light text on a dark background): mail apps should not recolour it
function dark(hex) {
  const h = String(hex || '').replace('#', ''), x = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(x)) return false;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b < 110;
}

function render(design, vars, { edit = false, subject = '', preheader = '', owner = 'mail' } = {}) {
  const { settings: s, blocks } = normalizeDesign(design);
  const ins = (i) => edit ? `<tr data-cms-unit><td><div class="cms-insert" data-cms-insert="${esc(owner)}" data-cms-index="${i}" hidden><button type="button" aria-label="Add block">+</button></div></td></tr>` : '';
  const rows = [ins(0)];
  let last = null;
  blocks.forEach((b, i) => {
    if (edit || !b.when || lookup(vars, b.when)) {
      // room between the text and the footer, as below the header
      if (b.type === 'footer' && last && !['header', 'spacer', 'footer'].includes(last)) rows.push('<tr><td style="height:20px;line-height:20px;font-size:1px">&nbsp;</td></tr>');
      rows.push(row(b, s, vars, edit, owner)); last = b.type;
    }
    rows.push(ins(i + 1));
  });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="${dark(s.content_bg) ? 'dark only' : 'light only'}"><meta name="x-apple-disable-message-reformatting">
<title>${esc(fill(subject, vars, { edit: false }).replace(/&amp;/g, '&'))}</title>
<style>@media (max-width:${s.width + 20}px){.container{width:100%!important;border-radius:0!important}} body{margin:0;padding:0}</style>
${edit ? '<link rel="stylesheet" href="/admin/assets/frame.css"><script src="/admin/assets/frame.js" defer></script>' : ''}
</head>
<body style="margin:0;padding:0;background:${esc(s.background)}">
<span style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;max-height:0;overflow:hidden">${esc(fill(preheader, vars).replace(/&amp;/g, '&'))}</span>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${esc(s.background)}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" class="container" width="${s.width}" cellspacing="0" cellpadding="0" border="0" style="width:${s.width}px;max-width:${s.width}px;background:${esc(s.content_bg)};border-radius:${s.radius}px;overflow:hidden;box-shadow:0 1px 2px rgba(23,25,30,.06)">
${rows.join('\n')}
</table>
${below(blocks, s, vars, edit)}
</td></tr></table>
</body></html>`;
}

// the footer's line below the e-mail (e.g. the site's address)
function below(blocks, s, vars, edit) {
  const ft = blocks.find(b => b.type === 'footer' && b.data.below && (edit || !b.when || lookup(vars, b.when)));
  if (!ft) return '';
  const t = fill(ft.data.below, vars, { raw: true });
  // the site's own address (as "www.example.com"), another web address, or plain text
  const site = String(vars.site?.url || '').replace(/\/$/, '');
  const u = /^https?:\/\//.test(t) ? t : site && site.replace(/^https?:\/\//, '') === t ? site + '/' : /^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(t) ? `https://${t}` : '';
  return `<p style="margin:14px 0 0;font-family:${F(s)};font-size:12px;color:${esc(M(s))}">${u ? `<a href="${esc(safeUrl(u))}" style="color:${esc(M(s))};text-decoration:none">${esc(t)}</a>` : esc(t)}</p>`;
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
