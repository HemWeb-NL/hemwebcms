'use strict';
// Functional tests: the site and the CMS over HTTP on this server, as visitors, browsers and editors use them.
// Tests that need content make their own (named "CMS self-test …") and remove it again, with everything it caused
// (revisions, notifications, log lines). Nothing is mailed and no payment is made.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const T = [];
const test = (group, name, fn) => T.push({ group, name, fn });
const warn = (message) => Object.assign(new Error(message), { warn: true });
const skip = (message) => Object.assign(new Error(message), { skip: true });
const db = () => require('../../core/db').get();
const on = (id) => require('../../core/modules').isEnabled(id);
const MARK = 'CMS self-test';
// a tag's attributes, quoted or not and in any order (minified pages too)
const decode = (v) => String(v).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const attrs = (tag) => { const out = {}; for (const m of tag.matchAll(/([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) { const k = m[1].toLowerCase(); if (!(k in out)) out[k] = decode(m[2] ?? m[3] ?? m[4] ?? ''); } return out; };
const tags = (html, name) => [...String(html).matchAll(new RegExp(`<${name}\\b([^>]*)>`, 'gi'))].map((m) => attrs(m[1]));
const titleOf = (html) => ((/<title[^>]*>([^<]*)<\/title>/i.exec(html) || [])[1] || '').trim();
const langOf = (html) => (tags(html, 'html')[0] || {}).lang || '';
// the forms on a page: [{ key, token }]
const formsOf = (html) => [...String(html).matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].map((m) => {
  const a = attrs(m[1]), key = (/^\/forms\/([\w-]+)$/.exec(a.action || '') || [])[1];
  const t = tags(m[2], 'input').find((x) => x.name === '_t');
  return key && { key, token: t && t.value, trap: tags(m[2], 'input').some((x) => x.name === 'website_url') };
}).filter(Boolean);
const pathsOf = () => db().prepare("SELECT id FROM pages WHERE status = 'published'").all().map((r) => require('../pages').pathOf(r.id));
// removes what a self-test left behind (notifications about it, its revisions are removed with the page)
function tidy() {
  try { db().prepare(`DELETE FROM notifications WHERE args LIKE '%${MARK}%' OR title LIKE '%${MARK}%'`).run(); } catch {}
  try { db().prepare(`DELETE FROM security_log WHERE email LIKE 'cms-self-test-%'`).run(); } catch {}
}
// first: what an earlier run left behind when it was stopped halfway (the server restarted during the tests)
test('CMS', 'Nothing is left from an earlier self-test', async (c) => {
  const like = (sql, ...a) => { try { return db().prepare(sql).all(...a); } catch { return []; } };
  let n = 0;
  for (const r of like('SELECT id FROM pages WHERE title LIKE ?', MARK + '%')) if ((await c.api('DELETE', `/pages/${r.id}`)).status < 300) n++;
  for (const r of like('SELECT key FROM fixed_blocks WHERE name LIKE ?', MARK + '%')) if ((await c.api('DELETE', `/fixed/${encodeURIComponent(r.key)}`)).status < 300) n++;
  for (const r of like('SELECT id FROM forms WHERE name LIKE ?', MARK + '%')) if ((await c.api('DELETE', `/forms/${r.id}`)).status < 300) n++;
  for (const r of like("SELECT id FROM users WHERE email LIKE 'cms-self-test-%'")) if ((await c.api('DELETE', `/users/${r.id}`)).status < 300) n++;
  tidy();
  return n ? `${n} left-over test item(s) removed` : '';
});
// a temporary user that signs in like a person, for the tests of sign-in, sessions and permissions
async function withUser(c, roleName, fn) {
  const s = require('../../core/security');
  const role = db().prepare('SELECT id FROM roles WHERE name = ?').get(roleName);
  if (!role) throw skip(`No role ${roleName}`);
  const email = `cms-self-test-${crypto.randomBytes(4).toString('hex')}@example.invalid`, password = crypto.randomBytes(12).toString('base64url') + 'aA1!';
  const created = await c.api('POST', '/users', { email, name: MARK, role_id: role.id, hash: s.clientHash(password) });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  try {
    const r = await c.get('/admin/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: c.base }, body: JSON.stringify({ email, hash: s.clientHash(password) }) });
    assert.equal(r.status, 200, 'sign in: ' + r.text.slice(0, 200));
    const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    const csrf = JSON.parse(r.text).csrf;
    const as = (p, o = {}) => c.get(p, { ...o, headers: { Cookie: cookie, Origin: c.base, ...(o.method && o.method !== 'GET' ? { 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' } : {}), ...(o.headers || {}) } });
    return await fn({ as, cookie, csrf, setCookie: r.headers.get('set-cookie') || '', email });
  } finally {
    await c.api('DELETE', '/users/' + created.json.id);
    tidy();
  }
}

// the home page itself: on a site with more languages "/" is only a redirect to it (no page to check)
const home = () => require('../../core/i18n').homeHref();

// ===================== Website =====================
const state = require('./site-state');
test('Website', 'The home page opens', async (c) => {
  if (state.notSetUp()) throw skip(state.NOT_SET_UP);
  const r = await c.get('/');
  const ok = r.status === 200 || (r.status >= 300 && r.status < 400 && r.headers.get('location'));
  assert.ok(ok, `status ${r.status}`);
  if (r.status === 200) assert.ok(titleOf(r.text), 'the page has a title');
  return `${r.ms} ms`;
});
test('Website', 'The home page answers within 1.5 seconds', async (c) => {
  const r = await c.get('/');
  if (r.ms > 1500) throw warn(`${r.ms} ms`);
  return `${r.ms} ms`;
});
test('Website', 'Every published page opens', async (c) => {
  const bad = [];
  for (const p of pathsOf()) { const x = await c.get(p); if (x.status !== 200) bad.push(`${p} (${x.status})`); }
  assert.deepEqual(bad, [], bad.join(', '));
  return `${pathsOf().length} pages`;
});
test('Website', 'Pages answer quickly on average', async (c) => {
  const list = pathsOf().slice(0, 30); let total = 0;
  for (const p of list) total += (await c.get(p)).ms;
  const avg = Math.round(total / Math.max(1, list.length));
  if (avg > 800) throw warn(`${avg} ms on average`);
  return `${avg} ms on average`;
});
test('Website', 'Every page has a title, a language and a mobile viewport', async (c) => {
  const bad = [];
  for (const p of pathsOf()) {
    const x = await c.get(p);
    if (!titleOf(x.text)) bad.push(`${p}: no title`);
    if (!/^[a-z]{2}/.test(langOf(x.text))) bad.push(`${p}: no language`);
    if (!tags(x.text, 'meta').some((m) => (m.name || '').toLowerCase() === 'viewport')) bad.push(`${p}: no viewport`);
  }
  assert.deepEqual(bad, [], bad.join('; '));
});
test('Website', 'Drafts and unpublished pages are not public', async (c) => {
  const rows = db().prepare("SELECT id FROM pages WHERE status != 'published'").all();
  if (!rows.length) throw skip('No unpublished pages');
  const bad = [];
  for (const r of rows) { const p = require('../pages').pathOf(r.id); const x = await c.get(p); if (x.status === 200 && pathsOf().indexOf(p) < 0) bad.push(p); }
  assert.deepEqual(bad, [], 'visible: ' + bad.join(', '));
});
test('Website', 'Security headers are sent on pages', async (c) => {
  const r = await c.get(home());
  const missing = ['content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy'].filter((h) => !r.headers.get(h));
  assert.deepEqual(missing, [], 'missing: ' + missing.join(', '));
  assert.doesNotMatch(r.headers.get('content-security-policy'), /script-src[^;]*'unsafe-inline'/, 'no inline scripts allowed');
  assert.equal(r.headers.get('x-powered-by'), null, 'the server does not announce itself');
});
test('Website', 'An unknown address shows the “not found” page', async (c) => {
  if (state.landingOn()) throw skip(state.LANDING);
  const r = await c.get('/this-page-does-not-exist-' + Date.now());
  assert.equal(r.status, 404); assert.match(r.text, /<html/i);
});
test('Website', 'robots.txt keeps search engines out of the CMS', async (c) => {
  const r = await c.get('/robots.txt');
  assert.equal(r.status, 200); assert.match(r.text, /Disallow: \/admin/);
});
test('Website', 'Pages are compressed', async (c) => {
  // the home page itself: on a site with more languages "/" is only a redirect to it (no body to compress)
  const r = await c.get(require('../../core/i18n').homeHref(), { headers: { 'Accept-Encoding': 'gzip, br' } });
  if (!/gzip|br|deflate/.test(r.headers.get('content-encoding') || '')) throw warn('Pages are sent uncompressed');
});
test('Website', 'Styles and scripts of the theme load and are cached', async (c) => {
  const r = await c.get(home());
  const assets = [...new Set([...tags(r.text, 'link').filter((a) => /stylesheet|icon|preload/i.test(a.rel || '')).map((a) => a.href), ...tags(r.text, 'script').map((a) => a.src)].filter((u) => u && u.startsWith('/') && !u.startsWith('//')))];
  const bad = []; let uncached = 0;
  for (const a of assets.slice(0, 40)) { const x = await c.get(a); if (x.status >= 400) bad.push(`${a} (${x.status})`); if (!/max-age=[1-9]/.test(x.headers.get('cache-control') || '')) uncached++; }
  assert.deepEqual(bad, [], bad.join(', '));
  if (uncached && require('../../core/config').PRODUCTION) throw warn(`${uncached} file(s) without caching`);
  return `${assets.length} files`;
});
test('Website', 'The favicon loads', async (c) => {
  const r = await c.get('/favicon.ico');
  assert.ok(r.status < 400 || r.status === 404, `status ${r.status}`);
  if (r.status === 404) throw warn('No favicon');
});
test('Website', 'Every language has its own home page', async (c) => {
  const i18n = require('../../core/i18n');
  if (!i18n.multi()) throw skip('The site has one language');
  const bad = [];
  for (const l of i18n.languages()) { const x = await c.get(i18n.homeHref(l)); if (x.status !== 200 || !langOf(x.text).startsWith(l)) bad.push(l); }
  assert.deepEqual(bad, [], bad.join(', '));
  return i18n.languages().join(', ');
});
test('Website', 'Images on pages have alternative text', async (c) => {
  let n = 0; const bad = [];
  for (const p of pathsOf()) { const x = await c.get(p); for (const a of tags(x.text, 'img')) { n++; if (!('alt' in a)) bad.push(p); } }
  if (bad.length) throw warn(`${bad.length} image(s) without alt text on ${[...new Set(bad)].slice(0, 5).join(', ')}`);
  return `${n} images`;
});

// ===================== CMS and sign-in =====================
test('CMS', 'The CMS opens and is never cached', async (c) => {
  const r = await c.get('/admin/');
  assert.equal(r.status, 200); assert.match(r.headers.get('cache-control') || '', /no-store/);
});
test('CMS', 'The CMS scripts and translations load', async (c) => {
  const r = await c.get('/admin/');
  const scripts = tags(r.text, 'script').map((a) => a.src).filter((u) => u && u.startsWith('/'));
  const bad = [];
  for (const s of scripts) { const x = await c.get(s); if (x.status !== 200) bad.push(`${s} (${x.status})`); }
  assert.deepEqual(bad, [], bad.join(', '));
  assert.match((await c.get('/admin/i18n.js')).text, /HEMWEB_I18N/);
  return `${scripts.length} scripts`;
});
test('CMS', 'The admin API refuses visitors who are not signed in', async (c) => {
  for (const p of ['/admin/api/pages', '/admin/api/users', '/admin/api/settings', '/admin/api/shop/orders', '/admin/api/security/report', '/admin/api/updates']) {
    const r = await c.get(p);
    assert.ok([401, 404].includes(r.status), `${p}: ${r.status}`);
  }
});
test('CMS', 'Requests from other sites are blocked', async (c) => {
  const r = await c.get('/admin/api/auth/logout', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
});
test('CMS', 'Sign-in refuses a password that was not hashed in the browser', async (c) => {
  const r = await c.get('/admin/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: c.base }, body: JSON.stringify({ email: 'nobody@example.invalid', password: 'plain' }) });
  assert.ok(r.status >= 400 && r.status < 500, `status ${r.status}`);
  tidy();
});
test('CMS', 'Signing in gives a secure session cookie', async (c) => {
  await withUser(c, 'Editor', async ({ setCookie }) => {
    assert.match(setCookie, /HttpOnly/i); assert.match(setCookie, /SameSite=Strict/i);
    if (require('../../core/security').SECURE) assert.match(setCookie, /Secure/i);
  });
});
test('CMS', 'Changes need the CSRF token of the session', async (c) => {
  await withUser(c, 'Editor', async ({ as, cookie }) => {
    const r = await c.get('/admin/api/pages', { method: 'POST', headers: { Cookie: cookie, Origin: c.base, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: MARK }) });
    assert.equal(r.status, 403, `without token: ${r.status}`);
    assert.equal((await as('/admin/api/pages')).status, 200);
  });
});
test('CMS', 'A session from another browser is refused', async (c) => {
  await withUser(c, 'Editor', async ({ cookie }) => {
    const r = await c.get('/admin/api/pages', { headers: { Cookie: cookie, 'User-Agent': 'Another browser/1.0' } });
    assert.equal(r.status, 401);
  });
});
test('CMS', 'Roles: an editor cannot manage users, settings or the shop', async (c) => {
  await withUser(c, 'Editor', async ({ as }) => {
    for (const p of ['/admin/api/users', '/admin/api/mail/settings', '/admin/api/shop/settings', '/admin/api/security/report', '/admin/api/updates', '/admin/api/system']) {
      const r = await as(p);
      assert.ok([403, 404].includes(r.status), `${p}: ${r.status}`);
    }
    assert.equal((await as('/admin/api/pages')).status, 200, 'but may see pages');
  });
});
test('CMS', 'Signing out ends the session', async (c) => {
  await withUser(c, 'Editor', async ({ as }) => {
    assert.equal((await as('/admin/api/auth/logout', { method: 'POST', body: '{}' })).status, 200);
    assert.equal((await as('/admin/api/pages')).status, 401);
  });
});
test('CMS', 'Live editing (websocket server) answers', async (c) => {
  const r = await c.get('/socket.io/?EIO=4&transport=polling', { headers: { Origin: c.base } });
  assert.ok(r.status === 200 || r.status === 403, `status ${r.status}`);
});

// ===================== Pages =====================
test('Pages', 'A page: create, edit, publish, discard, unpublish, delete', async (c) => {
  const title = `${MARK} ${Date.now()}`;
  const p = (await c.api('POST', '/pages', { title })).json.page;
  assert.ok(p && p.id);
  try {
    assert.equal((await c.get(p.path)).status, 404, 'a new page is a draft');
    let r = await c.api('PUT', `/pages/${p.id}/draft`, { blocks: [{ type: 'richtext', data: { html: '<p>First version</p>' } }], force: true });
    assert.equal(r.status, 200);
    assert.equal((await c.api('POST', `/pages/${p.id}/publish`, {})).status, 200);
    let v = await c.get(p.path);
    assert.equal(v.status, 200); assert.match(v.text, /First version/);
    await c.api('PUT', `/pages/${p.id}/draft`, { blocks: [{ type: 'richtext', data: { html: '<p>Second version</p>' } }], force: true });
    assert.match((await c.get(p.path)).text, /First version/, 'visitors see the published version until it is published again');
    assert.equal((await c.api('POST', `/pages/${p.id}/discard`, {})).status, 200);
    const back = (await c.api('GET', `/pages/${p.id}`)).json.page;
    assert.match(JSON.stringify(back.draft), /First version/); assert.equal(back.has_changes, false);
    assert.ok((await c.api('GET', `/pages/${p.id}/revisions`)).json.revisions.length >= 1, 'a revision was kept');
    assert.equal((await c.api('POST', `/pages/${p.id}/unpublish`, {})).status, 200);
    assert.equal((await c.get(p.path)).status, 404);
  } finally {
    await c.api('DELETE', `/pages/${p.id}`);
    tidy();
  }
  assert.equal((await c.api('GET', `/pages/${p.id}`)).status, 404);
});
test('Pages', 'Subpages, duplicates and address clashes', async (c) => {
  const title = `${MARK} ${Date.now()}`;
  const parent = (await c.api('POST', '/pages', { title })).json.page;
  const made = [parent.id];
  try {
    const child = (await c.api('POST', '/pages', { title: 'Child', parent_id: parent.id })).json.page;
    made.push(child.id);
    assert.equal(child.path, parent.path + '/child');
    const clash = await c.api('POST', '/pages', { title: 'Child', parent_id: parent.id, slug: 'child' });
    if (clash.status < 400) made.push(clash.json.page.id);
    assert.ok(clash.status >= 400 || clash.json.page.path !== child.path, 'two pages never share an address');
    const dup = await c.api('POST', `/pages/${parent.id}/duplicate`, {});
    assert.ok(dup.status < 300); made.push(dup.json.page.id);
    assert.notEqual(dup.json.page.path, parent.path);
  } finally {
    for (const id of made.reverse()) await c.api('DELETE', `/pages/${id}`);
    tidy();
  }
});
test('Pages', 'Script in page content never reaches visitors', async (c) => {
  const p = (await c.api('POST', '/pages', { title: `${MARK} ${Date.now()}` })).json.page;
  try {
    await c.api('PUT', `/pages/${p.id}/draft`, { blocks: [{ type: 'richtext', data: { html: '<p>ok<script>alert(1)</script><img src=x onerror=alert(1)></p>' } }], force: true });
    await c.api('POST', `/pages/${p.id}/publish`, {});
    const v = await c.get(p.path);
    assert.doesNotMatch(v.text, /alert\(1\)/);
  } finally { await c.api('DELETE', `/pages/${p.id}`); tidy(); }
});
test('Pages', 'A fixed block: create, publish, delete', async (c) => {
  const r = await c.api('POST', '/fixed', { name: `${MARK} ${Date.now()}`, type: 'richtext' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const key = r.json.fixed.key;
  try {
    assert.equal((await c.api('POST', `/fixed/${encodeURIComponent(key)}/publish`, {})).status, 200);
    assert.equal((await c.api('GET', `/fixed/${encodeURIComponent(key)}`)).status, 200);
  } finally { await c.api('DELETE', `/fixed/${encodeURIComponent(key)}`); tidy(); }
  assert.equal((await c.api('GET', `/fixed/${encodeURIComponent(key)}`)).status, 404);
});
test('Pages', 'Menus can be read', async (c) => {
  const r = await c.api('GET', '/nav');
  assert.equal(r.status, 200); assert.ok(Array.isArray(r.json.menus) && r.json.menus.length);
  return r.json.menus.map((m) => `${m.key} (${m.items.length})`).join(', ');
});

// ===================== Media =====================
test('Media', 'An image: upload, serve, refuse other files, delete', async (c) => {
  if (state.notSetUp()) throw skip(state.NOT_SET_UP);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b30000000049454e44ae426082', 'hex');
  const fd = new FormData();
  fd.append('files', new Blob([png], { type: 'image/png' }), 'cms-self-test.png');
  fd.append('files', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'fake.png');
  const r = await c.get('/admin/api/media', { method: 'POST', headers: c.internal, body: fd });
  const j = JSON.parse(r.text);
  assert.equal(r.status, 201, r.text); assert.equal(j.saved.length, 1); assert.equal(j.rejected.length, 1, 'a file that is not an image is refused');
  try {
    const f = await c.get(j.saved[0].url);
    assert.equal(f.status, 200);
    const webp = require('../media/images').available() && require('../media/images').settings().webp;
    assert.match(f.headers.get('content-type') || '', webp ? /image\/webp/ : /image\/png/, webp ? 'the upload was converted to WebP' : '');
    assert.equal(f.headers.get('x-content-type-options'), 'nosniff');
  } finally { await c.api('DELETE', '/media/' + j.saved[0].id); }
  assert.equal((await c.get(j.saved[0].url)).status, 404, 'the file is removed');
});

test('Media', 'A video: upload, stream in parts, thumbnail, delete', async (c) => {
  if (state.notSetUp()) throw skip(state.NOT_SET_UP);
  // the start of an MP4 file (what the server checks) and some data after it
  const head = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom\0\0\x02\0isomavc1', 'binary')]);
  const film = Buffer.concat([head, require('crypto').randomBytes(64 * 1024)]);
  const fd = new FormData();
  fd.append('duration', '12.5'); fd.append('width', '1280'); fd.append('height', '720');
  fd.append('file', new Blob([film], { type: 'video/mp4' }), 'cms-self-test.mp4');
  const r = await c.get('/admin/api/media/av', { method: 'POST', headers: c.internal, body: fd });
  const j = JSON.parse(r.text);
  assert.equal(r.status, 201, r.text); assert.equal(j.saved.kind, 'video'); assert.equal(j.saved.duration, 12.5);
  let poster = null;
  try {
    const part = await c.get(j.saved.url, { headers: { Range: 'bytes=0-99' } });
    assert.equal(part.status, 206, 'browsers can stream and skip ahead (Range requests)');
    assert.match(part.headers.get('content-type') || '', /video\/mp4/);
    if (require('../media/images').available()) {
      const frame = await require('sharp')({ create: { width: 64, height: 36, channels: 3, background: { r: 40, g: 90, b: 160 } } }).jpeg().toBuffer();
      const pf = new FormData(); pf.append('file', new Blob([frame], { type: 'image/jpeg' }), 'frame.jpg');
      const p = await c.get('/admin/api/media/' + j.saved.id + '/poster', { method: 'POST', headers: c.internal, body: pf });
      assert.equal(p.status, 200, p.text);
      poster = JSON.parse(p.text).poster;
      assert.equal((await c.get(poster)).status, 200, 'the thumbnail is served');
    }
    const fake = new FormData(); fake.append('file', new Blob(['<script>alert(1)</script>'], { type: 'video/mp4' }), 'fake.mp4');
    assert.equal((await c.get('/admin/api/media/av', { method: 'POST', headers: c.internal, body: fake })).status, 400, 'a file that is not a video is refused');
  } finally { await c.api('DELETE', '/media/' + j.saved.id); }
  assert.equal((await c.get(j.saved.url)).status, 404, 'the video is removed');
  if (poster) assert.equal((await c.get(poster)).status, 404, 'its thumbnail too');
});

test('Media', 'Uploads become WebP: small photos enlarged, large ones scaled down, the original kept', async (c) => {
  if (state.notSetUp()) throw skip(state.NOT_SET_UP);
  const images = require('../media/images');
  if (!images.available()) throw warn('Image processing is not available on this server (the sharp package could not be loaded): images are stored as uploaded');
  const s = images.settings(), sharp = require('sharp');
  const photo = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 120, b: 40 } } })
    .composite([{ input: Buffer.from(`<svg width="${w}" height="${h}"><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 3}" fill="#246"/></svg>`) }]).jpeg({ quality: 90 }).toBuffer();
  const small = await photo(300, 200), big = await photo(Math.min(8000, s.max + 600), Math.round(Math.min(8000, s.max + 600) / 2));
  const fd = new FormData();
  fd.append('files', new Blob([small], { type: 'image/jpeg' }), 'cms-self-test-small.jpg');
  fd.append('files', new Blob([big], { type: 'image/jpeg' }), 'cms-self-test-large.jpg');
  const r = await c.get('/admin/api/media', { method: 'POST', headers: c.internal, body: fd });
  const j = JSON.parse(r.text);
  assert.equal(r.status, 201, r.text);
  try {
    const [a, b] = j.saved;
    const [ew, eh, act] = images.plan(300, 200, s, false);
    assert.equal(a.width, ew, 'width of the small photo'); assert.equal(a.height, eh);
    assert.equal(a.processed, act || (s.webp ? 'converted' : 'kept'));
    assert.equal(Math.max(b.width, b.height), s.max, 'the large photo is scaled down to ' + s.max + ' px');
    if (s.webp) for (const m of [a, b]) { assert.equal(m.mime, 'image/webp'); assert.match(m.filename, /\.webp$/); }
    const meta = await sharp(Buffer.from(await (await fetch(c.base + b.url)).arrayBuffer())).metadata();
    assert.equal(meta.width, b.width, 'the served file has the recorded size'); assert.ok(!meta.exif, 'no photo metadata (EXIF) in the public file');
    if (s.keep_original) {
      const o = await c.get('/admin/api/media/' + b.id + '/original', { headers: c.internal });
      assert.equal(o.status, 200, 'the original can be downloaded'); assert.match(o.headers.get('content-type') || '', /image\/jpeg/);
      assert.equal((await c.get('/admin/api/media/' + b.id + '/original')).status, 401, 'only for signed-in users');
    }
    return `${a.width}×${a.height} (${a.processed}), ${b.width}×${b.height} (${b.processed}); ${Math.round(big.length / 1024)} KB → ${Math.round(b.size / 1024)} KB`;
  } finally {
    for (const m of j.saved) await c.api('DELETE', '/media/' + m.id);
  }
});

// ===================== Forms =====================
test('Forms', 'Forms on the site have spam protection and refuse too fast submissions', async (c) => {
  if (!on('forms')) throw skip('The forms module is off');
  const found = new Map();
  for (const p of pathsOf()) {
    const x = await c.get(p);
    for (const f of formsOf(x.text)) if (!found.has(f.key)) found.set(f.key, { page: p, ...f });
  }
  if (!found.size) throw skip('No page shows a form');
  for (const [key, f] of found) {
    assert.ok(f.trap, `${key} on ${f.page}: no spam trap`);
    assert.ok(f.token, `${key} on ${f.page}: no time stamp`);
    const r = await c.get('/forms/' + key, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ _t: f.token }) });
    assert.equal(r.status, 400, `${key}: status ${r.status}`);
  }
  return [...found].map(([k, f]) => `${k} (${f.page})`).join(', ');
});
test('Forms', 'A form: build, show, receive a message, export, delete', async (c) => {
  if (state.notSetUp()) throw skip(state.NOT_SET_UP);
  if (!on('forms')) throw skip('The forms module is off');
  const name = `${MARK} ${Date.now()}`;
  const made = await c.api('POST', '/forms', { name });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  const form = made.json.form;
  await c.api('PUT', `/forms/${form.id}`, { settings: { ...form.settings, notify: false, confirm: false, store: true } });
  const p = (await c.api('POST', '/pages', { title: name })).json.page;
  try {
    await c.api('PUT', `/pages/${p.id}/draft`, { blocks: [{ type: 'form', data: { form: form.key } }], force: true });
    await c.api('POST', `/pages/${p.id}/publish`, {});
    const html = (await c.get(p.path)).text;
    const tok = (formsOf(html).find((f) => f.key === form.key) || {}).token;
    assert.ok(tok, 'the form is on the page');
    const [fName, fEmail] = form.fields.map((f) => f.name);
    const send = (body) => c.get('/forms/' + form.key, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', Origin: c.base, Referer: c.base + p.path }, body: JSON.stringify(body) });
    let r = await send({ _t: tok, [fName]: 'Too fast', [fEmail]: 'self-test@example.invalid' });
    assert.equal(r.status, 400, 'sent right after opening the page: refused');
    await new Promise((x) => setTimeout(x, 2700));
    r = await send({ _t: tok, [fName]: '', [fEmail]: 'not-an-address' });
    assert.equal(r.status, 400); assert.ok((JSON.parse(r.text).fields || {})[fEmail], r.text);
    r = await send({ _t: tok, [fName]: 'Self test', [fEmail]: 'self-test@example.invalid' });
    assert.equal(r.status, 200, r.text);
    const subs = (await c.api('GET', `/forms/${form.id}/submissions`)).json;
    const list = subs.submissions || subs.items || subs;
    assert.equal(list.length, 1); assert.match(JSON.stringify(list[0]), /self-test@example\.invalid/);
    const csv = await c.get(`/admin/api/forms/${form.id}/export.csv`, { headers: c.internal });
    assert.equal(csv.status, 200); assert.match(csv.text, /self-test@example\.invalid/);
  } finally {
    await c.api('DELETE', `/pages/${p.id}`);
    await c.api('DELETE', `/forms/${form.id}`);
    tidy();
  }
});

// ===================== Shop =====================
test('Shop', 'The shop, product pages and cart page open', async (c) => {
  if (!on('shop')) throw skip('The shop module is off');
  const p = db().prepare('SELECT slug FROM products WHERE active = 1 ORDER BY id LIMIT 1').get();
  if (!p) throw skip('No products');
  const r = await c.get('/product/' + p.slug);
  assert.equal(r.status, 200, `/product/${p.slug}: ${r.status}`);
  assert.ok((await c.get('/cart')).status < 400);
  assert.equal((await c.get('/product/does-not-exist-' + Date.now())).status, 404);
});
test('Shop', 'The cart is priced by the server, whatever the browser sends', async (c) => {
  if (!on('shop')) throw skip('The shop module is off');
  const p = db().prepare('SELECT id, price_cents FROM products WHERE active = 1 AND (stock IS NULL OR stock > 1) ORDER BY id LIMIT 1').get();
  if (!p) throw skip('No product in stock');
  const r = await c.get('/shop-api/cart', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: c.base }, body: JSON.stringify({ items: [{ id: p.id, qty: 2, price_cents: 1 }] }) });
  assert.equal(r.status, 200, r.text);
  const cart = JSON.parse(r.text);
  assert.equal(cart.subtotal_cents, p.price_cents * 2);
});
test('Shop', 'Orders can be listed', async (c) => {
  if (!on('shop')) throw skip('The shop module is off');
  const r = await c.api('GET', '/shop/orders');
  assert.equal(r.status, 200);
  return `${(r.json.orders || []).length} order(s)`;
});

// ===================== Mail, statistics, security, other modules =====================
test('Mail', 'Every email template opens in the preview', async (c) => {
  if (state.notSetUp()) throw skip(state.NOT_SET_UP);
  if (!on('mail')) throw skip('The mail module is off');
  const rows = db().prepare('SELECT id, key FROM mail_templates').all();
  const bad = [];
  for (const t of rows) { const r = await c.get(`/admin/mail-preview/${t.id}`, { headers: c.internal }); if (r.status !== 200 || !/<html/i.test(r.text)) bad.push(`${t.key} (${r.status})`); }
  assert.deepEqual(bad, [], bad.join(', '));
  return `${rows.length} templates`;
});
test('Mail', 'The mail server accepts a connection', async () => {
  const mail = require('../mail');
  const s = mail.settings();
  if (s.transport !== 'smtp') throw warn('No mail server set: emails are only stored in the mail log');
  await mail.transporter(s).verify();
  return `${s.host}:${s.port}`;
});
test('Mail', 'Recent emails were delivered', () => {
  const rows = db().prepare("SELECT status FROM mail_log WHERE created_at >= datetime('now', '-7 days')").all();
  const failed = rows.filter((r) => r.status === 'failed').length;
  if (failed) throw warn(`${failed} of ${rows.length} email(s) failed in the last 7 days (Mail → Mail log)`);
  return `${rows.length} email(s) in 7 days`;
});
test('Webmail', 'Every mailbox can be reached (incoming and outgoing mail)', async () => {
  if (!on('webmail')) throw skip('The webmail module is off');
  const rows = db().prepare('SELECT * FROM webmail_accounts').all();
  if (!rows.length) return 'No mailboxes set up';
  const imap = require('../webmail/imap'), bad = [];
  for (const a of rows) {
    try { await Promise.race([imap.check(a), new Promise((_, rej) => setTimeout(() => rej(new Error('no answer within 20 seconds')), 20e3).unref())]); }
    catch (e) { bad.push(`${a.email}: ${e.message}`); }
  }
  if (bad.length) throw warn(bad.join('; '));
  return `${rows.length} mailbox(es)`;
});
test('Webmail', 'A message is shown in a locked-down frame', async (c) => {
  if (!on('webmail')) throw skip('The webmail module is off');
  const r = await c.get('/admin/api/webmail/1/messages/1/body?folder=INBOX');
  assert.ok([401, 403].includes(r.status), 'not without signing in (' + r.status + ')');
  const M = require('../webmail/message');
  const page = M.bodyPage({ html: '<p onclick="x()">Hi<script>alert(1)</script><img src="https://t.example/p.gif"><form action="https://e.example"><input></form></p>', attachments: [] });
  assert.doesNotMatch(page.html, /<script|onclick|<form|<input/i); assert.equal(page.remote, true);
  const csp = M.bodyCsp(false);
  assert.match(csp, /default-src 'none'/); assert.match(csp, /sandbox/); assert.doesNotMatch(csp, /script-src|https:/);
  return 'scripts, forms and remote images blocked';
});
test('Statistics', 'The statistics report works', async (c) => {
  if (!on('analytics')) throw skip('The analytics module is off');
  const r = await c.api('GET', '/analytics/summary?days=7');
  assert.equal(r.status, 200); assert.equal(r.json.series.length, 7);
  assert.ok(Array.isArray(r.json.places) && Array.isArray(r.json.countries), 'the visitor map has its places and countries');
  return `${r.json.totals.visitors} visitor(s) in 7 days, from ${r.json.countries.length} countr${r.json.countries.length === 1 ? 'y' : 'ies'}`;
});
test('Statistics', 'The statistics script loads on pages', async (c) => {
  if (!on('analytics')) throw skip('The analytics module is off');
  const s = db().prepare("SELECT value FROM settings WHERE key = 'analytics'").get();
  const st = s ? JSON.parse(s.value) : {};
  if (st.builtin === false) throw skip('Built-in statistics are off');
  const r = await c.get(home());
  const src = tags(r.text, 'script').map((a) => a.src || '').find((u) => u.startsWith('/') && /analytics|hw/.test(u));
  if (!src) throw warn('No statistics script on the home page');
  assert.equal((await c.get(src)).status, 200);
});
test('Notifications', 'Notifications can be read', async (c) => {
  const r = await c.api('GET', '/notifications');
  assert.equal(r.status, 200); assert.ok(Array.isArray(r.json.items));
  return `${r.json.unread} unread`;
});
test('Security', 'The security report works', async (c) => {
  const r = await c.api('GET', '/security/report?days=7');
  assert.equal(r.status, 200); assert.ok(r.json.checks.length);
  const fails = r.json.checks.filter((x) => x.status === 'fail').map((x) => x.label);
  if (fails.length) throw warn(fails.join('; '));
});
test('Security', 'Packages were checked for vulnerabilities recently', () => {
  const a = require('../../core/db').getSetting('security_audit', null);
  if (!a) throw warn('Never checked: Security → Check packages now');
  const days = Math.floor((Date.now() - new Date(a.checked_at).getTime()) / 864e5);
  if (a.total) throw new Error(`${a.total} vulnerable package(s): Security → Fix vulnerabilities`);
  if (days > 3) throw warn(`Last check ${days} days ago`);
  return 'no known vulnerabilities';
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
test('Modules', 'Screens of modules open', async (c) => {
  if (state.notSetUp()) throw skip(state.NOT_SET_UP);
  const secs = require('../../core/modules').info().filter((m) => m.enabled).flatMap((m) => (m.admin || []).filter((a) => a.screen).map((a) => `/admin/screen/${m.id}${a.screen}`));
  if (!secs.length) throw skip('No module screens');
  const bad = [];
  for (const s of secs) { const r = await c.get(s, { headers: { ...c.internal, 'X-Hemweb-Screen': '1' } }); if (r.status >= 400) bad.push(`${s} (${r.status})`); }
  assert.deepEqual(bad, [], bad.join(', '));
});

// ===================== Server =====================
test('Server', 'Data folders can be written', () => {
  const config = require('../../core/config');
  for (const d of [config.DATA_DIR, config.BACKUP_DIR, config.UPLOAD_DIR]) {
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
test('Server', 'A recent backup of the database exists', () => {
  const config = require('../../core/config');
  const files = fs.existsSync(config.BACKUP_DIR) ? fs.readdirSync(config.BACKUP_DIR).filter((f) => f.endsWith('.sqlite')) : [];
  if (!files.length) throw warn('No backup yet (System → Create backup)');
  const last = Math.max(...files.map((f) => fs.statSync(path.join(config.BACKUP_DIR, f)).mtimeMs));
  const days = Math.floor((Date.now() - last) / 864e5);
  if (days > 7) throw warn(`Last backup ${days} days ago`);
  return days ? `${days} day(s) ago` : 'today';
});
test('Server', 'The public address and HTTPS are set', () => {
  const config = require('../../core/config');
  const url = (require('../../core/db').getSetting('site', {}) || {}).public_url || config.SITE_URL;
  if (!url) throw warn('No public address (Settings → Website)');
  if (!/^https:/.test(url)) throw (config.PRODUCTION ? new Error('The site does not use HTTPS: ' + url) : warn('No HTTPS: ' + url));
  return url;
});
test('Server', 'Runs in production mode', () => {
  if (!require('../../core/config').PRODUCTION) throw warn('NODE_ENV is not production');
});

module.exports = T;
