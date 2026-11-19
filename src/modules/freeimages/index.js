'use strict';
/*
 * Free images: search free photos and illustrations on the internet and put them in the media library, with the
 * maker, licence and source saved on the image (media.credit / license / source_url).
 *
 *   Sources   Openverse (api.openverse.org: Flickr, Wikimedia and other open collections) and Wikimedia Commons;
 *             neither needs a key. By default only public domain and CC0 ("free": no credit needed); with
 *             licence "attribution" also CC BY / BY-SA (the credit is then saved and should be shown).
 *   By URL    any image address the owner (or the AI) found on the web; only public addresses, real images.
 *
 * Admin API (media.manage): GET /free-images/search, POST /free-images/import, POST /free-images/import-url.
 * The AI builder uses the same through its tools find_images and add_image.
 */
const express = require('express');
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const config = require('../../core/config');
const security = require('../../core/security');
const { esc } = security;
const remote = require('../media/remote');
const { mockUrl } = require('../dropship/providers/common');

const PERM = 'media.manage';
const err = (status, message) => Object.assign(new Error(message), { status });
const UA = () => `HemwebCMS/${config.CMS_VERSION} (free image search; https://hemweb.nl)`;
async function getJson(url) {
  let r;
  try { r = await fetch(mockUrl(url), { headers: { 'User-Agent': UA(), Accept: 'application/json' }, signal: AbortSignal.timeout(20000) }); }
  catch (e) { throw err(502, `The image search could not be reached (${(e.cause && e.cause.code) || e.message})`); }
  if (!r.ok) throw err(502, `The image search answered ${r.status}`);
  return r.json();
}
const strip = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

// ---------- Openverse ----------
const OV = 'https://api.openverse.org/v1/images/';
const ovItem = (x) => x && x.id && ({
  source: 'openverse', id: String(x.id), title: strip(x.title).slice(0, 200) || 'Image', thumb: x.thumbnail || x.url, url: x.url, width: x.width || null, height: x.height || null,
  creator: strip(x.creator).slice(0, 200), license: `${String(x.license || '').toUpperCase() === 'PDM' ? 'Public domain' : String(x.license || '').toUpperCase() === 'CC0' ? 'CC0' : 'CC ' + String(x.license || '').toUpperCase()} ${x.license_version && !/^(pdm|cc0)$/i.test(x.license) ? x.license_version : ''}`.trim(),
  license_url: x.license_url || '', landing: x.foreign_landing_url || '', provider: x.source || x.provider || '', needs_credit: !/^(pdm|cc0)$/i.test(x.license || ''),
});
async function openverse(q, { page = 1, licence = 'free', size = 20 } = {}) {
  const lic = licence === 'attribution' ? 'cc0,pdm,by,by-sa' : 'cc0,pdm';
  const r = await getJson(`${OV}?q=${encodeURIComponent(q)}&license=${lic}&page_size=${size}&page=${page}&mature=false`);
  return { items: (r.results || []).map(ovItem).filter(Boolean), more: (r.page_count || 0) > page };
}
async function openverseOne(id) { return ovItem(await getJson(`${OV}${encodeURIComponent(id)}/`)); }

