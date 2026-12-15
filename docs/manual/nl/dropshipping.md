# Dropshipping

Met dropshipping verkoop je producten van een leverancier, en de leverancier stuurt de bestelling naar je klant. **Dropshipping** in het menu koppelt je leveranciers: **CJdropshipping**, **BigBuy**, **Printful**, **Printify**, **AliExpress**, **Contrado**, **TrepStar** en elke **Shopify**-winkel waarvan je de producten mag doorverkopen.

## Een leverancier koppelen

Vul onder **Dropshipping → Instellingen** de API-sleutel van de leverancier in (versleuteld bewaard) en kies **Testen**. Hier stel je ook in hoe prijzen gemaakt worden: de opslag op de inkoopprijs, een minimale winst, btw en afronding (bijvoorbeeld op ,95).

## Producten importeren

Zoek in de catalogus van een leverancier, op woord of categorie, en open een product om de varianten, inkoopprijs en foto’s te zien. **Importeren** zet het in je winkel:

- elke variant wordt een product van je winkel;
- de foto’s gaan naar je mediabibliotheek (een foto die al eerder is geïmporteerd, wordt opnieuw gebruikt, niet gekopieerd); elke kleur toont zijn eigen foto, in het koopvenster en op de productpagina zodra een klant de kleur kiest, nog voor de maat;
- de prijs komt uit de inkoopprijs met je opslag, minimale winst, btw en afronding, of een prijs die je zelf instelt;
- prijzen in een andere munt worden omgerekend met de wisselkoersen van de Europese Centrale Bank.

Elke paar uur worden de voorraad en inkoopprijs van geïmporteerde producten bijgewerkt. Prijzen volgen de inkoopprijs, tenzij je de prijs van een product met de hand instelt. Een product dat de leverancier niet meer heeft, staat daarna op uitverkocht.

## Een Shopify-winkel doorverkopen

Kies **Shopify** en vul het adres van de winkel in (bijvoorbeeld `https://shop.example.com`) en de munt van de prijzen. Voor zoeken en importeren is geen sleutel nodig: de prijzen van de winkel zijn je inkoopprijs, en je opslag, minimale winst en btw komen erbovenop.

Vink **Import new products by themselves** aan om de hele winkel in je shop te houden. Bij elke update worden nieuwe producten geïmporteerd, producten die de winkel niet meer verkoopt verborgen, en weer getoond als ze terugkomen. Hoe vaak stel je in bij **Update every (hours)**.

Vraag voor bestellingen de eigenaar van de winkel om een **Admin API-toegangstoken** (een eigen app in Shopify met de rechten `read_products`, `write_draft_orders` en `read_orders`). De producten worden dan ook daarmee gelezen, zodat ze beschikbaar blijven als de winkel zijn eigen shop sluit. Daarmee wordt een betaalde bestelling een conceptbestelling in die winkel met het adres van je klant, die je hier bevestigt (of **Automatisch**: meteen bevestigd, betaling openstaand, die je met de eigenaar verrekent). Zonder token staat de bestelling er met een winkelwagenlink van de winkel, met het afrekenen al ingevuld met het adres van de klant, en betaal je hem daar zelf.

**De winkel betalen met je eigen kaart.** Vul **Your email at the store** in: met een token gaat de factuur van de winkel voor elke bestelling (een betaallink) naar dat adres, en de e-mails van de winkel gaan naar jou in plaats van naar je klant. Je betaalt de factuur met je eigen creditcard, bewaard in je browser of in Shop Pay; de CMS ziet en bewaart nooit kaartgegevens. Een kaart die om goedkeuring vraagt in zijn app (3-D Secure, zoals bunq), keur je daar goed.

**Nog niet betaald?** Zolang de factuur van de winkel niet betaald is (een geweigerde kaart, een te laag saldo), stuurt de CMS hem je elke 6 uur opnieuw, 3 dagen lang, en laat het je elke keer weten, met een melding en een regel bij de bestelling. Vul je saldo aan en betaal de factuur; zodra hij betaald is, telt de bestelling vanzelf als bevestigd. De CMS kan zelf geen kaart belasten of een betaling opnieuw proberen. Bestellingen bij de leverancier die mislukken, geven ook een melding.

Voordat een klant betaalt, wordt de winkel gevraagd of hij naar het adres verzendt: zijn lijst met landen, en zijn eigen verzendtarieven voor dat adres. Kan hij daar niet heen verzenden, dan zegt het afrekenen dat en wordt er geen bestelling gemaakt. Zet de landen van je winkel (Winkel → Instellingen) op de landen waar de winkel naartoe verzendt, en je verzendkosten op minstens wat de winkel jou rekent.

Verkoop een winkel alleen door met toestemming van de eigenaar. Jij verkoopt aan je klant, dus retouren binnen de bedenktijd van 14 dagen en de garantie zijn jouw verantwoordelijkheid.

## Je eigen Printful-producten

Met **Printful** verkoop je je eigen ontwerpen (hoodies, T-shirts, petten, mutsen, mokken, stickers, buttons, posters, telefoonhoesjes, tassen …), die Printful drukt en verstuurt als een klant bestelt.

