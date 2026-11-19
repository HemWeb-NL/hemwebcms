'use strict';
// The guide to everything HemWeb CMS can do, for the AI (tool cms_guide). Built from the modules that are installed
// (name, description, on/off, permissions, admin sections, block types, their admin API) plus notes on how to use each
// feature with the tools, so a new module shows up here without anyone updating this text.
const NOTES = {
  pages: 'Pages per language with draft, publish and history; subpages by path. Tools: create_page, update_page (all blocks at once), get_page, set_home_page; view_page to check. A page is built from blocks (list_block_types).',
  blocks: 'Block types for pages: hero, richtext, image, cards, contact, map, packages, cta, faq, video, audio and "fixed" (a shared block). Fixed blocks (header notices, footers) are shared between pages: /blocks/fixed in cms_api.',
  navigation: 'Menus with nested items to pages or URLs. Tool set_menu replaces the main menu of a language; cms_api /navigation for other menus.',
  media: 'Media library: images are converted to WebP and resized on upload; videos get a poster. Images you add get a url (/uploads/…) to use in blocks, products and the logo. Uploaded files of the customer: list_files, view_image, read_document.',
  freeimages: 'Free images: find_images searches Openverse and Wikimedia Commons (public domain and CC0 by default; licence "attribution" adds CC BY/BY-SA, then show the credit), add_image puts one in the media library with maker and licence. add_image with a url adds any public image you found on the web (only images the customer may use).',
  settings: 'Site settings (name, tagline, contact, languages, public url), themes (list_themes, set_theme: 50 presets in the HemWeb house style, colours and fonts), modules on/off, versions, migrations, backups and integrations.',
  shop: 'Webshop: products (price incl. VAT in cents, VAT 0/9/21, stock or unlimited, category, brand, "was" price, featured, weight, deposit, units per package), a step-by-step checkout, orders with status, refunds, invoices by mail, customer accounts (optional), a finance overview. Payments: Mollie, Stripe, PayPal, Skrill, Tikkie, Rabo Smart Pay, ING Checkout (Pay.), Revolut, bunq and bank transfer, each method on/off with its own fees (/shop/settings, provider {id, enabled, keys}). Shipping: Sendcloud, MyParcel, PostNL and DHL labels with track & trace and pick-up points; or own delivery by postal code areas with time slots, minimum order and opening hours (shop-local); pick-up at the shop. Blocks: products (grid/carousel by category or featured), opening_hours, delivery_check.',
  dropship: 'Dropshipping: suppliers CJdropshipping, BigBuy, Printful, Printify and AliExpress (keys under Dropshipping → Settings, the owner fills them in). Tools: dropship_suppliers (which are ready), dropship_search (find products; BigBuy needs a category), dropship_product (variants, cost, stock, suggested price), dropship_import (makes shop products with photos and the price from the markup rules, or a price you give). Stock and prices are updated every few hours; paid orders go to the supplier as the owner chose (manual, draft, automatic). Never place or pay supplier orders yourself.',
  forms: 'Form builder with a ready-made contact form, submissions and email notifications; the form block puts one on a page. cms_api /forms.',
  mail: 'SMTP settings, HTML email templates designed in the email designer (order mails, password reset, newsletter …) and a mail log. cms_api /mail/templates.',
  newsletter: 'Newsletter: subscribers and lists, a sign-up block with double opt-in, campaigns designed in the email designer, sent now or later.',
  blog: 'Blog: posts per language with cover photo, categories, rich text, RSS, an overview with pages and a "latest posts" block (blog-posts).',
  analytics: 'Cookieless built-in statistics, optional Google Analytics 4 with a consent banner.',
  auth: 'Sign in to the CMS with Google, Microsoft, Apple or Firebase (login providers).',
  users: 'Users and roles with permissions (not available to the AI tools).',
  support: 'Live chat on every page: the AI answers visitors from the site content (Anthropic or OpenAI key of the owner, or the HemWeb bridge), visitors can ask for a person, the owner answers under Chat.',
  webmail: 'Webmail in the CMS: mailboxes over IMAP/SMTP, folders, search, attachments, new-mail notifications.',
  notifications: 'Notifications at the top right of the CMS for orders, forms, AI builds, dropshipping and more.',
  tests: 'Tests: unit and functional tests and a crawler that checks every page for broken links, missing titles and alt texts; by hand or nightly.',
  security: 'Security: daily npm audit of the CMS and custom modules, and the security report.',
  updates: 'CMS updates from its repository: build, trial start, install on restart, automatic way back.',
  search: 'Site search at /search (pages, blog posts, products) with a search box in the header, and sitemaps: /sitemap.xml for search engines and the readable /sitemap page.',
  hemweb: 'HemWeb hosting: the setup chat and these tools on sites HemWeb installed; the "Assistant" chat after the setup.',
};

