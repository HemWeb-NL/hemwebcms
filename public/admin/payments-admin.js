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
        '<label class="switch field"><input type="checkbox" data-split' + (s.methods_split !== false ? ' checked' : '') + '>' + esc(App.t('Show every payment method on its own at checkout (iDEAL, credit card, Bancontact, …), not one choice per provider')) + '</label>' +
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
    c.addEventListener('change', function (e) {
      // every method on its own at checkout, or one choice per provider: saved at once
      if (e.target.matches && e.target.matches('[data-split]')) {
        e.stopImmediatePropagation();
        App.api('PUT', '/shop/settings', { methods_split: e.target.checked }).then(function (x) { s = x.settings; list = s.payment_methods.slice(); draw(); App.toast('Saved'); }).catch(App.fail);
      }
    }, true);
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

  // =========================== Kraken (crypto): the coins and where the money goes ===========================
  // The coins customers can pay with (the built-in list, or your own: any Kraken asset with its deposit method, EUR
  // market, decimals, wallet type and icon), and the payout: to your bank account, kept as euros or as coins at Kraken,
  // or to your own wallet per coin. "Load from Kraken" asks Kraken for an asset's deposit methods and EUR markets and
  // for the withdrawal keys saved there.
  var kx = null; // { coins, payout, open: index being edited, lookups: { asset: result }, keys: { asset: [..] } }
  var KX_PAYOUTS = [
    ['bank', 'Sell for euros and pay them out to your bank account', 'The withdrawal key above names your bank account in Kraken. Paid once the transfer has gone out.'],
    ['eur', 'Sell for euros and keep them at Kraken', 'Paid once sold.'],
    ['coin', 'Keep the coins at Kraken', 'Nothing is sold. Paid once the deposit is in.'],
    ['wallet', 'Keep the coins and send them to your own wallet', 'A wallet key per coin, saved in Kraken under Funding → Withdraw. Paid once that withdrawal has gone out.'],
  ];
  var KX_WALLETS = [['', 'Copy and paste only'], ['uri', 'Wallet app link'], ['evm', 'Browser wallet (Ethereum and compatible)'], ['solana', 'Solana wallet link']];
  function kxIcon(icon, sym) {
    if (/^https:\/\//.test(icon || '')) return icon;
    var name = (kx.icons || []).indexOf(icon) >= 0 ? icon : String(sym || '').toLowerCase().replace(/[^a-z0-9]/g, '') || 'generic';
    return kx.iconBase + name;
  }
  function kxInit(p) { kx = { coins: JSON.parse(JSON.stringify(p.extra.coins)), payout: p.extra.payout, auto: JSON.parse(JSON.stringify(p.extra.auto || { on: false })), custom: p.extra.custom, icons: p.extra.icons, iconBase: p.extra.iconBase || '/coin-icons/', open: -1, lookups: {}, keys: {}, dirty: false, cat: null, q: '', pick: null }; }
  // Kraken's coins, searchable: a coin with a euro market, or one that goes through USDT, USDC, Bitcoin or Ether
  function kxRoute(x) { return x.pair + (x.via ? ' → ' + x.via : ''); }
  function kxResults() {
    var q = (kx.q || '').trim().toLowerCase();
    var list = (kx.cat || []).filter(function (x) { return !q || (x.symbol + ' ' + x.name + ' ' + x.asset).toLowerCase().indexOf(q) >= 0; });
    var have = {}; kx.coins.forEach(function (c) { have[c.asset] = true; });
    return '<p class="small muted">' + esc(q ? App.t('{} found', list.length) : App.t('{} coins at Kraken', (kx.cat || []).length)) + '</p><ul class="kx-cat-list">' + list.slice(0, 60).map(function (x) {
      var open = kx.pick && kx.pick.asset === x.asset;
      return '<li><button type="button" class="kx-cat-item' + (open ? ' is-open' : '') + '" data-kx-asset="' + esc(x.asset) + '"><img src="' + esc(kxIcon(x.icon, x.symbol)) + '" alt="" width="24" height="24"><span><b>' + esc(x.name) + '</b> <span class="small muted">' + esc(x.symbol) + ' · ' + esc(kxRoute(x)) + (x.status !== 'online' ? ' · ' + esc(x.status) : '') + '</span></span>' + (have[x.asset] ? chip(App.t('In your list'), 'ok') : '') + '</button>' +
        (open ? '<div class="kx-nets">' + (kx.pick.error ? '<p class="small red">' + esc(kx.pick.error) + '</p>' : !(kx.pick.coins || []).length ? '<p class="small muted">' + esc(App.t(kx.pick.methodsError ? kx.pick.methodsError : 'Kraken gives no deposit address for this coin.')) + '</p>' :
          kx.pick.coins.map(function (c, i) { var taken = kx.coins.some(function (y) { return y.asset === c.asset && y.method === c.method; });
            return '<div class="kx-net"><span><b>' + esc(c.network) + '</b><span class="small muted">' + (c.minimum && +c.minimum ? ' · ' + esc(App.t('minimum {}', c.minimum + ' ' + c.symbol)) : '') + (c.via ? ' · ' + esc(App.t('converted through {}', c.via)) : '') + '</span></span>' +
              (taken ? chip(App.t('Added'), 'ok') : '<button type="button" class="btn btn-sm btn-red" data-kx-take="' + i + '">' + I('plus') + esc(App.t('Add')) + '</button>') + '</div>'; }).join('')) + '</div>' : '') + '</li>';
    }).join('') + '</ul>' + (list.length > 60 ? '<p class="small muted">' + esc(App.t('Search to see more.')) + '</p>' : '');
  }
  function kxCatalog() {
    if (!kx.cat) return '';
    return '<div class="kx-cat"><div class="row" style="gap:.5rem"><input type="search" data-kx-q value="' + esc(kx.q) + '" placeholder="' + esc(App.t('Search Kraken’s coins: name or code')) + '" style="flex:1"><button type="button" class="btn btn-sm" data-kx-cat-close>' + esc(App.t('Close')) + '</button></div><div data-kx-results>' + kxResults() + '</div></div>';
  }
  function kxField(i, k, label, val, attrs) { return '<label class="field"><span>' + esc(App.t(label)) + '</span><input data-kx="' + i + ':' + k + '" value="' + esc(val == null ? '' : val) + '"' + (attrs || '') + '></label>'; }
  function kxSelect(i, k, label, val, opts) { return '<label class="field"><span>' + esc(App.t(label)) + '</span><select data-kx="' + i + ':' + k + '">' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(val || '') === String(o[0]) ? ' selected' : '') + '>' + esc(App.t(o[1])) + '</option>'; }).join('') + '</select></label>'; }
  function kxEditor(c, i) {
    var lk = kx.lookups[c.asset] || null;
    var methods = lk && lk.methods ? [['', lk.methods.length ? 'Choose…' : 'None found']].concat(lk.methods.map(function (m) { return [m.method, m.method + (m.minimum && +m.minimum ? ' (min ' + m.minimum + ')' : '')]; })) : null;
    var pairs = lk && lk.pairs ? lk.pairs.map(function (x) { return [x.pair, kxRoute(x) + (x.status && x.status !== 'online' ? ' (' + x.status + ')' : '')]; }) : null;
    if (methods && c.method && !methods.some(function (m) { return m[0] === c.method; })) methods.push([c.method, c.method]);
    if (pairs && c.pair && !pairs.some(function (m) { return m[0] === c.pair; })) pairs.unshift([c.pair, c.pair]);
    var keys = kx.keys[c.asset];
    return '<tr class="kx-edit"><td colspan="6"><div class="form kx-form">' +
      '<div class="grid-3">' + kxField(i, 'name', 'Name customers see', c.name) + kxField(i, 'symbol', 'Symbol', c.symbol) + kxField(i, 'id', 'Code (unique)', c.id) + '</div>' +
      '<div class="grid-3">' + kxField(i, 'asset', 'Kraken asset', c.asset, ' placeholder="XBT"') +
        '<div class="field"><span>&nbsp;</span><button type="button" class="btn btn-sm" data-kx-lookup="' + i + '">' + I('search') + esc(App.t('Load from Kraken')) + '</button></div>' +
        (lk && lk.error ? '<p class="small red">' + esc(lk.error) + '</p>' : '<span></span>') + '</div>' +
      '<div class="grid-3">' + (pairs ? kxSelect(i, 'pair', 'EUR market', c.pair, pairs.length ? pairs : [['', 'No EUR market']]) : kxField(i, 'pair', 'EUR market', c.pair, ' placeholder="XXBTZEUR"')) +
        (methods ? kxSelect(i, 'method', 'Deposit method (network)', c.method, methods) : kxField(i, 'method', 'Deposit method (network)', c.method, ' placeholder="' + esc(App.t('Built-in choice')) + '"')) +
        kxField(i, 'network', 'Network customers see', c.network, ' placeholder="Ethereum (ERC-20)"') + '</div>' +
      '<div class="grid-3">' + kxField(i, 'via', 'Second market into euros (when the first is not)', c.via, ' placeholder="USDTEUR"') + '</div>' +
      '<div class="grid-3">' + kxField(i, 'dp', 'Decimals in the amount', c.dp, ' type="number" min="0" max="18"') +
        kxSelect(i, 'wallet', 'How customers pay', c.wallet, KX_WALLETS) +
        kxSelect(i, 'icon', 'Icon', (kx.icons.indexOf(c.icon) >= 0 && c.icon !== 'generic' ? c.icon : (/^https:/.test(c.icon || '') ? 'url' : '')), [['', 'Automatic (the coin’s own logo)']].concat(kx.icons.map(function (x) { return [x, x.toUpperCase()]; })).concat([['url', 'Own icon (https address)']])) + '</div>' +
      (c.wallet === 'uri' ? '<div class="grid-3">' + kxField(i, 'uri', 'Link scheme', c.uri, ' placeholder="bitcoin"') + '</div>' : '') +
      (c.wallet === 'evm' ? '<div class="grid-3">' + kxField(i, 'chain', 'Chain id', c.chain || 1, ' type="number" min="1"') + kxField(i, 'token', 'Token contract (empty: the chain’s own coin)', c.token, ' placeholder="0x…"') + kxField(i, 'decimals', 'Token decimals', c.decimals || 18, ' type="number" min="0" max="36"') + '</div>' : '') +
      (c.wallet === 'solana' ? '<div class="grid-3">' + kxField(i, 'mint', 'Token mint (empty: SOL itself)', c.mint) + '</div>' : '') +
      (/^https:/.test(c.icon || '') ? '<div class="grid-3">' + kxField(i, 'iconUrl', 'Icon address', c.icon, ' placeholder="https://…/coin.svg"') + '</div>' : '') +
      (kx.payout === 'wallet' ? '<div class="grid-3">' + (keys && keys.length ? kxSelect(i, 'payout_key', 'Your wallet (withdrawal key)', c.payout_key, [['', 'Choose…']].concat(keys.map(function (k) { return [k.key, k.key + (k.method ? ' · ' + k.method : '') + (k.verified ? '' : ' (not verified)')]; }))) : kxField(i, 'payout_key', 'Your wallet (withdrawal key)', c.payout_key)) +
        '<div class="field"><span>&nbsp;</span><button type="button" class="btn btn-sm" data-kx-keys="' + esc(c.asset) + '">' + esc(App.t('Load my wallets from Kraken')) + '</button></div></div>' : '') +
      '<p class="small muted">' + esc(App.t('Only coins without a tag or memo: a deposit without one is lost. Check the deposit method: it decides the network customers send on.')) + '</p>' +
      '</div></td></tr>';
  }
  function krakenExtra(p) {
    if (!kx) kxInit(p);
    var rows = kx.coins.map(function (c, i) {
      return '<tr data-kx-row="' + i + '"' + (c.enabled === false ? ' class="is-off"' : '') + '><td><input type="checkbox" data-kx="' + i + ':enabled"' + (c.enabled === false ? '' : ' checked') + ' aria-label="' + esc(App.t('Offer')) + '"></td>' +
        '<td><img src="' + esc(kxIcon(c.icon, c.symbol)) + '" alt="" width="28" height="28" class="kx-icon"></td>' +
        '<td><b>' + esc(c.name) + '</b><br><span class="small muted">' + esc(c.symbol) + ' · ' + esc(c.network) + '</span></td>' +
        '<td class="small"><span translate="no">' + esc(c.asset) + ' · ' + esc(kxRoute(c)) + '</span><br><span class="muted">' + esc(c.method || App.t('Built-in choice')) + '</span>' + (kx.payout === 'wallet' ? '<br>' + (c.payout_key ? esc(App.t('To')) + ' “' + esc(c.payout_key) + '”' : chip(App.t('Wallet key missing'), 'warn')) : '') + '</td>' +
        '<td class="nowrap"><button type="button" class="icon-btn" data-kx-move="' + i + ':-1"' + (i ? '' : ' disabled') + ' title="' + esc(App.t('Move up')) + '">' + I('up') + '</button><button type="button" class="icon-btn" data-kx-move="' + i + ':1"' + (i < kx.coins.length - 1 ? '' : ' disabled') + ' title="' + esc(App.t('Move down')) + '">' + I('down') + '</button></td>' +
        '<td class="nowrap"><button type="button" class="btn btn-sm" data-kx-edit="' + i + '">' + esc(App.t(kx.open === i ? 'Close' : 'Edit')) + '</button> <button type="button" class="icon-btn" data-kx-del="' + i + '" title="' + esc(App.t('Remove')) + '">' + I('trash') + '</button></td></tr>' +
        (kx.open === i ? kxEditor(c, i) : '');
    }).join('');
    return '<section class="kx" data-kx-box><h4>' + esc(App.t('Where the money goes')) + '</h4><div class="kx-payouts">' +
      KX_PAYOUTS.map(function (o) { return '<label class="kx-payout"><input type="radio" name="kx-payout" value="' + o[0] + '"' + (kx.payout === o[0] ? ' checked' : '') + '><span><b>' + esc(App.t(o[1])) + '</b><small class="muted">' + esc(App.t(o[2])) + '</small></span></label>'; }).join('') + '</div>' +
      '<h4>' + esc(App.t('Every coin, automatically')) + '</h4>' +
      '<label class="switch field"><input type="checkbox" data-kx-auto="on"' + (kx.auto.on ? ' checked' : '') + '>' + esc(App.t('Also accept every other coin Kraken trades, while its market is good')) + '</label>' +
      '<div class="grid-3 kx-auto"' + (kx.auto.on ? '' : ' hidden') + '>' +
        '<label class="field"><span>' + esc(App.t('Largest spread (%)')) + '</span><input data-kx-auto="max_spread" value="' + esc(kx.auto.max_spread) + '" inputmode="decimal"><small>' + esc(App.t('Between the best buy and sell price.')) + '</small></label>' +
        '<label class="field"><span>' + esc(App.t('Smallest trade per day (€)')) + '</span><input data-kx-auto="min_volume" value="' + esc(kx.auto.min_volume) + '" inputmode="numeric"><small>' + esc(App.t('So the market is busy enough.')) + '</small></label>' +
        '<label class="field"><span>' + esc(App.t('Largest price difference when selling (%)')) + '</span><input data-kx-auto="max_impact" value="' + esc(kx.auto.max_impact) + '" inputmode="decimal"><small>' + esc(App.t('Checked in the order book for every payment.')) + '</small></label>' +
      '</div>' +
      '<h4>' + esc(App.t('Coins')) + '</h4><p class="small muted">' + esc(App.t('Customers choose from the coins that are on, in this order. Each is also a payment method with its own fees and order amounts under Payment methods and fees.')) + '</p>' +
      '<div class="table-wrap"><table class="table kx-coins"><tbody>' + rows + '</tbody></table></div>' +
      kxCatalog() +
      '<div class="row" style="gap:.5rem;flex-wrap:wrap;margin-top:.5rem">' + (kx.cat ? '' : '<button type="button" class="btn btn-sm" data-kx-catalog>' + I('search') + esc(App.t('Add coins from Kraken')) + '</button>') +
      (kx.custom ? '<button type="button" class="btn btn-sm" data-kx-default>' + esc(App.t('Back to the built-in coins')) + '</button>' : '') +
      '<button type="button" class="btn btn-red btn-sm" data-kx-save>' + esc(App.t('Save coins and payout')) + '</button>' + (kx.dirty ? '<span class="small unsaved-note">' + esc(App.t('Not saved yet')) + '</span>' : '') + '</div></section>';
  }
  function kxRead(card) {
    $$('[data-kx]', card).forEach(function (inp) {
      var at = inp.getAttribute('data-kx').split(':'), c = kx.coins[+at[0]], k = at[1];
      if (!c) return;
      if (k === 'enabled') c.enabled = inp.checked;
      else if (k === 'icon') { if (inp.value !== 'url') c.icon = inp.value; else if (!/^https:/.test(c.icon || '')) c.icon = 'https://'; }
      else if (k === 'iconUrl') c.icon = inp.value.trim();
      else if (k === 'pair') { c.pair = inp.value; var lk = kx.lookups[c.asset], hit = lk && lk.pairs && lk.pairs.filter(function (x) { return x.pair === inp.value; })[0]; if (hit) c.via = hit.via || ''; }
      else c[k] = inp.value;
    });
    var po = $('input[name="kx-payout"]:checked', card); if (po) kx.payout = po.value;
    $$('[data-kx-auto]', card).forEach(function (inp) { var k = inp.getAttribute('data-kx-auto'); kx.auto[k] = inp.type === 'checkbox' ? inp.checked : inp.value; });
  }
  function kxRefreshResults(card) { var r = $('[data-kx-results]', card); if (r) r.innerHTML = kxResults(); }
  // returns true when the click was for this section
  function krakenClick(e, card, redraw, s) {
    var box = e.target.closest('[data-kx-box]'); if (!box) return false;
    var b = e.target.closest('button'); if (!b) return true;
    kxRead(card);
    var at;
    if ((at = b.getAttribute('data-kx-edit')) !== null) { kx.open = kx.open === +at ? -1 : +at; redraw(); }
    else if ((at = b.getAttribute('data-kx-del')) !== null) { kx.coins.splice(+at, 1); kx.open = -1; kx.dirty = true; redraw(); }
    else if ((at = b.getAttribute('data-kx-move')) !== null) { var p = at.split(':'), i = +p[0], j = i + +p[1]; if (j >= 0 && j < kx.coins.length) { kx.coins.splice(j, 0, kx.coins.splice(i, 1)[0]); kx.dirty = true; redraw(); } }
    else if (b.hasAttribute('data-kx-catalog')) {
      App.busy(b, App.api('POST', '/shop/payments/kraken/lookup', { catalog: true }).then(function (r) { kx.cat = r.catalog || []; kx.q = ''; kx.pick = null; redraw(); var f = $('[data-kx-q]', card.ownerDocument); if (f) f.focus(); }).catch(App.fail));
    }
    else if (b.hasAttribute('data-kx-cat-close')) { kx.cat = null; kx.pick = null; redraw(); }
    else if ((at = b.getAttribute('data-kx-asset')) !== null) {
      if (kx.pick && kx.pick.asset === at) { kx.pick = null; kxRefreshResults(card); return true; }
      kx.pick = { asset: at, loading: true };
      App.api('POST', '/shop/payments/kraken/lookup', { asset: at }).then(function (r) { kx.pick = r; kxRefreshResults(card); }).catch(function (err) { kx.pick = { asset: at, error: err.message }; kxRefreshResults(card); });
    }
    else if ((at = b.getAttribute('data-kx-take')) !== null) {
      var nc = JSON.parse(JSON.stringify(kx.pick.coins[+at]));
      delete nc.minimum; delete nc.fee;
      var ids = {}; kx.coins.forEach(function (y) { ids[y.id] = true; });
      for (var n = 2; ids[nc.id]; n++) nc.id = nc.id.replace(/_?\d*$/, '') + '_' + n;
      kx.coins.push(nc); kx.dirty = true; redraw();
    }
    else if (b.hasAttribute('data-kx-default')) { App.busy(b, App.api('PUT', '/shop/settings', { provider: { id: 'kraken', coins: 'default' } }).then(function (x) { kx = null; s(x.settings); App.toast('Saved'); }).catch(App.fail)); }
    else if (b.hasAttribute('data-kx-save')) {
      var coins = kx.coins.map(function (c) { var o = {}; for (var k in c) if (k !== 'iconUrl') o[k] = c[k]; if (!o.id && o.symbol) o.id = o.symbol; return o; });
      App.busy(b, App.api('PUT', '/shop/settings', { provider: { id: 'kraken', coins: coins, payout: kx.payout, auto: kx.auto } }).then(function (x) { kx = null; s(x.settings); App.toast('Coins and payout saved'); }).catch(App.fail));
    }
    else if ((at = b.getAttribute('data-kx-lookup')) !== null) {
      var c = kx.coins[+at];
      if (!c.asset) { App.toast(App.t('Fill in Kraken’s asset code first')); return true; }
      App.busy(b, App.api('POST', '/shop/payments/kraken/lookup', { asset: c.asset }).then(function (r) {
        kx.lookups[c.asset] = r;
        if (!c.pair && r.pairs && r.pairs.length) c.pair = r.pairs[0].pair;
        if (r.pairs && r.pairs.length && r.pairs[0].lot_decimals != null && (c.dp === '' || c.dp == null || c.dp === 8)) c.dp = Math.min(8, +r.pairs[0].lot_decimals);
        if (!c.symbol) c.symbol = c.asset; if (!c.name) c.name = c.asset;
        redraw();
      }).catch(function (err) { kx.lookups[c.asset] = { error: err.message }; redraw(); }));
    }
    else if ((at = b.getAttribute('data-kx-keys')) !== null) {
      App.busy(b, App.api('POST', '/shop/payments/kraken/lookup', { withdraw: at }).then(function (r) { kx.keys[at] = r.keys || []; if (r.keysError) App.toast(r.keysError); redraw(); }).catch(App.fail));
    }
    return true;
  }

  // =========================== providers ===========================
  function providers(c, s) {
    kx = null;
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
          (p.id === 'kraken' && p.extra ? krakenExtra(p) : '') +
          '<div class="row pay-actions"><button type="button" class="btn btn-red btn-sm" data-pay-save>' + esc(App.t('Save')) + '</button>' + (p.manual ? '<button type="button" class="btn btn-sm" data-pay-test="test">' + esc(App.t('Check the details')) + '</button>' : '<button type="button" class="btn btn-sm" data-pay-test="test">' + esc(App.t('Test the test details')) + '</button><button type="button" class="btn btn-sm" data-pay-test="live">' + esc(App.t('Test the live details')) + '</button>') + '</div><div class="pay-result small" data-pay-result></div></div></details>';
      }).join('');
    }
    draw(s);
    // Kraken's section: a new payout or wallet type shows its own fields
    $('#ss-providers', c).addEventListener('change', function (e) {
      var card = e.target.closest('[data-pid]'), t = e.target;
      if (!card || !kx || !t.closest('[data-kx-box]') || t.hasAttribute('data-kx-q')) return;
      kxRead(card); kx.dirty = true;
      if (t.name === 'kx-payout' || t.getAttribute('data-kx-auto') === 'on' || /:(wallet|icon)$/.test(t.getAttribute('data-kx') || '')) draw(s);
    });
    // searching Kraken's coins
    $('#ss-providers', c).addEventListener('input', function (e) {
      var t = e.target; if (!kx || !t.hasAttribute('data-kx-q')) return;
      kx.q = t.value; kxRefreshResults(t.closest('[data-pid]'));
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
        App.api('PUT', '/shop/settings', { provider_order: list }).then(function (x) { s = x.settings; draw(s); }).catch(App.fail);
        return;
      }
      if (krakenClick(e, card, function () { draw(s); }, function (ns) { s = ns; draw(s); })) return;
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
