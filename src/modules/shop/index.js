'use strict';
// Webshop module: products, cart, a step-by-step checkout, orders, customer accounts and payments through
// Mollie, Stripe, PayPal, Skrill or bank transfer (./payments), and shipping labels, track & trace and pick-up points
// through Sendcloud, MyParcel, PostNL or DHL (./shipping, ./shipments.js).
const crypto = require('crypto');
const express = require('express');
const blocks = require('../../core/blocks');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const security = require('../../core/security');
const ui = require('../../core/ui-i18n');
const pay = require('./payments');
const customers = require('./customers');
const ship = require('./shipping');

const err = (status, message) => Object.assign(new Error(message), { status });
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'product';

const DEFAULTS = {
  checkout_enabled: true, mode: 'test', currency: 'EUR', test_key: '', live_key: '',
  shipping_cents: 495, free_shipping_from_cents: 5000, order_prefix: 'HW', public_url: '',
  locale: 'nl_NL', description: 'Order {number}', methods: [], terms_url: '',
  countries: 'NL,BE,DE',
  pickup: false, pickup_label: '', pickup_address: '', pickup_note: '',
  accounts: true, guest_checkout: true,
  payments: {},
};
function settings() { return { ...DEFAULTS, ...(db.getSetting('shop', {}) || {}) }; }
const countryList = (s) => String(s.countries || 'NL').split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c));
const accountsOn = (s) => s.accounts !== false;

const ORDER_STATUSES = ['pending_payment', 'paid', 'processing', 'shipped', 'completed', 'canceled', 'expired', 'failed', 'refunded'];
const PAID = ['paid', 'processing', 'shipped', 'completed'];

function productRow(p) { return p && { ...p, active: !!p.active, featured: !!p.featured, price: p.price_cents / 100, url: '/product/' + p.slug }; }
function loadOrder(where, v) {
  const o = db.get().prepare(`SELECT * FROM orders WHERE ${where} = ?`).get(v);
  return o && { ...o, customer: db.json.parse(o.customer, {}), items: db.json.parse(o.items, []), payment_provider: o.payment_provider || (o.payment_id ? 'mollie' : null), point: db.json.parse(o.pickup_point, null) };
}
function event(orderId, type, message) { db.get().prepare('INSERT INTO order_events (order_id, type, message) VALUES (?,?,?)').run(orderId, type, String(message).slice(0, 500)); }

// Totals are always computed server side from current product prices. delivery: 'ship' (default), 'point' (a carrier's
// pick-up point) or 'pickup' (at the shop).
function priceCart(items, s = settings(), { delivery = 'ship' } = {}) {
  const d = db.get();
  const lines = [];
  for (const it of (Array.isArray(items) ? items : []).slice(0, 50)) {
    const qty = Math.max(1, Math.min(99, parseInt(it.qty, 10) || 1));
    const p = d.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(+it.id);
    if (!p) continue;
    if (p.stock !== null && p.stock < qty) throw err(409, `Only ${p.stock} × "${p.name}" in stock`);
    const vat = Math.round(p.price_cents * qty - (p.price_cents * qty) / (1 + p.vat_rate / 100));
    lines.push({ id: p.id, name: p.name, slug: p.slug, image: p.image, qty, unit_cents: p.price_cents, total_cents: p.price_cents * qty, vat_rate: p.vat_rate, vat_cents: vat, stock: p.stock });
  }
  const subtotal = lines.reduce((a, l) => a + l.total_cents, 0);
  const pickup = delivery === 'pickup' && s.pickup;
  const point = !pickup && delivery === 'point' && !!ship.pointsProvider(s);
  const free = !!(s.free_shipping_from_cents && subtotal >= s.free_shipping_from_cents);
  const pc = ship.conf(s).points_cents;
  const shipping = !lines.length || pickup || free ? 0 : point ? (pc === null || pc === undefined ? s.shipping_cents : pc) : s.shipping_cents;
  const vat = lines.reduce((a, l) => a + l.vat_cents, 0) + Math.round(shipping - shipping / 1.21);
  return { lines, subtotal_cents: subtotal, shipping_cents: shipping, vat_cents: vat, total_cents: subtotal + shipping, currency: s.currency,
    delivery: pickup ? 'pickup' : point ? 'point' : 'ship', free_shipping_from_cents: s.free_shipping_from_cents || 0,
    to_free_cents: !pickup && s.free_shipping_from_cents && !free ? s.free_shipping_from_cents - subtotal : 0 };
}

