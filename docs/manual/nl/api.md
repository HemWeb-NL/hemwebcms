# De API

{{include api/intro}}

## API-sleutels maken en beheren

**Help → API-sleutels** (met het recht `api.keys`):

1. Kies **Nieuwe API-sleutel**.
2. Geef hem een **naam** die zegt wat hem gebruikt (“Koppeling boekhouding”), kies de **toegang** (*Alleen lezen* of *Lezen en schrijven*) en wanneer hij **verloopt** (na 30 dagen, 90 dagen, een jaar, of nooit).
3. Kopieer de sleutel die getoond wordt en bewaar hem in het programma dat hem gebruikt. Hij wordt alleen deze ene keer getoond.

De lijst toont van elke sleutel de eerste tekens, de toegang, wanneer en vanaf welk adres hij voor het laatst gebruikt is, hoeveel verzoeken hij deed, en wanneer hij verloopt. **Intrekken** stopt een sleutel meteen. Beheerders met `api.manage` kunnen de sleutels van iedereen zien en intrekken (*Sleutels van iedereen*). Het maken en intrekken van sleutels staat in het beveiligingslogboek.

## De API-referentie

**Help → API-referentie** toont elke route van je site, gegroepeerd per onderdeel, met wat hij doet, het recht dat hij nodig heeft, zijn parameters en velden, en een voorbeeld. Filter op een woord om een route te vinden, of download de referentie als **OpenAPI (JSON)** om te gebruiken in Postman, Insomnia of een codegenerator. De referentie van de XMS zelf staat ook online op [hemweb.nl/docs](https://hemweb.nl/nl/docs/api).
