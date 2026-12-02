'use strict';
// Local selling: opening hours (and ordering only while open), delivery areas by postal code, a minimum age, Dutch
// addresses looked up from the postal code and house number (PDOK Locatieserver, the government's free address
// service), and a map of the delivery area (postal code areas from CBS through PDOK). Pure functions where possible,
// so the rules are easy to test; the shop module (index.js) uses them at checkout.

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_NAMES = {
  en: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  nl: ['maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag', 'zondag'],
};
const lang2 = (l) => (String(l || '').toLowerCase().startsWith('nl') ? 'nl' : 'en');
const err = (status, message) => Object.assign(new Error(message), { status });

// ---------------------------------------------------------------- opening hours
// hours = { tz, week: { mon: [['16:00', '23:00']], …, sun: [] }, exceptions: [{ date: 'YYYY-MM-DD', ranges: [], note }] }
// A range that ends at or before it starts runs past midnight ('20:00'–'02:00' closes at 2 at night, the next day).
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const toMin = (t) => { const m = TIME.exec(String(t || '').trim()); return m ? +m[1] * 60 + +m[2] : null; };
const fmt = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

function cleanRanges(list, what) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const r of list.slice(0, 4)) {
    const [a, b] = Array.isArray(r) ? r : [r && r.open, r && r.close];
    if ((a === '' || a == null) && (b === '' || b == null)) continue;
    const s = toMin(a), e = toMin(b === '24:00' ? '00:00' : b);
    if (s === null || e === null) throw err(400, `Opening hours (${what}): use times like 09:00 and 17:30`);
    if (s === e) throw err(400, `Opening hours (${what}): a time range cannot start and end at the same time`);
    out.push([fmt(s), fmt(e)]);
  }
  return out.sort((x, y) => toMin(x[0]) - toMin(y[0]));
}

function validTz(tz) {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }).format(0); return true; } catch { return false; }
}

// what the admin sends → a clean schedule (throws 400 with a readable message)
function normalizeHours(input) {
  if (!input || typeof input !== 'object') return null;
  const tz = validTz(input.tz) ? String(input.tz) : 'Europe/Amsterdam';
  const week = {};
  for (const d of DAYS) week[d] = cleanRanges(input.week && input.week[d], d);
  const exceptions = [];
  for (const x of (Array.isArray(input.exceptions) ? input.exceptions : []).slice(0, 100)) {
    if (!x || !/^\d{4}-\d{2}-\d{2}$/.test(String(x.date || ''))) continue;
    exceptions.push({ date: x.date, ranges: cleanRanges(x.ranges, x.date), note: String(x.note || '').slice(0, 120) });
  }
  exceptions.sort((a, b) => a.date.localeCompare(b.date));
  return { tz, week, exceptions };
}
const hasHours = (h) => !!h && DAYS.some((d) => (h.week[d] || []).length) ;

