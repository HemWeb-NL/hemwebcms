'use strict';
// Social media → Posts: the composer (characters per platform, images, platforms that need an image), publishing now
// and at a set time on Telegram, Bluesky, Mastodon, X and LinkedIn (local mocks of their APIs), tries with a pause,
// never posting twice (also not after a restart), and sharing new blog posts automatically.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const sharp = require('sharp');
const { startServer, client } = require('./helpers');

let srv, admin, mock, base, env;
const calls = [];
const flaky = { mode: 'ok', fails: 0, n: 0, hung: [] };
const seen = (re) => calls.filter((c) => re.test(c.url));
const json = (res, status, o, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(o === undefined ? '' : JSON.stringify(o)); };

function handle(req, res, body) {
  const url = req.url, text = body.toString('utf8');
  let j = null;
  try { j = JSON.parse(text); } catch { /* form or bytes */ }
  calls.push({ method: req.method, url, headers: req.headers, body, text, json: j });
  // Telegram
  let m = /^\/tg\/bot([^/]+)\/(\w+)$/.exec(url);
  if (m) {
    if (m[1] !== '123456789:AAbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb') return json(res, 401, { ok: false, error_code: 401, description: 'Unauthorized' });
    const n = seen(/^\/tg\/.*\/send/).length;
    const msg = { message_id: 500 + n, chat: { id: -100123, username: 'sitechannel', type: 'channel' } };
    return json(res, 200, { ok: true, result: { getMe: { id: 42, username: 'site_bot' }, getChat: { id: -100123, title: 'Site channel', username: 'sitechannel', type: 'channel' },
      getChatMember: { status: 'administrator', can_post_messages: true }, sendMediaGroup: [msg] }[m[2]] || msg });
  }
  // Bluesky
  if (url === '/bsky/xrpc/com.atproto.server.createSession') return j && j.password === 'abcd-efgh-ijkl-mnop' ? json(res, 200, { accessJwt: 'jwt-1', did: 'did:plc:abc', handle: 'site.bsky.social' }) : json(res, 401, { error: 'AuthenticationRequired', message: 'Invalid identifier or password' });
  if (url === '/bsky/xrpc/com.atproto.repo.uploadBlob') return json(res, 200, { blob: { $type: 'blob', ref: { $link: 'bafyimg' }, mimeType: req.headers['content-type'], size: body.length } });
  if (url === '/bsky/xrpc/com.atproto.repo.createRecord') return json(res, 200, { uri: 'at://did:plc:abc/app.bsky.feed.post/3kpost', cid: 'c1' });
  // Mastodon
  if (url === '/masto/api/v1/accounts/verify_credentials') return json(res, 200, { acct: 'site' });
  if (url === '/masto/api/v2/media') return json(res, 200, { id: 'm1', url: 'https://mastodon.example/media/m1' });
  if (url === '/masto/api/v1/statuses') { const n = seen(/^\/masto\/api\/v1\/statuses$/).length; return json(res, 200, { id: String(n), url: `https://mastodon.example/@site/${n}` }); }
  // X
  if (url === '/x/2/oauth2/token') return json(res, 200, { access_token: 'x-access-token', refresh_token: 'x-refresh', expires_in: 7200, scope: 'tweet.write' });
  if (url === '/x/2/users/me') return json(res, 200, { data: { id: '9', username: 'site' } });
  if (url === '/x/2/media/upload') return json(res, 200, { data: { id: '777', media_key: '3_777' } });
  if (url === '/x/2/tweets') return json(res, 201, { data: { id: '1001', text: j && j.text } });
  // LinkedIn
  if (url === '/li/oauth/v2/accessToken') return json(res, 200, { access_token: 'li-access-token', expires_in: 5184000 });
  if (url === '/li/v2/me') return json(res, 200, { id: 'abc', localizedFirstName: 'Chris', localizedLastName: 'H' });
  if (url.startsWith('/li/rest/organizationAcls')) return json(res, 200, { elements: [{ role: 'ADMINISTRATOR', organization: 'urn:li:organization:123', state: 'APPROVED' }] });
  if (url === '/li/rest/organizations/123') return json(res, 200, { localizedName: 'HemWeb' });
  if (url === '/li/rest/images?action=initializeUpload') return json(res, 200, { value: { uploadUrl: `${base}/li/upload/1`, image: 'urn:li:image:IMG1' } });
  if (url === '/li/upload/1') return json(res, 201);
  if (url === '/li/rest/posts') return json(res, 201, undefined, { 'x-restli-id': 'urn:li:share:999' });
  // the made-up platforms
  if (url === '/flaky/publish') {
    flaky.n++;
    if (flaky.mode === 'hang') { flaky.hung.push(res); return; }
    if (flaky.mode === 'down' || (flaky.mode === 'fail' && flaky.fails-- > 0)) return json(res, 503, { error: { message: 'Flaky is having a rest' } });
    if (flaky.mode === 'bad') return json(res, 400, { error: { message: 'Flaky refuses this post' } });
    return json(res, 200, { id: 'f' + flaky.n, url: `https://flaky.example/p/${flaky.n}` });
  }
  if (url === '/pics/publish') return json(res, 200, { id: 'p1', url: 'https://pics.example/p/1' });
  json(res, 404, { error: 'unknown ' + url });
}

