'use strict';
/*
 * The crawler: opens the site like a search engine, starting at the home page (and every published page),
 * follows every link on the site, and reports per page what is wrong:
 *   errors   – pages and files that answer 4xx/5xx, broken links (with the page that links to them),
 *              redirect loops, server errors
 *   warnings – slow pages, missing <title> or <h1>, images without alt text, http:// files on an https site,
 *              missing viewport, very large pages, duplicate titles, links to other sites that are broken (optional)
 *   info     – missing meta description, more than one <h1>, published pages no link points to
 * It reads only (GET), never signs in, and skips the CMS, the cart and order pages.
 */
const db = require('../../core/db');
const config = require('../../core/config');

const SKIP = /^\/(admin|socket\.io|cart|checkout|order\/|shop-api|forms\/|uploads\/.*\.(zip|pdf)$)/;
const UA = 'HemwebCMS-Crawler/1.0 (+site check)';
const decode = (s) => String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// an http(s) address whose host is on the internet: not this server, its network, or a link-local or private range
const net = require('net');
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const x = ip.toLowerCase();
  if (x.startsWith('::ffff:')) {
    // an IPv4 address in IPv6 form, also as hex (new URL() writes ::ffff:127.0.0.1 as ::ffff:7f00:1)
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(x);
    if (hex) { const a = parseInt(hex[1], 16), b = parseInt(hex[2], 16); return privateIp([a >> 8, a & 255, b >> 8, b & 255].join('.')); }
    return privateIp(x.slice(7));
  }
  return x === '::' || x === '::1' || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith('ff');
}
async function publicUrl(u) {
  let url; try { url = new URL(u); } catch { return false; }
  if (!/^https?:$/.test(url.protocol)) return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) return false;
  if (net.isIP(host)) return !privateIp(host);
  try { const all = await require('dns').promises.lookup(host, { all: true }); return all.length > 0 && all.every((a) => !privateIp(a.address)); } catch { return true; }   // unknown name: the request itself fails
}

