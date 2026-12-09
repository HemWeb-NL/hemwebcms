'use strict';
/*
 * Captcha (1.15.1): Cloudflare Turnstile or Google reCAPTCHA (v2 "I'm not a robot", or v3 invisible with a score) on
 * the site's forms, the shop's checkout, signing in (customer accounts, and optionally the CMS's own sign-in) and the
 * newsletter. Set up under Integrations → Captcha (the security module's settings panel): the provider, its site key,
 * its secret (stored encrypted, never sent back) and where it is asked.
 *
 * In the page: /site-assets/captcha.js (security module pageFoot) puts the widget in every form that asks for it
 * (form[data-hw-form] = forms, and any form with data-captcha="<area>", also forms added later) with a hidden input
 * named "captcha"; v3 has no widget and keeps a fresh token in that input. JavaScript that builds its own request body
 * sends that input's value as "captcha" (window.HemwebCaptcha.token(form)).
 * On the server: check(req, area) → { ok } or { ok: false, status: 400, error }, or the middleware gate(area). The token
 * is read from the body (captcha, cf-turnstile-response, g-recaptcha-response) or the X-Captcha header.
 */
const db = require('./db');
const security = require('./security');

const AREAS = [['forms', 'Contact and other forms'], ['newsletter', 'Newsletter sign-up'], ['checkout', 'Shop checkout'], ['login', 'Customer sign-in, sign-up and password reset'], ['admin', 'Signing in to the CMS']];
const PROVIDERS = {
  turnstile: { label: 'Cloudflare Turnstile', verify: 'https://challenges.cloudflare.com/turnstile/v0/siteverify', hosts: ['https://challenges.cloudflare.com'] },
  recaptcha2: { label: 'Google reCAPTCHA v2 (checkbox)', verify: 'https://www.google.com/recaptcha/api/siteverify', hosts: ['https://www.google.com', 'https://www.gstatic.com', 'https://www.recaptcha.net'] },
  recaptcha3: { label: 'Google reCAPTCHA v3 (invisible, with a score)', verify: 'https://www.google.com/recaptcha/api/siteverify', hosts: ['https://www.google.com', 'https://www.gstatic.com', 'https://www.recaptcha.net'] },
};
// HEMWEB_CAPTCHA_VERIFY_URL: another address to check tokens at (the tests' stand-in)
const verifyUrl = (p) => process.env.HEMWEB_CAPTCHA_VERIFY_URL || p.verify;
const DEFAULTS = { provider: 'none', site_key: '', secret: '', areas: ['forms', 'newsletter', 'checkout', 'login'], min_score: 0.5 };

function settings() {
  const s = { ...DEFAULTS, ...(db.getSetting('captcha', {}) || {}) };
  if (!PROVIDERS[s.provider]) s.provider = 'none';
  if (!Array.isArray(s.areas)) s.areas = DEFAULTS.areas.slice();
  return s;
}
const secretOf = (s) => { try { return s.secret ? security.decrypt(s.secret) : ''; } catch { return ''; } };
const configured = (s = settings()) => s.provider !== 'none' && Boolean(s.site_key) && Boolean(s.secret);
// whether a part of the site asks for a captcha (HEMWEB_CAPTCHA=off switches it off, e.g. for tests and local copies)
const needed = (area, s = settings()) => process.env.HEMWEB_CAPTCHA !== 'off' && configured(s) && s.areas.includes(area);
// what the page gets (no secret)
const publicConfig = (s = settings()) => (configured(s) && process.env.HEMWEB_CAPTCHA !== 'off' ? { provider: s.provider, siteKey: s.site_key, areas: s.areas.slice() } : null);
// the extra sources the page needs (script, frame, connect)
function csp(s = settings()) {
  if (!publicConfig(s)) return null;
  const h = PROVIDERS[s.provider].hosts;
  return { script: h, frame: h, connect: h };
}

const tokenOf = (req) => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const t = b.captcha || b['cf-turnstile-response'] || b['g-recaptcha-response'] || req.get('x-captcha') || '';
  return typeof t === 'string' ? t.slice(0, 4096) : '';
};

// asks the provider; fetchImpl for tests
async function verifyToken(token, { area = '', ip = '', s = settings(), fetchImpl = globalThis.fetch } = {}) {
  if (!token) return { ok: false, reason: 'missing' };
  const p = PROVIDERS[s.provider];
  const body = new URLSearchParams({ secret: secretOf(s), response: token, ...(ip ? { remoteip: ip } : {}) });
  let j;
  try {
    const r = await fetchImpl(verifyUrl(p), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), signal: AbortSignal.timeout(10e3) });
    j = await r.json();
  } catch (e) { return { ok: false, reason: 'unreachable', detail: e.message }; }
  if (!j || j.success !== true) return { ok: false, reason: 'rejected', codes: j && j['error-codes'] };
  if (s.provider === 'recaptcha3') {
    if (typeof j.score === 'number' && j.score < (Number(s.min_score) || 0.5)) return { ok: false, reason: 'score', score: j.score };
    if (area && j.action && j.action !== area) return { ok: false, reason: 'action' };
  }
  return { ok: true, score: j.score };
}

