# Zoeken en SEO

## Zoeken op je site

Elke site heeft een zoekpagina op `/search` (`/nl/search` op een site met meerdere talen). Hij doorzoekt de gepubliceerde pagina’s, blogberichten en producten in de taal van de bezoeker en toont de resultaten in je thema. Het thema zet een zoekknop in de header, en het blok **Zoekvak** voegt een zoekveld toe aan elke pagina.

## Sitemaps

- `/sitemap.xml` bevat elke gepubliceerde pagina (met de vertalingen), elk blogbericht en elk product voor zoekmachines, en wordt genoemd in `robots.txt`.
- `/blog-sitemap.xml` bevat de blogberichten.
- `/shop-sitemap.xml` bevat de producten (één adres per product, met de foto’s) en de categorieën van de winkel; zie **SEO voor de webshop** hieronder.
- `/sitemap` is hetzelfde als leesbare pagina voor bezoekers.

Meld `https://www.voorbeeld.nl/sitemap.xml` één keer aan in Google Search Console en Bing Webmaster Tools.

## Wat de XMS voor zoekmachines doet

- Een **titel en omschrijving** per pagina (Pagina-instellingen). Zonder die worden de paginatitel en het begin van de tekst gebruikt.
- **Taallinks** (hreflang) tussen vertalingen.
- **Gestructureerde gegevens**: producten met hun prijs, beschikbaarheid en merk, en blogberichten als artikelen; op de startpagina je organisatie met haar pagina’s op sociale media.
- **Voorbeelden van gedeelde links**: elke pagina heeft de Open Graph- en X-cardtags (titel, omschrijving, adres, afbeelding), zodat een link die gedeeld wordt op WhatsApp, Facebook, LinkedIn of X een voorbeeld toont. De afbeelding is de eerste foto op de pagina, anders die onder **Instellingen → Sociale media**. Een thema dat deze tags zelf schrijft, houdt de zijne.
- Snelle pagina’s: WebP-afbeeldingen, verkleinde scripts en stijlen, en caching.
- Oude adressen die veranderden (bijvoorbeeld na **Bestaande afbeeldingen optimaliseren**) sturen blijvend door (301).

## SEO voor de webshop

Elke winkel op de XMS krijgt dit zonder instellingen: productpagina’s, de winkelpagina en de categorieën zijn klaar voor Google, Bing en gedeelde links.

### Wat vanzelf gaat

- **Productpagina’s** krijgen een eigen titel (de naam en prijs van het product, dan de naam van de site) en een omschrijving uit de korte omschrijving, de prijs en de naam van de site.
- **Eén adres per product.** Adressen met `?utm_…`, `?variant=…` of het adres van een andere variant wijzen zoekmachines naar het product (canoniek adres), zodat Google een product nooit dubbel ziet.
- **Gestructureerde gegevens** (JSON-LD) op elke productpagina: het product met zijn foto’s, merk, SKU, prijs, voorraad (op voorraad / uitverkocht), staat en de van-prijs; een product met maten of kleuren als één product met zijn varianten. Verzendkosten en levertijden per land en je retourbeleid komen erbij zodra je ze invult (zie hieronder). Reviews en sterren worden alleen getoond als ze echt zijn; de XMS verzint ze nooit.
- **Kruimelpad** voor Google: Winkel › Categorie › Product.
- **Gedeelde links** (WhatsApp, Facebook, LinkedIn, X) tonen de foto, prijs en beschikbaarheid van het product.
- **De winkelpagina** (een pagina met een blok Producten met zoeken en categorieën): elke categorie heeft een eigen adres (`/winkel?cat=Hoodies`), titel en omschrijving, en Google krijgt de lijst met producten. Sorteer- en trackingparameters wijzen naar de categorie.
- **Buiten zoekmachines:** zoekresultaten, de winkelwagen en het afrekenen, bestelpagina’s en klantaccounts (noindex, en `robots.txt` vraagt crawlers weg te blijven). Een categorie met minder dan 2 producten blijft er ook buiten, zodat Google geen dunne pagina’s ziet.
- **Foto’s** hebben de naam van het product (en de variant) als alternatieve tekst en hun breedte en hoogte, zodat de pagina niet verspringt tijdens het laden. De eerste foto van een productpagina laadt als eerste; de rest laadt als bezoekers scrollen.

