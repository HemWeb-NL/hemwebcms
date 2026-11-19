/* Deliveries (module tracking): on the screen of a delivery under way, the phone's location goes to the server every
   few seconds while the screen is open, and the screen is kept awake. */
(function () {
  'use strict';
  var watch = null, lock = null, last = 0;
  function stop() { if (watch !== null && navigator.geolocation) navigator.geolocation.clearWatch(watch); watch = null; if (lock) { try { lock.release(); } catch (e) {} lock = null; } }
  document.addEventListener('hemweb:screen', function (e) {
    stop();
    if (!e.detail || e.detail.module !== 'tracking') return;
    var card = e.detail.root && e.detail.root.querySelector('[data-trip][data-active="1"]');
    if (!card) return;
    var out = card.querySelector('[data-gps]'), id = card.getAttribute('data-trip');
    var say = function (t) { if (out) out.textContent = t; };
    if (!navigator.geolocation) { say('This phone cannot share its location.'); return; }
    try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) { lock = l; }).catch(function () {}); } catch (x) {}
    watch = navigator.geolocation.watchPosition(function (p) {
      var now = Date.now(); if (now - last < 5000) return; last = now;
      fetch('/admin/api/tracking/trips/' + encodeURIComponent(id) + '/position', { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': (window.App && window.App.csrf) || '' },
        body: JSON.stringify({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }) })
        .then(function (r) { say(r.ok ? 'Sharing your location · ' + new Date().toLocaleTimeString() : 'Could not send the location (' + r.status + ')'); })
        .catch(function () { say('No connection: trying again…'); });
    }, function (er) { say(er.code === 1 ? 'Allow location access for this site to share the delivery.' : 'Looking for your location…'); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  });
  window.addEventListener('hashchange', function () { if (!/#\/s\/tracking\/trip\//.test(location.hash)) stop(); });
})();