1. Maak in Printful een winkel van het soort **Manual order / API** en ontwerp daarin je producten.
2. Maak een **privétoken**: op developers.printful.com → **Your tokens** (of Printful → **Settings → API**), voor die winkel, met de rechten `orders` (lezen en schrijven) en `sync_products` (lezen). Kopieer hem meteen; Printful laat hem maar één keer zien. Privétokens verlopen: maak een nieuwe als Printful dat meldt.
3. Plak de token onder **Dropshipping → Instellingen → Printful** bij **Private token** en kies **Save and test**. Een token voor je hele account (in plaats van één winkel) heeft ook de **Store id** nodig (het nummer van de winkel in Printful); een winkeltoken niet.
4. Vink **Import new products by themselves** aan: bij elke update komen alle producten van de winkel in je shop (elke maat en kleur als product), met de mockups van Printful als foto’s, de beschrijving van het Printful-product en een categorie naar het soort product: T-shirts, Long sleeves, Tank tops, Hoodies & sweatshirts, Kids, Caps & hats, Beanies, Mugs, Bottles & tumblers, Stickers, Pins & badges, Phone cases, Tote bags, Socks, Posters & prints, Home & living, Clothing of Accessories. Producten die je in Printful weghaalt, worden in je shop verborgen.

De productiekosten van Printful zijn je inkoopprijs; je opslag, minimale winst en btw komen erbovenop. Als een klant betaalt, gaat de bestelling als concept naar Printful dat jij bevestigt (of **Automatisch**: meteen bevestigd en betaald met je kaart of tegoed bij Printful).

## Jouw ontwerp op print-on-demandproducten van CJdropshipping

