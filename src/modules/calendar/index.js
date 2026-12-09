'use strict';
/*
 * Calendar: an agenda for the whole team.
 *  - calendars of your own, team calendars and calendars of other parts of the site (linked: e.g. lessons, projects),
 *    shared with colleagues or roles to read or to change
 *  - events with repeats, all-day events, guests (colleagues and people by email) who answer yes / maybe / no,
 *    reminders as a notification and/or email
 *  - the opening hours (Settings → Opening hours) behind the agenda
 *  - sync: a private subscription address per person (.ics), subscribing to other calendars by address (refreshed),
 *    importing and exporting .ics files, and CalDAV for two-way sync with calendar apps (app passwords)
 * Other modules use it through module.linked (see store.js).
 */
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const config = require('../../core/config');
const S = require('./store');
const T = require('./time');
const RR = require('./rrule');
const ICS = require('./ics');
const DAV = require('./caldav');

const d = () => db.get();
const err = S.err;
let io = null;

// ------------------------------------------------------------------ helpers
function baseUrl(req) {
  const site = db.getSetting('site', {}) || {};
  return (config.SITE_URL || site.public_url || (req ? `${req.protocol}://${req.get('host')}` : `http://localhost:${config.PORT}`)).replace(/\/$/, '');
}
const siteLang = () => ((db.getSetting('site', {}) || {}).language || 'en');
const lang2 = (l) => (String(l || '').toLowerCase().startsWith('nl') ? 'nl' : 'en');
// "Wednesday 9 December 2026, 10:00 – 11:00" in a language and the calendar's time zone
function whenText(ev, lang = siteLang(), tz = S.settings().tz) {
  const loc = lang2(lang) === 'nl' ? 'nl-NL' : 'en-GB';
  if (ev.all_day) {
    const f = new Intl.DateTimeFormat(loc, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const s = new Date(ev.start_at + 'T12:00:00Z'), last = new Date(T.addDays(ev.end_at, -1) + 'T12:00:00Z');
    return ev.end_at > T.addDays(ev.start_at, 1) ? `${f.format(s)} – ${f.format(last)}` : f.format(s);
  }
  const day = new Intl.DateTimeFormat(loc, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: tz });
  const time = new Intl.DateTimeFormat(loc, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz });
  const s = new Date(ev.start_at), e = new Date(ev.end_at);
  const sameDay = T.parts(s, tz).date === T.parts(e, tz).date;
  return sameDay ? `${day.format(s)}, ${time.format(s)} – ${time.format(e)}` : `${day.format(s)}, ${time.format(s)} – ${day.format(e)}, ${time.format(e)}`;
}
const notify = (args) => { try { return require('../notifications').send({ type: 'calendar', perm: 'calendar.use', ...args }); } catch (e) { console.error('[calendar]', e.message); return 0; } };
const mail = () => { try { return require('../mail'); } catch { return null; } };
const userLang = (id) => { const u = d().prepare('SELECT ui_lang FROM users WHERE id = ?').get(id); return (u && u.ui_lang) || siteLang(); };
const evLink = (id) => `#/calendar?event=${id}`;

// the opening hours of the site (or of the shop when the site has none), per day
function hoursSource() {
  const site = db.getSetting('site', {}) || {};
  let local; try { local = require('../shop/local'); } catch { return null; }
  const ok = (h) => h && h.week && (local.hasHours(h) || (h.exceptions || []).length);
  if (ok(site.opening)) return { h: site.opening, local };
  const shop = db.getSetting('shop', {}) || {};
  if (ok(shop.hours)) return { h: shop.hours, local };
  return null;
}
function hoursIn(from, to) {
  const src = hoursSource();
  if (!src) return { configured: false, tz: S.settings().tz, days: [] };
  const days = [];
  for (let dt = from, i = 0; dt <= to && i < 400; dt = T.addDays(dt, 1), i++) {   // both dates included
    const r = src.local.rangesOn(src.h, dt);
    days.push({ date: dt, ranges: r.ranges, closed: !r.ranges.length, note: r.exception ? r.exception.note || '' : '', exception: !!r.exception });
  }
  return { configured: true, tz: T.validTz(src.h.tz) ? src.h.tz : S.settings().tz, days };
}
// the opening hours as events (for subscriptions)
function hoursEvents(fromDate, toDate, lang) {
  const h = hoursIn(fromDate, toDate);
  if (!h.configured) return [];
  const label = lang2(lang) === 'nl' ? 'Open' : 'Open';
  const closed = lang2(lang) === 'nl' ? 'Gesloten' : 'Closed';
  const out = [];
  for (const day of h.days) {
    if (day.closed) { if (day.exception) out.push({ uid: `hours-${day.date}@hemweb`, title: day.note ? `${closed}: ${day.note}` : closed, start_at: day.date, end_at: T.addDays(day.date, 1), all_day: 1, tz: h.tz, busy: 0 }); continue; }
    day.ranges.forEach(([a, b], i) => {
      const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
      const s = T.fromLocal(day.date, toMin(a), h.tz), endDate = toMin(b) <= toMin(a) ? T.addDays(day.date, 1) : day.date;
      out.push({ uid: `hours-${day.date}-${i}@hemweb`, title: day.note ? `${label} (${day.note})` : label, start_at: T.isoUtc(s), end_at: T.isoUtc(T.fromLocal(endDate, toMin(b), h.tz)), all_day: 0, tz: h.tz, busy: 0 });
    });
  }
  return out;
}

