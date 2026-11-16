'use strict';
// Functional tests: the site and the CMS as a visitor and as a browser see them, over HTTP on this server.
// Nothing is changed: only pages are read and requests that must be refused are sent.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const T = [];
const test = (group, name, fn) => T.push({ group, name, fn });
const warn = (message) => Object.assign(new Error(message), { warn: true });
const skip = (message) => Object.assign(new Error(message), { skip: true });

// ctx.get(path, opts) → { status, headers, text, ms }
test('Website', 'The home page opens', async (c) => {
  const r = await c.get('/');
  assert.equal(r.status, 200, `status ${r.status}`);
  assert.match(r.text, /<title>[^<]+<\/title>/, 'the page has a title');
  return `${r.ms} ms`;
});
test('Website', 'The home page answers within 1.5 seconds', async (c) => {
  const r = await c.get('/');
  if (r.ms > 1500) throw warn(`${r.ms} ms`);
  return `${r.ms} ms`;
});
test('Website', 'Security headers are sent', async (c) => {
  const r = await c.get('/');
  const missing = ['content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy'].filter((h) => !r.headers.get(h));
  assert.deepEqual(missing, [], 'missing: ' + missing.join(', '));
});
test('Website', 'An unknown address shows the “not found” page', async (c) => {
  const r = await c.get('/this-page-does-not-exist-' + Date.now());
  assert.equal(r.status, 404); assert.match(r.text, /<html/i);
});
test('Website', 'robots.txt keeps search engines out of the CMS', async (c) => {
  const r = await c.get('/robots.txt');
  assert.equal(r.status, 200); assert.match(r.text, /Disallow: \/admin/);
});
test('Website', 'Every published page opens', async (c) => {
  const pages = require('../pages');
  const db = require('../../core/db');
  const rows = db.get().prepare("SELECT id FROM pages WHERE status = 'published'").all();
  const bad = [];
  for (const r of rows) { const p = pages.pathOf(r.id); const x = await c.get(p); if (x.status !== 200) bad.push(`${p} (${x.status})`); }
  assert.deepEqual(bad, [], bad.join(', '));
  return `${rows.length} pages`;
});
test('Website', 'Styles and scripts of the theme load', async (c) => {
  const r = await c.get('/');
  const assets = [...r.text.matchAll(/<(?:link[^>]+href|script[^>]+src)="(\/[^"]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('//'));
  const bad = [];
  for (const a of [...new Set(assets)].slice(0, 40)) { const x = await c.get(a); if (x.status >= 400) bad.push(`${a} (${x.status})`); }
  assert.deepEqual(bad, [], bad.join(', '));
  return `${new Set(assets).size} files`;
});

test('CMS', 'The CMS opens and is never cached', async (c) => {
  const r = await c.get('/admin/');
  assert.equal(r.status, 200); assert.match(r.headers.get('cache-control') || '', /no-store/);
});
test('CMS', 'The admin API refuses visitors who are not signed in', async (c) => {
  assert.equal((await c.get('/admin/api/pages')).status, 401);
  assert.equal((await c.get('/admin/api/users')).status, 401);
});
test('CMS', 'Requests from other sites are blocked', async (c) => {
  const r = await c.get('/admin/api/auth/logout', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
});
test('CMS', 'The CMS scripts load', async (c) => {
  const r = await c.get('/admin/');
  const scripts = [...r.text.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]).filter((u) => u.startsWith('/'));
  const bad = [];
  for (const s of scripts) { const x = await c.get(s); if (x.status !== 200) bad.push(`${s} (${x.status})`); }
  assert.deepEqual(bad, [], bad.join(', '));
  return `${scripts.length} scripts`;
});

test('Forms', 'Forms on the site have spam protection and refuse too fast submissions', async (c) => {
  const modules = require('../../core/modules');
  if (!modules.isEnabled('forms')) throw skip('The forms module is off');
  const db = require('../../core/db');
  const pages = require('../pages');
  // the published pages that show a form
  const found = new Map();
  for (const r of db.get().prepare("SELECT id FROM pages WHERE status = 'published'").all()) {
    const p = pages.pathOf(r.id); const x = await c.get(p);
    for (const m of x.text.matchAll(/action="\/forms\/([\w-]+)"[\s\S]*?name="_t" value="([^"]+)"/g)) if (!found.has(m[1])) found.set(m[1], { page: p, token: m[2], html: x.text });
  }
  if (!found.size) throw skip('No page shows a form');
  for (const [key, f] of found) {
    assert.match(f.html, /name="website_url"/, `${key} on ${f.page}: no spam trap`);
    // sent right after opening the page: refused (a person needs a few seconds)
    const r = await c.get('/forms/' + key, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ _t: f.token }) });
    assert.equal(r.status, 400, `${key}: status ${r.status}`);
  }
  return [...found].map(([k, f]) => `${k} (${f.page})`).join(', ');
});
test('Shop', 'The shop, product pages and cart work', async (c) => {
  const modules = require('../../core/modules');
  if (!modules.isEnabled('shop')) throw skip('The shop module is off');
  const db = require('../../core/db');
  const p = db.get().prepare('SELECT slug FROM products WHERE active = 1 ORDER BY id LIMIT 1').get();
  if (!p) throw skip('No products');
  const r = await c.get('/product/' + p.slug);
  assert.equal(r.status, 200, `/product/${p.slug}: ${r.status}`);
  const cart = await c.get('/cart');
  assert.ok(cart.status < 400, `/cart: ${cart.status}`);
});
test('Modules', 'Apps of custom modules answer', async (c) => {
  const modules = require('../../core/modules');
  const list = modules.list().filter((m) => m.external && m.app && modules.isEnabled(m.id));
  if (!list.length) throw skip('No apps');
  const bad = [];
  for (const m of list) { const r = await c.get(m.app.path); if (r.status >= 500) bad.push(`${m.app.path} (${r.status})`); }
  assert.deepEqual(bad, [], bad.join(', '));
  return list.map((m) => m.app.path).join(', ');
});

test('Server', 'The mail server accepts a connection', async () => {
  const mail = require('../mail');
  const s = mail.settings();
  if (s.transport !== 'smtp') throw warn('No mail server set: emails are only stored in the mail log');
  const tr = mail.transporter(s);
  try { await tr.verify(); } catch (e) { throw new Error(e.message); }
  return `${s.host}:${s.port}`;
});
test('Server', 'Data folders can be written', () => {
  const config = require('../../core/config');
  for (const d of [config.DATA_DIR, config.BACKUP_DIR, path.join(config.DATA_DIR, 'uploads')]) {
    if (!fs.existsSync(d)) continue;
    const f = path.join(d, `.write-test-${process.pid}`);
    fs.writeFileSync(f, 'x'); fs.unlinkSync(f);
  }
});
test('Server', 'Enough free disk space', () => {
  const config = require('../../core/config');
  if (!fs.statfsSync) throw skip('Not available on this Node.js');
  const s = fs.statfsSync(config.DATA_DIR), free = s.bavail * s.bsize;
  const gb = Math.round(free / 1e8) / 10;
  if (free < 1e9) throw warn(`${gb} GB free`);
  return `${gb} GB free`;
});
test('Server', 'Memory use is normal', () => {
  const mb = Math.round(process.memoryUsage().rss / 1048576);
  if (mb > 1024) throw warn(`${mb} MB`);
  return `${mb} MB`;
});

module.exports = T;
