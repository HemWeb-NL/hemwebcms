'use strict';
// The CMS's own files for the website get an address with a fingerprint of the file (src/core/assets.js): a change to a
// file is a new address, so no browser keeps an old copy (the chat widget once showed without its styles: the cached
// support.js from before it loaded support.css itself, both under "?v=1.12.0"); and such an address is cached a year.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client } = require('./helpers');

test('site assets: a fingerprint in the address, a new one when the file (or the chat\'s stylesheet) changes', async () => {
  const { siteAsset } = require('../src/core/assets');
  const config = require('../src/core/config');
  const js = siteAsset('support.js', { with: ['support.css'] });
  assert.match(js, /^\/site-assets\/support\.js\?v=\d+\.\d+\.\d+-[0-9a-f]{10}$/);
  assert.match(siteAsset('blocks.js'), /^\/site-assets\/blocks\.js\?v=\d+\.\d+\.\d+-[0-9a-f]{10}$/);
  // the chat's stylesheet changes (here only its time): the script's address changes with it
  const css = path.join(config.PUBLIC_DIR, 'site', 'support.css'), st = fs.statSync(css);
  try {
    fs.utimesSync(css, st.atime, new Date(st.mtimeMs + 5000));
    assert.notEqual(siteAsset('support.js', { with: ['support.css'] }), js);
  } finally { fs.utimesSync(css, st.atime, st.mtime); }   // (Windows doesn't always put the time back to the millisecond)
});

test('site assets: the pages use the fingerprinted address, and it is cached for a year in production', async () => {
  const srv = await startServer({ NODE_ENV: 'production' });
  try {
    const html = (await client(srv.base).get('/')).text;
    const src = /<script src="(\/site-assets\/blocks\.js\?v=[^"]+)"/.exec(html);
    assert.ok(src, 'blocks.js is on the page');
    assert.match(src[1], /-[0-9a-f]{10}$/, 'with a fingerprint');
    const r = await fetch(srv.base + src[1]);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('cache-control') || '', /immutable/);
  } finally { await srv.stop(); }
});
