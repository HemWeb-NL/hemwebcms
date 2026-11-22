'use strict';
// Media: uploads become WebP, small images are enlarged, large ones scaled down, originals kept;
// optimising existing images rewrites references in content and redirects the old address.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const sharp = require('sharp');
const Database = require('../src/core/sqlite');
const { startServer, client, wait } = require('./helpers');

let srv, admin;
before(async () => { srv = await startServer(); admin = client(srv.base); await admin.login(); });
after(() => srv.stop());

const solid = (w, h, fmt = 'jpeg', channels = 3) => {
  let p = sharp({ create: { width: w, height: h, channels, background: channels === 4 ? { r: 0, g: 90, b: 200, alpha: 0.5 } : { r: 210, g: 120, b: 40 } } })
    .composite([{ input: Buffer.from(`<svg width="${w}" height="${h}"><rect x="${w / 4}" y="${h / 4}" width="${w / 2}" height="${h / 2}" fill="#123"/></svg>`) }]);
  return p[fmt]().toBuffer();
};
async function upload(files) {
  const fd = new FormData();
  for (const [buf, name, type] of files) fd.append('files', new Blob([buf], { type }), name);
  const r = await fetch(srv.base + '/admin/api/media', { method: 'POST', body: fd, headers: { Cookie: admin.cookieHeader(), 'X-CSRF-Token': admin.csrf, Origin: srv.base, 'User-Agent': admin.ua } });
  return { status: r.status, json: await r.json() };
}
const fetchBuf = async (url) => { const r = await fetch(srv.base + url); return { status: r.status, type: r.headers.get('content-type'), buf: Buffer.from(await r.arrayBuffer()) }; };

