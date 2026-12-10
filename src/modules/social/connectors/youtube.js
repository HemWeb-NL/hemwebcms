'use strict';
/*
 * YouTube: the videos of a channel (connect.js says what a connector exports).
 *
 * Without a key the channel's public feed is read (the newest 15 videos, no durations). With a YouTube Data API v3
 * key (optional) the site gets every video of the channel or a playlist (up to the number asked), durations and
 * the channel's playlists. A channel is given as its address, its @handle or its ID (UC…); a handle is turned into
 * the ID with the API, or without a key by reading the channel's page. The ID found is remembered in the settings.
 *
 * Base addresses come from the environment at call time (tests point them at a local mock):
 *   HEMWEB_SOCIAL_YOUTUBE_API    the Data API      (https://www.googleapis.com/youtube/v3)
 *   HEMWEB_SOCIAL_YOUTUBE_FEED   the public feed   (https://www.youtube.com/feeds/videos.xml)
 *   HEMWEB_SOCIAL_YOUTUBE_WEB    the channel pages (https://www.youtube.com)
 *   HEMWEB_YOUTUBE_IMG           the thumbnails    (https://i.ytimg.com, as the video block)
 */
const err = (status, message) => Object.assign(new Error(message), { status });
const env = (k, d) => String(process.env[k] || d).replace(/\/+$/, '');
const API = () => env('HEMWEB_SOCIAL_YOUTUBE_API', 'https://www.googleapis.com/youtube/v3');
const FEED = () => env('HEMWEB_SOCIAL_YOUTUBE_FEED', 'https://www.youtube.com/feeds/videos.xml');
const WEB = () => env('HEMWEB_SOCIAL_YOUTUBE_WEB', 'https://www.youtube.com');
const IMG = () => env('HEMWEB_YOUTUBE_IMG', 'https://i.ytimg.com');

const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID = /^(PL|UU|OL|FL|LL|RD)[A-Za-z0-9_-]{8,64}$/;
const watch = (id) => `https://www.youtube.com/watch?v=${id}`;
const thumbOf = (id) => `${IMG()}/vi/${id}/hqdefault.jpg`;

// ---------------------------------------------------------------- what was typed
// → { id } | { handle } | { user } | { custom } | null
function parseChannel(input) {
  let s = String(input || '').trim();
  if (!s) return null;
  if (CHANNEL_ID.test(s)) return { id: s };
  if (/^@[\w.\-·]{2,100}$/u.test(s)) return { handle: s.slice(1) };
  if (!/^[a-z]+:\/\//i.test(s) && /^(www\.|m\.)?youtube\.com\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { return /^[\w.\-]{3,100}$/.test(s) ? { handle: s } : null; }
  if (!/(^|\.)youtube\.com$/i.test(u.hostname)) return null;
  const p = decodeURIComponent(u.pathname).split('/').filter(Boolean);
  if (p[0] && p[0].startsWith('@')) return { handle: p[0].slice(1) };
  if (p[0] === 'channel' && CHANNEL_ID.test(p[1] || '')) return { id: p[1] };
  if (p[0] === 'user' && p[1]) return { user: p[1] };
  if (p[0] === 'c' && p[1]) return { custom: p[1] };
  const cid = u.searchParams.get('channel_id');
  if (CHANNEL_ID.test(cid || '')) return { id: cid };
  return null;
}
// a playlist as typed: its ID, or an address with ?list=
function playlistIdOf(input) {
  const s = String(input || '').trim();
  if (PLAYLIST_ID.test(s)) return s;
  const m = /[?&](?:list|playlist_id)=([A-Za-z0-9_-]{10,72})/.exec(s);
  return m && PLAYLIST_ID.test(m[1]) ? m[1] : '';
}

// ---------------------------------------------------------------- the feed (no key)
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m));
const tag = (xml, name) => { const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml); return m ? decode(m[1]).trim() : ''; };
const attr = (xml, name, a) => { const m = new RegExp(`<${name}\\s[^>]*\\b${a}="([^"]*)"`).exec(xml); return m ? decode(m[1]) : ''; };

