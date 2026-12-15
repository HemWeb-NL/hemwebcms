// HemWeb CMS: address fields that follow the customer's country, for any form on a site (10 Dec 2026).
// The same formats as the shop's checkout (src/modules/shop/address-formats.js): the fields of the country, in its
// order and with its names, which ones are required, the postal code with an example and its pattern (none where the
// country has no postal codes), and the list of states or provinces where an address needs one.
//
//   <script src="/shop-assets/address.js" defer></script>
//   <form data-hw-address data-countries="NL,BE,DE" data-lang="nl">
//     <select name="country"></select>          (optional: added when missing; filled when empty)
//     <div data-hw-address-fields></div>         (optional: added after the country select)
//   </form>
//
// data-countries: ISO codes, '*' for every country, or nothing for the shop's own countries. data-lang: the language
// of the names and labels (default: the page's <html lang>). data-country: the country chosen at first.
// The formats come from /shop-api/address-formats (the shop module), or from window.HEMWEB_ADDRESS_FORMATS / a
// data-formats attribute (JSON of { CC: format }) on sites without the shop module. Before the form is sent, hidden
// fields street (the first line, "Kerkstraat 1A" / "350 Fifth Avenue") and address2 are filled in, so a server always
// gets: street, address2, district, city, region, postal_code, country (+ street_name, house_number, house_addition).
// In code: HemwebAddress.mount(form, { countries, lang, country, formats, formatsUrl, labels, autocomplete, prefix })
//   → { country(), value(), check(), problem(), fill(), set(address), draw(cc), ready }
// Since 10 Dec 2026 (hemweb.nl, TheorieDelft):
// - data-formats-url / formatsUrl: a URL that answers { formats: { CC: format }, labels, autocomplete } (a site's own
//   list of countries, without the shop module); the formats may be compact (address-formats.js compact()): their
//   labels and autocomplete are merged with the shared ones (labels / autocomplete, given or from that answer).
// - fields drawn by the server for the chosen country (data-hw-address-country="NL" on the fields box) stay as they
//   are, with their values and error messages, until the customer picks another country.
// - fields in a hidden part of the form ([hidden], a disabled fieldset) are not checked; problem() checks without
//   showing the browser's message, fill() fills the hidden street/address2 without sending the form, and
//   set(address) chooses the country and fills in a saved address ({ street, address2, city, region, postal_code … }).
(function () {
  'use strict';
  if (window.HemwebAddress) return;
  var API = '/shop-api';
  var cache = {}; // country|lang → format (a promise)
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var get = function (url) { return fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }); };
  var OPTIONAL = { en: '(optional)', nl: '(optioneel)', de: '(optional)', fr: '(facultatif)', es: '(opcional)' };
  var CHOOSE = { en: 'Choose', nl: 'Kies', de: 'Wählen', fr: 'Choisir', es: 'Elegir' };
  var ENTER = { en: 'Enter your {}', nl: 'Vul je {} in' };
  var VALID = { en: 'Enter a valid {}, like {}', nl: 'Vul een geldige {} in, zoals {}' };
  var DIGITS = { en: 'Enter the house number in digits', nl: 'Vul het huisnummer in cijfers in' };
  var FIELDS = ['street_name', 'house_number', 'house_addition', 'line1', 'line2', 'district', 'city', 'region', 'postal_code'];
  var INPUT = { house_number: 'inputmode="numeric" maxlength="6"', house_addition: 'maxlength="6"', postal_code: 'maxlength="12"' };
  var fill = function (s, args) { args = [].concat(args); return String(s).replace(/\{\}/g, function () { return args.length ? args.shift() : ''; }); };

  // The markup (styled by the site; a strict CSP allows no styles from here): rows of fields,
  //   <div class="hw-addr-row hw-addr-row--2"><label class="hw-addr-field hw-addr-f-postal_code"><span>Postcode</span><input …></label>…</div>
  // e.g. .hw-addr-row { display: flex; flex-wrap: wrap; gap: 0 1rem } .hw-addr-field { flex: 2 1 12rem }
  //      .hw-addr-f-house_number, .hw-addr-f-house_addition, .hw-addr-f-postal_code { flex: 1 1 6rem }
  function mount(form, opts) {
    opts = opts || {};
    var ds = form.dataset || {};
    var lang = String(opts.lang || ds.lang || document.documentElement.lang || 'en').slice(0, 2).toLowerCase();
    var prefix = opts.prefix || ds.prefix || '';
    var inline = opts.formats || window.HEMWEB_ADDRESS_FORMATS || (ds.formats ? JSON.parse(ds.formats) : null);
    var url = opts.formatsUrl || ds.formatsUrl || '';
    var shared = { labels: opts.labels || null, autocomplete: opts.autocomplete || null };
    var wanted = opts.countries || ds.countries || '';
    var t = function (map) { return map[lang] || map.en; };
    var el = function (k) { return form.querySelector('[name="' + prefix + k + '"]'); };
    var sel = el('country');
    if (!sel) { sel = document.createElement('select'); sel.name = prefix + 'country'; sel.autocomplete = 'country'; form.insertBefore(sel, form.firstChild); }
    var box = form.querySelector('[data-hw-address-fields]');
    if (!box) { box = document.createElement('div'); box.setAttribute('data-hw-address-fields', ''); sel.parentNode.insertBefore(box, (sel.closest('label') || sel).nextSibling); }
    var current = null;

    // the format of a country: given inline, or from the shop (cached per language)
    // a compact format gets the labels and autocomplete every country shares
    function full(f) {
      if (!f) return null;
      return Object.assign({}, f, { labels: Object.assign({}, shared.labels, f.labels), autocomplete: f.autocomplete || shared.autocomplete });
    }
    function formatOf(cc) {
      if (inline) return Promise.resolve(full(inline[cc]));
      var key = cc + '|' + lang;
      if (!cache[key]) cache[key] = get(API + '/address-formats?country=' + encodeURIComponent(cc) + '&lang=' + lang).then(function (r) { return r.format; });
      return cache[key];
    }
    function values() { var o = {}; FIELDS.forEach(function (k) { var e = el(k); if (e) o[k] = e.value.trim(); }); return o; }
    function draw(cc, keep) {
      return formatOf(cc).then(function (f) {
        if (!f) return;
        current = f; keep = keep || values();
        box.setAttribute('data-hw-address-country', cc);
        var labels = Object.assign({}, f.labels);
        box.innerHTML = f.rows.map(function (row) {
          return '<div class="hw-addr-row hw-addr-row--' + row.length + '">' + row.map(function (k) {
            var req = f.require.indexOf(k) >= 0, ac = f.autocomplete && f.autocomplete[k] ? ' autocomplete="' + f.autocomplete[k] + '"' : '';
            var label = (labels[k] || k) + (!req && k !== 'line2' && k !== 'house_addition' ? ' ' + t(OPTIONAL) : '');
            var ph = k === 'postal_code' && f.example ? ' placeholder="' + esc(f.example) + '"' : '';
            var ctl = k === 'region' && f.regions
              ? '<select name="' + prefix + 'region"' + ac + (req ? ' required' : '') + '><option value="">' + esc(t(CHOOSE)) + '</option>' + f.regions.map(function (r) { return '<option value="' + esc(r[0]) + '">' + esc(r[1]) + '</option>'; }).join('') + '</select>'
              : '<input type="text" name="' + prefix + k + '"' + ac + ph + ' ' + (INPUT[k] || 'maxlength="150"') + (req ? ' required' : '') + '>';
            return '<label class="hw-addr-field hw-addr-f-' + k + '"><span>' + esc(label) + '</span>' + ctl + '</label>';
          }).join('') + '</div>';
        }).join('') + '<input type="hidden" name="' + prefix + 'street"><input type="hidden" name="' + prefix + 'address2">';
        Object.keys(keep).forEach(function (k) { var e = el(k); if (e && keep[k] && !(k === 'region' && e.tagName === 'SELECT' && !Array.prototype.some.call(e.options, function (o) { return o.value === keep[k]; }))) e.value = keep[k]; });
        form.dispatchEvent(new CustomEvent('hw-address:country', { detail: { country: cc, format: f } }));
      });
    }
    // the address as the server gets it (like compose() in address-formats.js)
    function value() {
      var v = values(), cc = sel.value, split = current && current.rows.some(function (r) { return r.indexOf('street_name') >= 0; });
      var ad = v.house_addition || '';
      v.street = split ? ((v.street_name || '') + ' ' + (v.house_number || '') + (ad ? (/^\d/.test(ad) ? '-' : (cc === 'NL' ? '' : ' ')) + ad.toUpperCase() : '')).trim() : (v.line1 || '');
      v.address2 = v.line2 || ''; v.country = cc;
      return v;
    }
    // the same checks as the server: required fields and the postal code pattern. problem(): the first wrong field
    // ({ field, el, message }) or null, without showing anything; check(): shows the browser's message at it
    var shown = function (e) { return !e.disabled && !(e.closest && e.closest('[hidden],fieldset[disabled]')); };
    function problem() {
      if (!current) return null;
      var f = current, bad = null;
      f.rows.forEach(function (row) { row.forEach(function (k) {
        var e = el(k); if (!e || !shown(e)) return;
        var v = e.value.trim(), msg = '';
        if (f.require.indexOf(k) >= 0 && !v) msg = fill(t(ENTER), String(f.labels[k] || k).toLowerCase());
        else if (k === 'postal_code' && v && f.zip && !new RegExp(f.zip, 'i').test(v.replace(/\s+/g, ' '))) msg = fill(t(VALID), [String(f.labels.postal_code).toLowerCase(), f.example]);
        else if (k === 'house_number' && v && !/^\d{1,6}[a-zA-Z]?$/.test(v)) msg = t(DIGITS);
        if (e.setCustomValidity) e.setCustomValidity(msg);
        if (msg && !bad) bad = { field: k, el: e, message: msg };
      }); });
      return bad;
    }
    function check() { var p = problem(); if (p && p.el.reportValidity) p.el.reportValidity(); return !p; }
    function hidden() { var v = value(), s = el('street'), a = el('address2'); if (s) s.value = v.street; if (a) a.value = v.address2; }
    // a saved address → the fields of its country ("Kerkstraat 1A" is split where the house number has a field of its own)
    function fieldsOf(a, f) {
      var o = {}, split = f && f.rows.some(function (r) { return r.indexOf('street_name') >= 0; });
      FIELDS.forEach(function (k) { if (a[k] != null && a[k] !== '') o[k] = String(a[k]); });
      if (!o.postal_code && a.postalCode) o.postal_code = String(a.postalCode);
      if (!o.line2 && a.address2) o.line2 = String(a.address2);
      if (split && !o.street_name && a.street) {
        var m = /^(.*?)[\s,]+(\d{1,6})\s*[-\s/]?\s*([A-Za-z0-9]{0,6})\s*$/.exec(String(a.street).trim());
        if (m) { o.street_name = m[1]; o.house_number = m[2]; if (m[3] && !o.house_addition) o.house_addition = m[3]; } else o.street_name = String(a.street);
      }
      if (!split && !o.line1 && a.street) o.line1 = String(a.street);
      return o;
    }
    function set(a) {
      a = a || {};
      return ready.then(function () {
        var cc = String(a.country || sel.value || '').toUpperCase();
        if (cc && Array.prototype.some.call(sel.options, function (o) { return o.value === cc; })) sel.value = cc;
        if (!sel.value) return;
        return formatOf(sel.value).then(function (f) { return draw(sel.value, fieldsOf(a, f)); });
      });
    }

    // the country select, when it is empty: the inline formats' countries, or the shop's list (or every country, or
    // those of data-countries), sorted by name with the shop's own country first
    // the site's own formats from formatsUrl first (when they can't be had: the shop's, as without it)
    var loaded = url && !inline ? get(url).then(function (r) {
      inline = r.formats || null;
      shared.labels = shared.labels || r.labels || null; shared.autocomplete = shared.autocomplete || r.autocomplete || null;
    }).catch(function () {}) : Promise.resolve();
    var ready = loaded.then(function () {
      if (sel.options.length) return;
      if (inline) {
        sel.innerHTML = Object.keys(inline).map(function (c) { return '<option value="' + esc(c) + '">' + esc(inline[c].name || c) + '</option>'; }).join('');
        return;
      }
      var only = wanted && wanted !== '*' ? wanted.toUpperCase().split(/[\s,;]+/) : null;
      return get(API + '/countries?lang=' + lang + (wanted ? '&all=1' : '')).then(function (r) {
        sel.innerHTML = r.countries.filter(function (c) { return !only || only.indexOf(c.code) >= 0; }).map(function (c) { return '<option value="' + esc(c.code) + '">' + esc(c.name) + '</option>'; }).join('');
      }).catch(function () {});
    }).then(function () {
      var first = opts.country || ds.country;
      if (first && Array.prototype.some.call(sel.options, function (o) { return o.value === first.toUpperCase(); })) sel.value = first.toUpperCase();
      if (!sel.value) return;
      // fields the server drew for this country stay (with what was typed and the error messages)
      if (box.getAttribute('data-hw-address-country') === sel.value) return formatOf(sel.value).then(function (f) { current = f; });
      return draw(sel.value);
    });
    sel.addEventListener('change', function () { var v = values(); draw(sel.value, { city: v.city, postal_code: v.postal_code, line2: v.line2 }); });
    box.addEventListener('input', function (e) { if (e.target.setCustomValidity) e.target.setCustomValidity(''); });
    // a button with formnovalidate ("Continue with Google" in a form that is only half filled in) is sent without the
    // address check, like the browser's own checks (15 Dec 2026)
    form.addEventListener('submit', function (e) {
      var by = e.submitter;
      if (by && (by.formNoValidate || by.hasAttribute('formnovalidate'))) { box.querySelectorAll('input,select,textarea').forEach(function (i) { if (i.setCustomValidity) i.setCustomValidity(''); }); hidden(); return; }
      if (!check()) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      hidden();
    }, true);
    return { country: function () { return sel.value; }, value: value, check: check, problem: problem, fill: hidden, set: set, draw: function (cc) { sel.value = cc; return draw(cc); }, ready: ready };
  }

  window.HemwebAddress = { mount: mount };
  var auto = function () { Array.prototype.forEach.call(document.querySelectorAll('form[data-hw-address]'), function (f) { if (!f._hwAddress) f._hwAddress = mount(f); }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto); else auto();
})();
