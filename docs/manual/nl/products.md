# Producten

**Producten** (onder Winkel) toont alles wat je verkoopt. Kies **Nieuw product** om er een toe te voegen.

## De gegevens van een product

| Veld | Wat het is |
|---|---|
| **Naam** en **URL-deel** | De naam van het product; de pagina staat op `/product/<url-deel>`. |
| **Korte omschrijving** | Een of twee zinnen onder de naam in lijsten. |
| **Omschrijving** | De volledige tekst op de productpagina. |
| **Prijs in euro’s (incl. btw)** en **Btw** | De prijs die klanten betalen, en het btw-tarief (21%, 9% of 0%). |
| **Van-prijs** | Een eerdere prijs, doorgestreept getoond, met “Je bespaart …”. |
| **Voorraad** | Hoeveel je er hebt. Gaat omlaag als een bestelling betaald is. Leeg: onbeperkt. |
| **Afbeelding** | De productfoto, uit de mediabibliotheek. |
| **Categorie** | Groepeert producten; het blok Producten kan één categorie tonen, en bezoekers kunnen erop filteren. |
| **Gewicht in grammen** | Voor verzendlabels en de verzendprijs. |
| **Merk** | Boven de naam getoond en aan zoekmachines doorgegeven. |
| **Statiegeld** | Statiegeld per stuk (flessen, kratten), bovenop de prijs berekend en apart getoond. |
| **Aantal in de verpakking** en **Naam van één stuk** | Voor een prijs per stuk: “€ 1,87 per fles”. |
| **Tonen in de winkel** | Uit: het product is verborgen maar blijft bewaard. |
| **Uitgelicht product** | Het blok Producten kan alleen de uitgelichte producten tonen, bijvoorbeeld op de homepage. |
| **Volgorde** | Lagere getallen komen eerst. |

Twee collega’s kunnen tegelijk aan hetzelfde product werken; je ziet elkaars wijzigingen live.

## Producten op je site tonen

- Elk product heeft een eigen pagina met de foto, prijs, omschrijving, voorraad en een knop **In winkelwagen**. Zoekmachines krijgen de prijs, beschikbaarheid en het merk.
- Het blok **Producten** toont producten op elke pagina: allemaal, de uitgelichte, één categorie of de producten in de aanbieding, in de volgorde die je kiest, als raster, carrousel of lijst. Zet *Bezoekers kunnen zoeken, filteren op categorie en sorteren* aan voor een catalogus; dat werkt zonder JavaScript en je kunt ernaar linken (`?q=…&cat=…&sort=…`).
- Producten verschijnen ook in de zoekfunctie van je site en in de sitemap.

## Categorieën

Een categorie kan categorieën onder zich hebben: **Kleding** met *Hoodies*, *T-shirts*, *Petten & hoeden* …, **Accessoires** met *Mokken*, *Stickers*, *Telefoonhoesjes* …, **Wonen** met *Kussens*, *Posters & prints* …. Beheer ze onder **Winkel → Categorieën**: voeg een categorie toe, geef haar een andere naam (haar producten gaan mee), zet haar onder een andere, verander de volgorde met de pijltjes of verwijder haar (haar producten en categorieën gaan naar de categorie erboven). Een product staat in één categorie; typ of kies die in het veld **Categorie** van het product.

Op de site toont het categoriemenu van een cataloguspagina de hoofdcategorieën; een hoofdcategorie met categorieën eronder klapt een paneel open met *Alle Kleding* en haar categorieën (op een telefoon zo breed als het menu). De pagina van een hoofdcategorie toont de producten van alle categorieën eronder, met die categorieën als rij boven de producten en een kruimelpad *Winkel › Kleding › Hoodies*. Productpagina's, de gestructureerde gegevens voor Google, de sitemap en de zoekfunctie volgen dezelfde boom. Een Productenblok dat één categorie toont, toont ook de categorieën eronder.

**Geïmporteerde producten delen zichzelf in.** Een product van een leverancier (dropshipping) komt in de categorie die bij zijn type hoort (Printfuls *HOODIE*, *T-SHIRT*, *MUG*, *STICKER*, het producttype van een Shopify-winkel …), in de standaardboom; een ontbrekende categorie wordt toegevoegd. **Producten in categorieën indelen** doet hetzelfde voor producten die nog in een oude platte categorie staan of er geen hebben, en gebeurt na de update één keer vanzelf voor producten van leveranciers. Een product waarvan je de categorie zelf koos, wordt nooit verplaatst. Zet het uit met *Geïmporteerde producten van leveranciers vanzelf in een categorie zetten*.

**In code.** De boom is de tabel `shop_categories` (`name`, `parent_id`, `sort`, `key` van de standaardboom, `names` per taal); de categorie van een product blijft haar naam in `products.category`, en `products.category_manual` is 1 als die met de hand gekozen is. `require('…/shop/categories')` geeft `tree()`, `namesUnder(name)`, `pathOf(name)`, `ensureKey('hoodies')`, `classify([type, title])` en `sortProducts()`; de instelling `shop_categories` is `{ auto: true }`. Een sitemodule die zelf producten importeert, stuurt `category_source: 'auto'` mee, zodat de eigen keuze van de eigenaar blijft.

## Kleuren op productkaarten

