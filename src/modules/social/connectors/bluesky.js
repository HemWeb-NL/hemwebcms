'use strict';
// Bluesky (AT Protocol): posts as the site's account with an app password. A link becomes a link card (with the first
// image as its picture) and every address in the text is clickable (facets); several images are uploaded as blobs.
const API = (conn) => String(process.env.HEMWEB_SOCIAL_BLUESKY_API || (conn && conn.creds.service) || 'https://bsky.social').replace(/\/+$/, '');
const err = (status, message) => Object.assign(new Error(message), { status });
const MAX_BLOB = 1000000;   // Bluesky takes images up to about 1 MB

async function session(conn) {
  const handle = String(conn.creds.handle || '').trim().replace(/^@/, '');
  if (!handle) throw err(400, 'Bluesky: fill in the handle of the account');
  return conn.http(`${API(conn)}/xrpc/com.atproto.server.createSession`, { method: 'POST', json: { identifier: handle, password: conn.creds.app_password } });
}
// the bytes of an image: from the site's own media library when the feature gives a reader, else downloaded
async function file(conn, post, url) {
  if (typeof post.file === 'function') { const f = await post.file(url); if (f) return f; }
  const r = await conn.http(url, { raw: true, timeout: 30000 });
  if (!r.ok) throw err(502, `The image ${url} could not be fetched (${r.status})`);
  return { buffer: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || 'image/jpeg' };
}
async function blob(conn, s, post, url) {
  const f = await file(conn, post, url);
  if (f.buffer.length > MAX_BLOB) throw err(400, `Bluesky takes images up to 1 MB; ${url.split('/').pop()} is ${(f.buffer.length / 1e6).toFixed(1)} MB`);
  const r = await conn.http(`${API(conn)}/xrpc/com.atproto.repo.uploadBlob`, { method: 'POST', headers: { Authorization: `Bearer ${s.accessJwt}`, 'Content-Type': f.type }, body: f.buffer, timeout: 60000 });
  return { blob: r.blob, alt: f.alt || '' };
}
const imagesOf = (post) => (post.images && post.images.length ? post.images : post.image ? [post.image] : []).slice(0, 4);
// with several images the link cannot be a card, so it goes in the text
function compose(post) {
  const text = String(post.text || '');
  return post.link && imagesOf(post).length > 1 && !text.includes(post.link) ? [text, post.link].filter(Boolean).join('\n') : text;
}
// clickable addresses: byte offsets in UTF-8, as the protocol counts
function facets(text) {
  const out = [];
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'"]/g)) {
    const start = Buffer.byteLength(text.slice(0, m.index));
    out.push({ index: { byteStart: start, byteEnd: start + Buffer.byteLength(m[0]) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: m[0] }] });
  }
  return out;
}

module.exports = {
  id: 'bluesky', name: 'Bluesky', brand: 'bluesky',
  docs: 'https://bsky.app/settings/app-passwords',
  help: 'Sign in to Bluesky with the account the site should post as, open Settings → Privacy and security → App passwords and add one (for example “Website”).\n' +
    'Fill in the handle (like yourname.bsky.social) and that app password here, never your real password.\n' +
    'An account on another server than bsky.social: fill in its address too. Free; no approval needed.',
  fields: [
    { name: 'handle', label: 'Handle', placeholder: 'yourname.bsky.social' },
    { name: 'app_password', label: 'App password', secret: true, placeholder: 'xxxx-xxxx-xxxx-xxxx' },
    { name: 'service', label: 'Server', placeholder: 'https://bsky.social', hint: 'Only for an account on another server than bsky.social' },
  ],
  optional: ['service'],
  limits: { text: 300, images: 4, link: true },
  compose,

  async test(conn) {
    const s = await session(conn);
    return { message: `Bluesky: signed in as @${s.handle}.` };
  },

  async publish(conn, post) {
    const s = await session(conn);
    const text = compose(post);
    const images = imagesOf(post);
    const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString() };
    const f = facets(text);
    if (f.length) record.facets = f;
    if (post.link && images.length <= 1) {
      // a link card; its picture is the image of the post
      const thumb = images.length ? (await blob(conn, s, post, images[0])).blob : undefined;
      record.embed = { $type: 'app.bsky.embed.external', external: { uri: post.link, title: String(post.title || post.link).slice(0, 300), description: String(post.description || '').slice(0, 1000), ...(thumb ? { thumb } : {}) } };
    } else if (images.length) {
      const list = [];
      for (const u of images) { const b = await blob(conn, s, post, u); list.push({ alt: b.alt, image: b.blob }); }
      record.embed = { $type: 'app.bsky.embed.images', images: list };
    }
    const r = await conn.http(`${API(conn)}/xrpc/com.atproto.repo.createRecord`, { method: 'POST', headers: { Authorization: `Bearer ${s.accessJwt}` }, json: { repo: s.did, collection: 'app.bsky.feed.post', record } });
    const rkey = String(r.uri || '').split('/').pop();
    return { id: r.uri, url: rkey ? `https://bsky.app/profile/${s.handle}/post/${rkey}` : '' };
  },
};
