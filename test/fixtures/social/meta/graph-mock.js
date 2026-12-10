'use strict';
// A made-up Meta Graph API (v27.0) for the Facebook and Instagram connectors' tests: the OAuth token exchanges, the
// Pages with their tokens, ratings, posts, photos and Instagram media containers. Every call made with a token must
// carry the right appsecret_proof (as with "Require App Secret" on in the app); a call that does not is refused.
const http = require('http');
const crypto = require('crypto');

const APP = { id: '1111222233334444', secret: 'meta-app-secret-value', name: 'HemWeb Social' };
const V = '/v27.0';
const TOKENS = { app: 'app-token-1', short: 'short-user-token', long: 'long-user-token', pageA: 'page-a-token', pageB: 'page-b-token' };
const proof = (t) => crypto.createHmac('sha256', APP.secret).update(t).digest('hex');

function start() {
  const calls = [];
  const state = { ratings: 'ok', containers: {}, nextId: 1, posts: [], igStatus: null };
  const fail = (res, status, error) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error })); };
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const q = Object.fromEntries(u.searchParams);
      const form = req.headers['content-type'] === 'application/x-www-form-urlencoded' ? Object.fromEntries(new URLSearchParams(body)) : {};
      const token = (/^Bearer (.+)$/.exec(req.headers.authorization || '') || [])[1] || '';
      const call = { method: req.method, path: u.pathname.replace(V, ''), query: q, form, token, proofOk: !token || q.appsecret_proof === proof(token) };
      calls.push(call);
      const j = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (!u.pathname.startsWith(V + '/')) return fail(res, 404, { message: 'Unknown version', code: 100 });
      if (q.access_token) return fail(res, 400, { message: 'The test wants tokens in the Authorization header', code: 100 });
      if (token && !call.proofOk) return fail(res, 400, { message: 'Invalid appsecret_proof provided in the API argument', type: 'GraphMethodException', code: 100 });
      const p = call.path, m = req.method;

      if (p === '/oauth/access_token') {
        if (q.client_id !== APP.id || q.client_secret !== APP.secret) return fail(res, 400, { message: 'Error validating client secret.', type: 'OAuthException', code: 1 });
        if (q.grant_type === 'client_credentials') return j({ access_token: TOKENS.app, token_type: 'bearer' });
        if (q.grant_type === 'fb_exchange_token') return q.fb_exchange_token === TOKENS.short ? j({ access_token: TOKENS.long, token_type: 'bearer', expires_in: 5183944 }) : fail(res, 400, { message: 'Invalid OAuth access token.', code: 190 });
        if (q.code === 'good-code' && /\/callback\/(facebook|instagram)$/.test(q.redirect_uri || '')) return j({ access_token: TOKENS.short, token_type: 'bearer', expires_in: 5400 });
        return fail(res, 400, { message: 'This authorization code has been used.', type: 'OAuthException', code: 100 });
      }
      if (p === '/app') return token === TOKENS.app ? j({ id: APP.id, name: APP.name }) : fail(res, 400, { message: 'Invalid OAuth access token.', code: 190 });
      if (token === 'expired-token') return fail(res, 400, { message: 'Error validating access token: Session has expired.', type: 'OAuthException', code: 190, error_subcode: 463 });

      // the signed-in person (only with the long-lived token: the short one must have been exchanged)
      if (p.startsWith('/me')) {
        if (token !== TOKENS.long) return fail(res, 400, { message: 'Invalid OAuth access token.', code: 190 });
        if (p === '/me') return j({ id: 'u1', name: 'Chris' });
        if (p === '/me/permissions') return j({ data: [{ permission: 'pages_show_list', status: 'granted' }, { permission: 'pages_read_engagement', status: 'granted' }, { permission: 'pages_manage_posts', status: 'granted' }, { permission: 'pages_read_user_content', status: 'declined' }, { permission: 'instagram_basic', status: 'granted' }, { permission: 'instagram_content_publish', status: 'granted' }, { permission: 'business_management', status: 'granted' }] });
        if (p === '/me/accounts') {
          const ig = String(q.fields || '').includes('instagram_business_account');
          // two pages of results: the connector follows the cursor
          if (q.after !== 'cursor-2') return j({ data: [{ id: 'pageA', name: 'Bierbaas Delft', access_token: TOKENS.pageA, picture: { data: { url: 'https://scontent.example/pa.jpg' } }, tasks: ['MANAGE', 'CREATE_CONTENT'], ...(ig ? { instagram_business_account: { id: 'ig1', username: 'bierbaas', profile_picture_url: 'https://scontent.example/ig1.jpg' } } : {}) }], paging: { cursors: { before: 'c1', after: 'cursor-2' }, next: 'https://graph.example/next' } });
          return j({ data: [{ id: 'pageB', name: 'HemWeb', access_token: TOKENS.pageB, picture: { data: { url: 'https://scontent.example/pb.jpg' } } }], paging: { cursors: { before: 'cursor-2', after: 'c3' } } });
        }
      }

      // Facebook Pages (with their own token)
      const page = /^\/(page[AB])(\/.*)?$/.exec(p);
      if (page) {
        if (token !== TOKENS[page[1]]) return fail(res, 400, { message: 'A Page access token is required', code: 190 });
        const sub = page[2] || '';
        if (!sub) return j({ id: page[1], name: page[1] === 'pageA' ? 'Bierbaas Delft' : 'HemWeb', followers_count: 321 });
        if (sub === '/ratings') {
          if (state.ratings === 'deprecated') return fail(res, 400, { message: '(#12) recommendations is deprecated for versions v22.0 and higher', code: 12 });
          if (state.ratings === 'nofield' && String(q.fields).includes('comments')) return fail(res, 400, { message: '(#100) Tried accessing nonexisting field (comments)', code: 100 });
          if (q.after === 'r2') return j({ data: [{ created_time: '2026-10-01T08:00:00+0000', recommendation_type: 'negative', review_text: 'Too busy on Friday', reviewer: { id: 'u9', name: 'Piet' }, open_graph_story: { id: 'story-3' } }] });
          return j({
            data: [
              { created_time: '2026-12-01T10:30:00+0000', recommendation_type: 'positive', review_text: 'Best beer in Delft!', has_rating: false, has_review: true, reviewer: { id: 'u7', name: 'Anna de Vries' }, open_graph_story: { id: 'story-1', comments: { data: [{ from: { id: 'u8' }, message: 'Agreed!' }, { from: { id: 'pageA' }, message: 'Thank you, Anna!' }] } } },
              { created_time: '2026-11-15T09:00:00+0000', recommendation_type: 'positive', review_text: 'Lovely staff', has_rating: true, rating: 4, open_graph_story: { id: 'story-2' } },
              { created_time: '2026-11-10T09:00:00+0000', has_rating: false, has_review: false, open_graph_story: { id: 'story-x' } },
            ],
            paging: { cursors: { after: 'r2' }, next: 'https://graph.example/next' },
          });
        }
        if (sub === '/posts' && m === 'GET') return j({ data: [
          { id: 'pageA_1', message: 'New tap list', permalink_url: 'https://www.facebook.com/bierbaas/posts/1', full_picture: 'https://scontent.example/p1.jpg', created_time: '2026-12-09T18:00:00+0000', reactions: { data: [], summary: { total_count: 42 } }, comments: { data: [], summary: { total_count: 5 } } },
          { id: 'pageA_2', story: 'Bierbaas Delft updated their cover photo.', created_time: '2026-12-01T12:00:00+0000', attachments: { data: [{ media_type: 'video', url: 'https://www.facebook.com/bierbaas/videos/9' }] } },
        ].slice(0, +q.limit || 25) });
        if (sub === '/feed' && m === 'POST') { const id = `pageA_${100 + state.nextId++}`; state.posts.push({ id, ...form }); return j({ id }); }
        if (sub === '/photos' && m === 'POST') {
          const id = `photo${state.nextId++}`;
          state.posts.push({ id, photo: true, ...form });
          return j(form.published === 'false' ? { id } : { id, post_id: `pageA_${id}` });
        }
      }
      if (/^\/pageA_\d+/.test(p) && m === 'GET') return token === TOKENS.pageA ? j({ id: p.slice(1), permalink_url: `https://www.facebook.com/bierbaas/posts/${p.slice(7)}` }) : fail(res, 400, { message: 'token', code: 190 });

      // Instagram (with the linked Page's token)
      if (p.startsWith('/ig1') || p.startsWith('/cont') || p.startsWith('/igm')) {
        if (token !== TOKENS.pageA) return fail(res, 400, { message: 'Invalid OAuth access token.', code: 190 });
        if (p === '/ig1') return j({ id: 'ig1', username: 'bierbaas', media_count: 12 });
        if (p === '/ig1/media' && m === 'GET') return j({ data: [
          { id: 'igm1', caption: 'Friday!', media_type: 'IMAGE', media_url: 'https://scontent.example/igm1.jpg', permalink: 'https://www.instagram.com/p/AAA/', timestamp: '2026-12-08T20:00:00+0000', like_count: 17, comments_count: 3 },
          { id: 'igm2', caption: 'Brewing', media_type: 'VIDEO', media_url: 'https://video.example/igm2.mp4', thumbnail_url: 'https://scontent.example/igm2.jpg', permalink: 'https://www.instagram.com/reel/BBB/', timestamp: '2026-12-07T20:00:00+0000', like_count: 8, comments_count: 0 },
        ].slice(0, +q.limit || 25) });
        if (p === '/ig1/media' && m === 'POST') {
          const id = `cont${state.nextId++}`;
          state.containers[id] = { ...form, polls: 0 };
          return j({ id });
        }
        const c = /^\/(cont\d+)$/.exec(p);
        if (c && state.containers[c[1]]) {
          const ct = state.containers[c[1]];
          ct.polls++;
          if (state.igStatus) return j({ id: c[1], status_code: state.igStatus, status: 'Error: The image format is not supported.' });
          return j({ id: c[1], status_code: ct.polls < 2 ? 'IN_PROGRESS' : 'FINISHED' });
        }
        if (p === '/ig1/media_publish' && m === 'POST') {
          const ct = state.containers[form.creation_id];
          if (!ct || ct.polls < 2) return fail(res, 400, { message: 'Media ID is not available', code: 9007, error_subcode: 2207027 });
          return j({ id: 'igm9' });
        }
        if (p === '/igm9') return j({ id: 'igm9', permalink: 'https://www.instagram.com/p/NEW/' });
      }
      fail(res, 404, { message: `Unknown path ${m} ${p}`, code: 803 });
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => {
    const base = `http://127.0.0.1:${srv.address().port}`;
    resolve({ base, graph: base + V, dialog: base + '/dialog/oauth', calls, state, close: () => new Promise((r) => srv.close(r)) });
  }));
}

module.exports = { start, APP, TOKENS, proof };
