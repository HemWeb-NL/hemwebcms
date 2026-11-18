/* HemWeb CMS – server-rendered screens of modules (src/core/screens.js), shown in the admin app at #/s/<module>/<path>.
   Links to /admin/screen/… stay in the app, forms are sent with fetch (with the CSRF token), and after every screen
   'hemweb:screen' is fired on document so a module's scripts can wire it up. */
(function () {
  'use strict';
  var App = window.App, esc = App.esc;
  var BASE = '/admin/screen/';
  var current = null; // { root, module }

  // #/s/<module>/<a>/<b>?q → /admin/screen/<module>/<a>/<b>?q, and back
  function urlOf(args, query) {
    var qs = new URLSearchParams(query || {}).toString();
    return BASE + args.map(encodeURIComponent).join('/') + (qs ? '?' + qs : '');
  }
  function hashOf(url) {
    var u = new URL(url, location.origin);
    if (u.pathname.indexOf(BASE) !== 0) return null;
    return '#/s/' + u.pathname.slice(BASE.length).replace(/\/$/, '') + u.search;
  }
  function headers() { var h = { 'X-Hemweb-Screen': '1', Accept: 'text/html' }; if (App.csrf) h['X-CSRF-Token'] = App.csrf; return h; }

  // a file instead of a screen (an export after a form): saved by the browser
  function saveFile(r) {
    var name = (/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(r.headers.get('content-disposition') || '') || [])[1] || 'download';
    return r.blob().then(function (b) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = decodeURIComponent(name);
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    });
  }

  function show(root, r, module) {
    if (r.status === 401) { App.signedOut(); return null; }
    if (/attachment/i.test(r.headers.get('content-disposition') || '')) return saveFile(r).then(function () { return null; });
    var type = r.headers.get('content-type') || '';
    return r.text().then(function (text) {
      if (type.indexOf('json') >= 0) {
        var j = {}; try { j = JSON.parse(text); } catch (e) { /* not JSON after all */ }
        root.innerHTML = '<div class="card"><h2>Could not load this screen</h2><p class="muted">' + esc(j.error || r.statusText) + '</p></div>';
        return;
      }
      // the address after redirects (a form that leads to another screen)
      var h = hashOf(r.url);
      if (h && h !== location.hash) history.replaceState(null, '', h);
      var title = decodeURIComponent(r.headers.get('x-screen-title') || '');
      App.setTitle(title, '');
      root.innerHTML = text;
      root.classList.add('screen');
      current = { root: root, module: module };
      var first = root.querySelector('[autofocus]'); if (first) first.focus();
      document.dispatchEvent(new CustomEvent('hemweb:screen', { detail: { root: root, module: module, path: new URL(r.url, location.origin).pathname } }));
    });
  }

  function load(root, url, module, init) {
    init = init || {};
    init.headers = Object.assign(headers(), init.headers || {});
    init.credentials = 'same-origin';
    root.setAttribute('aria-busy', 'true');
    return fetch(url, init).then(function (r) { return show(root, r, module); })
      .catch(function (e) { root.innerHTML = '<div class="card"><h2>Could not load this screen</h2><p class="muted">' + esc(e.message) + '</p></div>'; })
      .finally(function () { root.removeAttribute('aria-busy'); });
  }
  App.screenReload = function () { if (current) return load(current.root, BASE + location.hash.replace(/^#\/s\//, ''), current.module); };

  App.views.s = { title: '', render: function (root) {
    var args = Array.prototype.slice.call(arguments, 1), query = args.pop();
    if (!args.length) return App.go('#/');
    return load(root, urlOf(args, query), args[0]);
  } };

  // links within a screen: other screens stay in the app; downloads and new tabs go to the browser
  document.addEventListener('click', function (e) {
    if (!current || !current.root.contains(e.target) || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest('a[href]');
    if (!a || a.target || a.hasAttribute('download') || a.hasAttribute('data-native')) return;
    var h = hashOf(a.href);
    if (!h || new URL(a.href, location.origin).origin !== location.origin) return;
    e.preventDefault();
    if (h === location.hash) App.screenReload(); else location.hash = h;
  });

  // forms within a screen: sent with fetch, the answer is the next screen
  document.addEventListener('submit', function (e) {
    if (!current || !current.root.contains(e.target) || e.defaultPrevented) return;
    var form = e.target;
    if (form.target || form.hasAttribute('data-native')) return;
    var action = new URL(form.getAttribute('action') || location.pathname, location.origin);
    if (action.pathname.indexOf(BASE) !== 0) {
      // a form without an action posts to the screen it is on
      if (form.getAttribute('action')) return;
      action = new URL(BASE + location.hash.replace(/^#\/s\//, ''), location.origin);
    }
    e.preventDefault();
    var method = (form.getAttribute('method') || 'GET').toUpperCase();
    var fd = new FormData(form);
    if (e.submitter && e.submitter.name) fd.append(e.submitter.name, e.submitter.value);
    if (method === 'GET') {
      var q = new URLSearchParams(); fd.forEach(function (v, k) { if (typeof v === 'string') q.append(k, v); });
      action.search = q.toString();
      location.hash = hashOf(action.href);
      return;
    }
    var multipart = (form.getAttribute('enctype') || '').toLowerCase() === 'multipart/form-data';
    var body = multipart ? fd : new URLSearchParams(Array.from(fd.entries()).filter(function (x) { return typeof x[1] === 'string'; }));
    var btn = e.submitter; if (btn) btn.disabled = true;
    load(current.root, action.href, current.module, { method: method, body: body }).then(function () { if (btn) btn.disabled = false; window.scrollTo(0, 0); });
  });
})();

/* Framed screens: a module's own admin pages (with their own styles and scripts) in a frame inside the admin app,
   at #/f/<path> (module.admin[].frame). The page in the frame reports where it is (/admin/assets/frame-screen.js), so
   the address, the title and the menu follow it. */
(function () {
  'use strict';
  var App = window.App, esc = App.esc;
  var frame = null;
  // only paths of a module's framed sections may be opened (no other sites, no admin API)
  function allowed(path) {
    var secs = (App.boot && App.boot.sections) || [];
    var bases = secs.filter(function (s) { return s.frame; }).map(function (s) { return s.frameBase || s.frame.split('?')[0]; });
    return /^\/(?!\/)/.test(path) && bases.some(function (b) { return path === b || path.indexOf(b.replace(/\/$/, '') + '/') === 0 || path.indexOf(b + '?') === 0; });
  }
  function pathOf(r) { var qs = new URLSearchParams(r.query || {}).toString(); return '/' + r.args.map(encodeURIComponent).join('/') + (qs ? '?' + qs : ''); }
  // the frame fills the window below the top bar: one scrollbar (the screen's own), the admin page itself does not scroll
  function fit() {
    if (!frame || !frame.isConnected) return;
    var top = frame.getBoundingClientRect().top + window.scrollY;
    frame.style.height = Math.max(320, window.innerHeight - top) + 'px';
  }
  window.addEventListener('resize', fit);
  // the top bar can grow (a long title on a small screen): the frame follows
  if (window.ResizeObserver) { var ro = new ResizeObserver(function () { fit(); }); var watch = function () { var t = document.querySelector('.top'); if (t && !t._hemwebFit) { t._hemwebFit = true; ro.observe(t); } }; } else { var watch = function () {}; }
  App.views.f = { title: '', keep: function (r) { return !!(frame && frame.isConnected && frame.getAttribute('data-at') === pathOf(r)); }, render: function (root) {
    var args = Array.prototype.slice.call(arguments, 1), query = args.pop();
    var qs = new URLSearchParams(query || {}).toString();
    var path = '/' + args.map(encodeURIComponent).join('/') + (qs ? '?' + qs : '');
    if (!allowed(path)) { root.innerHTML = '<div class="card"><h2>This screen does not exist</h2></div>'; return; }
    // the same page is already in the frame (it told us where it went): leave it
    if (frame && frame.isConnected && frame.getAttribute('data-at') === path) return;
    root.innerHTML = '<iframe class="screen-frame" title="Screen" src="' + esc(path) + '"></iframe>';
    root.classList.add('has-frame');
    frame = root.firstChild;
    frame.setAttribute('data-at', path);
    document.documentElement.classList.add('frame-mode');
    fit(); watch();
    App.onLeave(function () { root.classList.remove('has-frame'); document.documentElement.classList.remove('frame-mode'); });
  } };
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !frame || e.source !== frame.contentWindow || !e.data || e.data.type !== 'hemweb:frame') return;
    var path = String(e.data.path || '');
    if (e.data.title) App.setTitle(String(e.data.title).replace(/\s*\|.*$/, ''));
    fit();
    if (!allowed(path) || '#/f' + path === location.hash) return;
    frame.setAttribute('data-at', path);
    // the menu and the address follow the frame; a new entry in the history, so Back goes back in the frame
    location.hash = '#/f' + path;
  });
})();
