'use strict';
/*
 * Videos (Admin → Social media → Videos): the videos of the site's YouTube channel and chosen playlists, imported every
 * hour into social_videos, and videos added one by one by their address. The owner hides or pins them; the block
 * "YouTube videos" shows them as thumbnails that load YouTube's privacy-enhanced player only after a click, so a
 * visitor's browser asks YouTube nothing before that (the thumbnails are kept on this site, media-cache.js).
 *
 * Choices (connect.settings('youtube')): uploads (the channel's own videos, default on), playlists [{ id, title }],
 * limit (videos per list), refreshed_at, refresh_error.
 */
const db = require('../../../core/db');
const blocks = require('../../../core/blocks');
const { esc } = require('../../../core/security');
const mediaCache = require('../media-cache');

const err = (status, message) => Object.assign(new Error(message), { status });
const SOURCE = 'youtube';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
let connectRef = null;
const connect = () => connectRef || (connectRef = require('../connect'));
const yt = () => connect().get('youtube');

// ---------------------------------------------------------------- storage
const migrations = [{
  id: 'social_videos_001', version: '1.16.0', order: 210, description: 'Social media: videos imported from YouTube (or added by their address), hidden or pinned',
  up(d) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS social_videos (id INTEGER PRIMARY KEY, source TEXT NOT NULL DEFAULT 'youtube', external_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', thumb TEXT NOT NULL DEFAULT '',
        published TEXT NOT NULL DEFAULT '', duration INTEGER, hidden INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0,
        sort INTEGER NOT NULL DEFAULT 0, lists TEXT NOT NULL DEFAULT ',', origin TEXT NOT NULL DEFAULT 'import',
        fetched_at TEXT NOT NULL DEFAULT (datetime('now')), created_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE UNIQUE INDEX IF NOT EXISTS social_videos_ext ON social_videos(source, external_id);
      CREATE INDEX IF NOT EXISTS social_videos_order ON social_videos(hidden, pinned, published);`);
  },
}];

const q = () => db.get();
const LIST_ID = /^(uploads|(PL|UU|OL|FL|LL|RD)[A-Za-z0-9_-]{8,64})$/;
// one video in or updated; what the owner chose (hidden, pinned) stays
function upsert(v, list, origin = 'import') {
  if (!VIDEO_ID.test(v.id || '')) return;
  const thumb = mediaCache.url(v.thumb || '') || '';
  const tag = list && LIST_ID.test(list) ? `,${list},` : ',';
  q().prepare(`INSERT INTO social_videos (source, external_id, title, description, url, thumb, published, duration, lists, origin, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(source, external_id) DO UPDATE SET title = CASE WHEN excluded.title != '' THEN excluded.title ELSE social_videos.title END,
      description = CASE WHEN excluded.description != '' THEN excluded.description ELSE social_videos.description END, url = excluded.url,
      thumb = CASE WHEN excluded.thumb != '' THEN excluded.thumb ELSE social_videos.thumb END,
      published = CASE WHEN excluded.published != '' THEN excluded.published ELSE social_videos.published END,
      duration = COALESCE(excluded.duration, social_videos.duration),
      lists = CASE WHEN instr(social_videos.lists, ?) > 0 OR ? = ',' THEN social_videos.lists ELSE social_videos.lists || substr(?, 2) END,
      fetched_at = excluded.fetched_at`)
    .run(SOURCE, v.id, String(v.title || '').slice(0, 300), String(v.description || '').slice(0, 5000), `https://www.youtube.com/watch?v=${v.id}`, thumb,
      String(v.published || '').slice(0, 40), Number.isFinite(+v.duration) && v.duration !== null ? Math.round(+v.duration) : null, tag, origin, tag, tag, tag);
}

// the videos for the block and the admin: { source: all | pinned | playlist, playlist, limit, hidden }
function list({ source = 'all', playlist = '', limit = 12, withHidden = false } = {}) {
  const where = [withHidden ? '1 = 1' : 'hidden = 0'], args = [];
  if (source === 'pinned') where.push('pinned = 1');
  if (source === 'hidden') where.push('hidden = 1');
  if (source === 'playlist') { where.push('instr(lists, ?) > 0'); args.push(`,${playlist},`); }
  try {
    return q().prepare(`SELECT * FROM social_videos WHERE ${where.join(' AND ')} ORDER BY pinned DESC, sort DESC, published DESC, id DESC LIMIT ?`)
      .all(...args, Math.max(1, Math.min(500, Math.round(+limit) || 12)));
  } catch { return []; }   // before the migration ran
}
const count = () => { try { return q().prepare('SELECT COUNT(*) AS n, SUM(hidden) AS h, SUM(pinned) AS p FROM social_videos').get(); } catch { return { n: 0, h: 0, p: 0 }; } };

// ---------------------------------------------------------------- importing
const choices = () => { const s = connect().settings('youtube'); return { ...s, uploads: s.uploads !== false, playlists: Array.isArray(s.playlists) ? s.playlists : [], limit: Math.max(1, Math.min(500, +s.limit || 50)) }; };
let running = null;
// the channel's videos and the chosen playlists → social_videos; { added, lists, error }
function refresh() {
  if (running) return running;
  running = (async () => {
    const c = connect();
    if (!c.get('youtube') || !c.status('youtube').connected) return { skipped: true, videos: 0 };
    const s = choices();
    const lists = [...(s.uploads ? ['uploads'] : []), ...s.playlists.map((p) => p.id).filter((id) => LIST_ID.test(id))];
    let videos = 0;
    const errors = [];
    for (const l of lists) {
      try {
        const got = await c.run('youtube', 'videos', { source: l, limit: s.limit });
        for (const v of got) upsert(v, l);
        videos += got.length;
      } catch (e) { errors.push(`${l === 'uploads' ? 'Channel' : l}: ${e.message}`); }
    }
    c.setSettings('youtube', { refreshed_at: new Date().toISOString(), refresh_error: errors.join(' · ').slice(0, 500) });
    return { videos, lists: lists.length, error: errors.join(' · ') };
  })().finally(() => { running = null; });
  return running;
}

// a video added by its address (works without a connection)
async function addByUrl(input) {
  const v = require('../../media/av').youtube(input);
  if (!v) throw err(400, 'That is not the address of a YouTube video');
  const c = connect();
  const info = await yt().video(c.peek('youtube'), v.id);
  upsert(info, '', 'manual');
  q().prepare("UPDATE social_videos SET hidden = 0 WHERE source = ? AND external_id = ?").run(SOURCE, v.id);
  return info;
}

// ---------------------------------------------------------------- admin screens (Admin → Social media → Videos)
const clock = (sec) => { sec = Math.round(+sec || 0); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
const day = (iso) => (iso ? String(iso).slice(0, 10) : '');
// the screen's styles are in ../assets/social-admin.css (the admin's CSP allows no inline <style>)

function screens(router, ui) {
  const B = ui.BASE + '/videos';
  const back = (q1) => `${B}?${new URLSearchParams(q1)}`;

  router.get('/', async (req, res, next) => {
    try {
      const c = ui.connect, st = c.get('youtube') ? c.status('youtube') : null, s = choices();
      const show = ['all', 'hidden', 'pinned'].includes(req.query.show) ? req.query.show : 'all';
      const rows = list({ source: show === 'all' ? 'all' : show, withHidden: true, limit: 300 });
      const n = count();
      // the channel's playlists (with an API key), to tick
      let playlists = [], plError = '';
      if (st && st.connected && c.creds('youtube').api_key) {
        try { playlists = await yt().playlists(await c.use('youtube')); } catch (e) { plError = e.message; }
      }
      const chosen = new Set(s.playlists.map((p) => p.id));
      const extra = s.playlists.filter((p) => !playlists.some((x) => x.id === p.id));
      const channel = st ? `<div class="card stack"><header class="row">${ui.brandIcon('youtube')}<h2 style="margin:0">Channel</h2><span class="right">${ui.chip(st)}</span></header>
  ${st.connected ? `<p>${s.channel_title ? `<strong>${esc(s.channel_title)}</strong> · ` : ''}${esc(c.creds('youtube').channel)}${c.creds('youtube').api_key ? ' · <span class="muted">with an API key</span>' : ' · <span class="muted">without an API key: the newest 15 videos per list</span>'}</p>`
    : '<p class="muted">No channel yet. Fill in the address of your YouTube channel; an API key is optional.</p>'}
  ${s.refreshed_at ? `<p class="small muted">Last refreshed ${esc(s.refreshed_at.slice(0, 16).replace('T', ' '))} (UTC). The videos are refreshed every hour.</p>` : ''}
  ${s.refresh_error ? `<p class="soc-msg err">${esc(s.refresh_error)}</p>` : ''}
  <div class="row"><a class="btn btn-sm" href="${ui.BASE}/connections/youtube">${st.configured ? 'Channel and API key' : 'Set up YouTube'}</a>
  ${st.connected ? `<form method="post" action="${B}/refresh"><button class="btn btn-sm btn-red">Refresh now</button></form>` : ''}</div>
</div>` : '';
      const importForm = st && st.connected ? `<div class="card"><h2>What to import</h2>
<form method="post" action="${B}/settings" class="soc-form">
  <label class="check"><input type="checkbox" name="uploads" value="1"${s.uploads ? ' checked' : ''}> The videos of the channel</label>
  ${playlists.length ? `<fieldset class="soc-checks"><legend>Playlists of the channel</legend>${playlists.map((p) => `<label class="check"><input type="checkbox" name="playlist" value="${esc(p.id)}"${chosen.has(p.id) ? ' checked' : ''}> ${esc(p.title)} <small class="muted">(${p.count})</small></label>`).join('')}</fieldset>` : ''}
  ${plError ? `<p class="small" style="color:var(--red-text)">${esc(plError)}</p>` : ''}
  <label class="field"><span>Other playlists</span><textarea name="more" rows="3" placeholder="https://www.youtube.com/playlist?list=…">${esc(extra.map((p) => p.id).join('\n'))}</textarea><small>The address or ID of a playlist, one per line. Also playlists of other channels.</small></label>
  <label class="field"><span>Videos per list</span><input type="number" name="limit" min="1" max="500" value="${s.limit}"><small>Without an API key YouTube gives at most 15.</small></label>
  <div><button class="btn btn-red">Save</button></div>
</form></div>` : '';
      const add = `<div class="card"><h2>Add a video</h2><form method="post" action="${B}/add" class="row">
  <input type="url" name="url" required placeholder="https://www.youtube.com/watch?v=…" aria-label="Address of a YouTube video" style="flex:1 1 18rem;min-width:0">
  <button class="btn">Add</button></form><p class="small muted">Any YouTube video, also of another channel. It stays until you delete it.</p></div>`;
      const filters = [['all', `All (${+n.n || 0})`], ['pinned', `Pinned (${+n.p || 0})`], ['hidden', `Hidden (${+n.h || 0})`]]
        .map(([k, l]) => `<a class="btn btn-sm${show === k ? ' btn-dark' : ''}" href="${B}?show=${k}">${esc(l)}</a>`).join(' ');
      const trs = rows.map((v) => `<tr class="${v.hidden ? 'off' : ''}">
  <td>${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy">` : ''}</td>
  <td><a class="t" href="${esc(v.url)}" target="_blank" rel="noopener">${esc(v.title || v.external_id)}</a><br><span class="small muted">${esc([day(v.published), v.duration ? clock(v.duration) : '', v.origin === 'manual' ? 'added by hand' : ''].filter(Boolean).join(' · '))}</span>
    ${v.pinned ? ' <span class="chip ok">Pinned</span>' : ''}${v.hidden ? ' <span class="chip">Hidden</span>' : ''}</td>
  <td class="right" style="white-space:nowrap">
    <form method="post" action="${B}/${v.id}/hide"><input type="hidden" name="hidden" value="${v.hidden ? 0 : 1}"><button class="btn btn-sm">${v.hidden ? 'Show' : 'Hide'}</button></form>
    <form method="post" action="${B}/${v.id}/pin"><input type="hidden" name="pinned" value="${v.pinned ? 0 : 1}"><button class="btn btn-sm">${v.pinned ? 'Unpin' : 'Pin'}</button></form>
    ${v.origin === 'manual' ? `<form method="post" action="${B}/${v.id}/delete"><button class="btn btn-sm btn-danger">Delete</button></form>` : ''}
  </td></tr>`).join('');
      const table = `<div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Videos on the site</h2><div class="row">${filters}</div></div>
  <p class="small muted">Show them on a page with the block “YouTube videos”. Pinned videos come first; hidden ones are never shown.</p>
  ${rows.length ? `<table class="soc-vids"><thead><tr><th></th><th>Video</th><th></th></tr></thead><tbody>${trs}</tbody></table>` : '<p class="empty muted">No videos yet.</p>'}</div>`;
      res.screen(ui.page(req, 'videos', `<div class="stack">${channel}${importForm}${add}${table}</div>`), { title: 'Social media · Videos' });
    } catch (e) { next(e); }
  });

  router.post('/settings', async (req, res) => {
    const b = req.body || {};
    const ticked = [].concat(b.playlist || []).map(String);
    const typed = String(b.more || '').split(/[\s,]+/).filter(Boolean);
    const ids = [...new Set([...ticked, ...typed.map((x) => yt().playlistIdOf(x))].filter((id) => LIST_ID.test(id) && id !== 'uploads'))].slice(0, 30);
    const bad = typed.filter((x) => !yt().playlistIdOf(x));
    const old = new Map(choices().playlists.map((p) => [p.id, p.title]));
    const conn = await ui.connect.use('youtube').catch(() => ui.connect.peek('youtube'));
    const playlists = [];
    for (const id of ids) playlists.push({ id, title: old.get(id) || (await yt().playlistTitle(conn, id)) || id });
    ui.connect.setSettings('youtube', { uploads: b.uploads === '1' || b.uploads === 'on', playlists, limit: Math.max(1, Math.min(500, Math.round(+b.limit) || 50)) });
    res.redirect(back(bad.length ? { error: `Not a playlist: ${bad.slice(0, 3).join(', ')}` } : { ok: 'Saved. Click “Refresh now” to import the videos at once.' }));
  });
  router.post('/refresh', async (req, res) => {
    try {
      const r = await refresh();
      if (r.skipped) return res.redirect(back({ error: 'Connect YouTube first.' }));
      res.redirect(back(r.error ? { error: r.error } : { ok: `Refreshed: ${r.videos} videos from ${r.lists} ${r.lists === 1 ? 'list' : 'lists'}.` }));
    } catch (e) { res.redirect(back({ error: e.message })); }
  });
  router.post('/add', async (req, res) => {
    try { const v = await addByUrl((req.body || {}).url); res.redirect(back({ ok: `Added: ${v.title || v.id}` })); }
    catch (e) { res.redirect(back({ error: e.message })); }
  });
  const one = (req) => q().prepare('SELECT * FROM social_videos WHERE id = ?').get(+req.params.id || 0);
  router.post('/:id/hide', (req, res) => {
    const v = one(req);
    if (v) q().prepare('UPDATE social_videos SET hidden = ? WHERE id = ?').run(req.body.hidden === '1' ? 1 : 0, v.id);
    res.redirect(back(v ? { ok: req.body.hidden === '1' ? 'Hidden.' : 'Shown on the site.' } : { error: 'That video is gone.' }));
  });
  router.post('/:id/pin', (req, res) => {
    const v = one(req);
    if (v) {
      // the last one pinned comes first
      const top = (q().prepare('SELECT MAX(sort) AS s FROM social_videos').get() || {}).s || 0;
      q().prepare('UPDATE social_videos SET pinned = ?, sort = ? WHERE id = ?').run(req.body.pinned === '1' ? 1 : 0, req.body.pinned === '1' ? top + 1 : 0, v.id);
    }
    res.redirect(back(v ? { ok: req.body.pinned === '1' ? 'Pinned.' : 'No longer pinned.' } : { error: 'That video is gone.' }));
  });
  router.post('/:id/delete', (req, res) => {
    const v = one(req);
    if (v) q().prepare('DELETE FROM social_videos WHERE id = ?').run(v.id);
    res.redirect(back({ ok: 'Deleted.' }));
  });
}

// ---------------------------------------------------------------- the block
const PLAY = '<svg viewBox="0 0 68 48" aria-hidden="true"><path class="b-video__play-bg" d="M66.5 7.7a8.5 8.5 0 0 0-6-6C55.2.3 34 .3 34 .3s-21.2 0-26.5 1.4a8.5 8.5 0 0 0-6 6C.3 13 .3 24 .3 24s0 11 1.2 16.3a8.5 8.5 0 0 0 6 6C12.8 47.7 34 47.7 34 47.7s21.2 0 26.5-1.4a8.5 8.5 0 0 0 6-6C67.7 35 67.7 24 67.7 24s0-11-1.2-16.3z"/><path d="M27 34.5l18-10.5-18-10.5z" fill="#fff"/></svg>';
// the player's look for themes without the video block's styles (the HemWeb theme has them; these only fill gaps)
const CSS = '<style>.b-ytv__item{display:flex;flex-direction:column;gap:.45rem;min-width:0}.b-ytv .b-video__frame{position:relative;width:100%;aspect-ratio:16/9;overflow:hidden;border-radius:var(--radius,10px);background:#111}' +
  '.b-ytv .b-video__frame>img,.b-ytv .b-video__frame>iframe{position:absolute;inset:0;width:100%;height:100%;border:0;object-fit:cover;display:block}.b-ytv .b-video__play{position:absolute;inset:0;margin:auto;width:68px;height:48px;padding:0;border:0;background:none;cursor:pointer;z-index:1}' +
  '.b-ytv .b-video__play svg{width:100%;height:100%;display:block}.b-ytv .b-video__play-bg{fill:rgba(23,25,30,.82)}.b-ytv .b-video__yt:hover .b-video__play-bg,.b-ytv .b-video__play:focus-visible .b-video__play-bg{fill:#f00}' +
  '.b-ytv__dur{position:absolute;right:.45rem;bottom:.45rem;z-index:1;background:rgba(0,0,0,.8);color:#fff;font-size:.75rem;font-weight:600;padding:.1rem .35rem;border-radius:4px}' +
  '.b-ytv__title{margin:0;font-size:1rem;line-height:1.35}.b-ytv__date{margin:0;font-size:.85rem;opacity:.75}.b-ytv__note{margin:.75rem 0 0;font-size:.8rem;opacity:.7}.b-ytv__item>a.b-video__frame{display:block}' +
  '.b-ytv .lay-list .b-ytv__item{flex-direction:row;align-items:flex-start;gap:1rem}.b-ytv .lay-list .b-video__frame{flex:0 0 min(42%,22rem)}</style>';

function videoHtml(v, d, ctx) {
  const { h, t } = ctx;
  const title = v.title || t('YouTube video');
  const src = `https://www.youtube-nocookie.com/embed/${v.external_id}?${new URLSearchParams({ rel: '0', playsinline: '1', modestbranding: '1', autoplay: '1' })}`;
  const img = v.thumb && /^\/(social-img|uploads)\//.test(v.thumb) ? `<img src="${h.esc(v.thumb)}" alt="" loading="lazy">` : '';
  const dur = v.duration ? `<span class="b-ytv__dur">${clock(v.duration)}</span>` : '';
  const frame = d.play === 'link'
    ? `<a class="b-video__frame" href="${h.esc(v.url)}" target="_blank" rel="noopener" aria-label="${h.esc(t('{} (opens YouTube in a new window)', title))}">${img}<span class="b-video__play">${PLAY}</span>${dur}</a>`
    : `<div class="b-video__frame b-video__yt" data-yt-src="${h.esc(src)}" data-yt-title="${h.esc(title)}">${img}<button type="button" class="b-video__play" data-yt-load aria-label="${h.esc(t('Play: {}', title))}">${PLAY}</button>${dur}</div>`;
  let date = '';
  if (d.show_dates && v.published) {
    try { date = new Intl.DateTimeFormat(ctx.lang || 'en', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(v.published)); } catch { date = day(v.published); }
  }
  return `<article class="b-ytv__item">${frame}${d.show_titles !== false ? `<h3 class="b-ytv__title">${h.esc(title)}</h3>` : ''}${date ? `<p class="b-ytv__date"><time datetime="${h.esc(v.published)}">${h.esc(date)}</time></p>` : ''}</article>`;
}

const block = {
  label: 'YouTube videos', icon: 'video', group: 'Content', description: 'The videos of your YouTube channel or a playlist, playing on the page after a click',
  fields: [
    { name: '_note', type: 'html', html: '<p class="small muted" style="margin:0">The videos come from <a href="#/s/social/videos">Social media → Videos</a>: your channel, playlists and videos you added.</p>' },
    { name: 'title', type: 'text', label: 'Heading', max: 200 },
    { name: 'lead', type: 'textarea', label: 'Intro', max: 600 },
    { name: 'source', type: 'select', label: 'Videos', options: [['all', 'All imported videos'], ['playlist', 'A playlist'], ['pinned', 'Pinned videos only']], default: 'all' },
    { name: 'playlist', type: 'text', label: 'Playlist (address or ID)', placeholder: 'https://www.youtube.com/playlist?list=…', when: { field: 'source', is: ['playlist'] }, hint: 'A playlist chosen under Social media → Videos.', max: 300 },
    { name: 'count', type: 'number', label: 'How many', default: 6 },
    { name: 'show_titles', type: 'checkbox', label: 'Show the titles', default: true },
    { name: 'show_dates', type: 'checkbox', label: 'Show the dates' },
    { name: 'play', type: 'select', label: 'Clicking a video', options: [['inline', 'Plays it on the page (YouTube loads after the click)'], ['link', 'Opens it on YouTube']], default: 'inline' },
    ...blocks.COLLECTION_FIELDS({ cols: 3 }),
  ],
  defaults: { title: '', lead: '', source: 'all', playlist: '', count: 6, show_titles: true, show_dates: false, play: 'inline', cols: '3', layout: 'grid', mobile: 'stack', autoplay: 0 },
  render(d, ctx) {
    const { f, h, t, edit } = ctx;
    const source = ['all', 'playlist', 'pinned'].includes(d.source) ? d.source : 'all';
    const playlist = source === 'playlist' ? (yt() ? yt().playlistIdOf(d.playlist) : '') : '';
    const rows = source === 'playlist' && !playlist ? [] : list({ source, playlist, limit: Math.max(1, Math.min(50, Math.round(+d.count) || 6)) });
    const head = `${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}${d.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}`;
    if (!rows.length) {
      if (!edit) return '';
      const why = source === 'playlist' && !playlist ? t('Fill in the playlist in the panel.') : t('No videos yet. Connect YouTube or add videos under Social media → Videos.');
      return `<section class="sec b-ytv"><div class="wrap">${head}<p class="cms-ph">${h.esc(why)}</p></div></section>`;
    }
    const items = rows.map((v) => videoHtml(v, d, ctx));
    return `<section class="sec b-ytv"><div class="wrap">${CSS}${head}` +
      h.collection(items, { cols: d.cols, layout: d.layout, mobile: d.mobile, autoplay: d.autoplay, cls: 'cards b-ytv__list', label: d.title || t('YouTube videos'), t }) +
      (d.play === 'link' ? '' : `<p class="b-ytv__note">${h.esc(t('Playing a video loads it from YouTube.'))}</p>`) + '</div></section>';
  },
};

module.exports = {
  id: 'videos', label: 'Videos', order: 10,
  summary: 'The videos of your YouTube channel and playlists on the site, refreshed every hour. Hide or pin videos, add single videos by their address, and show them with the block “YouTube videos”.',
  migrations,
  blocks: { 'youtube-videos': block },
  screens,
  setup(ctx, { connect: c }) {
    connectRef = c;
    c.every('videos', 60, refresh);
  },
  // for tests and other parts
  refresh, list, upsert, addByUrl,
};
