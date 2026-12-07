'use strict';
/*
 * Post-quantum protection: what a quantum computer could break, and where the CMS stands.
 *
 * A large quantum computer (Shor's algorithm) breaks RSA and elliptic curves (ECDH, ECDSA, Ed25519): the key exchange
 * of a connection and digital signatures. It doesn't break symmetric encryption and hashes in the same way (Grover's
 * algorithm at most halves their strength), so 256-bit keys and SHA-256 stay safe.
 *
 *   Connections (HTTPS, and the CMS's own connections to mail servers and APIs)
 *     Encrypted traffic can be recorded now and decrypted later ("harvest now, decrypt later"), so the key exchange
 *     matters today. With OpenSSL 3.5 or newer (recent Node.js 22 and 24 LTS releases ship it), TLS 1.3 offers the hybrid
 *     X25519MLKEM768 first: ML-KEM-768 (FIPS 203) together with X25519, safe as long as either one holds. Node.js uses
 *     OpenSSL's own list for that ('auto'); the CMS doesn't narrow it. HEMWEB_TLS_GROUPS can set a list of its own.
 *   Git over SSH (CMS and site updates)
 *     OpenSSH 9.0 and later offers sntrup761x25519, OpenSSH 9.9 and later mlkem768x25519: the CMS puts them first when
 *     the ssh on this server has them (sshKexOption).
 *   Data stored by the CMS
 *     Secrets in the database: AES-256-GCM with a 256-bit key (HKDF-SHA-256). Passwords: PBKDF2-SHA-256 in the browser,
 *     then HMAC-SHA-256 (pepper) and scrypt. Sessions, links and tokens: 256-bit random values; signed form tokens:
 *     HMAC-SHA-256. None of these depends on RSA or elliptic curves.
 *   What isn't up to the CMS
 *     Certificates (Let's Encrypt issues ECDSA/RSA; no public CA issues post-quantum certificates yet), DKIM (mail
 *     servers check RSA), and the keys of payment providers and sign-in services (bunq, Apple, Google). A signature
 *     can only be forged while it is checked, with a quantum computer that exists then, so these can follow later.
 */
const tls = require('tls');
const { spawnSync } = require('child_process');

const HYBRID = 'X25519MLKEM768';
let tlsOk = null, kex = undefined;

/** Whether this Node.js (its OpenSSL) can do the hybrid post-quantum key exchange in TLS 1.3. */
function tlsHybrid() {
  if (tlsOk === null) {
    try { tls.createSecureContext({ ecdhCurve: HYBRID }); tlsOk = true; } catch { tlsOk = false; }
  }
  return tlsOk;
}

/** The key exchange groups for the HTTPS server: HEMWEB_TLS_GROUPS, else OpenSSL's own ('auto', hybrid first on 3.5+). */
let groups = null;
function tlsGroups() {
  if (groups) return groups;
  const own = String(process.env.HEMWEB_TLS_GROUPS || '').trim();
  groups = 'auto';
  if (own) {
    try { tls.createSecureContext({ ecdhCurve: own }); groups = own; } catch { console.warn(`[pqc] HEMWEB_TLS_GROUPS "${own}" is not supported here; using OpenSSL's default`); }
  }
  return groups;
}

// the post-quantum key exchanges of the ssh on this server, best first (none when ssh is missing or too old)
const PQ_KEX = ['mlkem768x25519-sha256', 'sntrup761x25519-sha512', 'sntrup761x25519-sha512@openssh.com'];
function sshPqKex() {
  if (kex === undefined) {
    try {
      const r = spawnSync('ssh', ['-Q', 'kex'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
      const have = new Set(String(r.stdout || '').split(/\s+/).filter(Boolean));
      kex = r.status === 0 ? PQ_KEX.filter((k) => have.has(k)) : [];
    } catch { kex = []; }
  }
  return kex;
}
/** The ssh option that puts the post-quantum key exchanges first ('^' = before ssh's own list); '' when there are none. */
function sshKexOption() {
  const k = sshPqKex();
  return k.length ? `-o KexAlgorithms=^${k.join(',')}` : '';
}

/** For the security report: what is protected against quantum computers, and what isn't yet. */
function status() {
  const openssl = process.versions.openssl || '';
  return { openssl, node: process.version, tls: tlsHybrid(), tlsGroup: tlsHybrid() ? HYBRID : null, ssh: sshPqKex() };
}

module.exports = { tlsHybrid, tlsGroups, sshKexOption, sshPqKex, status, HYBRID };
