De API van HemWeb XMS is dezelfde API die het beheer gebruikt. Alles wat je in het beheer kunt, kan een programma ook: pagina’s, producten, bestellingen, afspraken, formulierberichten, abonnees en meer lezen en wijzigen.

## Basisadres

Elke route hieronder begint met het adres van je site en `/admin/api`, bijvoorbeeld `https://www.voorbeeld.nl/admin/api/pages`. Verzoeken en antwoorden zijn JSON (`Content-Type: application/json`), behalve het uploaden van bestanden (multipart) en downloads.

## Inloggen met een API-sleutel

Maak een sleutel in het beheer onder **Help → API-sleutels**. De sleutel wordt één keer getoond; bewaar hem op een veilige plek. Stuur hem mee met elk verzoek:

```
Authorization: Bearer hwx_…
```

- Een sleutel werkt als de gebruiker die hem maakte, met de rechten die die gebruiker op dat moment heeft. Zet je de gebruiker uit, of neem je een recht af, dan kan de sleutel niet meer dan de gebruiker.
- Sleutels die **alleen lezen** kunnen alleen lezen (GET). Sleutels die **lezen en schrijven** kunnen alles wat de gebruiker mag.
- Een sleutel kan na een aantal dagen verlopen, en je kunt hem op elk moment intrekken.
- Een sleutel werkt alleen op `/admin/api`. Je kunt er niet mee inloggen, geen wachtwoorden wijzigen, geen sessies beëindigen, geen app-wachtwoorden maken en geen API-sleutels beheren: dat doe je in het beheer.
- Alleen een hash van de sleutel wordt bewaard. Ben je een sleutel kwijt, trek hem dan in en maak een nieuwe.

## Een eerste verzoek

```bash
curl https://www.voorbeeld.nl/admin/api/pages \
  -H "Authorization: Bearer hwx_…"
```

```js
const res = await fetch('https://www.voorbeeld.nl/admin/api/shop/orders?status=paid', {
  headers: { Authorization: `Bearer ${process.env.HEMWEB_KEY}` },
});
const { orders } = await res.json();
```

Iets wijzigen met een sleutel die mag lezen en schrijven:

```bash
curl -X POST https://www.voorbeeld.nl/admin/api/calendar/events \
  -H "Authorization: Bearer hwx_…" -H "Content-Type: application/json" \
  -d '{"title":"Intake","start":"2026-12-14T09:00:00Z","end":"2026-12-14T10:00:00Z"}'
```

## Antwoorden en fouten

Een gelukt verzoek geeft status 200 (of 201 voor iets nieuws) en een JSON-object. Een fout geeft een status en `{ "error": "…" }`, een zin die je aan mensen kunt tonen:

| Status | Betekenis |
|---|---|
| 400 | Het verzoek is niet geldig; `error` zegt waarom. |
| 401 | Geen sleutel, of een sleutel die niet klopt, verlopen is of ingetrokken. |
| 403 | De gebruiker heeft het recht niet, of een sleutel die alleen mag lezen probeerde iets te wijzigen. |
| 404 | Niet gevonden (of een module die uit staat). |
| 409 | Iemand anders heeft het intussen gewijzigd (pagina’s, templates: stuur `rev`, of `force`). |
| 429 | Te veel verzoeken: wacht de seconden uit `Retry-After`. |

## Grenzen

- Hoogstens 600 verzoeken per minuut per sleutel.
- Na 20 foute sleutels in 15 minuten moet een IP-adres 15 minuten wachten.
- Roep de API aan vanaf een server of een script. Browsers op andere sites worden geweigerd (er is geen CORS), zodat een sleutel nooit in een webpagina belandt.

## Rechten

Bij elke route staat welk recht hij nodig heeft, zoals `pages.edit` of `shop.orders`. Rollen bevatten de rechten; zie **Beheer → Rollen** in het beheer. Een route die alleen een ingelogde gebruiker nodig heeft, werkt met elke sleutel.

## De referentie van je eigen site

Je site kan eigen modules hebben met eigen routes. Het beheer toont de referentie van jouw site, inclusief die routes, onder **Help → API-referentie**, en als OpenAPI 3.1 op `/admin/api/developer/openapi.json`. Dat bestand kun je laden in tools als Postman, Insomnia of een OpenAPI-codegenerator.