// the local date and minute in the shop's time zone
function localParts(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
    .formatToParts(date).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute, dow: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday) };
}
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dowOf = (iso) => (new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7;

// the ranges of one calendar day (an exception replaces the weekday)
function rangesOn(h, iso) {
  const x = (h.exceptions || []).find((e) => e.date === iso);
  return { ranges: x ? x.ranges : (h.week[DAYS[dowOf(iso)]] || []), exception: x || null };
}

/**
 * openState(hours, now) → { configured, open, until, next: { date, time, day } | null, today: [[open, close]], note }
 * until: the closing time when open; next: the next opening when closed (within two weeks).
 */
function openState(h, now = new Date()) {
  if (!hasHours(h) && !(h && (h.exceptions || []).length)) return { configured: false, open: true, until: null, next: null, today: [] };
  const L = localParts(now, h.tz);
  const today = rangesOn(h, L.date), yesterday = rangesOn(h, addDays(L.date, -1));
  // a range of yesterday that runs past midnight
  for (const [a, b] of yesterday.ranges) if (toMin(b) <= toMin(a) && L.min < toMin(b)) return { configured: true, open: true, until: b, next: null, today: today.ranges, note: today.exception ? today.exception.note : '' };
  for (const [a, b] of today.ranges) {
    const s = toMin(a), e = toMin(b);
    if (e > s ? L.min >= s && L.min < e : L.min >= s) return { configured: true, open: true, until: b, next: null, today: today.ranges, note: today.exception ? today.exception.note : '' };
  }
  let next = null;
  for (let i = 0; i < 15 && !next; i++) {
    const iso = addDays(L.date, i);
    for (const [a] of rangesOn(h, iso).ranges) if (i > 0 || toMin(a) > L.min) { next = { date: iso, time: a, day: i, dow: dowOf(iso) }; break; }
  }
  return { configured: true, open: false, until: null, next, today: today.ranges, note: today.exception ? today.exception.note : '' };
}

// "today at 16:00", "tomorrow at 16:00", "Friday at 16:00", "on 27-12 at 12:00"
function nextLabel(next, lang) {
  if (!next) return '';
  const l = lang2(lang);
  const at = l === 'nl' ? 'om' : 'at';
  if (next.day === 0) return l === 'nl' ? `vandaag om ${next.time}` : `today at ${next.time}`;
  if (next.day === 1) return l === 'nl' ? `morgen om ${next.time}` : `tomorrow at ${next.time}`;
  if (next.day < 7) return `${DAY_NAMES[l][next.dow]} ${at} ${next.time}`;
  const [y, m, d] = next.date.split('-');
  return l === 'nl' ? `op ${+d}-${+m}-${y} om ${next.time}` : `on ${y}-${m}-${d} at ${next.time}`;
}

// the week as lines ("Monday – Friday 16:00–23:00"), consecutive days with the same hours together
function weekLines(h, lang) {
  if (!hasHours(h)) return [];
  const l = lang2(lang), names = DAY_NAMES[l];
  const txt = (r) => (r.length ? r.map(([a, b]) => `${a}–${b}`).join(', ') : (l === 'nl' ? 'gesloten' : 'closed'));
  const out = [];
  let i = 0;
  while (i < 7) {
    let j = i;
    while (j + 1 < 7 && txt(h.week[DAYS[j + 1]]) === txt(h.week[DAYS[i]])) j++;
    const label = i === j ? names[i] : `${names[i]} – ${names[j]}`;
    out.push({ days: label.charAt(0).toUpperCase() + label.slice(1), hours: txt(h.week[DAYS[i]]), closed: !h.week[DAYS[i]].length });
    i = j + 1;
  }
  return out;
}

// ---------------------------------------------------------------- delivery areas (Dutch 4-digit postal codes)
// areas = [{ name, from: 2600, to: 2629, active: true }]
function normalizePostcode(input, country = 'NL') {
  const pc = String(input || '').toUpperCase().replace(/\s+/g, '');
  if (String(country || 'NL').toUpperCase() !== 'NL') return pc.slice(0, 12) || null;
  return /^[1-9][0-9]{3}[A-Z]{2}$/.test(pc) ? pc : null;
}
const formatPostcode = (pc) => (pc && /^\d{4}[A-Z]{2}$/.test(pc) ? `${pc.slice(0, 4)} ${pc.slice(4)}` : pc || '');

function normalizeAreas(list) {
  const out = [];
  for (const a of (Array.isArray(list) ? list : []).slice(0, 300)) {
    if (!a) continue;
    const name = String(a.name || '').trim().slice(0, 80);
    const from = parseInt(a.from, 10), to = a.to === '' || a.to == null ? from : parseInt(a.to, 10);
    if (!name && !from) continue;
    if (!name) throw err(400, 'Give every delivery area a name');
    if (!(from >= 1000 && from <= 9999) || !(to >= 1000 && to <= 9999)) throw err(400, `Delivery area ${name}: postal codes are four digits, from 1000 to 9999`);
    if (to < from) throw err(400, `Delivery area ${name}: the last postal code is lower than the first`);
    out.push({ name, from, to, active: a.active !== false });
  }
  return out;
}

// the smallest active area that holds the postal code (Ypenburg before The Hague)
function areaFor(areas, postcode) {
  const n = parseInt(String(postcode || '').replace(/\s/g, '').slice(0, 4), 10);
  if (!n) return null;
  return (areas || []).filter((a) => a.active !== false && n >= a.from && n <= a.to).sort((a, b) => (a.to - a.from) - (b.to - b.from))[0] || null;
}
function areaNames(areas) { return [...new Set((areas || []).filter((a) => a.active !== false).map((a) => a.name))]; }

// ---------------------------------------------------------------- minimum age
function ageOn(birthdate, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthdate || ''));
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  if (y < 1900 || dt > now) return null;
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() + 1 < mo || (now.getUTCMonth() + 1 === mo && now.getUTCDate() < d)) age--;
  return age;
}

