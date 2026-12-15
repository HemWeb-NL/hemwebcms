'use strict';
// The webshop's public pages (rendered inside the theme): the checkout in steps, the order page, sign in / sign up,
// a new password and "My account". Behaviour: /shop-assets/shop.js. Texts in the site's language through T().
const db = require('../../core/db');
const { icon } = require('./icons');   // an icon on every button (10 Dec 2026)
const ic = (name, text) => `${icon(name)}<span>${text}</span>`;

const ICON = {
  google: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z"/></svg>',
  microsoft: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#F25022" d="M1 1h10.5v10.5H1z"/><path fill="#7FBA00" d="M12.5 1H23v10.5H12.5z"/><path fill="#00A4EF" d="M1 12.5h10.5V23H1z"/><path fill="#FFB900" d="M12.5 12.5H23V23H12.5z"/></svg>',
  apple: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.4 12.7c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.8 1.2 1.8 2.6 3.1 2.5 1.3 0 1.7-.8 3.3-.8 1.5 0 1.9.8 3.3.8 1.4 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8 0 0-2.5-1-2.5-4.2zM13.9 5.2c.7-.8 1.2-2 1-3.2-1 0-2.2.7-3 1.5-.6.7-1.2 1.9-1 3.1 1.1.1 2.3-.6 3-1.4z"/></svg>',
};
const json = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
const fx = require('./payments/fx-rates');   // prices in other currencies (15 Dec 2026)
// every way to pay at checkout is the crypto checkout
const onlyCrypto = (providers) => Array.isArray(providers) && providers.length > 0 && providers.every((p) => p && (p.id === 'kraken' || p.provider === 'kraken'));

// the country select: names in the site's language, sorted, the shop's own country (the first code) on top (10 Dec 2026)
function countryOptions(codes, lang, current) {
  const world = require('./countries');
  return world.sorted(codes, lang, codes[0]).map((c) => `<option value="${c}"${c === current ? ' selected' : ''}>${world.name(c, lang).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</option>`).join('');
}
const socialButtons = (social, T, h, next) => social.length ? `<div class="acct-social">${social.map((p) => `<a class="btn btn-social is-${h.esc(p.id)}" href="/account/auth/${h.esc(p.id)}?next=${encodeURIComponent(next)}">${ICON[p.id] || ''}<span>${T('Continue with {}', p.label)}</span></a>`).join('')}</div><p class="acct-or"><span>${T('or')}</span></p>` : '';

// "Continue shopping": the site's shop page (a published page with a products block, in the visitor's language, one with
// search and categories first), else the home page (10 Dec 2026)
function shopPage(lang) {
  try {
    const rows = db.get().prepare(`SELECT id, lang, published FROM pages WHERE status = 'published' AND published LIKE '%"type":"products"%' ORDER BY sort, id`).all();
    const filters = (r) => /"filters":\s*true/.test(r.published || '');
    // in the visitor's language; with search and categories; showing every product; not the home page (10 Dec 2026)
    const homes = (() => { try { return require('../../core/i18n').homeIds(); } catch { return new Set(); } })();
    const score = (r) => (!r.lang || r.lang === lang ? 8 : 0) + (filters(r) ? 4 : 0) + (/"type":"products","data":\{[^}]*"limit":\s*[1-9]/.test(r.published || '') ? 0 : 2) + (homes.has(r.id) ? 0 : 1);
    const best = rows.sort((a, b) => score(b) - score(a))[0];
    const href = best && require('../pages').pathOf(best.id);
    // filters: the page lets visitors choose a category (?cat=), so the product page can link to them
    return href ? { href, filters: filters(best) } : { href: '/', filters: false };
  } catch { return { href: '/', filters: false }; }
}
const shopHref = (lang) => shopPage(lang).href;

const STEPS = [['cart', 'Cart'], ['details', 'Details'], ['delivery', 'Delivery'], ['payment', 'Payment'], ['review', 'Check and pay']];

// ---------- checkout ----------
// every coin a crypto method takes, as logos the way hemweb.nl's footer shows them (10 Dec 2026): the first few stacked
// over each other, then "+N"; hovering or focusing the row fans out every coin. A logo that does not load falls back to
// this site's /coin-icons, then is hidden (shop.js); the names are there for screen readers and on hover.
const COINS_SHOWN = 8;
function coinIcons(list, h, T) {
  const seen = new Set(), one = list.filter((c) => !seen.has(c.symbol) && seen.add(c.symbol));
  const names = one.map((c) => String(c.name || c.symbol).replace(/ \(.*\)$/, ''));
  return `<span class="ck-coins" data-coin-icons tabindex="0" role="group" aria-label="${h.esc(T('{} coins', one.length))}: ${h.esc(names.join(', '))}">${one.map((c, i) => `<span class="ck-coin-i${i >= COINS_SHOWN ? ' is-more' : ''}" title="${h.esc(names[i])}"><img src="${h.esc(c.icon)}" alt="" width="22" height="22" loading="lazy" decoding="async"></span>`).join('')}${one.length > COINS_SHOWN ? `<span class="ck-coins-more" aria-hidden="true">+${one.length - COINS_SHOWN}</span>` : ''}</span>`;
}
// under the crypto method: the customer can pick the coin (and its network) right away, with a search; or choose it on
// the order page after ordering
// the ways to pay, shown in the cart (10 Dec 2026): each method with its icon, crypto with the logos of its coins
function accepts(providers, h, T) {
  if (!providers || !providers.length) return '';
  return `<div class="ck-accepts"><span class="ck-accepts__h">${h.esc(T('Pay with'))}</span>${providers.map((p) => (p.icons && p.icons.length > 1
    ? `<span class="ck-accept ck-accept--coins">${coinIcons(p.icons, h, T)}</span>`
    : `<span class="ck-accept"><span class="ck-pay-logo is-${h.esc(p.provider)} is-m-${h.esc(p.method)}" aria-hidden="true"></span>${h.esc(T(p.name))}</span>`)).join('')}</div>`;
}

