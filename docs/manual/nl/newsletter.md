# Nieuwsbrief

De nieuwsbrief heeft twee schermen onder **Mail**: **Abonnees** en **Campagnes**.

## Abonnees krijgen

Zet het blok **Aanmelden voor de nieuwsbrief** op een pagina (of in de footer): een e-mailveld, eventueel een naam, een vinkje voor toestemming met je eigen tekst en een link naar je privacyverklaring, en eventueel een keuze uit lijsten. Het kan eruitzien als een band, een kaart of één regel.

Elk nieuw adres krijgt eerst een **bevestigingsmail** (dubbele opt-in, sjabloon *Nieuwsbrief: aanmelding bevestigen*); pas na het klikken op de link is iemand aangemeld. De toestemmingstekst, de pagina en het tijdstip worden bij de abonnee bewaard, als bewijs van toestemming. Spam wordt tegengehouden zoals bij formulieren.

Klanten die bij de kassa *Stuur me nieuws* aanvinken, krijgen ook de bevestigingsmail.

## Abonnees en lijsten

**Abonnees** toont iedereen met zijn status (wacht op bevestiging, aangemeld, afgemeld). Zoek en filter op lijst of status.

- **Toevoegen** met de hand: de persoon krijgt een bevestigingsmail, of je vinkt aan dat hij toestemming gaf.
- **Importeren** uit een CSV-bestand. Mensen die zich eerder afmeldden, worden nooit opnieuw toegevoegd.
- **Exporteren** van iedereen naar CSV.
- **Lijsten**: bijvoorbeeld *Klanten* en *Nieuws*. Openbare lijsten zijn te kiezen in het aanmeldblok; nieuwe aanmeldingen komen in de standaardlijst. Er is altijd minstens één lijst.

## Campagnes

Een campagne is één nieuwsbrief. Kies **Nieuwe campagne**, geef hem een naam en een onderwerp, en kies de lijsten.

1. **Ontwerp** hem in de visuele e-mailontwerper (dezelfde als voor [e-mailsjablonen](email.md)), of begin vanuit een van je sjablonen. Gebruik `{{subscriber.first_name}}` om mensen bij naam te groeten.
2. **Test versturen** naar jezelf.
3. **Nu versturen**, of **Inplannen** voor een datum en tijd.

Hij gaat op de achtergrond de deur uit in het tempo dat je instelt (e-mails per minuut), zodat je mailserver niet overspoeld wordt. Je ziet de voortgang en mislukte mails, en je kunt **Pauzeren**, **Verder verzenden** of **Stoppen met verzenden**. Een verstuurde campagne kun je niet meer veranderen; **dupliceer** hem om iets vergelijkbaars opnieuw te sturen.

Elke mail heeft een afmeldlink en een link *bekijk in je browser*, en de kopregels voor de afmeldknop met één klik van Gmail, Outlook en Apple Mail. De afmeldpagina vraagt eerst om een klik, zodat linkscanners niemand kunnen afmelden.

Variabelen: `{{subscriber.name}}`, `{{subscriber.first_name}}`, `{{subscriber.email}}`, `{{unsubscribe_url}}`, `{{webview_url}}`.

## Instellingen

De instellingen van de nieuwsbrief bevatten de naam van de afzender, het antwoordadres en het tempo (e-mails per minuut). Mails gaan de deur uit via je [SMTP-instellingen](email.md).
