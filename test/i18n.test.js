'use strict';
// Multilingual sites: one language changes nothing; a second language moves every page under
// /<lang>/, "/" picks the visitor's language, pages get linked translations with hreflang and a
// language switch, and menus and fixed blocks are translated per language.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

let srv, admin;
before(async () => { srv = await startServer(); admin = client(srv.base); await admin.login(); });
after(() => srv.stop());

const anon = () => client(srv.base);
const settings = async (body) => { const r = await admin.put('/admin/api/settings', { ...(await admin.get('/admin/api/settings')).json.site, ...body }); assert.equal(r.status, 200, r.text); return r.json.site; };
const pageByPath = async (p) => {
  const flat = []; const walk = (n) => n.forEach(x => { flat.push(x); walk(x.children || []); });
  walk((await admin.get('/admin/api/pages')).json.tree);
  for (const x of flat) { const full = (await admin.get('/admin/api/pages/' + x.id)).json.page; if (full.path === p) return full; }
  return null;
};
const setBlocks = async (id, html) => {
  const p = (await admin.get('/admin/api/pages/' + id)).json.page;
  const r = await admin.put(`/admin/api/pages/${id}/draft`, { rev: p.draft_rev, blocks: [{ type: 'richtext', data: { html } }] });
  assert.equal(r.status, 200, r.text);
  assert.equal((await admin.post(`/admin/api/pages/${id}/publish`)).status, 200);
};

test('one language: plain paths, no language switch, no hreflang', async () => {
  const home = await anon().get('/');
  assert.equal(home.status, 200);
  assert.doesNotMatch(home.text, /class="lang-switch"/);
  assert.doesNotMatch(home.text, /hreflang/);
  assert.match(home.text, /<a href="\/" aria-current="page">Home/);
  assert.equal((await anon().get('/about')).status, 200);
  assert.equal((await anon().get('/en/about')).status, 404);
  const langs = (await admin.get('/admin/api/pages')).json.languages;
  assert.deepEqual(langs.map(l => l.code), ['en']);
});

test('a second language: /en/…, "/" by Accept-Language, old links redirect, translations, hreflang, switch', async () => {
  const site = await settings({ languages_extra: 'nl, xx, en' });
  assert.deepEqual(site.languages, ['nl'], 'unknown codes and the default language are dropped');

  // "/" sends visitors to their language
  const r1 = await anon().get('/');
  assert.equal(r1.status, 302); assert.equal(r1.headers.get('location'), '/en');
  const r2 = await anon().get('/', { 'Accept-Language': 'nl-NL,nl;q=0.9,en;q=0.8' });
  assert.equal(r2.headers.get('location'), '/nl');
  assert.match(r2.headers.get('vary') || '', /Accept-Language/);
  assert.equal((await anon().get('/en')).status, 200);

  // links from before keep working
  const old = await anon().get('/about?x=1');
  assert.equal(old.status, 301); assert.equal(old.headers.get('location'), '/en/about?x=1');
  assert.equal((await anon().get('/en/about')).status, 200);

  // translate "about" into Dutch
  const about = await pageByPath('/en/about');
  assert.equal(about.lang, 'en');
  const tr = await admin.post(`/admin/api/pages/${about.id}/translate`, { lang: 'nl' });
  assert.equal(tr.status, 201, tr.text);
  const nl = tr.json.page;
  assert.equal(nl.lang, 'nl'); assert.equal(nl.translation_of, about.id); assert.equal(nl.path, '/nl/about');
  assert.equal((await admin.post(`/admin/api/pages/${about.id}/translate`, { lang: 'nl' })).status, 409, 'one translation per language');
  assert.equal((await admin.post(`/admin/api/pages/${about.id}/translate`, { lang: 'de' })).status, 400, 'only languages the site has');
  assert.equal((await anon().get('/nl/about')).status, 404, 'a new translation is a draft');
  assert.doesNotMatch((await anon().get('/en/about')).text, /rel="alternate" hreflang/, 'no hreflang to a draft');

  // a subpage of "about" goes under the Dutch "about"
  const team = await pageByPath('/en/about/team');
  const teamNl = (await admin.post(`/admin/api/pages/${team.id}/translate`, { lang: 'nl' })).json.page;
  assert.equal(teamNl.parent_id, nl.id); assert.equal(teamNl.path, '/nl/about/team');

  await setBlocks(nl.id, '<p>Over ons in het Nederlands</p>');
  const nlPage = await anon().get('/nl/about');
  assert.equal(nlPage.status, 200);
  assert.match(nlPage.text, /Over ons in het Nederlands/);
  assert.match(nlPage.text, /<html[^>]+lang="nl"/);
  assert.match(nlPage.text, /rel="alternate" hreflang="en" href="[^"]*\/en\/about"/);
  assert.match(nlPage.text, /rel="alternate" hreflang="x-default" href="[^"]*\/en\/about"/);
  const enPage = (await anon().get('/en/about')).text;
  assert.doesNotMatch(enPage, /href="\/en" aria-current/, 'Home is not marked active on every page');
  assert.match(enPage, /rel="alternate" hreflang="nl" href="[^"]*\/nl\/about"/);
  // the language switch links to the translation, or to the language's home page
  assert.match(enPage, /class="lang-switch"[\s\S]*?href="\/nl\/about"/);
  const contact = (await anon().get('/en/contact')).text;
  assert.match(contact, /class="lang-switch"[\s\S]*?href="\/nl"/);

  // the pages list shows the translations
  const list = (await admin.get('/admin/api/pages')).json;
  assert.deepEqual(list.languages.map(l => l.code), ['en', 'nl']);
});

