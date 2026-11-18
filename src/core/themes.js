'use strict';
// Themes live in <site>/themes/<id>/theme.js (+ assets/). They are site files: CMS updates
// replace the core but keep your themes. A theme declares menus, regions (fixed blocks used
// by the layout), templates, and a layout(ctx) function. It may override block renderers.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');

const dir = () => path.join(config.ROOT, 'themes');
// the site's own themes first, then the CMS's built-in ones (when the site is a project of its own, see config.CODE_DIR);
// list() offers the built-in ones only to a site without themes of its own
const dirs = () => [...new Set([dir(), path.join(config.CODE_DIR || config.ROOT, 'themes')])];
const where = (id) => dirs().find((d) => fs.existsSync(path.join(d, id, 'theme.js'))) || null;
const cache = new Map();

function load(id) {
  if (cache.has(id) && config.PRODUCTION) return cache.get(id);
  if (!/^[\w.-]+$/.test(String(id))) return null;
  const base = where(id);
  if (!base) return null;
  const file = path.join(base, id, 'theme.js');
  const req = require('module').createRequire(__filename); // runtime require, also in the bundled build
  if (!config.PRODUCTION) delete req.cache[req.resolve(file)];
  const t = { id, menus: { main: 'Main menu' }, regions: {}, templates: { default: 'Default' }, ...req(file) };
  t.assetDir = path.join(base, id, 'assets');
  cache.set(id, t);
  return t;
}
// the themes in a folder (a folder with a theme.js)
const idsIn = (d) => { try { return fs.readdirSync(d).filter((id) => fs.existsSync(path.join(d, id, 'theme.js'))); } catch { return []; } };
// a site with themes of its own offers only those (its look is its own); without any, the CMS's built-in ones
function list() {
  const own = idsIn(dir());
  const ids = own.length ? own : [...new Set(dirs().flatMap(idsIn))];
  return ids.map(load).filter(Boolean).map(t => ({ id: t.id, name: t.name || t.id, requires: t.requires || null, templates: t.templates, regions: t.regions, menus: t.menus }));
}
function active() {
  const id = (db.getSetting('site', {}) || {}).theme || 'hemweb';
  return load(id) || load('hemweb') || { id: 'none', layout: (c) => c.content, menus: {}, regions: {}, templates: { default: 'Default' } };
}

module.exports = { load, list, active, dir };
