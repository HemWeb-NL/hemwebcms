'use strict';
/*
 * Live collaboration over socket.io.
 *
 * Every editable thing in the CMS is a "live document" with an id "<type>:<key>"
 * (page:12, fixed:footer, mail:3, form:product:5, form:settings, …).
 * Clients join a document, send small operations (see core/ops.js) and receive
 * everyone's operations immediately. The server is the single source of truth: it
 * applies each operation in arrival order, normalises/sanitises the result and broadcasts
 * the canonical operation. Two people typing in different fields never conflict; a field
 * someone is typing in is soft-locked for others (shown with their name and colour).
 *
 * Content documents (pages, fixed blocks, email templates) autosave a moment after the last change.
 * Form documents share unsaved form values live; the Save button stores them (REST), after
 * which every viewer is reset to the stored values. Secret fields are never shared.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ops = require('./ops');
const rbac = require('./rbac');
const security = require('./security');
const db = require('./db');

const handlers = new Map();   // type -> { perm, load, normalize, save, renderBlock, form }
const docs = new Map();       // docId -> doc
let io = null;

const COLORS = ['#E10600', '#2563EB', '#16A34A', '#9333EA', '#EA580C', '#0891B2', '#DB2777', '#4D7C0F'];
const SECRET = /(^|_)(pass|password|secret|client_secret|private_key|api_key|test_key|live_key|hash|token)$/i;
const FLUSH_MS = 700, MAX_WAIT_MS = 4000, LOCK_MS = 30000, MAX_OP_BYTES = 256 * 1024;

function register(type, h) { handlers.set(type, h); }
// Generic shared form: state is seeded by the first viewer, saved through the module's REST endpoint.
function registerForm(name, perm) { handlers.set('form:' + name, { form: true, perm }); }

function parse(docId) {
  const s = String(docId || '');
  if (s.startsWith('form:')) {
    const [, name, ...rest] = s.split(':');
    return { type: 'form:' + name, key: rest.join(':') || '_', h: handlers.get('form:' + name) };
  }
  const i = s.indexOf(':');
  if (i < 1) return {};
  return { type: s.slice(0, i), key: s.slice(i + 1), h: handlers.get(s.slice(0, i)) };
}
function stripSecrets(v, depth = 0) {
  if (depth > 12) return null;
  if (Array.isArray(v)) return v.slice(0, 500).map(x => stripSecrets(x, depth + 1));
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) if (!SECRET.test(k) && k !== '__proto__') o[k] = stripSecrets(x, depth + 1);
    return o;
  }
  return typeof v === 'string' ? v.slice(0, 100000) : v;
}
const colorFor = (id) => COLORS[Math.abs(Number(id) || 0) % COLORS.length];
const peers = (doc) => [...doc.clients.values()].map(c => ({ sid: c.socket.id, userId: c.user.id, name: c.user.name || c.user.email, color: c.color, focus: c.focus && Date.now() - c.focusAt < LOCK_MS ? c.focus : null }));
const presence = (doc) => io.to('doc:' + doc.id).emit('doc:presence', { doc: doc.id, peers: peers(doc) });

// Re-reads the session for every action so revoked sessions and changed roles apply immediately.
// Same binding rules as HTTP: browser, IP subnet, idle and absolute timeout.
function freshUser(socket) {
  const s = security.sessionByRowId(socket.data.rid, { ip: socket.data.ip, ua: socket.data.ua });
  return s ? s.user : null;
}

function open(docId, user, seed) {
  if (docs.has(docId)) return docs.get(docId);
  const { type, key, h } = parse(docId);
  let state;
  if (h.form) state = stripSecrets(seed && typeof seed === 'object' ? seed : {});
  else {
    state = h.load(key);
    if (state == null) throw Object.assign(new Error('Not found'), { status: 404 });
  }
  const doc = { id: docId, type, key, h, state, version: 1, clients: new Map(), dirty: false, timer: null, firstDirty: 0, lastUser: user };
  docs.set(docId, doc);
  return doc;
}

async function flush(docId) {
  const doc = typeof docId === 'string' ? docs.get(docId) : docId;
  if (!doc || !doc.dirty || doc.h.form) return;
  clearTimeout(doc.timer); doc.timer = null;
  doc.dirty = false; doc.firstDirty = 0;
  try {
    await doc.h.save(doc.key, ops.clone(doc.state), doc.lastUser);
    io.to('doc:' + doc.id).emit('doc:stored', { doc: doc.id, version: doc.version, at: Date.now() });
  } catch (e) {
    console.error(`[live] could not save ${doc.id}: ${e.message}`);
    io.to('doc:' + doc.id).emit('doc:error', { doc: doc.id, error: 'Could not save: ' + e.message });
  }
}
function schedule(doc) {
  doc.dirty = true;
  doc.firstDirty ||= Date.now();
  clearTimeout(doc.timer);
  const wait = Date.now() - doc.firstDirty > MAX_WAIT_MS ? 0 : FLUSH_MS;
  doc.timer = setTimeout(() => flush(doc), wait);
}

function leave(doc, socket) {
  if (!doc.clients.delete(socket.id)) return;
  socket.leave('doc:' + doc.id);
  if (!doc.clients.size) { flush(doc).finally(() => { if (!doc.clients.size) docs.delete(doc.id); }); }
  else presence(doc);
}

// ---- API used by modules ----
const api = {
  register, registerForm, flush,
  /** live (unsaved or not yet flushed) state, or null */
  state(docId) { const d = docs.get(docId); return d ? ops.clone(d.state) : null; },
  /** Something changed the stored version outside the live session (REST save, restore, discard…) */
  invalidate(docId, by) {
    const d = docs.get(docId);
    if (!d || d.h.form) return;
    const fresh = d.h.load(d.key);
    if (fresh == null) return api.drop(docId, 'This item was deleted');
    clearTimeout(d.timer); d.dirty = false;
    d.state = fresh; d.version++;
    io.to('doc:' + docId).emit('doc:reset', { doc: docId, state: d.state, version: d.version, by });
  },
  /** A form was saved through REST: everyone gets the stored values */
  formSaved(docId, state, by) {
    const d = docs.get(docId);
    if (!d) return;
    d.state = stripSecrets(state); d.version++;
    io.to('doc:' + docId).emit('doc:reset', { doc: docId, state: d.state, version: d.version, by, saved: true });
  },
  drop(docId, reason) {
    const d = docs.get(docId);
    if (!d) return;
    clearTimeout(d.timer);
    io.to('doc:' + docId).emit('doc:closed', { doc: docId, reason });
    for (const c of d.clients.values()) c.socket.leave('doc:' + docId);
    docs.delete(docId);
  },
  peers(docId) { const d = docs.get(docId); return d ? peers(d) : []; },
  async flushAll() { await Promise.all([...docs.values()].map(d => flush(d))); },
  get io() { return io; },
};

