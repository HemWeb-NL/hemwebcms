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
  // a signed-in session, or trusted in-process code (core/internal.js)
  const s = security.sessionFromRequest(req, res) || require('./internal').fromRequest(req);
  if (s) { req.session = s; req.user = s.user; }
  next();
}
const safeEqual = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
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
  return (req, res, next) => requireAuth(req, res, () => {
    if (perms.some(p => can(req.user, p))) return next();
    res.status(403).json({ error: 'You do not have permission for this action', needs: perms });
  });
}

module.exports = { register, list, can, attach, requireAuth, requirePerm, safeEqual };
