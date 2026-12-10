'use strict';
// The site itself never links to the CMS (a strict rule for every site, 10 Dec 2026): no "sign in" button, lock icon,
// admin link or "/admin" text anywhere on a public page: the header, the announcement bar, the content, the footer,
// the 404. Visitors have no business in the admin and a link tells bots where to knock; the people who run the site
// know the address.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let srv;
before(async () => { srv = await startServer(); });
after(() => srv.stop());

test('no link to the admin on any public page', async () => {
  for (const p of ['/', '/services/hosting', '/about', '/contact', '/search?q=hosting', '/this-page-does-not-exist']) {
    const html = (await client(srv.base).get(p)).text;
    const head = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    assert.ok(head.length > 20, p);
    assert.doesNotMatch(html, /href=["']?(https?:\/\/[^"'\s>]*)?\/admin\b/i, p);
    assert.doesNotMatch(html, /action=["']?(https?:\/\/[^"'\s>]*)?\/admin\b/i, p);
    assert.doesNotMatch(html, /class="(lock-btn|admin-link)"/, p);
    // also not as text ("Sign in at /admin")
    const text = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(text, /\/admin\b/, p);
  }
});
