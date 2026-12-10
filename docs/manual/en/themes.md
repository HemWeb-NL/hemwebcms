# Make your own theme

A theme decides how your website looks: the HTML around every page (header, menu, footer), the styles, and optionally its own markup for blocks. Your pages and their content stay the same when you change themes.

**Do you need code?** Usually not. The 50 ready-made themes and the theme editor change every colour, the fonts, the edges, the cards, the buttons and the header, and take CSS of your own (see [Design](design.md)). Make a theme of your own when you want your own HTML: a different header, a footer with a newsletter, a hero laid out your way.

This guide builds **Harbour**, a calm theme for a restaurant or small business, with its own layout, its own hero and a look of its own for every built-in block. The complete, working theme ships with the XMS in `docs/examples/harbour` ([on GitHub](https://github.com/HemWeb-NL/hemwebcms/tree/main/docs/examples/harbour)); the XMS’s own tests run it with every version.

## 1. Where a theme lives

A theme is a folder in `themes/` of your site folder (next to `.env` and `modules/`, see [Build your own app](build-an-app.md#1-where-your-app-lives)):

```
my-site/
  themes/
    harbour/
      theme.js          what the theme is, and its layout
      assets/           its files, served at /theme/harbour/…
        style.css
        theme.js
        icon.svg
```

Restart the XMS after adding the folder. A site with themes of its own offers those under **Settings → Theme**; choose yours there. Themes are kept when the XMS is updated.

## 2. theme.js

```js
// themes/harbour/theme.js
'use strict';
module.exports = {
  name: 'Harbour',
  requires: '>=1.16.0',                                                  // the oldest XMS it works with
  menus: { main: 'Main menu', footer: 'Footer menu' },                   // the menus under Navigation
  regions: { announcement: 'Announcement bar', footer: 'Footer' },       // the fixed blocks the layout places
  templates: { default: 'Default', landing: 'Landing page (no menu)' },  // a choice per page, in Page settings

  layout(c) {
    return `<!doctype html> … ${c.content} …`;                           // the whole page (step 3)
  },

  blocks: { /* the theme's own markup for blocks (step 5) */ },
};
```

- **menus**: each key is a menu people fill under **Navigation**; the layout draws it with `c.nav('main')`.
- **regions**: fixed blocks the layout places with `c.fixed('footer')`. Make them under **Fixed blocks** with the same key; until then the editor shows where they go.
- **templates**: a page chooses one in **Page settings**; the layout reads it as `c.template`.

## 3. The layout

`layout(c)` returns the whole HTML page. `c` is the page’s context:

| In `c` | What it is |
|---|---|
| `c.content` | The page’s blocks, as HTML. Put it in `<main>`. |
| `c.head`, `c.foot` | What the XMS and its modules add: the editor, statistics, the cookie banner, the chat, the shop’s script. **Always** put `c.head` at the end of `<head>` and `c.foot` before `</body>`. |
| `c.title`, `c.description`, `c.noindex` | For `<title>`, the description and `robots`. |
| `c.site` | The site’s settings: `name`, `tagline`, `logo`, `language`, `email`, `phone`, `address` … |
| `c.lang`, `c.languages`, `c.homeHref` | The page’s language; the languages with a link to this page in each (`{ code, href, current }`); the home page. |
| `c.nav(menu)` | A menu as a tree: `[{ label, href, active, new_tab, children }]`. |
| `c.fixed(key)` | A fixed block as HTML. |
| `c.asset(file)` | The address of a file in `assets/`, with a version that changes when the file does (browsers may keep it for a year). |
| `c.t(text)` | The XMS’s own words (“Menu”, “Search”, “Cart”, “Skip to content”) in the page’s language. |
| `c.esc(text)` | Escapes text for HTML. Escape everything that comes from the site’s settings or menus. |
| `c.template`, `c.edit` | The page’s template; whether the page is open in the editor. |
| `c.searchHref`, `c.shopEnabled` | The search page (empty when search is off); whether the shop is on (show a cart). |
| `c.socialLinks` | The site’s pages on social media (**Settings → Social media**) as a row of icons for the footer; empty when there are none or the footer should not show them. |
| `c.page`, `c.extra` | The page itself; what a module hands its page (its own SEO data, for example). |

Harbour’s layout, shortened:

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

- A button with `data-consent-open` lets visitors change their cookie choice; the XMS shows it when there is a cookie banner.
- Scripts must be files (`<script src>`): the XMS’s Content Security Policy blocks inline scripts. Inline styles are fine.
- **Never link to the admin** from the site: no lock icon, no “Sign in” or “Admin” link in the header, the menu or the footer, and no “/admin” in a text. Visitors have no business there and a link tells bots where to knock; the people who run the site know the address. This is a strict rule for every HemWeb site.
- The full layout (logo, language switch, search and cart buttons, the landing template) is in the example.

## 4. The stylesheet

Every block of the XMS has the same markup in every theme, so your stylesheet gives them your look. Two parts make that easy.

**The variables.** The blocks read CSS variables. Set them and cards, packages, forms, products, the map and the shop take your colours, fonts and corners:

```css
:root {
  --red: #0F766E; --red-rgb: 15, 118, 110; --red-text: #0F766E; --btn-text: #FFFFFF;   /* the accent */
  --ink: #14213D; --ink-rgb: 20, 33, 61; --muted: #55607A;                              /* text */
  --page: #FBF7F0; --surface: #FFFFFF; --card: #FFFFFF;                                 /* backgrounds */
  --slab: #F1EADF; --slab-2: #F6F1E8; --line: #E4DCCD;
  --dark: #14213D; --on-dark: #FBF7F0;
  --radius: 6px; --wrap: 1120px; --shadow: 0 1px 2px rgba(20, 33, 61, .06), 0 8px 24px rgba(20, 33, 61, .06);
  --font: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  --font-head: Georgia, 'Times New Roman', serif; --head-weight: 700;
}
```

(The accent is called `--red` for historical reasons; it can be any colour. Keep `--btn-text` readable on it.)

**The built-in block styles.** The built-in theme’s `blocks.css` (cards, packages, FAQ, contact, map, forms, carousels) and `shop.css` (cart, checkout, account) work with these variables. Load them before your own stylesheet, as Harbour does: `/theme/hemweb/blocks.css` and `/theme/hemweb/shop.css`. Your stylesheet then styles the basics the blocks share:

| Class | What it is |
|---|---|
| `.wrap`, `.wrap-narrow` | The content width. |
| `.sec`, `.sec-slab`, `.sec-dark` | A block’s band, and its background styles. |
| `.sec-title`, `.sec-lead`, `.eyebrow`, `.lead` | Headings, intros and the small text above a heading. |
| `.btn`, `.btn-red`, `.btn-ghost`, `.btn-sm`, `.actions` | Buttons and a row of them. |
| `.b-hero`, `.b-hero__inner`, `.b-hero__media` | The built-in hero (unless the theme draws its own, step 5). |
| `.cards`, `.card`, `.card-link` | Cards. |
| `.product`, `.product__img`, `.product__badge`, `.price`, `.price-was` | Products. |
| `.closing` | The closing band (the fixed block *Closing call to action*). |
| `.faq`, `.prose` | Questions and answers; running text. |

Harbour’s `style.css` in the example styles all of them in about 150 lines; start from it.

## 5. Your own markup for a block

`blocks` in `theme.js` draws a block of the XMS your way. It gets the same data and fields, so nothing changes for the people who edit:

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

- `d` holds the block’s fields. The hero has `eyebrow`, `title`, `lead`, `button`, `secondary`, `image` and `style`; **Help → API reference → Blocks** (`GET /admin/api/block-types`) lists the fields of every block.
- `f(field, kind)` marks an element so people can click it in the editor (`kind`: `textarea`, `link`, `image`, `richtext`). In the editor it returns attributes even for an empty field, so `d.lead || f('lead')` keeps an empty field visible there; on the website it returns nothing.
- `h.esc` escapes text, `h.img(url, alt)` makes an image tag, `h.sanitizeHtml` cleans rich text.

Blocks of modules can be drawn the same way, by their type (`'booking-form'`).

## 6. Scripts and other files

Put them in `assets/` and link them with `c.asset('file')`. Harbour’s `theme.js` only opens the menu on phones:

```js
document.addEventListener('click', function (e) {
  var b = e.target.closest('.hb-menu');
  if (!b) return;
  var head = b.closest('.hb-head');
  head.classList.toggle('open');
  b.setAttribute('aria-expanded', head.classList.contains('open') ? 'true' : 'false');
});
```

Browsers may keep these files for a year: `c.asset()` adds a version that changes with the files, so always link them through it. A `favicon.svg` in `assets/` also answers `/favicon.ico`.

## 7. The blog

A theme can draw the blog’s overview and posts itself: `blog: { list(data, req), post(data, req) }`, each returning `{ html, title, description }` (or nothing, to use the blog’s own markup). `blog.styles: false` leaves out the blog’s stylesheet.

## 8. Checking your theme

- Make a test page with every block (**Pages → New page**, then add each kind) and look at it on a wide screen and a phone.
- Open the page in the editor and click every text: the fields must stay clickable.
- Check the shop (`/cart`, a product page, the checkout), the search page (`/search`), a blog post, a form with its error messages and the 404 page.
- Check the contrast of text on your colours (at least 4.5:1 for normal text).
- Switch the theme under **Settings → Theme** and back: your content stays.
- Search every page for `/admin`: there must be no link to the admin anywhere on the site.

## Starting from the built-in theme

To keep the 50 presets and the theme editor, start from the built-in theme instead: copy `themes/hemweb` from the XMS’s code into your site’s `themes/` under a new name (for example `themes/hemweb-acme`), set `name` in its `theme.js`, and change what you need. Your copy no longer gets the changes of new XMS versions to that theme, so keep your changes small.
