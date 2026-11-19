'use strict';
// Site search (/search: pages, blog posts, products of the language), the search button in the header, the search box
// block, /sitemap.xml (with translations) and the readable /sitemap, and robots.txt pointing to the sitemap.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let srv, admin, anon;
before(async () => { srv = await startServer({ SITE_URL: 'https://example.test' }); admin = client(srv.base); await admin.login(); anon = client(srv.base); });
after(() => srv.stop());

test('sitemap.xml lists the published pages and products; robots.txt points to it', async () => {
  const r = await anon.get('/sitemap.xml');
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /xml/);
  assert.match(r.text, /^<\?xml/); assert.match(r.text, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
  assert.match(r.text, /<loc>https:\/\/example\.test\/[^<]*<\/loc>/);
  assert.match(r.text, /\/product\/network-h-mug/);
  assert.doesNotMatch(r.text, /\/admin/);
  assert.match((await anon.get('/robots.txt')).text, /Sitemap: https:\/\/example\.test\/sitemap\.xml/);
});

test('a draft page is in neither the sitemap nor the search', async () => {
  const p = await admin.post('/admin/api/pages', { title: 'Secret plans zebra', slug: 'secret-zebra' });
  assert.ok(p.status < 300, p.text);
  assert.doesNotMatch((await anon.get('/sitemap.xml')).text, /secret-zebra/);
  const s = await anon.get('/search?q=zebra');
  assert.doesNotMatch(s.text, /Secret plans/);
});

test('search finds products and pages, with the words marked; the header has a search button', async () => {
  let r = await anon.get('/search');
  if (r.status === 302) r = await anon.get(r.headers.get('location'));
  assert.equal(r.status, 200); assert.match(r.text, /type="search"/);
  assert.match(r.text, /class="cart-btn search-btn"/);
  let s = await anon.get('/search?q=mug');
  if (s.status === 302) s = await anon.get(s.headers.get('location'));
  assert.equal(s.status, 200);
  assert.match(s.text, /href="\/product\/network-h-mug"/);
  assert.match(s.text, /<mark>mug<\/mark>/i);
  assert.match(s.text, /noindex/);
  // no script from the query
  let x = await anon.get('/search?q=%3Cscript%3Ealert(1)%3C/script%3E');
  if (x.status === 302) x = await anon.get(x.headers.get('location'));
  assert.doesNotMatch(x.text, /<script>alert\(1\)/);
});

test('the readable sitemap and the search box block', async () => {
  let r = await anon.get('/sitemap');
  if (r.status === 302) r = await anon.get(r.headers.get('location'));
  assert.equal(r.status, 200); assert.match(r.text, /cms-sitemap/); assert.match(r.text, /network-h-mug/);
  const types = (await admin.get('/admin/api/block-types')).json;
  assert.ok(JSON.stringify(types).includes('search-box'));
});
