'use strict';
// Blog (src/modules/blog): writing posts in the admin screens, the overview, a post, categories, RSS, the sitemap,
// drafts, the "latest posts" block and the sanitizing of the text.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let srv, admin;
before(async () => { srv = await startServer(); admin = client(srv.base); await admin.login(); });
after(() => srv.stop());

const form = (c, url, fields) => c.req('POST', url, new URLSearchParams(fields).toString(),
  { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Hemweb-Screen': '1', Accept: 'text/html' });

test('posts: written in the admin, shown on /blog, one by one, per category, in RSS and in the sitemap; drafts stay hidden', async () => {
  const list = await admin.get('/admin/screen/blog/', { 'X-Hemweb-Screen': '1', Accept: 'text/html' });
  assert.equal(list.status, 200, list.text);
  assert.match(list.text, /New post|Nieuw bericht/);

  const a = await form(admin, '/admin/screen/blog/new', { title: 'Our new office', excerpt: 'We moved.', category: 'news', status: 'published', cover: '/uploads/office.webp', cover_alt: 'The office',
    body: '<p>Hello <strong>world</strong></p><figure><img src="/uploads/office.webp" alt="Desk"></figure><script>alert(1)</script><img src="javascript:alert(1)"><p onclick="x()">Click</p><a href="javascript:x()">bad</a>' });
  assert.equal(a.status, 302, a.text);
  assert.match(a.headers.get('location'), /^\/admin\/screen\/blog\/\d+\?saved=1$/);
  const draft = await form(admin, '/admin/screen/blog/new', { title: 'Secret plans', category: 'projects', status: 'draft', body: '<p>Not yet</p>' });
  assert.equal(draft.status, 302);
  // the same title twice: a second address
  await form(admin, '/admin/screen/blog/new', { title: 'Our new office', category: 'news', status: 'published', body: '<p>Again</p>' });

  const anon = client(srv.base);
  const index = await anon.get('/blog', { Accept: 'text/html' });
  assert.equal(index.status, 200);
  assert.match(index.text, /href="\/blog\/our-new-office"/);
  assert.match(index.text, /href="\/blog\/our-new-office-2"/);
  assert.doesNotMatch(index.text, /Secret plans/);
  assert.match(index.text, /blog\.css/);
  assert.match(index.text, /application\/rss\+xml/);

  const post = await anon.get('/blog/our-new-office', { Accept: 'text/html' });
  assert.equal(post.status, 200);
  assert.match(post.text, /<h1>Our new office<\/h1>/);
  assert.match(post.text, /"@type":"BlogPosting"/);
  const body = post.text.slice(post.text.indexOf('class="prose"'), post.text.indexOf('</article>'));
  assert.match(body, /<strong>world<\/strong>/);
  assert.match(body, /<figure><img src="\/uploads\/office\.webp" alt="Desk" loading="lazy"><\/figure>/);
  assert.doesNotMatch(body, /script|javascript:|onclick/);

  assert.equal((await anon.get('/blog/secret-plans')).status, 404, 'a draft is not public');
  const preview = await admin.get('/blog/secret-plans?preview=1', { Accept: 'text/html' });
  assert.equal(preview.status, 200, 'an editor may preview a draft');
  assert.match(preview.text, /noindex/);

  const cat = await anon.get('/blog/category/news', { Accept: 'text/html' });
  assert.equal(cat.status, 200);
  assert.match(cat.text, /our-new-office/);
  assert.equal((await anon.get('/blog/category/nope')).status, 404);

  const rss = await anon.get('/blog/feed.xml');
  assert.match(rss.headers.get('content-type'), /rss\+xml/);
  assert.equal((rss.text.match(/<item>/g) || []).length, 2);
  const sm = await anon.get('/blog-sitemap.xml');
  assert.match(sm.text, /\/blog\/our-new-office<\/loc>/);
  assert.doesNotMatch(sm.text, /secret-plans/);
  assert.match((await anon.get('/robots.txt')).text, /Sitemap: .*\/blog-sitemap\.xml/);
});

test('blog screens need the blog permission and the CSRF token', async () => {
  const anon = client(srv.base);
  assert.equal((await anon.get('/admin/screen/blog/', { 'X-Hemweb-Screen': '1' })).status, 401);
  const noCsrf = await admin.req('POST', '/admin/screen/blog/new', 'title=x', { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Hemweb-Screen': '1', 'X-CSRF-Token': 'wrong' });
  assert.equal(noCsrf.status, 403);
});

test('settings: another address and title for the blog; categories', async () => {
  const r = await form(admin, '/admin/screen/blog/settings', { title_en: 'News', intro_en: 'What is going on.', slug: 'news', per_page: '1', categories: 'news | News | Nieuws\nupdates | Updates | Updates' });
  assert.equal(r.status, 200, r.text);
  const anon = client(srv.base);
  const page = await anon.get('/news', { Accept: 'text/html' });
  assert.equal(page.status, 200);
  assert.match(page.text, /<h1>News<\/h1>/);
  assert.match(page.text, /rel="next"/, 'one post per page: a next page');
  assert.equal((await anon.get('/news?page=2', { Accept: 'text/html' })).status, 200);
  await form(admin, '/admin/screen/blog/settings', { slug: 'blog', per_page: '9', categories: 'news | News | Nieuws\nprojects | Projects | Projecten\nupdates | Updates | Updates' });
});

test('the cleaner keeps text, links, lists and images of the site, nothing else', () => {
  const { cleanBody, slugify } = require('../src/modules/blog')._test;
  assert.equal(cleanBody('<h2>A</h2><ul><li>b</li></ul><a href="/x" target="_blank">c</a>'), '<h2>A</h2><ul><li>b</li></ul><a href="/x" target="_blank" rel="noopener">c</a>');
  assert.equal(cleanBody('<img src="https://example.com/a.png" alt="a"><img src="data:image/png;base64,xx"><iframe src="x"></iframe>'), '<img src="https://example.com/a.png" alt="a" loading="lazy">');
  assert.equal(cleanBody('<pre><code>let a = 1;</code></pre>'), '<pre><code>let a = 1;</code></pre>');
  assert.equal(slugify('Wat is er nieuw in HemWeb CMS 1.12?'), 'wat-is-er-nieuw-in-hemweb-cms-1-12');
  assert.equal(slugify('Café & crème'), 'cafe-creme');
});
