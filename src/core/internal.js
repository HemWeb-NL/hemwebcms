'use strict';
/*
 * In-process access to the admin API for trusted CMS code (the HemWeb setup tools, which let
 * Claude configure the shop, forms, mail and so on through the same API the admin uses).
 * The key exists only in this process's memory and is accepted only on connections from the
 * server itself. A request with it acts as the site's first active administrator.
 */
const crypto = require('crypto');
const db = require('./db');

const KEY = crypto.randomBytes(32).toString('base64url');
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
let port = 0;

function fromRequest(req) {
  const h = req.get && req.get('x-cms-internal');
  if (!h || !LOOPBACK.has(req.socket && req.socket.remoteAddress)) return null;
  if (h.length !== KEY.length || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(KEY))) return null;
  const u = db.get().prepare(`SELECT u.id, u.email, u.name, u.role_id, r.name AS role_name, r.permissions FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.active = 1 AND r.permissions LIKE '%"*"%' ORDER BY u.id LIMIT 1`).get();
  if (!u) return null;
  let permissions = []; try { permissions = JSON.parse(u.permissions); } catch {}
  return { internal: true, csrf: KEY, user: { id: u.id, email: u.email, name: u.name, roleId: u.role_id, role: u.role_name, permissions } };
}

// Calls the admin API of this CMS: { status, json }
async function call(method, path, body) {
  if (!port) throw new Error('The CMS is not listening yet');
  const r = await fetch(`http://127.0.0.1:${port}/admin/api${path}`, {
    method, headers: { 'X-CMS-Internal': KEY, 'X-CSRF-Token': KEY, 'Content-Type': 'application/json', 'User-Agent': 'hemweb-setup-tools' },
    body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60e3),
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json: json ?? text.slice(0, 4000) };
}
// A page of the site as visitors see it (for checking work): { status, html }
async function page(path) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { 'User-Agent': 'hemweb-setup-tools' }, redirect: 'manual', signal: AbortSignal.timeout(30e3) });
  return { status: r.status, location: r.headers.get('location'), html: (await r.text()).slice(0, 60000) };
}

// headers that make a request act as the site's administrator (only from this server: see fromRequest)
const headers = () => ({ 'X-CMS-Internal': KEY, 'X-CSRF-Token': KEY });
module.exports = { fromRequest, call, page, headers, setPort: (p) => { port = p; }, port: () => port };
