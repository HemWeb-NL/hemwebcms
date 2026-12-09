'use strict';
/*
 * Webmail: read and write email in the CMS (IMAP + SMTP).
 *
 * - Mailboxes (accounts) belong to a CMS user and can be shared with other users. Passwords are stored encrypted.
 *   Users with webmail.manage set up and share mailboxes for others, but only read the ones that are theirs or shared
 *   with them.
 * - Folders (create, rename, delete), a paged list with search and filters, reading (HTML in a sandboxed frame with a
 *   strict policy, remote images blocked until asked, inline images, attachments, the original message), flags,
 *   move, delete to the trash, empty trash/junk, mark a folder as read.
 * - Writing: new, reply, reply all, forward (with the original attachments), rich text, attachments, a signature,
 *   drafts (saved in the Drafts folder), sending through the mailbox's own SMTP server or the site's, a copy in Sent.
 * - Live: a watcher per mailbox (IDLE) gives a notification and a live signal for new mail; unread counts for the menu.
 * - Recent addresses for suggestions while writing.
 */
const multer = require('multer');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const security = require('../../core/security');
const imap = require('./imap');
const M = require('./message');

// expose: the message is meant for the user, also on a 5xx in production ("the mail server did not accept the password")
const err = (status, message) => Object.assign(new Error(message), { status, expose: true });
const PAGE = 50;
const MAX_FILE = 20 * 1024 * 1024, MAX_TOTAL = 25 * 1024 * 1024;
const d = () => db.get();
let io = null;

// ---------- mailboxes ----------
const FIELDS = ['name', 'email', 'from_name', 'imap_host', 'imap_port', 'imap_secure', 'imap_user', 'smtp_mode', 'smtp_host', 'smtp_port', 'smtp_security', 'smtp_user', 'signature', 'allow_self_signed', 'notify', 'save_sent'];
const shared = (a) => { try { const v = JSON.parse(a.shared_with || '[]'); return Array.isArray(v) ? v.map(Number).filter(Boolean) : []; } catch { return []; } };
const usersOf = (a) => [...new Set([a.owner_id, ...shared(a)].filter(Boolean))];
const canOpen = (user, a) => !!a && usersOf(a).includes(user.id);
const canEdit = (user, a) => !!a && (a.owner_id === user.id || rbac.can(user, 'webmail.manage'));
const load = (id) => d().prepare('SELECT * FROM webmail_accounts WHERE id = ?').get(+id);
function pub(a, user) {
  const out = { id: a.id, owner_id: a.owner_id, shared_with: shared(a), can_edit: user ? canEdit(user, a) : false, can_open: user ? canOpen(user, a) : false, has_imap_pass: !!a.imap_pass, has_smtp_pass: !!a.smtp_pass };
  for (const f of FIELDS) out[f] = a[f];
  for (const f of ['imap_secure', 'allow_self_signed', 'notify', 'save_sent']) out[f] = !!a[f];
  return out;
}
// the account of the request, when this user may open it
function mine(req) {
  const a = load(req.params.acc);
  if (!canOpen(req.user, a)) throw err(404, 'Mailbox not found');
  return a;
}
const emit = (a, event, data) => { if (io) for (const u of usersOf(a)) io.to('user:' + u).emit(event, { account: a.id, ...data }); };

// suggestions for a new mailbox from the site's own mail server (Mail → SMTP settings, or the server HemWeb installed)
function defaults() {
  let m = {}; try { m = require('../mail').settings(); } catch { /* no mail module */ }
  const host = process.env.IMAP_HOST || m.host || process.env.SMTP_HOST || '';
  const loc = imap.local(host);
  return {
    imap_host: host, imap_port: +process.env.IMAP_PORT || (loc ? 143 : 993), imap_secure: process.env.IMAP_SECURE ? process.env.IMAP_SECURE !== 'false' : !loc,
    smtp_mode: m.transport === 'smtp' && m.host ? 'site' : 'own', site_smtp: m.transport === 'smtp' && m.host ? m.host : '',
    smtp_host: m.host || process.env.SMTP_HOST || host, smtp_port: +m.port || +process.env.SMTP_PORT || 587, smtp_security: m.security || 'starttls',
    from_name: (db.getSetting('site', {}) || {}).name || '',
  };
}

