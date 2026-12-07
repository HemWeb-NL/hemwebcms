// HemWeb CMS built-in analytics: one anonymous page view beacon. No cookies, no local storage, no fingerprinting.
(function () {
  'use strict';
  var me = document.currentScript;
  if (me && me.getAttribute('data-dnt') === '1' && (navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true)) return;
  if (navigator.webdriver) return;
  function send() {
    // the time zone (Europe/Amsterdam) puts the visit on the map: a country and a region, never an address
    var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    var body = JSON.stringify({ u: location.pathname + location.search, r: document.referrer, w: window.innerWidth, tz: tz });
    if (navigator.sendBeacon && navigator.sendBeacon('/a/hit', new Blob([body], { type: 'text/plain' }))) return;
    try { fetch('/a/hit', { method: 'POST', body: body, keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'text/plain' } }); } catch (e) {}
  }
  if (document.visibilityState === 'prerender') document.addEventListener('visibilitychange', function once() { if (document.visibilityState === 'visible') { document.removeEventListener('visibilitychange', once); send(); } });
  else send();
  addEventListener('pageshow', function (e) { if (e.persisted) send(); }); // back/forward cache
})();