test('per-language home pages, slugs, menus and fixed blocks', async () => {
  const homeEn = await pageByPath('/en');
  const homeNl = (await admin.post(`/admin/api/pages/${homeEn.id}/translate`, { lang: 'nl' })).json.page;
  await setBlocks(homeNl.id, '<p>Welkom op de Nederlandse site</p>');
  await settings({ home_page_nl: homeNl.id });
  const nlHome = await anon().get('/nl');
  assert.equal(nlHome.status, 200);
  assert.match(nlHome.text, /Welkom op de Nederlandse site/);
  assert.equal((await admin.del('/admin/api/pages/' + homeNl.id)).status, 400, 'a home page cannot be deleted');

  // the same URL can exist once per language
  const prijzen = await admin.post('/admin/api/pages', { title: 'Contact', lang: 'nl' });
  assert.equal(prijzen.status, 201, prijzen.text); assert.equal(prijzen.json.page.path, '/nl/contact');
  assert.equal((await admin.post('/admin/api/pages', { title: 'Contact', lang: 'nl' })).status, 409);
  assert.equal((await admin.post('/admin/api/pages', { title: 'Contact' })).status, 409, 'English already has /en/contact');
  const sub = (await admin.post('/admin/api/pages', { title: 'Route', parent_id: prijzen.json.page.id, lang: 'en' })).json.page;
  assert.equal(sub.lang, 'nl', 'a subpage takes its parent\'s language');

  // moving a page under a Dutch parent makes it Dutch, subpages included
  const enPage = (await admin.post('/admin/api/pages', { title: 'Moved' })).json.page;
  const enChild = (await admin.post('/admin/api/pages', { title: 'Deeper', parent_id: enPage.id })).json.page;
  const mv = await admin.put('/admin/api/pages-order', { items: [{ id: enPage.id, parent_id: prijzen.json.page.id, sort: 1 }] });
  assert.equal(mv.status, 200, mv.text);
  assert.equal((await admin.get('/admin/api/pages/' + enChild.id)).json.page.path, '/nl/contact/moved/deeper');
  assert.equal((await admin.get('/admin/api/pages/' + enChild.id)).json.page.lang, 'nl');
  assert.equal((await admin.put('/admin/api/pages/' + homeNl.id, { parent_id: (await pageByPath('/en/services')).id })).status, 400, 'a home page keeps its language');

  // menus: until Dutch has its own menu, the main menu is shown with the Dutch pages it has
  const nlAbout = (await anon().get('/nl/about')).text;
  const navNl = /class="site-nav"[\s\S]*?(?=<div class="head-actions">)/.exec(nlAbout)?.[0];
  assert.ok(navNl, 'menu found');
  assert.match(navNl, /href="\/nl\/about"/);
  assert.doesNotMatch(navNl, /href="\/en\//, 'no links into the English site');
  const menus = (await admin.get('/admin/api/nav')).json.menus.map(m => m.key);
  assert.ok(menus.includes('main--nl') && menus.includes('footer--nl'), menus.join());
  assert.equal((await admin.put('/admin/api/nav/main--nl', { items: [{ type: 'page', page_id: homeNl.id, label: 'Thuis' }, { type: 'url', url: 'https://example.com/nl', label: 'Extern' }] })).status, 200);
  const withMenu = (await anon().get('/nl/about')).text;
  assert.match(withMenu, />Thuis</); assert.match(withMenu, /example\.com\/nl/);
  assert.doesNotMatch((await anon().get('/en/about')).text, />Thuis</, 'English keeps its own menu');

  // fixed blocks: a Dutch copy was made when the language was added
  const fixed = (await admin.get('/admin/api/fixed')).json.fixed.map(f => f.key);
  assert.ok(fixed.includes('footer--nl'), fixed.join());
  const f = (await admin.get('/admin/api/fixed/footer--nl')).json.fixed;
  assert.equal((await admin.put('/admin/api/fixed/footer--nl/draft', { rev: f.draft_rev, blocks: [{ type: 'richtext', data: { html: '<p>Voettekst NL</p>' } }] })).status, 200);
  await admin.post('/admin/api/fixed/footer--nl/publish');
  assert.match((await anon().get('/nl/about')).text, /Voettekst NL/);
  assert.doesNotMatch((await anon().get('/en/about')).text, /Voettekst NL/);
  // the visual editor edits the Dutch copy on Dutch pages
  assert.match((await admin.get('/nl/about?cms_edit=1')).text, /data-cms-fixed="footer--nl"/);
});

test('deleting the first page of a group keeps the other translations together', async () => {
  const a = (await admin.post('/admin/api/pages', { title: 'Pricing' })).json.page;
  const b = (await admin.post(`/admin/api/pages/${a.id}/translate`, { lang: 'nl' })).json.page;
  assert.equal((await admin.del('/admin/api/pages/' + a.id)).status, 200);
  const left = (await admin.get('/admin/api/pages/' + b.id)).json.page;
  assert.equal(left.translation_of, null);
  const c = (await admin.post(`/admin/api/pages/${b.id}/translate`, { lang: 'en' })).json.page;
  assert.equal(c.translation_of, b.id);
});

test('back to one language: plain paths again, Dutch pages hidden but kept', async () => {
  await settings({ languages_extra: '' });
  assert.equal((await anon().get('/')).status, 200);
  assert.equal((await anon().get('/about')).status, 200);
  assert.equal((await anon().get('/nl/about')).status, 404);
  assert.doesNotMatch((await anon().get('/about')).text, /class="lang-switch"|rel="alternate" hreflang/);
  const nl = (await admin.get('/admin/api/pages')).json.tree.filter(p => p.lang === 'nl');
  assert.ok(nl.length >= 2, 'the Dutch pages still exist');
  await settings({ languages_extra: 'nl' });
  assert.equal((await anon().get('/nl/about')).status, 200, 'and come back with the language');
});

test('switching language on a module page keeps the page and its query (a product, the search), not the home page', async () => {
  await settings({ languages_extra: 'nl' });
  const links = (html) => Object.fromEntries([...html.matchAll(/<a href="([^"]*)" hreflang="([a-z]{2})"/g)].map((m) => [m[2], m[1].replace(/&amp;/g, '&')]));
  const r = await anon().get('/en/search?q=hello&utm_source=x');
  assert.equal(r.status, 200);
  const l = links(r.text);
  assert.equal(l.nl, '/nl/search?q=hello', 'the same module page in Dutch, the query kept, tracking dropped');
  assert.equal(l.en, '/en/search?q=hello');
  // a CMS page with a translation keeps its query (a shop category) too
  const about = (await anon().get('/en/about?cat=Hoodies')).text;
  assert.match(links(about).nl || '', /^\/nl\/[^?]*\?cat=Hoodies$/);
});

test('a blog post\'s language menu: the other language\'s blog, never a guessed address (its slug is its own per language)', async () => {
  await settings({ languages_extra: 'nl' });
  const links = (html) => Object.fromEntries([...html.matchAll(/<a href="([^"]*)" hreflang="([a-z]{2})"/g)].map((m) => [m[2], m[1].replace(/&amp;/g, '&')]));
  const form = (url, fields) => admin.req('POST', url, new URLSearchParams(fields).toString(), { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Hemweb-Screen': '1', Accept: 'text/html' });
  const r = await form('/admin/screen/blog/new', { title: 'Only in English', lang: 'en', status: 'published', body: '<p>Hello</p>' });
  assert.ok(r.status < 400, r.text.slice(0, 200));
  const post = await anon().get('/en/blog/only-in-english');
  assert.equal(post.status, 200);
  const l = links(post.text);
  assert.equal(l.nl, '/nl/blog', 'the Dutch blog, not /nl/blog/only-in-english');
  assert.equal((await anon().get('/nl/blog/only-in-english')).status, 404, 'that address does not exist');
  assert.equal((await anon().get(l.nl)).status, 200);
  // a page that does not exist: its language menu goes to the home pages, not to /nl/<the same missing address>
  const missing = await anon().get('/en/no-such-page', { Accept: 'text/html' });
  assert.equal(missing.status, 404);
  const m = links(missing.text);
  if (m.nl) assert.ok(!/no-such-page/.test(m.nl), m.nl);
});
