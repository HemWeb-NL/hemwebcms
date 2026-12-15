# Dropshipping

With dropshipping you sell products from a supplier, and the supplier sends the order to your customer. **Dropshipping** in the menu connects your suppliers: **CJdropshipping**, **BigBuy**, **Printful**, **Printify**, **AliExpress**, **Contrado**, **TrepStar** and any **Shopify** store whose products you may resell.

## Connecting a supplier

Under **Dropshipping → Settings**, fill in the supplier’s API key (stored encrypted) and choose **Test**. Here you also set how prices are made: the markup on the cost, a minimum profit, VAT and rounding (for example to x.95).

## Importing products

Search a supplier’s catalogue, by word or category, and open a product to see its variants, cost and photos. **Import** puts it in your shop:

- each variant becomes a product of your shop;
- the photos go into your media library (a photo imported before is used again, not copied); each colour shows its own photo, in the buy dialog and on the product page as soon as a customer picks the colour, before the size;
- the price comes from the cost with your markup, minimum profit, VAT and rounding, or a price you set yourself;
- prices in another currency are converted with the exchange rates of the European Central Bank.

Every few hours the stock and cost of imported products are updated. Prices follow the cost, unless you set the price of a product by hand. A product the supplier no longer has is set to out of stock.

## Reselling a Shopify store

Choose **Shopify** and fill in the store’s address (for example `https://shop.example.com`) and the currency of its prices. Listing and importing needs no key: the store’s own prices are your cost, and your markup, minimum profit and VAT go on top.

Tick **Import new products by themselves** to keep the whole store in your shop. At every update new products are imported, products the store stops selling are hidden, and they are shown again when they come back. Set how often under **Update every (hours)**.

For orders, ask the store owner for an **Admin API access token** (a custom app in Shopify with the scopes `read_products`, `write_draft_orders` and `read_orders`). The products are then read through it as well, so they stay available when the store closes its own shop. With it, a paid order becomes a draft order in that store with your customer’s address, which you confirm here (or **Automatic**: confirmed at once, payment pending, for you to settle with the owner). Without a token the order is listed with a cart link of the store, its checkout already filled in with the customer's address, and you pay it there yourself.

**Paying the store with your own card.** Fill in **Your email at the store**: with a token, the store's invoice for each order (a checkout link) is sent to that address, and the store's emails go to you instead of your customer. You pay the invoice with your own credit card, saved in your browser or in Shop Pay; the CMS never sees or keeps card details. A card that asks for approval in its app (3-D Secure, like bunq) is approved there.

**Not paid yet?** While the store's invoice is unpaid (a card refused, a balance too low), the CMS sends it to you again every 6 hours for 3 days and tells you each time, with a notification and a line on the order. Top up and pay the invoice; once paid, the order counts as confirmed by itself. The CMS can't charge or retry a card itself. Supplier orders that fail give a notification too.

Before a customer pays, the store is asked whether it ships to their address: its list of countries, and its own shipping rates for that address. When it cannot ship there, the checkout says so and no order is made. Set the countries of your shop (Shop → Settings) to the ones the store ships to, and your shipping costs to at least what the store charges you.

Only resell a store with the owner’s permission. You sell to your customer, so returns within the 14-day cooling-off period and the warranty are your responsibility.

## Your own Printful products

With **Printful** you sell your own designs (hoodies, t-shirts, caps, beanies, mugs, stickers, pins, posters, phone cases, tote bags …), printed and shipped by Printful when a customer orders.

1. In Printful, make a store of the kind **Manual order / API** and design your products in it.
2. Make a **private token**: at developers.printful.com → **Your tokens** (or Printful → **Settings → API**), for that store, with the scopes `orders` (read and write) and `sync_products` (read). Copy it at once; Printful shows it only once. Private tokens expire: make a new one when Printful says so.
3. Under **Dropshipping → Settings → Printful**, paste the token under **Private token** and choose **Save and test**. A token for your whole account (instead of one store) also needs the **Store id** (the number of the store in Printful); a store token does not.
4. Tick **Import new products by themselves**: at every update all products of the store come into your shop (each size and colour as a product), with Printful’s mockups as photos, the description of the Printful product, and a category from the kind of product: T-shirts, Long sleeves, Tank tops, Hoodies & sweatshirts, Kids, Caps & hats, Beanies, Mugs, Bottles & tumblers, Stickers, Pins & badges, Phone cases, Tote bags, Socks, Posters & prints, Home & living, Clothing or Accessories. Products you remove in Printful are hidden in your shop.

Printful’s production cost is your cost; your markup, minimum profit and VAT go on top. When a customer pays, the order goes to Printful as a draft you confirm (or **Automatic**: confirmed at once and charged to your Printful card or balance).

## Your design on CJdropshipping print-on-demand products

Some CJdropshipping products are made with your own logo or text (CJ print on demand; such a product shows **pod** when you open it). Import the product as usual, then attach your design under **Dropshipping → Custom products → Designs on imported products**:

- **Image on a print area**: choose the print file from the media library and fill in the **Design area** as CJ names it for that product (for example `LogoArea`, `Front` or `Design Area`).
- **Image and preview (CJ POD 3.0)**: the print file and one preview image (a mockup).
- **Text only**: a short text CJ prints for you, with its design area (not for POD 3.0 products).

