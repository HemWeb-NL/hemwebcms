'use strict';
// The site itself never links to the CMS: no "sign in" button or admin link in the menu of any page.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.stop());

test('no link to /admin in the site navigation', async () => {
  for (const p of ['/', '/services/hosting']) {
    const html = (await client(srv.base).get(p)).text;
    const head = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    assert.ok(head.length > 20, p);
    assert.doesNotMatch(head, /href="\/admin/, p);
    assert.doesNotMatch(html, /class="lock-btn"/, p);
  }
});
