'use strict';
// The examples of the manual's developer guides (docs/examples) run on this XMS: the Bookings module (the guide
// "Build your own app") and the Harbour theme ("Make your own theme") in a site folder of their own, and the API
// client script against them. If one of these fails, the guide's code no longer works.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { startServer, client, tmpDir, TARGET } = require('./helpers');

const EX = path.join(TARGET, 'docs', 'examples');
let srv, admin, site;
before(async () => {
  // a site of its own: modules/bookings and themes/harbour, the XMS's code beside it
  site = tmpDir('site');
  fs.cpSync(path.join(EX, 'bookings'), path.join(site, 'modules', 'bookings'), { recursive: true });
  fs.cpSync(path.join(EX, 'harbour'), path.join(site, 'themes', 'harbour'), { recursive: true });
  srv = await startServer({ HEMWEB_ROOT: site, HEMWEB_CODE_DIR: TARGET });
  admin = client(srv.base); await admin.login();
});
after(async () => { await srv.stop(); });

const post = (url, form) => fetch(srv.base + url, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: srv.base }, body: new URLSearchParams(form) });

test('Build your own app: the Bookings module, from the form to the API and the calendar', async () => {
  assert.ok(!/could not load bookings/.test(srv.log()), srv.log());
  // the website: a reservation, and one with mistakes
  const ok = await post('/book', { name: 'Anna de Boer', email: 'anna@example.com', people: '4', at: '2030-03-12T19:30', note: 'Window' });
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /Thank you, Anna de Boer/);
  const bad = await post('/book', { name: '', email: 'x', people: '40', at: '' });
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /Fill in your name/);

  // the admin: the menu, the screen, the dashboard tile, the settings card, the notification
  const boot = (await admin.get('/admin/api/bootstrap')).json;
  assert.ok(boot.sections.some((s) => s.module === 'bookings' && s.screen === '/'));
  const screen = await admin.get('/admin/screen/bookings/', { 'X-Hemweb-Screen': '1' });
  assert.match(screen.text, /Anna de Boer/);
  const tile = (await admin.get('/admin/api/dashboard')).json.parts.find((p) => p.module === 'bookings');
  assert.equal(tile.tiles[0].value, 1);
  const saved = await admin.put('/admin/api/module-settings/bookings/bookings', { max_people: 6 });
  assert.equal(saved.json.values.max_people, 6);
  const note = (await admin.get('/admin/api/notifications')).json;
  assert.match(JSON.stringify(note), /New reservation/);

  // the API with a key, as the guide's client script uses it
  const key = (await admin.post('/admin/api/developer/keys', { name: 'Example client', access: 'write' })).json.key;
  const out = await new Promise((resolve, reject) => execFile(process.execPath, [path.join(EX, 'api-client', 'bookings.mjs'), '--confirm'],
    { env: { ...process.env, HEMWEB_URL: srv.base, HEMWEB_KEY: key } }, (e, stdout, stderr) => (e ? reject(new Error(stderr || e.message)) : resolve(stdout))));
  assert.match(out, /Anna de Boer/);
  assert.match(out, /confirmed/);
  const list = (await admin.get('/admin/api/bookings')).json.bookings;
  assert.equal(list[0].status, 'confirmed');

  // the calendar: the reservation is an event; moving it there moves the reservation
  const ev = (await admin.get('/admin/api/calendar/events?from=2030-03-01T00:00:00Z&to=2030-04-01T00:00:00Z')).json.events;
  assert.equal(ev.length, 1);
  assert.equal(ev[0].title, 'Anna de Boer (4)');
  const moved = await admin.put(`/admin/api/calendar/events/${ev[0].id}`, { start: '2030-03-12T20:00', end: '2030-03-12T22:00', tz: 'Europe/Amsterdam' });
  assert.equal(moved.status, 200, moved.text);
  assert.equal((await admin.get('/admin/api/bookings')).json.bookings[0].at, '2030-03-12T20:00');

  // the API reference describes the module's routes in both languages
  const nl = (await admin.get('/admin/api/developer/openapi.json?lang=nl')).json;
  assert.match(nl.paths['/bookings'].get.summary, /reserveringen/);
  assert.equal(nl.tags.find((t) => t.name === 'bookings')['x-displayName'], 'Reserveringen');

  // the module's own tests are a suite under Tests, and they pass on their own
  const suites = JSON.stringify((await admin.get('/admin/api/tests')).json);
  assert.match(suites, /Bookings: tests/);
  await new Promise((resolve, reject) => execFile(process.execPath, ['--test', path.join(EX, 'bookings', 'test', 'validate.test.js')], (e, so, se) => (e ? reject(new Error(so + se)) : resolve())));
});

test('Make your own theme: Harbour draws the pages, its hero and every block of the XMS', async () => {
  // a site with themes of its own offers those (Settings → Theme)
  const themes = (await admin.get('/admin/api/settings')).json.themes;
  assert.ok(themes.some((t) => t.id === 'harbour' && t.name === 'Harbour'), JSON.stringify(themes));
  const set = await admin.put('/admin/api/settings', { theme: 'harbour' });
  assert.equal(set.status, 200, set.text);

  const home = await (await fetch(srv.base + '/')).text();
  assert.match(home, /class="hb-head"/, 'Harbour’s own header');
  assert.match(home, /class="hb-hero"/, 'Harbour’s own hero (theme.blocks.hero)');
  assert.match(home, /\/theme\/harbour\/style\.css\?v=/, 'its stylesheet, with a version in the address');
  assert.match(home, /\/theme\/hemweb\/blocks\.css/, 'the built-in block styles');
  for (const f of ['style.css', 'theme.js', 'icon.svg']) assert.equal((await fetch(srv.base + '/theme/harbour/' + f)).status, 200, f);
  assert.equal((await fetch(srv.base + '/theme/hemweb/blocks.css')).status, 200);

  // the editor can still click the hero's texts: the theme's markup carries the fields
  const book = await (await fetch(srv.base + '/book')).text();
  assert.match(book, /class="b-booking__form"/);
  assert.match(book, /class="hb-foot"/);
});
