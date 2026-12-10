'use strict';
/*
 * Facebook Pages: sign in with Facebook Login (the site owner's own Meta app), choose a Page, and then
 *   reviews  the Page's ratings and recommendations
 *   feed     the Page's own posts
 *   publish  a text or link post, a photo, or several photos in one post
 * Every call after choosing runs on the Page's own token (kept encrypted in account.extra).
 */
const meta = require('../meta');

const NAME = 'Facebook';
const SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_read_user_content'];
const FIELDS = [
  { name: 'app_id', label: 'App ID', placeholder: '1234567890123456', max: 40 },
  { name: 'app_secret', label: 'App secret', secret: true, max: 100 },
  { name: 'config_id', label: 'Configuration ID (Facebook Login for Business)', hint: 'Only when your app uses Facebook Login for Business: the ID of the configuration with the permissions below. Leave empty to ask for the permissions by name.', max: 40 },
];

const HELP = [
  '1. Go to developers.facebook.com, log in with the Facebook account that manages your Page and choose My Apps → Create App. Choose the use case "Manage everything on your Page" (or the app type Business) and link your business portfolio if asked.',
  '2. Add the product Facebook Login for Business (or Facebook Login). Under its Settings, paste the redirect URI shown below as a Valid OAuth Redirect URI and save.',
  '3. Permissions the site asks for: pages_show_list, pages_read_engagement, pages_manage_posts (posting) and pages_read_user_content (reviews). With Facebook Login for Business, make a configuration with the access token type "User access token" and these permissions, and paste its Configuration ID here.',
  '4. Under App settings → Basic, copy the App ID and the App secret into the fields below, save, and press Connect with Facebook. Choose the Page to use.',
  'In development mode the app only works for people with a role on the app (admins, developers, testers), which is enough when you connect your own Page. For anything beyond that Meta requires App Review of the permissions and Business Verification.',
  'You must manage the Page yourself (full control or a task on it). Meta stopped giving Page reviews (recommendations) to apps in newer Graph API versions; when that is the case the site says so instead of showing reviews.',
].join('\n');

// --------------------------------------------------------------------- reviews
const REVIEW_FIELDS = 'created_time,has_rating,has_review,rating,recommendation_type,review_text,reviewer,open_graph_story{id,comments.limit(10){from{id},message}}';
function toReview(r, page) {
  const story = r.open_graph_story || {};
  const reply = (((story.comments || {}).data) || []).find((c) => c.from && String(c.from.id) === page.id);
  const rating = r.has_rating !== false && r.rating >= 1 && r.rating <= 5 ? Math.round(r.rating)
    : r.recommendation_type === 'positive' ? 5 : r.recommendation_type === 'negative' ? 1 : null;
  const who = r.reviewer && r.reviewer.name ? String(r.reviewer.name) : '';
  return {
    id: String(story.id || `${page.id}_${r.created_time || ''}_${who}`),
    // Meta leaves out the reviewer of most reviews (privacy): the review is still shown, without a name
    author: who || 'A Facebook user',
    anonymous: !who,
    avatar: null,
    rating,
    recommended: r.recommendation_type === 'positive' ? true : r.recommendation_type === 'negative' ? false : null,
    text: String(r.review_text || ''),
    date: meta.iso(r.created_time),
    url: `https://www.facebook.com/${encodeURIComponent(page.id)}/reviews`,
    reply: reply ? String(reply.message || '') : null,
  };
}
async function reviews(conn) {
  const page = meta.pageOf(conn, NAME);
  const read = (fields) => meta.all(conn, `/${encodeURIComponent(page.id)}/ratings`, { token: page.token, query: { fields, limit: 100 }, max: 300, name: NAME });
  let list;
  try { list = await read(REVIEW_FIELDS); }
  catch (e) {
    const c = meta.code(e);
    // 12: Meta no longer gives Page recommendations to apps (Graph API v22.0 and later)
    if (c === 12) throw meta.err(410, 'Facebook no longer gives the reviews of a Page to apps (Graph API v22.0 and later). Show reviews from another platform, such as Google.');
    // 100: a field Meta does not know (any more): read the reviews without the Page's replies
    if (c === 100) list = await read('created_time,has_rating,has_review,rating,recommendation_type,review_text,reviewer,open_graph_story');
    else throw e;
  }
  return list.map((r) => toReview(r, page)).filter((r) => r.text || r.rating);
}

