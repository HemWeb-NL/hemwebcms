'use strict';
// Short-lived keys for the AI tools (/api/setup/tools and /api/setup/actions) after the setup:
//   assistant     the CMS's own AI chat: a key per message of a signed-in editor (30 minutes, one build)
//   maintenance   HemWeb's AI maintenance (tickets, security fixes, failing tests), asked for by HemWeb with the
//                 site token (report.js); it also opens the maintenance tools (packages, tests, security)
const crypto = require('crypto');

const keys = new Map();   // key → { exp, scope }
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function issue(scope = 'assistant', minutes = 30) {
  const k = crypto.randomBytes(32).toString('base64url');
  keys.set(k, { exp: Date.now() + minutes * 60e3, scope });
  return k;
}
// the key's scope, or null
function scopeOf(k) {
  const now = Date.now();
  for (const [x, v] of keys) if (v.exp < now) keys.delete(x);
  if (typeof k !== 'string') return null;
  for (const [x, v] of keys) if (same(x, k)) return v.scope;
  return null;
}

module.exports = { issue, scopeOf };
