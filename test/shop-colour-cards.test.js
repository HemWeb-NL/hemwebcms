'use strict';
// Each colour as its own product (15 Dec 2026, shop setting colour_cards, on by default): a product with variants in
// several colours has a card per colour in the shop, its categories, the Products blocks and related products (that
// colour's photo, name, prices and stock; its link and Buy button with that colour chosen), the counts, sorting, the
// search filter and the ItemList follow them; the product page stays one page. Off: one card per product with swatches.
// Also: the fast search leads to a colour named in the query, and the swatches' CSS outranks a theme's button rules.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client } = require('./helpers');
const engine = require('../src/modules/search/engine');

let srv, admin, shopPath, cheapPath;
const anon = () => client(srv.base);
const mk = async (b) => { const r = await admin.post('/admin/api/shop/products', b); assert.equal(r.status, 201, r.text); return r.json.product; };
const cardsOf = (html) => (html.match(/<article class="card product[\s\S]*?<\/article>/g) || []);
const titleOf = (c) => /<h3><a href="[^"]*">([^<]+)<\/a><\/h3>/.exec(c)[1];
const hrefOf = (c) => /<h3><a href="([^"]*)">/.exec(c)[1].replace(/&amp;/g, '&');
const titles = (html) => cardsOf(html).map(titleOf);
const COLOURS = ['Black', 'White', 'Navy', 'Forest Green', 'Heather Grey'];
const ids = {};
const page = async (title, data) => {
  const pg = (await admin.post('/admin/api/pages', { title })).json.page;
  const p = (await admin.get('/admin/api/pages/' + pg.id)).json.page;
  await admin.put(`/admin/api/pages/${pg.id}/draft`, { rev: p.draft_rev, blocks: [{ type: 'products', data }] });
  await admin.post(`/admin/api/pages/${pg.id}/publish`);
  return pg.path;
};

before(async () => {
  srv = await startServer();
  admin = client(srv.base); await admin.login();
  // the demo shop's products out of the way
  for (const p of (await admin.get('/admin/api/shop/products')).json.products) assert.equal((await admin.del('/admin/api/shop/products/' + p.id)).status, 200);
  // a hoodie in five colours × three sizes (L dearer; Navy the same price in every size; Heather Grey sold out)
  for (const c of COLOURS) for (const sz of ['S', 'M', 'L']) {
    const p = await mk({ name: `Surfer hoodie – ${c} / ${sz}`, summary: 'Soft', price_cents: c === 'Navy' ? 4495 : sz === 'L' ? 4995 : 4495, category: 'Hoodies', group_key: 'surfer',
      options: `Colour: ${c}, Size: ${sz}`, image: `/img/surfer-${c.toLowerCase().replace(/ /g, '-')}.png`, stock: c === 'Heather Grey' ? 0 : null });
    ids[`${c}/${sz}`] = p.id;
  }
  // a cap in one colour only: one product as before; a mug without variants
  for (const sz of ['S/M', 'L/XL']) await mk({ name: `Frog cap – Black / ${sz}`, price_cents: 1995, category: 'Caps', group_key: 'cap', options: `Colour: Black, Size: ${sz}`, image: '/img/cap.png' });
  await mk({ name: 'Frog mug', price_cents: 995, category: 'Mugs', image: '/img/mug.png' });
  shopPath = await page('Store', { title: 'Store', filters: true, limit: 0 });
  cheapPath = await page('Cheap first', { title: 'Cheap', sort: 'price_asc', limit: 3 });
});
after(async () => { if (srv) await srv.stop(); });

test('the setting: on by default, in the shop settings; off and on again', async () => {
  const s = (await admin.get('/admin/api/shop/settings')).json.settings;
  assert.equal(s.colour_cards, true, 'on by default');
  assert.equal((await admin.put('/admin/api/shop/settings', { colour_cards: false })).json.settings.colour_cards, false);
  assert.equal((await admin.put('/admin/api/shop/settings', { colour_cards: true })).json.settings.colour_cards, true);
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin', 'shop-admin.js'), 'utf8');
  assert.match(js, /name: 'colour_cards', type: 'checkbox', label: 'Show each colour as its own product'/);
  const nl = require('../src/modules/shop/i18n-shop-catalog.nl.json');
  assert.equal(nl['Show each colour as its own product'], 'Elke kleur als een eigen product tonen');
});

