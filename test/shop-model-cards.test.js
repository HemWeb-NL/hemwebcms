'use strict';
// Each phone case as its own product (15 Dec 2026, pepecoin.be: "it should show each phone case as a separate product").
// A supplier's phone case has its phones as its Size ("iPhone 11" …): the import names that option Model (Printful's
// PHONE-CASE, every size a phone, "Case for …"), products imported before are put right once (Size → Model, only where
// every size is a phone), and the colour cards are generalised to options that make their own product (shop setting
// split_options, default Colour and Model; colour_cards keeps working): a card per model, per colour × model, never per
// size, with the counts, sorting, links, the Buy dialog, the ItemList, the shop's search filter and the fast search
// following them. The product page shows the model picker as Model, chosen from the card; JSON-LD's variesBy only uses
// what Google takes (no model), each variant's name keeping its model.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client } = require('./helpers');
const { dropshipMock } = require('./fixtures/dropship-mock');
const V = require('../src/modules/shop/variants');

let srv, admin, dm, shopPath;
const anon = () => client(srv.base);
const mk = async (b) => { const r = await admin.post('/admin/api/shop/products', b); assert.equal(r.status, 201, r.text); return r.json.product; };
const cardsOf = (html) => (html.match(/<article class="card product[\s\S]*?<\/article>/g) || []);
const titleOf = (c) => /<h3><a href="[^"]*">([^<]+)<\/a><\/h3>/.exec(c)[1];
const hrefOf = (c) => /<h3><a href="([^"]*)">/.exec(c)[1].replace(/&amp;/g, '&');
const titles = (html) => cardsOf(html).map(titleOf);
const sql = (q, ...a) => { const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(path.join(srv.dataDir, 'cms.sqlite')); try { return d.prepare(q).all(...a); } finally { d.close(); } };
const run = (q, ...a) => { const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(path.join(srv.dataDir, 'cms.sqlite')); try { return d.prepare(q).run(...a); } finally { d.close(); } };
const restart = async () => { await srv.stop(); srv = await startServer({ ...dm.env }, { dataDir: srv.dataDir }); admin = client(srv.base); await admin.login(); };
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
const optsOf = (group) => sql('SELECT options FROM products WHERE group_key = ? ORDER BY id', group).map((r) => JSON.parse(r.options));

const MODELS = ['iPhone 11', 'iPhone 11 Pro', 'iPhone 12', 'iPhone 12 Pro', 'iPhone 13', 'iPhone 13 Pro Max'];
const SNAP = ['iPhone 11', 'iPhone 12', 'iPhone 13'];
const ids = {};
before(async () => {
  dm = await dropshipMock();
  srv = await startServer({ ...dm.env });
  admin = client(srv.base); await admin.login();
  // the one-time repair (shortly after the start) done first: the products below are as the old import made them
  assert.ok(await until(() => sql("SELECT value FROM settings WHERE key = 'shop_size_to_model'").length), 'the repair ran at the start');
  for (const p of (await admin.get('/admin/api/shop/products')).json.products) assert.equal((await admin.del('/admin/api/shop/products/' + p.id)).status, 200);
  // as the old import made them: the phones as the Size
  // a case in one finish for six phones
  for (const m of MODELS) ids[`pepe/${m}`] = (await mk({ name: `Pepe case – Glossy / ${m}`, price_cents: m.includes('Pro') ? 2495 : 1995, category: 'Phone cases', group_key: 'pepe-case',
    options: `Colour: Glossy, Size: ${m}`, image: `/img/pepe-${m.toLowerCase().replace(/ /g, '-')}.png` })).id;
  // a case in two finishes for three phones
  for (const f of ['Glossy', 'Matte']) for (const m of SNAP) ids[`snap/${f}/${m}`] = (await mk({ name: `Snap case – ${f} / ${m}`, price_cents: 1795, category: 'Phone cases', group_key: 'snap-case',
    options: `Colour: ${f}, Size: ${m}`, image: `/img/snap-${f.toLowerCase()}.png` })).id;
  // a hoodie in three colours × sizes; sizes never make their own product
  for (const c of ['Black', 'Navy', 'Green']) for (const sz of ['S', 'M', 'L']) ids[`hoodie/${c}/${sz}`] = (await mk({ name: `Pepe hoodie – ${c} / ${sz}`, price_cents: 3995, category: 'Hoodies', group_key: 'pepe-hoodie',
    options: `Colour: ${c}, Size: ${sz}`, image: `/img/${c.toLowerCase()}.png` })).id;
  // not to be touched by the repair: a phone among real sizes
  for (const sz of ['M', 'iPhone 11']) await mk({ name: `Odd bundle – ${sz}`, price_cents: 995, category: 'Accessories', group_key: 'odd', options: `Size: ${sz}` });
  const page = (await admin.post('/admin/api/pages', { title: 'Store' })).json.page;
  const p = (await admin.get('/admin/api/pages/' + page.id)).json.page;
  await admin.put(`/admin/api/pages/${page.id}/draft`, { rev: p.draft_rev, blocks: [{ type: 'products', data: { title: 'Store', filters: true, limit: 0 } }] });
  await admin.post(`/admin/api/pages/${page.id}/publish`);
  shopPath = page.path;
});
after(async () => { if (srv) await srv.stop(); if (dm) dm.close(); });

