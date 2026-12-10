'use strict';
// The Facebook and Instagram connectors (social module, Meta's Graph API) against a local mock of the Graph API:
// the keys checked with an app token, Facebook Login (code → short-lived → long-lived user token), choosing a Page or
// Instagram account, appsecret_proof on every call, and reviews / feed / publish as the other parts of the module use them.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { startServer, client } = require('./helpers');
const mockGraph = require('./fixtures/social/meta/graph-mock');
const { APP, TOKENS } = mockGraph;

// the connectors in this process too (capabilities are called by the other parts of the module): an own data folder
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hemweb-meta-'));
process.env.DATA_DIR = process.env.DATA_DIR || tmp;
process.env.HEMWEB_UPLOAD_DIR = process.env.HEMWEB_UPLOAD_DIR || path.join(tmp, 'uploads');
const meta = require('../src/modules/social/meta');
const facebook = require('../src/modules/social/connectors/facebook');
const instagram = require('../src/modules/social/connectors/instagram');
const { http } = require('../src/modules/social/connect');

let srv, admin, mock;
before(async () => {
  mock = await mockGraph.start();
  Object.assign(process.env, { HEMWEB_SOCIAL_META_GRAPH: mock.graph, HEMWEB_SOCIAL_META_DIALOG: mock.dialog, HEMWEB_SOCIAL_META_POLL_MS: '5' });
  srv = await startServer({ HEMWEB_SOCIAL_META_GRAPH: mock.graph, HEMWEB_SOCIAL_META_DIALOG: mock.dialog, HEMWEB_SOCIAL_META_POLL_MS: '5' });
  admin = client(srv.base); await admin.login();
});
after(async () => { await srv.stop(); await mock.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const screen = (c, p, opts = {}) => c.req(opts.method || 'GET', '/admin/screen/social' + p, opts.body, { 'X-Hemweb-Screen': '1', Accept: 'text/html', ...(opts.body !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) });
const form = (o) => new URLSearchParams(o).toString();
const loc = (r) => decodeURIComponent(String(r.headers.get('location') || '').replace(/\+/g, ' '));
const since = (n) => mock.calls.slice(n);
// a connection as connect.use() gives it to a capability
const conn = (def, account, tokens = { access_token: TOKENS.long }) => ({ id: def.id, def, creds: { app_id: APP.id, app_secret: APP.secret }, tokens, account, settings: {}, http, saveTokens() {} });
const pageA = { id: 'pageA', name: 'Bierbaas Delft', extra: { token: TOKENS.pageA } };
const igAcc = { id: 'ig1', name: '@bierbaas (Bierbaas Delft)', extra: { token: TOKENS.pageA, page_id: 'pageA', username: 'bierbaas' } };

test('the Graph API version sits in one constant, the addresses come from the environment when used', () => {
  assert.match(meta.VERSION, /^v\d+\.0$/);
  assert.equal(meta.graphBase(), mock.graph);
  const keep = process.env.HEMWEB_SOCIAL_META_GRAPH;
  delete process.env.HEMWEB_SOCIAL_META_GRAPH;
  try {
    assert.equal(meta.graphBase(), `https://graph.facebook.com/${meta.VERSION}`);
    process.env.HEMWEB_SOCIAL_META_VERSION = 'v99.0';
    assert.equal(meta.graphBase(), 'https://graph.facebook.com/v99.0');
    assert.equal(meta.dialogBase(), mock.dialog);
  } finally { process.env.HEMWEB_SOCIAL_META_GRAPH = keep; delete process.env.HEMWEB_SOCIAL_META_VERSION; }
  // appsecret_proof: HMAC-SHA256 of the token with the app secret
  assert.equal(meta.proof('abc', 's3cret'), crypto.createHmac('sha256', 's3cret').update('abc').digest('hex'));
  assert.equal(facebook.id, 'facebook'); assert.equal(facebook.brand, 'facebook');
  assert.deepEqual(facebook.limits, { text: 63206, images: 10, link: true });
  assert.equal(instagram.id, 'instagram'); assert.equal(instagram.brand, 'instagram');
  assert.deepEqual(instagram.limits, { text: 2200, images: 10, needsImage: true, link: false });
  for (const d of [facebook, instagram]) {
    assert.ok(d.fields.find((f) => f.name === 'app_secret').secret, 'the app secret is a secret field');
    assert.ok(!d.fields.find((f) => f.name === 'app_id').secret);
    assert.match(d.help, /developers\.facebook\.com/);
    assert.match(d.help, /App Review/);
    assert.match(d.help, /Business Verification/);
  }
  assert.match(instagram.help, /professional account \(Business or Creator\)/);
  assert.match(instagram.help, /Instagram Login/, 'the other way (Instagram Login) is described');
});

test('Facebook in the admin: keys checked, Facebook Login, long-lived token, a Page chosen and tested', async () => {
  // the platforms are listed
  const list = await screen(admin, '/connections');
  assert.match(list.text, /Facebook/);
  assert.match(list.text, /Instagram/);

  // wrong keys: the test says so (an app token cannot be made)
  let r = await screen(admin, '/connections/facebook', { method: 'POST', body: form({ app_id: APP.id, app_secret: 'wrong-secret' }) });
  assert.equal(r.status, 302);
  r = await screen(admin, '/connections/facebook/test', { method: 'POST', body: '' });
  assert.match(loc(r), /App ID or App secret is not right \(Error validating client secret\.\)/);
  // the right keys
  await screen(admin, '/connections/facebook', { method: 'POST', body: form({ app_id: APP.id, app_secret: APP.secret, config_id: '' }) });
  r = await screen(admin, '/connections/facebook/test', { method: 'POST', body: '' });
  assert.match(loc(r), /The keys of the app "HemWeb Social" work/);
  const page = await screen(admin, '/connections/facebook');
  assert.doesNotMatch(page.text, new RegExp(APP.secret));
  assert.match(page.text, /\/admin\/screen\/social\/callback\/facebook/);
  assert.match(page.text, /Connect with Facebook/);
  assert.match(page.text, /pages_read_user_content/, 'the help names the permissions');

  // Facebook Login: the dialog of the current version with the permissions by name
  r = await admin.get('/admin/screen/social/connect/facebook');
  assert.equal(r.status, 302);
  const to = new URL(r.headers.get('location'));
  assert.equal(to.origin + to.pathname, mock.dialog);
  assert.equal(to.searchParams.get('client_id'), APP.id);
  assert.equal(to.searchParams.get('response_type'), 'code');
  assert.deepEqual(to.searchParams.get('scope').split(','), ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_read_user_content']);
  assert.match(to.searchParams.get('redirect_uri'), /\/admin\/screen\/social\/callback\/facebook$/);
  assert.ok(!to.searchParams.get('config_id'));
  assert.ok(!r.headers.get('location').includes(APP.secret), 'the secret never goes to the browser');

  const n = mock.calls.length;
  r = await screen(admin, `/callback/facebook?code=good-code&state=${to.searchParams.get('state')}`);
  assert.match(loc(r), /Connected with Facebook/);
  // code → short-lived token → long-lived token, then the Pages with the long-lived one (both pages of results)
  const c = since(n);
  const ex = c.filter((x) => x.path === '/oauth/access_token');
  assert.equal(ex[0].query.code, 'good-code');
  assert.equal(ex[0].query.redirect_uri, to.searchParams.get('redirect_uri'));
  assert.equal(ex[1].query.grant_type, 'fb_exchange_token');
  assert.equal(ex[1].query.fb_exchange_token, TOKENS.short);
  const acc = c.filter((x) => x.path === '/me/accounts');
  assert.equal(acc.length, 2, 'the second page of Pages is read');
  assert.equal(acc[0].token, TOKENS.long);
  assert.equal(acc[1].query.after, 'cursor-2');
  assert.ok(acc.every((x) => x.proofOk && x.query.appsecret_proof), 'appsecret_proof on Graph calls');

  // two Pages: choose one
  let p = await screen(admin, '/connections/facebook');
  assert.match(p.text, /Choose a page/);
  assert.match(p.text, /Facebook Page to use/);
  assert.match(p.text, /<option value="pageA">Bierbaas Delft<\/option>/);
  assert.match(p.text, /<option value="pageB">HemWeb<\/option>/);
  r = await screen(admin, '/account/facebook', { method: 'POST', body: form({ account: 'pageA' }) });
  assert.match(loc(r), /using Bierbaas Delft/);
  p = await screen(admin, '/connections/facebook');
  assert.match(p.text, /Using <strong>Bierbaas Delft<\/strong>/);
  for (const t of Object.values(TOKENS)) assert.ok(!p.text.includes(t), 'no token in the page');
  // the database keeps the Page token encrypted
  for (const f of fs.readdirSync(srv.dataDir).filter((x) => /\.(sqlite|db)(-wal)?$/.test(x))) assert.ok(!fs.readFileSync(path.join(srv.dataDir, f)).includes(TOKENS.pageA), f);

  // the test runs on the Page's own token, and says which permission was not granted
  const m = mock.calls.length;
  r = await screen(admin, '/connections/facebook/test', { method: 'POST', body: '' });
  assert.match(loc(r), /Facebook answers for the Page Bierbaas Delft\. Not allowed \(yet\): pages_read_user_content$/);
  const pc = since(m).find((x) => x.path === '/pageA');
  assert.equal(pc.token, TOKENS.pageA);
  assert.ok(pc.proofOk);
  assert.ok(mock.calls.every((x) => x.proofOk), 'every call carried the right appsecret_proof');
  assert.ok(mock.calls.every((x) => !x.query.access_token), 'tokens only in the Authorization header');

  // with a Facebook Login for Business configuration: config_id instead of scope
  await screen(admin, '/connections/facebook', { method: 'POST', body: form({ app_id: APP.id, config_id: '987654321' }) });
  r = await admin.get('/admin/screen/social/connect/facebook');
  const to2 = new URL(r.headers.get('location'));
  assert.equal(to2.searchParams.get('config_id'), '987654321');
  assert.equal(to2.searchParams.get('override_default_response_type'), 'true');
  assert.equal(to2.searchParams.get('scope'), null);
  // a refused sign-in comes back with Meta's reason
  r = await screen(admin, `/callback/facebook?error=access_denied&error_description=Permissions+error&state=${to2.searchParams.get('state')}`);
  assert.match(loc(r), /Facebook: Permissions error/);
});

test('Instagram in the admin: the account linked to a Page is found and used at once', async () => {
  await screen(admin, '/connections/instagram', { method: 'POST', body: form({ app_id: APP.id, app_secret: APP.secret }) });
  let r = await screen(admin, '/connections/instagram/test', { method: 'POST', body: '' });
  assert.match(loc(r), /The keys of the app "HemWeb Social" work\. Now connect with Instagram\./);
  r = await admin.get('/admin/screen/social/connect/instagram');
  const to = new URL(r.headers.get('location'));
  assert.deepEqual(to.searchParams.get('scope').split(','), ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement', 'business_management']);
  assert.match(to.searchParams.get('redirect_uri'), /\/callback\/instagram$/);
  r = await screen(admin, `/callback/instagram?code=good-code&state=${to.searchParams.get('state')}`);
  assert.match(loc(r), /Connected with Instagram/);
  // one of the two Pages has an Instagram account: chosen without asking
  const p = await screen(admin, '/connections/instagram');
  assert.match(p.text, /Using <strong>@bierbaas \(Bierbaas Delft\)<\/strong>/);
  assert.ok(!p.text.includes(TOKENS.pageA));
  r = await screen(admin, '/connections/instagram/test', { method: 'POST', body: '' });
  assert.match(loc(r), /Instagram answers for @bierbaas\./);
  const st = await screen(admin, '/connections');
  assert.match(st.text, /posts on the site · posting/);
});

test('Facebook reviews: ratings and recommendations as stars, anonymous reviewers, the Page\'s reply', async () => {
  mock.state.ratings = 'ok';
  const n = mock.calls.length;
  const list = await facebook.reviews(conn(facebook, pageA));
  const calls = since(n).filter((x) => x.path === '/pageA/ratings');
  assert.equal(calls.length, 2, 'every page of reviews');
  assert.equal(calls[0].token, TOKENS.pageA);
  assert.ok(calls[0].proofOk && calls[0].query.appsecret_proof);
  assert.match(calls[0].query.fields, /recommendation_type/);
  assert.match(calls[0].query.fields, /review_text/);
  assert.equal(list.length, 3, 'a recommendation without text or stars is left out');
  assert.deepEqual(list[0], { id: 'story-1', author: 'Anna de Vries', anonymous: false, avatar: null, rating: 5, recommended: true, text: 'Best beer in Delft!', date: '2026-12-01T10:30:00.000Z', url: 'https://www.facebook.com/pageA/reviews', reply: 'Thank you, Anna!' });
  assert.equal(list[1].rating, 4, 'stars given stay as they are');
  assert.equal(list[1].author, 'A Facebook user');
  assert.equal(list[1].anonymous, true);
  assert.equal(list[1].reply, null);
  assert.equal(list[2].rating, 1, 'not recommended → 1');
  assert.equal(list[2].recommended, false);

  // a Graph API without the replies field: read again without it
  mock.state.ratings = 'nofield';
  assert.equal((await facebook.reviews(conn(facebook, pageA))).length, 3);
  // Meta stopped giving recommendations to apps: a clear message
  mock.state.ratings = 'deprecated';
  await assert.rejects(facebook.reviews(conn(facebook, pageA)), (e) => e.status === 410 && /no longer gives the reviews of a Page/.test(e.message));
  mock.state.ratings = 'ok';
  // no Page chosen
  await assert.rejects(facebook.reviews(conn(facebook, null)), /choose a page again/);
});

test('Facebook feed: the Page\'s posts with picture, video, reactions and comments', async () => {
  const n = mock.calls.length;
  const list = await facebook.feed(conn(facebook, pageA), { limit: 5 });
  const c = since(n).find((x) => x.path === '/pageA/posts');
  assert.equal(c.query.limit, '5');
  assert.match(c.query.fields, /permalink_url/);
  assert.match(c.query.fields, /full_picture/);
  assert.match(c.query.fields, /reactions\.summary\(total_count\)/);
  assert.match(c.query.fields, /comments\.summary\(total_count\)/);
  assert.deepEqual(list[0], { id: 'pageA_1', text: 'New tap list', url: 'https://www.facebook.com/bierbaas/posts/1', image: 'https://scontent.example/p1.jpg', video: null, date: '2026-12-09T18:00:00.000Z', likes: 42, comments: 5 });
  assert.equal(list[1].text, 'Bierbaas Delft updated their cover photo.');
  assert.equal(list[1].url, 'https://www.facebook.com/pageA_2');
  assert.equal(list[1].video, 'https://www.facebook.com/bierbaas/videos/9');
  assert.equal(list[1].likes, 0);
  assert.equal((await facebook.feed(conn(facebook, pageA), { limit: 1 })).length, 1);
});

test('Facebook publish: text and link, one photo, several photos in one post', async () => {
  const c = conn(facebook, pageA);
  let n = mock.calls.length;
  let r = await facebook.publish(c, { text: 'Open tonight', link: 'https://bierbaasdelft.nl/events' });
  let posts = since(n).filter((x) => x.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, '/pageA/feed');
  assert.deepEqual(posts[0].form, { message: 'Open tonight', link: 'https://bierbaasdelft.nl/events' });
  assert.equal(posts[0].token, TOKENS.pageA);
  assert.ok(posts[0].proofOk);
  assert.match(r.id, /^pageA_\d+$/);
  assert.equal(r.url, `https://www.facebook.com/bierbaas/posts/${r.id.slice(6)}`);

  // one photo: /photos with url and caption (the link goes into the text)
  n = mock.calls.length;
  r = await facebook.publish(c, { text: 'New beer', link: 'https://bierbaasdelft.nl/', image: 'https://bierbaasdelft.nl/uploads/beer.jpg' });
  posts = since(n).filter((x) => x.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, '/pageA/photos');
  assert.deepEqual(posts[0].form, { url: 'https://bierbaasdelft.nl/uploads/beer.jpg', caption: 'New beer\n\nhttps://bierbaasdelft.nl/' });
  assert.match(r.id, /^pageA_photo\d+$/, 'the post of the photo');

  // three photos: unpublished photos attached to one post
  n = mock.calls.length;
  r = await facebook.publish(c, { text: 'The terrace', images: ['https://bierbaasdelft.nl/a.jpg', 'https://bierbaasdelft.nl/b.jpg', 'https://bierbaasdelft.nl/c.jpg'] });
  posts = since(n).filter((x) => x.method === 'POST');
  assert.deepEqual(posts.map((x) => x.path), ['/pageA/photos', '/pageA/photos', '/pageA/photos', '/pageA/feed']);
  assert.ok(posts.slice(0, 3).every((x) => x.form.published === 'false'));
  const media = JSON.parse(posts[3].form.attached_media);
  assert.equal(media.length, 3);
  assert.ok(media.every((x) => /^photo\d+$/.test(x.media_fbid)));
  assert.equal(posts[3].form.message, 'The terrace');
  assert.ok(r.url.startsWith('https://www.facebook.com/'));

  // what cannot be posted
  await assert.rejects(facebook.publish(c, {}), (e) => e.status === 400 && /needs text, a link or a picture/.test(e.message));
  await assert.rejects(facebook.publish(c, { text: 'x', image: 'http://insecure.example/a.jpg' }), /full https address/);
  await assert.rejects(facebook.publish(c, { text: 'x', image: '/uploads/a.jpg' }), /full https address/);
  // an expired or withdrawn token: what to do about it
  await assert.rejects(facebook.publish(conn(facebook, { ...pageA, extra: { token: 'expired-token' } }), { text: 'x' }), (e) => e.status === 409 && /no longer valid.*Connect again/.test(e.message));
});

test('Instagram feed: pictures, videos with their thumbnail, likes and comments', async () => {
  const n = mock.calls.length;
  const list = await instagram.feed(conn(instagram, igAcc), { limit: 6 });
  const c = since(n).find((x) => x.path === '/ig1/media');
  assert.equal(c.token, TOKENS.pageA);
  assert.ok(c.proofOk);
  assert.equal(c.query.limit, '6');
  for (const f of ['caption', 'permalink', 'media_url', 'thumbnail_url', 'timestamp', 'like_count', 'comments_count']) assert.match(c.query.fields, new RegExp(f));
  assert.deepEqual(list[0], { id: 'igm1', text: 'Friday!', url: 'https://www.instagram.com/p/AAA/', image: 'https://scontent.example/igm1.jpg', video: null, date: '2026-12-08T20:00:00.000Z', likes: 17, comments: 3 });
  assert.equal(list[1].image, 'https://scontent.example/igm2.jpg');
  assert.equal(list[1].video, 'https://video.example/igm2.mp4');
  assert.equal(list[1].comments, 0);
});

test('Instagram publish: a media container, waiting until it is FINISHED, media_publish; a carousel', async () => {
  const c = conn(instagram, igAcc);
  let n = mock.calls.length;
  let r = await instagram.publish(c, { text: 'Cheers', image: 'https://bierbaasdelft.nl/uploads/beer.jpg', link: 'https://bierbaasdelft.nl/' });
  let calls = since(n);
  const create = calls.find((x) => x.method === 'POST' && x.path === '/ig1/media');
  assert.deepEqual(create.form, { image_url: 'https://bierbaasdelft.nl/uploads/beer.jpg', caption: 'Cheers' });
  const polls = calls.filter((x) => x.method === 'GET' && /^\/cont\d+$/.test(x.path));
  assert.equal(polls.length, 2, 'asked again while IN_PROGRESS');
  assert.equal(polls[0].query.fields, 'status_code,status');
  const pub = calls.find((x) => x.path === '/ig1/media_publish');
  assert.match(pub.form.creation_id, /^cont\d+$/);
  assert.deepEqual(r, { id: 'igm9', url: 'https://www.instagram.com/p/NEW/' });
  assert.ok(calls.every((x) => x.proofOk && x.token === TOKENS.pageA));

  // a carousel: items, then the CAROUSEL container with its children
  n = mock.calls.length;
  r = await instagram.publish(c, { text: 'Our beers', images: ['https://bierbaasdelft.nl/1.jpg', 'https://bierbaasdelft.nl/2.jpg', 'https://bierbaasdelft.nl/3.jpg'] });
  calls = since(n).filter((x) => x.method === 'POST' && x.path === '/ig1/media');
  assert.equal(calls.length, 4);
  assert.ok(calls.slice(0, 3).every((x) => x.form.is_carousel_item === 'true' && !x.form.caption));
  assert.equal(calls[3].form.media_type, 'CAROUSEL');
  assert.equal(calls[3].form.caption, 'Our beers');
  assert.equal(calls[3].form.children.split(',').length, 3);
  assert.equal(r.id, 'igm9');

  // a picture is required; a container that fails says why
  await assert.rejects(instagram.publish(c, { text: 'no picture' }), (e) => e.status === 400 && /needs a picture/.test(e.message));
  mock.state.igStatus = 'ERROR';
  try { await assert.rejects(instagram.publish(c, { image: 'https://bierbaasdelft.nl/x.png' }), /could not use the picture.*JPEG/); }
  finally { mock.state.igStatus = null; }
  // a container that never finishes: the wait is bounded
  mock.state.igStatus = 'IN_PROGRESS';
  try { await assert.rejects(instagram.publish(c, { image: 'https://bierbaasdelft.nl/x.jpg' }), (e) => e.status === 504 && /still processing/.test(e.message)); }
  finally { mock.state.igStatus = null; }
});

test('the Dutch translations cover the texts of both connectors', () => {
  const nl = (() => { const j = require('../src/i18n/nl.json'); return { ...j.content, ...j.ui }; })();
  const texts = [];
  for (const d of [facebook, instagram]) {
    texts.push(d.accountLabel, ...d.help.split(/\n+/));
    for (const f of d.fields) texts.push(f.label, ...(f.hint ? [f.hint] : []));
  }
  for (const t of texts) assert.ok(nl[t], `no Dutch for: ${t}`);
  assert.ok(nl['A Facebook user']);
});
