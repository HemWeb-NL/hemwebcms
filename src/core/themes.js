'use strict';
// Themes live in <site>/themes/<id>/theme.js (+ assets/). They are site files: CMS updates
// replace the core but keep your themes. A theme declares menus, regions (fixed blocks used
// by the layout), templates, and a layout(ctx) function. It may override block renderers.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');

const dir = () => path.join(config.ROOT, 'themes');
const cache = new Map();

function load(id) {
  if (cache.has(id) && config.PRODUCTION) return cache.get(id);
  const file = path.join(dir(), id, 'theme.js');
  if (!fs.existsSync(file)) return null;
  const req = require('module').createRequire(__filename); // runtime require, also in the bundled build
  if (!config.PRODUCTION) delete req.cache[req.resolve(file)];
  const t = { id, menus: { main: 'Main menu' }, regions: {}, templates: { default: 'Default' }, ...req(file) };
  t.assetDir = path.join(dir(), id, 'assets');
  cache.set(id, t);
  return t;
}
function list() {
  if (!fs.existsSync(dir())) return [];
  return fs.readdirSync(dir()).map(load).filter(Boolean).map(t => ({ id: t.id, name: t.name || t.id, requires: t.requires || null, templates: t.templates, regions: t.regions, menus: t.menus }));
}
function active() {
  const id = (db.getSetting('site', {}) || {}).theme || 'hemweb';
  return load(id) || load('hemweb') || { id: 'none', layout: (c) => c.content, menus: {}, regions: {}, templates: { default: 'Default' } };
}

module.exports = { load, list, active, dir };
