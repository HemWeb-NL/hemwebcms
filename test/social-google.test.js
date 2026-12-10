'use strict';
// Social media → Google and YouTube (10 Dec 2026): Google reviews from the Places API (New) and from Google Business
// Profile (OAuth), YouTube videos from the public feed or the Data API, the Videos tab and the "YouTube videos" block.
// Every platform is a local mock (HEMWEB_SOCIAL_*); nothing here talks to Google.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { startServer, client } = require('./helpers');
const google = require('../src/modules/social/connectors/google');
const youtube = require('../src/modules/social/connectors/youtube');
const connectHttp = require('../src/modules/social/connect').http;

const FEED = fs.readFileSync(path.join(__dirname, 'fixtures', 'social', 'google', 'feed.xml'), 'utf8');
const CH = 'UCabcdefghijklmnopqrstuv';
const PLACE = 'ChIJN1t_tDeuEmsRUsoyG83frY4';

// ---------------------------------------------------------------- the mock of Google and YouTube
let mock, base, seen = [];
function startMock() {
  mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      seen.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body, headers: req.headers });
      const j = (o, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      const p = u.pathname, qs = u.searchParams;
      // sign-in
      if (p === '/oauth/token') {
        const f = new URLSearchParams(body);
        if (f.get('client_secret') !== 'gbp-secret') return j({ error: 'invalid_client', error_description: 'The OAuth client was not found.' }, 401);
        if (f.get('grant_type') === 'authorization_code') return f.get('code') === 'good-code' && f.get('code_verifier') ? j({ access_token: 'gbp-access', refresh_token: 'gbp-refresh', expires_in: 3599, scope: 'https://www.googleapis.com/auth/business.manage' }) : j({ error: 'invalid_grant' }, 400);
        if (f.get('grant_type') === 'refresh_token') return j({ access_token: 'gbp-access-2', expires_in: 3599 });
      }
      // Business Profile
      if (p.startsWith('/gbp/')) {
        if (!/^Bearer gbp-access/.test(req.headers.authorization || '')) return j({ error: { code: 401, message: 'Request had invalid authentication credentials.' } }, 401);
        if (p === '/gbp/v1/accounts') return j({ accounts: [{ name: 'accounts/111', accountName: 'Chris', type: 'PERSONAL' }] });
        if (p === '/gbp/v1/accounts/111/locations') {
          return j({ locations: [{ name: 'locations/222', title: 'Bakkerij Jansen', storefrontAddress: { locality: 'Delft' }, metadata: { placeId: PLACE, mapsUri: 'https://maps.google.com/maps?cid=42', newReviewUri: 'https://search.google.com/local/writereview?placeid=' + PLACE } }] });
        }
        if (p === '/gbp/v4/accounts/111/locations/222/reviews') {
          if (qs.get('pageSize') === '1') return j({ reviews: [], averageRating: 4.5, totalReviewCount: 3, nextPageToken: 'x' });
          if (!qs.get('pageToken')) return j({ averageRating: 4.5, totalReviewCount: 3, nextPageToken: 'page2', reviews: [
            { name: 'accounts/111/locations/222/reviews/r1', reviewId: 'r1', reviewer: { displayName: 'Anna', profilePhotoUrl: 'https://lh3.googleusercontent.com/a/anna' }, starRating: 'FIVE', comment: 'Lekker brood!', createTime: '2026-11-01T10:00:00Z', updateTime: '2026-11-02T10:00:00Z', reviewReply: { comment: 'Dank je, Anna!', updateTime: '2026-11-03T10:00:00Z' } },
            { name: 'accounts/111/locations/222/reviews/r2', reviewId: 'r2', reviewer: { isAnonymous: true }, starRating: 'THREE', comment: '(Translated by Google) Good bread\n\n(Original)\nGoed brood', createTime: '2026-10-01T10:00:00Z' },
          ] });
          return j({ reviews: [{ name: 'accounts/111/locations/222/reviews/r3', reviewId: 'r3', reviewer: { displayName: 'Bob' }, starRating: 'STAR_RATING_UNSPECIFIED', createTime: '2026-09-01T10:00:00Z' }] });
        }
      }
      // Places API (New)
      if (p.startsWith('/places/')) {
        if (req.headers['x-goog-api-key'] !== 'places-key') return j({ error: { code: 403, message: 'API key not valid. Please pass a valid API key.', status: 'PERMISSION_DENIED' } }, 403);
        if (!req.headers['x-goog-fieldmask']) return j({ error: { code: 400, message: 'FieldMask is a required parameter.' } }, 400);
        if (req.method === 'POST' && p === '/places/v1/places:searchText') {
          const b = JSON.parse(body);
          return j({ places: /jansen/i.test(b.textQuery) ? [{ id: PLACE, displayName: { text: 'Bakkerij Jansen', languageCode: 'nl' }, formattedAddress: 'Markt 1, 2611 GP Delft, Nederland' }, { id: 'ChIJ_other_place_000001', displayName: { text: 'Jansen Fietsen' }, formattedAddress: 'Delft' }] : [] });
        }
        if (p === '/places/v1/places/' + PLACE) {
          return j({ id: PLACE, displayName: { text: 'Bakkerij Jansen' }, formattedAddress: 'Markt 1, Delft', rating: 4.6, userRatingCount: 128, googleMapsUri: 'https://maps.google.com/?cid=42', reviews: [
            { name: `places/${PLACE}/reviews/rv1`, relativePublishTimeDescription: 'a week ago', rating: 5, text: { text: qs.get('languageCode') === 'en' ? 'Tasty bread' : 'Lekker brood', languageCode: 'nl' }, originalText: { text: 'Lekker brood', languageCode: 'nl' },
              authorAttribution: { displayName: 'Anna', uri: 'https://www.google.com/maps/contrib/1', photoUri: '//lh3.googleusercontent.com/a/anna=s128' }, publishTime: '2026-12-01T08:00:00.123456Z', googleMapsUri: 'https://www.google.com/maps/reviews/data=rv1' },
            { name: `places/${PLACE}/reviews/rv2`, rating: 2, originalText: { text: 'Te duur' }, authorAttribution: { displayName: 'Piet' }, publishTime: '2026-11-01T08:00:00Z' },
          ] });
        }
      }
      // YouTube
      if (p === '/yt/feed') {
        if (qs.get('channel_id') === CH || qs.get('playlist_id') === 'PLmocklist0001') { res.writeHead(200, { 'Content-Type': 'text/xml; charset=UTF-8' }); return res.end(qs.get('playlist_id') ? FEED.replace('<title>HemWeb &amp; Friends</title>', '<title>Tutorials</title>') : FEED); }
        res.writeHead(404); return res.end('Not found');
      }
      if (p === '/yt/web/@hemweb') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(`<html><head><meta property="og:title" content="HemWeb &amp; Friends"><link rel="canonical" href="https://www.youtube.com/channel/${CH}"></head><body>…</body></html>`); }
      if (p === '/yt/oembed') return j({ title: 'A video by someone else', author_name: 'Someone' });
      if (p.startsWith('/yt/api/')) {
        if (qs.get('key') !== 'yt-key') return j({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } }, 400);
        if (p === '/yt/api/channels') return j({ items: (qs.get('forHandle') === '@hemweb' || qs.get('id') === CH) ? [{ id: CH, snippet: { title: 'HemWeb & Friends' }, contentDetails: { relatedPlaylists: { uploads: 'UU' + CH.slice(2) } } }] : [] });
        if (p === '/yt/api/playlistItems') {
          if (qs.get('part') === 'id') return j({ pageInfo: { totalResults: 60 }, items: [] });
          if (qs.get('playlistId') === 'PLmocklist0001') return j({ items: ['aaaaaaaaaa1', 'bbbbbbbbbb2'].map((id) => ({ snippet: { title: 'Tutorial ' + id, publishedAt: '2026-12-01T09:00:00Z', thumbnails: { high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } } }, contentDetails: { videoId: id } })) });
          // 60 videos in two pages of 50 and 10, one of them private
          const all = Array.from({ length: 60 }, (_, i) => `vid${String(i).padStart(8, '0')}`);
          const start = qs.get('pageToken') === 'p2' ? 50 : 0;
          return j({ nextPageToken: start ? undefined : 'p2', items: all.slice(start, start + 50).map((id, i) => ({
            snippet: { title: `API video ${start + i}`, description: 'From the API', publishedAt: new Date(Date.UTC(2026, 10, 30) - (start + i) * 864e5).toISOString(), thumbnails: id === 'vid00000003' ? {} : { high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } }, resourceId: { videoId: id } },
            contentDetails: { videoId: id }, status: { privacyStatus: 'public' } })) });
        }
        if (p === '/yt/api/videos') return j({ items: qs.get('id').split(',').map((id, i) => ({ id, contentDetails: { duration: i % 2 ? 'PT1H2M3S' : 'PT4M13S' } })) });
        if (p === '/yt/api/playlists') return j({ items: [{ id: 'PLmocklist0001', snippet: { title: 'Tutorials' }, contentDetails: { itemCount: 2 } }] });
      }
      res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"error":{"message":"unknown ' + p + '"}}');
    });
  });
  return new Promise((r) => mock.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${mock.address().port}`; r(); }));
}
const ENV = () => ({
  HEMWEB_SOCIAL_GOOGLE_OAUTH: base + '/oauth', HEMWEB_SOCIAL_GOOGLE_API: base + '/gbp', HEMWEB_SOCIAL_GOOGLE_PLACES_API: base + '/places',
  HEMWEB_SOCIAL_YOUTUBE_API: base + '/yt/api', HEMWEB_SOCIAL_YOUTUBE_FEED: base + '/yt/feed', HEMWEB_SOCIAL_YOUTUBE_WEB: base + '/yt/web', HEMWEB_YOUTUBE_OEMBED: base + '/yt/oembed',
});

let srv, admin;
before(async () => {
  await startMock();
  Object.assign(process.env, ENV());   // the connectors tested in this process
  srv = await startServer(ENV());
  admin = client(srv.base); await admin.login();
});
after(async () => { await srv.stop(); mock.close(); for (const k of Object.keys(ENV())) delete process.env[k]; });

const screen = (c, p, opts = {}) => c.req(opts.method || 'GET', '/admin/screen/social' + p, opts.body, { 'X-Hemweb-Screen': '1', Accept: 'text/html', ...(opts.body !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) });
const post = (p, o = {}) => screen(admin, p, { method: 'POST', body: new URLSearchParams(o).toString() });
const loc = (r) => decodeURIComponent(String(r.headers.get('location') || '').replace(/\+/g, ' '));
const conn = (o) => ({ creds: {}, tokens: null, account: null, settings: {}, http: connectHttp, ...o });

// ---------------------------------------------------------------- pieces
test('what an owner types: channels, playlists, Place IDs; feeds and durations', () => {
  assert.deepEqual(youtube.parseChannel('https://www.youtube.com/@hemweb'), { handle: 'hemweb' });
  assert.deepEqual(youtube.parseChannel('@hemweb'), { handle: 'hemweb' });
  assert.deepEqual(youtube.parseChannel('youtube.com/@hemweb/videos'), { handle: 'hemweb' });
  assert.deepEqual(youtube.parseChannel(CH), { id: CH });
  assert.deepEqual(youtube.parseChannel(`https://www.youtube.com/channel/${CH}`), { id: CH });
  assert.deepEqual(youtube.parseChannel('https://www.youtube.com/user/oldname'), { user: 'oldname' });
  assert.deepEqual(youtube.parseChannel('https://www.youtube.com/c/Custom'), { custom: 'Custom' });
  assert.equal(youtube.parseChannel('https://evil.example/@hemweb'), null);
  assert.equal(youtube.playlistIdOf('https://www.youtube.com/playlist?list=PLmocklist0001'), 'PLmocklist0001');
  assert.equal(youtube.playlistIdOf('https://www.youtube.com/watch?v=aaaaaaaaaa1&list=PLmocklist0001'), 'PLmocklist0001');
  assert.equal(youtube.playlistIdOf('nonsense'), '');
  assert.equal(youtube.seconds('PT1H2M3S'), 3723);
  assert.equal(youtube.seconds('PT45S'), 45);
  assert.equal(youtube.seconds('P1DT1M'), 86460);
  assert.equal(youtube.seconds('soon'), null);
  const f = youtube.parseFeed(FEED);
  assert.equal(f.title, 'HemWeb & Friends');
  assert.equal(f.channelId, CH, 'the feed writes the ID without its UC');
  assert.equal(f.videos.length, 2);
  assert.deepEqual(f.videos[0], { id: 'aaaaaaaaaa1', title: 'Building a site <fast> & safe', url: 'https://www.youtube.com/watch?v=aaaaaaaaaa1', thumb: 'https://i.ytimg.com/vi/aaaaaaaaaa1/hqdefault.jpg',
    published: '2026-12-01T09:00:00.000Z', description: 'How we build sites. € 0 to start 😀', duration: null });
  assert.throws(() => youtube.parseFeed('<html>consent</html>'), /did not send a feed/);
  assert.equal(google.placeIdOf(PLACE), PLACE);
  assert.equal(google.placeIdOf(`https://www.google.com/maps/search/?api=1&query=x&query_place_id=${PLACE}`), PLACE);
  assert.equal(google.placeIdOf('Bakkerij Jansen Delft'), '');
  assert.equal(google.original('(Translated by Google) Good\n\n(Original)\nGoed'), 'Goed');
});

