'use strict';
/*
 * Test and live (sites HemWeb set up with a test site): the site is built on test.<domain> (the test branch) while
 * <domain> shows a landing page; "Publish to live" copies the test site to the live site. Both run on the same server
 * and share HEMWEB_PUBLISH_DIR. HemWeb drives it with commands (report.js):
 *
 *   landing        { on }   the live site shows a landing page ("coming soon") to visitors; /admin keeps working.
 *                           Before the first publish HEMWEB_LANDING=on in .env switches it on.
 *   export-site             (the test site) a snapshot in HEMWEB_PUBLISH_DIR/<id>/: the database (an online backup),
 *                           uploads, the originals of images, the site's own modules and themes, secrets.json
 *   import-site    { id }   (the live site) takes that snapshot at its next start and restarts now:
 *                           applyPending() (very early in the start, before the database opens) keeps the current
 *                           data in data/publish-backups/<time>/, puts the snapshot in place, and keeps what belongs to
 *                           the live site itself: its address, its update settings (branch main and its own deploy
 *                           key) and its CMS version record. The landing page goes off.
 * Accounts, pages, products, settings and media of the test site are what the live site has afterwards.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const config = () => require('../../core/config');
const BASE = () => path.resolve(process.env.HEMWEB_PUBLISH_DIR || path.join(config().DATA_DIR, 'publish'));
const PENDING = () => path.join(config().DATA_DIR, 'publish-pending.json');
// settings that belong to this copy of the site, not to the content
// hemweb_link: this copy's own link with HemWeb (link.js), not the test site's
const KEEP_SETTINGS = ['cms_update', 'site_update', 'cms_installed_sha', 'cms_update_check', 'site_update_check', 'hemweb_landing', 'hemweb_link'];
const copy = (from, to) => { if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true, force: true }); };
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// ---------- landing page ----------
function landingOn() {
  try {
    const v = require('../../core/db').getSetting('hemweb_landing', null);
    if (v && typeof v === 'object') return !!v.on;
  } catch {}
  return process.env.HEMWEB_LANDING === 'on';
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function landingHtml() {
  const db = require('../../core/db');
  const site = db.getSetting('site', {}) || {};
  const nl = String(site.language || process.env.SITE_LANG || 'nl').startsWith('nl');
  const name = site.name || String(process.env.SITE_DOMAIN || '').replace(/^www\./, '') || 'Website';
  const logo = site.logo && /^\/[\w./-]+$/.test(site.logo) ? `<img src="${esc(site.logo)}" alt="${esc(name)}" class="logo">` : `<p class="name">${esc(name)}</p>`;
  const contact = [site.email ? `<a href="mailto:${esc(site.email)}">${esc(site.email)}</a>` : '', site.phone ? `<a href="tel:${esc(String(site.phone).replace(/[^\d+]/g, ''))}">${esc(site.phone)}</a>` : ''].filter(Boolean).join(' · ');
  return `<!doctype html><html lang="${nl ? 'nl' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(name)}</title><meta name="robots" content="noindex"><meta name="description" content="${esc(nl ? `${name} is binnenkort online.` : `${name} is coming soon.`)}">
<style>
:root { color-scheme: light dark; --bg: #f6f6f4; --fg: #15171a; --muted: #5c6168; --line: #dcdcd8; }
@media (prefers-color-scheme: dark) { :root { --bg: #111214; --fg: #f2f2f0; --muted: #a2a7ad; --line: #2a2c30; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100svh; display: grid; place-items: center; padding: 2rem 1.25rem; background: var(--bg); color: var(--fg); font: 400 1.0625rem/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { width: min(34rem, 100%); }
.logo { display: block; max-height: 4.5rem; max-width: 16rem; width: auto; margin: 0 0 2.5rem; }
.name { font-weight: 700; font-size: 1.25rem; letter-spacing: -0.01em; margin: 0 0 2.5rem; }
h1 { font-size: clamp(2rem, 1.4rem + 3vw, 3.25rem); line-height: 1.05; letter-spacing: -0.03em; margin: 0 0 1rem; }
p { margin: 0 0 1rem; color: var(--muted); }
footer { margin-top: 2.5rem; padding-top: 1rem; border-top: 1px solid var(--line); font-size: 0.9375rem; color: var(--muted); }
a { color: inherit; }
</style></head><body><main>${logo}
<h1>${esc(nl ? 'Binnenkort online' : 'Coming soon')}</h1>
<p>${esc(nl ? `De nieuwe website van ${name} wordt op dit moment gebouwd.` : `The new website of ${name} is being built right now.`)}</p>
${contact ? `<footer>${contact}</footer>` : ''}
</main></body></html>`;
}
// visitors get the landing page; the CMS itself, its files and the setup keep working
const OPEN = /^\/(admin|api|setup|uploads|theme|site-assets|module-assets|socket\.io|shop-api|favicon\.ico|robots\.txt|__)/;
function middleware(req, res, next) {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || OPEN.test(req.path) || !landingOn()) return next();
  if (/\.[a-z0-9]{2,5}$/i.test(req.path) && req.path !== '/index.html') return next();
  res.status(200).set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }).type('html').send(landingHtml());
}
function setLanding(on) { require('../../core/db').setSetting('hemweb_landing', { on: !!on, at: new Date().toISOString() }); return { on: !!on }; }

// ---------- export (the test site) ----------
async function exportSite() {
  const cfg = config(), db = require('../../core/db');
  const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
  const dir = path.join(BASE(), id);
  fs.mkdirSync(dir, { recursive: true });
  await db.get().backup(path.join(dir, 'cms.sqlite'));   // online: consistent while the site keeps running
  copy(cfg.UPLOAD_DIR, path.join(dir, 'uploads'));
  copy(path.join(cfg.DATA_DIR, 'media-originals'), path.join(dir, 'media-originals'));
  copy(path.join(cfg.DATA_DIR, 'secrets.json'), path.join(dir, 'secrets.json'));
  // the site's own modules and themes (the CMS's built-in themes come with the CMS). Not when the site is a project of
  // its own in git (a HemWeb server: they come through its branches, develop → test → main)
  const ownCode = !fs.existsSync(path.join(cfg.ROOT, '.git'));
  if (ownCode) copy(path.join(cfg.ROOT, 'modules'), path.join(dir, 'modules'));
  const own = path.join(cfg.ROOT, 'themes');
  if (ownCode && fs.existsSync(own)) for (const t of fs.readdirSync(own)) if (t !== 'hemweb') copy(path.join(own, t), path.join(dir, 'themes', t));
  const site = db.getSetting('site', {}) || {};
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id, from: site.public_url || cfg.SITE_URL || '', cms: cfg.CMS_VERSION, at: new Date().toISOString() }, null, 2));
  // older snapshots: keep the last three
  const all = fs.readdirSync(BASE()).filter((x) => fs.existsSync(path.join(BASE(), x, 'manifest.json'))).sort();
  for (const old of all.slice(0, -3)) fs.rmSync(path.join(BASE(), old), { recursive: true, force: true });
  return { id, size: fs.statSync(path.join(dir, 'cms.sqlite')).size };
}

// ---------- import (the live site) ----------
function importSite({ id, by = 'HemWeb' } = {}) {
  const dir = path.join(BASE(), String(id || '').replace(/[^\w.-]/g, ''));
  if (!id || !fs.existsSync(path.join(dir, 'manifest.json')) || !fs.existsSync(path.join(dir, 'cms.sqlite'))) throw new Error('That snapshot of the test site was not found');
  fs.writeFileSync(PENDING(), JSON.stringify({ id, dir, by, at: new Date().toISOString() }, null, 2));
  setTimeout(() => require('../security/maintenance').restartServer(by + ': publish to live'), 800);
  return { restarting: true };
}

// The kept settings hold values encrypted with this site's APP_SECRET (update tokens, deploy keys); the snapshot brings
// the test site's secrets.json. Without APP_SECRET in .env (shared by both sites) they are encrypted again.
const recrypt = (fromSecret, toSecret) => {
  const key = (sec) => Buffer.from(crypto.hkdfSync('sha256', sec, 'hemweb', 'secrets-v1', 32));
  const a = key(fromSecret), b = key(toSecret);
  return (blob) => {
    if (typeof blob !== 'string' || !blob.startsWith('v1:')) return blob;
    try {
      const raw = Buffer.from(blob.slice(3), 'base64');
      const d = crypto.createDecipheriv('aes-256-gcm', a, raw.subarray(0, 12)); d.setAuthTag(raw.subarray(12, 28));
      const text = Buffer.concat([d.update(raw.subarray(28)), d.final()]);
      const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', b, iv);
      const out = Buffer.concat([c.update(text), c.final()]);
      return 'v1:' + Buffer.concat([iv, c.getAuthTag(), out]).toString('base64');
    } catch { return blob; }
  };
};
const appSecret = (dataDir) => process.env.APP_SECRET || read(path.join(dataDir, 'secrets.json'))?.APP_SECRET || null;

// The paths without loading core/config: that reads data/secrets.json, which the snapshot replaces (server.js calls
// applyPending before anything else).
function earlyPaths() {
  const ROOT = process.env.HEMWEB_ROOT || process.cwd();
  const file = {};
  try { for (const l of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l); if (m) file[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2'); } } catch {}
  const get = (k) => process.env[k] ?? file[k];
  const DATA_DIR = path.resolve(ROOT, get('DATA_DIR') || 'data');
  return { ROOT, DATA_DIR, DB_FILE: path.join(DATA_DIR, 'cms.sqlite'), UPLOAD_DIR: path.join(DATA_DIR, 'uploads'), SITE_URL: String(get('SITE_URL') || '').replace(/\/+$/, '') };
}

// at the very start, before the configuration and the database are loaded
function applyPending(log = console.log) {
  const cfg = earlyPaths();
  const pendingFile = path.join(cfg.DATA_DIR, 'publish-pending.json');
  const p = read(pendingFile);
  if (!p) return null;
  const Database = require('../../core/sqlite');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(cfg.DATA_DIR, 'publish-backups', stamp);
  try {
    log(`[publish] the test site (${p.id}) becomes this site (${process.env.HEMWEB_ENV || 'live'}); the current data goes to ${backup}`);
    // what belongs to this live copy
    let keep = [];
    const oldSecret = appSecret(cfg.DATA_DIR);
    if (fs.existsSync(cfg.DB_FILE)) {
      const old = new Database(cfg.DB_FILE, { readonly: true });
      try { keep = old.prepare(`SELECT key, value FROM settings WHERE key IN (${KEEP_SETTINGS.map(() => '?').join(',')})`).all(...KEEP_SETTINGS); } catch {}
      old.close();
    }
    fs.mkdirSync(backup, { recursive: true });
    for (const f of ['cms.sqlite', 'cms.sqlite-wal', 'cms.sqlite-shm', 'secrets.json']) { const from = path.join(cfg.DATA_DIR, f); if (fs.existsSync(from)) fs.renameSync(from, path.join(backup, f)); }
    for (const d of ['uploads', 'media-originals']) { const from = path.join(cfg.DATA_DIR, d); if (fs.existsSync(from)) fs.renameSync(from, path.join(backup, d)); }
    const mods = path.join(cfg.ROOT, 'modules');
    if (fs.existsSync(mods)) fs.cpSync(mods, path.join(backup, 'modules'), { recursive: true });
    // the snapshot
    fs.copyFileSync(path.join(p.dir, 'cms.sqlite'), cfg.DB_FILE);
    copy(path.join(p.dir, 'uploads'), cfg.UPLOAD_DIR); fs.mkdirSync(cfg.UPLOAD_DIR, { recursive: true });
    copy(path.join(p.dir, 'media-originals'), path.join(cfg.DATA_DIR, 'media-originals'));
    copy(path.join(p.dir, 'secrets.json'), path.join(cfg.DATA_DIR, 'secrets.json'));
    if (!fs.existsSync(path.join(cfg.ROOT, '.git'))) {   // a site in git gets its code from its branch, not from the snapshot
      if (fs.existsSync(path.join(p.dir, 'modules'))) { fs.rmSync(mods, { recursive: true, force: true }); copy(path.join(p.dir, 'modules'), mods); }
      copy(path.join(p.dir, 'themes'), path.join(cfg.ROOT, 'themes'));
    }
    // the live site's own settings back, its address, and no landing page
    const db = new Database(cfg.DB_FILE);
    const set = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    const newSecret = appSecret(cfg.DATA_DIR);
    const again = oldSecret && newSecret && oldSecret !== newSecret ? recrypt(oldSecret, newSecret) : (x) => x;
    db.transaction(() => {
      for (const k of keep) {
        if (k.key === 'hemweb_landing') continue;
        let v = k.value;
        try { const o = JSON.parse(v); if (o && typeof o === 'object') { for (const f of ['token', 'key']) if (o[f]) o[f] = again(o[f]); v = JSON.stringify(o); } } catch {}
        set.run(k.key, v);
      }
      // never the test site's link with HemWeb: a copy without a link of its own keeps none (its .env, if any, counts)
      if (!keep.some((k) => k.key === 'hemweb_link')) db.prepare("DELETE FROM settings WHERE key = 'hemweb_link'").run();
      set.run('hemweb_landing', JSON.stringify({ on: false, at: new Date().toISOString(), published: p.id }));
      const row = db.prepare("SELECT value FROM settings WHERE key = 'site'").get();
      const site = row ? JSON.parse(row.value) : {};
      if (cfg.SITE_URL) site.public_url = String(cfg.SITE_URL).replace(/\/$/, '');
      set.run('site', JSON.stringify(site));
      db.prepare("DELETE FROM settings WHERE key IN ('cms_update_check', 'site_update_check')").run();
    })();
    db.close();
    fs.writeFileSync(path.join(cfg.DATA_DIR, 'publish-last.json'), JSON.stringify({ ...p, applied_at: new Date().toISOString(), backup }, null, 2));
    log(`[publish] done: this site (${process.env.HEMWEB_ENV || 'live'}) now has the content of the test site`);
  } catch (e) {
    log('[publish] failed, the previous data is put back: ' + e.message);
    try {
      for (const f of fs.readdirSync(backup)) {
        const to = f === 'modules' ? path.join(cfg.ROOT, 'modules') : path.join(cfg.DATA_DIR, f);
        fs.rmSync(to, { recursive: true, force: true }); fs.renameSync(path.join(backup, f), to);
      }
    } catch {}
    fs.writeFileSync(path.join(cfg.DATA_DIR, 'publish-last.json'), JSON.stringify({ ...p, failed_at: new Date().toISOString(), error: e.message }, null, 2));
  }
  fs.rmSync(pendingFile, { force: true });
  return true;
}

const last = () => read(path.join(config().DATA_DIR, 'publish-last.json'));
module.exports = { landingOn, landingHtml, middleware, setLanding, exportSite, importSite, applyPending, last };
