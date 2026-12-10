'use strict';
// Made-up platforms for the reviews and feeds tests: one text field ("Key"), no OAuth, so a platform is connected as
// soon as its key is saved. What they return is read from a JSON file (HEMWEB_SOCIAL_DISPLAY_DATA) that the test
// rewrites between refreshes: { <platform id>: { reviews, feed, fail } }.
const fs = require('fs');
const data = (id) => { try { return JSON.parse(fs.readFileSync(process.env.HEMWEB_SOCIAL_DISPLAY_DATA, 'utf8'))[id] || {}; } catch { return {}; } };
const answer = (id, what) => { const d = data(id); if (d.fail) throw new Error(d.fail); return d[what] || []; };
const key = [{ name: 'key', label: 'Key' }];
module.exports = [
  // like Google Places: reviews only, the platform's own totals, a place id for "Write a review"
  { id: 'placely', name: 'Placely', brand: 'google', fields: [...key, { name: 'place_id', label: 'Place ID' }], optional: ['place_id'],
    test: async () => ({ message: 'Placely answers.' }),
    reviews: async () => { const d = data('placely'); if (d.fail) throw new Error(d.fail); return d.total ? { reviews: d.reviews || [], rating: d.rating, count: d.total } : d.reviews || []; } },
  // like Facebook: reviews and posts
  { id: 'revbook', name: 'Revbook', brand: 'facebook', fields: key,
    test: async () => ({ message: 'Revbook answers.' }),
    reviews: async () => answer('revbook', 'reviews'),
    feed: async (_conn, { limit } = {}) => answer('revbook', 'feed').slice(0, limit || 24) },
  // like Instagram: posts only
  { id: 'picgram', name: 'Picgram', brand: 'instagram', fields: key,
    test: async () => ({ message: 'Picgram answers.' }),
    feed: async () => answer('picgram', 'feed') },
];
