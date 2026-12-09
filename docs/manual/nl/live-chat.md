# Livechat

De livechat zet een chatknop op elke pagina van je site. Een AI antwoordt bezoekers meteen vanuit de inhoud van je eigen site, en een mens kan het overnemen.

## Aanzetten

Open **Chat** in het menu, en dan de instellingen:

- **Zet de chat aan.**
- **AI-aanbieder**: *HemWeb-AI* (geen sleutel nodig, op sites die aan HemWeb gekoppeld zijn), je eigen **Anthropic (Claude)**-sleutel of je eigen **OpenAI (ChatGPT)**-sleutel, met een optioneel model. Sleutels worden versleuteld bewaard en nooit naar de browser gestuurd.
- **Laat de AI automatisch antwoorden**, of alleen mensen.
- **Begroeting**: het eerste bericht dat bezoekers zien, per taal.
- **Als er niemand beschikbaar is**: het bericht als er niemand online is, en of je **om een e-mailadres vraagt** zodat je later kunt antwoorden.
- **Bezoekers kunnen in de chat om een medewerker vragen**: zet het uit voor een chat waarin alleen de AI antwoordt. De AI verwijst dan naar je contactmogelijkheden in plaats van door te verbinden.

## Wat de AI weet

De AI antwoordt vanuit de gepubliceerde pagina’s en producten van je site, en verder niets. Hij leest alleen: hij kan je site op geen enkele manier veranderen. Een site met eigen modules kan hem meer geven om uit te antwoorden (bijvoorbeeld openingstijden of een menukaart).

## Zelf antwoorden

**Chat** toont de gesprekken, de nieuwste eerst. Open er een om het te lezen, neem het over van de AI (**Overnemen**) en antwoord. Je krijgt een melding als een bezoeker schrijft, en als een bezoeker om een medewerker vraagt.

Bezoekers zien je alleen als beschikbaar als je jezelf **online voor chat** zet (onder je naam rechtsboven). Uitloggen zet je weer offline. Is er niemand online, dan krijgt de bezoeker het afwezigheidsbericht en, als je dat wilt, de vraag om een e-mailadres.

## Tickets

Op een site waar klanten inloggen (met een module die dat ondersteunt, zoals een klantportaal), kan een chat met een ingelogde klant een **ticket** in zijn account worden: als de AI of jij vindt dat er een vervolg nodig is, wordt het gesprek als ticket overgedragen en ziet de klant het in zijn account.

## Eigen chatknoppen

Elk element op een pagina met `data-hw-chat-open` opent de chat (de ronde knop blijft dan weg). Met `data-hw-chat-message` begint hij met dat bericht, en `data-hw-chat-context` vertelt de AI waar de bezoeker naar kijkt, bijvoorbeeld een product.
