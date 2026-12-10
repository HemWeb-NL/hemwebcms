'use strict';
/*
 * What visitors search for (10 Dec 2026), for the report under Search in the admin: per day, language and query the
 * number of searches and the results they got. Nothing about the visitor: no IP address, no browser, no time of day,
 * and a query that looks like an e-mail address, a phone number or a code (an address, a hash, an order number) is
 * kept as [e-mail], [number] or [code]. Kept 90 days.
 */
const db = require('../../core/db');
const { fold } = require('./engine');

const KEEP_DAYS = 90;
const buffer = new Map();   // "day\u0000lang\u0000q" → { n, hits }
let timer = null;
let pruned = '';

/** A query as it is kept: folded, short, without what could say who someone is. */
function clean(q) {
  let s = fold(q).replace(/\s+/g, ' ').trim();
  if (!s) return '';
  s = s.replace(/\S+@\S+/g, '[e-mail]')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, '[number]')
    .replace(/\b(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{20,}\b/g, '[code]')
    .replace(/\b[0-9a-f]{20,}\b/g, '[code]');
  return s.slice(0, 80);
}

function log(q, lang, hits) {
  const s = clean(q);
  if (!s || s.length < 2) return;
  const day = new Date().toISOString().slice(0, 10);
  const key = `${day}\u0000${String(lang || '').slice(0, 5)}\u0000${s}`;
  const cur = buffer.get(key) || { n: 0, hits: 0 };
  cur.n++; cur.hits = Math.max(0, Math.min(100000, hits | 0));
  buffer.set(key, cur);
  if (buffer.size > 5000) flush();
  if (!timer) { timer = setTimeout(() => { timer = null; flush(); }, 10000); if (timer.unref) timer.unref(); }
}

function flush() {
  if (!buffer.size) return;
  const rows = [...buffer];
  buffer.clear();
  try {
    const d = db.get();
    const up = d.prepare(`INSERT INTO search_queries (day, lang, q, n, hits) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(day, lang, q) DO UPDATE SET n = n + excluded.n, hits = excluded.hits`);
    d.transaction(() => { for (const [key, v] of rows) { const [day, lang, q] = key.split('\u0000'); up.run(day, lang, q, v.n, v.hits); } })();
    const today = new Date().toISOString().slice(0, 10);
    if (pruned !== today) { pruned = today; d.prepare('DELETE FROM search_queries WHERE day < ?').run(new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10)); }
  } catch (e) { console.error('[search] could not keep the queries:', e.message); }
}

/** The report: the most searched queries and the ones without results, over the last `days` days. */
function report(days = 30) {
  flush();
  const since = new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10);
  try {
    const d = db.get();
    const top = d.prepare('SELECT q, SUM(n) n, MAX(hits) hits FROM search_queries WHERE day >= ? GROUP BY q ORDER BY n DESC, q LIMIT 25').all(since);
    const none = d.prepare('SELECT q, SUM(n) n FROM search_queries WHERE day >= ? GROUP BY q HAVING MAX(hits) = 0 ORDER BY n DESC, q LIMIT 25').all(since);
    const total = d.prepare('SELECT COALESCE(SUM(n), 0) n, COUNT(DISTINCT q) q FROM search_queries WHERE day >= ?').get(since);
    const zero = d.prepare('SELECT COALESCE(SUM(n), 0) n FROM search_queries WHERE day >= ? AND hits = 0').get(since);
    return { days, since, searches: total.n, queries: total.q, without: zero.n, top, none };
  } catch { return { days, since, searches: 0, queries: 0, without: 0, top: [], none: [] }; }
}

function clear() { buffer.clear(); try { db.get().prepare('DELETE FROM search_queries').run(); } catch { /* no table */ } }

const migration = {
  id: 'search_001_queries', version: '1.16.0', order: 75, description: 'Search: what visitors search for, per day (no IP addresses), for the report',
  up(d) {
    d.exec(`CREATE TABLE IF NOT EXISTS search_queries (day TEXT NOT NULL, lang TEXT NOT NULL DEFAULT '', q TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, hits INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, lang, q));
      CREATE INDEX IF NOT EXISTS search_queries_day ON search_queries(day);`);
  },
};

module.exports = { log, flush, report, clear, clean, migration };
