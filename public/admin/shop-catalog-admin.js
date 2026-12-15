// HemWeb CMS: the shop's category tree and product translations in the admin (15 Dec 2026; src/modules/shop/categories.js,
// src/modules/shop/translate.js).
//   Shop → Categories             the tree: add, rename, move under another category, order, remove; "Sort products
//                                 into categories"; "Add the standard categories"; automatic sorting of imports on/off.
//   HWShopCatalog.product(box,p,f) in the product editor: the categories to choose from (with their parents), and the
//                                 product's texts in the site's other languages (Claude's, or the owner's own: those
//                                 are marked "written by hand" and never overwritten). They go along with the product's
//                                 save (key "translations").
//   HWShopCatalog.settings(host)  the Translations card under Shop settings: on/off, the Claude key, the model, the
//                                 languages, words to keep, and "Translate all products" with its progress.
(function () {
  'use strict';
  var App = window.App;
  if (!App) return;
  var V = App.views, $ = App.$, $$ = App.$$, esc = App.esc, I = App.icon;
  var tr = function (s) { return App.t ? App.t.apply(null, arguments) : s; };
  var LANGS = { en: 'English', nl: 'Nederlands', de: 'Deutsch', fr: 'Français', es: 'Español', pt: 'Português', it: 'Italiano', pl: 'Polski' };
  var langName = function (l) { return LANGS[l] || l.toUpperCase(); };

  // =========================== Shop → Categories ===========================
  V['shop-categories'] = { title: 'Categories', render: function (c) {
    App.setTitle(tr('Categories'), '<button class="btn btn-red" id="cat-new">' + I('plus') + esc(tr('New category')) + '</button>');
    var data = null;
    function parentOptions(self, cur) {
      var skip = {};
      if (self) { skip[self.id] = 1; var grow = true; while (grow) { grow = false; data.categories.forEach(function (x) { if (x.parent_id && skip[x.parent_id] && !skip[x.id]) { skip[x.id] = 1; grow = true; } }); } }
      return '<option value="">' + esc(tr('— at the top —')) + '</option>' + data.categories.filter(function (x) { return x.id && !skip[x.id]; }).map(function (x) {
        return '<option value="' + x.id + '"' + (x.id === cur ? ' selected' : '') + '>' + new Array(x.depth + 1).join('— ') + esc(x.name) + '</option>';
      }).join('');
    }
    function draw(r) {
      data = r;
      var s = r.settings || {};
      var rows = r.categories.map(function (x) {
        if (!x.id) return '<tr class="muted"><td style="padding-left:' + (0.6 + x.depth * 1.6) + 'rem">' + esc(x.name) + ' <span class="small">(' + esc(tr('not in the tree')) + ')</span></td><td>' + x.total + '</td><td></td><td></td></tr>';
        return '<tr data-cat="' + x.id + '"><td style="padding-left:' + (0.6 + x.depth * 1.6) + 'rem"><span class="cat-tree__name">' + (x.depth ? '<span class="muted" aria-hidden="true">└ </span>' : '') +
          '<input class="cat-name" data-f="name" value="' + esc(x.name) + '" aria-label="' + esc(tr('Name')) + '" maxlength="80"></span>' + (x.key ? ' <span class="chip">' + esc(tr('standard')) + '</span>' : '') + '</td>' +
          '<td>' + (x.total !== x.products ? x.products + ' <span class="small muted">/ ' + x.total + '</span>' : x.products) + '</td>' +
          '<td><select data-f="parent" aria-label="' + esc(tr('Under')) + '">' + parentOptions(x, x.parent_id) + '</select></td>' +
          '<td class="actions"><button class="icon-btn" data-up title="' + esc(tr('Up')) + '" aria-label="' + esc(tr('Up')) + '">↑</button><button class="icon-btn" data-down title="' + esc(tr('Down')) + '" aria-label="' + esc(tr('Down')) + '">↓</button>' +
          '<button class="btn btn-sm" data-save-cat>' + esc(tr('Save')) + '</button><button class="icon-btn" data-del-cat aria-label="' + esc(tr('Remove')) + '">' + I('trash') + '</button></td></tr>';
      }).join('');
      var last = r.last_sort || (r.result || null);
      c.innerHTML = '<div class="stack shop-cats-admin">' +
        '<div class="card"><p class="small muted">' + esc(tr('Categories can have categories under them: Clothing › Hoodies, T-shirts … The shop shows a main category with everything under it, and the menu opens the categories under it. A product is in one category; the products of a category you remove go to the category above it.')) + '</p>' +
        (r.categories.length ? '<table class="table cat-tree"><thead><tr><th>' + esc(tr('Category')) + '</th><th>' + esc(tr('Products')) + '</th><th>' + esc(tr('Under')) + '</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>' : '<p class="empty">' + esc(tr('No categories yet.')) + '</p>') + '</div>' +
        '<div class="card form"><h2>' + esc(tr('Sorting products')) + '</h2>' +
        '<label class="switch field"><input type="checkbox" id="cat-auto"' + (s.auto !== false ? ' checked' : '') + '>' + esc(tr('Put imported supplier products in a category by themselves (from the supplier’s product type: T-shirt, hoodie, mug …)')) + '</label>' +
        '<p class="small muted">' + esc(tr('Missing categories are added to the standard tree (Clothing, Accessories, Home & living). A product whose category you chose yourself is never moved.')) + '</p>' +
        '<div class="row" style="gap:.5rem;flex-wrap:wrap"><button class="btn btn-sm" id="cat-sort">' + I('refresh') + esc(tr('Sort products into categories')) + '</button><button class="btn btn-sm" id="cat-defaults">' + I('plus') + esc(tr('Add the standard categories')) + '</button></div>' +
        (last ? '<p class="small" id="cat-sort-result">' + esc(tr('Last sorted: {} products moved, {} categories added.', last.products || 0, last.created || 0)) + '</p>' : '') +
        '</div></div>';
    }
    function load() { return App.api('GET', '/shop/categories').then(draw); }
    c.addEventListener('click', function (e) {
      var tr_ = e.target.closest('tr[data-cat]'), id = tr_ && tr_.getAttribute('data-cat');
      if (e.target.closest('[data-save-cat]') && tr_) {
        var p = $('[data-f="parent"]', tr_).value;
        App.busy(e.target.closest('button'), App.api('PUT', '/shop/categories/' + id, { name: $('[data-f="name"]', tr_).value, parent_id: p ? +p : null }).then(function (r) { draw(r); App.toast(tr('Category saved')); }).catch(App.fail));
      }
      if (e.target.closest('[data-up]') || e.target.closest('[data-down]')) App.api('POST', '/shop/categories/' + id + '/move', { dir: e.target.closest('[data-up]') ? 'up' : 'down' }).then(draw).catch(App.fail);
      if (e.target.closest('[data-del-cat]')) {
        App.confirm(tr('Remove this category? Its products and categories go to the category above it.'), tr('Remove'), true).then(function (ok) { if (ok) App.api('DELETE', '/shop/categories/' + id).then(draw).catch(App.fail); });
      }
      if (e.target.closest('#cat-sort')) {
        App.busy(e.target.closest('button'), App.api('POST', '/shop/categories/sort-products', { all: true }).then(function (r) { draw(r); var x = r.result || {}; App.toast(tr('{} products moved into the category tree.', x.products || 0)); }).catch(App.fail));
      }
      if (e.target.closest('#cat-defaults')) App.busy(e.target.closest('button'), App.api('POST', '/shop/categories/defaults', {}).then(function (r) { draw(r); App.toast(tr('Standard categories added')); }).catch(App.fail));
    });
    c.addEventListener('change', function (e) {
      if (e.target.id === 'cat-auto') App.api('PUT', '/shop/categories/settings', { auto: e.target.checked }).then(function (r) { draw(r); App.toast(tr('Saved')); }).catch(App.fail);
    });
    $('#cat-new').addEventListener('click', function () {
      var box = document.createElement('div');
      box.className = 'form';
      box.innerHTML = '<label class="field"><span>' + esc(tr('Name')) + '</span><input id="nc-name" maxlength="80"></label><label class="field"><span>' + esc(tr('Under')) + '</span><select id="nc-parent">' + parentOptions(null, null) + '</select></label>';
      var m = App.modal(tr('New category'), box, { foot: '<span class="grow"></span><button class="btn" data-close>' + esc(tr('Cancel')) + '</button><button class="btn btn-red" data-ok>' + esc(tr('Add')) + '</button>' });
      $('[data-ok]', m.el).addEventListener('click', function (e) {
        var p = $('#nc-parent', box).value;
        App.busy(e.currentTarget, App.api('POST', '/shop/categories', { name: $('#nc-name', box).value, parent_id: p ? +p : null }).then(function (r) { m.close(); draw(r); App.toast(tr('Category added')); }).catch(App.fail));
      });
      setTimeout(function () { var i = $('#nc-name', box); if (i) i.focus(); }, 30);
    });
    return load();
  } };

  // =========================== the product editor ===========================
  var current = null;
  var api = App.api;
  App.api = function (method, path, body) {
    if (current && document.body.contains(current.el) && body && typeof body === 'object' && !(body instanceof FormData) &&
      (method === 'POST' || method === 'PUT') && /^\/shop\/products(\/\d+)?$/.test(path)) { var t = current.read(); if (t) body.translations = t; }
    return api.apply(App, arguments);
  };
  var FIELDS = [['name', 'Name', 'input'], ['summary', 'Short description', 'textarea'], ['description', 'Description (HTML)', 'html'], ['seo_title', 'Search title', 'input'], ['seo_description', 'Search description', 'textarea']];
  function product(box, p, f) {
    if (!box) return;
    // the categories to choose from, with the category above them
    App.api('GET', '/shop/categories').then(function (r) {
      var inp = $('[data-p=\'["category"]\']', box);
      if (!inp || !r.categories) return;
      var dl = document.createElement('datalist');
      dl.id = 'shop-cat-list-' + Math.random().toString(36).slice(2, 7);
      dl.innerHTML = r.categories.map(function (x) { return '<option value="' + esc(x.name) + '">' + esc(x.parent ? x.parent + ' › ' + x.name : x.name) + '</option>'; }).join('');
      box.appendChild(dl);
      inp.setAttribute('list', dl.id);
      inp.setAttribute('autocomplete', 'off');
    }).catch(function () {});
    if (!p || !p.id) return;
    var sec = document.createElement('section');
    sec.className = 'shop-tr card';
    sec.innerHTML = '<details><summary><b>' + esc(tr('Translations')) + '</b> <span class="small muted" data-tr-sum>' + esc(tr('Loading…')) + '</span></summary><div data-tr-body></div></details>';
    box.appendChild(sec);
    var loaded = null;
    current = { el: sec, read: function () {
      if (!loaded) return null;
      var out = {};
      $$('[data-tr-lang]', sec).forEach(function (g) {
        var l = g.getAttribute('data-tr-lang'), o = {};
        $$('[data-tr-f]', g).forEach(function (el) { o[el.getAttribute('data-tr-f')] = el.value; });
        out[l] = o;
      });
      return out;
    } };
    App.api('GET', '/shop/products/' + p.id + '/translations').then(function (r) {
      loaded = r;
      var langs = r.languages || [];
      $('[data-tr-sum]', sec).textContent = langs.length ? tr('From {} into {}', langName(r.source_lang), langs.map(langName).join(', ')) + (r.active ? '' : ' · ' + tr('translating with Claude is off')) : tr('The site has one language');
      $('[data-tr-body]', sec).innerHTML = langs.length ? langs.map(function (l) {
        var t = r.translations[l] || {}, man = t.manual || [];
        var stat = t.status === 'error' ? '<span class="chip warn">' + esc(tr('Not translated yet')) + '</span> <span class="small muted">' + esc(t.error || '') + '</span>' : t.status === 'done' ? '<span class="chip ok">' + esc(tr('Translated by Claude')) + '</span>' : '';
        return '<fieldset class="shop-tr__lang" data-tr-lang="' + esc(l) + '"><legend>' + esc(langName(l)) + ' ' + stat + '</legend>' + FIELDS.map(function (fd) {
          var v = t[fd[0]] || '', ph = (r.source || {})[fd[0]] || '', mine = man.indexOf(fd[0]) >= 0;
          var ctl = fd[2] === 'input' ? '<input data-tr-f="' + fd[0] + '" value="' + esc(v) + '" placeholder="' + esc(ph) + '">' : '<textarea data-tr-f="' + fd[0] + '" rows="' + (fd[2] === 'html' ? 6 : 2) + '" placeholder="' + esc(ph) + '"' + (fd[2] === 'html' ? ' spellcheck="true" class="mono small"' : '') + '>' + esc(v) + '</textarea>';
          return '<label class="field"><span>' + esc(tr(fd[1])) + (mine ? ' <span class="chip">' + esc(tr('written by hand')) + '</span>' : '') + '</span>' + ctl + '</label>';
        }).join('') + '<p class="small muted">' + esc(tr('What you change here is yours: Claude never overwrites it. Empty a field to let Claude translate it again.')) + '</p></fieldset>';
      }).join('') : '<p class="small muted">' + esc(tr('Add a language to the site (Settings → Languages) to translate products.')) + '</p>';
    }).catch(function (e) { $('[data-tr-sum]', sec).textContent = e.message; });
  }

  // =========================== Shop settings → Translations ===========================
  function settings(host) {
    if (!host) return;
    var card = document.createElement('div');
    card.className = 'card form shop-tr-settings';
    card.innerHTML = '<h2>' + esc(tr('Translations')) + '</h2><p class="muted small">' + esc(tr('Loading…')) + '</p>';
    host.appendChild(card);
    var poll = null;
    function draw(r) {
      var s = r.settings, st = r.status || {};
      var keyNote = s.key_set ? tr('A key is saved: {}', s.key_masked) : s.key_source === 'support' ? tr('Using the Claude key of the live chat (Support). Paste a key here to use another one.') : tr('Paste your Anthropic API key (console.anthropic.com → API keys).');
      card.innerHTML = '<h2>' + esc(tr('Translations')) + '</h2>' +
        '<p class="small muted">' + esc(tr('Claude translates the names and descriptions of your products into the languages of your site, imported supplier products as soon as they come in. Brand names, sizes and colours stay as they are; what you write yourself is never overwritten. Off: nothing is sent to Claude.')) + '</p>' +
        '<label class="switch field"><input type="checkbox" data-k="enabled"' + (s.enabled ? ' checked' : '') + '>' + esc(tr('Translate products with Claude')) + '</label>' +
        '<label class="switch field"><input type="checkbox" data-k="auto"' + (s.auto ? ' checked' : '') + '>' + esc(tr('New and changed products by themselves (else only with the button below)')) + '</label>' +
        '<label class="field"><span>' + esc(tr('Claude API key')) + '</span><input type="password" data-k="anthropic_key" autocomplete="off" placeholder="' + esc(s.key_set ? s.key_masked : 'sk-ant-…') + '"><small>' + esc(keyNote) + ' ' + esc(tr('Leave empty to keep it; "-" removes it.')) + '</small></label>' +
        '<div class="grid-2"><label class="field"><span>' + esc(tr('Model')) + '</span><input data-k="model" value="' + esc(s.model) + '" placeholder="' + esc(s.default_model) + '"><small>' + esc(tr('Empty: {}', s.model_used)) + '</small></label>' +
        '<label class="field"><span>' + esc(tr('Products are written in')) + '</span><select data-k="source_lang"><option value="">' + esc(tr('The site’s language')) + '</option>' + Object.keys(LANGS).map(function (l) { return '<option value="' + l + '"' + (s.source_lang === l ? ' selected' : '') + '>' + esc(LANGS[l]) + '</option>'; }).join('') + '</select><small>' + esc(tr('Supplier products: in the dropshipping language ({}).', langName(s.supplier_lang))) + '</small></label></div>' +
        '<div class="field"><span>' + esc(tr('Into')) + '</span><div class="row" style="gap:.8rem;flex-wrap:wrap">' + s.site_languages.map(function (l) { return '<label class="check"><input type="checkbox" data-lang="' + l + '"' + (!s.languages.length || s.languages.indexOf(l) >= 0 ? ' checked' : '') + '> ' + esc(langName(l)) + '</label>'; }).join('') + '</div></div>' +
        '<label class="field"><span>' + esc(tr('Words that stay as they are')) + '</span><input data-k="keep" value="' + esc(s.keep) + '" placeholder="Pepecoin, PEP"><small>' + esc(tr('Separated by commas. Brands, the site’s name and the shop’s coin always stay.')) + '</small></label>' +
        '<label class="switch field"><input type="checkbox" data-k="colours"' + (s.colours ? ' checked' : '') + '>' + esc(tr('Translate colour names too')) + '</label>' +
        '<div class="row" style="gap:.5rem;flex-wrap:wrap"><button type="button" class="btn btn-red btn-sm" data-tr-save>' + esc(tr('Save')) + '</button><button type="button" class="btn btn-sm" data-tr-test' + (s.key_source ? '' : ' disabled') + '>' + esc(tr('Test the key')) + '</button></div>' +
        '<h3 class="ss-h">' + esc(tr('Translate all products')) + '</h3>' +
        '<div class="tr-progress" role="status" aria-live="polite"><progress max="' + Math.max(1, st.total) + '" value="' + st.done + '"></progress> <span class="small">' + esc(tr('{} of {} translations ready', st.done, st.total)) + (st.errors ? ' · ' + esc(tr('{} waiting to be tried again', st.errors)) : '') + (st.running ? ' · ' + esc(tr('busy: {}', st.current || '…')) : '') + '</span>' +
        (st.last_error ? '<p class="small warn-text">' + esc(st.last_error) + '</p>' : '') + '</div>' +
        '<div class="row" style="gap:.5rem"><button type="button" class="btn btn-sm" data-tr-run' + (s.active && !st.running ? '' : ' disabled') + '>' + I('globe') + esc(st.running ? tr('Translating…') : tr('Translate all products')) + '</button>' + (st.running ? '<button type="button" class="btn btn-sm" data-tr-stop>' + esc(tr('Stop')) + '</button>' : '') + '</div>';
      clearTimeout(poll);
      if (st.running && document.body.contains(card)) poll = setTimeout(function () { App.api('GET', '/shop/translations/settings').then(draw).catch(function () {}); }, 2000);
    }
    App.api('GET', '/shop/translations/settings').then(draw).catch(function (e) { card.innerHTML = '<h2>' + esc(tr('Translations')) + '</h2><p class="small">' + esc(e.message) + '</p>'; });
    card.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-tr-save')) {
        var body = { languages: [] };
        $$('[data-k]', card).forEach(function (el) { var k = el.getAttribute('data-k'); body[k] = el.type === 'checkbox' ? el.checked : el.value; });
        if (!body.anthropic_key) delete body.anthropic_key;
        var all = $$('[data-lang]', card), on = all.filter(function (x) { return x.checked; });
        body.languages = on.length === all.length ? [] : on.map(function (x) { return x.getAttribute('data-lang'); });
        App.busy(b, App.api('PUT', '/shop/translations/settings', body).then(function (r) { draw(r); App.toast(tr('Translation settings saved')); }).catch(App.fail));
      }
      if (b.hasAttribute('data-tr-test')) App.busy(b, App.api('POST', '/shop/translations/test', {}).then(function (r) { App.toast(tr('Claude answers ({}): “{}”', r.model, r.sample)); }).catch(App.fail));
      if (b.hasAttribute('data-tr-run')) App.busy(b, App.api('POST', '/shop/translations/run', {}).then(function () { return App.api('GET', '/shop/translations/settings'); }).then(draw).catch(App.fail));
      if (b.hasAttribute('data-tr-stop')) App.api('POST', '/shop/translations/stop', {}).then(function () { return App.api('GET', '/shop/translations/settings'); }).then(draw).catch(App.fail);
    });
  }

  window.HWShopCatalog = { product: product, settings: settings };
})();
