// HemWeb CMS: webshop SEO in the admin (10 Dec 2026, src/modules/shop/seo.js).
//   HWShopSeo.product(box, p, f)  the "Search engines" section of the product editor: own title, description, URL part,
//                                 noindex, GTIN/MPN and condition, with a Google-style preview and character counts.
//                                 The values go along with the product's own save (POST/PUT /shop/products, key "seo").
//   HWShopSeo.settings(host)      the SEO card under Shop settings: structured data, sitemap, the Merchant Center feed,
//                                 returns and delivery times for Google.
(function () {
  'use strict';
  var App = window.App;
  if (!App) return;
  var $ = App.$, $$ = App.$$, esc = App.esc;
  var tr = function (s) { return App.t ? App.t.apply(null, arguments) : s; };

  // the site's name and address for the preview, and the Dutch for these screens (added to the admin's dictionary)
  var meta = null;
  function loadMeta() {
    if (meta) return meta;
    meta = App.api('GET', '/shop/seo/meta').then(function (m) {
      var d = window.HEMWEB_I18N && window.HEMWEB_I18N.nl;
      if (d && m.nl) Object.keys(m.nl).forEach(function (k) { if (d[k] === undefined) d[k] = m.nl[k]; });
      return m;
    }).catch(function () { meta = null; return { site: '', base: location.origin, title_price: true, currency: 'EUR' }; });
    return meta;
  }

  // the product form open right now: its SEO values go along with the product's save
  var current = null;
  var api = App.api;
  App.api = function (method, path, body) {
    if (current && document.body.contains(current.el) && body && typeof body === 'object' && !(body instanceof FormData) &&
      (method === 'POST' || method === 'PUT') && /^\/shop\/products(\/\d+)?$/.test(path)) body.seo = current.read();
    return api.apply(App, arguments);
  };

  var money = function (euros, currency) {
    var n = parseFloat(String(euros || '').replace(',', '.'));
    if (!isFinite(n)) return '';
    try { return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: currency || 'EUR' }).format(n); } catch (e) { return '€ ' + n.toFixed(2); }
  };
  var plain = function (html) { var d = document.createElement('div'); d.innerHTML = String(html || ''); return (d.textContent || '').replace(/\s+/g, ' ').trim(); };
  var clip = function (s, n) { s = String(s || ''); if (s.length <= n) return s; var c = s.slice(0, n - 1), i = c.lastIndexOf(' '); return (i > n * 0.6 ? c.slice(0, i) : c).replace(/[\s,.;:–-]+$/, '') + '…'; };
  var slugify = function (s) { return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80); };
  var count = function (n, max, min) { var cls = n > max ? 'is-over' : (min && n > 0 && n < min ? 'is-short' : 'is-ok'); return '<span class="seo-count ' + cls + '">' + n + ' / ' + max + '</span>'; };

  // ------------------------------------------------------------------ the product editor
  function product(box, p, f) {
    if (!box || !f) return;
    var seo = (p && p.seo) || {};
    var sec = document.createElement('section');
    sec.className = 'shop-seo card';
    sec.innerHTML = '<details' + (seo.title || seo.description || seo.noindex || seo.gtin || seo.mpn ? ' open' : '') + '><summary><b>' + esc(tr('Search engines (SEO)')) + '</b> <span class="small muted">' + esc(tr('How this product shows up in Google')) + '</span></summary>' +
      '<div class="seo-preview" aria-live="polite" translate="no"><div class="seo-preview__site"><span class="seo-preview__fav" aria-hidden="true"></span><span><b data-seo-site></b><small data-seo-url></small></span></div><div class="seo-preview__title" data-seo-ptitle></div><div class="seo-preview__desc" data-seo-pdesc></div></div>' +
      '<div class="form">' +
      '<label class="field"><span>' + esc(tr('Search title')) + ' <span data-seo-tcount></span></span><input data-seo="title" maxlength="150" value="' + esc(seo.title || '') + '"><small>' + esc(tr('Empty: the product name and price. Google shows about 60 characters, with the name of the site.')) + '</small></label>' +
      '<label class="field"><span>' + esc(tr('Search description')) + ' <span data-seo-dcount></span></span><textarea data-seo="description" rows="3" maxlength="400">' + esc(seo.description || '') + '</textarea><small>' + esc(tr('Empty: the short description, the price and the name of the site. About 150 characters that make people want to click.')) + '</small></label>' +
      '<label class="field"><span>' + esc(tr('URL part')) + '</span><input data-seo="slug" value="' + esc((p && p.slug) || '') + '"><small>' + esc(tr('The same as the URL part above. Changing it breaks links to the old address.')) + '</small></label>' +
      '<div class="grid-2"><label class="field"><span>GTIN (EAN / UPC)</span><input data-seo="gtin" inputmode="numeric" value="' + esc(seo.gtin || '') + '"><small>' + esc(tr('The number under the barcode, if the product has one.')) + '</small></label>' +
      '<label class="field"><span>' + esc(tr('Manufacturer part number (MPN)')) + '</span><input data-seo="mpn" value="' + esc(seo.mpn || '') + '"></label></div>' +
      '<label class="field"><span>' + esc(tr('Condition')) + '</span><select data-seo="condition"><option value="">' + esc(tr('As in the SEO settings of the shop')) + '</option><option value="new">' + esc(tr('New')) + '</option><option value="refurbished">' + esc(tr('Refurbished')) + '</option><option value="used">' + esc(tr('Used')) + '</option></select></label>' +
      '<label class="switch field"><input type="checkbox" data-seo="noindex"' + (seo.noindex ? ' checked' : '') + '>' + esc(tr('Hide from search engines (noindex; also left out of the sitemap and the product feed)')) + '</label>' +
      '</div></details>';
    $('[data-seo="condition"]', sec).value = seo.condition || '';
    box.appendChild(sec);
    var field = function (k) { return $('[data-seo="' + k + '"]', sec); };
    var read = function () { return { title: field('title').value.trim(), description: field('description').value.trim(), noindex: field('noindex').checked, gtin: field('gtin').value.trim(), mpn: field('mpn').value.trim(), condition: field('condition').value }; };
    current = { el: sec, read: read };

    loadMeta().then(function (m) {
      function draw() {
        var v = f.data(), own = read();
        if (document.activeElement !== field('slug')) field('slug').value = v.slug || '';
        var slug = slugify(field('slug').value) || slugify(v.name) || 'product';
        var price = money(v.price, m.currency);
        var name = v.name || tr('Product name');
        var title = own.title || (m.title_price && price && parseFloat(String(v.price).replace(',', '.')) > 0 ? name + ' – ' + price : name);
        var shown = m.site && title !== m.site ? title + ' · ' + m.site : title;
        var text = v.summary || plain(v.description);
        var tail = price + ' · ' + (m.site || '');
        var body = text ? clip(text, Math.max(60, 158 - tail.length - 2)) : '';
        var desc = own.description || (body ? body + (/[.!?…]$/.test(body) ? ' ' : '. ') + tail : name + ' – ' + tail);
        var host = String(m.base || location.origin).replace(/^https?:\/\//, '');
        $('[data-seo-site]', sec).textContent = m.site || host;
        $('[data-seo-url]', sec).textContent = host + ' › product › ' + slug;
        $('[data-seo-ptitle]', sec).textContent = clip(shown, 62);
        $('[data-seo-pdesc]', sec).textContent = clip(desc, 162);
        $('[data-seo-tcount]', sec).innerHTML = count(shown.length, 60, 30);
        $('[data-seo-dcount]', sec).innerHTML = count(desc.length, 160, 70);
        sec.classList.toggle('is-noindex', own.noindex);
      }
      var later = App.debounce ? App.debounce(draw, 120) : draw;
      box.addEventListener('input', later); box.addEventListener('change', later);
      // the URL part here and the one above are one field
      field('slug').addEventListener('input', function () {
        var main = $('[data-p=\'["slug"]\']', box);
        if (main) { main.value = field('slug').value; main.dispatchEvent(new Event('input', { bubbles: true })); }
        else if (f.live && f.live.set) f.live.set(['slug'], field('slug').value).catch(function () {});
      });
      draw();
    });
  }

  // ------------------------------------------------------------------ the SEO card under Shop settings
  function settings(host) {
    if (!host) return;
    var card = document.createElement('div');
    card.className = 'card form shop-seo-settings';
    card.innerHTML = '<h2>' + esc(tr('Search engines and Google Shopping')) + '</h2><p class="muted small">' + esc(tr('Loading…')) + '</p>';
    host.appendChild(card);
    loadMeta().then(function () { return App.api('GET', '/shop/seo/settings'); }).then(draw).catch(function (e) { card.innerHTML = '<h2>' + esc(tr('Search engines and Google Shopping')) + '</h2><p class="small">' + esc(e.message) + '</p>'; });

    function draw(r) {
      var s = r.settings;
      var sw = function (k, label) { return '<label class="switch field"><input type="checkbox" data-k="' + k + '"' + (s[k] ? ' checked' : '') + '>' + esc(tr(label)) + '</label>'; };
      var inp = function (k, label, hint, attrs) { return '<label class="field"><span>' + esc(tr(label)) + '</span><input data-k="' + k + '" value="' + esc(s[k] == null ? '' : s[k]) + '"' + (attrs || '') + '>' + (hint ? '<small>' + esc(tr(hint)) + '</small>' : '') + '</label>'; };
      var area = function (k, label, hint, ph) { return '<label class="field"><span>' + esc(tr(label)) + '</span><textarea data-k="' + k + '" rows="3" placeholder="' + esc(ph || '') + '">' + esc(s[k] || '') + '</textarea>' + (hint ? '<small>' + esc(tr(hint)) + '</small>' : '') + '</label>'; };
      var sel = function (k, label, opts) { return '<label class="field"><span>' + esc(tr(label)) + '</span><select data-k="' + k + '">' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(s[k] || '') === o[0] ? ' selected' : '') + '>' + esc(tr(o[1])) + '</option>'; }).join('') + '</select></label>'; };
      var copy = function (label, url) { return '<div class="field"><span>' + esc(tr(label)) + '</span><div class="copy"><input readonly value="' + esc(url) + '" translate="no"></div></div>'; };
      var fd = r.feed || { items: 0, skipped: {} };
      card.innerHTML = '<h2>' + esc(tr('Search engines and Google Shopping')) + '</h2>' +
        '<p class="small muted">' + esc(tr('Product pages get their own title, description, canonical address, product tags for shared links and structured data for Google (price, stock, brand, shipping, returns). Search results, the cart, the checkout and accounts are kept out of search engines.')) + '</p>' +
        sw('structured_data', 'Structured data for Google (products, categories, breadcrumbs)') + sw('social_tags', 'Product tags for shared links (Open Graph)') +
        sw('title_price', 'The price in the title of a product page') + sw('sitemap', 'Products and categories in the sitemap') + sw('feed', 'Product feed for Google Merchant Center') +
        copy('Product feed (Google Merchant Center)', r.feed_url) + copy('Sitemap of the shop', r.sitemap_url) +
        '<p class="small">' + esc(tr('In the feed: {} products.', fd.items)) + (fd.skipped && fd.skipped.image ? ' ' + esc(tr('Left out without a photo: {}.', fd.skipped.image)) : '') + (fd.skipped && fd.skipped.price ? ' ' + esc(tr('Left out without a price: {}.', fd.skipped.price)) : '') + '</p>' +
        (r.public ? '' : '<p class="small warn-text">' + esc(tr('Set the public address of the site (Settings, or Public address of the shop) so search engines and Merchant Center get full addresses.')) + '</p>') +
        '<h3 class="ss-h">' + esc(tr('Products')) + '</h3><div class="grid-2">' +
        inp('brand', 'Brand for products without one', 'For your own products: usually the name of your shop.') +
        sel('condition', 'Condition of the products', [['new', 'New'], ['refurbished', 'Refurbished'], ['used', 'Used']]) + '</div>' +
        inp('google_category', 'Google product category', 'For the feed, for example 1604 or Apparel & Accessories > Clothing.') +
        area('category_map', 'Google category per shop category', 'One per line: shop category = Google category.', 'Hoodies = Apparel & Accessories > Clothing > Activewear') +
        '<h3 class="ss-h">' + esc(tr('Categories')) + '</h3>' +
        inp('thin_category', 'Hide categories with fewer products than', 'Categories with fewer products are kept out of search engines and the sitemap (0: never).', ' inputmode="numeric"') +
        area('category_texts', 'Description per category', 'One per line: category: the description search engines show.', 'Hoodies: Warm hoodies in sizes S to 3XL.') +
        '<h3 class="ss-h">' + esc(tr('Returns')) + '</h3><div class="grid-2">' +
        sel('return_policy', 'Return policy', [['', 'Not given'], ['finite', 'Within a number of days'], ['unlimited', 'Any time'], ['none', 'No returns']]) +
        inp('return_days', 'Days to return a product', '', ' inputmode="numeric"') +
        sel('return_fees', 'Return costs', [['free', 'Free returns'], ['customer', 'The customer pays the return']]) +
        sel('return_method', 'How to return', [['mail', 'By mail'], ['store', 'In the shop'], ['kiosk', 'At a drop-off point']]) + '</div>' +
        '<h3 class="ss-h">' + esc(tr('Delivery times')) + '</h3><p class="small muted">' + esc(tr('In working days. With all four filled in, Google shows the delivery time and shipping costs (the shipping costs of the shop) with your products.')) + '</p><div class="grid-2">' +
        inp('handling_min', 'Order to dispatch: at least', '', ' inputmode="numeric"') + inp('handling_max', 'Order to dispatch: at most', '', ' inputmode="numeric"') +
        inp('transit_min', 'On the way: at least', '', ' inputmode="numeric"') + inp('transit_max', 'On the way: at most', '', ' inputmode="numeric"') + '</div>' +
        '<div class="row"><button type="button" class="btn btn-red btn-sm" data-seo-save>' + esc(tr('Save')) + '</button></div>';
      $('[data-seo-save]', card).addEventListener('click', function (e) {
        var body = {};
        $$('[data-k]', card).forEach(function (el) { body[el.getAttribute('data-k')] = el.type === 'checkbox' ? el.checked : el.value; });
        App.busy(e.currentTarget, App.api('PUT', '/shop/seo/settings', body).then(function (x) { draw(x); App.toast(tr('SEO settings saved')); }).catch(App.fail));
      });
    }
  }

  window.HWShopSeo = { product: product, settings: settings };
})();
