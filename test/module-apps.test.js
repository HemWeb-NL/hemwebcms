'use strict';
// The AI builds bigger features: modules with a package.json and a build step (a background job),
// and apps in their own process that the CMS starts, restarts and passes requests and WebSockets to.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { startServer, client } = require('./helpers');

// a tiny "app": the build step writes out/server.js, which serves under its BASE_PATH and echoes upgrades
const BUILD = `const fs = require('fs');
fs.mkdirSync('out', { recursive: true });
fs.writeFileSync('out/server.js', fs.readFileSync('src/server.txt', 'utf8').replace('__VERSION__', process.env.NODE_ENV));`;
const SERVER = `const http = require('http');
const base = process.env.BASE_PATH;
const s = http.createServer((req, res) => {
  if (!req.url.startsWith(base)) { res.statusCode = 404; return res.end('outside'); }
  if (req.url === base + '/crash') { res.end('bye'); setTimeout(() => process.exit(1), 10); return; }
  let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ app: 'trade', built: '__VERSION__', url: req.url, method: req.method, body, cookie: req.headers.cookie || '', data: !!process.env.DATA_DIR }));
  });
});
s.on('upgrade', (req, socket) => {
  socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: echo\\r\\nConnection: Upgrade\\r\\n\\r\\n');
  socket.on('data', (d) => socket.write('echo:' + d));
});
s.listen(process.env.PORT, '127.0.0.1');`;

