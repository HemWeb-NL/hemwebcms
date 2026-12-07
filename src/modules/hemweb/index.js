'use strict';
/*
 * HemWeb hosting integration. Only active on sites installed by HemWeb, which writes these
 * into .env (see the HemWeb README, "HemWeb CMS"):
 *   SETUP_TOKEN        the key for Claude's setup tools below, until the setup is marked done
 *   HEMWEB_URL         HemWeb's site       } or, on any site, the link code pasted in the admin
 *   HEMWEB_SITE_TOKEN  this site's key     } (HemWeb → Koppeling, link.js), which wins
 *   SMTP_*             the mail server HemWeb installed on this machine
 *
 *   GET  /setup?token=…            → the setup wizard (the link in the welcome email; no setup code any more)
 *   GET  /api/setup/tools          → the tools the AI may use        (Bearer SETUP_TOKEN)
 *   POST /api/setup/actions        → run one tool { tool, args }     (Bearer SETUP_TOKEN)
 *   POST /admin/api/hemweb/chat    → the wizard's chat step: relayed to HemWeb, which has
 *                                    the AI answer it (Ollama on HemWeb's own PC, its ai-bridge)
 *   GET  /admin/api/hemweb/activity → the AI's steps (tool calls) since a rev: the chat's steps and live preview
 *   POST /admin/api/hemweb/done    → tells HemWeb the setup is finished; locks the tools
 */
const crypto = require('crypto');
const express = require('express');
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const blocks = require('../../core/blocks');
const themes = require('../../core/themes');
const security = require('../../core/security');
const pages = require('../pages');
const i18n = require('../../core/i18n');
const chats = require('./chats');
const langArg = { type: 'string', description: 'Language code (e.g. nl, en); default: the site language' };
const langOk = (l) => (i18n.languages().includes(l) ? l : i18n.defaultLang());