test('Places API (New): find the place by its name, then its reviews with the key in a header', async () => {
  const places = google.find((d) => d.id === 'google-places');
  const c = conn({ creds: { api_key: 'places-key', place: 'Bakkerij Jansen Delft', language: '' } });
  const found = await places.accounts(c);
  assert.deepEqual(found.map((x) => x.id), [PLACE, 'ChIJ_other_place_000001']);
  assert.equal(found[0].name, 'Bakkerij Jansen (Markt 1, 2611 GP Delft, Nederland)');
  const s = seen.filter((x) => x.path === '/places/v1/places:searchText').pop();
  assert.equal(s.headers['x-goog-fieldmask'], 'places.id,places.displayName,places.formattedAddress');
  assert.equal(JSON.parse(s.body).textQuery, 'Bakkerij Jansen Delft');
  assert.ok(!s.query.key, 'the key never goes in the address');

  c.account = { id: PLACE, name: 'Bakkerij Jansen' };
  const reviews = await places.reviews(c);
  assert.equal(reviews.length, 2);
  assert.deepEqual(reviews[0], { id: 'rv1', author: 'Anna', avatar: 'https://lh3.googleusercontent.com/a/anna=s128', rating: 5, text: 'Lekker brood', date: '2026-12-01T08:00:00.123Z', url: 'https://www.google.com/maps/reviews/data=rv1', reply: '' });
  assert.deepEqual(reviews[1], { id: 'rv2', author: 'Piet', avatar: '', rating: 2, text: 'Te duur', date: '2026-11-01T08:00:00.000Z', url: 'https://maps.google.com/?cid=42', reply: '' });
  const d = seen.filter((x) => x.path === '/places/v1/places/' + PLACE).pop();
  assert.match(d.headers['x-goog-fieldmask'], /\breviews\b/);
  assert.match(d.headers['x-goog-fieldmask'], /\brating\b/);
  // translated into a language the owner chose
  c.creds.language = 'en';
  assert.equal((await places.reviews(c))[0].text, 'Tasty bread');
  // a wrong key: Google's own words
  await assert.rejects(places.reviews(conn({ creds: { api_key: 'wrong' }, account: { id: PLACE } })), /API key not valid/);
  await assert.rejects(places.reviews(conn({ creds: { api_key: 'places-key' } })), /Choose your business/);
});

