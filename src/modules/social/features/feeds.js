'use strict';
/*
 * Feeds (Admin → Social media → Feeds, block "Social media posts").
 *
 *   Fetched   every 30 minutes (and with "Refresh now") from every connected platform whose connector has feed():
 *             the latest posts with their photo, likes and comments. Posts stay when they drop out of the platform's
 *             latest (the newest 200 per platform are kept); a hidden post stays hidden.
 *   Block     the posts of the chosen platforms as a grid, a carousel or columns of different heights, each linking to
 *             the post. Photos come from this site (../media-cache.js), so a visitor never loads anything from a platform.
 */
const db = require('../../../core/db');
const blocks = require('../../../core/blocks');
const { esc } = require('../../../core/security');
const { clip, httpUrl, isoDate, count, safe, nameOf, badge, adminBadge, fmtDate, cssLink, T, admTime } = require('./reviews').shared;
const media = require('../media-cache');

const d = () => db.get();
const STATE = 'social_feeds_state';
const KEEP = 200;
const connect = () => require('../connect');
const getState = () => { const s = db.getSetting(STATE, {}) || {}; s.sources = s.sources || {}; return s; };

// ---------------------------------------------------------------- storage
function normalize(p) {
  if (!p || typeof p !== 'object') return null;
  const id = clip(p.id, 200);
  if (!id) return null;
  const image = httpUrl(p.image || p.thumb || p.picture);
  return { external_id: id, text: clip(p.text || p.message || p.caption, 5000), url: httpUrl(p.url || p.permalink), image: image ? media.url(image) : '',
    video: httpUrl(p.video) || (p.video === true ? 'yes' : ''), date: isoDate(p.date || p.created_time || p.timestamp), likes: count(p.likes), comments: count(p.comments) };
}
function store(platform, list, now) {
  const has = d().prepare('SELECT 1 FROM social_feed_items WHERE platform = ? AND external_id = ?');
  const up = d().prepare(`INSERT INTO social_feed_items (platform, external_id, text, url, image, video, date, likes, comments, fetched_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(platform, external_id) DO UPDATE SET text = excluded.text, url = excluded.url,
      image = CASE WHEN excluded.image != '' THEN excluded.image ELSE social_feed_items.image END, video = excluded.video,
      date = CASE WHEN excluded.date != '' THEN excluded.date ELSE social_feed_items.date END,
      likes = excluded.likes, comments = excluded.comments, fetched_at = excluded.fetched_at`);
  let added = 0;
  d().transaction(() => {
    for (const p of list) {
      if (!has.get(platform, p.external_id)) added++;
      up.run(platform, p.external_id, p.text, p.url, p.image, p.video, p.date, p.likes, p.comments, now);
    }
    // the newest are enough for a block; older ones go
    d().prepare(`DELETE FROM social_feed_items WHERE platform = ? AND id NOT IN (SELECT id FROM social_feed_items WHERE platform = ? ORDER BY date DESC, id DESC LIMIT ${KEEP})`).run(platform, platform);
  })();
  return added;
}

let busy = null;
function refresh() { if (!busy) busy = doRefresh().finally(() => { busy = null; }); return busy; }
async function doRefresh() {
  const c = connect();
  const defs = c.withCapability('feed');
  const state = getState();
  const out = { platforms: defs.length, fetched: 0, added: 0, errors: [] };
  for (const def of defs) {
    const now = new Date().toISOString();
    const s = { ...(state.sources[def.id] || {}), at: now };
    try {
      const res = await c.run(def.id, 'feed', { limit: 24 });
      const list = (Array.isArray(res) ? res : []).slice(0, 100).map(normalize).filter(Boolean);
      s.added = store(def.id, list, now);
      s.fetched = list.length;
      s.error = '';
      out.fetched += list.length; out.added += s.added;
    } catch (e) {
      s.error = clip(e.message, 300);
      out.errors.push(`${def.name}: ${s.error}`);
    }
    state.sources[def.id] = s;
  }
  state.at = new Date().toISOString();
  db.setSetting(STATE, state);
  return out;
}

