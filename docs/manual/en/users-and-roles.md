# Users and roles

## Users

**Users** (under Admin) lists everyone who can sign in to the admin. Choose **New user** and fill in the name, email address and role:

- Give them a password yourself, or leave it empty: they then sign in with Google, Microsoft or Apple, or set a password with the link in the welcome email (*Send a welcome email*).
- Switch a user **off** to stop them signing in without deleting them. Their API keys stop working too.
- **Sign out on all devices** (the button next to a user) ends all their sessions, for example after a lost phone.
- The last administrator can’t be deleted or switched off.

## Roles

A role is a set of permissions. **Roles** lists them; a new site has:

| Role | Can |
|---|---|
| **Administrator** | Everything. |
| **Editor** | Pages (also publish and delete), fixed blocks, menus, media, forms, the blog, statistics and the calendar. |
| **Shop manager** | Products, orders, customers, media, form messages, the mail log, statistics and the calendar. |
| **Delivery driver** | The deliveries and the calendar. |

Choose **New role**, or click a role to change it: tick the permissions per part of the XMS. The most used:

| Permission | Allows |
|---|---|
| `pages.view`, `pages.edit`, `pages.publish`, `pages.delete` | See, edit, publish and delete pages. Edit without publish lets someone prepare changes for approval. |
| `blocks.manage`, `nav.manage`, `media.manage` | Fixed blocks, menus, the media library. |
| `blog.manage`, `forms.manage`, `forms.submissions` | The blog; building forms; reading form messages. |
| `shop.products`, `shop.orders`, `shop.customers`, `shop.settings` | Products; orders, refunds and finance; customer accounts; payments and shipping. |
| `mail.templates`, `mail.settings`, `mail.log`, `newsletter.manage` | Email templates, SMTP settings, the mail log, the newsletter. |
| `webmail.use`, `webmail.manage` | Use webmail; set up mailboxes for others. |
| `calendar.use`, `calendar.manage` | Use the calendar; team calendars and calendar settings. |
| `support.handle` | Answer the live chat. |
| `analytics.view`, `analytics.settings` | See statistics; change their settings. |
| `users.manage`, `roles.manage`, `auth.manage` | Users and the security log; roles; sign-in providers. |
| `settings.manage`, `system.update`, `security.view`, `tests.run` | Settings and themes; updates, backups and maintenance; the security report; tests. |
| `api.keys`, `api.manage` | Make API keys for yourself; see and revoke everyone’s. |

`*` means everything; `shop.*` means everything of the shop.

## Signing in

- **Password**: hashed in the browser before it is sent, and again on the server. Forgotten? **Forgot password** on the sign-in screen sends a link.
- **Google, Microsoft or Apple**: switch them on under **Login providers** with the client ID and secret from Google Cloud, Microsoft Entra or Apple Developer; the screen shows the redirect address to register there, and **Test** checks it. Firebase Authentication is possible too.
- Users link or unlink these accounts under **My account**.

## The security log

The **Security log** tab under **Users** lists sign-ins, failed attempts, rejected sessions, blocked requests, API keys made and revoked, and other security events, with the time, IP address and browser.

## Known devices

The **Devices** tab under **Users** lists, per user, the browsers they signed in from: the device, the IP address, when it was added and when it was last used. **Forget** removes one: when the new-device check is on, the next sign-in from it needs the link in an email again (see [Signing in from a new device](security.md#signing-in-from-a-new-device)).
