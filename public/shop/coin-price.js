/* Prices in another currency (payments/coin-price.js). Every element with data-cents (a euro price) is shown in the
   visitor's currency:
   - a site with its own currency menu (elements with data-cur, for example pepecoin.be) sets it: euros, dollars or any
     coin of the crypto checkout, remembered as localStorage "hw-currency" and announced with a "hw:currency" event;
     the shop's prices follow, with the euro price beside them;
   - elsewhere a small switch lists the prices in the shop's coin (Shop → Payments → Kraken → "Also show prices in").
   In euros the worth in that coin stands beside the price. Also for prices the cart and checkout write later (watched
   with a MutationObserver). */
(function () {
  'use strict';
  var me = document.currentScript || document.querySelector('script[data-coin]');
  if (!me) return;
  var SYM = me.getAttribute('data-coin'), KEY = 'hw-price-coin', SITE_KEY = 'hw-currency';
  var lang = document.documentElement.lang || 'nl';
  var rate = 0, rates = null, busy = false;
  var site = !!document.querySelector('[data-cur]');
  var code = 'EUR';
  try { code = site ? (localStorage.getItem(SITE_KEY) || 'EUR') : (localStorage.getItem(KEY) === SYM ? SYM : 'EUR'); } catch (e) { /* no storage: euros */ }

  function euro(c) { return new Intl.NumberFormat(lang, { style: 'currency', currency: 'EUR' }).format(c / 100); }
  function amount(n, unit) {
    var f = n >= 100 ? { maximumFractionDigits: 0 } : n >= 1 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 };
    return new Intl.NumberFormat(lang, f).format(n) + ' ' + unit;
  }
  // a euro price (cents) in a currency; null when its rate is not known
  function inCode(c, k) {
    if (k === 'EUR') return euro(c);
    if (k === 'USD') return rates && rates.eur_usd > 0 ? new Intl.NumberFormat(lang, { style: 'currency', currency: 'USD' }).format((c / 100) * rates.eur_usd) : null;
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
      var alt = el.nextElementSibling && el.nextElementSibling.hasAttribute('data-coin-alt') ? el.nextElementSibling : null;
      if (!alt) { alt = document.createElement('small'); alt.className = 'coin-alt'; alt.setAttribute('data-coin-alt', ''); el.parentNode.insertBefore(alt, el.nextSibling); }
      var shown = inCode(c, code);
      // the euro text the page wrote is kept, so a later rewrite by the cart is noticed
      if (el.getAttribute('data-eur-text') !== el.textContent && el.textContent !== shown) el.setAttribute('data-eur-text', el.textContent);
      var eurText = el.getAttribute('data-eur-text') || euro(c);
      // only what changed is written: every write would wake the observer again
      if (code !== 'EUR' && shown) { set(el, shown); set(alt, eurText); }
      else { set(el, eurText); var k = rate ? inCode(c, SYM) : null; set(alt, k ? '≈ ' + k : ''); }
      if (!alt.title) alt.title = me.getAttribute('data-note') || '';
    }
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

  function json(url) { return fetch(url, { headers: { Accept: 'application/json' } }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  function start() {
    if (!document.querySelector('[data-cents]') && !document.querySelector('[data-checkout-app]')) return;
    Promise.all([json('/shop-api/coin-price'), site ? json('/shop-api/coin-rates') : null]).then(function (r) {
      var one = r[0], all = r[1];
      if (one && one.eur > 0) rate = one.eur;
      if (all && all.coins) { rates = { eur_usd: all.eur_usd, coins: {} }; all.coins.forEach(function (x) { if (x.eur > 0) rates.coins[x.symbol] = x.eur; }); }
      if (!rate && !rates) return;
      var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/shop-assets/coin-price.css'; document.head.appendChild(css);
      if (!site && rate) toggle();
      paint();
      addEventListener('hw:currency', function (e) { code = (e.detail && e.detail.code) || 'EUR'; paint(); });
      var t = null;
      new MutationObserver(function () { if (busy) return; clearTimeout(t); t = setTimeout(paint, 30); }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
