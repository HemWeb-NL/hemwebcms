'use strict';
// Webshop module: products, cart, checkout, orders and Mollie payments.
const crypto = require('crypto');
const express = require('express');
const blocks = require('../../core/blocks');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const security = require('../../core/security');
const mollie = require('./mollie');
const ui = require('../../core/ui-i18n');

const err = (status, message) => Object.assign(new Error(message), { status });
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'product';

const DEFAULTS = {
  checkout_enabled: true, mode: 'test', currency: 'EUR', test_key: '', live_key: '',
  shipping_cents: 495, free_shipping_from_cents: 5000, order_prefix: 'HW', public_url: '',
  locale: 'nl_NL', description: 'Order {number}', methods: [], terms_url: '',
};
function settings() { return { ...DEFAULTS, ...(db.getSetting('shop', {}) || {}) }; }
function activeKey(s = settings()) { return security.decrypt(s.mode === 'live' ? s.live_key : s.test_key); }

const ORDER_STATUSES = ['pending_payment', 'paid', 'processing', 'shipped', 'completed', 'canceled', 'expired', 'failed', 'refunded'];
const PAYMENT_TO_ORDER = { paid: 'paid', canceled: 'canceled', expired: 'expired', failed: 'failed', open: 'pending_payment', pending: 'pending_payment', authorized: 'pending_payment' };

function productRow(p) { return p && { ...p, active: !!p.active, featured: !!p.featured, price: p.price_cents / 100, url: '/product/' + p.slug }; }
function loadOrder(where, v) {
  const o = db.get().prepare(`SELECT * FROM orders WHERE ${where} = ?`).get(v);
  return o && { ...o, customer: db.json.parse(o.customer, {}), items: db.json.parse(o.items, []) };
}
function event(orderId, type, message) { db.get().prepare('INSERT INTO order_events (order_id, type, message) VALUES (?,?,?)').run(orderId, type, String(message).slice(0, 500)); }

// Totals are always computed server side from current product prices.
function priceCart(items, s = settings()) {
  const d = db.get();
  const lines = [];
  for (const it of (Array.isArray(items) ? items : []).slice(0, 50)) {
    const qty = Math.max(1, Math.min(99, parseInt(it.qty, 10) || 1));
    const p = d.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(+it.id);
    if (!p) continue;
    if (p.stock !== null && p.stock < qty) throw err(409, `Only ${p.stock} × "${p.name}" in stock`);
    const vat = Math.round(p.price_cents * qty - (p.price_cents * qty) / (1 + p.vat_rate / 100));
    lines.push({ id: p.id, name: p.name, slug: p.slug, image: p.image, qty, unit_cents: p.price_cents, total_cents: p.price_cents * qty, vat_rate: p.vat_rate, vat_cents: vat });
  }
  const subtotal = lines.reduce((a, l) => a + l.total_cents, 0);
  const shipping = !lines.length || (s.free_shipping_from_cents && subtotal >= s.free_shipping_from_cents) ? 0 : s.shipping_cents;
  const vat = lines.reduce((a, l) => a + l.vat_cents, 0) + Math.round(shipping - shipping / 1.21);
  return { lines, subtotal_cents: subtotal, shipping_cents: shipping, vat_cents: vat, total_cents: subtotal + shipping, currency: s.currency };
}

