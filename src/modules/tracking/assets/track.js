/* The customer's tracking page: the driver's position on an OpenStreetMap map, refreshed every 5 seconds. */
(function () {
  'use strict';
  var el = document.querySelector('[data-track-config]'); if (!el) return;
  var cfg = JSON.parse(el.textContent), map = document.querySelector('[data-track-map]'), msg = document.querySelector('[data-track-msg]');
  var Z = 16, timer = null;
  function draw(lat, lng) {
    var n = Math.pow(2, Z), lr = lat * Math.PI / 180;
    var px = (lng + 180) / 360 * n * 256, py = (1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2 * n * 256;
    var W = map.clientWidth, H = map.clientHeight, left = px - W / 2, top = py - H / 2;
    var html = '';
    for (var tx = Math.floor(left / 256); tx <= Math.floor((left + W) / 256); tx++) for (var ty = Math.floor(top / 256); ty <= Math.floor((top + H) / 256); ty++) {
      if (ty < 0 || ty >= n) continue;
      var x = ((tx % n) + n) % n;
      html += '<img class="tile" alt="" src="https://tile.openstreetmap.org/' + Z + '/' + x + '/' + ty + '.png" style="left:' + Math.round(tx * 256 - left) + 'px;top:' + Math.round(ty * 256 - top) + 'px">';
    }
    var keep = msg; map.innerHTML = html + '<span class="trk-pin" style="left:' + Math.round(W / 2) + 'px;top:' + Math.round(H / 2) + 'px"></span>';
    map.appendChild(keep);
  }
  function tick() {
    fetch('/track-api/' + encodeURIComponent(cfg.token), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (s) {
      if (!s) return;
      if (s.status === 'delivered') { msg.textContent = cfg.texts.delivered; msg.hidden = false; clearInterval(timer); return; }
      if (s.lat != null) { draw(s.lat, s.lng); msg.textContent = cfg.texts.updated + ': ' + new Date(s.updated_at).toLocaleTimeString(); }
      else msg.textContent = cfg.texts.waiting;
    }).catch(function () {});
  }
  tick(); timer = setInterval(tick, 5000);
})();
