# Instellingen

**Instellingen** (onder Beheer, recht `settings.manage`) bevat de gegevens van je site.

## Website

| Instelling | Wat het is |
|---|---|
| **Naam van de website** en **Slogan** | In de header, het browsertabblad en zoekresultaten. |
| **Logo** | SVG of PNG, in de header en footer (zie [Ontwerp](design.md#je-logo)). |
| **Openbaar adres** | Het https-adres van je site, gebruikt in links in e-mails, voor betaalproviders en voor het doorsturen na inloggen. |
| **Homepage** | De pagina op het hoofdadres. |
| **Thema** | Het thema dat gebruikt wordt (ook onder Thema’s). |
| **Taal van de website** en **Extra talen** | De hoofdtaal, en extra talen als codes (en, nl, de, fr, es). Met meer dan één taal staat elke pagina onder zijn taal (`/nl/…`, `/en/…`), krijgen bezoekers een taalknop, en kies je een homepage per taal. |
| **Contact-e-mail**, **Telefoon**, **Adres**, **KvK-nummer**, **Btw-nummer** | Gebruikt in de footer, het blok Contactgegevens, de kaart en e-mails. |

## Openingstijden

De kaart **Openingstijden** bevat je week (twee tijdvakken per dag, een tijdvak mag over middernacht lopen) en een agenda van afwijkende dagen, zoals feestdagen, met een notitie. Ze staan in de blokken Contactgegevens en Openingstijden en achter de [agenda](calendar.md). Een winkel kan eigen tijden hebben (zie [Verzenden en bezorgen](shipping-and-delivery.md)).

## Sociale media

De kaart **Sociale media** bevat de pagina’s van je site op Facebook, Instagram, LinkedIn, TikTok, Reddit, Snapchat, X (Twitter) en YouTube. Vul het adres van een pagina in, of alleen de naam (`@jouwnaam`); een adres van een andere site wordt geweigerd. Ze staan als pictogrammen in de footer van elke pagina (zet dat uit op de kaart), in het blok **Links naar sociale media**, en zoekmachines krijgen ze als de profielen van je organisatie. **Afbeelding als een pagina wordt gedeeld** is de foto die WhatsApp, Facebook, LinkedIn en X tonen als iemand een pagina zonder eigen foto deelt (het best 1200 × 630 pixels).

## Modules

De kaart **Modules** toont de onderdelen van de XMS (winkel, blog, nieuwsbrief, livechat, agenda …) en de eigen modules van je site. Zet je er een uit, dan verdwijnt hij uit het menu en van je site; de gegevens blijven bewaard, en aanzetten brengt hem terug. De kernonderdelen staan altijd aan.

## Koppelingen

**Koppelingen** verzamelt de koppelingen met andere diensten die onderdelen van de XMS bieden, zoals de captcha (zie [Beveiliging](security.md#captcha)). Elke kaart wordt apart opgeslagen.

## Andere instellingen

Veel onderdelen hebben hun eigen instellingen in hun eigen scherm: de winkel (Winkelinstellingen, Betalingen, Bezorging & openingstijden), e-mail (SMTP-instellingen), statistieken, de blog, de livechat, de nieuwsbrief en de agenda. Inlogmethoden staan onder **Inlogmethoden**.

## Instellingen in `.env` (server)

Een paar dingen worden op de server ingesteld, in het bestand `.env` naast de gegevens van je site, omdat ze nodig zijn voordat het beheer draait. De belangrijkste:

| Instelling | Doel |
|---|---|
| `SITE_URL` | Het openbare https-adres. |
| `PORT` | De poort waarop de XMS luistert. |
| `PASSWORD_PEPPER`, `APP_SECRET` | Worden vanzelf in `data/secrets.json` gemaakt als ze leeg zijn. Maak er een back-up van. |
| `SESSION_IDLE_MINUTES`, `SESSION_MAX_HOURS` | Uitloggen na inactiviteit (120) en uiterlijk (24). |
| `TRUST_PROXY` | Instellen als de XMS achter nginx, IIS of een Cloudflare-tunnel draait. |
| `HEMWEB_API_RATE` | Verzoeken per minuut per API-sleutel (600). |

Herstart de XMS nadat je `.env` veranderd hebt.