function clean(b, cur = {}) {
  const v = (k, f) => (b[k] !== undefined ? f(b[k]) : cur[k]);
  const str = (n) => (x) => String(x ?? '').trim().slice(0, n);
  const host = (x) => { const h = String(x ?? '').trim().toLowerCase(); if (h && !/^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/i.test(h)) throw err(400, 'Enter only the server name, e.g. mail.example.com'); return h.slice(0, 200); };
  const port = (dflt) => (x) => { const n = parseInt(x, 10); if (!n) return dflt; if (n < 1 || n > 65535) throw err(400, 'A port is a number from 1 to 65535'); return n; };
  const bool = (x) => (x === true || x === 1 || x === '1' || x === 'true' ? 1 : 0);
  const a = {
    name: v('name', str(80)), email: v('email', str(200)), from_name: v('from_name', str(120)),
    imap_host: v('imap_host', host), imap_port: v('imap_port', port(993)), imap_secure: v('imap_secure', bool), imap_user: v('imap_user', str(200)),
    smtp_mode: v('smtp_mode', (x) => (x === 'site' ? 'site' : 'own')), smtp_host: v('smtp_host', host), smtp_port: v('smtp_port', port(587)),
    smtp_security: v('smtp_security', (x) => (['tls', 'starttls', 'none'].includes(x) ? x : 'starttls')), smtp_user: v('smtp_user', str(200)),
    // pictures (a logo) may be in it: up to 1.5 MB
    signature: v('signature', (x) => { const h = M.sanitizeMail(String(x ?? '')); if (h.length > 1500000) throw err(400, 'The signature is too large (1.5 MB at most); use a smaller picture'); return h; }),
    allow_self_signed: v('allow_self_signed', bool), notify: v('notify', bool), save_sent: v('save_sent', bool),
    imap_pass: cur.imap_pass || '', smtp_pass: cur.smtp_pass || '',
  };
  if (typeof b.imap_pass === 'string' && b.imap_pass) a.imap_pass = security.encrypt(b.imap_pass.slice(0, 500));
  if (typeof b.smtp_pass === 'string') a.smtp_pass = b.smtp_pass === '-' ? '' : b.smtp_pass ? security.encrypt(b.smtp_pass.slice(0, 500)) : a.smtp_pass;
  if (!M.emailOk(a.email)) throw err(400, 'Enter the email address of the mailbox');
  if (!a.imap_host) throw err(400, 'Enter the incoming mail server (IMAP)');
  if (!a.imap_user) a.imap_user = a.email;
  if (!a.name) a.name = a.email;
  if (a.imap_port === undefined) a.imap_port = 993;
  if (a.imap_secure === undefined) a.imap_secure = 1;
  if (a.smtp_mode === undefined) a.smtp_mode = 'own';
  if (a.smtp_port === undefined) a.smtp_port = 587;
  if (a.notify === undefined) a.notify = 1;
  if (a.save_sent === undefined) a.save_sent = 1;
  return a;
}

// ---------- folders ----------
const ROLE = { '\\Inbox': 'inbox', '\\Sent': 'sent', '\\Drafts': 'drafts', '\\Trash': 'trash', '\\Junk': 'junk', '\\Archive': 'archive', '\\All': 'all', '\\Flagged': 'flagged' };
const GUESS = [[/^(sent|sent items|sent messages|sent mail|verzonden|verzonden items|verzonden berichten|gesendet|envoy[ée]s)$/i, 'sent'], [/^(drafts?|concepten|concept|entw[üu]rfe|brouillons)$/i, 'drafts'],
  [/^(trash|deleted|deleted items|deleted messages|prullenbak|verwijderde items|papierkorb|bin|corbeille)$/i, 'trash'], [/^(junk|spam|junk e-?mail|ongewenste e-?mail|bulk mail)$/i, 'junk'], [/^(archive|archives|archief|archiv)$/i, 'archive']];
function roleOf(f) {
  if (String(f.path).toUpperCase() === 'INBOX') return 'inbox';
  if (f.specialUse && ROLE[f.specialUse]) return ROLE[f.specialUse];
  for (const [re, r] of GUESS) if (re.test(f.name)) return r;
  return '';
}
const ORDER = ['inbox', 'drafts', 'sent', 'archive', 'junk', 'trash'];
async function folders(c, { status = true } = {}) {
  const list = await c.list(status ? { statusQuery: { messages: true, unseen: true } } : {});
  return list.filter((f) => !(f.flags && f.flags.has('\\Noselect')) && !(f.flags && f.flags.has('\\NonExistent'))).map((f) => ({
    path: f.path, name: String(f.path).toUpperCase() === 'INBOX' ? 'Inbox' : f.name, parent: f.parentPath || '', delimiter: f.delimiter || '/', role: roleOf(f),
    depth: f.parent ? f.parent.length : 0, messages: f.status ? f.status.messages : null, unseen: f.status ? f.status.unseen : null,
  })).sort((a, b) => { const x = ORDER.indexOf(a.role), y = ORDER.indexOf(b.role); return (x < 0 ? 99 : x) - (y < 0 ? 99 : y) || a.path.localeCompare(b.path); });
}
// the folder with a role; created when missing (Sent, Drafts, Trash)
async function folderFor(c, role, create = false) {
  const f = (await folders(c, { status: false })).find((x) => x.role === role);
  if (f) return f.path;
  if (!create) return null;
  const name = { sent: 'Sent', drafts: 'Drafts', trash: 'Trash' }[role];
  try { const r = await c.mailboxCreate(name); return r.path || name; } catch { return null; }
}
const folderParam = (v) => { const f = String(v || 'INBOX'); if (!f || f.length > 400 || /[\r\n\0*%]/.test(f)) throw err(400, 'Invalid folder'); return f; };
const uidList = (v) => { const a = (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => parseInt(x, 10)).filter((x) => x > 0).slice(0, 1000); if (!a.length) throw err(400, 'No messages chosen'); return a; };

// ---------- unread counts (menu badge) ----------
const unreadCache = new Map(); // account id -> { at, n }
async function unreadOf(a) {
  const c = unreadCache.get(a.id);
  if (c && Date.now() - c.at < 60 * 1000) return c.n;
  const n = await imap.run(a, null, async (cl) => ((await cl.status('INBOX', { unseen: true })).unseen) || 0);
  unreadCache.set(a.id, { at: Date.now(), n });
  return n;
}
const changed = (a, data) => { unreadCache.delete(a.id); M.forget(a.id + ':'); emit(a, 'webmail:changed', data || {}); };