async function crawl({ base, maxPages = 400, external = false, onProgress = () => {}, signal } = {}) {
  let site = {}; try { site = db.getSetting('site', {}) || {}; } catch { /* a database without settings */ }
  const own = new Set([base, site.public_url, config.SITE_URL].filter(Boolean).map((u) => { try { return new URL(u).origin; } catch { return null; } }).filter(Boolean));
  const https = /^https:/.test(site.public_url || config.SITE_URL || '');
  const pages = new Map();     // path → result
  const assets = new Map();    // path → { status, from: Set }
  const externals = new Map(); // url → { status, from: Set }
  const linkedFrom = new Map();// path → Set(of pages)
  const queue = [];
  const seen = new Set();
  // robots.txt rules of the site itself
  let disallow = [];
  try { const r = await fetch(base + '/robots.txt', { headers: { 'User-Agent': UA }, signal }); disallow = (await r.text()).split('\n').filter((l) => /^disallow:/i.test(l)).map((l) => l.split(':')[1].trim()).filter(Boolean); } catch {}
  const allowed = (p) => !SKIP.test(p) && !disallow.some((d) => p.startsWith(d));
  const add = (p, from) => {
    if (from) { if (!linkedFrom.has(p)) linkedFrom.set(p, new Set()); linkedFrom.get(p).add(from); }
    if (seen.has(p) || !allowed(p)) return;
    seen.add(p); queue.push(p);
  };
  // internal address → path; external → null
  const internal = (href, pageUrl) => {
    let u; try { u = new URL(decode(href), pageUrl); } catch { return undefined; }
    if (!/^https?:$/.test(u.protocol)) return undefined;
    if (!own.has(u.origin)) return { external: u.href.split('#')[0] };
    return { path: u.pathname + u.search };
  };

  add('/');
  try { for (const r of db.get().prepare("SELECT id FROM pages WHERE status = 'published'").all()) add(require('../pages').pathOf(r.id)); } catch {}

  // cookies, as a visitor's browser keeps them (a page that starts a session and then redirects is no loop)
  // one cookie jar per worker: four "visitors" side by side, each with their own session
  const shared = new Map();
  const keep = (r, jar = shared) => { for (const c of (r.headers.getSetCookie ? r.headers.getSetCookie() : [])) { const [kv] = c.split(';'); const i = kv.indexOf('='); if (i > 0) { const k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim(); if (v === '' || /max-age=0/i.test(c)) jar.delete(k); else jar.set(k, v); } } };
  const cookie = (jar) => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');

  async function get(p, method = 'GET', jar = shared) {
    const t0 = Date.now();
    let url = base + p, hops = 0, r, away = null;
    for (;;) {
      const go = () => fetch(url, { method, redirect: 'manual', headers: { 'User-Agent': UA, Accept: method === 'GET' ? 'text/html,*/*' : '*/*', ...(jar.size ? { Cookie: cookie(jar) } : {}) }, signal: AbortSignal.any ? AbortSignal.any([AbortSignal.timeout(20e3), ...(signal ? [signal] : [])]) : AbortSignal.timeout(20e3) });
      // a kept-alive connection closed just as it was reused ("read ECONNRESET", hemweb.nl on Node 26): asked again once
      try { r = await go(); } catch (e) { if (!['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE'].includes(e?.cause?.code)) throw e; r = await go(); }
      keep(r, jar);
      if (r.status >= 300 && r.status < 400 && r.headers.get('location') && hops < 5) {
        const next = new URL(r.headers.get('location'), url);
        if (!own.has(next.origin)) { away = next.href; break; }
        url = base + next.pathname + next.search; hops++; continue;
      }
      break;
    }
    return { r, ms: Date.now() - t0, hops, finalPath: url.slice(base.length), away };
  }

  // a tag's attributes, quoted or not and in any order (minified HTML too): <meta content=x name=viewport>
  const attrs = (tag) => {
    const out = {};
    for (const m of tag.matchAll(/([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      const k = m[1].toLowerCase();
      if (!(k in out)) out[k] = decode(m[2] ?? m[3] ?? m[4] ?? '');
    }
    return out;
  };
  const tags = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, 'gi'))].map((m) => attrs(m[1]));

  async function page(p, jar) {
    const res = { path: p, status: 0, ms: 0, title: '', issues: [] };
    const issue = (level, text) => res.issues.push({ level, text });
    let x;
    try { x = await get(p, 'GET', jar); } catch (e) { res.status = 0; issue('error', `Did not answer: ${e.name === 'TimeoutError' ? 'took longer than 20 seconds' : e.message}${e.cause ? ` (${[e.cause.code, e.cause.message].filter(Boolean).join(': ')})` : ''}`); return res; }
    res.status = x.r.status; res.ms = x.ms;
    if (x.hops >= 5) issue('error', 'Redirects more than 5 times (a redirect loop?)');
    else if (x.hops) res.redirect = x.finalPath;
    const type = x.r.headers.get('content-type') || '';
    if (res.status >= 400) { issue('error', `Answers ${res.status}`); await x.r.arrayBuffer().catch(() => {}); return res; }
    // a link that leads to another site (signing in with Google, a payment): that site's page, not one of this site
    if (x.away) { res.redirect = x.away.split('?')[0]; res.offsite = true; await x.r.arrayBuffer().catch(() => {}); return res; }
    if (!/text\/html/.test(type)) { res.file = true; await x.r.arrayBuffer().catch(() => {}); return res; }
    const html = await x.r.text();
    res.bytes = Buffer.byteLength(html);
    if (res.ms > 2000) issue('warn', `Slow: ${res.ms} ms`);
    if (res.bytes > 1.5e6) issue('warn', `Large page: ${Math.round(res.bytes / 1024)} KB`);
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    res.title = title ? decode(title[1].trim()).slice(0, 200) : '';
    if (!res.title) issue('warn', 'No title');
    const metas = tags(html, 'meta'), meta = (n) => metas.find((a) => (a.name || '').toLowerCase() === n);
    if (!(meta('description') && (meta('description').content || '').trim())) issue('info', 'No meta description');
    if (!meta('viewport')) issue('warn', 'No viewport meta tag (not mobile-friendly)');
    if (!(tags(html, 'html')[0] || {}).lang) issue('info', 'No language on <html>');
    // not for search engines, or another address of the same page: no duplicate-title warning
    res.noindex = /noindex/i.test((meta('robots') || {}).content || '');
    const canon = tags(html, 'link').find((a) => /(^|\s)canonical(\s|$)/i.test(a.rel || '') && a.href);
    // its path, also when the canonical address has the public host name (the crawler visits the site on this machine)
    if (canon) { try { const u = new URL(decode(canon.href), base + p); res.canonical = (u.pathname.replace(/\/$/, '') || '/') + u.search; } catch {} }
    const h1 = (html.match(/<h1[\s>]/gi) || []).length;
    if (!h1) issue('warn', 'No main heading (<h1>)'); else if (h1 > 1) issue('info', `${h1} main headings (<h1>)`);
    const noAlt = tags(html, 'img').filter((a) => !('alt' in a)).length;
    if (noAlt) issue('warn', `${noAlt} image(s) without alt text`);
    // links and files
    const body = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => m.replace(/>[\s\S]*<\/script>/i, '></script>'));
    for (const a of tags(body, 'a')) {
      if (!a.href || a.href.startsWith('#')) continue;
      // rel="nofollow": not to be followed (as by search engines), e.g. a button that starts something new
      if (/(^|\s)nofollow(\s|$)/i.test(a.rel || '')) continue;
      const l = internal(a.href, base + p); if (!l) continue;
      if (l.path !== undefined) add(l.path.replace(/\/$/, '') || '/', p);
      else if (l.external && external) { if (!externals.has(l.external)) externals.set(l.external, { status: null, from: new Set() }); externals.get(l.external).from.add(p); }
    }
    const files = ['img', 'script', 'source', 'iframe', 'video', 'audio'].flatMap((t) => tags(body, t).map((a) => a.src)).filter(Boolean)
      .concat(tags(body, 'link').filter((a) => a.href && /(^|\s)(stylesheet|icon|preload|manifest|apple-touch-icon)(\s|$)/i.test(a.rel || '')).map((a) => a.href));
    for (const src of files) {
      if (https && /^http:\/\//i.test(src)) issue('warn', `Insecure file on an https page: ${src.slice(0, 120)}`);
      const l = internal(src, base + p); if (!l || l.path === undefined) continue;
      if (!assets.has(l.path)) assets.set(l.path, { status: null, from: new Set() });
      assets.get(l.path).from.add(p);
    }
    return res;
  }

  // pages, four at a time
  let done = 0;
  async function worker() {
    const jar = new Map();
    while (queue.length && pages.size < maxPages) {
      if (signal && signal.aborted) return;
      const p = queue.shift();
      pages.set(p, null);
      pages.set(p, await page(p, jar));
      done++; onProgress({ step: 'pages', done, queued: queue.length });
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  const truncated = queue.length > 0;

  // files used by the pages
  const assetList = [...assets.keys()].filter((a) => !pages.has(a));
  for (let i = 0; i < assetList.length; i += 6) {
    await Promise.all(assetList.slice(i, i + 6).map(async (a) => {
      try { const x = await get(a); assets.get(a).status = x.r.status; await x.r.arrayBuffer().catch(() => {}); } catch { assets.get(a).status = 0; }
    }));
    onProgress({ step: 'files', done: Math.min(i + 6, assetList.length), total: assetList.length });
  }
  // links to other sites (optional): only addresses on the internet, never this server or its network (also not
  // through a redirect), so a link in the content cannot make the server visit something only it can reach
  const extList = [...externals.keys()].slice(0, 150);
  const out = async (u, method) => {
    for (let hop = 0; hop < 5; hop++) {
      if (!(await publicUrl(u))) return null;
      const r = await fetch(u, { method, redirect: 'manual', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10e3) });
      const to = r.status >= 300 && r.status < 400 && r.headers.get('location');
      if (!to) return r;
      await r.arrayBuffer().catch(() => {});
      u = new URL(to, u).toString();
    }
    return { status: 0 };
  };
  for (let i = 0; i < extList.length; i += 4) {
    await Promise.all(extList.slice(i, i + 4).map(async (u) => {
      try {
        let r = await out(u, 'HEAD');
        if (r && (r.status === 405 || r.status === 403)) r = await out(u, 'GET');
        externals.get(u).status = r ? r.status : null;   // null: not checked (a local or private address)
      } catch { externals.get(u).status = 0; }
    }));
    onProgress({ step: 'external links', done: Math.min(i + 4, extList.length), total: extList.length });
  }

  // broken links are reported on the pages that contain them
  const list = [...pages.values()].filter(Boolean);
  const byPath = new Map(list.map((r) => [r.path, r]));
  for (const r of list) if (r.status >= 400 || r.status === 0) for (const from of linkedFrom.get(r.path) || []) { const src = byPath.get(from); if (src && src !== r) src.issues.push({ level: 'error', text: `Broken link to ${r.path} (${r.status || 'no answer'})` }); }
  for (const [a, v] of assets) if (v.status !== null && (v.status >= 400 || v.status === 0)) for (const from of v.from) { const src = byPath.get(from); if (src) src.issues.push({ level: 'error', text: `Missing file ${a} (${v.status || 'no answer'})` }); }
  for (const [u, v] of externals) if (v.status !== null && (v.status >= 400 || v.status === 0)) for (const from of v.from) { const src = byPath.get(from); if (src) src.issues.push({ level: 'warn', text: `Link to another site does not work: ${u.slice(0, 150)} (${v.status || 'no answer'})` }); }
  // duplicate titles
  const titles = new Map();
  // one page under several addresses (a redirect, or its canonical address) is one page
  const same = (r) => r.canonical || (r.redirect && !r.offsite ? r.redirect.replace(/\/$/, '') || '/' : r.path);
  for (const r of list) if (r.title && !r.file && !r.offsite && r.status < 300 && !r.noindex) { if (!titles.has(r.title)) titles.set(r.title, []); titles.get(r.title).push(r); }
  for (const [, rs] of titles) if (new Set(rs.map(same)).size > 1) for (const r of rs) r.issues.push({ level: 'warn', text: `Same title as ${rs.filter((x) => x !== r).map((x) => x.path).slice(0, 3).join(', ')}` });
  // published pages no link points to
  for (const r of list) if (r.path !== '/' && !(linkedFrom.get(r.path) || new Set()).size && !r.file) r.issues.push({ level: 'info', text: 'No link on the site points to this page' });

  const count = (lvl) => list.reduce((n, r) => n + r.issues.filter((i) => i.level === lvl).length, 0);
  const summary = { pages: list.filter((r) => !r.file).length, files: assets.size + list.filter((r) => r.file).length, external: externals.size, errors: count('error'), warnings: count('warn'), info: count('info'),
    slowest: list.reduce((m, r) => Math.max(m, r.ms || 0), 0), average_ms: list.length ? Math.round(list.reduce((n, r) => n + (r.ms || 0), 0) / list.length) : 0, truncated };
  list.sort((a, b) => (b.issues.filter((i) => i.level === 'error').length - a.issues.filter((i) => i.level === 'error').length) || (b.issues.length - a.issues.length) || a.path.localeCompare(b.path));
  return { summary, pages: list };
}

module.exports = { _publicUrl: publicUrl,  crawl };
