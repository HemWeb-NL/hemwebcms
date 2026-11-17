// Admin screens: Forms (builder + submissions) and the theme editor.
(function () {
  'use strict';
  var App = window.App, $ = App.$, $$ = App.$$, esc = App.esc, V = App.views, I = App.icon;
  var chip = function (t, k) { return '<span class="chip ' + (k || '') + '">' + esc(t) + '</span>'; };
  var saveBtn = function (label) { return '<button class="btn btn-red" data-save>' + esc(label || 'Save') + '</button>'; };
  var when = function (s) { if (!s) return ''; var d = new Date(s.replace(' ', 'T') + 'Z'); return isNaN(d) ? s : d.toLocaleString(); };
  var shown = function (f, v) { return f.type === 'consent' ? (v ? 'Yes' : 'No') : Array.isArray(v) ? v.join(', ') : String(v == null ? '' : v); };

  // =========================== Forms: list ===========================
  V.forms = { title: 'Forms', render: function (c, id, tab) {
    if (id === 'edit' && tab) return builder(c, +tab);
    if (id) return submissions(c, +id);
    var manage = App.can('forms.manage');
    App.setTitle('Forms', manage ? '<button class="btn btn-red" id="new-form">' + I('plus') + 'New form</button>' : '');
    function load() {
      return App.api('GET', '/forms').then(function (r) {
        c.innerHTML = (r.forms.length ? '<table class="table"><thead><tr><th>Form</th><th>Messages</th><th>Last message</th><th></th></tr></thead><tbody>' + r.forms.map(function (f) {
          return '<tr><td><a href="#/forms/' + f.id + '"><b>' + esc(f.name) + '</b></a><div class="small muted mono">' + esc(f.key) + '</div></td><td>' + f.total + (f.unread ? ' ' + chip(f.unread + ' new', 'red') : '') + '</td><td class="small">' + esc(when(f.last_at) || '–') + '</td>' +
            '<td class="actions"><a class="btn btn-sm" href="#/forms/' + f.id + '">' + I('inbox') + 'Messages</a>' + (manage ? '<a class="btn btn-sm" href="#/forms/edit/' + f.id + '">' + I('edit') + 'Build</a><button class="icon-btn" data-del="' + f.id + '" data-name="' + esc(f.name) + '" title="Delete">' + I('trash') + '</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table>' : '<div class="card empty">No forms yet.</div>') +
          '<p class="small muted">Place a form on a page with the <b>Form</b> block in the page editor. Messages are stored here and emailed to you (see the form settings); the email designs are under Email templates.</p>';
      });
    }
    if (manage) $('#new-form').addEventListener('click', function () {
      App.prompt('New form', [{ name: 'name', label: 'Name', required: true, placeholder: 'e.g. Quote request' }, { name: 'template', label: 'Start with', options: [['empty', 'Name and email'], ['contact', 'A copy of the contact form']], value: 'empty' }], 'Create').then(function (v) {
        if (v) App.api('POST', '/forms', v).then(function (r) { App.go('#/forms/edit/' + r.form.id); }).catch(App.fail);
      });
    });
    c.addEventListener('click', function (e) {
      var d = e.target.closest('[data-del]'); if (!d) return;
      App.confirm('Delete the form “' + d.getAttribute('data-name') + '” and all its messages? Pages that show it will show nothing.', 'Delete', true).then(function (ok) { if (ok) App.api('DELETE', '/forms/' + d.getAttribute('data-del')).then(load).catch(App.fail); });
    });
    var onSub = function () { load(); };
    if (App.socket) { App.socket.on('forms:submission', onSub); App.socket.on('forms:changed', onSub); App.onLeave(function () { App.socket && App.socket.off('forms:submission', onSub); App.socket && App.socket.off('forms:changed', onSub); }); }
    return load();
  } };

  // a link to a form that is not on this site: deleted, or from the other copy of the site (test or live), e.g. in an e-mail
  function formGone(c, id) {
    App.setTitle('Forms');
    return App.api('GET', '/forms').then(function (r) {
      c.innerHTML = '<div class="card" style="max-width:720px"><h3 style="margin-top:0">' + 'This form is not on this site' + '</h3>' +
        '<p class="muted">The form may have been deleted. A link in an e-mail or notification can also belong to the other copy of the site (test or live), where the form does exist.</p>' +
        (r.forms.length ? '<div class="label">Forms on this site</div><div class="stack" style="--gap:.35rem;margin:.4rem 0 1rem">' + r.forms.map(function (f) {
          return '<a class="list-item" style="display:flex;align-items:center;gap:.6rem;padding:.55rem .75rem;text-decoration:none;color:inherit" href="#/forms/' + f.id + '"><b translate="no">' + esc(f.name) + '</b><span class="grow"></span><span class="small muted">' + esc(f.total + ' message(s)') + '</span>' + (f.unread ? chip(f.unread + ' new', 'red') : '') + '</a>';
        }).join('') + '</div>' : '') +
        '<a class="btn" href="#/forms">' + I('back') + 'All forms</a></div>';
    });
  }
  var gone = function (c, id) { return function (e) { if (e && e.status === 404) return formGone(c, id); throw e; }; };

  // =========================== Forms: messages ===========================
  function submissions(c, id) {
    var status = '', data;
    function draw() {
      var f = data.form;
      App.setTitle(f.name, '<a class="btn" href="/admin/api/forms/' + f.id + '/export.csv" download>' + I('list') + 'Export (CSV)</a>' + (App.can('forms.manage') ? '<a class="btn" href="#/forms/edit/' + f.id + '">' + I('edit') + 'Build</a>' : ''));
      var first = f.fields.filter(function (x) { return x.type !== 'consent'; }).slice(0, 3);
      c.innerHTML = '<p><a class="btn btn-sm" href="#/forms">' + I('back') + 'All forms</a></p><div class="tabs">' + [['', 'All'], ['new', 'New'], ['read', 'Read'], ['spam', 'Spam']].map(function (t) { return '<button class="' + (t[0] === status ? 'on' : '') + '" data-st="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>' +
        (data.submissions.length ? '<table class="table subs"><thead><tr><th>Received</th>' + first.map(function (x) { return '<th>' + esc(x.label) + '</th>'; }).join('') + '<th>Status</th><th></th></tr></thead><tbody>' + data.submissions.map(function (s) {
          return '<tr class="' + (s.status === 'new' ? 'is-new' : '') + '" data-open="' + s.id + '"><td class="small">' + esc(when(s.created_at)) + '<div class="muted">' + esc(s.page || '') + '</div></td>' + first.map(function (x) { var v = shown(x, s.data[x.name]); return '<td>' + esc(v.length > 80 ? v.slice(0, 80) + '…' : v) + '</td>'; }).join('') +
            '<td>' + (s.status === 'new' ? chip('New', 'red') : s.status === 'spam' ? chip('Spam') : chip('Read', 'ok')) + '</td><td class="actions"><button class="btn btn-sm" data-open="' + s.id + '">Open</button></td></tr>';
        }).join('') + '</tbody></table>' : '<div class="card empty">No messages' + (status ? ' with this status' : ' yet') + '.</div>');
    }
    function load() { return App.api('GET', '/forms/' + id + '/submissions' + (status ? '?status=' + status : '')).then(function (r) { data = r; draw(); }); }
    function open(sid) {
      var s = data.submissions.find(function (x) { return x.id === sid; }); if (!s) return;
      var email = data.form.fields.find(function (x) { return x.type === 'email' && s.data[x.name]; });
      var body = '<dl class="answers">' + data.form.fields.map(function (x) { return '<dt>' + esc(x.label) + '</dt><dd>' + esc(shown(x, s.data[x.name])) + '</dd>'; }).join('') + '</dl><p class="small muted">' + esc(when(s.created_at)) + (s.page ? ' · ' + esc(s.page) : '') + '</p>';
      var m = App.modal('Message', body, { wide: true, foot: '<button class="btn btn-ghost" data-act="delete">' + I('trash') + 'Delete</button><button class="btn" data-act="' + (s.status === 'spam' ? 'read' : 'spam') + '">' + (s.status === 'spam' ? 'Not spam' : 'Spam') + '</button><button class="btn" data-act="new">Mark as unread</button><span class="grow"></span>' + (email ? '<a class="btn btn-red" href="mailto:' + esc(s.data[email.name]) + '?subject=' + encodeURIComponent('Re: ' + data.form.name) + '">' + I('send') + 'Reply</a>' : '') });
      if (s.status === 'new') App.api('PUT', '/forms/' + id + '/submissions/' + sid, { status: 'read' }).then(function () { s.status = 'read'; draw(); }).catch(function () {});
      m.el.addEventListener('click', function (e) {
        var b = e.target.closest('[data-act]'); if (!b) return;
        var act = b.getAttribute('data-act');
        if (act === 'delete') return App.confirm('Delete this message?', 'Delete', true).then(function (ok) { if (ok) App.api('DELETE', '/forms/' + id + '/submissions/' + sid).then(function () { m.close(); load(); }).catch(App.fail); });
        App.api('PUT', '/forms/' + id + '/submissions/' + sid, { status: act }).then(function () { m.close(); load(); }).catch(App.fail);
      });
    }
    c.addEventListener('click', function (e) {
      var t = e.target.closest('[data-st]'); if (t) { status = t.getAttribute('data-st'); load(); return; }
      var o = e.target.closest('[data-open]'); if (o) open(+o.getAttribute('data-open'));
    });
    var onSub = function (m) { if (m && m.form === id) load(); };
    if (App.socket) { App.socket.on('forms:submission', onSub); App.onLeave(function () { App.socket && App.socket.off('forms:submission', onSub); }); }
    return load().catch(gone(c, id));
  }

  // =========================== Forms: builder (shared live document) ===========================
  function builder(c, id) {
    return App.api('GET', '/forms/' + id).catch(function (e) { if (e && e.status === 404) { formGone(c, id); return null; } throw e; }).then(function (r) {
      if (!r) return;
      var form = r.form, types = r.types;
      App.setTitle('Build: ' + form.name, '<div class="presence" id="fb-people"></div><a class="btn" href="#/forms/' + form.id + '">' + I('inbox') + 'Messages</a>' + saveBtn());
      c.innerHTML = '<p><a class="btn btn-sm" href="#/forms">' + I('back') + 'All forms</a></p><div class="builder"><div class="card" id="fb-form"></div><div class="builder-preview"><div class="card"><h3>Preview</h3><p class="small muted">This is how the form looks on your site. Place it on a page with the Form block.</p><div id="fb-preview" class="site-preview"></div></div></div></div>';
      var fields = [
        { name: 'name', type: 'text', label: 'Name of the form' },
        { name: 'fields', type: 'list', label: 'Fields', max: 40, fields: [
          { name: 'label', type: 'text', label: 'Question / label' },
          { name: 'type', type: 'select', label: 'Type', options: types },
          { name: 'required', type: 'checkbox', label: 'Required' },
          { name: 'width', type: 'select', label: 'Width', options: [['full', 'Full width'], ['half', 'Half (two next to each other)']] },
          { name: 'options', type: 'textarea', label: 'Choices, one per line (dropdown, choose one, choose several)' },
          { name: 'placeholder', type: 'text', label: 'Example text in the field' },
          { name: 'help', type: 'text', label: 'Help text below the field' },
        ] },
        { name: '_after', type: 'html', html: '<h3 style="margin:1.25rem 0 .25rem">After sending</h3>' },
        { name: 'submit_label', path: ['settings', 'submit_label'], type: 'text', label: 'Text on the send button' },
        { name: 'success_message', path: ['settings', 'success_message'], type: 'textarea', label: 'Thank-you message' },
        { name: 'redirect', path: ['settings', 'redirect'], type: 'text', label: 'Or go to this page (optional)', placeholder: '/thank-you' },
        { name: 'store', path: ['settings', 'store'], type: 'checkbox', label: 'Keep the messages in the CMS' },
        { name: 'notify', path: ['settings', 'notify'], type: 'checkbox', label: 'Email me every message' },
        { name: 'notify_to', path: ['settings', 'notify_to'], type: 'text', label: 'Send to', placeholder: 'Empty = the notification address from the SMTP settings', hint: 'Several addresses: separate with commas.' },
        { name: 'subject', path: ['settings', 'subject'], type: 'text', label: 'Subject of that email', hint: '{{form.name}} and {{submission.name}} are filled in.' },
        { name: 'confirm', path: ['settings', 'confirm'], type: 'checkbox', label: 'Send the visitor a confirmation (needs an email field)' },
      ];
      var values = { name: form.name, fields: form.fields, settings: form.settings };
      var preview = App.debounce(function (st) {
        App.api('POST', '/forms/preview', { fields: st.fields, settings: st.settings }, { quiet: true }).then(function (x) { var p = $('#fb-preview'); if (p) p.innerHTML = x.html; }).catch(function () {});
      }, 250);
      return App.liveFields('form:form-builder:' + form.id, $('#fb-form', c), fields, values, { avatars: '#fb-people', change: function (st) { preview(st); } }).then(function (f) {
        preview(f.live.state);
        $('[data-save]').addEventListener('click', function (e) {
          var v = f.data();
          App.busy(e.currentTarget, App.api('PUT', '/forms/' + form.id, { name: v.name, fields: v.fields, settings: v.settings }).then(function (res) {
            f.saved({ name: res.form.name, fields: res.form.fields, settings: res.form.settings }); App.toast('Form saved'); App.setTitle('Build: ' + res.form.name);
          }).catch(App.fail));
        });
      });
    });
  }

  // =========================== Theme editor ===========================
  var TOKEN = { accent: 'accent', accent2: 'accent2', btn_text: 'btn_text', link: 'accent_text', page: 'page', surface: 'surface', card: 'card', ink: 'ink', muted: 'muted', line: 'line', slab: 'slab', dark: 'dark',
    hero_bg: 'hero_bg', hero_bg2: 'hero_bg2', hero_ink: 'hero_ink', band_bg: 'band_bg', band_ink: 'band_ink', head_bg: 'surface', head_ink: 'ink', foot_bg: 'dark', foot_ink: 'on_dark_muted', announce_bg: '', announce_ink: '' };
  V['theme-editor'] = { title: 'Theme editor', render: function (c) {
    return App.api('GET', '/themes/custom').then(function (r) {
      var tokens = r.tokens, lastFx = null;
      // one look of its own (a site's own theme): no themes to choose from; the editor edits that look, and can put it back
      var only = r.presets.length < 2 ? r.presets[0] : null;
      App.setTitle(only ? 'Theme' : 'Theme editor', '<div class="presence" id="te-people"></div>' + (only ? '<button class="btn" id="te-reset" title="' + esc(App.t('Puts back the colours, fonts and sizes of {}; save to use them on your site', only.name)) + '">' + I('history') + 'Back to the original</button>' : '<a class="btn" href="#/themes">' + I('back') + 'Themes</a>') + saveBtn(r.active ? 'Save' : 'Save and use on my site'));
      c.innerHTML = '<div class="theme-editor"><div class="te-panel card" id="te-form"></div><div class="te-stage"><div class="row te-bar"><div class="seg" id="te-dev"><button class="on" data-w="100%">' + I('desktop') + '</button><button data-w="820px">' + I('tablet') + '</button><button data-w="400px">' + I('mobile') + '</button></div>' +
        '<select id="te-page" aria-label="Page to preview"></select><span class="grow"></span><span class="small muted" id="te-state"></span></div><div class="te-frame-wrap"><iframe id="te-frame" title="Preview of your site" src="/?cms_theme=' + (r.active ? 'custom' : esc(r.custom.base)) + '"></iframe></div><div class="card te-checks" id="te-checks"></div></div></div>';
      App.loadPageList().then(function (pages) {
        $('#te-page').innerHTML = pages.filter(function (p) { return p.path; }).map(function (p) { return '<option value="' + esc(p.path) + '">' + esc(p.label) + '</option>'; }).join('');
      });
      var opt = function (k) { return r.options[k]; };
      var colour = function (k, label) { return { name: k, path: !r.editor && (k === 'accent' || k === 'accent2') ? ['spec', k] : ['spec', 'colors', k], type: 'color', label: label, clearable: true, placeholder: tokens[TOKEN[k] || k] || '' }; };
      var head = function (t, sub) { return { name: '_' + t, type: 'html', html: '<h3 class="te-h">' + esc(t) + '</h3>' + (sub ? '<p class="small muted" style="margin:0 0 .5rem">' + esc(sub) + '</p>' : '') }; };
      // a theme with its own editor fields (presetsLib.EDITOR): those, after its colours
      var own = function () {
        var first = function (t, sub) { var h = head(t, sub); h.html = h.html.replace('class="te-h"', 'class="te-h te-h--first"'); return h; };
        return (only ? [first('Colours', 'Empty = the theme’s own colour.')] : [
          { name: 'base', type: 'select', label: 'Start from a theme', options: r.presets.map(function (p) { return [p.id, p.name]; }), hint: 'Choosing another theme replaces the style choices below with that theme’s.' },
          head('Colours', 'Empty = the colour of the theme you start from.'),
        ]).concat(r.colors.map(function (x) { return colour(x[0], x[1]); })).concat(r.editor.map(function (f) {
          if (f.heading) return head(f.heading);
          return { name: f.name, path: ['spec', f.name], type: f.type, label: f.label, options: f.options, hint: f.hint };
        }));
      };
      var fields = function () {
        if (r.editor) return own();
        return [
          { name: 'base', type: 'select', label: 'Start from a theme', options: r.presets.map(function (p) { return [p.id, p.name]; }), hint: 'Choosing another theme replaces the style choices below with that theme’s.' },
          head('Colours', 'Empty = the colour that fits the theme. Text colours are kept readable automatically.'),
        ].concat(r.colors.map(function (x) { return colour(x[0], x[1]); })).concat([
          head('Style'),
          { name: 'mode', path: ['spec', 'mode'], type: 'select', label: 'Base palette', options: opt('mode') },
          { name: 'fx', path: ['spec', 'fx'], type: 'select', label: 'Hero effect', options: opt('fx') },
          { name: 'layout', path: ['spec', 'layout'], type: 'select', label: 'Hero layout', options: opt('layout') },
          { name: 'tone', path: ['spec', 'tone'], type: 'select', label: 'Hero and closing band', options: opt('tone') },
          { name: 'edge', path: ['spec', 'edge'], type: 'select', label: 'Section edges', options: opt('edge') },
          { name: 'cards', path: ['spec', 'cards'], type: 'select', label: 'Cards', options: opt('cards') },
          { name: 'buttons', path: ['spec', 'buttons'], type: 'select', label: 'Buttons', options: opt('buttons') },
          { name: 'header', path: ['spec', 'header'], type: 'select', label: 'Header', options: opt('header') },
          { name: 'reveal', path: ['spec', 'reveal'], type: 'select', label: 'Scroll animation', options: opt('reveal') },
          { name: 'deco', path: ['spec', 'deco'], type: 'select', label: 'Backdrop decoration', options: opt('deco') },
          head('Text'),
          { name: 'fonts', path: ['spec', 'fonts'], type: 'select', label: 'Fonts (headings + text)', options: opt('fonts') },
          { name: 'font_size', path: ['spec', 'font_size'], type: 'select', label: 'Text size', options: [['', 'Theme default (17px)'], ['15', 'Small (15px)'], ['16', '16px'], ['17', '17px'], ['18', '18px'], ['19', 'Large (19px)'], ['20', 'Extra large (20px)']] },
          { name: 'heading_scale', path: ['spec', 'heading_scale'], type: 'select', label: 'Heading size', options: [['', 'Theme default'], ['0.8', 'Smaller'], ['0.9', 'A bit smaller'], ['1.1', 'A bit larger'], ['1.2', 'Larger'], ['1.35', 'Much larger']] },
          { name: 'upper', path: ['spec', 'upper'], type: 'checkbox', label: 'Headings in capitals' },
          head('Shape and size'),
          { name: 'radius', path: ['spec', 'radius'], type: 'number', label: 'Corner rounding of cards (px, 0–40)' },
          { name: 'btn_radius', path: ['spec', 'btn_radius'], type: 'select', label: 'Button corners', options: [['', 'As the button style'], ['0', 'Square'], ['6', 'Slightly rounded'], ['12', 'Rounded'], ['40', 'Pill']] },
          { name: 'width', path: ['spec', 'width'], type: 'select', label: 'Content width', options: [['', 'Theme default'], ['960', 'Narrow (960px)'], ['1080', '1080px'], ['1280', 'Wide (1280px)'], ['1440', 'Extra wide (1440px)']] },
          head('Readability'),
          { name: 'auto_contrast', path: ['spec', 'auto_contrast'], type: 'checkbox', label: 'Keep text readable automatically (WCAG AA)' },
          head('Advanced'),
          { name: 'css', path: ['spec', 'css'], type: 'code', label: 'Own CSS', hint: 'Added after the theme. For example: .site-head { border-bottom: 3px solid var(--red); }' },
        ]);
      };
      var frame = $('#te-frame', c);
      var apply = App.debounce(function (st) {
        $('#te-state').textContent = 'Updating…';
        var body = { custom: st };
        App.api('POST', '/themes/custom/preview', body, { quiet: true }).then(function (x) {
          tokens = x.tokens;
          $$('input[type=text][placeholder]', $('#te-form')).forEach(function (inp) {
            var path = JSON.parse(inp.getAttribute('data-p') || '[]'), k = path[path.length - 1];
            var tk = TOKEN[k] !== undefined && tokens[TOKEN[k]] ? TOKEN[k] : r.editor && tokens[k] ? k : null;
            if (tk) { inp.placeholder = tokens[tk]; var pk = inp.previousElementSibling; if (pk && pk.type === 'color' && !inp.value) pk.value = tokens[tk]; }
          });
          $('#te-checks').innerHTML = '<h3>Readable text</h3><ul class="te-check-list">' + x.checks.map(function (k) {
            return '<li class="' + (k.ok ? 'ok' : 'bad') + '"><span class="sw" style="background:' + esc(k.bg) + ';color:' + esc(k.fg) + '">Aa</span><span class="grow">' + esc(k.label) + '</span><b>' + k.ratio + ':1</b> ' + (k.ok ? chip('OK', 'ok') : chip('Too low', 'red')) + '</li>';
          }).join('') + '</ul><p class="small muted">4.5:1 or more is needed for normal text (WCAG AA).</p>';
          // canvas effects read the theme once: reload the preview when the effect or the accent changes
          var fx = (x.classes.match(/\bfx-[a-z]+/) || [''])[0] + '|' + x.tokens.accent + '|' + x.tokens.accent2;
          var doc = frame.contentDocument;
          if (!doc || !doc.body) return;
          if (lastFx !== null && fx !== lastFx) { lastFx = fx; reload(); }
          lastFx = fx;
          var style = doc.getElementById('theme-preset'); if (style) style.textContent = x.css;
          var keep = doc.body.className.split(/\s+/).filter(function (cl) { return /^(tpl-|is-|js)/.test(cl); });
          doc.body.className = keep.concat(x.classes.split(' ')).join(' ');
          $('#te-state').textContent = 'Preview (not saved yet)';
        }).catch(function (e) { $('#te-state').textContent = e.message; });
      }, 120);
      // the preview shows the unsaved theme: the server renders the saved one, this page swaps in the new CSS
      var b64 = function (o) { var bytes = new TextEncoder().encode(JSON.stringify(o)), bin = ''; bytes.forEach(function (x) { bin += String.fromCharCode(x); }); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
      var srcFor = function (path) {
        var st = live ? JSON.parse(JSON.stringify(live.state)) : r.custom;
        if (st.spec) delete st.spec.css;
        return (path || '/') + '?cms_theme=custom&cms_custom=' + b64(st);
      };
      var reload = App.debounce(function () { lastFx = null; var u = new URL(frame.contentWindow.location.href); frame.src = srcFor(u.pathname); }, 700);
      frame.addEventListener('load', function () { lastFx = null; if (live) apply(live.state); });
      $('#te-dev').addEventListener('click', function (e) { var b = e.target.closest('[data-w]'); if (!b) return; $$('#te-dev button').forEach(function (x) { x.classList.toggle('on', x === b); }); frame.style.width = b.getAttribute('data-w'); });
      $('#te-page').addEventListener('change', function (e) { lastFx = null; frame.src = srcFor(e.target.value); });
      var live = null;
      return App.liveFields('form:theme-editor', $('#te-form', c), fields, r.custom, {
        avatars: '#te-people',
        change: function (st) { apply(st); },
        // a new starting theme (chosen by this user): take over its style choices
        drawn: function (inner) {
          var sel = $('select[data-p=\'["base"]\']', inner);
          if (sel) sel.addEventListener('change', function () {
            var p = r.presets.find(function (x) { return x.id === sel.value; });
            if (p && live) setTimeout(function () { live.set(['spec'], Object.assign({}, p.spec, { colors: {}, auto_contrast: true, css: (live.state.spec && live.state.spec.css) || '' })).catch(function () {}); }, 30);
          });
        },
      }).then(function (f) {
        live = f.live;
        apply(live.state);
        // back to the original: the theme's own colours, fonts and sizes (own CSS is kept); saving puts it on the site
        var reset = $('#te-reset');
        if (reset) reset.addEventListener('click', function () {
          live.set(['base'], only.id).then(function () { return live.set(['spec'], Object.assign({}, only.spec, { colors: {}, css: (live.state.spec && live.state.spec.css) || '' })); })
            .then(function () { App.toast(App.t('The original colours of {} are back: save to use them on your site', only.name)); }).catch(App.fail);
        });
        $('[data-save]').addEventListener('click', function (e) {
          var st = f.data();
          App.busy(e.currentTarget, App.api('PUT', '/themes/custom', { custom: st }).then(function (x) {
            f.saved(x.custom); App.toast('Your theme is saved and live on your site'); App.setTitle(only ? 'Theme' : 'Theme editor', undefined);
            var b = $('[data-save]'); if (b) b.textContent = 'Save';
            $('#te-state').textContent = 'Saved';
          }).catch(App.fail));
        });
      });
    });
  } };
})();