// The socket.io browser client (/socket.io/socket.io.min.js: the admin, sites with live chat or live updates). socket.io
// serves it with a source map, from which the browser's developer tools rebuild socket.io's own source folders. It is
// served here instead, from the same package (so always the server's version), without the map line; the maps are 404.
// It sits in front of socket.io's own request handling, which takes every /socket.io/ request.
const CLIENT_FILE = /^\/socket\.io\/(socket\.io(?:\.esm|\.msgpack)?(?:\.min)?\.js)(\.map)?$/;
function serveClientWithoutMaps(server) {
  const dir = path.join(path.dirname(require.resolve('socket.io')), '..', 'client-dist');
  const cache = new Map();
  const earlier = server.listeners('request').slice();
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    const m = CLIENT_FILE.exec(String(req.url || '').split('?')[0]);
    if (!m || !['GET', 'HEAD'].includes(req.method)) { for (const l of earlier) l.call(server, req, res); return; }
    if (m[2]) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }); return res.end('Not found'); }
    let c = cache.get(m[1]);
    if (!c) {
      let text;
      try { text = fs.readFileSync(path.join(dir, m[1]), 'utf8'); } catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
      const body = Buffer.from(text.replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, '\n'));
      c = { body, etag: '"' + crypto.createHash('sha1').update(body).digest('hex').slice(0, 20) + '"' };
      cache.set(m[1], c);
    }
    if (req.headers['if-none-match'] === c.etag) { res.writeHead(304, { ETag: c.etag }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Content-Length': c.body.length, ETag: c.etag,
      'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : c.body);
  });
}