function baseUrl(req) {
  const s = settings();
  return (s.public_url || (db.getSetting('site', {}) || {}).public_url || config.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}
const isPublic = (url) => /^https:\/\//.test(url) && !/localhost|127\.0\.0\.1|\.local\b/.test(url);

// Applies a Mollie payment status to an order (idempotent).
function applyPayment(order, payment, io) {
  const d = db.get();
  let next = PAYMENT_TO_ORDER[payment.status] || order.status;
  if (payment.amountRefunded && Number(payment.amountRefunded.value) > 0 && Number(payment.amountRefunded.value) >= Number(payment.amount.value)) next = 'refunded';
  // Never move an order backwards once it is being fulfilled
  if (['processing', 'shipped', 'completed', 'refunded'].includes(order.status) && next !== 'refunded') return loadOrder('id', order.id);
  if (next === order.status) return order;
  d.transaction(() => {
    d.prepare(`UPDATE orders SET status = ?, paid_at = CASE WHEN ? = 'paid' THEN datetime('now') ELSE paid_at END, updated_at = datetime('now') WHERE id = ?`).run(next, next, order.id);
    event(order.id, 'payment', `Mollie payment ${payment.id} is ${payment.status}`);
    if (next === 'paid' && !order.stock_applied) {
      for (const l of order.items) {
        const r = d.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock IS NOT NULL').run(l.qty, l.id);
        if (r.changes) d.prepare('UPDATE products SET stock = 0 WHERE id = ? AND stock < 0').run(l.id);
      }
      d.prepare('UPDATE orders SET stock_applied = 1 WHERE id = ?').run(order.id);
    }
  })();
  const updated = loadOrder('id', order.id);
  io?.to('admins').emit('order:updated', { id: order.id, number: order.number, status: next, total_cents: order.total_cents });
  if (next === 'paid') {
    sendOrderMails(updated).catch(e => console.error('[shop] mail', e.message));
    require('../notifications').send({ type: 'orders', title: 'New paid order {}', args: [updated.number], body: `${updated.customer?.name || ''} · ${blocks.helpers.money(updated.total_cents, updated.currency)}`, link: '#/orders/' + updated.id });
  }
  return updated;
}

function orderMailVars(o) {
  const h = require('../../core/blocks').helpers;
  const base = (settings().public_url || (db.getSetting('site', {}) || {}).public_url || config.SITE_URL || `http://localhost:${config.PORT}`).replace(/\/$/, '');
  return {
    customer: o.customer,
    order: { number: o.number, status: o.status, url: `${base}/order/${o.token}`, total: h.money(o.total_cents, o.currency), shipping: o.shipping_cents ? h.money(o.shipping_cents, o.currency) : 'Included',
      vat: h.money(o.vat_cents, o.currency), items: o.items.map(l => ({ qty: l.qty, name: l.name, total: h.money(l.total_cents, o.currency) })) },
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
  description: 'Products, cart, checkout and orders with Mollie payments (iDEAL, cards, Bancontact and more).',
  permissions: { 'shop.products': 'Manage products', 'shop.orders': 'View and handle orders', 'shop.settings': 'Change shop and Mollie API settings' },
  admin: [
    { id: 'orders', label: 'Orders', icon: 'cart', perm: 'shop.orders', order: 40 },
    { id: 'products', label: 'Products', icon: 'box', perm: 'shop.products', order: 41 },
    { id: 'shop-settings', label: 'Shop settings', icon: 'card', perm: 'shop.settings', order: 42 },
  ],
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

  settings, priceCart, applyPayment,

  setup({ app, api, io, gate, render, live }) {
    const d = () => db.get();
    live.registerForm('product', 'shop.products');
    live.registerForm('shop-settings', 'shop.settings');
    const h = require('../../core/blocks').helpers;

    // ================= admin: settings =================
    const publicSettings = () => {
      const s = settings();
      const t = security.decrypt(s.test_key), l = security.decrypt(s.live_key);
      return { ...s, test_key: '', live_key: '', test_key_set: !!t, live_key_set: !!l, test_key_masked: security.mask(t), live_key_masked: security.mask(l),
        webhook_url: baseUrl({ protocol: 'http', get: () => 'localhost:' + config.PORT }) + '/shop-api/mollie/webhook' };
    };
    api.get('/shop/settings', gate, rbac.requirePerm('shop.settings'), (_req, res) => res.json({ settings: publicSettings() }));

    api.put('/shop/settings', gate, rbac.requirePerm('shop.settings'), (req, res, next) => {
      try {
        const cur = settings(), b = req.body, next_ = { ...cur };
        if (b.mode !== undefined) next_.mode = b.mode === 'live' ? 'live' : 'test';
        for (const k of ['checkout_enabled']) if (b[k] !== undefined) next_[k] = !!b[k];
        for (const k of ['shipping_cents', 'free_shipping_from_cents']) if (b[k] !== undefined) next_[k] = Math.max(0, Math.round(+b[k] || 0));
        for (const k of ['order_prefix', 'locale', 'description', 'terms_url']) if (b[k] !== undefined) next_[k] = String(b[k]).slice(0, 120);
        if (b.public_url !== undefined) next_.public_url = String(b.public_url).trim().replace(/\/$/, '').slice(0, 200);
        if (b.public_url && !/^https?:\/\//.test(next_.public_url)) throw err(400, 'The public URL must start with https://');
        // API keys: only replaced when a new value is posted; '-' clears.
        for (const [field, want] of [['test_key', 'test'], ['live_key', 'live']]) {
          const v = typeof b[field] === 'string' ? b[field].trim() : '';
          if (v === '-') next_[field] = '';
          else if (v) {
            const m = mollie.keyMode(v);
            if (m !== want && m !== 'access') throw err(400, `The ${want} API key must start with "${want}_" (or use an "access_" token)`);
            next_[field] = security.encrypt(v);
          }
        }
        if (next_.mode === 'live' && !security.decrypt(next_.live_key)) throw err(400, 'Add a live API key before switching to live mode');
        db.setSetting('shop', next_);
        res.json({ settings: publicSettings() });
      } catch (e) { next(e); }
    });

    // Checks the key by listing the enabled payment methods
    api.post('/shop/settings/test', gate, rbac.requirePerm('shop.settings'), async (req, res, next) => {
      try {
        const s = settings();
        const mode = req.body.mode === 'live' ? 'live' : req.body.mode === 'test' ? 'test' : s.mode;
        const key = security.decrypt(mode === 'live' ? s.live_key : s.test_key);
        const r = await mollie.client(key).listMethods();
        const methods = (r._embedded?.methods || []).map(m => ({ id: m.id, description: m.description, image: m.image?.svg || m.image?.size1x }));
        res.json({ ok: true, mode, methods });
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
        compare_cents: (() => { const v = b.compare_cents !== undefined ? b.compare_cents : cur.compare_cents; const n = Math.round(Number(v)); return v === null || v === '' || !Number.isFinite(n) || n <= 0 ? null : n; })(),
      };
    };

    api.post('/shop/products', gate, rbac.requirePerm('shop.products'), (req, res, next) => {
      try {
        const p = productInput(req.body);
        if (d().prepare('SELECT 1 FROM products WHERE slug = ?').get(p.slug)) p.slug += '-' + crypto.randomBytes(2).toString('hex');
        const r = d().prepare(`INSERT INTO products (slug, name, summary, description, price_cents, vat_rate, stock, image, active, sort, category, featured, compare_cents)
          VALUES (@slug, @name, @summary, @description, @price_cents, @vat_rate, @stock, @image, @active, @sort, @category, @featured, @compare_cents)`).run(p);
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
          vat_rate=@vat_rate, stock=@stock, image=@image, active=@active, sort=@sort, category=@category, featured=@featured, compare_cents=@compare_cents, updated_at=datetime('now') WHERE id=@id`).run({ ...p, id: cur.id });
        res.json({ product: productRow(d().prepare('SELECT * FROM products WHERE id = ?').get(cur.id)) });
      } catch (e) { next(e); }
    });

    api.delete('/shop/products/:id', gate, rbac.requirePerm('shop.products'), (req, res) => {
      d().prepare('DELETE FROM products WHERE id = ?').run(+req.params.id);
      res.json({ ok: true });
    });

    // ================= admin: orders =================
    api.get('/shop/orders', gate, rbac.requirePerm('shop.orders'), (req, res) => {
      const status = ORDER_STATUSES.includes(req.query.status) ? req.query.status : null;
      const rows = d().prepare(`SELECT id, number, status, customer, total_cents, currency, payment_mode, created_at, paid_at FROM orders
        ${status ? 'WHERE status = ?' : ''} ORDER BY id DESC LIMIT 500`).all(...(status ? [status] : []));
      const stats = d().prepare(`SELECT COUNT(*) orders, IFNULL(SUM(CASE WHEN status IN ('paid','processing','shipped','completed') THEN total_cents END),0) revenue,
        SUM(status = 'paid') to_handle FROM orders`).get();
      res.json({ orders: rows.map(o => ({ ...o, customer: db.json.parse(o.customer, {}) })), stats, statuses: ORDER_STATUSES });
    });

    api.get('/shop/orders/:id', gate, rbac.requirePerm('shop.orders'), (req, res) => {
      const o = loadOrder('id', +req.params.id);
      if (!o) return res.status(404).json({ error: 'Order not found' });
      res.json({ order: o, events: d().prepare('SELECT * FROM order_events WHERE order_id = ? ORDER BY id DESC').all(o.id), statuses: ORDER_STATUSES });
    });

    api.put('/shop/orders/:id/status', gate, rbac.requirePerm('shop.orders'), (req, res, next) => {
      try {
        const o = loadOrder('id', +req.params.id);
        if (!o) throw err(404, 'Order not found');
        const s = req.body.status;
        if (!['processing', 'shipped', 'completed', 'canceled'].includes(s)) throw err(400, 'This status cannot be set by hand');
        if (s === 'canceled' && ['paid', 'processing', 'shipped', 'completed'].includes(o.status)) throw err(400, 'Refund a paid order instead of cancelling it');
        d().prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").run(s, o.id);
        event(o.id, 'status', `Status set to ${s} by ${req.user.name || req.user.email}`);
        io.to('admins').emit('order:updated', { id: o.id, number: o.number, status: s });
        res.json({ order: loadOrder('id', o.id) });
      } catch (e) { next(e); }
    });

    api.post('/shop/orders/:id/sync', gate, rbac.requirePerm('shop.orders'), async (req, res, next) => {
      try {
        const o = loadOrder('id', +req.params.id);
        if (!o?.payment_id) throw err(400, 'This order has no Mollie payment');
        const s = settings();
        const key = security.decrypt(o.payment_mode === 'live' ? s.live_key : s.test_key);
        const p = await mollie.client(key).getPayment(o.payment_id);
        res.json({ order: applyPayment(o, p, io), payment: { id: p.id, status: p.status, method: p.method } });
      } catch (e) { next(e); }
    });

    api.post('/shop/orders/:id/refund', gate, rbac.requirePerm('shop.orders'), async (req, res, next) => {
      try {
        const o = loadOrder('id', +req.params.id);
        if (!o?.payment_id) throw err(400, 'This order has no Mollie payment');
        if (!['paid', 'processing', 'shipped', 'completed'].includes(o.status)) throw err(400, 'Only paid orders can be refunded');
        const cents = req.body.amount_cents ? Math.min(o.total_cents, Math.round(+req.body.amount_cents)) : o.total_cents;
        const s = settings();
        const key = security.decrypt(o.payment_mode === 'live' ? s.live_key : s.test_key);
        const r = await mollie.client(key).createRefund(o.payment_id, { amount: mollie.amount(cents, o.currency), description: `Refund ${o.number}` });
        if (cents >= o.total_cents) d().prepare("UPDATE orders SET status = 'refunded', updated_at = datetime('now') WHERE id = ?").run(o.id);
        event(o.id, 'refund', `Refund ${r.id} of ${h.money(cents, o.currency)} requested by ${req.user.name || req.user.email}`);
        io.to('admins').emit('order:updated', { id: o.id, number: o.number, status: cents >= o.total_cents ? 'refunded' : o.status });
        res.json({ order: loadOrder('id', o.id), refund: { id: r.id, status: r.status } });
      } catch (e) { next(e); }
    });

    // ================= public: cart, checkout, payment =================
    const shopApi = express.Router();
    shopApi.use(gate);
    shopApi.use(express.json({ limit: '50kb' }));
    shopApi.use(express.urlencoded({ extended: false, limit: '10kb' }));

    shopApi.post('/cart', (req, res, next) => { try { res.json(priceCart(req.body.items)); } catch (e) { next(e); } });

    shopApi.post('/checkout', async (req, res, next) => {
      try {
        const s = settings();
        if (!s.checkout_enabled) throw err(503, 'Checkout is closed at the moment');
        const t = security.throttle('checkout:' + req.ip, 20, 10 * 60 * 1000);
        if (t.blocked) throw err(429, 'Too many attempts, please wait a few minutes');
        t.hit();
        const c = req.body.customer || {};
        const customer = {};
        for (const k of ['name', 'email', 'phone', 'street', 'postal_code', 'city', 'country']) customer[k] = String(c[k] || '').trim().slice(0, 150);
        if (!customer.name) throw err(400, 'Enter your name');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) throw err(400, 'Enter a valid email address');
        if (!customer.street || !customer.postal_code || !customer.city) throw err(400, 'Enter your address');
        customer.country ||= 'NL';
        const cart = priceCart(req.body.items, s);
        if (!cart.lines.length) throw err(400, 'Your cart is empty');

        const key = activeKey(s);
        const client = mollie.client(key); // throws a clear error when no key is set
        const token = crypto.randomBytes(18).toString('base64url');
        const year = new Date().getFullYear();
        const seq = d().prepare('SELECT COUNT(*) + 1 n FROM orders WHERE number LIKE ?').get(`${s.order_prefix}-${year}-%`).n;
        const number = `${s.order_prefix}-${year}-${String(seq).padStart(4, '0')}`;
        const r = d().prepare(`INSERT INTO orders (number, token, status, customer, items, note, subtotal_cents, shipping_cents, vat_cents, total_cents, currency, payment_mode)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(number, token, 'pending_payment', JSON.stringify(customer), JSON.stringify(cart.lines),
          String(req.body.note || '').slice(0, 1000), cart.subtotal_cents, cart.shipping_cents, cart.vat_cents, cart.total_cents, cart.currency, s.mode);
        const orderId = r.lastInsertRowid;
        event(orderId, 'created', `Order placed by ${customer.email}`);

        const base = baseUrl(req);
        const body = {
          amount: mollie.amount(cart.total_cents, cart.currency),
          description: s.description.replace('{number}', number).slice(0, 255),
          redirectUrl: `${base}/order/${token}`,
          cancelUrl: `${base}/order/${token}`,
          metadata: { order_id: orderId, number },
          locale: s.locale || undefined,
        };
        // Mollie cannot reach localhost; the order page then polls the payment status instead.
        if (isPublic(base)) body.webhookUrl = `${base}/shop-api/mollie/webhook`;
        let payment;
        try { payment = await client.createPayment(body); }
        catch (e) {
          d().prepare("UPDATE orders SET status = 'failed' WHERE id = ?").run(orderId);
          event(orderId, 'error', e.message);
          throw e;
        }
        d().prepare('UPDATE orders SET payment_id = ? WHERE id = ?').run(payment.id, orderId);
        event(orderId, 'payment', `Mollie payment ${payment.id} created (${s.mode})`);
        io.to('admins').emit('order:created', { id: orderId, number, total_cents: cart.total_cents });
        res.json({ checkoutUrl: payment._links?.checkout?.href, orderUrl: `/order/${token}` });
      } catch (e) { next(e); }
    });

    // Mollie calls this with id=tr_xxx. We never trust the body: we fetch the payment ourselves.
    shopApi.post('/mollie/webhook', async (req, res) => {
      const id = String(req.body?.id || '');
      if (!/^tr_[A-Za-z0-9]+$/.test(id)) return res.status(200).end();
      try {
        const o = loadOrder('payment_id', id);
        if (!o) return res.status(200).end();
        const s = settings();
        const p = await mollie.client(security.decrypt(o.payment_mode === 'live' ? s.live_key : s.test_key)).getPayment(id);
        applyPayment(o, p, io);
        res.status(200).end();
      } catch (e) {
        console.error('[shop] webhook', e.message);
        res.status(500).end(); // Mollie retries later
      }
    });

    shopApi.get('/order/:token/status', async (req, res) => {
      let o = loadOrder('token', req.params.token);
      if (!o) return res.status(404).json({ error: 'Not found' });
      if (o.status === 'pending_payment' && o.payment_id) {
        try {
          const s = settings();
          const p = await mollie.client(security.decrypt(o.payment_mode === 'live' ? s.live_key : s.test_key)).getPayment(o.payment_id);
          o = applyPayment(o, p, io);
        } catch {}
      }
      res.json({ status: o.status, title: STATUS_COPY[o.status]?.[0] });
    });
    app.use('/shop-api', shopApi);

    // ---- public pages rendered through the theme layout (in the site's language) ----
    const T = (x, ...a) => ui.t((db.getSetting('site', {}) || {}).language, x, ...a);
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
      const html = `<section class="page-head"><div class="wrap"><h1>${T('Your cart')}</h1></div></section>
<section class="sec"><div class="wrap cart" data-cart data-currency="${h.esc(s.currency)}">
  <div class="cart__lines" data-cart-lines><p>${T('Loading…')}</p></div>
  <form class="card cart__form" data-checkout novalidate>
    <h2>${T('Your details')}</h2>
    <div class="grid2">
      <label>${T('Name')}<input name="name" autocomplete="name" required></label>
      <label>${T('Email')}<input name="email" type="email" autocomplete="email" required></label>
      <label>${T('Phone')}<input name="phone" type="tel" autocomplete="tel"></label>
      <label>${T('Country')}<select name="country" autocomplete="country"><option value="NL">${T('Netherlands')}</option><option value="BE">${T('Belgium')}</option><option value="DE">${T('Germany')}</option></select></label>
      <label class="span2">${T('Street and number')}<input name="street" autocomplete="street-address" required></label>
      <label>${T('Postal code')}<input name="postal_code" autocomplete="postal-code" required></label>
      <label>${T('City')}<input name="city" autocomplete="address-level2" required></label>
      <label class="span2">${T('Note (optional)')}<textarea name="note" rows="2"></textarea></label>
    </div>
    <div class="cart__totals" data-cart-totals></div>
    ${s.terms_url ? `<label class="check"><input type="checkbox" required name="terms"> ${T('I accept the')} <a href="${h.esc(s.terms_url)}" target="_blank" rel="noopener">${T('terms and conditions')}</a></label>` : ''}
    <p class="form-error" data-error hidden></p>
    <button class="btn btn-red btn-block" ${s.checkout_enabled ? '' : 'disabled'}>${s.checkout_enabled ? T('Pay securely with Mollie') : T('Checkout is closed')}</button>
    ${s.mode === 'test' ? `<p class="note">${T('Test mode: no real money is charged.')}</p>` : ''}
  </form>
</div></section>`;
      render.custom(req, res, { title: T('Cart'), html, noindex: true });
    });

    app.get('/order/:token', gate, async (req, res, next) => {
      let o = loadOrder('token', req.params.token);
      if (!o) return next();
      if (o.status === 'pending_payment' && o.payment_id) {
        try {
          const s = settings();
          const p = await mollie.client(security.decrypt(o.payment_mode === 'live' ? s.live_key : s.test_key)).getPayment(o.payment_id);
          o = applyPayment(o, p, io);
        } catch {}
      }
      const [title, text] = (STATUS_COPY[o.status] || [o.status, '']).map(x => T(x));
      const ok = ['paid', 'processing', 'shipped', 'completed'].includes(o.status);
      const html = `<section class="page-head"><div class="wrap"><p class="eyebrow">${T('Order')} ${h.esc(o.number)}</p><h1>${h.esc(title)}</h1></div></section>
<section class="sec"><div class="wrap wrap-narrow" data-order="${h.esc(o.token)}" data-status="${h.esc(o.status)}" ${ok ? 'data-clear-cart' : ''}>
  <p class="lead">${h.esc(text)}</p>
  <div class="card order-summary">
    ${o.items.map(l => `<div class="line"><span>${l.qty} × ${h.esc(l.name)}</span><span>${h.money(l.total_cents, o.currency)}</span></div>`).join('')}
    <div class="line"><span>${T('Shipping')}</span><span>${o.shipping_cents ? h.money(o.shipping_cents, o.currency) : T('Included')}</span></div>
    <div class="line total"><span>${T('Total')}</span><span>${h.money(o.total_cents, o.currency)}</span></div>
    <p class="note">${T('Including {} VAT', h.money(o.vat_cents, o.currency))}</p>
  </div>
  <div class="actions">${['canceled', 'expired', 'failed'].includes(o.status) ? `<a class="btn btn-red" href="/cart">${T('Back to cart')}</a>` : `<a class="btn btn-ghost-dark" href="/">${T('Back to the website')}</a>`}</div>
</div></section>`;
      render.custom(req, res, { title: `${T('Order')} ${o.number}`, html, noindex: true });
    });
  },
};
