# Search and SEO

## Search on your site

Every site has a search page at `/search` (`/en/search` on a site with several languages). It searches the published pages, blog posts and products in the visitor’s language and shows the results in your theme. The theme puts a search button in the header, and the **Search box** block adds a search field to any page.

## Sitemaps

- `/sitemap.xml` lists every published page (with its translations), blog post and product for search engines, and is announced in `robots.txt`.
- `/blog-sitemap.xml` lists the blog posts.
- `/shop-sitemap.xml` lists the products (one address per product, with its photos) and the shop’s categories; see **Webshop SEO** below.
- `/sitemap` is the same as a readable page for visitors.

Submit `https://www.example.com/sitemap.xml` once in Google Search Console and Bing Webmaster Tools.

## What the XMS does for search engines

- A **title and description** per page (Page settings). Without them, the page title and the start of the text are used.
- **Language links** (hreflang) between translations.
- **Structured data**: products with their price, availability and brand, and blog posts as articles; on the home page your organisation with its pages on social media.
- **Previews of shared links**: every page has the Open Graph and X card tags (title, description, address, image), so a link shared on WhatsApp, Facebook, LinkedIn or X shows a preview. The image is the first photo on the page, else the one under **Settings → Social media**. A theme that writes these tags itself keeps its own.
- Fast pages: WebP images, minified scripts and styles, and caching.
- Old addresses that changed (for example after **Optimise existing images**) redirect permanently (301).

## Webshop SEO

Every shop on the XMS gets this without any setting: product pages, the shop page and its categories are ready for Google, Bing and shared links.

### What is automatic

- **Product pages** get a title of their own (the product’s name and price, then the site’s name) and a description from the short description, the price and the site’s name.
- **One address per product.** Addresses with `?utm_…`, `?variant=…` or another variant’s address point search engines at the product (canonical address), so Google never sees the same product twice.
- **Structured data** (JSON-LD) on every product page: the product with its photos, brand, SKU, price, stock (in stock / sold out), condition and the “was” price; a product with sizes or colours as one product with its variants. Shipping costs and delivery times per country and your return policy are added once you fill them in (see below). Reviews and star ratings are only ever shown when they are real; the XMS never makes them up.
- **Breadcrumbs** for Google: Shop › Category › Product.
- **Shared links** (WhatsApp, Facebook, LinkedIn, X) show the product’s photo, price and availability.
- **The shop page** (a page with a Products block with search and categories): every category has its own address (`/shop?cat=Hoodies`), title and description, and Google gets the list of products. Sorting and tracking parameters point at the category.
- **Kept out of search engines:** search results, the cart and checkout, order pages and customer accounts (noindex, and `robots.txt` asks crawlers to stay out). A category with fewer than 2 products is kept out too, so Google does not see thin pages.
- **Photos** have the product’s name (and variant) as their alternative text and their width and height, so the page does not jump while loading. The first photo of a product page loads first; the others load as visitors scroll.

### The SEO fields of a product

Open a product under **Shop → Products** and unfold **Search engines (SEO)**. A preview shows how the product looks in Google, with the number of characters (titles up to about 60, descriptions up to about 160).

- **Search title** and **Search description**: leave them empty to use the automatic ones.
- **URL part**: the product’s address (`/product/<url part>`). Changing it breaks links to the old address.
- **GTIN** (the EAN or UPC under the barcode) and **MPN** (the manufacturer’s part number): fill them in for branded products. Google Shopping needs them for most products that are sold in other shops too.
- **Condition**: new, refurbished or used.
- **Hide from search engines**: the product stays in your shop, but not in Google, the sitemap or the product feed.

### SEO settings of the shop

Under **Shop → Shop settings → Search engines and Google Shopping**:

- Switch structured data, product tags, the price in titles, the sitemap or the product feed off when a site handles them in another way.
- **Brand for products without one**: for your own products usually the name of your shop.
- **Google product category** and **Google category per shop category** (one per line: `Hoodies = Apparel & Accessories > Clothing`).
- **Description per category** (one per line: `Hoodies: Warm hoodies in sizes S to 3XL.`) and from how many products a category is shown to search engines.
- **Returns**: your return policy (within a number of days, any time or no returns), the days, who pays the return and how customers return a product.
- **Delivery times** in working days (order to dispatch, and on the way). With all four filled in, Google shows the delivery time and your shipping costs (from the shop settings) with your products.

### The product feed for Google Merchant Center

`https://www.example.com/shop-feed.xml` lists every product for sale with its title, description, address, photos, price and sale price, stock, brand, GTIN/MPN, condition, categories, variants (size, colour, grouped) and shipping costs per country. Products without a photo or without a price are left out (Google refuses them); the settings card shows how many products are in the feed.

### What to do once

1. Set the public address of the site (**Settings**, or **Public address of the shop** in the shop settings), so every address in the sitemap and feed is complete.
2. **Google Search Console**: add your site, then submit `https://www.example.com/sitemap.xml` and `https://www.example.com/shop-sitemap.xml` under **Sitemaps**. Check **Shopping → Product snippets** and **Merchant listings** after a few days.
3. **Google Merchant Center**: create an account, verify and claim your website, set up shipping and returns there as well, then add a product source: **Products → Add products → Add products from a file → Enter a link to your file** with `https://www.example.com/shop-feed.xml` and a daily fetch. Free listings in Google Shopping need no advertising budget.
4. **Bing Webmaster Tools**: submit the same sitemaps (you can import them from Search Console).

## Tips

- Write a description of about 150 characters per page that makes people want to click.
- One page, one subject: use headings (H2, H3) in your text.
- Give every image an alternative text.
- Link to your own pages from your text.