test('device models: recognised, and a phone case’s Size named Model (import naming)', async () => {
  for (const x of ['iPhone 11', 'iPhone 13 Pro Max', 'Samsung Galaxy S20', 'Galaxy S21 Ultra', 'Pixel 7', 'Google Pixel 8 Pro', 'Huawei P30', 'OnePlus 9', 'Xiaomi 13', 'Redmi Note 12', 'Moto G Power', 'Sony Xperia 10', 'Oppo Find X5', 'Nothing Phone (2)', 'AirPods Pro', 'iPad Air']) assert.equal(V.isDevice(x), true, x);
  for (const x of ['S', 'XL', '2XL', '11 oz', '30x40 cm', 'Motor', 'Black', 'One size', '']) assert.equal(V.isDevice(x), false, x);
  assert.equal(V.kindOf('Model'), 'model');
  for (const n of ['Phone model', 'Device', 'Toestel', 'Modell', 'Modèle']) assert.equal(V.kindOf(n), 'model', n);
  assert.deepEqual(V.modelOptions([{ Colour: 'Glossy', Size: 'iPhone 11' }, { Colour: 'Glossy', Size: 'iPhone 12' }]), [{ Colour: 'Glossy', Model: 'iPhone 11' }, { Colour: 'Glossy', Model: 'iPhone 12' }]);
  assert.deepEqual(Object.keys(V.modelOptions([{ Colour: 'Glossy', Size: 'iPhone 11' }])[0]), ['Colour', 'Model'], 'the key renamed where it stands');
  assert.deepEqual(V.modelOptions([{ Size: 'S' }, { Size: 'iPhone 11' }]), [{ Size: 'S' }, { Size: 'iPhone 11' }], 'a real size among them: stays');
  assert.deepEqual(V.modelOptions([{ Size: '6.1 inch' }, { Size: '6.7 inch' }], { type: ['PHONE-CASE'] }), [{ Size: '6.1 inch' }, { Size: '6.7 inch' }], 'measures are sizes, even on a phone case');
  assert.deepEqual(V.modelOptions([{ Size: 'Fold 5' }, { Size: 'Flip 5' }], { title: 'Clear Case for Samsung' }), [{ Model: 'Fold 5' }, { Model: 'Flip 5' }], '"Case for …": its sizes are phones');
  assert.deepEqual(V.modelOptions([{ Size: 'Fold 5' }], { category: 'Phone cases' }), [{ Model: 'Fold 5' }]);
  assert.deepEqual(V.modelOptions([{ Size: 'Fold 5' }], { category: 'Hoodies' }), [{ Size: 'Fold 5' }]);
  assert.deepEqual(V.splitNames(['Glossy / iPhone 11', 'Glossy / iPhone 12']), [{ Variant: 'Glossy', Model: 'iPhone 11' }, { Variant: 'Glossy', Model: 'iPhone 12' }], 'a column of phones from the names');
  // the generic import path (every supplier): the supplier's own options and the names
  const ds = require('../src/modules/dropship')._test;
  assert.deepEqual([...ds.variantOptions([{ id: '1', options: { color: 'Black', size: 'Samsung Galaxy S20' } }, { id: '2', options: { color: 'Black', size: 'Samsung Galaxy S21' } }]).values()], [{ Colour: 'Black', Model: 'Samsung Galaxy S20' }, { Colour: 'Black', Model: 'Samsung Galaxy S21' }]);
  assert.deepEqual([...ds.variantOptions([{ id: '1', options: { size: 'Fold 5' } }, { id: '2', options: { size: 'Flip 5' } }], { type: 'PHONE-CASE' }).values()], [{ Model: 'Fold 5' }, { Model: 'Flip 5' }]);
  assert.deepEqual([...ds.variantOptions([{ id: '1', options: { color: 'Black', size: 'S' } }, { id: '2', options: { color: 'Black', size: 'M' } }], { title: 'Tough Case for iPhone' }).values()], [{ Colour: 'Black', Size: 'S' }, { Colour: 'Black', Size: 'M' }], 'real sizes stay sizes');
});

