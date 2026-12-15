'use strict';
// Each colour its own photo (10 Dec 2026): a Printful product in 3 colours and 2 sizes whose colour mockups are all in
// the gallery gets each colour's own mockup (not the gallery's first photo for every colour), a photo of the gallery
// that cannot be fetched does not shift the others, importing again adds no copies to the media library, products
// imported the old way are put right once after a start (prices, names and a photo chosen by hand stay; a supplier that
// cannot be reached is asked again later), and the buy form's photo follows a colour chosen before its size.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { startServer, client } = require('./helpers');
const { dropshipMock } = require('./fixtures/dropship-mock');

let srv, admin, dm;
const COLOURS = ['Black', 'Navy', 'Forest Green'];
const slug = (c) => c.toLowerCase().replace(/\s+/g, '-');
const mock = (c) => `${dm.base}/img/tee-${slug(c)}.png`;
before(async () => {
  dm = await dropshipMock();
  dm.printful.catalog[71] = { product: { id: 71, type: 'T-SHIRT', type_name: 'T-Shirt', title: 'Unisex Staple T-Shirt | Bella + Canvas 3001', main_category_id: 24, currency: 'EUR', description: 'A soft tee.' },
    variants: COLOURS.flatMap((c, i) => ['S', 'M'].map((sz, j) => ({ id: 4000 + i * 10 + j, price: sz === 'M' ? '9.50' : '9.25' }))) };
  // the thumbnail cannot be fetched; every colour's mockup is in the gallery (thumbnail + 3 mockups = 4 photos)
  dm.printful.products.push({ id: 700, name: 'Pepe tee', thumbnail_url: `${dm.base}/missing/tee-thumb.png`, variants: COLOURS.flatMap((c, i) => ['S', 'M'].map((sz, j) => ({
    id: 7000 + i * 10 + j, variant_id: 4000 + i * 10 + j, product_id: 71, name: `Pepe tee - ${c} / ${sz}`, sku: `TEE-${slug(c)}-${sz}`,
    files: [{ type: 'default', preview_url: `${dm.base}/img/design.png` }, { type: 'preview', preview_url: mock(c) }] }))) });
  srv = await startServer({ ...dm.env });
  admin = client(srv.base); await admin.login();
  const r = await admin.put('/admin/api/dropship/settings', { images_per_product: 4, providers: { printful: { enabled: true, api_key: 'pf-token', order_mode: 'draft' } } });
  assert.equal(r.status, 200, r.text);
});
after(async () => { if (srv) await srv.stop(); dm.close(); });

const media = async () => (await admin.get('/admin/api/media')).json.media;
const tees = async () => {
  const links = (await admin.get('/admin/api/dropship/products')).json.products.filter((l) => l.supplier_product_id === '700');
  const ps = (await admin.get('/admin/api/shop/products')).json.products;
  return links.map((l) => ({ ...ps.find((p) => p.id === l.product_id), variant: l.supplier_variant_id })).sort((a, b) => a.id - b.id);
};
const sql = (q, ...a) => { const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(path.join(srv.dataDir, 'cms.sqlite')); try { return d.prepare(q).all(...a); } finally { d.close(); } };
const run = (q, ...a) => { const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(path.join(srv.dataDir, 'cms.sqlite')); try { return d.prepare(q).run(...a); } finally { d.close(); } };
// the photo each variant should have: the media row imported from its colour's mockup
const own = (ms, c) => { const m = ms.find((x) => x.source_url === mock(c)); assert.ok(m, `the ${c} mockup is in the library`); return m.url || `/uploads/${m.filename}`; };
const restart = async () => { await srv.stop(); srv = await startServer({ ...dm.env }, { dataDir: srv.dataDir }); admin = client(srv.base); await admin.login(); };
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };

test('every colour gets its own photo, also when its mockup is in the gallery; importing again adds no copies', async () => {
  const imp = await admin.post('/admin/api/dropship/import', { provider: 'printful', id: '700' });
  assert.equal(imp.status, 200, imp.text);
  assert.equal(imp.json.imported.length, 6);
  assert.equal(imp.json.images, 3, 'the thumbnail could not be fetched: the three mockups');
  const ms = await media();
  const list = await tees();
  assert.equal(list.length, 6);
  for (const p of list) {
    const c = COLOURS.find((x) => p.options.Colour === x);
    assert.ok(c, `a colour on ${p.name}`);
    assert.equal(p.image, own(ms, c), `${p.name} shows the ${c} photo`);
  }
  assert.equal(new Set(list.map((p) => p.image)).size, 3, 'three colours, three photos');
  assert.deepEqual(list[0].images, COLOURS.map((c) => own(ms, c)), 'the gallery: the photos that could be fetched, in order');
  // importing again: the same products, the same photos, no new media rows
  const again = await admin.post('/admin/api/dropship/import', { provider: 'printful', id: '700' });
  assert.equal(again.status, 200, again.text);
  assert.deepEqual(again.json.imported.map((x) => x.product_id).sort(), list.map((p) => p.id).sort());
  assert.equal((await media()).length, ms.length, 'no copies of the photos');
  assert.deepEqual((await tees()).map((p) => p.image), list.map((p) => p.image));
});

