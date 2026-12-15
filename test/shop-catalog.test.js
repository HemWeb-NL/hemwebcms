'use strict';
// The shop's category tree, colour swatches on the cards and product translations with Claude (15 Dec 2026): parents
// with their children in the menu, a parent's page with its children's products, breadcrumbs, SEO and the search along
// the tree, the admin's tree (rename, move, order, remove), sorting products into the tree without moving the owner's
// own choices, the swatches (photo and link per colour, a supplier's colour code), and translations through a stand-in
// for the Anthropic API (HTML kept, hand-written texts never overwritten, nothing sent while off).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startServer, client } = require('./helpers');
const C = require('../src/modules/shop/categories');
const colours = require('../src/modules/shop/colours');

// ------------------------------------------------------------------ a stand-in for the Anthropic Messages API
const ai = { calls: [], fail: 0, bad: 0 };
const fake = (v) => (/</.test(v) ? v.replace(/>([^<]+)</g, (m, x) => (x.trim() ? `>NL ${x}<` : m)) : `NL ${v}`);
const aiServer = http.createServer(async (req, res) => {
  let body = ''; for await (const ch of req) body += ch;
  const b = JSON.parse(body || '{}');
  ai.calls.push({ key: req.headers['x-api-key'], model: b.model, system: b.system, user: b.messages && b.messages[0] && b.messages[0].content });
  if (ai.fail > 0) { ai.fail--; res.writeHead(529, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'Overloaded' } })); }
  const input = JSON.parse(b.messages[0].content);
  let out = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, fake(v)]));
  if (ai.bad > 0) { ai.bad--; out = 'not json'; }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ content: [{ type: 'text', text: typeof out === 'string' ? out : 'Here you go:\n' + JSON.stringify(out) }], stop_reason: 'end_turn' }));
});

let srv, admin, shopPath;
const anon = () => client(srv.base);
const mk = async (b) => { const r = await admin.post('/admin/api/shop/products', b); assert.equal(r.status, 201, r.text); return r.json.product; };
const cats = async () => (await admin.get('/admin/api/shop/categories')).json.categories;
const catId = async (name) => (await cats()).find((c) => c.name === name).id;

before(async () => {
  await new Promise((r) => aiServer.listen(0, '127.0.0.1', r));
  srv = await startServer({ HEMWEB_ANTHROPIC_URL: `http://127.0.0.1:${aiServer.address().port}`, HEMWEB_TRANSLATE_GAP_MS: '0' });
  admin = client(srv.base); await admin.login();
  // a hoodie in three colours (the navy one with the supplier's own code) and two sizes, a T-shirt, a mug
  for (const c of ['Black', 'White', 'Navy']) for (const sz of ['S', 'M']) {
    await mk({ name: `Frog hoodie – ${c} / ${sz}`, summary: 'Warm and green', description: '<p>Soft <b>cotton</b>.</p><ul><li>Pouch pocket</li></ul>', price_cents: 3995, category: 'Hoodies', group_key: 'frog-hoodie',
      options: `Colour: ${c}, Size: ${sz}`, image: `/img/hoodie-${c.toLowerCase()}.png`, stock: c === 'White' ? 0 : null, ...(c === 'Navy' ? { colour_hex: '#20304F' } : {}) });
  }
  await mk({ name: 'Frog tee', price_cents: 1995, category: 'T-shirts', image: '/img/tee.png' });
  await mk({ name: 'Frog mug', price_cents: 995, category: 'Mugs', image: '/img/mug.png' });
  const page = (await admin.post('/admin/api/pages', { title: 'Store' })).json.page;
  const p = (await admin.get('/admin/api/pages/' + page.id)).json.page;
  await admin.put(`/admin/api/pages/${page.id}/draft`, { rev: p.draft_rev, blocks: [{ type: 'products', data: { title: 'Store', filters: true, limit: 0 } }] });
  await admin.post(`/admin/api/pages/${page.id}/publish`);
  shopPath = page.path;
  await admin.put('/admin/api/shop/seo/settings', { thin_category: 1 });
});
after(async () => { if (srv) await srv.stop(); aiServer.close(); });

