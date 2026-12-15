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

## Categories

A category can have categories under it: **Clothing** with *Hoodies*, *T-shirts*, *Hats & caps* …, **Accessories** with *Mugs*, *Stickers*, *Phone cases* …, **Home & living** with *Pillows*, *Posters & prints* …. Manage them under **Shop → Categories**: add a category, rename it (its products follow), put it under another one, change the order with the arrows, or remove it (its products and categories go to the category above it). A product is in one category; type or pick it in the product's **Category** field.

On the site the category menu of a catalogue page shows the main categories; a main category with categories under it opens a panel with *All Clothing* and its categories (on a phone the panel spans the width of the menu). A main category's page shows the products of every category under it, with those categories as a row above the products and a breadcrumb *Shop › Clothing › Hoodies*. Product pages, the structured data for Google, the sitemap and the site search follow the same tree. A Products block that shows one category shows the categories under it too.

**Imported products sort themselves.** A product imported from a supplier (dropshipping) goes into the category its type says (Printful's *HOODIE*, *T-SHIRT*, *MUG*, *STICKER*, a Shopify store's product type …), in the standard tree; a missing category is added. **Sort products into categories** does the same for products that are still in an old flat category or have none, once by itself after the update for supplier products. A product whose category you chose yourself is never moved. Switch it off with *Put imported supplier products in a category by themselves*.

**In code.** The tree is the table `shop_categories` (`name`, `parent_id`, `sort`, `key` of the standard tree, `names` per language); a product's category stays its name in `products.category`, and `products.category_manual` is 1 when it was chosen by hand. `require('…/shop/categories')` gives `tree()`, `namesUnder(name)`, `pathOf(name)`, `ensureKey('hoodies')`, `classify([type, title])` and `sortProducts()`; the setting `shop_categories` is `{ auto: true }`. A site module that imports products itself sends `category_source: 'auto'` with a product so the owner's own choice is kept.

## Colours on product cards

**Each colour as its own product** (on by default: Shop settings → *Products in the shop* → *Show each colour as its own product*). A product in two or more colours gets a card per colour in the shop, its categories, Products blocks and *You may also like*: that colour's photo, the name with the colour (*Surfer hoodie – Black*), the prices of that colour's sizes (*from* only when the sizes differ in price) and *Sold out* when every size of it is. The card's link opens the product page with that colour chosen (`?colour=Black`) and its **Buy** button opens on that colour, the size still to choose. The product page itself stays one page with every colour (its canonical address does not change). The category counts, the number of results, sorting (price, newest), a block's limit and the list for search engines (ItemList) count the colour cards; the search box above the shop finds a card by its colour too (*black hoodie*). A product in one colour, and one without colours, stays one card. With *Translate colour names too* on (Translations), the cards and the colour buttons show the common colours in the page's language (*Zwart*).

With the setting off, a product is one card and its colours are small round swatches (below).

**Each phone as its own product** (on by default: *Show each model as its own product*). A phone case's phones are its **Model** (not its size): the dropshipping import names them so when every "size" is a phone (*iPhone 11*, *Samsung Galaxy S20*, *Pixel 7* …) or the product is a phone case (Printful's *PHONE-CASE*, the *Phone cases* category, *Clear Case for Samsung*), and products imported before were put right once after the update (only those whose sizes are all phones). A phone case then gets a card per phone (*Pepecoin iPhone Case – iPhone 11*) and, when it comes in several colours or finishes, per colour and phone (*Snap case – Matte – iPhone 12*); its link (`?model=iPhone%2011`, `?colour=Matte&model=iPhone%2012`) and **Buy** button open with that phone chosen. Sizes never make a product of their own. Under *Products in the shop* every other option your products use has a checkbox of its own (*Show each “Material” as its own product*). On the product page the phones are under *Model*, to be chosen like a size; the search finds a phone (*iphone 13 case* opens the case with iPhone 13 chosen). For search engines a model is not a variation Google takes, so it is left out of `variesBy`; each variant's name still says it.

The swatches: a product with a colour option shows its colours as small round swatches on every product card (the catalogue, Products blocks, *You may also like*). Hovering or focusing a swatch shows that colour's photo; clicking or tapping it chooses it, so the card's links open the product page with that colour chosen and the **Buy** button opens on it. At most eight colours show, then *+3*. The colour comes from the supplier when it gives one (Printful's colour code, kept as `products.colour_hex`), else from its name (*Black*, *Navy Heather*, *Forest Green*, *Zwart* …).

## Translations

On a site in more than one language, or with products written in another language than the site (supplier products are usually in English), Claude can translate the products: their name, short description, description and search title and description. Set it up under **Shop settings → Translations**:

1. Paste your Anthropic API key (console.anthropic.com → API keys). A key already saved for the live chat is used when you paste none. The key is stored encrypted and never shown again.
2. Tick **Translate products with Claude** (it switches on when you save a key) and press **Translate all products**. The bar shows how far it is.

New and changed products are then translated by themselves in the background, supplier products as soon as they are imported; it never holds up an import, and a product Claude could not do is tried again later. The description keeps its HTML; brand names, the site's name, the shop's coin (for example Pepecoin, PEP), sizes and colour names stay as they are (add more words under *Words that stay as they are*). The model is Claude Sonnet unless you fill in another one.

The product editor has a **Translations** section with the texts per language. What you change there is yours: Claude never overwrites it (marked *written by hand*); empty a field to let Claude translate it again. Visitors see the product in the language of the page, and the original where there is no translation yet. Switched off, nothing is sent to Claude.

**In code.** The texts are in `shop_product_i18n` (`product_id`, `lang`, `name`, `summary`, `description`, `seo_title`, `seo_description`, `manual`). The setting `shop_translate` is `{ enabled, auto, model, languages, keep, colours, source_lang }` (the key only through the admin). `require('…/shop/translate').localize(rows, lang)` gives product rows in a language.

## The cart and the checkout

The cart is at `/cart`. The checkout has five steps on one page: cart, details, delivery, payment, and check and pay. It shows how much more is needed for free shipping, offers delivery to the door, to a pick-up point or pick-up at your shop, and can require customers to accept your terms. After paying, the customer sees their order at `/order/<code>` and gets an email.

How customers pay and how orders reach them: see [Payments](payments.md) and [Shipping and delivery](shipping-and-delivery.md).
