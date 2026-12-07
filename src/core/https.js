'use strict';
/*
 * HTTPS of the CMS's own, for a site that answers the internet itself (no nginx, IIS, Caddy or Cloudflare tunnel in
 * front). Off unless HTTPS=on in the site's .env; server.js hands serve() to start({ serve }).
 *
 *   HTTPS=on                  switch it on
 *   HTTPS_PORT=443            the TLS listener
 *   HTTP_PORT=80              plain HTTP: Let's Encrypt's challenges, and a redirect to HTTPS for every name that has a
 *                             certificate (a name without one is served over HTTP until it has). off: no HTTP listener
 *   HTTPS_DOMAINS=a.com,www.a.com
 *                             names to get one Let's Encrypt certificate for (http-01, answered by the HTTP listener)
 *   ACME_AGREE=1              accepts the Let's Encrypt subscriber agreement: without it no account is made
 *   ACME_EMAIL=you@a.com      the account's contact (expiry notices)
 *   ACME_STAGING=1            Let's Encrypt's staging CA (certificates browsers do not trust; for trying it out)
 *   ACME_DIRECTORY_URL        another ACME CA
 *   ACME_RENEW_DAYS=30        renew when fewer days are left
 *   ACME_AUTO_RENEW=off       no ordering or renewing by the server
 *   ACME_DIR                  account and certificates (default <data>/https/acme): accounts/acme-client.json,
 *                             live/<first name>/privkey.pem + fullchain.pem
 *   HTTPS_CERT_DIR            certificates of your own (default <data>/https/certs): every *.crt/*.pem with a *.key of
 *                             the same name, used for the names in it (a self-signed certificate pinned in DNS with
 *                             DANE/TLSA, a certificate bought elsewhere, …)
 *
 * The right certificate is chosen per connection (SNI) and read again when its file changes, so a renewal needs no
 * restart. Ordering and renewing run in this process, a few seconds after the start and every twelve hours, and only
 * when fewer than ACME_RENEW_DAYS are left.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const tls = require('tls');
const crypto = require('crypto');
const pqc = require('./pqc');

const on = (v, d = false) => (v === undefined || v === '' ? d : !/^(0|false|no|off)$/i.test(String(v)));
const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
const list = (v) => String(v || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

function settings() {
  const config = require('./config');
  const base = path.join(config.DATA_DIR, 'https');
  const at = (v, d) => (v ? path.resolve(config.ROOT, v) : d);
  const httpPort = /^(off|no|false)$/i.test(String(process.env.HTTP_PORT || '')) ? null : num(process.env.HTTP_PORT, 80);
  return {
    enabled: on(process.env.HTTPS),
    port: num(process.env.HTTPS_PORT, 443),
    httpPort,
    domains: list(process.env.HTTPS_DOMAINS),
    certDir: at(process.env.HTTPS_CERT_DIR, path.join(base, 'certs')),
    acmeDir: at(process.env.ACME_DIR, path.join(base, 'acme')),
    agree: on(process.env.ACME_AGREE),
    email: String(process.env.ACME_EMAIL || '').trim(),
    staging: on(process.env.ACME_STAGING),
    directory: String(process.env.ACME_DIRECTORY_URL || '').trim(),
    renewDays: num(process.env.ACME_RENEW_DAYS, 30),
    autoRenew: on(process.env.ACME_AUTO_RENEW, true),
  };
}
const enabled = () => settings().enabled;

// ---------------------------------------------------------------- certificates

/** The names a certificate is for (its subjectAltName DNS names, else its CN), lower case. */
function namesOf(pem) {
  const x = new crypto.X509Certificate(pem);
  const san = String(x.subjectAltName || '').split(',').map((s) => s.trim()).filter((s) => /^DNS:/i.test(s)).map((s) => s.slice(4).toLowerCase());
  if (san.length) return { names: san, expires: new Date(x.validTo), issuer: (/CN=([^\n,]+)/.exec(x.issuer) || [, x.issuer])[1] };
  const cn = /CN=([^\n,]+)/.exec(x.subject);
  return { names: cn ? [cn[1].trim().toLowerCase()] : [], expires: new Date(x.validTo), issuer: (/CN=([^\n,]+)/.exec(x.issuer) || [, x.issuer])[1] };
}

const live = (s) => (s.domains.length ? path.join(s.acmeDir, 'live', s.domains[0]) : null);

