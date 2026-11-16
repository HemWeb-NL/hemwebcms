// First-run setup wizard. Desktop: an accordion where finished steps fold into a summary.
// Mobile: one step at a time with a progress bar. Nothing is stored until "Install" is pressed.
(function () {
  'use strict';
  var App = window.App, $ = App.$, $$ = App.$$, esc = App.esc;
  var S = {
    code: '', admin: { name: '', email: '', password: '', again: '' },
    site: { name: '', tagline: '', language: 'en', public_url: location.origin.indexOf('localhost') >= 0 ? '' : location.origin, email: '', phone: '', address: '', hours: '' },
    theme_preset: '', content: 'example', modules: {}, mail: { transport: 'log', host: '', port: 587, security: 'starttls', user: '', pass: '', from_email: '', from_name: '' },
    shop: { test_key: '', live_key: '' }, analytics: { builtin: true, ga_id: '' },
  };
  var info, open = 0, done = {}, filter = 'All';

  function field(label, name, val, o) {
    o = o || {};
    return '<label class="field' + (o.full ? ' full' : '') + '"><span>' + esc(label) + (o.req ? ' <b style="color:var(--red)">*</b>' : '') + '</span>' +
      (o.area ? '<textarea data-s="' + name + '" rows="2"' + (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') + '>' + esc(val) + '</textarea>' : '<input data-s="' + name + '" type="' + (o.type || 'text') + '" value="' + esc(val) + '"' + (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') + (o.auto ? ' autocomplete="' + o.auto + '"' : '') + (o.req ? ' required' : '') + '>') +
      (o.hint ? '<small>' + o.hint + '</small>' : '') + '</label>';
  }
  function choice(name, value, current, title, text) {
    return '<label class="choice' + (current === value ? ' on' : '') + '"><input type="radio" name="' + name + '" value="' + esc(value) + '"' + (current === value ? ' checked' : '') + '><b>' + esc(title) + '</b><span>' + esc(text) + '</span></label>';
  }
  function strength(pw) {
    var s = 0; if (pw.length >= 10) s++; if (pw.length >= 14) s++; if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++; if (/\d/.test(pw)) s++; if (/[^\w]/.test(pw)) s++;
    return Math.min(4, s);
  }
  var shopOn = function () { return S.modules.shop !== false; };
  // Installed by HemWeb: the setup code comes from the welcome link, the mail server is already there,
  // and after installing, the owner can set the site up together with Claude.
  var managed = function () { return !!(info && info.hemweb && info.hemweb.managed); };

  var STEPS = [
    { id: 'code', title: 'Welcome', body: function () {
        return '<p>Welcome to <b>Hemweb CMS ' + esc(info.version) + '</b>. This wizard sets up your website in a few minutes. You can change everything later.</p>' +
          '<p class="muted small">To prove you own this server, enter the setup code from the server log (it is also saved in <span class="mono">data/setup-code.txt</span>).</p>' +
          field('Setup code', 'code', S.code, { ph: 'XXXXX-XXXXX', req: true, auto: 'off' });
      },
      check: function () { if (!managed() && !/^[0-9A-F]{5}-?[0-9A-F]{5}$/i.test(S.code.trim())) return Promise.reject(new Error('Enter the 10-character setup code')); return App.api('POST', '/setup/verify', { code: S.code }, { quiet: true }); },
      sum: function () { return 'Setup code accepted'; } },
    { id: 'account', title: 'Your account', body: function () {
        return '<div class="form-grid">' + field('Your name', 'admin.name', S.admin.name, { auto: 'name' }) + field('Email address', 'admin.email', S.admin.email, { type: 'email', req: true, auto: 'username' }) +
          field('Password', 'admin.password', S.admin.password, { type: 'password', req: true, auto: 'new-password', hint: 'At least 10 characters. It is hashed in this browser before it is sent.' }) +
          field('Repeat password', 'admin.again', S.admin.again, { type: 'password', req: true, auto: 'new-password' }) +
          '<div class="full"><div class="meter-bar"><i data-strength style="width:' + strength(S.admin.password) * 25 + '%"></i></div></div></div>';
      },
      check: function () {
        var a = S.admin;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email)) return Promise.reject(new Error('Enter a valid email address'));
        if (a.password.length < 10) return Promise.reject(new Error('Use at least 10 characters for your password'));
        if (a.password.toLowerCase() === a.email.toLowerCase()) return Promise.reject(new Error('Do not use your email address as password'));
        if (a.password !== a.again) return Promise.reject(new Error('The passwords do not match'));
        return Promise.resolve();
      },
      sum: function () { return esc(S.admin.name || S.admin.email) + ' · administrator'; } },
    { id: 'site', title: 'Your website', body: function () {
        return '<div class="form-grid">' + field('Website name', 'site.name', S.site.name, { req: true, ph: 'Bakery de Vries' }) + field('Tagline', 'site.tagline', S.site.tagline, { ph: 'Fresh bread every morning' }) +
          '<label class="field"><span>Language of the website</span><select data-s="site.language">' + [['en', 'English'], ['nl', 'Dutch'], ['de', 'German']].map(function (l) { return '<option value="' + l[0] + '"' + (S.site.language === l[0] ? ' selected' : '') + '>' + l[1] + '</option>'; }).join('') + '</select></label>' +
          field('Public address', 'site.public_url', S.site.public_url, { type: 'url', ph: 'https://www.example.com', hint: 'Leave empty while testing locally.' }) +
          field('Contact email', 'site.email', S.site.email, { type: 'email' }) + field('Phone', 'site.phone', S.site.phone, { type: 'tel' }) + field('Address', 'site.address', S.site.address, { area: true, full: true, hint: 'Your email, phone and address appear in the footer, on the contact page and on the map. You can change them later under Settings.' }) + field('Opening hours (optional)', 'site.hours', S.site.hours, { area: true, full: true, ph: 'Mon–Fri 9:00–17:00' }) + '</div>';
      },
      check: function () {
        if (!S.site.name.trim()) return Promise.reject(new Error('Give your website a name'));
        if (S.site.public_url && !/^https?:\/\/[^\s/]+$/.test(S.site.public_url.replace(/\/$/, ''))) return Promise.reject(new Error('The address must look like https://www.example.com'));
        return Promise.resolve();
      },
      sum: function () { return esc(S.site.name) + (S.site.public_url ? ' · ' + esc(S.site.public_url) : ''); } },
    { id: 'theme', title: 'Choose a theme', body: function () {
        var styles = ['All', 'Light', 'Cool', 'Warm', 'Dark'];
        var list = info.presets.filter(function (p) { return filter === 'All' || p.traits.mode === filter.toLowerCase(); });
        return '<p class="muted small" style="margin-top:0">50 themes in the same family. You can switch at any time under Themes, with a live preview of your own pages.</p><div class="tabs">' + styles.map(function (s) { return '<button type="button" class="' + (s === filter ? 'on' : '') + '" data-filter="' + esc(s) + '">' + esc(s) + '</button>'; }).join('') + '</div>' +
          '<div class="theme-grid compact">' + list.map(function (p) { return App.themeCard(p, S.theme_preset); }).join('') + '</div>';
      },
      check: function () { return Promise.resolve(); },
      sum: function () { var p = info.presets.find(function (x) { return x.id === S.theme_preset; }); return p ? esc(p.name) : ''; } },
    { id: 'content', title: 'Start with', body: function () {
        return '<div class="choices">' + choice('content', 'example', S.content, 'Example website', 'Pages with subpages, a menu, a footer, a shop with three products and FAQ. Replace the text with your own.') +
          choice('content', 'empty', S.content, 'Empty website', 'Only a home page, a menu and a footer. Build the rest yourself.') + '</div>';
      },
      check: function () { return Promise.resolve(); }, sum: function () { return S.content === 'example' ? 'Example website' : 'Empty website'; } },
    { id: 'features', title: 'Features', body: function () {
        return '<div class="stack">' + info.modules.map(function (m) {
          return '<label class="switch-row"><span class="grow"><b>' + esc(m.name) + '</b><small>' + esc(m.description) + '</small></span><span class="switch"><input type="checkbox" data-mod="' + esc(m.id) + '"' + (S.modules[m.id] !== false ? ' checked' : '') + '></span></label>';
        }).join('') + '<p class="muted small">Pages, navigation, fixed blocks, media, users and roles, sign-in with Google, Microsoft, Apple or Firebase, and live collaboration are always included.</p></div>';
      },
      check: function () { return Promise.resolve(); },
      sum: function () { var on = info.modules.filter(function (m) { return S.modules[m.id] !== false; }).map(function (m) { return m.name; }); return on.length ? esc(on.join(', ')) : 'Core features only'; } },
    { id: 'mail', title: 'Email', optional: true, when: function () { return !(managed() && info.hemweb.mail); }, body: function () {
        return '<div class="choices">' + choice('mail.transport', 'log', S.mail.transport, 'Set up later', 'Emails are kept in the mail log until you add SMTP settings.') + choice('mail.transport', 'smtp', S.mail.transport, 'Send with SMTP', 'Order confirmations and notifications are sent right away.') + '</div>' +
          (S.mail.transport === 'smtp' ? '<div class="form-grid" style="margin-top:1rem">' + field('SMTP server', 'mail.host', S.mail.host, { ph: 'smtp.example.com', req: true }) + field('Port', 'mail.port', S.mail.port, { type: 'number' }) +
            '<label class="field"><span>Encryption</span><select data-s="mail.security">' + [['starttls', 'STARTTLS (587)'], ['tls', 'TLS (465)'], ['none', 'None']].map(function (o) { return '<option value="' + o[0] + '"' + (S.mail.security === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
            field('User name', 'mail.user', S.mail.user, { auto: 'off' }) + field('Password', 'mail.pass', S.mail.pass, { type: 'password', auto: 'new-password' }) + field('Sender address', 'mail.from_email', S.mail.from_email, { type: 'email' }) + '</div>' : '');
      },
      check: function () { if (S.mail.transport === 'smtp' && !/^[a-z0-9.-]+$/i.test(S.mail.host)) return Promise.reject(new Error('Enter the SMTP server name')); return Promise.resolve(); },
      sum: function () { return S.mail.transport === 'smtp' ? 'SMTP via ' + esc(S.mail.host) : 'Later'; } },
    { id: 'payments', title: 'Payments with Mollie', optional: true, when: shopOn, body: function () {
        return '<p class="muted small" style="margin-top:0">Find your API keys in the Mollie dashboard under Developers → API keys. Start with the test key; customers are not charged in test mode.</p><div class="form-grid">' +
          field('Test API key', 'shop.test_key', S.shop.test_key, { ph: 'test_…', auto: 'off' }) + field('Live API key (optional)', 'shop.live_key', S.shop.live_key, { ph: 'live_…', auto: 'off' }) + '</div>';
      },
      check: function () {
        if (S.shop.test_key && !/^test_\w{10,}$/.test(S.shop.test_key.trim())) return Promise.reject(new Error('A Mollie test key starts with test_'));
        if (S.shop.live_key && !/^live_\w{10,}$/.test(S.shop.live_key.trim())) return Promise.reject(new Error('A Mollie live key starts with live_'));
        return Promise.resolve();
      },
      sum: function () { return S.shop.test_key || S.shop.live_key ? 'Mollie connected (' + (S.shop.live_key ? 'test + live' : 'test') + ')' : 'Later'; } },
    { id: 'analytics', title: 'Statistics', optional: true, when: function () { return S.modules.analytics !== false; }, body: function () {
        return '<label class="switch-row"><span class="grow"><b>Built-in statistics</b><small>Cookieless and privacy friendly: no consent banner needed.</small></span><span class="switch"><input type="checkbox" data-s="analytics.builtin"' + (S.analytics.builtin ? ' checked' : '') + '></span></label>' +
          '<div class="form-grid" style="margin-top:1rem">' + field('Google Analytics 4 measurement ID (optional)', 'analytics.ga_id', S.analytics.ga_id, { ph: 'G-XXXXXXXXXX', full: true, hint: 'Google Analytics only loads after a visitor accepts it in the cookie banner.' }) + '</div>';
      },
      check: function () { if (S.analytics.ga_id && !/^G-[A-Z0-9]{4,15}$/i.test(S.analytics.ga_id.trim())) return Promise.reject(new Error('A GA4 measurement ID looks like G-ABC123XYZ')); return Promise.resolve(); },
      sum: function () { return [S.analytics.builtin ? 'Built-in' : '', S.analytics.ga_id ? 'Google Analytics' : ''].filter(Boolean).join(' + ') || 'Off'; } },
    { id: 'review', title: 'Review and install', body: function () {
        return '<dl class="review">' + steps().slice(1, -1).map(function (s) { return '<dt>' + esc(s.title) + '</dt><dd>' + s.sum() + '</dd>'; }).join('') + '</dl>' +
          '<p class="muted small">Next to the site you can sign in at <b>/admin</b>. Login with Google, Microsoft, Apple or Firebase can be added under Login providers.</p>';
      },
      check: function () { return Promise.resolve(); }, last: true },
  ];
  function steps() { return STEPS.filter(function (s) { return !s.when || s.when(); }); }

  function draw() {
    var list = steps(), cur = list[open];
    var pct = Math.round(open / (list.length - 1) * 100);
    $('#app').innerHTML = '<div class="setup"><aside class="setup-side"><div class="setup-brand"><img src="/admin/assets/logo.svg" alt=""><div><b>Hemweb CMS</b><small>Setup · version ' + esc(info.version) + '</small></div></div>' +
      '<h1>Let’s set up your website</h1><p>About five minutes. Optional steps can be skipped and filled in later from the CMS.</p>' +
      '<ol class="setup-mini">' + list.map(function (s, i) { return '<li class="' + (i === open ? 'on' : done[s.id] ? 'done' : '') + '">' + esc(s.title) + '</li>'; }).join('') + '</ol></aside>' +
      '<main class="setup-main"><div class="setup-progress" aria-hidden="true"><span>Step ' + (open + 1) + ' of ' + list.length + ' · ' + esc(cur.title) + '</span><div class="bar"><i style="width:' + pct + '%"></i></div></div>' +
      '<ol class="acc">' + list.map(function (s, i) {
        var st = i === open ? 'open' : done[s.id] ? 'done' : 'todo';
        return '<li class="acc-step ' + st + '" data-i="' + i + '"><button type="button" class="acc-head" aria-expanded="' + (i === open) + '"' + (st === 'todo' ? ' disabled' : '') + ' aria-controls="acc-' + s.id + '">' +
          '<span class="num">' + (st === 'done' ? '✓' : i + 1) + '</span><span class="t">' + esc(s.title) + '</span>' + (s.optional ? '<span class="chip">Optional</span>' : '') +
          '<span class="sum">' + (st === 'done' && s.sum ? s.sum() : '') + '</span></button>' +
          '<div class="acc-body" id="acc-' + s.id + '" role="region"><div class="acc-inner">' + (i === open ? s.body() + '<p class="form-error" data-err hidden></p><div class="acc-actions">' +
            (i > 0 ? '<button type="button" class="btn" data-back>Back</button>' : '') + '<span class="grow"></span>' + (s.optional ? '<button type="button" class="btn btn-ghost" data-skip>Skip for now</button>' : '') +
            '<button type="button" class="btn btn-red" data-next>' + (s.last ? 'Install Hemweb CMS' : 'Continue') + '</button></div>' : '') + '</div></div></li>';
      }).join('') + '</ol></main></div>';
    var body = $('.acc-step.open .acc-body');
    var f = body && $('input:not([type=radio]):not([type=checkbox]), select', body); if (f && open > 0) f.focus({ preventScroll: true });
    if (open === 0 && f) f.focus();
    var openEl = $('.acc-step.open'); if (openEl && window.innerWidth > 1024 && open > 0) openEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function set(path, v) { var k = path.split('.'), o = S; k.slice(0, -1).forEach(function (x) { o = o[x]; }); o[k[k.length - 1]] = v; }

  function go(i) { open = i; draw(); window.scrollTo({ top: 0, behavior: window.innerWidth <= 1024 ? 'smooth' : 'auto' }); }
  function next(skip) {
    var list = steps(), s = list[open], err = $('[data-err]');
    if (skip) { if (s.id === 'mail') S.mail.transport = 'log'; if (s.id === 'payments') S.shop = { test_key: '', live_key: '' }; if (s.id === 'analytics') S.analytics.ga_id = ''; }
    var btn = $('[data-next]');
    App.busy(btn, (skip ? Promise.resolve() : s.check()).then(function () {
      done[s.id] = true;
      if (s.last) return install();
      go(Math.min(open + 1, steps().length - 1));
    }).catch(function (e) { err.textContent = e.message; err.hidden = false; }));
  }
  function install() {
    var btn = $('[data-next]'); btn.textContent = 'Installing…';
    return App.api('GET', '/auth/params', undefined, { quiet: true }).then(function (params) { return HemwebHash(S.admin.password, params); }).then(function (hash) {
      var mods = {}; info.modules.forEach(function (m) { mods[m.id] = S.modules[m.id] !== false; });
      return App.api('POST', '/setup/finish', { code: S.code, admin: { name: S.admin.name, email: S.admin.email, hash: hash }, site: S.site, theme_preset: S.theme_preset, content: S.content, modules: mods, mail: S.mail, shop: S.shop, analytics: S.analytics }, { quiet: true });
    }).then(function (r) {
      S.admin.password = S.admin.again = S.mail.pass = '';
      App.csrf = r.csrf;
      if (managed() && info.hemweb.chat) return showChat();
      ready();
    });
  }

  function ready() {
      $('#app').innerHTML = '<div class="login"><div class="login-card" style="text-align:center"><div style="font-size:2.5rem">🎉</div><h2>' + esc(S.site.name) + ' is ready</h2><p class="muted">You are signed in as ' + esc(S.admin.email) + '.</p>' +
        '<div class="row" style="justify-content:center;margin-top:1rem"><a class="btn" href="/" target="_blank" rel="noopener">View website</a><button class="btn btn-red" id="go-cms">Open the CMS</button></div></div></div>';
      $('#go-cms').addEventListener('click', function () { history.replaceState(null, '', '#/'); App.start(); });
  }

  // ---- set up the site with Claude (HemWeb relays the chat to Claude)
  function md(t) {
    var h = esc(t).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
    return h.split(/\n{2,}/).map(function (p) {
      var lines = p.split('\n');
      if (lines.every(function (l) { return /^\s*([-*]|\d+\.)\s+/.test(l); })) return '<ul>' + lines.map(function (l) { return '<li>' + l.replace(/^\s*([-*]|\d+\.)\s+/, '') + '</li>'; }).join('') + '</ul>';
      return '<p>' + lines.join('<br>') + '</p>';
    }).join('');
  }
  function showChat() {
    var nl = S.site.language === 'nl';
    var L = nl ? { title: 'Richt je site in met Claude', lead: 'Vertel wat voor website je wilt: je bedrijf, je pagina’s, je teksten, de sfeer. Claude past je site meteen aan; je ziet het resultaat in het voorbeeld.', ph: 'Bijvoorbeeld: ik heb een bakkerij in Delft. Maak een homepage, een pagina Over ons en een contactpagina.', send: 'Versturen', view: 'Bekijk je website', finish: 'Klaar, naar de CMS', thinking: 'Claude is bezig…', offline: 'Claude is nu niet bereikbaar. Je kunt verder in de CMS en dit later laten doen.', you: 'Jij' }
      : { title: 'Set up your site with Claude', lead: 'Tell Claude what kind of website you want: your business, your pages, your copy, the look. Claude changes your site right away; you see the result in the preview.', ph: 'For example: I run a bakery in Delft. Make a home page, an About page and a contact page.', send: 'Send', view: 'View your website', finish: 'Done, open the CMS', thinking: 'Claude is working…', offline: 'Claude can’t be reached right now. You can carry on in the CMS and do this later.', you: 'You' };
    $('#app').innerHTML = '<div class="setup hw-chat"><aside class="setup-side"><div class="setup-brand"><img src="/admin/assets/logo.svg" alt=""><div><b>' + esc(S.site.name) + '</b><small>Hemweb CMS</small></div></div>' +
      '<h1>' + esc(L.title) + '</h1><p>' + esc(L.lead) + '</p><p><a class="btn" href="/" target="hw-preview" rel="noopener">' + esc(L.view) + '</a></p></aside>' +
      '<main class="setup-main"><div class="hw-log" data-log aria-live="polite"></div>' +
      '<form class="hw-form" data-form><label class="field"><span class="sr-only">' + esc(L.send) + '</span><textarea rows="3" maxlength="4000" data-msg placeholder="' + esc(L.ph) + '"></textarea></label>' +
      '<div class="acc-actions"><button type="button" class="btn" data-finish>' + esc(L.finish) + '</button><span class="grow"></span><button type="submit" class="btn btn-red" data-send>' + esc(L.send) + '</button></div>' +
      '<p class="form-error" data-err hidden></p></form></main></div>';
    var log = $('[data-log]'), msg = $('[data-msg]'), err = $('[data-err]'), send = $('[data-send]');
    var add = function (who, html, cls) { var d = document.createElement('div'); d.className = 'hw-msg ' + (cls || ''); d.innerHTML = '<b>' + esc(who) + '</b>' + html; log.appendChild(d); d.scrollIntoView({ block: 'end', behavior: 'smooth' }); return d; };
    $('[data-form]').addEventListener('submit', function (e) {
      e.preventDefault();
      var text = msg.value.trim(); if (!text) return;
      err.hidden = true; msg.value = ''; send.disabled = true;
      add(L.you, '<p>' + esc(text) + '</p>', 'me');
      var wait = add('Claude', '<p class="muted">' + esc(L.thinking) + '</p>', 'wait');
      App.api('POST', '/hemweb/chat', { message: text }, { quiet: true }).then(function (r) {
        wait.remove(); add('Claude', md(r.reply || ''));
      }).catch(function (x) { wait.remove(); err.textContent = x.status === 503 ? L.offline : x.message; err.hidden = false; })
        .finally(function () { send.disabled = false; msg.focus(); });
    });
    msg.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('[data-form]').requestSubmit(); } });
    $('[data-finish]').addEventListener('click', function (e) {
      App.busy(e.currentTarget, App.api('POST', '/hemweb/done', {}, { quiet: true }).catch(function () {}).then(function () { history.replaceState(null, '', '#/'); App.start(); }));
    });
    msg.focus();
  }

  App.showSetup = function (status) {
    info = status;
    S.theme_preset = S.theme_preset || status.default_preset;
    var fromLink = /(?:^|[#&])setup-code=([^&]+)/.exec(location.hash);
    if (fromLink) { S.code = decodeURIComponent(fromLink[1]); history.replaceState(null, '', location.pathname); }
    if (managed()) {
      var h = info.hemweb;
      S.site.language = h.language || S.site.language;
      if (h.public_url) S.site.public_url = h.public_url;
      if (h.owner) { S.admin.name = S.admin.name || h.owner.name || ''; S.admin.email = S.admin.email || h.owner.email || ''; S.site.email = S.site.email || h.owner.email || ''; }
    }
    var app = $('#app');
    app.oninput = function (e) {
      var el = e.target;
      if (el.hasAttribute('data-s')) { set(el.getAttribute('data-s'), el.type === 'checkbox' ? el.checked : el.value); if (el.getAttribute('data-s') === 'admin.password') { var m = $('[data-strength]'); if (m) m.style.width = strength(el.value) * 25 + '%'; } }
    };
    app.onchange = function (e) {
      var el = e.target;
      if (el.type === 'radio') { set(el.name, el.value); draw(); }
      if (el.hasAttribute('data-mod')) { S.modules[el.getAttribute('data-mod')] = el.checked; }
    };
    app.onclick = function (e) {
      var t = e.target;
      if (t.closest('[data-next]')) return next(false);
      if (t.closest('[data-skip]')) return next(true);
      if (t.closest('[data-back]')) return go(Math.max(0, open - 1));
      var head = t.closest('.acc-head'); if (head && !head.disabled) { var i = +head.parentNode.getAttribute('data-i'); if (i !== open) go(i); return; }
      var fl = t.closest('[data-filter]'); if (fl) { filter = fl.getAttribute('data-filter'); draw(); return; }
      var card = t.closest('.theme-card'); if (card) { S.theme_preset = card.getAttribute('data-id'); $$('.theme-card').forEach(function (c) { c.classList.toggle('on', c === card); }); }
    };
    app.onkeydown = function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { e.preventDefault(); next(false); } };
    draw();
    // came in through the welcome link: check the code and go straight to the account step
    if (fromLink && managed()) App.api('POST', '/setup/verify', { code: S.code }, { quiet: true }).then(function () { done.code = true; go(1); }).catch(function () {});
  };
})();
