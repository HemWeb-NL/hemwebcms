'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');

const config = require('./core/config');
const db = require('./core/db');
const rbac = require('./core/rbac');
const security = require('./core/security');
const migrator = require('./core/migrator');
const modules = require('./core/modules');
const themes = require('./core/themes');
const render = require('./core/render');
const live = require('./core/realtime');
const coreMigrations = require('./migrations');

const allMigrations = () => [...coreMigrations, ...modules.migrations()];

async function prepare({ log = console.log, seed = true } = {}) {
  db.open();
  modules.registerStatic();
  const r = migrator.migrate(db.get(), allMigrations(), { log });
  if (r.applied.length) log(`[migrate] ${r.from ? `Upgraded site from ${r.from}` : 'Installed'} to ${config.CMS_VERSION} (${r.applied.length} migration${r.applied.length > 1 ? 's' : ''})`);
  const d = db.get();
  const users = () => d.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (config.ADMIN_EMAIL && config.ADMIN_PASSWORD) {
    // scripted install: administrator from .env, example website, no wizard
    await modules.list().find(m => m.id === 'users').seedAdmin(config.ADMIN_EMAIL, config.ADMIN_PASSWORD, log);
    if (seed && !process.env.HEMWEB_NO_SEED && d.prepare('SELECT COUNT(*) c FROM pages').get().c === 0) require('./seed').run(log);
  }
  if (users() > 0) { if (!db.getSetting('setup_complete', false)) db.setSetting('setup_complete', { at: new Date().toISOString(), version: config.CMS_VERSION, via: 'existing' }); }
  else modules.list().find(m => m.id === 'setup').begin(log);
  security.clientParams(); // makes sure the client salt exists
  return r;
}

function cspHeader(req) {
  // Modules may need extra sources (Firebase popup on /admin, Google Analytics on the site)
  const extra = { script: [], connect: [], frame: [], form: [] };
  for (const m of modules.list()) {
    if (!m.cspExtras || !modules.isEnabled(m.id)) continue;
    let x = null; try { x = m.cspExtras(req); } catch {}
    if (x) for (const k of Object.keys(extra)) extra[k].push(...(x[k] || []));
  }
  const j = (a) => (a && a.length ? ' ' + [...new Set(a)].join(' ') : '');
  return [
    "default-src 'self'",
    "img-src 'self' data: blob: https:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    `script-src 'self'${j(extra?.script)}`,
    `connect-src 'self'${j(extra?.connect)}`,
    `frame-src 'self'${j(extra?.frame)}`,
    "frame-ancestors 'self'",
    `form-action 'self'${j(extra?.form)}`,
    "base-uri 'self'",
    "object-src 'none'",
  ].join('; ');
}

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // gzip for pages, styles, scripts and JSON (a dependency; an install without it still starts)
  try { app.use(require('compression')()); } catch { console.warn('[cms] The "compression" package is missing (run npm install): responses are sent uncompressed.'); }
  app.set('trust proxy', process.env.TRUST_PROXY || 'loopback');

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': cspHeader(req),
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    });
    if (config.PRODUCTION) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });
  // Cross-site request protection for every state-changing request (also the ones without a session,
  // such as sign-in and checkout). Provider callbacks and the Mollie webhook come from other origins by design.
  const crossSiteAllowed = /^\/(admin\/auth\/callback\/|shop-api\/mollie\/webhook)/;
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || crossSiteAllowed.test(req.path)) return next();
    const site = db.getSetting('site', {}) || {};
    if (security.sameOrigin(req, [config.SITE_URL, site.public_url].filter(Boolean))) return next();
    security.audit('cross_site_request_blocked', { ip: req.ip, ua: req.get('user-agent'), detail: `${req.method} ${req.originalUrl} from ${req.get('origin') || req.get('referer')}` });
    res.status(403).json({ error: 'Cross-site request blocked' });
  });
  app.use(rbac.attach);

  // ---------- static assets ----------
  const pub = config.PUBLIC_DIR;
  const longCache = { maxAge: config.PRODUCTION ? '7d' : 0, index: false };
  app.use('/fonts', express.static(path.join(pub, 'fonts'), { maxAge: '365d', immutable: true }));
  app.get('/admin/assets/ops.js', (_req, res) => {
    const src = path.join(__dirname, 'core', 'ops.js');   // source install; the built dist serves public/admin/ops.js
    res.type('js').sendFile(fs.existsSync(src) ? src : path.join(pub, 'admin', 'ops.js'));
  });
  // the Dutch interface texts for the admin (window.HEMWEB_I18N), from the same dictionary the server uses
  const i18nJs = 'window.HEMWEB_I18N=' + JSON.stringify({ nl: require('./core/ui-i18n').ui() }).replace(/</g, '\\u003c') + ';';
  app.get('/admin/i18n.js', (_req, res) => res.type('js').set('Cache-Control', 'public, max-age=3600').send(i18nJs));
  app.use('/admin/assets', express.static(path.join(pub, 'admin'), longCache));
  app.use('/shop-assets', express.static(path.join(pub, 'shop'), longCache));
  app.use('/site-assets', express.static(path.join(pub, 'site'), longCache));
  app.use('/theme/:id', (req, res, next) => {
    const t = themes.load(String(req.params.id).replace(/[^a-z0-9_-]/gi, ''));
    if (!t) return next();
    express.static(t.assetDir, longCache)(req, res, next);
  });
  app.get('/favicon.ico', (req, res) => res.redirect(301, `/theme/${themes.active().id}/favicon.svg`));
  // modules may add lines (robots: () => ['Disallow: /x', 'Sitemap: …'])
  app.get('/robots.txt', (_req, res) => {
    const extra = modules.list().filter((m) => typeof m.robots === 'function' && modules.isEnabled(m.id)).flatMap((m) => { try { return m.robots() || []; } catch { return []; } });
    res.type('text').send(['User-agent: *', 'Disallow: /admin', 'Disallow: /cart', 'Disallow: /order/', ...extra].join('\n') + '\n');
  });

  // ---------- admin ----------
  const adminShell = () => fs.readFileSync(path.join(pub, 'admin', 'index.html'), 'utf8').replace(/%VERSION%/g, config.CMS_VERSION);
  app.get(['/admin', '/admin/'], (_req, res) => res.set('Cache-Control', 'no-store').type('html').send(adminShell()));

  const api = express.Router();
  api.use(express.json({ limit: '2mb' }));
  api.get('/version', (_req, res) => res.json({ version: config.CMS_VERSION }));
  api.get('/bootstrap', rbac.requireAuth, (req, res) => {
    const sections = modules.info().filter(m => m.enabled).flatMap(m => m.admin.map(a => ({ ...a, module: m.id })))
      .filter(a => !a.perm || rbac.can(req.user, a.perm)).sort((a, b) => a.order - b.order);
    const site = db.getSetting('site', {}) || {};
    res.json({ user: req.user, csrf: req.session.csrf, version: config.CMS_VERSION, sections, site: { name: site.name, home_page_id: site.home_page_id, language: site.language || 'en' },
      theme: { id: themes.active().id, templates: themes.active().templates, regions: themes.active().regions, menus: themes.active().menus },
      modules: modules.info().map(m => ({ id: m.id, enabled: m.enabled })) });
  });
  app.use('/admin/api', api);

  const ctx = { app, api, io: null, live, render, themes, modules, allMigrations, db, config, rbac, blocks: require('./core/blocks'), i18n: require('./core/i18n') };
  return { app, api, ctx };
}