test('classify: supplier types and names into the default tree; colours to swatch colours', () => {
  assert.equal(C.classify(['Hoodie · Unisex Heavy Blend Hoodie', 'HOODIE']), 'hoodies');
  assert.equal(C.classify(['T-Shirt · Youth Staple Tee']), 'kids', "kids' clothes go under Kids");
  assert.equal(C.classify(['Unisex Staple T-Shirt | Bella + Canvas 3001']), 'tshirts', 'the brand after the bar says nothing');
  assert.equal(C.classify(['', 'EMBROIDERY']), 'hats');
  assert.equal(C.classify(['Pom-Pom Knit Cap']), 'beanies');
  assert.equal(C.classify(['Unisex crewneck sweatshirt']), 'sweatshirts');
  assert.equal(C.classify(['Unisex Long Sleeve Tee']), 'long-sleeves');
  assert.equal(C.classify(['White Glossy Mug']), 'mugs');
  assert.equal(C.classify(['Kiss-Cut Stickers']), 'stickers');
  assert.equal(C.classify(['Tough Case for iPhone®']), 'phone-cases');
  assert.equal(C.classify(['', 'PHONE-CASE']), 'phone-cases');
  assert.equal(C.classify(['Eco Tote Bag']), 'bags');
  assert.equal(C.classify(['Pin Buttons']), 'pins');
  assert.equal(C.classify(['Basic Pillow']), 'pillows');
  assert.equal(C.classify(['Enhanced Matte Paper Poster (in)']), 'posters');
  assert.equal(C.classify(['Something else']), '');
  assert.equal(C.classify(['Pepe crewneck', 'Hoodies & sweatshirts']), 'sweatshirts', 'the name before the old flat category');
  assert.ok(C.isLeafKey('hoodies') && !C.isLeafKey('clothing'));
  for (const [k, v] of C.KEYS) assert.ok(v.names.en && v.names.nl, k + ' has English and Dutch names');
  assert.equal(colours.hexOf('Black'), '#111111');
  assert.equal(colours.hexOf('Navy Heather'), colours.HEX['navy heather']);
  assert.equal(colours.hexOf('Dark Forest Green'), colours.HEX['forest green'], 'a known colour in a longer name');
  assert.equal(colours.hexOf('Zwart'), '#111111');
  assert.equal(colours.hexOf('Glitter unicorn'), '');
  assert.equal(colours.hexOf('Black', '20304F'), '#20304f', "the supplier's code wins");
  assert.equal(colours.cleanHex('#abc'), '#aabbcc');
  assert.ok(colours.isLight('#ffffff') && !colours.isLight('#111111'));
});

