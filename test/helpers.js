'use strict';
// Test helpers: start an isolated server (source or the obfuscated dist build), an HTTP client
// with cookies + CSRF, and mock Mollie / SMTP / OpenID / Firebase services.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const TARGET = process.env.HEMWEB_TEST_TARGET === 'dist' ? path.join(ROOT, 'dist') : ROOT;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) HemwebTest/1.0';
const ADMIN = { email: 'admin@example.com', password: 'Admin-password-123' };

function tmpDir(name) { return fs.mkdtempSync(path.join(os.tmpdir(), `hemweb-${name}-`)); }

async function startServer(env = {}, { dataDir = tmpDir('data') } = {}) {
  const child = spawn(process.execPath, [path.join(TARGET, 'server.js')], {
    cwd: TARGET,
    env: { ...process.env, HEMWEB_UPLOAD_DIR: '', HEMWEB_ROOT: TARGET, DATA_DIR: dataDir, PORT: '0', ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, NODE_ENV: 'test', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  const port = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Server did not start:\n' + log)), 20000);
    const on = (d) => { log += d; const m = /running on http:\/\/localhost:(\d+)/.exec(log); if (m) { clearTimeout(t); resolve(+m[1]); } };
    child.stdout.on('data', on); child.stderr.on('data', on);
    child.on('exit', (c) => { clearTimeout(t); reject(new Error(`Server exited (${c}):\n${log}`)); });
  });
  child.removeAllListeners('exit');
  const base = `http://localhost:${port}`;
  return { child, port, base, dataDir, log: () => log, stop: () => new Promise(r => { child.once('exit', r); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 4000).unref(); }) };
}

// Minimal cookie-aware client
function client(base, { ua = UA, origin = true } = {}) {
  const jar = {};
  const c = {
    jar, csrf: null, ua,
    cookieHeader() { return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '); },
    async req(method, url, body, headers = {}) {
      const h = { 'User-Agent': c.ua, Accept: 'application/json', ...headers };
      if (Object.keys(jar).length) h.Cookie = c.cookieHeader();
      if (c.csrf && !h['X-CSRF-Token']) h['X-CSRF-Token'] = c.csrf;
      if (origin && method !== 'GET' && !('Origin' in h)) h.Origin = base;
      let payload;
      if (body !== undefined && !(typeof body === 'string')) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); } else payload = body;
      let res;
      // "fetch failed" alone says nothing: the request and the reason underneath (ECONNRESET, a bad header …) go with it
      // a kept-alive connection the server closed just as it was reused (read ECONNRESET, seen with Node 26): a GET is
      // asked again once, as browsers do
      const go = () => fetch(base + url, { method, headers: h, body: payload, redirect: 'manual' });
      try { try { res = await go(); } catch (e) { if (method !== 'GET' || !['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE'].includes(e?.cause?.code)) throw e; res = await go(); } }
      catch (e) { throw new Error(`${method} ${url}: ${e.message}${e.cause ? ` (${[e.cause.code, e.cause.message].filter(Boolean).join(': ')})` : ''}`, { cause: e }); }
      for (const sc of res.headers.getSetCookie()) {
        const [kv] = sc.split(';'); const i = kv.indexOf('=');
        const k = kv.slice(0, i), v = kv.slice(i + 1);
        if (/Max-Age=0/i.test(sc) || v === '') delete jar[k]; else jar[k] = v;
      }
      const text = await res.text();
      let json = null; try { json = JSON.parse(text); } catch {}
      return { status: res.status, headers: res.headers, text, json, setCookies: res.headers.getSetCookie() };
    },
    get: (u, h) => c.req('GET', u, undefined, h), post: (u, b, h) => c.req('POST', u, b, h), put: (u, b, h) => c.req('PUT', u, b, h), del: (u, h) => c.req('DELETE', u, undefined, h),
    async hash(password) { const p = (await c.get('/admin/api/auth/params')).json; return crypto.pbkdf2Sync(password, p.salt, p.iterations, 32, 'sha256').toString('hex'); },
    async login(email = ADMIN.email, password = ADMIN.password) {
      const r = await c.post('/admin/api/auth/login', { email, hash: await c.hash(password) });
      if (r.status !== 200) throw new Error('login failed: ' + r.text);
      c.csrf = r.json.csrf;
      return r;
    },
  };
  return c;
}

