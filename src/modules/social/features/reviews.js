'use strict';
/*
 * Reviews (Admin → Social media → Reviews, block "Reviews").
 *
 *   Fetched   every 6 hours (and with "Refresh now") from every connected platform whose connector has reviews().
 *             A review a platform stops returning is kept: Google Places only ever gives its latest 5, so the list here
 *             grows into the full set over time. Hidden and pinned stay as the admin set them.
 *   By hand   reviews from elsewhere (a letter, an email, another site): author, stars, text, date.
 *   Block     the reviews with stars, the average and the number of reviews, and a button to write one.
 *
 * A connector's reviews() returns [{ id, author, avatar, rating (1-5|null), text, date, url, reply }] or, when the
 * platform also knows its own totals, { reviews: [...], rating, count } (Google's rating over all its reviews, not just
 * the 5 it hands out). Optional: writeReviewUrl(conn) → the address where a visitor writes a review.
 * Pictures of reviewers are kept on this site (../media-cache.js), so a visitor never loads anything from a platform.
 */
const crypto = require('crypto');
const db = require('../../../core/db');
const blocks = require('../../../core/blocks');
const { esc } = require('../../../core/security');
const icons = require('../icons');
const media = require('../media-cache');

const d = () => db.get();
const STATE = 'social_reviews_state';
const MANUAL = 'manual';

// ---------------------------------------------------------------- small helpers (feeds.js uses them too)
const clip = (v, n) => String(v ?? '').replace(/\u0000/g, '').trim().slice(0, n);
const httpUrl = (v) => { const s = clip(v, 1000); return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : ''; };
// a date as the platforms send it (ISO, seconds or milliseconds) → ISO, '' when unknown
function isoDate(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = typeof v === 'number' || /^\d+$/.test(String(v)) ? Number(v) : NaN;
  const dt = new Date(Number.isFinite(n) ? (n < 1e11 ? n * 1000 : n) : String(v));
  return Number.isNaN(dt.getTime()) ? '' : dt.toISOString();
}
const count = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 ? n : null; };
function stars(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(1, Math.min(5, n)) : null;
}
const safe = (fn, dflt) => { try { const v = fn(); return v === undefined ? dflt : v; } catch { return dflt; } };
const connect = () => require('../connect');