// ---------- recent addresses ----------
function remember(userId, list) {
  const up = d().prepare(`INSERT INTO webmail_contacts (user_id, address, name, used, last_at) VALUES (?, ?, ?, 1, datetime('now'))
    ON CONFLICT(user_id, address) DO UPDATE SET used = used + 1, last_at = excluded.last_at, name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE name END`);
  for (const x of list || []) if (x && M.emailOk(x.address)) up.run(userId, String(x.address).toLowerCase().slice(0, 200), String(x.name || '').slice(0, 120));
}

// ---------- new mail ----------
function onNew(a, count, latest) {
  unreadCache.delete(a.id);
  emit(a, 'webmail:new', { count });
  if (!a.notify) return;
  const from = latest && latest.from ? (latest.from.name || latest.from.address) : '';
  require('../notifications').send({
    type: 'webmail', users: usersOf(a), link: '#/webmail/' + a.id,
    ...(count > 1 ? { title: '{} new emails in {}', args: [count, a.name] } : { title: 'New email from {}', args: [from || a.email], body: (latest && latest.subject) || '' }),
  });
}
// ---------- mailboxes on this server's own mail server (a HemWeb server) ----------
// A mailbox in webmail on the local mail server, for an address on the site's domain, is made on the mail server when
// it isn't there: at start for every mailbox, and when someone who manages webmail adds or tests one. Existing
// mailboxes are never changed (src/modules/hemweb/mailboxes.js ensure).
let boxes;
const mailboxTool = () => { if (boxes === undefined) { try { boxes = require('../hemweb/mailboxes'); } catch { boxes = null; } } return boxes; };
async function onServer(a, password) {
  const mb = mailboxTool();
  if (!mb || !imap.local(a.imap_host) || String(a.imap_user || a.email).toLowerCase() !== String(a.email).toLowerCase()) return null;
  try { return await mb.ensure(a.email, password); } catch (e) { throw err(e.status && e.status < 500 ? e.status : 502, 'The mailbox could not be made on the mail server: ' + e.message); }
}
async function ensureAll() {
  let rows = []; try { rows = d().prepare('SELECT * FROM webmail_accounts').all(); } catch { return; }
  for (const a of rows) {
    try { const r = await onServer(a, imap.decrypt(a.imap_pass)); if (r && r.made) console.log(`[webmail] ${r.address} was not on this server's mail server: made it`); }
    catch (e) { console.error(`[webmail] ${a.email}: ${e.message}`); }
  }
}
function watchAll() {
  if (process.env.HEMWEB_WEBMAIL_NO_WATCH === '1') return;
  try { for (const a of d().prepare('SELECT * FROM webmail_accounts').all()) imap.watch(a, onNew); } catch { /* the table comes with the migration */ }
}

// ---------- sending ----------
function transporter(a) {
  if (a.smtp_mode === 'site') {
    const tr = require('../mail').transporter();
    if (!tr) throw err(409, 'The site has no SMTP server yet: set it up under Mail → SMTP settings, or give this mailbox its own');
    return tr;
  }
  const nodemailer = require('nodemailer');
  const host = a.smtp_host || a.imap_host;
  return nodemailer.createTransport({
    host, port: +a.smtp_port || 587, secure: a.smtp_security === 'tls', requireTLS: a.smtp_security === 'starttls' && !imap.local(host), ignoreTLS: a.smtp_security === 'none',
    auth: { user: a.smtp_user || a.imap_user, pass: imap.decrypt(a.smtp_pass || a.imap_pass) },
    connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 60000,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: !(a.allow_self_signed || imap.local(host) || process.env.HEMWEB_SMTP_ALLOW_SELF_SIGNED) },
  });
}

async function original(a, folder, uid) {
  const key = `${a.id}:${folder}:${uid}`;
  let p = M.cached(key);
  if (!p) {
    const m = await imap.run(a, folder, (c) => c.fetchOne(String(uid), { uid: true, flags: true, source: true }, { uid: true }));
    if (!m || !m.source) throw err(404, 'This message no longer exists');
    p = await M.parse(m.source); p.flags = m.flags; p.source = m.source;
    M.remember(key, p);
  }
  return p;
}

// A mail template around the message: the text goes where the template has {{message}} (or above its footer).
// Variables: recipient.name / .email (the first "To"), sender.name / .email, site.*. The message itself is the
// sanitized HTML from the editor; the template is the shop owner's own design.
function inTemplate(a, b, html) {
  const mail = require('../mail');
  const t = mail.loadTemplate('id', parseInt(b.template_id, 10));
  if (!t || /^campaign_/.test(t.key)) throw err(400, 'This template does not exist');
  const first = M.parseList(b.to)[0] || {};
  const mark = 'HWMSG' + require('crypto').randomBytes(8).toString('hex');
  let design = t.design;
  if (!JSON.stringify(design).includes('{{message}}')) {
    const blocks = design.blocks.slice();
    const at = blocks.map((x) => x.type).lastIndexOf('footer');
    blocks.splice(at >= 0 ? at : blocks.length, 0, { id: 'msg', type: 'text', data: { html: '{{message}}' } });
    design = { ...design, blocks };
  }
  const vars = { site: mail.siteVars(), message: mark, recipient: { name: first.name || '', email: first.address || '' }, sender: { name: a.from_name || '', email: a.email } };
  const subject = String(b.subject || '').trim() || mail.fill(t.subject, vars, { raw: true });
  const out = mail.render(design, vars, { subject, preheader: t.preheader }).split(mark).join(html || '');
  return { html: out, subject };
}

