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
    mode: '',   // HemWeb sites: 'manual' (this wizard) or 'ai' (an account, then Claude builds the site)
    boxes: [{ local: 'info', password: '', again: '' }],   // HemWeb sites: the email addresses made on the server's mail server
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
  var aiOffered = function () { return managed() && !!info.hemweb.chat; };
  var ai = function () { return aiOffered() && S.mode === 'ai'; };
  var manualOnly = function () { return !ai(); };
  // a HemWeb server with its own mail server: the owner chooses the email addresses (and passwords) first
  var boxesOffered = function () { return managed() && !!info.hemweb.mailboxes; };
  var boxDomain = function () { return boxesOffered() ? info.hemweb.mailboxes.domain : ''; };
  var boxList = function () { return S.boxes.filter(function (b) { return b.local.trim() || b.password; }).map(function (b) { return b.local.trim().toLowerCase() + '@' + boxDomain(); }); };
  var accountAuto = '';   // the account email the wizard filled in from the first mailbox (replaced when that changes)

  var STEPS = [
    { id: 'code', title: 'Welcome', body: function () {
        return '<p>Welcome to <b>HemWeb CMS ' + esc(info.version) + '</b>. This wizard sets up your website in a few minutes. You can change everything later.</p>' +
          '<p class="muted small">To prove you own this server, enter the setup code from the server log (it is also saved in <span class="mono">data/setup-code.txt</span>).</p>' +
          field('Setup code', 'code', S.code, { ph: 'XXXXX-XXXXX', req: true, auto: 'off' });
      },
      check: function () { if (!managed() && !/^[0-9A-F]{5}-?[0-9A-F]{5}$/i.test(S.code.trim())) return Promise.reject(new Error('Enter the 10-character setup code')); return App.api('POST', '/setup/verify', { code: S.code }, { quiet: true }); },
      sum: function () { return 'Setup code accepted'; } },
    { id: 'mode', title: 'How do you want to set up?', when: aiOffered, body: function () {
        var nl = S.site.language === 'nl';
        var opt = function (id, title, text) {
          return '<button type="button" class="mode-card' + (S.mode === id ? ' is-on' : '') + '" data-mode="' + id + '" aria-pressed="' + (S.mode === id) + '"><b>' + esc(title) + '</b><span>' + esc(text) + '</span></button>';
        };
        return '<div class="mode-grid">' +
          opt('ai', nl ? 'Met AI' : 'With AI', nl ? 'Je maakt een account aan en vertelt de AI wat je wilt, bijvoorbeeld “een bakkerij met online bestellen en bezorgen”. De AI bouwt de site: pagina’s, huisstijl, een logo, producten, formulieren en functies die nog niet bestaan. Logo, foto’s en documenten kun je meesturen.'
            : 'You create an account and tell the AI what you want, for example “a bakery with online ordering and delivery”. The AI builds the site: pages, branding, a logo, products, forms and features that don’t exist yet. You can attach your logo, photos and documents.') +
          opt('manual', nl ? 'Zelf instellen' : 'Set up yourself', nl ? 'Je loopt de stappen zelf door: je website, een thema, voorbeeldinhoud, functies, e-mail en betalingen. Daarna richt je alles in de CMS in.'
            : 'You go through the steps yourself: your website, a theme, example content, features, email and payments. Then you set everything up in the CMS.') + '</div>';
      },
      check: function () { return S.mode ? Promise.resolve() : Promise.reject(new Error(S.site.language === 'nl' ? 'Kies hoe je wilt beginnen' : 'Choose how you want to start')); },
      sum: function () { return S.mode === 'ai' ? 'AI' : 'Manual'; } },
    { id: 'mailboxes', title: 'Email addresses', when: boxesOffered, body: function () {
        var reserved = (info.hemweb.mailboxes.reserved || []).map(function (x) { return x + '@' + boxDomain(); }).join(', ');
        return '<p class="muted small" style="margin-top:0">Your server has its own mail server. Choose the email addresses you want on <b>' + esc(boxDomain()) + '</b> and a password for each. You read and send their mail in the CMS under <b>Webmail</b>, and with any mail app.</p>' +
          '<div class="stack mailbox-rows">' + S.boxes.map(function (b, i) {
            return '<div class="mailbox-row"><div class="form-grid">' +
              '<label class="field full"><span>Email address <b style="color:var(--red)">*</b></span><span class="input-suffix"><input data-s="boxes.' + i + '.local" value="' + esc(b.local) + '" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="info"><em>@' + esc(boxDomain()) + '</em></span></label>' +
              field('Password', 'boxes.' + i + '.password', b.password, { type: 'password', req: true, auto: 'new-password', hint: 'At least 10 characters.' }) +
              field('Repeat password', 'boxes.' + i + '.again', b.again, { type: 'password', req: true, auto: 'new-password' }) + '</div>' +
              (S.boxes.length > 1 ? '<button type="button" class="btn btn-ghost btn-sm" data-box-remove="' + i + '">Remove this address</button>' : '') + '</div>';
          }).join('') + '</div>' +
          (S.boxes.length < 20 ? '<p><button type="button" class="btn btn-sm" data-box-add>+ Add another address</button></p>' : '') +
          '<p class="muted small">' + esc(reserved) + ' are already in use by the server itself.</p>';
      },
      check: function () {
        var seen = {}, any = false, reserved = info.hemweb.mailboxes.reserved || [];
        for (var i = 0; i < S.boxes.length; i++) {
          var b = S.boxes[i], local = b.local.trim().toLowerCase();
          if (!local && !b.password) continue;
          any = true;
          if (!/^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/.test(local)) return Promise.reject(new Error('Enter a valid email address: letters, digits, dots, dashes'));
          if (reserved.indexOf(local) >= 0) return Promise.reject(new Error(local + '@' + boxDomain() + ' is used by the server itself; choose another address'));
          if (seen[local]) return Promise.reject(new Error(local + '@' + boxDomain() + ' appears twice'));
          seen[local] = true;
          if (b.password.length < 10) return Promise.reject(new Error('Use at least 10 characters for the password of ' + local + '@' + boxDomain()));
          if (b.password.toLowerCase().indexOf(local) >= 0) return Promise.reject(new Error('Do not use the address in the password of ' + local + '@' + boxDomain()));
          if (b.password !== b.again) return Promise.reject(new Error('The passwords of ' + local + '@' + boxDomain() + ' do not match'));
        }
        if (!any) return Promise.reject(new Error('Add at least one email address'));
        // your CMS account gets the first address (you can still change it in the next step)
        var first = boxList()[0];
        if (first && (!S.admin.email || S.admin.email === accountAuto || (info.hemweb.owner && S.admin.email === info.hemweb.owner.email))) { S.admin.email = first; accountAuto = first; }
        return Promise.resolve();
      },
      sum: function () { return esc(boxList().join(', ')); } },
    { id: 'account', title: 'Your account', body: function () {
        var boxes = boxesOffered() ? boxList() : [];
        return (boxes.length ? '<p class="muted small" style="margin-top:0">Your account for the CMS. We filled in your new email address; its mail is waiting for you under Webmail.</p>' : '') +
          '<div class="form-grid">' + field('Your name', 'admin.name', S.admin.name, { auto: 'name' }) + field('Email address', 'admin.email', S.admin.email, { type: 'email', req: true, auto: 'username' }) +
          field('Password', 'admin.password', S.admin.password, { type: 'password', req: true, auto: 'new-password', hint: 'At least 10 characters.' }) +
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
    { id: 'site', when: manualOnly, title: 'Your website', body: function () {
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
    { id: 'theme', when: manualOnly, title: 'Choose a theme', body: function () {
        var styles = ['All', 'Light', 'Cool', 'Warm', 'Dark'];
        var list = info.presets.filter(function (p) { return filter === 'All' || p.traits.mode === filter.toLowerCase(); });
        return '<p class="muted small" style="margin-top:0">50 themes in the same family. You can switch at any time under Themes, with a live preview of your own pages.</p><div class="tabs">' + styles.map(function (s) { return '<button type="button" class="' + (s === filter ? 'on' : '') + '" data-filter="' + esc(s) + '">' + esc(s) + '</button>'; }).join('') + '</div>' +
          '<div class="theme-grid compact">' + list.map(function (p) { return App.themeCard(p, S.theme_preset); }).join('') + '</div>';
      },
      check: function () { return Promise.resolve(); },
      sum: function () { var p = info.presets.find(function (x) { return x.id === S.theme_preset; }); return p ? esc(p.name) : ''; } },
    { id: 'content', when: manualOnly, title: 'Start with', body: function () {
        return '<div class="choices">' + choice('content', 'example', S.content, 'Example website', 'Pages with subpages, a menu, a footer, a shop with three products and FAQ. Replace the text with your own.') +
          choice('content', 'empty', S.content, 'Empty website', 'Only a home page, a menu and a footer. Build the rest yourself.') + '</div>';
      },
      check: function () { return Promise.resolve(); }, sum: function () { return S.content === 'example' ? 'Example website' : 'Empty website'; } },
    { id: 'features', when: manualOnly, title: 'Features', body: function () {
        return '<div class="stack">' + info.modules.map(function (m) {
          return '<label class="switch-row"><span class="grow"><b>' + esc(m.name) + '</b><small>' + esc(m.description) + '</small></span><span class="switch"><input type="checkbox" data-mod="' + esc(m.id) + '"' + (S.modules[m.id] !== false ? ' checked' : '') + '></span></label>';
        }).join('') + '<p class="muted small">Pages, navigation, fixed blocks, media, users and roles, sign-in with Google, Microsoft, Apple or Firebase, and live collaboration are always included.</p></div>';
      },
      check: function () { return Promise.resolve(); },
      sum: function () { var on = info.modules.filter(function (m) { return S.modules[m.id] !== false; }).map(function (m) { return m.name; }); return on.length ? esc(on.join(', ')) : 'Core features only'; } },
    { id: 'mail', title: 'Email', optional: true, when: function () { return !ai() && !(managed() && info.hemweb.mail); }, body: function () {
        return '<div class="choices">' + choice('mail.transport', 'log', S.mail.transport, 'Set up later', 'Emails are kept in the mail log until you add SMTP settings.') + choice('mail.transport', 'smtp', S.mail.transport, 'Send with SMTP', 'Order confirmations and notifications are sent right away.') + '</div>' +
          (S.mail.transport === 'smtp' ? '<div class="form-grid" style="margin-top:1rem">' + field('SMTP server', 'mail.host', S.mail.host, { ph: 'smtp.example.com', req: true }) + field('Port', 'mail.port', S.mail.port, { type: 'number' }) +
            '<label class="field"><span>Encryption</span><select data-s="mail.security">' + [['starttls', 'STARTTLS (587)'], ['tls', 'TLS (465)'], ['none', 'None']].map(function (o) { return '<option value="' + o[0] + '"' + (S.mail.security === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
            field('User name', 'mail.user', S.mail.user, { auto: 'off' }) + field('Password', 'mail.pass', S.mail.pass, { type: 'password', auto: 'new-password' }) + field('Sender address', 'mail.from_email', S.mail.from_email, { type: 'email' }) + '</div>' : '');
      },
      check: function () { if (S.mail.transport === 'smtp' && !/^[a-z0-9.-]+$/i.test(S.mail.host)) return Promise.reject(new Error('Enter the SMTP server name')); return Promise.resolve(); },
      sum: function () { return S.mail.transport === 'smtp' ? 'SMTP via ' + esc(S.mail.host) : 'Later'; } },
    { id: 'payments', title: 'Payments with Mollie', optional: true, when: function () { return !ai() && shopOn(); }, body: function () {
        return '<p class="muted small" style="margin-top:0">Find your API keys in the Mollie dashboard under Developers → API keys. Start with the test key; customers are not charged in test mode.</p><div class="form-grid">' +
          field('Test API key', 'shop.test_key', S.shop.test_key, { ph: 'test_…', auto: 'off' }) + field('Live API key (optional)', 'shop.live_key', S.shop.live_key, { ph: 'live_…', auto: 'off' }) + '</div>';
      },
      check: function () {
        if (S.shop.test_key && !/^test_\w{10,}$/.test(S.shop.test_key.trim())) return Promise.reject(new Error('A Mollie test key starts with test_'));
        if (S.shop.live_key && !/^live_\w{10,}$/.test(S.shop.live_key.trim())) return Promise.reject(new Error('A Mollie live key starts with live_'));
        return Promise.resolve();
      },
      sum: function () { return S.shop.test_key || S.shop.live_key ? 'Mollie connected (' + (S.shop.live_key ? 'test + live' : 'test') + ')' : 'Later'; } },
    { id: 'analytics', title: 'Statistics', optional: true, when: function () { return !ai() && S.modules.analytics !== false; }, body: function () {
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
  // HemWeb sites follow the order of the handover: email addresses, your account, then AI or set up yourself
  (function () { var at = function (id) { return STEPS.map(function (x) { return x.id; }).indexOf(id); }; var m = STEPS.splice(at('mode'), 1)[0]; STEPS.splice(at('account') + 1, 0, m); })();
  function steps() { return STEPS.filter(function (s) { return !s.when || s.when(); }); }

  function draw() {
    var list = steps(), cur = list[open];
    var pct = Math.round(open / (list.length - 1) * 100);
    $('#app').innerHTML = '<div class="setup"><aside class="setup-side"><div class="setup-brand"><img src="/admin/assets/logo.svg" alt=""><div><b>HemWeb CMS</b><small>Setup · version ' + esc(info.version) + '</small></div>' + App.langSwitch() + '</div>' +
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
            '<button type="button" class="btn btn-red" data-next>' + (s.last ? 'Install HemWeb CMS' : 'Continue') + '</button></div>' : '') + '</div></div></li>';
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
    if (ai()) { S.content = 'empty'; S.site.name = S.site.name || location.hostname.replace(/^www\./, ''); }
    return App.api('GET', '/auth/params', undefined, { quiet: true }).then(function (params) { return HemwebHash(S.admin.password, params); }).then(function (hash) {
      var mods = {}; info.modules.forEach(function (m) { mods[m.id] = S.modules[m.id] !== false; });
      var boxes = boxesOffered() ? S.boxes.filter(function (b) { return b.local.trim() || b.password; }).map(function (b) { return { local: b.local.trim().toLowerCase(), password: b.password }; }) : undefined;
      return App.api('POST', '/setup/finish', { code: S.code, admin: { name: S.admin.name, email: S.admin.email, hash: hash }, site: S.site, theme_preset: S.theme_preset, content: S.content, modules: mods, mail: S.mail, shop: S.shop, analytics: S.analytics, mailboxes: boxes }, { quiet: true });
    }).then(function (r) {
      S.admin.password = S.admin.again = S.mail.pass = '';
      S.boxes.forEach(function (b) { b.password = b.again = ''; });
      App.csrf = r.csrf;
      if (ai()) return showChat();
      // set up by hand: Claude's setup tools are locked
      if (managed()) return App.api('POST', '/hemweb/done', {}, { quiet: true }).catch(function () {}).then(ready);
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
  // the setup chat (full screen) or, with a target, the CMS's Claude section for later updates
  function showChat(target, opts) {
    opts = opts || {};
    var nl = opts.lang ? opts.lang === 'nl' : S.site.language === 'nl';
    var L = nl ? { title: 'Richt je site in met AI', lead: 'Vertel wat je wilt: je bedrijf, wat bezoekers moeten kunnen (bestellen, reserveren, bezorgen) en je huisstijl. De AI bouwt het: pagina’s, producten, formulieren en nieuwe functies. Stuur je logo, foto’s en documenten mee.', ph: 'Bijvoorbeeld: ik heb een bakkerij in Delft. Klanten bestellen online en wij bezorgen in postcodes 2611 tot 2629, met live tracking. Mijn menukaart en logo stuur ik mee.', send: 'Versturen', view: 'Bekijk je website', finish: 'Klaar, naar de CMS', thinking: 'De AI is bezig…', building: 'De AI is aan het bouwen', attach: 'Bestanden toevoegen', files: 'Bijlagen', image: 'afbeelding', doc: 'document', uploading: 'Bestanden uploaden…', offline: 'De AI is nu niet bereikbaar. Je kunt verder in de CMS en dit later laten doen.', you: 'Jij', chats: 'Gesprekken', newChat: 'Nieuw gesprek', setup: 'Inrichting', untitled: 'Nieuw gesprek', empty: 'Nog geen gesprekken.', saved: 'Alle gesprekken worden bewaard en blijven hier zichtbaar, ook die van de inrichting.' }
      : { title: 'Set up your site with AI', lead: 'Tell the AI what you want: your business, what visitors should be able to do (order, book, delivery) and your branding. The AI builds it: pages, products, forms and new features. Attach your logo, photos and documents.', ph: 'For example: I run a bakery in Delft. Customers order online and we deliver in postal codes 2611 to 2629, with live tracking. I’m attaching my menu and logo.', send: 'Send', view: 'View your website', finish: 'Done, open the CMS', thinking: 'The AI is working…', building: 'The AI is building', attach: 'Add files', files: 'Attachments', image: 'image', doc: 'document', uploading: 'Uploading files…', offline: 'The AI can’t be reached right now. You can carry on in the CMS and do this later.', you: 'You', chats: 'Chats', newChat: 'New chat', setup: 'Setup', untitled: 'New chat', empty: 'No chats yet.', saved: 'Every chat is kept and stays visible here, the setup chat included.' };
    var html = '<div class="setup hw-chat"><aside class="setup-side"><div class="setup-brand"><img src="/admin/assets/logo.svg" alt=""><div><b>' + esc(S.site.name) + '</b><small>HemWeb CMS</small></div></div>' +
      '<h1>' + esc(L.title) + '</h1><p>' + esc(L.lead) + '</p><p><a class="btn" href="/" target="hw-preview" rel="noopener">' + esc(L.view) + '</a></p></aside>' +
      '<main class="setup-main"><div class="hw-log" data-log aria-live="polite"></div>' +
      '<form class="hw-form" data-form><label class="field"><span class="sr-only">' + esc(L.send) + '</span><textarea rows="3" maxlength="4000" data-msg placeholder="' + esc(L.ph) + '"></textarea></label>' +
      '<input type="file" multiple hidden data-files accept="image/*,.pdf,.docx,.xlsx,.txt,.md,.csv,.json,.html"><p class="hw-picked muted small" data-picked hidden></p>' +
      '<div class="acc-actions"><button type="button" class="btn" data-finish>' + esc(L.finish) + '</button><span class="grow"></span><button type="button" class="btn" data-attach>' + esc(L.attach) + '</button><button type="submit" class="btn btn-red" data-send>' + esc(L.send) + '</button></div>' +
      '<p class="form-error" data-err hidden></p></form></main></div>';
    if (target) target.innerHTML = '<div class="hw-chats-wrap"><aside class="hw-chats card"><div class="row"><b>' + esc(L.chats) + '</b><button type="button" class="btn btn-sm right" data-new-chat>+ ' + esc(L.newChat) + '</button></div><ul data-chat-list></ul><p class="small muted">' + esc(L.saved) + '</p></aside>' +
      '<div class="hw-chat hw-assistant"><p class="lead-sm">' + esc(opts.lead) + '</p>' + html.slice(html.indexOf('<div class="hw-log"'), html.indexOf('</main>')) + '</div></div>';
    else $('#app').innerHTML = html;
    if (target) { var fb = $('[data-finish]'); if (fb) fb.remove(); }
    // every chat is kept by the CMS (src/modules/hemweb/chats.js): the page shows it from there
    var log = $('[data-log]'), msg = $('[data-msg]'), err = $('[data-err]'), send = $('[data-send]');
    var chatId = null, fresh = false, me = App.user || {};
    var add = function (who, html, cls) { var d = document.createElement('div'); d.className = 'hw-msg ' + (cls || ''); d.innerHTML = '<b>' + esc(who) + '</b>' + html; log.appendChild(d); d.scrollIntoView({ block: 'end', behavior: 'smooth' }); return d; };
    var saveLog = function () {};
    var show = function (m) {
      if (m.role === 'user') return add(m.user_id && m.user_id !== me.id ? (m.user_name || L.you) : L.you, '<p>' + esc(m.text).replace(/\n/g, '<br>') + '</p>', 'me');
      if (m.role === 'ai') return add('AI', md(m.text));
      if (m.role === 'error') return add('', '<p class="muted small">' + esc(m.text) + '</p>', 'note');
    };
    var listBox = $('[data-chat-list]');
    var drawList = function (list) {
      if (!listBox) return;
      listBox.innerHTML = list.length ? list.map(function (c) {
        return '<li><button type="button" class="hw-chat-item' + (c.id === chatId ? ' on' : '') + '" data-chat="' + c.id + '"><b>' + esc(c.title || L.untitled) + '</b><small>' + (c.kind === 'setup' ? '<span class="chip">' + esc(L.setup) + '</span> ' : '') + esc(App.date ? App.date(c.updated_at) : c.updated_at) + ' · ' + c.count + (c.pending ? ' · …' : '') + '</small></button></li>';
      }).join('') : '<li class="muted small">' + esc(L.empty) + '</li>';
    };
    var loadList = function () { return App.api('GET', '/hemweb/chats' + (target ? '' : '?kind=setup'), undefined, { quiet: true }).then(function (r) { drawList(r.chats); return r; }); };
    var openChat = function (id) {
      chatId = id; fresh = false; log.innerHTML = ''; err.hidden = true;
      if (!id) { loadList(); return Promise.resolve(); }
      return App.api('GET', '/hemweb/chats/' + id, undefined, { quiet: true }).then(function (r) {
        log.innerHTML = '';
        var open = null;
        r.messages.forEach(function (m) { if (m.role === 'pending') open = m; else show(m); });
        loadList();
        // a reply that was still being built when the page was left: wait for it here
        if (open && open.job) {
          var wait = add('AI', '<p class="muted">' + esc(L.building) + '…</p>', 'wait');
          send.disabled = true;
          waitFor(open.job, wait, Date.parse(String(open.created_at).replace(' ', 'T') + 'Z') || Date.now())
            .then(function (x) { wait.remove(); if (x.reply != null) add('AI', md(x.reply || '')); else if (x.error) add('', '<p class="muted small">' + esc(x.error) + '</p>', 'note'); loadList(); })
            .catch(function () { wait.remove(); }).finally(function () { send.disabled = false; });
        }
      });
    };
    if (listBox) listBox.addEventListener('click', function (e) { var b = e.target.closest('[data-chat]'); if (b) openChat(+b.getAttribute('data-chat')); });
    var nb = $('[data-new-chat]');
    if (nb) nb.addEventListener('click', function () { openChat(null).then(function () { fresh = true; drawList([]); loadList(); msg.focus(); }); });
    loadList().then(function (r) { if (r.current) openChat(r.current); }).catch(function () {});
    var input = $('[data-files]'), picked = $('[data-picked]');
    $('[data-attach]').addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () {
      var names = Array.prototype.map.call(input.files, function (f) { return f.name; });
      picked.textContent = names.length ? L.files + ': ' + names.join(', ') : ''; picked.hidden = !names.length;
    });
    // files go to the CMS first (images into the media library); the message tells Claude their ids
    var uploadFiles = function () {
      if (!input.files.length) return Promise.resolve('');
      var fd = new FormData(); Array.prototype.forEach.call(input.files, function (f) { fd.append('files', f); });
      return fetch('/admin/api/hemweb/files', { method: 'POST', body: fd, headers: { 'X-CSRF-Token': App.csrf }, credentials: 'same-origin' })
        .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error((j.files && j.files[0] && j.files[0].reason) || j.error || 'Upload failed'); return j; }); })
        .then(function (j) {
          input.value = ''; picked.hidden = true;
          var ok = j.files.filter(function (f) { return !f.rejected; });
          return ok.length ? '\n\n[' + L.files + ': ' + ok.map(function (f) { return f.name + ' (' + (f.kind === 'image' ? L.image : L.doc) + ' ' + f.id + ')'; }).join(', ') + ']' : '';
        });
    };
    // a reply can take minutes when Claude builds a feature: the chat is a job we ask about
    var waitFor = function (job, wait, started) {
      return new Promise(function (resolve, reject) {
        var tick = function () {
          var secs = Math.round((Date.now() - started) / 1000);
          wait.querySelector('p').textContent = L.building + '… ' + Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
          App.api('GET', '/hemweb/chat/' + encodeURIComponent(job), undefined, { quiet: true }).then(function (r) {
            if (r.pending) return setTimeout(tick, 3000);
            resolve(r);
          }, reject);
        };
        setTimeout(tick, 2500);
      });
    };
    $('[data-form]').addEventListener('submit', function (e) {
      e.preventDefault();
      var text = msg.value.trim(); if (!text && !input.files.length) return;
      err.hidden = true; send.disabled = true;
      var wait;
      uploadFiles().then(function (attached) {
        var full = (text || L.files) + attached;
        msg.value = '';
        add(L.you, '<p>' + esc(full).replace(/\n/g, '<br>') + '</p>', 'me');
        wait = add('AI', '<p class="muted">' + esc(L.thinking) + '</p>', 'wait');
        var started = Date.now();
        return App.api('POST', '/hemweb/chat', { message: full, chat_id: chatId || undefined, new: fresh || undefined }, { quiet: true }).then(function (r) {
          if (r.chat_id) { chatId = r.chat_id; fresh = false; loadList(); }
          return r.pending ? waitFor(r.job, wait, started) : r;
        });
      }).then(function (r) {
        wait.remove(); add('AI', md(r.reply || '')); loadList();
      }).catch(function (x) { if (wait) wait.remove(); err.textContent = x.status === 503 ? L.offline : x.message; err.hidden = false; loadList(); })
        .finally(function () { send.disabled = false; msg.focus(); });
    });
    msg.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('[data-form]').requestSubmit(); } });
    var fin = $('[data-finish]');
    if (fin) fin.addEventListener('click', function (e) {
      App.busy(e.currentTarget, App.api('POST', '/hemweb/done', {}, { quiet: true }).catch(function () {}).then(function () { history.replaceState(null, '', '#/'); App.start(); }));
    });
    msg.focus();
  }

  // the Claude section in the CMS (HemWeb-hosted sites, after the setup)
  App.views = App.views || {};
  App.views.assistant = { title: 'AI assistant', render: function (c) {
    var nl = /^nl/i.test(document.documentElement.lang || navigator.language || '');
    showChat(c, { lang: nl ? 'nl' : 'en', lead: nl
      ? 'Vraag de AI om je site bij te werken: nieuwe pagina’s, teksten, producten, acties of complete functies zoals bezorgen of reserveren. Stuur foto’s en documenten mee. Wijzigingen staan direct live.'
      : 'Ask the AI to update your site: new pages, copy, products, offers or complete features such as delivery or bookings. Attach photos and documents. Changes go live right away.' });
  } };

  App.showSetup = function (status) {
    info = status;
    S.theme_preset = S.theme_preset || status.default_preset;
    var fromLink = /(?:^|[#&])setup-code=([^&]+)/.exec(location.hash);
    if (fromLink) { S.code = decodeURIComponent(fromLink[1]); history.replaceState(null, '', location.pathname); }
    if (managed()) {
      var h = info.hemweb;
      S.site.language = h.language || S.site.language;
      // the wizard speaks the language of the site HemWeb installed, unless the user picked one
      if (window.HemwebLang) window.HemwebLang.pick(null, { language: S.site.language });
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
      var mc = t.closest('[data-mode]'); if (mc) { S.mode = mc.getAttribute('data-mode'); draw(); return; }
      if (t.closest('[data-box-add]')) { S.boxes.push({ local: '', password: '', again: '' }); draw(); var ins = $$('[data-s$=".local"]'); if (ins.length) ins[ins.length - 1].focus(); return; }
      var rm = t.closest('[data-box-remove]'); if (rm) { S.boxes.splice(+rm.getAttribute('data-box-remove'), 1); draw(); return; }
      var fl = t.closest('[data-filter]'); if (fl) { filter = fl.getAttribute('data-filter'); draw(); return; }
      var card = t.closest('.theme-card'); if (card) { S.theme_preset = card.getAttribute('data-id'); $$('.theme-card').forEach(function (c) { c.classList.toggle('on', c === card); }); }
    };
    app.onkeydown = function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { e.preventDefault(); next(false); } };
    draw();
    // came in through the welcome link: check the code and go straight to the account step
    if (fromLink && managed()) App.api('POST', '/setup/verify', { code: S.code }, { quiet: true }).then(function () { done.code = true; go(1); }).catch(function () {});
  };
})();