// ---------------------------------------------------------------- Dutch addresses (PDOK Locatieserver)
const PDOK_URL = () => process.env.HEMWEB_PDOK_URL || 'https://api.pdok.nl/bzk/locatieserver/search/v3_1/free';
const cache = new Map();
const normAddition = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// "Markt 87", "Markt 87A", "Markt 87-2" → { street, number, addition }
function splitStreet(s) {
  const m = /^(.*?)[\s,]+(\d{1,5})\s*[-\s]?\s*([a-zA-Z0-9]{0,6})\s*$/.exec(String(s || '').trim());
  return m ? { street: m[1].trim(), number: +m[2], addition: m[3] || '' } : { street: String(s || '').trim(), number: null, addition: '' };
}

// → { found, street, city, additions[] }; throws when PDOK cannot be reached
async function lookupAddress(postcode, number) {
  const pc = normalizePostcode(postcode), nr = parseInt(number, 10);
  if (!pc || !(nr > 0 && nr < 100000)) return { found: false, additions: [] };
  const key = `${pc}-${nr}`;
  const hit = cache.get(key);
  if (hit && hit.t > Date.now() - 6 * 3600e3) return hit.v;
  const q = new URLSearchParams({ q: `postcode:${pc} and huisnummer:${nr}`, fq: 'type:adres', fl: 'straatnaam,huisnummer,huisletter,huisnummertoevoeging,postcode,woonplaatsnaam', rows: '50' });
  const res = await fetch(`${PDOK_URL()}?${q}`, { signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`PDOK answered ${res.status}`);
  const data = await res.json();
  const docs = ((data.response && data.response.docs) || []).filter((d) => String(d.postcode).toUpperCase() === pc && Number(d.huisnummer) === nr);
  const v = docs.length
    ? { found: true, street: docs[0].straatnaam, city: docs[0].woonplaatsnaam,
      additions: [...new Set(docs.map((d) => `${d.huisletter || ''}${d.huisnummertoevoeging ? `-${d.huisnummertoevoeging}` : ''}`))].sort((a, b) => a.localeCompare(b, 'nl', { numeric: true })) }
    : { found: false, additions: [] };
  cache.set(key, { t: Date.now(), v });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return v;
}
const matchAddition = (additions, input) => (additions || []).find((a) => normAddition(a) === normAddition(input));

// ---------------------------------------------------------------- map of the delivery area
// Postal code areas (4 digits) from CBS through PDOK (CC BY 4.0), fetched once for the box around the areas,
// simplified and kept in data/cache/pc4-<box>.json. Drawn as an SVG on the server: no map tiles, no scripts.
const fs = require('fs');
const path = require('path');
const PC4_URL = () => process.env.HEMWEB_PC4_URL || 'https://api.pdok.nl/cbs/postcode4/ogc/v1/collections/postcode4/items';
let shapeMem = { key: '', shapes: null }, loading = null;

function simplify(points, tol) {
  if (points.length < 5) return points;
  const sq = tol * tol, keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = points[a], [bx, by] = points[b];
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    let max = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i];
      let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0; t = Math.max(0, Math.min(1, t));
      const ex = ax + t * dx - px, ey = ay + t * dy - py, dd = ex * ex + ey * ey;
      if (dd > max) { max = dd; idx = i; }
    }
    if (max > sq && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return points.filter((_, i) => keep[i]);
}
const polygonsOf = (g) => (!g ? [] : (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [])
  .map((rings) => rings.map((r) => simplify(r, 0.00015).map((p) => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5])).filter((r) => r.length >= 4)).filter((r) => r.length));

async function downloadShapes(bbox) {
  const out = {};
  let url = `${PC4_URL()}?f=json&limit=1000&bbox=${bbox}`;
  for (let page = 0; url && page < 20; page++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { Accept: 'application/geo+json, application/json' } });
    if (!res.ok) throw new Error(`PDOK answered ${res.status}`);
    const data = await res.json();
    for (const f of data.features || []) {
      const pc = Number(f.properties && f.properties.postcode);
      if (pc) out[pc] = (out[pc] || []).concat(polygonsOf(f.geometry));
    }
    const nxt = (data.links || []).find((l) => l.rel === 'next');
    url = nxt ? nxt.href : null;
  }
  if (!Object.keys(out).length) throw new Error('no postal code areas received');
  return out;
}

