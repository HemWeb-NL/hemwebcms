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
    case 'text': case 'textarea': case 'select': case 'page': case 'fixed':
      return String(v ?? field.default ?? '').slice(0, field.max || 5000);
    case 'richtext': return sanitizeHtml(v ?? field.default ?? '');
    case 'image': return String(v ?? '').slice(0, 500);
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
const insertPoint = (owner, index) => `<div class="cms-insert" data-cms-insert="${esc(owner)}" data-cms-index="${index}" hidden><button type="button" aria-label="Add block">+</button></div>`;

function renderBlock(block, ctx, owner) {
  const def = types.get(block.type);
  if (!def) return '';
  const f = (path, kind = 'text') => ctx.edit ? ` data-cms-field="${esc(path)}" data-cms-kind="${kind}"` : '';
  let html;
  try { html = (ctx.theme?.blocks?.[block.type] || def.render)(block.data || {}, { ...ctx, f, block, h: helpers }); }
  catch (e) { html = ctx.edit ? `<div class="cms-error">Block "${esc(block.type)}" failed: ${esc(e.message)}</div>` : ''; }
  if (!ctx.edit) return html;
  return `<div class="cms-block${block.hidden ? ' cms-hidden' : ''}" data-cms-block="${esc(block.id)}" data-cms-type="${esc(block.type)}" data-cms-owner="${esc(owner)}" data-cms-label="${esc(def.label)}">${html}</div>`;
}

const helpers = {
  esc, sanitizeHtml, safeUrl,
  img(src, alt, attrs = '') { return src ? `<img src="${esc(safeUrl(src))}" alt="${esc(alt)}" loading="lazy" ${attrs}>` : ''; },
  money(cents, currency = 'EUR') { return new Intl.NumberFormat('nl-NL', { style: 'currency', currency }).format((cents || 0) / 100); },
};

module.exports = { register, get, list, normalize, create, renderList, renderBlock, helpers, newId, normData };
