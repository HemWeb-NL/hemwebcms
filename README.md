<img src="brand/hemweb-cms-light.svg" alt="HemWeb CMS" height="56">

# HemWeb CMS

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

## Configuration (`.env`)

See `.env.example`. The important ones:

| Setting | Purpose |
|---|---|
| `SITE_URL` | Public https address (cookies, redirects, Mollie, emails) |
| `PASSWORD_PEPPER`, `APP_SECRET` | Generated into `data/secrets.json` if empty. **Back them up**: the pepper is needed to verify passwords and `APP_SECRET` decrypts stored API keys |
| `PASSWORD_SALT` | Optional: the site's salt for the browser-side password hash (32–128 hex characters). Used once, when the site has no salt yet (otherwise a random one is made and kept in the database). HemWeb gives every site its own salt and pepper, shared by its live, test and develop copies |
| `SESSION_IDLE_MINUTES`, `SESSION_MAX_HOURS` | Idle timeout (120) and absolute session lifetime (24) |
| `SESSION_IP_BINDING` | `subnet` (default), `strict` or `off` |
| `TRUST_PROXY` | Set when running behind nginx, IIS or a Cloudflare tunnel |

SMTP, Mollie, Google / Microsoft / Apple / Firebase sign-in and Google Analytics are all configured in the CMS itself.

## What's in it

- **Visual editing**: `/admin` opens the real page in an editor; click any text to type, click images to replace them, use `+` between blocks to add one. **Drag images from your computer** onto the page: dropped on an image it replaces it, dropped on a block it adds image blocks above or below it (a red line shows where); image fields in the side panel take a dropped file too. E-mails get a JPEG/PNG copy of WebP images (`/uploads/email/<name>`), because Outlook on Windows cannot show WebP. There is a desktop, tablet and mobile preview, plus draft → publish with version history.
- **Live collaboration** over websockets: pages, fixed blocks, email templates and every settings form are shared live documents. You see each other's typing, avatars and a name tag on the field someone is editing, and that field is locked for others. Pages autosave as drafts.
- **Pages and subpages** with drag and drop, **navigation menus** (nested), **fixed blocks** (shared header, footer and call-to-action content), a **media library**. Uploaded images are converted to **WebP**, small images are enlarged (Lanczos 3 with light sharpening; default to at least 1600 px on the long side, at most ×2) and very large ones scaled down (default 2560 px). Photos are turned upright and their metadata (camera, GPS) is removed. The original is kept privately in `data/media-originals/` and can be downloaded from the image. **Optimise existing images** converts images uploaded earlier, rewrites their addresses in all content (pages, drafts, revisions, blocks, products, settings) and redirects the old address (301). The settings are under Media → Settings. Processing uses `sharp` (libvips, prebuilt for Windows, macOS and Linux). If it cannot load, images are stored as uploaded and the unit tests warn. Images over 100 megapixels are refused (`src/modules/media/images.js`, tests: `test/media-images.test.js`).
- **Webshop** with products, cart, checkout through the **Mollie** Payments API (webhook + status polling), orders, refunds and stock. API keys are encrypted at rest.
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

## Webmail (Mail → Webmail)

Read and send email in the CMS (`src/modules/webmail`, IMAP with `imapflow`, reading with `mailparser`, sending with `nodemailer`):

- **Mailboxes** belong to a CMS user and can be shared with other users (`webmail.use`). Users with `webmail.manage` set up and share mailboxes for others, but only read the ones that are theirs or shared with them. The passwords are stored encrypted (AES-256-GCM), never sent back to the browser, and every change is in the security log. "Test the connection" checks incoming and outgoing mail before saving. A new mailbox is filled in from the site's own mail server where possible (`IMAP_HOST`, Mail → SMTP settings).
- **Reading**: folders (Inbox, Drafts, Sent, Archive, Junk and Trash recognised in English and Dutch, plus your own; create, rename, delete), a list of 50 per page with search (subject, sender, recipients, text) and filters (unread, flagged), drag messages onto a folder, select several, mark as read/unread, flag, move, junk, delete to the trash, empty trash/junk, mark a folder as read. A message is shown in a sandboxed frame with a strict policy (no scripts, no forms, no frames); it is also cleaned on the server. Images from the internet stay hidden until you ask, so senders can't see that you opened it. Attachments are always a download, and the original message can be downloaded (.eml).
- **Writing**: new, reply, reply all and forward (with the original attachments), rich text, attachments (20 MB per file, 25 MB together, drop them on the window), a signature, suggestions from addresses you used, drafts in the Drafts folder, sending through the mailbox's own SMTP server or the site's, a copy in Sent (Bcc kept only there), the original marked as answered.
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

Settings: repository, branch and an access token for a private repository (stored encrypted), or `CMS_REPO_URL`, `CMS_REPO_BRANCH`, `CMS_REPO_TOKEN` in `.env`; the default is `https://github.com/SourceCodeAndStuff/hemwebcms` (`main`). A site that runs from a git checkout is updated with `git pull --ff-only` and `npm ci`. `HEMWEB_UPDATE_CHECK=off` switches the daily check off. Tests: `test/cms-update.test.js`.

## Extending

A module is a folder `modules/<name>/index.js` exporting `{ id, name, permissions, migrations, blocks, admin, setup(ctx) }`. It can add API routes, block types, admin screens, page hooks and its own migrations, and it can register live documents (`ctx.live.register` / `registerForm`).
