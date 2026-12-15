'use strict';
// In a real browser (Playwright, when it is installed; skipped otherwise), 15 Dec 2026: a seeded shop's category menu
// with its children on a desktop and on a 390px phone, a card per colour (colour cards, the Buy dialog on that colour),
// with colour cards off a card's colour swatches (robust against a theme's button rules) switching the photo and the card's
// link, a product translated into Dutch by (a stand-in for) Claude, and prices following the rate live: fetched again
// (HWPrices.refresh) and pushed by the site with the 'hw:rate' event (preventDefault: the shop paints them).
// Screenshots go to HEMWEB_SHOTS (default: <tmp>/hemweb-shop-catalog-shots).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { startServer, client } = require('./helpers');

function playwright() {
  const tries = ['playwright', process.env.PLAYWRIGHT_PATH, '/usr/local/lib/node_modules_global/playwright', path.join(os.homedir(), '.npm-global/lib/node_modules/playwright'), '/home/claude/.npm-global/lib/node_modules/playwright'];
  for (const t of tries) { if (!t) continue; try { return require(t); } catch { /* next */ } }
  return null;
}
const pw = playwright();
const SHOTS = process.env.HEMWEB_SHOTS || path.join(os.tmpdir(), 'hemweb-shop-catalog-shots');

// a coloured square for every /img/<colour>.png the shop asks for
const COLOURS = { black: [17, 17, 17], white: [245, 245, 245], navy: [28, 37, 65], green: [46, 139, 87], tee: [200, 16, 46], mug: [240, 200, 60], cap: [90, 90, 90] };
function png(rgb) {
  const zlib = require('zlib');
  const w = 64, h = 64, raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) raw.set(rgb, y * (w * 3 + 1) + 1 + x * 3); }
  const crc = (b) => { let c, k = -1; for (let n = 0; n < b.length; n++) { c = (k ^ b[n]) & 0xff; for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; k = (k >>> 8) ^ c; } return (k ^ -1) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Claude's stand-in: "NL " before every text
const ai = http.createServer(async (req, res) => {
  let body = ''; for await (const ch of req) body += ch;
  const input = JSON.parse(JSON.parse(body).messages[0].content);
  const out = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, /</.test(v) ? v.replace(/>([^<]+)</g, (m, x) => (x.trim() ? `>NL ${x}<` : m)) : `Kikker ${v}`]));
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(out) }], stop_reason: 'end_turn' }));
});

let srv, admin, browser, shopPath, hoodie;
before(async () => {
  if (!pw) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await new Promise((r) => ai.listen(0, '127.0.0.1', r));
  srv = await startServer({ HEMWEB_ANTHROPIC_URL: `http://127.0.0.1:${ai.address().port}`, HEMWEB_TRANSLATE_GAP_MS: '0', HEMWEB_KRAKEN_API: 'http://127.0.0.1:9' });
  admin = client(srv.base); await admin.login();
  const mk = async (b) => { const r = await admin.post('/admin/api/shop/products', b); assert.equal(r.status, 201, r.text); return r.json.product; };
  for (const c of ['Black', 'White', 'Navy', 'Green']) for (const sz of ['S', 'M', 'L']) {
    const p = await mk({ name: `Frog hoodie – ${c} / ${sz}`, summary: 'Warm and green', description: '<p>Soft <b>cotton</b>.</p>', price_cents: 3995, category: 'Hoodies', group_key: 'frog-hoodie', options: `Colour: ${c}, Size: ${sz}`, image: `/img/${c.toLowerCase()}.png` });
    if (!hoodie) hoodie = p;
  }
  await mk({ name: 'Frog tee', price_cents: 1995, category: 'T-shirts', image: '/img/tee.png' });
  await mk({ name: 'Frog cap', price_cents: 1795, category: 'Hats & caps', image: '/img/cap.png' });
  await mk({ name: 'Frog mug', price_cents: 995, category: 'Mugs', image: '/img/mug.png' });
  // the standard tree, and the products' categories put in it
  await admin.post('/admin/api/shop/categories/defaults', {});
  const page = (await admin.post('/admin/api/pages', { title: 'Store' })).json.page;
  const p = (await admin.get('/admin/api/pages/' + page.id)).json.page;
  await admin.put(`/admin/api/pages/${page.id}/draft`, { rev: p.draft_rev, blocks: [{ type: 'products', data: { title: 'Store', filters: true, limit: 0, cols: 3 } }] });
  await admin.post(`/admin/api/pages/${page.id}/publish`);
  shopPath = page.path;
  // Dutch next to English, translated by Claude; prices also in PEP
  const site = (await admin.get('/admin/api/settings')).json.site;
  await admin.put('/admin/api/settings', { ...site, languages_extra: 'nl' });
  await admin.put('/admin/api/shop/translations/settings', { anthropic_key: 'sk-ant-test-0123456789abcdefghij' });
  await admin.post('/admin/api/shop/translations/run', {});
  for (let i = 0; i < 100; i++) { const st = (await admin.get('/admin/api/shop/translations/status')).json; if (!st.running && st.pending === 0) break; await new Promise((r) => setTimeout(r, 100)); }
  await admin.put('/admin/api/shop/settings', { provider: { id: 'kraken', price_coin: 'PEP' } });
  browser = await pw.chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (srv) await srv.stop(); ai.close(); });

