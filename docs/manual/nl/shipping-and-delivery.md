# Verzenden en bezorgen

## Verzenden met een pakketdienst

Onder **Winkelinstellingen → Verzending** koppel je een verzenddienst:

- **Sendcloud** en **MyParcel**: PostNL, DHL, DPD, UPS, GLS en meer met één account.
- **PostNL** en **DHL Parcel**: rechtstreeks, met je eigen contract.

Elk heeft een testomgeving en een knop **Testen**. Kies daarna bij een betaalde bestelling **Verzendlabel maken**: het label opent als pdf, de bestelling wordt *verzonden*, en de klant krijgt een e-mail met de track & trace-link. De bestelling toont de status van het pakket; een bezorgd pakket rondt de bestelling af. Gewichten komen van de producten, of een standaardgewicht.

**Afhaalpunten**: zet ze aan en klanten zoeken bij de kassa afhaalpunten bij hun postcode, elk met een eigen prijs. Het label wordt naar dat punt gestuurd.

Je stelt ook de landen in waarnaar je verzendt, de verzendkosten en het bedrag vanaf waar verzending gratis is.

## Landen en adressen

Onder **Winkelinstellingen → We bezorgen in** kies je de landen die de kassa aanbiedt: vink **Alle landen ter wereld** aan, of kies ze uit de lijst. Zoek een land op naam, kies met één klik een heel werelddeel (Europa, Azië …) of een groep (Europese Unie, Europese Economische Ruimte, Benelux) en gebruik **Alles selecteren** en **Niets selecteren** (op de gevonden landen, als je zocht). De gekozen landen staan op naam onder elkaar; haal er een weg met ×. **Je eigen land** staat bij de kassa bovenaan de landenkeuze; de andere landen volgen op naam in de taal van de site.

Het adresformulier volgt het land dat de klant kiest: de velden in de volgorde en met de namen van dat land (*ZIP code* en *State* in de Verenigde Staten, *Postcode* in het Verenigd Koninkrijk, *Eircode* in Ierland, *CEP* in Brazilië, *Prefectuur* in Japan), de verplichte velden, een lijst met staten of provincies waar een adres die nodig heeft, en de postcode met een voorbeeld en een controle van de vorm. Landen zonder postcodes (Hongkong, de Verenigde Arabische Emiraten, Ghana …) krijgen geen postcodeveld. De kassa controleert elk adres op dezelfde manier op de server.

### Adresvelden in andere formulieren

Andere formulieren op een site (een bestel- of contactformulier, een site zoals hemweb.nl of TheorieDelft) kunnen dezelfde indelingen gebruiken:

- **In de browser**: laad `/shop-assets/address.js` en markeer het formulier:

  ```html
  <script src="/shop-assets/address.js" defer></script>
  <form data-hw-address data-countries="NL,BE,DE" data-lang="nl">
    <select name="country"></select>
    <div data-hw-address-fields></div>
    …
  </form>
  ```

  Het script vult de landenkeuze (als die leeg is), tekent de adresvelden van het gekozen land, controleert ze voordat het formulier wordt verstuurd en vult de verborgen velden `street` en `address2`. De server krijgt `street`, `address2`, `district`, `city`, `region`, `postal_code` en `country` (en `street_name`, `house_number`, `house_addition` waar het huisnummer een eigen veld is). `data-countries` neemt ISO-codes, `*` voor alle landen, of niets voor de landen van de winkel. In code: `HemwebAddress.mount(form, { countries, lang, country, formats, formatsUrl, prefix })` geeft `value()`, `check()`, `problem()` (het eerste foute veld en de melding, zonder die te tonen), `fill()` (de verborgen `street` en `address2` zonder het formulier te versturen) en `set(adres)` (kies het land en vul een opgeslagen adres in). Velden in een verborgen deel van het formulier worden niet gecontroleerd. Velden die de server al tekende voor het gekozen land (`data-hw-address-country="NL"` op het vak met velden) blijven staan, met hun waarden en meldingen, tot de klant een ander land kiest.
- **De gegevens**: `GET /shop-api/countries?lang=nl` (de landen van de winkel; `&all=1`: alle landen, met werelddelen en groepen) en `GET /shop-api/address-formats?country=FR` (of `FR,DE`, of `*`; zonder: de landen van de winkel), met de labels in `lang`.
- **Een eigen landenlijst van de site** (hemweb.nl, TheorieDelft): `data-formats-url` (of `formatsUrl`) wijst naar een adres van de site dat `{ formats, labels, autocomplete }` geeft, met de indelingen uit `compact()` (de labels die alle landen delen staan één keer in `labels`).
- **Zonder de winkelmodule**: geef de pagina zelf de indelingen mee, uit `src/modules/shop/address-formats.js` van het CMS (`format(cc)`, `localize(format, T)`, `compose(cc, velden)` om te controleren wat er binnenkwam) en `src/modules/shop/countries.js` (`list(lang)`, `name(cc, lang)`), als `window.HEMWEB_ADDRESS_FORMATS = { CC: indeling }` of een attribuut `data-formats`; `/shop-assets/address.js` staat op elke CMS-site.

## Zelf bezorgen

Voor winkels die zelf bezorgen, zoals een drankenwinkel of een restaurant, zie **Bezorging & openingstijden**:

- **Openingstijden** per weekdag (twee tijdvakken per dag; een tijdvak mag over middernacht lopen, zoals 20:00–02:00), afwijkende dagen (feestdagen) en de tijdzone. Met *Klanten kunnen alleen bestellen als de winkel open is* kunnen bezoekers nog rondkijken en hun winkelwagen vullen, maar zegt de winkelwagen wanneer ze weer kunnen bestellen en worden bestellingen geweigerd zolang je dicht bent.
- **Bezorggebieden**: viercijferige postcodereeksen per plaats, elk aan of uit te zetten. Met *Alleen binnen deze gebieden bezorgen* worden andere postcodes bij de kassa geweigerd. Het blok **Bezorgcheck** laat bezoekers hun postcode controleren en kan een kaart van je gebied tonen.
- **Minimumleeftijd**: een leeftijdsvraag op elke pagina, de geboortedatum bij de kassa en een vinkje dat de klant bij de bezorging zijn legitimatie laat zien (voor alcohol).
- **Adres opzoeken**: postcode en huisnummer vullen de straat en plaats in.
- **Telefoonnummer verplicht**, zodat de bezorger kan bellen.

De openingstijden staan ook achter de [agenda](calendar.md) en in het blok **Openingstijden**.

## Een bezorging volgen

Met **Bezorgingen** (recht `delivery.drive`, de rol *Delivery driver*) zien bezorgers de betaalde bestellingen die bezorgd moeten worden op hun telefoon. **Bezorging starten** deelt de locatie van de telefoon terwijl ze rijden, alleen dan, en de klant krijgt een e-mail met een link naar een kaart die laat zien waar de bezorger is. **Bezorgd** stopt het delen en rondt de bestelling af. De kaart van de klant toont alleen de positie en voornaam van de bezorger, verder niets van de bestelling.
