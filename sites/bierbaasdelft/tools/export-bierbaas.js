'use strict';
// Exports the catalog of the old Bier Baas Delft shop (Express + SQLite) for the move to HemWeb CMS:
//   node tools/export-bierbaas.js <folder of the old shop>
// Writes modules/bierbaas/import/catalog.json (categories, products, delivery areas) and copies the product photos,
// the header photos and the logo to modules/bierbaas/import/media/, and the postal code shapes of the map to
// modules/bierbaas/import/pc4.json. The site module imports them once (modules/bierbaas/index.js).
const fs = require('fs');
const path = require('path');
const Database = require(path.join(__dirname, '..', '..', '..', 'src', 'core', 'sqlite'));   // the CMS's SQLite (built into Node)

const from = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', '..', '..', 'bierbaasdelft'));
const out = path.join(__dirname, '..', 'modules', 'bierbaas', 'import');
const media = path.join(out, 'media');
fs.mkdirSync(media, { recursive: true });

const db = new Database(path.join(from, 'data', 'bierbaas.db'), { readonly: true });
const categories = db.prepare('SELECT name, slug, description, motif, sort FROM categories ORDER BY sort, id').all();
const cat = new Map(db.prepare('SELECT id, slug FROM categories').all().map((c) => [c.id, c.slug]));
const products = db.prepare('SELECT * FROM products ORDER BY id').all().map((p) => ({
  slug: p.slug, name: p.name, brand: p.brewery || '', style: p.style || '', category: cat.get(p.category_id) || '',
  abv: p.abv, volume_ml: p.volume_ml, pack_size: p.pack_size || 1, deposit_cents: p.deposit_cents || 0,
  price_cents: p.price_cents, regular_cents: p.regular_cents || null, stock: p.stock, active: !!p.active, featured: !!p.featured,
  description: p.description || '', image: p.image ? path.basename(p.image) : '',
}));
const areas = db.prepare('SELECT name, pc_from, pc_to, active, sort FROM delivery_areas ORDER BY sort, id').all()
  .map((a) => ({ name: a.name, from: a.pc_from, to: a.pc_to, active: !!a.active }));

let copied = 0;
for (const p of products) {
  if (!p.image) continue;
  const src = path.join(from, 'uploads', p.image);
  if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(media, p.image)); copied++; } else { console.warn('missing photo', p.image); p.image = ''; }
}
for (const f of fs.readdirSync(path.join(from, 'public', 'img', 'hero'))) fs.copyFileSync(path.join(from, 'public', 'img', 'hero', f), path.join(media, 'bbd-' + f));
for (const f of ['logo.png', 'og.jpg']) if (fs.existsSync(path.join(from, 'public', 'img', f))) fs.copyFileSync(path.join(from, 'public', 'img', f), path.join(media, 'bbd-' + f));
const shapes = path.join(from, 'data', 'postcodegebieden.json');
if (fs.existsSync(shapes)) {
  const c = JSON.parse(fs.readFileSync(shapes, 'utf8'));
  fs.writeFileSync(path.join(out, 'pc4.json'), JSON.stringify({ bbox: c.bbox, year: c.year, shapes: c.shapes }));
}
fs.writeFileSync(path.join(out, 'catalog.json'), JSON.stringify({ exported_at: new Date().toISOString(), categories, products, areas }, null, 1) + '\n');
// sizes of the images for the media library
(async () => {
  const sharp = require(require.resolve('sharp', { paths: [process.cwd(), path.join(__dirname, '..', '..', '..')] }));
  const sizes = {};
  for (const f of fs.readdirSync(media).sort()) {
    const m = await sharp(path.join(media, f)).metadata();
    sizes[f] = { width: m.width, height: m.height, size: fs.statSync(path.join(media, f)).size };
  }
  fs.writeFileSync(path.join(out, 'media.json'), JSON.stringify(sizes, null, 1) + '\n');
})().catch((e) => { console.error(e); process.exitCode = 1; });
console.log(`${products.length} products, ${categories.length} categories, ${areas.length} delivery areas, ${copied} photos → ${path.relative(process.cwd(), out)}`);
