'use strict';
/*
 * Instagram professional accounts (Business or Creator) linked to a Facebook Page, through the Instagram API with
 * Facebook Login: the same Meta app (and keys) as Facebook. After choosing the account:
 *   feed     its recent posts
 *   publish  a picture with a caption (a media container, then media_publish), or a carousel of up to 10
 * Calls run on the token of the linked Page (kept encrypted in account.extra), which does not expire.
 */
const meta = require('../meta');

const NAME = 'Instagram';
const SCOPES = ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement', 'business_management'];
const FIELDS = [
  { name: 'app_id', label: 'App ID', placeholder: '1234567890123456', hint: 'The same Meta app as for Facebook is fine.', max: 40 },
  { name: 'app_secret', label: 'App secret', secret: true, max: 100 },
  { name: 'config_id', label: 'Configuration ID (Facebook Login for Business)', hint: 'Only when your app uses Facebook Login for Business: the ID of the configuration with the permissions below. Leave empty to ask for the permissions by name.', max: 40 },
];

const HELP = [
  'Your Instagram account must be a professional account (Business or Creator) and linked to a Facebook Page you manage (in Instagram: Settings → Account type and tools; or in the Page\'s settings → Linked accounts).',
  '1. Use the Meta app you made for Facebook, or make one at developers.facebook.com (My Apps → Create App, type Business). Add the product Facebook Login for Business (or Facebook Login) and the use case for the Instagram API (with Facebook Login).',
  '2. Paste the redirect URI shown below as a Valid OAuth Redirect URI (it differs from the one for Facebook: add both).',
  '3. Permissions the site asks for: instagram_basic, instagram_content_publish, pages_show_list, pages_read_engagement and business_management. With Facebook Login for Business, make a configuration (User access token) with these and paste its Configuration ID here. When the Page belongs to a business portfolio, Meta may also want ads_management and ads_read for posting: add them to the configuration.',
  '4. Copy the App ID and App secret (App settings → Basic) into the fields below, save, press Connect with Instagram and log in with the Facebook account that manages the Page. Choose the Instagram account.',
  'In development mode the app only works for people with a role on the app; for anything beyond that Meta requires App Review of the permissions and Business Verification. Instagram only takes JPEG pictures on a public https address, and at most 100 posts a day through apps.',
  'Not used here: the Instagram API with Instagram Login (business login for Instagram, without a Facebook Page). It needs the separate Instagram app ID and secret of the app and a token that has to be renewed every 60 days.',
].join('\n');

// --------------------------------------------------------------------- feed
const MEDIA_FIELDS = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count';
async function feed(conn, { limit = 12 } = {}) {
  const acc = meta.pageOf(conn, NAME);
  const n = Math.min(Math.max(1, +limit || 12), 100);
  const r = await meta.graph(conn, `/${encodeURIComponent(acc.id)}/media`, { token: acc.token, query: { fields: MEDIA_FIELDS, limit: n }, name: NAME });
  return ((r && r.data) || []).slice(0, n).map((m) => {
    const video = m.media_type === 'VIDEO';
    return {
      id: String(m.id),
      text: String(m.caption || ''),
      url: m.permalink || '',
      // a video's media_url is the video itself; its picture is thumbnail_url (absent when copyrighted audio blocks it)
      image: (video ? m.thumbnail_url : m.media_url) || null,
      video: video ? (m.media_url || null) : null,
      date: meta.iso(m.timestamp),
      likes: m.like_count == null ? null : +m.like_count,
      comments: m.comments_count == null ? null : +m.comments_count,
    };
  });
}

