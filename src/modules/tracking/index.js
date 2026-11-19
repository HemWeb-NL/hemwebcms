'use strict';
/*
 * Live delivery tracking, for shops that deliver themselves.
 *
 *   Drivers   people with the permission delivery.drive (role "Delivery driver") see the paid orders to deliver under
 *             Deliveries in the CMS. "Start delivery" shares the phone's location while they drive (only then);
 *             "Delivered" stops it and completes the order.
 *   Customer  gets an email with a tracking link (/track/<code>) when the delivery starts: a map with the driver's
 *             position, updated every few seconds, until it is delivered. The link only shows the position while the
 *             delivery is under way and the driver's first name; nothing else about the order.
 *   Map       OpenStreetMap tiles drawn by a small script (no map library), with the required credit.
 */
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const config = require('../../core/config');
const { esc } = require('../../core/security');

const PERM = 'delivery.drive';
const d = () => db.get();
const err = (status, message) => Object.assign(new Error(message), { status });
const NL = {
  'Your order is on its way': 'Je bestelling is onderweg', 'Delivered': 'Bezorgd', 'Your order has been delivered. Enjoy!': 'Je bestelling is bezorgd. Eet smakelijk!',
  '{} is bringing your order.': '{} brengt je bestelling.', 'Follow your delivery': 'Volg je bezorging', 'Last update': 'Laatst bijgewerkt',
  'Waiting for the driver’s location…': 'Wachten op de locatie van de bezorger…', 'This tracking link has expired.': 'Deze volglink is verlopen.',
  'Track your delivery': 'Volg je bezorging', 'Hello {},': 'Hallo {},', 'Your order {} is on its way. Follow the delivery live:': 'Je bestelling {} is onderweg. Volg de bezorging live:',
};
const T = (lang, s, ...a) => { let x = String(lang || '').startsWith('nl') ? (NL[s] ?? s) : s; for (const v of a) x = x.replace('{}', v); return x; };
const base = (req) => String((db.getSetting('site', {}) || {}).public_url || config.SITE_URL || (req ? `${req.protocol}://${req.get('host')}` : '')).replace(/\/$/, '');
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const loadOrder = (id) => { const o = d().prepare('SELECT * FROM orders WHERE id = ?').get(+id); return o && { ...o, customer: db.json.parse(o.customer, {}), items: db.json.parse(o.items, []) }; };
const event = (orderId, msg) => { try { d().prepare('INSERT INTO order_events (order_id, type, message) VALUES (?,?,?)').run(orderId, 'delivery', String(msg).slice(0, 500)); } catch {} };
const tripOf = (orderId) => d().prepare('SELECT * FROM delivery_trips WHERE order_id = ?').get(+orderId);

// orders to deliver: paid (or being prepared/shipped), sent to an address, not older than 4 days
function toDeliver() {
  return d().prepare("SELECT id, number, status, customer, items, created_at FROM orders WHERE status IN ('paid', 'processing', 'shipped') AND created_at > datetime('now', '-4 days') ORDER BY created_at")
    .all().map((o) => ({ ...o, customer: db.json.parse(o.customer, {}), items: db.json.parse(o.items, []), trip: tripOf(o.id) || null }))
    .filter((o) => o.customer.street && (!o.trip || o.trip.status !== 'done'));
}

