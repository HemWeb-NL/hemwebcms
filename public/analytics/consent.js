// Consent banner + Google Analytics 4 (Consent Mode v2). gtag.js is only loaded after the visitor accepts.
(function () {
  'use strict';
  // Dutch for the texts of this script (the page language decides)
  var NL = /^nl/i.test(document.documentElement.lang || ''), D = {"We use analytics cookies. Is that okay?": "We gebruiken analytische cookies. Is dat goed?", "Cookie settings": "Cookie-instellingen", "Accept": "Accepteren", "Decline": "Weigeren", "Privacy statement": "Privacyverklaring"};
  var T = function (x) { return (NL && D[x]) || x; };

  var me = document.currentScript;
  if (!me) return;
  var GA = me.getAttribute('data-ga'), needConsent = me.getAttribute('data-consent') !== '0';
  var text = me.getAttribute('data-text') || T('We use analytics cookies. Is that okay?'), privacy = me.getAttribute('data-privacy');
  var KEY = 'hw_consent_v1';
  var read = function () { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } };
  var write = function (v) { try { localStorage.setItem(KEY, JSON.stringify({ analytics: v, at: Date.now() })); } catch (e) {} };

  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = window.gtag || gtag;
  gtag('consent', 'default', { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', wait_for_update: 500 });

  var loaded = false;
  function load() {
    if (loaded || !/^G-[A-Z0-9]+$/.test(GA)) return;
    loaded = true;
    gtag('consent', 'update', { analytics_storage: 'granted' });
    var s = document.createElement('script');
    s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GA);
    document.head.appendChild(s);
    gtag('js', new Date());
    gtag('config', GA, { anonymize_ip: true });
  }
  function revoke() {
    gtag('consent', 'update', { analytics_storage: 'denied' });
    // remove Google Analytics cookies on this domain
    document.cookie.split(';').forEach(function (c) {
      var n = c.split('=')[0].trim();
      if (/^_ga/.test(n)) { var host = location.hostname.split('.'); for (var i = 0; i < host.length; i++) document.cookie = n + '=; Max-Age=0; path=/; domain=.' + host.slice(i).join('.'); document.cookie = n + '=; Max-Age=0; path=/'; }
    });
  }

  var banner;
  function show() {
    if (banner) return;
    banner = document.createElement('div');
    banner.className = 'hw-consent';
    banner.setAttribute('role', 'dialog'); banner.setAttribute('aria-label', T('Cookie settings'));
    banner.innerHTML = '<style>.hw-consent{position:fixed;z-index:95;left:1rem;right:1rem;bottom:1rem;max-width:34rem;margin-left:auto;background:#17191E;color:#e6e8ec;border-radius:14px;padding:1.1rem 1.2rem;box-shadow:0 20px 50px -12px rgba(0,0,0,.5);font:15px/1.5 Figtree,system-ui,sans-serif;border-left:4px solid #E10600}' +
      '.hw-consent p{margin:0 0 .8rem}.hw-consent a{color:#FF3B2F}.hw-consent .b{display:flex;gap:.5rem;flex-wrap:wrap}.hw-consent button{font:700 14px/1 Figtree,system-ui,sans-serif;padding:.65rem 1rem;border-radius:9px;border:1.5px solid #3a3f48;background:transparent;color:#fff;cursor:pointer}' +
      '.hw-consent button.y{background:#E10600;border-color:#E10600}.hw-consent button:focus-visible{outline:2px solid #FF3B2F;outline-offset:2px}</style>' +
      '<p></p><div class="b"><button type="button" class="y">' + T('Accept') + '</button><button type="button" class="n">' + T('Decline') + '</button></div>';
    banner.querySelector('p').textContent = text + ' ';
    if (privacy) { var a = document.createElement('a'); a.href = privacy; a.textContent = T('Privacy statement'); banner.querySelector('p').appendChild(a); }
    banner.querySelector('.y').addEventListener('click', function () { write(true); close(); load(); });
    banner.querySelector('.n').addEventListener('click', function () { write(false); close(); revoke(); });
    document.body.appendChild(banner);
    banner.querySelector('.y').focus({ preventScroll: true });
  }
  function close() { if (banner) { banner.remove(); banner = null; } }

  // "Cookie settings" links in the theme reopen the banner
  document.querySelectorAll('[data-consent-open]').forEach(function (b) { b.hidden = false; b.addEventListener('click', function (e) { e.preventDefault(); show(); }); });
  window.hwConsent = { open: show };

  if (!needConsent) return load();
  var c = read();
  if (c && c.analytics === true) load();
  else if (!c) show();
})();
