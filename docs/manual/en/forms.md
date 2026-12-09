# Forms

**Forms** lets you build forms and read what visitors send. Every site starts with a ready-made **Contact form**.

## Building a form

Choose **New form**, then **Build** to add fields:

| Field | For |
|---|---|
| Short text | a name, a subject |
| Email address | checked as an email address; used as *reply-to* on the email you get |
| Phone number | |
| Long text | a message |
| Number, Date | |
| Dropdown, Choose one, Choose several | a list of options |
| Tick box | for example consent with your privacy statement |

Each field has a label, an optional help text and whether it is required. Drag fields to change their order. The preview shows the form as visitors see it.

**Settings** of a form:

- the text on the button and the thank-you message (or a page to go to after sending);
- whether you get an email for every message, and at which address (the site’s own address when empty), with its subject;
- whether the visitor gets a confirmation by email;
- whether messages are stored in the admin.

Place the form on a page with the **Form** block. Forms work without JavaScript too.

## Messages

Open a form to see its messages, newest first. Mark them as read or unread, archive them, delete them, or **Export (CSV)** to open them in Excel. Replying is easy: the email you get has the visitor as *reply-to*.

## Spam

Spam is stopped without bothering your visitors: a signed time stamp (bots fill forms in too fast), a hidden field only bots fill in, and a limit on how often one address may send. If you still get spam, switch on a captcha (Cloudflare Turnstile or Google reCAPTCHA) under **Integrations → Captcha**. See [Security](security.md#captcha).
