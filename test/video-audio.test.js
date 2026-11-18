'use strict';
// Video and music: uploads recognised by their content (not their name), streaming with Range, thumbnails
// (taken in the browser, an own picture or one from the library), the video and music blocks, YouTube
// (thumbnail stored here, loaded after a click, privacy-enhanced address) and the page security policy.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const sharp = require('sharp');
const { startServer, client } = require('./helpers');

// the first bytes of real files of each kind (detection reads only these), padded to a size
const pad = (head, size = 4096) => Buffer.concat([head, crypto.randomBytes(Math.max(0, size - head.length))]);
const box = (type, body) => { const b = Buffer.alloc(8); b.writeUInt32BE(8 + body.length); b.write(type, 4, 'ascii'); return Buffer.concat([b, body]); };
const MP4 = (size) => pad(box('ftyp', Buffer.from('isom\0\0\x02\0isomiso2avc1mp41', 'binary')), size);
const MOV = () => pad(box('ftyp', Buffer.from('qt  \0\0\x02\0qt  ', 'binary')));
const M4A = () => pad(box('ftyp', Buffer.from('M4A \0\0\x02\0M4A isom', 'binary')));
const HEIC = () => pad(box('ftyp', Buffer.from('heic\0\0\0\0mif1heic', 'binary')));
const WEBM = () => pad(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]));
const MKV = () => pad(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0xa3, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x88, 0x6d, 0x61, 0x74, 0x72, 0x6f, 0x73, 0x6b, 0x61]));
const MP3 = () => pad(Buffer.concat([Buffer.from('ID3\x04\0\0\0\0\0\0', 'binary')]));
const OPUS = () => pad(Buffer.concat([Buffer.from('OggS\0\x02', 'binary'), Buffer.alloc(22), Buffer.from('OpusHead')]));
const WAV = () => { const b = pad(Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'binary')); return b; };
const FLAC = () => pad(Buffer.from('fLaC\0\0\0\x22', 'binary'));

let srv, admin, yt, ytHits = [];
before(async () => {
  // a stand-in for YouTube: oEmbed title and thumbnails (no maxres for this video, like many older ones)
  const jpg = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 200, g: 30, b: 20 } } }).jpeg().toBuffer();
  yt = http.createServer((req, res) => {
    ytHits.push(req.url);
    if (req.url.startsWith('/oembed')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ title: 'Our studio tour' })); }
    if (req.url === '/vi/abcdefghijk/sddefault.jpg') { res.setHeader('Content-Type', 'image/jpeg'); return res.end(jpg); }
    res.statusCode = 404; res.end();
  });
  await new Promise((r) => yt.listen(0, r));
  const y = `http://127.0.0.1:${yt.address().port}`;
  srv = await startServer({ HEMWEB_YOUTUBE_IMG: y, HEMWEB_YOUTUBE_OEMBED: y + '/oembed' });
  admin = client(srv.base); await admin.login();
});
after(async () => { await srv.stop(); yt.close(); });

async function send(buf, name, type, fields = {}) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  fd.append('file', new Blob([buf], { type }), name);
  const r = await fetch(srv.base + '/admin/api/media/av', { method: 'POST', body: fd, headers: { Cookie: admin.cookieHeader(), 'X-CSRF-Token': admin.csrf, Origin: srv.base, 'User-Agent': admin.ua } });
  return { status: r.status, json: await r.json() };
}
async function poster(id, buf, name = 'frame.jpg') {
  const fd = new FormData(); fd.append('file', new Blob([buf], { type: 'image/jpeg' }), name);
  const r = await fetch(srv.base + `/admin/api/media/${id}/poster`, { method: 'POST', body: fd, headers: { Cookie: admin.cookieHeader(), 'X-CSRF-Token': admin.csrf, Origin: srv.base, 'User-Agent': admin.ua } });
  return { status: r.status, json: await r.json() };
}