test('Business Profile: every review over pages, stars as numbers, the reviewer’s own words and the owner’s reply', async () => {
  const gbp = google.find((d) => d.id === 'google');
  const c = conn({ tokens: { access_token: 'gbp-access' } });
  const locs = await gbp.accounts(c);
  assert.match(seen.filter((x) => x.path === '/gbp/v1/accounts/111/locations').pop().query.readMask, /title/);
  assert.deepEqual(locs, [{ id: 'accounts/111/locations/222', name: 'Bakkerij Jansen (Delft)', extra: { placeId: PLACE, mapsUri: 'https://maps.google.com/maps?cid=42', newReviewUri: 'https://search.google.com/local/writereview?placeid=' + PLACE } }]);
  c.account = locs[0];
  const r = await gbp.reviews(c);
  assert.equal(r.length, 3, 'both pages');
  assert.deepEqual(r[0], { id: 'r1', author: 'Anna', avatar: 'https://lh3.googleusercontent.com/a/anna', rating: 5, text: 'Lekker brood!', date: '2026-11-01T10:00:00.000Z', url: 'https://maps.google.com/maps?cid=42', reply: 'Dank je, Anna!' });
  assert.equal(r[1].author, 'A Google user');
  assert.equal(r[1].avatar, '');
  assert.equal(r[1].rating, 3);
  assert.equal(r[1].text, 'Goed brood');
  assert.equal(r[2].rating, null);
  assert.equal(r[2].text, '');
  const calls = seen.filter((x) => x.path.endsWith('/reviews'));
  assert.equal(calls.at(-1).query.pageToken, 'page2');
  assert.equal(calls.at(-2).query.orderBy, 'updateTime desc');
  await assert.rejects(gbp.reviews(conn({ tokens: { access_token: 'x' }, account: { id: 'accounts/../../etc' } })), /Choose the location/);
  await assert.rejects(gbp.accounts(conn({ tokens: { access_token: 'expired' } })), /invalid authentication credentials/);
});

