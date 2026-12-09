'use strict';
// The calendar's data: calendars and who may see or change them, events (repeating ones too), invitations, reminders.
// Every change goes through here, whether it comes from the admin, CalDAV, an import or another module.
const crypto = require('crypto');
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const T = require('./time');
const RR = require('./rrule');

const d = () => db.get();
const err = (status, message) => Object.assign(new Error(message), { status });
const json = (s, f) => { try { const v = JSON.parse(s); return v == null ? f : v; } catch { return f; } };
const COLORS = ['#E10600', '#1F6FEB', '#2DA44E', '#BF8700', '#8250DF', '#D4237A', '#0E8A8A', '#57606A'];
const COLOR = /^#[0-9a-f]{6}$/i;
const STATUSES = ['confirmed', 'tentative', 'cancelled'];
const RSVP = ['needs-action', 'accepted', 'declined', 'tentative'];
const newUid = () => `${crypto.randomUUID()}@hemweb`;

// ------------------------------------------------------------------ settings
function settings() {
  const s = db.getSetting('calendar', {}) || {};
  const site = db.getSetting('site', {}) || {};
  const tz = T.validTz(s.tz) ? s.tz : (site.opening && T.validTz(site.opening.tz) ? site.opening.tz : 'Europe/Amsterdam');
  return { tz, week_start: s.week_start === 0 ? 0 : 1, day_start: Number.isInteger(s.day_start) ? s.day_start : 7, day_end: Number.isInteger(s.day_end) ? s.day_end : 22, default_reminder: Number.isInteger(s.default_reminder) ? s.default_reminder : 15, invite_mail: s.invite_mail !== false };
}