const HOWTO = `HOW TO WORK
- Read before you change: get_site, list_modules, api_reference (every admin API path), then the feature's own tools.
- Content: pages are made of blocks; put products, forms, blog posts, newsletter sign-up, opening hours and delivery checks on pages with their blocks.
- Images: use the customer's own files first (list_files); otherwise find_images + add_image (free licences), and set alt texts.
- Webshop: switch it on with list_modules/cms_api if needed, set /shop/settings (payments, shipping, countries), add products (cms_api POST /shop/products or dropship_import), place the products block on a page, check with view_page.
- Anything the CMS does not do yet: write_module (see its guide). Check every change with view_page.
- Keys, passwords and payment details are filled in by the owner in the CMS, never by you.`;

function guide({ mods, api, blocks }) {
  const endpoints = [];
  for (const l of (api && api.stack) || []) if (l.route) for (const m of Object.keys(l.route.methods)) endpoints.push(`${m.toUpperCase()} ${l.route.path}`);
  const DENY = /^\w+ \/(users|roles|auth|auth-settings|sessions|security|setup|system|hemweb)(\/|$)/i;
  const prefixOf = (e) => (/^\w+ \/([a-z0-9-]+)/i.exec(e) || [])[1] || '';
  const byPrefix = new Map();
  for (const e of [...new Set(endpoints)].filter((x) => !DENY.test(x))) { const p = prefixOf(e); if (!byPrefix.has(p)) byPrefix.set(p, []); byPrefix.get(p).push(e); }
  const API_OF = { shop: ['shop'], dropship: ['dropship'], freeimages: ['free-images'], pages: ['pages'], blocks: ['blocks', 'block-types'], navigation: ['navigation', 'menus'], media: ['media'], forms: ['forms'], mail: ['mail'], newsletter: ['newsletter'], blog: ['blog'], analytics: ['analytics'], settings: ['settings', 'themes', 'modules'], support: ['support'], webmail: ['webmail'], notifications: ['notifications'], tests: ['tests'] };
  const blockTypes = blocks && blocks.list ? blocks.list().filter((b) => b.type !== 'fixed') : [];
  const modules = mods.info().map((m) => {
    const full = mods.list().find((x) => x.id === m.id) || {};
    const own = (API_OF[m.id] || [m.id]).flatMap((p) => byPrefix.get(p) || []);
    return {
      id: m.id, name: m.name, enabled: m.enabled, custom: !!m.external, what: m.description || '', how: NOTES[m.id] || '',
      admin: (Array.isArray(full.admin) ? full.admin : []).map((a) => a.label),
      blocks: Object.entries(full.blocks || {}).map(([k, b]) => `${k} (${(b && b.label) || k})`),
      api: own.slice(0, 40),
    };
  });
  return {
    product: 'HemWeb CMS', version: require('../../core/config').CMS_VERSION,
    how_to_work: HOWTO,
    modules,
    block_types: blockTypes.map((b) => `${b.type} (${b.label || b.type})`).slice(0, 100),
    note: 'A module that is off can be switched on with cms_api (see api_reference: modules). Use api_reference for the full list of admin API paths.',
  };
}

module.exports = { guide, NOTES };