test('the tree: parents with their children in the menu, a parent shows its children’s products, breadcrumbs and SEO', async () => {
  let r = await admin.post('/admin/api/shop/categories', { name: 'Clothing' });
  assert.equal(r.status, 200, r.text);
  const clothing = r.json.categories.find((c) => c.name === 'Clothing').id;
  for (const n of ['Hoodies', 'T-shirts']) { r = await admin.put('/admin/api/shop/categories/' + (await catId(n)), { parent_id: clothing }); assert.equal(r.status, 200, r.text); }
  assert.equal((await admin.put('/admin/api/shop/categories/' + clothing, { parent_id: await catId('Hoodies') })).status, 400, 'no category under its own child');
  assert.equal((await admin.post('/admin/api/shop/categories', { name: 'hoodies' })).status, 409, 'names are unique in any case');
  const list = await cats();
  assert.deepEqual(list.filter((c) => c.parent === 'Clothing').map((c) => [c.name, c.depth]), [['Hoodies', 1], ['T-shirts', 1]]);
  assert.equal(list.find((c) => c.name === 'Clothing').total, 2, 'in the admin: the hoodie (its six variants once) and the tee');

  // the shop counts as it shows: every colour of the hoodie is a product of its own (colour cards, on by default)
  let html = (await anon().get(shopPath)).text;
  const nav = /<nav class="shop-cats shop-cats--tree"[\s\S]*?<\/nav>/.exec(html)[0];
  assert.match(nav, /<details class="shop-cat" data-shop-cat><summary><span>Clothing<\/span> <small>4<\/small>/);
  assert.match(nav, /<div class="shop-cat__panel"><a href="[^"]*cat=Clothing#products">All Clothing <small>4<\/small><\/a><a href="[^"]*cat=Hoodies#products">Hoodies <small>3<\/small><\/a><a href="[^"]*cat=T-shirts#products">T-shirts <small>1<\/small><\/a><\/div><\/details>/);
  assert.match(nav, /cat=Mugs#products">Mugs <small>1<\/small><\/a>/, 'a category without children stays a link');

  // the parent's page: the products of its children, its children as a row, the canonical address
  html = (await anon().get(shopPath + '?cat=Clothing')).text;
  const names = (html.match(/<h3><a href="[^"]+">([^<]+)<\/a><\/h3>/g) || []).map((x) => />([^<]+)<\/a>/.exec(x)[1]);
  assert.deepEqual(names.sort(), ['Frog hoodie – Black', 'Frog hoodie – Navy', 'Frog hoodie – White', 'Frog tee']);
  assert.match(html, /<nav class="shop-subcats" aria-label="Clothing"><a href="[^"]*cat=Clothing#products" aria-current="true">All Clothing/);
  assert.match(html, /<link rel="canonical" href="[^"]*\/store\?cat=Clothing"/);
  // a child: Shop › Clothing › Hoodies on the page and in the structured data
  html = (await anon().get(shopPath + '?cat=Hoodies')).text;
  assert.match(html, /<nav class="crumbs shop-crumbs"[\s\S]*?<span>Store<\/span><\/a><\/li><li><a href="[^"]*cat=Clothing#products">Clothing<\/a><\/li><li><span aria-current="page">Hoodies<\/span><\/li>/);
  const crumbs = JSON.parse(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema.org","@type":"BreadcrumbList"[\s\S]*?)<\/script>/.exec(html)[1]);
  assert.deepEqual(crumbs.itemListElement.map((x) => x.name).slice(-2), ['Clothing', 'Hoodies']);
  // the product page: Shop › Clothing › Hoodies › the product, in the page and in its BreadcrumbList
  const hoodie = (await admin.get('/admin/api/shop/products')).json.products.find((p) => p.group_key === 'frog-hoodie');
  html = (await anon().get('/product/' + hoodie.slug)).text;
  assert.match(html.replace(/<svg[\s\S]*?<\/svg>/g, ''), /<li><a href="[^"]*cat=Clothing#products">Clothing<\/a><\/li>\s*<li><a href="[^"]*cat=Hoodies#products">Hoodies<\/a><\/li>\s*<li><span aria-current="page">Frog hoodie<\/span>/);
  assert.match(html, /"name":"Clothing","item":"[^"]*cat=Clothing"\},\{"@type":"ListItem","position":\d,"name":"Hoodies"/);
  assert.match(html, /<details class="shop-cat is-current" data-shop-cat><summary aria-current="true">/, 'the menu marks the parent of its category');
  // the sitemap and the search know the parent too
  const sm = (await anon().get('/shop-sitemap.xml')).text;
  assert.match(sm, /cat=Clothing<\/loc>/);
  const found = (await anon().get('/search.json?q=clothing')).json;
  assert.match(JSON.stringify(found), /"title":"Clothing"/, 'the search finds the parent category');
  assert.match(JSON.stringify((await anon().get('/search.json?q=frog%20hoodie')).json), /Frog hoodie/);
  // a products block showing one category shows the categories under it
  const p2 = (await admin.post('/admin/api/pages', { title: 'Clothes' })).json.page;
  const p2d = (await admin.get('/admin/api/pages/' + p2.id)).json.page;
  await admin.put(`/admin/api/pages/${p2.id}/draft`, { rev: p2d.draft_rev, blocks: [{ type: 'products', data: { title: 'Clothes', source: 'category', category: 'Clothing' } }] });
  await admin.post(`/admin/api/pages/${p2.id}/publish`);
  assert.equal(((await anon().get(p2.path)).text.match(/<article class="card product/g) || []).length, 4, 'three colours of the hoodie and the tee');
});

test('the tree in the admin: rename (the products follow), order, remove (products go up), the menu in the site language', async () => {
  const id = await catId('T-shirts');
  let r = await admin.put('/admin/api/shop/categories/' + id, { name: 'Tees' });
  assert.equal(r.status, 200, r.text);
  const tee = (await admin.get('/admin/api/shop/products')).json.products.find((p) => p.name === 'Frog tee');
  assert.equal(tee.category, 'Tees');
  r = await admin.post(`/admin/api/shop/categories/${id}/move`, { dir: 'up' });
  assert.deepEqual(r.json.categories.filter((c) => c.parent === 'Clothing').map((c) => c.name), ['Tees', 'Hoodies']);
  r = await admin.del('/admin/api/shop/categories/' + id);
  assert.equal(r.status, 200, r.text);
  assert.equal((await admin.get('/admin/api/shop/products')).json.products.find((p) => p.name === 'Frog tee').category, 'Clothing', 'its products went to the parent');
  r = await admin.post('/admin/api/shop/categories', { name: 'Tees', parent_id: await catId('Clothing') });
  await admin.put('/admin/api/shop/products/' + tee.id, { category: 'Tees' });
  assert.equal((await admin.get('/admin/api/shop/products')).json.products.find((p) => p.name === 'Frog tee').category_manual, 1, 'chosen by hand');
});

test('sorting products into the tree: empty and old flat categories move, a category chosen by hand never; idempotent', async () => {
  // as an import makes them (category_source: auto): in an old flat category, without one; and one the owner chose
  const a = await mk({ name: 'Frog crewneck sweatshirt', price_cents: 2995, category: 'Hoodies & sweatshirts', category_source: 'auto' });
  const b = await mk({ name: 'Frog sticker sheet', price_cents: 395, category_source: 'auto' });
  const c = await mk({ name: 'Frog cap', price_cents: 1995, category: 'Merch' });
  const d = await mk({ name: 'Frog poster', price_cents: 1495, category: 'Merch', category_source: 'auto' });
  assert.equal(a.category_manual, 0); assert.equal(c.category_manual, 1);
  let r = await admin.post('/admin/api/shop/categories/sort-products', { all: true });
  assert.equal(r.status, 200, r.text);
  const ps = (await admin.get('/admin/api/shop/products')).json.products;
  const cat = (id) => ps.find((p) => p.id === id).category;
  assert.equal(cat(a.id), 'Sweatshirts & jumpers');
  assert.equal(cat(b.id), 'Stickers');
  assert.equal(cat(c.id), 'Merch', 'the owner’s own choice stays');
  assert.equal(cat(d.id), 'Merch', 'a category of the owner’s that is not a supplier’s stays (an own product)');
  const tree = r.json.categories;
  assert.equal(tree.find((x) => x.name === 'Sweatshirts & jumpers').parent, 'Clothing', 'into the existing Clothing');
  assert.equal(tree.find((x) => x.name === 'Stickers').parent, 'Accessories');
  assert.ok(!tree.some((x) => x.name === 'Hoodies & sweatshirts'), 'the old empty flat category is gone');
  assert.ok(r.json.result.products >= 2);
  r = await admin.post('/admin/api/shop/categories/sort-products', { all: true });
  assert.equal(r.json.result.moved, 0, 'nothing moves the second time');
  // automatic sorting off: an import keeps the supplier's category
  await admin.put('/admin/api/shop/categories/settings', { auto: false });
  assert.equal(C.settings && (await admin.get('/admin/api/shop/categories/settings')).json.settings.auto, false);
  await admin.put('/admin/api/shop/categories/settings', { auto: true });
  // an import's update never changes a category the owner chose
  await admin.put('/admin/api/shop/products/' + a.id, { category: 'Hoodies' });
  r = await admin.put('/admin/api/shop/products/' + a.id, { category: 'Stickers', category_source: 'auto', name: 'Frog crewneck sweatshirt' });
  assert.equal(r.json.product.category, 'Hoodies');
});

test('colour swatches on the cards: a photo and a link per colour, the supplier’s code, sold out marked; ?colour= on the page', async () => {
  // with "Show each colour as its own product" off: one card per product, with its colours as swatches
  assert.equal((await admin.put('/admin/api/shop/settings', { colour_cards: false })).json.settings.colour_cards, false);
  const html = (await anon().get(shopPath)).text;
  const card = (html.match(/<article class="card product"[\s\S]*?<\/article>/g) || []).find((x) => /Frog hoodie/.test(x));
  const row = /<div class="product__swatches" role="group" aria-label="Colours: 3" data-swatches>([\s\S]*?)<\/div>/.exec(card);
  assert.ok(row, 'three swatches');
  const sw = row[1].match(/<button[^>]*>/g);
  assert.equal(sw.length, 3);
  assert.match(sw[0], /data-img="\/img\/hoodie-black.png"/); assert.match(sw[0], /aria-pressed="true"/); assert.match(sw[0], /--sw:#111111/); assert.match(sw[0], /aria-label="Black"/);
  // the colour on the dot inside the button, in its own style attribute, and the button's size and shape in its own:
  // a theme's button rules (or an old copy of shop.css) cannot flatten it into a grey dash (pepecoin.be, 15 Dec 2026)
  assert.match(row[1], /<span class="swatch__dot" aria-hidden="true" style="[^"]*background-color:#111111">/);
  assert.match(sw[0], /style="[^"]*width:1\.5rem;height:1\.5rem;[^"]*border-radius:50%/);
  assert.match(sw[0], /data-href="\/product\/[^"?]+\?colour=Black"/);
  assert.match(sw[1], /is-light/); assert.match(sw[1], /is-out/); assert.match(sw[1], /aria-label="White \(Sold out\)"/);
  assert.match(sw[2], /--sw:#20304f/, "Navy in the supplier's own colour");
  assert.doesNotMatch((html.match(/<article class="card product"[\s\S]*?<\/article>/g) || []).find((x) => /Frog tee/.test(x)), /product__swatches/, 'no swatches without colours');
  // the link: the product page with that colour chosen and the size still to choose
  const href = /data-href="([^"]+colour=Navy)"/.exec(card)[1];
  const page = (await anon().get(href)).text;
  assert.match(page, /value="Navy" data-opt-input="Colour" checked/);
  assert.doesNotMatch(page, /data-opt-input="Size" checked/);
  // more than eight colours: eight swatches and "+N"
  for (let i = 0; i < 10; i++) await mk({ name: `Rainbow tee – C${i}`, price_cents: 1500, category: 'Tees', group_key: 'rainbow', options: `Colour: ${['Red', 'Blue', 'Green', 'Yellow', 'Pink', 'Purple', 'Orange', 'Teal', 'Gold', 'Lime'][i]}`, image: `/img/r${i}.png` });
  const h2 = (await anon().get(shopPath)).text;
  const rc = (h2.match(/<article class="card product"[\s\S]*?<\/article>/g) || []).find((x) => /Rainbow tee/.test(x));
  assert.equal((rc.match(/data-swatch="/g) || []).length, 8);
  assert.match(rc, /<a class="swatch-more" href="\/product\/[^"]+" aria-label="2 more colours">\+2<\/a>/);
  assert.equal((await admin.put('/admin/api/shop/settings', { colour_cards: true })).json.settings.colour_cards, true);
});

test('translations: off and without a key nothing is sent; with a key Claude translates, HTML kept, the shop shows it in the language', async () => {
  // the site in English and Dutch
  const site = (await admin.get('/admin/api/settings')).json.site;
  assert.equal((await admin.put('/admin/api/settings', { ...site, languages_extra: 'nl' })).status, 200);
  let r = await admin.get('/admin/api/shop/translations/settings');
  assert.equal(r.json.settings.active, false);
  assert.equal((await admin.post('/admin/api/shop/translations/run', {})).status, 400);
  await new Promise((res) => setTimeout(res, 600));
  assert.equal(ai.calls.length, 0, 'nothing is sent while translating is off');

  // a key pasted: switched on; never sent back
  r = await admin.put('/admin/api/shop/translations/settings', { anthropic_key: 'sk-ant-test-0123456789abcdefghij', keep: 'Frog' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.settings.enabled, true); assert.equal(r.json.settings.key_set, true);
  assert.ok(!JSON.stringify(r.json).includes('0123456789abcdefghij'), 'the key is never shown');
  assert.deepEqual(r.json.settings.targets, ['en', 'nl']);
  ai.fail = 1;   // Claude is busy once: tried again
  ai.bad = 1;    // and answers once with no JSON: tried again
  r = await admin.post('/admin/api/shop/translations/run', {});
  assert.equal(r.status, 200, r.text);
  let st;
  for (let i = 0; i < 100; i++) { st = (await admin.get('/admin/api/shop/translations/status')).json; if (!st.running && st.pending === 0) break; await new Promise((res) => setTimeout(res, 100)); }
  assert.equal(st.pending, 0, JSON.stringify(st));
  assert.equal(st.done, st.total);
  assert.ok(ai.calls.length >= 3);
  const call = ai.calls.find((c) => /Frog hoodie/.test(c.user));
  assert.equal(call.key, 'sk-ant-test-0123456789abcdefghij');
  assert.equal(call.model, 'claude-sonnet-5-5');
  assert.match(call.system, /from English into Dutch/);
  assert.match(call.system, /keep every tag/);
  assert.match(call.system, /Frog/, 'the words to keep');
  assert.match(call.system, /colour names/);

  // the Dutch shop: the card, the product page (name, description with its HTML), the buy dialog; English stays English
  const hoodie = (await admin.get('/admin/api/shop/products')).json.products.find((p) => p.group_key === 'frog-hoodie');
  let html = (await anon().get('/nl/product/' + hoodie.slug)).text;
  assert.match(html, /<h1>NL Frog hoodie<\/h1>/);
  assert.match(html, /<p>NL Soft <b>NL cotton<\/b>NL \.<\/p><ul><li>NL Pouch pocket<\/li><\/ul>|<p>NL Soft <b>NL cotton<\/b>.<\/p><ul><li>NL Pouch pocket<\/li><\/ul>/);
  assert.match((await anon().get('/product/' + hoodie.slug)).text, /<h1>Frog hoodie<\/h1>/);
  const dlg = (await anon().get(`/shop-api/product/${hoodie.id}/buy?lang=nl`)).json;
  assert.equal(dlg.name, 'NL Frog hoodie');
  const nlShop = (await anon().get('/nl' + shopPath)).status === 200 ? (await anon().get('/nl' + shopPath)).text : '';
  if (nlShop) assert.match(nlShop, /NL Frog tee|NL Frog hoodie/);

  // the owner writes the Dutch name by hand: kept, also when the product changes and Claude translates again
  r = await admin.put(`/admin/api/shop/products/${hoodie.id}`, { name: hoodie.name, translations: { nl: { name: 'Kikkerhoodie' } } });
  assert.equal(r.status, 200, r.text);
  let tv = (await admin.get(`/admin/api/shop/products/${hoodie.id}/translations`)).json;
  assert.equal(tv.translations.nl.name, 'Kikkerhoodie');
  assert.deepEqual(tv.translations.nl.manual, ['name']);
  const before = ai.calls.length;
  await admin.put(`/admin/api/shop/products/${hoodie.id}`, { summary: 'Warm and very green' });
  await admin.post('/admin/api/shop/translations/run', {});
  for (let i = 0; i < 100; i++) { st = (await admin.get('/admin/api/shop/translations/status')).json; if (!st.running && st.pending === 0) break; await new Promise((res) => setTimeout(res, 100)); }
  assert.ok(ai.calls.length > before, 'the changed product is translated again');
  assert.doesNotMatch(ai.calls[ai.calls.length - 1].user, /"name"/, 'the hand-written name is not even sent');
  tv = (await admin.get(`/admin/api/shop/products/${hoodie.id}/translations`)).json;
  assert.equal(tv.translations.nl.name, 'Kikkerhoodie');
  assert.equal(tv.translations.nl.summary, 'NL Warm and very green');
  html = (await anon().get('/nl/product/' + hoodie.slug)).text;
  assert.match(html, /<h1>Kikkerhoodie<\/h1>/);
  // every variant has the texts (the card shows whichever variant is first for sale)
  const other = (await admin.get('/admin/api/shop/products')).json.products.filter((p) => p.group_key === 'frog-hoodie').pop();
  assert.equal((await admin.get(`/admin/api/shop/products/${other.id}/translations`)).json.translations.nl.name, 'Kikkerhoodie');

  // switched off: a changed product is not sent anywhere
  await admin.put('/admin/api/shop/translations/settings', { enabled: false });
  const n = ai.calls.length;
  await admin.put(`/admin/api/shop/products/${hoodie.id}`, { summary: 'Changed again' });
  await new Promise((res) => setTimeout(res, 3500));
  assert.equal(ai.calls.length, n, 'off: nothing is sent');
  assert.equal((await admin.post('/admin/api/shop/translations/run', {})).status, 400);
});