test('a card per colour: its photo, name, prices and link; sold out marked; one colour or none stays one card', async () => {
  const html = (await anon().get(shopPath)).text;
  const all = cardsOf(html);
  const hoodies = all.filter((c) => /Surfer hoodie/.test(c));
  assert.deepEqual(hoodies.map(titleOf), COLOURS.map((c) => `Surfer hoodie – ${c}`));
  for (const [i, c] of COLOURS.entries()) {
    const card = hoodies[i], slug = c.toLowerCase().replace(/ /g, '-');
    assert.match(card, new RegExp(`<article class="card product is-colour" data-product="\\d+" data-colour="${c}">`));
    assert.match(card, new RegExp(`src="/img/surfer-${slug}\\.png"`), `${c}: its own photo`);
    assert.match(card, new RegExp(`alt="Surfer hoodie – ${c}"`), `${c}: the photo's alt text names the colour`);
    assert.equal(hrefOf(card), `/product/surfer-hoodie-${slug}-s?colour=${encodeURIComponent(c)}`, `${c}: the product page with the colour chosen`);
    assert.doesNotMatch(card, /product__swatches/, `${c}: no swatches`);
  }
  // prices: "from" only where the sizes differ in price
  assert.match(hoodies[0], /<span class="price-from">from<\/span> <strong class="price" data-cents="4495">/);
  assert.doesNotMatch(hoodies[2], /price-from/, 'Navy costs the same in every size');
  // the Buy button: a variant of that colour (the dialog opens with it chosen)
  assert.match(hoodies[0], new RegExp(`data-buy="${ids['Black/S']}"[^>]*data-name="Surfer hoodie – Black" data-url="/product/surfer-hoodie-black-s\\?colour=Black"`));
  assert.match(hoodies[2], new RegExp(`data-buy="${ids['Navy/S']}"`));
  // sold out: marked as the shop marks a sold-out product, no Buy button
  assert.match(hoodies[4], /<span class="product__badge is-out">Sold out<\/span>/);
  assert.doesNotMatch(hoodies[4], /data-buy=/);
  // a product in one colour, and one without variants: one card, as before
  assert.deepEqual(all.filter((c) => /Frog/.test(c)).map(titleOf), ['Frog cap', 'Frog mug']);
  assert.ok(all.filter((c) => /Frog/.test(c)).every((c) => !/is-colour|\?colour=/.test(c)));
});

