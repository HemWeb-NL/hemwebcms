'use strict';
// Image processing for the media library (sharp / libvips):
//  - every uploaded image becomes a WebP (animated GIFs become animated WebPs);
//  - small images are enlarged (Lanczos 3 + light sharpening) to a minimum long edge, at most ×N;
//  - very large images are scaled down to a maximum long edge;
//  - the photo is turned upright (EXIF) and its metadata (camera, GPS) is removed;
//  - the original file is kept outside the public uploads folder, so it can be downloaded or used again.
// Existing images can be optimised later; references in all content are rewritten and the old address redirects.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../../core/db');
const config = require('../../core/config');

const SIGNATURES = [
  { mime: 'image/jpeg', ext: 'jpg', test: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/gif', ext: 'gif', test: b => b.subarray(0, 4).toString('ascii') === 'GIF8' },
  { mime: 'image/webp', ext: 'webp', test: b => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
  { mime: 'image/avif', ext: 'avif', test: b => b.subarray(4, 12).toString('ascii').startsWith('ftypavi') },
];
const signature = (buf) => (buf && buf.length > 12 ? SIGNATURES.find(s => s.test(buf)) : null) || null;

const ORIGINALS_DIR = path.join(config.DATA_DIR, 'media-originals');
const MAX_PIXELS = 100e6; // refuses decompression bombs (a 10 MB file that unpacks to gigabytes)

const DEFAULTS = { webp: true, quality: 82, min: 1600, factor: 2, max: 2560, keep_original: true };
const LIMITS = { quality: [40, 100], min: [0, 6000], factor: [1, 4], max: [320, 8000] };
function settings() {
  const s = { ...DEFAULTS, ...(db.getSetting('media_images', {}) || {}) };
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) s[k] = Math.min(hi, Math.max(lo, Number(s[k]) || 0));
  s.webp = s.webp !== false; s.keep_original = s.keep_original !== false;
  return s;
}
function saveSettings(b) {
  const cur = settings(), next = { ...cur };
  for (const k of ['webp', 'keep_original']) if (k in b) next[k] = !!b[k];
  for (const k of Object.keys(LIMITS)) if (k in b && Number.isFinite(Number(b[k]))) next[k] = Number(b[k]);
  db.setSetting('media_images', next);
  return settings();
}

let sharpLib;
function sharp() {
  if (sharpLib === undefined) {
    const load = () => { try { return require('sharp'); } catch (e) {
      // not installed with the CMS: the site's own (a site that is a project of its own may have it)
      try { return require('module').createRequire(require('path').join(require('../../core/config').ROOT, 'package.json'))('sharp'); } catch { throw e; }
    } };
    try { sharpLib = load(); sharpLib.cache(false); sharpLib.concurrency(Math.max(1, Math.min(4, require('os').cpus().length - 1))); }
    catch (e) { sharpLib = null; console.warn('[media] sharp could not be loaded, images are stored as uploaded:', e.message); }
  }
  return sharpLib;
}
const available = () => !!sharp();

// The size an image gets: [width, height, action]
function plan(w, h, s, animated) {
  const long = Math.max(w, h);
  if (long > s.max) { const f = s.max / long; return [Math.max(1, Math.round(w * f)), Math.max(1, Math.round(h * f)), 'downscaled']; }
  if (!animated && s.min > 0 && long < s.min && s.factor > 1) {
    const target = Math.min(s.min, Math.floor(long * s.factor));
    if (target > long) { const f = target / long; return [Math.round(w * f), Math.round(h * f), 'upscaled']; }
  }
  return [w, h, null];
}

// Process one image. Returns { buffer, ext, mime, width, height, action, from: { width, height } }.
async function processImage(buf, opts = {}) {
  const sig = signature(buf);
  if (!sig) throw Object.assign(new Error('Not a supported image (jpg, png, gif, webp, avif)'), { status: 400 });
  const s = { ...settings(), ...opts };
  const lib = sharp();
  if (!lib) return { buffer: buf, ext: sig.ext, mime: sig.mime, width: null, height: null, action: null, from: {} };
  const meta = await lib(buf, { limitInputPixels: MAX_PIXELS, failOn: 'none' }).metadata();
  const animated = (meta.pages || 1) > 1 && (sig.ext === 'gif' || sig.ext === 'webp');
  // the visible size (EXIF orientation 5–8 swaps width and height)
  let w = meta.width, h = animated ? (meta.pageHeight || meta.height) : meta.height;
  if (!animated && meta.orientation >= 5) [w, h] = [h, w];
  const [tw, th, action] = plan(w, h, s, animated);

  const toWebp = s.webp;
  if (!action && sig.ext === 'webp') return { buffer: buf, ext: 'webp', mime: 'image/webp', width: w, height: h, action: null, from: { width: w, height: h } };
  if (!action && !toWebp) return { buffer: buf, ext: sig.ext, mime: sig.mime, width: w, height: h, action: null, from: { width: w, height: h } };

  const base = () => {
    let p = lib(buf, { limitInputPixels: MAX_PIXELS, failOn: 'none', animated });
    if (!animated) p = p.rotate(); // upright by EXIF
    if (action) p = p.resize(tw, th, { fit: 'fill', kernel: 'lanczos3' });
    if (action === 'upscaled') p = p.sharpen({ sigma: 0.6 });
    return p; // metadata (EXIF/GPS) is not copied: sharp strips it unless asked
  };
  let out, ext = sig.ext, mime = sig.mime;
  if (toWebp || sig.ext === 'webp') {
    ext = 'webp'; mime = 'image/webp';
    out = await base().webp({ quality: s.quality, alphaQuality: 100, effort: 4, smartSubsample: true }).toBuffer();
    // graphics (PNG/GIF: logos, icons, screenshots) are often smaller and sharper lossless
    if (!animated && (sig.ext === 'png' || sig.ext === 'gif')) {
      const lossless = await base().webp({ lossless: true, effort: 4 }).toBuffer();
      if (lossless.length <= out.length * 1.1) out = lossless;
    }
  } else if (sig.ext === 'jpg') out = await base().jpeg({ quality: s.quality, mozjpeg: true }).toBuffer();
  else if (sig.ext === 'png') out = await base().png({ compressionLevel: 9 }).toBuffer();
  else if (sig.ext === 'gif') out = await base().gif().toBuffer();
  else out = await base().avif({ quality: Math.max(40, s.quality - 20) }).toBuffer();
  return { buffer: out, ext, mime, width: tw, height: th, action: action || 'converted', from: { width: w, height: h } };
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'image';
const uniqueName = (name, ext) => `${slug(path.parse(String(name)).name)}-${crypto.randomBytes(4).toString('hex')}.${ext}`;

function keepOriginal(buf, filename, ext) {
  fs.mkdirSync(ORIGINALS_DIR, { recursive: true });
  const name = path.parse(filename).name + '.' + ext;
  fs.writeFileSync(path.join(ORIGINALS_DIR, name), buf);
  return name;
}

// A new upload: process, store, record. Returns the media row as the API shows it.
async function store(buf, originalName, userId) {
  const sig = signature(buf);
  if (!sig) throw Object.assign(new Error('Not a supported image (jpg, png, gif, webp, avif)'), { status: 400 });
  const s = settings();
  let r;
  try { r = await processImage(buf, s); }
  catch (e) { throw Object.assign(new Error(/pixel limit/i.test(e.message) ? 'The image is too large (more than 100 megapixels)' : 'The image could not be read'), { status: 400 }); }
  const filename = uniqueName(originalName || 'image', r.ext);
  const changed = r.buffer !== buf;
  fs.writeFileSync(path.join(config.UPLOAD_DIR, filename), r.buffer);
  const orig = changed && s.keep_original ? keepOriginal(buf, filename, sig.ext) : null;
  const ins = db.get().prepare(`INSERT INTO media (filename, original, mime, size, alt, uploaded_by, width, height, original_file, original_mime, original_size, original_width, original_height, processed)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(filename, String(originalName || filename).slice(0, 200), r.mime, r.buffer.length, '', userId || null,
    r.width, r.height, orig, changed ? sig.mime : null, changed ? buf.length : null, r.from.width || null, r.from.height || null, r.action || (sharp() ? 'kept' : null));
  return row(db.get().prepare('SELECT * FROM media WHERE id = ?').get(ins.lastInsertRowid));
}

const row = (m) => m && ({ ...m, url: '/uploads/' + m.filename, has_original: !!m.original_file });
const originalPath = (m) => m && m.original_file ? path.join(ORIGINALS_DIR, path.basename(m.original_file)) : null;

// ---------- existing images ----------
// Images not processed yet (uploaded before this version, or by an older CMS). SVGs are vector and stay as they are.
const pending = () => db.get().prepare("SELECT * FROM media WHERE processed IS NULL AND (mime IS NULL OR mime <> 'image/svg+xml') ORDER BY id").all();

// Rewrite '/uploads/<old>' to '/uploads/<new>' in every text column of every table (pages, revisions, blocks, products, settings …)
function rewriteReferences(oldName, newName) {
  const d = db.get(), from = '/uploads/' + oldName, to = '/uploads/' + newName;
  let n = 0;
  const tables = d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('media', '_migrations', 'meta')").all().map(t => t.name);
  for (const t of tables) {
    const cols = d.prepare(`PRAGMA table_info("${t.replace(/"/g, '""')}")`).all().filter(c => !c.type || /TEXT|CHAR|CLOB|JSON/i.test(c.type)).map(c => c.name);
    for (const c of cols) {
      const q = `"${c.replace(/"/g, '""')}"`;
      n += d.prepare(`UPDATE "${t.replace(/"/g, '""')}" SET ${q} = REPLACE(${q}, ?, ?) WHERE instr(${q}, ?) > 0`).run(from, to, from).changes;
    }
  }
  // and in the content of modules with their own database (module.media.rewrite)
  for (const m of hooks()) if (typeof m.media.rewrite === 'function') { try { n += Number(m.media.rewrite(from, to)) || 0; } catch (e) { console.warn(`[media] ${m.id}: ${e.message}`); } }
  return n;
}

// ---------- one library for the whole site: what modules add to it ----------
// module.media = {
//   builtIn()         the images that belong to the site's own files (read-only): [{ url, name, width?, height? }]
//   usedIn(url)       where an image is used in the module's own content: [label, …]
//   rewrite(from, to) an image got a new address: replace it in the module's content; returns how many places
// }
const hooks = () => { try { return require('../../core/modules').list().filter((m) => m.media && typeof m.media === 'object'); } catch { return []; } };

/** The images of the site's own files, from the modules (read-only in the library). */
function builtIn() {
  const out = [];
  for (const m of hooks()) if (typeof m.media.builtIn === 'function') {
    try { for (const x of m.media.builtIn() || []) if (x && x.url) out.push({ url: x.url, name: x.name || path.basename(x.url), width: x.width || null, height: x.height || null, module: m.name || m.id }); }
    catch (e) { console.warn(`[media] ${m.id}: ${e.message}`); }
  }
  return out;
}

/** Where an image is used: the CMS's content (every text column) and the modules' (module.media.usedIn). */
function usage(m) {
  const d = db.get(), url = '/uploads/' + m.filename, out = [];
  const tables = d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('media', '_migrations', 'meta', 'revisions', 'audit_log', 'security_log', 'test_runs', 'notifications', 'sessions')").all().map(t => t.name);
  for (const t of tables) {
    const cols = d.prepare(`PRAGMA table_info("${t.replace(/"/g, '""')}")`).all().filter(c => !c.type || /TEXT|CHAR|CLOB|JSON/i.test(c.type)).map(c => `instr("${c.name.replace(/"/g, '""')}", ?) > 0`);
    if (!cols.length) continue;
    const n = d.prepare(`SELECT COUNT(*) n FROM "${t.replace(/"/g, '""')}" WHERE ${cols.join(' OR ')}`).get(...cols.map(() => url)).n;
    if (n) out.push(`${t} (${n})`);
  }
  for (const h of hooks()) if (typeof h.media.usedIn === 'function') { try { out.push(...[].concat(h.media.usedIn(url) || [])); } catch (e) { console.warn(`[media] ${h.id}: ${e.message}`); } }
  return out;
}

/**
 * An image a module already had (its own library before it ran in the CMS) into the library: the file is copied into
 * the library's folder when it is not there yet (same name, so its address stays the same), and recorded once.
 * Returns the row, or null when the file is missing.
 */
function adopt(x, fromDir) {
  const d = db.get(), filename = path.basename(String(x.filename || ''));
  if (!filename) return null;
  const have = d.prepare('SELECT * FROM media WHERE filename = ?').get(filename);
  if (have) return row(have);
  const target = path.join(config.UPLOAD_DIR, filename);
  if (!fs.existsSync(target)) {
    const src = fromDir && path.join(fromDir, filename);
    if (!src || !fs.existsSync(src)) return null;
    fs.copyFileSync(src, target);
  }
  const ext = path.extname(filename).toLowerCase();
  const mime = x.mime || { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.avif': 'image/avif', '.svg': 'image/svg+xml' }[ext] || null;
  const size = x.size || fs.statSync(target).size;
  // a WebP is as the library makes them; others can be optimised later (their address is rewritten everywhere)
  const processed = mime === 'image/svg+xml' ? 'vector' : mime === 'image/webp' ? 'kept' : null;
  d.prepare(`INSERT INTO media (filename, original, mime, size, alt, uploaded_by, width, height, processed, created_at) VALUES (?,?,?,?,?,?,?,?,?,COALESCE(?, datetime('now')))`)
    .run(filename, String(x.original || filename).slice(0, 200), mime, size, String(x.alt || '').slice(0, 300), null, x.width || null, x.height || null, processed, x.created_at || null);
  return row(d.prepare('SELECT * FROM media WHERE filename = ?').get(filename));
}

async function optimiseOne(m, s = settings()) {
  const file = path.join(config.UPLOAD_DIR, path.basename(m.filename));
  if (!fs.existsSync(file)) { db.get().prepare("UPDATE media SET processed = 'missing' WHERE id = ?").run(m.id); return { id: m.id, skipped: 'missing' }; }
  const buf = fs.readFileSync(file);
  const sig = signature(buf);
  if (!sig) { db.get().prepare("UPDATE media SET processed = 'unsupported' WHERE id = ?").run(m.id); return { id: m.id, skipped: 'unsupported' }; }
  const r = await processImage(buf, s);
  if (r.buffer === buf) {
    db.get().prepare("UPDATE media SET processed = 'kept', width = ?, height = ?, original_width = ?, original_height = ? WHERE id = ?").run(r.width, r.height, r.from.width || null, r.from.height || null, m.id);
    return { id: m.id, kept: true };
  }
  let filename = r.ext === sig.ext ? m.filename : path.parse(m.filename).name + '.' + r.ext;
  if (filename !== m.filename && fs.existsSync(path.join(config.UPLOAD_DIR, filename))) filename = uniqueName(m.original || m.filename, r.ext);
  const target = path.join(config.UPLOAD_DIR, filename);
  const orig = s.keep_original ? keepOriginal(buf, m.filename, sig.ext) : null;
  fs.writeFileSync(target + '.tmp', r.buffer);
  fs.renameSync(target + '.tmp', target);
  const d = db.get();
  let refs = 0;
  d.transaction(() => {
    d.prepare('UPDATE media SET filename = ?, mime = ?, size = ?, width = ?, height = ?, original_file = ?, original_mime = ?, original_size = ?, original_width = ?, original_height = ?, processed = ?, legacy = ? WHERE id = ?')
      .run(filename, r.mime, r.buffer.length, r.width, r.height, orig, sig.mime, buf.length, r.from.width || null, r.from.height || null, r.action, filename !== m.filename ? m.filename : m.legacy || null, m.id);
    if (filename !== m.filename) refs = rewriteReferences(m.filename, filename);
  })();
  if (filename !== m.filename) fs.rmSync(file, { force: true }); // the old address redirects to the new file
  return { id: m.id, from: m.filename, to: filename, before: buf.length, after: r.buffer.length, action: r.action, references: refs };
}

const job = { running: false, done: 0, total: 0, saved: 0, errors: [], started: null, finished: null, by: null };
function status() { return { available: available(), pending: pending().length, job: { ...job, errors: job.errors.slice(-20) } }; }
function optimiseAll(user, onDone) {
  if (!available()) throw Object.assign(new Error('Image processing is not available on this server (sharp could not be loaded)'), { status: 503 });
  if (job.running) throw Object.assign(new Error('Images are already being optimised'), { status: 409 });
  const list = pending();
  Object.assign(job, { running: true, done: 0, total: list.length, saved: 0, errors: [], started: new Date().toISOString(), finished: null, by: user ? user.username : null });
  (async () => {
    const s = settings();
    for (const m of list) {
      try { const r = await optimiseOne(m, s); if (r.before) job.saved += r.before - r.after; }
      catch (e) { job.errors.push({ id: m.id, name: m.original || m.filename, error: e.message }); }
      job.done++;
    }
    job.running = false; job.finished = new Date().toISOString();
    if (onDone) try { onDone({ ...job }); } catch { /* the notification is not essential */ }
  })();
  return status();
}

// an e-mail friendly copy of a WebP (JPEG, or PNG when it is transparent), at most 1200 px wide; made once, then cached
const EMAIL_DIR = path.join(config.DATA_DIR, 'media-email');
async function emailCopy(stem) {
  if (!/^[a-z0-9-]{1,80}$/i.test(stem)) return null;
  const src = path.join(config.UPLOAD_DIR, stem + '.webp');
  if (!fs.existsSync(src)) return null;
  for (const ext of ['jpg', 'png']) {
    const f = path.join(EMAIL_DIR, stem + '.' + ext);
    if (fs.existsSync(f) && fs.statSync(f).mtimeMs >= fs.statSync(src).mtimeMs) return { file: f, type: ext === 'jpg' ? 'image/jpeg' : 'image/png' };
  }
  const lib = sharp();
  if (!lib) return { file: src, type: 'image/webp' };
  const meta = await lib(src, { failOn: 'none' }).metadata();
  const p = lib(src, { failOn: 'none' }).resize({ width: 1200, withoutEnlargement: true });
  fs.mkdirSync(EMAIL_DIR, { recursive: true });
  const alpha = meta.hasAlpha, f = path.join(EMAIL_DIR, stem + (alpha ? '.png' : '.jpg'));
  await (alpha ? p.png({ compressionLevel: 9 }) : p.flatten({ background: '#ffffff' }).jpeg({ quality: 85, mozjpeg: true })).toFile(f + '.tmp');
  fs.renameSync(f + '.tmp', f);
  return { file: f, type: alpha ? 'image/png' : 'image/jpeg' };
}

module.exports = { builtIn, usage, adopt, emailCopy, EMAIL_DIR, SIGNATURES, signature, settings, saveSettings, available, process: processImage, store, row, originalPath, pending, rewriteReferences, optimiseOne, optimiseAll, status, plan, ORIGINALS_DIR, MAX_PIXELS, DEFAULTS };
