'use strict';
// Address suggestions at checkout, worldwide: the customer types part of the address, picks one and the fields fill.
// The shop asks through the CMS (/shop-api/address/suggest and /place), so keys stay on the server and every provider
// answers in the same shape:
//   { id, label, address?: { street_name, house_number, line1, postal_code, city, district, region, country } }
// Providers (Shop settings → Checkout):
//   photon    OpenStreetMap through Photon (photon.komoot.io): free, no key, fair use (the CMS throttles and caches)
//   geoapify  Geoapify Autocomplete API (free tier with a key): addresses worldwide
//   google    Google Places API (New): Autocomplete + Place Details with a session token (billed per session)
//   mapbox    Mapbox Geocoding API v6, address type, with an access token
// Dutch addresses keep their own lookup by postal code and house number (PDOK, local.js).
const security = require('../../core/security');

const URL_OF = {
  photon: () => (process.env.HEMWEB_PHOTON_URL || 'https://photon.komoot.io').replace(/\/$/, ''),
  geoapify: () => (process.env.HEMWEB_GEOAPIFY_URL || 'https://api.geoapify.com').replace(/\/$/, ''),
  google: () => (process.env.HEMWEB_GPLACES_URL || 'https://places.googleapis.com').replace(/\/$/, ''),
  mapbox: () => (process.env.HEMWEB_MAPBOX_URL || 'https://api.mapbox.com').replace(/\/$/, ''),
};
const PROVIDERS = [
  { id: 'photon', name: 'OpenStreetMap (Photon)', key: false, about: 'Free, no key. Good coverage in Europe; house numbers are missing in places. Fair use: fine for a shop.' },
  { id: 'geoapify', name: 'Geoapify', key: true, about: 'Addresses worldwide from OpenStreetMap and open data; a free tier of 3,000 requests a day. Key: myprojects.geoapify.com.' },
  { id: 'google', name: 'Google Places', key: true, about: 'The widest coverage worldwide. Needs a Google Cloud key with Places API (New); billed per address search.' },
  { id: 'mapbox', name: 'Mapbox', key: true, about: 'Addresses worldwide; a free tier each month. Access token: account.mapbox.com.' },
];
const get = (id) => PROVIDERS.find((p) => p.id === id) || null;

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { Accept: 'application/json', 'User-Agent': 'HemwebCMS address lookup', ...(opts.headers || {}) }, signal: AbortSignal.timeout(6000) });
  const text = await res.text();
  let j; try { j = text ? JSON.parse(text) : {}; } catch { j = {}; }
  if (!res.ok) throw Object.assign(new Error((j.error && (j.error.message || j.error)) || j.message || `the address service answered ${res.status}`), { status: 502 });
  return j;
}

const clean = (a) => {
  const out = {};
  for (const k of ['street_name', 'house_number', 'line1', 'postal_code', 'city', 'district', 'region', 'country']) if (a[k]) out[k] = String(a[k]).trim().slice(0, 150);
  if (out.country) out.country = out.country.toUpperCase();
  if (!out.line1 && out.street_name) out.line1 = [out.street_name, out.house_number].filter(Boolean).join(' ');
  return out;
};
// "350 5th Ave" where the number comes first, "Kerkstraat 1" elsewhere
const NUMBER_FIRST = new Set(['US', 'CA', 'AU', 'NZ', 'GB', 'IE', 'FR', 'LU', 'IN', 'ZA', 'SG', 'MY', 'PH', 'IL', 'TH', 'SA', 'AE']);
const line1Of = (cc, street, number) => (!street ? '' : !number ? street : NUMBER_FIRST.has(String(cc).toUpperCase()) ? `${number} ${street}` : `${street} ${number}`);

