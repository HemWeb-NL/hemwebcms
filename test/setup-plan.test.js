'use strict';
// The setup wizard's choices: the kind of site (features), a webshop's payments, delivery countries and the places
// the owner delivers to, a refused key stops the install before anything is stored, and the opening hours as a week
// that the contact details and the shop use.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client } = require('./helpers');

const week = { tz: 'Europe/Amsterdam', week: { mon: [['09:00', '17:00']], tue: [['09:00', '17:00']], wed: [], thu: [], fri: [['09:00', '12:00'], ['13:00', '18:00']], sat: [], sun: [] }, exceptions: [] };

test('a webshop from the wizard: payments, countries, places, opening hours; a wrong key stops it first', async () => {
  const srv = await startServer({ ADMIN_EMAIL: '', ADMIN_PASSWORD: '' });
  try {
    const anon = client(srv.base);
    const code = fs.readFileSync(path.join(srv.dataDir, 'setup-code.txt'), 'utf8').trim();
    const body = async (plan) => ({ code, admin: { name: 'Eigenaar', email: 'eigenaar@example.com', hash: await anon.hash('Eigen-wachtwoord-77') },
      site: { name: 'Bakkerij Bol', language: 'nl', email: 'hallo@example.com', phone: '015 765 43 21', opening: week }, content: 'empty', modules: {}, mail: { transport: 'log' }, analytics: {}, plan });
    // a Mollie test key that is no test key: refused, nothing created
    let r = await anon.post('/admin/api/setup/finish', await body({ kind: 'shop', shop_kind: 'stock', payments: { mollie: { test_key: 'live_abcdefghijklmnopqrstuvwxyz' } } }));
    assert.equal(r.status, 400); assert.match(r.json.error, /Mollie/);
    assert.equal((await anon.get('/admin/api/setup/status')).json.needed, true, 'still not installed');
    r = await anon.post('/admin/api/setup/finish', await body({ kind: 'shop', shop_kind: 'stock', payments: { bank: { account_name: 'Bakkerij Bol', iban: 'NL91ABNA0417164300' } },
      own_delivery: true, tracking: true, pickup: true, countries: ['nl', 'BE', 'xx1'], areas: [{ name: 'Delft', from: '2611', to: '2629' }], areas_only: true }));
    assert.equal(r.status, 200, r.text);
    anon.csrf = r.json.csrf; const admin = anon;
    const ss = await admin.get('/admin/api/shop/settings'); assert.equal(ss.status, 200, ss.text);
    const shop = ss.json.settings;
    assert.equal(shop.countries, 'NL,BE');
    assert.deepEqual(shop.areas.map((a) => [a.name, a.from, a.to]), [['Delft', 2611, 2629]]);
    assert.equal(shop.areas_only, true); assert.equal(shop.pickup, true);
    const mods = (await admin.get('/admin/api/settings')).json.modules;
    const on = (id) => (mods.find((m) => m.id === id) || {}).enabled;
    assert.equal(on('shop'), true); assert.equal(on('tracking'), true); assert.equal(on('dropship'), false, 'own stock: no dropshipping');
    const site = (await admin.get('/admin/api/settings')).json.site;
    assert.deepEqual(site.opening.week.fri, [['09:00', '12:00'], ['13:00', '18:00']]);
    // the contact details show the week
    await admin.put('/admin/api/settings', { opening: { ...week, exceptions: [{ date: new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10), ranges: [], note: 'Feestdag' }] } });
    const contact = (await client(srv.base).get('/contact')).text;
    assert.match(contact, /09:00–17:00/); assert.match(contact, /Feestdag/);
    // a wrong time is refused
    assert.equal((await admin.put('/admin/api/settings', { opening: { week: { mon: [['25:00', '17:00']] } } })).status, 400);
  } finally { await srv.stop(); }
});

test('a blog from the wizard switches the webshop off', async () => {
  const srv = await startServer({ ADMIN_EMAIL: '', ADMIN_PASSWORD: '' });
  try {
    const anon = client(srv.base);
    const code = fs.readFileSync(path.join(srv.dataDir, 'setup-code.txt'), 'utf8').trim();
    const r = await anon.post('/admin/api/setup/finish', { code, admin: { email: 'b@example.com', hash: await anon.hash('Blog-wachtwoord-77') }, site: { name: 'Mijn blog' }, content: 'empty', modules: {}, mail: {}, analytics: {}, plan: { kind: 'blog' } });
    assert.equal(r.status, 200, r.text);
    anon.csrf = r.json.csrf; const admin = anon;
    const mods = (await admin.get('/admin/api/settings')).json.modules;
    assert.equal(mods.find((m) => m.id === 'shop').enabled, false);
    assert.equal(mods.find((m) => m.id === 'blog').enabled, true);
  } finally { await srv.stop(); }
});
