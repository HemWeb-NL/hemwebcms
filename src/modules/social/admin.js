'use strict';
/*
 * Admin → Social media (server-rendered screens at /admin/screen/social, core/screens.js).
 *
 *   /                      overview: the connections and the parts (videos, reviews, posts, feeds)
 *   /connections           every platform: set up, signed in, which page/channel, last error
 *   /connections/:id       its keys (secrets are never shown again), the address to give the platform for signing in,
 *                          Connect / Test / Disconnect, the page or channel to use
 *   /connect/:id           (a new browser tab) → the platform's sign-in page
 *   /callback/:id          the platform sends the browser back here with a code; tokens are stored encrypted
 *   /<feature id>/…        the screens of a feature (./features/<id>.js: screens(router, ui))
 */
const crypto = require('crypto');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const i18n = require('../../core/i18n');
const ui18n = require('../../core/ui-i18n');
const { esc } = require('../../core/security');
const connect = require('./connect');
const icons = require('./icons');

const PERM = 'social.manage';
const BASE = '/admin/screen/social';
const uiLang = (req) => (req.user && req.user.ui_lang) || i18n.defaultLang();

// the public address of the site (the platforms send the browser back to it)
function origin(req) {
  const site = db.getSetting('site', {}) || {};
  const o = String(site.public_url || config.SITE_URL || '').replace(/\/+$/, '');
  return o || `${req.protocol}://${req.get('host')}`;
}
const redirectUri = (req, id) => `${origin(req)}${BASE}/callback/${id}`;

// ---------------------------------------------------------------- the page around every screen
let features = [];
function tabs(active) {
  const items = [['', 'Overview'], ['connections', 'Connections'], ...features.filter((f) => f.label).sort((a, b) => (a.order || 50) - (b.order || 50)).map((f) => [f.id, f.label])];
  return `<nav class="soc-tabs" aria-label="Social media">${items.map(([id, label]) => `<a href="${BASE}/${id}"${id === active ? ' class="on" aria-current="page"' : ''}>${esc(label)}</a>`).join('')}</nav>`;
}
// the screens' styles: assets/social-admin.css (module.adminAssets; the admin's CSP allows no inline <style>)
function brandIcon(id) {
  const def = connect.get(id) || {};
  const b = icons.BRANDS[def.brand || id];
  return `<span class="soc-brand" style="background:${b ? (b.hex === '#FFFC00' ? '#FFFC00;color:#000' : b.hex) : '#475569'}">${icons.svg(def.brand && (icons.BRANDS[def.brand] || icons.SIGNS[def.brand]) ? def.brand : id)}</span>`;
}
function msg(req) {
  const ok = req.query.ok, bad = req.query.error;
  return (ok ? `<p class="soc-msg" role="status">${esc(String(ok).slice(0, 400))}</p>` : '') + (bad ? `<p class="soc-msg err" role="alert">${esc(String(bad).slice(0, 400))}</p>` : '');
}
const page = (req, active, body) => `<div class="soc-admin">${tabs(active)}${msg(req)}${body}</div>`;
const chip = (st) => st.connected ? '<span class="chip ok">Connected</span>' : st.error ? '<span class="chip red">Error</span>' : st.needsAccount ? '<span class="chip warn">Choose a page</span>' : st.configured ? (st.oauth ? '<span class="chip warn">Not signed in</span>' : '<span class="chip warn">Not checked</span>') : '<span class="chip">Not set up</span>';
const back = (id, q) => `${BASE}/connections/${id}?${new URLSearchParams(q)}`;

// ---------------------------------------------------------------- OAuth state (15 minutes, one use)
const STATES = 'social_oauth_states';
function saveState(s) { const all = db.getSetting(STATES, {}) || {}; const now = Date.now(); for (const k of Object.keys(all)) if (all[k].at < now - 15 * 60e3) delete all[k]; all[s.state] = s; db.setSetting(STATES, all); }
function takeState(state) { const all = db.getSetting(STATES, {}) || {}; const s = all[state]; if (s) { delete all[state]; db.setSetting(STATES, all); } return s && s.at > Date.now() - 15 * 60e3 ? s : null; }

