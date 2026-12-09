'use strict';
// Help and the API: API keys (read and write access, what a key may not do, revoking, a switched-off user, the rate
// limit), the API reference (every route of the XMS described in English and Dutch, OpenAPI 3.1) and the manual
// (both languages, the same chapters, links that work, search, pictures).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, TARGET } = require('./helpers');

let srv, admin, editor, editorId;
const DOCS = path.join(TARGET, 'docs');
before(async () => {
  srv = await startServer({ HEMWEB_API_RATE: '40' });
  admin = client(srv.base); await admin.login();
  const roles = (await admin.get('/admin/api/roles')).json.roles;
  const role = roles.find((x) => x.name === 'Editor');
  const made = await admin.post('/admin/api/users', { email: 'eva@example.com', name: 'Eva Jansen', role_id: role.id, hash: await admin.hash('Eva-pass-12345') });
  assert.equal(made.status, 201, made.text);
  editorId = made.json.id;
  editor = client(srv.base); await editor.login('eva@example.com', 'Eva-pass-12345');
});
after(async () => { await srv.stop(); });

// a request with an API key, as another program sends it: no cookie, no Origin
const withKey = (key, method, url, body) => fetch(srv.base + '/admin/api' + url, {
  method, headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
}).then(async (r) => ({ status: r.status, headers: r.headers, json: await r.json().catch(() => null) }));

