'use strict';
// The instant site search (10 Dec 2026): the index (words, prefixes, typos, ranking, languages, changes), the API for
// site modules (sources and lookups), the switch, the /search page, /search.json and its speed on 2000 documents,
// the admin's settings and the anonymous report.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, tmpDir } = require('./helpers');
const engine = require('../src/modules/search/engine');
const stats = require('../src/modules/search/stats');

// ---------------------------------------------------------------- the index on its own
test('words: lowercased, accents folded, hyphenated words also as one word', () => {
  assert.deepEqual(engine.tokenize('Café CRÈME, Straße'), ['cafe', 'creme', 'strasse']);
  assert.deepEqual(engine.tokenize('e-book'), ['e', 'book', 'ebook']);
  assert.deepEqual(engine.queryTokens('Wallet wallet  ÉCOLE'), ['wallet', 'ecole']);
  assert.equal(engine.queryTokens('a b c d e f g h i j').length, 8, 'at most 8 words');
  assert.equal(engine.distance('walet', 'wallet', 1), 1);
  assert.equal(engine.distance('wlalet', 'wallet', 1), 1, 'two letters swapped is one typo');
  assert.equal(engine.distance('abcdef', 'uvwxyz', 2), 3, 'stops above the ceiling');
});

function sample() {
  const idx = engine.createIndex();
  idx.add({ key: 'w', url: '/wallets', title: 'Wallets', text: 'Keep your coins in a wallet you control.', kind: 'page', lang: 'en' });
  idx.add({ key: 'm', url: '/mining', title: 'Mining', text: 'Mining needs a wallet address. Pools pay out to your wallet.', kind: 'page', lang: 'en' });
  idx.add({ key: 'n', url: '/nl/portemonnee', title: 'Portemonnees', text: 'Bewaar je munten in een wallet die je zelf beheert.', kind: 'page', lang: 'nl' });
  idx.add({ key: 'p', url: '/product/mug', title: 'Frog mug', text: 'A mug with a frog.', keywords: 'Kitchen · Pepecoin', kind: 'product', lang: '' });
  idx.add({ key: 'c', url: '/cafe', title: 'Café menu', text: 'Crème brûlée and more.', kind: 'post', lang: 'en' });
  return idx;
}
const urls = (r) => r.items.map((x) => x.doc.url);

test('prefixes while typing, one typo in longer words, every word must match', () => {
  const idx = sample();
  assert.deepEqual(urls(idx.query('wal', { lang: 'en' })).slice(0, 2), ['/wallets', '/mining'], 'the start of a word');
  assert.deepEqual(urls(idx.query('w', { lang: 'en' })).includes('/wallets'), true, 'one letter while typing');
  assert.deepEqual(urls(idx.query('walets', { lang: 'en' }))[0], '/wallets', 'a typo');
  assert.deepEqual(urls(idx.query('minnig', { lang: 'en' })), ['/mining'], 'two letters swapped');
  assert.equal(idx.query('mnig', { lang: 'en' }).total, 0, 'no typos in words under 5 letters');
  assert.deepEqual(urls(idx.query('cafe creme')), ['/cafe'], 'without accents');
  assert.deepEqual(urls(idx.query('mining pools')), ['/mining']);
  assert.equal(idx.query('mining zebra').total, 0, 'all words');
  assert.deepEqual(urls(idx.query('the mining')), ['/mining'], 'little words are optional');
});

test('ranking: the title before the keywords before the text; boost; an exact title first', () => {
  const idx = sample();
  assert.deepEqual(urls(idx.query('wallet', { lang: 'en' })).slice(0, 2), ['/wallets', '/mining'], 'title (prefix) above text');
  idx.add({ key: 'k', url: '/kitchen', title: 'Recipes', text: 'pepecoin is mentioned once in the text', kind: 'page' });
  assert.deepEqual(urls(idx.query('pepecoin')), ['/product/mug', '/kitchen'], 'keywords above text');
  idx.add({ key: 'b', url: '/boosted', title: 'Other', text: 'mining mining', kind: 'page', boost: 20 });
  assert.equal(urls(idx.query('mining'))[0], '/mining', 'an exact title beats a boosted text match');
  idx.add({ key: 'b2', url: '/boosted2', title: 'Mining pools guide', text: '', kind: 'page', boost: 3 });
  const order = urls(idx.query('mining'));
  assert.ok(order.indexOf('/boosted2') < order.indexOf('/boosted'), 'a title with a boost above a text with a bigger one');
});

