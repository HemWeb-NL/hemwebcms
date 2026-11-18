'use strict';
// Media library: image uploads (type checked by file signature, not by name). Uploads are converted to WebP,
// small images enlarged and very large ones scaled down (see images.js); the original is kept.
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const express = require('express');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const images = require('./images');
const av = require('./av');

const MAX = 20 * 1024 * 1024;

module.exports = {
  id: 'media', name: 'Media', core: true,
  description: 'Library of images, videos and music for pages, blocks and products. Images are converted to WebP and resized on upload; videos get a thumbnail.',
  permissions: { 'media.manage': 'Upload and delete images, videos and music' },
  admin: [{ id: 'media', label: 'Media', icon: 'image', perm: 'media.manage', order: 30 }],
  migrations: [{
    id: 'media_001_processing', version: '1.8.0', description: 'Image sizes, WebP conversion and kept originals',
    up(d) {
      d.exec(`
        ALTER TABLE media ADD COLUMN width INTEGER;
        ALTER TABLE media ADD COLUMN height INTEGER;
        ALTER TABLE media ADD COLUMN original_file TEXT;
        ALTER TABLE media ADD COLUMN original_mime TEXT;
        ALTER TABLE media ADD COLUMN original_size INTEGER;
        ALTER TABLE media ADD COLUMN original_width INTEGER;
        ALTER TABLE media ADD COLUMN original_height INTEGER;
        ALTER TABLE media ADD COLUMN processed TEXT;
        ALTER TABLE media ADD COLUMN legacy TEXT;
        CREATE INDEX media_legacy ON media(legacy);
        UPDATE media SET processed = 'vector' WHERE mime = 'image/svg+xml';
      `);
    },
  }, {
    id: 'media_002_video_audio', version: '1.10.0', description: 'Videos and music in the media library: length, thumbnails',
    up(d) {
      d.exec(`
        ALTER TABLE media ADD COLUMN duration REAL;
        ALTER TABLE media ADD COLUMN poster TEXT;
        ALTER TABLE media ADD COLUMN role TEXT;
        ALTER TABLE media ADD COLUMN parent_id INTEGER;
        CREATE INDEX media_parent ON media(parent_id);
      `);
    },
  }],

  // for modules: the same library (store an upload, take over images they already had, the list)
  library: {
    store: (buf, name, userId, alt) => images.store(buf, name, userId).then((r) => { if (alt) { db.get().prepare('UPDATE media SET alt = ? WHERE id = ?').run(String(alt).slice(0, 300), r.id); r.alt = String(alt).slice(0, 300); } return r; }),
    adopt: images.adopt,
    list: () => db.get().prepare('SELECT * FROM media ORDER BY id DESC').all().map(images.row),
    find: (filename) => images.row(db.get().prepare('SELECT * FROM media WHERE filename = ?').get(path.basename(String(filename || '')))) || null,
    dir: () => config.UPLOAD_DIR,
  },

  setup({ app, api }) {
    // the library moved to another folder (HEMWEB_UPLOAD_DIR): the images of the old one come along
    const old = path.join(config.DATA_DIR, 'uploads');
    if (path.resolve(old) !== path.resolve(config.UPLOAD_DIR)) {
      let moved = 0;
      for (const f of fs.existsSync(old) ? fs.readdirSync(old) : []) {
        const from = path.join(old, f), to = path.join(config.UPLOAD_DIR, f);
        try { if (fs.statSync(from).isFile() && !fs.existsSync(to)) { fs.copyFileSync(from, to); fs.rmSync(from, { force: true }); moved++; } } catch (e) { console.warn('[media] ' + f + ': ' + e.message); }
      }
      if (moved) console.log(`[media] ${moved} image(s) moved to ${config.UPLOAD_DIR}`);
    }
    // e-mails get a JPEG/PNG copy of a WebP (see mail/templates.js)
    app.get('/uploads/email/:stem', async (req, res, next) => {
      try {
        const c = await images.emailCopy(String(req.params.stem));
        if (!c) return next();
        res.setHeader('Content-Type', c.type); res.setHeader('Cache-Control', 'public, max-age=2592000'); res.setHeader('X-Content-Type-Options', 'nosniff');
        fs.createReadStream(c.file).pipe(res);
      } catch { next(); }
    });
    // an image that was optimised later got a new name: its old address redirects (links in old e-mails, search engines)
    app.get('/uploads/:name', (req, res, next) => {
      const name = path.basename(req.params.name);
      if (fs.existsSync(path.join(config.UPLOAD_DIR, name))) return next();
      const m = db.get().prepare('SELECT filename FROM media WHERE legacy = ?').get(name);
      if (!m) return next();
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.redirect(301, '/uploads/' + encodeURIComponent(m.filename));
    });
    // SVGs (logos) are cleaned when they are saved; served with a locked-down policy as a second guard
    app.use('/uploads', express.static(config.UPLOAD_DIR, { maxAge: '30d', immutable: true, index: false,
      setHeaders: (res, file) => { if (/\.svg$/i.test(file)) res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"); } }));
    const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX, files: 10 } });
    const d = () => db.get();
    const out = (m) => m && ({ ...images.row(m), kind: av.kindOf(m.mime) });
    const fail = (res, e) => res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong: ' + e.message });

    api.get('/media', rbac.requireAuth, (_req, res) => {
      // the library: the uploads, and the images that belong to the site's own files (read-only, from its modules)
      // thumbnails made for videos are part of their video, not listed on their own (?all=1 lists them too)
      const rows = d().prepare('SELECT * FROM media ORDER BY id DESC').all().filter((m) => _req.query.all === '1' || m.role !== 'poster');
      res.json({ media: rows.map(out), site: images.builtIn(), av: av.settings() });
    });

    // ---------- video, music and subtitles ----------
    fs.mkdirSync(av.TMP, { recursive: true });
    // half-finished uploads from before a restart
    try { for (const f of fs.readdirSync(av.TMP)) { const p = path.join(av.TMP, f); if (Date.now() - fs.statSync(p).mtimeMs > 864e5) fs.rmSync(p, { force: true }); } } catch { /* nothing to tidy */ }
    const avUpload = (req, res, next) => multer({ dest: av.TMP, limits: { fileSize: av.settings().max_mb * 1024 * 1024, files: 1, fields: 10 } }).single('file')(req, res, (e) => {
      if (!e) return next();
      if (req.file) fs.rmSync(req.file.path, { force: true });
      res.status(e.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: e.code === 'LIMIT_FILE_SIZE' ? `The file is larger than ${av.settings().max_mb} MB (the limit is set under Media)` : 'The upload could not be read' });
    });
    api.post('/media/av', rbac.requirePerm('media.manage'), avUpload, (req, res) => {
      if (!req.file) return res.status(400).json({ error: 'No file received' });
      try { res.status(201).json({ saved: out(av.store(req.file, req.user.id, req.body || {})) }); }
      catch (e) { if (req.file) fs.rmSync(req.file.path, { force: true }); if (!e.status) console.error('[media] ' + e.message); res.status(e.status || 500).json({ error: e.status ? e.message : 'The file could not be stored' }); }
    });
    api.get('/media/av/settings', rbac.requirePerm('media.manage'), (_req, res) => res.json({ settings: av.settings() }));
    api.put('/media/av/settings', rbac.requirePerm('media.manage'), (req, res) => res.json({ settings: av.saveSettings(req.body || {}) }));
    // a thumbnail for a video: a frame the browser took (or an own picture) as a file, or { url } of a library image
    const posterUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX, files: 1 } }).single('file');
    api.post('/media/:id/poster', rbac.requirePerm('media.manage'), (req, res, next) => posterUpload(req, res, (e) => (e ? res.status(400).json({ error: 'The thumbnail could not be read' }) : next())), async (req, res) => {
      const m = d().prepare('SELECT * FROM media WHERE id = ?').get(+req.params.id);
      if (!m || av.kindOf(m.mime) !== 'video') return res.status(404).json({ error: 'Video not found' });
      try {
        const url = req.file ? await av.setPoster(m, req.file.buffer, req.file.originalname && !/^blob$/i.test(req.file.originalname) ? req.file.originalname : null, req.user.id) : av.usePoster(m, req.body && req.body.url);
        res.json({ poster: url, media: out(d().prepare('SELECT * FROM media WHERE id = ?').get(m.id)) });
      } catch (e2) { res.status(e2.status || 500).json({ error: e2.status ? e2.message : 'The thumbnail could not be stored' }); }
    });
    // a YouTube video: its id, start, title and a thumbnail stored on this site
    api.post('/media/youtube', rbac.requirePerm('pages.edit', 'media.manage'), async (req, res) => {
      try { res.json(await av.youtubeInfo(req.body && req.body.url, req.user.id)); }
      catch (e) { if (!e.status) console.warn('[media] YouTube: ' + e.message); res.status(e.status || 502).json({ error: e.status ? e.message : 'YouTube could not be reached' }); }
    });

    api.post('/media', rbac.requirePerm('media.manage'), upload.array('files', 10), async (req, res) => {
      const saved = [], rejected = [];
      for (const file of req.files || []) {
        try { saved.push(await images.store(file.buffer, file.originalname, req.user.id)); }
        catch (e) { rejected.push({ name: file.originalname, reason: e.status ? e.message : 'The image could not be processed' }); }
      }
      res.status(saved.length ? 201 : 400).json({ saved, rejected, ...(saved.length ? {} : { error: rejected[0]?.reason || 'No files received' }) });
    });

    // settings and optimising images that were uploaded earlier
    api.get('/media/processing', rbac.requirePerm('media.manage'), (_req, res) => res.json({ settings: images.settings(), ...images.status() }));
    api.put('/media/processing', rbac.requirePerm('media.manage'), (req, res) => res.json({ settings: images.saveSettings(req.body || {}), ...images.status() }));
    api.post('/media/optimise', rbac.requirePerm('media.manage'), (req, res) => {
      try {
        res.status(202).json({ settings: images.settings(), ...images.optimiseAll(req.user, (job) => {
          require('../notifications').send({ type: 'content', perm: 'media.manage', title: '{} image(s) optimised', args: [job.done - job.errors.length],
            body: job.errors.length ? job.errors.length + ' could not be converted' : '', link: '#/media' });
        }) });
      } catch (e) { fail(res, e); }
    });

    api.get('/media/:id/original', rbac.requirePerm('media.manage'), (req, res) => {
      const m = d().prepare('SELECT * FROM media WHERE id = ?').get(+req.params.id);
      const file = images.originalPath(m);
      if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'There is no original of this image' });
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.download(file, path.parse(m.original || m.filename).name + path.extname(file));
    });

    api.put('/media/:id', rbac.requirePerm('media.manage'), (req, res) => {
      d().prepare('UPDATE media SET alt = ? WHERE id = ?').run(String(req.body.alt || '').slice(0, 300), +req.params.id);
      res.json({ ok: true });
    });

    api.delete('/media/:id', rbac.requirePerm('media.manage'), (req, res) => {
      const m = d().prepare('SELECT * FROM media WHERE id = ?').get(+req.params.id);
      if (!m) return res.status(404).json({ error: 'Not found' });
      // still used somewhere: only when asked again (force)
      const used = images.usage(m);
      if (used.length && req.query.force !== '1') return res.status(409).json({ error: 'This image is still used on the site: ' + used.join(', '), used });
      d().prepare('DELETE FROM media WHERE id = ?').run(m.id);
      fs.rmSync(path.join(config.UPLOAD_DIR, path.basename(m.filename)), { force: true });
      // a video's own thumbnails go with it; a thumbnail that is deleted is no longer a video's thumbnail
      av.dropPoster(m, null);
      d().prepare('UPDATE media SET poster = NULL WHERE poster = ?').run('/uploads/' + m.filename);
      const orig = images.originalPath(m);
      if (orig) fs.rmSync(orig, { force: true });
      for (const ext of ['jpg', 'png']) fs.rmSync(path.join(images.EMAIL_DIR, path.parse(path.basename(m.filename)).name + '.' + ext), { force: true });
      res.json({ ok: true });
    });
  },
};