// HemWeb's address and this site's key: the link set in the admin (HemWeb → Koppeling) or the installer's .env (link.js)
const link = require('./link');
const env = () => { const l = link.get(); return { setupToken: process.env.SETUP_TOKEN || '', url: l.url, siteToken: l.token, env: l.env }; };
const managed = () => Boolean(env().setupToken && env().url && env().siteToken);
// the setup with HemWeb is finished: the wizard said so (POST /hemweb/done), or HemWeb did (HEMWEB_SETUP_DONE=1, for a site that
// was set up before it was linked to HemWeb): then the AI assistant is in the menu instead of the setup chat
// or the setup was left open: the account was made more than LEFT_OPEN ago and the setup chat has been quiet as long
// (the wizard closed before "Finish"); then the site gets the assistant too, and HemWeb hears the setup is done
const LEFT_OPEN = Math.max(0, Number(process.env.HEMWEB_SETUP_LEFT_OPEN_MINUTES ?? 120)) * 60e3;
const ago = (t) => { const ms = Date.parse(String(t || '').replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(t || '')) ? '' : 'Z')); return Number.isFinite(ms) ? Date.now() - ms : 0; };
function leftOpen() {
  if (!managed()) return false;
  const sc = db.getSetting('setup_complete', null);
  if (!sc || ago(sc.at) < LEFT_OPEN) return false;
  let last = null; try { last = chats.latest('setup'); } catch { last = null; }
  return !last || ago(last.updated_at) >= LEFT_OPEN;
}
const done = () => {
  if (db.getSetting('hemweb_setup_done', false) || process.env.HEMWEB_SETUP_DONE === '1') return true;
  if (!leftOpen()) return false;
  db.setSetting('hemweb_setup_done', { at: new Date().toISOString(), via: 'left open' });
  fetch(env().url + '/api/setup-complete', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env().siteToken}` }, body: '{}', signal: AbortSignal.timeout(20e3) }).catch(() => {});
  return true;
};
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const err = (status, message) => Object.assign(new Error(message), { status });
const str = (v, max) => String(v ?? '').trim().slice(0, max);

// The local mail server HemWeb installed (used by the setup wizard instead of asking the customer)
function smtpFromEnv() {
  if (!process.env.SMTP_HOST) return null;
  return { host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), security: process.env.SMTP_SECURITY || (/^(127\.|localhost)/.test(process.env.SMTP_HOST) ? 'none' : 'starttls'),
    user: process.env.SMTP_USER || '', pass: process.env.SMTP_PASS || '', from_email: process.env.MAIL_FROM || process.env.SMTP_USER || '' };
}

// What the setup wizard may prefill on a HemWeb-installed site (no secrets)
function wizardInfo() {
  if (!managed()) return null;
  const smtp = smtpFromEnv();
  return {
    managed: true,
    language: ['en', 'nl', 'de'].includes(process.env.SITE_LANG) ? process.env.SITE_LANG : 'en',
    public_url: String(process.env.SITE_URL || '').replace(/\/$/, ''),
    owner: { name: process.env.OWNER_NAME || '', email: process.env.OWNER_EMAIL || '' },
    mail: smtp ? { host: smtp.host, from_email: smtp.from_email } : null,
    // the server's own mail server: the wizard asks for the email addresses and their passwords (mailboxes.js)
    mailboxes: require('./mailboxes').available() ? { domain: require('./mailboxes').domain(), reserved: require('./mailboxes').RESERVED } : null,
    chat: !done(),
  };
}

// ------------------------------------------------------------------ tools
// Claude works through these only. Every change goes to the page drafts and is published
// right away during setup (the site is new), with a revision so it can be undone.
const T = [];
// scope 'maintenance': only for HemWeb's maintenance keys (report.js), never in the setup or the editors' AI chat
const tool = (name, description, properties, required, run, scope = null) => T.push({ name, description, inputSchema: { type: 'object', properties, ...(required ? { required } : {}) }, run, scope });

function ctxFor(live, io) {
  const d = () => db.get();
  const site = () => db.getSetting('site', {}) || {};
  const changed = (id, kind) => { try { io && io.to('admins').emit('page:changed', { id, by: 'AI', kind }); live && live.invalidate('page:' + id, 'AI'); } catch {} };
  const writeDraft = async (id, list, publish) => {
    if (live) await live.flush('page:' + id);
    const content = JSON.stringify(blocks.normalize(list));
    d().prepare(`UPDATE pages SET draft = ?, draft_rev = draft_rev + 1, updated_at = datetime('now') WHERE id = ?`).run(content, id);
    if (publish) {
      d().prepare(`UPDATE pages SET published = draft, status = 'published', published_at = datetime('now') WHERE id = ?`).run(id);
      pages.revision('page', id, content, null, 'Set up with AI');
    }
    changed(id, publish ? 'published' : 'draft');
  };
  const pageOf = (args) => {
    const id = args.id ? +args.id : null;
    const p = id ? pages.load(id) : args.path ? pages.resolve(args.path, { draft: true }) : null;
    if (!p) throw err(404, 'Page not found');
    return p;
  };
  return { d, site, writeDraft, pageOf, changed };
}

const blockHelp = 'blocks: an array of { type, data }. Call list_block_types for the types and their fields. Rich text fields take simple HTML (p, h2, h3, ul, li, a, strong, em). Images: put the url that add_image returned (it starts with /uploads/) in an image field: hero.image, image.src, or cards items[].image. Links: { label, url }. The answer tells you how many images the page has and what could not be used.';

// The AI's blocks, made to fit before they are saved. A local model often gets the details wrong: an image given as
// its media-library id (5) becomes its address (/uploads/…), a link written as { text, href } or as a plain address
// becomes { label, url }, fields put next to "type" instead of in "data" are moved there. What can't be used is
// reported back in notes, so the model can correct it.
function fitBlocks(list) {
  const notes = [];
  const fileOf = (id) => { try { const r = db.get().prepare('SELECT filename FROM media WHERE id = ?').get(id); return r ? '/uploads/' + r.filename : null; } catch { return null; } };
  const known = (name) => { try { return Boolean(db.get().prepare('SELECT 1 FROM media WHERE filename = ?').get(name)); } catch { return false; } };
  const image = (v, where) => {
    if (v === undefined || v === null || v === '') return v;
    if (typeof v === 'object') v = v.url || v.src || v.id || '';
    const t = String(v).trim();
    if (/^\d+$/.test(t)) { const u = fileOf(+t); if (u) return u; notes.push(`${where}: there is no image ${t} in the media library; use the url from add_image`); return ''; }
    if (/^\/uploads\/[^\s"'<>]+$/.test(t) || /^https:\/\/[^\s"'<>]+$/.test(t)) return t;
    const bare = t.replace(/^\/?(uploads\/)?/, '');
    if (/^[\w.-]+\.(webp|jpe?g|png|gif|svg|avif)$/i.test(bare) && known(bare)) return '/uploads/' + bare;
    notes.push(`${where}: "${t.slice(0, 60)}" is not an image address; use the url from add_image (it starts with /uploads/)`);
    return '';
  };
  const link = (v) => {
    if (typeof v === 'string') return v.trim() ? { label: '', url: v.trim() } : null;
    if (v && typeof v === 'object') return { label: String(v.label ?? v.text ?? v.title ?? ''), url: String(v.url ?? v.href ?? v.link ?? '') };
    return v;
  };
  const fitData = (fields, data, where) => {
    if (!data || typeof data !== 'object') return data;
    const out = { ...data };
    for (const f of fields || []) {
      if (!(f.name in out)) continue;
      if (f.type === 'image') out[f.name] = image(out[f.name], `${where}.${f.name}`);
      else if (f.type === 'link') out[f.name] = link(out[f.name]);
      else if (f.type === 'list' && Array.isArray(out[f.name])) out[f.name] = out[f.name].map((it, i) => fitData(f.fields, it, `${where}.${f.name}[${i}]`));
    }
    return out;
  };
  const out = [];
  (Array.isArray(list) ? list : []).forEach((b, i) => {
    const def = b && blocks.get(b.type);
    if (!def) { notes.push(`block ${i + 1}: unknown type "${b && b.type}" left out (see list_block_types)`); return; }
    const data = b.data && typeof b.data === 'object' ? b.data : Object.fromEntries(Object.entries(b).filter(([k]) => !['type', 'id', 'hidden', 'data'].includes(k)));
    const names = (def.fields || []).map((f) => f.name);
    const unknown = Object.keys(data).filter((k) => !names.includes(k));
    if (unknown.length) notes.push(`block ${i + 1} (${b.type}): field${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')} ignored; its fields are ${names.join(', ')}`);
    out.push({ ...b, data: fitData(def.fields, data, `block ${i + 1} (${b.type})`) });
  });
  return { list: out, notes };
}
// how many images a page's blocks show
function imagesIn(list) {
  let n = 0;
  const walk = (fields, data) => { for (const f of fields || []) { const v = data && data[f.name]; if (f.type === 'image' && v) n++; else if (f.type === 'list' && Array.isArray(v)) v.forEach((it) => walk(f.fields, it)); } };
  for (const b of blocks.normalize(list)) walk((blocks.get(b.type) || {}).fields, b.data);
  return n;
}
const NO_IMAGES = 'This page has no images yet. find_images, add_image, then put its url in hero.image, an image block (src) or cards items[].image.';
const saved = (base, fitted, list) => {
  const images = imagesIn(list);
  return { ...base, images, ...(fitted.notes.length ? { notes: fitted.notes } : {}), ...(images ? {} : { hint: NO_IMAGES }) };
};

