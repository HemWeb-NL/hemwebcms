'use strict';
// Addresses at checkout: the form of each country (fields, names, postal codes written the local way, states and
// provinces) and address suggestions worldwide through Photon, Geoapify, Google Places and Mapbox (a stand-in for
// each answers the CMS here).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startServer, client } = require('./helpers');

function mockAddresses() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      calls.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers: req.headers, body });
      const json = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
      if (u.pathname === '/photon/api/') return json(200, { features: [
        { properties: { osm_type: 'N', osm_id: 1, countrycode: 'GB', housenumber: '10', street: 'Downing Street', postcode: 'SW1A 2AA', city: 'London', country: 'United Kingdom' } },
        { properties: { osm_type: 'N', osm_id: 2, countrycode: 'DE', housenumber: '1', street: 'Pariser Platz', postcode: '10117', city: 'Berlin', country: 'Deutschland' } },
        { properties: { osm_type: 'W', osm_id: 3, countrycode: 'DE', type: 'city', name: 'Berlin' } },
      ] });
      if (u.pathname === '/geoapify/v1/geocode/autocomplete') {
        if (u.searchParams.get('apiKey') !== 'geo-key') return json(401, { message: 'Invalid apiKey' });
        return json(200, { results: [{ place_id: 'p1', country_code: 'us', housenumber: '1600', street: 'Pennsylvania Avenue NW', postcode: '20500', city: 'Washington', state: 'District of Columbia', state_code: 'DC', address_line1: '1600 Pennsylvania Avenue NW', formatted: '1600 Pennsylvania Avenue NW, Washington, DC 20500, United States' }] });
      }
      if (u.pathname === '/google/v1/places:autocomplete') {
        if (req.headers['x-goog-api-key'] !== 'g-key') return json(403, { error: { message: 'API key not valid' } });
        return json(200, { suggestions: [{ placePrediction: { placeId: 'ChIJ_toronto_123', text: { text: '290 Bremner Blvd, Toronto, ON, Canada' } } }] });
      }
      if (u.pathname.startsWith('/google/v1/places/')) return json(200, { formattedAddress: '290 Bremner Blvd, Toronto, ON M5V 3L9, Canada', addressComponents: [
        { longText: '290', shortText: '290', types: ['street_number'] }, { longText: 'Bremner Boulevard', shortText: 'Bremner Blvd', types: ['route'] },
        { longText: 'Toronto', shortText: 'Toronto', types: ['locality', 'political'] }, { longText: 'Ontario', shortText: 'ON', types: ['administrative_area_level_1', 'political'] },
        { longText: 'Canada', shortText: 'CA', types: ['country', 'political'] }, { longText: 'M5V 3L9', shortText: 'M5V 3L9', types: ['postal_code'] }] });
      if (u.pathname === '/mapbox/search/geocode/v6/forward') return json(200, { features: [{ id: 'mb1', properties: { full_address: 'Kerkstraat 1, 2611 AB Delft, Netherlands', context: {
        address: { address_number: '1', street_name: 'Kerkstraat' }, postcode: { name: '2611 AB' }, place: { name: 'Delft' }, region: { name: 'Zuid-Holland', region_code: 'ZH' }, country: { country_code: 'NL', name: 'Netherlands' } } } }] });
      json(404, {});
    });
  });
  return new Promise((r) => server.listen(0, () => { const base = `http://localhost:${server.address().port}`; r({ base, calls, close: () => server.close() }); }));
}

let srv, admin, am, mug;
before(async () => {
  am = await mockAddresses();
  srv = await startServer({ HEMWEB_PHOTON_URL: am.base + '/photon', HEMWEB_GEOAPIFY_URL: am.base + '/geoapify', HEMWEB_GPLACES_URL: am.base + '/google', HEMWEB_MAPBOX_URL: am.base + '/mapbox' });
  admin = client(srv.base); await admin.login();
  mug = (await admin.get('/admin/api/shop/products')).json.products.find((p) => p.slug === 'network-h-mug');
  await admin.put('/admin/api/shop/settings', { countries: 'NL, BE, DE, GB, IE, US, CA, JP, BR, HK', provider: { id: 'bank', enabled: true, account_name: 'HemWeb B.V.', iban: 'NL91 ABNA 0417 1643 00' } });
});
after(async () => { await srv.stop(); am.close(); });

const cfgOf = async () => JSON.parse(/id="hw-checkout">([^<]+)</.exec((await client(srv.base).get('/cart')).text)[1]);
const buy = (address) => client(srv.base).post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], provider: 'bank',
  customer: { name: 'Alex Doe', email: 'alex@example.com', phone: '+1 555 0100', ...address } });
const lastOrder = async () => (await admin.get('/admin/api/shop/orders/' + (await admin.get('/admin/api/shop/orders')).json.orders[0].id)).json.order;