// an Atom feed of YouTube → { title, channelId, videos: [{ id, title, url, thumb, published, description }] }
function parseFeed(xml) {
  xml = String(xml || '');
  if (!/<feed[\s>]/.test(xml)) throw err(502, 'YouTube did not send a feed');
  const head = xml.split('<entry')[0];
  const videos = [];
  for (const m of xml.matchAll(/<entry[\s>]([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const id = tag(e, 'yt:videoId');
    if (!VIDEO_ID.test(id)) continue;
    const thumb = attr(e, 'media:thumbnail', 'url');
    videos.push({
      id, title: tag(e, 'title') || tag(e, 'media:title'), url: watch(id),
      thumb: /^https:\/\//.test(thumb) ? thumb.replace(/^https:\/\/i\d\.ytimg\.com/, 'https://i.ytimg.com') : thumbOf(id),
      published: iso(tag(e, 'published')), description: tag(e, 'media:description').slice(0, 5000), duration: null,
    });
  }
  // the feed's own channel ID is written without its "UC" in some feeds
  const cid = tag(head, 'yt:channelId');
  return { title: tag(head, 'title'), channelId: cid && !cid.startsWith('UC') ? 'UC' + cid : cid, videos };
}
const iso = (d) => { const t = Date.parse(d || ''); return Number.isFinite(t) ? new Date(t).toISOString() : ''; };
async function feed(conn, q) {
  const xml = await conn.http(FEED(), { query: q, headers: { Accept: 'application/atom+xml, application/xml, text/xml' } });
  return parseFeed(xml);
}

// ---------------------------------------------------------------- the Data API (with a key)
const api = (conn, path, query) => conn.http(`${API()}/${path}`, { query: { ...query, key: conn.creds.api_key } });
// ISO 8601 duration (PT1H2M3S) → seconds
function seconds(d) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(String(d || ''));
  return m ? Math.round((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0)) : null;
}
const bestThumb = (t, id) => { t = t || {}; const x = t.maxres || t.standard || t.high || t.medium || t.default; return x && /^https:\/\//.test(x.url || '') ? x.url : thumbOf(id); };

async function apiChannel(conn, ref) {
  const q = ref.id ? { id: ref.id } : ref.handle ? { forHandle: '@' + ref.handle } : ref.user ? { forUsername: ref.user } : null;
  if (!q) return null;
  const r = await api(conn, 'channels', { part: 'snippet,contentDetails', ...q }) || {};
  const c = (r.items || [])[0];
  return c && CHANNEL_ID.test(c.id) ? { id: c.id, title: (c.snippet && c.snippet.title) || '', uploads: (c.contentDetails && c.contentDetails.relatedPlaylists && c.contentDetails.relatedPlaylists.uploads) || 'UU' + c.id.slice(2) } : null;
}
// the videos of a playlist, newest first as YouTube lists them, with their durations
async function apiPlaylist(conn, playlistId, limit) {
  const items = [];
  let pageToken = '';
  while (items.length < limit) {
    const r = await api(conn, 'playlistItems', { part: 'snippet,contentDetails,status', playlistId, maxResults: 50, pageToken }) || {};
    for (const it of r.items || []) {
      const id = (it.contentDetails && it.contentDetails.videoId) || (it.snippet && it.snippet.resourceId && it.snippet.resourceId.videoId);
      // private and deleted videos stay in a playlist without a picture
      if (!VIDEO_ID.test(id || '') || (it.status && it.status.privacyStatus === 'private') || !(it.snippet && it.snippet.thumbnails && Object.keys(it.snippet.thumbnails).length)) continue;
      items.push({ id, title: it.snippet.title || '', url: watch(id), thumb: bestThumb(it.snippet.thumbnails, id),
        published: iso((it.contentDetails && it.contentDetails.videoPublishedAt) || it.snippet.publishedAt), description: String(it.snippet.description || '').slice(0, 5000), duration: null });
    }
    if (!(pageToken = r.nextPageToken)) break;
  }
  const out = items.slice(0, limit);
  for (let i = 0; i < out.length; i += 50) {
    const r = await api(conn, 'videos', { part: 'contentDetails', id: out.slice(i, i + 50).map((v) => v.id).join(','), maxResults: 50 }) || {};
    const d = new Map((r.items || []).map((v) => [v.id, seconds(v.contentDetails && v.contentDetails.duration)]));
    for (const v of out.slice(i, i + 50)) if (d.has(v.id)) v.duration = d.get(v.id);
  }
  return out;
}

// ---------------------------------------------------------------- the channel: typed → ID (remembered)
// only for the stored connection (a connection made up by a test of the connector alone keeps it in memory)
function remember(conn, s) {
  conn.settings = Object.assign(conn.settings || {}, s);
  if (conn.id === 'youtube') try { require('../connect').setSettings('youtube', s); } catch { /* kept in memory */ }
}
async function channelOf(conn) {
  const typed = String(conn.creds.channel || '').trim();
  const ref = parseChannel(typed);
  if (!ref) throw err(400, 'Fill in the address of the channel (https://www.youtube.com/@name), its @name or its ID (UC…).');
  const s = conn.settings || {};
  if (s.channel_for === typed && CHANNEL_ID.test(s.channel_id || '')) return { id: s.channel_id, title: s.channel_title || '' };
  let found = null, apiError = null;
  // a key that fails (quota, switched off) should not stop the videos from the public feed
  if (conn.creds.api_key) { try { found = await apiChannel(conn, ref); } catch (e) { apiError = e; } }
  if (!found && ref.id) found = { id: ref.id, title: '' };
  if (!found) { try { found = await fromPage(conn, ref); } catch (e) { throw apiError || e; } }
  if (!found) throw apiError || err(404, 'YouTube does not know that channel. Check the address.');
  remember(conn, { channel_for: typed, channel_id: found.id, channel_title: found.title || '' });
  return found;
}
// without a key: the channel's page names its ID (canonical link, meta tags, the page's data)
async function fromPage(conn, ref) {
  const path = ref.handle ? '/@' + encodeURIComponent(ref.handle) : ref.user ? '/user/' + encodeURIComponent(ref.user) : ref.custom ? '/c/' + encodeURIComponent(ref.custom) : '';
  if (!path) return null;
  // the cookies say "no" to YouTube's consent page, which visitors from the EU otherwise get instead of the channel
  const html = String(await conn.http(WEB() + path, { headers: { Accept: 'text/html', 'Accept-Language': 'en', Cookie: 'SOCS=CAI; CONSENT=PENDING+999' } }) || '');
  const id = (/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})"/.exec(html) || /<meta itemprop="(?:identifier|channelId)" content="(UC[A-Za-z0-9_-]{22})"/.exec(html)
    || /"externalId":"(UC[A-Za-z0-9_-]{22})"/.exec(html) || /"channelId":"(UC[A-Za-z0-9_-]{22})"/.exec(html) || [])[1];
  if (!id) return null;
  const title = decode((/<meta property="og:title" content="([^"]*)"/.exec(html) || [])[1] || '');
  return { id, title };
}

// ---------------------------------------------------------------- the connector
module.exports = {
  id: 'youtube', name: 'YouTube', brand: 'youtube',
  docs: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
  help: [
    'The videos of a YouTube channel on this site (Social media → Videos). Fill in the channel; that is enough for its newest 15 videos.',
    'For more videos, playlists and the length of each video, add a YouTube Data API key (free):',
    '1. Go to console.cloud.google.com and create a project (or choose one).',
    '2. Under APIs & Services → Library, enable "YouTube Data API v3".',
    '3. Under APIs & Services → Credentials, choose Create credentials → API key.',
    '4. Edit the key: under "API restrictions" choose "Restrict key" and tick only YouTube Data API v3; under "Application restrictions" choose "IP addresses" and add the address of this site\'s server.',
    '5. Paste the key here and save. Google gives 10,000 units a day for free; refreshing the videos every hour uses a few dozen.',
  ].join('\n'),
  fields: [
    { name: 'channel', label: 'Channel', placeholder: 'https://www.youtube.com/@yourchannel', hint: 'The address of the channel, its @name or its channel ID (UC…).', max: 300 },
    { name: 'api_key', label: 'YouTube Data API key', secret: true, hint: 'Optional: without it the site shows the newest 15 videos.' },
  ],
  optional: ['api_key'],
  async test(conn) {
    const ch = await channelOf(conn);
    if (conn.creds.api_key) {
      const c = await apiChannel(conn, { id: ch.id });
      if (!c) throw err(404, 'YouTube does not know that channel. Check the address.');
      const r = await api(conn, 'playlistItems', { part: 'id', playlistId: c.uploads, maxResults: 1 }) || {};
      return { message: `YouTube answers: ${c.title || ch.title || ch.id}, ${+(r.pageInfo && r.pageInfo.totalResults) || 0} videos. The API key works.` };
    }
    const f = await feed(conn, { channel_id: ch.id });
    return { message: `YouTube answers: ${f.title || ch.title || ch.id}, the newest ${f.videos.length} videos.` };
  },
  // source: 'uploads' (the channel's videos) or a playlist's ID; limit: how many
  async videos(conn, { source = 'uploads', limit = 50 } = {}) {
    limit = Math.max(1, Math.min(500, Math.round(+limit) || 50));
    const playlist = source && source !== 'uploads' ? playlistIdOf(source) : '';
    if (source && source !== 'uploads' && !playlist) throw err(400, 'That is not a YouTube playlist');
    const ch = playlist ? null : await channelOf(conn);
    if (conn.creds.api_key) {
      try {
        // the uploads of a channel are the playlist UU… of its ID UC…
        const list = playlist || 'UU' + ch.id.slice(2);
        return await apiPlaylist(conn, list, limit);
      } catch (e) {
        // a key over its quota or switched off: the public feed still has the newest videos
        try { return (await feed(conn, playlist ? { playlist_id: playlist } : { channel_id: ch.id })).videos.slice(0, limit); } catch { throw e; }
      }
    }
    return (await feed(conn, playlist ? { playlist_id: playlist } : { channel_id: ch.id })).videos.slice(0, limit);
  },
  // the channel's playlists (only with a key) → [{ id, title, count }]
  async playlists(conn) {
    if (!conn.creds.api_key) return [];
    const ch = await channelOf(conn);
    const out = [];
    let pageToken = '';
    for (let i = 0; i < 4; i++) {
      const r = await api(conn, 'playlists', { part: 'snippet,contentDetails', channelId: ch.id, maxResults: 50, pageToken }) || {};
      for (const p of r.items || []) if (PLAYLIST_ID.test(p.id || '')) out.push({ id: p.id, title: (p.snippet && p.snippet.title) || p.id, count: +(p.contentDetails && p.contentDetails.itemCount) || 0 });
      if (!(pageToken = r.nextPageToken)) break;
    }
    return out;
  },
  // the title of a playlist (with a key, else from its feed)
  async playlistTitle(conn, id) {
    if (conn.creds.api_key) {
      try { const r = await api(conn, 'playlists', { part: 'snippet', id }) || {}; const p = (r.items || [])[0]; if (p) return p.snippet.title || id; } catch { /* the feed */ }
    }
    try { return (await feed(conn, { playlist_id: id })).title || id; } catch { return id; }
  },
  // one video by its ID (a video added by its address): with a key from the API (with its date and length), else
  // its title from YouTube's oEmbed → { id, title, url, thumb, published, duration, description }
  async video(conn, id) {
    if (!VIDEO_ID.test(id || '')) throw err(400, 'This is not a YouTube address');
    if (conn.creds && conn.creds.api_key) {
      try {
        const r = await api(conn, 'videos', { part: 'snippet,contentDetails', id }) || {};
        const v = (r.items || [])[0];
        if (v) return { id, title: v.snippet.title || '', url: watch(id), thumb: bestThumb(v.snippet.thumbnails, id), published: iso(v.snippet.publishedAt), duration: seconds(v.contentDetails && v.contentDetails.duration), description: String(v.snippet.description || '').slice(0, 5000) };
      } catch { /* oEmbed */ }
    }
    let title = '';
    try { title = String((await conn.http(env('HEMWEB_YOUTUBE_OEMBED', 'https://www.youtube.com/oembed'), { query: { format: 'json', url: watch(id) }, timeout: 8000 }) || {}).title || ''); } catch { /* the title is a nicety */ }
    return { id, title, url: watch(id), thumb: thumbOf(id), published: '', duration: null, description: '' };
  },
  parseChannel, playlistIdOf, parseFeed, seconds, channelOf, thumbOf,
};
