'use strict';
/*
 * SQLite for HemWeb CMS: the SQLite that is built into Node (node:sqlite, Node 22.13 and newer), behind the interface
 * the CMS and its modules were written against (better-sqlite3's). Nothing to compile and no package to install: an
 * install never needs Python or a C++ compiler, on any Node version, and a Node update never needs a rebuild.
 *
 *   const Database = require('./sqlite');            // modules: ctx.db.get() is such a database
 *   const db = new Database(file, { readonly, fileMustExist });
 *   db.prepare(sql).run(...) / .get(...) / .all(...) / .iterate(...) / .raw()
 *   db.exec(sql); db.transaction(fn)(...args); db.pragma('journal_mode = WAL'); db.pragma('foreign_keys', { simple: true })
 *   await db.backup(file); db.close()
 *
 * Kept the same as before: rows are plain objects, blobs come back as Buffers, an array binds its items one by one,
 * a named parameter object may carry other keys, foreign keys are off until the PRAGMA turns them on (core/db.js
 * does), errors have the SQLITE_… code (SQLITE_CONSTRAINT_UNIQUE …), nested transactions become savepoints.
 * A little more lenient: true/false bind as 1/0 and undefined as NULL.
 */
const fs = require('fs');

// node:sqlite says it is experimental on Node 22 and 23; that warning is not for the people running the site
let sqlite;
{
  const emit = process.emitWarning;
  process.emitWarning = function (w, ...rest) {
    const text = typeof w === 'string' ? w : (w && w.message) || '';
    if (/SQLite is an experimental feature/i.test(text)) return;
    return emit.call(this, w, ...rest);
  };
  try { sqlite = require('node:sqlite'); }
  catch (e) {
    throw Object.assign(new Error(`HemWeb CMS needs Node.js 22.13 or newer (it uses the SQLite built into Node); this is Node ${process.versions.node}.`), { code: 'HEMWEB_NODE_TOO_OLD', cause: e });
  }
  finally { process.emitWarning = emit; }
}

const PRIMARY = ['OK', 'ERROR', 'INTERNAL', 'PERM', 'ABORT', 'BUSY', 'LOCKED', 'NOMEM', 'READONLY', 'INTERRUPT', 'IOERR', 'CORRUPT', 'NOTFOUND', 'FULL',
  'CANTOPEN', 'PROTOCOL', 'EMPTY', 'SCHEMA', 'TOOBIG', 'CONSTRAINT', 'MISMATCH', 'MISUSE', 'NOLFS', 'AUTH', 'FORMAT', 'RANGE', 'NOTADB'];
const EXTENDED = {
  275: 'CONSTRAINT_CHECK', 531: 'CONSTRAINT_COMMITHOOK', 787: 'CONSTRAINT_FOREIGNKEY', 1043: 'CONSTRAINT_FUNCTION', 1299: 'CONSTRAINT_NOTNULL',
  1555: 'CONSTRAINT_PRIMARYKEY', 1811: 'CONSTRAINT_TRIGGER', 2067: 'CONSTRAINT_UNIQUE', 2323: 'CONSTRAINT_VTAB', 2579: 'CONSTRAINT_ROWID',
  261: 'BUSY_RECOVERY', 517: 'BUSY_SNAPSHOT', 773: 'BUSY_TIMEOUT', 262: 'LOCKED_SHAREDCACHE', 264: 'READONLY_RECOVERY', 520: 'READONLY_CANTLOCK',
  776: 'READONLY_ROLLBACK', 1032: 'READONLY_DBMOVED', 522: 'IOERR_SHORT_READ', 778: 'IOERR_WRITE', 1290: 'IOERR_FSYNC', 3338: 'IOERR_DELETE_NOENT',
};
/** An error as better-sqlite3 gave it: name SqliteError, code SQLITE_… */
class SqliteError extends Error {
  constructor(message, code) { super(message); this.name = 'SqliteError'; this.code = code; }
}
function wrapError(e) {
  if (!e || e instanceof SqliteError || typeof e.errcode !== 'number') return e;
  const code = 'SQLITE_' + (EXTENDED[e.errcode] || PRIMARY[e.errcode & 0xff] || 'ERROR');
  const out = new SqliteError(e.message, code);
  out.errcode = e.errcode; out.errstr = e.errstr; out.cause = e;
  return out;
}
const guard = (fn) => { try { return fn(); } catch (e) { throw wrapError(e); } };

// values in: Buffers and typed arrays as blobs, booleans as 0/1, undefined as NULL
const bindValue = (v) => (v === undefined ? null : v === true ? 1 : v === false ? 0 : v);
const isNamed = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v) && !(v instanceof Date);
function bindArgs(args) {
  const named = [], positional = [];
  const add = (v) => {
    if (Array.isArray(v)) { for (const x of v) add(x); return; }
    if (isNamed(v)) { const o = {}; for (const k of Object.keys(v)) o[k] = bindValue(v[k]); named.push(o); return; }
    positional.push(bindValue(v instanceof Date ? v.toISOString() : v));
  };
  for (const a of args) add(a);
  return named.length ? [Object.assign({}, ...named), ...positional] : positional;
}