const screen = (p, opts = {}) => admin.req(opts.method || 'GET', '/admin/screen/social' + p, opts.body, { 'X-Hemweb-Screen': '1', Accept: 'text/html', ...(opts.body !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) });
function form(o) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) q.append(k, x);
  return q.toString();
}
const post = (p, o) => screen(p, { method: 'POST', body: form(o) });
const loc = (r) => decodeURIComponent(String(r.headers.get('location') || '').replace(/\+/g, ' '));
const idOf = (r) => +(/\/posts\/(\d+)/.exec(loc(r)) || [])[1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('Waited in vain for ' + what); await sleep(100); }
}
// a time in the site's time zone, as the form takes it
const local = (ms) => new Intl.DateTimeFormat('sv-SE', { timeZone: process.env.TZ || 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(ms).replace(' ', 'T');
let image;
// connect.js takes ids of two letters or more until the core change for 'x' is in; the X parts wait for it
let hasX = false;

before(async () => {
  mock = http.createServer((req, res) => { const ch = []; req.on('data', (c) => ch.push(c)); req.on('end', () => handle(req, res, Buffer.concat(ch))); });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${mock.address().port}`;
  env = {
    HEMWEB_SOCIAL_CONNECTORS: path.join(__dirname, 'fixtures', 'social', 'posts', 'connectors.js'), HEMWEB_SOCIAL_FLAKY_API: base,
    HEMWEB_SOCIAL_TELEGRAM_API: base + '/tg', HEMWEB_SOCIAL_BLUESKY_API: base + '/bsky', HEMWEB_SOCIAL_MASTODON_API: base + '/masto',
    HEMWEB_SOCIAL_X_API: base + '/x', HEMWEB_SOCIAL_LINKEDIN_API: base + '/li',
    HEMWEB_SOCIAL_POSTS_TICK_MS: '150', HEMWEB_SOCIAL_POSTS_BACKOFF_MS: '100',
  };
  srv = await startServer(env);
  admin = client(srv.base); await admin.login();
  // an image in the media library
  const png = await sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 200, g: 80, b: 30 } } }).png().toBuffer();
  const fd = new FormData();
  fd.append('files', new Blob([png], { type: 'image/png' }), 'photo.png');
  const r = await fetch(srv.base + '/admin/api/media', { method: 'POST', body: fd, headers: { Cookie: admin.cookieHeader(), 'X-CSRF-Token': admin.csrf, Origin: srv.base, 'User-Agent': admin.ua } });
  image = (await r.json()).saved[0].url;
});
after(async () => { for (const r of flaky.hung) r.destroy(); if (srv) await srv.stop(); mock.close(); });

test('connections: keys for Telegram, Bluesky and Mastodon, signing in on X and LinkedIn (a company page)', async () => {
  const keys = {
    telegram: { bot_token: '123456789:AAbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', chat: 'https://t.me/sitechannel' },
    bluesky: { handle: '@site.bsky.social', app_password: 'abcd-efgh-ijkl-mnop' },
    mastodon: { instance: 'mastodon.example', access_token: 'masto-secret-token' },
    flaky: { key: 'k' }, picsonly: { key: 'k' },
  };
  for (const [id, v] of Object.entries(keys)) assert.equal((await post(`/connections/${id}`, v)).status, 302);
  assert.match(loc(await post('/connections/telegram/test', {})), /@site_bot can post in “Site channel”/);
  assert.match(loc(await post('/connections/bluesky/test', {})), /signed in as @site\.bsky\.social/);
  assert.match(loc(await post('/connections/mastodon/test', {})), /signed in as @site/);

  // X: OAuth 2.0 with PKCE
  hasX = /X \(Twitter\)/.test((await screen('/connections')).text);
  let r, to;
  if (hasX) {
    await post('/connections/x', { client_id: 'xcid', client_secret: 'x-client-secret' });
    r = await admin.get('/admin/screen/social/connect/x');
    to = new URL(r.headers.get('location'));
    assert.equal(to.pathname, '/x/i/oauth2/authorize');
    assert.match(to.searchParams.get('scope'), /tweet\.write.*offline\.access/);
    assert.equal(to.searchParams.get('code_challenge_method'), 'S256');
    r = await screen(`/callback/x?code=xc&state=${to.searchParams.get('state')}`);
    assert.match(loc(r), /Connected with X/);
    const tok = seen(/^\/x\/2\/oauth2\/token$/)[0];
    assert.match(tok.text, /code_verifier=/);
    assert.match(tok.headers.authorization, /^Basic /);
    assert.match(loc(await post('/connections/x/test', {})), /signed in as @site/);
  }

  // LinkedIn with company pages: the member and the page to choose from
  await post('/connections/linkedin', { client_id: 'licid', client_secret: 'li-client-secret', pages: 'yes' });
  r = await admin.get('/admin/screen/social/connect/linkedin');
  to = new URL(r.headers.get('location'));
  assert.match(to.searchParams.get('scope'), /w_organization_social/);
  r = await screen(`/callback/linkedin?code=lc&state=${to.searchParams.get('state')}`);
  assert.match(loc(r), /Connected with LinkedIn/);
  const page = await screen('/connections/linkedin');
  assert.match(page.text, /<option value="urn:li:organization:123">HemWeb<\/option>/);
  assert.match(page.text, /Chris H \(personal profile\)/);
  assert.match(loc(await post('/account/linkedin', { account: 'urn:li:organization:123' })), /using HemWeb/);
});

test('the composer: connected platforms only, the library, characters per platform, images that are needed', async () => {
  let r = await screen('/posts/new');
  assert.equal(r.status, 200, r.text);
  for (const id of ['telegram', 'bluesky', 'mastodon', ...(hasX ? ['x'] : []), 'linkedin', 'flaky', 'picsonly']) assert.match(r.text, new RegExp(`name="platforms" value="${id}"`));
  assert.doesNotMatch(r.text, /name="platforms" value="reddit"/, 'not connected');
  assert.match(r.text, /Not connected: .*Reddit/);
  assert.ok(r.text.includes(`value="${image}"`), 'the library image to choose');

  // "Check": Mastodon and X count the link as 23 characters and add it to the text; nothing is saved
  const link = 'https://example.org/a-rather-long-address-for-an-article';
  r = await post('/posts/new', { text: 'a'.repeat(480), link, platforms: ['mastodon', 'bluesky', 'linkedin'], when: 'now', do: 'check' });
  assert.equal(r.status, 200);
  assert.match(r.text, /Mastodon: the text is too long \(505 of 500 characters\)/);
  assert.match(r.text, /Bluesky: the text is too long \(480 of 300 characters\)/, 'Bluesky shows the link as a card');
  assert.match(r.text, />480 of 3000</);
  if (hasX) {
    r = await post('/posts/new', { text: 'a'.repeat(260), link, platforms: ['x'], when: 'now', do: 'check' });
    assert.match(r.text, /X \(Twitter\): the text is too long \(284 of 280 characters\)/);
  }
  assert.match((await screen('/posts')).text, /Nothing planned/);

  // saving it refuses what a platform would refuse
  r = await post('/posts/new', { text: 'a'.repeat(301), platforms: ['bluesky'], when: 'now', do: 'save' });
  assert.equal(r.status, 400);
  assert.match(r.text, /Bluesky: the text is too long \(301 of 300 characters\)/);
  r = await post('/posts/new', { text: 'A photo is missing', platforms: ['picsonly'], when: 'now', do: 'save' });
  assert.equal(r.status, 400);
  assert.match(r.text, /Pics only needs an image/);
  r = await post('/posts/new', { text: 'Hi', platforms: ['reddit'], when: 'now', do: 'save' });
  assert.match(r.text, /Reddit is not connected for posting/);
  r = await post('/posts/new', { text: 'Hi', platforms: ['flaky'], images: ['/uploads/../../etc/passwd'], when: 'now', do: 'save' });
  assert.match(r.text, /is not an image of the media library/);
  r = await post('/posts/new', { text: 'Hi', platforms: ['flaky'], when: 'later', at: '2020-01-01T10:00', do: 'save' });
  assert.match(r.text, /That time has passed/);
  assert.equal(seen(/^\/(flaky|pics)\//).length, 0);
});

test('publish now on five platforms: per platform its post, images uploaded or given as an address, never twice', async () => {
  const link = 'https://example.org/article';
  let r = await post('/posts/new', { text: 'Hello from the site (test) #news', link, images: [image], platforms: ['telegram', 'bluesky', 'mastodon', ...(hasX ? ['x'] : []), 'linkedin'], when: 'now', do: 'save' });
  assert.equal(r.status, 302, r.text);
  assert.match(loc(r), /ok=Posted\./);
  const id = idOf(r);
  const view = await screen(`/posts/${id}`);
  assert.equal((view.text.match(/class="chip ok">Posted</g) || []).length, hasX ? 6 : 5, 'the post and each platform');
  assert.match(view.text, /href="https:\/\/t\.me\/sitechannel\/\d+"/);
  assert.match(view.text, /href="https:\/\/bsky\.app\/profile\/site\.bsky\.social\/post\/3kpost"/);
  if (hasX) assert.match(view.text, /href="https:\/\/x\.com\/i\/web\/status\/1001"/);
  assert.match(view.text, /href="https:\/\/www\.linkedin\.com\/feed\/update\/urn:li:share:999\/"/);
  for (const secret of ['masto-secret-token', 'abcd-efgh-ijkl-mnop', 'AAbbbbbbbb', 'x-access-token', 'li-access-token', 'x-client-secret', 'li-client-secret', 'jwt-1']) assert.ok(!view.text.includes(secret), secret);

  const file = Buffer.from(await (await fetch(srv.base + image)).arrayBuffer());
  const absImage = srv.base + image;
  // Telegram: the photo by its address on the site, the text and link as caption
  const tg = seen(/\/sendPhoto$/)[0].json;
  assert.equal(tg.photo, absImage);
  assert.equal(tg.chat_id, '@sitechannel');
  assert.equal(tg.caption, `Hello from the site (test) #news\n\n${link}`);
  // Bluesky: the image uploaded as a blob, the link as a card with it
  const blob = seen(/uploadBlob$/)[0];
  assert.equal(blob.body.length, file.length);
  assert.equal(blob.headers.authorization, 'Bearer jwt-1');
  const rec = seen(/createRecord$/)[0].json;
  assert.equal(rec.repo, 'did:plc:abc');
  assert.equal(rec.record.text, 'Hello from the site (test) #news');
  assert.equal(rec.record.embed.$type, 'app.bsky.embed.external');
  assert.equal(rec.record.embed.external.uri, link);
  assert.equal(rec.record.embed.external.thumb.ref.$link, 'bafyimg');
  // Mastodon: the image uploaded, an Idempotency-Key with the status
  assert.match(seen(/\/api\/v2\/media$/)[0].text, /name="file"/);
  const st = seen(/\/api\/v1\/statuses$/)[0];
  assert.equal(st.headers['idempotency-key'], `hemweb-${id}-mastodon`);
  assert.equal(st.headers.authorization, 'Bearer masto-secret-token');
  assert.deepEqual(st.json.media_ids, ['m1']);
  assert.equal(st.json.status, `Hello from the site (test) #news\n\n${link}`);
  // X: media upload, then the post with its id
  if (hasX) {
    assert.match(seen(/^\/x\/2\/media\/upload$/)[0].text, /tweet_image/);
    const tw = seen(/^\/x\/2\/tweets$/)[0];
    assert.equal(tw.headers.authorization, 'Bearer x-access-token');
    assert.deepEqual(tw.json, { text: `Hello from the site (test) #news ${link}`, media: { media_ids: ['777'] } });
  }
  // LinkedIn: the image through the Images API for the page, the post as the page with an article card
  assert.equal(seen(/initializeUpload$/)[0].json.initializeUploadRequest.owner, 'urn:li:organization:123');
  assert.equal(seen(/^\/li\/upload\/1$/)[0].body.length, file.length);
  const li = seen(/^\/li\/rest\/posts$/)[0];
  assert.equal(li.headers['linkedin-version'], '202611');
  assert.equal(li.headers['x-restli-protocol-version'], '2.0.0');
  assert.equal(li.json.author, 'urn:li:organization:123');
  assert.equal(li.json.commentary, 'Hello from the site \\(test\\) {hashtag|\\#|news}');
  assert.deepEqual(li.json.content.article, { source: link, title: link, thumbnail: 'urn:li:image:IMG1' });

  // pressing again posts nothing
  const before = calls.length;
  assert.match(loc(await post(`/posts/${id}/publish`, {})), /already being posted or was posted/);
  assert.match(loc(await post(`/posts/${id}/retry`, {})), /Nothing to try again/);
  await sleep(400);
  assert.equal(calls.length, before);
  assert.match((await screen('/posts')).text, /Published[\s\S]*Hello from the site/);
});

test('tries: a platform that is down is tried again after a pause (3 times at most); a refusal is not; try again by hand', async () => {
  const status = async (id) => (await screen(`/posts/${id}`)).text;
  flaky.mode = 'fail'; flaky.fails = 2; flaky.n = 0;
  let r = await post('/posts/new', { text: 'Third time lucky', platforms: ['flaky'], when: 'now', do: 'save' });
  let id = idOf(r);
  assert.match(loc(r), /with problems/);
  const v = await status(id);
  // waiting for its next try (on a busy machine the next try may already be on its way: Posting)
  assert.match(v, /Waiting|Posting/);
  assert.match(v, /Flaky is having a rest/);
  await until(async () => /chip ok">Posted/.test(await status(id)), 'the third try');
  assert.equal(flaky.n, 3);
  assert.match(await status(id), /<td>3<\/td>/);

  flaky.mode = 'down'; flaky.n = 0;
  id = idOf(await post('/posts/new', { text: 'Never', platforms: ['flaky'], when: 'now', do: 'save' }));
  await until(async () => /chip red">Failed/.test(await status(id)), 'three failed tries');
  await sleep(500);
  assert.equal(flaky.n, 3, 'no fourth try');
  assert.match((await screen('/posts')).text, /<h2>Failed<\/h2>[\s\S]*Never[\s\S]*Try again/);
  flaky.mode = 'ok';
  r = await post(`/posts/${id}/retry`, {});
  assert.match(loc(r), /ok=Posted\./);
  assert.equal(flaky.n, 4);

  flaky.mode = 'bad'; flaky.n = 0;
  id = idOf(await post('/posts/new', { text: 'Refused', platforms: ['flaky'], when: 'now', do: 'save' }));
  const t = await status(id);
  assert.match(t, /chip red">Failed/);
  assert.match(t, /Flaky refuses this post/);
  await sleep(400);
  assert.equal(flaky.n, 1, 'a refusal is not tried again');
  flaky.mode = 'ok';
});

test('scheduled: edit and delete while waiting, duplicate, and the job posts it when the time comes', async () => {
  // what this test sent to Flaky (a late call of an earlier test on a busy machine is not counted)
  const sent = (text) => calls.filter((c) => c.url === '/flaky/publish' && c.json && String(c.json.text || '').startsWith(text)).length;
  flaky.n = 0;
  let r = await post('/posts/new', { text: 'Tomorrow', platforms: ['flaky'], when: 'later', at: local(Date.now() + 86400e3).slice(0, 16), do: 'save' });
  assert.match(loc(r), /Scheduled for/);
  const id = idOf(r);
  let v = await screen(`/posts/${id}/edit`);
  assert.match(v.text, />Tomorrow<\/textarea>/);
  assert.match(v.text, /name="when" value="later" checked/);
  r = await post(`/posts/${id}`, { text: 'Tomorrow, changed', platforms: ['flaky', 'telegram'], when: 'later', at: local(Date.now() + 86400e3).slice(0, 16), do: 'save' });
  assert.match(loc(r), /Scheduled for/);
  v = await screen(`/posts/${id}`);
  assert.match(v.text, /Tomorrow, changed/);
  assert.equal((v.text.match(/>Waiting</g) || []).length, 2);
  // a copy as a draft
  r = await post(`/posts/${id}/duplicate`, {});
  const copy = idOf(r);
  assert.ok(copy && copy !== id);
  assert.match((await screen(`/posts/${copy}`)).text, /chip">Draft</);
  assert.match((await screen('/posts')).text, /<h2>Upcoming<\/h2>[\s\S]*Tomorrow, changed/);
  r = await post(`/posts/${id}/delete`, {});
  assert.match(loc(r), /Deleted/);
  assert.equal((await screen(`/posts/${id}`)).status, 404);
  assert.equal(sent('Tomorrow'), 0, 'a scheduled post is not sent before its time');

  // two seconds from now: the job posts it
  r = await post('/posts/new', { text: 'Soon', platforms: ['flaky'], when: 'later', at: local(Date.now() + 2000), do: 'save' });
  const soon = idOf(r);
  assert.match((await screen(`/posts/${soon}`)).text, /chip">Scheduled</);
  await until(async () => /chip ok">Posted/.test((await screen(`/posts/${soon}`)).text), 'the scheduled post');
  assert.equal(sent('Soon'), 1);
  assert.equal(sent('Tomorrow'), 0);
  assert.equal(calls.filter((c) => c.url === '/flaky/publish').at(-1).json.text, 'Soon');
});

test('new blog posts are shared automatically, once, with the template', async () => {
  let r = await post('/posts/settings', { platforms: ['mastodon'], template: 'New on the blog: {title} {url}' });
  assert.match(loc(r), /New blog posts are shared on Mastodon/);
  assert.match((await screen('/posts/settings')).text, /name="platforms" value="mastodon" checked/);
  const statuses = () => seen(/^\/masto\/api\/v1\/statuses$/).map((c) => c.json.status);
  const n0 = statuses().length;
  // a draft is not shared
  const blog = (p, o) => admin.req('POST', '/admin/screen/blog' + p, form(o), { 'X-Hemweb-Screen': '1', Accept: 'text/html', 'Content-Type': 'application/x-www-form-urlencoded' });
  r = await blog('/new', { title: 'Just a draft', status: 'draft', body: '<p>Hi</p>' });
  assert.equal(r.status, 302, r.text);
  r = await blog('/new', { title: 'Our new service', status: 'published', excerpt: 'What it does', body: '<p>Hello</p>' });
  const blogId = +/\/blog\/(\d+)/.exec(r.headers.get('location'))[1];
  await until(() => statuses().length > n0, 'the shared blog post');
  assert.deepEqual(statuses().slice(n0), [`New on the blog: Our new service ${srv.base}/blog/our-new-service`]);
  // saving it again shares nothing
  await blog(`/${blogId}`, { title: 'Our new service', status: 'published', excerpt: 'What it does, better', body: '<p>Hello again</p>' });
  await sleep(600);
  assert.equal(statuses().length, n0 + 1);
  const list = (await screen('/posts')).text;
  assert.match(list, /New on the blog: Our new service[\s\S]{0,200}chip">Blog</);
  assert.doesNotMatch(list, /Just a draft/);
});

test('a restart while posting: the platform is not called again, the post waits for a check by hand', async () => {
  flaky.mode = 'hang'; flaky.n = 0;
  const r = await post('/posts/new', { text: 'Interrupted', platforms: ['flaky'], when: 'later', at: local(Date.now() + 1000), do: 'save' });
  const id = idOf(r);
  await until(() => flaky.n === 1, 'the job to call the platform');
  await srv.stop();
  srv = await startServer(env, { dataDir: srv.dataDir });
  admin = client(srv.base); await admin.login();
  const v = (await screen(`/posts/${id}`)).text;
  assert.match(v, /chip red">Failed/);
  assert.match(v, /The server stopped while this was being posted, so it may or may not be on Flaky/);
  await sleep(600);
  assert.equal(flaky.n, 1, 'not posted a second time');
});
