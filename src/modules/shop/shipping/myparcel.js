'use strict';
// MyParcel (api.myparcel.nl): PostNL, DHL, DPD, UPS and GLS through one MyParcel account, Dutch and Belgian shops.
// A shipment is made as a concept (POST /shipments), the label (GET /shipment_labels/:id) registers it with the
// carrier and gives it a barcode. Pick-up points: GET /pickup_locations. Status messages (shipment_status_change)
// carry no signature, so the CMS only takes the shipment id from them and asks MyParcel for the status itself.
const crypto = require('crypto');
const { call } = require('../payments/http');
const { splitStreet, point } = require('./common');

const API = () => (process.env.HEMWEB_MYPARCEL_API || 'https://api.myparcel.nl').replace(/\/$/, '');
const auth = (cfg) => ({ Authorization: 'bearer ' + Buffer.from(cfg.api_key).toString('base64'), 'User-Agent': 'CustomApiCall/2' });
const N = 'MyParcel';
const CARRIERS = { postnl: 1, bpost: 2, dpd: 4, dhlforyou: 9, dhlparcelconnect: 10, dhleuroplus: 11, ups: 12, gls: 14 };
const CARRIER_NAMES = Object.fromEntries(Object.entries(CARRIERS).map(([k, v]) => [v, k]));

function status(code) {
  const n = +code;
  if ([7, 9, 11, 36].includes(n)) return 'delivered';
  if ([8, 10].includes(n)) return 'pickup_ready';
  if (n === 5 || n === 34) return 'out_for_delivery';
  if ([3, 4, 6, 32, 33, 35].includes(n)) return 'in_transit';
  if (n === 2 || n === 31 || n === 12 || n === 37) return 'announced';
  if (n === 38) return 'canceled';
  if (n === 1 || n === 30) return 'created';
  return 'in_transit';
}
const TEXT = { 1: 'Concept', 2: 'Registered', 3: 'Handed to the carrier', 4: 'Sorting', 5: 'Out for delivery', 6: 'Customs', 7: 'Delivered', 8: 'Ready for pick-up', 9: 'Collected', 38: 'Credited' };

const trackUrl = (barcode, pc, cc) => (barcode ? `https://myparcel.me/track-trace/${encodeURIComponent(barcode)}/${encodeURIComponent(String(pc || '').replace(/\s+/g, ''))}/${encodeURIComponent(cc || 'NL')}` : '');

