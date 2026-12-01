'use strict';
// Sites installed by HemWeb: welcome link → wizard, local mail server, Claude's setup tools,
// the setup chat relayed to HemWeb, and locking everything once the owner is done.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const Database = require('../src/core/sqlite');
const { startServer, client } = require('./helpers');

function mockHemweb() {
  const calls = [], jobs = {};
  let mode = 'ok', n = 0;
  const server = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
      const body = b ? JSON.parse(b) : {};
      calls.push({ path: req.url, auth: req.headers.authorization, body });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/setup-chat') {
        if (mode === 'offline') { res.statusCode = 503; return res.end('{"ok":false,"offline":true}'); }
        // a reply that takes a while: a job, asked about with GET /api/setup-chat/<job>
        if (mode === 'job') { jobs['job-' + (++n)] = { msg: body.message, sessionId: body.sessionId }; return res.end(JSON.stringify({ ok: true, pending: true, job: 'job-' + n })); }
        return res.end(JSON.stringify({ ok: true, reply: `**Done.** I read: ${body.message}`, sessionId: body.sessionId || 'sess-' + (++n) }));
      }
      const jm = /^\/api\/setup-chat\/([\w-]+)$/.exec(req.url);
      if (jm) {
        const j = jobs[jm[1]];
        if (!j) { res.statusCode = 404; return res.end('{"ok":false,"error":"Unknown job"}'); }
        if (!j.ready) return res.end(JSON.stringify({ ok: true, pending: true, job: jm[1] }));
        return res.end(JSON.stringify({ ok: true, reply: `Built: ${j.msg}`, sessionId: j.sessionId || 'sess-job' }));
      }
      res.end('{"ok":true}');
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, calls, jobs, url: `http://127.0.0.1:${server.address().port}`, set: (m) => { mode = m; } })));
}