// ------------------------------------------------------------------ live updates and messages
const pending = new Map();
function changed(info) {
  const id = info.calendar_id;
  if (!pending.has(id)) {
    pending.set(id, setTimeout(() => {
      pending.delete(id);
      if (!io) return;
      const cal = S.calById(id);
      for (const u of d().prepare('SELECT u.id, u.role_id, r.permissions FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.active = 1').all()) {
        const user = { id: u.id, role_id: u.role_id, permissions: S.json(u.permissions, []) };
        if (cal ? S.accessTo(user, cal) : rbac.can(user, 'calendar.use')) io.to('user:' + u.id).emit('calendar:changed', { calendar_id: id });
      }
    }, 250));
    pending.get(id).unref?.();
  }
  // what the guests hear about
  try {
    if (info.action === 'update' && info.before && info.after && (info.before.start_at !== info.after.start_at || info.before.end_at !== info.after.end_at || info.before.location !== info.after.location)) {
      const by = info.user;
      for (const a of S.attendeesOf(info.after.id)) {
        if (a.user_id && (!by || a.user_id !== by.id)) notify({ users: [a.user_id], title: '{} moved {}', args: [by ? by.name : 'Someone', info.after.title], body: whenText(info.after, userLang(a.user_id)), link: evLink(info.after.id) });
        else if (!a.user_id && a.email && S.settings().invite_mail) sendInvite(info.after, a, by, true);
      }
    }
    if (info.action === 'delete' && info.before && info.attendees) {
      for (const a of info.attendees) if (a.user_id && (!info.user || a.user_id !== info.user.id)) notify({ users: [a.user_id], title: '{} cancelled {}', args: [info.user ? info.user.name : 'Someone', info.before.title], body: whenText(info.before, userLang(a.user_id)), link: '#/calendar' });
    }
  } catch (e) { console.error('[calendar]', e.message); }
}
// a new guest: colleagues get a notification (and an email), people outside an invitation with the event attached
function invited(evId, added, by) {
  const ev = S.evRow(evId);
  if (!ev || ev.deleted) return;
  for (const a of added) {
    if (a.user_id) {
      notify({ users: [a.user_id], title: '{} invited you to {}', args: [by ? by.name : 'Someone', ev.title], body: whenText(ev, userLang(a.user_id)), link: evLink(ev.id) });
      const u = S.userById(a.user_id);
      if (u && S.settings().invite_mail) sendInvite(ev, { user_id: u.id, email: u.email, name: u.name }, by, false);
    } else if (S.settings().invite_mail) sendInvite(ev, a, by, false);
  }
}
function sendInvite(ev, a, by, update) {
  const m = mail();
  if (!m || !a.email) return;
  const lang = a.user_id ? userLang(a.user_id) : siteLang();
  const org = by || (ev.organizer_id ? S.userById(ev.organizer_id) : null);
  const ics = ICS.calendar([{ ev: { ...ev, exdates: S.exOf(ev), organizer: org ? { name: org.name, email: org.email } : null, attendees: S.attendeesOf(ev.id) } }], { method: 'REQUEST' });
  m.send('calendar_invite', a.email, {
    guest: { name: a.name || a.email, email: a.email }, organizer: { name: org ? org.name : '', email: org ? org.email : '' },
    event: { title: ev.title, when: whenText(ev, lang), location: ev.location, description: ev.description, repeats: RR.describe(ev.rrule, lang), url: a.user_id ? `${baseUrl()}/admin/${evLink(ev.id)}` : (ev.url || '') },
  }, { icalEvent: { method: 'REQUEST', filename: 'invite.ics', content: ics }, replyTo: org ? org.email : undefined }).catch((e) => console.warn('[calendar] invite mail:', e.message));
}

// ------------------------------------------------------------------ reminders
let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const now = Date.now();
    const rows = d().prepare(`SELECT r.id AS rid, r.minutes, r.method, r.user_id AS ruser, e.* FROM cal_reminders r JOIN cal_events e ON e.id = r.event_id
      WHERE e.deleted = 0 AND e.status <> 'cancelled' AND e.t0 < ? AND (e.t1 IS NULL OR e.t1 > ?)`).all(now + (40320 + 15) * 60e3, now - 1500 * 60e3);
    for (const r of rows) {
      const lead = r.minutes * 60e3;
      const lo = now + lead - 10 * 60e3, hi = now + lead + 1;
      const children = d().prepare('SELECT * FROM cal_events WHERE parent_id = ? AND deleted = 0').all(r.id);
      const occ = RR.expand({ ...r, exdates: [...S.exOf(r), ...children.map((c) => c.recurrence_id)] }, lo - 864e5 * 400, hi, { limit: 100000 })
        .map((o) => ({ key: o.key, start: o.start, ev: r }))
        .concat(children.map((c) => ({ key: c.recurrence_id, start: c.start_at, ev: { ...c, id: r.id } })))
        .filter((o) => { const t = T.ms(o.start, r.tz); return t >= lo && t < hi; });
      if (!occ.length) continue;
      const user = S.userById(r.ruser);
      if (!user || !user.active || !S.eventAccess(user, r).see) continue;
      for (const o of occ) {
        const fresh = d().prepare('INSERT OR IGNORE INTO cal_reminders_sent (reminder_id, occ) VALUES (?,?)').run(r.rid, o.key);
        if (!fresh.changes) continue;
        const ev = { ...o.ev, start_at: o.start, end_at: o.ev === r ? RR.expand({ ...r, exdates: [] }, T.ms(o.start, r.tz) - 1, T.ms(o.start, r.tz) + 1)[0]?.end || r.end_at : o.ev.end_at };
        const lang = userLang(user.id);
        const when = whenText(ev, lang);
        if (r.method !== 'email') notify({ users: [user.id], title: 'Reminder: {}', args: [ev.title], body: [when, ev.location].filter(Boolean).join(' · '), link: evLink(r.id) });
        if (r.method !== 'notify' && mail()) mail().send('calendar_reminder', user.email, { user: { name: user.name, email: user.email }, event: { title: ev.title, when, location: ev.location || '', description: ev.description || '', url: `${baseUrl()}/admin/${evLink(r.id)}` } }).catch((e) => console.warn('[calendar] reminder mail:', e.message));
      }
    }
  } catch (e) { console.error('[calendar] reminders:', e.message); }
  finally { ticking = false; }
}

