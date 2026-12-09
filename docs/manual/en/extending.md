# Extending the XMS

HemWeb XMS is extensible: what it doesn’t do out of the box, a **module** adds. A module can bring blocks, admin screens, API routes, database tables, settings, dashboard cards, tests and even a web application of its own. Modules are kept when the XMS is updated.

This chapter is the reference. To learn it step by step, follow [Build your own app](build-an-app.md) (a complete module with a form, an admin screen, the API, the calendar and tests) and [Make your own theme](themes.md). Their code is in the XMS’s `docs/examples` folder ([on GitHub](https://github.com/HemWeb-NL/hemwebcms/tree/main/docs/examples)) and is tested with every version.

## Where modules live

Put each module in its own folder: `modules/<name>/index.js` in your site’s folder (next to `data/` and `.env`). The XMS loads it at start. A site that is a project of its own keeps its modules in its Git repository, and [website updates](updates-and-backups.md#website-updates) bring new versions.

## A module

A module exports a plain object:

```js
module.exports = {
  id: 'bookings', name: 'Bookings', version: '1.0.0',
  description: 'Table reservations for the restaurant.',
  permissions: { 'bookings.manage': 'Manage reservations' },
  migrations: [{
    id: 'bookings_001', version: '1.16.0', description: 'Reservations table',   // the XMS version you build against
    up(db) { db.exec('CREATE TABLE bookings (id INTEGER PRIMARY KEY, name TEXT, at TEXT, people INTEGER)'); },
  }],
  blocks: {
    'booking-form': { label: 'Reservation form', icon: 'calendar', fields: [{ name: 'title', type: 'text', label: 'Heading' }],
      defaults: { title: 'Book a table' }, render: (data, ctx) => `<section>…</section>` },
  },
  admin: [{ id: 'bookings', label: 'Reservations', icon: 'calendar', perm: 'bookings.manage', screen: '/' }],
  setup(ctx) {
    const { api, app, rbac, db } = ctx;
    api.get('/bookings', rbac.requirePerm('bookings.manage'), (req, res) =>
      res.json({ bookings: db.get().prepare('SELECT * FROM bookings ORDER BY at').all() }));
    app.post('/bookings', (req, res) => { /* a visitor books */ });
  },
};
```

| Part | What it does |
|---|---|
| `permissions` | Permissions you can give to roles (see [Users and roles](users-and-roles.md)). |
| `migrations` | Database changes, run once, in version order, in a transaction, after a backup. |
| `blocks` | Block types for the editor: fields (as in the side panel) and `render`. |
| `admin` | Sections in the menu: your own screen in the admin app (`adminAssets`), a server-rendered screen (`screen`) or a page of your module in a frame (`frame`). |
| `setup(ctx)` | Routes: `ctx.api` is the admin API under `/admin/api` (protect it with `rbac.requirePerm`), `ctx.app` the public site. |
| `settingsPanels` | Settings as cards on Settings or Integrations, saved as shared live forms; `type: 'secret'` is never sent back. |
| `dashboard(req)` | Tiles and cards on the dashboard. |
| `tests` | The module’s own tests, as a suite under Tests. |
| `crossSiteAllowed` | Paths other servers may post to, such as webhooks. |
| `apiDocs` | Descriptions of your API routes, in English and Dutch (below). |
| `assetsDir`, `adminAssets` | Files of the module, served at `/module-assets/<id>/…`; scripts and styles to load in the admin. |
| `pageHead(ctx)`, `pageFoot(ctx)` | Markup for every public page (analytics, a widget). |
| `robots()` | Extra lines for `robots.txt`. |
| `app` | A web application in its own process (below). |

A migration’s `version` is the XMS version you build against: migrations run in version order, and only up to the version that runs, so yours runs after the XMS’s own tables exist.

## What setup gets

| In `ctx` | What it is |
|---|---|
| `app` | The public website (Express): your own pages and form posts. |
| `api` | The admin API under `/admin/api`, for users and API keys. |
| `screens` | Server-rendered admin screens under `/admin/screen/<id>`: answer with `res.screen(html, { title })`. |
| `rbac` | `requireAuth`, `requirePerm(perm)` and `can(user, perm)`. |
| `db` | `get()` (the better-sqlite3 database), `getSetting(key, fallback)`, `setSetting(key, value)`. |
| `render` | `custom(req, res, { title, html, status })` draws a page in the site’s theme; `build(req, …)` returns it as a string. |
| `modules` | `list()`, `isEnabled(id)`: other modules and what they offer (the calendar, notifications …). |
| `security` | `esc`, `throttle(key, max, ms)`, `encrypt`, `decrypt`. |
| `i18n` | The site’s languages: `defaultLang()`, `languages()`, `fromPath(path)`. |
| `events` | `on('changed', ({ what, id }) => …)`: content visitors see has changed (a page, a menu, the theme …), for example to empty a cache of your own. |
| `blocks`, `themes`, `live`, `config`, `express` | The block registry, the themes, live documents, the configuration and the XMS’s own Express. |

## Documenting your API routes

The routes a module adds to `ctx.api` appear by themselves in the site’s API reference (**Help → API reference**), with their permission. Give them a description in both languages with `apiDocs`:

```js
apiDocs: {
  _module: { name: { en: 'Bookings', nl: 'Reserveringen' }, en: 'Table reservations.', nl: 'Tafelreserveringen.' },
  'GET /bookings': { en: 'All reservations.', nl: 'Alle reserveringen.' },
  'POST /bookings/:id/confirm': { en: 'Confirm a reservation.', nl: 'Een reservering bevestigen.', body: ['note'] },
},
```

Programs then call them with an [API key](api.md), like the XMS’s own routes.

## Using other parts of the XMS

- **The calendar**: keep your own events in a calendar of their own, and hear when people move them (`modules.list().find((m) => m.id === 'calendar').linked`: `calendar`, `upsert`, `remove`, `sync`, `onChange`). See the calendar’s section in the README.
- **The live chat**: give its AI more to answer from (`supportContext`), and turn a chat with a signed-in customer into a ticket (`supportVisitor`, `supportEscalate`).
- **The blog**: read the posts (`module.posts`) for your own sitemap or search.
- **Notifications** and **email**: send a notification to users with a permission, or an email with one of your templates.
- **Live documents**: make a form or document editable by several people at once (`ctx.live.register`, `registerForm`).

## Themes

A theme is a folder in `themes/<name>/` with a `theme.js` (its menus, fixed blocks, the HTML around a page, its own markup for blocks and optionally its own blog layout) and its assets. See [Make your own theme](themes.md). Most sites start from one of the 50 built-in themes with the theme editor instead (see [Design](design.md)).

## A web application inside a module

A module can run a web application in its own process, such as a Next.js app under `/trade`: `app: { path: '/trade', start: [...] }`. The XMS starts it with its own Node.js on a free local port, restarts it after a crash, passes the path (WebSockets included) to it, and keeps its log. The XMS’s sign-in cookie is not passed on.

## The AI builds modules too

On a site with the [AI assistant](ai-assistant.md), the AI writes modules like these for you: it checks their packages for vulnerabilities, builds them, loads them on trial and keeps the previous version to fall back on.

## The source

The XMS’s source is at [github.com/HemWeb-NL/hemwebcms](https://github.com/HemWeb-NL/hemwebcms). `npm start` runs it from the source, `npm test` runs the tests and `npm run build` makes the minified and obfuscated build in `dist/`. Run `node scripts/api-docs.js` after changing the XMS’s API, to bring the API reference up to date.
