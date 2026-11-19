'use strict';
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
const emit = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));
// the next event (that matches: an earlier broadcast can still be on its way when the wait starts)
const next = (s, ev, match = () => true) => new Promise((r) => { const on = (x) => { if (!match(x)) return; s.off(ev, on); r(x); }; s.on(ev, on); });

test('example site: pages, subpages, navigation with dropdowns, fixed blocks, shop', async () => {
  const html = (await client(srv.base).get('/')).text;
  assert.match(html, /class="nav-sub"/);                 // About/Services have subpages in the menu
  assert.match(html, /href="\/about\/team"/);
  assert.match(html, /Have an idea\?/);                  // closing fixed block placed on the page
  assert.match(html, /data-add-to-cart/);                // products block
  assert.equal((await client(srv.base).get('/services/hosting')).status, 200);
  assert.equal((await client(srv.base).get('/nope')).status, 404);
});

test('draft / publish workflow and subpage paths', async () => {
  const parent = (await admin.post('/admin/api/pages', { title: 'Products & Prices' })).json.page;
  assert.equal(parent.path, '/products-prices');
  const child = (await admin.post('/admin/api/pages', { title: 'Hosting plans', parent_id: parent.id })).json.page;
  assert.equal(child.path, '/products-prices/hosting-plans');
  const anon = client(srv.base);
  assert.equal((await anon.get(child.path)).status, 404, 'drafts are not public');
  await admin.post(`/admin/api/pages/${child.id}/publish`);
  assert.equal((await anon.get(child.path)).status, 404, 'a published page under an unpublished parent stays hidden');
  await admin.post(`/admin/api/pages/${parent.id}/publish`);
  assert.equal((await anon.get(child.path)).status, 200);
  // edits stay invisible until published
  const p = (await admin.get('/admin/api/pages/' + child.id)).json.page;
  await admin.put(`/admin/api/pages/${child.id}/draft`, { rev: p.draft_rev, blocks: [{ type: 'richtext', data: { html: '<p>New text v2</p>' } }] });
  assert.doesNotMatch((await anon.get(child.path)).text, /New text v2/);
  assert.match((await admin.get(child.path + '?cms_preview=1')).text, /New text v2/);
  await admin.post(`/admin/api/pages/${child.id}/publish`);
  assert.match((await anon.get(child.path)).text, /New text v2/);
  // stale revision is refused (409) instead of overwriting someone else's work
  const stale = await admin.put(`/admin/api/pages/${child.id}/draft`, { rev: 0, blocks: [] });
  assert.equal(stale.status, 409);
  // revisions + restore
  const revs = (await admin.get(`/admin/api/pages/${child.id}/revisions`)).json.revisions;
  assert.ok(revs.length >= 2);
  // reserved slugs and loops
  assert.equal((await admin.post('/admin/api/pages', { title: 'admin' })).status, 400);
  assert.equal((await admin.put('/admin/api/pages/' + parent.id, { parent_id: child.id })).status, 400);
  // re-parent via drag & drop order endpoint
  const r = await admin.put('/admin/api/pages-order', { items: [{ id: child.id, parent_id: null, sort: 99 }] });
  assert.equal(r.status, 200);
  assert.ok(r.json.tree.some(n => n.id === child.id));
});

test('navigation menus with nested items', async () => {
  const pages = (await admin.get('/admin/api/pages')).json.tree;
  const r = await admin.put('/admin/api/nav/footer', { items: [{ label: 'Docs', type: 'url', url: 'https://example.com/docs', new_tab: true, children: [{ label: 'About', type: 'page', page_id: pages[1].id }] }] });
  assert.equal(r.status, 200);
  assert.equal(r.json.items[0].children[0].label, 'About');
  assert.equal((await admin.put('/admin/api/nav/footer', { items: [{ label: 'x', type: 'url', url: 'javascript:alert(1)' }] })).json.items[0].url, '/javascript:alert(1)');
});

