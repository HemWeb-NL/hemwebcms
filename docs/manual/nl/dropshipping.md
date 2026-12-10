# Dropshipping

Met dropshipping verkoop je producten van een leverancier, en de leverancier stuurt de bestelling naar je klant. **Dropshipping** in het menu koppelt je leveranciers: **CJdropshipping**, **BigBuy**, **Printful**, **Printify**, **AliExpress** en elke **Shopify**-winkel waarvan je de producten mag doorverkopen.

## Een leverancier koppelen

Vul onder **Dropshipping → Instellingen** de API-sleutel van de leverancier in (versleuteld bewaard) en kies **Testen**. Hier stel je ook in hoe prijzen gemaakt worden: de opslag op de inkoopprijs, een minimale winst, btw en afronding (bijvoorbeeld op ,95).

## Producten importeren

Zoek in de catalogus van een leverancier, op woord of categorie, en open een product om de varianten, inkoopprijs en foto’s te zien. **Importeren** zet het in je winkel:

- elke variant wordt een product van je winkel;
- de foto’s gaan naar je mediabibliotheek;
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

## Bestellingen

Als een bestelling betaald is, gaan de dropshipregels naar hun leverancier. Per leverancier kies je hoe:

| Manier | Wat er gebeurt |
|---|---|
| **Handmatig** | De bestelling staat alleen onder Dropshipping; je bestelt hem zelf bij de leverancier. |
| **Concept** | De bestelling wordt bij de leverancier gemaakt, onbetaald of in de wacht; jij controleert en **bevestigt** hem. |
| **Automatisch** | De bestelling wordt geplaatst en betaald van je tegoed bij de leverancier. |

Track & trace-codes van de leverancier komen terug op de bestelling, en de klant krijgt ze. Je krijgt een melding als een bestelling jou nodig heeft.
