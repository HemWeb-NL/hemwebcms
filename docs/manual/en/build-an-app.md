# Build your own app

This guide builds a complete app on HemWeb XMS, step by step: **Bookings**, table reservations for a restaurant. Visitors book a table on the website, staff confirm reservations in the admin, every reservation appears in the calendar, a new one gives a notification, and other programs can read and confirm reservations through the API.

You don’t need to know the XMS’s insides. An app is a **module**: one folder with an `index.js` that tells the XMS what it brings. The XMS takes care of signing in, permissions, the database, the menu, the editor, the API reference and updates.

The complete, working code of this guide ships with the XMS in `docs/examples/bookings` ([on GitHub](https://github.com/HemWeb-NL/hemwebcms/tree/main/docs/examples/bookings)), with a client program in `docs/examples/api-client`. The XMS’s own tests run it, so it keeps working with every version.

## 1. Where your app lives

Your site has a folder of its own, next to the XMS: the one with `.env` and `data/`. Modules go in `modules/` in that folder:

```
my-site/
  .env
  data/
  modules/
    bookings/
      index.js          the module
      lib/validate.js   your own code, as you like to organise it
      test/             your tests
  themes/               your own themes (see Make your own theme)
```

| Installed with | The site folder |
|---|---|
| Windows MSI | `C:\ProgramData\HemWeb CMS\site` |
| Ubuntu `.deb` / `.run` | `/var/lib/hemweb-cms/site` |
| Docker | `/opt/hemweb-xms/site` |
| HemWeb | your site’s own Git repository (see [Updates and backups](updates-and-backups.md#website-updates)) |

The XMS loads every `modules/<name>/index.js` when it starts, so restart it after a change (**System → Restart server**). Modules are kept when the XMS is updated.

**Working on your own computer.** Get the XMS’s source next to your site folder and start the XMS on your site:

```bash
git clone https://github.com/HemWeb-NL/hemwebcms && (cd hemwebcms && npm ci)
mkdir -p my-site/modules
HEMWEB_ROOT=$PWD/my-site HEMWEB_CODE_DIR=$PWD/hemwebcms PORT=3000 node hemwebcms/server.js
```

Open `http://localhost:3000/admin` and complete the [installation wizard](setup-wizard.md).

## 2. The skeleton

The smallest module that does something:

```js
// modules/bookings/index.js
'use strict';
const PERM = 'bookings.manage';

module.exports = {
  id: 'bookings',                     // unique, lower case; also the folder's name
  name: 'Bookings',
  version: '1.0.0',
  description: 'Table reservations for the restaurant.',
  permissions: { [PERM]: 'Manage table reservations' },
  setup(c) {
    // c is the XMS's context: c.app (the website), c.api (the admin API), c.db, c.rbac, c.render, c.modules, c.express …
  },
};
```

After a restart, **Settings → Modules** lists *Bookings*, and **Roles** has the permission *Manage table reservations* to tick for the roles that may use it. Administrators have every permission already.

## 3. The database

A module brings its own tables with **migrations**: each runs once, in order, in a transaction, after the XMS made a backup of the database.

```js
  migrations: [{
    id: 'bookings_001', version: '1.16.0', description: 'The reservations table',
    up(db) {
      db.exec(`CREATE TABLE bookings (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, people INTEGER NOT NULL,
        at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new',
        created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
    },
  }],
```

- `version` is the **XMS version you build against** (Help shows it). Migrations run in version order, and only up to the version that runs, so your migration runs after the XMS’s own tables exist.
- Never change a migration that has run on a live site. Add `bookings_002` with the change instead.
- Use the database anywhere with `c.db.get()`: it is [better-sqlite3](https://github.com/WiseLibs/better-sqlite3), so `prepare(sql).get()`, `.all()` and `.run()`, always with `?` placeholders for values.

## 4. For visitors: a block and a page

A **block** can be placed on any page in the editor. `f(field)` makes a text clickable in the editor; `h.esc` escapes what visitors typed.

```js
  blocks: {
    'booking-form': {
      label: 'Reservation form', icon: 'calendar', description: 'Visitors book a table',
      fields: [
        { name: 'title', type: 'text', label: 'Heading' },
        { name: 'intro', type: 'textarea', label: 'Intro' },
      ],
      defaults: { title: 'Book a table', intro: 'We confirm your reservation by email.' },
      render(d, { f, h }) {
        return `<section class="sec b-booking"><div class="wrap wrap-narrow">
  <h2${f('title')}>${h.esc(d.title)}</h2>
  <p${f('intro', 'textarea')}>${h.esc(d.intro)}</p>
  ${formHtml(h.esc)}
</div></section>`;
      },
    },
  },
```

Field types are the ones the side panel knows: `text`, `textarea`, `richtext`, `number`, `select` (with `options: [['value', 'Label']]`), `checkbox`, `checks`, `color`, `image`, `video`, `audio`, `link`, `page`, `url`, `form` and `list` (a repeating group with its own `fields`).

A **page of its own** and the form’s answer go in `setup`, on `c.app`. `c.render.custom` draws your HTML inside the site’s theme, with its header, menu and footer:

```js
  setup(c) {
    const { app, render, express } = c;
    app.get('/book', (req, res) => render.custom(req, res, {
      title: 'Book a table',
      html: `<section class="sec"><div class="wrap wrap-narrow"><h1>Book a table</h1>${formHtml(c.security.esc)}</div></section>`,
    }));

    app.post('/book', express.urlencoded({ extended: false, limit: '8kb' }), (req, res) => {
      const gate = c.security.throttle('bookings:' + req.ip, 5, 10 * 60 * 1000);   // 5 per IP address per 10 minutes
      if (gate.blocked || req.body.website) return res.status(429).type('text').send('Too many reservations. Try again later.');
      const r = check(req.body, { maxPeople: settings().max_people });
      if (r.errors) return render.custom(req, res, { title: 'Book a table', status: 400, html: /* the form again, with the errors */ '' });
      gate.hit();
      const v = r.value;
      const id = c.db.get().prepare('INSERT INTO bookings (name, email, people, at, note) VALUES (?,?,?,?,?)')
        .run(v.name, v.email, v.people, v.at, v.note).lastInsertRowid;
      render.custom(req, res, { title: 'Thank you', html: `<section class="sec"><div class="wrap"><h1>Thank you</h1></div></section>` });
    });
  },
```

- `c.express` is the XMS’s own Express: your module needs no packages for routes or forms.
- A form posted from your own site is accepted; the XMS refuses posts from other sites. Visitors’ input is checked in `lib/validate.js` (see step 10), and a hidden field (`website`) that only bots fill in, plus `c.security.throttle`, stop most spam.
- Classes such as `sec`, `wrap`, `wrap-narrow` and `btn btn-red` take the theme’s look. Your own classes (`b-booking__form`) can be styled by your theme (see [Make your own theme](themes.md)).

## 5. In the admin: a screen

A section in the menu, and a **server-rendered screen**: your module returns HTML, and the admin shows it, follows its links and sends its forms (with the CSRF token).

```js
  admin: [{ id: 'bookings', label: 'Bookings', icon: 'calendar', perm: PERM, screen: '/', order: 9 }],

  setup(c) {
    const { screens, rbac } = c;
    const esc = c.security.esc;
    screens.use((req, res, next) => (rbac.can(req.user, PERM) ? next() : res.screen('<div class="card"><p>No access</p></div>', { status: 403 })));
    screens.get('/', (req, res) => {
      const rows = c.db.get().prepare("SELECT * FROM bookings WHERE status <> 'cancelled' ORDER BY at").all();
      res.screen(`<div class="card"><h2>Reservations</h2><table class="table"><tbody>${rows.map((b) => `<tr>
        <td>${esc(b.at.replace('T', ' '))}</td><td translate="no">${esc(b.name)}</td><td>${b.people}</td>
        <td><form method="post" action="/admin/screen/bookings/${b.id}/status">
          <button class="btn btn-sm" name="status" value="confirmed">Confirm</button></form></td></tr>`).join('')}</tbody></table></div>`, { title: 'Bookings' });
    });
    screens.post('/:id/status', c.express.urlencoded({ extended: false }), (req, res) => {
      setStatus(+req.params.id, req.body.status);
      res.redirect('/admin/screen/bookings/');
    });
  },
```

- The screen is at `#/s/bookings` in the admin. Its classes (`card`, `table`, `btn`, `btn-sm`, `chip`, `muted`) are the admin’s own, so it looks like the rest.
- Check the permission yourself: `rbac.can(req.user, PERM)`.
- Put `translate="no"` on what people typed: the Dutch admin translates English texts on the screen, and a name like “Rose” should stay as it is.
- Rather build the screen in the browser? Give the module `assetsDir: path.join(__dirname, 'public')` and `adminAssets: { scripts: ['admin.js'] }`, and register a view in that script (`App.views.bookings = { title, render(el) { … } }`), with `App.api('GET', '/bookings')` for the data.

## 6. The API: for other programs

Routes on `c.api` are under `/admin/api`, for signed-in users and for programs with an [API key](api.md). `rbac.requirePerm` checks the permission (and that a read-only key only reads):

```js
api.get('/bookings', rbac.requirePerm(PERM), (req, res) => {
  const status = ['new', 'confirmed', 'cancelled'].includes(req.query.status) ? req.query.status : null;
  res.json({ bookings: c.db.get().prepare(`SELECT * FROM bookings ${status ? 'WHERE status = ?' : ''} ORDER BY at`).all(...(status ? [status] : [])) });
});
api.post('/bookings/:id/status', rbac.requirePerm(PERM), (req, res) => {
  const b = setStatus(+req.params.id, req.body && req.body.status);
  if (!b) return res.status(400).json({ error: 'Unknown reservation, or status is not confirmed or cancelled' });
  res.json({ booking: b });
});
```

Errors are `{ "error": "…" }` with a fitting status, like the XMS’s own routes. Describe your routes in both languages and they show up properly in **Help → API reference**:

```js
  apiDocs: {
    _module: { name: { en: 'Bookings', nl: 'Reserveringen' }, en: 'Table reservations.', nl: 'Tafelreserveringen.' },
    'GET /bookings': { en: 'The reservations, the next first (`status`: new, confirmed or cancelled).', nl: 'De reserveringen, de eerstvolgende eerst (`status`: new, confirmed of cancelled).', query: ['status'] },
    'POST /bookings/:id/status': { en: 'Confirm or cancel a reservation (`status`).', nl: 'Een reservering bevestigen of annuleren (`status`).', body: ['status'] },
  },
```

Another program can now use them. With curl:

```bash
curl https://www.example.com/admin/api/bookings?status=new -H "Authorization: Bearer hwx_…"
```

And a small Node.js program (the complete one is `docs/examples/api-client/bookings.mjs`):

```js
const base = process.env.HEMWEB_URL, key = process.env.HEMWEB_KEY;
async function api(method, path, body) {
  const res = await fetch(`${base}/admin/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}
const { bookings } = await api('GET', '/bookings?status=new');
for (const b of bookings) await api('POST', `/bookings/${b.id}/status`, { status: 'confirmed' });
```

## 7. The calendar

Reservations belong in the [calendar](calendar.md). A module keeps a calendar of its own there; when staff move an event, the module hears it first and can refuse:

```js
const calendar = modules.isEnabled('calendar') ? modules.list().find((m) => m.id === 'calendar').linked : null;
const toCalendar = (b) => {
  if (!calendar) return;
  if (b.status === 'cancelled') return calendar.remove('bookings', String(b.id));
  calendar.upsert({
    source: 'bookings', key: 'tables', calendar_name: 'Reservations', perm_read: PERM, perm_write: PERM,
    ref: String(b.id), title: `${b.name} (${b.people})`, start: b.at, end: endOf(b), tz: 'Europe/Amsterdam',
    url: '/admin#/s/bookings', link_label: 'Open the reservation', color: b.status === 'confirmed' ? '#16A34A' : '#E10600',
  });
};
if (calendar) calendar.onChange('bookings', ({ action, ref, after }) => {
  if (action === 'delete') return c.db.get().prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(+ref);
  if (after.all_day) throw Object.assign(new Error('A reservation has a time, not a whole day'), { status: 400 });
  const local = new Date(after.start).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16).replace(' ', 'T');
  c.db.get().prepare('UPDATE bookings SET at = ? WHERE id = ?').run(local, +ref);
});
```

`start` and `end` can be a local time with `tz`, or an ISO time with a zone. Changes also reach phones that [sync with CalDAV](calendar.md#sync-with-your-phone-and-computer).

## 8. Notifications

A kind of notification of your own, sent to everyone with the permission:

```js
const notifications = modules.list().find((m) => m.id === 'notifications');
if (notifications) notifications.TYPES.bookings = { label: 'New table reservations', perm: PERM };
// when a reservation comes in:
notifications.send({ type: 'bookings', title: 'New reservation: {} for {}', args: [v.name, String(v.people)], body: v.at, link: '#/s/bookings' });
```

The title is English with `{}` for the values; people can switch the kind off under the bell.

## 9. Settings and the dashboard

Settings as a card on **Settings**, saved as a shared live form, and a tile on the dashboard:

```js
  settingsPanels: [{
    id: 'bookings', title: 'Reservations', icon: 'calendar', place: 'settings', perm: PERM,
    fields: [
      { name: 'max_people', type: 'number', label: 'Most people per table' },
      { name: 'minutes', type: 'number', label: 'How long a reservation lasts (minutes)' },
      { name: 'thanks', type: 'textarea', label: 'Text after booking' },
    ],
    get: () => settings(),
    save(v) {
      const next = { ...settings() };
      if (v.max_people !== undefined) next.max_people = Math.max(1, Math.min(50, Math.round(+v.max_people) || 8));
      if (v.thanks !== undefined) next.thanks = String(v.thanks).slice(0, 500);
      ctx.db.setSetting('bookings', next);
      return next;
    },
  }],

  dashboard(req) {
    if (!ctx.rbac.can(req.user, PERM)) return null;
    const n = ctx.db.get().prepare("SELECT COUNT(*) AS n FROM bookings WHERE status = 'new'").get().n;
    return { tiles: [{ label: 'New reservations', value: n, href: '#/s/bookings', alert: n > 0 }] };
  },