function query({ platforms = null, limit = 6, hidden = 'no', offset = 0 } = {}) {
  const where = [], args = [];
  if (Array.isArray(platforms)) { if (!platforms.length) return []; where.push(`platform IN (${platforms.map(() => '?').join(',')})`); args.push(...platforms); }
  if (hidden === 'no') where.push('hidden = 0');
  else if (hidden === 'yes') where.push('hidden = 1');
  return d().prepare(`SELECT * FROM social_feed_items${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...args, Math.max(1, Math.min(500, +limit || 6)), Math.max(0, +offset || 0));
}
// platforms a block can show: connected ones with feed(), and any with stored posts
function platformIds() {
  const ids = safe(() => connect().withCapability('feed').map((x) => x.id), []);
  for (const r of safe(() => d().prepare('SELECT DISTINCT platform FROM social_feed_items').all(), [])) if (!ids.includes(r.platform)) ids.push(r.platform);
  return ids;
}
// the site's profile on a platform (Settings → Social media), for "Follow us on …"
function profileOf(id) {
  const def = safe(() => connect().get(id), null);
  const brand = (def && def.brand) || id;
  const u = safe(() => (db.getSetting('social', {}) || {}).profiles[brand], '');
  return /^https:\/\/[^\s"'<>]+$/.test(u || '') ? u : '';
}

// ---------------------------------------------------------------- the block
const SHOW = ['text', 'date', 'likes', 'platform'];
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 20.3s-7.6-4.6-9.2-9.3C1.7 7.6 3.9 4.3 7.3 4.3c2 0 3.6 1.1 4.7 2.7 1.1-1.6 2.7-2.7 4.7-2.7 3.4 0 5.6 3.3 4.5 6.7-1.6 4.7-9.2 9.3-9.2 9.3z" fill="currentColor"/></svg>';
const BUBBLE = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 5.5h16v10.5H10l-4.5 3.5V16H4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';
const LAYOUT = blocks.COLLECTION_FIELDS({ cols: 3 }).map((f) => (f.name === 'layout'
  ? { ...f, options: [...f.options.filter(([v]) => v !== 'list'), ['masonry', 'Columns (photos keep their own height)'], ['list', 'List (one per row)']] } : f));

const blockDef = {
  label: 'Social media posts', icon: 'grid', group: 'Content', description: 'The latest posts from Instagram, Facebook and other connected platforms',
  fields: [
    { name: 'title', type: 'text', label: 'Heading', max: 160 },
    { name: 'lead', type: 'textarea', label: 'Intro', max: 600 },
    // the connected platforms change while the site runs: the list is made when the editor asks for the block types
    { name: 'platforms', type: 'checks', label: 'Posts from', columns: true, hint: 'None ticked: all of them. A platform shows up here once it is connected under Social media → Connections.',
      get options() { return safe(() => platformIds().map((id) => [id, nameOf(id)]), []); } },
    { name: 'limit', type: 'number', label: 'How many', default: 6 },
    { name: 'show', type: 'checks', label: 'Show', options: [['text', 'Text'], ['date', 'Date'], ['likes', 'Likes and comments'], ['platform', 'Platform icon']], default: SHOW },
    { name: 'follow', type: 'checkbox', label: 'Buttons to the profiles (from Settings → Social media)', default: true },
    { name: 'tone', type: 'select', label: 'Background', options: [['light', 'Light'], ['slab', 'Grey slab (diagonal)']], default: 'light' },
    ...LAYOUT,
  ],
  defaults: { title: 'Follow us', lead: '', platforms: [], limit: 6, show: SHOW, follow: true, tone: 'light', cols: '3', layout: 'grid', mobile: 'stack', autoplay: 0 },
  render(data, ctx) {
    const t = T(ctx), f = ctx.f || (() => ''), lang = ctx.lang || (ctx.site && ctx.site.language) || 'en';
    const known = platformIds();
    const chosen = Array.isArray(data.platforms) && data.platforms.length ? data.platforms.filter((p) => known.includes(p)) : null;
    const show = new Set(Array.isArray(data.show) ? data.show : SHOW);
    const rows = safe(() => query({ platforms: chosen, limit: Math.max(1, Math.min(48, +data.limit || 6)) }), []);
    const used = [...new Set((chosen || known))];
    const follow = data.follow !== false ? used.map((p) => ({ p, url: profileOf(p) })).filter((x) => x.url) : [];
    const followHtml = follow.length ? `<div class="hw-feed__follow">${follow.map((x) => `<a class="btn btn-ghost-dark btn-sm" href="${esc(x.url)}" target="_blank" rel="noopener">${badge(x.p)}${esc(t('Follow us on {}', nameOf(x.p)))}<span class="hw-sr"> ${esc(t('(opens in a new window)'))}</span></a>`).join('')}</div>` : '';
    const head = `${data.title || f('title') ? `<h2 class="sec-title"${f('title')}>${esc(data.title)}</h2>` : ''}${data.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${esc(data.lead)}</p>` : ''}`;
    const wrap = (inner) => `<section class="sec b-feed${data.tone === 'slab' ? ' sec-slab' : ''}"><div class="wrap">${cssLink()}<div class="hw-feed__top"><div>${head}</div>${followHtml}</div>${inner}</div></section>`;
    if (!rows.length) return ctx.edit ? wrap(`<p class="cms-ph">${esc(t('No posts to show yet. Connect a platform under Social media → Connections, then refresh the posts under Social media → Feeds.'))}</p>`) : '';

    const items = rows.map((p) => {
      const name = nameOf(p.platform);
      const meta = [
        show.has('platform') ? badge(p.platform, t('On {}', name)) : '',
        show.has('date') && p.date ? `<time datetime="${esc(p.date)}">${esc(fmtDate(lang, p.date))}</time>` : '',
        show.has('likes') && p.likes !== null ? `<span class="hw-post__n" role="img" aria-label="${esc(t('Likes: {}', p.likes))}">${HEART}${esc(String(p.likes))}</span>` : '',
        show.has('likes') && p.comments !== null ? `<span class="hw-post__n" role="img" aria-label="${esc(t('Comments: {}', p.comments))}">${BUBBLE}${esc(String(p.comments))}</span>` : '',
      ].filter(Boolean).join('');
      const text = show.has('text') && p.text ? `<p class="hw-post__text">${esc(p.text)}</p>` : '';
      const img = p.image ? `<div class="hw-post__img"><img src="${esc(p.image)}" alt="${text ? '' : esc(t('Post on {}', name))}" loading="lazy" decoding="async">${p.video ? `<span class="hw-post__play" role="img" aria-label="${esc(t('Video'))}">${PLAY}</span>` : ''}</div>` : '';
      const inner = `${img}${text || meta ? `<div class="hw-post__body">${text}${meta ? `<div class="hw-post__meta">${meta}</div>` : ''}</div>` : ''}`;
      // a post without a link of its own still shows, just not as a link
      return `<article class="card hw-post${p.image ? ' has-img' : ''}">${p.url ? `<a class="hw-post__link" href="${esc(p.url)}" target="_blank" rel="noopener nofollow">${inner}<span class="hw-sr"> ${esc(t('{} (opens in a new window)', t('Post on {}', name)))}</span></a>` : `<div class="hw-post__link">${inner}</div>`}</article>`;
    });
    const label = data.title || t('Social media posts');
    // columns of different heights: plain CSS columns (the collection helper has no such layout)
    const list = data.layout === 'masonry'
      ? `<div class="hw-feed hw-feed--masonry" style="--cols:${Math.max(1, Math.min(6, +data.cols || 3))}" role="list" aria-label="${esc(label)}">${items.map((x) => `<div role="listitem">${x}</div>`).join('')}</div>`
      : blocks.helpers.collection(items, { cols: data.cols, layout: data.layout, mobile: data.mobile, autoplay: data.autoplay, cls: 'cards hw-feed', label, t });
    return wrap(list);
  },
};

// ---------------------------------------------------------------- admin: Social media → Feeds
function screens(router, ui) {
  const BASE = `${ui.BASE}/feeds`;
  const back = (q) => (/^\?[\w=&%.+-]*$/.test(String(q || '')) ? String(q) : '');
  const go = (res, q, msg, bad) => { const p = new URLSearchParams(back(q).slice(1)); p.delete('ok'); p.delete('error'); if (msg) p.set(bad ? 'error' : 'ok', msg); const s = p.toString(); res.redirect(`${BASE}${s ? '?' + s : ''}`); };

  router.get('/', (req, res) => {
    const known = platformIds();
    const plat = known.includes(req.query.platform) ? req.query.platform : '';
    const state = ['yes', 'no'].includes(req.query.show) ? req.query.show : 'all';
    const page = Math.max(1, Math.min(1000, parseInt(req.query.page, 10) || 1));
    let rows = query({ platforms: plat ? [plat] : null, hidden: state, limit: 49, offset: (page - 1) * 48 });
    const more = rows.length > 48; rows = rows.slice(0, 48);
    const counts = Object.fromEntries(d().prepare('SELECT platform, COUNT(*) n, SUM(hidden) h FROM social_feed_items GROUP BY platform').all().map((r) => [r.platform, r]));
    const ps = getState().sources;
    const connected = safe(() => connect().withCapability('feed').map((x) => x.id), []);
    const qs = new URLSearchParams(Object.entries({ platform: plat, show: state === 'all' ? '' : state, page: page > 1 ? String(page) : '' }).filter(([, v]) => v)).toString();
    const here = qs ? '?' + qs : '';
    const cards = known.map((id) => {
      const c = counts[id] || { n: 0, h: 0 }, p = ps[id] || {};
      return `<div class="card" style="display:flex;flex-direction:column;gap:.45rem">
  <div style="display:flex;gap:.6rem;align-items:center">${adminBadge(id)}<strong translate="no">${esc(nameOf(id))}</strong></div>
  <p class="small" style="margin:0">${c.n === 1 ? '1 post kept here' : `${c.n} posts kept here`}${c.h ? ` · <span>${c.h} hidden</span>` : ''}</p>
  <p class="small muted" style="margin:0">${p.at ? `Last fetched: <span translate="no">${esc(admTime(p.at))}</span>` : 'Not fetched yet'}</p>
  ${p.error ? `<p class="small" style="margin:0;color:var(--red-text)">${esc(p.error)}</p>` : ''}
</div>`;
    }).join('');
    const opt = (v, label, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
    const filter = `<form method="get" action="${BASE}" class="row" style="gap:.6rem;flex-wrap:wrap;align-items:flex-end">
  <label class="field" style="margin:0"><span>Platform</span><select name="platform">${opt('', 'All platforms', plat)}${known.map((id) => opt(id, nameOf(id), plat)).join('')}</select></label>
  <label class="field" style="margin:0"><span>Show</span><select name="show">${opt('all', 'All', state)}${opt('no', 'Shown on the site', state)}${opt('yes', 'Hidden', state)}</select></label>
  <button class="btn">Filter</button></form>`;
    const items = rows.map((p) => `<div style="display:flex;flex-direction:column;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--card,#fff);${p.hidden ? 'opacity:.55' : ''}">
  ${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy" style="display:block;width:100%;aspect-ratio:1;object-fit:cover;background:var(--slab-2,#eef0f3)">` : ''}
  <div style="padding:.7rem .8rem;display:flex;flex-direction:column;gap:.4rem;flex:1">
    <div style="display:flex;gap:.45rem;align-items:center">${adminBadge(p.platform, 1.4)}<span class="small muted" translate="no">${esc((p.date || '').slice(0, 10))}</span>${p.hidden ? '<span class="chip">Hidden</span>' : ''}</div>
    ${p.text ? `<p class="small" translate="no" style="margin:0;overflow-wrap:anywhere">${esc(p.text.length > 220 ? p.text.slice(0, 220) + '…' : p.text)}</p>` : ''}
    <p class="small muted" style="margin:0" translate="no">♥ ${esc(String(p.likes ?? '–'))} · 💬 ${esc(String(p.comments ?? '–'))}</p>
    <div style="display:flex;gap:.4rem;margin-top:auto;flex-wrap:wrap;align-items:center">
      <form method="post" action="${BASE}/${p.id}/toggle"><input type="hidden" name="back" value="${esc(here)}"><button class="btn btn-sm">${p.hidden ? 'Show' : 'Hide'}</button></form>
      ${p.url ? `<a class="small" href="${esc(p.url)}" target="_blank" rel="noopener">Open the post</a>` : ''}
    </div>
  </div>
</div>`).join('');
    const pager = page > 1 || more ? `<div class="row" style="gap:.5rem;margin-top:1rem">${page > 1 ? `<a class="btn btn-sm" href="${BASE}?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(qs)), page: String(page - 1) })}">Previous</a>` : ''}${more ? `<a class="btn btn-sm" href="${BASE}?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(qs)), page: String(page + 1) })}">Next</a>` : ''}</div>` : '';
    const last = getState().at;
    res.screen(ui.page(req, 'feeds', `
<div class="stack">
  <div class="card">
    <h2 style="margin-top:0">Feeds</h2>
    <p class="muted">The latest posts of the connected platforms are fetched every 30 minutes. Hide a post to keep it off the website. The block “Social media posts” shows them on a page.</p>
    <div class="row" style="gap:.5rem;flex-wrap:wrap;align-items:center">
      ${connected.length ? `<form method="post" action="${BASE}/refresh"><input type="hidden" name="back" value="${esc(here)}"><button class="btn btn-red">Refresh now</button></form>` : `<a class="btn btn-red" href="${ui.BASE}/connections">Connect a platform</a>`}
      ${last ? `<span class="muted small">Last refresh: <span translate="no">${esc(admTime(last))}</span></span>` : ''}
    </div>
    ${connected.length ? '' : '<p class="muted small">No connected platform can give posts yet. Connect Instagram or Facebook under Connections.</p>'}
  </div>
  ${cards ? `<div style="display:grid;gap:1rem;grid-template-columns:repeat(auto-fill,minmax(14rem,1fr))">${cards}</div>` : ''}
  <div class="card">
    ${filter}
    ${items ? `<div style="display:grid;gap:1rem;grid-template-columns:repeat(auto-fill,minmax(13rem,1fr));margin-top:1rem">${items}</div>` : '<p class="muted" style="margin-top:1rem">No posts here yet.</p>'}
    ${pager}
  </div>
</div>`), { title: 'Social media · Feeds' });
  });

  router.post('/refresh', async (req, res, next) => {
    try {
      const r = await refresh();
      if (!r.platforms) return go(res, req.body.back, 'No connected platform can give posts.', true);
      const msg = `Fetched ${r.fetched === 1 ? '1 post' : `${r.fetched} posts`} from ${r.platforms === 1 ? '1 platform' : `${r.platforms} platforms`}; ${r.added} new.`;
      go(res, req.body.back, r.errors.length ? `${msg} ${r.errors.join(' · ')}` : msg, r.errors.length > 0);
    } catch (e) { next(e); }
  });
  router.post('/:id/toggle', (req, res) => {
    d().prepare('UPDATE social_feed_items SET hidden = 1 - hidden WHERE id = ?').run(+req.params.id);
    go(res, req.body.back);
  });
}

module.exports = {
  id: 'feeds', label: 'Feeds', order: 40,
  summary: 'The latest posts from Instagram, Facebook and other platforms as a block on the website, refreshed every 30 minutes.',
  blocks: { 'social-feed': blockDef },
  migrations: [{
    id: 'social_feeds_001', version: '1.16.0', order: 240, description: 'Social media: the latest posts of the platforms, for the block “Social media posts”',
    up(db1) {
      db1.exec(`
        CREATE TABLE IF NOT EXISTS social_feed_items (id INTEGER PRIMARY KEY, platform TEXT NOT NULL, external_id TEXT NOT NULL,
          text TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', image TEXT NOT NULL DEFAULT '', video TEXT NOT NULL DEFAULT '',
          date TEXT NOT NULL DEFAULT '', likes INTEGER, comments INTEGER, hidden INTEGER NOT NULL DEFAULT 0, fetched_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (platform, external_id));
        CREATE INDEX IF NOT EXISTS social_feed_items_list ON social_feed_items(platform, hidden, date);`);
    },
  }],
  screens,
  setup(_ctx, { connect: c }) {
    c.every('feeds', 30, () => (c.withCapability('feed').length ? refresh() : null));
  },
  refresh, query,
};
