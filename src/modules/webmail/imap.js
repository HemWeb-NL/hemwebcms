'use strict';
// IMAP connections for webmail (imapflow): one connection per mailbox, used one command at a time, closed after
// a few idle minutes; and a watcher per mailbox (IDLE on the inbox) for the "new mail" signal.
const crypto = require('crypto');
const security = require('../../core/security');

// expose: the message is meant for the user, also on a 5xx in production ("the mail server did not accept the password")
const err = (status, message) => Object.assign(new Error(message), { status, expose: true });
const IDLE_CLOSE = 5 * 60 * 1000;
const pools = new Map();    // account id -> { client, connecting, queue, timer, key }
const watchers = new Map(); // account id -> { client, key, retry }

const decrypt = (v) => { if (!v) return ''; try { return security.decrypt(v); } catch { return ''; } };
const local = (host) => /^(127\.|localhost$|::1$)/i.test(String(host || ''));
// what identifies a connection: when any of it changes, the old connection goes
const keyOf = (a) => crypto.createHash('sha1').update(JSON.stringify([a.imap_host, a.imap_port, a.imap_secure, a.imap_user, a.imap_pass, a.allow_self_signed])).digest('hex');

function newClient(a, extra = {}) {
  const { ImapFlow } = require('imapflow');
  const c = new ImapFlow({
    host: a.imap_host, port: +a.imap_port || 993, secure: !!a.imap_secure,
    auth: { user: a.imap_user, pass: decrypt(a.imap_pass) },
    logger: false, emitLogs: false,
    tls: { rejectUnauthorized: !(a.allow_self_signed || local(a.imap_host) || process.env.HEMWEB_IMAP_ALLOW_SELF_SIGNED), minVersion: 'TLSv1.2' },
    // a plain connection only to this machine; elsewhere STARTTLS is required when the port is not TLS
    doSTARTTLS: a.imap_secure ? undefined : (local(a.imap_host) ? undefined : true),
    connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 5 * 60 * 1000,
    disableAutoIdle: true, ...extra,
  });
  c.on('error', () => {}); // a dropped connection is noticed at the next command
  return c;
}

function friendly(e) {
  const t = String((e && (e.responseText || e.message)) || '');
  if (e && e.authenticationFailed) return 'The mail server did not accept the user name or password';
  if (/ENOTFOUND|EAI_AGAIN/.test(e && e.code || t)) return 'The mail server could not be found: check the server name';
  if (/ECONNREFUSED/.test(e && e.code || t)) return 'The mail server refused the connection: check the server name and port';
  if (/ETIMEDOUT|timeout/i.test(e && e.code || t)) return 'The mail server did not answer in time: check the server name and port';
  if (/certificate|self.signed|CERT_/i.test(t + (e && e.code || ''))) return 'The mail server’s security certificate is not trusted';
  return t || 'Unknown error';
}

async function connection(p, a) {
  if (p.client && p.client.usable && p.key === keyOf(a)) return p.client;
  if (p.client) { const old = p.client; p.client = null; old.logout().catch(() => old.close()); }
  if (p.connecting) return p.connecting;
  p.connecting = (async () => {
    const c = newClient(a);
    c.on('close', () => { if (p.client === c) p.client = null; });
    try { await c.connect(); } catch (e) { c.close(); throw err(502, 'Could not sign in to the mail server: ' + friendly(e)); }
    p.client = c; p.key = keyOf(a);
    return c;
  })().finally(() => { p.connecting = null; });
  return p.connecting;
}