test('languages: a language sees its own documents and those without one; kinds filter, counts per kind', () => {
  const idx = sample();
  assert.deepEqual(urls(idx.query('wallet', { lang: 'nl' })), ['/nl/portemonnee']);
  assert.ok(!urls(idx.query('wallet', { lang: 'en' })).includes('/nl/portemonnee'));
  assert.deepEqual(urls(idx.query('mug', { lang: 'nl' })), ['/product/mug'], 'no language: every language');
  const r = idx.query('a', { lang: 'en', kinds: ['product'] });
  assert.deepEqual(urls(r), ['/product/mug']);
  assert.ok(r.counts.page >= 1 && r.counts.product === 1, 'counts of every kind, for the filter');
});

test('changes: a document replaced or removed is found as it is now; marks and snippets', () => {
  const idx = sample();
  idx.add({ key: 'w', url: '/wallets', title: 'Purses', text: 'Nothing about it.', kind: 'page', lang: 'en' });
  assert.ok(!urls(idx.query('wallets', { lang: 'en' })).includes('/wallets'));
  assert.deepEqual(urls(idx.query('purses')), ['/wallets']);
  idx.remove('w');
  assert.equal(idx.query('purses').total, 0);
  assert.equal(idx.stats().docs, 4);
  const r = idx.query('pool wal', { lang: 'en' });
  const sn = engine.snippet(r.items[0].doc, r.tokens, r.terms);
  const marked = sn.marks.map(([a, b]) => sn.text.slice(a, b).toLowerCase());
  assert.ok(marked.includes('wal') && marked.includes('pool'), JSON.stringify(sn));
  assert.deepEqual(engine.marks('Café crème', ['cafe'], []), [[0, 4]]);
});

test('2000 documents: built in well under a second, a search in a few milliseconds', (tc) => {
  const words = Array.from({ length: 3000 }, (_, i) => (i * 7919).toString(36).replace(/\d/g, (d) => 'aeiouyklmn'[d]) + 'en');
  const pick = (n, s) => Array.from({ length: n }, (_, k) => words[(s * 31 + k * 17) % words.length]).join(' ');
  const idx = engine.createIndex();
  let t = Date.now();
  for (let i = 0; i < 2000; i++) idx.add({ key: 'd' + i, url: '/d/' + i, title: `Level ${i} ${pick(4, i)}`, keywords: pick(6, i + 1), text: pick(180, i + 2), kind: i % 3 ? 'page' : 'post', lang: i % 5 ? 'en' : 'nl' });
  const build = Date.now() - t;
  idx.warm();
  const qs = [];
  for (let i = 0; i < 200; i++) { const w = words[(i * 97) % words.length]; qs.push(i % 3 === 0 ? w.slice(0, 3) : i % 3 === 1 ? w + ' ' + words[(i * 13) % words.length].slice(0, 4) : w.slice(0, 2) + 'x' + w.slice(3)); }
  const times = qs.map((q) => { const t0 = process.hrtime.bigint(); idx.query(q, { lang: 'en', limit: 8 }); return Number(process.hrtime.bigint() - t0) / 1e6; }).sort((a, b) => a - b);
  const median = times[100], p95 = times[190];
  assert.ok(build < 3000, `built in ${build} ms`);
  assert.ok(median < 20 && p95 < 60, `median ${median.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms`);
  tc.diagnostic(`build ${build} ms, median ${median.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms`);
});

test('the report keeps no e-mail addresses, numbers or codes', () => {
  assert.equal(stats.clean('  Mail JAN@Example.com '), 'mail [e-mail]');
  assert.equal(stats.clean('call +31 6 1234 5678'), 'call [number]');
  assert.equal(stats.clean('PbW4YBMqT1yS9Sx6kkLqjT2gGhGkm5Hc1o'), '[code]');
  assert.equal(stats.clean('Crème brûlée'), 'creme brulee');
});

