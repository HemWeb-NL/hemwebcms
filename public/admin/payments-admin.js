// HemWeb CMS: payment management. Payments (#/payments): every payment method of every provider on or off, its name at
// checkout, the provider's commission (fixed amount and percentage), who pays it (included in the prices, or the customer
// at checkout as payment costs), the order amounts it is offered for, and the order at checkout; Payments → Providers
// (#/payments/providers): the provider connections (Mollie, Stripe, PayPal, Skrill, Tikkie, Rabo Smart Pay, ING Checkout
// (Pay.), Revolut, bunq, bank transfer). Finance (#/finance): revenue, payment costs and commission per method and period.
(function () {
  'use strict';
  var App = window.App, V = App.views, $ = App.$, $$ = App.$$, esc = App.esc, I = App.icon;
  var nl = function () { return !!(window.HemwebLang && window.HemwebLang.get() === 'nl'); };
  var chip = function (t, k) { return '<span class="chip ' + (k || '') + '">' + esc(t) + '</span>'; };
  var eur = function (c) { return c == null ? '' : (c / 100).toFixed(2).replace('.', nl() ? ',' : '.'); };
  var cents = function (v) { var t = String(v == null ? '' : v).trim(); if (!t) return null; var n = Math.round(parseFloat(t.replace(/\s/g, '').replace(',', '.')) * 100); return isFinite(n) ? n : null; };
  var pct = function (v) { var n = parseFloat(String(v || '0').replace(',', '.')); return isFinite(n) ? n : 0; };
  var money = function (c, cur) { return App.money(c || 0, cur || 'EUR'); };
  var tabs = function (on) {
    return '<div class="tabs"><button data-tab="#/payments" class="' + (on === 'methods' ? 'on' : '') + '">' + esc(App.t('Payment methods and fees')) + '</button>' +
      '<button data-tab="#/payments/providers" class="' + (on === 'providers' ? 'on' : '') + '">' + esc(App.t('Providers')) + '</button>' +
      '<button data-tab="#/finance">' + esc(App.t('Finance')) + '</button></div>';
  };
  var fresh = function (c) { var root = document.createElement('div'); c.innerHTML = ''; c.appendChild(root); return root; };
  var tabClicks = function (c) { c.addEventListener('click', function (e) { var b = e.target.closest('[data-tab]'); if (b) App.go(b.getAttribute('data-tab')); }); };

  // the same sum as the server (payments/index.js fees): customer pays → raised so the percentage over it is covered too
  function fees(m, base) {
    var f = m.fee_fixed_cents || 0, p = (m.fee_percent || 0) / 100;
    if (!f && !p) return { fee: 0, cost: 0 };
    if (m.charge === 'customer') { var fee = Math.ceil((f + p * base) / (1 - p)); return { fee: fee, cost: Math.round(f + p * (base + fee)) }; }
    return { fee: 0, cost: Math.round(f + p * base) };
  }

  V.payments = { title: 'Payments', render: function (c, sub) {
    return App.api('GET', '/shop/settings').then(function (r) {
      var s = r.settings;
      c = fresh(c); // listeners go on a new element: #content stays between screens
      tabClicks(c);
      if (sub === 'providers') return providers(c, s);
      return methods(c, s);
    });
  } };

  // =========================== payment methods and fees ===========================
  function methods(c, s) {
    App.setTitle('Payments', '<button class="btn btn-red" data-save>' + esc(App.t('Save')) + '</button>');
    var list = s.payment_methods.slice(), example = 5000;
    var draw = function () {
      var groups = [];
      list.forEach(function (m) { var g = groups[groups.length - 1]; if (!g || g.provider !== m.provider) groups.push(g = { provider: m.provider, name: m.provider_name, on: m.provider_on, ready: m.ready, items: [] }); g.items.push(m); });
      var live = list.filter(function (m) { return m.ready && m.enabled; }).length;
      // connected providers first; the others fold into one line each until they are set up
      groups.sort(function (a, b) { return (b.ready ? 1 : 0) - (a.ready ? 1 : 0); });
      c.innerHTML = tabs('methods') +
        '<div class="pm-intro card"><p>' + esc(App.t('Switch payment methods on or off and enter what each one costs you. Per method you choose who pays: keep the costs in your prices, or charge them at checkout as payment costs (raised so that the percentage over the costs is covered too). Every order keeps the costs of that moment, so the finance overview shows your net revenue.')) + '</p>' +
        '<p class="small muted">' + I('alert') + ' <span>' + esc(App.t('In the EU you may not charge consumers extra for consumer debit and credit cards, SEPA transfers or direct debits (PSD2). For methods outside that ban, such as iDEAL and PayPal in the Netherlands, you may charge at most the actual costs, which is what the customer pays here. Check what applies to you before you let customers pay the costs.')) + '</span></p>' +
        '<p class="small"><b>' + esc(App.t('{} methods offered at checkout now', live)) + '</b> · <label class="pm-ex">' + esc(App.t('Example order of')) + ' € <input data-example inputmode="decimal" value="' + eur(example) + '"></label></p></div>' +
        groups.map(function (g) {
          var state = !g.on ? chip('Provider off') : g.ready ? chip('Connected', 'ok') : chip(s.mode === 'live' ? 'Live details missing' : 'Test details missing', 'warn');
          if (!g.ready) return '<section class="card pm-group is-idle" data-group="' + esc(g.provider) + '"><header class="pm-head"><span class="pay-logo is-' + esc(g.provider) + '" aria-hidden="true"></span><h2 translate="no">' + esc(g.name) + '</h2>' + state +
            '<span class="small muted pm-count">' + esc(App.t(g.items.length === 1 ? '1 method' : '{} methods', g.items.length)) + '</span><a class="btn btn-sm right" href="#/payments/providers?open=' + esc(g.provider) + '">' + esc(App.t('Set up')) + '</a></header></section>';
          return '<section class="card pm-group" data-group="' + esc(g.provider) + '"><header class="pm-head"><span class="pay-logo is-' + esc(g.provider) + '" aria-hidden="true"></span><h2 translate="no">' + esc(g.name) + '</h2>' + state + '</header>' +
            '<div class="table-wrap"><table class="table pm-table"><thead><tr><th>' + esc(App.t('On')) + '</th><th>' + esc(App.t('Method')) + '</th><th>' + esc(App.t('Commission')) + '</th><th>' + esc(App.t('Who pays')) + '</th><th>' + esc(App.t('Order amount')) + '</th><th>' + esc(App.t('On the example')) + '</th><th></th></tr></thead><tbody>' +
            g.items.map(function (m) {
              var i = list.indexOf(m), f = fees(m, example);
              return '<tr data-key="' + esc(m.key) + '" class="' + (m.enabled ? '' : 'is-off') + '">' +
                '<td><label class="switch"><input type="checkbox" data-f="enabled"' + (m.enabled ? ' checked' : '') + ' aria-label="' + esc(App.t('Offer {}', m.name)) + '"></label></td>' +
                '<td><b>' + esc(App.t(m.name)) + '</b>' + (m.desc ? '<div class="small muted">' + esc(App.t(m.desc)) + '</div>' : '') + '<input class="pm-label" data-f="label" value="' + esc(m.label) + '" placeholder="' + esc(App.t('Name at checkout (optional)')) + '"></td>' +
                '<td class="pm-fee"><label>€ <input data-f="fee_fixed" inputmode="decimal" value="' + eur(m.fee_fixed_cents) + '" aria-label="' + esc(App.t('Fixed amount')) + '"></label><span>+</span><label><input data-f="fee_percent" inputmode="decimal" value="' + String(m.fee_percent || 0).replace('.', nl() ? ',' : '.') + '" aria-label="' + esc(App.t('Percentage')) + '"> %</label></td>' +
                '<td><select data-f="charge"><option value="included"' + (m.charge !== 'customer' ? ' selected' : '') + '>' + esc(App.t('Included in the price')) + '</option><option value="customer"' + (m.charge === 'customer' ? ' selected' : '') + '>' + esc(App.t('Customer pays at checkout')) + '</option></select></td>' +
                '<td class="pm-range"><label>' + esc(App.t('from')) + ' € <input data-f="min" inputmode="decimal" value="' + eur(m.min_cents) + '" placeholder="0"></label><label>' + esc(App.t('to')) + ' € <input data-f="max" inputmode="decimal" value="' + eur(m.max_cents) + '" placeholder="–"></label></td>' +
                '<td class="small" data-ex>' + exampleText(m, f) + '</td>' +
                '<td class="pm-move"><button type="button" class="icon-btn" data-move="-1" title="' + esc(App.t('Move up')) + '"' + (i ? '' : ' disabled') + '>' + I('up') + '</button><button type="button" class="icon-btn" data-move="1" title="' + esc(App.t('Move down')) + '"' + (i < list.length - 1 ? '' : ' disabled') + '>' + I('down') + '</button></td></tr>';
            }).join('') + '</tbody></table></div></section>';
        }).join('');
    };
    var exampleText = function (m, f) {
      if (!f.cost) return '<span class="muted">' + esc(App.t('No costs entered')) + '</span>';
      return m.charge === 'customer' ? esc(App.t('Customer pays {} extra · you receive {}', money(f.fee), money(example + f.fee - f.cost)))
        : esc(App.t('Costs you {} · you receive {}', money(f.cost), money(example - f.cost)));
    };
    // reads the table back into the list
    var read = function () {
      $$('tr[data-key]', c).forEach(function (tr) {
        var m = list.find(function (x) { return x.key === tr.getAttribute('data-key'); }); if (!m) return;
        var v = function (k) { var el = $('[data-f="' + k + '"]', tr); return el.type === 'checkbox' ? el.checked : el.value; };
        m.enabled = v('enabled'); m.label = v('label'); m.fee_fixed_cents = cents(v('fee_fixed')) || 0; m.fee_percent = pct(v('fee_percent'));
        m.charge = v('charge'); m.min_cents = cents(v('min')); m.max_cents = cents(v('max'));
      });
    };
    draw();
    // the example column follows what is typed
    var edited = function (e) {
      var all = e.target.hasAttribute('data-example');
      if (all) example = cents(e.target.value) || 0;
      else if (!e.target.closest('tr[data-key]')) return;
      read();
      $$('tr[data-key]', c).forEach(function (tr) {
        var m = list.find(function (x) { return x.key === tr.getAttribute('data-key'); });
        $('[data-ex]', tr).innerHTML = exampleText(m, fees(m, example)); tr.classList.toggle('is-off', !m.enabled);
      });
    };
    c.addEventListener('input', edited);
    c.addEventListener('change', edited);
    c.addEventListener('click', function (e) {
      var mv = e.target.closest('[data-move]'); if (!mv) return;
      read();
      var key = mv.closest('tr').getAttribute('data-key'), i = list.findIndex(function (x) { return x.key === key; }), j = i + +mv.getAttribute('data-move');
      if (j < 0 || j >= list.length) return;
      list.splice(j, 0, list.splice(i, 1)[0]);
      draw();
    });
    $('[data-save]').addEventListener('click', function (e) {
      read();
      var body = { methods: {}, method_order: list.map(function (m) { return m.key; }) };
      list.forEach(function (m) { body.methods[m.key] = { enabled: m.enabled, label: m.label, fee_fixed_cents: m.fee_fixed_cents, fee_percent: m.fee_percent, charge: m.charge, min_cents: m.min_cents, max_cents: m.max_cents }; });
      App.busy(e.currentTarget, App.api('PUT', '/shop/settings', body).then(function (x) { s = x.settings; list = s.payment_methods.slice(); draw(); App.toast('Payment methods saved'); }).catch(App.fail));
    });
  }

  // =========================== providers ===========================
  function providers(c, s) {
    App.setTitle('Payments');
    var want = (App.route && App.route.query && App.route.query.open) || '';
    c.innerHTML = tabs('providers') + '<div class="shop-set-head"><p class="small muted">' + esc(App.t('Connect the providers you use. Every provider has its own details for test mode and live mode; the shop is in {} mode (Shop settings).', App.t(s.mode === 'live' ? 'live' : 'test'))) + '</p>' +
      (s.public ? '' : '<p class="unsaved-note small">' + I('alert') + ' <span>' + esc(App.t('This site has no public https address yet, so providers cannot send status updates. The order page asks the provider instead; set the public address under General before going live.')) + '</span></p>') + '</div><div id="ss-providers" class="stack"></div>';
    var hooks = { stripe: 'Add this address in Stripe → Developers → Webhooks.', paypal: 'Optional: add it in your PayPal app → Webhooks (Checkout order approved, Payment capture completed / refunded).',
      skrill: 'Sent to Skrill with every payment; nothing to set up.', mollie: 'Sent to Mollie with every payment; nothing to set up.', paynl: 'Sent to Pay. with every payment; nothing to set up.',
      rabo: 'Add this address in the Smart Pay dashboard → Self-service → Webhook.', tikkie: 'Registered at Tikkie when you test the details on a public site.',
      revolut: 'Registered at Revolut when you test the details on a public site.', bunq: 'Registered at bunq when you test the details on a public site.' };
    function draw(st) {
      var box = $('#ss-providers', c);
      var open = {}; $$('details[data-pid]', box).forEach(function (d) { open[d.getAttribute('data-pid')] = d.open; });
      if (want) { open[want] = true; want = ''; }
      box.innerHTML = st.providers.map(function (p, i) {
        var ready = st.mode === 'live' ? p.ready_live : p.ready_test;
        var state = !p.enabled ? chip('Off') : ready ? chip('On', 'ok') : chip(st.mode === 'live' ? 'Live details missing' : 'Test details missing', 'warn');
        var field = function (f, key) {
          var stored = p.stored[key];
          if (f.secret) return '<label class="field"><span>' + esc(App.t(f.label)) + '</span><input type="text" class="key-input is-secret" autocomplete="off" spellcheck="false" data-lpignore="true" data-1p-ignore data-bwignore data-form-type="other" data-k="' + esc(key) + '" placeholder="' + esc(stored ? App.t('Stored: {}', stored) : (f.placeholder || '')) + '">' + (f.hint ? '<small>' + esc(App.t(f.hint)) + '</small>' : '') + (stored ? '<small>' + esc(App.t('Type a new value to replace it, or - to remove it.')) + '</small>' : '') + '</label>';
          return '<label class="field"><span>' + esc(App.t(f.label)) + '</span><input data-k="' + esc(key) + '" value="' + esc(p.values[key] || '') + '" placeholder="' + esc(f.placeholder || '') + '">' + (f.hint ? '<small>' + esc(App.t(f.hint)) + '</small>' : '') + '</label>';
        };
        var modeFields = p.fields.filter(function (f) { return f.mode; }), plain = p.fields.filter(function (f) { return !f.mode; });
        return '<details class="card pay-card' + (p.enabled ? ' is-on' : '') + '" data-pid="' + p.id + '"' + (open[p.id] ? ' open' : '') + '><summary><span class="pay-logo is-' + p.id + '" aria-hidden="true"></span><span class="pay-name"><b translate="no">' + esc(p.name) + '</b><small>' + esc(App.t(p.methods)) + '</small></span>' + state +
          '<span class="pay-order"><button type="button" class="icon-btn" data-move="-1" title="' + esc(App.t('Move up')) + '"' + (i ? '' : ' disabled') + '>' + I('up') + '</button><button type="button" class="icon-btn" data-move="1" title="' + esc(App.t('Move down')) + '"' + (i < st.providers.length - 1 ? '' : ' disabled') + '>' + I('down') + '</button></span></summary>' +
          '<div class="pay-body form"><p class="small muted">' + esc(App.t(p.about)) + '</p>' + (p.setup ? '<p class="small muted">' + esc(App.t(p.setup)) + '</p>' : '') +
          '<label class="switch field"><input type="checkbox" data-k="enabled"' + (p.enabled ? ' checked' : '') + '>' + esc(App.t('Offer at checkout')) + '</label>' +
          (modeFields.length ? '<div class="pay-modes"><fieldset><legend>' + esc(App.t('Test')) + '</legend>' + modeFields.map(function (f) { return field(f, 'test_' + f.name); }).join('') + '</fieldset><fieldset><legend>' + esc(App.t('Live')) + '</legend>' + modeFields.map(function (f) { return field(f, 'live_' + f.name); }).join('') + '</fieldset></div>' : '') +
          plain.map(function (f) { return field(f, f.name); }).join('') +
          '<label class="field"><span>' + esc(App.t('Name at checkout (optional)')) + '</span><input data-k="label" value="' + esc(p.label) + '" placeholder="' + esc(App.t(p.name)) + '"></label>' +
          (p.method_count > 1 ? '<p class="small"><a href="#/payments">' + esc(App.t('Choose which of its {} payment methods to offer, and their fees, under Payment methods and fees.', p.method_count)) + '</a></p>' : '') +
          (p.webhook_url ? '<div class="field"><span>' + esc(App.t('Status address (webhook)')) + '</span><div class="copy"><input readonly value="' + esc(p.webhook_url) + '"></div><small>' + esc(App.t(hooks[p.id] || '')) + '</small></div>' : '') +
          (p.manual ? '<p class="small muted">' + esc(App.t('Orders paid by bank transfer wait until you open the order and choose “Mark as paid”.')) + '</p>' : '') +
          (p.refunds ? '' : p.manual ? '' : '<p class="small muted">' + esc(App.t('Refunds for this provider are made in its own dashboard; then mark the order as refunded.')) + '</p>') +
          '<div class="row pay-actions"><button type="button" class="btn btn-red btn-sm" data-pay-save>' + esc(App.t('Save')) + '</button>' + (p.manual ? '<button type="button" class="btn btn-sm" data-pay-test="test">' + esc(App.t('Check the details')) + '</button>' : '<button type="button" class="btn btn-sm" data-pay-test="test">' + esc(App.t('Test the test details')) + '</button><button type="button" class="btn btn-sm" data-pay-test="live">' + esc(App.t('Test the live details')) + '</button>') + '</div><div class="pay-result small" data-pay-result></div></div></details>';
      }).join('');
    }
    draw(s);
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
        App.api('PUT', '/shop/settings', { provider_order: list }).then(function (x) { s = x.settings; draw(s); }).catch(App.fail);
        return;
      }
      var b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-pay-save')) {
        var body = { id: id };
        $$('[data-k]', card).forEach(function (inp) { var k = inp.getAttribute('data-k'); body[k] = inp.type === 'checkbox' ? inp.checked : inp.value; });
        App.busy(b, App.api('PUT', '/shop/settings', { provider: body }).then(function (x) { s = x.settings; draw(s); App.toast('Saved'); }).catch(App.fail));
      }
      if (b.hasAttribute('data-pay-test')) {
        var out = $('[data-pay-result]', card);
        App.busy(b, App.api('POST', '/shop/settings/test', { provider: id, mode: b.getAttribute('data-pay-test') }).then(function (x) {
          if (x.settings) { s = x.settings; draw(s); out = $('[data-pid="' + id + '"] [data-pay-result]', c); }
          out.innerHTML = chip('Works', 'ok') + ' <span translate="no">' + esc(x.message) + '</span>';
        }).catch(function (err) { out.innerHTML = chip('Failed', 'red') + ' <span translate="no">' + esc(err.message) + '</span>'; }));
      }
    });
  }

  // =========================== finance ===========================
  var iso = function (d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  function preset(k) {
    var n = new Date(), y = n.getFullYear(), m = n.getMonth();
    if (k === 'last-month') return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
    if (k === 'quarter') { var q = Math.floor(m / 3) * 3; return [iso(new Date(y, q, 1)), iso(n)]; }
    if (k === 'year') return [iso(new Date(y, 0, 1)), iso(n)];
    if (k === 'last-year') return [iso(new Date(y - 1, 0, 1)), iso(new Date(y - 1, 11, 31))];
    return [iso(new Date(y, m, 1)), iso(n)];
  }
  V.finance = { title: 'Finance', render: function (c) {
    var q = { period: 'month', mode: '' }; var r0 = preset('month'); q.from = r0[0]; q.to = r0[1];
    App.setTitle('Finance', '<a class="btn" data-csv href="#">' + I('download') + esc(App.t('Export (CSV)')) + '</a>');
    c = fresh(c);
    c.innerHTML = '<div class="fin-bar card"><label class="field"><span>' + esc(App.t('Period')) + '</span><select data-q="period">' +
      [['month', 'This month'], ['last-month', 'Last month'], ['quarter', 'This quarter'], ['year', 'This year'], ['last-year', 'Last year'], ['custom', 'Custom']].map(function (o) { return '<option value="' + o[0] + '">' + esc(App.t(o[1])) + '</option>'; }).join('') + '</select></label>' +
      '<label class="field"><span>' + esc(App.t('From')) + '</span><input type="date" data-q="from" value="' + q.from + '"></label><label class="field"><span>' + esc(App.t('To')) + '</span><input type="date" data-q="to" value="' + q.to + '"></label>' +
      '<label class="field"><span>' + esc(App.t('Payments')) + '</span><select data-q="mode"><option value="live">' + esc(App.t('Live')) + '</option><option value="test">' + esc(App.t('Test')) + '</option><option value="all">' + esc(App.t('Test and live')) + '</option></select></label>' +
      '<a class="btn btn-sm right" href="#/payments">' + esc(App.t('Rates and fees')) + '</a></div><div id="fin-out"></div>';
    var qs = function () { return '?from=' + q.from + '&to=' + q.to + (q.mode ? '&mode=' + q.mode : ''); };
    var load = function () {
      var out = $('#fin-out', c); out.innerHTML = '<p class="muted">' + esc(App.t('Loading…')) + '</p>';
      return App.api('GET', '/shop/finance' + qs()).then(function (f) { q.mode = f.mode; $('[data-q="mode"]', c).value = f.mode; out.innerHTML = report(f); }).catch(function (e) { out.innerHTML = '<p class="form-error">' + esc(e.message) + '</p>'; });
    };
    c.addEventListener('change', function (e) {
      var k = e.target.getAttribute('data-q'); if (!k) return;
      q[k] = e.target.value;
      if (k === 'period' && q.period !== 'custom') { var p = preset(q.period); q.from = p[0]; q.to = p[1]; $('[data-q="from"]', c).value = q.from; $('[data-q="to"]', c).value = q.to; }
      if (k === 'from' || k === 'to') { q.period = 'custom'; $('[data-q="period"]', c).value = 'custom'; }
      load();
    });
    $('[data-csv]').addEventListener('click', function (e) {
      e.preventDefault();
      App.busy(e.currentTarget, fetch('/admin/api/shop/finance.csv' + qs(), { credentials: 'same-origin' }).then(function (res) {
        if (!res.ok) throw new Error(App.t('Something went wrong'));
        return res.blob();
      }).then(function (b) { var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'payments-' + q.from + '-' + q.to + '.csv'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }).catch(App.fail));
    });
    return load();
  } };

  function report(f) {
    var t = f.totals, cur = f.currency;
    var tile = function (label, value, note, cls) { return '<div class="card fin-tile' + (cls ? ' ' + cls : '') + '"><span class="small muted">' + esc(App.t(label)) + '</span><b>' + value + '</b>' + (note ? '<small class="muted">' + note + '</small>' : '') + '</div>'; };
    var row = function (x, first) {
      return '<tr><td>' + first + '</td><td class="num">' + x.orders + '</td><td class="num">' + money(x.gross_cents, cur) + '</td><td class="num">' + money(x.fee_cents, cur) +
        '</td><td class="num">' + (x.refunded_cents ? '− ' + money(x.refunded_cents, cur) : '–') + '</td><td class="num">' + money(x.cost_cents, cur) + (x.estimated ? ' <span class="chip warn" title="' + esc(App.t('Older orders without recorded commission: estimated with the current rates')) + '">≈</span>' : '') + '</td><td class="num">' + (x.gross_cents ? x.cost_percent.toFixed(2).replace('.', nl() ? ',' : '.') + ' %' : '–') + '</td><td class="num"><b>' + money(x.net_cents, cur) + '</b></td></tr>';
    };
    var head = function (first) { return '<thead><tr><th>' + esc(App.t(first)) + '</th><th class="num">' + esc(App.t('Orders')) + '</th><th class="num">' + esc(App.t('Revenue')) + '</th><th class="num">' + esc(App.t('Paid by customers')) + '</th><th class="num">' + esc(App.t('Refunded')) + '</th><th class="num">' + esc(App.t('Commission')) + '</th><th class="num">' + esc(App.t('Of revenue')) + '</th><th class="num">' + esc(App.t('Net')) + '</th></tr></thead>'; };
    var period = function (p) { if (f.by === 'month') { var d = new Date(p + '-01T12:00:00'); return esc(d.toLocaleDateString(nl() ? 'nl-NL' : 'en-GB', { month: 'long', year: 'numeric' })); } return esc(new Date(p + 'T12:00:00').toLocaleDateString(nl() ? 'nl-NL' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })); };
    return '<div class="fin-tiles">' +
      tile('Revenue', money(t.gross_cents, cur), esc(App.t('{} paid orders', t.orders))) +
      tile('Payment costs paid by customers', money(t.fee_cents, cur), esc(App.t('included in the revenue'))) +
      tile('Commission to providers', money(t.cost_cents, cur), t.gross_cents ? esc(App.t('{} of revenue', t.cost_percent.toFixed(2).replace('.', nl() ? ',' : '.') + ' %')) : '') +
      tile('Refunded', money(t.refunded_cents, cur), esc(App.t('{} orders', t.refunded_orders))) +
      tile('Net revenue', money(t.net_cents, cur), esc(App.t('revenue minus refunds and commission')), 'is-net') + '</div>' +
      (t.estimated ? '<p class="small muted">≈ ' + esc(App.t('{} orders from before the payment management have no recorded commission; it is estimated with the current rates.', t.estimated)) + '</p>' : '') +
      (f.orders.length ? '<section class="card"><h2>' + esc(App.t('By payment method')) + '</h2><div class="table-wrap"><table class="table fin-table">' + head('Payment method') + '<tbody>' +
        f.methods.map(function (m) { return row(m, '<b translate="no">' + esc(m.name) + '</b>'); }).join('') + '</tbody><tfoot>' + row(t, '<b>' + esc(App.t('Total')) + '</b>') + '</tfoot></table></div></section>' +
        '<section class="card"><h2>' + esc(App.t(f.by === 'month' ? 'By month' : 'By day')) + '</h2><div class="table-wrap"><table class="table fin-table">' + head(f.by === 'month' ? 'Month' : 'Day') + '<tbody>' +
        f.periods.map(function (p) { return row(p, period(p.period)); }).join('') + '</tbody></table></div></section>' +
        '<section class="card"><h2>' + esc(App.t('Orders')) + '</h2><div class="table-wrap"><table class="table fin-table"><thead><tr><th>' + esc(App.t('Order')) + '</th><th>' + esc(App.t('Paid')) + '</th><th>' + esc(App.t('Payment method')) + '</th><th class="num">' + esc(App.t('Total')) + '</th><th class="num">' + esc(App.t('Paid by customers')) + '</th><th class="num">' + esc(App.t('Refunded')) + '</th><th class="num">' + esc(App.t('Commission')) + '</th><th class="num">' + esc(App.t('Net')) + '</th></tr></thead><tbody>' +
        f.orders.slice().reverse().slice(0, 200).map(function (o) {
          return '<tr><td><a href="#/orders/' + o.id + '"><b>' + esc(o.number) + '</b></a>' + (o.mode === 'test' ? ' ' + chip('test') : '') + (o.status === 'refunded' ? ' ' + chip('refunded', 'warn') : o.refunded_cents ? ' ' + chip('partly refunded', 'warn') : '') + '</td><td class="small">' + esc(App.date(o.at)) + '</td><td translate="no">' + esc(o.method) + '</td><td class="num">' + money(o.total_cents, cur) +
            '</td><td class="num">' + (o.fee_cents ? money(o.fee_cents, cur) : '–') + '</td><td class="num">' + (o.refunded_cents ? '− ' + money(o.refunded_cents, cur) : '–') + '</td><td class="num">' + money(o.cost_cents, cur) + (o.estimated ? ' ≈' : '') + '</td><td class="num">' + money(o.net_cents, cur) + '</td></tr>';
        }).join('') + '</tbody></table></div>' + (f.orders.length > 200 ? '<p class="small muted">' + esc(App.t('The newest 200 orders; the export has all of them.')) + '</p>' : '') + '</section>'
      : '<div class="card"><p class="muted">' + esc(App.t('No paid orders in this period.')) + '</p></div>') +
      (f.rates.length ? '<section class="card"><h2>' + esc(App.t('Current rates')) + '</h2><ul class="fin-rates">' + f.rates.map(function (r) {
        return '<li><b translate="no">' + esc(r.name) + '</b> ' + esc(r.fee_fixed_cents || r.fee_percent ? (r.fee_fixed_cents ? money(r.fee_fixed_cents, cur) : '') + (r.fee_fixed_cents && r.fee_percent ? ' + ' : '') + (r.fee_percent ? String(r.fee_percent).replace('.', nl() ? ',' : '.') + ' %' : '') : App.t('no costs entered')) +
          ' · ' + esc(App.t(r.charge === 'customer' ? 'customer pays at checkout' : 'included in the price')) + '</li>';
      }).join('') + '</ul></section>' : '');
  }
})();
