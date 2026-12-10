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
// In code: HemwebAddress.mount(form, { countries, lang, country, formats, prefix }) → { country(), value(), check(), draw(cc) }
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

  function mount(form, opts) {
    opts = opts || {};
    var ds = form.dataset || {};
    var lang = String(opts.lang || ds.lang || document.documentElement.lang || 'en').slice(0, 2).toLowerCase();
    var prefix = opts.prefix || ds.prefix || '';
    var inline = opts.formats || window.HEMWEB_ADDRESS_FORMATS || (ds.formats ? JSON.parse(ds.formats) : null);
    var wanted = opts.countries || ds.countries || '';
    var t = function (map) { return map[lang] || map.en; };
    var el = function (k) { return form.querySelector('[name="' + prefix + k + '"]'); };
    var sel = el('country');
    if (!sel) { sel = document.createElement('select'); sel.name = prefix + 'country'; sel.autocomplete = 'country'; form.insertBefore(sel, form.firstChild); }
    var box = form.querySelector('[data-hw-address-fields]');
    if (!box) { box = document.createElement('div'); box.setAttribute('data-hw-address-fields', ''); sel.parentNode.insertBefore(box, (sel.closest('label') || sel).nextSibling); }
    var current = null;

    // the format of a country: given inline, or from the shop (cached per language)
    function formatOf(cc) {
      if (inline) return Promise.resolve(inline[cc] || null);
      var key = cc + '|' + lang;
      if (!cache[key]) cache[key] = get(API + '/address-formats?country=' + encodeURIComponent(cc) + '&lang=' + lang).then(function (r) { return r.format; });
      return cache[key];
    }
    function values() { var o = {}; FIELDS.forEach(function (k) { var e = el(k); if (e) o[k] = e.value.trim(); }); return o; }
    function draw(cc, keep) {
      return formatOf(cc).then(function (f) {
        if (!f) return;
        current = f; keep = keep || values();
        var labels = Object.assign({}, f.labels);
        box.innerHTML = f.rows.map(function (row) {
          return '<div class="hw-addr-row hw-addr-row--' + row.length + '">' + row.map(function (k) {
            var req = f.require.indexOf(k) >= 0, ac = f.autocomplete && f.autocomplete[k] ? ' autocomplete="' + f.autocomplete[k] + '"' : '';
            var label = (labels[k] || k) + (!req && k !== 'line2' && k !== 'house_addition' ? ' ' + t(OPTIONAL) : '');
            var ph = k === 'postal_code' && f.example ? ' placeholder="' + esc(f.example) + '"' : '';
            var ctl = k === 'region' && f.regions
              ? '<select name="' + prefix + 'region"' + ac + (req ? ' required' : '') + '><option value="">' + esc(t(CHOOSE)) + '</option>' + f.regions.map(function (r) { return '<option value="' + esc(r[0]) + '">' + esc(r[1]) + '</option>'; }).join('') + '</select>'
              : '<input name="' + prefix + k + '"' + ac + ph + ' ' + (INPUT[k] || 'maxlength="150"') + (req ? ' required' : '') + '>';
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
    // the same checks as the server: required fields and the postal code pattern; marks the first wrong field
    function check() {
      if (!current) return true;
      var f = current, bad = null;
      f.rows.forEach(function (row) { row.forEach(function (k) {
        var e = el(k); if (!e) return;
        var v = e.value.trim(), msg = '';
        if (f.require.indexOf(k) >= 0 && !v) msg = fill(t(ENTER), String(f.labels[k] || k).toLowerCase());
        else if (k === 'postal_code' && v && f.zip && !new RegExp(f.zip, 'i').test(v.replace(/\s+/g, ' '))) msg = fill(t(VALID), [String(f.labels.postal_code).toLowerCase(), f.example]);
        else if (k === 'house_number' && v && !/^\d{1,6}[a-zA-Z]?$/.test(v)) msg = t(DIGITS);
        if (e.setCustomValidity) e.setCustomValidity(msg);
        if (msg && !bad) bad = e;
      }); });
      if (bad && bad.reportValidity) bad.reportValidity();
      return !bad;
    }
    function hidden() { var v = value(), s = el('street'), a = el('address2'); if (s) s.value = v.street; if (a) a.value = v.address2; }

    // the country select, when it is empty: the inline formats' countries, or the shop's list (or every country, or
    // those of data-countries), sorted by name with the shop's own country first
    var ready;
    if (sel.options.length) ready = Promise.resolve();
    else if (inline) {
      sel.innerHTML = Object.keys(inline).map(function (c) { return '<option value="' + esc(c) + '">' + esc(inline[c].name || c) + '</option>'; }).join('');
      ready = Promise.resolve();
    } else {
      var only = wanted && wanted !== '*' ? wanted.toUpperCase().split(/[\s,;]+/) : null;
      ready = get(API + '/countries?lang=' + lang + (wanted ? '&all=1' : '')).then(function (r) {
        sel.innerHTML = r.countries.filter(function (c) { return !only || only.indexOf(c.code) >= 0; }).map(function (c) { return '<option value="' + esc(c.code) + '">' + esc(c.name) + '</option>'; }).join('');
      }).catch(function () {});
    }
    ready.then(function () {
      var first = opts.country || ds.country;
      if (first && Array.prototype.some.call(sel.options, function (o) { return o.value === first.toUpperCase(); })) sel.value = first.toUpperCase();
      if (sel.value) draw(sel.value);
    });
    sel.addEventListener('change', function () { var v = values(); draw(sel.value, { city: v.city, postal_code: v.postal_code, line2: v.line2 }); });
    box.addEventListener('input', function (e) { if (e.target.setCustomValidity) e.target.setCustomValidity(''); });
    form.addEventListener('submit', function (e) { if (!check()) { e.preventDefault(); e.stopImmediatePropagation(); return; } hidden(); }, true);
    return { country: function () { return sel.value; }, value: value, check: check, draw: function (cc) { sel.value = cc; return draw(cc); }, ready: ready };
  }

  window.HemwebAddress = { mount: mount };
  var auto = function () { Array.prototype.forEach.call(document.querySelectorAll('form[data-hw-address]'), function (f) { if (!f._hwAddress) f._hwAddress = mount(f); }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto); else auto();
})();
