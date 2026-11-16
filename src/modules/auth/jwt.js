'use strict';
// Tiny JWT helpers on top of node:crypto: verify RS256/ES256 against JWKS or x509 certs, sign ES256 (Apple).
const crypto = require('crypto');

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const fromB64 = (s) => Buffer.from(String(s), 'base64url');

function decode(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  return { header: JSON.parse(fromB64(parts[0])), payload: JSON.parse(fromB64(parts[1])), signed: parts[0] + '.' + parts[1], sig: fromB64(parts[2]) };
}

// ---- key caches ----
const cache = new Map(); // url -> { at, ttl, keys: Map(kid -> KeyObject) }
function maxAge(res, fallback = 3600) {
  const m = /max-age=(\d+)/.exec(res.headers.get('cache-control') || '');
  return (m ? +m[1] : fallback) * 1000;
}
async function jwks(url, force = false) {
  const c = cache.get(url);
  if (c && !force && Date.now() - c.at < c.ttl) return c.keys;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Could not load signing keys (${res.status})`);
  const data = await res.json();
  const keys = new Map();
  if (Array.isArray(data.keys)) for (const k of data.keys) { try { keys.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })); } catch {} }
  else for (const [kid, pem] of Object.entries(data)) { try { keys.set(kid, new crypto.X509Certificate(pem).publicKey); } catch {} } // x509 map (Firebase)
  cache.set(url, { at: Date.now(), ttl: maxAge(res), keys });
  return keys;
}

/**
 * Verifies signature and standard claims.
 * @param {object} o { keysUrl, issuer (string | fn(payload)=>bool), audience, nonce, algs }
 */
async function verify(token, o) {
  const { header, payload, signed, sig } = decode(token);
  const algs = o.algs || ['RS256'];
  if (!algs.includes(header.alg)) throw new Error(`Unexpected token algorithm ${header.alg}`);
  let keys = await jwks(o.keysUrl);
  if (!keys.has(header.kid)) keys = await jwks(o.keysUrl, true); // key rotation
  const key = keys.get(header.kid);
  if (!key) throw new Error('Token signed with an unknown key');
  const ok = header.alg === 'RS256'
    ? crypto.verify('sha256', Buffer.from(signed), key, sig)
    : crypto.verify('sha256', Buffer.from(signed), { key, dsaEncoding: 'ieee-p1363' }, sig);
  if (!ok) throw new Error('Invalid token signature');
  const now = Math.floor(Date.now() / 1000), skew = 120;
  if (!payload.exp || payload.exp < now - skew) throw new Error('Token expired');
  if (payload.iat && payload.iat > now + skew) throw new Error('Token issued in the future');
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(o.audience)) throw new Error('Token is meant for another application');
  const issOk = typeof o.issuer === 'function' ? o.issuer(payload) : payload.iss === o.issuer;
  if (!issOk) throw new Error('Token issuer is not trusted');
  if (o.nonce !== undefined && payload.nonce !== o.nonce) throw new Error('Token nonce mismatch');
  if (!payload.sub) throw new Error('Token has no subject');
  return payload;
}

// ES256 JWT (Sign in with Apple client secret)
function signES256(payload, pem, kid) {
  const head = b64url(JSON.stringify({ alg: 'ES256', kid, typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key: crypto.createPrivateKey(pem), dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64url(sig)}`;
}

module.exports = { decode, verify, signES256, jwks, b64url };