const MESSAGE = {
  missing: 'Please confirm that you are not a robot.',
  rejected: 'The check that you are not a robot did not work. Please try again.',
  score: 'We could not tell that you are not a robot. Please try again in a moment.',
  action: 'The check that you are not a robot did not work. Please try again.',
  unreachable: 'The check that you are not a robot could not be done right now. Please try again in a moment.',
};
async function check(req, area, opts = {}) {
  const s = settings();
  if (!needed(area, s)) return { ok: true, skipped: true };
  const r = await verifyToken(tokenOf(req), { area, ip: req.ip, s, fetchImpl: opts.fetchImpl });
  if (r.ok) return r;
  try { security.audit('captcha_failed', { ip: req.ip, detail: `${area}: ${r.reason}${r.codes ? ' ' + [].concat(r.codes).join(',') : ''}` }); } catch { /* no log */ }
  let error = MESSAGE[r.reason] || MESSAGE.rejected;
  try { error = require('./ui-i18n').t(require('./ui-i18n').fromReq(req), error); } catch { /* English */ }
  return { ...r, ok: false, status: 400, error };
}
// express middleware: answers 400 { error, captcha: true } when the check fails
const gate = (area) => async (req, res, next) => {
  try {
    const r = await check(req, area);
    if (r.ok) return next();
    return res.status(r.status).json({ error: r.error, captcha: true });
  } catch (e) { next(e); }
};

// ---- the settings panel (Integrations → Captcha)
const panel = {
  id: 'captcha', title: 'Captcha', icon: 'shield', place: 'integrations', perm: 'settings.manage',
  description: 'A check that a person, not a bot, fills in your forms, checks out or signs in. Cloudflare Turnstile is free and asks most visitors nothing; Google reCAPTCHA v2 shows the "I’m not a robot" box, v3 is invisible and gives a score. Make the keys at dash.cloudflare.com → Turnstile, or at google.com/recaptcha/admin, for this site’s domain.',
  fields: (_req) => {
    const s = settings();
    return [
      { name: 'provider', type: 'select', label: 'Captcha', options: [['none', 'None'], ...Object.entries(PROVIDERS).map(([k, v]) => [k, v.label])] },
      { name: 'site_key', type: 'text', label: 'Site key', when: { field: 'provider', is: ['turnstile', 'recaptcha2', 'recaptcha3'] } },
      { name: 'secret', type: 'secret', label: 'Secret key', hint: s.secret ? 'A secret key is stored. Type a new one to replace it.' : 'Not set', when: { field: 'provider', is: ['turnstile', 'recaptcha2', 'recaptcha3'] } },
      { name: 'areas', type: 'checks', label: 'Ask on', options: AREAS, when: { field: 'provider', is: ['turnstile', 'recaptcha2', 'recaptcha3'] } },
      { name: 'min_score', type: 'number', label: 'Lowest score let through (0.1 – 0.9)', hint: 'reCAPTCHA v3: 1.0 is surely a person, 0.0 surely a bot. 0.5 is Google’s advice.', when: { field: 'provider', is: ['recaptcha3'] } },
    ];
  },
  get: () => { const { secret, ...s } = settings(); return { ...s, secret: '' }; },
  save(v) {
    const cur = settings(), next = { ...cur };
    if (v.provider !== undefined) next.provider = PROVIDERS[v.provider] ? v.provider : 'none';
    if (v.site_key !== undefined) next.site_key = String(v.site_key || '').trim().slice(0, 200);
    if (v.site_key && !/^[\w-]{10,200}$/.test(next.site_key)) throw Object.assign(new Error('That is not a site key'), { status: 400 });
    const sec = String(v.secret || '').trim();
    if (sec) next.secret = security.encrypt(sec.slice(0, 500));
    if (Array.isArray(v.areas)) next.areas = v.areas.filter((a) => AREAS.some(([k]) => k === a));
    if (v.min_score !== undefined && v.min_score !== '') { const n = Number(v.min_score); if (!(n >= 0.1 && n <= 0.9)) throw Object.assign(new Error('The lowest score is a number from 0.1 to 0.9'), { status: 400 }); next.min_score = n; }
    if (next.provider !== 'none' && (!next.site_key || !next.secret)) throw Object.assign(new Error('Fill in the site key and the secret key'), { status: 400 });
    db.setSetting('captcha', next);
    security.audit('captcha_settings', { detail: `${next.provider}: ${next.areas.join(', ')}` });
    return panel.get();
  },
  actions: [{
    id: 'test', label: 'Test the keys', icon: 'check',
    // the provider tells a wrong secret apart from a made-up token
    async run(_v, _req, fetchImpl = globalThis.fetch) {
      const s = settings();
      if (!configured(s)) throw Object.assign(new Error('Save a captcha with its keys first'), { status: 400 });
      let j;
      try {
        const r = await fetchImpl(verifyUrl(PROVIDERS[s.provider]), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ secret: secretOf(s), response: 'hemweb-test' }).toString(), signal: AbortSignal.timeout(10e3) });
        j = await r.json();
      } catch (e) { throw Object.assign(new Error(`${PROVIDERS[s.provider].label} could not be reached: ${e.message}`), { status: 502 }); }
      const codes = [].concat(j['error-codes'] || []);
      if (codes.some((c) => /secret/.test(c))) throw Object.assign(new Error(`The secret key is not right (${codes.join(', ')})`), { status: 400 });
      return { message: `${PROVIDERS[s.provider].label} accepts the secret key. Asked on: ${s.areas.map((a) => (AREAS.find(([k]) => k === a) || [a, a])[1]).join(', ') || 'nothing yet'}.` };
    },
  }],
};

module.exports = { AREAS, PROVIDERS, settings, configured, needed, publicConfig, csp, check, gate, verifyToken, tokenOf, panel };
