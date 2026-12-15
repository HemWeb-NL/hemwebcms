# Betalingen

Onder **Winkel → Betalingen** koppel je betaalproviders en kies je welke betaalmethoden klanten zien.

## Betaalproviders

| Provider | Wat het biedt |
|---|---|
| **Mollie** | iDEAL, kaarten, Bancontact, Apple Pay, Klarna en meer. |
| **Stripe** | Kaarten, iDEAL, Apple Pay, Google Pay en meer (Stripe Checkout). |
| **PayPal** | PayPal zelf. |
| **Skrill** | Skrill Quick Checkout. |
| **Tikkie** (ABN AMRO) | Een betaalverzoek; de bestelpagina toont de Tikkie-link en volgt de status. |
| **Rabo Smart Pay** | De kassa van de Rabobank (voorheen OmniKassa). |
| **ING Checkout** | De kassa van ING, via Pay. |
| **Revolut Business** | De kassa van Revolut. |
| **bunq** | Een bunq.me-link per bestelling. |
| **Kraken (crypto)** | Elke munt die Kraken verhandelt, vanuit elke wallet, ook MetaMask en andere browserwallets; euro’s naar je bankrekening, of euro’s of munten aanhouden. Zie [Crypto (Kraken)](#crypto-kraken). |
| **Overboeking** | De klant krijgt je IBAN en een kenmerk op de bestelpagina en per e-mail; jij kiest *Markeren als betaald* als het geld binnen is. |

Elke provider heeft eigen **test**- en **live**-gegevens (Kraken heeft geen testgegevens: in testmodus worden de betalingen nagebootst) en een knop **Testen** die ze controleert. Sleutels worden versleuteld bewaard en nooit meer volledig getoond. Begin in testmodus, plaats zelf een bestelling, en schakel naar live als het werkt.

## Crypto (Kraken)

Met **Kraken (crypto)** betalen klanten in crypto. Het geld gaat waarheen jij kiest: euro’s op je bankrekening, euro’s of munten bij Kraken, of munten in je eigen wallet. Je hebt alleen een Kraken-account nodig; de CMS doet de rest via de API van Kraken. Klanten zien de naam Kraken nooit: ze zien crypto, de munt en het netwerk.

**Munten.** Je kiest de munten in **Winkel → Betalingen → Kraken (crypto) → Munten**. De ingebouwde lijst heeft Bitcoin, Ether, Litecoin, Dogecoin, Solana, USDC en Tether (elk via Solana of Tron en via Ethereum), en Pepecoin.
- **Munten toevoegen uit Kraken** toont elke munt die Kraken verhandelt, met een zoekveld.
- Een munt zonder euromarkt wordt in twee stappen omgewisseld, bijvoorbeeld ATOM → USDT → euro’s.
- Kies een munt en daarna het netwerk (de stortingsmethode van Kraken). De markt, de decimalen en het pictogram worden voor je ingevuld.
- Elke munt kun je uitzetten, verplaatsen, aanpassen (naam, pictogram, hoe klanten betalen, walletlink) of verwijderen.
- Elke munt is ook een betaalmethode onder **Betaalmethoden en kosten**. Met de eerste methode, *Crypto*, kiest de klant de munt op de bestelpagina.

**Elke munt, automatisch.** Zet *Ook elke andere munt aannemen die Kraken verhandelt* aan, dan kunnen klanten betalen met elke munt die Kraken verhandelt, zolang:
- de markt open is;
- de spread tussen de beste koop- en verkoopprijs klein is (standaard 1%);
- er genoeg per dag in gehandeld wordt (standaard € 100.000).

Deze munten komen na je eigen munten en klanten kunnen erin zoeken. Bij elke betaling controleert de CMS ook het orderboek van Kraken: kost het verkopen van het bedrag meer dan het grootste koersverschil dat je toestaat (standaard 2%), dan kan die munt voor die betaling niet. Het netwerk is het netwerk dat Kraken voor de munt geeft. Munten die een tag of memo nodig hebben, worden vanzelf geweigerd.

**Logo’s.** Elke munt toont zijn eigen logo. Logo’s worden geladen van hemweb.nl, en van de site zelf als dat niet lukt. Gangbare munten zitten bij de CMS. Voor elke andere munt wordt het logo één keer opgehaald uit de openbare muntenlijst van CoinGecko en daarna bewaard. Een munt die nergens een logo heeft, krijgt een badge met zijn symbool. Je kunt een eigen munt ook het https-adres van een logo geven.

**De munt kiezen bij het afrekenen.** Onder de cryptomethode kan de klant meteen de munt en het netwerk kiezen, met zoeken; de bestelpagina opent dan op die munt. Kiezen kan ook na het bestellen.

**Valuta voor een site.** `/shop-api/coin-rates` geeft elke munt van het afrekenen met zijn europrijs en de dollarkoers (de openbare prijzen van Kraken, hooguit een minuut oud). Een site met een eigen valutamenu (bijvoorbeeld pepecoin.be) gebruikt dat: kiest de bezoeker daar een valuta of munt, dan volgen de prijzen van de winkel. Het antwoordt alleen als iets wat het nodig heeft aan staat (een munt bij *Prijzen ook tonen in*, de omrekenaar of prijzen in andere valuta); anders wordt er niets opgehaald.

**QR-code en netwerkkosten.** Bij live betalingen staat er een QR-code: de betaallink met het bedrag (of het adres) voor een wallet-app op een telefoon. Het vak zegt ook ongeveer hoeveel netwerkkosten de wallet van de klant erbij rekent bij het versturen; die kosten gaan naar het netwerk, niet naar jou, en horen niet bij het bedrag dat de klant stuurt. Ze worden geschat uit de actuele kosten van het netwerk (Bitcoin en Litecoin: het tarief voor het komende halfuur; Ethereum en zijn tokens: de gasprijs) of de gebruikelijke kosten voor andere netwerken.

**Een valutamenu.** Vul in plaats daarvan `*` in: bezoekers krijgen rechtsonder een valutamenu met euro’s, dollars en elke munt van het afrekenen, met hun logo’s en zoeken, en elke prijs volgt hun keuze. Een site met een eigen valutamenu (zoals pepecoin.be) gebruikt dat.

**Een omrekenaar.** Het blok **Crypto-omrekenaar** (Winkel) rekent euro’s, dollars en elke munt van het afrekenen om tegen live koersen, gekozen uit lijsten met logo’s en zoeken.

**Prijzen in een munt.** Vul bij **Prijzen ook tonen in** een muntsymbool in, bijvoorbeeld `PEP`. Elke prijs op de site toont dan ook wat hij waard is in die munt (≈ 378.000 PEP), tegen de koers van Kraken van de laatste paar minuten; daarvoor is geen API-sleutel nodig. Met een klein schakelaartje linksonder kunnen bezoekers alle prijzen in de munt laten zien; de site onthoudt hun keuze. Bestellingen blijven in euro’s: bij het afrekenen ziet de klant het precieze bedrag in de munt waarmee hij betaalt.

> **Waarschuwing:** Laat munten weg die een tag of memo bij een storting nodig hebben (zoals XRP): een storting zonder gaat verloren.

**Waar het geld naartoe gaat:**

De bestelling telt als **betaald zodra de crypto binnen is bij Kraken**: de bevestiging gaat uit en de bestelling wordt verwerkt zoals elke andere. De verkoop en de uitbetaling volgen daarna vanzelf; mislukt een van beide, dan krijg je een melding.

**Tijd voor het netwerk.** Een betaling die vlak voor de tijdslimiet is verstuurd, kan nog onderweg zijn: de bestelling verloopt pas als het netwerk van de munt tijd heeft gehad om hem te bevestigen (Bitcoin, Bitcoin Cash en Pepecoin een uur, Litecoin, Dogecoin en de meeste andere een half uur, Ethereum een kwartier, Solana en Tron een paar minuten). Tot dan ziet de klant dat er nog op de betaling gelet wordt. Een late betaling die de bestelling nog dekt, maakt hem alsnog betaald (het adres wordt een week in de gaten gehouden). De verkoop en de uitbetaling wachten zo lang als Kraken nodig heeft voordat de munten verhandeld en de euro’s opgenomen kunnen worden (Pepecoin kan tot een uur duren); daar zit geen tijdslimiet op.

| Keuze | Wat er gebeurt | Klaar zodra |
|---|---|---|
| Naar je bankrekening | Verkocht voor euro’s en via SEPA overgemaakt naar de bankrekening die je in Kraken hebt opgeslagen (de opnamesleutel) | De overboeking zonder fout is verstuurd |
| Als euro’s bij Kraken | Verkocht voor euro’s | Verkocht |
| Als munten bij Kraken | Er wordt niets verkocht | De storting binnen is |
| Naar je eigen wallet | Gestuurd naar je wallet die je in Kraken hebt opgeslagen (een walletsleutel per munt) | Die opname is verstuurd |

**Zo gaat een betaling.** De klant ziet de stappen (munt kiezen, betalen, bevestiging, in behandeling, klaar) en hoeveel tijd er nog is om te betalen.
1. Munt kiezen. Een munt wordt alleen aangeboden zolang Kraken online is, de stortingen open zijn en, als hij verkocht wordt, de markten marktorders aannemen.
2. Betalen. De klant ziet het precieze bedrag, het netwerk en een stortingsadres van jouw Kraken-account, met kopieerknoppen, een link voor wallet-apps en een knop voor een **browserwallet** zoals MetaMask, Rabby of Coinbase Wallet (Ether en tokens via Ethereum).
3. Bevestiging. Het netwerk bevestigt de storting. Zodra die binnen is bij Kraken, is de bestelling betaald: de bevestiging gaat uit en de bestelling wordt verwerkt zoals elke andere.
4. In behandeling. De uitbetaling die je koos, wordt uitgevoerd.
5. Klaar.

**De tijdslimiet.** De klant betaalt binnen de **tijd om te betalen** (standaard 30 minuten). Is er dan niets binnen, dan verlopen de betaling en de bestelling. Een betaling die binnen een week toch nog binnenkomt, wordt verwerkt als die tegen de koers van dat moment de bestelling dekt; de bestelling wordt dan alsnog betaald.

**Wat de klant betaalt.** Het orderbedrag, plus een **toeslag** (standaard 2,5%, die stel je zelf in), plus alle kosten onderweg:
- de handelskosten, bij een munt die via een tweede markt gaat op beide markten;
- het koersverschil bij het verkopen van dat bedrag: de CMS leest het orderboek van Kraken, dus een groot bedrag of een dunne markt kost meer;
- de kosten van de uitbetaling;
- eventuele stortingskosten.

Waar nodig wordt het bedrag verhoogd tot elk minimum onderweg: storting, ordergrootte en orderwaarde, uitbetaling. De bestelpagina toont de opbouw. De netwerkkosten betaalt de klant in zijn eigen wallet.

**Als er iets niet klopt.** Stuurt een klant te weinig, dan wordt om de rest gevraagd en krijg je een melding. Een mislukte opname wordt drie keer opnieuw geprobeerd, een uur na elkaar; ondertussen wordt er niets verstuurd en krijg je een melding.

**Instellen:**
1. Maak in Kraken een API-sleutel (Settings → API) met *Query Funds*, *Deposit Funds*, *Create & Modify Orders*, *Query Open Orders & Trades*, *Query Closed Orders & Trades* en *Withdraw Funds*.
2. Sla in Kraken onder een naam op waar het geld naartoe gaat (Funding → Withdraw): je bankrekening (de opnamesleutel), of per munt je eigen wallet.
3. Vul in **Winkel → Betalingen → Kraken (crypto)** de API-sleutel, de privésleutel en de opnamesleutel in, stel de toeslag en de tijd om te betalen in, en kies de munten en waar het geld naartoe gaat.
4. Kies **Testen**. Dat controleert de sleutels, de opnamesleutels en welke munten open zijn, zonder geld te verplaatsen.

In **testmodus** heb je geen sleutel nodig: koersen, orderboeken en marktstatus zijn de echte van Kraken, maar stortingen, verkopen en opnames worden nagebootst. De bestelpagina heeft een knop *De betaling nabootsen*.

> **Let op:** Met de API-sleutel kan gehandeld en opgenomen worden. Hij wordt versleuteld bewaard en alleen voor de stappen hierboven gebruikt, en opnames gaan alleen naar wat je in Kraken hebt opgeslagen. Cryptobetalingen kun je niet vanuit de CMS terugbetalen: stuur de crypto terug vanuit Kraken, of maak euro’s over naar de klant en leg de terugbetaling met de hand vast.

## Prijzen in andere valuta

Onder **Winkelinstellingen → Prijzen in andere valuta** kunnen bezoekers de prijzen die ze zien omzetten naar een andere valuta. Standaard staat het uit; zolang het uit staat, haalt de winkel helemaal geen wisselkoersen of cryptoprijzen op.

- **Grote valuta:** Amerikaanse dollar, euro, pond, yen, Zwitserse frank en de Canadese, Australische en Nieuw-Zeelandse dollar zijn aangevinkt als je het aanzet. Elk paar daartussen is een kruiskoers: prijzen worden vanuit de valuta van de winkel via de euro omgerekend.
- **Meer valuta:** vink er een of meer aan van SEK, NOK, DKK, PLN, CZK, HUF, CNY, HKD, SGD, INR, KRW, MXN, BRL, ZAR, TRY en ILS.
- **Ook in crypto:** de munten van het afrekenen met crypto, met hun logo’s (betalen met crypto moet aan staan).

Bezoekers kiezen de valuta in een klein menu in de header van de site, naast de prijs op een productpagina en bij het afrekenen (of rechtsonder op een pagina zonder plek ervoor). Hun keuze wordt in hun browser bewaard. Elke prijs staat dan in die valuta, gemarkeerd als benadering (≈ £ 19,51); bij het afrekenen staat ook wat ze in de valuta van de winkel betalen, bijvoorbeeld *Je betaalt € 22,95 (in crypto bij het afrekenen)*. Bestellingen, totalen, btw en de betaling blijven in de valuta van de winkel: de andere valuta zijn alleen voor de weergave.

**Koersen.** Valuta gebruiken de dagelijkse referentiekoersen van de Europese Centrale Bank (openbaar, geen sleutel), munten de openbare prijzen van de beurs. Ze worden opgehaald zodra een bezoeker ze voor het eerst nodig heeft nadat je de functie hebt aangezet, daarna hooguit elke 6 uur (munten elke paar minuten). De laatste goede koersen worden in de database bewaard, dus ze zijn er ook na een herstart. De kaart laat zien wanneer de koersen zijn opgehaald; **Koersen nu vernieuwen** haalt ze meteen op.

**In code.** Een eigen module van een site kan het aanzetten met de winkelinstelling `display_currency`:

```js
db.setSetting('shop', { ...db.getSetting('shop', {}), display_currency: { enabled: true, fiat: ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'NZD'], crypto: true } });
```

Een thema toont het menu in de header met `${c.currencyPicker}` (leeg zolang de functie uit staat).

## Live prijzen

Prijzen in een andere valuta of munt volgen de koers live: zolang de pagina zichtbaar is, worden de koersen elke minuut opnieuw opgehaald (de server bewaart ze een minuut), en een prijs die veranderde licht even op. Prijzen in de eigen valuta van de winkel veranderen alleen als jij ze verandert.

**De eigen live prijs van een site.** Een site met een eigen live prijs (de PEP-prijs van pepecoin.be via zijn WebSocket) geeft die met een window-event aan de winkel; de winkel tekent de prijzen er dan mee:

```js
const ev = new CustomEvent('hw:rate', { cancelable: true, detail: {
  code: 'PEP',            // de valuta of munt
  eurPerUnit: 0.00031,    // euro's voor één eenheid
  usdPerUnit: 0.00034,    // dollars voor één eenheid (gebruikt als eurPerUnit ontbreekt)
  source: 'pepecoin.be',
  at: Date.now(),         // van wanneer de prijs is (ms)
} });
dispatchEvent(ev);
if (ev.defaultPrevented) { /* de winkel tekent de prijzen: laat ze aan de winkel over */ }
```

Stuur het één keer bij het laden en daarna bij elke nieuwe prijs; het script van de winkel laadt uitgesteld, dus stuur je laatste prijs ook nog eens bij het event `hw:rate-ready` dat het verstuurt zodra het luistert. Als de winkel prijzen in die valuta toont (zijn munt onder *Prijzen ook tonen in*, een eigen valutamenu van de site, of de munten van *Prijzen in andere valuta*), neemt hij de koers over, tekent elke prijs opnieuw en roept `preventDefault()` aan; de site schrijft die prijzen dan niet meer zelf. Een doorgegeven koers gaat twee minuten vóór de opgehaalde. Bedragen van een bestelling zelf (`data-fixed`, het precieze bedrag om in een munt te betalen) veranderen nooit. `window.HWPrices.refresh()` haalt de koersen nu op, `window.HWPrices.setRate('PEP', 0.00031)` doet wat het event doet.

## Betaalmethoden en kosten

Bij het afrekenen is elke betaalmethode een eigen keuze: iDEAL, creditcard, Bancontact, PayPal, bankoverschrijving, crypto enzovoort, welke provider hem ook afhandelt. De methoden van een provider nemen de instellingen van zijn eigen pagina over (kosten en orderbedragen) tot je een methode apart instelt. Methoden die de pagina van de provider nodig hebben (Apple Pay, Klarna) worden daar aangeboden. Weigert het account van een provider een methode, dan gaat de klant naar de pagina van de provider met alle methoden. Liever één keuze per provider? Zet **Elke betaalmethode los tonen** bovenaan Betaalmethoden en kosten uit.

Elke methode van elke provider zet je los aan of uit. Per methode stel je in:

- de **naam** die klanten bij de kassa zien, en de **volgorde** van de methoden;
- de **orderbedragen** waarvoor hij wordt aangeboden (een minimum en een maximum);
- de **commissie** van de provider: een vast bedrag en/of een percentage;
- wie die betaalt: **in de prijs** (alleen vastgelegd, voor je financieel overzicht) of **de klant** als betaalkosten bij de kassa.

Het scherm laat zien wat elke methode kost op een voorbeeldbestelling.

> **Waarschuwing:** Binnen de EU mag je klanten voor de meeste consumentenkaarten en SEPA-betalingen niets extra rekenen (het verbod op toeslagen uit PSD2). Het scherm waarschuwt als een instelling dat zou doen.

## Terugbetalingen

Vanuit een bestelling betaal je het hele bedrag of een deel terug, met een reden. Via de provider waar die dat toestaat (Mollie, Stripe, PayPal, Tikkie, Revolut, Skrill, ING Checkout en bunq), of met de hand vastgelegd als je het zelf hebt terugbetaald (overboeking, Rabo Smart Pay). Zie [Bestellingen en klanten](orders-and-customers.md#terugbetalingen).

## Financiën

**Winkel → Financiën** toont omzet, betaalkosten die klanten betaalden, terugbetalingen, commissie en netto-omzet over een periode (deze maand, vorige maand, een kwartaal, een jaar of eigen datums; live, test of allebei), per betaalmethode, per dag of maand en per bestelling, met een export naar CSV voor je boekhouding.