function coinPick(list, h, T) {
  return `<div class="ck-coinpick" data-coin-pick>
    <p class="ck-coinpick__q">${h.esc(T('Pay with which coin? You can also choose after ordering.'))}</p>
    ${list.length > 8 ? `<input type="search" class="ck-coinsearch" placeholder="${h.esc(T('Search a coin'))}" aria-label="${h.esc(T('Search a coin'))}" data-coin-search autocomplete="off">` : ''}
    <div class="ck-coinlist" role="radiogroup" aria-label="${h.esc(T('Coin'))}">${list.map((c) => `<label class="ck-coin" data-coin-name="${h.esc(`${c.name} ${c.symbol} ${c.network}`.toLowerCase())}"><input type="radio" name="coin" value="${h.esc(c.id)}" data-symbol="${h.esc(String(c.symbol || '').toUpperCase())}"><img src="${h.esc(c.icon)}" alt="" width="24" height="24" loading="lazy" decoding="async"><span><b>${h.esc(c.name)}</b><small>${h.esc(c.symbol)}${c.network ? ' · ' + h.esc(c.network) : ''}</small></span></label>`).join('')}</div>
    <p class="ck-coinnone" data-coin-none hidden>${h.esc(T('No coin found.'))}</p>
  </div>`;
}

function checkout({ s, T, h, customer, providers, social, lang, points, ordering = { open: true, message: '' }, ahead = null }) {
  const countries = require('./index').countryList(s);
  const cfg = {
    currency: s.currency, mode: s.mode, open: !!s.checkout_enabled, terms: s.terms_url || '',
    shipping_cents: s.shipping_cents, free_from_cents: s.free_shipping_from_cents || 0,
    pickup: s.pickup ? { label: s.pickup_label || T('Pick up'), address: s.pickup_address || '', note: s.pickup_note || '' } : null,
    providers, accounts: s.accounts !== false, guest: s.guest_checkout !== false,
    customer: customer ? { name: customer.name, email: customer.email, phone: customer.phone || '', addresses: db.json.parse(customer.addresses, []) } : null,
    countries, points: points || null,
    // prices in other currencies (./payments/fx-rates.js): what the summary says the customer pays, in the shop's currency
    pay_base: fx.displayOn(s) ? (onlyCrypto(providers) ? T('You pay {} (in crypto at checkout)') : T('You pay {}')) : '',
    // local selling (./local.js)
    ordering, ahead, min_age: s.min_age || 0, phone_required: !!s.phone_required, lookup: !!s.address_lookup, areas_only: !!s.areas_only,
    // the address form per country (./address-formats.js) and the address suggestions (./address-lookup.js)
    address: { suggest: s.address_provider || '', by: s.address_provider ? (require('./address-lookup').get(s.address_provider) || {}).name || '' : '',
      // compact (10 Dec 2026): per country only the labels that differ from `labels`, one autocomplete map; shop.js merges
      ...(() => { const AF = require('./address-formats'); return { labels: AF.localize({ labels: AF.labels() }, T).labels, autocomplete: AF.AUTOCOMPLETE,
        formats: Object.fromEntries(countries.map((cc) => [cc, AF.localize(AF.compact(cc), T)])) }; })() },
  };
  const lookup = cfg.lookup;
  const maxBirth = (() => { const d = new Date(); d.setFullYear(d.getFullYear() - (cfg.min_age || 0)); return d.toISOString().slice(0, 10); })();
  const field = (name, label, attrs = '', cls = '') => `<label class="ck-field${cls ? ' ' + cls : ''}"><span>${label}</span><input name="${name}" ${attrs}><small class="ck-err" data-err="${name}"></small></label>`;
  const steps = STEPS.map(([id, label], i) => `<li data-step-tab="${id}"><button type="button" data-goto="${id}" disabled><span class="ck-num">${i + 1}</span><span class="ck-label">${T(label)}</span></button></li>`).join('');
  return `<section class="page-head ck-head"><div class="wrap"><h1>${T('Checkout')}</h1>${fx.slot(T, 'in-checkout')}</div></section>
<section class="sec ck"><div class="wrap ck-grid" data-checkout-app>
  <nav class="ck-progress" aria-label="${T('Steps')}"><ol class="ck-steps">${steps}</ol></nav>
  <script type="application/json" id="hw-checkout">${json(cfg)}</script>
  <div class="ck-main">
    <section class="ck-step card" data-step="cart" aria-labelledby="ck-h-cart">
      <h2 id="ck-h-cart">${T('Your cart')}</h2>
      <div class="ck-lines" data-cart-lines><p>${T('Loading…')}</p></div>
      <div class="ck-free" data-free hidden></div>
      <p class="ck-closed" data-closed role="status"${ordering.open ? ' hidden' : ''}>${h.esc(ordering.message)}</p>
      <div class="ck-actions"><a class="btn btn-ghost-dark" href="${h.esc(shopHref(lang))}" data-shop-link>${ic('arrow-left', T('Continue shopping'))}</a><button type="button" class="btn btn-red" data-next ${s.checkout_enabled ? '' : 'disabled'}>${s.checkout_enabled ? ic('arrow-right', T('Checkout')) : ic('lock', T('Checkout is closed'))}</button></div>
      ${accepts(providers, h, T)}
    </section>

    <section class="ck-step card" data-step="details" hidden aria-labelledby="ck-h-details">
      <h2 id="ck-h-details">${T('Your details')}</h2>
      ${cfg.accounts ? `<div class="ck-account" data-account-box>
        <div data-when-guest>
          <p class="ck-hint">${T('Have an account? Sign in to use your saved addresses and see your orders.')}</p>
          ${socialButtons(social, T, h, '/cart#details')}
          <form class="ck-signin" data-ck-login data-captcha="login" novalidate>
            <div class="grid2">${field('login_email', T('Email'), 'type="email" autocomplete="email"')}${field('login_password', T('Password'), 'type="password" autocomplete="current-password"')}</div>
            <p class="ck-err" data-err="login"></p>
            <div class="ck-row"><button class="btn btn-ghost-dark btn-sm">${ic('user', T('Sign in'))}</button><a class="small" href="/account?forgot=1">${T('Forgot your password?')}</a></div>
          </form>
          ${cfg.guest ? `<p class="acct-or"><span>${T('or continue as a guest')}</span></p>` : `<p class="note">${T('Sign in or create an account to order.')} <a href="/account?next=%2Fcart%23details">${T('Create an account')}</a></p>`}
        </div>
        <div data-when-signed-in hidden class="ck-signed"><span data-signed-as></span> <button type="button" class="linklike" data-ck-logout>${T('Sign out')}</button></div>
      </div>` : ''}
      <form class="ck-form" data-form="details" novalidate>
        <div class="grid2">
          ${field('email', T('Email'), 'type="email" autocomplete="email" required', 'span2')}
          ${field('name', T('Name'), 'autocomplete="name" required')}
          ${field('phone', cfg.phone_required ? T('Phone (for the delivery)') : T('Phone (optional)'), `type="tel" autocomplete="tel"${cfg.phone_required ? ' required' : ''}`)}
          ${cfg.min_age ? field('birthdate', T('Date of birth'), `type="date" autocomplete="bday" required max="${maxBirth}" min="1900-01-01"`, 'span2') + `<p class="note span2 ck-age-note">${T('We only sell to customers of {} and older. Keep your ID ready at delivery.', cfg.min_age)}</p>` : ''}
        </div>
        <div class="ck-actions"><button type="button" class="btn btn-ghost-dark" data-back>${ic('arrow-left', T('Back'))}</button><button class="btn btn-red">${ic('arrow-right', T('Continue'))}</button></div>
      </form>
    </section>

    <section class="ck-step card" data-step="delivery" hidden aria-labelledby="ck-h-delivery">
      <h2 id="ck-h-delivery">${T('Delivery')}</h2>
      <form class="ck-form" data-form="delivery" novalidate>
        <div class="ck-choices" data-delivery-choices>
          <label class="ck-choice"><input type="radio" name="delivery" value="ship" checked><span class="ck-choice__body"><b>${T('Delivery to your address')}</b><small data-ship-price></small></span></label>
          ${cfg.points ? `<label class="ck-choice"><input type="radio" name="delivery" value="point"><span class="ck-choice__body"><b>${h.esc(cfg.points.label)}</b><small data-point-price></small></span></label>` : ''}
          ${cfg.pickup ? `<label class="ck-choice"><input type="radio" name="delivery" value="pickup"><span class="ck-choice__body"><b>${h.esc(cfg.pickup.label)}</b><small>${T('Free')}${cfg.pickup.address ? ' · ' + h.esc(cfg.pickup.address) : ''}</small></span></label>` : ''}
        </div>
        <div data-address>
          <label class="ck-field" data-saved-wrap hidden><span>${T('Saved addresses')}</span><select data-saved></select></label>
          <label class="ck-field" data-country-wrap${countries.length > 1 ? '' : ' hidden'}><span>${T('Country')}</span><select name="country" autocomplete="country">${countryOptions(countries, lang, countries[0])}</select></label>
          ${cfg.address.suggest ? `<div class="ck-ac" data-ac>
            <label class="ck-field"><span>${T('Find your address')}</span><input data-ac-input type="search" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="ck-ac-list" placeholder="${T('Start typing your street and house number')}"></label>
            <ul class="ck-ac__list" id="ck-ac-list" role="listbox" data-ac-list hidden></ul>
            <p class="note ck-ac__by">${T('Pick your address to fill in the fields below, or fill them in yourself.')} <span>${h.esc(cfg.address.by)}</span></p>
          </div>` : ''}
          <div class="ck-addr" data-addr></div>
          <p class="ck-lookup-msg" data-lookup-msg aria-live="polite"></p>
          ${cfg.areas_only ? `<p class="note ck-area" data-area-msg></p>` : ''}
        </div>
        ${cfg.points ? `<div class="ck-points" data-points hidden>
          <div class="ck-points__search">
            <label class="ck-field"><span>${T('Postal code')}</span><input name="point_postal" autocomplete="postal-code" inputmode="text"></label>
            <label class="ck-field"><span>${T('House number')}</span><input name="point_number" inputmode="numeric" autocomplete="off"></label>
            ${countries.length > 1 ? `<label class="ck-field"><span>${T('Country')}</span><select name="point_country">${countryOptions(countries, lang, countries[0])}</select></label>` : ''}
            <button type="button" class="btn btn-ghost-dark" data-point-search>${ic('search', T('Search'))}</button>
          </div>
          <p class="ck-err" data-err="point" role="alert"></p>
          <div class="ck-point-list" data-point-list aria-live="polite"></div>
        </div>` : ''}
        ${cfg.pickup && cfg.pickup.note ? `<p class="note" data-pickup-note hidden>${h.esc(cfg.pickup.note)}</p>` : ''}
        ${ahead ? `<fieldset class="ck-when" data-when>
          <legend>${T('When do you want your order?')}</legend>
          <div class="ck-row ck-row--2">
            <label class="ck-field"><span>${T('Day')}</span><select name="when_day"></select></label>
            <label class="ck-field" data-when-time-wrap><span>${T('Time')}</span><select name="when_time"></select></label>
          </div>
          <small class="ck-err" data-err="when_day" role="alert"></small>
        </fieldset>` : ''}
        <div class="ck-actions"><button type="button" class="btn btn-ghost-dark" data-back>${ic('arrow-left', T('Back'))}</button><button class="btn btn-red">${ic('arrow-right', T('Continue'))}</button></div>
      </form>
    </section>

    <section class="ck-step card" data-step="payment" hidden aria-labelledby="ck-h-payment">
      <h2 id="ck-h-payment">${T('Payment')}</h2>
      <form class="ck-form" data-form="payment" novalidate>
        ${providers.length ? `<div class="ck-choices">${providers.map((p, i) => `<label class="ck-choice" data-option="${h.esc(p.id)}"><input type="radio" name="provider" value="${h.esc(p.id)}"${i === 0 ? ' checked' : ''}><span class="ck-choice__body"><b>${h.esc(T(p.name))}</b>${p.icons && p.icons.length > 1 ? coinIcons(p.icons, h, T) : p.methods ? `<small>${h.esc(T(p.methods))}</small>` : ''}${p.method && p.by && p.methods !== p.by && p.name !== p.by ? `<small class="ck-by">${h.esc(T('via {}', p.by))}</small>` : ''}</span><span class="ck-fee" data-fee="${h.esc(p.id)}"${p.fee ? '' : ' hidden'}></span><span class="ck-pay-logo is-${h.esc(p.provider)} is-m-${h.esc(p.method)}" aria-hidden="true"></span></label>${p.icons && p.icons.length > 1 ? coinPick(p.icons, h, T) : ''}`).join('')}</div>`
          : `<p class="form-error">${T('Payments are not set up yet.')}</p>`}
        <p class="ck-err" data-err="provider"></p>
        <div class="ck-actions"><button type="button" class="btn btn-ghost-dark" data-back>${ic('arrow-left', T('Back'))}</button><button class="btn btn-red"${providers.length ? '' : ' disabled'}>${ic('arrow-right', T('Continue'))}</button></div>
      </form>
    </section>

    <section class="ck-step card" data-step="review" hidden aria-labelledby="ck-h-review">
      <h2 id="ck-h-review">${T('Check and pay')}</h2>
      <div class="ck-review" data-review></div>
      <form class="ck-form" data-form="review" data-captcha="checkout" novalidate>
        <label class="ck-field"><span>${T('Note (optional)')}</span><textarea name="note" rows="2" maxlength="1000"></textarea></label>
        ${cfg.accounts ? `<div data-create-account hidden class="ck-create">
          <label class="check"><input type="checkbox" name="create_account"> ${T('Create an account with these details, so you can follow your orders')}</label>
          <div data-create-fields hidden>${field('password', T('Choose a password (at least 8 characters)'), 'type="password" autocomplete="new-password" minlength="8"')}
          <label class="check"><input type="checkbox" name="marketing"> ${T('Send me news and offers now and then')}</label></div>
        </div>` : ''}
        ${cfg.min_age ? `<label class="check ck-idcheck"><input type="checkbox" name="id_check"> ${T('I am {} or older and will show my ID at delivery', cfg.min_age)}</label><p class="ck-err" data-err="id_check"></p>` : ''}
        ${s.terms_url ? `<label class="check ck-terms"><input type="checkbox" name="terms"> ${T('I accept the')} <a href="${h.esc(s.terms_url)}" target="_blank" rel="noopener">${T('terms and conditions')}</a></label><p class="ck-err" data-err="terms"></p>` : ''}
        <p class="form-error" data-error hidden></p>
        <div class="ck-actions"><button type="button" class="btn btn-ghost-dark" data-back>${ic('arrow-left', T('Back'))}</button><button class="btn btn-red ck-pay" data-pay>${ic('lock', T('Pay'))}</button></div>
        ${s.mode === 'test' ? `<p class="note ck-test">${T('Test mode: no real money is charged.')}</p>` : ''}
        <p class="note ck-secure"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2"/></svg>${T('You pay on the secure page of the payment provider.')}</p>
      </form>
    </section>
  </div>
  <aside class="ck-side">
    <div class="card ck-summary">
      <button type="button" class="ck-summary__toggle" data-summary-toggle aria-expanded="false"><span>${T('Order summary')}</span><b data-summary-total></b></button>
      <div class="ck-summary__body" data-summary-body>
        <h3>${T('Order summary')}</h3>
        <div data-summary-lines></div>
        <div class="cart__totals" data-cart-totals></div>
      </div>
    </div>
  </aside>
</div></section>`;
}

