'use strict';
/*
 * Sign-in providers per sign-in (10 Dec 2026).
 *
 * The keys of Google, Microsoft and Apple are set once, under Login providers (index.js). Which of them a sign-in
 * offers, and in which order, is set per sign-in under Admin → Sign-in providers (a server-rendered screen, below):
 *
 *   admin          the sign-in to this XMS itself (and linking a provider under My account)
 *   <purpose>      every website sign-in a module registers with registerPurpose(name, …): the shop's customer
 *                  accounts ('shop'), hemweb.nl's Mijn HemWeb ('hemweb'), TheorieDelft's pupils ('theoriedelft')
 *
 * Setting auth_sites: { admin: { order, off }, purposes: { <name>: { enabled, order, off } }, adopted: { <from>: … } }
 * A provider that is switched on under Login providers shows on every sign-in unless it is switched off there (off), so
 * a provider set up later (Apple) appears on the websites without another step. order: the buttons' order; providers
 * not in it follow in the default order (Google, Microsoft, Apple).
 *
 * For site modules (through the auth module): providersFor(purpose, req?) → [{ id, name, label, start }], where start
 * is the address that begins the sign-in (add &next=/path for where to go afterwards); adoptKeys() moves a site's own
 * Google/Microsoft keys into Login providers once.
 */
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const security = require('../../core/security');

const KEY = 'auth_sites';
const IDS = ['google', 'microsoft', 'apple'];
const NAME_RE = /^[a-z0-9_-]{1,40}$/;
// names of sign-ins whose module gives none (registerPurpose(name, { label }))
const LABELS = { shop: 'Shop: customer accounts' };

const clean = (list) => [...new Set((Array.isArray(list) ? list : []).filter((id) => IDS.includes(id)))];
function read() {
  const s = db.getSetting(KEY, {}) || {};
  const entry = (e) => ({ enabled: !e || e.enabled !== false, order: clean(e && e.order), off: clean(e && e.off) });
  const purposes = {};
  for (const [name, e] of Object.entries(s.purposes || {})) if (NAME_RE.test(name)) purposes[name] = entry(e);
  return { admin: entry(s.admin), purposes, adopted: s.adopted && typeof s.adopted === 'object' ? s.adopted : {} };
}
const write = (cfg) => db.setSetting(KEY, cfg);

// the providers that are on (keys set, switched on), in this entry's order, without the ones it switched off
function ordered(entry, on) {
  const rank = (id) => { const i = entry.order.indexOf(id); return i >= 0 ? i : 100 + IDS.indexOf(id); };
  return on.filter((id) => !entry.off.includes(id)).sort((a, b) => rank(a) - rank(b));
}

