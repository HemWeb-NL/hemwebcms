// Webshop front end: cart (localStorage), cart page, checkout via Mollie and order status.
(function () {
  'use strict';
  // Dutch for the texts of this script (the page language decides)
  var NL = /^nl/i.test(document.documentElement.lang || ''), D = {"added to your cart": "toegevoegd aan je winkelwagen", "View cart": "Winkelwagen bekijken", "Your cart is empty.": "Je winkelwagen is leeg.", "Continue shopping": "Verder winkelen", "Quantity": "Aantal", "Remove": "Verwijderen", "Subtotal": "Subtotaal", "Shipping": "Verzending", "Included": "Inbegrepen", "Total": "Totaal", "Including": "Inclusief", "VAT": "btw", "Connecting to Mollie…": "Verbinden met Mollie…", "Something went wrong": "Er ging iets mis", "Free shipping from": "Gratis verzending vanaf"};
  var T = function (x) { return (NL && D[x]) || x; };

  var KEY = 'hw_cart';
  function read() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } }
  function write(items) { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) {} count(); }
  function count() {
    var n = read().reduce(function (a, i) { return a + i.qty; }, 0);
    document.querySelectorAll('[data-cart-count]').forEach(function (el) { el.textContent = n; el.hidden = !n; });
  }
  function money(c, cur) { return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: cur || 'EUR' }).format(c / 100); }
  function esc(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; }
  function toast(html) {
    var t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.innerHTML = html;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3200);
  }
  function post(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || T('Something went wrong')); return j; }); });
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-add-to-cart]');
    if (!b || document.body.classList.contains('is-editing')) return;
    e.preventDefault();
    var id = +b.getAttribute('data-add-to-cart');
    var items = read(), it = items.find(function (i) { return i.id === id; });
    if (it) it.qty = Math.min(99, it.qty + 1); else items.push({ id: id, qty: 1 });
    write(items);
    toast(esc(b.getAttribute('data-name')) + ' ' + T('added to your cart') + ' <a href="/cart">' + T('View cart') + '</a>');
  });

  // ---- cart page ----
  var cart = document.querySelector('[data-cart]');
  if (cart) {
    var linesEl = cart.querySelector('[data-cart-lines]'), totalsEl = cart.querySelector('[data-cart-totals]'), form = cart.querySelector('[data-checkout]'), errEl = cart.querySelector('[data-error]');
    var cur = cart.getAttribute('data-currency');
    var render = function () {
      var items = read();
      if (!items.length) { linesEl.innerHTML = '<p>' + T('Your cart is empty.') + ' <a href="/">' + T('Continue shopping') + '</a></p>'; totalsEl.innerHTML = ''; form.hidden = true; return; }
      form.hidden = false;
      post('/shop-api/cart', { items: items }).then(function (c) {
        // drop products that no longer exist
        if (c.lines.length !== items.length) write(c.lines.map(function (l) { return { id: l.id, qty: l.qty }; }));
        linesEl.innerHTML = c.lines.map(function (l) {
          return '<div class="cart-line">' + (l.image ? '<img src="' + esc(l.image) + '" alt="">' : '<span class="product__ph"></span>') +
            '<div><strong>' + esc(l.name) + '</strong><div class="note">' + money(l.unit_cents, cur) + ' each</div></div>' +
            '<input type="number" min="1" max="99" value="' + l.qty + '" data-qty="' + l.id + '" aria-label="' + T('Quantity') + '">' +
            '<button type="button" data-remove="' + l.id + '" aria-label="' + T('Remove') + '">×</button></div>';
        }).join('');
        totalsEl.innerHTML = '<div class="line"><span>' + T('Subtotal') + '</span><span>' + money(c.subtotal_cents, cur) + '</span></div>' +
          '<div class="line"><span>' + T('Shipping') + '</span><span>' + (c.shipping_cents ? money(c.shipping_cents, cur) : T('Included')) + '</span></div>' +
          '<div class="line total"><span>' + T('Total') + '</span><span>' + money(c.total_cents, cur) + '</span></div><p class="note">Including ' + money(c.vat_cents, cur) + ' VAT</p>';
      }).catch(function (e) { linesEl.innerHTML = '<p class="form-error">' + esc(e.message) + '</p>'; });
    };
    linesEl.addEventListener('change', function (e) {
      var id = +e.target.getAttribute('data-qty'); if (!id) return;
      write(read().map(function (i) { return i.id === id ? { id: id, qty: Math.max(1, Math.min(99, +e.target.value || 1)) } : i; })); render();
    });
    linesEl.addEventListener('click', function (e) {
      var id = +e.target.getAttribute('data-remove'); if (!id) return;
      write(read().filter(function (i) { return i.id !== id; })); render();
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      errEl.hidden = true;
      if (!form.reportValidity()) return;
      var btn = form.querySelector('button'); btn.disabled = true; var label = btn.textContent; btn.textContent = T('Connecting to Mollie…');
      var fd = new FormData(form), customer = {};
      ['name', 'email', 'phone', 'street', 'postal_code', 'city', 'country'].forEach(function (k) { customer[k] = fd.get(k) || ''; });
      post('/shop-api/checkout', { items: read(), customer: customer, note: fd.get('note') || '' })
        .then(function (r) { location.href = r.checkoutUrl || r.orderUrl; })
        .catch(function (err) { errEl.textContent = err.message; errEl.hidden = false; btn.disabled = false; btn.textContent = label; });
    });
    render();
  }

  // ---- order page: clear the cart once paid, poll while waiting ----
  var order = document.querySelector('[data-order]');
  if (order) {
    if (order.hasAttribute('data-clear-cart')) write([]);
    if (order.getAttribute('data-status') === 'pending_payment') {
      var tries = 0;
      var poll = function () {
        if (++tries > 20) return;
        fetch('/shop-api/order/' + encodeURIComponent(order.getAttribute('data-order')) + '/status').then(function (r) { return r.json(); }).then(function (j) {
          if (j.status && j.status !== 'pending_payment') location.reload(); else setTimeout(poll, 3000);
        }).catch(function () { setTimeout(poll, 5000); });
      };
      setTimeout(poll, 2500);
    }
  }
  count();
})();
