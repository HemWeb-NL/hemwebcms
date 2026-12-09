# Newsletter

The newsletter has two screens under **Mail**: **Subscribers** and **Campaigns**.

## Getting subscribers

Put the **Newsletter sign-up** block on a page (or in the footer): an email field, optionally a name, a consent tick box with your own text and a link to your privacy statement, and optionally a choice of lists. It can look like a band, a card or one line.

Every new address gets a **confirmation email** first (double opt-in, template *Newsletter: confirm subscription*); only after clicking the link is someone subscribed. The consent text, the page and the time are stored with the subscriber, as proof of permission. Spam is stopped like in forms.

Shop customers who tick *Send me news* at the checkout get the confirmation email too.

## Subscribers and lists

**Subscribers** lists everyone with their status (waiting for confirmation, subscribed, unsubscribed). Search and filter by list or status.

- **Add** someone by hand: they get a confirmation email, or you tick that they gave permission.
- **Import** a CSV file. People who unsubscribed before are never added again.
- **Export** everyone to CSV.
- **Lists**: for example *Customers* and *News*. Public lists can be chosen in the sign-up block; new sign-ups join the default list. There is always at least one list.

## Campaigns

A campaign is one newsletter. Choose **New campaign**, give it a name and a subject, and choose the lists.

1. **Design** it in the visual email designer (the same one as for [email templates](email.md)), or start from one of your templates. Use `{{subscriber.first_name}}` to greet people by name.
2. **Send a test** to yourself.
3. **Send now**, or **schedule** it for a date and time.

It goes out in the background at the pace you set (emails per minute), so your mail server isn’t flooded. You see the progress and failures, and you can **Pause**, **Continue sending** or **Stop sending**. A sent campaign can’t be changed; **duplicate** it to send something like it again.

Every mail has an unsubscribe link and a *view in your browser* link, and the headers for the one-click unsubscribe button of Gmail, Outlook and Apple Mail. The unsubscribe page asks for a click first, so link scanners can’t unsubscribe anyone.

Variables: `{{subscriber.name}}`, `{{subscriber.first_name}}`, `{{subscriber.email}}`, `{{unsubscribe_url}}`, `{{webview_url}}`.

## Settings

The newsletter’s settings hold the sender name, the reply-to address and the pace (emails per minute). Mails go out through your [SMTP settings](email.md).
