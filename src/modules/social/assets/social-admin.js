/* Admin → Social media (module social): small helps on the server-rendered screens, which work without this file too.
   Wired up every time a social screen is shown ('hemweb:screen', src/core/screens.js).
   - the composer: the characters per platform follow the text as it is typed ("Check" still counts exactly);
     the filters of a source apply as soon as one is chosen
   - Automatic: the editor shows only the fields that belong to what is chosen (the source's choices, the weekday
     for weeks, the day of the month for months)
   - forms with data-confirm ask first */
(function () {
  'use strict';
  var seg = window.Intl && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  function count(s) { if (!seg) return Array.from(s).length; var n = 0; var it = seg.segment(s)[Symbol.iterator](); while (!it.next().done) n++; return n; }

  function composer(root) {
    var text = root.querySelector('[data-sp-text]');
    if (text && !text.__sp) {
      text.__sp = true;
      var rows = root.querySelectorAll('tr[data-sp-count]');
      var update = function () {
        var n0 = count(text.value.replace(/\r\n/g, '\n').trim());
        Array.prototype.forEach.call(rows, function (tr) {
          var max = +tr.getAttribute('data-sp-count') || 0, n = n0 + (+tr.getAttribute('data-sp-extra') || 0);
          var td = tr.querySelector('[data-sp-n]');
          if (!td) return;
          td.textContent = td.textContent.replace(/^\s*\d+/, String(n));
          td.classList.toggle('over', !!max && n > max);
        });
      };
      text.addEventListener('input', update);
    }
    Array.prototype.forEach.call(root.querySelectorAll('form.sp-filter select, form.sp-filter input[type="checkbox"]'), function (el) {
      if (el.__sp) return;
      el.__sp = true;
      el.addEventListener('change', function () { var f = el.form; if (f.requestSubmit) f.requestSubmit(); else f.submit(); });
    });
  }

  function schedules(root) {
    var form = root.querySelector('[data-sa-form]');
    if (!form || form.__sa) return;
    form.__sa = true;
    var every = form.querySelector('[data-sa-every]');
    var caption = form.querySelector('textarea[name="caption"]');
    var update = function () {
      var chosen = form.querySelector('input[name="source"]:checked');
      var src = chosen ? chosen.value : '';
      Array.prototype.forEach.call(form.querySelectorAll('[data-sa-src]'), function (fs) {
        var on = fs.getAttribute('data-sa-src') === src;
        fs.hidden = !on;
        if (on && caption) { var d = fs.querySelector('[data-sa-default]'); caption.placeholder = d ? d.textContent : ''; }
      });
      if (!src && caption) caption.placeholder = '';
      var fixed = form.querySelector('[data-sa-fixed]');
      if (fixed) fixed.hidden = !!src;
      var unit = every ? every.value : '';
      Array.prototype.forEach.call(form.querySelectorAll('[data-sa-on]'), function (el) { el.hidden = el.getAttribute('data-sa-on') !== unit; });
    };
    form.addEventListener('change', update);
    update();
  }

  function confirms(root) {
    Array.prototype.forEach.call(root.querySelectorAll('form[data-confirm]'), function (f) {
      if (f.__sc) return;
      f.__sc = true;
      f.addEventListener('submit', function (e) { if (!window.confirm(f.getAttribute('data-confirm'))) { e.preventDefault(); e.stopPropagation(); } });
    });
  }

  document.addEventListener('hemweb:screen', function (e) {
    if (!e.detail || e.detail.module !== 'social') return;
    var root = e.detail.root || document;
    composer(root); schedules(root); confirms(root);
  });
})();
