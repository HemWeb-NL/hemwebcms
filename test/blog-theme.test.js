'use strict';
// Blog (src/modules/blog) in a theme's own design: a site's theme renders the overview and the posts itself
// (theme.blog.list / theme.blog.post) with the data the module hands it, and can leave out the module's stylesheet.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, tmpDir } = require('./helpers');

const THEME = `module.exports = {
  name: 'Own', menus: { main: 'Menu' },
  layout: (c) => '<!doctype html><html><head><title>' + c.title + '</title>' + (c.head || '') + '</head><body>' + c.content + '</body></html>',
  blog: {
    styles: false,
    list: (d) => ({ title: 'Own ' + d.seo.title, html: '<main id="own-list"><h1>' + d.title + '</h1>' + d.posts.map((p) => '<a href="' + p.url + '">' + p.title + ' · ' + p.date_text + '</a>').join('') + (d.next ? '<a rel="next" href="' + d.next + '">next</a>' : '') + '</main>' }),
    post: (d) => '<main id="own-post"><h1>' + d.post.title + '</h1>' + d.post.body + (d.post.cta ? '<a id="cta" href="' + d.post.cta.url + '">' + d.post.cta.label + '</a>' : '') + '<p id="more">' + d.more.length + '</p>' + (d.preview ? '<p id="preview">preview</p>' : '') + '</main>',
  },
};\n`;

test('a theme renders the blog in its own design', async () => {
  const site = tmpDir('blog-theme');
  fs.mkdirSync(path.join(site, 'themes', 'hemweb'), { recursive: true });
  fs.mkdirSync(path.join(site, 'modules'), { recursive: true });
  fs.writeFileSync(path.join(site, 'themes', 'hemweb', 'theme.js'), THEME);
  fs.writeFileSync(path.join(site, 'package.json'), JSON.stringify({ name: 'own-site', private: true, version: '1.0.0' }));
  const srv = await startServer({ HEMWEB_ROOT: site, DATA_DIR: path.join(site, 'data') }, { dataDir: path.join(site, 'data') });
  try {
    const admin = client(srv.base); await admin.login();
    const form = (url, fields) => admin.req('POST', url, new URLSearchParams(fields).toString(), { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Hemweb-Screen': '1', Accept: 'text/html' });
    assert.equal((await form('/admin/screen/blog/new', { title: 'First', status: 'published', body: '<p>One <script>x()</script></p>', cta_label: 'Book', cta_url: '/book' })).status, 302);
    assert.equal((await form('/admin/screen/blog/new', { title: 'Second', status: 'published', body: '<p>Two</p>' })).status, 302);
    assert.equal((await form('/admin/screen/blog/new', { title: 'Later', status: 'draft', body: '<p>Soon</p>' })).status, 302);
    const anon = client(srv.base);
    const list = await anon.get('/blog', { Accept: 'text/html' });
    assert.equal(list.status, 200);
    assert.match(list.text, /<main id="own-list"><h1>Blog<\/h1><a href="\/blog\/second">Second · /);
    assert.match(list.text, /<title>Own Blog<\/title>/, 'the theme may set the title');
    assert.doesNotMatch(list.text, /blog\.css/, 'styles: false leaves out the module’s stylesheet');
    assert.match(list.text, /application\/rss\+xml/, 'the feed is still announced');
    const post = await anon.get('/blog/first', { Accept: 'text/html' });
    assert.match(post.text, /<main id="own-post"><h1>First<\/h1><p>One <\/p><a id="cta" href="\/book">Book<\/a><p id="more">1<\/p><\/main>/, 'the theme gets the cleaned text and the button');
    assert.equal((await anon.get('/blog/later', { Accept: 'text/html' })).status, 404);
    assert.match((await admin.get('/blog/later?preview=1', { Accept: 'text/html' })).text, /id="preview"/);
    assert.match((await anon.get('/blog/feed.xml')).text, /<item>/, 'RSS stays the module’s');
  } finally { await srv.stop(); }
});
