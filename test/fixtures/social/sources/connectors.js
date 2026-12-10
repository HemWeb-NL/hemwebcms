'use strict';
// Made-up platforms for test/social-sources.test.js: Feedy takes 4:5 images (or none), Tally wants 9:16 images
// (limits.format 'tall', like TikTok). Both post to a local mock (HEMWEB_SOCIAL_FEEDY_API).
const API = () => process.env.HEMWEB_SOCIAL_FEEDY_API || 'http://127.0.0.1:9';
const make = (id, name, limits) => ({
  id, name, brand: id, help: 'A made-up platform.',
  fields: [{ name: 'key', label: 'Key', secret: true }],
  limits,
  test: async () => ({ message: `${name} answers.` }),
  publish: async (conn, post) => {
    const r = await conn.http(`${API()}/${id}/publish`, { method: 'POST', json: { text: post.text, images: post.images, link: post.link, key: post.key } });
    return { id: r.id, url: r.url };
  },
});
module.exports = [
  make('feedy', 'Feedy', { text: 500, images: 10, link: true }),
  make('tally', 'Tally', { text: 2000, images: 35, needsImage: true, format: 'tall' }),
];
