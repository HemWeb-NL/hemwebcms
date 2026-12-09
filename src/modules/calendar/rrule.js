'use strict';
// Repeating events: the part of iCalendar's RRULE that calendar apps use (RFC 5545 3.3.10):
//   FREQ=DAILY|WEEKLY|MONTHLY|YEARLY, INTERVAL, COUNT, UNTIL, BYDAY (MO, 2TU, -1FR), BYMONTHDAY, BYMONTH, BYSETPOS.
// Occurrences repeat at the same local time in the event's time zone. Each occurrence is known by its original start
// (its "key": the UTC start, or the date for all-day events), which EXDATE and RECURRENCE-ID refer to.
const T = require('./time');

const WD = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const FREQS = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];

function parse(str) {
  if (!str) return null;
  const r = { freq: null, interval: 1, count: null, until: null, byday: [], bymonthday: [], bymonth: [], bysetpos: [] };
  for (const part of String(str).replace(/^RRULE:/i, '').split(';')) {
    const [k, v = ''] = part.split('=');
    const key = k.trim().toUpperCase(), val = v.trim().toUpperCase();
    if (key === 'FREQ') r.freq = FREQS.includes(val) ? val : null;
    else if (key === 'INTERVAL') r.interval = Math.max(1, Math.min(1000, parseInt(val, 10) || 1));
    else if (key === 'COUNT') r.count = Math.max(1, Math.min(5000, parseInt(val, 10) || 1));
    else if (key === 'UNTIL') r.until = untilOf(val);
    else if (key === 'BYDAY') r.byday = val.split(',').map((x) => /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(x.trim())).filter(Boolean).map((m) => ({ n: m[1] ? parseInt(m[1], 10) : 0, wd: WD.indexOf(m[2]) }));
    else if (key === 'BYMONTHDAY') r.bymonthday = val.split(',').map((x) => parseInt(x, 10)).filter((n) => n && Math.abs(n) <= 31);
    else if (key === 'BYMONTH') r.bymonth = val.split(',').map((x) => parseInt(x, 10)).filter((n) => n >= 1 && n <= 12);
    else if (key === 'BYSETPOS') r.bysetpos = val.split(',').map((x) => parseInt(x, 10)).filter((n) => n && Math.abs(n) <= 366);
  }
  return r.freq ? r : null;
}

// UNTIL as a moment (a date means the end of that day, so an occurrence on it still counts)
function untilOf(v) {
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (m) return { date: `${m[1]}-${m[2]}-${m[3]}` };
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (m) return { at: Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]), date: `${m[1]}-${m[2]}-${m[3]}` };
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) { const t = Date.parse(v); return isNaN(t) ? null : { at: t, date: v.slice(0, 10) }; }
  return null;
}

// back to text, with the parts in a fixed order
function stringify(r) {
  if (!r || !r.freq) return '';
  const out = [`FREQ=${r.freq}`];
  if (r.interval > 1) out.push(`INTERVAL=${r.interval}`);
  if (r.until) out.push(`UNTIL=${r.until.at != null ? new Date(r.until.at).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '') : r.until.date.replace(/-/g, '')}`);
  else if (r.count) out.push(`COUNT=${r.count}`);
  if (r.byday.length) out.push('BYDAY=' + r.byday.map((b) => (b.n ? b.n : '') + WD[b.wd]).join(','));
  if (r.bymonthday.length) out.push('BYMONTHDAY=' + r.bymonthday.join(','));
  if (r.bymonth.length) out.push('BYMONTH=' + r.bymonth.join(','));
  if (r.bysetpos.length) out.push('BYSETPOS=' + r.bysetpos.join(','));
  return out.join(';');
}
// a rule that is kept as given, cleaned: unknown parts dropped; '' when it isn't a rule
const clean = (str) => stringify(parse(str));

