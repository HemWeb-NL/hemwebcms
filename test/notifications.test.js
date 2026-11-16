'use strict';
// Notifications per user (the bell at the top right): who gets what, live delivery, read, clear, settings.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { startServer, client, UA, wait } = require('./helpers');

let srv, admin;
before(async () => { srv = await startServer(); admin = client(srv.base); await admin.login(); });
after(() => srv.stop());

const sock = (c) => new Promise((resolve, reject) => {
  const s = io(srv.base, { transports: ['websocket'], reconnection: false, extraHeaders: { Cookie: c.cookieHeader(), 'User-Agent': UA, Origin: srv.base } });
  s.on('connect', () => resolve(s)); s.on('connect_error', reject);
});
const tokenOf = (html, key = 'contact') => (/name="_t" value="([^"]+)"/.exec(html.slice(html.indexOf(`action="/forms/${key}"`))) || [])[1];

test('notifications: per user, live, never about your own actions, read, settings, clear', async () => {
  const roles = (await admin.get('/admin/api/roles')).json.roles;
  // a second user who edits pages
  const created = await admin.post('/admin/api/users', { email: 'notif-ed@example.com', name: 'Eva Editor', role_id: roles.find((x) => x.name === 'Editor').id, hash: await admin.hash('Editor-pass-777') });
  assert.equal(created.status, 201, created.text);
  const ed = client(srv.base); await ed.login('notif-ed@example.com', 'Editor-pass-777');

  // the admin hears live about what the editor publishes
  const live = []; const s = await sock(admin); s.on('notification', (n) => live.push(n));
  const page = (await admin.get('/admin/api/pages')).json.tree[0];
  await ed.put(`/admin/api/pages/${page.id}/draft`, { blocks: [{ type: 'richtext', data: { html: '<p>Nieuw</p>' } }], force: true });
  const pub = await ed.post(`/admin/api/pages/${page.id}/publish`, {});
  assert.equal(pub.status, 200, pub.text);
  await wait(300);
  let mine = (await admin.get('/admin/api/notifications')).json;
  const n = mine.items.find((x) => x.type === 'content');
  assert.ok(n, JSON.stringify(mine));
  assert.equal(n.title, '{} published the page {}'); assert.deepEqual(n.args, ['Eva Editor', page.title]);
  assert.equal(n.link, '#/edit/page/' + page.id); assert.equal(n.read, false);
  assert.ok(live.some((x) => x.id === n.id), 'arrived live in the admin\'s own room');
  assert.ok(mine.types.some((t) => t.type === 'orders') && mine.types.every((t) => t.on));

  // ...but not the editor: it was their own action, and new users are not their business
  let edList = (await ed.get('/admin/api/notifications')).json;
  assert.equal(edList.items.length, 0);
  assert.ok(!edList.types.some((t) => t.type === 'users' || t.type === 'orders'), 'only the kinds their role may receive');

  // the editor hears when the admin publishes
  await admin.post(`/admin/api/pages/${page.id}/publish`, {});   // nothing changed: no notification
  assert.equal((await ed.get('/admin/api/notifications')).json.items.length, 0);
  await admin.put(`/admin/api/pages/${page.id}/draft`, { blocks: [{ type: 'richtext', data: { html: '<p>Weer nieuw</p>' } }], force: true });
  await admin.post(`/admin/api/pages/${page.id}/publish`, {});
  edList = (await ed.get('/admin/api/notifications')).json;
  assert.equal(edList.items.length, 1); assert.equal(edList.unread, 1);

  // a form message reaches everyone who may read form messages
  const visitor = client(srv.base);
  const t = tokenOf((await visitor.get('/contact')).text);
  await wait(2700);
  const sent = await visitor.post('/forms/contact', { _t: t, name: 'Sanne', email: 'sanne@example.org', phone: '', subject: 'A quote', message: 'Bel me', privacy: 'yes' }, { Referer: srv.base + '/contact' });
  assert.ok([200, 303].includes(sent.status), sent.text);
  mine = (await admin.get('/admin/api/notifications')).json;
  const f = mine.items.find((x) => x.type === 'forms');
  assert.ok(f, JSON.stringify(mine.items)); assert.equal(f.body, 'Sanne · sanne@example.org'); assert.match(f.link, /^#\/forms\/\d+$/);
  // the editor only if their role may read form messages
  const edForms = edList.types.some((x) => x.type === 'forms');
  assert.equal((await ed.get('/admin/api/notifications')).json.items.length, edForms ? 2 : 1);

  // read one, then all; another user's notification can't be marked
  assert.equal((await admin.post('/admin/api/notifications/read', { ids: [n.id] })).json.unread, mine.unread - 1);
  await ed.post('/admin/api/notifications/read', { ids: [f.id] });
  assert.equal((await admin.get('/admin/api/notifications')).json.items.find((x) => x.id === f.id).read, false, 'only your own notifications');
  assert.equal((await admin.post('/admin/api/notifications/read', { all: true })).json.unread, 0);

  // switched off: nothing more of that kind
  const set = await ed.put('/admin/api/notifications/settings', { off: ['content', 'bogus'] });
  assert.deepEqual(set.json.types.filter((x) => !x.on).map((x) => x.type), ['content']);
  await admin.put(`/admin/api/pages/${page.id}/draft`, { blocks: [{ type: 'richtext', data: { html: '<p>Derde</p>' } }], force: true });
  await admin.post(`/admin/api/pages/${page.id}/publish`, {});
  assert.equal((await ed.get('/admin/api/notifications')).json.items.length, edForms ? 2 : 1);

  // clear
  assert.equal((await ed.del('/admin/api/notifications')).status, 200);
  assert.equal((await ed.get('/admin/api/notifications')).json.items.length, 0);
  assert.equal((await client(srv.base).get('/admin/api/notifications')).status, 401);
  s.close();
});