// ------------------------------------------------------------------ subscriptions to other calendars (by address)
const PRIVATE4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^22[4-9]\./, /^2[3-5]\d\./];
function isPrivate(ip) {
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);   // IPv4 written as IPv6
  if (m) ip = m[1];
  return net.isIPv4(ip) ? PRIVATE4.some((r) => r.test(ip)) : /^(::1?$|f[cd]|fe[89ab])/i.test(ip);
}
async function fetchIcs(url, { max = 5e6 } = {}) {
  let u = String(url || '').trim().replace(/^webcals?:\/\//i, 'https://');
  for (let hop = 0; hop < 4; hop++) {
    let p; try { p = new URL(u); } catch { throw err(400, 'That is not a web address'); }
    if (!/^https?:$/.test(p.protocol)) throw err(400, 'Use an address that starts with https:// or webcal://');
    const allowLocal = process.env.NODE_ENV === 'test' && process.env.HEMWEB_CAL_ALLOW_LOCAL === '1';
    const addrs = net.isIP(p.hostname.replace(/^\[|\]$/g, '')) ? [p.hostname.replace(/^\[|\]$/g, '')] : (await dns.lookup(p.hostname, { all: true }).catch(() => [])).map((a) => a.address);
    if (!addrs.length) throw err(400, 'That address can’t be found');
    if (!allowLocal && addrs.some(isPrivate)) throw err(400, 'Calendars on a private network can’t be subscribed to');
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
    let res;
    try { res = await fetch(p.href, { redirect: 'manual', signal: ctl.signal, headers: { Accept: 'text/calendar, */*;q=0.5', 'User-Agent': `HemWeb-XMS-Calendar/${config.CMS_VERSION}` } }); }
    catch (e) { clearTimeout(t); throw err(502, `The calendar could not be fetched (${e.name === 'AbortError' ? 'it took too long' : e.cause?.code || e.message})`); }
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.get('location')) { clearTimeout(t); u = new URL(res.headers.get('location'), p.href).href; continue; }
    if (!res.ok) { clearTimeout(t); throw err(502, `The calendar could not be fetched (HTTP ${res.status})`); }
    const reader = res.body.getReader(); const chunks = []; let size = 0;
    try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > max) { ctl.abort(); throw err(413, 'The calendar is too large (5 MB at most)'); } chunks.push(value); } }
    finally { clearTimeout(t); }
    const text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
    if (!/BEGIN:VCALENDAR/i.test(text)) throw err(400, 'That address doesn’t give a calendar (.ics)');
    return text;
  }
  throw err(400, 'The calendar address redirects too often');
}
// the events of a calendar file written into a calendar: same UID → updated, missing → removed (subscriptions only)
function writeIcs(cal, text, { replace = false, user = null } = {}) {
  const parsed = ICS.parse(text, { tz: S.settings().tz });
  const res = { added: 0, changed: 0, removed: 0 };
  d().transaction(() => {
    const seen = new Set();
    const masters = parsed.events.filter((e) => !e.recurrence_id);
    for (const m of masters) {
      if (!m.uid) m.uid = crypto.createHash('sha1').update(`${m.title}|${m.start_at}|${m.end_at}`).digest('hex') + '@import';
      if (seen.has(m.uid)) continue;
      seen.add(m.uid);
      const f = S.cleanEvent({ title: m.title, description: m.description, location: m.location, start: m.start_at, end: m.end_at, all_day: m.all_day, tz: m.tz, rrule: m.rrule, exdates: m.exdates, status: m.status, busy: m.busy, private: m.private, url: m.url, color: m.color }, {});
      const cur = d().prepare('SELECT * FROM cal_events WHERE calendar_id = ? AND uid = ? AND parent_id IS NULL').get(cal.id, m.uid);
      let ev;
      if (cur) {
        const same = !cur.deleted && ['title', 'description', 'location', 'start_at', 'end_at', 'all_day', 'tz', 'rrule', 'status', 'url'].every((k) => String(cur[k]) === String(f[k])) && cur.exdates === JSON.stringify(f.exdates);
        if (same && !parsed.events.some((o) => o.recurrence_id && o.uid === m.uid)) continue;
        ev = S.writeEvent(cur, f, user && user.id); res.changed++;
      } else { ev = S.insertEvent(cal.id, f, { uid: m.uid, user_id: user && user.id, organizer_id: user && user.id }); res.added++; }
      d().prepare('DELETE FROM cal_events WHERE parent_id = ?').run(ev.id);
      for (const o of parsed.events.filter((x) => x.recurrence_id && x.uid === m.uid).slice(0, 500)) {
        const g = S.cleanEvent({ title: o.title, description: o.description, location: o.location, start: o.start_at, end: o.end_at, all_day: o.all_day, tz: o.tz, status: o.status, url: o.url, rrule: '' }, {});
        S.insertEvent(cal.id, { ...g, parent: true }, { uid: m.uid, parent_id: ev.id, recurrence_id: o.recurrence_id });
      }
    }
    if (replace) {
      for (const e of d().prepare('SELECT * FROM cal_events WHERE calendar_id = ? AND parent_id IS NULL AND deleted = 0').all(cal.id)) if (!seen.has(e.uid)) { S.removeEvent(e); res.removed++; }
    }
  })();
  return res;
}
async function refresh(cal) {
  try {
    const text = await fetchIcs(cal.url);
    const r = writeIcs(cal, text, { replace: true });
    d().prepare("UPDATE cal_calendars SET refreshed_at = datetime('now'), refresh_error = '' WHERE id = ?").run(cal.id);
    if (r.added || r.changed || r.removed) changed({ calendar_id: cal.id });
    return r;
  } catch (e) {
    d().prepare("UPDATE cal_calendars SET refreshed_at = datetime('now'), refresh_error = ? WHERE id = ?").run(String(e.message).slice(0, 300), cal.id);
    throw e;
  }
}
let refreshing = false;
async function refreshDue() {
  if (refreshing) return;
  refreshing = true;
  try {
    const due = d().prepare("SELECT * FROM cal_calendars WHERE kind = 'subscription' AND url <> '' AND (refreshed_at IS NULL OR refreshed_at < datetime('now', '-' || refresh_minutes || ' minutes'))").all();
    for (const c of due) await refresh(c).catch(() => {});
  } finally { refreshing = false; }
}