/** Every certificate there is now: the ones in HTTPS_CERT_DIR and the Let's Encrypt one. Cached per file time. */
let cache = { stamp: '', certs: [] };
function certificates(s = settings()) {
  const pairs = [];
  try {
    for (const f of fs.readdirSync(s.certDir).sort()) {
      if (!/\.(crt|pem|cer)$/i.test(f)) continue;
      const key = path.join(s.certDir, f.replace(/\.(crt|pem|cer)$/i, '.key'));
      if (fs.existsSync(key)) pairs.push({ cert: path.join(s.certDir, f), key, kind: 'own' });
    }
  } catch { /* no folder of own certificates */ }
  const dir = live(s);
  if (dir && fs.existsSync(path.join(dir, 'fullchain.pem'))) pairs.push({ cert: path.join(dir, 'fullchain.pem'), key: path.join(dir, 'privkey.pem'), kind: 'acme' });
  const stamp = pairs.map((p) => { try { return `${p.cert}:${fs.statSync(p.cert).mtimeMs}:${fs.statSync(p.key).mtimeMs}`; } catch { return p.cert; } }).join('|');
  if (stamp === cache.stamp) return cache.certs;
  const certs = [];
  for (const p of pairs) {
    try {
      const pem = fs.readFileSync(p.cert), key = fs.readFileSync(p.key);
      certs.push({ ...p, ...namesOf(pem), context: tls.createSecureContext({ cert: pem, key, ecdhCurve: pqc.tlsGroups() }), pem, keyPem: key });
    } catch (e) { console.error(`[https] ${path.basename(p.cert)} could not be read: ${e.message}`); }
  }
  cache = { stamp, certs };
  return certs;
}

const matches = (name, pattern) => pattern === name || (pattern.startsWith('*.') && name.endsWith(pattern.slice(1)) && name.split('.').length === pattern.split('.').length);
/** The certificate for a name: an own one first (they are chosen on purpose), then Let's Encrypt's. */
function certFor(name, s) {
  const n = String(name || '').toLowerCase().replace(/\.$/, '');
  const all = certificates(s);
  return all.find((c) => c.kind === 'own' && c.names.some((p) => matches(n, p))) || all.find((c) => c.names.some((p) => matches(n, p))) || null;
}

// ---------------------------------------------------------------- Let's Encrypt (http-01)

const tokens = new Map();   // token → key authorization, while an order is open
const CHALLENGE = '/.well-known/acme-challenge/';
function challenge(req, res) {
  if (req.method !== 'GET' || !String(req.url || '').startsWith(CHALLENGE)) return false;
  const token = String(req.url).slice(CHALLENGE.length).split('?')[0];
  const answer = /^[\w-]{16,128}$/.test(token) ? tokens.get(token) : null;
  res.writeHead(answer ? 200 : 404, { 'Content-Type': 'text/plain', 'Content-Length': answer ? Buffer.byteLength(answer) : 0 });
  res.end(answer || '');
  return true;
}

/** The certificate's state: what it covers and how many days are left (null: none yet). */
function acmeState(s = settings()) {
  const dir = live(s);
  if (!dir) return null;
  try {
    const info = namesOf(fs.readFileSync(path.join(dir, 'fullchain.pem')));
    return { ...info, days: Math.floor((info.expires - Date.now()) / 864e5), covers: s.domains.every((d) => info.names.some((p) => matches(d, p))) };
  } catch { return null; }
}

const writeAtomic = (file, data) => { const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, data, { mode: 0o600 }); fs.renameSync(tmp, file); };

let running = null;
/** Orders or renews the certificate when it is due. Resolves with what happened; never rejects. */
function renew({ force = false, log = console.log } = {}) {
  if (running) return running;
  running = (async () => {
    const s = settings();
    if (!s.domains.length) return { skipped: 'no HTTPS_DOMAINS' };
    const now = acmeState(s);
    if (now && now.covers && now.days > s.renewDays && !force) return { skipped: `not due (${now.days} days left)` };
    if (!s.agree) {
      log('[https] A certificate is due, but ACME_AGREE=1 is not set: ordering one accepts the Let\'s Encrypt subscriber agreement (https://letsencrypt.org/repository/).');
      return { skipped: 'ACME_AGREE not set' };
    }
    let acme;
    try { acme = require('acme-client'); } catch { log('[https] The "acme-client" package is missing (npm install): no certificate can be ordered.'); return { skipped: 'acme-client missing' }; }
    const accountsDir = path.join(s.acmeDir, 'accounts'), accountFile = path.join(accountsDir, 'acme-client.json');
    fs.mkdirSync(accountsDir, { recursive: true });
    let account = null;
    try { account = JSON.parse(fs.readFileSync(accountFile, 'utf8')); } catch { /* the first order */ }
    const accountKey = account && account.key ? account.key : (await acme.crypto.createPrivateEcdsaKey('P-256')).toString();
    const client = new acme.Client({
      directoryUrl: s.directory || (s.staging ? acme.directory.letsencrypt.staging : acme.directory.letsencrypt.production),
      accountKey, ...(account && account.url ? { accountUrl: account.url } : {}),
    });
    const serverKey = await acme.crypto.createPrivateEcdsaKey('P-256');
    const [, csr] = await acme.crypto.createCsr({ commonName: s.domains[0], altNames: s.domains }, serverKey);
    log(`[https] Ordering a certificate for ${s.domains.join(', ')}${s.staging ? ' (staging)' : ''}…`);
    try {
      const chain = await client.auto({
        csr, email: s.email || undefined, termsOfServiceAgreed: true, challengePriority: ['http-01'],
        challengeCreateFn: async (authz, ch, keyAuthorization) => { tokens.set(ch.token, keyAuthorization); },
        challengeRemoveFn: async (authz, ch) => { tokens.delete(ch.token); },
      });
      writeAtomic(accountFile, JSON.stringify({ key: accountKey, url: client.getAccountUrl(), email: s.email, directory: s.directory || (s.staging ? 'staging' : 'production'), saved: new Date().toISOString() }, null, 2));
      const dir = live(s);
      fs.mkdirSync(dir, { recursive: true });
      writeAtomic(path.join(dir, 'privkey.pem'), serverKey);
      writeAtomic(path.join(dir, 'fullchain.pem'), chain);
      const after = acmeState(s);
      log(`[https] Certificate for ${s.domains.join(', ')} installed, valid until ${after ? after.expires.toISOString().slice(0, 10) : '?'}.`);
      return { renewed: true, expires: after && after.expires };
    } catch (e) {
      log(`[https] Ordering the certificate failed: ${e.message}`);
      return { error: e.message };
    }
  })().finally(() => { running = null; });
  return running;
}