test('YouTube without a key: the @handle from the channel page, the newest videos from the feed', async () => {
  const c = conn({ creds: { channel: 'https://www.youtube.com/@hemweb' } });
  const v = await youtube.videos(c, { limit: 50 });
  assert.equal(v.length, 2);
  assert.equal(v[0].id, 'aaaaaaaaaa1');
  assert.equal(c.settings.channel_id, CH, 'the ID found is remembered');
  const n = seen.length;
  await youtube.videos(c, {});
  assert.ok(!seen.slice(n).some((x) => x.path.startsWith('/yt/web')), 'the page is read once');
  assert.match((await youtube.test(c)).message, /HemWeb & Friends, the newest 2 videos/);
  const pl = await youtube.videos(conn({ creds: { channel: '' } }), { source: 'https://www.youtube.com/playlist?list=PLmocklist0001' });
  assert.equal(pl.length, 2, 'a playlist needs no channel');
  await assert.rejects(youtube.videos(conn({ creds: { channel: 'https://example.org/x' } })), /address of the channel/);
});

test('YouTube with a key: every video over pages, private ones left out, durations; the feed when the key fails', async () => {
  const c = conn({ creds: { channel: '@hemweb', api_key: 'yt-key' } });
  const v = await youtube.videos(c, { limit: 100 });
  assert.equal(v.length, 59, '60 minus the private one');
  assert.ok(!v.some((x) => x.id === 'vid00000003'));
  assert.equal(v[0].duration, 253);
  assert.equal(v[1].duration, 3723);
  assert.equal(v[0].title, 'API video 0');
  const items = seen.filter((x) => x.path === '/yt/api/playlistItems' && x.query.part !== 'id');
  assert.equal(items.at(-1).query.playlistId, 'UU' + CH.slice(2), 'the uploads of the channel');
  assert.equal((await youtube.videos(c, { limit: 5 })).length, 5);
  assert.deepEqual(await youtube.playlists(c), [{ id: 'PLmocklist0001', title: 'Tutorials', count: 2 }]);
  assert.match((await youtube.test(c)).message, /60 videos\. The API key works/);
  // a wrong key: the newest videos still come from the feed
  const bad = conn({ creds: { channel: CH, api_key: 'wrong' } });
  assert.equal((await youtube.videos(bad, {})).length, 2);
});

