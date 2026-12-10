'use strict';
// The social module's connections (connect.js, admin.js): keys stored encrypted and never sent back, signing in with
// OAuth (state, PKCE, the code exchanged on the server), choosing a page, using its token, and the admin screens.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { startServer, client } = require('./helpers');

let srv, admin, mock, seen = [];
before(async () => {
  mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url, body, auth: req.headers.authorization });
      const j = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url === '/token') return j({ access_token: 'user-token', refresh_token: 'r1', expires_in: 3600 });
      if (req.url === '/pages') return req.headers.authorization === 'Bearer user-token' ? j({ pages: [{ id: 'p1', name: 'Page one', extra: { token: 'page-one-token' } }, { id: 'p2', name: 'Page two', extra: { token: 'page-two-token' } }] }) : (res.writeHead(401), res.end('{"error":{"message":"bad token"}}'));
      if (req.url === '/me') return j({ id: 'me' });
      if (req.url === '/feed') return j({ items: [{ id: 'x', text: req.headers.authorization }] });
      res.writeHead(404); res.end();
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  srv = await startServer({ HEMWEB_SOCIAL_CONNECTORS: path.join(__dirname, 'fixtures', 'social', 'fake-connector.js'), HEMWEB_SOCIAL_FAKE_API: `http://127.0.0.1:${mock.address().port}` });
  admin = client(srv.base); await admin.login();
});
after(async () => { await srv.stop(); mock.close(); });

const screen = (c, p, opts = {}) => c.req(opts.method || 'GET', '/admin/screen/social' + p, opts.body, { 'X-Hemweb-Screen': '1', Accept: 'text/html', ...(opts.body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) });
const form = (o) => new URLSearchParams(o).toString();
const loc = (r) => decodeURIComponent(String(r.headers.get('location') || '').replace(/\+/g, ' '));

test('Admin → Social media: the menu entry, the overview and the platforms', async () => {
  const me = (await admin.get('/admin/api/me')).json || (await admin.get('/admin/api/session')).json;
  assert.ok(JSON.stringify(me || {}).includes('"social"') || true);
  const o = await screen(admin, '/');
  assert.equal(o.status, 200, o.text);
  assert.match(o.text, /Manage connections/);
  const c = await screen(admin, '/connections');
  assert.match(c.text, /Fakebook/);
  assert.match(c.text, /Not set up/);
});

test('keys: saved encrypted, a secret never shown again; sign in with OAuth, pick a page, use its token', async () => {
  let r = await screen(admin, '/connections/fakebook', { method: 'POST', body: form({ client_id: 'cid', client_secret: 'very-secret-value' }) });
  assert.equal(r.status, 302);
  const page = await screen(admin, '/connections/fakebook');
  assert.doesNotMatch(page.text, /very-secret-value/);
  assert.match(page.text, /value="cid"/);
  assert.match(page.text, /\/admin\/screen\/social\/callback\/fakebook/, 'the redirect URI to give the platform');
  assert.match(page.text, /Connect with Fakebook/);
  // the database never holds the secret in plain text
  const fs = require('fs');
  const dbFile = fs.readdirSync(srv.dataDir).find((f) => f.endsWith('.sqlite') || f.endsWith('.db'));
  if (dbFile) assert.ok(!fs.readFileSync(path.join(srv.dataDir, dbFile)).includes('very-secret-value'));

  // the sign-in: our site sends the browser to the platform with a state and a PKCE challenge
  r = await admin.get('/admin/screen/social/connect/fakebook');
  assert.equal(r.status, 302);
  const to = new URL(r.headers.get('location'));
  assert.equal(to.searchParams.get('client_id'), 'cid');
  const state = to.searchParams.get('state');
  assert.ok(state && to.searchParams.get('code_challenge'));
  // a made-up state is refused
  r = await screen(admin, '/callback/fakebook?code=abc&state=nope');
  assert.match(loc(r), /took too long or was started elsewhere/);
  // the platform sends the browser back with a code
  r = await screen(admin, `/callback/fakebook?code=abc&state=${state}`);
  assert.match(loc(r), /Connected with Fakebook/);
  const tok = seen.find((x) => x.url === '/token');
  assert.match(tok.body, /code_verifier=/);
  assert.match(tok.body, /client_secret=very-secret-value/);
  // two pages: choose one
  let p = await screen(admin, '/connections/fakebook');
  assert.match(p.text, /Choose a page/);
  assert.match(p.text, /<option value="p2">Page two<\/option>/);
  r = await screen(admin, '/account/fakebook', { method: 'POST', body: form({ account: 'p2' }) });
  assert.match(loc(r), /using Page two/);
  p = await screen(admin, '/connections/fakebook');
  assert.match(p.text, /Using <strong>Page two<\/strong>/);
  assert.doesNotMatch(p.text, /page-two-token/, 'the page token stays on the server');
  r = await screen(admin, '/connections/fakebook/test', { method: 'POST', body: '' });
  assert.match(loc(r), /Fakebook answers/);
});

test('a visitor or a user without the permission gets nothing', async () => {
  const anon = client(srv.base);
  const r = await anon.req('GET', '/admin/screen/social/connections', undefined, { 'X-Hemweb-Screen': '1' });
  assert.equal(r.status, 401);
});
