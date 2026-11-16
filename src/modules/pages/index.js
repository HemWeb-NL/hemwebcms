'use strict';
// Pages and subpages: tree, draft/publish workflow, revisions.
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const blocks = require('../../core/blocks');

const err = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'page';
const RESERVED = new Set(['admin', 'theme', 'uploads', 'fonts', 'socket.io', 'shop-api', 'assets']);

function all() { return db.get().prepare('SELECT id, parent_id, slug, title, status, sort, template FROM pages ORDER BY sort, id').all(); }

function homeId() { return (db.getSetting('site', {}) || {}).home_page_id || null; }

// id -> "/a/b"
function paths(list = all()) {
  const byId = new Map(list.map(p => [p.id, p]));
  const home = homeId();
  const out = new Map();
  const walk = (p, guard = 0) => {
    if (out.has(p.id)) return out.get(p.id);
    if (p.id === home) { out.set(p.id, '/'); return '/'; }
    const parent = p.parent_id && byId.get(p.parent_id);
    const base = parent && guard < 20 ? walk(parent, guard + 1) : '';
    const v = (base === '/' ? '' : base) + '/' + p.slug;
    out.set(p.id, v);
    return v;
  };
  list.forEach(p => walk(p));
  return out;
}
function pathOf(id) { return paths().get(id) || null; }

// Resolves a request path to a page (published only unless draft=true)
function resolve(urlPath, { draft = false } = {}) {
  const clean = '/' + String(urlPath || '/').split('?')[0].replace(/^\/+|\/+$/g, '');
  const list = all();
  const map = paths(list);
  for (const p of list) {
    if (map.get(p.id) !== clean) continue;
    // A page is only public when it and all its ancestors are published.
    if (!draft) {
      let cur = p, ok = true, byId = new Map(list.map(x => [x.id, x]));
      while (cur) { if (cur.status !== 'published') { ok = false; break; } cur = cur.parent_id && byId.get(cur.parent_id); }
      if (!ok) return null;
    }
    return load(p.id);
  }
  return null;
}

function load(id) {
  const p = db.get().prepare('SELECT * FROM pages WHERE id = ?').get(id);
  if (!p) return null;
  return { ...p, draft: db.json.parse(p.draft, []), published: db.json.parse(p.published, null), path: pathOf(p.id), has_changes: p.published !== p.draft };
}

function tree() {
  const list = db.get().prepare(`SELECT id, parent_id, slug, title, status, sort, template, updated_at, published_at,
      (published IS NULL OR published != draft) AS has_changes FROM pages ORDER BY sort, id`).all();
  const map = paths(list);
  const home = homeId();
  const nodes = new Map(list.map(p => [p.id, { ...p, has_changes: !!p.has_changes, path: map.get(p.id), is_home: p.id === home, children: [] }]));
  const roots = [];
  for (const n of nodes.values()) (n.parent_id && nodes.get(n.parent_id) ? nodes.get(n.parent_id).children : roots).push(n);
  return roots;
}

function revision(entity, id, content, userId, note) {
  const d = db.get();
  d.prepare('INSERT INTO revisions (entity, entity_id, content, user_id, note) VALUES (?,?,?,?,?)').run(entity, id, content, userId || null, note || '');
  // keep the last 50 revisions per entity
  d.prepare(`DELETE FROM revisions WHERE entity = ? AND entity_id = ? AND id NOT IN
    (SELECT id FROM revisions WHERE entity = ? AND entity_id = ? ORDER BY id DESC LIMIT 50)`).run(entity, id, entity, id);
}

