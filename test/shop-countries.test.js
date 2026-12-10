'use strict';
// Every country in the world at checkout (10 Dec 2026): the list of countries (ISO 3166-1, English and Dutch names,
// parts of the world), an address format for each (postal code or none, the fields in the country's order), the shop
// setting `countries` ('*' or a list, with the shop's own country first), the country select sorted by name, a
// foreign address checked at checkout, and the formats for other forms (/shop-api/countries, /shop-api/address-formats).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const world = require('../src/modules/shop/countries');
const AF = require('../src/modules/shop/address-formats');
const { startServer, client } = require('./helpers');

// ---------- the data ----------
test('every country and territory: a code, an English and a Dutch name, a part of the world and an address format', () => {
  assert.equal(world.CODES.length, 250, 'the 249 ISO 3166-1 codes and Kosovo (XK)');
  assert.equal(new Set(world.CODES).size, world.CODES.length);
  const parts = new Set(world.REGIONS.map((r) => r[0]));
  for (const [code, en, nl, part] of world.LIST) {
    assert.match(code, /^[A-Z]{2}$/); assert.ok(en && nl, code); assert.ok(parts.has(part), code);
    assert.ok(AF.FORMATS[code], `${code} has an address format`);
    const f = AF.format(code);
    for (const k of f.require) assert.ok(f.rows.flat().includes(k), `${code}: the required ${k} is in the form`);
    if (f.zip) assert.match(AF.normalizePostal(code, f.example), new RegExp(f.zip, 'i'), `${code}: its example postal code fits its pattern`);
  }
  assert.equal(world.name('DE', 'nl'), 'Duitsland'); assert.equal(world.name('CI', 'en'), "Côte d'Ivoire"); assert.equal(world.name('XX', 'en'), 'XX');
  assert.equal(world.GROUPS.find((g) => g[0] === 'eu')[3].length, 27);
  assert.deepEqual(world.sorted(['US', 'AT', 'DE', 'BE', 'NL'], 'nl', 'NL'), ['NL', 'BE', 'DE', 'AT', 'US'], 'België, Duitsland, Oostenrijk, Verenigde Staten');
  assert.deepEqual(world.sorted(['US', 'AT', 'DE', 'BE', 'NL'], 'en', 'DE'), ['DE', 'AT', 'BE', 'NL', 'US']);
});

