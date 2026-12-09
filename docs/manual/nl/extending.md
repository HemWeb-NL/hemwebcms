# De XMS uitbreiden

HemWeb XMS is uitbreidbaar: wat hij niet uit zichzelf doet, voegt een **module** toe. Een module kan blokken, schermen in het beheer, API-routes, databasetabellen, instellingen, dashboardkaarten, tests en zelfs een eigen webapplicatie meebrengen. Modules blijven bewaard als de XMS wordt bijgewerkt.

Dit hoofdstuk is het naslagwerk. Om het stap voor stap te leren, volg je [Je eigen app bouwen](build-an-app.md) (een complete module met een formulier, een beheerscherm, de API, de agenda en tests) en [Je eigen thema maken](themes.md). Hun code staat in de map `docs/examples` van de XMS ([op GitHub](https://github.com/HemWeb-NL/hemwebcms/tree/main/docs/examples)) en wordt met elke versie getest.

## Waar modules staan

Zet elke module in een eigen map: `modules/<naam>/index.js` in de map van je site (naast `data/` en `.env`). De XMS laadt hem bij de start. Een site die een eigen project is, bewaart zijn modules in zijn Git-repository, en [website-updates](updates-and-backups.md#website-updates) brengen nieuwe versies.

## Een module

Een module exporteert een gewoon object:

```js
module.exports = {
  id: 'bookings', name: 'Reserveringen', version: '1.0.0',
  description: 'Tafelreserveringen voor het restaurant.',
  permissions: { 'bookings.manage': 'Reserveringen beheren' },
  migrations: [{
    id: 'bookings_001', version: '1.16.0', description: 'Tabel met reserveringen',   // de XMS-versie waarvoor je bouwt
    up(db) { db.exec('CREATE TABLE bookings (id INTEGER PRIMARY KEY, name TEXT, at TEXT, people INTEGER)'); },
  }],
  blocks: {
    'booking-form': { label: 'Reserveringsformulier', icon: 'calendar', fields: [{ name: 'title', type: 'text', label: 'Kop' }],
      defaults: { title: 'Reserveer een tafel' }, render: (data, ctx) => `<section>…</section>` },
  },
  admin: [{ id: 'bookings', label: 'Reserveringen', icon: 'calendar', perm: 'bookings.manage', screen: '/' }],
  setup(ctx) {
    const { api, app, rbac, db } = ctx;
    api.get('/bookings', rbac.requirePerm('bookings.manage'), (req, res) =>
      res.json({ bookings: db.get().prepare('SELECT * FROM bookings ORDER BY at').all() }));
    app.post('/bookings', (req, res) => { /* een bezoeker reserveert */ });
  },
};
```

| Onderdeel | Wat het doet |
|---|---|
| `permissions` | Rechten die je aan rollen kunt geven (zie [Gebruikers en rollen](users-and-roles.md)). |
| `migrations` | Databasewijzigingen, één keer uitgevoerd, op volgorde van versie, in een transactie, na een back-up. |
| `blocks` | Bloksoorten voor de editor: velden (zoals in het zijpaneel) en `render`. |
| `admin` | Onderdelen in het menu: een eigen scherm in de beheerapp (`adminAssets`), een scherm dat de server maakt (`screen`) of een pagina van je module in een frame (`frame`). |
| `setup(ctx)` | Routes: `ctx.api` is de beheer-API onder `/admin/api` (beveilig hem met `rbac.requirePerm`), `ctx.app` de openbare site. |
| `settingsPanels` | Instellingen als kaarten op Instellingen of Koppelingen, opgeslagen als gedeelde live formulieren; `type: 'secret'` wordt nooit teruggestuurd. |
| `dashboard(req)` | Tegels en kaarten op het dashboard. |
| `tests` | De eigen tests van de module, als suite onder Tests. |
| `crossSiteAllowed` | Paden waar andere servers naar mogen posten, zoals webhooks. |
| `apiDocs` | Omschrijvingen van je API-routes, in het Engels en Nederlands (hieronder). |
| `assetsDir`, `adminAssets` | Bestanden van de module, te vinden op `/module-assets/<id>/…`; scripts en stijlen om in het beheer te laden. |
| `pageHead(ctx)`, `pageFoot(ctx)` | HTML voor elke openbare pagina (statistieken, een widget). |
| `robots()` | Extra regels voor `robots.txt`. |
| `app` | Een webapplicatie in een eigen proces (hieronder). |

De `version` van een migratie is de XMS-versie waarvoor je bouwt: migraties draaien op volgorde van versie, en alleen tot en met de versie die draait, dus de jouwe draait nadat de eigen tabellen van de XMS bestaan.

## Wat setup krijgt

| In `ctx` | Wat het is |
|---|---|
| `app` | De openbare website (Express): je eigen pagina’s en formulieren. |
| `api` | De beheer-API onder `/admin/api`, voor gebruikers en API-sleutels. |
| `screens` | Schermen in het beheer die de server tekent, onder `/admin/screen/<id>`: antwoord met `res.screen(html, { title })`. |
| `rbac` | `requireAuth`, `requirePerm(recht)` en `can(gebruiker, recht)`. |
| `db` | `get()` (de better-sqlite3-database), `getSetting(sleutel, standaard)`, `setSetting(sleutel, waarde)`. |
| `render` | `custom(req, res, { title, html, status })` tekent een pagina in het thema van de site; `build(req, …)` geeft hem als tekst terug. |
| `modules` | `list()`, `isEnabled(id)`: andere modules en wat ze bieden (de agenda, meldingen …). |
| `security` | `esc`, `throttle(sleutel, max, ms)`, `encrypt`, `decrypt`. |
| `i18n` | De talen van de site: `defaultLang()`, `languages()`, `fromPath(pad)`. |
| `events` | `on('changed', ({ what, id }) => …)`: inhoud die bezoekers zien is veranderd (een pagina, een menu, het thema …), bijvoorbeeld om een eigen cache te legen. |
| `blocks`, `themes`, `live`, `config`, `express` | De bloksoorten, de thema’s, live documenten, de configuratie en de eigen Express van de XMS. |

## Je API-routes documenteren

De routes die een module aan `ctx.api` toevoegt, verschijnen vanzelf in de API-referentie van de site (**Help → API-referentie**), met hun recht. Geef ze een omschrijving in beide talen met `apiDocs`:

```js
apiDocs: {
  _module: { name: { en: 'Bookings', nl: 'Reserveringen' }, en: 'Table reservations.', nl: 'Tafelreserveringen.' },
  'GET /bookings': { en: 'All reservations.', nl: 'Alle reserveringen.' },
  'POST /bookings/:id/confirm': { en: 'Confirm a reservation.', nl: 'Een reservering bevestigen.', body: ['note'] },
},
```

Programma’s roepen ze dan aan met een [API-sleutel](api.md), net als de eigen routes van de XMS.

## Andere onderdelen van de XMS gebruiken

- **De agenda**: houd je eigen afspraken bij in een eigen agenda, en hoor wanneer mensen ze verplaatsen (`modules.list().find((m) => m.id === 'calendar').linked`: `calendar`, `upsert`, `remove`, `sync`, `onChange`). Zie het deel over de agenda in de README.
- **De livechat**: geef de AI meer om uit te antwoorden (`supportContext`), en maak van een chat met een ingelogde klant een ticket (`supportVisitor`, `supportEscalate`).
- **De blog**: lees de berichten (`module.posts`) voor je eigen sitemap of zoekfunctie.
- **Meldingen** en **e-mail**: stuur een melding aan gebruikers met een recht, of een e-mail met een van je sjablonen.
- **Live documenten**: maak een formulier of document bewerkbaar door meerdere mensen tegelijk (`ctx.live.register`, `registerForm`).

## Thema’s

Een thema is een map in `themes/<naam>/` met een `theme.js` (zijn menu’s, vaste blokken, de HTML rond een pagina, eigen opmaak voor blokken en eventueel een eigen opmaak van de blog) en zijn bestanden. Zie [Je eigen thema maken](themes.md). De meeste sites beginnen in plaats daarvan bij een van de 50 ingebouwde thema’s met de thema-editor (zie [Ontwerp](design.md)).

## Een webapplicatie in een module

Een module kan een webapplicatie in een eigen proces draaien, zoals een Next.js-app onder `/trade`: `app: { path: '/trade', start: [...] }`. De XMS start hem met zijn eigen Node.js op een vrije lokale poort, herstart hem na een crash, geeft het pad (ook WebSockets) aan hem door, en bewaart zijn logboek. De inlogcookie van de XMS wordt niet doorgegeven.

## De AI bouwt ook modules

Op een site met de [AI-assistent](ai-assistant.md) schrijft de AI zulke modules voor je: hij controleert hun pakketten op kwetsbaarheden, bouwt ze, laadt ze op proef en houdt de vorige versie achter de hand.

## De broncode

De broncode van de XMS staat op [github.com/HemWeb-NL/hemwebcms](https://github.com/HemWeb-NL/hemwebcms). `npm start` draait hem vanuit de broncode, `npm test` draait de tests en `npm run build` maakt de verkleinde en versluierde build in `dist/`. Draai `node scripts/api-docs.js` na het veranderen van de API van de XMS, om de API-referentie bij te werken.