// ---------------------------------------------------------------- the listeners

/** For start({ serve }): the TLS listener, plain HTTP beside it, and the renewal. null when HTTPS is off. */
function serve(app) {
  const s = settings();
  if (!s.enabled) return null;
  fs.mkdirSync(s.certDir, { recursive: true });
  const first = certificates(s)[0];
  const server = https.createServer({
    ...(first ? { cert: first.pem, key: first.keyPem } : {}),
    minVersion: 'TLSv1.2',
    // key exchange: OpenSSL's own list, with the post-quantum hybrid X25519MLKEM768 first on OpenSSL 3.5+ (core/pqc.js)
    ecdhCurve: pqc.tlsGroups(),
    SNICallback: (name, cb) => { const c = certFor(name, settings()); cb(null, c ? c.context : (certificates()[0] || {}).context); },
  }, app);

  const also = [];
  if (s.httpPort !== null) {
    also.push({
      port: s.httpPort,
      server: http.createServer((req, res) => {
        if (challenge(req, res)) return;
        const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
        // a name with a certificate goes to HTTPS; one without (yet) is served as it is
        if (host && certFor(host, settings())) {
          const port = (server.address() && server.address().port) || s.port;
          res.writeHead(308, { Location: `https://${host}${port === 443 ? '' : ':' + port}${req.url}`, 'Content-Length': 0 });
          return res.end();
        }
        app(req, res);
      }),
    });
  }

  for (const x of also) x.server.once('listening', () => console.log(`[https] plain HTTP on port ${x.server.address().port}: Let's Encrypt's challenges, and a redirect to HTTPS`));
  server.once('listening', () => console.log(pqc.tlsHybrid()
    ? `[https] key exchange: post-quantum hybrid ${pqc.HYBRID} first (TLS 1.3, OpenSSL ${process.versions.openssl})`
    : `[https] key exchange without post-quantum protection: OpenSSL ${process.versions.openssl} has no ML-KEM (a Node.js release with OpenSSL 3.5+ does)`));

  const timers = [];
  if (s.domains.length && s.autoRenew) {
    timers.push(setTimeout(() => renew().catch(() => {}), num(process.env.ACME_FIRST_RUN_MS, 5000)));
    timers.push(setInterval(() => renew().catch(() => {}), 12 * 3600e3));
    timers.forEach((t) => t.unref());
  }
  const host = s.domains[0] || (first && first.names[0]) || 'localhost';
  setImmediate(() => describe(s));
  return { server, port: s.port, also, url: `https://${host}${s.port === 443 ? '' : ':' + s.port}`, close() { timers.forEach(clearTimeout); } };
}

/** What the start says about the certificates. */
function describe(s = settings(), log = console.log) {
  for (const c of certificates(s)) {
    const days = Math.floor((c.expires - Date.now()) / 864e5);
    log(`[https] ${c.kind === 'acme' ? 'Let\'s Encrypt' : 'own'} certificate for ${c.names.join(', ')}: ${days < 0 ? 'EXPIRED' : `${days} days left`} (${c.issuer})`);
  }
  if (s.domains.length && !acmeState(s)) log(`[https] No certificate for ${s.domains.join(', ')} yet: ${s.agree ? 'ordering one in a moment' : 'set ACME_AGREE=1 to order one'}. Until then those names are served over HTTP.`);
  if (!certificates(s).length && !s.domains.length) log(`[https] HTTPS is on but there is no certificate: set HTTPS_DOMAINS for Let's Encrypt, or put a .crt and .key in ${s.certDir}.`);
}

function status() {
  const s = settings();
  return { enabled: s.enabled, port: s.port, http_port: s.httpPort, domains: s.domains, acme: acmeState(s),
    certificates: certificates(s).map((c) => ({ kind: c.kind, names: c.names, expires: c.expires, issuer: c.issuer })) };
}

module.exports = { serve, renew, status, enabled, settings, certFor, challenge, _tokens: tokens };
