'use strict';
// X (Twitter): posts as the signed-in account (API v2, OAuth 2.0 with PKCE, refresh tokens). Images are uploaded first
// (POST /2/media/upload), then the post is made (POST /2/tweets).
const API = () => String(process.env.HEMWEB_SOCIAL_X_API || 'https://api.x.com').replace(/\/+$/, '');
const AUTH = () => String(process.env.HEMWEB_SOCIAL_X_AUTH || process.env.HEMWEB_SOCIAL_X_API || 'https://x.com').replace(/\/+$/, '');
const SCOPES = 'tweet.read tweet.write users.read media.write offline.access';
const err = (status, message) => Object.assign(new Error(message), { status });

// a confidential client (a web app) signs the token request with its secret; a public one sends only its id
const basic = (creds) => (creds.client_secret ? { Authorization: 'Basic ' + Buffer.from(`${encodeURIComponent(creds.client_id)}:${encodeURIComponent(creds.client_secret)}`).toString('base64') } : {});
const tokensOf = (r) => ({ access_token: r.access_token, refresh_token: r.refresh_token, expires_at: r.expires_in ? Date.now() + r.expires_in * 1000 : undefined, scope: r.scope });
const bearer = (conn) => ({ Authorization: `Bearer ${conn.tokens.access_token}` });
async function file(conn, post, url) {
  if (typeof post.file === 'function') { const f = await post.file(url); if (f) return f; }
  const r = await conn.http(url, { raw: true, timeout: 30000 });
  if (!r.ok) throw err(502, `The image ${url} could not be fetched (${r.status})`);
  return { buffer: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || 'image/jpeg' };
}
const withLink = (text, link) => (link && !String(text || '').includes(link) ? [text, link].filter(Boolean).join(' ') : String(text || ''));

module.exports = {
  id: 'x', name: 'X (Twitter)', brand: 'x',
  docs: 'https://console.x.com',
  help: 'Posting on X needs a paid X API account: X bills per use (at the end of 2026 about $0.015 per post, and about $0.20 for a post with a link); buy credits in the X Developer Console first.\n' +
    'In the Developer Console make a project and an app, open its User authentication settings and choose OAuth 2.0, type of app “Web App, Automated App or Bot”, permissions “Read and write”.\n' +
    'Give X the address below as callback URI and your site as website, save, and copy the OAuth 2.0 Client ID and Client Secret into the fields here.\n' +
    'Then connect: you sign in on X with the account the site should post as.',
  fields: [
    { name: 'client_id', label: 'OAuth 2.0 Client ID' },
    { name: 'client_secret', label: 'OAuth 2.0 Client Secret', secret: true },
  ],
  optional: ['client_secret'],
  limits: { text: 280, images: 4, link: false, urlLength: 23 },
  compose: (post) => withLink(post.text, post.link),

  oauth: {
    pkce: true,
    authorizeUrl: ({ creds, redirectUri, state, codeChallenge }) => `${AUTH()}/i/oauth2/authorize?${new URLSearchParams({ response_type: 'code', client_id: creds.client_id, redirect_uri: redirectUri, scope: SCOPES, state, code_challenge: codeChallenge, code_challenge_method: 'S256' })}`,
    async exchange({ creds, code, redirectUri, codeVerifier, http }) {
      return tokensOf(await http(`${API()}/2/oauth2/token`, { method: 'POST', headers: basic(creds), form: { code, grant_type: 'authorization_code', client_id: creds.client_id, redirect_uri: redirectUri, code_verifier: codeVerifier } }));
    },
    // X gives a new refresh token with every refresh (the old one stops working)
    async refresh({ creds, tokens, http }) {
      return tokensOf(await http(`${API()}/2/oauth2/token`, { method: 'POST', headers: basic(creds), form: { refresh_token: tokens.refresh_token, grant_type: 'refresh_token', client_id: creds.client_id } }));
    },
  },

  async test(conn) {
    const me = await conn.http(`${API()}/2/users/me`, { headers: bearer(conn) });
    return { message: `X: signed in as @${me.data.username}.` };
  },

  async publish(conn, post) {
    const ids = [];
    for (const u of (post.images && post.images.length ? post.images : post.image ? [post.image] : []).slice(0, 4)) {
      const f = await file(conn, post, u);
      const fd = new FormData();
      fd.append('media', new Blob([f.buffer], { type: f.type }), u.split('/').pop() || 'image');
      fd.append('media_category', 'tweet_image');
      const r = await conn.http(`${API()}/2/media/upload`, { method: 'POST', headers: bearer(conn), body: fd, timeout: 60000 });
      ids.push(String(r.data.id));
    }
    const r = await conn.http(`${API()}/2/tweets`, { method: 'POST', headers: bearer(conn), json: { text: withLink(post.text, post.link), ...(ids.length ? { media: { media_ids: ids } } : {}) } });
    return { id: String(r.data.id), url: `https://x.com/i/web/status/${r.data.id}` };
  },
};
