# Beveiliging

HemWeb XMS is gebouwd om standaard veilig te zijn. Dit hoofdstuk legt uit wat hij voor je doet en wat je zelf kunt instellen.

## Wachtwoorden en sessies

- Wachtwoorden worden in de browser gehasht voordat ze verstuurd worden (PBKDF2), en nog een keer op de server met een geheime pepper, een salt per gebruiker en scrypt. De server ontvangt of bewaart nooit een wachtwoord zelf.
- Een sessie is een willekeurig token in een cookie dat scripts niet kunnen lezen en andere sites niet kunnen meesturen. Het is gebonden aan je browser en netwerk, wordt elke 15 minuten vernieuwd, en eindigt na twee uur zonder activiteit en uiterlijk na 24 uur. Een gestolen cookie werkt niet in een andere browser.
- Elke wijziging is beschermd tegen verzoeken van andere sites: een token per sessie en een controle dat het verzoek van je eigen site komt.
- Inlogpogingen zijn beperkt, en elke inlogpoging, mislukking en geweigerd verzoek staat in het **beveiligingslogboek** (zie [Gebruikers en rollen](users-and-roles.md#het-beveiligingslogboek)).

## Inloggen vanaf een nieuw apparaat

Als iemand met een wachtwoord inlogt in het beheer vanaf een apparaat (een browser) dat nog niet voor dat account is gebruikt, logt de XMS hem niet meteen in. Hij stuurt een e-mail naar het adres van het account met:

- het apparaat en de browser (bijvoorbeeld *Chrome op Windows*), het IP-adres, ongeveer waar dat is (het lokale netwerk, of het land dat je Cloudflare-verbinding doorgeeft; de XMS vraagt het aan geen enkele andere dienst), en het tijdstip;
- een knop **Doorgaan met inloggen**;
- een link **Dit was ik niet**.

Het inloggen gaat alleen verder via die knop. Je kunt de e-mail openen op hetzelfde apparaat of op een ander, zoals je telefoon: de inlogpagina wacht en gaat vanzelf verder. De pagina die de knop opent, vraagt eerst nog één klik, zodat een mailprogramma dat links opent om ze te controleren niemand inlogt. De link werkt één keer, 15 minuten lang. **Dit was ik niet** blokkeert de poging (en beëindigt de sessie als die al gelukt was), weigert een uur lang nieuwe pogingen voor dat account vanaf dat netwerk, en meldt het aan de beheerders. Kies daarna een nieuw wachtwoord: iemand kent het.

Een apparaat waarmee is ingelogd, wordt voor dat account onthouden (een cookie in die browser, waarvan de XMS alleen een vingerafdruk bewaart), dus daarmee log je in zoals altijd. **Gebruikers → Apparaten** toont de bekende apparaten van elke gebruiker; **Vergeten** zorgt dat inloggen ermee de volgende keer weer om de e-mail vraagt. Elke stap staat in het beveiligingslogboek.

De controle staat standaard uit; zet hem aan onder **Instellingen → Inloggen vanaf een nieuw apparaat**. Hij staat vanzelf uit zolang er geen SMTP-server is ingesteld onder **Mail → SMTP-instellingen** (de e-mail kan dan niet verstuurd worden, dus niemand zou kunnen inloggen), en als het e-mailsjabloon *Inloggen vanaf een nieuw apparaat* uit staat; de instellingen laten dat zien. Adressen die geen e-mail kunnen ontvangen (zoals `@example.com`) krijgen nooit de vraag. Inloggen met Google, Microsoft, Apple of Firebase wordt door die aanbieder gecontroleerd en krijgt de vraag niet nog eens; API-sleutels en de installatiewizard loggen niet op deze manier in.

Ligt de mailserver eruit en kan niemand erin, zet dan `HEMWEB_DEVICE_CHECK=off` in `.env` op de server en herstart; haal het daarna weer weg.

## De pagina’s van je site

- Een strikte Content Security Policy: alleen scripts van je eigen site draaien.
- Tekst van redacteuren wordt opgeschoond voordat hij getoond wordt, en uploads worden gecontroleerd op hun inhoud, niet hun naam.
- Het JavaScript van je site bereikt bezoekers verkleind en versluierd.

## Captcha

Formulieren zijn zonder captcha beschermd tegen spam (een ondertekend tijdstempel, een verborgen veld en grenzen). Wil je er toch een, kies dan een aanbieder onder **Koppelingen → Captcha**:

- **Cloudflare Turnstile**
- **Google reCAPTCHA v2** (het vinkje “Ik ben geen robot”)
- **Google reCAPTCHA v3** (onzichtbaar, met een score; stel de minimumscore in)

Vul de sitesleutel en het geheim van de aanbieder in, en kies waar hij gevraagd wordt: contact- en andere formulieren, het aanmelden voor de nieuwsbrief, de kassa van de winkel, het inloggen en aanmelden van klanten, en (als je wilt) het inloggen in het beheer. **De sleutels testen** controleert het geheim bij de aanbieder.

Met **Inloggen in het CMS** aangevinkt toont het inlogformulier van het beheer de widget boven de knop **Inloggen** (reCAPTCHA v3 toont niets en geeft een score), en controleert de server hem bij elke inlogpoging en bij ‘Wachtwoord vergeten?’. Zorg dat de sleutels voor het domein van deze site gemaakt zijn voordat je het aanvinkt: een captcha die niet laadt, houdt iedereen buiten het beheer. Gebeurt dat toch, zet dan `HEMWEB_CAPTCHA=off` in `.env` op de server en herstart, repareer de sleutels, en haal het daarna weer weg.

## Quantumcomputers

HTTPS en de eigen verbindingen van de XMS (met mailservers, betaalproviders en andere diensten) gebruiken de post-quantum sleuteluitwisseling **X25519MLKEM768** waar de andere kant die ondersteunt, op servers met OpenSSL 3.5 of nieuwer. Verkeer dat vandaag wordt opgenomen, kan dan later niet door een quantumcomputer ontsleuteld worden. Opgeslagen gegevens gebruiken alleen symmetrische cryptografie, die quantumcomputers niet breken. Het beveiligingsrapport laat zien wat je server heeft.

## Het beveiligingsrapport

**Tests en beveiliging** (tabblad *Pakketten en beveiliging*) toont:

- **Kwetsbaarheden in pakketten**: elk npm-pakket dat de XMS gebruikt, wordt dagelijks gecontroleerd op bekende kwetsbaarheden. Je krijgt een melding als er een opduikt. **Pakketten nu controleren** controleert meteen.
- **Recente beveiligingsgebeurtenissen**: inlogpogingen, mislukkingen en geblokkeerde verzoeken.
- **Onderhoud**: kwetsbare pakketten repareren, **Opnieuw bouwen en herstarten**, **npm bijwerken**, **Node.js bijwerken** en **Server herstarten**, elk met een live logboek. (Op een XMS die met de MSI, de `.deb` of Docker is geïnstalleerd, worden Node.js en de pakketten in plaats daarvan door de installer bijgewerkt.)
- **Wekelijks rapport**: het beveiligingsrapport elke week per e-mail, ook om te downloaden of af te drukken.

## Wat je zelf kunt doen

- Geef mensen alleen de rechten die ze nodig hebben (zie [Gebruikers en rollen](users-and-roles.md)).
- Gebruik API-sleutels die alleen lezen als een programma alleen hoeft te lezen, en laat sleutels verlopen.
- Houd de XMS bij de tijd (zie [Updates en back-ups](updates-and-backups.md)).
- Maak een back-up van de geheimen in `data/secrets.json` (of `PASSWORD_PEPPER` en `APP_SECRET` in `.env`) samen met je gegevens: zonder die kunnen wachtwoorden niet gecontroleerd en opgeslagen sleutels niet gelezen worden.
