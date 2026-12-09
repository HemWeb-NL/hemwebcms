'use strict';
// iCalendar (RFC 5545): writing calendars for subscriptions, exports, CalDAV and invitations, and reading what other
// calendar apps send (imports, subscriptions, CalDAV uploads). Only VEVENT is used; everything else is skipped.
const T = require('./time');
const RR = require('./rrule');

// ------------------------------------------------------------------ writing
const escText = (s) => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// lines of at most 75 bytes, continued with a space (never splitting a character)
function fold(line) {
  const buf = Buffer.from(line, 'utf8');
  if (buf.length <= 75) return line;
  const out = []; let cur = '', size = 0, first = true;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (size + n > (first ? 75 : 74)) { out.push(cur); cur = ''; size = 0; first = false; }
    cur += ch; size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const stamp = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d+/, '');   // 2026-12-09T09:00:00Z → 20261209T090000Z
const dateVal = (iso) => iso.replace(/-/g, '');
function localVal(utc, tz) {
  const p = T.parts(new Date(utc), tz);
  return `${dateVal(p.date)}T${T.pad(p.H)}${T.pad(p.M)}${T.pad(p.S)}`;
}

// a time zone's changes between summer and winter time, written as VTIMEZONE (with yearly rules when the zone keeps
// to "the last/2nd Sunday of a month", else the changes one by one)
const tzCache = new Map();
function transitions(tz, y1, y2) {
  const out = [];
  let t = Date.UTC(y1, 0, 1), prev = T.offsetMin(new Date(t), tz);
  const end = Date.UTC(y2 + 1, 0, 1);
  for (; t < end; t += 6 * 3600e3) {
    const o = T.offsetMin(new Date(t + 6 * 3600e3), tz);
    if (o !== prev) {
      let lo = t, hi = t + 6 * 3600e3;   // the minute it changes
      while (hi - lo > 60e3) { const mid = lo + Math.floor((hi - lo) / 120e3) * 60e3 || lo + 60e3; if (T.offsetMin(new Date(mid), tz) === prev) lo = mid; else hi = mid; }
      out.push({ at: hi, from: prev, to: o });
      prev = o;
    }
  }
  return out;
}
// the first day in 1970 a yearly rule falls on (the start of a VTIMEZONE observance)
function onset1970(r) {
  const days = [];
  for (let d = 1; d <= T.daysIn(1970, r.m); d++) if (T.dowOf(T.dateOf(1970, r.m, d)) === r.wd) days.push(d);
  return T.dateOf(1970, r.m, r.last ? days[days.length - 1] : days[r.n - 1] || days[days.length - 1]);
}
const offStr = (m) => `${m < 0 ? '-' : '+'}${T.pad(Math.floor(Math.abs(m) / 60))}${T.pad(Math.abs(m) % 60)}`;
function vtimezone(tz, year = new Date().getUTCFullYear()) {
  const k = `${tz}|${year}`;
  if (tzCache.has(k)) return tzCache.get(k);
  const lines = ['BEGIN:VTIMEZONE', `TZID:${tz}`];
  const local = (tr) => {   // the wall-clock time the change happens, in the old offset
    const d = new Date(tr.at + tr.from * 60000);
    return { iso: d.toISOString().slice(0, 10), val: d.toISOString().replace(/[-:]/g, '').slice(0, 15) };
  };
  const sample = transitions(tz, year - 1, year + 1);
  const rule = (tr) => {
    const l = local(tr), [y, m, d] = l.iso.split('-').map(Number);
    const last = d + 7 > T.daysIn(y, m);
    return { m, wd: T.dowOf(l.iso), n: Math.ceil(d / 7), last, l };
  };
  let regular = false;
  if (sample.length === 6) {
    const rs = sample.map(rule);
    const same = (a, b) => a.m === b.m && a.wd === b.wd && (a.last === b.last || a.n === b.n) && a.l.val.slice(9) === b.l.val.slice(9);
    regular = same(rs[0], rs[2]) && same(rs[2], rs[4]) && same(rs[1], rs[3]) && same(rs[3], rs[5]);
    if (regular) {
      for (const i of [2, 3]) {
        const tr = sample[i], r = rs[i];
        const kind = tr.to > tr.from ? 'DAYLIGHT' : 'STANDARD';
        const by = r.last ? `-1${RR.WD[r.wd]}` : `${r.n}${RR.WD[r.wd]}`;
        lines.push(`BEGIN:${kind}`, `DTSTART:${dateVal(onset1970(r))}T${r.l.val.slice(9)}`,
          `TZOFFSETFROM:${offStr(tr.from)}`, `TZOFFSETTO:${offStr(tr.to)}`, `RRULE:FREQ=YEARLY;BYMONTH=${r.m};BYDAY=${by}`, `END:${kind}`);
      }
    }
  }
  if (!regular) {
    const all = transitions(tz, year - 2, year + 10);
    if (!all.length) {
      const o = T.offsetMin(new Date(), tz);
      lines.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${offStr(o)}`, `TZOFFSETTO:${offStr(o)}`, 'END:STANDARD');
    } else {
      const first = all[0];
      lines.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${offStr(first.from)}`, `TZOFFSETTO:${offStr(first.from)}`, 'END:STANDARD');
      for (const tr of all) {
        const kind = tr.to > tr.from ? 'DAYLIGHT' : 'STANDARD';
        lines.push(`BEGIN:${kind}`, `DTSTART:${local(tr).val}`, `TZOFFSETFROM:${offStr(tr.from)}`, `TZOFFSETTO:${offStr(tr.to)}`, `END:${kind}`);
      }
    }
  }
  lines.push('END:VTIMEZONE');
  tzCache.set(k, lines);
  return lines;
}