test('live collaboration: operations reach other editors instantly, locks, autosave, permissions', async () => {
  const other = client(srv.base); await other.login();
  const a = await sock(admin), b = await sock(other);
  const page = (await admin.post('/admin/api/pages', { title: 'Live page' })).json.page;
  const doc = 'page:' + page.id;
  const ja = await emit(a, 'doc:join', { doc }), jb = await emit(b, 'doc:join', { doc });
  assert.equal(ja.state.blocks.length, 2); assert.equal(jb.version, ja.version);
  const hero = ja.state.blocks[0].id;

  // A types in the hero title -> B receives the operation
  const got = next(b, 'doc:op');
  const r = await emit(a, 'doc:op', { doc, op: { t: 'set', path: ['blocks', hero, 'data', 'title'], v: 'Typed by A' } });
  assert.ok(r.ok);
  const m = await got;
  assert.deepEqual(m.op.path, ['blocks', hero, 'data', 'title']); assert.equal(m.op.v, 'Typed by A');

  // A focuses the field -> B sees presence and cannot overwrite it (423)
  const pres = next(b, 'doc:presence');
  await emit(a, 'doc:focus', { doc, path: ['blocks', hero, 'data', 'title'] });
  assert.ok((await pres).peers.some(p => p.focus && p.focus.join('.') === `blocks.${hero}.data.title`));
  const locked = await emit(b, 'doc:op', { doc, op: { t: 'set', path: ['blocks', hero, 'data', 'title'], v: 'B overwrites' } });
  assert.equal(locked.status, 423);
  // ...but B can edit another field at the same time
  assert.ok((await emit(b, 'doc:op', { doc, op: { t: 'set', path: ['blocks', hero, 'data', 'lead'], v: 'B writes the intro' } })).ok);
  await emit(a, 'doc:focus', { doc, path: null });

  // server sanitises what it stores and broadcasts the canonical value
  const rt = ja.state.blocks[1].id;
  const san = await emit(b, 'doc:op', { doc, op: { t: 'set', path: ['blocks', rt, 'data', 'html'], v: '<p>ok<script>bad()</script></p>' } });
  assert.equal(san.op.v, '<p>ok</p>');

  // structural: insert a block, the other side gets the normalised block
  const ins = next(a, 'doc:op', (x) => x && x.op && x.op.t === 'ins');
  await emit(b, 'doc:op', { doc, op: { t: 'ins', path: ['blocks'], index: 2, v: { id: 'aaaaaaaaaaaa', type: 'faq', data: { title: 'Q' } } } });
  const insOp = await ins;
  assert.equal(insOp.op.v.type, 'faq'); assert.ok(Array.isArray(insOp.op.v.data.items));
  // render a single block for the editor
  const html = await emit(a, 'doc:render', { doc, block: 'aaaaaaaaaaaa' });
  assert.match(html.html, /data-cms-block="aaaaaaaaaaaa"/);

  // autosave to the draft (debounced)
  await wait(1200);
  const saved = (await admin.get('/admin/api/pages/' + page.id)).json.page;
  assert.equal(saved.draft[0].data.title, 'Typed by A');
  assert.equal(saved.draft[0].data.lead, 'B writes the intro');
  assert.equal(saved.draft.length, 3);

  // a REST change while people are editing resets everyone to the stored version
  const reset = next(a, 'doc:reset');
  await admin.post(`/admin/api/pages/${page.id}/publish`);
  await admin.put(`/admin/api/pages/${page.id}/draft`, { blocks: [{ type: 'richtext', data: { html: '<p>REST</p>' } }] });
  assert.equal((await reset).state.blocks.length, 1);

  // shared forms: unsaved values are shared, secrets are not
  const fa = await emit(a, 'doc:join', { doc: 'form:mail-settings', seed: { host: 'smtp.example.com' } });
  const fb = await emit(b, 'doc:join', { doc: 'form:mail-settings', seed: { host: 'ignored' } });
  assert.equal(fb.state.host, 'smtp.example.com', 'second viewer gets the first viewer\'s live values');
  assert.equal((await emit(a, 'doc:op', { doc: 'form:mail-settings', op: { t: 'set', path: ['pass'], v: 'secret!' } })).error, 'Secret fields are not shared');
  void fa;

  // permissions are checked for every document
  const ed = client(srv.base);
  const roles = (await admin.get('/admin/api/roles')).json.roles;
  await admin.post('/admin/api/users', { email: 'live-ed@example.com', role_id: roles.find(x => x.name === 'Editor').id, hash: await admin.hash('Editor-pass-999') });
  await ed.login('live-ed@example.com', 'Editor-pass-999');
  const e = await sock(ed);
  assert.equal((await emit(e, 'doc:join', { doc: 'form:mail-settings' })).status, 403);
  assert.ok((await emit(e, 'doc:join', { doc })).state);
  // when the user's session is revoked, the socket is cut off on the next action
  await admin.post('/admin/api/users/' + (await admin.get('/admin/api/users')).json.users.find(u => u.email === 'live-ed@example.com').id + '/revoke-sessions');
  const ended = next(e, 'session:ended');
  e.emit('doc:focus', { doc, path: null }, () => {});
  await ended;
  a.close(); b.close(); e.close();
});
