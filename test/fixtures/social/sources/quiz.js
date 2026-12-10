'use strict';
// A made-up site module with a post source (src/modules/social/SOURCES.md) for test/social-sources.test.js: quiz
// questions in two languages, drawn as images with sharp. It keeps what the social module asked of it (GET
// /quiz-test/calls) and lets the test use the social module's api (POST /quiz-test/api { fn, args }).
const sharp = require('sharp');

const QUESTIONS = Array.from({ length: 30 }, (_, i) => ({ id: `q${i + 1}`, lang: i % 3 === 0 ? 'en' : 'nl', cat: i % 2 ? 'signs' : 'rules', text: `Question ${i + 1}?` }));
const calls = { list: [], pick: [], render: [] };
const pic = (w, h, background, type = 'png') => sharp({ create: { width: w, height: h, channels: 3, background } })[type]().toBuffer();
const matching = (f, query = '') => QUESTIONS.filter((q) => q.lang === f.lang && (!f.cat || q.cat === f.cat) && (!query || q.text.toLowerCase().includes(query.toLowerCase())));

const source = {
  id: 'quiz-questions',
  name: 'Quiz questions',
  description: 'A question as pictures: the question, then the answer.',
  icon: 'help',
  filters: [
    { name: 'lang', type: 'select', label: 'Language', options: [['nl', 'Dutch'], ['en', 'English']], default: 'nl' },
    { name: 'cat', type: 'select', label: 'Category', options: [['', 'All'], ['signs', 'Signs'], ['rules', 'Rules']], default: '' },
    { name: 'image', type: 'checkbox', label: 'Show the image', default: true },
  ],
  placeholders: { vraag: 'The question', categorie: 'The category', link: 'The address to practise' },
  // Dutch for a Dutch admin (a site module has no nl.json of its own)
  i18n: { nl: { 'Quiz questions': 'Quizvragen', 'A question as pictures: the question, then the answer.': 'Een vraag als plaatjes: eerst de vraag, dan het antwoord.',
    Category: 'Rubriek', Signs: 'Borden', Rules: 'Regels', 'Show the image': 'Toon het plaatje', 'The question': 'De vraag' } },
  caption: (f) => (f.lang === 'en' ? '{vraag}\n\nDo you know the answer? {link}' : '{vraag}\n\nWeet jij het antwoord? #{categorie}\n{link}'),
  async list({ query, filters, limit, offset }) {
    calls.list.push({ query, filters, limit, offset });
    const all = matching(filters, query);
    return { items: all.slice(offset, offset + limit).map((q) => ({ id: q.id, title: q.text, subtitle: q.cat, thumb: '' })), total: all.length };
  },
  // the question posted longest ago (never posted first)
  async pick({ filters, posted }) {
    calls.pick.push({ filters, posted: Object.fromEntries(posted) });
    const all = matching(filters);
    if (!all.length) return null;
    return all.slice().sort((a, b) => (posted.get(a.id) || 0) - (posted.get(b.id) || 0))[0].id;
  },
  async render(id, { filters, formats }) {
    calls.render.push({ id, filters, formats });
    const q = QUESTIONS.find((x) => x.id === id);
    if (!q) throw new Error('There is no such question');
    const images = {};
    if (formats.includes('feed')) images.feed = [await pic(1080, 1350, '#cc2200'), await pic(1080, 1350, '#118833')];
    if (formats.includes('tall')) images.tall = [await pic(1080, 1920, '#2244cc', 'jpeg'), await pic(1080, 1920, '#aa22aa', 'jpeg')];
    return { vars: { vraag: q.text, categorie: q.cat, link: `https://quiz.example/q/${id}` }, link: `https://quiz.example/q/${id}`, alt: q.text, images };
  },
};

module.exports = {
  id: 'quiz', name: 'Quiz',
  // a function, as a module whose sources depend on its settings would give them; the two after the first are left
  // out of automatic posting (no pick) and out of everything (an id that is not allowed)
  socialSources: () => [source,
    { id: 'quiz-nopick', name: 'Quiz without picking', list: async () => ({ items: [], total: 0 }), render: async () => ({ vars: {}, images: {} }) },
    { id: 'Not An Id', name: 'Broken', list: async () => ({}), render: async () => ({}) }],
  setup(ctx) {
    const social = () => ctx.modules.list().find((m) => m.id === 'social');
    ctx.app.get('/quiz-test/calls', (req, res) => res.json(calls));
    ctx.app.post('/quiz-test/api', ctx.express.json(), async (req, res) => {
      try {
        const api = social().api, { fn, args = [] } = req.body || {};
        const f = { import: api.connections.import, schedule: api.schedules.create, record: api.history.record, composeUrl: api.composeUrl }[fn];
        res.json({ result: await f(...args) });
      } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
    });
  },
};
