/* Prices in another currency (payments/coin-price.js). Every element with data-cents (a euro price) is shown in the
   visitor's currency:
   - a site with its own currency menu (elements with data-cur, for example pepecoin.be) sets it: euros, dollars or any
     coin of the crypto checkout, remembered as localStorage "hw-currency" and announced with a "hw:currency" event;
     the shop's prices follow, with the euro price beside them;
   - elsewhere a small switch lists the prices in the shop's coin (Shop → Payments → Kraken → "Also show prices in"),
     or, with "*" there, a currency menu (bottom right) with euros, dollars and every coin, their logos and a search.
   In euros the worth in that coin stands beside the price, except on a site with its own currency menu: there a
   price is in the chosen currency only. Also for prices the cart and checkout write later (watched with a
   MutationObserver). */
(function () {
  'use strict';
  var me = document.currentScript || document.querySelector('script[data-coin]');
  if (!me) return;
  var SYM = me.getAttribute('data-coin'), KEY = 'hw-price-coin', SITE_KEY = 'hw-currency';
  var lang = document.documentElement.lang || 'nl';
  var rate = 0, rates = null, busy = false;
  var site = !!document.querySelector('[data-cur]'), MENU = SYM === '*';
  var code = 'EUR';
  // a site with its own currency menu: the visitor's choice, else the shop's coin (pepecoin.be: PEP; 10 Dec 2026)
  var first = site && SYM && SYM !== '*' ? SYM : 'EUR';
  try { code = site || MENU ? (localStorage.getItem(SITE_KEY) || first) : (localStorage.getItem(KEY) === SYM ? SYM : 'EUR'); } catch (e) { code = first; }

  function euro(c) { return new Intl.NumberFormat(lang, { style: 'currency', currency: 'EUR' }).format(c / 100); }
  function amount(n, unit) {
    var f = n >= 100 ? { maximumFractionDigits: 0 } : n >= 1 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 };
    return new Intl.NumberFormat(lang, f).format(n) + ' ' + unit;
  }
  // a euro price (cents) in a currency; null when its rate is not known
  function inCode(c, k) {
    if (k === 'EUR') return euro(c);
    if (k === 'USD' && rates && rates.eur_usd > 0) return new Intl.NumberFormat(lang, { style: 'currency', currency: 'USD' }).format((c / 100) * rates.eur_usd);
    // any other currency at the ECB's rate (pounds, yen, francs …; 10 Dec 2026)
    if (rates && rates.fiat && rates.fiat[k] > 0) { try { return new Intl.NumberFormat(lang, { style: 'currency', currency: k }).format((c / 100) * rates.fiat[k]); } catch (e) { return null; } }
    if (k === 'USD') return null;
    var r = k === SYM && rate ? rate : rates && rates.coins[k];
    return r > 0 ? amount(c / 100 / r, k) : null;
  }
  function set(node, text) { if (node.textContent !== text) node.textContent = text; }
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
      var shown = inCode(c, code);
      // data-fixed="PEP:541936.28": in that coin, exactly this amount (a crypto payment's own price, 10 Dec 2026)
      var fixed = (el.getAttribute('data-fixed') || '').split(':');
      if (fixed.length === 2 && fixed[0] === code && isFinite(+fixed[1]) && fixed[1] !== '') shown = amount(+fixed[1], code);
      // the euro text the page wrote is kept, so a later rewrite by the cart is noticed: any text that is not the one
      // painted here last. (Comparing with the price in the current currency took a dollar price painted before for
      // the euro text, so after switching back to euros the shop showed dollars; 10 Dec 2026.)
      if (el.textContent !== el.getAttribute('data-painted')) el.setAttribute('data-eur-text', el.textContent);
      var eurText = el.getAttribute('data-eur-text') || euro(c);
      // only what changed is written: every write would wake the observer again
      // another currency chosen: only that currency, the euro price hidden (10 Dec 2026)
      // a site with its own currency menu shows the chosen currency only, euros too (no "≈ … PEP" beside them)
      if (code !== 'EUR' && shown) { set(el, shown); if (alt) { set(alt, ''); alt.hidden = true; } }
      else { set(el, eurText); var k = rate && !MENU && !site ? inCode(c, SYM) : null; if (alt) { set(alt, k ? '≈ ' + k : ''); alt.hidden = !k; } }
      el.setAttribute('data-painted', el.textContent);
      if (alt && !alt.title) alt.title = me.getAttribute('data-note') || '';
    }
    // data-hide-in="PEP": hidden while that currency is chosen (the euro price beside the amount to send in PEP)
    var hide = document.querySelectorAll('[data-hide-in]');
    for (var j = 0; j < hide.length; j++) { var off = hide[j].getAttribute('data-hide-in') === code; if (hide[j].hidden !== off) hide[j].hidden = off; }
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

  // the currency menu ("*"): euros, dollars and every coin, with logos and a search; the choice is the site's
  function menu(coins) {
    var lbl = me.getAttribute('data-label-menu') || 'Currency', srch = me.getAttribute('data-label-search') || 'Search';
    var items = [{ code: 'EUR', name: 'Euro', sign: '€' }].concat(rates && rates.eur_usd > 0 ? [{ code: 'USD', name: 'US dollar', sign: '$' }] : [], coins.map(function (x) { return { code: x.symbol, name: x.name, icon: x.icon }; }));
    var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); };
    var ico = function (it, n) { return it.icon ? '<img src="' + esc(it.icon) + '" alt="" width="' + n + '" height="' + n + '">' : '<span class="conv-fiat" aria-hidden="true">' + esc(it.sign) + '</span>'; };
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

  function json(url) { return fetch(url, { headers: { Accept: 'application/json' } }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  function start() {
    if (!document.querySelector('[data-cents]') && !document.querySelector('[data-checkout-app]')) return;
    Promise.all([MENU ? null : json('/shop-api/coin-price'), site || MENU ? json('/shop-api/coin-rates') : null]).then(function (r) {
      var one = r[0], all = r[1];
      if (one && one.eur > 0) rate = one.eur;
      if (all && all.coins) { rates = { eur_usd: all.eur_usd, coins: {}, fiat: all.fiat || null }; all.coins.forEach(function (x) { if (x.eur > 0) rates.coins[x.symbol] = x.eur; }); }
      if (!rate && !rates) return;
      var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = me.getAttribute('data-css') || '/shop-assets/coin-price.css'; document.head.appendChild(css);
      if (!site && rate) toggle();
      if (!site && MENU && rates && all) menu(all.coins);
      paint();
      addEventListener('hw:currency', function (e) { code = (e.detail && e.detail.code) || 'EUR'; paint(); });
      var t = null;
      new MutationObserver(function () { if (busy) return; clearTimeout(t); t = setTimeout(paint, 30); }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
