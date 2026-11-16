'use strict';
/*
 * Server-rendered admin screens of modules.
 *
 * A module that is easier to build with server-side templates than with an admin view in the browser gets a router
 * at /admin/screen/<module id> (ctx.screens in its setup). Its HTML is shown inside the admin app at
 * #/s/<module id>/<path>: the admin app fetches the screen, puts it in the content area, follows links within
 * /admin/screen/ in the app and sends forms with fetch (with the session's CSRF token). The module answers with
 *
 *   res.screen(html, { title, status })   the screen; a full page load (a bookmark, a new tab) opens the admin app on it
 *   res.redirect('/admin/screen/<id>/…')  after a form, as usual
 *   res.download / res.send(file)         downloads (links with download or target=_blank are left to the browser)
 *
 * Every request needs a signed-in user; state-changing ones also the CSRF token. Permissions are the module's job
 * (rbac.can(req.user, '<perm>')). After a screen is shown the admin app fires 'hemweb:screen' on document
 * ({ detail: { root, module, path } }), so module scripts (module.adminAssets) can wire it up.
 */
const express = require('express');
const rbac = require('./rbac');
const security = require('./security');

const SCREEN_HEADER = 'x-hemweb-screen';

function create(mod) {
  const router = express.Router();
  const outer = express.Router();
  outer.use((req, res, next) => {
    const fromApp = req.get(SCREEN_HEADER) === '1';
    req.fromAdminApp = fromApp;
    res.screen = (html, { title = '', status = 200 } = {}) => {
      if (!fromApp && req.method === 'GET') return res.redirect(302, `/admin#/s/${mod.id}${req.url === '/' ? '' : req.url}`);
      return res.status(status).set({ 'Cache-Control': 'no-store', 'X-Screen-Title': encodeURIComponent(title) }).type('html').send(String(html));
    };
    if (!req.user) return fromApp || req.method !== 'GET' ? res.status(401).json({ error: 'Not signed in' }) : res.redirect(302, `/admin#/s/${mod.id}${req.url === '/' ? '' : req.url}`);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !rbac.safeEqual(req.get('x-csrf-token'), req.session.csrf)) {
      security.audit('csrf_rejected', { userId: req.user.id, email: req.user.email, ip: req.ip, ua: req.get('user-agent'), detail: `${req.method} ${req.originalUrl}` });
      return res.status(403).json({ error: 'Invalid CSRF token. Reload the page and try again.' });
    }
    next();
  });
  outer.use(router);
  // errors of a screen: a message in the admin app, not the website's error page
  outer.use((e, req, res, _next) => {
    const status = e.status || e.statusCode || 500;
    if (status >= 500) console.error(`[screen ${mod.id}]`, e);
    const message = status >= 500 ? 'Something went wrong on the server.' : e.message;
    if (!req.fromAdminApp) return res.status(status).type('text').send(message);
    res.status(status).set('X-Screen-Title', encodeURIComponent('Error')).type('html').send(`<div class="card"><h2>Could not load this screen</h2><p class="muted">${security.esc(message)}</p></div>`);
  });
  return { router, outer };
}

module.exports = { create, SCREEN_HEADER };
