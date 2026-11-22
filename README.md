<img src="brand/hemweb-cms-light.svg" alt="HemWeb CMS" height="56">

# HemWeb CMS

A modular CMS by HemWeb: Node.js, Express, Socket.io and SQLite. Edit pages by clicking on them, work on the same page, email template or form together in real time, run a web shop (Mollie, Stripe, PayPal, Skrill, Tikkie, Rabo Smart Pay, ING Checkout, Revolut, bunq or bank transfer, with fees per payment method and a finance overview; labels and pick-up points through Sendcloud, MyParcel, PostNL or DHL), send newsletters, and pick one of 50 themes.

## Quick start (production build)

```bash
cd dist
npm install --omit=dev --ignore-scripts   # dist/ has no lock file, so not npm ci
node server.js
```

Open `http://localhost:3000/admin`. On a fresh install the **setup wizard** starts. It asks for a one-time **setup code**, which is printed in the server log and saved in `data/setup-code.txt`, so only the owner of the server can complete it. The wizard then walks through your account, website details, theme (50 to choose from), starting content (example site or empty), features, email, Mollie and statistics.

Scripted installs can skip the wizard: set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` and the example site is installed automatically.

HemWeb CMS needs **Node.js 22.13 or newer** and nothing else: the database is the SQLite built into Node (`node:sqlite`, see `src/core/sqlite.js`), and the other packages with a platform part (esbuild, sharp) come ready-made. An install never compiles anything, so it never needs Python or C++ build tools.

## Installed by HemWeb

Sites sold through HemWeb (hemweb.nl/cms) are installed by HemWeb's server setup script, which builds `dist/` from this repo on the customer's Windows server and writes a `.env` with `SETUP_TOKEN`, `HEMWEB_URL`, `HEMWEB_SITE_TOKEN`, `SITE_LANG`, `OWNER_NAME`, `OWNER_EMAIL` and the local mail server (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`). With those set, `src/modules/hemweb` switches on:

- `/setup?token=…` (the link in the welcome email) opens the wizard with the setup code filled in; no code is printed or saved. The wizard prefills the owner and language and skips the email step (the local mail server is used).
- After installing, the owner can set the site up with Claude: the wizard's chat goes to `POST /admin/api/hemweb/chat`, which relays to HemWeb, which has Claude answer on HemWeb's own machine.
- Claude changes the site only through `GET /api/setup/tools` and `POST /api/setup/actions` (Bearer `SETUP_TOKEN`): site details, theme, pages and blocks, home page, main menu and footer. Pages are published with a revision.
- "Done" (`POST /admin/api/hemweb/done`) tells HemWeb and locks the tools and the chat for good.
- The AI can also write site modules (`write_module`), from a small block to a whole web application (`src/modules/hemweb/apps.js`). A module with a `package.json` is a build job: `npm install --ignore-scripts` into `data/module-builds/`, `npm audit --omit=dev` (must be 0 vulnerabilities), `npm run build`, a test load, then it replaces `modules/<id>/` (the previous version is kept in `data/module-backups/` and comes back when the new one fails). The AI follows the job with `build_status`.
- A module may run an app in its own process: `app: { path: '/trade', start: ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1'] }`. The CMS starts it with its own Node.js on a free local port (`PORT`, `BASE_PATH`, `DATA_DIR`), restarts it after a crash (up to 5 times in 10 minutes), starts it again when the CMS restarts and passes the path, WebSockets included, to it; the CMS sign-in cookie is not passed on and cross-site posts stay blocked. Output: `data/module-logs/<id>.log` and `app_status`. Each app needs its own memory (a Next.js app about 150 MB). Tests: `test/module-apps.test.js`.
- In the public demo (`HEMWEB_DEMO=1`) no code is installed.

Without these variables nothing changes. Tests: `test/hemweb.test.js`.

## Development (readable source)

```bash
npm install
npm start                 # runs server.js from the source tree
npm test                  # 32 end-to-end tests
npm run build             # minified + obfuscated production build in dist/
npm run test:dist         # the same tests against the obfuscated build
```

The source tree is readable on purpose: migrations and modules must stay maintainable so older sites can always be upgraded. **What you deploy is `dist/`**: every server, theme and browser script there is minified and obfuscated (javascript-obfuscator: control-flow flattening, encoded string arrays, renamed identifiers). The bundled Firebase SDK is minified only.

