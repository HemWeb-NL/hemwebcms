// First-run setup wizard: one step at a time, with the steps listed on the left (on a phone: a progress bar).
// Order: your account, your email addresses (HemWeb servers), how to set up (AI or yourself), your website, what kind of
// site, and for a webshop what kind of shop, delivery and payments; then the look, features, email and statistics.
// Nothing is stored until "Install" is pressed; keys are checked by the server before anything is created.
(function () {
  'use strict';
  var App = window.App, $ = App.$, $$ = App.$$, esc = App.esc;
  var S = {
    admin: { name: '', email: '', password: '', again: '' },
    site: { name: '', tagline: '', language: 'en', public_url: location.origin.indexOf('localhost') >= 0 ? '' : location.origin, email: '', phone: '', address: '', hours: '' },
    theme_preset: '', content: 'example', modules: {}, mail: { transport: 'log', host: '', port: 587, security: 'starttls', user: '', pass: '', from_email: '', from_name: '' },
    analytics: { builtin: true, ga_id: '' },
    mode: '',   // HemWeb sites: 'manual' (this wizard) or 'ai' (an account, then the AI builds the site)
    boxes: [{ local: 'info', password: '', again: '' }],   // HemWeb sites: the email addresses made on the server's mail server
    // what the site is for
    kind: '',                     // blog | info | shop
    shopKind: 'stock',            // stock | dropship | both
    suppliers: {},                // dropshipping: id → { on, <field>: value, order_mode }
    delivery: { carrier: '', carrierFields: {}, own: false, tracking: false, pickup: false, countries: ['NL'], areas: [{ name: '', from: '', to: '' }], areas_only: true },
    pay: {},                      // payment provider id → { on, <field>: value }
  };
  var info, open = 0, done = {}, filter = 'All', hoursEd = null;
  var COUNTRIES = [['NL', 'Netherlands'], ['BE', 'Belgium'], ['DE', 'Germany'], ['LU', 'Luxembourg'], ['FR', 'France'], ['AT', 'Austria'], ['ES', 'Spain'], ['IT', 'Italy'], ['PT', 'Portugal'], ['IE', 'Ireland'], ['DK', 'Denmark'], ['SE', 'Sweden'], ['FI', 'Finland'], ['PL', 'Poland'], ['CZ', 'Czech Republic'], ['GB', 'United Kingdom'], ['CH', 'Switzerland'], ['US', 'United States']];

  // ---------- small pieces ----------
  var ICON = {
    blog: 'M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4', info: 'M4 4h16v16H4zM8 9h8M8 13h8M8 17h5', shop: 'M5 8h14l-1.2 11H6.2L5 8zM9 8V6a3 3 0 0 1 6 0v2',
    stock: 'M3 9l9-5 9 5v10l-9 5-9-5V9zM3 9l9 5 9-5M12 14v10', dropship: 'M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-.01M17 19a2 2 0 1 0 0-.01', both: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    carrier: 'M2 7h12v9H2zM14 10h5l3 3v3h-8M6 19a2 2 0 1 0 0-.01M18 19a2 2 0 1 0 0-.01', own: 'M5 17a3 3 0 1 0 0-.01M19 17a3 3 0 1 0 0-.01M5 17l4-8h5l3 8M9 9l-1-3H5', pickup: 'M3 10l2-6h14l2 6M4 10h16v10H4zM9 20v-6h6v6',
    track: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-.01',
  };
  var icon = function (n) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + (ICON[n] || ICON.info) + '"/></svg>'; };
  function field(label, name, val, o) {
    o = o || {};
    return '<label class="field' + (o.full ? ' full' : '') + '"><span>' + esc(label) + (o.req ? ' <b class="req">*</b>' : '') + '</span>' +
      (o.area ? '<textarea data-s="' + name + '" rows="2"' + (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') + '>' + esc(val) + '</textarea>'
        : '<input data-s="' + name + '" type="' + (o.type || 'text') + '" value="' + esc(val) + '"' + (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') + (o.auto ? ' autocomplete="' + o.auto + '"' : '') + (o.req ? ' required' : '') + '>') +
      (o.hint ? '<small>' + o.hint + '</small>' : '') + '</label>';
  }
  function choice(name, value, current, title, text) {
    return '<label class="choice' + (current === value ? ' on' : '') + '"><input type="radio" name="' + name + '" value="' + esc(value) + '"' + (current === value ? ' checked' : '') + '><b>' + esc(title) + '</b><span>' + esc(text) + '</span></label>';
  }
  // a big card to pick (radio) or switch on (checkbox), with an icon
  function card(name, value, on, title, text, ico, multi) {
    return '<label class="pick' + (on ? ' on' : '') + '"><input type="' + (multi ? 'checkbox' : 'radio') + '" name="' + name + '" value="' + esc(value) + '"' + (on ? ' checked' : '') + '>' +
      (ico ? '<span class="pick-ico">' + icon(ico) + '</span>' : '') + '<span class="pick-t"><b>' + esc(title) + '</b><span>' + esc(text) + '</span></span></label>';
  }
  // an API key or secret: a text field the browser doesn't treat as a login (no autofill of a saved email/password)
  function keyField(label, name, val, secret, ph) {
    return '<label class="field"><span>' + esc(label) + '</span><input type="text" class="key-input' + (secret ? ' is-secret' : '') + '" data-s="' + name + '" value="' + esc(val) + '"' + (ph ? ' placeholder="' + esc(ph) + '"' : '') +
      ' autocomplete="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore data-bwignore data-form-type="other"></label>';
  }
  function strength(pw) {
    var s = 0; if (pw.length >= 10) s++; if (pw.length >= 14) s++; if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++; if (/\d/.test(pw)) s++; if (/[^\w]/.test(pw)) s++;
    return Math.min(4, s);
  }
  // fields of a provider (payment, shipping, supplier) for the wizard: test keys and settings, not the optional extras
  function providerFields(p, store, prefix) {
    var list = (p.fields || []).filter(function (f) { return !/optional/i.test(f.label || ''); });
    if (!list.length) return '';
    return '<div class="form-grid prov-fields">' + list.map(function (f) {
      var key = (f.mode ? 'test_' : '') + f.name, path = prefix + '.' + key, v = store[key] == null ? (f.default || '') : store[key];
      if (f.type === 'check' || f.type === 'checkbox') return '<label class="check full"><input type="checkbox" data-s="' + path + '"' + (v === true || v === 'true' ? ' checked' : '') + '> ' + esc(f.label) + '</label>';
      if (f.type === 'select') return '<label class="field"><span>' + esc(f.label) + '</span><select data-s="' + path + '">' + (f.options || []).map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(v) === String(o[0]) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>';
      return keyField((f.mode ? f.label + ' (test)' : f.label), path, v, f.secret, f.placeholder || '');
    }).join('') + '</div>';
  }

  var managed = function () { return !!(info && info.hemweb && info.hemweb.managed); };
  // a site that set itself up (a site project with its own theme): only the account, the site's details and the mail
  var ownSite = function () { return !!(info && info.site); };
  var aiOffered = function () { return managed() && !!info.hemweb.chat; };
  var ai = function () { return aiOffered() && !ownSite() && S.mode === 'ai'; };
  var manualOnly = function () { return !ai(); };
  var isShop = function () { return manualOnly() && S.kind === 'shop'; };
  var dropshipping = function () { return isShop() && S.shopKind !== 'stock' && !!(info.dropship && info.dropship.length); };
  var boxesOffered = function () { return managed() && !!info.hemweb.mailboxes; };
  var boxDomain = function () { return boxesOffered() ? info.hemweb.mailboxes.domain : ''; };
  var boxList = function () { return S.boxes.filter(function (b) { return b.local.trim() || b.password; }).map(function (b) { return b.local.trim().toLowerCase() + '@' + boxDomain(); }); };
  var nameOf = function (list, id) { var x = (list || []).find(function (p) { return p.id === id; }); return x ? x.name : id; };
  var on = function (map) { return Object.keys(map).filter(function (k) { return map[k] && map[k].on; }); };
  // the features that follow from the kind of site (the Features step can still change them)
  function applyKind() {
    var has = function (id) { return info.modules.some(function (m) { return m.id === id; }); };
    var setM = function (id, v) { if (has(id)) S.modules[id] = v; };
    setM('shop', S.kind === 'shop'); setM('dropship', S.kind === 'shop' && S.shopKind !== 'stock');
    setM('tracking', S.kind === 'shop' && S.delivery.own && S.delivery.tracking);
    if (S.kind === 'blog') setM('blog', true);
  }

  var STEPS = [
    { id: 'account', title: 'Your account', lead: function () { return 'Welcome to <b>HemWeb CMS ' + esc(info.version) + '</b>. This wizard sets up your website in a few minutes. You can change everything later.'; }, body: function () {
        return '<p class="muted small">The administrator of the CMS: you sign in with this email address and password.</p><div class="form-grid">' + field('Your name', 'admin.name', S.admin.name, { auto: 'name' }) + field('Email address', 'admin.email', S.admin.email, { type: 'email', req: true, auto: 'username' }) +
          field('Password', 'admin.password', S.admin.password, { type: 'password', req: true, auto: 'new-password' }) +
          field('Repeat password', 'admin.again', S.admin.again, { type: 'password', req: true, auto: 'new-password' }) +
          '<div class="full pw-meter"><div class="meter-bar"><i data-strength style="width:' + strength(S.admin.password) * 25 + '%"></i></div><small>At least 10 characters. Longer is stronger.</small></div></div>';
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

    { id: 'mailboxes', title: 'Email addresses', when: boxesOffered, lead: function () { return 'Your server has its own mail server. Choose the email addresses you want on ' + esc(boxDomain()) + ' and a password for each.'; }, body: function () {
        var reserved = (info.hemweb.mailboxes.reserved || []).map(function (x) { return x + '@' + boxDomain(); }).join(', ');
        return '<p class="muted small">You read and send their mail in the CMS under <b>Webmail</b>, and with any mail app.</p>' +
          '<div class="stack mailbox-rows">' + S.boxes.map(function (b, i) {
            return '<div class="mailbox-row"><div class="form-grid">' +
              '<label class="field full"><span>Email address <b class="req">*</b></span><span class="input-suffix"><input data-s="boxes.' + i + '.local" value="' + esc(b.local) + '" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="info"><em>@' + esc(boxDomain()) + '</em></span></label>' +
              field('Password', 'boxes.' + i + '.password', b.password, { type: 'password', req: true, auto: 'new-password' }) +
              field('Repeat password', 'boxes.' + i + '.again', b.again, { type: 'password', req: true, auto: 'new-password' }) + '</div>' +
              (S.boxes.length > 1 ? '<button type="button" class="btn btn-ghost btn-sm" data-box-remove="' + i + '">Remove this address</button>' : '') + '</div>';
          }).join('') + '</div>' +
          (S.boxes.length < 20 ? '<p><button type="button" class="btn btn-sm" data-box-add>+ Add another address</button></p>' : '') +
          '<p class="muted small">At least 10 characters per password. ' + esc(reserved) + ' are already in use by the server itself.</p>';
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
        return Promise.resolve();
      },
      sum: function () { return esc(boxList().join(', ')); } },

    { id: 'kind', when: function () { return !ownSite(); }, title: 'What kind of website?', lead: function () { return 'We switch on what it needs. You can add more later.'; }, body: function () {
        return '<div class="picks">' + card('kind', 'blog', S.kind === 'blog', 'A blog', 'Posts with photos and categories, an RSS feed and a newsletter sign-up.', 'blog') +
          card('kind', 'info', S.kind === 'info', 'An informative site', 'Pages about you and your services, a contact form, a map and FAQ.', 'info') +
          card('kind', 'shop', S.kind === 'shop', 'A webshop', 'Products, a checkout with online payments, delivery and customer accounts.', 'shop') + '</div>';
      },
      check: function () { if (!S.kind) return Promise.reject(new Error('Choose what kind of website you want')); applyKind(); return Promise.resolve(); },
      sum: function () { return { blog: 'Blog', info: 'Informative site', shop: 'Webshop' }[S.kind] || ''; } },

    { id: 'mode', title: 'How do you want to set up?', when: function () { return aiOffered() && !ownSite(); }, body: function () {
        var nl = S.site.language === 'nl';
        var opt = function (id, title, text) {
          return '<button type="button" class="mode-card' + (S.mode === id ? ' is-on' : '') + '" data-mode="' + id + '" aria-pressed="' + (S.mode === id) + '"><b>' + esc(title) + '</b><span>' + esc(text) + '</span></button>';
        };
        return '<div class="mode-grid">' +
          opt('ai', nl ? 'Met AI' : 'With AI', nl ? 'Je vertelt de AI wat je wilt, bijvoorbeeld “een bakkerij met online bestellen en bezorgen”. De AI bouwt de site: pagina’s, huisstijl, een logo, producten, formulieren en functies die nog niet bestaan. Logo, foto’s en documenten kun je meesturen.'
            : 'You tell the AI what you want, for example “a bakery with online ordering and delivery”. The AI builds the site: pages, branding, a logo, products, forms and features that don’t exist yet. You can attach your logo, photos and documents.') +
          opt('manual', nl ? 'Zelf instellen' : 'Set up yourself', nl ? 'Je kiest zelf: wat voor site, je webshop, bezorging en betalingen, een thema en functies. Daarna richt je alles in de CMS in.'
            : 'You choose yourself: the kind of site, your webshop, delivery and payments, a theme and features. Then you set everything up in the CMS.') + '</div>';
      },
      check: function () { return S.mode ? Promise.resolve() : Promise.reject(new Error(S.site.language === 'nl' ? 'Kies hoe je wilt beginnen' : 'Choose how you want to start')); },
      sum: function () { return S.mode === 'ai' ? 'AI' : 'Manual'; } },

    { id: 'site', when: manualOnly, title: 'Your website', body: function () {
        return '<div class="form-grid">' + field('Website name', 'site.name', S.site.name, { req: true, ph: 'Bakery de Vries' }) + field('Tagline', 'site.tagline', S.site.tagline, { ph: 'Fresh bread every morning' }) +
          '<label class="field"><span>Language of the website</span><select data-s="site.language">' + [['en', 'English'], ['nl', 'Dutch'], ['de', 'German']].map(function (l) { return '<option value="' + l[0] + '"' + (S.site.language === l[0] ? ' selected' : '') + '>' + l[1] + '</option>'; }).join('') + '</select></label>' +
          field('Public address', 'site.public_url', S.site.public_url, { type: 'url', ph: 'https://www.example.com', hint: 'Leave empty while testing locally.' }) +
          field('Contact email', 'site.email', S.site.email, { type: 'email' }) + field('Phone', 'site.phone', S.site.phone, { type: 'tel' }) + field('Address', 'site.address', S.site.address, { area: true, full: true, hint: 'Your email, phone and address appear in the footer, on the contact page and on the map. You can change them later under Settings.' }) + '</div><h3 class="wz-h">Opening hours <span class="chip">Optional</span></h3><p class="muted small">Tick the days you are open. Holidays and other different days go in the agenda under Settings later.</p><div id="wz-hours"></div>';
      },
      check: function () {
        if (!S.site.name.trim()) return Promise.reject(new Error('Give your website a name'));
        if (S.site.public_url && !/^https?:\/\/[^\s/]+$/.test(S.site.public_url.replace(/\/$/, ''))) return Promise.reject(new Error('The address must look like https://www.example.com'));
        return Promise.resolve();
      },
      sum: function () { return esc(S.site.name) + (S.site.public_url ? ' · ' + esc(S.site.public_url) : ''); } },

    { id: 'shopkind', when: isShop, title: 'What kind of webshop?', body: function () {
        return '<div class="picks">' + card('shopKind', 'stock', S.shopKind === 'stock', 'I keep my own stock', 'You add your products, keep track of stock and send the orders yourself.', 'stock') +
          (info.dropship && info.dropship.length ? card('shopKind', 'dropship', S.shopKind === 'dropship', 'Dropshipping', 'Products from suppliers such as CJdropshipping, BigBuy, Printful, Printify or AliExpress; they send the orders to your customers.', 'dropship') +
            card('shopKind', 'both', S.shopKind === 'both', 'Both', 'Your own products and products from suppliers in one shop.', 'both') : '') + '</div>';
      },
      check: function () { applyKind(); return Promise.resolve(); },
      sum: function () { return { stock: 'Own stock', dropship: 'Dropshipping', both: 'Own stock and dropshipping' }[S.shopKind]; } },

    { id: 'suppliers', when: dropshipping, title: 'Suppliers', optional: true, lead: function () { return 'Choose your suppliers. You can fill in their API keys now or later under Dropshipping → Settings.'; }, body: function () {
        return '<div class="stack">' + info.dropship.map(function (p) {
          var st = S.suppliers[p.id] || {};
          return '<div class="prov' + (st.on ? ' on' : '') + '"><label class="prov-head"><input type="checkbox" data-supplier="' + esc(p.id) + '"' + (st.on ? ' checked' : '') + '><b>' + esc(p.name) + '</b></label>' +
            (st.on ? '<p class="muted small">' + esc(p.help) + '</p>' + providerFields(p, st, 'suppliers.' + p.id) +
              '<label class="field"><span>When a customer pays</span><select data-s="suppliers.' + p.id + '.order_mode">' + [['draft', 'Create it at the supplier, I confirm'], ['auto', 'Place and pay it automatically'], ['manual', 'Only list it, I order by hand']].map(function (o) { return '<option value="' + o[0] + '"' + ((st.order_mode || 'draft') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' : '') + '</div>';
        }).join('') + '</div>';
      },
      check: function () { return Promise.resolve(); },
      sum: function () { var l = on(S.suppliers).map(function (id) { return nameOf(info.dropship, id); }); return l.length ? esc(l.join(', ')) : 'Later'; } },

    { id: 'delivery', when: isShop, title: 'Delivery', lead: function () { return 'How do your customers get their order? Choose one or more.'; }, body: function () {
        var d = S.delivery, carriers = (info.shop && info.shop.shipping) || [];
        return '<div class="picks">' + card('d_carrier', '1', !!d.carrier, 'With a parcel service', 'PostNL, DHL, Sendcloud or MyParcel: labels and track & trace from the CMS.', 'carrier', true) +
          card('d_own', '1', d.own, 'I deliver myself', 'Delivery by postal code areas with time slots and a minimum order.', 'own', true) +
          card('d_pickup', '1', d.pickup, 'Pick-up at my shop', 'Customers collect their order.', 'pickup', true) + '</div>' +
          (d.carrier ? '<div class="sub"><label class="field"><span>Parcel service</span><select data-s="delivery.carrier">' + carriers.map(function (c) { return '<option value="' + esc(c.id) + '"' + (d.carrier === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></label>' +
            (function () { var c = carriers.find(function (x) { return x.id === d.carrier; }); return c ? '<p class="muted small">' + esc(c.about || '') + ' You can also fill in the keys later under Shop settings.</p>' + providerFields(c, d.carrierFields, 'delivery.carrierFields') : ''; })() + '</div>' : '') +
          (d.carrier || d.own ? '<h3 class="wz-h">Countries you deliver to</h3><div class="chips-check">' + COUNTRIES.map(function (c) { var on = d.countries.indexOf(c[0]) >= 0; return '<label class="chip-check' + (on ? ' on' : '') + '"><input type="checkbox" data-country="' + c[0] + '"' + (on ? ' checked' : '') + '>' + esc(c[1]) + '</label>'; }).join('') + '</div>' : '') +
          (d.own ? '<div class="sub"><h3 class="wz-h" style="margin-top:0">Where you deliver yourself</h3><p class="muted small">Postal code ranges per place, the first four digits (for example Delft: 2611 to 2629). A smaller range inside a bigger one wins.</p>' +
            '<div class="areas">' + d.areas.map(function (a, i) {
              return '<div class="area-row"><label class="field"><span>Place</span><input data-s="delivery.areas.' + i + '.name" value="' + esc(a.name) + '" placeholder="Delft" maxlength="80"></label>' +
                '<label class="field"><span>From</span><input data-s="delivery.areas.' + i + '.from" value="' + esc(a.from) + '" inputmode="numeric" maxlength="4" placeholder="2611"></label>' +
                '<label class="field"><span>To</span><input data-s="delivery.areas.' + i + '.to" value="' + esc(a.to) + '" inputmode="numeric" maxlength="4" placeholder="2629"></label>' +
                (d.areas.length > 1 ? '<button type="button" class="icon-btn" data-area-remove="' + i + '" aria-label="Remove">' + App.icon('x') + '</button>' : '<span></span>') + '</div>';
            }).join('') + '</div><p><button type="button" class="btn btn-sm" data-area-add>+ Add a place</button></p>' +
            '<label class="check"><input type="checkbox" data-s="delivery.areas_only"' + (d.areas_only ? ' checked' : '') + '> Only deliver within these places</label>' +
            (info.modules.some(function (m) { return m.id === 'tracking'; }) ? card('d_tracking', '1', d.tracking, 'Live tracking for customers', 'Your drivers share their location from their phone while delivering; the customer follows the delivery on a map.', 'track', true) : '') +
            '<p class="muted small">Delivery costs, time slots and ordering hours can be set after installing, under Delivery &amp; opening hours.</p></div>' : '');
      },
      check: function () {
        var d = S.delivery; if (!d.carrier && !d.own && !d.pickup) return Promise.reject(new Error('Choose how customers get their order'));
        if ((d.carrier || d.own) && !d.countries.length) return Promise.reject(new Error('Choose at least one country you deliver to'));
        if (d.own) for (var i = 0; i < d.areas.length; i++) {
          var a = d.areas[i]; if (!a.name && !a.from && !a.to) continue;
          if (!a.name.trim()) return Promise.reject(new Error('Give every place a name'));
          if (!/^[1-9]\d{3}$/.test(String(a.from).trim()) || (String(a.to).trim() && !/^[1-9]\d{3}$/.test(String(a.to).trim()))) return Promise.reject(new Error('Postal codes are the first four digits, for example 2611'));
          if (String(a.to).trim() && +a.to < +a.from) return Promise.reject(new Error('The last postal code of ' + a.name + ' is lower than the first'));
        }
        applyKind(); return Promise.resolve();
      },
      sum: function () { var d = S.delivery, l = []; if (d.carrier) l.push(nameOf(info.shop.shipping, d.carrier)); if (d.own) l.push(d.tracking ? 'Own delivery with live tracking' : 'Own delivery'); if (d.pickup) l.push('Pick-up'); return esc(l.join(', ')); } },

    { id: 'payments', when: isShop, title: 'Payments', optional: true, lead: function () { return 'Choose how customers pay. Start with test keys: customers are not charged in test mode. Live keys go under Payments later.'; }, body: function () {
        return '<div class="stack">' + ((info.shop && info.shop.payments) || []).map(function (p) {
          var st = S.pay[p.id] || {};
          return '<div class="prov' + (st.on ? ' on' : '') + '"><label class="prov-head"><input type="checkbox" data-pay="' + esc(p.id) + '"' + (st.on ? ' checked' : '') + '><b>' + esc(p.name) + '</b><small>' + esc(p.about || '') + '</small></label>' +
            (st.on ? providerFields(p, st, 'pay.' + p.id) : '') + '</div>';
        }).join('') + '</div>';
      },
      check: function () {
        var m = S.pay.mollie; if (m && m.on && m.test_key && !/^test_\w{10,}$/.test(String(m.test_key).trim())) return Promise.reject(new Error('A Mollie test key starts with test_'));
        return Promise.resolve();
      },
      sum: function () { var l = on(S.pay).map(function (id) { return nameOf(info.shop.payments, id); }); return l.length ? esc(l.join(', ')) : 'Later'; } },

    { id: 'theme', when: function () { return manualOnly() && !ownSite(); }, title: 'Choose a look', body: function () {
        var styles = ['All', 'Light', 'Cool', 'Warm', 'Dark'];
        var list = info.presets.filter(function (p) { return filter === 'All' || p.traits.mode === filter.toLowerCase(); });
        return '<p class="muted small" style="margin-top:0">50 themes in the same family. You can switch at any time under Themes, with a live preview of your own pages.</p><div class="tabs">' + styles.map(function (s) { return '<button type="button" class="' + (s === filter ? 'on' : '') + '" data-filter="' + esc(s) + '">' + esc(s) + '</button>'; }).join('') + '</div>' +
          '<div class="theme-grid compact">' + list.map(function (p) { return App.themeCard(p, S.theme_preset); }).join('') + '</div>';
      },
      check: function () { return Promise.resolve(); },
      sum: function () { var p = info.presets.find(function (x) { return x.id === S.theme_preset; }); return p ? esc(p.name) : ''; } },
    { id: 'content', when: function () { return manualOnly() && !ownSite(); }, title: 'Start with', body: function () {
        return '<div class="choices">' + choice('content', 'example', S.content, 'Example pages', 'Pages with subpages, a menu, a footer and FAQ' + (S.kind === 'shop' ? ', and a shop with three products' : '') + '. Replace the text with your own.') +
          choice('content', 'empty', S.content, 'Empty website', 'Only a home page, a contact page, a menu and a footer. Build the rest yourself.') + '</div>';
      },
      check: function () { return Promise.resolve(); }, sum: function () { return S.content === 'example' ? 'Example pages' : 'Empty website'; } },
    { id: 'features', when: function () { return manualOnly() && !ownSite(); }, title: 'Features', lead: function () { return 'Already set from your choices; switch extra features on or off.'; }, body: function () {
        return '<div class="stack">' + info.modules.map(function (m) {
          return '<label class="switch-row"><span class="grow"><b>' + esc(m.name) + '</b><small>' + esc(m.description) + '</small></span><span class="switch"><input type="checkbox" data-mod="' + esc(m.id) + '"' + (S.modules[m.id] !== false ? ' checked' : '') + '></span></label>';
        }).join('') + '<p class="muted small">Pages, navigation, fixed blocks, media, users and roles, search and sitemaps, and live collaboration are always included.</p></div>';
      },
      check: function () { return Promise.resolve(); },
      sum: function () { var n = info.modules.filter(function (m) { return S.modules[m.id] !== false; }).length; return n + ' of ' + info.modules.length + ' on'; } },
    { id: 'mail', title: 'Sending email', optional: true, when: function () { return !ai() && !(managed() && info.hemweb.mail); }, body: function () {
        return '<div class="choices">' + choice('mail.transport', 'log', S.mail.transport, 'Set up later', 'Emails are kept in the mail log until you add SMTP settings.') + choice('mail.transport', 'smtp', S.mail.transport, 'Send with SMTP', 'Order confirmations and notifications are sent right away.') + '</div>' +
          (S.mail.transport === 'smtp' ? '<div class="form-grid" style="margin-top:1rem">' + field('SMTP server', 'mail.host', S.mail.host, { ph: 'smtp.example.com', req: true }) + field('Port', 'mail.port', S.mail.port, { type: 'number' }) +
            '<label class="field"><span>Encryption</span><select data-s="mail.security">' + [['starttls', 'STARTTLS (587)'], ['tls', 'TLS (465)'], ['none', 'None']].map(function (o) { return '<option value="' + o[0] + '"' + (S.mail.security === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
            field('User name', 'mail.user', S.mail.user, { auto: 'off' }) + field('Password', 'mail.pass', S.mail.pass, { type: 'password', auto: 'new-password' }) + field('Sender address', 'mail.from_email', S.mail.from_email, { type: 'email' }) + '</div>' : '');
      },
      check: function () { if (S.mail.transport === 'smtp' && !/^[a-z0-9.-]+$/i.test(S.mail.host)) return Promise.reject(new Error('Enter the SMTP server name')); return Promise.resolve(); },
      sum: function () { return S.mail.transport === 'smtp' ? 'SMTP via ' + esc(S.mail.host) : 'Later'; } },
    { id: 'analytics', title: 'Statistics', optional: true, when: function () { return !ai() && !ownSite() && S.modules.analytics !== false; }, body: function () {
        return '<label class="switch-row"><span class="grow"><b>Built-in statistics</b><small>Cookieless and privacy friendly: no consent banner needed.</small></span><span class="switch"><input type="checkbox" data-s="analytics.builtin"' + (S.analytics.builtin ? ' checked' : '') + '></span></label>' +
          '<div class="form-grid" style="margin-top:1rem">' + field('Google Analytics 4 measurement ID (optional)', 'analytics.ga_id', S.analytics.ga_id, { ph: 'G-XXXXXXXXXX', full: true, hint: 'Google Analytics only loads after a visitor accepts it in the cookie banner.' }) + '</div>';
      },
      check: function () { if (S.analytics.ga_id && !/^G-[A-Z0-9]{4,15}$/i.test(S.analytics.ga_id.trim())) return Promise.reject(new Error('A GA4 measurement ID looks like G-ABC123XYZ')); return Promise.resolve(); },
      sum: function () { return [S.analytics.builtin ? 'Built-in' : '', S.analytics.ga_id ? 'Google Analytics' : ''].filter(Boolean).join(' + ') || 'Off'; } },
    { id: 'review', title: 'Review and install', lead: function () { return 'Check your choices; click a step on the left to change it.'; }, body: function () {
        return '<dl class="review">' + steps().slice(1, -1).map(function (s) { return '<dt>' + esc(s.title) + '</dt><dd>' + s.sum() + '</dd>'; }).join('') + '</dl>' +
          '<p class="muted small">You sign in at <b>/admin</b>. Login with Google, Microsoft, Apple or Firebase can be added under Login providers.</p>';
      },
      check: function () { return Promise.resolve(); }, last: true },
  ];
  function steps() { return STEPS.filter(function (s) { return !s.when || s.when(); }); }

  function draw() {
    var list = steps(); if (open >= list.length) open = list.length - 1;
    var cur = list[open], pct = Math.round(open / (list.length - 1) * 100);
    $('#app').innerHTML = '<div class="setup"><aside class="setup-side"><div class="setup-brand"><img src="/admin/assets/logo.svg" alt=""><div><b>HemWeb CMS</b><small>Setup · version ' + esc(info.version) + '</small></div>' + App.langSwitch() + '</div>' +
      '<h1>Let’s set up your website</h1><p>About five minutes. Optional steps can be skipped and filled in later from the CMS.</p>' +
      '<ol class="setup-steps">' + list.map(function (s, i) {
        var st = i === open ? 'on' : done[s.id] ? 'done' : 'todo';
        return '<li class="' + st + '"><button type="button" data-goto="' + i + '"' + (st === 'todo' ? ' disabled' : '') + (st === 'on' ? ' aria-current="step"' : '') + '><span class="n">' + (st === 'done' ? '✓' : i + 1) + '</span><span class="t">' + esc(s.title) + '</span></button></li>';
      }).join('') + '</ol></aside>' +
      '<main class="setup-main"><div class="setup-progress"><span>Step ' + (open + 1) + ' of ' + list.length + '</span><div class="bar"><i style="width:' + pct + '%"></i></div></div>' +
      '<section class="setup-card" aria-labelledby="step-title"><header class="setup-card-head"><h2 id="step-title">' + esc(cur.title) + (cur.optional ? ' <span class="chip">Optional</span>' : '') + '</h2>' + (cur.lead ? '<p>' + cur.lead() + '</p>' : '') + '</header>' +
      '<div class="setup-card-body">' + cur.body() + '</div><p class="form-error" data-err hidden></p>' +
      '<footer class="setup-actions">' + (open > 0 ? '<button type="button" class="btn" data-back>Back</button>' : '') + '<span class="grow"></span>' + (cur.optional ? '<button type="button" class="btn btn-ghost" data-skip>Skip for now</button>' : '') +
      '<button type="button" class="btn btn-red" data-next>' + (cur.last ? 'Install HemWeb CMS' : 'Continue') + '</button></footer></section></main></div>';
    hoursEd = cur.id === 'site' && App.hoursEditor ? App.hoursEditor($('#wz-hours'), S.site.opening, { agenda: false }) : null;
    var f = $('.setup-card-body input:not([type=radio]):not([type=checkbox]), .setup-card-body select');
    if (f && window.matchMedia('(hover: hover)').matches) f.focus({ preventScroll: true });
  }
  function set(path, v) { var k = path.split('.'), o = S; k.slice(0, -1).forEach(function (x) { if (o[x] == null) o[x] = {}; o = o[x]; }); o[k[k.length - 1]] = v; }

  function keep() { if (hoursEd) S.site.opening = hoursEd.data(); }
  function go(i) { keep(); open = i; draw(); window.scrollTo({ top: 0, behavior: 'auto' }); }
  function next(skip) {
    keep();
    var list = steps(), s = list[open], err = $('[data-err]');
    if (skip) { if (s.id === 'mail') S.mail.transport = 'log'; if (s.id === 'payments') S.pay = {}; if (s.id === 'suppliers') S.suppliers = {}; if (s.id === 'analytics') S.analytics.ga_id = ''; }
    var btn = $('[data-next]');
    App.busy(btn, (skip ? Promise.resolve() : s.check()).then(function () {
      done[s.id] = true;
      if (s.last) return install();
      go(Math.min(open + 1, steps().length - 1));
    }).catch(function (e) { err.textContent = e.message; err.hidden = false; }));
  }
  // what the server sets up after creating the account: shop payments, delivery and suppliers
  function plan() {
    if (ai()) return { kind: S.kind, shop_kind: S.kind === 'shop' ? 'both' : undefined };
    if (S.kind !== 'shop') return { kind: S.kind };
    var strip = function (o) { var r = {}; Object.keys(o || {}).forEach(function (k) { if (k !== 'on' && o[k] !== '' && o[k] != null) r[k] = o[k]; }); return r; };
    var pay = {}; on(S.pay).forEach(function (id) { pay[id] = strip(S.pay[id]); });
    var sup = {}; if (S.shopKind !== 'stock') on(S.suppliers).forEach(function (id) { sup[id] = strip(S.suppliers[id]); });
    return { kind: 'shop', shop_kind: S.shopKind, payments: pay, suppliers: sup,
      shipping: S.delivery.carrier ? { id: S.delivery.carrier, fields: strip(S.delivery.carrierFields) } : null,
      own_delivery: !!S.delivery.own, tracking: !!(S.delivery.own && S.delivery.tracking), pickup: !!S.delivery.pickup,
      countries: S.delivery.carrier || S.delivery.own ? S.delivery.countries.slice() : undefined,
      areas: S.delivery.own ? S.delivery.areas.filter(function (a) { return a.name || a.from; }).map(function (a) { return { name: a.name.trim(), from: String(a.from).trim(), to: String(a.to || a.from).trim() }; }) : undefined,
      areas_only: !!(S.delivery.own && S.delivery.areas_only) };
  }
  function install() {
    var btn = $('[data-next]'); btn.textContent = 'Installing…';
    if (ai()) { S.content = 'empty'; S.site.name = S.site.name || location.hostname.replace(/^www\./, ''); }
    return App.api('GET', '/auth/params', undefined, { quiet: true }).then(function (params) { return HemwebHash(S.admin.password, params); }).then(function (hash) {
      var mods = {}; info.modules.forEach(function (m) { mods[m.id] = S.modules[m.id] !== false; });
      var boxes = boxesOffered() ? S.boxes.filter(function (b) { return b.local.trim() || b.password; }).map(function (b) { return { local: b.local.trim().toLowerCase(), password: b.password }; }) : undefined;
      return App.api('POST', '/setup/finish', { admin: { name: S.admin.name, email: S.admin.email, hash: hash }, site: S.site, theme_preset: S.theme_preset, content: S.content, modules: mods, mail: S.mail, analytics: S.analytics, mailboxes: boxes, plan: plan() }, { quiet: true });
    }).then(function (r) {
      S.admin.password = S.admin.again = S.mail.pass = '';
      S.boxes.forEach(function (b) { b.password = b.again = ''; });
      S.pay = {}; S.suppliers = {}; S.delivery.carrierFields = {};
      App.csrf = r.csrf;
      if (ai()) return showChat();
      // set up by hand: the AI's setup tools are locked
      if (managed()) return App.api('POST', '/hemweb/done', {}, { quiet: true }).catch(function () {}).then(ready);
      ready();
    });
  }

  function ready() {
    $('#app').innerHTML = '<div class="login"><div class="login-card setup-ready"><span class="ready-ico">' + icon('stock') + '</span><h2>' + esc(S.site.name) + ' is ready</h2><p class="muted">You are signed in as ' + esc(S.admin.email) + '.</p>' +
      (S.kind === 'shop' ? '<p class="muted small">Next: add your products' + (S.shopKind !== 'stock' ? ' or import them under Dropshipping' : '') + (S.delivery.own ? ', and set your delivery areas under Delivery &amp; opening hours' : '') + '.</p>' : '') +
      '<div class="row" style="justify-content:center;margin-top:1rem"><a class="btn" href="/" target="_blank" rel="noopener">View website</a><button class="btn btn-red" id="go-cms">Open the CMS</button></div></div></div>';
    $('#go-cms').addEventListener('click', function () { history.replaceState(null, '', '#/'); App.start(); });
  }

  // ---- set up the site with the AI (HemWeb relays the chat to the AI on its own PC)
  function md(t) {
    var h = esc(t).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
    return h.split(/\n{2,}/).map(function (p) {
      var lines = p.split('\n');
      if (lines.every(function (l) { return /^\s*([-*]|\d+\.)\s+/.test(l); })) return '<ul>' + lines.map(function (l) { return '<li>' + l.replace(/^\s*([-*]|\d+\.)\s+/, '') + '</li>'; }).join('') + '</ul>';
      return '<p>' + lines.join('<br>') + '</p>';
    }).join('');
  }
  // The AI chat: the setup chat (full screen) or, with a target, the CMS's AI assistant for later updates. Next to the
  // chat is a live preview of the site: while the AI works, every step it takes shows in the chat and the preview
  // reloads (and goes to the page it changed) as soon as the site changes (GET /hemweb/activity).
  ICON.reload = 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7';
  ICON.open = 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6';
  ICON.desktop = 'M3 5h18v11H3zM8 20h8M12 16v4';
  ICON.mobile = 'M7 3h10v18H7zM11 18h2';
  var AI_STEPS = {
    nl: { find_images: 'Zoekt vrije foto’s', add_image: 'Zet een foto in de mediabibliotheek', create_page: 'Maakt een pagina', update_page: 'Werkt een pagina bij', view_page: 'Controleert een pagina', get_page: 'Leest een pagina', get_site: 'Bekijkt de site', cms_guide: 'Leest de handleiding van de CMS', api_reference: 'Bekijkt wat de CMS kan', list_block_types: 'Bekijkt de bloktypes', list_themes: 'Bekijkt de thema’s', set_theme: 'Past de huisstijl aan', create_logo: 'Ontwerpt het logo', set_menu: 'Vult het menu', set_footer: 'Past de footer aan', set_home_page: 'Kiest de homepage', update_site: 'Past de site-instellingen aan', write_module: 'Bouwt een module', read_module: 'Leest een module', remove_module: 'Verwijdert een module', build_status: 'Volgt de bouw', app_status: 'Controleert de app', list_modules: 'Bekijkt de modules', cms_api: 'Werkt de CMS bij', list_files: 'Bekijkt je bestanden', view_image: 'Bekijkt een afbeelding', read_document: 'Leest een document', dropship_suppliers: 'Bekijkt de leveranciers', dropship_search: 'Zoekt producten bij leveranciers', dropship_categories: 'Bekijkt categorieën', dropship_product: 'Bekijkt een product', dropship_import: 'Zet producten in de webshop', site_health: 'Controleert de site', run_tests: 'Draait de tests', test_results: 'Leest de testresultaten', fix_packages: 'Werkt pakketten bij', check_packages: 'Controleert pakketten', maintenance_job: 'Volgt het onderhoud' },
    en: { find_images: 'Searching free photos', add_image: 'Adding a photo to the media library', create_page: 'Creating a page', update_page: 'Updating a page', view_page: 'Checking a page', get_page: 'Reading a page', get_site: 'Looking at the site', cms_guide: 'Reading the CMS guide', api_reference: 'Looking at what the CMS can do', list_block_types: 'Looking at the block types', list_themes: 'Looking at the themes', set_theme: 'Adjusting the branding', create_logo: 'Designing the logo', set_menu: 'Filling the menu', set_footer: 'Adjusting the footer', set_home_page: 'Choosing the home page', update_site: 'Adjusting the site settings', write_module: 'Building a module', read_module: 'Reading a module', remove_module: 'Removing a module', build_status: 'Following the build', app_status: 'Checking the app', list_modules: 'Looking at the modules', cms_api: 'Updating the CMS', list_files: 'Looking at your files', view_image: 'Looking at an image', read_document: 'Reading a document', dropship_suppliers: 'Looking at the suppliers', dropship_search: 'Searching supplier products', dropship_categories: 'Looking at categories', dropship_product: 'Looking at a product', dropship_import: 'Adding products to the shop', site_health: 'Checking the site', run_tests: 'Running the tests', test_results: 'Reading the test results', fix_packages: 'Updating packages', check_packages: 'Checking packages', maintenance_job: 'Following the maintenance' },
  };
  function showChat(target, opts) {
    opts = opts || {};
    var nl = opts.lang ? opts.lang === 'nl' : S.site.language === 'nl';
    var L = nl ? { title: 'Richt je site in met AI', lead: 'Vertel wat je wilt: je bedrijf, wat bezoekers moeten kunnen (bestellen, reserveren, bezorgen) en je huisstijl. De AI bouwt het: pagina’s, producten, formulieren, foto’s en nieuwe functies. Je ziet je site rechts meteen veranderen. Stuur je logo, foto’s en documenten mee.', ph: 'Bijvoorbeeld: ik heb een bakkerij in Delft. Klanten bestellen online en wij bezorgen in postcodes 2611 tot 2629, met live tracking. Mijn menukaart en logo stuur ik mee.', send: 'Versturen', finish: 'Klaar, naar de CMS', thinking: 'De AI is bezig…', building: 'De AI is aan het bouwen', attach: 'Bestanden toevoegen', files: 'Bijlagen', image: 'afbeelding', doc: 'document', uploading: 'Bestanden uploaden…', offline: 'De AI is nu niet bereikbaar. Je kunt verder in de CMS en dit later laten doen.', you: 'Jij', chats: 'Gesprek', newChat: 'Nieuw gesprek', setup: 'Inrichting', untitled: 'Nieuw gesprek', empty: 'Nog geen gesprekken', saved: 'Alle gesprekken worden bewaard, ook die van de inrichting.', chat: 'Chat', preview: 'Voorbeeld', address: 'Pagina', reload: 'Opnieuw laden', open: 'Openen in een nieuw tabblad', desktop: 'Computer', mobile: 'Telefoon', updated: 'Bijgewerkt', steps: function (n) { return n + (n === 1 ? ' stap' : ' stappen'); }, failed: 'mislukt' }
      : { title: 'Set up your site with AI', lead: 'Tell the AI what you want: your business, what visitors should be able to do (order, book, delivery) and your branding. The AI builds it: pages, products, forms, photos and new features. You see your site change on the right straight away. Attach your logo, photos and documents.', ph: 'For example: I run a bakery in Delft. Customers order online and we deliver in postal codes 2611 to 2629, with live tracking. I’m attaching my menu and logo.', send: 'Send', finish: 'Done, open the CMS', thinking: 'The AI is working…', building: 'The AI is building', attach: 'Add files', files: 'Attachments', image: 'image', doc: 'document', uploading: 'Uploading files…', offline: 'The AI can’t be reached right now. You can carry on in the CMS and do this later.', you: 'You', chats: 'Chat', newChat: 'New chat', setup: 'Setup', untitled: 'New chat', empty: 'No chats yet', saved: 'Every chat is kept, the setup chat included.', chat: 'Chat', preview: 'Preview', address: 'Page', reload: 'Reload', open: 'Open in a new tab', desktop: 'Desktop', mobile: 'Phone', updated: 'Updated', steps: function (n) { return n + (n === 1 ? ' step' : ' steps'); }, failed: 'failed' };
    var SL = AI_STEPS[nl ? 'nl' : 'en'];
    var tabs = '<div class="hw-tabs" role="tablist"><button type="button" role="tab" class="on" data-tab-btn="chat" aria-selected="true">' + esc(L.chat) + '</button><button type="button" role="tab" data-tab-btn="preview" aria-selected="false">' + esc(L.preview) + '</button></div>';
    var chatBody = '<div class="hw-log" data-log aria-live="polite"></div>' +
      '<form class="hw-form" data-form><label class="field"><span class="sr-only">' + esc(L.send) + '</span><textarea rows="3" maxlength="4000" data-msg placeholder="' + esc(L.ph) + '"></textarea></label>' +
      '<input type="file" multiple hidden data-files accept="image/*,.pdf,.docx,.xlsx,.txt,.md,.csv,.json,.html"><p class="hw-picked muted small" data-picked hidden></p>' +
      '<div class="acc-actions">' + (target ? '' : '<button type="button" class="btn" data-finish>' + esc(L.finish) + '</button>') + '<span class="grow"></span><button type="button" class="btn" data-attach>' + esc(L.attach) + '</button><button type="submit" class="btn btn-red" data-send>' + esc(L.send) + '</button></div>' +
      '<p class="form-error" data-err hidden></p></form>';
    var preview = '<section class="hw-preview" aria-label="' + esc(L.preview) + '"><div class="hw-pv-bar">' +
      '<button type="button" class="hw-pv-btn" data-pv-reload title="' + esc(L.reload) + '" aria-label="' + esc(L.reload) + '">' + icon('reload') + '</button>' +
      '<form class="hw-pv-addr" data-pv-go><label class="sr-only" for="hw-pv-path">' + esc(L.address) + '</label><input id="hw-pv-path" data-pv-path value="/" spellcheck="false" autocomplete="off"></form>' +
      '<div class="hw-pv-size" role="group"><button type="button" class="hw-pv-btn on" data-pv-size="desktop" title="' + esc(L.desktop) + '" aria-label="' + esc(L.desktop) + '" aria-pressed="true">' + icon('desktop') + '</button><button type="button" class="hw-pv-btn" data-pv-size="mobile" title="' + esc(L.mobile) + '" aria-label="' + esc(L.mobile) + '" aria-pressed="false">' + icon('mobile') + '</button></div>' +
      '<a class="hw-pv-btn" data-pv-open href="/" target="_blank" rel="noopener" title="' + esc(L.open) + '" aria-label="' + esc(L.open) + '">' + icon('open') + '</a></div>' +
      '<div class="hw-pv-stage" data-pv-stage><iframe data-pv-frame title="' + esc(L.preview) + '" src="/"></iframe><span class="hw-pv-flash" data-pv-flash hidden>' + esc(L.updated) + '</span></div></section>';
    if (target) target.innerHTML = '<div class="hw-canvas hw-in-cms" data-canvas data-tab="chat">' + tabs +
      '<div class="hw-pane-chat"><div class="hw-chat-top"><label class="sr-only" for="hw-chat-pick">' + esc(L.chats) + '</label><select id="hw-chat-pick" data-chat-select title="' + esc(L.saved) + '"></select><button type="button" class="btn btn-sm" data-new-chat>+ ' + esc(L.newChat) + '</button></div>' +
      '<p class="lead-sm">' + esc(opts.lead) + '</p>' + chatBody + '</div>' + preview + '</div>';
    else $('#app').innerHTML = '<div class="hw-canvas hw-setup-canvas" data-canvas data-tab="chat">' + tabs +
      '<div class="hw-pane-chat"><header class="hw-head"><img src="/admin/assets/logo.svg" alt=""><div><b>' + esc(S.site.name) + '</b><small>HemWeb CMS</small></div></header>' +
      '<h1>' + esc(L.title) + '</h1><p class="lead-sm">' + esc(L.lead) + '</p>' + chatBody + '</div>' + preview + '</div>';
    var root = $('[data-canvas]');
    // chat or preview on a small screen
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-tab-btn]'); if (!b) return;
      var tab = b.getAttribute('data-tab-btn'); root.setAttribute('data-tab', tab);
      $$('[data-tab-btn]').forEach(function (x) { var on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-selected', on ? 'true' : 'false'); });
    });

    // ---- the live preview
    var frame = $('[data-pv-frame]'), pvPath = $('[data-pv-path]'), pvOpen = $('[data-pv-open]'), pvFlash = $('[data-pv-flash]'), flashNext = false, flashTimer = null;
    var here = function () { try { var l = frame.contentWindow.location; return l.pathname + l.search; } catch (e) { return pvPath.value || '/'; } };
    var pvGo = function (p) { p = String(p || '/'); if (p.charAt(0) !== '/') p = '/' + p; try { frame.contentWindow.location.replace(p); } catch (e) { frame.src = p; } };
    var pvReload = function () { try { frame.contentWindow.location.reload(); } catch (e) { frame.src = here(); } };
    frame.addEventListener('load', function () {
      var p = here(); pvPath.value = p; pvOpen.href = p;
      if (flashNext) { flashNext = false; pvFlash.hidden = false; clearTimeout(flashTimer); flashTimer = setTimeout(function () { pvFlash.hidden = true; }, 1800); }
    });
    $('[data-pv-reload]').addEventListener('click', pvReload);
    $('[data-pv-go]').addEventListener('submit', function (e) { e.preventDefault(); pvGo(pvPath.value.trim()); });
    $$('[data-pv-size]').forEach(function (b) {
      b.addEventListener('click', function () {
        $('[data-pv-stage]').classList.toggle('mobile', b.getAttribute('data-pv-size') === 'mobile');
        $$('[data-pv-size]').forEach(function (x) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      });
    });
    // the AI changed something: reload (or go to the page it changed) once it pauses for a moment
    var refreshTo = null, refreshTimer = null;
    var refresh = function (page) {
      if (page) refreshTo = page;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(function () { flashNext = true; var p = refreshTo; refreshTo = null; if (p && p !== here().split('?')[0]) pvGo(p); else pvReload(); }, 700);
    };

    // ---- the AI's steps (its tool calls) while it works
    var rev = 0;
    var baseline = App.api('GET', '/hemweb/activity?since=999999999', undefined, { quiet: true }).then(function (r) { rev = r.rev || 0; }).catch(function () {});
    var stepLine = function (s) {
      var li = document.createElement('li'); li.className = s.ok ? '' : 'bad';
      li.textContent = (SL[s.tool] || s.tool) + (s.what ? ': ' + s.what : '') + (s.page && !s.what ? ' · ' + s.page : '') + (s.ok ? '' : ' (' + L.failed + ')');
      return li;
    };
    // follows the AI's steps into the list of a waiting message; returns stop(), which gives the steps seen
    var watch = function (list) {
      var seen = [], stopped = false, timer = null;
      var tick = function () {
        App.api('GET', '/hemweb/activity?since=' + rev, undefined, { quiet: true }).then(function (r) {
          if (stopped) return;
          (r.steps || []).forEach(function (s) {
            seen.push(s);
            if (list) { list.appendChild(stepLine(s)); list.hidden = false; list.scrollTop = list.scrollHeight; }
            if (s.changed) refresh(s.page);
            else if (s.page && s.tool === 'view_page' && s.page !== here().split('?')[0]) refresh(s.page);
          });
          rev = Math.max(rev, r.rev || 0);
        }).catch(function () {}).then(function () { if (!stopped) timer = setTimeout(tick, 2000); });
      };
      baseline.then(tick);
      return function () { stopped = true; clearTimeout(timer); return seen; };
    };
    var stepsSummary = function (el, seen) {
      if (!seen.length || !el) return;
      var d = document.createElement('details'); d.className = 'hw-steps-done';
      d.innerHTML = '<summary>' + esc(L.steps(seen.length)) + '</summary>';
      var ol = document.createElement('ol'); ol.className = 'hw-steps'; seen.forEach(function (s) { ol.appendChild(stepLine(s)); });
      d.appendChild(ol); el.appendChild(d);
    };
    var waiting = function (text) { var w = add('AI', '<p class="muted">' + esc(text) + '</p><ol class="hw-steps" hidden></ol>', 'wait'); return w; };

    // every chat is kept by the CMS (src/modules/hemweb/chats.js): the page shows it from there
    var log = $('[data-log]'), msg = $('[data-msg]'), err = $('[data-err]'), send = $('[data-send]');
    var chatId = null, fresh = false, me = App.user || {};
    var add = function (who, html, cls) { var d = document.createElement('div'); d.className = 'hw-msg ' + (cls || ''); d.innerHTML = '<b>' + esc(who) + '</b>' + html; log.appendChild(d); log.scrollTop = log.scrollHeight; return d; };
    var show = function (m) {
      if (m.role === 'user') return add(m.user_id && m.user_id !== me.id ? (m.user_name || L.you) : L.you, '<p>' + esc(m.text).replace(/\n/g, '<br>') + '</p>', 'me');
      if (m.role === 'ai') return add('AI', md(m.text));
      if (m.role === 'error') return add('', '<p class="muted small">' + esc(m.text) + '</p>', 'note');
    };
    var pick = $('[data-chat-select]');
    var drawList = function (list) {
      if (!pick) return;
      var opts2 = (fresh || !chatId ? '<option value="">' + esc(L.untitled) + '</option>' : '') + list.map(function (c) {
        return '<option value="' + c.id + '"' + (c.id === chatId ? ' selected' : '') + '>' + esc((c.kind === 'setup' ? L.setup + ' · ' : '') + (c.title || L.untitled) + ' · ' + (App.date ? App.date(c.updated_at) : c.updated_at) + (c.pending ? ' · …' : '')) + '</option>';
      }).join('');
      pick.innerHTML = opts2 || '<option value="">' + esc(L.empty) + '</option>';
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
        // a reply that was still being built when the page was left: wait for it here, with its steps from now on
        if (open && open.job) {
          var wait = waiting(L.building + '…');
          var stop = watch(wait.querySelector('.hw-steps'));
          send.disabled = true;
          waitFor(open.job, wait, Date.parse(String(open.created_at).replace(' ', 'T') + 'Z') || Date.now())
            .then(function (x) { var seen = stop(); wait.remove(); if (x.reply != null) stepsSummary(add('AI', md(x.reply || '')), seen); else if (x.error) add('', '<p class="muted small">' + esc(x.error) + '</p>', 'note'); loadList(); refresh(); })
            .catch(function () { stop(); wait.remove(); }).finally(function () { send.disabled = false; });
        }
      });
    };
    if (pick) pick.addEventListener('change', function () { if (pick.value) openChat(+pick.value); });
    var nb = $('[data-new-chat]');
    if (nb) nb.addEventListener('click', function () { openChat(null).then(function () { fresh = true; loadList(); msg.focus(); }); });
    loadList().then(function (r) { if (r.current) openChat(r.current); }).catch(function () {});
    var input = $('[data-files]'), picked = $('[data-picked]');
    $('[data-attach]').addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () {
      var names = Array.prototype.map.call(input.files, function (f) { return f.name; });
      picked.textContent = names.length ? L.files + ': ' + names.join(', ') : ''; picked.hidden = !names.length;
    });
    // files go to the CMS first (images into the media library); the message tells the AI their ids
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
    // a reply can take minutes when the AI builds a feature: the chat is a job we ask about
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
      var wait, stop = function () { return []; };
      uploadFiles().then(function (attached) {
        var full = (text || L.files) + attached;
        msg.value = '';
        add(L.you, '<p>' + esc(full).replace(/\n/g, '<br>') + '</p>', 'me');
        wait = waiting(L.thinking);
        stop = watch(wait.querySelector('.hw-steps'));
        var started = Date.now();
        return App.api('POST', '/hemweb/chat', { message: full, chat_id: chatId || undefined, new: fresh || undefined }, { quiet: true }).then(function (r) {
          if (r.chat_id) { chatId = r.chat_id; fresh = false; loadList(); }
          return r.pending ? waitFor(r.job, wait, started) : r;
        });
      }).then(function (r) {
        // the last steps can come in just after the reply
        return new Promise(function (ok) { setTimeout(ok, 1200); }).then(function () {
          var seen = stop(); wait.remove(); stepsSummary(add('AI', md(r.reply || '')), seen); loadList(); refresh();
        });
      }).catch(function (x) { stop(); if (wait) wait.remove(); err.textContent = x.status === 503 ? L.offline : x.message; err.hidden = false; loadList(); })
        .finally(function () { send.disabled = false; msg.focus(); });
    });
    msg.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('[data-form]').requestSubmit(); } });
    var fin = $('[data-finish]');
    if (fin) fin.addEventListener('click', function (e) {
      App.busy(e.currentTarget, App.api('POST', '/hemweb/done', {}, { quiet: true }).catch(function () {}).then(function () { history.replaceState(null, '', '#/'); App.start(); }));
    });
    msg.focus();
  }

  // the AI assistant in the CMS (HemWeb-hosted sites, after the setup)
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
    // the site set itself up: its details are the starting point, and nothing else about it is asked
    if (status.site) ['name', 'tagline', 'language', 'public_url', 'email', 'phone', 'address'].forEach(function (k) { if (status.site[k]) S.site[k] = status.site[k]; });
    if (/(?:^|[#&])setup-code=/.test(location.hash)) history.replaceState(null, '', location.pathname);   // a welcome link from before
    if (managed()) {
      var h = info.hemweb;
      S.site.language = h.language || S.site.language;
      // the wizard speaks the language of the site HemWeb installed, unless the user picked one
      if (window.HemwebLang) window.HemwebLang.pick(null, { language: S.site.language });
      if (h.public_url) S.site.public_url = h.public_url;
      if (h.owner) { S.admin.name = S.admin.name || h.owner.name || ''; S.admin.email = S.admin.email || h.owner.email || ''; S.site.email = S.site.email || h.owner.email || ''; }
    }
    // Mollie is on by default in a new shop
    if (info.shop && (info.shop.payments || []).some(function (p) { return p.id === 'mollie'; })) S.pay.mollie = { on: true };
    var app = $('#app');
    app.oninput = function (e) {
      var el = e.target;
      if (el.hasAttribute('data-s')) { set(el.getAttribute('data-s'), el.type === 'checkbox' ? el.checked : el.value); if (el.getAttribute('data-s') === 'admin.password') { var m = $('[data-strength]'); if (m) m.style.width = strength(el.value) * 25 + '%'; } }
    };
    app.onchange = function (e) {
      var el = e.target, n = el.name;
      if (el.hasAttribute('data-s') && el.tagName === 'SELECT' && el.getAttribute('data-s') === 'delivery.carrier') { S.delivery.carrierFields = {}; draw(); return; }
      if (el.type === 'radio') { set(n, el.value); if (n === 'kind' || n === 'shopKind') applyKind(); draw(); return; }
      if (n === 'd_carrier') { S.delivery.carrier = el.checked ? (((info.shop && info.shop.shipping) || [])[0] || {}).id || '' : ''; S.delivery.carrierFields = {}; draw(); return; }
      if (n === 'd_own') { S.delivery.own = el.checked; if (!el.checked) S.delivery.tracking = false; applyKind(); draw(); return; }
      if (n === 'd_pickup') { S.delivery.pickup = el.checked; draw(); return; }
      if (n === 'd_tracking') { S.delivery.tracking = el.checked; applyKind(); draw(); return; }
      if (el.hasAttribute('data-pay')) { var id = el.getAttribute('data-pay'); S.pay[id] = S.pay[id] || {}; S.pay[id].on = el.checked; draw(); return; }
      if (el.hasAttribute('data-supplier')) { var sid = el.getAttribute('data-supplier'); S.suppliers[sid] = S.suppliers[sid] || {}; S.suppliers[sid].on = el.checked; draw(); return; }
      if (el.hasAttribute('data-country')) { var cc = el.getAttribute('data-country'), list = S.delivery.countries; var at = list.indexOf(cc); if (el.checked && at < 0) list.push(cc); if (!el.checked && at >= 0) list.splice(at, 1); el.closest('.chip-check').classList.toggle('on', el.checked); return; }
      if (el.hasAttribute('data-mod')) { S.modules[el.getAttribute('data-mod')] = el.checked; }
    };
    app.onclick = function (e) {
      var t = e.target;
      if (t.closest('[data-next]')) return next(false);
      if (t.closest('[data-skip]')) return next(true);
      if (t.closest('[data-back]')) return go(Math.max(0, open - 1));
      var g = t.closest('[data-goto]'); if (g && !g.disabled) { go(+g.getAttribute('data-goto')); return; }
      var mc = t.closest('[data-mode]'); if (mc) { S.mode = mc.getAttribute('data-mode'); draw(); return; }
      if (t.closest('[data-area-add]')) { S.delivery.areas.push({ name: '', from: '', to: '' }); draw(); var ar = $$('[data-s$=".name"]'); if (ar.length) ar[ar.length - 1].focus(); return; }
      var arm = t.closest('[data-area-remove]'); if (arm) { S.delivery.areas.splice(+arm.getAttribute('data-area-remove'), 1); draw(); return; }
      if (t.closest('[data-box-add]')) { S.boxes.push({ local: '', password: '', again: '' }); draw(); var ins = $$('[data-s$=".local"]'); if (ins.length) ins[ins.length - 1].focus(); return; }
      var rm = t.closest('[data-box-remove]'); if (rm) { S.boxes.splice(+rm.getAttribute('data-box-remove'), 1); draw(); return; }
      var fl = t.closest('[data-filter]'); if (fl) { filter = fl.getAttribute('data-filter'); draw(); return; }
      var tc = t.closest('.theme-card'); if (tc) { S.theme_preset = tc.getAttribute('data-id'); $$('.theme-card').forEach(function (c) { c.classList.toggle('on', c === tc); }); }
    };
    app.onkeydown = function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox' && e.target.type !== 'radio') { e.preventDefault(); next(false); } };
    draw();
  };
})();