```

Here `ctx` is the context kept from `setup` (`ctx = c`), and `settings()` reads `ctx.db.getSetting('bookings', {})` over the defaults. A field of `type: 'secret'` (an API key of another service) is never sent back to the browser: store it with `c.security.encrypt` and read it with `c.security.decrypt`. Use `place: 'integrations'` for connections with other services.

## 10. Tests

Keep the logic in plain functions and test them with Node’s own test runner:

```js
// modules/bookings/test/validate.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { check } = require('../lib/validate');

test('too many people, a time in the past and no name are refused', () => {
  const r = check({ email: 'anna@example.com', people: 12, at: '2026-12-01T19:30' }, { now: new Date('2027-01-01'), maxPeople: 8 });
  assert.deepEqual(Object.keys(r.errors).sort(), ['at', 'name', 'people']);
});
```

Run them with `node --test modules/bookings/test/*.test.js`. Tell the XMS about them and they become a suite under **Tests and security**, run with the full test suite (also at night, when nightly tests are on):

```js
  tests: { name: 'Bookings: tests', description: 'The checks of a reservation', dir: __dirname, files: ['test'] },
```

## 11. Two languages

The XMS’s own words (buttons, menus) follow each user’s language by themselves. For your module’s own texts, keep a small dictionary and pick by language, as the XMS’s modules do:

```js
const NL = { 'Book a table': 'Reserveer een tafel', 'Thank you': 'Bedankt' };
const T = (lang, s) => (String(lang).startsWith('nl') ? NL[s] ?? s : s);

// in a block: the page's language is in the render context
render(d, { f, h, lang }) { return `<button class="btn btn-red">${h.esc(T(lang, 'Book'))}</button>`; }
// on a page of your own: the language of the address (/nl/…, /en/…), or the site's main language
const lang = c.i18n.fromPath(req.path) || c.i18n.defaultLang();
// in the admin: the user's language
const lang = req.user.ui_lang || c.i18n.defaultLang();
```

Labels in `admin`, `permissions` and `settingsPanels` are English; add their Dutch to your dictionary when you render your own screens.

## 12. Putting it live

1. Put the folder in `modules/` of the live site: commit it to the site’s repository and run **System → Website updates**, or copy it onto the server.
2. Restart: **System → Restart server**. The migration runs (after a backup).
3. Give the permission to the roles that need it (**Roles**), place the block on a page, and check **Help → API reference**.

## 13. Bigger apps

- **Packages of your own**: give the module a `package.json` and run `npm install --omit=dev` in its folder; `require` then finds them. Keep `npm audit` at 0 vulnerabilities.
- **A web application in its own process**, such as a Next.js app under `/shop`: `app: { path: '/shop', start: ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1'] }`. The XMS starts it on a free local port, restarts it after a crash and passes the path to it.
- **Let the AI build it**: on a site with the [AI assistant](ai-assistant.md), describe the app and it writes a module like this one, tests it and installs it.

See [Extending the XMS](extending.md) for everything a module can declare.
