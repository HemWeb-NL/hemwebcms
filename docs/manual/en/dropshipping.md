# Dropshipping

With dropshipping you sell products from a supplier, and the supplier sends the order to your customer. **Dropshipping** in the menu connects your suppliers: **CJdropshipping**, **BigBuy**, **Printful**, **Printify**, **AliExpress** and any **Shopify** store whose products you may resell.

## Connecting a supplier

Under **Dropshipping → Settings**, fill in the supplier’s API key (stored encrypted) and choose **Test**. Here you also set how prices are made: the markup on the cost, a minimum profit, VAT and rounding (for example to x.95).

## Importing products

Search a supplier’s catalogue, by word or category, and open a product to see its variants, cost and photos. **Import** puts it in your shop:

- each variant becomes a product of your shop;
- the photos go into your media library;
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