// ---------------------------------------------------------------- through the site
test('Google Business Profile: keys, OAuth with a code exchanged on the server, the one location chosen, the test', async () => {
  let r = await post('/connections/google', { client_id: 'gbp-client.apps.googleusercontent.com', client_secret: 'gbp-secret' });
  assert.equal(r.status, 302);
  let page = await screen(admin, '/connections/google');
  assert.doesNotMatch(page.text, /gbp-secret/);
  assert.match(page.text, /Ask Google for access to the Business Profile APIs/);
  assert.match(page.text, /Web application/);
  assert.match(page.text, /\/admin\/screen\/social\/callback\/google/);
  r = await admin.get('/admin/screen/social/connect/google');
  const to = new URL(r.headers.get('location'));
  assert.equal(to.origin + to.pathname, base + '/oauth/auth');
  assert.equal(to.searchParams.get('scope'), 'https://www.googleapis.com/auth/business.manage');
  assert.equal(to.searchParams.get('access_type'), 'offline');
  assert.equal(to.searchParams.get('code_challenge_method'), 'S256');
  r = await screen(admin, `/callback/google?code=good-code&state=${to.searchParams.get('state')}`);
  assert.match(loc(r), /Connected with Google Business Profile/);
  const tok = seen.filter((x) => x.path === '/oauth/token').pop();
  assert.match(tok.body, /grant_type=authorization_code/);
  assert.match(tok.body, /code_verifier=/);
  page = await screen(admin, '/connections/google');
  assert.match(page.text, /Using <strong>Bakkerij Jansen \(Delft\)<\/strong>/, 'one location: used at once');
  assert.doesNotMatch(page.text, /gbp-access|gbp-refresh/);
  r = await post('/connections/google/test');
  assert.match(loc(r), /Bakkerij Jansen \(Delft\) has 3 reviews, on average 4\.5 stars/);
});

