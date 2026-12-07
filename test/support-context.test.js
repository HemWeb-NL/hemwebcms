'use strict';
// Live chat (src/modules/support): a site's module adds to what the AI answers from (supportContext): more site
// data, the site's own rules and pictures, with what the page told the chat (data-hw-chat-context). The AI here is
// "your own Anthropic key", pointed at a local mock that records what it was sent.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('node:http');
const path = require('path');
const { startServer, client, tmpDir, TARGET } = require('./helpers');

// a 1x1 PNG
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const MODULE = `'use strict';
module.exports = {
  id: 'tutor', name: 'Tutor',
  supportContext(job) {
    if (job.context === 'kapot') throw new Error('stuk');
    if (!job.context) return { info: 'ALGEMEEN: cursussen op zaterdag.' };
    return {
      info: 'VRAAG ' + job.context + ' op ' + job.page + ': welk bord? (' + job.history.length + ' berichten, de laatste: ' + job.history[job.history.length - 1].text + ')',
      instructions: 'Verwijs naar /oefenen.',
      images: [{ mediaType: 'image/png', data: '${PIXEL}' }, { mediaType: 'text/html', data: 'PGI+' }],
    };
  },
};`;

let srv, admin, anon, ai, asked = [], next = null, spare;
before(async () => {
  ai = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => {
      try { asked.push({ url: req.url, key: req.headers['x-api-key'], body: JSON.parse(b) }); } catch {}
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(next || { content: [{ type: 'text', text: 'Kijk op [de oefenpagina](/oefenen).' }] }));
      next = null;
    });
  });
  await new Promise((r) => ai.listen(0, r));
  const root = tmpDir('site');
  fs.symlinkSync(path.join(TARGET, 'themes'), path.join(root, 'themes'), 'junction');
  fs.mkdirSync(path.join(root, 'modules', 'tutor'), { recursive: true });
  fs.writeFileSync(path.join(root, 'modules', 'tutor', 'index.js'), MODULE);
  srv = await startServer({ HEMWEB_ROOT: root, PUBLIC_DIR: path.join(TARGET, 'public'), NODE_PATH: path.join(TARGET, 'node_modules'),
    HEMWEB_ANTHROPIC_URL: `http://127.0.0.1:${ai.address().port}`, HEMWEB_TEST_PRIVATE_FETCH: '1' });
  admin = client(srv.base); await admin.login(); anon = client(srv.base);
  const form = (url, fields) => admin.req('POST', url, new URLSearchParams(fields).toString(), { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Hemweb-Screen': '1', Accept: 'text/html' });
  const f = await form('/admin/screen/support/settings', { enabled: '1', ai_enabled: '1', provider: 'anthropic', anthropic_key: 'sk-ant-test-key' });
  assert.ok(f.status < 400, f.text);
});
after(async () => { await srv.stop(); ai.close(); });

async function answer(n) {
  for (let i = 0; i < 80 && asked.length < n; i++) await new Promise((r) => setTimeout(r, 100));
  return asked[n - 1];
}

