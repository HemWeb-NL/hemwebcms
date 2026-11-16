'use strict';
/*
 * Versioned migrations.
 *
 * Every schema or content change ships as a migration tagged with the CMS
 * version that introduced it. A site's database records which migrations it
 * has applied and which CMS version last ran it. When a newer CMS starts on an
 * older site it:
 *   1. refuses to run if the database was written by a NEWER CMS (no silent downgrades),
 *   2. makes a backup (data/backups/cms-<from>-to-<to>-<time>.sqlite),
 *   3. applies every pending migration in version order, each in its own transaction,
 *   4. stores the new cms_version.
 * Modules (e.g. the webshop) contribute their own migrations the same way.
 */
const path = require('path');
const fs = require('fs');
const config = require('./config');

function cmpVersion(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

function ensureTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id TEXT PRIMARY KEY, version TEXT NOT NULL, description TEXT,
      applied_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);`);
}
const meta = {
  get: (db, k) => db.prepare('SELECT value FROM meta WHERE key = ?').get(k)?.value ?? null,
  set: (db, k, v) => db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v)),
};

function sortMigrations(list) {
  return [...list].sort((a, b) => cmpVersion(a.version, b.version) || (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id));
}

function status(db, migrations) {
  ensureTables(db);
  const applied = new Set(db.prepare('SELECT id FROM _migrations').all().map(r => r.id));
  const all = sortMigrations(migrations);
  return {
    siteVersion: meta.get(db, 'cms_version'),
    createdWith: meta.get(db, 'created_with_version'),
    codeVersion: config.CMS_VERSION,
    applied: all.filter(m => applied.has(m.id)).map(m => ({ id: m.id, version: m.version, description: m.description })),
    pending: all.filter(m => !applied.has(m.id)).map(m => ({ id: m.id, version: m.version, description: m.description })),
  };
}

function backup(db, from, to) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(config.BACKUP_DIR, `cms-${from || 'new'}-to-${to}-${stamp}.sqlite`);
  db.prepare('VACUUM INTO ?').run(file);
  // Keep the 20 most recent backups
  const files = fs.readdirSync(config.BACKUP_DIR).filter(f => f.endsWith('.sqlite')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - 20))) fs.unlinkSync(path.join(config.BACKUP_DIR, f));
  return file;
}

/**
 * @param {object} opts { target: '1.1.0' to stop at a version, dryRun, force, log }
 */
function migrate(db, migrations, opts = {}) {
  const log = opts.log || (() => {});
  ensureTables(db);
  const target = opts.target || config.CMS_VERSION;
  const siteVersion = meta.get(db, 'cms_version');

  if (siteVersion && cmpVersion(siteVersion, config.CMS_VERSION) > 0 && !opts.force) {
    throw new Error(`This site was last run by Hemweb CMS ${siteVersion}, which is newer than this CMS (${config.CMS_VERSION}). ` +
      `Update the CMS or restore a backup from data/backups. Use --force only if you know what you are doing.`);
  }

  const st = status(db, migrations);
  const pending = sortMigrations(migrations)
    .filter(m => st.pending.some(p => p.id === m.id))
    .filter(m => cmpVersion(m.version, target) <= 0);

  const result = { from: siteVersion, to: target, applied: [], backup: null };
  if (!pending.length) {
    if (!opts.dryRun && cmpVersion(siteVersion || '0.0.0', target) < 0) meta.set(db, 'cms_version', target);
    return result;
  }
  if (opts.dryRun) { result.applied = pending.map(m => m.id); return result; }

  const isNewSite = !siteVersion;
  if (!isNewSite) {
    result.backup = backup(db, siteVersion, target);
    log(`Backup written to ${result.backup}`);
  }

  for (const m of pending) {
    log(`Applying ${m.id} (${m.version}) ${m.description || ''}`);
    db.pragma('foreign_keys = OFF'); // allow table rebuilds inside migrations
    const run = db.transaction(() => {
      m.up(db, { log });
      db.prepare('INSERT INTO _migrations (id, version, description) VALUES (?,?,?)').run(m.id, m.version, m.description || '');
      meta.set(db, 'cms_version', m.version);
    });
    try { run(); }
    finally { db.pragma('foreign_keys = ON'); }
    const fk = db.pragma('foreign_key_check');
    if (fk.length) throw new Error(`Migration ${m.id} left broken references: ${JSON.stringify(fk.slice(0, 3))}`);
    result.applied.push(m.id);
  }
  if (isNewSite) meta.set(db, 'created_with_version', pending[0].version);
  if (cmpVersion(meta.get(db, 'cms_version'), target) < 0) meta.set(db, 'cms_version', target);
  meta.set(db, 'last_migrated_at', new Date().toISOString());
  return result;
}

module.exports = { migrate, status, cmpVersion, backup, meta };
