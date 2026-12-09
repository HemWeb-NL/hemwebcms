'use strict';
// Role based access control. Modules register their permissions; roles hold a list
// of permission keys ("*" = everything). Middleware enforces auth, CSRF and permissions.
const crypto = require('crypto');
const security = require('./security');

const registry = new Map(); // key -> { key, label, group }
function register(group, perms) {
  for (const [key, label] of Object.entries(perms)) registry.set(key, { key, label, group });
}
function list() { return [...registry.values()]; }

function can(user, perm) {
  if (!user) return false;
  const p = user.permissions || [];
  if (p.includes('*')) return true;
  if (p.includes(perm)) return true;
  const [grp] = perm.split('.');
  return p.includes(grp + '.*');
}

// Attaches req.session/req.user if a valid session cookie exists.
function attach(req, res, next) {
  // an API key (core/apikeys.js): only on the admin API, and then instead of a session cookie
  if (req.headers.authorization && /^Bearer\s/i.test(req.headers.authorization) && /^\/admin\/api\//.test(req.originalUrl || req.url)) {
    const k = require('./apikeys').fromRequest(req);
    if (!k.session) { if (k.retry) res.set('Retry-After', String(k.retry)); return res.status(k.status).json({ error: k.error }); }
    // a read-only key never changes anything, also not on a route that checks the user itself instead of requireAuth
    if (k.session.apiKey.access !== 'write' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return res.status(403).json({ error: 'This API key can only read. Make a key with read and write access to change things.' });
    req.session = k.session; req.user = k.session.user;
    return next();
  }
  // a signed-in session, or trusted in-process code (core/internal.js)
  const s = security.sessionFromRequest(req, res) || require('./internal').fromRequest(req);
  if (s) { req.session = s; req.user = s.user; }
  next();
}
const safeEqual = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
  // an API key: no CSRF (no cookies are involved); a read-only key may only read
  if (req.session.apiKey) {
    if (req.session.apiKey.access !== 'write' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return res.status(403).json({ error: 'This API key can only read. Make a key with read and write access to change things.' });
    return next();
  }
  // CSRF: every state-changing request must echo the session's token in a header.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    if (!safeEqual(req.get('x-csrf-token'), req.session.csrf)) {
      security.audit('csrf_rejected', { userId: req.user.id, email: req.user.email, ip: req.ip, ua: req.get('user-agent'), detail: req.method + ' ' + req.originalUrl });
      return res.status(403).json({ error: 'Invalid CSRF token. Reload the page and try again.' });
    }
  }
  next();
}

function requirePerm(...perms) {
  const fn = (req, res, next) => requireAuth(req, res, () => {
    if (perms.some(p => can(req.user, p))) return next();
    res.status(403).json({ error: 'You do not have permission for this action', needs: perms });
  });
  fn.perms = perms;   // read by the API reference (core/apidocs.js)
  return fn;
}

module.exports = { register, list, can, attach, requireAuth, requirePerm, safeEqual };