function attach(server, { allowedOrigins = [], trust = null } = {}) {
  const proxyaddr = require('proxy-addr');
  const { Server } = require('socket.io');
  io = new Server(server, { serveClient: false, maxHttpBufferSize: MAX_OP_BYTES * 2, cors: { origin: false } });
  serveClientWithoutMaps(server);

  // Authentication: the admin session cookie. Cross-site websocket hijacking is blocked by the origin check.
  io.use((socket, next) => {
    const origin = socket.handshake.headers.origin;
    const host = socket.handshake.headers.host;
    if (origin) {
      let ok = false;
      try { const u = new URL(origin); ok = u.host === host || allowedOrigins.includes(origin); } catch {}
      if (!ok) return next(new Error('forbidden origin'));
    }
    let ip = socket.handshake.address;
    try { if (trust) ip = proxyaddr(socket.request, trust); } catch {}
    const ua = String(socket.handshake.headers['user-agent'] || '');
    const s = security.sessionFromRequest({ headers: socket.handshake.headers, ip });
    if (!s) return next(new Error('unauthorized'));
    socket.data.rid = s.rid;
    socket.data.ip = ip;
    socket.data.ua = ua;
    socket.data.user = s.user;
    socket.data.color = colorFor(s.user.id);
    socket.data.rate = { n: 0, at: Date.now() };
    next();
  });

  io.on('connection', (socket) => {
    socket.join('admins');
    socket.join('user:' + socket.data.user.id);   // this user's notifications
    socket.emit('hello', { color: socket.data.color, sid: socket.id });

    const guard = (fn) => async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const r = socket.data.rate, now = Date.now();
        if (now - r.at > 1000) { r.n = 0; r.at = now; }
        if (++r.n > 60) throw Object.assign(new Error('Slow down'), { status: 429 });
        const user = freshUser(socket);
        if (!user) { socket.emit('session:ended'); socket.disconnect(true); return; }
        socket.data.user = user;
        reply(await fn(payload || {}, user));
      } catch (e) { reply({ error: e.message, status: e.status || 400 }); }
    };
    const docFor = (docId, user) => {
      const p = parse(docId);
      if (!p.h) throw Object.assign(new Error('Unknown document'), { status: 404 });
      if (!rbac.can(user, p.h.perm)) throw Object.assign(new Error('You do not have permission to edit this'), { status: 403 });
      return p;
    };

    socket.on('doc:join', guard(({ doc: docId, seed }, user) => {
      docFor(docId, user);
      const doc = open(docId, user, seed);
      doc.clients.set(socket.id, { socket, user, color: socket.data.color, focus: null, focusAt: 0 });
      socket.join('doc:' + docId);
      presence(doc);
      return { state: doc.state, version: doc.version, peers: peers(doc), you: socket.id, color: socket.data.color };
    }));

    socket.on('doc:leave', guard(({ doc: docId }) => { const d = docs.get(docId); if (d) leave(d, socket); return { ok: true }; }));

    socket.on('doc:op', guard(({ doc: docId, op }, user) => {
      const p = docFor(docId, user);
      const doc = docs.get(docId);
      if (!doc || !doc.clients.has(socket.id)) throw new Error('Join the document first');
      if (JSON.stringify(op || {}).length > MAX_OP_BYTES) throw new Error('Change too large');
      if (op.path && op.path.some(s => SECRET.test(String(s))) && p.h.form) throw new Error('Secret fields are not shared');
      // Soft lock: a field someone else is typing in cannot be changed by others.
      if (op.t === 'set') {
        for (const c of doc.clients.values()) {
          if (c.socket.id !== socket.id && c.focus && Date.now() - c.focusAt < LOCK_MS && ops.overlaps(c.focus, op.path)) {
            throw Object.assign(new Error(`${c.user.name || c.user.email} is editing this right now`), { status: 423 });
          }
        }
      }
      let next = ops.apply(ops.clone(doc.state), op);
      next = p.h.form ? stripSecrets(next) : p.h.normalize(next, doc.key);
      // Canonical op: what the server actually stored (after sanitising)
      let canon = op;
      if (op.t === 'set') canon = { t: 'set', path: op.path, v: ops.get(next, op.path) };
      else if (op.t === 'ins') { const arr = ops.get(next, op.path); const i = Math.max(0, Math.min(arr.length - 1, op.index == null ? arr.length - 1 : +op.index)); canon = { ...op, index: i, v: arr[i] }; }
      else if (op.t === 'replace') canon = { t: 'replace', v: next };
      doc.state = next;
      doc.version++;
      doc.lastUser = user;
      const me = doc.clients.get(socket.id);
      if (op.t === 'set' && me) { me.focusAt = Date.now(); }
      if (!p.h.form) schedule(doc);
      socket.to('doc:' + docId).emit('doc:op', { doc: docId, op: canon, version: doc.version, by: { sid: socket.id, name: user.name || user.email, color: socket.data.color } });
      return { ok: true, version: doc.version, op: canon };
    }));

    socket.on('doc:focus', guard(({ doc: docId, path }) => {
      const d = docs.get(docId);
      const c = d?.clients.get(socket.id);
      if (!c) return { ok: false };
      c.focus = Array.isArray(path) ? path.slice(0, 12).map(String) : null;
      c.focusAt = Date.now();
      presence(d);
      return { ok: true };
    }));

    // A shared form was saved through its REST endpoint: reset every viewer to the stored values.
    socket.on('form:saved', guard(({ doc: docId, state }, user) => {
      const p = docFor(docId, user);
      if (!p.h.form) throw new Error('Not a form');
      api.formSaved(docId, state, user.name || user.email);
      return { ok: true };
    }));

    // Re-render one block from the live state (for the visual editor after structural changes)
    socket.on('doc:render', guard(({ doc: docId, block }, user) => {
      const p = docFor(docId, user);
      const d = docs.get(docId);
      if (!d || !p.h.renderBlock) throw new Error('Cannot render');
      return { html: p.h.renderBlock(d.key, d.state, block, socket) };
    }));

    socket.on('disconnect', () => { for (const d of [...docs.values()]) leave(d, socket); });
  });

  return io;
}

module.exports = { attach, ...api, get io() { return io; }, stripSecrets };
