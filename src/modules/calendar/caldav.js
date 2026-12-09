'use strict';
// CalDAV (RFC 4791, with RFC 6578 sync): two-way sync with calendar apps (Apple Calendar, Thunderbird, DAVx⁵ on
// Android, Outlook with a CalDAV add-in, Evolution, GNOME). People sign in with their email address and an app
// password they make under Calendar → Sync (never their own password).
//
//   /.well-known/caldav                     → /dav/
//   /dav/principals/<user id>/              the person
//   /dav/calendars/<user id>/               their calendars
//   /dav/calendars/<user id>/<calendar>/    one calendar (PROPFIND, REPORT, MKCALENDAR, PROPPATCH, DELETE, GET = .ics)
//   /dav/calendars/<user id>/<calendar>/<name>.ics   one event (GET, PUT, DELETE)
const crypto = require('crypto');
const express = require('express');
const db = require('../../core/db');
const security = require('../../core/security');
const S = require('./store');
const ICS = require('./ics');
const RR = require('./rrule');

const NS = { D: 'DAV:', C: 'urn:ietf:params:xml:ns:caldav', CS: 'http://calendarserver.org/ns/', A: 'http://apple.com/ns/ical/' };
const PREFIX = { 'DAV:': 'd', 'urn:ietf:params:xml:ns:caldav': 'cal', 'http://calendarserver.org/ns/': 'cs', 'http://apple.com/ns/ical/': 'ical' };
const SYNC = 'https://hemweb.nl/ns/sync/';
const d = () => db.get();

// ------------------------------------------------------------------ a small XML reader (no entities, no DTDs)
const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unent = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()]));
function parseXml(text) {
  const src = String(text || '');
  if (src.length > 2e6) throw Object.assign(new Error('Request too large'), { status: 413 });
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<(\/?)([^\s>/]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  const root = { ns: '', name: '#root', children: [], text: '' };
  const stack = [{ el: root, map: { xml: 'http://www.w3.org/XML/1998/namespace' } }];
  let m;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) { top.el.text += m[1]; continue; }
    if (m[3] === undefined) { if (m[6] !== undefined) top.el.text += unent(m[6]); continue; }
    if (m[2] === '/') { if (stack.length > 1) stack.pop(); continue; }
    const map = { ...top.map }, attrs = {};
    const ar = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g; let a;
    while ((a = ar.exec(m[4] || ''))) {
      const v = unent(a[2] !== undefined ? a[2] : a[3]);
      if (a[1] === 'xmlns') map[''] = v; else if (a[1].startsWith('xmlns:')) map[a[1].slice(6)] = v; else attrs[a[1]] = v;
    }
    const [pre, local] = m[3].includes(':') ? m[3].split(':', 2) : ['', m[3]];
    const el = { ns: map[pre] || '', name: local, attrs, children: [], text: '' };
    top.el.children.push(el);
    if (stack.length > 60) throw Object.assign(new Error('XML nested too deeply'), { status: 400 });
    if (!m[5]) stack.push({ el, map });
  }
  return root.children[0] || null;
}
const kids = (el, ns, name) => (el ? el.children.filter((c) => (!ns || c.ns === ns) && (!name || c.name === name)) : []);
const kid = (el, ns, name) => kids(el, ns, name)[0] || null;
const find = (el, ns, name) => { if (!el) return null; for (const c of el.children) { if (c.ns === ns && c.name === name) return c; const f = find(c, ns, name); if (f) return f; } return null; };

