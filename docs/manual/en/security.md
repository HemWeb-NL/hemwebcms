# Security

HemWeb XMS is built to be safe by default. This chapter explains what it does for you and what you can set.

## Passwords and sessions

- Passwords are hashed in the browser before they are sent (PBKDF2), and again on the server with a secret pepper, a salt per user and scrypt. The server never receives or stores a password itself.
- A session is a random token in a cookie that scripts can’t read and other sites can’t send along. It is bound to your browser and network, renewed every 15 minutes, and ends after two hours without activity and after 24 hours at the latest. A stolen cookie doesn’t work in another browser.
- Every change is protected against cross-site requests: a token per session and a check that the request comes from your own site.
- Sign-in attempts are limited, and every sign-in, failure and rejected request is in the **security log** (see [Users and roles](users-and-roles.md#the-security-log)).

## The pages of your site

- A strict Content Security Policy: only scripts of your own site run.
- Text from editors is cleaned before it is shown, and uploads are checked by their content, not their name.
- Your site’s JavaScript reaches visitors minified and obfuscated.

## Captcha

Forms are protected against spam without a captcha (a signed time stamp, a hidden field and limits). If you still want one, choose a provider under **Integrations → Captcha**:

- **Cloudflare Turnstile**
- **Google reCAPTCHA v2** (the “I’m not a robot” tick box)
- **Google reCAPTCHA v3** (invisible, with a score; set the minimum score)

Fill in the site key and secret from the provider, and choose where it is asked: contact and other forms, the newsletter sign-up, the shop’s checkout, customer sign-in and sign-up, and (if you want) signing in to the admin.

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
