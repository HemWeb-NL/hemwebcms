'use strict';
// Unit tests: the CMS's own building blocks, run inside the running CMS. They only read; temporary files go to the
// system's temp folder and are removed.
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const T = [];
const test = (group, name, fn) => T.push({ group, name, fn });
const warn = (message) => Object.assign(new Error(message), { warn: true });
const skip = (message) => Object.assign(new Error(message), { skip: true });
const db = () => require('../../core/db');
const fakeReq = (p = '/') => ({ path: p, query: {}, headers: {}, user: null, protocol: 'http', get: () => '' });
const placeholders = (s) => (String(s).match(/\{\}/g) || []).length;
const vars = (s) => (String(s).match(/\{\{\s*[\w.]+\s*\}\}/g) || []).map((x) => x.replace(/\s/g, '')).sort().join(',');

// ===================== Security =====================
test('Security', 'HTML is escaped', () => {
  const { esc } = require('../../core/security');
  assert.equal(esc(`<script>"x" & 'y'</script>`), '&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;');
  assert.equal(esc(null), ''); assert.equal(esc(0), '0');
});
test('Security', 'Rich text loses scripts, styles, frames and event handlers', () => {
  const { sanitizeHtml } = require('../../core/security');
  const out = sanitizeHtml('<p onclick="x()" style="color:red">Hi<script>alert(1)</script><style>p{}</style><iframe src="x"></iframe><img src=x onerror=y><object></object></p>');
  assert.doesNotMatch(out, /script|onclick|onerror|<img|<iframe|<style|<object|style=/i);
  assert.match(out, /^<p>Hi/);
});
test('Security', 'Rich text links: only web, mail and phone; new windows get rel="noopener"', () => {
  const { sanitizeHtml } = require('../../core/security');
  assert.doesNotMatch(sanitizeHtml('<a href="javascript:alert(1)">a</a><a href="data:text/html,x">b</a><a href=" JaVaScRiPt:x">c</a>'), /href/);
  assert.match(sanitizeHtml('<a href="https://ok.nl" target="_blank">ok</a>'), /<a href="https:\/\/ok\.nl" target="_blank" rel="noopener">/);
  assert.match(sanitizeHtml('<a href="mailto:a@b.nl">m</a><a href="tel:+31">t</a><a href="/over">o</a><a href="#top">#</a>'), /mailto:.*tel:.*\/over.*#top/);
  assert.doesNotMatch(sanitizeHtml('<a href="x" target="_top">x</a>'), /target/);
});
test('Security', 'Rich text keeps the allowed formatting', () => {
  const { sanitizeHtml } = require('../../core/security');
  const ok = '<h2>T</h2><p><strong>b</strong> <em>i</em> <u>u</u> <s>s</s> <code>c</code></p><ul><li>a</li></ul><ol><li>b</li></ol><blockquote>q</blockquote>';
  assert.equal(sanitizeHtml(ok), ok);
  assert.equal(sanitizeHtml('<!-- note --><p>x</p>'), '<p>x</p>');
});
test('Security', 'Addresses in links can only be web, mail and phone addresses', () => {
  const { safeUrl } = require('../../core/security');
  assert.ok(safeUrl('javascript:alert(1)').startsWith('/'));
  assert.ok(safeUrl('data:text/html,x').startsWith('/'));
  for (const u of ['https://hemweb.nl', 'http://x.nl', '/over', '#top', 'mailto:a@b.nl', 'tel:+31612345678']) assert.equal(safeUrl(u), u);
  assert.equal(safeUrl(''), '');
});
test('Security', 'Uploaded SVG images lose scripts, event handlers and outside links', () => {
  const svg = require('../../core/svg');
  const r = svg.sanitize('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" onload="x()"><script>alert(1)</script><circle r="4" onclick="x()"/><a href="javascript:x"><rect/></a><foreignObject><p>x</p></foreignObject></svg>');
  assert.ok(r && r.svg, r && r.error);
  assert.doesNotMatch(r.svg, /script|onload|javascript|foreignObject/i); assert.match(r.svg, /circle/);
});
test('Security', 'SVG files with entities or DOCTYPE are refused', () => {
  const svg = require('../../core/svg');
  assert.ok(svg.sanitize('<!DOCTYPE svg [<!ENTITY x "y">]><svg viewBox="0 0 1 1">&x;</svg>').error);
  assert.ok(svg.sanitize('not an svg').error);
});
test('Security', 'Passwords are stored with scrypt and a salt, and verified', async () => {
  const s = require('../../core/security');
  const h = s.clientHash('Correct horse battery 9');
  const a = await s.hashPassword(h), b = await s.hashPassword(h);
  assert.match(a.pass_hash, /^scrypt\$/); assert.ok(!a.pass_hash.includes(h));
  assert.notEqual(a.pass_hash, b.pass_hash, 'every password gets its own salt');
  assert.equal(!!(await s.verifyPassword(h, a)), true);
  assert.equal(!!(await s.verifyPassword(s.clientHash('wrong password 1'), a)), false);
});
test('Security', 'Plain passwords are refused by the server (they are hashed in the browser)', async () => {
  const s = require('../../core/security');
  await assert.rejects(s.hashPassword('plain password'), /hashed client side/);
  assert.equal(s.isClientHash('plain'), false); assert.equal(s.isClientHash(s.clientHash('x')), true);
});
test('Security', 'Secrets are encrypted at rest (AES-256-GCM) and tampering is detected', () => {
  const s = require('../../core/security');
  const enc = s.encrypt('api-key-123');
  assert.ok(enc && !enc.includes('api-key-123')); assert.equal(s.decrypt(enc), 'api-key-123');
  assert.notEqual(s.encrypt('api-key-123'), enc, 'a new IV every time');
  const bad = enc.slice(0, -4) + (enc.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA');
  let out; try { out = s.decrypt(bad); } catch { out = null; }
  assert.notEqual(out, 'api-key-123');
});
test('Security', 'Permissions: everything, a whole group, or one permission', () => {
  const { can } = require('../../core/rbac');
  assert.equal(can({ permissions: ['*'] }, 'users.manage'), true);
  assert.equal(can({ permissions: ['pages.*'] }, 'pages.publish'), true);
  assert.equal(can({ permissions: ['pages.edit'] }, 'pages.publish'), false);
  assert.equal(can({ permissions: [] }, 'pages.edit'), false);
  assert.equal(can(null, 'pages.edit'), false);
});
test('Security', 'Requests from other sites are recognised', () => {
  const { sameOrigin } = require('../../core/security');
  const req = (h) => ({ headers: { host: 'site.nl', ...h } });
  assert.equal(sameOrigin(req({ origin: 'https://site.nl' })), true);
  assert.equal(sameOrigin(req({ origin: 'https://evil.example' })), false);
  assert.equal(sameOrigin(req({ origin: 'null' })), false);
  assert.equal(sameOrigin(req({ referer: 'https://evil.example/x' })), false);
  assert.equal(sameOrigin(req({ referer: 'https://site.nl/contact' })), true);
  assert.equal(sameOrigin(req({ origin: 'https://partner.nl' }), ['https://partner.nl']), true);
});
test('Security', 'Too many attempts are throttled', () => {
  const { throttle } = require('../../core/security');
  const key = 'unit-test:' + Date.now() + Math.random();
  let t;
  for (let i = 0; i < 3; i++) { t = throttle(key, 3); assert.equal(t.blocked, false); t.hit(); }
  assert.equal(throttle(key, 3).blocked, true);
});
test('Security', 'Session cookies are HttpOnly and SameSite=Strict', () => {
  const s = require('../../core/security');
  const c = s.cookieHeader('x'.repeat(43), 3600e3);
  assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Strict/); assert.match(c, /Path=\//);
  if (s.SECURE) assert.match(c, /^__Host-.*; Secure/);
});

// ===================== Content =====================
test('Content', 'Page addresses are made from titles', () => {
  const { slugify } = require('../pages');
  assert.equal(slugify('Über Café & Co'), 'uber-cafe-co');
  assert.equal(slugify('  Hello   World!! '), 'hello-world');
  assert.equal(slugify('ÀÉÎÕÜ ñ ç'), 'aeiou-n-c');
});
test('Content', 'Blocks are checked against their fields', () => {
  const blocks = require('../../core/blocks');
  const [b] = blocks.normalize([{ type: 'richtext', data: { html: '<p>Hi</p><script>x</script>', bogus: 1 } }]);
  assert.ok(b.id); assert.equal(b.data.html, '<p>Hi</p>'); assert.equal(b.data.bogus, undefined);
  assert.equal(blocks.normalize([{ type: 'no-such-block', data: {} }]).length, 0, 'unknown block types are dropped');
});
test('Content', 'Field types are normalised (numbers, checkboxes, links, lists)', () => {
  const { normData } = require('../../core/blocks');
  const d = normData([{ name: 'n', type: 'number' }, { name: 'c', type: 'checkbox' }, { name: 'l', type: 'link' }, { name: 'u', type: 'url' }, { name: 'list', type: 'list', fields: [{ name: 't', type: 'text' }] }],
    { n: 'abc', c: 'yes', l: { label: 'Go', url: 'javascript:x' }, u: 'javascript:alert(1)', list: [{ t: 'a', x: 1 }, null] });
  assert.equal(d.n, 0); assert.equal(d.c, true); assert.ok(d.l.url.startsWith('/')); assert.ok(d.u.startsWith('/'));
  assert.deepEqual(d.list, [{ t: 'a' }, { t: '' }]);
});
test('Content', 'Every block type renders with its default content', () => {
  const blocks = require('../../core/blocks');
  const ctx = { ...require('../../core/render').context(fakeReq(), { m: 'public' }), edit: true };
  const broken = [];
  for (const t of blocks.list()) {
    if (t.type === 'fixed') continue;
    const html = blocks.renderBlock({ id: 'unit', type: t.type, data: blocks.normData(t.fields || [], t.defaults || {}) }, ctx, 'unit');
    const m = /class="cms-error">([^<]*)/.exec(html);
    if (m) broken.push(`${t.type}: ${m[1]}`);
  }
  assert.deepEqual(broken, [], broken.join('; '));
  return `${blocks.list().length} block types`;
});
test('Content', 'Every block type renders when it is empty', () => {
  const blocks = require('../../core/blocks');
  const ctx = { ...require('../../core/render').context(fakeReq(), { m: 'public' }), edit: true };
  const broken = [];
  for (const t of blocks.list()) {
    if (t.type === 'fixed') continue;
    const html = blocks.renderBlock({ id: 'unit', type: t.type, data: blocks.normData(t.fields || [], {}) }, ctx, 'unit');
    const m = /class="cms-error">([^<]*)/.exec(html);
    if (m) broken.push(`${t.type}: ${m[1]}`);
  }
  assert.deepEqual(broken, [], broken.join('; '));
});
test('Content', 'Every block type has a label and valid fields', () => {
  const blocks = require('../../core/blocks');
  const TYPES = ['text', 'textarea', 'richtext', 'image', 'number', 'checkbox', 'checks', 'select', 'link', 'page', 'list', 'url', 'fixed', 'form', 'color', 'date', 'email', 'tel', 'products', 'category', 'media', 'html', 'video', 'audio', 'subtitles', 'youtube'];
  const bad = [];
  for (const t of blocks.list()) {
    if (!t.label) bad.push(`${t.type}: no label`);
    const walk = (fields, where) => (fields || []).forEach((f) => {
      if (!f.name) bad.push(`${where}: a field without a name`);
      if (f.type === 'select' && !(Array.isArray(f.options) && f.options.length)) bad.push(`${where}.${f.name}: a choice without options`);
      if (f.type === 'list') walk(f.fields, `${where}.${f.name}`);
      if (f.type && !TYPES.includes(f.type)) bad.push(`${where}.${f.name}: unknown field type ${f.type}`);
    });
    walk(t.fields, t.type);
  }
  if (bad.some((b) => /unknown field type/.test(b)) && !bad.some((b) => !/unknown field type/.test(b))) throw warn(bad.join('; '));
  assert.deepEqual(bad, [], bad.join('; '));
});
test('Content', 'Every published page renders', () => {
  const pages = require('../pages');
  const render = require('../../core/render');
  const blocks = require('../../core/blocks');
  const rows = db().get().prepare("SELECT id FROM pages WHERE status = 'published'").all();
  const broken = [];
  for (const r of rows) {
    const p = pages.load(r.id);
    try {
      const ctx = { ...render.context(fakeReq(p.path), { page: p, m: 'public' }), edit: true };
      const m = /class="cms-error">([^<]*)/.exec(blocks.renderList(p.published || [], ctx, 'page:' + p.id));
      if (m) broken.push(`${p.path}: ${m[1]}`);
    } catch (e) { broken.push(`${p.path}: ${e.message}`); }
  }
  assert.deepEqual(broken, [], broken.join('; '));
  return `${rows.length} pages`;
});
test('Content', 'Every page draft renders', () => {
  const pages = require('../pages');
  const render = require('../../core/render');
  const blocks = require('../../core/blocks');
  const rows = db().get().prepare('SELECT id FROM pages').all();
  const broken = [];
  for (const r of rows) {
    const p = pages.load(r.id);
    try {
      const ctx = { ...render.context(fakeReq(p.path), { page: p, m: 'public' }), edit: true };
      const m = /class="cms-error">([^<]*)/.exec(blocks.renderList(p.draft || [], ctx, 'page:' + p.id));
      if (m) broken.push(`${p.path}: ${m[1]}`);
    } catch (e) { broken.push(`${p.path}: ${e.message}`); }
  }
  assert.deepEqual(broken, [], broken.join('; '));
  return `${rows.length} pages`;
});
test('Content', 'Every fixed block renders', () => {
  const render = require('../../core/render');
  const blocks = require('../../core/blocks');
  const rows = db().get().prepare('SELECT key, draft, published FROM fixed_blocks').all();
  const broken = [];
  const ctx = { ...render.context(fakeReq(), { m: 'public' }), edit: true };
  for (const r of rows) for (const v of ['draft', 'published']) {
    let list; try { list = JSON.parse(r[v] || '[]') || []; } catch { broken.push(`${r.key}: unreadable ${v}`); continue; }
    const m = /class="cms-error">([^<]*)/.exec(blocks.renderList(list, ctx, 'fixed:' + r.key));
    if (m) broken.push(`${r.key} (${v}): ${m[1]}`);
  }
  assert.deepEqual(broken, [], broken.join('; '));
  return `${rows.length} fixed blocks`;
});
test('Content', 'Page addresses are unique per language and every parent exists', () => {
  const pages = require('../pages');
  const rows = db().get().prepare('SELECT id, parent_id, lang FROM pages').all();
  const ids = new Set(rows.map((r) => r.id)), seen = new Map(), bad = [];
  for (const r of rows) {
    if (r.parent_id && !ids.has(r.parent_id)) bad.push(`page ${r.id}: parent ${r.parent_id} is gone`);
    const key = (r.lang || '') + ' ' + pages.pathOf(r.id);
    if (seen.has(key)) bad.push(`${key} is used by pages ${seen.get(key)} and ${r.id}`); else seen.set(key, r.id);
  }
  assert.deepEqual(bad, [], bad.join('; '));
});
test('Content', 'No page is its own (grand)parent', () => {
  const rows = db().get().prepare('SELECT id, parent_id FROM pages').all();
  const parent = new Map(rows.map((r) => [r.id, r.parent_id]));
  const loops = [];
  for (const r of rows) { const seen = new Set([r.id]); let p = parent.get(r.id); while (p) { if (seen.has(p)) { loops.push(r.id); break; } seen.add(p); p = parent.get(p); } }
  assert.deepEqual(loops, [], 'pages in a loop: ' + loops.join(', '));
});
test('Content', 'The home page exists and is published', () => {
  const st = require('./site-state');
  if (st.notSetUp()) throw st.skip(st.NOT_SET_UP);
  const site = db().getSetting('site', {}) || {};
  const i18n = require('../../core/i18n');
  const ids = [...i18n.homeIds()];
  assert.ok(ids.length || site.home_page_id, 'no home page chosen');
  const bad = ids.filter((id) => { const p = db().get().prepare('SELECT status FROM pages WHERE id = ?').get(id); return !p || p.status !== 'published'; });
  assert.deepEqual(bad, [], 'home page not published: ' + bad.join(', '));
});
test('Content', 'Translations point to pages in another language', () => {
  const rows = db().get().prepare('SELECT id, lang, translation_of FROM pages WHERE translation_of IS NOT NULL').all();
  const bad = rows.filter((r) => { const o = db().get().prepare('SELECT lang FROM pages WHERE id = ?').get(r.translation_of); return !o || o.lang === r.lang; }).map((r) => r.id);
  assert.deepEqual(bad, [], 'pages with a broken translation link: ' + bad.join(', '));
  return `${rows.length} translations`;
});
test('Content', 'Menus link to existing pages or valid addresses', () => {
  const { safeUrl } = require('../../core/security');
  const rows = db().get().prepare('SELECT n.menu, n.label, n.page_id, n.url, p.status FROM nav_items n LEFT JOIN pages p ON p.id = n.page_id').all();
  if (!rows.length) throw skip('The menus are empty');
  const bad = rows.filter((r) => (!r.page_id && (!r.url || safeUrl(r.url) !== r.url))).map((r) => `${r.menu}: "${r.label}" has no valid address`);
  const hidden = rows.filter((r) => r.page_id && r.status !== 'published').map((r) => `${r.menu}: "${r.label}"`);
  assert.deepEqual(bad, [], bad.join('; '));
  if (hidden.length) throw warn('menu items to pages that are not published: ' + hidden.join(', '));
  return `${rows.length} menu items`;
});
test('Content', 'Revisions belong to existing pages and blocks', () => {
  const n = db().get().prepare("SELECT COUNT(*) n FROM revisions r WHERE r.entity = 'page' AND NOT EXISTS (SELECT 1 FROM pages p WHERE p.id = r.entity_id)").get().n;
  if (n) throw warn(`${n} revision(s) of deleted pages`);
  return `${db().get().prepare('SELECT COUNT(*) n FROM revisions').get().n} revisions`;
});
test('Content', 'Uploaded files in the media library exist on disk', () => {
  const config = require('../../core/config');
  const rows = db().get().prepare('SELECT filename, original FROM media').all();
  const missing = rows.filter((m) => !fs.existsSync(path.join(config.UPLOAD_DIR, m.filename))).map((m) => m.original || m.filename);
  if (missing.length) throw warn(`${missing.length} file(s) missing: ${missing.slice(0, 5).join(', ')}`);
  return `${rows.length} files`;
});

test('Media', 'Image processing (WebP, enlarging, scaling down) works', async () => {
  const images = require('../media/images');
  if (!images.available()) throw warn('The sharp package could not be loaded: images are stored as uploaded, not converted to WebP');
  const s = { ...images.DEFAULTS, min: 1600, factor: 2, max: 2560 };
  assert.deepEqual(images.plan(500, 250, s, false), [1000, 500, 'upscaled'], 'at most twice as large');
  assert.deepEqual(images.plan(1000, 500, s, false), [1600, 800, 'upscaled'], 'up to the minimum long edge');
  assert.deepEqual(images.plan(4000, 2000, s, false), [2560, 1280, 'downscaled']);
  assert.deepEqual(images.plan(2000, 1000, s, false), [2000, 1000, null], 'between the limits: same size');
  assert.deepEqual(images.plan(100, 50, s, true), [100, 50, null], 'animations are not enlarged');
  const sharp = require('sharp');
  const png = await sharp({ create: { width: 120, height: 80, channels: 4, background: { r: 10, g: 20, b: 200, alpha: 0.5 } } }).png().toBuffer();
  const r = await images.process(png, s);
  assert.equal(r.mime, 'image/webp'); assert.deepEqual([r.width, r.height, r.action], [240, 160, 'upscaled']);
  const m = await sharp(r.buffer).metadata();
  assert.deepEqual([m.format, m.width, m.height, m.hasAlpha], ['webp', 240, 160, true]);
  assert.equal(images.signature(Buffer.from('<?php echo 1; ?> padding')), null, 'not an image');
  return 'sharp ' + sharp.versions.sharp + ', libvips ' + sharp.versions.vips;
});
test('Media', 'Images are optimised (WebP, sized)', () => {
  const images = require('../media/images');
  const n = images.pending().length, s = images.settings();
  const notes = [];
  if (!s.webp) notes.push('converting to WebP is switched off');
  if (n) throw warn(`${n} image(s) from before are not optimised yet: Media → Optimise existing images` + (notes.length ? '; ' + notes.join('; ') : ''));
  if (notes.length) throw warn(notes.join('; '));
  const t = db().get().prepare("SELECT COUNT(*) n, SUM(CASE WHEN mime = 'image/webp' THEN 1 ELSE 0 END) w FROM media WHERE mime LIKE 'image/%' AND mime <> 'image/svg+xml'").get();
  return `${t.w || 0} of ${t.n} images are WebP`;
});
test('Media', 'Videos, music and subtitles are recognised by their content', () => {
  const av = require('../media/av');
  const box = (brand) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp' + brand + '\0\0\0\0isom', 'binary')]);
  const cases = [
    [box('isom'), 'video/mp4'], [box('qt  '), 'video/quicktime'], [box('M4A '), 'audio/mp4'],
    [Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]), 'video/webm'],
    [Buffer.from('ID3\x04\0\0\0\0\0\0', 'binary'), 'audio/mpeg'], [Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'binary'), 'audio/wav'],
    [Buffer.from('fLaC\0\0\0\x22', 'binary'), 'audio/flac'], [Buffer.from('WEBVTT\n\n'), 'text/vtt'],
  ];
  for (const [head, mime] of cases) assert.equal((av.detect(Buffer.concat([head, Buffer.alloc(32)])) || {}).mime, mime, mime);
  assert.equal(av.detect(Buffer.from('<html><script>alert(1)</script>')), null, 'a web page is not a video');
  assert.equal(av.detect(box('heic')), null, 'a HEIC photo is not a video');
  assert.equal(av.detect(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0xa3, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x88, 0x6d, 0x61, 0x74, 0x72, 0x6f, 0x73, 0x6b, 0x61])), null, 'mkv does not play in browsers');
  return `${cases.length} kinds of file`;
});
test('Media', 'YouTube addresses are read correctly', () => {
  const av = require('../media/av');
  const id = 'dQw4w9WgXcQ';
  for (const [u, start] of [[`https://www.youtube.com/watch?v=${id}&t=1m30s`, 90], [`https://youtu.be/${id}?t=42`, 42], [`https://youtube.com/shorts/${id}`, 0], [`https://www.youtube-nocookie.com/embed/${id}?start=5`, 5], [`https://m.youtube.com/watch?feature=share&v=${id}`, 0], [`https://www.youtube.com/live/${id}`, 0], [id, 0]]) {
    assert.deepEqual(av.youtube(u), { id, start }, u);
  }
  for (const u of [`https://evil.example/watch?v=${id}`, 'https://www.youtube.com/watch?v=short', 'https://vimeo.com/1234', '']) assert.equal(av.youtube(u), null, u || '(empty)');
});
test('Content', 'The video block loads YouTube only after a click and plays library files', () => {
  const blocks = require('../../core/blocks');
  const ctx = { ...require('../../core/render').context(fakeReq(), { m: 'public' }), edit: false };
  const yt = blocks.renderBlock({ id: 'u', type: 'video', data: blocks.normData(blocks.get('video').fields, { source: 'youtube', youtube: 'https://youtu.be/dQw4w9WgXcQ?t=10' }) }, ctx, 'u');
  assert.doesNotMatch(yt, /<iframe/, 'no YouTube frame before a click');
  assert.match(yt, /data-yt-src="https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?[^"]*start=10/);
  const up = blocks.renderBlock({ id: 'u', type: 'video', data: blocks.normData(blocks.get('video').fields, { source: 'upload', src: '/uploads/film.mp4', autoplay: true }) }, ctx, 'u');
  assert.match(up, /<video[^>]* autoplay muted/, 'autoplay is always without sound');
  const bad = blocks.renderBlock({ id: 'u', type: 'video', data: blocks.normData(blocks.get('video').fields, { source: 'upload', src: 'javascript:alert(1)' }) }, ctx, 'u');
  assert.doesNotMatch(bad, /javascript:/);
  const au = blocks.renderBlock({ id: 'u', type: 'audio', data: blocks.normData(blocks.get('audio').fields, { tracks: [{ src: '/uploads/a.mp3', title: 'A' }, { src: 'https://evil.example/x.mp3', title: 'B' }] }) }, ctx, 'u');
  assert.match(au, /<audio controls preload="none" src="\/uploads\/a\.mp3"/); assert.doesNotMatch(au, /evil\.example/);
});

