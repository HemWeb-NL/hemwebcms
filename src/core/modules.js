'use strict';
/*
 * Module system.
 * A module is a plain object:
 *   {
 *     id, name, version, core?: true,          // core modules cannot be disabled
 *     description,
 *     permissions: { 'shop.orders': 'Manage orders', ... },
 *     migrations:  [{ id, version, description, up(db) }],
 *     blocks:      { typeName: { label, icon, fields, defaults, render(data, ctx) } },
 *     admin:       [{ id, label, icon, perm, order, group?, screen?, frame?, pinned? }],  // sections in /admin; perm: one
 *                                                      // permission or a list (any of them); screen: a path of the
 *                                                      // module's server-rendered screens (core/screens.js); frame:
 *                                                      // a page of the module shown in a frame (#/f/<path>);
 *                                                      // pinned: its group above the CMS's own groups
 *     loginLinks:  [{ label, url }],                   // the module's own sign-in pages, shown on the CMS's sign-in screen
 *     accounts:    { params(login), signIn(login, hash, req) },   // accounts of the module's own: signed in on the
 *                                                      // CMS's sign-in form (params: { salt, iterations, normalize? } for
 *                                                      // the browser's PBKDF2-SHA256; signIn: the CMS user id, or null)
 *     adminHome:   'section-id',                       // the admin opens on this section (#/), the dashboard moves to #/dashboard
 *     adminPlace:  { 'section-id': { group, order, pinned } },  // another module's section (e.g. 'calendar') in this
 *                                                      // module's group of the menu, at this place
 *     dashboard(req) → { tiles: [{ label, value, sub, href, alert }],          // parts of the admin's dashboard for this user
 *                        cards: [{ title, link: { label, href }, action: { label, href, icon }, empty,
 *                                  rows: [{ title, meta, value, href, meter: { value, max } }],
 *                                  chart: { series: [{ day: 'YYYY-MM-DD', value }], label, money } }] }
 *     settingsPanels: [{ id, title, description, icon, place: 'settings' | 'integrations', perm,   // settings of the
 *                        fields: [...] | (req) => [...],     // module as cards on Settings or Integrations (fields as
 *                        get(req) → values, save(values, req), // in blocks; type 'secret' is never sent back), each a
 *                        actions: [{ id, label, icon, run(values, req) → { message } }] }],  // shared live form
 *     strings: { nl: { English: Dutch }, fr: { … } },  // the module's texts in other languages (core/ui-i18n.js add):
 *                                                      // Dutch where src/i18n/nl.json has none; other languages for
 *                                                      // the website texts on a page in that language
 *     tests: { name, description, dir, files: ['test'], env: { NAME: value | null }, concurrency, timeout },  // the
 *                                                      // module's own tests (node --test) as a suite on Admin → Tests
 *     adminAssets: { scripts: [], styles: [] },        // files in assetsDir, loaded by the admin app
 *     assetsDir,                                       // served at /module-assets/<id>/
 *     crossSiteAllowed: [/^\/webhooks\//],              // paths other sites may post to (webhooks, server APIs)
 *     setup(ctx)   // ctx: { api, app, io, events, db, config, rbac, blocks, screens, security, render, modules, express, isEnabled }
 *   }
 * Built-in modules are listed below; extra modules are picked up from <site>/modules/<name>/index.js.
 */
const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');
const rbac = require('./rbac');
const blocks = require('./blocks');

const builtIn = [
  require('../modules/settings'),
  require('../modules/setup'),
  require('../modules/users'),
  require('../modules/notifications'),
  require('../modules/security'),
  require('../modules/tests'),
  require('../modules/updates'),
  require('../modules/auth'),
  require('../modules/pages'),
  require('../modules/blocks'),
  require('../modules/navigation'),
  require('../modules/media'),
  require('../modules/mail'),
  require('../modules/webmail'),
  require('../modules/forms'),
  require('../modules/newsletter'),
  require('../modules/blog'),
  require('../modules/support'),
  require('../modules/dropship'),
  require('../modules/freeimages'),
  require('../modules/search'),
  require('../modules/social'),
  require('../modules/tracking'),
  require('../modules/analytics'),
  require('../modules/shop'),
  require('../modules/calendar'),
  require('../modules/developer'),
  require('../modules/hemweb'),
];

function loadExternal() {
  const dir = path.join(config.ROOT, 'modules');
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const entry = path.join(dir, name, 'index.js');
    if (!fs.existsSync(entry)) continue;
    try {
      const req = require('module').createRequire(__filename); // runtime require, also in the bundled build
      const mod = req(entry);
      if (mod && mod.id) out.push({ ...mod, external: true });
    } catch (e) { console.error(`[modules] could not load ${name}: ${e.message}`); }
  }
  return out;
}

let all = null;
function list() {
  if (!all) all = [...builtIn, ...loadExternal()];
  return all;
}
function disabledIds() { return db.getSetting('modules_disabled', []) || []; }
function isEnabled(id) {
  const m = list().find(x => x.id === id);
  return !!m && (m.core || !disabledIds().includes(id));
}
function migrations() {
  return list().flatMap(m => (m.migrations || []).map(x => ({ ...x, module: m.id })));
}