let video, song;
test('uploads are recognised by their content; other files are refused', async () => {
  const ok = [
    [MP4(200000), 'Bedrijfsfilm.MP4', 'video/mp4', 'video', 'video/mp4', /^bedrijfsfilm-[0-9a-f]{8}\.mp4$/],
    [MOV(), 'iphone.mov', 'video/quicktime', 'video', 'video/quicktime', /\.mov$/],
    [WEBM(), 'clip.webm', 'video/webm', 'video', 'video/webm', /\.webm$/],
    [MP3(), 'Nummer 1.mp3', 'audio/mpeg', 'audio', 'audio/mpeg', /^nummer-1-[0-9a-f]{8}\.mp3$/],
    [M4A(), 'podcast.m4a', 'audio/mp4', 'audio', 'audio/mp4', /\.m4a$/],
    [OPUS(), 'memo.ogg', 'audio/ogg', 'audio', 'audio/ogg', /\.opus$/],
    [WAV(), 'take.wav', 'audio/wav', 'audio', 'audio/wav', /\.wav$/],
    [FLAC(), 'master.flac', 'audio/flac', 'audio', 'audio/flac', /\.flac$/],
  ];
  const saved = [];
  for (const [buf, name, type, kind, mime, re] of ok) {
    const r = await send(buf, name, type, kind === 'video' ? { duration: 61.5, width: 1920, height: 1080 } : { duration: 185 });
    assert.equal(r.status, 201, name + ': ' + JSON.stringify(r.json));
    assert.equal(r.json.saved.kind, kind, name); assert.equal(r.json.saved.mime, mime, name); assert.match(r.json.saved.filename, re);
    assert.equal(r.json.saved.processed, 'av');
    saved.push(r.json.saved);
  }
  [video, , , song] = saved;
  assert.deepEqual([video.width, video.height, video.duration], [1920, 1080, 61.5]);
  assert.equal(song.duration, 185); assert.equal(song.width, null);
  // a renamed web page, a HEIC photo or an mkv are not videos; the name does not matter
  for (const [buf, name, type] of [[Buffer.from('<html><script>alert(1)</script></html>'), 'film.mp4', 'video/mp4'], [HEIC(), 'photo.mov', 'video/quicktime'], [MKV(), 'movie.webm', 'video/webm'], [crypto.randomBytes(5000), 'noise.mp3', 'audio/mpeg']]) {
    const r = await send(buf, name, type);
    assert.equal(r.status, 400, name); assert.ok(r.json.error);
  }
  // the library lists them with their kind; images optimisation leaves them alone
  const lib = (await admin.get('/admin/api/media')).json;
  assert.equal(lib.av.max_mb, 512);
  assert.equal(lib.media.find((m) => m.id === video.id).kind, 'video');
  assert.equal((await admin.get('/admin/api/media/processing')).json.pending, 0);
  // visitors cannot upload
  const anon = client(srv.base);
  assert.equal((await anon.req('POST', '/admin/api/media/av', '')).status, 401);
});

test('subtitles are cleaned; the size limit is a setting', async () => {
  const vtt = 'WEBVTT\n\n00:00.000 --> 00:02.000\nHallo <script>alert(1)</script><b>wereld</b> <c.red>rood</c>\n';
  const r = await send(Buffer.from(vtt), 'nl.vtt', 'text/vtt');
  assert.equal(r.status, 201); assert.equal(r.json.saved.kind, 'subtitles');
  const served = await (await fetch(srv.base + r.json.saved.url)).text();
  assert.doesNotMatch(served, /<script/); assert.match(served, /<b>wereld<\/b>/);
  assert.equal((await admin.put('/admin/api/media/av/settings', { max_mb: 1 })).json.settings.max_mb, 10, 'at least 10 MB');
  assert.equal((await admin.put('/admin/api/media/av/settings', { max_mb: 99999 })).json.settings.max_mb, 4096);
  assert.equal((await admin.put('/admin/api/media/av/settings', { max_mb: 10 })).json.settings.max_mb, 10);
  const big = await send(MP4(10.5 * 1024 * 1024), 'big.mp4', 'video/mp4');
  assert.equal(big.status, 413); assert.match(big.json.error, /10 MB/);
  await admin.put('/admin/api/media/av/settings', { max_mb: 512 });
});

test('videos stream with Range requests', async () => {
  const r = await fetch(srv.base + video.url, { headers: { Range: 'bytes=100-1099' } });
  assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), `bytes 100-1099/${video.size}`);
  assert.equal((await r.arrayBuffer()).byteLength, 1000);
  assert.match(r.headers.get('content-type'), /video\/mp4/);
});