// ===================== Languages =====================
test('Languages', 'Interface texts are translated (English → Dutch)', () => {
  const ui = require('../../core/ui-i18n');
  assert.equal(ui.t('nl', 'Pages'), 'Pagina’s');
  assert.equal(ui.tr('nl', '3 failed sign-in(s) in the last 24 hours'), '3 mislukte inlogpoging(en) in de afgelopen 24 uur');
  assert.equal(ui.t('en', 'Pages'), 'Pages');
});
test('Languages', 'Dutch texts keep every {} and {{variable}}', () => {
  const nl = require('../../core/ui-i18n').ui();
  const bad = Object.entries(nl).filter(([en, t]) => placeholders(en) !== placeholders(t) || vars(en) !== vars(t)).map(([en]) => en);
  assert.deepEqual(bad.slice(0, 10), [], `${bad.length} translation(s) lose a placeholder: ${bad.slice(0, 5).join(' | ')}`);
  return `${Object.keys(nl).length} texts`;
});
test('Languages', 'No Dutch text is empty', () => {
  const nl = require('../../core/ui-i18n').ui();
  const empty = Object.entries(nl).filter(([en, t]) => en.trim() && !String(t).trim()).map(([en]) => en);
  assert.deepEqual(empty, [], empty.slice(0, 5).join(' | '));
});
test('Languages', 'Site languages and home pages are consistent', () => {
  const i18n = require('../../core/i18n');
  const langs = i18n.languages();
  assert.ok(langs.length >= 1); assert.ok(langs.includes(i18n.defaultLang()));
  if (i18n.multi()) for (const l of langs) assert.ok(i18n.homeId(l), `no home page for ${l}`);
  return langs.join(', ');
});
test('Languages', 'Pages have a language the site uses', () => {
  const i18n = require('../../core/i18n');
  const langs = new Set(i18n.languages());
  const bad = db().get().prepare('SELECT id, lang FROM pages').all().filter((r) => r.lang && !langs.has(r.lang));
  if (bad.length) throw warn(`${bad.length} page(s) in a language that is switched off: ${[...new Set(bad.map((b) => b.lang))].join(', ')}`);
});