// ------------------------------------------------------------------ writing XML
const x = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tag = (ns, name) => `${PREFIX[ns] || 'x'}:${name}`;
const xmlns = 'xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:ical="http://apple.com/ns/ical/"';
function propXml(p, val) {
  const t = tag(p.ns, p.name);
  if (val === undefined || val === null) return `<${t}/>`;
  return `<${t}${p.ns in PREFIX ? '' : ` xmlns:x="${x(p.ns)}"`}>${val}</${t}>`;
}
// one <d:response>: found props (200) and missing ones (404)
function response(href, props, values) {
  const ok = [], missing = [];
  for (const p of props) { const v = values[`${p.ns}|${p.name}`]; if (v === undefined) missing.push(p); else ok.push(propXml(p, v)); }
  let out = `<d:response><d:href>${x(href)}</d:href>`;
  if (ok.length) out += `<d:propstat><d:prop>${ok.join('')}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>`;
  if (missing.length) out += `<d:propstat><d:prop>${missing.map((p) => `<${tag(p.ns, p.name)}${p.ns in PREFIX ? '' : ` xmlns:x="${x(p.ns)}"`}/>`).join('')}</d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>`;
  return out + '</d:response>';
}
const multistatus = (res, parts, extra = '') => res.status(207).type('application/xml; charset=utf-8').send(`<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus ${xmlns}>${parts.join('')}${extra}</d:multistatus>`);