test('the page context reaches the site module; its data, rules and pictures reach the AI', async () => {
  const st = await anon.post('/support/start', { lang: 'nl', page: '/oefenen/app/oefenen', context: 'q=12' });
  assert.equal(st.status, 200, st.text);
  const { thread, token } = st.json;
  const m = await anon.post('/support/message', { thread, token, text: 'Kun je deze vraag uitleggen?', lang: 'nl' });
  assert.equal(m.status, 200, m.text);
  const a = await answer(1);
  assert.ok(a, 'the AI was asked');
  assert.equal(a.url, '/v1/messages');
  assert.equal(a.key, 'sk-ant-test-key');
  assert.equal(a.body.model, 'claude-haiku-5-5', 'a current model by default');
  assert.match(a.body.system, /VRAAG q=12 op \/oefenen\/app\/oefenen: welk bord\? \(1 berichten, de laatste: Kun je deze vraag uitleggen\?\)/);
  assert.match(a.body.system, /THE SITE OWNER'S RULES FOR YOU[\s\S]*Verwijs naar \/oefenen\./);
  assert.ok(a.body.system.indexOf('Verwijs naar') < a.body.system.indexOf('--- SITE INFORMATION ---'), 'the rules come before the site data');
  const last = a.body.messages.at(-1);
  assert.equal(last.role, 'user');
  assert.deepEqual(last.content.map((c) => c.type), ['image', 'text'], 'only the real picture, then the text');
  assert.deepEqual(last.content[0].source, { type: 'base64', media_type: 'image/png', data: PIXEL });
  assert.equal(last.content[1].text, 'Kun je deze vraag uitleggen?');
  // the answer is stored as written (the widget makes its link clickable)
  let r;
  for (let i = 0; i < 50; i++) { r = await anon.get(`/support/thread?thread=${thread}&token=${token}&after=0`); if ((r.json.messages || []).some((x) => x.role === 'ai')) break; await new Promise((res) => setTimeout(res, 100)); }
  assert.equal(r.json.messages.find((x) => x.role === 'ai').text, 'Kijk op [de oefenpagina](/oefenen).');

  // a later message from another page, with another context: the newest counts
  await anon.post('/support/message', { thread, token, text: 'En deze?', lang: 'nl', page: '/oefenen/app/examen', context: 'q=13' });
  const b = await answer(2);
  assert.match(b.body.system, /VRAAG q=13 op \/oefenen\/app\/examen/);
  assert.deepEqual(b.body.messages.map((x) => x.role), ['user', 'assistant', 'user']);
});

test('without context the module adds only its general data; a failing module does not stop the answer', async () => {
  const { thread, token } = (await anon.post('/support/start', { lang: 'nl', page: '/' })).json;
  spare = { thread, token };
  const n = asked.length;
  await anon.post('/support/message', { thread, token, text: 'Wanneer zijn de cursussen?', lang: 'nl' });
  const a = await answer(n + 1);
  assert.match(a.body.system, /ALGEMEEN: cursussen op zaterdag\./);
  assert.doesNotMatch(a.body.system, /SITE OWNER'S RULES/);
  assert.equal(typeof a.body.messages.at(-1).content, 'string', 'no pictures: plain text');

  await anon.post('/support/message', { thread, token, text: 'Nog een vraag', lang: 'nl', context: 'kapot' });
  const b = await answer(n + 2);
  assert.ok(b, 'answered all the same');
  assert.doesNotMatch(b.body.system, /ALGEMEEN|VRAAG/);
});

test('the widget makes the page\'s own chat buttons and links in answers work', async () => {
  const js = fs.readFileSync(path.join(TARGET, 'public', 'site', 'support.js'), 'utf8');
  assert.match(js, /\[data-hw-chat-open\]/);
  assert.match(js, /window\.HemwebChat = \{/);
  // links: only this site's pages and http(s) addresses, never javascript: and the like
  const LINK = new Function(`${js.match(/var LINK = [^\n]+/)[0]}; return LINK;`)();
  const find = (t) => { LINK.lastIndex = 0; const m = LINK.exec(t); return m && (m[2] || m[3]); };
  assert.equal(find('Zie [de agenda](/cursusagenda) voor data.'), '/cursusagenda');
  assert.equal(find('Lees https://www.cbr.nl/theorie. Succes'), 'https://www.cbr.nl/theorie');
  assert.equal(find('[klik](javascript:alert(1))'), null);
});

test('the AI only: no person in the chat, the AI points to the site\'s contact options', async () => {
  const form = (fields) => admin.req('POST', '/admin/screen/support/settings', new URLSearchParams(fields).toString(), { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Hemweb-Screen': '1', Accept: 'text/html' });
  // the settings above left "Visitors can ask for a person" off: the widget, the prompt and the hand-over know it
  const page = (await anon.get('/')).text;
  assert.equal(JSON.parse(page.match(/<script type="application\/json" data-support-config>([^<]+)<\/script>/)[1]).handover, false);
  const { thread, token } = (await anon.post('/support/start', { lang: 'nl', page: '/' })).json;
  assert.equal((await anon.post('/support/escalate', { thread, token })).status, 404);
  const n = asked.length;
  await anon.post('/support/message', { thread, token, text: 'Ik wil iemand spreken', lang: 'nl' });
  const a = await answer(n + 1);
  assert.match(a.body.system, /There is no person in this chat/);
  assert.doesNotMatch(a.body.system, /\[\[PERSON\]\]/);
  // switched on: visitors may ask for a person again
  assert.ok((await form({ enabled: '1', ai_enabled: '1', provider: 'anthropic', handover: '1' })).status < 400);
  assert.equal(JSON.parse((await anon.get('/')).text.match(/data-support-config>([^<]+)</)[1]).handover, true);
  const t2 = (await anon.post('/support/start', { lang: 'nl', page: '/' })).json;
  await anon.post('/support/message', { thread: t2.thread, token: t2.token, text: 'Hallo daar, ik heb een vraag', lang: 'nl' });
  const b = await answer(n + 2);
  assert.match(b.body.system, /\[\[PERSON\]\]/);
  assert.notEqual((await anon.post('/support/escalate', { thread: t2.thread, token: t2.token })).status, 404, 'a hand-over is possible again (a 429 here is the limit on chats per minute)');
});

test('an answer that runs into the length limit ends at its last whole sentence', async () => {
  // (a chat of an earlier test: new chats per minute are limited)
  const { thread, token } = spare;
  const n = asked.length;
  next = { stop_reason: 'max_tokens', content: [{ type: 'text', text: '**Wat de vraag is:** Je wilt rechtsaf.\n\n**Wat je ziet:** Je staat op de weg. Er is een blauw' }] };
  await anon.post('/support/message', { thread, token, text: 'Leg het uit', lang: 'nl' });
  const a = await answer(n + 1);
  assert.equal(a.body.max_tokens, 2000);
  let r;
  for (let i = 0; i < 50; i++) { r = await anon.get(`/support/thread?thread=${thread}&token=${token}&after=0`); if ((r.json.messages || []).some((x) => x.role === 'ai' && /rechtsaf/.test(x.text))) break; await new Promise((res) => setTimeout(res, 100)); }
  assert.equal(r.json.messages.filter((x) => x.role === 'ai').at(-1).text, '**Wat de vraag is:** Je wilt rechtsaf.\n\n**Wat je ziet:** Je staat op de weg.');
  // *words* in italics, a list's "* " stays as it is
  const js = fs.readFileSync(path.join(TARGET, 'public', 'site', 'support.js'), 'utf8');
  const LINK = new Function(`${js.match(/var LINK = [^\n]+/)[0]}; return LINK;`)();
  assert.deepEqual([...'in *Voorsorteren en afslaan* en 5 * 3'.matchAll(LINK)].map((m) => m[5]), ['Voorsorteren en afslaan']);
  assert.deepEqual([...'* een\n* twee'.matchAll(LINK)], []);
});