tool('get_site', 'The website as it is now: name, tagline, contact details, languages, theme, pages (with id, language, path, status and translation group) and the main menu per language.', {}, null, (_a, c) => {
  const s = c.site();
  const list = pages.all();
  const paths = pages.paths(list);
  const menus = {};
  for (const l of i18n.languages()) menus[l] = db.get().prepare('SELECT id, label, page_id, url, parent_id FROM nav_items WHERE menu = ? ORDER BY sort, id').all(i18n.keyFor('main', l));
  return { name: s.name, tagline: s.tagline, email: s.email, phone: s.phone, address: s.address, languages: i18n.languages(), default_language: i18n.defaultLang(), theme_preset: s.theme_preset,
    home_pages: Object.fromEntries(i18n.languages().map(l => [l, i18n.homeId(l)])),
    pages: list.map(p => ({ id: p.id, title: p.title, lang: i18n.langOf(p), path: paths.get(p.id) || null, status: p.status, parent_id: p.parent_id, translation_group: p.translation_of || p.id })), menu: menus[i18n.defaultLang()], menus };
});

tool('update_site', 'Change the site name, tagline or contact details.', {
  name: { type: 'string' }, tagline: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' }, address: { type: 'string' },
}, null, (a, c) => {
  const s = c.site();
  const next = { ...s };
  if (a.name !== undefined) { next.name = str(a.name, 120); if (!next.name) throw err(400, 'The site needs a name'); }
  for (const [k, max] of [['tagline', 300], ['email', 200], ['phone', 60], ['address', 300]]) if (a[k] !== undefined) next[k] = str(a[k], max);
  db.setSetting('site', next);
  return { ok: true, site: { name: next.name, tagline: next.tagline, email: next.email, phone: next.phone, address: next.address } };
});

tool('list_themes', 'The available looks (theme presets) with their style, and which one is active.', {}, null, (_a, c) => {
  const t = themes.load('hemweb');
  return { active: c.site().theme_preset || t?.defaultPreset, presets: (t?.presets || []).map(p => ({ id: p.id, name: p.name, style: p.style, dark: !!p.dark })) };
});

const THEME_COLORS = { accent: 'buttons and highlights', accent2: 'second accent (gradients)', page: 'page background', card: 'cards', ink: 'text', dark: 'dark areas and footer', hero_bg: 'hero background', head_bg: 'header background', foot_bg: 'footer background' };
tool('set_theme', `Change the look of the site: a theme preset (id from list_themes) and/or your own colours as hex codes, e.g. a brown look { accent: "#8B5A2B", page: "#F7F1EA", dark: "#3B2418" }. Colours: ${Object.entries(THEME_COLORS).map(([k, v]) => `${k} (${v})`).join(', ')}. With colours the site gets a custom theme based on the preset; text contrast is adjusted automatically.`, {
  id: { type: 'string', description: 'Theme preset id (list_themes); default: the current one' },
  colors: { type: 'object', properties: Object.fromEntries(Object.keys(THEME_COLORS).map((k) => [k, { type: 'string', description: 'hex, e.g. #8B5A2B' }])) },
}, [], (a, c) => {
  const t = themes.load('hemweb');
  const site = c.site();
  if (a.id && !(t?.presets || []).some(p => p.id === a.id)) throw err(400, 'Unknown theme preset (see list_themes)');
  const hex = (v) => (typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v.trim()) ? '#' + v.trim().replace('#', '').toUpperCase() : null);
  const given = Object.entries(a.colors && typeof a.colors === 'object' ? a.colors : {}).filter(([k]) => THEME_COLORS[k]);
  const bad = given.filter(([, v]) => !hex(v)).map(([k]) => k);
  if (bad.length) throw err(400, `Not a hex colour: ${bad.join(', ')} (use e.g. "#8B5A2B")`);
  const announce = () => { try { require('../../core/events').changed('theme', null, 'saved'); } catch {} };
  if (!given.length) {
    if (!a.id) throw err(400, 'Give a theme preset id and/or colours');
    db.setSetting('site', { ...site, theme_preset: a.id });
    announce();
    return { ok: true, active: a.id };
  }
  const L = t && t.presetsLib;
  if (!L || !L.custom) throw err(400, 'This theme has no own colours');
  const cur = site.theme_custom && typeof site.theme_custom === 'object' ? site.theme_custom : null;
  const base = a.id || (site.theme_preset === 'custom' ? cur?.base : site.theme_preset) || t.defaultPreset;
  const spec = cur && cur.base === base ? { ...(cur.spec || {}), colors: { ...((cur.spec || {}).colors || {}) } } : { colors: {} };
  for (const [k, v] of given) { if (k === 'accent' || k === 'accent2') spec[k] = hex(v); else spec.colors[k] = hex(v); }
  const p = L.custom({ base, spec });
  const clean = { ...p.spec }; delete clean.id; delete clean.name;
  db.setSetting('site', { ...site, theme_custom: { base: p.base, spec: clean }, theme_preset: 'custom' });
  announce();
  return { ok: true, active: 'custom', based_on: p.base, colors: Object.fromEntries(given.map(([k, v]) => [k, hex(v)])) };
});

tool('list_block_types', 'The content blocks a page is built from, with their fields. Use these types in create_page and update_page.', {}, null, () =>
  blocks.list().filter(b => b.type !== 'fixed').map(b => ({ type: b.type, label: b.label, description: b.description,
    fields: (b.fields || []).map(f => ({ name: f.name, type: f.type, label: f.label, ...(f.options ? { options: f.options.map(o => o[0]) } : {}), ...(f.fields ? { fields: f.fields.map(x => ({ name: x.name, type: x.type })) } : {}) })) })));

tool('get_page', 'One page with its blocks (by id or path).', { id: { type: 'number' }, path: { type: 'string' } }, null, (a, c) => {
  const p = c.pageOf(a);
  return { id: p.id, title: p.title, path: p.path, status: p.status, meta_description: p.meta_description, blocks: p.draft };
});