// ---------------------------------------------------------------- on a running site, with a site module's content
let srv, admin, anon, site;
const DEMO = `'use strict';
const { EventEmitter } = require('events');
const changed = new EventEmitter();
const extra = [];
const W = 'river stone lantern harbor meadow copper falcon willow ember glacier orchard canyon thistle beacon marble saffron tundra lagoon quartz juniper'.split(' ');
module.exports = {
  id: 'demo', name: 'Demo',
  setup(ctx) {
    const search = ctx.modules.list().find((m) => m.id === 'search');
    search.addSource({
      id: 'demo', kinds: { level: { en: 'Levels', nl: 'Niveaus' }, note: 'Notes' }, changed, order: 30,
      list() {
        const out = [];
        for (let i = 1; i <= 2000; i++) {
          const words = Array.from({ length: 120 }, (_, k) => W[(i * 7 + k * 3) % W.length] + (k % 9)).join(' ');
          out.push({ id: i, url: '/levels/' + i, title: 'Level ' + i + ' ' + W[i % W.length], text: words, kind: i % 4 ? 'level' : 'note', lang: i % 10 ? '' : 'nl', meta: '#' + i });
        }
        return out.concat(extra);
      },
    });
    search.addQueryHook({ id: 'ticket', run(q) { const m = /^#(\\d{1,6})$/.exec(q.trim()); return m ? { url: '/levels/' + m[1], title: 'Ticket ' + m[1], text: 'Straight to it', exact: true } : null; } });
    ctx.app.get('/demo-add', (req, res) => { extra.push({ id: 'x' + extra.length, url: '/levels/okapi', title: 'Okapi corner', text: 'a forest giraffe', kind: 'note' }); changed.emit('change'); res.type('text').send('ok'); });
  },
};
`;

async function json(c, u) { const r = await c.get(u); return { ...r.json, status: r.status, timing: r.headers.get('server-timing') }; }
async function until(fn, ms = 4000) { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 60)); } return v; }
const follow = async (c, u) => { let r = await c.get(u, { Accept: 'text/html' }); for (let i = 0; i < 3 && r.status >= 300 && r.status < 400; i++) r = await c.get(r.headers.get('location'), { Accept: 'text/html' }); return r; };

before(async () => {
  site = tmpDir('search-site');
  fs.mkdirSync(path.join(site, 'modules', 'demo'), { recursive: true });
  fs.mkdirSync(path.join(site, 'themes'), { recursive: true });
  fs.writeFileSync(path.join(site, 'modules', 'demo', 'index.js'), DEMO);
  fs.writeFileSync(path.join(site, 'package.json'), JSON.stringify({ name: 'search-site', private: true, version: '1.0.0' }));
  srv = await startServer({ HEMWEB_ROOT: site, DATA_DIR: path.join(site, 'data'), SITE_URL: 'https://example.test' }, { dataDir: path.join(site, 'data') });
  admin = client(srv.base); await admin.login(); anon = client(srv.base);
  await until(async () => (await json(anon, '/search.json?q=level')).total > 1000);
});
after(() => srv && srv.stop());

test('/search.json: grouped by kind, with the words to mark, the lookups first; a site module\'s kinds and names', async () => {
  const r = await json(anon, '/search.json?q=lantern&lang=en');
  assert.equal(r.status, 200);
  assert.match(r.timing, /^search;dur=\d/);
  assert.ok(r.groups.length >= 1 && r.groups.some((g) => g.kind === 'level' && g.label === 'Levels'));
  const first = r.groups[0].items[0];
  assert.ok(first.url && first.title && Array.isArray(first.tm) && typeof first.s === 'string');
  assert.ok(first.tm.length || first.sm.length, 'marks');
  assert.match(r.more, /^\/search\?q=lantern/);
  const t = await json(anon, '/search.json?q=%2342');
  assert.deepEqual(t.goto.map((x) => x.url), ['/levels/42']);
  const mug = await json(anon, '/search.json?q=mug');
  assert.ok(mug.groups.some((g) => g.kind === 'product' && g.items.some((x) => x.url === '/product/network-h-mug' && x.meta)), 'the shop\'s products, with their price');
  const typo = await json(anon, '/search.json?q=lanterm');
  assert.ok(typo.total > 0, 'a typo');
});

test('/search.json is fast on 2000 documents (server time per search)', async (t) => {
  const qs = ['l', 'le', 'lev', 'level', 'level 1', 'level 12', 'lan', 'lantern', 'harb', 'harbor mead', 'copp', 'falcon', 'glacir', 'orchard', 'canyon thi', 'be', 'marble saf', 'tundra', 'lagoon q', 'juniper', 'river stone', 'emb', 'willow', 'quartz', 'saffron'];
  const server = [], wall = [];
  for (let round = 0; round < 2; round++) {
    for (const q of qs) {
      const t0 = Date.now();
      const r = await json(anon, `/search.json?q=${encodeURIComponent(q + (round ? ' ' : ''))}&lang=en`);
      wall.push(Date.now() - t0);
      server.push(parseFloat(/dur=([\d.]+)/.exec(r.timing)[1]));
      assert.equal(r.status, 200);
    }
  }
  server.sort((a, b) => a - b); wall.sort((a, b) => a - b);
  const median = server[server.length >> 1], p95 = server[Math.floor(server.length * 0.95)];
  assert.ok(median < 20, `median server time ${median} ms`);
  assert.ok(p95 < 80, `p95 server time ${p95} ms`);
  t.diagnostic(`server median ${median} ms, p95 ${p95} ms; round trip median ${wall[wall.length >> 1]} ms`);
});

