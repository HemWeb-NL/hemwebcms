# De installatiewizard

De eerste keer dat je `/admin` op een nieuwe site opent, start de installatiewizard. Wie hem afrondt, wordt de eerste beheerder van de site; rond hem dus meteen na het installeren af. (Een installatie die `ADMIN_EMAIL` en `ADMIN_PASSWORD` in `.env` zet, slaat de wizard over en krijgt de voorbeeldsite.)

Een site die HemWeb heeft ingericht, opent de wizard via de link in je welkomstmail, met je naam en taal al ingevuld.

## De stappen

De wizard vraagt alleen wat voor jouw site van toepassing is. Je kunt elk antwoord later in het beheer veranderen.

1. **Je account**: je naam, e-mailadres en een wachtwoord. Dit is de beheerder.
2. **E-mailadressen** (een server met een eigen mailserver): de mailboxen die je op je domein wilt, zoals info@ en verkoop@, elk met een wachtwoord. Je leest ze in [Webmail](webmail.md) en in elke mailapp.
3. **Wat voor website?** Een blog, een informatieve site of een webshop. De XMS zet aan wat daarvoor nodig is.
4. **Hoe wil je beginnen?** Op een site die aan HemWeb gekoppeld is: laat de AI je site inrichten, of doe het zelf. Zie [De AI-assistent](ai-assistant.md).
5. **Je website**: de naam, slogan en taal van de site en je contactgegevens (e-mail, telefoon, adres, KvK- en btw-nummer). Ze worden gebruikt in de footer, op de contactpagina, op de kaart en in e-mails.
6. Voor een webshop: **Wat voor webshop?** (eigen voorraad, dropshipping of allebei), **Leveranciers** voor dropshipping, **Bezorging** (een pakketdienst, zelf bezorgen, afhalen) en **Betalingen** (Mollie, of later een andere provider).
7. **Kies een uiterlijk**: een van de 50 thema’s. Je kunt het, en elke kleur ervan, later veranderen onder **Thema’s**.
8. **Begin met**: voorbeeldpagina’s (met subpagina’s, een menu, een footer en veelgestelde vragen, en drie producten voor een winkel) om te vervangen door je eigen tekst, of een lege website.
9. **Functies**: de onderdelen die je aan wilt hebben, zoals de blog, formulieren, nieuwsbrief, livechat of agenda.
10. **E-mail versturen**: de eigen mailserver van de site, of je eigen SMTP-server.
11. **Statistieken**: de ingebouwde statistieken zonder cookies, en Google Analytics als je dat wilt.
12. **Controleren en installeren**: controleer je antwoorden en installeer. Je komt ingelogd in het beheer.

## Na de wizard

- Vervang de voorbeeldtekst: open **Pagina’s** en klik op een pagina. Zie [Pagina’s bewerken](editing.md).
- Vul je contactgegevens en openingstijden in onder **Instellingen** als je die hebt overgeslagen.
- Voor een winkel: stel je betaalprovider in onder **Winkel → Betalingen** en test een bestelling in testmodus. Zie [Betalingen](payments.md).
- Nodig je collega’s uit onder **Gebruikers**. Zie [Gebruikers en rollen](users-and-roles.md).