function assertSlugFree(parentId, slug, exceptId = 0) {
  if (!parentId && RESERVED.has(slug)) throw err(400, `"${slug}" is reserved by the CMS, pick another URL`);
  const clash = db.get().prepare('SELECT id FROM pages WHERE IFNULL(parent_id,0) = ? AND slug = ? AND id != ?').get(parentId || 0, slug, exceptId);
  if (clash) throw err(409, 'Another page at this level already uses this URL');
}
function assertParent(id, parentId) {
  if (!parentId) return;
  const byId = new Map(all().map(p => [p.id, p]));
  if (!byId.has(parentId)) throw err(400, 'Parent page not found');
  let cur = byId.get(parentId), depth = 0;
  while (cur) {
    if (cur.id === id) throw err(400, 'A page cannot be placed under itself');
    cur = cur.parent_id && byId.get(cur.parent_id);
    if (++depth > 6) throw err(400, 'Pages can be nested at most 6 levels deep');
  }
}

module.exports = {
  id: 'pages', name: 'Pages', core: true,
  description: 'Pages and subpages with draft, publish and revision history.',
  permissions: {
    'pages.view': 'View pages in the admin',
    'pages.edit': 'Create and edit pages',
    'pages.publish': 'Publish and unpublish pages',
    'pages.delete': 'Delete pages',
  },
  admin: [{ id: 'pages', label: 'Pages', icon: 'file', perm: 'pages.view', order: 10 }],
  resolve, load, tree, pathOf, paths, slugify, revision, all,

  setup({ api, io, live, render }) {
    const d = () => db.get();
    const notify = (pageId, user, kind) => {
      io.to('admins').emit('page:changed', { id: pageId, by: user?.name || user?.email, userId: user?.id, kind });
      if (['draft', 'restored'].includes(kind)) live.invalidate('page:' + pageId, user?.name || user?.email);
      if (kind === 'deleted') live.drop('page:' + pageId, 'This page was deleted');
    };

    // Live document: the page's draft blocks. Autosaved by the realtime engine.
    let lastListPing = 0;
    live.register('page', {
      perm: 'pages.edit',
      load: (key) => { const p = load(+key); return p ? { blocks: p.draft } : null; },
      normalize: (st) => ({ blocks: blocks.normalize(st && st.blocks) }),
      save: (key, st, user) => {
        const r = d().prepare(`UPDATE pages SET draft = ?, draft_rev = draft_rev + 1, updated_at = datetime('now'), updated_by = ? WHERE id = ?`)
          .run(JSON.stringify(st.blocks), user?.id || null, +key);
        if (!r.changes) throw new Error('page no longer exists');
        if (Date.now() - lastListPing > 3000) { lastListPing = Date.now(); io.to('admins').emit('page:changed', { id: +key, kind: 'autosave' }); }
      },
      renderBlock: (key, st, blockId, socket) => render.liveBlock('page:' + key, st, blockId, socket.data.user),
    });
    live.registerForm('page-settings', 'pages.edit');

    api.get('/pages', rbac.requirePerm('pages.view'), (_req, res) => res.json({ tree: tree(), home_page_id: homeId() }));

    api.get('/pages/:id', rbac.requirePerm('pages.view'), (req, res) => {
      const p = load(+req.params.id);
      if (!p) return res.status(404).json({ error: 'Page not found' });
      res.json({ page: p });
    });

    api.post('/pages', rbac.requirePerm('pages.edit'), (req, res, next) => {
      try {
        const title = String(req.body.title || '').trim().slice(0, 200);
        if (!title) throw err(400, 'Give the page a title');
        const parentId = req.body.parent_id ? +req.body.parent_id : null;
        assertParent(0, parentId);
        const slug = slugify(req.body.slug || title);
        assertSlugFree(parentId, slug);
        const sort = d().prepare('SELECT IFNULL(MAX(sort),0)+1 s FROM pages WHERE IFNULL(parent_id,0) = ?').get(parentId || 0).s;
        const starter = JSON.stringify(blocks.normalize([{ type: 'hero', data: { title, lead: '' } }, { type: 'richtext', data: { html: '<p>Start writing here.</p>' } }]));
        const r = d().prepare('INSERT INTO pages (parent_id, slug, title, status, sort, draft, updated_by) VALUES (?,?,?,?,?,?,?)')
          .run(parentId, slug, title, 'draft', sort, starter, req.user.id);
        notify(r.lastInsertRowid, req.user, 'created');
        res.status(201).json({ page: load(r.lastInsertRowid) });
      } catch (e) { next(e); }
    });

    // Page settings (title, URL, parent, SEO, template)
    api.put('/pages/:id', rbac.requirePerm('pages.edit'), (req, res, next) => {
      try {
        const p = load(+req.params.id);
        if (!p) throw err(404, 'Page not found');
        const b = req.body;
        const parentId = b.parent_id !== undefined ? (b.parent_id ? +b.parent_id : null) : p.parent_id;
        const slug = b.slug !== undefined ? slugify(b.slug) : p.slug;
        assertParent(p.id, parentId);
        assertSlugFree(parentId, slug, p.id);
        d().prepare(`UPDATE pages SET title = ?, slug = ?, parent_id = ?, meta_title = ?, meta_description = ?, template = ?,
            updated_at = datetime('now'), updated_by = ? WHERE id = ?`)
          .run(String(b.title ?? p.title).slice(0, 200) || p.title, slug, parentId, String(b.meta_title ?? p.meta_title ?? '').slice(0, 200),
            String(b.meta_description ?? p.meta_description ?? '').slice(0, 400), String(b.template ?? p.template).slice(0, 40), req.user.id, p.id);
        notify(p.id, req.user, 'settings');
        res.json({ page: load(p.id) });
      } catch (e) { next(e); }
    });

    // Save draft content. `rev` guards against overwriting someone else's newer edit.
    api.put('/pages/:id/draft', rbac.requirePerm('pages.edit'), async (req, res, next) => {
      try {
        await live.flush('page:' + req.params.id);
        const p = d().prepare('SELECT id, draft_rev FROM pages WHERE id = ?').get(+req.params.id);
        if (!p) throw err(404, 'Page not found');
        if (req.body.rev !== undefined && +req.body.rev !== p.draft_rev && !req.body.force)
          throw err(409, 'This page was changed by someone else in the meantime', { current: load(p.id) });
        const content = JSON.stringify(blocks.normalize(req.body.blocks));
        d().prepare(`UPDATE pages SET draft = ?, draft_rev = draft_rev + 1, updated_at = datetime('now'), updated_by = ? WHERE id = ?`).run(content, req.user.id, p.id);
        notify(p.id, req.user, 'draft');
        const after = load(p.id);
        res.json({ rev: after.draft_rev, has_changes: after.has_changes, blocks: after.draft });
      } catch (e) { next(e); }
    });

    api.post('/pages/:id/publish', rbac.requirePerm('pages.publish'), async (req, res, next) => {
      try {
        await live.flush('page:' + req.params.id);
        const p = d().prepare('SELECT * FROM pages WHERE id = ?').get(+req.params.id);
        if (!p) throw err(404, 'Page not found');
        d().prepare(`UPDATE pages SET published = draft, status = 'published', published_at = datetime('now') WHERE id = ?`).run(p.id);
        revision('page', p.id, p.draft, req.user.id, String(req.body?.note || 'Published').slice(0, 200));
        notify(p.id, req.user, 'published');
        res.json({ page: load(p.id) });
      } catch (e) { next(e); }
    });

    api.post('/pages/:id/unpublish', rbac.requirePerm('pages.publish'), (req, res, next) => {
      try {
        const id = +req.params.id;
        if (id === homeId()) throw err(400, 'The home page cannot be unpublished. Choose another home page first.');
        d().prepare(`UPDATE pages SET status = 'draft' WHERE id = ?`).run(id);
        notify(id, req.user, 'unpublished');
        res.json({ page: load(id) });
      } catch (e) { next(e); }
    });

    api.post('/pages/:id/discard', rbac.requirePerm('pages.edit'), (req, res, next) => {
      try {
        const p = load(+req.params.id);
        if (!p?.published) throw err(400, 'This page has no published version to go back to');
        d().prepare('UPDATE pages SET draft = published, draft_rev = draft_rev + 1 WHERE id = ?').run(p.id);
        notify(p.id, req.user, 'draft');
        res.json({ page: load(p.id) });
      } catch (e) { next(e); }
    });

    api.post('/pages/:id/duplicate', rbac.requirePerm('pages.edit'), (req, res, next) => {
      try {
        const p = load(+req.params.id);
        if (!p) throw err(404, 'Page not found');
        let slug = p.slug + '-copy', n = 2;
        while (d().prepare('SELECT 1 FROM pages WHERE IFNULL(parent_id,0) = ? AND slug = ?').get(p.parent_id || 0, slug)) slug = `${p.slug}-copy-${n++}`;
        const fresh = JSON.stringify(blocks.normalize(p.draft.map(b => ({ ...b, id: null }))));
        const r = d().prepare(`INSERT INTO pages (parent_id, slug, title, status, sort, draft, meta_title, meta_description, template, updated_by)
          VALUES (?,?,?,?,?,?,?,?,?,?)`).run(p.parent_id, slug, p.title + ' (copy)', 'draft', p.sort + 1, fresh, p.meta_title, p.meta_description, p.template, req.user.id);
        notify(r.lastInsertRowid, req.user, 'created');
        res.status(201).json({ page: load(r.lastInsertRowid) });
      } catch (e) { next(e); }
    });

    api.delete('/pages/:id', rbac.requirePerm('pages.delete'), (req, res, next) => {
      try {
        const id = +req.params.id;
        if (id === homeId()) throw err(400, 'The home page cannot be deleted');
        if (d().prepare('SELECT 1 FROM pages WHERE parent_id = ?').get(id)) throw err(400, 'Delete or move the subpages first');
        d().transaction(() => {
          d().prepare('DELETE FROM nav_items WHERE page_id = ?').run(id);
          d().prepare("DELETE FROM revisions WHERE entity = 'page' AND entity_id = ?").run(id);
          d().prepare('DELETE FROM pages WHERE id = ?').run(id);
        })();
        notify(id, req.user, 'deleted');
        res.json({ ok: true });
      } catch (e) { next(e); }
    });

    // Reorder / re-parent after drag & drop in the page tree: [{id, parent_id, sort}]
    api.put('/pages-order', rbac.requirePerm('pages.edit'), (req, res, next) => {
      try {
        const items = Array.isArray(req.body.items) ? req.body.items : [];
        d().transaction(() => {
          for (const it of items) {
            const cur = d().prepare('SELECT * FROM pages WHERE id = ?').get(+it.id);
            if (!cur) continue;
            const parentId = it.parent_id ? +it.parent_id : null;
            assertParent(cur.id, parentId);
            if (parentId !== cur.parent_id) assertSlugFree(parentId, cur.slug, cur.id);
            d().prepare('UPDATE pages SET parent_id = ?, sort = ? WHERE id = ?').run(parentId, +it.sort || 0, cur.id);
          }
        })();
        notify(0, req.user, 'order');
        res.json({ tree: tree() });
      } catch (e) { next(e); }
    });

    api.get('/pages/:id/revisions', rbac.requirePerm('pages.view'), (req, res) => {
      res.json({ revisions: d().prepare(`SELECT r.id, r.note, r.created_at, u.name, u.email FROM revisions r LEFT JOIN users u ON u.id = r.user_id
        WHERE entity = 'page' AND entity_id = ? ORDER BY r.id DESC`).all(+req.params.id) });
    });

    api.post('/pages/:id/revisions/:rid/restore', rbac.requirePerm('pages.edit'), (req, res, next) => {
      try {
        const r = d().prepare("SELECT * FROM revisions WHERE id = ? AND entity = 'page' AND entity_id = ?").get(+req.params.rid, +req.params.id);
        if (!r) throw err(404, 'Revision not found');
        d().prepare(`UPDATE pages SET draft = ?, draft_rev = draft_rev + 1, updated_at = datetime('now') WHERE id = ?`).run(r.content, r.entity_id);
        notify(r.entity_id, req.user, 'restored');
        res.json({ page: load(r.entity_id) });
      } catch (e) { next(e); }
    });
  },
};