tool('create_page', `Create a new page and publish it. ${blockHelp} Set add_to_menu to put it in the main menu of its language. On a site with several languages, set lang, and translation_of (the id of the same page in another language) when it is a translation.`, {
  title: { type: 'string' }, slug: { type: 'string' }, parent_id: { type: 'number' }, meta_description: { type: 'string' },
  blocks: { type: 'array', items: { type: 'object' } }, add_to_menu: { type: 'boolean' }, lang: langArg, translation_of: { type: 'number' },
}, ['title'], async (a, c) => {
  const title = str(a.title, 200);
  if (!title) throw err(400, 'Give the page a title');
  const parentId = a.parent_id ? +a.parent_id : null;
  const parent = parentId ? pages.load(parentId) : null;
  if (parentId && !parent) throw err(400, 'Parent page not found');
  const lang = parent ? i18n.langOf(parent) : langOk(a.lang);
  const source = a.translation_of ? pages.load(+a.translation_of) : null;
  if (a.translation_of && !source) throw err(400, 'translation_of: page not found');
  if (source && pages.translations(source.id).some(t => t.lang === lang)) throw err(409, `That page already has a ${lang} version`);
  let slug = pages.slugify(a.slug || title), n = 2;
  const base = slug;
  while (c.d().prepare("SELECT 1 FROM pages WHERE IFNULL(parent_id,0) = ? AND slug = ? AND (CASE lang WHEN '' THEN ? ELSE lang END) = ?").get(parentId || 0, slug, i18n.defaultLang(), lang) || (!parentId && !i18n.multi() && ['admin', 'theme', 'uploads', 'fonts', 'socket.io', 'shop-api', 'assets', 'setup', 'api'].includes(slug))) slug = `${base}-${n++}`;
  const fitted = fitBlocks(Array.isArray(a.blocks) && a.blocks.length ? a.blocks : [{ type: 'hero', data: { title, lead: '' } }]);
  const list = fitted.list.length ? fitted.list : [{ type: 'hero', data: { title, lead: '' } }];
  const sort = c.d().prepare('SELECT IFNULL(MAX(sort),0)+1 s FROM pages WHERE IFNULL(parent_id,0) = ?').get(parentId || 0).s;
  const r = c.d().prepare('INSERT INTO pages (parent_id, slug, title, status, sort, draft, meta_description, lang, translation_of) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(parentId, slug, title, 'draft', sort, '[]', str(a.meta_description, 400), lang, source ? pages.groupOf(source) : null);
  const id = r.lastInsertRowid;
  await c.writeDraft(id, list, true);
  if (a.add_to_menu) {
    const s2 = c.d().prepare('SELECT IFNULL(MAX(sort),0)+1 s FROM nav_items WHERE menu = ? AND parent_id IS NULL').get(i18n.keyFor('main', lang)).s;
    c.d().prepare('INSERT INTO nav_items (menu, label, page_id, sort) VALUES (?, ?, ?, ?)').run(i18n.keyFor('main', lang), title.slice(0, 60), id, s2);
  }
  const p = pages.load(id);
  return saved({ ok: true, id, path: p.path, blocks: p.draft.length }, fitted, p.draft);
});

tool('update_page', `Change a page and publish it: title, meta description and/or its blocks (replaces all blocks; get_page first to keep what is there). ${blockHelp}`, {
  id: { type: 'number' }, title: { type: 'string' }, meta_description: { type: 'string' }, blocks: { type: 'array', items: { type: 'object' } },
}, ['id'], async (a, c) => {
  const p = c.pageOf(a);
  if (a.title !== undefined || a.meta_description !== undefined) {
    c.d().prepare(`UPDATE pages SET title = ?, meta_description = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(str(a.title ?? p.title, 200) || p.title, str(a.meta_description ?? p.meta_description, 400), p.id);
  }
  const fitted = fitBlocks(Array.isArray(a.blocks) ? a.blocks : p.draft);
  if (Array.isArray(a.blocks) && a.blocks.length && !fitted.list.length) throw err(400, 'None of the blocks could be used: ' + fitted.notes.join('; '));
  await c.writeDraft(p.id, fitted.list, true);
  return saved({ ok: true, id: p.id, path: pages.pathOf(p.id) }, fitted, fitted.list);
});

tool('set_home_page', 'Make a page the home page of its language (/ or /nl, /en).', { id: { type: 'number' } }, ['id'], (a, c) => {
  const p = c.pageOf(a);
  if (p.status !== 'published') c.d().prepare(`UPDATE pages SET published = draft, status = 'published', published_at = datetime('now') WHERE id = ?`).run(p.id);
  const lang = i18n.langOf(p), s = c.site();
  db.setSetting('site', lang === i18n.defaultLang() ? { ...s, home_page_id: p.id } : { ...s, home_pages: { ...(s.home_pages || {}), [lang]: p.id } });
  return { ok: true };
});

tool('set_menu', 'Replace the main menu of one language. items: [{ label, page_id } or { label, url }], in order.', {
  items: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, page_id: { type: 'number' }, url: { type: 'string' } } } }, lang: langArg,
}, ['items'], (a, c) => {
  const items = (Array.isArray(a.items) ? a.items : []).slice(0, 12);
  const menu = i18n.keyFor('main', langOk(a.lang));
  const d = c.d();
  d.transaction(() => {
    d.prepare('DELETE FROM nav_items WHERE menu = ?').run(menu);
    items.forEach((it, i) => {
      const label = str(it.label, 60); if (!label) return;
      const pageId = it.page_id && pages.load(+it.page_id) ? +it.page_id : null;
      const raw = str(it.url, 500);
      const url = pageId || !/^(https?:\/\/|\/|#|mailto:|tel:)/i.test(raw) ? '' : security.safeUrl(raw);   // only web, on-site, mail and phone links
      if (!pageId && !url) return;
      d.prepare('INSERT INTO nav_items (menu, label, page_id, url, sort) VALUES (?, ?, ?, ?, ?)').run(menu, label, pageId, url, i);
    });
  })();
  return { ok: true, items: d.prepare('SELECT label, page_id, url FROM nav_items WHERE menu = ? ORDER BY sort').all(menu) };
});

tool('set_footer', 'Set the text of the footer shown on every page of one language (simple HTML).', { html: { type: 'string' }, lang: langArg }, ['html'], async (a, c, live) => {
  const key = i18n.keyFor('footer', langOk(a.lang));
  if (live) await live.flush('fixed:' + key);
  const content = JSON.stringify(blocks.normalize([{ type: 'richtext', data: { html: String(a.html || '').slice(0, 5000), width: 'wide' } }]));
  const d = c.d();
  const row = d.prepare('SELECT id FROM fixed_blocks WHERE key = ?').get(key);
  if (row) d.prepare(`UPDATE fixed_blocks SET draft = ?, published = ?, draft_rev = draft_rev + 1, updated_at = datetime('now') WHERE id = ?`).run(content, content, row.id);
  else d.prepare('INSERT INTO fixed_blocks (key, name, draft, published) VALUES (?, ?, ?, ?)').run(key, key === 'footer' ? 'Footer' : `Footer · ${key.split('--')[1].toUpperCase()}`, content, content);
  try { live && live.invalidate('fixed:' + key, 'AI'); } catch {}
  return { ok: true };
});

// ----------------------------------------------------------------- module
// building features: the admin API, the customer's files, the site as visitors see it, custom modules
let apiRef = null;
require('./builder').register(tool, () => apiRef);
require('./report').tools(tool);
const files = require('./files');

// After the setup the setup token no longer opens the tools. The CMS's Claude chat gives every
// message from a signed-in editor its own tool key, valid for 30 minutes (one build); HemWeb's AI
// maintenance gets a maintenance key (report.js). See keys.js.
const keys = require('./keys');
const report = require('./report');
const issueToolKey = () => keys.issue('assistant', 30);
const toolsFor = (scope) => T.filter((t) => !t.scope || t.scope === scope);

// What the AI is doing right now: every tool call it makes, so the chat can show its steps and the live preview next
// to the chat can reload (and go to the page it changed) as soon as something on the site changes. Kept in memory.
const LOOKS = new Set(['get_site', 'list_modules', 'api_reference', 'cms_guide', 'find_images', 'view_page', 'view_image', 'read_document', 'read_module',
  'list_files', 'list_block_types', 'list_themes', 'get_page', 'build_status', 'app_status', 'test_results', 'site_health', 'check_packages', 'maintenance_job',
  'dropship_suppliers', 'dropship_search', 'dropship_categories', 'dropship_product']);
const activity = { rev: 0, steps: [] };
function noteStep(tool, args, result, ok) {
  const a = args || {}, r = (result && typeof result === 'object') ? result : {};
  const changed = ok && !LOOKS.has(tool) && !(tool === 'cms_api' && String(a.method || 'GET').toUpperCase() === 'GET');
  let page = typeof r.path === 'string' ? r.path : typeof a.path === 'string' && /^(view_page|get_page)$/.test(tool) ? a.path : tool === 'set_home_page' ? '/' : null;
  if (page && !page.startsWith('/')) page = null;
  const what = tool === 'find_images' ? str(a.query, 60) : tool === 'create_page' || tool === 'update_page' ? str(a.title, 60) : tool === 'cms_api' ? `${String(a.method || 'GET').toUpperCase()} ${str(a.path, 60)}` : tool === 'write_module' ? str(a.id || a.name, 40) : '';
  activity.steps.push({ rev: ++activity.rev, at: new Date().toISOString(), tool, ok, changed, page: page ? page.slice(0, 200) : null, what });
  if (activity.steps.length > 300) activity.steps.splice(0, activity.steps.length - 300);
}

// "Publish to live" on the test site: asks HemWeb, which copies the test site to the live site (publish.js there and here)
function publishScreen(screens) {
  const ui = require('../../core/ui-i18n');
  const hw = async (method, body) => {
    const r = await fetch(env().url + '/api/cms/publish', { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env().siteToken}` }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30e3) });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  };
  const page = async (req, res, note = '') => {
    const L = req.user.ui_lang || (db.getSetting('site', {}) || {}).language || 'en', T = (x, ...a) => ui.t(L, x, ...a), e = security.esc;
    let st = null; try { st = (await hw('GET')).j; } catch {}
    const live = st && st.live ? st.live : '', when = (x) => (x ? new Date(x).toLocaleString(L === 'nl' ? 'nl-NL' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: process.env.TZ || 'Europe/Amsterdam' }) : '');
    const busy = st && st.running;
    res.screen(`<div class="card" style="max-width:44rem">
<h2>${e(T('Publish to live'))}</h2>
<p>${e(T('This is the test site. Publishing copies everything on it to the live site{}: pages, products, forms, media, settings and accounts. The live site then shows exactly what you see here.', live ? ` (${live})` : ''))}</p>
<p class="muted small">${e(T('The live site restarts once and is away for about a minute. Changes made on the live site since the last publish are replaced; the previous version is kept by HemWeb.'))}</p>
${st && st.last ? `<p class="small">${e(st.last.state === 'done' ? T('Last published {}', when(st.last.finished_at)) : st.last.state === 'failed' ? T('The last publish failed: {}', st.last.error || '') : T('Publishing started {}', when(st.last.started_at)))}</p>` : ''}
${note ? `<p class="small"><strong>${e(note)}</strong></p>` : ''}
${!st ? `<p class="small"><strong>${e(T('HemWeb cannot be reached right now. Try again in a moment.'))}</strong></p>` : busy ? `<p class="small"><strong>${e(T('Publishing… this takes a few minutes.'))}</strong></p>`
  : `<form method="post" action="/admin/screen/hemweb/publish"><button class="btn btn-red">${e(T('Publish to live'))}</button></form>`}
</div>`, { title: T('Publish to live') });
  };
  const testSite = (req, res, next) => (env().env === 'test' && report.enabled() ? next() : res.screen('<div class="card"><p>Not available</p></div>', { status: 404 }));
  screens.use('/publish', testSite);
  screens.get('/publish', (req, res, next) => (rbac.can(req.user, 'settings.manage') ? page(req, res).catch(next) : res.screen('<div class="card"><p>Forbidden</p></div>', { status: 403 })));
  screens.post('/publish', async (req, res, next) => {
    if (!rbac.can(req.user, 'settings.manage')) return res.status(403).json({ error: 'Forbidden' });
    try {
      const r = await hw('POST', { by: req.user.name || req.user.email });
      security.audit('hemweb_publish', { userId: req.user.id, email: req.user.email, ip: req.ip, detail: r.status < 300 ? 'started' : String(r.j.error || r.status) });
      const L = req.user.ui_lang || 'en';
      await page(req, res, r.status < 300 ? ui.t(L, 'Publishing has started. The live site restarts in a few minutes.') : ui.t(L, 'Publishing did not start: {}', r.j.error || r.status));
    } catch (e) { next(e); }
  });
}

