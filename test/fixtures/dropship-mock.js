'use strict';
// A stand-in for the dropshipping suppliers (CJdropshipping, Printful, Printify, TrepStar, a Shopify store), the ECB exchange rates, the free-image searches
// (Openverse, Wikimedia Commons) and the photos they point to. The CMS sends every supplier address to it with
// HEMWEB_DROPSHIP_MOCK=<base> (as <base>/<host><path>); photos are served from <base>/img/<name>.png.
const http = require('http');
const zlib = require('zlib');

// a real 8×8 PNG (red)
function png() {
  const crc = (b) => { let c, crcT = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; } let x = 0xffffffff; for (const v of b) x = crcT[(x ^ v) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(8, 0); ihdr.writeUInt32BE(8, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc(8 * (1 + 8 * 3)); for (let y = 0; y < 8; y++) { raw[y * 25] = 0; for (let x = 0; x < 8; x++) { raw[y * 25 + 1 + x * 3] = 225; raw[y * 25 + 2 + x * 3] = 6; } }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function dropshipMock({ port = 0 } = {}) {
  const calls = [];
  const PNG = png();
  let base = '';
  // the Shopify store's catalogue; a test can change it (add or remove products, sell out a variant)
  const shopify = { products: [
    { id: 1, handle: 'frog-tee', title: 'Frog tee', product_type: 'Shirts', vendor: 'Frog', tags: ['merch'], images: [{ src: '//cdn.shopify.com/s/files/frog-tee.png' }],
      variants: [{ id: 101, title: 'S', price: '25.00', sku: 'TEE-S', available: true }, { id: 102, title: 'M', price: '25.00', sku: 'TEE-M', available: false }] },
    { id: 2, handle: 'frog-mug', title: 'Frog mug', product_type: 'Mugs', vendor: 'Frog', tags: [], images: [], variants: [{ id: 201, title: 'Default Title', price: '12.00', sku: 'MUG', available: true }] },
  ] };
  // the Printful store: products designed on catalogue products (a tee without one, to test the fallbacks)
  const img = (n) => `${base}/img/${n}.png`;
  const printful = {
    pageMax: 100, refuse: {}, noRates: [], orders: [], limited: false, down: false,
    products: [
      { id: 555, name: 'Bakery tee', thumbnail_url: null, variants: [{ id: 9001, variant_id: 4011, name: 'Bakery tee - S', sku: 'TEE-S', retail_price: '24.95', files: [{ type: 'preview', preview_url: null }] }] },
    ],
    catalog: {},
    categories: [{ id: 24, parent_id: 6, title: "Men's T-shirts" }, { id: 7, parent_id: 1, title: 'Hoodies' }, { id: 112, parent_id: 4, title: 'Mugs' }, { id: 202, parent_id: 4, title: 'Stickers' }, { id: 230, parent_id: 4, title: 'Pins' }, { id: 15, parent_id: 2, title: "Kids' clothing" }],
    countries: [{ code: 'NL', name: 'Netherlands', states: null }, { code: 'BE', name: 'Belgium', states: null }, { code: 'DE', name: 'Germany', states: null }, { code: 'FR', name: 'France', states: null },
      { code: 'US', name: 'United States', states: [{ code: 'CA', name: 'California' }, { code: 'NY', name: 'New York' }, { code: 'AL', name: 'Alabama' }] }, { code: 'CA', name: 'Canada', states: [{ code: 'ON', name: 'Ontario' }, { code: 'AB', name: 'Alberta' }] }],
  };
  // TrepStar: products made in its dashboard (their ids), the orders it got (by invoice) and their status
  const trepstar = { products: ['139610', '139611'], orders: [], status: {} };
  // Printify: the catalogue (a blueprint, its print providers and variants) and the shop's products
  const printify = { uploads: [], products: [], orders: [] };
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    const call = { method: req.method, path: p, query: Object.fromEntries(url.searchParams), headers: req.headers, body };
    try { call.json = body ? JSON.parse(body) : null; } catch { call.json = null; }
    calls.push(call);
    const json = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    const ok = (data) => json(200, { code: 200, result: true, message: 'Success', data });

    if (p.startsWith('/img/')) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG); }
    if (p === '/www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml') { res.writeHead(200, { 'Content-Type': 'text/xml' }); return res.end("<Cube><Cube time='2026-11-19'><Cube currency='USD' rate='1.1000'/><Cube currency='GBP' rate='0.8500'/></Cube></Cube>"); }

    // ---------------- CJdropshipping ----------------
    const CJ = '/developers.cjdropshipping.com/api2.0/v1';
    if (p.startsWith(CJ)) {
      const q = p.slice(CJ.length);
      if (q === '/authentication/getAccessToken') {
        if (!call.json || call.json.apiKey !== 'CJ-good-key') return json(200, { code: 1600001, result: false, message: 'Invalid API key' });
        return ok({ openId: 1, accessToken: 'cj-token-1', accessTokenExpiryDate: '2099-01-01T00:00:00+08:00', refreshToken: 'cj-refresh', refreshTokenExpiryDate: '2099-01-01T00:00:00+08:00' });
      }
      if (req.headers['cj-access-token'] !== 'cj-token-1') return json(200, { code: 1600001, result: false, message: 'Invalid token' });
      if (q === '/product/listV2') return ok({ pageNumber: 1, totalPages: 1, content: [{ productList: [{ id: 'P-CASE', nameEn: 'Clear phone case', bigImage: `${base}/img/case.png`, sellPrice: '2.50' }, { id: 'P-LAMP', nameEn: 'Desk lamp', bigImage: `${base}/img/lamp.png`, sellPrice: '11.00 -- 13.00' }] }] });
      if (q === '/product/query' && call.query.pid === 'P-POD') {
        return ok({ pid: 'P-POD', productNameEn: 'Custom logo USB stick', description: 'Your logo on a USB stick.', bigImage: `${base}/img/usb.png`, productType: '7', customization: 1, customizationVersion: 2, productWeight: 20,
          variants: [{ vid: 'V-USB16', variantSku: 'USB-16', variantNameEn: '16 GB', variantSellPrice: 4.2, inventories: [{ countryCode: 'CN', totalInventory: 500 }] }] });
      }
      if (q === '/product/query') {
        if (call.query.pid !== 'P-CASE') return json(200, { code: 1601000, result: false, message: 'Product not found' });
        return ok({ pid: 'P-CASE', productNameEn: 'Clear phone case', description: '<p>Thin and <b>clear</b>.</p><script>alert(1)</script>', bigImage: `${base}/img/case.png`, productImageSet: [`${base}/img/case.png`, `${base}/img/case2.png`], productWeight: 40,
          variants: [{ vid: 'V-BLACK', variantSku: 'CASE-BLK', variantNameEn: 'Black', variantSellPrice: 2.5, variantImage: `${base}/img/black.png`, inventories: [{ countryCode: 'CN', totalInventory: 40 }] },
            { vid: 'V-RED', variantSku: 'CASE-RED', variantNameEn: 'Red', variantSellPrice: 3.0, inventories: [{ countryCode: 'CN', totalInventory: 5 }] }] });
      }
      if (q === '/logistic/freightCalculate') return ok([{ logisticName: 'CJPacket Ordinary', logisticPrice: 4.1, logisticAging: '7-12' }, { logisticName: 'DHL', logisticPrice: 19 }]);
      if (q === '/shopping/order/createOrderV2') return ok({ orderId: 'CJ-ORDER-' + calls.filter((c) => c.path.endsWith('createOrderV2')).length, orderStatus: 'CREATED' });
      if (q === '/shopping/order/confirmOrder') return ok({});
      if (q === '/shopping/pay/payBalance') return ok({});
      if (q === '/shopping/order/getOrderDetail') return ok({ orderId: call.query.orderId, orderStatus: 'SHIPPED', logisticName: 'CJPacket Ordinary', trackNumber: 'CJTRACK123' });
      return json(404, { code: 404, result: false, message: 'Unknown CJ path ' + q });
    }

    // ---------------- Printful (a store with designed products on catalogue products; a test can change it) ----------------
    if (p.startsWith('/api.printful.com')) {
      if (req.headers.authorization !== 'Bearer pf-token') return json(401, { code: 401, result: 'Unauthorized', error: { reason: 'Unauthorized', message: 'Unauthorized' } });
      const q = p.slice('/api.printful.com'.length);
      const bad = (s, msg) => json(s, { code: s, result: msg, error: { reason: s === 429 ? 'TooManyRequests' : 'BadRequest', message: msg } });
      if (printful.limited) return bad(429, 'Too Many Requests');
      if (printful.down) return json(500, { code: 500, result: 'Internal error', error: { reason: 'InternalError', message: 'Internal error' } });
      const sync = (sp) => ({ sync_product: { id: sp.id, name: sp.name, thumbnail_url: sp.thumbnail_url, variants: sp.variants.length },
        sync_variants: sp.variants.map((v) => ({ id: v.id, variant_id: v.variant_id, name: v.name, sku: v.sku, retail_price: v.retail_price, availability_status: 'active', files: v.files || [],
          ...(v.product_id ? { product: { variant_id: v.variant_id, product_id: v.product_id, image: `${base}/img/cat-${v.product_id}.png`, name: (printful.catalog[v.product_id] || {}).product?.title || '' } } : {}) })) });
      if (q === '/stores') return json(200, { code: 200, result: [{ id: 1, name: 'Bakery shirts' }] });
      if (q === '/store/products') {
        // Printful's own page size is 100; the stand-in gives at most pageMax, so paging is tested with a few products
        const off = +(call.query.offset || 0), lim = Math.min(+(call.query.limit || 20), printful.pageMax);
        return json(200, { code: 200, result: printful.products.slice(off, off + lim).map((x) => ({ id: x.id, name: x.name, thumbnail_url: x.thumbnail_url, variants: x.variants.length, synced: x.variants.length })), paging: { total: printful.products.length, offset: off, limit: lim } });
      }
      let m = /^\/store\/products\/(\d+)$/.exec(q);
      if (m) { const sp = printful.products.find((x) => x.id === +m[1]); return sp ? json(200, { code: 200, result: sync(sp) }) : bad(404, 'Not found'); }
      m = /^\/store\/variants\/(\d+)$/.exec(q);
      if (m) { const v = printful.products.flatMap((x) => x.variants).find((x) => x.id === +m[1]); return v ? json(200, { code: 200, result: { id: v.id, variant_id: v.variant_id, name: v.name, product: { variant_id: v.variant_id, product_id: v.product_id } } }) : bad(404, 'Not found'); }
      if (q === '/products/variant/4011') return json(200, { code: 200, result: { variant: { id: 4011, price: '9.25', currency: 'EUR' } } });
      m = /^\/products\/(\d+)$/.exec(q);
      if (m) { const cp = printful.catalog[m[1]]; return cp ? json(200, { code: 200, result: cp }) : bad(404, 'Not found'); }
      if (q === '/categories') return json(200, { code: 200, result: { categories: printful.categories } });
      if (q === '/countries') return json(200, { code: 200, result: printful.countries });
      if (q === '/shipping/rates' && req.method === 'POST') {
        const r = (call.json && call.json.recipient) || {}, items = (call.json && call.json.items) || [];
        const known = new Set(Object.values(printful.catalog).flatMap((cp) => cp.variants.map((v) => v.id)));
        if (items.some((i) => !known.has(i.variant_id))) return bad(400, 'Item 0: Invalid catalog variant');
        if (printful.refuse[r.country_code]) return bad(400, printful.refuse[r.country_code]);
        if (['US', 'CA', 'AU'].includes(r.country_code) && !r.state_code) return bad(400, 'Recipient: State code is missing');
        if (r.country_code === 'US' && r.zip === '00000') return bad(400, 'Recipient: Invalid ZIP code');
        if (printful.noRates.includes(r.country_code)) return json(200, { code: 200, result: [] });
        return json(200, { code: 200, result: [{ id: 'STANDARD', name: 'Flat Rate (3-4 business days after fulfillment)', rate: '4.39', currency: 'EUR', minDeliveryDays: 3, maxDeliveryDays: 4 }] });
      }
      if (q === '/orders' && req.method === 'POST') {
        const ext = call.json && call.json.external_id;
        if (ext && printful.orders.some((o) => o.external_id === ext)) return bad(400, 'Order with this external ID already exists');
        const o = { id: 777 + printful.orders.length, external_id: ext, status: call.query.confirm === 'true' ? 'pending' : 'draft', body: call.json };
        printful.orders.push(o);
        return json(200, { code: 200, result: { id: o.id, external_id: o.external_id, status: o.status } });
      }
      m = /^\/orders\/@(.+)$/.exec(q);
      if (m) { const o = printful.orders.find((x) => x.external_id === decodeURIComponent(m[1])); return o ? json(200, { code: 200, result: { id: o.id, external_id: o.external_id, status: o.status } }) : bad(404, 'Not found'); }
      m = /^\/orders\/(\d+)\/confirm$/.exec(q);
      if (m && req.method === 'POST') { const o = printful.orders.find((x) => x.id === +m[1]); if (o) o.status = 'pending'; return json(200, { code: 200, result: { id: +m[1], status: 'pending' } }); }
      return bad(404, 'Not found ' + q);
    }

    // ---------------- TrepStar (HTTP Gateway API: plain text and XML) ----------------
    if (p.startsWith('/www.trepstar.com/')) {
      const f = Object.fromEntries(new URLSearchParams(body || url.search));
      const txt = (t) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(t); };
      const fail = (code, m) => txt(`<html><body>[ERRORMSGBEGIN] ERRCODE#${code} [FAILURE] ${m} [ERRORMSGEND]</body></html>`);
      if (p === '/www.trepstar.com/custdata.asp') {
        if (f.API_KEY !== 'ts-key') return fail('000661', 'API Key does not match.');
        if (f.source !== 'cdfulfill' || f.ordermethod !== 'url') return fail('000002', 'Invalid access.');
        if (!f.productid) return fail('000010', 'ProductID was blank.');
        if (!f.name) return fail('000013', 'Name was blank.');
        if (f.productid.split('x').some((id) => !trepstar.products.includes(id))) return fail('000555', 'Product does not belong to this account.');
        if (trepstar.orders.some((o) => o.invoice === f.invoice)) return fail('000035', 'This is a duplicate Order.');
        trepstar.orders.push(f);
        trepstar.status[f.invoice] = { status: 'PROCESSING', err: f.mode === 'test' ? '20' : '0', method: 'standard+tracking', tracking: '' };
        return txt('<html><body>Order received [SUCCESS]</body></html>');
      }
      if (p === '/www.trepstar.com/custdataXML.asp') {
        const xml = (inner) => { res.writeHead(200, { 'Content-Type': 'text/xml' }); res.end(`<?xml version="1.0"?><Response><Status1>${inner}</Status1></Response>`); };
        if (f.API_KEY !== 'ts-key') return xml('<ErrorNum>200</ErrorNum><ErrorDesc>Incorrect email or password</ErrorDesc>');
        const st = trepstar.status[f.Invoice];
        if (!st) return xml('<ErrorNum>300</ErrorNum><ErrorDesc>Record not found</ErrorDesc>');
        return xml(`<ErrorNum>0</ErrorNum><ErrorDesc></ErrorDesc><CustName>x</CustName><Invoice>${f.Invoice}</Invoice><OrderStatus>${st.status}</OrderStatus><OrderStatusErrNum>${st.err}</OrderStatusErrNum><OrderStatusErrDesc></OrderStatusErrDesc><ShippingMethod>${st.method}</ShippingMethod><ShipDate>12/10/2026</ShipDate><TrackingID>${st.tracking}</TrackingID>`);
      }
    }

    // ---------------- Printify (a shop, its catalogue, uploads, new products) ----------------
    if (p.startsWith('/api.printify.com/v1')) {
      if (req.headers.authorization !== 'Bearer pfy-token') return json(401, { error: 'Unauthenticated.' });
      const q = p.slice('/api.printify.com/v1'.length);
      if (q === '/shops.json') return json(200, [{ id: 42, title: 'Pepe shop', sales_channel: 'custom_integration' }]);
      if (q === '/catalog/blueprints.json') return json(200, [{ id: 5341, title: 'Acrylic Keychain', brand: 'Generic brand', model: 'AK', images: [`${base}/img/keychain.png`] }, { id: 1086, title: 'Round Pins', brand: 'Tecre', model: 'RP', images: [] }]);
      if (q === '/catalog/blueprints/5341/print_providers.json') return json(200, [{ id: 26, title: 'Print Geek', location: { country: 'US' } }, { id: 99, title: 'EU Prints', location: { country: 'DE' } }]);
      if (/^\/catalog\/blueprints\/5341\/print_providers\/(26|99)\/variants\.json$/.test(q)) return json(200, { id: 5341, title: 'Acrylic Keychain', variants: [
        { id: 70001, title: '1.5" × 1.5"', options: { size: '1.5" × 1.5"' }, placeholders: [{ position: 'front', height: 450, width: 450 }] },
        { id: 70002, title: '2" × 2"', options: { size: '2" × 2"' }, placeholders: [{ position: 'front', height: 600, width: 600 }] }] });
      if (q === '/uploads/images.json' && req.method === 'POST') { const up = { id: 'img' + (printify.uploads.length + 1), file_name: call.json.file_name, body: call.json }; printify.uploads.push(up); return json(200, { id: up.id, file_name: up.file_name, preview_url: `${base}/img/up.png` }); }
      if (q === '/shops/42/products.json' && req.method === 'POST') {
        const b = call.json, id = 'pfy' + (printify.products.length + 1);
        printify.products.push({ id, title: b.title, description: b.description, body: b, images: [{ src: `${base}/img/keychain-mock.png`, is_default: true, variant_ids: b.variants.map((v) => v.id) }],
          variants: b.variants.map((v) => ({ id: v.id, sku: 'SKU' + v.id, title: v.id === 70001 ? '1.5" × 1.5"' : '2" × 2"', cost: v.id === 70001 ? 450 : 520, price: v.price, is_enabled: true, is_available: true })) });
        return json(200, { id, title: b.title });
      }
      let m = /^\/shops\/42\/products\/([^/]+)\.json$/.exec(q);
      if (m) { const pr = printify.products.find((x) => x.id === m[1]); return pr ? json(200, pr) : json(404, { error: 'Not found' }); }
      if (q === '/shops/42/products.json') return json(200, { current_page: 1, last_page: 1, data: printify.products });
      return json(404, { error: 'Not found ' + q });
    }

    // ---------------- a Shopify store (shop.example.com, Admin API at frog-shop.myshopify.com) ----------------
    if (p.startsWith('/shop.example.com/')) {
      const q = p.slice('/shop.example.com'.length);
      if (q === '/meta.json') return json(200, { name: 'Frog shop', currency: 'USD', myshopify_domain: 'frog-shop.myshopify.com', ships_to_countries: ['NL', 'BE', 'DE'] });
      if (shopify.closed) return json(404, { errors: 'Not Found' });   // the store closed: no public product feed
      if (q === '/products.json') { const n = +(call.query.page || 1), lim = +(call.query.limit || 30); return json(200, { products: shopify.products.slice((n - 1) * lim, n * lim) }); }
      // the cart: a cookie, then the shipping rates for an address
      if (q === '/cart/add.js' && req.method === 'POST') { res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'cart=frog-cart-1; path=/' }); return res.end(JSON.stringify({ items: (call.json && call.json.items) || [] })); }
      if (q === '/cart/shipping_rates.json') {
        if (!/cart=frog-cart-1/.test(req.headers.cookie || '')) return json(404, { errors: 'no cart' });
        if (call.query['shipping_address[zip]'] === '9999 ZZ') return json(422, { zip: ['is not valid for Netherlands'] });
        if (call.query['shipping_address[country]'] === 'Belgium') return json(200, { shipping_rates: [] });   // listed, but no rates for this product
        return json(200, { shipping_rates: [{ name: 'Standard', price: '8.00', currency: 'USD' }] });
      }
      const m = /^\/products\/([^/]+)\.js$/.exec(q);
      const pr = m && shopify.products.find((x) => x.handle === decodeURIComponent(m[1]));
      if (pr) return json(200, { id: pr.id, handle: pr.handle, title: pr.title, description: '<p>Soft <b>frog</b> merch.</p><script>alert(1)</script>', images: pr.images.map((i) => i.src),
        variants: pr.variants.map((v) => ({ id: v.id, title: v.title, sku: v.sku, price: Math.round(parseFloat(v.price) * 100), available: v.available, featured_image: null })) });
      return json(404, { errors: 'Not Found' });
    }
    if (p.startsWith('/frog-shop.myshopify.com/admin/api/2024-10')) {
      if (req.headers['x-shopify-access-token'] !== 'shpat-good') return json(401, { errors: '[API] Invalid API key or access token' });
      const q = p.slice('/frog-shop.myshopify.com/admin/api/2024-10'.length);
      if (q === '/shop.json') return json(200, { shop: { name: 'Frog shop' } });
      if (q === '/products.json') {
        const since = +(call.query.since_id || 0), lim = +(call.query.limit || 50);
        return json(200, { products: shopify.products.filter((x) => x.id > since).slice(0, lim).map((x) => ({ id: x.id, handle: x.handle, title: x.title, product_type: x.product_type, vendor: x.vendor, tags: x.tags.join(', '), body_html: '<p>Soft frog merch.</p>', status: 'active',
          images: x.images.map((im, i) => ({ id: 900 + i, src: im.src })), variants: x.variants.map((v) => ({ id: v.id, title: v.title, sku: v.sku, price: v.price, inventory_management: 'shopify', inventory_policy: 'deny', inventory_quantity: v.available ? 7 : 0 })) })) });
      }
      if (q === '/draft_orders.json' && req.method === 'POST') return json(201, { draft_order: { id: 55, name: '#D5', status: 'open', order_id: null, invoice_url: 'https://shop.example.com/invoices/abc' } });
      if (q === '/draft_orders/55/send_invoice.json' && req.method === 'POST') return json(200, { draft_order_invoice: { to: call.json && call.json.draft_order_invoice && call.json.draft_order_invoice.to } });
      if (q === '/draft_orders/55/complete.json' && req.method === 'PUT') return json(200, { draft_order: { id: 55, status: 'completed', order_id: 66 } });
      if (q === '/draft_orders/55.json' && shopify.draftStatus) return json(200, { draft_order: { id: 55, status: shopify.draftStatus, order_id: null } });
      if (q === '/draft_orders/55.json') return json(200, { draft_order: { id: 55, status: 'completed', order_id: 66 } });
      if (q === '/orders/66.json') return json(200, { order: { id: 66, financial_status: 'pending', fulfillment_status: 'fulfilled', fulfillments: [{ tracking_company: 'USPS', tracking_numbers: ['9400FROG'], tracking_urls: ['https://tools.usps.com/x'] }] } });
      return json(404, { errors: 'Not Found ' + q });
    }

    // ---------------- free images ----------------
    if (p === '/api.openverse.org/v1/images/') return json(200, { page_count: 1, results: [{ id: 'ov-1', title: 'Bread on a table', url: `${base}/img/bread.png`, thumbnail: `${base}/img/bread-t.png`, creator: 'Jan', license: 'cc0', license_version: '1.0', license_url: 'https://creativecommons.org/publicdomain/zero/1.0/', foreign_landing_url: 'https://example.org/bread', source: 'flickr', width: 8, height: 8 }] });
    if (p === '/api.openverse.org/v1/images/ov-1/') return json(200, { id: 'ov-1', title: 'Bread on a table', url: `${base}/img/bread.png`, thumbnail: `${base}/img/bread-t.png`, creator: 'Jan', license: 'cc0', license_version: '1.0', foreign_landing_url: 'https://example.org/bread', source: 'flickr' });
    if (p === '/commons.wikimedia.org/w/api.php') {
      const pages = { 11: { pageid: 11, index: 1, title: 'File:Rye bread.jpg', imageinfo: [{ url: `${base}/img/rye.png`, thumburl: `${base}/img/rye-t.png`, width: 8, height: 8, mime: 'image/jpeg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Rye_bread.jpg', extmetadata: { LicenseShortName: { value: 'Public domain' }, Artist: { value: '<a href="x">Piet</a>' } } }] },
        12: { pageid: 12, index: 2, title: 'File:Bakery.jpg', imageinfo: [{ url: `${base}/img/bakery.png`, width: 8, height: 8, mime: 'image/jpeg', extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: 'Kees' } } }] },
        13: { pageid: 13, index: 3, title: 'File:Logo.jpg', imageinfo: [{ url: `${base}/img/logo.png`, width: 8, height: 8, mime: 'image/jpeg', extmetadata: { LicenseShortName: { value: 'Fair use' } } }] } };
      const ids = call.query.pageids ? [call.query.pageids] : Object.keys(pages);
      return json(200, { query: { pages: Object.fromEntries(ids.filter((i) => pages[i]).map((i) => [i, pages[i]])) } });
    }
    json(404, { error: 'unknown ' + p });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => {
    base = `http://127.0.0.1:${server.address().port}`;
    printful.products[0].thumbnail_url = img('tee'); printful.products[0].variants[0].files[0].preview_url = img('tee-s');
    resolve({ base, calls, shopify, printful, trepstar, printify, env: { HEMWEB_DROPSHIP_MOCK: base, HEMWEB_TEST_PRIVATE_FETCH: '1' }, close: () => server.close() });
  }));
}

module.exports = { dropshipMock };
if (require.main === module) dropshipMock({ port: +process.argv[2] || 0 }).then((m) => console.log('dropship mock on', m.base));
