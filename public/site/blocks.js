// HemWeb CMS: behaviour for content blocks on the public site (carousels, maps and YouTube loaded after a click, music, forms).
(function () {
  'use strict';
  // Dutch for the texts of this script (the page language decides)
  var NL = /^nl/i.test(document.documentElement.lang || ''), D = {"Thank you, we received your message.": "Bedankt, we hebben je bericht ontvangen.", "Something went wrong. Please try again.": "Er ging iets mis. Probeer het opnieuw.", "No connection. Please try again.": "Geen verbinding. Probeer het opnieuw.", "Go to": "Ga naar", "Map": "Kaart", "Video": "Video"};
  var T = function (x) { return (NL && D[x]) || x; };

  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- carousels: arrows, dots, keyboard, optional autoplay ----------
  function carousel(track) {
    if (track._hw) return; track._hw = true;
    var box = track.parentNode, nav = box.querySelector('.hw-car-nav'), dots = box.querySelector('[data-car-dots]');
    var items = function () { return Array.prototype.filter.call(track.children, function (c) { return c.offsetWidth > 0; }); };
    var step = function () { var it = items(); return it.length > 1 ? it[1].offsetLeft - it[0].offsetLeft : track.clientWidth; };
    var index = function () { return Math.round(track.scrollLeft / Math.max(1, step())); };
    var pages = function () { return Math.max(1, Math.round((track.scrollWidth - track.clientWidth) / Math.max(1, step())) + 1); };
    var go = function (i) { var n = pages(); i = (i + n) % n; track.scrollTo({ left: i * step(), behavior: reduced ? 'auto' : 'smooth' }); };
    function update() {
      var scrollable = track.scrollWidth > track.clientWidth + 4;
      if (nav) nav.hidden = !scrollable;
      box.classList.toggle('is-scrollable', scrollable);
      if (!dots || !scrollable) return;
      var n = pages(), cur = Math.min(n - 1, index());
      if (dots.children.length !== n) {
        dots.innerHTML = '';
        for (var i = 0; i < n; i++) { var b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-label', T('Go to') + ' ' + (i + 1)); b.setAttribute('data-i', i); dots.appendChild(b); }
      }
      Array.prototype.forEach.call(dots.children, function (b, i) { b.setAttribute('aria-current', i === cur ? 'true' : 'false'); });
    }
    if (nav) nav.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      stop();
      if (b.hasAttribute('data-i')) go(+b.getAttribute('data-i'));
      else go(index() + (b.getAttribute('data-car') === 'next' ? 1 : -1));
    });
    track.addEventListener('keydown', function (e) { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); stop(); go(index() + (e.key === 'ArrowRight' ? 1 : -1)); } });
    var t; track.addEventListener('scroll', function () { clearTimeout(t); t = setTimeout(update, 80); }, { passive: true });
    window.addEventListener('resize', update);
    var timer = null, secs = +track.getAttribute('data-autoplay') || 0;
    function stop() { if (timer) { clearInterval(timer); timer = null; } }
    if (secs && !reduced && !document.body.classList.contains('is-editing')) {
      timer = setInterval(function () { if (track.scrollWidth > track.clientWidth + 4) go(index() + 1); }, secs * 1000);
      ['pointerdown', 'focusin', 'mouseenter'].forEach(function (ev) { track.addEventListener(ev, stop, { passive: true }); });
    }
    update();
  }

  // ---------- maps: only contact the map service after a click ----------
  function mapGate(gate) {
    var btn = gate.querySelector('[data-map-load]');
    if (!btn || btn._hw) return; btn._hw = true;
    btn.addEventListener('click', function () {
      if (document.body.classList.contains('is-editing')) return;
      var f = document.createElement('iframe');
      f.src = gate.getAttribute('data-map-src'); f.title = gate.getAttribute('data-map-title') || T('Map');
      f.loading = 'lazy'; f.referrerPolicy = 'no-referrer-when-downgrade'; f.allowFullscreen = true;
      gate.replaceWith(f);
    });
  }

  // ---------- YouTube: only contact YouTube after a click on the thumbnail ----------
  function youtube(box) {
    var btn = box.querySelector('[data-yt-load]');
    if (!btn || btn._hw) return; btn._hw = true;
    btn.addEventListener('click', function () {
      if (document.body.classList.contains('is-editing')) return;
      var f = document.createElement('iframe');
      f.src = box.getAttribute('data-yt-src'); f.title = box.getAttribute('data-yt-title') || T('Video');
      f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'; f.allowFullscreen = true;
      f.referrerPolicy = 'strict-origin-when-cross-origin';
      box.innerHTML = ''; box.classList.remove('b-video__yt'); box.appendChild(f); f.focus();
    });
  }

  // ---------- music: one track at a time, the next one follows ----------
  function audioList(list) {
    if (list._hw) return; list._hw = true;
    var players = $$('audio', list);
    players.forEach(function (a, i) {
      a.addEventListener('play', function () {
        players.forEach(function (o) { if (o !== a && !o.paused) o.pause(); });
        $$('.b-audio__track', list).forEach(function (li) { li.classList.toggle('is-playing', li.contains(a)); });
      });
      a.addEventListener('ended', function () {
        var li = a.closest('.b-audio__track'); if (li) li.classList.remove('is-playing');
        if (list.hasAttribute('data-next') && players[i + 1]) players[i + 1].play().catch(function () {});
      });
    });
  }

  // ---------- forms: send without leaving the page, show errors next to the fields ----------
  function form(el) {
    if (el._hw) return; el._hw = true;
    var status = el.querySelector('[data-form-status]'), btn = el.querySelector('[type=submit]');
    el.addEventListener('submit', function (e) {
      if (document.body.classList.contains('is-editing')) { e.preventDefault(); return; }
      e.preventDefault();
      $$('.hw-field.has-error', el).forEach(function (x) { x.classList.remove('has-error'); var m = x.querySelector('.hw-field__error'); if (m) m.remove(); });
      var data = {};
      $$('input, select, textarea', el).forEach(function (i) {
        if (!i.name || i.disabled) return;
        if (i.type === 'checkbox') { if (/\[\]$/.test(i.name)) { var k = i.name.slice(0, -2); data[k] = data[k] || []; if (i.checked) data[k].push(i.value); } else data[i.name] = i.checked ? (i.value || 'on') : ''; }
        else if (i.type === 'radio') { if (i.checked) data[i.name] = i.value; else if (!(i.name in data)) data[i.name] = ''; }
        else data[i.name] = i.value;
      });
      btn.disabled = true; el.setAttribute('aria-busy', 'true');
      status.className = 'hw-form__status'; status.textContent = '';
      fetch(el.action, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Hemweb-Lang': document.documentElement.lang || '' }, body: JSON.stringify(data) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (r) {
          if (r.ok) {
            if (r.j.redirect) { location.href = r.j.redirect; return; }
            el.classList.add('is-sent');
            var ok = document.createElement('div'); ok.className = 'hw-form__done'; ok.setAttribute('role', 'status'); ok.tabIndex = -1;
            ok.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor" opacity=".14"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg><p></p>';
            ok.querySelector('p').textContent = r.j.message || T('Thank you, we received your message.');
            el.replaceWith(ok); ok.focus();
            return;
          }
          var errs = r.j.fields || {}, first = null;
          Object.keys(errs).forEach(function (name) {
            var box = el.querySelector('[data-field="' + name + '"]'); if (!box) return;
            box.classList.add('has-error');
            var m = document.createElement('small'); m.className = 'hw-field__error'; m.textContent = errs[name]; box.appendChild(m);
            if (!first) first = box.querySelector('input, select, textarea');
          });
          status.className = 'hw-form__status is-error'; status.textContent = r.j.error || T('Something went wrong. Please try again.');
          if (first) first.focus();
        })
        .catch(function () { status.className = 'hw-form__status is-error'; status.textContent = T('No connection. Please try again.'); })
        .then(function () { btn.disabled = false; el.removeAttribute('aria-busy'); });
    });
  }

  function init(root) {
    $$('[data-carousel]', root).forEach(carousel);
    $$('.b-map__gate', root).forEach(mapGate);
    $$('.b-video__yt', root).forEach(youtube);
    $$('[data-audio-list]', root).forEach(audioList);
    $$('form[data-hw-form]', root).forEach(form);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { init(); }); else init();
  // the CMS editor swaps blocks in place: pick up new ones
  if (window.MutationObserver) new MutationObserver(function (list) { list.forEach(function (m) { Array.prototype.forEach.call(m.addedNodes, function (n) { if (n.nodeType === 1) init(n); }); }); }).observe(document.documentElement, { childList: true, subtree: true });
  window.HemwebBlocks = { init: init };
})();