test('Google Maps (Places API): the key, the business typed by name and chosen from the list', async () => {
  await post('/connections/google-places', { api_key: 'places-key', place: 'Bakkerij Jansen Delft', language: '' });
  let page = await screen(admin, '/connections/google-places');
  assert.doesNotMatch(page.text, /places-key/);
  assert.match(page.text, /<option value="ChIJN1t_tDeuEmsRUsoyG83frY4">Bakkerij Jansen \(Markt 1, 2611 GP Delft, Nederland\)<\/option>/);
  assert.match(page.text, /Places API \(New\)/);
  let r = await post('/connections/google-places/test');
  assert.match(loc(r), /2 places found/);
  r = await post('/account/google-places', { account: PLACE });
  assert.match(loc(r), /using Bakkerij Jansen/);
  r = await post('/connections/google-places/test');
  assert.match(loc(r), /Bakkerij Jansen, 4\.6 stars from 128 reviews; 2 reviews can be shown/);
  const c = await screen(admin, '/connections');
  assert.match(c.text, /Google Maps \(Places API\)[\s\S]*?Connected/);
});

let pagePath;
test('Videos tab: the channel without a key, refresh, add by address, hide and pin', async () => {
  let r = await screen(admin, '/videos');
  assert.equal(r.status, 200, r.text);
  assert.match(r.text, /Set up YouTube/);
  assert.match(r.text, /No videos yet/);
  await post('/connections/youtube', { channel: '@hemweb', api_key: '' });
  r = await screen(admin, '/videos');
  assert.match(r.text, /without an API key/);
  assert.match(r.text, /Refresh now/);
  r = await post('/videos/refresh');
  assert.match(loc(r), /Refreshed: 2 videos from 1 list/);
  r = await screen(admin, '/videos');
  assert.match(r.text, /Building a site &lt;fast&gt; &amp; safe/);
  assert.match(r.text, /<strong>HemWeb &amp; Friends<\/strong>/);
  assert.match(r.text, /<img src="\/social-img\/[a-f0-9]{32}"/, 'thumbnails come from this site');
  assert.doesNotMatch(r.text, /ytimg\.com/);

  // a single video by its address (oEmbed gives the title)
  r = await post('/videos/add', { url: 'https://youtu.be/ccccccccc33?t=5' });
  assert.match(loc(r), /Added: A video by someone else/);
  r = await post('/videos/add', { url: 'https://example.org/watch?v=ccccccccc33' });
  assert.match(loc(r), /not the address of a YouTube video/);

  // the playlist, typed
  r = await post('/videos/settings', { uploads: '1', more: 'https://www.youtube.com/playlist?list=PLmocklist0001\nnot-a-list', limit: '20' });
  assert.match(loc(r), /Not a playlist: not-a-list/);
  r = await post('/videos/refresh');
  assert.match(loc(r), /Refreshed: 4 videos from 2 lists/);

  r = await screen(admin, '/videos');
  const id = (t) => new RegExp(`action="/admin/screen/social/videos/(\\d+)/hide"[\\s\\S]*?`).exec(r.text.slice(r.text.indexOf(t)))[1];
  const second = id('Second video');
  r = await post(`/videos/${second}/hide`, { hidden: '1' });
  assert.match(loc(r), /Hidden/);
  r = await screen(admin, '/videos?show=hidden');
  assert.match(r.text, /Second video/);
  assert.doesNotMatch(r.text, /Building a site/);
  r = await screen(admin, '/videos');
  const other = new RegExp('action="/admin/screen/social/videos/(\\d+)/pin"').exec(r.text.slice(r.text.indexOf('A video by someone else')))[1];
  await post(`/videos/${other}/pin`, { pinned: '1' });
  r = await screen(admin, '/videos?show=pinned');
  assert.match(r.text, /A video by someone else/);
  assert.match(r.text, /videos\/\d+\/delete/, 'a video added by hand can be deleted');
});

