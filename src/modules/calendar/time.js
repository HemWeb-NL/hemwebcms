'use strict';
// Dates and times for the calendar. Timed events are kept in UTC ('2026-12-09T09:00:00Z') with the time zone they were
// planned in (recurring events repeat at the same local time across summer and winter time); all-day events are kept
// as dates ('2026-12-09'), the end date not included, as in iCalendar.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?Z$/;

function validTz(tz) {
  if (!tz || typeof tz !== 'string' || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }).format(0); return true; } catch { return false; }
}

const fmtCache = new Map();
function formatter(tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    fmtCache.set(tz, f);
  }
  return f;
}

// the local date and time of a moment in a time zone
function parts(date, tz) {
  const p = {};
  for (const x of formatter(tz).formatToParts(date)) p[x.type] = x.value;
  const y = +p.year, m = +p.month, d = +p.day, H = +p.hour % 24, M = +p.minute, S = +p.second;
  const iso = `${p.year}-${p.month}-${p.day}`;
  return { y, m, d, H, M, S, date: iso, min: H * 60 + M, dow: dowOf(iso) };
}

// minutes the time zone is ahead of UTC at that moment
function offsetMin(date, tz) {
  const p = parts(date, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.H, p.M, p.S);
  return Math.round((asUtc - (date.getTime() - date.getMilliseconds())) / 60000);
}

// the moment of a local date and time ('2026-03-29', 150 minutes) in a time zone; a time that doesn't exist (the hour
// skipped in spring) moves forward, as clocks do
function fromLocal(iso, min, tz) {
  const [y, m, d] = iso.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, Math.floor(min / 60), min % 60, 0);
  const o1 = offsetMin(new Date(guess), tz);
  let t = guess - o1 * 60000;
  const o2 = offsetMin(new Date(t), tz);
  if (o2 !== o1) {
    const t2 = guess - o2 * 60000;
    t = offsetMin(new Date(t2), tz) === o2 ? t2 : Math.max(t, t2);
  }
  return new Date(t);
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
const isoUtc = (date) => new Date(Math.floor(date.getTime() / 1000) * 1000).toISOString().replace('.000Z', 'Z');
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dowOf = (iso) => (new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7;   // 0 = Monday
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const dateOf = (y, m, d) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);

// a start or end as the API accepts it → the stored form ('YYYY-MM-DD' for all day, UTC otherwise); null when invalid
function normalize(value, allDay, tz) {
  const s = String(value == null ? '' : value).trim();
  if (allDay) {
    if (DATE.test(s)) return s;
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return s.slice(0, 10);
    return null;
  }
  if (UTC.test(s) || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?[+-]\d{2}:?\d{2}$/.test(s)) {
    const d = new Date(s);
    return isNaN(d) ? null : isoUtc(d);
  }
  // a local time without a zone: in the event's time zone
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (m) return isoUtc(fromLocal(m[1], +m[2] * 60 + +m[3], tz));
  if (DATE.test(s)) return isoUtc(fromLocal(s, 0, tz));
  return null;
}

// the moment an occurrence starts or ends, as a number (all-day dates at midnight in the time zone)
function ms(value, tz) {
  if (DATE.test(value)) return fromLocal(value, 0, tz).getTime();
  return Date.parse(value);
}

module.exports = { DATE, UTC, validTz, parts, offsetMin, fromLocal, isoUtc, addDays, dowOf, daysIn, dateOf, daysBetween, normalize, ms, pad };
