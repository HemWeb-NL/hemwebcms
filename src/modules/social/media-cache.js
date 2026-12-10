'use strict';
/*
 * Pictures from the platforms (avatars of reviewers, video thumbnails, photos of posts) kept on this site, so a
 * visitor's browser never asks Facebook, Google or YouTube for them (no tracking, no broken links when a platform's
 * address expires).
 *
 *   url(remote)          → '/social-img/<hash>' (at once; the picture is fetched in the background or when asked)
 *   await fetchNow(remote) → the same, after the picture is stored (or '' when it could not be fetched)
 *   route(app)           → serves /social-img/<hash> (a year in the browser's cache)
 *
 * Only https pictures (JPEG, PNG, WebP, GIF, AVIF) of at most 6 MB.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../../core/config');

const DIR = () => path.join(config.DATA_DIR, 'social-img');
const TYPES = { 'image/jpeg': 1, 'image/png': 1, 'image/webp': 1, 'image/gif': 1, 'image/avif': 1 };
const MAX = 6 * 1024 * 1024;
const hash = (u) => crypto.createHash('sha256').update(u).digest('hex').slice(0, 32);
const pending = new Map();
let fetchImpl = (...a) => globalThis.fetch(...a);
const setFetch = (fn) => { fetchImpl = fn || ((...a) => globalThis.fetch(...a)); };

function remember(remote) {
  const h = hash(remote), d = DIR();
  fs.mkdirSync(d, { recursive: true });
  const src = path.join(d, h + '.src');
  if (!fs.existsSync(src)) fs.writeFileSync(src, remote);
  return h;
}
function url(remote) {
  remote = String(remote || '').trim();
  if (!/^https:\/\/[^\s"'<>]+$/i.test(remote)) return /^\/(uploads|social-img)\//.test(remote) ? remote : '';
  const h = remember(remote);
  if (!fs.existsSync(path.join(DIR(), h))) download(h).catch(() => {});
  return `/social-img/${h}`;
}
async function fetchNow(remote) {
  const u = url(remote);
  if (!u.startsWith('/social-img/')) return u;
  const h = u.split('/').pop();
  return (await download(h)) ? u : '';
}
function download(h) {
  const d = DIR(), file = path.join(d, h);
  if (fs.existsSync(file)) return Promise.resolve(true);
  if (pending.has(h)) return pending.get(h);
  const p = (async () => {
    let remote = '';
    try { remote = fs.readFileSync(path.join(d, h + '.src'), 'utf8'); } catch { return false; }
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 10000);
    try {
      const res = await fetchImpl(remote, { signal: ac.signal, redirect: 'follow', headers: { 'User-Agent': 'HemWeb-CMS (+https://hemweb.nl)', Accept: 'image/*' } });
      const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!res.ok || !TYPES[type]) return false;
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length || buf.length > MAX) return false;
      fs.writeFileSync(file + '.type', type);
      fs.writeFileSync(file + '.tmp', buf);
      fs.renameSync(file + '.tmp', file);
      return true;
    } catch { return false; } finally { clearTimeout(t); pending.delete(h); }
  })();
  pending.set(h, p);
  return p;
}
function route(app) {
  app.get('/social-img/:h', async (req, res) => {
    const h = String(req.params.h);
    if (!/^[a-f0-9]{32}$/.test(h)) return res.status(404).end();
    const file = path.join(DIR(), h);
    if (!fs.existsSync(file) && !(await download(h))) return res.status(404).end();
    let type = 'image/jpeg';
    try { type = fs.readFileSync(file + '.type', 'utf8'); } catch { /* jpeg */ }
    res.set({ 'Content-Type': TYPES[type] ? type : 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
    res.sendFile(file);
  });
}

module.exports = { url, fetchNow, route, setFetch, hash };
