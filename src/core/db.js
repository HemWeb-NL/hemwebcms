'use strict';
const Database = require('./sqlite');   // the SQLite built into Node (src/core/sqlite.js): nothing to compile
const config = require('./config');

let db;
function open(file = config.DB_FILE) {
  if (db) return db;
  db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  return db;
}
function get() { return db || open(); }
function close() { if (db) { db.close(); db = null; } }

// Small helpers used throughout the modules
const json = {
  parse(v, fallback) { try { return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  str(v) { return JSON.stringify(v ?? null); },
};

function getSetting(key, fallback = null) {
  const row = get().prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? json.parse(row.value, fallback) : fallback;
}
function setSetting(key, value) {
  get().prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, json.str(value));
}

module.exports = { open, get, close, json, getSetting, setSetting };
