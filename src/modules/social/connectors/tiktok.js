'use strict';
// TikTok: the post's images as a photo post on the signed-in account (Content Posting API, PULL_FROM_URL: TikTok fetches
// the images from this site, whose address must be verified in the app). Videos are not posted. Two ways (field "mode"):
//   draft   post_mode MEDIA_UPLOAD (scope video.upload): the photos land in the TikTok inbox of the account, where the
//           owner finishes the post in the app (music, who sees it). Works for apps TikTok has not audited.
//   direct  post_mode DIRECT_POST (scope video.publish): posted at once, with the privacy level chosen here; until the
//           audit only to a private account and only visible to its owner.
// The sign-in decides in the end: a token without video.publish (most connections moved from elsewhere have only
// video.upload) sends drafts even when "Post directly" is chosen, and the connection page says so; one with only
// video.publish posts directly. Changing the mode asks for another scope, so the owner connects again. Docs (Dec 2026):
// https://developers.tiktok.com/doc/content-posting-api-reference-photo-post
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
const userInfo = (conn) => conn.http(`${API()}/v2/user/info/`, { headers: bearer(conn), query: { fields: 'open_id,display_name' } }).then(ok);
const modeOf = (creds) => (String((creds && creds.mode) || '').trim() === 'direct' ? 'direct' : 'draft');
const SCOPE = { draft: 'video.upload', direct: 'video.publish' };
// the way that is used: the one chosen when the sign-in allows it, else the one it does allow
const scopesOf = (tokens) => String((tokens && tokens.scope) || '').split(/[,\s]+/).filter(Boolean);
function needScope(conn) {
  const want = modeOf(conn.creds), scopes = scopesOf(conn.tokens);
  if (!scopes.length) return want;   // TikTok did not say: as chosen
  if (scopes.includes(SCOPE[want])) return want;
  const other = want === 'draft' ? 'direct' : 'draft';
  if (scopes.includes(SCOPE[other])) return other;
  throw err(409, 'TikTok: the sign-in allows neither drafts (video.upload) nor posting directly (video.publish). Connect again under Social media → Connections.');
}
// for the connection page: what the sign-in allows, when it differs from what is chosen
function statusNote(conn) {
  if (!conn.tokens || !conn.tokens.access_token) return '';
  const scopes = scopesOf(conn.tokens), want = modeOf(conn.creds);
  if (!scopes.length || scopes.includes(SCOPE[want])) return '';
  if (want === 'direct' && scopes.includes(SCOPE.draft)) return 'This sign-in only allows drafts (video.upload), so posts go to your TikTok inbox to finish in the app. To post directly, TikTok must allow video.publish for your app: then connect again.';
  if (want === 'draft' && scopes.includes(SCOPE.direct)) return 'This sign-in only allows posting directly (video.publish), so posts are published at once. Connect again to send drafts.';
  return '';
}
const withLink = (text, link) => (link && !String(text || '').includes(link) ? [text, link].filter(Boolean).join('\n\n') : String(text || ''));

