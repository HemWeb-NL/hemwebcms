# Je eigen app bouwen

Deze handleiding bouwt stap voor stap een complete app op HemWeb XMS: **Reserveringen**, tafelreserveringen voor een restaurant. Bezoekers reserveren een tafel op de website, medewerkers bevestigen reserveringen in het beheer, elke reservering staat in de agenda, een nieuwe geeft een melding, en andere programma’s kunnen reserveringen via de API lezen en bevestigen.

Je hoeft de binnenkant van de XMS niet te kennen. Een app is een **module**: één map met een `index.js` die de XMS vertelt wat hij meebrengt. De XMS regelt het inloggen, de rechten, de database, het menu, de editor, de API-referentie en de updates.

De complete, werkende code van deze handleiding zit bij de XMS in `docs/examples/bookings` ([op GitHub](https://github.com/HemWeb-NL/hemwebcms/tree/main/docs/examples/bookings)), met een clientprogramma in `docs/examples/api-client`. De eigen tests van de XMS draaien hem, dus hij blijft werken met elke versie.

## 1. Waar je app staat

Je site heeft een eigen map, naast de XMS: die met `.env` en `data/`. Modules komen in `modules/` in die map:

```
mijn-site/
  .env
  data/
  modules/
    bookings/
      index.js          de module
      lib/validate.js   je eigen code, zoals je die wilt indelen
      test/             je tests
  themes/               je eigen thema’s (zie Je eigen thema maken)
```

| Geïnstalleerd met | De sitemap |
|---|---|
| Windows-MSI | `C:\ProgramData\HemWeb CMS\site` |
| Ubuntu `.deb` / `.run` | `/var/lib/hemweb-cms/site` |
| Docker | `/opt/hemweb-xms/site` |
| HemWeb | de eigen Git-repository van je site (zie [Updates en back-ups](updates-and-backups.md#website-updates)) |

De XMS laadt bij het starten elke `modules/<naam>/index.js`, dus herstart hem na een wijziging (**Systeem → Server herstarten**). Modules blijven staan als de XMS wordt bijgewerkt.

**Werken op je eigen computer.** Haal de broncode van de XMS naast je sitemap en start de XMS op je site:

```bash
git clone https://github.com/HemWeb-NL/hemwebcms && (cd hemwebcms && npm ci)
mkdir -p mijn-site/modules
HEMWEB_ROOT=$PWD/mijn-site HEMWEB_CODE_DIR=$PWD/hemwebcms PORT=3000 node hemwebcms/server.js
```

Open `http://localhost:3000/admin` en doorloop de [installatiewizard](setup-wizard.md).

## 2. Het geraamte

De kleinste module die iets doet:

```js
// modules/bookings/index.js
'use strict';
const PERM = 'bookings.manage';

module.exports = {
  id: 'bookings',                     // uniek, kleine letters; ook de naam van de map
  name: 'Bookings',
  version: '1.0.0',
  description: 'Table reservations for the restaurant.',
  permissions: { [PERM]: 'Manage table reservations' },
  setup(c) {
    // c is de context van de XMS: c.app (de website), c.api (de beheer-API), c.db, c.rbac, c.render, c.modules, c.express …
  },
};
```

Na een herstart staat *Bookings* onder **Instellingen → Modules**, en heeft **Rollen** het recht *Manage table reservations* om aan te vinken voor de rollen die het mogen gebruiken. Beheerders hebben alle rechten al.

## 3. De database

Een module brengt zijn eigen tabellen mee met **migraties**: elke migratie draait één keer, op volgorde, in een transactie, nadat de XMS een back-up van de database heeft gemaakt.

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

- `version` is de **XMS-versie waarvoor je bouwt** (Help toont hem). Migraties draaien op volgorde van versie, en alleen tot en met de versie die draait, dus jouw migratie draait nadat de eigen tabellen van de XMS bestaan.
- Verander nooit een migratie die al op een live site gedraaid heeft. Voeg in plaats daarvan `bookings_002` toe met de wijziging.
- Gebruik de database overal met `c.db.get()`: het is [better-sqlite3](https://github.com/WiseLibs/better-sqlite3), dus `prepare(sql).get()`, `.all()` en `.run()`, altijd met `?` voor waarden.

## 4. Voor bezoekers: een blok en een pagina

Een **blok** kan in de editor op elke pagina geplaatst worden. `f(veld)` maakt een tekst aanklikbaar in de editor; `h.esc` maakt veilig wat bezoekers typten.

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

Veldtypen zijn de typen die het zijpaneel kent: `text`, `textarea`, `richtext`, `number`, `select` (met `options: [['waarde', 'Label']]`), `checkbox`, `checks`, `color`, `image`, `video`, `audio`, `link`, `page`, `url`, `form` en `list` (een herhalende groep met eigen `fields`).

Een **eigen pagina** en het antwoord op het formulier komen in `setup`, op `c.app`. `c.render.custom` tekent je HTML binnen het thema van de site, met zijn header, menu en footer:

```js
  setup(c) {
    const { app, render, express } = c;
    app.get('/book', (req, res) => render.custom(req, res, {
      title: 'Book a table',
      html: `<section class="sec"><div class="wrap wrap-narrow"><h1>Book a table</h1>${formHtml(c.security.esc)}</div></section>`,
    }));

    app.post('/book', express.urlencoded({ extended: false, limit: '8kb' }), (req, res) => {
      const gate = c.security.throttle('bookings:' + req.ip, 5, 10 * 60 * 1000);   // 5 per IP-adres per 10 minuten
      if (gate.blocked || req.body.website) return res.status(429).type('text').send('Too many reservations. Try again later.');
      const r = check(req.body, { maxPeople: settings().max_people });
      if (r.errors) return render.custom(req, res, { title: 'Book a table', status: 400, html: /* het formulier opnieuw, met de fouten */ '' });
      gate.hit();
      const v = r.value;
      const id = c.db.get().prepare('INSERT INTO bookings (name, email, people, at, note) VALUES (?,?,?,?,?)')
        .run(v.name, v.email, v.people, v.at, v.note).lastInsertRowid;
      render.custom(req, res, { title: 'Thank you', html: `<section class="sec"><div class="wrap"><h1>Thank you</h1></div></section>` });
    });
  },
```

- `c.express` is de eigen Express van de XMS: je module heeft geen pakketten nodig voor routes of formulieren.
- Een formulier dat vanaf je eigen site wordt verstuurd, wordt geaccepteerd; berichten van andere sites weigert de XMS. Wat bezoekers invullen wordt gecontroleerd in `lib/validate.js` (zie stap 10), en een verborgen veld (`website`) dat alleen bots invullen, plus `c.security.throttle`, houden de meeste spam tegen.
- Klassen als `sec`, `wrap`, `wrap-narrow` en `btn btn-red` nemen het uiterlijk van het thema over. Je eigen klassen (`b-booking__form`) kan je thema opmaken (zie [Je eigen thema maken](themes.md)).

## 5. In het beheer: een scherm

Een onderdeel in het menu, en een **scherm dat de server tekent**: je module geeft HTML terug, en het beheer toont die, volgt de links en verstuurt de formulieren (met het CSRF-token).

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

- Het scherm staat in het beheer op `#/s/bookings`. De klassen (`card`, `table`, `btn`, `btn-sm`, `chip`, `muted`) zijn die van het beheer zelf, dus het ziet eruit als de rest.
- Controleer het recht zelf: `rbac.can(req.user, PERM)`.
- Zet `translate="no"` op wat mensen typten: het Nederlandse beheer vertaalt Engelse teksten op het scherm, en een naam als “Rose” moet blijven zoals hij is.
- Bouw je het scherm liever in de browser? Geef de module `assetsDir: path.join(__dirname, 'public')` en `adminAssets: { scripts: ['admin.js'] }`, en registreer in dat script een weergave (`App.views.bookings = { title, render(el) { … } }`), met `App.api('GET', '/bookings')` voor de gegevens.

## 6. De API: voor andere programma’s

Routes op `c.api` staan onder `/admin/api`, voor ingelogde gebruikers en voor programma’s met een [API-sleutel](api.md). `rbac.requirePerm` controleert het recht (en dat een sleutel die alleen mag lezen, alleen leest):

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

Fouten zijn `{ "error": "…" }` met een passende status, net als bij de eigen routes van de XMS. Beschrijf je routes in beide talen, dan verschijnen ze netjes in **Help → API-referentie**:

```js
  apiDocs: {
    _module: { name: { en: 'Bookings', nl: 'Reserveringen' }, en: 'Table reservations.', nl: 'Tafelreserveringen.' },
    'GET /bookings': { en: 'The reservations, the next first (`status`: new, confirmed or cancelled).', nl: 'De reserveringen, de eerstvolgende eerst (`status`: new, confirmed of cancelled).', query: ['status'] },
    'POST /bookings/:id/status': { en: 'Confirm or cancel a reservation (`status`).', nl: 'Een reservering bevestigen of annuleren (`status`).', body: ['status'] },
  },
```

Een ander programma kan ze nu gebruiken. Met curl:

```bash
curl https://www.example.com/admin/api/bookings?status=new -H "Authorization: Bearer hwx_…"
```

En een klein Node.js-programma (het complete staat in `docs/examples/api-client/bookings.mjs`):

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

## 7. De agenda

Reserveringen horen in de [agenda](calendar.md). Een module houdt daar een eigen agenda bij; als medewerkers een afspraak verplaatsen, hoort de module dat eerst en kan hij het weigeren:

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

`start` en `end` kunnen een lokale tijd met `tz` zijn, of een ISO-tijd met een zone. Wijzigingen komen ook op telefoons die [synchroniseren met CalDAV](calendar.md#synchroniseren-met-je-telefoon-en-computer).

## 8. Meldingen

Een eigen soort melding, verstuurd naar iedereen met het recht:

```js
const notifications = modules.list().find((m) => m.id === 'notifications');
if (notifications) notifications.TYPES.bookings = { label: 'New table reservations', perm: PERM };
// als er een reservering binnenkomt:
notifications.send({ type: 'bookings', title: 'New reservation: {} for {}', args: [v.name, String(v.people)], body: v.at, link: '#/s/bookings' });
```

De titel is Engels met `{}` voor de waarden; mensen kunnen de soort uitzetten onder de bel.

## 9. Instellingen en het dashboard

Instellingen als kaart op **Instellingen**, opgeslagen als gedeeld live formulier, en een tegel op het dashboard:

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

Hier is `ctx` de context die in `setup` bewaard is (`ctx = c`), en `settings()` leest `ctx.db.getSetting('bookings', {})` over de standaardwaarden. Een veld van `type: 'secret'` (een API-sleutel van een andere dienst) wordt nooit naar de browser teruggestuurd: bewaar het met `c.security.encrypt` en lees het met `c.security.decrypt`. Gebruik `place: 'integrations'` voor koppelingen met andere diensten.

## 10. Tests

Houd de logica in gewone functies en test die met de eigen testrunner van Node:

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

Draai ze met `node --test modules/bookings/test/*.test.js`. Vertel de XMS ervan, dan worden ze een reeks onder **Tests en beveiliging**, die meedraait met alle tests (ook ’s nachts, als de nachtelijke tests aan staan):

```js
  tests: { name: 'Bookings: tests', description: 'The checks of a reservation', dir: __dirname, files: ['test'] },
```

## 11. Twee talen

De eigen woorden van de XMS (knoppen, menu’s) volgen vanzelf de taal van elke gebruiker. Houd voor de eigen teksten van je module een klein woordenboek bij en kies op taal, zoals de modules van de XMS doen:

```js
const NL = { 'Book a table': 'Reserveer een tafel', 'Thank you': 'Bedankt' };
const T = (lang, s) => (String(lang).startsWith('nl') ? NL[s] ?? s : s);

// in een blok: de taal van de pagina staat in de context
render(d, { f, h, lang }) { return `<button class="btn btn-red">${h.esc(T(lang, 'Book'))}</button>`; }
// op een eigen pagina: de taal van het adres (/nl/…, /en/…), of de hoofdtaal van de site
const lang = c.i18n.fromPath(req.path) || c.i18n.defaultLang();
// in het beheer: de taal van de gebruiker
const lang = req.user.ui_lang || c.i18n.defaultLang();
```

Labels in `admin`, `permissions` en `settingsPanels` zijn Engels; zet hun Nederlands in je woordenboek als je je eigen schermen tekent.

## 12. Live zetten

1. Zet de map in `modules/` van de live site: commit hem in de repository van de site en gebruik **Systeem → Website-updates**, of kopieer hem naar de server.
2. Herstart: **Systeem → Server herstarten**. De migratie draait (na een back-up).
3. Geef het recht aan de rollen die het nodig hebben (**Rollen**), plaats het blok op een pagina en kijk in **Help → API-referentie**.

## 13. Grotere apps

- **Eigen pakketten**: geef de module een `package.json` en draai `npm install --omit=dev` in zijn map; `require` vindt ze dan. Houd `npm audit` op 0 kwetsbaarheden.
- **Een webapplicatie in een eigen proces**, zoals een Next.js-app onder `/shop`: `app: { path: '/shop', start: ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1'] }`. De XMS start hem op een vrije lokale poort, herstart hem na een crash en geeft het pad door.
- **Laat de AI hem bouwen**: op een site met de [AI-assistent](ai-assistant.md) beschrijf je de app en schrijft hij een module zoals deze, test hem en installeert hem.

Zie [De XMS uitbreiden](extending.md) voor alles wat een module kan opgeven.
