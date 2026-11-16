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
 *     admin:       [{ id, label, icon, perm, order }],   // sections in /admin
 *     setup(ctx)   // ctx: { api, app, io, events, db, config, rbac, blocks, isEnabled }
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
  require('../modules/auth'),
  require('../modules/pages'),
  require('../modules/blocks'),
  require('../modules/navigation'),
  require('../modules/media'),
  require('../modules/mail'),
  require('../modules/forms'),
  require('../modules/analytics'),
  require('../modules/shop'),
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
  }
}

function setupAll(ctx) {
  for (const m of list()) {
    if (typeof m.setup !== 'function') continue;
    // Routes of disabled modules stay mounted but answer 404, so toggling needs no restart.
    const gate = (req, res, next) => isEnabled(m.id) ? next() : res.status(404).json({ error: `Module ${m.name} is disabled` });
    m.setup({ ...ctx, gate, module: m, isEnabled: () => isEnabled(m.id) });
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
  if (typeof mod.setup === 'function') mod.setup({ ...runtimeCtx, app: router, api, gate, module: mod, isEnabled: () => isEnabled(id) });
  runtime.set(id, router);
  return { id, name: mod.name || id, blocks: Object.keys(mod.blocks || {}), permissions: Object.keys(mod.permissions || {}) };
}
function unloadRuntime(id) {
  runtime.delete(id);
  all = list().filter((m) => m.id !== id || m.core);
}

module.exports = { list, isEnabled, migrations, registerStatic, setupAll, info, disabledIds, attachRuntime, loadRuntime, unloadRuntime };
