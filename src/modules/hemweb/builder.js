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
const DENY = /^\/(users|roles|auth|auth-settings|sessions|security|setup|system|hemweb)(\/|$)/i;
const MOD_DIR = () => path.join(config.ROOT, 'modules');
const BACKUPS = () => path.join(config.DATA_DIR, 'module-backups');
const OK_EXT = /\.(js|cjs|mjs|ts|tsx|jsx|mts|cts|json|css|scss|html|svg|txt|md|yml|yaml)$/;
const apps = require('./apps');
// loads index.js in a separate process: the top level must not crash and must export the id
function probe(dir, id) {
  const r = spawnSync(process.execPath, ['-e', `const m = require(${JSON.stringify(path.join(dir, 'index.js'))}); if (!m || m.id !== ${JSON.stringify(id)}) { console.error('index.js must export { id: ' + ${JSON.stringify(JSON.stringify(id))} + ', ... }'); process.exit(3); } process.exit(0);`],
    { encoding: 'utf8', timeout: 30e3, cwd: dir, env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, NODE_PATH: path.join(config.ROOT, 'node_modules') } });
  return r.status === 0 ? null : `index.js does not load:\n${(r.stderr || r.error?.message || '').split('\n').slice(0, 8).join('\n')}`;
}

const GUIDE = `A site module is a folder with index.js (CommonJS) that exports:
{ id, name, version, description,
  permissions: { 'delivery.manage': 'Manage deliveries' },          // shown under Roles
  blocks: { 'delivery-check': { label, icon, group, description, fields: [...], defaults: {}, render(data, ctx) { return html } } },
  setup(ctx) { ... } }
Fields: { name, type: text|textarea|richtext|image|number|checkbox|select (options: [[value,label]])|link|page|list (fields: [...]) , label }.
render(data, ctx): return HTML; escape with ctx.h.esc(); ctx.lang is the page language; ctx.edit is true in the editor; ctx.f('field') marks a field as editable.
setup(ctx): ctx.app = Express router for public routes (forms, JSON, pages), ctx.api = router under /admin/api (signed-in admins; protect with ctx.rbac.requirePerm('x.y')),
ctx.db.get() = the site's SQLite database (the better-sqlite3 interface: prepare/run/get/all, transaction, exec) (create your tables with CREATE TABLE IF NOT EXISTS <id>_<name> in setup), ctx.db.getSetting/setSetting(key, value) for settings,
ctx.io = socket.io server (use your own namespace: ctx.io.of('/<id>')), ctx.blocks.helpers.esc for escaping, ctx.render.custom(req, res, { title, html }) renders a full page in the site's theme,
ctx.gate = middleware that answers 404 while the module is disabled. Serve browser files with ctx.app.use('/m/<id>', require('express').static(__dirname + '/public')).
Small modules: require Node built-ins, express or socket.io; never require CMS files. Page scripts must be files (no inline <script>: the Content-Security-Policy blocks them); inline styles are fine.

BIG FEATURES AND WHOLE APPLICATIONS ARE POSSIBLE. Never answer that something is too big for the CMS or needs another kind of project: build it as a module.
- npm packages: add a package.json with dependencies (registry versions such as "^5.4.0"; no git or file links). They are installed for this module only, without install scripts; the packages it runs with must have 0 known vulnerabilities (npm audit), so pick current versions.
- A build step: "scripts": { "build": "..." } runs after the install (tsc, esbuild, vite build, next build, tailwindcss …). TypeScript, React, Tailwind and the like all work this way.
- An app in its own process: export app: { path: '/trade', start: ['node_modules/next/dist/bin/next', 'start'], env: { KEY: 'value' } } from index.js. The CMS starts it with this Node.js (start = the arguments after node), sets PORT (listen on it, host 127.0.0.1), BASE_PATH (= path), DATA_DIR (a private folder for its data/SQLite) and NODE_ENV=production, restarts it when it crashes, and passes /trade and everything under it to it, WebSockets included, on the same domain as the site. The app must serve everything under its path (Next.js: basePath: '/trade' in next.config.js; Express: mount on BASE_PATH). It may use its own Content-Security-Policy; the CMS sign-in cookie is not passed to it, so it has its own accounts (or reads site data through ctx in index.js). Follow the build with build_status and look at app_status for its output when something does not work.
- Next.js recipe: dependencies next, react, react-dom (+ typescript, @types/react, @types/node as devDependencies), "scripts": { "build": "next build" }, next.config.js with basePath: '/<path>', the App Router in app/, and app: { path: '/<path>', start: ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1'] } (no -p: it reads PORT). Client components ('use client') for charts and live data; Zustand, Tailwind, Radix, TradingView Lightweight Charts and similar packages all work.
- index.js stays small CommonJS: { id, name, description, app, blocks?, setup?, crossSiteAllowed? }. Posts from other sites (payment or exchange webhooks) are blocked unless their path is listed, e.g. crossSiteAllowed: [/^\/trade\/api\/webhook$/]. A block can link to or embed the app on CMS pages; add the app's path to the menu with cms_api.
- Plan large apps in parts: write a working first version, check it with view_page and app_status, then extend it with further write_module calls (send all source files each time).

Money and finance: payments for products go through the webshop (shop products + checkout); never take card details yourself. Trading, exchange, wallet, betting or banking features are built with simulated (demo) balances and orders by default and say so on screen; real deposits, withdrawals and real-money trading need a licensed provider the customer connects later (keep that as a clear integration point). Market data: when the customer wants real prices, build it on request with a public market-data feed (e.g. a public exchange WebSocket/REST API, no keys in the browser) and keep a simulated feed as the fallback.
Validate every input, rate-limit public POST routes, hash passwords (crypto.scrypt), and never trust prices or balances from the browser.`;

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

  tool('cms_guide', 'Everything HemWeb CMS can do: every module (on or off) with what it does, how to use it with these tools, its block types and its admin API paths, plus how to work. Read it at the start of a conversation and whenever the customer asks for something you have not done before.', {}, null, () =>
    require('./guide').guide({ mods: mods(), api: getApi(), blocks: require('../../core/blocks') }));

  // ---- images from the internet (free licences), into the media library ----
  const viaApi = async (method, p, body) => {
    const r = await internal.call(method, p, body);
    if (r.status >= 400) throw err(r.status, (r.json && r.json.error) || `The CMS answered ${r.status}`);
    return r.json;
  };
  tool('find_images', 'Searches free photos and illustrations (Openverse and Wikimedia Commons). licence "free" (default): public domain and CC0, no credit needed; "attribution": also CC BY / BY-SA (then show the credit on the site). Returns thumbnails with source, id, title, maker and licence; add one with add_image.', {
    query: { type: 'string', description: 'What the image should show, in English works best, e.g. "fresh bread bakery"' },
    licence: { type: 'string', enum: ['free', 'attribution'] }, source: { type: 'string', enum: ['all', 'openverse', 'wikimedia'] }, page: { type: 'number' },
  }, ['query'], async (a) => {
    // a long search often finds nothing: then fewer words, so the AI gets photos instead of giving up
    const search = (q) => viaApi('GET', `/free-images/search?q=${encodeURIComponent(q)}&licence=${a.licence === 'attribution' ? 'attribution' : 'free'}&source=${encodeURIComponent(a.source || 'all')}&page=${+a.page || 1}`);
    const words = String(a.query || '').replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 8);
    let r = await search(words.join(' '));
    for (let n = Math.min(words.length - 1, 3); n >= 1 && !(r.items || []).length; n--) {
      const q = words.slice(0, n).join(' ');
      r = { ...(await search(q)), query_used: q };
    }
    if (!(r.items || []).length) r.hint = 'Nothing found: try one or two plain English words, e.g. "coffee" or "bakery".';
    else r.next = 'Pick one or more, add each with add_image { source, id, alt }, and put the url it returns in a block.';
    return r;
  });
  tool('add_image', 'Puts an image in the media library and returns its url for blocks, products and the logo: a result of find_images ({ source, id }), or an image address you found on the web ({ url, credit, license }: only images the customer may use, e.g. free stock sites or their own). Always give a short alt text describing the image.', {
    source: { type: 'string', enum: ['openverse', 'wikimedia'] }, id: { type: 'string' }, url: { type: 'string', description: 'https address of the image itself' },
    alt: { type: 'string' }, credit: { type: 'string' }, license: { type: 'string' },
  }, [], (a) => (a.source && a.id ? viaApi('POST', '/free-images/import', { source: a.source, id: String(a.id), alt: a.alt || '' })
    : a.url ? viaApi('POST', '/free-images/import-url', { url: a.url, alt: a.alt || '', credit: a.credit || '', license: a.license || '' })
      : Promise.reject(err(400, 'Give { source, id } from find_images, or { url }'))));

  // ---- dropshipping: supplier products into the shop ----
  tool('dropship_suppliers', 'The dropshipping suppliers (CJdropshipping, BigBuy, Printful, Printify, AliExpress): which are switched on and ready (their keys are filled in by the owner under Dropshipping → Settings), how orders go to each, and the price rules (markup, minimum profit, VAT, rounding).', {}, null, () => viaApi('GET', '/dropship/providers'));
  tool('dropship_search', 'Searches the catalogue of a dropshipping supplier. Returns products with id, title, image, cost and a suggested shop price. BigBuy has no keyword search: give a category (dropship_categories).', {
    provider: { type: 'string', enum: ['cj', 'bigbuy', 'printful', 'printify', 'aliexpress'] }, query: { type: 'string' }, page: { type: 'number' }, category: { type: 'string' },
  }, ['provider'], (a) => viaApi('GET', `/dropship/search?provider=${encodeURIComponent(a.provider)}&q=${encodeURIComponent(a.query || '')}&page=${+a.page || 1}&category=${encodeURIComponent(a.category || '')}`));
  tool('dropship_categories', 'The categories of a supplier (needed for a BigBuy search).', { provider: { type: 'string' } }, ['provider'], (a) => viaApi('GET', `/dropship/categories?provider=${encodeURIComponent(a.provider)}`));
  tool('dropship_product', 'One supplier product with its description, photos and variants (id, name, cost, stock, suggested price, and the shop product it was imported as).', { provider: { type: 'string' }, id: { type: 'string' } }, ['provider', 'id'],
    (a) => viaApi('GET', `/dropship/product?provider=${encodeURIComponent(a.provider)}&id=${encodeURIComponent(a.id)}`));
  tool('dropship_import', 'Adds a supplier product to the webshop: every chosen variant becomes a shop product with photos in the media library and the price from the markup rules (or price_cents incl. VAT you set). variants: "all" (default, up to max_variants), "cheapest", or a list of variant ids. Importing again updates the same shop products. Then show them on a page with the products block (by category).', {
    provider: { type: 'string' }, id: { type: 'string' }, variants: { description: '"all", "cheapest" or an array of variant ids' }, category: { type: 'string', description: 'Shop category, e.g. "Phone cases"' },
    price_cents: { type: 'number', description: 'Fixed price incl. VAT for every imported variant (then prices no longer follow the cost)' }, markup_pct: { type: 'number' }, max_variants: { type: 'number' },
    summary: { type: 'string', description: 'Short description for the product cards' }, description: { type: 'string', description: 'Your own product text (simple HTML) instead of the supplier\'s' }, active: { type: 'boolean' },
  }, ['provider', 'id'], (a) => viaApi('POST', '/dropship/import', a));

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
    // the images a visitor sees on the page, so the AI can check they are there
    const images = [...main.matchAll(/<img\b[^>]*>/g)].map((m) => ({ src: (/\ssrc="([^"]*)"/.exec(m[0]) || [])[1] || '', alt: (/\salt="([^"]*)"/.exec(m[0]) || [])[1] || '' }))
      .filter((x) => x.src && !/^data:/.test(x.src)).slice(0, 40);
    return { status: r.status, location: r.location || undefined,
      title: (/<title>([^<]*)/.exec(r.html) || [])[1], images,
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
  tool('read_module', 'Returns the source files of a custom module you wrote earlier (not node_modules or build output), and the state of its app if it has one.', { id: { type: 'string' } }, ['id'], (a) => {
    const dir = path.join(MOD_DIR(), String(a.id || ''));
    if (!/^[a-z][a-z0-9-]{2,30}$/.test(a.id) || !fs.existsSync(dir)) throw err(404, 'No custom module with that id');
    const out = {};
    let size = 0;
    const walk = (d, rel = '') => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const r = rel + e.name;
        if (e.isDirectory()) { if (!/^(node_modules|\..*|dist|out)$/.test(e.name) && !(rel === '' && e.name === 'build' && fs.existsSync(path.join(d, 'package.json')))) walk(path.join(d, e.name), r + '/'); }
        else if (OK_EXT.test(e.name) && e.name !== 'package-lock.json' && size < 3e6) { const c = fs.readFileSync(path.join(d, e.name), 'utf8'); size += c.length; out[r] = c; }
      }
    };
    walk(dir);
    return { id: a.id, files: out, app: apps.appInfo(a.id) || null };
  });
  tool('write_module', `Installs (or replaces) a custom site module: any feature the CMS doesn't have, from a delivery check or booking system to a complete web application (a trading platform, a dashboard, a portal, a game). Give all source files; they are checked, test-loaded and switched on without a restart. Small modules (plain JavaScript, no package.json) are installed at once. Modules with a package.json are installed as a build job: npm install (from the npm registry, without install scripts), npm audit (must be 0 vulnerabilities), npm run build when there is a build script, then switched on. The answer then has a job id: follow it with build_status until the state is done or failed, and fix and write again when it fails. Then place its blocks on pages with create_page or update_page, or link to the app's path.\n\n${GUIDE}`, {
    id: { type: 'string', description: 'lowercase id, e.g. delivery or trading' },
    files: { type: 'object', description: 'path → file content, e.g. { "index.js": "...", "package.json": "...", "app/page.tsx": "...", "public/track.js": "..." }. Never node_modules or build output.', additionalProperties: { type: 'string' } },
  }, ['id', 'files'], (a) => {
    if (DEMO()) throw err(403, 'In the demo the CMS can be configured, but no code can be installed. Explain what you would build after the CMS is ordered, and configure what the built-in modules allow.');
    const id = String(a.id || '');
    if (!/^[a-z][a-z0-9-]{2,30}$/.test(id)) throw err(400, 'Use a lowercase id of 3–31 letters, digits and dashes');
    if (mods().list().some((m) => m.id === id && !m.external)) throw err(400, 'That id belongs to a built-in module');
    const { list, pkg } = apps.checkFiles(a.files);
    // modules with packages or a build step: a background job (it takes minutes)
    const source = list.some(([r]) => /\.(tsx?|jsx|mts|cts)$/.test(r) && !r.startsWith('public/'));
    if (source && !apps.needsBuild(pkg)) throw err(400, 'TypeScript or JSX needs a package.json with a build script (e.g. "build": "tsc" or "next build") and the packages it uses');
    // (a module whose app runs is also replaced as a job: the app is stopped, swapped and started again)
    if (apps.needsBuild(pkg) || source || apps.apps.has(id)) {
      const job = apps.startBuild(id, a.files, { probe: (dir) => probe(dir, id), load: (x) => mods().loadRuntime(x), unload: (x) => mods().unloadRuntime(x) });
      return { ...job, next: 'Call build_status with this job id (it waits up to 50 seconds per call) until state is done or failed.' };
    }
    // 1. write to a temporary folder and check every script
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-module-'));
    try {
      for (const [rel, content] of list) { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); }
      for (const [rel] of list.filter(([r]) => /\.(c?js)$/.test(r) && !r.startsWith('public/'))) {
        const c = spawnSync(process.execPath, ['--check', path.join(tmp, rel)], { encoding: 'utf8', timeout: 15e3 });
        if (c.status !== 0) throw err(400, `${rel} has a syntax error:\n${(c.stderr || '').split('\n').slice(0, 6).join('\n')}`);
      }
      // 2. load it in a separate process: the top level must not crash and must export the id
      const bad = probe(tmp, id);
      if (bad) throw err(400, bad);
      // 3. keep the previous version, put the new one in place and load it
      const dir = path.join(MOD_DIR(), id);
      let backup = null;
      fs.mkdirSync(MOD_DIR(), { recursive: true });
      if (fs.existsSync(dir)) { fs.mkdirSync(BACKUPS(), { recursive: true }); backup = path.join(BACKUPS(), `${id}-${Date.now()}`); fs.renameSync(dir, backup); }
      fs.cpSync(tmp, dir, { recursive: true });
      try {
        const loaded = mods().loadRuntime(id);
        const app = loaded.module && loaded.module.app;
        if (app) apps.startApp(id, app).catch(() => {});
        return { ok: true, installed: loaded, files: list.map(([r]) => r), previous_version_kept: Boolean(backup), ...(app ? { app: 'starting: check it with app_status' } : {}) };
      } catch (e) {
        fs.rmSync(dir, { recursive: true, force: true });
        if (backup) { fs.renameSync(backup, dir); try { mods().loadRuntime(id); } catch {} } else mods().unloadRuntime(id);
        throw err(400, `The module failed while starting (the previous version is back): ${e.message}`);
      }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
  tool('build_status', 'Follows a build job of write_module: waits up to wait_seconds (max 50) for it to finish, then returns its state (queued, running, done, failed), the current step, the error and the last lines of the log.', {
    job: { type: 'string' }, wait_seconds: { type: 'number' },
  }, ['job'], (a) => apps.wait(String(a.job || ''), Math.max(0, Math.min(50, Number(a.wait_seconds ?? 45))) * 1000));
  tool('app_status', 'Shows the app process of a custom module (module.app): whether it runs, its path, restarts and the last lines of its output (errors). action "restart" starts it again, "stop" stops it until the module is written again or the CMS restarts.', {
    id: { type: 'string' }, action: { type: 'string', enum: ['status', 'restart', 'stop'] },
  }, ['id'], async (a) => {
    const id = String(a.id || '');
    const m = mods().list().find((x) => x.id === id && x.external);
    if (!m) throw err(404, 'No custom module with that id');
    if (!m.app) return { id, app: null, note: 'This module has no app process (module.app)' };
    if (a.action === 'stop') await apps.stopApp(id);
    if (a.action === 'restart') { try { await apps.startApp(id, m.app, { wait: true }); } catch (e) { return { id, error: e.message, app: apps.appInfo(id) }; } }
    return { id, app: apps.appInfo(id) || { running: false } };
  });
  tool('remove_module', 'Switches off and removes a custom module (a copy is kept on the server).', { id: { type: 'string' } }, ['id'], async (a) => {
    const id = String(a.id || ''), dir = path.join(MOD_DIR(), id);
    if (!/^[a-z][a-z0-9-]{2,30}$/.test(id) || !fs.existsSync(dir)) throw err(404, 'No custom module with that id');
    await apps.stopApp(id);
    mods().unloadRuntime(id);
    fs.mkdirSync(BACKUPS(), { recursive: true });
    fs.renameSync(dir, path.join(BACKUPS(), `${id}-removed-${Date.now()}`));
    return { ok: true };
  });
}

module.exports = { register };
