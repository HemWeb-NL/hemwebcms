'use strict';
// Reviews and social media posts on the website (module social, features reviews.js and feeds.js): fetched from
// made-up platforms through "Refresh now", kept when a platform stops returning them, hidden and pinned across
// refreshes, reviews added by hand, and the blocks "Reviews" and "Social media posts" on a published page.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, client } = require('./helpers');

const DATA = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hemweb-social-display-')), 'data.json');
const put = (o) => fs.writeFileSync(DATA, JSON.stringify(o));
const LONG = 'Really good. '.repeat(40).trim();
const review = (id, author, rating, text, date, extra = {}) => ({ id, author, rating, text, date, avatar: `https://img.invalid/${id || author.replace(/\W/g, '')}.jpg`, url: `https://example.org/r/${id || 'x'}`, ...extra });
const V1 = {
  // like Google Places: no ids, the latest 5, its own totals over all its reviews
  placely: { rating: 4.7, total: 37, reviews: [
    review('', 'Anna Bakker', 5, 'Fast and friendly.', '2026-11-20T10:00:00Z'),
    review('', 'Bram Smit', 4, LONG, '2026-11-18T10:00:00Z'),
    review('', 'Cees Jong', 2, 'Took too long.', '2026-11-15T10:00:00Z', { reply: 'Sorry, we will do better.' }),
    review('', 'Dirk <b>Hacker</b>', 5, '<script>alert(1)</script> nice', '2026-11-10T10:00:00Z'),
    review('', 'Eva Visser', 5, '', '2026-11-05T10:00:00Z'),
  ] },
  revbook: { reviews: [review('rb1', 'Frank Meijer', null, 'I recommend them.', '2026-10-01T10:00:00Z'), review('rb2', 'Gina Mol', 3, 'Okay.', '2026-09-01T10:00:00Z')],
    feed: [
      { id: 'p1', text: 'New website live!', url: 'https://revbook.example/p1', image: 'https://img.invalid/p1.jpg', date: '2026-12-01T09:00:00Z', likes: 12, comments: 3 },
      { id: 'p2', text: 'A post to hide', url: 'https://revbook.example/p2', image: 'https://img.invalid/p2.jpg', date: '2026-11-30T09:00:00Z', likes: 1, comments: 0 },
      { id: 'p3', text: 'Text only <i>post</i>', url: 'https://revbook.example/p3', date: '2026-11-29T09:00:00Z' },
    ] },
  picgram: { feed: [{ id: 'g1', text: '', url: 'https://picgram.example/g1', image: 'https://img.invalid/g1.jpg', video: 'https://video.invalid/g1.mp4', date: '2026-12-02T09:00:00Z', likes: 40, comments: 5 }] },
};

let srv, admin;
before(async () => {
  put(V1);
  srv = await startServer({ HEMWEB_SOCIAL_CONNECTORS: path.join(__dirname, 'fixtures', 'social', 'display', 'connectors.js'), HEMWEB_SOCIAL_DISPLAY_DATA: DATA });
  admin = client(srv.base); await admin.login();
});
after(() => srv.stop());

const screen = (c, p, opts = {}) => c.req(opts.method || 'GET', '/admin/screen/social' + p, opts.body, { 'X-Hemweb-Screen': '1', Accept: 'text/html', ...(opts.body !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) });
const post = (p, o = {}) => screen(admin, p, { method: 'POST', body: new URLSearchParams(o).toString() });
const loc = (r) => decodeURIComponent(String(r.headers.get('location') || '').replace(/\+/g, ' '));
// the database id of a review or post in an admin list, by a text in it
async function idOf(list, text) {
  const html = (await screen(admin, list)).text;
  const i = html.indexOf(text);
  assert.ok(i >= 0, `${text} is listed`);
  return /\/(\d+)\/toggle"/.exec(html.slice(i))[1];
}
async function publish(blocks) {
  const pg = (await admin.post('/admin/api/pages', { title: 'Reviews test ' + Math.random().toString(36).slice(2, 7) })).json.page;
  const cur = (await admin.get('/admin/api/pages/' + pg.id)).json.page;
  const r = await admin.put(`/admin/api/pages/${pg.id}/draft`, { rev: cur.draft_rev, blocks });
  assert.equal(r.status, 200, r.text);
  assert.equal((await admin.post(`/admin/api/pages/${pg.id}/publish`)).status, 200);
  const html = (await client(srv.base).get(pg.path)).text;
  return Object.assign(html.slice(html.indexOf('<main'), html.lastIndexOf('</main>')), { path: pg.path });
}