test('the YouTube videos block: thumbnails from this site, YouTube only after a click, pinned first, hidden never', async () => {
  const pg = (await admin.post('/admin/api/pages', { title: 'Our videos' })).json.page;
  const cur = (await admin.get('/admin/api/pages/' + pg.id)).json.page;
  let r = await admin.put(`/admin/api/pages/${pg.id}/draft`, { rev: cur.draft_rev, blocks: [
    { type: 'youtube-videos', data: { title: 'Watch', source: 'all', count: 10, show_dates: true, layout: 'carousel', mobile: 'scroll' } },
    { type: 'youtube-videos', data: { title: 'Tutorials', source: 'playlist', playlist: 'https://www.youtube.com/playlist?list=PLmocklist0001' } },
    { type: 'youtube-videos', data: { title: 'Nothing here', source: 'playlist', playlist: '' } },
  ] });
  assert.equal(r.status, 200, r.text);
  await admin.post(`/admin/api/pages/${pg.id}/publish`);
  pagePath = pg.path;
  const html = (await client(srv.base).get(pg.path)).text;
  const watch = html.slice(html.indexOf('>Watch<'), html.indexOf('>Tutorials<'));
  assert.match(watch, /class="b-video__frame b-video__yt" data-yt-src="https:\/\/www\.youtube-nocookie\.com\/embed\/aaaaaaaaaa1\?rel=0&amp;playsinline=1&amp;modestbranding=1&amp;autoplay=1" data-yt-title="Building a site &lt;fast&gt; &amp; safe"/);
  assert.match(watch, /<button type="button" class="b-video__play" data-yt-load aria-label="Play: Building a site &lt;fast&gt; &amp; safe">/);
  assert.ok(watch.indexOf('A video by someone else') < watch.indexOf('Building a site'), 'pinned first');
  assert.doesNotMatch(watch, /Second video/, 'hidden');
  assert.match(watch, /data-carousel/);
  assert.match(watch, /<time datetime="2026-12-01T09:00:00.000Z">/);
  assert.match(watch, /Playing a video loads it from YouTube\./);
  const tut = html.slice(html.indexOf('>Tutorials<'));
  assert.match(tut, /Building a site/, 'the playlist');
  assert.doesNotMatch(tut, /A video by someone else/);
  assert.doesNotMatch(html, /Nothing here/, 'an empty block shows nothing to visitors');
  // nothing on the page makes the browser ask YouTube or Google anything before a click
  assert.doesNotMatch(html, /<iframe/);
  for (const m of html.matchAll(/\s(?:src|srcset|poster|data)=["']([^"']+)["']/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]) || m[1].startsWith(srv.base), `loads ${m[1]}`);
  for (const m of html.matchAll(/<link[^>]+href=["']([^"']+)["']/g)) assert.ok(!/(youtube|ytimg|google)/.test(m[1]), `links ${m[1]}`);
  assert.match(html, /<img src="\/social-img\/[a-f0-9]{32}" alt="" loading="lazy">/);
  assert.match(html, /<script src="\/site-assets\/blocks\.js[^"]*" defer>/, 'the click-to-load script');
});