### De SEO-velden van een product

Open een product onder **Winkel → Producten** en klap **Zoekmachines (SEO)** open. Een voorbeeld laat zien hoe het product in Google verschijnt, met het aantal tekens (titels tot ongeveer 60, omschrijvingen tot ongeveer 160).

- **Titel in zoekmachines** en **Omschrijving in zoekmachines**: laat ze leeg voor de automatische.
- **URL-deel**: het adres van het product (`/product/<url-deel>`). Als je het wijzigt, werken links naar het oude adres niet meer.
- **GTIN** (de EAN of UPC onder de streepjescode) en **MPN** (het artikelnummer van de fabrikant): vul ze in bij merkproducten. Google Shopping heeft ze nodig voor de meeste producten die ook in andere winkels te koop zijn.
- **Staat**: nieuw, gereviseerd of gebruikt.
- **Verbergen voor zoekmachines**: het product blijft in je winkel, maar niet in Google, de sitemap of de productfeed.

### SEO-instellingen van de winkel

Onder **Winkel → Winkelinstellingen → Zoekmachines en Google Shopping**:

- Zet gestructureerde gegevens, producttags, de prijs in titels, de sitemap of de productfeed uit als een site ze op een andere manier regelt.
- **Merk voor producten zonder merk**: voor je eigen producten meestal de naam van je winkel.
- **Google-productcategorie** en **Google-categorie per winkelcategorie** (één per regel: `Hoodies = Apparel & Accessories > Clothing`).
- **Omschrijving per categorie** (één per regel: `Hoodies: Warme hoodies in de maten S tot 3XL.`) en vanaf hoeveel producten een categorie aan zoekmachines wordt getoond.
- **Retouren**: je retourbeleid (binnen een aantal dagen, altijd of geen retouren), het aantal dagen, wie het retour betaalt en hoe klanten een product terugsturen.
- **Levertijden** in werkdagen (van bestelling tot verzending, en onderweg). Met alle vier ingevuld toont Google de levertijd en je verzendkosten (uit de winkelinstellingen) bij je producten.

### De productfeed voor Google Merchant Center

`https://www.voorbeeld.nl/shop-feed.xml` bevat elk product dat te koop is met titel, omschrijving, adres, foto’s, prijs en actieprijs, voorraad, merk, GTIN/MPN, staat, categorieën, varianten (maat, kleur, gegroepeerd) en verzendkosten per land. Producten zonder foto of zonder prijs blijven eruit (Google weigert ze); de instellingenkaart laat zien hoeveel producten in de feed staan.

### Wat je één keer doet

1. Stel het openbare adres van de site in (**Instellingen**, of **Openbaar adres van de winkel** in de winkelinstellingen), zodat elk adres in de sitemap en de feed volledig is.
2. **Google Search Console**: voeg je site toe en meld onder **Sitemaps** `https://www.voorbeeld.nl/sitemap.xml` en `https://www.voorbeeld.nl/shop-sitemap.xml` aan. Kijk na een paar dagen bij **Shopping → Productfragmenten** en **Verkopersvermeldingen**.
3. **Google Merchant Center**: maak een account, verifieer en claim je website, stel daar ook verzending en retouren in en voeg een productbron toe: **Producten → Producten toevoegen → Producten toevoegen uit een bestand → Link naar je bestand opgeven** met `https://www.voorbeeld.nl/shop-feed.xml` en dagelijks ophalen. Gratis vermeldingen in Google Shopping kosten geen advertentiebudget.
4. **Bing Webmaster Tools**: meld dezelfde sitemaps aan (je kunt ze uit Search Console importeren).

## Tips

- Schrijf per pagina een omschrijving van ongeveer 150 tekens die mensen laat willen klikken.
- Eén pagina, één onderwerp: gebruik koppen (H2, H3) in je tekst.
- Geef elke afbeelding een alternatieve tekst.
- Link vanuit je tekst naar je eigen pagina’s.
