# Gebruikers en rollen

## Gebruikers

**Gebruikers** (onder Beheer) toont iedereen die in het beheer kan inloggen. Kies **Nieuwe gebruiker** en vul de naam, het e-mailadres en de rol in:

- Geef zelf een wachtwoord, of laat het leeg: de gebruiker logt dan in met Google, Microsoft of Apple, of stelt een wachtwoord in via de link in de welkomstmail (*Stuur een welkomstmail*).
- Zet een gebruiker **uit** om hem niet meer te laten inloggen zonder hem te verwijderen. Zijn API-sleutels werken dan ook niet meer.
- **Op alle apparaten uitloggen** (de knop naast een gebruiker) beëindigt al zijn sessies, bijvoorbeeld na een verloren telefoon.
- De laatste beheerder kan niet verwijderd of uitgezet worden.

## Rollen

Een rol is een verzameling rechten. **Rollen** toont ze; een nieuwe site heeft:

| Rol | Mag |
|---|---|
| **Beheerder** | Alles. |
| **Redacteur** | Pagina’s (ook publiceren en verwijderen), vaste blokken, menu’s, media, formulieren, de blog, statistieken en de agenda. |
| **Winkelbeheerder** | Producten, bestellingen, klanten, media, formulierberichten, het maillogboek, statistieken en de agenda. |
| **Delivery driver** (bezorger) | De bezorgingen en de agenda. |

Kies **Nieuwe rol**, of klik op een rol om hem te veranderen: vink de rechten aan per onderdeel van de XMS. De meest gebruikte:

| Recht | Staat toe |
|---|---|
| `pages.view`, `pages.edit`, `pages.publish`, `pages.delete` | Pagina’s zien, bewerken, publiceren en verwijderen. Bewerken zonder publiceren laat iemand wijzigingen klaarzetten ter goedkeuring. |
| `blocks.manage`, `nav.manage`, `media.manage` | Vaste blokken, menu’s, de mediabibliotheek. |
| `blog.manage`, `forms.manage`, `forms.submissions` | De blog; formulieren bouwen; formulierberichten lezen. |
| `shop.products`, `shop.orders`, `shop.customers`, `shop.settings` | Producten; bestellingen, terugbetalingen en financiën; klantaccounts; betalen en verzenden. |
| `mail.templates`, `mail.settings`, `mail.log`, `newsletter.manage` | E-mailsjablonen, SMTP-instellingen, het maillogboek, de nieuwsbrief. |
| `webmail.use`, `webmail.manage` | Webmail gebruiken; mailboxen voor anderen instellen. |
| `calendar.use`, `calendar.manage` | De agenda gebruiken; teamagenda’s en agenda-instellingen. |
| `support.handle` | De livechat beantwoorden. |
| `analytics.view`, `analytics.settings` | Statistieken zien; de instellingen ervan veranderen. |
| `users.manage`, `roles.manage`, `auth.manage` | Gebruikers en het beveiligingslogboek; rollen; inlogmethoden. |
| `settings.manage`, `system.update`, `security.view`, `tests.run` | Instellingen en thema’s; updates, back-ups en onderhoud; het beveiligingsrapport; tests. |
| `api.keys`, `api.manage` | API-sleutels voor jezelf maken; die van iedereen zien en intrekken. |

`*` betekent alles; `shop.*` betekent alles van de winkel.

## Inloggen

- **Wachtwoord**: in de browser gehasht voordat het verstuurd wordt, en nog een keer op de server. Vergeten? **Wachtwoord vergeten?** op het inlogscherm stuurt een link.
- **Google, Microsoft of Apple**: zet ze aan onder **Inlogmethoden** met de client-ID en het geheim uit Google Cloud, Microsoft Entra of Apple Developer; het scherm toont het doorstuuradres dat je daar moet registreren, en **Testen** controleert het. Firebase Authentication kan ook.
- Gebruikers koppelen of ontkoppelen deze accounts onder **Mijn account**.

## Het beveiligingslogboek

Het tabblad **Beveiligingslogboek** onder **Gebruikers** toont inlogpogingen, mislukte pogingen, geweigerde sessies, geblokkeerde verzoeken, gemaakte en ingetrokken API-sleutels en andere beveiligingsgebeurtenissen, met het tijdstip, IP-adres en de browser.

## Bekende apparaten

Het tabblad **Apparaten** onder **Gebruikers** toont per gebruiker de browsers waarmee is ingelogd: het apparaat, het IP-adres, wanneer het is toegevoegd en wanneer het voor het laatst is gebruikt. **Vergeten** haalt er een weg: als de controle op nieuwe apparaten aan staat, vraagt de volgende keer inloggen ermee weer om de link in een e-mail (zie [Inloggen vanaf een nieuw apparaat](security.md#inloggen-vanaf-een-nieuw-apparaat)).