async function start({ port = config.PORT, log = console.log } = {}) {
  await prepare({ log });
  const { app, api, ctx } = createApp();
  const server = http.createServer(app);
  const io = live.attach(server, { allowedOrigins: [config.SITE_URL, (db.getSetting('site', {}) || {}).public_url].filter(Boolean), trust: app.get('trust proxy fn') });
  ctx.io = io;
  modules.setupAll(ctx);
  // modules added while the CMS runs (written by the setup tools) are routed here, before the pages
  modules.attachRuntime(app, ctx);

  // Site pages (after module routes such as /cart and /product/:slug)
  app.use(render.handler);
  app.use('/admin/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((req, res) => render.notFound(req, res));

  // Errors: JSON for APIs, a themed page otherwise
  app.use((e, req, res, _next) => {
    const status = e.status || (e.type === 'entity.too.large' ? 413 : 500);
    if (status >= 500) console.error(e);
    const message = status >= 500 && config.PRODUCTION ? 'Something went wrong' : e.message;
    if (req.path.startsWith('/admin/api') || req.path.startsWith('/shop-api') || req.xhr) return res.status(status).json({ error: message, ...(e.current ? { current: e.current } : {}) });
    try { render.custom(req, res, { title: 'Error', status, noindex: true, html: `<section class="page-head"><div class="wrap"><h1>Something went wrong</h1><p class="lead">${security.esc(message)}</p></div></section>` }); }
    catch { res.status(status).type('text').send(message); }
  });
  void api;

  setInterval(() => { try { security.purgeSessions(); } catch {} }, 3600e3).unref();

  await new Promise((resolve) => server.listen(port, resolve));
  require('./core/internal').setPort(server.address().port);
  log(`Hemweb CMS ${config.CMS_VERSION} running on http://localhost:${server.address().port}  (admin: /admin)`);

  const shutdown = async () => {
    log('Saving open documents and shutting down…');
    try { await live.flushAll(); } catch {}
    io.close();
    server.close(() => { db.close(); process.exit(0); });
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return { server, app, io };
}

module.exports = { start, prepare, allMigrations };