test('the address formats of a sample of countries: fields, order, names, required fields, postal codes', () => {
  const f = (cc) => AF.format(cc), fields = (cc) => f(cc).rows.flat();
  assert.deepEqual(f('NL').rows, [['postal_code', 'house_number', 'house_addition'], ['street_name', 'city']]);
  assert.deepEqual(f('BE').rows[0], ['street_name', 'house_number']); assert.equal(f('BE').example, '1000');
  assert.deepEqual(f('DE').require, ['street_name', 'house_number', 'postal_code', 'city']);
  assert.deepEqual(f('FR').rows, [['line1'], ['line2'], ['postal_code', 'city']]); assert.equal(f('FR').example, '75001');
  assert.equal(f('GB').labels.postal_code, 'Postcode'); assert.equal(f('GB').labels.city, 'Town/City'); assert.deepEqual(f('GB').rows.at(-1), ['postal_code']);
  assert.deepEqual(f('US').rows.at(-1), ['city', 'region', 'postal_code']); assert.equal(f('US').labels.postal_code, 'ZIP code'); assert.ok(f('US').require.includes('region'));
  assert.equal(f('CA').labels.region, 'Province'); assert.equal(f('CA').example, 'K1A 0B1');
  assert.equal(f('IE').labels.postal_code, 'Eircode'); assert.ok(!f('IE').require.includes('postal_code'), 'the Eircode may be left out'); assert.ok(!f('IE').require.includes('region'));
  assert.equal(f('JP').rows[0][0], 'postal_code'); assert.equal(f('JP').regions.length, 47);
  assert.equal(f('BR').labels.postal_code, 'CEP'); assert.ok(f('BR').require.includes('district'));
  assert.equal(f('AU').labels.city, 'Suburb'); assert.equal(f('AU').labels.postal_code, 'Postcode'); assert.equal(f('AU').regions.length, 8);
  assert.ok(!fields('HK').includes('postal_code'), 'Hong Kong has no postal codes');
  assert.ok(!fields('AE').includes('postal_code'), 'the Emirates have no postal codes'); assert.equal(f('AE').labels.region, 'Emirate'); assert.ok(f('AE').require.includes('region'));
  // countries without a written-out format: from the table
  for (const cc of ['GH', 'JM', 'QA', 'BO', 'ZW', 'AG', 'TL']) assert.ok(!fields(cc).includes('postal_code') && !AF.hasPostal(cc), `${cc}: no postal code`);
  assert.deepEqual(f('MK').rows, [['line1'], ['line2'], ['postal_code', 'city']]); assert.ok(f('MK').require.includes('postal_code'));
  assert.deepEqual(f('NP').rows.at(-1), ['city', 'postal_code']);
  assert.ok(f('RU').require.includes('region')); assert.deepEqual(f('RU').rows.at(-1), ['postal_code']);
  assert.equal(f('PR').labels.postal_code, 'ZIP code'); assert.equal(f('JE').labels.postal_code, 'Postcode');
  // a code with no country: a careful default (postal code asked, not required)
  assert.ok(!f('ZZ').require.includes('postal_code')); assert.ok(fields('ZZ').includes('postal_code'));
  // postal codes written the local way
  assert.equal(AF.normalizePostal('MD', '2012'), 'MD-2012'); assert.equal(AF.normalizePostal('AD', '500'), 'AD500');
  assert.equal(AF.normalizePostal('JE', 'je23ab'), 'JE2 3AB'); assert.equal(AF.normalizePostal('PR', '009011234'), '00901-1234');
  // the lines of an address follow the country's form
  assert.deepEqual(AF.lines({ country: 'NP', street: 'Thamel Marg 5', city: 'Kathmandu', postal_code: '44600' }), ['Thamel Marg 5', 'Kathmandu 44600']);
  assert.deepEqual(AF.lines({ country: 'IT', street: 'Via del Corso 1', city: 'Roma', region: 'RM', postal_code: '00186' }), ['Via del Corso 1', '00186 Roma RM']);
  assert.deepEqual(AF.lines({ country: 'RU', street: 'ul. Tverskaya 1', city: 'Moskva', region: 'Moskva', postal_code: '125009' }), ['ul. Tverskaya 1', 'Moskva', 'Moskva', '125009']);
  // compact: only the labels that differ, for a checkout with every country
  assert.deepEqual(AF.compact('MK').labels, {}); assert.equal(AF.compact('US').labels.postal_code, 'ZIP code'); assert.ok(!AF.compact('US').autocomplete);
  assert.equal(AF.labels().postal_code, 'Postal code');
});

// ---------- the setting and the checkout ----------
let srv, admin, mug;
before(async () => {
  srv = await startServer();
  admin = client(srv.base); await admin.login();
  mug = (await admin.get('/admin/api/shop/products')).json.products.find((p) => p.slug === 'network-h-mug');
  const r = await admin.put('/admin/api/shop/settings', { provider: { id: 'bank', enabled: true, account_name: 'HemWeb B.V.', iban: 'NL91 ABNA 0417 1643 00' } });
  assert.equal(r.status, 200, r.text);
});
after(async () => { await srv.stop(); });

