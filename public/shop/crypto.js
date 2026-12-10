// The order page of a crypto payment (Shop → Payments → Kraken): the steps, the time left to pay, choosing a coin,
// copying the amount and the address, paying from a browser wallet on Ethereum (MetaMask, Rabby, Coinbase Wallet…
// through EIP-6963 or window.ethereum), and following the payment until the order is paid. Its own look: crypto.css.
(function () {
  'use strict';
  var box = document.querySelector('[data-crypto]');
  if (!box || box.getAttribute('data-bound')) return;
  box.setAttribute('data-bound', '1');
  // the look, once per page (the shop's themes and other sites alike)
  if (!document.querySelector('link[data-crypto-css]')) {
    var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/shop-assets/crypto.css'; css.setAttribute('data-crypto-css', ''); document.head.appendChild(css);
  }
  var NL = /^nl/i.test(document.documentElement.lang || ''), D = {
    'Copied': 'Gekopieerd', 'Something went wrong': 'Er ging iets mis', 'Time is up': 'De tijd is om',
    'No browser wallet found. Install one (MetaMask, Rabby, Coinbase Wallet) or send it yourself.': 'Geen browserwallet gevonden. Installeer er een (MetaMask, Rabby, Coinbase Wallet) of stuur het zelf.',
    'Switch your wallet to the right network and try again.': 'Zet je wallet op het juiste netwerk en probeer het opnieuw.',
    'You cancelled it in your wallet.': 'Je hebt het geannuleerd in je wallet.', 'Pay with {}': 'Betalen met {}', 'Waiting for your wallet…': 'Wachten op je wallet…',
  };
  var T = function (s, a) { var t = (NL && D[s]) || s; return a === undefined ? t : t.replace('{}', a); };
  // the webshop's own addresses, or a site's own (hemweb.nl: data-pay-url, data-status-url)
  var token = box.getAttribute('data-crypto'), state = box.getAttribute('data-state');
  var payUrl = box.getAttribute('data-pay-url') || '/shop-api/order/' + encodeURIComponent(token) + '/pay';
  var statusUrl = box.getAttribute('data-status-url') || '/shop-api/order/' + encodeURIComponent(token) + '/status';
  function post(body) {
    return fetch(payUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || T('Something went wrong')); return j; }); });
  }
  function fail(e) {
    var el = box.querySelector('[data-wallet-error]');
    if (!el) { el = document.createElement('p'); el.className = 'cx-error'; box.querySelector('.cx-body').appendChild(el); }
    el.hidden = false; el.textContent = (e && e.message) || String(e);
  }
  function busy(b, on) { if (b) { b.disabled = on; b.setAttribute('aria-busy', on ? 'true' : 'false'); } }

  box.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-copy')) {
      // the button keeps its icon: only its text says "Copied" for a moment
      var v = b.getAttribute('data-copy'), lab = b.querySelector('span') || b, old = lab.textContent;
      (navigator.clipboard ? navigator.clipboard.writeText(v) : Promise.reject()).then(function () { lab.textContent = T('Copied'); b.classList.add('is-ok'); setTimeout(function () { lab.textContent = old; b.classList.remove('is-ok'); }, 1600); }).catch(function () {
        var el = b.previousElementSibling; if (el) { var r = document.createRange(); r.selectNodeContents(el); var s = getSelection(); s.removeAllRanges(); s.addRange(r); }
      });
      return;
    }
    var act = b.hasAttribute('data-coin') ? { action: 'coin', coin: b.getAttribute('data-coin') } : b.hasAttribute('data-simulate') ? { action: 'simulate' } : null;
    if (act) { busy(b, true); box.classList.add('is-busy'); post(act).then(function () { location.reload(); }).catch(function (err) { busy(b, false); box.classList.remove('is-busy'); fail(err); }); return; }
    if (b.hasAttribute('data-wallet')) payWithWallet(b);
  });

  // ---- coin logos come from hemweb.nl; when that fails, from the site's own logo route, then nothing
  function iconFailed(img) {
    var m = /\/coin-icons\/([a-z0-9]+)$/.exec(img.src || '');
    if (m && !img.getAttribute('data-local') && img.src !== location.origin + '/coin-icons/' + m[1]) { img.setAttribute('data-local', '1'); img.src = '/coin-icons/' + m[1]; }
    else img.style.visibility = 'hidden';
  }
  box.addEventListener('error', function (e) { if (e.target && e.target.tagName === 'IMG') iconFailed(e.target); }, true);
  // the ones that failed before this script ran
  Array.prototype.forEach.call(box.querySelectorAll('img'), function (img) { if (img.complete && !img.naturalWidth) iconFailed(img); });

  // ---- searching the coins
  var find = box.querySelector('[data-coin-search]');
  if (find) find.addEventListener('input', function () {
    var q = find.value.trim().toLowerCase(), any = false;
    Array.prototype.forEach.call(box.querySelectorAll('.cx-coin[data-find]'), function (b) { var on = !q || b.getAttribute('data-find').indexOf(q) >= 0; b.hidden = !on; any = any || on; });
    var none = box.querySelector('[data-coin-none]'); if (none) none.hidden = any;
  });

  // ---- the time left to pay: minutes and seconds, and a bar that runs down
  var timer = box.querySelector('[data-timer]');
  if (timer) {
    var until = Date.parse(timer.getAttribute('data-deadline')), from = Date.parse(timer.getAttribute('data-created')) || (until - 30 * 60e3);
    var text = timer.querySelector('[data-timer-text]'), bar = timer.querySelector('[data-timer-bar]');
    var tickClock = function () {
      var ms = until - Date.now(), s = Math.max(0, Math.round(ms / 1000));
      text.textContent = s ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : T('Time is up');
      bar.style.width = Math.max(0, Math.min(100, (ms / (until - from)) * 100)) + '%';
      timer.classList.toggle('is-low', ms < 5 * 60e3);
      if (ms <= 0) { setTimeout(function () { location.reload(); }, 2500); return; }
      setTimeout(tickClock, 1000);
    };
    tickClock();
  }

  // ---- follow the payment: reload when the order or the payment's step changes
  var started = Date.now();
  (function poll() {
    var wait = Date.now() - started < 10 * 60e3 ? 8000 : 30000;
    setTimeout(function () {
      if (document.hidden) return poll();
      fetch(statusUrl, { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (j) {
        var now = j.payment ? j.payment.status + (j.payment.expired ? '-expired' : '') : null;
        if (j.status && j.status !== 'pending_payment') return location.reload();
        if (now && now !== state) return location.reload();
        poll();
      }).catch(poll);
    }, wait);
  })();

  // ---- a browser wallet on Ethereum (EIP-1193), found through EIP-6963 or window.ethereum
  var wbox = box.querySelector('[data-evm]'), wbtn = box.querySelector('[data-wallet]');
  if (!wbox || !wbtn) return;
  var evm; try { evm = JSON.parse(wbox.getAttribute('data-evm')); } catch (e) { return; }
  var wallets = [];
  window.addEventListener('eip6963:announceProvider', function (ev) {
    var d = ev.detail; if (!d || !d.provider || wallets.some(function (w) { return w.provider === d.provider; })) return;
    wallets.push(d); show();
  });
  try { window.dispatchEvent(new Event('eip6963:requestProvider')); } catch (e) { /* old browser */ }
  function show() {
    wbtn.hidden = false;
    if (wallets.length > 1 && !wbox.querySelector('[data-wallet-i]')) {
      wallets.forEach(function (w, i) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'cx-btn cx-btn-main'; b.setAttribute('data-wallet', ''); b.setAttribute('data-wallet-i', String(i));
        if (w.info && w.info.icon && /^data:image\//.test(w.info.icon)) { var img = new Image(20, 20); img.src = w.info.icon; img.alt = ''; b.appendChild(img); }
        b.appendChild(document.createTextNode(' ' + T('Pay with {}', (w.info && w.info.name) || 'wallet')));
        wbox.insertBefore(b, wbtn);
      });
      wbtn.hidden = true;
    }
  }
  setTimeout(function () { if (!wallets.length && window.ethereum) show(); }, 400);
  function units(amount, d) {
    var p = String(amount).split('.'), f = (p[1] || '') + new Array(d + 1).join('0');
    return '0x' + (BigInt(p[0] || '0') * (BigInt(10) ** BigInt(d)) + BigInt(f.slice(0, d) || '0')).toString(16);
  }
  function payWithWallet(b) {
    var i = b.getAttribute('data-wallet-i'), w = i !== null ? wallets[+i] : wallets[0];
    var eth = (w && w.provider) || window.ethereum;
    if (!eth) return fail(new Error(T('No browser wallet found. Install one (MetaMask, Rabby, Coinbase Wallet) or send it yourself.')));
    var chain = '0x' + Number(evm.chain).toString(16), from, label = b.innerHTML;
    busy(b, true); b.textContent = T('Waiting for your wallet…');
    eth.request({ method: 'eth_requestAccounts' }).then(function (acc) {
      from = acc && acc[0];
      return eth.request({ method: 'eth_chainId' });
    }).then(function (c) {
      if (String(c).toLowerCase() === chain) return null;
      return eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain }] }).then(function () { return eth.request({ method: 'eth_chainId' }); }).then(function (c2) {
        if (String(c2).toLowerCase() !== chain) throw new Error(T('Switch your wallet to the right network and try again.'));
      });
    }).then(function () {
      var tx = evm.token
        ? { from: from, to: evm.token, value: '0x0', data: '0xa9059cbb' + evm.to.slice(2).toLowerCase().padStart(64, '0') + units(evm.amount, evm.decimals).slice(2).padStart(64, '0') }
        : { from: from, to: evm.to, value: units(evm.amount, evm.decimals) };
      return eth.request({ method: 'eth_sendTransaction', params: [tx] });
    }).then(function (hash) {
      return post({ action: 'wallet', tx: hash }).catch(function () {}).then(function () { location.reload(); });
    }).catch(function (err) {
      busy(b, false); b.innerHTML = label;
      fail(err && err.code === 4001 ? new Error(T('You cancelled it in your wallet.')) : err && err.code === 4902 ? new Error(T('Switch your wallet to the right network and try again.')) : err);
    });
  }
})();
