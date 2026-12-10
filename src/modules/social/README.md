# Social media module

- `index.js`: profiles under Settings → Social media, the share buttons and social media links blocks, the tags for
  previews of shared links, and the wiring of everything below.
- `connect.js`: the connections with the platforms (registry, encrypted keys and tokens, OAuth, `use()`, `http()`,
  background jobs). Its header says what a connector exports.
- `admin.js`: Admin → Social media (overview, connections, signing in, the tabs of features).
- `connectors/<platform>.js`: one platform each.
- `features/<part>.js`: a part of Admin → Social media with its blocks, tables, screens and background work:
  `{ id, label, order, summary, blocks, migrations, screens(router, ui), setup(ctx, { connect, admin }), pageHead(ctx) }`.
- `media-cache.js`: pictures from the platforms kept on this site (`url(remote)` → `/social-img/<hash>`).
- Dutch for every text is in src/i18n/nl.json; the manual is docs/manual/*/social-media.md and social-connections.md.
- `assets/social-admin.css`: the styles of the admin screens (the admin's CSP allows no inline <style>).
- `meta.js`: what the Facebook and Instagram connectors share (the Graph API version, appsecret_proof, errors).

Tests point a platform at a local mock with `HEMWEB_SOCIAL_<ID>_API` (each connector reads its own base address from
the environment) and can add made-up platforms with `HEMWEB_SOCIAL_CONNECTORS` (NODE_ENV=test only).