**Every running site serves its browser JavaScript obfuscated too**, also when it runs from the source tree (a HemWeb server runs the central CMS checkout): `src/core/obfuscate.js` catches every JavaScript response (the CMS's admin and site scripts, themes, modules and the site's own files such as `/assets/js/…`), minifies and obfuscates it once per content in a worker thread with the same settings as the build, keeps it in `data/cache/js/` and serves it from there. A few seconds after start the scripts on disk are done in the background, so visitors hardly ever wait. Third-party bundles (`/admin/assets/vendor/`, `/socket.io/`), the generated `/admin/i18n.js` and files that are obfuscated already (the `dist/` build) pass through. `HEMWEB_OBFUSCATE=off` turns it off (for debugging); under `NODE_ENV=test` or `development` it is off unless `HEMWEB_OBFUSCATE=on`.

## Configuration (`.env`)

See `.env.example`. The important ones:

| Setting | Purpose |
|---|---|
| `SITE_URL` | Public https address (cookies, redirects, Mollie, emails) |
| `PASSWORD_PEPPER`, `APP_SECRET` | Generated into `data/secrets.json` if empty. **Back them up**: the pepper is needed to verify passwords and `APP_SECRET` decrypts stored API keys |
| `PASSWORD_SALT` | Optional: the site's salt for the browser-side password hash (32–128 hex characters). Used once, when the site has no salt yet (otherwise a random one is made and kept in the database). HemWeb gives every site its own salt and pepper, shared by its live, test and develop copies |
| `SESSION_IDLE_MINUTES`, `SESSION_MAX_HOURS` | Idle timeout (120) and absolute session lifetime (24) |
| `SESSION_IP_BINDING` | `subnet` (default), `strict` or `off` |
| `TRUST_PROXY` | Set when running behind nginx, IIS or a Cloudflare tunnel (or see *HTTPS of its own* below) |

SMTP, Mollie, Google / Microsoft / Apple / Firebase sign-in and Google Analytics are all configured in the CMS itself.

### HTTPS of its own (`HTTPS=on`)

A site that answers the internet itself, without nginx, IIS, Caddy or a Cloudflare tunnel in front, can have the CMS serve HTTPS (`src/core/https.js`, started by `server.js`):

| Setting | Purpose |
|---|---|
| `HTTPS=on` | Switch it on (off by default: plain HTTP on `PORT`) |
| `HTTPS_PORT`, `HTTP_PORT` | The TLS listener (443) and plain HTTP beside it (80; `off` for none). Plain HTTP answers Let's Encrypt's challenges, redirects (308) every name that has a certificate and serves a name that has none yet |
| `HTTPS_DOMAINS` | Names for one Let's Encrypt certificate, e.g. `example.com,www.example.com` |
| `ACME_AGREE=1`, `ACME_EMAIL` | Accept the Let's Encrypt subscriber agreement (without it nothing is ordered) and the account's contact |
| `ACME_STAGING`, `ACME_DIRECTORY_URL`, `ACME_RENEW_DAYS`, `ACME_AUTO_RENEW` | The staging CA or another ACME CA, renew below 30 days, `off` for no ordering by the server |
| `ACME_DIR` | Account and certificate (default `data/https/acme`: `accounts/acme-client.json`, `live/<first name>/privkey.pem` + `fullchain.pem`) |
| `HTTPS_CERT_DIR` | Certificates of your own (default `data/https/certs`): every `.crt`/`.pem` with a `.key` of the same name, used for the names in it, e.g. a self-signed certificate pinned with DANE |

The certificate is chosen per name (SNI) and read again when its file changes, so a renewal needs no restart. Ordering and renewing run in the server a few seconds after the start and every twelve hours, only when the certificate is due. Tests: `test/https.test.js`.

## What's in it