// HemWeb → Koppeling: the link with HemWeb, made by pasting the link code HemWeb shows for this site (link.js). Also
// whether HemWeb's AI may do maintenance here.
function linkScreen(screens) {
  const ui = require('../../core/ui-i18n');
  const ENV_NAMES = { live: 'live site', test: 'test site', develop: 'develop site' };
  const page = (req, res, note = null) => {
    const L = req.user.ui_lang || (db.getSetting('site', {}) || {}).language || 'en', T = (x, ...a) => ui.t(L, x, ...a), e = security.esc;
    const l = link.get(), st = report.state;
    const when = (x) => (x ? new Date(x).toLocaleString(L === 'nl' ? 'nl-NL' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: process.env.TZ || 'Europe/Amsterdam' }) : '');
    const status = !l.source ? T('This site is not linked to HemWeb.')
      : T('Linked to {} as the {}.', l.url, T(ENV_NAMES[l.env] || ENV_NAMES.live)) + (l.source === 'env' ? ' ' + T('The link was set when HemWeb installed this server.') : '');
    const last = l.source ? (st.error ? T('The last report did not arrive: {}', st.error) : st.last ? T('Last report sent {}.', when(st.last)) : T('No report sent yet.')) : '';
    res.screen(`<div class="card" style="max-width:44rem">
<h2>${e(T('HemWeb link'))}</h2>
<p>${e(T('Linked to HemWeb, this site sends its status (tests, security, updates) to HemWeb, HemWeb can update and publish it, and the AI help works through HemWeb.'))}</p>
${note ? `<p class="small"><strong${note.err ? ' style="color:var(--danger,#c00)"' : ''}>${e(note.text)}</strong></p>` : ''}
<p><strong>${e(status)}</strong>${last ? `<br><span class="muted small">${e(last)}</span>` : ''}</p>
<form method="post" action="/admin/screen/hemweb/link">
  <label for="hw-code">${e(T(l.source ? 'New link code' : 'Link code'))}</label>
  <textarea id="hw-code" name="code" rows="3" autocomplete="off" spellcheck="false" style="width:100%;font-family:monospace" placeholder="hwc1.…"></textarea>
  <p class="muted small">${e(T('HemWeb shows the code at Beheer → Sites → this site → Koppeling. It contains this site\'s key: don\'t share it.'))}</p>
  <button class="btn btn-red">${e(T(l.source ? 'Replace link' : 'Link to HemWeb'))}</button>
</form>
${l.source ? `<hr>
<form method="post" action="/admin/screen/hemweb/link/maintenance">
  <label class="check"><input type="checkbox" name="maintenance" value="1"${l.maintenance ? ' checked' : ''}${l.source === 'env' ? ' disabled' : ''}> ${e(T('HemWeb\'s AI may do maintenance on this site (run the tests, check and update packages)'))}</label>
  ${l.source === 'cms' ? `<p><button class="btn">${e(T('Save'))}</button></p>` : ''}
</form>` : ''}
${l.source === 'cms' ? `<form method="post" action="/admin/screen/hemweb/link/remove"><p><button class="btn btn-line">${e(T('Unlink'))}</button></p></form>` : ''}
</div>`, { title: T('HemWeb link') });
  };
  const L = (req) => req.user.ui_lang || 'en';
  const can = (req, res, next) => (rbac.can(req.user, 'settings.manage') ? next() : res.screen('<div class="card"><p>Forbidden</p></div>', { status: 403 }));
  screens.use('/link', can, express.urlencoded({ extended: false, limit: '8kb' }));
  screens.get('/link', (req, res) => page(req, res));
  screens.post('/link', async (req, res, next) => {
    try {
      const t = (x, ...a) => ui.t(L(req), x, ...a);
      const x = link.parse(req.body && req.body.code);
      if (!x) return page(req, res, { err: true, text: t('That is not a link code from HemWeb. Copy the whole code, starting with hwc1.') });
      const before = db.getSetting('hemweb_link', null);
      link.save(x, req.user.email);
      // the first report straight away: it tells whether HemWeb knows this key
      try { await report.send(true); }
      catch (e) {
        if (e.status === 401 || e.status === 404) {
          db.setSetting('hemweb_link', before);
          return page(req, res, { err: true, text: t('HemWeb does not know this code (any more). Show the code again in HemWeb and paste the new one.') });
        }
        security.audit('hemweb_link', { userId: req.user.id, email: req.user.email, ip: req.ip, detail: `linked to ${x.url} (${x.env}), first report failed` });
        report.start({ now: true });
        return page(req, res, { err: true, text: t('Linked, but HemWeb cannot be reached right now ({}). The site tries again every few minutes.', e.message) });
      }
      security.audit('hemweb_link', { userId: req.user.id, email: req.user.email, ip: req.ip, detail: `linked to ${x.url} (${x.env})` });
      report.start({ now: true });
      page(req, res, { text: t('Linked. HemWeb has received the first report.') });
    } catch (e) { next(e); }
  });
  screens.post('/link/maintenance', (req, res) => {
    link.setMaintenance(req.body && req.body.maintenance === '1');
    security.audit('hemweb_link', { userId: req.user.id, email: req.user.email, ip: req.ip, detail: `maintenance ${req.body && req.body.maintenance === '1' ? 'on' : 'off'}` });
    report.send(true).catch(() => {});
    page(req, res, { text: ui.t(L(req), 'Saved') });
  });
  screens.post('/link/remove', (req, res) => {
    link.clear();
    security.audit('hemweb_link', { userId: req.user.id, email: req.user.email, ip: req.ip, detail: 'unlinked' });
    page(req, res, { text: ui.t(L(req), 'This site is no longer linked to HemWeb.') });
  });
}