test('the /search page: server-rendered, a filter per kind, pages, noindex, no admin links; a lookup goes straight there', async () => {
  const r = await follow(anon, '/search?q=level');
  assert.equal(r.status, 200);
  assert.match(r.text, /<meta name="robots" content="noindex">/);
  assert.equal(r.headers.get('x-robots-tag'), 'noindex');
  assert.match(r.text, /class="cms-search-kinds"/);
  assert.match(r.text, /href="\/search\?q=level&amp;kind=note"/);
  assert.match(r.text, /rel="next" href="\/search\?q=level&amp;page=2"/);
  assert.match(r.text, /<mark>Level<\/mark>/);
  assert.doesNotMatch(r.text, /href="\/admin/);
  const p2 = await follow(anon, '/search?q=level&kind=note&page=2');
  assert.match(p2.text, /rel="prev"/); assert.match(p2.text, /aria-current="true">Notes/);
  const hop = await anon.get('/search?q=%2377', { Accept: 'text/html' });
  assert.equal(hop.status, 302); assert.equal(hop.headers.get('location'), '/levels/77');
  const none = await follow(anon, '/search?q=xylophonequartet');
  assert.match(none.text, /Nothing found for/);
});

test('every page has the instant search: its file, its texts, the button opens it', async () => {
  const home = await follow(anon, '/');
  assert.match(home.text, /<script src="\/site-assets\/search\.js\?v=[\w.-]+" defer data-cms-search="\{&quot;lang&quot;:&quot;en&quot;,&quot;page&quot;:&quot;\/search&quot;,&quot;endpoint&quot;:&quot;\/search\.json&quot;/);
  assert.doesNotMatch(home.text, /<script(?![^>]*\bsrc=)(?![^>]*type="application\/(?:ld\+)?json")[^>]*>/, 'no inline script (JSON data such as the shop\'s boot data is fine)');
  const js = home.text.match(/\/site-assets\/search\.js\?v=[\w.-]+/);
  const css = home.text.match(/\/site-assets\/search\.css\?v=[\w.-]+/);
  assert.ok(js && css);
  assert.equal((await anon.get(js[0])).status, 200);
  assert.equal((await anon.get(css[0])).status, 200);
  assert.match(home.text, /class="cart-btn search-btn"[^>]*data-cms-search-open/);
  assert.doesNotMatch(home.text, /href="\/admin/);
});

test('changes are found at once: a new page, a site module\'s new document', async () => {
  const p = await admin.post('/admin/api/pages', { title: 'Zebra crossing rules', slug: 'zebra-crossing' });
  assert.ok(p.status < 300, p.text);
  assert.equal((await json(anon, '/search.json?q=zebra')).total, 0, 'a draft is not found');
  const id = p.json.id || (p.json.page && p.json.page.id);
  const pub = await admin.post(`/admin/api/pages/${id}/publish`, {});
  assert.ok(pub.status < 300, pub.text);
  assert.ok(await until(async () => (await json(anon, '/search.json?q=zebra')).total === 1), 'published: found');
  await anon.get('/demo-add');
  assert.ok(await until(async () => (await json(anon, '/search.json?q=okapi')).total === 1), 'the module said it changed');
});

test('admin: kinds, synonyms and the report (anonymous); the switch turns /search, /search.json and the button off', async () => {
  const scr = await admin.get('/admin/screen/search/', { 'x-hemweb-screen': '1' });
  assert.equal(scr.status, 200);
  assert.match(scr.text, /name="kind_level"/); assert.match(scr.text, /name="kind_product"/);
  const form = (o) => new URLSearchParams(o).toString();
  const save = (o) => admin.req('POST', '/admin/screen/search/', form(o), { 'Content-Type': 'application/x-www-form-urlencoded', 'x-hemweb-screen': '1' });
  let s = await save({ enabled: '1', log: '1', kind_page: '1', kind_product: '1', kind_post: '1', kind_category: '1', kind_note: '1', synonyms: 'zebra, okapi\nstripes = lines' });
  assert.ok(s.status < 400, s.text);
  assert.ok((await json(anon, '/search.json?q=okapi')).groups.some((g) => g.items.some((x) => x.url === '/zebra-crossing')), 'a synonym');
  assert.ok(!(await json(anon, '/search.json?q=level')).groups.some((g) => g.kind === 'level'), 'a kind left out');

  // the report: a search on the page, and one finished in the window
  await follow(anon, '/search?q=xylophonequartet');
  await anon.get('/search.json?q=lantern&log=1');
  const rep = await admin.get('/admin/screen/search/', { 'x-hemweb-screen': '1' });
  assert.match(rep.text, /xylophonequartet/); assert.match(rep.text, /lantern/);
  const Database = require('../src/core/sqlite');
  const dbx = new Database(path.join(site, 'data', 'cms.sqlite'));
  const cols = dbx.prepare('PRAGMA table_info(search_queries)').all().map((c) => c.name);
  dbx.close();
  assert.deepEqual(cols, ['day', 'lang', 'q', 'n', 'hits'], 'no IP address, no browser, no time');

  s = await save({ log: '1', kind_page: '1', kind_level: '1', kind_note: '1', kind_product: '1', kind_post: '1', kind_category: '1' });
  assert.ok(s.status < 400);
  assert.equal((await anon.get('/search.json?q=level')).status, 404, 'switched off: no instant search');
  assert.notEqual((await anon.get('/search?q=level', { Accept: 'text/html' })).status, 200, 'and no results page');
  const home = await follow(anon, '/');
  assert.doesNotMatch(home.text, /search-btn/); assert.doesNotMatch(home.text, /data-cms-search=/);
  await save({ enabled: '1', log: '1', kind_page: '1', kind_level: '1', kind_note: '1', kind_product: '1', kind_post: '1', kind_category: '1' });
  assert.equal((await anon.get('/search.json?q=level')).status, 200);

  // the module switched off
  assert.ok((await admin.put('/admin/api/modules/search', { enabled: false })).status < 300);
  assert.equal((await anon.get('/search.json?q=level')).status, 404);
  assert.notEqual((await anon.get('/search?q=level', { Accept: 'text/html' })).status, 200);
  assert.doesNotMatch((await follow(anon, '/')).text, /data-cms-search=/);
  assert.ok((await admin.put('/admin/api/modules/search', { enabled: true })).status < 300);
  assert.equal((await anon.get('/search.json?q=level')).status, 200);
});

test('languages: each language searches its own pages and documents', async () => {
  const s = await admin.put('/admin/api/settings', { language: 'en', languages: ['en', 'nl'] });
  assert.ok(s.status < 300, s.text);
  const nl = await json(anon, '/search.json?q=level&lang=nl&limit=20');
  const en = await json(anon, '/search.json?q=level&lang=en&limit=20');
  assert.ok(nl.total > en.total, 'nl: the documents for every language and the Dutch ones');
  assert.equal(nl.groups.find((g) => g.kind === 'level').label, 'Niveaus');
  const r = await anon.get('/search?q=level', { Accept: 'text/html' });
  assert.equal(r.status, 302); assert.match(r.headers.get('location'), /^\/(en|nl)\/search\?q=level$/);
  const page = await follow(anon, '/nl/search?q=level');
  assert.match(page.text, /Niveaus/); assert.match(page.text, /resultaten voor/);
  await admin.put('/admin/api/settings', { language: 'en', languages: ['en'] });
});

test('a product with variants (the shop\'s group_key) is one result: its first variant\'s address, its name, its prices', async () => {
  const mk = async (b) => { const r = await admin.post('/admin/api/shop/products', b); assert.equal(r.status, 201, r.text); return r.json.product; };
  const made = [];
  for (const c of ['Black', 'White']) for (const sz of ['S', 'M']) {
    made.push(await mk({ name: `Quokka hoodie – ${c} / ${sz}`, price_cents: sz === 'M' ? 4495 : 3995, category: 'Hoodies', group_key: 'quokka-hoodie', options: `Colour: ${c}, Size: ${sz}` }));
  }
  const r = await until(async () => { const x = await json(anon, '/search.json?q=quokka%20hoodie'); return x.total ? x : null; });
  const items = r.groups.filter((g) => g.kind === 'product').flatMap((g) => g.items);
  assert.equal(items.length, 1, 'one result for the four variants');
  assert.equal(items[0].url, '/product/' + made[0].slug);
  assert.equal(items[0].title, 'Quokka hoodie');
  assert.match(items[0].meta, /39,95.*44,95/);
  const w = await json(anon, '/search.json?q=quokka%20white');
  assert.equal(w.groups.filter((g) => g.kind === 'product').flatMap((g) => g.items).length, 1, 'found by its options too');
});