// ---------- order ----------
function order({ o, T, h, copy, bank, provider, pickup, signedIn, parcels = [], carrierName = (x) => x, payLink = '', payView = null, methodName = '' }) {
  // the order's amounts in the visitor's currency too, like its total (coin-price.js): every line, shipping and the VAT,
  // not only the total (10 Dec 2026); inline, so no second line under them
  // paid in crypto: in that coin at the payment's own price, the same as "What you pay" (data-fixed)
  const fx = payView && payView.symbol && payView.price > 0 ? payView : null;
  const fixed = (c) => (fx ? ` data-fixed="${h.esc(fx.symbol)}:${+((c || 0) / 100 / fx.price).toFixed(8)}"` : '');
  const cm = (c) => ((o.currency || 'EUR') === 'EUR' ? `<span data-cents="${Math.round(c || 0)}" data-coin-inline${fixed(c)}>${h.money(c, o.currency)}</span>` : h.money(c, o.currency));
  const [title, text] = copy;
  const ok = ['paid', 'processing', 'shipped', 'completed'].includes(o.status);
  const steps = ['pending_payment', 'paid', 'processing', 'shipped', 'completed'];
  const at = steps.indexOf(o.status);
  // a site module's payment (delivery 'none'): nothing is shipped
  const track = at >= 0 && !['pickup', 'none'].includes(o.delivery) ? `<ol class="order-track">${[['paid', 'Paid'], ['processing', 'Being prepared'], ['shipped', 'Shipped'], ['completed', 'Delivered']].map(([k, l]) => `<li class="${steps.indexOf(k) <= at ? 'is-done' : ''}${k === o.status ? ' is-now' : ''}"><span></span>${T(l)}</li>`).join('')}</ol>` : '';
  return `<section class="page-head"><div class="wrap"><p class="eyebrow">${T('Order')} ${h.esc(o.number)}</p><h1>${h.esc(title)}</h1></div></section>
<section class="sec"><div class="wrap wrap-narrow" data-order="${h.esc(o.token)}" data-status="${h.esc(o.status)}" ${ok || bank || payView ? 'data-clear-cart' : ''}>
  <p class="lead">${h.esc(bank ? T('Thank you for your order. Transfer the amount below and we will send your order as soon as the payment is in.') : text)}</p>
  ${track}
  ${bank ? `<div class="card bank-box"><h2>${T('Bank transfer')}</h2><dl>
    <dt>${T('Amount')}</dt><dd><b>${h.money(o.total_cents, o.currency)}</b></dd>
    <dt>${T('To')}</dt><dd>${h.esc(bank.name)}</dd>
    <dt>IBAN</dt><dd><b class="mono">${h.esc(bank.iban)}</b></dd>
    ${bank.bic ? `<dt>BIC</dt><dd class="mono">${h.esc(bank.bic)}</dd>` : ''}
    <dt>${T('Mention')}</dt><dd><b class="mono">${h.esc(bank.reference)}</b></dd></dl>
    <p class="note">${T('Please pay within {} days. We also sent these details by email.', bank.days)}</p></div>` : ''}
  ${payLink ? `<div class="card pay-link-box"><h2>${T('Pay with Tikkie')}</h2><p>${T('Pay {} with iDEAL on the Tikkie page. This page updates by itself once the payment is in.', h.money(o.total_cents, o.currency))}</p>
    <p><a class="btn btn-red" href="${h.esc(payLink)}" target="_blank" rel="noopener">${ic('card', T('Pay with Tikkie'))}</a></p><p class="note">${T('Or open this link on your phone:')} <a href="${h.esc(payLink)}" target="_blank" rel="noopener" class="mono">${h.esc(payLink)}</a></p></div>` : ''}
  ${payView ? cryptoBox(payView, { T, h, o }) : ''}
  ${parcels.length ? `<div class="card order-parcels"><h2>${T('Track your parcel')}</h2>${parcels.map((x) => `<div class="parcel"><div><b>${h.esc(T(x.status_label))}</b><small>${h.esc(carrierName(x.carrier))}${x.tracking_number ? ' · <span class="mono">' + h.esc(x.tracking_number) + '</span>' : ''}</small></div>${x.tracking_url ? `<a class="btn btn-red btn-sm" href="${h.esc(x.tracking_url)}" target="_blank" rel="noopener">${ic('truck', T('Track & trace'))}</a>` : ''}</div>`).join('')}</div>` : ''}
  ${o.point ? `<div class="card order-point"><h2>${T('Your pick-up point')}</h2><p><b>${h.esc(o.point.name)}</b><br>${h.esc(o.point.street)} ${h.esc(o.point.number)}<br>${h.esc(o.point.postal_code)} ${h.esc(o.point.city)}</p><p class="note">${T('We let you know when your parcel is ready to collect.')}</p></div>` : ''}
  ${pickup && ok ? `<div class="card"><h2>${h.esc(pickup.pickup_label || T('Pick up'))}</h2>${pickup.pickup_address ? `<p>${h.esc(pickup.pickup_address)}</p>` : ''}${pickup.pickup_note ? `<p class="note">${h.esc(pickup.pickup_note)}</p>` : ''}</div>` : ''}
  <div class="card order-summary">
    ${o.items.map(l => `<div class="line"><span>${l.qty} × ${h.esc(l.name)}</span><span>${cm(l.total_cents)}</span></div>`).join('')}
    ${o.deposit_cents ? `<div class="line"><span>${T('Deposit')}</span><span>${cm(o.deposit_cents)}</span></div>` : ''}
    ${o.delivery === 'none' ? '' : `<div class="line"><span>${o.delivery === 'pickup' ? T('Pick-up') : o.delivery === 'point' ? T('Delivery to a pick-up point') : T('Shipping')}</span><span>${o.shipping_cents ? cm(o.shipping_cents) : T('Free')}</span></div>`}
    ${o.payment_fee_cents ? `<div class="line"><span>${T('Payment costs')}</span><span>${cm(o.payment_fee_cents)}</span></div>` : ''}
    <div class="line total"><span>${T('Total')}</span><span><span${(o.currency || 'EUR') === 'EUR' ? ` data-cents="${o.total_cents}"${fixed(o.total_cents)}` : ''}>${h.money(o.total_cents, o.currency)}</span></span></div>
    ${o.refunded_cents ? `<div class="line"><span>${T('Refunded')}</span><span>− ${cm(o.refunded_cents)}</span></div>` : ''}
    <p class="note">${T('Including {} VAT', cm(o.vat_cents))}${methodName || provider ? ' · ' + h.esc(methodName || T(provider.name)) : ''}</p>
  </div>
  <div class="actions">${['canceled', 'expired', 'failed'].includes(o.status) ? `<a class="btn btn-red" href="/cart#review">${ic('refresh', T('Try again'))}</a>` : `<a class="btn btn-ghost-dark" href="/">${ic('arrow-left', T('Back to the website'))}</a>`}${signedIn ? `<a class="btn btn-ghost-dark" href="/account#orders">${ic('bag', T('My orders'))}</a>` : ''}</div>
</div></section>`;
}