// a platform's brand mark and colour; platforms without a mark in icons.js get their first letter
const EXTRA_HEX = { google: '#4285F4', trustpilot: '#00B67A', tripadvisor: '#00AF87', yelp: '#D32323' };
function brandOf(id) {
  const def = safe(() => connect().get(id), null);
  const b = (def && def.brand) || id;
  return /^google/.test(b) ? (icons.BRANDS[b] ? b : 'google') : b;
}
const nameOf = (id) => (id === MANUAL ? 'Added by hand' : safe(() => connect().get(id).name, '') || id);
const hexOf = (id) => { const b = brandOf(id); return (icons.BRANDS[b] && icons.BRANDS[b].hex) || EXTRA_HEX[b] || '#475569'; };
function markOf(id) {
  const b = brandOf(id);
  if (icons.BRANDS[b] || icons.SIGNS[b]) return icons.svg(b);
  const letter = esc((nameOf(id).match(/[A-Za-z0-9]/) || ['?'])[0].toUpperCase());
  return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><text x="12" y="17" text-anchor="middle" font-size="16" font-weight="700" font-family="system-ui,sans-serif" fill="currentColor">${letter}</text></svg>`;
}
// the platform's mark in a round badge (the website); label: what a screen reader hears
function badge(id, label) {
  const hex = hexOf(id);
  const fg = /^#(fffc00|ffffff|fff)$/i.test(hex) ? '#000' : '#fff';
  return `<span class="hw-src" style="--b:${hex};--f:${fg}"${label ? ` role="img" aria-label="${esc(label)}" title="${esc(nameOf(id))}"` : ' aria-hidden="true"'}>${markOf(id)}</span>`;
}
// the same badge in the admin (its own sizes: the admin has no stylesheet of this module)
function adminBadge(id, size = 1.8) {
  if (id === MANUAL) return `<span aria-hidden="true" style="display:inline-grid;place-items:center;width:${size}rem;height:${size}rem;border-radius:50%;background:var(--slab-2,#eef0f3);color:var(--muted,#5d636c);flex:none;font-weight:700">✎</span>`;
  const hex = hexOf(id);
  return `<span aria-hidden="true" style="display:inline-grid;place-items:center;width:${size}rem;height:${size}rem;border-radius:50%;background:${hex};color:${/^#fffc00$/i.test(hex) ? '#000' : '#fff'};flex:none">${markOf(id).replace('<svg ', `<svg style="width:${(size * 0.55).toFixed(2)}rem;height:${(size * 0.55).toFixed(2)}rem" `)}</span>`;
}
// stars drawn with SVG: an empty row with a filled row on top, cut to the rating (4.8 → 96 %)
const STAR = 'M12 2.6l2.85 6.05 6.6.8-4.87 4.56 1.25 6.55L12 17.3l-5.83 3.26 1.25-6.55L2.55 9.45l6.6-.8z';
const ROW = `<svg viewBox="0 0 120 24" aria-hidden="true" focusable="false">${[0, 1, 2, 3, 4].map((i) => `<path d="${STAR}" transform="translate(${i * 24} 0)"/>`).join('')}</svg>`;
function starsHtml(value, label, cls = '') {
  const pct = Math.max(0, Math.min(100, Math.round((Number(value) || 0) * 20 * 10) / 10));
  return `<span class="hw-stars${cls ? ' ' + cls : ''}" role="img" aria-label="${esc(label)}"><span class="hw-stars__bg">${ROW}</span><span class="hw-stars__fg" style="width:${pct}%">${ROW}</span></span>`;
}
const num1 = (lang, n) => safe(() => new Intl.NumberFormat(lang || 'en', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n), n.toFixed(1));
const fmtDate = (lang, iso) => (!iso ? '' : safe(() => new Intl.DateTimeFormat(lang || 'en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso)), iso.slice(0, 10)));
// the stylesheet of these blocks, from the block itself: only pages with such a block load it
const cssLink = () => `<link rel="stylesheet" href="${esc(require('../../../core/assets').siteAsset('social-blocks.css'))}">`;
const T = (ctx) => ctx.t || ((x, ...a) => a.reduce((o, v) => o.replace('{}', v), x));
const initials = (name) => clip(name, 120).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const hue = (s) => parseInt(crypto.createHash('md5').update(String(s)).digest('hex').slice(0, 4), 16) % 360;
const admTime = (iso) => (iso ? String(iso).replace('T', ' ').slice(0, 16) : '');

// ---------------------------------------------------------------- storage
const getState = () => { const s = db.getSetting(STATE, {}) || {}; s.sources = s.sources || {}; return s; };
const setState = (s) => db.setSetting(STATE, s);

// one review from a platform → the row to store
function normalize(r) {
  if (!r || typeof r !== 'object') return null;
  const author = clip(r.author || r.author_name || r.name, 120);
  const text = clip(r.text, 5000);
  const date = isoDate(r.date || r.time || r.created_time);
  const rating = stars(r.rating);
  // Google Places gives reviews no id: the author and the moment make one
  const id = clip(r.id, 200) || crypto.createHash('sha1').update(`${author}|${date}|${text.slice(0, 200)}`).digest('hex').slice(0, 24);
  if (!author && !text && rating === null) return null;
  return { external_id: id, author, avatar: media.url(httpUrl(r.avatar) || ''), rating, text, date, url: httpUrl(r.url), reply: clip(typeof r.reply === 'object' && r.reply ? r.reply.text : r.reply, 5000) };
}

function store(source, list, now) {
  const has = d().prepare('SELECT 1 FROM social_reviews WHERE source = ? AND external_id = ?');
  const up = d().prepare(`INSERT INTO social_reviews (source, external_id, author, avatar, rating, text, date, url, reply, fetched_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(source, external_id) DO UPDATE SET author = excluded.author,
      avatar = CASE WHEN excluded.avatar != '' THEN excluded.avatar ELSE social_reviews.avatar END,
      rating = excluded.rating, text = excluded.text, date = CASE WHEN excluded.date != '' THEN excluded.date ELSE social_reviews.date END,
      url = excluded.url, reply = excluded.reply, fetched_at = excluded.fetched_at`);
  let added = 0;
  d().transaction(() => {
    for (const r of list) {
      if (!has.get(source, r.external_id)) added++;
      up.run(source, r.external_id, r.author, r.avatar, r.rating, r.text, r.date, r.url, r.reply, now);
    }
  })();
  return added;
}

// fetch from every connected platform with reviews(); one failing platform does not stop the others
let busy = null;
function refresh() { if (!busy) busy = doRefresh().finally(() => { busy = null; }); return busy; }
async function doRefresh() {
  const c = connect();
  const defs = c.withCapability('reviews');
  const state = getState();
  const out = { platforms: defs.length, fetched: 0, added: 0, errors: [] };
  for (const def of defs) {
    const now = new Date().toISOString();
    const s = { ...(state.sources[def.id] || {}), at: now };
    try {
      const res = await c.run(def.id, 'reviews');
      const raw = Array.isArray(res) ? res : res && Array.isArray(res.reviews) ? res.reviews : [];
      // the platform's own totals, when it sends them
      if (res && !Array.isArray(res) && (res.rating !== undefined || res.count !== undefined || res.total !== undefined)) {
        const rt = Number(res.rating);
        s.rating = Number.isFinite(rt) && rt >= 1 && rt <= 5 ? Math.round(rt * 100) / 100 : null;
        s.total = count(res.count ?? res.total);
      } else { delete s.rating; delete s.total; }
      const list = raw.slice(0, 500).map(normalize).filter(Boolean);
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
  setState(state);
  return out;
}

// the reviews for a block or the admin
function query({ sources = null, min = 0, exact = 0, withText = false, pinnedFirst = true, sort = 'newest', limit = 6, hidden = 'no', offset = 0 } = {}) {
  const where = [], args = [];
  if (Array.isArray(sources)) { if (!sources.length) return []; where.push(`source IN (${sources.map(() => '?').join(',')})`); args.push(...sources); }
  if (min === 'none') where.push('rating IS NULL');
  else if (+min > 0) { where.push('rating >= ?'); args.push(+min); }
  if (+exact > 0) { where.push('rating = ?'); args.push(+exact); }
  if (withText) where.push("text != ''");
  if (hidden === 'no') where.push('hidden = 0');
  else if (hidden === 'yes') where.push('hidden = 1');
  else if (hidden === 'pinned') where.push('pinned = 1');
  const order = [pinnedFirst ? 'pinned DESC' : '', sort === 'best' ? 'rating IS NULL, rating DESC' : '', "date DESC, id DESC"].filter(Boolean).join(', ');
  return d().prepare(`SELECT * FROM social_reviews${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, Math.max(1, Math.min(500, +limit || 6)), Math.max(0, +offset || 0));
}

// average and number per source. Every stored review counts, hidden ones too, so the figures match what the platform
// itself shows; when a platform sends its own totals (all its reviews, not only those it hands out) those are used.
function stats(sources = null) {
  const rows = d().prepare('SELECT source, COUNT(*) n, COUNT(rating) rated, AVG(rating) avg, SUM(hidden) hidden FROM social_reviews GROUP BY source').all();
  const st = getState().sources;
  const out = rows.filter((r) => !sources || sources.includes(r.source)).map((r) => {
    const p = st[r.source] || {};
    const own = p.total && p.rating ? { count: Math.max(p.total, r.n), rated: Math.max(p.total, r.rated), avg: p.rating } : { count: r.n, rated: r.rated, avg: r.rated ? r.avg : null };
    return { source: r.source, kept: r.n, hidden: r.hidden || 0, platformTotal: p.total || null, ...own };
  });
  const rated = out.reduce((a, x) => a + (x.avg ? x.rated : 0), 0);
  const avg = rated ? out.reduce((a, x) => a + (x.avg ? x.avg * x.rated : 0), 0) / rated : null;
  return { list: out, count: out.reduce((a, x) => a + x.count, 0), avg };
}

// the sources a block can choose: platforms with reviews(), those with stored reviews, and the ones added by hand
function sourceIds() {
  const ids = safe(() => connect().list().filter((x) => typeof x.reviews === 'function').map((x) => x.id), []);
  for (const r of safe(() => d().prepare('SELECT DISTINCT source FROM social_reviews').all(), [])) if (!ids.includes(r.source)) ids.push(r.source);
  return [...ids.filter((x) => x !== MANUAL), MANUAL];
}

// ---------------------------------------------------------------- "Write a review"
// Google: the place's review form (needs its place id, from the Google connection's settings, keys or chosen place);
// Facebook: the reviews of the chosen Page (or of the Page under Settings → Social media); a connector may say it itself.
function placeId(id) {
  const c = connect();
  const found = [];
  for (const x of [id, 'google-places', 'google']) {
    const s = safe(() => c.settings(x), {}) || {};
    const k = safe(() => (c.get(x) ? c.creds(x) : {}), {}) || {};
    const a = safe(() => c.account(x), null) || {};
    const e = a.extra || {};
    found.push(s.place_id, s.placeId, k.place_id, k.placeId, e.place_id, e.placeId, a.place_id, /^ChIJ/.test(a.id || '') ? a.id : '');
  }
  return found.find((v) => typeof v === 'string' && /^[\w-]{6,300}$/.test(v)) || '';
}
function writeUrl(id) {
  if (id === MANUAL) return '';
  const c = connect(), def = safe(() => c.get(id), null);
  if (!def) return '';
  if (typeof def.writeReviewUrl === 'function') { const u = safe(() => httpUrl(def.writeReviewUrl(c.peek(id))), ''); if (u) return u; }
  const b = brandOf(id);
  if (b === 'google' || /^google/.test(id)) { const p = placeId(id); return p ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(p)}` : ''; }
  if (b === 'facebook') {
    const a = safe(() => c.account(id), null);
    if (a && /^\d{3,30}$/.test(String(a.id))) return `https://www.facebook.com/${a.id}/reviews`;
    const prof = safe(() => new URL((db.getSetting('social', {}) || {}).profiles.facebook), null);
    if (prof && prof.protocol === 'https:') return `${prof.origin}${prof.pathname.replace(/\/+$/, '')}/reviews`;
  }
  return '';
}