// ---------- mock Mollie ----------
function mockMollie() {
  const payments = new Map(); const calls = [];
  let n = 0;
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    const auth = req.headers.authorization || '';
    calls.push({ method: req.method, url: req.url, auth, body: body ? JSON.parse(body) : null });
    const send = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/hal+json' }); res.end(JSON.stringify(j)); };
    if (!/^Bearer (test|live)_/.test(auth)) return send(401, { status: 401, title: 'Unauthorized Request', detail: 'Missing authentication, or failed to authenticate' });
    if (req.method === 'GET' && req.url === '/v2/methods') return send(200, { count: 2, _embedded: { methods: [{ id: 'ideal', description: 'iDEAL' }, { id: 'creditcard', description: 'Card' }] } });
    if (req.method === 'POST' && req.url === '/v2/payments') {
      const b = JSON.parse(body);
      if (!/^\d+\.\d{2}$/.test(b.amount.value)) return send(422, { detail: 'amount.value must have 2 decimals' });
      const p = { resource: 'payment', id: 'tr_mock' + (++n), mode: auth.includes('live_') ? 'live' : 'test', status: 'open', amount: b.amount, description: b.description, metadata: b.metadata, redirectUrl: b.redirectUrl, webhookUrl: b.webhookUrl,
        _links: { checkout: { href: 'https://www.mollie.com/checkout/mock/' + n } } };
      payments.set(p.id, p);
      return send(201, p);
    }
    let m = /^\/v2\/payments\/(tr_\w+)$/.exec(req.url);
    if (req.method === 'GET' && m) { const p = payments.get(m[1]); return p ? send(200, p) : send(404, { detail: 'not found' }); }
    m = /^\/v2\/payments\/(tr_\w+)\/refunds$/.exec(req.url);
    if (req.method === 'POST' && m) { const p = payments.get(m[1]); const b = JSON.parse(body); p.amountRefunded = b.amount; return send(201, { resource: 'refund', id: 're_mock1', status: 'pending', amount: b.amount }); }
    send(404, { detail: 'unknown endpoint ' + req.url });
  });
  return listen(server).then(port => ({ base: `http://localhost:${port}/v2`, payments, calls, close: () => server.close(),
    setStatus(id, status) { payments.get(id).status = status; } }));
}

// ---------- mock SMTP (plain, no TLS) ----------
function mockSmtp() {
  const messages = [];
  const server = net.createServer((sock) => {
    let buf = '', data = false, msg = { from: '', to: [], raw: '' };
    sock.write('220 mock ESMTP\r\n');
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) {
          if (line === '.') { data = false; messages.push(msg); msg = { from: '', to: [], raw: '' }; sock.write('250 OK queued\r\n'); }
          else msg.raw += line.replace(/^\.\./, '.') + '\n';
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') sock.write('250-mock\r\n250 8BITMIME\r\n');
        else if (cmd === 'HELO') sock.write('250 mock\r\n');
        else if (cmd === 'MAIL') { msg.from = line; sock.write('250 OK\r\n'); }
        else if (cmd === 'RCPT') { msg.to.push(line); sock.write('250 OK\r\n'); }
        else if (cmd === 'DATA') { data = true; sock.write('354 go\r\n'); }
        else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
        else if (cmd === 'RSET' || cmd === 'NOOP') sock.write('250 OK\r\n');
        else sock.write('502 not implemented\r\n');
      }
    });
  });
  return listen(server).then(port => ({ port, messages, close: () => server.close() }));
}

