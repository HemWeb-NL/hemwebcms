'use strict';
/*
 * Post sources (SOURCES.md): things to post that modules offer (practice questions, products, …) with images they make
 * themselves. Used by the composer ("Start from …", features/posts.js) and by automatic posting (features/automatic.js).
 *
 *   all() / get(id)               the sources of the enabled modules (module.socialSources: an array or a function), checked
 *   readFilters(src, values)      the values of its filters (from a form: f_<name>, or an object), checked against its fields
 *   formats(platforms)            the image formats the platforms need: 'tall' (9:16) for connectors with limits.format
 *                                 'tall' (TikTok, stories), 'feed' (4:5) for the others
 *   make(src, item, { filters, platforms })   render() → { vars, link, alt, title, images, images_tall } with the images
 *                                 stored as JPEG under the media library: /uploads/social/<source>-<item>-<random>-<n>.jpg
 *   preview(src, item, …)         the same without storing (small JPEG buffers, for the schedules' preview)
 *   caption(src, filters) / fill(template, vars)   the default text, and a text with its {placeholders} filled in
 *   posted(sourceId)              Map(item → last time posted, ms) from the posts (also those made elsewhere, history.record)
 *   cleanup()                     removes the images older than 30 days that no draft, waiting or failed post needs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../../core/db');
const config = require('../../core/config');
const connect = require('./connect');

const err = (status, message) => Object.assign(new Error(message), { status });
const DIR = () => path.join(config.UPLOAD_DIR, 'social');
const URL_PREFIX = '/uploads/social/';
const KEEP_DAYS = 30;
const MAX_IMAGES = 10;
const MAX_BYTES = 15 * 1024 * 1024;
const FIELD_TYPES = ['select', 'checks', 'checkbox', 'text', 'number'];
const TIMEOUT = () => (process.env.NODE_ENV === 'test' && +process.env.HEMWEB_SOCIAL_SOURCE_TIMEOUT_MS) || 60e3;

// ---------------------------------------------------------------- the registry
const warned = new Set();
const warn = (key, msg) => { if (!warned.has(key)) { warned.add(key); console.error(`[social] sources: ${msg}`); } };
const opts = (o) => (Array.isArray(o) ? o : []).map((x) => (Array.isArray(x) ? [String(x[0]), String(x[1] ?? x[0])] : x && typeof x === 'object' ? [String(x.value), String(x.label ?? x.value)] : [String(x), String(x)]));
function checkSource(s, mod) {
  if (!s || typeof s !== 'object') return null;
  if (!/^[a-z0-9-]{1,60}$/.test(String(s.id || ''))) { warn(`${mod.id}:${s.id}`, `${mod.id}: a source needs an id of a-z, 0-9 and -`); return null; }
  if (typeof s.list !== 'function' || typeof s.render !== 'function') { warn(`${mod.id}:${s.id}`, `${mod.id}: the source ${s.id} needs list() and render()`); return null; }
  const filters = (Array.isArray(s.filters) ? s.filters : []).filter((f) => f && /^[A-Za-z0-9_]{1,40}$/.test(String(f.name || '')) && FIELD_TYPES.includes(f.type || 'text'))
    .map((f) => ({ ...f, type: f.type || 'text', label: String(f.label || f.name), options: opts(f.options) }));
  const placeholders = s.placeholders && typeof s.placeholders === 'object' ? Object.fromEntries(Object.entries(s.placeholders).filter(([k]) => /^[A-Za-z0-9_]{1,40}$/.test(k)).map(([k, v]) => [k, String(v || k)])) : {};
  // i18n: { nl: { English: Dutch } } for its name, description, filters and placeholders (a site module has no nl.json)
  const i18n = {};
  for (const [l, d] of Object.entries(s.i18n && typeof s.i18n === 'object' ? s.i18n : {})) if (d && typeof d === 'object') i18n[l] = Object.fromEntries(Object.entries(d).filter(([k, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => [String(k), v]));
  return { ...s, id: String(s.id), module: mod.id, name: String(s.name || s.id), description: String(s.description || ''), icon: String(s.icon || ''), filters, placeholders, i18n, canPick: typeof s.pick === 'function' };
}
function all() {
  let modules;
  try { modules = require('../../core/modules'); } catch { return []; }
  const out = [], seen = new Set();
  for (const m of modules.list()) {
    if (!m.socialSources || !modules.isEnabled(m.id)) continue;
    let list = m.socialSources;
    try { if (typeof list === 'function') list = list(); } catch (e) { warn(`${m.id}:fn`, `${m.id}: ${e.message}`); continue; }
    for (const s of Array.isArray(list) ? list : []) {
      const c = checkSource(s, m);
      if (!c) continue;
      if (seen.has(c.id)) { warn(`dup:${c.id}`, `two sources are called ${c.id}; the second (${m.id}) is left out`); continue; }
      seen.add(c.id);
      out.push(c);
    }
  }
  return out;
}
const get = (id) => all().find((s) => s.id === String(id || '')) || null;
// the sources' own words in a language (English → it), all sources together; kept 30 seconds
let dicts = { at: 0, map: {} };
function dictionary(lang) {
  if (Date.now() - dicts.at > 30e3) {
    const map = {};
    for (const src of all()) for (const [l, d] of Object.entries(src.i18n)) map[l] = { ...(map[l] || {}), ...d };
    dicts = { at: Date.now(), map };
  }
  return dicts.map[lang] || {};
}

// a call into a module, with a time limit
function call(what, fn) {
  let t;
  return Promise.race([Promise.resolve().then(fn), new Promise((_, rej) => { t = setTimeout(() => rej(err(504, `${what} took too long`)), TIMEOUT()); t.unref && t.unref(); })]).finally(() => clearTimeout(t));
}

// ---------------------------------------------------------------- filters
const defaults = (src) => Object.fromEntries(src.filters.map((f) => [f.name, f.default !== undefined ? f.default : f.type === 'checks' ? [] : f.type === 'checkbox' ? false : f.type === 'select' ? (f.options[0] || [''])[0] : '']));
// values: { lang: 'nl' } or a form body { f_lang: 'nl' } (prefix 'f_'); anything not allowed falls back to the default
function readFilters(src, values = {}, prefix = '') {
  const out = defaults(src);
  values = values || {};
  // a form that showed every filter (it sends f__sent): a box left unticked means "no", not "the default"
  const complete = !!prefix && !!values[prefix + '_sent'];
  for (const f of src.filters) {
    const key = prefix + f.name;
    const v = values[key];
    if (!Object.prototype.hasOwnProperty.call(values, key) || v === undefined) {
      if (complete && f.type === 'checkbox') out[f.name] = false;
      if (complete && f.type === 'checks') out[f.name] = [];
      continue;
    }
    if (f.type === 'checkbox') out[f.name] = [true, 'true', 'on', '1', 1, 'yes'].includes(Array.isArray(v) ? v[v.length - 1] : v);
    else if (f.type === 'select') { const s = String(Array.isArray(v) ? v[0] : v ?? ''); if (f.options.some((o) => o[0] === s)) out[f.name] = s; }
    else if (f.type === 'checks') { const list = (Array.isArray(v) ? v : String(v ?? '').split(',')).map(String).filter(Boolean); out[f.name] = f.options.length ? list.filter((x) => f.options.some((o) => o[0] === x)) : list.slice(0, 50); }
    else if (f.type === 'number') { const n = Number(v); if (v !== '' && Number.isFinite(n)) out[f.name] = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, n)); }
    else out[f.name] = String(v ?? '').slice(0, f.max || 500);
  }
  return out;
}
// filters as hidden fields / an address (f_<name>)
function filterParams(src, filters) {
  const q = [];
  for (const f of src.filters) {
    const v = (filters || {})[f.name];
    if (f.type === 'checks') for (const x of Array.isArray(v) ? v : []) q.push(['f_' + f.name, x]);
    else if (f.type === 'checkbox') q.push(['f_' + f.name, v ? '1' : '0']);
    else if (v !== undefined && v !== null) q.push(['f_' + f.name, String(v)]);
  }
  return q;
}

// ---------------------------------------------------------------- text
function caption(src, filters) {
  try { const c = typeof src.caption === 'function' ? src.caption(filters || defaults(src)) : src.caption; if (typeof c === 'string' && c.trim()) return c; }
  catch (e) { warn(`${src.id}:caption`, `${src.id}: caption(): ${e.message}`); }
  return Object.keys(src.placeholders).map((k) => `{${k}}`).join('\n\n') || '';
}
// {name} → its value; names the source does not know stay as they are
function fill(template, vars = {}) {
  return String(template || '').replace(/\{([A-Za-z0-9_]{1,40})\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) && vars[k] !== null && vars[k] !== undefined ? String(vars[k]) : m))
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------------------------------------------------------------- images
const formatOf = (def) => ((def && def.limits && def.limits.format) === 'tall' ? 'tall' : 'feed');
function formats(platforms) {
  const out = new Set();
  for (const id of platforms || []) out.add(formatOf(connect.get(id)));
  return out.size ? [...out] : ['feed'];
}
const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
async function toJpeg(b, width) {
  if (!Buffer.isBuffer(b) && !(b instanceof Uint8Array)) throw err(500, 'An image of the source is not a Buffer');
  b = Buffer.from(b);
  if (b.length > MAX_BYTES) throw err(413, 'An image of the source is too large');
  if (isJpeg(b) && !width) return b;
  const sharp = require('sharp');
  let img = sharp(b, { limitInputPixels: 80e6 }).rotate();
  if (width) img = img.resize({ width, withoutEnlargement: true });
  return img.flatten({ background: '#ffffff' }).jpeg({ quality: width ? 75 : 88, mozjpeg: true }).toBuffer();
}
const safe = (s, n) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, n) || 'item';

// render() and its answer checked; images per format as JPEG buffers (one format given: used for both)
async function rendered(src, item, { filters, platforms } = {}) {
  const f = filters || defaults(src);
  const want = formats(platforms && platforms.length ? platforms : connect.withCapability('publish').map((d) => d.id));
  const r = await call(`${src.name}: making the post`, () => src.render(item, { filters: f, formats: want }));
  if (!r || typeof r !== 'object') throw err(500, `${src.name} made nothing for this item`);
  const imgs = r.images || {};
  const pick = (k) => (Array.isArray(imgs[k]) ? imgs[k] : imgs[k] ? [imgs[k]] : []).slice(0, MAX_IMAGES);
  let feed = pick('feed'), tall = pick('tall');
  if (!feed.length) feed = tall;
  const vars = r.vars && typeof r.vars === 'object' ? Object.fromEntries(Object.entries(r.vars).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)])) : {};
  const link = /^(https?:\/\/[^\s"'<>]+|\/[^\s"'<>]*)$/i.test(String(r.link || '')) ? String(r.link).slice(0, 1000) : '';
  const title = String(r.title || Object.entries(vars).find(([k, v]) => v && !/^https?:/.test(v) && k !== 'link')?.[1] || r.alt || item).replace(/\s+/g, ' ').trim().slice(0, 200);
  return { vars, link, alt: String(r.alt || '').slice(0, 1000), title, feed, tall: tall.length && tall !== feed && want.includes('tall') ? tall : [] };
}

// the post's images stored in the media library's folder
async function make(src, item, opts = {}) {
  const r = await rendered(src, item, opts);
  fs.mkdirSync(DIR(), { recursive: true });
  const store = async (list) => {
    const rand = crypto.randomBytes(4).toString('hex'), out = [];
    for (let i = 0; i < list.length; i++) {
      const name = `${safe(src.id, 40)}-${safe(item, 40)}-${rand}-${i + 1}.jpg`;
      await fs.promises.writeFile(path.join(DIR(), name), await toJpeg(list[i]));
      out.push(URL_PREFIX + name);
    }
    return out;
  };
  return { vars: r.vars, link: r.link, alt: r.alt, title: r.title, images: await store(r.feed), images_tall: await store(r.tall) };
}
// without storing: small JPEGs to show
async function preview(src, item, opts = {}) {
  const r = await rendered(src, item, opts);
  const small = async (list) => { const out = []; for (const b of list) out.push(await toJpeg(b, 480)); return out; };
  return { vars: r.vars, link: r.link, alt: r.alt, title: r.title, images: await small(r.feed), images_tall: await small(r.tall) };
}

// ---------------------------------------------------------------- the picker and history
async function listItems(src, { query = '', filters, limit = 12, offset = 0 } = {}) {
  const r = await call(`${src.name}: the list`, () => src.list({ query: String(query || '').slice(0, 200), filters: filters || defaults(src), limit, offset }));
  const items = (r && Array.isArray(r.items) ? r.items : []).slice(0, limit).map((x) => ({
    id: String(x.id ?? ''), title: String(x.title || x.id || '').slice(0, 300), subtitle: String(x.subtitle || '').slice(0, 300),
    thumb: /^(https:\/\/[^\s"'<>]+|\/[^\s"'<>/][^\s"'<>]*)$/i.test(String(x.thumb || '')) ? String(x.thumb) : '',
  })).filter((x) => x.id);
  return { items, total: Number.isFinite(+(r && r.total)) ? +r.total : items.length };
}
async function pick(src, filters) {
  if (!src.canPick) throw err(400, `${src.name} cannot pick an item by itself`);
  const id = await call(`${src.name}: choosing an item`, () => src.pick({ filters: filters || defaults(src), posted: posted(src.id) }));
  return id === null || id === undefined || id === '' ? null : String(id);
}
const msOf = (s) => Date.parse(String(s || '').replace(' ', 'T') + 'Z');
function posted(sourceId) {
  const map = new Map();
  let rows = [];
  try {
    rows = db.get().prepare(`SELECT p.source_item AS item, MAX(COALESCE(t.published_at, p.publish_at, p.created_at)) AS at FROM social_posts p
      LEFT JOIN social_post_targets t ON t.post_id = p.id AND t.status = 'done'
      WHERE p.from_source = ? AND p.source_item <> '' AND p.status IN ('done', 'partly', 'publishing', 'scheduled') GROUP BY p.source_item`).all(String(sourceId));
  } catch { return map; }
  for (const r of rows) { const ms = msOf(r.at); if (!Number.isNaN(ms)) map.set(String(r.item), ms); }
  return map;
}

// ---------------------------------------------------------------- tidying up
function cleanup(now = Date.now()) {
  let files = [];
  try { files = fs.readdirSync(DIR()); } catch { return 0; }
  const needed = new Set();
  try {
    for (const r of db.get().prepare("SELECT images, images_tall FROM social_posts WHERE status IN ('draft', 'scheduled', 'publishing', 'failed', 'partly')").all()) {
      for (const u of [...(db.json.parse(r.images, []) || []), ...(db.json.parse(r.images_tall, []) || [])]) if (String(u).startsWith(URL_PREFIX)) needed.add(path.basename(String(u)));
    }
  } catch { return 0; }
  let n = 0;
  for (const f of files) {
    const p = path.join(DIR(), f);
    try { const st = fs.statSync(p); if (st.isFile() && st.mtimeMs < now - KEEP_DAYS * 864e5 && !needed.has(f)) { fs.unlinkSync(p); n++; } } catch { /* gone already */ }
  }
  return n;
}
// an image this module stored (/uploads/social/<name>.jpg) that is still there
const isOwnImage = (u) => { const m = /^\/uploads\/social\/([\w.\-]+\.jpg)$/.exec(String(u || '')); return !!m && fs.existsSync(path.join(DIR(), m[1])); };

module.exports = { all, get, dictionary, defaults, readFilters, filterParams, caption, fill, formats, formatOf, make, preview, listItems, pick, posted, cleanup, isOwnImage, DIR, URL_PREFIX, KEEP_DAYS };
