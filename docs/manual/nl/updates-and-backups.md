# Updates en back-ups

Alles hier staat onder **Systeem** (recht `system.update`).

## CMS-updates

**CMS-updates** houdt de XMS zelf bij de tijd.

- Nieuwe versies worden elke dag gecontroleerd; een nieuwe versie geeft een melding. **Controleren op updates** controleert meteen.
- **Nu bijwerken** loopt op de achtergrond met een live logboek: het haalt de nieuwe versie op, bouwt hem, controleert dat hij laadt, en doet dan een **proefstart** van de nieuwe versie op een kopie van je database. Alleen als de proefstart lukt, wordt hij op zijn plaats gezet en de site herstart.
- Start de nieuwe versie drie keer achter elkaar niet, dan wordt de vorige versie vanzelf teruggezet. **Vorige versie terugzetten** doet hetzelfde met de hand.
- Je kunt nieuwe versies ’s nachts vanzelf laten installeren.
- Je gegevens, `.env`, je eigen thema’s en je eigen modules blijven altijd bewaard.

Een XMS die met de Windows-MSI, het Ubuntu-pakket of Docker is geïnstalleerd, wordt in plaats daarvan door zijn installer bijgewerkt: het pictogram in het systeemvak, de nieuwste MSI of `.deb`, of `install.sh --update`. Het scherm zegt welke.

## Website-updates

Een site kan eigen code hebben (eigen modules, thema en pagina’s), bewaard in een eigen Git-repository. **Website-updates** werkt die code los van de XMS bij, elk met een eigen controle, logboek en weg terug:

- Koppel de site aan zijn repository met een **deploy key**: leestoegang tot die ene repository, en geen wachtwoorden op je server.
- Alleen fast-forward-updates: wijzigingen die op de server zelf gemaakt zijn, worden nooit overschreven.
- Start de site na een update niet, dan komt de vorige versie terug.

## Databasemigraties

Verandert een nieuwe versie de database, dan wordt die wijziging één keer uitgevoerd bij de volgende start, nadat er een kopie van de database is gemaakt. **Systeem** toont de migraties die gedraaid hebben en eventuele wachtende; **Migraties uitvoeren** voert wachtende met de hand uit. Een database die door een nieuwere versie geschreven is, wordt nooit door een oudere geopend.

## Back-ups

- **Database-back-ups**: voor elke update en migratie wordt een kopie van de database gemaakt. **Back-up maken** maakt er nu een; download of verwijder ze uit de lijst.
- **Volledige back-up**: de database, uploads en de eigen bestanden van je site in één zipbestand. **Volledige back-up maken** loopt op de achtergrond; download hem als hij klaar is.

Bewaar een back-up ook ergens anders (een andere computer of cloudopslag), samen met de geheimen in `data/secrets.json` of `.env`. Een Docker-installatie bewaart alles in `/opt/hemweb-xms`: maak een back-up van die map.

## Tests

**Tests en beveiliging** draait de ingebouwde tests: de onderdelen van de XMS, je site zoals bezoekers hem gebruiken, en een crawler die kapotte links en ontbrekende bestanden vindt. **Alle tests uitvoeren** draait ze nu; zet **’s Nachts** aan om ze elke nacht te draaien (je krijgt een melding als er iets misgaat). Het volledige **rapport** (tests, beveiliging en kwetsbare pakketten) download je als HTML of pdf.

## Herstarten

**Server herstarten** herstart de XMS. De dienst (Windows, systemd of Docker) start hem weer; bezoekers merken hoogstens een paar seconden.