test('the Printful import: a phone case’s phones as its Model, a tee’s sizes as its Size; a partial import again keeps one name', async () => {
  dm.printful.catalog[601] = { product: { id: 601, type: 'PHONE-CASE', type_name: 'Phone Case', title: 'Clear Case for iPhone®', main_category_id: 24, currency: 'EUR', description: 'A clear case.' },
    variants: ['iPhone 11', 'iPhone 12', 'iPhone 13'].map((m, i) => ({ id: 6010 + i, price: '9.00', color: 'Glossy', size: m })) };
  dm.printful.products.push({ id: 601, name: 'Pepecoin iPhone Case', thumbnail_url: `${dm.base}/img/case.png`, variants: ['iPhone 11', 'iPhone 12', 'iPhone 13'].map((m, i) => ({
    id: 60100 + i, variant_id: 6010 + i, product_id: 601, name: `Pepecoin iPhone Case - Glossy / ${m}`, sku: `CASE-${i}`, files: [{ type: 'preview', preview_url: `${dm.base}/img/case-${i}.png` }] })) });
  dm.printful.catalog[71] = { product: { id: 71, type: 'T-SHIRT', type_name: 'T-Shirt', title: 'Unisex Staple T-Shirt', main_category_id: 24, currency: 'EUR', description: 'A soft tee.' },
    variants: ['S', 'M'].map((sz, i) => ({ id: 7100 + i, price: '9.25', color: 'Black', size: sz })) };
  dm.printful.products.push({ id: 710, name: 'Pepe tee', thumbnail_url: `${dm.base}/img/tee.png`, variants: ['S', 'M'].map((sz, i) => ({
    id: 71000 + i, variant_id: 7100 + i, product_id: 71, name: `Pepe tee - Black / ${sz}`, sku: `TEE-${sz}` })) });
  const r = await admin.put('/admin/api/dropship/settings', { images_per_product: 1, providers: { printful: { enabled: true, api_key: 'pf-token', order_mode: 'draft' } } });
  assert.equal(r.status, 200, r.text);
  let imp = await admin.post('/admin/api/dropship/import', { provider: 'printful', id: '601' });
  assert.equal(imp.status, 200, imp.text);
  assert.deepEqual(optsOf('ds:printful:601'), ['iPhone 11', 'iPhone 12', 'iPhone 13'].map((m) => ({ Colour: 'Glossy', Model: m })));
  imp = await admin.post('/admin/api/dropship/import', { provider: 'printful', id: '710' });
  assert.equal(imp.status, 200, imp.text);
  assert.deepEqual(optsOf('ds:printful:710'), [{ Colour: 'Black', Size: 'S' }, { Colour: 'Black', Size: 'M' }]);
  // an older variant still with Size, the product imported again with one variant chosen: every variant has Model
  const first = sql("SELECT id FROM products WHERE group_key = 'ds:printful:601' ORDER BY id")[0].id;
  run('UPDATE products SET options = ? WHERE id = ?', JSON.stringify({ Colour: 'Glossy', Size: 'iPhone 11' }), first);
  imp = await admin.post('/admin/api/dropship/import', { provider: 'printful', id: '601', variants: ['60102'] });
  assert.equal(imp.status, 200, imp.text);
  assert.deepEqual(optsOf('ds:printful:601').map((o) => Object.keys(o).join('+')), ['Colour+Model', 'Colour+Model', 'Colour+Model']);
  // out of the way of the shop's cards below
  for (const g of ['ds:printful:601', 'ds:printful:710']) for (const x of sql('SELECT id FROM products WHERE group_key = ?', g)) assert.equal((await admin.del('/admin/api/shop/products/' + x.id)).status, 200);
});