test('the block with nothing to show: a hint only while editing', () => {
  const block = require('../src/modules/social/features/videos').blocks['youtube-videos'];
  const ctx = (edit) => ({ edit, f: (p) => (edit ? ` data-cms-field="${p}"` : ''), h: require('../src/core/blocks').helpers, t: (x) => x, lang: 'en' });
  assert.equal(block.render({ ...block.defaults, source: 'playlist', playlist: 'nonsense' }, ctx(false)), '');
  assert.match(block.render({ ...block.defaults, source: 'playlist', playlist: '' }, ctx(true)), /Fill in the playlist in the panel/);
});

test('with an API key: playlists to tick, durations in the list and on the page', async () => {
  await post('/connections/youtube', { channel: '@hemweb', api_key: 'yt-key' });
  let r = await screen(admin, '/videos');
  assert.match(r.text, /with an API key/);
  assert.match(r.text, /<input type="checkbox" name="playlist" value="PLmocklist0001" checked> Tutorials/);
  assert.doesNotMatch(r.text, /yt-key/);
  r = await post('/videos/settings', { uploads: '1', playlist: 'PLmocklist0001', more: '', limit: '100' });
  r = await post('/videos/refresh');
  assert.match(loc(r), /Refreshed: 61 videos from 2 lists/);
  const html = (await client(srv.base).get(pagePath)).text;
  assert.match(html, /<span class="b-ytv__dur">4:13<\/span>/);
  assert.match(html, /<span class="b-ytv__dur">1:02:03<\/span>/);
  // Dutch for what visitors and admins read
  const nl = (() => { const j = require('../src/i18n/nl.json'); return { ...j.content, ...j.ui }; })();
  for (const k of ['Playing a video loads it from YouTube.', 'YouTube videos', 'Refresh now', 'Add a video', 'Videos on the site']) assert.ok(nl[k], k);
});