test('the address form follows the country: fields, names, required fields, states and postal codes', async () => {
  const f = (await cfgOf()).address.formats;
  assert.deepEqual(Object.keys(f), ['NL', 'BE', 'DE', 'GB', 'IE', 'US', 'CA', 'JP', 'BR', 'HK']);
  assert.deepEqual(f.NL.rows, [['postal_code', 'house_number', 'house_addition'], ['street_name', 'city']]);
  assert.deepEqual(f.DE.rows[0], ['street_name', 'house_number']);
  assert.deepEqual(f.US.rows, [['line1'], ['line2'], ['city', 'region', 'postal_code']]);
  assert.equal(f.US.labels.postal_code, 'ZIP code'); assert.equal(f.US.labels.region, 'State'); assert.equal(f.US.regions.length, 55);
  assert.equal(f.GB.labels.postal_code, 'Postcode'); assert.equal(f.IE.labels.postal_code, 'Eircode'); assert.equal(f.BR.labels.postal_code, 'CEP');
  assert.equal(f.JP.rows[0][0], 'postal_code', 'Japanese addresses start with the postal code'); assert.equal(f.JP.regions.length, 47);
  assert.ok(!f.HK.rows.flat().includes('postal_code'), 'Hong Kong has no postal codes');
  assert.equal((await cfgOf()).address.suggest, '');
});

test('checkout: each address is checked and written the way its country writes it', async () => {
  let r = await buy({ country: 'US', line1: '1 Infinite Loop', city: 'Cupertino', postal_code: '95014' });
  assert.equal(r.status, 400); assert.equal(r.json.field, 'region'); assert.match(r.json.error, /State/);
  r = await buy({ country: 'US', line1: '1 Infinite Loop', line2: 'Building 4', city: 'Cupertino', region: 'California', postal_code: '9501' });
  assert.equal(r.status, 400); assert.equal(r.json.field, 'postal_code'); assert.match(r.json.error, /ZIP code.*95014/);
  r = await buy({ country: 'US', line1: '1 Infinite Loop', line2: 'Building 4', city: 'Cupertino', region: 'California', postal_code: '950141234' });
  assert.equal(r.status, 200, r.text);
  let c = (await lastOrder()).customer;
  assert.deepEqual([c.street, c.address2, c.city, c.region, c.postal_code, c.country], ['1 Infinite Loop', 'Building 4', 'Cupertino', 'CA', '95014-1234', 'US']);
  r = await buy({ country: 'GB', line1: '10 Downing Street', city: 'London', postal_code: 'sw1a2aa' });
  assert.equal(r.status, 200, r.text); assert.equal((await lastOrder()).customer.postal_code, 'SW1A 2AA');
  r = await buy({ country: 'CA', line1: '290 Bremner Blvd', city: 'Toronto', region: 'ON', postal_code: 'm5v3l9' });
  assert.equal(r.status, 200, r.text); assert.equal((await lastOrder()).customer.postal_code, 'M5V 3L9');
  r = await buy({ country: 'DE', street_name: 'Pariser Platz', house_number: '1', postal_code: '10117', city: 'Berlin' });
  assert.equal(r.status, 200, r.text); assert.equal((await lastOrder()).customer.street, 'Pariser Platz 1');
  r = await buy({ country: 'DE', street_name: 'Pariser Platz', house_number: 'one', postal_code: '10117', city: 'Berlin' });
  assert.equal(r.status, 400); assert.equal(r.json.field, 'house_number');
  r = await buy({ country: 'NL', street_name: 'Kerkstraat', house_number: '1', house_addition: 'b', postal_code: '2611ab', city: 'Delft' });
  assert.equal(r.status, 200, r.text);
  c = (await lastOrder()).customer; assert.deepEqual([c.street, c.postal_code], ['Kerkstraat 1B', '2611 AB']);
  r = await buy({ country: 'JP', postal_code: '1000001', region: '13', city: 'Chiyoda-ku', line1: '1-1 Chiyoda' });
  assert.equal(r.status, 200, r.text); c = (await lastOrder()).customer; assert.deepEqual([c.postal_code, c.region], ['100-0001', '13']);
  r = await buy({ country: 'HK', line1: '1 Queen’s Road Central', district: 'Central', region: 'Hong Kong Island' });
  assert.equal(r.status, 200, r.text);
  r = await buy({ country: 'BR', postal_code: '01310100', street_name: 'Avenida Paulista', house_number: '1578', district: 'Bela Vista', city: 'São Paulo', region: 'SP' });
  assert.equal(r.status, 200, r.text); assert.equal((await lastOrder()).customer.postal_code, '01310-100');
  // the older form ("Street and number" in one field) still works
  r = await buy({ country: 'BE', street: 'Grote Markt 1', postal_code: '1000', city: 'Brussel' });
  assert.equal(r.status, 200, r.text); assert.equal((await lastOrder()).customer.street, 'Grote Markt 1');
  r = await buy({ country: 'FR', line1: '1 rue de Rivoli', postal_code: '75001', city: 'Paris' });
  assert.equal(r.status, 400, 'a country the shop does not deliver to');
});