// ===================== Theme =====================
test('Theme', 'The active theme loads with its templates', () => {
  const t = require('../../core/themes').active();
  assert.ok(t && typeof t.layout === 'function'); assert.ok(t.templates && Object.keys(t.templates).length);
  return t.name || t.id;
});
test('Theme', 'Every installed theme loads', () => {
  const themes = require('../../core/themes');
  const list = themes.list();
  const bad = list.filter((x) => { const t = themes.load(x.id); return !t || typeof t.layout !== 'function'; }).map((x) => x.id);
  assert.deepEqual(bad, [], bad.join(', '));
  return list.map((x) => x.id).join(', ');
});
test('Theme', 'The theme renders a full page', () => {
  const render = require('../../core/render');
  const html = render.build(fakeReq('/unit-test'), { title: 'Unit test', html: '<p>unit</p>' });
  assert.match(html, /<!doctype html>/i); assert.match(html, /<title>[^<]*Unit test/); assert.match(html, /<p>unit<\/p>/);
  assert.match(html, /<html[^>]+lang=/); assert.match(html, /name="viewport"/);
});
test('Theme', 'Text is readable on the chosen colours (contrast 4.5:1)', () => {
  const presets = require('../../core/themes').active().presetsLib;
  if (!presets) throw skip('The theme has no colour presets');
  const site = db().getSetting('site', {}) || {};
  const p = presets.resolve(site.theme_preset || presets.DEFAULT, site.theme_custom);
  const bad = presets.checks(p).filter((c) => !c.ok);
  if (bad.length) throw warn(bad.map((c) => `${c.label} ${c.ratio}:1`).join(', '));
  return p.name || p.id;
});
test('Theme', 'Every colour preset of the theme is readable', () => {
  const t = require('../../core/themes').active();
  if (!t.presetsLib) throw skip('The theme has no colour presets');
  const bad = [];
  for (const p of t.presetsLib.PRESETS) { const fails = t.presetsLib.checks(p).filter((c) => !c.ok); if (fails.length) bad.push(`${p.id}: ${fails.map((c) => c.label).join(', ')}`); }
  if (bad.length) throw warn(bad.slice(0, 5).join('; '));
  return `${t.presetsLib.PRESETS.length} presets`;
});
test('Theme', 'The theme files exist', () => {
  const t = require('../../core/themes').active();
  if (!t.assetDir || !fs.existsSync(t.assetDir)) throw skip('The theme has no files');
  const files = fs.readdirSync(t.assetDir);
  assert.ok(files.some((f) => f.endsWith('.css')), 'no stylesheet');
  return `${files.length} files`;
});

