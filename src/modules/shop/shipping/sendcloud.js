'use strict';
// Sendcloud (API v3): one account for PostNL, DHL, DPD, UPS, GLS, bpost and 100+ other carriers.
// Labels: POST /shipments/announce (synchronous, the label comes back as base64). Pick-up points: /service-points.
// Status messages are signed: Sendcloud-Signature = HMAC-SHA256 of the raw body with the secret key; the CMS
// then asks Sendcloud for the shipment itself.
const crypto = require('crypto');
const { call } = require('../payments/http');
const { splitStreet, point, DAYS } = require('./common');

const API = () => (process.env.HEMWEB_SENDCLOUD_API || 'https://panel.sendcloud.sc/api/v3').replace(/\/$/, '');
const auth = (cfg) => ({ Authorization: 'Basic ' + Buffer.from(`${cfg.public_key}:${cfg.secret_key}`).toString('base64') });
const N = 'Sendcloud';

function status(code) {
  const c = String(code || '').toUpperCase();
  if (/^\d+$/.test(c)) { // the older numeric status ids
    const n = +c;
    if ([11, 93].includes(n)) return 'delivered';
    if (n === 12) return 'pickup_ready';
    if ([2000, 1999].includes(n)) return 'canceled';
    if ([8, 80, 15, 1002, 6].includes(n)) return 'problem';
    if ([1000, 1001, 13].includes(n)) return 'announced';
    if (n === 92) return 'out_for_delivery';
    return 'in_transit';
  }
  if (/DELIVERED|COLLECTED_BY_CUSTOMER/.test(c) && !/NOT_DELIVERED|UNDELIVER/.test(c)) return 'delivered';
  if (/AWAITING_CUSTOMER_PICKUP|READY_FOR_PICKUP/.test(c)) return 'pickup_ready';
  if (/CANCEL/.test(c)) return 'canceled';
  if (/RETURN/.test(c)) return 'returned';
  if (/FAILED|ERROR|UNABLE|EXCEPTION|DAMAGED|LOST/.test(c)) return 'problem';
  if (/READY_TO_SEND|ANNOUNC|NO_LABEL|NOT_COLLECTED/.test(c)) return 'announced';
  if (/DRIVER_EN_ROUTE|OUT_FOR_DELIVERY/.test(c)) return 'out_for_delivery';
  return c ? 'in_transit' : 'created';
}

const parcelOf = (data) => (data && Array.isArray(data.parcels) && data.parcels[0]) || {};
const result = (data) => {
  const pc = parcelOf(data);
  return {
    ref: String(data.id || ''), parcel_ref: pc.id ? String(pc.id) : '', carrier: (data.carrier && data.carrier.code) || (pc.carrier && pc.carrier.code) || '',
    tracking_number: pc.tracking_number || '', tracking_url: pc.tracking_url || '',
    status: status(pc.status && pc.status.code), status_text: (pc.status && pc.status.message) || '',
  };
};

function address(a) {
  const st = splitStreet(a.street);
  return { name: a.name, company_name: a.company || undefined, address_line_1: st.street, house_number: [st.number, st.addition].filter(Boolean).join(' ') || undefined,
    postal_code: a.postal_code, city: a.city, country_code: a.country || 'NL', email: a.email || undefined, phone_number: a.phone || undefined };
}

// the shipping option to use: the one set by the owner, or the first Sendcloud offers for this route
async function option(cfg, { from, to, weight, pt }) {
  const set = pt ? cfg.point_option : cfg.shipping_option;
  if (set) return set;
  const body = { from_address: { country_code: from.country || 'NL', postal_code: from.postal_code || undefined }, to_address: { country_code: to.country || 'NL', postal_code: to.postal_code || undefined },
    parcels: [{ weight: { value: (weight / 1000).toFixed(3), unit: 'kg' } }], functionalities: { last_mile: pt ? 'service_point' : 'home_delivery' } };
  if (pt && pt.carrier) body.carrier_code = pt.carrier;
  const r = await call(N, API() + '/shipping-options', { method: 'POST', headers: auth(cfg), json: body });
  const first = (r.data || [])[0];
  if (!first) throw Object.assign(new Error('Sendcloud: no shipping option for this address. Choose one in the shop settings (Shipping → Sendcloud).'), { status: 400 });
  return first.code;
}