// --------------------------------------------------------------------- publish
/** post: { text, image, images? } (a picture is required) → { id, url } */
async function publish(conn, post = {}) {
  const acc = meta.pageOf(conn, NAME);
  const ig = encodeURIComponent(acc.id);
  const pics = [...new Set([post.image, ...(post.images || [])].filter(Boolean))].slice(0, 10).map((u) => meta.httpsUrl(u));
  if (!pics.length) throw meta.err(400, 'Instagram needs a picture for every post');
  const caption = String(post.text || '').slice(0, 2200) || undefined;
  const call = (p, form) => meta.graph(conn, p, { token: acc.token, method: 'POST', form, name: NAME, timeout: 60000 });
  let container;
  if (pics.length === 1) {
    container = (await call(`/${ig}/media`, { image_url: pics[0], caption })).id;
  } else {
    const children = [];
    for (const u of pics) {
      const id = (await call(`/${ig}/media`, { image_url: u, is_carousel_item: 'true' })).id;
      await meta.waitFor(conn, id, acc.token, NAME);
      children.push(id);
    }
    container = (await call(`/${ig}/media`, { media_type: 'CAROUSEL', children: children.join(','), caption })).id;
  }
  if (!container) throw meta.err(502, 'Instagram did not accept the picture');
  await meta.waitFor(conn, container, acc.token, NAME);
  const id = (await call(`/${ig}/media_publish`, { creation_id: container })).id;
  if (!id) throw meta.err(502, 'Instagram did not say which post it made');
  let url = '';
  try { url = (await meta.graph(conn, `/${encodeURIComponent(id)}`, { token: acc.token, query: { fields: 'permalink' }, name: NAME })).permalink || ''; }
  catch { /* published; only the address is unknown */ }
  return { id: String(id), url: url || (acc.extra.username ? `https://www.instagram.com/${encodeURIComponent(acc.extra.username)}/` : 'https://www.instagram.com/') };
}

// --------------------------------------------------------------------- test
async function test(conn) {
  if (!conn.tokens || !conn.tokens.access_token) {
    const app = await meta.checkApp(conn, NAME);
    return { message: `The keys of the app "${app.name || app.id || conn.creds.app_id}" work. Now connect with Instagram.` };
  }
  if (!conn.account) {
    const me = await meta.graph(conn, '/me', { query: { fields: 'id,name' }, name: NAME });
    return { message: `Signed in as ${me.name || me.id}. Choose an Instagram account.` };
  }
  const acc = meta.pageOf(conn, NAME);
  const u = await meta.graph(conn, `/${encodeURIComponent(acc.id)}`, { token: acc.token, query: { fields: 'id,username,media_count' }, name: NAME });
  let missing = [];
  try { missing = await meta.missingPermissions(conn, SCOPES, NAME); } catch { /* the user token may be older than the Page token */ }
  return { message: `Instagram answers for @${u.username || acc.id}.${missing.length ? ` Not allowed (yet): ${missing.join(', ')}` : ''}` };
}

module.exports = {
  id: 'instagram', name: NAME, brand: 'instagram',
  docs: 'https://developers.facebook.com/apps',
  help: HELP,
  fields: FIELDS,
  optional: ['config_id'],
  accountLabel: 'Instagram account to use',
  scopes: SCOPES,
  oauth: meta.oauth(SCOPES),
  // the Instagram professional accounts linked to the person's Pages
  async accounts(conn) {
    const list = await meta.pages(conn, 'id,name,access_token,instagram_business_account{id,username,name,profile_picture_url}', NAME);
    const seen = new Set();
    return list.filter((p) => p.access_token && p.instagram_business_account && p.instagram_business_account.id).map((p) => {
      const ig = p.instagram_business_account;
      return { id: String(ig.id), name: ig.username ? `@${ig.username} (${p.name || p.id})` : String(ig.name || p.name || ig.id), picture: ig.profile_picture_url || undefined,
        extra: { token: p.access_token, page_id: String(p.id), username: ig.username || '' } };
    }).filter((a) => !seen.has(a.id) && seen.add(a.id));
  },
  test,
  feed,
  publish,
  limits: { text: 2200, images: 10, needsImage: true, link: false },
};
