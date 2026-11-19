'use strict';
// Hardening from the security test of 19 Nov 2026: the admin refuses injected <style> elements (its own styles are
// files; style attributes stay), a request the body parser cannot read gets a plain answer, and security.txt says
// where to report a problem. The link checker never visits this server or its network.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let srv, admin;
before(async () => { srv = await startServer(); admin = client(srv.base); await admin.login(); });
after(() => srv.stop());

test('the admin refuses injected <style> elements; the site and a fixed block’s preview keep their inline styles', async () => {
  const csp = async (path, c = client(srv.base)) => (await c.get(path, { Accept: 'text/html' })).headers.get('content-security-policy') || '';
  const a = await csp('/admin/');
  assert.match(a, /style-src-elem 'self'(;|$)/);
  assert.match(a, /style-src-attr 'unsafe-inline'/);
  assert.match(a, /style-src 'self' 'unsafe-inline'/, 'browsers without style-src-elem keep working');
  assert.doesNotMatch(await csp('/'), /style-src-elem/, 'the site’s theme writes its colours into the page');
  assert.doesNotMatch(await csp('/administrator-not-admin'), /style-src-elem/);
  assert.doesNotMatch(await csp('/admin/fixed-preview/footer', admin), /style-src-elem/, 'a fixed block is previewed in the site’s theme');
});

test('a request the body parser cannot read: a plain answer, not the parser’s words', async () => {
  const r = await fetch(srv.base + '/admin/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: srv.base }, body: '{bad' });
  assert.equal(r.status, 400);
  const j = await r.json();
  assert.equal(j.error, 'Invalid request');
  assert.doesNotMatch(JSON.stringify(j), /position|JSON at|property name/);
});

test('security.txt: the site’s contact address, valid for a year; none without an address', async () => {
  const r = await client(srv.base).get('/.well-known/security.txt');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/plain/);
  assert.match(r.text, /^Contact: mailto:hello@example\.com$/m);
  const exp = /^Expires: (\S+)$/m.exec(r.text);
  assert.ok(exp && Date.parse(exp[1]) > Date.now() + 360 * 864e5 && Date.parse(exp[1]) < Date.now() + 366 * 864e5, r.text);
  assert.match(r.text, /^Canonical: .*\/\.well-known\/security\.txt$/m);
  const site = (await admin.get('/admin/api/settings')).json;
  const cur = site.site || site;
  assert.equal((await admin.put('/admin/api/settings', { ...cur, email: '' })).status, 200);
  assert.equal((await client(srv.base).get('/.well-known/security.txt')).status, 404);
  assert.equal((await admin.put('/admin/api/settings', { ...cur, email: 'hello@example.com' })).status, 200);
});

test('the link checker never visits this server or its network', async () => {
  const { _publicUrl: pub } = require('../src/modules/tests/crawler');
  for (const u of ['http://127.0.0.1:3000/', 'http://localhost/', 'http://10.0.0.5/', 'http://192.168.1.1/admin', 'http://172.20.0.1/', 'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/', 'http://[fd00::1]/', 'http://[::ffff:127.0.0.1]/', 'http://printer.local/', 'ftp://example.com/', 'file:///etc/passwd', 'http://100.64.0.1/'])
    assert.equal(await pub(u), false, u);
  for (const u of ['https://93.184.216.34/', 'http://8.8.8.8/']) assert.equal(await pub(u), true, u);
});
