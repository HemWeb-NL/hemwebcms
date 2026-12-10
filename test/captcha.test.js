'use strict';
// 1.15.1: a captcha (Cloudflare Turnstile / Google reCAPTCHA) set up under Integrations → Captcha, asked on the site's
// forms and the CMS sign-in, checked at a stand-in for the provider.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startServer, client, wait } = require('./helpers');

let srv, admin, provider;
const seen = [];
function standIn() {
  const server = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
      const q = new URLSearchParams(b);
      seen.push({ secret: q.get('secret'), response: q.get('response') });
      res.setHeader('content-type', 'application/json');
      if (q.get('secret') !== 'the-secret') return res.end(JSON.stringify({ success: false, 'error-codes': ['invalid-input-secret'] }));
      if (q.get('response') === 'good-token') return res.end(JSON.stringify({ success: true, action: 'forms' }));
      res.end(JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }));
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/siteverify` })));
}
before(async () => {
  provider = await standIn();
  srv = await startServer({ HEMWEB_CAPTCHA_VERIFY_URL: provider.url });
  admin = client(srv.base); await admin.login();
});
after(async () => { await srv.stop(); provider.server.close(); });

const tokenOf = (html) => (/name="_t" value="([^"]+)"/.exec(html.slice(html.indexOf('action="/forms/contact"'))) || [])[1];
const PANEL = '/admin/api/module-settings/security/captcha';

test('captcha: off by default; set up on Integrations; the secret is stored and never sent back', async () => {
  const page = await client(srv.base).get('/contact');
  assert.doesNotMatch(page.text, /captcha\.js/, 'no captcha script before it is set up');
  const list = await admin.get('/admin/api/module-settings?place=integrations');
  const p = list.json.panels.find((x) => x.module === 'security' && x.id === 'captcha');
  assert.ok(p, 'the panel is on Integrations');
  assert.equal(p.values.provider, 'none');
  assert.equal((await admin.put(PANEL, { provider: 'turnstile', site_key: '', secret: '' })).status, 400, 'keys are needed');
  const r = await admin.put(PANEL, { provider: 'turnstile', site_key: '1x00000000000000000000AA', secret: 'the-secret', areas: ['forms', 'admin'] });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.values.secret, '', 'never sent back');
  assert.deepEqual(r.json.values.areas, ['forms', 'admin']);
  const t = await admin.post(PANEL + '/test', {});
  assert.equal(t.status, 200, t.text); assert.match(t.json.message, /accepts the secret key/);
});

test('captcha: the page gets the widget script and the provider in its CSP; the form needs a good token', async () => {
  const visitor = client(srv.base);
  const page = await visitor.get('/contact');
  assert.match(page.text, /<script src="\/site-assets\/captcha\.js\?v=[^"]+" defer data-config='\{"provider":"turnstile","siteKey":"1x00000000000000000000AA"/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(page.headers.get('content-security-policy'), /frame-src 'self'[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.equal((await visitor.get('/site-assets/captcha.js')).status, 200);
  const t = tokenOf(page.text);
  await wait(2700);
  const msg = { _t: t, name: 'Sanne', email: 'sanne@example.org', subject: 'A quote', message: 'Please call me', privacy: 'yes' };
  let r = await visitor.post('/forms/contact', msg, { Referer: srv.base + '/contact' });
  assert.equal(r.status, 400); assert.match(r.json.error, /robot/);
  r = await visitor.post('/forms/contact', { ...msg, captcha: 'made-up' }, { Referer: srv.base + '/contact' });
  assert.equal(r.status, 400); assert.match(r.json.error, /robot/);
  r = await visitor.post('/forms/contact', { ...msg, 'cf-turnstile-response': 'good-token' }, { Referer: srv.base + '/contact' });
  assert.equal(r.status, 200, r.text);
  assert.ok(seen.some((x) => x.secret === 'the-secret' && x.response === 'good-token'), 'checked with the stored secret');
});

test('captcha: the CMS sign-in asks for it when "Signing in to the CMS" is on', async () => {
  const anon = client(srv.base);
  const params = await anon.get('/admin/api/auth/params');
  assert.equal(params.json.captcha.provider, 'turnstile');
  assert.match((await anon.get('/admin/')).headers.get('content-security-policy') || '', /challenges\.cloudflare\.com/);
  const r = await anon.post('/admin/api/auth/login', { email: 'admin@example.com', hash: '0'.repeat(64) });
  assert.equal(r.status, 400); assert.equal(r.json.captcha, true);
  // (10 Dec 2026) a made-up token is refused; with a good one the sign-in goes through; "forgot your password" asks too
  assert.equal((await anon.post('/admin/api/auth/login', { email: 'admin@example.com', hash: await anon.hash('Admin-password-123'), captcha: 'made-up' })).status, 400);
  const ok = await anon.post('/admin/api/auth/login', { email: 'admin@example.com', hash: await anon.hash('Admin-password-123'), captcha: 'good-token' });
  assert.equal(ok.status, 200, ok.text); assert.ok(ok.json.csrf);
  assert.ok(seen.some((x) => x.response === 'good-token'));
  const forgot = await client(srv.base).post('/admin/api/auth/forgot', { email: 'admin@example.com' });
  assert.equal(forgot.status, 400); assert.equal(forgot.json.captcha, true);
  // the sign-in screen puts the widget in its form: the script for forms with data-captcha="admin", the area in its config
  const js = (await anon.get('/site-assets/captcha.js')).text;
  assert.match(js, /data-captcha/);
  assert.deepEqual(params.json.captcha.areas, ['forms', 'admin']);
  // off again: nothing asked, nothing in the page
  assert.equal((await admin.put(PANEL, { provider: 'none' })).status, 200);
  assert.equal((await anon.get('/admin/api/auth/params')).json.captcha, undefined);
  assert.doesNotMatch((await client(srv.base).get('/contact')).text, /captcha\.js/);
});
