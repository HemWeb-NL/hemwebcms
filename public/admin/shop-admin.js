// HemWeb CMS: webshop admin screens. Shop settings (payment providers: Mollie, Stripe, PayPal, Skrill, bank transfer;
// shipping connections: Sendcloud, MyParcel, PostNL, DHL; delivery and pick-up; checkout and customer accounts) and Customers. Orders and Products are in views.js.
(function () {
  'use strict';
  var App = window.App, V = App.views, $ = App.$, $$ = App.$$, esc = App.esc, I = App.icon;
  var chip = function (t, k) { return '<span class="chip ' + (k || '') + '">' + esc(t) + '</span>'; };
  var eur = function (c) { return c == null ? '' : (c / 100).toFixed(2); };
  var cents = function (v) { return Math.round(parseFloat(String(v || '0').replace(',', '.')) * 100) || 0; };

  // =========================== Shop settings ===========================
  V['shop-settings'] = { title: 'Shop settings', render: function (c) {
    return App.api('GET', '/shop/settings').then(function (r) {
      var s = r.settings;
      App.setTitle('Shop settings', '<div class="presence" id="ss-people"></div><button class="btn btn-red" data-save>Save</button>');
      c.innerHTML = '<div class="shop-set"><div class="stack"><div class="shop-set-head"><h2>Payment methods</h2><p class="small muted">Switch on the ones you want; customers choose at checkout, in this order. Every provider has its own details for test mode and live mode.</p>' +
        (s.public ? '' : '<p class="unsaved-note small">' + I('alert') + ' <span>This site has no public https address yet, so providers cannot send status updates. The order page asks the provider instead; set the public address under General before going live.</span></p>') + '</div><div id="ss-providers" class="stack"></div>' +
        '<div class="shop-set-head ss-ship-head"><h2>Shipping</h2><p class="small muted">Make labels from an order, send customers a track &amp; trace link and let them choose a pick-up point. Sendcloud and MyParcel cover several carriers with one account; PostNL and DHL need your own contract with them.</p></div>' +
        '<div class="card form" id="ss-ship-general"></div><div id="ss-ship" class="stack"></div></div>' +
        '<div class="card" id="ss-form"><h2>Shop</h2></div></div>';
      drawProviders(s); drawShipping(s);
      var fields = [
        { name: 'checkout_enabled', type: 'checkbox', label: 'Checkout is open' },
        { name: 'mode', type: 'select', label: 'Mode', options: [['test', 'Test (no real payments)'], ['live', 'Live']], hint: 'Applies to every payment method.' },
        { type: 'html', html: '<h3 class="ss-h">Delivery</h3>' },
        { name: 'shipping', type: 'text', label: 'Shipping costs (€)' }, { name: 'free_from', type: 'text', label: 'Free shipping from (€, 0 = never)' },
        { name: 'countries', type: 'text', label: 'We deliver to (country codes)', placeholder: 'NL, BE, DE', hint: 'Two-letter codes, separated by commas. The first is the default.' },
        { name: 'pickup', type: 'checkbox', label: 'Customers can pick up their order' },
        { name: 'pickup_label', type: 'text', label: 'Name of the pick-up option', placeholder: 'Pick up at our shop', when: { field: 'pickup', is: ['true'] } },
        { name: 'pickup_address', type: 'text', label: 'Pick-up address', when: { field: 'pickup', is: ['true'] } },
        { name: 'pickup_note', type: 'textarea', label: 'Note for pick-up (opening hours …)', when: { field: 'pickup', is: ['true'] } },
        { type: 'html', html: '<h3 class="ss-h">Checkout and customer accounts</h3>' },
        { name: 'accounts', type: 'checkbox', label: 'Customers can create an account (order history, saved addresses)' },
        { name: 'guest_checkout', type: 'checkbox', label: 'Customers can also order without an account', when: { field: 'accounts', is: ['true'] } },
        { type: 'html', html: '<p class="small muted ss-social">' + (s.login_providers.length ? esc(App.t('Sign in with {} on the shop uses the same settings as the CMS (Admin → Login providers).', s.login_providers.map(function (p) { return p.label; }).join(', '))) : esc(App.t('Customers sign in with an email address and a password. To offer Google, Microsoft or Apple, switch them on under Admin → Login providers.'))) + '</p>' },
        { name: 'terms_url', type: 'text', label: 'Terms and conditions page (optional)', placeholder: '/terms', hint: 'Customers tick that they accept them before paying.' },
        { type: 'html', html: '<h3 class="ss-h">General</h3>' },
        { name: 'public_url', type: 'text', input: 'url', label: 'Public address of the shop (optional)', placeholder: 'https://www.example.com', hint: 'Used for the return and status addresses of the payment providers. Empty: the address of the site.' },
        { name: 'order_prefix', type: 'text', label: 'Order number prefix' }, { name: 'description', type: 'text', label: 'Payment description', hint: '{number} is replaced by the order number.' },
      ];
      var values = { checkout_enabled: s.checkout_enabled, mode: s.mode, public_url: s.public_url, shipping: eur(s.shipping_cents), free_from: eur(s.free_shipping_from_cents), order_prefix: s.order_prefix, description: s.description,
        terms_url: s.terms_url, countries: s.countries, pickup: !!s.pickup, pickup_label: s.pickup_label, pickup_address: s.pickup_address, pickup_note: s.pickup_note, accounts: s.accounts !== false, guest_checkout: s.guest_checkout !== false };
      var ready = App.liveFields('form:shop-settings', $('#ss-form', c), fields, values, { avatars: '#ss-people' }).then(function (f) {
        $('[data-save]').addEventListener('click', function (e) {
          var v = f.data();
          App.busy(e.currentTarget, App.api('PUT', '/shop/settings', { checkout_enabled: v.checkout_enabled, mode: v.mode, public_url: v.public_url, shipping_cents: cents(v.shipping), free_shipping_from_cents: cents(v.free_from), order_prefix: v.order_prefix, description: v.description,
            terms_url: v.terms_url, countries: v.countries, pickup: v.pickup, pickup_label: v.pickup_label, pickup_address: v.pickup_address, pickup_note: v.pickup_note, accounts: v.accounts, guest_checkout: v.guest_checkout })
            .then(function (res) { f.saved(values = v); s = res.settings; drawProviders(s); drawShipping(s); App.toast('Shop settings saved'); }).catch(App.fail));
        });
      });

      function drawProviders(st) {
        var box = $('#ss-providers', c);
        var open = {}; $$('details[data-pid]', box).forEach(function (d) { open[d.getAttribute('data-pid')] = d.open; });
        box.innerHTML = st.providers.map(function (p, i) {
          var ready = st.mode === 'live' ? p.ready_live : p.ready_test;
          var state = !p.enabled ? chip('Off') : ready ? chip('On', 'ok') : chip(st.mode === 'live' ? 'Live details missing' : 'Test details missing', 'warn');
          var field = function (f, key) {
            var stored = p.stored[key];
            if (f.secret) return '<label class="field"><span>' + esc(f.label) + '</span><input type="password" autocomplete="new-password" data-k="' + esc(key) + '" placeholder="' + esc(stored ? App.t('Stored: {}', stored) : (f.placeholder || '')) + '">' + (f.hint ? '<small>' + esc(f.hint) + '</small>' : '') + (stored ? '<small>' + esc(App.t('Type a new value to replace it, or - to remove it.')) + '</small>' : '') + '</label>';
            return '<label class="field"><span>' + esc(f.label) + '</span><input data-k="' + esc(key) + '" value="' + esc(p.values[key] || '') + '" placeholder="' + esc(f.placeholder || '') + '">' + (f.hint ? '<small>' + esc(f.hint) + '</small>' : '') + '</label>';
          };
          var modeFields = p.fields.filter(function (f) { return f.mode; }), plain = p.fields.filter(function (f) { return !f.mode; });
          return '<details class="card pay-card' + (p.enabled ? ' is-on' : '') + '" data-pid="' + p.id + '"' + (open[p.id] ? ' open' : '') + '><summary><span class="pay-logo is-' + p.id + '" aria-hidden="true"></span><span class="pay-name"><b>' + esc(p.name) + '</b><small>' + esc(App.t(p.methods)) + '</small></span>' + state +
            '<span class="pay-order"><button type="button" class="icon-btn" data-move="-1" title="Move up"' + (i ? '' : ' disabled') + '>' + I('up') + '</button><button type="button" class="icon-btn" data-move="1" title="Move down"' + (i < st.providers.length - 1 ? '' : ' disabled') + '>' + I('down') + '</button></span></summary>' +
            '<div class="pay-body form"><p class="small muted">' + esc(App.t(p.about)) + '</p>' +
            '<label class="switch field"><input type="checkbox" data-k="enabled"' + (p.enabled ? ' checked' : '') + '>Offer at checkout</label>' +
            (modeFields.length ? '<div class="pay-modes"><fieldset><legend>Test</legend>' + modeFields.map(function (f) { return field(f, 'test_' + f.name); }).join('') + '</fieldset><fieldset><legend>Live</legend>' + modeFields.map(function (f) { return field(f, 'live_' + f.name); }).join('') + '</fieldset></div>' : '') +
            plain.map(function (f) { return field(f, f.name); }).join('') +
            '<label class="field"><span>Name at checkout (optional)</span><input data-k="label" value="' + esc(p.label) + '" placeholder="' + esc(App.t(p.name)) + '"></label>' +
            (p.webhook_url ? '<div class="field"><span>Status address (webhook)</span><div class="copy"><input readonly value="' + esc(p.webhook_url) + '"></div><small>' + esc(App.t(p.id === 'stripe' ? 'Add this address in Stripe → Developers → Webhooks.' : p.id === 'paypal' ? 'Optional: add it in your PayPal app → Webhooks (Checkout order approved, Payment capture completed / refunded).' : p.id === 'skrill' ? 'Sent to Skrill with every payment; nothing to set up.' : 'Sent to Mollie with every payment; nothing to set up.')) + '</small></div>' : '') +
            (p.manual ? '<p class="small muted">' + esc(App.t('Orders paid by bank transfer wait until you open the order and choose “Mark as paid”.')) + '</p>' : '') +
            '<div class="row pay-actions"><button type="button" class="btn btn-red btn-sm" data-pay-save>Save</button>' + (p.manual ? '<button type="button" class="btn btn-sm" data-pay-test="test">Check the details</button>' : '<button type="button" class="btn btn-sm" data-pay-test="test">Test the test details</button><button type="button" class="btn btn-sm" data-pay-test="live">Test the live details</button>') + '</div><div class="pay-result small" data-pay-result></div></div></details>';
        }).join('');
      }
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
            if (fd.secret) return '<label class="field"><span>' + esc(App.t(fd.label)) + '</span><input type="password" autocomplete="new-password" data-k="' + k + '" placeholder="' + esc(p.stored[k] ? App.t('Stored: {}', p.stored[k]) : (fd.placeholder || '')) + '">' + hint + (p.stored[k] ? '<small>' + esc(App.t('Type a new value to replace it, or - to remove it.')) + '</small>' : '') + '</label>';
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
      var order = function () { return s.providers.map(function (p) { return p.id; }); };
      $('#ss-providers', c).addEventListener('click', function (e) {
        var card = e.target.closest('[data-pid]'); if (!card) return;
        var id = card.getAttribute('data-pid');
        var mv = e.target.closest('[data-move]');
        if (mv) {
          e.preventDefault();
          var list = order(), i = list.indexOf(id), j = i + +mv.getAttribute('data-move');
          if (j < 0 || j >= list.length) return;
          list.splice(j, 0, list.splice(i, 1)[0]);
          App.api('PUT', '/shop/settings', { provider_order: list }).then(function (x) { s = x.settings; drawProviders(s); }).catch(App.fail);
          return;
        }
        var b = e.target.closest('button'); if (!b) return;
        if (b.hasAttribute('data-pay-save')) {
          var body = { id: id };
          $$('[data-k]', card).forEach(function (inp) { var k = inp.getAttribute('data-k'); body[k] = inp.type === 'checkbox' ? inp.checked : inp.value; });
          App.busy(b, App.api('PUT', '/shop/settings', { provider: body }).then(function (x) { s = x.settings; drawProviders(s); App.toast('Saved'); }).catch(App.fail));
        }
        if (b.hasAttribute('data-pay-test')) {
          var out = $('[data-pay-result]', card);
          App.busy(b, App.api('POST', '/shop/settings/test', { provider: id, mode: b.getAttribute('data-pay-test') }).then(function (x) {
            out.innerHTML = chip('Works', 'ok') + ' <span translate="no">' + esc(x.message) + '</span>';
          }).catch(function (err) { out.innerHTML = chip('Failed', 'red') + ' <span translate="no">' + esc(err.message) + '</span>'; }));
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