// ===================== Mail =====================
test('Webmail', 'Messages are cleaned before they are shown', () => {
  const M = require('../webmail/message');
  const clean = M.cleanForDisplay('<html><head><meta http-equiv="refresh" content="0;url=https://e.example"><base href="https://e.example/"><style>p{color:red}</style></head><body onload="x()"><p onmouseover="x()">Hi</p><a href="javascript:alert(1)">a</a><a href=" vbscript:x">b</a><iframe src="https://e.example"></iframe><object data="x"></object><svg onload="x()"><script>alert(1)</script></svg><img src="cid:a1" onerror="x()"></body></html>');
  assert.doesNotMatch(clean.html, /onload|onmouseover|onerror|javascript:|vbscript:|<iframe|<object|<svg|<script|<meta|<base|<body|<html/i);
  assert.match(clean.css, /p\{color:red\}/); assert.match(clean.html, /<p>Hi<\/p>/);
  const plain = M.bodyPage({ text: 'Zie https://example.com/a?b=1 <script>' , attachments: [] }).html;
  assert.match(plain, /<a href="https:\/\/example\.com\/a\?b=1">/); assert.doesNotMatch(plain, /<script>/);
  const editable = M.editable({ html: '<table><tr><td>Taart</td><td>€ 12</td></tr></table><p onclick="x()">Groet</p>' });
  assert.doesNotMatch(editable, /<table|<td|onclick/); assert.match(editable, /Taart/);
  return 'scripts, frames, forms and event handlers removed';
});
test('Webmail', 'Addresses and folders are recognised', () => {
  const M = require('../webmail/message'), W = require('../webmail')._internals;
  assert.deepEqual(M.parseList('"de Vries, Sanne" <sanne@klant.nl>; piet@bakkerij.nl, '), [{ name: 'de Vries, Sanne', address: 'sanne@klant.nl' }, { name: '', address: 'piet@bakkerij.nl' }]);
  assert.equal(M.emailOk('jan@bakkerij.nl'), true); assert.equal(M.emailOk('jan@bakkerij'), false); assert.equal(M.emailOk('a b@c.nl'), false);
  const role = (name, specialUse) => W.roleOf({ path: name, name, specialUse });
  assert.equal(role('INBOX'), 'inbox'); assert.equal(role('Verzonden items'), 'sent'); assert.equal(role('Concepten'), 'drafts'); assert.equal(role('Prullenbak'), 'trash');
  assert.equal(role('Ongewenste e-mail'), 'junk'); assert.equal(role('Mijn map', '\\Archive'), 'archive'); assert.equal(role('Klanten'), '');
  assert.throws(() => W.clean({ email: 'x', imap_host: 'mail.example.com' }), /email address/);
  assert.throws(() => W.clean({ email: 'a@b.nl', imap_host: 'mail example' }), /server name/);
  return 'addresses, special folders and settings';
});
test('Webmail', 'Mailbox passwords are stored encrypted', () => {
  let rows; try { rows = db().get().prepare('SELECT email, imap_pass, smtp_pass FROM webmail_accounts').all(); } catch { throw skip('The webmail module is not installed'); }
  if (!rows.length) return 'No mailboxes';
  const security = require('../../core/security');
  for (const r of rows) for (const v of [r.imap_pass, r.smtp_pass].filter(Boolean)) {
    let plain = null; try { plain = security.decrypt(v); } catch { /* */ }
    assert.ok(plain !== null && plain !== v, `the password of ${r.email} can be read and is encrypted`);
  }
  return `${rows.length} mailbox(es)`;
});
test('Mail', 'Links in e-mails go to this copy of the site', () => {
  const config = require('../../core/config');
  const site = db().getSetting('site', {}) || {};
  const own = String(config.SITE_URL || '').replace(/\/$/, ''), stored = String(site.public_url || '').replace(/\/$/, '');
  if (!own && !stored) throw warn('No address for the site: set SITE_URL in .env, so links in e-mails (form messages, password resets, orders) work');
  if (own && stored && own !== stored) throw warn(`The address in the settings (${stored}) is not this copy's address (${own}, SITE_URL in .env). The database may come from the other copy (test or live): links in some e-mails and on the site can lead there`);
  return own || stored;
});
test('Mail', 'Every email template renders', () => {
  const mail = require('../mail');
  const rows = db().get().prepare('SELECT key FROM mail_templates').all();
  const broken = [];
  for (const r of rows) {
    const t = mail.loadTemplate('key', r.key);
    try { const html = mail.render(t.design, { site: { name: 'Test' }, ...t.sample }, { subject: t.subject }); assert.match(html, /<html/i); } catch (e) { broken.push(`${r.key}: ${e.message}`); }
  }
  assert.deepEqual(broken, [], broken.join('; '));
  return `${rows.length} templates`;
});
test('Mail', 'Template variables are escaped', () => {
  const mail = require('../mail');
  const out = mail.fill('Hello {{user.name}}', { user: { name: '<b>x</b>' } }, { html: true });
  assert.doesNotMatch(out, /<b>/);
});
test('Mail', 'Emails get a plain-text version', () => {
  const mail = require('../mail');
  const txt = mail.toText('<h1>Title</h1><p>Hello <a href="https://x.nl">link</a></p>');
  assert.match(txt, /Title/); assert.match(txt, /Hello/); assert.doesNotMatch(txt, /<p>/);
});
test('Mail', 'The system emails exist and are switched on', () => {
  const need = ['order_paid', 'order_admin', 'user_welcome', 'user_password_reset'];
  const rows = db().get().prepare('SELECT key, enabled FROM mail_templates').all();
  const missing = need.filter((k) => !rows.some((r) => r.key === k));
  assert.deepEqual(missing, [], 'missing: ' + missing.join(', '));
  const off = rows.filter((r) => need.includes(r.key) && !r.enabled).map((r) => r.key);
  if (off.length) throw warn('switched off: ' + off.join(', '));
});
test('Mail', 'A sender address is set', () => {
  const s = require('../mail').settings();
  if (s.transport !== 'smtp') throw warn('No mail server: emails are only kept in the mail log');
  assert.ok(s.from_email || s.user, 'no sender address');
  return s.from_email || s.user;
});

