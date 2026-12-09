# E-mail

De XMS verstuurt e-mail voor je: orderbevestigingen, formulierberichten, uitnodigingen, wachtwoordherstel, nieuwsbrieven. Drie schermen onder **Mail** regelen dat.

## Hoe e-mail verstuurd wordt (SMTP-instellingen)

**SMTP-instellingen** zegt hoe de site e-mail verstuurt:

- **Bezorging**: *Versturen via SMTP*, of *Niet versturen, alleen in het maillogboek bewaren* (voor een testsite).
- **SMTP-server**, **poort**, **versleuteling** (STARTTLS op poort 587, of TLS op poort 465), **gebruikersnaam** en **wachtwoord**: je eigen mailserver (de installers kunnen er een op je server zetten en dit invullen) of die van je e-mailprovider.
- **Naam afzender** en **Afzenderadres**: van wie mails komen; eventueel een **antwoordadres**.
- **Meldingen naar**: waar mails over nieuwe bestellingen heen gaan.

Kies **Verbinding controleren** om het te controleren, daarna **Testmail versturen**.

Om je mail te laten aankomen (en niet in de spam), heeft je domein SPF-, DKIM- en DMARC-records nodig. De installers schrijven de records die je nodig hebt in `dns-records.txt`.

## E-mailsjablonen

**E-mailsjablonen** bevat elke e-mail die de XMS verstuurt, elk met een visuele ontwerper:

- Klik op een blok om de tekst te veranderen, voeg blokken toe en verplaats ze: header, kop, tekst, knop, afbeelding, besteloverzicht, formulierantwoorden, uitgelichte notitie, gegevenstabel, scheidingslijn, witruimte, footer, en *inhoud van het systeem* (waar de XMS zijn eigen tekst zet, zoals een webmailbericht).
- **Variabelen** tussen dubbele accolades vullen de gegevens van elke mail in, zoals `{{order.number}}` of `{{customer.name}}`. De ontwerper toont de variabelen van elk sjabloon en laat de mail zien met **voorbeeldgegevens**.
- **Test versturen** stuurt hem naar jou met de voorbeeldgegevens.
- Zet een sjabloon **uit** als je die mail niet verstuurd wilt hebben.

De eigen sjablonen van de XMS zijn onder andere: *Bestelling betaald*, *Bestelling verzonden*, *Bestelling terugbetaald*, *Bestelling: betalen per bankoverschrijving* en *Nieuwe bestelling* (aan jou); *Nieuw formulierbericht* en *Formulier ontvangen*; *Winkelaccount: welkom* en *nieuw wachtwoord*; *Nieuwsbrief: aanmelding bevestigen*; *Uitnodiging voor een afspraak* en *Herinnering aan een afspraak*; *Welkom nieuwe CMS-gebruiker* en *Wachtwoord vergeten*; *Webmail: brief in de huisstijl*. Deze kun je niet verwijderen, alleen aanpassen of uitzetten. **Nieuw sjabloon** voegt een eigen sjabloon toe, bijvoorbeeld als huisstijl voor [webmail](webmail.md).

Twee mensen kunnen tegelijk aan hetzelfde sjabloon werken.

## Het maillogboek

**Maillogboek** toont de laatste 300 e-mails van de site, met de ontvanger, het onderwerp, de tijd en de status, en de foutmelding als versturen mislukte. Open er een om hem te zien zoals hij verstuurd is.
