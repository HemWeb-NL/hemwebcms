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

const MAX = 20 * 1024 * 1024;

module.exports = {
  id: 'media', name: 'Media', core: true,
  description: 'Image library for pages, blocks and products. Images are converted to WebP and resized on upload.',
  permissions: { 'media.manage': 'Upload and delete images' },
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
    const fail = (res, e) => res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong: ' + e.message });

    api.get('/media', rbac.requireAuth, (_req, res) => {
      // the library: the uploads, and the images that belong to the site's own files (read-only, from its modules)
      res.json({ media: d().prepare('SELECT * FROM media ORDER BY id DESC').all().map(images.row), site: images.builtIn() });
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
      const orig = images.originalPath(m);
      if (orig) fs.rmSync(orig, { force: true });
      for (const ext of ['jpg', 'png']) fs.rmSync(path.join(images.EMAIL_DIR, path.parse(path.basename(m.filename)).name + '.' + ext), { force: true });
      res.json({ ok: true });
    });
  },
};
