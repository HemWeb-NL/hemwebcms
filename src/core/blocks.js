'use strict';
/*
 * Block registry. A block type declares its fields (used to generate the editor
 * form and to validate data) and a render function. In edit mode renderers mark
 * editable elements with ctx.f(path, kind) so the live editor can make them clickable.
 */
const { esc, sanitizeHtml, safeUrl } = require('./security');
const crypto = require('crypto');

const types = new Map();
function register(type, def) { types.set(type, { type, ...def }); }
function get(type) { return types.get(type); }
function list() {
  return [...types.values()].map(({ type, label, icon, fields, defaults, group, description, module }) =>
    ({ type, label, icon, fields, defaults, group, description, module }));
}
const newId = () => crypto.randomBytes(6).toString('hex');

// ---- normalisation against the field schema ----
function normField(field, v) {
  switch (field.type) {
    case 'text': case 'textarea': case 'select': case 'page': case 'fixed': case 'form':
      return String(v ?? field.default ?? '').slice(0, field.max || 5000);
    case 'richtext': return sanitizeHtml(v ?? field.default ?? '');
    case 'image': return String(v ?? '').slice(0, 500);
    // files of the media library (an /uploads address) and a YouTube address
    case 'video': case 'audio': case 'subtitles': return /^\/uploads\/[^/?#"'<>\s]+$/.test(String(v ?? '')) ? String(v) : '';
    case 'youtube': return String(v ?? '').trim().slice(0, 300);
    case 'url': { const u = String(v ?? field.default ?? '').trim().slice(0, 500); return u ? safeUrl(u) : ''; }
    case 'number': { const n = Number(v ?? field.default ?? 0); return Number.isFinite(n) ? n : 0; }
    case 'checkbox': return !!(v ?? field.default);
    case 'link': return v && typeof v === 'object' && (v.label || v.url) ? { label: String(v.label || '').slice(0, 200), url: safeUrl(v.url) } : null;
    case 'list': return (Array.isArray(v) ? v : []).slice(0, field.max || 50).map(item => normData(field.fields, item || {}));
    default: return v ?? null;
  }
}
function normData(fields, data) {
  const out = {};
  for (const f of fields || []) out[f.name] = normField(f, data?.[f.name]);
  return out;
}
function normalize(blocks) {
  return (Array.isArray(blocks) ? blocks : []).slice(0, 200).map(b => {
    const def = types.get(b?.type);
    if (!def) return null;
    return { id: /^[a-z0-9]{6,24}$/i.test(b.id || '') ? b.id : newId(), type: b.type, data: normData(def.fields, b.data || {}), ...(b.hidden ? { hidden: true } : {}) };
  }).filter(Boolean);
}
function create(type) {
  const def = types.get(type);
  if (!def) throw Object.assign(new Error('Unknown block type ' + type), { status: 400 });
  return { id: newId(), type, data: normData(def.fields, def.defaults || {}) };
}

// ---- rendering ----
function renderList(blocks, ctx, owner) {
  const out = [];
  const list = (blocks || []).filter(b => ctx.edit || !b.hidden);
  if (ctx.edit) out.push(insertPoint(owner, 0));
  list.forEach((b, i) => {
    out.push(renderBlock(b, ctx, owner));
    if (ctx.edit) out.push(insertPoint(owner, i + 1));
  });
  return out.join('\n');
}
const insertPoint = (owner, index) => `<div class="cms-insert" data-cms-insert="${esc(owner)}" data-cms-index="${index}" hidden><button type="button" aria-label="+">+</button></div>`;

function renderBlock(block, ctx, owner) {
  const def = types.get(block.type);
  if (!def) return '';
  const f = (path, kind = 'text') => ctx.edit ? ` data-cms-field="${esc(path)}" data-cms-kind="${kind}"` : '';
  let html;
  try { html = (ctx.theme?.blocks?.[block.type] || def.render)(block.data || {}, { ...ctx, f, block, h: helpers, t: ctx.t || ((x, ...a) => a.reduce((o, v) => o.replace('{}', v), x)) }); }
  catch (e) { html = ctx.edit ? `<div class="cms-error">Block "${esc(block.type)}" failed: ${esc(e.message)}</div>` : ''; }
  if (!ctx.edit) return html;
  return `<div class="cms-block${block.hidden ? ' cms-hidden' : ''}" data-cms-block="${esc(block.id)}" data-cms-type="${esc(block.type)}" data-cms-owner="${esc(owner)}" data-cms-label="${esc(def.label)}">${html}</div>`;
}

const helpers = {
  esc, sanitizeHtml, safeUrl,
  img(src, alt, attrs = '') { return src ? `<img src="${esc(safeUrl(src))}" alt="${esc(alt)}" loading="lazy" ${attrs}>` : ''; },
  money(cents, currency = 'EUR') { return new Intl.NumberFormat('nl-NL', { style: 'currency', currency }).format((cents || 0) / 100); },
  /**
   * A row of items (cards, products, packages) with a layout per screen size:
   * layout: grid | carousel | list (desktop) · mobile: stack | two | carousel | scroll · cols: items next to each other.
   * Carousels get arrows and dots from /site-assets/blocks.js.
   */
  collection(items, { cols = 3, layout = 'grid', mobile = 'stack', cls = 'cards', label = 'Items', autoplay = 0, t = (x) => x } = {}) {
    const n = cols === 'auto' || !cols ? 0 : Math.max(1, Math.min(6, Math.round(+cols) || 3));
    const lay = ['grid', 'carousel', 'list'].includes(layout) ? layout : 'grid';
    const mob = ['stack', 'two', 'carousel', 'scroll'].includes(mobile) ? mobile : 'stack';
    const slides = lay === 'carousel' || mob === 'carousel' || mob === 'scroll';
    const auto = Math.max(0, Math.min(30, +autoplay || 0));
    const list = `<div class="${esc(cls)} hw-coll lay-${lay} m-${mob}${n ? '' : ' cols-auto'}"${n ? ` style="--cols:${n}"` : ''}${slides ? ` data-carousel tabindex="0" role="region" aria-label="${esc(label)}"` : ''}${slides && auto ? ` data-autoplay="${auto}"` : ''}>${items.join('')}</div>`;
    if (!slides) return list;
    return `<div class="hw-carousel">${list}<div class="hw-car-nav" hidden><button type="button" class="hw-car-btn" data-car="prev" aria-label="${t('Previous')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button><div class="hw-car-dots" data-car-dots></div><button type="button" class="hw-car-btn" data-car="next" aria-label="${t('Next')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div></div>`;
  },
};
// Layout fields shared by blocks that show a row of items
const COLLECTION_FIELDS = (dflt = {}) => [
  { name: 'cols', type: 'select', label: 'Next to each other (desktop)', options: [['auto', 'Automatic'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6']], default: String(dflt.cols || 'auto') },
  { name: 'layout', type: 'select', label: 'Layout (desktop)', options: [['grid', 'Grid'], ['carousel', 'Carousel with arrows'], ['list', 'List (one per row)']], default: dflt.layout || 'grid' },
  { name: 'mobile', type: 'select', label: 'On phones', options: [['stack', 'Below each other'], ['two', 'Two next to each other'], ['carousel', 'Carousel (swipe, one at a time)'], ['scroll', 'Scroll sideways']], default: dflt.mobile || 'stack' },
  { name: 'autoplay', type: 'number', label: 'Carousel: next slide every … seconds (0 = off)', default: 0 },
];

module.exports = { register, get, list, normalize, create, renderList, renderBlock, helpers, newId, normData, COLLECTION_FIELDS };