async function open(url, { width = 1280, height = 900, rate = 0.0004 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.state = { rate };
  await page.addInitScript(() => { addEventListener('hw:rate-ready', (e) => { window.__rateReady = e.detail; }); });
  await page.route('**/img/*.png', (r) => { const k = path.basename(new URL(r.request().url()).pathname, '.png'); r.fulfill({ status: 200, contentType: 'image/png', body: png(COLOURS[k] || [128, 128, 128]) }); });
  await page.route('**/shop-api/coin-price', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ symbol: 'PEP', name: 'Pepecoin', eur: page.state.rate, at: new Date().toISOString() }) }));
  await page.goto(srv.base + url, { waitUntil: 'networkidle' });
  return page;
}

test('the category menu with its children: desktop and a 390px phone', { skip: !pw && 'Playwright is not installed' }, async () => {
  for (const [w, h, name] of [[1280, 900, 'desktop'], [390, 844, 'mobile']]) {
    const page = await open(shopPath, { width: w, height: h });
    const clothing = page.locator('details.shop-cat', { hasText: 'Clothing' });
    await assert.doesNotReject(clothing.waitFor());
    assert.equal(await clothing.locator('.shop-cat__panel').isVisible(), false, 'closed at first');
    await clothing.locator('summary').click();
    const panel = clothing.locator('.shop-cat__panel');
    assert.equal(await panel.isVisible(), true);
    // every colour of the hoodie counts as a product of its own (colour cards, on by default)
    assert.deepEqual((await panel.locator('a').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()), ['All Clothing 6', 'Hoodies 4', 'T-shirts 1', 'Hats & caps 1']);
    const box = await panel.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= w + 1, `${name}: the panel fits the screen (${JSON.stringify(box)})`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: no sideways scrolling`);
    await page.screenshot({ path: path.join(SHOTS, `categories-${name}.png`), fullPage: false });
    // opening another parent closes the first; Esc closes
    await page.locator('details.shop-cat', { hasText: 'Accessories' }).locator('summary').click();
    assert.equal(await panel.isVisible(), false);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('details.shop-cat[open]').count(), 0);
    // a child: its parent's row of categories and the breadcrumb
    await clothing.locator('summary').click();
    await panel.locator('a', { hasText: 'Hoodies' }).click();
    await page.waitForURL(/cat=Hoodies/);
    assert.match(await page.locator('.shop-crumbs').innerText(), /Clothing[\s\S]*Hoodies/);
    assert.equal(await page.locator('.shop-subcats a[aria-current]').innerText().then((t) => t.replace(/\s+\d+$/, '')), 'Hoodies');
    await page.screenshot({ path: path.join(SHOTS, `category-hoodies-${name}.png`), fullPage: false });
    await page.context().close();
  }
});

test('each colour its own product: a card per colour with its photo, name and link; Buy opens on that colour (desktop, 390px)', { skip: !pw && 'Playwright is not installed' }, async () => {
  for (const [w, h, name] of [[1280, 900, 'desktop'], [390, 844, 'mobile']]) {
    const page = await open(shopPath, { width: w, height: h });
    const cards = page.locator('article.product.is-colour');
    assert.equal(await cards.count(), 4, 'four colours, four cards');
    const info = await cards.evaluateAll((as) => as.map((a) => ({ title: a.querySelector('h3').textContent.trim(), href: a.querySelector('h3 a').getAttribute('href'), img: a.querySelector('.product__img img').getAttribute('src'), swatches: a.querySelectorAll('[data-swatch]').length })));
    assert.deepEqual(info.map((x) => x.title), ['Frog hoodie – Black', 'Frog hoodie – White', 'Frog hoodie – Navy', 'Frog hoodie – Green']);
    assert.deepEqual(info.map((x) => x.img.replace(/^.*\//, '')), ['black.png', 'white.png', 'navy.png', 'green.png'], 'each its own photo');
    assert.ok(info.every((x, i) => x.href.endsWith('?colour=' + ['Black', 'White', 'Navy', 'Green'][i])), 'each its own link');
    assert.ok(info.every((x) => x.swatches === 0), 'no swatches on a colour’s card');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}: no sideways scrolling`);
    await cards.nth(2).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, `colour-cards-${name}.png`), fullPage: false });
    // Buy on the navy card: the dialog with navy chosen and its photo, the size still to choose
    await cards.nth(2).locator('.product__buy').click();
    await page.locator('.buy-dialog [data-buy-form]').waitFor();
    assert.equal(await page.locator('.buy-dialog input[data-opt-input="Colour"][value="Navy"]').isChecked(), true);
    assert.equal(await page.locator('.buy-dialog input[data-opt-input="Size"]:checked').count(), 0, 'the size still to choose');
    assert.equal(await page.locator('.buy-dialog [data-buy-add]').isDisabled(), true);
    assert.match(await page.locator('.buy-dialog [data-buy-img] img').getAttribute('src'), /navy\.png$/);
    await page.screenshot({ path: path.join(SHOTS, `colour-cards-buy-navy-${name}.png`), fullPage: false });
    await page.context().close();
  }
});

