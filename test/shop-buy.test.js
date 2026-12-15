'use strict';
// Buying (10 Dec 2026): products with variants (a hoodie in colours and sizes is one product), the Buy button on every
// product card, the buy dialog (options, quantity, total, "Add to cart"), the product page (breadcrumb, categories,
// photo gallery, related products) and an icon on every shop button.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const V = require('../src/modules/shop/variants');

test('variant names split into options; sizes in their natural order', () => {
  assert.deepEqual(V.splitNames(['Black / M', 'Black / L', 'Navy Heather / 2XL', 'White / XS']),
    [{ Colour: 'Black', Size: 'M' }, { Colour: 'Black', Size: 'L' }, { Colour: 'Navy Heather', Size: '2XL' }, { Colour: 'White', Size: 'XS' }]);
  assert.deepEqual(V.splitNames(['M / Forest Green', 'S / Forest Green']), [{ Size: 'M', Colour: 'Forest Green' }, { Size: 'S', Colour: 'Forest Green' }], 'size first works too');
  assert.deepEqual(V.splitNames(['S', 'M', 'XL']), [{ Size: 'S' }, { Size: 'M' }, { Size: 'XL' }]);
  assert.deepEqual(V.splitNames(['11 oz', '15 oz']), [{ Size: '11 oz' }, { Size: '15 oz' }]);
  assert.deepEqual(V.splitNames(['iPhone 14', 'iPhone 15']), [{ Model: 'iPhone 14' }, { Model: 'iPhone 15' }], 'phones: the Model (15 Dec 2026)');
  assert.deepEqual(V.splitNames(['Black / M', 'Gift box', 'Sticker set']), [{ Variant: 'Black / M' }, { Variant: 'Gift box' }, { Variant: 'Sticker set' }], 'names that do not split the same way stay one option');
  assert.deepEqual(V.sortValues('size', ['XL', 'S', '3XL', 'M', '2XL', 'XS', 'L', '5XL', '4XL']), ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL']);
  assert.deepEqual(V.sortValues('size', ['XXL', 'Small', 'Medium']), ['Small', 'Medium', 'XXL']);
  assert.deepEqual(V.sortValues('size', ['S', '3-4Y', '2T', '6-12M']), ['6-12M', '2T', '3-4Y', 'S'], 'babies, toddlers, kids, then adults');
  assert.deepEqual(V.sortValues('size', ['42', '38', '40.5']), ['38', '40.5', '42']);
  assert.deepEqual(V.sortValues('colour', ['White', 'Black']), ['White', 'Black'], 'other options keep their order');
  assert.deepEqual(V.parseOptions('Maat: M, Kleur: Zwart'), { Size: 'M', Colour: 'Zwart' });
  assert.deepEqual(V.parseOptions('{"color":"Red","size":"L"}'), { Colour: 'Red', Size: 'L' });
  assert.equal(V.baseName({ name: 'Pepe hoodie – Black / M', options: '{"Colour":"Black","Size":"M"}' }), 'Pepe hoodie');
  assert.equal(V.lineName({ name: 'Tee', options: { Size: 'M' } }), 'Tee – M');
  assert.equal(V.lineName({ name: 'Tee – M', options: { Size: 'M' } }), 'Tee – M');
  // the dropshipping import: the supplier's own options when every variant has them, else from the names
  const ds = require('../src/modules/dropship')._test;
  assert.deepEqual([...ds.variantOptions([{ id: '1', name: 'Black / S', options: { color: 'Black', size: 'S' } }, { id: '2', name: 'Black / M', options: { color: 'Black', size: 'M' } }]).values()], [{ Colour: 'Black', Size: 'S' }, { Colour: 'Black', Size: 'M' }]);
  assert.deepEqual([...ds.variantOptions([{ id: '1', name: 'White / 3XL' }, { id: '2', name: 'White / XS' }]).values()], [{ Colour: 'White', Size: '3XL' }, { Colour: 'White', Size: 'XS' }]);
  assert.deepEqual([...ds.variantOptions([{ id: '1', name: '' }]).values()], [{}], 'one variant without a name: no options');
});

let srv, admin, hoodie, cap, shopPath;
const SIZES = ['M', 'XS', 'L', 'S', 'XL', '2XL'];
before(async () => {
  srv = await startServer();
  admin = client(srv.base); await admin.login();
  const mk = async (b) => { const r = await admin.post('/admin/api/shop/products', b); assert.equal(r.status, 201, r.text); return r.json.product; };
  hoodie = [];
  for (const c of ['Black', 'White']) for (const sz of SIZES) {
    hoodie.push(await mk({ name: `Pepe hoodie – ${c} / ${sz}`, summary: 'Warm and green', price_cents: sz === '2XL' ? 4495 : 3995, category: 'Hoodies', group_key: 'pepe-hoodie',
      options: `Colour: ${c}, Size: ${sz}`, stock: c === 'White' && sz === 'XL' ? 0 : c === 'Black' && sz === 'L' ? 3 : null,
      image: `/img/hoodie-${c.toLowerCase()}.png`, images: ['/img/hoodie-back.png', '/img/hoodie-detail.png'], description: '<p>Soft cotton.</p>' }));
  }
  cap = await mk({ name: 'Pepe cap', price_cents: 1995, category: 'Caps', image: '/img/cap.png' });
  await mk({ name: 'Second hoodie', price_cents: 4995, category: 'Hoodies' });
  // the shop page with search and categories
  const page = (await admin.post('/admin/api/pages', { title: 'Store' })).json.page;
  const p = (await admin.get('/admin/api/pages/' + page.id)).json.page;
  await admin.put(`/admin/api/pages/${page.id}/draft`, { rev: p.draft_rev, blocks: [{ type: 'products', data: { title: 'Store', filters: true, limit: 0 } }] });
  await admin.post(`/admin/api/pages/${page.id}/publish`);
  shopPath = page.path;
});
after(() => srv && srv.stop());

const svgsHidden = (html) => (html.match(/<svg class="i"[^>]*>/g) || []).every((s) => /aria-hidden="true"/.test(s));

test('a product with variants is one card with a Buy button (icon, dialog) and its lowest price', async () => {
  // each colour as its own product (on by default, 15 Dec 2026): a card per colour, its Buy button on that colour
  const on = (await client(srv.base).get(shopPath)).text;
  const colourCards = (on.match(/<article class="card product is-colour"[\s\S]*?<\/article>/g) || []).filter((c) => /Pepe hoodie/.test(c));
  assert.deepEqual(colourCards.map((c) => /<h3><a href="[^"]+">([^<]+)<\/a><\/h3>/.exec(c)[1]), ['Pepe hoodie – Black', 'Pepe hoodie – White']);
  assert.match(colourCards[0], /<span class="price-from">from<\/span> <strong class="price" data-cents="3995">/);
  assert.match(colourCards[1], new RegExp(`data-buy="${hoodie[6].id}"`), 'White / M: the first white one for sale');
  assert.match(on, /cat=Hoodies#products">Hoodies <small>3<\/small>/, 'two colours and the other hoodie');
  // off: one card per product, as before
  await admin.put('/admin/api/shop/settings', { colour_cards: false });
  const html = (await client(srv.base).get(shopPath)).text;
  await admin.put('/admin/api/shop/settings', { colour_cards: true });
  const cards = html.match(/<article class="card product"[\s\S]*?<\/article>/g) || [];
  const mine = cards.filter((c) => /Pepe hoodie/.test(c));
  assert.equal(mine.length, 1, 'the twelve variants are one card');
  assert.match(mine[0], /<h3><a href="\/product\/[^"]+">Pepe hoodie<\/a><\/h3>/, 'the name without the variant');
  assert.match(mine[0], /<span class="price-from">from<\/span> <strong class="price" data-cents="3995">/);
  const btn = /<button[^>]*data-buy="(\d+)"[^>]*>([\s\S]*?)<\/button>/.exec(mine[0]);
  assert.ok(btn, 'a Buy button');
  assert.match(btn[0], /aria-haspopup="dialog"/); assert.match(btn[0], /data-url="\/product\/[^"]+"/); assert.match(btn[0], /data-name="Pepe hoodie"/);
  assert.match(btn[2], /^<svg class="i"[^>]*aria-hidden="true"[^>]*>[\s\S]*<\/svg><span>Buy<\/span>$/, 'an icon and the text');
  // the categories count the hoodie once
  assert.match(html, /cat=Hoodies#products">Hoodies <small>2<\/small>/);
  assert.match(html, /<button class="btn btn-ghost-dark btn-sm"><svg class="i"[^>]*><circle[\s\S]*?<\/svg><span>Search<\/span>/, 'the search button has an icon');
  assert.ok(svgsHidden(html));
  // the home page's products block too
  assert.match((await client(srv.base).get('/')).text, /data-buy="\d+"/);
});

test('the buy dialog: options, size to choose, quantity, total, add and view; in the page language', async () => {
  const black = hoodie[0];   // Black / M
  const r = await client(srv.base).get(`/shop-api/product/${black.id}/buy`);
  assert.equal(r.status, 200, r.text);
  const html = r.json.html;
  assert.equal(r.json.name, 'Pepe hoodie');
  assert.match(html, /<h2 class="buy-dlg__title" id="buy-dlg-title">Pepe hoodie<\/h2>/, 'the dialog is labelled by the name');
  assert.match(html, /<img src="\/img\/hoodie-black.png"/);
  assert.match(html, /<form class="buy is-dialog" data-buy-form/);
  // colour chosen (the product's), size not: the add button waits with a hint
  assert.match(html, /<fieldset class="buy__opt is-colour" data-opt="Colour" data-kind="colour">/);
  assert.match(html, /value="Black" data-opt-input="Colour" checked/);
  assert.match(html, /<fieldset class="buy__opt is-size" data-opt="Size" data-kind="size" data-missing>/);
  assert.doesNotMatch(html, /data-opt-input="Size" checked/, 'no size is chosen for the customer');
  const sizes = [...html.matchAll(/value="([^"]+)" data-opt-input="Size"/g)].map((m) => m[1]);
  assert.deepEqual(sizes, ['XS', 'S', 'M', 'L', 'XL', '2XL'], 'sizes in their natural order');
  assert.match(html, /<p class="buy__hint" id="[^"]+" data-buy-hint role="status">[\s\S]*?<span>Choose a size<\/span>/);
  assert.match(html, /<button type="submit" class="btn btn-red buy__add" data-buy-add aria-describedby="[^"]+" aria-disabled="true" disabled><svg class="i"[^>]*>[\s\S]*?<\/svg><span>Add to cart<\/span>/);
  assert.match(html, /<span class="price-from" data-buy-from>from<\/span>/, 'from the lowest price until the size is chosen');
  // quantity: − / number / +, at least 1
  assert.match(html, /data-qty-step="-1" aria-label="Less" disabled><svg/);
  assert.match(html, /<input type="number" id="[^"]+" name="qty" value="1" min="1" max="99"[^>]*aria-label="Quantity" data-qty-input>/);
  assert.match(html, /data-qty-step="1" aria-label="More"><svg/);
  assert.match(html, /data-buy-total>€\s39,95<\/b>/);
  assert.match(html, /<a class="btn btn-ghost-dark buy__view" href="\/product\/[^"]+"><svg[\s\S]*?<\/svg><span>View product<\/span>/);
  // after adding: go to checkout or continue shopping
  assert.match(html, /<a class="btn btn-red" href="\/cart" data-buy-checkout><svg[\s\S]*?<span>Go to checkout<\/span>/);
  assert.match(html, /<button type="button" class="btn btn-ghost-dark" data-buy-close><svg[\s\S]*?<span>Continue shopping<\/span>/);
  assert.ok(svgsHidden(html));
  // the data shop.js works with: every variant with its options, price and stock
  const data = JSON.parse(/<script type="application\/json" data-buy-json>([^<]+)<\/script>/.exec(html)[1]);
  assert.equal(data.v.length, 12); assert.deepEqual(data.opts.map((o) => [o.name, o.kind]), [['Colour', 'colour'], ['Size', 'size']]);
  assert.equal(data.v.find((v) => v.o.Colour === 'Black' && v.o.Size === 'L').s, 3);
  // White: its sold-out XL cannot be chosen
  const white = await client(srv.base).get(`/shop-api/product/${hoodie[6].id}/buy`);
  assert.match(white.json.html, /<label class="buy__chip is-out" for="[^"]+"><input type="radio"[^>]*value="XL" data-opt-input="Size" disabled/);
  // in Dutch
  const nl = await client(srv.base).get(`/shop-api/product/${black.id}/buy?lang=nl`);
  assert.match(nl.json.html, /<legend>Maat/); assert.match(nl.json.html, /<span>Kies een maat<\/span>/); assert.match(nl.json.html, /<span>In winkelwagen<\/span>/);
  assert.match(nl.json.html, /<span class="price-from" data-buy-from>vanaf<\/span>/);
  assert.equal(nl.json.close, 'Sluiten');
  // a product on its own: nothing to choose, ready to add
  const one = (await client(srv.base).get(`/shop-api/product/${cap.id}/buy`)).json.html;
  assert.doesNotMatch(one, /<fieldset/); assert.match(one, /data-buy-add aria-describedby="[^"]+"><svg/);
  assert.equal((await client(srv.base).get('/shop-api/product/99999/buy')).status, 404);
});

test('the product page: breadcrumb, categories, gallery, buy form, description, related products', async () => {
  const html = (await client(srv.base).get('/product/' + hoodie[0].slug)).text;
  assert.match(html, /<nav class="crumbs" aria-label="Breadcrumb"><ol>\s*<li><a href="\/store"><svg[^>]*aria-hidden="true"[\s\S]*?<\/svg><span>Shop<\/span><\/a><\/li>\s*<li><a href="\/store\?cat=Hoodies#products">Hoodies<\/a><\/li>\s*<li><span aria-current="page">Pepe hoodie<\/span><\/li>/);
  assert.match(html, /<h1>Pepe hoodie<\/h1>/);
  // every category with its number of products, the product's own marked
  const cats = /<nav class="shop-cats pd-cats" aria-label="Categories">([\s\S]*?)<\/nav>/.exec(html);
  assert.ok(cats, 'the categories');
  assert.match(cats[1], /<a href="\/store#products"><svg[\s\S]*?<span>All products<\/span> <small>\d+<\/small><\/a>/);
  assert.match(cats[1], /<a href="\/store\?cat=Hoodies#products" aria-current="true">Hoodies <small>3<\/small><\/a>/, 'as the shop counts: each colour');
  assert.match(cats[1], /<a href="\/store\?cat=Caps#products">Caps <small>1<\/small><\/a>/);
  // the photos of every variant, as buttons
  const thumbs = [...html.matchAll(/data-gallery-thumb="([^"]+)" aria-label="Photo (\d) of (\d)" aria-pressed="(true|false)"/g)];
  assert.deepEqual(thumbs.map((m) => m[1]), ['/img/hoodie-black.png', '/img/hoodie-back.png', '/img/hoodie-detail.png', '/img/hoodie-white.png']);
  assert.equal(thumbs[0][4], 'true');
  assert.match(html, /data-gallery-step="-1" aria-label="Previous photo"/);
  // the buy form, the same as in the dialog, with the size to choose
  assert.match(html, /<form class="buy is-page" data-buy-form/);
  assert.match(html, /data-opt="Size" data-kind="size" data-missing/);
  assert.match(html, /data-buy-add[^>]*disabled/);
  assert.match(html, /<a class="btn btn-ghost-dark" href="\/store"><svg[\s\S]*?<span>Continue shopping<\/span>/, 'after adding: back to the shop');
  assert.match(html, /<div class="prose"><p>Soft cotton.<\/p><\/div>/);
  assert.match(html, /<a class="btn btn-ghost-dark btn-sm" href="\/store"><svg[\s\S]*?<span>Back to the shop<\/span><\/a>/);
  // related: the other hoodie first, never the product itself
  const rel = /<section class="pd-related"[\s\S]*?<\/section>/.exec(html)[0];
  assert.match(rel, /<h2 id="pd-related-h">More from Hoodies<\/h2>/);
  assert.match(rel, /Second hoodie/); assert.doesNotMatch(rel, /Pepe hoodie/); assert.match(rel, /data-buy="\d+"/);
  // one H1, the product's name; the main photo with its alt text and size
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
  // (the webshop SEO's img: a photo outside the media library has no known size, so the gallery's square)
  assert.match(html, /<img src="\/img\/hoodie-black.png" alt="Pepe hoodie" fetchpriority="high" decoding="async" width="900" height="900" data-gallery-main>/);
  assert.ok(svgsHidden(html));
  // the cart's link to a variant (?variant=) has every option chosen, so it can be added again at once
  const exact = (await client(srv.base).get(`/product/${hoodie[0].slug}?variant=${hoodie[2].id}`)).text;
  assert.match(exact, /value="L" data-opt-input="Size" checked/);
  assert.match(exact, /<p class="buy__stock is-low" data-buy-stock><svg[\s\S]*?<span>Only 3 left<\/span>/);
  assert.match(exact, /max="3"/);
  assert.doesNotMatch(/<button type="submit"[^>]*>/.exec(exact)[0], /disabled/);
  // no admin links, no payment service names on the public page
  assert.doesNotMatch(html, /href=["']?(https?:\/\/[^"'\s>]*)?\/admin\b/i);
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(text, /Mollie|Stripe|PayPal|Kraken|Skrill/);
});

test('the cart names the variant; the product page and dialog of a hidden product are gone', async () => {
  const c = await client(srv.base).post('/shop-api/cart', { items: [{ id: hoodie[3].id, qty: 2 }] });
  assert.equal(c.status, 200, c.text);
  assert.equal(c.json.lines[0].name, 'Pepe hoodie – Black / S');
  assert.deepEqual(c.json.lines[0].options, { Colour: 'Black', Size: 'S' });
  // an icon on the checkout's buttons
  const cart = (await client(srv.base).get('/cart')).text;
  assert.match(cart, /data-shop-link><svg class="i"[^>]*aria-hidden="true"[\s\S]*?<span>Continue shopping<\/span>/);
  assert.match(cart, /data-next ><svg[\s\S]*?<span>Checkout<\/span>|data-next disabled><svg[\s\S]*?<span>Checkout is closed<\/span>/);
  assert.match(cart, /data-pay><svg[\s\S]*?<span>Pay<\/span>/);
  assert.match(cart, /<script type="application\/json" id="hw-shop-boot">/, 'the icons for the cart lines');
  assert.ok(svgsHidden(cart));
  await admin.put('/admin/api/shop/products/' + cap.id, { active: false });
  assert.equal((await client(srv.base).get('/product/' + cap.slug)).status, 404);
  assert.equal((await client(srv.base).get(`/shop-api/product/${cap.id}/buy`)).status, 404);
});