test('connect the made-up platforms; the tabs and the block types list them', async () => {
  for (const [id, o] of [['placely', { key: 'k1', place_id: 'ChIJtestPlace123' }], ['revbook', { key: 'k2' }], ['picgram', { key: 'k3' }]]) {
    assert.equal((await post('/connections/' + id, o)).status, 302);
  }
  const o = await screen(admin, '/');
  assert.match(o.text, /href="\/admin\/screen\/social\/reviews"/);
  assert.match(o.text, /href="\/admin\/screen\/social\/feeds"/);
  const r = await screen(admin, '/reviews');
  assert.equal(r.status, 200, r.text);
  assert.match(r.text, /Refresh now/);
  assert.match(r.text, /No reviews here yet/);
  const types = (await admin.get('/admin/api/block-types')).json.types;
  const rv = types.find((x) => x.type === 'reviews');
  assert.equal(rv.label, 'Reviews'); assert.equal(rv.icon, 'star'); assert.equal(rv.group, 'Content');
  // the real platforms (Google, Facebook, …) are listed too; the made-up ones and "Added by hand" must be there, in this order
  const mine = (opts) => opts.filter(([id]) => ['placely', 'revbook', 'picgram', 'manual'].includes(id));
  assert.deepEqual(mine(rv.fields.find((f) => f.name === 'sources').options), [['placely', 'Placely'], ['revbook', 'Revbook'], ['manual', 'Added by hand']]);
  assert.ok(rv.fields.some((f) => f.name === 'layout') && rv.fields.some((f) => f.name === 'cols'), 'the layout fields of a row of items');
  const fd = types.find((x) => x.type === 'social-feed');
  assert.equal(fd.label, 'Social media posts'); assert.equal(fd.icon, 'grid');
  assert.deepEqual(mine(fd.fields.find((f) => f.name === 'platforms').options), [['revbook', 'Revbook'], ['picgram', 'Picgram']]);
  assert.ok(fd.fields.find((f) => f.name === 'layout').options.some(([v]) => v === 'masonry'));
  // a visitor gets no admin screen
  assert.equal((await client(srv.base).req('GET', '/admin/screen/social/reviews', undefined, { 'X-Hemweb-Screen': '1' })).status, 401);
});

test('Refresh now: reviews fetched; hidden and pinned kept; reviews a platform stops returning are kept', async () => {
  let r = await post('/reviews/refresh');
  assert.equal(r.status, 302);
  assert.match(loc(r), /ok=Fetched 7 reviews from 2 platforms; 7 new\./);
  let s = (await screen(admin, '/reviews')).text;
  for (const a of ['Anna Bakker', 'Bram Smit', 'Frank Meijer', 'Gina Mol']) assert.ok(s.includes(a), a);
  assert.match(s, /Dirk &lt;b&gt;Hacker&lt;\/b&gt;/, 'escaped in the admin');
  assert.doesNotMatch(s, /<script>alert/);
  assert.match(s, /Placely: 37 reviews in total/);
  assert.match(s, /5 reviews kept here/);
  assert.match(s, /aria-label="Rated 4 out of 5"/);
  // the same again: nothing new
  r = await post('/reviews/refresh');
  assert.match(loc(r), /Fetched 7 reviews from 2 platforms; 0 new\./);

  // hide one, pin another
  r = await post(`/reviews/${await idOf('/reviews', 'Cees Jong')}/toggle`, { what: 'hidden', back: '?source=placely' });
  assert.equal(r.status, 302);
  assert.match(String(r.headers.get('location')), /\/reviews\?source=placely$/, 'back to the same filter');
  await post(`/reviews/${await idOf('/reviews', 'Gina Mol')}/toggle`, { what: 'pinned' });

  // Placely now gives 5 other reviews (and changed one it still has): the old ones stay, the flags too
  put({ ...V1, placely: { rating: 4.6, total: 39, reviews: [
    review('', 'Henk Bos', 5, 'Great again.', '2026-12-05T10:00:00Z'), review('', 'Ilse Kok', 4, 'Good.', '2026-12-04T10:00:00Z'),
    review('', 'Joost Dam', 5, 'Superb.', '2026-12-03T10:00:00Z'), review('', 'Karin Post', 1, 'Bad.', '2026-12-02T10:00:00Z'),
    review('', 'Cees Jong', 2, 'Took too long.', '2026-11-15T10:00:00Z', { reply: 'Sorry, we will do better. Fixed now.' }),
  ] }, revbook: { ...V1.revbook, reviews: [{ ...V1.revbook.reviews[1], text: 'Okay, changed.' }] } });
  r = await post('/reviews/refresh');
  assert.match(loc(r), /Fetched 6 reviews from 2 platforms; 4 new\./);
  s = (await screen(admin, '/reviews?source=placely')).text;
  assert.match(s, /9 reviews kept here/);
  for (const a of ['Anna Bakker', 'Bram Smit', 'Henk Bos', 'Karin Post']) assert.ok(s.includes(a), a);
  assert.match(s, /Fixed now/, 'a changed review is updated');
  s = (await screen(admin, '/reviews?show=yes')).text;
  assert.ok(s.includes('Cees Jong') && !s.includes('Anna Bakker'), 'still hidden after the refresh');
  s = (await screen(admin, '/reviews?show=pinned')).text;
  assert.ok(s.includes('Okay, changed.') && !s.includes('Anna Bakker'), 'still pinned, with the new text');
  s = (await screen(admin, '/reviews?source=revbook')).text;
  assert.ok(s.includes('Frank Meijer'), 'kept although Revbook no longer returns it');
  s = (await screen(admin, '/reviews?stars=5')).text;
  assert.ok(s.includes('Anna Bakker') && !s.includes('Bram Smit'), 'filter by stars');

  // a platform that fails: its message is kept and shown, the others still refresh
  put({ ...V1, placely: { fail: 'Placely: the key is not valid' } });
  r = await post('/reviews/refresh');
  assert.match(loc(r), /error=Fetched 2 reviews from 2 platforms; 0 new\. Placely: Placely: the key is not valid/);
  assert.match((await screen(admin, '/reviews')).text, /the key is not valid/);
  put(V1);
  await post('/reviews/refresh');
});

