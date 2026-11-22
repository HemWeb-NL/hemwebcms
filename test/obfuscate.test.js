'use strict';
// Browser JavaScript is served minified and obfuscated (src/core/obfuscate.js): the CMS's own scripts, the theme's,
// and a site's own files from its modules; cached on disk; vendor bundles and generated data stay as they are.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, tmpDir, TARGET } = require('./helpers');

const looksObfuscated = (t) => (t.match(/_0x[0-9a-f]{4,}/g) || []).length > 15;

test('obfuscation: every script of the site goes out obfuscated, and works', async () => {
  const dataDir = tmpDir('data');
  const srv = await startServer({ HEMWEB_OBFUSCATE: 'on', HEMWEB_OBFUSCATE_WARM_MS: '60000' }, { dataDir });
  try {
    const html = await (await fetch(srv.base + '/admin')).text();
    const admin = [...html.matchAll(/\/admin\/assets\/([\w.-]+\.js)\?v=([^"]+)"/g)].map((m) => `/admin/assets/${m[1]}?v=${m[2]}`);
    assert.ok(admin.length >= 4, 'the admin page loads its scripts');
    for (const u of [...admin.slice(0, 3), '/site-assets/blocks.js']) {
      const r = await fetch(srv.base + u);
      const t = await r.text();
      assert.equal(r.status, 200, u);
      assert.match(r.headers.get('content-type'), /javascript/);
      assert.ok(looksObfuscated(t), `${u} is obfuscated`);
      assert.equal(Number(r.headers.get('content-length') || Buffer.byteLength(t)), Buffer.byteLength(t), 'the length fits the new body');
      new Function(t);   // still valid JavaScript
    }
    // the original text is gone: a readable name from the source file does not come back
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'site', 'blocks.js'), 'utf8');   // the readable source
    const served = await (await fetch(srv.base + '/site-assets/blocks.js')).text();
    assert.notEqual(served, src);
    // the same file again: from the cache, identical
    assert.equal(await (await fetch(srv.base + '/site-assets/blocks.js')).text(), served);
    // cached on disk (the dist/ build's own scripts are obfuscated already and are sent as they are)
    if (!process.env.HEMWEB_TEST_TARGET) assert.ok(fs.readdirSync(path.join(dataDir, 'cache', 'js')).length >= 3, 'cached on disk');
    // a request for part of the file still gets the whole obfuscated file
    const part = await fetch(srv.base + '/site-assets/blocks.js', { headers: { Range: 'bytes=0-99' } });
    assert.equal(part.status, 200);
    assert.equal(await part.text(), served);
    // gzip still works
    const gz = await fetch(srv.base + '/site-assets/blocks.js', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(await gz.text(), served);
    // generated data and third-party bundles are left alone
    const i18n = await (await fetch(srv.base + '/admin/i18n.js')).text();
    assert.match(i18n, /^window\.HEMWEB_I18N=/);
    // styles are not touched
    const css = await fetch(srv.base + '/theme/hemweb/site.css');
    if (css.status === 200) assert.match(css.headers.get('content-type'), /css/);
  } finally { await srv.stop(); }
});

test('obfuscation: a site\'s own module files too, and HEMWEB_OBFUSCATE=off serves them as written', async () => {
  const root = tmpDir('site');
  fs.cpSync(TARGET, root, { recursive: true, filter: (f) => !/[\\/](node_modules|data|dist|\.git)([\\/]|$)/.test(f.slice(TARGET.length)) });
  fs.symlinkSync(path.join(TARGET, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  const mod = path.join(root, 'modules', 'mysite');
  fs.mkdirSync(path.join(mod, 'public'), { recursive: true });
  const code = 'window.mySiteHello = function greet(name) { const message = "Hello " + name + ", welcome to my site"; return message.toUpperCase(); };\n'.repeat(3);
  fs.writeFileSync(path.join(mod, 'public', 'mine.js'), code);
  fs.writeFileSync(path.join(mod, 'index.js'), `module.exports = { id: 'mysite', name: 'My site', version: '1.0.0',
    setup(ctx) { const express = require('express'); ctx.app.use('/mine', express.static(require('path').join(__dirname, 'public'))); } };`);
  const run = async (env) => {
    const srv = await startServer({ HEMWEB_ROOT: root, HEMWEB_OBFUSCATE_WARM_MS: '100', ...env });
    try {
      await new Promise((r) => setTimeout(r, 1500));
      const r = await fetch(srv.base + '/mine/mine.js');
      // read the whole body before the server is stopped in finally (else the download is cut off: "terminated")
      return r.status === 200 ? await r.text() : `status ${r.status}`;
    } finally { await srv.stop(); }
  };
  const on = await run({ HEMWEB_OBFUSCATE: 'on' });
  assert.ok(looksObfuscated(on), 'the module file is obfuscated: ' + on.slice(0, 80));
  assert.ok(!on.includes('welcome to my site'));
  let said;
  globalThis.window = {}; new Function('window', on)(globalThis.window); said = globalThis.window.mySiteHello('Ann'); delete globalThis.window;
  assert.equal(said, 'HELLO ANN, WELCOME TO MY SITE', 'and works the same');
  assert.equal(await run({ HEMWEB_OBFUSCATE: 'off' }), code);
});

// Stylesheets go out minified (src/core/cssmin.js) under the same switch; the blog's styles are inlined into the page
// and the chat widget loads its own (neither holds up the first paint); a versioned file is cached for a year.
test('stylesheets are minified, the blog styles inlined, the chat styles loaded by its script', async () => {
  const { minifyCss } = require('../src/core/cssmin');
  assert.equal(minifyCss('/* x */ .a :hover , .b > .c { color : red ; content: "a  ;  b /* y */"; width: calc(100% - 2px) ; }'),
    '.a :hover,.b>.c{color :red;content:"a  ;  b /* y */";width:calc(100% - 2px)}');
  const srv = await startServer({ HEMWEB_OBFUSCATE: 'on', HEMWEB_OBFUSCATE_WARM_MS: '60000' });
  try {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'site', 'support.css'), 'utf8');
    const r = await fetch(srv.base + '/site-assets/support.css');
    const t = await r.text();
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/css/);
    assert.ok(t.length < src.length * 0.9 && !/\/\*/.test(t) && !/\n/.test(t), 'support.css is minified');
    assert.equal(Number(r.headers.get('content-length') || Buffer.byteLength(t)), Buffer.byteLength(t));
    const page = await (await fetch(srv.base + '/')).text();
    assert.doesNotMatch(page, /<link[^>]+blog\.css/, 'no blog.css request');
    assert.doesNotMatch(page, /<link[^>]+support\.css/, 'no support.css request in the page');
  } finally { await srv.stop(); }
});