// shapes for a box ("minLon,minLat,maxLon,maxLat"), from memory, the cache file or PDOK (in the background)
function shapesFor(bbox, dataDir) {
  if (!/^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/.test(String(bbox || ''))) return null;
  if (shapeMem.key === bbox && shapeMem.shapes) return shapeMem.shapes;
  const file = path.join(dataDir, 'cache', `pc4-${bbox.replace(/[^0-9.,-]/g, '').replace(/,/g, '_')}.json`);
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    shapeMem = { key: bbox, shapes: c.shapes };
    if (Date.now() - c.at < 180 * 86400e3) return c.shapes;
  } catch { /* not fetched yet */ }
  if (!loading) {
    loading = downloadShapes(bbox).then((s) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ at: Date.now(), bbox, shapes: s }));
      shapeMem = { key: bbox, shapes: s };
    }).catch((e) => console.warn('[shop] delivery map:', e.message)).finally(() => { loading = null; });
  }
  return shapeMem.key === bbox ? shapeMem.shapes : null;
}
const waitForShapes = () => loading || Promise.resolve();

// SVG of the postal code areas inside active delivery areas (others in the box drawn faintly for context)
function mapSvg(shapes, areas, { label = 'Delivery area', esc = (s) => s } = {}) {
  if (!shapes) return '';
  const active = (areas || []).filter((a) => a.active !== false);
  const inArea = (pc) => active.find((a) => pc >= a.from && pc <= a.to);
  const ins = Object.entries(shapes).filter(([pc]) => inArea(+pc));
  if (!ins.length) return '';
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [, polys] of ins) for (const rings of polys) for (const [x, y] of rings[0]) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const k = Math.cos(((minY + maxY) / 2) * Math.PI / 180); // longitude degrees are shorter up north
  const padX = (maxX - minX) * 0.06, padY = (maxY - minY) * 0.06;
  minX -= padX; maxX += padX; minY -= padY; maxY += padY;
  const W = 1000, H = Math.round(W * ((maxY - minY) / ((maxX - minX) * k)));
  const px = (x) => ((x - minX) / (maxX - minX) * W).toFixed(1), py = (y) => ((maxY - y) / (maxY - minY) * H).toFixed(1);
  const d = (polys) => polys.map((rings) => rings.map((r) => 'M' + r.map(([x, y]) => px(x) + ' ' + py(y)).join('L') + 'Z').join('')).join('');
  const inBox = (polys) => polys.some((rings) => rings[0].some(([x, y]) => x >= minX && x <= maxX && y >= minY && y <= maxY));
  const around = Object.entries(shapes).filter(([pc, p]) => !inArea(+pc) && inBox(p)).map(([, p]) => `<path d="${d(p)}"/>`).join('');
  // a label per area in its middle; bigger areas first, a label that would overlap one already placed is left out
  // (the name still shows when you point at the area)
  const placed = [], labels = [];
  const cands = [];
  for (const a of active) {
    const pts = ins.filter(([pc]) => inArea(+pc) === a).flatMap(([, p]) => p.map((r) => r[0])).flat();
    if (!pts.length) continue;
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    cands.push({ a, x: +px(cx), y: +py(cy), size: a.to - a.from });
  }
  cands.sort((p, q) => q.size - p.size);
  for (const c of cands) {
    const w = c.a.name.length * 9 + 8, hh = 20;
    const box = [c.x - w / 2, c.y - hh / 2, c.x + w / 2, c.y + hh / 2];
    if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
    placed.push(box);
    labels.push(`<text x="${c.x}" y="${c.y}" dominant-baseline="middle">${esc(c.a.name)}</text>`);
  }
  return `<svg class="dmap" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><g class="dmap__around">${around}</g><g class="dmap__in">${ins.map(([pc, p]) => `<path d="${d(p)}"><title>${pc} · ${esc(inArea(+pc).name)}</title></path>`).join('')}</g><g class="dmap__labels">${labels.join('')}</g></svg>`;
}
// the same areas as GeoJSON for the interactive map (Leaflet): every postal code in a delivery area, switched on or off
function mapGeoJSON(shapes, areas) {
  const list = (areas || []).slice().sort((a, b) => (b.active !== false) - (a.active !== false) || (a.to - a.from) - (b.to - b.from));
  const features = [];
  for (const [pcStr, polys] of Object.entries(shapes || {})) {
    const pc = +pcStr, a = list.find((x) => pc >= x.from && pc <= x.to);
    if (a) features.push({ type: 'Feature', properties: { postcode: pc, area: a.name, active: a.active !== false }, geometry: { type: 'MultiPolygon', coordinates: polys } });
  }
  return { type: 'FeatureCollection', features };
}
// the box around the areas' postal codes is not known before the shapes are; a site sets it once (Shop settings)
const DEFAULT_BOX = '3.2,50.7,7.3,53.6'; // the Netherlands