test('reviews added by hand: add, change, delete; the name is required', async () => {
  let r = await post('/reviews/new', { author: '', rating: '5', text: 'x', date: '2026-11-01' });
  assert.equal(r.status, 400);
  assert.match(r.text, /Fill in the name of the reviewer/);
  r = await post('/reviews/new', { author: 'Jan de Vries', rating: '5', text: 'Top service, by letter.', date: '2026-11-01' });
  assert.match(loc(r), /The review is added/);
  r = await post('/reviews/new', { author: 'To Delete', rating: '', text: 'Gone soon.', date: '2026-10-01' });
  const id = await idOf('/reviews?source=manual', 'Jan de Vries');
  const edit = await screen(admin, `/reviews/${id}/edit`);
  assert.match(edit.text, /value="Jan de Vries"/);
  assert.match(edit.text, /value="2026-11-01"/);
  r = await post(`/reviews/${id}/edit`, { author: 'Jan de Vries', rating: '4', text: 'Top service, by letter. Changed.', date: '2026-11-02' });
  assert.match(loc(r), /Saved/);
  const del = await idOf('/reviews?source=manual', 'To Delete');
  r = await post(`/reviews/${del}/delete`, {});
  assert.match(loc(r), /The review is deleted/);
  const s = (await screen(admin, '/reviews?source=manual')).text;
  assert.ok(s.includes('Changed.') && !s.includes('To Delete'));
  // a fetched review cannot be changed or deleted by hand (only hidden)
  const anna = await idOf('/reviews', 'Anna Bakker');
  assert.equal((await screen(admin, `/reviews/${anna}/edit`)).status, 404);
  assert.match(loc(await post(`/reviews/${anna}/delete`, {})), /error=Only reviews added by hand/);
});

