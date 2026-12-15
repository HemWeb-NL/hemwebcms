/* Prices in another currency (payments/coin-price.js, payments/fx-rates.js). Every element with data-cents (a price in
   the shop's currency) is shown in the visitor's currency:
   - "Prices in other currencies" (Shop settings, data-display on this script): a currency picker in every
     [data-currency-picker] place (the theme's header, the product page, the checkout), or at the bottom right where a
     page has none, with the shop's currency, the chosen fiat currencies (the ECB's rates) and, when switched on, the
     coins of the crypto checkout. Prices are then marked approximate ("≈ £ 19.80"); the checkout says what is paid in
     the shop's currency ([data-pay-base]); the pay button stays in the shop's currency;
   - a site with its own currency menu (elements with data-cur, for example pepecoin.be) sets it: euros, dollars or any
     coin of the crypto checkout, remembered as localStorage "hw-currency" and announced with a "hw:currency" event;
     the shop's prices follow, with the euro price beside them;
   - elsewhere a small switch lists the prices in the shop's coin (Shop → Payments → Kraken → "Also show prices in"),
     or, with "*" there, a currency menu (bottom right) with euros, dollars and every coin, their logos and a search.
   In euros the worth in that coin stands beside the price, except on a site with its own currency menu: there a
   price is in the chosen currency only. Also for prices the cart and checkout write later (watched with a
   MutationObserver). The visitor's choice is kept as localStorage "hw-currency" (the same key the site menus and the
   checkout's coin use).
   Live (15 Dec 2026): while the page is visible the rates are fetched again every minute (data-live="<seconds>", 0: off)
   and the prices painted again (a changed price flashes briefly); a site with a live price of its own (pepecoin.be's PEP
   over its WebSocket) pushes it with
     dispatchEvent(new CustomEvent('hw:rate', { cancelable: true, detail: { code: 'PEP', eurPerUnit: 0.00031,
       usdPerUnit: 0.00034, source: 'pepecoin.be', at: Date.now() } }))
   (eurPerUnit: euros for one unit; or only usdPerUnit, through the euro/dollar rate). When this script paints prices in
   that currency it takes the rate, paints, and calls preventDefault(): the site then leaves the prices to the shop. A
   pushed rate wins over the fetched one for two minutes. Once it listens the script dispatches 'hw:rate-ready', so a site
   that sent its rate before (this script is loaded deferred) can send it again. window.HWPrices: { refresh(), setRate(code, eurPerUnit),
   rates() }.
   The arithmetic at the top is also loaded by the tests (module.exports). */