test('thumbnails: a frame from the browser, an own picture, one from the library, removed with the video', async () => {
  const frame = await sharp({ create: { width: 1280, height: 720, channels: 3, background: { r: 20, g: 120, b: 200 } } }).jpeg().toBuffer();
  const a = await poster(video.id, frame, 'bedrijfsfilm-thumbnail.jpg');
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.match(a.json.poster, /^\/uploads\/bedrijfsfilm-thumbnail-[0-9a-f]{8}\.webp$/);
  assert.equal(a.json.media.poster, a.json.poster);
  assert.equal((await fetch(srv.base + a.json.poster)).headers.get('content-type'), 'image/webp');
  // the thumbnail is part of its video, not a separate image in the library
  assert.ok(!(await admin.get('/admin/api/media')).json.media.some((m) => m.url === a.json.poster));
  assert.ok((await admin.get('/admin/api/media?all=1')).json.media.some((m) => m.url === a.json.poster));
  // a new frame replaces the old thumbnail (which nothing uses any more)
  const b = await poster(video.id, frame);
  assert.notEqual(b.json.poster, a.json.poster);
  assert.equal((await fetch(srv.base + a.json.poster)).status, 404);
  // a library image as thumbnail; then none
  const fd = new FormData(); fd.append('files', new Blob([frame], { type: 'image/jpeg' }), 'still.jpg');
  const img = (await (await fetch(srv.base + '/admin/api/media', { method: 'POST', body: fd, headers: { Cookie: admin.cookieHeader(), 'X-CSRF-Token': admin.csrf, Origin: srv.base, 'User-Agent': admin.ua } })).json()).saved[0];
  assert.equal((await admin.post(`/admin/api/media/${video.id}/poster`, { url: img.url })).json.poster, img.url);
  assert.equal((await fetch(srv.base + b.json.poster)).status, 404, 'the made frame is cleaned up');
  assert.equal((await admin.post(`/admin/api/media/${video.id}/poster`, { url: 'https://evil.example/x.jpg' })).status, 400);
  assert.equal((await admin.post(`/admin/api/media/${song.id}/poster`, { url: img.url })).status, 404, 'only videos have a thumbnail');
  // deleting the image clears it from the video
  assert.equal((await admin.del(`/admin/api/media/${img.id}?force=1`)).status, 200);
  assert.equal((await admin.get('/admin/api/media')).json.media.find((m) => m.id === video.id).poster, null);
  // a made thumbnail goes when its video is deleted
  const c = await poster(video.id, frame);
  const tmp = await send(MP4(), 'tmp.mp4', 'video/mp4');
  const t = await poster(tmp.json.saved.id, frame);
  assert.equal((await admin.del(`/admin/api/media/${tmp.json.saved.id}`)).status, 200);
  assert.equal((await fetch(srv.base + t.json.poster)).status, 404);
  assert.equal((await fetch(srv.base + c.json.poster)).status, 200);
});

test('YouTube: address forms, title and a thumbnail stored on this site', async () => {
  const r = await admin.post('/admin/api/media/youtube', { url: 'https://youtu.be/abcdefghijk?t=1m30s' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.id, r.json.start, r.json.title], ['abcdefghijk', 90, 'Our studio tour']);
  assert.match(r.json.poster, /^\/uploads\/youtube-abcdefghijk-[0-9a-f]{8}\.webp$/);
  assert.ok(ytHits.includes('/vi/abcdefghijk/maxresdefault.jpg') && ytHits.includes('/vi/abcdefghijk/sddefault.jpg'), 'largest thumbnail first');
  // asked again: the stored thumbnail is reused
  const n = ytHits.length;
  assert.equal((await admin.post('/admin/api/media/youtube', { url: 'https://www.youtube.com/watch?v=abcdefghijk' })).json.poster, r.json.poster);
  assert.equal(ytHits.filter((u, i) => i >= n && u.startsWith('/vi/')).length, 0);
  assert.equal((await admin.post('/admin/api/media/youtube', { url: 'https://evil.example/watch?v=abcdefghijk' })).status, 400);
  assert.equal((await admin.post('/admin/api/media/youtube', { url: 'https://vimeo.com/1234' })).status, 400);
});

