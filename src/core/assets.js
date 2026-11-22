'use strict';
// Addresses of the CMS's own files for the website (/site-assets/…) with a fingerprint of the file:
// /site-assets/support.js?v=1.12.0-<10 hex>. The fingerprint changes whenever the file does (its size and time), so a
// browser never keeps an old copy under the same address (the chat widget once came without its styles for visitors
// whose browser still had the support.js before it loaded support.css itself: both had "?v=1.12.0"), and an address
// with a fingerprint may be cached for a year (app.js: longCache, immutable).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');

const known = new Map();
// a short fingerprint of one or more files ('' when none can be read)
function stamp(...files) {
  const parts = [];
  for (const f of files) { try { const st = fs.statSync(f); parts.push(`${f}|${st.size}|${Math.trunc(st.mtimeMs)}`); } catch { /* not there */ } }
  if (!parts.length) return '';
  const key = parts.join(';');
  if (!known.has(key)) known.set(key, crypto.createHash('sha1').update(key).digest('hex').slice(0, 10));
  return known.get(key);
}

// '/site-assets/<rel>?v=<version>-<fingerprint>'; with: other files under /site-assets whose changes should give a new
// address too (support.js loads support.css with its own query)
function siteAsset(rel, { with: also = [] } = {}) {
  const dir = path.join(config.PUBLIC_DIR, 'site'), clean = (r) => String(r).replace(/^\/+/, '');
  const s = stamp(...[rel, ...also].map((r) => path.join(dir, clean(r))));
  return `/site-assets/${clean(rel)}?v=${encodeURIComponent(config.CMS_VERSION)}${s ? '-' + s : ''}`;
}

module.exports = { stamp, siteAsset };
