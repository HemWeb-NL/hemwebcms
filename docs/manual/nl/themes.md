# Je eigen thema maken

Een thema bepaalt hoe je website eruitziet: de HTML rond elke pagina (header, menu, footer), de opmaak, en eventueel eigen opmaak voor blokken. Je pagina’s en hun inhoud blijven hetzelfde als je van thema wisselt.

**Heb je code nodig?** Meestal niet. De 50 kant-en-klare thema’s en de thema-editor veranderen elke kleur, de lettertypen, de randen, de kaarten, de knoppen en de header, en nemen eigen CSS aan (zie [Ontwerp](design.md)). Maak een eigen thema als je eigen HTML wilt: een andere header, een footer met een nieuwsbrief, een hero op jouw manier.

Deze handleiding bouwt **Harbour**, een rustig thema voor een restaurant of kleine onderneming, met een eigen opbouw, een eigen hero en een eigen uiterlijk voor elk ingebouwd blok. Het complete, werkende thema zit bij de XMS in `docs/examples/harbour` ([op GitHub](https://github.com/HemWeb-NL/hemwebcms/tree/main/docs/examples/harbour)); de eigen tests van de XMS draaien het met elke versie.

## 1. Waar een thema staat

Een thema is een map in `themes/` van je sitemap (naast `.env` en `modules/`, zie [Je eigen app bouwen](build-an-app.md#1-waar-je-app-staat)):

```
mijn-site/
  themes/
    harbour/
      theme.js          wat het thema is, en zijn opbouw
      assets/           zijn bestanden, te vinden op /theme/harbour/…
        style.css
        theme.js
        icon.svg
```

Herstart de XMS nadat je de map hebt toegevoegd. Een site met eigen thema’s biedt die aan onder **Instellingen → Thema**; kies daar het jouwe. Thema’s blijven staan als de XMS wordt bijgewerkt.

## 2. theme.js

```js
// themes/harbour/theme.js
'use strict';
module.exports = {
  name: 'Harbour',
  requires: '>=1.16.0',                                                  // de oudste XMS waarmee het werkt
  menus: { main: 'Main menu', footer: 'Footer menu' },                   // de menu’s onder Navigatie
  regions: { announcement: 'Announcement bar', footer: 'Footer' },       // de vaste blokken die de opbouw plaatst
  templates: { default: 'Default', landing: 'Landing page (no menu)' },  // een keuze per pagina, in Pagina-instellingen

  layout(c) {
    return `<!doctype html> … ${c.content} …`;                           // de hele pagina (stap 3)
  },

  blocks: { /* de eigen opmaak van het thema voor blokken (stap 5) */ },
};
```

- **menus**: elke sleutel is een menu dat mensen vullen onder **Navigatie**; de opbouw tekent het met `c.nav('main')`.
- **regions**: vaste blokken die de opbouw plaatst met `c.fixed('footer')`. Maak ze onder **Vaste blokken** met dezelfde sleutel; tot die tijd toont de editor waar ze komen.
- **templates**: een pagina kiest er een in **Pagina-instellingen**; de opbouw leest hem als `c.template`.

## 3. De opbouw

`layout(c)` geeft de hele HTML-pagina terug. `c` is de context van de pagina:

| In `c` | Wat het is |
|---|---|
| `c.content` | De blokken van de pagina, als HTML. Zet het in `<main>`. |
| `c.head`, `c.foot` | Wat de XMS en zijn modules toevoegen: de editor, statistieken, de cookiebanner, de chat, het script van de winkel. Zet `c.head` **altijd** aan het eind van `<head>` en `c.foot` vóór `</body>`. |
| `c.title`, `c.description`, `c.noindex` | Voor `<title>`, de omschrijving en `robots`. |
| `c.site` | De instellingen van de site: `name`, `tagline`, `logo`, `language`, `email`, `phone`, `address` … |
| `c.lang`, `c.languages`, `c.homeHref` | De taal van de pagina; de talen met in elke taal een link naar deze pagina (`{ code, href, current }`); de startpagina. |
| `c.nav(menu)` | Een menu als boom: `[{ label, href, active, new_tab, children }]`. |
| `c.fixed(key)` | Een vast blok als HTML. |
| `c.asset(bestand)` | Het adres van een bestand in `assets/`, met een versie die verandert als het bestand verandert (browsers mogen het een jaar bewaren). |
| `c.t(tekst)` | De eigen woorden van de XMS (“Menu”, “Search”, “Cart”, “Skip to content”) in de taal van de pagina. |
| `c.esc(tekst)` | Maakt tekst veilig voor HTML. Doe dat met alles wat uit de instellingen of menu’s van de site komt. |
| `c.template`, `c.edit` | Het sjabloon van de pagina; of de pagina in de editor open staat. |
| `c.searchHref`, `c.shopEnabled` | De zoekpagina (leeg als zoeken uit staat); of de winkel aan staat (toon een winkelwagen). |
| `c.socialLinks` | De pagina’s van de site op sociale media (**Instellingen → Sociale media**) als een rij pictogrammen voor de footer; leeg als er geen zijn of de footer ze niet moet tonen. |
| `c.page`, `c.extra` | De pagina zelf; wat een module aan zijn pagina meegeeft (bijvoorbeeld eigen SEO-gegevens). |

De opbouw van Harbour, ingekort:

```js
  layout(c) {
    const { esc } = c;
    const T = c.t;
    const link = (it) => `<li${it.active ? ' class="on"' : ''}><a href="${esc(it.href)}"${it.active ? ' aria-current="page"' : ''}>${esc(it.label)}</a>${
      it.children.length ? `<ul>${it.children.map(link).join('')}</ul>` : ''}</li>`;
    const announcement = c.fixed('announcement');
    return `<!doctype html>
<html lang="${esc(c.lang || c.site.language || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(c.title)}${c.title !== c.site.name ? ' · ' + esc(c.site.name) : ''}</title>
${c.description ? `<meta name="description" content="${esc(c.description)}">` : ''}
${c.noindex ? '<meta name="robots" content="noindex">' : ''}
<link rel="icon" href="${c.asset('icon.svg')}" type="image/svg+xml">
<link rel="stylesheet" href="/theme/hemweb/blocks.css">
${c.shopEnabled ? '<link rel="stylesheet" href="/theme/hemweb/shop.css">' : ''}
<link rel="stylesheet" href="${c.asset('style.css')}">
${c.head}
</head>
<body class="tpl-${esc(c.template || 'default')}">
<a class="skip" href="#main">${T('Skip to content')}</a>
${announcement ? `<div class="hb-announce">${announcement}</div>` : ''}
<header class="hb-head">
  <div class="wrap hb-head__row">
    <a class="hb-brand" href="${esc(c.homeHref || '/')}"><span>${esc(c.site.name)}</span></a>
    <button class="hb-menu" type="button" aria-expanded="false" aria-controls="hb-nav">${T('Menu')}</button>
    <nav class="hb-nav" id="hb-nav" aria-label="${T('Main')}"><ul>${c.nav('main').map(link).join('')}</ul></nav>
  </div>
</header>
<main id="main">
${c.content}
</main>
<footer class="hb-foot">
  <div class="wrap">${c.fixed('footer')}</div>
  <div class="wrap">© ${new Date().getFullYear()} ${esc(c.site.name)}
    <button type="button" data-consent-open hidden>${T('Cookie settings')}</button></div>
</footer>
<script src="${c.asset('theme.js')}" defer></script>
${c.foot}
</body>
</html>`;
  },
```

- Met een knop met `data-consent-open` kunnen bezoekers hun cookiekeuze aanpassen; de XMS toont hem als er een cookiebanner is.
- Scripts moeten bestanden zijn (`<script src>`): het Content Security Policy van de XMS blokkeert scripts in de pagina zelf. Stijlen in de pagina mogen wel.
- **Link nooit naar de admin** vanaf de site: geen slotje, geen link “Inloggen” of “Beheer” in de header, het menu of de footer, en geen “/admin” in een tekst. Bezoekers hebben daar niets te zoeken en een link vertelt bots waar ze moeten aankloppen; wie de site beheert, kent het adres. Dit is een strikte regel voor elke HemWeb-site.
- De volledige opbouw (logo, taalkeuze, knoppen voor zoeken en winkelwagen, het landingssjabloon) staat in het voorbeeld.

## 4. De stylesheet

Elk blok van de XMS heeft in elk thema dezelfde HTML, dus je stylesheet geeft ze jouw uiterlijk. Twee dingen maken dat makkelijk.

**De variabelen.** De blokken lezen CSS-variabelen. Stel ze in, dan nemen kaarten, pakketten, formulieren, producten, de kaart en de winkel jouw kleuren, lettertypen en hoeken over:

```css
:root {
  --red: #0F766E; --red-rgb: 15, 118, 110; --red-text: #0F766E; --btn-text: #FFFFFF;   /* de accentkleur */
  --ink: #14213D; --ink-rgb: 20, 33, 61; --muted: #55607A;                              /* tekst */
  --page: #FBF7F0; --surface: #FFFFFF; --card: #FFFFFF;                                 /* achtergronden */
  --slab: #F1EADF; --slab-2: #F6F1E8; --line: #E4DCCD;
  --dark: #14213D; --on-dark: #FBF7F0;
  --radius: 6px; --wrap: 1120px; --shadow: 0 1px 2px rgba(20, 33, 61, .06), 0 8px 24px rgba(20, 33, 61, .06);
  --font: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  --font-head: Georgia, 'Times New Roman', serif; --head-weight: 700;
}
```

(De accentkleur heet om historische redenen `--red`; het kan elke kleur zijn. Houd `--btn-text` er goed leesbaar op.)

**De opmaak van de ingebouwde blokken.** De `blocks.css` van het ingebouwde thema (kaarten, pakketten, FAQ, contact, kaart, formulieren, carrousels) en `shop.css` (winkelwagen, afrekenen, account) werken met deze variabelen. Laad ze vóór je eigen stylesheet, zoals Harbour doet: `/theme/hemweb/blocks.css` en `/theme/hemweb/shop.css`. Je stylesheet maakt dan de basis op die de blokken delen:

| Klasse | Wat het is |
|---|---|
| `.wrap`, `.wrap-narrow` | De breedte van de inhoud. |
| `.sec`, `.sec-slab`, `.sec-dark` | De band van een blok, en zijn achtergrondstijlen. |
| `.sec-title`, `.sec-lead`, `.eyebrow`, `.lead` | Koppen, inleidingen en de kleine tekst boven een kop. |
| `.btn`, `.btn-red`, `.btn-ghost`, `.btn-sm`, `.actions` | Knoppen en een rij knoppen. |
| `.b-hero`, `.b-hero__inner`, `.b-hero__media` | De ingebouwde hero (tenzij het thema een eigen tekent, stap 5). |
| `.cards`, `.card`, `.card-link` | Kaarten. |
| `.product`, `.product__img`, `.product__badge`, `.price`, `.price-was` | Producten. |
| `.closing` | De afsluitende band (het vaste blok *Afsluitende call-to-action*). |
| `.faq`, `.prose` | Vragen en antwoorden; lopende tekst. |

De `style.css` van Harbour in het voorbeeld maakt ze allemaal op in ongeveer 150 regels; begin daarmee.

## 5. Eigen opmaak voor een blok

`blocks` in `theme.js` tekent een blok van de XMS op jouw manier. Het krijgt dezelfde gegevens en velden, dus voor de mensen die bewerken verandert er niets:

```js
  blocks: {
    hero(d, { f, h }) {
      const btn = (b, cls, name) => (b && b.url ? `<a class="btn ${cls}" href="${h.esc(b.url)}"${f(name, 'link')}>${h.esc(b.label || 'Read more')}</a>` : '');
      return `<section class="hb-hero">
  <div class="wrap hb-hero__inner">
    <div class="hb-hero__text">
      ${d.eyebrow || f('eyebrow') ? `<p class="hb-hero__eyebrow"${f('eyebrow')}>${h.esc(d.eyebrow)}</p>` : ''}
      <h1${f('title')}>${h.esc(d.title)}</h1>
      ${d.lead || f('lead') ? `<p class="hb-hero__lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
      <div class="actions">${btn(d.button, 'btn-red', 'button')}${btn(d.secondary, 'btn-ghost', 'secondary')}</div>
    </div>
    ${d.image ? `<figure class="hb-hero__img"${f('image', 'image')}>${h.img(d.image, '')}</figure>` : ''}
  </div>
</section>`;
    },
  },
```

- `d` bevat de velden van het blok. De hero heeft `eyebrow`, `title`, `lead`, `button`, `secondary`, `image` en `style`; **Help → API-referentie → Blokken** (`GET /admin/api/block-types`) geeft de velden van elk blok.
- `f(veld, soort)` markeert een element zodat mensen het in de editor kunnen aanklikken (`soort`: `textarea`, `link`, `image`, `richtext`). In de editor geeft het ook voor een leeg veld attributen terug, dus `d.lead || f('lead')` houdt een leeg veld daar zichtbaar; op de website geeft het niets terug.
- `h.esc` maakt tekst veilig, `h.img(url, alt)` maakt een afbeelding, `h.sanitizeHtml` maakt opgemaakte tekst schoon.

Blokken van modules kun je op dezelfde manier tekenen, met hun type (`'booking-form'`).

## 6. Scripts en andere bestanden

Zet ze in `assets/` en link ze met `c.asset('bestand')`. De `theme.js` van Harbour opent alleen het menu op telefoons:

```js
document.addEventListener('click', function (e) {
  var b = e.target.closest('.hb-menu');
  if (!b) return;
  var head = b.closest('.hb-head');
  head.classList.toggle('open');
  b.setAttribute('aria-expanded', head.classList.contains('open') ? 'true' : 'false');
});
```

Browsers mogen deze bestanden een jaar bewaren: `c.asset()` voegt een versie toe die met de bestanden verandert, dus link ze altijd daarmee. Een `favicon.svg` in `assets/` beantwoordt ook `/favicon.ico`.

## 7. De blog

Een thema kan het overzicht en de berichten van de blog zelf tekenen: `blog: { list(data, req), post(data, req) }`, die elk `{ html, title, description }` teruggeven (of niets, om de eigen opmaak van de blog te gebruiken). `blog.styles: false` laat de stylesheet van de blog weg.

## 8. Je thema controleren

- Maak een testpagina met elk blok (**Pagina’s → Nieuwe pagina**, voeg dan elke soort toe) en bekijk die op een breed scherm en een telefoon.
- Open de pagina in de editor en klik elke tekst aan: de velden moeten aanklikbaar blijven.
- Controleer de winkel (`/cart`, een productpagina, het afrekenen), de zoekpagina (`/search`), een blogbericht, een formulier met zijn foutmeldingen en de 404-pagina.
- Controleer het contrast van tekst op je kleuren (minstens 4,5:1 voor gewone tekst).
- Wissel het thema onder **Instellingen → Thema** en weer terug: je inhoud blijft.
- Zoek op elke pagina naar `/admin`: er mag nergens op de site een link naar de admin staan.

## Beginnen met het ingebouwde thema

Wil je de 50 voorinstellingen en de thema-editor houden, begin dan met het ingebouwde thema: kopieer `themes/hemweb` uit de code van de XMS naar `themes/` van je site onder een nieuwe naam (bijvoorbeeld `themes/hemweb-acme`), zet `name` in zijn `theme.js`, en verander wat je nodig hebt. Je kopie krijgt de wijzigingen van nieuwe XMS-versies aan dat thema niet meer, dus houd je wijzigingen klein.