// ------------------------------------------------------------------ app passwords
const hashOf = (p) => crypto.createHash('sha256').update(String(p)).digest('hex');
function newAppPassword(userId, name) {
  const pw = Array.from(crypto.randomBytes(16)).map((b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('').replace(/(.{4})(?!$)/g, '$1-');
  const r = d().prepare('INSERT INTO cal_app_passwords (user_id, name, hash, hint) VALUES (?,?,?,?)').run(userId, String(name || 'Calendar app').slice(0, 80), hashOf(pw), pw.slice(-4));
  return { id: r.lastInsertRowid, password: pw };
}
const fails = new Map();   // ip → { n, until }
function authUser(req) {
  const h = String(req.get('authorization') || '');
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(h);
  if (!m) return null;
  const raw = Buffer.from(m[1], 'base64').toString('utf8');
  const i = raw.indexOf(':');
  if (i < 0) return null;
  const email = raw.slice(0, i).trim().toLowerCase(), pw = raw.slice(i + 1).trim();
  const row = d().prepare('SELECT p.id, p.user_id FROM cal_app_passwords p JOIN users u ON u.id = p.user_id WHERE p.hash = ? AND lower(u.email) = ? AND u.active = 1').get(hashOf(pw), email);
  if (!row) return false;
  d().prepare("UPDATE cal_app_passwords SET last_used_at = datetime('now') WHERE id = ? AND (last_used_at IS NULL OR last_used_at < datetime('now', '-5 minutes'))").run(row.id);
  const u = S.userById(row.user_id);
  return u && require('../../core/rbac').can(u, 'calendar.use') ? u : false;
}

// ------------------------------------------------------------------ resources
const enc = encodeURIComponent;
const hrefOf = {
  root: (b) => `${b}/`,
  principal: (b, u) => `${b}/principals/${u.id}/`,
  home: (b, u) => `${b}/calendars/${u.id}/`,
  cal: (b, u, c) => `${b}/calendars/${u.id}/${enc(c.uid)}/`,
  ev: (b, u, c, e) => `${b}/calendars/${u.id}/${enc(c.uid)}/${enc(e.href || `${e.uid}.ics`)}`,
};
const httpDate = (s) => new Date(String(s || '').replace(' ', 'T') + (String(s || '').length === 19 ? 'Z' : '')).toUTCString();
const privileges = (canWrite) => `<d:privilege><d:read/></d:privilege><d:privilege><d:read-current-user-privilege-set/></d:privilege>${canWrite ? '<d:privilege><d:write/></d:privilege><d:privilege><d:write-content/></d:privilege><d:privilege><d:write-properties/></d:privilege><d:privilege><d:bind/></d:privilege><d:privilege><d:unbind/></d:privilege>' : ''}`;

// the event as the user's calendar app should see it (with its changed occurrences and the user's reminders); private
// events of others in a calendar they may only read show as "Busy"
function itemOf(user, cal, e, access) {
  const children = d().prepare('SELECT * FROM cal_events WHERE parent_id = ? AND deleted = 0 ORDER BY recurrence_id').all(e.id);
  const canWrite = S.canWriteEvents(access, cal);
  const hide = (ev) => ev.private && !canWrite && access !== 'invited' && e.organizer_id !== user.id;
  const org = e.organizer_id ? S.userById(e.organizer_id) : null;
  const attendees = S.attendeesOf(e.id);
  const alarms = S.remindersOf(e.id, user.id).map((r) => r.minutes);
  const shape = (ev) => (hide(ev) ? { ...ev, title: 'Busy', description: '', location: '', url: '' } : ev);
  const main = { ...shape(e), exdates: S.exOf(e), alarms, organizer: attendees.length && org ? { name: org.name, email: org.email } : null, attendees: hide(e) ? [] : attendees };
  return { ev: main, overrides: children.map((c) => ({ ...shape(c), alarms })) };
}
const eventIcs = (user, cal, e, { access } = {}) => ICS.calendar([itemOf(user, cal, e, access)]);

function calProps(b, user, c, access, host) {
  const v = {};
  v[`${NS.D}|resourcetype`] = '<d:collection/><cal:calendar/>';
  v[`${NS.D}|displayname`] = x(c.name);
  v[`${NS.D}|owner`] = `<d:href>${x(hrefOf.principal(b, c.owner_id ? { id: c.owner_id } : user))}</d:href>`;
  v[`${NS.D}|current-user-principal`] = `<d:href>${x(hrefOf.principal(b, user))}</d:href>`;
  v[`${NS.D}|current-user-privilege-set`] = privileges(S.canWriteEvents(access, c) || access === 'manage');
  v[`${NS.D}|supported-report-set`] = ['calendar-multiget', 'calendar-query'].map((r) => `<d:supported-report><d:report><cal:${r}/></d:report></d:supported-report>`).join('') + '<d:supported-report><d:report><d:sync-collection/></d:report></d:supported-report>';
  v[`${NS.D}|sync-token`] = x(SYNC + c.rev);
  v[`${NS.CS}|getctag`] = x(String(c.rev));
  v[`${NS.C}|supported-calendar-component-set`] = '<cal:comp name="VEVENT"/>';
  v[`${NS.C}|supported-calendar-data`] = '<cal:calendar-data content-type="text/calendar" version="2.0"/>';
  v[`${NS.C}|calendar-description`] = x(c.description || '');
  v[`${NS.C}|max-resource-size`] = '2000000';
  v[`${NS.A}|calendar-color`] = x((host.pref && host.pref.color) || c.color);
  v[`${NS.A}|calendar-order`] = String(c.id);
  v[`${NS.C}|calendar-timezone`] = x(ICS.calendar([], {}).replace('END:VCALENDAR', ICS.vtimezone(S.settings().tz).join('\r\n') + '\r\nEND:VCALENDAR'));
  return v;
}
function eventProps(b, user, c, e, access, withData) {
  const v = {};
  v[`${NS.D}|getetag`] = x(`"${e.etag}"`);
  v[`${NS.D}|getcontenttype`] = 'text/calendar; charset=utf-8; component=vevent';
  v[`${NS.D}|resourcetype`] = '';
  v[`${NS.D}|getlastmodified`] = x(httpDate(e.updated_at));
  if (withData) v[`${NS.C}|calendar-data`] = x(eventIcs(user, c, e, { access }));
  return v;
}
function principalProps(b, user) {
  const v = {};
  v[`${NS.D}|resourcetype`] = '<d:principal/>';
  v[`${NS.D}|displayname`] = x(user.name);
  v[`${NS.D}|current-user-principal`] = `<d:href>${x(hrefOf.principal(b, user))}</d:href>`;
  v[`${NS.D}|principal-URL`] = `<d:href>${x(hrefOf.principal(b, user))}</d:href>`;
  v[`${NS.D}|principal-collection-set`] = `<d:href>${x(`${b}/principals/`)}</d:href>`;
  v[`${NS.C}|calendar-home-set`] = `<d:href>${x(hrefOf.home(b, user))}</d:href>`;
  v[`${NS.C}|calendar-user-address-set`] = `<d:href>mailto:${x(user.email)}</d:href><d:href>${x(hrefOf.principal(b, user))}</d:href>`;
  v[`${NS.D}|current-user-privilege-set`] = privileges(false);
  return v;
}
const DEFAULT_PROPS = [['D', 'resourcetype'], ['D', 'displayname'], ['D', 'getetag'], ['D', 'getcontenttype'], ['D', 'getlastmodified'], ['CS', 'getctag'], ['D', 'sync-token'], ['A', 'calendar-color']].map(([n, name]) => ({ ns: NS[n], name }));
function wantedProps(body) {
  const propEl = body && kid(body, NS.D, 'prop');
  if (!propEl) return { props: DEFAULT_PROPS, names: body && kid(body, NS.D, 'propname') };
  return { props: propEl.children.map((c) => ({ ns: c.ns, name: c.name })) };
}

// the path → what it is
function resolve(path, user) {
  const parts = path.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  if (!parts.length) return { kind: 'root' };
  if (parts[0] === 'principals') {
    if (parts.length === 1) return { kind: 'principals' };
    return +parts[1] === user.id && parts.length === 2 ? { kind: 'principal' } : { kind: 'forbidden' };
  }
  if (parts[0] !== 'calendars') return { kind: 'missing' };
  if (parts.length === 1) return { kind: 'principals' };
  if (+parts[1] !== user.id) return { kind: 'forbidden' };
  if (parts.length === 2) return { kind: 'home' };
  const cal = S.calByUid(parts[2]);
  const access = cal ? S.accessTo(user, cal) : null;
  if (parts.length === 3) return cal && access ? { kind: 'cal', cal, access } : { kind: 'missing-cal', name: parts[2] };
  if (parts.length !== 4 || !cal || !access) return { kind: 'missing' };
  const name = parts[3];
  const e = d().prepare('SELECT * FROM cal_events WHERE calendar_id = ? AND parent_id IS NULL AND (href = ? OR (href = \'\' AND uid || \'.ics\' = ?)) ORDER BY deleted LIMIT 1').get(cal.id, name, name);
  return { kind: 'ev', cal, access, name, ev: e && !e.deleted ? e : null, tomb: e && e.deleted ? e : null };
}

// ------------------------------------------------------------------ the handler
function router({ onError = (e) => console.error('[caldav]', e.message) } = {}) {
  const r = express.Router({ caseSensitive: true });
  r.use(express.text({ type: () => true, limit: '4mb' }));
  r.use((req, res, next) => {
    res.set({ DAV: '1, 3, calendar-access, extended-mkcol', 'MS-Author-Via': 'DAV', 'Cache-Control': 'no-store' });
    if (req.method === 'OPTIONS') return res.set('Allow', 'OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, REPORT, MKCALENDAR').status(200).end();
    const ip = req.ip || '';
    const f = fails.get(ip);
    if (f && f.n >= 10 && f.until > Date.now()) return res.status(429).set('Retry-After', '900').type('text/plain').send('Too many failed sign-ins. Try again in 15 minutes.');
    const user = authUser(req);
    if (!user) {
      if (user === false) {
        const g = f && f.until > Date.now() ? f : { n: 0, until: Date.now() + 15 * 60e3 };
        g.n++; fails.set(ip, g);
        if (fails.size > 5000) fails.clear();
        security.audit('caldav_login_failed', { ip, ua: req.get('user-agent') });
      }
      return res.status(401).set('WWW-Authenticate', 'Basic realm="HemWeb XMS calendar", charset="UTF-8"').type('text/plain').send('Sign in with your email address and an app password (Calendar → Sync).');
    }
    fails.delete(ip);
    req.davUser = user;
    next();
  });
  r.all(/.*/, (req, res) => {
    Promise.resolve(handle(req, res)).catch((e) => {
      if (!e.status || e.status >= 500) onError(e);
      if (!res.headersSent) res.status(e.status && e.status < 600 ? e.status : 500).type('text/plain').send(e.status && e.status < 500 ? e.message : 'Something went wrong');
    });
  });
  return r;
}

async function handle(req, res) {
  const user = req.davUser;
  const b = req.baseUrl.replace(/\/$/, '');
  const where = resolve(req.path, user);
  const m = req.method;
  let body = null;
  if (['PROPFIND', 'REPORT', 'PROPPATCH', 'MKCALENDAR', 'MKCOL'].includes(m) && typeof req.body === 'string' && req.body.trim()) body = parseXml(req.body);
  if (where.kind === 'forbidden') return res.status(403).type('text/plain').send('This is another person’s calendar space');

  if (m === 'PROPFIND') {
    const depth = String(req.get('depth') || '1') === '0' ? 0 : 1;
    const { props } = wantedProps(body);
    const parts = [];
    if (where.kind === 'root' || where.kind === 'principals') {
      const v = { [`${NS.D}|resourcetype`]: '<d:collection/>', [`${NS.D}|current-user-principal`]: `<d:href>${x(hrefOf.principal(b, user))}</d:href>`, [`${NS.D}|principal-URL`]: `<d:href>${x(hrefOf.principal(b, user))}</d:href>`, [`${NS.C}|calendar-home-set`]: `<d:href>${x(hrefOf.home(b, user))}</d:href>`, [`${NS.D}|displayname`]: 'HemWeb XMS' };
      parts.push(response(`${b}${req.path.endsWith('/') ? req.path : req.path + '/'}`, props, v));
      return multistatus(res, parts);
    }
    if (where.kind === 'principal') return multistatus(res, [response(hrefOf.principal(b, user), props, principalProps(b, user))]);
    if (where.kind === 'home') {
      const home = { [`${NS.D}|resourcetype`]: '<d:collection/>', [`${NS.D}|displayname`]: x(user.name), [`${NS.D}|current-user-principal`]: `<d:href>${x(hrefOf.principal(b, user))}</d:href>`, [`${NS.D}|owner`]: `<d:href>${x(hrefOf.principal(b, user))}</d:href>`, [`${NS.D}|current-user-privilege-set`]: privileges(true), [`${NS.D}|sync-token`]: undefined };
      parts.push(response(hrefOf.home(b, user), props, home));
      if (depth) {
        const prefs = new Map(d().prepare('SELECT * FROM cal_prefs WHERE user_id = ?').all(user.id).map((p) => [p.calendar_id, p]));
        for (const c of S.calendarsFor(user)) {
          const cal = S.calById(c.id);
          parts.push(response(hrefOf.cal(b, user, cal), props, calProps(b, user, cal, c.access, { pref: prefs.get(c.id) })));
        }
      }
      return multistatus(res, parts);
    }
    if (where.kind === 'cal') {
      const pref = d().prepare('SELECT * FROM cal_prefs WHERE user_id = ? AND calendar_id = ?').get(user.id, where.cal.id);
      parts.push(response(hrefOf.cal(b, user, where.cal), props, calProps(b, user, where.cal, where.access, { pref })));
      if (depth) for (const e of d().prepare('SELECT * FROM cal_events WHERE calendar_id = ? AND parent_id IS NULL AND deleted = 0').all(where.cal.id)) parts.push(response(hrefOf.ev(b, user, where.cal, e), props, eventProps(b, user, where.cal, e, where.access, false)));
      return multistatus(res, parts);
    }
    if (where.kind === 'ev' && where.ev) return multistatus(res, [response(hrefOf.ev(b, user, where.cal, where.ev), props, eventProps(b, user, where.cal, where.ev, where.access, props.some((p) => p.name === 'calendar-data')))]);
    return res.status(404).type('text/plain').send('Not found');
  }

  if (m === 'REPORT') {
    if (!body) return res.status(400).type('text/plain').send('A REPORT needs a body');
    if (where.kind !== 'cal' && !(where.kind === 'home' && body.name === 'sync-collection')) {
      if (where.kind === 'ev' && where.ev && body.name === 'calendar-multiget') { /* fine below */ } else if (where.kind !== 'cal') return res.status(404).type('text/plain').send('Not found');
    }
    const { props } = wantedProps(body);
    const cal = where.cal, access = where.access;
    const withData = props.some((p) => p.name === 'calendar-data');
    if (body.ns === NS.C && body.name === 'calendar-multiget') {
      const parts = [];
      for (const h of kids(body, NS.D, 'href')) {
        const path = decodeURI(h.text.trim()).replace(/^https?:\/\/[^/]+/, '');
        const rel = path.startsWith(b) ? path.slice(b.length) : path;
        const w = resolve(rel, user);
        if (w.kind === 'ev' && w.ev) parts.push(response(hrefOf.ev(b, user, w.cal, w.ev), props, eventProps(b, user, w.cal, w.ev, w.access, withData)));
        else parts.push(`<d:response><d:href>${x(h.text.trim())}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`);
      }
      return multistatus(res, parts);
    }
    if (body.ns === NS.C && body.name === 'calendar-query') {
      const filter = kid(body, NS.C, 'filter');
      const tr = find(filter, NS.C, 'time-range');
      const wantsTodo = filter && JSON.stringify(filter.children).includes('"VTODO"') && !JSON.stringify(filter.children).includes('"VEVENT"');
      const rows = wantsTodo ? [] : d().prepare('SELECT * FROM cal_events WHERE calendar_id = ? AND parent_id IS NULL AND deleted = 0').all(cal.id);
      const when = (v) => { const mm = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(String(v || '')); return mm ? Date.UTC(+mm[1], mm[2] - 1, +mm[3], +mm[4], +mm[5], +mm[6]) : null; };
      const lo = tr ? when(tr.attrs.start) : null, hi = tr ? when(tr.attrs.end) : null;
      const parts = [];
      for (const e of rows) {
        if (tr && (lo != null || hi != null)) {
          const a = lo == null ? -8.64e15 : lo, z = hi == null ? 8.64e15 : hi;
          if (e.t0 >= z || (e.t1 != null && e.t1 <= a)) continue;
          if (e.rrule && !RR.expand({ ...e, exdates: S.exOf(e) }, a, z, { limit: 1 }).length && !d().prepare('SELECT 1 FROM cal_events WHERE parent_id = ? AND deleted = 0 AND t0 < ? AND t1 > ?').get(e.id, z, a)) continue;
        }
        parts.push(response(hrefOf.ev(b, user, cal, e), props, eventProps(b, user, cal, e, access, withData)));
      }
      return multistatus(res, parts);
    }
    if (body.ns === NS.D && body.name === 'sync-collection') {
      if (where.kind !== 'cal') return multistatus(res, [], `<d:sync-token>${x(SYNC + 0)}</d:sync-token>`);
      const tok = (kid(body, NS.D, 'sync-token') || {}).text || '';
      let since = 0;
      if (tok.trim()) {
        const mm = new RegExp('^' + SYNC.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '(\\d+)$').exec(tok.trim());
        if (!mm || +mm[1] > cal.rev) return res.status(403).type('application/xml; charset=utf-8').send(`<?xml version="1.0" encoding="utf-8"?>\n<d:error ${xmlns}><d:valid-sync-token/></d:error>`);
        since = +mm[1];
      }
      const rows = d().prepare('SELECT * FROM cal_events WHERE calendar_id = ? AND parent_id IS NULL AND rev > ? AND (deleted = 0 OR ? > 0)').all(cal.id, since, since);
      const parts = rows.map((e) => (e.deleted ? `<d:response><d:href>${x(hrefOf.ev(b, user, cal, e))}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>` : response(hrefOf.ev(b, user, cal, e), props, eventProps(b, user, cal, e, access, withData))));
      return multistatus(res, parts, `<d:sync-token>${x(SYNC + S.calById(cal.id).rev)}</d:sync-token>`);
    }
    return res.status(501).type('text/plain').send('This report isn’t supported');
  }

  if (m === 'GET' || m === 'HEAD') {
    if (where.kind === 'ev' && where.ev) {
      const text = eventIcs(user, where.cal, where.ev, { access: where.access });
      res.set({ ETag: `"${where.ev.etag}"`, 'Last-Modified': httpDate(where.ev.updated_at) }).type('text/calendar; charset=utf-8');
      return m === 'HEAD' ? res.status(200).end() : res.send(text);
    }
    if (where.kind === 'cal') {
      const rows = d().prepare('SELECT * FROM cal_events WHERE calendar_id = ? AND parent_id IS NULL AND deleted = 0').all(where.cal.id);
      const text = ICS.calendar(rows.map((e) => itemOf(user, where.cal, e, where.access)), { name: where.cal.name, color: where.cal.color });
      res.type('text/calendar; charset=utf-8');
      return m === 'HEAD' ? res.status(200).end() : res.send(text);
    }
    if (['root', 'home', 'principal', 'principals'].includes(where.kind)) return res.type('text/plain').send('HemWeb XMS calendar (CalDAV). Add this address in your calendar app with your email address and an app password.');
    return res.status(404).type('text/plain').send('Not found');
  }

  if (m === 'PUT') {
    if (where.kind !== 'ev') return res.status(405).type('text/plain').send('Events are put inside a calendar');
    if (!S.canWriteEvents(where.access, where.cal)) return res.status(403).type('text/plain').send('This calendar is read-only for you');
    const inm = req.get('if-none-match'), im = req.get('if-match');
    if (inm === '*' && where.ev) return res.status(412).end();
    if (im && (!where.ev || im.replace(/^W\//, '') !== `"${where.ev.etag}"`) && im !== '*') return res.status(412).end();
    const parsed = ICS.parse(String(req.body || ''), { tz: S.settings().tz });
    const master = parsed.events.find((e) => !e.recurrence_id) || parsed.events[0];
    if (!master) return res.status(415).type('text/plain').send('Send one VEVENT (to-dos and journals aren’t kept here)');
    if (!master.uid) master.uid = where.ev ? where.ev.uid : S.newUid();
    if (where.ev && master.uid !== where.ev.uid) return res.status(409).type('text/plain').send('The UID of an event can’t change');
    if (!where.ev && d().prepare('SELECT 1 FROM cal_events WHERE calendar_id = ? AND uid = ? AND parent_id IS NULL AND deleted = 0').get(where.cal.id, master.uid)) return res.status(409).type('text/plain').send('An event with this UID is already in the calendar');
    const overrides = parsed.events.filter((e) => e.recurrence_id && e.uid === master.uid);
    const fields = { title: master.title, description: master.description, location: master.location, start: master.start_at, end: master.end_at, all_day: master.all_day, tz: master.tz, rrule: master.rrule, exdates: master.exdates, status: master.status, busy: master.busy, private: master.private, url: master.url, color: master.color };
    const attendees = master.attendees.filter((a) => a.email && a.email !== String(user.email).toLowerCase()).map((a) => {
      const u = d().prepare('SELECT id FROM users WHERE lower(email) = ? AND active = 1').get(a.email);
      return u ? { user_id: u.id } : { email: a.email, name: a.name };
    });
    const reminders = master.alarms.map((min) => ({ minutes: min, method: 'notify' }));
    let ev;
    if (where.ev) {
      ev = await S.updateEvent(user, where.ev, { ...fields, attendees: where.ev.ref ? undefined : attendees, reminders }, { via: 'caldav' });
    } else {
      const tomb = where.tomb;
      if (tomb) d().prepare('DELETE FROM cal_events WHERE id = ?').run(tomb.id);
      ev = await S.createEvent(user, { ...fields, calendar_id: where.cal.id, uid: master.uid, attendees, reminders }, { via: 'caldav' });
      d().prepare('UPDATE cal_events SET href = ? WHERE id = ?').run(where.name, ev.id);
    }
    // the changed occurrences are replaced as a whole
    if (!ev.ref) {
      d().transaction(() => {
        d().prepare('DELETE FROM cal_events WHERE parent_id = ?').run(ev.id);
        for (const o of overrides.slice(0, 500)) {
          const f = S.cleanEvent({ title: o.title, description: o.description, location: o.location, start: o.start_at, end: o.end_at, all_day: o.all_day, tz: o.tz, status: o.status, busy: o.busy, private: o.private, url: o.url, color: o.color, rrule: '' }, {});
          S.insertEvent(ev.calendar_id, { ...f, parent: true }, { uid: ev.uid, parent_id: ev.id, recurrence_id: o.recurrence_id, user_id: user.id, organizer_id: ev.organizer_id });
        }
        S.touch(ev.id);
      })();
    }
    const now = S.evRow(ev.id);
    return res.status(where.ev ? 204 : 201).set('ETag', `"${now.etag}"`).end();
  }

  if (m === 'DELETE') {
    if (where.kind === 'ev') {
      if (!where.ev) return res.status(404).end();
      const im = req.get('if-match');
      if (im && im !== '*' && im.replace(/^W\//, '') !== `"${where.ev.etag}"`) return res.status(412).end();
      await S.deleteEvent(user, where.ev, { via: 'caldav' });
      return res.status(204).end();
    }
    if (where.kind === 'cal') { S.deleteCalendar(user, where.cal); return res.status(204).end(); }
    return res.status(403).end();
  }

  if (m === 'MKCALENDAR' || m === 'MKCOL') {
    if (where.kind !== 'missing-cal') return res.status(405).type('text/plain').send('A calendar can only be made in your calendar space, at a new address');
    const set = body && find(body, NS.D, 'prop');
    const name = (set && find(set, NS.D, 'displayname') || {}).text || where.name;
    const color = ((set && find(set, NS.A, 'calendar-color') || {}).text || '').trim().slice(0, 7);
    const cal = S.createCalendar(user, { name: name.slice(0, 100), color, description: (set && find(set, NS.C, 'calendar-description') || {}).text || '' });
    if (/^[A-Za-z0-9_.-]{1,80}$/.test(where.name) && !S.calByUid(where.name)) d().prepare('UPDATE cal_calendars SET uid = ? WHERE id = ?').run(where.name, cal.id);
    return res.status(201).end();
  }

  if (m === 'PROPPATCH') {
    if (where.kind !== 'cal') return res.status(403).end();
    const set = body ? kids(body, NS.D, 'set').flatMap((s) => kids(kid(s, NS.D, 'prop'))) : [];
    const rem = body ? kids(body, NS.D, 'remove').flatMap((s) => kids(kid(s, NS.D, 'prop'))) : [];
    const change = {}, done = [], refused = [];
    for (const p of set) {
      if (p.ns === NS.D && p.name === 'displayname' && where.access === 'manage' && where.cal.kind !== 'linked') { change.name = p.text.trim(); done.push(p); }
      else if (p.ns === NS.A && p.name === 'calendar-color') { change.color = p.text.trim().slice(0, 7); done.push(p); }
      else if (p.ns === NS.C && p.name === 'calendar-description' && where.access === 'manage') { change.description = p.text; done.push(p); }
      else if (p.ns === NS.A && p.name === 'calendar-order') done.push(p);
      else refused.push(p);
    }
    for (const p of rem) refused.push(p);
    if (Object.keys(change).length && !refused.length) S.updateCalendar(user, where.cal, change);
    const st = (list, code) => (list.length ? `<d:propstat><d:prop>${list.map((p) => `<${tag(p.ns, p.name)}/>`).join('')}</d:prop><d:status>HTTP/1.1 ${code}</d:status></d:propstat>` : '');
    return multistatus(res, [`<d:response><d:href>${x(hrefOf.cal(b, user, where.cal))}</d:href>${refused.length ? st(done, '424 Failed Dependency') + st(refused, '403 Forbidden') : st(done, '200 OK')}</d:response>`]);
  }

  return res.status(405).set('Allow', 'OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, REPORT, MKCALENDAR').end();
}

module.exports = { router, parseXml, newAppPassword, hashOf, authUser, eventIcs, itemOf };
