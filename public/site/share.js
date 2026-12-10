// HemWeb CMS: the share buttons block (module social). The links work without this script; it shares the address the
// visitor really sees, copies the link and opens the phone's own share menu where there is one.
(function () {
  'use strict';
  if (window.__hwShare) return;
  window.__hwShare = true;
  var NL = /^nl/i.test(document.documentElement.lang || '');
  var T = function (en, nl) { return NL ? nl : en; };

  // the address of this page without the editor's or tracking parameters
  function here() {
    var u = new URL(location.href);
    u.hash = '';
    ['cms_edit', 'cms_theme', 'cms_custom', 'fbclid', 'gclid'].forEach(function (k) { u.searchParams.delete(k); });
    Array.from(u.searchParams.keys()).forEach(function (k) { if (/^utm_/.test(k)) u.searchParams.delete(k); });
    return u.toString();
  }
  function info(box) {
    var what = box.getAttribute('data-share-what');
    return {
      url: what === 'page' ? here() : (box.getAttribute('data-share-url') || here()),
      text: box.getAttribute('data-share-text') || '',
      title: box.getAttribute('data-share-title') || (what === 'page' ? document.title : '')
    };
  }
  var enc = encodeURIComponent;
  var HREF = {
    whatsapp: function (i) { return 'https://wa.me/?text=' + enc(i.text ? i.text + ' ' + i.url : i.url); },
    telegram: function (i) { return 'https://t.me/share/url?url=' + enc(i.url) + (i.text ? '&text=' + enc(i.text) : ''); },
    email: function (i) { return 'mailto:?subject=' + enc(i.title || i.text) + '&body=' + enc(i.text ? i.text + '\n\n' + i.url : i.url); },
    sms: function (i) { return 'sms:?&body=' + enc(i.text ? i.text + ' ' + i.url : i.url); },
    facebook: function (i) { return 'https://www.facebook.com/sharer/sharer.php?u=' + enc(i.url); },
    x: function (i) { return 'https://x.com/intent/tweet?url=' + enc(i.url) + (i.text ? '&text=' + enc(i.text) : ''); },
    linkedin: function (i) { return 'https://www.linkedin.com/sharing/share-offsite/?url=' + enc(i.url); },
    reddit: function (i) { return 'https://www.reddit.com/submit?url=' + enc(i.url) + (i.title || i.text ? '&title=' + enc(i.title || i.text) : ''); },
    bluesky: function (i) { return 'https://bsky.app/intent/compose?text=' + enc(((i.text || i.title || '') + ' ' + i.url).trim()); },
    pinterest: function (i) { return 'https://www.pinterest.com/pin/create/button/?url=' + enc(i.url) + (i.text || i.title ? '&description=' + enc(i.text || i.title) : ''); }
  };

  function note(box, text) {
    var n = box.querySelector('.hw-share-note');
    if (!n) return;
    n.textContent = text;
    clearTimeout(n._t);
    n._t = setTimeout(function () { n.textContent = ''; }, 2500);
  }
  function copy(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (ok, fail) {
      var a = document.createElement('textarea');
      a.value = text; a.setAttribute('readonly', ''); a.style.position = 'fixed'; a.style.opacity = '0';
      document.body.appendChild(a); a.select();
      try { document.execCommand('copy') ? ok() : fail(new Error('copy')); } catch (e) { fail(e); }
      a.remove();
    });
  }

  function init(box) {
    if (box._hw) return; box._hw = true;
    // the real address of the page in every link (a test address, a translation)
    var i = info(box);
    Array.prototype.forEach.call(box.querySelectorAll('a[data-share]'), function (a) {
      var f = HREF[a.getAttribute('data-share')];
      if (f) a.href = f(i);
    });
    var native = box.querySelector('[data-share-native-li]');
    if (native && navigator.share) native.hidden = false;
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-share-copy], [data-share-native]');
      if (!b || !box.contains(b)) return;
      e.preventDefault();
      var x = info(box);
      if (b.hasAttribute('data-share-native')) {
        navigator.share({ title: x.title || undefined, text: x.text || undefined, url: x.url }).catch(function () { /* closed */ });
        return;
      }
      copy(x.url).then(function () {
        b.classList.add('is-done');
        note(box, b.getAttribute('data-done') || T('Link copied', 'Link gekopieerd'));
        setTimeout(function () { b.classList.remove('is-done'); }, 2000);
      }, function () { note(box, x.url); });
    });
  }
  function all() { Array.prototype.forEach.call(document.querySelectorAll('[data-share-box]'), init); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', all); else all();
})();
