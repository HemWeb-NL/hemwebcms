# Bier Baas Delft op HemWeb CMS

**Een krat ijskoud bier, snel bezorgd.** De webshop van Bier Baas Delft, overgezet van de eigen Express-app naar
HemWeb CMS. Alles wat de oude winkel kon, zit erin; de pagina's, producten en instellingen beheer je nu in `/admin`.

## Starten

```bash
cd hemwebcms               # de map van het CMS (twee mappen hoger)
npm install
cp sites/bierbaasdelft/.env.example sites/bierbaasdelft/.env    # vul SITE_URL in
npm run start:bierbaas     # of: node sites/bierbaasdelft/server.js
```

Open http://localhost:3100/admin. Bij de eerste start zet de module `modules/bierbaas` de oude winkel over (één
keer): 44 producten met foto's, 5 categorieën, 31 bezorggebieden, de pagina's, menu's, het Delfts blauwe thema en de
winkelinstellingen. Daarna is alles gewoon te wijzigen in de admin. Zonder `ADMIN_EMAIL`/`ADMIN_PASSWORD` in `.env`
start de installatiewizard: daarin maak je je eigen beheerdersaccount.

**Nog zelf doen:** de Mollie-sleutels invullen onder Webshop → Instellingen (de oude sleutel staat in de `.env` van
de oude winkel), Google en Apple aanzetten onder Admin → Inlogproviders (zelfde gegevens als voorheen, met de nieuwe
terugkeeradressen die daar staan) en een e-mailserver onder Mail.

## Wat waar zit

| Oude winkel | Op HemWeb CMS |
|---|---|
| Producten, prijs + actieprijs, voorraad, uitgelicht | Webshop → Producten (prijs, "was"-prijs, voorraad, uitgelicht) |
| Statiegeld, aantal flesjes, "€ 1,87 per fles" | Webshop → Producten: Statiegeld, Aantal stuks, Naam van één stuk |
| Categorieën | Pagina's onder Assortiment (Kratten, Blikken, Alcoholvrij, Wijn, Champagne & bubbels), met een productblok per categorie |
| Assortiment met zoeken, filteren, sorteren | Pagina Assortiment: productblok met "Bezoekers kunnen zoeken, filteren en sorteren" |
| Bezorggebied (postcodereeksen), postcodecheck, kaart | Webshop → Bezorging & openingstijden; blok Bezorgcheck met kaart |
| Plaatspagina's ("Bier bezorgen in Delft") | Automatisch uit de bezorggebieden: `/bezorgen/<plaats>` |
| 18+-vraag, geboortedatum, ID-bevestiging | Webshop → Bezorging & openingstijden: Minimumleeftijd 18 |
| Adres opzoeken (PDOK) | Webshop → Bezorging & openingstijden: Adressen opzoeken |
| Altijd gratis bezorgen, alleen Nederland | Webshop → Instellingen: verzendkosten € 0, land NL, geen afhalen |
| Klantaccounts, Google/Apple, adresboek, bestellingen | Het klantaccount van het CMS (`/account`) |
| Mollie, terugbetalen, bestelgeschiedenis | Webshop → Bestellingen |
| Headerfoto met flessen in ijs | Blok "Bier Baas: header met foto" op de homepage |
| SEO: meta, schema.org, sitemap, robots | Per pagina in de admin; producten en de winkel krijgen schema.org; `/sitemap.xml` |
| Oude adressen (`/bier/…`, `/wijn/…`, `/winkelmand`, `/afrekenen`, `/info`) | Permanent doorgestuurd (301) naar de nieuwe |

**Nieuw: openingstijden.** Onder Webshop → Bezorging & openingstijden staan de tijden waarop je bezorgt. Buiten die
tijden kunnen klanten rondkijken en hun winkelwagen vullen, maar niet bestellen: de winkelwagen zegt wanneer het weer
kan ("We zijn nu gesloten. Je kunt weer bestellen morgen om 16:00."). De startwaarden zijn een voorstel: ma–do
16:00–23:00, vr 14:00–01:00, za 12:00–01:00, zo 12:00–22:00, gesloten op eerste kerstdag. Pas ze aan naar je echte
tijden.

## Overzetten opnieuw doen

`tools/export-bierbaas.js <map van de oude winkel>` leest de database en foto's van de oude winkel opnieuw in
`modules/bierbaas/import/`. Het overzetten gebeurt alleen op een lege site (nieuwe `data/`-map); een site die al
draait wordt niet overschreven.

De ene bestelling in de oude winkel was een testbestelling (gesimuleerde betaling) en is niet overgezet.

## Tests

`npm test` in de map van het CMS draait ook `test/site-bierbaasdelft.test.js` (overzetten, pagina's, oude adressen,
bezorggebied, bestellen binnen en buiten de openingstijden) en `test/shop-local.test.js` (openingstijden,
bezorggebieden, leeftijd, adres opzoeken, statiegeld).