const ADAPTERS = {
  async photon({ q, country, lang }) {
    const p = new URLSearchParams({ q, limit: '10', lang: ['en', 'de', 'fr', 'it'].includes(lang) ? lang : 'default' });
    p.append('layer', 'house'); p.append('layer', 'street');
    const j = await fetchJson(`${URL_OF.photon()}/api/?${p}`);
    return (j.features || []).map((f) => f.properties || {}).filter((x) => !country || String(x.countrycode || '').toUpperCase() === country).slice(0, 6).map((x) => {
      const cc = String(x.countrycode || country || '').toUpperCase();
      const a = clean({ street_name: x.street || (x.type === 'street' ? x.name : ''), house_number: x.housenumber, postal_code: x.postcode, city: x.city || x.town || x.village, district: x.district || x.locality, region: x.state, country: cc });
      a.line1 = line1Of(cc, a.street_name, a.house_number);
      return { id: `osm:${x.osm_type || ''}${x.osm_id || ''}`, label: [a.line1, [a.postal_code, a.city].filter(Boolean).join(' '), x.country].filter(Boolean).join(', '), address: a };
    }).filter((s) => s.address.street_name);
  },
  async geoapify({ q, country, lang, key }) {
    const p = new URLSearchParams({ text: q, format: 'json', limit: '6', apiKey: key, lang: lang || 'en' });
    if (country) p.set('filter', `countrycode:${country.toLowerCase()}`);
    const j = await fetchJson(`${URL_OF.geoapify()}/v1/geocode/autocomplete?${p}`);
    return (j.results || []).map((x) => {
      const cc = String(x.country_code || country || '').toUpperCase();
      const a = clean({ street_name: x.street, house_number: x.housenumber, postal_code: x.postcode, city: x.city || x.town || x.village, district: x.suburb || x.district, region: x.state_code && cc === 'US' ? x.state_code : x.state, country: cc });
      a.line1 = x.address_line1 && x.housenumber ? x.address_line1 : line1Of(cc, a.street_name, a.house_number);
      return { id: `geo:${x.place_id || ''}`, label: x.formatted || [a.line1, a.city].join(', '), address: a };
    }).filter((s) => s.address.street_name);
  },
  // Google: suggestions first (no address yet), the address with Place Details when one is picked
  async google({ q, country, lang, key, session }) {
    const body = { input: q, languageCode: lang || 'en', ...(session ? { sessionToken: session } : {}) };
    if (country) body.includedRegionCodes = [country.toLowerCase()];
    const j = await fetchJson(`${URL_OF.google()}/v1/places:autocomplete`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key }, body: JSON.stringify(body) });
    return (j.suggestions || []).map((s) => s.placePrediction).filter(Boolean).slice(0, 6).map((p) => ({ id: `g:${p.placeId}`, label: (p.text && p.text.text) || '' }));
  },
  async googlePlace({ id, lang, key, session }) {
    const p = new URLSearchParams({ languageCode: lang || 'en' });
    if (session) p.set('sessionToken', session);
    const j = await fetchJson(`${URL_OF.google()}/v1/places/${encodeURIComponent(id)}?${p}`, { headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'addressComponents,formattedAddress' } });
    const c = (type, short) => { const x = (j.addressComponents || []).find((a) => (a.types || []).includes(type)); return x ? (short ? x.shortText : x.longText) : ''; };
    const cc = c('country', true).toUpperCase();
    const a = clean({ street_name: c('route'), house_number: c('street_number'), postal_code: c('postal_code'), city: c('locality') || c('postal_town') || c('administrative_area_level_2'),
      district: c('sublocality_level_1') || c('sublocality') || c('neighborhood'), region: ['US', 'CA', 'AU', 'BR', 'MX', 'IN', 'AE'].includes(cc) ? c('administrative_area_level_1', true) : c('administrative_area_level_1'), country: cc });
    a.line1 = line1Of(cc, a.street_name, a.house_number);
    const sub = c('subpremise'); if (sub) a.line2 = sub;
    return { id: `g:${id}`, label: j.formattedAddress || '', address: a };
  },
  async mapbox({ q, country, lang, key }) {
    const p = new URLSearchParams({ q, types: 'address', autocomplete: 'true', limit: '6', access_token: key, language: lang || 'en' });
    if (country) p.set('country', country.toLowerCase());
    const j = await fetchJson(`${URL_OF.mapbox()}/search/geocode/v6/forward?${p}`);
    return (j.features || []).map((f) => {
      const pr = f.properties || {}, cx = pr.context || {};
      const cc = String((cx.country && cx.country.country_code) || country || '').toUpperCase();
      const reg = cx.region || {};
      const a = clean({ street_name: (cx.address && cx.address.street_name) || (cx.street && cx.street.name), house_number: cx.address && cx.address.address_number,
        postal_code: cx.postcode && cx.postcode.name, city: (cx.place && cx.place.name) || (cx.locality && cx.locality.name), district: cx.neighborhood && cx.neighborhood.name,
        region: ['US', 'CA', 'AU', 'BR', 'MX', 'IN'].includes(cc) && reg.region_code ? reg.region_code : reg.name, country: cc });
      a.line1 = line1Of(cc, a.street_name, a.house_number);
      return { id: `mb:${f.id || pr.mapbox_id || ''}`, label: pr.full_address || pr.place_formatted || a.line1, address: a };
    }).filter((s) => s.address.street_name);
  },
};

// a small cache (the same letters are typed by many customers) and the settings of the shop
const cache = new Map();
const remember = (k, v) => { cache.set(k, { at: Date.now(), v }); if (cache.size > 500) cache.delete(cache.keys().next().value); return v; };
const recall = (k) => { const x = cache.get(k); return x && Date.now() - x.at < 10 * 60 * 1000 ? x.v : null; };
const conf = (s) => ({ provider: get(s.address_provider) ? s.address_provider : '', key: security.decrypt(s.address_key || '') });

async function suggest(s, { q, country, lang, session }) {
  const c = conf(s);
  if (!c.provider) throw Object.assign(new Error('Address suggestions are off'), { status: 404 });
  if (get(c.provider).key && !c.key) throw Object.assign(new Error('The address service has no key yet'), { status: 503 });
  const query = String(q || '').trim().slice(0, 200);
  if (query.length < 3) return [];
  const cc = /^[A-Za-z]{2}$/.test(country || '') ? country.toUpperCase() : '';
  const k = `${c.provider}|${cc}|${lang}|${query.toLowerCase()}`;
  return recall(k) || remember(k, await ADAPTERS[c.provider]({ q: query, country: cc, lang, key: c.key, session }));
}
async function place(s, { id, lang, session }) {
  const c = conf(s);
  const m = /^g:([\w-]{10,300})$/.exec(String(id || ''));
  if (c.provider !== 'google' || !m) throw Object.assign(new Error('Unknown address'), { status: 404 });
  const k = `place|${m[1]}|${lang}`;
  return recall(k) || remember(k, await ADAPTERS.googlePlace({ id: m[1], lang, key: c.key, session }));
}
// for the settings screen: one search proves the key works
async function test(s, country) {
  const c = conf(s);
  const q = { NL: 'Markt 1 Delft', BE: 'Grote Markt 1 Brussel', DE: 'Pariser Platz 1 Berlin', GB: '10 Downing Street London', US: '1600 Pennsylvania Avenue Washington' }[country] || 'Markt 1 Delft';
  const list = await suggest(s, { q, country, lang: 'en', session: '' });
  return { message: `${get(c.provider).name} works: ${list.length} suggestion(s) for “${q}”${list[0] ? ', e.g. ' + list[0].label : ''}.` };
}

module.exports = { PROVIDERS, get, suggest, place, test, conf };
