# Settings

**Settings** (under Admin, permission `settings.manage`) holds the details of your site.

## Website

| Setting | What it is |
|---|---|
| **Site name** and **Tagline** | Shown in the header, the browser tab and search results. |
| **Logo** | SVG or PNG, in the header and footer (see [Design](design.md#your-logo)). |
| **Public address** | Your site’s https address, used in links in emails, for payment providers and for sign-in redirects. |
| **Home page** | The page at the root address. |
| **Theme** | The theme in use (also under Themes). |
| **Site language** and **Extra languages** | The main language, and extra languages as codes (en, nl, de, fr, es). With more than one language every page lives under its language (`/nl/…`, `/en/…`), visitors get a language switch, and you choose a home page per language. |
| **Contact email**, **Phone**, **Address**, **Chamber of Commerce number**, **VAT number** | Used in the footer, the Contact details block, the map and emails. |

## Opening hours

The **Opening hours** card holds your week (two time ranges a day, a range may run past midnight) and an agenda of days that are different, such as holidays, with a note. They appear in the Contact details and Opening hours blocks and behind the [calendar](calendar.md). A shop can have hours of its own (see [Shipping and delivery](shipping-and-delivery.md)).

## Social media

The **Social media** card holds the pages of your site on Facebook, Instagram, LinkedIn, TikTok, Reddit, Snapchat, X (Twitter) and YouTube. Fill in the address of a page, or just its name (`@yourname`); an address of another site is refused. They show as icons in the footer of every page (switch that off on the card), in the **Social media links** block, and search engines get them as the profiles of your organisation. **Image when a page is shared** is the picture WhatsApp, Facebook, LinkedIn and X show when someone shares a page without a photo of its own (best 1200 × 630 pixels).

## Modules

The **Modules** card lists the parts of the XMS (shop, blog, newsletter, live chat, calendar …) and your site’s own modules. Switch one off and it disappears from the menu and your site; its data is kept, and switching it on brings it back. The core parts are always on.

## Integrations

**Integrations** gathers the connections with other services that parts of the XMS offer, such as the captcha (see [Security](security.md#captcha)). Each card is saved on its own.

## Other settings

Many parts have their own settings in their own screen: the shop (Shop settings, Payments, Delivery & opening hours), email (SMTP settings), statistics, the blog, the live chat, the newsletter and the calendar. Sign-in providers are under **Login providers**.

## Settings in `.env` (server)

A few things are set on the server, in the `.env` file next to your site’s data, because they are needed before the admin runs. The most important:

| Setting | Purpose |
|---|---|
| `SITE_URL` | The public https address. |
| `PORT` | The port the XMS listens on. |
| `PASSWORD_PEPPER`, `APP_SECRET` | Made by themselves into `data/secrets.json` when empty. Back them up. |
| `SESSION_IDLE_MINUTES`, `SESSION_MAX_HOURS` | Sign out after inactivity (120) and at the latest (24). |
| `TRUST_PROXY` | Set when the XMS runs behind nginx, IIS or a Cloudflare tunnel. |
| `HEMWEB_API_RATE` | Requests a minute per API key (600). |

After changing `.env`, restart the XMS.
