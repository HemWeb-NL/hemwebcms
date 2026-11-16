'use strict';
// Setup tools that let Claude build features, not just pages: the whole admin API (shop, forms,
// mail, menus, fixed blocks, settings), the customer's uploaded files, the site as visitors see
// it, and custom site modules (code) for what the CMS doesn't do yet. Modules are written only on
// the customer's own server; in the public demo (HEMWEB_DEMO=1) code can't be installed.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const config = require('../../core/config');
const mods = () => require('../../core/modules');   // lazy: core/modules loads this module
const internal = require('../../core/internal');
const files = require('./files');
const db = require('../../core/db');

const err = (status, message) => Object.assign(new Error(message), { status });
const DEMO = () => process.env.HEMWEB_DEMO === '1';
// the API Claude may not use: accounts, roles, sign-in, setup, system (updates, backups), this module
const DENY = /^\/(users|roles|auth|auth-settings|sessions|security|setup|system|hemweb)(\/|$)/;
const MOD_DIR = () => path.join(config.ROOT, 'modules');
const BACKUPS = () => path.join(config.DATA_DIR, 'module-backups');
const OK_EXT = /\.(js|cjs|json|css|html|svg|txt|md)$/;

const GUIDE = `A site module is a folder with index.js (CommonJS) that exports:
{ id, name, version, description,
  permissions: { 'delivery.manage': 'Manage deliveries' },          // shown under Roles
  blocks: { 'delivery-check': { label, icon, group, description, fields: [...], defaults: {}, render(data, ctx) { return html } } },
  setup(ctx) { ... } }
Fields: { name, type: text|textarea|richtext|image|number|checkbox|select (options: [[value,label]])|link|page|list (fields: [...]) , label }.
render(data, ctx): return HTML; escape with ctx.h.esc(); ctx.lang is the page language; ctx.edit is true in the editor; ctx.f('field') marks a field as editable.
setup(ctx): ctx.app = Express router for public routes (forms, JSON, pages), ctx.api = router under /admin/api (signed-in admins; protect with ctx.rbac.requirePerm('x.y')),
ctx.db.get() = better-sqlite3 database (create your tables with CREATE TABLE IF NOT EXISTS <id>_<name> in setup), ctx.db.getSetting/setSetting(key, value) for settings,
ctx.io = socket.io server (use your own namespace: ctx.io.of('/<id>')), ctx.blocks.helpers.esc for escaping, ctx.render.custom(req, res, { title, html }) renders a full page in the site's theme,
ctx.gate = middleware that answers 404 while the module is disabled. Serve browser files with ctx.app.use('/m/<id>', require('express').static(__dirname + '/public')).
Only require Node built-ins and express or socket.io; never require CMS files. Page scripts must be files (no inline <script>: the Content-Security-Policy blocks them); inline styles are fine.
Payments: use the webshop (shop products + checkout) instead of your own. Validate every input, rate-limit public POST routes, and never trust prices from the browser.`;