/**
 * One event (with its changed occurrences) as VEVENT lines.
 * ev: { uid, title, description, location, start_at, end_at, all_day, tz, rrule, exdates, status, url, busy, seq,
 *       created_at, updated_at, recurrence_id, organizer: { name, email }, attendees: [{ name, email, status }], alarms: [minutes] }
 */
function vevent(ev, { overrides = [], method = '' } = {}) {
  const lines = [];
  const one = (e, recurrenceId) => {
    const tz = T.validTz(e.tz) ? e.tz : 'UTC';
    const zoned = !e.all_day && tz !== 'UTC' && (e.rrule || recurrenceId || overrides.length);
    const when = (prop, v) => (e.all_day ? `${prop};VALUE=DATE:${dateVal(v)}` : zoned ? `${prop};TZID=${tz}:${localVal(v, tz)}` : `${prop}:${stamp(v)}`);
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${stamp(T.isoUtc(new Date()))}`);
    if (recurrenceId) lines.push(e.all_day ? `RECURRENCE-ID;VALUE=DATE:${dateVal(recurrenceId)}` : zoned ? `RECURRENCE-ID;TZID=${tz}:${localVal(recurrenceId, tz)}` : `RECURRENCE-ID:${stamp(recurrenceId)}`);
    lines.push(when('DTSTART', e.start_at), when('DTEND', e.end_at || e.start_at));
    if (e.rrule && !recurrenceId) lines.push(`RRULE:${e.rrule}`);
    if (!recurrenceId) for (const x of e.exdates || []) lines.push(when('EXDATE', x));
    lines.push(`SUMMARY:${escText(e.title || '')}`);
    if (e.description) lines.push(`DESCRIPTION:${escText(e.description)}`);
    if (e.location) lines.push(`LOCATION:${escText(e.location)}`);
    if (e.url && /^https?:\/\//i.test(e.url)) lines.push(`URL:${e.url}`);
    if (e.status && e.status !== 'confirmed') lines.push(`STATUS:${String(e.status).toUpperCase()}`);
    if (e.busy === 0 || e.busy === false) lines.push('TRANSP:TRANSPARENT');
    if (e.private) lines.push('CLASS:PRIVATE');
    if (e.color) lines.push(`COLOR:${e.color}`);
    if (e.seq) lines.push(`SEQUENCE:${e.seq}`);
    if (e.created_at) lines.push(`CREATED:${stamp(T.isoUtc(new Date(String(e.created_at).replace(' ', 'T') + (String(e.created_at).length === 19 ? 'Z' : ''))))}`);
    if (e.updated_at) lines.push(`LAST-MODIFIED:${stamp(T.isoUtc(new Date(String(e.updated_at).replace(' ', 'T') + (String(e.updated_at).length === 19 ? 'Z' : ''))))}`);
    if (e.organizer && e.organizer.email) lines.push(`ORGANIZER;CN=${paramText(e.organizer.name || e.organizer.email)}:mailto:${e.organizer.email}`);
    for (const a of e.attendees || []) {
      if (!a.email) continue;
      const ps = String(a.status || 'needs-action').toUpperCase();
      lines.push(`ATTENDEE;CN=${paramText(a.name || a.email)};ROLE=REQ-PARTICIPANT;PARTSTAT=${ps}${method === 'REQUEST' && ps === 'NEEDS-ACTION' ? ';RSVP=TRUE' : ''}:mailto:${a.email}`);
    }
    for (const min of e.alarms || []) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escText(e.title || 'Reminder')}`, `TRIGGER:${durationOf(-min)}`, 'END:VALARM');
    lines.push('END:VEVENT');
  };
  one(ev, null);
  for (const o of overrides) one({ ...o, uid: ev.uid, tz: o.tz || ev.tz }, o.recurrence_id);
  return lines;
}
const paramText = (s) => { const v = String(s).replace(/[\r\n"]/g, ' '); return /[;:,]/.test(v) ? `"${v}"` : v; };
function durationOf(min) {
  const neg = min < 0, m = Math.abs(min);
  if (!m) return 'PT0M';
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return `${neg ? '-' : ''}P${d ? d + 'D' : ''}${h || mm ? 'T' : ''}${h ? h + 'H' : ''}${mm ? mm + 'M' : ''}`;
}

// a whole calendar: items = [{ ev, overrides }]
function calendar(items, { name = '', color = '', description = '', method = '', refresh = '' } = {}) {
  const tzs = new Set();
  for (const { ev, overrides = [] } of items) {
    const tz = T.validTz(ev.tz) ? ev.tz : 'UTC';
    if (!ev.all_day && tz !== 'UTC' && (ev.rrule || overrides.length)) tzs.add(tz);
  }
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HemWeb//XMS Calendar//EN', 'CALSCALE:GREGORIAN'];
  if (method) lines.push(`METHOD:${method}`);
  if (name) lines.push(`X-WR-CALNAME:${escText(name)}`, `NAME:${escText(name)}`);
  if (description) lines.push(`X-WR-CALDESC:${escText(description)}`);
  if (color) lines.push(`X-APPLE-CALENDAR-COLOR:${color}`);
  if (refresh) lines.push(`REFRESH-INTERVAL;VALUE=DURATION:${refresh}`, `X-PUBLISHED-TTL:${refresh}`);
  for (const tz of tzs) lines.push(...vtimezone(tz));
  for (const { ev, overrides } of items) lines.push(...vevent(ev, { overrides, method }));
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

// ------------------------------------------------------------------ reading
const unescText = (s) => String(s || '').replace(/\\(n|N|\\|;|,)/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));

// "PROP;A=1;B="x:y":value" → { name, params, value }
function parseLine(line) {
  let i = 0, name = '';
  while (i < line.length && line[i] !== ';' && line[i] !== ':') name += line[i++];
  const params = {};
  while (line[i] === ';') {
    i++;
    let k = '';
    while (i < line.length && line[i] !== '=' && line[i] !== ':' && line[i] !== ';') k += line[i++];
    let v = '';
    if (line[i] === '=') {
      i++;
      if (line[i] === '"') { i++; while (i < line.length && line[i] !== '"') v += line[i++]; i++; }
      while (i < line.length && line[i] !== ';' && line[i] !== ':') v += line[i++];
    }
    params[k.toUpperCase()] = v;
  }
  return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
}

// components as a tree: { type, props: [{ name, params, value }], children: [] }
function tree(text) {
  const lines = String(text || '').replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const root = { type: 'ROOT', props: [], children: [] };
  const stack = [root];
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const p = parseLine(raw);
    if (p.name === 'BEGIN') { const c = { type: p.value.trim().toUpperCase(), props: [], children: [] }; stack[stack.length - 1].children.push(c); stack.push(c); if (stack.length > 20) throw Object.assign(new Error('The calendar file is nested too deeply'), { status: 400 }); }
    else if (p.name === 'END') { if (stack.length > 1) stack.pop(); }
    else stack[stack.length - 1].props.push(p);
  }
  return root;
}
const prop = (c, n) => c.props.find((p) => p.name === n);
const props = (c, n) => c.props.filter((p) => p.name === n);

// Windows and Mozilla names of time zones that some apps send
const WIN_TZ = {
  'W. Europe Standard Time': 'Europe/Amsterdam', 'Romance Standard Time': 'Europe/Paris', 'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw', 'GMT Standard Time': 'Europe/London', 'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'E. Europe Standard Time': 'Europe/Chisinau', 'FLE Standard Time': 'Europe/Helsinki', 'GTB Standard Time': 'Europe/Bucharest',
  'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver',
  'Pacific Standard Time': 'America/Los_Angeles', 'UTC': 'UTC', 'Coordinated Universal Time': 'UTC', 'Turkey Standard Time': 'Europe/Istanbul',
  'Russian Standard Time': 'Europe/Moscow', 'India Standard Time': 'Asia/Kolkata', 'China Standard Time': 'Asia/Shanghai', 'Tokyo Standard Time': 'Asia/Tokyo',
  'AUS Eastern Standard Time': 'Australia/Sydney',
};
function tzName(id, fallback) {
  const s = String(id || '').trim().replace(/^"|"$/g, '');
  if (!s) return fallback;
  if (T.validTz(s)) return s;
  if (WIN_TZ[s]) return WIN_TZ[s];
  const m = /([A-Za-z_]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?)$/.exec(s);   // /mozilla.org/20070129_1/Europe/Amsterdam
  if (m && T.validTz(m[1])) return m[1];
  return fallback;
}

// a DTSTART-like property → { value: stored form, allDay, tz }
function when(p, fallbackTz) {
  if (!p) return null;
  const v = p.value.trim().split(',')[0];
  if (p.params.VALUE === 'DATE' || /^\d{8}$/.test(v)) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(v);
    return m ? { value: `${m[1]}-${m[2]}-${m[3]}`, allDay: true, tz: tzName(p.params.TZID, fallbackTz) } : null;
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z?)$/.exec(v);
  if (!m) return null;
  if (m[7] === 'Z') return { value: T.isoUtc(new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)))), allDay: false, tz: tzName(p.params.TZID, fallbackTz) };
  const tz = tzName(p.params.TZID, fallbackTz);
  return { value: T.isoUtc(T.fromLocal(`${m[1]}-${m[2]}-${m[3]}`, +m[4] * 60 + +m[5], tz)), allDay: false, tz };
}
// every value of a list property (EXDATE:a,b) in the stored form
function whenAll(list, fallbackTz) {
  const out = [];
  for (const p of list) for (const v of p.value.split(',')) { const w = when({ ...p, value: v }, fallbackTz); if (w) out.push(w.value); }
  return out;
}
// "-PT15M" → -15 (minutes); null when unreadable
function minutesOf(d) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(d || '').trim());
  if (!m) return null;
  const v = (+(m[2] || 0)) * 10080 + (+(m[3] || 0)) * 1440 + (+(m[4] || 0)) * 60 + (+(m[5] || 0)) + Math.round((+(m[6] || 0)) / 60);
  return m[1] === '-' ? -v : v;
}