// the days of one month that match the rule (sorted); d0: the start's day of the month
function monthDays(y, m, r, d0) {
  const dim = T.daysIn(y, m);
  let days = [];
  if (r.byday.length) {
    for (const b of r.byday) {
      const all = [];
      for (let d = 1; d <= dim; d++) if (T.dowOf(T.dateOf(y, m, d)) === b.wd) all.push(d);
      if (!b.n) days.push(...all);
      else { const d = b.n > 0 ? all[b.n - 1] : all[all.length + b.n]; if (d) days.push(d); }
    }
    if (r.bymonthday.length) {
      const md = r.bymonthday.map((n) => (n < 0 ? dim + n + 1 : n));
      days = days.filter((d) => md.includes(d));
    }
  } else if (r.bymonthday.length) {
    days = r.bymonthday.map((n) => (n < 0 ? dim + n + 1 : n)).filter((d) => d >= 1 && d <= dim);
  } else if (d0 <= dim) days = [d0];
  days = [...new Set(days)].sort((a, b) => a - b);
  if (r.bysetpos.length) days = pick(days, r.bysetpos);
  return days.map((d) => T.dateOf(y, m, d));
}
const pick = (list, pos) => [...new Set(pos.map((p) => (p > 0 ? list[p - 1] : list[list.length + p])).filter((x) => x !== undefined))].sort((a, b) => (a < b ? -1 : 1));

// the dates of the series, in order, from the start date on
function* dates(start, r, endDate = '9999-12-31') {
  const [y0, m0, d0] = start.split('-').map(Number);
  const wd0 = T.dowOf(start);
  const step = r.interval;
  for (let k = 0; k < 200000; k++) {
    let list;
    if (r.freq === 'DAILY') { list = [T.addDays(start, k * step)]; if (list[0] > endDate) return; }
    else if (r.freq === 'WEEKLY') {
      const monday = T.addDays(start, -wd0 + 7 * k * step);
      if (monday > endDate) return;
      const wds = r.byday.length ? [...new Set(r.byday.map((b) => b.wd))].sort() : [wd0];
      list = wds.map((w) => T.addDays(monday, w));
      if (r.bysetpos.length) list = pick(list, r.bysetpos);
    } else if (r.freq === 'MONTHLY') {
      const mi = m0 - 1 + k * step, y = y0 + Math.floor(mi / 12), m = (mi % 12) + 1;
      if (T.dateOf(y, m, 1) > endDate) return;
      if (r.bymonth.length && !r.bymonth.includes(m)) continue;
      list = monthDays(y, m, r, d0);
    } else {
      const y = y0 + k * step;
      if (T.dateOf(y, 1, 1) > endDate) return;
      const months = r.bymonth.length ? r.bymonth.slice().sort((a, b) => a - b) : [m0];
      list = months.flatMap((m) => monthDays(y, m, { ...r, bysetpos: [] }, d0));
      if (r.bysetpos.length) list = pick(list, r.bysetpos);
    }
    if (r.freq === 'DAILY' && r.bymonth.length && !r.bymonth.includes(+list[0].slice(5, 7))) continue;
    for (const d of list) if (d >= start) yield d;
  }
}

/**
 * The occurrences of an event between from and to (moments as ms or ISO strings).
 * ev: { start_at, end_at, all_day, tz, rrule, exdates: [key] }
 * → [{ key, start, end }] in the stored form ('YYYY-MM-DD' or UTC); a one-off event is its own single occurrence.
 */
function expand(ev, from, to, { limit = 2000 } = {}) {
  const tz = T.validTz(ev.tz) ? ev.tz : 'UTC';
  const lo = typeof from === 'number' ? from : Date.parse(from), hi = typeof to === 'number' ? to : Date.parse(to);
  const allDay = !!ev.all_day;
  const s0 = T.ms(ev.start_at, tz), e0 = Math.max(s0, T.ms(ev.end_at || ev.start_at, tz));
  const out = [];
  const r = parse(ev.rrule);
  if (!r) {
    if (e0 > lo && s0 < hi || (s0 === e0 && s0 >= lo && s0 < hi)) out.push({ key: ev.start_at, start: ev.start_at, end: ev.end_at || ev.start_at });
    return out;
  }
  const ex = new Set(ev.exdates || []);
  const spanDays = allDay ? Math.max(1, T.daysBetween(ev.start_at, ev.end_at || T.addDays(ev.start_at, 1))) : 0;
  const durMs = e0 - s0;
  const startDate = allDay ? ev.start_at : T.parts(new Date(s0), tz).date;
  const startMin = allDay ? 0 : T.parts(new Date(s0), tz).min;
  const untilAt = r.until ? (r.until.at != null ? r.until.at : T.fromLocal(T.addDays(r.until.date, 1), 0, tz).getTime() - 1) : Infinity;
  let n = 0;
  for (const d of dates(startDate, r, isFinite(hi) ? T.addDays(new Date(hi).toISOString().slice(0, 10), 2) : undefined)) {
    const st = allDay ? T.fromLocal(d, 0, tz).getTime() : T.fromLocal(d, startMin, tz).getTime();
    if (st > untilAt) break;
    if (r.count && ++n > r.count) break;
    if (st >= hi) break;
    const key = allDay ? d : T.isoUtc(new Date(st));
    if (ex.has(key)) continue;
    const en = allDay ? T.fromLocal(T.addDays(d, spanDays), 0, tz).getTime() : st + durMs;
    if (en > lo || (en === st && st >= lo)) {
      out.push(allDay ? { key, start: d, end: T.addDays(d, spanDays) } : { key, start: key, end: T.isoUtc(new Date(en)) });
      if (out.length >= limit) break;
    }
  }
  return out;
}