// ---------------------------------------------------------------- the block
const SHOW = ['summary', 'avatar', 'date', 'source'];
const MIN = [['0', 'Any'], ['3', '3 stars or more'], ['4', '4 stars or more'], ['5', 'Only 5 stars']];
const blockDef = {
  label: 'Reviews', icon: 'star', group: 'Content', description: 'Reviews from Google, Facebook and others, with stars, the average and a button to write one',
  fields: [
    { name: 'title', type: 'text', label: 'Heading', max: 160 },
    { name: 'lead', type: 'textarea', label: 'Intro', max: 600 },
    // the platforms change while the site runs: the list is made when the editor asks for the block types
    { name: 'sources', type: 'checks', label: 'Reviews from', columns: true, hint: 'None ticked: all of them.',
      get options() { return safe(() => sourceIds().map((id) => [id, nameOf(id)]), [[MANUAL, 'Added by hand']]); } },
    { name: 'min_rating', type: 'select', label: 'Minimum stars', options: MIN, default: '4', hint: 'Reviews without stars (such as Facebook recommendations) only show with “Any”.' },
    { name: 'with_text', type: 'checkbox', label: 'Only reviews with a text', default: true },
    { name: 'pinned_first', type: 'checkbox', label: 'Pinned reviews first', default: true },
    { name: 'sort', type: 'select', label: 'Order', options: [['newest', 'Newest first'], ['best', 'Most stars first']], default: 'newest' },
    { name: 'limit', type: 'number', label: 'How many', default: 6 },
    { name: 'show', type: 'checks', label: 'Show', options: [['summary', 'The average and the number of reviews'], ['avatar', 'Photo of the reviewer'], ['date', 'Date'], ['source', 'Platform icon'], ['reply', 'Reply from the owner']], default: SHOW },
    { name: 'button', type: 'checkbox', label: 'Button to write a review', default: true },
    { name: 'button_text', type: 'text', label: 'Button text', max: 80, hint: 'Empty: “Write a review on Google” (one button per platform).' },
    { name: 'button_url', type: 'url', label: 'Button address', hint: 'Empty: the review page of each platform (Google needs its place ID, Facebook the chosen Page).' },
    { name: 'tone', type: 'select', label: 'Background', options: [['light', 'Light'], ['slab', 'Grey slab (diagonal)']], default: 'light' },
    ...blocks.COLLECTION_FIELDS({ cols: 3 }),
  ],
  defaults: { title: 'What our customers say', lead: '', sources: [], min_rating: '4', with_text: true, pinned_first: true, sort: 'newest', limit: 6, show: SHOW, button: true, button_text: '', button_url: '', tone: 'light', cols: '3', layout: 'grid', mobile: 'stack', autoplay: 0 },
  render(data, ctx) {
    const t = T(ctx), f = ctx.f || (() => ''), lang = ctx.lang || (ctx.site && ctx.site.language) || 'en';
    const known = sourceIds();
    const chosen = Array.isArray(data.sources) && data.sources.length ? data.sources.filter((s) => known.includes(s)) : null;
    const show = new Set(Array.isArray(data.show) ? data.show : SHOW);
    const min = ['0', '3', '4', '5'].includes(String(data.min_rating)) ? +data.min_rating : 0;
    const rows = safe(() => query({ sources: chosen, min, withText: !!data.with_text, pinnedFirst: data.pinned_first !== false, sort: data.sort === 'best' ? 'best' : 'newest', limit: Math.max(1, Math.min(50, +data.limit || 6)) }), []);
    const head = `${data.title || f('title') ? `<h2 class="sec-title"${f('title')}>${esc(data.title)}</h2>` : ''}${data.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${esc(data.lead)}</p>` : ''}`;
    const wrap = (inner) => `<section class="sec b-reviews${data.tone === 'slab' ? ' sec-slab' : ''}"><div class="wrap">${cssLink()}${head}${inner}</div></section>`;
    if (!rows.length) return ctx.edit ? wrap(`<p class="cms-ph">${esc(t('No reviews to show yet. Connect a platform or add reviews under Social media → Reviews.'))}</p>`) : '';

    const id = String((ctx.block && ctx.block.id) || 'r').replace(/[^\w-]/g, '');
    const items = rows.map((r, i) => {
      const src = r.source, name = nameOf(src);
      const av = show.has('avatar') ? (r.avatar ? `<img class="hw-rev__avatar" src="${esc(r.avatar)}" alt="" width="44" height="44" loading="lazy" decoding="async">`
        : `<span class="hw-rev__avatar hw-rev__avatar--txt" style="--h:${hue(r.author)}" aria-hidden="true">${esc(initials(r.author))}</span>`) : '';
      const when = show.has('date') && r.date ? `<time class="hw-rev__date" datetime="${esc(r.date)}">${esc(fmtDate(lang, r.date))}</time>` : '';
      const mark = show.has('source') && src !== MANUAL ? (r.url ? `<a class="hw-rev__src" href="${esc(r.url)}" target="_blank" rel="noopener nofollow" aria-label="${esc(t('{} (opens in a new window)', t('View on {}', name)))}">${badge(src)}</a>`
        : `<span class="hw-rev__src">${badge(src, t('On {}', name))}</span>`) : '';
      const long = r.text.length > 260;
      const text = r.text ? (long ? `<input type="checkbox" class="hw-more__t hw-sr" id="hwr-${id}-${i}"><p class="hw-rev__text hw-clamp">${esc(r.text)}</p><label class="hw-more" for="hwr-${id}-${i}"><span class="hw-more__open">${esc(t('Read more'))}</span><span class="hw-more__close">${esc(t('Show less'))}</span></label>`
        : `<p class="hw-rev__text">${esc(r.text)}</p>`) : '';
      const reply = show.has('reply') && r.reply ? `<div class="hw-rev__reply"><p class="hw-rev__reply-h">${esc(t('Reply from the owner'))}</p><p>${esc(r.reply)}</p></div>` : '';
      return `<article class="card hw-rev${r.pinned ? ' is-pinned' : ''}">
  <header class="hw-rev__head">${av}<div class="hw-rev__who"><p class="hw-rev__author">${esc(r.author || t('Anonymous'))}</p>${when}</div>${mark}</header>
  ${r.rating ? starsHtml(r.rating, t('Rated {} out of 5', r.rating)) : ''}
  ${text}${reply}
</article>`;
    });

    // the average with stars, and how many reviews: "4.8 out of 5 · 37 reviews on Google"
    let summary = '';
    if (show.has('summary')) {
      const st = safe(() => stats(chosen), { list: [], count: 0, avg: null });
      if (st.count) {
        const plats = st.list.filter((x) => x.source !== MANUAL);
        const only = st.list.length === 1 && plats.length === 1 ? nameOf(plats[0].source) : '';
        const n = st.count === 1 ? (only ? t('1 review on {}', only) : t('1 review')) : (only ? t('{} reviews on {}', st.count, only) : t('{} reviews', st.count));
        const avg = st.avg ? num1(lang, st.avg) : '';
        const by = st.list.length > 1 ? `<ul class="hw-revsum__by">${st.list.filter((x) => x.avg).map((x) => `<li>${x.source === MANUAL ? '' : badge(x.source)}<span>${esc(x.source === MANUAL ? t('Other reviews') : nameOf(x.source))}</span> <strong>${esc(num1(lang, x.avg))}</strong> <span class="hw-revsum__n">(${esc(String(x.count))})</span></li>`).join('')}</ul>` : '';
        summary = `${avg ? `<p class="hw-revsum__num" aria-hidden="true">${esc(avg)}</p>` : ''}<div class="hw-revsum__main">${avg ? starsHtml(st.avg, t('Average rating: {} out of 5', avg), 'hw-stars--lg') : ''}<p class="hw-revsum__text">${esc([avg ? t('{} out of 5', avg) : '', n].filter(Boolean).join(' · '))}</p>${by}</div>`;
      }
    }

    // "Write a review": the admin's own address, or each platform's review page
    let buttons = '';
    if (data.button !== false) {
      const text = clip(data.button_text, 80), url = httpUrl(data.button_url);
      const list = url ? [{ url, label: text || t('Write a review') }]
        : (chosen || known).filter((s) => s !== MANUAL).map((s) => ({ s, url: writeUrl(s) })).filter((x) => x.url)
          .map((x, _i, all) => ({ url: x.url, label: text ? (all.length > 1 ? `${text} · ${nameOf(x.s)}` : text) : t('Write a review on {}', nameOf(x.s)) }));
      buttons = list.length ? `<div class="hw-revs__btns">${list.map((b) => `<a class="btn btn-ghost-dark btn-sm" href="${esc(b.url)}" target="_blank" rel="noopener nofollow">${esc(b.label)}<span class="hw-sr"> ${esc(t('(opens in a new window)'))}</span></a>`).join('')}</div>` : '';
    }
    const top = summary ? `<div class="hw-revsum">${summary}${buttons}</div>` : '';
    // No schema.org AggregateRating / Review markup here: Google treats reviews a business shows about itself on its
    // own site as "self-serving" and does not give them stars in search, and marking them up anyway can count as
    // spammy structured data. The reviews stay plain, readable HTML.
    return wrap(`${top}${blocks.helpers.collection(items, { cols: data.cols, layout: data.layout, mobile: data.mobile, autoplay: data.autoplay, cls: 'cards hw-revs', label: data.title || t('Reviews'), t })}${summary ? '' : buttons}`);
  },
};

// ---------------------------------------------------------------- admin: Social media → Reviews
function screens(router, ui) {
  const BASE = `${ui.BASE}/reviews`;
  const back = (q) => (/^\?[\w=&%.+-]*$/.test(String(q || '')) ? String(q) : '');
  const go = (res, q, msg, bad) => { const p = new URLSearchParams(back(q).slice(1)); p.delete('ok'); p.delete('error'); if (msg) p.set(bad ? 'error' : 'ok', msg); const s = p.toString(); res.redirect(`${BASE}${s ? '?' + s : ''}`); };
  const adminStars = (n) => (n ? `<span role="img" aria-label="Rated ${n} out of 5" style="color:#e2a300;letter-spacing:1px;white-space:nowrap">${'★'.repeat(n)}<span style="opacity:.25">${'★'.repeat(5 - n)}</span></span>` : '<span class="muted small">No stars</span>');

  router.get('/', (req, res) => {
    const q = req.query;
    const known = sourceIds();
    const src = known.includes(q.source) ? q.source : '';
    const min = ['5', '4', '3', '2', '1', 'none'].includes(q.stars) ? q.stars : '';
    const state = ['yes', 'pinned'].includes(q.show) ? q.show : q.show === 'no' ? 'no' : 'all';
    const page = Math.max(1, Math.min(1000, parseInt(q.page, 10) || 1));
    let rows = query({ sources: src ? [src] : null, min: min === 'none' ? 'none' : 0, exact: min === 'none' ? 0 : +min, hidden: state, pinnedFirst: true, limit: 51, offset: (page - 1) * 50 });
    const more = rows.length > 50; rows = rows.slice(0, 50);
    const st = stats();
    const ps = getState().sources;
    const connected = safe(() => connect().withCapability('reviews').map((x) => x.id), []);
    const ids = [...new Set([...connected, ...st.list.map((x) => x.source)])].sort((a, b) => (a === MANUAL) - (b === MANUAL));
    const qs = new URLSearchParams(Object.entries({ source: src, stars: min, show: state === 'all' ? '' : state, page: page > 1 ? String(page) : '' }).filter(([, v]) => v)).toString();
    const here = qs ? '?' + qs : '';

    const cards = ids.map((id) => {
      const s = st.list.find((x) => x.source === id) || { count: 0, kept: 0, hidden: 0, avg: null };
      const p = ps[id] || {};
      return `<div class="card" style="display:flex;flex-direction:column;gap:.45rem">
  <div style="display:flex;gap:.6rem;align-items:center">${adminBadge(id)}<strong translate="no">${esc(nameOf(id))}</strong></div>
  <div style="display:flex;gap:.5rem;align-items:baseline;flex-wrap:wrap">${s.avg ? `<span style="font-size:1.6rem;font-weight:800">${esc(s.avg.toFixed(1))}</span>${adminStars(Math.round(s.avg))}` : '<span class="muted">No stars yet</span>'}</div>
  <p class="small" style="margin:0">${s.kept === 1 ? '1 review kept here' : `${s.kept} reviews kept here`}${s.hidden ? ` · <span>${s.hidden} hidden</span>` : ''}</p>
  ${s.platformTotal ? `<p class="small muted" style="margin:0">${esc(nameOf(id))}: ${esc(String(s.platformTotal))} reviews in total</p>` : ''}
  ${id !== MANUAL ? `<p class="small muted" style="margin:0">${p.at ? `Last fetched: <span translate="no">${esc(admTime(p.at))}</span>` : 'Not fetched yet'}</p>` : ''}
  ${p.error ? `<p class="small" style="margin:0;color:var(--red-text)">${esc(p.error)}</p>` : ''}
</div>`;
    }).join('');

    const opt = (v, label, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
    const filter = `<form method="get" action="${BASE}" class="row" style="gap:.6rem;flex-wrap:wrap;align-items:flex-end">
  <label class="field" style="margin:0"><span>Source</span><select name="source">${opt('', 'All sources', src)}${known.map((id) => opt(id, nameOf(id), src)).join('')}</select></label>
  <label class="field" style="margin:0"><span>Stars</span><select name="stars">${opt('', 'Any', min)}${['5', '4', '3', '2', '1'].map((n) => opt(n, n === '1' ? '1 star' : `${n} stars`, min)).join('')}${opt('none', 'No stars', min)}</select></label>
  <label class="field" style="margin:0"><span>Show</span><select name="show">${opt('all', 'All', state)}${opt('no', 'Shown on the site', state)}${opt('yes', 'Hidden', state)}${opt('pinned', 'Pinned', state)}</select></label>
  <button class="btn">Filter</button></form>`;

    const list = rows.map((r) => `<div style="display:flex;gap:.9rem;padding:1rem 0;border-top:1px solid var(--line);${r.hidden ? 'opacity:.55;' : ''}flex-wrap:wrap">
  <div style="flex:none">${adminBadge(r.source, 2)}</div>
  <div style="flex:1 1 16rem;min-width:0">
    <div style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap"><strong translate="no">${esc(r.author || 'Anonymous')}</strong>${adminStars(r.rating)}<span class="muted small" translate="no">${esc((r.date || '').slice(0, 10))}</span>${r.pinned ? '<span class="chip ok">Pinned</span>' : ''}${r.hidden ? '<span class="chip">Hidden</span>' : ''}</div>
    ${r.text ? `<p translate="no" style="margin:.35rem 0 0;white-space:pre-line;overflow-wrap:anywhere">${esc(r.text.length > 600 ? r.text.slice(0, 600) + '…' : r.text)}</p>` : '<p class="muted small" style="margin:.35rem 0 0">No text</p>'}
    ${r.reply ? `<p class="small muted" style="margin:.35rem 0 0">Reply from the owner: <span translate="no">${esc(r.reply.slice(0, 300))}</span></p>` : ''}
    ${r.url ? `<p class="small" style="margin:.35rem 0 0"><a href="${esc(r.url)}" target="_blank" rel="noopener">Open on ${esc(nameOf(r.source))}</a></p>` : ''}
  </div>
  <div style="display:flex;gap:.4rem;align-items:flex-start;flex-wrap:wrap">
    <form method="post" action="${BASE}/${r.id}/toggle"><input type="hidden" name="what" value="hidden"><input type="hidden" name="back" value="${esc(here)}"><button class="btn btn-sm">${r.hidden ? 'Show' : 'Hide'}</button></form>
    <form method="post" action="${BASE}/${r.id}/toggle"><input type="hidden" name="what" value="pinned"><input type="hidden" name="back" value="${esc(here)}"><button class="btn btn-sm">${r.pinned ? 'Unpin' : 'Pin'}</button></form>
    ${r.source === MANUAL ? `<a class="btn btn-sm" href="${BASE}/${r.id}/edit">Edit</a><form method="post" action="${BASE}/${r.id}/delete"><input type="hidden" name="back" value="${esc(here)}"><button class="btn btn-sm btn-danger">Delete</button></form>` : ''}
  </div>
</div>`).join('');
    const pager = page > 1 || more ? `<div class="row" style="gap:.5rem;margin-top:1rem">${page > 1 ? `<a class="btn btn-sm" href="${BASE}?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(qs)), page: String(page - 1) })}">Previous</a>` : ''}${more ? `<a class="btn btn-sm" href="${BASE}?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(qs)), page: String(page + 1) })}">Next</a>` : ''}</div>` : '';
    const last = getState().at;

    res.screen(ui.page(req, 'reviews', `
<div class="stack">
  <div class="card">
    <h2 style="margin-top:0">Reviews</h2>
    <p class="muted">Reviews from the connected platforms are fetched every 6 hours and kept here, also when a platform stops showing them (Google gives only its latest 5 at a time). Hide a review to keep it off the website; pin one to show it first. The block “Reviews” shows them on a page.</p>
    <div class="row" style="gap:.5rem;flex-wrap:wrap;align-items:center">
      ${connected.length ? `<form method="post" action="${BASE}/refresh"><input type="hidden" name="back" value="${esc(here)}"><button class="btn btn-red">Refresh now</button></form>` : `<a class="btn btn-red" href="${ui.BASE}/connections">Connect a platform</a>`}
      <a class="btn" href="${BASE}/new">Add a review</a>
      ${last ? `<span class="muted small">Last refresh: <span translate="no">${esc(admTime(last))}</span></span>` : ''}
    </div>
    ${connected.length ? '' : '<p class="muted small">No connected platform can give reviews yet. Connect Google or Facebook under Connections, or add reviews by hand.</p>'}
  </div>
  ${cards ? `<div style="display:grid;gap:1rem;grid-template-columns:repeat(auto-fill,minmax(14rem,1fr))">${cards}</div>` : ''}
  <div class="card">
    ${filter}
    <div style="margin-top:1rem">${list || '<p class="muted" style="border-top:1px solid var(--line);padding-top:1rem">No reviews here yet.</p>'}</div>
    ${pager}
  </div>
</div>`), { title: 'Social media · Reviews' });
  });

  router.post('/refresh', async (req, res, next) => {
    try {
      const r = await refresh();
      if (!r.platforms) return go(res, req.body.back, 'No connected platform can give reviews.', true);
      const msg = r.fetched === 1 ? `Fetched 1 review from ${r.platforms === 1 ? '1 platform' : `${r.platforms} platforms`}; ${r.added} new.` : `Fetched ${r.fetched} reviews from ${r.platforms === 1 ? '1 platform' : `${r.platforms} platforms`}; ${r.added} new.`;
      go(res, req.body.back, r.errors.length ? `${msg} ${r.errors.join(' · ')}` : msg, r.errors.length > 0);
    } catch (e) { next(e); }
  });

  router.post('/:id/toggle', (req, res) => {
    const what = req.body.what === 'pinned' ? 'pinned' : 'hidden';
    d().prepare(`UPDATE social_reviews SET ${what} = 1 - ${what} WHERE id = ?`).run(+req.params.id);
    go(res, req.body.back);
  });

  // reviews added by hand
  const form = (req, r, err) => {
    const v = r || { author: '', rating: 5, text: '', date: new Date().toISOString() };
    return ui.page(req, 'reviews', `
<p><a href="${BASE}">← All reviews</a></p>
<div class="card">
  <h2 style="margin-top:0">${r && r.id ? 'Edit a review' : 'Add a review'}</h2>
  <p class="muted">For reviews from elsewhere: a letter, an email or a site that is not connected. Only add what a customer really wrote.</p>
  ${err ? `<p class="soc-msg err" role="alert" style="color:var(--red-text)">${esc(err)}</p>` : ''}
  <form method="post" action="${BASE}/${r && r.id ? r.id + '/edit' : 'new'}" style="display:grid;gap:.9rem;max-width:40rem">
    <label class="field"><span>Name of the reviewer</span><input name="author" value="${esc(v.author)}" maxlength="120" required autocomplete="off"></label>
    <label class="field"><span>Stars</span><select name="rating">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}"${+v.rating === n ? ' selected' : ''}>${n === 1 ? '1 star' : `${n} stars`}</option>`).join('')}<option value=""${v.rating ? '' : ' selected'}>No stars</option></select></label>
    <label class="field"><span>Review</span><textarea name="text" rows="6" maxlength="5000">${esc(v.text)}</textarea></label>
    <label class="field"><span>Date</span><input type="date" name="date" value="${esc(String(v.date || '').slice(0, 10))}"></label>
    <div class="row"><button class="btn btn-red">Save</button></div>
  </form>