// ===================== Forms =====================
test('Forms', 'Every form has valid, unique fields', () => {
  const forms = require('../forms');
  const bad = [];
  for (const f of db().get().prepare('SELECT id FROM forms').all().map((r) => forms.load('id', r.id))) {
    if (!f.fields.length) bad.push(`${f.key}: no fields`);
    const names = f.fields.map((x) => x.name).filter(Boolean);
    if (new Set(names).size !== names.length) bad.push(`${f.key}: two fields with the same name`);
    const types = (forms.TYPES || []).map((t) => (Array.isArray(t) ? t[0] : t.type || t));
    for (const x of f.fields) if (!types.includes(x.type)) bad.push(`${f.key}.${x.name}: unknown type ${x.type}`);
    for (const x of f.fields) if (['select', 'radio', 'checkboxes'].includes(x.type) && !String(x.options || '').trim()) bad.push(`${f.key}.${x.name}: a choice without options`);
  }
  assert.deepEqual(bad, [], bad.join('; '));
});
test('Forms', 'Every form renders with spam protection', () => {
  const forms = require('../forms');
  const list = db().get().prepare('SELECT id FROM forms').all();
  if (!list.length) throw skip('No forms');
  for (const r of list) {
    const f = forms.load('id', r.id);
    const html = forms.renderForm(f, { lang: 'en', t: (x) => x, h: require('../../core/blocks').helpers });
    assert.match(html, new RegExp(`action="/forms/${f.key}"`)); assert.match(html, /name="_t"/); assert.match(html, /name="website_url"/);
  }
  return `${list.length} form(s)`;
});
test('Forms', 'The spam time stamp is signed and cannot be forged', () => {
  const forms = require('../forms');
  const t = forms.token();
  const age = forms.tokenAge(t);
  assert.ok(age >= 0 && age < 5000);
  assert.equal(forms.tokenAge(t.split('.')[0] + '.forged'), null);
  assert.equal(forms.tokenAge('1700000000000.x'), null);
  assert.equal(forms.tokenAge(''), null);
});
test('Forms', 'Required fields, e-mail addresses and choices are validated', () => {
  const forms = require('../forms');
  const form = { fields: forms.normFields([{ label: 'Name', type: 'text', required: true }, { label: 'Email', type: 'email', required: true }, { label: 'Kind', type: 'select', options: 'A\nB' }]) };
  const [n, e, k] = form.fields.map((f) => f.name);
  const bad = forms.validate(form, { [n]: '', [e]: 'nope', [k]: 'C' });
  const errors = bad.errors || bad[1] || bad;
  assert.ok(errors[n] && errors[e] && errors[k], JSON.stringify(bad));
  const good = forms.validate(form, { [n]: 'Sanne', [e]: 'sanne@example.org', [k]: 'A' });
  const gErrors = good.errors || good[1] || {};
  assert.deepEqual(Object.keys(gErrors), []);
});

