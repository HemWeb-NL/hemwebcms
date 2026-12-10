'use strict';
// Made-up platforms for the tests of Social media → Posts: one that posts through a local mock (HEMWEB_SOCIAL_FLAKY_API)
// which the test makes fail, hang or answer, and one that needs an image.
const API = () => process.env.HEMWEB_SOCIAL_FLAKY_API || 'http://127.0.0.1:9';
module.exports = [{
  id: 'flaky', name: 'Flaky', brand: 'flaky', help: 'A made-up platform.',
  fields: [{ name: 'key', label: 'Key', secret: true }],
  limits: { text: 40, images: 1 },
  test: async () => ({ message: 'Flaky answers.' }),
  publish: async (conn, post) => {
    const r = await conn.http(`${API()}/flaky/publish`, { method: 'POST', json: { text: post.text, image: post.image, link: post.link, key: post.key }, timeout: 60000 });
    return { id: r.id, url: r.url };
  },
}, {
  id: 'picsonly', name: 'Pics only', brand: 'picsonly', help: 'A made-up platform that wants images.',
  fields: [{ name: 'key', label: 'Key', secret: true }],
  limits: { text: 500, images: 1, needsImage: true, link: true },
  test: async () => ({ message: 'Pics answers.' }),
  publish: async (conn, post) => {
    const r = await conn.http(`${API()}/pics/publish`, { method: 'POST', json: { image: post.image, text: post.text } });
    return { id: r.id, url: r.url };
  },
}];