test('uploads: WebP, enlarged, scaled down, upright, no EXIF, animation kept, original kept', async () => {
  const st = (await admin.get('/admin/api/media/processing')).json;
  assert.equal(st.available, true); assert.deepEqual(st.settings, { webp: true, quality: 82, min: 1600, factor: 2, max: 2560, keep_original: true });

  // a photo with EXIF orientation 6 (taken with the phone turned): stored upright, without metadata
  const turned = await sharp(await solid(400, 300)).withMetadata({ orientation: 6, exif: { IFD0: { Copyright: 'secret-gps-camera' } } }).jpeg().toBuffer();
  const frame = (c) => sharp({ create: { width: 40, height: 30, channels: 4, background: c } }).png().toBuffer();
  const gif = await sharp([await frame('#f00'), await frame('#00f')], { join: { animated: true } }).gif().toBuffer();
  const up = await upload([
    [await solid(500, 250), 'Klein Foto.JPG', 'image/jpeg'],
    [await solid(4000, 2000), 'groot.jpg', 'image/jpeg'],
    [await solid(1800, 900, 'png', 4), 'logo-transparant.png', 'image/png'],
    [turned, 'gedraaid.jpg', 'image/jpeg'],
    [gif, 'animatie.gif', 'image/gif'],
    [Buffer.from('<?php echo 1; ?>'), 'shell.php.png', 'image/png'],
  ]);
  assert.equal(up.status, 201, JSON.stringify(up.json));
  assert.deepEqual(up.json.rejected.map((r) => r.name), ['shell.php.png']);
  const [small, big, logo, upright, anim] = up.json.saved;

  for (const m of up.json.saved) { assert.equal(m.mime, 'image/webp'); assert.match(m.filename, /^[a-z0-9-]+\.webp$/); }
  assert.match(small.filename, /^klein-foto-[0-9a-f]{8}\.webp$/);
  assert.deepEqual([small.width, small.height, small.processed], [1000, 500, 'upscaled'], 'at most twice as large');
  assert.deepEqual([small.original_width, small.original_height, small.original_mime], [500, 250, 'image/jpeg']);
  assert.deepEqual([big.width, big.height, big.processed], [2560, 1280, 'downscaled']);
  assert.ok(big.size < big.original_size, 'smaller than the upload');
  assert.deepEqual([logo.width, logo.height, logo.processed], [1800, 900, 'converted'], 'between the limits: only converted');
  assert.deepEqual([upright.width, upright.height], [600, 800], 'turned upright (300×400 × 2)');
  assert.equal(anim.processed, 'converted', 'animations are not enlarged');

  // what is served
  const s = await fetchBuf(small.url);
  assert.equal(s.status, 200); assert.equal(s.type, 'image/webp');
  const meta = await sharp(s.buf).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ['webp', 1000, 500]);
  const lm = await sharp((await fetchBuf(logo.url)).buf).metadata();
  assert.equal(lm.hasAlpha, true, 'transparency kept');
  const um = await sharp((await fetchBuf(upright.url)).buf).metadata();
  assert.ok(!um.exif && !um.orientation, 'no EXIF in the public file');
  assert.ok(!(await fetchBuf(upright.url)).buf.includes('secret-gps-camera'));
  const am = await sharp((await fetchBuf(anim.url)).buf, { animated: true }).metadata();
  assert.equal(am.pages, 2, 'still animated');

  // e-mails get a JPEG (or a PNG when transparent) instead of the WebP: Outlook cannot show WebP
  const stem = (m) => m.filename.replace(/\.webp$/, '');
  const ej = await fetchBuf('/uploads/email/' + stem(big));
  assert.equal(ej.status, 200); assert.equal(ej.type, 'image/jpeg');
  assert.equal((await sharp(ej.buf).metadata()).width, 1200, 'at most 1200 px wide');
  assert.equal((await fetchBuf('/uploads/email/' + stem(logo))).type, 'image/png', 'transparent: PNG');
  assert.equal((await fetchBuf('/uploads/email/does-not-exist')).status, 404);
  assert.equal((await fetchBuf('/uploads/email/..%2fcms.sqlite')).status, 404);
  const mail = require('../src/modules/mail/templates');
  const html = mail.render({ blocks: [{ id: 'a', type: 'image', data: { src: big.url, alt: 'x' } }] }, { site: { url: 'https://bakkerij.test' } });
  assert.ok(html.includes('src="https://bakkerij.test/uploads/email/' + stem(big) + '"'), 'the e-mail links the JPEG copy');

  // the original: kept privately, downloadable by CMS users only
  assert.equal(small.has_original, true);
  assert.ok(!fs.readdirSync(path.join(srv.dataDir, 'uploads')).some((f) => /\.jpe?g$/.test(f)), 'originals are not in the public folder');
  const o = await admin.get(`/admin/api/media/${big.id}/original`);
  assert.equal(o.status, 200); assert.match(o.headers.get('content-type'), /image\/jpeg/); assert.match(o.headers.get('content-disposition'), /groot\.jpg/);
  assert.equal((await fetch(srv.base + `/admin/api/media/${big.id}/original`)).status, 401);
  const list = (await admin.get('/admin/api/media')).json.media;
  assert.ok(list.find((m) => m.id === big.id).has_original);

  // deleting removes the file and the original
  const origFile = path.join(srv.dataDir, 'media-originals', list.find((m) => m.id === big.id).original_file);
  assert.ok(fs.existsSync(origFile));
  assert.equal((await admin.del(`/admin/api/media/${big.id}`)).status, 200);
  assert.ok(!fs.existsSync(origFile)); assert.equal((await fetchBuf(big.url)).status, 404);
});

