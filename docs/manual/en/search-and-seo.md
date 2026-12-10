# Search and SEO

## Search on your site

Every site has a search page at `/search` (`/en/search` on a site with several languages). It searches the published pages, blog posts and products in the visitor’s language and shows the results in your theme. The theme puts a search button in the header, and the **Search box** block adds a search field to any page.

## Sitemaps

- `/sitemap.xml` lists every published page (with its translations), blog post and product for search engines, and is announced in `robots.txt`.
- `/blog-sitemap.xml` lists the blog posts.
- `/sitemap` is the same as a readable page for visitors.

Submit `https://www.example.com/sitemap.xml` once in Google Search Console and Bing Webmaster Tools.

## What the XMS does for search engines

- A **title and description** per page (Page settings). Without them, the page title and the start of the text are used.
- **Language links** (hreflang) between translations.
- **Structured data**: products with their price, availability and brand, and blog posts as articles; on the home page your organisation with its pages on social media.
- **Previews of shared links**: every page has the Open Graph and X card tags (title, description, address, image), so a link shared on WhatsApp, Facebook, LinkedIn or X shows a preview. The image is the first photo on the page, else the one under **Settings → Social media**. A theme that writes these tags itself keeps its own.
- Fast pages: WebP images, minified scripts and styles, and caching.
- Old addresses that changed (for example after **Optimise existing images**) redirect permanently (301).

## Tips

- Write a description of about 150 characters per page that makes people want to click.
- One page, one subject: use headings (H2, H3) in your text.
- Give every image an alternative text.
- Link to your own pages from your text.
