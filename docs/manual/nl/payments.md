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
| **Kraken (crypto)** | Crypto vanuit elke wallet, ook MetaMask en andere browserwallets; Kraken verkoopt het en maakt euro’s over naar je bankrekening. Zie [Crypto (Kraken)](#crypto-kraken). |
| **Overboeking** | De klant krijgt je IBAN en een kenmerk op de bestelpagina en per e-mail; jij kiest *Markeren als betaald* als het geld binnen is. |

Elke provider heeft eigen **test**- en **live**-gegevens (Kraken heeft geen testgegevens: in testmodus worden de betalingen nagebootst) en een knop **Testen** die ze controleert. Sleutels worden versleuteld bewaard en nooit meer volledig getoond. Begin in testmodus, plaats zelf een bestelling, en schakel naar live als het werkt.

## Crypto (Kraken)

Met **Kraken (crypto)** betalen klanten in crypto en krijg jij euro’s op je bankrekening. Je hebt alleen een Kraken-account nodig; de CMS doet de rest via de API van Kraken.

**Waarmee klanten kunnen betalen:** Bitcoin, Ether, Litecoin, Dogecoin, Solana, USDC en Tether (elk via Solana of Tron en via Ethereum), en Pepecoin. Munten die een tag of memo bij een storting nodig hebben (zoals XRP) doen bewust niet mee: een storting zonder gaat verloren. Elke munt is een eigen betaalmethode, dus je zet munten los aan of uit; met de eerste methode, *Crypto*, kiest de klant de munt op de bestelpagina.

**Zo gaat een betaling:**

1. Bij de kassa controleert de CMS of Kraken online is, de stortingen van de munt open zijn en de euromarkt marktorders aanneemt. Zo niet, dan wordt de munt niet aangeboden.
2. De klant ziet de munt, het **netwerk**, het precieze **bedrag** en een **stortingsadres** van jouw Kraken-account. De prijs geldt 30 minuten; daarna haalt één klik een nieuwe prijs op. Een betaling die later binnenkomt, wordt toch verwerkt.
3. Klanten kopiëren het bedrag en het adres, openen de betaling in hun wallet-app (Bitcoin, Litecoin, Dogecoin, Solana, Ethereum) of betalen met één knop vanuit een **browserwallet** zoals MetaMask, Rabby of Coinbase Wallet (Ether, USDC en Tether via Ethereum). De wallet wordt eerst op Ethereum mainnet gezet.
4. Zodra Kraken de storting heeft bijgeschreven, **verkoopt** de CMS die met een marktorder **voor euro’s** (alleen terwijl de markt open is) en **neemt de euro’s via SEPA op** naar je bankrekening.
5. Pas als die opname zonder fout is verstuurd, telt de bestelling als **betaald**: dan gaat de bevestiging uit en wordt de bestelling verwerkt zoals elke andere.

**Wat de klant betaalt:** het orderbedrag, plus een **toeslag** (standaard 10%, die stel je zelf in) plus alle kosten van Kraken: de handelskosten, de kosten van de SEPA-opname en eventuele stortingskosten. Waar nodig wordt het bedrag verhoogd tot het minimum van Kraken voor een storting, een order en een opname. De bestelpagina toont de opbouw. De netwerkkosten betaalt de klant in zijn eigen wallet.

**Als er iets niet klopt:** stuurt een klant te weinig, dan vraagt de bestelpagina om de rest en krijg je een melding. Mislukt de opname, dan wordt er niets verstuurd, blijft het geld bij Kraken, probeert de CMS het opnieuw (drie keer, een uur na elkaar) en krijg je een melding.

**Instellen:**

1. Maak in Kraken een API-sleutel (Settings → API) met: *Query Funds*, *Deposit Funds*, *Create & Modify Orders*, *Query Open Orders & Trades*, *Query Closed Orders & Trades* en *Withdraw Funds*.
2. Sla je bankrekening in Kraken op onder een naam (Funding → Withdraw → EUR → SEPA). Die naam is de **opnamesleutel**.
3. Vul in **Winkel → Betalingen → Kraken (crypto)** de API-sleutel, de privésleutel en de opnamesleutel in, stel de toeslag in en kies **Testen**: dat controleert de sleutel en de opnamesleutel zonder geld te verplaatsen.

In **testmodus** heb je geen sleutel nodig: koersen en marktstatus zijn de echte van Kraken, maar stortingen, verkopen en opnames worden nagebootst. De bestelpagina heeft een knop *De betaling nabootsen*.

> **Let op:** Met de API-sleutel kan gehandeld en opgenomen worden. Hij wordt versleuteld bewaard en alleen voor de stappen hierboven gebruikt, en opnames gaan alleen naar de bankrekening die je in Kraken hebt opgeslagen. Cryptobetalingen kun je niet vanuit de CMS via Kraken terugbetalen: stuur de crypto terug vanuit Kraken, of maak euro’s over naar de klant en leg de terugbetaling met de hand vast.

## Betaalmethoden en kosten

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