// ---------------------------------------------------------------- screens
function setup(router, { features: f = [] } = {}) {
  features = f;
  const need = (req, res, next) => (rbac.can(req.user, PERM) ? next() : res.screen('<div class="card"><p>You may not manage social media on this site.</p></div>', { status: 403 }));
  router.use(require('express').urlencoded({ extended: false, limit: '2mb' }));
  router.use(need);

  router.get('/', (req, res) => {
    const st = connect.list().map((d) => connect.status(d.id));
    const on = st.filter((s) => s.connected);
    res.screen(page(req, '', `
<div class="stack">
  <div class="card"><h2>Connections</h2>
    <p class="muted"><span>${on.length ? `${on.length} of ${st.length} platforms connected.` : 'No platform connected yet.'}</span> <span>Connect a platform with the keys of your own app for it; the page shows step by step where to get them.</span></p>
    <div class="row">${on.map((s) => `<span class="soc-acc">${brandIcon(s.id)}<span>${esc(s.name)}${s.account ? ` · ${esc(s.account.name)}` : ''}</span></span>`).join('')}</div>
    <p><a class="btn btn-red" href="${BASE}/connections">Manage connections</a></p></div>
  ${features.filter((x) => x.label && x.summary).map((x) => `<div class="card"><h2>${esc(x.label)}</h2><p class="muted">${esc(x.summary)}</p><p><a class="btn" href="${BASE}/${x.id}">Open</a></p></div>`).join('')}
</div>`), { title: 'Social media' });
  });

  router.get('/connections', (req, res) => {
    const cards = connect.list().map((d) => {
      const s = connect.status(d.id);
      return `<div class="card soc-card"><header>${brandIcon(d.id)}<h3>${esc(d.name)}</h3><span class="right">${chip(s)}</span></header>
  ${s.account ? `<p class="small">${esc(s.account.name)}</p>` : ''}
  ${s.error ? `<p class="small" style="color:var(--red-text)">${esc(s.error)}</p>` : ''}
  <p class="small muted">${esc(['videos', 'reviews', 'feed', 'publish'].filter((k) => s.can.includes(k)).map((k) => ({ videos: 'videos', reviews: 'reviews', feed: 'posts on the site', publish: 'posting' })[k]).join(' · '))}</p>
  <div class="actions"><a class="btn btn-sm" href="${BASE}/connections/${d.id}">${s.configured ? 'Settings' : 'Set up'}</a></div></div>`;
    });
    res.screen(page(req, 'connections', `<p class="muted" style="margin-top:0">Each platform is connected with the keys of an app of your own on that platform. Keys are stored encrypted and never shown again.</p><div class="soc-grid">${cards.join('') || '<div class="card empty">No platforms.</div>'}</div>`), { title: 'Social media · Connections' });
  });

  router.get('/connections/:id', async (req, res, next) => {
    try {
      const d = connect.get(req.params.id);
      if (!d) return res.screen(page(req, 'connections', '<div class="card">Unknown platform.</div>'), { status: 404 });
      const s = connect.status(d.id);
      const fields = d.fields.map((f) => {
        const opt = (d.optional || []).includes(f.name);
        const stored = s.stored[f.name];
        const val = f.secret ? '' : (stored || '');
        const ph = f.secret ? (stored ? '•••••••• (stored; type a new one to replace it)' : (f.placeholder || '')) : (f.placeholder || '');
        return `<label class="field"><span>${esc(f.label)}${opt ? ' <small>(optional)</small>' : ''}</span>
  <input type="${f.secret ? 'password' : 'text'}" name="${esc(f.name)}" value="${esc(val)}" placeholder="${esc(ph)}" autocomplete="off"${f.secret ? ' data-secret' : ''}>
  ${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</label>`;
      }).join('');
      let accounts = '';
      if (d.accounts && s.signedIn) {
        let list = [];
        try { list = await d.accounts(connect.peek(d.id)); }
        catch (e) { accounts = `<p class="soc-msg err">${esc(e.message)}</p>`; }
        if (list.length) accounts = `<form method="post" action="${BASE}/account/${d.id}" class="soc-form"><label class="field"><span>${esc(d.accountLabel || 'Page or account to use')}</span>
  <select name="account">${list.map((a) => `<option value="${esc(a.id)}"${s.account && s.account.id === String(a.id) ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
  <div><button class="btn btn-red">Use this one</button></div></form>`;
        else if (!accounts) accounts = '<p class="muted">The sign-in has no pages or accounts to choose from.</p>';
      }
      const help = `<div class="soc-help">${d.help ? String(d.help).split(/\n+/).map((l) => `<p>${esc(l)}</p>`).join('') : ''}${d.docs ? `<p><a href="${esc(d.docs)}" target="_blank" rel="noopener">Open the developer site of ${esc(d.name)}</a></p>` : ''}
  ${d.oauth ? `<p>The address to give ${esc(d.name)} for signing in (redirect URI): <code>${esc(redirectUri(req, d.id))}</code></p>` : ''}</div>`;
      res.screen(page(req, 'connections', `
<p><a href="${BASE}/connections">← All platforms</a></p>
<div class="card stack"><header class="row">${brandIcon(d.id)}<h2 style="margin:0">${esc(d.name)}</h2><span class="right">${chip(s)}</span></header>
  ${help}
  ${s.error ? `<p class="soc-msg err">${esc(s.error)}</p>` : ''}
  <form method="post" action="${BASE}/connections/${d.id}" class="soc-form">${fields}<div class="row"><button class="btn btn-red">Save</button></div></form>
  <div class="row">
    ${d.oauth ? (s.configured ? `<a class="btn btn-dark" href="${BASE}/connect/${d.id}" target="_blank" rel="opener">${s.signedIn ? 'Sign in again' : `Connect with ${esc(d.name)}`}</a>` : '<span class="muted small">Save the keys first, then connect.</span>') : ''}
    ${s.configured ? `<form method="post" action="${BASE}/connections/${d.id}/test"><button class="btn">Test the connection</button></form>` : ''}
    ${s.signedIn && d.oauth ? `<form method="post" action="${BASE}/connections/${d.id}/disconnect"><button class="btn btn-danger">Disconnect</button></form>` : ''}
  </div>
  ${s.account ? `<p class="soc-acc">${s.account.picture ? `<img src="${esc(s.account.picture)}" alt="">` : ''}<span>Using <strong>${esc(s.account.name)}</strong></span></p>` : ''}
  ${accounts}
</div>`), { title: `Social media · ${d.name}` });
    } catch (e) { next(e); }
  });

  router.post('/connections/:id', (req, res) => {
    const d = connect.get(req.params.id);
    if (!d) return res.redirect(`${BASE}/connections`);
    connect.setCreds(d.id, req.body || {});
    res.redirect(back(d.id, { ok: 'Saved.' }));
  });
  router.post('/connections/:id/test', async (req, res) => {
    const d = connect.get(req.params.id);
    if (!d) return res.redirect(`${BASE}/connections`);
    try {
      const conn = connect.status(d.id).connected ? await connect.use(d.id) : connect.peek(d.id);
      const r = await d.test(conn);
      connect.setError(d.id, '');
      res.redirect(back(d.id, { ok: (r && r.message) || 'The connection works.' }));
    } catch (e) { connect.setError(d.id, e.message); res.redirect(back(d.id, { error: e.message })); }
  });
  router.post('/connections/:id/disconnect', (req, res) => {
    const d = connect.get(req.params.id);
    if (d) connect.disconnect(d.id);
    res.redirect(back(req.params.id, { ok: 'Disconnected. The keys are kept; connect again at any time.' }));
  });
  router.post('/account/:id', async (req, res) => {
    const d = connect.get(req.params.id);
    if (!d || !d.accounts) return res.redirect(`${BASE}/connections`);
    try {
      const list = await d.accounts(connect.peek(d.id));
      const a = list.find((x) => String(x.id) === String(req.body.account));
      if (!a) throw connect.err(400, 'Choose a page or account from the list');
      connect.setAccount(d.id, a);
      res.redirect(back(d.id, { ok: `${d.name}: using ${a.name}.` }));
    } catch (e) { res.redirect(back(d.id, { error: e.message })); }
  });

  // the platform's sign-in page (opened in a new tab: a full page load)
  router.get('/connect/:id', (req, res) => {
    const d = connect.get(req.params.id);
    if (!d || !d.oauth) return res.redirect(`/admin#/s/social/connections`);
    const state = connect.newState(), p = d.oauth.pkce ? connect.pkce() : null;
    saveState({ state, id: d.id, user: req.user.id, verifier: p ? p.verifier : '', at: Date.now() });
    try { res.redirect(302, d.oauth.authorizeUrl({ creds: connect.creds(d.id), redirectUri: redirectUri(req, d.id), state, codeChallenge: p ? p.challenge : '' })); }
    catch (e) { res.redirect(`/admin#/s/social/connections/${d.id}?error=${encodeURIComponent(e.message)}`); }
  });
  router.get('/callback/:id', async (req, res) => {
    if (!req.fromAdminApp) return res.screen('');   // a full page load: the admin app opens and asks again
    const d = connect.get(req.params.id);
    if (!d || !d.oauth) return res.redirect(`${BASE}/connections`);
    if (req.query.error) return res.redirect(back(d.id, { error: `${d.name}: ${String(req.query.error_description || req.query.error).slice(0, 300)}` }));
    const st = takeState(String(req.query.state || ''));
    if (!st || st.id !== d.id || st.user !== req.user.id) return res.redirect(back(d.id, { error: 'The sign-in took too long or was started elsewhere. Connect again.' }));
    try {
      const t = await d.oauth.exchange({ creds: connect.creds(d.id), code: String(req.query.code || ''), redirectUri: redirectUri(req, d.id), codeVerifier: st.verifier, http: connect.http });
      connect.setTokens(d.id, t);
      connect.setAccount(d.id, null);
      // one page or channel: used at once
      if (d.accounts) {
        const list = await d.accounts(connect.peek(d.id));
        if (list.length === 1) connect.setAccount(d.id, list[0]);
      }
      res.redirect(back(d.id, { ok: `Connected with ${d.name}.` }));
    } catch (e) { connect.setError(d.id, e.message); res.redirect(back(d.id, { error: e.message })); }
  });

  // the screens of the parts
  for (const f of features) if (typeof f.screens === 'function') {
    const express = require('express');
    const sub = express.Router();
    f.screens(sub, ui);
    router.use('/' + f.id, sub);
  }
}

// helpers for the screens of features
const ui = { page, esc, BASE, PERM, uiLang, t: (req, s, ...a) => ui18n.t(uiLang(req), s, ...a), brandIcon, chip, origin, connect, icons };

module.exports = { setup, ui, PERM, BASE, redirectUri };
