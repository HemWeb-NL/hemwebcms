'use strict';
/*
 * Help and the API: the manual (docs/manual) and the API reference (core/apidocs.js) in the admin, and API keys
 * (core/apikeys.js) for programs that use the admin API.
 *
 *   GET  /developer/manual              the manual's chapters (?lang=en|nl)
 *   GET  /developer/manual/:slug        one chapter as HTML, with its contents and the chapters before and after
 *   GET  /developer/search?q=           search the manual
 *   GET  /developer/openapi.json        the API reference of this site (OpenAPI 3.1; ?lang=, ?only=core)
 *   GET  /developer/keys                your API keys (?all=1: everyone's, with api.manage)
 *   POST /developer/keys                make a key { name, access: read|write, expires_days } → the key, once
 *   DELETE /developer/keys/:id          revoke a key (your own, or anyone's with api.manage)
 *   GET  /developer/inventory           the routes with the fields their handlers read (for scripts/api-docs.js)
 *   GET  /docs-assets/:file             the manual's pictures (public, like the manual on hemweb.nl)
 */
const rbac = require('../../core/rbac');
const docs = require('../../core/docs');
const apidocs = require('../../core/apidocs');
const apikeys = require('../../core/apikeys');
const security = require('../../core/security');

let apiRouter = null, modulesRef = null;
const langOf = (req) => (req.query.lang === 'nl' || (!req.query.lang && req.user && req.user.ui_lang === 'nl') ? 'nl' : 'en');
const err = (status, message) => Object.assign(new Error(message), { status });

// the API reference of this site or of the XMS itself (hemweb.nl/docs uses only: 'core')
function openapi({ lang = 'en', only = 'all', server = '' } = {}) {
  if (!apiRouter) return null;
  return apidocs.spec(apiRouter, { lang, only, server, modules: modulesRef, runtime: modulesRef ? modulesRef.runtimeRouters() : [] });
}

module.exports = {
  id: 'developer', name: 'Help and API', core: true,
  description: 'The manual and the API reference in the admin, and API keys for other programs.',
  permissions: { 'api.keys': 'Make API keys for your own account', 'api.manage': 'See and revoke everyone’s API keys' },
  admin: [{ id: 'help', label: 'Help', icon: 'help', group: 'Admin', order: 990 }],
  docs, openapi,

  migrations: [{
    id: 'developer_001', version: '1.16.0', order: 60, description: 'API keys for the admin API',
    up(db1) {
      db1.exec(`
        CREATE TABLE api_keys (
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL, prefix TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, access TEXT NOT NULL DEFAULT 'read',
          created_at INTEGER NOT NULL, expires_at INTEGER, last_used_at INTEGER, last_ip TEXT NOT NULL DEFAULT '', uses INTEGER NOT NULL DEFAULT 0,
          revoked_at INTEGER);
        CREATE INDEX api_keys_user ON api_keys(user_id);
      `);
    },
  }],

  setup({ api, app, modules }) {
    apiRouter = api; modulesRef = modules;

    // ---------- the manual ----------
    api.get('/developer/manual', rbac.requireAuth, (req, res) => res.json({ lang: langOf(req), groups: docs.toc(langOf(req)) }));
    api.get('/developer/manual/:slug', rbac.requireAuth, (req, res) => {
      const c = docs.chapter(langOf(req), req.params.slug, { base: '#/help/', img: '/docs-assets/' });
      if (!c) return res.status(404).json({ error: 'This chapter does not exist' });
      res.json(c);
    });
    api.get('/developer/search', rbac.requireAuth, (req, res) => res.json({ results: docs.search(langOf(req), String(req.query.q || '').slice(0, 200)) }));
    app.get('/docs-assets/:file', (req, res) => {
      const f = docs.image(req.params.file);
      if (!f) return res.status(404).type('text/plain').send('Not found');
      res.set('Cache-Control', 'public, max-age=86400').sendFile(f);
    });

    // ---------- the API reference ----------
    api.get('/developer/openapi.json', rbac.requireAuth, (req, res) => {
      const site = (require('../../core/db').getSetting('site', {}) || {});
      const server = String(site.public_url || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
      res.set('Cache-Control', 'no-store').json(openapi({ lang: langOf(req), only: req.query.only === 'core' ? 'core' : 'all', server }));
    });
    api.get('/developer/inventory', rbac.requirePerm('api.manage'), (_req, res) => {
      res.set('Cache-Control', 'no-store').json({ routes: apidocs.inventory(api, { runtime: modules.runtimeRouters() }), builtIn: modules.list().filter((m) => !m.external).map((m) => m.id) });
    });

    // ---------- API keys ----------
    const mayKeys = (u) => rbac.can(u, 'api.keys') || rbac.can(u, 'api.manage');
    api.get('/developer/keys', rbac.requireAuth, (req, res) => {
      const all = req.query.all === '1' && rbac.can(req.user, 'api.manage');
      res.set('Cache-Control', 'no-store').json({ keys: apikeys.list({ userId: all ? null : req.user.id }), may: { keys: mayKeys(req.user), manage: rbac.can(req.user, 'api.manage') } });
    });
    api.post('/developer/keys', rbac.requireAuth, (req, res, next) => {
      try {
        if (!mayKeys(req.user)) throw err(403, 'You do not have permission for this action');
        const { name, access, expires_days } = req.body || {};
        const out = apikeys.create(req.user.id, { name, access, expiresDays: expires_days });
        security.audit('api_key_created', { userId: req.user.id, email: req.user.email, ip: req.ip, ua: req.get('user-agent'), detail: `${out.item.prefix} "${out.item.name}" (${out.item.access})` });
        res.json(out);
      } catch (e) { next(e); }
    });
    api.delete('/developer/keys/:id', rbac.requireAuth, (req, res, next) => {
      try {
        const k = apikeys.get(+req.params.id);
        if (!k || (k.user_id !== req.user.id && !rbac.can(req.user, 'api.manage'))) throw err(404, 'This key does not exist');
        apikeys.revoke(k.id);
        security.audit('api_key_revoked', { userId: req.user.id, email: req.user.email, ip: req.ip, ua: req.get('user-agent'), detail: `${k.prefix} "${k.name}"${k.user_id !== req.user.id ? ` of user ${k.user_id}` : ''}` });
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
  },
};