</div>`);
  };
  const readForm = (b) => {
    const author = clip(b.author, 120);
    if (!author) throw Object.assign(new Error('Fill in the name of the reviewer.'), { status: 400 });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? isoDate(b.date + 'T12:00:00Z') : new Date().toISOString();
    return { author, rating: stars(b.rating), text: clip(b.text, 5000), date: date || new Date().toISOString() };
  };
  const manual = (id) => d().prepare('SELECT * FROM social_reviews WHERE id = ? AND source = ?').get(+id, MANUAL);

  router.get('/new', (req, res) => res.screen(form(req, null), { title: 'Social media · Add a review' }));
  router.post('/new', (req, res) => {
    let v;
    try { v = readForm(req.body || {}); } catch (e) { return res.screen(form(req, { ...req.body, id: 0 }, e.message), { title: 'Social media · Add a review', status: 400 }); }
    d().prepare('INSERT INTO social_reviews (source, external_id, author, rating, text, date, fetched_at) VALUES (?,?,?,?,?,?,?)')
      .run(MANUAL, 'm-' + crypto.randomBytes(8).toString('hex'), v.author, v.rating, v.text, v.date, new Date().toISOString());
    go(res, '', 'The review is added.');
  });
  router.get('/:id/edit', (req, res) => {
    const r = manual(req.params.id);
    if (!r) return res.screen(ui.page(req, 'reviews', '<div class="card">Only reviews added by hand can be changed.</div>'), { status: 404 });
    res.screen(form(req, r), { title: 'Social media · Edit a review' });
  });
  router.post('/:id/edit', (req, res) => {
    const r = manual(req.params.id);
    if (!r) return go(res, '', 'Only reviews added by hand can be changed.', true);
    let v;
    try { v = readForm(req.body || {}); } catch (e) { return res.screen(form(req, { ...r, ...req.body }, e.message), { title: 'Social media · Edit a review', status: 400 }); }
    d().prepare('UPDATE social_reviews SET author = ?, rating = ?, text = ?, date = ? WHERE id = ?').run(v.author, v.rating, v.text, v.date, r.id);
    go(res, '', 'Saved.');
  });
  router.post('/:id/delete', (req, res) => {
    const r = manual(req.params.id);
    if (r) d().prepare('DELETE FROM social_reviews WHERE id = ?').run(r.id);
    go(res, req.body.back, r ? 'The review is deleted.' : 'Only reviews added by hand can be deleted; hide the others.', !r);
  });
}

module.exports = {
  id: 'reviews', label: 'Reviews', order: 20,
  summary: 'Reviews from Google, Facebook and other platforms on the website, with stars and the average; add reviews from elsewhere by hand.',
  blocks: { reviews: blockDef },
  migrations: [{
    id: 'social_reviews_001', version: '1.16.0', order: 220, description: 'Social media: reviews from the platforms and added by hand, for the block “Reviews”',
    up(db1) {
      db1.exec(`
        CREATE TABLE IF NOT EXISTS social_reviews (id INTEGER PRIMARY KEY, source TEXT NOT NULL, external_id TEXT NOT NULL,
          author TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL DEFAULT '', rating INTEGER, text TEXT NOT NULL DEFAULT '',
          date TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', reply TEXT NOT NULL DEFAULT '',
          hidden INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, fetched_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (source, external_id));
        CREATE INDEX IF NOT EXISTS social_reviews_list ON social_reviews(hidden, source, date);`);
    },
  }],
  screens,
  setup(_ctx, { connect: c }) {
    c.every('reviews', 360, () => (c.withCapability('reviews').length ? refresh() : null));
  },
  // for feeds.js and the tests
  refresh, query, stats, writeUrl, placeId,
  shared: { clip, httpUrl, isoDate, count, safe, brandOf, nameOf, hexOf, markOf, badge, adminBadge, fmtDate, cssLink, T, admTime },
};
