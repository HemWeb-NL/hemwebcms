# Post sources and automatic posting (contract, 10 Dec 2026)

Any CMS module (built in or a site module) can offer **things to post**: practice questions, products, blog posts,
videos … with images it makes itself. The social module shows them in the composer ("Start from …") and posts them
automatically on a schedule.

## A module offers a source

```js
module.exports = {
  id: 'theoriedelft',
  socialSources: [{                      // or a function () => [...]
    id: 'td-questions',                  // unique over the site; [a-z0-9-]
    name: 'Practice questions',          // shown in the composer and the schedules (English; Dutch via nl.json)
    description: 'A theory question as a set of pictures: the question, then the answer.',
    icon: 'help',                        // an admin icon name

    // choices for what to pick and how to draw it (fields as in blocks: select, checks, checkbox, text, number)
    filters: [{ name: 'lang', type: 'select', label: 'Language', options: [['nl', 'Dutch'], ['en', 'English']], default: 'nl' }, …],

    // words for the post text: {vraag} {categorie} {link} — the source's own names, so old templates keep working
    placeholders: { vraag: 'The question', categorie: 'The category', link: 'The address to practise' },
    caption(filters) { return '{vraag}\n\nWeet jij het antwoord? …\n{link}'; },   // the default text

    // the composer's picker: search and page through the items
    async list({ query, filters, limit, offset }) { return { items: [{ id, title, subtitle, thumb }], total }; },

    // automatic posting: the next item for these filters; `posted` = Map(itemId → last time it was posted, ms) of
    // this source on this site (from the social module's history); return null when there is nothing to post
    async pick({ filters, posted }) { return itemId; },

    // the post itself: words for the placeholders, a link, and the images per format (JPEG or PNG Buffers)
    async render(itemId, { filters, formats }) {
      return { vars: { vraag, categorie, link }, link: 'https://…', alt: 'text for screen readers',
               images: { feed: [Buffer, …], tall: [Buffer, …] } };   // feed 4:5 (1080×1350), tall 9:16 (1080×1920)
    },
  }],
};
```

- `formats` asks only for what the chosen platforms need: platforms whose connector has `limits.format: 'tall'`
  (TikTok, stories) get `tall`, the others `feed`. A source may return one format for both.
- The social module stores the images under the media library (`/uploads/social/<source>-<item>-<random>-<n>.jpg`)
  so the platforms can fetch them at the site's public https address, and removes them after 30 days unless a post
  still needs them.

## The social module

- **Composer**: "Start from: write it yourself | <each source>". Choosing a source shows its filters and its picker;
  the chosen item fills the text (the caption with the placeholders filled in, editable) and the generated images
  (previews, replaceable). The post remembers `source`, `source_item` and the filters.
- **Automatic posting** (tab "Automatic", in the Posts area): schedules with a name, on/off, platforms, every N
  hours / days / weeks / months at a time (weekday, day of the month), the site's time zone, a source + its filters
  and a caption template. A plain-language summary ("Every Monday at 10:00 a practice question goes to Facebook and
  Instagram. Next: Monday 14 December, 10:00") and a preview of the next post. A due schedule is claimed with one
  atomic UPDATE (no double posts with several processes), picks with `pick()`, renders, and hands a normal post to the
  posting job (its retries and history). When the server was off at the planned time, it posts once at the next
  start and then follows the schedule. "Post one now" and "Skip the next one".
- **History** shows source posts with their item (title) and links.

## API for site modules (migrations from an older social setup)

`ctx.modules.list().find((m) => m.id === 'social')` exposes `api`:

```js
social.api.connections.import(platform, { creds, tokens, account })   // only when that platform is not set up yet;
                                                                     // returns true when imported
social.api.schedules.create({ name, active, platforms, every, interval, at_time, weekday, monthday,
                              source, filters, caption, next_run_at })   // → id
social.api.history.record({ source, item, platform, url, externalId, at, text })   // a post made elsewhere
social.api.composeUrl({ source, item, filters })   // the admin address of the composer with this item chosen
```
