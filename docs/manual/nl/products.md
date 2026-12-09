# Producten

**Producten** (onder Winkel) toont alles wat je verkoopt. Kies **Nieuw product** om er een toe te voegen.

## De gegevens van een product

| Veld | Wat het is |
|---|---|
| **Naam** en **URL-deel** | De naam van het product; de pagina staat op `/product/<url-deel>`. |
| **Korte omschrijving** | Een of twee zinnen onder de naam in lijsten. |
| **Omschrijving** | De volledige tekst op de productpagina. |
| **Prijs in euro’s (incl. btw)** en **Btw** | De prijs die klanten betalen, en het btw-tarief (21%, 9% of 0%). |
| **Van-prijs** | Een eerdere prijs, doorgestreept getoond, met “Je bespaart …”. |
| **Voorraad** | Hoeveel je er hebt. Gaat omlaag als een bestelling betaald is. Leeg: onbeperkt. |
| **Afbeelding** | De productfoto, uit de mediabibliotheek. |
| **Categorie** | Groepeert producten; het blok Producten kan één categorie tonen, en bezoekers kunnen erop filteren. |
| **Gewicht in grammen** | Voor verzendlabels en de verzendprijs. |
| **Merk** | Boven de naam getoond en aan zoekmachines doorgegeven. |
| **Statiegeld** | Statiegeld per stuk (flessen, kratten), bovenop de prijs berekend en apart getoond. |
| **Aantal in de verpakking** en **Naam van één stuk** | Voor een prijs per stuk: “€ 1,87 per fles”. |
| **Tonen in de winkel** | Uit: het product is verborgen maar blijft bewaard. |
| **Uitgelicht product** | Het blok Producten kan alleen de uitgelichte producten tonen, bijvoorbeeld op de homepage. |
| **Volgorde** | Lagere getallen komen eerst. |

Twee collega’s kunnen tegelijk aan hetzelfde product werken; je ziet elkaars wijzigingen live.

## Producten op je site tonen

- Elk product heeft een eigen pagina met de foto, prijs, omschrijving, voorraad en een knop **In winkelwagen**. Zoekmachines krijgen de prijs, beschikbaarheid en het merk.
- Het blok **Producten** toont producten op elke pagina: allemaal, de uitgelichte, één categorie of de producten in de aanbieding, in de volgorde die je kiest, als raster, carrousel of lijst. Zet *Bezoekers kunnen zoeken, filteren op categorie en sorteren* aan voor een catalogus; dat werkt zonder JavaScript en je kunt ernaar linken (`?q=…&cat=…&sort=…`).
- Producten verschijnen ook in de zoekfunctie van je site en in de sitemap.

## De winkelwagen en de kassa

De winkelwagen staat op `/cart`. De kassa heeft vijf stappen op één pagina: winkelwagen, gegevens, bezorging, betaling, en controleren en betalen. Hij laat zien hoeveel er nog nodig is voor gratis verzending, biedt bezorging aan de deur, naar een afhaalpunt of afhalen in je winkel, en kan klanten je voorwaarden laten accepteren. Na het betalen ziet de klant zijn bestelling op `/order/<code>` en krijgt hij een e-mail.

Hoe klanten betalen en hoe bestellingen bij ze komen: zie [Betalingen](payments.md) en [Verzenden en bezorgen](shipping-and-delivery.md).
