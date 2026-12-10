'use strict';
// A version for a file under public/ (the first 12 hex characters of its SHA-1), for ?v= in its address (10 Dec 2026):
// browsers keep a versioned file for a year (app.js longCache) and fetch it again as soon as the file changes, so an
// update reaches every visitor at once. Files asked for without ?v= are checked with the server every time.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');

const cache = new Map();
function version(rel) {
  const p = path.join(config.PUBLIC_DIR, rel);
  try {
    const st = fs.statSync(p), key = `${p}:${st.mtimeMs}:${st.size}`;
    if (!cache.has(key)) cache.set(key, crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex').slice(0, 12));
    return cache.get(key);
  } catch { return ''; }
}
// url('/shop-assets/shop.js', 'shop/shop.js') → '/shop-assets/shop.js?v=3f2a…'
const url = (address, rel) => { const v = version(rel); return v ? `${address}?v=${v}` : address; };

module.exports = { version, url };