module.exports = {
  id: 'hemweb', name: 'HemWeb hosting', core: true,
  // the Claude chat for updates, on sites installed by HemWeb
  get admin() {
    return [
      ...(managed() && done() ? [{ id: 'assistant', label: 'Assistant', icon: 'chat', perm: 'settings.manage', order: 1 }] : []),
      // the test site of a site with test and live (publish.js): publishing it to the live site
      { id: 'link', label: 'HemWeb link', icon: 'link', perm: 'settings.manage', order: 93, group: 'Admin', screen: '/link' },
      ...(env().env === 'test' && report.enabled() ? [{ id: 'publish', label: 'Publish to live', icon: 'send', perm: 'settings.manage', order: 2, screen: '/publish' }] : []),
    ];
  },
  description: 'Setup link, setup chat with AI and the setup tools on sites installed by HemWeb; every AI chat is kept.',
  permissions: {},
  migrations: [chats.migration],
  managed, wizardInfo, smtpFromEnv, tools: T,

  setup({ app, api, io, live, screens }) {
    apiRef = api;
    report.start();   // status reports to HemWeb and its commands (report.js)
    // the live site of a site with test and live shows a landing page until the first publish (publish.js)
    app.use(require('./publish').middleware);
    if (screens) { publishScreen(screens); linkScreen(screens); }
    const bearer = (req) => String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const toolsGuard = (req, res, next) => {
      const b = bearer(req);
      const scope = keys.scopeOf(b);
      // a site HemWeb only maintains (no setup): just the maintenance keys
      const maint = scope === 'maintenance' && report.maintenanceAllowed();
      if (!managed() && !maint) return res.status(404).json({ ok: false, error: 'Not available' });
      const setupKey = managed() && !done() && same(b, env().setupToken);
      if (done() && !scope) return res.status(404).json({ ok: false, error: 'Not available' });
      const t = security.throttle('hemweb-tools:' + req.ip, 600);
      if (t.blocked) return res.status(429).json({ ok: false, error: 'Too many requests' });
      if (!scope && !setupKey) { t.hit(); return res.status(401).json({ ok: false, error: 'Invalid token' }); }
      if (scope === 'maintenance' && !maint) return res.status(403).json({ ok: false, error: 'Maintenance by HemWeb is switched off' });
      req.toolScope = scope || 'setup';
      next();
    };

    // the link in the welcome email (and older ones with a token): straight to the wizard, there is no setup code
    app.get('/setup', (req, res) => {
      if (!managed()) return res.status(404).type('text').send('Not found');
      res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
      res.redirect(302, '/admin/');
    });

    app.get('/api/setup/tools', toolsGuard, (req, res) => res.json({ tools: toolsFor(req.toolScope).map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }));
    app.post('/api/setup/actions', toolsGuard, express.json({ limit: '6mb' }), async (req, res) => {
      const t = toolsFor(req.toolScope).find(x => x.name === req.body?.tool);
      if (!t) return res.status(400).json({ ok: false, error: 'Unknown tool' });
      try {
        const result = await t.run(req.body.args || {}, ctxFor(live, io), live);
        security.audit('hemweb_setup_tool', { ip: req.ip, ua: req.get('user-agent'), detail: (req.toolScope === 'maintenance' ? 'HemWeb maintenance: ' : '') + t.name });
        noteStep(t.name, req.body.args, result, true);
        res.json({ ok: true, result });
      } catch (e) { noteStep(t.name, req.body.args, null, false); res.status(e.status && e.status < 500 ? 200 : 500).json({ ok: false, error: e.message }); }
    });

    // the wizard's chat step (signed-in administrator) → HemWeb → Claude
    api.get('/hemweb/status', rbac.requireAuth, (_req, res) => res.json({ managed: managed(), done: done() }));
    // The chat is a job: Claude may need minutes to build a feature, longer than proxies keep a
    // request open. POST starts it at HemWeb, GET /hemweb/chat/:job asks whether it is done.
    const relay = async (method, pathname, body) => {
      const r = await fetch(env().url + pathname, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env().siteToken}` },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60e3) });
      return { r, j: await r.json().catch(() => ({})) };
    };
    // Every chat is kept (chats.js): the message is stored before it goes to HemWeb, the reply when it comes, also
    // when it comes later (a job). A chat picked from the list continues with its own HemWeb session.
    const kindNow = () => (done() ? 'assistant' : 'setup');
    const fail = (res, r, j) => {
      if (r.status === 503 || j.offline) return { status: 503, body: { offline: true, error: 'The AI is not available right now' } };
      return { status: r.status === 429 ? 429 : 502, body: { error: j.error || (r.status === 429 ? 'The chat limit for the setup has been reached' : `AI could not answer (HemWeb: HTTP ${r.status})`) } };
    };
    const who = (req) => (req.user ? { id: req.user.id, name: req.user.name, email: req.user.email } : null);
    api.post('/hemweb/chat', rbac.requirePerm('settings.manage'), async (req, res) => {
      if (!managed()) return res.status(404).json({ error: 'Not available' });
      const message = String(req.body?.message || '').trim().slice(0, 4000);
      if (!message) return res.status(400).json({ error: 'Write a message' });
      let chat = req.body.chat_id ? chats.get(req.body.chat_id) : req.body.new ? chats.create(kindNow(), who(req)) : chats.latest(kindNow());
      if (req.body.chat_id && !chat) return res.status(404).json({ error: 'Chat not found' });
      // after the setup the assistant starts its own conversation; the setup chat stays readable
      if (!chat || (chat.kind === 'setup' && done() && !req.body.chat_id)) chat = chats.create(kindNow(), who(req));
      chats.add(chat.id, 'user', message, who(req));
      const body = { message, sessionId: chat.session_id || null, ...(done() ? { mode: 'assistant', toolToken: issueToolKey() } : {}) };
      try {
        const { r, j } = await relay('POST', '/api/setup-chat', body);
        if (r.ok && j.ok && j.pending) { chats.add(chat.id, 'pending', '', null, String(j.job)); return res.json({ pending: true, job: j.job, chat_id: chat.id }); }
        if (!r.ok || !j.ok) { const f = fail(res, r, j); chats.add(chat.id, 'error', f.body.error); return res.status(f.status).json({ ...f.body, chat_id: chat.id }); }
        chats.setSession(chat.id, j.sessionId);
        const id = chats.add(chat.id, 'ai', String(j.reply || ''));
        res.json({ reply: String(j.reply || ''), chat_id: chat.id, message_id: id });
      } catch (e) { chats.add(chat.id, 'error', 'HemWeb could not be reached'); res.status(504).json({ error: 'HemWeb could not be reached', chat_id: chat.id }); }
    });
    // asks HemWeb about a job and stores the reply once it is there
    const poll = async (job) => {
      const { r, j } = await relay('GET', '/api/setup-chat/' + job);
      if (r.ok && j.ok && j.pending) return { pending: true, job };
      if (!r.ok || !j.ok) { const f = fail(null, r, j); chats.settle(job, 'error', f.body.error); return { status: f.status, ...f.body }; }
      const chatId = chats.settle(job, 'ai', String(j.reply || ''), j.sessionId);
      return { reply: String(j.reply || ''), chat_id: chatId };
    };
    api.get('/hemweb/chat/:job', rbac.requirePerm('settings.manage'), async (req, res) => {
      if (!managed()) return res.status(404).json({ error: 'Not available' });
      const job = String(req.params.job).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
      try { const out = await poll(job); res.status(out.status || 200).json(out); }
      catch (e) { res.json({ pending: true, job }); }   // a hiccup: the page asks again
    });
    // the AI's steps after rev (for the steps in the chat and the live preview)
    api.get('/hemweb/activity', rbac.requirePerm('settings.manage'), (req, res) => {
      const since = Number(req.query.since) || 0;
      res.set('Cache-Control', 'no-store').json({ rev: activity.rev, steps: activity.steps.filter((x) => x.rev > since).slice(-100) });
    });
    // the chats: a list, one chat with its messages (open jobs are asked about first), a new chat, a new title
    api.get('/hemweb/chats', rbac.requirePerm('settings.manage'), (req, res) => {
      const kind = req.query.kind === 'setup' || req.query.kind === 'assistant' ? req.query.kind : null;
      res.json({ chats: chats.list().filter((c) => !kind || c.kind === kind), current: (chats.latest(kindNow()) || {}).id || null, managed: managed(), done: done() });
    });
    api.get('/hemweb/chats/:id', rbac.requirePerm('settings.manage'), async (req, res) => {
      const chat = chats.get(req.params.id);
      if (!chat) return res.status(404).json({ error: 'Chat not found' });
      if (managed()) for (const p of chats.pendingJobs().filter((x) => x.chat_id === chat.id)) { try { await poll(p.job); } catch { /* still open */ } }
      res.json({ chat: chats.get(chat.id), messages: chats.messages(chat.id) });
    });
    api.post('/hemweb/chats', rbac.requirePerm('settings.manage'), (req, res) => {
      if (!managed()) return res.status(404).json({ error: 'Not available' });
      res.status(201).json({ chat: chats.create(kindNow(), who(req)) });
    });
    api.put('/hemweb/chats/:id', rbac.requirePerm('settings.manage'), (req, res) => {
      if (!chats.get(req.params.id)) return res.status(404).json({ error: 'Chat not found' });
      chats.rename(req.params.id, req.body.title);
      res.json({ chat: chats.get(req.params.id) });
    });
    // files for Claude: images into the media library, documents kept privately (see files.js)
    const multer = require('multer');
    const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 10 } });
    api.post('/hemweb/files', rbac.requirePerm('settings.manage'), (req, res, next) => (managed() ? next() : res.status(404).json({ error: 'Not available' })),
      upload.array('files', 10), async (req, res) => {
        const out = [];
        for (const f of req.files || []) out.push(await files.save(f, req.user.id));
        res.status(out.some((x) => !x.rejected) ? 201 : 400).json({ files: out });
      });
    api.post('/hemweb/done', rbac.requirePerm('settings.manage'), async (_req, res) => {
      if (!managed()) return res.status(404).json({ error: 'Not available' });
      if (!done()) {
        try {
          await fetch(env().url + '/api/setup-complete', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env().siteToken}` }, body: '{}', signal: AbortSignal.timeout(20e3) });
        } catch {}   // HemWeb unreachable: the tools lock anyway; HemWeb's admin can close the order by hand
        db.setSetting('hemweb_setup_done', { at: new Date().toISOString() });
      }
      res.json({ ok: true });
    });
  },
};
