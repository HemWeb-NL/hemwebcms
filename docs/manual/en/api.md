# The API

{{include api/intro}}

## Making and managing API keys

**Help → API keys** (with the permission `api.keys`):

1. Choose **New API key**.
2. Give it a **name** that says what uses it (“Accounting link”), choose the **access** (*Read only* or *Read and write*) and when it **expires** (30 days, 90 days, a year, or never).
3. Copy the key that is shown and store it in the program that uses it. It is shown only this once.

The list shows each key’s first characters, its access, when and from which address it was last used, how many requests it made, and when it expires. **Revoke** stops a key at once. Administrators with `api.manage` can see and revoke everyone’s keys (*Everyone’s keys*). Making and revoking keys is in the security log.

## The API reference

**Help → API reference** lists every route of your site, grouped by part, with what it does, the permission it needs, its parameters and fields, and an example. Filter by a word to find a route, or download the reference as **OpenAPI (JSON)** to use in Postman, Insomnia or a code generator. The reference of the XMS itself is also online at [hemweb.nl/docs](https://hemweb.nl/en/docs/api).