**Elke kleur als een eigen product** (standaard aan: Winkelinstellingen → *Producten in de winkel* → *Elke kleur als een eigen product tonen*). Een product in twee of meer kleuren krijgt een kaart per kleur in de winkel, de categorieën, Productenblokken en *Misschien ook leuk*: de foto van die kleur, de naam met de kleur (*Surfer hoodie – Black*), de prijzen van de maten van die kleur (*vanaf* alleen als de maten in prijs verschillen) en *Uitverkocht* als elke maat ervan op is. De link van de kaart opent de productpagina met die kleur gekozen (`?colour=Black`) en de knop **Kopen** opent op die kleur, de maat nog te kiezen. De productpagina zelf blijft één pagina met alle kleuren (het canonieke adres verandert niet). De aantallen per categorie, het aantal resultaten, sorteren (prijs, nieuwste), het maximum van een blok en de lijst voor zoekmachines (ItemList) tellen de kleurkaarten; het zoekvak boven de winkel vindt een kaart ook op kleur (*black hoodie*). Een product in één kleur, en een zonder kleuren, blijft één kaart. Met *Ook kleurnamen vertalen* aan (Vertalingen) tonen de kaarten en de kleurknoppen de gangbare kleuren in de taal van de pagina (*Zwart*).

Met de instelling uit is een product één kaart en zijn de kleuren kleine ronde stalen (hieronder).

**Elke telefoon als een eigen product** (standaard aan: *Elk model als een eigen product tonen*). De telefoons van een telefoonhoesje zijn zijn **Model** (niet zijn maat): de dropshipping-import noemt ze zo als elke "maat" een telefoon is (*iPhone 11*, *Samsung Galaxy S20*, *Pixel 7* …) of het product een telefoonhoesje is (*PHONE-CASE* bij Printful, de categorie *Phone cases*, *Clear Case for Samsung*), en eerder geïmporteerde producten zijn na de update één keer rechtgezet (alleen die waarvan alle maten telefoons zijn). Een hoesje krijgt dan een kaart per telefoon (*Pepecoin iPhone Case – iPhone 11*) en, als het in meerdere kleuren of afwerkingen is, per kleur en telefoon (*Snap case – Matte – iPhone 12*); de link (`?model=iPhone%2011`, `?colour=Matte&model=iPhone%2012`) en de knop **Kopen** openen met die telefoon gekozen. Maten worden nooit een eigen product. Onder *Producten in de winkel* heeft elke andere optie die je producten gebruiken een eigen vinkje (*Elke „Material” als een eigen product tonen*). Op de productpagina staan de telefoons onder *Model*, te kiezen zoals een maat; de zoekfunctie vindt een telefoon (*iphone 13 case* opent het hoesje met iPhone 13 gekozen). Voor zoekmachines is een model geen variatie die Google kent, dus staat het niet in `variesBy`; de naam van elke variant noemt het wel.

De stalen: een product met een kleuroptie toont zijn kleuren als kleine ronde stalen op elke productkaart (de catalogus, Productenblokken, *Misschien ook leuk*). Met de muis of het toetsenbord op een staal zie je de foto van die kleur; klikken of tikken kiest hem, zodat de links van de kaart de productpagina met die kleur openen en de knop **Kopen** op die kleur opent. Er staan er hoogstens acht, dan *+3*. De kleur komt van de leverancier als die er een geeft (de kleurcode van Printful, bewaard als `products.colour_hex`), anders van de naam (*Black*, *Navy Heather*, *Forest Green*, *Zwart* …).

## Vertalingen

Op een site in meer talen, of met producten in een andere taal dan de site (producten van leveranciers zijn meestal Engels), kan Claude de producten vertalen: de naam, korte beschrijving, beschrijving en zoektitel en -beschrijving. Stel het in onder **Winkelinstellingen → Vertalingen**:

1. Plak je Anthropic API-sleutel (console.anthropic.com → API keys). Een sleutel die al voor de livechat is opgeslagen, wordt gebruikt als je er geen plakt. De sleutel wordt versleuteld bewaard en nooit meer getoond.
2. Vink **Producten vertalen met Claude** aan (dat gaat vanzelf aan als je een sleutel opslaat) en kies **Alle producten vertalen**. De balk toont hoe ver het is.

Nieuwe en gewijzigde producten worden daarna vanzelf op de achtergrond vertaald, producten van leveranciers zodra ze geïmporteerd zijn; het houdt een import nooit op, en een product dat Claude niet lukte wordt later opnieuw geprobeerd. De beschrijving houdt haar HTML; merknamen, de naam van de site, de munt van de winkel (bijvoorbeeld Pepecoin, PEP), maten en kleurnamen blijven zoals ze zijn (voeg meer woorden toe bij *Woorden die blijven zoals ze zijn*). Het model is Claude Sonnet, tenzij je een ander invult.

De producteditor heeft een onderdeel **Vertalingen** met de teksten per taal. Wat je daar verandert is van jou: Claude overschrijft het nooit (gemarkeerd als *zelf geschreven*); maak een veld leeg om Claude het opnieuw te laten vertalen. Bezoekers zien het product in de taal van de pagina, en het origineel zolang er nog geen vertaling is. Uitgeschakeld gaat er niets naar Claude.

**In code.** De teksten staan in `shop_product_i18n` (`product_id`, `lang`, `name`, `summary`, `description`, `seo_title`, `seo_description`, `manual`). De instelling `shop_translate` is `{ enabled, auto, model, languages, keep, colours, source_lang }` (de sleutel alleen via de admin). `require('…/shop/translate').localize(rows, lang)` geeft productrijen in een taal.

## De winkelwagen en de kassa

De winkelwagen staat op `/cart`. De kassa heeft vijf stappen op één pagina: winkelwagen, gegevens, bezorging, betaling, en controleren en betalen. Hij laat zien hoeveel er nog nodig is voor gratis verzending, biedt bezorging aan de deur, naar een afhaalpunt of afhalen in je winkel, en kan klanten je voorwaarden laten accepteren. Na het betalen ziet de klant zijn bestelling op `/order/<code>` en krijgt hij een e-mail.

Hoe klanten betalen en hoe bestellingen bij ze komen: zie [Betalingen](payments.md) en [Verzenden en bezorgen](shipping-and-delivery.md).