// ------------------------------------------------------------------ the module
const evOut = (user, ev) => S.eventDetail(user, ev);
const tokenHash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const davUrl = (req) => `${baseUrl(req)}/dav/`;

const SAMPLE = { guest: { name: 'Sanne de Vries', email: 'sanne@example.com' }, organizer: { name: 'Mark', email: 'mark@example.com' }, user: { name: 'Mark', email: 'mark@example.com' },
  event: { title: 'Team meeting', when: 'Wednesday 9 December 2026, 10:00 – 11:00', location: 'Oude Delft 10, Delft', description: 'Planning for January.', repeats: 'Every week on Wednesday', url: 'https://example.com/admin/#/calendar' } };
const header = { type: 'header', data: { title: '{{site.name}}', bg: '#17191E' } };
const footer = { type: 'footer', data: { text: '{{site.name}} · {{site.address}}\n{{site.email}}' } };
const TEMPLATES = [
  { key: 'calendar_invite', name: 'Calendar invitation', description: 'Sent to a guest (a colleague or someone by email) who is invited to an event, and again when the event moves. The event is attached, so mail programs offer to add it to the calendar.',
    subject: 'Invitation: {{event.title}}', preheader: '{{event.when}}',
    variables: ['guest.name', 'guest.email', 'organizer.name', 'organizer.email', 'event.title', 'event.when', 'event.location', 'event.description', 'event.repeats', 'event.url'],
    sample: SAMPLE,
    blocks: [header, { type: 'heading', data: { text: '{{event.title}}' } },
      { type: 'text', data: { html: '<p>Hello {{guest.name}},</p><p>{{organizer.name}} invites you to this event.</p><p><strong>When:</strong> {{event.when}}<br><strong>Where:</strong> {{event.location}}<br>{{event.repeats}}</p><p>{{event.description}}</p>' } },
      { type: 'button', data: { button: { label: 'Open the event', url: '{{event.url}}' } } }, footer] },
  { key: 'calendar_reminder', name: 'Calendar reminder', description: 'Sent to someone who asked for a reminder by email before an event.',
    subject: 'Reminder: {{event.title}}', preheader: '{{event.when}}',
    variables: ['user.name', 'user.email', 'event.title', 'event.when', 'event.location', 'event.description', 'event.url'],
    sample: SAMPLE,
    blocks: [header, { type: 'heading', data: { text: 'Reminder: {{event.title}}' } },
      { type: 'text', data: { html: '<p>Hello {{user.name}},</p><p><strong>When:</strong> {{event.when}}<br><strong>Where:</strong> {{event.location}}</p><p>{{event.description}}</p>' } },
      { type: 'button', data: { button: { label: 'Open the agenda', url: '{{event.url}}' } } }, footer] },
];

