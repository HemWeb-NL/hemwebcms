'use strict';
// Live chat (src/modules/support): a site module knows a signed-in customer (supportVisitor) and turns the chat into a
// ticket in their account (supportEscalate): when the AI ends with [[TICKET: subject]], and when the customer asks for a
// person. A visitor the module doesn't know gets no ticket. The AI is "your own Anthropic key" on a local mock.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('node:http');
const path = require('path');
const { startServer, client, tmpDir, TARGET } = require('./helpers');

const MODULE = `'use strict';
const made = [];
module.exports = {
  id: 'accounts', name: 'Accounts',
  supportVisitor(req) { const m = /(?:^|;\\s*)klant=([A-Z0-9]+)/.exec(req.headers.cookie || ''); return m ? m[1] : null; },
  supportContext(job) { return job.visitor ? { instructions: 'KLANT ' + job.visitor + ': maak een ticket met [[TICKET: onderwerp]].' } : null; },
  supportEscalate(job) {
    made.push(job);
    require('fs').writeFileSync(process.env.TICKETS_FILE, JSON.stringify(made));
    return { ok: true, ticket: job.ticket || 'T' + made.length, message: (job.ticket ? 'Toegevoegd aan ticket ' : 'Ticket gemaakt: ') + (job.ticket || 'T' + made.length) };
  },
};`;

let srv, ai, asked = [], replies = [], ticketsFile;
before(async () => {
  ai = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => {
      try { asked.push(JSON.parse(b)); } catch {}
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ content: [{ type: 'text', text: replies.shift() || 'Graag gedaan.' }] }));
    });
  });
  await new Promise((r) => ai.listen(0, r));
  const root = tmpDir('site');
  ticketsFile = path.join(tmpDir('tickets'), 'made.json');
  fs.symlinkSync(path.join(TARGET, 'themes'), path.join(root, 'themes'), 'junction');
  fs.mkdirSync(path.join(root, 'modules', 'accounts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'modules', 'accounts', 'index.js'), MODULE);
  srv = await startServer({ HEMWEB_ROOT: root, PUBLIC_DIR: path.join(TARGET, 'public'), NODE_PATH: path.join(TARGET, 'node_modules'),
    HEMWEB_ANTHROPIC_URL: `http://127.0.0.1:${ai.address().port}`, HEMWEB_TEST_PRIVATE_FETCH: '1', TICKETS_FILE: ticketsFile });
  const admin = client(srv.base); await admin.login();
  const form = (url, fields) => admin.req('POST', url, new URLSearchParams(fields).toString(), { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Hemweb-Screen': '1', Accept: 'text/html' });
  const f = await form('/admin/screen/support/settings', { enabled: '1', ai_enabled: '1', provider: 'anthropic', anthropic_key: 'sk-ant-test-key', handover: '1' });
  assert.ok(f.status < 400, f.text);
});
after(async () => { await srv.stop(); ai.close(); });

const tickets = () => { try { return JSON.parse(fs.readFileSync(ticketsFile, 'utf8')); } catch { return []; } };
async function until(fn, ms = 8000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 100)); } }
async function chat(c, text) {
  const st = await c.post('/support/start', { lang: 'nl', page: '/' });
  const { thread, token } = st.json;
  await c.post('/support/message', { thread, token, text, lang: 'nl' });
  return { thread, token };
}
const msgs = async (c, t) => (await c.get(`/support/thread?thread=${t.thread}&token=${t.token}&after=0`)).json.messages || [];

test('the AI makes a ticket for a signed-in customer; the marker is not shown', async () => {
  const klant = client(srv.base); klant.jar.klant = 'K1';
  replies.push('Dat zetten we voor je door.\n[[TICKET: Footer aanpassen]]');
  const t = await chat(klant, 'Kunnen jullie de footer aanpassen?');
  const list = await until(() => { const x = tickets(); return x.length ? x : null; });
  assert.ok(list, 'a ticket was made');
  assert.equal(list[0].visitor, 'K1');
  assert.equal(list[0].subject, 'Footer aanpassen');
  assert.equal(list[0].reason, 'ticket');
  assert.match(list[0].transcript, /Visitor: Kunnen jullie de footer aanpassen\?/);
  assert.match(asked.at(-1).system, /KLANT K1: maak een ticket/);
  const m = await until(async () => { const x = await msgs(klant, t); return x.some((y) => y.role === 'system') ? x : null; });
  assert.equal(m.find((x) => x.role === 'ai').text, 'Dat zetten we voor je door.');
  assert.equal(m.find((x) => x.role === 'system').text, 'Ticket gemaakt: T1');
});

test('asking for a person adds to the same ticket; an unknown visitor gets none', async () => {
  const klant = client(srv.base); klant.jar.klant = 'K2';
  replies.push('Ik maak er een ticket van. [[TICKET: Factuur klopt niet]]');
  const t = await chat(klant, 'Mijn factuur klopt niet');
  await until(() => tickets().length === 2);
  const e = await klant.post('/support/escalate', { thread: t.thread, token: t.token });
  assert.equal(e.status, 200, e.text);
  const list = await until(() => (tickets().length === 3 ? tickets() : null));
  assert.equal(list[2].ticket, 'T2', 'the ticket of this chat');
  assert.equal(list[2].reason, 'person');

  const anon = client(srv.base);
  replies.push('Ik verbind je met een medewerker. [[TICKET: Iets]]');
  const a = await chat(anon, 'Hallo?');
  await until(async () => (await msgs(anon, a)).some((x) => x.role === 'ai'));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(tickets().length, 3, 'no ticket without an account');
  assert.doesNotMatch(asked.at(-1).system, /KLANT/);
});
