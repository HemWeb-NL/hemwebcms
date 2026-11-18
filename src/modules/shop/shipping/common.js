'use strict';
// Shared pieces of the shipping connections: splitting a street line into street, house number and addition,
// names, weights, the shared shipment statuses and pick-up point clean-up.

// "Kerkstraat 12a" → { street: 'Kerkstraat', number: '12', addition: 'a' }
// "2e Hugo de Grootstraat 3 bis", "Laan van Meerdervoort 120-B", "Markt 1 A" all work; a line without a
// number keeps everything in street.
function splitStreet(line) {
  const s = String(line || '').replace(/\s+/g, ' ').trim();
  const m = /^(.*?\S)\s*,?\s+(\d{1,6})\s*(?:[-/ ]\s*)?([A-Za-z0-9]{0,6}(?:\s?bis)?)?\s*$/i.exec(s);
  if (!m || /^\d+$/.test(m[1])) return { street: s, number: '', addition: '' };
  return { street: m[1].replace(/,$/, ''), number: m[2], addition: (m[3] || '').trim() };
}

// "Sanne de Vries" → first: 'Sanne', last: 'de Vries'
function splitName(full) {
  const parts = String(full || '').trim().split(/\s+/);
  if (parts.length < 2) return { first: parts[0] || '', last: parts[0] || '' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

const cleanPostal = (pc, cc) => {
  const v = String(pc || '').toUpperCase().replace(/\s+/g, '');
  return cc === 'NL' || !cc ? v : String(pc || '').trim().toUpperCase();
};

// Shipment statuses the CMS uses, whatever the carrier says:
//   created          label being made, or made but not yet handed to the carrier
//   announced        the carrier knows about it (label printed / data received)
//   in_transit       picked up, being sorted
//   out_for_delivery on its way to the customer today
//   pickup_ready     waiting at the pick-up point
//   delivered        delivered or collected
//   problem          a failed delivery attempt or another problem
//   returned         on its way back / returned
//   canceled         cancelled before shipping
const STATUSES = ['created', 'announced', 'in_transit', 'out_for_delivery', 'pickup_ready', 'delivered', 'problem', 'returned', 'canceled'];
const FINAL = ['delivered', 'returned', 'canceled'];
const LABELS = {
  created: 'Label made', announced: 'Waiting for the carrier', in_transit: 'On its way', out_for_delivery: 'Out for delivery',
  pickup_ready: 'Ready at the pick-up point', delivered: 'Delivered', problem: 'Delivery problem', returned: 'Returned', canceled: 'Cancelled',
};

// a pick-up point as every connection returns it
function point(p) {
  const n = (v, max = 120) => String(v == null ? '' : v).trim().slice(0, max);
  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : +v);
  return {
    id: n(p.id, 80), carrier: n(p.carrier, 40).toLowerCase(), name: n(p.name), street: n(p.street), number: n(p.number, 20),
    postal_code: n(p.postal_code, 20), city: n(p.city, 80), country: n(p.country, 2).toUpperCase(),
    lat: num(p.lat), lng: num(p.lng), distance: num(p.distance) === null ? null : Math.round(num(p.distance)),
    hours: Array.isArray(p.hours) ? p.hours.filter((x) => x && x.day >= 1 && x.day <= 7).slice(0, 21).map((x) => ({ day: +x.day, open: n(x.open, 5), close: n(x.close, 5) })) : [],
    extra: Object.fromEntries(Object.entries(p.extra && typeof p.extra === 'object' ? p.extra : {}).slice(0, 8)
      .filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [n(k, 40), typeof v === 'string' ? n(v) : v])),
  };
}
const DAYS = { monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7 };

module.exports = { splitStreet, splitName, cleanPostal, STATUSES, FINAL, LABELS, point, DAYS };