module.exports = {
  id: 'tiktok', name: 'TikTok', brand: 'tiktok',
  docs: 'https://developers.tiktok.com/apps',
  help: 'Make an app at developers.tiktok.com (a developer account is free) and add the products Login Kit and Content Posting API. Ask for the scope user.info.basic, and video.upload to send drafts or video.publish (with Direct Post switched on) to post directly.\n' +
    'Give TikTok the address below as redirect URI, and verify this site’s domain (or the /uploads/ address) under URL properties: TikTok only takes photos from verified addresses.\n' +
    'Copy the Client key and Client secret into the fields here, choose how to post, save and connect. After changing how to post, connect again.\n' +
    'Until TikTok has audited your app, drafts are the way to go: the photos arrive in your TikTok inbox and you finish the post in the TikTok app (at most 5 waiting drafts a day). Posting directly then only works for an account that is set to private, and only you see the posts. After the audit you choose who sees them. Every post needs at least one image; videos are not posted from here.',
  fields: [
    { name: 'client_key', label: 'Client key' },
    { name: 'client_secret', label: 'Client secret', secret: true },
    { name: 'mode', label: 'How to post', options: [['draft', 'Send to TikTok as a draft (you finish it in the app)'], ['direct', 'Post directly']],
      hint: 'Apps that TikTok has not audited can only send drafts or post privately.' },
    { name: 'privacy', label: 'Who sees the posts', placeholder: 'SELF_ONLY', hint: 'Only when posting directly: PUBLIC_TO_EVERYONE, FOLLOWER_OF_CREATOR, MUTUAL_FOLLOW_FRIENDS or SELF_ONLY (only you; the only choice before TikTok’s audit)' },
  ],
  optional: ['privacy', 'mode'],
  // format: the 9:16 images of a post source (SOURCES.md)
  limits: { text: 4000, title: 90, images: 35, needsImage: true, link: false, format: 'tall' },
  compose: (post) => withLink(post.text, post.link),

  oauth: {
    authorizeUrl: ({ creds, redirectUri, state }) => `${WWW()}/v2/auth/authorize/?${new URLSearchParams({ client_key: creds.client_key, scope: `user.info.basic,${SCOPE[modeOf(creds)]}`, response_type: 'code', redirect_uri: redirectUri, state })}`,
    async exchange({ creds, code, redirectUri, http }) {
      return tokensOf(tok(await http(`${API()}/v2/oauth/token/`, { method: 'POST', form: { client_key: creds.client_key, client_secret: creds.client_secret, code, grant_type: 'authorization_code', redirect_uri: redirectUri } })));
    },
    async refresh({ creds, tokens, http }) {
      return tokensOf(tok(await http(`${API()}/v2/oauth/token/`, { method: 'POST', form: { client_key: creds.client_key, client_secret: creds.client_secret, grant_type: 'refresh_token', refresh_token: tokens.refresh_token } })), tokens);
    },
  },

  statusNote,
  async test(conn) {
    if (needScope(conn) === 'draft') {
      const u = (await userInfo(conn)).user || {};
      const only = modeOf(conn.creds) === 'direct' ? ' (this sign-in only allows drafts)' : '';
      return { message: `TikTok: signed in as ${u.display_name || u.open_id || 'your account'}; posts arrive in your TikTok inbox as drafts to finish in the app${only}.` };
    }
    const c = await creator(conn);
    return { message: `TikTok: signed in as @${c.creator_username || c.creator_nickname}; may post as ${(c.privacy_level_options || []).join(', ') || 'nothing yet'}.` };
  },

  async publish(conn, post) {
    const images = (post.images && post.images.length ? post.images : post.image ? [post.image] : []).slice(0, 35);
    if (!images.length) throw err(400, 'TikTok needs at least one image for a photo post');
    const title = String(post.title || '').slice(0, 90), description = withLink(post.text, post.link).slice(0, 4000);
    if (needScope(conn) === 'draft') {
      // to the account's TikTok inbox: the owner gets a notification and finishes the post in the app
      const r = ok(await conn.http(`${API()}/v2/post/publish/content/init/`, { method: 'POST', headers: { ...bearer(conn), 'Content-Type': 'application/json; charset=UTF-8' }, json: {
        post_info: { title, description },
        source_info: { source: 'PULL_FROM_URL', photo_cover_index: 0, photo_images: images },
        post_mode: 'MEDIA_UPLOAD', media_type: 'PHOTO',
      } }));
      return { id: String(r.publish_id), url: '', note: 'Sent to TikTok as a draft: open the notification in the TikTok app to finish the post.' };
    }
    const c = await creator(conn);
    const options = c.privacy_level_options || [];
    // the site owner's choice when TikTok allows it, else the most private one allowed
    const want = String(conn.creds.privacy || '').trim().toUpperCase();
    const privacy = options.includes(want) ? want : options.includes('SELF_ONLY') ? 'SELF_ONLY' : [...PRIVACY].reverse().find((p) => options.includes(p));
    if (!privacy) throw err(403, 'TikTok does not let this account post right now (no privacy option allowed)');
    const r = ok(await conn.http(`${API()}/v2/post/publish/content/init/`, { method: 'POST', headers: { ...bearer(conn), 'Content-Type': 'application/json; charset=UTF-8' }, json: {
      post_info: { title, description, privacy_level: privacy, disable_comment: false, auto_add_music: true },
      source_info: { source: 'PULL_FROM_URL', photo_cover_index: 0, photo_images: images },
      post_mode: 'DIRECT_POST', media_type: 'PHOTO',
    } }));
    // TikTok processes the post on its own: there is no address yet, only the id to follow it
    const user = c.creator_username ? `https://www.tiktok.com/@${c.creator_username}` : '';
    return { id: String(r.publish_id), url: user };
  },
};
