'use strict';
// A stand-in for the shipping connections (Sendcloud v3, MyParcel, PostNL, DHL Parcel) for tests and for trying
// labels by hand. const m = await shipMock(); env: HEMWEB_SENDCLOUD_API=m.base + '/sendcloud',
// HEMWEB_MYPARCEL_API=m.base + '/myparcel', HEMWEB_POSTNL_API=m.base + '/postnl', HEMWEB_DHL_API=m.base + '/dhl'.
// m.set(provider, ref, status) changes a parcel's status the way that carrier reports it.
// Credentials that contain "wrong" are refused. node test/fixtures/ship-mock.js [port] starts one by hand.
const http = require('http');
const crypto = require('crypto');

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

function shipMock({ port = 0 } = {}) {
  const calls = [], sc = new Map(), mp = new Map(), pn = new Map(), dhl = new Map();
  let n = 0;
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const call = { method: req.method, path: p, query: Object.fromEntries(url.searchParams), headers: req.headers, body };
    try { call.json = body ? JSON.parse(body) : null; } catch { call.json = null; }
    calls.push(call);
    const json = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    const pdf = () => { res.writeHead(200, { 'Content-Type': 'application/pdf' }); res.end(PDF); };
    const auth = req.headers.authorization || '';

    // ---------------- Sendcloud v3 ----------------
    if (p.startsWith('/sendcloud/')) {
      const cred = Buffer.from(auth.replace(/^Basic /, ''), 'base64').toString();
      if (!auth.startsWith('Basic ') || /wrong/.test(cred)) return json(401, { errors: [{ status: '401', code: 'authentication_failed', detail: 'Invalid username/password.' }] });
      const q = p.slice('/sendcloud'.length);
      if (q === '/shipping-options' && req.method === 'POST') {
        const sp = call.json.functionalities && call.json.functionalities.last_mile === 'service_point';
        const carrier = call.json.carrier_code || 'postnl';
        return json(200, { data: [{ code: sp ? `${carrier}:standard/service-point` : 'postnl:standard', name: sp ? 'Service point' : 'PostNL Standard', carrier: { code: carrier } }, { code: 'dhl:standard', carrier: { code: 'dhl' } }], message: null });
      }
      if (q === '/service-points' && req.method === 'GET') {
        const carriers = url.searchParams.getAll('carrier_code');
        const all = [
          { id: 10001, name: 'Primera Markt', carrier: { code: 'postnl', name: 'PostNL' }, carrier_service_point_id: '176227', address: { street: 'Markt', house_number: '3', postal_code: '2611GS', city: 'Delft', country_code: 'NL' }, position: { latitude: 52.011, longitude: 4.358 }, opening_times: { monday: [{ start_time: '09:00', end_time: '18:00' }], sunday: null }, distance: 240, is_expired: false },
          { id: 10002, name: 'DHL ServicePoint Station', carrier: { code: 'dhl', name: 'DHL' }, carrier_service_point_id: '8004-NL-272403', address: { street: 'Stationsplein', house_number: '1', postal_code: '2611BV', city: 'Delft', country_code: 'NL' }, position: { latitude: 52.006, longitude: 4.356 }, opening_times: {}, distance: 820, is_expired: false },
        ];
        return json(200, { data: { results: all.filter((x) => !carriers.length || carriers.includes(x.carrier.code)), geocoding: { status: 'matched' } } });
      }
      if (q === '/shipments/announce' && req.method === 'POST') {
        const b = call.json;
        if (!b.to_address || !b.to_address.name) return json(400, { errors: [{ status: '400', code: 'required', detail: 'This field is required.', source: { pointer: '/to_address/name' } }] });
        const id = 'shp_' + (++n), pid = 50000 + n;
        const failed = b.to_address.name === 'FAIL';
        const ship = { id, parcels: [{ id: pid, status: failed ? { code: 'ANNOUNCEMENT_FAILED', message: 'Announcement failed' } : { code: 'READY_TO_SEND', message: 'Ready to send' },
          tracking_number: failed ? '' : '3SSCLD' + String(n).padStart(7, '0'), tracking_url: failed ? null : `https://tracking.sendcloud.sc/forward?carrier=postnl&code=3SSCLD${n}`, documents: [{ document_type: 'label', link: `/parcels/${pid}/documents/label` }] }],
          carrier: { code: (b.ship_with.properties.shipping_option_code || 'postnl').split(':')[0] }, request: b, errors: failed ? { parcel_announcement_error: [{ detail: 'The house number is missing' }] } : {} };
        sc.set(id, ship);
        const out = JSON.parse(JSON.stringify(ship)); delete out.request;
        if (!failed) out.parcels[0].label_file = PDF.toString('base64');
        return json(201, { data: out });
      }
      let m = /^\/shipments\/([^/]+)$/.exec(q);
      if (m && req.method === 'GET') { const s = sc.get(m[1]); if (!s) return json(404, { errors: [{ detail: 'Not found' }] }); const o = { ...s }; delete o.request; return json(200, { data: o }); }
      m = /^\/shipments\/([^/]+)\/cancel$/.exec(q);
      if (m && req.method === 'POST') {
        const s = sc.get(m[1]); if (!s) return json(404, { errors: [{ detail: 'Not found' }] });
        if (s.parcels[0].status.code === 'DELIVERED') return json(409, { errors: [{ detail: 'The shipment was already delivered' }] });
        s.parcels[0].status = { code: 'CANCELLED', message: 'Cancelled' };
        return json(200, { data: { status: 'cancelled' } });
      }
      m = /^\/parcels\/(\d+)\/documents\/label$/.exec(q);
      if (m) return pdf();
      return json(404, { errors: [{ detail: 'no route ' + q }] });
    }

    // ---------------- MyParcel ----------------
    if (p.startsWith('/myparcel/')) {
      const q = p.slice('/myparcel'.length);
      if (q === '/pickup_locations') {
        return json(200, { data: { pickup_locations: [
          { address: { cc: 'NL', city: 'Delft', street: 'Markt', postal_code: '2611GS', number: '3' }, location: { location_name: 'Primera Markt', retail_network_id: 'PNPNL-01', distance: 240, latitude: 52.011, longitude: 4.358, location_code: '176227', opening_hours: { monday: [{ start: { date: '2026-01-01 09:00:00' }, end: { date: '2026-01-01 18:00:00' } }] } } },
        ] } });
      }
      const key = Buffer.from(auth.replace(/^bearer /i, ''), 'base64').toString();
      if (!/^bearer /i.test(auth) || /wrong/.test(key)) return json(401, { errors: [{ code: 3000, message: 'Access denied' }], message: 'Access denied' });
      if (q === '/shipments' && req.method === 'GET') return json(200, { data: { shipments: [], results: 0 } });
      if (q === '/webhook_subscriptions') return json(200, { data: req.method === 'POST' ? { ids: [{ id: 1 }] } : { webhook_subscriptions: [] } });
      if (q === '/shipments' && req.method === 'POST') {
        if (!/vnd\.shipment\+json/.test(req.headers['content-type'] || '')) return json(400, { message: 'wrong content type' });
        const sh = call.json.data.shipments[0];
        const id = 9000 + (++n);
        mp.set(String(id), { id, status: 1, barcode: '', recipient: sh.recipient, carrier_id: sh.carrier, request: sh });
        return json(200, { data: { ids: [{ id, reference_identifier: sh.reference_identifier }] } });
      }
      let m = /^\/shipment_labels\/(\d+)$/.exec(q);
      if (m) { const s = mp.get(m[1]); if (!s) return json(404, {}); if (s.status === 1) { s.status = 2; s.barcode = '3SMYPA' + String(s.id).padStart(9, '0'); } return pdf(); }
      m = /^\/shipments\/(\d+)$/.exec(q);
      if (m && req.method === 'GET') { const s = mp.get(m[1]); return json(200, { data: { shipments: s ? [{ id: s.id, status: s.status, barcode: s.barcode, recipient: s.recipient, carrier_id: s.carrier_id }] : [] } }); }
      if (m && req.method === 'DELETE') { const s = mp.get(m[1]); if (!s || s.status !== 1) return json(422, { message: 'Cannot delete' }); mp.delete(m[1]); res.writeHead(204); return res.end(); }
      m = /^\/tracktraces\/(\d+)$/.exec(q);
      if (m) { const s = mp.get(m[1]); return json(200, { data: { tracktraces: s && s.barcode ? [{ shipment_id: s.id, code: s.barcode, link_tracktrace: `https://myparcel.me/track-trace/${s.barcode}/${s.recipient.postal_code}/NL`, status: { current: s.status } }] : [] } }); }
      return json(404, { message: 'no route ' + q });
    }

    // ---------------- PostNL ----------------
    if (p.startsWith('/postnl/')) {
      if (!req.headers.apikey || /wrong/.test(req.headers.apikey)) return json(401, { message: 'Invalid API key', http_status_code: 401 });
      const q = p.slice('/postnl'.length);
      if (q === '/v1/shipment' && req.method === 'POST') {
        const b = call.json;
        if (!b.Customer || !b.Customer.CustomerCode || !b.Customer.CustomerNumber) return json(400, { Errors: [{ Code: '1', Description: 'CustomerCode is required' }] });
        const sh = b.Shipments[0];
        if (!sh.Addresses[0].Zipcode) return json(400, { Errors: [{ Code: '1280202', Description: 'Incorrect address specified in address type Receiver' }] });
        const bc = '3S' + b.Customer.CustomerCode + String(++n).padStart(9, '0');
        pn.set(bc, { request: b, status: null });
        return json(200, { MergedLabels: [], ResponseShipments: [{ Barcode: bc, Errors: [], Warnings: [], ProductCodeDelivery: sh.ProductCodeDelivery, Labels: [{ Content: PDF.toString('base64'), Labeltype: 'Label', OutputType: 'PDF' }] }] });
      }
      if (q === '/shipment/v2_1/locations/nearest') {
        return json(200, { GetLocationsResult: { ResponseLocation: [
          { LocationCode: '176227', Name: 'Primera Markt', Distance: 240, Latitude: 52.011, Longitude: 4.358, RetailNetworkID: 'PNPNL-01', Address: { Street: 'Markt', HouseNr: '3', Zipcode: '2611GS', City: 'Delft', Countrycode: 'NL' }, OpeningHours: { Monday: { string: '09:00-18:00' }, Tuesday: { string: ['09:00-12:00', '13:00-18:00'] } } },
          { LocationCode: '204511', Name: 'Jumbo Delft', Distance: 900, Latitude: 52.0, Longitude: 4.36, Address: { Street: 'Papsouwselaan', HouseNr: '119', Zipcode: '2624AN', City: 'Delft', Countrycode: 'NL' }, OpeningHours: {} },
        ] } });
      }
      const m = /^\/shipment\/v2\/status\/barcode\/(\w+)$/.exec(q);
      if (m) { const s = pn.get(m[1]); if (!s) return json(404, { Errors: [{ Description: 'Unknown barcode' }] }); return json(200, { CurrentStatus: { Shipment: [{ Barcode: m[1], Status: s.status || { PhaseCode: '1', PhaseDescription: 'Collection', StatusCode: '1', StatusDescription: 'Shipment pre-announced' } }] } }); }
      return json(404, { message: 'no route ' + q });
    }

    // ---------------- DHL Parcel ----------------
    if (p.startsWith('/dhl/')) {
      const q = p.slice('/dhl'.length);
      if (q === '/authenticate/api-key' && req.method === 'POST') {
        if (/wrong/.test(call.json.key || '')) return json(401, { key: 'INVALID_CREDENTIALS', message: 'Invalid credentials' });
        return json(200, { accessToken: 'dhl-token-' + call.json.userId, accessTokenExpiration: Math.floor(Date.now() / 1000) + 900, refreshToken: 'r', accountNumbers: ['01234567'] });
      }
      if (q.startsWith('/parcel-shop-locations/')) {
        return json(200, [{ id: '8004-NL-272403', name: 'DHL ServicePoint Station', shopType: 'parcelShop', distance: 820, address: { street: 'Stationsplein', number: '1', zipCode: '2611BV', city: 'Delft', countryCode: 'NL' }, geoLocation: { latitude: 52.006, longitude: 4.356 }, openingTimes: [{ weekDay: 1, timeFrom: '08:00', timeTo: '20:00' }] }]);
      }
      if (q === '/track-trace') {
        const [code] = String(url.searchParams.get('key') || '').split('+');
        const s = [...dhl.values()].find((x) => x.trackerCode === code);
        return json(200, s ? [{ barcode: code, isDelivered: s.events.some((e) => e.category === 'DELIVERED'), events: s.events }] : []);
      }
      if (!/^Bearer dhl-token-/.test(auth)) return json(401, { message: 'Unauthorized' });
      if (q === '/labels' && req.method === 'POST') {
        const b = call.json;
        if (!b.labelId || !b.accountId || !b.receiver) return json(400, { key: 'INVALID', message: 'labelId, accountId and receiver are required' });
        const s = { labelId: b.labelId, trackerCode: 'JVGL' + String(++n).padStart(10, '0'), request: b, events: [{ category: 'DATA_RECEIVED', status: 'Data received' }] };
        dhl.set(b.labelId, s);
        return json(201, { labelId: b.labelId, labelType: 'B2X_Generic_A4_Third', trackerCode: s.trackerCode, routingCode: 'X', orderReference: b.orderReference, pdf: PDF.toString('base64') });
      }
      if (/^\/labels\/[\w-]+$/.test(q)) return pdf();
      return json(404, { message: 'no route ' + q });
    }
    json(404, { message: 'unknown' });
  });

  // a status the way each carrier reports it
  function set(provider, ref, status) {
    if (provider === 'sendcloud') { const s = sc.get(ref); s.parcels[0].status = { code: status, message: status.toLowerCase().replace(/_/g, ' ') }; return s.parcels[0].id; }
    if (provider === 'myparcel') { mp.get(String(ref)).status = +status; return ref; }
    if (provider === 'postnl') { pn.get(ref).status = status; return ref; }
    if (provider === 'dhl') { const s = dhl.get(ref); s.events.push(typeof status === 'string' ? { category: status, status } : status); return ref; }
  }
  return new Promise((resolve) => server.listen(port, () => {
    const base = `http://localhost:${server.address().port}`;
    resolve({ base, calls, sc, mp, pn, dhl, set, PDF, close: () => server.close(),
      env: { HEMWEB_SENDCLOUD_API: base + '/sendcloud', HEMWEB_MYPARCEL_API: base + '/myparcel', HEMWEB_POSTNL_API: base + '/postnl', HEMWEB_DHL_API: base + '/dhl' },
      // a Sendcloud status message, signed like Sendcloud does
      sendcloudHook: (secret, parcelId, code = 'DELIVERED') => { const raw = JSON.stringify({ action: 'parcel_status_changed', timestamp: Date.now(), parcel: { id: parcelId, status: { code } } }); return { raw, sig: crypto.createHmac('sha256', secret).update(raw).digest('hex') }; },
    });
  }));
}

if (require.main === module) shipMock({ port: +process.argv[2] || 4592 }).then((m) => console.log('ship mock on ' + m.base));
module.exports = { shipMock };
