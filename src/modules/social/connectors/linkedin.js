'use strict';
// LinkedIn: posts as the signed-in member, or as a company page the member manages (Posts API, /rest/posts). Images go
// up through the Images API first; a link becomes an article card. Two kinds of app:
//   member only   products "Share on LinkedIn" + "Sign In with LinkedIn using OpenID Connect": openid profile w_member_social
//   company pages product "Community Management API" (approved by LinkedIn): r_basicprofile w_member_social
//                 w_organization_social rw_organization_admin
const API = () => String(process.env.HEMWEB_SOCIAL_LINKEDIN_API || 'https://api.linkedin.com').replace(/\/+$/, '');
const WWW = () => String(process.env.HEMWEB_SOCIAL_LINKEDIN_AUTH || process.env.HEMWEB_SOCIAL_LINKEDIN_API || 'https://www.linkedin.com').replace(/\/+$/, '');
// the version of LinkedIn's API this was written against (each is supported for a year)
const VERSION = () => process.env.HEMWEB_SOCIAL_LINKEDIN_VERSION || '202611';
const err = (status, message) => Object.assign(new Error(message), { status });
const yes = (v) => /^(y|yes|j|ja|1|true|on)$/i.test(String(v || '').trim());
const pages = (creds) => yes(creds.pages);
const scopes = (creds) => (pages(creds) ? 'r_basicprofile w_member_social w_organization_social rw_organization_admin' : 'openid profile w_member_social');
const rest = (token) => ({ Authorization: `Bearer ${token}`, 'LinkedIn-Version': VERSION(), 'X-Restli-Protocol-Version': '2.0.0' });
const tokensOf = (r) => ({ access_token: r.access_token, refresh_token: r.refresh_token, expires_at: r.expires_in ? Date.now() + r.expires_in * 1000 : undefined, scope: r.scope });