test('API keys: read keys read, write keys write, and keys never manage themselves or passwords', async () => {
  const r = await admin.post('/admin/api/developer/keys', { name: 'Reports', access: 'read', expires_days: 30 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.key, /^hwx_[\w-]{40}$/);
  assert.equal(r.json.item.access, 'read');
  assert.ok(r.json.item.expires_at > Date.now() + 29 * 864e5);
  assert.ok(!JSON.stringify((await admin.get('/admin/api/developer/keys')).json).includes(r.json.key), 'the key itself is never listed again');
  const read = r.json.key;

  const pages = await withKey(read, 'GET', '/pages');
  assert.equal(pages.status, 200);
  assert.ok(Array.isArray(pages.json.tree));
  const no = await withKey(read, 'POST', '/pages', { title: 'From a read key' });
  assert.equal(no.status, 403);
  assert.match(no.json.error, /only read/);

  const w = (await admin.post('/admin/api/developer/keys', { name: 'Sync', access: 'write' })).json;
  assert.equal(w.item.expires_at, null);
  const made = await withKey(w.key, 'POST', '/pages', { title: 'Made with an API key' });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  // no CSRF token is needed, and the request acts as the key's user
  const page = await withKey(w.key, 'GET', `/pages/${made.json.page.id}`);
  assert.equal(page.json.page.title, 'Made with an API key');

  for (const [m, url] of [['GET', '/developer/keys'], ['POST', '/developer/keys'], ['GET', '/auth/me'], ['GET', '/me/sessions'], ['POST', '/calendar/app-passwords']]) {
    const x = await withKey(w.key, m, url, m === 'POST' ? { name: 'x' } : undefined);
    assert.equal(x.status, 403, `${m} ${url} with a key`);
  }
  const pw = await withKey(w.key, 'PUT', `/users/${editorId}`, { hash: 'a'.repeat(64) });
  assert.equal(pw.status, 403, 'a key cannot set a password');
  assert.match(pw.json.error, /password/);

  // last use is recorded
  const list = (await admin.get('/admin/api/developer/keys')).json.keys;
  const sync = list.find((k) => k.name === 'Sync');
  assert.ok(sync.last_used_at && sync.uses >= 2 && sync.last_ip);

  // the admin page itself is not opened by a key (it stays the sign-in screen's HTML without a session)
  const html = await fetch(srv.base + '/admin/api/bootstrap', { headers: { Authorization: 'Bearer hwx_nonsense' } });
  assert.equal(html.status, 401);
});

test('API keys: wrong, revoked, of a switched-off user, other people’s and too many requests', async () => {
  assert.equal((await withKey('hwx_' + 'x'.repeat(40), 'GET', '/pages')).status, 401);
  assert.equal((await withKey('not-a-key', 'GET', '/pages')).status, 401);

  const mine = (await editor.post('/admin/api/developer/keys', { name: 'Eva', access: 'read' }));
  assert.equal(mine.status, 403, 'an editor without api.keys makes no keys');

  const k = (await admin.post('/admin/api/developer/keys', { name: 'Old', access: 'read' })).json;
  assert.equal((await editor.del(`/admin/api/developer/keys/${k.item.id}`)).status, 404, 'someone else’s key');
  assert.equal((await admin.del(`/admin/api/developer/keys/${k.item.id}`)).status, 200);
  assert.equal((await withKey(k.key, 'GET', '/pages')).status, 401, 'revoked');

  // a key acts with the user's permissions now: a switched-off user's key stops
  const roles = (await admin.get('/admin/api/roles')).json.roles;
  const adminRole = roles.find((x) => x.name === 'Administrator');
  await admin.put(`/admin/api/users/${editorId}`, { role_id: adminRole.id });
  const eva = client(srv.base); await eva.login('eva@example.com', 'Eva-pass-12345');
  const ek = (await eva.post('/admin/api/developer/keys', { name: 'Eva', access: 'read' })).json;
  assert.equal((await withKey(ek.key, 'GET', '/users')).status, 200);
  const role = roles.find((x) => x.name === 'Editor');
  await admin.put(`/admin/api/users/${editorId}`, { role_id: role.id });
  assert.equal((await withKey(ek.key, 'GET', '/users')).status, 403, 'the permission went with the role');
  await admin.put(`/admin/api/users/${editorId}`, { active: false });
  assert.equal((await withKey(ek.key, 'GET', '/pages')).status, 401, 'switched-off user');
  await admin.put(`/admin/api/users/${editorId}`, { active: true });
  await editor.login('eva@example.com', 'Eva-pass-12345');   // a changed role signs a user out

  // everyone's keys, with api.manage
  const all = (await admin.get('/admin/api/developer/keys?all=1')).json.keys;
  assert.ok(all.some((x) => x.user && x.user.email === 'eva@example.com'));
  const own = (await editor.get('/admin/api/developer/keys?all=1')).json.keys;
  assert.ok(own.length === 1 && own.every((x) => x.user.email === 'eva@example.com'), 'without api.manage only your own');

  // the rate limit (HEMWEB_API_RATE=40 here)
  const r = (await admin.post('/admin/api/developer/keys', { name: 'Busy', access: 'read' })).json.key;
  let limited = null;
  for (let i = 0; i < 45 && !limited; i++) { const x = await withKey(r, 'GET', '/version'); if (x.status === 429) limited = x; }
  assert.ok(limited, 'the 41st request in a minute is refused');
  assert.ok(+limited.headers.get('retry-after') > 0);

  // making and revoking keys is in the security log
  const log = (await admin.get('/admin/api/security-log')).json;
  const events = JSON.stringify(log);
  assert.match(events, /api_key_created/);
  assert.match(events, /api_key_revoked/);
});

test('the API reference: every route of the XMS described in English and Dutch, as OpenAPI 3.1', async () => {
  const inv = (await admin.get('/admin/api/developer/inventory')).json;
  const { merge } = require(path.join(__dirname, '..', 'scripts', 'api-docs.js'));
  const current = JSON.parse(fs.readFileSync(path.join(DOCS, 'api', 'endpoints.json'), 'utf8'));
  if (TARGET.endsWith('dist')) {
    // the obfuscated build can't read fields from handlers: only the routes themselves are compared
    const builtIn = new Set(inv.builtIn.concat('core'));
    const live = inv.routes.filter((r) => builtIn.has(r.module)).map((r) => `${r.method} ${r.path}`).sort();
    assert.deepEqual(live, Object.keys(current.routes).sort(), 'docs/api/endpoints.json lists the routes that run');
  } else {
    const { out, missing, removed } = merge(current, inv);
    assert.deepEqual(missing, [], 'every route and module has a description in both languages');
    assert.deepEqual(removed, [], 'no description of a route that is gone');
    assert.equal(JSON.stringify(out, null, 1) + '\n', JSON.stringify(current, null, 1) + '\n', 'docs/api/endpoints.json is up to date: run node scripts/api-docs.js');
  }

  const en = (await admin.get('/admin/api/developer/openapi.json?lang=en')).json;
  assert.equal(en.openapi, '3.1.0');
  assert.match(en.servers[0].url, /\/admin\/api$/);
  assert.ok(en.components.securitySchemes.apiKey.scheme === 'bearer');
  const ops = Object.values(en.paths).flatMap((p) => Object.values(p));
  assert.ok(ops.length >= 290, `${ops.length} operations`);
  assert.ok(ops.every((o) => o.summary && o.operationId && o.tags.length), 'every operation has a summary, an id and a part');
  assert.equal(new Set(ops.map((o) => o.operationId)).size, ops.length, 'operation ids are unique');
  assert.ok(!Object.keys(en.paths).some((p) => /[:(]/.test(p)), 'paths in OpenAPI form ({id})');
  const ev = en.paths['/calendar/events'].post;
  assert.ok(ev.requestBody.content['application/json'].schema.properties.rrule, 'hand-written fields are in');
  assert.deepEqual(ev['x-permissions'], ['calendar.use']);
  assert.match(en.info.description, /Authorization: Bearer/);

  const nl = (await admin.get('/admin/api/developer/openapi.json?lang=nl')).json;
  assert.equal(nl.paths['/pages'].get.summary, 'Alle pagina’s, met titel, adres, status, taal en bovenliggende pagina.');
  assert.match(nl.info.description, /API-sleutel/);
  assert.ok(nl.tags.find((t) => t.name === 'calendar')['x-displayName'] === 'Agenda');

  // a signed-in user sees it; without a session not
  assert.equal((await fetch(srv.base + '/admin/api/developer/openapi.json')).status, 401);
  assert.equal((await editor.get('/admin/api/developer/openapi.json')).status, 200);
});

test('the manual: both languages, the same chapters, links that work, search and pictures', async () => {
  const index = JSON.parse(fs.readFileSync(path.join(DOCS, 'manual', 'index.json'), 'utf8'));
  const slugs = index.groups.flatMap((g) => g.chapters);
  assert.ok(slugs.length >= 30);
  for (const lang of ['en', 'nl']) for (const s of slugs) assert.ok(fs.existsSync(path.join(DOCS, 'manual', lang, `${s}.md`)), `${lang}/${s}.md`);

  const toc = (await editor.get('/admin/api/developer/manual?lang=nl')).json;
  assert.equal(toc.lang, 'nl');
  assert.equal(toc.groups[0].title, 'Aan de slag');
  assert.equal(toc.groups.flatMap((g) => g.chapters).length, slugs.length);

  for (const lang of ['en', 'nl']) {
    for (const s of slugs) {
      const c = (await editor.get(`/admin/api/developer/manual/${s}?lang=${lang}`)).json;
      assert.ok(c.title && c.html.length > 300, `${lang}/${s}`);
      assert.ok(!/<script|\{\{include/i.test(c.html), `${lang}/${s} is clean`);
      // every link to another chapter (and its section) exists
      for (const m of c.html.matchAll(/href="#\/help\/([a-z0-9-]+)(?:#([\w-]+))?"/g)) {
        assert.ok(slugs.includes(m[1]), `${lang}/${s} links to ${m[1]}`);
        if (m[2]) {
          const t = (await editor.get(`/admin/api/developer/manual/${m[1]}?lang=${lang}`)).json;
          assert.ok(t.html.includes(`id="${m[2]}"`), `${lang}/${s} links to ${m[1]}#${m[2]}`);
        }
      }
    }
  }
  const api = (await editor.get('/admin/api/developer/manual/api?lang=en')).json;
  assert.match(api.html, /Authorization: Bearer hwx_/, 'the API chapter includes the API introduction');
  const guide = (await editor.get('/admin/api/developer/manual/build-an-app?lang=nl')).json;
  assert.match(guide.html, /<pre class="md-code" data-lang="js"><code><span class="hl-c">\/\/ modules\/bookings\/index\.js<\/span>/, 'code is highlighted');
  assert.match(guide.html, /<span class="hl-k">const<\/span>/);

  const hits = (await editor.get('/admin/api/developer/search?lang=en&q=caldav iphone')).json.results;
  assert.equal(hits[0].slug, 'calendar');
  assert.ok(hits[0].id);
  assert.equal((await editor.get('/admin/api/developer/search?lang=nl&q=app-wachtwoord')).json.results[0].slug, 'calendar');
  assert.equal((await editor.get('/admin/api/developer/manual/nope?lang=en')).status, 404);
  assert.equal((await editor.get('/admin/api/developer/manual/..%2Fsecrets?lang=en')).status, 404);
  assert.equal((await fetch(srv.base + '/docs-assets/..%2F..%2F.env')).status, 404);
  assert.equal((await fetch(srv.base + '/admin/api/developer/manual')).status, 401);
});

test('code in the manual is highlighted without changing it, and nothing in it becomes HTML', () => {
  // the source, or in the build the browser's copy (the server's is bundled into server.js)
  const { highlight } = require([path.join(TARGET, 'src', 'core', 'highlight.js'), path.join(TARGET, 'public', 'admin', 'highlight.js')].find((f) => fs.existsSync(f)));
  const plain = (h) => h.replace(/<span class="hl-[a-z]">|<\/span>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  let blocks = 0;
  for (const dir of [path.join(TARGET, 'docs', 'manual', 'en'), path.join(TARGET, 'docs', 'manual', 'nl'), path.join(TARGET, 'docs', 'api')]) {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md'))) {
      for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/```(\w*)\n([\s\S]*?)\n```/g)) {
        blocks++;
        assert.equal(plain(highlight(m[1], m[2])), m[2], `${f}: a ${m[1] || 'plain'} block changed`);
      }
    }
  }
  assert.ok(blocks > 50, 'code blocks: ' + blocks);
  const tricky = {
    js: "const a = `<script>alert(1)</script>${x}`; // </pre>\nconst r = /<img src=x onerror=alert(1)>/g; '\"<b>'",
    bash: 'echo "<script>" \'<img>\' $X # <b>',
    css: '.a::after { content: "</style><script>"; } /* <b> */',
    html: '<img src="x" onerror="alert(1)"><!-- <script> -->',
    json: '{ "<b>": "</pre>" }',
    nope: '<script>alert(1)</script>',
  };
  for (const [lang, src] of Object.entries(tricky)) {
    const h = highlight(lang, src);
    assert.equal(plain(h), src, lang);
    assert.doesNotMatch(h.replace(/<span class="hl-[a-z]">|<\/span>/g, ''), /[<>]/, lang + ': only escaped text and spans');
  }
  assert.match(highlight('js', "const x = 'a'; // b"), /<span class="hl-k">const<\/span>.*<span class="hl-s">&#39;a&#39;<\/span>.*<span class="hl-c">\/\/ b<\/span>/);
  assert.match(highlight('bash', 'HEMWEB_KEY=abc node x.mjs --confirm'), /<span class="hl-v">HEMWEB_KEY<\/span>=abc <span class="hl-f">node<\/span> x\.mjs <span class="hl-o">--confirm<\/span>/);
});