test('colour swatches on a card switch its photo (hover, focus) and choose the colour (click: links and Buy button)', { skip: !pw && 'Playwright is not installed' }, async () => {
  // "Show each colour as its own product" off: one card per product with its colours as swatches
  await admin.put('/admin/api/shop/settings', { colour_cards: false });
  const page = await open(shopPath);
  const card = page.locator('article.product', { hasText: 'Frog hoodie' });
  const img = card.locator('.product__img img');
  assert.match(await img.getAttribute('src'), /black\.png$/);
  assert.equal(await card.locator('[data-swatch]').count(), 4);
  await card.locator('[data-swatch][aria-label="Navy"]').hover();
  assert.match(await img.getAttribute('src'), /navy\.png$/, 'hover shows the colour');
  await page.mouse.move(0, 0);
  assert.match(await img.getAttribute('src'), /black\.png$/, 'leaving shows the chosen colour again');
  await card.locator('[data-swatch][aria-label="Green"]').focus();
  assert.match(await img.getAttribute('src'), /green\.png$/, 'focus shows it too');
  await card.locator('[data-swatch][aria-label="White"]').click();
  assert.match(await img.getAttribute('src'), /white\.png$/);
  assert.equal(await card.locator('[data-swatch][aria-label="White"]').getAttribute('aria-pressed'), 'true');
  assert.match(await card.locator('h3 a').getAttribute('href'), /\?colour=White$/);
  await page.mouse.move(0, 0);
  assert.match(await img.getAttribute('src'), /white\.png$/, 'the chosen colour stays');
  await card.screenshot({ path: path.join(SHOTS, 'card-swatches.png') });
  // keyboard: Enter on a swatch chooses it; the Buy dialog opens on that colour
  await card.locator('[data-swatch][aria-label="Navy"]').focus();
  await page.keyboard.press('Enter');
  assert.match(await img.getAttribute('src'), /navy\.png$/);
  await card.locator('.product__buy').click();
  await page.locator('.buy-dialog [data-buy-form]').waitFor();
  assert.equal(await page.locator('.buy-dialog input[data-opt-input="Colour"][value="Navy"]').isChecked(), true);
  await page.screenshot({ path: path.join(SHOTS, 'buy-dialog-navy.png') });
  await page.context().close();
  await admin.put('/admin/api/shop/settings', { colour_cards: true });
});

