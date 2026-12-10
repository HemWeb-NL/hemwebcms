'use strict';
/*
 * When a schedule of Social media → Automatic posts: every N hours / days / weeks / months at a time of day, in the
 * site's time zone (TZ, as the posts use). Only arithmetic, no database, so it can be tested on its own.
 *
 *   spec(values)            the timing of a schedule, checked and normalised:
 *                           { every: 'hours'|'days'|'weeks'|'months', interval: 1.., at: 'HH:MM', weekday: 0-6 (0 = Sunday;
 *                           7 is Sunday too, so 1-7 from Monday works as well), monthday: 1-31 (past the end of a short
 *                           month: its last day) }
 *   next(spec, afterMs, prevMs?)   the first planned time after afterMs (ms). prevMs: the planned time it follows, so the
 *                           rhythm stays (every 2 weeks stays on its own weeks); without it the first slot from afterMs.
 *                           A local time stays the same across summer and winter time; "every N hours" counts real hours.
 */
const TZ = () => process.env.TZ || 'Europe/Amsterdam';
const EVERY = ['hours', 'days', 'weeks', 'months'];
const ALIAS = { hour: 'hours', day: 'days', week: 'weeks', month: 'months', hourly: 'hours', daily: 'days', weekly: 'weeks', monthly: 'months',
  uur: 'hours', uren: 'hours', dag: 'days', dagen: 'days', weken: 'weeks', maand: 'months', maanden: 'months' };
const DAYS = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, zondag: 0, maandag: 1, dinsdag: 2, woensdag: 3, donderdag: 4, vrijdag: 5, zaterdag: 6,
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const err = (status, message) => Object.assign(new Error(message), { status });

// the local calendar date and time of a moment
const fmt = () => new Intl.DateTimeFormat('en-GB', { timeZone: TZ(), hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' });
function parts(ms) {
  const p = Object.fromEntries(fmt().formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month - 1, d: +p.day, hh: +p.hour, mm: +p.minute, ss: +p.second, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
// minutes the time zone is ahead of UTC at that moment
function offsetMin(ms) { const p = parts(ms); return Math.round((Date.UTC(p.y, p.m, p.d, p.hh, p.mm, p.ss) - Math.floor(ms / 1000) * 1000) / 60000); }
// a local date and time (month 0-based; days past the end of a month roll over, as Date.UTC does) → ms
function localMs(y, m, d, hh, mm) {
  const guess = Date.UTC(y, m, d, hh, mm);
  const first = guess - offsetMin(guess) * 60000;
  return guess - offsetMin(first) * 60000;
}
const daysIn = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

function spec(v = {}) {
  let every = String(v.every || 'days').trim().toLowerCase();
  every = ALIAS[every] || every;
  if (!EVERY.includes(every)) throw err(400, 'Choose every how many hours, days, weeks or months');
  const interval = Math.round(+v.interval || 1);
  if (!(interval >= 1 && interval <= (every === 'hours' ? 168 : every === 'days' ? 365 : every === 'weeks' ? 52 : 24))) throw err(400, 'The number of hours, days, weeks or months is too large or too small');
  const at = String(v.at_time ?? v.at ?? '10:00').trim();
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(at);
  if (!m || +m[1] > 23 || +m[2] > 59) throw err(400, 'Fill in the time as hours:minutes, for example 10:00');
  let weekday = v.weekday;
  if (typeof weekday === 'string' && DAYS[weekday.trim().toLowerCase()] !== undefined) weekday = DAYS[weekday.trim().toLowerCase()];
  weekday = weekday === undefined || weekday === null || weekday === '' ? 1 : Math.round(+weekday);
  if (!(weekday >= 0 && weekday <= 7)) throw err(400, 'Choose a day of the week');
  weekday %= 7;
  const monthday = v.monthday === undefined || v.monthday === null || v.monthday === '' ? 1 : Math.round(+v.monthday);
  if (!(monthday >= 1 && monthday <= 31)) throw err(400, 'Choose a day of the month from 1 to 31');
  return { every, interval, at: `${m[1].padStart(2, '0')}:${m[2]}`, weekday, monthday };
}

function next(s, afterMs, prevMs) {
  s = spec(s);
  const [hh, mm] = s.at.split(':').map(Number);
  const N = s.interval;
  const prev = Number.isFinite(prevMs) ? prevMs : null;
  if (s.every === 'hours') {
    const step = N * 3600e3;
    let anchor = prev;
    if (anchor === null) { const p = parts(afterMs); anchor = localMs(p.y, p.m, p.d, hh, mm); }
    return anchor + (Math.floor((afterMs - anchor) / step) + 1) * step;
  }
  // a local date + days/months
  const at = (y, m, d) => localMs(y, m, d, hh, mm);
  if (s.every === 'days' || s.every === 'weeks') {
    const stepDays = s.every === 'days' ? N : 7 * N;
    let y, m, d;
    if (prev !== null) {
      ({ y, m, d } = parts(prev));
      d += stepDays;
    } else {
      ({ y, m, d } = parts(afterMs));
      if (s.every === 'weeks') { const wd = new Date(Date.UTC(y, m, d)).getUTCDay(); d += (s.weekday - wd + 7) % 7; }
      if (at(y, m, d) <= afterMs) d += s.every === 'days' ? 1 : 7;
    }
    // a slot that has passed (the server was off): the first one after afterMs in the same rhythm
    let t = at(y, m, d);
    for (let i = 0; t <= afterMs && i < 100000; i++) { d += stepDays; t = at(y, m, d); }
    return t;
  }
  // months
  const ym = (y, m) => { const yy = y + Math.floor(m / 12), mm2 = ((m % 12) + 12) % 12; return at(yy, mm2, Math.min(s.monthday, daysIn(yy, mm2))); };
  let { y, m } = parts(prev !== null ? prev : afterMs);
  if (prev !== null) m += N;
  else if (ym(y, m) <= afterMs) m += 1;
  let t = ym(y, m);
  for (let i = 0; t <= afterMs && i < 10000; i++) { m += N; t = ym(y, m); }
  return t;
}

module.exports = { spec, next, parts, localMs, offsetMin, EVERY, TZ };
