'use strict';
// HTTPS of the CMS's own (src/core/https.js, HTTPS=on): the certificate per name (SNI) from HTTPS_CERT_DIR, plain HTTP
// beside it that redirects a name with a certificate and serves one without, and Let's Encrypt's challenge path.
// The certificates are made here (self-signed, through @peculiar/x509 that comes with acme-client).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');
const { tmpDir, TARGET, ADMIN } = require('./helpers');

async function selfSigned(name) {
  const x509 = require('@peculiar/x509');
  const { webcrypto } = require('crypto');
  x509.cryptoProvider.set(webcrypto);
  const alg = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
  const keys = await webcrypto.subtle.generateKey(alg, true, ['sign', 'verify']);
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: '01', name: `CN=${name}`, notBefore: new Date(Date.now() - 864e5), notAfter: new Date(Date.now() + 365 * 864e5), keys, signingAlgorithm: alg,
    extensions: [new x509.SubjectAlternativeNameExtension([{ type: 'dns', value: name }, { type: 'dns', value: 'www.' + name }])],
  });
  const pkcs8 = Buffer.from(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey)).toString('base64').replace(/.{64}/g, '$&\n');
  return { cert: cert.toString('pem'), key: `-----BEGIN PRIVATE KEY-----\n${pkcs8}\n-----END PRIVATE KEY-----\n` };
}

let child, log = '', ports = {};
before(async () => {
  const data = tmpDir('https'), certs = path.join(data, 'mine');
  fs.mkdirSync(certs, { recursive: true });
  for (const n of ['one.test', 'two.test']) { const c = await selfSigned(n); fs.writeFileSync(path.join(certs, n + '.crt'), c.cert); fs.writeFileSync(path.join(certs, n + '.key'), c.key); }
  child = spawn(process.execPath, [path.join(TARGET, 'server.js')], {
    cwd: TARGET, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HEMWEB_ROOT: TARGET, DATA_DIR: data, ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, NODE_ENV: 'test',
      HTTPS: 'on', HTTPS_PORT: '0', HTTP_PORT: '0', HTTPS_CERT_DIR: certs, HTTPS_DOMAINS: 'three.test', ACME_AGREE: '', ACME_FIRST_RUN_MS: '100' },
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('did not start:\n' + log)), 20000);
    const on = (d) => {
      log += d;
      const a = /running on https:\/\/[^ ]+ \(port (\d+)/.exec(log), b = /plain HTTP on port (\d+)/.exec(log);
      if (a && b) { ports = { https: +a[1], http: +b[1] }; clearTimeout(t); resolve(); }
    };
    child.stdout.on('data', on); child.stderr.on('data', on);
  });
});
after(() => new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); setTimeout(r, 4000).unref(); }));

const tlsGet = (servername, p = '/') => new Promise((resolve, reject) => {
  const req = https.request({ host: '127.0.0.1', port: ports.https, path: p, servername, rejectUnauthorized: false, agent: false, headers: { Host: servername } }, (res) => {
    const subject = res.socket.getPeerCertificate().subject;
    let body = ''; res.on('data', (d) => { body += d; }); res.on('end', () => resolve({ status: res.statusCode, subject, headers: res.headers, body }));
  });
  req.on('error', reject); req.end();
});
const plainGet = (host, p = '/') => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: ports.http, path: p, headers: { Host: host } }, (res) => {
    let body = ''; res.on('data', (d) => { body += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
  }).on('error', reject);
});

test('each name gets its own certificate, and the site is served over HTTPS', async () => {
  const one = await tlsGet('one.test');
  assert.equal(one.subject.CN, 'one.test');
  assert.equal(one.status, 200);
  assert.match(one.body, /<html/i);
  assert.equal((await tlsGet('www.two.test')).subject.CN, 'two.test');
  assert.match(log, /own certificate for one\.test, www\.one\.test: \d+ days left/);
});

test('plain HTTP: a name with a certificate is redirected, one without is served', async () => {
  const r = await plainGet('one.test', '/about?x=1');
  assert.equal(r.status, 308);
  assert.equal(r.headers.location, `https://one.test:${ports.https}/about?x=1`);
  const other = await plainGet('three.test');
  assert.equal(other.status, 200, 'no certificate yet: served as it is');
  assert.match(other.body, /<html/i);
});

test('Let\'s Encrypt: the challenge path is answered, and nothing is ordered without ACME_AGREE', async () => {
  const r = await plainGet('three.test', '/.well-known/acme-challenge/abcdefghijklmnopqrstuvwx');
  assert.equal(r.status, 404);
  assert.equal(r.body, '');
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.match(log, /No certificate for three\.test yet: set ACME_AGREE=1 to order one/);
  assert.match(log, /ACME_AGREE=1 is not set/);
});