// the member: OpenID Connect (member-only apps) or the basic profile (Community Management apps)
async function member(conn) {
  const token = conn.tokens.access_token;
  if (pages(conn.creds)) {
    const me = await conn.http(`${API()}/v2/me`, { headers: { Authorization: `Bearer ${token}` } });
    return { id: `urn:li:person:${me.id}`, name: [me.localizedFirstName, me.localizedLastName].filter(Boolean).join(' ') || 'Me' };
  }
  const me = await conn.http(`${API()}/v2/userinfo`, { headers: { Authorization: `Bearer ${token}` } });
  return { id: `urn:li:person:${me.sub}`, name: me.name || [me.given_name, me.family_name].filter(Boolean).join(' ') || 'Me', picture: me.picture };
}
// LinkedIn's "little text": these characters must be escaped or the post is cut off there; #words stay hashtags
function littleText(s) {
  return String(s || '').replace(/[\\|{}@[\]()<>#*_~]/g, '\\$&').replace(/\\#([\p{L}\p{N}_]+)/gu, '{hashtag|\\#|$1}');
}
async function file(conn, post, url) {
  if (typeof post.file === 'function') { const f = await post.file(url); if (f) return f; }
  const r = await conn.http(url, { raw: true, timeout: 30000 });
  if (!r.ok) throw err(502, `The image ${url} could not be fetched (${r.status})`);
  return { buffer: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || 'image/jpeg' };
}
async function image(conn, post, url, owner) {
  const init = await conn.http(`${API()}/rest/images?action=initializeUpload`, { method: 'POST', headers: rest(conn.tokens.access_token), json: { initializeUploadRequest: { owner } } });
  const v = init.value || {};
  const f = await file(conn, post, url);
  const up = await conn.http(v.uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${conn.tokens.access_token}`, 'Content-Type': f.type }, body: f.buffer, raw: true, timeout: 60000 });
  if (!up.ok) throw err(502, `LinkedIn did not take the image (${up.status})`);
  return { id: v.image, altText: String(f.alt || '').slice(0, 4086) };
}
const imagesOf = (post) => (post.images && post.images.length ? post.images : post.image ? [post.image] : []).slice(0, 20);
// a link with one image or none becomes an article card; with several images the link goes in the text
const compose = (post) => (post.link && imagesOf(post).length > 1 && !String(post.text || '').includes(post.link) ? [post.text, post.link].filter(Boolean).join('\n\n') : String(post.text || ''));

module.exports = {
  id: 'linkedin', name: 'LinkedIn', brand: 'linkedin',
  docs: 'https://www.linkedin.com/developers/apps',
  help: 'Make an app at linkedin.com/developers/apps (it is linked to a LinkedIn company page of yours) and give it the address below under Auth → Authorized redirect URLs.\n' +
    'To post as yourself: add the products “Share on LinkedIn” and “Sign In with LinkedIn using OpenID Connect” (free, granted at once).\n' +
    'To post as a company page: request the product “Community Management API” (LinkedIn reviews it, which takes days to weeks, and wants it in an app of its own), then type yes under Company pages.\n' +
    'Copy the Client ID and the Primary Client Secret from the Auth tab, save, connect and choose who posts: you or one of the pages you manage. A sign-in lasts 60 days.',
  fields: [
    { name: 'client_id', label: 'Client ID' },
    { name: 'client_secret', label: 'Client secret', secret: true },
    { name: 'pages', label: 'Company pages', placeholder: 'no', hint: 'Type yes once LinkedIn approved the Community Management API for this app; connect again after changing it' },
  ],
  optional: ['pages'],
  accountLabel: 'Post as',
  limits: { text: 3000, images: 20, link: true },
  compose,

  oauth: {
    authorizeUrl: ({ creds, redirectUri, state }) => `${WWW()}/oauth/v2/authorization?${new URLSearchParams({ response_type: 'code', client_id: creds.client_id, redirect_uri: redirectUri, state, scope: scopes(creds) })}`,
    async exchange({ creds, code, redirectUri, http }) {
      return tokensOf(await http(`${WWW()}/oauth/v2/accessToken`, { method: 'POST', form: { grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: creds.client_id, client_secret: creds.client_secret } }));
    },
    // refresh tokens are only given to apps LinkedIn approved for them
    async refresh({ creds, tokens, http }) {
      return tokensOf(await http(`${WWW()}/oauth/v2/accessToken`, { method: 'POST', form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: creds.client_id, client_secret: creds.client_secret } }));
    },
  },

  // the member, and the company pages they administer (when the app may post for pages)
  async accounts(conn) {
    const me = await member(conn);
    const out = [{ ...me, name: `${me.name} (personal profile)` }];
    if (!pages(conn.creds)) return out;
    const acl = await conn.http(`${API()}/rest/organizationAcls`, { headers: rest(conn.tokens.access_token), query: { q: 'roleAssignee', state: 'APPROVED', count: 100 } });
    const roles = new Set(['ADMINISTRATOR', 'CONTENT_ADMIN', 'DIRECT_SPONSORED_CONTENT_POSTER']);
    const orgs = [...new Set((acl.elements || []).filter((e) => roles.has(e.role)).map((e) => e.organization || e.organizationTarget).filter(Boolean))];
    for (const urn of orgs.slice(0, 50)) {
      const id = String(urn).split(':').pop();
      let name = `Page ${id}`;
      try { const o = await conn.http(`${API()}/rest/organizations/${encodeURIComponent(id)}`, { headers: rest(conn.tokens.access_token) }); name = o.localizedName || name; } catch { /* the number will do */ }
      out.push({ id: urn, name });
    }
    return out;
  },

  async test(conn) {
    const me = await member(conn);
    return { message: `LinkedIn: signed in as ${me.name}${conn.account ? `, posting as ${conn.account.name}` : ''}.` };
  },

  async publish(conn, post) {
    if (!conn.account || !/^urn:li:(person|organization):/.test(conn.account.id)) throw err(409, 'LinkedIn: choose who posts under Social media → Connections → LinkedIn');
    const author = conn.account.id;
    const imgs = imagesOf(post);
    const uploaded = [];
    for (const u of imgs) uploaded.push(await image(conn, post, u, author));
    const body = {
      author, commentary: littleText(compose(post)), visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false,
    };
    if (post.link && uploaded.length <= 1) body.content = { article: { source: post.link, title: String(post.title || post.link).slice(0, 400), ...(post.description ? { description: String(post.description).slice(0, 4086) } : {}), ...(uploaded[0] ? { thumbnail: uploaded[0].id } : {}) } };
    else if (uploaded.length === 1) body.content = { media: { id: uploaded[0].id, ...(uploaded[0].altText ? { altText: uploaded[0].altText } : {}) } };
    else if (uploaded.length > 1) body.content = { multiImage: { images: uploaded.map((x) => ({ id: x.id, ...(x.altText ? { altText: x.altText } : {}) })) } };
    // 201 Created: the new post's URN is in a header, the body is empty
    const r = await conn.http(`${API()}/rest/posts`, { method: 'POST', headers: { ...rest(conn.tokens.access_token), 'Content-Type': 'application/json' }, body: JSON.stringify(body), raw: true });
    const text = await r.text();
    if (!r.ok) {
      let m = text; try { const j = JSON.parse(text); m = j.message || text; } catch { /* plain text */ }
      throw Object.assign(err(r.status === 401 || r.status === 403 ? r.status : r.status === 429 ? 429 : 502, `LinkedIn: ${String(m || r.status).slice(0, 300)}`), { upstream: r.status });
    }
    const id = r.headers.get('x-restli-id') || r.headers.get('x-linkedin-id') || '';
    return { id, url: id ? `https://www.linkedin.com/feed/update/${id}/` : '' };
  },
};