async function start(orderId, user, req) {
  const o = loadOrder(orderId);
  if (!o) throw err(404, 'Order not found');
  let t = tripOf(o.id);
  if (t && t.status === 'active') return t;
  const token = crypto.randomBytes(18).toString('base64url');
  if (t) d().prepare("UPDATE delivery_trips SET status = 'active', driver_id = ?, driver_name = ?, started_at = datetime('now'), ended_at = NULL, lat = NULL, lng = NULL, updated_at = NULL WHERE id = ?").run(user.id, user.name || '', t.id);
  else d().prepare("INSERT INTO delivery_trips (order_id, token, driver_id, driver_name, status, started_at) VALUES (?,?,?,?, 'active', datetime('now'))").run(o.id, token, user.id, user.name || '');
  t = tripOf(o.id);
  if (o.status !== 'shipped') { d().prepare("UPDATE orders SET status = 'shipped', updated_at = datetime('now') WHERE id = ?").run(o.id); }
  event(o.id, `Out for delivery with ${user.name || user.email}`);
  // the customer gets the tracking link
  const link = `${base(req)}/track/${t.token}`, lang = (o.customer.lang || (db.getSetting('site', {}) || {}).language || 'nl');
  try {
    const name = esc(firstName(o.customer.name));
    await require('../mail').deliver({ to: o.customer.email, subject: `${T(lang, 'Your order is on its way')} (${o.number})`, logAs: 'delivery_started',
      html: `<p>${T(lang, 'Hello {},', name)}</p><p>${T(lang, 'Your order {} is on its way. Follow the delivery live:', esc(o.number))}</p><p><a href="${esc(link)}">${T(lang, 'Track your delivery')}</a></p>`,
      text: `${T(lang, 'Hello {},', firstName(o.customer.name))}\n\n${T(lang, 'Your order {} is on its way. Follow the delivery live:', o.number)}\n${link}` });
  } catch (e) { console.warn('[tracking] mail:', e.message); }
  return t;
}
function position(tripId, user, b) {
  const t = d().prepare('SELECT * FROM delivery_trips WHERE id = ?').get(+tripId);
  if (!t || t.status !== 'active') throw err(409, 'This delivery is not under way');
  if (t.driver_id !== user.id && !rbac.can(user, 'shop.orders')) throw err(403, 'This is not your delivery');
  const lat = +b.lat, lng = +b.lng;
  if (!(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) throw err(400, 'No valid location');
  d().prepare("UPDATE delivery_trips SET lat = ?, lng = ?, accuracy = ?, updated_at = datetime('now') WHERE id = ?").run(lat, lng, Math.round(+b.accuracy || 0) || null, t.id);
  return { ok: true };
}
function finish(orderId, user) {
  const t = tripOf(orderId);
  if (!t) throw err(404, 'No delivery for this order');
  d().prepare("UPDATE delivery_trips SET status = 'done', ended_at = datetime('now'), lat = NULL, lng = NULL WHERE id = ?").run(t.id);
  d().prepare("UPDATE orders SET status = 'completed', updated_at = datetime('now') WHERE id = ? AND status IN ('paid', 'processing', 'shipped')").run(+orderId);
  event(+orderId, `Delivered by ${user.name || user.email}`);
  return { ok: true };
}
// what the customer's tracking page may see
function publicState(token) {
  const t = d().prepare('SELECT * FROM delivery_trips WHERE token = ?').get(String(token || ''));
  if (!t || (t.status === 'done' && t.ended_at && Date.parse(t.ended_at.replace(' ', 'T') + 'Z') < Date.now() - 2 * 24 * 3600e3)) return null;
  const fresh = t.status === 'active' && t.updated_at && Date.parse(t.updated_at.replace(' ', 'T') + 'Z') > Date.now() - 10 * 60e3;
  return { status: t.status === 'done' ? 'delivered' : 'on_the_way', driver: firstName(t.driver_name), lat: fresh ? t.lat : null, lng: fresh ? t.lng : null, accuracy: fresh ? t.accuracy : null, updated_at: fresh ? t.updated_at.replace(' ', 'T') + 'Z' : null };
}

function deliveriesScreen(req, res, note = '') {
  const list = toDeliver();
  res.screen(`<div class="trk">${note ? `<p class="trk-note">${esc(note)}</p>` : ''}
  ${list.length ? list.map((o) => `<article class="card trk-order">
    <header><b>${esc(o.number)}</b> <span class="pill">${o.trip && o.trip.status === 'active' ? 'On the way' : esc(o.status)}</span></header>
    <p><strong>${esc(o.customer.name)}</strong><br>${esc(o.customer.street)}, ${esc(o.customer.postal_code || '')} ${esc(o.customer.city || '')}${o.customer.phone ? `<br><a href="tel:${esc(o.customer.phone)}">${esc(o.customer.phone)}</a>` : ''}</p>
    <p class="muted small">${o.items.map((l) => `${l.qty}× ${esc(l.name)}`).join(', ')}</p>
    <div class="trk-actions">
      <a class="btn btn-sm" href="https://www.openstreetmap.org/search?query=${encodeURIComponent(`${o.customer.street} ${o.customer.postal_code || ''} ${o.customer.city || ''}`)}" target="_blank" rel="noopener">Route</a>
      ${o.trip && o.trip.status === 'active' ? `<a class="btn btn-sm btn-red" href="/admin/screen/tracking/trip/${o.id}">Sharing location…</a>` : `<form method="post" action="/admin/screen/tracking/start/${o.id}"><button class="btn btn-sm btn-red">Start delivery</button></form>`}
    </div></article>`).join('') : '<div class="card"><p class="muted">No orders to deliver right now.</p></div>'}
  </div>`, { title: 'Deliveries' });
}
function tripScreen(req, res) {
  const o = loadOrder(req.params.id), t = o && tripOf(o.id);
  if (!o || !t) return deliveriesScreen(req, res, 'This delivery was not found');
  res.screen(`<div class="trk"><article class="card trk-trip" data-trip="${t.id}" data-active="${t.status === 'active' ? 1 : 0}">
    <header><b>${esc(o.number)}</b> · ${esc(o.customer.name)}</header>
    <p>${esc(o.customer.street)}, ${esc(o.customer.postal_code || '')} ${esc(o.customer.city || '')}</p>
    <p class="trk-gps" data-gps>Starting location sharing…</p>
    <p class="muted small">Keep this screen open while you drive: your location is shared with the customer until you press Delivered.</p>
    <div class="trk-actions"><a class="btn btn-sm" href="https://www.openstreetmap.org/search?query=${encodeURIComponent(`${o.customer.street} ${o.customer.postal_code || ''} ${o.customer.city || ''}`)}" target="_blank" rel="noopener">Route</a>
    <form method="post" action="/admin/screen/tracking/done/${o.id}"><button class="btn btn-red">Delivered</button></form></div>
  </article></div>`, { title: 'Delivery ' + o.number });
}

function trackPage(req, res, render) {
  const st = publicState(req.params.token);
  const lang = (db.getSetting('site', {}) || {}).language || 'nl';
  if (!st) return render.custom(req, res, { title: T(lang, 'Follow your delivery'), noindex: true, status: 404, html: `<section class="page-head"><div class="wrap"><h1>${T(lang, 'Follow your delivery')}</h1><p class="lead">${T(lang, 'This tracking link has expired.')}</p></div></section>` });
  const cfg = { token: req.params.token, texts: { waiting: T(lang, 'Waiting for the driver’s location…'), delivered: T(lang, 'Your order has been delivered. Enjoy!'), updated: T(lang, 'Last update') } };
  render.custom(req, res, { title: T(lang, 'Follow your delivery'), noindex: true, html: `<link rel="stylesheet" href="/module-assets/tracking/track.css?v=${esc(config.CMS_VERSION)}">
<section class="page-head"><div class="wrap"><h1>${st.status === 'delivered' ? T(lang, 'Delivered') : T(lang, 'Your order is on its way')}</h1>${st.driver ? `<p class="lead">${T(lang, '{} is bringing your order.', esc(st.driver))}</p>` : ''}</div></section>
<section class="trk-public"><div class="wrap"><div class="trk-map" data-track-map><p class="trk-msg" data-track-msg>${st.status === 'delivered' ? T(lang, 'Your order has been delivered. Enjoy!') : T(lang, 'Waiting for the driver’s location…')}</p></div>
<p class="trk-credit">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors</p></div></section>
<script type="application/json" data-track-config>${JSON.stringify(cfg).replace(/</g, '\\u003c')}</script>
<script src="/module-assets/tracking/track.js?v=${esc(config.CMS_VERSION)}" defer></script>` });
}

module.exports = {
  id: 'tracking', name: 'Live delivery tracking',
  description: 'For shops that deliver themselves: drivers start a delivery on their phone and share their location while driving; the customer gets a link to follow the delivery live on a map.',
  permissions: { [PERM]: 'Deliver orders and share the live location while delivering' },
  admin: [{ id: 'tracking', label: 'Deliveries', icon: 'map', perm: PERM, order: 40, screen: '/' }],
  adminAssets: { scripts: ['driver.js'], styles: ['tracking.css'] },
  assetsDir: path.join(__dirname, 'assets'),
  migrations: [{
    id: 'tracking_001_initial', version: '1.12.0', order: 82, description: 'Live delivery tracking: deliveries under way and the Delivery driver role',
    up(db1) {
      db1.exec(`CREATE TABLE IF NOT EXISTS delivery_trips (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE, token TEXT NOT NULL UNIQUE,
        driver_id INTEGER, driver_name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', lat REAL, lng REAL, accuracy INTEGER,
        started_at TEXT, updated_at TEXT, ended_at TEXT)`);
      if (!db1.prepare("SELECT 1 FROM roles WHERE name = 'Delivery driver'").get())
        db1.prepare('INSERT INTO roles (name, description, permissions) VALUES (?,?,?)').run('Delivery driver', 'Delivers orders and shares the live location while delivering', JSON.stringify([PERM]));
    },
  }],
  setup({ app, api, screens, render }) {
    const need = rbac.requirePerm(PERM);
    api.get('/tracking/deliveries', need, (_req, res) => res.json({ deliveries: toDeliver().map((o) => ({ id: o.id, number: o.number, status: o.status, customer: { name: o.customer.name, street: o.customer.street, postal_code: o.customer.postal_code, city: o.customer.city, phone: o.customer.phone }, items: o.items, trip: o.trip && { id: o.trip.id, status: o.trip.status } })) }));
    api.post('/tracking/deliveries/:id/start', need, async (req, res, next) => { try { const t = await start(req.params.id, req.user, req); res.json({ trip: { id: t.id, status: t.status, link: `${base(req)}/track/${t.token}` } }); } catch (e) { next(e); } });
    api.post('/tracking/trips/:id/position', need, express.json({ limit: '2kb' }), (req, res, next) => { try { res.json(position(req.params.id, req.user, req.body || {})); } catch (e) { next(e); } });
    api.post('/tracking/deliveries/:id/done', need, (req, res, next) => { try { res.json(finish(req.params.id, req.user)); } catch (e) { next(e); } });

    // the customer's page and its live data
    app.get('/track/:token', (req, res) => trackPage(req, res, render));
    app.get('/track-api/:token', (req, res) => { const st = publicState(req.params.token); res.set('Cache-Control', 'no-store'); if (!st) return res.status(404).json({ error: 'expired' }); res.json(st); });

    if (!screens) return;
    screens.use((req, res, next) => (rbac.can(req.user, PERM) ? next() : res.screen('<div class="card"><p>No access</p></div>', { status: 403 })));
    screens.use(express.urlencoded({ extended: false, limit: '16kb' }));
    screens.get('/', (req, res) => deliveriesScreen(req, res));
    screens.post('/start/:id', async (req, res) => { try { await start(req.params.id, req.user, req); res.redirect(`/admin/screen/tracking/trip/${+req.params.id}`); } catch (e) { deliveriesScreen(req, res, e.message); } });
    screens.get('/trip/:id', (req, res) => tripScreen(req, res));
    screens.post('/done/:id', (req, res) => { try { finish(req.params.id, req.user); deliveriesScreen(req, res, 'Delivered: the order is completed.'); } catch (e) { deliveriesScreen(req, res, e.message); } });
  },
  _test: { publicState, toDeliver },
};
