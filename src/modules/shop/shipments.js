'use strict';
// Shipments of the webshop: labels made through a shipping connection (./shipping), track & trace, pick-up points
// at checkout, status messages from Sendcloud/MyParcel and a regular check for PostNL/DHL (they send none).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const security = require('../../core/security');
const ship = require('./shipping');

const err = (status, message) => Object.assign(new Error(message), { status });
const d = () => db.get();
const LABEL_DIR = () => path.join(config.DATA_DIR, 'labels');

// ---------- pick-up points: what the customer chose must be a point the connection really offered ----------
const seen = new Map(); // provider:id → { point, at }
function remember(provider, list) {
  const now = Date.now();
  for (const p of list) seen.set(`${provider}:${p.id}`, { point: { ...p, provider }, at: now });
  if (seen.size > 5000) for (const [k, v] of seen) if (now - v.at > 3 * 3600e3 || seen.size > 4000) seen.delete(k);
}
async function findPoints(s, q) {
  const p = ship.pointsProvider(s);
  if (!p) throw err(404, 'Pick-up points are not offered');
  const list = await p.points(ship.cfgFor(s, p.id), q);
  remember(p.id, list);
  return { provider: p.id, points: list };
}
// the chosen point, checked against the connection (it is looked up again when the server forgot it)
async function checkPoint(s, input, countries) {
  const p = ship.pointsProvider(s);
  if (!p || !input || typeof input !== 'object' || !input.id) throw err(400, 'Choose a pick-up point');
  const key = `${p.id}:${String(input.id).slice(0, 80)}`;
  let hit = seen.get(key);
  if (!hit && input.postal_code) {
    await findPoints(s, { country: String(input.country || 'NL').toUpperCase().slice(0, 2), postal_code: String(input.postal_code).slice(0, 12), number: String(input.number || '').replace(/\D.*$/, '').slice(0, 6), limit: 25 }).catch(() => null);
    hit = seen.get(key);
  }
  if (!hit) throw err(400, 'This pick-up point is no longer available. Choose another one.');
  if (countries.length && !countries.includes(hit.point.country)) throw err(400, 'We do not deliver to this country');
  return hit.point;
}
const pointCents = (s) => { const c = ship.conf(s); return c.points_cents === null || c.points_cents === undefined ? s.shipping_cents : c.points_cents; };

// ---------- shipments ----------
const row = (r) => r && { ...r, sandbox: !!r.sandbox, has_label: !!r.label_file, status_label: ship.LABELS[r.status] || r.status, provider_name: (ship.get(r.provider) || {}).name || r.provider };
const list = (orderId) => d().prepare('SELECT * FROM shipments WHERE order_id = ? ORDER BY id DESC').all(orderId).map(row);
const publicList = (orderId) => list(orderId).filter((x) => x.status !== 'canceled').map((x) => ({ carrier: x.carrier, tracking_number: x.tracking_number, tracking_url: x.tracking_url, status: x.status, status_label: x.status_label, updated_at: x.updated_at }));

function saveLabel(id, buf) {
  if (!buf || !buf.length) return '';
  fs.mkdirSync(LABEL_DIR(), { recursive: true });
  const name = `${id}-${crypto.randomBytes(6).toString('hex')}.pdf`;
  fs.writeFileSync(path.join(LABEL_DIR(), name), buf);
  d().prepare('UPDATE shipments SET label_file = ? WHERE id = ?').run(name, id);
  return name;
}