test('address suggestions: Photon (free), Geoapify, Google Places and Mapbox answer in one shape', async () => {
  const suggest = (q, country) => client(srv.base).get(`/shop-api/address/suggest?q=${encodeURIComponent(q)}&country=${country}&session=abcdef123456`);
  assert.equal((await suggest('Downing', 'GB')).status, 404, 'off by default');
  // Photon: no key; only real addresses of the chosen country
  let r = await admin.put('/admin/api/shop/settings', { address_provider: 'photon' });
  assert.equal(r.status, 200);
  assert.equal((await cfgOf()).address.suggest, 'photon');
  assert.match((await client(srv.base).get('/cart')).text, /data-ac-input/);
  let s = (await suggest('Pariser Platz 1', 'DE')).json.suggestions;
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].address, { street_name: 'Pariser Platz', house_number: '1', line1: 'Pariser Platz 1', postal_code: '10117', city: 'Berlin', country: 'DE' });
  s = (await suggest('Downing Street', 'GB')).json.suggestions;
  assert.equal(s[0].address.line1, '10 Downing Street', 'the number first where that is the custom');
  assert.deepEqual((await suggest('ab', 'DE')).json.suggestions, [], 'at least three letters');
  assert.deepEqual((await suggest('Paris', 'FR')).json.suggestions, [], 'only countries the shop delivers to');
  const t = await admin.post('/admin/api/shop/settings/address-test', {});
  assert.equal(t.status, 200, t.text); assert.match(t.json.message, /OpenStreetMap/);
  // Geoapify: the key stays on the server
  r = await admin.put('/admin/api/shop/settings', { address_provider: 'geoapify', address_key: 'geo-key' });
  assert.doesNotMatch(JSON.stringify(r.json), /geo-key/); assert.match(r.json.settings.address_key_masked, /•/);
  s = (await suggest('1600 Pennsylvania', 'US')).json.suggestions;
  assert.deepEqual([s[0].address.line1, s[0].address.region, s[0].address.postal_code], ['1600 Pennsylvania Avenue NW', 'DC', '20500']);
  assert.equal(am.calls.at(-1).query.filter, 'countrycode:us');
  // Google Places: suggestions first, the address when one is picked (one session)
  await admin.put('/admin/api/shop/settings', { address_provider: 'google', address_key: 'g-key' });
  s = (await suggest('290 Bremner', 'CA')).json.suggestions;
  assert.deepEqual(s, [{ id: 'g:ChIJ_toronto_123', label: '290 Bremner Blvd, Toronto, ON, Canada' }]);
  assert.deepEqual(JSON.parse(am.calls.at(-1).body).includedRegionCodes, ['ca']);
  const p = (await client(srv.base).get('/shop-api/address/place?id=g:ChIJ_toronto_123&session=abcdef123456')).json;
  assert.deepEqual([p.address.line1, p.address.city, p.address.region, p.address.postal_code, p.address.country], ['290 Bremner Boulevard', 'Toronto', 'ON', 'M5V 3L9', 'CA']);
  assert.equal(am.calls.at(-1).query.sessionToken, 'abcdef123456'); assert.equal(am.calls.at(-1).headers['x-goog-fieldmask'], 'addressComponents,formattedAddress');
  // a wrong key: no suggestions, the checkout simply goes on with the fields
  await admin.put('/admin/api/shop/settings', { address_key: 'wrong' });
  const bad = await suggest('290 Bremner Blvd', 'CA');
  assert.equal(bad.status, 200); assert.deepEqual(bad.json.suggestions, []); assert.equal(bad.json.unavailable, true);
  assert.equal((await admin.post('/admin/api/shop/settings/address-test', {})).status, 502);
  // Mapbox
  await admin.put('/admin/api/shop/settings', { address_provider: 'mapbox', address_key: 'pk.mapbox-token' });
  s = (await suggest('Kerkstraat 1', 'NL')).json.suggestions;
  assert.deepEqual([s[0].address.street_name, s[0].address.house_number, s[0].address.postal_code, s[0].address.city], ['Kerkstraat', '1', '2611 AB', 'Delft']);
  assert.equal(am.calls.at(-1).query.types, 'address'); assert.equal(am.calls.at(-1).query.country, 'nl');
  assert.equal((await admin.put('/admin/api/shop/settings', { address_provider: 'nope' })).status, 400);
  await admin.put('/admin/api/shop/settings', { address_provider: '' });
});
