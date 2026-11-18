'use strict';
// Video, music and subtitles in the media library.
//  - Uploads are stored on disk while they come in (large files never sit in memory), then checked by their content
//    (not their name): MP4/M4V/MOV, WebM, Ogg video; MP3, M4A/AAC, Ogg/Opus, WAV, FLAC; WebVTT subtitles.
//  - The file is served from /uploads with range requests, so players can seek.
//  - Thumbnails (posters): the browser takes a frame of the video (automatically after the upload, or one you choose)
//    and sends it here; it is stored as an image of the library that belongs to the video (role "poster").
//  - YouTube: the thumbnail is fetched once and stored on the site, so visitors only contact YouTube when they play.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../../core/db');
const config = require('../../core/config');
const images = require('./images');

const err = (status, message) => Object.assign(new Error(message), { status });
const TMP = path.join(config.DATA_DIR, 'tmp-uploads');
const DEFAULTS = { max_mb: 512 };
const settings = () => { const s = { ...DEFAULTS, ...(db.getSetting('media_av', {}) || {}) }; s.max_mb = Math.max(10, Math.min(4096, +s.max_mb || 512)); return s; };
const saveSettings = (b) => { const s = settings(); if (b.max_mb !== undefined) s.max_mb = +b.max_mb; db.setSetting('media_av', s); return settings(); };

// ---------- what a file is, by its first bytes ----------
function detect(head, nameHint = '', typeHint = '') {
  const b = head, ascii = (from, to) => b.subarray(from, to).toString('latin1');
  const hint = (String(nameHint) + ' ' + String(typeHint)).toLowerCase();
  if (b.length < 12) return null;
  // ISO media (MP4, M4A, MOV): size + "ftyp" + brand
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (/^M4[ABP] /.test(brand) || (/^(isom|mp42|dash)/.test(brand) && /\.m4a\b|audio\//.test(hint))) return { kind: 'audio', mime: 'audio/mp4', ext: 'm4a' };
    if (brand === 'qt  ') return { kind: 'video', mime: 'video/quicktime', ext: 'mov' };
    if (/^(heic|heix|mif1|msf1|avif|avis)/.test(brand)) return null; // pictures, not video
    return { kind: 'video', mime: 'video/mp4', ext: /\.m4v\b/.test(hint) ? 'm4v' : 'mp4' };
  }
  // Matroska/WebM: EBML header with DocType "webm"
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    if (!ascii(0, Math.min(b.length, 128)).includes('webm')) return null; // .mkv plays badly in browsers
    return /\.weba\b|audio\//.test(hint) ? { kind: 'audio', mime: 'audio/webm', ext: 'weba' } : { kind: 'video', mime: 'video/webm', ext: 'webm' };
  }
  if (ascii(0, 4) === 'OggS') {
    const h = ascii(0, Math.min(b.length, 512));
    if (/theora/.test(h)) return { kind: 'video', mime: 'video/ogg', ext: 'ogv' };
    if (/OpusHead/.test(h)) return { kind: 'audio', mime: 'audio/ogg', ext: 'opus' };
    return { kind: 'audio', mime: 'audio/ogg', ext: 'ogg' };
  }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return { kind: 'audio', mime: 'audio/wav', ext: 'wav' };
  if (ascii(0, 4) === 'fLaC') return { kind: 'audio', mime: 'audio/flac', ext: 'flac' };
  if (ascii(0, 3) === 'ID3') return { kind: 'audio', mime: 'audio/mpeg', ext: 'mp3' };
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return { kind: 'audio', mime: 'audio/aac', ext: 'aac' };           // AAC (ADTS)
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0) return { kind: 'audio', mime: 'audio/mpeg', ext: 'mp3' }; // MPEG audio frame
  const text = b.toString('utf8').replace(/^﻿/, '');
  if (/^WEBVTT(\s|$)/.test(text)) return { kind: 'subtitles', mime: 'text/vtt', ext: 'vtt' };
  return null;
}
const kindOf = (mime) => /^video\//.test(mime || '') ? 'video' : /^audio\//.test(mime || '') ? 'audio' : mime === 'text/vtt' ? 'subtitles' : 'image';

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'file';
function moveInto(from, to) {
  try { fs.renameSync(from, to); } catch (e) { if (e.code !== 'EXDEV') throw e; fs.copyFileSync(from, to); fs.rmSync(from, { force: true }); }
}

// a file that multer stored in TMP: check it, put it in the library, record it
function store(file, userId, meta = {}) {
  const fd = fs.openSync(file.path, 'r');
  const head = Buffer.alloc(4096);
  const n = fs.readSync(fd, head, 0, 4096, 0); fs.closeSync(fd);
  const t = detect(head.subarray(0, n), file.originalname, file.mimetype);
  if (!t) { fs.rmSync(file.path, { force: true }); throw err(400, 'Not a supported video, audio or subtitle file (MP4, WebM, MOV, MP3, M4A, WAV, Ogg, FLAC, VTT)'); }
  if (t.kind === 'subtitles') {
    // subtitles are text: keep them small and without anything that is not a cue
    const txt = fs.readFileSync(file.path, 'utf8');
    if (txt.length > 2 * 1024 * 1024) { fs.rmSync(file.path, { force: true }); throw err(400, 'The subtitle file is too large'); }
    fs.writeFileSync(file.path, txt.replace(/<(?!\/?(b|i|u|c|v|lang|ruby|rt)\b)[^>]*>/gi, ''));
  }
  const filename = `${slug(path.parse(String(file.originalname || 'file')).name)}-${crypto.randomBytes(4).toString('hex')}.${t.ext}`;
  moveInto(file.path, path.join(config.UPLOAD_DIR, filename));
  const num = (v, max) => { const x = Number(v); return Number.isFinite(x) && x > 0 && x < max ? x : null; };
  const r = db.get().prepare(`INSERT INTO media (filename, original, mime, size, alt, uploaded_by, processed, width, height, duration)
    VALUES (?,?,?,?,?,?,'av',?,?,?)`).run(filename, String(file.originalname || filename).slice(0, 200), t.mime, fs.statSync(path.join(config.UPLOAD_DIR, filename)).size,
    String(meta.title || '').slice(0, 300), userId || null, t.kind === 'video' ? Math.round(num(meta.width, 20000)) || null : null, t.kind === 'video' ? Math.round(num(meta.height, 20000)) || null : null,
    t.kind === 'subtitles' ? null : num(meta.duration, 100 * 3600));
  return images.row(db.get().prepare('SELECT * FROM media WHERE id = ?').get(r.lastInsertRowid));
}

