'use strict';
// Loads .env (no dependency) and exposes config. Site data lives in DATA_DIR,
// which is kept between CMS updates; the CMS code itself is replaceable.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = process.env.HEMWEB_ROOT || process.cwd();
// The CMS's own code folder (server.js, public/, themes/). Usually ROOT; on a HemWeb server the site is a project of its
// own (HEMWEB_ROOT = the site's repository) and the CMS runs from its own checkout, so public files and the built-in
// themes come from here when the site folder has none.
const CODE_DIR = [process.env.HEMWEB_CODE_DIR, require.main && path.dirname(require.main.filename), path.join(__dirname, '..', '..')]
  .filter(Boolean).map((d) => path.resolve(d)).find((d) => fs.existsSync(path.join(d, 'server.js')) && fs.existsSync(path.join(d, 'public'))) || path.resolve(__dirname, '..', '..');

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if (/^".*"$|^'.*'$/.test(v)) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnv(path.join(ROOT, '.env'));

const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || 'data');
// the media library's folder (/uploads): data/uploads, or one the site already had (HEMWEB_UPLOAD_DIR, e.g. a site
// that ran on its own before: its images and the CMS's are then one library in one folder)
const UPLOAD_DIR = process.env.HEMWEB_UPLOAD_DIR ? path.resolve(ROOT, process.env.HEMWEB_UPLOAD_DIR) : path.join(DATA_DIR, 'uploads');
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'backups'), { recursive: true });

// Secrets: if not provided we generate them once and store them in data/secrets.json
// so they survive restarts. In production set them in .env.
function secret(name) {
  if (process.env[name]) return process.env[name];
  const f = path.join(DATA_DIR, 'secrets.json');
  let s = {};
  try { s = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
  if (!s[name]) {
    s[name] = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(f, JSON.stringify(s, null, 2), { mode: 0o600 });
  }
  return s[name];
}

// The site's public address. A temporary tunnel address (a quick Cloudflare tunnel, ngrok, localtunnel) changes every
// time the tunnel starts, so it is never used as the site's address (sign-in redirects, links in e-mails, Mollie).
const TEMPORARY_HOST = /\.(trycloudflare\.com|ngrok-free\.app|ngrok\.app|ngrok\.io|loca\.lt)$/i;
function siteUrl() {
  const v = String(process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  let host = '';
  try { host = new URL(v).hostname; } catch { /* not an address */ }
  if (v && TEMPORARY_HOST.test(host)) {
    console.warn(`[config] SITE_URL is a temporary tunnel address (${host}) and is not used. Put the site's real address in SITE_URL in .env.`);
    return '';
  }
  return v;
}

const pkgPath = [path.join(__dirname, '..', '..', 'package.json'), path.join(ROOT, 'package.json')].find(fs.existsSync);
const pkg = pkgPath ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : { version: '0.0.0' };

module.exports = {
  ROOT,
  DATA_DIR,
  DB_FILE: path.join(DATA_DIR, 'cms.sqlite'),
  UPLOAD_DIR,
  BACKUP_DIR: path.join(DATA_DIR, 'backups'),
  CODE_DIR,
  PUBLIC_DIR: process.env.PUBLIC_DIR ? path.resolve(ROOT, process.env.PUBLIC_DIR) : fs.existsSync(path.join(ROOT, 'public')) ? path.join(ROOT, 'public') : path.join(CODE_DIR, 'public'),
  PORT: Number(process.env.PORT || 3000),
  SITE_URL: siteUrl(),
  // HEMWEB_BUILD_VERSION is replaced by the real version when building dist/
  CMS_VERSION: process.env.HEMWEB_VERSION_OVERRIDE || process.env.HEMWEB_BUILD_VERSION || pkg.version,
  PEPPER: secret('PASSWORD_PEPPER'),
  APP_SECRET: secret('APP_SECRET'),
  ADMIN_EMAIL: process.env.ADMIN_EMAIL || '',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || '',
  PRODUCTION: process.env.NODE_ENV === 'production',
  MOLLIE_API_BASE: process.env.MOLLIE_API_BASE || 'https://api.mollie.com/v2',
};