test('AI modules: package.json build jobs, app processes, proxy and WebSockets', async () => {
  const TOKEN = 'Setup-Token_apps-' + 'k'.repeat(24);
  const srv = await startServer({ ADMIN_EMAIL: '', ADMIN_PASSWORD: '', SETUP_TOKEN: TOKEN, HEMWEB_URL: 'http://127.0.0.1:9', HEMWEB_SITE_TOKEN: 'site-' + 'v'.repeat(24), HEMWEB_NO_SEED: '1' });
  const bot = client(srv.base, { origin: false });
  const B = { Authorization: 'Bearer ' + TOKEN };
  const run = async (tool, args) => (await bot.post('/api/setup/actions', { tool, args }, B)).json;
  const follow = async (job) => { for (let i = 0; i < 20; i++) { const s = (await run('build_status', { job, wait_seconds: 10 })).result; if (s.state === 'done' || s.state === 'failed') return s; } throw new Error('build did not finish'); };
  try {
    // checks before any build starts
    assert.match((await run('write_module', { id: 'trade', files: { 'index.js': 'module.exports={id:"trade"}', 'package.json': JSON.stringify({ dependencies: { evil: 'git+https://example.com/x.git' } }) } })).error, /registry version/);
    assert.match((await run('write_module', { id: 'trade', files: { 'index.js': 'module.exports={id:"trade"}', 'app/page.tsx': 'export default 1' } })).error, /package\.json/);
    assert.match((await run('write_module', { id: 'trade', files: { 'index.js': '1', 'node_modules/x/index.js': '1', 'package.json': '{}' } })).error, /generated folders/);

    // a failing build is reported with its log, and nothing is installed
    const bad = await run('write_module', { id: 'trade', files: { 'index.js': 'module.exports={id:"trade"}', 'package.json': JSON.stringify({ name: 'trade', private: true, scripts: { build: 'node -e "console.log(\'compiling\'); process.exit(2)"' } }) } });
    assert.equal(bad.ok, true, JSON.stringify(bad)); assert.ok(bad.result.job);
    const badDone = await follow(bad.result.job);
    assert.equal(badDone.state, 'failed'); assert.equal(badDone.step, 'building'); assert.match(badDone.error, /compiling/);
    assert.equal((await run('list_modules', {})).result.modules.some((m) => m.id === 'trade'), false);

    // a working build with an app under /trade
    const files = {
      'index.js': `module.exports = { id: 'trade', name: 'Trading', description: 'Simulated trading terminal', app: { path: '/trade', start: ['out/server.js'], env: { MARKET: 'simulated' } } };`,
      'package.json': JSON.stringify({ name: 'trade', private: true, scripts: { build: 'node build.js' } }),
      'build.js': BUILD, 'src/server.txt': SERVER,
    };
    const job = await run('write_module', { id: 'trade', files });
    const done = await follow(job.result.job);
    assert.equal(done.state, 'done', JSON.stringify(done));
    assert.equal(done.result.app.path, '/trade');

    // pages, API calls and request bodies reach the app; the CMS sign-in cookie does not
    const visitor = client(srv.base);
    const r = await fetch(srv.base + '/trade/markets?x=1', { headers: { Cookie: 'hw_sid=secret; theme=dark' } });
    const j = await r.json();
    assert.equal(r.status, 200);
    assert.deepEqual([j.app, j.built, j.url, j.cookie, j.data], ['trade', 'production', '/trade/markets?x=1', 'theme=dark', true]);
    assert.match(r.headers.get('content-security-policy'), /connect-src 'self' https: wss:/, 'the app gets its own policy');
    const post = await fetch(srv.base + '/trade/orders', { method: 'POST', headers: { 'content-type': 'application/json', Origin: srv.base }, body: '{"side":"buy"}' });
    assert.equal((await post.json()).body, '{"side":"buy"}');
    const cross = await fetch(srv.base + '/trade/orders', { method: 'POST', headers: { 'content-type': 'application/json', Origin: 'https://evil.example' }, body: '{}' });
    assert.equal(cross.status, 403, 'cross-site protection also covers apps');
    assert.notEqual((await visitor.get('/tradex')).json?.app, 'trade', 'only the app path itself');

    // WebSockets (live prices) are passed through
    const url = new URL(srv.base);
    const echoed = await new Promise((resolve, reject) => {
      const s = net.connect(Number(url.port), url.hostname, () => s.write(`GET /trade/ws HTTP/1.1\r\nHost: ${url.host}\r\nConnection: Upgrade\r\nUpgrade: echo\r\n\r\n`));
      let got = '';
      s.on('data', (d) => { got += d; if (got.includes('\r\n\r\n') && !got.includes('echo:')) s.write('BTC'); if (got.includes('echo:BTC')) { s.destroy(); resolve(got); } });
      s.on('error', reject); setTimeout(() => reject(new Error('no echo: ' + got)), 5000);
    });
    assert.match(echoed, /^HTTP\/1\.1 101/);

    // a crash is restarted; app_status shows the output
    await fetch(srv.base + '/trade/crash');
    let back = false;
    for (let i = 0; i < 30 && !back; i++) { await new Promise((x) => setTimeout(x, 200)); const t = await fetch(srv.base + '/trade/'); back = t.status === 200; }
    assert.ok(back, 'restarted after a crash');
    const st = (await run('app_status', { id: 'trade' })).result;
    assert.equal(st.app.running, true); assert.ok(st.app.restarts >= 1); assert.match(st.app.log_tail, /stopped \(exit 1\)/);
    assert.ok((await run('read_module', { id: 'trade' })).result.files['build.js'], 'source comes back, build output does not');
    assert.equal((await run('read_module', { id: 'trade' })).result.files['out/server.js'], undefined);

    // writing it again while the app runs: stopped, swapped, started again
    const again = await follow((await run('write_module', { id: 'trade', files: { ...files, 'build.js': BUILD.replace('process.env.NODE_ENV', "'v2'") } })).result.job);
    assert.equal(again.state, 'done', JSON.stringify(again)); assert.equal(again.result.previous_version_kept, true);
    assert.equal((await (await fetch(srv.base + '/trade/markets')).json()).built, 'v2');

    // removing the module stops the app
    assert.equal((await run('remove_module', { id: 'trade' })).ok, true);
    const gone = await fetch(srv.base + '/trade/markets');
    assert.equal(gone.status, 404);
  } finally { await srv.stop(); }
});