function create({ settings, PROVIDERS, purposes, publicBase }) {
  const on = () => { const s = settings(); return IDS.filter((id) => s.providers[id] && s.providers[id].enabled && s.providers[id].client_id); };
  const labelOf = (name) => (name === 'admin' ? 'Sign-in to this admin' : (purposes.get(name) && purposes.get(name).label) || LABELS[name] || name);

  /** The sign-in buttons of a sign-in ('admin' or a registered purpose): [{ id, name, label, start }]. With req, a
   *  purpose that is not available for it (its allowed(req)) offers none. */
  function providersFor(purpose = 'shop', req = null) {
    const name = String(purpose || '');
    const admin = name === 'admin';
    if (!admin && !NAME_RE.test(name)) return [];
    if (!admin && req) {
      const h = purposes.get(name);
      try { if (h && typeof h.allowed === 'function' && !h.allowed(req)) return []; } catch { return []; }
    }
    const cfg = read();
    const entry = admin ? cfg.admin : cfg.purposes[name] || { enabled: true, order: [], off: [] };
    if (!admin && entry.enabled === false) return [];
    return ordered(entry, on()).map((id) => ({ id, name: PROVIDERS[id].label, label: PROVIDERS[id].label,
      start: admin ? `/admin/auth/start/${id}` : `/admin/auth/start/${id}?for=${encodeURIComponent(name)}` }));
  }
  const offers = (purpose, id) => providersFor(purpose).some((p) => p.id === id);

  /** A site's own redirect address for a provider (registerPurpose(name, { callbacks: { google: '/path' } })): the
   *  address already registered at the provider for the site's own app, so signing in keeps working without
   *  registering another one. Only while Login providers uses that app (the client ID adoptKeys took from the site,
   *  from = the purpose's name); with another app the XMS's own address. */
  function callbackPath(purpose, id) {
    const h = purposes.get(purpose);
    const p = h && h.callbacks && typeof h.callbacks === 'object' ? h.callbacks[id] : null;
    if (typeof p !== 'string' || !/^\/(?!\/)[\w\-./]{1,200}$/.test(p) || p.includes('..')) return null;
    const a = read().adopted[purpose];
    const client = a && a.clients && a.clients[id];
    return client && settings().providers[id] && settings().providers[id].client_id === client ? p : null;
  }

  /** Tells the sites that registered changed(providers) what they offer now (texts that name the providers). */
  function notify() {
    for (const [name, h] of purposes) {
      if (!h || typeof h.changed !== 'function') continue;
      try { const r = h.changed(providersFor(name)); if (r && typeof r.catch === 'function') r.catch((e) => console.warn(`[auth] ${name}: ${e.message}`)); }
      catch (e) { console.warn(`[auth] ${name}: ${e.message}`); }
    }
  }

  /**
   * A site's own Google and Microsoft keys (from its settings or .env) into Login providers, once per site (from):
   * only where Login providers has no key for that provider yet. A provider switched on this way is not offered on the
   * admin's own sign-in (it was not before). Returns the providers moved; secrets are stored encrypted, never logged.
   * keys: { google: { client_id, client_secret }, microsoft: { client_id, client_secret, tenant } }
   */
  function adoptKeys(keys = {}, { from = 'site' } = {}) {
    const site = String(from).replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || 'site';
    const cfg = read();
    if (cfg.adopted[site]) return [];
    const raw = db.getSetting('auth', {}) || {};
    const cur = settings();
    const moved = [], clients = {};
    const providers = { ...(raw.providers || {}) };
    for (const id of ['google', 'microsoft']) {   // Apple has a .p8 key, which no site kept
      const k = keys[id] || {};
      const clientId = String(k.client_id || '').trim(), secret = String(k.client_secret || '').trim();
      if (!clientId || !secret || clientId.length > 300 || /[\r\n]/.test(clientId + secret)) continue;
      const c = cur.providers[id];
      if (c.client_id || security.decrypt(c.client_secret)) continue;   // the XMS has its own: that stays
      const next = { ...c, client_id: clientId, client_secret: security.encrypt(secret), enabled: true };
      if (id === 'microsoft') next.tenant = /^[a-z0-9.-]{1,100}$/i.test(String(k.tenant || '')) ? String(k.tenant) : (c.tenant || 'common');
      providers[id] = next;
      moved.push(id);
      clients[id] = clientId;
      if (!c.enabled && !cfg.admin.off.includes(id)) cfg.admin.off.push(id);
    }
    if (moved.length) db.setSetting('auth', { ...raw, providers });
    cfg.adopted[site] = { at: new Date().toISOString(), providers: moved, clients };
    write(cfg);
    if (moved.length) {
      security.audit('auth_keys_adopted', { detail: `${site}: ${moved.join(', ')}` });
      console.log(`[auth] sign-in keys of ${site} moved into Login providers: ${moved.join(', ')}`);
    }
    return moved;
  }

  // ---------------------------------------------------------------- Admin → Sign-in providers (server-rendered)
  function screen(screens) {
    const express = require('express');
    const ui = require('../../core/ui-i18n');
    const lang = (req) => req.user.ui_lang || (db.getSetting('site', {}) || {}).language || 'en';
    const rows = () => ['admin', ...[...purposes.keys()].filter((n) => NAME_RE.test(n)).sort()];

    const page = (req, res, note = null) => {
      const T = (x, ...a) => ui.t(lang(req), x, ...a), e = security.esc;
      const cfg = read(), active = on(), base = publicBase(req);
      const fieldset = (name) => {
        const admin = name === 'admin';
        const entry = admin ? cfg.admin : cfg.purposes[name] || { enabled: true, order: [], off: [] };
        const list = [...IDS].sort((a, b) => { const r = (id) => { const i = entry.order.indexOf(id); return i >= 0 ? i : 100 + IDS.indexOf(id); }; return r(a) - r(b); });
        const trs = list.map((id, i) => `<tr><td>${e(PROVIDERS[id].label)}${active.includes(id) ? '' : ` <span class="muted small">(${e(T('not set up'))})</span>`}</td>
  <td><input type="checkbox" name="show.${name}.${id}" value="1" aria-label="${e(T('Show {}', PROVIDERS[id].label))}"${entry.off.includes(id) ? '' : ' checked'}></td>
  <td><select name="pos.${name}.${id}" aria-label="${e(T('Position of {}', PROVIDERS[id].label))}">${IDS.map((_, n) => `<option value="${n + 1}"${n === i ? ' selected' : ''}>${n + 1}</option>`).join('')}</select></td></tr>`).join('');
        const shows = ordered(entry, active).map((id) => PROVIDERS[id].label);
        return `<fieldset style="border:1px solid var(--line,#ddd);border-radius:8px;padding:12px 16px;margin:0 0 16px">
<legend style="padding:0 6px"><strong>${e(T(labelOf(name)))}</strong>${admin ? '' : ` <span class="muted small">${e(name)}</span>`}</legend>
${admin ? `<p class="muted small">${e(T('The buttons on the sign-in screen of this admin. Your own password sign-in is set under Login providers.'))}</p>`
    : `<label class="check"><input type="checkbox" name="on.${name}" value="1"${entry.enabled === false ? '' : ' checked'}> ${e(T('Offer sign-in with Google, Microsoft or Apple on this website'))}</label>`}
<table class="table" style="max-width:30rem"><thead><tr><th>${e(T('Provider'))}</th><th>${e(T('Shown'))}</th><th>${e(T('Order'))}</th></tr></thead><tbody>${trs}</tbody></table>
<p class="muted small">${e(T('Shows now: {}', shows.length && (admin || entry.enabled !== false) ? shows.join(', ') : T('none')))}</p>
</fieldset>`;
      };
      // the redirect addresses to register at each provider: the XMS's own and the sites' own (registerPurpose callbacks)
      const uris = IDS.map((id) => {
        const set = new Set([`${base}/admin/auth/callback/${id}`]);
        for (const name of purposes.keys()) { const p = callbackPath(name, id); if (p) set.add(base + p); }
        return `<tr><td>${e(PROVIDERS[id].label)}</td><td>${[...set].map((u) => `<code style="word-break:break-all">${e(u)}</code>`).join('<br>')}</td></tr>`;
      }).join('');
      res.screen(`<div class="card" style="max-width:52rem">
<h2>${e(T('Sign-in providers'))}</h2>
<p>${e(T('Which sign-in buttons each sign-in shows, and in which order: this admin, and the websites that sign their visitors in through the XMS. The keys are set once, under Login providers.'))} <a href="#/login-providers">${e(T('Login providers'))}</a></p>
${active.length ? '' : `<p class="small"><strong>${e(T('No provider is set up yet. Set up Google, Microsoft or Apple under Login providers first.'))}</strong></p>`}
${note ? `<p class="small"><strong${note.err ? ' style="color:var(--danger,#c00)"' : ''}>${e(note.text)}</strong></p>` : ''}
<form method="post" action="/admin/screen/auth/sites">
${rows().map(fieldset).join('\n')}
<p><button class="btn btn-red">${e(T('Save'))}</button></p>
</form>
<h3>${e(T('Redirect URIs'))}</h3>
<p class="muted small">${e(T('Register these at the provider (Google: Authorized redirect URIs; Microsoft: Web redirect URIs; Apple: Return URLs).'))}</p>
<table class="table"><tbody>${uris}</tbody></table>
</div>`, { title: T('Sign-in providers') });
    };

    const can = (req, res, next) => (rbac.can(req.user, 'auth.manage') ? next() : res.screen('<div class="card"><p>Forbidden</p></div>', { status: 403 }));
    screens.use('/sites', can, express.urlencoded({ extended: false, limit: '16kb' }));
    screens.get('/sites', (req, res) => page(req, res));
    screens.post('/sites', (req, res) => {
      const T = (x, ...a) => ui.t(lang(req), x, ...a);
      const b = req.body || {};
      const cfg = read();
      const entryOf = (name) => {
        const pos = (id) => { const n = Number(b[`pos.${name}.${id}`]); return Number.isFinite(n) && n > 0 ? n : 10 + IDS.indexOf(id); };
        return { order: [...IDS].sort((x, y) => pos(x) - pos(y) || IDS.indexOf(x) - IDS.indexOf(y)), off: IDS.filter((id) => b[`show.${name}.${id}`] !== '1') };
      };
      const admin = entryOf('admin');
      // lock-out protection: without password sign-in the admin must keep a provider they have linked
      if (settings().password_login === false) {
        const linked = db.get().prepare('SELECT DISTINCT provider FROM user_identities WHERE user_id = ?').all(req.user.id).map((r) => r.provider);
        const left = ordered({ ...admin, enabled: true }, on());
        if (!left.some((id) => linked.includes(id)) && !(settings().firebase || {}).enabled) {
          return page(req, res, { err: true, text: T('Password sign-in is off: keep a provider you have linked to your own account on the admin sign-in.') });
        }
      }
      cfg.admin = admin;
      for (const name of rows().slice(1)) cfg.purposes[name] = { enabled: b[`on.${name}`] === '1', ...entryOf(name) };
      write(cfg);
      security.audit('auth_sites_saved', { userId: req.user.id, email: req.user.email, ip: req.ip,
        detail: rows().map((n) => `${n}: ${n === 'admin' || cfg.purposes[n].enabled ? ordered(n === 'admin' ? cfg.admin : cfg.purposes[n], IDS).join(',') || '-' : 'off'}`).join('; ').slice(0, 400) });
      notify();
      page(req, res, { text: T('Saved') });
    });
  }

  return { providersFor, offers, callbackPath, adoptKeys, notify, screen, read, labelOf };
}

module.exports = { create, IDS, KEY };
