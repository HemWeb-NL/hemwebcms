# Products

**Products** (under Shop) lists everything you sell. Choose **New product** to add one.

## A product’s details

| Field | What it is |
|---|---|
| **Name** and **URL part** | The product’s name; its page is at `/product/<url part>`. |
| **Short description** | One or two sentences under the name in lists. |
| **Description** | The full text on the product’s page. |
| **Price in euros (incl. VAT)** and **VAT** | The price customers pay, and the VAT rate (21%, 9% or 0%). |
| **Was price** | An earlier price, shown struck through, with “You save …”. |
| **Stock** | How many you have. It goes down when an order is paid. Empty: unlimited. |
| **Image** | The product photo, from the media library. |
| **Category** | Groups products; the Products block can show one category, and visitors can filter by it. |
| **Weight in grams** | For shipping labels and the shipping price. |
| **Brand** | Shown above the name and given to search engines. |
| **Deposit** | A deposit per item (bottles, crates), charged on top and shown separately. |
| **Items in the package** and **Name of one item** | For a price per item: “€ 1.87 per bottle”. |
| **Show in the shop** | Off: the product is hidden but kept. |
| **Featured product** | The Products block can show only the featured products, for example on the home page. |
| **Sort order** | Lower numbers come first. |

Two colleagues can work on the same product at the same time; you see each other’s changes live.

## Showing products on your site

- Every product has its own page with its photo, price, description, stock and an **Add to cart** button. Search engines get its price, availability and brand.
- The **Products** block shows products on any page: all of them, the featured ones, one category or the ones on sale, in the order you choose, as a grid, carousel or list. Switch on *Visitors can search, filter by category and sort* for a catalogue page; it works without JavaScript and can be linked to (`?q=…&cat=…&sort=…`).
- Products also show up in your site’s search and in the sitemap.

## The cart and the checkout

The cart is at `/cart`. The checkout has five steps on one page: cart, details, delivery, payment, and check and pay. It shows how much more is needed for free shipping, offers delivery to the door, to a pick-up point or pick-up at your shop, and can require customers to accept your terms. After paying, the customer sees their order at `/order/<code>` and gets an email.

How customers pay and how orders reach them: see [Payments](payments.md) and [Shipping and delivery](shipping-and-delivery.md).