module.exports = {
  id: 'calendar', name: 'Calendar', version: '1.15.0',
  description: 'An agenda for the team: calendars to share, events with repeats, guests and reminders, the opening hours behind the agenda, subscriptions (.ics) and two-way sync with calendar apps (CalDAV).',
  permissions: { 'calendar.use': 'Use the calendar (own calendar, team calendars, invitations)', 'calendar.manage': 'Manage team calendars, the site’s subscriptions and calendar settings' },
  admin: [{ id: 'calendar', label: 'Calendar', icon: 'calendar', perm: 'calendar.use', order: 8 }],
  linked: S.linked,
  store: S, ics: ICS, rrule: RR, time: T, whenText, hoursIn, _isPrivate: isPrivate,
  migrations: [{
    id: 'calendar_001', version: '1.15.0', order: 50, description: 'Calendar: calendars, events, guests, reminders, subscriptions and app passwords',
    up(db1) {
      db1.exec(`
        CREATE TABLE cal_calendars (
          id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#E10600', description TEXT NOT NULL DEFAULT '',
          owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL DEFAULT 'personal',
          source TEXT NOT NULL DEFAULT '', source_key TEXT NOT NULL DEFAULT '', perm_read TEXT NOT NULL DEFAULT '', perm_write TEXT NOT NULL DEFAULT '',
          url TEXT NOT NULL DEFAULT '', refresh_minutes INTEGER NOT NULL DEFAULT 60, refreshed_at TEXT, refresh_error TEXT NOT NULL DEFAULT '',
          rev INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE UNIQUE INDEX cal_calendars_source ON cal_calendars(source, source_key) WHERE source <> '';
        CREATE TABLE cal_shares (
          id INTEGER PRIMARY KEY, calendar_id INTEGER NOT NULL REFERENCES cal_calendars(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, role_id INTEGER REFERENCES roles(id) ON DELETE CASCADE, access TEXT NOT NULL DEFAULT 'read');
        CREATE UNIQUE INDEX cal_shares_who ON cal_shares(calendar_id, IFNULL(user_id, 0), IFNULL(role_id, 0));
        CREATE TABLE cal_prefs (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, calendar_id INTEGER NOT NULL REFERENCES cal_calendars(id) ON DELETE CASCADE,
          hidden INTEGER NOT NULL DEFAULT 0, color TEXT NOT NULL DEFAULT '', PRIMARY KEY (user_id, calendar_id));
        CREATE TABLE cal_events (
          id INTEGER PRIMARY KEY, calendar_id INTEGER NOT NULL REFERENCES cal_calendars(id) ON DELETE CASCADE, uid TEXT NOT NULL, href TEXT NOT NULL DEFAULT '',
          parent_id INTEGER REFERENCES cal_events(id) ON DELETE CASCADE, recurrence_id TEXT,
          title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '',
          start_at TEXT NOT NULL, end_at TEXT NOT NULL, all_day INTEGER NOT NULL DEFAULT 0, tz TEXT NOT NULL DEFAULT 'UTC',
          rrule TEXT NOT NULL DEFAULT '', exdates TEXT NOT NULL DEFAULT '[]', t0 INTEGER NOT NULL, t1 INTEGER,
          color TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'confirmed', busy INTEGER NOT NULL DEFAULT 1, private INTEGER NOT NULL DEFAULT 0,
          url TEXT NOT NULL DEFAULT '', link_label TEXT NOT NULL DEFAULT '', ref TEXT NOT NULL DEFAULT '', meta TEXT NOT NULL DEFAULT '{}',
          organizer_id INTEGER REFERENCES users(id) ON DELETE SET NULL, created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          seq INTEGER NOT NULL DEFAULT 0, etag TEXT NOT NULL DEFAULT '', rev INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE UNIQUE INDEX cal_events_uid ON cal_events(calendar_id, uid) WHERE parent_id IS NULL;
        CREATE INDEX cal_events_span ON cal_events(calendar_id, t0, t1);
        CREATE INDEX cal_events_parent ON cal_events(parent_id) WHERE parent_id IS NOT NULL;
        CREATE INDEX cal_events_ref ON cal_events(ref) WHERE ref <> '';
        CREATE INDEX cal_events_rev ON cal_events(calendar_id, rev);
        CREATE TABLE cal_attendees (
          id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES cal_events(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          email TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'needs-action');
        CREATE INDEX cal_attendees_event ON cal_attendees(event_id);
        CREATE INDEX cal_attendees_user ON cal_attendees(user_id) WHERE user_id IS NOT NULL;
        CREATE TABLE cal_reminders (
          id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES cal_events(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          minutes INTEGER NOT NULL DEFAULT 15, method TEXT NOT NULL DEFAULT 'notify');
        CREATE INDEX cal_reminders_event ON cal_reminders(event_id);
        CREATE TABLE cal_reminders_sent (reminder_id INTEGER NOT NULL, occ TEXT NOT NULL, sent_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (reminder_id, occ));
        CREATE TABLE cal_feeds (
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL DEFAULT '', token_hash TEXT NOT NULL UNIQUE,
          calendars TEXT NOT NULL DEFAULT '[]', hours INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), last_used_at TEXT);
        CREATE TABLE cal_app_passwords (
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL DEFAULT '', hash TEXT NOT NULL UNIQUE, hint TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')), last_used_at TEXT);
      `);
      // everyone on the team gets the calendar: each role that isn't already allowed everything
      for (const r of db1.prepare('SELECT id, permissions FROM roles').all()) {
        const p = S.json(r.permissions, []);
        if (p.includes('*') || p.includes('calendar.use') || p.includes('calendar.*')) continue;
        db1.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify([...p, 'calendar.use']), r.id);
      }
      if (db1.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'mail_templates'").get()) for (const t of TEMPLATES) require('../mail').addTemplate(db1, t);
    },
  }],

  dashboard(req) {
    if (!rbac.can(req.user, 'calendar.use')) return null;
    const tz = S.settings().tz;
    const today = T.parts(new Date(), tz).date;
    const list = S.occurrences(req.user, T.fromLocal(today, 0, tz).toISOString(), T.fromLocal(T.addDays(today, 1), 0, tz).toISOString(), { max: 8 });
    const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz });
    return { cards: [{ title: 'Today in the calendar', link: { label: 'Calendar', href: '#/calendar' }, action: { label: 'New event', href: '#/calendar?new=1', icon: 'plus' },
      empty: 'Nothing planned today.', rows: list.map((o) => ({ title: o.title, meta: o.all_day ? 'All day' : `${time.format(new Date(o.start))} – ${time.format(new Date(o.end))}`, href: evLink(o.id) })) }] };
  },

  setup(ctx) {
    io = ctx.io;
    const { api, app } = ctx;
    S.setOnChange(changed);
    S.setOnInvite(invited);
    const use = rbac.requirePerm('calendar.use');
    const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => { if (!e.status || e.status >= 500) console.error('[calendar]', e); res.status(e.status && e.status < 600 ? e.status : 500).json({ error: e.status && e.status < 500 ? e.message : 'Something went wrong' }); });
    const evParam = (req) => { const ev = S.evRow(+req.params.id); if (!ev || ev.deleted) throw err(404, 'Event not found'); return ev; };
    const calParam = (req) => { const c = S.calById(+req.params.id); if (!c || !S.accessTo(req.user, c)) throw err(404, 'Calendar not found'); return c; };

    // --- timers: reminders every minute, subscriptions every five, clean-up daily
    const tickMs = process.env.NODE_ENV === 'test' && +process.env.HEMWEB_CAL_TICK_MS ? +process.env.HEMWEB_CAL_TICK_MS : 60e3;
    setTimeout(tick, Math.min(tickMs, 20e3)).unref(); setInterval(tick, tickMs).unref();
    setTimeout(() => refreshDue().catch(() => {}), 30e3).unref(); setInterval(() => refreshDue().catch(() => {}), 5 * 60e3).unref();
    setTimeout(S.prune, 60e3).unref(); setInterval(S.prune, 24 * 3600e3).unref();

    // --- the calendar screen
    api.get('/calendar/boot', use, wrap((req, res) => {
      const st = S.settings();
      res.json({
        settings: st, me: { id: req.user.id, name: req.user.name, email: req.user.email }, manage: rbac.can(req.user, 'calendar.manage'),
        calendars: S.calendarsFor(req.user), people: S.colleagues(), roles: d().prepare('SELECT id, name FROM roles ORDER BY name').all(),
        hours: !!hoursSource(), dav: davUrl(req), colors: S.COLORS,
      });
    }));
    api.get('/calendar/events', use, wrap((req, res) => {
      const cals = req.query.calendars ? String(req.query.calendars).split(',').map(Number).filter(Number.isInteger) : null;
      res.json({ events: S.occurrences(req.user, String(req.query.from || ''), String(req.query.to || ''), { calendars: cals }) });
    }));
    api.get('/calendar/search', use, wrap((req, res) => {
      const q = String(req.query.q || '').trim().slice(0, 100);
      if (q.length < 2) return res.json({ events: [] });
      const like = `%${q.replace(/[%_\\]/g, (c) => '\\' + c)}%`;
      const ids = new Set(S.calendarsFor(req.user).map((c) => c.id));
      const rows = d().prepare("SELECT * FROM cal_events WHERE deleted = 0 AND parent_id IS NULL AND (title LIKE ? ESCAPE '\\' OR location LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\') ORDER BY t0 DESC LIMIT 200").all(like, like, like)
        .filter((e) => ids.has(e.calendar_id) && !(e.private && !S.eventAccess(req.user, e).write && e.organizer_id !== req.user.id)).slice(0, 50);
      res.json({ events: rows.map((e) => ({ id: e.id, calendar_id: e.calendar_id, title: e.title, location: e.location, start: e.start_at, end: e.end_at, all_day: !!e.all_day, recurring: !!e.rrule })) });
    }));
    api.get('/calendar/hours', use, wrap((req, res) => {
      const from = String(req.query.from || ''), to = String(req.query.to || '');
      if (!T.DATE.test(from) || !T.DATE.test(to) || to < from) throw err(400, 'Give a range of dates (from, to)');
      res.json(hoursIn(from, to));
    }));
    api.get('/calendar/events/:id', use, wrap((req, res) => res.json({ event: evOut(req.user, evParam(req)) })));
    api.post('/calendar/events', use, wrap(async (req, res) => {
      const ev = await S.createEvent(req.user, req.body || {});
      res.status(201).json({ event: evOut(req.user, ev) });
    }));
    api.put('/calendar/events/:id', use, wrap(async (req, res) => {
      const ev = await S.updateEvent(req.user, evParam(req), req.body || {}, { scope: String(req.query.scope || 'all'), occ: req.query.occ ? String(req.query.occ) : null });
      res.json({ event: evOut(req.user, ev) });
    }));
    api.delete('/calendar/events/:id', use, wrap(async (req, res) => {
      await S.deleteEvent(req.user, evParam(req), { scope: String(req.query.scope || 'all'), occ: req.query.occ ? String(req.query.occ) : null });
      res.json({ ok: true });
    }));
    api.post('/calendar/events/:id/rsvp', use, wrap((req, res) => {
      const root = S.rsvp(req.user, evParam(req), String((req.body || {}).status || ''));
      const st = req.body.status;
      if (root.organizer_id && root.organizer_id !== req.user.id) notify({ users: [root.organizer_id], title: st === 'accepted' ? '{} accepted {}' : st === 'declined' ? '{} declined {}' : '{} might come to {}', args: [req.user.name || req.user.email, root.title], link: evLink(root.id) });
      changed({ calendar_id: root.calendar_id });
      res.json({ event: evOut(req.user, root) });
    }));
    api.put('/calendar/events/:id/reminders', use, wrap((req, res) => {
      const ev = evParam(req);
      if (!S.eventAccess(req.user, ev).see) throw err(404, 'Event not found');
      const root = ev.parent_id ? S.evRow(ev.parent_id) : ev;
      res.json({ reminders: S.setReminders(root, req.user, (req.body || {}).reminders) });
    }));

    // --- calendars
    api.post('/calendar/calendars', use, wrap((req, res) => {
      const c = S.createCalendar(req.user, req.body || {});
      changed({ calendar_id: c.id });
      res.status(201).json({ calendar: S.calView(c, S.accessTo(req.user, c), null, req.user) });
    }));
    api.put('/calendar/calendars/:id', use, wrap((req, res) => {
      const c = calParam(req);
      const before = new Set(S.sharesOf(c.id).filter((s) => s.user_id).map((s) => s.user_id));
      const out = S.updateCalendar(req.user, c, req.body || {});
      for (const s of S.sharesOf(c.id)) if (s.user_id && !before.has(s.user_id)) notify({ users: [s.user_id], title: '{} shared the calendar {} with you', args: [req.user.name || req.user.email, out.name], link: '#/calendar' });
      changed({ calendar_id: c.id });
      const pref = d().prepare('SELECT * FROM cal_prefs WHERE user_id = ? AND calendar_id = ?').get(req.user.id, c.id);
      res.json({ calendar: S.calView(out, S.accessTo(req.user, out), pref, req.user) });
    }));
    api.delete('/calendar/calendars/:id', use, wrap((req, res) => { const c = calParam(req); S.deleteCalendar(req.user, c); changed({ calendar_id: c.id }); res.json({ ok: true }); }));
    api.get('/calendar/calendars/:id/export.ics', use, wrap((req, res) => {
      const c = calParam(req), access = S.accessTo(req.user, c);
      const rows = d().prepare('SELECT * FROM cal_events WHERE calendar_id = ? AND parent_id IS NULL AND deleted = 0').all(c.id);
      res.set('Content-Disposition', `attachment; filename="${c.name.replace(/[^\w.-]+/g, '-').replace(/^-|-$/g, '') || 'calendar'}.ics"`).type('text/calendar; charset=utf-8')
        .send(ICS.calendar(rows.map((e) => DAV.itemOf(req.user, c, e, access)), { name: c.name, color: c.color }));
    }));
    // import a file into a calendar you may change
    api.post('/calendar/calendars/:id/import', use, wrap((req, res) => {
      const c = calParam(req);
      if (!S.canWriteEvents(S.accessTo(req.user, c), c) || c.kind === 'linked') throw err(403, 'You can’t add events to this calendar');
      const text = String((req.body || {}).ics || '');
      if (!/BEGIN:VCALENDAR/i.test(text)) throw err(400, 'Choose a calendar file (.ics)');
      const r = writeIcs(c, text, { user: req.user });
      changed({ calendar_id: c.id });
      res.json(r);
    }));
    // subscribe to a calendar by its address (read-only, refreshed every hour)
    api.post('/calendar/subscriptions', use, wrap(async (req, res) => {
      const b = req.body || {};
      const team = !!b.team;
      if (team && !rbac.can(req.user, 'calendar.manage')) throw err(403, 'Only calendar managers can subscribe the whole team');
      const text = await fetchIcs(b.url);
      const parsed = ICS.parse(text);
      const url = String(b.url).trim().replace(/^webcals?:\/\//i, 'https://').slice(0, 1000);
      const r = d().prepare("INSERT INTO cal_calendars (uid, name, color, owner_id, kind, url, refresh_minutes, refreshed_at) VALUES (?,?,?,?, 'subscription', ?, ?, datetime('now'))")
        .run(crypto.randomUUID(), String(b.name || parsed.name || new URL(url).hostname).trim().slice(0, 100), /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : (/^#[0-9a-f]{6}$/i.test(parsed.color.slice(0, 7)) ? parsed.color.slice(0, 7) : '#57606A'), team ? null : req.user.id, url, Math.max(15, Math.min(1440, +b.refresh_minutes || 60)));
      const c = S.calById(r.lastInsertRowid);
      const w = writeIcs(c, text, { replace: true });
      changed({ calendar_id: c.id });
      res.status(201).json({ calendar: S.calView(c, S.accessTo(req.user, c), null, req.user), ...w });
    }));
    api.post('/calendar/calendars/:id/refresh', use, wrap(async (req, res) => {
      const c = calParam(req);
      if (c.kind !== 'subscription') throw err(400, 'Only subscriptions are refreshed');
      res.json(await refresh(c));
    }));

    // --- sync: subscription addresses and app passwords (each person their own)
    api.get('/calendar/sync', use, wrap((req, res) => {
      res.json({
        dav: davUrl(req), username: req.user.email,
        feeds: d().prepare('SELECT id, name, calendars, hours, created_at, last_used_at FROM cal_feeds WHERE user_id = ? ORDER BY id').all(req.user.id).map((f) => ({ ...f, calendars: S.json(f.calendars, []), hours: !!f.hours })),
        passwords: d().prepare('SELECT id, name, hint, created_at, last_used_at FROM cal_app_passwords WHERE user_id = ? ORDER BY id').all(req.user.id),
      });
    }));
    api.post('/calendar/feeds', use, wrap((req, res) => {
      const b = req.body || {};
      if (d().prepare('SELECT COUNT(*) n FROM cal_feeds WHERE user_id = ?').get(req.user.id).n >= 20) throw err(400, 'You have 20 subscription addresses; remove one first');
      const mine = new Set(S.calendarsFor(req.user).map((c) => c.id));
      const cals = (Array.isArray(b.calendars) ? b.calendars : []).map(Number).filter((id) => mine.has(id));
      if (!cals.length && !b.hours) throw err(400, 'Choose at least one calendar');
      const token = crypto.randomBytes(24).toString('base64url');
      d().prepare('INSERT INTO cal_feeds (user_id, name, token_hash, calendars, hours) VALUES (?,?,?,?,?)').run(req.user.id, String(b.name || 'Subscription').slice(0, 80), tokenHash(token), JSON.stringify(cals), b.hours ? 1 : 0);
      res.status(201).json({ url: `${baseUrl(req)}/calendar/feed/${token}.ics`, webcal: `${baseUrl(req).replace(/^https?:/, 'webcal:')}/calendar/feed/${token}.ics` });
    }));
    api.delete('/calendar/feeds/:id', use, wrap((req, res) => { d().prepare('DELETE FROM cal_feeds WHERE id = ? AND user_id = ?').run(+req.params.id, req.user.id); res.json({ ok: true }); }));
    api.post('/calendar/app-passwords', use, wrap((req, res) => {
      if (d().prepare('SELECT COUNT(*) n FROM cal_app_passwords WHERE user_id = ?').get(req.user.id).n >= 20) throw err(400, 'You have 20 app passwords; remove one first');
      const p = DAV.newAppPassword(req.user.id, (req.body || {}).name);
      require('../../core/security').audit('caldav_password_created', { userId: req.user.id, email: req.user.email, ip: req.ip, ua: req.get('user-agent') });
      res.status(201).json({ id: p.id, password: p.password, username: req.user.email, dav: davUrl(req) });
    }));
    api.delete('/calendar/app-passwords/:id', use, wrap((req, res) => { d().prepare('DELETE FROM cal_app_passwords WHERE id = ? AND user_id = ?').run(+req.params.id, req.user.id); res.json({ ok: true }); }));

    // --- settings (calendar managers)
    api.put('/calendar/settings', rbac.requirePerm('calendar.manage'), wrap((req, res) => {
      const b = req.body || {}, cur = db.getSetting('calendar', {}) || {};
      const next = { ...cur };
      if (b.tz !== undefined) { if (!T.validTz(b.tz)) throw err(400, 'Unknown time zone'); next.tz = b.tz; }
      if (b.week_start !== undefined) next.week_start = +b.week_start === 0 ? 0 : 1;
      if (b.day_start !== undefined) next.day_start = Math.max(0, Math.min(12, parseInt(b.day_start, 10) || 0));
      if (b.day_end !== undefined) next.day_end = Math.max(13, Math.min(24, parseInt(b.day_end, 10) || 24));
      if (b.default_reminder !== undefined) next.default_reminder = b.default_reminder === null || b.default_reminder === '' ? -1 : Math.max(-1, Math.min(40320, parseInt(b.default_reminder, 10)));
      if (b.invite_mail !== undefined) next.invite_mail = !!b.invite_mail;
      db.setSetting('calendar', next);
      res.json({ settings: S.settings() });
    }));

    // --- public: a person's private subscription address
    app.get(/^\/calendar\/feed\/([A-Za-z0-9_-]{20,64})(?:\.ics)?$/, (req, res) => {
      const f = d().prepare('SELECT * FROM cal_feeds WHERE token_hash = ?').get(tokenHash(req.params[0]));
      const user = f && S.userById(f.user_id);
      if (!f || !user || !user.active || !rbac.can(user, 'calendar.use')) return res.status(404).type('text/plain').send('Not found');
      d().prepare("UPDATE cal_feeds SET last_used_at = datetime('now') WHERE id = ? AND (last_used_at IS NULL OR last_used_at < datetime('now', '-10 minutes'))").run(f.id);
      const items = [];
      const since = Date.now() - 180 * 864e5;
      const names = [];
      for (const id of S.json(f.calendars, [])) {
        const c = S.calById(id), access = c && S.accessTo(user, c);
        if (!access) continue;
        names.push(c.name);
        for (const e of d().prepare('SELECT * FROM cal_events WHERE calendar_id = ? AND parent_id IS NULL AND deleted = 0 AND (t1 IS NULL OR t1 > ?)').all(c.id, since)) {
          const it = DAV.itemOf(user, c, e, access);
          if (!e.color) it.ev.color = c.color;
          items.push(it);
        }
      }
      // events the person is invited to (and didn't decline) in calendars they don't see
      const ids = new Set(items.map((it) => it.ev.id));
      for (const e of d().prepare("SELECT e.* FROM cal_events e JOIN cal_attendees a ON a.event_id = e.id WHERE a.user_id = ? AND a.status <> 'declined' AND e.deleted = 0 AND e.parent_id IS NULL AND (e.t1 IS NULL OR e.t1 > ?)").all(user.id, since)) {
        if (ids.has(e.id)) continue;
        const c = S.calById(e.calendar_id);
        if (c) items.push(DAV.itemOf(user, c, e, 'invited'));
      }
      if (f.hours) {
        const tz = S.settings().tz, today = T.parts(new Date(), tz).date;
        for (const ev of hoursEvents(T.addDays(today, -14), T.addDays(today, 119), siteLang())) items.push({ ev });
      }
      res.set({ 'Cache-Control': 'private, max-age=300', 'X-Robots-Tag': 'noindex' }).type('text/calendar; charset=utf-8')
        .send(ICS.calendar(items, { name: f.name || names.join(', '), refresh: 'PT1H' }));
    });

    // --- CalDAV
    app.get('/.well-known/caldav', (_req, res) => res.redirect(301, '/dav/'));
    app.all('/.well-known/caldav', (_req, res) => res.redirect(301, '/dav/'));
    app.use('/dav', DAV.router());
  },
};
