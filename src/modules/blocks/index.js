'use strict';
// Content block types + fixed blocks (shared blocks used in theme regions and on pages).
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const blocks = require('../../core/blocks');
const pages = require('../pages');

const err = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const link = (l, cls, f, path) => l && l.url ? `<a class="${cls}" href="${blocks.helpers.esc(l.url)}"${f ? f(path, 'link') : ''}>${blocks.helpers.esc(l.label || 'Read more')}</a>` : (f && f('x') ? `<a class="${cls} cms-empty" href="#"${f(path, 'link')}>+ Button</a>` : '');

const BLOCKS = {
  hero: {
    label: 'Hero', icon: 'star', group: 'Layout', description: 'Large heading with intro and button',
    fields: [
      { name: 'eyebrow', type: 'text', label: 'Small heading above', max: 80 },
      { name: 'title', type: 'text', label: 'Heading', max: 200 },
      { name: 'lead', type: 'textarea', label: 'Intro', max: 600 },
      { name: 'button', type: 'link', label: 'Button' },
      { name: 'secondary', type: 'link', label: 'Second button' },
      { name: 'image', type: 'image', label: 'Image (optional)' },
      { name: 'style', type: 'select', label: 'Style', options: [['dark', 'Dark with network'], ['light', 'Light']], default: 'dark' },
    ],
    defaults: { title: 'A strong heading', lead: 'One or two sentences that explain what this page is about.', style: 'dark' },
    render(d, { f, h }) {
      return `<section class="b-hero b-hero--${h.esc(d.style || 'dark')}">
  ${d.style !== 'light' ? '<canvas class="net" aria-hidden="true"></canvas>' : ''}
  <div class="wrap b-hero__inner">
    <div class="b-hero__text">
      ${d.eyebrow || f('eyebrow') ? `<p class="eyebrow"${f('eyebrow')}>${h.esc(d.eyebrow)}</p>` : ''}
      <h1${f('title')}>${h.esc(d.title)}</h1>
      ${d.lead || f('lead') ? `<p class="lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
      <div class="actions">${link(d.button, 'btn btn-red', f, 'button')}${link(d.secondary, 'btn btn-ghost', f, 'secondary')}</div>
    </div>
    ${d.image ? `<figure class="b-hero__media"${f('image', 'image')}>${h.img(d.image, '')}</figure>` : ''}
  </div>
</section>`;
    },
  },

  richtext: {
    label: 'Text', icon: 'text', group: 'Content', description: 'Formatted text with headings, lists and links',
    fields: [
      { name: 'html', type: 'richtext', label: 'Text' },
      { name: 'width', type: 'select', label: 'Width', options: [['narrow', 'Narrow'], ['wide', 'Wide']], default: 'narrow' },
    ],
    defaults: { html: '<h2>A heading</h2><p>Some text.</p>', width: 'narrow' },
    render(d, { f, h }) {
      return `<section class="sec b-text"><div class="wrap ${d.width === 'wide' ? '' : 'wrap-narrow'} prose"${f('html', 'richtext')}>${h.sanitizeHtml(d.html)}</div></section>`;
    },
  },

  image: {
    label: 'Image', icon: 'image', group: 'Content', description: 'A single image with caption',
    fields: [
      { name: 'src', type: 'image', label: 'Image' },
      { name: 'alt', type: 'text', label: 'Alternative text (for screen readers)' },
      { name: 'caption', type: 'text', label: 'Caption' },
      { name: 'wide', type: 'checkbox', label: 'Full width' },
    ],
    defaults: { src: '', alt: '', caption: '' },
    render(d, { f, h }) {
      return `<section class="sec b-image"><figure class="wrap ${d.wide ? '' : 'wrap-narrow'}">
  <div class="b-image__frame"${f('src', 'image')}>${d.src ? h.img(d.src, d.alt) : '<span class="cms-ph">Click to choose an image</span>'}</div>
  ${d.caption || f('caption') ? `<figcaption${f('caption')}>${h.esc(d.caption)}</figcaption>` : ''}
</figure></section>`;
    },
  },

  cards: {
    label: 'Cards', icon: 'grid', group: 'Content', description: 'Grid of cards, e.g. services or features',
    fields: [
      { name: 'title', type: 'text', label: 'Heading' },
      { name: 'lead', type: 'textarea', label: 'Intro' },
      { name: 'items', type: 'list', label: 'Cards', max: 12, fields: [
        { name: 'title', type: 'text', label: 'Title' },
        { name: 'text', type: 'textarea', label: 'Text' },
        { name: 'link', type: 'link', label: 'Link' },
      ] },
      { name: 'tone', type: 'select', label: 'Background', options: [['light', 'Light'], ['slab', 'Grey slab (diagonal)']], default: 'light' },
    ],
    defaults: { title: 'What we do', items: [{ title: 'First', text: 'Short description.' }, { title: 'Second', text: 'Short description.' }, { title: 'Third', text: 'Short description.' }] },
    render(d, { f, h }) {
      const items = (d.items || []).map((it, i) => `<article class="card">
      <h3${f(`items.${i}.title`)}>${h.esc(it.title)}</h3>
      <p${f(`items.${i}.text`, 'textarea')}>${h.esc(it.text)}</p>
      ${link(it.link, 'card-link', f, `items.${i}.link`)}
    </article>`).join('');
      return `<section class="sec b-cards${d.tone === 'slab' ? ' sec-slab' : ''}"><div class="wrap">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  ${d.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
  <div class="cards">${items}</div>
</div></section>`;
    },
  },

  cta: {
    label: 'Call to action', icon: 'megaphone', group: 'Layout', description: 'Dark closing band with a button',
    fields: [
      { name: 'title', type: 'text', label: 'Heading' },
      { name: 'text', type: 'textarea', label: 'Text' },
      { name: 'button', type: 'link', label: 'Button' },
    ],
    defaults: { title: 'Ready to start?', text: 'Tell us what you need and get a quote within two working days.', button: { label: 'Get in touch', url: '/contact' } },
    render(d, { f, h }) {
      return `<section class="closing"><div class="wrap closing__inner">
  <h2${f('title')}>${h.esc(d.title)}</h2>
  ${d.text || f('text') ? `<p${f('text', 'textarea')}>${h.esc(d.text)}</p>` : ''}
  <div class="actions">${link(d.button, 'btn btn-red', f, 'button')}</div>
</div></section>`;
    },
  },

  faq: {
    label: 'FAQ', icon: 'help', group: 'Content', description: 'Questions that open on click',
    fields: [
      { name: 'title', type: 'text', label: 'Heading' },
      { name: 'items', type: 'list', label: 'Questions', max: 30, fields: [
        { name: 'q', type: 'text', label: 'Question' },
        { name: 'a', type: 'textarea', label: 'Answer' },
      ] },
    ],
    defaults: { title: 'Frequently asked questions', items: [{ q: 'A question?', a: 'The answer.' }] },
    render(d, { f, h, edit }) {
      return `<section class="sec b-faq"><div class="wrap wrap-narrow">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  ${(d.items || []).map((it, i) => `<details class="faq"${edit ? ' open' : ''}><summary${f(`items.${i}.q`)}>${h.esc(it.q)}</summary><p${f(`items.${i}.a`, 'textarea')}>${h.esc(it.a)}</p></details>`).join('')}
</div></section>`;
    },
  },

  fixed: {
    label: 'Fixed block', icon: 'pin', group: 'Shared', description: 'Places a shared fixed block (edit once, shown everywhere)',
    fields: [{ name: 'key', type: 'fixed', label: 'Fixed block' }],
    defaults: { key: '' },
    render(d, ctx) {
      if (!d.key) return ctx.edit ? '<div class="cms-ph wrap">Choose a fixed block in the panel</div>' : '';
      return ctx.fixed(d.key);
    },
  },
};

// ---------- fixed blocks storage ----------
function loadFixed(key) {
  const r = db.get().prepare('SELECT * FROM fixed_blocks WHERE key = ?').get(key);
  return r && { ...r, draft: db.json.parse(r.draft, []), published: db.json.parse(r.published, null), has_changes: r.published !== r.draft };
}
const keyOk = (k) => /^[a-z0-9][a-z0-9-]{0,40}$/.test(k || '');

module.exports = {
  id: 'blocks', name: 'Blocks', core: true,
  description: 'Content block types and fixed blocks shared between pages.',
  permissions: { 'blocks.manage': 'Manage fixed blocks (header, footer and shared blocks)' },
  admin: [{ id: 'fixed', label: 'Fixed blocks', icon: 'pin', perm: 'blocks.manage', order: 20 }],
  blocks: BLOCKS,
  loadFixed,

  setup({ app, api, io, live, render }) {
    const d = () => db.get();
    const notify = (key, user, kind) => {
      io.to('admins').emit('fixed:changed', { key, by: user?.name || user?.email, userId: user?.id, kind });
      if (kind === 'draft') live.invalidate('fixed:' + key, user?.name || user?.email);
      if (kind === 'deleted') live.drop('fixed:' + key, 'This fixed block was deleted');
    };
    let lastPing = 0;
    live.register('fixed', {
      perm: 'blocks.manage',
      load: (key) => { const f = loadFixed(key); return f ? { blocks: f.draft } : null; },
      normalize: (st) => ({ blocks: blocks.normalize(st && st.blocks).filter(b => b.type !== 'fixed') }),
      save: (key, st) => {
        const r = d().prepare(`UPDATE fixed_blocks SET draft = ?, draft_rev = draft_rev + 1, updated_at = datetime('now') WHERE key = ?`).run(JSON.stringify(st.blocks), key);
        if (!r.changes) throw new Error('fixed block no longer exists');
        if (Date.now() - lastPing > 3000) { lastPing = Date.now(); io.to('admins').emit('fixed:changed', { key, kind: 'autosave' }); }
      },
      renderBlock: (key, st, blockId, socket) => render.liveBlock('fixed:' + key, st, blockId, socket.data.user),
    });
    live.registerForm('fixed-settings', 'blocks.manage');

    app.get('/admin/fixed-preview/:key', rbac.requirePerm('pages.view', 'blocks.manage'), (req, res) => {
      const f = loadFixed(req.params.key);
      if (!f) return res.status(404).end();
      render.fixedPreview(req, res, f.key, f.name);
    });

    api.get('/block-types', rbac.requireAuth, (_req, res) => res.json({ types: blocks.list() }));

    api.get('/fixed', rbac.requireAuth, (_req, res) => {
      const rows = d().prepare(`SELECT id, key, name, description, updated_at, draft_rev, (published IS NULL OR published != draft) has_changes FROM fixed_blocks ORDER BY name`).all();
      // which pages use each fixed block
      const usage = {};
      for (const p of pages.all()) {
        const page = pages.load(p.id);
        for (const b of page.draft) if (b.type === 'fixed' && b.data?.key) (usage[b.data.key] ||= []).push({ id: p.id, title: p.title });
      }
      res.json({ fixed: rows.map(r => ({ ...r, has_changes: !!r.has_changes, used_on: usage[r.key] || [] })) });
    });

    api.get('/fixed/:key', rbac.requireAuth, (req, res) => {
      const f = loadFixed(req.params.key);
      if (!f) return res.status(404).json({ error: 'Fixed block not found' });
      res.json({ fixed: f });
    });

    api.post('/fixed', rbac.requirePerm('blocks.manage'), (req, res, next) => {
      try {
        const key = pages.slugify(req.body.key || req.body.name);
        if (!keyOk(key)) throw err(400, 'Use a short key with letters, digits and dashes');
        if (loadFixed(key)) throw err(409, 'A fixed block with this key already exists');
        const content = JSON.stringify(blocks.normalize([blocks.create(req.body.type || 'richtext')]));
        d().prepare('INSERT INTO fixed_blocks (key, name, description, draft) VALUES (?,?,?,?)')
          .run(key, String(req.body.name || key).slice(0, 80), String(req.body.description || '').slice(0, 300), content);
        notify(key, req.user, 'created');
        res.status(201).json({ fixed: loadFixed(key) });
      } catch (e) { next(e); }
    });

    api.put('/fixed/:key', rbac.requirePerm('blocks.manage'), (req, res, next) => {
      try {
        const f = loadFixed(req.params.key);
        if (!f) throw err(404, 'Fixed block not found');
        d().prepare('UPDATE fixed_blocks SET name = ?, description = ? WHERE id = ?')
          .run(String(req.body.name ?? f.name).slice(0, 80), String(req.body.description ?? f.description ?? '').slice(0, 300), f.id);
        res.json({ fixed: loadFixed(f.key) });
      } catch (e) { next(e); }
    });

    api.put('/fixed/:key/draft', rbac.requirePerm('blocks.manage'), async (req, res, next) => {
      try {
        await live.flush('fixed:' + req.params.key);
        const f = d().prepare('SELECT id, key, draft_rev FROM fixed_blocks WHERE key = ?').get(req.params.key);
        if (!f) throw err(404, 'Fixed block not found');
        if (req.body.rev !== undefined && +req.body.rev !== f.draft_rev && !req.body.force)
          throw err(409, 'This fixed block was changed by someone else in the meantime', { current: loadFixed(f.key) });
        // A fixed block cannot contain fixed blocks (prevents loops)
        const content = JSON.stringify(blocks.normalize(req.body.blocks).filter(b => b.type !== 'fixed'));
        d().prepare(`UPDATE fixed_blocks SET draft = ?, draft_rev = draft_rev + 1, updated_at = datetime('now') WHERE id = ?`).run(content, f.id);
        notify(f.key, req.user, 'draft');
        const after = loadFixed(f.key);
        res.json({ rev: after.draft_rev, has_changes: after.has_changes, blocks: after.draft });
      } catch (e) { next(e); }
    });

    api.post('/fixed/:key/publish', rbac.requirePerm('blocks.manage'), async (req, res, next) => {
      try {
        await live.flush('fixed:' + req.params.key);
        const f = loadFixed(req.params.key);
        if (!f) throw err(404, 'Fixed block not found');
        d().prepare('UPDATE fixed_blocks SET published = draft WHERE id = ?').run(f.id);
        pages.revision('fixed', f.id, JSON.stringify(f.draft), req.user.id, 'Published');
        notify(f.key, req.user, 'published');
        res.json({ fixed: loadFixed(f.key) });
      } catch (e) { next(e); }
    });

    api.post('/fixed/:key/discard', rbac.requirePerm('blocks.manage'), (req, res, next) => {
      try {
        const f = loadFixed(req.params.key);
        if (!f?.published) throw err(400, 'Nothing published to go back to');
        d().prepare('UPDATE fixed_blocks SET draft = published, draft_rev = draft_rev + 1 WHERE id = ?').run(f.id);
        notify(f.key, req.user, 'draft');
        res.json({ fixed: loadFixed(f.key) });
      } catch (e) { next(e); }
    });

    api.delete('/fixed/:key', rbac.requirePerm('blocks.manage'), (req, res, next) => {
      try {
        const f = loadFixed(req.params.key);
        if (!f) throw err(404, 'Fixed block not found');
        d().prepare('DELETE FROM fixed_blocks WHERE id = ?').run(f.id);
        d().prepare("DELETE FROM revisions WHERE entity = 'fixed' AND entity_id = ?").run(f.id);
        notify(f.key, req.user, 'deleted');
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
  },
};
