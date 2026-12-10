/*
 * Captcha in the page (HemWeb XMS 1.15.1, src/core/captcha.js): Cloudflare Turnstile or Google reCAPTCHA in every form
 * that asks for it: form[data-hw-form] (the site's forms), and any form with data-captcha="<area>" (checkout, login,
 * newsletter, …), also forms that appear later. Each gets a hidden input named "captcha" that the form sends along;
 * reCAPTCHA v3 has no widget and keeps a fresh token in it. After a send the widget is reset (a token is used once).
 * The widget goes in the form's [data-captcha-slot] when it has one (10 Dec 2026), otherwise just before its send button.
 * The configuration comes from <script data-captcha-config> (provider, site key, the areas that ask).
 *   window.HemwebCaptcha.token(form)  the token of a form (for JavaScript that builds its own request)
 *   window.HemwebCaptcha.reset(form)  a new check (after a failed send)
 */
(function () {
  'use strict';
  var me = document.currentScript, cfg;
  try { cfg = JSON.parse(me.getAttribute('data-config') || 'null'); } catch (e) { cfg = null; }
  if (!cfg || !cfg.provider || !cfg.siteKey) return;
  var areaOf = function (f) { return f.getAttribute('data-captcha') || (f.hasAttribute('data-hw-form') ? 'forms' : ''); };
  var wanted = function (f) { var a = areaOf(f); return a && cfg.areas.indexOf(a) >= 0; };
  var lang = (document.documentElement.lang || 'en').slice(0, 2);
  var api = null, waiting = [];
  function load(cb) {
    if (api) return cb(api);
    waiting.push(cb);
    if (waiting.length > 1) return;
    window.hwCaptchaReady = function () {
      api = cfg.provider === 'turnstile' ? window.turnstile : window.grecaptcha;
      var w = waiting; waiting = []; w.forEach(function (f) { f(api); });
    };
    var s = document.createElement('script');
    s.async = true; s.defer = true;
    s.src = cfg.provider === 'turnstile' ? 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=hwCaptchaReady'
      : cfg.provider === 'recaptcha3' ? 'https://www.google.com/recaptcha/api.js?render=' + encodeURIComponent(cfg.siteKey) + '&onload=hwCaptchaReady'
      : 'https://www.google.com/recaptcha/api.js?render=explicit&onload=hwCaptchaReady&hl=' + lang;
    document.head.appendChild(s);
  }
  function input(form) {
    var i = form.querySelector('input[name="captcha"]');
    if (!i) { i = document.createElement('input'); i.type = 'hidden'; i.name = 'captcha'; form.appendChild(i); }
    return i;
  }
  function mount(form) {
    if (form._hwCaptcha || !wanted(form)) return;
    var area = areaOf(form), hidden = input(form), state = { id: null };
    form._hwCaptcha = state;
    if (cfg.provider === 'recaptcha3') {
      // invisible: a fresh token now and every 90 seconds (one lives two minutes)
      var fresh = function () { load(function (g) { g.ready(function () { g.execute(cfg.siteKey, { action: area }).then(function (t) { hidden.value = t; }); }); }); };
      state.fresh = fresh; fresh(); state.timer = setInterval(fresh, 90000);
      return;
    }
    var box = document.createElement('div');
    box.className = 'hw-captcha';
    // a place the page chose (a form whose first send button is not where the check belongs, e.g. a hidden one at the
    // top for the Enter key, or a form in steps), else just before the send button
    var slot = form.querySelector('[data-captcha-slot]');
    var btn = form.querySelector('[type=submit]');
    if (slot) slot.appendChild(box);
    else if (btn && btn.parentNode && form.contains(btn.parentNode)) btn.parentNode.insertBefore(box, btn); else form.appendChild(box);
    load(function (a) {
      var opts = { sitekey: cfg.siteKey, callback: function (t) { hidden.value = t; }, 'expired-callback': function () { hidden.value = ''; }, 'error-callback': function () { hidden.value = ''; } };
      if (cfg.provider === 'turnstile') { opts.action = area; opts.language = lang; opts.theme = 'auto'; }
      state.id = a.render(box, opts);
    });
  }
  function reset(form) {
    var st = form && form._hwCaptcha; if (!st) return;
    if (st.fresh) return st.fresh();
    var h = form.querySelector('input[name="captcha"]'); if (h) h.value = '';
    if (api && st.id !== null) { try { api.reset(st.id); } catch (e) { /* gone */ } }
  }
  function scan(root) {
    var list = (root || document).querySelectorAll ? (root || document).querySelectorAll('form[data-hw-form], form[data-captcha]') : [];
    for (var i = 0; i < list.length; i++) mount(list[i]);
    if (root && root.matches && root.matches('form[data-hw-form], form[data-captcha]')) mount(root);
  }
  // after a send: a new check (the form's own code has read the token by then)
  document.addEventListener('submit', function (e) { var f = e.target; if (f && f._hwCaptcha) setTimeout(function () { reset(f); }, 800); });
  window.HemwebCaptcha = { token: function (form) { var h = form && form.querySelector('input[name="captcha"]'); return h ? h.value : ''; }, reset: reset, scan: scan };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { scan(document); }); else scan(document);
  new MutationObserver(function (ms) { ms.forEach(function (m) { for (var i = 0; i < m.addedNodes.length; i++) { var n = m.addedNodes[i]; if (n.nodeType === 1) scan(n); } }); }).observe(document.documentElement, { childList: true, subtree: true });
})();
