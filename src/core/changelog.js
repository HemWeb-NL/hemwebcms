'use strict';
/*
 * What changed in each version of HemWeb CMS, in words for the people who run a site (not the commit log). The blog
 * module's post on a CMS update (modules/blog, "Updates") lists the lines of every version since the site's last one;
 * a version without lines here falls back to the descriptions of its migrations.
 *
 * For a new release: add its version at the top, a few short lines in English and Dutch.
 */
const CHANGELOG = {
  '1.16.0': {
    en: [
      'Help in the admin: a complete manual in English and Dutch, with search, for everyone who works with the site; the same manual is online at hemweb.nl/docs.',
      'The API reference: every route of the admin API, what it does, the permission it needs and its fields, in English and Dutch, with examples, also as OpenAPI 3.1 to load into other tools. Routes of the site’s own modules are in it too.',
      'API keys: other programs can use the API with a key (Help → API keys). A key acts as the user who made it, can be read-only, can expire and can be revoked at any time; keys can’t sign in, change passwords or make other keys.',
      'Guides for developers: build your own app on the XMS (a complete table reservation module with a form, an admin screen, the API, the calendar, notifications, settings and tests) and make your own theme, with working example code in docs/examples that is tested with every version.',
      'Checkout: every payment method on its own (iDEAL, credit card, Bancontact, …, crypto), with its provider page’s fees, falling back to that page when the provider account refuses a method; a switch for one choice per provider. Prices in any currency: “Also show prices in: *” gives visitors a currency menu with euros, dollars and every coin, and the block Crypto converter. The crypto method has its own icon in the admin.',
      'Crypto payments wait for the network: a payment sent just before the time limit is still waited for as long as its coin’s network can take (Bitcoin and Pepecoin an hour, Litecoin half an hour, Ethereum a quarter); the customer sees it is still being watched for. Dropshipping from a Shopify store: an invoice still unpaid after 6 hours is sent again, with a notification, every 6 hours for 3 days; once paid, the order is confirmed by itself.',
      'Email designs: a line colour for tables and a panel colour of their own, so a design can be dark (a site’s house style); a dark design is marked dark so mail apps don’t recolour it.',
      'Dropshipping: “Orders paid in crypto: order at the supplier only once the money is paid out to your bank” (Dropshipping → Settings). When the supplier ships, the shop order is marked shipped and the customer gets the site’s own shipping mail with the tracking.',
      'Shop: the cart and the checkout follow the visitor’s currency (a coin too, for example PEP on pepecoin.be), the coin of that currency is preselected when paying in crypto, and the cart shows the ways to pay (each method, and the logos of the coins).',
      'Signing in from a new device: a password sign-in to the admin from a browser that was not used for that account before only completes through the button in an e-mail (with the device, IP address, place and time, and a ‘This wasn’t me’ link that blocks it). Known devices sign in as before; Users → Devices shows them, with Forget. On by default; off while no SMTP server is set up.',
      'The captcha on the admin’s sign-in (Turnstile or reCAPTCHA) now sits above the Sign in button; a form can choose where the widget goes with a data-captcha-slot element.',
      'Sign-in providers per website: under Admin → Sign-in providers choose which of Google, Microsoft and Apple each sign-in offers (this admin, the shop’s customer accounts and websites such as hemweb.nl and TheorieDelft), and in which order; keys stay under Login providers. Sites sign in through the XMS, and redirect addresses already registered for a site’s own app keep working.',
      'Shop: the checkout can offer every country in the world. Shop settings → We deliver to has a country picker (search, whole parts of the world, the European Union, select all / none, your own country first); the countries setting also takes * for every country. Every country has its own address form, and other forms on a site can use the same formats through /shop-assets/address.js, /shop-api/countries and /shop-api/address-formats.',
      'Site modules can take payments through the shop’s checkout (TheorieDelft): every payment method under Shop → Payments, straight to the provider when there is one, otherwise the customer chooses on the order page; such orders show in Orders and Finance and can be refunded. New setting: shop without storefront (no products, cart or accounts; payments keep working).',
      'Shop and site browser files carry a version in their address, so an update reaches visitors at once instead of after their browser cache runs out.',
      'Address fields in any form: /shop-assets/address.js takes a site’s own list of countries (data-formats-url), keeps fields the server drew for the chosen country, skips hidden parts of a form, and has problem(), fill() and set(address) for forms that send themselves.',
      'Live chat: Google reCAPTCHA’s badge moves above the chat button instead of hiding behind it.',
      'Shop: the cart and checkout show their prices again (“[object Promise]” and “Failed to fetch” since the prices in the visitor’s currency).',
      'Crypto checkout: before ordering, the summary shows what paying in the chosen coin costs (the surcharge and the fees) and the amount in the coin (/shop-api/crypto-quote).',
      'Products block: “Per category at first” shows every category under its own heading with its first products and a link to all of them, until a visitor searches or picks a category.',
      'Checkout: with the address lookup on, a Dutch address starts with postal code and house number; street and city are filled in from them.',
      'Checkout: the country list offers only the countries every product in the cart can be shipped to; for dropshipped products the supplier is asked per country in the background (Shopify: its own shipping rates) and the chosen country at once (/shop-api/ship-countries).',
      'Checkout: the pay button in the coin when paying in crypto (else in the visitor’s currency), the VAT line in one piece, and “Continue shopping” to the site’s shop page.',
      'Crypto payment page: in test mode too the QR code and the “Open in your wallet app” link, as a preview (a test address is not real, so a wallet refuses it).',
      'Products block: a category or a search has a title of its own (“Hats · Shop”), so search engines and the crawler see separate pages.',
      'Prices in another currency: with another currency chosen the euro amounts are left out, also in the checkout.',
      'Prices in a coin: on a site with its own currency menu the shop’s coin is the starting currency until a visitor chooses another.',
      'Shop: the “added to your cart” message shows on themes that fade messages in (it stayed invisible there), one at a time.',
      'Site languages: a site can now have 19 languages (also Portuguese, Italian, Polish, Turkish, Russian, Ukrainian, Arabic, Hindi, Indonesian, Vietnamese, Thai, Japanese, Korean and Chinese); themes get dir() for Arabic, which is written right to left;',
      'Dropshipping from a Shopify store without its owner\'s token: "Order at <store>" opens the store\'s checkout filled in with the customer\'s address, so you only pay (Shop Pay); then fill in the store\'s order number, and later the tracking, which ships the order and mails the customer; a notification for every order to place this way;',
      'Prices in another currency: back in euros after another currency, the shop showed the price of that other currency (a dollar or PEP price taken for the euro text); on a site with its own currency menu a euro price no longer has its worth in the coin beside it;',
      'Order page: every amount in the visitor\'s currency (each line, shipping, VAT and "What you pay"), not only the total; in the coin being paid at that payment\'s own price, so the lines add up to the amount to send, and its total without the euro price beside it;',
      'The cart\'s "Pay with" coins as on hemweb.nl\'s footer: the first eight stacked, then "+N"; hovering or focusing the row shows every coin;',
      'Prices in any currency: /shop-api/coin-rates also gives the ECB\'s euro rates (about 30 currencies, every major and its crosses), and a site\'s currency menu can show the shop\'s prices in pounds, yen, francs and the others;',
      'Custom modules: writing or removing one also works when the data folder is on another disk than the site (on Ubuntu 26.04 the tests failed with EXDEV and blocked publishing);',
      'Mail server on Ubuntu 26.04: Dovecot 2.4 gets its own, new configuration (the setup stopped when it restarted Dovecot); Ubuntu 24.04 keeps Dovecot 2.3\'s, and a service that does not start shows its log;',
      'Crypto payments: the customer can pick and search the coin at checkout; every coin with its euro price for a site’s currency menu and converter (/shop-api/coin-rates), and the shop’s prices follow the currency a visitor picks there.',
      'Crypto payments: the order counts as paid as soon as the crypto is in at Kraken (the sale and the payout follow by themselves; the owner is told when one fails), and the surcharge is 2.5% by default.',
      'Dropshipping: before an order is paid, each supplier is asked whether it can ship to the address (a Shopify store: its countries and its own shipping rates for the address); the customer sees why when it cannot.',
      'Crypto payments: a QR code of the payment for wallet apps, and the network fee the customer’s wallet adds, estimated from the network’s current fees.',
      'Prices in a coin: with Shop → Payments → Kraken → “Also show prices in” (for example PEP), every price on the site also shows its worth in that coin at today’s rate, and visitors can switch the site to prices in the coin.',
      'Dropshipping from any Shopify store (with the owner’s permission): its products are imported with its prices plus your margin and VAT, new products come in by themselves and products it stops selling are hidden; orders go to the store as a draft order with the customer’s address (with the owner’s Admin API token) or are listed with a cart link to order by hand.',
      'Paying in crypto through Kraken (Shop → Payments → Kraken): customers pay with any coin Kraken trades, from any wallet, also with one button from MetaMask and other browser wallets, in clear steps with the time left to pay; coins without a euro market are converted through a second one. You choose the coins (from Kraken’s list, with search) and where the money goes: by SEPA to your bank account, kept as euros or coins at Kraken, or to your own wallet; the order counts as paid once that is done. A surcharge (10% by default), every fee, the price difference of selling and every minimum are in the amount. Customers never see the name Kraken. In test mode everything is simulated.',
    ],
    nl: [
      'Help in het beheer: een complete handleiding in het Nederlands en Engels, met zoeken, voor iedereen die met de site werkt; dezelfde handleiding staat online op hemweb.nl/docs.',
      'De API-referentie: elke route van de beheer-API, wat hij doet, welk recht hij nodig heeft en zijn velden, in het Nederlands en Engels, met voorbeelden, ook als OpenAPI 3.1 om in andere tools te laden. Routes van de eigen modules van de site staan er ook in.',
      'API-sleutels: andere programma’s kunnen de API gebruiken met een sleutel (Help → API-sleutels). Een sleutel werkt als de gebruiker die hem maakte, kan alleen-lezen zijn, kan verlopen en kan op elk moment ingetrokken worden; sleutels kunnen niet inloggen, geen wachtwoorden wijzigen en geen andere sleutels maken.',
      'Handleidingen voor ontwikkelaars: bouw je eigen app op de XMS (een complete module voor tafelreserveringen met een formulier, een beheerscherm, de API, de agenda, meldingen, instellingen en tests) en maak je eigen thema, met werkende voorbeeldcode in docs/examples die met elke versie getest wordt.',
      'Afrekenen: elke betaalmethode los (iDEAL, creditcard, Bancontact, …, crypto), met de kosten van de pagina van de provider, en die pagina als het account van de provider een methode weigert; een schakelaar voor één keuze per provider. Prijzen in elke valuta: “Prijzen ook tonen in: *” geeft bezoekers een valutamenu met euro’s, dollars en elke munt, en het blok Crypto-omrekenaar. De cryptomethode heeft een eigen icoon in het beheer.',
      'Crypto-betalingen wachten op het netwerk: een betaling die vlak voor de tijdslimiet is verstuurd, wordt nog zo lang afgewacht als het netwerk van de munt nodig kan hebben (Bitcoin en Pepecoin een uur, Litecoin een half uur, Ethereum een kwartier); de klant ziet dat er nog op gelet wordt. Dropshipping uit een Shopify-winkel: een factuur die na 6 uur nog niet betaald is, gaat opnieuw uit, met een melding, elke 6 uur gedurende 3 dagen; zodra hij betaald is, wordt de bestelling vanzelf bevestigd.',
      'E-mailontwerpen: een eigen lijnkleur voor tabellen en een eigen paneelkleur, zodat een ontwerp donker kan zijn (de huisstijl van een site); een donker ontwerp wordt als donker gemarkeerd zodat mail-apps het niet omkleuren.',
      'Dropshipping: “Bestellingen betaald met crypto: pas bij de leverancier bestellen als het geld naar je bank is uitbetaald” (Dropshipping → Instellingen). Verstuurt de leverancier, dan staat de bestelling op verzonden en krijgt de klant de eigen verzendmail van de site met de track & trace.',
      'Winkel: de winkelwagen en de kassa volgen de valuta van de bezoeker (ook een munt, bijvoorbeeld PEP op pepecoin.be), de munt van die valuta staat al gekozen bij betalen met crypto, en de winkelwagen toont de manieren om te betalen (elke methode, en de logo’s van de munten).',
      'Inloggen vanaf een nieuw apparaat: inloggen met een wachtwoord in het beheer vanaf een browser die nog niet voor dat account is gebruikt, gaat alleen verder via de knop in een e-mail (met het apparaat, IP-adres, plaats en tijd, en een link ‘Dit was ik niet’ die het blokkeert). Bekende apparaten loggen in zoals altijd; Gebruikers → Apparaten toont ze, met Vergeten. Standaard aan; uit zolang er geen SMTP-server is ingesteld.',
      'De captcha bij het inloggen in het beheer (Turnstile of reCAPTCHA) staat nu boven de knop Inloggen; een formulier kan met een element data-captcha-slot kiezen waar het vakje komt.',
      'Inlogmethoden per website: kies onder Beheer → Inlogmethoden per site welke van Google, Microsoft en Apple elke inlog aanbiedt (deze beheeromgeving, de klantaccounts van de webshop en websites zoals hemweb.nl en TheorieDelft), en in welke volgorde; de sleutels blijven onder Inlogproviders. Sites loggen in via de XMS, en redirect-adressen die al voor de eigen app van een site geregistreerd zijn blijven werken.',
      'Winkel: de kassa kan alle landen ter wereld aanbieden. Winkelinstellingen → We bezorgen in heeft een landenkiezer (zoeken, hele werelddelen, de Europese Unie, alles / niets selecteren, je eigen land bovenaan); de instelling voor landen neemt ook * voor alle landen. Elk land heeft een eigen adresformulier, en andere formulieren op een site kunnen dezelfde indelingen gebruiken via /shop-assets/address.js, /shop-api/countries en /shop-api/address-formats.',
      'Sitemodules kunnen betalen via de kassa van de shop (TheorieDelft): alle betaalmethoden bij Shop → Betalingen, direct naar de betaaldienst als er één is, anders kiest de klant op de bestelpagina; zulke bestellingen staan bij Bestellingen en Financiën en kunnen worden terugbetaald. Nieuwe instelling: shop zonder winkel (geen producten, winkelwagen of accounts; betalen blijft werken).',
      'Browserbestanden van de winkel en de site hebben een versie in hun adres, zodat een update bezoekers meteen bereikt in plaats van pas als hun browsercache verloopt.',
      'Adresvelden in elk formulier: /shop-assets/address.js neemt een eigen landenlijst van de site (data-formats-url), laat velden staan die de server voor het gekozen land tekende, slaat verborgen delen van een formulier over en heeft problem(), fill() en set(adres) voor formulieren die zichzelf versturen.',
      'Livechat: het badge van Google reCAPTCHA staat boven de chatknop in plaats van erachter.',
      'Winkel: winkelwagen en afrekenen tonen hun prijzen weer (“[object Promise]” en “Failed to fetch” sinds de prijzen in de valuta van de bezoeker).',
      'Afrekenen met crypto: vóór het bestellen toont het overzicht wat betalen met de gekozen munt kost (de toeslag en de kosten) en het bedrag in de munt (/shop-api/crypto-quote).',
      'Blok Producten: “Eerst per categorie” toont elke categorie onder een eigen kop met de eerste producten en een link naar ze allemaal, tot een bezoeker zoekt of een categorie kiest.',
      'Afrekenen: met het adres opzoeken aan begint een Nederlands adres met postcode en huisnummer; straat en plaats worden daaruit ingevuld.',
      'Afrekenen: de landenlijst toont alleen de landen waar elk product in de winkelwagen heen kan; voor dropshipping wordt de leverancier per land op de achtergrond gevraagd (Shopify: zijn eigen verzendtarieven) en het gekozen land meteen (/shop-api/ship-countries).',
      'Afrekenen: de betaalknop in de munt bij betalen met crypto (anders in de valuta van de bezoeker), de btw-regel in één stuk, en “Verder winkelen” naar de winkelpagina van de site.',
      'Pagina voor betalen met crypto: ook in testmodus de QR-code en de link “Openen in je wallet-app”, als voorbeeld (een testadres is niet echt, dus een wallet weigert het).',
      'Blok Producten: een categorie of zoekopdracht heeft een eigen titel (“Petten · Winkel”), zodat zoekmachines en de crawler losse pagina’s zien.',
      'Prijzen in een andere valuta: met een andere valuta gekozen staan de bedragen in euro er niet meer bij, ook bij het afrekenen.',
      'Prijzen in een munt: op een site met een eigen valutamenu is de munt van de winkel de beginvaluta tot een bezoeker een andere kiest.',
      'Winkel: de melding “toegevoegd aan je winkelwagen” verschijnt ook in thema’s die meldingen laten invagen (daar bleef ze onzichtbaar), één tegelijk.',
      'Talen van de site: een site kan nu 19 talen hebben (ook Portugees, Italiaans, Pools, Turks, Russisch, Oekraïens, Arabisch, Hindi, Indonesisch, Vietnamees, Thai, Japans, Koreaans en Chinees); thema’s krijgen dir() voor Arabisch, dat van rechts naar links wordt geschreven;',
      'Dropshipping uit een Shopify-winkel zonder token van de eigenaar: "Order at <winkel>" opent de kassa van die winkel met het adres van de klant al ingevuld, zodat je alleen betaalt (Shop Pay); daarna vul je het bestelnummer van de winkel in en later de tracking, waarmee de bestelling verzonden is en de klant een mail krijgt; een melding voor elke bestelling die zo geplaatst moet worden;',
      'Prijzen in een andere valuta: terug in euro’s na een andere valuta toonde de winkel de prijs in die andere valuta (een dollar- of PEP-prijs aangezien voor de eurotekst); op een site met een eigen valutamenu staat naast een europrijs niet meer de waarde in de munt;',
      'Bestelpagina: elk bedrag in de valuta van de bezoeker (elke regel, verzending, btw en "Wat je betaalt"), niet alleen het totaal; in de munt waarmee betaald wordt tegen de koers van die betaling, zodat de regels optellen tot het bedrag om te sturen, en het totaal zonder de europrijs ernaast;',
      'De munten bij "Betalen met" in de winkelwagen zoals in de footer van hemweb.nl: de eerste acht over elkaar, dan "+N"; met de muis erop of met de focus erop staan alle munten er;',
      'Prijzen in elke valuta: /shop-api/coin-rates geeft ook de eurokoersen van de ECB (ongeveer 30 valuta, alle grote en hun kruiskoersen), en het valutamenu van een site kan de prijzen van de winkel tonen in ponden, yen, franken en de rest;',
      'Eigen modules: schrijven en verwijderen werkt ook als de datamap op een andere schijf staat dan de site (op Ubuntu 26.04 mislukten de tests met EXDEV en blokkeerden ze het publiceren);',
      'Mailserver op Ubuntu 26.04: Dovecot 2.4 krijgt een eigen, nieuwe configuratie (de installatie stopte bij het herstarten van Dovecot); Ubuntu 24.04 houdt die van Dovecot 2.3, en een dienst die niet start laat zijn log zien;',
      'Betalen met crypto: de klant kan de munt kiezen en zoeken bij het afrekenen; elke munt met zijn europrijs voor het valutamenu en de omrekenaar van een site (/shop-api/coin-rates), en de prijzen van de winkel volgen de valuta die een bezoeker daar kiest.',
      'Betalen met crypto: de bestelling telt als betaald zodra de crypto binnen is bij Kraken (de verkoop en de uitbetaling volgen vanzelf; de eigenaar krijgt een melding als een van beide mislukt), en de toeslag is standaard 2,5%.',
      'Dropshipping: voordat een bestelling betaald wordt, wordt elke leverancier gevraagd of hij naar het adres kan verzenden (een Shopify-winkel: zijn landen en zijn eigen verzendtarieven voor het adres); de klant ziet waarom als het niet kan.',
      'Betalen met crypto: een QR-code van de betaling voor wallet-apps, en de netwerkkosten die de wallet van de klant erbij rekent, geschat uit de actuele kosten van het netwerk.',
      'Prijzen in een munt: met Winkel → Betalingen → Kraken → “Prijzen ook tonen in” (bijvoorbeeld PEP) toont elke prijs op de site ook wat hij waard is in die munt tegen de koers van vandaag, en kunnen bezoekers de site overschakelen naar prijzen in de munt.',
      'Dropshipping vanuit elke Shopify-winkel (met toestemming van de eigenaar): de producten worden geïmporteerd met hun prijs plus jouw marge en btw, nieuwe producten komen er vanzelf bij en producten die de winkel niet meer verkoopt worden verborgen; bestellingen gaan als conceptbestelling met het adres van de klant naar de winkel (met het Admin API-token van de eigenaar) of staan klaar met een winkelwagenlink om met de hand te bestellen.',
      'Betalen met crypto via Kraken (Winkel → Betalingen → Kraken): klanten betalen met elke munt die Kraken verhandelt, vanuit elke wallet, ook met één knop vanuit MetaMask en andere browserwallets, in duidelijke stappen met de tijd die nog over is; munten zonder euromarkt worden via een tweede markt omgewisseld. Jij kiest de munten (uit de lijst van Kraken, met zoeken) en waar het geld naartoe gaat: via SEPA naar je bankrekening, als euro’s of munten bij Kraken, of naar je eigen wallet; de bestelling telt als betaald zodra dat gedaan is. Een toeslag (standaard 10%), alle kosten, het koersverschil bij de verkoop en elk minimum zitten in het bedrag. Klanten zien de naam Kraken nooit. In testmodus wordt alles nagebootst.',
    ],
  },
  '1.15.1': {
    en: [
      'Calendar: other parts of the site can be planned from the calendar. Drag a time or click a day and choose what to plan: an event, or for example a course with its own form; it opens over the calendar, and the calendar shows it as soon as it is saved.',
      'Their events open their own page over the calendar too (bookings, attendance), and their buttons (for example planning a whole year) are above the calendar.',
      'A site’s own module can put the calendar in its part of the menu.',
    ],
    nl: [
      'Agenda: andere delen van de site plan je nu vanuit de agenda. Sleep een tijd of klik op een dag en kies wat je wilt plannen: een afspraak, of bijvoorbeeld een cursus met zijn eigen formulier; dat opent over de agenda, en de agenda laat het zien zodra het is opgeslagen.',
      'Hun afspraken openen hun eigen pagina ook over de agenda (aanmeldingen, aanwezigheid), en hun knoppen (bijvoorbeeld een heel jaar inplannen) staan boven de agenda.',
      'De eigen module van een site kan de agenda in zijn deel van het menu zetten.',
    ],
  },
  '1.15.0': {
    en: [
      'Calendar: an agenda for the whole team, with month, week, day and agenda views. Plan by dragging, move and resize events, repeat them, and invite colleagues or anyone by email; guests answer yes, maybe or no.',
      'The opening hours are shown behind the agenda, with holidays and other exceptions.',
      'Share calendars with colleagues or roles, to see or to change; private events show as “Busy”. Reminders arrive as a notification, an email or both.',
      'Sync with your phone and computer: two-way with CalDAV (iPhone, Mac, Android with DAVx⁵, Thunderbird) using app passwords, private subscription addresses for Google Calendar and Outlook, subscribing to other calendars by address, and .ics import and export.',
      'Other parts of a site can keep their own calendar in it (a school’s lessons, a project’s planning); moving an event there is passed on to them.',
    ],
    nl: [
      'Agenda: een agenda voor het hele team, met maand-, week-, dag- en agendaweergave. Plan door te slepen, verplaats en verleng afspraken, laat ze herhalen en nodig collega’s of wie dan ook per e-mail uit; gasten antwoorden met ja, misschien of nee.',
      'De openingstijden staan achter de agenda, met feestdagen en andere uitzonderingen.',
      'Deel agenda’s met collega’s of rollen, om te zien of te wijzigen; privéafspraken zie je als ‘Bezet’. Herinneringen komen als melding, e-mail of allebei.',
      'Synchroniseren met je telefoon en computer: in twee richtingen met CalDAV (iPhone, Mac, Android met DAVx⁵, Thunderbird) met app-wachtwoorden, privé-abonnementsadressen voor Google Agenda en Outlook, abonneren op andere agenda’s via een adres, en importeren en exporteren als .ics.',
      'Andere delen van een site kunnen er hun eigen agenda in bijhouden (de lessen van een school, de planning van een project); een afspraak die je daar verplaatst, wordt aan hen doorgegeven.',
    ],
  },
  '1.14.0': {
    en: [
      'Install with Docker: an install script sets up the CMS and its own mail server with Docker on any Linux server (amd64 and arm64), with --update, --status and --uninstall.',
      'Copies installed with the Windows or Ubuntu installer, or with Docker, now get their updates through that installer.',
      'Analytics: a world map of where your visitors are, on the Analytics page and the dashboard. It uses the browser’s time zone, never the IP address.',
      'Protection against quantum computers: HTTPS, mail and code updates use post-quantum key exchange where the server supports it, and the security report shows where your site stands.',
      'Live chat: you only show as online for visitors after switching it on yourself, the chat can be set to answer with the AI only, and answers can use your site’s own data, pictures and buttons.',
      'A site that was installed before its code repository existed can be linked to it later, and the AI assistant is available even when the setup wizard was left open.',
      'The built-in theme no longer shows a link to the admin in the site menu; signing in stays at /admin.',
    ],
    nl: [
      'Installeren met Docker: een installatiescript zet de CMS en een eigen mailserver met Docker op elke Linux-server (amd64 en arm64), met --update, --status en --uninstall.',
      'Installaties met de installer voor Windows of Ubuntu, of met Docker, krijgen hun updates nu via die installer.',
      'Statistieken: een wereldkaart van waar je bezoekers zijn, op de pagina Statistieken en het dashboard. Op basis van de tijdzone van de browser, nooit het IP-adres.',
      'Bescherming tegen quantumcomputers: HTTPS, mail en code-updates gebruiken een post-quantum sleuteluitwisseling waar de server dat ondersteunt, en het beveiligingsrapport laat zien hoe je site ervoor staat.',
      'Livechat: je staat pas online voor bezoekers als je dat zelf aanzet, de chat kan alleen met AI antwoorden, en antwoorden kunnen de gegevens, foto’s en knoppen van je eigen site gebruiken.',
      'Een site die geïnstalleerd werd voordat zijn code-repository bestond, kan daar later aan gekoppeld worden, en de AI-assistent is er ook als de installatiewizard open bleef staan.',
      'Het standaardthema toont geen link naar het beheer meer in het menu van de site; inloggen blijft via /admin.',
    ],
  },
  '1.13.1': {
    en: ['A tray icon for Windows and Ubuntu with the status, updates, logs and uninstall, and improvements to both installers.', 'Updating Node.js on Windows tries again when Windows Installer is busy or not running.'],
    nl: ['Een pictogram in het systeemvak voor Windows en Ubuntu met de status, updates, logboeken en verwijderen, en verbeteringen aan beide installers.', 'Node.js bijwerken op Windows probeert het opnieuw als Windows Installer bezig is of niet draait.'],
  },
};

/** The lines of one version in a language (English when that language has none), or []. */
function notes(version, lang = 'en') {
  const v = CHANGELOG[version];
  if (!v) return [];
  return (v[lang] && v[lang].length ? v[lang] : v.en) || [];
}

module.exports = { CHANGELOG, notes, versions: () => Object.keys(CHANGELOG) };