// ---------- paying in crypto (payments/kraken.js) ----------
// In steps: choose a coin → pay (amount, network, address, wallet) → confirmation by the network → processing → done,
// with the time left to pay. The customer never sees the name of the exchange.
const CX_STEPS = ['Choose a coin', 'Pay', 'Confirmation', 'Processing', 'Done'];
// the QR code of the payment (payments/qr.js); nothing when it cannot be made
function qrSvg(text, label) { try { return require('./payments/qr').svg(text, { label, px: 168 }); } catch { return ''; } }
function cryptoBox(v, { T, h, o }) {
  const money = (eur) => h.money(Math.round(eur * 100), o.currency || 'EUR');
  // "What you pay" in the visitor's currency too (coin-price.js, 10 Dec 2026): in the coin being paid at this
  // payment's own price (data-fixed), so the lines add up to the amount to send; in other currencies at today's rate
  const eurOrder = (o.currency || 'EUR') === 'EUR';
  const cm = (eur) => (eurOrder ? `<span data-cents="${Math.round(eur * 100)}" data-coin-inline${v.symbol && v.price > 0 ? ` data-fixed="${h.esc(v.symbol)}:${+(eur / v.price).toFixed(8)}"` : ''}>${money(eur)}</span>` : money(eur));
  // the price of one coin: a coin worth less than a cent (PEP) with its significant digits
  const unitMoney = (eur) => (eur >= 0.01 ? money(eur) : new Intl.NumberFormat(v.lang || 'en', { style: 'currency', currency: o.currency || 'EUR', maximumSignificantDigits: 3 }).format(eur));
  const sym = v.symbol ? ` ${h.esc(v.symbol)}` : '';
  const pct = (n) => (/^(nl|de|fr|es|it|pt)/.test(v.lang || '') ? String(n).replace('.', ',') : String(n));
  const copy = (val, label) => `<button type="button" class="cx-copy" data-copy="${h.esc(val)}" aria-label="${h.esc(T('Copy') + ' ' + label)}">${ic('copy', T('Copy'))}</button>`;
  const icon = (src, cls = 'cx-icon') => (src ? `<img class="${cls}" src="${h.esc(src)}" alt="" width="40" height="40" loading="lazy">` : '');
  // many coins: a search field above them (crypto.js filters as you type)
  const coins = (list) => (list.length > 8 ? `<label class="cx-search"><span class="cx-sr">${T('Search a coin')}</span><input type="search" data-coin-search placeholder="${h.esc(T('Search a coin'))}" autocomplete="off"></label>` : '') + `<div class="cx-coins">${list.map((c) => `<button type="button" class="cx-coin" data-coin="${h.esc(c.id)}" data-find="${h.esc((c.name + ' ' + c.symbol + ' ' + c.network).toLowerCase())}"${c.id === v.coin ? ' aria-current="true"' : ''}>${icon(c.icon)}<span><b>${h.esc(c.name)}</b><small>${h.esc(c.symbol)}${c.network ? ' · ' + h.esc(c.network) : ''}</small></span></button>`).join('')}</div><p class="cx-note" data-coin-none hidden>${T('No coin found.')}</p>`;
  const steps = `<ol class="cx-steps">${CX_STEPS.map((s, i) => `<li class="${i < v.step ? 'is-done' : i === v.step ? 'is-now' : ''}"${i === v.step ? ' aria-current="step"' : ''}><span class="cx-dot">${i < v.step ? '✓' : i + 1}</span><span class="cx-label">${T(s)}</span></li>`).join('')}</ol>`;
  const timer = v.timed && !v.expired ? `<div class="cx-timer" data-timer data-deadline="${h.esc(v.deadline)}" data-created="${h.esc(v.createdAt)}"><div class="cx-timer-top"><span>${T('Time left to pay')}</span><b data-timer-text>${T('{} min', Math.max(0, Math.ceil((Date.parse(v.deadline) - Date.now()) / 60000)))}</b></div><span class="cx-bar"><i data-timer-bar></i></span></div>` : '';
  const f = v.fees;
  const fees = f ? `<details class="cx-fees"><summary>${T('What you pay')}</summary><dl>
    <dt>${T('Order')}</dt><dd>${cm(v.eur)}</dd>
    ${f.surcharge ? `<dt>${T('Crypto surcharge ({}%)', pct(f.surchargePct))}</dt><dd>${cm(f.surcharge)}</dd>` : ''}
    ${f.exchange ? `<dt>${f.via ? T('Exchange fee via {} ({}%)', h.esc(f.via), pct(f.exchangePct)) : T('Exchange fee ({}%)', pct(f.exchangePct))}</dt><dd>${cm(f.exchange)}</dd>` : ''}
    ${f.conversion ? `<dt>${T('Price difference while selling')}</dt><dd>${cm(f.conversion)}</dd>` : ''}
    ${f.withdrawal ? `<dt>${T('Payout fee')}</dt><dd>${cm(f.withdrawal)}</dd>` : ''}
    ${f.deposit ? `<dt>${T('Deposit fee')}</dt><dd>${cm(f.deposit)}</dd>` : ''}
    ${f.minimum ? `<dt>${T('Raised to the minimum amount')}</dt><dd>${cm(f.minimum)}</dd>` : ''}
    <dt class="cx-total">${T('Total')}</dt><dd class="cx-total">${eurOrder ? `<span data-cents="${Math.round(v.total * 100)}" data-coin-inline data-hide-in="${h.esc(v.symbol || '')}">${money(v.total)}</span><span data-hide-in="${h.esc(v.symbol || '')}"> = </span>` : `${money(v.total)} = `}${h.esc(v.amount)}${sym}</dd>
    ${v.networkFee ? `<dt class="cx-net">${T('Network fee, added by your wallet')}</dt><dd class="cx-net">≈ ${cm(v.networkFee.eur)}</dd>` : ''}</dl>
    <p class="cx-note">${T('At the current price of {} per {}.', unitMoney(v.price), h.esc(v.symbol))}</p></details>` : '';
  const pay = (amount) => `<div class="cx-pay">
    <div class="cx-amount">${icon(v.icon, 'cx-icon cx-icon-lg')}<div><small>${T('Send exactly')}</small><b class="cx-mono">${h.esc(amount)}${sym}</b></div>${copy(amount, T('Amount'))}</div>
    ${v.networkFee ? `<p class="cx-netfee">${T('Your wallet adds a network fee of about {} on top.', money(v.networkFee.eur))}</p>` : `<p class="cx-netfee">${T('Your wallet adds the network fee on top.')}</p>`}
    ${v.qr ? `<figure class="cx-qr">${qrSvg(amount === v.amount ? v.qr : v.address, T('QR code to pay with a wallet app'))}<figcaption>${v.test ? T('Test mode: a preview, the address is not a real one') : T('Scan with your wallet app')}</figcaption></figure>` : ''}
    <div class="cx-row"><small>${T('Network')}</small><b>${h.esc(v.network)}</b></div>
    <div class="cx-row cx-row-address"><small>${T('Address')}</small><code class="cx-mono cx-address">${h.esc(v.address)}</code>${copy(v.address, T('Address'))}</div>
    <p class="cx-warn">${T('Send only {} on the {} network to this address. Anything else is lost.', h.esc(v.symbol), h.esc(v.network))}</p>
    ${v.wallet ? `<div class="cx-wallet"${v.wallet.evm ? ` data-evm="${h.esc(JSON.stringify(v.wallet.evm))}"` : ''}>
      ${v.wallet.evm ? `<button type="button" class="cx-btn cx-btn-main" data-wallet hidden>${ic('card', T('Pay with your browser wallet'))}</button>` : ''}
      ${v.wallet.link ? `<a class="cx-btn" href="${h.esc(v.wallet.link)}" data-wallet-link>${ic('arrow-right', T('Open in your wallet app'))}</a>` : ''}
      <p class="cx-error" data-wallet-error hidden></p></div>` : ''}
  </div>`;
  let title = T('Pay with crypto'), body = '';
  if (v.status === 'choose' && !v.expired) {
    body = `<p class="cx-lead">${T('Choose the coin you want to pay with. You see the exact amount right after.')}</p>${coins(v.coins || [])}`;
  } else if (v.expired && !v.received) {
    body = `<p class="cx-lead">${T('The time to pay has run out and nothing has arrived.')}</p><p class="cx-note">${T('Already sent it? Then you need not do anything: we still process it as soon as it arrives.')}</p>`;
  } else if (v.status === 'awaiting' && v.late) {
    title = T('Pay with {}', h.esc(v.name));
    body = `<div class="cx-wait"><span class="cx-spin" aria-hidden="true"></span><div><p class="cx-lead">${T('The time to pay is over.')}</p><p>${T('Already sent it? A payment in {} can take up to {} minutes before it shows up; we keep watching for it. You can close this page.', h.esc(v.name), v.confirmMinutes || 30)}</p></div></div>`;
  } else if (v.status === 'awaiting') {
    title = T('Pay with {}', h.esc(v.name));
    body = `${pay(v.amount)}
      ${v.txid ? `<p class="cx-note">${T('Your wallet sent transaction {}. We wait for it to arrive.', `<span class="cx-mono">${h.esc(v.txid.slice(0, 18))}…</span>`)}</p>` : ''}
      ${fees}
      ${v.coins && v.coins.length > 1 ? `<details class="cx-other"><summary>${T('Pay with another coin')}</summary>${coins(v.coins)}</details>` : ''}`;
  } else if (v.status === 'confirming') {
    title = T('Pay with {}', h.esc(v.name));
    body = `<div class="cx-wait"><span class="cx-spin" aria-hidden="true"></span><div><p class="cx-lead">${T('We see your payment.')}</p><p>${T('It is waiting for confirmations on the {} network; that can take up to {} minutes. You can close this page.', h.esc(v.network), v.confirmMinutes || 60)}</p></div></div>`;
  } else if (v.status === 'underpaid') {
    title = T('Pay with {}', h.esc(v.name));
    body = `<p class="cx-lead">${T('We received {}; {} is still missing. Send the rest to the same address.', `<b>${h.esc(v.received)}${sym}</b>`, `<b>${h.esc(v.left)}${sym}</b>`)}</p>${pay(v.left)}`;
  } else if (v.processing) {
    title = T('Pay with {}', h.esc(v.name));
    body = `<div class="cx-wait"><span class="cx-spin" aria-hidden="true"></span><div><p class="cx-lead">${T('Your payment is in.')}</p><p>${T('We are processing it now and confirm your order as soon as that is done; you get an email. You can close this page.')}</p></div></div>`;
  }
  return `<div class="crypto-box" data-crypto="${h.esc(o.token)}" data-state="${h.esc(v.status + (v.expired ? '-expired' : ''))}">
  <div class="cx-head">${v.icon && v.status !== 'choose' ? icon(v.icon) : ''}<h2>${title}</h2>${v.test ? `<span class="cx-test">${T('Test mode')}</span>` : ''}</div>
  ${steps}
  ${timer}
  <div class="cx-body">${body}</div>
  ${v.test && v.address && ['awaiting', 'underpaid'].includes(v.status) ? `<p class="cx-note cx-test-row">${T('Test mode: nothing is really paid.')} <button type="button" class="cx-btn cx-btn-small" data-simulate>${ic('check', T('Simulate the payment'))}</button></p>` : ''}
  <script src="/shop-assets/crypto.js" defer></script>
</div>`;
}

