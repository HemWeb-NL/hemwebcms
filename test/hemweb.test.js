'use strict';
// Sites installed by HemWeb: welcome link → wizard, local mail server, Claude's setup tools,
// the setup chat relayed to HemWeb, and locking everything once the owner is done.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const Database = require('better-sqlite3');
const { startServer, client } = require('./helpers');

function mockHemweb() {
  const calls = [];
  let mode = 'ok';
  const server = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
      const body = b ? JSON.parse(b) : {};
      calls.push({ path: req.url, auth: req.headers.authorization, body });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/setup-chat') {
        if (mode === 'offline') { res.statusCode = 503; return res.end('{"ok":false,"offline":true}'); }
        return res.end(JSON.stringify({ ok: true, reply: `**Done.** I read: ${body.message}`, sessionId: 'sess-1' }));
      }
      res.end('{"ok":true}');
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, calls, url: `http://127.0.0.1:${server.address().port}`, set: (m) => { mode = m; } })));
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
    // the welcome link
    assert.equal((await anon.get('/setup?token=wrong')).status, 403);
    const link = await anon.get('/setup?token=' + TOKEN);
    assert.equal(link.status, 302);
    assert.equal(link.headers.get('location'), '/admin/#setup-code=' + TOKEN);
    assert.ok(!fs.existsSync(path.join(srv.dataDir, 'setup-code.txt')), 'no setup code file on HemWeb servers');
    assert.doesNotMatch(srv.log(), new RegExp(TOKEN), 'the token is not printed in the log');
    // the wizard knows it's a HemWeb site
    const st = (await anon.get('/admin/api/setup/status')).json;
    assert.equal(st.hemweb.managed, true); assert.equal(st.hemweb.language, 'nl');
    assert.equal(st.hemweb.owner.email, 'jan@bakkerij.test'); assert.equal(st.hemweb.mail.host, '127.0.0.1');
    assert.ok(!JSON.stringify(st).includes('smtp-pass'), 'no secrets in the status');
    assert.equal((await anon.post('/admin/api/setup/verify', { code: 'AAAAA-BBBBB' })).status, 403);
    assert.equal((await anon.post('/admin/api/setup/verify', { code: TOKEN })).status, 200);

    // Claude's tools need the setup token
    assert.equal((await anon.get('/api/setup/tools')).status, 401);
    const B = { Authorization: 'Bearer ' + TOKEN };
    const tools = (await anon.get('/api/setup/tools', B)).json.tools;
    for (const n of ['get_site', 'update_site', 'list_themes', 'set_theme', 'list_block_types', 'get_page', 'create_page', 'update_page', 'set_home_page', 'set_menu', 'set_footer'])
      assert.ok(tools.some(t => t.name === n && t.inputSchema.type === 'object'), n);

    // finish the wizard without entering mail settings → the local mail server is used
    const hash = await anon.hash('Owner-password-77');
    const done = await anon.post('/admin/api/setup/finish', { code: TOKEN, admin: { name: 'Jan', email: 'jan@bakkerij.test', hash }, site: { name: 'Bakkerij Jan', language: 'nl' },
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

    // done: HemWeb is told, the tools and the chat lock
    assert.equal((await anon.post('/admin/api/hemweb/done', {})).status, 200);
    assert.ok(hw.calls.some(c => c.path === '/api/setup-complete' && c.auth === 'Bearer ' + SITE));
    assert.equal((await anon.get('/api/setup/tools', B)).status, 404);
    assert.equal((await anon.post('/admin/api/hemweb/chat', { message: 'nog één' })).status, 404);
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
    assert.ok(fs.existsSync(path.join(srv.dataDir, 'setup-code.txt')), 'the normal setup code is still used');
  } finally { await srv.stop(); }
});