test('HemWeb install: welcome link, wizard, local mail, Claude tools, setup chat, done', async () => {
  const hw = await mockHemweb();
  const TOKEN = 'Setup-Token_abc123XYZ-0987654321abcdef', SITE = 'site-token-' + 'x'.repeat(20);
  const srv = await startServer({
    ADMIN_EMAIL: '', ADMIN_PASSWORD: '', SETUP_TOKEN: TOKEN, HEMWEB_URL: hw.url, HEMWEB_SITE_TOKEN: SITE,
    SITE_LANG: 'nl', OWNER_NAME: 'Bakker Jan', OWNER_EMAIL: 'jan@bakkerij.test',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: '587', SMTP_USER: 'noreply@bakkerij.test', SMTP_PASS: 'smtp-pass', MAIL_FROM: 'noreply@bakkerij.test',
  });
  try {
    const anon = client(srv.base);
    // the welcome link: straight to the wizard (no setup code), also an old link with a token
    for (const u of ['/setup', '/setup?token=' + TOKEN, '/setup?token=wrong']) {
      const link = await anon.get(u);
      assert.equal(link.status, 302, u); assert.equal(link.headers.get('location'), '/admin/', u);
    }
    assert.ok(!fs.existsSync(path.join(srv.dataDir, 'setup-code.txt')), 'no setup code file');
    assert.doesNotMatch(srv.log(), new RegExp(TOKEN), 'the token is not printed in the log');
    // the wizard knows it's a HemWeb site
    const st = (await anon.get('/admin/api/setup/status')).json;
    assert.equal(st.hemweb.managed, true); assert.equal(st.hemweb.language, 'nl');
    assert.equal(st.hemweb.owner.email, 'jan@bakkerij.test'); assert.equal(st.hemweb.mail.host, '127.0.0.1');
    assert.ok(!JSON.stringify(st).includes('smtp-pass'), 'no secrets in the status');

    // Claude's tools need the setup token
    assert.equal((await anon.get('/api/setup/tools')).status, 401);
    const B = { Authorization: 'Bearer ' + TOKEN };
    const tools = (await anon.get('/api/setup/tools', B)).json.tools;
    for (const n of ['get_site', 'update_site', 'list_themes', 'set_theme', 'list_block_types', 'get_page', 'create_page', 'update_page', 'set_home_page', 'set_menu', 'set_footer'])
      assert.ok(tools.some(t => t.name === n && t.inputSchema.type === 'object'), n);

    // finish the wizard without entering mail settings → the local mail server is used
    const hash = await anon.hash('Owner-password-77');
    const done = await anon.post('/admin/api/setup/finish', { admin: { name: 'Jan', email: 'jan@bakkerij.test', hash }, site: { name: 'Bakkerij Jan', language: 'nl' },
      theme_preset: 'terminal', content: 'empty', modules: {}, mail: { transport: 'log' }, shop: {}, analytics: {} });
    assert.equal(done.status, 200, done.text);
    anon.csrf = done.json.csrf;
    const dbf = new Database(path.join(srv.dataDir, 'cms.sqlite'), { readonly: true });
    const mail = JSON.parse(dbf.prepare("SELECT value FROM settings WHERE key = 'mail'").get().value);
    dbf.close();
    assert.equal(mail.transport, 'smtp'); assert.equal(mail.host, '127.0.0.1'); assert.equal(mail.security, 'none'); assert.equal(mail.user, 'noreply@bakkerij.test');
    assert.ok(mail.pass && mail.pass !== 'smtp-pass', 'SMTP password stored encrypted');

    // Claude sets the site up through the tools (same calls as tools/cms-mcp.mjs on HemWeb's PC)
    const noOrigin = client(srv.base, { origin: false });   // like the bridge's tool server: no browser, no Origin
    const run = async (tool, args) => { const r = await noOrigin.post('/api/setup/actions', { tool, args }, B); assert.equal(r.status, 200, r.text); return r.json; };
    const runBare = async (tool, args) => (await noOrigin.post('/api/setup/actions', { tool, args }, B)).json;
    assert.equal((await runBare('get_site', {})).result.name, 'Bakkerij Jan', 'works without Origin (server-to-server)');
    assert.equal((await run('update_site', { tagline: 'Vers brood sinds 1962', phone: '015 123 4567' })).ok, true);
    const types = (await run('list_block_types', {})).result;
    assert.ok(types.some(t => t.type === 'richtext') && types.some(t => t.type === 'hero') && !types.some(t => t.type === 'fixed'));
    const created = (await run('create_page', { title: 'Over ons', add_to_menu: true, blocks: [
      { type: 'hero', data: { title: 'Over Bakkerij Jan', lead: 'Een familiebakkerij in Delft.' } },
      { type: 'richtext', data: { html: '<p>Sinds 1962 bakken we <strong>elke nacht</strong> vers brood.</p><script>alert(1)</script>' } },
    ] })).result;
    assert.equal(created.path, '/over-ons');
    const page = await client(srv.base).get('/over-ons');
    assert.equal(page.status, 200); assert.match(page.text, /elke nacht/); assert.doesNotMatch(page.text, /alert\(1\)/, 'HTML is sanitised');
    assert.match(page.text, /Vers brood sinds 1962|Bakkerij Jan/);
    assert.equal((await run('create_page', { title: 'Over ons' })).result.path, '/over-ons-2', 'slug clashes get a number');
    assert.equal((await run('create_page', { title: 'Admin' })).result.path, '/admin-2', 'reserved paths are avoided');
    const upd = await run('update_page', { id: created.id, blocks: [{ type: 'richtext', data: { html: '<p>Nieuwe tekst.</p>' } }] });
    assert.equal(upd.ok, true);
    assert.match((await client(srv.base).get('/over-ons')).text, /Nieuwe tekst/);
    await run('set_home_page', { id: created.id });
    assert.match((await client(srv.base).get('/')).text, /Nieuwe tekst/);
    await run('set_menu', { items: [{ label: 'Start', page_id: created.id }, { label: 'Instagram', url: 'https://instagram.com/bakkerij' }, { label: 'Kwaad', url: 'javascript:alert(1)' }] });
    const site = (await run('get_site', {})).result;
    assert.deepEqual(site.menu.map(m => m.label), ['Start', 'Instagram'], 'unsafe links are dropped');
    assert.deepEqual(site.languages, ['nl']); assert.equal(site.pages.find(p => p.id === created.id).lang, 'nl');
    assert.deepEqual(site.menus.nl.map(m => m.label), ['Start', 'Instagram']);
    await run('set_theme', { id: 'aurora' });
    assert.match((await client(srv.base).get('/')).text, /preset-aurora/);
    assert.equal((await run('set_theme', { id: 'nope' })).ok, false);
    await run('set_footer', { html: '<p>© Bakkerij Jan · Delft</p>' });
    assert.match((await client(srv.base).get('/')).text, /Bakkerij Jan · Delft/);
    assert.equal((await run('get_page', { id: 999 })).ok, false);

    // the wizard's chat step goes through HemWeb with the site token
    assert.equal((await client(srv.base).post('/admin/api/hemweb/chat', { message: 'hoi' })).status, 401, 'only the signed-in owner');
    const c1 = await anon.post('/admin/api/hemweb/chat', { message: 'Maak een contactpagina' });
    assert.equal(c1.status, 200, c1.text); assert.match(c1.json.reply, /Maak een contactpagina/);
    const c2 = await anon.post('/admin/api/hemweb/chat', { message: 'En nog iets' });
    assert.equal(c2.status, 200);
    const chats = hw.calls.filter(c => c.path === '/api/setup-chat');
    assert.equal(chats[0].auth, 'Bearer ' + SITE); assert.equal(chats[0].body.sessionId, null); assert.equal(chats[1].body.sessionId, 'sess-1', 'the conversation continues');
    hw.set('offline');
    const off = await anon.post('/admin/api/hemweb/chat', { message: 'hallo?' });
    assert.equal(off.status, 503); assert.equal(off.json.offline, true);
    // the CMS keeps the chat: every message, the AI's replies and the failed attempt
    let list = (await anon.get('/admin/api/hemweb/chats')).json;
    assert.equal(list.chats.length, 1); assert.equal(list.chats[0].kind, 'setup'); assert.equal(list.chats[0].title, 'Maak een contactpagina');
    assert.equal(list.current, list.chats[0].id); assert.equal(c1.json.chat_id, list.chats[0].id);
    const setupChat = list.chats[0].id;
    let msgs = (await anon.get('/admin/api/hemweb/chats/' + setupChat)).json.messages;
    assert.deepEqual(msgs.map((m) => m.role), ['user', 'ai', 'user', 'ai', 'user', 'error']);
    assert.equal(msgs[0].text, 'Maak een contactpagina'); assert.match(msgs[1].text, /I read: Maak een contactpagina/); assert.ok(msgs[0].user_name, 'who wrote it');
    assert.equal((await client(srv.base).get('/admin/api/hemweb/chats')).status, 401, 'only for the signed-in team');
    // a reply that takes a while is kept too, also when nobody waits for it on the page
    hw.set('job');
    const slow = await anon.post('/admin/api/hemweb/chat', { message: 'Bouw een bezorgfunctie' });
    assert.equal(slow.json.pending, true);
    assert.equal((await anon.get('/admin/api/hemweb/chats/' + setupChat)).json.messages.at(-1).role, 'pending');
    hw.jobs[slow.json.job].ready = true;
    msgs = (await anon.get('/admin/api/hemweb/chats/' + setupChat)).json.messages;
    assert.equal(msgs.at(-1).role, 'ai'); assert.equal(msgs.at(-1).text, 'Built: Bouw een bezorgfunctie', 'filled in when the chat is opened');
    assert.equal((await anon.get('/admin/api/hemweb/chat/' + slow.json.job)).json.chat_id, null, 'stored once');
    assert.equal(msgs.filter((m) => m.role === 'ai').length, 3);
    hw.set('offline');

    // done: HemWeb is told, the tools and the chat lock
    assert.equal((await anon.post('/admin/api/hemweb/done', {})).status, 200);
    assert.ok(hw.calls.some(c => c.path === '/api/setup-complete' && c.auth === 'Bearer ' + SITE));
    assert.equal((await anon.get('/api/setup/tools', B)).status, 404);
    // after the setup: the CMS's Claude section; each message brings its own short-lived tool key
    hw.set('ok');
    const later = await anon.post('/admin/api/hemweb/chat', { message: 'Zet de kerstactie online' });
    assert.equal(later.status, 200, later.text);
    // the assistant has its own chat; the setup chat stays visible and can be continued
    list = (await anon.get('/admin/api/hemweb/chats')).json;
    assert.deepEqual(list.chats.map((c) => c.kind).sort(), ['assistant', 'setup']);
    assert.notEqual(later.json.chat_id, setupChat); assert.equal(list.current, later.json.chat_id);
    assert.equal((await anon.get('/admin/api/hemweb/chats/' + setupChat)).json.messages.length, 8, 'the setup chat is still there');
    const again = await anon.post('/admin/api/hemweb/chat', { message: 'Nog een vraag over de inrichting', chat_id: setupChat });
    assert.equal(again.json.chat_id, setupChat);
    assert.equal(hw.calls.filter(c => c.path === '/api/setup-chat').pop().body.sessionId, 'sess-1', 'an older chat continues its own conversation');
    const fresh = await anon.post('/admin/api/hemweb/chat', { message: 'Iets nieuws', new: true });
    assert.equal(hw.calls.filter(c => c.path === '/api/setup-chat').pop().body.sessionId, null, 'a new chat starts a new conversation');
    assert.equal((await anon.get('/admin/api/hemweb/chats')).json.chats.length, 3);
    assert.equal((await anon.put('/admin/api/hemweb/chats/' + fresh.json.chat_id, { title: 'Kerst 2026' })).json.chat.title, 'Kerst 2026');
    const sent = hw.calls.filter(c => c.path === '/api/setup-chat' && c.body.message === 'Zet de kerstactie online').pop().body;
    assert.equal(sent.mode, 'assistant'); assert.match(sent.toolToken, /^[A-Za-z0-9_-]{40,}$/);
    assert.equal((await anon.get('/api/setup/tools', { Authorization: 'Bearer ' + sent.toolToken })).status, 200, 'the tool key opens the tools');
    assert.equal((await anon.get('/api/setup/tools', { Authorization: 'Bearer nope-' + 'x'.repeat(40) })).status, 404);
    assert.equal((await anon.get('/admin/api/bootstrap')).json.sections.some(x => x.id === 'assistant'), true, 'Claude in the CMS menu');
    assert.equal((await anon.get('/setup?token=' + TOKEN)).status, 302, 'the link still opens the CMS');
    assert.equal((await anon.get('/admin/api/setup/status')).json.needed, false);
  } finally { await srv.stop(); hw.server.close(); }
});

