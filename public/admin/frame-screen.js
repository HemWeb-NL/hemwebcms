/* HemWeb CMS – for a module's admin page shown in the admin app's frame (#/f/…): tells the admin app where the frame
   is, so its address, title and menu follow. Links to the admin app itself (/admin, /admin#/…) open it in the whole
   window instead of inside the frame. A page that must leave the frame (signed out) sets
   <html data-hemweb-top="/admin#/f/…">. Its tables can be sorted by their headers, as in the admin app (tables.js).
   Outside the frame it does nothing. */
(function () {
  'use strict';
  if (window.parent === window) return;
  var top = document.documentElement.getAttribute('data-hemweb-top');
  if (top && /^\/(?!\/)/.test(top)) { window.top.location.href = top; return; }
  // the admin's sortable tables (tables.js) in this screen too
  var base = (document.currentScript && document.currentScript.src || '/admin/assets/frame-screen.js').replace(/frame-screen\.js.*$/, '');
  if (!window.HemwebTables) {
    var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = base + 'tables.css'; document.head.appendChild(css);
    var js = document.createElement('script'); js.src = base + 'tables.js'; document.head.appendChild(js);
  }
  var tell = function () { try { window.parent.postMessage({ type: 'hemweb:frame', path: location.pathname + location.search, title: document.title }, location.origin); } catch (e) { /* not our admin */ } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tell); else tell();
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.target) return;
    var u = new URL(a.href, location.href);
    if (u.origin === location.origin && (u.pathname === '/admin' || u.pathname === '/admin/')) a.target = '_top';
  });
})();
