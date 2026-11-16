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

module.exports = { list, isEnabled, migrations, registerStatic, setupAll, info, disabledIds };