test('normal installs are unaffected: no HemWeb routes', async () => {
  const srv = await startServer({ ADMIN_EMAIL: '', ADMIN_PASSWORD: '' });
  try {
    const c = client(srv.base);
    assert.equal((await c.get('/setup?token=x')).status, 404);
    assert.equal((await c.get('/api/setup/tools', { Authorization: 'Bearer x' })).status, 404);
    const st = (await c.get('/admin/api/setup/status')).json;
    assert.equal(st.hemweb, null);
    assert.ok(!fs.existsSync(path.join(srv.dataDir, 'setup-code.txt')), 'no setup code on other sites either');
  } finally { await srv.stop(); }
});

// ---- building features: admin API, files, custom modules ----
const zlibT = require('zlib');
function zipStored(entries) {   // a tiny .docx/.xlsx-style zip (stored entries) for the document reader
  const parts = [], central = []; let off = 0;
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  for (const [name, text] of entries) {
    const data = Buffer.from(text), nb = Buffer.from(name), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc(data), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc(data), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nb, data); central.push(c, nb); off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}

const anonPage = async (base, p) => (await fetch(base + p)).text();
test('Claude builds features: admin API, uploaded files and custom modules', async () => {
  const TOKEN = 'Setup-Token_build-' + 'y'.repeat(24);
  const srv = await startServer({ ADMIN_EMAIL: '', ADMIN_PASSWORD: '', SETUP_TOKEN: TOKEN, HEMWEB_URL: 'http://127.0.0.1:9', HEMWEB_SITE_TOKEN: 'site-' + 'z'.repeat(24), SITE_LANG: 'nl', HEMWEB_NO_SEED: '1' });
  try {
    const owner = client(srv.base);
    const done = await owner.post('/admin/api/setup/finish', { admin: { name: 'Bakker', email: 'bakker@test.nl', hash: await owner.hash('Bakker-wachtwoord-1') }, site: { name: 'Bakkerij', language: 'nl' },
      theme_preset: 'signal', content: 'empty', modules: {}, mail: { transport: 'log' }, shop: {}, analytics: {} });
    assert.equal(done.status, 200, done.text); owner.csrf = done.json.csrf;
    const B = { Authorization: 'Bearer ' + TOKEN };
    const bot = client(srv.base, { origin: false });
    const run = async (tool, args) => (await bot.post('/api/setup/actions', { tool, args }, B)).json;

    // the admin API, as the owner; accounts and system are off limits
    const ref = (await run('api_reference', {})).result.endpoints;
    assert.ok(ref.includes('POST /shop/products') && ref.includes('PUT /shop/settings') && !ref.some((e) => /\/users|\/system|\/hemweb/.test(e)), ref.join());
    const prod = (await run('cms_api', { method: 'POST', path: '/shop/products', body: { name: 'Desem volkoren', price_cents: 495, stock: 20, active: true } })).result;
    assert.equal(prod.status, 201, JSON.stringify(prod));
    assert.equal((await run('cms_api', { method: 'GET', path: '/users' })).ok, false, 'accounts are not available');
    assert.equal((await run('cms_api', { method: 'GET', path: '/shop/../users' })).ok, false);
    // the AI's steps for the chat and its live preview: what it did, whether that changed the site, and which page
    const steps = (await owner.get('/admin/api/hemweb/activity?since=0')).json;
    const names = steps.steps.map((x) => x.tool);
    assert.deepEqual(names.slice(0, 2), ['api_reference', 'cms_api']);
    assert.equal(steps.steps[0].changed, false, 'reading changes nothing');
    assert.equal(steps.steps[1].changed, true, 'a POST changes the site'); assert.match(steps.steps[1].what, /^POST \/shop\/products/);
    assert.equal(steps.steps.at(-1).ok, false, 'a refused call is a failed step');
    const pg = (await run('create_page', { title: 'Bezorging', blocks: [{ type: 'richtext', data: { html: '<p>Wij bezorgen.</p>' } }] })).result;
    const after = (await owner.get('/admin/api/hemweb/activity?since=' + steps.rev)).json;
    assert.deepEqual(after.steps.map((x) => [x.tool, x.changed, x.page]), [['create_page', true, pg.path]]);
    assert.equal((await client(srv.base).get('/admin/api/hemweb/activity')).status, 401, 'only for the signed-in team');

    // files from the chat: an image goes to the media library, documents are read
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b30000000049454e44ae426082', 'hex');
    const docx = zipStored([['word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Desem volkoren € 4,95</w:t></w:r></w:p><w:p><w:r><w:t>Croissant € 1,80</w:t></w:r></w:p></w:body></w:document>']]);
    const pdfStream = zlibT.deflateSync(Buffer.from('BT /F1 12 Tf 50 700 Td (Bezorging in Delft: 2611 tot 2629) Tj ET'));
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj << /Length ' + pdfStream.length + ' /Filter /FlateDecode >>\nstream\n'), pdfStream, Buffer.from('\nendstream\nendobj\n%%EOF')]);
    const fd = new FormData();
    fd.append('files', new Blob([png], { type: 'image/png' }), 'logo.png');
    fd.append('files', new Blob([docx]), 'menukaart.docx');
    fd.append('files', new Blob([pdf], { type: 'application/pdf' }), 'bezorging.pdf');
    fd.append('files', new Blob(['MZ']), 'virus.exe');
    const up = await fetch(srv.base + '/admin/api/hemweb/files', { method: 'POST', body: fd, headers: { Cookie: owner.cookieHeader(), 'X-CSRF-Token': owner.csrf, Origin: srv.base, 'User-Agent': owner.ua } });
    const upj = await up.json();
    assert.equal(up.status, 201, JSON.stringify(upj));
    assert.deepEqual(upj.files.map((f) => f.kind || 'rejected'), ['image', 'document', 'document', 'rejected']);
    const list = (await run('list_files', {})).result;
    assert.equal(list.images[0].name, 'logo.png'); assert.equal(list.documents.length, 2);
    assert.match((await run('read_document', { id: list.documents[0].id })).result.text, /Croissant € 1,80/);
    assert.match((await run('read_document', { id: list.documents[1].id })).result.text, /2611 tot 2629/);
    // images the way a local model writes them: the media id instead of the url, a link as { text, href },
    // a field that doesn't exist, an unknown block type; the page is saved with what works and the notes say the rest
    const photo = list.images[0];
    const shop = (await run('create_page', { title: 'Winkel', blocks: [
      { type: 'hero', data: { title: 'Vers brood', image: photo.id, button: { text: 'Bestel', href: '/bestellen' }, colour: 'brown' } },
      { type: 'cards', data: { items: [{ title: 'Desem', image: String(photo.id) }, { title: 'Croissant', image: 999 }] } },
      { type: 'slideshow', data: {} },
    ] })).result;
    assert.equal(shop.images, 2, JSON.stringify(shop));
    assert.ok(shop.notes.some((n) => /colour ignored/.test(n)) && shop.notes.some((n) => /no image 999/.test(n)) && shop.notes.some((n) => /unknown type "slideshow"/.test(n)), shop.notes.join(' | '));
    const shopBlocks = (await run('get_page', { id: shop.id })).result.blocks;
    assert.equal(shopBlocks[0].data.image, photo.url); assert.deepEqual(shopBlocks[0].data.button, { label: 'Bestel', url: '/bestellen' });
    assert.equal(shopBlocks[1].data.items[0].image, photo.url);
    const seen = (await run('view_page', { path: shop.path })).result;
    assert.equal(seen.images.filter((x) => x.src === photo.url).length, 2, 'view_page lists the images on the page');
    assert.match((await run('create_page', { title: 'Leeg', blocks: [{ type: 'richtext', data: { html: '<p>Tekst</p>' } }] })).result.hint, /no images yet/);
    // own colours: a brown look on top of a preset
    const brown = (await run('set_theme', { colors: { accent: '8b5a2b', page: '#F7F1EA', dark: '#3B2418' } })).result;
    assert.equal(brown.active, 'custom'); assert.equal(brown.colors.accent, '#8B5A2B');
    assert.match((await anonPage(srv.base, '/')), /8B5A2B|8b5a2b/i, 'the site uses the colour');
    assert.equal((await run('set_theme', { colors: { accent: 'brown' } })).ok, false, 'only hex colours');
    const img = (await run('view_image', { id: list.images[0].id })).result;
    assert.equal(img.image.mime, 'image/webp', 'images from the chat are converted like every upload'); assert.ok(img.image.data.length > 20);

    // a logo the AI designs: cleaned SVG in the media library, shown as the site logo
    const noBox = await run('create_logo', { svg: '<svg><circle r="1"/></svg>' });
    assert.equal(noBox.ok, false); assert.match(noBox.error, /viewBox/);
    const logo = (await run('create_logo', { name: 'logo-bakkerij', use_as_site_logo: true, svg: '<svg viewBox="0 0 64 64" onload="alert(1)"><script>alert(2)</script><circle cx="32" cy="32" r="30" fill="#b45309"/><image href="https://evil.example/x.png"/><text x="32" y="40" font-family="Georgia, serif" text-anchor="middle" fill="#fff">B</text></svg>' })).result;
    assert.match(logo.url, /^\/uploads\/logo-bakkerij-[0-9a-f]+\.svg$/); assert.equal(logo.site_logo, true);
    const svgRes = await fetch(srv.base + logo.url);
    const svgText = await svgRes.text();
    assert.match(svgRes.headers.get('content-type'), /image\/svg\+xml/); assert.match(svgRes.headers.get('content-security-policy') || '', /sandbox/);
    assert.ok(!/script|onload|evil|<image/i.test(svgText) && /<circle/.test(svgText) && />B<\/text>/.test(svgText), svgText);
    const homeHtml = await (await fetch(srv.base + '/')).text();
    assert.ok(homeHtml.includes(`class="brand-logo" src="${logo.url}"`), 'the header shows the logo');
    assert.match((await run('view_image', { id: logo.id })).result.svg, /<circle/);
    const word = (await run('create_logo', { media_id: list.images[0].id, use_as_site_logo: true, includes_name: true })).result;
    assert.equal(word.url, list.images[0].url);
    assert.ok((await (await fetch(srv.base + '/')).text()).includes(`class="brand-logo brand-wide" src="${word.url}" alt="Bakkerij"`), 'a wordmark replaces the name');

    // a custom module: checked, loaded without a restart, with a block and a public route
    const broken = await run('write_module', { id: 'bezorging', files: { 'index.js': 'module.exports = { id: "bezorging", ' } });
    assert.equal(broken.ok, false); assert.match(broken.error, /syntax error/);
    const crash = await run('write_module', { id: 'bezorging', files: { 'index.js': 'throw new Error("kapot")' } });
    assert.equal(crash.ok, false); assert.match(crash.error, /does not load/);
    const mod = `module.exports = {
  id: 'bezorging', name: 'Bezorging', version: '1.0.0', description: 'Bezorging op postcode',
  permissions: { 'bezorging.manage': 'Bezorggebieden beheren' },
  blocks: { 'postcode-check': { label: 'Postcodecheck', fields: [{ name: 'title', type: 'text', label: 'Kop' }], defaults: { title: 'Bezorgen wij bij jou?' },
    render(d, ctx) { return '<section class="sec"><div class="wrap"><h2>' + ctx.h.esc(d.title) + '</h2><form data-postcode></form></div></section>'; } } },
  setup(ctx) {
    ctx.db.get().exec('CREATE TABLE IF NOT EXISTS bezorging_zones (prefix TEXT PRIMARY KEY, fee_cents INTEGER)');
    ctx.db.get().prepare('INSERT OR REPLACE INTO bezorging_zones VALUES (?, ?)').run('26', 250);
    ctx.app.get('/bezorging/check', ctx.gate, (req, res) => { const z = ctx.db.get().prepare('SELECT * FROM bezorging_zones WHERE ? LIKE prefix || \\'%\\'').get(String(req.query.postcode || '')); res.json({ delivers: !!z, fee_cents: z ? z.fee_cents : null }); });
    ctx.api.get('/bezorging/zones', ctx.rbac.requirePerm('bezorging.manage'), (req, res) => res.json({ zones: ctx.db.get().prepare('SELECT * FROM bezorging_zones').all() }));
  },
};`;
    const ok = await run('write_module', { id: 'bezorging', files: { 'index.js': mod, 'public/check.js': 'document.querySelector("[data-postcode]");' } });
    assert.equal(ok.ok, true, JSON.stringify(ok)); assert.deepEqual(ok.result.installed.blocks, ['postcode-check']);
    assert.deepEqual((await client(srv.base).get('/bezorging/check?postcode=2611AB')).json, { delivers: true, fee_cents: 250 });
    assert.equal((await owner.get('/admin/api/bezorging/zones')).json.zones.length, 1, 'its admin API works for the owner');
    assert.equal((await client(srv.base).get('/admin/api/bezorging/zones')).status, 401, 'and not for visitors');
    const page = (await run('create_page', { title: 'Bezorgen', blocks: [{ type: 'postcode-check', data: { title: 'Bezorgen wij in jouw straat?' } }] })).result;
    assert.match((await client(srv.base).get(page.path)).text, /Bezorgen wij in jouw straat\?/);
    assert.match((await run('view_page', { path: page.path })).result.text, /Bezorgen wij in jouw straat/);
    // a new version replaces the old one; a failing new version brings the old one back
    const bad = await run('write_module', { id: 'bezorging', files: { 'index.js': 'module.exports = { id: "bezorging", setup() { throw new Error("stuk") } }' } });
    assert.equal(bad.ok, false); assert.match(bad.error, /previous version is back/);
    assert.equal((await client(srv.base).get('/bezorging/check?postcode=2611AB')).json.delivers, true);
    assert.ok((await run('list_modules', {})).result.modules.some((m) => m.id === 'bezorging' && m.custom));
    assert.match((await run('read_module', { id: 'bezorging' })).result.files['index.js'], /bezorging_zones/);
    assert.equal((await run('write_module', { id: 'shop', files: { 'index.js': 'module.exports={id:"shop"}' } })).ok, false, 'built-in ids are protected');
    assert.equal((await run('write_module', { id: 'x1y', files: { '../evil.js': '1' , 'index.js': '' } })).ok, false, 'no paths outside the module');
    assert.equal((await run('remove_module', { id: 'bezorging' })).ok, true);
    assert.equal((await client(srv.base).get('/bezorging/check?postcode=2611AB')).status, 404, 'removed modules stop answering');
  } finally { await srv.stop(); }
});

test('the public demo can configure but not install code', async () => {
  const TOKEN = 'Setup-Token_demo-' + 'q'.repeat(24);
  const srv = await startServer({ ADMIN_EMAIL: '', ADMIN_PASSWORD: '', SETUP_TOKEN: TOKEN, HEMWEB_URL: 'http://127.0.0.1:9', HEMWEB_SITE_TOKEN: 'site-' + 'w'.repeat(24), HEMWEB_DEMO: '1', HEMWEB_NO_SEED: '1' });
  try {
    const bot = client(srv.base, { origin: false });
    const r = (await bot.post('/api/setup/actions', { tool: 'write_module', args: { id: 'demo-x', files: { 'index.js': 'module.exports = { id: "demo-x" }' } } }, { Authorization: 'Bearer ' + TOKEN })).json;
    assert.equal(r.ok, false); assert.match(r.error, /demo/);
    assert.equal((await bot.post('/api/setup/actions', { tool: 'list_modules', args: {} }, { Authorization: 'Bearer ' + TOKEN })).json.result.can_install_code, false);
  } finally { await srv.stop(); }
});
