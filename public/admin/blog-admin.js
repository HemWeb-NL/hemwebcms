/* Blog editor (src/modules/blog): the toolbar of the text, the cover photo from the media library, delete with a
   question. Wired up every time a blog screen is shown ('hemweb:screen'). */
(function () {
  'use strict';
  function wire(root) {
    var form = root.querySelector('[data-blog-edit]');
    if (form && !form.__blog) {
      form.__blog = true;
      var area = form.querySelector('[data-blog-body]'), store = form.querySelector('textarea[name="body"]');
      // the text goes into the form just before it is sent (this runs before the admin app sends it)
      form.addEventListener('submit', function () { store.value = area.innerHTML; });
      form.querySelectorAll('[data-blog-cmd]').forEach(function (b) {
        b.addEventListener('mousedown', function (e) { e.preventDefault(); });   // keep the selection in the text
        b.addEventListener('click', function () {
          var c = b.getAttribute('data-blog-cmd');
          area.focus();
          if (c === 'h2' || c === 'h3' || c === 'blockquote') {
            var cur = document.queryCommandValue('formatBlock').toLowerCase();
            document.execCommand('formatBlock', false, cur === c ? 'p' : c);
          } else if (c === 'createLink') {
            var url = window.prompt(form.getAttribute('data-link-prompt') || 'Link', 'https://');
            if (url) document.execCommand('createLink', false, url);
          } else if (c === 'image') {
            var sel = window.getSelection(), range = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
            (window.App && App.pickMedia ? App.pickMedia('image') : Promise.resolve(null)).then(function (src) {
              if (!src) return;
              area.focus();
              if (range) { sel.removeAllRanges(); sel.addRange(range); }
              document.execCommand('insertHTML', false, '<figure><img src="' + String(src).replace(/"/g, '&quot;') + '" alt=""></figure><p><br></p>');
            });
          } else if (c === 'code') {
            var t = String(window.getSelection() || '');
            document.execCommand('insertHTML', false, '<code>' + t.replace(/[&<>]/g, function (x) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[x]; }) + '</code>');
          } else document.execCommand(c, false, null);
        });
      });
      // the cover photo
      var cover = form.querySelector('[data-blog-cover]');
      if (cover) {
        var input = cover.querySelector('input[name="cover"]'), clear = cover.querySelector('[data-blog-clear]');
        var show = function (src) {
          var img = cover.querySelector('img');
          if (src) { if (!img) { img = document.createElement('img'); img.alt = ''; cover.insertBefore(img, cover.firstChild); } img.src = src; } else if (img) img.remove();
          input.value = src || ''; clear.hidden = !src;
        };
        cover.querySelector('[data-blog-pick]').addEventListener('click', function () {
          if (window.App && App.pickMedia) App.pickMedia('image').then(function (src) { if (src) show(src); });
        });
        clear.addEventListener('click', function () { show(''); });
      }
    }
    var del = root.querySelector('[data-blog-delete]');
    if (del && !del.__blog) {
      del.__blog = true;
      del.addEventListener('submit', function (e) {
        if (!window.confirm(del.getAttribute('data-confirm') || 'Delete?')) { e.preventDefault(); e.stopImmediatePropagation(); e.stopPropagation(); }
      });
    }
  }
  document.addEventListener('hemweb:screen', function (e) { if (e.detail && e.detail.module === 'blog') wire(e.detail.root || document); });
})();
