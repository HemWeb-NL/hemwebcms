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

async function prepare({ log = console.log, seed = true, wizard = true } = {}) {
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
  else if (wizard) modules.list().find(m => m.id === 'setup').begin(log);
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
  // the admin has no <style> elements of its own: an injected one is refused (style attributes stay allowed); the
  // site's pages keep inline styles, their themes write their colours into the page (and so does a fixed block's preview)
  const adminStyles = /^\/admin(\/|$)/.test(req.path || '') && !/^\/admin\/fixed-preview\//.test(req.path);
  return [
    "default-src 'self'",
    "img-src 'self' data: blob: https:",
    // videos and music from the library; blob: lets the admin read a chosen file before uploading it (length, thumbnail)
    "media-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    ...(adminStyles ? ["style-src-elem 'self'", "style-src-attr 'unsafe-inline'"] : []),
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
  // no source maps on a site: from a .map the browser's developer tools rebuild the original source files of the
  // admin, the themes, the modules and the apps they run. Before everything else, so module apps get it too.
  app.use((req, res, next) => (/\.map$/i.test(req.path) ? res.status(404).type('text/plain').send('Not found') : next()));
  // gzip for pages, styles, scripts and JSON (a dependency; an install without it still starts)
  try { app.use(require('compression')()); } catch { console.warn('[cms] The "compression" package is missing (run npm install): responses are sent uncompressed.'); }
  // browser JavaScript goes out minified and obfuscated (src/core/obfuscate.js; HEMWEB_OBFUSCATE=off turns it off)
  app.locals.obfuscator = require('./core/obfuscate').createObfuscator({ cacheDir: path.join(config.DATA_DIR, 'cache', 'js') });
  app.use(app.locals.obfuscator.middleware());
  // TRUST_PROXY: a number of proxies (1 behind one Cloudflare tunnel or nginx), true/false, or addresses ("loopback, 10.0.0.1")
  const tp = String(process.env.TRUST_PROXY || 'loopback').trim();
  app.set('trust proxy', /^\d+$/.test(tp) ? Number(tp) : tp === 'true' ? true : tp === 'false' ? false : tp);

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
  // Modules add their own (crossSiteAllowed: [/^\/webhooks\//, …]): payment webhooks, APIs for other servers.
  const crossSiteAllowed = /^\/(admin\/auth\/callback\/|shop-api\/mollie\/webhook)/;
  const moduleCrossSite = () => modules.list().filter((m) => modules.isEnabled(m.id)).flatMap((m) => m.crossSiteAllowed || []);
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || crossSiteAllowed.test(req.path) || moduleCrossSite().some((r) => r.test(req.path))) return next();
    const site = db.getSetting('site', {}) || {};
    if (security.sameOrigin(req, [config.SITE_URL, site.public_url].filter(Boolean))) return next();
    security.audit('cross_site_request_blocked', { ip: req.ip, ua: req.get('user-agent'), detail: `${req.method} ${req.originalUrl} from ${req.get('origin') || req.get('referer')}` });
    res.status(403).json({ error: 'Cross-site request blocked' });
  });
  // apps that custom modules run in their own process (e.g. a Next.js app under /trade)
  app.use(require('./modules/hemweb/apps').proxy);
  app.use(rbac.attach);

  // ---------- static assets ----------
  const pub = config.PUBLIC_DIR;
  // a file whose address carries a fingerprint of its content (?v=…<8+ hex>, e.g. 1.12.0-fd24b7a3 or ccb38ef329) gets a
  // new address whenever it changes: a year in the browser's cache. A version number alone (?v=1.12.0) can stay the same
  // while the file changes (a fix within one version): those keep the week.
  const longCache = { maxAge: config.PRODUCTION ? '7d' : 0, index: false,
    setHeaders: (res) => { if (config.PRODUCTION && /[?&]v=[^&#]*[0-9a-f]{8,}/i.test(String(res.req?.originalUrl || ''))) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); } };
  // the version part of a module file's address: its version and a fingerprint of the file itself (size and time), so a
  // changed file is a new address even when the module's version stays the same
  const fileStamp = new Map();
  const stampOf = (file) => {
    try {
      const st = fs.statSync(file), key = `${file}|${st.size}|${st.mtimeMs}`;
      if (!fileStamp.has(key)) fileStamp.set(key, require('crypto').createHash('sha1').update(key).digest('hex').slice(0, 10));
      return fileStamp.get(key);
    } catch { return ''; }
  };
  app.use('/fonts', express.static(path.join(pub, 'fonts'), { maxAge: '365d', immutable: true }));
  // the syntax highlighter of the manual (core/highlight.js), for the API reference's examples in Help
  app.get('/admin/assets/highlight.js', (_req, res) => {
    const src = path.join(__dirname, 'core', 'highlight.js');   // source install; the built dist serves public/admin/highlight.js
    res.type('js').sendFile(fs.existsSync(src) ? src : path.join(pub, 'admin', 'highlight.js'));
  });
  app.get('/admin/assets/ops.js', (_req, res) => {
    const src = path.join(__dirname, 'core', 'ops.js');   // source install; the built dist serves public/admin/ops.js
    res.type('js').sendFile(fs.existsSync(src) ? src : path.join(pub, 'admin', 'ops.js'));
  });
  // the Dutch interface texts for the admin (window.HEMWEB_I18N), from the same dictionary the server uses
  const i18nJs = 'window.HEMWEB_I18N=' + JSON.stringify({ nl: require('./core/ui-i18n').ui() }).replace(/</g, '\\u003c') + ';';
  app.get('/admin/i18n.js', (_req, res) => res.type('js').set('Cache-Control', 'public, max-age=3600').send(i18nJs));
  // the admin's files: kept for a week when the address names their version (?v=, the admin page does), so an update
  // of the files (git pull, also within one CMS version) reaches every browser; without ?v= the browser asks every time
  const adminStatic = express.static(path.join(pub, 'admin'), longCache), adminFresh = express.static(path.join(pub, 'admin'), { maxAge: 0, index: false });
  app.use('/admin/assets', (req, res, next) => (req.query.v ? adminStatic : adminFresh)(req, res, next));
  // the shop's and the site's browser files: kept long only when the address names a version (?v=, core/asset-version.js),
  // otherwise the browser asks every time, so an update is never hidden behind a week-old copy (10 Dec 2026)
  const shopStatic = express.static(path.join(pub, 'shop'), longCache), shopFresh = express.static(path.join(pub, 'shop'), { maxAge: 0, index: false });
  const siteStatic = express.static(path.join(pub, 'site'), longCache), siteFresh = express.static(path.join(pub, 'site'), { maxAge: 0, index: false });
  app.use('/shop-assets', (req, res, next) => (req.query.v ? shopStatic : shopFresh)(req, res, next));
  app.use('/site-assets', (req, res, next) => (req.query.v ? siteStatic : siteFresh)(req, res, next));
  // a module's own files (module.assetsDir): its admin scripts and styles, images, …; kept for a week only when the
  // address names a version (?v=), like the admin's: a module's browser script imports its other files by plain
  // addresses, and those were kept for a week after an update (9 Dec 2026), so without ?v= the browser asks every time
  app.use('/module-assets/:id', (req, res, next) => {
    const m = modules.list().find((x) => x.id === req.params.id && x.assetsDir);
    if (!m || !modules.isEnabled(m.id)) return next();
    express.static(m.assetsDir, req.query.v ? longCache : { maxAge: 0, index: false })(req, res, next);
  });
  app.use('/theme/:id', (req, res, next) => {
    const t = themes.load(String(req.params.id).replace(/[^a-z0-9_-]/gi, ''));
    if (!t) return next();
    // a theme's stylesheet or script under an address without its fingerprint (another theme's stylesheet linked with
    // only the CMS's version, pepecoin.be's /theme/hemweb/shop.css?v=1.16.0) is asked again every time (a 304 while it
    // is the same): kept for a week, the shop's colour swatches came out as grey dashes after an update within one
    // version (15 Dec 2026). Fonts and images keep the week.
    const stale = /\.(css|m?js)$/i.test(req.path) && !/[?&]v=[^&#]*[0-9a-f]{8,}/i.test(req.originalUrl);
    express.static(t.assetDir, stale ? { maxAge: 0, index: false } : longCache)(req, res, next);
  });
  // the theme's favicon.svg; a theme without one leaves /favicon.ico to the site (a module's own favicon.ico)
  app.get('/favicon.ico', (req, res, next) => {
    const t = themes.active();
    if (t.assetDir && !fs.existsSync(path.join(t.assetDir, 'favicon.svg'))) return next();
    res.redirect(301, `/theme/${t.id}/favicon.svg`);
  });
  // modules may add lines (robots: () => ['Disallow: /x', 'Sitemap: …'])
  app.get('/robots.txt', (_req, res) => {
    const extra = modules.list().filter((m) => typeof m.robots === 'function' && modules.isEnabled(m.id)).flatMap((m) => { try { return m.robots() || []; } catch { return []; } });
    res.type('text').send(['User-agent: *', 'Disallow: /admin', 'Disallow: /cart', 'Disallow: /order/', ...extra].join('\n') + '\n');
  });
  // security.txt (RFC 9116): where to report a security problem — the site's contact address (Settings), valid a year
  app.get(['/.well-known/security.txt', '/security.txt'], (req, res, next) => {
    const site = db.getSetting('site', {}) || {};
    const mail = String(site.security_email || site.email || '').trim();
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(mail)) return next();
    const base = (site.public_url || config.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const expires = new Date(Date.now() + 365 * 864e5); expires.setUTCHours(0, 0, 0, 0);
    const langs = [...new Set([site.language || 'en', 'en'])].join(', ');
    res.type('text').set('Cache-Control', 'public, max-age=86400')
      .send(`Contact: mailto:${mail}\nExpires: ${expires.toISOString().replace('.000Z', 'Z')}\nPreferred-Languages: ${langs}\nCanonical: ${base}/.well-known/security.txt\n`);
  });

  // ---------- admin ----------
  // the version in the addresses of the admin's files: the CMS version and what its files are now (size and time of
  // every file), so a changed file is a new address and no browser keeps an old copy
  const assetVersion = (() => {
    try {
      const h = require('crypto').createHash('sha1');
      const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else { const st = fs.statSync(p); h.update(`${p}|${st.size}|${st.mtimeMs}\n`); } } };
      walk(path.join(pub, 'admin'));
      for (const shared of ['ops.js', 'highlight.js']) { const f = path.join(__dirname, 'core', shared); if (fs.existsSync(f)) { const st = fs.statSync(f); h.update(`${st.size}|${st.mtimeMs}`); } }
      h.update(i18nJs);
      return `${config.CMS_VERSION}-${h.digest('hex').slice(0, 10)}`;
    } catch { return config.CMS_VERSION; }
  })();
  const adminShell = () => fs.readFileSync(path.join(pub, 'admin', 'index.html'), 'utf8').replace(/%VERSION%/g, assetVersion);
  app.get(['/admin', '/admin/'], (_req, res) => res.set('Cache-Control', 'no-store').type('html').send(adminShell()));

  const api = express.Router({ caseSensitive: true });   // /Users etc. must not reach the real /users handler
  api.use(express.json({ limit: '2mb' }));
  api.get('/version', (_req, res) => res.json({ version: config.CMS_VERSION }));
  api.get('/bootstrap', rbac.requireAuth, (req, res) => {
    // a site's module can put another module's section in its own group (module.adminPlace), e.g. the calendar
    const places = Object.assign({}, ...modules.list().filter((m) => modules.isEnabled(m.id) && m.adminPlace).map((m) => m.adminPlace));
    const placed = (a) => { const p = places[a.id]; return p ? { ...a, ...(p.group ? { group: String(p.group), pinned: !!p.pinned } : {}), ...(Number.isFinite(p.order) ? { order: p.order } : {}) } : a; };
    const sections = modules.info().filter(m => m.enabled).flatMap(m => m.admin.map(a => placed({ ...a, module: m.id })))
      // perm: one permission, or a list (any of them)
      .filter(a => !a.perm || [].concat(a.perm).some(p => rbac.can(req.user, p))).sort((a, b) => (a.order || 0) - (b.order || 0))
      // Integrations: only when a module has a panel there for this user
      .filter(a => a.id !== 'integrations' || panelsFor(req.user, 'integrations').length);
    const site = db.getSetting('site', {}) || {};
    // a module's start screen for the admin (module.adminHome: the id of one of its sections), when this user may open it
    const homeMod = modules.list().find((m) => modules.isEnabled(m.id) && m.adminHome);
    const homeSec = homeMod && sections.find((a) => a.module === homeMod.id && a.id === homeMod.adminHome);
    const home = homeSec ? (homeSec.frame ? '#/f' + homeSec.frame : homeSec.screen ? `#/s/${homeSec.module}${homeSec.screen}` : '#/' + homeSec.id) : null;
    // scripts and styles of modules for their screens in the admin (module.adminAssets: { scripts, styles } in assetsDir)
    const adminAssets = { scripts: [], styles: [] };
    for (const m of modules.list().filter((x) => modules.isEnabled(x.id) && x.adminAssets)) {
      for (const k of ['scripts', 'styles']) for (const f of m.adminAssets[k] || []) { const rel = String(f).replace(/^\/+/, ''), stamp = m.assetsDir ? stampOf(path.join(m.assetsDir, rel)) : ''; adminAssets[k].push(`/module-assets/${m.id}/${rel}?v=${encodeURIComponent(m.version || config.CMS_VERSION)}${stamp ? '-' + stamp : ''}`); }
    }
    res.json({ user: req.user, csrf: req.session.csrf, version: config.CMS_VERSION, sections, adminAssets, home, site: { name: site.name, home_page_id: site.home_page_id, language: site.language || 'en' },
      theme: { id: themes.active().id, templates: themes.active().templates, regions: themes.active().regions, menus: themes.active().menus },
      modules: modules.info().map(m => ({ id: m.id, enabled: m.enabled })) });
  });
  // settings of modules (module.settingsPanels): cards on Settings (place 'settings') and on Integrations (place
  // 'integrations'), each its own shared live form; the module keeps and checks its values (get / save / actions)
  const panelPerm = (p) => p.perm || 'settings.manage';
  const panelsFor = (user, place) => modules.list().filter((m) => modules.isEnabled(m.id)).flatMap((m) => (m.settingsPanels || [])
    .filter((p) => (!place || (p.place || 'settings') === place) && rbac.can(user, panelPerm(p))).map((p) => ({ m, p })));
  const panelOf = (req) => panelsFor(req.user).find((x) => x.m.id === req.params.module && x.p.id === req.params.id);
  for (const m of modules.list()) for (const p of m.settingsPanels || []) live.registerForm(`mod-${m.id}-${p.id}`, panelPerm(p));
  api.get('/module-settings', rbac.requireAuth, async (req, res) => {
    const panels = [];
    for (const { m, p } of panelsFor(req.user, req.query.place ? String(req.query.place) : null)) {
      try {
        panels.push({ module: m.id, id: p.id, place: p.place || 'settings', title: p.title, description: p.description || '', icon: p.icon || '', doc: `form:mod-${m.id}-${p.id}`,
          fields: typeof p.fields === 'function' ? await p.fields(req) : (p.fields || []), values: p.get ? (await p.get(req)) || {} : {},
          actions: (p.actions || []).map((a) => ({ id: a.id, label: a.label, icon: a.icon || '' })) });
      } catch (e) { console.error(`[settings] ${m.id}/${p.id}: ${e.message}`); }
    }
    res.set('Cache-Control', 'no-store').json({ panels });
  });
  api.put('/module-settings/:module/:id', rbac.requireAuth, async (req, res) => {
    const x = panelOf(req);
    if (!x || !x.p.save) return res.status(404).json({ error: 'Not found' });
    try {
      const values = await x.p.save(req.body || {}, req);
      require('./core/events').changed('settings', `${x.m.id}:${x.p.id}`, 'saved');
      res.json({ ok: true, values: values || (x.p.get ? await x.p.get(req) : {}) });
    } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
  });
  api.post('/module-settings/:module/:id/:action', rbac.requireAuth, async (req, res) => {
    const x = panelOf(req), a = x && (x.p.actions || []).find((y) => y.id === req.params.action);
    if (!a) return res.status(404).json({ error: 'Not found' });
    try { res.json({ ok: true, ...((await a.run(req.body || {}, req)) || {}) }); } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
  });
  // the dashboard's parts from modules (module.dashboard(req) → { tiles, cards }), for the signed-in user
  api.get('/dashboard', rbac.requireAuth, async (req, res) => {
    const parts = [];
    for (const m of modules.list().filter((x) => modules.isEnabled(x.id) && typeof x.dashboard === 'function')) {
      try {
        const d = await m.dashboard(req);
        if (d && ((d.tiles || []).length || (d.cards || []).length)) parts.push({ module: m.id, tiles: d.tiles || [], cards: d.cards || [] });
      } catch (e) { console.error(`[dashboard] ${m.id}: ${e.message}`); }
    }
    res.set('Cache-Control', 'no-store').json({ parts });
  });
  app.use('/admin/api', api);

  // express: the CMS's own, so a site module needs no packages of its own for routes and body parsers (ctx.express.urlencoded())
  const ctx = { app, api, io: null, live, render, themes, modules, allMigrations, db, config, rbac, express, blocks: require('./core/blocks'), i18n: require('./core/i18n'), events: require('./core/events'), security: require('./core/security') };
  return { app, api, ctx };
}

/**
 * serve(app) (optional, from the launcher): the site's own server instead of plain HTTP, e.g. HTTPS with its own
 * certificates → { server, port, host, also: [{ server, port, host }] (e.g. the HTTP → HTTPS redirect), url, close() }.
 * The CMS's own requests to itself (tests, internal calls) then go to a plain HTTP listener on 127.0.0.1.
 */
async function start({ port = config.PORT, log = console.log, serve = null } = {}) {
  // an update of the website that did not start three times is undone before anything of it loads (modules/updates/site.js)
  require('./modules/updates/site').applyPending(log);
  // the setup wizard is only offered after the modules have started: a module may bring an existing site (its users)
  await prepare({ log, wizard: false });
  const { app, api, ctx } = createApp();
  const own = typeof serve === 'function' ? serve(app) : null;
  const server = own ? own.server : http.createServer(app);
  const io = live.attach(server, { allowedOrigins: [config.SITE_URL, (db.getSetting('site', {}) || {}).public_url].filter(Boolean), trust: app.get('trust proxy fn') });
  ctx.io = io;
  ctx.server = server; // modules with their own websockets (another socket.io path) or upgrade handlers
  modules.setupAll(ctx);
  modules.list().find(m => m.id === 'setup').begin(log);
  // modules added while the CMS runs (written by the setup tools) are routed here, before the pages
  modules.attachRuntime(app, ctx);
  // the scripts on disk are obfuscated in the background, a few seconds after start
  if (app.locals.obfuscator.active) setTimeout(() => {
    const sub = (base) => { try { return fs.readdirSync(base).flatMap((d) => ['public', 'assets', 'admin'].map((x) => path.join(base, d, x))); } catch { return []; } };
    const dirs = [config.PUBLIC_DIR, path.join(config.CODE_DIR, 'public'), path.join(config.ROOT, 'public'),
      ...sub(path.join(config.ROOT, 'themes')), ...sub(path.join(config.CODE_DIR, 'themes')), ...sub(path.join(config.ROOT, 'modules')),
      ...modules.list().map((m) => m.assetsDir)];
    app.locals.obfuscator.warm(dirs).catch(() => {});
  }, Number(process.env.HEMWEB_OBFUSCATE_WARM_MS || 3000)).unref();
  const apps = require('./modules/hemweb/apps');
  apps.attachServer(server);
  apps.startAll(modules.list().filter((m) => modules.isEnabled(m.id)));

  // Site pages (after module routes such as /cart and /product/:slug)
  app.use(render.handler);
  app.use('/admin/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((req, res) => render.notFound(req, res));

  // Errors: JSON for APIs, a themed page otherwise
  app.use((e, req, res, _next) => {
    const status = e.status || (e.type === 'entity.too.large' ? 413 : 500);
    if (status >= 500) console.error(e);
    // a request the body parser could not read: a plain answer, the parser's own words stay in the log
    const parser = typeof e.type === 'string' && /^(entity\.|encoding\.|charset\.|request\.)/.test(e.type);
    const message = parser ? (status === 413 ? 'The request is too large' : 'Invalid request') : status >= 500 && config.PRODUCTION && !e.expose ? 'Something went wrong' : e.message;   // e.expose: a message written for the user (e.g. why the mail server refused)
    if (req.path.startsWith('/admin/api') || req.path.startsWith('/shop-api') || req.xhr) return res.status(status).json({ error: message, ...(e.current ? { current: e.current } : {}), ...(e.field ? { field: e.field } : {}) });
    try { render.custom(req, res, { title: 'Error', status, noindex: true, html: `<section class="page-head"><div class="wrap"><h1>Something went wrong</h1><p class="lead">${security.esc(message)}</p></div></section>` }); }
    catch { res.status(status).type('text').send(message); }
  });
  void api;

  setInterval(() => { try { security.purgeSessions(); } catch {} }, 3600e3).unref();

  // after a restart without a service manager, the old copy may still hold the port for a moment
  const listen = (srv, p, host) => new Promise((resolve, reject) => {
    const until = Date.now() + 30e3;
    const tryListen = () => {
      const onError = (e) => { if (e.code === 'EADDRINUSE' && process.env.HEMWEB_WAIT_FOR_PORT === '1' && Date.now() < until) setTimeout(tryListen, 500); else reject(e); };
      srv.once('error', onError);
      srv.listen(p, host || undefined, () => { srv.removeListener('error', onError); resolve(); });
    };
    tryListen();
  });
  // the launcher's own listeners first (an HTTPS certificate is fetched over HTTP), then the site
  for (const x of (own && own.also) || []) await listen(x.server, x.port, x.host);
  await listen(server, own ? own.port : port, own ? own.host : process.env.HOST);
  // the CMS's requests to itself: plain HTTP on this machine only (the site's own server may be HTTPS)
  let local = null;
  if (own) {
    local = http.createServer(app);
    // live editing on this listener too (the tests check it here): the same socket.io server, and its client file
    // (requests under /socket.io/ go to the engine, then its client file is served in front of that, as socket.io does)
    try {
      const eng = io.engine, under = io.path().replace(/\/$/, '') + '/', rest = local.listeners('request').slice();
      local.removeAllListeners('request');
      local.on('request', (req, res) => { if (req.url.startsWith(under)) eng.handleRequest(req, res); else for (const h of rest) h.call(local, req, res); });
      local.on('upgrade', (req, socket, head) => { if (req.url.startsWith(under)) eng.handleUpgrade(req, socket, head); else socket.destroy(); });
      if (typeof io.attachServe === 'function') io.attachServe(local);
    } catch (e) { log('[live] ' + e.message); }
    await listen(local, 0, '127.0.0.1');
  }
  require('./core/internal').setPort((local || server).address().port);
  // a CMS update that was just installed: this version starts, so the update is done
  let updated = false;
  // a CMS update from git (modules/updates): its tests run after this start
  try { const f = path.join(config.DATA_DIR, 'cms-update', 'run-tests'); if (fs.existsSync(f)) { fs.rmSync(f, { force: true }); updated = true; } } catch {}
  try { const u = require('./core/updater').confirm(); if (u) { updated = true; log(`[update] HemWeb CMS ${u.to} is running (was ${u.from})`); } } catch {}
  try { const u = require('./modules/updates/site').confirm(); if (u) { updated = true; log(`[update] the website runs ${String(u.to).slice(0, 10)} (was ${String(u.from).slice(0, 10)})`); } } catch {}
  // after an update of the CMS or the website: every test suite, a moment after the start (a failure becomes a notification)
  if (updated && process.env.NODE_ENV !== 'test' && process.env.HEMWEB_TESTS_AFTER_UPDATE !== 'off') {
    setTimeout(() => { try { const t = require('./modules/tests'); t.runAll(t.AFTER_UPDATE).catch(() => {}); } catch (e) { log('[tests] ' + e.message); } }, 30e3).unref();
  }
  log(own && own.url ? `HemWeb CMS ${config.CMS_VERSION} running on ${own.url} (port ${server.address().port}; admin: /admin)` : `HemWeb CMS ${config.CMS_VERSION} running on http://localhost:${server.address().port}  (admin: /admin)`);

  let stopping = false;
  const shutdown = async (code = 0) => {
    if (stopping) return; stopping = true;
    log('Saving open documents and shutting down…');
    try { await live.flushAll(); } catch {}
    io.close();
    try { if (own && own.close) own.close(); } catch {}
    for (const x of (own && own.also) || []) try { x.server.close(); } catch {}
    if (local) local.close();
    server.close(() => { db.close(); process.exit(code); });
    setTimeout(() => process.exit(code), 3000).unref();
  };
  process.once('SIGINT', () => shutdown(0));
  process.once('SIGTERM', () => shutdown(0));
  // a restart asked for in the CMS (Security → Maintenance): save, stop, and let the service start the CMS again
  process.on('hemweb:restart', (code) => shutdown(Number.isInteger(code) ? code : 1));
  return { server, app, io };
}

module.exports = { start, prepare, allMigrations };