test('counts, sorting, a limit and the search filter count the colour cards; the ItemList lists them', async () => {
  let html = (await anon().get(shopPath)).text;
  const nav = /<nav class="shop-cats[\s\S]*?<\/nav>/.exec(html)[0].replace(/<svg[\s\S]*?<\/svg>/g, '');
  assert.match(nav, /cat=Hoodies#products">Hoodies <small>5<\/small>/);
  assert.match(nav, /cat=Caps#products">Caps <small>1<\/small>/);
  const list = JSON.parse(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema.org","@type":"ItemList"[\s\S]*?)<\/script>/.exec(html)[1]);
  assert.equal(list.itemListElement.length, 7, 'one entry per card');
  assert.deepEqual(list.itemListElement.filter((x) => /surfer/.test(x.url)).map((x) => x.url.replace(srv.base, '')), COLOURS.map((c) => `/product/surfer-hoodie-black-s?colour=${encodeURIComponent(c)}`));
  // a category: its cards, its count in the description
  html = (await anon().get(shopPath + '?cat=Hoodies')).text;
  assert.equal(cardsOf(html).length, 5);
  assert.match(html, /<meta name="description" content="Hoodies: 5 products/);
  // the search filter: every word somewhere, a colour being an option
  html = (await anon().get(shopPath + '?q=black+hoodie')).text;
  assert.deepEqual(titles(html), ['Surfer hoodie – Black']);
  assert.match(html, /<p class="shop-filter__count">1 products/);
  assert.equal(cardsOf((await anon().get(shopPath + '?q=hoodie')).text).length, 5);
  // sorting: by the price of each colour (its cheapest size), newest first
  html = (await anon().get(shopPath + '?sort=price_desc')).text;
  assert.deepEqual(titles(html).slice(0, 5), ['Surfer hoodie – Black', 'Surfer hoodie – White', 'Surfer hoodie – Forest Green', 'Surfer hoodie – Heather Grey', 'Surfer hoodie – Navy'], 'L at € 49,95 first; Navy € 44,95 at most');
  html = (await anon().get(shopPath + '?sort=newest')).text;
  assert.deepEqual(titles(html).slice(0, 3), ['Frog mug', 'Frog cap', 'Surfer hoodie – Heather Grey']);
  // a block with a limit: the first three cards by price
  assert.deepEqual(titles((await anon().get(cheapPath)).text), ['Frog mug', 'Frog cap', 'Surfer hoodie – Black']);
  // the sitemap's categories (fewer than thin_category products: left out) count the same way
  await admin.put('/admin/api/shop/seo/settings', { thin_category: 3 });
  let sm = (await anon().get('/shop-sitemap.xml')).text;
  assert.match(sm, /cat=Hoodies<\/loc>/, 'five hoodie colours: in the sitemap');
  assert.doesNotMatch(sm, /cat=Caps<\/loc>/);
  assert.equal((sm.match(/\/product\/surfer-hoodie/g) || []).length, 1, 'the product page itself once (its canonical address)');
  await admin.put('/admin/api/shop/settings', { colour_cards: false });
  sm = (await anon().get('/shop-sitemap.xml')).text;
  assert.doesNotMatch(sm, /cat=Hoodies<\/loc>/, 'off: the hoodie is one product');
  await admin.put('/admin/api/shop/settings', { colour_cards: true });
  await admin.put('/admin/api/shop/seo/settings', { thin_category: 2 });
});

test('the product page: one page, opened on the colour of a card; the buy dialog on that colour; related per colour', async () => {
  const html = (await anon().get('/product/surfer-hoodie-navy-s?colour=Navy')).text;
  assert.match(html, /<link rel="canonical" href="[^"]*\/product\/surfer-hoodie-black-s"/, 'the canonical address stays the product’s');
  assert.match(html, /value="Navy" data-opt-input="Colour" checked/);
  assert.doesNotMatch(html, /data-opt-input="Size" checked/, 'the size still to choose');
  assert.doesNotMatch(html.split('id="pd-related-h"')[1] || '', /Surfer hoodie/, 'never its own colours among the related products');
  const r = await anon().get(`/shop-api/product/${ids['Forest Green/S']}/buy?lang=en`);
  assert.equal(r.status, 200);
  assert.match(r.json.html, /value="Forest Green" data-opt-input="Colour" checked/);
  assert.doesNotMatch(r.json.html, /data-opt-input="Size" checked/);
  assert.match(r.json.html, /<legend>Colour<span class="buy__chosen" data-opt-chosen>: Forest Green<\/span><\/legend>/);
  // related products on the mug's page: the hoodie once per colour
  const mug = (await anon().get('/product/frog-mug')).text.split('id="pd-related-h"')[1];
  assert.deepEqual((mug.match(/<h3><a href="[^"]*">([^<]+)<\/a><\/h3>/g) || []).map((x) => />([^<]+)<\/a>/.exec(x)[1]).filter((t) => /Surfer/.test(t)), COLOURS.map((c) => `Surfer hoodie – ${c}`));
});

test('colour names in the page’s language when "Translate colour names too" is on', async () => {
  let r = await anon().get(`/shop-api/product/${ids['Black/S']}/buy?lang=nl`);
  assert.match(r.json.html, /value="Black" data-opt-input="Colour" checked><span>Black<\/span>/, 'off: as they are');
  await admin.put('/admin/api/shop/translations/settings', { colours: true });
  r = await anon().get(`/shop-api/product/${ids['Black/S']}/buy?lang=nl`);
  assert.match(r.json.html, /value="Black" data-opt-input="Colour" checked><span>Zwart<\/span>/, 'the chip in Dutch, its value kept');
  assert.match(r.json.html, /value="Forest Green" data-opt-input="Colour"[^>]*><span>Bosgroen<\/span>/);
  assert.match(r.json.html, /data-opt-chosen>: Zwart</);
  assert.match(r.json.html, /"labels":\{"Black":"Zwart"/, 'the script shows the chosen colour in Dutch too');
  r = await anon().get(`/shop-api/product/${ids['Black/S']}/buy?lang=en`);
  assert.match(r.json.html, /<span>Black<\/span>/, 'English stays English');
  await admin.put('/admin/api/shop/translations/settings', { colours: false });
});

test('the setting off: one card per product with its swatches, counted once, as before', async () => {
  await admin.put('/admin/api/shop/settings', { colour_cards: false });
  try {
    const html = (await anon().get(shopPath)).text;
    const hoodies = cardsOf(html).filter((c) => /Surfer hoodie/.test(c));
    assert.equal(hoodies.length, 1);
    assert.equal(titleOf(hoodies[0]), 'Surfer hoodie');
    assert.equal(hrefOf(hoodies[0]), '/product/surfer-hoodie-black-s');
    assert.equal((hoodies[0].match(/data-swatch="/g) || []).length, 5);
    assert.match(html.replace(/<svg[\s\S]*?<\/svg>/g, ''), /cat=Hoodies#products">Hoodies <small>1<\/small>/);
    const list = JSON.parse(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema.org","@type":"ItemList"[\s\S]*?)<\/script>/.exec(html)[1]);
    assert.equal(list.itemListElement.length, 3, 'the hoodie, the cap and the mug');
    assert.deepEqual(titles((await anon().get(shopPath + '?q=black+hoodie')).text), ['Surfer hoodie']);
  } finally { await admin.put('/admin/api/shop/settings', { colour_cards: true }); }
});

test('the fast search: one result per product, leading to a colour named in the query', async () => {
  let r = (await anon().get('/search.json?q=black+hoodie')).json;
  const items = r.groups.find((g) => g.kind === 'product').items;
  assert.equal(items.length, 1, 'one result for the hoodie');
  assert.equal(items[0].url, '/product/surfer-hoodie-black-s?colour=Black');
  assert.equal(items[0].image, '/img/surfer-black.png');
  r = (await anon().get('/search.json?q=forest+green+hoodie')).json;
  assert.equal(r.groups.find((g) => g.kind === 'product').items[0].url, '/product/surfer-hoodie-black-s?colour=Forest%20Green', 'a colour of two words');
  assert.equal(r.groups.find((g) => g.kind === 'product').items[0].image, '/img/surfer-forest-green.png');
  r = (await anon().get('/search.json?q=surfer+hoodie')).json;
  assert.equal(r.groups.find((g) => g.kind === 'product').items[0].url, '/product/surfer-hoodie-black-s', 'no colour named: the product');
  r = (await anon().get('/search.json?q=frog+cap+black')).json;
  assert.equal(r.groups.find((g) => g.kind === 'product').items[0].url, '/product/frog-cap-black-s-m', 'a product in one colour: its own address');
  // the engine: the alternative whose words are all in the query, the one with the most words
  const doc = { url: '/p', image: '/a.png', alts: [{ words: ['navy'], url: '/p?colour=Navy', image: '/n.png' }, { words: ['heather', 'navy'], url: '/p?colour=Heather%20Navy', image: '' }] };
  assert.deepEqual(engine.alt(doc, ['navy', 'hoodie']), { url: '/p?colour=Navy', image: '/n.png' });
  assert.deepEqual(engine.alt(doc, ['heather', 'navy']), { url: '/p?colour=Heather%20Navy', image: '/a.png' });
  assert.deepEqual(engine.alt(doc, ['hoodie']), { url: '/p', image: '/a.png' });
});

test('the swatches’ CSS outranks a theme’s button rules; their colour is on the dot itself', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'themes', 'hemweb', 'assets', 'shop.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  // specificity of a simple selector list: [ids, classes + attributes + pseudo-classes, elements]
  const spec = (sel) => {
    const s = sel.replace(/::?(before|after)\b/g, ' x').replace(/\([^)]*\)/g, '');
    return [(s.match(/#[\w-]+/g) || []).length, (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) || []).length, (s.replace(/\[[^\]]+\]/g, '').match(/(^|[\s>+~])[a-z][\w-]*/gi) || []).length];
  };
  const beats = (a, b) => a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])));
  const theme = [spec('button'), spec('.card button'), spec('.product button'), spec('article button:hover')];
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] })).filter((r) => /\.swatch\b/.test(r.sel));
  assert.ok(rules.length >= 8, 'the swatch rules');
  for (const r of rules) for (const sel of r.sel.split(',')) {
    assert.match(sel.trim(), /^\.product__swatches\b/, `${sel.trim()}: starts at the row`);
    for (const t of theme) assert.ok(beats(spec(sel.trim()), t), `${sel.trim()} outranks a theme's ${JSON.stringify(t)}`);
  }
  const main = rules.find((r) => r.sel === '.product__swatches > .swatch').body;
  for (const prop of ['width', 'height', 'padding', 'border', 'border-radius', 'background', 'min-width', 'min-height']) assert.match(main, new RegExp(`(^|[;\\s])${prop}: [^;]+!important`), `${prop} with !important`);
  const dot = rules.find((r) => r.sel === '.product__swatches > .swatch > .swatch__dot').body;
  assert.match(dot, /background-color: var\(--sw/);
  // the card: the colour on the dot's own style attribute (wins over any stylesheet rule without !important)
  const cat = require('../src/modules/shop/catalog');
  const h = { esc: (x) => String(x).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;') };
  const row = cat.swatchRow({ options: '{"Colour":"Black"}' }, [{ value: 'Black', hex: '#111111', id: 1, image: '' }, { value: 'Glitter', hex: '', id: 2, image: '' }], { h, t: (s, ...a) => a.reduce((x, v) => x.replace('{}', v), s), url: '/product/x' });
  assert.match(row, /<button type="button" class="swatch"[^>]*style="[^"]*width:1\.5rem;height:1\.5rem;[^"]*border:0;border-radius:50%;background:transparent[^"]*;--sw:#111111"><span class="swatch__dot" aria-hidden="true" style="[^"]*background-color:#111111"><\/span><\/button>/);
  assert.match(row, /class="swatch is-unknown"[\s\S]*?<span class="swatch__dot"[^>]*><span>G<\/span><\/span>/);
});
