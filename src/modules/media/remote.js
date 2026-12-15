'use strict';
// Images from the internet into the media library: supplier product photos (dropshipping), free stock photos and an
// image address the owner or the AI gives. Only public http(s) addresses (never this server or its network: the
// crawler's check), only real images (checked by their bytes, not the name), at most 25 MB, redirects followed by hand
// so every hop is checked. The image goes through the library like an upload (WebP, resized) and keeps its credit,
// licence and source when the media table has those columns (module "stock").
const fs = require('fs');
const path = require('path');
const db = require('../../core/db');
const config = require('../../core/config');
const images = require('./images');
const { _publicUrl: publicUrl } = require('../tests/crawler');

const MAX = 25 * 1024 * 1024;
const UA = () => `HemwebCMS/${config.CMS_VERSION} (+media import)`;
const err = (status, message) => Object.assign(new Error(message), { status });

async function fetchImage(url, { max = MAX, hops = 4 } = {}) {
  let u = String(url || '').trim();
  for (let i = 0; i <= hops; i++) {
    const testing = process.env.NODE_ENV === 'test' && process.env.HEMWEB_TEST_PRIVATE_FETCH === '1';
    if (!testing && !(await publicUrl(u))) throw err(400, 'Only public http(s) addresses on the internet can be imported');
    let r;
    try { r = await fetch(u, { redirect: 'manual', headers: { 'User-Agent': UA(), Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8' }, signal: AbortSignal.timeout(30000) }); }
    catch (e) { throw err(502, `The image could not be fetched (${(e.cause && e.cause.code) || e.message})`); }
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u).toString(); continue; }
    if (!r.ok) throw err(502, `The image address answered ${r.status}`);
    if (+r.headers.get('content-length') > max) throw err(400, 'The image is larger than 25 MB');
    const chunks = []; let size = 0;
    for await (const c of r.body) { size += c.length; if (size > max) throw err(400, 'The image is larger than 25 MB'); chunks.push(c); }
    const buf = Buffer.concat(chunks);
    if (!images.signature(buf)) throw err(400, 'That address is not a jpg, png, gif, webp or avif image');
    return { buffer: buf, url: u };
  }
  throw err(400, 'Too many redirects');
}

const hasCol = (name) => { try { return db.get().prepare('PRAGMA table_info(media)').all().some((c) => c.name === name); } catch { return false; } };
const fileName = (url, name) => {
  if (name) return String(name).slice(0, 120);
  try { return decodeURIComponent(path.basename(new URL(url).pathname)).replace(/\.[a-z0-9]+$/i, '').slice(0, 80) || 'image'; } catch { return 'image'; }
};

// → the media row ({ id, url, … })
async function importImage(url, { name, alt = '', credit = '', license = '', source = '', userId = null } = {}) {
  const { buffer, url: finalUrl } = await fetchImage(url);
  const m = await images.store(buffer, fileName(finalUrl, name), userId);
  const sets = [], vals = [];
  if (alt) { sets.push('alt = ?'); vals.push(String(alt).slice(0, 300)); }
  if (hasCol('credit')) { sets.push('credit = ?', 'license = ?', 'source_url = ?'); vals.push(String(credit).slice(0, 300), String(license).slice(0, 120), String(source || url).slice(0, 500)); }
  if (sets.length) db.get().prepare(`UPDATE media SET ${sets.join(', ')} WHERE id = ?`).run(...vals, m.id);
  return { ...m, alt: alt || m.alt, credit, license, source_url: source || url };
}

// the first image that imports of a list (supplier photos can be gone); null when none does
async function importFirst(urls, opts) {
  for (const u of urls) { try { return await importImage(u, opts); } catch { /* the next one */ } }
  return null;
}

// an image imported from this address before (media.source_url, when the table has it) whose file is still there: its
// media row, so importing a supplier's product again does not fill the library with copies (10 Dec 2026); else null
function bySource(url) {
  const u = String(url || '').slice(0, 500);
  if (!u || !hasCol('source_url')) return null;
  for (const m of db.get().prepare('SELECT * FROM media WHERE source_url = ? ORDER BY id DESC LIMIT 5').all(u)) {
    if (m.filename && fs.existsSync(path.join(config.UPLOAD_DIR, path.basename(m.filename)))) return images.row(m);
  }
  return null;
}
// the image from the library when it came from this address before, else imported now
async function importOnce(url, opts = {}) { return bySource(opts.source || url) || importImage(url, opts); }

module.exports = { fetchImage, importImage, importFirst, bySource, importOnce, hasCol };
