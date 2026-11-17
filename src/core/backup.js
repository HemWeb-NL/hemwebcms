'use strict';
/*
 * The full backup (System → Backups): one ZIP file with everything the site keeps: the data folder of the CMS
 * (its database, uploaded images and files, settings) and the folders modules name (module.backup.dirs, e.g. the
 * website's own data folder with its database and uploads). Folders inside another one are taken once.
 *
 *   databases   every SQLite database in them is copied with SQLite's own backup (a consistent copy while the site
 *               runs); its -wal / -shm files are left out
 *   left out    backups, the work folders of updates and continuous integration, npm's cache
 *   kept        the newest HEMWEB_FULL_BACKUPS (3) in data/backups/full/
 *
 * The job runs in the background with its progress (bytes done of all), like the other maintenance jobs.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { ZipWriter } = require('./zip');

const DIR = () => path.join(config.BACKUP_DIR, 'full');
const SKIP_DIRS = new Set(['backups', 'ci', 'npm-cache', 'cms-update', 'node-update', 'trial', 'node_modules', '.git']);
const SIDE_FILES = /-(wal|shm|journal)$/i;
const KEEP = () => Math.max(1, Number(process.env.HEMWEB_FULL_BACKUPS) || 3);
let job = null;

// the folders to back up: the CMS's data folder and what modules name; one inside another is taken once
function roots() {
  const list = [config.DATA_DIR];
  try {
    for (const m of require('./modules').list()) {
      const b = m.backup && (typeof m.backup.dirs === 'function' ? m.backup.dirs() : m.backup.dirs);
      for (const d of [].concat(b || [])) if (d && fs.existsSync(d)) list.push(path.resolve(d));
    }
  } catch {}
  const uniq = [...new Set(list.map((d) => path.resolve(d)))].sort((a, b) => a.length - b.length);
  return uniq.filter((d, i) => !uniq.slice(0, i).some((p) => d === p || d.startsWith(p + path.sep)));
}
// the name of a file in the ZIP: its path from the site folder (data/…), or from its own folder
function nameIn(root, file) {
  const base = path.resolve(config.ROOT);
  const rel = root.startsWith(base + path.sep) ? path.relative(base, file) : path.join(path.basename(root), path.relative(root, file));
  return rel.split(path.sep).join('/');
}
function isSqlite(file) {
  try { const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(16); fs.readSync(fd, b, 0, 16, 0); fs.closeSync(fd); return b.toString('latin1') === 'SQLite format 3\u0000'; } catch { return false; }
}
function walk(root, out = []) {
  let list = [];
  try { list = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    const p = path.join(root, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p, out); }
    else if (e.isFile()) out.push(p);
  }
  return out;
}

/** The plan: [{ root, file, name, size, sqlite }] (the database side files left out). */
function plan() {
  const files = [];
  for (const root of roots()) for (const file of walk(root)) {
    let st; try { st = fs.statSync(file); } catch { continue; }
    files.push({ root, file, name: nameIn(root, file), size: st.size, mtime: st.mtime });
  }
  const dbs = new Set(files.filter((f) => /\.(sqlite3?|db)$/i.test(f.file) && isSqlite(f.file)).map((f) => f.file));
  return files.filter((f) => !(SIDE_FILES.test(f.file) && dbs.has(f.file.replace(SIDE_FILES, '')))).map((f) => ({ ...f, sqlite: dbs.has(f.file) }));
}

// a consistent copy of a database that is in use, with SQLite's online backup
async function snapshot(file, dest) {
  const Database = require('better-sqlite3');
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try { await db.backup(dest); } finally { db.close(); }
}

const view = () => job && { id: job.id, state: job.state, step: job.step, pct: job.finished ? (job.state === 'done' ? 1 : job.pct) : job.pct, by: job.by, started: job.started, finished: job.finished, error: job.error, file: job.file, size: job.size, files: job.files };

function list() {
  try {
    return fs.readdirSync(DIR()).filter((f) => f.endsWith('.zip')).sort().reverse()
      .map((f) => { const st = fs.statSync(path.join(DIR(), f)); return { file: f, size: st.size, created: st.mtime.toISOString() }; });
  } catch { return []; }
}

/** Starts a full backup (in the background); its job. */
function start({ by = 'schedule', site = '' } = {}) {
  if (job && !job.finished) throw Object.assign(new Error('A backup is already being made'), { status: 409 });
  job = { id: crypto.randomBytes(6).toString('hex'), state: 'running', step: 'Listing the files', pct: 0, by, started: new Date().toISOString(), finished: null, error: null, file: null, size: 0, files: 0 };
  const me = job;
  (async () => {
    fs.mkdirSync(DIR(), { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const slug = String(site || 'site').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'site';
    const name = `${slug}-full-${stamp}.zip`, out = path.join(DIR(), name), part = out + '.part';
    const files = plan();
    const total = files.reduce((n, f) => n + f.size, 0) || 1;
    let done = 0;
    const zip = new ZipWriter(part);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hemweb-backup-'));
    try {
      for (const f of files) {
        me.step = f.name;
        let src = f.file;
        if (f.sqlite) { src = path.join(tmp, crypto.randomBytes(4).toString('hex') + '.sqlite'); await snapshot(f.file, src); }
        try {
          await zip.addFile(f.name, src, { mtime: f.mtime, onBytes: (n) => { done += f.sqlite ? 0 : n; me.pct = Math.min(0.99, done / total); } });
        } catch (e) { if (e.code !== 'ENOENT') throw e; }   // removed while the backup ran
        if (f.sqlite) { done += f.size; me.pct = Math.min(0.99, done / total); fs.rmSync(src, { force: true }); }
        me.files++;
      }
      me.step = 'Finishing the file';
      zip.finish();
      fs.renameSync(part, out);
    } catch (e) { zip.abort(); fs.rmSync(part, { force: true }); throw e; } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    // only the newest few are kept (they can be large)
    for (const old of list().slice(KEEP())) fs.rmSync(path.join(DIR(), old.file), { force: true });
    Object.assign(me, { state: 'done', step: 'Done', pct: 1, file: name, size: fs.statSync(out).size, finished: new Date().toISOString() });
    try { require('./security').audit('full_backup', { detail: `${name} by ${by}` }); } catch {}
  })().catch((e) => Object.assign(me, { state: 'failed', error: e.message, finished: new Date().toISOString() }));
  return view();
}

const file = (name) => { const f = path.basename(String(name || '')); const full = path.join(DIR(), f); return f.endsWith('.zip') && fs.existsSync(full) ? full : null; };

module.exports = { start, view, list, plan, roots, file, DIR };