// the message from the compose form (multipart: fields + files)
async function compose(a, req, { wrap = false } = {}) {
  const b = req.body || {};
  const to = M.parseList(b.to), cc = M.parseList(b.cc), bcc = M.parseList(b.bcc);
  const bad = [...to, ...cc, ...bcc].find((x) => !M.emailOk(x.address));
  if (bad) throw err(400, `“${bad.address}” is not a valid email address`);
  if (to.length + cc.length + bcc.length > 100) throw err(400, 'At most 100 recipients');
  let html = M.sanitizeMail(String(b.html || ''));
  if (html.length > 20 * 1024 * 1024) throw err(400, 'The message is too large; use smaller pictures or send them as attachments');
  let subj = String(b.subject || '');
  if (wrap && b.template_id) { const w = inTemplate(a, b, html); html = w.html; subj = w.subject; }
  const files = req.files || [];
  let total = files.reduce((n, f) => n + f.size, 0);
  const attachments = files.map((f) => ({ filename: String(f.originalname || 'attachment').replace(/[\r\n"]/g, ' ').slice(0, 200), content: f.buffer, contentType: f.mimetype || 'application/octet-stream' }));
  const headers = { 'X-Mailer': `HemWeb CMS ${config.CMS_VERSION} Webmail` };
  // replying: thread headers; forwarding or a draft: the original's attachments that were kept
  if (b.reply_uid && b.reply_folder) {
    try {
      const p = await original(a, folderParam(b.reply_folder), parseInt(b.reply_uid, 10));
      if (p.messageId) { headers['In-Reply-To'] = p.messageId; headers.References = [].concat(p.references || [], p.messageId).slice(-20).join(' '); }
    } catch { /* the original is gone: send without thread headers */ }
  }
  if (b.source_uid && b.source_folder && b.source_attachments) {
    const keep = String(b.source_attachments).split(',').map((x) => parseInt(x, 10)).filter((x) => x >= 0);
    if (keep.length) {
      const p = await original(a, folderParam(b.source_folder), parseInt(b.source_uid, 10));
      for (const i of keep) { const x = (p.attachments || [])[i]; if (x) { total += x.content.length; attachments.push({ filename: x.filename || `attachment-${i + 1}`, content: x.content, contentType: x.contentType }); } }
    }
  }
  // pasted pictures go along inline (cid:)
  const pics = M.inlineImages(html);
  html = pics.html;
  for (const x of pics.attachments) { total += x.content.length; attachments.push(x); }
  if (total > MAX_TOTAL) throw err(400, 'The attachments are larger than 25 MB together');
  return {
    from: { name: a.from_name || '', address: a.email }, to, cc, bcc,
    subject: subj.replace(/[\r\n]+/g, ' ').slice(0, 500),
    html: html || undefined, text: html ? M.toText(html) : '',
    attachments, headers, date: new Date(),
  };
}

// a mailbox for a user, made by the CMS itself (the setup wizard on a HemWeb server connects the mailboxes it created)
function addAccount(ownerId, body) {
  const a = clean(body || {});
  const cols = [...FIELDS, 'imap_pass', 'smtp_pass'];
  const id = d().prepare(`INSERT INTO webmail_accounts (owner_id, shared_with, ${cols.join(', ')}) VALUES (?, '[]', ${cols.map(() => '?').join(', ')})`)
    .run(+ownerId, ...cols.map((k) => a[k] ?? '')).lastInsertRowid;
  const row = load(id);
  // watched like the others (not in the test runs, unless asked); otherwise from the next start
  if (process.env.HEMWEB_WEBMAIL_NO_WATCH !== '1' && (process.env.NODE_ENV !== 'test' || process.env.HEMWEB_WEBMAIL_WATCH === '1')) { try { imap.watch(row, onNew); } catch { /* from the next start */ } }
  return id;
}

// ---------- module ----------
module.exports = {
  id: 'webmail', name: 'Webmail', version: '1.9.0',
  description: 'Read and send email in the CMS: your mailboxes over IMAP and SMTP, with folders, search, attachments, drafts and new-mail notifications.',
  permissions: { 'webmail.use': 'Use webmail (own mailboxes and those shared with you)', 'webmail.manage': 'Set up and share mailboxes for other users' },
  admin: [{ id: 'webmail', label: 'Webmail', icon: 'inbox', perm: 'webmail.use', group: 'Mail', order: 59 }],
  migrations: [{
    id: 'webmail_001', version: '1.9.0', description: 'Webmail: mailboxes (IMAP/SMTP, passwords encrypted), sharing and recent addresses',
    up(d1) {
      d1.exec(`
        CREATE TABLE webmail_accounts (
          id INTEGER PRIMARY KEY, owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, email TEXT NOT NULL, from_name TEXT NOT NULL DEFAULT '',
          imap_host TEXT NOT NULL, imap_port INTEGER NOT NULL DEFAULT 993, imap_secure INTEGER NOT NULL DEFAULT 1, imap_user TEXT NOT NULL, imap_pass TEXT NOT NULL DEFAULT '',
          smtp_mode TEXT NOT NULL DEFAULT 'own', smtp_host TEXT NOT NULL DEFAULT '', smtp_port INTEGER NOT NULL DEFAULT 587, smtp_security TEXT NOT NULL DEFAULT 'starttls',
          smtp_user TEXT NOT NULL DEFAULT '', smtp_pass TEXT NOT NULL DEFAULT '', signature TEXT NOT NULL DEFAULT '',
          allow_self_signed INTEGER NOT NULL DEFAULT 0, notify INTEGER NOT NULL DEFAULT 1, save_sent INTEGER NOT NULL DEFAULT 1, shared_with TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE INDEX webmail_accounts_owner ON webmail_accounts(owner_id);
        CREATE TABLE webmail_contacts (
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, address TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
          used INTEGER NOT NULL DEFAULT 1, last_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(user_id, address));
      `);
    },
  }],
  addAccount,
  stats: () => { try { return { mailboxes: d().prepare('SELECT COUNT(*) n FROM webmail_accounts').get().n }; } catch { return { mailboxes: 0 }; } },

  setup({ api, io: socketIo, gate }) {
    io = socketIo;
    const use = rbac.requirePerm('webmail.use');
    const wrap = (fn) => async (req, res, next) => { try { await fn(req, res); } catch (e) { next(e); } };
    // first the missing mailboxes on this server's mail server, then the watchers (they sign in to them)
    const watch = process.env.NODE_ENV !== 'test' || process.env.HEMWEB_WEBMAIL_WATCH === '1';
    setTimeout(() => ensureAll().catch(() => {}).finally(() => { if (watch) watchAll(); }), watch ? 3000 : 500).unref();

    // ----- mailboxes -----
    api.get('/webmail/accounts', gate, use, (req, res) => {
      const all = d().prepare('SELECT * FROM webmail_accounts ORDER BY name').all();
      const manage = rbac.can(req.user, 'webmail.manage');
      const out = { accounts: all.filter((a) => canOpen(req.user, a)).map((a) => pub(a, req.user)), manage, defaults: defaults(), me: req.user.id };
      if (manage) {
        out.all = all.map((a) => pub(a, req.user));
        out.users = d().prepare('SELECT u.id, u.name, u.email, r.permissions FROM users u JOIN roles r ON r.id = u.role_id WHERE u.active = 1 ORDER BY u.name, u.email').all()
          .filter((u) => rbac.can({ permissions: (() => { try { return JSON.parse(u.permissions); } catch { return []; } })() }, 'webmail.use')).map((u) => ({ id: u.id, name: u.name || u.email, email: u.email }));
      }
      res.json(out);
    });
    const access = (req, list) => {
      if (!rbac.can(req.user, 'webmail.manage')) return [];
      const ok = new Set(d().prepare('SELECT id FROM users WHERE active = 1').all().map((u) => u.id));
      return [...new Set((Array.isArray(list) ? list : []).map(Number))].filter((id) => ok.has(id)).slice(0, 50);
    };
    api.post('/webmail/accounts', gate, use, wrap(async (req, res) => {
      const a = clean(req.body || {});
      if (!a.imap_pass) throw err(400, 'Enter the password of the mailbox');
      if (rbac.can(req.user, 'webmail.manage')) await onServer(a, imap.decrypt(a.imap_pass));
      let owner = req.user.id;
      if (req.body.owner_id && +req.body.owner_id !== req.user.id) {
        if (!rbac.can(req.user, 'webmail.manage')) throw err(403, 'You can only add mailboxes for yourself');
        owner = +req.body.owner_id;
        if (!d().prepare('SELECT 1 FROM users WHERE id = ?').get(owner)) throw err(400, 'That user does not exist');
      }
      const cols = [...FIELDS, 'imap_pass', 'smtp_pass'];
      const id = d().prepare(`INSERT INTO webmail_accounts (owner_id, shared_with, ${cols.join(', ')}) VALUES (?, ?, ${cols.map(() => '?').join(', ')})`)
        .run(owner, JSON.stringify(access(req, req.body.shared_with).filter((x) => x !== owner)), ...cols.map((k) => a[k] ?? '')).lastInsertRowid;
      security.audit('webmail_account_added', { userId: req.user.id, ip: req.ip, detail: a.email });
      const row = load(id);
      imap.watch(row, onNew);
      res.status(201).json({ account: pub(row, req.user) });
    }));
    api.put('/webmail/accounts/:acc(\\d+)', gate, use, wrap(async (req, res) => {
      const cur = load(req.params.acc);
      if (!canEdit(req.user, cur)) throw err(404, 'Mailbox not found');
      const a = clean(req.body || {}, cur);
      if (rbac.can(req.user, 'webmail.manage')) await onServer(a, imap.decrypt(a.imap_pass));
      const cols = [...FIELDS, 'imap_pass', 'smtp_pass'];
      d().prepare(`UPDATE webmail_accounts SET ${cols.map((k) => k + ' = ?').join(', ')}, updated_at = datetime('now') WHERE id = ?`).run(...cols.map((k) => a[k] ?? ''), cur.id);
      if (req.body.shared_with !== undefined && rbac.can(req.user, 'webmail.manage')) d().prepare('UPDATE webmail_accounts SET shared_with = ? WHERE id = ?').run(JSON.stringify(access(req, req.body.shared_with).filter((x) => x !== cur.owner_id)), cur.id);
      if (req.body.owner_id !== undefined && rbac.can(req.user, 'webmail.manage') && d().prepare('SELECT 1 FROM users WHERE id = ?').get(+req.body.owner_id)) d().prepare('UPDATE webmail_accounts SET owner_id = ? WHERE id = ?').run(+req.body.owner_id, cur.id);
      const row = load(cur.id);
      imap.drop(row.id); imap.watch(row, onNew); changed(row);
      security.audit('webmail_account_changed', { userId: req.user.id, ip: req.ip, detail: row.email });
      res.json({ account: pub(row, req.user) });
    }));
    api.delete('/webmail/accounts/:acc(\\d+)', gate, use, wrap(async (req, res) => {
      const cur = load(req.params.acc);
      if (!canEdit(req.user, cur)) throw err(404, 'Mailbox not found');
      imap.drop(cur.id);
      d().prepare('DELETE FROM webmail_accounts WHERE id = ?').run(cur.id);
      security.audit('webmail_account_removed', { userId: req.user.id, ip: req.ip, detail: cur.email });
      res.json({ ok: true });
    }));
    // check settings before saving (a stored password is used when none is given)
    api.post('/webmail/accounts/test', gate, use, wrap(async (req, res) => {
      const b = req.body || {};
      const cur = b.id ? load(b.id) : null;
      if (b.id && !canEdit(req.user, cur)) throw err(404, 'Mailbox not found');
      const t = security.throttle('webmail-test:' + req.user.id, 20, 10 * 60 * 1000);
      if (t.blocked) throw err(429, 'Many tries in a short time: wait a few minutes');
      t.hit();
      const a = clean(b, cur || {});
      if (!a.imap_pass) throw err(400, 'Enter the password of the mailbox');
      if (rbac.can(req.user, 'webmail.manage')) await onServer(a, imap.decrypt(a.imap_pass));
      const r = await imap.check(a);
      let smtp = null;
      if (b.check_smtp !== false) {
        try { await transporter(a).verify(); smtp = { ok: true }; } catch (e) { smtp = { ok: false, error: e.status ? e.message : imap.friendly(e) }; }
      }
      res.json({ ok: true, imap: r, smtp });
    }));

    // ----- unread counts and addresses -----
    api.get('/webmail/unread', gate, use, wrap(async (req, res) => {
      const list = d().prepare('SELECT * FROM webmail_accounts').all().filter((a) => canOpen(req.user, a));
      const out = {};
      await Promise.all(list.map(async (a) => { try { out[a.id] = await unreadOf(a); } catch { out[a.id] = null; } }));
      res.json({ accounts: out, total: Object.values(out).reduce((n, x) => n + (x || 0), 0) });
    }));
    api.get('/webmail/contacts', gate, use, (req, res) => {
      const q = String(req.query.q || '').trim().toLowerCase().slice(0, 100);
      const rows = q
        ? d().prepare("SELECT address, name FROM webmail_contacts WHERE user_id = ? AND (address LIKE ? ESCAPE '\\' OR lower(name) LIKE ? ESCAPE '\\') ORDER BY used DESC, last_at DESC LIMIT 10").all(req.user.id, '%' + q.replace(/[\\%_]/g, '\\$&') + '%', '%' + q.replace(/[\\%_]/g, '\\$&') + '%')
        : d().prepare('SELECT address, name FROM webmail_contacts WHERE user_id = ? ORDER BY used DESC, last_at DESC LIMIT 10').all(req.user.id);
      res.json({ contacts: rows });
    });

    // ----- folders -----
    const R = '/webmail/:acc(\\d+)';
    api.get(R + '/folders', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      res.json({ folders: await imap.run(a, null, (c) => folders(c)) });
    }));
    api.post(R + '/folders', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const name = String(req.body.name || '').trim();
      if (!name || name.length > 100 || /[\r\n\0*%"\\]/.test(name)) throw err(400, 'Give the folder a name without special characters');
      const parent = req.body.parent ? folderParam(req.body.parent) : null;
      const r = await imap.run(a, null, (c) => c.mailboxCreate(parent ? [parent, name] : name));
      changed(a); res.status(201).json({ path: r.path });
    }));
    api.put(R + '/folders', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const from = folderParam(req.body.path), name = String(req.body.name || '').trim();
      if (from.toUpperCase() === 'INBOX') throw err(400, 'The inbox cannot be renamed');
      if (!name || name.length > 100 || /[\r\n\0*%"\\]/.test(name)) throw err(400, 'Give the folder a name without special characters');
      const r = await imap.run(a, null, async (c) => {
        const f = (await folders(c, { status: false })).find((x) => x.path === from);
        if (!f) throw err(404, 'This folder does not exist');
        return c.mailboxRename(from, f.parent ? f.parent + f.delimiter + name : name);
      });
      changed(a); res.json({ path: r.newPath });
    }));
    api.delete(R + '/folders', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const path = folderParam(req.query.path);
      await imap.run(a, null, async (c) => {
        const f = (await folders(c, { status: false })).find((x) => x.path === path);
        if (!f) throw err(404, 'This folder does not exist');
        if (f.role) throw err(400, 'This folder is used by the mail server (inbox, sent, drafts, trash…) and cannot be deleted');
        await c.mailboxDelete(path);
      });
      security.audit('webmail_folder_deleted', { userId: req.user.id, ip: req.ip, detail: a.email + ' ' + path });
      changed(a); res.json({ ok: true });
    }));

    // ----- the list -----
    api.get(R + '/messages', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const folder = folderParam(req.query.folder), page = Math.max(1, Math.min(10000, parseInt(req.query.page, 10) || 1));
      const q = String(req.query.q || '').trim().slice(0, 200), filter = String(req.query.filter || '');
      const out = await imap.run(a, folder, async (c) => {
        let query = { all: true };
        if (q) query = { or: [{ subject: q }, { from: q }, { to: q }, { body: q }] };
        if (filter === 'unseen') query = { ...(q ? query : {}), seen: false };
        if (filter === 'flagged') query = { ...(q ? query : {}), flagged: true };
        const all = ((await c.search(query, { uid: true })) || []).sort((x, y) => y - x);
        const slice = all.slice((page - 1) * PAGE, page * PAGE);
        const list = [];
        if (slice.length) {
          for await (const m of c.fetch(slice.join(','), { uid: true, flags: true, size: true, internalDate: true, headers: ['from', 'to', 'subject', 'date', 'content-type'] }, { uid: true })) list.push(await M.summary(m));
        }
        list.sort((x, y) => y.uid - x.uid);
        return { total: all.length, page, pages: Math.max(1, Math.ceil(all.length / PAGE)), messages: list, unseen: c.mailbox && c.mailbox.unseen };
      }, { readOnly: true });
      res.json({ folder, ...out });
    }));

    // ----- one message -----
    api.get(R + '/messages/:uid(\\d+)', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const folder = folderParam(req.query.folder), uid = +req.params.uid;
      const p = await original(a, folder, uid);
      if (req.query.peek !== '1' && !p.flags.has('\\Seen')) {
        await imap.run(a, folder, (c) => c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }));
        p.flags.add('\\Seen'); unreadCache.delete(a.id); emit(a, 'webmail:changed', { folder, uid, seen: true });
      }
      const m = M.view(p, { uid, folder, flags: p.flags });
      m.remote_images = M.bodyPage(p).remote;
      if (req.query.edit === '1') m.html = M.editable(p);
      if (m.from) remember(req.user.id, [m.from]);
      res.json({ message: m });
    }));
    // the readable body: a page of its own with a strict policy, framed in a sandbox by the admin
    api.get(R + '/messages/:uid(\\d+)/body', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const p = await original(a, folderParam(req.query.folder), +req.params.uid);
      const images = req.query.images === '1';
      res.set({ 'Content-Security-Policy': M.bodyCsp(images), 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Cross-Origin-Resource-Policy': 'same-origin' });
      res.type('html').send(M.bodyPage(p, { images }).html);
    }));
    const download = (res, name, type, buf) => {
      const n = String(name || 'download').replace(/[\r\n"\\/]/g, '_').slice(0, 200);
      res.set({ 'Content-Disposition': `attachment; filename="${n.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(n)}`, 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      res.type(type).send(buf);
    };
    api.get(R + '/messages/:uid(\\d+)/attachments/:i(\\d+)', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const p = await original(a, folderParam(req.query.folder), +req.params.uid);
      const x = (p.attachments || [])[+req.params.i];
      if (!x) throw err(404, 'Attachment not found');
      // always a download, never shown inside the CMS (no content from mail runs on this site)
      download(res, x.filename || `attachment-${+req.params.i + 1}`, 'application/octet-stream', x.content);
    }));
    api.get(R + '/messages/:uid(\\d+)/source', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const p = await original(a, folderParam(req.query.folder), +req.params.uid);
      download(res, (String(p.subject || 'message').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'message') + '.eml', 'message/rfc822', p.source);
    }));

    // ----- flags, move, delete -----
    api.put(R + '/flags', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const folder = folderParam(req.body.folder), uids = uidList(req.body.uids).join(',');
      await imap.run(a, folder, async (c) => {
        for (const [k, flag] of [['seen', '\\Seen'], ['flagged', '\\Flagged']]) {
          if (req.body[k] === true) await c.messageFlagsAdd(uids, [flag], { uid: true });
          if (req.body[k] === false) await c.messageFlagsRemove(uids, [flag], { uid: true });
        }
      });
      changed(a, { folder }); res.json({ ok: true });
    }));
    api.post(R + '/read-all', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const folder = folderParam(req.body.folder);
      await imap.run(a, folder, async (c) => { if (c.mailbox.exists) await c.messageFlagsAdd('1:*', ['\\Seen']); });
      changed(a, { folder }); res.json({ ok: true });
    }));
    api.post(R + '/move', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const folder = folderParam(req.body.folder), to = folderParam(req.body.to), uids = uidList(req.body.uids).join(',');
      if (to !== folder) await imap.run(a, folder, (c) => c.messageMove(uids, to, { uid: true }));
      changed(a, { folder, to }); res.json({ ok: true });
    }));
    // delete: to the trash; for good when already in the trash or junk, when there is no trash, or when asked
    api.post(R + '/delete', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const folder = folderParam(req.body.folder), list = uidList(req.body.uids), uids = list.join(',');
      const info = await imap.run(a, null, async (c) => { const f = await folders(c, { status: false }); return { trash: (f.find((x) => x.role === 'trash') || {}).path || null, role: (f.find((x) => x.path === folder) || {}).role || '' }; });
      const forGood = req.body.permanent === true || !info.trash || info.trash === folder || info.role === 'junk';
      await imap.run(a, folder, (c) => (forGood ? c.messageDelete(uids, { uid: true }) : c.messageMove(uids, info.trash, { uid: true })));
      if (forGood) security.audit('webmail_deleted', { userId: req.user.id, ip: req.ip, detail: `${a.email} ${folder} ${list.length}` });
      changed(a, { folder }); res.json({ ok: true, permanent: forGood, trash: info.trash });
    }));
    api.post(R + '/empty', gate, use, wrap(async (req, res) => {
      const a = mine(req);
      const folder = folderParam(req.body.folder);
      const role = await imap.run(a, null, async (c) => ((await folders(c, { status: false })).find((x) => x.path === folder) || {}).role);
      if (role !== 'trash' && role !== 'junk') throw err(400, 'Only the trash and the junk folder can be emptied');
      await imap.run(a, folder, async (c) => { if (c.mailbox.exists) await c.messageDelete('1:*'); });
      security.audit('webmail_emptied', { userId: req.user.id, ip: req.ip, detail: a.email + ' ' + folder });
      changed(a, { folder }); res.json({ ok: true });
    }));

    // ----- writing: send and drafts (multipart: fields + files) -----
    const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 20, fieldSize: 24 * 1024 * 1024 } });   // the text with pasted pictures
    const files = (req, res, next) => upload.array('files', 20)(req, res, (e) => (e ? next(err(400, e.code === 'LIMIT_FILE_SIZE' ? 'An attachment is larger than 20 MB' : e.code === 'LIMIT_FILE_COUNT' ? 'At most 20 attachments' : 'The attachments could not be read')) : next()));
    const dropDraft = async (a, b) => {
      if (!b.draft_uid) return;
      try { await imap.run(a, null, async (c) => { const df = await folderFor(c, 'drafts'); if (!df) return; const lock = await c.getMailboxLock(df); try { await c.messageDelete(String(parseInt(b.draft_uid, 10)), { uid: true }); } finally { lock.release(); } }); } catch { /* already gone */ }
    };
    api.post(R + '/send', gate, use, files, wrap(async (req, res) => {
      const a = mine(req);
      const t = security.throttle('webmail-send:' + req.user.id, 100, 60 * 60 * 1000);
      if (t.blocked) throw err(429, 'You sent a lot of email in the last hour. Wait a moment and try again.');
      const msg = await compose(a, req, { wrap: true });
      if (!msg.to.length && !msg.cc.length && !msg.bcc.length) throw err(400, 'Add at least one recipient');
      if (!msg.subject && !msg.text && !msg.attachments.length) throw err(400, 'The message is empty');
      const tr = transporter(a);
      const raw = await M.build({ ...msg, bcc: [] });
      try {
        await tr.sendMail({ envelope: { from: a.email, to: [...msg.to, ...msg.cc, ...msg.bcc].map((x) => x.address) }, raw });
      } catch (e) { throw err(502, 'The mail server did not send the message: ' + imap.friendly(e)); } finally { if (tr.close && a.smtp_mode !== 'site') tr.close(); }
      t.hit();
      let sent = null;
      if (a.save_sent) {
        try { sent = await imap.run(a, null, async (c) => { const f = await folderFor(c, 'sent', true); if (f) await c.append(f, await M.build(msg, { keepBcc: true }), ['\\Seen']); return f; }); } catch { /* sent, without a copy */ }
      }
      if (req.body.reply_uid && req.body.reply_folder && req.body.mode !== 'forward') {
        try { await imap.run(a, folderParam(req.body.reply_folder), (c) => c.messageFlagsAdd(String(parseInt(req.body.reply_uid, 10)), ['\\Answered'], { uid: true })); } catch { /* the original is gone */ }
      }
      await dropDraft(a, req.body);
      remember(req.user.id, [...msg.to, ...msg.cc, ...msg.bcc]);
      security.audit('webmail_sent', { userId: req.user.id, ip: req.ip, detail: `${a.email} → ${msg.to.length + msg.cc.length + msg.bcc.length}` });
      changed(a, { folder: sent || '' });
      res.json({ ok: true, saved_to: sent });
    }));
    // mail templates to write with (not the newsletter campaigns)
    api.get('/webmail/templates', gate, use, (_req, res) => {
      const rows = db.get().prepare("SELECT id, key, name, subject, description, design FROM mail_templates WHERE enabled = 1 AND key NOT LIKE 'campaign\\_%' ESCAPE '\\' ORDER BY system, name").all();
      res.json({ templates: rows.map((t) => ({ id: t.id, key: t.key, name: t.name, subject: t.subject, description: t.description, has_message: String(t.design).includes('{{message}}') })) });
    });
    api.post(R + '/template-preview', gate, use, files, wrap(async (req, res) => {
      const a = mine(req);
      const html = M.sanitizeMail(String((req.body || {}).html || ''));
      res.json(inTemplate(a, req.body || {}, html));
    }));
    api.post(R + '/drafts', gate, use, files, wrap(async (req, res) => {
      const a = mine(req);
      const msg = await compose(a, req);
      const raw = await M.build(msg, { keepBcc: true });
      const r = await imap.run(a, null, async (c) => {
        const f = await folderFor(c, 'drafts', true);
        if (!f) throw err(409, 'The mail server has no Drafts folder');
        const added = await c.append(f, raw, ['\\Draft', '\\Seen']);
        return { folder: f, uid: added && added.uid };
      });
      await dropDraft(a, req.body);
      changed(a, { folder: r.folder });
      res.json({ ok: true, ...r });
    }));
  },
  stop() { imap.stopAll(); },
  // for tests and the in-CMS tests
  _internals: { roleOf, clean, defaults, folders, usersOf },
};