// values out: plain objects (node:sqlite's have no prototype), Buffers for blobs
const outValue = (v) => (v instanceof Uint8Array && !Buffer.isBuffer(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : v);
function plainRow(r) {
  if (r == null) return r;
  if (Array.isArray(r)) return r.map(outValue);
  const o = {};
  for (const k in r) o[k] = outValue(r[k]);
  return o;
}

class Statement {
  constructor(db, sql) {
    this.database = db;
    this.source = sql;
    this._raw = false;
    this._s = guard(() => db._db.prepare(sql));
    if (typeof this._s.setAllowUnknownNamedParameters === 'function') this._s.setAllowUnknownNamedParameters(true);
    if (typeof this._s.setAllowBareNamedParameters === 'function') this._s.setAllowBareNamedParameters(true);
    this.reader = /^\s*(select|pragma|with|values|explain)\b/i.test(sql) || /\breturning\b/i.test(sql);
  }
  raw(on = true) {
    this._raw = !!on;
    if (typeof this._s.setReturnArrays === 'function') this._s.setReturnArrays(this._raw);
    return this;
  }
  _rawRow(r) { return this._raw && r && !Array.isArray(r) ? Object.values(r).map(outValue) : plainRow(r); }
  run(...args) {
    const r = guard(() => this._s.run(...bindArgs(args)));
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }
  get(...args) { return this._rawRow(guard(() => this._s.get(...bindArgs(args)))); }
  all(...args) { return guard(() => this._s.all(...bindArgs(args))).map((r) => this._rawRow(r)); }
  *iterate(...args) {
    const b = bindArgs(args);
    if (typeof this._s.iterate !== 'function') { for (const r of guard(() => this._s.all(...b))) yield this._rawRow(r); return; }
    const it = guard(() => this._s.iterate(...b));
    while (true) {
      const n = guard(() => it.next());
      if (n.done) return;
      yield this._rawRow(n.value);
    }
  }
  columns() { return typeof this._s.columns === 'function' ? this._s.columns() : []; }
}

class Database {
  constructor(file = ':memory:', opts = {}) {
    const name = file == null || file === '' ? ':memory:' : String(file);
    if (opts.fileMustExist && name !== ':memory:' && !fs.existsSync(name)) throw new SqliteError(`unable to open database file: ${name} does not exist`, 'SQLITE_CANTOPEN');
    this.name = name;
    this.memory = name === ':memory:';
    this.readonly = !!opts.readonly;
    // as with better-sqlite3 (and SQLite itself): foreign keys stay off until the PRAGMA turns them on
    this._db = guard(() => new sqlite.DatabaseSync(name, { readOnly: this.readonly, enableForeignKeyConstraints: false }));
    this._open = true;
    this._depth = 0;
    if (opts.timeout != null) this.pragma(`busy_timeout = ${Math.max(0, parseInt(opts.timeout, 10) || 0)}`);
  }
  get open() { return this._open; }
  get inTransaction() { return this._depth > 0; }
  prepare(sql) { return new Statement(this, String(sql)); }
  exec(sql) { guard(() => this._db.exec(String(sql))); return this; }
  pragma(text, opts = {}) {
    const rows = this.prepare('PRAGMA ' + text).all();
    if (!opts.simple) return rows;
    const first = rows[0];
    return first ? Object.values(first)[0] : undefined;
  }
  /** fn wrapped in a transaction (BEGIN … COMMIT, ROLLBACK on an error); inside another one it is a savepoint. */
  transaction(fn) {
    const self = this;
    const make = (begin) => function (...args) {
      if (self._depth > 0) {
        const sp = `hw_sp_${self._depth}`;
        self.exec(`SAVEPOINT ${sp}`);
        self._depth++;
        try { const r = fn.apply(this, args); self._depth--; self.exec(`RELEASE ${sp}`); return r; }
        catch (e) { self._depth--; try { self.exec(`ROLLBACK TO ${sp}`); self.exec(`RELEASE ${sp}`); } catch { /* already gone */ } throw e; }
      }
      self.exec(begin);
      self._depth = 1;
      try { const r = fn.apply(this, args); self._depth = 0; self.exec('COMMIT'); return r; }
      catch (e) { self._depth = 0; try { self.exec('ROLLBACK'); } catch { /* already rolled back */ } throw e; }
    };
    const t = make('BEGIN');
    t.deferred = make('BEGIN DEFERRED'); t.immediate = make('BEGIN IMMEDIATE'); t.exclusive = make('BEGIN EXCLUSIVE');
    return t;
  }
  /** A consistent copy in `file`, also while the site keeps running (SQLite's online backup). */
  async backup(file) {
    const dest = String(file);
    fs.rmSync(dest, { force: true });
    if (typeof sqlite.backup === 'function' && !this.memory) {
      try { await sqlite.backup(this._db, dest); return { totalPages: 0, remainingPages: 0 }; }
      catch (e) { fs.rmSync(dest, { force: true }); if (!/not.*function|unsupported/i.test(e.message)) throw wrapError(e); }
    }
    this.prepare('VACUUM INTO ?').run(dest);
    return { totalPages: 0, remainingPages: 0 };
  }
  function(name, opts, fn) {
    if (typeof opts === 'function') { fn = opts; opts = {}; }
    guard(() => this._db.function(name, opts || {}, (...a) => bindValue(fn(...a.map(outValue)))));
    return this;
  }
  close() { if (this._open) { this._open = false; guard(() => this._db.close()); } return this; }
}

Database.SqliteError = SqliteError;
module.exports = Database;
