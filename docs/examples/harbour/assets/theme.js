// Harbour: the menu button on phones.
document.addEventListener('click', function (e) {
  var b = e.target.closest('.hb-menu');
  if (!b) return;
  var head = b.closest('.hb-head');
  head.classList.toggle('open');
  b.setAttribute('aria-expanded', head.classList.contains('open') ? 'true' : 'false');
});
