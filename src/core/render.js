'use strict';
// Server side rendering of pages through the active theme. Three modes:
//   public   published content only
//   preview  ?cms_preview=1, drafts without editor markers (signed-in users with pages.view)
//   edit     ?cms_edit=1, drafts with editor markers + frame script (pages.edit)
const blocks = require('./blocks');
const themes = require('./themes');
const rbac = require('./rbac');
const db = require('./db');
const config = require('./config');
const { esc } = require('./security');
const live = require('./realtime');

let pagesMod, navMod, fixedMod, modules;
function deps() {
  if (!pagesMod) {
    pagesMod = require('../modules/pages');
    navMod = require('../modules/navigation');
    fixedMod = require('../modules/blocks');
    modules = require('./modules');
  }
}

function mode(req) {
  if (req.query.cms_edit === '1' && rbac.can(req.user, 'pages.edit')) return 'edit';
  if ((req.query.cms_edit === '1' || req.query.cms_preview === '1') && rbac.can(req.user, 'pages.view')) return 'preview';
  return 'public';
}

function context(req, { page = null, title = '', description = '', noindex = false, m = 'public' } = {}) {
  deps();
  const theme = themes.active();
  const site = { name: 'Hemweb CMS', ...(db.getSetting('site', {}) || {}) };
  const edit = m === 'edit', draft = m !== 'public';
  const currentPath = req.path;
  const depth = { n: 0 };
  const ctx = {
    req, site, page, theme, edit, draft, version: config.CMS_VERSION,
    path: currentPath,
    // theme preset: the site setting, or a preview chosen in the admin (signed-in users only)
    preset: (req.query && req.query.cms_theme && rbac.can(req.user, 'settings.manage') ? String(req.query.cms_theme) : site.theme_preset) || theme.defaultPreset,
    title: title || page?.meta_title || page?.title || site.name,
    description: description || page?.meta_description || site.tagline || '',
    noindex: noindex || draft || !!(req.query && req.query.cms_theme),
    asset: (p) => `/theme/${theme.id}/${String(p).replace(/^\/+/, '')}?v=${config.CMS_VERSION}`,
    nav: (menu) => navMod.resolved(menu, { currentPath, edit: draft }),
    shopEnabled: modules.isEnabled('shop'),
    esc, h: blocks.helpers,
    fixed(key) {
      if (depth.n > 2) return '';
      const f = fixedMod.loadFixed(key);
      if (!f) return edit ? `<div class="cms-ph wrap">Fixed block "${esc(key)}" does not exist yet. Create it under Fixed blocks.</div>` : '';
      const list = draft ? (live.state('fixed:' + key)?.blocks || f.draft) : f.published;
      if (!list) return '';
      depth.n++;
      const html = blocks.renderList(list, ctx, 'fixed:' + key);
      depth.n--;
      return edit ? `<div class="cms-fixed" data-cms-fixed="${esc(key)}" data-cms-fixed-name="${esc(f.name)}">${html}</div>` : html;
    },
  };
  ctx.head = edit ? '<link rel="stylesheet" href="/admin/assets/frame.css">' : '';
  ctx.foot = (edit ? '<script src="/admin/assets/frame.js" defer></script>' : '') + (ctx.shopEnabled ? '<script src="/shop-assets/shop.js" defer></script>' : '');
  // Modules can add markup to every public page (analytics, consent banner, …)
  for (const mod of modules.list()) {
    if (!modules.isEnabled(mod.id)) continue;
    try {
      if (mod.pageHead) ctx.head += mod.pageHead(ctx) || '';
      if (mod.pageFoot) ctx.foot += mod.pageFoot(ctx) || '';
    } catch (e) { console.error(`[render] ${mod.id} page hook: ${e.message}`); }
  }
  return ctx;
}

function send(res, ctx, status = 200) {
  const html = ctx.theme.layout(ctx);
  res.status(status).set('Cache-Control', ctx.draft ? 'no-store' : 'no-cache').type('html').send(html);
}

function page(req, res, p, m) {
  const ctx = context(req, { page: p, m });
  const list = m === 'public' ? p.published : (live.state('page:' + p.id)?.blocks || p.draft);
  ctx.template = p.template || 'default';
  ctx.content = blocks.renderList(list || [], ctx, 'page:' + p.id);
  send(res, ctx);
}

function custom(req, res, { title, description, html, noindex, status = 200 }) {
  const ctx = context(req, { title, description, noindex, m: 'public' });
  ctx.template = 'default';
  ctx.content = html;
  send(res, ctx, status);
}

function notFound(req, res) {
  custom(req, res, { title: 'Page not found', noindex: true, status: 404, html: `<section class="page-head"><div class="wrap"><p class="eyebrow">404</p><h1>This page does not exist</h1><p class="lead">The page may have moved. Try the menu or go back to the <a href="/">home page</a>.</p></div></section>` });
}

// Express handler for all site pages
function handler(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  deps();
  const m = mode(req);
  const p = pagesMod.resolve(req.path, { draft: m !== 'public' });
  if (!p) return next();
  if (m === 'public' && !p.published) return next();
  page(req, res, p, m);
}

// Preview page for a single fixed block (used by the fixed block editor)
function fixedPreview(req, res, key, name) {
  const m = req.query.cms_edit === '1' && rbac.can(req.user, 'blocks.manage') ? 'edit' : 'preview';
  const ctx = context(req, { title: name, noindex: true, m });
  ctx.template = 'default';
  ctx.content = `<section class="page-head"><div class="wrap"><p class="eyebrow">Fixed block</p><h1>${esc(name)}</h1><p class="lead">Shown wherever this fixed block is placed.</p></div></section>` + ctx.fixed(key);
  send(res, ctx);
}

// Renders one block from a live document for the visual editor (edit markers on)
function liveBlock(owner, state, blockId, user) {
  deps();
  const [type, key] = [owner.slice(0, owner.indexOf(':')), owner.slice(owner.indexOf(':') + 1)];
  const page = type === 'page' ? pagesMod.load(+key) : null;
  const req = { path: page?.path || '/', query: { cms_edit: '1' }, user };
  const ctx = context(req, { page, m: 'edit' });
  const b = (state?.blocks || []).find(x => x.id === blockId);
  return b ? blocks.renderBlock(b, ctx, owner) : '';
}

module.exports = { handler, custom, notFound, context, mode, liveBlock, fixedPreview };
