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
    // visitors (the built-in statistics), when the analytics module is on and the user may see it
    var statsOn = App.can('analytics.view') && (App.boot.modules || []).some(function (m) { return m.id === 'analytics' && m.enabled; });
    var days = 7, stats = null;
    jobs.push(statsOn ? App.api('GET', '/analytics/summary?days=' + days).catch(function () { return null; }) : null);
    // the parts of modules (module.dashboard): their figures and lists, in the dashboard's own style
    jobs.push(App.api('GET', '/dashboard').catch(function () { return null; }));
    var mtile = function (t) {
      var inner = '<b>' + esc(t.value) + '</b><span>' + esc(t.label) + '</span>' + (t.sub ? '<small class="muted">' + esc(t.sub) + '</small>' : '');
      return t.href ? '<a class="card wedge stat' + (t.alert ? ' alert' : '') + '" href="' + esc(t.href) + '">' + inner + '</a>' : '<div class="card wedge stat' + (t.alert ? ' alert' : '') + '">' + inner + '</div>';
    };
    var mrow = function (r) {
      var meter = r.meter && r.meter.max ? '<span class="db-fill" title="' + esc(r.meter.value + ' / ' + r.meter.max) + '"><span style="width:' + Math.min(100, Math.round(r.meter.value / r.meter.max * 100)) + '%"></span></span>' : '';
      var main = '<span class="db-row-main"><b>' + esc(r.title) + '</b>' + (r.meta ? '<span class="muted small">' + esc(r.meta) + '</span>' : '') + '</span>' + meter + (r.value != null && r.value !== '' ? '<span class="db-row-val">' + esc(r.value) + '</span>' : '');
      return r.href ? '<a class="db-row" href="' + esc(r.href) + '">' + main + '</a>' : '<div class="db-row">' + main + '</div>';
    };
    var mcard = function (cd, i) {
      var head = '<div class="row" style="gap:.6rem;flex-wrap:wrap"><h2 style="margin:0">' + esc(cd.title) + '</h2><span class="right row" style="gap:.5rem">' +
        (cd.link ? '<a class="small" href="' + esc(cd.link.href) + '">' + esc(cd.link.label) + '</a>' : '') +
        (cd.action ? '<a class="btn btn-sm" href="' + esc(cd.action.href) + '">' + (cd.action.icon ? I(cd.action.icon) : '') + esc(cd.action.label) + '</a>' : '') + '</span></div>';
      var body = cd.chart ? '<div class="chart-wrap db-chart" data-mchart="' + i + '"></div>'
        : (cd.rows && cd.rows.length ? '<div class="db-rows">' + cd.rows.map(mrow).join('') + '</div>' : '<p class="muted">' + esc(cd.empty || 'Nothing here yet.') + '</p>');
      return '<div class="card' + (cd.chart ? ' db-wide' : '') + '">' + head + body + '</div>';
    };
    function visitors() {
      var S = App.stats, t = stats.totals, p = stats.previous;
      return '<div class="card" style="margin-bottom:1rem"><div class="row" style="flex-wrap:wrap;gap:.6rem"><h2 style="margin:0">Visitors</h2>' +
        '<span class="live-pill" id="db-live"><span class="dot"></span><span>' + S.nf.format(stats.live.count) + ' online now</span></span>' +
        '<div class="seg light right" id="db-range">' + [[7, '7 days'], [30, '30 days'], [90, '90 days']].map(function (r) { return '<button class="' + (r[0] === days ? 'on' : '') + '" data-d="' + r[0] + '">' + r[1] + '</button>'; }).join('') + '</div>' +
        '<a class="btn btn-sm" href="#/analytics">' + I('chart') + 'All statistics</a></div>' +
        '<div class="db-kpis"><div><b>' + S.nf.format(t.visitors) + S.delta(t.visitors, p.visitors) + '</b><span>visitors</span></div><div><b>' + S.nf.format(t.views) + S.delta(t.views, p.views) + '</b><span>page views</span></div>' +
        '<div><b>' + (t.visitors ? (t.views / t.visitors).toFixed(1) : '0') + '</b><span>pages per visit</span></div><div><b>' + stats.bounce_rate + '%</b><span>left after one page</span></div></div>' +
        '<div class="chart-wrap db-chart" id="db-chart"></div>' +
        '<div class="grid-2" style="margin-top:1rem"><div><h3>Top pages</h3>' + S.meter(stats.pages.slice(0, 5), function (l) { return '<a href="' + esc(l) + '" target="_blank" rel="noopener" translate="no">' + esc(l) + '</a>'; }) + '</div>' +
        '<div><h3>Referrers</h3>' + S.meter(stats.referrers.slice(0, 5)) + '</div></div>' +
        '<div class="map-grid db-map"><div class="map-wrap" id="db-world"></div><div><h3>Countries</h3>' + S.countries((stats.countries || []).slice(0, 6)) + '</div></div></div>';
    }
    function drawStats(c) {
      var box = $('#db-stats', c); if (!box || !App.stats) return;
      box.innerHTML = visitors();
      App.stats.chart($('#db-chart', box), stats.series, 'visitors', 190);
      App.stats.map($('#db-world', box), stats.places || []);
      $('#db-range', box).addEventListener('click', function (e) {
        var b = e.target.closest('[data-d]'); if (!b) return;
        days = +b.getAttribute('data-d');
        App.api('GET', '/analytics/summary?days=' + days).then(function (r) { stats = r; drawStats(c); }).catch(function () {});
      });
    }
    return Promise.all(jobs).then(function (r) {
      stats = r[3];
      var parts = (r[4] && r[4].parts) || [], mtiles = [], mcards = [];
      parts.forEach(function (p) { mtiles = mtiles.concat(p.tiles || []); mcards = mcards.concat(p.cards || []); });
      var flat = []; (function walk(n) { (n || []).forEach(function (p) { flat.push(p); walk(p.children); }); })(r[0] && r[0].tree);
      var changes = flat.filter(function (p) { return p.has_changes; });
      // the module's figures first (what the site is about), then the visitors, then the module's lists, then the CMS's own
      var html = (mtiles.length ? '<div class="grid db-tiles" style="margin-bottom:1rem">' + mtiles.map(mtile).join('') + '</div>' : '') +
        (stats ? '<div id="db-stats"></div>' : '') +
        (mcards.length ? '<div class="grid-2 db-mod" style="margin-bottom:1rem">' + mcards.map(mcard).join('') + '</div>' : '') +
        '<div class="grid">' +
        '<div class="card wedge stat"><b>' + flat.length + '</b><span>pages</span></div>' +
        '<div class="card wedge stat"><b>' + changes.length + '</b><span>pages with unpublished changes</span></div>' +
        (r[1] ? '<div class="card wedge stat"><b>' + App.money(r[1].stats.revenue) + '</b><span>revenue · ' + r[1].stats.orders + ' orders</span></div><div class="card wedge stat"><b>' + (r[1].stats.to_handle || 0) + '</b><span>paid orders to handle</span></div>' : '') +
        '</div><div class="grid-2" style="margin-top:1rem">' +
        '<div class="card"><h2>Unpublished changes</h2>' + (changes.length ? changes.map(function (p) { return '<div class="row" style="padding:.35rem 0"><a href="#/edit/page/' + p.id + '"><b translate="no">' + esc(p.title) + '</b></a><span class="muted small">' + esc(p.path) + '</span></div>'; }).join('') : '<p class="muted">Everything is published.</p>') + '</div>' +
        (r[1] ? '<div class="card"><h2>Latest orders</h2>' + (r[1].orders.slice(0, 6).map(function (o) { return '<div class="row" style="padding:.35rem 0"><a href="#/orders/' + o.id + '"><b>' + esc(o.number) + '</b></a><span class="muted small">' + esc(o.customer.name) + '</span><span class="right">' + App.money(o.total_cents) + '</span>' + statusChip(o.status) + '</div>'; }).join('') || '<p class="muted">No orders yet.</p>') + '</div>' : '') +
        (r[2] ? '<div class="card"><h2>HemWeb CMS ' + esc(r[2].codeVersion) + '</h2><p class="muted">Site created with ' + esc(r[2].createdWith || '–') + ' · database at ' + esc(r[2].siteVersion) + '</p>' + (r[2].pending.length ? chip(r[2].pending.length + ' pending migrations', 'warn') : chip('Up to date', 'ok')) + '</div>' : '') +
        '<div class="card"><h2>Tips</h2><p class="muted">Open a page and click any text to change it. When colleagues open the same page or form you see their changes as they type, with their name on the field they are editing.</p></div></div>';
      c.innerHTML = html;
      mcards.forEach(function (cd, i) {
        if (!cd.chart) return;
        var box = $('[data-mchart="' + i + '"]', c), fmt = function (v) { return cd.chart.money ? App.money(Math.round(v * 100)) : App.stats.nf.format(v); }, axis = function (v) { return (cd.chart.money ? '€ ' : '') + App.stats.nf.format(v); };
        var draw = function () { if (box.isConnected) App.stats.chart(box, cd.chart.series, 'value', 190, function (d) { return fmt(d.value) + (cd.chart.money ? '' : ' ' + esc(cd.chart.label || '')); }, cd.chart.label, axis); };
        draw(); var redraw = App.debounce(draw, 150); addEventListener('resize', redraw); App.onLeave(function () { removeEventListener('resize', redraw); });
      });
      if (stats) {
        drawStats(c);
        var redraw = App.debounce(function () { var el = $('#db-chart', c); if (el) App.stats.chart(el, stats.series, 'visitors', 190); }, 150);
        addEventListener('resize', redraw);
        App.onEvent = function (ev, m) { if (ev !== 'analytics:live') return; var el = $('#db-live', c); if (el) el.lastChild.textContent = App.stats.nf.format(m.count) + ' online now'; };
        App.onLeave(function () { removeEventListener('resize', redraw); App.onEvent = null; });
      }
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
        (App.can('pages.edit') && p.has_changes && p.published_at ? '<button class="btn btn-sm btn-ghost" data-a="discard" title="Go back to the published version">Discard changes</button>' : '') +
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
      if (a === 'discard') App.confirm('Discard the unpublished changes to “' + title + '”? The page goes back to the version that was last published.', 'Discard changes', true).then(function (ok) { if (ok) App.api('POST', '/pages/' + id + '/discard').then(function () { App.toast('Changes discarded'); load(); }).catch(App.fail); });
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
            (f.has_changes ? '<button class="btn btn-sm" data-pub="' + esc(f.key) + '">Publish</button>' : '') + (f.has_changes && f.has_published ? '<button class="btn btn-sm" data-discard="' + esc(f.key) + '" title="Go back to the published version">Discard changes</button>' : '') + '<button class="icon-btn right" data-del="' + esc(f.key) + '" title="Delete">' + I('trash') + '</button></div></div>';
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
      var p = e.target.closest('[data-pub]'), d = e.target.closest('[data-del]'), x = e.target.closest('[data-discard]');
      if (x) App.confirm('Discard the unpublished changes to this fixed block? It goes back to the version visitors see now.', 'Discard changes', true).then(function (ok) { if (ok) App.api('POST', '/fixed/' + encodeURIComponent(x.getAttribute('data-discard')) + '/discard').then(function () { App.toast('Changes discarded'); load(); }).catch(App.fail); });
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
    c.innerHTML = '<div class="card media-proc" id="proc"></div><div class="drop" id="drop">' + I('image') + '<p>Drop images, videos or music here or <label class="btn btn-sm">choose files<input type="file" accept="image/*,video/mp4,video/webm,video/ogg,video/quicktime,.mov,.m4v,audio/*,.mp3,.m4a,.ogg,.opus,.wav,.flac,.vtt" multiple hidden></label></p><small>Images: JPG, PNG, GIF, WebP or AVIF, up to 20 MB each.</small><small><span>Videos (MP4, WebM, MOV) and music (MP3, M4A, OGG, WAV, FLAC):</span> <span id="av-max" translate="no"></span> <button type="button" class="linklike" id="av-set">Change</button></small></div>' +
      '<div class="media-filter row" style="margin-top:1.25rem"><input type="search" id="mq" placeholder="' + esc(App.t('Search by name or description')) + '" style="max-width:22rem"><div class="seg light" id="mkind"><button class="on" data-k="">All</button><button data-k="image">' + I('image') + 'Images</button><button data-k="video">' + I('video') + 'Videos</button><button data-k="audio">' + I('music') + 'Music</button></div><span class="small muted right" id="mcount"></span></div>' +
      '<div class="media-grid" id="grid" style="margin-top:.75rem"></div>' +
      // the images of the site's own files (its modules): part of the library, but they cannot be changed here
      '<details class="card media-site" id="site-imgs" hidden><summary><b>' + esc(App.t('Images of the website')) + '</b> <span class="small muted" id="site-n"></span></summary><p class="small muted">' + esc(App.t('These images belong to the website’s own files (its design and fixed content). Use their address in a page or block; they are changed in the website’s code.')) + '</p><div class="media-grid" id="site-grid"></div></details>';
    var grid = $('#grid', c), proc = $('#proc', c), items = [], site = [], poll = null, q = '', kind = '', avSet = { max_mb: 512 };
    var kb = function (n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; };
    var fmt = function (mime) { return String(mime || '').replace(/^[a-z]+\//, '').replace('svg+xml', 'svg').replace('jpeg', 'jpg').replace('quicktime', 'mov').replace('mpeg', 'mp3').replace(/^x-/, '').toUpperCase(); };
    var dims = function (w, h) { return w && h ? w + ' × ' + h : ''; };
    var match = function (m) { return (!kind || (m.kind || 'image') === kind || (kind === 'video' && m.kind === 'subtitles')) && (!q || (String(m.original || m.name || '') + ' ' + (m.filename || m.url || '') + ' ' + (m.alt || '')).toLowerCase().indexOf(q) >= 0); };
    function draw() {
      var list = items.filter(match);
      grid.innerHTML = list.map(function (m) { return '<button class="media-tile is-' + esc(m.kind || 'image') + '" data-id="' + m.id + '">' + App.mediaTile(m) + '<div class="meta"><span translate="no">' + esc(m.original || m.filename) + '</span><span class="dim" translate="no">' + esc([fmt(m.mime), dims(m.width, m.height), m.duration ? App.clock(m.duration) : ''].filter(Boolean).join(' · ')) + '</span></div></button>'; }).join('') || '<p class="muted" style="grid-column:1/-1">' + esc(q || kind ? App.t('Nothing matches.') : App.t('Nothing uploaded yet.')) + '</p>';
      var sl = site.filter(match), box = $('#site-imgs', c);
      box.hidden = !site.length;
      $('#site-n', c).textContent = '(' + sl.length + ')';
      $('#site-grid', c).innerHTML = sl.map(function (m, i) { return '<button class="media-tile" data-site="' + site.indexOf(m) + '"><img src="' + esc(m.url) + '" alt="" loading="lazy"><div class="meta" translate="no">' + esc(m.name) + '<span class="dim">' + esc(m.module || '') + '</span></div></button>'; }).join('');
      if (q && sl.length) box.open = true;
      $('#mcount', c).textContent = App.t('{} files', list.length + (kind && kind !== 'image' ? 0 : sl.length));
      $('#site-imgs', c).hidden = !site.length || (kind && kind !== 'image');
    }
    function load() { return App.api('GET', '/media').then(function (r) { items = r.media; site = r.site || []; if (r.av) avSet = r.av; $('#av-max', c).textContent = App.t('up to {} MB each.', avSet.max_mb); draw(); }); }
    $('#mq', c).addEventListener('input', function (e) { q = e.target.value.trim().toLowerCase(); draw(); });
    $('#mkind', c).addEventListener('click', function (e) { var b = e.target.closest('[data-k]'); if (!b) return; kind = b.getAttribute('data-k'); $$('#mkind button', c).forEach(function (x) { x.classList.toggle('on', x === b); }); draw(); });
    $('#av-set', c).addEventListener('click', function () {
      App.prompt('Video and music', [{ name: 'max_mb', label: 'Largest file (MB)', type: 'number', value: String(avSet.max_mb), hint: 'Between 10 and 4096 MB. A web server or proxy in front of the CMS (nginx, Cloudflare) can have its own, lower limit.' }], 'Save').then(function (v) {
        if (v) App.api('PUT', '/media/av/settings', { max_mb: +v.max_mb }).then(function (r) { avSet = r.settings; $('#av-max', c).textContent = App.t('up to {} MB each.', avSet.max_mb); App.toast('Saved'); }).catch(App.fail);
      });
    });
    $('#site-grid', c).addEventListener('click', function (e) {
      var t = e.target.closest('[data-site]'); if (!t) return;
      var m = site[+t.getAttribute('data-site')];
      App.modal(m.name, '<img src="' + esc(m.url) + '" alt="" style="max-height:50vh;max-width:100%;width:auto;display:block;margin:auto;border-radius:10px"><div class="form" style="margin-top:1rem"><label class="field"><span>Address</span><div class="copy"><input readonly value="' + esc(m.url) + '"></div></label><p class="small muted">' + esc(App.t('Part of the website’s own files ({}): it cannot be changed or deleted here.', m.module || '')) + '</p></div>', { foot: '<span class="grow"></span><button class="btn" data-close>Close</button>' });
    });
    function drawProc(st) {
      var s = st.settings, j = st.job;
      if (!st.available) { proc.innerHTML = '<p class="small">' + I('alert') + ' <span>Image processing is not available on this server: images are stored as uploaded.</span></p>'; return; }
      var what = s.webp ? 'Uploads are converted to WebP.' : 'Uploads keep their format.';
      var up = s.min && s.factor > 1 ? '<span class="chip">' + esc('Enlarged to at least ' + s.min + ' px (at most ×' + s.factor + ')') + '</span>' : '<span class="chip">Not enlarged</span>';
      proc.innerHTML = '<div class="row" style="align-items:center;gap:.75rem;flex-wrap:wrap"><div class="grow"><b>' + I('sparkle') + ' <span>Image optimisation</span></b><p class="small muted" style="margin:.2rem 0 0">' + esc(what) + '</p><div class="chips" style="margin-top:.4rem">' + up +
        '<span class="chip">' + esc('Scaled down to at most ' + s.max + ' px') + '</span><span class="chip">' + esc('Quality ' + s.quality) + '</span><span class="chip">' + (s.keep_original ? 'Originals kept' : 'Originals not kept') + '</span></div></div>' +
        (j.running ? '<div class="small"><span class="spin"></span> <span>' + esc('Optimising images: ' + j.done + ' of ' + j.total) + '</span></div>'
          : st.pending ? '<button class="btn btn-red btn-sm" id="opt">' + I('sparkle') + '<span>' + esc('Optimise existing images (' + st.pending + ')') + '</span></button>' : '') +
        '<button class="btn btn-ghost btn-sm" id="proc-set">' + I('sliders') + 'Settings</button></div>' +
        (!j.running && j.finished && j.total ? '<p class="small muted" style="margin:.5rem 0 0"><span>' + esc(j.saved > 0 ? (j.done - j.errors.length) + ' image(s) optimised, ' + kb(j.saved) + ' saved' : (j.done - j.errors.length) + ' image(s) optimised') + '</span>' + (j.errors.length ? ' · <span class="err">' + esc(j.errors.length + ' could not be converted') + '</span>' : '') + '</p>' : '');
      if (j.running && !poll) poll = setInterval(function () { if (!document.body.contains(proc)) { clearInterval(poll); poll = null; return; } refresh(); }, 1200);
      if (!j.running && poll) { clearInterval(poll); poll = null; load(); }
      var opt = $('#opt', proc);
      if (opt) opt.addEventListener('click', function () {
        App.confirm('Convert the ' + st.pending + ' images uploaded earlier with these settings? Pages that use them are updated and the old addresses keep working.', 'Optimise').then(function (ok) {
          if (ok) App.api('POST', '/media/optimise', {}).then(drawProc).catch(App.fail);
        });
      });
      $('#proc-set', proc).addEventListener('click', function () {
        App.prompt('Image optimisation', [
          { name: 'webp', label: 'Format', options: [['1', 'Convert to WebP'], ['0', 'Keep the uploaded format']], value: s.webp ? '1' : '0' },
          { name: 'min', label: 'Enlarge small images to (px, long side)', type: 'number', value: String(s.min), hint: '0 = never enlarge. Enlarging makes images sharp on large and high-resolution screens; it cannot add detail that is not there.' },
          { name: 'factor', label: 'Enlarge at most', options: [['1', 'Never'], ['1.5', '×1.5'], ['2', '×2'], ['3', '×3'], ['4', '×4']], value: String(s.factor) },
          { name: 'max', label: 'Scale large images down to (px, long side)', type: 'number', value: String(s.max) },
          { name: 'quality', label: 'Quality (40–100)', type: 'number', value: String(s.quality), hint: '82 is a good balance between sharpness and file size.' },
          { name: 'keep_original', label: 'Originals', options: [['1', 'Keep the original (not public)'], ['0', 'Do not keep']], value: s.keep_original ? '1' : '0' },
        ], 'Save').then(function (v) {
          if (!v) return;
          App.api('PUT', '/media/processing', { webp: v.webp === '1', min: +v.min, factor: +v.factor, max: +v.max, quality: +v.quality, keep_original: v.keep_original === '1' })
            .then(function (r) { App.toast('Saved'); drawProc(r); }).catch(App.fail);
        });
      });
    }
    function refresh() { return App.api('GET', '/media/processing').then(drawProc).catch(function () { proc.hidden = true; }); }
    App.uploader($('#drop', c), function () { load(); refresh(); });
    grid.addEventListener('click', function (e) {
      var t = e.target.closest('[data-id]'); if (!t) return;
      var m = items.find(function (x) { return x.id === +t.getAttribute('data-id'); });
      // a video, sound or subtitles file: its own dialog (play it, thumbnail, description)
      if (m.kind && m.kind !== 'image') {
        App.avDetails(m, function () { load(); }, { onDelete: function (force) { return App.api('DELETE', '/media/' + m.id + (force ? '?force=1' : '')).then(function () { App.toast('Deleted'); load(); }); } });
        return;
      }
      var how = { upscaled: 'Enlarged from {}', downscaled: 'Scaled down from {}', converted: 'Converted from {}' }[m.processed];
      var info = '<p class="small muted">' + esc([fmt(m.mime), dims(m.width, m.height), kb(m.size), App.date(m.created_at)].filter(Boolean).join(' · ')) + '</p>' +
        (how && m.original_mime ? '<p class="small muted">' + esc(how.replace('{}', [fmt(m.original_mime), dims(m.original_width, m.original_height), kb(m.original_size)].filter(Boolean).join(' · '))) + '</p>' : '');
      var md = App.modal(m.original || m.filename, '<img src="' + esc(m.url) + '" alt="" style="max-height:50vh;max-width:100%;width:auto;display:block;margin:auto;border-radius:10px"><div class="form" style="margin-top:1rem"><label class="field"><span>Address</span><div class="copy"><input readonly value="' + esc(m.url) + '"></div></label><label class="field"><span>Alternative text</span><input id="alt" value="' + esc(m.alt) + '"></label>' + info + '</div>',
        { foot: '<button class="btn btn-danger" id="m-del">Delete</button>' + (m.has_original ? '<a class="btn btn-ghost" href="/admin/api/media/' + m.id + '/original" download>' + I('download') + 'Download original</a>' : '') + '<span class="grow"></span><button class="btn" data-close>Close</button><button class="btn btn-red" id="m-save">Save</button>' });
      $('#m-save', md.el).addEventListener('click', function () { App.api('PUT', '/media/' + m.id, { alt: $('#alt', md.el).value }).then(function () { md.close(); App.toast('Saved'); load(); }).catch(App.fail); });
      // an image that is still used is only deleted when asked again, with where it is used
      var del = function (force) { return App.api('DELETE', '/media/' + m.id + (force ? '?force=1' : '')).then(function () { md.close(); App.toast('Deleted'); load(); }); };
      $('#m-del', md.el).addEventListener('click', function () {
        App.confirm('Delete this image?', 'Delete', true).then(function (ok) {
          if (ok) del(false).catch(function (e) {
            if (e.status !== 409 && !(e.data && e.data.used)) return App.fail(e);
            App.confirm(App.t('This image is still used on the site ({}). Delete it anyway? Those places will show an empty spot.', ((e.data && e.data.used) || []).join(', ')), 'Delete anyway', true).then(function (again) { if (again) del(true).catch(App.fail); });
          });
        });
      });
    });
    refresh();
    return load();
  } };

  // =========================== Orders ===========================
  // shipping: labels, track & trace (an order with delivery to an address or a pick-up point)
  function shipBox(o, r) {
    if (o.delivery === 'pickup') return '';
    var list = r.shipments || [], sh = r.shipping || {}, paid = ['paid', 'processing', 'shipped', 'completed'].indexOf(o.status) >= 0;
    var tone = { delivered: 'ok', canceled: 'red', problem: 'red', returned: 'red', out_for_delivery: 'info', pickup_ready: 'info', in_transit: 'info' };
    var rows = list.map(function (x) {
      return '<div class="parcel"><div><b>' + esc(x.provider_name) + (x.carrier ? ' · ' + esc(x.carrier.toUpperCase()) : '') + '</b> ' + chip(App.t(x.status_label), tone[x.status] || '') + (x.sandbox ? ' ' + chip('test') : '') +
        '<div class="small muted" translate="no">' + esc(x.tracking_number || '') + (x.status_text ? ' · ' + esc(x.status_text) : '') + '</div></div><div class="actions">' +
        (x.status !== 'canceled' ? '<a class="btn btn-sm" href="/admin/api/shop/shipments/' + x.id + '/label" target="_blank" rel="noopener">' + I('download') + esc(App.t('Label')) + '</a>' : '') +
        (x.tracking_url ? '<a class="btn btn-sm" href="' + esc(x.tracking_url) + '" target="_blank" rel="noopener">' + esc(App.t('Track & trace')) + '</a>' : '') +
        (['canceled', 'delivered', 'returned'].indexOf(x.status) < 0 ? '<button class="btn btn-sm" data-ship="refresh" data-sid="' + x.id + '">' + I('refresh') + esc(App.t('Check')) + '</button><button class="btn btn-sm" data-ship="cancel" data-sid="' + x.id + '">' + esc(App.t('Cancel')) + '</button>' : '') +
        '</div></div>';
    }).join('');
    var make = '';
    if (paid && (sh.ready || []).length) {
      make = '<div class="row" style="margin-top:.6rem;align-items:end;flex-wrap:wrap">' +
        ((sh.ready || []).length > 1 ? '<label class="field" style="margin:0"><span>' + esc(App.t('With')) + '</span><select data-ship-provider>' + sh.ready.map(function (p) { return '<option value="' + p.id + '"' + (sh.provider && sh.provider.id === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</select></label>' : '') +
        '<label class="field" style="margin:0;max-width:9rem"><span>' + esc(App.t('Weight (g)')) + '</span><input data-ship-weight inputmode="numeric" value="' + esc(sh.weight_grams || '') + '"></label>' +
        '<button class="btn btn-red" data-ship="make">' + I('box') + esc(list.some(function (x) { return x.status !== 'canceled'; }) ? App.t('Make another label') : App.t('Make shipping label')) + '</button></div>';
    } else if (paid && !list.length) make = '<p class="small muted">' + esc(App.t('Set up a shipping connection under Shop settings → Shipping to make labels here.')) + '</p>';
    if (!rows && !make) return '';
    return '<div class="o-ship"><h3>' + esc(App.t('Shipping')) + '</h3>' + rows + make + '</div>';
  }
  function statusChip(s) { return chip(String(s).replace('_', ' '), { paid: 'ok', completed: 'ok', shipped: 'info', processing: 'info', pending_payment: 'warn', refunded: '', canceled: 'red', expired: 'red', failed: 'red' }[s]); }
  V.orders = { title: 'Orders', render: function (c, id) {
    var filter = '';
    function load() {
      return App.api('GET', '/shop/orders' + (filter ? '?status=' + filter : '')).then(function (r) {
        App.toHandle = r.stats.to_handle || 0;
        c.innerHTML = '<div class="row" style="margin-bottom:1rem"><select id="filter" style="width:auto"><option value="">All orders</option>' + r.statuses.map(function (s) { return '<option value="' + s + '"' + (s === filter ? ' selected' : '') + '>' + s.replace('_', ' ') + '</option>'; }).join('') + '</select><span class="muted right">' + r.stats.orders + ' orders · ' + App.money(r.stats.revenue) + ' revenue</span></div>' +
          (r.orders.length ? '<table class="table"><thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody>' + r.orders.map(function (o) {
            return '<tr data-id="' + o.id + '" style="cursor:pointer"><td><b>' + esc(o.number) + '</b></td><td>' + esc(App.date(o.created_at)) + '</td><td>' + esc(o.customer.name) + '<div class="small muted">' + esc(o.customer.email) + '</div></td><td>' + App.money(o.total_cents, o.currency) + '</td><td>' + statusChip(o.status) + (o.payment_mode === 'test' ? ' ' + chip('test') : '') + (o.provider_name ? '<div class="small muted" translate="no">' + esc(o.method_name || o.provider_name) + (o.delivery === 'pickup' ? ' · ' + esc(App.t('pick-up')) : '') + '</div>' : '') + '</td><td class="actions"><button class="btn btn-sm">Open</button></td></tr>';
          }).join('') + '</tbody></table>' : '<div class="card empty">No orders yet.</div>');
        $('#filter', c).addEventListener('change', function (e) { filter = e.target.value; load(); });
      });
    }
    function open(oid) {
      App.api('GET', '/shop/orders/' + oid).then(function (r) {
        var o = r.order, cu = o.customer, pv = r.provider, paid = ['paid', 'processing', 'shipped', 'completed'].indexOf(o.status) >= 0;
        var where = o.delivery === 'pickup' ? '<p>' + chip('Pick-up', 'info') + '</p>' : o.delivery === 'point' && o.point ? '<p>' + chip('Pick-up point', 'info') + '</p><p translate="no"><b>' + esc(o.point.name) + '</b> (' + esc((o.point.carrier || '').toUpperCase()) + ')<br>' + esc(o.point.street + ' ' + o.point.number) + '<br>' + esc(o.point.postal_code + ' ' + o.point.city) + '</p>' : '<p translate="no">' + [cu.street, cu.address2, cu.district, [cu.postal_code, cu.city].filter(Boolean).join(' '), cu.region, cu.country].filter(Boolean).map(esc).join('<br>') + '</p>';
        var m = App.modal(App.t('Order {}', o.number), '<div class="grid-2"><div><h3>Customer</h3><p translate="no">' + esc(cu.name) + '<br><a href="mailto:' + esc(cu.email) + '">' + esc(cu.email) + '</a><br>' + esc(cu.phone || '') + '</p>' +
          (cu.birthdate ? '<p class="small">' + esc(App.t('Date of birth')) + ': <b translate="no">' + esc(cu.birthdate.split('-').reverse().join('-')) + '</b> (' + esc(App.t('{} years', (function (b) { var d = new Date(), a = d.getFullYear() - +b.slice(0, 4); if (d.getMonth() + 1 < +b.slice(5, 7) || (d.getMonth() + 1 === +b.slice(5, 7) && d.getDate() < +b.slice(8, 10))) a--; return a; })(cu.birthdate))) + ')</p>' : '') +
          (cu.area ? '<p class="small">' + esc(App.t('Delivery area')) + ': <b translate="no">' + esc(cu.area) + '</b></p>' : '') +
          (r.account ? '<p class="small o-account">' + I('user') + ' <a href="#/customers/' + r.account.id + '" data-close>' + esc(App.t('Customer account')) + '</a></p>' : '<p class="small muted">' + esc(App.t('Ordered as a guest')) + '</p>') + where + (o.wanted_at ? '<p>' + chip((o.delivery === 'pickup' ? App.t('Pick up at {}', o.wanted_at) : App.t('Deliver at {}', o.wanted_at)), 'warn') + '</p>' : '') + (o.note ? '<p class="unsaved-note">' + esc(o.note) + '</p>' : '') + '</div>' +
          '<div><h3>Order</h3>' + o.items.map(function (l) { return '<div class="row"><span>' + l.qty + ' × ' + esc(l.name) + '</span><span class="right">' + App.money(l.total_cents, o.currency) + '</span></div>'; }).join('') +
          (o.discount_cents ? '<div class="row"><span>' + esc(App.t('Discount')) + '</span><span class="right">−' + App.money(o.discount_cents, o.currency) + '</span></div>' : '') +
          (o.deposit_cents ? '<div class="row"><span>' + esc(App.t('Deposit')) + '</span><span class="right">' + App.money(o.deposit_cents, o.currency) + '</span></div>' : '') +
          '<div class="row"><span>' + (o.delivery === 'pickup' ? 'Pick-up' : 'Shipping') + '</span><span class="right">' + App.money(o.shipping_cents, o.currency) + '</span></div>' +
          (o.payment_fee_cents ? '<div class="row"><span>' + esc(App.t('Payment costs')) + '</span><span class="right">' + App.money(o.payment_fee_cents, o.currency) + '</span></div>' : '') +
          '<div class="row"><b>Total</b><b class="right">' + App.money(o.total_cents, o.currency) + '</b></div>' +
          (r.refunds || []).map(function (x) { return '<div class="row small"><span>' + esc(App.t(x.via === 'provider' ? 'Refunded through {} on {}' : 'Refunded by hand on {}', x.via === 'provider' ? (pv ? pv.name : '') : App.date(x.created_at), App.date(x.created_at))) + (x.note ? ' · <i>' + esc(x.note) + '</i>' : '') + '</span><span class="right">− ' + App.money(x.amount_cents, o.currency) + '</span></div>'; }).join('') +
          (pv && pv.cost_cents != null ? '<div class="row small muted"><span>' + esc(App.t('Commission to {} (recorded at checkout)', pv.name)) + '</span><span class="right">− ' + App.money(pv.cost_cents, o.currency) + '</span></div>' : '') +
          (pv && pv.pay_url && o.status === 'pending_payment' ? '<p class="small"><a href="' + esc(pv.pay_url) + '" target="_blank" rel="noopener">' + esc(App.t('Payment link')) + '</a></p>' : '') + '<p class="small muted">' + esc(App.t('incl. {} VAT', App.money(o.vat_cents, o.currency))) + ' · ' + statusChip(o.status) +
          (pv ? ' · ' + esc(App.t(pv.method || pv.name)) + '<span translate="no">' + (o.payment_method ? ' (' + esc(o.payment_method) + ')' : '') + (o.payment_id ? ' ' + esc(o.payment_id) : '') + '</span>' : '') + (o.payment_mode === 'test' ? ' ' + chip('test') : '') + '</p></div></div>' +
          shipBox(o, r) +
          '<h3 style="margin-top:1rem">History</h3><table class="table"><tbody>' + r.events.map(function (ev) { return '<tr><td class="small">' + esc(App.date(ev.created_at)) + '</td><td class="small">' + esc(ev.message) + '</td></tr>'; }).join('') + '</tbody></table>',
          { wide: true, foot: (pv && pv.can_check ? '<button class="btn" data-o="sync">' + I('refresh') + esc(App.t('Check with {}', pv.name)) + '</button>' : '') +
            (o.status === 'pending_payment' || (pv && pv.manual && ['canceled', 'expired'].indexOf(o.status) >= 0) ? '<button class="btn" data-o="paid">' + I('check') + 'Mark as paid</button>' : '') +
            (paid && o.total_cents > (o.refunded_cents || 0) ? '<button class="btn" data-o="refund">' + esc(App.t('Refund…')) + '</button>' : '') +
            '<span class="grow"></span><select id="o-status" style="width:auto"><option value="">Set status…</option><option value="processing">Processing</option><option value="shipped">Shipped</option><option value="completed">Completed</option><option value="canceled">Cancelled</option></select>' });
        $('#o-status', m.el).addEventListener('change', function (e) { if (e.target.value) App.api('PUT', '/shop/orders/' + o.id + '/status', { status: e.target.value }).then(function () { App.toast('Status updated'); m.close(); open(o.id); load(); }).catch(App.fail); });
        var sb = $('.o-ship', m.el);
        if (sb) sb.addEventListener('click', function (e) {
          var b = e.target.closest('button[data-ship]'); if (!b) return;
          var a = b.getAttribute('data-ship'), sid = b.getAttribute('data-sid');
          var again = function () { m.close(); open(o.id); load(); };
          if (a === 'make') {
            var w = $('[data-ship-weight]', m.el), pv = $('[data-ship-provider]', m.el);
            App.busy(b, App.api('POST', '/shop/orders/' + o.id + '/shipments', { provider: pv ? pv.value : undefined, weight_grams: w ? +w.value || undefined : undefined }).then(function (x) {
              App.toast(App.t('Label made: {}', x.shipment.tracking_number || x.shipment.provider_name));
              window.open('/admin/api/shop/shipments/' + x.shipment.id + '/label', '_blank', 'noopener'); again();
            }).catch(App.fail));
          } else if (a === 'refresh') App.busy(b, App.api('POST', '/shop/shipments/' + sid + '/refresh').then(function (x) { App.toast(App.t(x.shipment.status_label)); again(); }).catch(App.fail));
          else if (a === 'cancel') App.confirm(App.t('Cancel this shipment? Do not hand over the parcel with this label.'), 'Cancel shipment').then(function (ok) {
            if (ok) App.busy(b, App.api('POST', '/shop/shipments/' + sid + '/cancel').then(again).catch(App.fail));
          });
        });
        $$('[data-o]', m.el).forEach(function (b) {
          b.addEventListener('click', function () {
            var a = b.getAttribute('data-o');
            if (a === 'sync') App.busy(b, App.api('POST', '/shop/orders/' + o.id + '/sync').then(function (x) { App.toast(App.t('{} says: {}', x.payment.provider, x.payment.status)); m.close(); open(o.id); load(); }).catch(App.fail));
            else if (a === 'paid' || a === 'refunded') App.confirm(a === 'paid' ? App.t('Mark order {} as paid? The customer gets the order confirmation and the stock goes down.', o.number) : App.t('Mark order {} as refunded? Refund the money yourself in your {} account.', o.number, pv ? pv.name : ''), a === 'paid' ? 'Mark as paid' : 'Mark as refunded').then(function (ok) {
              if (ok) App.busy(b, App.api('PUT', '/shop/orders/' + o.id + '/status', { status: a }).then(function () { App.toast('Status updated'); m.close(); open(o.id); load(); }).catch(App.fail));
            });
            else {
              var left = o.total_cents - (o.refunded_cents || 0), ways = [];
              if (pv && pv.can_refund) ways.push(['provider', App.t('Through {} (the money goes back automatically)', pv.name)]);
              ways.push(['manual', App.t('I pay it back myself; only record it')]);
              App.prompt(App.t('Refund {}', o.number), [
                { name: 'amount', label: App.t('Amount in euros'), value: eur(left), hint: App.t('At most {}. Less is a partial refund.', App.money(left, o.currency)) },
                { name: 'way', label: App.t('How'), options: ways, value: ways[0][0], hint: pv && !pv.can_refund ? App.t('{} cannot refund from the CMS{}. Refund in your account there, then record it here.', pv.name, pv.refund_note ? ' (' + pv.refund_note + ')' : '') : '' },
                { name: 'note', label: App.t('Reason (optional, shown in the email)') },
                { name: 'notify', label: App.t('Email'), options: [['yes', App.t('Email the customer about the refund')], ['no', App.t('Do not email')]], value: 'yes' },
              ], App.t('Refund')).then(function (v) {
                if (v) App.busy(b, App.api('POST', '/shop/orders/' + o.id + '/refund', { amount_cents: cents(v.amount), manual: v.way === 'manual', note: v.note, notify: v.notify !== 'no' })
                  .then(function (x) { App.toast(App.t(v.way === 'manual' ? 'Refund of {} recorded' : 'Refund of {} sent to {}', App.money(x.amount, o.currency), pv ? pv.name : '')); m.close(); open(o.id); load(); }).catch(App.fail));
              });
            }
          });
        });
      }).catch(App.fail);
    }
    c.addEventListener('click', function (e) { var tr = e.target.closest('tr[data-id]'); if (tr) open(+tr.getAttribute('data-id')); });
    listen(function (ev) { if (/^order:/.test(ev)) load(); });
    return load().then(function () { if (id && typeof id !== 'object') open(+id); });
  } };

  // =========================== Products ===========================
  V.products = { title: 'Products', render: function (c) {
    App.setTitle('Products', '<button class="btn btn-red" id="new-prod">' + I('plus') + 'New product</button>');
    function load() {
      return App.api('GET', '/shop/products').then(function (r) {
        c.innerHTML = r.products.length ? '<table class="table"><thead><tr><th></th><th>Product</th><th>Price</th><th>Stock</th><th>Status</th><th></th></tr></thead><tbody>' + r.products.map(function (p) {
          return '<tr><td style="width:56px">' + (p.image ? '<img src="' + esc(p.image) + '" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:8px">' : '') + '</td><td><b>' + esc(p.name) + '</b><div class="small muted">' + esc(p.url) + (p.group_key ? ' · ' + esc(optText(p.options) || p.group_key) : '') + '</div></td><td>' + App.money(p.price_cents) + '</td><td>' + (p.stock == null ? '∞' : p.stock) + '</td><td>' + (p.active ? chip('In shop', 'ok') : chip('Hidden')) + '</td><td class="actions"><button class="btn btn-sm" data-edit="' + p.id + '">Edit</button><button class="icon-btn" data-del="' + p.id + '">' + I('trash') + '</button></td></tr>';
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
      { name: 'category', type: 'text', label: 'Category', hint: 'Choose one of Shop → Categories, or type a new one. Products blocks can show one category (with the categories under it).' },
      { name: 'weight', type: 'text', label: 'Weight in grams (optional)', hint: 'Used for shipping labels. Empty: the default weight from the shop settings.' },
      { name: 'brand', type: 'text', label: 'Brand (optional)', hint: 'Shown above the name and given to search engines.' },
      { name: 'deposit', type: 'text', label: 'Deposit in euros (optional)', hint: 'Charged on top of the price, for example on bottles and crates.' },
      { name: 'units', type: 'text', label: 'Items in the package (optional)', hint: 'For a crate of 24 bottles: 24. The shop then shows the price per item.' },
      { name: 'unit_label', type: 'text', label: 'Name of one item', placeholder: 'bottle', hint: 'Shown as “€ 1.87 per bottle”.' },
      { name: 'group_key', type: 'text', label: 'Variant of', placeholder: 'pepe-hoodie', hint: 'Products with the same name here are one product with variants (sizes, colours) in the shop. Empty: a product on its own.' },
      { name: 'options', type: 'text', label: 'This variant', placeholder: 'Size: M, Colour: Black', hint: 'What makes this variant different. A size is never chosen for the customer: they pick it.' },
      { name: 'images', type: 'textarea', label: 'More photos (optional)', hint: 'One address per line, for the photo gallery on the product page.' },
      { name: 'active', type: 'checkbox', label: 'Show in the shop' }, { name: 'featured', type: 'checkbox', label: 'Featured product' }, { name: 'sort', type: 'number', label: 'Sort order' },
    ];
    // a variant's options as text ("Size: M, Colour: Black") and its photos one per line (10 Dec 2026)
    var optText = function (o) { return o && typeof o === 'object' ? Object.keys(o).map(function (k) { return k + ': ' + o[k]; }).join(', ') : String(o || ''); };
    var imgText = function (a) { return Array.isArray(a) ? a.join('\n') : String(a || ''); };
    function edit(p) {
      var box = document.createElement('div');
      var m = App.modal(p ? 'Edit product' : 'New product', box, { wide: true, foot: '<div class="presence" id="pr-people"></div><span class="grow"></span><button class="btn" data-close>Cancel</button>' + saveBtn() });
      var values = p ? { name: p.name, slug: p.slug, summary: p.summary, description: p.description, price: eur(p.price_cents), vat_rate: String(p.vat_rate), stock: p.stock == null ? '' : String(p.stock), image: p.image, active: !!p.active, sort: p.sort, compare: p.compare_cents ? eur(p.compare_cents) : '', category: p.category || '', featured: !!p.featured, weight: p.weight_grams ? String(p.weight_grams) : '', brand: p.brand || '', deposit: p.deposit_cents ? eur(p.deposit_cents) : '', units: p.units ? String(p.units) : '', unit_label: p.unit_label || '', group_key: p.group_key || '', options: optText(p.options), images: imgText(p.images) }
        : { name: '', slug: '', summary: '', description: '', price: '0.00', vat_rate: '21', stock: '', image: '', active: true, sort: 0, compare: '', category: '', featured: false, weight: '', brand: '', deposit: '', units: '', unit_label: '', group_key: '', options: '', images: '' };
      App.liveFields('form:product:' + (p ? p.id : 'new-' + App.user.id + '-' + Date.now()), box, fields, values, { modal: m, avatars: '#pr-people' }).then(function (f) {
        if (window.HWShopSeo) HWShopSeo.product(box, p, f);   // the product's SEO section (shop-seo-admin.js)
        if (window.HWShopCatalog) HWShopCatalog.product(box, p, f);   // its category from the tree and its translations (shop-catalog-admin.js)
        $('[data-save]', m.el).addEventListener('click', function (e) {
          var v = f.data();
          var body = { name: v.name, slug: v.slug, summary: v.summary, description: v.description, price_cents: cents(v.price), vat_rate: +v.vat_rate, stock: v.stock === '' ? null : +v.stock, image: v.image, active: v.active, sort: v.sort, compare_cents: v.compare ? cents(v.compare) : null, category: v.category, featured: v.featured, weight_grams: v.weight ? +String(v.weight).replace(/\D/g, '') || null : null, brand: v.brand, deposit_cents: v.deposit ? cents(v.deposit) : null, units: v.units ? +String(v.units).replace(/\D/g, '') || null : null, unit_label: v.unit_label, group_key: v.group_key || '', options: v.options || '', images: String(v.images || '').split(/\s+/).filter(Boolean) };
          App.busy(e.currentTarget, App.api(p ? 'PUT' : 'POST', '/shop/products' + (p ? '/' + p.id : ''), body).then(function (r) {
            var q = r.product; f.saved({ name: q.name, slug: q.slug, summary: q.summary, description: q.description, price: eur(q.price_cents), vat_rate: String(q.vat_rate), stock: q.stock == null ? '' : String(q.stock), image: q.image, active: q.active, sort: q.sort, compare: q.compare_cents ? eur(q.compare_cents) : '', category: q.category || '', featured: !!q.featured, weight: q.weight_grams ? String(q.weight_grams) : '', brand: q.brand || '', deposit: q.deposit_cents ? eur(q.deposit_cents) : '', units: q.units ? String(q.units) : '', unit_label: q.unit_label || '', group_key: q.group_key || '', options: optText(q.options), images: imgText(q.images) });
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
        c.innerHTML = '<div class="tabs"><button class="on">Users</button><button id="sec-tab">Security log</button><button id="dev-tab">Devices</button></div><table class="table"><thead><tr><th>User</th><th>Role</th><th>Sign-in</th><th>Last sign-in</th><th></th></tr></thead><tbody>' + r[0].users.map(function (u) {
          return '<tr><td><b>' + esc(u.name || '–') + '</b><div class="small muted">' + esc(u.email) + '</div></td><td>' + esc(u.role) + (u.active ? '' : ' ' + chip('Disabled', 'red')) + '</td><td>' + (u.has_password ? chip('password') + ' ' : '') + u.providers.map(function (p) { return chip(p, 'info'); }).join(' ') + '</td><td class="small">' + esc(App.date(u.last_login)) + '</td>' +
            '<td class="actions"><button class="btn btn-sm" data-edit="' + u.id + '">Edit</button><button class="icon-btn" data-out="' + u.id + '" title="Sign out on all devices">' + I('out') + '</button>' + (u.id !== App.user.id ? '<button class="icon-btn" data-del="' + u.id + '" title="Delete">' + I('trash') + '</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table>';
        c._users = r[0].users;
        $('#sec-tab', c).addEventListener('click', securityLog);
        $('#dev-tab', c).addEventListener('click', devices);
      });
    }
    function securityLog() {
      App.api('GET', '/security-log').then(function (r) {
        c.innerHTML = '<div class="tabs"><button id="u-tab">Users</button><button class="on">Security log</button><button id="dev-tab">Devices</button></div><table class="table"><thead><tr><th>When</th><th>Event</th><th>User</th><th>IP</th><th>Details</th></tr></thead><tbody>' + r.log.map(function (l) {
          var bad = /failed|rejected|blocked|csrf/.test(l.event);
          return '<tr><td class="small">' + esc(App.date(l.created_at)) + '</td><td>' + chip(l.event.replace(/_/g, ' '), bad ? 'red' : l.event === 'login' ? 'ok' : '') + '</td><td class="small">' + esc(l.email) + '</td><td class="small mono">' + esc(l.ip) + '</td><td class="small muted">' + esc(l.detail) + '</td></tr>';
        }).join('') + '</tbody></table>';
        $('#u-tab', c).addEventListener('click', load);
        $('#dev-tab', c).addEventListener('click', devices);
      }).catch(App.fail);
    }
    // the browsers each user has signed in from (10 Dec 2026): a new one needs the link in an e-mail first, when the
    // check is on (Settings → Signing in from a new device); forget one and its next sign-in needs the e-mail again
    function devices() {
      return App.api('GET', '/users/devices').then(function (r) {
        var by = {}, order = [];
        r.devices.forEach(function (x) { if (!by[x.user_id]) { by[x.user_id] = []; order.push(x.user_id); } by[x.user_id].push(x); });
        c.innerHTML = '<div class="tabs"><button id="u-tab">Users</button><button id="sec-tab">Security log</button><button class="on">Devices</button></div>' +
          '<p class="small" style="margin:0 0 1rem">' + chip(r.check.active ? 'On' : 'Off', r.check.active ? 'ok' : '') + ' ' + esc(App.t(r.check.message)) + ' <a href="#/settings">' + esc(App.t('Settings')) + '</a></p>' +
          (order.length ? '<table class="table"><thead><tr><th>User</th><th>Device</th><th>IP</th><th>Added</th><th>Last sign-in</th><th></th></tr></thead><tbody>' + order.map(function (uid) {
            return by[uid].map(function (x, i) {
              return '<tr><td>' + (i ? '' : '<b>' + esc(x.name || '–') + '</b><div class="small muted">' + esc(x.email) + '</div>') + '</td><td>' + esc(x.label) + '</td><td class="small mono">' + esc(x.ip) + '</td><td class="small">' + esc(App.date(x.created_at)) + '</td><td class="small">' + esc(App.date(x.last_used)) + '</td>' +
                '<td class="actions"><button class="btn btn-sm" data-forget="' + x.id + '">Forget</button></td></tr>';
            }).join('');
          }).join('') + '</tbody></table>' : '<div class="card empty">No known devices yet.</div>');
        $('#u-tab', c).addEventListener('click', load);
        $('#sec-tab', c).addEventListener('click', securityLog);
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
      var ed = e.target.closest('[data-edit]'), d = e.target.closest('[data-del]'), o = e.target.closest('[data-out]'), fg = e.target.closest('[data-forget]');
      if (fg) App.confirm('Forget this device? The next sign-in from it needs the link in the e-mail again.', 'Forget', true).then(function (ok) { if (ok) App.api('DELETE', '/users/devices/' + fg.getAttribute('data-forget')).then(function () { App.toast('Device forgotten'); devices(); }).catch(App.fail); });
      if (ed) edit(c._users.find(function (u) { return u.id === +ed.getAttribute('data-edit'); }));
      if (o) App.api('POST', '/users/' + o.getAttribute('data-out') + '/revoke-sessions').then(function (r) { App.toast(r.revoked + ' session(s) signed out'); }).catch(App.fail);
      if (d) App.confirm('Delete this user?', 'Delete', true).then(function (ok) { if (ok) App.api('DELETE', '/users/' + d.getAttribute('data-del')).then(load).catch(App.fail); });
    });
    return tab === 'devices' ? devices() : load();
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

  // =========================== Opening hours: the week and an agenda of different days ===========================
  // App.hoursEditor(box, hours) → { data() }: hours = { tz, week: { mon: [['09:00','17:00']], … }, exceptions: [{ date, ranges, note }] }
  var HDAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
  App.hoursEditor = function (box, hours, opts) {
    opts = opts || {};
    var h = hours || {}; h = { tz: h.tz || 'Europe/Amsterdam', week: h.week || {}, exceptions: h.exceptions || [] };
    var ranges = function (list, attr) {
      list = (list || []).slice(0, 2); while (list.length < 2) list.push(['', '']);
      return '<span class="oh-ranges">' + list.map(function (x, i) { return '<span class="oh-range"' + (i && !x[0] && !x[1] ? ' hidden' : '') + '><input type="time" ' + attr + ' data-i="' + i + '" data-p="0" value="' + esc(x[0] || '') + '" aria-label="Opens"><span aria-hidden="true">–</span><input type="time" ' + attr + ' data-i="' + i + '" data-p="1" value="' + esc(x[1] || '') + '" aria-label="Closes"></span>'; }).join('') + '<button type="button" class="oh-more" data-more title="A second time on this day, for example after a lunch break"' + (list[1][0] || list[1][1] ? ' hidden' : '') + '>+</button></span>';
    };
    var dayRow = function (d) {
      var open = (h.week[d[0]] || []).length > 0;
      return '<div class="oh-day' + (open ? '' : ' is-closed') + '" data-day-row="' + d[0] + '"><label class="oh-open"><input type="checkbox" data-open="' + d[0] + '"' + (open ? ' checked' : '') + '><b>' + esc(App.t(d[1])) + '</b></label>' +
        '<span class="oh-times">' + ranges(open ? h.week[d[0]] : [['09:00', '17:00']], 'data-day="' + d[0] + '"') + '</span><span class="oh-closed muted">Closed</span></div>';
    };
    var exRow = function (x) {
      return '<div class="oh-ex" data-ex><input type="date" data-exf="date" value="' + esc(x.date || '') + '" aria-label="Date"><label class="oh-open small"><input type="checkbox" data-exopen' + ((x.ranges || []).length ? ' checked' : '') + '> Open</label>' +
        '<span class="oh-times">' + ranges(x.ranges, 'data-exr') + '</span><input data-exf="note" value="' + esc(x.note || '') + '" placeholder="Christmas" maxlength="120" aria-label="Note"><button type="button" class="icon-btn" data-del-ex aria-label="Remove">' + App.icon('x') + '</button></div>';
    };
    box.innerHTML = '<div class="oh"><div class="oh-week">' + HDAYS.map(dayRow).join('') + '</div>' +
      (opts.agenda === false ? '<input type="hidden" data-tz value="' + esc(h.tz) + '"><div hidden data-ex-list></div>' :
        '<h3 class="oh-h">Agenda: holidays and different days</h3><p class="small muted">A day here replaces the normal hours: closed, or open with other times.</p>' +
        '<div class="oh-agenda" data-ex-list>' + h.exceptions.map(exRow).join('') + '</div><button type="button" class="btn btn-sm" data-add-ex>' + App.icon('plus') + 'Add a day</button>' +
        '<label class="field oh-tz"><span>Time zone</span><input data-tz value="' + esc(h.tz) + '"></label>') + '</div>';
    var sync = function () {
      $$('[data-day-row]', box).forEach(function (r) { r.classList.toggle('is-closed', !$('[data-open]', r).checked); });
      $$('[data-ex]', box).forEach(function (r) { r.classList.toggle('is-closed', !$('[data-exopen]', r).checked); });
    };
    box.addEventListener('change', sync);
    box.addEventListener('click', function (e) {
      if (e.target.closest('[data-add-ex]')) { $('[data-ex-list]', box).insertAdjacentHTML('beforeend', exRow({ ranges: [] })); sync(); $('[data-ex]:last-child [data-exf=date]', box).focus(); }
      var del = e.target.closest('[data-del-ex]'); if (del) del.closest('[data-ex]').remove();
      var more = e.target.closest('[data-more]'); if (more) { var sec = more.parentNode.querySelector('.oh-range[hidden]'); if (sec) { sec.hidden = false; $('input', sec).focus(); } more.hidden = true; }
    });
    sync();
    var read = function (root, attr) {
      var out = [];
      [0, 1].forEach(function (i) { var a = $('[' + attr + '][data-i="' + i + '"][data-p="0"]', root), b = $('[' + attr + '][data-i="' + i + '"][data-p="1"]', root); if (a && b && a.value && b.value) out.push([a.value, b.value]); });
      return out;
    };
    return { data: function () {
      var week = {};
      HDAYS.forEach(function (d) { var r = $('[data-day-row="' + d[0] + '"]', box); week[d[0]] = $('[data-open]', r).checked ? read(r, 'data-day="' + d[0] + '"') : []; });
      var ex = $$('[data-ex]', box).map(function (r) { return { date: $('[data-exf=date]', r).value, note: $('[data-exf=note]', r).value, ranges: $('[data-exopen]', r).checked ? read(r, 'data-exr') : [] }; }).filter(function (x) { return x.date; });
      return { tz: $('[data-tz]', box).value.trim() || 'Europe/Amsterdam', week: week, exceptions: ex };
    } };
  };

  // =========================== Settings ===========================
  V.settings = { title: 'Settings', render: function (c) {
    return Promise.all([App.api('GET', '/settings'), App.api('GET', '/pages')]).then(function (r) {
      var s = r[0].site, pages = [];
      (function walk(n, d) { n.forEach(function (p) { pages.push([String(p.id), new Array(d + 1).join('— ') + p.title + ((s.languages || []).length ? ' (' + p.lang.toUpperCase() + ')' : ''), p.lang]); walk(p.children, d + 1); }); })(r[1].tree, 0);
      App.setTitle('Settings', '<div class="presence" id="st-people"></div>' + saveBtn());
      c.innerHTML = '<div class="grid-2"><div class="card" id="st-form"><h2>Website</h2></div><div class="stack"><div class="card"><div class="row"><h2 style="margin:0">Opening hours</h2><button class="btn btn-sm btn-red right" data-save-hours>Save opening hours</button></div><p class="small muted">Shown on the contact page, in the footer and in the Contact details block. A shop without its own ordering hours uses these too.</p><div id="st-hours"></div></div><div class="card"><h2>Modules</h2><div id="mods" class="stack"></div></div></div></div><div class="grid-2" id="st-mod-panels" style="margin-top:1rem"></div>';
      var hoursEd = App.hoursEditor($('#st-hours', c), s.opening);
      $('[data-save-hours]', c).addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('PUT', '/settings', { opening: hoursEd.data() }).then(function () { App.toast('Opening hours saved'); }).catch(App.fail)); });
      App.modulePanels($('#st-mod-panels', c), 'settings').catch(App.fail);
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
        { name: 'company_id', type: 'text', label: 'Chamber of Commerce (KvK) number' }, { name: 'vat_id', type: 'text', label: 'VAT number' },
      ]);
      var formValues = function (site) {
        var v = Object.assign({}, site, { home_page_id: site.home_page_id ? String(site.home_page_id) : '', languages_extra: (site.languages || []).join(', ') });
        (site.languages || []).forEach(function (l) { v['home_page_' + l] = (site.home_pages || {})[l] ? String(site.home_pages[l]) : ''; });
        return v;
      };
      var values = formValues(s);
      // one theme on this site: nothing to choose
      if (r[0].themes.length < 2) fields = fields.filter(function (f) { return f.name !== 'theme'; });
      return App.liveFields('form:settings', $('#st-form', c), fields, values, { avatars: '#st-people' }).then(function (f) {
        $('[data-save]').addEventListener('click', function (e) {
          var langsBefore = (s.languages || []).join(',');
          App.busy(e.currentTarget, App.api('PUT', '/settings', f.data()).then(function (res) { f.saved(formValues(res.site)); App.toast('Settings saved'); return App.refreshBoot().then(function () { if ((res.site.languages || []).join(',') !== langsBefore) App.go('#/settings'); }); }).catch(App.fail));
        });
      });
    });
  } };

  // ---- settings of modules (module.settingsPanels): one card per panel, each a shared live form with its own Save ----
  App.modulePanels = function (box, place) {
    return App.api('GET', '/module-settings?place=' + place).then(function (r) {
      return Promise.all(r.panels.map(function (p) {
        var card = document.createElement('div'), key = (p.module + '-' + p.id).replace(/[^\w-]/g, '');
        card.className = 'card mod-panel';
        card.innerHTML = '<div class="row" style="gap:.6rem;flex-wrap:wrap"><h2 style="margin:0">' + esc(p.title) + '</h2><div class="presence right" id="mp-people-' + key + '"></div></div>' +
          (p.description ? '<p class="small muted" style="margin:.35rem 0 .5rem">' + esc(p.description) + '</p>' : '') + '<div data-form></div>' +
          '<div class="row" style="margin-top:.75rem;gap:.5rem;flex-wrap:wrap">' + (p.fields.length ? '<button class="btn btn-red" data-save>Save</button>' : '') +
          p.actions.map(function (a) { return '<button class="btn" data-action="' + esc(a.id) + '">' + (a.icon ? I(a.icon) : '') + esc(a.label) + '</button>'; }).join('') + '</div><div class="small" data-result style="margin-top:.6rem"></div>';
        box.appendChild(card);
        var url = '/module-settings/' + encodeURIComponent(p.module) + '/' + encodeURIComponent(p.id), result = $('[data-result]', card);
        return App.liveFields(p.doc, $('[data-form]', card), p.fields, p.values, { avatars: '#mp-people-' + key }).then(function (f) {
          var save = $('[data-save]', card);
          if (save) save.addEventListener('click', function (e) {
            App.busy(e.currentTarget, App.api('PUT', url, f.data()).then(function (res) { f.saved(res.values); result.innerHTML = ''; App.toast('Saved'); }).catch(App.fail));
          });
          $$('[data-action]', card).forEach(function (b) {
            b.addEventListener('click', function () {
              App.busy(b, App.api('POST', url + '/' + encodeURIComponent(b.getAttribute('data-action')), f.data()).then(function (x) {
                result.innerHTML = chip('OK', 'ok') + ' ' + esc(x.message || '');
              }).catch(function (err) { result.innerHTML = chip('Failed', 'red') + ' ' + esc(err.message); }));
            });
          });
        });
      })).then(function () { return r.panels.length; });
    });
  };

  // =========================== Integrations ===========================
  V.integrations = { title: 'Integrations', render: function (c) {
    App.setTitle('Integrations');
    c.innerHTML = '<p class="muted" style="margin-top:0">The connections of this site with other services. Keys are stored encrypted or on the server and are never shown again: type a new one to replace it.</p><div class="grid-2" id="int-panels"></div>';
    return App.modulePanels($('#int-panels', c), 'integrations').then(function (n) { if (!n) $('#int-panels', c).outerHTML = '<div class="card empty">No integrations on this site.</div>'; });
  } };

  // =========================== System ===========================
  V.system = { title: 'System', render: function (c) {
    var size = function (n) { return n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; };
    var btimer = null;
    App.onLeave(function () { clearTimeout(btimer); });
    function load() {
      return App.api('GET', '/system').then(function (s) {
        App.setTitle('System', '<button class="btn" id="restart">' + I('refresh') + 'Restart server</button>');
        // a table: a row per part of the system (what is installed, the newest, its state, its main actions);
        // a row opens to show everything about it (logs, history, settings)
        var rows = [['ci-card', 'Automatic updates'], ['cms-upd', 'HemWeb CMS'], ['site-upd', 'Website'], ['rt-card', 'Node.js and npm'], ['bk-card', 'Backups'], ['db-card', 'Database']];
        c.innerHTML = '<div class="card sys-table">' +
          '<div class="sys-row sys-th" aria-hidden="true"><span>' + esc(App.t('Part')) + '</span><span>' + esc(App.t('Installed')) + '</span><span>' + esc(App.t('Newest')) + '</span><span>' + esc(App.t('Status')) + '</span><span></span></div>' +
          rows.map(function (r) { return App.sysRow(r[0], r[1]); }).join('') + '</div>';
        App.sysRows(c);
        backups(s);
        database(s);
        App.updatesCard($('#cms-upd', c));
        App.updatesCard($('#site-upd', c), 'site');
        App.ciCard($('#ci-card', c));
        App.runtimeCard($('#rt-card', c));
        $('#restart').addEventListener('click', function (e) {
          App.confirm('Restart the server? The site is offline for a moment.', 'Restart server', true).then(function (ok) {
            if (ok) App.busy(e.target.closest('button'), App.api('POST', '/security/maintenance/restart', {}).then(function () { App.waitForRestart(); }).catch(App.fail));
          });
        });
      });
    }
    // backups: everything as one ZIP (data folders, uploads, databases), and the database backups made before every update
    function backups(s) {
      var box = $('#bk-card', c); if (!box) return;
      var f = s.full || { items: [] }, j = f.job && !f.job.finished ? f.job : null, last = f.job;
      box.innerHTML = '<div class="row"><h2 style="margin:0">Backups</h2>' + (j ? chip('Running…', 'info') : '') + '</div>' +
        '<h3 class="sys-sub">' + esc(App.t('Full backup')) + '</h3>' +
        '<p class="muted small">' + esc(App.t('Everything the site keeps in one ZIP file: the databases, uploaded images and files, and the settings. It opens on any computer; keep it somewhere else than the server.')) + (f.folders && f.folders.length ? ' <span translate="no">(' + esc(f.folders.join(', ')) + ')</span>' : '') + '</p>' +
        (j ? App.bar(j.pct, App.t('Backing up: {}', j.step || ''), App.t('{} files', j.files || 0), 'full-backup') : '') +
        (last && last.state === 'failed' ? '<p class="unsaved-note">' + esc(App.t('The backup failed: {}', last.error || '')) + '</p>' : '') +
        '<div class="row"><button class="btn btn-red" id="full-bk"' + (j ? ' disabled' : '') + '>' + I('download') + esc(App.t('Make a full backup')) + '</button></div>' +
        (f.items.length ? '<table class="table" style="margin-top:.75rem"><tbody>' + f.items.map(function (b) {
          return '<tr><td class="small"><b>' + esc(App.date(b.created)) + '</b><div class="muted mono" translate="no">' + esc(b.file) + '</div></td><td class="small">' + esc(size(b.size)) + '</td><td class="actions"><a class="btn btn-sm" href="/admin/api/system/full-backups/' + encodeURIComponent(b.file) + '">' + I('download') + 'Download</a><button class="btn btn-sm btn-ghost" data-del="' + esc(b.file) + '">' + I('trash') + '</button></td></tr>';
        }).join('') + '</tbody></table>' : '') +
        '<h3 class="sys-sub">' + esc(App.t('Database backups')) + '</h3>' +
        '<p class="muted small">' + esc(App.t('Made automatically before every update and migration of the database; the newest 20 are kept.')) + '</p>' +
        '<div class="row"><button class="btn" id="bk">' + I('server') + 'Create backup</button></div>' +
        (s.backups.length ? '<div class="sys-scroll"><table class="table"><tbody>' + s.backups.map(function (b) { return '<tr><td class="mono small" translate="no">' + esc(b.file) + '</td><td class="small">' + esc(size(b.size)) + '</td><td class="actions"><a class="btn btn-sm" href="/admin/api/system/backups/' + encodeURIComponent(b.file) + '">Download</a></td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="muted small">No backups yet. One is made automatically before every update.</p>');
      $('#bk', box).addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('POST', '/system/backup').then(function (r) { App.toast('Backup ' + r.file + ' created'); load(); }).catch(App.fail)); });
      $('#full-bk', box).addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('POST', '/system/full-backup', {}).then(poll).catch(App.fail)); });
      box.onclick = function (e) {
        var d = e.target.closest('[data-del]'); if (!d) return;
        App.confirm(App.t('Delete the backup {}?', d.getAttribute('data-del')), 'Delete', true).then(function (ok) {
          if (ok) App.api('DELETE', '/system/full-backups/' + encodeURIComponent(d.getAttribute('data-del'))).then(poll).catch(App.fail);
        });
      };
      var newest = f.items[0] || null;
      App.sysHead(box, { installed: newest ? App.t('Full: {}', App.date(newest.created)) : App.t('No full backup yet'), newest: s.backups.length ? App.t('{} database backups', s.backups.length) : '', state: j ? chip(App.t('Backing up…'), 'info') : last && last.state === 'failed' ? chip('Failed', 'red') : newest ? chip('Done', 'ok') : chip(App.t('Not made yet')), pct: j ? (j.pct || 0) : null,
        actions: [{ proxy: '#full-bk', label: 'Full backup', icon: 'download', red: !newest }] });
      clearTimeout(btimer);
      if (j) btimer = setTimeout(poll, 1000);
      function poll() { return App.api('GET', '/system/full-backup').then(function (x) { if (!document.body.contains(box)) return; s.full = Object.assign({}, s.full, x); backups(s); if (x.job && x.job.finished && x.job.state === 'done' && j) App.toast(App.t('The full backup is ready ({})', size(x.job.size))); }); }
    }
    // the database: its migrations (pending ones can be run) and their history
    function database(s) {
      var box = $('#db-card', c); if (!box) return;
      box.innerHTML = '<div class="row"><h2 style="margin:0">' + esc(App.t('Database')) + '</h2>' + (s.pending.length ? chip(App.t('{} migration(s) waiting', s.pending.length), 'warn') : chip('Database is up to date', 'ok')) + '</div>' +
        '<p class="muted small">On start the CMS backs up the database and migrates the site (schema and content) to the new version. Your <span class="mono">data/</span>, <span class="mono">.env</span>, <span class="mono">themes/</span> and <span class="mono">modules/</span> folders are yours and are kept.</p>' +
        (s.pending.length ? '<p class="unsaved-note">Pending: ' + s.pending.map(function (p) { return esc(p.id + ' (' + p.version + ')'); }).join(', ') + '</p><div class="row"><button class="btn btn-red" id="mig">Run ' + s.pending.length + ' migration(s)</button></div>' : '') +
        '<h3 class="sys-sub">Migration history</h3><div class="sys-scroll"><table class="table"><thead><tr><th>Migration</th><th>Version</th><th>Applied</th></tr></thead><tbody>' + s.history.slice().reverse().map(function (h) { return '<tr><td><span class="mono small">' + esc(h.id) + '</span><div class="small muted">' + esc(h.description) + '</div></td><td>' + esc(h.version) + '</td><td class="small">' + esc(App.date(h.applied_at)) + '</td></tr>'; }).join('') + '</tbody></table></div>';
      App.sysHead(box, { installed: s.siteVersion, newest: s.codeVersion, note: App.t('site created with {}', s.createdWith || '–'), state: s.pending.length ? chip(App.t('{} migration(s) waiting', s.pending.length), 'warn') : chip('Database is up to date', 'ok'),
        actions: s.pending.length ? [{ proxy: '#mig', label: 'Run migrations', red: true }] : [] });
      var mig = $('#mig', box); if (mig) mig.addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('POST', '/system/migrate').then(function (r) { App.toast(r.applied.length + ' migration(s) applied'); load(); }).catch(App.fail)); });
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
  var loc = function () { return window.HemwebLang && HemwebLang.get() === 'nl' ? 'nl-NL' : 'en-GB'; };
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
  // tip(d): the tooltip's text for a day (default: visitors and page views); label: what the bars count; fmt: the axis numbers
  function chart(box, series, key, height, tip, label, fmt) {
    var fmtAxis = fmt || function (v) { return nf.format(v); };
    var W = box.clientWidth || 800, H = height || 260, padL = 40, padB = 26, padT = 10, n = series.length;
    var max = Math.max.apply(null, series.map(function (d) { return d[key]; })) || 1;
    var step = Math.pow(10, Math.floor(Math.log10(max))), nice = Math.ceil(max / step) * step; if (nice / step > 5) step *= 2; if (nice < 4) { nice = 4; step = 1; }
    var ticks = []; for (var t = 0; t <= nice; t += step) ticks.push(t);
    var y = function (v) { return padT + (H - padT - padB) * (1 - v / nice); };
    var bw = (W - padL) / n, barW = Math.max(2, Math.min(28, bw - 2));
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(label || (key === 'visitors' ? 'Visitors' : 'Page views')) + ' per day">';
    ticks.forEach(function (tk) { svg += '<line class="grid-line" x1="' + padL + '" x2="' + W + '" y1="' + y(tk) + '" y2="' + y(tk) + '"/><text class="axis-label" x="' + (padL - 8) + '" y="' + (y(tk) + 4) + '" text-anchor="end">' + fmtAxis(tk) + '</text>'; });
    var every = Math.ceil(n / 8);
    series.forEach(function (d, i) {
      var x = padL + i * bw + (bw - barW) / 2, top = y(d[key]), h = Math.max(0, H - padB - top), r = Math.min(4, barW / 2, h);
      svg += '<rect class="hit" data-i="' + i + '" x="' + (padL + i * bw) + '" y="' + padT + '" width="' + bw + '" height="' + (H - padT - padB) + '"/>';
      svg += h > 0 ? '<path class="bar" data-b="' + i + '" d="M' + x + ',' + (H - padB) + 'V' + (top + r) + 'Q' + x + ',' + top + ' ' + (x + r) + ',' + top + 'H' + (x + barW - r) + 'Q' + (x + barW) + ',' + top + ' ' + (x + barW) + ',' + (top + r) + 'V' + (H - padB) + 'Z"/>' : '<path class="bar" data-b="' + i + '" d=""/>';
      if (i % every === 0) svg += '<text class="axis-label" x="' + (padL + i * bw + bw / 2) + '" y="' + (H - 8) + '" text-anchor="middle">' + new Date(d.day).toLocaleDateString(loc(), { day: 'numeric', month: 'short' }) + '</text>';
    });
    svg += '</svg><div class="chart-tip" hidden></div>';
    box.innerHTML = svg;
    var tipEl = $('.chart-tip', box), tipText = tip || function (d) { return nf.format(d.visitors) + ' visitors · ' + nf.format(d.views) + ' page views'; };
    box.onmousemove = function (e) {
      var h = e.target.closest('.hit');
      $$('.bar.on', box).forEach(function (b) { b.classList.remove('on'); });
      if (!h) { tipEl.hidden = true; return; }
      var i = +h.getAttribute('data-i'), d = series[i], b = $('[data-b="' + i + '"]', box); if (b) b.classList.add('on');
      var r = box.getBoundingClientRect(), hr = h.getBoundingClientRect();
      tipEl.innerHTML = '<b>' + new Date(d.day).toLocaleDateString(loc(), { weekday: 'short', day: 'numeric', month: 'long' }) + '</b>' + tipText(d);
      tipEl.style.left = (hr.left - r.left + hr.width / 2) + 'px'; tipEl.style.top = (y(d[key]) / H * r.height) + 'px'; tipEl.hidden = false;
    };
    box.onmouseleave = function () { tipEl.hidden = true; $$('.bar.on', box).forEach(function (b) { b.classList.remove('on'); }); };
  }

  // The world map: a dot per place visitors are (from their browser's time zone, see modules/analytics/geo.js), its
  // size by the number of visitors, on Natural Earth's land outlines (worldmap.json, loaded once)
  var world = null;
  function worldMap() { return world || (world = fetch('/admin/assets/worldmap.json').then(function (r) { return r.json(); }).catch(function () { world = null; return null; })); }
  var regionName = function (cc) { try { return new Intl.DisplayNames([loc()], { type: 'region' }).of(cc); } catch (e) { return cc; } };
  function map(box, places) {
    if (!box) return;
    worldMap().then(function (w) {
      if (!box.isConnected) return;
      if (!w) { box.innerHTML = '<p class="muted small">The map could not be loaded.</p>'; return; }
      var max = Math.max.apply(null, places.map(function (p) { return p.visitors; }).concat([1]));
      var X = function (lon) { return (lon + 180) * w.scale; }, Y = function (lat) { return (w.top - lat) * w.scale; };
      var dots = places.slice().sort(function (a, b) { return b.visitors - a.visitors; }).map(function (p, i) {
        var r = 3 + Math.sqrt(p.visitors / max) * 14;
        return '<circle class="wm-dot" data-i="' + i + '" cx="' + X(p.lon).toFixed(1) + '" cy="' + Y(p.lat).toFixed(1) + '" r="' + r.toFixed(1) + '"><title>' + esc(p.tz.replace(/_/g, ' ').split('/').pop() + ' (' + regionName(p.country) + '): ' + nf.format(p.visitors) + ' visitors') + '</title></circle>';
      }).join('');
      box.innerHTML = '<svg class="world-map" viewBox="0 0 ' + w.w + ' ' + w.h + '" role="img" aria-label="Where visitors are"><path class="wm-land" d="' + w.d + '"/>' + dots + '</svg>' +
        (places.length ? '' : '<p class="muted small wm-empty">No visitors with a known place yet. New visits appear here.</p>');
    });
  }
  function countries(rows) { return meter(rows, function (cc) { return esc(regionName(cc)); }); }

  // also used by the dashboard
  App.stats = { nf: nf, delta: delta, meter: meter, chart: chart, map: map, countries: countries };

  V.analytics = { title: 'Analytics', render: function (c, tab) {
    var days = 30, key = 'visitors', data;
    var canCfg = App.can('analytics.settings');
    App.setTitle('Analytics', '<span class="live-pill" id="live"><span class="dot"></span><span>– online</span></span>' + (canCfg ? '<a class="btn" href="#/analytics/settings">' + I('sliders') + 'Settings</a>' : ''));
    if (tab === 'settings' && canCfg) return settings(c);
    function setLive(l) { var el = $('#live'); if (el) el.lastChild.textContent = nf.format(l.count) + ' online now'; var lp = $('#live-pages'); if (lp) lp.innerHTML = l.pages.length ? meter(l.pages.map(function (p) { return { label: p.path, visitors: p.visitors }; })) : '<p class="muted small">Nobody on the site right now.</p>'; }
    function draw() {
      var t = data.totals, p = data.previous;
      c.innerHTML = '<div class="row" style="margin-bottom:1rem"><div class="seg light" id="range">' + [[1, 'Today'], [7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '12 months']].map(function (r) { return '<button class="' + (r[0] === days ? 'on' : '') + '" data-d="' + r[0] + '">' + r[1] + '</button>'; }).join('') + '</div><span class="muted small right">Cookieless · no personal data stored · signed-in editors are not counted</span></div>' +
        '<div class="grid"><div class="card wedge stat"><b>' + nf.format(t.visitors) + delta(t.visitors, p.visitors) + '</b><span>visitors</span></div><div class="card wedge stat"><b>' + nf.format(t.views) + delta(t.views, p.views) + '</b><span>page views</span></div>' +
        '<div class="card wedge stat"><b>' + (t.visitors ? (t.views / t.visitors).toFixed(1) : '0') + '</b><span>pages per visit</span></div><div class="card wedge stat"><b>' + data.bounce_rate + '%</b><span>left after one page</span></div></div>' +
        '<div class="card" style="margin-top:1rem"><div class="row"><h2 style="margin:0" id="chart-title">' + (key === 'visitors' ? 'Visitors' : 'Page views') + ' per day</h2><div class="seg light right" id="metric"><button class="' + (key === 'visitors' ? 'on' : '') + '" data-k="visitors">Visitors</button><button class="' + (key === 'views' ? 'on' : '') + '" data-k="views">Page views</button></div><button class="btn btn-sm btn-ghost" id="as-table">Table</button></div><div class="chart-wrap" id="chart" style="margin-top:.75rem"></div></div>' +
        '<div class="card" style="margin-top:1rem"><div class="row"><h2 style="margin:0">Where visitors are</h2><span class="muted small right">From the time zone of the visitor’s browser, never the IP address</span></div><div class="map-grid"><div class="map-wrap" id="world"></div><div><h3>Countries</h3>' + countries(data.countries || []) + '</div></div></div>' +
        '<div class="grid-2" style="margin-top:1rem"><div class="card"><h3>Top pages</h3>' + meter(data.pages, function (l) { return '<a href="' + esc(l) + '" target="_blank" rel="noopener">' + esc(l) + '</a>'; }) + '</div><div class="card"><h3>Right now</h3><div id="live-pages"></div></div>' +
        '<div class="card"><h3>Referrers</h3>' + meter(data.referrers) + (data.sources.length ? '<h3 style="margin-top:1rem">Campaigns (utm_source)</h3>' + meter(data.sources) : '') + '</div><div class="card"><h3>Devices</h3>' + meter(data.devices) + '<h3 style="margin-top:1rem">Browsers</h3>' + meter(data.browsers) + '</div>' +
        '<div class="card"><h3>Operating systems</h3>' + meter(data.os) + '</div><div class="card"><h3>Languages</h3>' + meter(data.languages, function (l) { try { return esc(new Intl.DisplayNames(['en'], { type: 'language' }).of(l)); } catch (e) { return esc(l); } }) + '</div></div>';
      chart($('#chart', c), data.series, key);
      map($('#world', c), data.places || []);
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
    // a theme with one look of its own and an editor (such as a site's own theme): the editor is the themes screen
    return App.api('GET', '/themes').then(function (r) { data = r; if (r.editor && r.presets.length < 2) { location.replace('#/theme-editor'); return; } draw(); });
  } };
})();

// =========================== Security ===========================
(function () {
  'use strict';
  var App = window.App, $ = App.$, esc = App.esc, V = App.views, I = App.icon;
  var chip = function (t, k) { return '<span class="chip ' + (k || '') + '">' + esc(t) + '</span>'; };
  var SEV = { critical: 'red', high: 'red', moderate: 'warn', low: 'info', info: '' };
  var MARK = { ok: ['ok', 'OK'], warn: ['warn', 'Attention'], fail: ['red', 'Action needed'] };
  V.security = { title: 'Security', render: function (c) {
    var days = 30, data, poll = null;
    App.onLeave(function () { clearTimeout(poll); });
    function load() { return App.api('GET', '/security/report?days=' + days).then(function (r) { data = r; draw(); if (r.running) { clearTimeout(poll); poll = setTimeout(load, 3000); } }); }
    function pkgs() {
      var a = data.packages;
      if (!a) return '<p class="muted">The packages have not been checked yet. ' + (data.running ? 'The check is running…' : 'Click “Check packages now”.') + '</p>';
      return '<p class="muted small">Last check: ' + esc(App.date(a.checked_at)) + ' · ' + esc(a.by === 'schedule' ? 'automatic (daily)' : 'by ' + a.by) + '</p>' + a.scopes.map(function (s) {
        var head = '<div class="row" style="margin:.9rem 0 .4rem"><b translate="no">' + esc(s.name) + '</b>' + (s.status === 'ok' ? chip('No known vulnerabilities', 'ok') : s.status === 'error' ? chip('Not checked', 'warn') : chip(s.total + ' vulnerable', 'red')) + '</div>';
        if (s.status === 'error') return head + '<p class="small muted">' + esc(s.error) + '</p>';
        if (!s.items || !s.items.length) return head;
        return head + '<table class="table"><thead><tr><th>Package</th><th>Severity</th><th>Problem</th><th>Solution</th></tr></thead><tbody>' + s.items.map(function (i) {
          return '<tr><td class="mono small" translate="no">' + esc(i.package) + (i.range ? '<div class="muted">' + esc(i.range) + '</div>' : '') + '</td><td>' + chip(i.severity, SEV[i.severity]) + '</td><td class="small">' + (i.url ? '<a href="' + esc(i.url) + '" target="_blank" rel="noopener" translate="no">' + esc(i.title) + '</a>' : '<span translate="no">' + esc(i.title) + '</span>') + '</td><td class="small">' + esc(i.fix) + '</td></tr>';
        }).join('') + '</tbody></table>';
      }).join('');
    }
    function draw() {
      var r = data, a = r.packages, m = MARK[r.status];
      App.setTitle('Security', '<button class="btn" id="sec-audit"' + (r.running ? ' disabled' : '') + '>' + I('refresh') + (r.running ? 'Checking…' : 'Check packages now') + '</button><a class="btn" href="/admin/api/security/report.json?days=' + days + '">' + I('download') + 'Download report</a><button class="btn" id="sec-print">Print</button>');
      var failed = (r.events.find(function (e) { return e.event === 'login_failed'; }) || { count: 0 }).count;
      c.innerHTML = '<div class="sec-report">' +
        '<div class="grid"><div class="card wedge stat"><b>' + chip(m[1], m[0]) + '</b><span>overall</span></div>' +
        '<div class="card wedge stat"><b>' + (a ? a.total : '–') + '</b><span><span>vulnerable packages</span>' + (a && a.total ? ' · ' + ['critical', 'high', 'moderate', 'low'].filter(function (s) { return a.counts[s]; }).map(function (s) { return '<span>' + a.counts[s] + ' ' + s + '</span>'; }).join(', ') : '') + '</span></div>' +
        '<div class="card wedge stat"><b>' + failed + '</b><span>failed sign-ins · ' + days + ' days</span></div>' +
        '<div class="card wedge stat"><b>' + esc(r.version) + '</b><span>CMS version</span></div></div>' +
        '<div class="grid-2" style="margin-top:1rem"><div class="card"><h2>Checks</h2><div class="sec-checks">' + r.checks.map(function (k) {
          return '<div class="sec-check ' + k.status + '"><span class="sec-icon">' + (k.status === 'ok' ? I('check') : '!') + '</span><div><b>' + esc(k.label) + '</b><div class="small muted">' + esc(k.detail) + '</div></div></div>';
        }).join('') + '</div></div>' +
        '<div class="card"><div class="row"><h2 style="margin:0">Security log</h2><div class="seg light right" id="sec-days">' + [[7, '7 days'], [30, '30 days'], [90, '90 days']].map(function (x) { return '<button class="' + (x[0] === days ? 'on' : '') + '" data-d="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
          (r.events.length ? '<table class="table" style="margin-top:.6rem"><tbody>' + r.events.map(function (e) { return '<tr><td>' + esc(e.label) + '</td><td class="right-num">' + (e.warn && e.count ? chip(String(e.count), 'warn') : e.count) + '</td></tr>'; }).join('') + '</tbody></table>' : '<p class="muted">Nothing logged in this period.</p>') +
          (r.failed_ips.length ? '<h3 style="margin-top:1rem">Most failed sign-ins per IP address</h3><table class="table"><tbody>' + r.failed_ips.map(function (x) { return '<tr><td class="mono small" translate="no">' + esc(x.ip) + '</td><td>' + x.n + '</td><td class="small muted">' + esc(App.date(x.last)) + '</td></tr>'; }).join('') + '</tbody></table>' : '') + '</div></div>' +
        '<div class="card" style="margin-top:1rem"><h2>Package vulnerabilities</h2><p class="small muted">The Node.js packages of the CMS and of custom modules are checked every day against the npm advisory database (npm audit). New vulnerabilities appear as a notification.</p>' + pkgs() + '</div>' +
        '<div class="card" style="margin-top:1rem"><h2>Recent security events</h2>' + (r.recent.length ? '<table class="table"><thead><tr><th>When</th><th>Event</th><th>Account</th><th>IP address</th></tr></thead><tbody>' + r.recent.map(function (e) { return '<tr><td class="small">' + esc(App.date(e.created_at)) + '</td><td>' + esc(e.label) + '</td><td class="small" translate="no">' + esc(e.email || '–') + '</td><td class="mono small" translate="no">' + esc(e.ip || '–') + '</td></tr>'; }).join('') + '</tbody></table>' : '<p class="muted">No security events yet.</p>') + '</div>' +
        (App.can('system.update') ? '<div class="card no-print" style="margin-top:1rem" id="sec-maint"><h2>Maintenance</h2><p class="muted small">Loading…</p></div>' : '') +
        '<div class="card no-print" style="margin-top:1rem"><h2>Weekly report</h2><label class="check"><input type="checkbox" id="sec-weekly"' + (r.settings.weekly_email ? ' checked' : '') + '><span>Email this report every week to everyone who may see it</span></label><div class="row" style="margin-top:.8rem"><button class="btn btn-sm" id="sec-send">' + I('send') + 'Send the report now</button></div></div>' +
        '<p class="muted small">Report made ' + esc(App.date(r.generated_at)) + '.</p></div>';
      $('#sec-audit').addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('POST', '/security/audit').then(function () { App.toast('Checking the packages. This takes a minute.', 'info'); return load(); }).catch(App.fail)); });
      $('#sec-print').addEventListener('click', function () { window.print(); });
      $('#sec-days', c).addEventListener('click', function (e) { var b = e.target.closest('[data-d]'); if (b) { days = +b.getAttribute('data-d'); load(); } });
      $('#sec-weekly', c).addEventListener('change', function (e) { App.api('PUT', '/security/settings', { weekly_email: e.target.checked }).then(function () { App.toast('Saved'); }).catch(App.fail); });
      $('#sec-send', c).addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('POST', '/security/weekly-test').then(function (x) { App.toast('Report sent to ' + x.sent + ' recipient(s)'); }).catch(App.fail)); });
      if ($('#sec-maint', c)) maint();
    }

    // ---------- maintenance: fix vulnerabilities, update npm and Node.js, rebuild, restart ----------
    var mtimer = null, polling = false;
    App.onLeave(function () { clearTimeout(mtimer); });
    var KIND = { fix: 'Fixing vulnerabilities', rebuild: 'Rebuilding', npm: 'Updating npm', node: 'Updating Node.js' };
    function maint() {
      return App.api('GET', '/security/maintenance').then(function (m) {
        var box = $('#sec-maint', c); if (!box) return;
        var j = m.job && !m.job.finished ? m.job : null, last = m.job || m.last;
        // (Node.js and npm are updated under System: App.runtimeCard)
        box.innerHTML = '<h2>Maintenance</h2><p class="muted small">Update the packages until no known vulnerabilities are left, rebuild and restart the server. Package files are backed up first; if the updated packages do not work, the previous ones are put back. Node.js and npm are updated under <a href="#/system">System</a>.</p>' +
          '<div class="maint-vers"><div class="maint-ver"><span>Restart</span><b>' + esc(m.service || 'starts a new copy itself') + '</b></div></div>' +
          (m.packaged ? '<p class="unsaved-note">' + esc(App.t(m.packaged_how || '')) + '</p>' : '') +
          '<div class="maint-actions"><div class="maint-fix"><button class="btn btn-red" data-m="fix"' + (j || m.packaged ? ' disabled' : '') + '>' + I('shield') + 'Fix vulnerabilities</button>' +
            '<label class="check small"><input type="checkbox" id="m-major"><span>Also allow major updates (newer versions may work differently)</span></label>' +
            '<label class="check small"><input type="checkbox" id="m-restart" checked><span>Restart the server when the CMS packages changed</span></label></div>' +
          '<div class="row"><button class="btn" data-m="rebuild"' + (j || m.packaged ? ' disabled' : '') + '>' + I('refresh') + 'Rebuild and restart</button><button class="btn btn-dark" data-m="restart"' + (j ? ' disabled' : '') + '>Restart server</button></div></div>' +
          (last ? '<div class="maint-job"><div class="row"><b>' + esc(KIND[last.kind] || last.kind) + '</b>' + (last.finished ? chip(last.state === 'done' ? 'Done' : last.state === 'warn' ? 'Partly done' : 'Failed', last.state === 'done' ? 'ok' : last.state === 'warn' ? 'warn' : 'red') : chip('Running…', 'info')) + '<span class="small muted">' + esc(last.step || '') + '</span><span class="small muted right">' + esc(App.date(last.started)) + ' · ' + esc(last.by || '') + '</span></div>' +
            (last.error ? '<p class="unsaved-note">' + esc(last.error) + '</p>' : '') +
            (last.result && last.result.scopes ? '<table class="table"><tbody>' + last.result.scopes.map(function (x) { return '<tr><td translate="no">' + esc(x.name) + '</td><td>' + chip({ ok: 'No vulnerabilities', fixed: 'Fixed', partly: 'Partly fixed', restored: 'Previous version back', error: 'Not checked', rebuilt: 'Rebuilt' }[x.status] || x.status, { ok: 'ok', fixed: 'ok', rebuilt: 'ok', partly: 'warn' }[x.status] || 'red') + '</td><td class="small">' + (x.before !== undefined ? esc(x.before + ' → ' + x.after) : '') + (x.remaining && x.remaining.length ? '<div class="muted" translate="no">' + esc(x.remaining.join(', ')) + '</div>' : '') + (x.error ? '<div class="muted">' + esc(x.error) + '</div>' : '') + '</td></tr>'; }).join('') + '</tbody></table>' : '') +
            (last.result && last.result.restart_needed && !last.restart ? '<p class="small">The CMS packages changed: restart the server to use them.</p>' : '') +
            '<details' + (j ? ' open' : '') + '><summary class="small">Log</summary><pre class="maint-log" translate="no">' + esc(last.log || '') + '</pre></details></div>' : '');
        var pre = $('.maint-log', box); if (pre) pre.scrollTop = pre.scrollHeight;
        box.onclick = function (e) {
          var b = e.target.closest('[data-m]'); if (!b || b.disabled) return;
          var k = b.getAttribute('data-m');
          var ask = { fix: 'Update the packages of the CMS and of custom modules until no known vulnerabilities are left?', npm: 'Install the newest npm on the server?', node: 'Install the newest Node.js LTS? The site is offline for a few minutes: the service stops, Node.js is installed, the packages are rebuilt and the service starts again.', rebuild: 'Rebuild the packages and custom modules and restart the server? The site is offline for a moment.', restart: 'Restart the server? The site is offline for a moment; open pages reconnect by themselves.' }[k];
          App.confirm(ask, { fix: 'Fix vulnerabilities', npm: 'Update npm', node: 'Update Node.js', rebuild: 'Rebuild and restart', restart: 'Restart' }[k], k !== 'fix').then(function (ok) {
            if (!ok) return;
            var body = k === 'fix' ? { major: $('#m-major', box).checked, restart: $('#m-restart', box).checked } : {};
            App.api('POST', '/security/maintenance/' + k, body).then(function (r) { if (k === 'restart') return waitForRestart(); maint(); }).catch(App.fail);
          });
        };
        clearTimeout(mtimer);
        if (polling && !j && !(m.job && m.job.restart)) { polling = false; load(); return; }   // done: show the new state
        polling = !!j;
        if (j) mtimer = setTimeout(maint, 1500);
        else if (m.job && m.job.restart) waitForRestart();
      }).catch(function () { if (polling) return waitForRestart(); var box = $('#sec-maint', c); if (box) box.innerHTML = '<h2>Maintenance</h2><p class="muted">Not available.</p>'; });
    }
    // the server stops and starts again: wait until it answers, then load the CMS again
    function waitForRestart() { clearTimeout(mtimer); App.waitForRestart(); }
    return load();
  } };
})();

// =========================== Tests ===========================
(function () {
  'use strict';
  var App = window.App, $ = App.$, $$ = App.$$, esc = App.esc, V = App.views, I = App.icon;
  var chip = function (t, k) { return '<span class="chip ' + (k || '') + '">' + esc(t) + '</span>'; };
  var ST = { pass: ['ok', 'Passed'], warn: ['warn', 'Passed with warnings'], fail: ['red', 'Failed'], running: ['info', 'Running…'], skip: ['', 'Skipped'] };
  var stChip = function (s) { var x = ST[s] || ['', s]; return chip(x[1], x[0]); };
  var dur = function (ms) { return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s'; };
  function sumText(r) {
    var s = r.summary || {};
    if (s.interrupted) return App.t('Interrupted (the CMS restarted)');
    if (r.suite === 'crawler') return s.pages === undefined ? '' : App.t('{} pages · {} files · {} errors · {} warnings', s.pages, s.files, s.errors, s.warnings);
    return s.total === undefined ? '' : App.t('{} of {} passed', s.passed, s.total) + (s.failed ? ' · ' + App.t('{} failed', s.failed) : '') + (s.warnings ? ' · ' + App.t('{} warnings', s.warnings) : '');
  }
  function progText(p) {
    if (!p) return 'Running…';
    if (p.step) return p.step === 'pages' ? p.done + ' pages checked' : p.step === 'files' ? 'Files: ' + p.done + ' / ' + p.total : 'Links to other sites: ' + p.done + ' / ' + p.total;
    if (p.files) return App.t('{} tests done · file {} of {}', p.done, p.file || 1, p.files);
    return p.total ? p.done + ' / ' + p.total + ' tests' : 'Running…';
  }

  // a progress bar: pct 0…1, or null when how far is not known (a moving bar)
  // key: the same bar drawn again (screens redraw while they poll) grows smoothly from where it was
  var barsAt = {};
  App.bar = function (pct, label, note, key) {
    var ind = pct === null || pct === undefined, v = ind ? 0 : Math.round(Math.max(0, Math.min(1, pct)) * 100);
    var from = !ind && key && barsAt[key] !== undefined && barsAt[key] <= v ? barsAt[key] : v;
    if (key && !ind) barsAt[key] = v;
    if (from !== v) setTimeout(function () { $$('.pbar > span[data-w]').forEach(function (el) { el.style.width = el.getAttribute('data-w') + '%'; el.removeAttribute('data-w'); }); }, 30);
    return '<div class="pbar-wrap"><div class="pbar-text"><span>' + esc(label || '') + '</span>' + (ind ? '' : '<b>' + v + '%</b>') + '</div>' +
      '<div class="pbar' + (ind ? ' ind' : '') + '" role="progressbar" aria-valuemin="0" aria-valuemax="100"' + (ind ? '' : ' aria-valuenow="' + v + '"') + ' aria-label="' + esc(label || '') + '"><span style="width:' + (ind ? 35 : from) + '%"' + (from !== v ? ' data-w="' + v + '"' : '') + '></span></div>' +
      (note ? '<div class="small muted pbar-note">' + esc(note) + '</div>' : '') + '</div>';
  };

  V.tests = { title: 'Tests', render: function (c, id) {
    // one panel for the health of the site: the tests, and the packages and security (V.security) as a second tab
    var tabs = function (on) {
      if (!App.can('security.view')) return '';
      return '<div class="tabs" id="t-tabs"><button data-tab="#/tests" class="' + (on === 'tests' ? 'on' : '') + '">' + esc(App.t('Tests')) + '</button><button data-tab="#/tests/security" class="' + (on === 'security' ? 'on' : '') + '">' + esc(App.t('Packages and security')) + '</button></div>';
    };
    var tabClicks = function () { var t = $('#t-tabs', c); if (t) t.addEventListener('click', function (e) { var b = e.target.closest('[data-tab]'); if (b) App.go(b.getAttribute('data-tab')); }); };
    if (id === 'security') {
      c.innerHTML = tabs('security') + '<div id="t-sec"></div>';
      tabClicks();
      return V.security.render($('#t-sec', c));
    }
    if (typeof id !== 'string' || !/^\d+$/.test(id)) id = null;
    var timer = null;
    App.onLeave(function () { clearTimeout(timer); App.onEvent = null; });
    App.onEvent = function (ev) { if (ev === 'tests:done') { if (id) detail(); else list(); } };
    if (id) return detail();
    return list();

    // one row of the overview: the test, its result, what it found (or how far it is), when, and its results
    function testRow(o) {
      return '<div class="suite-row' + (o.running ? ' is-running' : '') + '" role="row">' +
        '<div class="tr-name" role="cell"><b>' + esc(o.name) + '</b><span class="small muted" title="' + esc(o.description) + '">' + esc(o.description) + '</span></div>' +
        '<div class="tr-status" role="cell">' + o.chip + '</div>' +
        '<div class="tr-sum" role="cell">' + (o.bar || (o.summary ? '<span class="small">' + esc(o.summary) + '</span>' : '<span class="small muted">–</span>')) + '</div>' +
        '<div class="tr-when small muted" role="cell">' + esc(o.when || '') + '</div>' +
        '<div class="tr-act" role="cell">' + (o.href ? '<a class="btn btn-sm" href="' + esc(o.href) + '">Results</a>' : '') + '</div></div>';
    }
    // the packages of the CMS and its modules (the security module's check) as one more row
    function pkgRow(sec) {
      if (!sec) return '';
      var a = sec.packages, total = a ? a.scopes.reduce(function (n, x) { return n + (x.total || 0); }, 0) : 0, errs = a ? a.scopes.filter(function (x) { return x.status === 'error'; }).length : 0;
      return testRow({
        name: App.t('Package vulnerabilities'), description: App.t('Known security problems in the packages of the CMS, the website and its modules (npm audit), checked every day.'),
        running: sec.running, chip: sec.running ? stChip('running') : !a ? chip('Not run yet') : total ? stChip('fail') : errs ? stChip('warn') : stChip('pass'),
        bar: sec.running ? App.bar(null, App.t('Checking the packages…')) : '',
        summary: a ? App.t('{} vulnerable package(s)', total) + (errs ? ' · ' + App.t('{} not checked', errs) : '') : '',
        when: a ? App.date(a.checked_at) : '', href: '#/tests/security',
      });
    }
    function list() {
      var canSec = App.can('security.view');
      return Promise.all([App.api('GET', '/tests'), canSec ? App.api('GET', '/security/report?days=1').catch(function () { return null; }) : null]).then(function (rr) {
        var r = rr[0], sec = rr[1];
        // the complete report: every suite's newest results, the packages and security, the history (HTML, prints to PDF)
        var rep = '/admin/api/tests/report?lang=' + encodeURIComponent(window.HemwebLang.get());
        var busy = !!(r.running || r.all), at = r.all ? r.all.index : -1;
        // one button: the full suite (every suite after the other, and the packages), on the server: leaving this page does not stop it
        App.setTitle('Tests', '<a class="btn" href="' + esc(rep) + '" download title="' + esc(App.t('Every result of every test suite, the packages and security, and the history: one file that prints to PDF')) + '">' + I('download') + 'Download report</a><a class="btn btn-sm" href="' + esc(rep + '&format=json') + '" download title="' + esc(App.t('The same report as data (JSON)')) + '">JSON</a><button class="btn btn-red" id="t-all"' + (busy ? ' disabled' : '') + '>' + I('check') + (busy ? 'Tests are running…' : 'Run the full test suite') + '</button>');
        var top = r.all ? '<div class="card tests-progress">' + App.bar(r.all.pct, App.t('Full test suite: {} of {} · {}', at + 1, r.all.suites.length, App.t(r.all.names[at] || '')), App.t('Started by {} · {}', r.all.by === 'schedule' ? App.t('Nightly') : r.all.by, App.date(r.all.started_at)), 'tests-all') + '</div>'
          : '';
        c.innerHTML = tabs('tests') + top + '<p class="muted">Check that the site and the CMS work: the building blocks of the CMS, the site and the CMS used for real, and every page and link of the website. Tests that need content make their own and remove it again; nothing is mailed or paid.</p>' +
          // the overview: one row per test suite (and the packages), in columns
          '<div class="card suite-rows" role="table" aria-label="' + esc(App.t('Tests')) + '"><div class="suite-row suite-head" role="row"><div role="columnheader">' + esc(App.t('Test')) + '</div><div role="columnheader">' + esc(App.t('Result')) + '</div><div role="columnheader">' + esc(App.t('Summary')) + '</div><div role="columnheader">' + esc(App.t('Last run')) + '</div><div role="columnheader"></div></div>' +
          r.suites.map(function (s) {
            var run = r.running && r.running.suite === s.id, waits = r.all && r.all.suites.indexOf(s.id) > at;
            return testRow({
              name: s.name, description: s.description, running: run,
              chip: run ? stChip('running') : waits ? chip('Waiting', 'info') : s.last ? stChip(s.last.status) : chip('Not run yet'),
              bar: run ? App.bar(r.running.pct, progText(r.running.progress), '', 'tests-' + s.id) : '',
              summary: s.last && !run ? sumText(s.last) : '',
              when: s.last && !run ? App.date(s.last.started_at) + ' · ' + dur(s.last.ms || 0) : '',
              href: s.last && !run ? '#/tests/' + s.last.id : '',
            });
          }).join('') + pkgRow(sec) + '</div>' +
          '<div class="grid-2" style="margin-top:1rem"><div class="card"><h2>History</h2>' + (r.runs.length ? '<table class="table"><thead><tr><th>When</th><th>Test</th><th>Result</th><th>By</th></tr></thead><tbody>' + r.runs.map(function (x) {
            return '<tr><td class="small"><a href="#/tests/' + x.id + '">' + esc(App.date(x.started_at)) + '</a></td><td>' + esc((r.suites.find(function (s) { return s.id === x.suite; }) || {}).name || x.suite_name || x.suite) + '</td><td>' + stChip(x.status) + '<div class="small muted">' + esc(sumText(x)) + '</div></td><td class="small">' + esc(x.by === 'schedule' ? 'Nightly' : x.by) + '</td></tr>';
          }).join('') + '</tbody></table>' : '<p class="muted">No tests run yet.</p>') + '</div>' +
          '<div class="card"><h2>Automatic</h2><label class="check"><input type="checkbox" id="t-nightly"' + (r.settings.nightly ? ' checked' : '') + '><span>Run all tests every night (around 03:00) and notify me when something fails</span></label>' +
          '<label class="check" style="margin-top:.7rem"><input type="checkbox" id="t-ext"' + (r.settings.external ? ' checked' : '') + '><span>The crawler also checks links to other websites</span></label></div></div>';
        tabClicks();
        $('#t-all').addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('POST', '/tests/run-all', {}).then(function () { App.toast('The full test suite is running. You can leave this page; you get a notification when something fails.', 'info'); list(); }).catch(App.fail)); });
        var save = function () { App.api('PUT', '/tests/settings', { nightly: $('#t-nightly').checked, external: $('#t-ext').checked }).then(function () { App.toast('Saved'); }).catch(App.fail); };
        $('#t-nightly').addEventListener('change', save); $('#t-ext').addEventListener('change', save);
        clearTimeout(timer);
        if (busy || (sec && sec.running)) timer = setTimeout(list, 1500);
      });
    }

    function detail() {
      return App.api('GET', '/tests/runs/' + id).then(function (r) {
        var run = r.run, out = run.results || {}, name = run.suite_name || run.suite;
        App.setTitle(name, '<a class="btn" href="#/tests">' + I('back') + 'All tests</a>' + (run.status !== 'running' ? '<a class="btn" href="/admin/api/tests/runs/' + run.id + '/download">' + I('download') + 'Download</a><button class="btn btn-dark" id="t-again">' + I('refresh') + 'Run again</button>' : ''));
        var head = '<div class="row" style="margin-bottom:1rem">' + stChip(run.status) + '<span class="muted small">' + esc(App.date(run.started_at)) + ' · ' + esc(run.by === 'schedule' ? 'Nightly' : run.by) + (run.ms ? ' · ' + esc(dur(run.ms)) : '') + '</span></div>';
        if (run.status === 'running') { c.innerHTML = head + '<div class="card">' + App.bar(r.pct, progText(r.progress), '', 'tests-' + run.suite) + '</div>'; clearTimeout(timer); timer = setTimeout(detail, 1500); return; }
        if (out.error) { c.innerHTML = head + '<div class="card"><p class="unsaved-note">' + esc(out.error) + '</p></div>'; }
        else if (run.suite === 'crawler') crawler(head, out);
        else tests(head, out);
        var again = $('#t-again'); if (again) again.addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('POST', '/tests/run', { suite: run.suite }).then(function (x) { App.go('#/tests/' + x.id); }).catch(App.fail)); });
      });
    }
    function tests(head, out, only) {
      var all = out.results || [], s = out.summary || {};
      if (only === undefined) only = all.some(function (t) { return t.status === 'fail' || t.status === 'warn'; });
      var shown = all.filter(function (t) { return !only || t.status === 'fail' || t.status === 'warn'; });
      var groups = []; shown.forEach(function (t) { if (groups.indexOf(t.group) < 0) groups.push(t.group); });
      var counts = {}; all.forEach(function (t) { counts[t.group] = counts[t.group] || { n: 0, bad: 0 }; counts[t.group].n++; if (t.status === 'fail') counts[t.group].bad++; });
      c.innerHTML = head + '<div class="grid"><div class="card wedge stat"><b>' + (s.passed || 0) + '</b><span>passed</span></div><div class="card wedge stat"><b>' + (s.failed || 0) + '</b><span>failed</span></div><div class="card wedge stat"><b>' + (s.warnings || 0) + '</b><span>warnings</span></div><div class="card wedge stat"><b>' + (s.skipped || 0) + '</b><span>skipped</span></div></div>' +
        '<div class="row" style="margin-top:1rem"><span class="muted small">' + all.length + ' tests in ' + Object.keys(counts).length + ' groups</span><div class="seg light right" id="t-filter"><button class="' + (only ? 'on' : '') + '" data-f="1">Problems</button><button class="' + (only ? '' : 'on') + '" data-f="0">All tests</button></div></div>' +
        (!shown.length ? '<div class="card" style="margin-top:1rem"><p class="muted">No problems found.</p></div>' : '') +
        groups.map(function (g) {
          return '<div class="card" style="margin-top:1rem"><div class="row"><h2 style="margin:0">' + esc(g) + '</h2><span class="muted small">' + counts[g].n + ' tests</span></div><div class="test-list" style="margin-top:.6rem">' + shown.filter(function (t) { return t.group === g; }).map(function (t) {
            return '<div class="test-row ' + t.status + '"><span class="sec-icon">' + (t.status === 'pass' ? I('check') : t.status === 'skip' ? '–' : '!') + '</span><div class="grow"><b>' + esc(t.name) + '</b>' + (t.message ? '<div class="small ' + (t.status === 'fail' ? 'test-err' : 'muted') + '" translate="no">' + esc(t.message) + '</div>' : '') + '</div><span class="small muted">' + esc(dur(t.ms)) + '</span></div>';
          }).join('') + '</div></div>';
        }).join('');
      $('#t-filter', c).addEventListener('click', function (e) { var b = e.target.closest('[data-f]'); if (b) tests(head, out, b.getAttribute('data-f') === '1'); });
    }
    function crawler(head, out) {
      var s = out.summary || {}, only = true;
      var lvl = { error: ['red', 'Error'], warn: ['warn', 'Warning'], info: ['', 'Note'] };
      function rows() {
        var list = (out.pages || []).filter(function (p) { return !only || p.issues.some(function (i) { return i.level !== 'info'; }); });
        if (!list.length) return '<p class="muted">' + (only ? 'No problems found.' : 'No pages.') + '</p>';
        return '<table class="table crawl"><thead><tr><th>Page</th><th>Status</th><th>Time</th><th>Problems</th></tr></thead><tbody>' + list.map(function (p) {
          return '<tr><td><a href="' + esc(p.path) + '" target="_blank" rel="noopener" class="mono small" translate="no">' + esc(p.path) + '</a>' + (p.title ? '<div class="small muted" translate="no">' + esc(p.title) + '</div>' : '') + (p.redirect ? '<div class="small muted">→ <span translate="no">' + esc(p.redirect) + '</span></div>' : '') + '</td>' +
            '<td>' + chip(String(p.status || '–'), p.status >= 400 || !p.status ? 'red' : 'ok') + '</td><td class="small">' + (p.ms ? esc(dur(p.ms)) : '–') + '</td>' +
            '<td>' + (p.issues.length ? p.issues.filter(function (i) { return !only || i.level !== 'info'; }).map(function (i) { return '<div class="crawl-issue">' + chip(lvl[i.level][1], lvl[i.level][0]) + ' <span>' + esc(i.text) + '</span></div>'; }).join('') : '<span class="muted small">–</span>') + '</td></tr>';
        }).join('') + '</tbody></table>';
      }
      c.innerHTML = head + '<div class="grid"><div class="card wedge stat"><b>' + s.pages + '</b><span>pages</span></div><div class="card wedge stat"><b>' + s.errors + '</b><span>errors</span></div><div class="card wedge stat"><b>' + s.warnings + '</b><span>warnings</span></div><div class="card wedge stat"><b>' + esc(dur(s.average_ms || 0)) + '</b><span>average answer time</span></div></div>' +
        (s.truncated ? '<p class="unsaved-note" style="margin-top:1rem">The site has more pages than one run checks (400); the rest was skipped.</p>' : '') +
        '<div class="card" style="margin-top:1rem"><div class="row"><h2 style="margin:0">Pages</h2><span class="muted small">' + s.files + ' files' + (s.external ? ' · ' + s.external + ' links to other sites' : '') + '</span><div class="seg light right" id="c-filter"><button class="on" data-f="1">Problems</button><button data-f="0">All pages</button></div></div><div id="c-rows" style="margin-top:.6rem">' + rows() + '</div></div>';
      $('#c-filter', c).addEventListener('click', function (e) { var b = e.target.closest('[data-f]'); if (!b) return; only = b.getAttribute('data-f') === '1'; $$('#c-filter button', c).forEach(function (x) { x.classList.toggle('on', x === b); }); $('#c-rows', c).innerHTML = rows(); });
    }
  } };
})();

// =========================== CMS updates (System page) ===========================
(function () {
  'use strict';
  var App = window.App, $ = App.$, esc = App.esc, I = App.icon;
  var chip = function (t, k) { return '<span class="chip ' + (k || '') + '">' + esc(t) + '</span>'; };
  var timer = null;
  // the server stops and starts again: wait until it answers with a (new) version, then load the CMS again
  var waiting = false;
  App.waitForRestart = function (title) {
    if (waiting) return; waiting = true;
    var m = App.modal(title || 'Restarting the server', '<p>The CMS saves open documents, stops and starts again. This page reloads by itself when the server is back.</p>' + App.bar(null, App.t('Restarting')) + '<p class="muted small" id="rs-status">Waiting for the server…</p>', { foot: '' });
    var before = App.boot && App.boot.version, down = false, t0 = Date.now();
    (function poll() {
      fetch('/admin/api/version', { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(); return r.json(); }).then(function (v) {
        if (down || (v && v.version !== before) || Date.now() - t0 > 30000) { location.reload(); return; }
        setTimeout(poll, 1000);
      }).catch(function () { down = true; var st = $('#rs-status', m.el); if (st) st.textContent = App.t('The server is starting… ({} s)', Math.round((Date.now() - t0) / 1000)); setTimeout(poll, 1500); });
    })();
  };
  // ---- Node.js and npm (security/maintenance.js), on System: the versions, updating them, the progress and the log ----
  // ---- the System page as a table: App.sysRow (a row with its details below), App.sysHead (fills in the row) ----
  App.sysRow = function (id, name) {
    return '<div class="sys-item" data-sys="' + id + '" hidden>' +
      '<div class="sys-row" role="button" tabindex="0" aria-expanded="false" aria-controls="sb-' + id + '">' +
        '<span class="sys-name">' + I('down') + '<b>' + esc(App.t(name)) + '</b></span>' +
        '<span class="sys-c" data-c="installed" data-label="' + esc(App.t('Installed')) + '"></span><span class="sys-c" data-c="newest" data-label="' + esc(App.t('Newest')) + '"></span>' +
        '<span class="sys-c" data-c="state"></span><span class="sys-act" data-c="actions"></span></div>' +
      '<div class="sys-body" id="sb-' + id + '" hidden><div id="' + id + '"></div></div></div>';
  };
  var SYS_OPEN = 'hemweb.system.open';
  App.sysRows = function (c) {
    var open = []; try { open = JSON.parse(localStorage.getItem(SYS_OPEN) || '[]'); } catch (e) {}
    var set = function (item, on) {
      $('.sys-body', item).hidden = !on; $('.sys-row', item).setAttribute('aria-expanded', on ? 'true' : 'false');
      var id = item.getAttribute('data-sys'); open = open.filter(function (x) { return x !== id; }); if (on) open.push(id);
      try { localStorage.setItem(SYS_OPEN, JSON.stringify(open)); } catch (e) {}
    };
    Array.prototype.forEach.call(c.querySelectorAll('.sys-item'), function (item) {
      if (open.indexOf(item.getAttribute('data-sys')) >= 0) set(item, true);
      var row = $('.sys-row', item);
      row.addEventListener('click', function (e) {
        var b = e.target.closest('[data-proxy]');
        // a button in the row works like the same button in the details
        if (b) { e.stopPropagation(); var t = $(b.getAttribute('data-proxy'), item); if (t && !t.disabled) t.click(); return; }
        set(item, $('.sys-body', item).hidden);
      });
      row.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === row) { e.preventDefault(); row.click(); } });
    });
  };
  // d: { installed, newest, note, state (html), pct, actions: [{ proxy (a button in the details), label, icon, red }] }
  App.sysHead = function (box, d) {
    var item = box && box.closest('.sys-item'); if (!item) return;
    item.hidden = false;
    var cell = function (k) { return $('[data-c="' + k + '"]', item); };
    cell('installed').innerHTML = '<b translate="no">' + esc(d.installed || '–') + '</b>';
    cell('newest').innerHTML = (d.newest ? '<b translate="no">' + esc(d.newest) + '</b>' : '') + (d.note ? '<span class="small muted" translate="no">' + esc(d.note) + '</span>' : '');
    cell('state').innerHTML = (d.state || '') + (d.pct !== null && d.pct !== undefined ? '<span class="sys-bar"><i style="width:' + Math.round(Math.max(0.02, Math.min(1, d.pct)) * 100) + '%"></i></span>' : '');
    cell('actions').innerHTML = (d.actions || []).map(function (a) {
      var t = $(a.proxy, box);
      return t ? '<button class="btn btn-sm' + (a.red ? ' btn-red' : '') + '" data-proxy="' + esc(a.proxy) + '"' + (t.disabled ? ' disabled' : '') + ' title="' + esc(t.title || t.textContent.trim()) + '">' + (a.icon ? I(a.icon) : '') + esc(App.t(a.label)) + '</button>' : '';
    }).join('');
  };

  App.runtimeCard = function (box) {
    if (!box) return;
    var tm = null;
    App.onLeave(function () { clearTimeout(tm); });
    App.api('GET', '/security/maintenance').then(function (m) {
      if (!document.body.contains(box)) return;
      box.hidden = false;
      var mine = function (x) { return x && (x.kind === 'node' || x.kind === 'npm') ? x : null; };
      var j = mine(m.job) && !m.job.finished ? m.job : null, last = mine(m.job) || mine(m.last), other = m.job && !m.job.finished && !j;
      var ver = function (label, x, extra) { return '<div class="maint-ver"><span>' + label + '</span><b translate="no">' + esc(x.current || '–') + '</b>' + (x.latest ? (x.update ? chip(App.t('Update: {}', x.latest), 'warn') : chip('Up to date', 'ok')) : '<span class="small muted">' + esc(App.t('latest version unknown')) + '</span>') + (extra || '') + '</div>'; };
      var KIND = { npm: 'Updating npm', node: 'Updating Node.js' };
      box.innerHTML = '<div class="row"><h2 style="margin:0">Node.js and npm</h2>' + (j ? chip('Updating…', 'info') : (m.node.update || m.npm.update) ? chip('Update available', 'warn') : chip('Up to date', 'ok')) + '</div>' +
        '<p class="muted small">' + esc(App.t('The software the CMS and the website run on. Node.js: the newest LTS version, checked against its SHA-256, installed by a one-time Windows task (the service stops, Node.js is installed, the packages are rebuilt and the service starts again, a few minutes). With automatic updates on, a new Node.js is tested with the CMS and the website first, and a new npm on the installed packages.')) + '</p>' +
        '<div class="maint-vers">' + ver('Node.js', m.node, m.node.latest_name ? ' <span class="small muted">LTS ' + esc(m.node.latest_name) + '</span>' : '') + ver('npm', m.npm) + '</div>' +
        (j ? App.bar(j.pct, j.step === 'starting' ? App.t('Starting…') : j.step, '', 'rt-' + j.kind) : '') +
        (m.packaged ? '<p class="unsaved-note">' + esc(App.t(m.packaged_how || '')) + '</p>' : '') +
        '<div class="row"><button class="btn' + (m.npm.update ? ' btn-red' : '') + '" data-rt="npm"' + (j || other || m.packaged ? ' disabled' : '') + '>' + I('download') + 'Update npm</button>' +
        '<button class="btn' + (m.node.update ? ' btn-red' : '') + '" data-rt="node"' + (j || other || !m.can_update_node ? ' disabled' : '') + (m.can_update_node ? '' : ' title="' + esc(App.t('Automatic Node.js updates are available on Windows servers and on Linux servers set up by HemWeb')) + '"') + '>' + I('download') + 'Update Node.js</button></div>' +
        (last ? '<div class="maint-job"><div class="row"><b>' + esc(KIND[last.kind]) + '</b>' + (last.finished ? chip(last.state === 'done' ? 'Done' : 'Failed', last.state === 'done' ? 'ok' : 'red') : chip('Running…', 'info')) + '<span class="small muted">' + esc(last.step || '') + '</span><span class="small muted right">' + esc(App.date(last.started)) + ' · ' + esc(last.by || '') + '</span></div>' +
          (last.error ? '<p class="unsaved-note">' + esc(last.error) + '</p>' : '') + '<details' + (j ? ' open' : '') + '><summary class="small">Log</summary><pre class="maint-log" translate="no">' + esc(last.log || '') + '</pre></details></div>' : '');
      App.sysHead(box, { installed: (m.node.current || '–') + ' · npm ' + (m.npm.current || '–'), newest: (m.node.latest || '–') + ' · npm ' + (m.npm.latest || '–'),
        state: j ? chip('Updating…', 'info') : last && last.finished && last.state === 'failed' ? chip(App.t('Last update failed'), 'red') : (m.node.update || m.npm.update) ? chip('Update available', 'warn') : chip('Up to date', 'ok'), pct: j ? (j.pct || 0) : null,
        actions: [{ proxy: '[data-rt="npm"]', label: 'npm', icon: 'download', red: !!m.npm.update }, { proxy: '[data-rt="node"]', label: 'Node.js', icon: 'download', red: !!m.node.update }] });
      var pre = $('.maint-log', box); if (pre) pre.scrollTop = pre.scrollHeight;
      box.onclick = function (e) {
        var b = e.target.closest('[data-rt]'); if (!b || b.disabled) return;
        var k = b.getAttribute('data-rt');
        App.confirm(k === 'node' ? 'Install the newest Node.js LTS? The site is offline for a few minutes: the service stops, Node.js is installed, the packages are rebuilt and the service starts again.' : 'Install the newest npm on the server?', k === 'node' ? 'Update Node.js' : 'Update npm', k === 'node').then(function (ok) {
          if (ok) App.busy(b, App.api('POST', '/security/maintenance/' + k, {}).then(function () { App.runtimeCard(box); }).catch(App.fail));
        });
      };
      clearTimeout(tm);
      if (j) tm = setTimeout(function () { App.runtimeCard(box); }, 1500);
      else if (m.job && m.job.restart && mine(m.job)) App.waitForRestart('Updating Node.js');
    }).catch(function () { box.hidden = true; });
  };

  // ---- automatic updates (modules/updates/ci.js): watch the CMS, the website, Node.js and npm; test together, install together ----
  App.ciCard = function (box) {
    if (!box) return;
    var tm = null;
    App.onLeave(function () { clearTimeout(tm); });
    App.api('GET', '/updates/ci').then(function (r) {
      if (!document.body.contains(box)) return;
      if (!r.targets.length) { box.hidden = true; return; }
      box.hidden = false;
      var st = r.settings, short = function (x) { return x ? String(x).slice(0, 7) : '–'; };
      var row = function (t) {
        if (t === 'runtime') return runtimeRow(r.state.runtime || {});
        var x = r.state[t] || {}, name = t === 'site' ? App.t('Website') : 'HemWeb CMS';
        var res = x.status ? '<a href="#/tests/' + esc(x.run) + '">' + chip(x.status === 'pass' ? App.t('Tests passed') : x.status === 'warn' ? App.t('Passed with warnings') : App.t('Tests failed'), x.status === 'fail' ? 'red' : x.status === 'warn' ? 'warn' : 'ok') + '</a>' : chip(App.t('Not tested yet'));
        return '<div class="maint-ver"><span>' + esc(name) + '</span><b translate="no">' + esc(App.t('Newest: {}', short(x.latest))) + '</b>' +
          '<span class="small">' + esc(App.t('Tested: {}', short(x.tested))) + ' ' + res + '</span>' +
          (x.deployed ? '<span class="small muted">' + esc(App.t('Installed automatically: {}', short(x.deployed))) + ' · ' + esc(App.date(x.deployed_at)) + '</span>' : '') +
          (x.error ? '<span class="small" style="color:var(--red-text)">' + esc(x.error) + '</span>' : x.checked_at ? '<span class="small muted">' + esc(App.t('Checked {}', App.date(x.checked_at))) + '</span>' : '') + '</div>';
      };
      // Node.js and npm: the newest versions, the tested Node.js and what was installed automatically
      function runtimeRow(x) {
        var res = x.status ? '<a href="#/tests/' + esc(x.run) + '">' + chip(x.status === 'pass' ? App.t('Tests passed') : x.status === 'warn' ? App.t('Passed with warnings') : App.t('Tests failed'), x.status === 'fail' ? 'red' : x.status === 'warn' ? 'warn' : 'ok') + '</a>' : '';
        return '<div class="maint-ver"><span>Node.js / npm</span><b translate="no">' + esc((x.node_current || '–') + ' · npm ' + (x.npm_current || '–')) + '</b>' +
          '<span class="small">' + esc(App.t('Newest: {}', (x.node_latest || '–') + ' · npm ' + (x.npm_latest || '–'))) + '</span>' +
          (x.tested ? '<span class="small">' + esc(App.t('Tested: {}', x.tested)) + ' ' + res + '</span>' : '') +
          (x.deployed ? '<span class="small muted">' + esc(App.t('Installed automatically: {}', 'Node.js ' + x.deployed)) + ' · ' + esc(App.date(x.deployed_at)) + '</span>' : '') +
          (x.npm_deployed ? '<span class="small muted">' + esc(App.t('Installed automatically: {}', 'npm ' + x.npm_deployed)) + ' · ' + esc(App.date(x.npm_at)) + '</span>' : '') +
          (x.npm_status === 'fail' && x.npm_error ? '<span class="small" style="color:var(--red-text)">' + esc(x.npm_error) + '</span>' : '') +
          (x.error ? '<span class="small" style="color:var(--red-text)">' + esc(x.error) + '</span>' : x.checked_at ? '<span class="small muted">' + esc(App.t('Checked {}', App.date(x.checked_at))) + '</span>' : '') + '</div>';
      }
      var busyLabel = function (b) {
        return App.t({ check: 'Looking for updates', download: 'Downloading: {}', packages: 'Preparing the tests: {}', npm: 'Trying npm: {}', tests: 'Testing: {}', install: 'Installing: {}' }[b.step] || 'Testing: {}', b.sha || '');
      };
      // the card is drawn again every few seconds while it runs: only its top part; the console below it stays (what
      // is open in it, and where it is scrolled)
      var main = $('.ci-main', box);
      if (!main) { box.innerHTML = '<div class="ci-main"></div>'; main = $('.ci-main', box); }
      main.innerHTML = '<div class="row"><h2 style="margin:0">' + esc(App.t('Automatic updates')) + '</h2>' + (r.busy ? chip(busyLabel(r.busy), 'info') : st.enabled ? chip(App.t('On'), 'ok') : chip(App.t('Off'))) + '</div>' +
        '<p class="muted small">' + esc(App.t('Watches the CMS, the website, Node.js and npm. Everything that has an update is downloaded into its own folder and tested there together: the CMS’s tests and the website’s tests, with the new Node.js when there is one, and a new npm on the installed packages. Only when all of it passes is it installed, together, with one restart; then all tests run again on the live site. When something fails, nothing is installed and you get a notification.')) + '</p>' +
        (r.busy ? App.bar(r.busy.pct, busyLabel(r.busy), '', 'ci') : '') +
        '<div class="maint-vers">' + r.targets.map(row).join('') + '</div>' +
        '<div class="row" style="flex-wrap:wrap;gap:1rem">' +
          '<label class="check"><input type="checkbox" id="ci-on"' + (st.enabled ? ' checked' : '') + '><span>' + esc(App.t('Look for updates automatically')) + '</span></label>' +
          '<label class="check"><input type="checkbox" id="ci-deploy"' + (st.deploy ? ' checked' : '') + '><span>' + esc(App.t('Install updates whose tests pass')) + '</span></label>' +
          '<label class="check"><input type="checkbox" id="ci-runtime"' + (st.runtime !== false ? ' checked' : '') + '><span>' + esc(App.t('Also Node.js and npm')) + '</span></label>' +
          '<label class="row small">' + esc(App.t('Every')) + ' <select id="ci-int">' + [2, 5, 15, 60].map(function (n) { return '<option value="' + n + '"' + (st.interval === n ? ' selected' : '') + '>' + n + ' min</option>'; }).join('') + '</select></label>' +
          '<span class="right row"><button class="btn" id="ci-now"' + (r.busy ? ' disabled' : '') + '>' + I('refresh') + esc(App.t('Check now')) + '</button><button class="btn btn-ghost" id="ci-again"' + (r.busy ? ' disabled' : '') + '>' + esc(App.t('Test again')) + '</button></span></div>';
      var keep = $('.ci-console', box);
      if (r.console) { if (!keep) { keep = App.ciConsole(); box.appendChild(keep); } App.ciConsole(keep, r.console); } else if (keep) keep.remove();
      App.sysHead(box, { installed: st.enabled ? App.t('On, every {} min', st.interval) : App.t('Off'), newest: '',
        note: r.targets.map(function (t) { var x = r.state[t] || {}; return x.checked_at ? App.t('Checked {}', App.date(x.checked_at)) : ''; }).filter(Boolean)[0] || '',
        state: r.busy ? chip(App.t('Running…'), 'info') : r.targets.some(function (t) { return (r.state[t] || {}).status === 'fail'; }) ? chip(App.t('Tests failed'), 'red') : st.enabled ? chip(App.t('On'), 'ok') : chip(App.t('Off')),
        pct: r.busy ? (r.busy.pct || 0) : null, actions: [{ proxy: '#ci-now', label: 'Check', icon: 'refresh' }] });
      var save = function () { App.api('PUT', '/updates/ci', { enabled: $('#ci-on', box).checked, deploy: $('#ci-deploy', box).checked, runtime: $('#ci-runtime', box).checked, interval: +$('#ci-int', box).value }).then(function () { App.toast('Saved'); App.ciCard(box); }).catch(App.fail); };
      ['#ci-on', '#ci-deploy', '#ci-runtime', '#ci-int'].forEach(function (q) { $(q, box).addEventListener('change', save); });
      var go = function (force) { return function (e) { App.busy(e.currentTarget, App.api('POST', '/updates/ci/run', { force: force }).then(function () { setTimeout(function () { App.ciCard(box); }, 1500); }).catch(App.fail)); }; };
      $('#ci-now', box).addEventListener('click', go(false)); $('#ci-again', box).addEventListener('click', go(true));
      // one refresh at a time for this card (a save or a click draws it again too)
      clearTimeout(box._ciTimer);
      if (r.busy) box._ciTimer = tm = setTimeout(function () { App.ciCard(box); }, 2000);
    }).catch(function () { box.hidden = true; });
  };

  // The console of automatic updates: a section per step (looking, downloading, packages, tests, installing), each
  // with its output, folded open while it runs or when it failed. App.ciConsole() makes the element;
  // App.ciConsole(el, con) brings it up to date without closing what was opened or losing the scroll position.
  App.ciConsole = function (el, con) {
    if (!el) { el = document.createElement('details'); el.className = 'ci-console'; el.innerHTML = '<summary></summary><div class="ci-secs"></div>'; return el; }
    if (el.getAttribute('data-started') !== con.started) { el.setAttribute('data-started', con.started); $('.ci-secs', el).innerHTML = ''; if (con.status === 'running') el.open = true; }
    var ICON = { running: '◌', ok: '✓', fail: '✗', skip: '–' };
    var dur = function (ms) { return ms === null || ms === undefined ? '' : ms < 1000 ? ms + ' ms' : ms < 60000 ? (ms / 1000).toFixed(1) + ' s' : Math.floor(ms / 60000) + ' min ' + Math.round(ms % 60000 / 1000) + ' s'; };
    $('summary', el).innerHTML = '<b>' + esc(App.t('Console')) + '</b> ' + chip(con.status === 'running' ? App.t('Running…') : con.status === 'fail' ? App.t('Failed') : App.t('Done'), con.status === 'running' ? 'info' : con.status === 'fail' ? 'red' : 'ok') +
      '<span class="small muted">' + esc(App.date(con.started)) + (con.by ? ' · ' + esc(con.by) : '') + '</span>';
    var list = $('.ci-secs', el);
    (con.sections || []).forEach(function (x, i) {
      var d = list.children[i];
      if (!d) {
        d = document.createElement('details'); d.className = 'ci-sec';
        d.innerHTML = '<summary><span class="ci-st"></span><span class="ci-t" translate="no"></span><span class="ci-ms small muted"></span></summary><pre class="maint-log" translate="no" data-stick="1"></pre>';
        d.open = x.status === 'running' || x.status === 'fail';
        list.appendChild(d);
        // the output follows the newest line, until you scroll up in it (and again when you scroll back down)
        var p0 = $('pre', d);
        p0.addEventListener('scroll', function () { p0.setAttribute('data-stick', p0.scrollHeight - p0.scrollTop - p0.clientHeight < 24 ? '1' : '0'); }, { passive: true });
        d.addEventListener('toggle', function () { if (d.open && p0.getAttribute('data-stick') === '1') p0.scrollTop = p0.scrollHeight; });
      } else if (d.getAttribute('data-status') === 'running' && x.status !== 'running' && x.status !== 'fail' && !d.hasAttribute('data-touched')) d.open = false;
      if (x.status === 'fail' && d.getAttribute('data-status') !== 'fail') d.open = true;
      d.setAttribute('data-status', x.status);
      d.ontoggle = function (e) { if (e.isTrusted !== false) d.setAttribute('data-touched', '1'); };
      $('.ci-st', d).textContent = ICON[x.status] || '·';
      $('.ci-t', d).textContent = x.t ? App.t.apply(App, [x.t].concat(x.args || [])) : x.title;
      $('.ci-ms', d).textContent = dur(x.ms);
      var pre = $('pre', d), text = x.text || '';
      pre.hidden = !text;
      if (pre.textContent !== text) {
        var top = pre.scrollTop;
        pre.textContent = text;
        pre.scrollTop = pre.getAttribute('data-stick') === '1' ? pre.scrollHeight : top;
      }
    });
    while (list.children.length > (con.sections || []).length) list.removeChild(list.lastChild);
    return el;
  };

  // a website folder of its own that is not in git yet (the server was installed without its repository): link it.
  // HemWeb does this by itself on the sites it hosts; here it can be done by hand (modules/updates/site.js adopt)
  App.siteLinkCard = function (box, u, again) {
    var st = u.settings || {}, j = u.job && !u.job.finished ? u.job : null, last = u.job || u.last, tm = null;
    App.onLeave(function () { clearTimeout(tm); });
    box.hidden = false;
    var access = st.has_key ? (st.key_from_env ? 'Deploy key from .env' : 'Deploy key stored (encrypted)') + (st.key_fingerprint ? ' · <span translate="no">' + esc(st.key_fingerprint) + '</span>' : '') : st.has_token ? 'Access token stored (encrypted)' : 'No deploy key or access token yet';
    // a warning only when a repository is set (HemWeb sent one, or someone entered it); otherwise linking is an option
    var linked = function () { return st.repo ? chip(App.t('Not linked to its repository'), 'warn') : chip(App.t('Not linked to a repository'), 'info'); };
    box.innerHTML = '<div class="row"><h2 style="margin:0">' + esc(App.t('Website updates')) + '</h2>' + (j ? chip('Linking…', 'info') : linked()) + '</div>' +
      '<p class="muted small">This website has a folder of its own, but it is not linked to its repository yet, so its code cannot be updated or published from git. Linking downloads the repository into the folder. Files that differ from the repository are kept in the data folder first; settings, uploads and the database stay as they are. Then the server restarts.</p>' +
      (j ? App.bar(j.pct, j.step === 'starting' ? App.t('Starting…') : j.step, '', 'upd-site') : u.job && u.job.restarting ? App.bar(null, App.t('Restarting')) : '') +
      '<div class="maint-vers"><div class="maint-ver"><span>Repository</span><b class="small" translate="no" style="word-break:break-all">' + esc(st.repo || '–') + (st.repo ? ' (' + esc(st.branch) + ')' : '') + '</b><span class="small muted">' + access + '</span>' +
      (st.key_public ? '<details class="small"><summary>Public key for GitHub</summary><p class="muted">Add it to the repository on GitHub under Settings → Deploy keys, with read access only.</p><textarea readonly rows="4" style="width:100%;font:12px/1.4 ui-monospace,monospace" translate="no">' + esc(st.key_public) + '</textarea></details>' : '') + '</div>' +
      '<div class="maint-ver"><span>Folder</span><b class="small" translate="no" style="word-break:break-all">' + esc(u.dir || '') + '</b></div></div>' +
      '<div class="row"><button class="btn" id="lnk-set"' + (j ? ' disabled' : '') + '>' + I('sliders') + 'Repository and key</button><button class="btn btn-red" id="lnk-go"' + (j || !st.repo ? ' disabled' : '') + '>' + I('download') + 'Link and download</button></div>' +
      (last ? '<div class="maint-job"><div class="row"><b>Last attempt</b>' + (last.finished ? chip(last.state === 'done' ? 'Done' : 'Failed', last.state === 'done' ? 'ok' : 'red') : chip('Running…', 'info')) + '<span class="small muted right">' + esc(App.date(last.started)) + '</span></div>' +
        (last.error ? '<p class="unsaved-note">' + esc(last.error) + '</p>' : '') + '<details' + (j ? ' open' : '') + '><summary class="small">Log</summary><pre class="maint-log" translate="no">' + esc(last.log || '') + '</pre></details></div>' : '');
    App.sysHead(box, { installed: App.t('Not linked'), newest: st.repo ? st.repo.replace(/^https:\/\/github\.com\//, '') : '–', note: '', state: j ? chip('Linking…', 'info') : last && last.finished && last.state === 'failed' ? chip(App.t('Linking failed'), 'red') : linked(),
      pct: j ? (j.pct || 0) : null, actions: [{ proxy: '#lnk-go', label: 'Link', icon: 'download', red: true }] });
    $('#lnk-set', box).addEventListener('click', function () {
      App.prompt('The website’s repository', [
        { name: 'repo', label: 'Repository', value: st.repo || '', required: true, hint: 'The address of the website’s repository, e.g. https://github.com/owner/site' },
        { name: 'branch', label: 'Branch', value: st.branch || 'main', required: true },
        { name: 'key_action', label: 'Deploy key', value: st.has_key ? 'keep' : 'new', options: [['keep', st.has_key ? 'Keep the stored deploy key' : 'No deploy key'], ['new', 'Make a new deploy key here'], ['paste', 'Use the private key pasted below']], hint: 'A key made here needs its public key added to the repository on GitHub (Settings → Deploy keys) before linking.' },
        { name: 'deploy_key', label: 'Private deploy key', type: 'password', placeholder: 'Only with "Use the private key pasted below"' },
        { name: 'token', label: 'Access token (instead of a deploy key)', type: 'password', placeholder: st.has_token ? '•••••• (stored; leave empty to keep)' : 'For a private repository' },
      ], 'Save').then(function (v) {
        if (!v) return;
        var body = { repo: v.repo, branch: v.branch };
        if (v.token) body.token = v.token;
        if (v.key_action === 'new') body.new_key = true; else if (v.key_action === 'paste') body.deploy_key = v.deploy_key || '';
        App.api('PUT', '/updates/site/settings', body).then(function () { App.toast('Saved'); again(); }).catch(App.fail);
      });
    });
    $('#lnk-go', box).addEventListener('click', function () {
      App.confirm('Link this website to ' + (st.repo || 'its repository') + ' (' + (st.branch || 'main') + ')? Its files are downloaded into the website folder and the server restarts.', 'Link and download', true).then(function (ok) {
        if (ok) App.api('POST', '/updates/site/link', {}).then(again).catch(App.fail);
      });
    });
    if (j) tm = setTimeout(again, 2000);
    else if (u.job && u.job.restarting) App.waitForRestart('Linking the website');
  };

  App.updatesCard = function (box, kind) {
    // kind 'site': the website itself, when it is a project of its own in git (modules/updates/site.js)
    var site = kind === 'site', base = site ? '/updates/site' : '/updates', again = function () { App.updatesCard(box, kind); };
    if (!box) return;
    var tm = null;
    App.onLeave(function () { clearTimeout(tm); });
    App.api('GET', base).then(function (u) {
      if (!document.body.contains(box)) return;
      if (site && !u.applies && !u.adoptable) { box.hidden = true; return; }
      if (site && !u.applies) return App.siteLinkCard(box, u, again);
      box.hidden = false;
      var j = u.job && !u.job.finished ? u.job : null, last = u.job || u.last, ck = u.check, st = u.settings;
      var latest = ck && ck.latest ? (ck.latest.version ? ck.latest.version : '') + (ck.latest.sha ? ' · ' + ck.latest.sha.slice(0, 7) : '') : '–';
      var avail = ck && (ck.available || ck.newer_commits_same_version);
      box.innerHTML = '<div class="row"><h2 style="margin:0">' + (site ? esc(App.t('Website updates')) + ' <span class="muted small" translate="no">' + esc(u.installed.name || '') + '</span>' : 'CMS updates') + '</h2>' + (j ? chip('Updating…', 'info') : u.pending ? chip('Installed on the next restart: ' + u.pending.to, 'info') : ck ? (ck.available ? chip('New version available', 'warn') : ck.newer_commits_same_version ? chip('Newer changes may be available', 'info') : chip('Up to date', 'ok')) : chip('Not checked yet')) + '</div>' +
        (site ? '<p class="muted small">Updates the website to the newest version in its repository (git, fast-forward only), installs its packages when they changed, and restarts the server. If the new version does not start, the previous one is put back by itself.</p>' + (u.installed.dirty && u.installed.dirty.length ? '<p class="unsaved-note">' + esc(App.t('Files on the server have changes that are not in git: {}. Commit and push them, or undo them, before updating.', u.installed.dirty.slice(0, 6).join(', '))) + '</p>' : '')
          : '<p class="muted small">Updates the CMS to the newest version in its repository: the new version is built, tried on a copy of this site, and installed when the server restarts. Your content, settings, uploads, own themes and modules are kept, and the previous version stays available to go back to.</p>') +
        (j ? App.bar(j.pct, j.step === 'starting' ? App.t('Starting…') : j.step, '', 'upd-' + (kind || 'cms')) : u.job && u.job.restarting ? App.bar(null, App.t('Restarting')) : '') +
        // packages that wait for the next start, or failed then (src/core/preflight.js)
        (function (pk) {
          if (!pk) return '';
          var bad = ((pk.last && pk.last.results) || []).filter(function (x) { return x.code !== 0; });
          return (pk.pending && pk.pending.length ? '<p class="small">' + chip(App.t('Packages are installed at the next start'), 'info') + '</p>' : '') +
            (bad.length ? '<p class="unsaved-note">' + esc(App.t('Installing the packages failed at the last start ({}). Restart the server to try again.', bad.map(function (x) { return x.dir; }).join(', '))) + '</p><details><summary class="small">npm</summary><pre class="maint-log" translate="no">' + esc(bad.map(function (x) { return x.out; }).join('\n')) + '</pre></details>' : '');
        })(u.packages) +
        '<div class="maint-vers"><div class="maint-ver"><span>Installed</span><b translate="no">' + esc(u.installed.version || '') + (u.installed.sha ? ' · ' + esc(u.installed.sha.slice(0, 7)) : '') + '</b></div>' +
        '<div class="maint-ver"><span>Newest in the repository</span><b translate="no">' + esc(latest) + '</b>' + (ck && ck.latest && ck.latest.message ? '<span class="small muted" translate="no">' + esc(ck.latest.message) + '</span>' : '') + '</div>' +
        '<div class="maint-ver"><span>Repository</span><b class="small" translate="no" style="word-break:break-all">' + esc(st.repo) + ' (' + esc(st.branch) + ')</b><span class="small muted">' + (st.has_key ? (st.key_from_env ? 'Deploy key from .env' : 'Deploy key stored (encrypted)') + (st.key_fingerprint ? ' · <span translate="no">' + esc(st.key_fingerprint) + '</span>' : '') : st.has_token ? (st.token_from_env ? 'Access token from .env' : 'Access token stored (encrypted)') : 'No deploy key or access token') + '</span>' +
          (st.key_public ? '<details class="small"><summary>Public key for GitHub</summary><p class="muted">Add it to the repository on GitHub under Settings → Deploy keys, with read access only.</p><textarea readonly rows="4" style="width:100%;font:12px/1.4 ui-monospace,monospace" translate="no">' + esc(st.key_public) + '</textarea></details>' : '') + '</div></div>' +
        (u.mode === 'source' ? '<p class="unsaved-note">This CMS runs from source files without git; it cannot update itself.</p>' : '') +
        (u.mode === 'packaged' ? '<p class="unsaved-note">' + esc(App.t(u.packaged_how || '')) + '</p>' : '') +
        (u.mode === 'external' && !u.code_git ? '<p class="unsaved-note">This CMS runs from its own folder, not from the site folder, so it cannot update itself here. Update that folder (for example with git pull) and restart the site.</p><p class="small muted" translate="no" style="word-break:break-all">' + esc(u.code_dir || '') + '</p>' : '') +
        '<div class="row"><button class="btn" id="upd-check"' + (j ? ' disabled' : '') + '>' + I('refresh') + 'Check for updates</button>' +
        '<button class="btn ' + (avail ? 'btn-red' : '') + '" id="upd-go"' + (j || u.mode === 'source' || u.mode === 'packaged' || (u.mode === 'external' && !u.code_git) || (site && u.installed.dirty && u.installed.dirty.length) ? ' disabled' : '') + '>' + I('download') + 'Update now</button>' +
        (u.can_restore ? '<button class="btn btn-ghost" id="upd-back"' + (j ? ' disabled' : '') + '>Restore previous version</button>' : '') + '<button class="btn btn-ghost right" id="upd-set">' + I('sliders') + 'Settings</button></div>' +
        (last ? '<div class="maint-job"><div class="row"><b>Last update</b>' + (last.finished ? chip(last.state === 'done' ? 'Done' : 'Failed', last.state === 'done' ? 'ok' : 'red') : chip('Running…', 'info')) + '<span class="small muted">' + esc(last.step || '') + '</span><span class="small muted right">' + esc(App.date(last.started)) + '</span></div>' +
          (last.error ? '<p class="unsaved-note">' + esc(last.error) + '</p>' : '') + '<details' + (j ? ' open' : '') + '><summary class="small">Log</summary><pre class="maint-log" translate="no">' + esc(last.log || '') + '</pre></details></div>' : '') +
        (u.history.length ? '<h3 style="margin-top:1rem">History</h3><table class="table"><tbody>' + u.history.map(function (h) { return '<tr><td class="small">' + esc(App.date(h.at)) + '</td><td translate="no">' + esc((h.from || '?') + ' → ' + (h.to || '?')) + '</td><td>' + chip({ done: 'Installed', failed: 'Failed', 'rolled-back': 'Rolled back', restored: 'Previous version back', linked: 'Linked to its repository' }[h.state] || h.state, h.state === 'done' || h.state === 'linked' ? 'ok' : h.state === 'restored' ? 'info' : 'red') + (h.error ? '<div class="small muted">' + esc(h.error) + '</div>' : '') + '</td></tr>'; }).join('') + '</tbody></table>' : '');
      App.sysHead(box, { installed: (u.installed.version || '') + (u.installed.sha ? ' · ' + u.installed.sha.slice(0, 7) : ''), newest: latest, note: ck && ck.latest && ck.latest.message || '',
        state: j ? chip('Updating…', 'info') : u.pending ? chip('Installed on the next restart: ' + u.pending.to, 'info') : last && last.finished && last.state === 'failed' ? chip(App.t('Last update failed'), 'red') : ck ? (ck.available ? chip('New version available', 'warn') : ck.newer_commits_same_version ? chip('Newer changes may be available', 'info') : chip('Up to date', 'ok')) : chip('Not checked yet'),
        pct: j ? (j.pct || 0) : null, actions: [{ proxy: '#upd-check', label: 'Check', icon: 'refresh' }, { proxy: '#upd-go', label: 'Update', icon: 'download', red: !!avail }] });
      var pre = $('.maint-log', box); if (pre) pre.scrollTop = pre.scrollHeight;
      $('#upd-check', box).addEventListener('click', function (e) { App.busy(e.currentTarget, App.api('POST', base + '/check').then(again).catch(App.fail)); });
      $('#upd-go', box).addEventListener('click', function () {
        App.confirm(site ? 'Update the website to the newest version? The server restarts and the site is offline for a moment.' : 'Update the CMS to the newest version? It is built and tried first (a few minutes); then the server restarts and the site is offline for a moment.', 'Update now', true).then(function (ok) {
          if (ok) App.api('POST', base + '/install', {}).then(again).catch(App.fail);
        });
      });
      var back = $('#upd-back', box); if (back) back.addEventListener('click', function () {
        App.confirm(site ? 'Put the previous version of the website back? The server restarts.' : 'Put the previous version of the CMS back? The server restarts. Content made since then is kept, but the database may already have changes of the newer version.', 'Restore previous version', true).then(function (ok) {
          if (ok) App.api('POST', base + '/restore', {}).then(function () { if (site) again(); else App.waitForRestart(); }).catch(App.fail);
        });
      });
      $('#upd-set', box).addEventListener('click', function () {
        App.prompt('Update settings', [
          { name: 'repo', label: 'Repository', value: st.repo, required: true, hint: site ? 'The address of the website’s repository, e.g. https://github.com/owner/site' : 'The address of the CMS repository, e.g. https://github.com/owner/hemwebcms' },
          { name: 'branch', label: 'Branch', value: st.branch, required: true },
          { name: 'key_action', label: 'Deploy key', value: 'keep', options: [['keep', st.has_key ? 'Keep the stored deploy key' : 'No deploy key'], ['new', 'Make a new deploy key here'], ['paste', 'Use the private key pasted below'], ['remove', 'Remove the deploy key']], hint: 'A deploy key gives read access to this one repository only and does not expire. HemWeb sets it for you; a key made here needs its public key added to the repository on GitHub (Settings → Deploy keys).' },
          { name: 'deploy_key', label: 'Private deploy key', type: 'password', placeholder: 'Only with "Use the private key pasted below"' },
          { name: 'token', label: 'Access token (instead of a deploy key)', type: 'password', placeholder: st.has_token ? '•••••• (stored; leave empty to keep)' : 'For a private repository', hint: 'GitHub: a fine-grained token with read access to this repository (Contents: read). A deploy key is used first.' },
          { name: 'auto_install', label: 'Install updates automatically', options: [['0', 'No, notify me'], ['1', site ? 'Yes, at night (05:00)' : 'Yes, at night (04:00)']], value: st.auto_install ? '1' : '0' },
        ], 'Save').then(function (v) {
          if (!v) return;
          var body = { repo: v.repo, branch: v.branch, auto_install: v.auto_install === '1' };
          if (v.token) body.token = v.token;
          if (v.key_action === 'new') body.new_key = true;
          else if (v.key_action === 'remove') body.deploy_key = '';
          else if (v.key_action === 'paste') body.deploy_key = v.deploy_key || '';
          App.api('PUT', base + '/settings', body).then(function () { App.toast('Saved'); again(); }).catch(App.fail);
        });
      });
      if (j) box.setAttribute('data-polling', '1'); else box.removeAttribute('data-polling');
      if (j) tm = setTimeout(again, 2000);
      else if (u.job && u.job.restarting) App.waitForRestart('Installing the update');
    }).catch(function (e) {
      if (box.getAttribute('data-polling')) return App.waitForRestart('Installing the update');
      box.innerHTML = '<h2>' + (site ? esc(App.t('Website updates')) : 'CMS updates') + '</h2><p class="muted">' + esc(e.message) + '</p>';
      App.sysHead(box, { installed: '–', newest: '–', state: chip(App.t('Error'), 'red'), note: e.message });
    });
  };
})();