// ---------- sign in / create an account ----------
function signIn({ T, h, social, error, next, names }) {
  const f = (name, label, attrs) => `<label class="ck-field"><span>${label}</span><input name="${name}" ${attrs}></label>`;
  return `<section class="page-head"><div class="wrap"><h1>${T('Sign in')}</h1><p class="lead">${T('Follow your orders, save your addresses and check out faster.')}</p></div></section>
<section class="sec"><div class="wrap acct" data-account-page data-next="${h.esc(next)}">
  ${error ? `<p class="form-error acct-msg">${h.esc(error)}</p>` : ''}
  <div class="acct-grid">
    <div class="card acct-card">
      <h2>${T('Sign in')}</h2>
      ${socialButtons(social, T, h, next)}
      <form data-captcha="login" data-account-form="login" novalidate${names ? ' data-names' : ''}>
        ${names ? f('email', T('Email or name'), 'type="text" autocomplete="username" autocapitalize="off" spellcheck="false" required') : f('email', T('Email'), 'type="email" autocomplete="email" required')}
        ${f('password', T('Password'), 'type="password" autocomplete="current-password" required')}
        <p class="form-error" data-error hidden></p>
        <div class="ck-row"><button class="btn btn-red">${ic('user', T('Sign in'))}</button><button type="button" class="linklike" data-show-forgot>${T('Forgot your password?')}</button></div>
      </form>
      <form data-captcha="login" data-account-form="forgot" hidden novalidate>
        <p class="note">${T('Enter your email address and we will send you a link to choose a new password.')}</p>
        ${f('email', T('Email'), 'type="email" autocomplete="email" required')}
        <p class="form-error" data-error hidden></p><p class="form-ok" data-ok hidden></p>
        <div class="ck-row"><button class="btn btn-red">${ic('mail', T('Send the link'))}</button><button type="button" class="linklike" data-show-login>${T('Back to sign in')}</button></div>
      </form>
    </div>
    <div class="card acct-card">
      <h2>${T('New here?')}</h2>
      <form data-captcha="login" data-account-form="register" novalidate>
        ${f('name', T('Name'), 'autocomplete="name" required')}
        ${f('email', T('Email'), 'type="email" autocomplete="email" required')}
        ${f('password', T('Choose a password (at least 8 characters)'), 'type="password" autocomplete="new-password" minlength="8" required')}
        <label class="check"><input type="checkbox" name="marketing"> ${T('Send me news and offers now and then')}</label>
        <p class="form-error" data-error hidden></p>
        <button class="btn btn-red">${ic('user', T('Create an account'))}</button>
      </form>
    </div>
  </div>
</div></section>`;
}

