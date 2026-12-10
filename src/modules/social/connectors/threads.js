'use strict';
// Threads (Meta): posts as the signed-in Threads profile (Threads API). A post is made in two steps: a container (text,
// an image or a carousel; Threads fetches images from this site), then publishing it. The sign-in is a long-lived
// token (60 days) that is renewed before it runs out.
const API = () => String(process.env.HEMWEB_SOCIAL_THREADS_API || 'https://graph.threads.net').replace(/\/+$/, '');
const WWW = () => String(process.env.HEMWEB_SOCIAL_THREADS_AUTH || process.env.HEMWEB_SOCIAL_THREADS_API || 'https://threads.net').replace(/\/+$/, '');
const V = 'v1.0';
const err = (status, message) => Object.assign(new Error(message), { status });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const WAIT = () => +process.env.HEMWEB_SOCIAL_THREADS_WAIT_MS || 3000;
// connect.js renews a sign-in that has a refresh token; Threads renews the long-lived token itself
const tokensOf = (r, userId) => ({ access_token: r.access_token, refresh_token: r.access_token, user_id: userId, expires_at: Date.now() + (r.expires_in || 5184000) * 1000 });
const withLink = (text, link) => (link && !String(text || '').includes(link) ? [text, link].filter(Boolean).join('\n\n') : String(text || ''));

async function container(conn, user, form) {
  const r = await conn.http(`${API()}/${V}/${user}/threads`, { method: 'POST', form: { ...form, access_token: conn.tokens.access_token } });
  return String(r.id);
}
// a container with images is ready after Threads fetched them (usually seconds; Meta advises up to 30)
async function ready(conn, id) {
  for (let i = 0; i < 20; i++) {
    const s = await conn.http(`${API()}/${V}/${id}`, { query: { fields: 'status,error_message', access_token: conn.tokens.access_token } });
    if (s.status === 'FINISHED' || s.status === 'PUBLISHED') return;
    if (s.status === 'ERROR' || s.status === 'EXPIRED') throw err(400, `Threads: ${s.error_message || 'the post could not be prepared'}`);
    await wait(WAIT());
  }
  throw err(502, 'Threads took too long to prepare the post');
}

module.exports = {
  id: 'threads', name: 'Threads', brand: 'threads',
  docs: 'https://developers.facebook.com/apps',
  help: 'Make an app at developers.facebook.com/apps with the use case “Access the Threads API” and add the permissions threads_basic and threads_content_publish.\n' +
    'Under the use case’s Settings give the address below as Redirect Callback URL (and as uninstall and delete callback), and copy the Threads app ID and Threads app secret into the fields here.\n' +
    'While the app is not reviewed by Meta, add your Threads profile under App roles → Roles → Threads Testers and accept the invitation in Threads (Settings → Account → Website permissions); then connect.\n' +
    'Images are fetched by Threads from this site, so the site must be reachable on https. Up to 500 characters; free.',
  fields: [
    { name: 'app_id', label: 'Threads app ID' },
    { name: 'app_secret', label: 'Threads app secret', secret: true },
  ],
  limits: { text: 500, images: 20, link: false },
  compose: (post) => withLink(post.text, post.link),

  oauth: {
    authorizeUrl: ({ creds, redirectUri, state }) => `${WWW()}/oauth/authorize?${new URLSearchParams({ client_id: creds.app_id, redirect_uri: redirectUri, scope: 'threads_basic,threads_content_publish', response_type: 'code', state })}`,
    // a code → a short-lived token (an hour) → a long-lived one (60 days)
    async exchange({ creds, code, redirectUri, http }) {
      const s = await http(`${API()}/oauth/access_token`, { method: 'POST', form: { client_id: creds.app_id, client_secret: creds.app_secret, grant_type: 'authorization_code', redirect_uri: redirectUri, code } });
      const l = await http(`${API()}/access_token`, { query: { grant_type: 'th_exchange_token', client_secret: creds.app_secret, access_token: s.access_token } });
      return tokensOf(l, String(s.user_id || ''));
    },
    async refresh({ tokens, http }) {
      return tokensOf(await http(`${API()}/refresh_access_token`, { query: { grant_type: 'th_refresh_token', access_token: tokens.access_token } }), tokens.user_id);
    },
  },

  async test(conn) {
    const me = await conn.http(`${API()}/${V}/me`, { query: { fields: 'id,username', access_token: conn.tokens.access_token } });
    return { message: `Threads: signed in as @${me.username}.` };
  },

  async publish(conn, post) {
    const user = (conn.tokens && conn.tokens.user_id) || 'me';
    const text = withLink(post.text, post.link);
    const images = (post.images && post.images.length ? post.images : post.image ? [post.image] : []).slice(0, 20);
    let id;
    if (!images.length) id = await container(conn, user, { media_type: 'TEXT', text, ...(post.link ? { link_attachment: post.link } : {}) });
    else if (images.length === 1) id = await container(conn, user, { media_type: 'IMAGE', image_url: images[0], text });
    else {
      const children = [];
      for (const u of images) children.push(await container(conn, user, { media_type: 'IMAGE', image_url: u, is_carousel_item: 'true' }));
      for (const c of children) await ready(conn, c);
      id = await container(conn, user, { media_type: 'CAROUSEL', children: children.join(','), text });
    }
    if (images.length) await ready(conn, id);
    const p = await conn.http(`${API()}/${V}/${user}/threads_publish`, { method: 'POST', form: { creation_id: id, access_token: conn.tokens.access_token } });
    let url = '';
    try { url = (await conn.http(`${API()}/${V}/${p.id}`, { query: { fields: 'permalink', access_token: conn.tokens.access_token } })).permalink || ''; } catch { /* posted; the address is a nicety */ }
    return { id: String(p.id), url };
  },
};
