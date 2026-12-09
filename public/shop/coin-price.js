/* Prices also in a coin (payments/coin-price.js): every element with data-cents gets its worth in the coin beside it,
   and a switch lists the prices in the coin instead (remembered in this browser). Also for prices that the cart and
   checkout write later (watched with a MutationObserver). */
(function () {
  'use strict';
  var me = document.currentScript || document.querySelector('script[data-coin]');
  if (!me) return;
  var SYM = me.getAttribute('data-coin'), KEY = 'hw-price-coin';
  var lang = document.documentElement.lang || 'nl';
  var rate = 0, mode = 'eur', busy = false;
  try { if (localStorage.getItem(KEY) === SYM) mode = 'coin'; } catch (e) { /* no storage: euros first */ }

  function euro(c) { return new Intl.NumberFormat(lang, { style: 'currency', currency: 'EUR' }).format(c / 100); }
  function coin(c) {
    var n = c / 100 / rate;
    var f = n >= 100 ? { maximumFractionDigits: 0 } : { maximumSignificantDigits: 4 };
    return new Intl.NumberFormat(lang, f).format(n) + ' ' + SYM;
  }
  function set(node, text) { if (node.textContent !== text) node.textContent = text; }
  function centsOf(el) { var v = parseInt(el.getAttribute('data-cents'), 10); return isFinite(v) ? v : null; }

  function paint() {
    if (!rate) return;
    busy = true;
    var els = document.querySelectorAll('[data-cents]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i], c = centsOf(el);
      if (c === null) continue;
      var alt = el.nextElementSibling && el.nextElementSibling.hasAttribute('data-coin-alt') ? el.nextElementSibling : null;
      if (!alt) { alt = document.createElement('small'); alt.className = 'coin-alt'; alt.setAttribute('data-coin-alt', ''); el.parentNode.insertBefore(alt, el.nextSibling); }
      var e = euro(c), k = coin(c);
      // the euro text the page wrote is kept, so a later rewrite by the cart is noticed
      if (el.getAttribute('data-eur-text') !== el.textContent && el.textContent !== k) el.setAttribute('data-eur-text', el.textContent);
      var eurText = el.getAttribute('data-eur-text') || e;
      // only what changed is written: every write would wake the observer again
      if (mode === 'coin') { set(el, k); set(alt, eurText); }
      else { set(el, eurText); set(alt, '≈ ' + k); }
      if (!alt.title) alt.title = me.getAttribute('data-note') || '';
    }
    busy = false;
  }

  function toggle() {
    var bar = document.createElement('div');
    bar.className = 'coin-switch';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', me.getAttribute('data-label-coin') || SYM);
    bar.innerHTML = '<button type="button" data-m="eur">€</button><button type="button" data-m="coin"><img src="' + (me.getAttribute('data-icon') || '') + '" alt="" width="16" height="16">' + SYM + '</button>';
    var img = bar.querySelector('img');
    img.onerror = function () { img.remove(); };
    function mark() {
      var b = bar.querySelectorAll('button');
      for (var i = 0; i < b.length; i++) {
        var on = b[i].getAttribute('data-m') === mode;
        b[i].setAttribute('aria-pressed', on ? 'true' : 'false');
        b[i].title = b[i].getAttribute('data-m') === 'coin' ? me.getAttribute('data-label-coin') : me.getAttribute('data-label-eur');
      }
    }
    bar.addEventListener('click', function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      mode = b.getAttribute('data-m');
      try { if (mode === 'coin') localStorage.setItem(KEY, SYM); else localStorage.removeItem(KEY); } catch (e) { /* not remembered */ }
      mark(); paint();
    });
    mark();
    document.body.appendChild(bar);
  }

  function start() {
    if (!document.querySelector('[data-cents]') && !document.querySelector('[data-cart-app], .checkout')) return;
    fetch('/shop-api/coin-price', { headers: { Accept: 'application/json' } }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !(j.eur > 0)) return;
      rate = j.eur;
      var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/shop-assets/coin-price.css'; document.head.appendChild(css);
      toggle(); paint();
      var t = null;
      new MutationObserver(function () { if (busy) return; clearTimeout(t); t = setTimeout(paint, 30); }).observe(document.body, { childList: true, subtree: true, characterData: true });
    }).catch(function () { /* euros only */ });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
