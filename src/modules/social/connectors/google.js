'use strict';
/*
 * Google reviews, two ways (connect.js says what a connector exports):
 *
 *   google          Google Business Profile, signed in with OAuth (an OAuth client of the site owner's own Google Cloud
 *                   project): every review of a verified location, with the owner's replies. Google has to grant the
 *                   project access to the Business Profile APIs first.
 *   google-places   Places API (New) with an API key: the place's rating and at most 5 reviews (the ones Google finds
 *                   most relevant). Any business on Google Maps, no sign-in; the place is found by its name.
 *
 * Base addresses come from the environment at call time, so tests can point them at a local mock:
 *   HEMWEB_SOCIAL_GOOGLE_OAUTH         sign-in: <base>/auth and <base>/token
 *   HEMWEB_SOCIAL_GOOGLE_API           Business Profile: <base>/v1/accounts…, <base>/v4/accounts/…/reviews
 *   HEMWEB_SOCIAL_GOOGLE_PLACES_API    Places API (New): <base>/v1/places…
 */
const err = (status, message) => Object.assign(new Error(message), { status });
const env = (k) => String(process.env[k] || '').replace(/\/+$/, '');

// ---------------------------------------------------------------- addresses
const OAUTH = () => { const b = env('HEMWEB_SOCIAL_GOOGLE_OAUTH'); return b ? { auth: b + '/auth', token: b + '/token' } : { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token' }; };
// the Business Profile APIs live on three hosts; a mock serves them all on one
const GBP = () => {
  const b = env('HEMWEB_SOCIAL_GOOGLE_API');
  return b ? { reviews: b, accounts: b, info: b }
    : { reviews: 'https://mybusiness.googleapis.com', accounts: 'https://mybusinessaccountmanagement.googleapis.com', info: 'https://mybusinessbusinessinformation.googleapis.com' };
};
const PLACES = () => env('HEMWEB_SOCIAL_GOOGLE_PLACES_API') || 'https://places.googleapis.com';
const SCOPE = 'https://www.googleapis.com/auth/business.manage';

// ---------------------------------------------------------------- shared
const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
// Google puts a translation in front of the review: "(Translated by Google) …\n\n(Original)\n…"; the reviewer's own words
function original(text) {
  const s = String(text || '');
  const m = /\(Original\)\s*\n([\s\S]*)$/.exec(s);
  if (m) return m[1].trim();
  return s.replace(/^\(Translated by Google\)\s*/, '').trim();
}
const https = (u) => { const s = String(u || '').trim(); return s.startsWith('//') ? 'https:' + s : /^https:\/\//i.test(s) ? s : ''; };
const iso = (d) => { const t = Date.parse(d || ''); return Number.isFinite(t) ? new Date(t).toISOString() : ''; };
const LOCATION = /^accounts\/\d+\/locations\/\d+$/;

// ---------------------------------------------------------------- Business Profile (OAuth)
const bearer = (conn) => ({ Authorization: 'Bearer ' + ((conn.tokens && conn.tokens.access_token) || '') });

async function gbpAccounts(conn) {
  const out = [];
  let pageToken = '';
  for (let i = 0; i < 5; i++) {
    const r = await conn.http(`${GBP().accounts}/v1/accounts`, { headers: bearer(conn), query: { pageSize: 20, pageToken } }) || {};
    out.push(...(r.accounts || []));
    if (!(pageToken = r.nextPageToken)) break;
  }
  return out;
}
async function gbpLocations(conn, account) {
  const out = [];
  let pageToken = '';
  for (let i = 0; i < 5; i++) {
    const r = await conn.http(`${GBP().info}/v1/${account}/locations`, { headers: bearer(conn), query: { readMask: 'name,title,storefrontAddress,metadata', pageSize: 100, pageToken } }) || {};
    out.push(...(r.locations || []));
    if (!(pageToken = r.nextPageToken)) break;
  }
  return out;
}

const business = {
  id: 'google', name: 'Google Business Profile', brand: 'google',
  docs: 'https://developers.google.com/my-business/content/prereqs',
  help: [
    'All reviews of your business on Google, with your replies. This needs a verified Google Business Profile and access to its API, which Google grants on request.',
    '1. Go to console.cloud.google.com and create a project (or choose one).',
    '2. Ask Google for access to the Business Profile APIs for that project with the form on the developer site (link below). Google answers by email; until then the connection gives an error.',
    '3. Under APIs & Services → Library, enable "My Business Account Management API", "My Business Business Information API" and "Google My Business API".',
    '4. Under Google Auth Platform (OAuth consent screen), fill in the name of the app and your email address, add the scope …/auth/business.manage and publish the app (in testing mode the sign-in expires after 7 days).',
    '5. Under APIs & Services → Credentials, create an OAuth client ID of type "Web application" and add the redirect URI shown below under "Authorised redirect URIs".',
    '6. Paste the client ID and client secret here, save, click "Connect with Google Business Profile", sign in with the Google account that manages the business and choose the location.',
    'Only want the 5 most relevant reviews of any place on Google Maps, without asking Google for access? Use "Google Maps (Places API)" instead.',
  ].join('\n'),
  fields: [
    { name: 'client_id', label: 'OAuth client ID', placeholder: '….apps.googleusercontent.com' },
    { name: 'client_secret', label: 'OAuth client secret', secret: true },
  ],
  accountLabel: 'Location to use',
  oauth: {
    pkce: true,
    authorizeUrl: ({ creds, redirectUri, state, codeChallenge }) => {
      if (!creds.client_id) throw err(400, 'Fill in the OAuth client ID first');
      return `${OAUTH().auth}?${new URLSearchParams({
        client_id: creds.client_id, redirect_uri: redirectUri, response_type: 'code', scope: SCOPE, state,
        // offline + consent: Google sends a refresh token, so the connection keeps working
        access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true',
        ...(codeChallenge ? { code_challenge: codeChallenge, code_challenge_method: 'S256' } : {}),
      })}`;
    },
    async exchange({ creds, code, redirectUri, codeVerifier, http }) {
      const r = await http(OAUTH().token, { method: 'POST', form: { code, client_id: creds.client_id, client_secret: creds.client_secret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: codeVerifier || undefined } });
      if (!r || !r.access_token) throw err(502, 'Google did not send an access token');
      return { access_token: r.access_token, refresh_token: r.refresh_token || '', expires_at: Date.now() + (+r.expires_in || 3600) * 1000, scope: r.scope || SCOPE };
    },
    async refresh({ creds, tokens, http }) {
      const r = await http(OAUTH().token, { method: 'POST', form: { client_id: creds.client_id, client_secret: creds.client_secret, refresh_token: tokens.refresh_token, grant_type: 'refresh_token' } });
      // Google normally keeps the refresh token the same and does not send it again
      return { access_token: r.access_token, expires_at: Date.now() + (+r.expires_in || 3600) * 1000, ...(r.refresh_token ? { refresh_token: r.refresh_token } : {}) };
    },
  },
  // every location of every account the signed-in user manages
  async accounts(conn) {
    const out = [];
    for (const a of (await gbpAccounts(conn)).slice(0, 20)) {
      for (const l of await gbpLocations(conn, a.name)) {
        const id = `${a.name}/locations/${String(l.name || '').replace(/^.*\//, '')}`;   // accounts/1/locations/2
        if (!LOCATION.test(id)) continue;
        const town = l.storefrontAddress && l.storefrontAddress.locality;
        const md = l.metadata || {};
        out.push({ id, name: `${l.title || id}${town ? ` (${town})` : ''}`, extra: { placeId: md.placeId || '', mapsUri: md.mapsUri || '', newReviewUri: md.newReviewUri || '' } });
      }
    }
    return out;
  },
  async test(conn) {
    if (!conn.tokens || !conn.tokens.access_token) throw err(409, 'Click "Connect with Google Business Profile" first.');
    if (conn.account && LOCATION.test(conn.account.id)) {
      const r = await conn.http(`${GBP().reviews}/v4/${conn.account.id}/reviews`, { headers: bearer(conn), query: { pageSize: 1 } }) || {};
      return { message: `Google answers: ${conn.account.name} has ${+r.totalReviewCount || 0} reviews${r.averageRating ? `, on average ${(+r.averageRating).toFixed(1)} stars` : ''}.` };
    }
    const n = (await gbpAccounts(conn)).length;
    return { message: `Google answers: ${n} business account${n === 1 ? '' : 's'}. Choose the location to use.` };
  },
  // every review (newest first), up to 1000
  async reviews(conn) {
    const loc = conn.account && conn.account.id;
    if (!LOCATION.test(loc || '')) throw err(409, 'Choose the location to use under Social media → Connections → Google Business Profile.');
    const link = (conn.account.extra && https(conn.account.extra.mapsUri)) || '';
    const out = [];
    let pageToken = '';
    for (let i = 0; i < 20; i++) {
      const r = await conn.http(`${GBP().reviews}/v4/${loc}/reviews`, { headers: bearer(conn), query: { pageSize: 50, pageToken, orderBy: 'updateTime desc' } }) || {};
      for (const x of r.reviews || []) {
        const who = x.reviewer || {};
        out.push({
          id: String(x.reviewId || String(x.name || '').replace(/^.*\//, '')),
          author: who.isAnonymous ? 'A Google user' : String(who.displayName || 'A Google user'),
          avatar: who.isAnonymous ? '' : https(who.profilePhotoUrl),
          rating: STARS[x.starRating] || null,
          text: original(x.comment),
          date: iso(x.createTime || x.updateTime),
          url: link,
          reply: x.reviewReply && x.reviewReply.comment ? original(x.reviewReply.comment) : '',
        });
      }
      if (!(pageToken = r.nextPageToken)) break;
    }
    return out;
  },
};

// ---------------------------------------------------------------- Places API (New) (API key)
const PLACE_ID = /^[A-Za-z0-9_-]{16,300}$/;
// a Place ID as typed or pasted: the ID itself, "places/ID" or an address with ?place_id= / query_place_id=
function placeIdOf(input) {
  const s = String(input || '').trim();
  const m = /(?:[?&](?:query_)?place_id=|^place_id:|^places\/)([A-Za-z0-9_-]{16,300})/.exec(s);
  if (m) return m[1];
  return PLACE_ID.test(s) && /\d|[A-Z]/.test(s) && !/\s/.test(s) && /^(ChIJ|Ei|Gh|GhIJ)/.test(s) ? s : '';
}
const keyHeader = (conn, mask) => ({ 'X-Goog-Api-Key': conn.creds.api_key || '', 'X-Goog-FieldMask': mask });
const lang = (conn) => (/^[a-z]{2,3}(-[A-Za-z]{2})?$/.test(conn.creds.language || '') ? conn.creds.language : undefined);

// Text Search (New): the name and town of a business → [{ id, name, address }]
async function findPlaces(conn, text) {
  const q = String(text || '').trim().slice(0, 300);
  if (!q) return [];
  const r = await conn.http(`${PLACES()}/v1/places:searchText`, { method: 'POST', headers: keyHeader(conn, 'places.id,places.displayName,places.formattedAddress'), json: { textQuery: q, pageSize: 10, ...(lang(conn) ? { languageCode: lang(conn) } : {}) } }) || {};
  return (r.places || []).filter((p) => PLACE_ID.test(p.id || '')).map((p) => ({ id: p.id, name: (p.displayName && p.displayName.text) || p.id, address: p.formattedAddress || '' }));
}
async function placeDetails(conn, id) {
  if (!PLACE_ID.test(id || '')) throw err(409, 'Choose your business under Social media → Connections → Google Maps (Places API).');
  return await conn.http(`${PLACES()}/v1/places/${encodeURIComponent(id)}`, {
    headers: keyHeader(conn, 'id,displayName,formattedAddress,rating,userRatingCount,googleMapsUri,reviews'), query: { languageCode: lang(conn) },
  }) || {};
}

const places = {
  id: 'google-places', name: 'Google Maps (Places API)', brand: 'google',
  docs: 'https://console.cloud.google.com/apis/library/places.googleapis.com',
  help: [
    'The rating of your business on Google Maps and at most 5 of its reviews (the ones Google finds most relevant), with an API key. No access request needed.',
    '1. Go to console.cloud.google.com, create a project (or choose one) and link a billing account: Google asks for one for the Places API, and gives a free amount every month.',
    '2. Under APIs & Services → Library, enable "Places API (New)".',
    '3. Under APIs & Services → Credentials, choose Create credentials → API key.',
    '4. Edit the key: under "API restrictions" choose "Restrict key" and tick only Places API (New); under "Application restrictions" choose "IP addresses" and add the address of this site\'s server (not "Websites": the site asks Google from the server).',
    '5. Paste the key here, type the name and town of your business (or its Place ID) and save. Then choose your business from the list.',
    'For all reviews with your replies, connect "Google Business Profile".',
  ].join('\n'),
  fields: [
    { name: 'api_key', label: 'API key', secret: true },
    { name: 'place', label: 'Your business', placeholder: 'Name and town, e.g. Bakkerij Jansen Delft (or a Place ID)', hint: 'Save, then choose your business from the list below.', max: 300 },
    { name: 'language', label: 'Language of the reviews', placeholder: 'nl', hint: 'A language code such as nl or en: Google translates the reviews into it. Empty: as written.', max: 10 },
  ],
  optional: ['language'],
  accountLabel: 'Your business on Google Maps',
  // the places that match what was typed: the owner picks the right one
  async accounts(conn) {
    if (!conn.creds.api_key) return [];
    const id = placeIdOf(conn.creds.place);
    if (id) {
      const p = await placeDetails(conn, id);
      return [{ id: p.id || id, name: `${(p.displayName && p.displayName.text) || id}${p.formattedAddress ? ` (${p.formattedAddress})` : ''}`, extra: { mapsUri: p.googleMapsUri || '' } }];
    }
    return (await findPlaces(conn, conn.creds.place)).map((p) => ({ id: p.id, name: p.address ? `${p.name} (${p.address})` : p.name }));
  },
  async test(conn) {
    if (!conn.creds.api_key) throw err(409, 'Fill in the API key first.');
    if (conn.account && conn.account.id) {
      const p = await placeDetails(conn, conn.account.id);
      const name = (p.displayName && p.displayName.text) || conn.account.name;
      return { message: `Google answers: ${name}${p.rating ? `, ${(+p.rating).toFixed(1)} stars from ${+p.userRatingCount || 0} reviews` : ''}; ${(p.reviews || []).length} reviews can be shown.` };
    }
    const n = (await places.accounts(conn)).length;
    if (!n) throw err(404, 'Google found no place for that name. Try the name and the town, or paste the Place ID.');
    return { message: `Google answers: ${n} place${n === 1 ? '' : 's'} found. Choose your business below.` };
  },
  async reviews(conn) {
    const p = await placeDetails(conn, conn.account && conn.account.id);
    const translated = !!lang(conn);
    return (p.reviews || []).map((x) => {
      const by = x.authorAttribution || {};
      const text = translated ? (x.text && x.text.text) || (x.originalText && x.originalText.text) : (x.originalText && x.originalText.text) || (x.text && x.text.text);
      return {
        id: String(x.name || '').replace(/^.*\/reviews\//, '') || `${by.displayName || ''}-${x.publishTime || ''}`,
        author: String(by.displayName || 'A Google user'),
        avatar: https(by.photoUri),
        rating: Number.isFinite(+x.rating) && +x.rating >= 1 ? Math.min(5, Math.round(+x.rating)) : null,
        text: String(text || '').trim(),
        date: iso(x.publishTime),
        url: https(x.googleMapsUri) || https(p.googleMapsUri),
        reply: '',
      };
    });
  },
  // for screens and tests: the place's own numbers
  findPlaces, placeDetails,
};

module.exports = [business, places];
module.exports.placeIdOf = placeIdOf;
module.exports.original = original;
