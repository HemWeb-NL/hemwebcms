// The order page of a crypto payment (Shop → Payments → Kraken): choose a coin, copy the amount and the address, pay
// from a browser wallet on Ethereum (MetaMask, Rabby, Coinbase Wallet… through EIP-6963 or window.ethereum), a new
// price when the old one ran out, and the page follows the payment until the order is paid.
(function () {
  'use strict';
  var box = document.querySelector('[data-crypto]');
  if (!box || box.getAttribute('data-bound')) return;
  box.setAttribute('data-bound', '1');
  var NL = /^nl/i.test(document.documentElement.lang || ''), D = {
    'Copied': 'Gekopieerd', 'Something went wrong': 'Er ging iets mis', 'left': 'over', 'expired': 'verlopen',
    'No browser wallet found. Install one (MetaMask, Rabby, Coinbase Wallet) or send it yourself.': 'Geen browserwallet gevonden. Installeer er een (MetaMask, Rabby, Coinbase Wallet) of stuur het zelf.',
    'Switch your wallet to Ethereum (mainnet) and try again.': 'Zet je wallet op Ethereum (mainnet) en probeer het opnieuw.',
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
  function fail(e) { var el = box.querySelector('[data-wallet-error]') || box.appendChild(Object.assign(document.createElement('p'), { className: 'form-error' })); el.hidden = false; el.textContent = e.message || String(e); }
  function busy(b, on) { if (b) { b.disabled = on; b.setAttribute('aria-busy', on ? 'true' : 'false'); } }

  box.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-copy')) {
      var v = b.getAttribute('data-copy'), old = b.textContent;
      (navigator.clipboard ? navigator.clipboard.writeText(v) : Promise.reject()).then(function () { b.textContent = T('Copied'); setTimeout(function () { b.textContent = old; }, 1600); }).catch(function () {
        var r = document.createRange(), el = b.previousElementSibling; if (el) { r.selectNodeContents(el); var s = getSelection(); s.removeAllRanges(); s.addRange(r); }
      });
      return;
    }
    var act = b.hasAttribute('data-coin') ? { action: 'coin', coin: b.getAttribute('data-coin') } : b.hasAttribute('data-requote') ? { action: 'requote' } : b.hasAttribute('data-simulate') ? { action: 'simulate' } : null;
    if (act) { busy(b, true); post(act).then(function () { location.reload(); }).catch(function (err) { busy(b, false); fail(err); }); return; }
    if (b.hasAttribute('data-wallet')) payWithWallet(b);
  });

  // ---- the countdown of the price
  var exp = box.querySelector('[data-expires]');
  if (exp) {
    var until = Date.parse(exp.getAttribute('data-expires')), base = exp.textContent;
    try { base = new Date(until).toLocaleTimeString(document.documentElement.lang || undefined, { hour: '2-digit', minute: '2-digit' }); } catch (e) { /* the server's UTC time */ }
    var tickClock = function () {
      var s = Math.round((until - Date.now()) / 1000);
      if (s <= 0) { exp.textContent = base + ' (' + T('expired') + ')'; setTimeout(function () { location.reload(); }, 1500); return; }
      exp.textContent = base + ' (' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') + ' ' + T('left') + ')';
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
        if (now && now !== state && !(state === 'awaiting' && now === 'awaiting-expired' && exp)) return location.reload();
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
    // one button per wallet when there are more
    if (wallets.length > 1 && !wbox.querySelector('[data-wallet-i]')) {
      wallets.forEach(function (w, i) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-ghost-dark'; b.setAttribute('data-wallet', ''); b.setAttribute('data-wallet-i', String(i));
        if (w.info && w.info.icon && /^data:image\//.test(w.info.icon)) { var img = new Image(20, 20); img.src = w.info.icon; img.alt = ''; b.appendChild(img); }
        b.appendChild(document.createTextNode(' ' + T('Pay with {}', (w.info && w.info.name) || 'wallet')));
        wbox.insertBefore(b, wbtn);
      });
      wbtn.hidden = true;
    }
  }
  setTimeout(function () { if (!wallets.length && window.ethereum) show(); }, 400);

  // a decimal amount in the token's smallest units, as hex
  function units(amount, d) {
    var p = String(amount).split('.'), f = (p[1] || '') + new Array(d + 1).join('0');
    return '0x' + (BigInt(p[0] || '0') * (BigInt(10) ** BigInt(d)) + BigInt(f.slice(0, d) || '0')).toString(16);
  }
  function payWithWallet(b) {
    var i = b.getAttribute('data-wallet-i'), w = i !== null ? wallets[+i] : wallets[0];
    var eth = (w && w.provider) || window.ethereum;
    if (!eth) return fail(new Error(T('No browser wallet found. Install one (MetaMask, Rabby, Coinbase Wallet) or send it yourself.')));
    var chain = '0x' + Number(evm.chain).toString(16), from, label = b.textContent;
    busy(b, true); b.textContent = T('Waiting for your wallet…');
    eth.request({ method: 'eth_requestAccounts' }).then(function (acc) {
      from = acc && acc[0];
      return eth.request({ method: 'eth_chainId' });
    }).then(function (c) {
      if (String(c).toLowerCase() === chain) return null;
      return eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain }] }).then(function () { return eth.request({ method: 'eth_chainId' }); }).then(function (c2) {
        if (String(c2).toLowerCase() !== chain) throw new Error(T('Switch your wallet to Ethereum (mainnet) and try again.'));
      });
    }).then(function () {
      var tx = evm.token
        // ERC-20 transfer(address,uint256)
        ? { from: from, to: evm.token, value: '0x0', data: '0xa9059cbb' + evm.to.slice(2).toLowerCase().padStart(64, '0') + units(evm.amount, evm.decimals).slice(2).padStart(64, '0') }
        : { from: from, to: evm.to, value: units(evm.amount, evm.decimals) };
      return eth.request({ method: 'eth_sendTransaction', params: [tx] });
    }).then(function (hash) {
      return post({ action: 'wallet', tx: hash }).catch(function () {}).then(function () { location.reload(); });
    }).catch(function (err) {
      busy(b, false); b.textContent = label;
      fail(err && err.code === 4001 ? new Error(T('You cancelled it in your wallet.')) : err && err.code === 4902 ? new Error(T('Switch your wallet to Ethereum (mainnet) and try again.')) : err);
    });
  }
})();