- **Visual editing**: `/admin` opens the real page in an editor; click any text to type, click images to replace them, use `+` between blocks to add one. **Drag images from your computer** onto the page: dropped on an image it replaces it, dropped on a block it adds image blocks above or below it (a red line shows where); image fields in the side panel take a dropped file too. E-mails get a JPEG/PNG copy of WebP images (`/uploads/email/<name>`), because Outlook on Windows cannot show WebP. There is a desktop, tablet and mobile preview, plus draft → publish with version history.
- **Live collaboration** over websockets: pages, fixed blocks, email templates and every settings form are shared live documents. You see each other's typing, avatars and a name tag on the field someone is editing, and that field is locked for others. Pages autosave as drafts.
- **Pages and subpages** with drag and drop, **navigation menus** (nested), **fixed blocks** (shared header, footer and call-to-action content), a **media library**. Uploaded images are converted to **WebP**, small images are enlarged (Lanczos 3 with light sharpening; default to at least 1600 px on the long side, at most ×2) and very large ones scaled down (default 2560 px). Photos are turned upright and their metadata (camera, GPS) is removed. The original is kept privately in `data/media-originals/` and can be downloaded from the image. **Optimise existing images** converts images uploaded earlier, rewrites their addresses in all content (pages, drafts, revisions, blocks, products, settings) and redirects the old address (301). The settings are under Media → Settings. Processing uses `sharp` (libvips, prebuilt for Windows, macOS and Linux). If it cannot load, images are stored as uploaded and the unit tests warn. Images over 100 megapixels are refused (`src/modules/media/images.js`, tests: `test/media-images.test.js`).
- **Webshop** with products, a five-step checkout, customer accounts, orders, refunds and stock; payments through Mollie, Stripe, PayPal, Skrill, Tikkie (ABN AMRO), Rabo Smart Pay, ING Checkout (Pay.), Revolut, bunq or bank transfer, with every payment method on or off, its own fees and a finance overview, and shipping labels, track & trace and pick-up points through Sendcloud, MyParcel, PostNL or DHL (see *Webshop* below). Keys are encrypted at rest.
- **Newsletter**: a sign-up block with confirmation by email, subscribers and lists, and news campaigns designed in the email designer (see *Newsletter* below).
- **Blog** (Admin → Blog): posts per language with a cover photo from the media library, a category, a summary, a publish date (posts dated in the future wait) and a rich text body (headings, lists, quotes, links, code and images, cleaned on save). The website gets `/blog` (`/<lang>/blog` on a site with several languages; the address is a setting) with category filters and pages, every post at `/blog/<slug>` with `BlogPosting` structured data and *More posts*, an RSS feed (`/blog/feed.xml`) and `/blog-sitemap.xml` (listed in robots.txt). Drafts can be previewed by editors (`?preview=1`). The **Blog: latest posts** block shows the newest posts on any page. With *Posts on CMS updates* on (Blog → Settings), every CMS update writes a post with what is new in that version, as a draft or published right away (`src/modules/blog`, tests: `test/blog.test.js`).
- **Mail**: SMTP settings, a visual **HTML email template designer** (click to edit, `{{variables}}`, sample data, test send) and a mail log. Order confirmations go through it.
- **Analytics**: built-in cookieless statistics (no IPs or cookies stored, daily-rotating hash) with live visitors, plus optional **Google Analytics 4** behind a consent banner (Consent Mode v2).
- **Roles and permissions (RBAC)**: granular permissions per module, user and role management, and the last administrator is protected.
- **Sign-in**: password, Google, Microsoft (Entra ID), Apple, or Firebase Authentication, plus account linking under *My account*.
- **Blocks** for hero, text, image, **video** (library or YouTube), **music**, cards, call to action, FAQ, **contact details**, **map**, **packages** (price plans), **products** and **forms**. Cards, packages and products can be shown as a grid (1–6 next to each other), a carousel with arrows or a list, with their own layout on phones (below each other, two side by side, swipe carousel or sideways scroll).
- **Contact details** (email, phone, address, opening hours, KvK and VAT number) are entered once in the setup wizard or under *Settings* and used in the footer, on the contact page, on the map and in emails.
- **Forms**: a form builder (text, email, phone, long text, number, date, dropdown, choose one, choose several, consent tick box) with a ready-made contact form. Messages are stored, emailed to you with *reply to* the visitor, optionally confirmed to the visitor, and exportable to CSV. Spam is stopped with a signed time stamp, a hidden field and throttling, without a captcha. Forms work without JavaScript too.
- **Map** from Google Maps (by address) or OpenStreetMap (by coordinates), loaded only after the visitor clicks, with the contact details and a route link on top.
- **Links** in buttons, menus and text are chosen from a list of the site's pages, or typed as an own address.
- **Theme editor**: start from one of the 50 themes and change every colour (accent, page, cards, text, hero, closing band, header, footer, announcement bar), the hero effect, edges, cards, buttons, header, scroll animation, decoration, fonts, text and heading size, corner rounding, content width and add your own CSS. The preview updates while you type, text is kept readable automatically (WCAG AA), and every colour pair is checked.
- **English and Dutch**: the whole CMS (admin, setup wizard, editor, error messages) in English or Dutch. Every user picks their own language (EN/NL switch in the sidebar and on the sign-in screen). The texts the CMS writes on the website (forms, shop and cart, map, cookie banner, 404) follow the page's language, and a Dutch install gets Dutch system emails, a Dutch contact form and a Dutch example site. One dictionary: `src/i18n/nl.json`.
- **50 themes**: each one combines its own hero effect, section edges, card, button and header style, scroll animation, backdrop, typography and colours. Every pair differs in at least 5 of 11 style dimensions, and all text meets WCAG AA (tested).