test('video and music blocks on a page; YouTube only loads after a click', async () => {
  const subs = await send(Buffer.from('WEBVTT\n\n00:00.000 --> 00:01.000\nHoi\n'), 'en.vtt', 'text/vtt');
  const yposter = (await admin.post('/admin/api/media/youtube', { url: 'abcdefghijk' })).json.poster;
  const page = (await admin.post('/admin/api/pages', { title: 'Media' })).json.page;
  const p = (await admin.get('/admin/api/pages/' + page.id)).json.page;
  await admin.put(`/admin/api/pages/${page.id}/draft`, { rev: p.draft_rev, blocks: [
    { type: 'video', data: { source: 'upload', src: video.url, title: 'Bedrijfsfilm', caption: 'Ons team', start: '0:05', subtitles: subs.json.saved.url, subtitles_lang: 'en', size: 'wide' } },
    { type: 'video', data: { source: 'upload', src: video.url, autoplay: true, loop: true, controls: false, aspect: '1:1' } },
    { type: 'video', data: { source: 'youtube', youtube: 'https://www.youtube.com/watch?v=abcdefghijk&t=42', title: 'Studio' } },
    { type: 'video', data: { source: 'youtube', youtube: 'https://youtu.be/abcdefghijk', consent: 'auto', loop: true } },
    { type: 'video', data: { source: 'upload', src: 'javascript:alert(1)', poster: '"><script>x</script>' } },
    { type: 'audio', data: { title: 'Album', cover: '', tracks: [{ src: song.url, title: '', artist: 'De Band' }, { src: '/etc/passwd', title: 'Bad' }], next: true, download: true } },
  ] });
  await admin.post(`/admin/api/pages/${page.id}/publish`);
  const res = await fetch(srv.base + page.path);
  const html = await res.text();
  const vids = html.split('class="sec b-video').slice(1);
  assert.equal(vids.length, 5);
  // uploaded: its thumbnail, start time, subtitles, shape from the video, width
  assert.match(vids[0], /<video controls playsinline preload="none" poster="\/uploads\/frame-[0-9a-f]{8}\.webp" title="Bedrijfsfilm"/);
  assert.match(vids[0], new RegExp(`<source src="${video.url}#t=5" type="video/mp4">`));
  assert.match(vids[0], new RegExp(`<track kind="subtitles" src="${subs.json.saved.url}" srclang="en" label="EN" default>`));
  assert.match(vids[0], /aspect-ratio:1920 \/ 1080/); assert.match(vids[0], /wrap wrap-wide/); assert.match(vids[0], /<figcaption>Ons team<\/figcaption>/);
  // autoplay is always muted (browsers only allow that) and without controls when asked
  assert.match(vids[1], /<video playsinline preload="none" poster="[^"]+" autoplay muted loop>/); assert.match(vids[1], /aspect-ratio:1 \/ 1/);
  // YouTube: the stored thumbnail and a button; the iframe address waits in data-yt-src
  assert.doesNotMatch(vids[2], /<iframe/);
  assert.match(vids[2], new RegExp(`<img src="${yposter}" alt=""`));
  assert.match(vids[2], /data-yt-src="https:\/\/www\.youtube-nocookie\.com\/embed\/abcdefghijk\?rel=0&amp;playsinline=1&amp;modestbranding=1&amp;start=42&amp;autoplay=1"/);
  assert.match(vids[2], /aria-label="Play: Studio"/);
  assert.match(vids[3], /<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/abcdefghijk\?[^"]*loop=1&amp;playlist=abcdefghijk/);
  // unsafe addresses are dropped
  assert.doesNotMatch(vids[4], /javascript:|<script>x/); assert.match(vids[4], /b-video__empty/);
  // music: the library name and length when there is no title; only library files
  const audio = html.split('class="sec b-audio')[1];
  assert.match(audio, /<b>Nummer 1<\/b><span>De Band<\/span>/); assert.match(audio, /b-audio__time">3:05</);
  assert.match(audio, new RegExp(`<audio controls preload="none" src="${song.url}">`));
  assert.match(audio, /data-audio-list data-next/); assert.match(audio, /download>Download<\/a>/);
  assert.doesNotMatch(audio, /passwd|>Bad</);
  // the policy allows the YouTube player in a frame and the library's media
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /frame-src [^;]*https:\/\/www\.youtube-nocookie\.com/); assert.match(csp, /media-src 'self' blob:/);
  // the visitor script knows the click-to-load player
  const js = await (await fetch(srv.base + '/site-assets/blocks.js')).text();
  // (the built CMS serves its scripts obfuscated: the class names are not readable there)
  if (!process.env.HEMWEB_TEST_TARGET) assert.match(js, /data-yt-src|b-video__yt/); else assert.ok(js.length > 1000);
  // used files are not deleted without asking
  const del = await admin.del(`/admin/api/media/${song.id}`);
  assert.equal(del.status, 409);
});

test('the editor offers the blocks with their fields', async () => {
  const types = (await admin.get('/admin/api/block-types')).json;
  const list = types.types || types;
  const v = list.find((t) => t.type === 'video'), a = list.find((t) => t.type === 'audio');
  assert.ok(v && a, 'video and audio blocks registered');
  assert.deepEqual(v.fields.find((f) => f.name === 'src').when, { field: 'source', is: ['upload'] });
  assert.equal(v.fields.find((f) => f.name === 'youtube').type, 'youtube');
  assert.equal(a.fields.find((f) => f.name === 'tracks').fields[0].type, 'audio');
});
