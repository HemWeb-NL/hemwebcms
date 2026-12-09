'use strict';
// Coin logos for the crypto payments (payments/kraken.js), at /coin-icons/<symbol>: every coin gets its own logo.
//   1. the bundled ones (public/shop/coins/<symbol>.svg: CC0 cryptocurrency-icons, Pepecoin's own);
//   2. otherwise the coin's logo from CoinGecko's public list of coins (by symbol; of coins sharing a symbol, the one
//      with the largest market value), fetched once and kept in DATA_DIR/coin-icons/ (PNG, JPEG or WebP only, at most
//      300 KB, only from CoinGecko's own image hosts);
//   3. otherwise a badge with the symbol.
// hemweb.nl serves them for every site (HEMWEB_COIN_ICONS); every site has the same route as its fallback.
// HEMWEB_COINGECKO_API: another address for CoinGecko's API (tests).
const fs = require('fs');
const path = require('path');
const config = require('../../../core/config');

const BUNDLED = new Set(require('./coin-icons'));
const DIR = () => path.join(config.DATA_DIR, 'coin-icons');
const API = () => (process.env.HEMWEB_COINGECKO_API || 'https://api.coingecko.com').replace(/\/$/, '');
const IMAGE_HOSTS = /^https:\/\/(assets\.coingecko\.com|coin-images\.coingecko\.com)\//;
// images only from CoinGecko's own hosts (or, in tests, from the stand-in API)
const okImage = (url) => (process.env.HEMWEB_COINGECKO_API ? String(url).startsWith(API() + '/') : IMAGE_HOSTS.test(url));
const TYPES = [[/^\x89PNG/, 'image/png', 'png'], [/^\xff\xd8\xff/, 'image/jpeg', 'jpg'], [/^RIFF....WEBP/s, 'image/webp', 'webp']];
const DAY = 864e5;

function badge(symbol) {
  const sym = String(symbol || '?').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || '?';
  let h = 0; for (const ch of sym) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="hsl(${h},55%,45%)"/><text x="16" y="16" dy=".35em" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="${sym.length > 3 ? 8 : sym.length > 2 ? 10 : 13}" fill="#fff">${sym}</text></svg>`;
}

// CoinGecko's coins by symbol (the largest first), kept a day
let index = null, indexing = null;
async function lookup(symbol) {
  const file = path.join(DIR(), 'index.json');
  if (!index) { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (Date.now() - j.at < DAY) index = j; } catch { /* none yet */ } }
  if (!index || Date.now() - index.at > DAY) {
    indexing = indexing || (async () => {
      const map = {};
      for (let page = 1; page <= 4; page++) {
        const r = await fetch(`${API()}/api/v3/coins/markets?vs_currency=eur&order=market_cap_desc&per_page=250&page=${page}`, { headers: { Accept: 'application/json', 'User-Agent': `HemwebCMS/${config.CMS_VERSION}` }, signal: AbortSignal.timeout(15000) });
        if (!r.ok) break;
        const list = await r.json();
        if (!Array.isArray(list) || !list.length) break;
        for (const c of list) { const s = String(c.symbol || '').toLowerCase(); if (s && c.image && !map[s]) map[s] = c.image; }
      }
      index = { at: Date.now(), map };
      fs.mkdirSync(DIR(), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(index));
      return index;
    })().catch(() => { index = { at: Date.now() - DAY + 3600e3, map: (index && index.map) || {} }; return index; }).finally(() => { indexing = null; });
    await indexing;
  }
  return index.map[symbol] || null;
}

const fetching = new Map();
async function logo(symbol) {
  const dir = DIR();
  for (const [, type, ext] of TYPES) { const f = path.join(dir, `${symbol}.${ext}`); if (fs.existsSync(f)) return { file: f, type }; }
  const none = path.join(dir, `${symbol}.none`);
  if (fs.existsSync(none) && Date.now() - fs.statSync(none).mtimeMs < DAY) return null;
  if (fetching.has(symbol)) return fetching.get(symbol);
  const job = (async () => {
    try {
      let url = await lookup(symbol);
      if (url) url = url.replace('/thumb/', '/large/').replace('/small/', '/large/');
      if (!url || !okImage(url)) throw new Error('no logo');
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('no logo');
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 300 * 1024) throw new Error('too big');
      const head = buf.subarray(0, 16).toString('latin1');
      const t = TYPES.find(([re]) => re.test(head));
      if (!t) throw new Error('not an image');
      fs.mkdirSync(dir, { recursive: true });
      const f = path.join(dir, `${symbol}.${t[2]}`);
      fs.writeFileSync(f, buf);
      return { file: f, type: t[1] };
    } catch {
      try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(none, ''); } catch { /* read-only */ }
      return null;
    } finally { fetching.delete(symbol); }
  })();
  fetching.set(symbol, job);
  return job;
}

// GET /coin-icons/<symbol>: the logo, or a badge
function routes(app) {
  app.get('/coin-icons/:symbol', async (req, res) => {
    const symbol = String(req.params.symbol || '').toLowerCase().replace(/\.(svg|png)$/, '');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Access-Control-Allow-Origin', '*');
    if (!/^[a-z0-9]{1,15}$/.test(symbol)) return res.status(404).end();
    if (BUNDLED.has(symbol)) { res.set('Cache-Control', 'public, max-age=604800'); return res.type('image/svg+xml').sendFile(path.join(config.PUBLIC_DIR, 'shop', 'coins', `${symbol}.svg`)); }
    const l = await logo(symbol).catch(() => null);
    if (l) { res.set('Cache-Control', 'public, max-age=604800'); return res.type(l.type).sendFile(l.file); }
    res.set('Cache-Control', 'public, max-age=3600');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    res.type('image/svg+xml').send(badge(symbol));
  });
}

module.exports = { routes, badge, logo };