module.exports = {
  id: 'sendcloud', name: 'Sendcloud', multi: true,
  about: 'One account for PostNL, DHL, DPD, UPS, GLS, bpost and more. Labels, track & trace and pick-up points.',
  carriers: 'PostNL, DHL, DPD, UPS, GLS, bpost and more',
  setup: 'Sendcloud → Settings → Integrations → Sendcloud API: create a key pair. Status updates: add the status address below as webhook URL in the same integration.',
  fields: [
    { name: 'public_key', label: 'Public key', placeholder: 'f0a1…' },
    { name: 'secret_key', label: 'Secret key', secret: true },
    { name: 'shipping_option', label: 'Shipping option for home delivery (optional)', placeholder: 'postnl:standard', hint: 'A shipping option code from Sendcloud. Empty: the first option Sendcloud offers for the address.' },
    { name: 'point_option', label: 'Shipping option for pick-up points (optional)', placeholder: 'postnl:standard/service-point', hint: 'Empty: the first service-point option of the point’s carrier.' },
    { name: 'point_carriers', label: 'Carriers for pick-up points', placeholder: 'postnl, dhl', default: 'postnl, dhl', hint: 'Carrier codes, separated by commas.' },
    { name: 'sender_address_id', label: 'Sender address ID (optional)', placeholder: '12345', hint: 'Empty: the sender address set under Shipping is used.', check: (v) => (/^\d+$/.test(v) ? '' : 'the sender address ID is a number') },
  ],
  webhook: true, points: true, cancels: true,
  ready: (cfg) => !!(cfg.public_key && cfg.secret_key),

  async test(cfg) {
    const r = await call(N, API() + '/shipping-options', { method: 'POST', headers: auth(cfg), json: { from_address: { country_code: 'NL' }, to_address: { country_code: 'NL' }, parcels: [{ weight: { value: '1', unit: 'kg' } }] } });
    const list = r.data || [];
    return `${list.length} shipping options${list[0] ? ', such as ' + list.slice(0, 3).map((o) => o.code).join(', ') : ''}`;
  },

  async points(cfg, q) {
    const u = new URL(API() + '/service-points');
    u.searchParams.set('country_code', q.country);
    if (q.postal_code) u.searchParams.set('address_postal_code', q.postal_code);
    if (q.number) u.searchParams.set('address_house_number', q.number);
    if (q.street) u.searchParams.set('address_street', q.street);
    if (q.city) u.searchParams.set('address_city', q.city);
    const carriers = String(cfg.point_carriers || 'postnl, dhl').split(/[\s,;]+/).filter(Boolean);
    for (const c of carriers) u.searchParams.append('carrier_code', c);
    u.searchParams.set('limit', String(q.limit || 12));
    const r = await call(N, u.toString(), { headers: auth(cfg) });
    return ((r.data && r.data.results) || []).filter((x) => !x.is_expired).map((x) => point({
      id: x.id, carrier: x.carrier && x.carrier.code, name: x.name, street: x.address && x.address.street, number: x.address && x.address.house_number,
      postal_code: x.address && x.address.postal_code, city: x.address && x.address.city, country: x.address && x.address.country_code,
      lat: x.position && x.position.latitude, lng: x.position && x.position.longitude, distance: x.distance,
      hours: Object.entries(x.opening_times || {}).flatMap(([day, slots]) => (slots || []).map((t) => ({ day: DAYS[day], open: t.start_time, close: t.end_time }))),
      extra: { carrier_point_id: x.carrier_service_point_id || '', post_number: x.requirements && x.requirements.post_number ? 'required' : '' },
    }));
  },

  async create({ order, cfg, sender, weight, pt }) {
    const to = { ...order.customer };
    const code = await option(cfg, { from: sender, to, weight, pt });
    const body = {
      from_address: cfg.sender_address_id ? { sender_address_id: +cfg.sender_address_id } : address({ ...sender, name: sender.name || sender.company }),
      to_address: address(to),
      ship_with: { type: 'shipping_option_code', properties: { shipping_option_code: code } },
      parcels: [{ weight: { value: (weight / 1000).toFixed(3), unit: 'kg' } }],
      order_number: order.number, external_reference_id: `${order.number}-${Date.now().toString(36)}`,
      total_order_price: { value: (order.total_cents / 100).toFixed(2), currency: order.currency || 'EUR' },
    };
    if (pt) {
      body.to_service_point = pt.provider && pt.provider !== 'sendcloud' ? { carrier_service_point_id: String(pt.id) }
        : { id: +pt.id || undefined, carrier_service_point_id: (pt.extra && pt.extra.carrier_point_id) || undefined };
      // the label goes to the point; the customer's own address stays for notifications
    }
    const r = await call(N, API() + '/shipments/announce', { method: 'POST', headers: auth(cfg), json: body, timeout: 45000 });
    const data = r.data || {};
    const out = result(data);
    const errs = data.errors && (Array.isArray(data.errors) ? data.errors : Object.values(data.errors)).flat().filter(Boolean);
    if (!out.ref || out.status === 'problem' || (errs && errs.length && !parcelOf(data).tracking_number)) {
      const msg = errs && errs.length ? errs.map((e) => e.detail || e.message || JSON.stringify(e)).join('; ') : 'the label could not be made';
      throw Object.assign(new Error('Sendcloud: ' + String(msg).slice(0, 300)), { status: 400 });
    }
    const pc = parcelOf(data);
    if (pc.label_file || data.label_file) out.label = Buffer.from(pc.label_file || data.label_file, 'base64');
    out.option = code;
    return out;
  },

  async label(ship, cfg) {
    return call(N, `${API()}/parcels/${encodeURIComponent(ship.parcel_ref)}/documents/label?paper_size=A6`, { headers: { ...auth(cfg), Accept: 'application/pdf' }, binary: true });
  },

  async fetch(ship, cfg) {
    const r = await call(N, `${API()}/shipments/${encodeURIComponent(ship.ref)}`, { headers: auth(cfg) });
    return result(r.data || {});
  },

  async cancel(ship, cfg) {
    await call(N, `${API()}/shipments/${encodeURIComponent(ship.ref)}/cancel`, { method: 'POST', headers: auth(cfg) });
    return { status: 'canceled', status_text: 'Cancelled' };
  },

  // → { by: 'parcel_ref', value } or null when the signature does not match
  webhook(raw, req, cfg) {
    const sig = String(req.get('sendcloud-signature') || '');
    if (!cfg.secret_key || !/^[0-9a-f]{64}$/i.test(sig)) return null;
    const mine = crypto.createHmac('sha256', cfg.secret_key).update(raw).digest('hex');
    if (!crypto.timingSafeEqual(Buffer.from(mine), Buffer.from(sig.toLowerCase()))) return null;
    let body; try { body = JSON.parse(raw.toString('utf8')); } catch { return null; }
    const pc = body.parcel || (body.data && body.data.parcel) || {};
    if (!pc.id) return { by: null };
    return { by: 'parcel_ref', value: String(pc.id) };
  },
  status,
};