function reset({ T, h, token }) {
  return `<section class="page-head"><div class="wrap"><h1>${T('Choose a new password')}</h1></div></section>
<section class="sec"><div class="wrap wrap-narrow acct" data-account-page data-next="/account">
  <form class="card acct-card" data-captcha="login" data-account-form="reset" novalidate>
    <input type="hidden" name="token" value="${h.esc(token)}">
    <label class="ck-field"><span>${T('New password (at least 8 characters)')}</span><input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
    <p class="form-error" data-error hidden></p>
    <button class="btn btn-red">${ic('check', T('Save and sign in'))}</button>
  </form>
</div></section>`;
}

// ---------- my account ----------
const STATUS = { pending_payment: 'Waiting for payment', paid: 'Paid', processing: 'Being prepared', shipped: 'Shipped', completed: 'Completed', canceled: 'Cancelled', expired: 'Expired', failed: 'Failed', refunded: 'Refunded' };
function account({ data, T, h, s, countries, lang }) {
  const c = data.customer;
  const social = require('../auth').providersFor('shop');
  const linked = new Set(data.providers.map((p) => p.provider));
  const date = (x) => { try { return new Date(String(x).replace(' ', 'T') + 'Z').toLocaleDateString(lang === 'nl' ? 'nl-NL' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return x; } };
  const addr = (a, i) => `<li class="acct-addr"><div>${a.name ? `<b>${h.esc(a.name)}</b><br>` : ''}${h.esc(a.street)}<br>${h.esc(a.postal_code)} ${h.esc(a.city)}<br>${h.esc(a.country)}</div><button type="button" class="linklike" data-remove-address="${i}">${ic('trash', T('Remove'))}</button></li>`;
  return `<section class="page-head"><div class="wrap"><p class="eyebrow">${T('My account')}</p><h1>${h.esc(c.name || c.email)}</h1></div></section>
<section class="sec"><div class="wrap acct" data-account-page data-account='${h.esc(JSON.stringify({ addresses: c.addresses, email: c.email }))}'>
  ${!c.verified ? `<p class="acct-msg note">${T('Please confirm your email address with the link we sent you.')} <button type="button" class="linklike" data-verify-again>${ic('mail', T('Send it again'))}</button></p>` : ''}
  <nav class="acct-tabs" aria-label="${T('My account')}"><a href="#orders">${T('Orders')}</a><a href="#details">${T('Details')}</a><a href="#addresses">${T('Addresses')}</a><a href="#security">${T('Password and sign-in')}</a><button type="button" class="linklike" data-logout>${ic('logout', T('Sign out'))}</button></nav>
  <div class="card acct-sec" id="orders"><h2>${T('Orders')}</h2>
    ${data.orders.length ? `<div class="acct-orders">${data.orders.map((o) => `<a class="acct-order" href="/order/${h.esc(o.token)}"><span><b>${h.esc(o.number)}</b><small>${h.esc(date(o.created_at))}</small></span><span class="acct-status is-${h.esc(o.status)}">${T(STATUS[o.status] || o.status)}</span><b>${h.money(o.total_cents, o.currency)}</b></a>`).join('')}</div>` : `<p class="note">${T('No orders yet.')} <a href="/">${T('Start shopping')}</a></p>`}
  </div>
  <form class="card acct-sec" id="details" data-account-form="details" novalidate><h2>${T('Details')}</h2>
    <div class="grid2">
      <label class="ck-field"><span>${T('Name')}</span><input name="name" value="${h.esc(c.name)}" autocomplete="name"></label>
      <label class="ck-field"><span>${T('Phone')}</span><input name="phone" value="${h.esc(c.phone)}" type="tel" autocomplete="tel"></label>
      <label class="ck-field span2"><span>${T('Email')}</span><input value="${h.esc(c.email)}" disabled></label>
    </div>
    <label class="check"><input type="checkbox" name="marketing"${c.marketing ? ' checked' : ''}> ${T('Send me news and offers now and then')}</label>
    <p class="form-error" data-error hidden></p><p class="form-ok" data-ok hidden></p>
    <button class="btn btn-red">${ic('save', T('Save'))}</button>
  </form>
  <div class="card acct-sec" id="addresses"><h2>${T('Addresses')}</h2>
    <ul class="acct-addrs" data-addresses>${c.addresses.map(addr).join('') || `<li class="note">${T('No saved addresses yet. They are added when you order.')}</li>`}</ul>
    <details class="acct-add"><summary>${T('Add an address')}</summary>
      <form data-account-form="address" novalidate><div class="grid2">
        <label class="ck-field span2"><span>${T('Name (optional)')}</span><input name="name"></label>
        <label class="ck-field span2"><span>${T('Street and number')}</span><input name="street" required autocomplete="street-address"></label>
        <label class="ck-field"><span>${T('Postal code')}</span><input name="postal_code" required autocomplete="postal-code"></label>
        <label class="ck-field"><span>${T('City')}</span><input name="city" required autocomplete="address-level2"></label>
        <label class="ck-field span2"><span>${T('Country')}</span><select name="country">${countryOptions(countries, lang, countries[0])}</select></label>
      </div><p class="form-error" data-error hidden></p><button class="btn btn-ghost-dark">${ic('plus', T('Add'))}</button></form>
    </details>
  </div>
  <div class="card acct-sec" id="security"><h2>${T('Password and sign-in')}</h2>
    <form data-account-form="password" novalidate>
      ${c.has_password ? `<label class="ck-field"><span>${T('Current password')}</span><input name="current" type="password" autocomplete="current-password"></label>` : `<p class="note">${T('You sign in with {}. You can also set a password.', data.providers.map((p) => p.provider[0].toUpperCase() + p.provider.slice(1)).join(', ') || T('a link'))}</p>`}
      <label class="ck-field"><span>${c.has_password ? T('New password') : T('Password')} (${T('at least 8 characters')})</span><input name="password" type="password" autocomplete="new-password" minlength="8"></label>
      <p class="form-error" data-error hidden></p><p class="form-ok" data-ok hidden></p>
      <button class="btn btn-ghost-dark">${ic('key', c.has_password ? T('Change password') : T('Set a password'))}</button>
    </form>
    ${social.length ? `<div class="acct-linked"><h3>${T('Sign in with')}</h3>${social.map((p) => linked.has(p.id) ? `<p class="acct-link is-on">${ICON[p.id] || ''}<span>${h.esc(p.label)}</span><small>${T('Connected')}</small></p>` : `<a class="btn btn-social is-${h.esc(p.id)}" href="/account/auth/${h.esc(p.id)}?next=%2Faccount%23security">${ICON[p.id] || ''}<span>${T('Connect {}', p.label)}</span></a>`).join('')}</div>` : ''}
    <details class="acct-delete"><summary>${T('Delete my account')}</summary>
      <form data-account-form="delete" novalidate>
        <p class="note">${T('Your account and saved addresses are removed. Orders stay in our books, as the law requires, but are no longer linked to an account.')}</p>
        ${c.has_password ? `<label class="ck-field"><span>${T('Password')}</span><input name="password" type="password" autocomplete="current-password"></label>` : `<label class="ck-field"><span>${T('Type your email address')}</span><input name="email" type="email"></label>`}
        <p class="form-error" data-error hidden></p>
        <button class="btn btn-danger-site">${ic('trash', T('Delete my account'))}</button>
      </form>
    </details>
  </div>
</div></section>`;
}

module.exports = { checkout, order, signIn, reset, account, cryptoBox, ICON, shopPage, shopHref };
