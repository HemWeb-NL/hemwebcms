'use strict';
// Pinterest: makes a pin on the chosen board (API v5) from the post's first image, with its text as description and
// the link as the pin's destination. Pinterest fetches the image from this site.
const yes = (v) => /^(y|yes|j|ja|1|true|on)$/i.test(String(v || '').trim());
// apps with Trial access may only use the sandbox (pins there are seen by their maker only)
const API = (creds) => String(process.env.HEMWEB_SOCIAL_PINTEREST_API || (creds && yes(creds.sandbox) ? 'https://api-sandbox.pinterest.com' : 'https://api.pinterest.com')).replace(/\/+$/, '');
const WWW = () => String(process.env.HEMWEB_SOCIAL_PINTEREST_AUTH || process.env.HEMWEB_SOCIAL_PINTEREST_API || 'https://www.pinterest.com').replace(/\/+$/, '');
const SCOPES = 'boards:read,boards:write,pins:read,pins:write,user_accounts:read';
const err = (status, message) => Object.assign(new Error(message), { status });
const basic = (creds) => 'Basic ' + Buffer.from(`${creds.app_id}:${creds.app_secret}`).toString('base64');
const tokensOf = (r, old = {}) => ({ access_token: r.access_token, refresh_token: r.refresh_token || old.refresh_token, expires_at: r.expires_in ? Date.now() + r.expires_in * 1000 : undefined, scope: r.scope });
const bearer = (conn) => ({ Authorization: `Bearer ${conn.tokens.access_token}` });

module.exports = {
  id: 'pinterest', name: 'Pinterest', brand: 'pinterest',
  docs: 'https://developers.pinterest.com/apps/',
  help: 'You need a Pinterest business account. Make an app at developers.pinterest.com/apps (Pinterest reviews new apps first) and give it the address below as redirect URI.\n' +
    'Copy the App ID and the App secret key into the fields here, save, connect and choose the board the pins go on.\n' +
    'A new app has Trial access: its pins only go to Pinterest’s sandbox and only you see them; type yes under Sandbox until then. For real pins, ask Pinterest to upgrade the app to Standard access (with a short video of the sign-in), then clear Sandbox and connect again.\n' +
    'Every pin needs an image; the post’s link becomes the pin’s link.',
  fields: [
    { name: 'app_id', label: 'App ID' },
    { name: 'app_secret', label: 'App secret key', secret: true },
    { name: 'sandbox', label: 'Sandbox (Trial access)', placeholder: 'no', hint: 'Type yes while the app has Trial access; connect again after changing it' },
  ],
  optional: ['sandbox'],
  accountLabel: 'Board',
  limits: { text: 800, title: 100, images: 1, needsImage: true, link: true },
  compose: (post) => String(post.text || ''),

  oauth: {
    authorizeUrl: ({ creds, redirectUri, state }) => `${WWW()}/oauth/?${new URLSearchParams({ client_id: creds.app_id, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES, state })}`,
    async exchange({ creds, code, redirectUri, http }) {
      return tokensOf(await http(`${API(creds)}/v5/oauth/token`, { method: 'POST', headers: { Authorization: basic(creds) }, form: { grant_type: 'authorization_code', code, redirect_uri: redirectUri } }));
    },
    async refresh({ creds, tokens, http }) {
      return tokensOf(await http(`${API(creds)}/v5/oauth/token`, { method: 'POST', headers: { Authorization: basic(creds) }, form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token } }), tokens);
    },
  },

  async accounts(conn) {
    const out = [];
    let bookmark = '';
    for (let i = 0; i < 10; i++) {
      const r = await conn.http(`${API(conn.creds)}/v5/boards`, { headers: bearer(conn), query: { page_size: 100, bookmark } });
      for (const b of r.items || []) out.push({ id: String(b.id), name: b.name || String(b.id) });
      if (!r.bookmark) break;
      bookmark = r.bookmark;
    }
    return out;
  },

  async test(conn) {
    const me = await conn.http(`${API(conn.creds)}/v5/user_account`, { headers: bearer(conn) });
    return { message: `Pinterest: signed in as ${me.username}${conn.account ? `, pins go on “${conn.account.name}”` : ''}.` };
  },

  async publish(conn, post) {
    const image = (post.images && post.images[0]) || post.image;
    if (!image) throw err(400, 'Pinterest needs an image for a pin');
    if (!conn.account) throw err(409, 'Pinterest: choose a board under Social media → Connections → Pinterest');
    const alt = typeof post.file === 'function' ? ((await post.file(image).catch(() => null)) || {}).alt : '';
    const body = {
      board_id: conn.account.id, media_source: { source_type: 'image_url', url: image },
      ...(post.title ? { title: String(post.title).slice(0, 100) } : {}),
      ...(post.text ? { description: String(post.text).slice(0, 800) } : {}),
      ...(post.link ? { link: post.link } : {}),
      ...(alt ? { alt_text: String(alt).slice(0, 500) } : {}),
    };
    const r = await conn.http(`${API(conn.creds)}/v5/pins`, { method: 'POST', headers: bearer(conn), json: body });
    return { id: String(r.id), url: `https://www.pinterest.com/pin/${r.id}/` };
  },
};
