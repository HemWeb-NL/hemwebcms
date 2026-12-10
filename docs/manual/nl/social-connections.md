# Platforms verbinden

Elk platform verbind je onder **Sociale media → Verbindingen** met de sleutels van een eigen app op dat platform (zie [Sociale media](social-media.md#verbindingen) voor hoe de pagina werkt). Dit zijn de stappen per platform.

## Google-reviews

Onder **Sociale media** (recht `social.manage`) koppel je je site aan Google en YouTube. Elke koppeling gebruikt je eigen sleutels, die je maakt in de Google Cloud Console. Sleutels en geheimen worden versleuteld bewaard en nooit meer getoond; om er een te wijzigen typ je een nieuwe.

Google-reviews kun je op twee manieren koppelen. Kies er één, of allebei:

| Koppeling | Wat je krijgt | Wat je nodig hebt |
|---|---|---|
| **Google Maps (Places API)** | De beoordeling van je bedrijf en hoogstens 5 reviews, die Google het meest relevant vindt. | Een API-sleutel. Geen goedkeuring van Google. |
| **Google Business Profile** | Alle reviews van je bedrijf, met je antwoorden. | Een geverifieerd Google Bedrijfsprofiel, een OAuth-client en toegang tot de Business Profile-API, die Google op aanvraag geeft. |

### Google-reviews met een API-sleutel (Places API)

1. Ga naar console.cloud.google.com en maak een project (of kies er een).
2. Koppel een factureringsaccount aan het project. Google vraagt daarom voor de Places API en geeft elke maand een gratis hoeveelheid.
3. Zet onder **API’s en services → Bibliotheek** de **Places API (New)** aan.
4. Kies onder **API’s en services → Inloggegevens** voor **Inloggegevens maken → API-sleutel**.
5. Bewerk de sleutel. Kies bij **API-beperkingen** voor **Sleutel beperken** en vink alleen **Places API (New)** aan. Kies bij **Applicatiebeperkingen** voor **IP-adressen** en voeg het adres van de server van je site toe. Kies niet **Websites**: je site vraagt het Google vanaf de server, niet vanuit de browser van de bezoeker.
6. Ga in de XMS naar **Sociale media → Verbindingen → Google Maps (Places API)**. Plak de sleutel, typ de naam en plaats van je bedrijf (bijvoorbeeld “Bakkerij Jansen Delft”) en klik op **Opslaan**. Je kunt ook de Place ID plakken.
7. Er verschijnt een lijst met gevonden plekken. Kies je bedrijf en klik op **Deze gebruiken**.
8. Klik op **De verbinding testen**. Je ziet de beoordeling, het aantal reviews en hoeveel reviews getoond kunnen worden.

**Taal van de reviews** is niet verplicht. Vul een taalcode in zoals `nl` en Google vertaalt de reviews naar die taal. Laat het leeg om de reviews te tonen zoals ze geschreven zijn.

### Google-reviews met Google Business Profile

1. Ga naar console.cloud.google.com en maak een project (of kies er een).
2. Vraag Google om toegang tot de Business Profile-API’s voor dat project, met het formulier op developers.google.com/my-business/content/prereqs. Google antwoordt per e-mail. Tot dan geeft de koppeling een foutmelding.
3. Zet onder **API’s en services → Bibliotheek** de **My Business Account Management API**, de **My Business Business Information API** en de **Google My Business API** aan.
4. Vul onder **Google Auth Platform** (het OAuth-toestemmingsscherm) een naam voor de app en je e-mailadres in, voeg de scope `…/auth/business.manage` toe en publiceer de app. Zolang de app in de testmodus staat, verloopt het inloggen na 7 dagen.
5. Maak onder **API’s en services → Inloggegevens** een **OAuth-client-ID** van het type **Webapplicatie**. Zet bij **Geautoriseerde omleidings-URI’s** het adres dat de XMS toont op **Sociale media → Verbindingen → Google Business Profile**.
6. Plak de client-ID en het clientgeheim in de XMS en klik op **Opslaan**.
7. Klik op **Verbinden met Google Business Profile**. Er opent een nieuw tabblad; log in met het Google-account dat je bedrijf beheert en geef toegang.
8. Kies terug in de XMS de vestiging die je wilt gebruiken (met maar één vestiging gaat dat vanzelf) en klik op **De verbinding testen**. Je ziet het aantal reviews en de gemiddelde beoordeling.

**Verbreken** haalt de inlog weg maar bewaart de sleutels, zodat je later opnieuw kunt koppelen.

## YouTube

1. Ga naar **Sociale media → Verbindingen → YouTube**.
2. Vul je kanaal in: het adres (`https://www.youtube.com/@jouwkanaal`), de `@naam` of de kanaal-ID (begint met `UC`). Klik op **Opslaan**.
3. Klik op **De verbinding testen**. Je ziet de naam van het kanaal en hoeveel video’s er gevonden zijn.

Dat is genoeg voor de nieuwste 15 video’s van het kanaal. Voor meer video’s, de lengte van elke video en een lijst van je afspeellijsten voeg je een **YouTube Data API-sleutel** toe. Die is gratis:

1. Ga naar console.cloud.google.com en maak een project (of kies er een).
2. Zet onder **API’s en services → Bibliotheek** de **YouTube Data API v3** aan.
3. Kies onder **API’s en services → Inloggegevens** voor **Inloggegevens maken → API-sleutel**.
4. Bewerk de sleutel. Kies bij **API-beperkingen** voor **Sleutel beperken** en vink alleen **YouTube Data API v3** aan. Kies bij **Applicatiebeperkingen** voor **IP-adressen** en voeg het adres van de server van je site toe.
5. Plak de sleutel in de XMS en klik op **Opslaan**.

Google geeft 10.000 eenheden per dag gratis. Elk uur de video’s verversen gebruikt er een paar dozijn. Werkt de sleutel niet meer (bijvoorbeeld als de dagelijkse hoeveelheid op is), dan haalt de site de nieuwste video’s zonder sleutel op.

## Facebook en Instagram

Onder **Sociale media → Verbindingen** (machtiging `social.manage`) verbind je je site met je Facebookpagina en je Instagramaccount. Dat doe je met een eigen app bij Meta, het bedrijf achter Facebook en Instagram. De app is gratis; het maken kost zo'n kwartier.

### Wat je nodig hebt

- Een Facebookaccount dat je pagina beheert (volledige controle, of een taak op de pagina).
- Voor Instagram: een professioneel account (Bedrijf of Creator) dat aan die pagina gekoppeld is. In Instagram vind je dit onder **Instellingen → Accounttype en tools**; in Facebook onder de instellingen van de pagina → **Gekoppelde accounts**.

### Maak de Meta-app

1. Ga naar [developers.facebook.com](https://developers.facebook.com/apps) en log in met het Facebookaccount dat je pagina beheert.
2. Kies **My Apps → Create App**. Kies de use case **Manage everything on your Page** (of het app-type **Business**) en koppel je bedrijfsportfolio als Meta daarom vraagt.
3. Voeg het product **Facebook Login for Business** (of **Facebook Login**) toe.
4. Open de kaart van Facebook of Instagram onder **Sociale media → Verbindingen** op je site. Daar staat een adres bij **redirect-URI**. Plak dat in de app bij Meta, in de instellingen van het Login-product, als **Valid OAuth Redirect URI**, en sla op. Facebook en Instagram hebben elk hun eigen adres: voeg ze allebei toe.
5. Onder **App settings → Basic** vind je de **App-ID** en het **App-geheim**. Kopieer ze naar de kaart op je site en druk op **Opslaan**. Je kunt dezelfde app gebruiken voor Facebook en Instagram.
6. Druk op **De verbinding testen**. De site controleert de sleutels bij Meta.

Het App-geheim wordt versleuteld bewaard en nooit meer getoond. Wil je het vervangen, typ dan een nieuw.

### Machtigingen

De site vraagt deze machtigingen als je verbindt:

| Platform | Machtigingen | Waarvoor |
|---|---|---|
| Facebook | `pages_show_list`, `pages_read_engagement` | Je pagina vinden en de berichten lezen. |
| Facebook | `pages_manage_posts` | Berichten op je pagina plaatsen. |
| Facebook | `pages_read_user_content` | De reviews van je pagina lezen. |
| Instagram | `instagram_basic`, `pages_show_list`, `pages_read_engagement`, `business_management` | Je Instagramaccount vinden en de berichten lezen. |
| Instagram | `instagram_content_publish` | Berichten op Instagram plaatsen. |

Bij **Facebook Login for Business** wil Meta een **configuratie**: maak onder Facebook Login for Business → Configurations een configuratie met het tokentype **User access token** en de machtigingen hierboven. Plak de **configuratie-ID** in de kaart. Zonder configuratie-ID vraagt de site de machtigingen bij naam. Hoort je pagina bij een bedrijfsportfolio, dan kan Meta voor plaatsen op Instagram ook `ads_management` en `ads_read` willen: voeg die toe aan de configuratie.

### Verbinden en kiezen

1. Druk op **Verbinden met Facebook** (of **Verbinden met Instagram**). Meta opent in een nieuw tabblad.
2. Log in, kies je pagina en sta elke gevraagde machtiging toe.
3. Terug op je site kies je de **Facebookpagina** of het **Instagramaccount** dat je wilt gebruiken. Is er maar één, dan kiest de site die voor je.
4. Druk op **De verbinding testen**. Het antwoord noemt ook machtigingen die je niet hebt toegestaan.

De verbinding werkt daarna vanzelf; de toegang tot de pagina wordt versleuteld bewaard en verloopt niet. Heb je je Facebookwachtwoord gewijzigd of de app verwijderd? Verbind dan opnieuw. **Verbreken** bewaart je sleutels, zodat je altijd opnieuw kunt verbinden.

### Ontwikkelmodus, App Review en Business Verification

Een nieuwe app staat in **ontwikkelmodus**. Hij werkt dan alleen voor mensen met een rol in de app (beheerders, ontwikkelaars, testers). Dat is genoeg als je je eigen pagina met je eigen account verbindt.

Wil je meer, zoals pagina's van anderen of een live app? Dan eist Meta een **App Review** van elke machtiging en **Business Verification** van je bedrijf. Beide vraag je aan in de app bij Meta. Dat kan een paar dagen tot een paar weken duren.

### Wat je daarna kunt

- **Reviews**: toon de reviews en aanbevelingen van je Facebookpagina op je site. Een aanbeveling telt als vijf sterren, "niet aanbevolen" als één. Meta laat de naam van de schrijver vaak weg vanwege privacy; de review staat er dan zonder naam. Let op: Meta geeft in de nieuwere versies van zijn API geen paginareviews meer aan apps. Weigert Meta ze, dan meldt de site dat; toon dan reviews van een ander platform, zoals Google.
- **Berichten op je site**: toon de nieuwste berichten van je Facebookpagina of Instagramaccount, met foto, likes en reacties.
- **Plaatsen**: plaats vanuit de admin berichten op je Facebookpagina (tekst, een link, één foto of tot tien foto's) en op Instagram (altijd met een afbeelding; meerdere afbeeldingen worden een carrousel).

Instagram neemt alleen JPEG-afbeeldingen aan, en via apps hoogstens 100 berichten per dag. Een bericht op Instagram mag tot 2.200 tekens tekst hebben; links daarin zijn niet aanklikbaar.

### Instagram zonder Facebookpagina

Meta heeft ook de **Instagram API met Instagram Login**, die zonder Facebookpagina werkt. De site gebruikt die niet: die heeft aparte Instagramsleutels nodig en een aanmelding die elke 60 dagen vernieuwd moet worden. Koppel je Instagramaccount liever aan een pagina.
## Platforms om op te plaatsen

Elk platform koppel je met een eigen app of sleutel. Open **Sociale media → Verbindingen**, kies het platform en volg de stappen op de pagina ervan. Die pagina toont ook het **redirect-adres** dat je aan het platform geeft. Sleutels worden versleuteld bewaard en nooit meer getoond.

### LinkedIn

Maak een app op linkedin.com/developers/apps. Voeg de producten **Share on LinkedIn** en **Sign In with LinkedIn using OpenID Connect** toe om als jezelf te posten. Die zijn gratis en meteen toegekend. Om als bedrijfspagina te posten, vraag je de **Community Management API** aan. LinkedIn beoordeelt dat, wat dagen tot weken duurt, en wil het in een eigen app. Typ daarna `ja` bij **Bedrijfspagina’s**. Geef de app het redirect-adres, kopieer de Client ID en het secret, koppel en kies wie er post. Een aanmelding blijft 60 dagen geldig.

### X (Twitter)

Posten op X kost geld. X rekent per gebruik: eind 2026 ongeveer $0,015 per bericht en ongeveer $0,20 voor een bericht met een link. Koop eerst tegoed in de X Developer Console. Maak daar een project en een app, kies OAuth 2.0 als **Web App**, met **Read and write**. Geef hem het redirect-adres, kopieer de OAuth 2.0 Client ID en het secret, en koppel.

### Reddit

Reddit laat nieuwe apps de API pas gebruiken na goedkeuring. Vraag eerst toegang aan, onder het Responsible Builder Policy van Reddit. Niet-commercieel gebruik is gratis. Maak daarna een **web app** op reddit.com/prefs/apps met het redirect-adres. Vul de ID en het secret in, je Reddit-gebruikersnaam en de subreddit waar je wilt posten, en koppel. Berichten worden linkposts (met een link) of tekstposts. Afbeeldingen worden niet geplaatst. Houd je aan de regels van de subreddit.

### Pinterest

Je hebt een Pinterest-bedrijfsaccount nodig. Maak een app op developers.pinterest.com/apps met het redirect-adres. Pinterest beoordeelt nieuwe apps. Een nieuwe app heeft **Trial access**: de pins gaan dan alleen naar de sandbox van Pinterest, waar alleen jij ze ziet. Typ `ja` bij **Sandbox** tot Pinterest de app naar **Standard access** opwaardeert (je stuurt een korte video van het aanmelden). Koppel en kies het bord. Elke pin heeft een afbeelding nodig.

### TikTok

Maak een app op developers.tiktok.com (gratis) met **Login Kit** en **Content Posting API**. Geef hem het redirect-adres en verifieer het domein van je site: TikTok neemt alleen foto’s van geverifieerde adressen.

Kies **Hoe er geplaatst wordt**:

- **Als concept naar TikTok sturen (je maakt het af in de app)**: vraag `user.info.basic` en `video.upload` aan. De foto’s komen in je TikTok-inbox; open de melding in de TikTok-app, voeg eventueel muziek toe en plaats het. Dit werkt al voordat TikTok je app heeft gecontroleerd. TikTok staat 5 wachtende concepten per dag toe.
- **Meteen plaatsen**: zet Direct Post aan en vraag `user.info.basic` en `video.publish` aan. Tot TikTok de app heeft gecontroleerd, kan hij alleen plaatsen op een privéaccount, en zie alleen jij de berichten. Na de controle kies je wie ze ziet.

Koppel opnieuw nadat je **Hoe er geplaatst wordt** hebt veranderd. Staat je inlog alleen concepten toe, dan gaan berichten als concept, ook bij **Meteen plaatsen**; de TikTok-pagina onder Verbindingen zegt dat dan. TikTok krijgt de staande (9:16) plaatjes van een bericht dat van een module gemaakt is. Berichten zijn fotoberichten met minstens één afbeelding; video’s worden van hieruit niet geplaatst.

### Telegram

Stuur in Telegram `/newbot` naar @BotFather en kopieer het token. Voeg de bot aan je kanaal of groep toe als beheerder die mag posten. Vul het token en het kanaal in (`@naam`, of het nummer van een privékanaal). Gratis.

### Bluesky

Open in Bluesky Instellingen → Privacy en beveiliging → **App-wachtwoorden** en voeg er een toe. Vul je handle en dat app-wachtwoord in, nooit je echte wachtwoord. Gratis.

### Mastodon

Open op je Mastodon-server Voorkeuren → Ontwikkeling → **Nieuwe toepassing**. Vink alleen `write:statuses` en `write:media` aan, sla op en kopieer het toegangstoken. Vul het adres van de server en het token in. Gratis.

### Threads

Maak een app op developers.facebook.com/apps met de use case **Access the Threads API** en de machtigingen `threads_basic` en `threads_content_publish`. Geef hem het redirect-adres en kopieer de Threads app ID en het secret. Zolang Meta de app niet heeft beoordeeld, voeg je je Threads-profiel toe als **Threads Tester** en accepteer je de uitnodiging in Threads. Gratis.

### Niet mogelijk

Snapchat biedt andere sites geen manier om op een profiel te posten. YouTube neemt alleen video-uploads aan, en die worden van hieruit niet geplaatst.
