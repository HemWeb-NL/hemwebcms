'use strict';
// Ordering ahead (a pick-up or delivery time from the opening hours, also while the shop is closed) and the
// automatic discount for large orders (volume_discounts), from the time slots on their own to a placed order.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const L = require('../src/modules/shop/local');

const week = (o) => ({ tz: 'Europe/Amsterdam', week: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [], ...o }, exceptions: [] });

test('time slots: from now plus the lead time, every step, within the opening hours', () => {
  const h = L.normalizeHours(week({ wed: [['12:00', '21:30']], thu: [['12:00', '21:30']] }));
  // Wednesday 18 November 2026, 20:00 in Amsterdam
  const s = L.slots(h, new Date('2026-11-18T19:00:00Z'), { days: 3, step: 15, lead: 30 });
  assert.equal(s[0].date, '2026-11-18'); assert.deepEqual(s[0].times, ['20:30', '20:45', '21:00', '21:15', '21:30']);
  assert.equal(s[1].date, '2026-11-19'); assert.equal(s[1].times[0], '12:00'); assert.equal(s[1].times.at(-1), '21:30');
  assert.equal(s.length, 2, 'Friday is closed');
  assert.deepEqual(L.slotOf(h, new Date('2026-11-18T19:00:00Z'), '2026-11-19T12:15', { days: 3 }), { date: '2026-11-19', time: '12:15', day: 1, dow: L.slotOf(h, new Date('2026-11-18T19:00:00Z'), '2026-11-19T12:15', { days: 3 }).dow });
  assert.equal(L.slotOf(h, new Date('2026-11-18T19:00:00Z'), '2026-11-18T20:15'), null, 'too soon');
  assert.equal(L.slotOf(h, new Date('2026-11-18T19:00:00Z'), '2026-11-19T22:00'), null, 'after closing');
  assert.equal(L.slotLabel({ date: '2026-11-19', time: '12:15', day: 1 }, 'nl'), 'morgen 12:15');
});

let srv, admin, meal, meal2, drink;
before(async () => {
  // Wednesday 18 November 2026, 23:00 in Amsterdam: closed
  srv = await startServer({ HEMWEB_TEST_NOW: '2026-11-18T22:00:00Z' });
  admin = client(srv.base); await admin.login();
  const ok = async (r) => { assert.ok(r.status < 300, r.text); return r.json; };
  await ok(await admin.put('/admin/api/settings', { ...(await admin.get('/admin/api/settings')).json.site, language: 'nl' }));
  await ok(await admin.put('/admin/api/shop/settings', { provider: { id: 'bank', enabled: true, account_name: 'Wok', iban: 'nl91 abna 0417 1643 00', days: '5' }, pickup: true, shipping_cents: 495 }));
  meal = (await ok(await admin.post('/admin/api/shop/products', { name: 'Noodles kip', price_cents: 1000, category: 'Maaltijden' }))).product;
  meal2 = (await ok(await admin.post('/admin/api/shop/products', { name: 'Rijst tofu', price_cents: 1000, category: 'Maaltijden' }))).product;
  drink = (await ok(await admin.post('/admin/api/shop/products', { name: 'Cola', price_cents: 250, category: 'Dranken' }))).product;
});
after(async () => { await srv.stop(); });

const anon = () => client(srv.base);
const save = async (b) => { const r = await admin.put('/admin/api/shop/settings', b); assert.equal(r.status, 200, r.text); return r.json.settings; };
const buyer = { name: 'Li Wei', email: 'li@example.com', phone: '0612345678' };
const order = (c, extra = {}) => c.post('/shop-api/checkout', { items: [{ id: meal.id, qty: 1 }], customer: buyer, delivery: 'pickup', provider: 'bank', ...extra });

