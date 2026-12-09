// HemWeb XMS: Help. The manual (chapters, search), the API reference of this site (OpenAPI, from the routes that run
// here) and API keys for programs that use the API.
//   #/help                 the first chapter        #/help/<chapter>[?s=<section>]
//   #/help/api[?tag=…]     the API reference         #/help/keys    API keys
(function () {
  'use strict';
  var App = window.App, V = App.views, $ = App.$, esc = App.esc, I = App.icon;
  var T = function () { return App.t.apply(null, arguments); };
  var lang = function () { return (window.HemwebLang && window.HemwebLang.get()) === 'nl' ? 'nl' : 'en'; };
  var cache = { toc: null, tocLang: null, spec: null, specLang: null };
  var METHOD_CLASS = { GET: 'get', POST: 'post', PUT: 'put', PATCH: 'put', DELETE: 'del' };
  // a text of the reference: escaped, with `code` as code
  var codeText = function (s) { return esc(s || '').replace(/`([^`]+)`/g, '<code>$1</code>'); };

  function when(ms) { return ms ? new Date(ms).toLocaleString(lang() === 'nl' ? 'nl-NL' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '–'; }
  function copy(text, btn) {
    var done = function () { if (btn) { var t = btn.innerHTML; btn.innerHTML = I('check') + T('Copied'); setTimeout(function () { btn.innerHTML = t; }, 1500); } };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () {}); else { var a = document.createElement('textarea'); a.value = text; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); done(); } catch (e) {} a.remove(); }
  }

  // the manual's tables are text, not lists: no sorting by their headers (tables.js)
  var noSort = function (html) { return String(html).replace(/<th>/g, '<th data-nosort>'); };
  // a copy button on every code block
  function codeButtons(root) {
    root.querySelectorAll('pre.md-code').forEach(function (pre) {
      if (pre.querySelector('.hp-copy')) return;
      var code = pre.querySelector('code'), b = document.createElement('button');
      b.type = 'button'; b.className = 'btn btn-sm hp-copy'; b.innerHTML = I('copy') + T('Copy');
      b.addEventListener('click', function () { copy(code ? code.textContent : '', b); });
      pre.appendChild(b);
    });
  }

  // on a phone the list of chapters (or parts) folds away behind a button
  function sideToggle() { return '<button type="button" class="btn btn-sm hp-side-toggle" aria-expanded="false">' + I('list') + T('Contents') + '</button>'; }

  function toc() {
    if (cache.toc && cache.tocLang === lang()) return Promise.resolve(cache.toc);
    return App.api('GET', '/developer/manual?lang=' + lang()).then(function (r) { cache.toc = r.groups; cache.tocLang = lang(); return r.groups; });
  }

  // ------------------------------------------------------------------ the frame: tabs, the side with the chapters
  function frame(c, tab) {
    var may = App.can('api.keys') || App.can('api.manage');
    App.setTitle('Help', '');
    c.innerHTML = '<div class="hp">' +
      '<nav class="hp-tabs" role="tablist">' +
      '<a href="#/help" role="tab" class="' + (tab === 'manual' ? 'on' : '') + '">' + I('file') + T('User manual') + '</a>' +
      '<a href="#/help/api" role="tab" class="' + (tab === 'api' ? 'on' : '') + '">' + I('grid') + T('API reference') + '</a>' +
      (may ? '<a href="#/help/keys" role="tab" class="' + (tab === 'keys' ? 'on' : '') + '">' + I('key') + T('API keys') + '</a>' : '') +
      '<span class="grow"></span><a class="hp-online" href="https://hemweb.nl/' + lang() + '/docs" target="_blank" rel="noopener">' + I('external') + T('Online documentation') + '</a>' +
      '</nav><div class="hp-body" id="hp-body"></div></div>';
    if (!c._hpToggle) {   // one listener (no inline handlers: the admin's CSP forbids them)
      c._hpToggle = true;
      c.addEventListener('click', function (e) {
        var b = e.target.closest('.hp-side-toggle'); if (!b) return;
        var side = b.closest('.hp-side'); side.classList.toggle('open'); b.setAttribute('aria-expanded', side.classList.contains('open') ? 'true' : 'false');
      });
    }
    return $('#hp-body', c);
  }

  // ------------------------------------------------------------------ the manual
  function manual(c, slug, q) {
    var body = frame(c, 'manual');
    body.innerHTML = '<div class="hp-manual"><aside class="hp-side"><div class="hp-search"><input type="search" id="hp-q" placeholder="' + esc(T('Search the manual')) + '" autocomplete="off"></div>' + sideToggle() + '<div id="hp-chapters" class="hp-fold"></div></aside>' +
      '<article class="hp-page" id="hp-page" translate="no"><p class="muted">' + esc(T('Loading…')) + '</p></article></div>';
    return toc().then(function (groups) {
      var first = groups[0] && groups[0].chapters[0];
      slug = slug || (first && first.slug);
      $('#hp-chapters', body).innerHTML = groups.map(function (g) {
        return '<div class="hp-group"><b translate="no">' + esc(g.title) + '</b>' + g.chapters.map(function (ch) {
          return '<a href="#/help/' + esc(ch.slug) + '" translate="no" class="' + (ch.slug === slug ? 'on' : '') + '">' + esc(ch.title) + '</a>';
        }).join('') + '</div>';
      }).join('');
      var input = $('#hp-q', body), page = $('#hp-page', body);
      var search = App.debounce(function () {
        var v = input.value.trim();
        if (v.length < 2) return show(slug);
        App.api('GET', '/developer/search?lang=' + lang() + '&q=' + encodeURIComponent(v)).then(function (r) {
          page.innerHTML = '<h1>' + esc(T('Search results')) + '</h1>' + (r.results.length ? '<ul class="hp-results">' + r.results.map(function (h) {
            return '<li><a href="#/help/' + esc(h.slug) + (h.id ? '?s=' + esc(h.id) : '') + '"><b>' + esc(h.title) + (h.section !== h.title ? ' · ' + esc(h.section) : '') + '</b><span>' + esc(h.snippet) + '</span></a></li>';
          }).join('') + '</ul>' : '<p class="muted">' + esc(T('Nothing found. Try other words.')) + '</p>');
        }).catch(App.fail);
      }, 250);
      input.addEventListener('input', search);
      function show(s) {
        if (!s) { page.innerHTML = '<p class="muted">' + esc(T('The manual is not installed.')) + '</p>'; return Promise.resolve(); }
        return App.api('GET', '/developer/manual/' + encodeURIComponent(s) + '?lang=' + lang()).then(function (ch) {
          page.innerHTML = '<h1>' + esc(ch.title) + '</h1>' +
            (ch.toc.length > 2 ? '<nav class="hp-toc"><b>' + esc(T('On this page')) + '</b>' + ch.toc.filter(function (t) { return t.level === 2; }).map(function (t) { return '<a href="#/help/' + esc(s) + '?s=' + esc(t.id) + '">' + esc(t.text) + '</a>'; }).join('') + '</nav>' : '') +
            '<div class="hp-md">' + noSort(ch.html) + '</div>' +
            '<nav class="hp-pn">' + (ch.prev ? '<a href="#/help/' + esc(ch.prev.slug) + '">' + I('back') + '<span><small>' + esc(T('Previous')) + '</small>' + esc(ch.prev.title) + '</span></a>' : '<span></span>') +
            (ch.next ? '<a class="next" href="#/help/' + esc(ch.next.slug) + '"><span><small>' + esc(T('Next')) + '</small>' + esc(ch.next.title) + '</span>' + I('back') + '</a>' : '') + '</nav>';
          // links inside the chapter to a section of it ("#/help/x#y") scroll there; code blocks get a copy button
          page.querySelectorAll('.hp-md a[href^="#/help/"]').forEach(function (a) { var h = a.getAttribute('href'), i = h.indexOf('#', 2); if (i > 0) a.setAttribute('href', h.slice(0, i) + '?s=' + h.slice(i + 1)); });
          codeButtons(page);
          var target = q && q.s ? document.getElementById(q.s) : null;
          if (target) target.scrollIntoView({ block: 'start' }); else { var m = $('.main'); if (m) m.scrollTop = 0; window.scrollTo(0, 0); }
        }).catch(function (e) { page.innerHTML = '<p class="muted">' + esc(e.message) + '</p>'; });
      }
      return show(slug);
    });
  }

  // ------------------------------------------------------------------ the API reference
  function reference(c, q) {
    var body = frame(c, 'api');
    body.innerHTML = '<p class="muted">' + esc(T('Loading…')) + '</p>';
    var get = cache.spec && cache.specLang === lang() ? Promise.resolve(cache.spec) : App.api('GET', '/developer/openapi.json?lang=' + lang()).then(function (s) { cache.spec = s; cache.specLang = lang(); return s; });
    return Promise.all([get, App.api('GET', '/developer/manual/api?lang=' + lang()).catch(function () { return null; })]).then(function (res) {
      var spec = res[0], intro = res[1];
      var ops = [];
      Object.keys(spec.paths).forEach(function (p) { Object.keys(spec.paths[p]).forEach(function (m) { var o = spec.paths[p][m]; ops.push({ path: p, method: m.toUpperCase(), op: o, tag: o.tags[0] }); }); });
      var name = function (t) { return t['x-displayName'] || t.name; };
      var tags = spec.tags.slice().sort(function (a, b) { return name(a).localeCompare(name(b), lang()); });
      body.innerHTML = '<div class="hp-manual"><aside class="hp-side"><div class="hp-search"><input type="search" id="hp-api-q" placeholder="' + esc(T('Filter routes')) + '" autocomplete="off"></div>' +
        sideToggle() + '<div class="hp-fold"><div class="hp-group"><a href="#/help/api" class="' + (!q.tag ? 'on' : '') + '">' + esc(T('Introduction')) + '</a></div>' +
        '<div class="hp-group"><b>' + esc(T('Parts')) + '</b>' + tags.map(function (t) { var n = ops.filter(function (o) { return o.tag === t.name; }).length; return '<a href="#/help/api?tag=' + esc(t.name) + '" translate="no" class="' + (q.tag === t.name ? 'on' : '') + '">' + esc(t['x-displayName'] || t.name) + ' <small>' + n + '</small></a>'; }).join('') + '</div>' +
        '<div class="hp-dl"><a class="btn btn-sm" id="hp-dl" href="#">' + I('download') + 'OpenAPI (JSON)</a></div></div></aside>' +
        '<article class="hp-page hp-api" id="hp-api" translate="no"></article></div>';
      var page = $('#hp-api', body);
      var opHtml = function (o) {
        var x = o.op, params = (x.parameters || []), props = x.requestBody ? Object.keys(x.requestBody.content['application/json'].schema.properties || {}) : [];
        var bodyProps = x.requestBody ? x.requestBody.content['application/json'].schema.properties : {};
        return '<details class="hp-op" id="op-' + esc(x.operationId) + '"><summary><span class="hp-m ' + (METHOD_CLASS[o.method] || '') + '">' + o.method + '</span><code>' + esc(o.path) + '</code><span class="hp-sum">' + codeText(x.summary) + '</span></summary>' +
          '<div class="hp-op-body"><p>' + codeText(x.description).replace(/\n\n/g, '</p><p>') + '</p>' +
          (params.length ? '<h4>' + esc(T('Parameters')) + '</h4><table class="table hp-params"><tbody>' + params.map(function (p) { return '<tr><td><code>' + esc(p.name) + '</code></td><td><span class="chip">' + esc(p.in === 'path' ? T('in the path') : T('query')) + '</span></td><td>' + codeText(p.description) + '</td></tr>'; }).join('') + '</tbody></table>' : '') +
          (props.length ? '<h4>' + esc(T('Body (JSON)')) + '</h4><table class="table hp-params"><tbody>' + props.map(function (f) { return '<tr><td><code>' + esc(f) + '</code></td><td colspan="2">' + codeText(bodyProps[f] && bodyProps[f].description) + '</td></tr>'; }).join('') + '</tbody></table>' : '') +
          '<h4>' + esc(T('Example')) + '</h4><pre class="md-code" data-lang="bash"><code>' + (window.HemwebHighlight ? HemwebHighlight.highlight('bash', curl(spec, o)) : esc(curl(spec, o))) + '</code></pre></div></details>';
      };
      function curl(s, o) {
        var url = (s.servers[0].url + o.path).replace(/\{(\w+)\}/g, ':$1');
        var write = ['POST', 'PUT', 'PATCH', 'DELETE'].indexOf(o.method) >= 0;
        var props = o.op.requestBody ? Object.keys(o.op.requestBody.content['application/json'].schema.properties || {}) : [];
        return 'curl' + (o.method !== 'GET' ? ' -X ' + o.method : '') + ' "' + url + '" \\\n  -H "Authorization: Bearer hwx_…"' +
          (write && props.length ? ' \\\n  -H "Content-Type: application/json" \\\n  -d \'' + JSON.stringify(props.slice(0, 3).reduce(function (a, k) { a[k] = '…'; return a; }, {})) + '\'' : '');
      }
      var draw = function () {
        var f = $('#hp-api-q', body).value.trim().toLowerCase();
        if (!q.tag && !f) {
          page.innerHTML = '<h1>' + esc(spec.info.title) + ' <small class="muted">' + esc(spec.info.version) + '</small></h1>' + (intro ? '<div class="hp-md">' + noSort(intro.html) + '</div>' : '') +
            '<p><b>' + esc(T('Base address')) + ':</b> <code>' + esc(spec.servers[0].url) + '</code> · ' + ops.length + ' ' + esc(T('routes')) + '</p>';
          return;
        }
        var list = ops.filter(function (o) { return (!q.tag || f || o.tag === q.tag) && (!f || (o.method + ' ' + o.path + ' ' + o.op.summary).toLowerCase().indexOf(f) >= 0); });
        var groups = tags.filter(function (t) { return list.some(function (o) { return o.tag === t.name; }); });
        page.innerHTML = groups.map(function (t) {
          return '<section class="hp-tag"><h2>' + esc(t['x-displayName'] || t.name) + '</h2><p class="muted">' + codeText(t.description) + '</p>' + list.filter(function (o) { return o.tag === t.name; }).map(opHtml).join('') + '</section>';
        }).join('') || '<p class="muted">' + esc(T('No routes match.')) + '</p>';
        if (list.length === 1) { var d = $('details', page); if (d) d.open = true; }
        codeButtons(page);
      };
      $('#hp-api-q', body).addEventListener('input', App.debounce(draw, 150));
      $('#hp-dl', body).addEventListener('click', function (e) {
        e.preventDefault();
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }));
        a.download = 'hemweb-xms-openapi-' + lang() + '.json'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      });
      draw();
    });
  }

  // ------------------------------------------------------------------ API keys
  function keys(c, q) {
    var body = frame(c, 'keys');
    var all = q.all === '1';
    function load() {
      return App.api('GET', '/developer/keys' + (all ? '?all=1' : '')).then(function (r) {
        var rows = r.keys;
        body.innerHTML = '<div class="hp-keys">' +
          '<div class="card hp-keys-intro"><p>' + esc(T('An API key lets another program use this site’s API as you, with your permissions. Read keys can only read; read-and-write keys can change what you may change. A key is shown once, when you make it.')) + '</p>' +
          '<p class="small muted">' + esc(T('Send it with every request as:')) + ' <code translate="no">Authorization: Bearer hwx_…</code> · <a href="#/help/api">' + esc(T('API reference')) + '</a></p>' +
          '<div class="form-actions"><button class="btn btn-red" id="hp-new" ' + (r.may.keys ? '' : 'disabled') + '>' + I('plus') + T('New API key') + '</button>' +
          (r.may.manage ? '<label class="switch"><input type="checkbox" id="hp-all"' + (all ? ' checked' : '') + '> <span>' + esc(T('Everyone’s keys')) + '</span></label>' : '') + '</div></div>' +
          (rows.length ? '<table class="table hp-keytable"><thead><tr><th>' + esc(T('Name')) + '</th>' + (all ? '<th>' + esc(T('User')) + '</th>' : '') + '<th>' + esc(T('Key')) + '</th><th>' + esc(T('Access')) + '</th><th>' + esc(T('Last used')) + '</th><th>' + esc(T('Expires')) + '</th><th></th></tr></thead><tbody>' +
            rows.map(function (k) {
              var state = k.revoked_at ? '<span class="chip">' + esc(T('Revoked')) + '</span>' : k.expired ? '<span class="chip">' + esc(T('Expired')) + '</span>' : '';
              return '<tr class="' + (k.revoked_at || k.expired ? 'hp-off' : '') + '"><td translate="no"><b>' + esc(k.name) + '</b><br><small class="muted">' + esc(T('Made')) + ' ' + esc(when(k.created_at)) + '</small></td>' +
                (all ? '<td translate="no">' + esc(k.user ? (k.user.name || k.user.email) : '') + '</td>' : '') +
                '<td><code translate="no">' + esc(k.prefix) + '…</code></td>' +
                '<td><span class="chip ' + (k.access === 'write' ? 'dark' : '') + '">' + esc(k.access === 'write' ? T('Read and write') : T('Read only')) + '</span> ' + state + '</td>' +
                '<td>' + esc(when(k.last_used_at)) + (k.last_ip ? '<br><small class="muted" translate="no">' + esc(k.last_ip) + ' · ' + k.uses + '×</small>' : '') + '</td>' +
                '<td>' + (k.expires_at ? esc(when(k.expires_at)) : esc(T('Never'))) + '</td>' +
                '<td>' + (k.revoked_at ? '' : '<button class="btn btn-sm btn-ghost" data-revoke="' + k.id + '">' + I('trash') + T('Revoke') + '</button>') + '</td></tr>';
            }).join('') + '</tbody></table>' : '<div class="card"><p class="muted">' + esc(T('No API keys yet.')) + '</p></div>') + '</div>';
        var n = $('#hp-new', body); if (n) n.addEventListener('click', make);
        var a = $('#hp-all', body); if (a) a.addEventListener('change', function () { App.go('#/help/keys' + (a.checked ? '?all=1' : '')); });
      });
    }
    function make() {
      App.prompt(T('New API key'), [
        { name: 'name', label: T('Name'), required: true, placeholder: T('What uses it, e.g. Accounting link'), hint: T('So you know later what uses this key.') },
        { name: 'access', label: T('Access'), value: 'read', options: [['read', T('Read only')], ['write', T('Read and write')]] },
        { name: 'expires_days', label: T('Expires'), value: '365', options: [['30', T('After 30 days')], ['90', T('After 90 days')], ['365', T('After a year')], ['', T('Never')]] },
      ], T('Make key')).then(function (v) {
        if (!v) return;
        return App.api('POST', '/developer/keys', { name: v.name, access: v.access, expires_days: v.expires_days || null }).then(function (r) {
          var m = App.modal(T('Your new API key'), '<p>' + esc(T('Copy the key now and store it somewhere safe. It is not shown again.')) + '</p>' +
            '<div class="copy hp-newkey"><input readonly value="' + esc(r.key) + '" translate="no"><button class="btn" id="hp-copykey">' + I('copy') + T('Copy') + '</button></div>' +
            '<p class="small muted">' + esc(r.item.access === 'write' ? T('This key can read and change what you may change.') : T('This key can only read.')) + '</p>', { foot: '<button class="btn btn-dark" data-close>' + esc(T('Done')) + '</button>' });
          App.onLeave(function () { m.close(); });   // never left open over another screen
          $('#hp-copykey', m.el).addEventListener('click', function (e) { copy(r.key, e.currentTarget); });
          var inp = $('.hp-newkey input', m.el); inp.addEventListener('focus', function () { inp.select(); });
          return load();
        });
      }).catch(App.fail);
    }
    body.addEventListener('click', function (e) {
      var b = e.target.closest('[data-revoke]');
      if (!b) return;
      App.confirm(T('Revoke this key? Programs that use it stop working at once.'), T('Revoke'), true).then(function (ok) {
        if (ok) App.api('DELETE', '/developer/keys/' + b.getAttribute('data-revoke')).then(function () { App.toast(T('Key revoked')); return load(); }).catch(App.fail);
      });
    });
    return load();
  }

  V.help = { title: 'Help', render: function (c) {
    var args = [].slice.call(arguments, 1), q = args.length && typeof args[args.length - 1] === 'object' ? args.pop() : {};
    if (args[0] === 'api') return reference(c, q);
    if (args[0] === 'keys') return keys(c, q);
    return manual(c, args[0], q);
  } };
})();
