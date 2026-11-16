'use strict';
// Media library: image uploads (type checked by file signature, not by name).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const express = require('express');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');

const SIGNATURES = [
  { mime: 'image/jpeg', ext: 'jpg', test: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/gif', ext: 'gif', test: b => b.subarray(0, 4).toString('ascii') === 'GIF8' },
  { mime: 'image/webp', ext: 'webp', test: b => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
  { mime: 'image/avif', ext: 'avif', test: b => b.subarray(4, 12).toString('ascii').startsWith('ftypavi') },
];
const MAX = 10 * 1024 * 1024;

module.exports = {
  id: 'media', name: 'Media', core: true,
  description: 'Image library for pages, blocks and products.',
  permissions: { 'media.manage': 'Upload and delete images' },
  admin: [{ id: 'media', label: 'Media', icon: 'image', perm: 'media.manage', order: 30 }],

  setup({ app, api }) {
    // SVGs (logos) are cleaned when they are saved; served with a locked-down policy as a second guard
    app.use('/uploads', express.static(config.UPLOAD_DIR, { maxAge: '30d', immutable: true, index: false,
      setHeaders: (res, file) => { if (/\.svg$/i.test(file)) res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"); } }));
    const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX, files: 10 } });
    const d = () => db.get();

    api.get('/media', rbac.requireAuth, (_req, res) => {
      res.json({ media: d().prepare('SELECT * FROM media ORDER BY id DESC').all().map(m => ({ ...m, url: '/uploads/' + m.filename })) });
    });

    api.post('/media', rbac.requirePerm('media.manage'), upload.array('files', 10), (req, res) => {
      const saved = [], rejected = [];
      for (const file of req.files || []) {
        const sig = SIGNATURES.find(s => s.test(file.buffer));
        if (!sig) { rejected.push({ name: file.originalname, reason: 'Not a supported image (jpg, png, gif, webp, avif)' }); continue; }
        const base = path.parse(file.originalname).name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'image';
        const filename = `${base}-${crypto.randomBytes(4).toString('hex')}.${sig.ext}`;
        fs.writeFileSync(path.join(config.UPLOAD_DIR, filename), file.buffer);
        const r = d().prepare('INSERT INTO media (filename, original, mime, size, alt, uploaded_by) VALUES (?,?,?,?,?,?)')
          .run(filename, file.originalname.slice(0, 200), sig.mime, file.size, '', req.user.id);
        saved.push({ id: r.lastInsertRowid, filename, url: '/uploads/' + filename, mime: sig.mime, size: file.size });
      }
      res.status(saved.length ? 201 : 400).json({ saved, rejected, ...(saved.length ? {} : { error: rejected[0]?.reason || 'No files received' }) });
    });

    api.put('/media/:id', rbac.requirePerm('media.manage'), (req, res) => {
      d().prepare('UPDATE media SET alt = ? WHERE id = ?').run(String(req.body.alt || '').slice(0, 300), +req.params.id);
      res.json({ ok: true });
    });

    api.delete('/media/:id', rbac.requirePerm('media.manage'), (req, res) => {
      const m = d().prepare('SELECT * FROM media WHERE id = ?').get(+req.params.id);
      if (!m) return res.status(404).json({ error: 'Not found' });
      d().prepare('DELETE FROM media WHERE id = ?').run(m.id);
      fs.rmSync(path.join(config.UPLOAD_DIR, path.basename(m.filename)), { force: true });
      res.json({ ok: true });
    });
  },
};
