// Webshop front end: the cart (localStorage), the checkout in five steps (cart → details → delivery → payment →
// check and pay), the customer's account pages and the order page.
(function () {
  'use strict';
  // Dutch for the texts of this script (the page language decides)
  var NL = /^nl/i.test(document.documentElement.lang || ''), D = {
    'added to your cart': 'toegevoegd aan je winkelwagen', 'View cart': 'Winkelwagen bekijken', 'Your cart is empty.': 'Je winkelwagen is leeg.', 'Continue shopping': 'Verder winkelen',
    'Crypto costs': 'Cryptokosten', 'You pay': 'Je betaalt',
    'Not every product in your cart can be shipped everywhere: you see the countries they can all go to.': 'Niet elk product in je winkelwagen kan overal heen: je ziet de landen waar ze allemaal heen kunnen.',
    'The products in your cart cannot be shipped to one country together. Remove one to continue.': 'De producten in je winkelwagen kunnen niet samen naar één land. Haal er een weg om verder te gaan.',
    'Paying in crypto costs a little more: pick a coin to see the amount.': 'Betalen met crypto kost iets meer: kies een munt om het bedrag te zien.',
    '≈ {} at today’s rate, with the crypto surcharge and the network fees. The exact amount is fixed when you order.': '≈ {} tegen de koers van nu, met de cryptotoeslag en de netwerkkosten. Het precieze bedrag ligt vast zodra je bestelt.',
    'Paying in crypto costs a little more; the exact amount follows when you order.': 'Betalen met crypto kost iets meer; het precieze bedrag zie je zodra je bestelt.',
    'With the crypto surcharge and the network fees, at today’s rate. The exact amount is fixed when you order.': 'Met de cryptotoeslag en de netwerkkosten, tegen de koers van nu. Het precieze bedrag ligt vast zodra je bestelt.',
    'Quantity': 'Aantal', 'Remove': 'Verwijderen', 'Subtotal': 'Subtotaal', 'Shipping': 'Verzending', 'Free': 'Gratis', 'Total': 'Totaal', 'Including {} VAT': 'Inclusief {} btw',
    'Something went wrong': 'Er ging iets mis', 'each': 'per stuk', 'Less': 'Minder', 'More': 'Meer', 'Pick-up': 'Afhalen',
    'Add {} more for free shipping': 'Nog {} voor gratis verzending', 'You get free shipping': 'Je krijgt gratis verzending',
    'Enter your email address': 'Vul je e-mailadres in', 'Enter a valid email address': 'Vul een geldig e-mailadres in', 'Enter your name': 'Vul je naam in',
    'Enter your street and number': 'Vul je straat en huisnummer in', 'Enter your postal code': 'Vul je postcode in', 'Enter your city': 'Vul je woonplaats in',
    'Choose how you want to pay': 'Kies hoe je wilt betalen', 'Please accept the terms and conditions': 'Ga akkoord met de algemene voorwaarden',
    'Choose a password of at least 8 characters': 'Kies een wachtwoord van minstens 8 tekens', 'Enter your password': 'Vul je wachtwoord in',
    'Contact': 'Contact', 'Delivery': 'Bezorging', 'Payment': 'Betaling', 'Edit': 'Wijzigen', 'Delivery to': 'Bezorgen op',
    'Pay {}': '{} betalen', 'Place order': 'Bestelling plaatsen', 'Please wait…': 'Even geduld…', 'Signed in as {}': 'Ingelogd als {}',
    'New address': 'Nieuw adres', 'Saved': 'Opgeslagen', 'We sent you an email with a link, if there is an account for this address.': 'We hebben je een e-mail met een link gestuurd, als er een account is voor dit adres.',
    'Your password has been changed.': 'Je wachtwoord is gewijzigd.', 'Delete your account? This cannot be undone.': 'Je account verwijderen? Dit kan niet ongedaan worden.',
    'We sent the link again.': 'We hebben de link opnieuw gestuurd.', 'Order summary': 'Overzicht', 'Phone': 'Telefoon',
    'Today {}': 'Vandaag {}', 'Closed today': 'Vandaag gesloten', 'No pick-up points found near this postal code.': 'Geen afhaalpunten gevonden bij deze postcode.',
    'Searching…': 'Zoeken…', 'Choose a pick-up point': 'Kies een afhaalpunt', 'Pick-up point': 'Afhaalpunt',
    'Payment costs': 'Transactiekosten', '(optional)': '(optioneel)', 'Choose': 'Kies', 'Enter your {}': 'Vul je {} in', 'Enter a valid {}, like {}': 'Vul een geldige {} in, zoals {}',
    'Enter the house number in digits': 'Vul het huisnummer in cijfers in', 'Not available for this amount': 'Niet beschikbaar voor dit bedrag',
    'Deposit': 'Statiegeld', '{} per {}': '{} per {}', '+ {} deposit': '+ {} statiegeld', 'Enter your phone number, for the delivery': 'Vul je telefoonnummer in, voor de bezorger',
    'Enter your date of birth': 'Vul je geboortedatum in', 'You must be {} or older to order.': 'Je moet {} jaar of ouder zijn om te bestellen.',
    'Confirm that you will show your ID at delivery': 'Bevestig dat je bij de bezorging je ID laat zien', 'Enter your house number': 'Vul je huisnummer in',
    'Enter a postal code like 2611 AB': 'Vul een postcode in zoals 2611 AB', 'Looking up your address…': 'Je adres wordt opgezocht…',
    'We cannot find this address. Check the postal code and house number.': 'We kunnen dit adres niet vinden. Controleer de postcode en het huisnummer.',
    'Choose an addition: {}': 'Kies een toevoeging: {}', 'We deliver to {}': 'We bezorgen in {}', 'We do not deliver to postal code {} yet.': 'We bezorgen nog niet op postcode {}.',
    'Fill in your street and city yourself.': 'Vul je straat en plaats zelf in.', 'Enter your street': 'Vul je straat in',
    'bottle': 'fles', 'can': 'blik', 'item': 'stuk',
    'As soon as possible': 'Zo snel mogelijk', 'Today': 'Vandaag', 'Tomorrow': 'Morgen', 'Choose a day and time': 'Kies een dag en tijd',
    'When': 'Wanneer', 'Discount': 'Korting', 'Add {} more for {}% off': 'Nog {} erbij voor {}% korting',
  };
  var T = function (x) { var s = (NL && D[x]) || x; for (var i = 1; i < arguments.length; i++) s = s.replace('{}', arguments[i]); return s; };

  var KEY = 'hw_cart';
  function read() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } }
  function write(items) { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) {} count(); }
  function count() {
    var n = read().reduce(function (a, i) { return a + i.qty; }, 0);
    document.querySelectorAll('[data-cart-count]').forEach(function (el) { el.textContent = n; el.hidden = !n; });
  }
  var cur = 'EUR';
  function money(c) { return new Intl.NumberFormat(NL ? 'nl-NL' : 'en-IE', { style: 'currency', currency: cur || 'EUR' }).format((c || 0) / 100); }
  // a euro price that follows the visitor's currency (coin-price.js shows every element with data-cents in it) (10 Dec 2026);
  // not called price(): the checkout's own price() (re-price the cart) would hide it there and call itself
  function priceTag(c, inline) { return '<span data-cents="' + Math.round(c || 0) + '"' + (inline ? ' data-coin-inline' : '') + '>' + money(c) + '</span>'; }
  // an amount in a coin, readable: 1.781.565 PEP, 1,4171 LTC, 0,0123 BTC (10 Dec 2026)
  function coinAmount(q) {
    var n = Number(q.amount), f = n >= 1000 ? { maximumFractionDigits: 0 } : n >= 1 ? { maximumFractionDigits: 4 } : { maximumSignificantDigits: 6 };
    return (isFinite(n) ? new Intl.NumberFormat(NL ? 'nl-NL' : 'en-IE', f).format(n) : String(q.amount)) + ' ' + q.symbol;
  }
  function esc(s) { var d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; }
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  // a short message at the bottom of the page; one at a time. It gets "show" a moment after it is placed, so a theme
  // that fades .toast in with .toast.show (pepecoin.be) shows it too (10 Dec 2026: there it stayed invisible)
  var lastToast = null;
  function toast(html) {
    if (lastToast) lastToast.remove();
    var t = lastToast = document.createElement('div'); t.className = 'toast hw-toast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); t.innerHTML = html;
    document.body.appendChild(t);
    requestAnimationFrame(function () { requestAnimationFrame(function () { t.classList.add('show'); }); });
    setTimeout(function () { t.classList.remove('show'); setTimeout(function () { t.remove(); if (lastToast === t) lastToast = null; }, 400); }, 4000);
  }
  function call(method, url, body) {
    return fetch(url, { method: method, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || T('Something went wrong')); e.status = r.status; throw e; } return j; }); });
  }
  var post = function (url, body) { return call('POST', url, body); };
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // ======================= buying (10 Dec 2026) =======================
  // The icons and texts of the page (the shop's pageFoot: #hw-shop-boot), in its language
  var BOOT = {};
  try { BOOT = JSON.parse((document.getElementById('hw-shop-boot') || {}).textContent || '{}') || {}; } catch (e) { BOOT = {}; }
  function I(k) { return (BOOT.icons && BOOT.icons[k]) || ''; }
  function L(k) { return (BOOT.t && BOOT.t[k]) || T(k); }
  var LANG = String(BOOT.lang || document.documentElement.lang || 'en').slice(0, 2).toLowerCase();
  // the cart badge in the header gives a little hop when something is added
  function bump() {
    document.querySelectorAll('[data-cart-count]').forEach(function (el) {
      el.classList.remove('is-bump'); void el.offsetWidth; el.classList.add('is-bump');
      var a = el.closest('a'); if (a) { a.classList.remove('is-bump'); void a.offsetWidth; a.classList.add('is-bump'); }
    });
  }
  function addToCart(id, qty, stock) {
    var cap = stock == null ? 99 : Math.max(0, Math.min(99, stock));
    var items = read(), it = items.find(function (i) { return i.id === id; });
    if (it) it.qty = Math.min(cap, it.qty + qty); else items.push({ id: id, qty: Math.max(1, Math.min(cap, qty)) });
    write(items); bump();
  }
  var cssEsc = function (s) { return window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&'); };
  // a price in data-cents (coin-price.js shows it in the visitor's currency): a fresh element, so it is painted again
  // written like the server writes prices (blocks' h.money), so the dialog's prices all look alike
  var money2 = function (c) { return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: cur || 'EUR' }).format((c || 0) / 100); };
  function setCents(el, c) {
    if (!el) return el;
    if (+el.getAttribute('data-cents') === c && el.textContent) return el;
    var n = el.cloneNode(false);
    n.removeAttribute('data-eur-text'); n.removeAttribute('data-painted');
    n.setAttribute('data-cents', c); n.textContent = money2(c);
    var alt = el.nextElementSibling && el.nextElementSibling.hasAttribute('data-coin-alt') ? el.nextElementSibling : null;
    if (alt) alt.remove();
    el.parentNode.replaceChild(n, el);
    return n;
  }

  // the photo for the options chosen so far (10 Dec 2026): that of the first variant that goes with every option chosen
  // and has a photo, so a colour picked before its size already shows that colour; null when nothing is chosen yet
  function variantPhoto(data, sel) {
    var chosen = data.opts.filter(function (o) { return sel[o.name] != null; });
    if (!chosen.length) return null;
    for (var i = 0; i < data.v.length; i++) {
      var v = data.v[i];
      if (v.img && chosen.every(function (o) { return v.o[o.name] === sel[o.name]; })) return v.img;
    }
    return null;
  }

  // ---------- the buy form: options (size, colour …), quantity, total, "Add to cart" (catalog.buyForm) ----------
  function initBuy(form) {
    if (!form || form._buy) return;
    form._buy = true;
    var data; try { data = JSON.parse($('[data-buy-json]', form).textContent); } catch (e) { return; }
    var tx = data.t || {};
    var inputs = function (name) { return $$('input[data-opt-input]', form).filter(function (i) { return i.getAttribute('data-opt-input') === name; }); };
    var sel = {};
    data.opts.forEach(function (o) { var c = inputs(o.name).filter(function (i) { return i.checked; })[0]; sel[o.name] = c ? c.value : null; });
    var qin = $('[data-qty-input]', form), add = $('[data-buy-add]', form), done = $('[data-buy-done]', form);
    function match() {
      if (data.opts.some(function (o) { return sel[o.name] == null; })) return null;
      return data.v.find(function (v) { return data.opts.every(function (o) { return v.o[o.name] === sel[o.name]; }); }) || null;
    }
    // can this value be chosen with the other options chosen: 'ok', 'out' (sold out) or 'none' (no such variant)
    function avail(name, value) {
      var seen = false;
      for (var i = 0; i < data.v.length; i++) {
        var v = data.v[i];
        if (v.o[name] !== value) continue;
        if (data.opts.some(function (o) { return o.name !== name && sel[o.name] != null && v.o[o.name] !== sel[o.name]; })) continue;
        seen = true;
        if (v.s !== 0) return 'ok';
      }
      return seen ? 'out' : 'none';
    }
    var cur = null, photo = null;
    function update(changed) {
      // an option that cannot go with the new choice (no such variant, or sold out) is cleared, then every chip shows
      // whether it can be chosen with the others
      data.opts.forEach(function (o) {
        if (o.name === changed) return;
        inputs(o.name).forEach(function (i) { if (i.checked && avail(o.name, i.value) !== 'ok') { i.checked = false; sel[o.name] = null; } });
      });
      data.opts.forEach(function (o) {
        var list = inputs(o.name);
        list.forEach(function (i) {
          var a = avail(o.name, i.value), lab = i.closest('label');
          if (lab) { lab.classList.toggle('is-out', a === 'out'); lab.classList.toggle('is-none', a === 'none'); }
          i.disabled = a !== 'ok' && !i.checked;
        });
      });
      data.opts.forEach(function (o) {
        var fs = $('[data-opt="' + cssEsc(o.name) + '"]', form); if (!fs) return;
        if (sel[o.name] == null) fs.setAttribute('data-missing', ''); else fs.removeAttribute('data-missing');
        // a colour in the page's language where the shop has it (o.labels, 15 Dec 2026)
        var ch = $('[data-opt-chosen]', fs); if (ch) ch.textContent = sel[o.name] != null ? ': ' + ((o.labels && o.labels[sel[o.name]]) || sel[o.name]) : '';
      });
      var v = cur = match();
      var from = !v && data.min !== data.max;
      var cents = v ? v.p : from ? data.min : data.v[0].p;
      setCents($('[data-buy-price]', form), cents);
      var fr = $('[data-buy-from]', form); if (fr) fr.hidden = !from;
      var was = $('[data-buy-was]', form); if (was) { was.hidden = !(v && v.c); was.textContent = v && v.c ? money2(v.c) : ''; }
      var st = $('[data-buy-stock]', form);
      if (st) {
        var k = !v ? (data.v.some(function (x) { return x.s !== 0; }) ? 'in' : 'out') : v.s === 0 ? 'out' : v.s != null && v.s <= 5 ? 'low' : 'in';
        st.className = 'buy__stock is-' + k;
        st.innerHTML = I(k === 'out' ? 'x' : 'check') + '<span>' + esc(k === 'low' ? String(tx.low || '{}').replace('{}', v.s) : tx[k] || '') + '</span>';
      }
      var max = v && v.s != null ? Math.max(1, Math.min(99, v.s)) : 99;
      qin.max = max;
      var q = Math.max(1, Math.min(max, parseInt(qin.value, 10) || 1)); qin.value = q;
      $('[data-qty-step="-1"]', form).disabled = q <= 1;
      $('[data-qty-step="1"]', form).disabled = q >= max;
      setCents($('[data-buy-total]', form), cents * q);
      var missing = data.opts.filter(function (o) { return sel[o.name] == null; })[0];
      var hint = $('[data-buy-hint]', form);
      if (hint) { hint.hidden = !missing; var hs = $('span', hint); if (hs) hs.textContent = missing ? missing.choose : ''; }
      var off = !v || v.s === 0;
      add.disabled = off; if (off) add.setAttribute('aria-disabled', 'true'); else add.removeAttribute('aria-disabled');
      // the photo of what is chosen (a colour, with or without its size) in the dialog or the gallery of the product page,
      // when it changes; at the start too, for a colour chosen already
      var ph = variantPhoto(data, sel);
      if (ph && ph !== photo) { photo = ph; form.dispatchEvent(new CustomEvent('hw:variant-image', { bubbles: true, detail: { src: ph } })); }
    }
    form.addEventListener('change', function (e) {
      var n = e.target.getAttribute && e.target.getAttribute('data-opt-input');
      if (n) { sel[n] = e.target.value; if (done) done.hidden = true; form.classList.remove('is-done'); update(n); }
      if (e.target === qin) update();
    });
    qin.addEventListener('input', function () { if (qin.value !== '') update(); });
    form.addEventListener('click', function (e) {
      var b = e.target.closest('[data-qty-step]'); if (!b || b.disabled) return;
      qin.value = (parseInt(qin.value, 10) || 1) + +b.getAttribute('data-qty-step');
      update();
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = match();
      if (!v) {
        var miss = data.opts.filter(function (o) { return sel[o.name] == null; })[0];
        var first = miss && inputs(miss.name).filter(function (i) { return !i.disabled; })[0];
        if (first) first.focus();
        return;
      }
      if (v.s === 0) return;
      var q = Math.max(1, Math.min(+qin.max || 99, parseInt(qin.value, 10) || 1));
      addToCart(v.id, q, v.s);
      if (done) {
        var what = $('[data-buy-done-what]', done); if (what) what.textContent = ' ' + q + ' × ' + v.n;
        done.hidden = false; form.classList.add('is-done');
        if (form.classList.contains('is-dialog')) { var go = $('[data-buy-checkout]', done); if (go) go.focus(); }
        else { done.setAttribute('role', 'status'); }
      } else toast(esc(v.n) + ' ' + L('added to your cart') + ' <a href="/cart">' + L('View cart') + '</a>');
    });
    update();
  }

  // ---------- the buy dialog: opened by a Buy button ([data-buy]) without leaving the page ----------
  var dlg = null, opener = null, dlgSeq = 0;
  function focusables(root) {
    return $$('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', root)
      .filter(function (el) { return el.offsetParent !== null || el === document.activeElement; });
  }
  function dialog() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.className = 'buy-dialog';
    dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-labelledby', 'buy-dlg-title');
    dlg.innerHTML = '<div class="buy-dialog__box"><button type="button" class="buy-dialog__x" data-buy-close aria-label="' + esc(L('Close')) + '">' + I('x') + '</button><div class="buy-dialog__body" data-buy-body></div></div>';
    document.body.appendChild(dlg);
    // a click on the dim area around the box closes it, as does Esc and every [data-buy-close]
    dlg.addEventListener('mousedown', function (e) { dlg._down = e.target === dlg; });
    dlg.addEventListener('click', function (e) { if ((e.target === dlg && dlg._down) || e.target.closest('[data-buy-close]')) closeBuy(); });
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); closeBuy(); });
    // Tab stays inside the dialog
    dlg.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); closeBuy(); return; }
      if (e.key !== 'Tab') return;
      var f = focusables(dlg); if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    dlg.addEventListener('hw:variant-image', function (e) { var img = $('[data-buy-img] img', dlg); if (img && e.detail && e.detail.src) img.src = e.detail.src; });
    return dlg;
  }
  function closeBuy() {
    if (!dlg || !dlg.open) return;
    dlg.close();
    document.documentElement.classList.remove('buy-open');
    if (opener && opener.isConnected) opener.focus();
    opener = null;
  }
  function openBuy(btn) {
    var id = +btn.getAttribute('data-buy'), url = btn.getAttribute('data-url');
    var d = dialog();
    if (typeof d.showModal !== 'function') { if (url) location.href = url; return; }
    opener = btn;
    var body = $('[data-buy-body]', d), seq = ++dlgSeq;
    body.innerHTML = '<div class="buy-dlg is-loading" aria-busy="true"><div class="buy-dlg__img"><span class="product__ph"></span></div><div class="buy-dlg__body"><h2 class="buy-dlg__title" id="buy-dlg-title">' + esc(btn.getAttribute('data-name') || '') + '</h2><p class="buy-dlg__wait">' + esc(L('Loading…')) + '</p></div></div>';
    if (!d.open) d.showModal();
    document.documentElement.classList.add('buy-open');
    $('[data-buy-close]', d).focus();
    // the options of a card that makes its own product (data-buy-with="model=iPhone%2012", 15 Dec 2026): chosen in it
    var withOpts = (btn.getAttribute('data-buy-with') || '').replace(/[^\w%.~=&+!*'()-]/g, '');
    fetch('/shop-api/product/' + id + '/buy?lang=' + encodeURIComponent(LANG) + (withOpts ? '&' + withOpts : ''), { headers: { Accept: 'application/json', 'X-Hemweb-Lang': LANG }, credentials: 'same-origin' })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || L('Something went wrong')); return j; }); })
      .then(function (j) {
        if (seq !== dlgSeq || !d.open) return;
        body.innerHTML = j.html;
        var form = $('[data-buy-form]', body);
        initBuy(form);
        // the first option still to choose (the size), else "Add to cart"
        var miss = form && $('[data-opt][data-missing] input:not([disabled])', form);
        (miss || (form && $('[data-buy-add]:not([disabled])', form)) || $('[data-buy-close]', d)).focus();
      })
      .catch(function (err) {
        if (seq !== dlgSeq) return;
        body.innerHTML = '<div class="buy-dlg"><div class="buy-dlg__body"><h2 class="buy-dlg__title" id="buy-dlg-title">' + esc(btn.getAttribute('data-name') || '') + '</h2><p class="form-error">' + esc(err.message) + '</p>' + (url ? '<p><a class="btn btn-ghost-dark" href="' + esc(url) + '">' + esc(btn.getAttribute('data-name') || '') + '</a></p>' : '') + '</div></div>';
      });
  }

  document.addEventListener('click', function (e) {
    if (document.body.classList.contains('is-editing')) return;
    // the shop's Buy buttons carry their product's id (data-buy="12"); a site's own [data-buy] without one (hemweb.nl's
    // "Check out") is left to the site (15 Dec 2026)
    var buy = e.target.closest('[data-buy]');
    if (buy && /^[1-9]\d*$/.test(buy.getAttribute('data-buy') || '')) { e.preventDefault(); openBuy(buy); return; }
    var b = e.target.closest('[data-add-to-cart]');
    if (!b) return;
    e.preventDefault();
    addToCart(+b.getAttribute('data-add-to-cart'), 1, null);
    toast(esc(b.getAttribute('data-name')) + ' ' + L('added to your cart') + ' <a href="/cart">' + L('View cart') + '</a>');
  });

  // the product page's photo gallery: thumbnails (buttons), previous / next, arrow keys; and its own buy form, after the
  // gallery, so the gallery hears the photo of a colour chosen already
  $$('[data-gallery]').forEach(function (g) {
    var main = $('[data-gallery-main]', g), thumbs = $$('[data-gallery-thumb]', g);
    if (!main || !thumbs.length) return;
    var at = 0;
    function show(i, focus) {
      at = (i + thumbs.length) % thumbs.length;
      main.src = thumbs[at].getAttribute('data-gallery-thumb');
      thumbs.forEach(function (t, k) { t.setAttribute('aria-pressed', String(k === at)); });
      if (focus) thumbs[at].focus();
    }
    thumbs.forEach(function (t, k) {
      t.addEventListener('click', function () { show(k); });
      t.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); show(k + 1, true); }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); show(k - 1, true); }
      });
    });
    $$('[data-gallery-step]', g).forEach(function (b) { b.addEventListener('click', function () { show(at + +b.getAttribute('data-gallery-step')); }); });
    // a colour chosen in the buy form: its photo
    document.addEventListener('hw:variant-image', function (e) {
      if (!e.detail || !e.detail.src || e.target.closest('dialog')) return;
      var k = thumbs.findIndex(function (t) { return t.getAttribute('data-gallery-thumb') === e.detail.src; });
      if (k >= 0) show(k); else main.src = e.detail.src;
    });
  });
  $$('[data-buy-form]').forEach(initBuy);

  // ---------- colour swatches on product cards (15 Dec 2026) ----------
  // hovering or focusing a swatch shows that colour's photo; a click or tap chooses it: the card's photo, its links (to
  // the product page with that colour chosen) and its Buy button (the dialog opens on that colour) follow. Leaving the
  // swatches shows the chosen colour again.
  function cardOf(sw) { return sw.closest('.product'); }
  function cardImg(card) { return $('.product__img img', card); }
  function showSwatch(sw) {
    var card = cardOf(sw), img = card && cardImg(card), src = sw.getAttribute('data-img');
    if (!img || !src) return;
    if (!img.hasAttribute('data-src0')) img.setAttribute('data-src0', img.getAttribute('src') || '');
    if (img.getAttribute('src') !== src) { img.setAttribute('src', src); img.removeAttribute('srcset'); }
  }
  function restoreSwatch(row) {
    var on = $('[data-swatch][aria-pressed="true"]', row), card = cardOf(row), img = card && cardImg(card);
    if (on && on.getAttribute('data-img')) showSwatch(on);
    else if (img && img.hasAttribute('data-src0')) img.setAttribute('src', img.getAttribute('data-src0'));
  }
  function chooseSwatch(sw) {
    var row = sw.closest('[data-swatches]'), card = cardOf(sw);
    if (!row || !card) return;
    $$('[data-swatch]', row).forEach(function (b) { b.setAttribute('aria-pressed', String(b === sw)); });
    showSwatch(sw);
    var href = sw.getAttribute('data-href');
    $$('a[href]', card).forEach(function (a) {
      if (a.classList.contains('swatch-more')) return;
      if (!a.hasAttribute('data-href0')) a.setAttribute('data-href0', a.getAttribute('href'));
      if (href) a.setAttribute('href', href);
    });
    var buy = $('[data-buy]', card);
    if (buy && /^[1-9]\d*$/.test(buy.getAttribute('data-buy') || '')) { buy.setAttribute('data-buy', sw.getAttribute('data-swatch')); if (href) buy.setAttribute('data-url', href); }
  }
  document.addEventListener('mouseover', function (e) { var sw = e.target.closest && e.target.closest('[data-swatch]'); if (sw) showSwatch(sw); });
  document.addEventListener('mouseout', function (e) {
    var row = e.target.closest && e.target.closest('[data-swatches]');
    if (row && !(e.relatedTarget && row.contains(e.relatedTarget))) restoreSwatch(row);
  });
  document.addEventListener('focusin', function (e) { var sw = e.target.closest && e.target.closest('[data-swatch]'); if (sw) showSwatch(sw); });
  document.addEventListener('focusout', function (e) {
    var row = e.target.closest && e.target.closest('[data-swatches]');
    if (row && !(e.relatedTarget && row.contains(e.relatedTarget))) restoreSwatch(row);
  });
  document.addEventListener('click', function (e) { var sw = e.target.closest && e.target.closest('[data-swatch]'); if (sw) { e.preventDefault(); chooseSwatch(sw); } });
  // the photos of the colours are loaded once the card is near, so hovering shows them at once
  if ('IntersectionObserver' in window) {
    var warm = new IntersectionObserver(function (list) {
      list.forEach(function (en) { if (!en.isIntersecting) return; warm.unobserve(en.target); $$('[data-swatch]', en.target).forEach(function (b) { var u = b.getAttribute('data-img'); if (u) { var i = new Image(); i.decoding = 'async'; i.src = u; } }); });
    }, { rootMargin: '200px' });
    $$('[data-swatches]').forEach(function (r) { warm.observe(r); });
  }

  // ---------- the category menu: one parent's panel open at a time, closed by Esc or a click elsewhere ----------
  var cats = $$('[data-shop-cat]');
  if (cats.length) {
    cats.forEach(function (dt) { dt.addEventListener('toggle', function () { if (dt.open) cats.forEach(function (o) { if (o !== dt) o.open = false; }); }); });
    document.addEventListener('click', function (e) { cats.forEach(function (dt) { if (dt.open && !dt.contains(e.target)) dt.open = false; }); });
    document.addEventListener('keydown', function (e) { if (e.key !== 'Escape') return; cats.forEach(function (dt) { if (dt.open) { dt.open = false; var s = $('summary', dt); if (s && dt.contains(document.activeElement)) s.focus(); } }); });
  }

  // ======================= checkout =======================
  var app = $('[data-checkout-app]');
  if (app) (function () {
    var cfg = JSON.parse($('#hw-checkout').textContent);
    cur = cfg.currency;
    var STEPS = ['cart', 'details', 'delivery', 'payment', 'review'];
    var SK = 'hw_checkout', st = {};
    try { st = JSON.parse(sessionStorage.getItem(SK)) || {}; } catch (e) {}
    st.details = st.details || {}; st.address = st.address || {}; st.delivery = st.delivery || 'ship';
    var save = function () { try { sessionStorage.setItem(SK, JSON.stringify({ details: st.details, address: st.address, delivery: st.delivery, point: st.point, provider: st.provider, note: st.note, when: st.when, reached: st.reached })); } catch (e) {} };
    var me = cfg.customer, priced = null, step = 'cart';
    st.reached = Math.min(st.reached || 0, STEPS.length - 1);

    var sec = function (id) { return $('[data-step="' + id + '"]', app); };
    var form = function (id) { return $('[data-form="' + id + '"]', app); };
    function fieldError(root, name, msg) {
      var el = $('[data-err="' + name + '"]', root), input = $('[name="' + name + '"]', root);
      if (el) el.textContent = msg || '';
      if (input) { if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); }
      return !msg;
    }
    function firstError(root) { var i = $('[aria-invalid="true"]', root); if (i) i.focus(); }

    // ---------- steps ----------
    function show(id, push) {
      if (!read().length) id = 'cart';
      var i = STEPS.indexOf(id); if (i < 0 || i > st.reached) { id = STEPS[Math.min(st.reached, STEPS.length - 1)]; i = STEPS.indexOf(id); }
      step = id;
      STEPS.forEach(function (s, k) {
        sec(s).hidden = s !== id;
        var li = $('[data-step-tab="' + s + '"]');
        li.classList.toggle('is-now', s === id); li.classList.toggle('is-done', k < i);
        var b = $('button', li); b.disabled = k > st.reached || !read().length; if (s === id) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
      });
      if (id === 'details') fillDetails();
      if (id === 'delivery') fillDelivery();
      if (id === 'payment') fillPayment();
      if (id === 'review') review();
      if (push !== false) { try { history[push === 'replace' ? 'replaceState' : 'pushState']({ step: id }, '', '#' + id); } catch (e) {} }
      var h = $('h2', sec(id)); if (h && push !== 'replace') { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
      var top = $('.ck-head') ? $('.ck-head').getBoundingClientRect().top + window.scrollY : 0;
      if (push !== 'replace' && window.scrollY > top) window.scrollTo({ top: top, behavior: 'smooth' });
      save();
    }
    function next(from) { var i = STEPS.indexOf(from) + 1; st.reached = Math.max(st.reached, i); show(STEPS[i]); }
    window.addEventListener('popstate', function () { show((location.hash || '#cart').slice(1), false); });
    $$('[data-goto]').forEach(function (b) { b.addEventListener('click', function () { show(b.getAttribute('data-goto')); }); });
    $$('[data-back]', app).forEach(function (b) { b.addEventListener('click', function () { show(STEPS[STEPS.indexOf(step) - 1]); }); });

    // ---------- the cart, the summary and the totals ----------
    function totalsHtml(c) {
      return '<div class="line"><span>' + T('Subtotal') + '</span><span>' + priceTag(c.subtotal_cents) + '</span></div>' +
        (c.discount_cents ? '<div class="line ck-discount"><span>' + esc(c.discount_label || T('Discount')) + '</span><span>−' + priceTag(c.discount_cents) + '</span></div>' : '') +
        (!c.discount_cents && c.discount_next && c.discount_next.missing <= 10 ? '<p class="note ck-discount-next">' + T('Add {} more for {}% off', c.discount_next.missing, String(c.discount_next.percent).replace('.', ',')) + '</p>' : '') +
        (c.deposit_cents ? '<div class="line"><span>' + T('Deposit') + '</span><span>' + priceTag(c.deposit_cents) + '</span></div>' : '') +
        '<div class="line"><span>' + (c.delivery === 'pickup' ? T('Pick-up') : c.delivery === 'point' ? T('Pick-up point') : T('Shipping')) + '</span><span>' + (c.shipping_cents ? priceTag(c.shipping_cents) : T('Free')) + '</span></div>' +
        (c.payment_fee_cents ? '<div class="line"><span>' + T('Payment costs') + '</span><span>' + priceTag(c.payment_fee_cents) + '</span></div>' : '') +
        '<div class="line total"><span>' + T('Total') + '</span><span><span data-cents="' + c.total_cents + '">' + money(c.total_cents) + '</span></span></div><p class="note">' + T('Including {} VAT', priceTag(c.vat_cents, true)) + '</p>' +
        // prices shown in another currency (coin-price.js shows it then): what is paid, in the shop's own currency (15 Dec 2026)
        (cfg.pay_base ? '<p class="note ck-pay-base" data-pay-base hidden>' + esc(cfg.pay_base).replace('{}', '<b>' + money(c.total_cents) + '</b>') + '</p>' : '');
    }
    // the payment step: the costs of each method for this cart, and methods that are not offered for this amount
    function paymentOptions(c) {
      var fees = c.method_fees || {}, offered = c.methods_offered || [];
      $$('[data-option]', app).forEach(function (l) {
        var k = l.getAttribute('data-option'), f = fees[k], b = $('[data-fee]', l), r = $('input', l), on = offered.indexOf(k) >= 0;
        if (b) { b.hidden = !(f > 0); b.textContent = f > 0 ? '+ ' + money(f) : ''; }
        r.disabled = !on; l.classList.toggle('is-off', !on); l.title = on ? '' : T('Not available for this amount');
        if (!on && r.checked) r.checked = false;
      });
      if (st.provider && offered.indexOf(st.provider) < 0) st.provider = null;
    }
    // paying in crypto costs more (the surcharge and the fees on the way, 10 Dec 2026): with the crypto method chosen, the
    // summary shows those costs and the amount in the coin, before the order is placed
    var cqSeq = 0, lastQuote = null;
    // the pay button: in the coin when paying in crypto (the amount the quote says), else in the visitor's currency
    function payLabel() {
      var pay = $('[data-pay]', app), p = provider();
      if (!pay || pay.disabled && pay.getAttribute('aria-busy') === 'true') return;
      if (p && p.manual) { pay.innerHTML = I('check') + '<span>' + esc(T('Place order')) + '</span>'; return; }
      var q = lastQuote && priced && lastQuote.cents === priced.total_cents ? lastQuote.q : null;
      pay.innerHTML = I('lock') + '<span>' + esc(T('Pay {}', '\u0000')).replace('\u0000', q ? esc(coinAmount(q)) : priced ? priceTag(priced.total_cents, true) : '') + '</span>';
    }
    function cryptoCost(c) {
      var totals = $('[data-cart-totals]', app);
      var box = $('[data-crypto-cost]', app);
      var pick = $('[data-coin-pick]', app), lab = pick && pick.previousElementSibling, r = lab && lab.querySelector('input[name="provider"]');
      if (!c || !totals || !r || !r.checked) { if (box) box.remove(); cqSeq++; lastQuote = null; payLabel(); return; }
      if (!box || box.parentNode !== totals) { if (box) box.remove(); box = document.createElement('div'); box.className = 'ck-crypto'; box.setAttribute('data-crypto-cost', ''); totals.appendChild(box); }
      var coin = $('input[name="coin"]:checked', pick);
      if (!coin) { cqSeq++; lastQuote = null; payLabel(); box.innerHTML = '<p class="note">' + T('Paying in crypto costs a little more: pick a coin to see the amount.') + '</p>'; return; }
      var seq = ++cqSeq;
      box.setAttribute('aria-busy', 'true');
      fetch('/shop-api/crypto-quote?coin=' + encodeURIComponent(coin.value) + '&cents=' + c.total_cents, { headers: { Accept: 'application/json' } })
        .then(function (res) { return res.ok ? res.json() : Promise.reject(new Error('quote')); })
        .then(function (q) {
          if (seq !== cqSeq) return;
          lastQuote = { cents: c.total_cents, q: q }; payLabel();
          box.innerHTML = '<div class="line"><span>' + T('Crypto costs') + '</span><span>' + priceTag(Math.round(q.extra * 100)) + '</span></div>' +
            '<div class="line total"><span>' + T('You pay') + '</span><span>' + esc(coinAmount(q)) + '</span></div>' +
            '<p class="note">' + (siteCurrency() === 'EUR' ? T('≈ {} at today’s rate, with the crypto surcharge and the network fees. The exact amount is fixed when you order.', money(Math.round(q.total * 100)))
              : T('With the crypto surcharge and the network fees, at today’s rate. The exact amount is fixed when you order.')) + '</p>';
        })
        .catch(function () { if (seq === cqSeq) box.innerHTML = '<p class="note">' + T('Paying in crypto costs a little more; the exact amount follows when you order.') + '</p>'; })
        .then(function () { box.removeAttribute('aria-busy'); });
    }
    app.addEventListener('change', function (e) { if (e.target.name === 'coin' || e.target.name === 'provider') cryptoCost(priced); });
    // the site's currency (its currency menu): euros, or another currency where the euro amounts are left out
    function siteCurrency() { try { return (localStorage.getItem('hw-currency') || 'EUR').toUpperCase(); } catch (e) { return 'EUR'; } }
    window.addEventListener('hw:currency', function () { if (priced) cryptoCost(priced); });
    function price() {
      var items = read();
      if (!items.length) {
        $('[data-cart-lines]', app).innerHTML = '<p class="ck-empty">' + T('Your cart is empty.') + '</p>';
        $('[data-summary-lines]', app).innerHTML = ''; $('[data-cart-totals]', app).innerHTML = ''; $('[data-summary-total]', app).textContent = '';
        $('[data-free]', app).hidden = true; $('[data-next]', app).disabled = true; app.classList.add('is-empty'); priced = null;
        show('cart', 'replace');
        return Promise.resolve(null);
      }
      app.classList.remove('is-empty');
      return post('/shop-api/cart', { items: items, delivery: st.delivery, method: st.provider || undefined }).then(function (c) {
        priced = c;
        paymentOptions(c);
        if (c.lines.length !== items.length || c.lines.some(function (l, i) { return l.qty !== items[i].qty; })) write(c.lines.map(function (l) { return { id: l.id, qty: l.qty }; }));
        $('[data-cart-lines]', app).innerHTML = c.lines.map(function (l) {
          var max = l.stock == null ? 99 : Math.min(99, l.stock);
          return '<div class="ck-line">' + (l.image ? '<img src="' + esc(l.image) + '" alt="">' : '<span class="product__ph"></span>') +
            '<div class="ck-line__name"><a href="/product/' + esc(l.slug) + (l.options && Object.keys(l.options).length ? '?variant=' + l.id : '') + '">' + esc(l.name) + '</a><small>' + priceTag(l.unit_cents) + ' ' + T('each') + (l.list_cents && l.list_cents !== l.unit_cents ? ' <s>' + priceTag(l.list_cents) + '</s>' : l.compare_cents ? ' <s>' + money(l.compare_cents) + '</s>' : '') +
              (l.units > 1 ? ' · ' + T('{} per {}', money(Math.round(l.unit_cents / l.units)), esc(T(l.unit_label || 'item'))) : '') + (l.deposit_cents ? ' · ' + T('+ {} deposit', money(l.deposit_cents)) : '') + '</small></div>' +
            '<div class="ck-qty"><button type="button" data-dec="' + l.id + '" aria-label="' + esc(L('Less')) + '"' + (l.qty <= 1 ? ' disabled' : '') + '>' + (I('minus') || '−') + '</button><input type="number" min="1" max="' + max + '" value="' + l.qty + '" data-qty="' + l.id + '" aria-label="' + esc(L('Quantity')) + '"><button type="button" data-inc="' + l.id + '" aria-label="' + esc(L('More')) + '"' + (l.qty >= max ? ' disabled' : '') + '>' + (I('plus') || '+') + '</button></div>' +
            '<b class="ck-line__total">' + priceTag(l.total_cents) + '</b><button type="button" class="ck-remove" data-remove="' + l.id + '" aria-label="' + esc(L('Remove')) + ': ' + esc(l.name) + '" title="' + esc(L('Remove')) + '">' + (I('trash') || '×') + '</button></div>';
        }).join('');
        $('[data-summary-lines]', app).innerHTML = c.lines.map(function (l) {
          return '<div class="ck-sline">' + (l.image ? '<img src="' + esc(l.image) + '" alt="">' : '<span class="product__ph"></span>') + '<span class="ck-sline__q">' + l.qty + '</span><span>' + esc(l.name) + '</span><b>' + priceTag(l.total_cents) + '</b></div>';
        }).join('');
        $('[data-cart-totals]', app).innerHTML = totalsHtml(c);
        cryptoCost(c);
        $('[data-summary-total]', app).innerHTML = priceTag(c.total_cents);
        var free = $('[data-free]', app);
        if (c.free_shipping_from_cents && c.delivery !== 'pickup') {
          var pct = Math.min(100, Math.round(c.subtotal_cents / c.free_shipping_from_cents * 100));
          free.hidden = false;
          free.innerHTML = '<span>' + (c.to_free_cents > 0 ? T('Add {} more for free shipping', priceTag(c.to_free_cents)) : T('You get free shipping')) + '</span><i style="--p:' + pct + '%"></i>';
        } else free.hidden = true;
        cfg.ordering = c.ordering || cfg.ordering;
        var closed = cfg.ordering && cfg.ordering.open === false, cm = $('[data-closed]', app);
        var later = !!(cfg.ordering && cfg.ordering.later);
        if (cm) { cm.hidden = !(closed || later); cm.classList.toggle('is-later', later); if (closed || later) cm.textContent = cfg.ordering.message; }
        if (c.ahead) { cfg.ahead = c.ahead; drawWhen(); }
        $('[data-next]', app).disabled = !cfg.open || closed;
        var pb = $('[data-pay]', app); if (pb) pb.disabled = closed;
        var sp = $('[data-ship-price]', app); if (sp) { var full = cfg.free_from_cents && c.subtotal_cents >= cfg.free_from_cents ? 0 : cfg.shipping_cents; sp.textContent = full ? money(full) : T('Free'); }
        var pp = $('[data-point-price]', app); if (pp && cfg.points) { var pf = cfg.free_from_cents && c.subtotal_cents >= cfg.free_from_cents ? 0 : cfg.points.cents; pp.textContent = (pf ? money(pf) : T('Free')) + (cfg.points.carriers ? ' · ' + cfg.points.carriers : ''); }
        if (step === 'review') review();
        return c;
      }).catch(function (e) { $('[data-cart-lines]', app).innerHTML = '<p class="form-error">' + esc(e.message) + '</p>'; });
    }
    var setQty = function (id, q) { write(read().map(function (i) { return i.id === id ? { id: id, qty: Math.max(1, Math.min(99, q || 1)) } : i; })); price(); };
    var lines = $('[data-cart-lines]', app);
    lines.addEventListener('change', function (e) { var id = +e.target.getAttribute('data-qty'); if (id) setQty(id, +e.target.value); });
    lines.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var it = function (id) { return read().find(function (i) { return i.id === id; }) || { qty: 1 }; };
      if (b.hasAttribute('data-inc')) setQty(+b.getAttribute('data-inc'), it(+b.getAttribute('data-inc')).qty + 1);
      if (b.hasAttribute('data-dec')) setQty(+b.getAttribute('data-dec'), it(+b.getAttribute('data-dec')).qty - 1);
      if (b.hasAttribute('data-remove')) { var id = +b.getAttribute('data-remove'); write(read().filter(function (i) { return i.id !== id; })); price(); }
    });
    $('[data-next]', app).addEventListener('click', function () { if (read().length && cfg.open && !(cfg.ordering && cfg.ordering.open === false)) next('cart'); });
    var tg = $('[data-summary-toggle]', app);
    tg.addEventListener('click', function () { var open = tg.getAttribute('aria-expanded') !== 'true'; tg.setAttribute('aria-expanded', String(open)); app.classList.toggle('summary-open', open); });

    // ---------- details (and signing in) ----------
    function accountUi() {
      var box = $('[data-account-box]', app); if (!box) return;
      $('[data-when-guest]', box).hidden = !!me; $('[data-when-signed-in]', box).hidden = !me;
      if (me) $('[data-signed-as]', box).textContent = T('Signed in as {}', me.email);
      var em = $('[name=email]', form('details')); em.readOnly = !!me;
      var ca = $('[data-create-account]', app); if (ca) ca.hidden = !!me;
    }
    function fillDetails() {
      var f = form('details'), d = st.details;
      $('[name=email]', f).value = me ? me.email : (d.email || '');
      $('[name=name]', f).value = d.name || (me && me.name) || '';
      $('[name=phone]', f).value = d.phone || (me && me.phone) || '';
      var bd = $('[name=birthdate]', f); if (bd) bd.value = d.birthdate || '';
      accountUi();
    }
    form('details').addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form('details'), email = $('[name=email]', f).value.trim(), name = $('[name=name]', f).value.trim();
      var phone = $('[name=phone]', f).value.trim(), bdEl = $('[name=birthdate]', f), bd = bdEl ? bdEl.value : '';
      var age = function (x) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(x); if (!m) return null; var n = new Date(), a = n.getFullYear() - +m[1]; if (n.getMonth() + 1 < +m[2] || (n.getMonth() + 1 === +m[2] && n.getDate() < +m[3])) a--; return a; };
      var ok = fieldError(f, 'email', !email ? T('Enter your email address') : !EMAIL.test(email) ? T('Enter a valid email address') : '') & fieldError(f, 'name', name ? '' : T('Enter your name')) &
        (!cfg.phone_required || fieldError(f, 'phone', phone ? '' : T('Enter your phone number, for the delivery'))) &
        (!cfg.min_age || fieldError(f, 'birthdate', age(bd) === null ? T('Enter your date of birth') : age(bd) < cfg.min_age ? T('You must be {} or older to order.', cfg.min_age) : ''));
      if (!ok) return firstError(f);
      st.details = { email: email, name: name, phone: phone, birthdate: bd || undefined };
      next('details');
    });
    var login = $('[data-ck-login]', app);
    if (login) login.addEventListener('submit', function (e) {
      e.preventDefault();
      var em = $('[name=login_email]', login).value.trim(), pw = $('[name=login_password]', login).value;
      if (!fieldError(login, 'login_email', EMAIL.test(em) ? '' : T('Enter a valid email address')) || !fieldError(login, 'login_password', pw ? '' : T('Enter your password'))) return firstError(login);
      var b = $('button', login); b.disabled = true;
      post('/shop-api/account/login', { email: em, password: pw, captcha: window.HemwebCaptcha ? HemwebCaptcha.token(login) : undefined }).then(function (r) {
        me = { name: r.customer.name, email: r.customer.email, phone: r.customer.phone, addresses: r.customer.addresses };
        st.details.email = me.email; if (!st.details.name) st.details.name = me.name;
        if (me.addresses[0] && !st.address.street) st.address = me.addresses[0];
        fillDetails(); save();
      }).catch(function (err) { $('[data-err="login"]', login).textContent = err.message; }).then(function () { b.disabled = false; });
    });
    var lo = $('[data-ck-logout]', app);
    if (lo) lo.addEventListener('click', function () { post('/shop-api/account/logout', {}).then(function () { me = null; st.details.email = ''; fillDetails(); save(); }); });

    // ---------- delivery ----------
    var dform = form('delivery');
    function syncDelivery() {
      var pickup = st.delivery === 'pickup', pt = st.delivery === 'point';
      $('[data-address]', dform).hidden = pickup || pt;
      var note = $('[data-pickup-note]', dform); if (note) note.hidden = !pickup;
      var box = $('[data-points]', dform);
      if (box) {
        box.hidden = !pt;
        if (pt && !box.getAttribute('data-loaded')) {
          var pc = $('[name=point_postal]', dform), nr = $('[name=point_number]', dform);
          if (!pc.value) pc.value = (st.point && st.point.postal_code) || st.address.postal_code || (me && me.addresses && me.addresses[0] && me.addresses[0].postal_code) || '';
          if (!nr.value) nr.value = ((st.address.street || '').match(/\s(\d+)\s*\S*$/) || [])[1] || '';
          if (pc.value) searchPoints();
        }
      }
    }
    // ---------- ordering ahead: a day and a time from the opening hours ----------
    var wbox = $('[data-when]', dform);
    function dayLabel(d) {
      if (d.day === 0) return T('Today');
      if (d.day === 1) return T('Tomorrow');
      var x = new Date(d.date + 'T12:00:00');
      return x.toLocaleDateString(NL ? 'nl-NL' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    }
    function drawWhen() {
      if (!wbox || !cfg.ahead) return;
      var sl = cfg.ahead.slots || [], req = cfg.ahead.required, ds = $('[name=when_day]', wbox), ts = $('[name=when_time]', wbox);
      var cur = st.when && st.when !== 'asap' ? st.when.split('T') : null;
      if (cur && !sl.some(function (d) { return d.date === cur[0] && d.times.indexOf(cur[1]) >= 0; })) { cur = null; st.when = null; }
      if (!cur && !req) st.when = 'asap';
      ds.innerHTML = (req ? '<option value="">' + T('Choose') + '</option>' : '<option value="asap">' + T('As soon as possible') + '</option>') +
        sl.map(function (d) { return '<option value="' + d.date + '">' + esc(dayLabel(d)) + '</option>'; }).join('');
      ds.value = cur ? cur[0] : req ? '' : 'asap';
      drawTimes(cur && cur[1]);
      wbox.hidden = !sl.length;
    }
    function drawTimes(keep) {
      var ds = $('[name=when_day]', wbox), ts = $('[name=when_time]', wbox), d = (cfg.ahead.slots || []).filter(function (x) { return x.date === ds.value; })[0];
      $('[data-when-time-wrap]', wbox).hidden = !d;
      ts.innerHTML = d ? d.times.map(function (t) { return '<option>' + t + '</option>'; }).join('') : '';
      if (d) ts.value = keep && d.times.indexOf(keep) >= 0 ? keep : d.times[0];
      st.when = d ? d.date + 'T' + ts.value : ds.value === 'asap' ? 'asap' : null;
    }
    if (wbox) {
      $('[name=when_day]', wbox).addEventListener('change', function () { drawTimes(); fieldError(dform, 'when_day', ''); save(); });
      $('[name=when_time]', wbox).addEventListener('change', function () { drawTimes($('[name=when_time]', wbox).value); save(); });
    }
    function whenText() {
      if (!st.when || st.when === 'asap') return T('As soon as possible');
      var p = st.when.split('T'), d = ((cfg.ahead && cfg.ahead.slots) || []).filter(function (x) { return x.date === p[0]; })[0];
      return (d ? dayLabel(d) : p[0]) + ' ' + p[1];
    }

    // ---------- pick-up points ----------
    var DAY = NL ? ['', 'ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'] : ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    var found = [];
    function today(p) {
      var d = new Date().getDay() || 7;
      var t = (p.hours || []).filter(function (x) { return x.day === d; });
      return t.length ? T('Today {}', t.map(function (x) { return x.open + '–' + x.close; }).join(', ')) : (p.hours && p.hours.length ? T('Closed today') : '');
    }
    function km(m) { return m == null ? '' : m < 1000 ? m + ' m' : (m / 1000).toFixed(1).replace('.', NL ? ',' : '.') + ' km'; }
    function drawPoints() {
      var list = $('[data-point-list]', dform);
      if (!found.length) { list.innerHTML = '<p class="note">' + T('No pick-up points found near this postal code.') + '</p>'; return; }
      list.innerHTML = found.map(function (p, i) {
        var on = st.point && String(st.point.id) === String(p.id);
        return '<label class="ck-choice ck-point' + (on ? ' is-on' : '') + '"><input type="radio" name="point" value="' + i + '"' + (on ? ' checked' : '') + '><span class="ck-choice__body"><b>' + esc(p.name) + '</b>' +
          '<small>' + esc(p.street + ' ' + p.number + ', ' + p.city) + '</small><small class="ck-point__meta">' + esc([km(p.distance), today(p), (p.carrier || '').toUpperCase()].filter(Boolean).join(' · ')) + '</small></span></label>';
      }).join('');
    }
    function searchPoints() {
      var box = $('[data-points]', dform); if (!box) return Promise.resolve();
      var pc = $('[name=point_postal]', dform).value.trim(), nr = $('[name=point_number]', dform).value.trim(), cc = $('[name=point_country]', dform);
      if (!fieldError(dform, 'point', pc ? '' : T('Enter your postal code'))) return Promise.resolve();
      var list = $('[data-point-list]', dform); list.innerHTML = '<p class="note">' + T('Searching…') + '</p>';
      box.setAttribute('data-loaded', '1');
      var q = '?postal_code=' + encodeURIComponent(pc) + '&number=' + encodeURIComponent(nr) + (cc ? '&country=' + encodeURIComponent(cc.value) : '');
      return call('GET', '/shop-api/points' + q).then(function (r) { found = r.points || []; drawPoints(); })
        .catch(function (e) { found = []; list.innerHTML = ''; fieldError(dform, 'point', e.message); });
    }
    if ($('[data-points]', dform)) {
      $('[data-point-search]', dform).addEventListener('click', searchPoints);
      ['point_postal', 'point_number'].forEach(function (n) { $('[name=' + n + ']', dform).addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); searchPoints(); } }); });
      $('[data-point-list]', dform).addEventListener('change', function (e) {
        if (e.target.name !== 'point') return;
        var p = found[+e.target.value]; if (!p) return;
        st.point = p; fieldError(dform, 'point', ''); save();
        $$('.ck-point', dform).forEach(function (l) { l.classList.toggle('is-on', l.contains(e.target)); });
      });
    }
    // ---------- the address: drawn per country (cfg.address.formats, see address-formats.js on the server) ----------
    // NL with the address lookup: postal code + house number fill street and city (PDOK). Elsewhere, and in NL too,
    // "Find your address" suggests full addresses worldwide when the shop has an address service.
    var fv = function (k) { var el = $('[name=' + k + ']', dform); return el ? el.value.trim() : ''; };
    var setv = function (k, v) { var el = $('[name=' + k + ']', dform); if (el) el.value = v || ''; };
    var AF = (cfg.address && cfg.address.formats) || {};
    var country = function () { return (fv('country') || cfg.countries[0] || 'NL').toUpperCase(); };
    // a country's format, with the labels and autocomplete map every country shares merged in (the checkout sends them
    // once: cfg.address.labels, cfg.address.autocomplete; 10 Dec 2026)
    var fmtOf = function (cc) {
      var f = AF[cc] || AF[cfg.countries[0]] || { rows: [['line1'], ['line2'], ['postal_code', 'city']], require: ['line1', 'city'], labels: { line1: 'Address', line2: '', postal_code: 'Postal code', city: 'City' } };
      var A = cfg.address || {}, out = {};
      Object.keys(f).forEach(function (k) { out[k] = f[k]; });
      out.labels = Object.assign({}, A.labels || {}, f.labels || {});
      out.autocomplete = f.autocomplete || A.autocomplete || {};
      // a Dutch address with the lookup: postal code and house number first, street and city follow from them (10 Dec 2026)
      if (cc === 'NL' && cfg.lookup && f.rows.some(function (r) { return r.indexOf('street_name') >= 0; })) {
        var has = function (k) { return f.rows.some(function (r) { return r.indexOf(k) >= 0; }); };
        out.rows = [['postal_code', 'house_number'].concat(has('house_addition') ? ['house_addition'] : []), ['street_name', 'city']];
        f.rows.forEach(function (r) { r.forEach(function (k) { if (['postal_code', 'house_number', 'house_addition', 'street_name', 'city'].indexOf(k) < 0) out.rows.push([k]); }); });
      }
      return out;
    };
    var INPUT = { house_number: 'inputmode="numeric" maxlength="6"', house_addition: 'maxlength="6"', postal_code: 'maxlength="12"' };
    function drawAddr(cc, keep) {
      var f = fmtOf(cc), box = $('[data-addr]', dform), old = keep || {};
      box.innerHTML = f.rows.map(function (row) {
        return '<div class="ck-row ck-row--' + row.length + '">' + row.map(function (k) {
          var label = f.labels[k] + (f.require.indexOf(k) < 0 && k !== 'line2' && k !== 'house_addition' ? ' ' + T('(optional)') : '');
          var ac = (f.autocomplete || {})[k] ? ' autocomplete="' + f.autocomplete[k] + '"' : (k === 'house_number' || k === 'house_addition' ? ' autocomplete="off"' : '');
          var ph = k === 'postal_code' && f.example ? ' placeholder="' + esc(f.example) + '"' : '';
          var ctl = k === 'region' && f.regions
            ? '<select name="region"' + ac + '><option value="">' + esc(T('Choose')) + '</option>' + f.regions.map(function (r) { return '<option value="' + esc(r[0]) + '">' + esc(r[1]) + '</option>'; }).join('') + '</select>'
            : '<input name="' + k + '"' + ac + ph + ' ' + (INPUT[k] || 'maxlength="150"') + (f.require.indexOf(k) >= 0 ? ' required' : '') + '>';
          return '<label class="ck-field ck-f-' + k + '"><span>' + esc(label) + '</span>' + ctl + '<small class="ck-err" data-err="' + k + '"></small></label>';
        }).join('') + '</div>';
      }).join('');
      Object.keys(old).forEach(function (k) { setv(k, old[k]); });
      bindLookup();
    }
    // a saved address (street, address2 …) into the fields of its country
    function setAddr(a) {
      a = a || {};
      var cs = $('[name=country]', dform), cc = a.country && cfg.countries.indexOf(a.country) >= 0 ? a.country : country();
      if (cs) cs.value = cc;
      var f = fmtOf(cc), split = f.rows.some(function (r) { return r.indexOf('street_name') >= 0; });
      var v = { postal_code: a.postal_code, city: a.city, region: a.region, district: a.district, line2: a.address2 };
      if (split) {
        if (a.street_name) { v.street_name = a.street_name; v.house_number = a.house_number; v.house_addition = a.house_addition; }
        else { var m = /^(.*?)[\s,]+(\d{1,6})\s*[-\s/]?\s*([a-zA-Z0-9]{0,6})\s*$/.exec(a.street || ''); v.street_name = m ? m[1] : a.street; v.house_number = m ? m[2] : ''; v.house_addition = m ? m[3] : ''; }
      } else v.line1 = a.street;
      drawAddr(cc, v);
    }
    // the address as its country writes it (like lines() in address-formats.js)
    function addrLines(a) {
      var cc = a.country || '', out = [a.street, a.address2, a.district].filter(Boolean), reg = a.region || '';
      var f = AF[cc];
      if (['US', 'CA', 'AU', 'IN'].indexOf(cc) >= 0) out.push([a.city, [reg, a.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', '));
      else if (cc === 'GB' || cc === 'IE') out.push(a.city, reg, a.postal_code);
      else if (f && !f.rows.some(function (r) { return r.indexOf('street_name') >= 0; })) {
        // the rows of the country's form (like rowLines() in address-formats.js)
        var rn = f.regions ? (f.regions.filter(function (x) { return x[0] === reg; })[0] || [])[1] : ''; // "13" → "Tokyo"
        var val = { line1: a.street, line2: a.address2, district: a.district, city: a.city, region: rn || reg, postal_code: a.postal_code };
        out = f.rows.map(function (row) { return row.reduce(function (s, k, i) { return val[k] ? s + (s ? (k === 'region' && row[i - 1] === 'city' && row[0] !== 'postal_code' ? ', ' : ' ') : '') + val[k] : s; }, ''); });
      }
      else { out.push([a.postal_code, a.city].filter(Boolean).join(' ')); if (reg) out.push(reg); }
      out.push(cc);
      return out.filter(Boolean);
    }
    function getAddr() {
      var cc = country(), f = fmtOf(cc), o = { country: cc };
      ['street_name', 'house_number', 'house_addition', 'line1', 'line2', 'district', 'city', 'region', 'postal_code'].forEach(function (k) { if ($('[name=' + k + ']', dform)) o[k] = fv(k); });
      var split = f.rows.some(function (r) { return r.indexOf('street_name') >= 0; });
      var ad = o.house_addition || '';
      o.street = split ? (o.street_name + ' ' + o.house_number + (ad ? (/^\d/.test(ad) ? '-' : (cc === 'NL' ? '' : ' ')) + ad.toUpperCase() : '')).trim() : o.line1;
      o.address2 = o.line2 || '';
      return o;
    }
    // the same checks as the server: required fields of the country and its postal code pattern
    function checkAddr() {
      var f = fmtOf(country()), ok = true;
      f.rows.forEach(function (row) { row.forEach(function (k) {
        var v = fv(k), msg = '';
        if (f.require.indexOf(k) >= 0 && !v) msg = T('Enter your {}', f.labels[k].toLowerCase());
        else if (k === 'postal_code' && v && f.zip && !new RegExp(f.zip, 'i').test(v.replace(/\s+/g, ' '))) msg = T('Enter a valid {}, like {}', f.labels.postal_code.toLowerCase(), f.example);
        else if (k === 'house_number' && v && !/^\d{1,6}[a-zA-Z]?$/.test(v)) msg = T('Enter the house number in digits');
        ok = fieldError(dform, k, msg) && ok;
      }); });
      return ok;
    }
    var lk = 0;
    function lookup() {
      var msg = $('[data-lookup-msg]', dform), area = $('[data-area-msg]', dform);
      if (country() !== 'NL') { if (msg) { msg.textContent = ''; msg.className = 'ck-lookup-msg'; } if (area) area.textContent = ''; return; }
      var pc = fv('postal_code').toUpperCase().replace(/\s+/g, ''), nr = fv('house_number');
      if (!/^[1-9]\d{3}[A-Z]{2}$/.test(pc)) { if (msg) msg.textContent = ''; if (area) area.textContent = ''; return; }
      if (!cfg.lookup || !/^\d+$/.test(nr)) {
        if (cfg.areas_only && area) call('GET', '/shop-api/delivery?postcode=' + pc).then(function (r) { area.textContent = r.delivers ? (r.area ? T('We deliver to {}', r.area) : '') : T('We do not deliver to postal code {} yet.', r.postcode); area.className = 'note ck-area ' + (r.delivers ? 'is-ok' : 'is-bad'); }).catch(function () {});
        return;
      }
      var my = ++lk; msg.textContent = T('Looking up your address…'); msg.className = 'ck-lookup-msg';
      call('GET', '/shop-api/address?postcode=' + pc + '&number=' + encodeURIComponent(nr)).then(function (r) {
        if (my !== lk) return;
        if (area) { area.textContent = r.delivers ? (r.area ? T('We deliver to {}', r.area) : '') : T('We do not deliver to postal code {} yet.', r.postcode); area.className = 'note ck-area ' + (r.delivers ? 'is-ok' : 'is-bad'); }
        if (!r.reachable) { msg.textContent = T('Fill in your street and city yourself.'); return; }
        if (!r.found) { msg.textContent = T('We cannot find this address. Check the postal code and house number.'); msg.className = 'ck-lookup-msg is-bad'; return; }
        setv('street_name', r.street); setv('city', r.city); setv('postal_code', r.postcode);
        fieldError(dform, 'street_name', ''); fieldError(dform, 'city', ''); fieldError(dform, 'postal_code', ''); fieldError(dform, 'house_number', '');
        var real = (r.additions || []).filter(function (x) { return x; });
        msg.textContent = r.street + ' ' + nr + ', ' + r.city + (real.length ? ' · ' + T('Choose an addition: {}', r.additions.map(function (x) { return x || '–'; }).join(', ')) : '');
        msg.className = 'ck-lookup-msg is-ok';
      }).catch(function (e) { if (my === lk) msg.textContent = e.message; });
    }
    var lkTimer;
    function bindLookup() { ['postal_code', 'house_number'].forEach(function (k) { var el = $('[name=' + k + ']', dform); if (el) el.addEventListener('input', function () { clearTimeout(lkTimer); lkTimer = setTimeout(lookup, 350); }); }); }
    var cSel = $('[name=country]', dform);
    // only the countries every product in the cart can be shipped to (dropshipping: the supplier's own shipping; 10 Dec
    // 2026). A country not known yet is asked when it is chosen; the list fills in while the shop asks the rest.
    var shipSeq = 0;
    function shipCountries() {
      var sel = $('[name=country]', dform), items = read();
      if (!sel || !items.length) return;
      var my = ++shipSeq;
      post('/shop-api/ship-countries', { items: items, country: country() }).then(function (r) {
        if (my !== shipSeq || !r || !Array.isArray(r.countries)) return;
        var ok = r.countries, cur = sel.value;
        Array.prototype.forEach.call(sel.options, function (o) { var off = !!o.value && ok.indexOf(o.value) < 0; o.disabled = off; o.hidden = off; });
        var note = $('[data-ship-note]', dform);
        if (!note) { note = document.createElement('p'); note.className = 'note ck-ship-note'; note.setAttribute('data-ship-note', ''); (sel.closest('label') || sel).insertAdjacentElement('afterend', note); }
        note.textContent = !ok.length ? T('The products in your cart cannot be shipped to one country together. Remove one to continue.') : r.limited ? T('Not every product in your cart can be shipped everywhere: you see the countries they can all go to.') : '';
        note.hidden = !note.textContent;
        if (cur && ok.length && ok.indexOf(cur) < 0) { sel.value = ok[0]; sel.dispatchEvent(new Event('change', { bubbles: true })); }
        if (r.checking) setTimeout(function () { if (my === shipSeq && step === 'delivery') shipCountries(); }, 20000);
      }).catch(function () {});
    }
    if (cSel) cSel.addEventListener('change', function (e) { if (e.isTrusted) shipCountries(); });
    if (cSel) cSel.addEventListener('change', function () {
      var a = getAddr();
      drawAddr(country(), { city: a.city, postal_code: a.postal_code, line2: a.line2, region: '' });
      lookup(); acClose();
    });

    // ---------- "Find your address": suggestions from the shop's address service ----------
    var acInput = $('[data-ac-input]', dform), acList = $('[data-ac-list]', dform), acItems = [], acAt = -1, acTimer, acSeq = 0;
    var acSession = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
    function acClose() { if (!acList) return; acList.hidden = true; acList.innerHTML = ''; acItems = []; acAt = -1; acInput.setAttribute('aria-expanded', 'false'); acInput.removeAttribute('aria-activedescendant'); }
    function acDraw() {
      acList.innerHTML = acItems.map(function (s, i) { return '<li role="option" id="ck-ac-' + i + '" data-ac-i="' + i + '"' + (i === acAt ? ' aria-selected="true" class="is-on"' : '') + '>' + esc(s.label) + '</li>'; }).join('');
      acList.hidden = !acItems.length; acInput.setAttribute('aria-expanded', acItems.length ? 'true' : 'false');
      if (acAt >= 0) acInput.setAttribute('aria-activedescendant', 'ck-ac-' + acAt);
    }
    function acFill(a) {
      var cc = a.country && cfg.countries.indexOf(a.country) >= 0 ? a.country : country();
      if (cSel) cSel.value = cc;
      var f = fmtOf(cc), v = { postal_code: a.postal_code, city: a.city, district: a.district, line2: a.line2 };
      if (f.regions && a.region) { var r = f.regions.filter(function (x) { return x[0] === a.region || x[1].toLowerCase() === String(a.region).toLowerCase(); })[0]; v.region = r ? r[0] : ''; } else v.region = a.region;
      if (f.rows.some(function (row) { return row.indexOf('street_name') >= 0; })) { v.street_name = a.street_name; v.house_number = a.house_number; } else v.line1 = a.line1 || [a.street_name, a.house_number].filter(Boolean).join(' ');
      drawAddr(cc, v);
      var missing = f.rows.reduce(function (x, row) { return x.concat(row); }, []).filter(function (k) { return f.require.indexOf(k) >= 0 && !fv(k); })[0];
      var el = $('[name=' + (missing || 'line2') + ']', dform) || $('[name=house_number]', dform);
      if (el) el.focus();
      lookup();
    }
    function acPick(i) {
      var s = acItems[i]; if (!s) return;
      acInput.value = s.label; acClose();
      if (s.address) return acFill(s.address);
      call('GET', '/shop-api/address/place?id=' + encodeURIComponent(s.id) + '&session=' + acSession).then(function (r) { acFill(r.address || {}); acSession = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : acSession + '1'; }).catch(function () {});
    }
    if (acInput) {
      acInput.addEventListener('input', function () {
        clearTimeout(acTimer);
        var q = acInput.value.trim();
        if (q.length < 3) return acClose();
        acTimer = setTimeout(function () {
          var my = ++acSeq;
          call('GET', '/shop-api/address/suggest?q=' + encodeURIComponent(q) + '&country=' + country() + '&session=' + acSession).then(function (r) {
            if (my !== acSeq) return;
            acItems = r.suggestions || []; acAt = -1; acDraw();
          }).catch(function () { acClose(); });
        }, 250);
      });
      acInput.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown' && acItems.length) { e.preventDefault(); acAt = (acAt + 1) % acItems.length; acDraw(); }
        else if (e.key === 'ArrowUp' && acItems.length) { e.preventDefault(); acAt = (acAt - 1 + acItems.length) % acItems.length; acDraw(); }
        else if (e.key === 'Enter' && acItems.length) { e.preventDefault(); acPick(acAt >= 0 ? acAt : 0); }
        else if (e.key === 'Escape') acClose();
      });
      acList.addEventListener('mousedown', function (e) { var li = e.target.closest('[data-ac-i]'); if (li) { e.preventDefault(); acPick(+li.getAttribute('data-ac-i')); } });
      acInput.addEventListener('blur', function () { setTimeout(acClose, 150); });
    }

    function fillDelivery() {
      $$('[name=delivery]', dform).forEach(function (r) { r.checked = r.value === st.delivery; });
      var a = st.address;
      setAddr(a);
      if (a.postal_code) lookup();
      var wrap = $('[data-saved-wrap]', dform), sel = $('[data-saved]', dform);
      var list = (me && me.addresses) || [];
      wrap.hidden = !list.length;
      if (list.length) {
        sel.innerHTML = list.map(function (x, i) { return '<option value="' + i + '">' + esc([x.street, x.postal_code + ' ' + x.city, x.country].join(', ')) + '</option>'; }).join('') + '<option value="new">' + T('New address') + '</option>';
        var match = list.findIndex(function (x) { return x.street === a.street && x.postal_code === a.postal_code; });
        sel.value = match >= 0 ? String(match) : 'new';
      }
      syncDelivery();
      drawWhen();
      shipCountries();
    }
    $('[data-saved]', dform).addEventListener('change', function (e) {
      var x = me && me.addresses[+e.target.value];
      setAddr(x || { country: country() });
      if (x) lookup(); else { var first = $('[data-addr] input', dform); if (first) first.focus(); }
    });
    $$('[name=delivery]', dform).forEach(function (r) { r.addEventListener('change', function () { st.delivery = r.value; syncDelivery(); price(); save(); }); });
    dform.addEventListener('submit', function (e) {
      e.preventDefault();
      st.delivery = ($('[name=delivery]:checked', dform) || {}).value || 'ship';
      if (wbox && !wbox.hidden && cfg.ahead && cfg.ahead.required && !(st.when && st.when !== 'asap')) { fieldError(dform, 'when_day', T('Choose a day and time')); return firstError(dform); }
      if (st.delivery === 'point' && !fieldError(dform, 'point', st.point ? '' : T('Choose a pick-up point'))) return firstError(dform);
      if (st.delivery === 'ship') {
        if (!checkAddr()) return firstError(dform);
        var am = $('[data-area-msg]', dform);
        if (am && /is-bad/.test(am.className)) { fieldError(dform, 'postal_code', am.textContent); return firstError(dform); }
        st.address = getAddr();
      }
      price(); next('delivery');
    });

    // ---------- payment ----------
    var pform = form('payment');
    function fillPayment() {
      var radios = $$('[name=provider]', pform);
      if (st.provider && radios.some(function (r) { return r.value === st.provider; })) radios.forEach(function (r) { r.checked = r.value === st.provider; });
    }
    pform.addEventListener('submit', function (e) {
      e.preventDefault();
      var r = $('[name=provider]:checked', pform);
      if (!fieldError(pform, 'provider', r ? '' : T('Choose how you want to pay'))) return;
      st.provider = r.value; save(); price().then(function () { next('payment'); });
    });
    // the summary shows the payment costs of the method that is picked
    pform.addEventListener('change', function (e) { if (e.target.name === 'provider') { st.provider = e.target.value; save(); price(); } });

    // ---------- check and pay ----------
    var rform = form('review');
    var provider = function () { return cfg.providers.find(function (p) { return p.id === st.provider; }) || cfg.providers[0]; };
    function review() {
      var d = st.details, a = st.address, p = provider();
      var pick = st.delivery === 'pickup' && cfg.pickup;
      $('[data-review]', app).innerHTML =
        '<div class="ck-rev"><div><h3>' + T('Contact') + '</h3><p>' + esc(d.name) + '<br>' + esc(d.email) + (d.phone ? '<br>' + esc(d.phone) : '') + '</p></div><button type="button" class="linklike" data-goto-step="details">' + T('Edit') + '</button></div>' +
        '<div class="ck-rev"><div><h3>' + T('Delivery') + '</h3><p>' + (st.delivery === 'point' && st.point ? esc(cfg.points.label) + ':<br><b>' + esc(st.point.name) + '</b><br>' + esc(st.point.street + ' ' + st.point.number) + '<br>' + esc(st.point.postal_code + ' ' + st.point.city) : pick ? esc(cfg.pickup.label) + (cfg.pickup.address ? '<br>' + esc(cfg.pickup.address) : '') : addrLines(a).map(esc).join('<br>')) + '</p></div><button type="button" class="linklike" data-goto-step="delivery">' + T('Edit') + '</button></div>' +
        (wbox && cfg.ahead && (cfg.ahead.slots || []).length ? '<div class="ck-rev"><div><h3>' + T('When') + '</h3><p>' + esc(whenText()) + '</p></div><button type="button" class="linklike" data-goto-step="delivery">' + T('Edit') + '</button></div>' : '') +
        '<div class="ck-rev"><div><h3>' + T('Payment') + '</h3><p>' + esc(p ? p.name : '') + '</p></div><button type="button" class="linklike" data-goto-step="payment">' + T('Edit') + '</button></div>';
      $('[name=note]', rform).value = st.note || '';
      payLabel();
      var sec = $('.ck-secure', rform); if (sec) sec.hidden = !!(p && p.manual);
      accountUi();
    }
    app.addEventListener('click', function (e) { var b = e.target.closest('[data-goto-step]'); if (b) show(b.getAttribute('data-goto-step')); });
    var ca = $('[name=create_account]', rform);
    if (ca) ca.addEventListener('change', function () { $('[data-create-fields]', rform).hidden = !ca.checked; if (ca.checked) $('[name=password]', rform).focus(); });
    $('[name=note]', rform).addEventListener('input', function (e) { st.note = e.target.value; save(); });
    rform.addEventListener('submit', function (e) {
      e.preventDefault();
      var errEl = $('[data-error]', rform); errEl.hidden = true;
      var terms = $('[name=terms]', rform), create = ca && ca.checked && !me, pw = create ? $('[name=password]', rform).value : '';
      var idc = $('[name=id_check]', rform);
      var ok = (!terms || fieldError(rform, 'terms', terms.checked ? '' : T('Please accept the terms and conditions'))) & (!create || fieldError(rform, 'password', pw.length >= 8 ? '' : T('Choose a password of at least 8 characters'))) &
        (!idc || fieldError(rform, 'id_check', idc.checked ? '' : T('Confirm that you will show your ID at delivery')));
      if (!ok) return firstError(rform);
      var b = $('[data-pay]', rform), label = b.innerHTML; b.disabled = true; b.setAttribute('aria-busy', 'true'); b.textContent = T('Please wait…');
      var captchaToken = window.HemwebCaptcha ? HemwebCaptcha.token(rform) : undefined;   // read now: the widget resets after a send
      var customer = Object.assign({}, st.details, st.delivery === 'ship' ? st.address : {});
      var pt = st.delivery === 'point' && st.point ? { id: st.point.id, postal_code: st.point.postal_code, number: st.point.number, country: st.point.country } : undefined;
      var coinEl = $('[data-coin-pick] input[name="coin"]:checked');   // the coin picked with the crypto method, if any
      post('/shop-api/checkout', { items: read(), customer: customer, delivery: st.delivery, point: pt, provider: (provider() || {}).id, coin: coinEl ? coinEl.value : undefined, note: st.note || '', when: wbox && st.when ? st.when : undefined, terms: terms ? terms.checked : undefined,
        create_account: create, password: pw || undefined, marketing: create && $('[name=marketing]', rform).checked, id_check: idc ? idc.checked : undefined, captcha: captchaToken })
        .then(function (r) { location.href = r.redirect || r.checkoutUrl || r.orderUrl; })
        .catch(function (err) {
          errEl.textContent = err.message; errEl.hidden = false; b.disabled = false; b.removeAttribute('aria-busy'); b.innerHTML = label;
          if (err.status === 409 || err.status === 403) price();
        });
    });

    // ---------- start ----------
    // back from a sign-in with Google, Microsoft or Apple that did not work: say why, above the checkout (10 Dec 2026)
    (function () {
      var q = new URLSearchParams(location.search), e = q.get('error');
      if (!e) return;
      var p = document.createElement('p'); p.className = 'form-error ck-signin-error'; p.setAttribute('role', 'alert');
      p.textContent = T('Signing in did not work: {}', e.slice(0, 300));
      app.insertBefore(p, app.firstChild);
      q.delete('error'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
    })();
    accountUi();
    price().then(function () {
      var want = (location.hash || '').slice(1);
      show(STEPS.indexOf(want) >= 0 ? want : 'cart', 'replace');
    });
  })();

  // ======================= account pages =======================
  var acct = $('[data-account-page]');
  if (acct) (function () {
    var nextUrl = acct.getAttribute('data-next') || '/account';
    var data = {}; try { data = JSON.parse(acct.getAttribute('data-account') || '{}'); } catch (e) {}
    var f = function (name) { return $('[data-account-form="' + name + '"]', acct); };
    var vals = function (form) { var o = {}; $$('input, select, textarea', form).forEach(function (i) { if (i.name) o[i.name] = i.type === 'checkbox' ? i.checked : i.value.trim ? (i.type === 'password' ? i.value : i.value.trim()) : i.value; }); return o; };
    function handle(name, fn) {
      var form = f(name); if (!form) return;
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var err = $('[data-error]', form), ok = $('[data-ok]', form), b = $('button:not([type=button])', form);
        if (err) err.hidden = true; if (ok) ok.hidden = true;
        b.disabled = true;
        Promise.resolve().then(function () { return fn(vals(form), form); }).then(function (msg) {
          if (msg && ok) { ok.textContent = msg; ok.hidden = false; }
        }).catch(function (x) { if (err) { err.textContent = x.message; err.hidden = false; } }).then(function () { b.disabled = false; });
      });
    }
    var need = function (cond, msg) { if (!cond) throw new Error(msg); };
    handle('login', function (v, form) { need(EMAIL.test(v.email) || (form.hasAttribute('data-names') && v.email.length >= 2 && v.email.indexOf('@') < 0), form.hasAttribute('data-names') ? T('Enter your email address or name') : T('Enter a valid email address')); need(v.password, T('Enter your password')); return post('/shop-api/account/login', v).then(function () { location.href = nextUrl; }); });
    handle('register', function (v) { need(v.name, T('Enter your name')); need(EMAIL.test(v.email), T('Enter a valid email address')); need(v.password.length >= 8, T('Choose a password of at least 8 characters')); return post('/shop-api/account/register', v).then(function () { location.href = nextUrl; }); });
    handle('forgot', function (v) { need(EMAIL.test(v.email), T('Enter a valid email address')); return post('/shop-api/account/forgot', v).then(function () { return T('We sent you an email with a link, if there is an account for this address.'); }); });
    handle('reset', function (v) { need(v.password.length >= 8, T('Choose a password of at least 8 characters')); return post('/shop-api/account/reset', v).then(function () { location.href = '/account'; }); });
    handle('details', function (v) { return call('PUT', '/shop-api/account', { name: v.name, phone: v.phone, marketing: v.marketing }).then(function () { return T('Saved'); }); });
    handle('password', function (v, form) { need(v.password.length >= 8, T('Choose a password of at least 8 characters')); return post('/shop-api/account/password', v).then(function () { $$('input', form).forEach(function (i) { i.value = ''; }); return T('Your password has been changed.'); }); });
    handle('address', function (v) {
      need(v.street, T('Enter your street and number')); need(v.postal_code, T('Enter your postal code')); need(v.city, T('Enter your city'));
      return call('PUT', '/shop-api/account', { addresses: [v].concat(data.addresses || []) }).then(function () { location.reload(); });
    });
    handle('delete', function (v) { if (!window.confirm(T('Delete your account? This cannot be undone.'))) return; return call('DELETE', '/shop-api/account', v).then(function () { location.href = '/'; }); });
    acct.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-show-forgot') || b.hasAttribute('data-show-login')) { var fg = b.hasAttribute('data-show-forgot'); f('login').hidden = fg; f('forgot').hidden = !fg; $('input', fg ? f('forgot') : f('login')).focus(); }
      if (b.hasAttribute('data-logout')) post('/shop-api/account/logout', {}).then(function () { location.href = '/'; });
      if (b.hasAttribute('data-verify-again')) post('/shop-api/account/verify-again', {}).then(function () { b.replaceWith(document.createTextNode(T('We sent the link again.'))); });
      if (b.hasAttribute('data-remove-address')) {
        var i = +b.getAttribute('data-remove-address');
        call('PUT', '/shop-api/account', { addresses: (data.addresses || []).filter(function (_, k) { return k !== i; }) }).then(function () { location.reload(); });
      }
    });
    if (/[?&]forgot=1/.test(location.search) && f('forgot')) { f('login').hidden = true; f('forgot').hidden = false; }
  })();

  // ======================= order page: clear the cart once ordered, poll while waiting =======================
  var order = $('[data-order]');
  if (order) {
    if (order.hasAttribute('data-clear-cart')) { write([]); try { sessionStorage.removeItem('hw_checkout'); } catch (e) {} }
    if (order.getAttribute('data-status') === 'pending_payment' && !order.querySelector('.bank-box')) {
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
  // ======================= age question (shops with a minimum age) =======================
  var gate = $('[data-age-gate]');
  if (gate && !/(?:^|;\s*)hw_age=1/.test(document.cookie)) {
    gate.hidden = false; document.documentElement.classList.add('age-open');
    var yes = $('[data-age-yes]', gate); if (yes) yes.focus();
    gate.addEventListener('click', function (e) {
      if (e.target.closest('[data-age-yes]')) {
        document.cookie = 'hw_age=1; Max-Age=31536000; Path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
        gate.hidden = true; document.documentElement.classList.remove('age-open');
      }
      if (e.target.closest('[data-age-no]')) { var sorry = $('[data-age-sorry]', gate); if (sorry) sorry.hidden = false; }
    });
  }
  // ======================= a select that submits its form (sorting the products) =======================
  document.addEventListener('change', function (e) { if (e.target.matches && e.target.matches('select[data-autosubmit]') && e.target.form) e.target.form.submit(); });
  // the site's currency is a coin (pepecoin.be: PEP chosen in its currency menu): pay with that coin, preselected (10 Dec 2026)
  function coinOfSite() {
    var k = ''; try { k = (localStorage.getItem('hw-currency') || '').toUpperCase(); } catch (e) { /* no storage */ }
    if (!k || k === 'EUR' || k === 'USD') return;
    var c = $('[data-coin-pick] input[name="coin"][data-symbol="' + k + '"]');
    if (!c) return;
    var pick = c.closest('[data-coin-pick]'), lab = pick && pick.previousElementSibling, r = lab && lab.querySelector('input[name="provider"]');
    if (r && !r.checked) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
    c.checked = true;
  }
  coinOfSite();
  window.addEventListener('hw:currency', coinOfSite);
  // the coin list with the crypto method: a search through names, symbols and networks
  document.addEventListener('input', function (e) {
    if (!e.target.matches || !e.target.matches('[data-coin-search]')) return;
    var box = e.target.closest('[data-coin-pick]'), q = e.target.value.trim().toLowerCase(), n = 0;
    $$('[data-coin-name]', box).forEach(function (l) { var on = !q || l.getAttribute('data-coin-name').indexOf(q) >= 0; l.hidden = !on; if (on) n++; });
    $('[data-coin-none]', box).hidden = n > 0;
  });
  // the coin logos with the crypto method: from hemweb.nl, else this site's /coin-icons, else hidden
  function coinLogo(img) {
    var m = /\/coin-icons\/([a-z0-9]+)$/.exec(img.src);
    if (m && !img.getAttribute('data-local') && img.src.indexOf(location.origin) !== 0) { img.setAttribute('data-local', '1'); img.src = '/coin-icons/' + m[1]; }
    else img.hidden = true;
  }
  $$('[data-coin-icons] img, [data-coin-pick] img').forEach(function (img) {
    img.addEventListener('error', function () { coinLogo(img); });
    if (img.complete && !img.naturalWidth) coinLogo(img);
  });
  count();
})();