(function () {
  'use strict';

  // ---------------------------------------------------------------- the arithmetic
  // rates: { fiat: { USD: 1.08, GBP: 0.85, … } (units for one euro, the ECB's), coins: { BTC: 85000, … } (euros for one
  // coin), eur_usd (dollars for one euro, the exchange's) }
  function toEur(amount, base, rates) {
    if (base === 'EUR') return amount;
    var f = rates && rates.fiat && rates.fiat[base];
    return f > 0 ? amount / f : null;
  }
  // a price in cents of the shop's currency (base) in another currency (code), through the euro: any cross (GBP → JPY)
  function convert(cents, base, code, rates) {
    if (!isFinite(cents)) return null;
    if (code === base) return cents / 100;
    var eur = toEur(cents / 100, base, rates);
    if (eur === null) return null;
    if (code === 'EUR') return eur;
    if (rates && rates.fiat && rates.fiat[code] > 0) return eur * rates.fiat[code];
    if (code === 'USD' && rates && rates.eur_usd > 0) return eur * rates.eur_usd;
    if (rates && rates.coins && rates.coins[code] > 0) return eur / rates.coins[code];
    return null;
  }
  function isFiat(code, rates) { return code === 'EUR' || !!(rates && rates.fiat && rates.fiat[code] > 0) || (code === 'USD' && !!(rates && rates.eur_usd > 0)); }
  // a coin amount, readable: 378.000 PEP, 1,42 LTC, 0,0001234 BTC
  function coinAmount(n, unit, lang) {
    var f = n >= 100 ? { maximumFractionDigits: 0 } : n >= 1 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 };
    return new Intl.NumberFormat(lang, f).format(n) + ' ' + unit;
  }
  // an amount in a currency: fiat with that currency's own decimals (yen and won none, the others two), coins readable
  function format(n, code, lang, fiat) {
    if (n === null || !isFinite(n)) return null;
    if (!fiat) return coinAmount(n, code, lang);
    try { return new Intl.NumberFormat(lang, { style: 'currency', currency: code }).format(n); } catch (e) { return null; }
  }
  var MATH = { toEur: toEur, convert: convert, isFiat: isFiat, coinAmount: coinAmount, format: format };
  if (typeof module === 'object' && module.exports && typeof document === 'undefined') { module.exports = MATH; return; }

  // ---------------------------------------------------------------- the page
  var me = document.currentScript || document.querySelector('script[data-coin]');
  if (!me) return;
  var SYM = me.getAttribute('data-coin') || '', KEY = 'hw-price-coin', SITE_KEY = 'hw-currency';
  var DISP = null;
  try { DISP = me.hasAttribute('data-display') ? JSON.parse(me.getAttribute('data-display')) : null; } catch (e) { DISP = null; }
  var BASE = (DISP && DISP.base) || 'EUR', DL = (DISP && DISP.L) || {};
  var lang = document.documentElement.lang || 'nl';
  var rate = 0, rates = null, busy = false, started = false, tick = false;
  var site = !!document.querySelector('[data-cur]'), MENU = SYM === '*';
  var code = BASE;
  // a site with its own currency menu: the visitor's choice, else the shop's coin (pepecoin.be: PEP; 10 Dec 2026)
  var first = site && SYM && SYM !== '*' ? SYM : BASE;
  try { code = DISP || site || MENU ? (localStorage.getItem(SITE_KEY) || first) : (localStorage.getItem(KEY) === SYM ? SYM : BASE); } catch (e) { code = first; }

  function baseText(c) { return new Intl.NumberFormat(lang, { style: 'currency', currency: BASE }).format(c / 100); }
  function amount(n, unit) { return coinAmount(n, unit, lang); }
  // a price (cents in the shop's currency) in a currency; null when its rate is not known
  function inCode(c, k) {
    if (k === BASE) return baseText(c);
    var r = { fiat: rates && rates.fiat, eur_usd: rates && rates.eur_usd, coins: {} };
    if (rates && rates.coins) for (var x in rates.coins) r.coins[x] = rates.coins[x];
    if (k === SYM && rate) r.coins[k] = rate;
    // the older menus: the dollar at the exchange's rate first (as before)
    if (!DISP && k === 'USD' && r.eur_usd > 0 && BASE === 'EUR') return format((c / 100) * r.eur_usd, 'USD', lang, true);
    return format(convert(c, BASE, k, r), k, lang, isFiat(k, r));
  }
  function set(node, text) {
    if (node.textContent === text) return;
    node.textContent = text;
    // a new rate: the price flashes once (not when the visitor switches currency)
    if (tick && node.classList) { node.classList.remove('price-tick'); void node.offsetWidth; node.classList.add('price-tick'); setTimeout(function () { node.classList.remove('price-tick'); }, 1000); }
  }
  function centsOf(el) { var v = parseInt(el.getAttribute('data-cents'), 10); return isFinite(v) ? v : null; }

  function paint() {
    busy = true;
    var els = document.querySelectorAll('[data-cents]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i], c = centsOf(el);
      if (c === null) continue;
      // data-coin-inline: a price inside a sentence or a button: only the price itself, no second line (10 Dec 2026)
      var inline = el.hasAttribute('data-coin-inline');
      var alt = !inline && el.nextElementSibling && el.nextElementSibling.hasAttribute('data-coin-alt') ? el.nextElementSibling : null;
      if (!alt && !inline) { alt = document.createElement('small'); alt.className = 'coin-alt'; alt.setAttribute('data-coin-alt', ''); el.parentNode.insertBefore(alt, el.nextSibling); }
      // prices in other currencies: the pay button says what is paid, in the shop's currency
      var keep = DISP && el.closest && el.closest('[data-pay]');
      var k = keep ? BASE : code;
      var shown = k !== BASE ? inCode(c, k) : null;
      // data-fixed="PEP:541936.28": in that coin, exactly this amount (a crypto payment's own price, 10 Dec 2026)
      var fixed = (el.getAttribute('data-fixed') || '').split(':'), exact = false;
      if (fixed.length === 2 && fixed[0] === k && isFinite(+fixed[1]) && fixed[1] !== '') { shown = amount(+fixed[1], k); exact = true; }
      // the text the page wrote is kept, so a later rewrite by the cart is noticed: any text that is not the one
      // painted here last. (Comparing with the price in the current currency took a dollar price painted before for
      // the euro text, so after switching back to euros the shop showed dollars; 10 Dec 2026.)
      if (el.textContent !== el.getAttribute('data-painted')) el.setAttribute('data-eur-text', el.textContent);
      var eurText = el.getAttribute('data-eur-text') || baseText(c);
      // only what changed is written: every write would wake the observer again
      // another currency chosen: only that currency, the price in the shop's currency hidden (10 Dec 2026); with
      // "Prices in other currencies" marked approximate, the real price in its title
      if (k !== BASE && shown) {
        set(el, DISP && !exact ? '≈ ' + shown : shown);
        if (DISP && (!el.title || el.hasAttribute('data-cur-title'))) { el.title = (DL.approx || '{}').replace('{}', eurText); el.setAttribute('data-cur-title', ''); }
        if (alt) { set(alt, ''); alt.hidden = true; }
      } else {
        set(el, eurText);
        if (el.hasAttribute('data-cur-title')) { el.removeAttribute('title'); el.removeAttribute('data-cur-title'); }
        // a site with its own currency menu shows the chosen currency only, euros too (no "≈ … PEP" beside them)
        var w = rate && !MENU && !site && SYM && !keep ? inCode(c, SYM) : null;
        if (alt) { set(alt, w ? '≈ ' + w : ''); alt.hidden = !w; }
      }
      el.setAttribute('data-painted', el.textContent);
      if (alt && !alt.title) alt.title = me.getAttribute('data-note') || '';
    }
    // data-hide-in="PEP": hidden while that currency is chosen (the euro price beside the amount to send in PEP)
    var hide = document.querySelectorAll('[data-hide-in]');
    for (var j = 0; j < hide.length; j++) { var off = hide[j].getAttribute('data-hide-in') === code; if (hide[j].hidden !== off) hide[j].hidden = off; }
    // what is paid, in the shop's currency (the checkout), while prices are shown in another one
    var pb = document.querySelectorAll('[data-pay-base]');
    for (var m = 0; m < pb.length; m++) { var o = !(DISP && code !== BASE); if (pb[m].hidden !== o) pb[m].hidden = o; }
    busy = false;
  }

  // the switch (sites without a currency menu of their own)
  function toggle() {
    var bar = document.createElement('div');
    bar.className = 'coin-switch';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', me.getAttribute('data-label-coin') || SYM);
    bar.innerHTML = '<button type="button" data-m="EUR">€</button><button type="button" data-m="' + SYM + '"><img src="' + (me.getAttribute('data-icon') || '') + '" alt="" width="16" height="16">' + SYM + '</button>';
    var img = bar.querySelector('img');
    img.onerror = function () { img.remove(); };
    function mark() {
      var b = bar.querySelectorAll('button');
      for (var i = 0; i < b.length; i++) {
        b[i].setAttribute('aria-pressed', b[i].getAttribute('data-m') === code ? 'true' : 'false');
        b[i].title = b[i].getAttribute('data-m') === 'EUR' ? me.getAttribute('data-label-eur') : me.getAttribute('data-label-coin');
      }
    }
    bar.addEventListener('click', function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      code = b.getAttribute('data-m');
      try { if (code !== 'EUR') localStorage.setItem(KEY, SYM); else localStorage.removeItem(KEY); } catch (e) { /* not remembered */ }
      mark(); paint();
    });
    mark();
    document.body.appendChild(bar);
  }

  var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); };
  var ico = function (it, n) { return it.icon ? '<img src="' + esc(it.icon) + '" alt="" width="' + n + '" height="' + n + '">' : '<span class="conv-fiat" aria-hidden="true">' + esc(it.sign) + '</span>'; };

  // the currency menu ("*"): euros, dollars and every coin, with logos and a search; the choice is the site's
  function menu(coins) {
    var lbl = me.getAttribute('data-label-menu') || 'Currency', srch = me.getAttribute('data-label-search') || 'Search';
    var items = [{ code: 'EUR', name: 'Euro', sign: '€' }].concat(rates && rates.eur_usd > 0 ? [{ code: 'USD', name: 'US dollar', sign: '$' }] : [], coins.map(function (x) { return { code: x.symbol, name: x.name, icon: x.icon }; }));
    var box = document.createElement('div');
    box.className = 'coin-menu';
    box.innerHTML = '<button type="button" aria-haspopup="listbox" aria-expanded="false" aria-label="' + esc(lbl) + '"></button><div class="conv-pop" hidden>' +
      (items.length > 8 ? '<input type="search" class="conv-search" placeholder="' + esc(srch) + '" aria-label="' + esc(srch) + '" autocomplete="off">' : '') +
      '<ul class="conv-list" role="listbox" aria-label="' + esc(lbl) + '">' + items.map(function (it) { return '<li role="option" tabindex="-1" data-code="' + esc(it.code) + '" data-name="' + esc((it.code + ' ' + it.name).toLowerCase()) + '">' + ico(it, 20) + '<b>' + esc(it.code) + '</b><small>' + esc(it.name) + '</small></li>'; }).join('') + '</ul></div>';
    var btn = box.querySelector('button'), pop = box.querySelector('.conv-pop'), list = box.querySelector('.conv-list'), search = box.querySelector('.conv-search');
    function show() {
      var it = items.filter(function (x) { return x.code === code; })[0] || items[0];
      btn.innerHTML = ico(it, 16) + esc(it.code);
      Array.prototype.forEach.call(list.children, function (li) { li.setAttribute('aria-selected', li.getAttribute('data-code') === code ? 'true' : 'false'); });
    }
    function open(on) { pop.hidden = !on; btn.setAttribute('aria-expanded', on ? 'true' : 'false'); if (on) { if (search) { search.value = ''; filter(); search.focus(); } else if (list.firstChild) list.firstChild.focus(); } }
    function filter() { var q = search.value.trim().toLowerCase(); Array.prototype.forEach.call(list.children, function (li) { li.hidden = !!q && li.getAttribute('data-name').indexOf(q) < 0; }); }
    function choose(c) {
      code = c;
      try { localStorage.setItem(SITE_KEY, c); } catch (e) { /* not remembered */ }
      try { dispatchEvent(new CustomEvent('hw:currency', { detail: { code: c } })); } catch (e) { /* old browser */ }
      show(); open(false); btn.focus(); paint();
    }
    btn.addEventListener('click', function () { open(pop.hidden); });
    if (search) search.addEventListener('input', filter);
    list.addEventListener('click', function (e) { var li = e.target.closest('li[data-code]'); if (li) choose(li.getAttribute('data-code')); });
    box.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { open(false); btn.focus(); return; }
      var li = e.target.closest && e.target.closest('li[data-code]');
      var vis = Array.prototype.filter.call(list.children, function (x) { return !x.hidden; }), i = li ? vis.indexOf(li) : -1;
      if (e.key === 'ArrowDown') { e.preventDefault(); (vis[i + 1] || vis[0]).focus(); }
      else if (e.key === 'ArrowUp' && li) { e.preventDefault(); if (i > 0) vis[i - 1].focus(); else if (search) search.focus(); }
      else if ((e.key === 'Enter' || e.key === ' ') && li) { e.preventDefault(); choose(li.getAttribute('data-code')); }
      else if (e.key === 'Enter' && e.target === search && vis[0]) { e.preventDefault(); choose(vis[0].getAttribute('data-code')); }
    });
    document.addEventListener('click', function (e) { if (!pop.hidden && !box.contains(e.target)) open(false); });
    box.querySelectorAll('img').forEach(function (img) { img.addEventListener('error', function () { img.style.visibility = 'hidden'; }); });
    show();
    document.body.appendChild(box);
  }

  // ---------------------------------------------------------------- prices in other currencies: the picker
  // a sign for each currency (a badge in the list; no flag pictures to load)
  var SIGN = { USD: '$', EUR: '€', GBP: '£', JPY: '¥', CHF: 'Fr', CAD: 'C$', AUD: 'A$', NZD: 'NZ$', SEK: 'kr', NOK: 'kr', DKK: 'kr', PLN: 'zł', CZK: 'Kč',
    HUF: 'Ft', CNY: '¥', HKD: 'HK$', SGD: 'S$', INR: '₹', KRW: '₩', MXN: '$', BRL: 'R$', ZAR: 'R', TRY: '₺', ILS: '₪' };
  var names = null;
  try { names = new Intl.DisplayNames([lang], { type: 'currency' }); } catch (e) { names = null; }
  function fiatName(c) { try { return (names && names.of(c)) || c; } catch (e) { return c; } }
  var widgets = [];
  function pickerItems(all) {
    var r = { fiat: rates && rates.fiat, eur_usd: rates && rates.eur_usd, coins: (rates && rates.coins) || {} };
    var out = [{ code: BASE, name: fiatName(BASE), sign: SIGN[BASE] || BASE, group: 'fiat' }];
    (DISP.fiat || []).forEach(function (c) {
      if (c === BASE || out.some(function (x) { return x.code === c; })) return;
      if (convert(100, BASE, c, r) !== null && isFiat(c, r)) out.push({ code: c, name: fiatName(c), sign: SIGN[c] || c, group: 'fiat' });
    });
    var coins = DISP.crypto && all && all.coins ? all.coins.slice() : [];
    if (DISP.coin && rate && !coins.some(function (x) { return x.symbol === DISP.coin.symbol; })) coins.unshift({ symbol: DISP.coin.symbol, name: DISP.coin.name, icon: DISP.coin.icon, eur: rate });
    coins.forEach(function (x) { if (x.eur > 0 && !out.some(function (y) { return y.code === x.symbol; })) out.push({ code: x.symbol, name: x.name, icon: x.icon, group: 'crypto' }); });
    return out;
  }
  function picker(host, items, floating) {
    var lbl = DL.menu || 'Currency', srch = DL.search || 'Search';
    var many = items.length > 8, hasCrypto = items.some(function (x) { return x.group === 'crypto'; });
    var uid = 'cur-' + Math.random().toString(36).slice(2, 8);
    var row = function (it) { return '<li role="option" id="' + uid + '-' + esc(it.code) + '" tabindex="-1" data-code="' + esc(it.code) + '" data-name="' + esc((it.code + ' ' + it.name).toLowerCase()) + '">' + ico(it, 20) + '<b>' + esc(it.code) + '</b><small>' + esc(it.name) + '</small></li>'; };
    var group = function (g, title) { var list = items.filter(function (x) { return x.group === g; }); return list.length ? (hasCrypto ? '<li role="presentation" class="cur-group" aria-hidden="true">' + esc(title) + '</li>' : '') + list.map(row).join('') : ''; };
    host.innerHTML = '<button type="button" class="cur-btn" aria-haspopup="listbox" aria-expanded="false" aria-controls="' + uid + '-pop"></button>' +
      '<div class="conv-pop cur-pop" id="' + uid + '-pop" hidden>' +
      (many ? '<input type="search" class="conv-search" placeholder="' + esc(srch) + '" aria-label="' + esc(srch) + '" autocomplete="off">' : '') +
      '<ul class="conv-list" role="listbox" aria-label="' + esc(lbl) + '">' + group('fiat', DL.fiat || '') + group('crypto', DL.crypto || '') + '</ul>' +
      '<p class="cur-none" hidden>' + esc(DL.none || '') + '</p>' + (DL.note ? '<p class="cur-note">' + esc(DL.note) + '</p>' : '') + '</div>';
    host.hidden = false;
    host.classList.add('is-ready');
    if (floating) host.classList.add('coin-menu', 'cur-float');
    var btn = host.querySelector('.cur-btn'), pop = host.querySelector('.cur-pop'), list = host.querySelector('.conv-list'), search = host.querySelector('.conv-search');
    var opts = function () { return Array.prototype.filter.call(list.querySelectorAll('li[data-code]'), function (x) { return !x.hidden; }); };
    function show() {
      var it = items.filter(function (x) { return x.code === code; })[0] || items[0];
      btn.innerHTML = ico(it, 16) + '<span>' + esc(it.code) + '</span><svg class="cur-chev" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      btn.setAttribute('aria-label', lbl + ': ' + it.code + ' (' + it.name + ')');
      btn.title = (DL.current || '{}').replace('{}', it.name);
      Array.prototype.forEach.call(list.querySelectorAll('li[data-code]'), function (li) { li.setAttribute('aria-selected', li.getAttribute('data-code') === code ? 'true' : 'false'); });
    }
    function open(on) {
      pop.hidden = !on; btn.setAttribute('aria-expanded', on ? 'true' : 'false');
      host.classList.toggle('is-open', on);
      if (on) {
        if (search) { search.value = ''; filter(); search.focus(); }
        else { var sel = list.querySelector('[aria-selected="true"]') || opts()[0]; if (sel) sel.focus(); }
      }
    }
    function filter() {
      var q = search.value.trim().toLowerCase(), n = 0;
      Array.prototype.forEach.call(list.querySelectorAll('li[data-code]'), function (li) { var on = !q || li.getAttribute('data-name').indexOf(q) >= 0; li.hidden = !on; if (on) n++; });
      Array.prototype.forEach.call(list.querySelectorAll('.cur-group'), function (g) { g.hidden = !!q; });
      host.querySelector('.cur-none').hidden = n > 0;
    }
    function choose(c) { open(false); btn.focus(); setCode(c); }
    btn.addEventListener('click', function () { open(pop.hidden); });
    btn.addEventListener('keydown', function (e) { if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && pop.hidden) { e.preventDefault(); open(true); } });
    if (search) search.addEventListener('input', filter);
    list.addEventListener('click', function (e) { var li = e.target.closest('li[data-code]'); if (li) choose(li.getAttribute('data-code')); });
    host.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); open(false); btn.focus(); return; }
      if (e.key === 'Tab' && !pop.hidden && !e.shiftKey && e.target !== search) { open(false); return; }
      var li = e.target.closest && e.target.closest('li[data-code]');
      var vis = opts(), i = li ? vis.indexOf(li) : -1;
      if (e.key === 'ArrowDown' && (li || e.target === search)) { e.preventDefault(); (vis[i + 1] || vis[0] || btn).focus(); }
      else if (e.key === 'ArrowUp' && li) { e.preventDefault(); if (i > 0) vis[i - 1].focus(); else if (search) search.focus(); }
      else if (e.key === 'Home' && li) { e.preventDefault(); vis[0].focus(); }
      else if (e.key === 'End' && li) { e.preventDefault(); vis[vis.length - 1].focus(); }
      else if ((e.key === 'Enter' || e.key === ' ') && li) { e.preventDefault(); choose(li.getAttribute('data-code')); }
      else if (e.key === 'Enter' && e.target === search && vis[0]) { e.preventDefault(); choose(vis[0].getAttribute('data-code')); }
    });
    document.addEventListener('click', function (e) { if (!pop.hidden && !host.contains(e.target)) open(false); });
    // a logo that does not load: the site's own copy (/coin-icons/…), else the coin's symbol in a badge; kept for the item
    function logos(root) {
      Array.prototype.forEach.call(root.querySelectorAll('img'), function (img) {
        var li = img.closest('[data-code]'), c = li ? li.getAttribute('data-code') : null;
        var it = items.filter(function (x) { return x.code === (c || code); })[0];
        var fail = function () {
          var m = /\/coin-icons\/([a-z0-9]+)$/.exec(img.src);
          if (m && img.src.indexOf(location.origin) !== 0) { img.src = '/coin-icons/' + m[1]; if (it) it.icon = img.src; return; }
          if (it) { it.icon = ''; it.sign = it.code.slice(0, 3); }
          var b = document.createElement('span'); b.className = 'conv-fiat'; b.setAttribute('aria-hidden', 'true'); b.textContent = it ? it.sign : '';
          if (img.parentNode) img.parentNode.replaceChild(b, img);
        };
        img.addEventListener('error', fail);
        if (img.complete && !img.naturalWidth && img.src) fail();
      });
    }
    var shown = show;
    show = function () { shown(); logos(btn); };
    logos(list);
    show();
    widgets.push(show);
  }
  // the visitor's choice: kept, told to the page (the checkout picks the same coin), every price painted again
  function setCode(c) {
    code = c;
    try { if (c === BASE) localStorage.removeItem(SITE_KEY); else localStorage.setItem(SITE_KEY, c); } catch (e) { /* not remembered */ }
    try { dispatchEvent(new CustomEvent('hw:currency', { detail: { code: c, from: 'picker' } })); } catch (e) { /* old browser */ }
    widgets.forEach(function (w) { w(); });
    paint();
  }
  function pickers(all) {
    var items = pickerItems(all);
    if (items.length < 2) return;
    if (!items.some(function (x) { return x.code === code; })) code = BASE;
    var hosts = document.querySelectorAll('[data-currency-picker]');
    if (hosts.length) { for (var i = 0; i < hosts.length; i++) picker(hosts[i], items, false); }
    else { var box = document.createElement('div'); box.className = 'cur-pick'; document.body.appendChild(box); picker(box, items, true); }
  }

  function json(url, fresh) { return fetch(url, { headers: { Accept: 'application/json' }, cache: fresh ? 'no-cache' : 'default' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }

  // ---------------------------------------------------------------- live rates (15 Dec 2026)
  var LIVE = {}, LIVE_KEEP = 120e3;   // code → { eur, at }: rates a site pushed (hw:rate), preferred for two minutes
  var fresh = function (c) { return LIVE[c] && Date.now() - LIVE[c].seen < LIVE_KEEP; };
  // does this script paint prices in that currency? (the shop's coin, a currency menu, the coins of the picker)
  function handles(c) { return c === SYM || site || MENU || !!(rates && rates.coins && rates.coins[c] > 0) || !!(DISP && DISP.coin && DISP.coin.symbol === c); }
  function useLive() {
    for (var c in LIVE) {
      if (!fresh(c)) continue;
      var eur = LIVE[c].eur;
      if (c === SYM) rate = eur;
      if (rates) {
        if (rates.fiat && rates.fiat[c] > 0) rates.fiat[c] = 1 / eur;
        else if (c === 'USD' && !(rates.fiat && rates.fiat.USD)) rates.eur_usd = 1 / eur;
        else { rates.coins = rates.coins || {}; rates.coins[c] = eur; }
      } else if (c !== SYM && (site || MENU)) rates = { eur_usd: null, coins: {}, fiat: null }, rates.coins[c] = eur;
    }
  }
  function setRate(c, eur, info) {
    c = String(c || '').toUpperCase();
    if (!/^[A-Z0-9]{2,10}$/.test(c) || c === BASE || !(eur > 0) || !isFinite(eur)) return false;
    if (!handles(c)) return false;
    LIVE[c] = { eur: eur, at: (info && +info.at) || Date.now(), seen: Date.now(), source: (info && info.source) || '' };
    useLive();
    if (started) { tick = true; paint(); tick = false; }
    else if (waiting && (rate || rates)) boot(lastAll);
    return true;
  }
  addEventListener('hw:rate', function (e) {
    var d = (e && e.detail) || {};
    var eur = +d.eurPerUnit;
    var usdRate = rates && rates.eur_usd > 0 ? rates.eur_usd : rates && rates.fiat && rates.fiat.USD > 0 ? rates.fiat.USD : 0;
    if (!(eur > 0) && +d.usdPerUnit > 0 && usdRate) eur = +d.usdPerUnit / usdRate;
    // the shop paints these prices now: the site leaves them (and its own bridge amounts) to it
    if (setRate(d.code, eur, d) && e.cancelable) e.preventDefault();
  });
  // a site that sent its rate before this script was there (it loads deferred) hears it is listening now and sends it again
  try { dispatchEvent(new CustomEvent('hw:rate-ready', { detail: { base: BASE, coin: SYM || null } })); } catch (e) { /* old browser */ }
  // the rates again, every minute while the page is visible (the server keeps them a minute too)
  var POLL = Math.max(0, +(me.getAttribute('data-live') || 60)) * 1000, pollT = null, lastPoll = Date.now();
  function refresh() {
    lastPoll = Date.now();
    var one = SYM && SYM !== '*' && !MENU;
    return Promise.all([one ? json('/shop-api/coin-price', true) : null, DISP || site || MENU ? json('/shop-api/coin-rates', true) : null]).then(function (r) {
      var o = r[0], all = r[1];
      if (o && o.eur > 0 && !fresh(SYM)) rate = o.eur;
      if (all && (all.coins || all.fiat)) {
        var keep = rates;
        rates = { eur_usd: all.eur_usd, coins: {}, fiat: all.fiat || (keep && keep.fiat) || null };
        (all.coins || []).forEach(function (x) { if (x.eur > 0) rates.coins[x.symbol] = x.eur; });
      }
      useLive();
      if (all) lastAll = all;
      if (started) { tick = true; paint(); tick = false; }
      else if (waiting && (rate || rates)) boot(lastAll);
      return { rate: rate, rates: rates };
    });
  }
  function schedule() {
    clearTimeout(pollT);
    if (!POLL || document.visibilityState === 'hidden') return;
    pollT = setTimeout(function () { refresh().then(schedule, schedule); }, Math.max(1000, POLL - (Date.now() - lastPoll)));
  }
  document.addEventListener('visibilitychange', function () {
    if (!started) return;
    if (document.visibilityState === 'hidden') { clearTimeout(pollT); return; }
    if (POLL && Date.now() - lastPoll >= POLL) refresh().then(schedule, schedule); else schedule();
  });
  window.HWPrices = { refresh: refresh, setRate: function (c, eur) { return setRate(c, +eur, { source: 'api' }); }, rates: function () { return { base: BASE, code: code, rate: rate, rates: rates, live: LIVE }; } };

  function start() {
    // prices in other currencies: the picker is on every page with a place for it (the header), prices or not
    if (!DISP && !document.querySelector('[data-cents]') && !document.querySelector('[data-checkout-app]')) return;
    var one = SYM && SYM !== '*' && !MENU;
    Promise.all([one ? json('/shop-api/coin-price') : null, DISP || site || MENU ? json('/shop-api/coin-rates') : null]).then(function (r) {
      var o = r[0], all = r[1];
      if (o && o.eur > 0) rate = o.eur;
      if (all && (all.coins || all.fiat)) { rates = { eur_usd: all.eur_usd, coins: {}, fiat: all.fiat || null }; (all.coins || []).forEach(function (x) { if (x.eur > 0) rates.coins[x.symbol] = x.eur; }); }
      useLive();   // a rate the site pushed before the shop's came in
      lastAll = all;
      if (!rate && !rates) { waiting = true; schedule(); return; }   // no rate yet: the next poll or a pushed rate starts it
      boot(all);
    });
  }
  // the switch, menu or picker, the first paint and the watchers: once there is a rate
  var waiting = false, lastAll = null;
  function boot(all) {
    if (started) return;
    waiting = false;
    {
      started = true;
      lastPoll = Date.now();
      schedule();
      var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = me.getAttribute('data-css') || '/shop-assets/coin-price.css'; document.head.appendChild(css);
      if (DISP) { if (!site) pickers(all); }
      else {
        if (!site && rate) toggle();
        if (!site && MENU && rates && all) menu(all.coins || []);
      }
      paint();
      addEventListener('hw:currency', function (e) {
        if (e.detail && e.detail.from === 'picker') return;
        code = (e.detail && e.detail.code) || BASE; widgets.forEach(function (w) { w(); }); paint();
      });
      var t = null;
      new MutationObserver(function () { if (busy) return; clearTimeout(t); t = setTimeout(paint, 30); }).observe(document.body, { childList: true, subtree: true, characterData: true });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