const STATUS = { CONFIRMED: 'confirmed', TENTATIVE: 'tentative', CANCELLED: 'cancelled' };
const PARTSTAT = { 'NEEDS-ACTION': 'needs-action', ACCEPTED: 'accepted', DECLINED: 'declined', TENTATIVE: 'tentative', DELEGATED: 'needs-action' };

/**
 * A calendar file → { name, color, events: [...] } where each event is
 *   { uid, title, description, location, start_at, end_at, all_day, tz, rrule, exdates, recurrence_id, status, url,
 *     busy, private, color, seq, alarms: [minutes before], organizer, attendees: [{ email, name, status }] }
 * Changed occurrences (RECURRENCE-ID) come as their own events with recurrence_id set.
 */
function parse(text, { tz: fallbackTz = 'UTC', max = 20000 } = {}) {
  const root = tree(text);
  const cal = root.children.find((c) => c.type === 'VCALENDAR') || root;
  const out = { name: unescText((prop(cal, 'X-WR-CALNAME') || prop(cal, 'NAME') || {}).value || ''), color: ((prop(cal, 'X-APPLE-CALENDAR-COLOR') || prop(cal, 'COLOR') || {}).value || '').trim(), method: ((prop(cal, 'METHOD') || {}).value || '').trim().toUpperCase(), events: [] };
  for (const c of cal.children.filter((x) => x.type === 'VEVENT')) {
    if (out.events.length >= max) break;
    const s = when(prop(c, 'DTSTART'), fallbackTz);
    if (!s) continue;
    let e = when(prop(c, 'DTEND'), s.tz);
    if (!e) {
      const dur = minutesOf((prop(c, 'DURATION') || {}).value);
      if (dur != null) e = { value: s.allDay ? T.addDays(s.value, Math.max(1, Math.round(dur / 1440))) : T.isoUtc(new Date(Date.parse(s.value) + dur * 60000)) };
      else e = { value: s.allDay ? T.addDays(s.value, 1) : s.value };
    }
    if (s.allDay && !T.DATE.test(e.value)) e = { value: T.addDays(s.value, 1) };
    if (!s.allDay && T.DATE.test(e.value)) e = { value: s.value };
    if (s.allDay && e.value <= s.value) e = { value: T.addDays(s.value, 1) };
    if (!s.allDay && Date.parse(e.value) < Date.parse(s.value)) e = { value: s.value };
    const rid = when(prop(c, 'RECURRENCE-ID'), s.tz);
    const alarms = [];
    for (const a of c.children.filter((x) => x.type === 'VALARM')) {
      const tr = prop(a, 'TRIGGER');
      if (!tr || tr.params.VALUE === 'DATE-TIME' || (tr.params.RELATED || 'START').toUpperCase() !== 'START') continue;
      const m = minutesOf(tr.value);
      if (m != null && m <= 1440 && -m <= 40320) alarms.push(-m);
    }
    const mail = (v) => String(v || '').replace(/^mailto:/i, '').trim().toLowerCase();
    const org = prop(c, 'ORGANIZER');
    out.events.push({
      uid: String((prop(c, 'UID') || {}).value || '').trim().slice(0, 255),
      title: unescText((prop(c, 'SUMMARY') || {}).value || '').slice(0, 300),
      description: unescText((prop(c, 'DESCRIPTION') || {}).value || '').slice(0, 20000),
      location: unescText((prop(c, 'LOCATION') || {}).value || '').slice(0, 500),
      start_at: s.value, end_at: e.value, all_day: s.allDay, tz: s.tz,
      rrule: RR.clean((prop(c, 'RRULE') || {}).value || ''),
      exdates: whenAll(props(c, 'EXDATE'), s.tz),
      recurrence_id: rid ? rid.value : null,
      status: STATUS[String((prop(c, 'STATUS') || {}).value || '').trim().toUpperCase()] || 'confirmed',
      url: /^https?:\/\//i.test(((prop(c, 'URL') || {}).value || '').trim()) ? prop(c, 'URL').value.trim().slice(0, 1000) : '',
      busy: String((prop(c, 'TRANSP') || {}).value || '').trim().toUpperCase() !== 'TRANSPARENT',
      private: ['PRIVATE', 'CONFIDENTIAL'].includes(String((prop(c, 'CLASS') || {}).value || '').trim().toUpperCase()),
      color: /^#[0-9a-f]{6}$/i.test(((prop(c, 'COLOR') || {}).value || '').trim()) ? prop(c, 'COLOR').value.trim() : '',
      seq: parseInt((prop(c, 'SEQUENCE') || {}).value, 10) || 0,
      alarms: [...new Set(alarms)].slice(0, 5),
      organizer: org ? { email: mail(org.value), name: org.params.CN || '' } : null,
      attendees: props(c, 'ATTENDEE').slice(0, 200).map((a) => ({ email: mail(a.value), name: a.params.CN || '', status: PARTSTAT[String(a.params.PARTSTAT || '').toUpperCase()] || 'needs-action' })).filter((a) => a.email),
    });
  }
  return out;
}

module.exports = { calendar, vevent, vtimezone, parse, tree, escText, unescText, fold, minutesOf, durationOf, tzName };