// ===================== Shop =====================
test('Shop', 'Products have valid prices, VAT and stock', () => {
  if (!require('../../core/modules').isEnabled('shop')) throw skip('The shop module is off');
  const rows = db().get().prepare('SELECT id, name, slug, price_cents, vat_rate, stock FROM products').all();
  const bad = rows.filter((p) => p.price_cents < 0 || p.vat_rate < 0 || p.vat_rate > 30 || (p.stock !== null && p.stock < 0) || !p.slug).map((p) => p.name);
  assert.deepEqual(bad, [], bad.join(', '));
  return `${rows.length} products`;
});
test('Shop', 'Cart totals: prices, VAT and shipping are calculated on the server', () => {
  if (!require('../../core/modules').isEnabled('shop')) throw skip('The shop module is off');
  const shop = require('../shop');
  const p = db().get().prepare('SELECT * FROM products WHERE active = 1 AND (stock IS NULL OR stock >= 2) ORDER BY id LIMIT 1').get();
  if (!p) throw skip('No product in stock');
  const s = { ...shop.settings(), shipping_cents: 495, free_shipping_from_cents: 0, currency: 'EUR' };
  const c = shop.priceCart([{ id: p.id, qty: 2, price_cents: 1 }, { id: 999999999, qty: 1 }], s);
  assert.equal(c.lines.length, 1, 'unknown products are ignored');
  assert.equal(c.subtotal_cents, p.price_cents * 2, 'the price comes from the database, not the browser');
  assert.equal(c.total_cents, c.subtotal_cents + 495);
  assert.ok(c.vat_cents >= 0 && c.vat_cents < c.total_cents);
  const free = shop.priceCart([{ id: p.id, qty: 2 }], { ...s, free_shipping_from_cents: 1 });
  assert.equal(free.shipping_cents, 0);
});
test('Shop', 'Quantities are limited', () => {
  if (!require('../../core/modules').isEnabled('shop')) throw skip('The shop module is off');
  const shop = require('../shop');
  const p = db().get().prepare('SELECT * FROM products WHERE active = 1 AND stock IS NULL ORDER BY id LIMIT 1').get();
  if (!p) throw skip('No product without a stock limit');
  const c = shop.priceCart([{ id: p.id, qty: 5000 }, { id: p.id, qty: -3 }]);
  assert.equal(c.lines[0].qty, 99); assert.equal(c.lines[1].qty, 1);
});
test('Shop', 'Amounts are shown as money', () => {
  const { money } = require('../../core/blocks').helpers;
  assert.match(money(12345), /123,45/); assert.match(money(0), /0,00/);
});
test('Shop', 'A payment method is set up', () => {
  if (!require('../../core/modules').isEnabled('shop')) throw skip('The shop module is off');
  const s = require('../shop').settings(), pay = require('../shop/payments');
  const on = pay.available(s);
  if (!on.length) throw warn('No payment method is set up for ' + s.mode + ' mode: customers cannot pay yet (Shop settings → Payment methods)');
  if (s.mode !== 'live') throw warn(`The shop is in test mode: payments are not real (${on.map((p) => p.id).join(', ')})`);
  return on.map((p) => p.id).join(', ');
});

