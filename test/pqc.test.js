'use strict';
// Post-quantum protection (src/core/pqc.js): what this Node.js and ssh can do, and how the CMS uses it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const tls = require('tls');
const path = require('path');
const { TARGET } = require('./helpers');
const pqc = require(path.join(TARGET, 'src', 'core', 'pqc'));

test('pqc: the hybrid key exchange is found exactly when OpenSSL has ML-KEM', () => {
  let has = true;
  try { tls.createSecureContext({ ecdhCurve: 'X25519MLKEM768' }); } catch { has = false; }
  assert.equal(pqc.tlsHybrid(), has);
  const s = pqc.status();
  assert.equal(s.tls, has);
  assert.equal(s.tlsGroup, has ? 'X25519MLKEM768' : null);
  assert.equal(s.openssl, process.versions.openssl);
  assert.ok(Array.isArray(s.ssh));
  // OpenSSL 3.5 and later have it; then Node.js's own list ('auto') offers it first
  const [maj, min] = process.versions.openssl.split('.').map(Number);
  if (maj > 3 || (maj === 3 && min >= 5)) assert.ok(has, `OpenSSL ${process.versions.openssl} should have ML-KEM`);
  assert.equal(pqc.tlsGroups(), 'auto');
});

test('pqc: ssh gets the post-quantum key exchanges first, only the ones it has', () => {
  const opt = pqc.sshKexOption(), k = pqc.sshPqKex();
  if (!k.length) assert.equal(opt, '');
  else {
    assert.match(opt, /^-o KexAlgorithms=\^[a-z0-9@.,-]+$/);
    for (const x of k) assert.ok(['mlkem768x25519-sha256', 'sntrup761x25519-sha512', 'sntrup761x25519-sha512@openssh.com'].includes(x));
  }
});
