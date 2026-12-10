'use strict';
/*
 * Custom-printed dropshipping products (10 Dec 2026): your own design on a supplier's product, and products of
 * suppliers whose API cannot list them.
 *
 *   designs   per imported shop product: a print file from the media library (the original upload at full size, served
 *             at an unguessable address /print-files/<token>/<media id>.<ext> so the supplier can fetch it), the print
 *             area (CJ: its design area, e.g. "LogoArea"), or a short text instead of an image (CJ "podText"), and a
 *             preview image (CJ POD 3.0). They go with the order to the supplier (CJ: products[].podProperties) or into
 *             the order note when you order by hand (Contrado).
 *   items     suppliers without a product list in their API (Contrado, TrepStar: provider.byId): a product added by its
 *             supplier product id with a name, cost, photo, the countries it ships to and "ships without fuel" for
 *             lighters, then imported into the shop like any supplier product (the provider's product() reads it here).
 *   printify  a new Printify product from a blueprint, a print provider and an image of the media library (upload, create,
 *             import), so a new Printify item needs no design step in Printify.
 *
 * Admin API under /admin/api/dropship: items, products/:id/design, printify/blueprints|providers|variants|create.
 * Screen: Dropshipping → Custom products.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('../../core/db');
const config = require('../../core/config');
const { esc } = require('../../core/security');

const d = () => db.get();
const err = (status, message) => Object.assign(new Error(message), { status });
const KINDS = { image: 'Image on a print area', pod3: 'Image and preview (CJ POD 3.0)', text: 'Text only (CJ podText)' };

// ------------------------------------------------------------------ the media library
const mediaRow = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const m = /^\/?uploads\/([^/?#]+)$/.exec(String(v).replace(/^https?:\/\/[^/]+/, ''));
  const r = m ? d().prepare('SELECT * FROM media WHERE filename = ?').get(decodeURIComponent(m[1])) : /^\d+$/.test(String(v)) ? d().prepare('SELECT * FROM media WHERE id = ?').get(+v) : null;
  if (!r) throw err(400, 'Choose an image of the media library');
  if (!/^image\//.test(String(r.original_mime || r.mime || ''))) throw err(400, 'The design must be an image (png, jpg, webp)');
  return r;
};
// the file a supplier prints from: the original upload (full size, transparency kept), else the library's copy
function printFile(m) {
  const orig = m.original_file ? path.join(config.DATA_DIR, 'media-originals', path.basename(m.original_file)) : null;
  if (orig && fs.existsSync(orig)) return { file: orig, mime: m.original_mime || m.mime };
  return { file: path.join(config.UPLOAD_DIR, path.basename(m.filename)), mime: m.mime };
}
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/svg+xml': 'svg' };
const extOf = (m) => EXT[printFile(m).mime] || 'png';
// the site's public address (the shop's, the site's or SITE_URL): suppliers fetch the print files from there
function publicBase() {
  const shop = db.getSetting('shop', {}) || {}, site = db.getSetting('site', {}) || {};
  return String(shop.public_url || site.public_url || config.SITE_URL || '').replace(/\/+$/, '');
}

// ------------------------------------------------------------------ designs
const designRow = (productId) => { try { return d().prepare('SELECT * FROM dropship_designs WHERE product_id = ?').get(+productId) || null; } catch { return null; } };
const fileUrl = (row, mediaId) => { const m = mediaId && d().prepare('SELECT * FROM media WHERE id = ?').get(mediaId); return m ? `${publicBase()}/print-files/${row.token}/${m.id}.${extOf(m)}` : ''; };
// what an order line carries to the supplier: { kind, area, text, links: [print file], preview, image } or null
function designFor(productId) {
  const r = designRow(productId);
  if (!r) return null;
  const link = fileUrl(r, r.media_id), preview = fileUrl(r, r.preview_id);
  return { kind: r.kind, area: r.area, text: r.text, links: link ? [link] : [], preview, image: link };
}
function designOut(productId) {
  const r = designRow(productId);
  if (!r) return null;
  const m = r.media_id ? d().prepare('SELECT id, filename FROM media WHERE id = ?').get(r.media_id) : null;
  const p = r.preview_id ? d().prepare('SELECT id, filename FROM media WHERE id = ?').get(r.preview_id) : null;
  return { product_id: r.product_id, kind: r.kind, area: r.area, text: r.text, image: m ? `/uploads/${m.filename}` : '', media_id: r.media_id, preview: p ? `/uploads/${p.filename}` : '', preview_id: r.preview_id, print_file: designFor(productId).image, preview_file: designFor(productId).preview };
}
function saveDesign(productId, b = {}) {
  if (!d().prepare('SELECT 1 FROM products WHERE id = ?').get(+productId)) throw err(404, 'Product not found');
  const kind = KINDS[b.kind] ? b.kind : 'image';
  const text = String(b.text || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const area = String(b.area || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const m = kind === 'text' ? null : mediaRow(b.image ?? b.media_id);
  const p = kind === 'pod3' ? mediaRow(b.preview ?? b.preview_id) : null;
  if (kind !== 'text' && !m) throw err(400, 'Choose the design image of the media library');
  if (kind === 'pod3' && !p) throw err(400, 'CJ POD 3.0 needs a preview image too');
  if (kind === 'text' && !text) throw err(400, 'Fill in the text to print');
  const old = designRow(productId);
  const token = (old && old.token) || crypto.randomBytes(16).toString('hex');
  d().prepare(`INSERT INTO dropship_designs (product_id, kind, media_id, preview_id, area, text, token, updated_at) VALUES (?,?,?,?,?,?,?, datetime('now'))
    ON CONFLICT(product_id) DO UPDATE SET kind = excluded.kind, media_id = excluded.media_id, preview_id = excluded.preview_id, area = excluded.area, text = excluded.text, updated_at = excluded.updated_at`)
    .run(+productId, kind, m ? m.id : null, p ? p.id : null, area, text, token);
  return designOut(productId);
}
const dropDesign = (productId) => d().prepare('DELETE FROM dropship_designs WHERE product_id = ?').run(+productId).changes > 0;

// ------------------------------------------------------------------ items added by their supplier id
const countriesOf = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map((c) => String(c).toUpperCase().trim()).filter((c) => /^[A-Z]{2}$/.test(c)))];
const itemOut = (r) => r && { provider: r.provider, id: r.item_id, title: r.title, description: r.description, cost_cents: r.cost_cents, currency: r.currency, price_cents: r.price_cents,
  image: r.media_id ? (() => { const m = d().prepare('SELECT filename FROM media WHERE id = ?').get(r.media_id); return m ? `/uploads/${m.filename}` : ''; })() : '', media_id: r.media_id,
  url: r.url, countries: countriesOf(r.countries), no_fuel: !!r.no_fuel, weight_grams: r.weight_grams, updated_at: r.updated_at };
const items = {
  list(provider) { try { return d().prepare(`SELECT * FROM dropship_items ${provider ? 'WHERE provider = ?' : ''} ORDER BY updated_at DESC`).all(...(provider ? [provider] : [])).map(itemOut); } catch { return []; } },
  get(provider, id) { try { return itemOut(d().prepare('SELECT * FROM dropship_items WHERE provider = ? AND item_id = ?').get(String(provider), String(id))); } catch { return null; } },
  save(provider, b = {}) {
    const id = String(b.id || '').trim().slice(0, 80);
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/#-]*$/.test(id)) throw err(400, 'Fill in the product id (or code) of the supplier');
    const title = String(b.title || '').replace(/\s+/g, ' ').trim().slice(0, 150);
    if (!title) throw err(400, 'Fill in a name');
    const money = (v) => (v === undefined || v === null || v === '' ? null : Math.round(+v));
    const cost = b.cost !== undefined && b.cost !== '' && b.cost_cents === undefined ? Math.round(parseFloat(String(b.cost).replace(',', '.')) * 100) : money(b.cost_cents);
    if (!Number.isFinite(cost) || cost <= 0) throw err(400, 'Fill in what the supplier charges you (the cost)');
    const price = money(b.price_cents);
    const m = b.image !== undefined || b.media_id !== undefined ? mediaRow(b.image ?? b.media_id) : null;
    const url = String(b.url || '').trim().slice(0, 500);
    if (url && !/^https:\/\/\S+$/.test(url)) throw err(400, 'The product page must start with https://');
    const currency = String(b.currency || (db.getSetting('dropship', {}) || {}).currency || 'EUR').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'EUR';
    const noFuel = b.no_fuel === undefined ? /lighter|zippo|aansteker/i.test(title) : b.no_fuel === true || b.no_fuel === 1 || b.no_fuel === '1' || b.no_fuel === 'on';
    const weight = money(b.weight_grams);
    d().prepare(`INSERT INTO dropship_items (provider, item_id, title, description, cost_cents, currency, price_cents, media_id, url, countries, no_fuel, weight_grams, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?, datetime('now'))
      ON CONFLICT(provider, item_id) DO UPDATE SET title = excluded.title, description = excluded.description, cost_cents = excluded.cost_cents, currency = excluded.currency, price_cents = excluded.price_cents,
        media_id = COALESCE(excluded.media_id, dropship_items.media_id), url = excluded.url, countries = excluded.countries, no_fuel = excluded.no_fuel, weight_grams = excluded.weight_grams, updated_at = excluded.updated_at`)
      .run(provider, id, title, String(b.description || '').slice(0, 20000), cost, currency, price && price > 0 ? price : null, m ? m.id : null, url, countriesOf(b.countries).join(','), noFuel ? 1 : 0, weight && weight > 0 ? weight : null);
    return items.get(provider, id);
  },
  remove(provider, id) { return d().prepare('DELETE FROM dropship_items WHERE provider = ? AND item_id = ?').run(String(provider), String(id)).changes > 0; },
};

// the note on a lighter that ships without fuel (gas lighters are dangerous goods, UN 1057: they go empty)
const FUEL = { en: 'Ships without fuel: fill it with lighter fluid or gas yourself (filled lighters cannot be sent by post).', nl: 'Wordt zonder brandstof verzonden: vul hem zelf met aanstekerbenzine of gas (gevulde aanstekers mogen niet per post).' };
const fuelNote = (lang) => `<p class="ds-no-fuel"><strong>${esc(FUEL[lang === 'nl' ? 'nl' : 'en'])}</strong></p>`;

// the product() of a by-id supplier: the saved item in the shape every supplier returns
function itemProduct(providerName, provider, id, ctx = {}) {
  const it = items.get(provider, id);
  if (!it) throw Object.assign(new Error(`${providerName}: product ${id} is not added under Dropshipping → Custom products`), { status: 404 });
  const img = it.image ? `${publicBase()}${it.image}` : '';
  const desc = String(it.description || '');
  return { id: it.id, title: it.title, description: (/<[a-z]/i.test(desc) ? desc : desc.split(/\n\s*\n/).filter(Boolean).map((p) => `<p>${esc(p.trim())}</p>`).join('\n')) + (it.no_fuel ? '\n' + fuelNote(ctx.lang) : ''),
    images: img ? [img] : [], currency: it.currency, url: it.url, weight_grams: it.weight_grams || null, no_fuel: it.no_fuel, countries: it.countries,
    variants: [{ id: it.id, sku: it.id, name: '', cost_cents: it.cost_cents, stock: null, image: '' }] };
}
function itemSearch(provider, q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const all = items.list(provider).filter((it) => words.every((w) => `${it.title} ${it.id}`.toLowerCase().includes(w)));
  return { items: all.map((it) => ({ id: it.id, title: it.title, image: it.image, cost_cents: it.cost_cents, currency: it.currency })), page: 1, more: false,
    note: all.length ? undefined : 'Add this supplier\'s products by their product id under Dropshipping → Custom products.' };
}
// can an item go to these countries: the item's own list, else the supplier's (cfg.countries), else anywhere
const itemCountries = (provider, id, cfg) => { const it = items.get(provider, id); const own = it ? it.countries : []; return own.length ? own : countriesOf(cfg && cfg.countries); };
function shipHelpers(provider) {
  return {
    async shipList(cfg) { const l = countriesOf(cfg.countries); return l.length ? l : null; },
    async shipProbe(cfg, { variant_id, countries = [] }) { const l = itemCountries(provider, variant_id, cfg); return countries.map((cc) => ({ country: String(cc).toUpperCase(), ok: !l.length || l.includes(String(cc).toUpperCase()) })); },
    async checkShipping(cfg, { address = {}, lines = [] }) {
      const cc = String(address.country || '').toUpperCase();
      if (!/^[A-Z]{2}$/.test(cc)) return { ok: true, unchecked: true };
      for (const l of lines.length ? lines : [{ variant_id: '' }]) { const ok = itemCountries(provider, l.variant_id, cfg); if (ok.length && !ok.includes(cc)) return { ok: false, reason: 'country' }; }
      return { ok: true };
    },
  };
}
const addressOf = (c = {}) => [c.name, c.company, c.street, c.address2, `${c.postal_code || ''} ${c.city || ''}`.trim(), c.region, c.country, c.email, c.phone].filter(Boolean).join(', ');

// ------------------------------------------------------------------ import an item / a new Printify product
async function setImage(productIds, mediaId) {
  const m = mediaId && d().prepare('SELECT filename FROM media WHERE id = ?').get(mediaId);
  if (!m) return;
  for (const id of productIds) d().prepare("UPDATE products SET image = ?, updated_at = datetime('now') WHERE id = ? AND (image IS NULL OR image = '')").run(`/uploads/${m.filename}`, id);
}
async function importItem(hooks, provider, id, b = {}, userId = null) {
  const it = items.get(provider, id);
  if (!it) throw err(404, 'Not found');
  const r = await hooks.importProduct({ provider, id, images: false, category: b.category || '', ...(it.price_cents ? { price_cents: it.price_cents } : {}), ...(b.active !== undefined ? { active: b.active } : {}) }, userId);
  const ids = r.imported.map((x) => x.product_id);
  await setImage(ids, it.media_id);
  if (b.design && (b.design.image || b.design.media_id || b.design.text)) for (const pid of ids) saveDesign(pid, b.design);
  return r;
}

// a Printify product from a blueprint (what is printed on), a print provider and an image of the library
async function printifyCreate(hooks, b = {}, userId = null) {
  const { p, c } = hooks.ready('printify');
  const ctx = hooks.ctx();
  const m = mediaRow(b.image ?? b.media_id);
  if (!m) throw err(400, 'Choose the design image of the media library');
  const pf = printFile(m);
  const buf = fs.readFileSync(pf.file);
  const out = await p.createProduct(c, { title: b.title, description: b.description, blueprint_id: b.blueprint_id, print_provider_id: b.print_provider_id, variants: b.variants, price_cents: b.price_cents, position: b.position, x: b.x, y: b.y, scale: b.scale,
    image: { file_name: `${path.parse(m.original || m.filename).name || 'design'}.${extOf(m)}`, contents: buf.length <= 5 * 1024 * 1024 ? buf.toString('base64') : null, url: `${publicBase()}/print-files/${printifyToken(m.id)}/${m.id}.${extOf(m)}` } }, ctx);
  if (b.import === false) return { ok: true, printify_product_id: out.id, title: out.title };
  const r = await hooks.importProduct({ provider: 'printify', id: out.id, category: b.category || '' }, userId);
  return { ...r, printify_product_id: out.id };
}
// a print file larger than 5 MB goes to Printify by its address: a token for that one image (kept in the settings)
function printifyToken(mediaId) {
  const all = { ...(db.getSetting('dropship_print_tokens', {}) || {}) };
  if (!all[mediaId]) { all[mediaId] = crypto.randomBytes(16).toString('hex'); db.setSetting('dropship_print_tokens', all); }
  return all[mediaId];
}

// ------------------------------------------------------------------ the module's parts
const migrations = [{
  id: 'dropship_003_custom', version: '1.16.0', order: 82, description: 'Dropshipping: your designs on supplier products, and supplier products added by their id',
  up(db1) {
    db1.exec(`
      CREATE TABLE IF NOT EXISTS dropship_designs (product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE, kind TEXT NOT NULL DEFAULT 'image',
        media_id INTEGER, preview_id INTEGER, area TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', token TEXT NOT NULL UNIQUE, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS dropship_items (provider TEXT NOT NULL, item_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', cost_cents INTEGER, currency TEXT NOT NULL DEFAULT 'EUR',
        price_cents INTEGER, media_id INTEGER, url TEXT NOT NULL DEFAULT '', countries TEXT NOT NULL DEFAULT '', no_fuel INTEGER NOT NULL DEFAULT 0, weight_grams INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (provider, item_id));`);
  },
}];

// the print files: public (the supplier fetches them), only images attached as a design, by an unguessable token
function publicRoutes(app) {
  if (!app) return;
  app.get('/print-files/:token/:file', (req, res, next) => {
    const tok = String(req.params.token), m = /^(\d+)\.[a-z0-9]+$/.exec(String(req.params.file));
    if (!/^[a-f0-9]{32}$/.test(tok) || !m) return next();
    let ok = false;
    try { const r = d().prepare('SELECT media_id, preview_id FROM dropship_designs WHERE token = ?').get(tok); ok = !!r && [r.media_id, r.preview_id].includes(+m[1]); } catch { ok = false; }
    if (!ok) ok = (db.getSetting('dropship_print_tokens', {}) || {})[m[1]] === tok;
    const row = ok && d().prepare('SELECT * FROM media WHERE id = ?').get(+m[1]);
    if (!row) return next();
    const pf = printFile(row);
    if (!fs.existsSync(pf.file)) return next();
    res.setHeader('Content-Type', pf.mime || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    fs.createReadStream(pf.file).pipe(res);
  });
}

function apiRoutes(api, need, hooks) {
  const wrap = (fn) => async (req, res, next) => { try { res.json(await fn(req)); } catch (e) { next(e.status ? e : err(502, e.message)); } };
  const byIdProvider = (id) => { const p = hooks.byId(String(id || '')); if (!p || !p.byId) throw err(400, 'Products are added by id only for: ' + hooks.providers().filter((x) => x.byId).map((x) => x.id).join(', ')); return p; };
  api.get('/dropship/items', need, (req, res) => res.json({ items: items.list(req.query.provider ? String(req.query.provider) : null) }));
  api.post('/dropship/items', need, wrap(async (req) => {
    const b = req.body || {}, p = byIdProvider(b.provider);
    const item = items.save(p.id, b);
    if (b.import === false || b.import === '0') return { item };
    return { item, ...(await importItem(hooks, p.id, item.id, b, req.user && req.user.id)) };
  }));
  api.post('/dropship/items/:provider/:id/import', need, wrap((req) => importItem(hooks, byIdProvider(req.params.provider).id, req.params.id, req.body || {}, req.user && req.user.id)));
  api.delete('/dropship/items/:provider/:id', need, (req, res) => res.json({ ok: items.remove(req.params.provider, req.params.id) }));
  api.get('/dropship/products/:id/design', need, (req, res) => res.json({ design: designOut(+req.params.id) }));
  api.put('/dropship/products/:id/design', need, wrap(async (req) => ({ design: saveDesign(+req.params.id, req.body || {}) })));
  api.delete('/dropship/products/:id/design', need, (req, res) => res.json({ ok: dropDesign(+req.params.id) }));
  // Printify's catalogue: blueprints (what is printed on), their print providers, the variants and print areas
  api.get('/dropship/printify/blueprints', need, wrap(async (req) => { const { p, c } = hooks.ready('printify'); return { blueprints: await p.blueprints(c, { q: String(req.query.q || '') }) }; }));
  api.get('/dropship/printify/providers', need, wrap(async (req) => { const { p, c } = hooks.ready('printify'); return { providers: await p.printProviders(c, +req.query.blueprint) }; }));
  api.get('/dropship/printify/variants', need, wrap(async (req) => { const { p, c } = hooks.ready('printify'); return await p.blueprintVariants(c, +req.query.blueprint, +req.query.print_provider); }));
  api.post('/dropship/printify/create', need, wrap((req) => printifyCreate(hooks, req.body || {}, req.user && req.user.id)));
}

// ------------------------------------------------------------------ the screen: Dropshipping → Custom products
function mediaOptions(sel) {
  let rows = [];
  try { rows = d().prepare("SELECT id, filename, original FROM media WHERE (mime LIKE 'image/%' OR original_mime LIKE 'image/%') ORDER BY id DESC LIMIT 200").all(); } catch { rows = []; }
  return `<option value="">Choose an image…</option>${rows.map((m) => `<option value="${m.id}"${String(sel) === String(m.id) ? ' selected' : ''}>${esc(m.original || m.filename)} (#${m.id})</option>`).join('')}`;
}
function screen(req, res, hooks, { note = '', error = '' } = {}) {
  const fld = (label, input, hint = '') => `<label class="field"><span>${esc(label)}</span>${input}${hint ? `<small class="muted">${esc(hint)}</small>` : ''}</label>`;
  const byIdOn = hooks.providers().filter((p) => p.byId);
  const designable = hooks.providers().filter((p) => p.designs).map((p) => p.id);
  let rows = [];
  try { rows = d().prepare(`SELECT l.product_id, l.provider, l.supplier_product_id, p.name FROM dropship_links l JOIN products p ON p.id = l.product_id WHERE l.provider IN (${designable.map(() => '?').join(',') || "''"}) ORDER BY l.id DESC LIMIT 200`).all(...designable); } catch { rows = []; }
  const pfOn = (() => { try { hooks.ready('printify'); return true; } catch { return false; } })();
  const all = items.list();
  res.screen(`<div class="ds">${hooks.tabs('custom')}${note ? `<p class="ds-note">${esc(note)}</p>` : ''}${error ? `<p class="form-status err">${esc(error)}</p>` : ''}
  <form class="card" method="post" action="/admin/screen/dropship/custom/item">
    <h2>Add a product by its supplier id</h2>
    <p class="muted small">For suppliers whose API cannot list your designed products (Contrado, TrepStar): the product id or code at the supplier, what it costs you, a photo from the media library. It is imported into the shop with your markup (or the price you set).</p>
    <div class="ds-cols">${fld('Supplier', `<select name="provider">${byIdOn.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>`)}${fld('Product id at the supplier', '<input name="id" maxlength="80" required>')}${fld('Name', '<input name="title" maxlength="150" required>')}</div>
    <div class="ds-cols">${fld('Cost (what the supplier charges you)', '<input name="cost" inputmode="decimal" required placeholder="84.00">')}${fld('Currency of the cost', '<input name="currency" maxlength="3" placeholder="USD">')}${fld('Shop price in cents (empty: from your markup)', '<input name="price_cents" type="number" min="0">')}${fld('Weight (grams)', '<input name="weight_grams" type="number" min="0">')}</div>
    <div class="ds-cols">${fld('Photo', `<select name="image">${mediaOptions('')}</select>`)}${fld('Print file (your design)', `<select name="design_image">${mediaOptions('')}</select>`, 'Sent to the supplier with the order, or in the order note when you order by hand')}${fld('Ships to (country codes; empty: the supplier\'s countries)', '<input name="countries" placeholder="NL, BE, DE">')}</div>
    ${fld('Product page at the supplier', '<input name="url" type="url" placeholder="https://">')}
    ${fld('Description', '<textarea name="description" rows="3"></textarea>')}
    <input type="hidden" name="no_fuel" value="auto"><label class="check"><input type="checkbox" name="no_fuel" value="1"> Lighter: ships without fuel (ticked by itself for a lighter or Zippo)</label>
    <p><button class="btn btn-red">Save and import</button></p>
  </form>
  ${all.length ? `<div class="card"><h2>Products added by id</h2><table class="table"><thead><tr><th>Product</th><th>Supplier</th><th>Cost</th><th>Ships to</th><th></th></tr></thead><tbody>
    ${all.map((it) => `<tr><td>${esc(it.title)}${it.no_fuel ? ' <span class="pill">ships without fuel</span>' : ''}<br><small class="muted">${esc(it.id)}</small></td><td>${esc((hooks.byId(it.provider) || {}).name || it.provider)}</td><td>${(it.cost_cents / 100).toFixed(2)} ${esc(it.currency)}</td><td>${esc(it.countries.join(', ') || '–')}</td>
      <td><form method="post" action="/admin/screen/dropship/custom/item/${encodeURIComponent(it.provider)}/${encodeURIComponent(it.id)}/import"><button class="btn btn-sm">Import again</button></form></td></tr>`).join('')}</tbody></table></div>` : ''}
  <div class="card"><h2>Designs on imported products</h2>
    <p class="muted small">CJdropshipping print-on-demand products (and Contrado) print your design: choose the print file and, for CJ, the design area of the product (as CJ names it, e.g. LogoArea or Front). A print file is best a transparent PNG at full size; the original upload is sent.</p>
    ${rows.length ? rows.map((r) => { const dz = designOut(r.product_id) || {}; return `<form class="ds-design" method="post" action="/admin/screen/dropship/custom/design/${r.product_id}">
      <strong>${esc(r.name)}</strong> <small class="muted">${esc((hooks.byId(r.provider) || {}).name || r.provider)} ${esc(r.supplier_product_id)}</small>
      <div class="ds-cols">${fld('Kind', `<select name="kind">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}"${dz.kind === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}${fld('Print file', `<select name="image">${mediaOptions(dz.media_id)}</select>`)}${fld('Design area', `<input name="area" maxlength="60" value="${esc(dz.area || '')}" placeholder="LogoArea">`)}${fld('Text (text only)', `<input name="text" maxlength="100" value="${esc(dz.text || '')}">`)}${fld('Preview (POD 3.0)', `<select name="preview">${mediaOptions(dz.preview_id)}</select>`)}</div>
      <button class="btn btn-sm">Save design</button>${dz.kind ? ' <span class="pill">design attached</span>' : ''}</form>`; }).join('') : '<p class="muted">Import a CJdropshipping or Contrado product first.</p>'}
  </div>
  ${pfOn ? `<form class="card" method="post" action="/admin/screen/dropship/custom/printify">
    <h2>New Printify product with your design</h2>
    <p class="muted small">The blueprint is what is printed on (its number is in the address of the product in Printify's catalogue: printify.com/app/products/<b>5341</b>/…). Empty print provider: the first one that makes it. Your image goes on the front, centred.</p>
    <div class="ds-cols">${fld('Blueprint id', '<input name="blueprint_id" type="number" required>')}${fld('Print provider id', '<input name="print_provider_id" type="number">')}${fld('Name', '<input name="title" maxlength="150" required>')}${fld('Price at Printify (cents)', '<input name="price_cents" type="number" min="1" required>')}</div>
    <div class="ds-cols">${fld('Design image', `<select name="image" required>${mediaOptions('')}</select>`)}${fld('Print area', '<input name="position" placeholder="front">')}${fld('Variant ids (empty: all)', '<input name="variants" placeholder="45740, 45742">')}</div>
    <p><button class="btn btn-red">Create in Printify and import</button></p>
  </form>` : ''}
  </div>`, { title: 'Custom products' });
}

function screenRoutes(screens, hooks) {
  const go = (fn, ok) => async (req, res) => { try { const r = await fn(req); screen(req, res, hooks, { note: ok(r) }); } catch (e) { screen(req, res, hooks, { error: e.message }); } };
  const imported = (r) => `Imported ${r.imported.length} product${r.imported.length === 1 ? '' : 's'}: ${r.title}`;
  screens.get('/custom', (req, res) => screen(req, res, hooks));
  screens.post('/custom/item', go(async (req) => {
    const b = { ...req.body };
    b.no_fuel = Array.isArray(b.no_fuel) ? b.no_fuel.includes('1') : b.no_fuel === 'auto' ? undefined : b.no_fuel;
    if (b.image === '') delete b.image;
    const p = hooks.byId(String(b.provider || ''));
    if (!p || !p.byId) throw err(400, 'Choose a supplier');
    const item = items.save(p.id, b);
    return importItem(hooks, p.id, item.id, { design: b.design_image ? { image: b.design_image } : null }, req.user.id);
  }, imported));
  screens.post('/custom/item/:provider/:id/import', go((req) => importItem(hooks, req.params.provider, req.params.id, {}, req.user.id), imported));
  screens.post('/custom/design/:id', go(async (req) => { const b = { ...req.body }; for (const k of ['image', 'preview']) if (b[k] === '') delete b[k]; return saveDesign(+req.params.id, b); }, () => 'Design saved'));
  screens.post('/custom/printify', go((req) => printifyCreate(hooks, { ...req.body, variants: String(req.body.variants || '').split(/[\s,;]+/).filter(Boolean) }, req.user.id), imported));
}

module.exports = { migrations, KINDS, designFor, designOut, saveDesign, dropDesign, items, itemProduct, itemSearch, shipHelpers, addressOf, countriesOf, publicBase, publicRoutes, apiRoutes, screenRoutes, importItem, printifyCreate };