// --------------------------------------------------------------------- feed
const POST_FIELDS = 'id,message,story,permalink_url,full_picture,created_time,attachments.limit(1){media_type,type,url,media},reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares';
async function feed(conn, { limit = 10 } = {}) {
  const page = meta.pageOf(conn, NAME);
  const n = Math.min(Math.max(1, +limit || 10), 100);
  const r = await meta.graph(conn, `/${encodeURIComponent(page.id)}/posts`, { token: page.token, query: { fields: POST_FIELDS, limit: n }, name: NAME });
  return ((r && r.data) || []).slice(0, n).map((p) => {
    const att = ((p.attachments || {}).data || [])[0] || {};
    const isVideo = /video/.test(String(att.media_type || att.type || ''));
    return {
      id: String(p.id),
      text: String(p.message || p.story || ''),
      url: p.permalink_url || `https://www.facebook.com/${p.id}`,
      image: p.full_picture || null,
      video: isVideo ? (att.url || p.permalink_url || null) : null,
      date: meta.iso(p.created_time),
      likes: (p.reactions && p.reactions.summary && +p.reactions.summary.total_count) || 0,
      comments: (p.comments && p.comments.summary && +p.comments.summary.total_count) || 0,
    };
  });
}

// --------------------------------------------------------------------- publish
async function permalink(conn, page, id) {
  try { const r = await meta.graph(conn, `/${encodeURIComponent(id)}`, { token: page.token, query: { fields: 'permalink_url' }, name: NAME }); if (r && r.permalink_url) return r.permalink_url; }
  catch { /* the post is there; only its address is unknown */ }
  return `https://www.facebook.com/${encodeURIComponent(id)}`;
}
/** post: { text, link?, image?, images? } → { id, url } */
async function publish(conn, post = {}) {
  const page = meta.pageOf(conn, NAME);
  const pid = encodeURIComponent(page.id);
  const pics = [...new Set([post.image, ...(post.images || [])].filter(Boolean))].slice(0, 10).map((u) => meta.httpsUrl(u));
  let text = String(post.text || '').slice(0, 63206);
  const link = post.link ? meta.httpsUrl(post.link, 'The link') : '';
  if (!text && !link && !pics.length) throw meta.err(400, 'A post needs text, a link or a picture');
  const call = (p, form) => meta.graph(conn, p, { token: page.token, method: 'POST', form, name: NAME, timeout: 60000 });
  let id;
  if (!pics.length) {
    id = (await call(`/${pid}/feed`, { message: text || undefined, link: link || undefined })).id;
  } else {
    // a photo post has no link preview: the link goes in the text
    if (link && !text.includes(link)) text = (text ? text + '\n\n' : '') + link;
    if (pics.length === 1) {
      const r = await call(`/${pid}/photos`, { url: pics[0], caption: text || undefined });
      id = r.post_id || r.id;
    } else {
      // several photos: uploaded unpublished, then attached to one post
      const media = [];
      for (const u of pics) media.push({ media_fbid: (await call(`/${pid}/photos`, { url: u, published: 'false' })).id });
      id = (await call(`/${pid}/feed`, { message: text || undefined, attached_media: JSON.stringify(media) })).id;
    }
  }
  if (!id) throw meta.err(502, 'Facebook did not say which post it made');
  return { id: String(id), url: await permalink(conn, page, id) };
}

// --------------------------------------------------------------------- test
async function test(conn) {
  if (!conn.tokens || !conn.tokens.access_token) {
    const app = await meta.checkApp(conn, NAME);
    return { message: `The keys of the app "${app.name || app.id || conn.creds.app_id}" work. Now connect with Facebook.` };
  }
  if (!conn.account) {
    const me = await meta.graph(conn, '/me', { query: { fields: 'id,name' }, name: NAME });
    return { message: `Signed in as ${me.name || me.id}. Choose a Page.` };
  }
  const page = meta.pageOf(conn, NAME);
  const p = await meta.graph(conn, `/${encodeURIComponent(page.id)}`, { token: page.token, query: { fields: 'id,name,followers_count' }, name: NAME });
  let missing = [];
  try { missing = await meta.missingPermissions(conn, SCOPES, NAME); } catch { /* the user token may be older than the Page token */ }
  return { message: `Facebook answers for the Page ${p.name || page.id}.${missing.length ? ` Not allowed (yet): ${missing.join(', ')}` : ''}` };
}

module.exports = {
  id: 'facebook', name: NAME, brand: 'facebook',
  docs: 'https://developers.facebook.com/apps',
  help: HELP,
  fields: FIELDS,
  optional: ['config_id'],
  accountLabel: 'Facebook Page to use',
  scopes: SCOPES,
  oauth: meta.oauth(SCOPES),
  async accounts(conn) {
    const list = await meta.pages(conn, 'id,name,access_token,picture{url},tasks', NAME);
    return list.filter((p) => p.id && p.access_token).map((p) => ({
      id: String(p.id), name: String(p.name || p.id), picture: (p.picture && p.picture.data && p.picture.data.url) || undefined,
      extra: { token: p.access_token },
    }));
  },
  test,
  reviews,
  feed,
  publish,
  limits: { text: 63206, images: 10, link: true },
};
