'use strict';
/*
 * Social media → Automatic: schedules that post on their own (SOURCES.md).
 *
 *   A schedule   a name, on/off, platforms, every N hours / days / weeks / months at a time of day (a weekday, a day of
 *                the month) in the site's time zone (../schedule.js), and what to post: an item of a source (a module's
 *                practice questions, products …) with its filters and a text template, or a fixed text with a link and
 *                images that repeats ("Opening hours this week").
 *   Screens      /admin/screen/social/automatic            the schedules, each in plain words with its next time
 *                /automatic/new, /automatic/:id/edit        the editor
 *                /automatic/:id                             one schedule: the preview of its next post (picked and drawn
 *                                                           without posting, kept 10 minutes), post one now, skip the next
 *                                                           one, on/off, delete, and the posts it made
 *   Work         every minute the due schedules are claimed with one UPDATE that moves next_run_at on (compare and set: with
 *                several processes only one gets a slot), then picked (source.pick with the posts' history), drawn, and
 *                handed to the posting job of ./posts.js as a normal post (its tries and history). A schedule whose time
 *                passed while the server was off posts once at the next start and then follows its rhythm.
 *   Table        social_schedules
 */
const db = require('../../../core/db');
const connect = require('../connect');
const sources = require('../sources');
const timing = require('../schedule');
const posts = require('./posts');

const d = () => db.get();
const err = (status, message) => Object.assign(new Error(message), { status });
const { sqlTime, msOf } = posts;
const PREVIEW_MS = 10 * 60e3;
const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]).map((x) => String(x).trim()).filter(Boolean);

// ---------------------------------------------------------------- schedules
const row = (s) => s && ({ ...s, active: !!s.active, platforms: db.json.parse(s.platforms, []) || [], filters: db.json.parse(s.filters, {}) || {}, images: db.json.parse(s.images, []) || [] });
const getSchedule = (id) => row(d().prepare('SELECT * FROM social_schedules WHERE id = ?').get(+id || 0));
const allSchedules = () => d().prepare('SELECT * FROM social_schedules ORDER BY active DESC, next_run_at, id').all().map(row);
const specOf = (s) => ({ every: s.every, interval: s.interval, at_time: s.at_time, weekday: s.weekday, monthday: s.monthday });

// a moment given by a module or a form → 'YYYY-MM-DD HH:MM:SS' (UTC); a time without a zone is the site's time
function toSql(v) {
  if (v === undefined || v === null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : sqlTime(v.getTime());
  if (typeof v === 'number') return Number.isFinite(v) ? sqlTime(v) : null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s)) return sqlTime(msOf(s.length === 16 ? s + ':00' : s));
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) return posts._test.fromLocalInput(s);
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : sqlTime(ms);
}

/**
 * values (a form or a module) → the columns of a schedule; throws 400 with what to change.
 * { name, active, platforms, every, interval, at_time, weekday, monthday, source, filters, caption, link, images }
 * form: true when the values come from the editor (filters as f_<source>__<name>, active as a checkbox)
 */