test('settings: limits, no WebP, no enlarging, no originals; refused: decompression bombs', async () => {
  const bad = await admin.put('/admin/api/media/processing', { quality: 5, factor: 9, max: 100, min: -3 });
  assert.deepEqual([bad.json.settings.quality, bad.json.settings.factor, bad.json.settings.max, bad.json.settings.min], [40, 4, 320, 0], 'kept within limits');
  await admin.put('/admin/api/media/processing', { webp: false, factor: 1, min: 1600, max: 2560, quality: 82, keep_original: false });
  const r = await upload([[await solid(300, 200), 'zonder.jpg', 'image/jpeg'], [await solid(3000, 1500), 'groot2.jpg', 'image/jpeg']]);
  const [a, b] = r.json.saved;
  assert.deepEqual([a.mime, a.width, a.processed, a.has_original], ['image/jpeg', 300, 'kept', false], 'stored as uploaded');
  assert.deepEqual([b.mime, b.width, b.processed, b.has_original], ['image/jpeg', 2560, 'downscaled', false], 'still scaled down, as JPEG');
  assert.equal((await sharp((await fetchBuf(b.url)).buf).metadata()).format, 'jpeg');

  // a PNG that claims 20000 × 20000 pixels
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(t), d]))); return Buffer.concat([l, Buffer.from(t), d, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(20000, 0); ih.writeUInt32BE(20000, 4); ih[8] = 8; ih[9] = 2;
  const bomb = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(Buffer.alloc(100))), chunk('IEND', Buffer.alloc(0))]);
  const rb = await upload([[bomb, 'bom.png', 'image/png']]);
  assert.equal(rb.status, 400); assert.match(rb.json.rejected[0].reason, /too large/);

  await admin.put('/admin/api/media/processing', { webp: true, factor: 2, keep_original: true });
});

test('existing images: optimised, references in content rewritten, old address redirects', async () => {
  // an image from before this version: a JPEG, used on a published page and in the settings
  await admin.put('/admin/api/media/processing', { webp: false, factor: 1 });
  const old = (await upload([[await solid(800, 400), 'oud.jpg', 'image/jpeg']])).json.saved[0];
  await admin.put('/admin/api/media/processing', { webp: true, factor: 2 });
  const db = new Database(path.join(srv.dataDir, 'cms.sqlite'));
  db.prepare('UPDATE media SET processed = NULL, width = NULL, height = NULL WHERE id = ?').run(old.id);
  db.close();
  const created = await admin.post('/admin/api/pages', { title: 'Met foto', slug: 'met-foto' });
  const pid = created.json.page ? created.json.page.id : created.json.id;
  await admin.put(`/admin/api/pages/${pid}/draft`, { blocks: [{ type: 'image', data: { src: old.url, alt: 'Oud' } }], force: true });
  assert.equal((await admin.post(`/admin/api/pages/${pid}/publish`, {})).status, 200);
  assert.match((await admin.get('/met-foto')).text, new RegExp(old.filename));

  let st = (await admin.get('/admin/api/media/processing')).json;
  assert.ok(st.pending >= 1);
  const go = await admin.post('/admin/api/media/optimise', {});
  assert.equal(go.status, 202, go.text);
  for (let i = 0; i < 100 && (st = (await admin.get('/admin/api/media/processing')).json).job.running; i++) await wait(100);
  assert.equal(st.job.running, false); assert.deepEqual(st.job.errors, []); assert.equal(st.pending, 0);

  const now = (await admin.get('/admin/api/media')).json.media.find((m) => m.id === old.id);
  assert.match(now.filename, /^oud-[0-9a-f]{8}\.webp$/); assert.equal(now.legacy, old.filename);
  assert.deepEqual([now.width, now.processed], [1600, 'upscaled']);
  const html = (await admin.get('/met-foto')).text;
  assert.match(html, new RegExp(now.filename)); assert.doesNotMatch(html, new RegExp(old.filename), 'the published page uses the new file');
  const draft = (await admin.get(`/admin/api/pages/${pid}`)).json;
  assert.ok(JSON.stringify(draft).includes(now.url) && !JSON.stringify(draft).includes(old.url), 'the draft too');
  const red = await fetch(srv.base + old.url, { redirect: 'manual' });
  assert.equal(red.status, 301); assert.equal(red.headers.get('location'), now.url);
  assert.equal((await fetchBuf(old.url)).type, 'image/webp');
  const o = await admin.get(`/admin/api/media/${old.id}/original`);
  assert.equal(o.status, 200); assert.match(o.headers.get('content-type'), /jpeg/);

  // nothing left: a second run does nothing
  assert.equal((await admin.post('/admin/api/media/optimise', {})).json.job.total, 0);
  // an admin sees a notification
  await wait(200);
  assert.ok((await admin.get('/admin/api/notifications')).json.items.some((n) => n.title === '{} image(s) optimised'));
});