// ---------- posters ----------
const posterRows = (id) => db.get().prepare("SELECT * FROM media WHERE parent_id = ? AND role = 'poster'").all(id);
function dropPoster(m, keepUrl) {
  // posters made for this video that nothing else uses any more
  for (const p of posterRows(m.id)) {
    if ('/uploads/' + p.filename === keepUrl) continue;
    if (images.usage(p).length) continue;
    db.get().prepare('DELETE FROM media WHERE id = ?').run(p.id);
    fs.rmSync(path.join(config.UPLOAD_DIR, path.basename(p.filename)), { force: true });
    const o = images.originalPath(p); if (o) fs.rmSync(o, { force: true });
  }
}
// a frame (or an own picture) as the video's thumbnail
async function setPoster(m, buf, name, userId) {
  const r = await images.store(buf, name || path.parse(m.original || m.filename).name + '-thumbnail.jpg', userId);
  db.get().prepare("UPDATE media SET role = 'poster', parent_id = ?, alt = ? WHERE id = ?").run(m.id, m.alt || '', r.id);
  db.get().prepare('UPDATE media SET poster = ? WHERE id = ?').run(r.url, m.id);
  dropPoster(m, r.url);
  return r.url;
}
function usePoster(m, url) {
  const u = String(url || '');
  if (u && !/^\/uploads\/[^/?#]+$/.test(u)) throw err(400, 'Choose a thumbnail from the media library');
  db.get().prepare('UPDATE media SET poster = ? WHERE id = ?').run(u || null, m.id);
  dropPoster(m, u);
  return u;
}

// ---------- YouTube ----------
// https://www.youtube.com/watch?v=ID&t=90, https://youtu.be/ID?t=1m30s, /shorts/ID, /embed/ID, /live/ID, or the ID itself
function youtube(input) {
  const s = String(input || '').trim();
  let id = null, start = 0;
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) id = s;
  else {
    let u; try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { return null; }
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    if (host === 'youtu.be') id = u.pathname.slice(1, 12);
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      id = u.searchParams.get('v') || (/^\/(embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/.exec(u.pathname) || [])[2] || null;
    } else return null;
    const t = u.searchParams.get('t') || u.searchParams.get('start') || '';
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(t);
    if (m) start = (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? { id, start } : null;
}
const YT_IMG = () => (process.env.HEMWEB_YOUTUBE_IMG || 'https://i.ytimg.com').replace(/\/$/, '');
const YT_OEMBED = () => process.env.HEMWEB_YOUTUBE_OEMBED || 'https://www.youtube.com/oembed';
async function youtubeInfo(input, userId) {
  const v = youtube(input);
  if (!v) throw err(400, 'This is not a YouTube address');
  const name = `youtube-${v.id}.jpg`;
  let poster = db.get().prepare("SELECT * FROM media WHERE original = ? AND role = 'poster' ORDER BY id DESC").get(name);
  let title = '';
  try {
    const r = await fetch(`${YT_OEMBED()}?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + v.id)}`, { signal: AbortSignal.timeout(8000) });
    if (r.ok) title = String((await r.json()).title || '').slice(0, 200);
  } catch { /* the title is a nicety */ }
  if (!poster) {
    for (const size of ['maxresdefault', 'sddefault', 'hqdefault']) {
      try {
        const r = await fetch(`${YT_IMG()}/vi/${v.id}/${size}.jpg`, { signal: AbortSignal.timeout(10000) });
        if (!r.ok) continue;
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length < 2000) continue; // YouTube's grey "no thumbnail" picture
        const saved = await images.store(buf, name, userId);
        db.get().prepare("UPDATE media SET role = 'poster', alt = ? WHERE id = ?").run(title, saved.id);
        poster = db.get().prepare('SELECT * FROM media WHERE id = ?').get(saved.id);
        break;
      } catch { /* the next size */ }
    }
  }
  return { id: v.id, start: v.start, title, poster: poster ? '/uploads/' + poster.filename : null };
}

// ---------- for rendering: what the library knows about a file ----------
const find = (url) => {
  const m = /^\/uploads\/([^/?#]+)$/.exec(String(url || ''));
  return m ? db.get().prepare('SELECT * FROM media WHERE filename = ?').get(m[1]) || null : null;
};

// the thumbnail stored for a YouTube video (when its address was pasted in the editor)
const youtubePoster = (id) => {
  const p = /^[A-Za-z0-9_-]{11}$/.test(String(id || '')) ? db.get().prepare("SELECT filename FROM media WHERE original = ? AND role = 'poster' ORDER BY id DESC").get(`youtube-${id}.jpg`) : null;
  return p ? '/uploads/' + p.filename : '';
};

module.exports = { TMP, settings, saveSettings, detect, kindOf, store, setPoster, usePoster, dropPoster, posterRows, youtube, youtubeInfo, youtubePoster, find };
