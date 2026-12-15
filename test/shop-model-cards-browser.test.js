'use strict';
// In a real browser (Playwright, when it is installed; skipped otherwise), 15 Dec 2026: each phone case as its own
// product. A seeded phone case in one finish for six iPhones and a hoodie in three colours × three sizes: six phone case
// cards and three hoodie cards (never one per size), on a desktop and on a 390px phone without sideways scrolling; Buy on
// the "iPhone 12" card opens the dialog with iPhone 12 chosen (the Model picker), ready to add to the cart; the card's
// link opens the product page with it chosen. Screenshots go to HEMWEB_SHOTS (default: <tmp>/hemweb-model-cards-shots).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, client } = require('./helpers');

function playwright() {
  const tries = ['playwright', process.env.PLAYWRIGHT_PATH, '/usr/local/lib/node_modules_global/playwright', path.join(os.homedir(), '.npm-global/lib/node_modules/playwright'), '/home/claude/.npm-global/lib/node_modules/playwright'];
  for (const t of tries) { if (!t) continue; try { return require(t); } catch { /* next */ } }
  return null;
}
const pw = playwright();
const SHOTS = process.env.HEMWEB_SHOTS || path.join(os.tmpdir(), 'hemweb-model-cards-shots');

// a coloured square for every /img/<name>.png the shop asks for
const RGB = { black: [17, 17, 17], navy: [28, 37, 65], green: [46, 139, 87] };
const MODELS = ['iPhone 11', 'iPhone 11 Pro', 'iPhone 12', 'iPhone 12 Pro', 'iPhone 13', 'iPhone 13 Pro Max'];
MODELS.forEach((m, i) => { RGB['case-' + m.toLowerCase().replace(/ /g, '-')] = [60 + i * 30, 170 - i * 15, 90 + i * 20]; });
function png(rgb) {
  const zlib = require('zlib');
  const w = 64, h = 64, raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) raw.set(rgb, y * (w * 3 + 1) + 1 + x * 3); }
  const crc = (b) => { let c, k = -1; for (let n = 0; n < b.length; n++) { c = (k ^ b[n]) & 0xff; for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; k = (k >>> 8) ^ c; } return (k ^ -1) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

let srv, admin, browser, shopPath;
const ids = {};
before(async () => {
  if (!pw) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  srv = await startServer();
  admin = client(srv.base); await admin.login();
  for (const p of (await admin.get('/admin/api/shop/products')).json.products) await admin.del('/admin/api/shop/products/' + p.id);
  const mk = async (b) => { const r = await admin.post('/admin/api/shop/products', b); assert.equal(r.status, 201, r.text); return r.json.product; };
  for (const m of MODELS) ids[m] = (await mk({ name: `Pepecoin iPhone Case – Glossy / ${m}`, price_cents: m.includes('Pro') ? 2495 : 1995, category: 'Phone cases', group_key: 'pepe-case',
    options: `Colour: Glossy, Model: ${m}`, image: `/img/case-${m.toLowerCase().replace(/ /g, '-')}.png` })).id;
  for (const c of ['Black', 'Navy', 'Green']) for (const sz of ['S', 'M', 'L']) await mk({ name: `Pepe hoodie – ${c} / ${sz}`, price_cents: 3995, category: 'Hoodies', group_key: 'pepe-hoodie', options: `Colour: ${c}, Size: ${sz}`, image: `/img/${c.toLowerCase()}.png` });
  const page = (await admin.post('/admin/api/pages', { title: 'Store' })).json.page;
  const p = (await admin.get('/admin/api/pages/' + page.id)).json.page;
  await admin.put(`/admin/api/pages/${page.id}/draft`, { rev: p.draft_rev, blocks: [{ type: 'products', data: { title: 'Store', filters: true, limit: 0, cols: 3 } }] });
  await admin.post(`/admin/api/pages/${page.id}/publish`);
  shopPath = page.path;
  browser = await pw.chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (srv) await srv.stop(); });

async function open(url, { width = 1280, height = 900 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route('**/img/*.png', (r) => { const k = path.basename(new URL(r.request().url()).pathname, '.png'); r.fulfill({ status: 200, contentType: 'image/png', body: png(RGB[k] || [128, 128, 128]) }); });
  await page.goto(srv.base + url, { waitUntil: 'networkidle' });
  return page;
}

test('a card per phone and per hoodie colour; Buy on "iPhone 12" opens with iPhone 12 chosen (desktop, 390px)', { skip: !pw && 'Playwright is not installed' }, async () => {
  for (const [w, h, name] of [[1280, 900, 'desktop'], [390, 844, 'mobile']]) {
    const page = await open(shopPath, { width: w, height: h });
    const cases = page.locator('article.product.is-model');
    const hoodies = page.locator('article.product.is-colour');
    assert.equal(await cases.count(), 6, 'six phones, six cards');
    assert.equal(await hoodies.count(), 3, 'three colours, three cards (sizes never)');
    const info = await cases.evaluateAll((as) => as.map((a) => ({ title: a.querySelector('h3').textContent.trim(), href: a.querySelector('h3 a').getAttribute('href'), img: a.querySelector('.product__img img').getAttribute('src') })));
    assert.deepEqual(info.map((x) => x.title), MODELS.map((m) => `Pepecoin iPhone Case – ${m}`));
    assert.ok(info.every((x, i) => x.href.endsWith('?model=' + encodeURIComponent(MODELS[i]))), 'each its own link');
    assert.ok(info.every((x, i) => x.img.endsWith(`case-${MODELS[i].toLowerCase().replace(/ /g, '-')}.png`)), 'each its own photo');
    assert.deepEqual(await hoodies.locator('h3').allInnerTexts(), ['Pepe hoodie – Black', 'Pepe hoodie – Navy', 'Pepe hoodie – Green']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: no sideways scrolling`);
    await page.locator('#products').screenshot({ path: path.join(SHOTS, `model-cards-${name}.png`) });
    // Buy on the iPhone 12 card: the dialog with iPhone 12 chosen, Glossy the only finish, ready for the cart
    const c12 = cases.filter({ hasText: 'iPhone 12' }).filter({ hasNotText: 'Pro' });
    await c12.scrollIntoViewIfNeeded();
    await c12.locator('.product__buy').click();
    await page.locator('.buy-dialog [data-buy-form]').waitFor();
    assert.equal(await page.locator('.buy-dialog input[data-opt-input="Model"][value="iPhone 12"]').isChecked(), true, 'iPhone 12 chosen');
    assert.equal(await page.locator('.buy-dialog input[data-opt-input="Model"]:checked').count(), 1);
    assert.match(await page.locator('.buy-dialog fieldset[data-opt="Model"] legend').innerText(), /^Model\s*\*?:\s*iPhone 12$/);
    assert.equal(await page.locator('.buy-dialog [data-buy-add]').isDisabled(), false, 'ready to add to the cart');
    assert.match(await page.locator('.buy-dialog [data-buy-img] img').getAttribute('src'), /case-iphone-12\.png$/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: the dialog fits`);
    await page.screenshot({ path: path.join(SHOTS, `model-cards-buy-iphone-12-${name}.png`), fullPage: false });
    // another phone in the dialog: its photo follows
    await page.locator('.buy-dialog label:has(input[data-opt-input="Model"][value="iPhone 13"])').click();
    assert.match(await page.locator('.buy-dialog [data-buy-img] img').getAttribute('src'), /case-iphone-13\.png$/);
    await page.context().close();
  }
});

test('the card’s link: the product page with its phone chosen', { skip: !pw && 'Playwright is not installed' }, async () => {
  const page = await open(shopPath, { width: 390, height: 844 });
  await page.locator('article.product.is-model', { hasText: 'iPhone 13 Pro Max' }).locator('h3 a').click();
  await page.waitForURL(/model=iPhone%2013%20Pro%20Max/);
  assert.equal(await page.locator('h1').innerText(), 'Pepecoin iPhone Case');
  assert.equal(await page.locator('[data-buy-form] input[data-opt-input="Model"][value="iPhone 13 Pro Max"]').isChecked(), true);
  assert.equal(await page.locator('[data-buy-form] input[data-opt-input="Model"]').count(), 6, 'every phone to choose from');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scrolling');
  await page.locator('[data-buy-form]').screenshot({ path: path.join(SHOTS, 'model-product-page-mobile.png') });
  await page.context().close();
});