test('swatches keep their colour under a theme’s own button rules and without the shop’s stylesheet', { skip: !pw && 'Playwright is not installed' }, async () => {
  await admin.put('/admin/api/shop/settings', { colour_cards: false });
  try {
    const page = await open(shopPath);
    const dots = async () => page.locator('article.product [data-swatch]').evaluateAll((bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), getComputedStyle(b.querySelector('.swatch__dot')).backgroundColor]; }));
    const want = [[24, 24, 'rgb(17, 17, 17)'], [24, 24, 'rgb(255, 255, 255)'], [24, 24, 'rgb(28, 37, 65)'], [24, 24, 'rgb(46, 139, 87)']];
    assert.deepEqual(await dots(), want);
    // a theme's rules for buttons (pepecoin.be: the swatches came out as grey dashes)
    await page.addStyleTag({ content: 'button { background: #9ca3af; height: 6px; padding: 8px 20px; border-radius: 0; min-width: 80px; border: 1px solid #666; } .card button, .product button { background: #888; height: 6px; }' });
    assert.deepEqual(await dots(), want, 'round dots in their colours');
    // a site still holding a shop.css from before the swatches: the button's and the dot's own style attributes
    await page.evaluate(() => document.querySelectorAll('link[rel=stylesheet]').forEach((l) => { if (/\/shop\.css/.test(l.href)) l.remove(); }));
    const bare = await dots();
    assert.deepEqual(bare.map((x) => x[2]), want.map((x) => x[2]), 'still in their colours');
    assert.ok(bare.every(([w2, h2]) => w2 === h2 && w2 >= 20), 'still round, not dashes: ' + JSON.stringify(bare));
    await page.locator('article.product:has([data-swatch])').screenshot({ path: path.join(SHOTS, 'swatches-hostile-theme.png') });
    await page.context().close();
  } finally { await admin.put('/admin/api/shop/settings', { colour_cards: true }); }
});

test('a translated product in Dutch, the original in English', { skip: !pw && 'Playwright is not installed' }, async () => {
  let page = await open('/nl/product/' + hoodie.slug);
  assert.equal(await page.locator('h1').innerText(), 'Kikker Frog hoodie');
  assert.match(await page.locator('.pd-desc .prose').innerHTML(), /<p>NL Soft <b>NL cotton<\/b>NL \.<\/p>/);
  await page.screenshot({ path: path.join(SHOTS, 'product-nl.png'), fullPage: false });
  await page.context().close();
  page = await open('/product/' + hoodie.slug);
  assert.equal(await page.locator('h1').innerText(), 'Frog hoodie');
  await page.context().close();
});

test('live prices: fetched again, and pushed by the site with hw:rate (the shop paints them: preventDefault)', { skip: !pw && 'Playwright is not installed' }, async () => {
  const page = await open(shopPath, { rate: 0.0004 });
  const alt = page.locator('article.product', { hasText: 'Frog mug' }).locator('[data-coin-alt]');
  await alt.waitFor();
  const text = async () => (await alt.innerText()).replace(/\s+/g, ' ');
  assert.match(await text(), /24[.,]875 PEP/, '€ 9,95 at € 0,0004 a PEP');
  assert.deepEqual(await page.evaluate(() => window.__rateReady), { base: 'EUR', coin: 'PEP' }, 'the shop says it listens (a site sends its rate again)');
  // the rate changes at the source: the next fetch paints it
  page.state.rate = 0.0005;
  await page.evaluate(() => window.HWPrices.refresh());
  assert.match(await text(), /19[.,]900 PEP/);
  // the site pushes its own live price: the shop takes it and tells the site so
  const prevented = await page.evaluate(() => {
    const ev = new CustomEvent('hw:rate', { cancelable: true, detail: { code: 'PEP', eurPerUnit: 0.001, usdPerUnit: 0.00108, source: 'pepecoin.be', at: Date.now() } });
    dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  assert.equal(prevented, true, 'preventDefault: the shop paints the prices');
  assert.match(await text(), /9[.,]950 PEP/);
  assert.equal(await alt.evaluate((el) => el.classList.contains('price-tick')), true, 'the changed price flashes');
  // a pushed rate wins over a fetched one for a while
  page.state.rate = 0.0002;
  await page.evaluate(() => window.HWPrices.refresh());
  assert.match(await text(), /9[.,]950 PEP/);
  // only dollars: through the euro/dollar rate when the shop knows it; a coin the shop does not show: left to the site
  const other = await page.evaluate(() => { const ev = new CustomEvent('hw:rate', { cancelable: true, detail: { code: 'DOGE', eurPerUnit: 0.2 } }); dispatchEvent(ev); return ev.defaultPrevented; });
  assert.equal(other, false, 'a currency the shop does not paint is left to the site');
  await page.screenshot({ path: path.join(SHOTS, 'live-prices.png'), fullPage: false });
  await page.context().close();
});
