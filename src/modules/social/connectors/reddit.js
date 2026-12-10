'use strict';
// Reddit: submits a link post (or a text post when there is no link) to the subreddit set for the connection, as the
// signed-in account (OAuth "web app", scopes submit identity, permanent: a refresh token). Reddit wants a User-Agent
// that names the app and the Reddit user.
const WWW = () => String(process.env.HEMWEB_SOCIAL_REDDIT_API || 'https://www.reddit.com').replace(/\/+$/, '');
const API = () => String(process.env.HEMWEB_SOCIAL_REDDIT_API || 'https://oauth.reddit.com').replace(/\/+$/, '');
const err = (status, message) => Object.assign(new Error(message), { status });
let VERSION = '1';
try { VERSION = require('../../../core/config').CMS_VERSION || VERSION; } catch { /* outside the CMS (tests of the file alone) */ }

const userAgent = (creds) => `web:hemweb-cms:v${VERSION} (by /u/${String(creds.username || 'unknown').replace(/^\/?u\//, '')})`;
const basic = (creds) => 'Basic ' + Buffer.from(`${creds.client_id}:${creds.client_secret}`).toString('base64');
const tokensOf = (r, old = {}) => ({ access_token: r.access_token, refresh_token: r.refresh_token || old.refresh_token, expires_at: r.expires_in ? Date.now() + r.expires_in * 1000 : undefined, scope: r.scope });
const headers = (conn) => ({ Authorization: `Bearer ${conn.tokens.access_token}`, 'User-Agent': userAgent(conn.creds) });
// "r/name", "/r/name/", an address or just the name → name
function subreddit(conn) {
  const v = String((conn.settings && conn.settings.subreddit) || conn.creds.subreddit || '').trim()
    .replace(/^https?:\/\/(www\.|old\.)?reddit\.com/i, '').replace(/^\/?r\//i, '').replace(/\/.*$/, '');
  if (!/^[A-Za-z0-9_]{2,21}$/.test(v)) throw err(400, 'Reddit: fill in the subreddit to post in (like r/yourcommunity) under Social media → Connections → Reddit');
  return v;
}
const firstLine = (s) => String(s || '').split('\n').map((x) => x.trim()).find(Boolean) || '';

module.exports = {
  id: 'reddit', name: 'Reddit', brand: 'reddit',
  docs: 'https://www.reddit.com/prefs/apps',
  help: 'Reddit lets new apps use its API only after approval: request access for your use under Reddit’s Responsible Builder Policy (see the Data API wiki on reddit.com) before you start. Non-commercial use within 100 requests a minute is free.\n' +
    'Then sign in to Reddit, open reddit.com/prefs/apps, choose “create another app…”, type “web app” and give the address below as redirect uri.\n' +
    'Copy the id under the app’s name (Client ID) and the secret, and fill in your Reddit username and the subreddit to post in. Then connect and allow “submit” and “identity”.\n' +
    'Keep to the rules of the subreddit: many do not allow links to your own site. Posts get a title (the Title field of a post, or its first line); images are not posted.',
  fields: [
    { name: 'client_id', label: 'Client ID' },
    { name: 'client_secret', label: 'Secret', secret: true },
    { name: 'username', label: 'Your Reddit username', placeholder: 'u/yourname', hint: 'Part of how the site introduces itself to Reddit, as Reddit asks' },
    { name: 'subreddit', label: 'Subreddit', placeholder: 'r/yourcommunity' },
  ],
  limits: { text: 40000, title: 300, images: 0, link: true },
  compose: (post) => String(post.text || ''),

  oauth: {
    authorizeUrl: ({ creds, redirectUri, state }) => `${WWW()}/api/v1/authorize?${new URLSearchParams({ client_id: creds.client_id, response_type: 'code', state, redirect_uri: redirectUri, duration: 'permanent', scope: 'submit identity' })}`,
    async exchange({ creds, code, redirectUri, http }) {
      return tokensOf(await http(`${WWW()}/api/v1/access_token`, { method: 'POST', headers: { Authorization: basic(creds), 'User-Agent': userAgent(creds) }, form: { grant_type: 'authorization_code', code, redirect_uri: redirectUri } }));
    },
    async refresh({ creds, tokens, http }) {
      return tokensOf(await http(`${WWW()}/api/v1/access_token`, { method: 'POST', headers: { Authorization: basic(creds), 'User-Agent': userAgent(creds) }, form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token } }), tokens);
    },
  },

  async test(conn) {
    const me = await conn.http(`${API()}/api/v1/me`, { headers: headers(conn) });
    return { message: `Reddit: signed in as u/${me.name}; posts go to r/${subreddit(conn)}.` };
  },

  async publish(conn, post) {
    const sr = subreddit(conn);
    const title = String(post.title || firstLine(post.text) || post.link || '').slice(0, 300);
    if (!title) throw err(400, 'Reddit: a post needs a title');
    const form = { sr, title, api_type: 'json', resubmit: 'true', sendreplies: 'true',
      ...(post.link ? { kind: 'link', url: post.link } : { kind: 'self', text: String(post.text || '') }) };
    const r = await conn.http(`${API()}/api/submit`, { method: 'POST', headers: headers(conn), form });
    const j = (r && r.json) || {};
    if (j.errors && j.errors.length) throw err(400, `Reddit: ${j.errors.map((e) => (Array.isArray(e) ? e[1] || e[0] : String(e))).join('; ')}`);
    const d = j.data || {};
    if (!d.id && !d.name) throw err(502, 'Reddit did not say what it made of the post');
    return { id: d.name || `t3_${d.id}`, url: d.url || '' };
  },
};