## Video and music (Media, the Video and Music blocks)

Videos and sound files live in the same media library as images (`src/modules/media/av.js`, blocks in `src/modules/blocks/media-blocks.js`):

- **Uploading**: drop videos (MP4, WebM, MOV) and music (MP3, M4A/AAC, Ogg/Opus, WAV, FLAC) on the media library, in a picker, on a video or sound field in the side panel, or on the page in the editor: between blocks a video becomes a Video block and sound files become one Music block with a track each. Files are recognised by their content, not their name (a renamed web page, a HEIC photo or an MKV is refused), stream straight to disk with a progress bar, and are served with Range requests so visitors can skip ahead. The largest file is a setting (default 512 MB, 10–4096; Media → *Change*); a proxy in front of the CMS may have a lower limit of its own. Subtitles are WebVTT files (`.vtt`), cleaned of scripts.
- **Thumbnails**: the browser reads the length and size of a video before uploading and makes a thumbnail straight away from a frame about a tenth in, skipping black, white and flat frames. In the media library a video's dialog plays it and lets you *Generate automatically* again, *Choose a frame* (a strip of 12 frames), *Use the frame in the player* (pause anywhere), upload an image (or drop one on the thumbnail), take one from the library, or remove it. Frames are taken in the browser and stored as WebP; a thumbnail belongs to its video, is not listed separately and is deleted with it.
- **Video block**: a video from the library or a YouTube video; thumbnail (empty: the video's own), title, caption, shape (as the video, 16:9, 4:3, 1:1, 9:16, 21:9; upright videos are narrowed), width (narrow to full width), start time, autoplay (always muted, which browsers require), repeat, without sound, controls, and subtitles with their language.
- **YouTube**: paste any address (`watch?v=`, `youtu.be`, Shorts, embed, live, with `t=1m30s`). Its title and largest thumbnail are fetched and the thumbnail is stored on this site, so by default visitors only see a play button and contact YouTube after a click (privacy-enhanced `youtube-nocookie.com` player, no related videos from other channels). *Right away* embeds the player directly. `HEMWEB_YOUTUBE_IMG` and `HEMWEB_YOUTUBE_OEMBED` point elsewhere (tests).
- **Music block**: heading, intro, cover and tracks (title, artist; empty title: the file name) with their length; one plays at a time, the next one follows (optional) and downloading can be allowed.
- Tests: `test/video-audio.test.js`; the CMS's own tests check file recognition, YouTube addresses, the blocks, and upload → stream → thumbnail → delete.

## Webshop (Orders, Products, Customers, Payments, Finance, Shop settings)

The shop module is `src/modules/shop`: payments in `payments/`, shipping connections in `shipping/`, labels and pick-up points in `shipments.js`, customer accounts in `customers.js`, the shop's pages in `pages.js` and the checkout script in `public/shop/shop.js`.

- **Payment providers** (Shop → Payments → Providers): **Mollie** (iDEAL, cards, Bancontact, Apple Pay, Klarna …), **Stripe** (Checkout: cards, iDEAL, Apple Pay, Google Pay …), **PayPal** on its own (Orders v2, captured when the customer comes back or on the webhook), **Skrill** (Quick Checkout; status messages checked with the MD5 signature, the pay-to address and the amount; with the MQI password the CMS can ask Skrill itself), **Tikkie** (ABN AMRO Tikkie API v2: a payment request; Tikkie sends nobody back, so the order page shows the Tikkie link and follows the status; testing the sandbox details makes the sandbox app token; notifications are registered on a public site; refunds per payment), **Rabo Smart Pay** (formerly OmniKassa: order announcement, the signed return `order_id,status,signature` (HMAC-SHA512 with the signing key) and the signed webhook followed by the status pull; Rabobank allows no polling, refunds in the Smart Pay dashboard), **ING Checkout (Pay.)** (ING has no shop API of its own: ING Checkout runs on Pay.'s Order API with test mode as `integration.test`; the exchange is answered with `TRUE`), **Revolut Business** (Merchant API hosted checkout; testing the details on a public site registers the webhook and stores its signing secret; `Revolut-Signature` is checked with a five-minute window; refunds in parts) and **bunq** (a bunq.me link per order; the CMS makes its RSA key pair, installation, device and session once, keeps them encrypted, signs every request with a body and starts a new session when bunq ends it; callbacks for `BUNQME_TAB`) and **bank transfer** (IBAN checked; the customer gets the account and the reference on the order page and by email; you choose *Mark as paid*). Every provider has its own test and live details and a *Test* button. Stripe and Revolut status messages are only accepted with a valid signature; for the others the CMS asks the provider itself. Refunds go through Mollie, Stripe, PayPal, Tikkie and Revolut from the order; the others are refunded in your own account and then marked as refunded.
- **Payment methods and fees** (Shop → Payments): every method of every provider on or off on its own (the provider's own page is on by default; iDEAL, cards, Bancontact, PayPal … go straight to one method where the provider allows it: Mollie, Stripe, Rabo Smart Pay, Pay.), a name at checkout, the order at checkout and the order amounts it is offered for. Per method you enter the provider's commission (a fixed amount and/or a percentage) and choose who pays it: **included in the price** (only recorded) or **the customer at checkout** as *payment costs*, raised so that the percentage over the costs is covered too (`(fixed + p × amount) / (1 − p)`, with VAT like shipping). The screen shows what each method costs on an example order and warns about the PSD2 surcharge ban. Every order keeps the method, the costs charged and the commission of that moment (`payment_option`, `payment_fee_cents`, `payment_cost_cents`).
- **Refunds** (an order → *Refund…*): for every payment type, the whole amount or a part, with a reason. Through the provider where its API allows it (Mollie, Stripe, PayPal, Tikkie, Revolut, Skrill with the MQI password, ING Checkout/Pay. and bunq, which pays back to the account the customer paid from), or recorded by hand when you paid it back yourself (bank transfer, Rabo Smart Pay, whose refund API needs a signed client certificate). Every refund is kept on the order (`order_refunds`, `refunded_cents`); the order becomes *refunded* once all of it went back; a refund made in the provider's own dashboard is recorded when the provider reports it. The customer gets the **Order refunded** email (Mail → Email templates; you can skip it per refund), next to **Order paid** (payment received) and **Order shipped** (track & trace).
- **Finance** (Shop → Finance): revenue, payment costs paid by customers, refunds, commission and net revenue (revenue − refunds − commission) for a period (this month, last month, quarter, year or your own dates; live, test or both), per payment method, per day or month and per order, refunds apart (their commission still counts), and a CSV export. Orders from before 1.12 have no recorded commission: it is estimated with the current rates and marked ≈.
- **Checkout** in five steps (cart → details → delivery → payment → check and pay) on one page, with the browser's back button, a free-shipping meter, delivery to the door, to a carrier's pick-up point or pick-up at your own shop, the countries you deliver to, and terms you can require.
- **Customer accounts** (`/account`): register at checkout or on the account page, sign in with a password or with **Google, Microsoft or Apple** (the same login providers and redirect addresses as the CMS, Admin → Login providers), saved addresses, order history, a new password by email, an email confirmation that links earlier guest orders, and deleting the account (orders stay, without the account). You can switch accounts off, or require one to order. Customers are listed under Shop → Customers.
- **Shipping** (Shop settings → Shipping): **Sendcloud** (API v3) and **MyParcel** cover PostNL, DHL, DPD, UPS, GLS and more with one account; **PostNL** and **DHL Parcel** connect directly with your own contract (sandbox / test environment switch). From a paid order you *Make shipping label*: the label opens as a PDF, the order becomes *shipped* and the customer gets the track & trace link (email template *Order shipped*); the order page shows the parcel's status. Weights come from the products (or a default weight). Sendcloud status messages are checked with the `Sendcloud-Signature`; MyParcel's status address is registered when you test the connection; PostNL and DHL are asked every two hours (`HEMWEB_SHIP_POLL_MS`). A delivered parcel completes the order. With **pick-up points** switched on, customers search points near their postal code at checkout (from the connection you choose, with its own price); the point is checked on the server and the label goes to that point.
- Tests: `test/shop-checkout.test.js` (payments against `test/fixtures/pay-mock.js`, accounts, Google sign-in), `test/shop-payment-methods.test.js` (methods, fees, finance, and Tikkie, Rabo Smart Pay, Pay., Revolut and bunq against `test/fixtures/bank-pay-mock.js`; point the CMS at it with `HEMWEB_TIKKIE_API`, `HEMWEB_RABO_API`, `HEMWEB_PAYNL_API`, `HEMWEB_PAYNL_REST`, `HEMWEB_REVOLUT_API` and `HEMWEB_BUNQ_API`) and `test/shop-shipping.test.js` (all four shipping connections against `test/fixtures/ship-mock.js`). `node test/fixtures/pay-mock.js` and `node test/fixtures/ship-mock.js` start them by hand; point the CMS at them with `HEMWEB_STRIPE_API`, `HEMWEB_PAYPAL_API`, `HEMWEB_SKRILL_PAY`, `HEMWEB_SKRILL_MQI`, `HEMWEB_SENDCLOUD_API`, `HEMWEB_MYPARCEL_API`, `HEMWEB_POSTNL_API` and `HEMWEB_DHL_API`. The PostNL and DHL connections follow their API documentation; try them with a sandbox key before going live.

### Local selling (Shop → Delivery & opening hours)

For shops that deliver themselves, such as a drinks shop (`src/modules/shop/local.js`, tests: `test/shop-local.test.js`):

- **Opening hours** per weekday (two time ranges a day; a range may run past midnight, such as 20:00–02:00), different days (holidays: no times is closed) and the time zone. With **Customers can only order while the shop is open**, visitors can still look around and fill their cart, but the cart says when they can order again ("We are closed right now. You can order again tomorrow at 16:00.", or your own text) and the server refuses checkouts while closed. `GET /shop-api/hours` gives the state. The **Opening hours** block shows the week, the different days and "Open now, until 23:00"; the Contact details block uses these hours when Settings has no text of its own.
- **Delivery areas**: four-digit postal code ranges per place (a smaller range inside a bigger one wins, so Ypenburg before The Hague), each switchable. With **Deliver only within these areas**, the checkout refuses other postal codes. The **Delivery check** block lets visitors check their postal code (works without JavaScript) and can show a **map**: the postal code areas (CBS through PDOK, CC BY 4.0) inside the map area you set are fetched once into `data/cache/` and drawn as an SVG on the server, without map tiles or scripts.
- **Minimum age**: an age question over every page (remembered in the functional cookie `hw_age`), the date of birth at checkout (younger customers cannot order) and a tick that they will show their ID at delivery. The admin's order shows the date of birth and age.
- **Address lookup** (the Netherlands): postal code + house number fill in the street and city from PDOK Locatieserver (the government's free address service, no key). The server checks the address again at checkout, including the addition (4A, 12-2); when PDOK cannot be reached, the customer's own street and city are used. `HEMWEB_PDOK_URL` and `HEMWEB_PC4_URL` point elsewhere (tests).
- **Phone required**, for the delivery.
- Products get a **deposit** (charged on top, shown per product, in the cart, on the order, in e-mails and passed to Stripe and PayPal as a line of its own), the **number of items** in the package with **the name of one item** ("€ 1.87 per bottle") and a **brand** (shown above the name and given to search engines). Product pages carry schema.org product data and "You save …" for products on sale.
- The **Products** block can let visitors **search, filter by category and sort** (popular, price, name, offers first), through the address (`?q=&cat=&sort=`), so it works without JavaScript and can be linked to.

### A site on the CMS: Bier Baas Delft (`sites/bierbaasdelft`)

`sites/bierbaasdelft` is a complete site that runs on this CMS: its own folder with `data/`, `.env` and a site module (`modules/bierbaas`). Start it with `npm run start:bierbaas` (port 3100 by default; see its README). On an empty site the module imports the old Bier Baas Delft shop once: 44 products with photos, deposit and price per bottle, 5 categories as pages, 31 delivery areas with the map, opening hours, 18+, address lookup, the Delft blue theme, menus and pages. It adds the photo header with the postal code check, category tiles, a page per place (`/bezorgen/delft`), a sitemap and permanent redirects from the old addresses (`/bier/…`, `/winkelmand`, `/afrekenen`, …). Tests: `test/site-bierbaasdelft.test.js`.

## Newsletter (Mail → Campaigns, Subscribers)

`src/modules/newsletter`, screens in `public/admin/newsletter-admin.js`:

- **Sign-up block** (*Newsletter sign-up*): email (and optionally name), a consent tick box with your text and privacy link, optionally a choice of lists; band, card or one-line layout. Spam is stopped like in forms (signed time stamp, hidden field, throttling). Every new address gets a **confirmation mail** (double opt-in, template *Newsletter: confirm subscription*); the answer is the same for known and unknown addresses. The consent text, page and time are stored with the subscriber.
- **Subscribers and lists**: search and filter, add by hand (with a confirmation mail, or ticked as *gave permission*), import a CSV (people who unsubscribed are never added again), export to CSV, lists (public ones can be chosen in the block; new subscribers join the default list). Shop customers who tick *Send me news* get the confirmation mail; unticking it unsubscribes them.
- **Campaigns**: a campaign's design is an email template (key `campaign_<id>`, not listed under Email templates), so it is made in the visual email designer and can start from one of your templates. Choose the lists, send a test, send now or schedule; it goes out in the background at the speed you set (emails per minute) through Mail → SMTP settings, with progress, failures, pause, continue and stop. Every mail has an unsubscribe link and a *view in your browser* link (added at the bottom when the design has no `{{unsubscribe_url}}`), and the `List-Unsubscribe` / `List-Unsubscribe-Post` headers for the one-click unsubscribe button of Gmail, Outlook and Apple Mail. The unsubscribe link in the mail shows a confirmation button first, so link scanners cannot unsubscribe anyone. Variables: `{{subscriber.name}}`, `{{subscriber.first_name}}`, `{{subscriber.email}}`, `{{unsubscribe_url}}`, `{{webview_url}}`.
- Tests: `test/newsletter.test.js` (`HEMWEB_NEWS_TICK_MS` sets how often the sender runs).

## Webmail (Mail → Webmail)

Read and send email in the CMS (`src/modules/webmail`, IMAP with `imapflow`, reading with `mailparser`, sending with `nodemailer`):

- **Mailboxes** belong to a CMS user and can be shared with other users (`webmail.use`). Users with `webmail.manage` set up and share mailboxes for others, but only read the ones that are theirs or shared with them. The passwords are stored encrypted (AES-256-GCM), never sent back to the browser, and every change is in the security log. "Test the connection" checks incoming and outgoing mail before saving. A new mailbox is filled in from the site's own mail server where possible (`IMAP_HOST`, Mail → SMTP settings).
- **Reading**: folders (Inbox, Drafts, Sent, Archive, Junk and Trash recognised in English and Dutch, plus your own; create, rename, delete), a list of 50 per page with search (subject, sender, recipients, text) and filters (unread, flagged), drag messages onto a folder, select several, mark as read/unread, flag, move, junk, delete to the trash, empty trash/junk, mark a folder as read. A message is shown in a sandboxed frame with a strict policy (no scripts, no forms, no frames); it is also cleaned on the server. Images from the internet stay hidden until you ask, so senders can't see that you opened it. Attachments are always a download, and the original message can be downloaded (.eml).
- **Writing**: new, reply, reply all and forward (with the original attachments), rich text, an **email template** around your message (the template's design with your text where it has `{{message}}`, or above its footer; *Webmail: letter in the house style* is ready-made; *Preview* shows the result; variables `{{recipient.name}}`, `{{sender.name}}`), attachments (20 MB per file, 25 MB together, drop them on the window), a signature, suggestions from addresses you used, drafts in the Drafts folder, sending through the mailbox's own SMTP server or the site's, a copy in Sent (Bcc kept only there), the original marked as answered.
- **Live**: a watcher per mailbox (IMAP IDLE) gives a notification (the bell) and updates the screen when new mail arrives; the menu shows the number of unread messages. Keyboard: `c` write, `r` reply, `a` reply all, `f` forward, `j`/`k` next/previous, `s` flag, `u` unread, `Delete` delete, `/` search, `Ctrl`+`Enter` send.
- Phones get one pane at a time. `HEMWEB_WEBMAIL_NO_WATCH=1` switches the watchers off; `HEMWEB_IMAP_ALLOW_SELF_SIGNED=1` accepts self-signed certificates for every mailbox (or tick it per mailbox).
- Tests: `test/webmail.test.js` runs against `test/fixtures/mail-server.js`, a small IMAP + SMTP server in memory (`node test/fixtures/mail-server.js` starts one for trying webmail by hand). The in-CMS tests check every mailbox's connection, the message cleaning and that passwords are encrypted.

## Security

- **Passwords** are hashed in the browser (PBKDF2-SHA256, 50 000 iterations), then server side with an HMAC pepper, a per-user random salt and scrypt (N=32768). The server rejects plaintext.
- **Sessions** use a 256-bit token in an `HttpOnly`, `SameSite=Strict` cookie (`__Host-` prefixed on https). Only its hash is stored. Sessions are bound to the browser and IP subnet, rotated every 15 minutes, expire on idle and absolute timeouts, and a new session is created at every sign-in (no fixation). Stolen cookies are rejected and logged.
- **CSRF**: a per-session token header (constant-time compared) plus an Origin/Referer check on every state-changing request, including sign-in and checkout. OAuth uses state + nonce + PKCE with a browser-bound state cookie.
- **Websockets** require a valid session and the same origin, and permissions are re-checked on every message.
- **Headers**: strict CSP (no inline scripts), `frame-ancestors 'self'`, `nosniff` and HSTS in production. Rich text is sanitised, uploads are checked by file signature, and login and setup attempts are throttled.
- **Security log**: sign-ins, failures, rejected sessions, CSRF and cross-site blocks (*Users → Security log*).
- **Dependencies**: `npm audit` reports 0 vulnerabilities.

## Updating a site (versioned migrations)

Replace the CMS files with a newer `dist/` and restart, keeping `data/`, `.env`, `themes/` (your own) and `modules/`. On start the CMS:

1. refuses to run on a database written by a *newer* CMS (no silent downgrade),
2. backs the database up to `data/backups/cms-<from>-to-<to>-<time>.sqlite`,
3. applies every pending schema **and content** migration in version order (1.0.0 → 1.1.0 → 1.2.0 → 1.3.0), each in a transaction.

`npm run migrate -- --status` shows the state, `--dry-run` lists what would run, `--to 1.2.0` stops at a version, and `--create-admin you@example.com` adds an administrator. The tests build a real 1.0.0 site (old block format, old role names) and verify the upgrade.

### Updating from the CMS (System → CMS updates)

The CMS can update itself to the newest version of its repository (`src/modules/updates`, `src/core/updater.js`):

1. **Check**: the newest commit of the branch (on GitHub also its version and message). Checked daily; a new version becomes a notification. Installing at night (04:00) can be switched on.
2. **Update now** (a background job with a live log): `git clone --depth 1` (or the GitHub tarball when git is missing), `npm ci --ignore-scripts`, `npm run build`, `npm install --omit=dev --ignore-scripts` in the new `dist/`, a check that the packages load, and a **trial start** of the new version on a copy of the database (migrations run on the copy; the home page and the CMS must open). Older versions are refused.
3. The new version is staged in `data/cms-update/` and the CMS restarts (the Windows service starts it again). At the very start, before anything is loaded, `server.js` puts the new files in place. The old files go to `data/cms-backups/<version>-<time>/`. Kept: `data/`, `.env`, `modules/` and themes the new version does not bring.
4. The new version confirms once it listens. If it does not start three times in a row, the previous files are put back automatically. **Restore previous version** does the same by hand.

Settings: repository, branch and an access token for a private repository (stored encrypted), or `CMS_REPO_URL`, `CMS_REPO_BRANCH`, `CMS_REPO_TOKEN` in `.env`; the default is `https://github.com/HemWebNL/hemwebcms` (`main`). A site that runs from a git checkout is updated with `git pull --ff-only` and `npm ci`. `HEMWEB_UPDATE_CHECK=off` switches the daily check off. Tests: `test/cms-update.test.js`.

### The CMS and the website apart (System → CMS updates, System → Website updates)

A site can be a project of its own: its code in its own git repository (`HEMWEB_ROOT`), the CMS in its own checkout next to it (its public files and built-in themes are used from there). The two are then updated apart, each with its own check, log and rollback:

- **CMS updates** update the CMS's checkout (`git pull --ff-only` and `npm ci` there, then a restart).
- **Website updates** (`src/modules/updates/site.js`) update the site's repository: fetch + fast-forward only (never over changes made on the server), `npm install` when its packages changed, a restart; when the site does not start three times, the previous commit is put back. Repository, branch, token or deploy key in the CMS, or `SITE_REPO_URL`, `SITE_REPO_BRANCH`, `SITE_REPO_TOKEN`, `SITE_REPO_DEPLOY_KEY`.
- `HEMWEB_SITE_DIR`: when whoever starts the CMS runs a **build** of the site (HemWeb's own site: the hemweb repository is exported into a run folder at every start), this names the repository the website updates work on; `HEMWEB_ROOT` stays the build. Tests: `test/site-update.test.js`.

## Extending

A module is a folder `modules/<name>/index.js` exporting `{ id, name, permissions, migrations, blocks, admin, setup(ctx) }`. It can add API routes, block types, admin screens, page hooks and its own migrations, and it can register live documents (`ctx.live.register` / `registerForm`).
