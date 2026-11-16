// Admin screens. Every form is a shared live document: people who open the same form see each other's typing.
(function () {
  'use strict';
  var App = window.App, $ = App.$, $$ = App.$$, esc = App.esc, F = App.fields, V = App.views, I = App.icon;
  var chip = function (t, k) { return '<span class="chip ' + (k || '') + '">' + esc(t) + '</span>'; };
  var eur = function (c) { return c == null ? '' : (c / 100).toFixed(2); };
  var cents = function (v) { return Math.round(parseFloat(String(v || '0').replace(',', '.')) * 100) || 0; };
  var setPath = function (obj, dotted, v) { var k = dotted.split('.'), o = obj; k.slice(0, -1).forEach(function (x) { o[x] = o[x] || {}; o = o[x]; }); o[k[k.length - 1]] = v; };

  /**
   * Renders `fields` into `root` as a shared live form. Returns { live, data(), saved(state) }.
   * data() = current shared values + secret inputs typed by this user (secrets are never broadcast).
   */
  App.liveFields = function (docId, root, fields, values, opts) {
    opts = opts || {};
    var binder, inner, ctx = opts.ctx || {};
    var live = new App.Live(docId, {
      op: function (op) { if (op.t !== 'set') draw(); else if (binder) binder.refresh(op.path); if (opts.change) opts.change(live.state, op); },
      reset: function (st, m) { draw(); if (opts.change) opts.change(live.state); if (m && m.saved && opts.onSaved) opts.onSaved(st); },
      presence: function (p) { if (binder) binder.presence(p); if (opts.avatars) { var a = $(opts.avatars); if (a) a.innerHTML = App.avatars(p, live.me); } },
      closed: function (r) { App.toast(r, 'err'); },
    });
    function draw() {
      var secrets = {};
      if (inner) $$('[data-secret]', inner).forEach(function (s) { secrets[s.getAttribute('data-secret')] = s.value; });
      ctx.state = live.state;
      var fs = typeof fields === 'function' ? fields(live.state) : fields;
      var n = document.createElement('div');
      n.className = opts.grid ? 'form-grid' : 'form';
      n.innerHTML = F.html(fs, [], live.state, ctx);
      if (inner) inner.replaceWith(n); else root.appendChild(n);
      inner = n;
      $$('[data-secret]', inner).forEach(function (s) { if (secrets[s.getAttribute('data-secret')]) s.value = secrets[s.getAttribute('data-secret')]; });
      binder = F.bind(inner, live, { rebuild: App.debounce(draw, 50) });
      binder.presence(live.peers);
      if (opts.drawn) opts.drawn(inner, live.state);
    }
    App.onLeave(function () { live.leave(); });
    if (opts.modal) opts.modal.el.addEventListener('mousedown', function (e) { if (e.target === opts.modal.el || e.target.closest('[data-close]')) live.leave(); });
    var api = {
      live: live,
      data: function () {
        var out = JSON.parse(JSON.stringify(live.state || {}));
        if (inner) $$('[data-secret]', inner).forEach(function (s) { if (s.value) setPath(out, s.getAttribute('data-secret'), s.value); });
        return out;
      },
      saved: function (state) {
        if (inner) $$('[data-secret]', inner).forEach(function (s) { s.value = ''; });
        if (App.socket) App.socket.emit('form:saved', { doc: docId, state: state });
      },
      leave: function () { live.leave(); },
    };
    return live.join(values).then(function () {
      if (live.others().length && JSON.stringify(live.state) !== JSON.stringify(values)) {
        var note = document.createElement('p'); note.className = 'unsaved-note'; note.textContent = 'Someone else has this form open: you see their unsaved changes live.';
        root.appendChild(note);
      }
      draw();
      if (opts.avatars) { var a = $(opts.avatars); if (a) a.innerHTML = App.avatars(live.peers, live.me); }
      return api;
    }).catch(function (e) {
      App.toast('Live editing unavailable: ' + e.message, 'err');
      live.state = values; live.set = function (p, v) { HemwebOps.apply(live.state, { t: 'set', path: p, v: v }); return Promise.resolve(); }; live.op = function (op) { HemwebOps.apply(live.state, op); draw(); return Promise.resolve(); }; live.focus = function () {};
      draw();
      return api;
    });
  };
  var saveBtn = function (label) { return '<button class="btn btn-red" data-save>' + esc(label || 'Save') + '</button>'; };
  var listen = function (fn) { App.onEvent = fn; App.onLeave(function () { if (App.onEvent === fn) App.onEvent = null; }); };

  // =========================== Dashboard ===========================
  V.dashboard = { title: 'Dashboard', render: function (c) {
    var jobs = [App.api('GET', '/pages').catch(function () { return null; })];
    jobs.push(App.can('shop.orders') ? App.api('GET', '/shop/orders').catch(function () { return null; }) : null);
    jobs.push(App.can('system.update') ? App.api('GET', '/system').catch(function () { return null; }) : null);
    return Promise.all(jobs).then(function (r) {
      var flat = []; (function walk(n) { (n || []).forEach(function (p) { flat.push(p); walk(p.children); }); })(r[0] && r[0].tree);
      var changes = flat.filter(function (p) { return p.has_changes; });
      var html = '<div class="grid">' +
        '<div class="card wedge stat"><b>' + flat.length + '</b><span>pages</span></div>' +
        '<div class="card wedge stat"><b>' + changes.length + '</b><span>pages with unpublished changes</span></div>' +
        (r[1] ? '<div class="card wedge stat"><b>' + App.money(r[1].stats.revenue) + '</b><span>revenue · ' + r[1].stats.orders + ' orders</span></div><div class="card wedge stat"><b>' + (r[1].stats.to_handle || 0) + '</b><span>paid orders to handle</span></div>' : '') +
        '</div><div class="grid-2" style="margin-top:1rem">' +
        '<div class="card"><h2>Unpublished changes</h2>' + (changes.length ? changes.map(function (p) { return '<div class="row" style="padding:.35rem 0"><a href="#/edit/page/' + p.id + '"><b translate="no">' + esc(p.title) + '</b></a><span class="muted small">' + esc(p.path) + '</span></div>'; }).join('') : '<p class="muted">Everything is published.</p>') + '</div>' +
        (r[1] ? '<div class="card"><h2>Latest orders</h2>' + (r[1].orders.slice(0, 6).map(function (o) { return '<div class="row" style="padding:.35rem 0"><a href="#/orders/' + o.id + '"><b>' + esc(o.number) + '</b></a><span class="muted small">' + esc(o.customer.name) + '</span><span class="right">' + App.money(o.total_cents) + '</span>' + statusChip(o.status) + '</div>'; }).join('') || '<p class="muted">No orders yet.</p>') + '</div>' : '') +
        (r[2] ? '<div class="card"><h2>Hemweb CMS ' + esc(r[2].codeVersion) + '</h2><p class="muted">Site created with ' + esc(r[2].createdWith || '–') + ' · database at ' + esc(r[2].siteVersion) + '</p>' + (r[2].pending.length ? chip(r[2].pending.length + ' pending migrations', 'warn') : chip('Up to date', 'ok')) + '</div>' : '') +
        '<div class="card"><h2>Tips</h2><p class="muted">Open a page and click any text to change it. When colleagues open the same page or form you see their changes as they type, with their name on the field they are editing.</p></div></div>';
      c.innerHTML = html;
    });
  } };

  // =========================== Pages ===========================
  V.pages = { title: 'Pages', render: function (c) {
    App.setTitle('Pages', App.can('pages.edit') ? '<button class="btn btn-red" id="new-page">' + I('plus') + 'New page</button>' : '');
    var data, dragging = null, curLang = null, groups = {};
    var multi = function () { return data && data.languages && data.languages.length > 1; };
    // translations per group: { group: { nl: id, en: id } }
    function index() { groups = {}; (function walk(n) { n.forEach(function (p) { var g = p.translation_of || p.id; (groups[g] = groups[g] || {})[p.lang] = p.id; walk(p.children); }); })(data.tree); }
    function langChips(p) {
      if (!multi()) return '';
      var g = groups[p.translation_of || p.id] || {};
      return data.languages.filter(function (l) { return l.code !== p.lang; }).map(function (l) {
        return g[l.code] ? '<a class="chip info" href="#/edit/page/' + g[l.code] + '" title="Edit the ' + esc(l.name) + ' version">' + esc(l.code.toUpperCase()) + ' ✓</a>'
          : (App.can('pages.edit') ? '<button class="chip" data-a="tr" data-lang="' + esc(l.code) + '" title="Translate to ' + esc(l.name) + '">+ ' + esc(l.code.toUpperCase()) + '</button>' : '');
      }).join('');
    }
    function row(p) {
      var acts = '<a class="btn btn-sm" href="#/edit/page/' + p.id + '">' + I('edit') + 'Edit</a>' +
        '<a class="icon-btn" href="' + esc(p.path) + (p.status === 'published' ? '' : '?cms_preview=1') + '" target="_blank" rel="noopener" title="View">' + I('eye') + '</a>' +
        (App.can('pages.edit') ? '<button class="icon-btn" data-a="sub" title="Add subpage">' + I('plus') + '</button><button class="icon-btn" data-a="dup" title="Duplicate">' + I('copy') + '</button>' : '') +
        (App.can('pages.publish') && !p.is_home ? (p.status === 'published' ? '<button class="btn btn-sm btn-ghost" data-a="unpub">Unpublish</button>' : '<button class="btn btn-sm btn-ghost" data-a="pub">Publish</button>') : '') +
        (App.can('pages.delete') && !p.is_home ? '<button class="icon-btn" data-a="del" title="Delete">' + I('trash') + '</button>' : '');
      return '<li data-id="' + p.id + '"' + (App.can('pages.edit') ? ' draggable="true"' : '') + '><div class="tree-row"><span class="handle">' + I('drag') + '</span><a class="title" href="#/edit/page/' + p.id + '">' + esc(p.title) + '</a><span class="path">' + esc(p.path) + '</span>' +
        (p.is_home ? chip('Home', 'dark') : '') + (p.status !== 'published' ? chip('Draft', 'warn') : p.has_changes ? chip('Unpublished changes', 'info') : chip('Published', 'ok')) + langChips(p) +
        '<span class="right row">' + acts + '</span></div>' + (p.children.length ? '<ul>' + p.children.map(row).join('') + '</ul>' : '') + '</li>';
    }
    function draw() {
      index();
      if (multi() && !data.languages.some(function (l) { return l.code === curLang; })) curLang = data.languages[0].code;
      var roots = multi() ? data.tree.filter(function (p) { return p.lang === curLang; }) : data.tree;
      var tabs = multi() ? '<div class="tabs" id="lang-tabs">' + data.languages.map(function (l) { return '<button type="button" data-lang-tab="' + esc(l.code) + '" class="' + (l.code === curLang ? 'on' : '') + '">' + esc(l.name) + '</button>'; }).join('') + '</div>' : '';
      c.innerHTML = tabs + (roots.length ? '<ul class="tree" id="tree">' + roots.map(row).join('') + '</ul><p class="small muted">Drag pages to change the order, or drop a page onto another to make it a subpage.' + (multi() ? ' Use + EN (or another language) to translate a page; its blocks are copied for you to translate.' : '') + '</p>' : '<div class="card empty">No pages yet.</div>');
    }
    function load() { return App.api('GET', '/pages').then(function (r) { data = r; if (!dragging) draw(); }); }
    var reload = App.debounce(load, 300);
    listen(function (ev) { if (ev === 'page:changed') reload(); });
    function create(parent) {
      App.prompt(parent ? 'New subpage' : 'New page', [{ name: 'title', label: 'Title', required: true }], 'Create').then(function (v) {
        if (v) App.api('POST', '/pages', { title: v.title, parent_id: parent || null, lang: curLang || undefined }).then(function (r) { App.go('#/edit/page/' + r.page.id); }).catch(App.fail);
      });
    }
    var nb = $('#new-page'); if (nb) nb.addEventListener('click', function () { create(null); });
    c.addEventListener('click', function (e) {
      var tab = e.target.closest('[data-lang-tab]'); if (tab) { curLang = tab.getAttribute('data-lang-tab'); draw(); return; }
      var b = e.target.closest('[data-a]'); if (!b) return;
      var id = +b.closest('li').getAttribute('data-id'), a = b.getAttribute('data-a');
      var title = $('.title', b.closest('li')).textContent;
      if (a === 'sub') create(id);
      if (a === 'tr') App.api('POST', '/pages/' + id + '/translate', { lang: b.getAttribute('data-lang') }).then(function (r) { App.toast('Translation created: translate the text and publish'); App.go('#/edit/page/' + r.page.id); }).catch(App.fail);
      if (a === 'dup') App.api('POST', '/pages/' + id + '/duplicate').then(function () { App.toast('Page duplicated'); load(); }).catch(App.fail);
      if (a === 'pub') App.api('POST', '/pages/' + id + '/publish').then(function () { App.toast('Published'); load(); }).catch(App.fail);
      if (a === 'unpub') App.api('POST', '/pages/' + id + '/unpublish').then(function () { App.toast('Page is now hidden from visitors'); load(); }).catch(App.fail);
      if (a === 'del') App.confirm('Delete “' + title + '”? Menu items pointing to it are removed too.', 'Delete', true).then(function (ok) { if (ok) App.api('DELETE', '/pages/' + id).then(function () { App.toast('Page deleted'); load(); }).catch(App.fail); });
    });
    // drag & drop: before / after / inside
    c.addEventListener('dragstart', function (e) { var li = e.target.closest('li[data-id]'); if (!li) return; dragging = li; li.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', li.getAttribute('data-id')); });
    c.addEventListener('dragend', function () { if (dragging) dragging.classList.remove('drag'); dragging = null; $$('.drop-before,.drop-after,.drop-inside', c).forEach(function (x) { x.classList.remove('drop-before', 'drop-after', 'drop-inside'); }); });
    c.addEventListener('dragover', function (e) {
      var li = e.target.closest('li[data-id]'); if (!li || !dragging || dragging.contains(li)) return;
      e.preventDefault();
      $$('.drop-before,.drop-after,.drop-inside', c).forEach(function (x) { x.classList.remove('drop-before', 'drop-after', 'drop-inside'); });
      var r = $('.tree-row', li).getBoundingClientRect(), y = (e.clientY - r.top) / r.height;
      li.classList.add(y < .28 ? 'drop-before' : y > .72 ? 'drop-after' : 'drop-inside');
    });
    c.addEventListener('drop', function (e) {
      var li = e.target.closest('li[data-id]'); if (!li || !dragging) return;
      e.preventDefault();
      var mode = li.classList.contains('drop-before') ? 'before' : li.classList.contains('drop-after') ? 'after' : 'inside';
      var target = +li.getAttribute('data-id'), moving = +dragging.getAttribute('data-id');
      var flat = []; (function walk(n, parent) { n.forEach(function (p) { flat.push({ id: p.id, parent: parent }); walk(p.children, p.id); }); })(data.tree, null);
      var t = flat.find(function (x) { return x.id === target; });
      var parent = mode === 'inside' ? target : t.parent;
      var sibs = flat.filter(function (x) { return x.parent === parent && x.id !== moving; }).map(function (x) { return x.id; });
      var at = mode === 'inside' ? sibs.length : sibs.indexOf(target) + (mode === 'after' ? 1 : 0);
      sibs.splice(at, 0, moving);
      dragging = null;
      App.api('PUT', '/pages-order', { items: sibs.map(function (id, i) { return { id: id, parent_id: parent, sort: i }; }) }).then(function (r) { data.tree = r.tree; draw(); App.toast('Order saved'); }).catch(function (err) { App.toast(err.message, 'err'); load(); });
    });
    return load();
  } };

  // =========================== Fixed blocks ===========================
  V.fixed = { title: 'Fixed blocks', render: function (c) {
    App.setTitle('Fixed blocks', '<button class="btn btn-red" id="new-fixed">' + I('plus') + 'New fixed block</button>');
    function load() {
      return App.api('GET', '/fixed').then(function (r) {
        c.innerHTML = '<p class="muted">Fixed blocks are shared content: the header bar, footer or a call to action that appears on many pages. Edit once, it changes everywhere.</p><div class="grid">' + r.fixed.map(function (f) {
          return '<div class="card wedge"><h3>' + esc(f.name) + '</h3><p class="small muted">' + esc(f.description || '') + '</p><p class="small"><span class="mono">' + esc(f.key) + '</span> · ' + (f.used_on.length ? 'on ' + f.used_on.map(function (p) { return esc(p.title); }).join(', ') : 'used by the theme') + '</p>' +
            '<div class="row">' + (f.has_changes ? chip('Unpublished changes', 'info') : chip('Published', 'ok')) + '</div><div class="row" style="margin-top:.8rem"><a class="btn btn-sm" href="#/edit/fixed/' + encodeURIComponent(f.key) + '">' + I('edit') + 'Edit</a>' +
            (f.has_changes ? '<button class="btn btn-sm" data-pub="' + esc(f.key) + '">Publish</button>' : '') + '<button class="icon-btn right" data-del="' + esc(f.key) + '" title="Delete">' + I('trash') + '</button></div></div>';
        }).join('') + '</div>';
      });
    }
    listen(function (ev) { if (ev === 'fixed:changed') load(); });
    $('#new-fixed').addEventListener('click', function () {
      App.api('GET', '/block-types').then(function (t) {
        App.prompt('New fixed block', [{ name: 'name', label: 'Name', required: true }, { name: 'description', label: 'Where is it used? (optional)' },
          { name: 'type', label: 'Start with', options: t.types.filter(function (x) { return x.type !== 'fixed'; }).map(function (x) { return [x.type, x.label]; }), value: 'richtext' }], 'Create').then(function (v) {
          if (v) App.api('POST', '/fixed', v).then(function (r) { App.go('#/edit/fixed/' + encodeURIComponent(r.fixed.key)); }).catch(App.fail);
        });
      });
    });
    c.addEventListener('click', function (e) {
      var p = e.target.closest('[data-pub]'), d = e.target.closest('[data-del]');
      if (p) App.api('POST', '/fixed/' + encodeURIComponent(p.getAttribute('data-pub')) + '/publish').then(function () { App.toast('Published'); load(); }).catch(App.fail);
      if (d) App.confirm('Delete this fixed block? Pages that place it will show nothing there.', 'Delete', true).then(function (ok) { if (ok) App.api('DELETE', '/fixed/' + encodeURIComponent(d.getAttribute('data-del'))).then(load).catch(App.fail); });
    });
    return load();
  } };

  // =========================== Navigation ===========================
  V.navigation = { title: 'Navigation', render: function (c, menuKey) {
    return Promise.all([App.api('GET', '/nav'), App.api('GET', '/pages')]).then(function (r) {
      var menus = r[0].menus, pages = [];
      (function walk(n, d) { n.forEach(function (p) { pages.push({ id: p.id, label: new Array(d + 1).join('— ') + p.title, title: p.title }); walk(p.children, d + 1); }); })(r[1].tree, 0);
      var menu = menus.find(function (m) { return m.key === menuKey; }) || menus[0];
      App.setTitle('Navigation', '<div class="presence" id="nav-people"></div><button class="btn btn-red" id="nav-save">Save menu</button>');
      c.innerHTML = '<div class="tabs">' + menus.map(function (m) { return '<button class="' + (m === menu ? 'on' : '') + '" data-menu="' + esc(m.key) + '">' + esc(m.label) + '</button>'; }).join('') + '</div><div id="nav-root"></div>' +
        '<div class="row" style="margin-top:1rem"><button class="btn" id="add-page">' + I('plus') + 'Add page</button><button class="btn" id="add-url">' + I('link') + 'Add link</button></div><p class="small muted">Use the arrows to reorder; → makes an item a submenu of the one above it. Changes are shared live with others on this screen and go live on the site when you save.</p>';
      $$('[data-menu]', c).forEach(function (b) { b.addEventListener('click', function () { App.go('#/navigation/' + b.getAttribute('data-menu')); }); });
      var root = $('#nav-root', c), live, binder;
      var strip = function (items) { return items.map(function (i) { return { label: i.label, type: i.type, page_id: i.page_id ? String(i.page_id) : '', url: i.url || '', new_tab: !!i.new_tab, children: strip(i.children || []) }; }); };
      var seed = { items: strip(menu.items) };
      function item(it, path) {
        var p = path.join('.');
        return '<li><div class="nav-item"><span class="handle muted">' + I('drag') + '</span>' +
          '<div class="field"><input data-bind="' + p + '.label" placeholder="Label"></div>' +
          '<div class="row" style="flex-wrap:nowrap"><select data-bind="' + p + '.type" style="width:7rem"><option value="page">Page</option><option value="url">Link</option></select>' +
          (it.type === 'page' ? '<div class="field grow"><select data-bind="' + p + '.page_id"><option value="">Choose…</option>' + pages.map(function (pg) { return '<option translate="no" value="' + pg.id + '">' + esc(pg.label) + '</option>'; }).join('') + '</select></div>'
            : '<div class="field grow"><input data-bind="' + p + '.url" placeholder="https://… or /path"></div>') + '</div>' +
          '<div class="row" style="flex-wrap:nowrap"><label class="check small" title="Open in a new tab"><input type="checkbox" data-bind="' + p + '.new_tab">↗</label>' +
          ['up', 'down', 'indent', 'outdent'].map(function (a) { return '<button class="icon-btn" data-mv="' + a + '" data-path="' + p + '" title="' + a + '">' + I(a) + '</button>'; }).join('') +
          '<button class="icon-btn" data-mv="del" data-path="' + p + '" title="Remove">' + I('trash') + '</button></div></div>' +
          (it.children && it.children.length ? '<ul class="tree">' + it.children.map(function (ch, i) { return item(ch, path.concat(['children', i])); }).join('') + '</ul>' : '') + '</li>';
      }
      function draw() { root.innerHTML = '<ul class="tree">' + (live.state.items || []).map(function (it, i) { return item(it, ['items', i]); }).join('') + '</ul>' + (live.state.items.length ? '' : '<div class="card empty">This menu is empty.</div>'); if (binder) { binder.fill(); binder.presence(live.peers); } }
      function structural(fn) { var items = JSON.parse(JSON.stringify(live.state.items)); fn(items); live.set(['items'], items).then(draw).catch(function () {}); }
      live = new App.Live('form:nav:' + menu.key, {
        op: function (op, info) { if (op.path.length <= 1 || op.path[op.path.length - 1] === 'type' || op.path[op.path.length - 1] === 'children') draw(); else binder.op(op); },
        reset: function () { draw(); },
        presence: function (p) { if (binder) binder.presence(p); $('#nav-people').innerHTML = App.avatars(p, live.me); },
      });
      App.onLeave(function () { live.leave(); });
      root.addEventListener('click', function (e) {
        var b = e.target.closest('[data-mv]'); if (!b) return;
        var path = b.getAttribute('data-path').split('.').map(function (s) { return /^\d+$/.test(s) ? +s : s; }), a = b.getAttribute('data-mv');
        structural(function (items) {
          var wrap = { items: items };
          var list = HemwebOps.get(wrap, path.slice(0, -1)), i = path[path.length - 1], it = list[i];
          if (a === 'del') list.splice(i, 1);
          if (a === 'up' && i > 0) { list.splice(i, 1); list.splice(i - 1, 0, it); }
          if (a === 'down' && i < list.length - 1) { list.splice(i, 1); list.splice(i + 1, 0, it); }
          if (a === 'indent' && i > 0) { list.splice(i, 1); (list[i - 1].children = list[i - 1].children || []).push(it); }
          if (a === 'outdent' && path.length > 2) { list.splice(i, 1); var parentList = HemwebOps.get(wrap, path.slice(0, -3)), pi = path[path.length - 3]; parentList.splice(pi + 1, 0, it); }
        });
      });
      $('#add-page', c).addEventListener('click', function () { structural(function (items) { items.push({ label: 'New item', type: 'page', page_id: '', url: '', new_tab: false, children: [] }); }); });
      $('#add-url', c).addEventListener('click', function () { structural(function (items) { items.push({ label: 'New link', type: 'url', page_id: '', url: 'https://', new_tab: false, children: [] }); }); });
      root.addEventListener('change', function (e) { var s = e.target.closest('select[data-bind$=".page_id"]'); if (!s) return; var inp = $('input[data-bind="' + s.getAttribute('data-bind').replace(/page_id$/, 'label') + '"]', root); if (inp && /^New item$/.test(inp.value)) { var pg = pages.find(function (x) { return String(x.id) === s.value; }); if (pg) { inp.value = pg.title; inp.dispatchEvent(new Event('input', { bubbles: true })); } } });
      $('#nav-save').addEventListener('click', function (e) {
        App.busy(e.currentTarget, App.api('PUT', '/nav/' + menu.key, { items: live.state.items.map(function norm(i) { return { label: i.label, type: i.type, page_id: i.page_id ? +i.page_id : null, url: i.url, new_tab: i.new_tab, children: (i.children || []).map(norm) }; }) })
          .then(function (res) { var st = { items: strip(res.items) }; if (App.socket) App.socket.emit('form:saved', { doc: 'form:nav:' + menu.key, state: st }); App.toast('Menu saved and live on the site'); }).catch(App.fail));
      });
      return live.join(seed).then(function () { binder = App.bindForm(root, live, {}); draw(); $('#nav-people').innerHTML = App.avatars(live.peers, live.me); });
    });
  } };

  // =========================== Media ===========================
  V.media = { title: 'Media', render: function (c) {
    c.innerHTML = '<div class="drop" id="drop">' + I('image') + '<p>Drop images here or <label class="btn btn-sm">choose files<input type="file" accept="image/*" multiple hidden></label></p><small>JPG, PNG, GIF, WebP or AVIF, up to 10 MB each.</small></div><div class="media-grid" id="grid" style="margin-top:1.25rem"></div>';
    var grid = $('#grid', c), items = [];
    function load() { return App.api('GET', '/media').then(function (r) { items = r.media; grid.innerHTML = items.map(function (m) { return '<button class="media-tile" data-id="' + m.id + '"><img src="' + esc(m.url) + '" alt="' + esc(m.alt) + '" loading="lazy"><div class="meta">' + esc(m.original || m.filename) + '</div></button>'; }).join('') || '<p class="muted">No images yet.</p>'; }); }
    App.uploader($('#drop', c), load);
    grid.addEventListener('click', function (e) {
      var t = e.target.closest('[data-id]'); if (!t) return;
      var m = items.find(function (x) { return x.id === +t.getAttribute('data-id'); });
      var md = App.modal(m.original || m.filename, '<img src="' + esc(m.url) + '" alt="" style="max-height:50vh;margin:auto;border-radius:10px"><div class="form" style="margin-top:1rem"><label class="field"><span>Address</span><div class="copy"><input readonly value="' + esc(m.url) + '"></div></label><label class="field"><span>Alternative text</span><input id="alt" value="' + esc(m.alt) + '"></label><p class="small muted">' + Math.round(m.size / 1024) + ' KB · ' + esc(m.mime) + ' · ' + esc(App.date(m.created_at)) + '</p></div>',
        { foot: '<button class="btn btn-danger" id="m-del">Delete</button><span class="grow"></span><button class="btn" data-close>Close</button><button class="btn btn-red" id="m-save">Save</button>' });
      $('#m-save', md.el).addEventListener('click', function () { App.api('PUT', '/media/' + m.id, { alt: $('#alt', md.el).value }).then(function () { md.close(); App.toast('Saved'); load(); }).catch(App.fail); });
      $('#m-del', md.el).addEventListener('click', function () { App.confirm('Delete this image? Pages that use it will show an empty spot.', 'Delete', true).then(function (ok) { if (ok) App.api('DELETE', '/media/' + m.id).then(function () { md.close(); load(); }).catch(App.fail); }); });
    });
    return load();
  } };

  // =========================== Orders ===========================
  function statusChip(s) { return chip(String(s).replace('_', ' '), { paid: 'ok', completed: 'ok', shipped: 'info', processing: 'info', pending_payment: 'warn', refunded: '', canceled: 'red', expired: 'red', failed: 'red' }[s]); }
  V.orders = { title: 'Orders', render: function (c, id) {
    var filter = '';
    function load() {
      return App.api('GET', '/shop/orders' + (filter ? '?status=' + filter : '')).then(function (r) {
        App.toHandle = r.stats.to_handle || 0;
        c.innerHTML = '<div class="row" style="margin-bottom:1rem"><select id="filter" style="width:auto"><option value="">All orders</option>' + r.statuses.map(function (s) { return '<option value="' + s + '"' + (s === filter ? ' selected' : '') + '>' + s.replace('_', ' ') + '</option>'; }).join('') + '</select><span class="muted right">' + r.stats.orders + ' orders · ' + App.money(r.stats.revenue) + ' revenue</span></div>' +
          (r.orders.length ? '<table class="table"><thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody>' + r.orders.map(function (o) {
            return '<tr data-id="' + o.id + '" style="cursor:pointer"><td><b>' + esc(o.number) + '</b></td><td>' + esc(App.date(o.created_at)) + '</td><td>' + esc(o.customer.name) + '<div class="small muted">' + esc(o.customer.email) + '</div></td><td>' + App.money(o.total_cents, o.currency) + '</td><td>' + statusChip(o.status) + (o.payment_mode === 'test' ? ' ' + chip('test') : '') + '</td><td class="actions"><button class="btn btn-sm">Open</button></td></tr>';
          }).join('') + '</tbody></table>' : '<div class="card empty">No orders yet.</div>');
        $('#filter', c).addEventListener('change', function (e) { filter = e.target.value; load(); });
      });
    }
    function open(oid) {
      App.api('GET', '/shop/orders/' + oid).then(function (r) {
        var o = r.order, cu = o.customer;
        var m = App.modal('Order ' + o.number, '<div class="grid-2"><div><h3>Customer</h3><p>' + esc(cu.name) + '<br><a href="mailto:' + esc(cu.email) + '">' + esc(cu.email) + '</a><br>' + esc(cu.phone || '') + '</p><p>' + esc(cu.street) + '<br>' + esc(cu.postal_code) + ' ' + esc(cu.city) + '<br>' + esc(cu.country) + '</p>' + (o.note ? '<p class="unsaved-note">' + esc(o.note) + '</p>' : '') + '</div>' +
          '<div><h3>Order</h3>' + o.items.map(function (l) { return '<div class="row"><span>' + l.qty + ' × ' + esc(l.name) + '</span><span class="right">' + App.money(l.total_cents, o.currency) + '</span></div>'; }).join('') +
          '<div class="row"><span>Shipping</span><span class="right">' + App.money(o.shipping_cents, o.currency) + '</span></div><div class="row"><b>Total</b><b class="right">' + App.money(o.total_cents, o.currency) + '</b></div><p class="small muted">incl. ' + App.money(o.vat_cents, o.currency) + ' VAT · ' + statusChip(o.status) + ' · Mollie ' + esc(o.payment_id || '–') + ' (' + esc(o.payment_mode || '') + ')</p></div></div>' +
          '<h3 style="margin-top:1rem">History</h3><table class="table"><tbody>' + r.events.map(function (ev) { return '<tr><td class="small">' + esc(App.date(ev.created_at)) + '</td><td class="small">' + esc(ev.message) + '</td></tr>'; }).join('') + '</tbody></table>',
          { wide: true, foot: '<button class="btn" data-o="sync">' + I('refresh') + 'Check with Mollie</button><button class="btn" data-o="refund">Refund</button><span class="grow"></span><select id="o-status" style="width:auto"><option value="">Set status…</option><option value="processing">Processing</option><option value="shipped">Shipped</option><option value="completed">Completed</option><option value="canceled">Cancelled</option></select>' });
        $('#o-status', m.el).addEventListener('change', function (e) { if (e.target.value) App.api('PUT', '/shop/orders/' + o.id + '/status', { status: e.target.value }).then(function () { App.toast('Status updated'); m.close(); open(o.id); load(); }).catch(App.fail); });
        $$('[data-o]', m.el).forEach(function (b) {
          b.addEventListener('click', function () {
            if (b.getAttribute('data-o') === 'sync') App.busy(b, App.api('POST', '/shop/orders/' + o.id + '/sync').then(function (x) { App.toast('Mollie says: ' + x.payment.status); m.close(); open(o.id); load(); }).catch(App.fail));
            else App.prompt('Refund ' + o.number, [{ name: 'amount', label: 'Amount in euros', value: eur(o.total_cents), hint: 'Full amount by default.' }], 'Refund via Mollie').then(function (v) {
              if (v) App.busy(b, App.api('POST', '/shop/orders/' + o.id + '/refund', { amount_cents: cents(v.amount) }).then(function () { App.toast('Refund requested at Mollie'); m.close(); open(o.id); load(); }).catch(App.fail));
            });
          });
        });
      }).catch(App.fail);
    }
    c.addEventListener('click', function (e) { var tr = e.target.closest('tr[data-id]'); if (tr) open(+tr.getAttribute('data-id')); });
    listen(function (ev) { if (/^order:/.test(ev)) load(); });
    return load().then(function () { if (id) open(+id); });
  } };

  // =========================== Products ===========================
  V.products = { title: 'Products', render: function (c) {
    App.setTitle('Products', '<button class="btn btn-red" id="new-prod">' + I('plus') + 'New product</button>');
    function load() {
      return App.api('GET', '/shop/products').then(function (r) {
        c.innerHTML = r.products.length ? '<table class="table"><thead><tr><th></th><th>Product</th><th>Price</th><th>Stock</th><th>Status</th><th></th></tr></thead><tbody>' + r.products.map(function (p) {
          return '<tr><td style="width:56px">' + (p.image ? '<img src="' + esc(p.image) + '" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:8px">' : '') + '</td><td><b>' + esc(p.name) + '</b><div class="small muted">' + esc(p.url) + '</div></td><td>' + App.money(p.price_cents) + '</td><td>' + (p.stock == null ? '∞' : p.stock) + '</td><td>' + (p.active ? chip('In shop', 'ok') : chip('Hidden')) + '</td><td class="actions"><button class="btn btn-sm" data-edit="' + p.id + '">Edit</button><button class="icon-btn" data-del="' + p.id + '">' + I('trash') + '</button></td></tr>';
        }).join('') + '</tbody></table>' : '<div class="card empty">No products yet.</div>';
        c._products = r.products;
      });
    }
    var fields = [
      { name: 'name', type: 'text', label: 'Name' }, { name: 'slug', type: 'text', label: 'URL part', hint: 'Product page: /product/<url part>' },
      { name: 'summary', type: 'textarea', label: 'Short description' }, { name: 'description', type: 'richtext', label: 'Description' },
      { name: 'price', type: 'text', label: 'Price in euros (incl. VAT)', input: 'text' }, { name: 'vat_rate', type: 'select', label: 'VAT', options: [['21', '21%'], ['9', '9%'], ['0', '0%']] },
      { name: 'stock', type: 'text', label: 'Stock', hint: 'Leave empty for unlimited.' }, { name: 'image', type: 'image', label: 'Image' },
      { name: 'compare', type: 'text', label: 'Was price in euros (optional)', hint: 'Shown crossed out next to the price, with a sale label.' },
      { name: 'category', type: 'text', label: 'Category', hint: 'Products blocks can show one category.' },
      { name: 'active', type: 'checkbox', label: 'Show in the shop' }, { name: 'featured', type: 'checkbox', label: 'Featured product' }, { name: 'sort', type: 'number', label: 'Sort order' },
    ];
    function edit(p) {
      var box = document.createElement('div');
      var m = App.modal(p ? 'Edit product' : 'New product', box, { wide: true, foot: '<div class="presence" id="pr-people"></div><span class="grow"></span><button class="btn" data-close>Cancel</button>' + saveBtn() });
      var values = p ? { name: p.name, slug: p.slug, summary: p.summary, description: p.description, price: eur(p.price_cents), vat_rate: String(p.vat_rate), stock: p.stock == null ? '' : String(p.stock), image: p.image, active: !!p.active, sort: p.sort, compare: p.compare_cents ? eur(p.compare_cents) : '', category: p.category || '', featured: !!p.featured }
        : { name: '', slug: '', summary: '', description: '', price: '0.00', vat_rate: '21', stock: '', image: '', active: true, sort: 0, compare: '', category: '', featured: false };
      App.liveFields('form:product:' + (p ? p.id : 'new-' + App.user.id + '-' + Date.now()), box, fields, values, { modal: m, avatars: '#pr-people' }).then(function (f) {
        $('[data-save]', m.el).addEventListener('click', function (e) {
          var v = f.data();
          var body = { name: v.name, slug: v.slug, summary: v.summary, description: v.description, price_cents: cents(v.price), vat_rate: +v.vat_rate, stock: v.stock === '' ? null : +v.stock, image: v.image, active: v.active, sort: v.sort, compare_cents: v.compare ? cents(v.compare) : null, category: v.category, featured: v.featured };
          App.busy(e.currentTarget, App.api(p ? 'PUT' : 'POST', '/shop/products' + (p ? '/' + p.id : ''), body).then(function (r) {
            var q = r.product; f.saved({ name: q.name, slug: q.slug, summary: q.summary, description: q.description, price: eur(q.price_cents), vat_rate: String(q.vat_rate), stock: q.stock == null ? '' : String(q.stock), image: q.image, active: q.active, sort: q.sort, compare: q.compare_cents ? eur(q.compare_cents) : '', category: q.category || '', featured: !!q.featured });
            App.toast('Product saved'); f.leave(); m.close(); load();
          }).catch(App.fail));
        });
      });
    }
    $('#new-prod').addEventListener('click', function () { edit(null); });
    c.addEventListener('click', function (e) {
      var ed = e.target.closest('[data-edit]'), d = e.target.closest('[data-del]');
      if (ed) edit(c._products.find(function (p) { return p.id === +ed.getAttribute('data-edit'); }));
      if (d) App.confirm('Delete this product?', 'Delete', true).then(function (ok) { if (ok) App.api('DELETE', '/shop/products/' + d.getAttribute('data-del')).then(load).catch(App.fail); });
    });
    return load();
  } };

  // =========================== Shop settings (Mollie) ===========================
  V['shop-settings'] = { title: 'Shop settings', render: function (c) {
    return App.api('GET', '/shop/settings').then(function (r) {
      var s = r.settings;
      App.setTitle('Shop settings', '<div class="presence" id="ss-people"></div>' + saveBtn());
      c.innerHTML = '<div class="grid-2"><div class="card" id="ss-form"><h2>Payments with Mollie</h2></div><div class="stack"><div class="card"><h3>Connection check</h3><p class="small muted">Lists the payment methods switched on in your Mollie dashboard.</p><div class="row"><button class="btn" data-test="test">Test the test key</button><button class="btn" data-test="live">Test the live key</button></div><div id="ss-methods" class="small" style="margin-top:.75rem"></div></div>' +
        '<div class="card"><h3>Webhook</h3><p class="small muted">Mollie reports payment updates to this address. It only works on a public https address; on localhost the order page checks the status itself.</p><div class="copy"><input readonly value="' + esc(s.webhook_url) + '"></div></div></div></div>';
      var keyInfo = function (set, masked) { return set ? 'Stored: ' + masked + ' (type a new key to replace it, or - to remove)' : 'Not set'; };
      var fields = [
        { name: 'checkout_enabled', type: 'checkbox', label: 'Checkout is open' },
        { name: 'mode', type: 'select', label: 'Mode', options: [['test', 'Test (no real payments)'], ['live', 'Live']] },
        { name: 'test_key', type: 'secret', label: 'Test API key', placeholder: 'test_…', hint: keyInfo(s.test_key_set, s.test_key_masked) },
        { name: 'live_key', type: 'secret', label: 'Live API key', placeholder: 'live_…', hint: keyInfo(s.live_key_set, s.live_key_masked) },
        { name: 'public_url', type: 'text', input: 'url', label: 'Public address of the shop (optional)', placeholder: 'https://www.example.com', hint: 'Overrides the site address for Mollie return and webhook URLs.' },
        { name: 'shipping', type: 'text', label: 'Shipping costs (€)' }, { name: 'free_from', type: 'text', label: 'Free shipping from (€, 0 = never)' },
        { name: 'order_prefix', type: 'text', label: 'Order number prefix' }, { name: 'description', type: 'text', label: 'Payment description', hint: '{number} is replaced by the order number.' },
        { name: 'locale', type: 'select', label: 'Language of the Mollie payment page', options: [['nl_NL', 'Dutch'], ['en_US', 'English'], ['de_DE', 'German'], ['fr_FR', 'French']] },
        { name: 'terms_url', type: 'text', label: 'Terms and conditions page (optional)', placeholder: '/terms' },
      ];
      var values = { checkout_enabled: s.checkout_enabled, mode: s.mode, public_url: s.public_url, shipping: eur(s.shipping_cents), free_from: eur(s.free_shipping_from_cents), order_prefix: s.order_prefix, description: s.description, locale: s.locale, terms_url: s.terms_url };
      return App.liveFields('form:shop-settings', $('#ss-form', c), fields, values, { avatars: '#ss-people' }).then(function (f) {
        $('[data-save]').addEventListener('click', function (e) {
          var v = f.data();
          App.busy(e.currentTarget, App.api('PUT', '/shop/settings', { checkout_enabled: v.checkout_enabled, mode: v.mode, test_key: v.test_key || '', live_key: v.live_key || '', public_url: v.public_url, shipping_cents: cents(v.shipping), free_shipping_from_cents: cents(v.free_from), order_prefix: v.order_prefix, description: v.description, locale: v.locale, terms_url: v.terms_url })
            .then(function (res) { f.saved(values = Object.assign({}, v, { test_key: undefined, live_key: undefined })); App.toast('Shop settings saved'); App.go('#/shop-settings'); }).catch(App.fail));
        });
        $$('[data-test]', c).forEach(function (b) {
          b.addEventListener('click', function () {
            App.busy(b, App.api('POST', '/shop/settings/test', { mode: b.getAttribute('data-test') }).then(function (x) {
              $('#ss-methods').innerHTML = chip('Connected (' + x.mode + ')', 'ok') + '<p>' + x.methods.map(function (mm) { return esc(mm.description); }).join(', ') + '</p>';
            }).catch(function (err) { $('#ss-methods').innerHTML = chip('Failed', 'red') + '<p>' + esc(err.message) + '</p>'; }));
          });
        });
      });
    });
  } };

  // =========================== Mail ===========================
  V['mail-templates'] = { title: 'Email templates', render: function (c) {
    App.setTitle('Email templates', '<button class="btn btn-red" id="new-tpl">' + I('plus') + 'New template</button>');
    function load() {
      return App.api('GET', '/mail/templates').then(function (r) {
        c.innerHTML = '<table class="table"><thead><tr><th>Template</th><th>Subject</th><th>Status</th><th></th></tr></thead><tbody>' + r.templates.map(function (t) {
          return '<tr><td><b>' + esc(t.name) + '</b><div class="small muted mono">' + esc(t.key) + '</div><div class="small muted">' + esc(t.description) + '</div></td><td>' + esc(t.subject) + '</td><td>' + (t.enabled ? chip('On', 'ok') : chip('Off')) + (t.system ? ' ' + chip('System', 'dark') : '') + '</td>' +
            '<td class="actions"><a class="btn btn-sm" href="#/edit/mail/' + t.id + '">' + I('edit') + 'Design</a><button class="icon-btn" data-copy="' + t.id + '" title="Duplicate">' + I('copy') + '</button>' + (t.system ? '' : '<button class="icon-btn" data-del="' + t.id + '" title="Delete">' + I('trash') + '</button>') + '</td></tr>';
        }).join('') + '</tbody></table><p class="small muted">System templates are sent by the CMS (order confirmations, welcome mails). Open one to change its design visually: click the text in the preview.</p>';
      });
    }
    $('#new-tpl').addEventListener('click', function () {
      App.prompt('New email template', [{ name: 'name', label: 'Name', required: true }, { name: 'subject', label: 'Subject' }], 'Create').then(function (v) {
        if (v) App.api('POST', '/mail/templates', v).then(function (r) { App.go('#/edit/mail/' + r.template.id); }).catch(App.fail);
      });
    });
    c.addEventListener('click', function (e) {
      var cp = e.target.closest('[data-copy]'), d = e.target.closest('[data-del]');
      if (cp) App.prompt('Duplicate template', [{ name: 'name', label: 'Name of the copy', required: true }], 'Duplicate').then(function (v) { if (v) App.api('POST', '/mail/templates', { name: v.name, copy_from: +cp.getAttribute('data-copy') }).then(load).catch(App.fail); });
      if (d) App.confirm('Delete this template?', 'Delete', true).then(function (ok) { if (ok) App.api('DELETE', '/mail/templates/' + d.getAttribute('data-del')).then(load).catch(App.fail); });
    });
    return load();
  } };

  V['mail-log'] = { title: 'Mail log', render: function (c) {
    return App.api('GET', '/mail/log').then(function (r) {
      c.innerHTML = r.log.length ? '<table class="table"><thead><tr><th>Sent</th><th>To</th><th>Subject</th><th>Status</th><th></th></tr></thead><tbody>' + r.log.map(function (m) {
        return '<tr><td class="small">' + esc(App.date(m.created_at)) + '</td><td>' + esc(m.to_email) + '</td><td>' + esc(m.subject) + '<div class="small muted mono">' + esc(m.template_key) + '</div></td><td>' + chip(m.status, m.status === 'sent' ? 'ok' : m.status === 'failed' ? 'red' : 'warn') + (m.error ? '<div class="small muted">' + esc(m.error) + '</div>' : '') + '</td><td class="actions"><button class="btn btn-sm" data-view="' + m.id + '">View</button></td></tr>';
      }).join('') + '</tbody></table>' : '<div class="card empty">No mail sent yet.</div>';
      c.addEventListener('click', function (e) { var b = e.target.closest('[data-view]'); if (b) App.modal('Email', '<iframe src="/admin/mail-log/' + b.getAttribute('data-view') + '" style="width:100%;height:70vh;border:0;border-radius:8px;background:#F5F6F8" sandbox></iframe>', { wide: true }); });
    });
  } };

  V['mail-settings'] = { title: 'SMTP settings', render: function (c) {
    return App.api('GET', '/mail/settings').then(function (r) {
      var s = r.settings;
      App.setTitle('SMTP settings', '<div class="presence" id="ms-people"></div>' + saveBtn());
      c.innerHTML = '<div class="grid-2"><div class="card" id="ms-form"><h2>Outgoing mail</h2></div><div class="card"><h3>Check</h3><p class="small muted">Save first, then verify the connection or send yourself a test mail.</p><div class="row"><button class="btn" id="ms-verify">Verify connection</button><button class="btn" id="ms-test">' + I('send') + 'Send test mail</button></div><div id="ms-result" style="margin-top:.75rem"></div>' +
        '<h3 style="margin-top:1.5rem">Common settings</h3><p class="small muted">Port 587 with STARTTLS or 465 with TLS. For Microsoft 365 use smtp.office365.com:587, for Gmail smtp.gmail.com:587 with an app password.</p></div></div>';
      var fields = [
        { name: 'transport', type: 'select', label: 'Delivery', options: [['log', 'Do not send, keep in the mail log only'], ['smtp', 'Send through SMTP']] },
        { name: 'host', type: 'text', label: 'SMTP server', placeholder: 'smtp.example.com' }, { name: 'port', type: 'number', label: 'Port' },
        { name: 'security', type: 'select', label: 'Encryption', options: [['starttls', 'STARTTLS (port 587)'], ['tls', 'TLS (port 465)'], ['none', 'None (not recommended)']] },
        { name: 'user', type: 'text', label: 'User name' }, { name: 'pass', type: 'secret', label: 'Password', hint: s.pass_set ? 'A password is stored. Type a new one to replace it, or - to remove.' : 'Not set' },
        { name: 'from_name', type: 'text', label: 'Sender name' }, { name: 'from_email', type: 'text', input: 'email', label: 'Sender address' },
        { name: 'reply_to', type: 'text', input: 'email', label: 'Reply-to address (optional)' }, { name: 'admin_email', type: 'text', input: 'email', label: 'Notifications to (new orders)' },
      ];
      var values = { transport: s.transport, host: s.host, port: s.port, security: s.security, user: s.user, from_name: s.from_name, from_email: s.from_email, reply_to: s.reply_to, admin_email: s.admin_email };
      return App.liveFields('form:mail-settings', $('#ms-form', c), fields, values, { avatars: '#ms-people' }).then(function (f) {
        $('[data-save]').addEventListener('click', function (e) {
          var v = f.data();
          App.busy(e.currentTarget, App.api('PUT', '/mail/settings', v).then(function (res) { var st = Object.assign({}, res.settings); delete st.pass; delete st.pass_set; f.saved(st); App.toast('Mail settings saved'); }).catch(App.fail));
        });
        var out = $('#ms-result');
        $('#ms-verify').addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('POST', '/mail/settings/verify').then(function (x) { out.innerHTML = chip('OK', 'ok') + ' ' + esc(x.message); }).catch(function (err) { out.innerHTML = chip('Failed', 'red') + ' ' + esc(err.message); })); });
        $('#ms-test').addEventListener('click', function (e) {
          var b = e.currentTarget;
          App.prompt('Send a test mail', [{ name: 'to', label: 'To', type: 'email', value: App.user.email, required: true }], 'Send').then(function (v) {
            if (v) App.busy(b, App.api('POST', '/mail/settings/test', v).then(function (x) { out.innerHTML = chip(x.status, x.status === 'sent' ? 'ok' : 'warn') + ' ' + esc(x.message); }).catch(function (err) { out.innerHTML = chip('Failed', 'red') + ' ' + esc(err.message); }));
          });
        });
      });
    });
  } };

  // =========================== Users ===========================
  function hashFor(pw) { return App.api('GET', '/auth/params').then(function (params) { return HemwebHash(pw, params); }); }
  V.users = { title: 'Users', render: function (c, tab) {
    App.setTitle('Users', '<button class="btn btn-red" id="new-user">' + I('plus') + 'New user</button>');
    var roles = [];
    function load() {
      return Promise.all([App.api('GET', '/users'), App.api('GET', '/roles')]).then(function (r) {
        roles = r[1].roles;
        c.innerHTML = '<div class="tabs"><button class="on">Users</button><button id="sec-tab">Security log</button></div><table class="table"><thead><tr><th>User</th><th>Role</th><th>Sign-in</th><th>Last sign-in</th><th></th></tr></thead><tbody>' + r[0].users.map(function (u) {
          return '<tr><td><b>' + esc(u.name || '–') + '</b><div class="small muted">' + esc(u.email) + '</div></td><td>' + esc(u.role) + (u.active ? '' : ' ' + chip('Disabled', 'red')) + '</td><td>' + (u.has_password ? chip('password') + ' ' : '') + u.providers.map(function (p) { return chip(p, 'info'); }).join(' ') + '</td><td class="small">' + esc(App.date(u.last_login)) + '</td>' +
            '<td class="actions"><button class="btn btn-sm" data-edit="' + u.id + '">Edit</button><button class="icon-btn" data-out="' + u.id + '" title="Sign out on all devices">' + I('out') + '</button>' + (u.id !== App.user.id ? '<button class="icon-btn" data-del="' + u.id + '" title="Delete">' + I('trash') + '</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table>';
        c._users = r[0].users;
        $('#sec-tab', c).addEventListener('click', securityLog);
      });
    }
    function securityLog() {
      App.api('GET', '/security-log').then(function (r) {
        c.innerHTML = '<div class="tabs"><button id="u-tab">Users</button><button class="on">Security log</button></div><table class="table"><thead><tr><th>When</th><th>Event</th><th>User</th><th>IP</th><th>Details</th></tr></thead><tbody>' + r.log.map(function (l) {
          var bad = /failed|rejected|blocked|csrf/.test(l.event);
          return '<tr><td class="small">' + esc(App.date(l.created_at)) + '</td><td>' + chip(l.event.replace(/_/g, ' '), bad ? 'red' : l.event === 'login' ? 'ok' : '') + '</td><td class="small">' + esc(l.email) + '</td><td class="small mono">' + esc(l.ip) + '</td><td class="small muted">' + esc(l.detail) + '</td></tr>';
        }).join('') + '</tbody></table>';
        $('#u-tab', c).addEventListener('click', load);
      }).catch(App.fail);
    }
    var roleOpts = function () { return roles.map(function (r) { return [String(r.id), r.name]; }); };
    function edit(u) {
      var box = document.createElement('div');
      var m = App.modal(u ? 'Edit user' : 'New user', box, { foot: '<div class="presence" id="us-people"></div><span class="grow"></span><button class="btn" data-close>Cancel</button>' + saveBtn(u ? 'Save' : 'Create user') });
      var fields = [
        { name: 'email', type: 'text', input: 'email', label: 'Email address' }, { name: 'name', type: 'text', label: 'Name' },
        { name: 'role_id', type: 'select', label: 'Role', options: roleOpts() },
        { name: 'password', type: 'secret', label: u ? 'New password (optional)' : 'Password (optional)', hint: u ? 'Leave empty to keep the current password.' : 'Leave empty for users who only sign in with Google, Microsoft, Apple or Firebase.' },
      ].concat(u ? [{ name: 'active', type: 'checkbox', label: 'Account is active' }] : [{ name: 'send_welcome', type: 'checkbox', label: 'Send a welcome email' }]);
      var values = u ? { email: u.email, name: u.name, role_id: String(u.role_id), active: u.active } : { email: '', name: '', role_id: String((roles.find(function (r) { return !r.system; }) || roles[0]).id), send_welcome: true };
      App.liveFields('form:user:' + (u ? u.id : 'new-' + App.user.id + '-' + Date.now()), box, fields, values, { modal: m, avatars: '#us-people' }).then(function (f) {
        $('[data-save]', m.el).addEventListener('click', function (e) {
          var v = f.data();
          var p = v.password ? (v.password.length < 10 ? Promise.reject(new Error('Use at least 10 characters for the password')) : hashFor(v.password)) : Promise.resolve(null);
          App.busy(e.currentTarget, p.then(function (hash) {
            var body = { email: v.email, name: v.name, role_id: +v.role_id };
            if (hash) body.hash = hash;
            if (u) body.active = v.active; else body.send_welcome = v.send_welcome;
            return App.api(u ? 'PUT' : 'POST', '/users' + (u ? '/' + u.id : ''), body);
          }).then(function (res) {
            f.saved({ email: v.email, name: v.name, role_id: v.role_id, active: v.active, send_welcome: v.send_welcome });
            App.toast(u ? 'User saved' : 'User created' + (res.mail ? ' · welcome mail: ' + res.mail.status : ''));
            f.leave(); m.close(); load();
          }).catch(App.fail));
        });
      });
    }
    $('#new-user').addEventListener('click', function () { edit(null); });
    c.addEventListener('click', function (e) {
      var ed = e.target.closest('[data-edit]'), d = e.target.closest('[data-del]'), o = e.target.closest('[data-out]');
      if (ed) edit(c._users.find(function (u) { return u.id === +ed.getAttribute('data-edit'); }));
      if (o) App.api('POST', '/users/' + o.getAttribute('data-out') + '/revoke-sessions').then(function (r) { App.toast(r.revoked + ' session(s) signed out'); }).catch(App.fail);
      if (d) App.confirm('Delete this user?', 'Delete', true).then(function (ok) { if (ok) App.api('DELETE', '/users/' + d.getAttribute('data-del')).then(load).catch(App.fail); });
    });
    return load();
  } };

  // =========================== Roles ===========================
  V.roles = { title: 'Roles', render: function (c) {
    App.setTitle('Roles', '<button class="btn btn-red" id="new-role">' + I('plus') + 'New role</button>');
    var perms = [];
    function load() {
      return App.api('GET', '/roles').then(function (r) {
        perms = r.permissions;
        c.innerHTML = '<div class="grid">' + r.roles.map(function (ro) {
          return '<div class="card wedge"><h3>' + esc(ro.name) + '</h3><p class="small muted">' + esc(ro.description) + '</p><p class="small">' + (ro.permissions.indexOf('*') >= 0 ? chip('Everything', 'dark') : ro.permissions.length + ' permissions') + ' · ' + ro.users + ' user(s)</p><div class="row"><button class="btn btn-sm" data-edit="' + ro.id + '">' + (ro.system ? 'View' : 'Edit') + '</button>' + (ro.system ? '' : '<button class="icon-btn right" data-del="' + ro.id + '">' + I('trash') + '</button>') + '</div></div>';
        }).join('') + '</div>';
        c._roles = r.roles;
      });
    }
    function edit(ro) {
      var box = document.createElement('div');
      var groups = {}; perms.forEach(function (p) { (groups[p.group] = groups[p.group] || []).push([p.key, p.label]); });
      var fields = [{ name: 'name', type: 'text', label: 'Name', readonly: ro && ro.system }, { name: 'description', type: 'text', label: 'Description' }]
        .concat(ro && ro.system ? [{ type: 'html', html: '<p class="unsaved-note">The Administrator role always has every permission.</p>' }] : Object.keys(groups).map(function (g) { return { name: 'permissions', type: 'checks', label: g, options: groups[g] }; }));
      var m = App.modal(ro ? 'Role: ' + ro.name : 'New role', box, { wide: true, foot: '<div class="presence" id="ro-people"></div><span class="grow"></span><button class="btn" data-close>Close</button>' + saveBtn() });
      App.liveFields('form:role:' + (ro ? ro.id : 'new-' + Date.now()), box, fields, { name: ro ? ro.name : '', description: ro ? ro.description : '', permissions: ro ? ro.permissions : [] }, { modal: m, avatars: '#ro-people' }).then(function (f) {
        $('[data-save]', m.el).addEventListener('click', function (e) {
          var v = f.data();
          App.busy(e.currentTarget, App.api(ro ? 'PUT' : 'POST', '/roles' + (ro ? '/' + ro.id : ''), v).then(function () { f.saved(v); App.toast('Role saved'); f.leave(); m.close(); load(); }).catch(App.fail));
        });
      });
    }
    $('#new-role').addEventListener('click', function () { edit(null); });
    c.addEventListener('click', function (e) {
      var ed = e.target.closest('[data-edit]'), d = e.target.closest('[data-del]');
      if (ed) edit(c._roles.find(function (r) { return r.id === +ed.getAttribute('data-edit'); }));
      if (d) App.confirm('Delete this role?', 'Delete', true).then(function (ok) { if (ok) App.api('DELETE', '/roles/' + d.getAttribute('data-del')).then(load).catch(App.fail); });
    });
    return load();
  } };

  // =========================== Login providers ===========================
  V['login-providers'] = { title: 'Login providers', render: function (c) {
    return App.api('GET', '/auth-settings').then(function (r) {
      var s = r.settings;
      App.setTitle('Login providers', '<div class="presence" id="lp-people"></div>' + saveBtn());
      var copy = function (label, v) { return { type: 'html', html: '<label class="field"><span>' + esc(label) + '</span><div class="copy"><input readonly value="' + esc(v) + '"></div></label>' }; };
      var secretHint = function (p) { return p.secret_set ? 'Stored: ' + p.secret_masked + ' (type a new value to replace it, - to remove)' : 'Not set'; };
      var gp = s.providers.google, mp = s.providers.microsoft, ap = s.providers.apple;
      var fields = [
        { type: 'html', html: '<h2>General</h2>' },
        { name: 'password_login', type: 'checkbox', label: 'Allow signing in with email and password' },
        { name: 'auto_create', type: 'checkbox', label: 'Create accounts automatically for new people who sign in with a provider' },
        { name: 'allowed_domains', type: 'text', label: 'Only for these email domains (comma separated)', placeholder: 'example.com, example.nl', hint: 'Recommended when automatic accounts are on.' },
        { name: 'default_role_id', type: 'select', label: 'Role for automatic accounts', options: [['', '—']].concat(r.roles.filter(function (x) { return !x.admin; }).map(function (x) { return [String(x.id), x.name]; })) },
        { type: 'html', html: '<hr><h2>' + App.providerIcon('google') + ' Google</h2><p class="small muted">Google Cloud console → APIs &amp; Services → Credentials → OAuth client ID (Web application).</p>' },
        { path: ['providers', 'google', 'enabled'], type: 'checkbox', label: 'Enable Sign in with Google' },
        { path: ['providers', 'google', 'client_id'], type: 'text', label: 'Client ID' },
        { name: 'providers.google.client_secret', type: 'secret', label: 'Client secret', hint: secretHint(gp) },
        copy('Authorised redirect URI', gp.redirect_uri),
        { type: 'html', html: '<div class="row"><button type="button" class="btn btn-sm" data-test="google">Check Google</button></div><hr><h2>' + App.providerIcon('microsoft') + ' Microsoft</h2><p class="small muted">Microsoft Entra admin center → App registrations → New registration (Web platform), then Certificates &amp; secrets.</p>' },
        { path: ['providers', 'microsoft', 'enabled'], type: 'checkbox', label: 'Enable Sign in with Microsoft' },
        { path: ['providers', 'microsoft', 'client_id'], type: 'text', label: 'Application (client) ID' },
        { name: 'providers.microsoft.client_secret', type: 'secret', label: 'Client secret value', hint: secretHint(mp) },
        { path: ['providers', 'microsoft', 'tenant'], type: 'text', label: 'Tenant', hint: 'Your tenant ID or domain limits sign-in to your organisation (recommended). "common" allows any Microsoft account; then accounts are only matched by email when Microsoft verified the address.' },
        copy('Redirect URI', mp.redirect_uri),
        { type: 'html', html: '<div class="row"><button type="button" class="btn btn-sm" data-test="microsoft">Check Microsoft</button></div><hr><h2>' + App.providerIcon('apple') + ' Apple</h2><p class="small muted">Apple Developer → Identifiers → Services ID (with Sign in with Apple) and Keys → a key with Sign in with Apple (.p8). Apple requires https.</p>' },
        { path: ['providers', 'apple', 'enabled'], type: 'checkbox', label: 'Enable Sign in with Apple' },
        { path: ['providers', 'apple', 'client_id'], type: 'text', label: 'Services ID', placeholder: 'com.example.web' },
        { path: ['providers', 'apple', 'team_id'], type: 'text', label: 'Team ID' }, { path: ['providers', 'apple', 'key_id'], type: 'text', label: 'Key ID' },
        { name: 'providers.apple.private_key', type: 'secret', label: 'Private key (.p8 contents)', hint: ap.secret_set ? 'A key is stored. Paste a new one to replace it.' : 'Not set' },
        copy('Return URL', ap.redirect_uri),
        { type: 'html', html: '<div class="row"><button type="button" class="btn btn-sm" data-test="apple">Check Apple</button></div><hr><h2>🔥 Firebase Authentication</h2><p class="small muted">Use Firebase to handle Google, Microsoft and Apple sign-in. Firebase console → Project settings → Your apps → Web app → SDK setup (Config). Enable the providers under Authentication → Sign-in method, and add <b>' + esc(s.firebase_authorized_domain) + '</b> to the authorised domains.</p>' },
        { path: ['firebase', 'enabled'], type: 'checkbox', label: 'Enable Firebase sign-in' },
        { path: ['firebase', 'config'], type: 'code', label: 'Paste the firebaseConfig object (fills in the fields below when saved)', hint: 'const firebaseConfig = { apiKey: "…", authDomain: "…", … }' },
        { path: ['firebase', 'apiKey'], type: 'text', label: 'apiKey' }, { path: ['firebase', 'authDomain'], type: 'text', label: 'authDomain' },
        { path: ['firebase', 'projectId'], type: 'text', label: 'projectId' }, { path: ['firebase', 'appId'], type: 'text', label: 'appId' },
        { path: ['firebase', 'providers'], type: 'checks', label: 'Providers to offer through Firebase', options: [['google', 'Google'], ['microsoft', 'Microsoft'], ['apple', 'Apple']] },
        { type: 'html', html: '<div class="row"><button type="button" class="btn btn-sm" data-test="firebase">Check Firebase</button></div>' },
      ];
      var pick = function (p, keys) { var o = {}; keys.forEach(function (k) { o[k] = p[k]; }); return o; };
      var values = { password_login: s.password_login !== false, auto_create: !!s.auto_create, allowed_domains: s.allowed_domains || '', default_role_id: s.default_role_id ? String(s.default_role_id) : '',
        providers: { google: pick(gp, ['enabled', 'client_id']), microsoft: pick(mp, ['enabled', 'client_id', 'tenant']), apple: pick(ap, ['enabled', 'client_id', 'team_id', 'key_id']) },
        firebase: Object.assign(pick(s.firebase, ['enabled', 'apiKey', 'authDomain', 'projectId', 'appId', 'providers']), { config: '' }) };
      c.innerHTML = '<div class="card" style="max-width:52rem" id="lp-form"></div>';
      return App.liveFields('form:auth-settings', $('#lp-form', c), fields, values, { avatars: '#lp-people' }).then(function (f) {
        $('[data-save]').addEventListener('click', function (e) {
          var v = f.data();
          App.busy(e.currentTarget, App.api('PUT', '/auth-settings', v).then(function () { f.saved(v); App.toast('Login settings saved'); App.go('#/login-providers'); }).catch(App.fail));
        });
        c.addEventListener('click', function (e) {
          var b = e.target.closest('[data-test]'); if (!b) return;
          App.busy(b, App.api('POST', '/auth-settings/test/' + b.getAttribute('data-test')).then(function (x) { App.toast(x.message); }).catch(App.fail));
        });
      });
    });
  } };

  // =========================== Settings ===========================
  V.settings = { title: 'Settings', render: function (c) {
    return Promise.all([App.api('GET', '/settings'), App.api('GET', '/pages')]).then(function (r) {
      var s = r[0].site, pages = [];
      (function walk(n, d) { n.forEach(function (p) { pages.push([String(p.id), new Array(d + 1).join('— ') + p.title + ((s.languages || []).length ? ' (' + p.lang.toUpperCase() + ')' : ''), p.lang]); walk(p.children, d + 1); }); })(r[1].tree, 0);
      App.setTitle('Settings', '<div class="presence" id="st-people"></div>' + saveBtn());
      c.innerHTML = '<div class="grid-2"><div class="card" id="st-form"><h2>Website</h2></div><div class="card"><h2>Modules</h2><div id="mods" class="stack"></div></div></div>';
      $('#mods').innerHTML = r[0].modules.map(function (m) {
        return '<div class="row"><div class="grow"><b>' + esc(m.name) + '</b> <span class="small muted">' + esc(m.version) + (m.external ? ' · site module' : '') + '</span><div class="small muted">' + esc(m.description) + '</div></div>' +
          (m.core ? chip('Core') : '<label class="switch"><input type="checkbox" data-mod="' + esc(m.id) + '"' + (m.enabled ? ' checked' : '') + '></label>') + '</div>';
      }).join('');
      $$('[data-mod]').forEach(function (i) { i.addEventListener('change', function () { App.api('PUT', '/modules/' + i.getAttribute('data-mod'), { enabled: i.checked }).then(function () { App.toast('Module ' + (i.checked ? 'switched on' : 'switched off')); return App.refreshBoot(); }).then(function () { App.go('#/settings'); }).catch(App.fail); }); });
      var fields = [
        { name: 'name', type: 'text', label: 'Site name' }, { name: 'tagline', type: 'text', label: 'Tagline' },
        { name: 'logo', type: 'image', label: 'Logo', hint: 'Shown in the header and footer. SVG or PNG; leave empty for the theme’s mark. The AI assistant can design one for you.' },
        { name: 'logo_has_name', type: 'checkbox', label: 'The logo already shows the site name', hint: 'Hides the name next to the logo.' },
        { name: 'public_url', type: 'text', input: 'url', label: 'Public address', placeholder: 'https://www.example.com', hint: 'Used for links in emails, Mollie and sign-in redirects.' },
        { name: 'home_page_id', type: 'select', label: 'Home page', options: pages },
        { name: 'theme', type: 'select', label: 'Theme', options: r[0].themes.map(function (t) { return [t.id, t.name]; }) },
        { name: 'language', type: 'select', label: 'Site language (default)', options: [['en', 'English'], ['nl', 'Dutch'], ['de', 'German'], ['fr', 'French'], ['es', 'Spanish']] },
        { name: 'languages_extra', type: 'text', label: 'Extra languages', placeholder: 'en, de', hint: 'Codes separated by commas: en (English), nl (Nederlands), de (Deutsch), fr (Français), es (Español). With more than one language every page lives under its language (/nl/…, /en/…) and visitors get a language switch.' },
      ].concat((s.languages || []).map(function (l) {
        return { name: 'home_page_' + l, type: 'select', label: 'Home page (' + l.toUpperCase() + ')', options: [['', '—']].concat(pages.filter(function (p) { return p[2] === l; }).map(function (p) { return [p[0], p[1]]; })) };
      })).concat([
        { name: '_contact', type: 'html', html: '<h3 style="margin:1.25rem 0 .25rem">Contact details</h3><p class="small muted" style="margin:0 0 .5rem">Shown in the footer, on the contact page, on maps and in emails. Change them here and they change everywhere.</p>' },
        { name: 'email', type: 'text', input: 'email', label: 'Contact email' }, { name: 'phone', type: 'text', label: 'Phone' }, { name: 'address', type: 'textarea', label: 'Address' },
        { name: 'hours', type: 'textarea', label: 'Opening hours', hint: 'One line per day or group of days, e.g. Mon–Fri 9:00–17:00.' },
        { name: 'company_id', type: 'text', label: 'Chamber of Commerce (KvK) number' }, { name: 'vat_id', type: 'text', label: 'VAT number' },
      ]);
      var formValues = function (site) {
        var v = Object.assign({}, site, { home_page_id: site.home_page_id ? String(site.home_page_id) : '', languages_extra: (site.languages || []).join(', ') });
        (site.languages || []).forEach(function (l) { v['home_page_' + l] = (site.home_pages || {})[l] ? String(site.home_pages[l]) : ''; });
        return v;
      };
      var values = formValues(s);
      return App.liveFields('form:settings', $('#st-form', c), fields, values, { avatars: '#st-people' }).then(function (f) {
        $('[data-save]').addEventListener('click', function (e) {
          var langsBefore = (s.languages || []).join(',');
          App.busy(e.currentTarget, App.api('PUT', '/settings', f.data()).then(function (res) { f.saved(formValues(res.site)); App.toast('Settings saved'); return App.refreshBoot().then(function () { if ((res.site.languages || []).join(',') !== langsBefore) App.go('#/settings'); }); }).catch(App.fail));
        });
      });
    });
  } };

  // =========================== System ===========================
  V.system = { title: 'System', render: function (c) {
    function load() {
      return App.api('GET', '/system').then(function (s) {
        App.setTitle('System', '<button class="btn" id="bk">' + I('server') + 'Create backup</button>' + (s.pending.length ? '<button class="btn btn-red" id="mig">Run ' + s.pending.length + ' migration(s)</button>' : ''));
        c.innerHTML = '<div class="grid"><div class="card wedge stat"><b>' + esc(s.codeVersion) + '</b><span>CMS version (code)</span></div><div class="card wedge stat"><b>' + esc(s.siteVersion) + '</b><span>site database version</span></div><div class="card wedge stat"><b>' + esc(s.createdWith || '–') + '</b><span>site created with</span></div><div class="card wedge stat"><b>' + esc(s.node) + '</b><span>Node.js</span></div></div>' +
          '<div class="card" style="margin-top:1rem"><h2>Updating</h2><p class="muted">Replace the CMS files with a newer version and restart. On start the CMS backs up the database and migrates the site (schema and content) to the new version. Your <span class="mono">data/</span>, <span class="mono">.env</span>, <span class="mono">themes/</span> and <span class="mono">modules/</span> folders are yours and are kept.</p>' +
          (s.pending.length ? '<p class="unsaved-note">Pending: ' + s.pending.map(function (p) { return esc(p.id + ' (' + p.version + ')'); }).join(', ') + '</p>' : chip('Database is up to date', 'ok')) + '</div>' +
          '<div class="grid-2" style="margin-top:1rem"><div><h2>Migration history</h2><table class="table"><thead><tr><th>Migration</th><th>Version</th><th>Applied</th></tr></thead><tbody>' + s.history.map(function (h) { return '<tr><td><span class="mono small">' + esc(h.id) + '</span><div class="small muted">' + esc(h.description) + '</div></td><td>' + esc(h.version) + '</td><td class="small">' + esc(App.date(h.applied_at)) + '</td></tr>'; }).join('') + '</tbody></table></div>' +
          '<div><h2>Backups</h2>' + (s.backups.length ? '<table class="table"><tbody>' + s.backups.map(function (b) { return '<tr><td class="mono small">' + esc(b.file) + '</td><td class="small">' + Math.round(b.size / 1024) + ' KB</td><td class="actions"><a class="btn btn-sm" href="/admin/api/system/backups/' + encodeURIComponent(b.file) + '">Download</a></td></tr>'; }).join('') + '</tbody></table>' : '<p class="muted">No backups yet. One is made automatically before every update.</p>') + '</div></div>';
        $('#bk').addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('POST', '/system/backup').then(function (r) { App.toast('Backup ' + r.file + ' created'); load(); }).catch(App.fail)); });
        var mig = $('#mig'); if (mig) mig.addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('POST', '/system/migrate').then(function (r) { App.toast(r.applied.length + ' migration(s) applied'); load(); }).catch(App.fail)); });
      });
    }
    return load();
  } };

  // =========================== My account ===========================
  V.account = { title: 'My account', render: function (c) {
    return Promise.all([App.api('GET', '/me/identities'), App.api('GET', '/me/sessions'), App.api('GET', '/auth/providers')]).then(function (r) {
      var ids = r[0], ses = r[1].sessions, prov = r[2];
      c.innerHTML = '<div class="grid-2"><div class="card"><h2>Password</h2>' + (ids.password_login ? '<form class="form" id="pw"><label class="field"><span>Current password</span><input type="password" name="current" autocomplete="current-password"' + (ids.has_password ? ' required' : ' disabled placeholder="You have no password yet"') + '></label><label class="field"><span>New password</span><input type="password" name="next" autocomplete="new-password" minlength="10" required></label><label class="field"><span>Repeat new password</span><input type="password" name="again" autocomplete="new-password" required></label><button class="btn btn-red">Change password</button><p class="small muted">Changing your password signs you out on all other devices.</p></form>' : '<p class="muted">Password sign-in is switched off on this site.</p>') + '</div>' +
        '<div class="card"><h2>Sign-in methods</h2><div class="stack">' + (ids.identities.map(function (i) { return '<div class="row">' + App.providerIcon(i.provider) + '<b>' + esc(i.provider) + '</b><span class="small muted">' + esc(i.email) + '</span><button class="btn btn-sm right" data-unlink="' + i.id + '">Unlink</button></div>'; }).join('') || '<p class="muted">No accounts linked.</p>') + '</div>' +
        (prov.buttons.length ? '<p class="small muted" style="margin-top:1rem">Link an account to sign in with it:</p><div class="providers">' + prov.buttons.map(function (b) { return '<button class="provider-btn" data-link="' + esc(b.id) + '" data-via="' + esc(b.via) + '">' + App.providerIcon(b.id) + 'Link ' + esc(b.label) + '</button>'; }).join('') + '</div>' : '') + '</div></div>' +
        '<div class="card" style="margin-top:1rem"><div class="row"><h2 style="margin:0">Where you are signed in</h2><button class="btn btn-sm right" id="out-others">Sign out all other devices</button></div><table class="table" style="margin-top:1rem"><tbody>' + ses.map(function (x) {
          return '<tr><td><b>' + esc(x.device) + '</b> ' + (x.current ? chip('This device', 'ok') : '') + '<div class="small muted">' + esc(x.method) + ' · ' + esc(x.ip) + '</div></td><td class="small">Signed in ' + esc(App.date(x.created)) + '<br>Last active ' + esc(App.date(x.last_seen)) + '</td><td class="actions">' + (x.current ? '' : '<button class="btn btn-sm" data-revoke="' + x.id + '">Sign out</button>') + '</td></tr>';
        }).join('') + '</tbody></table><p class="small muted">Sessions are tied to your browser and network, expire after inactivity and are renewed regularly. Unknown device? Sign it out and change your password.</p></div>';
      var pw = $('#pw', c);
      if (pw) pw.addEventListener('submit', function (e) {
        e.preventDefault();
        var fd = new FormData(pw);
        if (fd.get('next') !== fd.get('again')) return App.toast('The new passwords do not match', 'err');
        App.busy($('button', pw), App.api('GET', '/auth/params').then(function (params) {
          return Promise.all([ids.has_password ? HemwebHash(fd.get('current'), params) : Promise.resolve(''), HemwebHash(fd.get('next'), params)]);
        }).then(function (h) { return App.api('POST', '/auth/password', { current: h[0], hash: h[1] }); }).then(function () { App.toast('Password changed'); pw.reset(); }).catch(App.fail));
      });
      c.addEventListener('click', function (e) {
        var u = e.target.closest('[data-unlink]'), l = e.target.closest('[data-link]'), rv = e.target.closest('[data-revoke]');
        if (u) App.api('DELETE', '/me/identities/' + u.getAttribute('data-unlink')).then(function () { App.toast('Unlinked'); App.go('#/account'); }).catch(App.fail);
        if (rv) App.api('DELETE', '/me/sessions/' + rv.getAttribute('data-revoke')).then(function () { App.toast('Signed out'); App.go('#/account'); }).catch(App.fail);
        if (l) {
          var id = l.getAttribute('data-link');
          if (l.getAttribute('data-via') === 'oidc') location.href = '/admin/auth/start/' + encodeURIComponent(id) + '?link=1';
          else App.busy(l, App.firebaseSignIn(prov.firebase, id).then(function (t) { return App.api('POST', '/auth/firebase', { idToken: t, link: true }); }).then(function (x) { App.csrf = x.csrf; App.toast('Account linked'); App.go('#/account'); }).catch(App.fail));
        }
      });
      $('#out-others', c).addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('POST', '/me/sessions/revoke-others').then(function (x) { App.toast(x.revoked + ' other session(s) signed out'); App.go('#/account'); }).catch(App.fail)); });
    });
  } };
})();

