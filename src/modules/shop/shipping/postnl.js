'use strict';
// PostNL, direct (needs a PostNL business contract: API key, customer code and customer number).
// Labels: the Shipping API (POST /v1/shipment?confirm=true) makes the barcode, the label and the pre-announcement
// in one call. Pick-up points: the Location API (PostNL points). Status: the Shipment Status API by barcode.
// PostNL sends no status messages to the shop, so the CMS asks now and then.
const { call } = require('../payments/http');
const { splitStreet, splitName, cleanPostal, point, DAYS } = require('./common');

const API = (cfg) => (process.env.HEMWEB_POSTNL_API || (cfg.sandbox === 'true' || cfg.sandbox === true ? 'https://api-sandbox.postnl.nl' : 'https://api.postnl.nl')).replace(/\/$/, '');
const auth = (cfg) => ({ apikey: cfg.api_key });
const N = 'PostNL';
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

// PhaseCode 1 collection, 2 sorting, 3 distribution, 4 delivered; StatusCode 11 delivered, 13 ready at the point
function status(s) {
  if (!s) return 'announced';
  const phase = +s.PhaseCode, code = +s.StatusCode;
  if (code === 13 || /afhaal|pick ?up point|ready for (pick|collect)/i.test(s.StatusDescription || '')) return 'pickup_ready';
  if (phase === 4 || code === 11) return 'delivered';
  if (/retour|return/i.test(s.StatusDescription || '')) return 'returned';
  if (phase === 3) return 'out_for_delivery';
  if (phase === 1 || phase === 2) return 'in_transit';
  if (phase === 99 && /niet|not|probleem|problem|fout|error/i.test(s.StatusDescription || '')) return 'problem';
  return 'announced';
}
const trackUrl = (barcode, cc, pc) => `https://jouw.postnl.nl/track-and-trace/${encodeURIComponent(barcode)}-${encodeURIComponent(cc || 'NL')}-${encodeURIComponent(String(pc || '').replace(/\s+/g, ''))}`;