test('products imported the old way get their own photos once after a start; prices, names and a hand-picked photo stay', async () => {
  const ms = await media(), list = await tees();
  const first = list[0].images[0];   // the old import: the gallery's first photo for every colour
  const hand = list.find((p) => p.options.Colour === 'Forest Green' && p.options.Size === 'M');
  for (const p of list) run('UPDATE products SET image = ? WHERE id = ?', p === hand ? '/uploads/chosen-by-hand.png' : first, p.id);
  run('UPDATE products SET price_cents = 1234, name = ? WHERE id = ?', 'Renamed by hand', list[2].id);
  run("DELETE FROM settings WHERE key = 'dropship_variant_photos'");
  const before = (await tees()).map((p) => ({ id: p.id, price: p.price_cents, name: p.name, stock: p.stock }));

  // the supplier cannot be reached: nothing changes, it is not marked done
  dm.printful.down = true;
  await restart();
  assert.ok(await until(() => /variant photos: .*not reached/.test(srv.log())), srv.log());
  assert.deepEqual(sql("SELECT key FROM settings WHERE key = 'dropship_variant_photos'"), [], 'not done: asked again later');
  assert.ok((await tees()).filter((p) => p.id !== hand.id).every((p) => p.image === first));

  // reachable again: put right at the next start, once
  dm.printful.down = false;
  await restart();
  assert.ok(await until(async () => (await tees()).filter((p) => p.options.Colour === 'Navy').every((p) => p.image === own(ms, 'Navy'))), srv.log());
  const now = await tees();
  for (const p of now) {
    if (p.id === hand.id) { assert.equal(p.image, '/uploads/chosen-by-hand.png', 'a photo chosen by hand stays'); continue; }
    assert.equal(p.image, own(ms, p.options.Colour), `${p.name}: its own colour`);
  }
  assert.deepEqual(now.map((p) => ({ id: p.id, price: p.price_cents, name: p.name, stock: p.stock })), before, 'prices, names and stock untouched');
  assert.equal(now.find((p) => p.id === list[2].id).price_cents, 1234);
  assert.equal((await media()).length, ms.length, 'the photos from the library, not fetched again');
  assert.match(srv.log(), /\[dropship\] variant photos: 3 variants of 1 product given their own photo/);
  const done = sql("SELECT value FROM settings WHERE key = 'dropship_variant_photos'");
  assert.equal(done.length, 1, 'marked done');

  // done: a later start leaves a photo alone
  run('UPDATE products SET image = ? WHERE id = ?', first, now[0].id);
  await restart();
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal((await tees())[0].image, first, 'once only');
});

test('the buy form: the photo of a colour chosen before its size (shop.js)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'shop', 'shop.js'), 'utf8');
  const fn = /\n {2}function variantPhoto\(data, sel\) \{[\s\S]*?\n {2}\}\n/.exec(src);
  assert.ok(fn, 'variantPhoto is in shop.js');
  const variantPhoto = vm.runInNewContext(`(function () {${fn[0]}; return variantPhoto; })()`);
  const data = { opts: [{ name: 'Colour' }, { name: 'Size' }], v: [] };
  for (const c of ['Black', 'Navy', 'Green']) for (const s of ['S', 'M']) data.v.push({ o: { Colour: c, Size: s }, img: c === 'Green' && s === 'S' ? '' : `/uploads/${c}.webp` });
  assert.equal(variantPhoto(data, { Colour: null, Size: null }), null, 'nothing chosen: the photo stays');
  assert.equal(variantPhoto(data, { Colour: 'Navy', Size: null }), '/uploads/Navy.webp', 'a colour without a size: its photo');
  assert.equal(variantPhoto(data, { Colour: 'Navy', Size: 'M' }), '/uploads/Navy.webp');
  assert.equal(variantPhoto(data, { Colour: 'Green', Size: null }), '/uploads/Green.webp', 'the first of that colour with a photo');
  assert.equal(variantPhoto(data, { Colour: 'Green', Size: 'S' }), null, 'the chosen variant has no photo of its own');
  assert.equal(variantPhoto(data, { Colour: null, Size: 'M' }), '/uploads/Black.webp');
  // in update(): dispatched only when the photo changes, and at the start for a colour chosen already
  assert.match(src, /var ph = variantPhoto\(data, sel\);\s*if \(ph && ph !== photo\)/);
  assert.ok(src.indexOf("$$('[data-buy-form]').forEach(initBuy)") > src.indexOf("document.addEventListener('hw:variant-image'"), 'the gallery listens before the product page form starts');
});
