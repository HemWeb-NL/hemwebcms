'use strict';
/*
 * Notifications per CMS user: the bell at the top right of the CMS.
 * Other modules call send(): every active user with the permission gets it (except the one who did it),
 * unless they switched that kind off. They arrive live (socket.io room user:<id>) and stay for 90 days.
 *
 *   send({ type: 'orders', title: 'New paid order {}', args: ['HW-1001'], body, link: '#/orders/5', perm: 'shop.orders', exclude: userId })
 *   send({ ..., users: [3, 7] })   only to these users (who must still have the permission)
 *
 * title is English with {} for the args; the CMS shows it in the user's language (src/i18n/nl.json).
 * args and body are user content and are never translated.
 */
const db = require('../../core/db');
const rbac = require('../../core/rbac');

// the kinds of notifications; a user only sees (and can switch) the kinds their role may receive
const TYPES = {
  orders: { label: 'New paid orders', perm: 'shop.orders' },
  forms: { label: 'New form messages', perm: 'forms.submissions' },
  content: { label: 'Pages published by others', perm: 'pages.edit' },
  ai: { label: 'AI builds finished or failed', perm: 'pages.edit' },
  users: { label: 'New users', perm: 'users.manage' },
  security: { label: 'Security warnings (vulnerable packages)', perm: 'security.view' },
  tests: { label: 'Nightly tests that find problems', perm: 'tests.run' },
  updates: { label: 'New versions of the CMS', perm: 'system.update' },
  webmail: { label: 'New email in your mailboxes', perm: 'webmail.use' },
  calendar: { label: 'Calendar: invitations, answers, changes and reminders', perm: 'calendar.use' },
};
let io = null;
const d = () => db.get();
const offFor = (u) => { try { const v = JSON.parse(u.notify_off || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const permsOf = (u) => { try { return JSON.parse(u.permissions || '[]'); } catch { return []; } };
const row = (n) => ({ id: n.id, type: n.type, title: n.title, args: (() => { try { return JSON.parse(n.args || '[]'); } catch { return []; } })(), body: n.body, link: n.link, created_at: n.created_at, read: !!n.read_at });

// users: only these user ids (e.g. the people who can open a mailbox), still with the permission
function send({ type, title, args = [], body = '', link = '', perm, exclude, users: only } = {}) {
  try {
    if (!TYPES[type] || !title) return 0;
    const need = perm || TYPES[type].perm;
    const users = d().prepare('SELECT u.id, u.notify_off, r.permissions FROM users u JOIN roles r ON r.id = u.role_id WHERE u.active = 1').all()
      .filter((u) => u.id !== exclude && (!only || only.includes(u.id)) && rbac.can({ permissions: permsOf(u) }, need) && !offFor(u).includes(type));
    if (!users.length) return 0;
    const ins = d().prepare('INSERT INTO notifications (user_id, type, title, args, body, link) VALUES (?,?,?,?,?,?)');
    const clean = { title: String(title).slice(0, 200), args: JSON.stringify(args.map((a) => String(a).slice(0, 200))), body: String(body || '').slice(0, 500), link: /^#\/[\w\-/?=&%.]*$/.test(link) ? link : '' };
    d().transaction(() => {
      for (const u of users) {
        const r = ins.run(u.id, type, clean.title, clean.args, clean.body, clean.link);
        if (io) io.to('user:' + u.id).emit('notification', row({ id: r.lastInsertRowid, type, ...clean, created_at: new Date().toISOString().replace('T', ' ').slice(0, 19), read_at: null }));
      }
    })();
    return users.length;
  } catch (e) { console.error('[notifications]', e.message); return 0; }
}

function prune() {
  try {
    d().prepare("DELETE FROM notifications WHERE created_at < datetime('now', '-90 days')").run();
    // at most 200 per user
    d().prepare('DELETE FROM notifications WHERE id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY id DESC) n FROM notifications) WHERE n > 200)').run();
  } catch (e) { console.error('[notifications]', e.message); }
}

module.exports = {
  id: 'notifications', name: 'Notifications', core: true,
  description: 'Notifications per user at the top right of the CMS: new orders, form messages, pages published by others, AI builds and new users.',
  permissions: {},
  TYPES, send,
  migrations: [{
    id: 'notifications_001', version: '1.7.0', description: 'Notifications per CMS user (the bell at the top right)',
    up(d1) {
      d1.exec(`
        CREATE TABLE notifications (
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          type TEXT NOT NULL, title TEXT NOT NULL, args TEXT NOT NULL DEFAULT '[]', body TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')), read_at TEXT);
        CREATE INDEX notifications_user ON notifications(user_id, id);
        ALTER TABLE users ADD COLUMN notify_off TEXT NOT NULL DEFAULT '[]';
      `);
    },
  }],

  setup(ctx) {
    io = ctx.io;
    const { api } = ctx;
    setTimeout(prune, 15e3).unref(); setInterval(prune, 24 * 3600e3).unref();
    const kinds = (user) => {
      const off = offFor(d().prepare('SELECT notify_off FROM users WHERE id = ?').get(user.id) || {});
      return Object.entries(TYPES).filter(([, t]) => rbac.can(user, t.perm)).map(([type, t]) => ({ type, label: t.label, on: !off.includes(type) }));
    };

    api.get('/notifications', rbac.requireAuth, (req, res) => {
      const items = d().prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 40').all(req.user.id).map(row);
      const unread = d().prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(req.user.id).n;
      res.json({ items, unread, types: kinds(req.user) });
    });
    // { ids: [..] } or { all: true }
    api.post('/notifications/read', rbac.requireAuth, (req, res) => {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger).slice(0, 200) : [];
      if (req.body?.all) d().prepare("UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL").run(req.user.id);
      else { const u = d().prepare("UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND id = ? AND read_at IS NULL"); for (const id of ids) u.run(req.user.id, id); }
      const unread = d().prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(req.user.id).n;
      if (io) io.to('user:' + req.user.id).emit('notification:read', { unread });   // the user's other tabs
      res.json({ unread });
    });
    api.delete('/notifications', rbac.requireAuth, (req, res) => {
      d().prepare('DELETE FROM notifications WHERE user_id = ?').run(req.user.id);
      if (io) io.to('user:' + req.user.id).emit('notification:read', { unread: 0, cleared: true });
      res.json({ ok: true });
    });
    // { off: ['content', …] }: the kinds this user does not want
    api.put('/notifications/settings', rbac.requireAuth, (req, res) => {
      const off = (Array.isArray(req.body?.off) ? req.body.off : []).filter((t) => Object.prototype.hasOwnProperty.call(TYPES, t));
      d().prepare('UPDATE users SET notify_off = ? WHERE id = ?').run(JSON.stringify([...new Set(off)]), req.user.id);
      res.json({ types: kinds(req.user) });
    });
  },
};