// ---------- mock OpenID Connect provider ----------
function b64url(x) { return Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url'); }
function signRS256(payload, key, kid) {
  const h = b64url({ alg: 'RS256', kid, typ: 'JWT' }), p = b64url(payload);
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(h + '.' + p), key).toString('base64url')}`;
}
function mockOidc() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'k1';
  const st = { issuer: '', codes: new Map(), tokenCalls: [] };
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    const u = new URL(req.url, st.issuer);
    const json = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (u.pathname === '/.well-known/openid-configuration') return json(200, { issuer: st.issuer, authorization_endpoint: st.issuer + '/authorize', token_endpoint: st.issuer + '/token', jwks_uri: st.issuer + '/jwks' });
    if (u.pathname === '/jwks') return json(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] });
    if (u.pathname === '/token') {
      const f = new URLSearchParams(body); st.tokenCalls.push(Object.fromEntries(f));
      const c = st.codes.get(f.get('code'));
      if (!c) return json(400, { error: 'invalid_grant' });
      if (c.pkce && crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') !== c.pkce) return json(400, { error: 'invalid_grant', error_description: 'PKCE failed' });
      const now = Math.floor(Date.now() / 1000);
      return json(200, { access_token: 'at', id_token: signRS256({ iss: st.issuer, aud: f.get('client_id'), sub: c.sub, email: c.email, email_verified: c.verified, nonce: c.nonce, iat: now, exp: now + 600, name: 'Test Person' }, privateKey, kid) });
    }
    json(404, {});
  });
  return listen(server).then(port => {
    st.issuer = `http://localhost:${port}`;
    return { ...st, issuer: st.issuer, discovery: st.issuer + '/.well-known/openid-configuration', close: () => server.close(),
      issue(code, claims) { st.codes.set(code, claims); }, tokenCalls: st.tokenCalls, privateKey, kid };
  });
}

// A self-signed X.509 certificate (PEM) for an RSA key, made with Node alone (no openssl on Windows servers):
// version 3, SHA-256 with RSA, valid from an hour ago for two days.
function selfSignedCert(key, cn) {
  const len = (n) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
  const tlv = (tag, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(body.length), body]); };
  const seq = (...p) => tlv(0x30, ...p);
  const oid = (s) => { const a = s.split('.').map(Number), out = [40 * a[0] + a[1]]; for (const v of a.slice(2)) { const b = []; let x = v; do { b.unshift(x & 127); x >>= 7; } while (x); out.push(...b.map((y, i) => (i < b.length - 1 ? y | 128 : y))); } return tlv(0x06, Buffer.from(out)); };
  const time = (d) => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
  const name = seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(cn)))));
  const alg = seq(oid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]));
  const serial = crypto.randomBytes(8); serial[0] &= 0x7f;
  const spki = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
  const tbs = seq(tlv(0xa0, tlv(0x02, Buffer.from([2]))), tlv(0x02, serial), alg, name, seq(time(new Date(Date.now() - 3600e3)), time(new Date(Date.now() + 2 * 86400e3))), name, spki);
  const sig = crypto.sign('sha256', tbs, key);
  const der = seq(tbs, alg, tlv(0x03, Buffer.concat([Buffer.from([0]), sig])));
  return `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
}

// ---------- mock Firebase signing certificates (x509, like Google's endpoint) ----------
function mockFirebaseCerts() {
  const { privateKey: key } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const cert = selfSignedCert(key, 'securetoken');
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' }); res.end(JSON.stringify({ fb1: cert })); });
  return listen(server).then(port => ({ url: `http://localhost:${port}/certs`, close: () => server.close(),
    token(projectId, claims) {
      const now = Math.floor(Date.now() / 1000);
      return signRS256({ iss: `https://securetoken.google.com/${projectId}`, aud: projectId, auth_time: now, iat: now, exp: now + 3600, sub: 'fbuid1', firebase: { sign_in_provider: 'google.com' }, ...claims }, key, 'fb1');
    } }));
}

function listen(server) { return new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port))); }
const wait = (ms) => new Promise(r => setTimeout(r, ms));

module.exports = { startServer, client, mockMollie, mockSmtp, mockOidc, mockFirebaseCerts, selfSignedCert, tmpDir, wait, ADMIN, UA, ROOT, TARGET, signRS256 };
