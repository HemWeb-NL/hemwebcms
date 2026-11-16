'use strict';
// Menus (main, footer, … as declared by the theme) with nested items linking to pages or URLs.
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const { safeUrl } = require('../../core/security');
const pages = require('../pages');
const i18n = require('../../core/i18n');

const MAX_DEPTH = 3;

function rawTree(menu) {
  const rows = db.get().prepare('SELECT * FROM nav_items WHERE menu = ? ORDER BY sort, id').all(menu);
  const nodes = new Map(rows.map(r => [r.id, { id: r.id, label: r.label, type: r.page_id ? 'page' : 'url', page_id: r.page_id, url: r.url || '', new_tab: !!r.new_tab, parent_id: r.parent_id, children: [] }]));
  const roots = [];
  for (const n of nodes.values()) (n.parent_id && nodes.get(n.parent_id) ? nodes.get(n.parent_id).children : roots).push(n);
  return roots;
}

// Tree for rendering: hrefs resolved, unpublished pages hidden (shown dimmed in edit mode)
// With `lang`, page links go to that language's translation (left out when there is none).
function resolved(menu, { currentPath = '/', edit = false, lang = null } = {}) {
  const list = pages.all();
  const map = pages.paths(list);
  const status = new Map(list.map(p => [p.id, p.status]));
  const target = (id) => {
    if (!lang) return id;
    const t = pages.translations(id).find(x => x.lang === lang);
    return t ? t.id : null;
  };
  const walk = (items) => items.map(it => {
    const pid = it.type === 'page' ? target(it.page_id) : null;
    const href = it.type === 'page' ? (pid && map.get(pid)) : it.url;
    if (!href) return null;
    const hidden = it.type === 'page' && status.get(pid) !== 'published';
    if (hidden && !edit) return null;
    const children = walk(it.children);
    // home links ("/", "/en") are only active on the home page itself
    const home = href === '/' || (/^\/[a-z]{2}$/.test(href) && i18n.languages().includes(href.slice(1)));
    const active = href === currentPath || (!home && currentPath.startsWith(href + '/'));
    return { label: it.label, href, new_tab: it.new_tab, active, hidden, children, open: active || children.some(c => c.active || c.open) };
  }).filter(Boolean);
  return walk(rawTree(menu));
}

module.exports = {
  id: 'navigation', name: 'Navigation', core: true,
  description: 'Menus with nested items linking to pages or external URLs.',
  permissions: { 'nav.manage': 'Manage navigation menus' },
  admin: [{ id: 'navigation', label: 'Navigation', icon: 'menu', perm: 'nav.manage', order: 15 }],
  resolved, rawTree,
  isEmpty: (menu) => !db.get().prepare('SELECT 1 FROM nav_items WHERE menu = ? LIMIT 1').get(menu),

  setup({ api, io, themes, live }) {
    live.registerForm('nav', 'nav.manage');
    const menus = () => {
      const fromTheme = themes.active().menus || { main: 'Main menu', footer: 'Footer menu' };
      const inDb = db.get().prepare('SELECT DISTINCT menu FROM nav_items').all().map(r => r.menu);
      const out = { ...fromTheme };
      // several languages: every menu once per extra language ("main--en")
      for (const lang of i18n.languages().slice(1)) for (const [key, label] of Object.entries(fromTheme)) out[i18n.keyFor(key, lang)] = `${label} · ${lang.toUpperCase()}`;
      for (const m of inDb) out[m] ||= m;
      return out;
    };

    api.get('/nav', rbac.requirePerm('nav.manage', 'pages.view'), (_req, res) => {
      const m = menus();
      res.json({ menus: Object.entries(m).map(([key, label]) => ({ key, label, items: rawTree(key) })) });
    });

    // Replace a whole menu with the posted tree (simple and atomic).
    api.put('/nav/:menu', rbac.requirePerm('nav.manage'), (req, res, next) => {
      try {
        const menu = String(req.params.menu).replace(/[^a-z0-9-]/gi, '').slice(0, 40);
        if (!menu) throw Object.assign(new Error('Invalid menu name'), { status: 400 });
        const pageIds = new Set(pages.all().map(p => p.id));
        const d = db.get();
        const ins = d.prepare('INSERT INTO nav_items (menu, parent_id, label, page_id, url, new_tab, sort) VALUES (?,?,?,?,?,?,?)');
        let count = 0;
        const save = (items, parentId, depth) => {
          if (depth > MAX_DEPTH) throw Object.assign(new Error(`Menus can be at most ${MAX_DEPTH} levels deep`), { status: 400 });
          (Array.isArray(items) ? items : []).forEach((it, i) => {
            if (++count > 200) throw Object.assign(new Error('Too many menu items'), { status: 400 });
            const isPage = it.type === 'page' && pageIds.has(+it.page_id);
            const label = String(it.label || '').trim().slice(0, 80);
            if (!label) throw Object.assign(new Error('Every menu item needs a label'), { status: 400 });
            const r = ins.run(menu, parentId, label, isPage ? +it.page_id : null, isPage ? '' : safeUrl(it.url), it.new_tab ? 1 : 0, i);
            save(it.children, r.lastInsertRowid, depth + 1);
          });
        };
        d.transaction(() => {
          d.prepare('DELETE FROM nav_items WHERE menu = ?').run(menu);
          save(req.body.items, null, 1);
        })();
        io.to('admins').emit('nav:changed', { menu, by: req.user.name || req.user.email, userId: req.user.id });
        require('../../core/events').changed('menu', menu, 'saved');
        res.json({ items: rawTree(menu) });
      } catch (e) { next(e); }
    });
  },
};
