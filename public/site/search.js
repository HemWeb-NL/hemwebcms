/* HemWeb CMS: the instant site search (10 Dec 2026).
 *
 * Two ways in, one behaviour:
 *   - the search window: the theme's search button (data-cms-search-open, .search-btn, or a link to the search page),
 *     "/" or Ctrl/Cmd+K open it; a dialog with the field and the results under it;
 *   - a search form of the site (a form whose action is the search page, e.g. the archive's header or the search box
 *     block) shows the results right under its field.
 * While typing (a pause of 80 ms) it asks /search.json; a newer letter cancels the request before it, and every answer
 * is kept for the visit, so going back a letter is instant. The results are grouped by kind with the words marked; the
 * arrow keys move, Enter opens, Esc closes. Without JavaScript the button and the forms go to the search page.
 * The look: CSS variables (--cms-search-*), see search.css.
 */
(function () {
  'use strict';
  var doc = document;
  // the settings: on this script's tag (data-cms-search), so the page needs no inline script
  var bootEl = doc.currentScript && doc.currentScript.hasAttribute('data-cms-search') ? doc.currentScript : doc.querySelector('script[data-cms-search]');
  if (!bootEl || !window.fetch) return;
  var boot;
  try { boot = JSON.parse(bootEl.getAttribute('data-cms-search')); } catch (e) { return; }
  var S = boot.strings || {};
  var t = function (k) { var s = S[k] || k; for (var i = 1; i < arguments.length; i++) s = s.replace('{}', arguments[i]); return s; };
  var pagePath = boot.page || '/search';
  var cache = new Map();
  var logged = new Set();
  var uid = 0;
  var SVG = 'http://www.w3.org/2000/svg';

  function icon(paths, cls) {
    var svg = doc.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    svg.setAttribute('class', cls || 'cms-search-ico');
    paths.forEach(function (d) {
      var p = doc.createElementNS(SVG, d[0]);
      Object.keys(d[1]).forEach(function (k) { p.setAttribute(k, d[1][k]); });
      svg.appendChild(p);
    });
    return svg;
  }
  var LOOP = [['circle', { cx: 11, cy: 11, r: 6.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }], ['path', { d: 'M16 16l4.5 4.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }]];
  var EXT = [['path', { d: 'M14 5h5v5M19 5l-8 8M17 14v5H5V7h5', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]];
  var GO = [['path', { d: 'M5 12h14M13 6l6 6-6 6', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]];

  function el(tag, cls, text) { var e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function marked(parent, text, ranges) {
    var pos = 0;
    (ranges || []).forEach(function (r) {
      if (r[0] < pos) return;
      parent.appendChild(doc.createTextNode(text.slice(pos, r[0])));
      parent.appendChild(el('mark', null, text.slice(r[0], r[1])));
      pos = r[1];
    });
    parent.appendChild(doc.createTextNode(text.slice(pos)));
    return parent;
  }
  function url(q, extra) { return boot.endpoint + '?q=' + encodeURIComponent(q) + '&lang=' + encodeURIComponent(boot.lang || '') + (extra || ''); }
  function log(q) {
    q = (q || '').trim();
    if (q.length < 2 || logged.has(q)) return;
    logged.add(q);
    try { fetch(url(q, '&log=1'), { keepalive: true, credentials: 'same-origin' }).catch(function () {}); } catch (e) { /* never mind */ }
  }

  /* ---------- one field with its list of results ---------- */
  function Search(input, box, status, opts) {
    var self = this;
    this.input = input; this.box = box; this.status = status; this.opts = opts;
    this.timer = null; this.ctrl = null; this.active = -1; this.options = []; this.shown = null;
    var id = 'cms-search-list-' + (++uid);
    box.id = id;
    box.setAttribute('role', 'listbox');
    box.setAttribute('aria-label', t('Results'));
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', id);
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('spellcheck', 'false');
    if (!input.getAttribute('enterkeyhint')) input.setAttribute('enterkeyhint', 'search');
    input.addEventListener('input', function () { self.ask(); });
    input.addEventListener('keydown', function (e) { self.key(e); });
    box.addEventListener('mousemove', function (e) { var o = e.target.closest && e.target.closest('[role="option"]'); if (o) self.select(self.options.indexOf(o), true); });
    box.addEventListener('mousedown', function (e) { e.preventDefault(); }); // keep the focus in the field
    box.addEventListener('click', function (e) { var o = e.target.closest && e.target.closest('[role="option"]'); if (o) self.chosen(o); });
  }
  Search.prototype.ask = function () {
    var self = this, q = this.input.value.trim();
    clearTimeout(this.timer);
    if (!q) { if (this.ctrl) this.ctrl.abort(); this.render(null, ''); return; }
    if (cache.has(q)) { if (this.ctrl) this.ctrl.abort(); this.render(cache.get(q), q); return; }
    this.timer = setTimeout(function () {
      if (self.ctrl) self.ctrl.abort();
      var ctrl = self.ctrl = window.AbortController ? new AbortController() : null;
      self.busy(q);
      fetch(url(q), { headers: { Accept: 'application/json' }, credentials: 'same-origin', signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (d) {
          cache.set(q, d);
          if (cache.size > 200) cache.delete(cache.keys().next().value);
          if (q === self.input.value.trim()) self.render(d, q);
        })
        .catch(function () { /* cancelled by the next letter, or offline: Enter still opens the search page */ });
    }, 80);
  };
  Search.prototype.busy = function (q) {
    if (this.shown && this.shown.q && q.indexOf(this.shown.q) === 0) return; // the old results stay until the new ones are there
    this.status.textContent = t('Searching…');
  };
  Search.prototype.option = function (x, kind) {
    var a = el('a', 'cms-search-opt' + (kind === 'goto' ? ' is-goto' : ''));
    a.id = this.box.id + '-o' + this.options.length;
    a.href = x.url;
    a.tabIndex = -1;
    a.setAttribute('role', 'option');
    a.setAttribute('aria-selected', 'false');
    if (x.ext) { a.target = '_blank'; a.rel = 'noopener'; }
    if (x.image) { var th = el('span', 'cms-search-thumb'); var img = el('img'); img.src = x.image; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; th.appendChild(img); a.appendChild(th); }
    else if (kind === 'goto') { var gi = el('span', 'cms-search-thumb is-icon'); gi.appendChild(icon(GO)); a.appendChild(gi); }
    var txt = el('span', 'cms-search-txt');
    var title = marked(el('span', 'cms-search-title'), x.title, x.tm);
    if (x.ext) { title.appendChild(icon(EXT, 'cms-search-ext')); var sr = el('span', 'cms-search-sr', ' (' + t('Opens in a new tab') + ')'); title.appendChild(sr); }
    txt.appendChild(title);
    if (x.s || x.text) txt.appendChild(marked(el('span', 'cms-search-snip'), x.s || x.text, x.sm));
    a.appendChild(txt);
    if (x.meta) a.appendChild(el('span', 'cms-search-meta', x.meta));
    this.options.push(a);
    return a;
  };
  Search.prototype.group = function (label, items, kind) {
    var g = el('div', 'cms-search-group');
    g.setAttribute('role', 'group');
    var h = el('div', 'cms-search-glabel', label);
    h.id = this.box.id + '-g' + (++uid);
    h.setAttribute('role', 'presentation');
    g.setAttribute('aria-labelledby', h.id);
    g.appendChild(h);
    var self = this;
    items.forEach(function (x) { g.appendChild(self.option(x, kind)); });
    return g;
  };
  Search.prototype.render = function (d, q) {
    var box = this.box;
    this.shown = d ? { q: q } : null;
    this.options = [];
    this.active = -1;
    this.input.removeAttribute('aria-activedescendant');
    box.textContent = '';
    if (!d) {
      this.status.textContent = this.opts.dialog ? t('Type to search') : '';
      this.open(false);
      return;
    }
    var self = this, n = 0;
    if (d.goto && d.goto.length) box.appendChild(this.group(t('Go to'), d.goto, 'goto'));
    (d.groups || []).forEach(function (g) { n += g.items.length; box.appendChild(self.group(g.label, g.items, g.kind)); });
    if (n || (d.goto && d.goto.length)) {
      var more = el('a', 'cms-search-more');
      more.href = d.more || pagePath + '?q=' + encodeURIComponent(q);
      more.id = box.id + '-more';
      more.tabIndex = -1;
      more.setAttribute('role', 'option');
      more.setAttribute('aria-selected', 'false');
      more.appendChild(icon(LOOP));
      more.appendChild(doc.createTextNode(' ' + t('See all results') + (d.total ? ' (' + d.total + ')' : '')));
      box.appendChild(more);
      this.options.push(more);
    } else if (!this.opts.dialog) box.appendChild(el('p', 'cms-search-empty', t('Nothing found for “{}”.', q)));
    var found = (d.total || 0) + (d.goto ? d.goto.length : 0);
    this.status.textContent = !found ? t('Nothing found for “{}”.', q) : found === 1 ? t('1 result for “{}”', q) : t('{} results for “{}”', found, q);
    this.open(true);
    if (this.options.length) this.select(0);
  };
  Search.prototype.open = function (yes) {
    yes = yes && (this.options.length > 0 || !this.opts.dialog);
    this.input.setAttribute('aria-expanded', String(Boolean(yes && this.options.length)));
    if (this.opts.onOpen) this.opts.onOpen(Boolean(yes));
  };
  Search.prototype.select = function (i, fromMouse) {
    var list = this.options;
    if (!list.length) return;
    if (i < 0) i = list.length - 1;
    if (i >= list.length) i = 0;
    if (this.active >= 0 && list[this.active]) list[this.active].setAttribute('aria-selected', 'false');
    this.active = i;
    list[i].setAttribute('aria-selected', 'true');
    this.input.setAttribute('aria-activedescendant', list[i].id);
    if (!fromMouse) list[i].scrollIntoView({ block: 'nearest' });
  };
  Search.prototype.chosen = function (a) {
    log(this.input.value);
    if (this.opts.onChoose) this.opts.onChoose(a);
  };
  Search.prototype.key = function (e) {
    var open = this.input.getAttribute('aria-expanded') === 'true';
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open && this.shown) this.open(true); else this.select(this.active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.select(this.active - 1); }
    else if (e.key === 'Enter' && open && this.active >= 0 && this.options[this.active] && !e.isComposing) {
      e.preventDefault();
      var a = this.options[this.active];
      this.chosen(a);
      if (a.target === '_blank') window.open(a.href, '_blank', 'noopener');
      else if (e.ctrlKey || e.metaKey) window.open(a.href, '_blank');
      else location.href = a.href;
    } else if (e.key === 'Escape') {
      e.preventDefault();
      // the window closes (a search field would only empty itself on the first Esc)
      if (this.opts.dialog) { if (this.opts.onEscape) this.opts.onEscape(); return; }
      if (open) this.open(false); else { this.input.value = ''; this.render(null, ''); }
    }
  };

  /* ---------- the search window ---------- */
  var dialog = null, dlgSearch = null, opener = null;
  function buildDialog() {
    var d = el('dialog', 'cms-search-dialog');
    d.setAttribute('aria-label', t('Search this site'));
    var panel = el('div', 'cms-search-panel');
    var form = el('form', 'cms-search-bar');
    form.action = pagePath; form.method = 'get'; form.setAttribute('role', 'search');
    form.appendChild(icon(LOOP));
    var input = el('input', 'cms-search-input');
    input.type = 'search'; input.name = 'q'; input.maxLength = 100;
    input.placeholder = t('What are you looking for?');
    input.setAttribute('aria-label', t('Search this site'));
    form.appendChild(input);
    var close = el('button', 'cms-search-close');
    close.type = 'button';
    close.setAttribute('aria-label', t('Close'));
    close.appendChild(el('kbd', null, 'Esc'));
    close.appendChild(el('span', 'cms-search-close-text', t('Close')));
    close.addEventListener('click', function () { d.close(); });
    form.appendChild(close);
    panel.appendChild(form);
    var body = el('div', 'cms-search-body');
    var box = el('div', 'cms-search-list');
    var status = el('p', 'cms-search-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    body.appendChild(status);
    body.appendChild(box);
    panel.appendChild(body);
    var foot = el('div', 'cms-search-foot');
    foot.setAttribute('aria-hidden', 'true');
    [['↑↓', t('to move')], ['Enter', t('to open')], ['Esc', t('to close')]].forEach(function (k) { var s = el('span'); s.appendChild(el('kbd', null, k[0])); s.appendChild(doc.createTextNode(' ' + k[1])); foot.appendChild(s); });
    panel.appendChild(foot);
    d.appendChild(panel);
    doc.body.appendChild(d);
    d.addEventListener('click', function (e) { if (e.target === d) d.close(); }); // the backdrop
    d.addEventListener('close', function () {
      doc.documentElement.classList.remove('cms-search-is-open');
      if (dlgSearch) log(dlgSearch.input.value);
      if (opener && opener.focus) { try { opener.focus({ preventScroll: true }); } catch (e) { /* gone */ } }
    });
    dlgSearch = new Search(input, box, status, { dialog: true, onEscape: function () { d.close(); }, onChoose: function (a) { if (a.target !== '_blank') d.close(); } });
    return d;
  }
  function openDialog(e, from) {
    if (!dialog) dialog = buildDialog();
    if (typeof dialog.showModal !== 'function') { location.href = pagePath; return; }
    if (e) e.preventDefault();
    if (dialog.open) { dlgSearch.input.focus(); return; }
    opener = from || doc.activeElement;
    dialog.showModal();
    doc.documentElement.classList.add('cms-search-is-open');
    var input = dlgSearch.input;
    input.focus();
    if (input.value) { input.select(); dlgSearch.ask(); } else dlgSearch.render(null, '');
  }

  /* ---------- search forms of the site: results under the field ---------- */
  var enhanced = new WeakSet();
  function isSearchForm(form) {
    if (!form || form.getAttribute('data-cms-search') === 'off') return false;
    var action = form.getAttribute('action') || '';
    var p;
    try { p = new URL(action, location.href).pathname.replace(/\/+$/, ''); } catch (e) { return false; }
    return p === pagePath.replace(/\/+$/, '') || /\/search$/.test(p) || form.getAttribute('data-cms-search') === 'inline';
  }
  function enhance(input) {
    if (enhanced.has(input) || input.closest('.cms-search-dialog')) return null;
    var form = input.form;
    if (!isSearchForm(form)) return null;
    enhanced.add(input);
    var wrap = el('div', 'cms-search-pop');
    var status = el('p', 'cms-search-status cms-search-sr');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    var box = el('div', 'cms-search-list');
    wrap.appendChild(box);
    wrap.hidden = true;
    form.classList.add('cms-search-anchored');
    form.appendChild(status);
    form.appendChild(wrap);
    var s = new Search(input, box, status, {
      onOpen: function (yes) {
        wrap.hidden = !yes || !box.firstChild;
        if (!wrap.hidden) {
          var r = form.getBoundingClientRect();
          wrap.classList.toggle('is-right', r.left + r.width / 2 > window.innerWidth / 2 && r.width < 420);
        }
      },
    });
    input.addEventListener('blur', function () { setTimeout(function () { if (doc.activeElement !== input) { wrap.hidden = true; input.setAttribute('aria-expanded', 'false'); log(input.value); } }, 150); });
    input.addEventListener('focus', function () { if (s.shown) s.open(true); });
    return s;
  }
  function searchInput(t) {
    return t && t.tagName === 'INPUT' && (t.type === 'search' || t.name === 'q') && t.form && isSearchForm(t.form) ? t : null;
  }
  doc.addEventListener('focusin', function (e) { var i = searchInput(e.target); if (i) { var s = enhance(i); if (s && i.value.trim()) s.ask(); } });
  doc.addEventListener('pointerdown', function (e) {
    doc.querySelectorAll('.cms-search-pop:not([hidden])').forEach(function (w) { if (!w.parentNode.contains(e.target)) { w.hidden = true; } });
  });
  // a field that has the focus already (autofocus)
  var first = searchInput(doc.activeElement);
  if (first) enhance(first);

  /* ---------- the ways in ---------- */
  function isTrigger(a) {
    if (!a || !a.closest) return null;
    var x = a.closest('[data-cms-search-open], .search-btn, a[href]');
    if (!x || x.closest('.cms-search-dialog, .cms-search-pop')) return null;
    if (x.hasAttribute('data-cms-search-open') || x.classList.contains('search-btn')) return x;
    if (x.tagName === 'A' && x.getAttribute('href')) {
      try { var u = new URL(x.href, location.href); if (u.origin === location.origin && u.pathname.replace(/\/+$/, '') === pagePath.replace(/\/+$/, '') && !u.search) return x; } catch (e) { /* not an address */ }
    }
    return null;
  }
  doc.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var x = isTrigger(e.target);
    if (x) openDialog(e, x);
  });
  doc.querySelectorAll('[data-cms-search-open], .search-btn').forEach(function (b) {
    b.setAttribute('aria-haspopup', 'dialog');
    if (!b.getAttribute('aria-keyshortcuts')) b.setAttribute('aria-keyshortcuts', '/ Control+K Meta+K');
  });
  // a visible search field of the site gets the focus; else the search window opens
  function visibleField() {
    var list = doc.querySelectorAll('header input[type="search"], [role="banner"] input[type="search"]');
    for (var i = 0; i < list.length; i++) {
      var f = list[i], r = f.getBoundingClientRect();
      if (r.width > 40 && r.height > 0 && f.offsetParent !== null && getComputedStyle(f).visibility !== 'hidden' && searchInput(f)) return f;
    }
    return null;
  }
  doc.addEventListener('keydown', function (e) {
    var tg = e.target || {};
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName || '') || tg.isContentEditable;
    var k = (e.key || '').toLowerCase();
    var combo = k === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    var slash = e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (!combo && !slash) return;
    if (dialog && dialog.open) { e.preventDefault(); dlgSearch.input.focus(); dlgSearch.input.select(); return; }
    var f = visibleField();
    if (f) { e.preventDefault(); f.focus(); f.select(); return; }
    openDialog(e);
  });
})();