/**
 * Ordering ahead: the times a customer can choose for pick-up or delivery, within the opening hours.
 * slots(hours, now, { days, step, lead, last }) → [{ date: 'YYYY-MM-DD', day: 0 (today) | 1 | …, dow, times: ['12:00', …] }]
 *   days: how many days ahead (1 = today only, default 3); step: minutes between times (default 15); lead: minutes the
 *   kitchen needs at least (default 30); last: minutes before closing of the last time (default 0: up to closing time).
 * A range that runs past midnight is cut at midnight here (its night part belongs to the next calendar day's list).
 */
function slots(h, now = new Date(), { days = 3, step = 15, lead = 30, last = 0 } = {}) {
  if (!hasHours(h) && !(h && (h.exceptions || []).length)) return [];
  step = Math.max(5, Math.min(120, Math.round(+step) || 15));
  lead = Math.max(0, Math.min(24 * 60, Math.round(+lead) || 0));
  last = Math.max(0, Math.min(240, Math.round(+last) || 0));
  const L = localParts(now, h.tz);
  const out = [];
  for (let i = 0; i < Math.max(1, Math.min(14, +days || 3)); i++) {
    const iso = addDays(L.date, i), times = [];
    const earliest = i === 0 ? L.min + lead : (i === 1 ? Math.max(0, L.min + lead - 1440) : 0);
    for (const [a, b] of rangesOn(h, iso).ranges) {
      const start = toMin(a), endRaw = toMin(b), end = (endRaw <= start ? 1440 : endRaw) - last;
      let t = Math.max(start, Math.ceil(earliest / step) * step);
      if (t < start) t = start;
      for (; t <= end && t < 1440; t += step) times.push(fmt(t));
    }
    if (times.length) out.push({ date: iso, day: i, dow: dowOf(iso), times: [...new Set(times)].sort() });
  }
  return out;
}
// is "YYYY-MM-DDTHH:MM" one of the slots? → { date, time } or null
function slotOf(h, now, when, opts) {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})$/.exec(String(when || '').trim());
  if (!m) return null;
  const day = slots(h, now, opts).find((d) => d.date === m[1]);
  return day && day.times.includes(m[2]) ? { date: m[1], time: m[2], day: day.day, dow: day.dow } : null;
}
// "vandaag 18:30", "morgen 12:15", "vrijdag 5-12 13:00" / "today 18:30", …
function slotLabel(slot, lang) {
  if (!slot) return '';
  const l = lang2(lang), [, mo, d] = slot.date.split('-');
  if (slot.day === 0) return `${l === 'nl' ? 'vandaag' : 'today'} ${slot.time}`;
  if (slot.day === 1) return `${l === 'nl' ? 'morgen' : 'tomorrow'} ${slot.time}`;
  return `${DAY_NAMES[l][slot.dow]} ${+d}-${+mo} ${slot.time}`;
}

module.exports = {
  DAYS, DAY_NAMES, normalizeHours, hasHours, openState, nextLabel, weekLines, rangesOn, slots, slotOf, slotLabel,
  normalizePostcode, formatPostcode, normalizeAreas, areaFor, areaNames,
  ageOn, splitStreet, lookupAddress, matchAddition, normAddition,
  shapesFor, waitForShapes, mapSvg, mapGeoJSON, DEFAULT_BOX, _cache: cache,
};