// run fn(client) for this mailbox, with `folder` selected (null: no folder), one command at a time.
// One retry when the connection had dropped.
function run(a, folder, fn, { readOnly = false } = {}) {
  let p = pools.get(a.id);
  if (!p) { p = { client: null, connecting: null, queue: Promise.resolve(), timer: null, key: null }; pools.set(a.id, p); }
  clearTimeout(p.timer);
  const job = p.queue.then(async () => {
    for (let attempt = 0; ; attempt++) {
      const c = await connection(p, a);
      try {
        if (!folder) return await fn(c);
        const lock = await c.getMailboxLock(folder, { readOnly });
        try { return await fn(c, c.mailbox); } finally { lock.release(); }
      } catch (e) {
        if (attempt === 0 && !c.usable) { p.client = null; continue; }
        if (e.status) throw e;
        const t = String(e.responseText || e.message || '');
        if (/NONEXISTENT|doesn.t exist|does not exist|Unknown Mailbox|not exist/i.test(t)) throw err(404, 'This folder does not exist');
        throw err(502, 'The mail server answered: ' + friendly(e));
      }
    }
  });
  p.queue = job.catch(() => {}).then(() => {
    clearTimeout(p.timer);
    p.timer = setTimeout(() => { const c = p.client; p.client = null; if (c) c.logout().catch(() => c.close()); }, IDLE_CLOSE);
    p.timer.unref();
  });
  return job;
}

// a one-off connection to check settings (not pooled)
async function check(a) {
  const c = newClient(a);
  try {
    await c.connect();
    const list = await c.list();
    const inbox = await c.status('INBOX', { messages: true, unseen: true }).catch(() => ({}));
    return { folders: list.length, messages: inbox.messages ?? null, unseen: inbox.unseen ?? null, capabilities: [...(c.capabilities ? c.capabilities.keys() : [])].slice(0, 40) };
  } catch (e) { throw err(502, friendly(e)); } finally { c.logout().catch(() => c.close()); }
}

function drop(id) {
  const p = pools.get(id);
  if (p) { clearTimeout(p.timer); const c = p.client; pools.delete(id); if (c) c.logout().catch(() => c.close()); }
  unwatch(id);
}

// ---------- watching the inbox (IDLE) ----------
// onNew(account, count, latest) is called when new messages arrive
function watch(a, onNew) {
  const w = watchers.get(a.id);
  if (w && w.key === keyOf(a)) return;
  unwatch(a.id);
  const me = { client: null, key: keyOf(a), retry: null, stopped: false };
  watchers.set(a.id, me);
  const again = (ms) => { if (!me.stopped) { me.retry = setTimeout(() => { if (watchers.get(a.id) === me) { watchers.delete(a.id); watch(a, onNew); } }, ms); me.retry.unref(); } };
  (async () => {
    const c = newClient(a, { disableAutoIdle: false, socketTimeout: 30 * 60 * 1000 });
    me.client = c;
    c.on('close', () => again(60 * 1000));
    c.on('exists', async (d) => {
      if (!(d.count > d.prevCount)) return;
      let latest = null;
      try {
        const m = await c.fetchOne('*', { uid: true, envelope: false, headers: ['from', 'subject'] });
        if (m && m.headers) {
          const { simpleParser } = require('mailparser');
          const p = await simpleParser(m.headers, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
          latest = { uid: m.uid, from: (p.from && p.from.value && p.from.value[0]) || null, subject: p.subject || '' };
        }
      } catch { /* the signal is enough */ }
      try { onNew(a, d.count - d.prevCount, latest); } catch { /* never break the watcher */ }
    });
    try { await c.connect(); await c.mailboxOpen('INBOX', { readOnly: true }); await c.idle().catch(() => {}); }
    catch { c.close(); }
  })();
}
function unwatch(id) {
  const w = watchers.get(id);
  if (!w) return;
  w.stopped = true; clearTimeout(w.retry); watchers.delete(id);
  if (w.client) w.client.logout().catch(() => w.client.close());
}
function stopAll() { for (const id of [...pools.keys()]) drop(id); for (const id of [...watchers.keys()]) unwatch(id); }

module.exports = { run, check, drop, watch, unwatch, stopAll, keyOf, friendly, decrypt, local, watching: (id) => watchers.has(id) };
