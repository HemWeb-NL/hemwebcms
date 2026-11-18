// The interactive map of the delivery area (block "Delivery check" with "Show the map").
// Leaflet with the grey background map of PDOK (Kadaster) and the postal code areas we deliver to (CBS, via
// /shop-api/delivery-map.geojson). Without JavaScript, or when the map cannot load, the drawn map (SVG) stays.
(function () {
  'use strict';
  var TILES = 'https://service.pdok.nl/brt/achtergrondkaart/wmts/v2_0/grijs/EPSG:3857/{z}/{x}/{y}.png';
  var NL = document.documentElement.lang && document.documentElement.lang.indexOf('nl') === 0;
  var TXT = NL
    ? { hint: 'Tik om de kaart te gebruiken', hintMouse: 'Klik op de kaart om met scrollen te zoomen', yes: 'we bezorgen hier', no: 'nog niet' }
    : { hint: 'Tap to use the map', hintMouse: 'Click the map to zoom with the scroll wheel', yes: 'we deliver here', no: 'not yet' };

  function start(box) {
    if (!window.L || box.getAttribute('data-ready')) return;
    box.setAttribute('data-ready', '1');
    var L = window.L;
    var focus = (box.getAttribute('data-focus') || '').toLowerCase();
    var pcFocus = box.getAttribute('data-postcode') || '';
    var cs = getComputedStyle(box);
    var rgb = (cs.getPropertyValue('--red-rgb') || '').trim() || '28, 63, 148';
    var ink = (cs.getPropertyValue('--ink') || '').trim() || '#14213d';
    var col = 'rgb(' + rgb + ')';

    fetch(box.getAttribute('data-dmap'), { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (geo) {
        if (!geo || !geo.features || !geo.features.length) return;
        var fallback = box.innerHTML;
        box.classList.add('is-live');
        box.innerHTML = '';
        var el = document.createElement('div');
        el.className = 'dmap-leaflet';
        el.setAttribute('role', 'region');
        el.setAttribute('aria-label', box.getAttribute('data-label') || 'Map');
        box.appendChild(el);
        var touch = L.Browser.mobile || L.Browser.touch && !L.Browser.pointer;
        var map;
        try {
          map = L.map(el, { scrollWheelZoom: false, dragging: !touch, zoomSnap: 0.25, attributionControl: true });
        } catch (e) { box.innerHTML = fallback; box.classList.remove('is-live'); return; }
        map.attributionControl.setPrefix(false);
        L.tileLayer(TILES, {
          minZoom: 8, maxZoom: 18, maxNativeZoom: 19,
          attribution: 'Kaart: <a href="https://www.pdok.nl/" rel="noopener" target="_blank">PDOK / Kadaster</a> · Postcodegebieden: CBS (CC BY 4.0)',
        }).addTo(map);

        function isFocus(p) {
          return (pcFocus && String(p.postcode) === pcFocus) || (!pcFocus && focus && String(p.area || '').toLowerCase() === focus);
        }
        function style(f) {
          var p = f.properties || {};
          if (!p.active) return { color: '#6b7280', weight: 1, opacity: 0.6, fillColor: '#9ca3af', fillOpacity: 0.15, dashArray: '3 3' };
          if (isFocus(p)) return { color: ink, weight: 3, opacity: 1, fillColor: col, fillOpacity: 0.6 };
          return { color: col, weight: 1, opacity: 0.9, fillColor: col, fillOpacity: 0.28 };
        }
        var focusLayers = [];
        var layer = L.geoJSON(geo, {
          style: style,
          onEachFeature: function (f, l) {
            var p = f.properties || {};
            l.bindTooltip('<strong>' + esc(p.area) + '</strong> · ' + esc(p.postcode) + '<br>' + (p.active ? TXT.yes : TXT.no), { sticky: !touch, direction: 'top' });
            if (isFocus(p)) focusLayers.push(l);
            l.on('mouseover', function () { if (p.active) l.setStyle({ fillOpacity: 0.55 }); });
            l.on('mouseout', function () { layer.resetStyle(l); });
          },
        }).addTo(map);

        var active = L.featureGroup(layer.getLayers().filter(function (l) { return l.feature.properties.active; }));
        var bounds = (active.getLayers().length ? active : layer).getBounds();
        map.fitBounds(bounds, { padding: [12, 12] });
        map.setMaxBounds(bounds.pad(0.6));
        if (focusLayers.length) {
          var fb = L.featureGroup(focusLayers).getBounds();
          map.fitBounds(fb, { padding: [30, 30], maxZoom: 12 });
          if (pcFocus) focusLayers[0].openTooltip(fb.getCenter());
          focusLayers.forEach(function (l) { l.bringToFront(); });
        }

        // the page keeps scrolling over the map until you choose to use it (tap or click)
        var hint = document.createElement('p');
        hint.className = 'dmap-hint';
        hint.textContent = touch ? TXT.hint : TXT.hintMouse;
        box.appendChild(hint);
        function wake() {
          if (touch) map.dragging.enable();
          map.scrollWheelZoom.enable();
          box.classList.add('is-awake');
          if (hint.parentNode) hint.parentNode.removeChild(hint);
        }
        map.once('click', wake);
        map.once('zoomstart', function () { if (map._loaded) box.classList.add('is-awake'); });
        el.addEventListener('keydown', function () { wake(); }, { once: true });
        // the map's box can change size (fonts, a phone turning)
        if (window.ResizeObserver) new ResizeObserver(function () { map.invalidateSize(); }).observe(el);
      })
      .catch(function () { /* the drawn map stays */ });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  function init() {
    var boxes = document.querySelectorAll('[data-dmap]');
    for (var i = 0; i < boxes.length; i++) start(boxes[i]);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