function baseUrl(req) {
  const s = settings();
  return (s.public_url || (db.getSetting('site', {}) || {}).public_url || config.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}
const isPublic = (url) => /^https:\/\//.test(url) && !/localhost|127\.0\.0\.1|\.local\b/.test(url);

// Applies a provider's payment status ({ id, status: paid|open|canceled|expired|failed|refunded, method }) to an order.
function applyPayment(order, payment, io) {
  const d = db.get();
  let next = pay.TO_ORDER[payment.status] || order.status;
  // Never move an order backwards once it is being fulfilled
  if (['processing', 'shipped', 'completed', 'refunded'].includes(order.status) && next !== 'refunded') return loadOrder('id', order.id);
  if (next === 'pending_payment' && order.status !== 'pending_payment') return order;
  if (next === order.status) return order;
  const name = (pay.get(order.payment_provider) || {}).name || 'Payment';
  d.transaction(() => {
    d.prepare(`UPDATE orders SET status = ?, payment_method = COALESCE(NULLIF(?, ''), payment_method), paid_at = CASE WHEN ? = 'paid' THEN datetime('now') ELSE paid_at END, updated_at = datetime('now') WHERE id = ?`).run(next, payment.method || '', next, order.id);
    event(order.id, 'payment', `${name} payment ${payment.id || ''} is ${payment.status}`.replace('  ', ' '));
    if (next === 'paid' && !order.stock_applied) {
      for (const l of order.items) {
        const r = d.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock IS NOT NULL').run(l.qty, l.id);
        if (r.changes) d.prepare('UPDATE products SET stock = 0 WHERE id = ? AND stock < 0').run(l.id);
      }
      d.prepare('UPDATE orders SET stock_applied = 1 WHERE id = ?').run(order.id);
    }
  })();
  const updated = loadOrder('id', order.id);
  if (io) io.to('admins').emit('order:updated', { id: order.id, number: order.number, status: next, total_cents: order.total_cents });
  if (next === 'paid') {
    sendOrderMails(updated).catch(e => console.error('[shop] mail', e.message));
    require('../notifications').send({ type: 'orders', title: 'New paid order {}', args: [updated.number], body: `${(updated.customer && updated.customer.name) || ''} · ${blocks.helpers.money(updated.total_cents, updated.currency)}`, link: '#/orders/' + updated.id });
  }
  return updated;
}

// asks the order's provider for the payment and applies it (quietly: the provider may be unreachable)
async function refresh(order, io, { loud = false } = {}) {
  const p = pay.get(order.payment_provider);
  if (!p || !p.fetch || !order.payment_id) return order;
  try {
    const r = await p.fetch(order, pay.cfgFor(settings(), p.id, order.payment_mode));
    return r ? applyPayment(order, r, io) : order;
  } catch (e) { if (loud) throw e; console.warn(`[shop] ${p.name}: ${e.message}`); return order; }
}

function orderMailVars(o) {
  const h = blocks.helpers;
  const base = (settings().public_url || (db.getSetting('site', {}) || {}).public_url || config.SITE_URL || `http://localhost:${config.PORT}`).replace(/\/$/, '');
  return {
    customer: o.customer,
    order: { number: o.number, status: o.status, url: `${base}/order/${o.token}`, total: h.money(o.total_cents, o.currency), shipping: o.shipping_cents ? h.money(o.shipping_cents, o.currency) : 'Included',
      vat: h.money(o.vat_cents, o.currency), items: o.items.map(l => ({ qty: l.qty, name: l.name, total: h.money(l.total_cents, o.currency) })) },
    point: o.point ? { name: o.point.name, address: `${o.point.street} ${o.point.number}, ${o.point.postal_code} ${o.point.city}`.trim() } : null,
    admin_url: `${base}/admin/#/orders/${o.id}`,
  };
}
async function sendOrderMails(o) {
  const mail = require('../mail');
  const vars = orderMailVars(o);
  const r = await mail.send('order_paid', o.customer.email, vars);
  event(o.id, 'mail', `Confirmation to ${o.customer.email}: ${r.status}${r.error ? ' (' + r.error + ')' : ''}`);
  const ms = mail.settings();
  const owner = ms.admin_email || (db.getSetting('site', {}) || {}).email;
  if (owner) await mail.send('order_admin', owner, vars);
}
// bank transfer: the customer gets the account and the reference right away
async function sendTransferMail(o) {
  const mail = require('../mail');
  const ins = pay.get('bank').instructions(pay.cfgFor(settings(), 'bank', o.payment_mode), o);
  const vars = { ...orderMailVars(o), bank: { ...ins, amount: blocks.helpers.money(o.total_cents, o.currency) } };
  const r = await mail.send('order_bank_transfer', o.customer.email, vars);
  event(o.id, 'mail', `Payment instructions to ${o.customer.email}: ${r.status}${r.error ? ' (' + r.error + ')' : ''}`);
  const owner = mail.settings().admin_email || (db.getSetting('site', {}) || {}).email;
  if (owner) await mail.send('order_admin', owner, vars);
}

const STATUS_COPY = {
  pending_payment: ['Waiting for payment', 'We have not received your payment yet. If you just paid, this page updates by itself.'],
  paid: ['Thank you, your order is paid', 'We have received your payment and will start on your order right away.'],
  processing: ['Your order is being prepared', 'We are preparing your order.'],
  shipped: ['Your order is on its way', 'Your order has been shipped.'],
  completed: ['Order completed', 'Thank you for your order.'],
  canceled: ['Payment cancelled', 'The payment was cancelled. Your cart is still saved, you can try again.'],
  expired: ['Payment expired', 'The payment expired. You can place the order again.'],
  failed: ['Payment failed', 'The payment did not go through. You can try again.'],
  refunded: ['Order refunded', 'This order has been refunded.'],
};

module.exports = {
  id: 'shop', name: 'Webshop', version: '1.2.0',
  description: 'Products, a step-by-step checkout, orders and customer accounts, with Mollie, Stripe, PayPal, Skrill or bank transfer.',
  permissions: { 'shop.products': 'Manage products', 'shop.orders': 'View and handle orders', 'shop.settings': 'Change shop and payment settings', 'shop.customers': 'View and manage customer accounts' },
  admin: [
    { id: 'orders', label: 'Orders', icon: 'cart', perm: 'shop.orders', order: 40 },
    { id: 'products', label: 'Products', icon: 'box', perm: 'shop.products', order: 41 },
    { id: 'customers', label: 'Customers', icon: 'users', perm: 'shop.customers', order: 42 },
    { id: 'shop-settings', label: 'Shop settings', icon: 'card', perm: 'shop.settings', order: 43 },
  ],
  // payment providers post their status messages from their own servers
  crossSiteAllowed: [/^\/shop-api\/pay\/[a-z]+\/webhook$/, /^\/shop-api\/ship\/[a-z]+\/webhook$/],
  migrations: [{
    id: 'shop_001_initial', version: '1.2.0', order: 10, description: 'Webshop: products, orders, order events',
    up(d) {
      d.exec(`
        CREATE TABLE products (
          id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, summary TEXT DEFAULT '', description TEXT DEFAULT '',
          price_cents INTEGER NOT NULL DEFAULT 0, vat_rate REAL NOT NULL DEFAULT 21, stock INTEGER, image TEXT DEFAULT '',
          active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE orders (
          id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE, status TEXT NOT NULL,
          customer TEXT NOT NULL, items TEXT NOT NULL, note TEXT DEFAULT '',
          subtotal_cents INTEGER NOT NULL, shipping_cents INTEGER NOT NULL, vat_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
          currency TEXT NOT NULL DEFAULT 'EUR', payment_id TEXT, payment_mode TEXT, stock_applied INTEGER NOT NULL DEFAULT 0,
          paid_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE INDEX orders_payment ON orders(payment_id);
        CREATE TABLE order_events (
          id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          type TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
      `);
      if (!d.prepare("SELECT 1 FROM roles WHERE name = 'Shop manager'").get())
        d.prepare('INSERT INTO roles (name, description, permissions) VALUES (?,?,?)')
          .run('Shop manager', 'Handles products and orders', JSON.stringify(['shop.products', 'shop.orders', 'media.manage', 'pages.view']));
    },
  }, {
    id: 'shop_002_product_options', version: '1.5.0', order: 10, description: 'Products: category, "was" price and featured flag',
    up(d) {
      d.exec(`ALTER TABLE products ADD COLUMN category TEXT NOT NULL DEFAULT '';
        ALTER TABLE products ADD COLUMN compare_cents INTEGER;
        ALTER TABLE products ADD COLUMN featured INTEGER NOT NULL DEFAULT 0;
        CREATE INDEX products_category ON products(category);`);
    },
  }, {
    id: 'shop_003_payments_accounts', version: '1.11.0', order: 10, description: 'Webshop: Stripe, PayPal, Skrill and bank transfer, pick-up, customer accounts',
    up(d) {
      d.exec(`
        CREATE TABLE customers (
          id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
          pass_hash TEXT NOT NULL DEFAULT '', pass_salt TEXT NOT NULL DEFAULT '', verified INTEGER NOT NULL DEFAULT 0,
          addresses TEXT NOT NULL DEFAULT '[]', marketing INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')), last_login_at TEXT);
        CREATE TABLE customer_identities (
          id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
          provider TEXT NOT NULL, subject TEXT NOT NULL, email TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(provider, subject));
        CREATE TABLE customer_sessions (
          id TEXT PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
          expires_at INTEGER NOT NULL, ip TEXT, ua TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE customer_tokens (
          id TEXT PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
          kind TEXT NOT NULL, expires_at INTEGER NOT NULL);
        ALTER TABLE orders ADD COLUMN payment_provider TEXT;
        ALTER TABLE orders ADD COLUMN payment_method TEXT;
        ALTER TABLE orders ADD COLUMN delivery TEXT NOT NULL DEFAULT 'ship';
        ALTER TABLE orders ADD COLUMN customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL;
        UPDATE orders SET payment_provider = 'mollie' WHERE payment_id IS NOT NULL;
        CREATE INDEX orders_customer ON orders(customer_id);
      `);
      for (const r of d.prepare('SELECT id, permissions FROM roles').all()) {
        const p = JSON.parse(r.permissions || '[]');
        if (p.includes('shop.orders') && !p.includes('shop.customers')) { p.push('shop.customers'); d.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(p), r.id); }
      }
    },
  }, {
    id: 'shop_004_shipping', version: '1.11.0', order: 11, description: 'Webshop: shipping labels, track & trace and pick-up points (Sendcloud, MyParcel, PostNL, DHL)',
    up(d) {
      d.exec(`
        ALTER TABLE products ADD COLUMN weight_grams INTEGER;
        ALTER TABLE orders ADD COLUMN pickup_point TEXT;
        CREATE TABLE shipments (
          id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, provider TEXT NOT NULL, carrier TEXT NOT NULL DEFAULT '',
          ref TEXT NOT NULL DEFAULT '', parcel_ref TEXT NOT NULL DEFAULT '', tracking_number TEXT NOT NULL DEFAULT '', tracking_url TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'created', status_text TEXT NOT NULL DEFAULT '', weight_grams INTEGER, label_file TEXT, sandbox INTEGER NOT NULL DEFAULT 0,
          checked_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE INDEX shipments_order ON shipments(order_id);
        CREATE INDEX shipments_ref ON shipments(provider, ref);
        CREATE INDEX shipments_parcel ON shipments(provider, parcel_ref);
      `);
    },
  }],

  blocks: {
    products: {
      label: 'Products', icon: 'box', group: 'Shop', description: 'Products from the webshop as a grid, carousel or list',
      fields: [
        { name: 'title', type: 'text', label: 'Heading' },
        { name: 'lead', type: 'textarea', label: 'Intro' },
        { name: 'source', type: 'select', label: 'Which products', options: [['all', 'All products'], ['featured', 'Only featured products'], ['category', 'One category'], ['sale', 'Only products on sale']], default: 'all' },
        { name: 'category', type: 'text', label: 'Category (when showing one category)' },
        { name: 'sort', type: 'select', label: 'Order', options: [['manual', 'As sorted under Products'], ['newest', 'Newest first'], ['price_asc', 'Price, low to high'], ['price_desc', 'Price, high to low'], ['name', 'Name A–Z']], default: 'manual' },
        { name: 'limit', type: 'number', label: 'How many products (0 = all)', default: 0 },
        ...blocks.COLLECTION_FIELDS(),
        { name: 'ratio', type: 'select', label: 'Image shape', options: [['landscape', 'Landscape 4:3'], ['square', 'Square'], ['portrait', 'Portrait 3:4'], ['wide', 'Wide 16:9']], default: 'landscape' },
        { name: 'show', type: 'checks', label: 'Show', options: [['image', 'Image'], ['summary', 'Short description'], ['price', 'Price'], ['button', 'Add-to-cart button'], ['badge', 'Sale / sold out labels'], ['category', 'Category']], default: ['image', 'summary', 'price', 'button', 'badge'] },
        { name: 'button_text', type: 'text', label: 'Button text', default: 'Add to cart' },
        { name: 'more', type: 'link', label: 'Button below the products, e.g. “View all”' },
      ],
      defaults: { title: 'Shop', limit: 0, source: 'all', sort: 'manual', ratio: 'landscape', show: ['image', 'summary', 'price', 'button', 'badge'], button_text: 'Add to cart' },
      render(d, { f, h, t }) {
        const lim = Math.max(0, Math.min(100, +d.limit || 0));
        const where = ['active = 1'], args = [];
        if (d.source === 'featured') where.push('featured = 1');
        if (d.source === 'sale') where.push('compare_cents > price_cents');
        if (d.source === 'category' && d.category) { where.push('lower(category) = lower(?)'); args.push(String(d.category).trim()); }
        const order = { newest: 'id DESC', price_asc: 'price_cents, id', price_desc: 'price_cents DESC, id', name: 'name COLLATE NOCASE, id' }[d.sort] || 'sort, id';
        const list = db.get().prepare(`SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY ${order} ${lim ? 'LIMIT ' + lim : ''}`).all(...args);
        const show = Array.isArray(d.show) ? d.show : ['image', 'summary', 'price', 'button', 'badge'];
        const on = (k) => show.includes(k);
        const cards = list.map(p => {
          const sale = p.compare_cents > p.price_cents;
          const badge = on('badge') ? (p.stock === 0 ? `<span class="product__badge is-out">${t('Sold out')}</span>` : sale ? `<span class="product__badge">−${Math.round((1 - p.price_cents / p.compare_cents) * 100)}%</span>` : '') : '';
          return `<article class="card product">
      ${on('image') ? `<a href="/product/${h.esc(p.slug)}" class="product__img" tabindex="-1" aria-hidden="true">${p.image ? h.img(p.image, '') : '<span class="product__ph"></span>'}${badge}</a>` : badge ? `<div class="product__badges">${badge}</div>` : ''}
      ${on('category') && p.category ? `<p class="product__cat">${h.esc(p.category)}</p>` : ''}
      <h3><a href="/product/${h.esc(p.slug)}">${h.esc(p.name)}</a></h3>
      ${on('summary') && p.summary ? `<p>${h.esc(p.summary)}</p>` : ''}
      ${on('price') || on('button') ? `<div class="product__foot">${on('price') ? `<span class="price-wrap"><strong class="price">${h.money(p.price_cents)}</strong>${sale ? ` <s class="price-was">${h.money(p.compare_cents)}</s>` : ''}</span>` : '<span></span>'}
      ${on('button') ? (p.stock === 0 ? (on('badge') ? '' : `<span class="badge">${t('Sold out')}</span>`) : `<button class="btn btn-red btn-sm" data-add-to-cart="${p.id}" data-name="${h.esc(p.name)}">${h.esc(d.button_text || t('Add to cart'))}</button>`) : ''}</div>` : ''}
    </article>`;
        });
        const ratio = ['square', 'portrait', 'wide'].includes(d.ratio) ? d.ratio : 'landscape';
        return `<section class="sec b-products ratio-${ratio}"><div class="wrap">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  ${d.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
  ${cards.length ? h.collection(cards, { cols: d.cols, layout: d.layout, mobile: d.mobile, autoplay: d.autoplay, label: d.title || t('Products'), t }) : `<p>${t('No products yet.')}</p>`}
  ${d.more && d.more.url ? `<div class="actions b-products__more">${`<a class="btn btn-ghost-dark" href="${h.esc(d.more.url)}"${f('more', 'link')}>${h.esc(d.more.label || t('View all'))}</a>`}</div>` : f('more') ? `<div class="actions b-products__more"><a class="btn btn-ghost-dark cms-empty" href="#"${f('more', 'link')}>+ Button</a></div>` : ''}
</div></section>`;
      },
    },
  },

  settings, priceCart, applyPayment, refresh, countryList,

  setup({ app, api, io, gate, render, live }) {
    const d = () => db.get();
    live.registerForm('product', 'shop.products');
    live.registerForm('shop-settings', 'shop.settings');
    const h = blocks.helpers;
    const pages = require('./pages');
    const shipments = require('./shipments')({ settings, loadOrder, event, mailVars: orderMailVars });
    const shipHook = (req, id) => { const base = baseUrl(req || { protocol: 'http', get: () => 'localhost:' + config.PORT }); return isPublic(base) ? `${base}/shop-api/ship/${id}/webhook` : ''; };

    // ================= admin: settings =================
    const publicSettings = (req) => {
      const s = settings();
      const t = security.decrypt(s.test_key), l = security.decrypt(s.live_key);
      const base = baseUrl(req || { protocol: 'http', get: () => 'localhost:' + config.PORT });
      return { ...s, test_key: '', live_key: '', payments: undefined, test_key_set: !!t, live_key_set: !!l, test_key_masked: security.mask(t), live_key_masked: security.mask(l),
        webhook_url: base + '/shop-api/pay/mollie/webhook', base_url: base, public: isPublic(base),
        providers: pay.view(s).map((p) => ({ ...p, webhook_url: p.webhook ? `${base}/shop-api/pay/${p.id}/webhook` : '' })),
        shipping: (() => { const v = ship.view(s); v.providers = v.providers.map((p) => ({ ...p, webhook_url: p.webhook ? `${base}/shop-api/ship/${p.id}/webhook` : '' })); v.sender_ready = ship.senderReady(ship.sender(s, db.getSetting('site', {}) || {})); return v; })(),
        login_providers: require('../auth').enabledProviders() };
    };
    api.get('/shop/settings', gate, rbac.requirePerm('shop.settings'), (req, res) => res.json({ settings: publicSettings(req) }));

    api.put('/shop/settings', gate, rbac.requirePerm('shop.settings'), (req, res, next) => {
      try {
        const cur = settings(), b = req.body || {};
        let next_ = { ...cur };
        if (b.mode !== undefined) next_.mode = b.mode === 'live' ? 'live' : 'test';
        for (const k of ['checkout_enabled', 'pickup', 'accounts', 'guest_checkout']) if (b[k] !== undefined) next_[k] = !!b[k];
        for (const k of ['shipping_cents', 'free_shipping_from_cents']) if (b[k] !== undefined) next_[k] = Math.max(0, Math.round(+b[k] || 0));
        for (const k of ['order_prefix', 'locale', 'description', 'terms_url', 'pickup_label']) if (b[k] !== undefined) next_[k] = String(b[k]).slice(0, 120);
        for (const k of ['pickup_address', 'pickup_note']) if (b[k] !== undefined) next_[k] = String(b[k]).slice(0, 500);
        if (b.countries !== undefined) {
          const list = String(b.countries).toUpperCase().split(/[\s,;]+/).filter(Boolean);
          const bad = list.filter((c) => !/^[A-Z]{2}$/.test(c));
          if (bad.length || !list.length) throw err(400, 'Countries: two-letter codes separated by commas, such as NL, BE, DE');
          next_.countries = [...new Set(list)].join(',');
        }
        if (b.public_url !== undefined) next_.public_url = String(b.public_url).trim().replace(/\/$/, '').slice(0, 200);
        if (b.public_url && !/^https?:\/\//.test(next_.public_url)) throw err(400, 'The public URL must start with https://');
        // the old Mollie fields (test_key, live_key) still work
        if (typeof b.test_key === 'string' || typeof b.live_key === 'string') next_ = pay.save(next_, 'mollie', { test_key: b.test_key, live_key: b.live_key });
        if (b.provider && typeof b.provider === 'object') next_ = pay.save(next_, String(b.provider.id), b.provider);
        if (Array.isArray(b.provider_order)) next_ = pay.save(next_, 'mollie', { order: b.provider_order });
        if (b.shipping && typeof b.shipping === 'object') next_ = ship.save(next_, b.shipping);
        if (next_.mode === 'live' && next_.checkout_enabled && pay.available(next_).length === 0 && cur.mode !== 'live') {
          throw err(400, 'Add the live details of at least one payment method before switching to live mode');
        }
        db.setSetting('shop', next_);
        res.json({ settings: publicSettings(req) });
      } catch (e) { next(e); }
    });

    // Checks a provider's details for test or live (Mollie also lists its switched-on payment methods)
    api.post('/shop/settings/test', gate, rbac.requirePerm('shop.settings'), async (req, res, next) => {
      try {
        const s = settings();
        const mode = req.body.mode === 'live' ? 'live' : req.body.mode === 'test' ? 'test' : s.mode;
        const id = pay.get(req.body.provider) ? req.body.provider : 'mollie';
        const p = pay.get(id), cfg = pay.cfgFor(s, id, mode);
        if (!p.ready(cfg)) throw err(400, `${p.name}: fill in the ${mode} details first`);
        const r = await p.test(cfg, mode);
        res.json({ ok: true, mode, provider: id, message: r.message, methods: r.methods || [] });
      } catch (e) { next(e); }
    });

    // ================= admin: products =================
    api.get('/shop/products', gate, rbac.requirePerm('shop.products', 'shop.orders'), (_req, res) =>
      res.json({ products: d().prepare('SELECT * FROM products ORDER BY sort, id').all().map(productRow) }));

    const productInput = (b, cur = {}) => {
      const name = String(b.name ?? cur.name ?? '').trim().slice(0, 150);
      if (!name) throw err(400, 'Give the product a name');
      const price = Math.round(Number(b.price_cents ?? cur.price_cents ?? 0));
      if (!Number.isFinite(price) || price < 0 || price > 100000000) throw err(400, 'Enter a valid price');
      const stock = b.stock === '' || b.stock === null ? null : b.stock !== undefined ? Math.max(0, parseInt(b.stock, 10) || 0) : cur.stock ?? null;
      return {
        name, slug: slugify(b.slug || cur.slug || name), summary: String(b.summary ?? cur.summary ?? '').slice(0, 300),
        description: security.sanitizeHtml(b.description ?? cur.description ?? ''), price_cents: price,
        vat_rate: [0, 9, 21].includes(+b.vat_rate) ? +b.vat_rate : cur.vat_rate ?? 21, stock,
        image: security.safeUrl(b.image ?? cur.image ?? ''), active: (b.active ?? cur.active ?? true) ? 1 : 0, sort: +(b.sort ?? cur.sort ?? 0) || 0,
        category: String(b.category ?? cur.category ?? '').trim().slice(0, 80), featured: (b.featured ?? cur.featured ?? false) ? 1 : 0,
        weight_grams: (() => { const v = b.weight_grams !== undefined ? b.weight_grams : cur.weight_grams; const n = Math.round(Number(v)); return v === null || v === '' || v === undefined || !Number.isFinite(n) || n <= 0 ? null : Math.min(n, 70000); })(),
        compare_cents: (() => { const v = b.compare_cents !== undefined ? b.compare_cents : cur.compare_cents; const n = Math.round(Number(v)); return v === null || v === '' || !Number.isFinite(n) || n <= 0 ? null : n; })(),
      };
    };

    api.post('/shop/products', gate, rbac.requirePerm('shop.products'), (req, res, next) => {
      try {
        const p = productInput(req.body);
        if (d().prepare('SELECT 1 FROM products WHERE slug = ?').get(p.slug)) p.slug += '-' + crypto.randomBytes(2).toString('hex');
        const r = d().prepare(`INSERT INTO products (slug, name, summary, description, price_cents, vat_rate, stock, image, active, sort, category, featured, compare_cents, weight_grams)
          VALUES (@slug, @name, @summary, @description, @price_cents, @vat_rate, @stock, @image, @active, @sort, @category, @featured, @compare_cents, @weight_grams)`).run(p);
        res.status(201).json({ product: productRow(d().prepare('SELECT * FROM products WHERE id = ?').get(r.lastInsertRowid)) });
      } catch (e) { next(e); }
    });

    api.put('/shop/products/:id', gate, rbac.requirePerm('shop.products'), (req, res, next) => {
      try {
        const cur = d().prepare('SELECT * FROM products WHERE id = ?').get(+req.params.id);
        if (!cur) throw err(404, 'Product not found');
        const p = productInput(req.body, cur);
        if (d().prepare('SELECT 1 FROM products WHERE slug = ? AND id != ?').get(p.slug, cur.id)) throw err(409, 'Another product already uses this URL');
        d().prepare(`UPDATE products SET slug=@slug, name=@name, summary=@summary, description=@description, price_cents=@price_cents,
          vat_rate=@vat_rate, stock=@stock, image=@image, active=@active, sort=@sort, category=@category, featured=@featured, compare_cents=@compare_cents, weight_grams=@weight_grams, updated_at=datetime('now') WHERE id=@id`).run({ ...p, id: cur.id });
        res.json({ product: productRow(d().prepare('SELECT * FROM products WHERE id = ?').get(cur.id)) });
      } catch (e) { next(e); }
    });

    api.delete('/shop/products/:id', gate, rbac.requirePerm('shop.products'), (req, res) => {
      d().prepare('DELETE FROM products WHERE id = ?').run(+req.params.id);
      res.json({ ok: true });
    });

    // ================= admin: orders =================
    const providerInfo = (o) => {
      const p = pay.get(o.payment_provider);
      if (!p) return null;
      return { id: p.id, name: p.name, manual: !!p.manual, can_check: !!(p.fetch && o.payment_id && !p.manual), can_refund: !!(p.refund && o.payment_id) };
    };
    api.get('/shop/orders', gate, rbac.requirePerm('shop.orders'), (req, res) => {
      const status = ORDER_STATUSES.includes(req.query.status) ? req.query.status : null;
      const rows = d().prepare(`SELECT id, number, status, customer, total_cents, currency, payment_mode, payment_provider, delivery, customer_id, created_at, paid_at FROM orders
        ${status ? 'WHERE status = ?' : ''} ORDER BY id DESC LIMIT 500`).all(...(status ? [status] : []));
      const stats = d().prepare(`SELECT COUNT(*) orders, IFNULL(SUM(CASE WHEN status IN ('paid','processing','shipped','completed') THEN total_cents END),0) revenue,
        SUM(status = 'paid') to_handle FROM orders`).get();
      res.json({ orders: rows.map(o => ({ ...o, customer: db.json.parse(o.customer, {}), provider_name: (pay.get(o.payment_provider) || {}).name || '' })), stats, statuses: ORDER_STATUSES });
    });

    api.get('/shop/orders/:id', gate, rbac.requirePerm('shop.orders'), (req, res) => {
      const o = loadOrder('id', +req.params.id);
      if (!o) return res.status(404).json({ error: 'Order not found' });
      const account = o.customer_id ? customers.row(d().prepare('SELECT * FROM customers WHERE id = ?').get(o.customer_id)) : null;
      const lp = ship.labelProvider(settings());
      res.json({ order: o, provider: providerInfo(o), account, shipments: shipments.list(o.id), shipping: { provider: lp ? { id: lp.id, name: lp.name } : null, ready: ship.readyIds(settings()).map((id) => ({ id, name: ship.get(id).name })), weight_grams: ship.weight(o, settings(), d()) }, events: d().prepare('SELECT * FROM order_events WHERE order_id = ? ORDER BY id DESC').all(o.id), statuses: ORDER_STATUSES });
    });

    api.put('/shop/orders/:id/status', gate, rbac.requirePerm('shop.orders'), (req, res, next) => {
      try {
        const o = loadOrder('id', +req.params.id);
        if (!o) throw err(404, 'Order not found');
        const s = req.body.status;
        const who = req.user.name || req.user.email;
        // paid / refunded by hand: bank transfers, or a payment handled in the provider's own dashboard
        if (s === 'paid') {
          if (o.status !== 'pending_payment' && !['canceled', 'expired', 'failed'].includes(o.status)) throw err(400, 'Only an order that waits for payment can be marked as paid');
          event(o.id, 'status', `Marked as paid by ${who}`);
          return res.json({ order: applyPayment(o, { id: 'manual', status: 'paid', method: o.payment_provider === 'bank' ? 'banktransfer' : '' }, io) });
        }
        if (s === 'refunded') {
          if (!PAID.includes(o.status)) throw err(400, 'Only paid orders can be refunded');
          d().prepare("UPDATE orders SET status = 'refunded', updated_at = datetime('now') WHERE id = ?").run(o.id);
          event(o.id, 'refund', `Marked as refunded by ${who}`);
          io.to('admins').emit('order:updated', { id: o.id, number: o.number, status: 'refunded' });
          return res.json({ order: loadOrder('id', o.id) });
        }
        if (!['processing', 'shipped', 'completed', 'canceled'].includes(s)) throw err(400, 'This status cannot be set by hand');
        if (s === 'canceled' && PAID.includes(o.status)) throw err(400, 'Refund a paid order instead of cancelling it');
        d().prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").run(s, o.id);
        event(o.id, 'status', `Status set to ${s} by ${who}`);
        io.to('admins').emit('order:updated', { id: o.id, number: o.number, status: s });
        res.json({ order: loadOrder('id', o.id) });
      } catch (e) { next(e); }
    });

    api.post('/shop/orders/:id/sync', gate, rbac.requirePerm('shop.orders'), async (req, res, next) => {
      try {
        const o = loadOrder('id', +req.params.id);
        const p = o && pay.get(o.payment_provider);
        if (!o || !p || !o.payment_id || !p.fetch || p.manual) throw err(400, 'This order has no online payment to check');
        const r = await p.fetch(o, pay.cfgFor(settings(), p.id, o.payment_mode));
        if (!r) throw err(400, `${p.name} cannot be asked about this payment (for Skrill: add the MQI password)`);
        res.json({ order: applyPayment(o, r, io), payment: { id: r.id, status: r.status, method: r.method, provider: p.name } });
      } catch (e) { next(e); }
    });

    api.post('/shop/orders/:id/refund', gate, rbac.requirePerm('shop.orders'), async (req, res, next) => {
      try {
        const o = loadOrder('id', +req.params.id);
        const p = o && pay.get(o.payment_provider);
        if (!o || !p || !o.payment_id) throw err(400, 'This order has no online payment');
        if (!p.refund) throw err(400, `Refund this payment in your ${p.name} account, then mark the order as refunded`);
        if (!PAID.includes(o.status)) throw err(400, 'Only paid orders can be refunded');
        const cents = req.body.amount_cents ? Math.max(1, Math.min(o.total_cents, Math.round(+req.body.amount_cents))) : o.total_cents;
        const r = await p.refund(o, pay.cfgFor(settings(), p.id, o.payment_mode), cents);
        if (cents >= o.total_cents) d().prepare("UPDATE orders SET status = 'refunded', updated_at = datetime('now') WHERE id = ?").run(o.id);
        event(o.id, 'refund', `${p.name} refund ${r.id} of ${h.money(cents, o.currency)} requested by ${req.user.name || req.user.email}`);
        io.to('admins').emit('order:updated', { id: o.id, number: o.number, status: cents >= o.total_cents ? 'refunded' : o.status });
        res.json({ order: loadOrder('id', o.id), refund: { id: r.id, status: r.status } });
      } catch (e) { next(e); }
    });

    // ================= admin: customers =================
    api.get('/shop/customers', gate, rbac.requirePerm('shop.customers'), (req, res) => {
      const q = String(req.query.q || '').trim().toLowerCase().slice(0, 100);
      const rows = d().prepare(`SELECT c.*, (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id) orders,
          (SELECT IFNULL(SUM(total_cents), 0) FROM orders o WHERE o.customer_id = c.id AND o.status IN ('paid','processing','shipped','completed')) spent_cents,
          (SELECT group_concat(provider) FROM customer_identities i WHERE i.customer_id = c.id) providers
        FROM customers c ${q ? "WHERE lower(c.email) LIKE ? OR lower(c.name) LIKE ?" : ''} ORDER BY c.id DESC LIMIT 1000`).all(...(q ? ['%' + q + '%', '%' + q + '%'] : []));
      res.json({ customers: rows.map((c) => ({ ...customers.row(c), disabled: !!c.disabled, orders: c.orders, spent_cents: c.spent_cents, providers: c.providers ? c.providers.split(',') : [] })) });
    });
    api.get('/shop/customers/:id', gate, rbac.requirePerm('shop.customers'), (req, res) => {
      const c = d().prepare('SELECT * FROM customers WHERE id = ?').get(+req.params.id);
      if (!c) return res.status(404).json({ error: 'Customer not found' });
      res.json({ customer: { ...customers.row(c), disabled: !!c.disabled },
        identities: d().prepare('SELECT provider, email, created_at FROM customer_identities WHERE customer_id = ?').all(c.id),
        orders: d().prepare('SELECT id, number, status, total_cents, currency, created_at FROM orders WHERE customer_id = ? ORDER BY id DESC').all(c.id) });
    });
    api.put('/shop/customers/:id', gate, rbac.requirePerm('shop.customers'), (req, res, next) => {
      try {
        const c = d().prepare('SELECT * FROM customers WHERE id = ?').get(+req.params.id);
        if (!c) throw err(404, 'Customer not found');
        if (req.body.disabled !== undefined) {
          d().prepare('UPDATE customers SET disabled = ? WHERE id = ?').run(req.body.disabled ? 1 : 0, c.id);
          if (req.body.disabled) d().prepare('DELETE FROM customer_sessions WHERE customer_id = ?').run(c.id);
        }
        if (req.body.name !== undefined) d().prepare('UPDATE customers SET name = ? WHERE id = ?').run(String(req.body.name).slice(0, 150), c.id);
        security.audit('shop_customer_changed', { userId: req.user.id, email: req.user.email, ip: req.ip, detail: `${c.email}${req.body.disabled !== undefined ? (req.body.disabled ? ' disabled' : ' enabled') : ''}` });
        res.json({ customer: customers.row(d().prepare('SELECT * FROM customers WHERE id = ?').get(c.id)) });
      } catch (e) { next(e); }
    });
    api.post('/shop/customers/:id/reset', gate, rbac.requirePerm('shop.customers'), async (req, res, next) => {
      try {
        const c = d().prepare('SELECT * FROM customers WHERE id = ?').get(+req.params.id);
        if (!c) throw err(404, 'Customer not found');
        const t = customers.token(c.id, 'reset', 24);
        const r = await require('../mail').send('customer_password_reset', c.email, { customer: { name: c.name || c.email, email: c.email }, reset_url: `${baseUrl(req)}/account/reset?token=${t}` });
        res.json({ ok: r.status === 'sent', status: r.status, error: r.error || '' });
      } catch (e) { next(e); }
    });
    api.delete('/shop/customers/:id', gate, rbac.requirePerm('shop.customers'), (req, res) => {
      const c = d().prepare('SELECT email FROM customers WHERE id = ?').get(+req.params.id);
      d().prepare('DELETE FROM customers WHERE id = ?').run(+req.params.id); // orders stay (customer_id → NULL)
      if (c) security.audit('shop_customer_deleted', { userId: req.user.id, email: req.user.email, ip: req.ip, detail: c.email });
      res.json({ ok: true });
    });

    shipments.routes({ api, gate, publicSettingsExtra: (req) => ({ webhook: (id) => shipHook(req, id) }) });
    shipments.start(io);

    // ================= public: cart, checkout, payment =================
    const shopApi = express.Router();
    shopApi.use(gate);
    shipments.publicRoutes(shopApi);
    // provider status messages: the raw body (Stripe signs it), before any parsing
    const findOrder = (by, value) => (by === 'payment_id' ? loadOrder('payment_id', value) : by === 'number' ? loadOrder('number', value) : null);
    const webhook = async (req, res) => {
      const p = pay.get(req.params.provider);
      if (!p || !p.webhook) return res.status(404).end();
      try {
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
        const s = settings();
        const hit = await p.webhook(raw, req, (mode) => pay.cfgFor(s, p.id, mode), findOrder);
        const o = hit && findOrder(hit.by, hit.value);
        if (!o || o.payment_provider !== p.id) return res.status(200).end(); // unknown: nothing to do, nothing to leak
        if (hit.payment) applyPayment(o, hit.payment, io);
        else await refresh(o, io, { loud: true });
        res.status(200).end(p.id === 'skrill' ? 'OK' : '');
      } catch (e) {
        console.warn(`[shop] ${p.name} webhook: ${e.message}`);
        res.status(e.status === 400 ? 400 : 500).end(); // providers retry later on 5xx
      }
    };
    const raw = express.raw({ type: () => true, limit: '200kb' });
    shopApi.post('/pay/:provider/webhook', raw, webhook);
    shopApi.post('/mollie/webhook', raw, (req, res) => { req.params.provider = 'mollie'; webhook(req, res); }); // older sites registered this address
    shopApi.use(express.json({ limit: '50kb' }));
    shopApi.use(express.urlencoded({ extended: false, limit: '10kb' }));

    shipments.pointRoutes(shopApi, countryList);
    shopApi.post('/cart', (req, res, next) => { try { res.json(priceCart(req.body.items, settings(), { delivery: req.body.delivery })); } catch (e) { next(e); } });

    const cleanCustomer = (c, delivery, s) => {
      const customer = {};
      for (const k of ['name', 'email', 'phone', 'street', 'postal_code', 'city', 'country']) customer[k] = String((c && c[k]) || '').trim().slice(0, 150);
      customer.email = customer.email.toLowerCase();
      if (!customer.name) throw err(400, 'Enter your name');
      if (!customers.EMAIL.test(customer.email)) throw err(400, 'Enter a valid email address');
      if (delivery === 'ship') {
        if (!customer.street || !customer.postal_code || !customer.city) throw err(400, 'Enter your address');
        customer.country = (customer.country || countryList(s)[0] || 'NL').toUpperCase();
        if (!countryList(s).includes(customer.country)) throw err(400, 'We do not deliver to this country');
      } else if (customer.street) customer.country = (customer.country || 'NL').toUpperCase().slice(0, 2);
      return customer;
    };

    shopApi.post('/checkout', async (req, res, next) => {
      try {
        const s = settings();
        if (!s.checkout_enabled) throw err(503, 'Checkout is closed at the moment');
        const t = security.throttle('checkout:' + req.ip, 20, 10 * 60 * 1000);
        if (t.blocked) throw err(429, 'Too many attempts, please wait a few minutes');
        t.hit();
        const delivery = req.body.delivery === 'pickup' && s.pickup ? 'pickup' : req.body.delivery === 'point' && ship.pointsProvider(s) ? 'point' : 'ship';
        const point = delivery === 'point' ? await shipments.checkPoint(s, req.body.point, countryList(s)) : null;
        let me = accountsOn(s) ? customers.current(req) : null;
        const customer = cleanCustomer(req.body.customer, delivery, s);
        if (me) customer.email = me.email; // orders of an account go to its own address
        // an account made during checkout (guest checkout, "create an account")
        if (!me && accountsOn(s) && req.body.create_account) {
          const c = await customers.create({ email: customer.email, name: customer.name, phone: customer.phone, password: req.body.password, marketing: !!req.body.marketing });
          customers.signIn(req, res, c.id, 'checkout');
          sendWelcome(req, c).catch(() => {});
          me = c;
        }
        if (!me && accountsOn(s) && s.guest_checkout === false) throw err(401, 'Sign in or create an account to order');
        if (s.terms_url && !req.body.terms) throw err(400, 'Please accept the terms and conditions');
        const cart = priceCart(req.body.items, s, { delivery });
        if (!cart.lines.length) throw err(400, 'Your cart is empty');
        const offered = pay.available(s);
        const providerId = String(req.body.provider || (offered[0] && offered[0].id) || '');
        if (!offered.some((x) => x.id === providerId)) throw err(400, offered.length ? 'Choose how you want to pay' : 'Payments are not set up yet');
        const provider = pay.get(providerId);

        const token = crypto.randomBytes(18).toString('base64url');
        const year = new Date().getFullYear();
        const seq = d().prepare('SELECT COUNT(*) + 1 n FROM orders WHERE number LIKE ?').get(`${s.order_prefix}-${year}-%`).n;
        const number = `${s.order_prefix}-${year}-${String(seq).padStart(4, '0')}`;
        const r = d().prepare(`INSERT INTO orders (number, token, status, customer, items, note, subtotal_cents, shipping_cents, vat_cents, total_cents, currency, payment_mode, payment_provider, delivery, customer_id)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(number, token, 'pending_payment', JSON.stringify(customer), JSON.stringify(cart.lines.map(({ stock, ...l }) => l)),
          String(req.body.note || '').slice(0, 1000), cart.subtotal_cents, cart.shipping_cents, cart.vat_cents, cart.total_cents, cart.currency, s.mode, provider.id, delivery, me ? me.id : null);
        const orderId = r.lastInsertRowid;
        if (point) d().prepare('UPDATE orders SET pickup_point = ? WHERE id = ?').run(JSON.stringify(point), orderId);
        event(orderId, 'created', `Order placed by ${customer.email}${me ? ' (account)' : ''} · ${provider.name} · ${delivery === 'pickup' ? 'pick-up' : point ? 'pick-up point ' + point.name + ' (' + point.carrier + ')' : 'delivery'}`);
        if (me && delivery === 'ship' && req.body.save_address !== false) customers.rememberAddress(me.id, customer);
        if (me && (customer.phone && !me.phone)) d().prepare('UPDATE customers SET phone = ? WHERE id = ?').run(customer.phone, me.id);

        const base = baseUrl(req);
        const order = loadOrder('id', orderId);
        const urls = {
          ret: provider.id === 'mollie' ? `${base}/order/${token}` : `${base}/shop-api/pay/${provider.id}/return/${token}`,
          cancel: `${base}/shop-api/pay/${provider.id}/cancel/${token}`,
          webhook: isPublic(base) ? `${base}/shop-api/pay/${provider.id}/webhook` : null, // providers cannot reach localhost: the order page asks instead
        };
        const lang = String((db.getSetting('site', {}) || {}).language || 'en').slice(0, 2);
        let payment;
        try {
          payment = await provider.create({ order: { ...order, description: s.description.replace('{number}', number) }, cart: { ...cart, shipping_label: delivery === 'pickup' ? 'Pick-up' : delivery === 'point' ? 'Delivery to a pick-up point' : 'Shipping' },
            cfg: pay.cfgFor(s, provider.id, s.mode), mode: s.mode, urls, lang, customer, description: s.description.replace('{number}', number).slice(0, 255), site: (db.getSetting('site', {}) || {}).name || '' });
        } catch (e) {
          d().prepare("UPDATE orders SET status = 'failed' WHERE id = ?").run(orderId);
          event(orderId, 'error', e.message);
          throw e;
        }
        if (payment.id) d().prepare('UPDATE orders SET payment_id = ? WHERE id = ?').run(payment.id, orderId);
        event(orderId, 'payment', provider.manual ? `Waiting for a ${provider.name.toLowerCase()}` : `${provider.name} payment ${payment.id} created (${s.mode})`);
        io.to('admins').emit('order:created', { id: orderId, number, total_cents: cart.total_cents });
        if (provider.id === 'bank') sendTransferMail(loadOrder('id', orderId)).catch((e) => console.error('[shop] mail', e.message));
        res.json({ checkoutUrl: payment.redirect || null, redirect: payment.redirect || `/order/${token}`, orderUrl: `/order/${token}` });
      } catch (e) { next(e); }
    });

    // back from the provider: ask it (PayPal captures here) and show the order
    shopApi.get('/pay/:provider/return/:token', async (req, res) => {
      const o = loadOrder('token', req.params.token);
      if (!o) return res.redirect('/cart');
      if (o.status === 'pending_payment') await refresh(o, io);
      res.redirect(`/order/${o.token}`);
    });
    // cancelled at the provider: still unpaid there → the order is cancelled, the cart stays
    shopApi.get('/pay/:provider/cancel/:token', async (req, res) => {
      let o = loadOrder('token', req.params.token);
      if (!o) return res.redirect('/cart');
      if (o.status === 'pending_payment') {
        o = await refresh(o, io);
        if (o.status === 'pending_payment') { d().prepare("UPDATE orders SET status = 'canceled', updated_at = datetime('now') WHERE id = ?").run(o.id); event(o.id, 'payment', 'Cancelled by the customer at ' + ((pay.get(o.payment_provider) || {}).name || 'the payment page')); }
      }
      res.redirect(`/order/${o.token}`);
    });

    shopApi.get('/order/:token/status', async (req, res) => {
      let o = loadOrder('token', req.params.token);
      if (!o) return res.status(404).json({ error: 'Not found' });
      if (o.status === 'pending_payment') o = await refresh(o, io);
      res.json({ status: o.status, title: STATUS_COPY[o.status] && STATUS_COPY[o.status][0] });
    });

    // ---- customer accounts ----
    const T = (x, ...a) => ui.t((db.getSetting('site', {}) || {}).language, x, ...a);
    const needAccounts = (req, res, next) => (accountsOn(settings()) ? next() : res.status(404).json({ error: 'Customer accounts are off' }));
    const me = (req) => { const c = customers.current(req); if (!c) throw err(401, 'Please sign in'); return c; };
    async function sendWelcome(req, c) {
      const t = customers.token(c.id, 'verify', 72);
      const base = baseUrl(req);
      return require('../mail').send('customer_welcome', c.email, { customer: { name: c.name || c.email, email: c.email }, verify_url: `${base}/account/verify?token=${t}`, account_url: `${base}/account` });
    }
    const meJson = (req) => {
      const c = customers.current(req);
      if (!c) return { customer: null };
      return { customer: customers.row(c), providers: d().prepare('SELECT provider, email FROM customer_identities WHERE customer_id = ?').all(c.id),
        orders: d().prepare('SELECT id, number, token, status, total_cents, currency, created_at FROM orders WHERE customer_id = ? ORDER BY id DESC LIMIT 100').all(c.id).map(({ id, ...o }) => ({ ...o, parcels: shipments.publicList(id) })) };
    };
    shopApi.get('/account', needAccounts, (req, res) => res.json(meJson(req)));
    shopApi.post('/account/login', needAccounts, async (req, res, next) => {
      try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const t = security.throttle('shoplogin:' + req.ip + ':' + email, 8), t2 = security.throttle('shoplogin-ip:' + req.ip, 30);
        if (t.blocked || t2.blocked) throw err(429, 'Too many attempts. Wait a few minutes or ask for a new password.');
        const c = d().prepare('SELECT * FROM customers WHERE email = ?').get(email);
        const ok = await customers.verify(req.body.password, c || {});
        if (!ok || !c || c.disabled) { t.hit(); t2.hit(); security.audit('shop_customer_login_failed', { ip: req.ip, ua: req.get('user-agent'), email }); throw err(401, c && c.disabled ? 'This account is disabled. Please contact us.' : 'The email address or password is not right'); }
        t.reset();
        customers.signIn(req, res, c.id, 'password');
        req._customer = c;
        res.json(meJson(req));
      } catch (e) { next(e); }
    });
    shopApi.post('/account/register', needAccounts, async (req, res, next) => {
      try {
        const t = security.throttle('shopregister:' + req.ip, 10, 60 * 60 * 1000);
        if (t.blocked) throw err(429, 'Too many new accounts from this address. Please try again later.');
        t.hit();
        const c = await customers.create({ email: req.body.email, name: req.body.name, password: req.body.password, phone: req.body.phone, marketing: !!req.body.marketing });
        customers.signIn(req, res, c.id, 'register');
        req._customer = c;
        sendWelcome(req, c).catch((e) => console.warn('[shop] welcome mail', e.message));
        res.status(201).json(meJson(req));
      } catch (e) { next(e); }
    });
    shopApi.post('/account/logout', (req, res) => { customers.signOut(req, res); res.json({ ok: true }); });
    shopApi.post('/account/forgot', needAccounts, async (req, res, next) => {
      try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const t = security.throttle('shopforgot:' + req.ip, 6);
        if (t.blocked) throw err(429, 'Too many requests. Please try again later.');
        t.hit();
        const c = d().prepare('SELECT * FROM customers WHERE email = ? AND disabled = 0').get(email);
        if (c) {
          const tk = customers.token(c.id, 'reset', 1);
          require('../mail').send('customer_password_reset', c.email, { customer: { name: c.name || c.email, email: c.email }, reset_url: `${baseUrl(req)}/account/reset?token=${tk}` }).catch(() => {});
        }
        res.json({ ok: true }); // the same answer either way: no way to find out who has an account
      } catch (e) { next(e); }
    });
    shopApi.post('/account/reset', needAccounts, async (req, res, next) => {
      try {
        const p = await customers.hash(req.body.password); // checks the length before the link is used up
        const c = customers.useToken(req.body.token, 'reset');
        if (!c) throw err(400, 'This link has expired or was used already. Ask for a new one.');
        d().prepare('UPDATE customers SET pass_hash = ?, pass_salt = ?, verified = 1 WHERE id = ?').run(p.pass_hash, p.pass_salt, c.id);
        d().prepare('DELETE FROM customer_sessions WHERE customer_id = ?').run(c.id);
        customers.linkGuestOrders({ ...c, verified: 1 });
        customers.signIn(req, res, c.id, 'reset');
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
    shopApi.put('/account', needAccounts, (req, res, next) => {
      try {
        const c = me(req), b = req.body || {};
        if (b.name !== undefined) d().prepare('UPDATE customers SET name = ? WHERE id = ?').run(String(b.name).trim().slice(0, 150), c.id);
        if (b.phone !== undefined) d().prepare('UPDATE customers SET phone = ? WHERE id = ?').run(String(b.phone).trim().slice(0, 40), c.id);
        if (b.marketing !== undefined && !!b.marketing !== !!c.marketing) { d().prepare('UPDATE customers SET marketing = ? WHERE id = ?').run(b.marketing ? 1 : 0, c.id); customers.newsletter(c.email, c.name, !!b.marketing); }
        if (Array.isArray(b.addresses)) d().prepare('UPDATE customers SET addresses = ? WHERE id = ?').run(JSON.stringify(b.addresses.map(customers.cleanAddress).filter(Boolean).slice(0, 10)), c.id);
        req._customer = undefined;
        res.json(meJson(req));
      } catch (e) { next(e); }
    });
    shopApi.post('/account/password', needAccounts, async (req, res, next) => {
      try {
        const c = me(req);
        if (String(c.pass_hash).startsWith('scrypt$') && !(await customers.verify(req.body.current, c))) throw err(400, 'Your current password is not right');
        const p = await customers.hash(req.body.password);
        d().prepare('UPDATE customers SET pass_hash = ?, pass_salt = ? WHERE id = ?').run(p.pass_hash, p.pass_salt, c.id);
        // other devices are signed out
        const cur = security.parseCookies(req.headers.cookie)[customers.COOKIE];
        d().prepare('DELETE FROM customer_sessions WHERE customer_id = ? AND id != ?').run(c.id, crypto.createHash('sha256').update(String(cur)).digest('hex'));
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
    shopApi.post('/account/verify-again', needAccounts, async (req, res, next) => {
      try { const c = me(req); if (!c.verified) await sendWelcome(req, c); res.json({ ok: true }); } catch (e) { next(e); }
    });
    shopApi.delete('/account', needAccounts, async (req, res, next) => {
      try {
        const c = me(req);
        if (String(c.pass_hash).startsWith('scrypt$') ? !(await customers.verify(req.body && req.body.password, c)) : String(req.body && req.body.email || '').toLowerCase() !== c.email) {
          throw err(400, String(c.pass_hash).startsWith('scrypt$') ? 'Enter your password to delete your account' : 'Type your email address to delete your account');
        }
        customers.signOut(req, res);
        d().prepare('DELETE FROM customers WHERE id = ?').run(c.id); // orders stay for the books, without the account
        security.audit('shop_customer_deleted', { ip: req.ip, email: c.email, detail: 'by the customer' });
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
    app.use('/shop-api', shopApi);

    // sign in with Google, Microsoft or Apple: through the CMS's providers and redirect addresses
    require('../auth').registerPurpose('shop', {
      allowed: () => require('../../core/modules').isEnabled('shop') && accountsOn(settings()),
      async finish({ req, res, provider, claims, email, verified, name, next }) {
        const cur = customers.current(req);
        const c = customers.social({ provider, claims, email, verified, name }, cur ? cur.id : null);
        customers.signIn(req, res, c.id, provider);
        customers.hop(res, next || '/account', T('Signing you in…'));
      },
      fail(req, res, message) { customers.hop(res, '/account?error=' + encodeURIComponent(message), message); },
    });

    // ---- public pages rendered through the theme layout (in the site's language) ----
    app.get('/product/:slug', gate, (req, res, next) => {
      const p = d().prepare('SELECT * FROM products WHERE slug = ? AND active = 1').get(req.params.slug);
      if (!p) return next();
      const html = `<section class="page-head"><div class="wrap"><h1>${h.esc(p.name)}</h1></div></section>
<section class="sec"><div class="wrap product-detail">
  <figure class="product-detail__img">${p.image ? h.img(p.image, p.name) : '<span class="product__ph"></span>'}</figure>
  <div class="product-detail__info">
    <p class="lead">${h.esc(p.summary)}</p>
    <p class="price price-lg">${h.money(p.price_cents)}${p.compare_cents > p.price_cents ? ` <s class="price-was">${h.money(p.compare_cents)}</s>` : ''} <small>${T('incl. {}% VAT', p.vat_rate)}</small></p>
    ${p.stock === 0 ? `<p class="badge">${T('Sold out')}</p>` : `<div class="actions"><button class="btn btn-red" data-add-to-cart="${p.id}" data-name="${h.esc(p.name)}">${T('Add to cart')}</button><a class="btn btn-ghost-dark" href="/cart">${T('View cart')}</a></div>`}
    <div class="prose">${security.sanitizeHtml(p.description)}</div>
  </div>
</div></section>`;
      render.custom(req, res, { title: p.name, description: p.summary, html });
    });

    app.get('/cart', gate, (req, res) => {
      const s = settings();
      render.custom(req, res, { title: T('Cart'), html: pages.checkout({ s, T, h, customer: accountsOn(s) ? customers.current(req) : null, providers: pay.available(s), social: accountsOn(s) ? require('../auth').enabledProviders() : [], lang: (db.getSetting('site', {}) || {}).language || 'en',
        points: ship.pointsProvider(s) ? { label: ship.conf(s).points_label || T('Pick-up point'), cents: shipments.pointCents(s), carriers: ship.pointCarriers(s) } : null }), noindex: true });
    });

    app.get('/order/:token', gate, async (req, res, next) => {
      let o = loadOrder('token', req.params.token);
      if (!o) return next();
      if (o.status === 'pending_payment') o = await refresh(o, io);
      const p = pay.get(o.payment_provider);
      const bank = p && p.id === 'bank' && o.status === 'pending_payment' ? p.instructions(pay.cfgFor(settings(), 'bank', o.payment_mode), o) : null;
      const s = settings();
      const signedIn = accountsOn(s) && customers.current(req);
      render.custom(req, res, { title: `${T('Order')} ${o.number}`, html: pages.order({ o, T, h, copy: (STATUS_COPY[o.status] || [o.status, '']).map((x) => T(x)), bank, provider: p, pickup: o.delivery === 'pickup' ? s : null, parcels: shipments.publicList(o.id), carrierName: shipments.carrierName, signedIn: !!signedIn && signedIn.id === o.customer_id }), noindex: true });
    });

    // the account pages
    app.get('/account', gate, (req, res, next) => {
      const s = settings();
      if (!accountsOn(s)) return next();
      const c = customers.current(req);
      const data = c ? meJson(req) : null;
      render.custom(req, res, { title: c ? T('My account') : T('Sign in'), html: c ? pages.account({ data, T, h, s, countries: countryList(s), lang: (db.getSetting('site', {}) || {}).language || 'en' }) : pages.signIn({ T, h, social: require('../auth').enabledProviders(), error: String(req.query.error || '').slice(0, 300), next: /^\/(?!\/)/.test(String(req.query.next || '')) ? String(req.query.next) : '/account' }), noindex: true });
    });
    app.get('/account/auth/:provider', gate, (req, res) => {
      const nxt = /^\/(?!\/)[^\s]*$/.test(String(req.query.next || '')) ? String(req.query.next) : '/account';
      res.redirect(`/admin/auth/start/${encodeURIComponent(req.params.provider)}?for=shop&next=${encodeURIComponent(nxt)}`);
    });
    app.get('/account/reset', gate, (req, res, next) => {
      if (!accountsOn(settings())) return next();
      render.custom(req, res, { title: T('Choose a new password'), html: pages.reset({ T, h, token: String(req.query.token || '').slice(0, 80) }), noindex: true });
    });
    app.get('/account/verify', gate, (req, res, next) => {
      if (!accountsOn(settings())) return next();
      const c = customers.useToken(req.query.token, 'verify');
      if (c) { d().prepare('UPDATE customers SET verified = 1 WHERE id = ?').run(c.id); customers.linkGuestOrders({ ...c, verified: 1 }); }
      res.redirect(c ? '/account?verified=1' : '/account?error=' + encodeURIComponent(T('This link has expired or was used already.')));
    });
  },
};