// ------------------------------------------------------------------ users
const permsOf = (u) => json(u.permissions, []);
function userById(id) {
  const u = d().prepare('SELECT u.id, u.email, u.name, u.active, u.role_id, r.permissions FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(id);
  return u ? { id: u.id, email: u.email, name: u.name || u.email, active: !!u.active, role_id: u.role_id, permissions: permsOf(u) } : null;
}
// the colleagues who use the calendar (for sharing and invitations)
function colleagues() {
  return d().prepare('SELECT u.id, u.email, u.name, u.role_id, r.permissions FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.active = 1 ORDER BY COALESCE(NULLIF(u.name, \'\'), u.email)').all()
    .filter((u) => rbac.can({ permissions: permsOf(u) }, 'calendar.use')).map((u) => ({ id: u.id, name: u.name || u.email, email: u.email, role_id: u.role_id }));
}

// ------------------------------------------------------------------ calendars and access
// null (none) | 'read' | 'write' | 'manage' (rename, share, delete)
const RANK = { read: 1, write: 2, manage: 3 };
const best = (a, b) => ((RANK[b] || 0) > (RANK[a] || 0) ? b : a);
function accessTo(user, cal) {
  if (!user || !cal || !rbac.can(user, 'calendar.use')) return null;
  const all = rbac.can(user, 'calendar.manage');
  let a = null;
  const roleId = user.role_id != null ? user.role_id : user.roleId;   // a user row, or a signed-in session's user
  for (const s of sharesOf(cal.id)) if ((s.user_id && s.user_id === user.id) || (s.role_id && s.role_id === roleId)) a = best(a, s.access === 'write' ? 'write' : 'read');
  if (cal.kind === 'personal') return cal.owner_id === user.id ? 'manage' : a;
  if (cal.kind === 'subscription' && cal.owner_id) return cal.owner_id === user.id ? 'manage' : a;
  if (cal.kind === 'linked') {
    if (all) return 'manage';   // colour and shares; the module keeps its name and its events
    // who may read it: the module's permission to read, or to write (a role may have only the higher one)
    if (cal.perm_read && !rbac.can(user, cal.perm_read) && !(cal.perm_write && rbac.can(user, cal.perm_write)) && !a) return null;
    return best(a || 'read', cal.perm_write && rbac.can(user, cal.perm_write) ? 'write' : null);
  }
  // team calendars and the site's subscriptions: everyone reads, the managers manage
  return all ? 'manage' : best(a, 'read');
}
const canWriteEvents = (access, cal) => (access === 'write' || access === 'manage') && cal.kind !== 'subscription';
let shareCache = null;
function sharesOf(calId) {
  if (!shareCache) { shareCache = new Map(); for (const s of d().prepare('SELECT * FROM cal_shares').all()) { if (!shareCache.has(s.calendar_id)) shareCache.set(s.calendar_id, []); shareCache.get(s.calendar_id).push(s); } }
  return shareCache.get(calId) || [];
}
const dropShareCache = () => { shareCache = null; };

function calById(id) { return d().prepare('SELECT * FROM cal_calendars WHERE id = ?').get(id) || null; }
function calByUid(uid) { return d().prepare('SELECT * FROM cal_calendars WHERE uid = ?').get(uid) || null; }
// the calendars this user can see, with their access and the user's own choices (hidden, colour)
function calendarsFor(user) {
  ensurePersonal(user);
  const prefs = new Map(d().prepare('SELECT * FROM cal_prefs WHERE user_id = ?').all(user.id).map((p) => [p.calendar_id, p]));
  return d().prepare('SELECT * FROM cal_calendars ORDER BY CASE kind WHEN \'personal\' THEN 0 WHEN \'team\' THEN 1 WHEN \'linked\' THEN 2 ELSE 3 END, sort, name').all()
    .map((c) => ({ c, access: accessTo(user, c) })).filter((x) => x.access)
    .map(({ c, access }) => calView(c, access, prefs.get(c.id), user));
}
function calView(c, access, pref, user) {
  return {
    id: c.id, uid: c.uid, name: c.name, color: (pref && COLOR.test(pref.color) ? pref.color : c.color), own_color: c.color, description: c.description, kind: c.kind,
    mine: c.owner_id === user.id, owner_id: c.owner_id, access, editable: canWriteEvents(access, c), hidden: !!(pref && pref.hidden),
    source: c.source, url: c.kind === 'subscription' && access === 'manage' ? c.url : '', refreshed_at: c.refreshed_at, refresh_error: c.refresh_error,
    shares: access === 'manage' ? sharesOf(c.id).map((s) => ({ user_id: s.user_id, role_id: s.role_id, access: s.access })) : undefined,
    ...(c.kind === 'linked' ? linkedTools(c, access, user) : {}),
  };
}
// what a module's calendar offers in the calendar screen (linked.calendar({ plan, actions })), for this user
function linkedTools(c, access, user) {
  const t = tools.get(c.id);
  if (!t) return {};
  const may = (perm) => (perm ? rbac.can(user, perm) : true);
  const writes = canWriteEvents(access, c) && may(c.perm_write);
  return {
    plan: writes ? t.plan.filter((x) => may(x.perm)).map(({ perm, ...x }) => x) : [],
    actions: t.actions.filter((x) => may(x.perm || (x.write ? c.perm_write : '')) && (!x.write || writes)).map(({ perm, write, ...x }) => x),
  };
}
// everyone who uses the calendar has their own calendar
function ensurePersonal(user) {
  if (!user || !rbac.can(user, 'calendar.use')) return null;
  const c = d().prepare("SELECT * FROM cal_calendars WHERE owner_id = ? AND kind = 'personal' ORDER BY id LIMIT 1").get(user.id);
  if (c) return c;
  const color = COLORS[user.id % COLORS.length];
  const r = d().prepare("INSERT INTO cal_calendars (uid, name, color, owner_id, kind) VALUES (?,?,?,?, 'personal')").run(crypto.randomUUID(), user.name || user.email || 'My calendar', color, user.id);
  return calById(r.lastInsertRowid);
}

function createCalendar(user, body) {
  const kind = body.team ? 'team' : 'personal';
  if (kind === 'team' && !rbac.can(user, 'calendar.manage')) throw err(403, 'Only calendar managers can add team calendars');
  const name = String(body.name || '').trim().slice(0, 100);
  if (!name) throw err(400, 'Give the calendar a name');
  const color = COLOR.test(body.color) ? body.color : COLORS[(d().prepare('SELECT COUNT(*) n FROM cal_calendars').get().n) % COLORS.length];
  const r = d().prepare('INSERT INTO cal_calendars (uid, name, color, description, owner_id, kind) VALUES (?,?,?,?,?,?)')
    .run(crypto.randomUUID(), name, color, String(body.description || '').slice(0, 500), kind === 'team' ? null : user.id, kind);
  return calById(r.lastInsertRowid);
}
function updateCalendar(user, cal, body) {
  const a = accessTo(user, cal);
  if (!a) throw err(404, 'Calendar not found');
  // anyone may choose their own colour and hide a calendar for themselves
  if (body.hidden !== undefined || (body.color !== undefined && a !== 'manage')) {
    const cur = d().prepare('SELECT * FROM cal_prefs WHERE user_id = ? AND calendar_id = ?').get(user.id, cal.id) || { hidden: 0, color: '' };
    const hidden = body.hidden !== undefined ? (body.hidden ? 1 : 0) : cur.hidden;
    const color = a !== 'manage' && body.color !== undefined ? (COLOR.test(body.color) ? body.color : '') : cur.color;
    d().prepare('INSERT INTO cal_prefs (user_id, calendar_id, hidden, color) VALUES (?,?,?,?) ON CONFLICT(user_id, calendar_id) DO UPDATE SET hidden = excluded.hidden, color = excluded.color').run(user.id, cal.id, hidden, color);
  }
  if (a === 'manage' && (body.name !== undefined || body.color !== undefined || body.description !== undefined || body.url !== undefined)) {
    const name = body.name !== undefined ? String(body.name).trim().slice(0, 100) : cal.name;
    if (!name) throw err(400, 'Give the calendar a name');
    if (cal.kind === 'linked' && body.name !== undefined && body.name !== cal.name) throw err(400, 'This calendar belongs to another part of the site; its name stays as it is');
    d().prepare("UPDATE cal_calendars SET name = ?, color = ?, description = ?, updated_at = datetime('now'), rev = rev + 1 WHERE id = ?")
      .run(name, COLOR.test(body.color) ? body.color : cal.color, body.description !== undefined ? String(body.description).slice(0, 500) : cal.description, cal.id);
  }
  if (body.shares !== undefined) setShares(user, cal, body.shares);
  return calById(cal.id);
}
function setShares(user, cal, list) {
  if (accessTo(user, cal) !== 'manage') throw err(403, 'Only who manages this calendar can share it');
  if (!Array.isArray(list)) throw err(400, 'Shares must be a list');
  const rows = [];
  for (const s of list.slice(0, 200)) {
    const access = s.access === 'write' ? 'write' : 'read';
    if (Number.isInteger(+s.user_id) && +s.user_id > 0 && +s.user_id !== cal.owner_id) rows.push([+s.user_id, null, access]);
    else if (Number.isInteger(+s.role_id) && +s.role_id > 0) rows.push([null, +s.role_id, access]);
  }
  const before = new Set(sharesOf(cal.id).filter((s) => s.user_id).map((s) => s.user_id));
  d().transaction(() => {
    d().prepare('DELETE FROM cal_shares WHERE calendar_id = ?').run(cal.id);
    const ins = d().prepare('INSERT OR REPLACE INTO cal_shares (calendar_id, user_id, role_id, access) VALUES (?,?,?,?)');
    for (const r of rows) {
      if (r[0] && !d().prepare('SELECT 1 FROM users WHERE id = ?').get(r[0])) continue;
      if (r[1] && !d().prepare('SELECT 1 FROM roles WHERE id = ?').get(r[1])) continue;
      ins.run(cal.id, ...r);
    }
    d().prepare("UPDATE cal_calendars SET rev = rev + 1, updated_at = datetime('now') WHERE id = ?").run(cal.id);
  })();
  dropShareCache();
  return rows.filter((r) => r[0] && !before.has(r[0])).map((r) => r[0]);   // the people it is newly shared with
}
function deleteCalendar(user, cal) {
  if (accessTo(user, cal) !== 'manage') throw err(403, 'Only who manages this calendar can delete it');
  if (cal.kind === 'linked') throw err(400, 'This calendar belongs to another part of the site and can’t be deleted here');
  if (cal.kind === 'personal' && d().prepare("SELECT COUNT(*) n FROM cal_calendars WHERE owner_id = ? AND kind = 'personal'").get(user.id).n <= 1 && cal.owner_id === user.id) throw err(400, 'This is your own calendar; you can rename it, but you always keep one');
  d().prepare('DELETE FROM cal_calendars WHERE id = ?').run(cal.id);
  dropShareCache();
}

// ------------------------------------------------------------------ events
function evRow(id) { return d().prepare('SELECT * FROM cal_events WHERE id = ?').get(id) || null; }
const exOf = (e) => json(e.exdates, []);
function bump(calId) {
  d().prepare("UPDATE cal_calendars SET rev = rev + 1, updated_at = datetime('now') WHERE id = ?").run(calId);
  return d().prepare('SELECT rev FROM cal_calendars WHERE id = ?').get(calId).rev;
}
// the span an event can be found in: t0 its first start, t1 the end of its last occurrence (null: it never ends)
function spanOf(e) {
  const tz = T.validTz(e.tz) ? e.tz : 'UTC';
  const t0 = T.ms(e.start_at, tz);
  if (!e.rrule) return { t0, t1: Math.max(t0, T.ms(e.end_at, tz)) };
  const r = RR.parse(e.rrule);
  if (!r || (!r.count && !r.until)) return { t0, t1: null };
  const occ = RR.expand({ ...e, exdates: [] }, t0 - 1, r.until && r.until.at != null ? r.until.at + 864e5 * 400 : T.ms(r.until ? T.addDays(r.until.date, 400) : '2999-01-01', tz), { limit: 5000 });
  const last = occ[occ.length - 1];
  return { t0, t1: last ? T.ms(last.end, tz) : t0 };
}

/**
 * Cleans what is sent for an event (the admin, CalDAV, imports, other modules) on top of what it was.
 * Throws 400 with a readable message when something can't be used.
 */
function cleanEvent(body, base = {}, tzDefault = settings().tz) {
  const has = (k) => body[k] !== undefined;
  const allDay = has('all_day') ? !!body.all_day : !!base.all_day;
  const tz = T.validTz(body.tz) ? body.tz : (T.validTz(base.tz) ? base.tz : tzDefault);
  const rawStart = has('start') ? body.start : has('start_at') ? body.start_at : base.start_at;
  const rawEnd = has('end') ? body.end : has('end_at') ? body.end_at : (has('start') || has('start_at') || has('all_day')) && base.start_at ? null : base.end_at;
  const start = T.normalize(rawStart, allDay, tz);
  if (!start) throw err(400, 'Choose when the event starts');
  let end = rawEnd != null && rawEnd !== '' ? T.normalize(rawEnd, allDay, tz) : null;
  if (end == null && base.start_at && base.end_at && !!base.all_day === allDay) {
    // moved without a new end: it keeps its length
    end = allDay ? T.addDays(start, Math.max(1, T.daysBetween(base.start_at, base.end_at))) : T.isoUtc(new Date(Date.parse(start) + Math.max(0, Date.parse(base.end_at) - Date.parse(base.start_at))));
  }
  if (end == null) end = allDay ? T.addDays(start, 1) : T.isoUtc(new Date(Date.parse(start) + 3600e3));
  if (allDay ? end <= start : Date.parse(end) < Date.parse(start)) throw err(400, 'The event has to end after it starts');
  if (allDay && T.daysBetween(start, end) > 366 * 3) throw err(400, 'An event can last three years at most');
  const out = {
    title: (has('title') ? String(body.title || '') : base.title || '').trim().slice(0, 300),
    description: (has('description') ? String(body.description || '') : base.description || '').slice(0, 20000),
    location: (has('location') ? String(body.location || '') : base.location || '').trim().slice(0, 500),
    start_at: start, end_at: end, all_day: allDay ? 1 : 0, tz,
    rrule: has('rrule') ? RR.clean(body.rrule) : (base.rrule || ''),
    exdates: has('exdates') ? (Array.isArray(body.exdates) ? body.exdates.map(String).filter((x) => T.DATE.test(x) || T.UTC.test(x)).slice(0, 2000) : []) : exOf(base),
    color: has('color') ? (COLOR.test(body.color) ? body.color : '') : (base.color || ''),
    status: has('status') ? (STATUSES.includes(body.status) ? body.status : 'confirmed') : (base.status || 'confirmed'),
    busy: has('busy') ? (body.busy ? 1 : 0) : (base.busy == null ? 1 : base.busy),
    private: has('private') ? (body.private ? 1 : 0) : (base.private || 0),
    url: has('url') ? (/^(https?:\/\/|\/(?!\/))\S*$/i.test(String(body.url || '').trim()) ? String(body.url).trim().slice(0, 1000) : '') : (base.url || ''),   // a web address, or a page of this site
  };
  if (!out.title) out.title = 'Untitled';
  return out;
}

// who may do what with one event: { cal, access, write, invited }
function eventAccess(user, ev) {
  const cal = calById(ev.calendar_id);
  const access = accessTo(user, cal);
  const root = ev.parent_id ? evRow(ev.parent_id) : ev;
  const invited = !!(root && d().prepare('SELECT 1 FROM cal_attendees WHERE event_id = ? AND user_id = ?').get(root.id, user.id));
  return { cal, access, write: !!access && canWriteEvents(access, cal), invited, see: !!access || invited };
}

// the module that owns a linked event is asked first; it may refuse (throw) or say what to keep
const tools = new Map();   // linked calendar id → { plan: [{ label, url, color, perm }], actions: [{ label, url, icon, perm, write }] }
const hooks = new Map();   // source → async ({ action, ref, before, after, user, via }) → void
async function askOwner(action, before, after, user, via) {
  if (!before || !before.ref) return;
  const source = before.ref.split(':')[0];
  const fn = hooks.get(source);
  if (!fn) return;
  await fn({ action, ref: before.ref.slice(source.length + 1), before: publicEvent(before), after: after ? publicEvent({ ...before, ...after }) : null, user: user ? { id: user.id, name: user.name, email: user.email } : null, via });
}
const publicEvent = (e) => ({ id: e.id, uid: e.uid, calendar_id: e.calendar_id, title: e.title, description: e.description, location: e.location, start: e.start_at, end: e.end_at, all_day: !!e.all_day, tz: e.tz, status: e.status, url: e.url, meta: json(e.meta, {}) });

let onChange = () => {};   // set by the module: live updates in the admin
const setOnChange = (fn) => { onChange = fn; };
let onInvite = () => {};   // set by the module: new guests hear about it (after the change is saved)
const setOnInvite = (fn) => { onInvite = fn; };

function insertEvent(calId, f, extra = {}) {
  const { t0, t1 } = spanOf(f);
  const rev = bump(calId);
  const r = d().prepare(`INSERT INTO cal_events (calendar_id, uid, parent_id, recurrence_id, title, description, location, start_at, end_at, all_day, tz, rrule, exdates, t0, t1,
      color, status, busy, private, url, link_label, ref, meta, organizer_id, created_by, updated_by, seq, rev, etag)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(calId, extra.uid || newUid(), extra.parent_id || null, extra.recurrence_id || null, f.title, f.description, f.location, f.start_at, f.end_at, f.all_day, f.tz, f.parent ? '' : f.rrule, JSON.stringify(f.exdates || []), t0, t1,
      f.color, f.status, f.busy, f.private, f.url, extra.link_label || '', extra.ref || '', JSON.stringify(extra.meta || {}), extra.organizer_id || null, extra.user_id || null, extra.user_id || null, extra.seq || 0, rev, crypto.randomBytes(8).toString('hex'));
  return evRow(r.lastInsertRowid);
}
function writeEvent(ev, f, userId, more = {}) {
  const { t0, t1 } = spanOf(f);
  const rev = bump(ev.calendar_id);
  const timeChanged = f.start_at !== ev.start_at || f.end_at !== ev.end_at || f.rrule !== ev.rrule;
  d().prepare(`UPDATE cal_events SET title = ?, description = ?, location = ?, start_at = ?, end_at = ?, all_day = ?, tz = ?, rrule = ?, exdates = ?, t0 = ?, t1 = ?,
      color = ?, status = ?, busy = ?, private = ?, url = ?, updated_by = ?, seq = seq + ?, rev = ?, etag = ?, deleted = 0, updated_at = datetime('now')${more.calendar_id ? ', calendar_id = ' + Number(more.calendar_id) : ''} WHERE id = ?`)
    .run(f.title, f.description, f.location, f.start_at, f.end_at, f.all_day, f.tz, ev.parent_id ? '' : f.rrule, JSON.stringify(f.exdates || []), t0, t1, f.color, f.status, f.busy, f.private, f.url, userId || null, timeChanged ? 1 : 0, rev, crypto.randomBytes(8).toString('hex'), ev.id);
  if (more.calendar_id && more.calendar_id !== ev.calendar_id) { bump(more.calendar_id); d().prepare('UPDATE cal_events SET calendar_id = ? WHERE parent_id = ?').run(more.calendar_id, ev.id); }
  return evRow(ev.id);
}
// a deleted event stays as a marker for a while, so calendar apps that sync hear it is gone
function removeEvent(ev) {
  const rev = bump(ev.calendar_id);
  d().transaction(() => {
    d().prepare('DELETE FROM cal_events WHERE parent_id = ?').run(ev.id);
    d().prepare('DELETE FROM cal_attendees WHERE event_id = ?').run(ev.id);
    d().prepare('DELETE FROM cal_reminders WHERE event_id = ?').run(ev.id);
    d().prepare("UPDATE cal_events SET deleted = 1, rev = ?, etag = ?, updated_at = datetime('now') WHERE id = ?").run(rev, crypto.randomBytes(8).toString('hex'), ev.id);
  })();
}
// a change to a single occurrence or a changed occurrence touches the series: its etag changes for CalDAV
function touch(rootId) {
  const root = evRow(rootId);
  if (!root) return;
  const rev = bump(root.calendar_id);
  d().prepare("UPDATE cal_events SET rev = ?, etag = ?, updated_at = datetime('now') WHERE id = ?").run(rev, crypto.randomBytes(8).toString('hex'), rootId);
}

/**
 * Create an event: body as in cleanEvent plus calendar_id, attendees, reminders. → the event row
 */
async function createEvent(user, body, { via = 'admin' } = {}) {
  const cal = calById(+body.calendar_id) || ensurePersonal(user);
  const a = accessTo(user, cal);
  if (!a || !canWriteEvents(a, cal)) throw err(403, 'You can’t add events to this calendar');
  if (cal.kind === 'linked') throw err(400, 'Events of this calendar are added in its own part of the site');
  const f = cleanEvent(body, {});
  const ev = d().transaction(() => {
    const e = insertEvent(cal.id, f, { user_id: user.id, organizer_id: user.id, uid: body.uid });
    if (body.attendees !== undefined) setAttendees(e, body.attendees, user);
    if (body.reminders !== undefined) setReminders(e, user, body.reminders);
    return e;
  })();
  onChange({ calendar_id: cal.id, event_id: ev.id, action: 'create', user, via });
  return ev;
}

/**
 * Change an event. scope: 'all' (the whole series), 'one' (only occurrence occ), 'following' (occ and later).
 */
async function updateEvent(user, ev, body, { scope = 'all', occ = null, via = 'admin' } = {}) {
  if (!ev || ev.deleted) throw err(404, 'Event not found');
  const acc = eventAccess(user, ev);
  if (!acc.write) throw err(acc.see ? 403 : 404, acc.see ? 'You can’t change this event' : 'Event not found');
  let target = null;
  if (body.calendar_id !== undefined && +body.calendar_id !== ev.calendar_id) {
    target = calById(+body.calendar_id);
    const ta = accessTo(user, target);
    if (!ta || !canWriteEvents(ta, target) || target.kind === 'linked') throw err(403, 'You can’t move events to that calendar');
    if (ev.ref) throw err(400, 'This event belongs to another part of the site and stays in its calendar');
    if (ev.parent_id) throw err(400, 'Move the whole series to another calendar, not one occurrence');
  }
  if (ev.ref && body.rrule) throw err(400, 'This event belongs to another part of the site and can’t repeat');

  // a changed occurrence that is changed again is simply updated
  if (ev.parent_id || !ev.rrule || scope === 'all') {
    const f = cleanEvent(body, ev);
    if (ev.parent_id) f.rrule = '';
    await askOwner('update', ev, f, user, via);
    const out = d().transaction(() => {
      const e = writeEvent(ev, f, user.id, target ? { calendar_id: target.id } : {});
      if (ev.parent_id) touch(ev.parent_id);
      if (body.attendees !== undefined && !ev.parent_id) setAttendees(e, body.attendees, user);
      if (body.reminders !== undefined) setReminders(ev.parent_id ? evRow(ev.parent_id) : e, user, body.reminders);
      return e;
    })();
    onChange({ calendar_id: out.calendar_id, event_id: out.id, action: 'update', user, via, before: ev, after: out });
    return out;
  }
  if (!occ || !(T.DATE.test(occ) || T.UTC.test(occ))) throw err(400, 'Say which occurrence to change');
  if (scope === 'one') {
    // this occurrence only: a changed occurrence (RECURRENCE-ID) of the series
    const existing = d().prepare('SELECT * FROM cal_events WHERE parent_id = ? AND recurrence_id = ?').get(ev.id, occ);
    if (existing) return updateEvent(user, existing, body, { via });
    const len = ev.all_day ? Math.max(1, T.daysBetween(ev.start_at, ev.end_at)) : Date.parse(ev.end_at) - Date.parse(ev.start_at);
    const base = { ...ev, rrule: '', exdates: '[]', start_at: occ, end_at: ev.all_day ? T.addDays(occ, len) : T.isoUtc(new Date(Date.parse(occ) + len)) };
    const f = cleanEvent({ ...body, rrule: '' }, base);
    const out = d().transaction(() => {
      const e = insertEvent(ev.calendar_id, { ...f, parent: true }, { uid: ev.uid, parent_id: ev.id, recurrence_id: occ, user_id: user.id, organizer_id: ev.organizer_id, ref: '' });
      touch(ev.id);
      return e;
    })();
    onChange({ calendar_id: ev.calendar_id, event_id: ev.id, action: 'update', user, via });
    return out;
  }
  if (scope === 'following') {
    // the series ends before this occurrence, a new series starts with it
    if (occ === ev.start_at) return updateEvent(user, ev, body, { scope: 'all', via });
    const r = RR.parse(ev.rrule);
    const len = ev.all_day ? Math.max(1, T.daysBetween(ev.start_at, ev.end_at)) : Date.parse(ev.end_at) - Date.parse(ev.start_at);
    const base = { ...ev, start_at: occ, end_at: ev.all_day ? T.addDays(occ, len) : T.isoUtc(new Date(Date.parse(occ) + len)), exdates: JSON.stringify(exOf(ev).filter((x) => x >= occ)) };
    if (r.count) {   // what's left of the count goes with the new series
      const before = RR.expand({ ...ev, exdates: [] }, T.ms(ev.start_at, ev.tz) - 1, T.ms(occ, ev.tz)).length;
      base.rrule = RR.stringify({ ...r, count: Math.max(1, r.count - before) });
    }
    const f = cleanEvent(body, base);
    const out = d().transaction(() => {
      const old = { ...ev, rrule: RR.stringify({ ...r, count: null, until: RR.untilBefore(ev, occ) }), exdates: JSON.stringify(exOf(ev).filter((x) => x < occ)) };
      writeEvent(ev, cleanEvent({}, old), user.id);
      const e = insertEvent(ev.calendar_id, f, { user_id: user.id, organizer_id: ev.organizer_id });
      // changed occurrences from then on move to the new series
      d().prepare('UPDATE cal_events SET parent_id = ? WHERE parent_id = ? AND recurrence_id >= ?').run(e.id, ev.id, occ);
      for (const at of d().prepare('SELECT * FROM cal_attendees WHERE event_id = ?').all(ev.id)) d().prepare('INSERT INTO cal_attendees (event_id, user_id, email, name, status) VALUES (?,?,?,?,?)').run(e.id, at.user_id, at.email, at.name, at.status);
      for (const rm of d().prepare('SELECT * FROM cal_reminders WHERE event_id = ?').all(ev.id)) d().prepare('INSERT INTO cal_reminders (event_id, user_id, minutes, method) VALUES (?,?,?,?)').run(e.id, rm.user_id, rm.minutes, rm.method);
      if (body.attendees !== undefined) setAttendees(e, body.attendees, user);
      if (body.reminders !== undefined) setReminders(e, user, body.reminders);
      return e;
    })();
    onChange({ calendar_id: ev.calendar_id, event_id: out.id, action: 'update', user, via });
    return out;
  }
  throw err(400, 'Unknown scope');
}

async function deleteEvent(user, ev, { scope = 'all', occ = null, via = 'admin' } = {}) {
  if (!ev || ev.deleted) throw err(404, 'Event not found');
  const acc = eventAccess(user, ev);
  if (!acc.write) throw err(acc.see ? 403 : 404, acc.see ? 'You can’t delete this event' : 'Event not found');
  if (ev.parent_id) {
    // a changed occurrence: that occurrence is left out of the series
    const root = evRow(ev.parent_id);
    d().transaction(() => {
      d().prepare('DELETE FROM cal_events WHERE id = ?').run(ev.id);
      d().prepare('UPDATE cal_events SET exdates = ? WHERE id = ?').run(JSON.stringify([...new Set([...exOf(root), ev.recurrence_id])]), root.id);
      touch(root.id);
    })();
    onChange({ calendar_id: ev.calendar_id, event_id: root.id, action: 'update', user, via });
    return;
  }
  if (ev.rrule && scope === 'one' && occ) {
    d().transaction(() => {
      d().prepare('DELETE FROM cal_events WHERE parent_id = ? AND recurrence_id = ?').run(ev.id, occ);
      d().prepare('UPDATE cal_events SET exdates = ? WHERE id = ?').run(JSON.stringify([...new Set([...exOf(ev), occ])]), ev.id);
      touch(ev.id);
    })();
    onChange({ calendar_id: ev.calendar_id, event_id: ev.id, action: 'update', user, via });
    return;
  }
  if (ev.rrule && scope === 'following' && occ && occ !== ev.start_at) {
    const r = RR.parse(ev.rrule);
    d().transaction(() => {
      writeEvent(ev, cleanEvent({}, { ...ev, rrule: RR.stringify({ ...r, count: null, until: RR.untilBefore(ev, occ) }), exdates: JSON.stringify(exOf(ev).filter((x) => x < occ)) }), user.id);
      d().prepare('DELETE FROM cal_events WHERE parent_id = ? AND recurrence_id >= ?').run(ev.id, occ);
    })();
    onChange({ calendar_id: ev.calendar_id, event_id: ev.id, action: 'update', user, via });
    return;
  }
  await askOwner('delete', ev, null, user, via);
  const attendees = attendeesOf(ev.id);
  removeEvent(ev);
  onChange({ calendar_id: ev.calendar_id, event_id: ev.id, action: 'delete', user, via, before: ev, attendees });
}

// ------------------------------------------------------------------ attendees and reminders
function attendeesOf(eventId) {
  return d().prepare('SELECT a.*, u.name AS uname, u.email AS uemail FROM cal_attendees a LEFT JOIN users u ON u.id = a.user_id WHERE a.event_id = ? ORDER BY a.id').all(eventId)
    .map((a) => ({ id: a.id, user_id: a.user_id, email: a.user_id ? a.uemail : a.email, name: a.user_id ? (a.uname || a.uemail) : (a.name || a.email), status: a.status }));
}
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
// → the attendees that are new (to invite)
function setAttendees(ev, list, user) {
  if (!Array.isArray(list)) throw err(400, 'Guests must be a list');
  const cur = attendeesOf(ev.id);
  const keep = [];
  for (const x of list.slice(0, 200)) {
    if (x && Number.isInteger(+x.user_id) && +x.user_id > 0) { if (userById(+x.user_id)) keep.push({ user_id: +x.user_id }); }
    else if (x && EMAIL.test(String(x.email || '').trim())) keep.push({ email: String(x.email).trim().toLowerCase().slice(0, 200), name: String(x.name || '').trim().slice(0, 100) });
  }
  const key = (a) => (a.user_id ? 'u' + a.user_id : 'e' + String(a.email).toLowerCase());
  const curMap = new Map(cur.map((a) => [key(a.user_id ? a : { email: a.email }), a]));
  const want = new Map(keep.map((a) => [key(a), a]));
  const added = [];
  for (const [k, a] of curMap) if (!want.has(k)) d().prepare('DELETE FROM cal_attendees WHERE id = ?').run(a.id);
  for (const [k, a] of want) {
    if (curMap.has(k)) continue;
    // the one who plans it doesn't invite themselves; they are there
    const status = a.user_id && user && a.user_id === user.id ? 'accepted' : 'needs-action';
    d().prepare('INSERT INTO cal_attendees (event_id, user_id, email, name, status) VALUES (?,?,?,?,?)').run(ev.id, a.user_id || null, a.email || '', a.name || '', status);
    if (!(a.user_id && user && a.user_id === user.id)) added.push(a);
  }
  if (added.length || curMap.size !== want.size) touch(ev.id);
  if (added.length) setImmediate(() => { try { onInvite(ev.id, added, user); } catch (e) { console.error('[calendar] invite:', e.message); } });
  return added;
}
function rsvp(user, ev, status) {
  if (!RSVP.includes(status) || status === 'needs-action') throw err(400, 'Answer with accepted, tentative or declined');
  const root = ev.parent_id ? evRow(ev.parent_id) : ev;
  const r = d().prepare('UPDATE cal_attendees SET status = ? WHERE event_id = ? AND user_id = ?').run(status, root.id, user.id);
  if (!r.changes) throw err(404, 'You are not invited to this event');
  touch(root.id);
  return root;
}
function remindersOf(eventId, userId) {
  return d().prepare('SELECT id, minutes, method FROM cal_reminders WHERE event_id = ? AND user_id = ? ORDER BY minutes').all(eventId, userId);
}
function setReminders(ev, user, list) {
  if (!Array.isArray(list)) throw err(400, 'Reminders must be a list');
  const clean = [];
  for (const x of list.slice(0, 5)) {
    const m = Math.round(Number(x && x.minutes));
    if (!Number.isFinite(m) || m < -1440 || m > 40320) continue;   // minutes before the start (negative: after, e.g. 09:00 on an all-day event)
    const method = ['notify', 'email', 'both'].includes(x.method) ? x.method : 'notify';
    if (!clean.some((c) => c.minutes === m)) clean.push({ minutes: m, method });
  }
  d().prepare('DELETE FROM cal_reminders WHERE event_id = ? AND user_id = ?').run(ev.id, user.id);
  for (const c of clean) d().prepare('INSERT INTO cal_reminders (event_id, user_id, minutes, method) VALUES (?,?,?,?)').run(ev.id, user.id, c.minutes, c.method);
  return clean;
}

// ------------------------------------------------------------------ reading
// the occurrences in a range for this user, from the calendars asked for (default: the ones they didn't hide)
function occurrences(user, from, to, { calendars = null, includeHidden = false, max = 3000 } = {}) {
  const lo = Date.parse(from), hi = Date.parse(to);
  if (isNaN(lo) || isNaN(hi) || hi <= lo) throw err(400, 'Give a valid range (from, to)');
  if (hi - lo > 400 * 864e5) throw err(400, 'Ask for at most a year at a time');
  const cals = calendarsFor(user).filter((c) => (calendars ? calendars.includes(c.id) : includeHidden || !c.hidden));
  const byId = new Map(cals.map((c) => [c.id, c]));
  const pad = 2 * 864e5;   // all-day events are kept as dates: a margin for the time zones
  const rows = cals.length ? d().prepare(`SELECT * FROM cal_events WHERE deleted = 0 AND calendar_id IN (${cals.map(() => '?').join(',')}) AND t0 < ? AND (t1 IS NULL OR t1 > ?) LIMIT 20000`).all(...cals.map((c) => c.id), hi + pad, lo - pad) : [];
  // events the user is invited to in calendars they can't see
  const inv = d().prepare('SELECT e.* FROM cal_events e JOIN cal_attendees a ON a.event_id = e.id WHERE a.user_id = ? AND e.deleted = 0 AND e.t0 < ? AND (e.t1 IS NULL OR e.t1 > ?)').all(user.id, hi + pad, lo - pad)
    .filter((e) => !byId.has(e.calendar_id));
  const invIds = new Set(inv.map((e) => e.id));
  const invChildren = inv.length ? d().prepare(`SELECT * FROM cal_events WHERE deleted = 0 AND parent_id IN (${inv.map(() => '?').join(',')})`).all(...inv.map((e) => e.id)) : [];
  const all = [...rows, ...inv, ...invChildren.filter((c) => !rows.some((r) => r.id === c.id))];
  const parents = new Map(all.filter((e) => !e.parent_id).map((e) => [e.id, e]));
  const overridden = new Map();
  for (const e of all) if (e.parent_id) { if (!overridden.has(e.parent_id)) overridden.set(e.parent_id, new Set()); overridden.get(e.parent_id).add(e.recurrence_id); }
  const ids = [...parents.keys()];
  const my = new Map(), att = new Map();
  if (ids.length) {
    for (const a of d().prepare(`SELECT event_id, status, user_id FROM cal_attendees WHERE event_id IN (${ids.map(() => '?').join(',')})`).all(...ids)) {
      att.set(a.event_id, (att.get(a.event_id) || 0) + 1);
      if (a.user_id === user.id) my.set(a.event_id, a.status);
    }
  }
  const calCache = new Map();
  const calOf = (id) => byId.get(id) || calCache.get(id) || (calCache.set(id, (() => { const c = calById(id); return c ? { id: c.id, name: c.name, color: c.color, access: null, editable: false } : null; })()), calCache.get(id));
  const out = [];
  for (const e of all) {
    const root = e.parent_id ? parents.get(e.parent_id) || evRow(e.parent_id) : e;
    if (!root || root.deleted) continue;
    const cal = calOf(e.calendar_id);
    if (!cal) continue;
    const invited = invIds.has(root.id) || (!byId.has(e.calendar_id));
    const skip = e.parent_id ? null : overridden.get(e.id);
    const list = e.parent_id ? RR.expand({ ...e, rrule: '' }, lo, hi) : RR.expand({ ...e, exdates: [...exOf(e), ...(skip || [])] }, lo, hi, { limit: 1000 });
    const hiddenDetails = e.private && !cal.editable && !invited && root.organizer_id !== user.id;
    for (const o of list) {
      out.push({
        id: root.id, child: e.parent_id ? e.id : undefined, occ: e.parent_id ? e.recurrence_id : o.key, calendar_id: e.calendar_id,
        title: hiddenDetails ? 'Busy' : e.title, location: hiddenDetails ? '' : e.location, start: o.start, end: o.end, all_day: !!e.all_day, tz: e.tz,
        color: e.color || cal.color, status: e.status, busy: !!e.busy, private: !!e.private, recurring: !!(root.rrule),
        editable: !!cal.editable && !invited, linked: root.ref ? { source: root.ref.split(':')[0], url: root.url, label: root.link_label } : null,
        invited, my_status: my.get(root.id) || null, guests: att.get(root.id) || 0,
      });
      if (out.length >= max) return out;
    }
  }
  return out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}

// one event in full for the event window
function eventDetail(user, ev) {
  const acc = eventAccess(user, ev);
  if (!acc.see) throw err(404, 'Event not found');
  const root = ev.parent_id ? evRow(ev.parent_id) : ev;
  const hidden = ev.private && !acc.write && !acc.invited && root.organizer_id !== user.id;
  const org = root.organizer_id ? userById(root.organizer_id) : null;
  return {
    id: ev.id, root_id: root.id, uid: ev.uid, calendar_id: ev.calendar_id, recurrence_id: ev.recurrence_id,
    title: hidden ? 'Busy' : ev.title, description: hidden ? '' : ev.description, location: hidden ? '' : ev.location,
    start: ev.start_at, end: ev.end_at, all_day: !!ev.all_day, tz: ev.tz, rrule: root.rrule, rrule_text: RR.describe(root.rrule, user.ui_lang || (db.getSetting('site', {}) || {}).language || 'en'), exdates: exOf(root),
    color: ev.color, status: ev.status, busy: !!ev.busy, private: !!ev.private, url: ev.url,
    linked: root.ref ? { source: root.ref.split(':')[0], ref: root.ref, url: root.url, label: root.link_label } : null,
    organizer: org ? { id: org.id, name: org.name, email: org.email } : null,
    attendees: hidden ? [] : attendeesOf(root.id), reminders: remindersOf(root.id, user.id),
    access: acc.access, editable: acc.write, invited: acc.invited,
    created_at: ev.created_at, updated_at: ev.updated_at,
  };
}

// ------------------------------------------------------------------ linked events (other modules)
/**
 * A module keeps its own calendar here (e.g. a school's lessons, a project's deadlines):
 *   const cal = calendar.linked.calendar({ source: 'school', key: 'lessons', name: 'Lessons', color: '#E10600', perm_write: 'school.agenda' })
 *   calendar.linked.upsert({ source: 'school', key: 'lessons', ref: 'lesson:12', title, start, end, all_day, tz, location, description, url, link_label, color, meta })
 *   calendar.linked.remove('school', 'lesson:12')
 *   calendar.linked.onChange('school', async ({ action, ref, before, after, user }) => { … throw to refuse … })
 * People change linked events in the calendar (and in calendar apps); the module is asked first and keeps its own data.
 *
 * A module can also offer to plan from the calendar, and pages of its own next to it (shown in a panel over the
 * calendar, a page of a framed admin section):
 *   calendar.linked.calendar({ source, key, …,
 *     plan:    [{ label: 'Plan a lesson', url: '/admin/lessons/new?date={date}&from={start}&to={end}', color, perm }],
 *     actions: [{ label: 'Plan a term', url: '/admin/lessons/term', icon: 'calendar', perm, write: true }] })
 * plan: offered when someone makes something new in the calendar (New, a dragged time, a clicked day), to who may
 * write in the calendar; {date} is YYYY-MM-DD, {start} and {end} HH:MM in the site's time zone (empty for a whole
 * day), {all_day} 1 or 0. actions: buttons above the calendar (write: only for who may write in it).
 * A page in the panel tells the calendar what happened with
 *   parent.postMessage({ type: 'hemweb:panel', changed: true, close: true, toast: 'Planned', goto: 'YYYY-MM-DD', view: 'month' }, origin)
 * and finds out it is in the panel by window.frameElement.hasAttribute('data-hemweb-panel').
 */
const toolUrl = (u) => (typeof u === 'string' && /^\/(?!\/)[^\s]*$/.test(u) && !/^\/admin\/api\//.test(u) ? u.slice(0, 500) : null);
function cleanTools(list, kind) {
  return (Array.isArray(list) ? list : []).slice(0, 12).map((x) => x && toolUrl(x.url) && String(x.label || '').trim() ? {
    label: String(x.label).trim().slice(0, 60), url: toolUrl(x.url),
    ...(kind === 'plan' ? { color: COLOR.test(x.color) ? x.color : '' } : { icon: /^[a-z][a-z0-9-]{0,30}$/.test(x.icon || '') ? x.icon : '', write: !!x.write }),
    perm: typeof x.perm === 'string' ? x.perm.slice(0, 80) : '',
  } : null).filter(Boolean);
}
function linkedCalendar({ source, key = 'default', name, color, description = '', perm_read = '', perm_write = '', plan, actions }) {
  if (!/^[a-z][a-z0-9_-]{1,40}$/.test(String(source || ''))) throw err(400, 'linked calendar: source must be a short lower-case name');
  const k = String(key).slice(0, 60);
  let c = d().prepare('SELECT * FROM cal_calendars WHERE source = ? AND source_key = ?').get(source, k);
  if (!c) {
    const r = d().prepare("INSERT INTO cal_calendars (uid, name, color, description, kind, source, source_key, perm_read, perm_write) VALUES (?,?,?,?, 'linked', ?,?,?,?)")
      .run(crypto.randomUUID(), String(name || source).slice(0, 100), COLOR.test(color) ? color : COLORS[0], String(description).slice(0, 500), source, k, String(perm_read || ''), String(perm_write || ''));
    c = calById(r.lastInsertRowid);
  } else if ((name && name !== c.name) || (perm_read !== c.perm_read) || (perm_write !== c.perm_write) || (description && description !== c.description)) {
    d().prepare("UPDATE cal_calendars SET name = ?, description = ?, perm_read = ?, perm_write = ?, updated_at = datetime('now'), rev = rev + 1 WHERE id = ?")
      .run(String(name || c.name).slice(0, 100), String(description || c.description).slice(0, 500), String(perm_read || ''), String(perm_write || ''), c.id);
    c = calById(c.id);
  }
  if (plan !== undefined || actions !== undefined) {
    const was = tools.get(c.id) || { plan: [], actions: [] };
    tools.set(c.id, { plan: plan !== undefined ? cleanTools(plan, 'plan') : was.plan, actions: actions !== undefined ? cleanTools(actions, 'actions') : was.actions });
  }
  return c;
}
function linkedUpsert(item) {
  const c = linkedCalendar({ source: item.source, key: item.key || 'default', name: item.calendar_name || item.source, color: item.calendar_color, perm_read: item.perm_read, perm_write: item.perm_write });
  const ref = `${item.source}:${String(item.ref || '').slice(0, 120)}`;
  if (!item.ref) throw err(400, 'linked event: ref is required');
  const cur = d().prepare('SELECT * FROM cal_events WHERE ref = ? AND parent_id IS NULL').get(ref);
  const f = cleanEvent({ ...item, rrule: '' }, cur && !cur.deleted ? cur : {});
  const extra = { link_label: String(item.link_label || '').slice(0, 80), meta: item.meta || {} };
  let ev;
  if (cur) {
    const same = !cur.deleted && cur.calendar_id === c.id && ['title', 'description', 'location', 'start_at', 'end_at', 'all_day', 'tz', 'color', 'status', 'url', 'busy'].every((k) => String(cur[k]) === String(f[k])) && cur.link_label === extra.link_label && cur.meta === JSON.stringify(extra.meta);
    if (same) return cur;
    ev = writeEvent(cur, f, null, cur.calendar_id !== c.id ? { calendar_id: c.id } : {});
    d().prepare('UPDATE cal_events SET link_label = ?, meta = ? WHERE id = ?').run(extra.link_label, JSON.stringify(extra.meta), ev.id);
    ev = evRow(ev.id);
  } else ev = insertEvent(c.id, f, { ...extra, ref });
  onChange({ calendar_id: c.id, event_id: ev.id, action: cur ? 'update' : 'create', via: 'module' });
  return ev;
}
function linkedRemove(source, ref) {
  const ev = d().prepare('SELECT * FROM cal_events WHERE ref = ? AND parent_id IS NULL AND deleted = 0').get(`${source}:${ref}`);
  if (!ev) return false;
  removeEvent(ev);
  onChange({ calendar_id: ev.calendar_id, event_id: ev.id, action: 'delete', via: 'module' });
  return true;
}
function linkedList(source, { key = null } = {}) {
  return d().prepare(`SELECT e.* FROM cal_events e JOIN cal_calendars c ON c.id = e.calendar_id WHERE c.source = ? ${key ? 'AND c.source_key = ?' : ''} AND e.deleted = 0 AND e.parent_id IS NULL`).all(...[source, key].filter((x) => x != null))
    .map((e) => ({ ...publicEvent(e), ref: e.ref.slice(source.length + 1) }));
}
// keep a module's calendar equal to a list (adds, changes, removes): → { added, changed, removed }
function linkedSync(source, key, items) {
  const before = new Map(linkedList(source, { key }).map((e) => [e.ref, e]));
  const res = { added: 0, changed: 0, removed: 0, same: 0 };
  d().transaction(() => {
    for (const it of items) {
      const had = before.get(String(it.ref));
      const prev = had ? d().prepare('SELECT etag FROM cal_events WHERE id = ?').get(had.id).etag : null;
      const ev = linkedUpsert({ ...it, source, key });
      if (!had) res.added++; else if (ev.etag !== prev) res.changed++; else res.same++;
      before.delete(String(it.ref));
    }
    for (const ref of before.keys()) { linkedRemove(source, ref); res.removed++; }
  })();
  return res;
}

// ------------------------------------------------------------------ housekeeping
function prune() {
  try {
    d().prepare("DELETE FROM cal_events WHERE deleted = 1 AND updated_at < datetime('now', '-90 days')").run();
    d().prepare("DELETE FROM cal_reminders_sent WHERE sent_at < datetime('now', '-40 days')").run();
  } catch (e) { console.error('[calendar]', e.message); }
}

module.exports = {
  COLORS, STATUSES, RSVP, err, json, settings, userById, colleagues, accessTo, canWriteEvents, calById, calByUid, calendarsFor, calView, ensurePersonal,
  createCalendar, updateCalendar, setShares, deleteCalendar, dropShareCache, sharesOf,
  evRow, cleanEvent, eventAccess, createEvent, updateEvent, deleteEvent, insertEvent, writeEvent, removeEvent, touch, spanOf, exOf,
  attendeesOf, setAttendees, rsvp, remindersOf, setReminders, occurrences, eventDetail, publicEvent,
  hooks, setOnChange, setOnInvite, linked: { calendar: linkedCalendar, upsert: linkedUpsert, remove: linkedRemove, list: linkedList, sync: linkedSync, onChange: (source, fn) => hooks.set(source, fn) },
  prune, newUid,
};