const save = (b) => admin.put('/admin/api/shop/settings', b);
const page = async () => (await client(srv.base).get('/cart')).text;
const cfgOf = (html) => JSON.parse(/id="hw-checkout">([^<]+)</.exec(html)[1]);
const options = (html) => [...(/<select name="country"[^>]*>([\s\S]*?)<\/select>/.exec(html) || [])[1].matchAll(/<option value="([A-Z]{2})"( selected)?>([^<]*)</g)].map((m) => ({ code: m[1], selected: !!m[2], name: m[3] }));
const buy = (address) => client(srv.base).post('/shop-api/checkout', { items: [{ id: mug.id, qty: 1 }], provider: 'bank',
  customer: { name: 'Alex Doe', email: 'alex@example.com', phone: '+31 6 12345678', ...address } });
const lastOrder = async () => (await admin.get('/admin/api/shop/orders/' + (await admin.get('/admin/api/shop/orders')).json.orders[0].id)).json.order;

test('the setting: a list of codes or * (every country), unknown codes refused, the shop\'s own country first', async () => {
  assert.match((await save({ countries: 'NL, XX' })).json.error, /Unknown country code: XX/);
  assert.match((await save({ countries: 'NL, B' })).json.error, /two-letter codes/);
  assert.match((await save({ country_default: 'ZZ' })).json.error, /Unknown country code/);
  let r = await save({ countries: 'nl, de, fr', country_default: '' });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.settings.countries, 'NL,DE,FR');
  assert.deepEqual(cfgOf(await page()).countries, ['NL', 'DE', 'FR']);
  await save({ country_default: 'FR' });
  assert.deepEqual(cfgOf(await page()).countries, ['FR', 'NL', 'DE'], 'the own country first');
  await save({ country_default: 'US' });
  assert.deepEqual(cfgOf(await page()).countries, ['NL', 'DE', 'FR'], 'an own country the shop does not deliver to: the first of the list');
  r = await save({ countries: '*', country_default: 'BE' });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.settings.countries, '*'); assert.equal(r.json.settings.country_default, 'BE');
  const html = await page(), cfg = cfgOf(html);
  assert.equal(cfg.countries.length, 250); assert.equal(cfg.countries[0], 'BE');
  assert.equal(Object.keys(cfg.address.formats).length, 250, 'a format for every country');
  assert.equal(cfg.address.labels.postal_code, 'Postal code', 'the shared labels once'); assert.ok(cfg.address.autocomplete.postal_code);
  assert.deepEqual(cfg.address.formats.MK.labels, {}, 'per country only what differs');
  assert.ok(html.length < 400000, `the checkout stays small enough (${html.length} bytes)`);
  // the select: the own country first and selected, then every country by its name in the site's language
  const lang = (/<html[^>]*\blang="([a-z]{2})/.exec(html) || [])[1] || 'en';
  const opts = options(html);
  assert.equal(opts.length, 250); assert.equal(opts[0].code, 'BE'); assert.ok(opts[0].selected);
  assert.deepEqual(opts.map((o) => o.code), world.sorted(world.CODES, lang, 'BE'));
  assert.equal(opts.find((o) => o.code === 'DE').name, world.name('DE', lang));
});

