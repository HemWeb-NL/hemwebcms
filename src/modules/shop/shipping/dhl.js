'use strict';
// DHL eCommerce Benelux (DHL Parcel NL/BE), direct: needs a DHL Parcel business account (user ID, API key, account
// number from My DHL Parcel). The API key is exchanged for a short-lived token (/authenticate/api-key).
// Labels: POST /labels. Pick-up points: /parcel-shop-locations/:country. Status: /track-trace (tracker code +
// postal code). DHL sends no status messages without a separate agreement, so the CMS asks now and then.
const crypto = require('crypto');
const { call } = require('../payments/http');
const { splitStreet, splitName, cleanPostal, point } = require('./common');

const API = (cfg) => (process.env.HEMWEB_DHL_API || (cfg.sandbox === 'true' || cfg.sandbox === true ? 'https://api-gw-accept.dhlparcel.nl' : 'https://api-gw.dhlparcel.nl')).replace(/\/$/, '');
const N = 'DHL';
const tokens = new Map(); // userId+base → { token, exp }

async function token(cfg) {
  const k = cfg.user_id + '|' + API(cfg);
  const t = tokens.get(k);
  if (t && t.exp > Date.now() + 60e3) return t.token;
  const r = await call(N, API(cfg) + '/authenticate/api-key', { method: 'POST', json: { userId: cfg.user_id, key: cfg.api_key } });
  if (!r.accessToken) throw Object.assign(new Error('DHL: the user ID or API key was refused'), { status: 400 });
  const exp = r.accessTokenExpiration ? (r.accessTokenExpiration > 1e12 ? r.accessTokenExpiration : r.accessTokenExpiration * 1000) : Date.now() + 10 * 60e3;
  tokens.set(k, { token: r.accessToken, exp, accounts: r.accountNumbers || [] });
  return r.accessToken;
}
const auth = async (cfg) => ({ Authorization: 'Bearer ' + await token(cfg) });

function status(events) {
  const list = [].concat(events || []);
  const last = list[list.length - 1] || {};
  const c = String(last.category || last.status || '').toUpperCase();
  if (/DELIVERED|CUSTOMER_PICKED_UP|PICKED_UP_BY_CUSTOMER/.test(c)) return 'delivered';
  if (/PARCELSHOP|AT_PS|READY_FOR_PICKUP|IN_PARCELSHOP/.test(c)) return 'pickup_ready';
  if (/IN_DELIVERY|OUT_FOR_DELIVERY/.test(c)) return 'out_for_delivery';
  if (/RETURN/.test(c)) return 'returned';
  if (/PROBLEM|EXCEPTION|NOT_DELIVERED|FAILED|DAMAGED/.test(c)) return 'problem';
  if (/DATA_RECEIVED|PRENOTIFICATION|LABEL/.test(c) || !c) return 'announced';
  return 'in_transit';
}
const trackUrl = (code, pc) => `https://www.dhlparcel.nl/nl/volg-uw-zending-0?tt=${encodeURIComponent(code)}&pc=${encodeURIComponent(String(pc || '').replace(/\s+/g, ''))}`;
const person = (c) => { const nm = splitName(c.name); return { firstName: nm.first, lastName: nm.last, companyName: c.company || undefined }; };
const addr = (a) => { const st = splitStreet(a.street); return { countryCode: a.country || 'NL', postalCode: cleanPostal(a.postal_code, a.country), city: a.city, street: st.street, number: st.number || undefined, addition: st.addition || undefined, isBusiness: !!a.company }; };

