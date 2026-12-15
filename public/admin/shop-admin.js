// HemWeb CMS: webshop admin screens. Shop settings (a link to Payments, see payments-admin.js;
// shipping connections: Sendcloud, MyParcel, PostNL, DHL; delivery and pick-up; checkout and customer accounts) and Customers. Orders and Products are in views.js.
(function () {
  'use strict';
  var App = window.App, V = App.views, $ = App.$, $$ = App.$$, esc = App.esc, I = App.icon;
  var chip = function (t, k) { return '<span class="chip ' + (k || '') + '">' + esc(t) + '</span>'; };
  var eur = function (c) { return c == null ? '' : (c / 100).toFixed(2); };
  var cents = function (v) { return Math.round(parseFloat(String(v || '0').replace(',', '.')) * 100) || 0; };

  // =========================== Delivery & opening hours (local selling) ===========================
  var DAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
  V['shop-local'] = { title: 'Delivery & opening hours', render: function (c) {
    return App.api('GET', '/shop/settings').then(function (r) {
      var s = r.settings, h = s.hours || { tz: 'Europe/Amsterdam', week: {}, exceptions: [] }, areas = (s.areas || []).slice();
      App.setTitle('Delivery & opening hours', '<button class="btn btn-red" data-save>Save</button>');
      var rangeInputs = function (list, attr) {
        list = (list || []).slice(0, 2); while (list.length < 2) list.push(['', '']);
        return list.slice(0, 2).map(function (x, i) { return '<span class="lh-range"><input type="time" ' + attr + ' data-i="' + i + '" data-p="0" value="' + esc(x[0] || '') + '" aria-label="' + esc(App.t('Opens')) + '"> – <input type="time" ' + attr + ' data-i="' + i + '" data-p="1" value="' + esc(x[1] || '') + '" aria-label="' + esc(App.t('Closes')) + '"></span>'; }).join('');
      };
      function exRow(x, i) {
        return '<tr data-ex="' + i + '"><td><input type="date" data-exf="date" value="' + esc(x.date || '') + '"></td><td>' + rangeInputs(x.ranges, 'data-exr') + '</td><td><input data-exf="note" value="' + esc(x.note || '') + '" placeholder="' + esc(App.t('Christmas')) + '" maxlength="120"></td><td class="actions"><button type="button" class="btn btn-sm" data-del-ex="' + i + '" aria-label="' + esc(App.t('Remove')) + '">' + I('trash') + '</button></td></tr>';
      }
      function areaRow(a, i) {
        return '<tr data-area="' + i + '"><td><input data-af="name" value="' + esc(a.name || '') + '" maxlength="80"></td><td><input data-af="from" inputmode="numeric" maxlength="4" value="' + esc(a.from || '') + '" style="width:5.5rem"></td><td><input data-af="to" inputmode="numeric" maxlength="4" value="' + esc(a.to || '') + '" style="width:5.5rem"></td><td><label class="check"><input type="checkbox" data-af="active"' + (a.active !== false ? ' checked' : '') + '> ' + esc(App.t('On')) + '</label></td><td class="actions"><button type="button" class="btn btn-sm" data-del-area="' + i + '" aria-label="' + esc(App.t('Remove')) + '">' + I('trash') + '</button></td></tr>';
      }
      function vdRow(t) {
        return '<tr><td><input data-vd="min" inputmode="numeric" value="' + esc(t.min || '') + '" style="width:6rem"></td><td><input data-vd="percent" inputmode="decimal" value="' + esc(t.percent || '') + '" style="width:6rem"></td><td class="actions"><button type="button" class="btn btn-sm" data-del-vd aria-label="' + esc(App.t('Remove')) + '">' + I('trash') + '</button></td></tr>';
      }
      c.innerHTML = '<div class="shop-local stack">' +
        '<div class="card form"><h2>Opening hours</h2><p class="small muted">' + esc(App.t('Leave a day empty when you are closed. A time range may run past midnight, for example 20:00 – 02:00.')) + '</p>' +
          '<table class="table lh-week"><tbody>' + DAYS.map(function (d) { return '<tr><th>' + esc(App.t(d[1])) + '</th><td>' + rangeInputs(h.week[d[0]], 'data-day="' + d[0] + '"') + '</td></tr>'; }).join('') + '</tbody></table>' +
          '<label class="field"><span>Time zone</span><input data-k="tz" value="' + esc(h.tz || 'Europe/Amsterdam') + '"></label>' +
          '<h3 class="ss-h">Different days</h3><p class="small muted">' + esc(App.t('Holidays and special days: no times means closed that day.')) + '</p>' +
          '<table class="table"><thead><tr><th>Date</th><th>Times</th><th>Note</th><th></th></tr></thead><tbody id="lh-ex">' + (h.exceptions || []).map(exRow).join('') + '</tbody></table>' +
          '<button type="button" class="btn btn-sm" id="lh-add-ex">' + I('plus') + 'Add a day</button>' +
          '<h3 class="ss-h">Ordering</h3>' +
          '<label class="check"><input type="checkbox" data-k="order_hours_only"' + (s.order_hours_only ? ' checked' : '') + '> ' + esc(App.t('Customers can only order while the shop is open')) + '</label>' +
          '<p class="small muted">' + esc(App.t('Outside the opening hours visitors can still look around and fill their cart; the checkout says when they can order again.')) + '</p>' +
          '<label class="check"><input type="checkbox" data-k="order_ahead"' + (s.order_ahead ? ' checked' : '') + '> ' + esc(App.t('Customers choose a time to pick up or have their order delivered, also while the shop is closed')) + '</label>' +
          '<div class="row" style="gap:.75rem;flex-wrap:wrap">' +
            '<label class="field"><span>Days ahead</span><input data-k="ahead_days" inputmode="numeric" value="' + esc(s.ahead_days || 3) + '" style="width:5.5rem"></label>' +
            '<label class="field"><span>Every (minutes)</span><input data-k="ahead_step" inputmode="numeric" value="' + esc(s.ahead_step || 15) + '" style="width:5.5rem"></label>' +
            '<label class="field"><span>Ready after (minutes)</span><input data-k="ahead_lead" inputmode="numeric" value="' + esc(s.ahead_lead == null ? 30 : s.ahead_lead) + '" style="width:5.5rem"></label>' +
            '<label class="field"><span>Last order before closing (minutes)</span><input data-k="ahead_last" inputmode="numeric" value="' + esc(s.ahead_last || 0) + '" style="width:5.5rem"></label>' +
          '</div>' +
          '<label class="field"><span>Text when closed (optional)</span><input data-k="closed_message" value="' + esc(s.closed_message || '') + '" maxlength="500" placeholder="' + esc(App.t('We are closed right now. You can order again tomorrow at 16:00.')) + '"></label>' +
          '<p class="small" id="lh-now"></p></div>' +
        '<div class="card form"><h2>Delivery area</h2><p class="small muted">' + esc(App.t('Postal code ranges (four digits) per place. When a smaller range lies inside a bigger one, its name wins.')) + '</p>' +
          '<label class="check"><input type="checkbox" data-k="areas_only"' + (s.areas_only ? ' checked' : '') + '> ' + esc(App.t('Deliver only within these areas')) + '</label>' +
          '<table class="table"><thead><tr><th>Place</th><th>From</th><th>To</th><th></th><th></th></tr></thead><tbody id="la-list">' + areas.map(areaRow).join('') + '</tbody></table>' +
          '<button type="button" class="btn btn-sm" id="la-add">' + I('plus') + 'Add an area</button>' +
          '<div class="row" style="gap:.5rem;margin-top:1rem;align-items:flex-end"><label class="field" style="margin:0"><span>Test a postal code</span><input id="la-test" placeholder="2611 AB" maxlength="8"></label><button type="button" class="btn" id="la-test-btn">Check</button><span id="la-test-out" class="small"></span></div>' +
          '<label class="field"><span>Map area (west,south,east,north)</span><input data-k="map_box" value="' + esc(s.map_box || '') + '" placeholder="3.95,51.80,4.75,52.25"><small>' + esc(App.t('The postal code areas inside this box are fetched once from PDOK (CBS, CC BY 4.0) for the map in the Delivery check block.')) + '</small></label>' +
          '<div id="la-map"></div></div>' +
        '<div class="card form"><h2>Discount for large orders</h2><p class="small muted">' + esc(App.t('From a number of items the discount is taken off automatically, for example for catering. The highest tier that is reached counts.')) + '</p>' +
          '<table class="table"><thead><tr><th>From (items)</th><th>Discount %</th><th></th></tr></thead><tbody id="vd-list">' + (s.volume_discounts || []).map(vdRow).join('') + '</tbody></table>' +
          '<button type="button" class="btn btn-sm" id="vd-add">' + I('plus') + 'Add a tier</button>' +
          '<label class="field"><span>Count only these product categories (optional)</span><input data-k="discount_categories" value="' + esc(s.discount_categories || '') + '" placeholder="Meals, Catering" maxlength="200"><small>' + esc(App.t('Separate with commas. Empty: all products count.')) + '</small></label>' +
          '<label class="field"><span>Name on the receipt</span><input data-k="discount_label" value="' + esc(s.discount_label || '') + '" placeholder="Catering discount {}%" maxlength="200"><small>' + esc(App.t('{} becomes the percentage.')) + '</small></label></div>' +
        '<div class="card form"><h2>Checkout</h2>' +
          '<label class="field"><span>Minimum age (0 = none)</span><input data-k="min_age" inputmode="numeric" value="' + esc(s.min_age || 0) + '" style="max-width:6rem"><small>' + esc(App.t('With a minimum age, customers enter their date of birth and confirm they will show their ID at delivery.')) + '</small></label>' +
          '<label class="check"><input type="checkbox" data-k="age_gate"' + (s.age_gate !== false ? ' checked' : '') + '> ' + esc(App.t('Ask visitors their age before they see the shop')) + '</label>' +
          '<label class="field"><span>Text of the age question (optional)</span><input data-k="age_text" value="' + esc(s.age_text || '') + '" maxlength="500"></label>' +
          '<label class="check"><input type="checkbox" data-k="address_lookup"' + (s.address_lookup ? ' checked' : '') + '> ' + esc(App.t('Look up Dutch addresses from the postal code and house number (PDOK)')) + '</label>' +
          '<label class="check"><input type="checkbox" data-k="phone_required"' + (s.phone_required ? ' checked' : '') + '> ' + esc(App.t('A phone number is required')) + '</label></div>' +
        '</div>';
      var k = function (name) { return $('[data-k="' + name + '"]', c); };
      var readRanges = function (root, attr) {
        var out = [];
        [0, 1].forEach(function (i) { var a = $('[' + attr + '][data-i="' + i + '"][data-p="0"]', root), b = $('[' + attr + '][data-i="' + i + '"][data-p="1"]', root); if (a && b && (a.value || b.value)) out.push([a.value, b.value]); });
        return out;
      };
      function collect() {
        var week = {};
        DAYS.forEach(function (d) { week[d[0]] = readRanges(c, 'data-day="' + d[0] + '"'); });
        var ex = $$('#lh-ex tr', c).map(function (tr) { return { date: $('[data-exf=date]', tr).value, note: $('[data-exf=note]', tr).value, ranges: readRanges(tr, 'data-exr') }; }).filter(function (x) { return x.date; });
        areas = $$('#la-list tr', c).map(function (tr) { var g = function (f) { return $('[data-af="' + f + '"]', tr); }; return { name: g('name').value.trim(), from: g('from').value.trim(), to: g('to').value.trim(), active: g('active').checked }; }).filter(function (a) { return a.name || a.from; });
        return { hours: { tz: k('tz').value.trim(), week: week, exceptions: ex }, areas: areas, order_hours_only: k('order_hours_only').checked, closed_message: k('closed_message').value,
          areas_only: k('areas_only').checked, map_box: k('map_box').value, min_age: +k('min_age').value || 0, age_gate: k('age_gate').checked, age_text: k('age_text').value,
          address_lookup: k('address_lookup').checked, phone_required: k('phone_required').checked,
          order_ahead: k('order_ahead').checked, ahead_days: k('ahead_days').value, ahead_step: k('ahead_step').value, ahead_lead: k('ahead_lead').value, ahead_last: k('ahead_last').value,
          volume_discounts: $$('#vd-list tr', c).map(function (tr) { return { min: $('[data-vd=min]', tr).value.trim(), percent: $('[data-vd=percent]', tr).value.trim() }; }).filter(function (t) { return t.min || t.percent; }),
          discount_categories: k('discount_categories').value, discount_label: k('discount_label').value };
      }
      function now() {
        App.api('GET', '/shop/local/status').then(function (x) { $('#lh-now', c).innerHTML = x.configured ? (x.open ? chip('Open now', 'ok') + (x.until ? ' ' + esc(App.t('until {}', x.until)) : '') : chip('Closed now', 'red') + (x.next_label ? ' ' + esc(App.t('opens {}', x.next_label)) : '')) : ''; }).catch(function () {});
      }
      function map() {
        var box = $('#la-map', c); if (!s.map_box) { box.innerHTML = ''; return; }
        box.innerHTML = '<p class="small muted">' + esc(App.t('Loading the map…')) + '</p>';
        App.api('GET', '/shop/local/map').then(function (x) { box.innerHTML = x.svg ? '<figure class="dmap-wrap">' + x.svg + '</figure>' : '<p class="small muted">' + esc(x.error || App.t('No postal code areas yet.')) + '</p>'; }).catch(function (e) { box.innerHTML = '<p class="small">' + esc(e.message) + '</p>'; });
      }
      $('#lh-add-ex', c).addEventListener('click', function () { var tb = $('#lh-ex', c); tb.insertAdjacentHTML('beforeend', exRow({ ranges: [] }, tb.children.length)); });
      $('#la-add', c).addEventListener('click', function () { var tb = $('#la-list', c); tb.insertAdjacentHTML('beforeend', areaRow({ active: true }, tb.children.length)); $('tr:last-child input', tb).focus(); });
      c.addEventListener('click', function (e) {
        var b = e.target.closest('[data-del-ex],[data-del-area],[data-del-vd]'); if (b) b.closest('tr').remove();
      });
      $('#vd-add', c).addEventListener('click', function () { var tb = $('#vd-list', c); tb.insertAdjacentHTML('beforeend', vdRow({})); $('tr:last-child input', tb).focus(); });
      $('#la-test-btn', c).addEventListener('click', function () {
        var out = $('#la-test-out', c);
        App.api('GET', '/shop/local/check?postcode=' + encodeURIComponent($('#la-test', c).value)).then(function (x) { out.innerHTML = x.area ? chip(x.area, 'ok') : chip(App.t('Not in a delivery area'), 'red'); }).catch(function (e) { out.textContent = e.message; });
      });
      $('[data-save]').addEventListener('click', function (e) {
        App.busy(e.currentTarget, App.api('PUT', '/shop/settings', collect()).then(function (x) { s = x.settings; App.toast('Saved'); now(); map(); }).catch(App.fail));
      });
      now(); map();
    });
  } };

  // =========================== Shop settings ===========================
  V['shop-settings'] = { title: 'Shop settings', render: function (c) {
    return App.api('GET', '/shop/settings').then(function (r) {
      var s = r.settings;
      App.setTitle('Shop settings', '<div class="presence" id="ss-people"></div><button class="btn btn-red" data-save>Save</button>');
      c.innerHTML = '<div class="shop-set"><div class="stack"><div class="card ss-pay-link"><h2>Payment methods</h2><p class="small muted">Providers, the payment methods customers can choose, their fees and who pays them are under Payments; revenue and commission under Finance.</p>' +
        '<div class="row"><a class="btn btn-red btn-sm" href="#/payments">' + I('euro') + 'Payment methods and fees</a><a class="btn btn-sm" href="#/payments/providers">Providers</a><a class="btn btn-sm" href="#/finance">' + I('chart') + 'Finance</a></div></div>' +
        '<div class="card form ss-fx" id="ss-fx"></div>' +
        '<div class="shop-set-head ss-ship-head"><h2>Shipping</h2><p class="small muted">Make labels from an order, send customers a track &amp; trace link and let them choose a pick-up point. Sendcloud and MyParcel cover several carriers with one account; PostNL and DHL need your own contract with them.</p></div>' +
        '<div class="card form" id="ss-ship-general"></div><div id="ss-ship" class="stack"></div></div>' +
        '<div class="card" id="ss-form"><h2>Shop</h2></div></div>';
      drawShipping(s);
      if (window.HWShopSeo) HWShopSeo.settings($('.shop-set > .stack', c));   // search engines and Google Shopping (shop-seo-admin.js)
      if (window.HWShopCatalog) HWShopCatalog.settings($('.shop-set > .stack', c));   // product translations with Claude (shop-catalog-admin.js)
      drawFx(s);
      // the other options that can make their own product (15 Dec 2026): the names the products use (sizes never), Model
      // always; a checkbox each, Colour being colour_cards above
      var splitNames = (s.split_names || [{ name: 'Colour' }, { name: 'Model' }]).map(function (x) { return x.name; }).filter(function (n) { return n !== 'Colour'; });
      var splitOn = s.split_options || ['Colour', 'Model'];
      var splitFields = splitNames.map(function (n, i) {
        return n === 'Model'
          ? { name: 'split_' + i, type: 'checkbox', label: 'Show each model as its own product', hint: 'A phone case for several phones gets a card per phone (“Pepecoin iPhone Case – iPhone 11”), and per colour where it has several: with its photo and price, and its Buy button and link open that phone. Sizes never make a product of their own.' }
          : { name: 'split_' + i, type: 'checkbox', label: App.t('Show each “{}” as its own product', n), hint: 'Each of its values gets a card of its own, with its Buy button and link opening that value.' };
      });
      var fields = [
        { name: 'checkout_enabled', type: 'checkbox', label: 'Checkout is open' },
        { name: 'mode', type: 'select', label: 'Mode', options: [['test', 'Test (no real payments)'], ['live', 'Live']], hint: 'Applies to every payment method.' },
        // every colour of a product as a product of its own in the shop (15 Dec 2026)
        { type: 'html', html: '<h3 class="ss-h">' + esc(App.t('Products in the shop')) + '</h3>' },
        { name: 'colour_cards', type: 'checkbox', label: 'Show each colour as its own product', hint: 'A product in several colours gets a card per colour in the shop, the categories, the Products blocks and related products: with that colour’s photo, name and price, and its Buy button and link open that colour. The product page stays one page with every colour. Off: one card per product, with its colours as dots.' },
      ].concat(splitFields).concat([
        { type: 'html', html: '<h3 class="ss-h">Delivery</h3>' },
        { name: 'shipping', type: 'text', label: 'Shipping costs (€)' }, { name: 'free_from', type: 'text', label: 'Free shipping from (€, 0 = never)' },
        // the countries: a picker (country-picker.js) instead of typed codes (10 Dec 2026)
        { type: 'html', html: '<div class="field cp-field"><span>' + esc(App.t('We deliver to')) + '</span><div data-country-picker></div></div>' },
        { name: 'pickup', type: 'checkbox', label: 'Customers can pick up their order' },
        { name: 'pickup_label', type: 'text', label: 'Name of the pick-up option', placeholder: 'Pick up at our shop', when: { field: 'pickup', is: ['true'] } },
        { name: 'pickup_address', type: 'text', label: 'Pick-up address', when: { field: 'pickup', is: ['true'] } },
        { name: 'pickup_note', type: 'textarea', label: 'Note for pick-up (opening hours …)', when: { field: 'pickup', is: ['true'] } },
        { type: 'html', html: '<h3 class="ss-h">Checkout and customer accounts</h3>' },
        { name: 'accounts', type: 'checkbox', label: 'Customers can create an account (order history, saved addresses)' },
        { name: 'guest_checkout', type: 'checkbox', label: 'Customers can also order without an account', when: { field: 'accounts', is: ['true'] } },
        { type: 'html', html: '<p class="small muted ss-social">' + (s.login_providers.length ? esc(App.t('Sign in with {} on the shop uses the same settings as the CMS (Admin → Login providers).', s.login_providers.map(function (p) { return p.label; }).join(', '))) : esc(App.t('Customers sign in with an email address and a password. To offer Google, Microsoft or Apple, switch them on under Admin → Login providers.'))) + '</p>' },
        { type: 'html', html: '<h3 class="ss-h">' + esc(App.t('Addresses at checkout')) + '</h3><p class="small muted">' + esc(App.t('The address form follows the customer’s country: its fields, their names and the way postal codes are written. With an address service, customers type a few letters of their address and pick it.')) + '</p>' },
        { name: 'address_provider', type: 'select', label: 'Address suggestions worldwide', options: [['', 'Off']].concat((s.address_providers || []).map(function (p) { return [p.id, p.name + (p.key ? '' : ' · ' + App.t('free, no key'))]; })),
          hint: (s.address_providers || []).map(function (p) { return p.name + ': ' + App.t(p.about); }).join(' ') },
        { name: 'address_key', type: 'text', label: 'Key or access token of the address service', placeholder: s.address_key_masked ? App.t('Stored: {}', s.address_key_masked) : '', hint: 'Only for Geoapify, Google Places and Mapbox. Type - to remove it.', when: { field: 'address_provider', is: ['geoapify', 'google', 'mapbox'] } },
        { type: 'html', html: '<div class="row"><button type="button" class="btn btn-sm" data-address-test>' + esc(App.t('Test the address service')) + '</button><span class="small" data-address-result></span></div>' },
        { name: 'terms_url', type: 'text', label: 'Terms and conditions page (optional)', placeholder: '/terms', hint: 'Customers tick that they accept them before paying.' },
        { type: 'html', html: '<h3 class="ss-h">General</h3>' },
        { name: 'public_url', type: 'text', input: 'url', label: 'Public address of the shop (optional)', placeholder: 'https://www.example.com', hint: 'Used for the return and status addresses of the payment providers. Empty: the address of the site.' },
        { name: 'order_prefix', type: 'text', label: 'Order number prefix' }, { name: 'description', type: 'text', label: 'Payment description', hint: '{number} is replaced by the order number.' },
      ]);
      var values = { checkout_enabled: s.checkout_enabled, mode: s.mode, public_url: s.public_url, shipping: eur(s.shipping_cents), free_from: eur(s.free_shipping_from_cents), order_prefix: s.order_prefix, description: s.description,
        terms_url: s.terms_url, countries: s.countries, country_default: s.country_default || '', pickup: !!s.pickup, address_provider: s.address_provider || '', address_key: '', pickup_label: s.pickup_label, pickup_address: s.pickup_address, pickup_note: s.pickup_note, accounts: s.accounts !== false, guest_checkout: s.guest_checkout !== false, colour_cards: s.colour_cards !== false };
      splitNames.forEach(function (n, i) { values['split_' + i] = splitOn.indexOf(n) >= 0; });
      var cp = { value: s.countries, home: s.country_default || '' }, picker = null, form = null;
      var cpChanged = function (st) { if (form) { form.live.set(['countries'], st.value).catch(function () {}); form.live.set(['country_default'], st.home || '').catch(function () {}); } };
      var ready = App.liveFields('form:shop-settings', $('#ss-form', c), fields, values, { avatars: '#ss-people',
        drawn: function (inner) { var host = $('[data-country-picker]', inner); if (host && App.countryPicker) picker = App.countryPicker(host, cp, cpChanged); },
        change: function (st, op) { if (picker && st && (!op || ['countries', 'country_default'].indexOf((op.path || [])[0]) >= 0)) picker.set(st.countries, st.country_default); } }).then(function (f) {
        form = f;
        var at = $('[data-address-test]', c);
        if (at) at.addEventListener('click', function (e) {
          var out = $('[data-address-result]', c);
          App.busy(e.currentTarget, App.api('POST', '/shop/settings/address-test', {}).then(function (x) { out.innerHTML = chip('Works', 'ok') + ' <span translate="no">' + esc(x.message) + '</span>'; })
            .catch(function (err) { out.innerHTML = chip('Failed', 'red') + ' <span translate="no">' + esc(err.message) + '</span>'; }));
        });
        $('[data-save]').addEventListener('click', function (e) {
          var v = f.data();
          App.busy(e.currentTarget, App.api('PUT', '/shop/settings', { checkout_enabled: v.checkout_enabled, mode: v.mode, public_url: v.public_url, shipping_cents: cents(v.shipping), free_shipping_from_cents: cents(v.free_from), order_prefix: v.order_prefix, description: v.description,
            terms_url: v.terms_url, countries: cp.value, country_default: cp.home || '', pickup: v.pickup, address_provider: v.address_provider, address_key: v.address_key || undefined, pickup_label: v.pickup_label, pickup_address: v.pickup_address, pickup_note: v.pickup_note, accounts: v.accounts, guest_checkout: v.guest_checkout, colour_cards: v.colour_cards,
            split_options: (v.colour_cards ? ['Colour'] : []).concat(splitNames.filter(function (n, i) { return !!v['split_' + i]; })) })
            .then(function (res) { f.saved(values = v); s = res.settings; drawShipping(s); App.toast('Shop settings saved'); }).catch(App.fail));
        });
      });

      // ---------- prices in other currencies (payments/fx-rates.js, 15 Dec 2026) ----------
      function drawFx(st) {
        var d = st.display_currency || { enabled: false, fiat: [], crypto: false }, L = st.display_lists || { majors: [], wider: [] }, r = st.display_rates || {};
        var base = st.currency || 'EUR';
        var names = null; try { names = new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'currency' }); } catch (e) { names = null; }
        var nm = function (c) { try { return (names && names.of(c)) || c; } catch (e) { return c; } };
        var box = function (c) {
          var isBase = c === base;
          return '<label class="check fx-cur"><input type="checkbox" data-fx-cur="' + c + '"' + (isBase || d.fiat.indexOf(c) >= 0 ? ' checked' : '') + (isBase ? ' disabled' : '') + '> <b translate="no">' + c + '</b> <span class="small muted">' + esc(nm(c)) + '</span></label>';
        };
        var when = function (iso) { return iso ? new Date(iso).toLocaleString(document.documentElement.lang || undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''; };
        var rateLine = r.fiat_at ? esc(App.t('Exchange rates of {} (European Central Bank), fetched {}.', r.fiat_date || '–', when(r.fiat_at))) : esc(App.t('No exchange rates yet: they are fetched when a visitor first needs them.'));
        var cryptoLine = d.crypto ? (r.crypto_at ? esc(App.t('Crypto prices fetched {}.', when(r.crypto_at))) : esc(App.t('No crypto prices yet: they are fetched when a visitor first needs them.'))) : '';
        var widerOn = L.wider.some(function (c) { return d.fiat.indexOf(c) >= 0; });
        $('#ss-fx', c).innerHTML = '<h2>' + esc(App.t('Prices in other currencies')) + '</h2>' +
          '<p class="small muted">' + esc(App.t('Visitors can switch the prices they see to another currency: the majors and every cross between them, more currencies and crypto. Only for showing: orders, totals, VAT and the checkout stay in {}. The exchange rates are only fetched while this is on.', base)) + '</p>' +
          '<label class="switch field"><input type="checkbox" data-fx="enabled"' + (d.enabled ? ' checked' : '') + '>' + esc(App.t('Visitors can switch prices to another currency')) + '</label>' +
          '<div data-fx-opts' + (d.enabled ? '' : ' hidden') + '>' +
          '<fieldset class="fx-set"><legend>' + esc(App.t('Major currencies')) + '</legend><div class="fx-grid">' + L.majors.map(box).join('') + '</div></fieldset>' +
          '<details class="fx-more"' + (widerOn ? ' open' : '') + '><summary>' + esc(App.t('More currencies')) + '</summary><div class="fx-grid">' + L.wider.map(box).join('') + '</div></details>' +
          '<label class="switch field"><input type="checkbox" data-fx="crypto"' + (d.crypto ? ' checked' : '') + (st.crypto_checkout ? '' : ' disabled') + '>' + esc(App.t('Also in crypto (the coins of the crypto checkout)')) + '</label>' +
          (st.crypto_checkout ? '' : '<p class="small muted">' + esc(App.t('Switch on crypto payments under Payments first.')) + '</p>') +
          '<p class="small" data-fx-status>' + rateLine + (cryptoLine ? ' ' + cryptoLine : '') + '</p></div>' +
          '<div class="row"><button type="button" class="btn btn-red btn-sm" data-fx-save>' + esc(App.t('Save')) + '</button><button type="button" class="btn btn-sm" data-fx-refresh' + (d.enabled ? '' : ' disabled') + '>' + esc(App.t('Refresh rates now')) + '</button><span class="small" data-fx-result></span></div>';
      }
      $('#ss-fx', c).addEventListener('change', function (e) {
        if (e.target.getAttribute('data-fx') !== 'enabled') return;
        $('[data-fx-opts]', c).hidden = !e.target.checked;
        // switched on with nothing chosen: the majors
        if (e.target.checked && !$$('[data-fx-cur]:checked:not(:disabled)', c).length) $$('[data-fx-cur]', c).forEach(function (b) { if ((s.display_lists.majors || []).indexOf(b.getAttribute('data-fx-cur')) >= 0) b.checked = true; });
      });
      $('#ss-fx', c).addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        var out = $('[data-fx-result]', c);
        if (b.hasAttribute('data-fx-save')) {
          var body = { enabled: $('[data-fx="enabled"]', c).checked, crypto: $('[data-fx="crypto"]', c).checked,
            fiat: $$('[data-fx-cur]', c).filter(function (x) { return x.checked; }).map(function (x) { return x.getAttribute('data-fx-cur'); }) };
          App.busy(b, App.api('PUT', '/shop/settings', { display_currency: body }).then(function (x) { s = x.settings; drawFx(s); App.toast('Saved'); }).catch(App.fail));
        }
        if (b.hasAttribute('data-fx-refresh')) {
          App.busy(b, App.api('POST', '/shop/currency-rates/refresh', {}).then(function (x) { s.display_rates = x.rates; drawFx(s); $('[data-fx-result]', c).innerHTML = chip('Updated', 'ok'); })
            .catch(function (err) { out.innerHTML = chip('Failed', 'red') + ' <span>' + esc(err.message) + '</span>'; }));
        }
      });

      // ---------- shipping ----------
      function drawShipping(st) {
        var sh = st.shipping, ready = sh.providers.filter(function (p) { return p.enabled && p.ready; });
        var opt = function (list, cur, none) { return '<option value="">' + esc(App.t(none)) + '</option>' + list.map(function (p) { return '<option value="' + p.id + '"' + (p.id === cur ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join(''); };
        var snd = sh.sender, f = function (k, label, ph) { return '<label class="field"><span>' + esc(App.t(label)) + '</span><input data-snd="' + k + '" value="' + esc(snd[k] || '') + '" placeholder="' + esc(ph || '') + '"></label>'; };
        $('#ss-ship-general', c).innerHTML =
          '<div class="grid-2"><label class="field"><span>Make labels with</span><select data-g="label_provider">' + opt(ready, sh.label_provider, 'The first connection that is set up') + '</select>' +
          (sh.active_label ? '' : '<small class="warn-text">' + esc(App.t('No connection is set up yet.')) + '</small>') + '</label>' +
          '<label class="field"><span>Default parcel weight (grams)</span><input data-g="weight_grams" inputmode="numeric" value="' + esc(sh.weight_grams) + '"><small>' + esc(App.t('Used when products have no weight.')) + '</small></label></div>' +
          '<label class="switch field"><input type="checkbox" data-g="ship_status"' + (sh.ship_status ? ' checked' : '') + '>' + esc(App.t('Mark the order as shipped and email the track & trace link when a label is made')) + '</label>' +
          '<label class="switch field"><input type="checkbox" data-g="points"' + (sh.points ? ' checked' : '') + '>' + esc(App.t('Customers can choose a pick-up point at checkout')) + '</label>' +
          '<div class="grid-2" data-points-opts' + (sh.points ? '' : ' hidden') + '><label class="field"><span>Pick-up points from</span><select data-g="points_provider">' + opt(ready.filter(function (p) { return p.points; }), sh.points_provider, 'The first connection that offers them') + '</select></label>' +
          '<label class="field"><span>Shipping costs to a pick-up point (€)</span><input data-g="points_cents" inputmode="decimal" value="' + esc(sh.points_cents == null ? '' : eur(sh.points_cents)) + '" placeholder="' + esc(eur(st.shipping_cents)) + '"><small>' + esc(App.t('Empty: the same as delivery to the door.')) + '</small></label>' +
          '<label class="field"><span>Name of the option</span><input data-g="points_label" value="' + esc(sh.points_label || '') + '" placeholder="' + esc(App.t('Pick-up point')) + '"></label></div>' +
          '<h3 class="ss-h">Sender address</h3><p class="small muted">' + esc(App.t('Printed on the labels. PostNL and DHL need it; Sendcloud and MyParcel can also use the address in your account.')) + '</p>' +
          '<div class="grid-2">' + f('company', 'Company') + f('name', 'Contact person') + f('street', 'Street and number', 'Markt 1') + f('postal_code', 'Postal code') + f('city', 'City') + f('country', 'Country', 'NL') + f('email', 'Email') + f('phone', 'Phone') + '</div>' +
          '<div class="row"><button type="button" class="btn btn-red btn-sm" data-ship-save>Save</button></div>';
        var box = $('#ss-ship', c);
        var open = {}; $$('details[data-sid]', box).forEach(function (d) { open[d.getAttribute('data-sid')] = d.open; });
        box.innerHTML = sh.providers.map(function (p) {
          var state = !p.enabled ? chip('Off') : p.ready ? chip('On', 'ok') : chip('Details missing', 'warn');
          var field = function (fd) {
            var k = fd.name, hint = fd.hint ? '<small>' + esc(App.t(fd.hint)) + '</small>' : '';
            if (fd.type === 'check') return '<label class="switch field"><input type="checkbox" data-k="' + k + '"' + (p.values[k] === 'true' ? ' checked' : '') + '>' + esc(App.t(fd.label)) + '</label>';
            if (fd.type === 'select') return '<label class="field"><span>' + esc(App.t(fd.label)) + '</span><select data-k="' + k + '">' + fd.options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (p.values[k] === o[0] ? ' selected' : '') + '>' + esc(App.t(o[1])) + '</option>'; }).join('') + '</select>' + hint + '</label>';
            if (fd.secret) return '<label class="field"><span>' + esc(App.t(fd.label)) + '</span><input type="text" class="key-input is-secret" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore data-bwignore data-form-type="other" data-k="' + k + '" placeholder="' + esc(p.stored[k] ? App.t('Stored: {}', p.stored[k]) : (fd.placeholder || '')) + '">' + hint + (p.stored[k] ? '<small>' + esc(App.t('Type a new value to replace it, or - to remove it.')) + '</small>' : '') + '</label>';
            return '<label class="field"><span>' + esc(App.t(fd.label)) + '</span><input data-k="' + k + '" value="' + esc(p.values[k] || '') + '" placeholder="' + esc(fd.placeholder || '') + '">' + hint + '</label>';
          };
          return '<details class="card pay-card' + (p.enabled ? ' is-on' : '') + '" data-sid="' + p.id + '"' + (open[p.id] ? ' open' : '') + '><summary><span class="pay-logo is-' + p.id + '" aria-hidden="true"></span><span class="pay-name"><b>' + esc(p.name) + '</b><small>' + esc(App.t(p.carriers)) + '</small></span>' + state + '</summary>' +
            '<div class="pay-body form"><p class="small muted">' + esc(App.t(p.about)) + '</p><p class="small muted">' + esc(App.t(p.setup)) + '</p>' +
            '<label class="switch field"><input type="checkbox" data-k="enabled"' + (p.enabled ? ' checked' : '') + '>' + esc(App.t('Use this connection')) + '</label>' +
            '<div class="grid-2 ship-fields">' + p.fields.map(field).join('') + '</div>' +
            (p.webhook ? '<div class="field"><span>Status address (webhook)</span><div class="copy"><input readonly value="' + esc(p.webhook_url || App.t('Available once the site has a public https address')) + '"></div></div>' : '<p class="small muted">' + esc(App.t('This carrier sends no status updates; the CMS checks open parcels every two hours.')) + '</p>') +
            '<div class="row pay-actions"><button type="button" class="btn btn-red btn-sm" data-ship-psave>Save</button><button type="button" class="btn btn-sm" data-ship-test>Test the connection</button></div><div class="pay-result small" data-pay-result></div></div></details>';
        }).join('');
      }
      $('#ss-ship-general', c).addEventListener('change', function (e) { if (e.target.getAttribute('data-g') === 'points') $('[data-points-opts]', c).hidden = !e.target.checked; });
      $('#ss-ship-general', c).addEventListener('click', function (e) {
        var b = e.target.closest('[data-ship-save]'); if (!b) return;
        var g = function (k) { var el = $('[data-g="' + k + '"]', c); return el.type === 'checkbox' ? el.checked : el.value; };
        var body = { label_provider: g('label_provider'), points: g('points'), points_provider: g('points_provider'), points_label: g('points_label'), ship_status: g('ship_status'), weight_grams: g('weight_grams'),
          points_cents: String(g('points_cents')).trim() === '' ? null : cents(g('points_cents')), sender: {} };
        $$('[data-snd]', c).forEach(function (inp) { body.sender[inp.getAttribute('data-snd')] = inp.value; });
        App.busy(b, App.api('PUT', '/shop/settings', { shipping: body }).then(function (x) { s = x.settings; drawShipping(s); App.toast('Saved'); }).catch(App.fail));
      });
      $('#ss-ship', c).addEventListener('click', function (e) {
        var card = e.target.closest('[data-sid]'), b = e.target.closest('button'); if (!card || !b) return;
        var id = card.getAttribute('data-sid');
        if (b.hasAttribute('data-ship-psave')) {
          var body = { id: id };
          $$('[data-k]', card).forEach(function (inp) { body[inp.getAttribute('data-k')] = inp.type === 'checkbox' ? inp.checked : inp.value; });
          App.busy(b, App.api('PUT', '/shop/settings', { shipping: { provider: body } }).then(function (x) { s = x.settings; drawShipping(s); App.toast('Saved'); }).catch(App.fail));
        }
        if (b.hasAttribute('data-ship-test')) {
          var out = $('[data-pay-result]', card);
          App.busy(b, App.api('POST', '/shop/settings/shipping-test', { provider: id }).then(function (x) { out.innerHTML = chip('Works', 'ok') + ' <span translate="no">' + esc(x.message) + '</span>'; })
            .catch(function (err) { out.innerHTML = chip('Failed', 'red') + ' <span translate="no">' + esc(err.message) + '</span>'; }));
        }
      });
      return ready;
    });
  } };

  // =========================== Customers ===========================
  V.customers = { title: 'Customers', render: function (c, id) {
    var q = '';
    var how = function (cu) { return (cu.has_password ? ['Password'] : []).concat((cu.providers || []).map(function (p) { return p[0].toUpperCase() + p.slice(1); })).join(', '); };
    function load() {
      return App.api('GET', '/shop/customers' + (q ? '?q=' + encodeURIComponent(q) : '')).then(function (r) {
        var list = r.customers;
        $('#cu-list', c).innerHTML = list.length ? '<table class="table"><thead><tr><th>Customer</th><th>Signs in with</th><th>Orders</th><th>Spent</th><th>Since</th><th>Status</th><th class="actions"></th></tr></thead><tbody>' + list.map(function (cu) {
          return '<tr data-id="' + cu.id + '" style="cursor:pointer"><td translate="no"><b>' + esc(cu.name || '–') + '</b><div class="small muted">' + esc(cu.email) + '</div></td><td>' + esc(how(cu)) + '</td><td data-sort="' + cu.orders + '">' + cu.orders + '</td><td data-sort="' + cu.spent_cents + '">' + App.money(cu.spent_cents) + '</td><td data-sort="' + esc(cu.created_at) + '">' + esc(App.date(cu.created_at)) + '</td><td>' +
            (cu.disabled ? chip('Disabled', 'red') : cu.verified ? chip('Confirmed', 'ok') : chip('Not confirmed', 'warn')) + '</td><td class="actions"><button class="btn btn-sm">Open</button></td></tr>';
        }).join('') + '</tbody></table>' : '<div class="card empty">' + esc(q ? App.t('No customers match.') : App.t('No customer accounts yet. Customers create one at checkout or on /account.')) + '</div>';
      });
    }
    function open(cid) {
      App.api('GET', '/shop/customers/' + cid).then(function (r) {
        var cu = r.customer;
        var m = App.modal(cu.name || cu.email, '<div class="grid-2"><div><h3>Details</h3><p translate="no">' + esc(cu.name) + '<br><a href="mailto:' + esc(cu.email) + '">' + esc(cu.email) + '</a>' + (cu.phone ? '<br>' + esc(cu.phone) : '') + '</p>' +
          '<p class="small muted">' + esc(App.t('Account since {}', App.date(cu.created_at))) + (cu.last_login_at ? ' · ' + esc(App.t('last signed in {}', App.date(cu.last_login_at))) : '') + '</p>' +
          '<p>' + (cu.verified ? chip('Email address confirmed', 'ok') : chip('Email address not confirmed', 'warn')) + ' ' + (cu.marketing ? chip('Wants news and offers', 'info') : '') + '</p>' +
          '<p class="small"><b>Signs in with:</b> ' + esc((cu.has_password ? ['Password'] : []).concat(r.identities.map(function (x) { return x.provider[0].toUpperCase() + x.provider.slice(1); })).join(', ') || '–') + '</p>' +
          '<h3>Addresses</h3>' + (cu.addresses.length ? cu.addresses.map(function (a) { return '<p class="small" translate="no">' + esc(a.street) + '<br>' + esc(a.postal_code + ' ' + a.city) + '<br>' + esc(a.country) + '</p>'; }).join('') : '<p class="small muted">None saved.</p>') + '</div>' +
          '<div><h3>Orders</h3>' + (r.orders.length ? '<table class="table"><tbody>' + r.orders.map(function (o) { return '<tr><td><a href="#/orders/' + o.id + '" data-close><b>' + esc(o.number) + '</b></a><div class="small muted">' + esc(App.date(o.created_at)) + '</div></td><td>' + App.money(o.total_cents, o.currency) + '</td><td>' + chip(o.status.replace('_', ' ')) + '</td></tr>'; }).join('') + '</tbody></table>' : '<p class="small muted">No orders yet.</p>') + '</div></div>',
          { wide: true, foot: '<button class="btn btn-danger" data-cu="delete">' + I('trash') + 'Delete account</button><span class="grow"></span><button class="btn" data-cu="reset">' + I('key') + 'Send a password link</button><button class="btn" data-cu="toggle">' + (cu.disabled ? 'Enable account' : 'Disable account') + '</button>' });
        $$('[data-cu]', m.el).forEach(function (b) {
          b.addEventListener('click', function () {
            var a = b.getAttribute('data-cu');
            if (a === 'reset') App.busy(b, App.api('POST', '/shop/customers/' + cu.id + '/reset').then(function (x) { App.toast(x.ok ? App.t('Link sent to {}', cu.email) : App.t('Not sent: {}', x.error || x.status), x.ok ? '' : 'err'); }).catch(App.fail));
            if (a === 'toggle') App.busy(b, App.api('PUT', '/shop/customers/' + cu.id, { disabled: !cu.disabled }).then(function () { m.close(); load(); open(cu.id); }).catch(App.fail));
            if (a === 'delete') App.confirm(App.t('Delete the account of {}? Their orders stay, without the account.', cu.email), 'Delete', true).then(function (ok) { if (ok) App.api('DELETE', '/shop/customers/' + cu.id).then(function () { m.close(); App.toast('Deleted'); load(); }).catch(App.fail); });
          });
        });
      }).catch(App.fail);
    }
    c.innerHTML = '<div class="row" style="margin-bottom:1rem"><input type="search" id="cu-q" placeholder="' + esc(App.t('Search by name or email')) + '" style="max-width:22rem"></div><div id="cu-list"></div>';
    $('#cu-q', c).addEventListener('input', App.debounce(function (e) { q = e.target.value.trim(); load(); }, 250));
    c.addEventListener('click', function (e) { var tr = e.target.closest('tr[data-id]'); if (tr && !e.target.closest('a')) open(+tr.getAttribute('data-id')); });
    return load().then(function () { if (id && typeof id !== 'object') open(+id); });
  } };
})();
