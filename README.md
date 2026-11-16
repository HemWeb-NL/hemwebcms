<img src="brand/hemweb-cms-light.svg" alt="Hemweb CMS" height="56">

# Hemweb CMS

A modular CMS by HemWeb: Node.js, Express, Socket.io and SQLite. Edit pages by clicking on them, work on the same page, email template or form together in real time, run a web shop with Mollie, and pick one of 50 themes.

## Quick start (production build)

```bash
cd dist
npm install --omit=dev --ignore-scripts   # dist/ has no lock file, so not npm ci
node server.js
```

Open `http://localhost:3000/admin`. On a fresh install the **setup wizard** starts. It asks for a one-time **setup code**, which is printed in the server log and saved in `data/setup-code.txt`, so only the owner of the server can complete it. The wizard then walks through your account, website details, theme (50 to choose from), starting content (example site or empty), features, email, Mollie and statistics.

Scripted installs can skip the wizard: set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` and the example site is installed automatically.

`--ignore-scripts` skips better-sqlite3's build step: the package ships prebuilt binaries for Windows, Linux and macOS, and without the flag npm looks for C++ build tools (Visual Studio on Windows) even though nothing gets compiled.

## Installed by HemWeb

Sites sold through HemWeb (hemweb.nl/cms) are installed by HemWeb's server setup script, which builds `dist/` from this repo on the customer's Windows server and writes a `.env` with `SETUP_TOKEN`, `HEMWEB_URL`, `HEMWEB_SITE_TOKEN`, `SITE_LANG`, `OWNER_NAME`, `OWNER_EMAIL` and the local mail server (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`). With those set, `src/modules/hemweb` switches on:

- `/setup?token=…` (the link in the welcome email) opens the wizard with the setup code filled in; no code is printed or saved. The wizard prefills the owner and language and skips the email step (the local mail server is used).
- After installing, the owner can set the site up with Claude: the wizard's chat goes to `POST /admin/api/hemweb/chat`, which relays to HemWeb, which has Claude answer on HemWeb's own machine.
- Claude changes the site only through `GET /api/setup/tools` and `POST /api/setup/actions` (Bearer `SETUP_TOKEN`): site details, theme, pages and blocks, home page, main menu and footer. Pages are published with a revision.
- "Done" (`POST /admin/api/hemweb/done`) tells HemWeb and locks the tools and the chat for good.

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

## Configuration (`.env`)

See `.env.example`. The important ones:

| Setting | Purpose |
|---|---|
| `SITE_URL` | Public https address (cookies, redirects, Mollie, emails) |
| `PASSWORD_PEPPER`, `APP_SECRET` | Generated into `data/secrets.json` if empty. **Back them up**: the pepper is needed to verify passwords and `APP_SECRET` decrypts stored API keys |
| `SESSION_IDLE_MINUTES`, `SESSION_MAX_HOURS` | Idle timeout (120) and absolute session lifetime (24) |
| `SESSION_IP_BINDING` | `subnet` (default), `strict` or `off` |
| `TRUST_PROXY` | Set when running behind nginx, IIS or a Cloudflare tunnel |

SMTP, Mollie, Google / Microsoft / Apple / Firebase sign-in and Google Analytics are all configured in the CMS itself.

## What's in it

- **Visual editing**: `/admin` opens the real page in an editor; click any text to type, click images to replace them, use `+` between blocks to add one. There is a desktop, tablet and mobile preview, plus draft → publish with version history.
- **Live collaboration** over websockets: pages, fixed blocks, email templates and every settings form are shared live documents. You see each other's typing, avatars and a name tag on the field someone is editing, and that field is locked for others. Pages autosave as drafts.
- **Pages and subpages** with drag and drop, **navigation menus** (nested), **fixed blocks** (shared header, footer and call-to-action content), a **media library**.
- **Webshop** with products, cart, checkout through the **Mollie** Payments API (webhook + status polling), orders, refunds and stock. API keys are encrypted at rest.
- **Mail**: SMTP settings, a visual **HTML email template designer** (click to edit, `{{variables}}`, sample data, test send) and a mail log. Order confirmations go through it.
- **Analytics**: built-in cookieless statistics (no IPs or cookies stored, daily-rotating hash) with live visitors, plus optional **Google Analytics 4** behind a consent banner (Consent Mode v2).
- **Roles and permissions (RBAC)**: granular permissions per module, user and role management, and the last administrator is protected.
- **Sign-in**: password, Google, Microsoft (Entra ID), Apple, or Firebase Authentication, plus account linking under *My account*.
- **Blocks** for hero, text, image, cards, call to action, FAQ, **contact details**, **map**, **packages** (price plans), **products** and **forms**. Cards, packages and products can be shown as a grid (1–6 next to each other), a carousel with arrows or a list, with their own layout on phones (below each other, two side by side, swipe carousel or sideways scroll).
- **Contact details** (email, phone, address, opening hours, KvK and VAT number) are entered once in the setup wizard or under *Settings* and used in the footer, on the contact page, on the map and in emails.
- **Forms**: a form builder (text, email, phone, long text, number, date, dropdown, choose one, choose several, consent tick box) with a ready-made contact form. Messages are stored, emailed to you with *reply to* the visitor, optionally confirmed to the visitor, and exportable to CSV. Spam is stopped with a signed time stamp, a hidden field and throttling, without a captcha. Forms work without JavaScript too.
- **Map** from Google Maps (by address) or OpenStreetMap (by coordinates), loaded only after the visitor clicks, with the contact details and a route link on top.
- **Links** in buttons, menus and text are chosen from a list of the site's pages, or typed as an own address.
- **Theme editor**: start from one of the 50 themes and change every colour (accent, page, cards, text, hero, closing band, header, footer, announcement bar), the hero effect, edges, cards, buttons, header, scroll animation, decoration, fonts, text and heading size, corner rounding, content width and add your own CSS. The preview updates while you type, text is kept readable automatically (WCAG AA), and every colour pair is checked.
- **English and Dutch**: the whole CMS (admin, setup wizard, editor, error messages) in English or Dutch. Every user picks their own language (EN/NL switch in the sidebar and on the sign-in screen). The texts the CMS writes on the website (forms, shop and cart, map, cookie banner, 404) follow the page's language, and a Dutch install gets Dutch system emails, a Dutch contact form and a Dutch example site. One dictionary: `src/i18n/nl.json`.
- **50 themes**: each one combines its own hero effect, section edges, card, button and header style, scroll animation, backdrop, typography and colours. Every pair differs in at least 5 of 11 style dimensions, and all text meets WCAG AA (tested).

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

## Extending

A module is a folder `modules/<name>/index.js` exporting `{ id, name, permissions, migrations, blocks, admin, setup(ctx) }`. It can add API routes, block types, admin screens, page hooks and its own migrations, and it can register live documents (`ctx.live.register` / `registerForm`).