When a customer pays, the design goes with the order to CJ (`podProperties`), so the item is made with your logo without you doing anything. The print file is your **original upload** (not the smaller WebP copy of the media library): upload a transparent PNG at full size. CJ fetches it from your site at a private address, so fill in your shop's public address (**Shop → Settings**). An order with a design CJ cannot take (no design area) fails before anything is ordered, with a notification.

*To check with your CJ account:* which of your products are POD 2.0 or 3.0 and the names of their design areas; CJ's documentation gives no list of them.

## New Printify products with your design

Under **Dropshipping → Custom products → New Printify product** you make a Printify product without designing it in Printify: fill in the **blueprint id** (the number in the address of the product in Printify's catalogue, for example `printify.com/app/products/5341/…` for an acrylic keychain), the **print provider id** (empty: the first one that makes it; choose a European one where there is one), a name, the price at Printify and your design image. The image goes centred on the front (or the print area you name), on all variants or the variant ids you list. The product is then imported into your shop and ordered like any Printify product.

## Contrado: custom Zippo lighters and more

Contrado (UK) prints on demand with no minimum, including genuine **Zippo lighters** with your print, bags, homeware and clothing. Contrado's API documentation is only open with a Contrado developer account, so the CMS does not place Contrado orders itself (yet):

1. Under **Dropshipping → Settings → Contrado**, switch it on and fill in the countries it may ship to (empty: everywhere). No key is needed.
2. Under **Dropshipping → Custom products → Add a product by its supplier id**, choose Contrado and fill in the product code at Contrado, the name, what it costs you (and its currency), a photo and your print file. It is imported into your shop with your markup.
3. A paid order is listed under **Supplier orders** with the product code, the address of your print file and the shipping address, and a button to Contrado. Order it there, then fill in Contrado's order number and later the tracking: the shop order ships and your customer gets your shipping email.

**Lighters ship without fuel.** Gas lighters are dangerous goods (UN 1057) that may not be sent by post filled; Contrado sends its Zippos empty (wick and flint included). A product with *lighter* or *Zippo* in its name is marked **ships without fuel** by itself, and its description in the shop says so. Contrado ships from the UK: orders to the EU are imports (VAT and possibly customs).

*To check with your Contrado account (My Account → API Integration):* the Helix API's order endpoint and fields, how a design is attached, test orders and the tracking it returns. Then orders can be placed automatically.

## TrepStar: custom USB sticks

TrepStar (US) makes USB sticks with your artwork and data one at a time.

1. Make the product in your TrepStar dashboard (artwork, data, packaging) and note its **product ID**.
2. Under **Dropshipping → Settings → TrepStar**, fill in your **API key** (TrepStar → account settings, at the bottom), the shipping method (`standard`, `rtrackstandard` with tracking, or `priority`) and the countries, and choose **Save and test**.
3. Under **Dropshipping → Custom products**, add the product by its TrepStar product ID with what it costs you and a photo.

TrepStar orders start as **Manual**. Choose **Draft** to have them ready here and sent when you confirm, or **Automatic** to send them at once. Until you tick **Live orders**, every order goes to TrepStar as a **test order**: you see it in the TrepStar dashboard but it is never made. Live orders are paid from your TrepStar balance (an order waits on hold while the balance is empty). Status and the USPS tracking come back onto the order. Addresses in the US and Canada need a state or province. TrepStar ships from the US by USPS; tracking may stop at the border unless you choose priority, and orders to the EU are imports.

*To check with your TrepStar account:* the customs value it uses for EU orders (its default is $6.00).

## What cannot be automated

- Cheap printed gas lighters (Clipper, BIC) are sold only in bulk (hundreds at a time), and filled gas lighters cannot go by parcel post.
- Bongs, grinders, rolling trays and papers with your logo: no supplier was found that makes one at a time and takes orders through an API. Printify trays can stand in for rolling trays.
- AliExpress "custom logo" products: the order goes automatically, but the artwork must be sent to the seller by message.

## Products of more than one supplier in one cart

A cart can hold products of different suppliers, for example merch of a Shopify store and your own Printful products:

- **Countries.** Each supplier is asked, in the background, which of your shop’s countries it ships each product to (Printful: its list of countries and its shipping rates). The checkout only offers the countries *every* product in the cart can go to.
- **The address.** Before payment every supplier in the cart is asked about the customer’s address. If one refuses (a country it does not ship to, a postal code it does not accept, a missing state for the US, Canada or Australia), the checkout says which product cannot go there and why, and no order is made. A supplier that cannot be reached at that moment does not block the order.
- **Orders.** One paid order becomes one order per supplier, each with only its own products and the same shipping address. The customer gets the shipping email once every supplier has shipped.

## Orders

When an order is paid, its dropshipped lines go to their supplier. Per supplier you choose how:

| Way | What happens |
|---|---|
| **Manual** | The order is only listed under Dropshipping; you order it at the supplier yourself. |
| **Draft** | The order is made at the supplier, unpaid or on hold; you check and **confirm** it. |
| **Automatic** | The order is placed and paid from your balance at the supplier. |

Track & trace codes from the supplier come back onto the order, and the customer gets them. You get a notification when an order needs you.
