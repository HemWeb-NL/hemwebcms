'use strict';
// Site settings, module switches and the System page (version, migrations, backups).
const fs = require('fs');
const path = require('path');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const migrator = require('../../core/migrator');
const i18n = require('../../core/i18n');

const DEFAULT_SITE = { name: 'HemWeb CMS', tagline: '', email: '', phone: '', address: '', hours: '', opening: null, company_id: '', vat_id: '', theme: 'hemweb', home_page_id: null, language: 'en', public_url: '', logo: '', logo_has_name: false, theme_preset: '', languages: [], home_pages: {}, theme_custom: null };
const siteSettings = () => ({ ...DEFAULT_SITE, ...(db.getSetting('site', {}) || {}) });

module.exports = {
  id: 'settings', name: 'Settings & system', core: true,
  description: 'Site settings, modules, versions, migrations and backups.',
  permissions: { 'settings.manage': 'Change site settings and modules', 'system.update': 'View updates, migrations and backups' },
  admin: [
    { id: 'themes', label: 'Themes', icon: 'palette', perm: 'settings.manage', order: 35 },
    { id: 'settings', label: 'Settings', icon: 'sliders', perm: 'settings.manage', order: 90 },
    // the connections of modules with other services (module.settingsPanels with place 'integrations'): shown only when there are some
    { id: 'integrations', label: 'Integrations', icon: 'link', order: 92, group: 'Admin' },
    { id: 'system', label: 'System', icon: 'server', perm: 'system.update', order: 95 },
  ],
  siteSettings,

  setup({ api, modules, allMigrations, themes, live }) {
    live.registerForm('settings', 'settings.manage');
    live.registerForm('theme-editor', 'settings.manage');
    api.get('/settings', rbac.requirePerm('settings.manage'), (_req, res) => {
      res.json({ site: siteSettings(), modules: modules.info(), themes: themes.list() });
    });

    api.put('/settings', rbac.requirePerm('settings.manage'), (req, res) => {
      const cur = siteSettings();
      const next = {};
      for (const k of Object.keys(DEFAULT_SITE)) next[k] = req.body[k] !== undefined ? req.body[k] : cur[k];
      for (const k of ['name', 'tagline', 'email', 'phone', 'address', 'language', 'company_id', 'vat_id']) next[k] = String(next[k] ?? '').slice(0, 300);
      next.hours = String(next.hours ?? '').slice(0, 600);
      // opening hours: the week and an agenda of different days (the same format as the shop's ordering hours)
      try { next.opening = next.opening && typeof next.opening === 'object' ? require('../shop/local').normalizeHours(next.opening) : null; }
      catch (e) { return res.status(e.status || 400).json({ error: e.message }); }
      // the logo is an image from the media library (or a full https address); empty = the theme's own mark
      next.logo = String(next.logo ?? '').trim().slice(0, 300);
      if (next.logo && !/^\/uploads\/[\w.-]+$/.test(next.logo) && !/^https:\/\/[^\s"'<>]+$/.test(next.logo)) next.logo = '';
      next.logo_has_name = next.logo ? next.logo_has_name === true || next.logo_has_name === 'true' || next.logo_has_name === 'on' : false;
      next.theme_custom = cur.theme_custom;   // changed only through the theme editor
      if (!themes.list().some(t => t.id === next.theme)) next.theme = 'hemweb';
      const presetIds = (themes.load(next.theme)?.presets || []).map(p => p.id);
      if (next.theme_preset && next.theme_preset !== 'custom' && !presetIds.includes(next.theme_preset)) next.theme_preset = themes.load(next.theme)?.defaultPreset || '';
      next.home_page_id = next.home_page_id ? +next.home_page_id : null;
      if (!i18n.CODES.includes(next.language)) next.language = 'en';
      // extra languages: an array, or "en, de" from the settings form
      const extra = req.body.languages_extra !== undefined ? String(req.body.languages_extra).split(/[\s,]+/) : next.languages;
      next.languages = [...new Set((Array.isArray(extra) ? extra : []).map(x => String(x).trim().toLowerCase()).filter(x => i18n.CODES.includes(x) && x !== next.language))];
      // home page per extra language: home_page_<code> from the form, or home_pages
      const homes = {};
      for (const l of next.languages) { const v = req.body['home_page_' + l] ?? (next.home_pages || {})[l]; if (v) homes[l] = +v; }
      next.home_pages = homes;
      next.public_url = String(next.public_url || '').trim().replace(/\/$/, '').slice(0, 200);
      if (next.public_url && !/^https?:\/\/[^\s/]+$/.test(next.public_url)) return res.status(400).json({ error: 'Public URL must look like https://www.example.com (no path)' });
      // pages without a language belong to the current default: pin that before it can change
      db.get().prepare("UPDATE pages SET lang = ? WHERE lang = '' OR lang IS NULL").run(i18n.languages()[0]);
      db.setSetting('site', next);
      // every fixed block gets a copy per extra language to translate ("footer--en")
      if (next.languages.length) {
        const d = db.get();
        for (const f of d.prepare("SELECT key, name, draft, published FROM fixed_blocks WHERE key NOT LIKE '%--%'").all())
          for (const l of next.languages) d.prepare('INSERT OR IGNORE INTO fixed_blocks (key, name, draft, published) VALUES (?,?,?,?)').run(`${f.key}--${l}`, `${f.name} · ${l.toUpperCase()}`, f.draft, f.published);
      }
      require('../../core/events').changed('settings', 'site', 'saved');
      res.json({ ok: true, site: next });
    });

    // Theme presets for the theme picker
    api.get('/themes', rbac.requirePerm('settings.manage'), (_req, res) => {
      const site = siteSettings();
      const t = themes.load(site.theme) || themes.active();
      res.json({ theme: t.id, current: site.theme_preset || t.defaultPreset, editor: !!(t.presetsLib && t.presetsLib.custom), custom: site.theme_custom && t.presetsLib ? (() => { const p = t.presetsLib.custom(site.theme_custom); return { id: 'custom', name: 'Custom', style: p.style, traits: p.traits, dark: p.dark, fonts: p.fonts, shape: p.shape, tokens: p.tokens }; })() : null, presets: (t.presets || []).map(p => ({ id: p.id, name: p.name, style: p.style, traits: p.traits, dark: p.dark, fonts: p.fonts, shape: p.shape, tokens: p.tokens })) });
    });
    // ---- theme editor: own colours and styles on top of one of the presets ----
    const lib = () => { const t = themes.load(siteSettings().theme) || themes.active(); if (!t.presetsLib || !t.presetsLib.custom) throw Object.assign(new Error('This theme has no theme editor'), { status: 400 }); return t.presetsLib; };
    const cleanCustom = (L, c) => {
      c = c && typeof c === 'object' ? c : {};
      const p = L.custom(c);
      const spec = { ...p.spec }; delete spec.id; delete spec.name;
      return { base: p.base, spec };
    };
    api.get('/themes/custom', rbac.requirePerm('settings.manage'), (_req, res, next) => {
      try {
        const L = lib(), site = siteSettings();
        const saved = site.theme_custom || { base: site.theme_preset && site.theme_preset !== 'custom' ? site.theme_preset : L.DEFAULT };
        const p = L.custom(saved);
        // editor: a theme's own fields for its editor (presetsLib.EDITOR), else the CMS's (for the HemWeb theme)
        res.json({ custom: cleanCustom(L, saved), active: site.theme_preset === 'custom', options: L.OPTIONS, colors: L.COLORS, fonts: L.OPTIONS.fonts, editor: L.EDITOR || null,
          tokens: p.tokens, extra: p.extra, checks: L.checks(p), presets: L.PRESETS.map(x => ({ id: x.id, name: x.name, spec: x.spec })) });
      } catch (e) { next(e); }
    });
    api.post('/themes/custom/preview', rbac.requirePerm('settings.manage'), (req, res, next) => {
      try {
        const L = lib(), p = L.custom(req.body.custom);
        res.json({ css: L.css(p), classes: L.bodyClasses(p), tokens: p.tokens, checks: L.checks(p) });
      } catch (e) { next(e); }
    });
    api.put('/themes/custom', rbac.requirePerm('settings.manage'), (req, res, next) => {
      try {
        const L = lib(), site = siteSettings();
        const c = cleanCustom(L, req.body.custom);
        db.setSetting('site', { ...site, theme_custom: c, theme_preset: req.body.activate === false ? site.theme_preset : 'custom' });
        require('../../core/events').changed('theme', null, 'saved'); live.io.to('admins').emit('theme:changed', { preset: 'custom', name: 'Custom', by: req.user.name || req.user.email });
        res.json({ ok: true, custom: c, checks: L.checks(L.custom(c)) });
      } catch (e) { next(e); }
    });

    api.put('/themes/preset', rbac.requirePerm('settings.manage'), (req, res) => {
      const site = siteSettings();
      const t = themes.load(site.theme) || themes.active();
      if (req.body.preset === 'custom' && site.theme_custom) {
        db.setSetting('site', { ...site, theme_preset: 'custom' });
        require('../../core/events').changed('theme', null, 'saved'); live.io.to('admins').emit('theme:changed', { preset: 'custom', name: 'Custom', by: req.user.name || req.user.email });
        return res.json({ ok: true, preset: 'custom' });
      }
      const p = (t.presets || []).find(x => x.id === req.body.preset);
      if (!p) return res.status(400).json({ error: 'Unknown theme' });
      db.setSetting('site', { ...site, theme_preset: p.id });
      require('../../core/events').changed('theme', null, 'saved'); live.io.to('admins').emit('theme:changed', { preset: p.id, name: p.name, by: req.user.name || req.user.email });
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
      const full = require('../../core/backup');
      res.json({ ...st, history, backups, full: { job: full.view(), items: full.list(), folders: full.roots().map((d) => { const r = path.relative(config.ROOT, d); return !r ? '.' : r.startsWith('..') || path.isAbsolute(r) ? d : r; }) }, node: process.version, lastMigratedAt: migrator.meta.get(db.get(), 'last_migrated_at') });
    });

    // the full backup: the data folders as one ZIP (core/backup.js), in the background with its progress
    api.post('/system/full-backup', rbac.requirePerm('system.update'), (req, res, next) => {
      try { res.status(202).json({ job: require('../../core/backup').start({ by: req.user.name || req.user.email, site: siteSettings().name }) }); } catch (e) { next(e); }
    });
    api.get('/system/full-backup', rbac.requirePerm('system.update'), (_req, res) => {
      const full = require('../../core/backup');
      res.json({ job: full.view(), items: full.list() });
    });
    api.get('/system/full-backups/:file', rbac.requirePerm('system.update'), (req, res) => {
      const f = require('../../core/backup').file(req.params.file);
      if (!f) return res.status(404).end();
      res.download(f);
    });
    api.delete('/system/full-backups/:file', rbac.requirePerm('system.update'), (req, res) => {
      const f = require('../../core/backup').file(req.params.file);
      if (!f) return res.status(404).json({ error: 'Not found' });
      fs.rmSync(f, { force: true });
      res.json({ ok: true });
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
