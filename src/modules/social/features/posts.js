'use strict';
/*
 * Social media → Posts: write a post once and put it on the connected platforms, now or at a set time.
 *
 *   Screens   /admin/screen/social/posts             upcoming, failed (try again) and published posts
 *             /posts/new, /posts/:id/edit            the composer: the text with its length per platform (the
 *                                                    platform's limits and how it adds the link), a link, images from
 *                                                    the media library, the platforms, now / at a date and time (the
 *                                                    site's time zone) / a draft; "Check" shows what each platform
 *                                                    will say without saving (the screens have no scripts)
 *             /posts/:id                             one post: per platform its state, tries, error and address there;
 *                                                    publish now, try again, edit and delete while scheduled, duplicate
 *             /posts/settings                        share new blog posts automatically (platforms, a text template)
 *   Tables    social_posts (one per post), social_post_targets (one per post and platform)
 *   Work      every minute the due posts are published per platform: connect.run(platform, 'publish', post). A target
 *             is marked 'publishing' before the platform is called and only a 'waiting' one is ever taken, so a post
 *             never goes out twice; one that was 'publishing' when the server stopped is not tried again on its own
 *             (it may be there already) but marked failed, to check and try again by hand. Up to 3 tries, with a pause
 *             in between, for errors that may pass (the platform busy or down); not for refusals (a wrong key, too long).
 *   Blog      a blog post written in the blog editor that is published for the first time after sharing was switched on
 *             becomes a post on the chosen platforms: at once when it is saved (core events 'changed'), or when its
 *             publish date comes (the job).
 *
 * Sources   "Start from": a source of a module (../sources.js, SOURCES.md) fills the composer: its filters, a picker of its
 *           items, the text from its caption template and the images it makes (stored under /uploads/social/). The post
 *           remembers from_source, source_item, item_title and source_filters; images_tall are the 9:16 images for the
 *           platforms with limits.format 'tall' (TikTok), images the 4:5 ones for the others. Automatic posting
 *           (./automatic.js) makes the same kind of post, with schedule_id.
 *
 * Connectors may export compose(post) → the text exactly as they send it (with the link added the way they add it),
 * used to count; limits.urlLength counts every address as that many characters (X, Mastodon). A post given to a
 * connector: { text, title?, link?, image?, images?, description?, key, file(url) → { buffer, type, alt } | null }
 * (key: the same for every try of this post on this platform; file: an image of the media library read from disk).
 */
const fs = require('fs');
const path = require('path');
const db = require('../../../core/db');
const config = require('../../../core/config');
const events = require('../../../core/events');
const connect = require('../connect');

const d = () => db.get();
const err = (status, message) => Object.assign(new Error(message), { status });
const SETTINGS = 'social_posts';
const MAX_TRIES = 3;
const MAX_IMAGES = 10;
// minutes to wait after the 1st and 2nd failed try (tests: HEMWEB_SOCIAL_POSTS_BACKOFF_MS)
const BACKOFF = [2, 10];
const backoffMs = (tries) => (process.env.NODE_ENV === 'test' && process.env.HEMWEB_SOCIAL_POSTS_BACKOFF_MS ? +process.env.HEMWEB_SOCIAL_POSTS_BACKOFF_MS : (BACKOFF[tries - 1] || BACKOFF[BACKOFF.length - 1]) * 60e3);
const fill = (s, ...a) => a.reduce((o, v) => o.replace('{}', v), String(s));