module.exports = {
  id: 'myparcel', name: 'MyParcel', multi: true,
  about: 'One account for PostNL, DHL, DPD, UPS and GLS (Netherlands and Belgium). Labels, track & trace and pick-up points.',
  carriers: 'PostNL, DHL, DPD, UPS, GLS',
  setup: 'MyParcel back office → Settings → General → API key. Status updates: the CMS registers the status address with MyParcel when you test the connection.',
  fields: [
    { name: 'api_key', label: 'API key', secret: true },
    { name: 'carrier', label: 'Carrier', type: 'select', default: 'postnl', options: [['postnl', 'PostNL'], ['dhlforyou', 'DHL For You'], ['dpd', 'DPD'], ['ups', 'UPS'], ['gls', 'GLS'], ['bpost', 'bpost']] },
    { name: 'signature', label: 'Signature on delivery', type: 'check', default: '' },
  ],
  webhook: true, points: true, cancels: true,
  ready: (cfg) => !!cfg.api_key,

  async test(cfg, { webhookUrl } = {}) {
    const r = await call(N, API() + '/shipments?size=1', { headers: auth(cfg) });
    let hook = '';
    // register the status address (https only; MyParcel refuses anything else)
    if (webhookUrl && /^https:\/\//.test(webhookUrl)) {
      try {
        const subs = await call(N, API() + '/webhook_subscriptions', { headers: auth(cfg) });
        const have = ((subs.data && subs.data.webhook_subscriptions) || []).some((x) => x.url === webhookUrl || x.URL === webhookUrl);
        if (!have) await call(N, API() + '/webhook_subscriptions', { method: 'POST', headers: { ...auth(cfg), 'Content-Type': 'application/json;charset=utf-8' }, body: JSON.stringify({ data: { webhook_subscriptions: [{ hook: 'shipment_status_change', url: webhookUrl }] } }) });
        hook = '; status updates are on';
      } catch (e) { hook = '; status updates could not be switched on (' + e.message + ')'; }
    }
    return `the API key works (${(r.data && r.data.results) ?? ((r.data && r.data.shipments) || []).length} shipments)${hook}`;
  },

  async points(cfg, q) {
    if (!['NL', 'BE'].includes(q.country)) return [];
    const u = new URL(API() + '/pickup_locations');
    u.searchParams.set('cc', q.country); u.searchParams.set('postal_code', q.postal_code); u.searchParams.set('number', q.number || '1');
    u.searchParams.set('carrier', cfg.carrier || 'postnl'); u.searchParams.set('platform', 'myparcel');
    const r = await call(N, u.toString(), { headers: { Accept: 'application/json;charset=utf-8;version=2.0', 'User-Agent': 'CustomApiCall/2' } });
    const list = (r.data && (r.data.pickup_locations || r.data.pickup)) || [];
    return list.slice(0, q.limit || 12).map((x) => {
      const a = x.address || x, l = x.location || x;
      const hours = [];
      const oh = l.opening_hours || {};
      const day = { monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7 };
      for (const [k, v] of Object.entries(oh)) for (const slot of [].concat(v || [])) {
        const t = typeof slot === 'string' ? slot.split('-') : [slot.start && slot.start.date ? slot.start.date.slice(11, 16) : slot.start, slot.end && slot.end.date ? slot.end.date.slice(11, 16) : slot.end];
        if (day[k] && t[0]) hours.push({ day: day[k], open: String(t[0]).slice(0, 5), close: String(t[1] || '').slice(0, 5) });
      }
      return point({
        id: l.location_code, carrier: cfg.carrier || 'postnl', name: l.location_name || l.location, street: a.street, number: a.number, postal_code: a.postal_code,
        city: a.city, country: a.cc || q.country, lat: l.latitude, lng: l.longitude, distance: l.distance, hours,
        extra: { retail_network_id: l.retail_network_id || '', location_name: l.location_name || l.location || '' },
      });
    });
  },

  async create({ order, cfg, weight, pt }) {
    const c = order.customer, st = splitStreet(c.street);
    const cc = c.country || 'NL';
    const options = { package_type: 1, label_description: order.number };
    if (cfg.signature === 'true' || cfg.signature === true) options.signature = 1;
    const sh = {
      carrier: CARRIERS[cfg.carrier] || 1, reference_identifier: order.number,
      recipient: { cc, city: c.city, street: st.street, number: st.number, number_suffix: st.addition || undefined, postal_code: c.postal_code, person: c.name, company: c.company || undefined, email: c.email, phone: c.phone || undefined },
      options, physical_properties: { weight: Math.max(1, Math.round(weight)) },
    };
    if (pt) {
      options.delivery_type = 4;
      sh.pickup = { postal_code: pt.postal_code, street: pt.street, city: pt.city, number: pt.number, location_name: pt.name, location_code: pt.id,
        retail_network_id: (pt.extra && pt.extra.retail_network_id) || undefined, cc: pt.country || cc };
      if (!sh.recipient.street) Object.assign(sh.recipient, { street: pt.street, number: pt.number, postal_code: pt.postal_code, city: pt.city });
    }
    const r = await call(N, API() + '/shipments', { method: 'POST', headers: { ...auth(cfg), 'Content-Type': 'application/vnd.shipment+json;charset=utf-8;version=1.1' }, body: JSON.stringify({ data: { shipments: [sh] } }), timeout: 30000 });
    const id = r.data && r.data.ids && r.data.ids[0] && r.data.ids[0].id;
    if (!id) throw Object.assign(new Error('MyParcel: the shipment was not made'), { status: 502 });
    // the label registers the shipment with the carrier and gives it a barcode
    const label = await call(N, `${API()}/shipment_labels/${id}?format=A6`, { headers: { ...auth(cfg), Accept: 'application/pdf' }, binary: true, timeout: 30000 });
    const out = await this.fetch({ ref: String(id) }, cfg, { customer: c });
    return { ...out, ref: String(id), label, carrier: CARRIER_NAMES[sh.carrier] || cfg.carrier || 'postnl' };
  },

  async label(ship, cfg) {
    return call(N, `${API()}/shipment_labels/${encodeURIComponent(ship.ref)}?format=A6`, { headers: { ...auth(cfg), Accept: 'application/pdf' }, binary: true, timeout: 30000 });
  },

  async fetch(ship, cfg) {
    const r = await call(N, `${API()}/shipments/${encodeURIComponent(ship.ref)}`, { headers: auth(cfg) });
    const s = ((r.data && r.data.shipments) || [])[0] || {};
    const rc = s.recipient || {};
    let link = '';
    try {
      const t = await call(N, `${API()}/tracktraces/${encodeURIComponent(ship.ref)}`, { headers: auth(cfg) });
      const tt = ((t.data && t.data.tracktraces) || [])[0];
      link = (tt && tt.link_tracktrace) || '';
    } catch { /* not registered yet */ }
    return { ref: String(ship.ref), parcel_ref: '', carrier: CARRIER_NAMES[s.carrier_id || s.carrier] || '', tracking_number: s.barcode || '',
      tracking_url: link || trackUrl(s.barcode, rc.postal_code, rc.cc), status: status(s.status), status_text: TEXT[s.status] || (s.status ? 'Status ' + s.status : '') };
  },

  // only a concept (not yet registered) can be deleted; a printed label that is never handed over is not charged
  async cancel(ship, cfg) {
    const cur = await this.fetch(ship, cfg).catch(() => null);
    if (cur && cur.status === 'created') {
      await call(N, `${API()}/shipments/${encodeURIComponent(ship.ref)}`, { method: 'DELETE', headers: auth(cfg), raw: true });
      return { status: 'canceled', status_text: 'Deleted at MyParcel' };
    }
    return { status: 'canceled', status_text: 'Cancelled here. MyParcel credits a registered label that is never handed over.' };
  },

  webhook(raw, req, cfg) {
    // the header holds base64(API key): a weak check, so the status is always asked from MyParcel
    const h = String(req.get('x-myparcel-authorization') || '');
    const want = cfg.api_key ? Buffer.from(cfg.api_key).toString('base64') : '';
    if (want && h && !(h.length === want.length && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(want)))) return null;
    let body; try { body = JSON.parse(raw.toString('utf8')); } catch { return null; }
    const hook = ((body.data && body.data.hooks) || [])[0] || {};
    if (!hook.shipment_id) return { by: null };
    return { by: 'ref', value: String(hook.shipment_id) };
  },
  status,
};
