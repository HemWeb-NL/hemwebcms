// HemWeb theme behaviour: header shadow + reading progress, mobile menu, reveals, hero words, pointer lights.
(function () {
  'use strict';
  var doc = document.documentElement;
  doc.classList.add('js');
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var editing = document.body.classList.contains('is-editing');

  var head = document.querySelector('[data-head]');
  var bar = document.querySelector('[data-progress]');
  function onScroll() {
    var y = scrollY;
    if (head) head.classList.toggle('is-scrolled', y > 8);
    if (bar) { var max = doc.scrollHeight - innerHeight; bar.style.setProperty('--p', max > 0 ? Math.min(1, y / max) : 0); }
  }
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  var toggle = document.querySelector('[data-nav-toggle]');
  var nav = document.getElementById('site-nav');
  if (toggle && nav) toggle.addEventListener('click', function () {
    var open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', open);
    nav.classList.toggle('is-open', open);
  });

  // Hero headline rises word by word (not while editing: the text must stay editable as is)
  if (!reduce && !editing) document.querySelectorAll('.b-hero h1').forEach(function (h) {
    if (h.children.length) return;
    var words = h.textContent.split(/(\s+)/);
    h.textContent = '';
    var i = 0;
    words.forEach(function (w) {
      if (/^\s+$/.test(w)) { h.appendChild(document.createTextNode(w)); return; }
      var s = document.createElement('span'); s.className = 'w'; s.textContent = w; s.style.animationDelay = (i++ * 70) + 'ms'; h.appendChild(s);
    });
  });

  var body = document.body.classList;
  if (!reduce && !editing && !body.contains('reveal-none') && 'IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } }); }, { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('main .sec .wrap > *, main .closing__inner > *, main .card').forEach(function (el, i) { el.classList.add('reveal'); el.style.transitionDelay = (i % 4) * 60 + 'ms'; io.observe(el); });
  }

  // Pointer light on cards, the closing band and spotlight heroes; 3D tilt for tilt cards
  var tilt = body.contains('cards-tilt') && !reduce && matchMedia('(hover: hover)').matches;
  document.addEventListener('pointermove', function (e) {
    var t = e.target.closest && e.target.closest('.card, .closing, .b-hero');
    if (!t) return;
    var r = t.getBoundingClientRect();
    t.style.setProperty('--mx', (e.clientX - r.left) + 'px');
    t.style.setProperty('--my', (e.clientY - r.top) + 'px');
    if (tilt && t.classList.contains('card')) {
      t.style.setProperty('--ry', ((e.clientX - r.left) / r.width - .5) * 10 + 'deg');
      t.style.setProperty('--rx', (.5 - (e.clientY - r.top) / r.height) * 10 + 'deg');
    }
  }, { passive: true });
  if (tilt) document.addEventListener('pointerout', function (e) { var t = e.target.closest && e.target.closest('.card'); if (t && !t.contains(e.relatedTarget)) { t.style.setProperty('--rx', '0deg'); t.style.setProperty('--ry', '0deg'); } });
})();