function readSchedule(v = {}, { form = false } = {}) {
  const t = timing.spec({ every: v.every, interval: v.interval, at_time: v.at_time ?? v.at, weekday: v.weekday, monthday: v.monthday });
  const source = String(v.source || '').trim();
  const src = source ? sources.get(source) : null;
  if (source && !src) throw err(400, `The source “${source.slice(0, 60)}” is not available (is its module switched on?)`);
  if (src && !src.canPick) throw err(400, `${src.name} cannot choose items by itself, so it cannot post automatically`);
  const filters = src ? (form ? sources.readFilters(src, v, `f_${src.id}__`) : sources.readFilters(src, v.filters && typeof v.filters === 'object' ? v.filters : {})) : {};
  const platforms = [...new Set(list(v.platforms).filter((id) => { const def = connect.get(id); return def && typeof def.publish === 'function'; }))];
  const caption = String(v.caption ?? v.text ?? '').replace(/\r\n/g, '\n').trim().slice(0, 5000);
  let link = src ? '' : String(v.link || '').trim().slice(0, 1000);
  if (link && !/^(https?:\/\/[^\s"'<>]+|\/[^\s"'<>/][^\s"'<>]*|\/)$/i.test(link)) throw err(400, 'The link must be an address starting with https:// (or a page of this site, starting with /)');
  const images = src ? [] : list(v.images).filter((u) => (posts.LOCAL.test(u) && !u.startsWith('/uploads/social/')) || /^https:\/\/[^\s"'<>]{4,1000}$/i.test(u)).slice(0, posts.MAX_IMAGES);
  if (!src && !caption && !images.length && !link) throw err(400, 'Write the text to post, or choose a source');
  const active = form ? ['1', 'on', 'true'].includes(String(v.active)) : v.active === undefined ? true : !!v.active && v.active !== '0' && v.active !== 'false';
  const name = String(v.name || '').replace(/\s+/g, ' ').trim().slice(0, 120) || (src ? src.name : caption.split('\n')[0].slice(0, 60)) || 'Schedule';
  return { name, active: active ? 1 : 0, platforms, every: t.every, interval: t.interval, at_time: t.at, weekday: t.weekday, monthday: t.monthday, source: src ? src.id : '', filters, caption, link, images };
}

function createSchedule(values, { form = false, by = null } = {}) {
  const s = readSchedule(values, { form });
  const next = toSql(values.next_run_at) || sqlTime(timing.next(s, Date.now()));
  return Number(d().prepare(`INSERT INTO social_schedules (name, active, platforms, every, interval, at_time, weekday, monthday, source, filters, caption, link, images, next_run_at, created_by, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))`).run(s.name, s.active, JSON.stringify(s.platforms), s.every, s.interval, s.at_time, s.weekday, s.monthday, s.source,
    JSON.stringify(s.filters), s.caption, s.link, JSON.stringify(s.images), next, by).lastInsertRowid);
}
function updateSchedule(id, values) {
  const old = getSchedule(id);
  if (!old) throw err(404, 'This schedule does not exist (any more).');
  const s = readSchedule(values, { form: true });
  // a new rhythm, or a time that has passed: the next time from now
  const same = ['every', 'interval', 'at_time', 'weekday', 'monthday'].every((k) => String(old[k]) === String(s[k]));
  const next = same && msOf(old.next_run_at) > Date.now() ? old.next_run_at : sqlTime(timing.next(s, Date.now()));
  d().prepare(`UPDATE social_schedules SET name = ?, active = ?, platforms = ?, every = ?, interval = ?, at_time = ?, weekday = ?, monthday = ?, source = ?, filters = ?, caption = ?, link = ?, images = ?,
    next_run_at = ?, updated_at = datetime('now') WHERE id = ?`).run(s.name, s.active, JSON.stringify(s.platforms), s.every, s.interval, s.at_time, s.weekday, s.monthday, s.source,
    JSON.stringify(s.filters), s.caption, s.link, JSON.stringify(s.images), next, id);
  previews.delete(+id);
}

// ---------------------------------------------------------------- what a schedule posts
// the preview of the next post, kept 10 minutes; the post made in that time uses the same item
const previews = new Map();
const previewKey = (s) => JSON.stringify([s.updated_at, s.source, s.filters, s.caption, s.link, s.images, s.platforms]);
const connectedOf = (s) => { const can = new Set(posts.connected().map((x) => x.id)); return s.platforms.filter((p) => can.has(p)); };
async function preview(s, { fresh = false } = {}) {
  const hit = previews.get(s.id);
  if (!fresh && hit && hit.key === previewKey(s) && hit.at > Date.now() - PREVIEW_MS) return hit;
  const out = { key: previewKey(s), at: Date.now(), item: null, text: '', link: '', title: '', images: [], images_tall: [], urls: [], error: '', empty: false };
  try {
    if (!s.source) { out.text = s.caption; out.link = s.link; out.urls = s.images; }
    else {
      const src = sources.get(s.source);
      if (!src) throw err(409, `The source “${s.source}” is not available (is its module switched on?)`);
      out.item = await sources.pick(src, s.filters);
      if (out.item === null) out.empty = true;
      else {
        const r = await sources.preview(src, out.item, { filters: s.filters, platforms: s.platforms });
        Object.assign(out, { text: sources.fill(s.caption || sources.caption(src, s.filters), r.vars), link: r.link, title: r.title, images: r.images, images_tall: r.images_tall });
      }
    }
  } catch (e) { out.error = e.message; }
  previews.set(s.id, out);
  return out;
}

// a post of a schedule, handed to the posting job; → the post's id
const running = new Set();
async function runSchedule(s, { manual = false } = {}) {
  if (running.has(s.id)) throw err(409, 'This schedule is posting right now; wait a moment.');
  running.add(s.id);
  try {
    const platforms = connectedOf(s);
    if (!platforms.length) throw err(409, s.platforms.length ? 'None of the platforms of this schedule is connected for posting.' : 'This schedule has no platforms to post on.');
    const v = { status: 'scheduled', publish_at: sqlTime(), origin: posts.siteOrigin(), schedule_id: s.id };
    if (!s.source) Object.assign(v, { text: s.caption, link: s.link, images: s.images });
    else {
      const src = sources.get(s.source);
      if (!src) throw err(409, `The source “${s.source}” is not available (is its module switched on?)`);
      const hit = previews.get(s.id);
      let item = hit && hit.key === previewKey(s) && hit.at > Date.now() - PREVIEW_MS && hit.item !== null ? hit.item : null;
      if (item === null) item = await sources.pick(src, s.filters);
      if (item === null) throw err(409, `${src.name}: there is nothing to post with these choices.`);
      const r = await sources.make(src, item, { filters: s.filters, platforms });
      Object.assign(v, { text: sources.fill(s.caption || sources.caption(src, s.filters), r.vars), link: r.link, images: r.images, images_tall: r.images_tall,
        from_source: src.id, source_item: item, item_title: r.title, source_filters: s.filters });
    }
    const id = posts.createPost(v, platforms);
    previews.delete(s.id);
    d().prepare("UPDATE social_schedules SET last_post_id = ?, last_error = '', last_error_at = NULL" + (manual ? '' : ', last_run_at = ?') + ' WHERE id = ?').run(...(manual ? [id, s.id] : [id, sqlTime(), s.id]));
    await posts.publishPost(id);
    return id;
  } catch (e) {
    d().prepare('UPDATE social_schedules SET last_error = ?, last_error_at = ? WHERE id = ?').run(String(e.message || e).slice(0, 600), sqlTime(), s.id);
    throw e;
  } finally { running.delete(s.id); }
}

// claim the slot of a due schedule: only the process whose UPDATE moves next_run_at from the value it read gets it
function claim(x, s, next, now = sqlTime()) {
  return x.prepare('UPDATE social_schedules SET next_run_at = ?, last_run_at = ? WHERE id = ? AND active = 1 AND next_run_at = ?').run(next, now, s.id, s.next_run_at).changes === 1;
}
let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const due = d().prepare('SELECT * FROM social_schedules WHERE active = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at LIMIT 20').all(sqlTime()).map(row);
    for (const s of due) {
      let next;
      // the next slot after now, in the rhythm of the one that is due (a missed slot is posted once, not again and again)
      try { next = sqlTime(timing.next(specOf(s), Date.now(), msOf(s.next_run_at))); }
      catch (e) { d().prepare('UPDATE social_schedules SET active = 0, last_error = ? WHERE id = ?').run(e.message, s.id); continue; }
      if (!claim(d(), s, next)) continue;
      try { await runSchedule(s); } catch (e) { console.error(`[social] automatic: schedule ${s.id}: ${e.message}`); }
    }
  } finally { ticking = false; }
}

