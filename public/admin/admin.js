// HemWeb CMS admin core: API, live collaboration client, forms, router, shell, sign-in.
(function () {
  'use strict';
  var App = window.App = { views: {}, csrf: null, user: null, boot: null, socket: null };
  var $ = App.$ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = App.$$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var esc = App.esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  App.money = function (c, cur) { return new Intl.NumberFormat('nl-NL', { style: 'currency', currency: cur || 'EUR' }).format((c || 0) / 100); };
  App.date = function (s) { if (!s) return '–'; var d = typeof s === 'number' ? new Date(s) : new Date(String(s).replace(' ', 'T') + (String(s).length === 19 ? 'Z' : '')); return isNaN(d) ? s : d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }); };
  App.debounce = function (fn, ms) { var t; return function () { var a = arguments, s = this; clearTimeout(t); t = setTimeout(function () { fn.apply(s, a); }, ms); }; };
  App.initials = function (n) { return String(n || '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(function (x) { return x[0].toUpperCase(); }).join(''); };

  // ---------- icons (stroke, 24px) ----------
  var P = {
    calendar: 'M3 5h18v16H3zM3 10h18M8 3v4M16 3v4', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5', euro: 'M18 6a7 7 0 1 0 0 12M4 10h9M4 14h9',
    briefcase: 'M3 7h18v13H3zM8 7V4h8v3M3 13h18', cog: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM8 9h8M8 13h5',
    file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5', menu: 'M4 6h16M4 12h16M4 18h10', pin: 'M12 17v5M9 3h6l-1 6 3 3H7l3-3z', image: 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01',
    cart: 'M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6.2', box: 'M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8', card: 'M3 6h18v12H3zM3 10h18', mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
    list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01', send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z', users: 'M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 20v-2a4 4 0 0 0-3-3.9M16 2.1a4 4 0 0 1 0 7.8',
    shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', key: 'M15 7a4 4 0 1 1-3.9 5H7v3H4v-3H2v-3h9.1A4 4 0 0 1 15 7z', sliders: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
    server: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h.01M7 17h.01', star: 'M12 2l3 7 7 .6-5.3 4.7L18.3 22 12 18l-6.3 4 1.6-7.7L2 9.6 9 9z', text: 'M4 7V4h16v3M9 20h6M12 4v16', grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    megaphone: 'M3 11v3l13 5V6L3 11zM16 9a3 3 0 0 1 0 6', help: 'M9 9a3 3 0 1 1 4 2.8c-.6.3-1 .9-1 1.6V14M12 18h.01M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', home: 'M3 11l9-8 9 8v10H3zM9 21v-6h6v6',
    plus: 'M12 5v14M5 12h14', trash: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14', edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    back: 'M15 18l-6-6 6-6', x: 'M18 6L6 18M6 6l12 12', drag: 'M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01', up: 'M18 15l-6-6-6 6', down: 'M6 9l6 6 6-6', copy: 'M8 8h12v12H8zM4 16V4h12',
    desktop: 'M3 4h18v12H3zM8 20h8M12 16v4', tablet: 'M6 2h12v20H6zM11 18h2', mobile: 'M8 2h8v20H8zM11 18h2', out: 'M9 21H5V3h4M16 17l5-5-5-5M21 12H9', user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    globe: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20', refresh: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5', indent: 'M3 8l4 4-4 4M11 6h10M11 12h10M11 18h10', outdent: 'M7 8l-4 4 4 4M11 6h10M11 12h10M11 18h10',
    lock: 'M5 11h14v10H5zM8 11V8a4 4 0 0 1 8 0v3', chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2', palette: 'M12 22a10 10 0 1 1 10-10c0 2.5-2 3-3.5 3H16a2 2 0 0 0-1.5 3.3A2 2 0 0 1 12 22zM7.5 11.5h.01M10.5 7.5h.01M15.5 8.5h.01', history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3', link: 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
    inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z', bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
    external: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3', download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3', check: 'M20 6L9 17l-5-5', map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14', tag: 'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01',
    video: 'M3 6h13v12H3zM16 10l5-3v10l-5-3z', music: 'M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z', play: 'M7 4l13 8-13 8z', film: 'M3 3h18v18H3zM7 3v18M17 3v18M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4',
    sparkle: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z', alert: 'M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01'
  };
  App.icon = function (n) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + (P[n] || P.file) + '"/></svg>'; };

  // ---------- toasts, modals ----------
  App.toast = function (msg, kind) {
    var t = document.createElement('div');
    t.className = 'toast' + (kind ? ' ' + kind : '');
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(function () { t.remove(); }, kind === 'err' ? 6000 : 3500);
  };
  App.modal = function (title, body, opts) {
    opts = opts || {};
    var o = document.createElement('div');
    o.className = 'overlay';
    o.innerHTML = '<div class="modal' + (opts.wide ? ' wide' : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><div class="modal-head"><h2>' + esc(title) + '</h2><button class="icon-btn right" data-close aria-label="Close">' + App.icon('x') + '</button></div><div class="modal-body"></div>' + (opts.foot ? '<div class="modal-foot">' + opts.foot + '</div>' : '') + '</div>';
    var b = $('.modal-body', o);
    if (typeof body === 'string') b.innerHTML = body; else if (body) b.appendChild(body);
    var close = function () { o.remove(); document.removeEventListener('keydown', onKey); if (opts.onClose) opts.onClose(); };
    var onKey = function (e) { if (e.key === 'Escape') close(); };
    o.addEventListener('mousedown', function (e) { if (e.target === o || e.target.closest('[data-close]')) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(o);
    var f = $('input, select, textarea, button:not([data-close])', b); if (f) setTimeout(function () { f.focus(); }, 30);
    return { el: o, body: b, close: close };
  };
  App.confirm = function (text, okLabel, danger) {
    return new Promise(function (resolve) {
      var m = App.modal('Please confirm', '<p>' + esc(text) + '</p>', { foot: '<button class="btn" data-close>Cancel</button><button class="btn ' + (danger ? 'btn-red' : 'btn-dark') + '" data-ok>' + esc(okLabel || 'OK') + '</button>', onClose: function () { resolve(false); } });
      $('[data-ok]', m.el).addEventListener('click', function () { resolve(true); m.el.remove(); });
    });
  };
  App.prompt = function (title, fields, okLabel) {
    return new Promise(function (resolve) {
      var html = '<form class="form">' + fields.map(function (f) {
        return '<label class="field"><span>' + esc(f.label) + '</span>' + (f.options ? '<select name="' + f.name + '">' + f.options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(f.value) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'
          : '<input name="' + f.name + '" type="' + (f.type || 'text') + '" value="' + esc(f.value || '') + '"' + (f.required ? ' required' : '') + ' placeholder="' + esc(f.placeholder || '') + '">') + (f.hint ? '<small>' + esc(f.hint) + '</small>' : '') + '</label>';
      }).join('') + '<button hidden></button></form>';
      var m = App.modal(title, html, { foot: '<button class="btn" data-close>Cancel</button><button class="btn btn-red" data-ok>' + esc(okLabel || 'Save') + '</button>', onClose: function () { resolve(null); } });
      var form = $('form', m.el);
      var done = function (e) { if (e) e.preventDefault(); if (!form.reportValidity()) return; var out = {}; new FormData(form).forEach(function (v, k) { out[k] = v; }); m.el.remove(); resolve(out); };
      form.addEventListener('submit', done); $('[data-ok]', m.el).addEventListener('click', done);
    });
  };

  // ---------- API ----------
  App.api = function (method, path, body, opts) {
    var headers = { Accept: 'application/json' };
    if (App.csrf) headers['X-CSRF-Token'] = App.csrf;
    var init = { method: method, headers: headers, credentials: 'same-origin' };
    if (body instanceof FormData) init.body = body;
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    return fetch('/admin/api' + path, init).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401 && !(opts && opts.quiet)) { App.signedOut(); }
        if (!r.ok) { var e = new Error(j.error || r.statusText); e.status = r.status; e.data = j; throw e; }
        return j;
      });
    });
  };
  App.busy = function (btn, p) { if (btn) btn.classList.add('busy'); return Promise.resolve(p).finally(function () { if (btn) btn.classList.remove('busy'); }); };
  App.fail = function (e) { App.toast(e.message || String(e), 'err'); throw e; };
  App.can = function (perm) { var p = (App.user && App.user.permissions) || []; return p.indexOf('*') >= 0 || p.indexOf(perm) >= 0; };

  // ---------- live collaboration ----------
  var lives = {};
  function ack(ev, data) {
    return new Promise(function (resolve, reject) {
      if (!App.socket || !App.socket.connected) return reject(new Error('Not connected – changes will be sent once the connection is back'));
      App.socket.timeout(10000).emit(ev, data, function (err, r) {
        if (err) return reject(new Error('The server did not answer in time'));
        if (r && r.error) { var e = new Error(r.error); e.status = r.status; return reject(e); }
        resolve(r);
      });
    });
  }
  /**
   * A live document. Handlers: op(op, info), reset(state, info), presence(peers), stored(), error(e), closed(reason)
   * The DOM is the optimistic layer; `state` always follows the server order.
   */
  function Live(docId, handlers) { this.doc = docId; this.h = handlers || {}; this.state = null; this.version = 0; this.peers = []; this.focusPath = null; lives[docId] = this; }
  Live.prototype.join = function (seed) {
    var self = this;
    return ack('doc:join', { doc: this.doc, seed: seed }).then(function (r) {
      self.state = r.state; self.version = r.version; self.peers = r.peers || []; self.me = r.you; self.color = r.color;
      self.joined = true;
      if (self.h.presence) self.h.presence(self.peers);
      return self;
    });
  };
  Live.prototype.op = function (op) {
    var self = this;
    self.pending = (self.pending || 0) + 1;
    if (self.h.saving) self.h.saving(true);
    return ack('doc:op', { doc: this.doc, op: op }).then(function (r) {
      self.state = HemwebOps.apply(self.state, r.op);
      self.version = r.version;
      if (self.h.op) self.h.op(r.op, { self: true });
      return r;
    }).catch(function (e) {
      if (self.h.error) self.h.error(e); else App.toast(e.message, 'err');
      if (e.status !== 423 && e.status !== 429) self.resync();
      throw e;
    }).finally(function () { self.pending--; if (self.h.saving) self.h.saving(self.pending > 0); });
  };
  Live.prototype.set = function (path, v) { return this.op({ t: 'set', path: path, v: v }); };
  Live.prototype.focus = function (path) {
    var self = this;
    self.focusPath = path;
    clearInterval(self.keep);
    if (App.socket) App.socket.emit('doc:focus', { doc: this.doc, path: path });
    if (path) self.keep = setInterval(function () { if (App.socket) App.socket.emit('doc:focus', { doc: self.doc, path: self.focusPath }); }, 15000);
  };
  Live.prototype.remote = function (m) {
    if (m.version <= this.version) return;
    try { this.state = HemwebOps.apply(this.state, m.op); } catch (e) { return this.resync(); }
    this.version = m.version;
    if (this.h.op) this.h.op(m.op, { by: m.by });
  };
  Live.prototype.resync = function () {
    var self = this;
    return ack('doc:join', { doc: this.doc }).then(function (r) {
      self.state = r.state; self.version = r.version; self.peers = r.peers || [];
      if (self.h.reset) self.h.reset(self.state, { resync: true });
      if (self.h.presence) self.h.presence(self.peers);
    }).catch(function () {});
  };
  Live.prototype.leave = function () {
    clearInterval(this.keep);
    delete lives[this.doc];
    if (App.socket && App.socket.connected) App.socket.emit('doc:leave', { doc: this.doc });
  };
  Live.prototype.others = function () { var me = this.me; return this.peers.filter(function (p) { return p.sid !== me; }); };
  Live.prototype.render = function (block) { return ack('doc:render', { doc: this.doc, block: block }); };
  App.Live = Live;
  App.liveDocs = lives;

  function connectSocket() {
    if (App.socket) return;
    var s = App.socket = io({ transports: ['websocket', 'polling'] });
    s.on('connect', function () {
      setConn('ok');
      Object.keys(lives).forEach(function (k) { if (lives[k].joined) lives[k].resync(); });
    });
    s.on('disconnect', function () { setConn('off'); });
    s.on('connect_error', function (e) { setConn('off'); if (/unauthorized/.test(e.message)) App.signedOut(); });
    s.on('session:ended', function () { App.signedOut('Your session ended. Please sign in again.'); });
    s.on('doc:op', function (m) { var l = lives[m.doc]; if (l) l.remote(m); });
    s.on('doc:reset', function (m) {
      var l = lives[m.doc]; if (!l) return;
      l.state = m.state; l.version = m.version;
      if (l.h.reset) l.h.reset(m.state, m);
      if (m.saved && m.by) App.toast('Saved by ' + m.by, 'info');
      else if (m.by) App.toast(m.by + ' changed this outside the editor; you now see the latest version', 'info');
    });
    s.on('doc:presence', function (m) { var l = lives[m.doc]; if (!l) return; l.peers = m.peers; if (l.h.presence) l.h.presence(m.peers); });
    s.on('doc:stored', function (m) { var l = lives[m.doc]; if (l && l.h.stored) l.h.stored(m); });
    s.on('doc:error', function (m) { App.toast(m.error, 'err'); });
    s.on('doc:closed', function (m) { var l = lives[m.doc]; if (!l) return; delete lives[m.doc]; if (l.h.closed) l.h.closed(m.reason); else App.toast(m.reason, 'err'); });
    s.on('notification', function (m) { App.notif.add(m); });
    s.on('support:me', function (m) { App.chatPresence(m); });
    s.on('notification:read', function (m) { App.notif.synced(m); });
    ['page:changed', 'fixed:changed', 'nav:changed', 'order:created', 'order:updated', 'roles:changed', 'analytics:live', 'theme:changed', 'tests:done', 'update:done'].forEach(function (ev) {
      s.on(ev, function (m) {
        if (ev === 'order:created') App.toast('New order ' + m.number + ' (' + App.money(m.total_cents) + ')', 'info');
        if (ev === 'roles:changed') App.refreshBoot();
        if (ev === 'theme:changed') App.toast(m.by + ' switched the site to the ' + m.name + ' theme', 'info');
        if (App.onEvent) App.onEvent(ev, m);
      });
    });
  }
  function setConn(state) {
    App.conn = state;
    $$('[data-conn]').forEach(function (d) { d.className = 'dot' + (state === 'off' ? ' off' : ''); d.title = state === 'off' ? 'Offline – reconnecting' : 'Live'; });
  }

  /** Avatars of the other people in a document */
  App.avatars = function (peers, meSid) {
    var seen = {};
    return (peers || []).filter(function (p) { if (p.sid === meSid || seen[p.userId + p.sid]) return false; seen[p.userId + p.sid] = 1; return true; })
      .map(function (p) { return '<span class="avatar" style="--c:' + esc(p.color) + '" title="' + esc(p.name) + ' is here">' + esc(App.initials(p.name)) + '</span>'; }).join('');
  };

  /**
   * Binds inputs with data-bind="path.to.value" to a live document.
   * Typing is shared live with everyone in the document; a field someone is typing in is locked for others.
   * Inputs with data-secret are never shared.
   */
  App.bindForm = function (root, live, opts) {
    opts = opts || {};
    var pathOf = function (el) { return el.getAttribute('data-bind').split('.').map(function (s) { return /^\d+$/.test(s) ? +s : s; }); };
    var read = function (el) {
      if (el.type === 'checkbox' && el.hasAttribute('data-bind-array')) {
        return $$('[data-bind="' + el.getAttribute('data-bind') + '"]', root).filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
      }
      if (el.type === 'checkbox') return el.checked;
      if (el.type === 'number') return el.value === '' ? null : +el.value;
      if (el.hasAttribute('data-int')) return el.value === '' ? null : +el.value;
      return el.value;
    };
    var write = function (el, v) {
      if (el.type === 'checkbox' && el.hasAttribute('data-bind-array')) el.checked = Array.isArray(v) && v.indexOf(el.value) >= 0;
      else if (el.type === 'checkbox') el.checked = !!v;
      else el.value = v == null ? '' : v;
    };
    var fill = function (only) {
      $$('[data-bind]', root).forEach(function (el) {
        if (el.hasAttribute('data-secret')) return;
        if (only && !HemwebOps.overlaps(pathOf(el), only)) return;
        if (document.activeElement === el && !only) return;
        var v = HemwebOps.get(live.state, pathOf(el));
        if (document.activeElement === el) return;
        var before = el.type === 'checkbox' ? el.checked : el.value;
        write(el, v);
        var after = el.type === 'checkbox' ? el.checked : el.value;
        if (only && before !== after) { var f = el.closest('.field') || el; f.classList.remove('flash'); void f.offsetWidth; f.classList.add('flash'); }
      });
      if (opts.change) opts.change(live.state);
    };
    var timers = new WeakMap();
    var send = function (el) {
      var path = pathOf(el);
      live.set(path, read(el)).catch(function () {});
    };
    root.addEventListener('input', function (e) {
      var el = e.target.closest('[data-bind]'); if (!el || el.hasAttribute('data-secret')) return;
      clearTimeout(timers.get(el));
      timers.set(el, setTimeout(function () { send(el); }, el.type === 'checkbox' || el.tagName === 'SELECT' ? 0 : 160));
      if (opts.dirty) opts.dirty();
    });
    root.addEventListener('change', function (e) {
      var el = e.target.closest('[data-bind]'); if (!el || el.hasAttribute('data-secret')) return;
      clearTimeout(timers.get(el)); send(el);
    });
    root.addEventListener('focusin', function (e) { var el = e.target.closest('[data-bind]'); if (el && !el.hasAttribute('data-secret')) live.focus(pathOf(el)); });
    root.addEventListener('focusout', function (e) { var el = e.target.closest('[data-bind]'); if (el) { clearTimeout(timers.get(el)); if (!el.hasAttribute('data-secret') && el.type !== 'checkbox') send(el); live.focus(null); } });
    var presence = function (peers) {
      $$('.field.peer', root).forEach(function (f) { f.classList.remove('peer'); f.style.removeProperty('--peer'); var t = $('.peer-tag', f); if (t) t.remove(); });
      $$('[data-bind][data-locked]', root).forEach(function (el) { el.removeAttribute('data-locked'); el.readOnly = false; el.disabled = !!el._disabled; });
      (peers || []).forEach(function (p) {
        if (p.sid === live.me || !p.focus) return;
        $$('[data-bind]', root).forEach(function (el) {
          if (el.getAttribute('data-bind') !== p.focus.join('.')) return;
          var f = el.closest('.field') || el.parentNode;
          f.classList.add('peer'); f.style.setProperty('--peer', p.color);
          if (!$('.peer-tag', f)) { var t = document.createElement('span'); t.className = 'peer-tag'; t.textContent = p.name; f.appendChild(t); }
          el.setAttribute('data-locked', '1');
          if (el.type === 'checkbox' || el.tagName === 'SELECT') { el._disabled = el.disabled; el.disabled = true; } else el.readOnly = true;
        });
      });
      if (opts.presence) opts.presence(peers);
    };
    fill();
    return { fill: fill, presence: presence, op: function (op) { fill(op.t === 'set' ? op.path : null); } };
  };

  /**
   * Opens a shared form document (form:<name>:<key>) seeded with `values`.
   * Returns { live, binder } after joining. Others' unsaved edits come back in live.state.
   */
  App.liveForm = function (docId, root, values, opts) {
    opts = opts || {};
    var binder;
    var live = new Live(docId, {
      op: function (op, info) { if (binder) binder.op(op); if (opts.op) opts.op(op, info); },
      reset: function (st, m) { if (binder) binder.fill(); if (opts.reset) opts.reset(st, m); },
      presence: function (p) { if (binder) binder.presence(p); var a = opts.avatars && $(opts.avatars); if (a) a.innerHTML = App.avatars(p, live.me); },
      closed: function (r) { App.toast(r, 'err'); },
    });
    App.onLeave(function () { live.leave(); });
    return live.join(values).then(function () {
      binder = App.bindForm(root, live, opts);
      binder.presence(live.peers);
      var a = opts.avatars && $(opts.avatars); if (a) a.innerHTML = App.avatars(live.peers, live.me);
      if (JSON.stringify(live.state) !== JSON.stringify(values) && live.others().length) {
        var note = document.createElement('p'); note.className = 'unsaved-note';
        note.textContent = 'Someone else is editing this form: you see their changes that are not saved yet.';
        root.insertBefore(note, root.firstChild);
      }
      return { live: live, binder: binder, saved: function (state) { if (App.socket) App.socket.emit('form:saved', { doc: docId, state: state }); } };
    }).catch(function (e) {
      App.toast('Live editing unavailable: ' + e.message, 'err');
      // degrade: plain form without live sync
      live.state = values; binder = App.bindForm(root, { state: values, set: function (p, v) { HemwebOps.apply(values, { t: 'set', path: p, v: v }); return Promise.resolve(); }, focus: function () {} }, opts);
      return { live: live, binder: binder, saved: function () {} };
    });
  };

  // ---------- router ----------
  var leaveFns = [];
  App.onLeave = function (fn) { leaveFns.push(fn); };
  function runLeave() { var l = leaveFns; leaveFns = []; l.forEach(function (f) { try { f(); } catch (e) {} }); }
  App.go = function (hash) { if (location.hash === hash) route(); else location.hash = hash; };
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var q = {}, i = h.indexOf('?');
    if (i >= 0) { new URLSearchParams(h.slice(i + 1)).forEach(function (v, k) { q[k] = v; }); h = h.slice(0, i); }
    var parts = h.split('/').filter(Boolean).map(decodeURIComponent);
    return { name: parts[0] || 'dashboard', args: parts.slice(1), query: q };
  }
  function route() {
    var r = parseHash();
    // the link in the e-mail about a sign-in from a new device: signed in (e.g. on a phone) or not
    if (r.name === 'device' && r.query.token) return showDevice(r.query.token, r.query.deny === '1');
    if (!App.user) { runLeave(); return r.name === 'reset' && r.query.token ? showReset(r.query.token) : showLogin(r.query.error); }
    if (r.name === 'login' || r.name === 'reset') return App.go('#/');
    // the admin's start (#/): a module's start screen when the site has one (module.adminHome), else the dashboard
    if (!location.hash.replace(/^#\/?/, '') && App.boot && App.boot.home) { history.replaceState(null, '', App.boot.home); return route(); }
    var view = App.views[r.name];
    if (!view) return App.go('#/');
    App.route = r;
    // a view that is already showing this route (a framed screen that navigated itself) stays as it is
    if (view.keep && $('#content') && view.keep(r)) { shell(r.name + '/' + r.args.join('/')); return; }
    // leaving the view that was showing (not before: a view that stays keeps what it set up, e.g. a framed screen)
    runLeave();
    if (view.full) { // full screen views (visual editor)
      $('#app').innerHTML = '';
      return Promise.resolve(view.render.apply(null, [$('#app')].concat(r.args, [r.query]))).catch(showError);
    }
    shell(r.name === 's' || r.name === 'f' ? r.name + '/' + r.args.join('/') : r.name);
    var c = $('#content');
    $('#title').textContent = view.title || '';
    $('#top-actions').innerHTML = '';
    c.innerHTML = '<p class="muted">Loading…</p>';
    Promise.resolve(view.render.apply(null, [c].concat(r.args, [r.query]))).catch(showError);
  }
  function showError(e) { var c = $('#content') || $('#app'); if (e && e.status === 401) return; c.innerHTML = '<div class="card"><h2>Could not load this page</h2><p class="muted">' + esc(e && e.message) + '</p></div>'; }
  App.setTitle = function (t, actions) { var h = $('#title'); if (h) h.textContent = t; if (actions !== undefined) $('#top-actions').innerHTML = actions; };
  window.addEventListener('hashchange', route);

  // ---------- shell ----------
  function shell(active) {
    var app = $('#app');
    if (!$('#content', app)) {
      app.innerHTML = '<div class="shell"><aside class="side" id="side"></aside><div class="side-scrim" id="side-scrim" hidden></div><div class="main"><header class="top"><button class="icon-btn menu-btn" id="menu-btn" aria-label="Menu">' + App.icon('menu') + '</button><h1 id="title"></h1><div class="row right" id="top-actions"></div><div class="top-tools" id="top-tools"></div><span class="dot" data-conn title="Live"></span></header><div class="content" id="content"></div></div></div>';
      // the menu: on a wide screen the button slides it away and back (remembered); on a small one it opens over the
      // page and closes with the button, a tap next to it, Escape or a choice in it
      var wide = window.matchMedia('(min-width: 64.0625rem)'), KEY = 'hemweb.side.closed';
      var shellEl = $('.shell', app), side = $('#side'), scrim = $('#side-scrim'), btn = $('#menu-btn');
      var setOpen = function (on) { side.classList.toggle('open', on); scrim.hidden = !on; btn.setAttribute('aria-expanded', on ? 'true' : 'false'); };
      App.closeMenu = function () { setOpen(false); };
      var closed = false; try { closed = localStorage.getItem(KEY) === '1'; } catch (e) {}
      shellEl.classList.toggle('side-closed', closed);
      btn.setAttribute('aria-controls', 'side');
      btn.addEventListener('click', function () {
        if (wide.matches) {
          closed = !shellEl.classList.contains('side-closed');
          shellEl.classList.toggle('side-closed', closed);
          btn.setAttribute('aria-expanded', closed ? 'false' : 'true');
          try { localStorage.setItem(KEY, closed ? '1' : '0'); } catch (e) {}
        } else setOpen(!side.classList.contains('open'));
      });
      scrim.addEventListener('click', App.closeMenu);
      side.addEventListener('click', function (e) { if (e.target.closest('a[href]') && !wide.matches) App.closeMenu(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && side.classList.contains('open')) App.closeMenu(); });
      (wide.addEventListener ? wide.addEventListener.bind(wide, 'change') : wide.addListener.bind(wide))(function () { App.closeMenu(); });
      setConn(App.conn || 'ok');
      topTools();
    }
    var groups = { AI: ['assistant'], Insights: ['analytics'], Content: ['pages', 'navigation', 'fixed', 'media', 'themes'], Shop: ['orders', 'products', 'customers', 'payments', 'finance', 'shop-settings'], Mail: ['campaigns', 'subscribers', 'mail-templates', 'mail-log', 'mail-settings'], Admin: ['users', 'roles', 'login-providers', 'security', 'tests', 'settings', 'system'] };
    var secs = App.boot.sections, html = '<a class="side-brand" href="#/"><img src="/admin/assets/logo.svg" alt=""><span><b translate="no">' + esc(App.boot.site.name || 'HemWeb CMS') + '</b><small>HemWeb CMS ' + esc(App.boot.version) + '</small></span></a><nav>';
    html += '<a class="nav' + (active === 'dashboard' ? ' on' : '') + '" href="' + (App.boot.home ? '#/dashboard' : '#/') + '">' + App.icon('home') + (App.boot.home ? 'CMS dashboard' : 'Dashboard') + '</a>';
    // a module's section: its own view (#/<id>) or one of its server-rendered screens (#/s/<module><screen>)
    var hrefOf = function (s) { return s.frame ? '#/f' + s.frame : s.screen ? '#/s/' + s.module + s.screen : '#/' + s.id; };
    var isOn = function (s) {
      if (s.frame) {
        var fb = 'f' + s.frame.split('?')[0].replace(/\/$/, '');
        if (!(active === fb || active.indexOf(fb + '/') === 0)) return false;
        // two sections on one page (/admin/inhoud and /admin/inhoud?groep=SEO): the one whose query is in the address
        var q = location.hash.split('?')[1] || '', has = function (x) { var xq = x.frame.split('?')[1]; return !!xq && ('&' + q + '&').indexOf('&' + xq + '&') >= 0; };
        if (s.frame.indexOf('?') >= 0) return has(s);
        return !secs.some(function (o) { return o !== s && o.frame && o.frame.split('?')[0] === s.frame.split('?')[0] && has(o); });
      }
      if (!s.screen) return active === s.id;
      var base = 's/' + s.module + s.screen.replace(/\/$/, '');
      return active === base || active.indexOf(base + '/') === 0 || (s.screen === '/' && active === 's/' + s.module);
    };
    var link = function (s) { return '<a class="nav' + (isOn(s) ? ' on' : '') + '" href="' + esc(hrefOf(s)) + '">' + App.icon(s.icon) + esc(s.label) + (s.id === 'orders' && App.toHandle ? '<span class="badge-n">' + App.toHandle + '</span>' : '') + (s.badge ? '<span class="badge-n">' + esc(s.badge) + '</span>' : '') + '</a>'; };
    // the CMS's groups; a module's section joins one with group: 'Content', 'Insights', 'Mail', … (in order of `order`)
    var inCore = function (s) { return Object.keys(groups).some(function (g) { return groups[g].indexOf(s.id) >= 0 || s.group === g; }); };
    var core = '';
    Object.keys(groups).forEach(function (g) {
      var items = secs.filter(function (s) { return groups[g].indexOf(s.id) >= 0 || (s.module && s.group === g); })
        .sort(function (x, y) { return (x.order || 0) - (y.order || 0); });
      if (!items.length) return;
      core += '<div class="grp">' + g + '</div>' + items.map(link).join('');
    });
    var other = secs.filter(function (s) { return !inCore(s); });
    // sections with a group (module.admin[].group) under that heading, in the order they come; the rest under "Modules"
    var named = [], byGroup = {};
    other.forEach(function (s) { var g = s.group || 'Modules'; if (!byGroup[g]) { byGroup[g] = []; named.push(g); } byGroup[g].push(s); });
    // a module that is what the site is about (module.admin[].pinned) has its groups above the CMS's own
    var pinned = '', rest = '';
    named.forEach(function (g) {
      var part = '<div class="grp">' + esc(g) + '</div>' + byGroup[g].map(link).join('');
      if (byGroup[g].some(function (s) { return s.pinned; })) pinned += part; else rest += part;
    });
    html += pinned + core + rest;
    html += '</nav>';
    $('#side').innerHTML = html;
    if (App.closeMenu) App.closeMenu(); else $('#side').classList.remove('open');
    var who = $('#user-btn .who'); if (who) who.textContent = App.user.name || App.user.email;
  }

  // ---------- top right: notifications, language, the site, the signed-in user ----------
  function initials(u) { var n = String(u.name || u.email || '?').trim().split(/[\s@.]+/).filter(Boolean); return ((n[0] || '?').charAt(0) + (n.length > 1 ? n[1].charAt(0) : '')).toUpperCase(); }
  function closePops(except) { $$('.pop').forEach(function (p) { if (p !== except) { p.hidden = true; var b = document.querySelector('[aria-controls="' + p.id + '"]'); if (b) b.setAttribute('aria-expanded', 'false'); } }); }
  document.addEventListener('click', function (e) { if (!e.target.closest || (!e.target.closest('.pop') && !e.target.closest('[aria-controls]'))) closePops(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePops(); });
  function toggle(btn, pop) { var open = pop.hidden; closePops(pop); pop.hidden = !open; btn.setAttribute('aria-expanded', String(open)); return open; }

  function topTools() {
    var u = App.user, box = $('#top-tools');
    box.innerHTML =
      '<div class="tool"><button class="icon-btn bell" id="notif-btn" aria-haspopup="true" aria-expanded="false" aria-controls="notif-pop" title="Notifications">' + App.icon('bell') + '<span class="badge" id="notif-count" hidden></span></button>' +
        '<div class="pop notif" id="notif-pop" hidden></div></div>' +
      (App.can('support.handle') ? '<button type="button" class="chat-presence" id="chat-presence" aria-pressed="false" hidden title="Visitors of the live chat only see someone online after they switch this on"><span class="dot"></span><span class="cp-txt">Offline for chat</span></button>' : '') +
      App.langSwitch() +
      '<a class="icon-btn" href="/" target="_blank" rel="noopener" title="View site">' + App.icon('external') + '</a>' +
      '<div class="tool"><button class="user-btn" id="user-btn" aria-haspopup="true" aria-expanded="false" aria-controls="user-pop"><span class="avatar" translate="no">' + esc(initials(u)) + '</span><span class="user-txt"><b class="who" translate="no">' + esc(u.name || u.email) + '</b><small>' + esc(u.role || '') + '</small></span></button>' +
        '<div class="pop user-pop" id="user-pop" hidden><div class="pop-head"><b translate="no">' + esc(u.name || u.email) + '</b><small translate="no">' + esc(u.email) + '</small><small>' + esc(u.role || '') + '</small></div>' +
        '<div class="pop-lang"><span>Language</span>' + App.langSwitch() + '</div><a href="#/account">' + App.icon('user') + 'My account</a><a href="/" target="_blank" rel="noopener">' + App.icon('external') + 'View site</a><button type="button" id="logout">' + App.icon('out') + 'Sign out</button></div></div>';
    $('#user-btn').addEventListener('click', function () { toggle(this, $('#user-pop')); });
    $('#user-pop').addEventListener('click', function (e) { if (e.target.closest('a')) closePops(); });
    $('#logout').addEventListener('click', function (e) { e.preventDefault(); App.api('POST', '/auth/logout').finally(function () { App.signedOut(); }); });
    var cp = $('#chat-presence');
    if (cp) cp.addEventListener('click', function () {
      if (!App.socket || !App.socket.connected) return App.toast('Not connected', 'err');
      var on = cp.getAttribute('aria-pressed') !== 'true';
      App.socket.timeout(10000).emit('support:online', { online: on }, function (err, r) {
        if (err || !r || r.error) return App.toast((r && r.error) || 'Not connected', 'err');
        App.chatPresence({ online: r.online, enabled: true });
      });
    });
    App.notif.init();
  }

  // live chat: am I online for visitors? Only after switching it on myself; never just by opening the CMS
  App.chatPresence = function (m) {
    var cp = $('#chat-presence'); if (!cp || !m) return;
    if (m.enabled !== undefined) cp.hidden = !m.enabled && !m.online;
    cp.setAttribute('aria-pressed', String(!!m.online));
    cp.classList.toggle('on', !!m.online);
    cp.querySelector('.cp-txt').textContent = App.t(m.online ? 'Online for chat' : 'Offline for chat');
  };

  // notifications of the signed-in user
  App.notif = (function () {
    var items = [], unread = 0, types = [], mode = 'list';
    var ICON = { orders: 'cart', forms: 'inbox', content: 'file', ai: 'chat', users: 'users', security: 'shield', tests: 'check', updates: 'download', webmail: 'mail' };
    var T = function () { return window.HemwebLang.t.apply(null, arguments); };
    function ago(ts) {
      var t = new Date(String(ts).replace(' ', 'T') + (/[zZ+]/.test(ts) ? '' : 'Z')).getTime(), s = Math.max(0, (Date.now() - t) / 1000);
      if (s < 60) return T('just now');
      if (s < 3600) return T('{} min ago', Math.floor(s / 60));
      if (s < 86400) return T('{} h ago', Math.floor(s / 3600));
      if (s < 172800) return T('yesterday');
      return new Date(t).toLocaleDateString(window.HemwebLang.get() === 'nl' ? 'nl-NL' : 'en-GB', { day: 'numeric', month: 'short' });
    }
    function title(n) { return T.apply(null, [n.title].concat((n.args || []).map(function (a) { return '<b>' + esc(a) + '</b>'; }))); }
    function badge() { var b = $('#notif-count'); if (!b) return; b.hidden = !unread; b.textContent = unread > 99 ? '99+' : String(unread); $('#notif-btn').title = T('Notifications') + (unread ? ' (' + unread + ')' : ''); }
    function draw() {
      var pop = $('#notif-pop'); if (!pop) return;
      var head = '<div class="pop-bar"><b>' + (mode === 'list' ? 'Notifications' : 'Notify me about') + '</b><span class="grow"></span>' +
        (mode === 'list' ? (unread ? '<button class="btn btn-sm btn-ghost" data-n="all">' + App.icon('check') + 'Mark all as read</button>' : '') + '<button class="icon-btn" data-n="settings" title="Notification settings">' + App.icon('sliders') + '</button>'
          : '<button class="btn btn-sm btn-ghost" data-n="list">Back</button>') + '</div>';
      if (mode === 'settings') {
        pop.innerHTML = head + '<div class="pop-body notif-set">' + (types.length ? types.map(function (t) { return '<label class="check"><input type="checkbox" data-type="' + esc(t.type) + '"' + (t.on ? ' checked' : '') + '><span>' + esc(t.label) + '</span></label>'; }).join('') : '<p class="muted small">There is nothing your role can be notified about.</p>') +
          '<p class="muted small">Only for you. You never get a notification about something you did yourself.</p></div>';
        return;
      }
      pop.innerHTML = head + '<div class="pop-body">' + (items.length ? items.map(function (n) {
        return '<a class="notif-item' + (n.read ? '' : ' unread') + '" href="' + (n.link ? esc(n.link) : '#') + '" data-id="' + n.id + '"><span class="ni-icon">' + App.icon(ICON[n.type] || 'bell') + '</span><span class="ni-text"><span class="ni-title" translate="no">' + title(n) + '</span>' +
          (n.body ? '<span class="ni-body" translate="no">' + esc(n.body) + '</span>' : '') + '<span class="ni-time" translate="no">' + esc(ago(n.created_at)) + '</span></span>' + (n.read ? '' : '<span class="ni-dot" aria-label="Unread"></span>') + '</a>';
      }).join('') : '<div class="notif-empty">' + App.icon('bell') + '<p>No notifications yet.</p><p class="muted small">New orders, form messages and changes by others show up here.</p></div>') + '</div>' +
        (items.length ? '<div class="pop-foot"><button class="btn btn-sm btn-ghost" data-n="clear">Clear all</button></div>' : '');
    }
    function read(ids, all) { return App.api('POST', '/notifications/read', all ? { all: true } : { ids: ids }, { quiet: true }).then(function (r) { unread = r.unread; badge(); }).catch(function () {}); }
    function init() {
      var btn = $('#notif-btn'), pop = $('#notif-pop');
      btn.addEventListener('click', function () { if (toggle(btn, pop)) { mode = 'list'; draw(); } });
      pop.addEventListener('click', function (e) {
        var a = e.target.closest('[data-n]'), it = e.target.closest('.notif-item');
        if (a) {
          e.preventDefault(); var n = a.getAttribute('data-n');
          if (n === 'all') { items.forEach(function (x) { x.read = true; }); read(null, true); draw(); }
          if (n === 'settings' || n === 'list') { mode = n; draw(); }
          if (n === 'clear') App.api('DELETE', '/notifications').then(function () { items = []; unread = 0; badge(); draw(); }).catch(App.fail);
          return;
        }
        if (it) {
          var id = +it.getAttribute('data-id'), x = items.find(function (y) { return y.id === id; });
          if (x && !x.read) { x.read = true; read([id]); }
          if (it.getAttribute('href') === '#') e.preventDefault();
          closePops();
        }
      });
      pop.addEventListener('change', function (e) {
        var c = e.target.closest('[data-type]'); if (!c) return;
        var off = $$('[data-type]', pop).filter(function (x) { return !x.checked; }).map(function (x) { return x.getAttribute('data-type'); });
        App.api('PUT', '/notifications/settings', { off: off }).then(function (r) { types = r.types; App.toast(T('Saved')); }).catch(App.fail);
      });
      return App.api('GET', '/notifications', undefined, { quiet: true }).then(function (r) { items = r.items; unread = r.unread; types = r.types; badge(); }).catch(function () {});
    }
    // live, from the server (socket room user:<id>)
    function add(n) {
      items.unshift(n); items = items.slice(0, 40); unread++; badge();
      var pop = $('#notif-pop'); if (pop && !pop.hidden && mode === 'list') draw();
      else App.toast(title(n).replace(/<[^>]+>/g, ''), 'info');
    }
    function synced(m) { unread = m.unread; if (m.cleared) items = []; else if (!unread) items.forEach(function (x) { x.read = true; }); badge(); var pop = $('#notif-pop'); if (pop && !pop.hidden) draw(); }
    return { init: init, add: add, synced: synced };
  })();

  App.refreshBoot = function () {
    return App.api('GET', '/bootstrap').then(function (b) { App.boot = b; App.user = b.user; App.csrf = b.csrf; });
  };
  App.signedOut = function (msg) {
    if (!App.user && !msg) return;
    App.user = null; App.csrf = null;
    if (App.socket) { App.socket.disconnect(); App.socket = null; }
    Object.keys(lives).forEach(function (k) { delete lives[k]; });
    runLeave();
    showLogin(msg);
  };

  // ---------- sign in ----------
  var PROVIDER_ICONS = {
    google: '<svg viewBox="0 0 24 24"><path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.3h6a5 5 0 0 1-2.2 3.3v2.7h3.5c2.1-1.9 3.3-4.7 3.3-8.1z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.5-2.7c-1 .7-2.3 1.1-3.8 1.1a6.6 6.6 0 0 1-6.2-4.6H2.2v2.8A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7.1H2.2a11 11 0 0 0 0 9.8z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.3 1.7l3.1-3.1A11 11 0 0 0 2.2 7.1l3.6 2.8C6.6 7.3 9 5.4 12 5.4z"/></svg>',
    microsoft: '<svg viewBox="0 0 24 24"><path fill="#F25022" d="M2 2h9.5v9.5H2z"/><path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z"/><path fill="#00A4EF" d="M2 12.5h9.5V22H2z"/><path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z"/></svg>',
    apple: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M16.4 12.6c0-2.6 2.1-3.8 2.2-3.9a4.8 4.8 0 0 0-3.8-2c-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9a5 5 0 0 0-4.2 2.6c-1.8 3.1-.5 7.7 1.3 10.2.8 1.2 1.8 2.6 3.1 2.6 1.2-.1 1.7-.8 3.2-.8 1.5 0 1.9.8 3.2.8 1.3 0 2.2-1.3 3-2.5.9-1.4 1.3-2.8 1.3-2.8s-2.9-1.1-2.9-4.2zM13.9 5c.7-.8 1.2-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z"/></svg>',
  };
  // with its own size (18 px, or what the surrounding CSS sets): an SVG without one fills the whole width
  App.providerIcon = function (id) { return (PROVIDER_ICONS[id] || '').replace('<svg ', '<svg class="pv-icon" width="18" height="18" aria-hidden="true" '); };
  var fb = null;
  App.firebaseSignIn = function (cfg, provider) {
    var load = window.HemwebFirebase ? Promise.resolve() : new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = '/admin/assets/vendor/firebase-auth.js'; s.onload = res; s.onerror = function () { rej(new Error('Could not load Firebase')); }; document.head.appendChild(s);
    });
    return load.then(function () {
      var F = window.HemwebFirebase;
      if (!fb) fb = F.getAuth(F.initializeApp(cfg.config));
      var p = provider === 'google' ? new F.GoogleAuthProvider() : new F.OAuthProvider(provider === 'microsoft' ? 'microsoft.com' : 'apple.com');
      if (provider === 'apple') { p.addScope('email'); p.addScope('name'); }
      if (provider !== 'google') p.addScope('email');
      return F.signInWithPopup(fb, p);
    }).then(function (res) { return res.user.getIdToken(true).then(function (t) { window.HemwebFirebase.signOut(fb); return t; }); });
  };

  function showLogin(message) {
    runLeave();
    var app = $('#app');
    app.innerHTML = '<div class="login"><div class="login-card"><div class="login-brand"><img src="/admin/assets/logo.svg" alt=""><div><strong>HemWeb CMS</strong><span>Sign in to manage your website</span></div>' + App.langSwitch() + '</div>' +
      (message ? '<p class="unsaved-note" style="margin-bottom:1rem">' + esc(message) + '</p>' : '') +
      '<div id="providers"></div><form class="form" id="login-form" hidden><label class="field"><span>Email address</span><input name="email" type="email" autocomplete="username" required></label>' +
      '<label class="field"><span>Password</span><input name="password" type="password" autocomplete="current-password" required></label>' +
      '<p class="form-error" style="color:var(--red-text);margin:0" hidden id="login-err"></p><button type="submit" class="btn btn-red" style="min-height:2.8rem">Sign in</button>' +
      '<p class="small" style="margin:0"><a href="#" id="forgot">Forgot your password?</a></p></form></div></div>';
    if (location.hash.indexOf('#/login') === 0) history.replaceState(null, '', '#/');
    Promise.all([App.api('GET', '/auth/providers', undefined, { quiet: true }), App.api('GET', '/auth/params', undefined, { quiet: true })]).then(function (r) {
      var prov = r[0], params = r[1], form = $('#login-form');
      if (!form) return; // the screen changed in the meantime
      form.hidden = !prov.password;
      // a captcha on signing in (Integrations → Captcha, 1.15.1): the same script as on the site
      if (params.captcha) {
        form.setAttribute('data-captcha', 'admin');
        if (window.HemwebCaptcha) window.HemwebCaptcha.scan(form);
        else { var cs = document.createElement('script'); cs.src = '/site-assets/captcha.js'; cs.setAttribute('data-config', JSON.stringify(params.captcha)); document.head.appendChild(cs); }
      }
      var capToken = function () { return window.HemwebCaptcha ? window.HemwebCaptcha.token(form) : undefined; };
      var box = $('#providers'), links = prov.links || [];
      if (prov.buttons.length || links.length) {
        // a module's own sign-in page (module.loginLinks) comes first: on such a site that is how most people sign in
        box.innerHTML = '<div class="providers">' + links.map(function (l) {
          return '<a class="provider-btn" translate="no" href="' + esc(l.url) + '">' + App.icon('key') + esc(l.label) + '</a>';
        }).join('') + prov.buttons.map(function (b) {
          return '<button type="button" class="provider-btn" data-p="' + esc(b.id) + '" data-via="' + esc(b.via) + '">' + App.providerIcon(b.id) + 'Continue with ' + esc(b.label) + '</button>';
        }).join('') + '</div>' + (prov.password ? '<div class="or">or with your password</div>' : '');
        box.addEventListener('click', function (e) {
          var b = e.target.closest('[data-p]'); if (!b) return;
          var id = b.getAttribute('data-p');
          if (b.getAttribute('data-via') === 'oidc') { location.href = '/admin/auth/start/' + encodeURIComponent(id); return; }
          App.busy(b, App.firebaseSignIn(prov.firebase, id).then(function (token) { return App.api('POST', '/auth/firebase', { idToken: token }, { quiet: true }); })
            .then(start).catch(function (err) { App.toast(err.message, 'err'); }));
        });
      }
      // forgotten password: a link by e-mail (the same answer whether or not the address has an account)
      $('#forgot').addEventListener('click', function (e) {
        e.preventDefault();
        var email = $('input[name=email]', form);
        if (!email.value || !email.checkValidity()) { email.focus(); var er = $('#login-err'); er.textContent = 'Enter your email address first, then click "Forgot your password?" again.'; er.hidden = false; return; }
        App.api('POST', '/auth/forgot', { email: email.value, captcha: capToken() }, { quiet: true }).then(function () {
          form.innerHTML = '<p>' + esc(App.t('If {} has an account, we sent it an e-mail with a link to choose a new password. The link works for an hour.', email.value)) + '</p><a class="btn" href="#/">Back to sign in</a>';
          $('a', form).addEventListener('click', function (ev) { ev.preventDefault(); showLogin(); });
        }).catch(function (x) { var er = $('#login-err'); er.textContent = x.message; er.hidden = false; });
      });
      // a site whose modules have accounts of their own (module.accounts): the field takes a user name too
      if (params.usernames) {
        var em = $('input[name=email]', form);
        em.type = 'text'; em.setAttribute('autocapitalize', 'none'); em.setAttribute('spellcheck', 'false');
        em.previousElementSibling.textContent = 'Email address or username';
      }
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var err = $('#login-err'); err.hidden = true;
        var fd = new FormData(form), btn = $('button', form);
        var who = String(fd.get('email') || '').trim(), pw = fd.get('password'), cap = capToken();
        if (params.usernames) {
          // the CMS's hash (for an e-mail address) and each module's, for this name; the server tries them in turn
          App.busy(btn, App.api('GET', '/auth/params?login=' + encodeURIComponent(who), undefined, { quiet: true }).then(function (p) {
            var mine = who.indexOf('@') > 0 ? HemwebHash(pw, params) : Promise.resolve('0'.repeat(64));
            return Promise.all([mine].concat((p.accounts || []).map(function (a) { return HemwebHash(pw, a).then(function (h) { return [a.via, h]; }); })));
          }).then(function (r) {
            var accounts = {}; r.slice(1).forEach(function (x) { accounts[x[0]] = x[1]; });
            return App.api('POST', '/auth/login', { email: who, hash: r[0], accounts: accounts, captcha: cap }, { quiet: true });
          }).then(signedIn).catch(function (x) { err.textContent = x.message; err.hidden = false; }));
          return;
        }
        App.busy(btn, HemwebHash(fd.get('password'), params).then(function (hash) {
          return App.api('POST', '/auth/login', { email: fd.get('email'), hash: hash, captcha: cap }, { quiet: true });
        }).then(signedIn).catch(function (x) { err.textContent = x.message; err.hidden = false; }));
      });
    });
  }

  // the link from the "forgotten password" e-mail: choose a new password, then sign in with it
  function showReset(token) {
    runLeave();
    $('#app').innerHTML = '<div class="login"><div class="login-card"><div class="login-brand"><img src="/admin/assets/logo.svg" alt=""><div><strong>HemWeb CMS</strong><span>Choose a new password</span></div></div>' +
      '<form class="form" id="reset-form"><label class="field"><span>New password</span><input name="password" type="password" autocomplete="new-password" minlength="10" required autofocus></label>' +
      '<label class="field"><span>Repeat new password</span><input name="again" type="password" autocomplete="new-password" required></label>' +
      '<p class="form-error" style="color:var(--red-text);margin:0" hidden id="reset-err"></p><button class="btn btn-red" style="min-height:2.8rem">Save password</button>' +
      '<p class="small muted" style="margin:0">At least 10 characters. You will be signed out on all devices.</p></form></div></div>';
    var form = $('#reset-form');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var fd = new FormData(form), err = $('#reset-err'), btn = $('button', form); err.hidden = true;
      var fail = function (m) { err.textContent = m; err.hidden = false; };
      if (String(fd.get('password')).length < 10) return fail('Use at least 10 characters for your password');
      if (fd.get('password') !== fd.get('again')) return fail('The two passwords are not the same');
      App.busy(btn, App.api('GET', '/auth/params', undefined, { quiet: true }).then(function (params) { return HemwebHash(fd.get('password'), params); })
        .then(function (hash) { return App.api('POST', '/auth/reset', { token: token, hash: hash }, { quiet: true }); })
        .then(function (r) {
          history.replaceState(null, '', '#/');
          showLogin('Your password was changed. Sign in with your new password.');
          var em = $('input[name=email]'); if (em && r.email) em.value = r.email;
        }).catch(function (x) { fail(x.message); }));
    });
  }

  // ---------- signing in from a new device (10 Dec 2026, src/modules/users/devices.js) ----------
  // a browser this account has not signed in from before: the server e-mailed a "Continue signing in" button; this
  // page waits for it and continues by itself (the button may be clicked here or on another device, such as a phone)
  function signedIn(r) { return r && r.device_check ? waitForDevice(r) : start(); }
  function loginCard(sub, body) {
    $('#app').innerHTML = '<div class="login"><div class="login-card"><div class="login-brand"><img src="/admin/assets/logo.svg" alt=""><div><strong>HemWeb CMS</strong><span>' + esc(App.t(sub)) + '</span></div></div>' + body + '</div></div>';
  }
  function waitForDevice(r) {
    runLeave();
    loginCard('Check your e-mail', '<div class="stack"><p style="margin:0">' + esc(App.t('You are signing in from a device that was not used for this account before. We sent an e-mail to {}: click "Continue signing in" in it.', r.email)) + '</p>' +
      '<p class="small muted" style="margin:0">' + esc(App.t('You can open the e-mail on this device or on another one, such as your phone: this page continues by itself. The link works for {} minutes.', r.minutes || 15)) + '</p>' +
      '<p class="small" id="dev-wait" role="status" aria-live="polite" style="margin:0">' + esc(App.t('Waiting for your confirmation…')) + '</p><a class="btn" href="#/" id="dev-cancel">' + esc(App.t('Cancel')) + '</a></div>');
    var stop = false, timer = null;
    var end = function () { stop = true; clearTimeout(timer); };
    App.onLeave(end);
    $('#dev-cancel').addEventListener('click', function (e) { e.preventDefault(); end(); showLogin(); });
    var poll = function () {
      if (stop) return;
      App.api('POST', '/auth/device/wait', {}, { quiet: true }).then(function (x) {
        if (stop) return;
        if (x.ok) { end(); history.replaceState(null, '', '#/'); return start(); }
        timer = setTimeout(poll, 3000);
      }).catch(function (e) {
        if (stop) return;
        // a hiccup (offline, a restart, too many requests): keep waiting a little slower
        if (!e.status || e.status === 429 || e.status >= 500) { timer = setTimeout(poll, 8000); return; }
        end(); showLogin(e.message);
      });
    };
    timer = setTimeout(poll, 2500);
  }
  // the page the e-mail's button opens (#/device?token=…): nothing happens before a click, so a mail scanner that opens
  // the link signs nobody in. Confirmed in the browser that asked: signed in right here; elsewhere: that browser continues.
  function showDevice(token, deny) {
    runLeave();
    var app = $('#app');
    var home = function (label) { return '<a class="btn" href="#/" data-home>' + esc(App.t(label || (App.user ? 'Go to the CMS' : 'Go to sign in'))) + '</a>'; };
    var bindHome = function () { $$('[data-home]', app).forEach(function (a) { a.addEventListener('click', function (e) { e.preventDefault(); history.replaceState(null, '', '#/'); if (App.user) route(); else showLogin(); }); }); };
    var done = function (sub, html) { loginCard(sub, '<div class="stack">' + html + '</div>'); bindHome(); };
    loginCard('Sign-in from a new device', '<p class="muted">' + esc(App.t('Loading…')) + '</p>');
    return App.api('POST', '/auth/device/info', { token: token }, { quiet: true }).then(function (x) {
      if (x.status !== 'pending') {
        return done('Sign-in from a new device', '<p style="margin:0">' + esc(App.t(x.status === 'denied' ? 'This sign-in was blocked.' : x.status === 'expired' ? 'This link has expired. Sign in again to get a new e-mail.' : 'This link was already used.')) + '</p>' + home());
      }
      var facts = '<p class="small" style="margin:0"><b>' + esc(App.t('Device')) + ':</b> ' + esc(x.device) + '<br><b>' + esc(App.t('Where')) + ':</b> ' + esc(x.place || '–') + ' (IP ' + esc(x.ip) + ')<br><b>' + esc(App.t('When')) + ':</b> ' + esc(App.date(x.time)) + '</p>';
      var ok = '<button type="button" class="btn ' + (deny ? '' : 'btn-red') + '" style="min-height:2.8rem" data-ok>' + esc(App.t(deny ? 'It was me: continue signing in' : 'Continue signing in')) + '</button>';
      var no = '<button type="button" class="btn ' + (deny ? 'btn-red' : '') + '" style="min-height:2.8rem" data-no>' + esc(App.t(deny ? 'Block this sign-in' : 'This wasn’t me')) + '</button>';
      loginCard('Sign-in from a new device', '<div class="stack"><p style="margin:0">' + esc(App.t('Someone is signing in as {} from a device that was not used for this account before:', x.email)) + '</p>' + facts +
        '<p class="small muted" style="margin:0">' + esc(App.t(x.same_browser ? 'This is the browser that asked: you are signed in here right away.' : 'Was this you? Then continue: the device that asked signs in by itself.')) + '</p>' +
        '<p class="form-error" style="color:var(--red-text);margin:0" hidden id="dev-err"></p>' + (deny ? no + ok : ok + no) + '</div></div>');
      var fail = function (e) { var er = $('#dev-err', app); if (er) { er.textContent = e.message; er.hidden = false; } };
      $('[data-ok]', app).addEventListener('click', function (e) {
        App.busy(e.currentTarget, App.api('POST', '/auth/device/approve', { token: token }, { quiet: true }).then(function (y) {
          if (y.signed_in) { history.replaceState(null, '', '#/'); return start(); }
          done('Sign-in confirmed', '<p style="margin:0">' + esc(App.t('Thank you. The device that asked is signing in now; you can close this page.')) + '</p>' + (App.user ? home() : ''));
        }).catch(fail));
      });
      $('[data-no]', app).addEventListener('click', function (e) {
        App.busy(e.currentTarget, App.api('POST', '/auth/device/deny', { token: token }, { quiet: true }).then(function () {
          done('Sign-in blocked', '<p style="margin:0">' + esc(App.t('The sign-in was blocked. Someone who knows your password tried to sign in: choose a new password now.')) + '</p>' +
            (App.user ? '<a class="btn btn-red" href="#/account">' + esc(App.t('Change my password')) + '</a>'
              : '<p class="small muted" style="margin:0">' + esc(App.t('Use "Forgot your password?" on the sign-in screen to choose a new one.')) + '</p>' + home('Go to sign in')));
        }).catch(fail));
      });
    }).catch(function (e) { done('Sign-in from a new device', '<p style="margin:0">' + esc(e.message) + '</p>' + home()); });
  }

  var loadedAssets = {};
  function loadModuleAssets() {
    var a = (App.boot && App.boot.adminAssets) || { scripts: [], styles: [] };
    (a.styles || []).forEach(function (href) {
      if (loadedAssets[href]) return; loadedAssets[href] = 1;
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l);
    });
    return Promise.all((a.scripts || []).map(function (src) {
      if (loadedAssets[src]) return null; loadedAssets[src] = 1;
      return new Promise(function (res) { var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = res; document.head.appendChild(s); });
    }));
  }
  // ---------- interface language ----------
  App.t = window.HemwebLang.t;
  App.langSwitch = function () {
    var cur = window.HemwebLang.get();
    return '<div class="lang-pick" role="group" aria-label="Language / Taal">' + [['en', 'EN', 'English'], ['nl', 'NL', 'Nederlands']].map(function (l) {
      return '<button type="button" translate="no" data-ui-lang="' + l[0] + '" title="' + l[2] + '"' + (l[0] === cur ? ' aria-pressed="true"' : '') + '>' + l[1] + '</button>'; }).join('') + '</div>';
  };
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-ui-lang]'); if (!b) return;
    var l = b.getAttribute('data-ui-lang'); if (l === window.HemwebLang.get()) return;
    window.HemwebLang.set(l);
    (App.user ? App.api('PUT', '/auth/language', { lang: l }, { quiet: true }).catch(function () {}) : Promise.resolve()).then(function () { location.reload(); });
  });

  function start() {
    return App.refreshBoot().then(loadModuleAssets).then(function () {
      var before = window.HemwebLang.get();
      window.HemwebLang.pick(App.user, App.boot.site);
      // a language chosen on the sign-in screen becomes this user's choice
      if (!App.user.ui_lang) { var chosen = null; try { chosen = localStorage.getItem('hw_ui_lang'); } catch (e) {} if (chosen) App.api('PUT', '/auth/language', { lang: chosen }, { quiet: true }).then(function () { App.user.ui_lang = chosen; }).catch(function () {}); }
      if (before === 'nl' && window.HemwebLang.get() === 'en') { location.reload(); return new Promise(function () {}); }
      connectSocket();
      route();
    });
  }
  App.start = start;

  // ---------- media picker (used by the editor and forms) ----------
  // kind: 'image' (default), 'video', 'audio' or 'subtitles'; resolves with the address of the chosen file, or null
  var PICK = {
    image: { title: 'Choose an image', drop: 'Drop images here or', accept: 'image/*', none: 'No images yet.' },
    video: { title: 'Choose a video', drop: 'Drop a video here (mp4, webm, mov) or', accept: 'video/mp4,video/webm,video/ogg,video/quicktime,.mp4,.m4v,.webm,.ogv,.mov', none: 'No videos yet.' },
    audio: { title: 'Choose a sound file', drop: 'Drop music or audio here (mp3, m4a, ogg, wav, flac) or', accept: 'audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac,.weba', none: 'No music or audio yet.' },
    subtitles: { title: 'Choose subtitles', drop: 'Drop a subtitles file (.vtt) here or', accept: '.vtt,text/vtt', none: 'No subtitles yet.' },
  };
  App.mediaTile = function (x) {
    var name = esc(x.original || x.filename), dur = x.duration ? '<span class="media-dur">' + App.clock(x.duration) + '</span>' : '';
    if (x.kind === 'video') return x.poster ? '<img src="' + esc(x.poster) + '" alt="" loading="lazy"><span class="media-badge">' + App.icon('play') + '</span>' + dur
      : '<span class="media-ph">' + App.icon('video') + '</span>' + dur;
    if (x.kind === 'audio') return '<span class="media-ph media-ph-audio">' + App.icon('music') + '</span>' + dur;
    if (x.kind === 'subtitles') return '<span class="media-ph">' + App.icon('text') + '</span>';
    return '<img src="' + esc(x.url) + '" alt="' + esc(x.alt) + '" loading="lazy">';
  };
  App.clock = function (sec) { sec = Math.round(+sec || 0); var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return (h ? h + ':' + ('0' + m).slice(-2) : m) + ':' + ('0' + s).slice(-2); };
  App.pickMedia = function (kind) {
    kind = PICK[kind] ? kind : 'image';
    var k = PICK[kind];
    return new Promise(function (resolve) {
      var m = App.modal(k.title, '<div class="drop" id="pick-drop">' + esc(k.drop) + ' <label class="btn btn-sm">upload<input type="file" accept="' + esc(k.accept) + '" multiple hidden></label></div><div class="media-grid" id="pick-grid" style="margin-top:1rem"></div>',
        { wide: true, foot: '<button class="btn" data-close>Cancel</button>', onClose: function () { resolve(null); } });
      var grid = $('#pick-grid', m.el);
      var load = function () {
        App.api('GET', '/media').then(function (r) {
          var list = r.media.filter(function (x) { return (x.kind || 'image') === kind; });
          grid.innerHTML = list.map(function (x) { return '<button class="media-tile is-' + esc(x.kind || 'image') + '" data-url="' + esc(x.url) + '">' + App.mediaTile(x) + '<div class="meta" translate="no">' + esc(x.original || x.filename) + '</div></button>'; }).join('') || '<p class="muted">' + esc(k.none) + '</p>';
        });
      };
      grid.addEventListener('click', function (e) { var t = e.target.closest('[data-url]'); if (t) { m.el.remove(); resolve(t.getAttribute('data-url')); } });
      App.uploader($('#pick-drop', m.el), function (saved) { saved = saved.filter(function (x) { return (x.kind || 'image') === kind; }); if (saved.length === 1) { m.el.remove(); resolve(saved[0].url); } else load(); }, { kinds: [kind] });
      load();
    });
  };
  // image files out of a drop (or a file input); other files are left out
  App.imageFiles = function (list) {
    return Array.prototype.filter.call(list || [], function (f) { return App.fileKind(f) === 'image'; });
  };
  // what a file from the computer is: image, video, audio or subtitles (null: not something for the library)
  App.fileKind = function (f) {
    var t = String(f.type || '').toLowerCase(), n = String(f.name || '').toLowerCase();
    if (/^image\/(jpeg|png|gif|webp|avif)$/.test(t) || (!t && /\.(jpe?g|png|gif|webp|avif)$/.test(n))) return 'image';
    if (/\.vtt$/.test(n) || t === 'text/vtt') return 'subtitles';
    if (/^video\/(mp4|webm|ogg|quicktime|x-m4v)$/.test(t) || /\.(mp4|m4v|webm|ogv|mov)$/.test(n)) return t.indexOf('audio/') === 0 ? 'audio' : 'video';
    if (/^audio\//.test(t) || /\.(mp3|m4a|aac|oga|ogg|opus|wav|flac|weba)$/.test(n)) return 'audio';
    return null;
  };
  App.avFiles = function (list, kind) { return Array.prototype.filter.call(list || [], function (f) { var k = App.fileKind(f); return kind ? k === kind : k === 'video' || k === 'audio' || k === 'subtitles'; }); };
  // a drag that carries files (not text or a link being dragged inside the page)
  App.dragHasFiles = function (e) { var t = e.dataTransfer && e.dataTransfer.types; return !!t && Array.prototype.indexOf.call(t, 'Files') >= 0; };
  // upload to the media library (converted to WebP and sized by the server); resolves with the saved images
  App.uploadImages = function (files) {
    var list = Array.prototype.slice.call(files || [], 0, 10);
    if (!list.length) return Promise.resolve([]);
    var fd = new FormData(); list.forEach(function (f) { fd.append('files', f); });
    return App.api('POST', '/media', fd).then(function (r) {
      r.rejected.forEach(function (x) { App.toast(x.name + ': ' + x.reason, 'err'); });
      return r.saved;
    }, function (e) {
      (e.data && e.data.rejected || []).forEach(function (x) { App.toast(x.name + ': ' + x.reason, 'err'); });
      if (!(e.data && e.data.rejected && e.data.rejected.length)) App.toast(e.message, 'err');
      return [];
    });
  };
  // length and size of a video or sound file, read in this browser before uploading
  App.avMeta = function (file) {
    return new Promise(function (resolve) {
      var k = App.fileKind(file);
      if (k !== 'video' && k !== 'audio') return resolve({});
      var el = document.createElement(k), url = URL.createObjectURL(file), done = false;
      var end = function (v) { if (done) return; done = true; URL.revokeObjectURL(url); el.removeAttribute('src'); resolve(v); };
      el.preload = 'metadata'; el.muted = true;
      el.onloadedmetadata = function () { end({ duration: isFinite(el.duration) ? el.duration : 0, width: el.videoWidth || 0, height: el.videoHeight || 0 }); };
      el.onerror = function () { end({}); };
      setTimeout(function () { end({}); }, 8000);
      el.src = url;
    });
  };
  // one video, sound or subtitles file, with progress; resolves with the saved file (or null)
  App.uploadAV = function (file, onProgress) {
    return App.avMeta(file).then(function (meta) {
      return new Promise(function (resolve) {
        var fd = new FormData();
        Object.keys(meta).forEach(function (k) { if (meta[k]) fd.append(k, String(meta[k])); });
        fd.append('file', file);
        var x = new XMLHttpRequest();
        x.open('POST', '/admin/api/media/av');
        x.setRequestHeader('Accept', 'application/json');
        if (App.csrf) x.setRequestHeader('X-CSRF-Token', App.csrf);
        x.upload.onprogress = function (e) { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
        x.onload = function () {
          var j = {}; try { j = JSON.parse(x.responseText); } catch (e) {}
          if (x.status === 401) App.signedOut();
          if (x.status >= 300 || !j.saved) { App.toast(file.name + ': ' + (j.error || x.statusText || 'Upload failed'), 'err'); return resolve(null); }
          var saved = j.saved;
          // a video gets a thumbnail straight away: a frame from about a tenth in (not a black one)
          if (saved.kind === 'video' && !saved.poster && App.autoPoster) App.autoPoster(saved, file).then(function (m) { resolve(m || saved); }, function () { resolve(saved); });
          else resolve(saved);
        };
        x.onerror = function () { App.toast(file.name + ': the connection was lost', 'err'); resolve(null); };
        x.send(fd);
      });
    });
  };
  // any mix of files: images in one go, videos and sound one by one with a progress bar; resolves with everything saved
  App.uploadFiles = function (files, opts) {
    opts = opts || {};
    var kinds = opts.kinds || ['image', 'video', 'audio', 'subtitles'];
    var all = Array.prototype.slice.call(files || []);
    var imgs = kinds.indexOf('image') >= 0 ? App.imageFiles(all) : [];
    var avs = all.filter(function (f) { var k = App.fileKind(f); return k && k !== 'image' && kinds.indexOf(k) >= 0; });
    var skipped = all.length - imgs.length - avs.length;
    if (skipped) App.toast(skipped === 1 ? 'One file was skipped: this kind of file cannot be used here' : skipped + ' files were skipped: this kind of file cannot be used here', 'err');
    var saved = [];
    var bar = null;
    if (avs.length) {
      bar = document.createElement('div'); bar.className = 'toast upload-toast';
      bar.innerHTML = '<span data-name></span><div class="upload-bar"><i></i></div>';
      $('#toasts').appendChild(bar);
    }
    var p = imgs.length ? App.uploadImages(imgs).then(function (r) { saved = saved.concat(r.map(function (x) { return Object.assign({ kind: 'image' }, x); })); }) : Promise.resolve();
    avs.forEach(function (f, i) {
      p = p.then(function () {
        $('[data-name]', bar).textContent = (avs.length > 1 ? (i + 1) + '/' + avs.length + ' · ' : '') + f.name;
        var fill = $('.upload-bar i', bar); fill.style.width = '0%';
        return App.uploadAV(f, function (x) { fill.style.width = Math.round(x * 100) + '%'; if (x >= 1) $('[data-name]', bar).textContent = f.name + ' · ' + App.t('Processing…'); }).then(function (m) { if (m) saved.push(m); });
      });
    });
    return p.then(function () { if (bar) bar.remove(); return saved; }, function () { if (bar) bar.remove(); return saved; });
  };
  // a file dropped anywhere else must not open in the tab (and lose unsaved typing)
  ['dragover', 'drop'].forEach(function (type) {
    window.addEventListener(type, function (e) { if (!e.defaultPrevented && App.dragHasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });
  });
  App.uploader = function (drop, done, opts) {
    var send = function (files) {
      if (!files.length) return;
      drop.classList.add('over');
      App.uploadFiles(files, opts).then(function (saved) {
        if (saved.length) App.toast(saved.length === 1 ? '1 file uploaded' : saved.length + ' files uploaded');
        done(saved);
      }).finally(function () { drop.classList.remove('over'); });
    };
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', function () { drop.classList.remove('over'); });
    drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('over'); send(e.dataTransfer.files); });
    var input = $('input[type=file]', drop); if (input) input.addEventListener('change', function () { send(input.files); input.value = ''; });
  };

  // ---------- boot ----------
  document.addEventListener('DOMContentLoaded', function () {
    App.api('GET', '/auth/me', undefined, { quiet: true }).then(function (r) { App.csrf = r.csrf; return start(); }).catch(function () {
      var r = parseHash(), q = r.query;
      // the link from a password-reset mail: the form for a new password, not the sign-in form
      if (r.name === 'reset' && q.token) return showReset(q.token);
      // the link from a "sign-in from a new device" mail (10 Dec 2026)
      if (r.name === 'device' && q.token) return showDevice(q.token, q.deny === '1');
      // a brand-new installation shows the setup wizard instead of the sign-in form
      App.api('GET', '/setup/status', undefined, { quiet: true }).then(function (st) {
        if (st.needed && App.showSetup) App.showSetup(st); else showLogin(q.error);
      }).catch(function () { showLogin(q.error); });
    });
  });
})();
