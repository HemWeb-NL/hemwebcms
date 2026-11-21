'use strict';
// No source maps on a site (src/app.js, src/core/realtime.js): the socket.io browser client comes without its
// sourceMappingURL line, its maps and every other .map are 404, and socket.io itself still works.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startServer } = require('./helpers');

test('source maps are hidden: the socket.io client without its map line, every .map is 404', async () => {
  const srv = await startServer();
  try {
    const get = (p, h = {}) => fetch(srv.base + p, { headers: h });
    for (const f of ['socket.io.min.js', 'socket.io.js', 'socket.io.esm.min.js']) {
      const r = await get('/socket.io/' + f);
      assert.equal(r.status, 200, f);
      assert.match(r.headers.get('content-type'), /javascript/);
      const body = await r.text();
      assert.ok(body.length > 1000, f + ' has the client');
      assert.doesNotMatch(body, /sourceMappingURL/, f + ' without the map line');
      // cached by its ETag
      assert.equal((await get('/socket.io/' + f, { 'If-None-Match': r.headers.get('etag') })).status, 304);
    }
    for (const p of ['/socket.io/socket.io.min.js.map', '/socket.io/socket.io.js.map', '/site-assets/vendor/leaflet/leaflet.js.map',
      '/admin/assets/admin.js.map', '/anything.css.map']) {
      assert.equal((await get(p)).status, 404, p);
    }
    assert.doesNotMatch(await (await get('/site-assets/vendor/leaflet/leaflet.js')).text(), /sourceMappingURL/);
    // socket.io's own requests still reach it (the engine's handshake)
    const hs = await get('/socket.io/?EIO=4&transport=polling');
    assert.equal(hs.status, 200);
    assert.match(await hs.text(), /"sid"/);
  } finally { await srv.stop(); }
});
