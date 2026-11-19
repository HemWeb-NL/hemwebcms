'use strict';
// Live chat (src/modules/support): the assistant answers in the language the visitor writes in, not the
// language of the page where the chat started. The bridge is a local mock that records what it was asked.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client } = require('./helpers');
const { guessLang } = require('../src/modules/support');

let srv, admin, anon, bridge, asked = [];
before(async () => {
  bridge = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => { try { asked.push(JSON.parse(b)); } catch {} res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, reply: 'Antwoord' })); });
  });
  await new Promise((r) => bridge.listen(0, r));
  srv = await startServer({ HEMWEB_SUPPORT_URL: `http://127.0.0.1:${bridge.address().port}`, HEMWEB_SUPPORT_TOKEN: 'x'.repeat(32), HEMWEB_TEST_PRIVATE_FETCH: '1' });
  admin = client(srv.base); await admin.login(); anon = client(srv.base);
  const s = await admin.put('/admin/api/settings', { language: 'en', languages: ['en', 'nl'] });
  assert.ok(s.status < 300, s.text);
  const form = (url, fields) => admin.req('POST', url, new URLSearchParams(fields).toString(), { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Hemweb-Screen': '1', Accept: 'text/html' });
  const f = await form('/admin/screen/support/settings', { enabled: '1', ai_enabled: '1', provider: 'bridge' });
  assert.ok(f.status < 400, f.text);
});
after(async () => { await srv.stop(); bridge.close(); });

test('the language of a message is only guessed when it is clear', () => {
  const L = ['en', 'nl'];
  assert.equal(guessLang('Ik wil een website waar kinderen tussen de 8 en 12 wiskunde kunnen oefenen', L), 'nl');
  assert.equal(guessLang('Hallo, wat kost een webshop?', L), 'nl');
  assert.equal(guessLang('What does a website cost?', L), 'en');
  assert.equal(guessLang('ok', L), null);
  assert.equal(guessLang('Je voudrais un site web pour mon restaurant', L), null); // French is not one of the site's languages
});

test('a chat started on an English page is answered in Dutch when the visitor writes Dutch', async () => {
  const st = await anon.post('/support/start', { lang: 'en', page: '/en' });
  assert.equal(st.status, 200, st.text);
  const { thread, token } = st.json;
  const m = await anon.post('/support/message', { thread, token, text: 'Ik wil een website waar kinderen wiskunde kunnen oefenen', lang: 'en' });
  assert.equal(m.status, 200, m.text);
  for (let i = 0; i < 50 && !asked.length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(asked.at(-1).lang, 'nl');
  // a short "ok" afterwards keeps Dutch, an English question switches back
  asked = [];
  await anon.post('/support/message', { thread, token, text: 'ok', lang: 'en' });
  for (let i = 0; i < 50 && !asked.length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(asked.at(-1).lang, 'nl');
});

test('an unclear first message follows the page the visitor is on', async () => {
  const { thread, token } = (await anon.post('/support/start', { lang: 'en', page: '/en' })).json;
  asked = [];
  await anon.post('/support/message', { thread, token, text: 'hoi', lang: 'nl' });
  for (let i = 0; i < 50 && !asked.length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(asked.at(-1).lang, 'nl');
});
