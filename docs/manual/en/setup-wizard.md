# The installation wizard

The first time you open `/admin` on a new site, the installation wizard starts. Whoever completes it becomes the site’s first administrator, so complete it straight after installing. (An install that sets `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` skips the wizard and gets the example site.)

A site that HemWeb set up opens the wizard from the link in your welcome email, with your name and language already filled in.

## The steps

The wizard only asks what applies to your site. You can change every answer later in the admin.

1. **Your account**: your name, email address and a password. This is the administrator.
2. **Email addresses** (a server with its own mail server): the mailboxes you want on your domain, such as info@ and sales@, each with a password. You read them in [Webmail](webmail.md) and in any mail app.
3. **What kind of website?** A blog, an informative site or a webshop. The XMS switches on what it needs.
4. **How do you want to set up?** On a site linked to HemWeb: let the AI set up your site, or do it yourself. See [The AI assistant](ai-assistant.md).
5. **Your website**: the site’s name, tagline, language and contact details (email, phone, address, Chamber of Commerce and VAT number). They are used in the footer, on the contact page, on the map and in emails.
6. For a webshop: **What kind of webshop?** (your own stock, dropshipping or both), **Suppliers** for dropshipping, **Delivery** (a parcel service, delivering yourself, pick-up) and **Payments** (Mollie, or another provider later).
7. **Choose a look**: one of 50 themes. You can change it, and every colour of it, later under **Themes**.
8. **Start with**: example pages (with subpages, a menu, a footer and FAQ, and three products for a shop) to replace with your own text, or an empty website.
9. **Features**: the parts you want switched on, such as the blog, forms, newsletter, live chat or calendar.
10. **Sending email**: the site’s own mail server, or your own SMTP server.
11. **Statistics**: the built-in statistics without cookies, and Google Analytics if you want it.
12. **Review and install**: check your answers and install. You land in the admin, signed in.

## After the wizard

- Replace the example text: open **Pages** and click a page. See [Editing pages](editing.md).
- Fill in your contact details and opening hours under **Settings** if you skipped them.
- For a shop: add your payment provider under **Shop → Payments** and test an order in test mode. See [Payments](payments.md).
- Invite your colleagues under **Users**. See [Users and roles](users-and-roles.md).