test('checkout with every country: foreign addresses are checked and written the way their country writes them', async () => {
  await save({ countries: '*', country_default: 'NL' });
  let r = await buy({ country: 'MK', line1: 'Ulica Makedonija 11', postal_code: '1000', city: 'Skopje' });
  assert.equal(r.status, 200, r.text);
  let c = (await lastOrder()).customer; assert.deepEqual([c.street, c.postal_code, c.city, c.country], ['Ulica Makedonija 11', '1000', 'Skopje', 'MK']);
  r = await buy({ country: 'MK', line1: 'Ulica Makedonija 11', postal_code: '10000', city: 'Skopje' });
  assert.equal(r.status, 400); assert.equal(r.json.field, 'postal_code');
  r = await buy({ country: 'NP', line1: 'Thamel Marg 5', city: 'Kathmandu' });
  assert.equal(r.status, 400, 'Nepal has postal codes'); assert.equal(r.json.field, 'postal_code');
  r = await buy({ country: 'RU', line1: 'ul. Tverskaya 1', city: 'Moskva', postal_code: '125009' });
  assert.equal(r.status, 400, 'a Russian address needs its region'); assert.equal(r.json.field, 'region');
  r = await buy({ country: 'GH', line1: '12 Independence Avenue', city: 'Accra' });
  assert.equal(r.status, 200, 'Ghana: no postal code ' + r.text);
  r = await buy({ country: 'AE', line1: 'Sheikh Zayed Road 1', district: 'Trade Centre', region: 'Dubai' });
  assert.equal(r.status, 200, r.text); c = (await lastOrder()).customer; assert.deepEqual([c.region, c.postal_code, c.country], ['DU', '', 'AE']);
  r = await buy({ country: 'MD', line1: 'Bulevardul Stefan cel Mare 1', postal_code: '2012', city: 'Chisinau' });
  assert.equal(r.status, 200, r.text); assert.equal((await lastOrder()).customer.postal_code, 'MD-2012');
  r = await buy({ country: 'AU', line1: '1 Macquarie Street', city: 'Sydney', region: 'NSW', postal_code: '2000' });
  assert.equal(r.status, 200, r.text);
  r = await buy({ country: 'ZZ', line1: 'Nowhere 1', city: 'Atlantis' });
  assert.equal(r.status, 400, 'a code that is no country');
});

test('the countries and formats for other forms: /shop-api/countries and /shop-api/address-formats, /shop-assets/address.js', async () => {
  await save({ countries: 'NL,BE,DE', country_default: '' });
  const pub = client(srv.base);
  let r = await pub.get('/shop-api/countries?lang=nl');
  assert.equal(r.status, 200); assert.equal(r.json.default, 'NL'); assert.deepEqual(r.json.countries.map((c) => c.name), ['Nederland', 'België', 'Duitsland']);
  r = await pub.get('/shop-api/countries?all=1&lang=en');
  assert.equal(r.json.countries.length, 250); assert.equal(r.json.countries[0].code, 'NL');
  assert.equal(r.json.regions.length, 7); assert.equal(r.json.groups.find((g) => g.id === 'eu').codes.length, 27);
  assert.equal(r.json.countries.find((c) => c.code === 'JP').region, 'asia');
  r = await pub.get('/shop-api/address-formats?country=JP&lang=en');
  assert.equal(r.status, 200); assert.equal(r.json.country, 'JP'); assert.equal(r.json.format.name, 'Japan'); assert.equal(r.json.format.rows[0][0], 'postal_code');
  assert.equal(r.json.format.labels.region, 'Prefecture'); assert.ok(r.json.format.autocomplete);
  r = await pub.get('/shop-api/address-formats?country=HK,US&lang=en');
  assert.deepEqual(Object.keys(r.json.formats), ['HK', 'US']); assert.equal(r.json.formats.US.labels.postal_code, 'ZIP code');
  r = await pub.get('/shop-api/address-formats');
  assert.deepEqual(Object.keys(r.json.formats), ['NL', 'BE', 'DE'], 'without a country: the shop\'s countries');
  assert.equal((await pub.get('/shop-api/address-formats?country=*')).json.formats.ZW.name, 'Zimbabwe');
  assert.equal((await pub.get('/shop-api/address-formats?country=XX')).status, 400);
  const js = await pub.get('/shop-assets/address.js');
  assert.equal(js.status, 200); assert.match(js.text, /HemwebAddress/);
  // for a site's own list of countries (hemweb.nl, TheorieDelft; 10 Dec 2026): formats from a URL of the site, fields the
  // server drew kept, a check without the browser's message, the hidden fields without sending, a saved address
  for (const s of [/formatsUrl \|\| ds\.formatsUrl/, /data-hw-address-country/, /problem: problem/, /fill: hidden/, /set: set/, /closest\('\[hidden\],fieldset\[disabled\]'\)/]) assert.match(js.text, s);
});
