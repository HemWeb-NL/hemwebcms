// Interface language of the CMS (English or Dutch). The screens are written in English; in Dutch every
// text, placeholder, tooltip and label is swapped for its translation as it appears on screen.
// User content is never touched: anything inside translate="no", editable fields or form inputs stays as typed.
(function () {
  'use strict';
  var DICT = (window.HEMWEB_I18N && window.HEMWEB_I18N.nl) || {};
  var store = function (k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };
  var lang = 'en';
  var patterns = Object.keys(DICT).filter(function (k) { return k.indexOf('{}') >= 0; }).map(function (k) {
    return [new RegExp('^' + k.split('{}').map(function (s) { return s.replace(/[.*+?^$()|[\]\\]/g, '\\$&'); }).join('(.+?)') + '$'), DICT[k]];
  });
  // the longer pieces, for texts glued together from several pieces ("Stored: x (type a new key…)")
  var pieces = Object.keys(DICT).filter(function (k) { return k.length >= 6 && k.indexOf('{}') < 0; }).sort(function (a, b) { return b.length - a.length; });

  function tr(s) {
    if (lang === 'en' || !s) return s;
    var key = s.trim(); if (!key) return s;
    if (Object.prototype.hasOwnProperty.call(DICT, key)) return s.replace(key, DICT[key]);
    for (var i = 0; i < patterns.length; i++) {
      var m = patterns[i][0].exec(key);
      if (m) { var o = patterns[i][1]; for (var j = 1; j < m.length; j++) o = o.replace('{}', tr(m[j])); return s.replace(key, o); }
    }
    // a known piece at the start or the end of the text
    var out = key, changed = false;
    for (var p = 0; p < pieces.length && pieces[p].length < out.length; p++) {
      var k = pieces[p];
      if (out.indexOf(k) === 0 && /^[\s:·,.(“‘"-]/.test(out.charAt(k.length) || ' ')) { out = DICT[k] + out.slice(k.length); changed = true; }
      else if (out.length > k.length && out.slice(-k.length) === k && /[\s:·,.)”’"-]/.test(out.charAt(out.length - k.length - 1))) { out = out.slice(0, -k.length) + DICT[k]; changed = true; }
    }
    return changed ? s.replace(key, out) : s;
  }
  // the translation of an English text, with {} filled in
  function t(s) { var o = lang === 'en' ? s : (DICT[s] !== undefined ? DICT[s] : s); for (var i = 1; i < arguments.length; i++) o = o.replace('{}', arguments[i]); return o; }

  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  var SKIP = /^(SCRIPT|STYLE|TEXTAREA|CODE|PRE)$/;
  function skip(el) {
    for (var e = el; e && e.nodeType === 1; e = e.parentNode) {
      if (SKIP.test(e.tagName) || e.isContentEditable || e.getAttribute('translate') === 'no' || e.classList.contains('mono') || e.classList.contains('rte-area')) return true;
    }
    return false;
  }
  var busy = false;
  function text(node) {
    var v = node.nodeValue; if (!v || !/[A-Za-z]/.test(v) || skip(node.parentNode)) return;
    var n = tr(v); if (n !== v) node.nodeValue = n;
  }
  function attrs(el) {
    if (skip(el)) return;
    for (var i = 0; i < ATTRS.length; i++) { var a = el.getAttribute(ATTRS[i]); if (a && /[A-Za-z]/.test(a)) { var n = tr(a); if (n !== a) el.setAttribute(ATTRS[i], n); } }
    if (el.tagName === 'INPUT' && (el.type === 'submit' || el.type === 'button') && el.value) { var v = tr(el.value); if (v !== el.value) el.value = v; }
  }
  function walk(root) {
    if (lang === 'en' || !root) return;
    busy = true;
    try {
      if (root.nodeType === 3) { text(root); return; }
      if (root.nodeType !== 1 && root.nodeType !== 11) return;
      if (root.nodeType === 1) attrs(root);
      var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), n;
      while ((n = w.nextNode())) { if (n.nodeType === 3) text(n); else attrs(n); }
    } finally { busy = false; }
  }
  var observer = null;
  function watch() {
    if (observer || lang === 'en') return;
    observer = new MutationObserver(function (list) {
      if (busy) return;
      list.forEach(function (m) {
        if (m.type === 'characterData') walk(m.target);
        else if (m.type === 'attributes') walk(m.target.nodeType === 1 ? m.target : null);
        else Array.prototype.forEach.call(m.addedNodes, walk);
      });
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    walk(document.body);
  }

  window.HemwebLang = {
    t: t, tr: tr, walk: walk,
    get: function () { return lang; },
    // user choice → this browser's last choice → the website's language → the browser's language
    pick: function (user, site) {
      var l = (user && user.ui_lang) || store('hw_ui_lang') || '';
      if (!l) l = (site && site.language === 'nl') || /^nl/i.test(navigator.language || '') ? 'nl' : 'en';
      this.set(l, true, true);
    },
    // auto: a guess (not the user's choice), so it isn't remembered and a later pick can still change it
    set: function (l, quiet, auto) {
      l = l === 'nl' ? 'nl' : 'en';
      var changed = l !== lang;
      lang = l; if (!auto) store('hw_ui_lang', l);
      document.documentElement.lang = l;
      if (l === 'nl') watch(); else if (observer) { observer.disconnect(); observer = null; }
      return changed && !quiet;
    },
  };
  window.HemwebLang.pick(null, null);
})();