Sommige producten van CJdropshipping worden gemaakt met je eigen logo of tekst (CJ print on demand; zo'n product toont **pod** als je het opent). Importeer het product zoals gewoonlijk en koppel daarna je ontwerp onder **Dropshipping → Eigen producten → Ontwerpen op geïmporteerde producten**:

- **Afbeelding op een printvlak**: kies het printbestand uit de mediabibliotheek en vul het **Ontwerpvlak** in zoals CJ het voor dat product noemt (bijvoorbeeld `LogoArea`, `Front` of `Design Area`).
- **Afbeelding en voorbeeld (CJ POD 3.0)**: het printbestand en één voorbeeldafbeelding (een mockup).
- **Alleen tekst**: een korte tekst die CJ voor je drukt, met het ontwerpvlak (niet voor POD 3.0-producten).

Als een klant betaalt, gaat het ontwerp met de bestelling naar CJ (`podProperties`), zodat het product met jouw logo wordt gemaakt zonder dat je iets hoeft te doen. Het printbestand is je **oorspronkelijke upload** (niet de kleinere WebP-kopie uit de mediabibliotheek): upload een transparante PNG op volle grootte. CJ haalt het op een privéadres van je site op, dus vul het openbare adres van je shop in (**Shop → Instellingen**). Een bestelling met een ontwerp dat CJ niet aanneemt (geen ontwerpvlak) mislukt voordat er iets besteld is, met een melding.

*Na te gaan met je CJ-account:* welke van je producten POD 2.0 of 3.0 zijn en hoe hun ontwerpvlakken heten; de documentatie van CJ geeft daar geen lijst van.

## Nieuwe Printify-producten met jouw ontwerp

Onder **Dropshipping → Eigen producten → Nieuw Printify-product** maak je een Printify-product zonder het in Printify te ontwerpen: vul het **blueprint-id** in (het nummer in het adres van het product in de catalogus van Printify, bijvoorbeeld `printify.com/app/products/5341/…` voor een acryl sleutelhanger), het **printpartner-id** (leeg: de eerste die het maakt; kies een Europese als die er is), een naam, de prijs bij Printify en je ontwerpafbeelding. De afbeelding komt gecentreerd op de voorkant (of het printvlak dat je noemt), op alle varianten of de variant-id's die je opgeeft. Het product wordt daarna in je shop geïmporteerd en besteld zoals elk Printify-product.

## Contrado: Zippo-aanstekers met je eigen print en meer

Contrado (Verenigd Koninkrijk) drukt op bestelling zonder minimum, ook echte **Zippo-aanstekers** met jouw print, tassen, woonaccessoires en kleding. De API-documentatie van Contrado is alleen open met een Contrado-ontwikkelaarsaccount, dus het CMS plaatst Contrado-bestellingen (nog) niet zelf:

1. Zet Contrado aan onder **Dropshipping → Instellingen → Contrado** en vul de landen in waarheen het mag verzenden (leeg: overal). Er is geen sleutel nodig.
2. Kies onder **Dropshipping → Eigen producten → Een product toevoegen met zijn leveranciers-id** Contrado en vul de productcode bij Contrado in, de naam, wat het jou kost (en de valuta), een foto en je printbestand. Het wordt met je opslag in je shop geïmporteerd.
3. Een betaalde bestelling staat onder **Leveranciersbestellingen** met de productcode, het adres van je printbestand en het verzendadres, en een knop naar Contrado. Bestel het daar en vul daarna het bestelnummer van Contrado en later de tracking in: de shopbestelling wordt verzonden en je klant krijgt jouw verzendmail.

**Aanstekers gaan zonder brandstof.** Gasaanstekers zijn gevaarlijke stoffen (UN 1057) die niet gevuld per post mogen; Contrado verstuurt zijn Zippo's leeg (lont en vuursteen zitten erbij). Een product met *lighter*, *Zippo* of *aansteker* in de naam wordt vanzelf gemarkeerd als **zonder brandstof**, en de beschrijving in de shop zegt dat. Contrado verzendt uit het Verenigd Koninkrijk: bestellingen naar de EU zijn import (btw en mogelijk douane).

*Na te gaan met je Contrado-account (My Account → API Integration):* het bestel-endpoint en de velden van de Helix-API, hoe een ontwerp wordt meegestuurd, testbestellingen en de tracking die het teruggeeft. Daarna kunnen bestellingen automatisch.

## TrepStar: USB-sticks met je eigen ontwerp

TrepStar (VS) maakt USB-sticks met jouw ontwerp en data per stuk.

1. Maak het product in je TrepStar-dashboard (ontwerp, data, verpakking) en noteer het **product-ID**.
2. Vul onder **Dropshipping → Instellingen → TrepStar** je **API-sleutel** in (TrepStar → account settings, onderaan), de verzendmethode (`standard`, `rtrackstandard` met tracking, of `priority`) en de landen, en kies **Opslaan en testen**.
3. Voeg onder **Dropshipping → Eigen producten** het product toe met zijn TrepStar-product-ID, wat het jou kost en een foto.

TrepStar-bestellingen beginnen als **Handmatig**. Kies **Concept** om ze hier klaar te zetten en te versturen als je bevestigt, of **Automatisch** om ze meteen te versturen. Zolang je **Echte bestellingen** niet aanvinkt, gaat elke bestelling als **testbestelling** naar TrepStar: je ziet hem in het TrepStar-dashboard, maar hij wordt nooit gemaakt. Echte bestellingen worden betaald uit je TrepStar-saldo (een bestelling wacht zolang het saldo leeg is). Status en de USPS-tracking komen terug op de bestelling. Adressen in de VS en Canada hebben een staat of provincie nodig. TrepStar verzendt uit de VS met USPS; de tracking kan bij de grens stoppen tenzij je priority kiest, en bestellingen naar de EU zijn import.

*Na te gaan met je TrepStar-account:* de douanewaarde die het voor EU-bestellingen gebruikt (standaard $6,00).

## Wat niet te automatiseren is

- Goedkope bedrukte gasaanstekers (Clipper, BIC) worden alleen in grote aantallen verkocht (honderden tegelijk), en gevulde gasaanstekers mogen niet als pakket.
- Bongs, grinders, rolling trays en vloeitjes met je logo: er is geen leverancier gevonden die ze per stuk maakt en bestellingen via een API aanneemt. Dienbladen van Printify kunnen als rolling tray dienen.
- AliExpress-producten "met eigen logo": de bestelling gaat automatisch, maar het ontwerp moet je per bericht naar de verkoper sturen.

## Producten van meer leveranciers in één winkelwagen

Een winkelwagen kan producten van verschillende leveranciers bevatten, bijvoorbeeld merch van een Shopify-winkel en je eigen Printful-producten:

- **Landen.** Elke leverancier wordt op de achtergrond gevraagd naar welke landen van je winkel hij elk product verzendt (Printful: zijn lijst met landen en zijn verzendtarieven). Het afrekenen biedt alleen de landen aan waar *elk* product in de winkelwagen naartoe kan.
- **Het adres.** Voor de betaling wordt elke leverancier in de winkelwagen gevraagd naar het adres van de klant. Weigert er één (een land waar hij niet naartoe verzendt, een postcode die hij niet accepteert, een ontbrekende staat voor de VS, Canada of Australië), dan zegt het afrekenen welk product daar niet heen kan en waarom, en wordt er geen bestelling gemaakt. Een leverancier die op dat moment niet bereikbaar is, houdt de bestelling niet tegen.
- **Bestellingen.** Eén betaalde bestelling wordt één bestelling per leverancier, elk met alleen zijn eigen producten en hetzelfde verzendadres. De klant krijgt de verzendmail zodra elke leverancier verzonden heeft.

## Bestellingen

Als een bestelling betaald is, gaan de dropshipregels naar hun leverancier. Per leverancier kies je hoe:

| Manier | Wat er gebeurt |
|---|---|
| **Handmatig** | De bestelling staat alleen onder Dropshipping; je bestelt hem zelf bij de leverancier. |
| **Concept** | De bestelling wordt bij de leverancier gemaakt, onbetaald of in de wacht; jij controleert en **bevestigt** hem. |
| **Automatisch** | De bestelling wordt geplaatst en betaald van je tegoed bij de leverancier. |

Track & trace-codes van de leverancier komen terug op de bestelling, en de klant krijgt ze. Je krijgt een melding als een bestelling jou nodig heeft.