test('the repair, once: Size → Model only for products whose sizes are all phones; again: nothing changes', async () => {
  assert.equal(optsOf('pepe-case')[0].Size, 'iPhone 11', 'as the old import made it (the repair ran at the start, before these)');
  assert.ok(sql("SELECT value FROM settings WHERE key = 'shop_size_to_model'").length, 'the done-flag');
  run("DELETE FROM settings WHERE key = 'shop_size_to_model'");
  await restart();
  assert.ok(await until(() => sql("SELECT value FROM settings WHERE key = 'shop_size_to_model'").length), 'done after the start');
  assert.deepEqual(optsOf('pepe-case'), MODELS.map((m) => ({ Colour: 'Glossy', Model: m })));
  assert.deepEqual(optsOf('snap-case').map((o) => Object.keys(o).join('+')), Array(6).fill('Colour+Model'));
  assert.deepEqual(optsOf('pepe-hoodie').map((o) => Object.keys(o).join('+')), Array(9).fill('Colour+Size'), 'real sizes: untouched');
  assert.deepEqual(optsOf('odd'), [{ Size: 'M' }, { Size: 'iPhone 11' }], 'a phone among real sizes: untouched');
  const flag = JSON.parse(sql("SELECT value FROM settings WHERE key = 'shop_size_to_model'")[0].value);
  assert.equal(flag.products, 2); assert.equal(flag.variants, 12);
  assert.equal(srv.log().split('\n').filter((l) => /\[shop\] phone models:/.test(l)).length, 1, 'one line in the log');
  assert.match(srv.log(), /\[shop\] phone models: Size named Model in 2 products \(12 variants\)/);
  // the search reads them again: the product page and its form say Model
  const html = (await anon().get('/product/pepe-case-glossy-iphone-11')).text;
  assert.match(html, /<legend>Model <abbr class="buy__req"/);
  // again (the flag removed): nothing left to do, nothing changed
  const before_ = sql('SELECT id, options, updated_at FROM products ORDER BY id');
  run("DELETE FROM settings WHERE key = 'shop_size_to_model'");
  await restart();
  assert.ok(await until(() => sql("SELECT value FROM settings WHERE key = 'shop_size_to_model'").length));
  assert.deepEqual(sql('SELECT id, options, updated_at FROM products ORDER BY id'), before_);
  assert.match(srv.log(), /\[shop\] phone models: Size named Model in 0 products \(0 variants\)/);
});

