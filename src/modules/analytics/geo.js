'use strict';
// Where visitors are, without looking up their IP address: the browser's time zone (Europe/Amsterdam), which the
// page-view beacon sends along, gives a country and a place on the map. zones.json is made from the tz database's
// zone.tab (public domain): { "Europe/Amsterdam": ["NL", 52.4, 4.9], … }, with the old names (US/Eastern) as links.
const ZONES = require('./zones.json');

const TZ = /^[A-Za-z][A-Za-z0-9_+-]{0,30}(\/[A-Za-z0-9_+-]{1,40}){0,2}$/;
// → { tz, country, lat, lon } or null (UTC, Etc/…, or a zone that is not in the table)
function place(tz) {
  const z = String(tz || '').slice(0, 64);
  if (!TZ.test(z)) return null;
  const hit = ZONES[z];
  return hit ? { tz: z, country: hit[0], lat: hit[1], lon: hit[2] } : null;
}
const coords = (tz) => { const z = ZONES[tz]; return z ? { lat: z[1], lon: z[2] } : null; };
module.exports = { place, coords };