// Registers permissions and blocks (safe to call before the DB is migrated).
function registerStatic() {
  for (const m of list()) {
    rbac.register(m.name, m.permissions || {});
    for (const [type, def] of Object.entries(m.blocks || {})) blocks.register(type, { ...def, module: m.id });
    // the module's own texts in other languages (10 Dec 2026): strings: { nl: { English: Dutch }, fr: {…} } (core/ui-i18n.js)
    if (m.strings && typeof m.strings === 'object') for (const [lang, map] of Object.entries(m.strings)) ui().add(lang, map);
  }
}
const ui = () => require('./ui-i18n');

function setupAll(ctx) {
  for (const m of list()) {
    if (typeof m.setup !== 'function') continue;
    // Routes of disabled modules stay mounted but answer 404, so toggling needs no restart.
    const gate = (req, res, next) => isEnabled(m.id) ? next() : res.status(404).json({ error: `Module ${m.name} is disabled` });
    // server-rendered admin screens at /admin/screen/<id> (core/screens.js)
    const screens = require('./screens').create(m);
    if (ctx.app) ctx.app.use(`/admin/screen/${m.id}`, gate, screens.outer);
    const before = ctx.api && ctx.api.stack ? ctx.api.stack.length : 0;
    m.setup({ ...ctx, gate, screens: screens.router, module: m, isEnabled: () => isEnabled(m.id) });
    // the routes this module added to the admin API, for the API reference (core/apidocs.js)
    if (ctx.api && ctx.api.stack) for (const layer of ctx.api.stack.slice(before)) layer.hemwebModule ||= m.id;
  }
}

function info() {
  return list().map(m => ({ id: m.id, name: m.name, version: m.version || config.CMS_VERSION, description: m.description || '',
    core: !!m.core, external: !!m.external, enabled: isEnabled(m.id), admin: m.admin || [], permissions: m.permissions || {} }));
}

// ---- modules added at runtime (site modules written by the HemWeb setup tools) ----
// Their routes go through one middleware that sits before the site's pages, so a module can be
// loaded or replaced without a restart. A replaced module's old routes disappear with its router.
const runtime = new Map();   // id → express router
const runtimeApis = new Map();   // id → its admin API router (for the API reference)
let runtimeCtx = null;
function attachRuntime(app, ctx) {
  runtimeCtx = ctx;
  app.use((req, res, next) => {
    const routers = [...runtime.values()];
    let i = 0;
    const step = (err) => { if (err) return next(err); const r = routers[i++]; if (!r) return next(); r(req, res, step); };
    step();
  });
}
// (Re)loads <site>/modules/<id>/index.js. Throws with a readable message when the module is invalid.
function loadRuntime(id) {
  if (!runtimeCtx) throw new Error('Modules can only be loaded once the CMS runs');
  const express = require('express');
  const dir = path.join(config.ROOT, 'modules', id);
  const req = require('module').createRequire(__filename);
  for (const k of Object.keys(req.cache)) if (k.startsWith(dir + path.sep)) delete req.cache[k];
  const mod = req(path.join(dir, 'index.js'));
  if (!mod || mod.id !== id) throw new Error(`index.js must export an object with id: '${id}'`);
  if (builtIn.some((m) => m.id === id)) throw new Error('That id belongs to a built-in module');
  list();
  all = all.filter((m) => m.id !== id).concat({ ...mod, external: true });
  rbac.register(mod.name || id, mod.permissions || {});
  for (const [type, def] of Object.entries(mod.blocks || {})) blocks.register(type, { ...def, module: id });
  const router = express.Router(), api = express.Router();
  api.use(express.json({ limit: '2mb' }));
  router.use('/admin/api', api);
  const gate = (q, s, n) => (isEnabled(id) ? n() : s.status(404).json({ error: `Module ${mod.name || id} is disabled` }));
  const screens = require('./screens').create(mod);
  router.use(`/admin/screen/${id}`, gate, screens.outer);
  if (typeof mod.setup === 'function') mod.setup({ ...runtimeCtx, app: router, api, gate, screens: screens.router, module: mod, isEnabled: () => isEnabled(id) });
  runtime.set(id, router);
  runtimeApis.set(id, api);
  // module: the loaded module itself (not enumerable, so it never ends up in a JSON answer)
  return Object.defineProperty({ id, name: mod.name || id, blocks: Object.keys(mod.blocks || {}), permissions: Object.keys(mod.permissions || {}) }, 'module', { value: mod, enumerable: false, configurable: true });
}
function unloadRuntime(id) {
  try { require('../modules/hemweb/apps').stopApp(id); } catch {}
  runtime.delete(id);
  runtimeApis.delete(id);
  all = list().filter((m) => m.id !== id || m.core);
}

// a custom (site) module that is on and has its own route for this path, e.g. its own /sitemap.xml
function runtimeRoute(p) {
  for (const [id, router] of runtime) if (isEnabled(id) && (router.stack || []).some((l) => l.route && [].concat(l.route.path).includes(p))) return id;
  return null;
}
// the admin API routers of the modules added at runtime: [{ id, router }]
const runtimeRouters = () => [...runtimeApis].filter(([id]) => isEnabled(id)).map(([id, router]) => ({ id, router }));
module.exports = { list, isEnabled, migrations, registerStatic, setupAll, info, disabledIds, attachRuntime, loadRuntime, unloadRuntime, runtimeRoute, runtimeRouters };
