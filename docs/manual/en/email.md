# Email

The XMS sends email for you: order confirmations, form messages, invitations, password resets, newsletters. Three screens under **Mail** take care of it.

## How email is sent (SMTP settings)

**SMTP settings** says how the site sends email:

- **Delivery**: *Send through SMTP*, or *Do not send, keep in the mail log only* (for a test site).
- **SMTP server**, **port**, **encryption** (STARTTLS on port 587, or TLS on port 465), **user name** and **password**: your own mail server (the installers can set one up on your server and fill this in) or your email provider’s.
- **Sender name** and **sender address**: who mails come from; optionally a **reply-to address**.
- **Notifications to**: where mails about new orders go.

Choose **Verify connection** to check it, then **Send test mail**.

For your mail to arrive (and not in spam), your domain needs SPF, DKIM and DMARC records. The installers write the ones you need to `dns-records.txt`.

## Email templates

**Email templates** holds every email the XMS sends, each with a visual designer:

- Click a block to change its text, add blocks and move them: header, heading, text, button, image, order summary, form answers, highlighted note, details table, divider, spacer, footer, and *content from the system* (where the XMS puts its own text, such as a webmail message).
- **Variables** in double braces fill in the details of each mail, such as `{{order.number}}` or `{{customer.name}}`. The designer lists the variables of each template and shows the mail with **sample data**.
- **Send test** sends it to you with the sample data.
- Switch a template **off** when you don’t want that mail sent.

The XMS’s own templates include: *Order paid*, *Order shipped*, *Order refunded*, *Order: pay by bank transfer* and *New order* (to you); *New form message* and *Form received*; *Shop account: welcome* and *new password*; *Newsletter: confirm subscription*; *Calendar invitation* and *Calendar reminder*; *Welcome new CMS user* and *Forgotten password*; *Webmail: letter in the house style*. You can’t delete these, only change or switch them off. **New template** adds one of your own, for example as a house style for [webmail](webmail.md).

Two people can work on the same template at the same time.

## The mail log

**Mail log** lists the last 300 emails of the site, with the recipient, subject, time and status, and the error when sending failed. Open one to see it as it was sent.
