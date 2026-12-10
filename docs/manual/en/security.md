# Security

HemWeb XMS is built to be safe by default. This chapter explains what it does for you and what you can set.

## Passwords and sessions

- Passwords are hashed in the browser before they are sent (PBKDF2), and again on the server with a secret pepper, a salt per user and scrypt. The server never receives or stores a password itself.
- A session is a random token in a cookie that scripts can’t read and other sites can’t send along. It is bound to your browser and network, renewed every 15 minutes, and ends after two hours without activity and after 24 hours at the latest. A stolen cookie doesn’t work in another browser.
- Every change is protected against cross-site requests: a token per session and a check that the request comes from your own site.
- Sign-in attempts are limited, and every sign-in, failure and rejected request is in the **security log** (see [Users and roles](users-and-roles.md#the-security-log)).

## Signing in from a new device

When someone signs in to the admin with a password from a device (a browser) that was not used for that account before, the XMS does not sign them in straight away. It sends an email to the account’s address with:

- the device and browser (for example *Chrome on Windows*), the IP address, roughly where that is (the local network, or the country your Cloudflare connection reports; the XMS asks no other service), and the time;
- a **Continue signing in** button;
- a **This wasn’t me** link.

The sign-in only completes through that button. You can open the email on the same device or on another one, such as your phone: the sign-in page waits and continues by itself. The page the button opens asks for one more click first, so a mail program that opens links to check them signs nobody in. The link works once, for 15 minutes. **This wasn’t me** blocks the attempt (and ends the session if it already went through), refuses new attempts for that account from that network for an hour, and tells administrators. Then choose a new password: someone knows it.

A device that signed in is remembered for that account (a cookie in that browser, of which the XMS keeps only a fingerprint), so it signs in as before. **Users → Devices** shows the known devices of every user; **Forget** makes the next sign-in from it ask for the email again. Every step is in the security log.

The check is on by default and can be switched off under **Settings → Signing in from a new device**. It is off by itself as long as no SMTP server is set up under **Mail → SMTP settings** (the email could not be sent, so nobody could sign in), and when the email template *Sign-in from a new device* is switched off; the settings say so. Addresses that can’t receive email (such as `@example.com`) are never asked. Signing in with Google, Microsoft, Apple or Firebase is checked by that provider and is not asked again; API keys and the setup wizard don’t sign in this way.

If the mail server is down and nobody can get in, put `HEMWEB_DEVICE_CHECK=off` in `.env` on the server and restart; remove it afterwards.

## The pages of your site

- A strict Content Security Policy: only scripts of your own site run.
- Text from editors is cleaned before it is shown, and uploads are checked by their content, not their name.
- Your site’s JavaScript reaches visitors minified and obfuscated.

## Captcha

Forms are protected against spam without a captcha (a signed time stamp, a hidden field and limits). If you still want one, choose a provider under **Integrations → Captcha**:

- **Cloudflare Turnstile**
- **Google reCAPTCHA v2** (the “I’m not a robot” tick box)
- **Google reCAPTCHA v3** (invisible, with a score; set the minimum score)

Fill in the site key and secret from the provider, and choose where it is asked: contact and other forms, the newsletter sign-up, the shop’s checkout, customer sign-in and sign-up, and (if you want) signing in to the admin. **Test the keys** checks the secret with the provider.

With **Signing in to the CMS** ticked, the admin’s sign-in form shows the widget above the **Sign in** button (reCAPTCHA v3 shows none and gives a score), and the server checks it on every sign-in and on “Forgot your password?”. Make sure the keys are made for this site’s domain before you tick it: a captcha that doesn’t load keeps everybody out of the admin. If that happens, put `HEMWEB_CAPTCHA=off` in `.env` on the server and restart, fix the keys, and remove it again.

## Quantum computers

HTTPS and the XMS’s own connections (to mail servers, payment providers and other services) use the post-quantum key exchange **X25519MLKEM768** where the other side supports it, on servers with OpenSSL 3.5 or newer. Traffic recorded today can then not be decrypted later by a quantum computer. Stored data only uses symmetric cryptography, which quantum computers don’t break. The security report shows what your server has.

## The security report

**Tests and security** (tab *Packages and security*) shows:

- **Package vulnerabilities**: every npm package the XMS uses is checked daily for known vulnerabilities. You get a notification when one turns up. **Check packages now** checks straight away.
- **Recent security events**: sign-ins, failures and blocked requests.
- **Maintenance**: fix vulnerable packages, **Rebuild and restart**, **Update npm**, **Update Node.js** and **Restart server**, each with a live log. (On an XMS installed with the MSI, the `.deb` or Docker, Node.js and the packages are updated by the installer instead.)
- **Weekly report**: the security report by email every week, to download or print as well.

## What you can do

- Give people only the permissions they need (see [Users and roles](users-and-roles.md)).
- Use API keys that only read when a program only needs to read, and let keys expire.
- Keep the XMS up to date (see [Updates and backups](updates-and-backups.md)).
- Back up the secrets in `data/secrets.json` (or `PASSWORD_PEPPER` and `APP_SECRET` in `.env`) together with your data: without them, passwords can’t be checked and stored keys can’t be read.