// ===================== Database =====================
test('Database', 'The database file is intact', () => {
  const r = db().get().prepare('PRAGMA quick_check').all();
  assert.equal(r[0] && Object.values(r[0])[0], 'ok');
});
test('Database', 'No broken references between records', () => {
  const r = db().get().prepare('PRAGMA foreign_key_check').all();
  assert.equal(r.length, 0, r.slice(0, 5).map((x) => `${x.table} row ${x.rowid}`).join(', '));
});
test('Database', 'Foreign keys are enforced', () => {
  assert.equal(db().get().pragma('foreign_keys', { simple: true }), 1);
});
test('Database', 'All updates (migrations) are applied', () => {
  const migrator = require('../../core/migrator');
  const all = [...require('../../migrations'), ...require('../../core/modules').migrations()];
  const st = migrator.status(db().get(), all);
  assert.equal(st.pending.length, 0, st.pending.map((p) => p.id).join(', '));
  return st.siteVersion;
});
test('Database', 'Migration ids are unique', () => {
  const all = [...require('../../migrations'), ...require('../../core/modules').migrations()];
  const ids = all.map((m) => m.id);
  const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
  assert.deepEqual(dup, []);
  return `${ids.length} migrations`;
});
test('Database', 'Settings can be read', () => {
  const bad = [];
  for (const r of db().get().prepare('SELECT key, value FROM settings').all()) { try { JSON.parse(r.value); } catch { bad.push(r.key); } }
  assert.deepEqual(bad, [], 'unreadable: ' + bad.join(', '));
});
test('Database', 'A backup can be written', () => {
  const dest = path.join(os.tmpdir(), `hw-unit-${process.pid}-${Date.now()}.sqlite`);
  return db().get().backup(dest).then(() => { assert.ok(fs.statSync(dest).size > 0); fs.rmSync(dest, { force: true }); });
});
test('Database', 'The database is not too large', () => {
  const config = require('../../core/config');
  const mb = Math.round(fs.statSync(config.DB_FILE).size / 1048576);
  if (mb > 2000) throw warn(`${mb} MB`);
  return `${mb} MB`;
});

// ===================== Users and roles =====================
test('Users', 'At least one active administrator', () => {
  const st = require('./site-state');
  if (st.notSetUp()) throw st.skip(st.NOT_SET_UP);
  const n = db().get().prepare("SELECT COUNT(*) n FROM users u JOIN roles r ON r.id = u.role_id WHERE u.active = 1 AND r.permissions LIKE '%\"*\"%'").get().n;
  assert.ok(n >= 1);
  return `${n} administrator(s)`;
});
test('Users', 'Every user has an existing role', () => {
  const n = db().get().prepare('SELECT COUNT(*) n FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE r.id IS NULL').get().n;
  assert.equal(n, 0);
});
test('Users', 'Roles only use permissions that exist', () => {
  const known = new Set(require('../../core/rbac').list().map((p) => p.key));
  const bad = [];
  for (const r of db().get().prepare('SELECT name, permissions FROM roles').all()) {
    let perms = []; try { perms = JSON.parse(r.permissions); } catch { bad.push(`${r.name}: unreadable`); }
    for (const p of perms) if (p !== '*' && !p.endsWith('.*') && !known.has(p)) bad.push(`${r.name}: ${p}`);
  }
  if (bad.length) throw warn('unknown permissions (from a module that is gone?): ' + bad.slice(0, 6).join(', '));
});
test('Users', 'Passwords are stored as scrypt hashes', () => {
  const bad = db().get().prepare('SELECT email, pass_hash FROM users').all().filter((u) => !/^scrypt\$/.test(u.pass_hash) && u.pass_hash !== 'sso-only').map((u) => u.email);
  assert.deepEqual(bad, [], bad.join(', '));
});
test('Users', 'Expired sessions are cleaned up', () => {
  const n = db().get().prepare('SELECT COUNT(*) n FROM sessions WHERE expires_at < ?').get(Date.now() - 24 * 3600e3).n;
  if (n > 100) throw warn(`${n} expired sessions`);
});

