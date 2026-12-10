'use strict';
// Mastodon (and other servers with its API): posts as the site's account with an access token from the server's
// Development settings. Images are uploaded first; the post carries an Idempotency-Key, so a retry never posts twice.
const err = (status, message) => Object.assign(new Error(message), { status });
function API(conn) {
  if (process.env.HEMWEB_SOCIAL_MASTODON_API) return process.env.HEMWEB_SOCIAL_MASTODON_API.replace(/\/+$/, '');
  let v = String(conn.creds.instance || '').trim();
  if (v && !/^[a-z]+:\/\//i.test(v)) v = 'https://' + v;
  let u;
  try { u = new URL(v); } catch { throw err(400, 'Mastodon: fill in the address of your server, like https://mastodon.social'); }
  if (u.protocol !== 'https:') throw err(400, 'Mastodon: the address of the server must start with https://');
  return u.origin;
}
const auth = (conn) => ({ Authorization: `Bearer ${conn.creds.access_token}` });
async function file(conn, post, url) {
  if (typeof post.file === 'function') { const f = await post.file(url); if (f) return f; }
  const r = await conn.http(url, { raw: true, timeout: 30000 });
  if (!r.ok) throw err(502, `The image ${url} could not be fetched (${r.status})`);
  return { buffer: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || 'image/jpeg' };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const withLink = (text, link) => (link && !String(text || '').includes(link) ? [text, link].filter(Boolean).join('\n\n') : String(text || ''));

async function upload(conn, post, url) {
  const f = await file(conn, post, url);
  const fd = new FormData();
  fd.append('file', new Blob([f.buffer], { type: f.type }), url.split('/').pop() || 'image');
  if (f.alt) fd.append('description', String(f.alt).slice(0, 1500));
  let m = await conn.http(`${API(conn)}/api/v2/media`, { method: 'POST', headers: auth(conn), body: fd, timeout: 60000 });
  // a large image is processed in the background (202, no url yet): the post waits for it
  for (let i = 0; m && !m.url && i < 10; i++) { await wait(+process.env.HEMWEB_SOCIAL_MASTODON_WAIT_MS || 1500); m = await conn.http(`${API(conn)}/api/v1/media/${encodeURIComponent(m.id)}`, { headers: auth(conn) }); }
  return m.id;
}

module.exports = {
  id: 'mastodon', name: 'Mastodon', brand: 'mastodon',
  docs: 'https://docs.joinmastodon.org/client/token/',
  help: 'Sign in on your Mastodon server with the account the site should post as and open Preferences → Development → New application.\n' +
    'Give it a name (for example “Website”), tick only write:statuses and write:media, save, open the application and copy “Your access token”.\n' +
    'Fill in the address of the server (like https://mastodon.social) and that token. Free; no approval needed. Servers allow 500 characters unless they set more.',
  fields: [
    { name: 'instance', label: 'Server', placeholder: 'https://mastodon.social' },
    { name: 'access_token', label: 'Access token', secret: true },
  ],
  limits: { text: 500, images: 4, link: false, urlLength: 23 },
  compose: (post) => withLink(post.text, post.link),

  async test(conn) {
    const me = await conn.http(`${API(conn)}/api/v1/accounts/verify_credentials`, { headers: auth(conn) });
    return { message: `Mastodon: signed in as @${me.acct}.` };
  },

  async publish(conn, post) {
    const ids = [];
    for (const u of (post.images && post.images.length ? post.images : post.image ? [post.image] : []).slice(0, 4)) ids.push(await upload(conn, post, u));
    const headers = { ...auth(conn), ...(post.key ? { 'Idempotency-Key': String(post.key).slice(0, 64) } : {}) };
    const s = await conn.http(`${API(conn)}/api/v1/statuses`, { method: 'POST', headers, json: { status: withLink(post.text, post.link), visibility: 'public', ...(ids.length ? { media_ids: ids } : {}) } });
    return { id: String(s.id), url: s.url || s.uri || '' };
  },
};
