'use strict';
/*
 * Analytics.
 * 1. Built-in, cookieless statistics. A visitor is counted with a hash of
 *    (daily random salt + IP + browser + site); the salt is replaced every day and the
 *    IP is never stored, so visitors cannot be followed across days or identified.
 *    Signed-in CMS users, bots and visitors who send Do Not Track / Global Privacy Control
 *    (optional) are not counted.
 *    Where visitors are comes from the browser's time zone (sent by the beacon), never from the IP address: a
 *    country and a place for the world map (geo.js).
 * 2. Google Analytics 4, configured in the CMS and loaded only after the visitor accepts
 *    statistics cookies in the built-in consent banner (Consent Mode v2 defaults to denied).
 */
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const { esc } = require('../../core/security');
const geo = require('./geo');

const DEFAULTS = {
  builtin: true, respect_dnt: true, exclude_signed_in: true, retention_days: 395,
  ga_enabled: false, ga_id: '', ga_require_consent: true,
  banner_text: 'We use analytics cookies to understand how this website is used. Is that okay?',
  privacy_url: '',
};
function settings() { return { ...DEFAULTS, ...(db.getSetting('analytics', {}) || {}) }; }
const gaOk = (id) => /^G-[A-Z0-9]{4,15}$/.test(id || '');
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|bingpreview|curl|wget|python|axios|node-fetch|go-http|java\/|monitor|uptime/i;
const today = () => new Date().toISOString().slice(0, 10);

function salt() {
  const day = today();
  let s = db.getSetting('analytics_salt', null);
  if (!s || s.day !== day) { s = { day, value: crypto.randomBytes(16).toString('hex') }; db.setSetting('analytics_salt', s); }
  return s.value;
}
function ua(u) {
  u = String(u || '');
  const browser = /Edg\//.test(u) ? 'Edge' : /OPR\/|Opera/.test(u) ? 'Opera' : /SamsungBrowser/.test(u) ? 'Samsung Internet' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'Other';
  const os = /Windows/.test(u) ? 'Windows' : /iPhone|iPad|iPod/.test(u) ? 'iOS' : /Android/.test(u) ? 'Android' : /Mac OS X/.test(u) ? 'macOS' : /CrOS/.test(u) ? 'ChromeOS' : /Linux/.test(u) ? 'Linux' : 'Other';
  return { browser, os, mobile: /Mobi|iPhone|Android.*Mobile/.test(u), tablet: /iPad|Tablet|Android(?!.*Mobile)/.test(u) };
}

// live visitors (in memory): visitor -> { path, at }
const live = new Map();
function liveNow() {
  const cutoff = Date.now() - 5 * 60e3, pages = {};
  for (const [k, v] of live) { if (v.at < cutoff) live.delete(k); else pages[v.path] = (pages[v.path] || 0) + 1; }
  return { count: live.size, pages: Object.entries(pages).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([p, n]) => ({ path: p, visitors: n })) };
}