module.exports = {
  id: 'postnl', name: 'PostNL', multi: false,
  about: 'Your own PostNL contract, directly. Labels, track & trace and PostNL pick-up points.',
  carriers: 'PostNL',
  setup: 'PostNL Business portal → Company details → API key. Customer code and number are in your PostNL contract. Test with the sandbox key first.',
  fields: [
    { name: 'api_key', label: 'API key', secret: true },
    { name: 'customer_code', label: 'Customer code', placeholder: 'DEVC', check: (v) => (/^[A-Z0-9]{2,6}$/i.test(v) ? '' : 'the customer code is 2–6 letters') },
    { name: 'customer_number', label: 'Customer number', placeholder: '11223344', check: (v) => (/^\d{4,12}$/.test(v) ? '' : 'the customer number is a number') },
    { name: 'collection_location', label: 'Collection location (optional)', placeholder: '123456' },
    { name: 'product_code', label: 'Product code for home delivery', default: '3085', placeholder: '3085', hint: '3085 standard, 3189 signature on delivery, 3087 extra cover.' },
    { name: 'point_product_code', label: 'Product code for pick-up points', default: '3533', placeholder: '3533' },
    { name: 'sandbox', label: 'Sandbox (test labels, not valid for shipping)', type: 'check', default: '' },
  ],
  webhook: false, points: true, cancels: false,
  ready: (cfg) => !!(cfg.api_key && cfg.customer_code && cfg.customer_number),

  async test(cfg) {
    // a cheap call that needs a valid key: the nearest points to PostNL's head office
    const pts = await this.points(cfg, { country: 'NL', postal_code: '2595AK', number: '' , limit: 1 });
    return `the API key works${cfg.sandbox === 'true' ? ' (sandbox)' : ''}${pts[0] ? ', e.g. point ' + pts[0].name : ''}`;
  },

  async points(cfg, q) {
    if (!['NL', 'BE'].includes(q.country)) return [];
    const u = new URL(API(cfg) + '/shipment/v2_1/locations/nearest');
    u.searchParams.set('CountryCode', q.country); u.searchParams.set('PostalCode', cleanPostal(q.postal_code, q.country));
    if (q.city) u.searchParams.set('City', q.city);
    if (q.street) u.searchParams.set('Street', q.street);
    if (q.number) u.searchParams.set('HouseNumber', q.number);
    u.searchParams.set('DeliveryOptions', 'PG');
    const r = await call(N, u.toString(), { headers: auth(cfg) });
    const res = r.GetLocationsResult || {};
    const list = [].concat(res.ResponseLocation || []);
    return list.slice(0, q.limit || 12).map((x) => {
      const a = x.Address || {};
      const hours = [];
      for (const [day, v] of Object.entries(x.OpeningHours || {})) {
        const d = DAYS[day.toLowerCase()];
        const slots = v && typeof v === 'object' ? [].concat(v.string || []) : [].concat(v || []);
        for (const sl of slots) { const [o, c] = String(sl).split('-'); if (d && o) hours.push({ day: d, open: o, close: c || '' }); }
      }
      return point({ id: x.LocationCode, carrier: 'postnl', name: x.Name || a.CompanyName, street: a.Street, number: [a.HouseNr, a.HouseNrExt].filter(Boolean).join(' '),
        postal_code: a.Zipcode, city: a.City, country: a.Countrycode || q.country, lat: x.Latitude, lng: x.Longitude, distance: x.Distance, hours,
        extra: { retail_network_id: x.RetailNetworkID || 'PNPNL-01' } });
    });
  },

  async create({ order, cfg, sender, weight, pt }) {
    const c = order.customer, st = splitStreet(c.street), nm = splitName(c.name), ss = splitStreet(sender.street);
    const cc = c.country || 'NL';
    const receiver = { AddressType: '01', FirstName: nm.first, Name: nm.last, CompanyName: c.company || undefined, Street: st.street, HouseNr: st.number, HouseNrExt: st.addition || undefined,
      Zipcode: cleanPostal(c.postal_code, cc), City: c.city, Countrycode: cc };
    const shipment = {
      Addresses: [receiver], Contacts: [{ ContactType: '01', Email: c.email, SMSNr: c.phone || undefined }],
      Dimension: { Weight: String(Math.max(1, Math.round(weight))) }, ProductCodeDelivery: pt ? (cfg.point_product_code || '3533') : (cfg.product_code || '3085'), Reference: order.number,
    };
    if (pt) {
      // pick-up at a PostNL point: the point is address type 09; the customer stays the receiver (01)
      if (!receiver.Street) Object.assign(receiver, { Street: pt.street, HouseNr: pt.number, Zipcode: cleanPostal(pt.postal_code, pt.country), City: pt.city, Countrycode: pt.country || cc });
      shipment.Addresses.push({ AddressType: '09', CompanyName: pt.name, Street: pt.street, HouseNr: String(pt.number || '').split(' ')[0], HouseNrExt: String(pt.number || '').split(' ').slice(1).join(' ') || undefined,
        Zipcode: cleanPostal(pt.postal_code, pt.country), City: pt.city, Countrycode: pt.country || cc });
      shipment.DeliveryAddress = '09';
    }
    const body = {
      Customer: { CustomerCode: cfg.customer_code, CustomerNumber: cfg.customer_number, CollectionLocation: cfg.collection_location || undefined,
        Address: { AddressType: '02', CompanyName: sender.company || sender.name, Street: ss.street, HouseNr: ss.number, HouseNrExt: ss.addition || undefined, Zipcode: cleanPostal(sender.postal_code, sender.country), City: sender.city, Countrycode: sender.country || 'NL' },
        Email: sender.email || undefined },
      Message: { MessageID: String(order.id) + Date.now().toString(36), MessageTimeStamp: stamp(), Printertype: 'GraphicFile|PDF' },
      Shipments: [shipment],
    };
    const r = await call(N, API(cfg) + '/v1/shipment?confirm=true', { method: 'POST', headers: auth(cfg), json: body, timeout: 30000 });
    const rs = (r.ResponseShipments || [])[0] || {};
    if (!rs.Barcode) {
      const e = (rs.Errors || [])[0];
      throw Object.assign(new Error('PostNL: ' + ((e && (e.Description || e.Error)) || 'no label was returned')), { status: 400 });
    }
    const lbl = (rs.Labels || []).find((l) => /label/i.test(l.Labeltype || 'Label')) || (rs.Labels || [])[0];
    return { ref: rs.Barcode, parcel_ref: '', carrier: 'postnl', tracking_number: rs.Barcode, tracking_url: trackUrl(rs.Barcode, cc, pt ? c.postal_code || pt.postal_code : c.postal_code),
      status: 'announced', status_text: 'Pre-announced to PostNL', label: lbl && lbl.Content ? Buffer.from(lbl.Content, 'base64') : null };
  },

  // the label is only returned when it is made
  async label() { throw Object.assign(new Error('PostNL: the label is no longer available. Cancel this shipment and make a new label.'), { status: 404 }); },

  async fetch(ship, cfg) {
    const r = await call(N, `${API(cfg)}/shipment/v2/status/barcode/${encodeURIComponent(ship.ref)}?detail=false`, { headers: auth(cfg) });
    const sh = [].concat((r.CurrentStatus && r.CurrentStatus.Shipment) || [])[0] || {};
    const s = sh.Status || null;
    return { ref: ship.ref, tracking_number: ship.ref, status: status(s), status_text: (s && (s.StatusDescription || s.PhaseDescription)) || 'Pre-announced' };
  },
  status,
};
