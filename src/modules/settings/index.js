'use strict';
// Site settings, module switches and the System page (version, migrations, backups).
const fs = require('fs');
const path = require('path');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const migrator = require('../../core/migrator');

const DEFAULT_SITE = { name: 'Hemweb CMS', tagline: '', email: '', phone: '', address: '', theme: 'hemweb', home_page_id: null, language: 'en', public_url: '', theme_preset: '' };
const siteSettings = () => ({ ...DEFAULT_SITE, ...(db.getSetting('site', {}) || {}) });

module.exports = {
  id: 'settings', name: 'Settings & system', core: true,
  description: 'Site settings, modules, versions, migrations and backups.',
  permissions: { 'settings.manage': 'Change site settings and modules', 'system.update': 'View updates, migrations and backups' },
  admin: [
    { id: 'themes', label: 'Themes', icon: 'palette', perm: 'settings.manage', order: 25 },
    { id: 'settings', label: 'Settings', icon: 'sliders', perm: 'settings.manage', order: 90 },
    { id: 'system', label: 'System', icon: 'server', perm: 'system.update', order: 95 },
  ],
  siteSettings,

  setup({ api, modules, allMigrations, themes, live }) {
    live.registerForm('settings', 'settings.manage');
    api.get('/settings', rbac.requirePerm('settings.manage'), (_req, res) => {
      res.json({ site: siteSettings(), modules: modules.info(), themes: themes.list() });
    });

    api.put('/settings', rbac.requirePerm('settings.manage'), (req, res) => {
      const cur = siteSettings();
      const next = {};
      for (const k of Object.keys(DEFAULT_SITE)) next[k] = req.body[k] !== undefined ? req.body[k] : cur[k];
      for (const k of ['name', 'tagline', 'email', 'phone', 'address', 'language']) next[k] = String(next[k] ?? '').slice(0, 300);
      if (!themes.list().some(t => t.id === next.theme)) next.theme = 'hemweb';
      const presetIds = (themes.load(next.theme)?.presets || []).map(p => p.id);
      if (next.theme_preset && !presetIds.includes(next.theme_preset)) next.theme_preset = themes.load(next.theme)?.defaultPreset || '';
      next.home_page_id = next.home_page_id ? +next.home_page_id : null;
      next.public_url = String(next.public_url || '').trim().replace(/\/$/, '').slice(0, 200);
      if (next.public_url && !/^https?:\/\/[^\s/]+$/.test(next.public_url)) return res.status(400).json({ error: 'Public URL must look like https://www.example.com (no path)' });
      db.setSetting('site', next);
      res.json({ ok: true, site: next });
    });

    // Theme presets for the theme picker
    api.get('/themes', rbac.requirePerm('settings.manage'), (_req, res) => {
      const site = siteSettings();
      const t = themes.load(site.theme) || themes.active();
      res.json({ theme: t.id, current: site.theme_preset || t.defaultPreset, presets: (t.presets || []).map(p => ({ id: p.id, name: p.name, style: p.style, traits: p.traits, dark: p.dark, fonts: p.fonts, shape: p.shape, tokens: p.tokens })) });
    });
    api.put('/themes/preset', rbac.requirePerm('settings.manage'), (req, res) => {
      const site = siteSettings();
      const t = themes.load(site.theme) || themes.active();
      const p = (t.presets || []).find(x => x.id === req.body.preset);
      if (!p) return res.status(400).json({ error: 'Unknown theme' });
      db.setSetting('site', { ...site, theme_preset: p.id });
      live.io.to('admins').emit('theme:changed', { preset: p.id, name: p.name, by: req.user.name || req.user.email });
      res.json({ ok: true, preset: p.id });
    });

    api.put('/modules/:id', rbac.requirePerm('settings.manage'), (req, res) => {
      const m = modules.list().find(x => x.id === req.params.id);
      if (!m) return res.status(404).json({ error: 'Unknown module' });
      if (m.core) return res.status(400).json({ error: 'Core modules cannot be switched off' });
      const off = new Set(modules.disabledIds());
      req.body.enabled ? off.delete(m.id) : off.add(m.id);
      db.setSetting('modules_disabled', [...off]);
      res.json({ ok: true, modules: modules.info() });
    });

    // ---------- system ----------
    api.get('/system', rbac.requirePerm('system.update'), (_req, res) => {
      const st = migrator.status(db.get(), allMigrations());
      const backups = fs.readdirSync(config.BACKUP_DIR).filter(f => f.endsWith('.sqlite')).sort().reverse()
        .map(f => ({ file: f, size: fs.statSync(path.join(config.BACKUP_DIR, f)).size }));
      const history = db.get().prepare('SELECT * FROM _migrations ORDER BY applied_at, rowid').all();
      res.json({ ...st, history, backups, node: process.version, lastMigratedAt: migrator.meta.get(db.get(), 'last_migrated_at') });
    });

    api.post('/system/backup', rbac.requirePerm('system.update'), (_req, res) => {
      const v = config.CMS_VERSION;
      res.json({ file: path.basename(migrator.backup(db.get(), v, v)) });
    });

    api.get('/system/backups/:file', rbac.requirePerm('system.update'), (req, res) => {
      const f = path.basename(req.params.file);
      const full = path.join(config.BACKUP_DIR, f);
      if (!f.endsWith('.sqlite') || !fs.existsSync(full)) return res.status(404).end();
      res.download(full);
    });

    // Runs pending migrations without a restart (e.g. after installing an extra module).
    api.post('/system/migrate', rbac.requirePerm('system.update'), (_req, res, next) => {
      try { res.json(migrator.migrate(db.get(), allMigrations(), { log: console.log })); } catch (e) { next(e); }
    });
  },
};