test('a card per model, and per colour × model; a hoodie per colour; never per size', async () => {
  const html = (await anon().get(shopPath)).text;
  const all = cardsOf(html);
  const pepe = all.filter((c) => /Pepe case/.test(c)), snap = all.filter((c) => /Snap case/.test(c)), hoodie = all.filter((c) => /Pepe hoodie/.test(c));
  assert.deepEqual(pepe.map(titleOf), MODELS.map((m) => `Pepe case – ${m}`), 'one finish: not in the name');
  assert.deepEqual(snap.map(titleOf), ['Glossy', 'Matte'].flatMap((f) => SNAP.map((m) => `Snap case – ${f} – ${m}`)));
  assert.deepEqual(hoodie.map(titleOf), ['Pepe hoodie – Black', 'Pepe hoodie – Navy', 'Pepe hoodie – Green']);
  for (const [i, m] of MODELS.entries()) {
    const c = pepe[i];
    assert.match(c, new RegExp(`<article class="card product is-model" data-product="${ids[`pepe/${m}`]}" data-model="${m}">`));
    assert.equal(hrefOf(c), `/product/pepe-case-glossy-${m.toLowerCase().replace(/ /g, '-')}?model=${encodeURIComponent(m)}`);
    assert.match(c, new RegExp(`data-buy="${ids[`pepe/${m}`]}"[^>]*data-buy-with="model=${encodeURIComponent(m)}"`), `${m}: Buy with that model`);
    assert.match(c, new RegExp(`alt="Pepe case – ${m}"`));
    assert.doesNotMatch(c, /price-from/, 'one price per model');
  }
  assert.match(pepe[1], /data-cents="2495"/, 'a Pro its own price');
  assert.equal(hrefOf(snap[4]), '/product/snap-case-matte-iphone-12?colour=Matte&model=iPhone%2012');
  assert.match(snap[4], /<article class="card product is-colour is-model" data-product="\d+" data-colour="Matte" data-model="iPhone 12">/);
  assert.match(snap[4], /data-buy-with="colour=Matte&amp;model=iPhone%2012"/);
  assert.equal(hrefOf(hoodie[1]), '/product/pepe-hoodie-navy-s?colour=Navy', 'the hoodie as before');
  assert.match(hoodie[1], /<span class="price-from">|<strong class="price" data-cents="3995">/);
  // the counts, the ItemList and a block's limit follow
  const nav = /<nav class="shop-cats[\s\S]*?<\/nav>/.exec(html)[0].replace(/<svg[\s\S]*?<\/svg>/g, '');
  assert.match(nav, /cat=Phone\+cases#products">Phone cases <small>12<\/small>/);
  assert.match(nav, /cat=Hoodies#products">Hoodies <small>3<\/small>/);
  const list = JSON.parse(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema.org","@type":"ItemList"[\s\S]*?)<\/script>/.exec(html)[1]);
  assert.equal(list.itemListElement.length, 6 + 6 + 3 + 1, 'one entry per card (and the odd bundle)');
  assert.ok(list.itemListElement.some((x) => x.url.endsWith('/product/pepe-case-glossy-iphone-11?model=iPhone%2013')), 'a model card: the product page with that model');
  assert.ok(list.itemListElement.some((x) => x.url.endsWith('?colour=Matte&model=iPhone%2012')));
  assert.equal(cardsOf((await anon().get(shopPath + '?cat=Phone+cases')).text).length, 12);
  assert.match((await anon().get(shopPath + '?cat=Phone+cases')).text, /<meta name="description" content="Phone cases: 12 products/);
  // sorting: the Pro models (dearer) first
  assert.deepEqual(titles((await anon().get(shopPath + '?sort=price_desc&cat=Phone+cases')).text).slice(0, 3), ['Pepe case – iPhone 11 Pro', 'Pepe case – iPhone 12 Pro', 'Pepe case – iPhone 13 Pro Max']);
  // the shop's search filter: a model named finds its cards
  assert.deepEqual(titles((await anon().get(shopPath + '?q=iphone+12')).text), ['Pepe case – iPhone 12', 'Pepe case – iPhone 12 Pro', 'Snap case – Glossy – iPhone 12', 'Snap case – Matte – iPhone 12']);
  assert.deepEqual(titles((await anon().get(shopPath + '?q=matte+iphone+13')).text), ['Snap case – Matte – iPhone 13']);
  // related products on the hoodie's page: every phone case model, never the hoodie's own
  const rel = (await anon().get('/product/pepe-hoodie-black-s')).text.split('id="pd-related-h"')[1];
  assert.doesNotMatch(rel, /Pepe hoodie/);
});

test('the product page and the Buy dialog: the model picker as Model, chosen from the card', async () => {
  let html = (await anon().get('/product/pepe-case-glossy-iphone-12?model=iPhone%2012')).text;
  assert.match(html, /<link rel="canonical" href="[^"]*\/product\/pepe-case-glossy-iphone-11"/, 'one page: the canonical address stays the product’s');
  assert.match(html, /<fieldset class="buy__opt is-model" data-opt="Model" data-kind="model">/);
  assert.match(html, /<legend>Model <abbr class="buy__req"[^>]*>\*<\/abbr><span class="buy__chosen" data-opt-chosen>: iPhone 12<\/span><\/legend>/);
  assert.match(html, /value="iPhone 12" data-opt-input="Model" checked/);
  assert.equal((html.match(/data-opt-input="Model"/g) || []).length, 6, 'every phone');
  assert.match(html, /<button type="submit" class="btn btn-red buy__add" data-buy-add aria-describedby="[^"]+">/, 'Add to cart ready');
  // without a model: the visitor chooses one (never preselected)
  html = (await anon().get('/product/pepe-case-glossy-iphone-12')).text;
  assert.doesNotMatch(html, /data-opt-input="Model" checked/);
  assert.match(html, /data-buy-hint role="status">[\s\S]*?<span>Choose a model<\/span>/);
  // ?colour=&model= on the two-finish case: the variant with both
  html = (await anon().get('/product/snap-case-glossy-iphone-11?colour=Matte&model=iPhone%2013')).text;
  assert.match(html, /value="Matte" data-opt-input="Colour" checked/);
  assert.match(html, /value="iPhone 13" data-opt-input="Model" checked/);
  // the Buy dialog with the card's options (shop.js adds data-buy-with)
  let r = await anon().get(`/shop-api/product/${ids['pepe/iPhone 12']}/buy?lang=en&model=iPhone%2012`);
  assert.equal(r.status, 200);
  assert.match(r.json.html, /value="iPhone 12" data-opt-input="Model" checked/);
  assert.match(r.json.html, /class="btn btn-ghost-dark buy__view" href="\/product\/pepe-case-glossy-iphone-12\?model=iPhone%2012"/);
  r = await anon().get(`/shop-api/product/${ids['pepe/iPhone 12']}/buy?lang=en`);
  assert.doesNotMatch(r.json.html, /data-opt-input="Model" checked/, 'without the card’s options: to choose');
  r = await anon().get(`/shop-api/product/${ids['snap/Matte/iPhone 13']}/buy?lang=en&colour=Matte&model=iPhone%2013`);
  assert.match(r.json.html, /value="Matte" data-opt-input="Colour" checked/);
  assert.match(r.json.html, /value="iPhone 13" data-opt-input="Model" checked/);
  // in Dutch: Model, "Kies een model"
  const ux = require('../src/modules/shop/i18n-shop-ux.nl.json');
  assert.equal(ux['Model (option)'], 'Model');
  assert.equal(ux['Choose a model'], 'Kies een model');
  r = await anon().get(`/shop-api/product/${ids['pepe/iPhone 12']}/buy?lang=nl`);
  assert.match(r.json.html, /<legend>Model <abbr class="buy__req" title="verplicht"/);
  assert.match(r.json.html, /<span>Kies een model<\/span>/);
});

test('JSON-LD: variesBy only what Google takes (no model); each variant’s name with its model', async () => {
  const ld = (html) => JSON.parse(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema.org","@type":"ProductGroup"[\s\S]*?)<\/script>/.exec(html)[1]);
  let g = ld((await anon().get('/product/pepe-case-glossy-iphone-11')).text);
  assert.deepEqual(g.variesBy, ['https://schema.org/color'], 'the phones left out');
  assert.deepEqual(g.hasVariant.map((v) => v.name), MODELS.map((m) => `Pepe case – Glossy / ${m}`));
  assert.ok(g.hasVariant.every((v) => v.size === undefined), 'a phone is no size');
  g = ld((await anon().get('/product/snap-case-glossy-iphone-11')).text);
  assert.deepEqual(g.variesBy, ['https://schema.org/color']);
  assert.equal(g.hasVariant[4].color, 'Matte');
  g = ld((await anon().get('/product/pepe-hoodie-black-s')).text);
  assert.deepEqual(g.variesBy, ['https://schema.org/size', 'https://schema.org/color']);
});

test('the fast search: a model named leads to that model', async () => {
  let r = (await anon().get('/search.json?q=pepe+case+iphone+13')).json;
  let items = r.groups.find((g) => g.kind === 'product').items;
  assert.equal(items[0].url, '/product/pepe-case-glossy-iphone-11?model=iPhone%2013');
  assert.equal(items[0].image, '/img/pepe-iphone-13.png');
  r = (await anon().get('/search.json?q=snap+case+matte+iphone+12')).json;
  items = r.groups.find((g) => g.kind === 'product').items;
  assert.equal(items[0].url, '/product/snap-case-glossy-iphone-11?colour=Matte&model=iPhone%2012', 'a colour and a model');
  r = (await anon().get('/search.json?q=pepe+case+iphone+13+pro+max')).json;
  assert.equal(r.groups.find((g) => g.kind === 'product').items[0].url, '/product/pepe-case-glossy-iphone-11?model=iPhone%2013%20Pro%20Max', 'the most words');
  r = (await anon().get('/search.json?q=pepe+hoodie+navy')).json;
  assert.equal(r.groups.find((g) => g.kind === 'product').items[0].url, '/product/pepe-hoodie-black-s?colour=Navy', 'colours as before');
});

test('the setting: Colour and Model by default; partly off; off; in the admin with Dutch texts', async () => {
  let s = (await admin.get('/admin/api/shop/settings')).json.settings;
  assert.deepEqual(s.split_options, ['Colour', 'Model']);
  assert.equal(s.colour_cards, true);
  assert.deepEqual(s.split_names.map((x) => x.name), ['Colour', 'Model'], 'the names the products use, sizes left out');
  assert.equal(s.split_names.find((x) => x.name === 'Model').products, 2);
  const count = async () => { const all = cardsOf((await anon().get(shopPath)).text); return ['Pepe case', 'Snap case', 'Pepe hoodie'].map((n) => all.filter((c) => c.includes(n)).length); };
  try {
    // models only: the hoodie one card with its colours as dots, the snap case per phone
    s = (await admin.put('/admin/api/shop/settings', { split_options: ['Model'] })).json.settings;
    assert.equal(s.colour_cards, false, 'Colour and colour_cards in step');
    assert.deepEqual(await count(), [6, 3, 1]);
    const all = cardsOf((await anon().get(shopPath)).text);
    assert.equal((all.find((c) => c.includes('Pepe hoodie')).match(/data-swatch="/g) || []).length, 3);
    assert.equal(titleOf(all.find((c) => c.includes('Snap case'))), 'Snap case – iPhone 11');
    // colours only (the old colour cards): the phone cases one card per finish
    s = (await admin.put('/admin/api/shop/settings', { split_options: ['Colour'] })).json.settings;
    assert.equal(s.colour_cards, true);
    assert.deepEqual(await count(), [1, 2, 3]);
    // colour_cards alone (older clients) keeps working, Model kept
    s = (await admin.put('/admin/api/shop/settings', { split_options: ['Colour', 'Model', 'Size'] })).json.settings;
    assert.deepEqual(s.split_options, ['Colour', 'Model'], 'sizes never');
    s = (await admin.put('/admin/api/shop/settings', { colour_cards: false })).json.settings;
    assert.deepEqual(s.split_options, ['Model']);
    assert.deepEqual(await count(), [6, 3, 1]);
    // off: one card per product
    await admin.put('/admin/api/shop/settings', { split_options: [] });
    assert.deepEqual(await count(), [1, 1, 1]);
    assert.match((await anon().get(shopPath)).text.replace(/<svg[\s\S]*?<\/svg>/g, ''), /Phone cases <small>2<\/small>/);
    // and the Buy button of a card without split options opens the dialog to choose
    assert.doesNotMatch(cardsOf((await anon().get(shopPath)).text).find((c) => c.includes('Pepe case')), /data-buy-with/);
  } finally { await admin.put('/admin/api/shop/settings', { colour_cards: true, split_options: ['Colour', 'Model'] }); }
  assert.deepEqual(await count(), [6, 6, 3]);
  // the admin: a checkbox per option name, in Dutch too
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin', 'shop-admin.js'), 'utf8');
  assert.match(js, /name: 'colour_cards', type: 'checkbox', label: 'Show each colour as its own product'/);
  assert.match(js, /label: 'Show each model as its own product'/);
  assert.match(js, /split_options: \(v\.colour_cards \? \['Colour'\] : \[\]\)\.concat/);
  const nl = require('../src/modules/shop/i18n-shop-catalog.nl.json');
  assert.equal(nl['Show each model as its own product'], 'Elk model als een eigen product tonen');
  assert.equal(nl['Show each “{}” as its own product'], 'Elke „{}” als een eigen product tonen');
});
