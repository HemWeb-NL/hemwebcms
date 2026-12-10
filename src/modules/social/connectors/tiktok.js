'use strict';
// TikTok: the post's images as a photo post on the signed-in account (Content Posting API, Direct Post, PULL_FROM_URL:
// TikTok fetches the images from this site, whose address must be verified in the app). Videos are not posted.
const API = () => String(process.env.HEMWEB_SOCIAL_TIKTOK_API || 'https://open.tiktokapis.com').replace(/\/+$/, '');
const WWW = () => String(process.env.HEMWEB_SOCIAL_TIKTOK_AUTH || process.env.HEMWEB_SOCIAL_TIKTOK_API || 'https://www.tiktok.com').replace(/\/+$/, '');
const err = (status, message) => Object.assign(new Error(message), { status });
const tokensOf = (r, old = {}) => ({ access_token: r.access_token, refresh_token: r.refresh_token || old.refresh_token, open_id: r.open_id || old.open_id,
  expires_at: r.expires_in ? Date.now() + r.expires_in * 1000 : undefined, scope: r.scope });
const bearer = (conn) => ({ Authorization: `Bearer ${conn.tokens.access_token}` });
const PRIVACY = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];
// TikTok answers 200 with error.code other than "ok" for some failures
function ok(r) {
  if (r && r.error && r.error.code && r.error.code !== 'ok') throw err(400, `TikTok: ${r.error.message || r.error.code}`);
  return (r && r.data) || {};
}
// the token endpoint answers { error, error_description } (sometimes with 200)
function tok(r) {
  if (r && typeof r.error === 'string' && r.error) throw err(400, `TikTok: ${r.error_description || r.error}`);
  return r || {};
}
const creator = (conn) => conn.http(`${API()}/v2/post/publish/creator_info/query/`, { method: 'POST', headers: bearer(conn), json: {} }).then(ok);
const withLink = (text, link) => (link && !String(text || '').includes(link) ? [text, link].filter(Boolean).join('\n\n') : String(text || ''));

module.exports = {
  id: 'tiktok', name: 'TikTok', brand: 'tiktok',
  docs: 'https://developers.tiktok.com/apps',
  help: 'Make an app at developers.tiktok.com (a developer account is free), add the products Login Kit and Content Posting API, switch on Direct Post and ask for the scopes user.info.basic and video.publish.\n' +
    'Give TikTok the address below as redirect URI, and verify this site’s domain (or the /uploads/ address) under URL properties: TikTok only takes photos from verified addresses.\n' +
    'Copy the Client key and Client secret into the fields here, save and connect.\n' +
    'Until TikTok has audited the app, it can only post to an account that is set to private, and the posts are only visible to you. After the audit you choose who sees the posts below. Every post needs at least one image (JPG or WebP); videos are not posted from here.',
  fields: [
    { name: 'client_key', label: 'Client key' },
    { name: 'client_secret', label: 'Client secret', secret: true },
    { name: 'privacy', label: 'Who sees the posts', placeholder: 'SELF_ONLY', hint: 'PUBLIC_TO_EVERYONE, FOLLOWER_OF_CREATOR, MUTUAL_FOLLOW_FRIENDS or SELF_ONLY (only you; the only choice before TikTok’s audit)' },
  ],
  optional: ['privacy'],
  limits: { text: 4000, title: 90, images: 35, needsImage: true, link: false },
  compose: (post) => withLink(post.text, post.link),

  oauth: {
    authorizeUrl: ({ creds, redirectUri, state }) => `${WWW()}/v2/auth/authorize/?${new URLSearchParams({ client_key: creds.client_key, scope: 'user.info.basic,video.publish', response_type: 'code', redirect_uri: redirectUri, state })}`,
    async exchange({ creds, code, redirectUri, http }) {
      return tokensOf(tok(await http(`${API()}/v2/oauth/token/`, { method: 'POST', form: { client_key: creds.client_key, client_secret: creds.client_secret, code, grant_type: 'authorization_code', redirect_uri: redirectUri } })));
    },
    async refresh({ creds, tokens, http }) {
      return tokensOf(tok(await http(`${API()}/v2/oauth/token/`, { method: 'POST', form: { client_key: creds.client_key, client_secret: creds.client_secret, grant_type: 'refresh_token', refresh_token: tokens.refresh_token } })), tokens);
    },
  },

  async test(conn) {
    const c = await creator(conn);
    return { message: `TikTok: signed in as @${c.creator_username || c.creator_nickname}; may post as ${(c.privacy_level_options || []).join(', ') || 'nothing yet'}.` };
  },

  async publish(conn, post) {
    const images = (post.images && post.images.length ? post.images : post.image ? [post.image] : []).slice(0, 35);
    if (!images.length) throw err(400, 'TikTok needs at least one image for a photo post');
    const c = await creator(conn);
    const options = c.privacy_level_options || [];
    // the site owner's choice when TikTok allows it, else the most private one allowed
    const want = String(conn.creds.privacy || '').trim().toUpperCase();
    const privacy = options.includes(want) ? want : options.includes('SELF_ONLY') ? 'SELF_ONLY' : [...PRIVACY].reverse().find((p) => options.includes(p));
    if (!privacy) throw err(403, 'TikTok does not let this account post right now (no privacy option allowed)');
    const r = ok(await conn.http(`${API()}/v2/post/publish/content/init/`, { method: 'POST', headers: { ...bearer(conn), 'Content-Type': 'application/json; charset=UTF-8' }, json: {
      post_info: { title: String(post.title || '').slice(0, 90), description: withLink(post.text, post.link).slice(0, 4000), privacy_level: privacy, disable_comment: false, auto_add_music: true },
      source_info: { source: 'PULL_FROM_URL', photo_cover_index: 0, photo_images: images },
      post_mode: 'DIRECT_POST', media_type: 'PHOTO',
    } }));
    // TikTok processes the post on its own: there is no address yet, only the id to follow it
    const user = c.creator_username ? `https://www.tiktok.com/@${c.creator_username}` : '';
    return { id: String(r.publish_id), url: user };
  },
};
