'use strict';
/*
 * Applies a CMS update that was prepared while the site ran (src/modules/updates), at the very start of the next
 * start, before the database driver or anything else is loaded (so no file is locked on Windows).
 *
 * data/cms-update/pending.json:
 *   { state: 'staged', staged, from, to, sha }   → the new files replace the old ones (the old ones are moved to
 *                                                  data/cms-backups/<from>-<time>/), then the CMS restarts on them
 *   { state: 'applied', attempts }                → the new version is starting; confirm() (once it listens) marks it done.
 *                                                  After 3 starts without confirm() the previous version is put back.
 *   { state: 'rollback', backup }                 → put a backup back (Restore previous version)
 * Kept on update: data/, .env, modules/ (the site's own) and themes the new version does not bring.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const KEEP = new Set(['data', '.env', '.git']);
const supervised = () => process.env.HEMWEB_SELF_RESTART !== '1' && (process.platform === 'win32' || !!process.env.INVOCATION_ID || process.env.pm_id !== undefined || process.env.HEMWEB_SUPERVISED === '1');

function paths() {
  const config = require('./config');
  const dir = path.join(config.DATA_DIR, 'cms-update');
  return { config, dir, file: path.join(dir, 'pending.json'), history: path.join(dir, 'history.json') };
}
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
function move(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try { fs.renameSync(from, to); } catch (e) { if (!['EXDEV', 'EPERM', 'EBUSY'].includes(e.code)) throw e; fs.cpSync(from, to, { recursive: true }); fs.rmSync(from, { recursive: true, force: true }); }
}
function remember(entry) {
  const { history } = paths();
  const list = read(history) || [];
  list.unshift({ ...entry, at: new Date().toISOString() });
  write(history, list.slice(0, 30));
}
function restart(log) {
  if (supervised()) { log('[update] restarting through the service'); process.exit(Number(process.env.HEMWEB_RESTART_EXIT_CODE || 1)); }
  const { config } = paths();
  const out = fs.openSync(path.join(config.DATA_DIR, 'restart.log'), 'a');
  spawn(process.execPath, process.argv.slice(1), { cwd: process.cwd(), env: { ...process.env, HEMWEB_WAIT_FOR_PORT: '1' }, detached: true, stdio: ['ignore', out, out], windowsHide: true }).unref();
  process.exit(0);
}

// the new version's files in place of the old ones; returns what was moved
function swap(root, staged, backup) {
  const moved = [];
  for (const name of fs.readdirSync(staged)) {
    if (KEEP.has(name)) continue;
    const src = path.join(staged, name), dst = path.join(root, name);
    if (name === 'modules') {   // the site's modules stay; only new files of the CMS (README) are added
      fs.mkdirSync(dst, { recursive: true });
      for (const f of fs.readdirSync(src)) if (!fs.existsSync(path.join(dst, f))) { fs.cpSync(path.join(src, f), path.join(dst, f), { recursive: true }); moved.push({ name: `modules/${f}`, old: false }); }
      continue;
    }
    if (name === 'themes') {    // the CMS's own themes are replaced, the site's other themes stay
      for (const t of fs.readdirSync(src)) {
        const d = path.join(dst, t), had = fs.existsSync(d);
        if (had) move(d, path.join(backup, 'themes', t));
        move(path.join(src, t), d);
        moved.push({ name: `themes/${t}`, old: had });
      }
      continue;
    }
    const had = fs.existsSync(dst);
    if (had) move(dst, path.join(backup, name));
    move(src, dst);
    moved.push({ name, old: had });
  }
  return moved;
}
function unswap(root, backup, moved) {
  for (const m of [...moved].reverse()) {
    const dst = path.join(root, m.name);
    fs.rmSync(dst, { recursive: true, force: true });
    if (m.old) move(path.join(backup, m.name), dst);
  }
}

function applyPending(log = console.log) {
  let p;
  try {
    const { config, file } = paths();
    p = read(file);
    if (!p) return;
    const root = config.ROOT;
    if (p.state === 'staged') {
      if (!fs.existsSync(p.staged)) { remember({ ...p, state: 'failed', error: 'The prepared files are gone' }); fs.rmSync(file, { force: true }); return; }
      const backup = path.join(config.DATA_DIR, 'cms-backups', `${p.from}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
      log(`[update] installing HemWeb CMS ${p.to} (was ${p.from}); the old files go to ${backup}`);
      let moved = [];
      try { moved = swap(root, p.staged, backup); } catch (e) {
        log('[update] could not install: ' + e.message + ' — putting the old files back');
        try { unswap(root, backup, moved); } catch {}
        remember({ ...p, state: 'failed', error: e.message }); fs.rmSync(file, { force: true });
        return;
      }
      write(file, { ...p, state: 'applied', backup, moved, attempts: 0, applied_at: new Date().toISOString() });
      try { fs.rmSync(path.dirname(p.staged), { recursive: true, force: true }); } catch {}
      return restart(log);
    }
    if (p.state === 'applied') {
      p.attempts = (p.attempts || 0) + 1;
      if (p.attempts > 3) {
        log(`[update] HemWeb CMS ${p.to} did not start 3 times: putting ${p.from} back`);
        unswap(root, p.backup, p.moved || []);
        remember({ ...p, state: 'rolled-back', error: `Version ${p.to} did not start; ${p.from} is back` });
        fs.rmSync(file, { force: true });
        return restart(log);
      }
      write(file, p);
      return;
    }
    if (p.state === 'rollback') {
      const last = (read(paths().history) || []).find((h) => h.state === 'done' && h.backup && fs.existsSync(h.backup));
      if (!last) { fs.rmSync(file, { force: true }); return; }
      log(`[update] putting HemWeb CMS ${last.from} back`);
      unswap(root, last.backup, last.moved || []);
      remember({ from: last.to, to: last.from, state: 'restored' });
      fs.rmSync(file, { force: true });
      return restart(log);
    }
  } catch (e) { log('[update] ' + e.message); }
}

// the new version runs: the update is done
function confirm() {
  try {
    const { file } = paths();
    const p = read(file);
    if (!p || p.state !== 'applied') return null;
    remember({ ...p, state: 'done' });
    fs.rmSync(file, { force: true });
    return p;
  } catch { return null; }
}

module.exports = { applyPending, confirm, swap, unswap, paths, read, supervised, restart };