// ===================== Modules =====================
test('Modules', 'Every module has a valid description', () => {
  const bad = [];
  for (const m of require('../../core/modules').list()) {
    if (!m.id || !/^[a-z][a-z0-9-]*$/.test(m.id)) bad.push(`${m.id}: invalid id`);
    if (m.permissions && typeof m.permissions !== 'object') bad.push(`${m.id}: permissions`);
    for (const a of m.admin || []) if (!a.id || !a.label) bad.push(`${m.id}: an admin section without id or label`);
  }
  assert.deepEqual(bad, [], bad.join('; '));
  return `${require('../../core/modules').list().length} modules`;
});
test('Modules', 'Admin sections ask for permissions that exist', () => {
  const known = new Set(require('../../core/rbac').list().map((p) => p.key));
  const bad = [];
  for (const m of require('../../core/modules').list()) for (const a of m.admin || []) for (const p of [].concat(a.perm || [])) if (!known.has(p)) bad.push(`${m.id}/${a.id}: ${p}`);
  assert.deepEqual(bad, [], bad.join('; '));
});
test('Modules', 'Every kind of notification has a permission that exists', () => {
  const known = new Set(require('../../core/rbac').list().map((p) => p.key));
  const bad = Object.entries(require('../notifications').TYPES).filter(([, t]) => !known.has(t.perm)).map(([k, t]) => `${k}: ${t.perm}`);
  assert.deepEqual(bad, [], bad.join('; '));
});
test('Modules', 'Custom modules load and their apps run', () => {
  const modules = require('../../core/modules');
  const apps = require('../hemweb/apps');
  const custom = modules.list().filter((m) => m.external);
  const problems = [];
  for (const m of custom) if (m.app && modules.isEnabled(m.id) && !(apps.appInfo(m.id) || {}).running) problems.push(`${m.id}: app at ${m.app.path} is not running`);
  const dir = path.join(require('../../core/config').ROOT, 'modules');
  try { for (const d of fs.readdirSync(dir)) if (fs.existsSync(path.join(dir, d, 'index.js')) && !custom.some((m) => m.id === d)) problems.push(`${d}: does not load`); } catch {}
  assert.deepEqual(problems, [], problems.join('; '));
  return `${custom.length} custom module(s)`;
});

// ===================== Security report, updates =====================
test('Maintenance', 'npm audit reports are read correctly', () => {
  const sec = require('../security');
  const r = sec.parse({ vulnerabilities: { a: { severity: 'high', isDirect: true, fixAvailable: { name: 'a', version: '2.0.0', isSemVerMajor: true }, via: [{ title: 'Bad', url: 'https://github.com/advisories/x', severity: 'high', range: '<2' }] }, b: { severity: 'low', via: ['a'], fixAvailable: true } } });
  assert.equal(r.total, 2); assert.equal(r.counts.high, 1); assert.equal(r.counts.low, 1);
  assert.equal(r.items[0].fix, 'Update a to 2.0.0 (major version)'); assert.equal(r.items[0].url, 'https://github.com/advisories/x');
});
test('Maintenance', 'An update can be put in place and taken back (in a temporary folder)', () => {
  const u = require('../../core/updater');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-unit-upd-'));
  try {
    const root = path.join(tmp, 'site'), staged = path.join(tmp, 'new'), backup = path.join(tmp, 'backup');
    fs.mkdirSync(path.join(root, 'data'), { recursive: true }); fs.mkdirSync(path.join(root, 'themes', 'own'), { recursive: true }); fs.mkdirSync(path.join(root, 'themes', 'hemweb'), { recursive: true });
    fs.writeFileSync(path.join(root, 'server.js'), 'old'); fs.writeFileSync(path.join(root, 'data', 'db'), 'data'); fs.writeFileSync(path.join(root, 'themes', 'hemweb', 'theme.js'), 'old theme'); fs.writeFileSync(path.join(root, '.env'), 'X=1');
    fs.mkdirSync(path.join(staged, 'themes', 'hemweb'), { recursive: true }); fs.mkdirSync(path.join(staged, 'modules'), { recursive: true });
    fs.writeFileSync(path.join(staged, 'server.js'), 'new'); fs.writeFileSync(path.join(staged, 'themes', 'hemweb', 'theme.js'), 'new theme'); fs.writeFileSync(path.join(staged, 'modules', 'README.txt'), 'r'); fs.writeFileSync(path.join(staged, '.env'), 'X=2');
    const moved = u.swap(root, staged, backup);
    assert.equal(fs.readFileSync(path.join(root, 'server.js'), 'utf8'), 'new');
    assert.equal(fs.readFileSync(path.join(root, 'data', 'db'), 'utf8'), 'data', 'data is kept');
    assert.equal(fs.readFileSync(path.join(root, '.env'), 'utf8'), 'X=1', '.env is kept');
    assert.ok(fs.existsSync(path.join(root, 'themes', 'own')), 'own themes are kept');
    u.unswap(root, backup, moved);
    assert.equal(fs.readFileSync(path.join(root, 'server.js'), 'utf8'), 'old');
    assert.equal(fs.readFileSync(path.join(root, 'themes', 'hemweb', 'theme.js'), 'utf8'), 'old theme');
    assert.equal(fs.existsSync(path.join(root, 'modules', 'README.txt')), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
test('Maintenance', 'The CMS packages load', () => {
  // the CMS's own packages, and the site's when the site is a project of its own (packages for the browser only,
  // such as leaflet, are installed but not loaded here)
  const m = require('../security/maintenance');
  // the CMS's folder: the nearest package.json of hemweb-cms above this file (src/modules/tests, or dist/ when built)
  let cms = __dirname;
  for (let d = __dirname, i = 0; i < 6; i++, d = path.dirname(d)) {
    try { if (JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).name === 'hemweb-cms') { cms = d; break; } } catch { /* not here */ }
  }
  const root = path.resolve(require('../../core/config').ROOT);
  const bad = m.verifyCms(cms);
  const missing = require('../../core/preflight').missing(cms);
  assert.equal(bad, null, bad && (missing.length ? `${bad}\n${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not installed: run npm install in ${cms}, or restart the CMS (it installs missing packages when it starts).` : bad));
  if (root === cms || !fs.existsSync(path.join(root, 'package.json'))) return '';
  const site = m.verifyCms(root);
  assert.equal(site, null, site && `The site's packages: ${site}`);
  return 'the CMS and the site';
});
test('Maintenance', 'The Node.js version still gets security updates', () => {
  const major = +process.versions.node.split('.')[0];
  const eol = { 18: '2025-04-30', 20: '2026-04-30', 22: '2027-04-30', 24: '2028-04-30', 26: '2029-04-30' }[major];
  if (major % 2) throw warn(`Node.js ${process.version} is a short-lived version`);
  if (eol && new Date(eol) < new Date()) throw new Error(`Node.js ${process.version} has no security updates since ${eol}`);
  return process.version + (eol ? ` (until ${eol})` : '');
});

module.exports = T;