module.exports = {
  id: 'analytics', name: 'Analytics', version: '1.3.0',
  description: 'Cookieless built-in statistics and optional Google Analytics 4 with a consent banner.',
  permissions: { 'analytics.view': 'View website statistics', 'analytics.settings': 'Configure analytics and Google Analytics' },
  admin: [{ id: 'analytics', label: 'Analytics', icon: 'chart', perm: 'analytics.view', order: 5 }],
  migrations: [{
    id: 'analytics_001_initial', version: '1.3.0', order: 20, description: 'Analytics: page views',
    up(d) {
      d.exec(`
        CREATE TABLE analytics_hits (
          id INTEGER PRIMARY KEY, day TEXT NOT NULL, ts INTEGER NOT NULL, path TEXT NOT NULL, referrer TEXT NOT NULL DEFAULT '',
          visitor TEXT NOT NULL, device TEXT NOT NULL DEFAULT '', browser TEXT NOT NULL DEFAULT '', os TEXT NOT NULL DEFAULT '',
          lang TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '');
        CREATE INDEX analytics_day ON analytics_hits(day);
        CREATE INDEX analytics_day_path ON analytics_hits(day, path);
      `);
      for (const r of d.prepare('SELECT id, permissions FROM roles').all()) {
        const p = JSON.parse(r.permissions || '[]');
        if (p.includes('pages.view') && !p.includes('analytics.view')) { p.push('analytics.view'); d.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(p), r.id); }
      }
    },
  }, {
    id: 'analytics_002_location', version: '1.13.1', order: 21, description: 'Analytics: the country and time zone of a page view, for the visitor map',
    up(d) {
      d.exec(`ALTER TABLE analytics_hits ADD COLUMN country TEXT NOT NULL DEFAULT '';
        ALTER TABLE analytics_hits ADD COLUMN tz TEXT NOT NULL DEFAULT '';
        CREATE INDEX IF NOT EXISTS analytics_day_tz ON analytics_hits(day, tz);`);
    },
  }],
  settings,

  // Scripts on public pages (never in the editor or previews)
  pageFoot(ctx) {
    if (ctx.draft || (ctx.req.query && ctx.req.query.cms_theme)) return '';
    const s = settings();
    let out = '';
    if (s.builtin) out += `<script src="/a/hw.js" defer${s.respect_dnt ? ' data-dnt="1"' : ''}></script>`;
    if (s.ga_enabled && gaOk(s.ga_id)) {
      out += `<script src="/a/consent.js" defer data-ga="${esc(s.ga_id)}" data-consent="${s.ga_require_consent ? '1' : '0'}" data-text="${esc(require('../../core/ui-i18n').tr(ctx.lang, s.banner_text))}" data-privacy="${esc(s.privacy_url)}"></script>`;
    }
    return out;
  },
  cspExtras(req) {
    if (req.path.startsWith('/admin')) return null;
    const s = settings();
    if (!s.ga_enabled || !gaOk(s.ga_id)) return null;
    return {
      script: ['https://www.googletagmanager.com'],
      connect: ['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://*.google.com'],
    };
  },

  setup({ app, api, io, gate, live: liveDocs }) {
    const d = () => db.get();
    liveDocs.registerForm('analytics-settings', 'analytics.settings');
    app.use('/a', express.static(path.join(config.PUBLIC_DIR, 'analytics'), { maxAge: config.PRODUCTION ? '1d' : 0, index: false }));

    // ---- collect ----
    let lastEmit = 0;
    const perVisitor = new Map();
    setInterval(() => perVisitor.clear(), 60e3).unref();
    app.post('/a/hit', gate, express.text({ type: '*/*', limit: '2kb' }), (req, res) => {
      res.status(204).end();
      try {
        const s = settings();
        if (!s.builtin) return;
        const agent = String(req.get('user-agent') || '');
        if (!agent || BOT.test(agent)) return;
        if (s.exclude_signed_in && req.user) return;
        if (s.respect_dnt && (req.get('dnt') === '1' || req.get('sec-gpc') === '1')) return;
        let b = {}; try { b = JSON.parse(req.body || '{}'); } catch { return; }
        let u; try { u = new URL(String(b.u || ''), 'http://x'); } catch { return; }
        const p = (u.pathname || '/').slice(0, 300);
        if (/^\/(admin|shop-api|a\/|uploads|theme|fonts)/.test(p)) return;
        const host = req.get('host') || '';
        let ref = '';
        try { const r = new URL(String(b.r || '')); if (r.host !== host) ref = r.hostname.replace(/^www\./, '').slice(0, 120); } catch {}
        const source = String(u.searchParams.get('utm_source') || u.searchParams.get('ref') || '').slice(0, 60).toLowerCase();
        const visitor = crypto.createHash('sha256').update(`${salt()}|${req.ip}|${agent}|${host}`).digest('hex').slice(0, 16);
        const n = (perVisitor.get(visitor) || 0) + 1; perVisitor.set(visitor, n);
        if (n > 60) return; // more than 60 page views a minute: not a person
        const info = ua(agent), w = +b.w || 0;
        const device = w ? (w < 768 ? 'Mobile' : w < 1100 ? 'Tablet' : 'Desktop') : info.mobile ? 'Mobile' : info.tablet ? 'Tablet' : 'Desktop';
        const lang = String(req.get('accept-language') || '').slice(0, 2).toLowerCase().replace(/[^a-z]/g, '');
        const where = geo.place(b.tz);
        d().prepare('INSERT INTO analytics_hits (day, ts, path, referrer, visitor, device, browser, os, lang, source, country, tz) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(today(), Date.now(), p, ref, visitor, device, info.browser, info.os, lang, source, where ? where.country : '', where ? where.tz : '');
        live.set(visitor, { path: p, at: Date.now() });
        if (Date.now() - lastEmit > 2000) { lastEmit = Date.now(); io.to('admins').emit('analytics:live', liveNow()); }
      } catch (e) { console.error('[analytics]', e.message); }
    });
    // retention
    const prune = () => { try { const s = settings(); d().prepare("DELETE FROM analytics_hits WHERE day < date('now', ?)").run(`-${Math.max(30, +s.retention_days || 395)} days`); } catch {} };
    setTimeout(prune, 10e3).unref(); setInterval(prune, 24 * 3600e3).unref();

    // ---- report ----
    // the world map: visitors per place (time zone), with its coordinates
    const places = (from, to) => d().prepare(`SELECT tz, country, COUNT(*) views, COUNT(DISTINCT day || visitor) visitors FROM analytics_hits
      WHERE day BETWEEN ? AND ? AND tz != '' GROUP BY tz ORDER BY visitors DESC LIMIT 300`).all(from, to)
      .map((r) => ({ ...r, ...geo.coords(r.tz) })).filter((r) => r.lat != null);
    api.get('/analytics/summary', gate, rbac.requirePerm('analytics.view'), (req, res) => {
      const days = Math.max(1, Math.min(365, parseInt(req.query.days, 10) || 30));
      const end = new Date(); const start = new Date(end.getTime() - (days - 1) * 864e5);
      const from = start.toISOString().slice(0, 10), to = end.toISOString().slice(0, 10);
      const prevFrom = new Date(start.getTime() - days * 864e5).toISOString().slice(0, 10);
      const q = (sql, ...a) => d().prepare(sql).all(from, to, ...a);
      const one = (sql, a, b) => d().prepare(sql).get(a, b);
      const totals = one('SELECT COUNT(*) views, COUNT(DISTINCT day || visitor) visitors FROM analytics_hits WHERE day BETWEEN ? AND ?', from, to);
      const prev = one('SELECT COUNT(*) views, COUNT(DISTINCT day || visitor) visitors FROM analytics_hits WHERE day >= ? AND day < ?', prevFrom, from);
      const singles = one(`SELECT COUNT(*) n FROM (SELECT day, visitor FROM analytics_hits WHERE day BETWEEN ? AND ? GROUP BY day, visitor HAVING COUNT(*) = 1)`, from, to).n;
      const byDay = new Map(q('SELECT day, COUNT(*) views, COUNT(DISTINCT visitor) visitors FROM analytics_hits WHERE day BETWEEN ? AND ? GROUP BY day').map(r => [r.day, r]));
      const series = [];
      for (let i = 0; i < days; i++) { const dd = new Date(start.getTime() + i * 864e5).toISOString().slice(0, 10); series.push(byDay.get(dd) || { day: dd, views: 0, visitors: 0 }); }
      const top = (col, extra = '') => q(`SELECT ${col} label, COUNT(*) views, COUNT(DISTINCT day || visitor) visitors FROM analytics_hits WHERE day BETWEEN ? AND ? ${extra} GROUP BY ${col} ORDER BY visitors DESC, views DESC LIMIT 10`);
      res.json({
        days, from, to, totals, previous: prev,
        bounce_rate: totals.visitors ? Math.round(singles / totals.visitors * 100) : 0,
        series, pages: top('path'), referrers: top('referrer', "AND referrer != ''"), sources: top('source', "AND source != ''"),
        devices: top('device'), browsers: top('browser'), os: top('os'), languages: top('lang', "AND lang != ''"),
        countries: top('country', "AND country != ''"), places: places(from, to),
        live: liveNow(),
      });
    });

    api.get('/analytics/settings', gate, rbac.requirePerm('analytics.settings'), (_req, res) => res.json({ settings: settings() }));
    api.put('/analytics/settings', gate, rbac.requirePerm('analytics.settings'), (req, res, next) => {
      try {
        const b = req.body || {}, s = settings();
        for (const k of ['builtin', 'respect_dnt', 'exclude_signed_in', 'ga_enabled', 'ga_require_consent']) if (b[k] !== undefined) s[k] = !!b[k];
        if (b.ga_id !== undefined) s.ga_id = String(b.ga_id).trim().toUpperCase();
        if (b.retention_days !== undefined) s.retention_days = Math.max(30, Math.min(3650, parseInt(b.retention_days, 10) || 395));
        if (b.banner_text !== undefined) s.banner_text = String(b.banner_text).slice(0, 400);
        if (b.privacy_url !== undefined) s.privacy_url = String(b.privacy_url).trim().slice(0, 200);
        if (s.privacy_url && !/^(https?:\/\/|\/)/.test(s.privacy_url)) throw Object.assign(new Error('Privacy page must be a path like /privacy or a full https:// address'), { status: 400 });
        if (s.ga_enabled && !gaOk(s.ga_id)) throw Object.assign(new Error('Enter a GA4 measurement ID like G-ABC123XYZ (Admin → Data streams in Google Analytics)'), { status: 400 });
        db.setSetting('analytics', s);
        res.json({ settings: s });
      } catch (e) { next(e); }
    });
  },
};