// ---------------------------------------------------------------- time (stored in UTC, shown in the site's time zone)
const sqlTime = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const msOf = (s) => Date.parse(String(s || '').replace(' ', 'T') + 'Z');
const TZ = () => process.env.TZ || 'Europe/Amsterdam';
function tzOffsetMin(utcMs) {   // minutes the time zone is ahead of UTC at that moment
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ(), hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - utcMs) / 60000);
}
const toLocalInput = (utc) => { const ms = msOf(utc); return Number.isNaN(ms) ? '' : new Date(ms + tzOffsetMin(ms) * 60000).toISOString().slice(0, 16); };
// "2026-12-24T09:30" (or with seconds) in the site's time zone → UTC; null when it is no time
function fromLocalInput(v) {
  const s = String(v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) return null;
  const ms = Date.parse(s + (s.length === 16 ? ':00' : '') + 'Z');
  if (Number.isNaN(ms)) return null;
  const utc = ms - tzOffsetMin(ms) * 60000;
  return sqlTime(utc - (tzOffsetMin(utc) - tzOffsetMin(ms)) * 60000);
}
const when = (utc, lang) => { const ms = msOf(utc); return Number.isNaN(ms) ? '' : new Intl.DateTimeFormat(String(lang).startsWith('nl') ? 'nl-NL' : 'en-GB', { timeZone: TZ(), day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms); };

// ---------------------------------------------------------------- counting (what people see as characters)
const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
function chars(text, urlLength) {
  let s = String(text || '');
  if (urlLength) s = s.replace(/https?:\/\/\S+/g, '_'.repeat(urlLength));
  let n = 0;
  for (const _ of seg.segment(s)) n++;   // eslint-disable-line no-unused-vars
  return n;
}
const short = (s, n) => { const a = [...seg.segment(String(s || '').replace(/\s+/g, ' ').trim())].map((x) => x.segment); return a.length > n ? a.slice(0, n - 1).join('') + '…' : a.join(''); };

// ---------------------------------------------------------------- settings, the site's address, images
const settings = () => {
  const s = db.getSetting(SETTINGS, {}) || {};
  const a = s.autoshare || {};
  return { origin: s.origin || '', autoshare: { platforms: Array.isArray(a.platforms) ? a.platforms : [], template: typeof a.template === 'string' ? a.template : '{title} {url}', since: a.since || '' } };
};
const saveSettings = (next) => db.setSetting(SETTINGS, { ...(db.getSetting(SETTINGS, {}) || {}), ...next });
// the public address of the site: Settings → Site, SITE_URL, else the last address the admin was used on
function siteOrigin() {
  const site = db.getSetting('site', {}) || {};
  return String(site.public_url || config.SITE_URL || settings().origin || '').replace(/\/+$/, '');
}
function rememberOrigin(o) { o = String(o || '').replace(/\/+$/, ''); if (o && /^https?:\/\//.test(o) && settings().origin !== o) saveSettings({ origin: o }); }
const abs = (u, origin) => (!u ? '' : /^https?:\/\//i.test(u) ? u : (origin || '') + (u.startsWith('/') ? u : '/' + u));
// an image of the media library, or one made from a source (/uploads/social/…)
const LOCAL = /^\/uploads\/((?:social\/)?[\w.\-]+)$/;
const TYPES = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', avif: 'image/avif' };
const mediaRow = (name) => { try { return d().prepare('SELECT filename, alt, mime FROM media WHERE filename = ?').get(name) || null; } catch { return null; } };
// an image of the media library, read from disk (the site does not have to reach itself); null for other images
async function localFile(url, origin) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (origin && u.origin !== new URL(origin).origin) return null;
  const m = LOCAL.exec(u.pathname);
  if (!m) return null;
  const own = m[1].startsWith('social/');
  const file = path.join(config.UPLOAD_DIR, own ? 'social' : '', path.basename(m[1]));
  if (!fs.existsSync(file)) return null;
  const row = (!own && mediaRow(m[1])) || {};
  return { buffer: await fs.promises.readFile(file), type: row.mime || TYPES[m[1].split('.').pop().toLowerCase()] || 'application/octet-stream', alt: row.alt || '', name: m[1] };
}
// the images of the library to choose from (no SVG: no platform takes it)
function libraryImages(limit = 24) {
  try { return d().prepare("SELECT filename, alt FROM media WHERE mime LIKE 'image/%' AND mime <> 'image/svg+xml' AND (role IS NULL OR role <> 'poster') ORDER BY id DESC LIMIT ?").all(limit); }
  catch { return []; }
}

// ---------------------------------------------------------------- platforms and checks
const publishers = () => connect.list().filter((x) => typeof x.publish === 'function');
const connected = () => connect.withCapability('publish');
// the post as one platform gets it
// the images a platform gets: the tall ones (9:16) for a platform that wants them, when the post has them
const imagesFor = (p, def) => ((def.limits || {}).format === 'tall' && p.images_tall && p.images_tall.length ? p.images_tall : p.images || []);
function payload(p, def, origin) {
  const L = def.limits || {};
  let images = imagesFor(p, def).map((u) => abs(u, origin));
  if (typeof L.images === 'number') images = images.slice(0, L.images);
  return {
    text: p.text || '', ...(p.title ? { title: p.title } : {}), ...(p.link ? { link: abs(p.link, origin) } : {}), ...(p.description ? { description: p.description } : {}),
    image: images[0], images, key: `hemweb-${p.id || 'new'}-${def.id}`, file: (u) => localFile(u, origin),
  };
}
// what a platform will make of the post: its characters, and problems ([text, ...values], translated where shown)
function check(def, p, origin) {
  const L = def.limits || {};
  const post = payload(p, def, origin);
  const text = typeof def.compose === 'function' ? def.compose(post) : post.text;
  const out = { id: def.id, name: def.name, count: chars(text, L.urlLength), max: L.text || 0, errors: [], notes: [] };
  const n = imagesFor(p, def).length;
  if (out.max && out.count > out.max) out.errors.push(['{}: the text is too long ({} of {} characters)', def.name, out.count, out.max]);
  if (L.title && p.title && chars(p.title) > L.title) out.errors.push(['{}: the title is too long ({} of {} characters)', def.name, chars(p.title), L.title]);
  if (L.needsImage && !n) out.errors.push(['{} needs an image', def.name]);
  if (!String(text || '').trim() && !post.images.length && !post.link && !L.needsImage) out.errors.push(['{}: the post is empty', def.name]);
  if (L.images === 0 && n) out.notes.push(['{}: images are not posted there', def.name]);
  else if (L.images && n > L.images) out.notes.push(['{}: only the first {} images are used', def.name, L.images]);
  return out;
}

// ---------------------------------------------------------------- the tables
const row = (p) => p && ({ ...p, images: db.json.parse(p.images, []) || [], images_tall: db.json.parse(p.images_tall, []) || [], source_filters: db.json.parse(p.source_filters, {}) || {} });
const getPost = (id) => row(d().prepare('SELECT * FROM social_posts WHERE id = ?').get(+id || 0));
const targetsOf = (id) => d().prepare('SELECT * FROM social_post_targets WHERE post_id = ? ORDER BY id').all(+id || 0);
function setTargets(id, platforms) {
  d().prepare('DELETE FROM social_post_targets WHERE post_id = ?').run(id);
  const ins = d().prepare('INSERT INTO social_post_targets (post_id, platform) VALUES (?, ?)');
  for (const pl of [...new Set(platforms)]) ins.run(id, pl);
}
function createPost(v, platforms) {
  return d().transaction(() => {
    const id = Number(d().prepare(`INSERT INTO social_posts (text, title, link, description, images, status, publish_at, source, origin, created_by, updated_at,
      images_tall, from_source, source_item, item_title, source_filters, schedule_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,datetime('now'),?,?,?,?,?,?)`).run(v.text || '', v.title || '', v.link || '', v.description || '', JSON.stringify(v.images || []), v.status, v.publish_at || null,
      v.source || '', v.origin || '', v.created_by || null, JSON.stringify(v.images_tall || []), v.from_source || '', v.source_item || '', v.item_title || '',
      JSON.stringify(v.source_filters || {}), v.schedule_id || null).lastInsertRowid);
    setTargets(id, platforms);
    return id;
  })();
}
// the state of a post follows from its platforms
function settle(id) {
  const ts = targetsOf(id).map((t) => t.status);
  const s = !ts.length ? 'failed' : ts.some((x) => x === 'waiting' || x === 'publishing') ? 'publishing' : ts.every((x) => x === 'done') ? 'done' : ts.every((x) => x === 'failed') ? 'failed' : 'partly';
  d().prepare("UPDATE social_posts SET status = ?, updated_at = datetime('now') WHERE id = ? AND status NOT IN ('draft', 'scheduled')").run(s, id);
  return s;
}

// ---------------------------------------------------------------- publishing
const UNSURE = 'It may have been posted anyway: check {} before you try again.';
// errors that may pass: the platform busy (429) or down (5xx), or not reached at all; never a timeout (it may have
// been posted) and never a refusal
function retryable(e) {
  const s = e && (e.upstream || 0);
  if (s) return s === 429 || s >= 500;
  return /did not answer$/.test(String(e && e.message));
}
const unsure = (e) => /did not answer in time/.test(String(e && e.message));

async function publishTarget(p, t, origin) {
  const claimed = d().prepare("UPDATE social_post_targets SET status = 'publishing', tries = tries + 1, started_at = ?, next_try_at = NULL WHERE id = ? AND status = 'waiting'").run(sqlTime(), t.id).changes === 1;
  if (!claimed) return;
  const tries = t.tries + 1;
  const def = connect.get(t.platform);
  try {
    if (!def || typeof def.publish !== 'function') throw err(404, `${t.platform}: this platform cannot post from here`);
    const c = check(def, p, origin);
    if (c.errors.length) throw err(400, fill(...c.errors[0]));
    const r = (await connect.run(def.id, 'publish', payload(p, def, origin))) || {};
    const url = /^https:\/\/[^\s"'<>]+$/i.test(String(r.url || '')) ? String(r.url).slice(0, 1000) : '';
    // note: what the site owner still has to do there (a TikTok draft to finish in the app)
    d().prepare("UPDATE social_post_targets SET status = 'done', external_id = ?, url = ?, error = '', note = ?, published_at = ? WHERE id = ?").run(String(r.id || '').slice(0, 300), url, String(r.note || '').slice(0, 300), sqlTime(), t.id);
  } catch (e) {
    const name = (def && def.name) || t.platform;
    let msg = String((e && e.message) || e).slice(0, 600);
    if (tries < MAX_TRIES && retryable(e)) {
      d().prepare("UPDATE social_post_targets SET status = 'waiting', error = ?, next_try_at = ? WHERE id = ?").run(msg, sqlTime(Date.now() + backoffMs(tries)), t.id);
    } else {
      if (unsure(e)) msg += ' ' + fill(UNSURE, name);
      d().prepare("UPDATE social_post_targets SET status = 'failed', error = ? WHERE id = ?").run(msg, t.id);
    }
  }
}

// publish what is due of one post (its waiting platforms whose pause is over)
const busy = new Set();
async function publishPost(id) {
  id = +id;
  if (busy.has(id)) return;
  busy.add(id);
  try {
    const p = getPost(id);
    if (!p || p.status === 'draft') return;
    if (p.status === 'scheduled') {
      if (!(msOf(p.publish_at) <= Date.now())) return;
      d().prepare("UPDATE social_posts SET status = 'publishing', updated_at = datetime('now') WHERE id = ? AND status = 'scheduled'").run(id);
    }
    const origin = siteOrigin() || p.origin;
    const now = sqlTime();
    for (const t of d().prepare("SELECT * FROM social_post_targets WHERE post_id = ? AND status = 'waiting' AND (next_try_at IS NULL OR next_try_at <= ?) ORDER BY id").all(id, now)) await publishTarget(p, t, origin);
    settle(id);
  } finally { busy.delete(id); }
}

// after a restart: a platform that was being posted to may have the post already, so it is not tried again on its own
function recover() {
  const stuck = d().prepare("SELECT * FROM social_post_targets WHERE status = 'publishing'").all();
  for (const t of stuck) {
    const name = (connect.get(t.platform) || {}).name || t.platform;
    d().prepare("UPDATE social_post_targets SET status = 'failed', error = ? WHERE id = ? AND status = 'publishing'")
      .run(`The server stopped while this was being posted, so it may or may not be on ${name}. Check there before you try again.`, t.id);
  }
  for (const id of new Set(stuck.map((t) => t.post_id))) settle(id);
}

let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    try { autoshareDue(); } catch (e) { console.error('[social] posts: sharing blog posts:', e.message); }
    const now = sqlTime();
    const due = d().prepare(`SELECT DISTINCT p.id FROM social_posts p JOIN social_post_targets t ON t.post_id = p.id
      WHERE p.status IN ('scheduled', 'publishing') AND p.publish_at <= ? AND t.status = 'waiting' AND (t.next_try_at IS NULL OR t.next_try_at <= ?) ORDER BY p.publish_at LIMIT 20`).all(now, now);
    for (const r of due) await publishPost(r.id);
  } finally { ticking = false; }
}

// ---------------------------------------------------------------- sharing new blog posts
const blogUrl = (p) => { try { return require('../../blog').posts.url(p); } catch { return `/blog/${p.slug}`; } };
// the template filled in; the title and summary are shortened until every chosen platform takes the text
function blogText(template, b, url, defs, origin, image) {
  let title = String(b.title || ''), excerpt = String(b.excerpt || '');
  const make = () => String(template || '{title} {url}').replace(/\{title\}/g, title).replace(/\{url\}/g, url).replace(/\{excerpt\}/g, excerpt).replace(/[ \t]+\n/g, '\n').trim();
  for (let i = 0; i < 200; i++) {
    const text = make();
    const p = { text, link: url, title: b.title, images: image ? [image] : [] };
    const long = defs.some((def) => check(def, p, origin).errors.some((x) => /too long \(/.test(x[0]) && /text/.test(x[0])));
    if (!long) return text;
    if (chars(excerpt) > 1) excerpt = short(excerpt, Math.max(2, chars(excerpt) - 20));
    else if (excerpt) excerpt = '';
    else if (chars(title) > 12) title = short(title, Math.max(12, chars(title) - 10));
    else return text;
  }
  return make();
}
function autoshareBlog(blogId) {
  const s = settings().autoshare;
  if (!s.platforms.length || !s.since) return null;
  let b;
  try { b = d().prepare('SELECT * FROM blog_posts WHERE id = ?').get(+blogId || 0); } catch { return null; }
  const now = sqlTime();
  // written in the blog editor (not imported, not the CMS's own update posts), published, and new since sharing was on
  if (!b || b.status !== 'published' || b.source !== 'manual' || !b.published_at || b.published_at > now) return null;
  if (b.published_at < s.since && String(b.created_at || '') < s.since) return null;
  const source = `blog:${b.id}`;
  if (d().prepare('SELECT 1 FROM social_posts WHERE source = ?').get(source)) return null;
  const defs = s.platforms.map((id) => connect.get(id)).filter((x) => x && typeof x.publish === 'function' && connect.status(x.id).connected);
  if (!defs.length) return null;
  const origin = siteOrigin();
  const url = abs(blogUrl(b), origin);
  const image = LOCAL.test(b.cover || '') || /^https:\/\//.test(b.cover || '') ? b.cover : '';
  const text = blogText(s.template, b, url, defs, origin, image);
  try {
    return createPost({ text, title: String(b.title || '').slice(0, 300), link: url, description: String(b.excerpt || '').slice(0, 400), images: image ? [image] : [], status: 'scheduled', publish_at: now, source, origin }, defs.map((x) => x.id));
  } catch (e) { if (/UNIQUE/i.test(e.code || e.message)) return null; throw e; }
}
// blog posts whose publish date has come (and any the event missed)
function autoshareDue() {
  const s = settings().autoshare;
  if (!s.platforms.length || !s.since) return;
  let rows = [];
  try {
    rows = d().prepare(`SELECT id FROM blog_posts WHERE status = 'published' AND source = 'manual' AND published_at <= ? AND (published_at >= ? OR created_at >= ?)
      AND ('blog:' || id) NOT IN (SELECT source FROM social_posts WHERE source <> '') ORDER BY published_at LIMIT 20`).all(sqlTime(), s.since, s.since);
  } catch { return; }
  for (const r of rows) autoshareBlog(r.id);
}
function onChanged(e) {
  if (!e || e.what !== 'blog' || !e.id || e.kind !== 'saved') return;
  let id = null;
  try { id = autoshareBlog(e.id); } catch (x) { console.error('[social] posts: sharing a blog post:', x.message); }
  if (id) setImmediate(() => publishPost(id).catch((x) => console.error('[social] posts:', x.message)));
}

// ---------------------------------------------------------------- history from elsewhere (api.history.record, SOURCES.md)
// at: a Date, ms, an ISO time, or 'YYYY-MM-DD HH:MM[:SS]' in UTC → ms
function msFrom(at) {
  if (at instanceof Date) return at.getTime();
  if (typeof at === 'number') return at;
  const s = String(at || '').trim();
  if (!s) return Date.now();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s)) return msOf(s.length === 16 ? s + ':00' : s);
  return Date.parse(s);
}
/**
 * A post that was made elsewhere (by a module's own social media before it moved here): in the history of Posts, and
 * counted as posted for pick(). Posts of the same source, item and time are one post with a row per platform; the same
 * platform and externalId is recorded once. → the post's id
 */
function recordHistory({ source = '', item = '', platform = '', url = '', externalId = '', at, text = '', title = '' } = {}) {
  platform = String(platform || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{0,30}$/.test(platform)) throw err(400, 'history.record: the platform is missing');
  const ms = msFrom(at);
  if (!Number.isFinite(ms)) throw err(400, 'history.record: “at” is not a time');
  const at2 = sqlTime(ms), src = String(source || '').slice(0, 60), it = String(item ?? '').slice(0, 200), ext = String(externalId || '').slice(0, 300);
  const link = /^https:\/\/[^\s"'<>]+$/i.test(String(url || '')) ? String(url).slice(0, 1000) : '';
  return d().transaction(() => {
    if (ext) {
      const dup = d().prepare('SELECT t.post_id FROM social_post_targets t JOIN social_posts p ON p.id = t.post_id WHERE t.platform = ? AND t.external_id = ? AND p.from_source = ?').get(platform, ext, src);
      if (dup) return dup.post_id;
    }
    let p = d().prepare(`SELECT id FROM social_posts p WHERE from_source = ? AND source_item = ? AND publish_at = ? AND status = 'done' AND schedule_id IS NULL AND created_by IS NULL
      AND NOT EXISTS (SELECT 1 FROM social_post_targets t WHERE t.post_id = p.id AND t.platform = ?) ORDER BY id LIMIT 1`).get(src, it, at2, platform);
    const id = p ? p.id : Number(d().prepare(`INSERT INTO social_posts (text, status, publish_at, from_source, source_item, item_title, updated_at) VALUES (?, 'done', ?, ?, ?, ?, datetime('now'))`)
      .run(String(text || '').slice(0, 40000), at2, src, it, String(title || '').replace(/\s+/g, ' ').trim().slice(0, 200)).lastInsertRowid);
    d().prepare("INSERT INTO social_post_targets (post_id, platform, status, external_id, url, published_at) VALUES (?, ?, 'done', ?, ?, ?)").run(id, platform, ext, link, at2);
    return id;
  })();
}

// ---------------------------------------------------------------- the form
const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]).map((x) => String(x).trim()).filter(Boolean);
// the values of the composer → { values, errors } (errors: [text, ...values])
function readForm(b) {
  const errors = [];
  const v = {
    text: String(b.text || '').replace(/\r\n/g, '\n').trim().slice(0, 40000), title: String(b.title || '').trim().slice(0, 300),
    link: String(b.link || '').trim().slice(0, 1000), images: [], platforms: list(b.platforms), when: ['now', 'later', 'draft'].includes(b.when) ? b.when : 'now', at: String(b.at || '').trim(),
  };
  if (v.link) {
    if (v.link.startsWith('/') && !v.link.startsWith('//')) { if (!/^\/[^\s"'<>]*$/.test(v.link)) errors.push(['The link is not an address']); }
    else { try { const u = new URL(v.link); if (!/^https?:$/.test(u.protocol)) throw new Error(); v.link = u.toString(); } catch { errors.push(['The link must be an address starting with https:// (or a page of this site, starting with /)']); } }
  }
  const sources = require('../sources');
  for (const img of [...list(b.images), ...list(b.image_url)]) {
    const m = LOCAL.exec(img);
    if (m && (m[1].startsWith('social/') ? sources.isOwnImage(img) : mediaRow(m[1]))) v.images.push(img);
    else if (/^https:\/\/[^\s"'<>]{4,1000}$/i.test(img)) v.images.push(img);
    else errors.push(['{} is not an image of the media library or an https address', img.slice(0, 100)]);
  }
  v.images = [...new Set(v.images)];
  if (v.images.length > MAX_IMAGES) errors.push(['Choose at most {} images', MAX_IMAGES]);
  // started from a source: which one, its item and filters, and the tall images it made (9:16, for TikTok)
  v.images_tall = [...new Set(list(b.images_tall).filter((u) => sources.isOwnImage(u)))].slice(0, MAX_IMAGES);
  v.from_source = /^[a-z0-9-]{1,60}$/.test(String(b.from || '')) ? String(b.from) : '';
  const src = v.from_source ? sources.get(v.from_source) : null;
  v.source_item = v.from_source ? String(b.item || '').slice(0, 200) : '';
  v.item_title = v.from_source ? String(b.item_title || '').replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  v.source_filters = src ? sources.readFilters(src, b, 'f_') : {};
  const can = new Set(connected().map((x) => x.id));
  for (const pl of v.platforms) if (!can.has(pl)) errors.push(['{} is not connected for posting', (connect.get(pl) || {}).name || pl.slice(0, 40)]);
  if (v.when !== 'draft' && !v.platforms.length) errors.push(['Choose at least one platform']);
  if (v.when === 'later') {
    v.publish_at = fromLocalInput(v.at);
    if (!v.publish_at) errors.push(['Fill in the date and time to post at']);
    else if (msOf(v.publish_at) < Date.now() - 60e3) errors.push(['That time has passed; choose a time in the future']);
  }
  return { v, errors };
}

// ---------------------------------------------------------------- screens
function screens(router, ui) {
  const { esc, BASE } = ui;
  const P = `${BASE}/posts`;
  const T = (req) => (s, ...a) => ui.t(req, s, ...a);
  const lang = (req) => ui.uiLang(req);
  const tm = (t, m) => t(m[0], ...m.slice(1));
  const back = (to, q) => `${to}?${new URLSearchParams(q)}`;
  const STATUS = { draft: ['Draft', ''], scheduled: ['Scheduled', ''], publishing: ['Posting', 'warn'], done: ['Posted', 'ok'], partly: ['Partly posted', 'warn'], failed: ['Failed', 'red'] };
  const TSTATUS = { waiting: ['Waiting', ''], publishing: ['Posting', 'warn'], done: ['Posted', 'ok'], failed: ['Failed', 'red'] };
  const chip = (t, map, s) => { const [label, cls] = map[s] || [s, '']; return `<span class="chip${cls ? ' ' + cls : ''}">${esc(t(label))}</span>`; };
  const nameOf = (id) => (connect.get(id) || {}).name || id;
  const icon = (id) => (connect.get(id) ? ui.brandIcon(id) : '');
  // the screen's styles are in ../assets/social-admin.css (the admin's CSP allows no inline <style>)
  const page = (req, body) => ui.page(req, 'posts', body);
  const limitsText = (t, def) => {
    const L = def.limits || {}, out = [];
    if (L.text) out.push(t('{} characters', L.text));
    if (L.needsImage) out.push(t('needs an image'));
    else if (L.images === 0) out.push(t('no images'));
    if (L.images > 1) out.push(t('up to {} images', L.images));
    return out.join(' · ');
  };
  const actions = (t, p, ts) => {
    const out = [];
    const editable = p.status === 'draft' || p.status === 'scheduled';
    const posting = ts.some((x) => x.status === 'publishing');
    if (editable) out.push(`<a class="btn btn-sm" href="${P}/${p.id}/edit">${esc(t('Edit'))}</a>`, `<form method="post" action="${P}/${p.id}/publish"><button class="btn btn-sm btn-red">${esc(t('Publish now'))}</button></form>`);
    if (ts.some((x) => x.status === 'failed') && !posting) out.push(`<form method="post" action="${P}/${p.id}/retry"><button class="btn btn-sm btn-red">${esc(t('Try again'))}</button></form>`);
    out.push(`<form method="post" action="${P}/${p.id}/duplicate"><button class="btn btn-sm">${esc(t('Duplicate'))}</button></form>`);
    if (!posting && p.status !== 'publishing') out.push(`<form method="post" action="${P}/${p.id}/delete"><button class="btn btn-sm btn-danger">${esc(t(editable ? 'Delete' : 'Remove from this list'))}</button></form>`);
    return `<div class="row">${out.join('')}</div>`;
  };

  // where a post came from: its source and item, and the schedule that made it
  const fromText = (t, p) => {
    if (!p.from_source && !p.schedule_id) return '';
    const s = p.from_source ? require('../sources').get(p.from_source) : null;
    return `<br><small class="muted sp-src">${p.schedule_id ? `<span class="chip">${esc(t('Automatic'))}</span> ` : ''}${p.from_source ? `${esc(s ? t(s.name) : p.from_source)}${p.item_title || p.source_item ? `: ${esc(short(p.item_title || p.source_item, 80))}` : ''}` : ''}</small>`;
  };

  // ---- the list
  router.get('/', (req, res) => {
    const t = T(req);
    rememberOrigin(ui.origin(req));
    const q = (sql) => d().prepare(sql).all().map(row);
    const upcoming = q("SELECT * FROM social_posts WHERE status IN ('draft', 'scheduled', 'publishing') ORDER BY status = 'draft', publish_at, id DESC LIMIT 100");
    const failed = q("SELECT * FROM social_posts WHERE status IN ('failed', 'partly') ORDER BY updated_at DESC, id DESC LIMIT 50");
    const done = q("SELECT * FROM social_posts WHERE status = 'done' ORDER BY COALESCE(publish_at, created_at) DESC, id DESC LIMIT 50");
    const table = (rows, empty) => (rows.length ? `<table class="sp-list"><thead><tr><th>${esc(t('When'))}</th><th>${esc(t('Post'))}</th><th>${esc(t('Platforms'))}</th><th>${esc(t('Status'))}</th><th></th></tr></thead><tbody>${rows.map((p) => {
      const ts = targetsOf(p.id);
      return `<tr><td class="small">${esc(p.status === 'draft' ? '—' : when(p.publish_at, lang(req)))}</td>
<td><a href="${P}/${p.id}">${esc(short(p.text || p.title || p.link || t('(no text)'), 110))}</a>${p.source.startsWith('blog:') ? ` <span class="chip">${esc(t('Blog'))}</span>` : ''}${fromText(t, p)}</td>
<td><span class="sp-icons">${ts.map((x) => `<span title="${esc(nameOf(x.platform))}: ${esc(t((TSTATUS[x.status] || [x.status])[0]))}">${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${icon(x.platform)}</a>` : icon(x.platform)}</span>`).join('')}</span></td>
<td>${chip(t, STATUS, p.status)}</td><td>${actions(t, p, ts)}</td></tr>`;
    }).join('')}</tbody></table>` : `<p class="muted">${esc(t(empty))}</p>`);
    const can = connected();
    res.screen(page(req, `
<div class="row" style="margin-bottom:1rem"><a class="btn btn-red" href="${P}/new">${esc(t('New post'))}</a><a class="btn" href="${BASE}/automatic">${esc(t('Automatic posting'))}</a><a class="btn" href="${P}/settings">${esc(t('Share blog posts automatically'))}</a></div>
${can.length ? '' : `<p class="soc-msg err">${esc(t('No platform is connected for posting yet.'))} <a href="${BASE}/connections">${esc(t('Connect one'))}</a></p>`}
<div class="stack">
  <div class="card"><h2>${esc(t('Upcoming'))}</h2>${table(upcoming, 'Nothing planned.')}</div>
  ${failed.length ? `<div class="card"><h2>${esc(t('Failed'))}</h2>${table(failed, '')}</div>` : ''}
  <div class="card"><h2>${esc(t('Published'))}</h2>${table(done, 'Nothing posted yet.')}</div>
</div>`), { title: t('Social media · Posts') });
  });

  // ---- the composer
  const sources = require('../sources');
  const OWN = (u) => String(u).startsWith(sources.URL_PREFIX);
  // a source's filters as form fields (names f_<name>)
  const filterFields = (t, src, values) => src.filters.map((f) => {
    const v = values[f.name], n = `f_${esc(f.name)}`, hint = f.hint ? `<small>${esc(t(f.hint))}</small>` : '';
    if (f.type === 'select') return `<label class="field"><span>${esc(t(f.label))}</span><select name="${n}">${f.options.map(([k, l]) => `<option value="${esc(k)}"${String(v) === k ? ' selected' : ''}>${esc(t(l))}</option>`).join('')}</select>${hint}</label>`;
    if (f.type === 'checkbox') return `<label class="check"><input type="checkbox" name="${n}" value="1"${v ? ' checked' : ''}> ${esc(t(f.label))}</label>${hint}`;
    if (f.type === 'checks') return `<fieldset class="sp"><legend>${esc(t(f.label))}</legend><div class="soc-checks">${f.options.map(([k, l]) => `<label class="check"><input type="checkbox" name="${n}" value="${esc(k)}"${(v || []).includes(k) ? ' checked' : ''}> ${esc(t(l))}</label>`).join('')}</div>${hint}</fieldset>`;
    return `<label class="field"><span>${esc(t(f.label))}</span><input type="${f.type === 'number' ? 'number' : 'text'}" name="${n}" value="${esc(v ?? '')}"${f.min !== undefined ? ` min="${esc(f.min)}"` : ''}${f.max !== undefined ? ` max="${esc(f.max)}"` : ''}>${hint}</label>`;
  }).join('');
  const hidden = (pairs) => pairs.map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  const qs = (pairs) => pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const PAGE = 12;

  // "Start from": write it yourself, or a source with its filters and items to choose from
  async function startFrom(req, t, st) {
    const list = sources.all();
    if (!list.length) return '';
    const src = st.src;
    const tabs = `<nav class="sp-from" aria-label="${esc(t('Start from'))}"><span class="muted">${esc(t('Start from'))}:</span>
      <a href="${P}/new"${!src ? ' class="on" aria-current="true"' : ''}>${esc(t('Write it yourself'))}</a>${list.map((s) => `<a href="${P}/new?from=${esc(s.id)}"${src && src.id === s.id ? ' class="on" aria-current="true"' : ''}>${esc(t(s.name))}</a>`).join('')}</nav>`;
    if (!src) return `<div class="card sp-start">${tabs}</div>`;
    const fq = sources.filterParams(src, st.filters);
    // an item is chosen: a short line, the picker folds away
    if (st.item) {
      return `<div class="card sp-start">${tabs}<p class="sp-chosen"><span>${esc(t('Chosen'))}: <strong>${esc(st.itemTitle || st.item)}</strong></span>
        <a class="btn btn-sm" href="${P}/new?${qs([['from', src.id], ...fq])}">${esc(t('Choose another'))}</a></p></div>`;
    }
    let body = '';
    try {
      const page = Math.max(1, +st.page || 1);
      const r = await sources.listItems(src, { query: st.query, filters: st.filters, limit: PAGE, offset: (page - 1) * PAGE });
      const from = (page - 1) * PAGE;
      body = r.items.length ? `<ul class="sp-items">${r.items.map((x) => `<li>${x.thumb ? `<img src="${esc(x.thumb)}" alt="" loading="lazy">` : '<span class="sp-noimg"></span>'}
          <span><strong>${esc(x.title)}</strong>${x.subtitle ? `<small>${esc(x.subtitle)}</small>` : ''}</span>
          <a class="btn btn-sm btn-red" href="${P}/new?${qs([['from', src.id], ['item', x.id], ...fq])}">${esc(t('Use this'))}</a></li>`).join('')}</ul>
        <div class="row sp-pager"><span class="small muted">${esc(t('{}–{} of {}', from + 1, from + r.items.length, r.total))}</span>
          ${page > 1 ? `<a class="btn btn-sm" href="${P}/new?${qs([['from', src.id], ['q', st.query], ['page', page - 1], ...fq])}">${esc(t('Previous'))}</a>` : ''}
          ${from + r.items.length < r.total ? `<a class="btn btn-sm" href="${P}/new?${qs([['from', src.id], ['q', st.query], ['page', page + 1], ...fq])}">${esc(t('Next'))}</a>` : ''}</div>`
        : `<p class="muted">${esc(t(st.query ? 'Nothing found.' : 'There is nothing to choose from with these choices.'))}</p>`;
    } catch (e) { body = `<p class="soc-msg err">${esc(e.message)}</p>`; }
    return `<div class="card sp-start stack">${tabs}
      ${src.description ? `<p class="muted" style="margin:0">${esc(t(src.description))}</p>` : ''}
      <form method="get" action="${P}/new" class="sp-filter">${hidden([['from', src.id], ['f__sent', '1']])}${filterFields(t, src, st.filters)}
        <label class="field"><span>${esc(t('Search'))}</span><input type="search" name="q" value="${esc(st.query || '')}"></label>
        <div><button class="btn">${esc(t('Search'))}</button></div></form>
      ${body}</div>`;
  }

  async function composer(req, res, { p = {}, id = 0, errors = [], status = 200, checked = false, start = null, note = '' } = {}) {
    const t = T(req);
    const origin = ui.origin(req);
    rememberOrigin(origin);
    const can = connected();
    const chosen = new Set(p.platforms || []);
    const lib = libraryImages();
    const imgs = p.images || [];
    const made = imgs.filter(OWN), tall = p.images_tall || [];
    const extra = imgs.filter((u) => !OWN(u) && !lib.some((m) => `/uploads/${m.filename}` === u));
    const local = extra.filter((u) => LOCAL.test(u)).map((u) => ({ filename: LOCAL.exec(u)[1], alt: '' }));
    const remote = extra.filter((u) => !LOCAL.test(u));
    const src = p.from_source ? sources.get(p.from_source) : null;
    const head = !id && start ? await startFrom(req, t, start) : '';
    // a source is chosen but no item yet: only the picker
    if (start && start.src && !start.item && !id) {
      return res.screen(page(req, `<p><a href="${P}">← ${esc(t('All posts'))}</a></p>${head}`), { status, title: t('New post') });
    }
    // what each chosen platform will make of it (or each connected one, before any is chosen)
    const defs = (chosen.size ? can.filter((x) => chosen.has(x.id)) : can);
    const checks = defs.map((def) => check(def, { ...p, images: imgs }, siteOrigin() || origin));
    const problems = checks.flatMap((c) => c.errors);
    const at = p.at || toLocalInput(sqlTime(Math.ceil((Date.now() + 3600e3) / 900e3) * 900e3));
    const httpsNote = (imgs.length || tall.length) && !/^https:\/\//.test(siteOrigin() || origin) ? `<p class="soc-msg err">${esc(t('Platforms fetch the images from {}, which is not an https address. Fill in the public address of the site under Settings.', siteOrigin() || origin))}</p>` : '';
    const grid = (name, list, cls) => `<div class="sp-imgs ${cls}">${list.map((u) => `<label><input type="checkbox" name="${name}" value="${esc(u)}" checked><img src="${esc(u)}" alt="" loading="lazy"></label>`).join('')}</div>`;
    const libGrid = lib.length || local.length ? `<div class="sp-imgs">${[...local, ...lib].map((m) => { const u = `/uploads/${m.filename}`; return `<label title="${esc(m.alt || m.filename)}"><input type="checkbox" name="images" value="${esc(u)}"${imgs.includes(u) ? ' checked' : ''}><img src="${esc(u)}" alt="${esc(m.alt || '')}" loading="lazy"></label>`; }).join('')}</div>` : `<p class="muted small">${esc(t('The media library has no images yet.'))} <a href="/admin#/media" data-native>${esc(t('Upload some'))}</a></p>`;
    const fromSource = !!(p.from_source || made.length || tall.length);
    const srcName = src ? t(src.name) : p.from_source;
    const placeholders = src && Object.keys(src.placeholders).length ? `<small>${esc(t('The text comes from the template of {}; change it as you like.', srcName))}</small>` : '';
    const html = `
<p><a href="${id ? `${P}/${id}` : P}">← ${esc(t(id ? 'Back to the post' : 'All posts'))}</a></p>
${head}
<form method="post" action="${id ? `${P}/${id}` : `${P}/new`}" class="card soc-form sp-compose" style="max-width:52rem">
  <h2 style="margin:0">${esc(t(id ? 'Edit the post' : 'New post'))}</h2>
  ${errors.length ? `<div class="soc-msg err" role="alert"><ul class="sp-errs">${errors.map((m) => `<li>${esc(tm(t, m))}</li>`).join('')}</ul></div>` : ''}
  ${note ? `<p class="soc-msg" role="status">${esc(note)}</p>` : ''}
  ${checked && !errors.length ? `<p class="soc-msg" role="status">${esc(t(problems.length ? 'Checked. See the notes below.' : 'Checked: every chosen platform takes this post.'))}</p>` : ''}
  ${p.from_source ? hidden([['from', p.from_source], ['item', p.source_item || ''], ['item_title', p.item_title || ''], ...(src ? sources.filterParams(src, p.source_filters || {}) : [])]) : ''}
  <label class="field"><span>${esc(t('Text'))}</span><textarea name="text" rows="7" maxlength="40000" data-sp-text>${esc(p.text || '')}</textarea>${placeholders}</label>
  ${checks.length ? `<table class="sp-list sp-count"><thead><tr><th>${esc(t('Platform'))}</th><th>${esc(t('Characters'))}</th><th>${esc(t('Notes'))}</th></tr></thead><tbody>${checks.map((c) =>
    `<tr data-sp-count="${esc(c.max || 0)}" data-sp-extra="${esc(c.count - chars(p.text || '', (connect.get(c.id).limits || {}).urlLength))}"><td><span class="soc-acc">${icon(c.id)}${esc(c.name)}</span></td><td data-sp-n${c.max && c.count > c.max ? ' class="over"' : ''}>${c.max ? esc(t('{} of {}', c.count, c.max)) : esc(String(c.count))}</td><td class="small">${[...c.errors, ...c.notes].map((m) => esc(tm(t, m))).join('<br>')}</td></tr>`).join('')}</tbody></table>
  <p class="small muted" style="margin:0">${esc(t('Counted as each platform posts it: with the link where it adds it to the text. “Check” counts again without saving.'))}</p>` : ''}
  <label class="field"><span>${esc(t('Link'))} <small>(${esc(t('optional'))})</small></span><input type="text" inputmode="url" name="link" value="${esc(p.link || '')}" placeholder="https://… ${esc(t('or'))} /page"><small>${esc(t('Shown as a preview where the platform can, else added to the text'))}</small></label>
  <label class="field"><span>${esc(t('Title'))} <small>(${esc(t('optional'))})</small></span><input name="title" maxlength="300" value="${esc(p.title || '')}"><small>${esc(t('For Reddit, Pinterest and TikTok, and as the title of a link preview'))}</small></label>
  ${fromSource ? `<fieldset class="sp"><legend>${esc(src ? t('Images made by {}', srcName) : t('Images made for this post'))}</legend>
    ${made.length ? `<p class="small muted" style="margin:0">${esc(t('For the feed (4:5)'))}</p>${grid('images', made, 'sp-feed')}` : ''}
    ${tall.length ? `<p class="small muted" style="margin:0">${esc(t('Tall (9:16), for TikTok and stories'))}</p>${grid('images_tall', tall, 'sp-tall')}` : ''}
    ${!made.length && !tall.length ? `<p class="small muted" style="margin:0">${esc(t('No images.'))}</p>` : ''}
    ${src && p.source_item ? `<div><button class="btn btn-sm" name="do" value="rerender">${esc(t('Make the images again'))}</button></div>` : ''}
  </fieldset>
  <details class="sp-more"${extra.length ? ' open' : ''}><summary>${esc(t('Add images from the media library'))}</summary>` : `<fieldset class="sp"><legend>${esc(t('Images'))}</legend>`}
    ${libGrid}
    ${remote.map((u) => `<label class="check"><input type="checkbox" name="images" value="${esc(u)}" checked> ${esc(u)}</label>`).join('')}
    <label class="field"><span>${esc(t('Or the address of an image'))}</span><input type="text" name="image_url" placeholder="/uploads/… ${esc(t('or'))} https://…"></label>
  ${fromSource ? '</details>' : '</fieldset>'}
  ${httpsNote}
  <fieldset class="sp"><legend>${esc(t('Post on'))}</legend>
    ${can.length ? `<div class="sp-plats">${can.map((def) => { const st = connect.status(def.id); return `<label><input type="checkbox" name="platforms" value="${esc(def.id)}"${chosen.has(def.id) ? ' checked' : ''}>${icon(def.id)}<span>${esc(def.name)}${st.account ? ` · ${esc(st.account.name)}` : ''}<small>${esc(limitsText(t, def))}</small></span></label>`; }).join('')}</div>`
      : `<p class="muted">${esc(t('No platform is connected for posting yet.'))} <a href="${BASE}/connections">${esc(t('Connect one'))}</a></p>`}
    ${publishers().filter((x) => !can.includes(x)).length ? `<p class="small muted" style="margin:0">${esc(t('Not connected: {}.', publishers().filter((x) => !can.includes(x)).map((x) => x.name).join(', ')))} <a href="${BASE}/connections">${esc(t('Connections'))}</a></p>` : ''}
  </fieldset>
  <fieldset class="sp"><legend>${esc(t('When'))}</legend><div class="sp-when">
    <label><input type="radio" name="when" value="now"${(p.when || 'now') === 'now' ? ' checked' : ''}> ${esc(t('Now'))}</label>
    <label><input type="radio" name="when" value="later"${p.when === 'later' ? ' checked' : ''}> ${esc(t('At'))} <input type="datetime-local" name="at" value="${esc(at)}"> <small class="muted">${esc(t('time zone {}', TZ()))}</small></label>
    <label><input type="radio" name="when" value="draft"${p.when === 'draft' ? ' checked' : ''}> ${esc(t('Keep as a draft'))}</label>
  </div></fieldset>
  <div class="row"><button class="btn btn-red" name="do" value="save">${esc(t('Save'))}</button><button class="btn" name="do" value="check">${esc(t('Check'))}</button></div>
</form>`;
    res.screen(page(req, html), { status, title: t(id ? 'Edit the post' : 'New post') });
  }

  // a source's item made into a post (kept for 10 minutes, so reloading the page makes no new images)
  const made = new Map();
  async function fromItem(src, item, filters, platforms, { fresh = false } = {}) {
    const key = JSON.stringify([src.id, item, filters, sources.formats(platforms && platforms.length ? platforms : connected().map((x) => x.id))]);
    const hit = made.get(key);
    if (!fresh && hit && hit.at > Date.now() - 10 * 60e3 && [...hit.r.images, ...hit.r.images_tall].every((u) => sources.isOwnImage(u))) return hit.r;
    const r = await sources.make(src, item, { filters, platforms });
    for (const [k, v] of made) if (v.at < Date.now() - 10 * 60e3) made.delete(k);
    made.set(key, { at: Date.now(), r });
    return r;
  }

  // save the composer: check, store, publish now when asked
  async function save(req, res, id) {
    const t = T(req);
    const { v, errors } = readForm(req.body || {});
    const origin = siteOrigin() || ui.origin(req);
    // "Make the images again": the same item drawn anew, the text stays as it is
    if (req.body.do === 'rerender') {
      const src = sources.get(v.from_source);
      if (!src || !v.source_item) return composer(req, res, { p: v, id, errors: [['This post was not made from an item']], status: 400 });
      try {
        const r = await fromItem(src, v.source_item, v.source_filters, v.platforms, { fresh: true });
        v.images = [...r.images, ...v.images.filter((u) => !OWN(u))];
        v.images_tall = r.images_tall;
        return composer(req, res, { p: v, id, note: t('New images made.') });
      } catch (e) { return composer(req, res, { p: v, id, errors: [[e.message]], status: 400 }); }
    }
    const defs = connected().filter((x) => v.platforms.includes(x.id));
    const problems = v.when === 'draft' ? [] : defs.flatMap((def) => check(def, { ...v, images: v.images }, origin).errors);
    if (req.body.do === 'check' || errors.length || problems.length) {
      return composer(req, res, { p: v, id, errors: req.body.do === 'check' ? errors : [...errors, ...problems], status: req.body.do === 'check' || !(errors.length || problems.length) ? 200 : 400, checked: req.body.do === 'check' });
    }
    const status = v.when === 'draft' ? 'draft' : 'scheduled';
    const publishAt = v.when === 'later' ? v.publish_at : v.when === 'now' ? sqlTime() : null;
    if (id) {
      d().transaction(() => {
        d().prepare(`UPDATE social_posts SET text = ?, title = ?, link = ?, images = ?, images_tall = ?, from_source = ?, source_item = ?, item_title = ?, source_filters = ?,
          status = ?, publish_at = ?, origin = ?, updated_at = datetime('now') WHERE id = ?`)
          .run(v.text, v.title, v.link, JSON.stringify(v.images), JSON.stringify(v.images_tall), v.from_source, v.source_item, v.item_title, JSON.stringify(v.source_filters), status, publishAt, ui.origin(req), id);
        setTargets(id, v.platforms);
      })();
    } else id = createPost({ ...v, status, publish_at: publishAt, origin: ui.origin(req), created_by: req.user && req.user.id }, v.platforms);
    if (v.when === 'now') await publishPost(id);
    const after = getPost(id);
    const ok = v.when === 'draft' ? t('Saved as a draft.') : v.when === 'later' ? t('Scheduled for {}.', when(publishAt, lang(req))) : after.status === 'done' ? t('Posted.') : t('Posted, with problems: see below.');
    res.redirect(back(`${P}/${id}`, { ok }));
  }
  const editable = (p) => p && (p.status === 'draft' || p.status === 'scheduled');
  const notFound = (req, res) => res.screen(page(req, `<div class="card"><p>${esc(T(req)('This post does not exist (any more).'))}</p><p><a href="${P}">${esc(T(req)('All posts'))}</a></p></div>`), { status: 404 });

  // /new, /new?from=<source>[&f_<filter>=…&q=…&page=…], /new?from=<source>&item=<id>: the item filled in
  router.get('/new', async (req, res, next) => {
    try {
      const q = req.query || {};
      const src = q.from ? sources.get(String(q.from)) : null;
      if (!src) return composer(req, res, { start: { src: null }, status: q.from ? 404 : 200, errors: q.from ? [['This source is not available (any more).']] : [] });
      const filters = sources.readFilters(src, q, 'f_');
      const start = { src, filters, query: String(q.q || '').slice(0, 200), page: +q.page || 1, item: q.item ? String(q.item).slice(0, 200) : '' };
      if (!start.item) return composer(req, res, { start });
      let r;
      try { r = await fromItem(src, start.item, filters, []); }
      catch (e) { return composer(req, res, { start: { ...start, item: '' }, errors: [[e.message]], status: e.status && e.status < 500 ? e.status : 502 }); }
      start.itemTitle = r.title;
      const p = { text: sources.fill(sources.caption(src, filters), r.vars), link: r.link, images: r.images, images_tall: r.images_tall, from_source: src.id, source_item: start.item,
        item_title: r.title, source_filters: filters, platforms: [], when: 'now' };
      return composer(req, res, { p, start });
    } catch (e) { next(e); }
  });
  router.post('/new', (req, res, next) => save(req, res, 0).catch(next));

  // ---- sharing new blog posts
  router.get('/settings', (req, res) => {
    const t = T(req);
    rememberOrigin(ui.origin(req));
    const s = settings().autoshare;
    const can = connected();
    res.screen(page(req, `
<p><a href="${P}">← ${esc(t('All posts'))}</a></p>
<form method="post" action="${P}/settings" class="card soc-form">
  <h2 style="margin:0">${esc(t('Share blog posts automatically'))}</h2>
  <p class="muted" style="margin:0">${esc(t('A blog post that is published for the first time (written in the blog editor, from now on) is posted on the platforms you tick, with its cover photo. A post with a later publish date is shared when that date comes.'))}</p>
  <fieldset class="sp"><legend>${esc(t('Share new blog posts automatically on'))}</legend>
    ${can.length ? `<div class="sp-plats">${can.map((def) => `<label><input type="checkbox" name="platforms" value="${esc(def.id)}"${s.platforms.includes(def.id) ? ' checked' : ''}>${icon(def.id)}<span>${esc(def.name)}<small>${esc(limitsText(t, def))}</small></span></label>`).join('')}</div>`
      : `<p class="muted">${esc(t('No platform is connected for posting yet.'))} <a href="${BASE}/connections">${esc(t('Connect one'))}</a></p>`}
  </fieldset>
  <label class="field"><span>${esc(t('Text'))}</span><textarea name="template" rows="3" maxlength="2000">${esc(s.template)}</textarea>
    <small>${esc(t('{title} is the title of the blog post, {url} its address and {excerpt} its summary. Too long for a platform: the summary and then the title are shortened.'))}</small></label>
  <div class="row"><button class="btn btn-red">${esc(t('Save'))}</button></div>
</form>`), { title: t('Share blog posts automatically') });
  });
  router.post('/settings', (req, res) => {
    const t = T(req);
    const ok = new Set(connected().map((x) => x.id));
    const platforms = list(req.body.platforms).filter((x) => ok.has(x));
    const cur = settings().autoshare;
    const template = String(req.body.template || '').trim().slice(0, 2000) || '{title} {url}';
    // only blog posts from now on: switching it on never shares the posts the blog already had
    const since = platforms.length ? (cur.platforms.length && cur.since ? cur.since : sqlTime()) : '';
    saveSettings({ autoshare: { platforms, template, since } });
    res.redirect(back(`${P}/settings`, { ok: platforms.length ? t('Saved. New blog posts are shared on {}.', platforms.map(nameOf).join(', ')) : t('Saved. Blog posts are not shared automatically.') }));
  });

  // ---- one post
  router.get('/:id(\\d+)', (req, res) => {
    const t = T(req), p = getPost(req.params.id);
    if (!p) return notFound(req, res);
    const ts = targetsOf(p.id);
    const origin = siteOrigin() || p.origin;
    res.screen(page(req, `
<p><a href="${P}">← ${esc(t('All posts'))}</a></p>
<div class="card stack">
  <header class="row"><h2 style="margin:0">${esc(t('Post'))}</h2>${chip(t, STATUS, p.status)}<span class="small muted">${esc(p.status === 'draft' ? t('Draft') : (p.status === 'scheduled' ? t('Scheduled for {}', when(p.publish_at, lang(req))) : when(p.publish_at, lang(req))))}</span></header>
  ${p.title ? `<p><strong>${esc(p.title)}</strong></p>` : ''}
  <p class="sp-text">${esc(p.text || '')}</p>
  ${p.link ? `<p class="small">${esc(t('Link'))}: <a href="${esc(abs(p.link, origin))}" target="_blank" rel="noopener">${esc(p.link)}</a></p>` : ''}
  ${p.images.length ? `<div class="sp-imgs" style="max-width:32rem">${p.images.map((u) => `<img src="${esc(u)}" alt="">`).join('')}</div>` : ''}
  ${p.images_tall.length ? `<p class="small muted" style="margin:0">${esc(t('Tall (9:16), for TikTok and stories'))}</p><div class="sp-imgs sp-tall" style="max-width:32rem">${p.images_tall.map((u) => `<img src="${esc(u)}" alt="">`).join('')}</div>` : ''}
  ${p.source.startsWith('blog:') ? `<p class="small muted">${esc(t('Shared automatically from the blog.'))}</p>` : ''}
  ${p.from_source ? `<p class="small">${esc(t('Made from'))}: ${fromText(t, p).replace(/^<br>/, '')}</p>` : ''}
  ${p.schedule_id ? `<p class="small muted">${esc(t('Posted automatically by a schedule.'))} <a href="${BASE}/automatic/${esc(p.schedule_id)}">${esc(t('Open the schedule'))}</a></p>` : ''}
  <table class="sp-list"><thead><tr><th>${esc(t('Platform'))}</th><th>${esc(t('Status'))}</th><th>${esc(t('Tries'))}</th><th>${esc(t('Details'))}</th></tr></thead><tbody>${ts.map((x) => `<tr>
    <td><span class="soc-acc">${icon(x.platform)}${esc(nameOf(x.platform))}</span></td><td>${chip(t, TSTATUS, x.status)}</td><td>${esc(String(x.tries))}</td>
    <td class="small">${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(t('View on {}', nameOf(x.platform)))}</a> ` : ''}${x.published_at ? esc(when(x.published_at, lang(req))) : ''}${x.status === 'done' && x.note ? `<div>${esc(t(x.note))}</div>` : ''}
      ${x.error ? `<div style="color:var(--red-text)">${esc(x.error)}${x.status === 'waiting' && x.next_try_at ? ` ${esc(t('Trying again at {}.', when(x.next_try_at, lang(req))))}` : ''}</div>` : ''}</td></tr>`).join('')}</tbody></table>
  ${actions(t, p, ts)}
</div>`), { title: t('Social media · Post') });
  });
  router.get('/:id(\\d+)/edit', (req, res, next) => {
    const p = getPost(req.params.id);
    if (!p) return notFound(req, res);
    if (!editable(p)) return res.redirect(back(`${P}/${p.id}`, { error: T(req)('A post that is (being) posted cannot be changed any more. Duplicate it to post it again.') }));
    composer(req, res, { id: p.id, p: { ...p, platforms: targetsOf(p.id).map((x) => x.platform), when: p.status === 'draft' ? 'draft' : 'later', at: toLocalInput(p.publish_at) } }).catch(next);
  });
  router.post('/:id(\\d+)', (req, res, next) => {
    const p = getPost(req.params.id);
    if (!p) return notFound(req, res);
    if (!editable(p)) return res.redirect(back(`${P}/${p.id}`, { error: T(req)('A post that is (being) posted cannot be changed any more. Duplicate it to post it again.') }));
    save(req, res, p.id).catch(next);
  });
  router.post('/:id(\\d+)/publish', async (req, res, next) => {
    try {
      const t = T(req), p = getPost(req.params.id);
      if (!p) return notFound(req, res);
      if (!editable(p)) return res.redirect(back(`${P}/${p.id}`, { error: t('This post is already being posted or was posted.') }));
      const ts = targetsOf(p.id);
      if (!ts.length) return res.redirect(back(`${P}/${p.id}/edit`, { error: t('Choose at least one platform') }));
      d().prepare("UPDATE social_posts SET status = 'scheduled', publish_at = ?, updated_at = datetime('now') WHERE id = ? AND status IN ('draft', 'scheduled')").run(sqlTime(), p.id);
      await publishPost(p.id);
      res.redirect(back(`${P}/${p.id}`, { ok: getPost(p.id).status === 'done' ? t('Posted.') : t('Posted, with problems: see below.') }));
    } catch (e) { next(e); }
  });
  router.post('/:id(\\d+)/retry', async (req, res, next) => {
    try {
      const t = T(req), p = getPost(req.params.id);
      if (!p) return notFound(req, res);
      const n = d().prepare("UPDATE social_post_targets SET status = 'waiting', tries = 0, next_try_at = NULL, error = '' WHERE post_id = ? AND status = 'failed'").run(p.id).changes;
      if (!n) return res.redirect(back(`${P}/${p.id}`, { error: t('Nothing to try again.') }));
      d().prepare("UPDATE social_posts SET status = 'publishing', updated_at = datetime('now') WHERE id = ?").run(p.id);
      await publishPost(p.id);
      res.redirect(back(`${P}/${p.id}`, { ok: getPost(p.id).status === 'done' ? t('Posted.') : t('Posted, with problems: see below.') }));
    } catch (e) { next(e); }
  });
  router.post('/:id(\\d+)/duplicate', (req, res) => {
    const p = getPost(req.params.id);
    if (!p) return notFound(req, res);
    const can = new Set(connected().map((x) => x.id));
    const id = createPost({ text: p.text, title: p.title, link: p.link, description: p.description, images: p.images, images_tall: p.images_tall, from_source: p.from_source, source_item: p.source_item,
      item_title: p.item_title, source_filters: p.source_filters, status: 'draft', origin: p.origin, created_by: req.user && req.user.id },
      targetsOf(p.id).map((x) => x.platform).filter((x) => can.has(x)));
    res.redirect(back(`${P}/${id}/edit`, { ok: T(req)('A copy as a draft: change it and choose when to post it.') }));
  });
  router.post('/:id(\\d+)/delete', (req, res) => {
    const t = T(req), p = getPost(req.params.id);
    if (!p) return res.redirect(P);
    if (p.status === 'publishing' || targetsOf(p.id).some((x) => x.status === 'publishing')) return res.redirect(back(`${P}/${p.id}`, { error: t('This post is being posted right now; wait a moment.') }));
    d().prepare('DELETE FROM social_posts WHERE id = ?').run(p.id);
    res.redirect(back(P, { ok: editable(p) ? t('Deleted.') : t('Removed from this list; what was posted stays on the platforms.') }));
  });
}

// ---------------------------------------------------------------- the feature
module.exports = {
  id: 'posts', label: 'Posts', order: 30,
  summary: 'Write a post once and put it on the connected platforms, now or at a set time, with a link and images from the media library. New blog posts can be shared automatically.',
  migrations: [{
    id: 'social_posts_001', version: '1.16.0', order: 230,
    description: 'Social media: posts for the connected platforms (now or at a set time, with images from the media library) and sharing new blog posts automatically',
    up(x) {
      x.exec(`
        CREATE TABLE IF NOT EXISTS social_posts (
          id INTEGER PRIMARY KEY, text TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '', images TEXT NOT NULL DEFAULT '[]',
          status TEXT NOT NULL DEFAULT 'draft',            -- draft scheduled publishing done partly failed
          publish_at TEXT,                                 -- UTC
          source TEXT NOT NULL DEFAULT '',                 -- '' or 'blog:<id>' (shared automatically, once)
          origin TEXT NOT NULL DEFAULT '',                 -- the site's address when it was written (for absolute image addresses)
          created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT);
        CREATE INDEX IF NOT EXISTS social_posts_due ON social_posts(status, publish_at);
        CREATE UNIQUE INDEX IF NOT EXISTS social_posts_source ON social_posts(source) WHERE source <> '';
        CREATE TABLE IF NOT EXISTS social_post_targets (
          id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES social_posts(id) ON DELETE CASCADE, platform TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'waiting',          -- waiting publishing done failed
          external_id TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
          tries INTEGER NOT NULL DEFAULT 0, next_try_at TEXT, started_at TEXT, published_at TEXT,
          UNIQUE (post_id, platform));
        CREATE INDEX IF NOT EXISTS social_post_targets_waiting ON social_post_targets(status, next_try_at);`);
    },
  }, {
    id: 'social_posts_002', version: '1.16.0', order: 231,
    description: 'Social media: posts made from a source of a module (a practice question, a product …) with its item, filters and tall images, and the schedule that made them',
    up(x) {
      const has = new Set(x.prepare('PRAGMA table_info(social_posts)').all().map((c) => c.name));
      const add = (col, def) => { if (!has.has(col)) x.exec(`ALTER TABLE social_posts ADD COLUMN ${col} ${def}`); };
      add('from_source', "TEXT NOT NULL DEFAULT ''");        // the source (SOURCES.md) it was made from
      add('source_item', "TEXT NOT NULL DEFAULT ''");        // the item of that source
      add('item_title', "TEXT NOT NULL DEFAULT ''");         // its title, for the history
      add('source_filters', "TEXT NOT NULL DEFAULT '{}'");   // the filters it was made with
      add('images_tall', "TEXT NOT NULL DEFAULT '[]'");      // 9:16 images for platforms with limits.format 'tall'
      add('schedule_id', 'INTEGER');                         // made by a schedule of Automatic
      x.exec('CREATE INDEX IF NOT EXISTS social_posts_from ON social_posts(from_source, source_item)');
      const t = new Set(x.prepare('PRAGMA table_info(social_post_targets)').all().map((c) => c.name));
      if (!t.has('note')) x.exec("ALTER TABLE social_post_targets ADD COLUMN note TEXT NOT NULL DEFAULT ''");
    },
  }],
  screens,
  setup(_ctx, { connect: c = connect } = {}) {
    try { recover(); } catch (e) { console.error('[social] posts:', e.message); }
    events.on('changed', onChanged);
    c.every('posts', 1, tick);
    // tests: a quicker beat than a minute (the platforms are local mocks)
    const ms = +process.env.HEMWEB_SOCIAL_POSTS_TICK_MS;
    if (process.env.NODE_ENV === 'test' && ms > 0) setInterval(() => tick().catch((e) => console.error('[social] posts:', e.message)), ms).unref();
  },
  // for tests and other parts
  _test: { chars, check, fromLocalInput, toLocalInput, readForm, retryable },
  publishPost, tick, recordHistory, createPost, getPost, targetsOf, connected, publishers, check, siteOrigin, rememberOrigin, sqlTime, msOf, when, chars, short, libraryImages, LOCAL, MAX_IMAGES,
};