function register(tool, getApi) {
  tool('api_reference', 'Lists the admin API of this CMS (method and path) that cms_api can call: pages, navigation, fixed blocks, block types, the webshop (settings, products, orders), forms, mail templates, media, settings and custom modules. Read it before using cms_api.', {}, null, () => {
    const out = [];
    const walk = (stack, prefix = '') => {
      for (const l of stack || []) {
        if (l.route) for (const m of Object.keys(l.route.methods)) { const p = prefix + l.route.path; if (!DENY.test(p)) out.push(`${m.toUpperCase()} ${p}`); }
      }
    };
    walk(getApi() && getApi().stack);
    return { endpoints: [...new Set(out)], note: 'Bodies are JSON. GET /shop/settings shows the shop settings; amounts are in cents.' };
  });

  tool('cms_api', 'Calls the admin API of this CMS as the site owner, e.g. { method: "POST", path: "/shop/products", body: {...} } or { method: "PUT", path: "/shop/settings", body: {...} }. Use api_reference for the paths. Accounts, roles, sign-in settings, setup and system are not available.', {
    method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'DELETE'] }, path: { type: 'string', description: 'Path under /admin/api, e.g. /shop/products' }, body: { type: 'object' },
  }, ['method', 'path'], async (a) => {
    const p = '/' + String(a.path || '').replace(/^\/+/, '').replace(/^admin\/api\//, '');
    if (DENY.test(p.split('?')[0]) || /\.\./.test(p)) throw err(403, 'That part of the CMS is not available to the setup tools');
    const r = await internal.call(String(a.method || 'GET').toUpperCase(), p, a.body);
    return { status: r.status, response: r.json };
  });

  tool('view_page', 'Fetches a page of the site as a visitor sees it (status and the page text, or HTML with html: true), to check your work.', {
    path: { type: 'string', description: 'e.g. / or /bestellen' }, html: { type: 'boolean' },
  }, ['path'], async (a) => {
    const p = '/' + String(a.path || '/').replace(/^\/+/, '');
    const r = await internal.page(p);
    const main = (/<main[\s\S]*?<\/main>/.exec(r.html) || [r.html])[0];
    return { status: r.status, location: r.location || undefined,
      title: (/<title>([^<]*)/.exec(r.html) || [])[1],
      [a.html ? 'html' : 'text']: a.html ? main.slice(0, 40000) : main.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 12000) };
  });

  // ---- the customer's files ----
  tool('list_files', 'Lists the files the customer uploaded in the chat: images (in the media library, usable in blocks by their url) and documents (read them with read_document).', {}, null, () => ({
    images: files.images(), documents: files.docs().map(({ stored, ...d }) => d),
  }));
  tool('view_image', 'Shows you an uploaded image (logo, photo) so you can describe it, pick colours from a logo or decide where it fits. Use its url in blocks.', { id: { type: 'number' } }, ['id'], (a) => {
    const im = files.image(a.id);
    if (!im) throw err(404, 'No image with that id');
    if (im.size > 4.5e6) return { name: im.name, url: im.url, note: 'Too large to view (over 4.5 MB); you can still use it by its url.' };
    if (im.mime === 'image/svg+xml') return { name: im.name, url: im.url, svg: im.buffer.toString('utf8').slice(0, 60000) };
    return { name: im.name, url: im.url, image: { data: im.buffer.toString('base64'), mime: im.mime } };
  });

  // ---- logos ----
  tool('create_logo', `Saves a logo or icon you designed as SVG code into the media library and, with use_as_site_logo, makes it the site logo (header, footer and, for a square mark, the browser tab icon).
Design it yourself as clean vector art: <svg viewBox="..."> with flat shapes in the brand colours, no images or external links (they are removed). A square mark (e.g. viewBox="0 0 64 64") sits next to the site name;
a wordmark (the name in the logo, e.g. viewBox="0 0 240 64") replaces it: set includes_name. For text use a font stack every device has ("Georgia, 'Times New Roman', serif" or "Helvetica, Arial, sans-serif") with font-weight.
Keep it simple and readable at 40 px high. Make two or three different ideas when the customer asks for a logo, save each (use_as_site_logo only for the chosen one), and let them pick. A logo the customer uploaded can be set with { media_id }.`, {
    svg: { type: 'string', description: 'The complete SVG file' }, name: { type: 'string', description: 'File name, e.g. "logo-bloemerij-round"' },
    media_id: { type: 'number', description: 'Instead of svg: an image already in the media library (e.g. the customer\'s own logo)' },
    use_as_site_logo: { type: 'boolean' }, includes_name: { type: 'boolean', description: 'The logo shows the site name itself (a wordmark)' },
  }, [], (a) => {
    let saved;
    if (a.media_id) {
      const im = files.image(a.media_id);
      if (!im) throw err(404, 'No image with that id');
      saved = { id: +a.media_id, name: im.name, url: im.url };
    } else {
      if (!a.svg) throw err(400, 'Send the svg code (or a media_id)');
      saved = files.saveSvg(a.svg, (a.name || 'logo') + '.svg', null);
      if (saved.rejected) throw err(400, saved.reason);
    }
    if (a.use_as_site_logo) {
      const site = db.getSetting('site', {}) || {};
      db.setSetting('site', { ...site, logo: saved.url, logo_has_name: Boolean(a.includes_name) });
    }
    return { ...saved, site_logo: Boolean(a.use_as_site_logo), note: a.use_as_site_logo ? 'The site shows this logo now. Check it with view_page.' : 'Saved in the media library; not the site logo yet.' };
  });
  tool('read_document', 'Reads the text of an uploaded document (pdf, docx, xlsx, txt, md, csv, json, html): menus, price lists, product lists, texts.', { id: { type: 'number' } }, ['id'], (a) => {
    const d = files.document(a.id);
    if (!d) throw err(404, 'No document with that id');
    return d;
  });

  // ---- custom modules ----
  tool('list_modules', 'Lists the modules of this CMS (built-in and custom) with what they do and whether they are on.', {}, null, () => ({
    modules: mods().info().map((m) => ({ id: m.id, name: m.name, description: m.description, custom: m.external, enabled: m.enabled })),
    can_install_code: !DEMO(),
  }));
  tool('read_module', 'Returns the files of a custom module you wrote earlier.', { id: { type: 'string' } }, ['id'], (a) => {
    const dir = path.join(MOD_DIR(), String(a.id || ''));
    if (!/^[a-z][a-z0-9-]{2,30}$/.test(a.id) || !fs.existsSync(dir)) throw err(404, 'No custom module with that id');
    const out = {};
    const walk = (d, rel = '') => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = rel + e.name; if (e.isDirectory()) walk(path.join(d, e.name), r + '/'); else if (OK_EXT.test(e.name)) out[r] = fs.readFileSync(path.join(d, e.name), 'utf8'); } };
    walk(dir);
    return { id: a.id, files: out };
  });
  tool('write_module', `Installs (or replaces) a custom site module: a feature the CMS doesn't have, such as delivery by postal code, time slots, live delivery tracking, bookings or a custom calculator. Give all files of the module; they are checked, test-loaded and switched on without a restart. Then place its blocks on pages with create_page or update_page.\n\n${GUIDE}`, {
    id: { type: 'string', description: 'lowercase id, e.g. delivery' },
    files: { type: 'object', description: 'path → file content, e.g. { "index.js": "...", "public/track.js": "..." }', additionalProperties: { type: 'string' } },
  }, ['id', 'files'], (a) => {
    if (DEMO()) throw err(403, 'In the demo the CMS can be configured, but no code can be installed. Explain what you would build after the CMS is ordered, and configure what the built-in modules allow.');
    const id = String(a.id || '');
    if (!/^[a-z][a-z0-9-]{2,30}$/.test(id)) throw err(400, 'Use a lowercase id of 3–31 letters, digits and dashes');
    if (mods().list().some((m) => m.id === id && !m.external)) throw err(400, 'That id belongs to a built-in module');
    const list = Object.entries(a.files || {});
    if (!list.length || !a.files['index.js']) throw err(400, 'Give at least index.js');
    if (list.length > 40) throw err(400, 'At most 40 files');
    let total = 0;
    for (const [rel, content] of list) {
      if (typeof content !== 'string') throw err(400, `${rel}: content must be text`);
      if (!/^[a-zA-Z0-9_\-/.]+$/.test(rel) || rel.includes('..') || rel.startsWith('/') || !OK_EXT.test(rel)) throw err(400, `${rel}: use a relative path ending in .js, .json, .css, .html, .svg, .txt or .md`);
      total += Buffer.byteLength(content);
    }
    if (total > 600e3) throw err(400, 'The module is too big (over 600 KB)');
    // 1. write to a temporary folder and check every script
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-module-'));
    try {
      for (const [rel, content] of list) { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); }
      for (const [rel] of list.filter(([r]) => /\.(c?js)$/.test(r) && !r.startsWith('public/'))) {
        const c = spawnSync(process.execPath, ['--check', path.join(tmp, rel)], { encoding: 'utf8', timeout: 15e3 });
        if (c.status !== 0) throw err(400, `${rel} has a syntax error:\n${(c.stderr || '').split('\n').slice(0, 6).join('\n')}`);
      }
      // 2. load it in a separate process: the top level must not crash and must export the id
      const probe = spawnSync(process.execPath, ['-e', `const m = require(${JSON.stringify(path.join(tmp, 'index.js'))}); if (!m || m.id !== ${JSON.stringify(id)}) { console.error('index.js must export { id: ' + ${JSON.stringify(JSON.stringify(id))} + ', ... }'); process.exit(3); }`],
        { encoding: 'utf8', timeout: 15e3, cwd: config.ROOT, env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, NODE_PATH: path.join(config.ROOT, 'node_modules') } });
      if (probe.status !== 0) throw err(400, `index.js does not load:\n${(probe.stderr || probe.error?.message || '').split('\n').slice(0, 8).join('\n')}`);
      // 3. keep the previous version, put the new one in place and load it
      const dir = path.join(MOD_DIR(), id);
      let backup = null;
      fs.mkdirSync(MOD_DIR(), { recursive: true });
      if (fs.existsSync(dir)) { fs.mkdirSync(BACKUPS(), { recursive: true }); backup = path.join(BACKUPS(), `${id}-${Date.now()}`); fs.renameSync(dir, backup); }
      fs.cpSync(tmp, dir, { recursive: true });
      try {
        const loaded = mods().loadRuntime(id);
        return { ok: true, installed: loaded, files: list.map(([r]) => r), previous_version_kept: Boolean(backup) };
      } catch (e) {
        fs.rmSync(dir, { recursive: true, force: true });
        if (backup) { fs.renameSync(backup, dir); try { mods().loadRuntime(id); } catch {} } else mods().unloadRuntime(id);
        throw err(400, `The module failed while starting (the previous version is back): ${e.message}`);
      }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
  tool('remove_module', 'Switches off and removes a custom module (a copy is kept on the server).', { id: { type: 'string' } }, ['id'], (a) => {
    const id = String(a.id || ''), dir = path.join(MOD_DIR(), id);
    if (!/^[a-z][a-z0-9-]{2,30}$/.test(id) || !fs.existsSync(dir)) throw err(404, 'No custom module with that id');
    mods().unloadRuntime(id);
    fs.mkdirSync(BACKUPS(), { recursive: true });
    fs.renameSync(dir, path.join(BACKUPS(), `${id}-removed-${Date.now()}`));
    return { ok: true };
  });
}

module.exports = { register };