// the occurrence keys of a series before one occurrence (for "this and the following": the old series ends before it)
function untilBefore(ev, key) {
  const tz = T.validTz(ev.tz) ? ev.tz : 'UTC';
  if (ev.all_day) return { date: T.addDays(key, -1) };
  return { at: Date.parse(key) - 1000, date: T.parts(new Date(Date.parse(key) - 1000), tz).date };
}

// a short description of a rule for people, in English or Dutch ("Every week on Monday and Wednesday, 10 times")
const WORDS = {
  en: { day: ['day', 'days'], week: ['week', 'weeks'], month: ['month', 'months'], year: ['year', 'years'], every: 'Every', on: 'on', onThe: 'on the', and: 'and', times: 'times', until: 'until', last: 'last',
    names: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], nth: ['first', 'second', 'third', 'fourth', 'fifth'], weekdays: 'Every weekday', monthDay: 'on day',
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] },
  nl: { day: ['dag', 'dagen'], week: ['week', 'weken'], month: ['maand', 'maanden'], year: ['jaar', 'jaar'], every: 'Elke', on: 'op', onThe: 'op de', and: 'en', times: 'keer', until: 'tot', last: 'laatste',
    names: ['maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag', 'zondag'], nth: ['eerste', 'tweede', 'derde', 'vierde', 'vijfde'], weekdays: 'Elke werkdag', monthDay: 'op dag',
    months: ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'] },
};
function describe(str, lang = 'en') {
  const r = parse(str);
  if (!r) return '';
  const w = WORDS[String(lang).toLowerCase().startsWith('nl') ? 'nl' : 'en'];
  const nl = w === WORDS.nl;
  const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} ${w.and} ${xs[xs.length - 1]}` : xs[0]);
  const unit = { DAILY: w.day, WEEKLY: w.week, MONTHLY: w.month, YEARLY: w.year }[r.freq];
  // "Elke" goes with de-words, "Elk" with het-words (jaar)
  const every = nl && r.freq === 'YEARLY' && r.interval === 1 ? 'Elk' : nl && r.interval > 1 ? 'Om de' : w.every;
  let s = r.interval > 1 ? `${every} ${r.interval} ${unit[1]}` : `${every} ${unit[0]}`;
  const days = [...new Set(r.byday.filter((b) => !b.n).map((b) => b.wd))].sort();
  if (r.freq === 'WEEKLY' && r.interval === 1 && days.join() === '0,1,2,3,4') s = w.weekdays;
  else if (days.length && !r.byday.some((b) => b.n)) s += ` ${w.on} ${list(days.map((d) => w.names[d]))}`;
  if (r.byday.some((b) => b.n)) s += ` ${w.onThe} ${list(r.byday.filter((b) => b.n).map((b) => `${b.n === -1 ? w.last : w.nth[b.n - 1] || b.n} ${w.names[b.wd]}`))}`;
  if (r.bymonthday.length) s += ` ${w.monthDay} ${list(r.bymonthday.map(String))}`;
  if (r.bymonth.length) s += ` (${list(r.bymonth.map((m) => w.months[m - 1]))})`;
  if (r.count) s += `, ${r.count} ${w.times}`;
  else if (r.until) { const [y, m, d] = r.until.date.split('-').map(Number); s += `, ${w.until} ${d} ${w.months[m - 1]} ${y}`; }
  return s;
}

module.exports = { parse, stringify, clean, expand, untilBefore, describe, WD };