// ---------- Wikimedia Commons ----------
const WM = 'https://commons.wikimedia.org/w/api.php';
const FREE = /^(public domain|pd\b|pd-|cc0|cc-zero)/i, ATTR = /^cc[- ]by(-sa)?[- ]\d/i;
function wmItem(p, licence) {
  const ii = (p.imageinfo || [])[0];
  if (!ii || !/^image\/(jpeg|png|gif|webp)$/.test(ii.mime || '')) return null;
  const m = ii.extmetadata || {}, lic = strip(m.LicenseShortName && m.LicenseShortName.value);
  const free = FREE.test(lic) || /^(pd|cc0)/i.test(strip(m.License && m.License.value));
  if (!free && !(licence === 'attribution' && ATTR.test(lic))) return null;
  return { source: 'wikimedia', id: String(p.pageid), title: strip((m.ObjectName && m.ObjectName.value) || p.title.replace(/^File:/, '').replace(/\.[a-z]+$/i, '')).slice(0, 200), thumb: ii.thumburl || ii.url, url: ii.thumburl && ii.width > 2400 ? ii.thumburl : ii.url,
    width: ii.width || null, height: ii.height || null, creator: strip(m.Artist && m.Artist.value).slice(0, 200), license: free ? (lic || 'Public domain') : lic, license_url: strip(m.LicenseUrl && m.LicenseUrl.value), landing: ii.descriptionurl || '', provider: 'Wikimedia Commons', needs_credit: !free };
}
const wmQuery = (extra) => `${WM}?action=query&format=json&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=2400&iiextmetadatafilter=LicenseShortName|License|LicenseUrl|Artist|ObjectName&${extra}`;
async function wikimedia(q, { page = 1, licence = 'free', size = 20 } = {}) {
  const r = await getJson(wmQuery(`generator=search&gsrsearch=${encodeURIComponent(q + ' filetype:bitmap')}&gsrnamespace=6&gsrlimit=${size * 2}&gsroffset=${(page - 1) * size * 2}`));
  const pages = Object.values((r.query && r.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  return { items: pages.map((p) => wmItem(p, licence)).filter(Boolean).slice(0, size), more: Boolean(r.continue) };
}
async function wikimediaOne(id, licence = 'attribution') { const r = await getJson(wmQuery(`pageids=${encodeURIComponent(id)}`)); return wmItem(Object.values((r.query && r.query.pages) || {})[0] || {}, licence); }

async function search(q, { source = 'all', page = 1, licence = 'free' } = {}) {
  q = String(q || '').trim().slice(0, 100);
  if (!q) throw err(400, 'What should the image show?');
  const pick = source === 'openverse' ? [openverse] : source === 'wikimedia' ? [wikimedia] : [openverse, wikimedia];
  const res = await Promise.allSettled(pick.map((f) => f(q, { page: Math.max(1, +page || 1), licence, size: pick.length > 1 ? 12 : 20 })));
  const ok = res.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (!ok.length) throw res[0].reason;
  // mix the sources
  const items = []; const lists = ok.map((r) => r.items);
  for (let i = 0; lists.some((l) => l[i]); i++) for (const l of lists) if (l[i]) items.push(l[i]);
  return { items, page: +page || 1, more: ok.some((r) => r.more), licence };
}

const creditOf = (it) => [it.creator && `${it.creator}`, it.provider || (it.source === 'wikimedia' ? 'Wikimedia Commons' : 'Openverse')].filter(Boolean).join(' · ');
async function importItem({ source, id, alt = '', name = '' }, userId) {
  const it = source === 'openverse' ? await openverseOne(id) : source === 'wikimedia' ? await wikimediaOne(id) : null;
  if (!it) throw err(404, 'That image is not available (or not free to use)');
  const m = await remote.importImage(it.url, { name: name || it.title, alt: alt || it.title, credit: creditOf(it), license: it.license, source: it.landing || it.url, userId });
  return { ok: true, image: { id: m.id, url: m.url, alt: alt || it.title, credit: creditOf(it), license: it.license, license_url: it.license_url, source: it.landing, needs_credit: it.needs_credit, width: m.width, height: m.height } };
}
async function importUrl({ url, alt = '', name = '', credit = '', license = '', source = '' }, userId) {
  if (!/^https?:\/\//i.test(String(url || ''))) throw err(400, 'Give the full image address (https://…)');
  const m = await remote.importImage(String(url), { name, alt, credit, license, source: source || url, userId });
  return { ok: true, image: { id: m.id, url: m.url, alt, credit, license, source: source || url, width: m.width, height: m.height } };
}

// ---------- admin screen ----------
function screen(req, res, { result = null, error = '', done = '' } = {}) {
  const q = String(req.query.q || req.body?.q || ''), lic = (req.query.licence || req.body?.licence) === 'attribution' ? 'attribution' : 'free', src = ['openverse', 'wikimedia'].includes(req.query.source) ? req.query.source : 'all';
  res.screen(`<div class="fi">
  ${done ? `<p class="fi-note">${done}</p>` : ''}${error ? `<p class="form-status err">${esc(error)}</p>` : ''}
  <form class="card fi-search" method="get" action="/admin/screen/freeimages/">
    <input name="q" value="${esc(q)}" placeholder="What should it show? e.g. bakery bread, mountain lake" autocomplete="off">
    <select name="source"><option value="all">Openverse and Wikimedia</option><option value="openverse"${src === 'openverse' ? ' selected' : ''}>Openverse</option><option value="wikimedia"${src === 'wikimedia' ? ' selected' : ''}>Wikimedia Commons</option></select>
    <select name="licence"><option value="free">Free, no credit needed (CC0, public domain)</option><option value="attribution"${lic === 'attribution' ? ' selected' : ''}>Also with credit (CC BY, BY-SA)</option></select>
    <button class="btn btn-red">Search</button>
  </form>
  ${result ? `<div class="fi-grid">${result.items.map((it) => `<form class="fi-item" method="post" action="/admin/screen/freeimages/import">
      <input type="hidden" name="source" value="${esc(it.source)}"><input type="hidden" name="id" value="${esc(it.id)}"><input type="hidden" name="q" value="${esc(q)}">
      <img src="${esc(it.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">
      <span class="fi-meta"><strong>${esc(it.title)}</strong><small>${esc(it.license)}${it.creator ? ' · ' + esc(it.creator) : ''}</small></span>
      <button class="btn btn-sm">Add to media</button></form>`).join('') || '<p class="muted">Nothing found. Try other words or "Also with credit".</p>'}</div>
    ${result.more ? `<p><a class="btn" href="/admin/screen/freeimages/?q=${encodeURIComponent(q)}&source=${src}&licence=${lic}&page=${result.page + 1}">More</a></p>` : ''}` : ''}
  <form class="card fi-url" method="post" action="/admin/screen/freeimages/url">
    <h2>Add an image by its address</h2>
    <p class="muted small">An image you found on the web. Only use images you may use (free licence or your own), and fill in the credit when the licence asks for it.</p>
    <input name="url" type="url" placeholder="https://…/photo.jpg" required>
    <div class="fi-cols"><input name="credit" placeholder="Credit (maker, site)"><input name="license" placeholder="Licence, e.g. CC0"><input name="alt" placeholder="Describe the image (alt text)"></div>
    <button class="btn">Add to media</button>
  </form></div>`, { title: 'Free images' });
}

module.exports = {
  id: 'freeimages', name: 'Free images',
  description: 'Search free photos and illustrations (Openverse and Wikimedia Commons, public domain and CC0, optionally CC BY) and add them, or any image address, to the media library with the maker and licence saved.',
  admin: [{ id: 'freeimages', label: 'Free images', icon: 'image', perm: PERM, order: 31, screen: '/' }],
  adminAssets: { styles: ['freeimages.css'] },
  assetsDir: require('path').join(__dirname, 'assets'),
  migrations: [{
    id: 'freeimages_001_credit', version: '1.12.0', order: 81, description: 'Media: maker (credit), licence and source of an image',
    up(db1) {
      const cols = db1.prepare('PRAGMA table_info(media)').all().map((c) => c.name);
      for (const [c, t] of [['credit', "TEXT NOT NULL DEFAULT ''"], ['license', "TEXT NOT NULL DEFAULT ''"], ['source_url', "TEXT NOT NULL DEFAULT ''"]]) if (!cols.includes(c)) db1.exec(`ALTER TABLE media ADD COLUMN ${c} ${t}`);
    },
  }],
  setup({ api, screens }) {
    const need = rbac.requirePerm(PERM);
    const wrap = (fn) => async (req, res, next) => { try { res.json(await fn(req)); } catch (e) { next(e.status ? e : err(502, e.message)); } };
    api.get('/free-images/search', need, wrap((req) => search(req.query.q, { source: req.query.source, page: req.query.page, licence: req.query.licence === 'attribution' ? 'attribution' : 'free' })));
    api.post('/free-images/import', need, wrap((req) => importItem(req.body || {}, req.user && req.user.id)));
    api.post('/free-images/import-url', need, wrap((req) => importUrl(req.body || {}, req.user && req.user.id)));

    if (!screens) return;
    screens.use((req, res, next) => (rbac.can(req.user, PERM) ? next() : res.screen('<div class="card"><p>No access</p></div>', { status: 403 })));
    screens.use(express.urlencoded({ extended: false, limit: '64kb' }));
    screens.get('/', async (req, res) => {
      if (!req.query.q) return screen(req, res);
      try { screen(req, res, { result: await search(req.query.q, { source: req.query.source, page: req.query.page, licence: req.query.licence === 'attribution' ? 'attribution' : 'free' }) }); }
      catch (e) { screen(req, res, { error: e.message }); }
    });
    const doneMsg = (img) => `Added to the media library: <a href="#/media">${esc(img.alt || 'image')}</a>${img.needs_credit ? ` · credit needed: ${esc(img.credit)} (${esc(img.license)})` : ''}`;
    screens.post('/import', async (req, res) => {
      try { const r = await importItem(req.body, req.user.id); req.query.q = req.body.q; screen(req, res, { done: doneMsg(r.image) }); }
      catch (e) { screen(req, res, { error: e.message }); }
    });
    screens.post('/url', async (req, res) => {
      try { const r = await importUrl(req.body, req.user.id); screen(req, res, { done: doneMsg(r.image) }); }
      catch (e) { screen(req, res, { error: e.message }); }
    });
  },
  _test: { search, importItem, importUrl, wmItem, ovItem },
};