test('closed with ordering ahead: the cart offers times, the checkout needs one and keeps it on the order', async () => {
  await save({ hours: week({ wed: [['12:00', '21:30']], thu: [['12:00', '21:30']] }), order_hours_only: true });
  assert.equal((await order(anon())).status, 403, 'closed, without ordering ahead');
  await save({ order_ahead: true, ahead_days: 3, ahead_step: 30, ahead_lead: 30 });
  const cart = (await anon().post('/shop-api/cart', { items: [{ id: meal.id, qty: 1 }] })).json;
  assert.equal(cart.ordering.open, true); assert.equal(cart.ordering.later, true); assert.match(cart.ordering.message, /Kies een tijd vanaf morgen om 12:00/);
  assert.equal(cart.ahead.required, true); assert.equal(cart.ahead.slots[0].date, '2026-11-19'); assert.equal(cart.ahead.slots[0].times[0], '12:00');
  const page = (await anon().get('/cart')).text;
  assert.match(page, /data-when/); assert.match(page, /Wanneer wil je je bestelling\?/);
  let r = await order(anon());
  assert.equal(r.status, 400); assert.match(r.json.error, /Kies een tijd/);
  r = await order(anon(), { when: '2026-11-19T22:00' });
  assert.equal(r.status, 400); assert.match(r.json.error, /niet meer beschikbaar/);
  r = await order(anon(), { when: '2026-11-19T12:30' });
  assert.equal(r.status, 200, r.text);
  const list = (await admin.get('/admin/api/shop/orders')).json;
  const id = (list.orders || list.items || list)[0].id;
  const o = (await admin.get('/admin/api/shop/orders/' + id)).json;
  assert.equal(o.order.wanted_at, '2026-11-19 12:30');
  assert.ok(o.events.some((e) => /Pick-up wanted at 2026-11-19 12:30/.test(e.message || e.text || '')));
  await save({ order_ahead: false });
});

test('volume discount: the tiers, counted over the chosen categories, off the unit prices', async () => {
  await save({ hours: null, order_hours_only: false, volume_discounts: [{ min: 51, percent: 7 }, { min: 25, percent: 5 }, { min: 101, percent: '10' }], discount_categories: 'Maaltijden', discount_label: 'Cateringkorting {}%' });
  const s = (await admin.get('/admin/api/shop/settings')).json.settings;
  assert.deepEqual(s.volume_discounts, [{ min: 25, percent: 5 }, { min: 51, percent: 7 }, { min: 101, percent: 10 }], 'sorted');
  const price = async (meals, drinks = 0) => (await anon().post('/shop-api/cart', { items: [{ id: meal.id, qty: meals }, ...(drinks ? [{ id: drink.id, qty: drinks }] : [])], delivery: 'pickup' })).json;
  let c = await price(24, 10);
  assert.equal(c.discount_cents, 0, 'drinks do not count'); assert.deepEqual(c.discount_next, { min: 25, percent: 5, missing: 1 });
  c = await price(25, 10);
  assert.equal(c.discount_percent, 5); assert.equal(c.discount_label, 'Cateringkorting 5%');
  assert.equal(c.lines[0].unit_cents, 950); assert.equal(c.lines[0].list_cents, 1000);
  assert.equal(c.discount_cents, 25 * 50 + 10 * 12, "every line gets the discount"); // 250 - 5% = 237.5 → 238 a can
  assert.equal(c.subtotal_cents, 25 * 950 + 10 * 238); assert.equal(c.total_cents, c.subtotal_cents);
  assert.equal((await price(60)).discount_percent, 7);
  assert.equal((await anon().post('/shop-api/cart', { items: [{ id: meal.id, qty: 60 }, { id: meal2.id, qty: 41 }] })).json.discount_percent, 10, 'counted over several dishes');
  const r = await anon().post('/shop-api/checkout', { items: [{ id: meal.id, qty: 30 }], customer: buyer, delivery: 'pickup', provider: 'bank' });
  assert.equal(r.status, 200, r.text);
  const list = (await admin.get('/admin/api/shop/orders')).json;
  const o = (await admin.get('/admin/api/shop/orders/' + (list.orders || list.items || list)[0].id)).json.order;
  assert.equal(o.discount_cents, 30 * 50); assert.equal(o.total_cents, 30 * 950);
  assert.equal((await admin.put('/admin/api/shop/settings', { volume_discounts: [{ min: 1, percent: 5 }] })).status, 400);
});
