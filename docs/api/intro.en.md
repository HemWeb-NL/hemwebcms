The HemWeb XMS API is the same API the admin uses. Everything you can do in the admin, a program can do too: read and change pages, products, orders, calendar events, form messages, subscribers and more.

## Base address

Every route below starts with your site’s address and `/admin/api`, for example `https://www.example.com/admin/api/pages`. Requests and answers are JSON (`Content-Type: application/json`), except file uploads (multipart) and downloads.

## Signing in with an API key

Make a key in the admin under **Help → API keys**. The key is shown once; store it somewhere safe. Send it with every request:

```
Authorization: Bearer hwx_…
```

- A key acts as the user who made it, with that user’s permissions at the moment of the request. Switch the user off, or take a permission away, and the key can do no more than the user.
- **Read** keys can only read (GET). **Read and write** keys can do everything the user may do.
- A key can expire after a number of days, and you can revoke it at any time.
- A key works only on `/admin/api`. It can’t be used to sign in, change passwords, end sessions, make app passwords or manage API keys: do those in the admin.
- Only a hash of the key is stored. If you lose a key, revoke it and make a new one.

## A first request

```bash
curl https://www.example.com/admin/api/pages \
  -H "Authorization: Bearer hwx_…"
```

```js
const res = await fetch('https://www.example.com/admin/api/shop/orders?status=paid', {
  headers: { Authorization: `Bearer ${process.env.HEMWEB_KEY}` },
});
const { orders } = await res.json();
```

Change something with a read-and-write key:

```bash
curl -X POST https://www.example.com/admin/api/calendar/events \
  -H "Authorization: Bearer hwx_…" -H "Content-Type: application/json" \
  -d '{"title":"Intake","start":"2026-12-14T09:00:00Z","end":"2026-12-14T10:00:00Z"}'
```

## Answers and errors

A successful request answers with status 200 (or 201 for something new) and a JSON object. An error answers with a status and `{ "error": "…" }`, a sentence you can show to people:

| Status | Meaning |
|---|---|
| 400 | The request is not valid; `error` says why. |
| 401 | No key, or a key that is wrong, expired or revoked. |
| 403 | The user lacks the permission, or a read key tried to change something. |
| 404 | Not found (or a module that is switched off). |
| 409 | Someone else changed it in the meantime (pages, templates: send `rev`, or `force`). |
| 429 | Too many requests: wait the seconds in `Retry-After`. |

## Limits

- At most 600 requests a minute per key.
- After 20 wrong keys in 15 minutes an IP address has to wait 15 minutes.
- Call the API from a server or a script. Browsers on other sites are refused (there is no CORS), so a key never ends up in a web page.

## Permissions

Each route says which permission it needs, such as `pages.edit` or `shop.orders`. Roles hold the permissions; see **Admin → Roles** in the admin. A route that only needs a signed-in user works for any key.

## The reference of your own site

Your site may have modules of its own with their own routes. The admin shows the reference of your site, including those, under **Help → API reference**, and as OpenAPI 3.1 at `/admin/api/developer/openapi.json`. You can load that file into tools such as Postman, Insomnia or an OpenAPI code generator.