// =========================== Analytics ===========================
(function () {
  'use strict';
  var App = window.App, $ = App.$, $$ = App.$$, esc = App.esc, V = App.views, I = App.icon;
  var nf = new Intl.NumberFormat('en-GB');
  function delta(cur, prev) {
    if (!prev) return '';
    var d = Math.round((cur - prev) / prev * 100);
    return '<span class="delta ' + (d >= 0 ? 'up' : 'down') + '" title="Compared with the previous period">' + (d >= 0 ? '▲ ' : '▼ ') + Math.abs(d) + '%</span>';
  }
  function meter(rows, labelFn) {
    if (!rows.length) return '<p class="muted small">No data yet.</p>';
    var max = Math.max.apply(null, rows.map(function (r) { return r.visitors; })) || 1;
    return '<div class="meter">' + rows.map(function (r) {
      return '<div class="meter-row"><span class="meter-label" style="--w:' + Math.max(2, r.visitors / max * 100) + '%" title="' + esc(r.label) + '">' + (labelFn ? labelFn(r.label) : esc(r.label || '–')) + '</span><span class="meter-val">' + nf.format(r.visitors) + '</span></div>';
    }).join('') + '</div>';
  }
  // Single-series bar chart (brand red, validated), thin bars with 4px rounded tops and a 2px gap, hover tooltip.
  function chart(box, series, key) {
    var W = box.clientWidth || 800, H = 260, padL = 40, padB = 26, padT = 10, n = series.length;
    var max = Math.max.apply(null, series.map(function (d) { return d[key]; })) || 1;
    var step = Math.pow(10, Math.floor(Math.log10(max))), nice = Math.ceil(max / step) * step; if (nice / step > 5) step *= 2; if (nice < 4) { nice = 4; step = 1; }
    var ticks = []; for (var t = 0; t <= nice; t += step) ticks.push(t);
    var y = function (v) { return padT + (H - padT - padB) * (1 - v / nice); };
    var bw = (W - padL) / n, barW = Math.max(2, Math.min(28, bw - 2));
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + (key === 'visitors' ? 'Visitors' : 'Page views') + ' per day">';
    ticks.forEach(function (tk) { svg += '<line class="grid-line" x1="' + padL + '" x2="' + W + '" y1="' + y(tk) + '" y2="' + y(tk) + '"/><text class="axis-label" x="' + (padL - 8) + '" y="' + (y(tk) + 4) + '" text-anchor="end">' + nf.format(tk) + '</text>'; });
    var every = Math.ceil(n / 8);
    series.forEach(function (d, i) {
      var x = padL + i * bw + (bw - barW) / 2, top = y(d[key]), h = Math.max(0, H - padB - top), r = Math.min(4, barW / 2, h);
      svg += '<rect class="hit" data-i="' + i + '" x="' + (padL + i * bw) + '" y="' + padT + '" width="' + bw + '" height="' + (H - padT - padB) + '"/>';
      svg += h > 0 ? '<path class="bar" data-b="' + i + '" d="M' + x + ',' + (H - padB) + 'V' + (top + r) + 'Q' + x + ',' + top + ' ' + (x + r) + ',' + top + 'H' + (x + barW - r) + 'Q' + (x + barW) + ',' + top + ' ' + (x + barW) + ',' + (top + r) + 'V' + (H - padB) + 'Z"/>' : '<path class="bar" data-b="' + i + '" d=""/>';
      if (i % every === 0) svg += '<text class="axis-label" x="' + (padL + i * bw + bw / 2) + '" y="' + (H - 8) + '" text-anchor="middle">' + new Date(d.day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + '</text>';
    });
    svg += '</svg><div class="chart-tip" hidden></div>';
    box.innerHTML = svg;
    var tip = $('.chart-tip', box);
    box.onmousemove = function (e) {
      var h = e.target.closest('.hit');
      $$('.bar.on', box).forEach(function (b) { b.classList.remove('on'); });
      if (!h) { tip.hidden = true; return; }
      var i = +h.getAttribute('data-i'), d = series[i], b = $('[data-b="' + i + '"]', box); if (b) b.classList.add('on');
      var r = box.getBoundingClientRect(), hr = h.getBoundingClientRect();
      tip.innerHTML = '<b>' + new Date(d.day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long' }) + '</b>' + nf.format(d.visitors) + ' visitors · ' + nf.format(d.views) + ' page views';
      tip.style.left = (hr.left - r.left + hr.width / 2) + 'px'; tip.style.top = (y(d[key]) / H * r.height) + 'px'; tip.hidden = false;
    };
    box.onmouseleave = function () { tip.hidden = true; $$('.bar.on', box).forEach(function (b) { b.classList.remove('on'); }); };
  }

  V.analytics = { title: 'Analytics', render: function (c, tab) {
    var days = 30, key = 'visitors', data;
    var canCfg = App.can('analytics.settings');
    App.setTitle('Analytics', '<span class="live-pill" id="live"><span class="dot"></span><span>– online</span></span>' + (canCfg ? '<a class="btn" href="#/analytics/settings">' + I('sliders') + 'Settings</a>' : ''));
    if (tab === 'settings' && canCfg) return settings(c);
    function setLive(l) { var el = $('#live'); if (el) el.lastChild.textContent = nf.format(l.count) + ' online now'; var lp = $('#live-pages'); if (lp) lp.innerHTML = l.pages.length ? meter(l.pages.map(function (p) { return { label: p.path, visitors: p.visitors }; })) : '<p class="muted small">Nobody on the site right now.</p>'; }
    function draw() {
      var t = data.totals, p = data.previous;
      c.innerHTML = '<div class="row" style="margin-bottom:1rem"><div class="seg" style="background:#fff;border:1px solid var(--line)" id="range">' + [[1, 'Today'], [7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '12 months']].map(function (r) { return '<button class="' + (r[0] === days ? 'on' : '') + '" data-d="' + r[0] + '" style="color:var(--ink);padding:.35rem .7rem">' + r[1] + '</button>'; }).join('') + '</div><span class="muted small right">Cookieless · no personal data stored · signed-in editors are not counted</span></div>' +
        '<div class="grid"><div class="card wedge stat"><b>' + nf.format(t.visitors) + delta(t.visitors, p.visitors) + '</b><span>visitors</span></div><div class="card wedge stat"><b>' + nf.format(t.views) + delta(t.views, p.views) + '</b><span>page views</span></div>' +
        '<div class="card wedge stat"><b>' + (t.visitors ? (t.views / t.visitors).toFixed(1) : '0') + '</b><span>pages per visit</span></div><div class="card wedge stat"><b>' + data.bounce_rate + '%</b><span>left after one page</span></div></div>' +
        '<div class="card" style="margin-top:1rem"><div class="row"><h2 style="margin:0" id="chart-title">' + (key === 'visitors' ? 'Visitors' : 'Page views') + ' per day</h2><div class="seg right" style="background:var(--slab-2)" id="metric"><button class="' + (key === 'visitors' ? 'on' : '') + '" data-k="visitors" style="color:var(--ink);padding:.3rem .7rem">Visitors</button><button class="' + (key === 'views' ? 'on' : '') + '" data-k="views" style="color:var(--ink);padding:.3rem .7rem">Page views</button></div><button class="btn btn-sm btn-ghost" id="as-table">Table</button></div><div class="chart-wrap" id="chart" style="margin-top:.75rem"></div></div>' +
        '<div class="grid-2" style="margin-top:1rem"><div class="card"><h3>Top pages</h3>' + meter(data.pages, function (l) { return '<a href="' + esc(l) + '" target="_blank" rel="noopener">' + esc(l) + '</a>'; }) + '</div><div class="card"><h3>Right now</h3><div id="live-pages"></div></div>' +
        '<div class="card"><h3>Referrers</h3>' + meter(data.referrers) + (data.sources.length ? '<h3 style="margin-top:1rem">Campaigns (utm_source)</h3>' + meter(data.sources) : '') + '</div><div class="card"><h3>Devices</h3>' + meter(data.devices) + '<h3 style="margin-top:1rem">Browsers</h3>' + meter(data.browsers) + '</div>' +
        '<div class="card"><h3>Operating systems</h3>' + meter(data.os) + '</div><div class="card"><h3>Languages</h3>' + meter(data.languages, function (l) { try { return esc(new Intl.DisplayNames(['en'], { type: 'language' }).of(l)); } catch (e) { return esc(l); } }) + '</div></div>';
      chart($('#chart', c), data.series, key);
      setLive(data.live);
      $('#range', c).addEventListener('click', function (e) { var b = e.target.closest('[data-d]'); if (b) { days = +b.getAttribute('data-d'); load(); } });
      $('#metric', c).addEventListener('click', function (e) { var b = e.target.closest('[data-k]'); if (!b) return; key = b.getAttribute('data-k'); $$('#metric button', c).forEach(function (x) { x.classList.toggle('on', x === b); }); $('#chart-title', c).textContent = (key === 'visitors' ? 'Visitors' : 'Page views') + ' per day'; chart($('#chart', c), data.series, key); });
      $('#as-table', c).addEventListener('click', function () {
        App.modal('Visitors and page views per day', '<table class="table"><thead><tr><th>Day</th><th>Visitors</th><th>Page views</th></tr></thead><tbody>' + data.series.slice().reverse().map(function (d) { return '<tr><td>' + esc(d.day) + '</td><td>' + nf.format(d.visitors) + '</td><td>' + nf.format(d.views) + '</td></tr>'; }).join('') + '</tbody></table>', { wide: true });
      });
    }
    function load() { return App.api('GET', '/analytics/summary?days=' + days).then(function (r) { data = r; draw(); }); }
    var redraw = App.debounce(function () { if (data && $('#chart', c)) chart($('#chart', c), data.series, key); }, 150);
    addEventListener('resize', redraw); App.onLeave(function () { removeEventListener('resize', redraw); });
    App.onEvent = function (ev, m) { if (ev === 'analytics:live') setLive(m); };
    App.onLeave(function () { App.onEvent = null; });
    return load();
  } };

  function settings(c) {
    App.setTitle('Analytics settings', '<a class="btn" href="#/analytics">' + I('chart') + 'Statistics</a><div class="presence" id="an-people"></div><button class="btn btn-red" data-save>Save</button>');
    return App.api('GET', '/analytics/settings').then(function (r) {
      c.innerHTML = '<div class="grid-2"><div class="card" id="an-builtin"><h2>Built-in statistics</h2></div><div class="card" id="an-ga"><h2>Google Analytics 4</h2><p class="small muted">Google Analytics → Admin → Data streams → your web stream → Measurement ID. GA sets cookies, so in the EU it needs consent: the CMS shows a consent banner and only loads Google Analytics after the visitor clicks Accept.</p></div></div>';
      var fields = function (st) {
        return [
          { name: 'builtin', type: 'checkbox', label: 'Count visitors with the built-in, cookieless statistics' },
          { name: 'exclude_signed_in', type: 'checkbox', label: 'Do not count people signed in to the CMS' },
          { name: 'respect_dnt', type: 'checkbox', label: 'Respect Do Not Track and Global Privacy Control' },
          { name: 'retention_days', type: 'number', label: 'Keep statistics for (days)', hint: 'Older page views are deleted automatically.' },
        ];
      };
      var gaFields = function (st) {
        return [
          { name: 'ga_enabled', type: 'checkbox', label: 'Use Google Analytics' },
          { name: 'ga_id', type: 'text', label: 'Measurement ID', placeholder: 'G-XXXXXXXXXX' },
          { name: 'ga_require_consent', type: 'checkbox', label: 'Ask for consent first (required in the EU/UK)', hint: st.ga_require_consent === false ? '⚠ Without consent Google Analytics loads for everyone. Only do this outside the EU/UK or with legal advice.' : '' },
          { name: 'banner_text', type: 'textarea', label: 'Banner text' },
          { name: 'privacy_url', type: 'text', label: 'Privacy statement page', placeholder: '/privacy' },
        ];
      };
      var values = r.settings;
      // one shared live document, two cards
      return App.liveFields('form:analytics-settings', $('#an-builtin', c), fields, values, { avatars: '#an-people' }).then(function (f1) {
        var box = document.createElement('div'); $('#an-ga', c).appendChild(box);
        // second view on the same document: re-render GA fields on every change
        var binder, draw = function () { box.innerHTML = '<div class="form">' + App.fields.html(gaFields(f1.live.state), [], f1.live.state, {}) + '</div>'; binder = App.fields.bind(box.firstChild, f1.live, {}); binder.presence(f1.live.peers); };
        draw();
        var prev = f1.live.h.op, prevP = f1.live.h.presence, prevR = f1.live.h.reset;
        f1.live.h.op = function (op, info) { prev(op, info); if (op.path && op.path[0] === 'ga_require_consent') draw(); else if (binder) binder.refresh(op.path); };
        f1.live.h.presence = function (p) { prevP(p); if (binder) binder.presence(p); };
        f1.live.h.reset = function (st, m) { prevR(st, m); draw(); };
        $('[data-save]').addEventListener('click', function (e) {
          App.busy(e.currentTarget, App.api('PUT', '/analytics/settings', f1.data()).then(function (res) { f1.saved(res.settings); App.toast('Analytics settings saved'); }).catch(App.fail));
        });
      });
    });
  }
})();

// =========================== Themes ===========================
(function () {
  'use strict';
  var App = window.App, $ = App.$, $$ = App.$$, esc = App.esc, V = App.views, I = App.icon;
  function card(p, current) {
    var t = p.tokens, x = p.traits || {};
    var style = '--t-page:' + t.page + ';--t-hero:' + t.hero_bg + ';--t-hero2:' + t.hero_bg2 + ';--t-hero-ink:' + t.hero_ink + ';--t-btn:' + t.hero_btn + ';--t-accent:' + t.accent + ';--t-accent2:' + t.accent2 +
      ';--t-card:' + t.card + ';--t-line:' + t.line + ';--t-ink:' + t.ink + ';--t-muted:' + t.muted + ';--t-surface:' + t.surface + ';--t-dark:' + t.dark + ';--t-slab:' + t.slab2 +
      ";--t-head:'" + p.fonts.head + "',sans-serif;--t-w:" + p.fonts.headWeight + ';--t-btnr:' + p.shape.btn + ';--t-cr:' + Math.min(parseInt(p.shape.radius, 10) || 0, 12) + 'px';
    var cls = ['tp', 'tfx-' + x.fx, 'tc-' + x.cards, 'tb-' + x.buttons, 'th-' + x.header, 'tl-' + x.layout, 'te-' + x.edge, x.upper ? 'tu' : ''].join(' ');
    return '<button class="theme-card' + (p.id === current ? ' on' : '') + '" data-id="' + esc(p.id) + '" style="' + esc(style) + '"><div class="' + cls + '">' +
      '<div class="tp-head"><i></i><span></span><span></span><span></span></div>' +
      '<div class="tp-hero"><div class="tp-fx"></div><b>' + esc(p.name) + '</b><em></em><i></i></div>' +
      '<div class="tp-cards"><span></span><span></span><span></span></div></div>' +
      '<div class="meta"><div class="grow"><b>' + esc(p.name) + '</b><br><small>' + esc(p.style || '') + '</small><br><small>' + esc(p.fonts.head) + (p.fonts.head !== p.fonts.body ? ' + ' + esc(p.fonts.body) : '') + '</small></div>' + (p.id === current ? '<span class="chip ok">In use</span>' : '') + '</div></button>';
  }
  App.themeCard = card;
  V.themes = { title: 'Themes', render: function (c) {
    var filter = 'All', data;
    function draw() {
      var styles = ['All', 'Light', 'Cool', 'Warm', 'Dark'];
      var list = data.presets.filter(function (p) { return filter === 'All' || p.traits.mode === filter.toLowerCase(); });
      var cur = data.presets.find(function (p) { return p.id === data.current; });
      if (!cur && data.current === 'custom' && data.custom) cur = data.custom;
      App.setTitle('Themes', '<span class="muted small">' + data.presets.length + ' themes · in use: <b>' + esc(cur ? cur.name : '–') + '</b></span>' + (data.editor ? '<a class="btn btn-red" href="#/theme-editor">' + I('palette') + 'Theme editor</a>' : ''));
      c.innerHTML = '<p class="muted" style="margin-top:0">Every theme has its own design: hero effect, section edges, card and button style, header, scroll animation, backdrop, typography and colours. Text and buttons in every theme meet WCAG AA contrast. Click a theme to preview your own site in it.</p>' +
        '<div class="tabs">' + styles.map(function (s) { return '<button class="' + (s === filter ? 'on' : '') + '" data-f="' + esc(s) + '">' + esc(s) + '</button>'; }).join('') + '</div>' +
        (data.custom && filter === 'All' ? '<h3 style="margin:1rem 0 .5rem">Your own theme</h3><div class="theme-grid">' + card(data.custom, data.current) + '</div><h3 style="margin:1.5rem 0 .5rem">Ready-made themes</h3>' : '') +
        '<div class="theme-grid">' + list.map(function (p) { return card(p, data.current); }).join('') + '</div>';
    }
    c.addEventListener('click', function (e) {
      var f = e.target.closest('[data-f]'); if (f) { filter = f.getAttribute('data-f'); draw(); return; }
      var b = e.target.closest('.theme-card'); if (!b) return;
      var p = b.getAttribute('data-id') === 'custom' ? data.custom : data.presets.find(function (x) { return x.id === b.getAttribute('data-id'); });
      var m = App.modal(p.name, '<div class="seg" style="background:var(--slab-2);margin-bottom:.75rem" id="pv-dev"><button class="on" data-w="100%" style="color:var(--ink)">' + I('desktop') + '</button><button data-w="420px" style="color:var(--ink)">' + I('mobile') + '</button></div><iframe class="preview-frame" src="/?cms_theme=' + encodeURIComponent(p.id) + '" title="Preview of ' + esc(p.name) + '"></iframe>',
        { wide: true, foot: '<span class="muted small grow">' + esc(p.style) + ' · ' + esc(p.fonts.head) + ' / ' + esc(p.fonts.body) + (p.dark ? ' · dark' : '') + '</span><button class="btn" data-close>Close</button><button class="btn btn-red" id="pv-use"' + (p.id === data.current ? ' disabled' : '') + '>' + (p.id === data.current ? 'In use' : 'Use this theme') + '</button>' });
      $('#pv-dev', m.el).addEventListener('click', function (ev) { var d = ev.target.closest('[data-w]'); if (!d) return; $$('#pv-dev button', m.el).forEach(function (x) { x.classList.toggle('on', x === d); }); var fr = $('.preview-frame', m.el); fr.style.width = d.getAttribute('data-w'); fr.style.display = 'block'; fr.style.margin = '0 auto'; });
      $('#pv-use', m.el).addEventListener('click', function (ev) {
        App.busy(ev.currentTarget, App.api('PUT', '/themes/preset', { preset: p.id }).then(function () { data.current = p.id; m.close(); draw(); App.toast(p.name + ' is now live on your site'); }).catch(App.fail));
      });
    });
    return App.api('GET', '/themes').then(function (r) { data = r; draw(); });
  } };
})();
