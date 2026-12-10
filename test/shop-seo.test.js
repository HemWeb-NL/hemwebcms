'use strict';
// Webshop SEO (src/modules/shop/seo.js): product pages (title, description, canonical address, product tags, JSON-LD
// Product/Offer as Google documents it for product snippets and merchant listings), the shop page per category,
// /shop-sitemap.xml with photos and languages, the Merchant Center feed, noindex and robots.txt for the cart,
// checkout, accounts and search results, and a product's own SEO fields in the admin.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, tmpDir } = require('./helpers');

const PUBLIC = 'https://shop.example.com';
let srv, admin, products;
const anon = () => client(srv.base);
const prod = (slug) => products.find((p) => p.slug === slug);
const ld = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
// prices are written with a no-break space after the € (Intl), compared here with a plain one
const nb = (s) => (s == null ? s : String(s).replace(/\u00a0/g, ' '));
const metaOf = (html, attr, key) => { const m = new RegExp(`<meta ${attr}="${key.replace(/[.:]/g, '\\$&')}" content="([^"]*)"`).exec(html); return m && nb(m[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"')); };
const canonical = (html) => { const all = [...html.matchAll(/<link rel="canonical" href="([^"]+)">/g)]; assert.ok(all.length <= 1, 'one canonical link at most'); return all[0] && all[0][1].replace(/&amp;/g, '&'); };
const titleOf = (html) => nb(/<title>([^<]*)<\/title>/.exec(html)[1].replace(/&amp;/g, '&'));
const noindex = (html) => /<meta name="robots" content="[^"]*noindex/.test(html);

// well-formed XML: every tag closed in order, no bare & or < in text or attributes
function wellFormed(x) {
  const body = String(x).replace(/^<\?xml[^>]*\?>\s*/, '');
  const stack = [], re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>/g;
  const badText = (t) => /</.test(t) || /&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.test(t);
  let m, last = 0;
  while ((m = re.exec(body))) {
    if (badText(body.slice(last, m.index)) || badText(m[3])) return false;
    last = re.lastIndex;
    if (m[1]) { if (stack.pop() !== m[2]) return false; } else if (!m[4]) stack.push(m[2]);
  }
  return stack.length === 0 && !body.slice(last).trim();
}

// Google's requirements for a Product with an Offer (product snippets, merchant listings, shipping, returns)
const AVAIL = ['https://schema.org/InStock', 'https://schema.org/OutOfStock'];
function checkOffer(o) {
  assert.equal(o['@type'], 'Offer');
  assert.match(String(o.price), /^\d+\.\d{2}$/, 'price: a number');
  assert.ok(+o.price > 0, 'merchant listings need a price above zero');
  assert.match(o.priceCurrency, /^[A-Z]{3}$/);
  assert.ok(AVAIL.includes(o.availability), o.availability);
  assert.match(o.url, /^https:\/\//);
  assert.equal(o.itemCondition, 'https://schema.org/NewCondition');
  assert.equal(o.seller['@type'], 'Organization'); assert.ok(o.seller.name);
  for (const s of [].concat(o.shippingDetails || [])) {
    assert.equal(s['@type'], 'OfferShippingDetails');
    assert.equal(s.shippingRate['@type'], 'MonetaryAmount'); assert.equal(typeof s.shippingRate.value, 'number'); assert.equal(s.shippingRate.currency, o.priceCurrency);
    assert.match(s.shippingDestination.addressCountry, /^[A-Z]{2}$/);
    for (const k of ['handlingTime', 'transitTime']) {
      const q = s.deliveryTime[k];
      assert.ok(Number.isInteger(q.minValue) && Number.isInteger(q.maxValue) && q.minValue <= q.maxValue, k);
      assert.equal(q.unitCode, 'DAY');
    }
  }
  if (o.hasMerchantReturnPolicy) {
    const r = o.hasMerchantReturnPolicy;
    assert.equal(r['@type'], 'MerchantReturnPolicy');
    for (const c of [].concat(r.applicableCountry)) assert.match(c, /^[A-Z]{2}$/);
    assert.ok(['https://schema.org/MerchantReturnFiniteReturnWindow', 'https://schema.org/MerchantReturnNotPermitted', 'https://schema.org/MerchantReturnUnlimitedWindow'].includes(r.returnPolicyCategory));
    if (r.returnPolicyCategory.endsWith('FiniteReturnWindow')) assert.ok(Number.isInteger(r.merchantReturnDays) && r.merchantReturnDays > 0);
  }
}
function checkProduct(p) {
  assert.equal(p['@context'], 'https://schema.org');
  assert.equal(p['@type'], 'Product');
  assert.ok(typeof p.name === 'string' && p.name);
  assert.ok(Array.isArray(p.image) && p.image.length && p.image.every((u) => /^https:\/\//.test(u)), 'image: one or more full addresses');
  assert.ok(p.sku && !/\s/.test(p.sku), 'sku without spaces');
  checkOffer(p.offers);
  assert.equal(p.aggregateRating, undefined, 'no rating without real reviews');
  assert.equal(p.review, undefined);
}
function checkCrumbs(b) {
  assert.equal(b['@type'], 'BreadcrumbList');
  b.itemListElement.forEach((it, i) => { assert.equal(it['@type'], 'ListItem'); assert.equal(it.position, i + 1); assert.ok(it.name); assert.match(it.item, /^https:\/\//); });
}

async function upload(buf, name) {
  const fd = new FormData();
  fd.append('files', new Blob([buf], { type: 'image/png' }), name);
  const r = await fetch(srv.base + '/admin/api/media', { method: 'POST', body: fd, headers: { Cookie: admin.cookieHeader(), 'X-CSRF-Token': admin.csrf, Origin: srv.base, 'User-Agent': admin.ua } });
  return (await r.json()).saved[0];
}
const putProduct = (p, body) => admin.put('/admin/api/shop/products/' + p.id, body);
let photo;

before(async () => {
  srv = await startServer();
  admin = client(srv.base); await admin.login();
  assert.equal((await admin.put('/admin/api/shop/settings', { public_url: PUBLIC })).status, 200);
  products = (await admin.get('/admin/api/shop/products')).json.products;
  const sharp = require('sharp');
  photo = await upload(await sharp({ create: { width: 1800, height: 1200, channels: 3, background: '#335577' } }).png().toBuffer(), 'Hoodie foto.png');
  assert.ok(photo && photo.width && photo.height, JSON.stringify(photo));
  // the hoodie and the mug get a photo and a brand; the mug is sold out
  assert.equal((await putProduct(prod('hemweb-hoodie'), { image: photo.url, brand: 'HemWeb' })).status, 200);
  assert.equal((await putProduct(prod('network-h-mug'), { image: photo.url, stock: 0 })).status, 200);
  // the shop page lets visitors search and choose a category
  const shop = (await admin.get('/admin/api/pages')).json.tree.find((p) => p.slug === 'shop');
  const page = (await admin.get('/admin/api/pages/' + shop.id)).json.page;
  const blocks = page.draft.map((b) => (b.type === 'products' ? { ...b, data: { ...b.data, filters: true } } : b));
  assert.equal((await admin.put(`/admin/api/pages/${shop.id}/draft`, { blocks, force: true })).status, 200);
  assert.equal((await admin.post(`/admin/api/pages/${shop.id}/publish`)).status, 200);
});
after(async () => { if (srv) await srv.stop(); });

test('product page: own title and description, canonical address, product tags, a photo with its size', async () => {
  const r = await anon().get('/product/hemweb-hoodie?utm_source=newsletter&variant=999');
  assert.equal(r.status, 200);
  assert.equal(titleOf(r.text), 'HemWeb hoodie – € 59,95 · HemWeb Demo');
  const desc = metaOf(r.text, 'name', 'description');
  assert.ok(desc.length <= 165 && desc.length > 50, desc);
  assert.match(desc, /^Charcoal hoodie, soft organic cotton\. € 59,95 · HemWeb Demo$/);
  assert.equal(canonical(r.text), PUBLIC + '/product/hemweb-hoodie', 'tracking and variant parameters point at the product');
  assert.equal(metaOf(r.text, 'property', 'og:type'), 'product');
  assert.equal(metaOf(r.text, 'property', 'og:url'), PUBLIC + '/product/hemweb-hoodie');
  assert.equal(metaOf(r.text, 'property', 'product:price:amount'), '59.95');
  assert.equal(metaOf(r.text, 'property', 'product:price:currency'), 'EUR');
  assert.equal(metaOf(r.text, 'property', 'product:availability'), 'in stock');
  assert.equal(metaOf(r.text, 'property', 'og:image'), PUBLIC + photo.url);
  assert.equal(metaOf(r.text, 'property', 'og:image:width'), String(photo.width));
  assert.equal(metaOf(r.text, 'property', 'og:image:height'), String(photo.height));
  assert.equal(metaOf(r.text, 'name', 'twitter:card'), 'summary_large_image');
  assert.equal((r.text.match(/<meta property="og:type"/g) || []).length, 1, 'the social module adds no second og:type');
  assert.equal((r.text.match(/<h1[\s>]/g) || []).length, 1, 'one H1');
  // the photo: alt text, size, loaded first
  const img = new RegExp(`<img src="${photo.url}" alt="HemWeb hoodie" width="${photo.width}" height="${photo.height}" fetchpriority="high"`);
  assert.match(r.text, img);
  assert.ok(!noindex(r.text));
  // a sold-out product says so
  const mug = await anon().get('/product/network-h-mug');
  assert.match(metaOf(mug.text, 'name', 'description'), /Sold out · HemWeb Demo$/);
  assert.equal(metaOf(mug.text, 'property', 'product:availability'), 'out of stock');
  // product cards: alt text, lazy, sized
  const shop = await anon().get('/shop');
  assert.match(shop.text, new RegExp(`<img src="${photo.url}" alt="HemWeb hoodie" width="${photo.width}" height="${photo.height}" loading="lazy" decoding="async">`));
});

test('product page: JSON-LD Product with Offer, shipping and returns as Google documents them, BreadcrumbList', async () => {
  let r = await anon().get('/product/hemweb-hoodie');
  let [product, crumbs, ...rest] = ld(r.text);
  assert.equal(rest.length, 0);
  checkProduct(product);
  assert.equal(product.name, 'HemWeb hoodie');
  assert.equal(product.url, PUBLIC + '/product/hemweb-hoodie');
  assert.equal(product.brand['@type'], 'Brand'); assert.equal(product.brand.name, 'HemWeb');
  assert.equal(product.offers.price, '59.95'); assert.equal(product.offers.priceCurrency, 'EUR');
  assert.equal(product.offers.availability, 'https://schema.org/InStock');
  assert.equal(product.offers.shippingDetails, undefined, 'no delivery times set: no shipping details (Google needs them)');
  assert.equal(product.offers.hasMerchantReturnPolicy, undefined, 'no return policy set: none invented');
  checkCrumbs(crumbs);
  assert.deepEqual(crumbs.itemListElement.map((c) => c.name), ['Shop', 'Merchandise', 'HemWeb hoodie']);
  assert.equal(crumbs.itemListElement[1].item, PUBLIC + '/shop?cat=Merchandise');
  assert.equal(crumbs.itemListElement[2].item, PUBLIC + '/product/hemweb-hoodie');

  // returns and delivery times in the SEO settings: on every offer, with the shop's countries and shipping costs
  let s = await admin.put('/admin/api/shop/seo/settings', { return_policy: 'finite', return_days: '' });
  assert.equal(s.status, 400, 'a return window needs its days');
  s = await admin.put('/admin/api/shop/seo/settings', { handling_min: 3, handling_max: 1 });
  assert.equal(s.status, 400);
  s = await admin.put('/admin/api/shop/seo/settings', { return_policy: 'finite', return_days: 30, return_fees: 'customer', handling_min: 0, handling_max: 1, transit_min: 1, transit_max: 3 });
  assert.equal(s.status, 200, s.text);
  r = await anon().get('/product/hemweb-hoodie');
  [product] = ld(r.text);
  checkProduct(product);
  const ship = product.offers.shippingDetails;
  assert.deepEqual(ship.map((x) => x.shippingDestination.addressCountry), ['NL', 'BE', 'DE']);
  assert.ok(ship.every((x) => x.shippingRate.value === 0), 'above the free-shipping amount: free');
  const pol = product.offers.hasMerchantReturnPolicy;
  assert.deepEqual([pol.returnPolicyCategory, pol.merchantReturnDays, pol.returnFees, pol.returnMethod], ['https://schema.org/MerchantReturnFiniteReturnWindow', 30, 'https://schema.org/ReturnFeesCustomerResponsibility', 'https://schema.org/ReturnByMail']);
  assert.deepEqual(pol.applicableCountry, ['NL', 'BE', 'DE']);
  const mug = ld((await anon().get('/product/network-h-mug')).text)[0];
  checkProduct(mug);
  assert.equal(mug.offers.availability, 'https://schema.org/OutOfStock');
  assert.equal(mug.offers.shippingDetails[0].shippingRate.value, 4.95, 'below it: the shipping costs');
  assert.equal(mug.offers.priceSpecification.priceType, 'https://schema.org/StrikethroughPrice', 'the "was" price');
  assert.equal(mug.offers.priceSpecification.price, '19.95');
  // switched off: no structured data, no product tags
  await admin.put('/admin/api/shop/seo/settings', { structured_data: false, social_tags: false });
  r = await anon().get('/product/hemweb-hoodie');
  assert.equal(ld(r.text).length, 0);
  assert.equal(metaOf(r.text, 'property', 'product:price:amount'), null);
  assert.equal(canonical(r.text), PUBLIC + '/product/hemweb-hoodie', 'the canonical address stays');
  await admin.put('/admin/api/shop/seo/settings', { structured_data: true, social_tags: true });
});

test('a product’s own SEO fields: title, description, GTIN, noindex, with the product in the admin', async () => {
  const hoodie = prod('hemweb-hoodie');
  let r = await putProduct(hoodie, { seo: { gtin: '1234567890123' } });
  assert.equal(r.status, 400, 'a GTIN with a wrong check digit');
  assert.match(r.json.error, /GTIN/);
  r = await putProduct(hoodie, { seo: { title: 'Organic hoodie with the HemWeb logo', description: 'Soft charcoal hoodie of organic cotton, embroidered logo. Free shipping in the Netherlands.', gtin: '8712345678906', mpn: 'HW-HOOD-01' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.product.seo.title, 'Organic hoodie with the HemWeb logo');
  assert.equal(r.json.product.seo.gtin, '8712345678906');
  const list = (await admin.get('/admin/api/shop/products')).json.products;
  assert.equal(list.find((p) => p.id === hoodie.id).seo.mpn, 'HW-HOOD-01');
  assert.equal(list.find((p) => p.slug === 'network-h-mug').seo.title, '');
  // a save without seo leaves the fields as they are
  assert.equal((await putProduct(hoodie, { summary: 'Charcoal hoodie, soft organic cotton.' })).json.product.seo.mpn, 'HW-HOOD-01');
  const page = await anon().get('/product/hemweb-hoodie');
  assert.equal(titleOf(page.text), 'Organic hoodie with the HemWeb logo · HemWeb Demo');
  assert.equal(metaOf(page.text, 'name', 'description'), 'Soft charcoal hoodie of organic cotton, embroidered logo. Free shipping in the Netherlands.');
  const [p] = ld(page.text);
  assert.equal(p.gtin, '8712345678906'); assert.equal(p.mpn, 'HW-HOOD-01');
  // noindex: hidden from search engines, the sitemap and the feed
  const mug = prod('network-h-mug');
  assert.equal((await putProduct(mug, { seo: { noindex: true } })).status, 200);
  assert.ok(noindex((await anon().get('/product/network-h-mug')).text));
  assert.doesNotMatch((await anon().get('/shop-sitemap.xml')).text, /network-h-mug/);
  assert.doesNotMatch((await anon().get('/shop-feed.xml')).text, /network-h-mug/);
  assert.equal((await putProduct(mug, { seo: { noindex: false } })).status, 200);
  assert.ok(!noindex((await anon().get('/product/network-h-mug')).text));
  // a shop manager without the shop.products permission cannot write them; anonymous never
  assert.ok([401, 403].includes((await anon().put('/admin/api/shop/products/' + hoodie.id, { seo: { title: 'x' } })).status));
});

test('the shop page: canonical per category, a description, ItemList and BreadcrumbList; search and thin categories noindex', async () => {
  let r = await anon().get('/shop?cat=merchandise&sort=price_asc&utm_campaign=x');
  assert.equal(r.status, 200);
  assert.equal(canonical(r.text), PUBLIC + '/shop?cat=Merchandise', 'sorting and tracking point at the category');
  assert.match(titleOf(r.text), /^Merchandise · Shop/);
  assert.equal(metaOf(r.text, 'name', 'description'), 'Merchandise: 2 products at HemWeb Demo, from € 14,95.');
  assert.ok(!noindex(r.text));
  const [list, crumbs] = ld(r.text);
  assert.equal(list['@type'], 'ItemList');
  assert.deepEqual(list.itemListElement.map((i) => [i.position, i.url]), [[1, PUBLIC + '/product/network-h-mug'], [2, PUBLIC + '/product/hemweb-hoodie']]);
  checkCrumbs(crumbs);
  assert.deepEqual(crumbs.itemListElement.map((c) => c.name), ['HemWeb Demo', 'Shop', 'Merchandise']);
  // the whole shop
  r = await anon().get('/shop?sort=name');
  assert.equal(canonical(r.text), PUBLIC + '/shop');
  assert.equal(ld(r.text)[0].itemListElement.length, 3);
  // a category with one product (fewer than 2), an unknown one, search results: noindex
  assert.ok(noindex((await anon().get('/shop?cat=Services')).text));
  assert.ok(noindex((await anon().get('/shop?cat=nothing-here')).text));
  const q = await anon().get('/shop?q=mug');
  assert.ok(noindex(q.text)); assert.equal(canonical(q.text), undefined);
  // a description of its own for a category
  await admin.put('/admin/api/shop/seo/settings', { category_texts: 'merchandise: Mugs and hoodies with the HemWeb logo.' });
  assert.equal(metaOf((await anon().get('/shop?cat=Merchandise')).text, 'name', 'description'), 'Mugs and hoodies with the HemWeb logo.');
  await admin.put('/admin/api/shop/seo/settings', { thin_category: 0 });
  assert.ok(!noindex((await anon().get('/shop?cat=Services')).text), 'thin categories may be indexed when the owner wants');
  await admin.put('/admin/api/shop/seo/settings', { thin_category: 2 });
});

test('cart, checkout, accounts and search results: noindex and kept out by robots.txt', async () => {
  for (const u of ['/cart', '/account', '/search?q=hoodie']) assert.ok(noindex((await anon().get(u)).text), u);
  const robots = (await anon().get('/robots.txt')).text;
  for (const l of ['Disallow: /cart', 'Disallow: /order/', 'Disallow: /account$', 'Disallow: /account/', 'Disallow: /*?q=', `Sitemap: ${PUBLIC}/shop-sitemap.xml`]) assert.ok(robots.split('\n').includes(l), l);
  assert.doesNotMatch(robots, /Disallow: \/product|Disallow: \/shop-feed/);
});

test('sitemap: one address per product with its photos and last change, categories that are not thin', async () => {
  const r = await anon().get('/shop-sitemap.xml');
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /xml/);
  assert.ok(wellFormed(r.text), 'well-formed XML');
  assert.match(r.text, /xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/);
  const urls = [...r.text.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
  const hoodie = urls.find((u) => u.includes('<loc>' + PUBLIC + '/product/hemweb-hoodie</loc>'));
  assert.ok(hoodie);
  assert.match(hoodie, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  assert.ok(hoodie.includes(`<image:image><image:loc>${PUBLIC}${photo.url}</image:loc></image:image>`));
  assert.ok(urls.some((u) => u.includes(`<loc>${PUBLIC}/shop?cat=Merchandise</loc>`)));
  assert.ok(!urls.some((u) => u.includes('cat=Services')), 'a thin category is left out');
  // the site's /sitemap.xml has the same entries
  const main = await anon().get('/sitemap.xml');
  assert.ok(wellFormed(main.text));
  assert.ok(main.text.includes(`${photo.url}</image:loc>`));
  assert.equal((main.text.match(/\/product\/hemweb-hoodie<\/loc>/g) || []).length, 1);
});

test('Merchant Center feed: RSS 2.0 with the g: fields, shipping per country, no payment services named', async () => {
  const r = await anon().get('/shop-feed.xml');
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /xml/);
  assert.ok(wellFormed(r.text), 'well-formed XML');
  assert.match(r.text, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<rss version="2\.0" xmlns:g="http:\/\/base\.google\.com\/ns\/1\.0">/);
  const items = [...r.text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  assert.equal(items.length, 2, 'products without a photo are left out (Google needs one)');
  const get = (it, k) => { const m = new RegExp(`<${k}>([^<]*)</${k}>`).exec(it); return m && m[1]; };
  const hoodie = items.find((it) => get(it, 'g:id') === String(prod('hemweb-hoodie').id));
  for (const k of ['g:id', 'title', 'description', 'link', 'g:image_link', 'g:availability', 'g:price', 'g:condition', 'g:brand']) assert.ok(get(hoodie, k), k);
  assert.equal(get(hoodie, 'link'), PUBLIC + '/product/hemweb-hoodie');
  assert.equal(get(hoodie, 'g:image_link'), PUBLIC + photo.url);
  assert.equal(get(hoodie, 'g:price'), '59.95 EUR');
  assert.equal(get(hoodie, 'g:availability'), 'in_stock');
  assert.equal(get(hoodie, 'g:gtin'), '8712345678906'); assert.equal(get(hoodie, 'g:mpn'), 'HW-HOOD-01');
  assert.equal(get(hoodie, 'g:identifier_exists'), null);
  assert.equal(get(hoodie, 'g:product_type'), 'Merchandise');
  assert.deepEqual([...hoodie.matchAll(/<g:shipping><g:country>([A-Z]{2})<\/g:country><g:price>([^<]+)<\/g:price><\/g:shipping>/g)].map((m) => [m[1], m[2]]), [['NL', '0.00 EUR'], ['BE', '0.00 EUR'], ['DE', '0.00 EUR']]);
  const mug = items.find((it) => get(it, 'g:id') === String(prod('network-h-mug').id));
  assert.equal(get(mug, 'g:availability'), 'out_of_stock');
  assert.equal(get(mug, 'g:price'), '19.95 EUR'); assert.equal(get(mug, 'g:sale_price'), '14.95 EUR');
  assert.equal(get(mug, 'g:identifier_exists'), 'no');
  assert.equal(get(mug, 'g:brand'), null, 'no brand of its own and none set');
  // a default brand and Google category per shop category
  await admin.put('/admin/api/shop/seo/settings', { brand: 'HemWeb', google_category: '5032', category_map: 'merchandise = Home & Garden > Kitchen & Dining' });
  const f2 = (await anon().get('/shop-feed.xml')).text;
  const mug2 = [...f2.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]).find((it) => get(it, 'g:id') === String(prod('network-h-mug').id));
  assert.equal(get(mug2, 'g:brand'), 'HemWeb');
  assert.equal(get(mug2, 'g:google_product_category'), 'Home &amp; Garden &gt; Kitchen &amp; Dining');
  assert.doesNotMatch(f2, /mollie|stripe|paypal|klarna|ideal|bancontact|kraken|bunq|tikkie|skrill|revolut/i);
  // the admin sees the feed's address and what is in it
  const st = (await admin.get('/admin/api/shop/seo/settings')).json;
  assert.equal(st.feed_url, PUBLIC + '/shop-feed.xml');
  assert.deepEqual([st.feed.items, st.feed.skipped.image], [2, 1]);
  // switched off: gone
  await admin.put('/admin/api/shop/seo/settings', { feed: false });
  assert.equal((await anon().get('/shop-feed.xml')).status, 404);
  await admin.put('/admin/api/shop/seo/settings', { feed: true });
});

test('variants and languages: one address per product, ProductGroup with its variants, hreflang in the sitemap', async () => {
  // the product pages per language (/<lang>/product/<slug>) and variants (group_key, options) come from the shop's
  // product-lang and variants work; here the database gets those columns and the shop says it has the pages
  const dataDir = srv.dataDir;
  await srv.stop(); srv = null;
  process.env.DATA_DIR = dataDir;
  const db = require('../src/core/db');
  const d = db.get();
  const cols = d.prepare('PRAGMA table_info(products)').all().map((c) => c.name);
  for (const c of ['group_key', 'options', 'images']) if (!cols.includes(c)) d.exec(`ALTER TABLE products ADD COLUMN ${c} TEXT NOT NULL DEFAULT ''`);
  const ins = d.prepare("INSERT INTO products (slug, name, summary, price_cents, stock, image, category, group_key, options, sort, active) VALUES (?,?,?,?,?,?,?,?,?,?,1)");
  ins.run('pepe-tee-black-m', 'Pepe tee – Black / M', 'A tee.', 2495, 5, photo.url, 'Merchandise', 'pepe-tee', JSON.stringify({ Colour: 'Black', Size: 'M' }), 10);
  ins.run('pepe-tee-black-l', 'Pepe tee – Black / L', 'A tee.', 2695, 0, photo.url, 'Merchandise', 'pepe-tee', JSON.stringify({ Colour: 'Black', Size: 'L' }), 11);
  db.setSetting('site', { ...db.getSetting('site', {}), languages: ['nl'] });
  const shopMod = require('../src/modules/shop');
  shopMod.features = [...(shopMod.features || []), 'product-lang'];
  const seo = require('../src/modules/shop/seo');

  const xml = seo.sitemapXml(PUBLIC);
  assert.ok(wellFormed(xml));
  const tee = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]).filter((u) => u.includes('pepe-tee'));
  assert.deepEqual(tee.map((u) => /<loc>([^<]+)<\/loc>/.exec(u)[1]), [PUBLIC + '/en/product/pepe-tee-black-m', PUBLIC + '/nl/product/pepe-tee-black-m'], 'one address per language, the first variant');
  for (const u of tee) {
    assert.ok(u.includes(`<xhtml:link rel="alternate" hreflang="en" href="${PUBLIC}/en/product/pepe-tee-black-m"/>`));
    assert.ok(u.includes(`<xhtml:link rel="alternate" hreflang="nl" href="${PUBLIC}/nl/product/pepe-tee-black-m"/>`));
    assert.ok(u.includes(`<xhtml:link rel="alternate" hreflang="x-default" href="${PUBLIC}/en/product/pepe-tee-black-m"/>`));
  }

  // the page of the L variant: the product's canonical address in its language, a ProductGroup
  const row = d.prepare("SELECT * FROM products WHERE slug = 'pepe-tee-black-l'").get();
  const req = { path: '/nl/product/pepe-tee-black-l', protocol: 'https', get: () => 'shop.example.com', query: { variant: String(row.id) } };
  const S = seo.productPage(req, row);
  assert.equal(S.url, PUBLIC + '/nl/product/pepe-tee-black-m');
  assert.equal(S.extra.canonical, PUBLIC + '/nl/product/pepe-tee-black-m');
  assert.equal(S.extra.meta['og:url'], S.url); assert.equal(S.extra.meta['product:price:amount'], '24.95');
  assert.match(S.extra.head, /hreflang="x-default" href="https:\/\/shop\.example\.com\/en\/product\/pepe-tee-black-m"/);
  assert.equal(nb(S.title), 'Pepe tee – vanaf € 24,95');
  assert.equal(S.alt, 'Pepe tee – Black / L');
  const group = ld(S.extra.head)[0];
  assert.equal(group['@type'], 'ProductGroup');
  assert.equal(group.name, 'Pepe tee'); assert.equal(group.productGroupID, 'pepe-tee'); assert.equal(group.url, S.url);
  assert.deepEqual(group.variesBy, ['https://schema.org/size', 'https://schema.org/color']);
  assert.equal(group.hasVariant.length, 2);
  for (const v of group.hasVariant) { checkProduct({ '@context': 'https://schema.org', ...v }); assert.equal(v.color, 'Black'); assert.match(v.offers.url, new RegExp(`^${PUBLIC}/nl/product/pepe-tee-black-m\\?variant=\\d+$`)); }
  assert.deepEqual(group.hasVariant.map((v) => [v.size, v.offers.price, v.offers.availability]), [['M', '24.95', 'https://schema.org/InStock'], ['L', '26.95', 'https://schema.org/OutOfStock']]);

  // the feed: every variant, grouped, with its size and colour
  const feed = seo.feed(PUBLIC).xml;
  assert.ok(wellFormed(feed));
  const items = [...feed.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]).filter((it) => it.includes('pepe-tee'));
  assert.equal(items.length, 2);
  for (const it of items) { assert.match(it, /<g:item_group_id>pepe-tee<\/g:item_group_id>/); assert.match(it, /<g:color>Black<\/g:color>/); assert.match(it, /<link>https:\/\/shop\.example\.com\/en\/product\/pepe-tee-black-m\?variant=\d+<\/link>/); }
  assert.deepEqual(items.map((it) => /<g:size>(\w+)<\/g:size>/.exec(it)[1]), ['M', 'L']);
  assert.match(items[1], /<title>Pepe tee – Black \/ L<\/title>/);
  db.close();
});

test('a theme that writes its own og:type and canonical gets the product’s instead, once', () => {
  if (!process.env.DATA_DIR) process.env.DATA_DIR = tmpDir('shop-seo');   // the CMS's files, when this test runs alone
  const { seoTags } = require('../src/core/render');
  const page = '<html><head><title>x</title><meta property="og:type" content="website"><meta content="Pepecoin" property="og:title"><link rel="canonical" href="/old">'
    + '<meta name="twitter:card" content="summary_large_image"><meta property="og:type" content="website"></head><body><meta property="og:type" content="in the body stays"></body></html>';
  const out = seoTags(page, { extra: { canonical: 'https://shop.example.com/product/x', meta: { 'og:type': 'product', 'og:title': 'X & Y', 'product:price:amount': '9.95', 'twitter:card': 'summary', 'og:image': '' } } });
  const head = out.slice(0, out.indexOf('</head>'));
  assert.deepEqual([...head.matchAll(/<meta property="og:type" content="([^"]+)">/g)].map((m) => m[1]), ['product'], 'one og:type, the product’s');
  assert.match(head, /<meta property="og:title" content="X &amp; Y">/);
  assert.doesNotMatch(head, /Pepecoin|\/old|summary_large_image|og:image/);
  assert.match(head, /<link rel="canonical" href="https:\/\/shop\.example\.com\/product\/x">/);
  assert.match(head, /<meta property="product:price:amount" content="9\.95">\n$/);
  assert.match(out, /in the body stays/);
  assert.equal(seoTags(page, { extra: {} }), page, 'nothing to change: the page as it was');
  assert.equal(seoTags(page, { edit: true, extra: { canonical: 'x' } }), page, 'not while editing');
});