function skip(s) {
  const from = Math.max(Date.now(), msOf(s.next_run_at) || 0);
  const next = sqlTime(timing.next(specOf(s), from, msOf(s.next_run_at) || undefined));
  d().prepare("UPDATE social_schedules SET next_run_at = ?, updated_at = datetime('now') WHERE id = ? AND next_run_at IS ?").run(next, s.id, s.next_run_at);
  previews.delete(s.id);
  return next;
}
function setActive(s, on) {
  const next = on && !(msOf(s.next_run_at) > Date.now()) ? sqlTime(timing.next(specOf(s), Date.now())) : s.next_run_at;
  d().prepare("UPDATE social_schedules SET active = ?, next_run_at = ?, updated_at = datetime('now') WHERE id = ?").run(on ? 1 : 0, next, s.id);
}

// ---------------------------------------------------------------- in words
const locale = (lang) => (String(lang).startsWith('nl') ? 'nl-NL' : 'en-GB');
const dayName = (wd, lang) => new Intl.DateTimeFormat(locale(lang), { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2026, 0, 4 + wd));
function rhythm(t, s, lang) {
  const n = +s.interval, at = s.at_time;
  if (s.every === 'hours') return n === 1 ? t('Every hour, starting at {}', at) : t('Every {} hours, starting at {}', n, at);
  if (s.every === 'days') return n === 1 ? t('Every day at {}', at) : t('Every {} days at {}', n, at);
  if (s.every === 'weeks') return n === 1 ? t('Every {} at {}', dayName(s.weekday, lang), at) : t('Every {} weeks on {} at {}', n, dayName(s.weekday, lang), at);
  return n === 1 ? t('Every month on day {} at {}', s.monthday, at) : t('Every {} months on day {} at {}', n, s.monthday, at);
}
const andList = (t, a) => (a.length <= 1 ? a.join('') : t('{} and {}', a.slice(0, -1).join(', '), a[a.length - 1]));
const nameOf = (id) => (connect.get(id) || {}).name || id;
function summary(t, s, lang) {
  const src = s.source ? sources.get(s.source) : null;
  const what = s.source ? t('an item of “{}”', src ? t(src.name) : s.source) : t('the same text');
  const to = s.platforms.length ? andList(t, s.platforms.map(nameOf)) : t('no platform yet');
  return t('{} {} goes to {}.', rhythm(t, s, lang), what, to);
}
function nextText(t, s, lang) {
  const ms = msOf(s.next_run_at);
  if (Number.isNaN(ms)) return '';
  const tz = timing.TZ();
  const day = new Intl.DateTimeFormat(locale(lang), { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', ...(timing.parts(ms).y !== timing.parts(Date.now()).y ? { year: 'numeric' } : {}) }).format(ms);
  const time = new Intl.DateTimeFormat(locale(lang), { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
  return `${day}, ${time}`;
}

// ---------------------------------------------------------------- screens
function screens(router, ui) {
  const { esc, BASE } = ui;
  const A = `${BASE}/automatic`;
  const T = (req) => (s, ...a) => ui.t(req, s, ...a);
  const lang = (req) => ui.uiLang(req);
  const page = (req, body) => ui.page(req, 'automatic', body);
  const back = (to, q) => `${to}?${new URLSearchParams(q)}`;
  const icon = (id) => (connect.get(id) ? ui.brandIcon(id) : '');
  const notFound = (req, res) => res.screen(page(req, `<div class="card"><p>${esc(T(req)('This schedule does not exist (any more).'))}</p><p><a href="${A}">${esc(T(req)('All schedules'))}</a></p></div>`), { status: 404 });
  const actions = (t, s, { detail = false } = {}) => `<div class="row">
      ${detail ? '' : `<a class="btn btn-sm" href="${A}/${s.id}">${esc(t('Preview and details'))}</a>`}
      <a class="btn btn-sm" href="${A}/${s.id}/edit">${esc(t('Edit'))}</a>
      <form method="post" action="${A}/${s.id}/run"><button class="btn btn-sm btn-red">${esc(t('Post one now'))}</button></form>
      ${s.active ? `<form method="post" action="${A}/${s.id}/skip"><button class="btn btn-sm">${esc(t('Skip the next one'))}</button></form>` : ''}
      <form method="post" action="${A}/${s.id}/${s.active ? 'off' : 'on'}"><button class="btn btn-sm">${esc(t(s.active ? 'Turn off' : 'Turn on'))}</button></form>
      ${detail ? `<form method="post" action="${A}/${s.id}/delete" data-confirm="${esc(t('Delete this schedule? The posts it made stay.'))}"><button class="btn btn-sm btn-danger">${esc(t('Delete'))}</button></form>` : ''}
    </div>`;
  const head = (t, req, s) => `<header class="row sa-head"><h2 style="margin:0">${esc(s.name)}</h2><span class="chip${s.active ? ' ok' : ''}">${esc(t(s.active ? 'On' : 'Off'))}</span>
      <span class="sp-icons">${s.platforms.map((p) => `<span title="${esc(nameOf(p))}">${icon(p)}</span>`).join('')}</span></header>
    <p class="sa-sum">${esc(summary(t, s, lang(req)))}</p>
    <p class="small ${s.active ? '' : 'muted'}">${s.active ? `<strong>${esc(t('Next: {}', nextText(t, s, lang(req))))}</strong>` : esc(t('Off: nothing is posted until you turn it on.'))}
      ${s.last_post_id ? ` · <a href="${BASE}/posts/${esc(s.last_post_id)}">${esc(t('The last post'))}</a>` : ''}</p>
    ${s.last_error ? `<p class="small" style="color:var(--red-text)">${esc(t('Last time: {}', s.last_error))}</p>` : ''}
    ${connectedOf(s).length < s.platforms.length ? `<p class="small" style="color:var(--red-text)">${esc(t('Not connected: {}.', s.platforms.filter((p) => !connectedOf(s).includes(p)).map(nameOf).join(', ')))} <a href="${BASE}/connections">${esc(t('Connections'))}</a></p>` : ''}`;

  // ---- the list
  router.get('/', (req, res) => {
    const t = T(req);
    posts.rememberOrigin(ui.origin(req));
    const list = allSchedules();
    res.screen(page(req, `
<div class="row" style="margin-bottom:1rem"><a class="btn btn-red" href="${A}/new">${esc(t('New schedule'))}</a><a class="btn" href="${BASE}/posts">${esc(t('All posts'))}</a></div>
<p class="muted" style="margin-top:0">${esc(t('A schedule posts on its own: an item of a source (a practice question, a product …) or the same text every time, on the platforms you choose. Every post is listed under Posts, with its result per platform.'))}</p>
${posts.connected().length ? '' : `<p class="soc-msg err">${esc(t('No platform is connected for posting yet.'))} <a href="${BASE}/connections">${esc(t('Connect one'))}</a></p>`}
<div class="stack">${list.length ? list.map((s) => `<div class="card sa-card${s.active ? '' : ' off'}">${head(t, req, s)}${actions(t, s)}</div>`).join('') : `<div class="card"><p class="muted">${esc(t('No schedules yet.'))}</p></div>`}</div>`), { title: t('Social media · Automatic') });
  });

  // ---- the editor
  function editor(req, res, { s = {}, id = 0, error = '', status = 200 } = {}) {
    const t = T(req);
    const all = sources.all().filter((x) => x.canPick);
    const can = posts.connected();
    const chosen = new Set(s.platforms || []);
    const plats = [...can, ...[...chosen].map((p) => connect.get(p)).filter((x) => x && !can.includes(x))];
    const lib = posts.libraryImages(30);
    const imgs = s.images || [];
    const every = s.every || 'weeks';
    const opt = (v, label, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(label)}</option>`;
    const srcBlock = (src) => {
      const f = { ...sources.defaults(src), ...(s.source === src.id && s.filters ? s.filters : {}) };
      const ph = Object.entries(src.placeholders);
      return `<fieldset class="sp sa-src" data-sa-src="${esc(src.id)}"><legend>${esc(t('Choices for {}', t(src.name)))}</legend>
        <input type="hidden" name="f_${esc(src.id)}___sent" value="1">
        ${src.filters.map((x) => filterField(t, src, x, f[x.name])).join('')}
        ${ph.length ? `<p class="small muted" style="margin:0">${esc(t('Words for the text'))}: ${ph.map(([k, v]) => `<code>{${esc(k)}}</code> ${esc(t(v))}`).join(' · ')}</p>` : ''}
        <p class="small muted" style="margin:0">${esc(t('Its own text, used when you leave the text empty:'))}</p><pre class="sa-tpl" data-sa-default>${esc(sources.caption(src, f))}</pre></fieldset>`;
    };
    const filterField = (t2, src, f, v) => {
      const n = `f_${esc(src.id)}__${esc(f.name)}`, hint = f.hint ? `<small>${esc(t2(f.hint))}</small>` : '';
      if (f.type === 'select') return `<label class="field"><span>${esc(t2(f.label))}</span><select name="${n}">${f.options.map(([k, l]) => opt(k, t2(l), v)).join('')}</select>${hint}</label>`;
      if (f.type === 'checkbox') return `<label class="check"><input type="checkbox" name="${n}" value="1"${v ? ' checked' : ''}> ${esc(t2(f.label))}</label>${hint}`;
      if (f.type === 'checks') return `<fieldset class="sp"><legend>${esc(t2(f.label))}</legend><div class="soc-checks">${f.options.map(([k, l]) => `<label class="check"><input type="checkbox" name="${n}" value="${esc(k)}"${(v || []).includes(k) ? ' checked' : ''}> ${esc(t2(l))}</label>`).join('')}</div>${hint}</fieldset>`;
      return `<label class="field"><span>${esc(t2(f.label))}</span><input type="${f.type === 'number' ? 'number' : 'text'}" name="${n}" value="${esc(v ?? '')}">${hint}</label>`;
    };
    const html = `
<p><a href="${id ? `${A}/${id}` : A}">← ${esc(t(id ? 'Back to the schedule' : 'All schedules'))}</a></p>
<form method="post" action="${id ? `${A}/${id}` : `${A}/new`}" class="card soc-form sa-form" style="max-width:52rem" data-sa-form>
  <h2 style="margin:0">${esc(t(id ? 'Edit the schedule' : 'New schedule'))}</h2>
  ${error ? `<p class="soc-msg err" role="alert">${esc(error)}</p>` : ''}
  <label class="field"><span>${esc(t('Name'))}</span><input name="name" maxlength="120" value="${esc(s.name || '')}" placeholder="${esc(t('For example: Practice question of the week'))}"></label>
  <label class="check"><input type="checkbox" name="active" value="1"${s.active === undefined || s.active ? ' checked' : ''}> ${esc(t('On'))}</label>
  <fieldset class="sp"><legend>${esc(t('What to post'))}</legend><div class="sa-what">
    <label><input type="radio" name="source" value=""${!s.source ? ' checked' : ''}><span><strong>${esc(t('The same text every time'))}</strong><small>${esc(t('A fixed text with a link and images, for example the opening hours of the week'))}</small></span></label>
    ${all.map((src) => `<label><input type="radio" name="source" value="${esc(src.id)}"${s.source === src.id ? ' checked' : ''}><span><strong>${esc(t(src.name))}</strong><small>${esc(t(src.description || 'An item chosen automatically'))}</small></span></label>`).join('')}
  </div></fieldset>
  ${all.map(srcBlock).join('')}
  <label class="field"><span>${esc(t('Text'))}</span><textarea name="caption" rows="6" maxlength="5000">${esc(s.caption || '')}</textarea>
    <small>${esc(all.length ? t('With a source: its words in braces are filled in for every post; leave it empty to use the source’s own text.') : t('The text of every post.'))}</small></label>
  <fieldset class="sp sa-fixed" data-sa-fixed><legend>${esc(t('Link and images (for the same text every time)'))}</legend>
    <label class="field"><span>${esc(t('Link'))} <small>(${esc(t('optional'))})</small></span><input type="text" inputmode="url" name="link" value="${esc(s.link || '')}" placeholder="https://… ${esc(t('or'))} /page"></label>
    ${lib.length ? `<div class="sp-imgs">${lib.map((m) => { const u = `/uploads/${m.filename}`; return `<label title="${esc(m.alt || m.filename)}"><input type="checkbox" name="images" value="${esc(u)}"${imgs.includes(u) ? ' checked' : ''}><img src="${esc(u)}" alt="${esc(m.alt || '')}" loading="lazy"></label>`; }).join('')}</div>` : `<p class="muted small">${esc(t('The media library has no images yet.'))}</p>`}
  </fieldset>
  <fieldset class="sp"><legend>${esc(t('Post on'))}</legend>
    ${plats.length ? `<div class="sp-plats">${plats.map((def) => `<label><input type="checkbox" name="platforms" value="${esc(def.id)}"${chosen.has(def.id) ? ' checked' : ''}>${icon(def.id)}<span>${esc(def.name)}${can.includes(def) ? '' : `<small>${esc(t('not connected'))}</small>`}</span></label>`).join('')}</div>`
      : `<p class="muted">${esc(t('No platform is connected for posting yet.'))} <a href="${BASE}/connections">${esc(t('Connect one'))}</a></p>`}
  </fieldset>
  <fieldset class="sp"><legend>${esc(t('When'))}</legend><div class="sa-when">
    <label>${esc(t('Every'))} <input type="number" name="interval" min="1" max="168" value="${esc(s.interval || 1)}" class="sa-n"></label>
    <label><span class="sr-only">${esc(t('Unit'))}</span><select name="every" data-sa-every>${[['hours', t('hours')], ['days', t('days')], ['weeks', t('weeks')], ['months', t('months')]].map(([k, l]) => opt(k, l, every)).join('')}</select></label>
    <label data-sa-on="weeks">${esc(t('on'))} <select name="weekday">${[1, 2, 3, 4, 5, 6, 0].map((wd) => opt(wd, dayName(wd, lang(req)), s.weekday ?? 1)).join('')}</select></label>
    <label data-sa-on="months">${esc(t('on day'))} <input type="number" name="monthday" min="1" max="31" value="${esc(s.monthday || 1)}" class="sa-n"></label>
    <label>${esc(t('at'))} <input type="time" name="at_time" value="${esc(s.at_time || '10:00')}" required></label>
  </div><small class="muted">${esc(t('Times are in the time zone {}. A day past the end of a short month means its last day. With hours, the time is when the first one goes out.', timing.TZ()))}</small></fieldset>
  <div class="row"><button class="btn btn-red">${esc(t('Save'))}</button><a class="btn" href="${id ? `${A}/${id}` : A}">${esc(t('Cancel'))}</a></div>
</form>`;
    res.screen(page(req, html), { status, title: t(id ? 'Edit the schedule' : 'New schedule') });
  }
  // the editor's values again after an error
  const fromBody = (b) => {
    const src = b.source ? sources.get(b.source) : null;
    return { ...b, active: ['1', 'on'].includes(String(b.active)), platforms: list(b.platforms), images: list(b.images), filters: src ? sources.readFilters(src, b, `f_${src.id}__`) : {}, weekday: b.weekday === undefined ? 1 : +b.weekday };
  };

  router.get('/new', (req, res) => editor(req, res, { s: { platforms: [], source: (sources.all().find((x) => x.canPick) || {}).id || '' } }));
  router.post('/new', (req, res) => {
    const t = T(req);
    try {
      const id = createSchedule(req.body || {}, { form: true, by: req.user && req.user.id });
      const s = getSchedule(id);
      res.redirect(back(`${A}/${id}`, { ok: `${t('Saved.')} ${summary(t, s, lang(req))}` }));
    } catch (e) { if (!e.status || e.status >= 500) throw e; editor(req, res, { s: fromBody(req.body || {}), error: t(e.message), status: 400 }); }
  });
  router.get('/:id(\\d+)/edit', (req, res) => {
    const s = getSchedule(req.params.id);
    if (!s) return notFound(req, res);
    editor(req, res, { s, id: s.id });
  });
  router.post('/:id(\\d+)', (req, res) => {
    const t = T(req), s = getSchedule(req.params.id);
    if (!s) return notFound(req, res);
    try { updateSchedule(s.id, req.body || {}); }
    catch (e) { if (!e.status || e.status >= 500) throw e; return editor(req, res, { s: fromBody(req.body || {}), id: s.id, error: t(e.message), status: 400 }); }
    res.redirect(back(`${A}/${s.id}`, { ok: `${t('Saved.')} ${summary(t, getSchedule(s.id), lang(req))}` }));
  });

  // ---- one schedule: its preview and its posts
  router.get('/:id(\\d+)', async (req, res, next) => {
    try {
      const t = T(req), s = getSchedule(req.params.id);
      if (!s) return notFound(req, res);
      const pv = await preview(s, { fresh: req.query.again === '1' });
      const img = (kind, i) => `${A}/${s.id}/preview/${kind}/${i}?v=${pv.at}`;
      const made = d().prepare('SELECT * FROM social_posts WHERE schedule_id = ? ORDER BY id DESC LIMIT 10').all(s.id);
      const PST = { draft: ['Draft', ''], scheduled: ['Scheduled', ''], publishing: ['Posting', 'warn'], done: ['Posted', 'ok'], partly: ['Partly posted', 'warn'], failed: ['Failed', 'red'] };
      const src = s.source ? sources.get(s.source) : null;
      const pvHtml = pv.error ? `<p class="soc-msg err">${esc(pv.error)}</p>`
        : pv.empty ? `<p class="muted">${esc(t('There is nothing to post with these choices right now.'))}</p>`
          : `${pv.title && s.source ? `<p class="small">${esc(src ? t(src.name) : s.source)}: <strong>${esc(pv.title)}</strong></p>` : ''}
          <p class="sp-text sa-pv-text">${esc(pv.text || t('(no text)'))}</p>
          ${pv.link ? `<p class="small">${esc(t('Link'))}: ${esc(pv.link)}</p>` : ''}
          ${pv.images.length ? `<div class="sp-imgs sa-pv">${pv.images.map((_, i) => `<img src="${esc(img('feed', i))}" alt="">`).join('')}</div>` : ''}
          ${pv.images_tall.length ? `<p class="small muted" style="margin:0">${esc(t('Tall (9:16), for TikTok and stories'))}</p><div class="sp-imgs sa-pv sp-tall">${pv.images_tall.map((_, i) => `<img src="${esc(img('tall', i))}" alt="">`).join('')}</div>` : ''}
          ${pv.urls.length ? `<div class="sp-imgs sa-pv">${pv.urls.map((u) => `<img src="${esc(u)}" alt="">`).join('')}</div>` : ''}`;
      res.screen(page(req, `
<p><a href="${A}">← ${esc(t('All schedules'))}</a></p>
<div class="stack">
  <div class="card stack">${head(t, req, s)}${actions(t, s, { detail: true })}</div>
  <div class="card stack"><h2 style="margin:0">${esc(t('The next post'))}</h2>
    <p class="small muted" style="margin:0">${esc(t(s.source ? 'A preview: nothing has been posted. This item goes out when the next one is posted within 10 minutes; after that another item may be chosen.' : 'A preview: nothing has been posted.'))}</p>
    ${pvHtml}
    ${s.source ? `<p><a class="btn btn-sm" href="${A}/${s.id}?again=1">${esc(t('Choose another item'))}</a></p>` : ''}
  </div>
  <div class="card"><h2>${esc(t('Posted by this schedule'))}</h2>${made.length ? `<table class="sp-list"><tbody>${made.map((p) => `<tr><td class="small">${esc(posts.when(p.publish_at, lang(req)))}</td>
    <td><a href="${BASE}/posts/${p.id}">${esc(posts.short(p.item_title || p.text || t('(no text)'), 90))}</a></td><td><span class="chip ${(PST[p.status] || ['', ''])[1]}">${esc(t((PST[p.status] || [p.status])[0]))}</span></td></tr>`).join('')}</tbody></table>`
    : `<p class="muted">${esc(t('Nothing posted yet.'))}</p>`}</div>
</div>`), { title: t('Social media · Automatic') });
    } catch (e) { next(e); }
  });
  router.get('/:id(\\d+)/preview/:kind(feed|tall)/:n(\\d+)', (req, res) => {
    const pv = previews.get(+req.params.id);
    const b = pv && (req.params.kind === 'tall' ? pv.images_tall : pv.images)[+req.params.n];
    if (!b) return res.status(404).type('text').send('Not found');
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff' }).send(b);
  });

  // ---- actions
  const act = (path, fn) => router.post(`/:id(\\d+)/${path}`, async (req, res, next) => {
    try {
      const s = getSchedule(req.params.id);
      if (!s) return notFound(req, res);
      await fn(req, res, s, T(req));
    } catch (e) { next(e); }
  });
  act('run', async (req, res, s, t) => {
    try {
      const id = await runSchedule(s, { manual: true });
      const p = posts.getPost(id);
      res.redirect(back(`${BASE}/posts/${id}`, { ok: p.status === 'done' ? t('Posted.') : t('Posted, with problems: see below.') }));
    } catch (e) { if (!e.status || e.status >= 500) console.error(`[social] automatic: ${e.message}`); res.redirect(back(`${A}/${s.id}`, { error: t(e.message) })); }
  });
  act('skip', async (req, res, s, t) => { skip(s); res.redirect(back(`${A}/${s.id}`, { ok: t('Skipped. Next: {}', nextText(t, getSchedule(s.id), lang(req))) })); });
  act('on', async (req, res, s, t) => { setActive(s, true); res.redirect(back(`${A}/${s.id}`, { ok: t('Turned on. Next: {}', nextText(t, getSchedule(s.id), lang(req))) })); });
  act('off', async (req, res, s, t) => { setActive(s, false); res.redirect(back(`${A}/${s.id}`, { ok: t('Turned off: nothing is posted until you turn it on.') })); });
  act('delete', async (req, res, s, t) => { d().prepare('DELETE FROM social_schedules WHERE id = ?').run(s.id); previews.delete(s.id); res.redirect(back(A, { ok: t('Deleted. The posts it made stay.') })); });
}

// ---------------------------------------------------------------- the feature
module.exports = {
  id: 'automatic', label: 'Automatic', order: 31,
  summary: 'Schedules that post on their own: a practice question, a product or another item of a module, or the same text every time, every so many hours, days, weeks or months.',
  migrations: [{
    id: 'social_schedules_001', version: '1.16.0', order: 235,
    description: 'Social media: schedules that post automatically (an item of a source of a module, or a fixed text)',
    up(x) {
      x.exec(`
        CREATE TABLE IF NOT EXISTS social_schedules (
          id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
          platforms TEXT NOT NULL DEFAULT '[]',
          every TEXT NOT NULL DEFAULT 'weeks',              -- hours days weeks months
          interval INTEGER NOT NULL DEFAULT 1, at_time TEXT NOT NULL DEFAULT '10:00',   -- in the site's time zone
          weekday INTEGER NOT NULL DEFAULT 1,               -- 0 Sunday … 6 Saturday
          monthday INTEGER NOT NULL DEFAULT 1,
          source TEXT NOT NULL DEFAULT '',                  -- '' = the fixed text below; else a source (SOURCES.md)
          filters TEXT NOT NULL DEFAULT '{}', caption TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', images TEXT NOT NULL DEFAULT '[]',
          next_run_at TEXT,                                 -- UTC
          last_run_at TEXT, last_post_id INTEGER, last_error TEXT NOT NULL DEFAULT '', last_error_at TEXT,
          created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT);
        CREATE INDEX IF NOT EXISTS social_schedules_due ON social_schedules(active, next_run_at);`);
    },
  }],
  screens,
  setup(_ctx, { connect: c = connect } = {}) {
    c.every('automatic', 1, tick);
    // the images made for posts: tidied at the start and every 6 hours
    try { sources.cleanup(); } catch (e) { console.error('[social] images:', e.message); }
    c.every('social-images', 360, () => sources.cleanup());
    const ms = +process.env.HEMWEB_SOCIAL_POSTS_TICK_MS;
    if (process.env.NODE_ENV === 'test' && ms > 0) setInterval(() => tick().catch((e) => console.error('[social] automatic:', e.message)), ms).unref();
  },
  // for the api (index.js) and tests
  createSchedule, getSchedule, runSchedule, tick, skip, summary, preview,
  _test: { claim, readSchedule, toSql, rhythm, nextText },
};
