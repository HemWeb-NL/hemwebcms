'use strict';
// Authentication, users and roles (RBAC administration).
const db = require('../../core/db');
const captcha = require('../../core/captcha');   // Integrations → Captcha: "Signing in to the CMS" (1.15.1)
const security = require('../../core/security');
const rbac = require('../../core/rbac');
const devices = require('./devices');   // signing in from a new device: confirmed by e-mail (10 Dec 2026)

const auth = () => require('../auth');
const publicUser = (u) => u && ({ id: u.id, email: u.email, name: u.name, role_id: u.role_id, role: u.role_name, active: !!u.active, last_login: u.last_login, created_at: u.created_at });
const err = (status, message) => Object.assign(new Error(message), { status });
const emailOk = (e) => typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length < 200;

function adminCount(exceptUserId = 0) {
  return db.get().prepare(`SELECT COUNT(*) c FROM users u JOIN roles r ON r.id = u.role_id
    WHERE u.active = 1 AND r.permissions LIKE '%"*"%' AND u.id != ?`).get(exceptUserId).c;
}

module.exports = {
  id: 'users', name: 'Users & roles', core: true,
  description: 'Sign-in, user accounts and role based access control.',
  permissions: { 'users.manage': 'Manage users', 'roles.manage': 'Manage roles and permissions' },
  // Settings → Signing in from a new device (devices.js)
  settingsPanels: [devices.panel],
  devices,
  migrations: [devices.migration, devices.migrationOff, {
    id: 'users_002_password_resets', version: '1.6.0', description: 'Forgotten password: one-time reset links',
    up(d) {
      d.exec(`CREATE TABLE password_resets (
        token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
    },
  }],
  admin: [
    { id: 'users', label: 'Users', icon: 'users', perm: 'users.manage', order: 80 },
    { id: 'roles', label: 'Roles', icon: 'shield', perm: 'roles.manage', order: 81 },
  ],

  // Creates the first administrator from ADMIN_EMAIL / ADMIN_PASSWORD when there are no users.
  async seedAdmin(email, password, log = console.log) {
    const d = db.get();
    if (d.prepare('SELECT COUNT(*) c FROM users').get().c > 0) return false;
    if (!email || !password) { log('[users] No users yet. Set ADMIN_EMAIL and ADMIN_PASSWORD in .env and restart, or run: npm run migrate -- --create-admin'); return false; }
    const role = d.prepare(`SELECT id FROM roles WHERE permissions LIKE '%"*"%' ORDER BY system DESC, id LIMIT 1`).get();
    const h = await security.hashPassword(security.clientHash(password));
    d.prepare('INSERT INTO users (email, name, role_id, pass_hash, pass_salt) VALUES (?,?,?,?,?)').run(email, 'Administrator', role.id, h.pass_hash, h.pass_salt);
    log(`[users] Created administrator ${email}`);
    return true;
  },

  setup({ api, io, live }) {
    const d = () => db.get();
    devices.routes({ api, rbac, io });
    live.registerForm('user', 'users.manage');
    live.registerForm('role', 'roles.manage');
    live.registerForm('account', 'pages.view');

    // ---------- auth ----------
    // modules with accounts of their own (module.accounts: { params(login), signIn(login, hash, req) → CMS user id }):
    // with ?login=…, the browser also gets their hashing for that name, and signs in with either kind of account
    const accountModules = () => require('../../core/modules').list().filter((m) => m.accounts && require('../../core/modules').isEnabled(m.id));
    api.get('/auth/params', (req, res) => {
      const login = String(req.query.login || '').trim().slice(0, 254);
      const out = { ...security.clientParams() };
      if (captcha.needed('admin')) out.captcha = captcha.publicConfig();
      const mods = accountModules();
      if (mods.length) out.usernames = true; // the sign-in field takes a user name too
      if (login) {
        out.accounts = [];
        for (const m of mods) { try { const p = m.accounts.params(login); if (p && p.salt && p.iterations) out.accounts.push({ via: m.id, algo: 'PBKDF2-SHA256', iterations: +p.iterations, salt: String(p.salt), normalize: p.normalize || '' }); } catch (e) { console.warn(`[users] ${m.id} accounts:`, e.message); } }
      }
      res.json(out);
    });

    api.post('/auth/login', async (req, res, next) => {
      try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const t1 = security.throttle('ip:' + req.ip, 30), t2 = security.throttle('email:' + email, 8);
        if (t1.blocked || t2.blocked) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
        { const c = await captcha.check(req, 'admin'); if (!c.ok) return res.status(c.status).json({ error: c.error, captcha: true }); }
        let user = d().prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(email);
        let ok = await security.verifyPassword(req.body.hash, user);
        let method = 'password';
        // not a CMS password: an account of a module (the hash the browser made with that module's params)
        if (!ok && req.body.accounts && typeof req.body.accounts === 'object') {
          for (const m of accountModules()) {
            const h = req.body.accounts[m.id];
            if (typeof h !== 'string' || !/^[0-9a-f]{64}$/.test(h)) continue;
            let id = null;
            try { id = await m.accounts.signIn(String(req.body.email || '').trim(), h, req); } catch (e) { console.warn(`[users] ${m.id} sign-in:`, e.message); }
            const u = id && d().prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(id);
            if (u) { user = u; ok = true; method = m.id; break; }
          }
        }
        if (!ok) {
          t1.hit(); t2.hit();
          security.audit('login_failed', { userId: user?.id, email, ip: req.ip, ua: req.get('user-agent') });
          return res.status(401).json({ error: 'Email address or password is incorrect' });
        }
        if (auth().settings().password_login === false) return res.status(403).json({ error: 'Password sign-in is switched off on this site. Use one of the sign-in buttons.' });
        t2.reset();
        // a browser this account has not signed in from before: only through the button in an e-mail (10 Dec 2026)
        if (devices.needed(user) && !devices.known(req, user.id)) return await devices.ask(req, res, user, method);
        const { token, csrf } = security.createSession(user.id, req, method);
        d().prepare("UPDATE users SET last_login = datetime('now') WHERE id = ?").run(user.id);
        // the session cookie first (tools read the first one); then this browser as a known device of the user
        const dev = devices.remember(req, user.id, user.email);
        res.setHeader('Set-Cookie', dev ? [security.cookieHeader(token, security.TTL / 1000), dev] : security.cookieHeader(token, security.TTL / 1000));
        res.json({ ok: true, csrf });
      } catch (e) { next(e); }
    });

    // ---------- forgotten password: a one-time link by e-mail (valid for an hour) ----------
    const RESET_TTL = 60 * 60 * 1000;
    const tokenHash = (t) => require('crypto').createHash('sha256').update(String(t)).digest('hex');
    api.post('/auth/forgot', async (req, res, next) => {
      try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const t1 = security.throttle('reset-ip:' + req.ip, 10), t2 = security.throttle('reset:' + email, 3);
        if (t1.blocked || t2.blocked) return res.status(429).json({ error: 'Too many requests. Try again in 15 minutes.' });
        { const c = await captcha.check(req, 'admin'); if (!c.ok) return res.status(c.status).json({ error: c.error, captcha: true }); }
        t1.hit(); t2.hit();
        // the same answer whether or not the address has an account
        const done = () => res.json({ ok: true });
        if (!emailOk(email) || auth().settings().password_login === false) return done();
        const user = d().prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(email);
        if (!user) { security.audit('password_reset_unknown', { email, ip: req.ip, ua: req.get('user-agent') }); return done(); }
        const token = require('crypto').randomBytes(32).toString('base64url');
        d().prepare('DELETE FROM password_resets WHERE user_id = ? OR expires_at < ?').run(user.id, Date.now());
        d().prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?,?,?)').run(tokenHash(token), user.id, Date.now() + RESET_TTL);
        const site = db.getSetting('site', {}) || {};
        const base = (site.public_url || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
        security.audit('password_reset_requested', { userId: user.id, email, ip: req.ip, ua: req.get('user-agent') });
        await require('../mail').send('user_password_reset', email, { user: { name: user.name || email, email }, reset_url: `${base}/admin/#/reset?token=${token}` }).catch((e) => console.warn('[users] reset mail:', e.message));
        done();
      } catch (e) { next(e); }
    });
    api.post('/auth/reset', async (req, res, next) => {
      try {
        const t = security.throttle('reset-ip:' + req.ip, 10);
        if (t.blocked) return res.status(429).json({ error: 'Too many requests. Try again in 15 minutes.' });
        const row = d().prepare('SELECT * FROM password_resets WHERE token_hash = ?').get(tokenHash(req.body.token || ''));
        if (!row || row.expires_at < Date.now()) { t.hit(); return res.status(400).json({ error: 'This link has expired or was already used. Ask for a new one.' }); }
        const h = await security.hashPassword(req.body.hash);
        d().transaction(() => {
          d().prepare('UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?').run(h.pass_hash, h.pass_salt, row.user_id);
          d().prepare('DELETE FROM password_resets WHERE user_id = ?').run(row.user_id);
          d().prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id); // signed out everywhere
        })();
        const u = d().prepare('SELECT email FROM users WHERE id = ?').get(row.user_id);
        security.audit('password_reset', { userId: row.user_id, email: u?.email, ip: req.ip, ua: req.get('user-agent') });
        res.json({ ok: true, email: u?.email });
      } catch (e) { next(e); }
    });

    api.post('/auth/logout', rbac.requireAuth, (req, res) => {
      security.destroySession(req.session.sid);
      try { require('../support').signedOut(req.user.id); } catch { /* no live chat module */ }
      security.audit('logout', { userId: req.user.id, email: req.user.email, ip: req.ip, ua: req.get('user-agent') });
      res.setHeader('Set-Cookie', security.cookieHeader('', 0));
      res.json({ ok: true });
    });

    api.get('/auth/me', (req, res) => {
      if (!req.user) return res.status(401).json({ error: 'Not signed in' });
      res.json({ user: req.user, csrf: req.session.csrf });
    });

    // The language of the CMS for this user ('' = automatic)
    api.put('/auth/language', rbac.requireAuth, (req, res) => {
      const lang = ['en', 'nl'].includes(req.body.lang) ? req.body.lang : '';
      d().prepare('UPDATE users SET ui_lang = ? WHERE id = ?').run(lang, req.user.id);
      res.json({ ok: true, lang });
    });

    // Change own password: requires the current one.
    api.post('/auth/password', rbac.requireAuth, async (req, res, next) => {
      try {
        const user = d().prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
        if (!(await security.verifyPassword(req.body.current, user))) throw err(400, 'Current password is incorrect');
        const h = await security.hashPassword(req.body.hash);
        d().prepare('UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?').run(h.pass_hash, h.pass_salt, user.id);
        d().prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(user.id, req.session.sid);
        security.audit('password_changed', { userId: user.id, email: user.email, ip: req.ip, ua: req.get('user-agent'), detail: 'other sessions signed out' });
        res.json({ ok: true });
      } catch (e) { next(e); }
    });

    // ---------- active sessions (My account) ----------
    const describe = (ua) => {
      const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
      const o = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
      return o ? `${b} on ${o}` : b;
    };
    api.get('/me/sessions', rbac.requireAuth, (req, res) => {
      const rows = d().prepare('SELECT rowid rid, ip, ua, method, created_ms, last_seen FROM sessions WHERE user_id = ? ORDER BY last_seen DESC').all(req.user.id);
      res.json({ sessions: rows.map(r => ({ id: r.rid, device: describe(r.ua || ''), ip: r.ip, method: r.method, created: r.created_ms, last_seen: r.last_seen, current: r.rid === req.session.rid })) });
    });
    api.delete('/me/sessions/:rid', rbac.requireAuth, (req, res) => {
      d().prepare('DELETE FROM sessions WHERE rowid = ? AND user_id = ?').run(+req.params.rid, req.user.id);
      security.audit('session_revoked', { userId: req.user.id, email: req.user.email, ip: req.ip, ua: req.get('user-agent'), detail: 'by user' });
      io.in('admins').fetchSockets().then(ss => ss.filter(s => s.data.rid === +req.params.rid).forEach(s => { s.emit('session:ended'); s.disconnect(true); })).catch(() => {});
      res.json({ ok: true });
    });
    api.post('/me/sessions/revoke-others', rbac.requireAuth, (req, res) => {
      const r = d().prepare('DELETE FROM sessions WHERE user_id = ? AND rowid != ?').run(req.user.id, req.session.rid);
      security.audit('sessions_revoked', { userId: req.user.id, email: req.user.email, ip: req.ip, ua: req.get('user-agent'), detail: `${r.changes} other session(s)` });
      res.json({ ok: true, revoked: r.changes });
    });
    api.post('/users/:id/revoke-sessions', rbac.requirePerm('users.manage'), (req, res) => {
      const u = d().prepare('SELECT id, email FROM users WHERE id = ?').get(+req.params.id);
      if (!u) return res.status(404).json({ error: 'User not found' });
      const r = d().prepare('DELETE FROM sessions WHERE user_id = ? AND rowid != ?').run(u.id, req.session.rid ?? -1);   // an API key has no session of its own
      security.audit('sessions_revoked', { userId: u.id, email: u.email, ip: req.ip, ua: req.get('user-agent'), detail: `by ${req.user.email}: ${r.changes}` });
      res.json({ ok: true, revoked: r.changes });
    });
    api.get('/security-log', rbac.requirePerm('users.manage'), (req, res) => {
      res.json({ log: d().prepare('SELECT * FROM security_log ORDER BY id DESC LIMIT 500').all() });
    });

    // ---------- users ----------
    const listUsers = () => d().prepare(`SELECT u.*, r.name role_name, (SELECT GROUP_CONCAT(provider) FROM user_identities i WHERE i.user_id = u.id) providers
      FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.email`).all().map(u => ({ ...publicUser(u), providers: u.providers ? u.providers.split(',') : [], has_password: String(u.pass_hash).startsWith('scrypt$') }));

    api.get('/users', rbac.requirePerm('users.manage'), (_req, res) => res.json({ users: listUsers() }));

    api.post('/users', rbac.requirePerm('users.manage'), async (req, res, next) => {
      try {
        const { email, name = '', role_id, hash } = req.body;
        if (hash && req.session.apiKey) throw err(403, 'An API key cannot set a password: do that in the admin');
        if (!emailOk(email)) throw err(400, 'Enter a valid email address');
        if (!d().prepare('SELECT 1 FROM roles WHERE id = ?').get(role_id)) throw err(400, 'Choose a role');
        if (d().prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw err(409, 'A user with this email already exists');
        const h = hash ? await security.hashPassword(hash) : { pass_hash: 'sso-only', pass_salt: '' };
        const r = d().prepare('INSERT INTO users (email, name, role_id, pass_hash, pass_salt) VALUES (?,?,?,?,?)')
          .run(email.trim().toLowerCase(), String(name).slice(0, 100), role_id, h.pass_hash, h.pass_salt);
        let mail = null;
        if (req.body.send_welcome) {
          const role = d().prepare('SELECT name FROM roles WHERE id = ?').get(role_id);
          const site = db.getSetting('site', {}) || {};
          const base = (site.public_url || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
          mail = await require('../mail').send('user_welcome', email.trim().toLowerCase(), { user: { name: name || email, email, role: role?.name }, login_url: base + '/admin/' });
        }
        require('../notifications').send({ type: 'users', title: '{} was added as a user', args: [String(name || email).slice(0, 100)], link: '#/users', exclude: req.user.id });
        res.status(201).json({ id: r.lastInsertRowid, mail });
      } catch (e) { next(e); }
    });

    api.put('/users/:id', rbac.requirePerm('users.manage'), async (req, res, next) => {
      try {
        const id = +req.params.id;
        const user = d().prepare('SELECT * FROM users WHERE id = ?').get(id);
        if (!user) throw err(404, 'User not found');
        const { email = user.email, name = user.name, role_id = user.role_id, active = !!user.active, hash } = req.body;
        if (hash && req.session.apiKey) throw err(403, 'An API key cannot set a password: do that in the admin');
        if (!emailOk(email)) throw err(400, 'Enter a valid email address');
        const role = d().prepare('SELECT * FROM roles WHERE id = ?').get(role_id);
        if (!role) throw err(400, 'Choose a role');
        const stillAdmin = role.permissions.includes('"*"') && active;
        if (!stillAdmin && adminCount(id) === 0) throw err(400, 'There must always be at least one active administrator');
        d().prepare('UPDATE users SET email = ?, name = ?, role_id = ?, active = ? WHERE id = ?')
          .run(String(email).trim().toLowerCase(), String(name).slice(0, 100), role_id, active ? 1 : 0, id);
        if (hash) {
          const h = await security.hashPassword(hash);
          d().prepare('UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?').run(h.pass_hash, h.pass_salt, id);
        }
        if (hash || !active || role_id !== user.role_id) d().prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(id, req.session.sid ?? '');
        res.json({ ok: true });
      } catch (e) { next(e); }
    });

    api.delete('/users/:id', rbac.requirePerm('users.manage'), (req, res, next) => {
      try {
        const id = +req.params.id;
        if (id === req.user.id) throw err(400, 'You cannot delete your own account');
        if (adminCount(id) === 0) throw err(400, 'There must always be at least one active administrator');
        d().prepare('DELETE FROM users WHERE id = ?').run(id);
        res.json({ ok: true });
      } catch (e) { next(e); }
    });

    // ---------- roles ----------
    api.get('/roles', rbac.requireAuth, (req, res) => {
      const roles = d().prepare(`SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) users FROM roles r ORDER BY r.system DESC, r.name`).all()
        .map(r => ({ ...r, permissions: db.json.parse(r.permissions, []), system: !!r.system }));
      res.json({ roles, permissions: rbac.list() });
    });

    const cleanPerms = (perms) => {
      const known = new Set(rbac.list().map(p => p.key));
      return [...new Set((Array.isArray(perms) ? perms : []).filter(p => p === '*' || known.has(p)))];
    };

    api.post('/roles', rbac.requirePerm('roles.manage'), (req, res, next) => {
      try {
        const name = String(req.body.name || '').trim();
        if (!name) throw err(400, 'Give the role a name');
        if (d().prepare('SELECT 1 FROM roles WHERE name = ?').get(name)) throw err(409, 'A role with this name already exists');
        const r = d().prepare('INSERT INTO roles (name, description, permissions) VALUES (?,?,?)')
          .run(name.slice(0, 60), String(req.body.description || '').slice(0, 300), JSON.stringify(cleanPerms(req.body.permissions)));
        res.status(201).json({ id: r.lastInsertRowid });
      } catch (e) { next(e); }
    });

    api.put('/roles/:id', rbac.requirePerm('roles.manage'), (req, res, next) => {
      try {
        const role = d().prepare('SELECT * FROM roles WHERE id = ?').get(+req.params.id);
        if (!role) throw err(404, 'Role not found');
        const perms = role.system ? ['*'] : cleanPerms(req.body.permissions); // the Administrator role always keeps everything
        d().prepare('UPDATE roles SET name = ?, description = ?, permissions = ? WHERE id = ?')
          .run(role.system ? role.name : String(req.body.name || role.name).slice(0, 60), String(req.body.description ?? role.description).slice(0, 300), JSON.stringify(perms), role.id);
        io.to('admins').emit('roles:changed');
        res.json({ ok: true });
      } catch (e) { next(e); }
    });

    api.delete('/roles/:id', rbac.requirePerm('roles.manage'), (req, res, next) => {
      try {
        const role = d().prepare('SELECT * FROM roles WHERE id = ?').get(+req.params.id);
        if (!role) throw err(404, 'Role not found');
        if (role.system) throw err(400, 'The Administrator role cannot be deleted');
        if (d().prepare('SELECT COUNT(*) c FROM users WHERE role_id = ?').get(role.id).c) throw err(400, 'Move the users in this role to another role first');
        d().prepare('DELETE FROM roles WHERE id = ?').run(role.id);
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
  },
};