module.exports = function shipments({ settings, loadOrder, event, mailVars }) {
  let io = null;

  async function sendShipped(o, sh) {
    const mail = require('../mail');
    const vars = { ...mailVars(o), shipment: { carrier: carrierName(sh.carrier), tracking_number: sh.tracking_number || '', tracking_url: sh.tracking_url || '' } };
    const r = await mail.send('order_shipped', o.customer.email, vars);
    event(o.id, 'mail', `Shipping notice to ${o.customer.email}: ${r.status}${r.error ? ' (' + r.error + ')' : ''}`);
  }
  const carrierName = (c) => ({ postnl: 'PostNL', dhl: 'DHL', dhlforyou: 'DHL', dpd: 'DPD', ups: 'UPS', gls: 'GLS', bpost: 'bpost' }[String(c || '').toLowerCase()] || c || '');

  // a status from the connection applied to a shipment (and, when delivered, to the order)
  function apply(sh, r, why) {
    const status = ship.STATUSES.includes(r.status) ? r.status : sh.status;
    d().prepare(`UPDATE shipments SET status = ?, status_text = ?, tracking_number = COALESCE(NULLIF(?, ''), tracking_number), tracking_url = COALESCE(NULLIF(?, ''), tracking_url),
      checked_at = datetime('now'), updated_at = CASE WHEN status != ? THEN datetime('now') ELSE updated_at END WHERE id = ?`)
      .run(status, String(r.status_text || '').slice(0, 200), r.tracking_number || '', r.tracking_url || '', status, sh.id);
    if (status !== sh.status) {
      event(sh.order_id, 'shipping', `${(ship.get(sh.provider) || {}).name || sh.provider}: ${ship.LABELS[status] || status}${r.status_text ? ' (' + r.status_text + ')' : ''}${why ? ' · ' + why : ''}`);
      const o = loadOrder('id', sh.order_id);
      if (o && status === 'delivered' && o.status === 'shipped') {
        d().prepare("UPDATE orders SET status = 'completed', updated_at = datetime('now') WHERE id = ?").run(o.id);
        event(o.id, 'status', 'Completed: the parcel was delivered');
      }
      if (io && o) io.to('admins').emit('order:updated', { id: o.id, number: o.number, status: loadOrder('id', o.id).status });
    }
    return row(d().prepare('SELECT * FROM shipments WHERE id = ?').get(sh.id));
  }

  async function refresh(sh, { loud = false, why = '' } = {}) {
    const p = ship.get(sh.provider);
    if (!p || !p.fetch) return row(sh);
    try {
      const r = await p.fetch(sh, ship.cfgFor(settings(), p.id), loadOrder('id', sh.order_id));
      return apply(sh, r, why);
    } catch (e) {
      d().prepare("UPDATE shipments SET checked_at = datetime('now') WHERE id = ?").run(sh.id);
      if (loud) throw e;
      console.warn(`[shop] ${p.name}: ${e.message}`);
      return row(sh);
    }
  }

  // makes a label for an order
  async function create(o, { provider, weight_grams, by } = {}) {
    const s = settings();
    const p = provider ? (ship.ready(s, provider) ? ship.get(provider) : null) : ship.labelProvider(s);
    if (!p) throw err(400, 'Set up a shipping connection under Shop settings → Shipping first');
    if (o.delivery === 'pickup') throw err(400, 'This order is picked up at your shop');
    if (!['paid', 'processing', 'shipped', 'completed'].includes(o.status)) throw err(400, 'Only paid orders can be shipped');
    const site = db.getSetting('site', {}) || {};
    const sender = ship.sender(s, site);
    if (!ship.senderReady(sender) && !(p.id === 'sendcloud' && ship.cfgFor(s, p.id).sender_address_id) && p.id !== 'myparcel') throw err(400, 'Fill in the sender address under Shop settings → Shipping first');
    let pt = null;
    if (o.delivery === 'point') {
      pt = db.json.parse(o.pickup_point, null);
      if (!pt) throw err(400, 'This order has no pick-up point');
      if (pt.provider && pt.provider !== p.id) {
        // a point from another connection: only fine when it is the same carrier network the label connection can use
        if (!p.multi && pt.carrier !== p.id && !(p.id === 'dhl' && pt.carrier === 'dhl')) throw err(400, `The pick-up point is a ${pt.carrier} point; make the label with ${(ship.get(pt.provider) || {}).name || pt.provider}`);
      }
    }
    const w = weight_grams ? Math.max(1, Math.min(70000, Math.round(+weight_grams))) : ship.weight(o, s, d());
    const cfg = ship.cfgFor(s, p.id);
    const r = await p.create({ order: o, cfg, sender, weight: w, pt });
    const ins = d().prepare(`INSERT INTO shipments (order_id, provider, carrier, ref, parcel_ref, tracking_number, tracking_url, status, status_text, weight_grams, sandbox, checked_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?, datetime('now'))`).run(o.id, p.id, r.carrier || '', String(r.ref || ''), String(r.parcel_ref || ''), r.tracking_number || '', r.tracking_url || '',
      ship.STATUSES.includes(r.status) ? r.status : 'created', String(r.status_text || '').slice(0, 200), w, cfg.sandbox === 'true' ? 1 : 0);
    const id = ins.lastInsertRowid;
    saveLabel(id, r.label);
    event(o.id, 'shipping', `Label made with ${p.name}${r.carrier ? ' (' + carrierName(r.carrier) + ')' : ''}${r.tracking_number ? ' · ' + r.tracking_number : ''}${by ? ' by ' + by : ''}`);
    const sh = row(d().prepare('SELECT * FROM shipments WHERE id = ?').get(id));
    if (ship.conf(s).ship_status !== false && ['paid', 'processing'].includes(o.status)) {
      d().prepare("UPDATE orders SET status = 'shipped', updated_at = datetime('now') WHERE id = ?").run(o.id);
      event(o.id, 'status', 'Shipped');
      sendShipped(loadOrder('id', o.id), sh).catch((e) => console.error('[shop] mail', e.message));
      if (io) io.to('admins').emit('order:updated', { id: o.id, number: o.number, status: 'shipped' });
    }
    return sh;
  }

  // checks the shipments that are still on their way (PostNL and DHL send no status messages)
  async function poll() {
    const rows = d().prepare(`SELECT * FROM shipments WHERE status NOT IN ('delivered','returned','canceled') AND created_at > datetime('now','-45 days')
      AND (checked_at IS NULL OR checked_at < datetime('now','-50 minutes')) ORDER BY checked_at LIMIT 40`).all();
    for (const sh of rows) await refresh(sh, { why: 'checked' });
    return rows.length;
  }

  function routes({ api, gate, publicSettingsExtra }) {
    // settings: test a connection
    api.post('/shop/settings/shipping-test', gate, rbac.requirePerm('shop.settings'), async (req, res, next) => {
      try {
        const s = settings();
        const p = ship.get(String(req.body.provider || ''));
        if (!p) throw err(404, 'Unknown shipping connection');
        const cfg = ship.cfgFor(s, p.id);
        if (!p.ready(cfg)) throw err(400, `${p.name}: fill in the details first`);
        const msg = await p.test(cfg, { webhookUrl: publicSettingsExtra(req).webhook(p.id) });
        res.json({ ok: true, message: `${p.name}: ${msg}` });
      } catch (e) { next(e); }
    });
    // a label for an order
    api.post('/shop/orders/:id/shipments', gate, rbac.requirePerm('shop.orders'), async (req, res, next) => {
      try {
        const o = loadOrder('id', +req.params.id);
        if (!o) throw err(404, 'Order not found');
        const sh = await create(o, { provider: req.body.provider, weight_grams: req.body.weight_grams, by: req.user.name || req.user.email });
        res.status(201).json({ shipment: sh, order: loadOrder('id', o.id) });
      } catch (e) {
        if (req.params.id) try { event(+req.params.id, 'error', e.message); } catch { /* order gone */ }
        next(e);
      }
    });
    const byId = (id) => { const r = d().prepare('SELECT * FROM shipments WHERE id = ?').get(+id); if (!r) throw err(404, 'Shipment not found'); return r; };
    api.get('/shop/shipments/:sid/label', gate, rbac.requirePerm('shop.orders'), async (req, res, next) => {
      try {
        const sh = byId(req.params.sid);
        let file = sh.label_file && path.join(LABEL_DIR(), path.basename(sh.label_file));
        if (!file || !fs.existsSync(file)) {
          const p = ship.get(sh.provider);
          const buf = await p.label(sh, ship.cfgFor(settings(), p.id));
          file = path.join(LABEL_DIR(), saveLabel(sh.id, buf));
        }
        const o = loadOrder('id', sh.order_id);
        res.set('Content-Type', 'application/pdf').set('Content-Disposition', `inline; filename="label-${(o && o.number) || sh.id}.pdf"`).set('Cache-Control', 'private, no-store');
        res.sendFile(file);
      } catch (e) { next(e); }
    });
    api.post('/shop/shipments/:sid/refresh', gate, rbac.requirePerm('shop.orders'), async (req, res, next) => {
      try { res.json({ shipment: await refresh(byId(req.params.sid), { loud: true, why: 'checked by ' + (req.user.name || req.user.email) }) }); } catch (e) { next(e); }
    });
    api.post('/shop/shipments/:sid/cancel', gate, rbac.requirePerm('shop.orders'), async (req, res, next) => {
      try {
        const sh = byId(req.params.sid);
        if (sh.status === 'canceled') throw err(400, 'This shipment is already cancelled');
        if (['delivered', 'returned'].includes(sh.status)) throw err(400, 'This parcel has already been delivered');
        const p = ship.get(sh.provider);
        const r = p.cancel ? await p.cancel(sh, ship.cfgFor(settings(), p.id)) : { status: 'canceled', status_text: 'Cancelled here. A label that is never handed over is not charged.' };
        const out = apply(sh, { ...r, status: 'canceled' }, 'by ' + (req.user.name || req.user.email));
        res.json({ shipment: out });
      } catch (e) { next(e); }
    });
  }

  function publicRoutes(shopApi) {
    // status messages from Sendcloud / MyParcel (raw body: Sendcloud signs it)
    shopApi.post('/ship/:provider/webhook', express.raw({ type: () => true, limit: '200kb' }), async (req, res) => {
      const p = ship.get(req.params.provider);
      if (!p || !p.webhook) return res.status(404).end();
      try {
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
        const hit = p.webhook(raw, req, ship.cfgFor(settings(), p.id));
        if (!hit) return res.status(400).end();
        const sh = hit.by && d().prepare(`SELECT * FROM shipments WHERE provider = ? AND ${hit.by === 'parcel_ref' ? 'parcel_ref' : 'ref'} = ?`).get(p.id, hit.value);
        if (sh) await refresh(sh, { loud: true, why: 'status message' });
        res.status(200).end();
      } catch (e) {
        console.warn(`[shop] ${p.name} webhook: ${e.message}`);
        res.status(500).end();
      }
    });
  }
  // pick-up points near an address (after the JSON body parser)
  function pointRoutes(shopApi, countries) {
    shopApi.get('/points', async (req, res, next) => {
      try {
        const t = security.throttle('points:' + req.ip, 40, 10 * 60 * 1000);
        if (t.blocked) throw err(429, 'Too many requests. Please try again later.');
        t.hit();
        const s = settings();
        const country = String(req.query.country || countries(s)[0] || 'NL').toUpperCase().slice(0, 2);
        if (!countries(s).includes(country)) throw err(400, 'We do not deliver to this country');
        const postal = String(req.query.postal_code || '').trim().slice(0, 12);
        if (!postal) throw err(400, 'Enter your postal code');
        const r = await findPoints(s, { country, postal_code: postal, number: String(req.query.number || '').replace(/\D.*$/, '').slice(0, 6), limit: 12 });
        res.json({ provider: r.provider, points: r.points.map(({ extra, ...p }) => p) });
      } catch (e) { next(e); }
    });
  }

  function start(ioRef) {
    io = ioRef;
    const every = +process.env.HEMWEB_SHIP_POLL_MS || 2 * 3600e3;
    setTimeout(() => poll().catch(() => {}), Math.min(every, 5 * 60e3)).unref();
    setInterval(() => poll().catch(() => {}), every).unref();
  }

  return { routes, publicRoutes, pointRoutes, checkPoint, pointCents, list, publicList, create, refresh, poll, start, findPoints, carrierName };
};
module.exports.LABEL_DIR = LABEL_DIR;