module.exports = {
  id: 'dhl', name: 'DHL Parcel', multi: false,
  about: 'Your own DHL Parcel (DHL eCommerce Benelux) contract, directly. Labels, track & trace and DHL ServicePoints.',
  carriers: 'DHL',
  setup: 'My DHL Parcel → Settings → API keys: create a key; the user ID and account number are shown there.',
  fields: [
    { name: 'user_id', label: 'User ID', placeholder: '3f2c…' },
    { name: 'api_key', label: 'API key', secret: true },
    { name: 'account_id', label: 'Account number', placeholder: '01234567', check: (v) => (/^\d{4,12}$/.test(v) ? '' : 'the account number is a number') },
    { name: 'parcel_type', label: 'Parcel size', type: 'select', default: 'SMALL', options: [['XSMALL', 'Extra small'], ['SMALL', 'Small'], ['MEDIUM', 'Medium'], ['LARGE', 'Large'], ['XLARGE', 'Extra large']] },
    { name: 'sandbox', label: 'Test environment (accept)', type: 'check', default: '' },
  ],
  webhook: false, points: true, cancels: false,
  ready: (cfg) => !!(cfg.user_id && cfg.api_key && cfg.account_id),

  async test(cfg) {
    tokens.delete(cfg.user_id + '|' + API(cfg));
    await token(cfg);
    const acc = (tokens.get(cfg.user_id + '|' + API(cfg)) || {}).accounts || [];
    if (acc.length && !acc.map(String).includes(String(cfg.account_id))) return `signed in, but account ${cfg.account_id} is not one of this key’s accounts (${acc.join(', ')})`;
    return `signed in${cfg.sandbox === 'true' ? ' (test environment)' : ''}`;
  },

  async points(cfg, q) {
    const u = new URL(`${API(cfg)}/parcel-shop-locations/${encodeURIComponent(q.country)}`);
    u.searchParams.set('postalCode', cleanPostal(q.postal_code, q.country));
    if (q.city) u.searchParams.set('city', q.city);
    if (q.number) u.searchParams.set('houseNumber', q.number);
    u.searchParams.set('limit', String(q.limit || 12));
    const r = await call(N, u.toString(), {});
    return [].concat(r || []).slice(0, q.limit || 12).map((x) => {
      const a = x.address || {}, g = x.geoLocation || {};
      return point({ id: x.id, carrier: 'dhl', name: x.name, street: a.street, number: [a.number, a.addition].filter(Boolean).join(' '), postal_code: a.zipCode || a.postalCode,
        city: a.city, country: a.countryCode || q.country, lat: g.latitude, lng: g.longitude, distance: x.distance,
        hours: [].concat(x.openingTimes || []).map((t) => ({ day: +t.weekDay === 0 ? 7 : +t.weekDay, open: t.timeFrom, close: t.timeTo })),
        extra: { shop_type: x.shopType || '' } });
    });
  },

  async create({ order, cfg, sender, pt }) {
    const c = order.customer, cc = c.country || 'NL';
    const labelId = crypto.randomUUID();
    const body = {
      labelId, labelFormat: 'pdf', orderReference: order.number, parcelTypeKey: cfg.parcel_type || 'SMALL', accountId: String(cfg.account_id),
      receiver: { name: person(c), address: pt ? { ...addr(c), street: addr(c).street || pt.street } : addr(c), email: c.email, phoneNumber: c.phone || undefined },
      shipper: { name: { companyName: sender.company || sender.name, firstName: sender.company ? undefined : splitName(sender.name).first, lastName: sender.company ? undefined : splitName(sender.name).last }, address: { ...addr(sender), isBusiness: true }, email: sender.email || undefined, phoneNumber: sender.phone || undefined },
      options: pt ? [{ key: 'PS', input: pt.id }] : [{ key: 'DOOR' }], returnLabel: false, pieceNumber: 1, quantity: 1,
    };
    const r = await call(N, API(cfg) + '/labels', { method: 'POST', headers: await auth(cfg), json: body, timeout: 30000 });
    if (!r.trackerCode) throw Object.assign(new Error('DHL: no label was returned'), { status: 502 });
    let label = null;
    if (r.pdf && r.pdf.length > 100) label = Buffer.from(r.pdf, 'base64');
    else label = await this.label({ ref: r.labelId || labelId }, cfg).catch(() => null);
    return { ref: r.labelId || labelId, parcel_ref: r.trackerCode, carrier: 'dhl', tracking_number: r.trackerCode, tracking_url: trackUrl(r.trackerCode, c.postal_code || (pt && pt.postal_code)),
      status: 'announced', status_text: 'Label made', label, postal: cleanPostal(c.postal_code || (pt && pt.postal_code), cc) };
  },

  async label(ship, cfg) {
    return call(N, `${API(cfg)}/labels/${encodeURIComponent(ship.ref)}`, { headers: { ...await auth(cfg), Accept: 'application/pdf' }, binary: true });
  },

  async fetch(ship, cfg, order) {
    const pc = cleanPostal((order && order.customer && order.customer.postal_code) || '', 'NL');
    const r = await call(N, `${API(cfg)}/track-trace?key=${encodeURIComponent(ship.tracking_number + '+' + pc)}`, {});
    const t = [].concat(r || [])[0] || {};
    const events = t.events || [];
    const st = t.isDelivered ? 'delivered' : status(events);
    const last = events[events.length - 1] || {};
    return { ref: ship.ref, tracking_number: ship.tracking_number, status: st, status_text: last.status || last.category || (st === 'announced' ? 'Label made' : '') };
  },
  status,
};