test('feeds: Refresh now, hide a post', async () => {
  let r = await post('/feeds/refresh');
  assert.match(loc(r), /ok=Fetched 4 posts from 2 platforms; 4 new\./);
  r = await post(`/feeds/${await idOf('/feeds', 'A post to hide')}/toggle`, {});
  assert.equal(r.status, 302);
  r = await post('/feeds/refresh');
  assert.match(loc(r), /0 new/);
  const s = (await screen(admin, '/feeds?show=yes')).text;
  assert.ok(s.includes('A post to hide') && !s.includes('New website live'), 'still hidden after the refresh');
  assert.doesNotMatch((await screen(admin, '/feeds')).text, /src="https:/, 'pictures through this site in the admin too');
});

test('the blocks on a published page: stars, average, buttons, cached pictures, no review markup', async () => {
  // the Page of the made-up Facebook-like platform, for its "Write a review" button
  assert.equal((await admin.put('/admin/api/module-settings/social/profiles', { facebook: 'hemwebnl', instagram: '@hemweb' })).status, 200);
  const html = String(await publish([
    { type: 'reviews', data: { title: 'What customers say', sources: [], min_rating: '0', with_text: false, pinned_first: true, limit: 20, show: ['summary', 'avatar', 'date', 'source', 'reply'], button: true, layout: 'grid', cols: '3' } },
    { type: 'reviews', data: { title: 'Only Placely', sources: ['placely'], min_rating: '5', with_text: true, limit: 6, button: true, button_text: 'Review us', layout: 'carousel' } },
    { type: 'reviews', data: { title: 'Own button', sources: ['manual'], min_rating: '0', limit: 6, button: true, button_text: 'Tell us', button_url: 'https://example.org/feedback', show: ['summary'] } },
    { type: 'social-feed', data: { title: 'Latest posts', platforms: [], limit: 10, show: ['text', 'date', 'likes', 'platform'], follow: true, layout: 'masonry', cols: '3' } },
    { type: 'social-feed', data: { title: 'Nothing here', platforms: ['nope'], limit: 10 } },
  ]));
  const secs = html.split('<section').slice(1);
  const all = secs.find((x) => x.includes('What customers say'));
  const only = secs.find((x) => x.includes('Only Placely'));
  const own = secs.find((x) => x.includes('Own button'));
  const feed = secs.find((x) => x.includes('Latest posts'));
  assert.ok(all && only && own && feed);
  assert.ok(!html.includes('Nothing here'), 'a block without posts shows nothing to visitors');
  assert.match(html, /<link rel="stylesheet" href="\/site-assets\/social-blocks\.css\?v=/);
  assert.equal((await client(srv.base).get('/site-assets/social-blocks.css')).status, 200);

  // stars, accessible
  assert.match(all, /class="hw-stars" role="img" aria-label="Rated 5 out of 5"/);
  assert.match(all, /class="hw-stars__fg" style="width:100%"/);
  assert.match(all, /aria-label="Rated 4 out of 5"/);
  // the average over all sources, and per source
  assert.match(all, /class="hw-revsum__num" aria-hidden="true">\d\.\d</);
  assert.match(all, /aria-label="Average rating: \d\.\d out of 5"/);
  assert.match(all, /\d\.\d out of 5 · \d+ reviews</);
  assert.match(all, /<ul class="hw-revsum__by">/);
  // one platform: its own totals (all its reviews, not only those it handed out)
  assert.match(only, /4\.7 out of 5 · 37 reviews on Placely/);
  assert.match(only, /class="hw-carousel"/);
  assert.match(only, /href="https:\/\/search\.google\.com\/local\/writereview\?placeid=ChIJtestPlace123" target="_blank" rel="noopener nofollow">Review us</);
  assert.doesNotMatch(only, /Bram Smit|Cees Jong|Eva Visser/, 'only 5 stars with a text');
  assert.match(all, /href="https:\/\/www\.facebook\.com\/hemwebnl\/reviews"[^>]*>Write a review on Revbook/);
  assert.match(all, /Write a review on Placely/);
  assert.match(own, /href="https:\/\/example\.org\/feedback"[^>]*>Tell us</);
  assert.doesNotMatch(own, /Write a review on/);
  assert.match(own, /4\.0 out of 5 · 1 review</);

  // hidden left out, pinned first, escaped, long texts clamp with "Read more", replies
  assert.ok(!all.includes('Cees Jong'), 'hidden');
  assert.ok(all.indexOf('Gina Mol') < all.indexOf('Anna Bakker'), 'pinned first');
  assert.ok(all.indexOf('Henk Bos') < all.indexOf('Anna Bakker'), 'newest first');
  assert.match(all, /Dirk &lt;b&gt;Hacker&lt;\/b&gt;/);
  assert.match(all, /&lt;script&gt;alert\(1\)&lt;\/script&gt; nice/);
  assert.doesNotMatch(html, /<script>alert|<b>Hacker|<i>post<\/i>/);
  assert.match(all, /<input type="checkbox" class="hw-more__t hw-sr" id="hwr-[\w-]+"><p class="hw-rev__text hw-clamp">Really good\./);
  assert.match(all, /<label class="hw-more" for="hwr-[\w-]+"><span class="hw-more__open">Read more<\/span><span class="hw-more__close">Show less<\/span><\/label>/);
  assert.match(all, /Frank Meijer/, 'no stars: shown with “Any”');
  assert.match(all, /class="hw-rev__avatar hw-rev__avatar--txt"|class="hw-rev__avatar"/);
  // pictures only from this site; no review markup for the site's own business
  const hash = (u) => require('crypto').createHash('sha256').update(u).digest('hex').slice(0, 32);
  assert.ok(all.includes(`src="/social-img/${hash('https://img.invalid/rb2.jpg')}"`), 'avatar through the media cache');
  for (const m of html.matchAll(/\bsrc="([^"]+)"/g)) assert.ok(!/^https?:/.test(m[1]), `no picture from elsewhere: ${m[1]}`);
  assert.doesNotMatch(html, /AggregateRating|schema\.org\/Review|"@type":\s*"Review"|itemprop=/);

  // the posts: newest first, a link to each post in a new tab, the picture from this site, likes, video, platform
  assert.match(feed, /class="hw-feed hw-feed--masonry" style="--cols:3"/);
  assert.ok(!feed.includes('A post to hide'), 'hidden post left out');
  assert.ok(feed.indexOf('picgram.example/g1') < feed.indexOf('revbook.example/p1'), 'newest first');
  assert.match(feed, /<a class="hw-post__link" href="https:\/\/revbook\.example\/p1" target="_blank" rel="noopener nofollow">/);
  assert.ok(feed.includes(`src="/social-img/${hash('https://img.invalid/p1.jpg')}"`));
  assert.match(feed, /aria-label="Likes: 12"/);
  assert.match(feed, /aria-label="Comments: 3"/);
  assert.match(feed, /class="hw-post__play" role="img" aria-label="Video"/);
  assert.match(feed, /alt="Post on Picgram"/, 'a photo without text says what it is');
  assert.match(feed, /Text only &lt;i&gt;post&lt;\/i&gt;/);
  assert.match(feed, /<time datetime="2026-12-01T09:00:00.000Z">/);
  assert.match(feed, /class="hw-src" style="--b:#FF0069;--f:#fff" role="img" aria-label="On Picgram"/);
  assert.match(feed, /href="https:\/\/www\.instagram\.com\/hemweb\/"[^>]*>.*Follow us on Picgram/);
});

test('in the editor: a placeholder when there is nothing to show; visitors get nothing', async () => {
  const page = await publish([
    { type: 'reviews', data: { title: 'No reviews', sources: ['nope'] } },
    { type: 'social-feed', data: { title: 'No posts', platforms: ['nope'] } },
  ]);
  assert.ok(!String(page).includes('No reviews') && !String(page).includes('No posts'));
  const ed = (await admin.get(page.path + '?cms_edit=1')).text;
  assert.match(ed, /class="cms-ph">No reviews to show yet\./);
  assert.match(ed, /class="cms-ph">No posts to show yet\./);
  assert.match(ed, /<h2 class="sec-title" data-cms-field="title" data-cms-kind="text">No reviews<\/h2>/);
  const reviews = require('../src/modules/social/features/reviews');
  const feeds = require('../src/modules/social/features/feeds');
  assert.deepEqual([reviews.id, reviews.order, feeds.id, feeds.order], ['reviews', 20, 'feeds', 40]);
  assert.ok([...reviews.migrations, ...feeds.migrations].every((m) => m.version === '1.16.0' && m.order >= 220));
});

test('Dutch for every text the features show (src/i18n/nl.json)', () => {
  const nl = (() => { const j = require('../src/i18n/nl.json'); return { ...j.content, ...j.ui }; })();
  const src = ['reviews.js', 'feeds.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'modules', 'social', 'features', f), 'utf8')).join('\n');
  // every text a visitor sees goes through t('…'); each has Dutch with the same {}
  const used = [...src.matchAll(/\bt\('((?:[^'\\]|\\.)+)'/g)].map((m) => m[1].replace(/\\'/g, "'"));
  assert.ok(used.length > 20, 'texts found');
  for (const s of used) {
    assert.ok(nl[s], `Dutch for “${s}”`);
    assert.equal((nl[s].match(/\{\}/g) || []).length, (s.match(/\{\}/g) || []).length, s);
  }
  // labels of the blocks and texts of the admin screens
  for (const s of ['Reviews', 'Social media posts', 'Feeds', 'Refresh now', 'Add a review', 'Minimum stars', 'Reviews from', 'Posts from', 'Only reviews with a text',
    'Pinned reviews first', 'Button text', 'Button address', 'Hide', 'Show', 'Pin', 'Unpin', 'Added by hand', 'Fetched {} reviews from {} platforms; {} new.',
    'Columns (photos keep their own height)', 'The average and the number of reviews', 'Name of the reviewer', '{} reviews kept here']) assert.ok(nl[s], `Dutch for “${s}”`);
  assert.equal(nl['Write a review on {}'], 'Schrijf een review op {}');
  for (const [en, v] of Object.entries(nl)) {
    assert.equal(typeof v, 'string'); assert.ok(v.trim(), en);
    assert.equal((v.match(/\{\}/g) || []).length, (en.match(/\{\}/g) || []).length, en);
  }
});
