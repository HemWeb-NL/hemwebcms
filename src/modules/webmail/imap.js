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
const keyOf = (a) => crypto.createHash('sha256').update(JSON.stringify([a.imap_host, a.imap_port, a.imap_secure, a.imap_user, a.imap_pass, a.allow_self_signed])).digest('hex');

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

// ---------- why a connection fails ----------
// imapflow only says "Unexpected close" when the server hangs up, so after a failed sign-in webmail goes through the
// connection again step by step: the name, the connection, encryption, the server's greeting, STARTTLS and the sign-in,
// and says where it stops and what that usually means. The password is never shown or logged. When the server has
// already refused the password, the sign-in is not tried again (that would count as another failed attempt).
const where = (a) => `${a.imap_host}:${+a.imap_port || 993}, ${a.imap_secure ? 'TLS' : (local(a.imap_host) ? 'without encryption' : 'STARTTLS')}${a.imap_user ? `, as ${a.imap_user}` : ''}`;
const quote = (v) => '"' + String(v).replace(/[\\"]/g, (m) => '\\' + m) + '"';
function diagnose(a, { tryLogin = true, timeout = 8000 } = {}) {
  const net = require('net'), tls = require('tls'), dns = require('dns');
  const host = String(a.imap_host || ''), port = +a.imap_port || 993;
  const steps = [];
  const step = (ok, text) => { steps.push((ok ? '✓ ' : '✗ ') + text); return ok; };
  const tlsOpts = { servername: net.isIP(host) ? undefined : host, rejectUnauthorized: !(a.allow_self_signed || local(host) || process.env.HEMWEB_IMAP_ALLOW_SELF_SIGNED), minVersion: 'TLSv1.2' };
  let sock = null, buf = '', closed = false;
  const read = (until, ms = timeout) => new Promise((resolve) => {
    const done = (v) => { clearTimeout(t); sock.off('data', on); sock.off('close', onClose); resolve(v); };
    const on = (d) => { buf += d.toString('latin1'); const m = until(buf); if (m) { const r = buf; buf = ''; done({ text: r }); } };
    const onClose = () => { closed = true; done({ closed: true, text: buf }); };
    const t = setTimeout(() => done({ timeout: true, text: buf }), ms);
    sock.on('data', on); sock.once('close', onClose); if (closed) onClose(); else if (buf) on(Buffer.alloc(0));
  });
  const line = (t) => String(t || '').split(/\r?\n/).find(Boolean) || '';
  const short = (t) => line(t).replace(/[^\x20-\x7e]/g, '?').slice(0, 120);
  const tagged = (tag) => (b) => new RegExp('(^|\\n)' + tag + ' (OK|NO|BAD)', 'i').test(b);
  const conclude = (text) => ({ ok: false, conclusion: text, steps });
  return (async () => {
    // 1. the name
    if (!net.isIP(host) && !local(host)) {
      try { const r = await dns.promises.lookup(host); step(true, `${host} is ${r.address}`); }
      catch { step(false, `${host} cannot be found`); return conclude(`The server name ${host} cannot be found: check it for typos.`); }
    }
    // 2. the connection (and TLS on a TLS port)
    try {
      sock = await new Promise((resolve, reject) => {
        const s = a.imap_secure ? tls.connect({ host, port, ...tlsOpts }) : net.connect({ host, port });
        const t = setTimeout(() => { s.destroy(); reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); }, timeout);
        s.once(a.imap_secure ? 'secureConnect' : 'connect', () => { clearTimeout(t); resolve(s); });
        s.once('error', (e) => { clearTimeout(t); reject(e); });
      });
    } catch (e) {
      const c = e.code || '';
      if (c === 'ECONNREFUSED') { step(false, `nothing answers on port ${port}`); return conclude(`Nothing answers on ${host}:${port}. Is the mail server running, and is IMAP switched on for port ${port}?`); }
      if (c === 'ETIMEDOUT') { step(false, `no answer from ${host}:${port}`); return conclude(`${host}:${port} does not answer: a firewall blocks the port, or the address is wrong.`); }
      if (/wrong version number|WRONG_VERSION|packet length|unknown protocol/i.test(e.message)) { step(false, 'the encrypted (TLS) connection failed: the port does not speak TLS'); return conclude(`Port ${port} does not use TLS. Switch "TLS" off for this port, or use the TLS port (usually 993).`); }
      if (/CERT|certificate|self.signed|altname/i.test(c + e.message)) { step(false, `the security certificate was refused (${short(e.message)})`); return conclude(`The mail server's certificate is not trusted for ${host}: use the name on the certificate (such as mail.your-domain), or allow self-signed certificates for this mailbox.`); }
      step(false, `connecting failed (${short(e.code || e.message)})`);
      return conclude(`Could not connect to ${host}:${port} (${short(e.code || e.message)}).`);
    }
    sock.on('error', () => {});
    step(true, a.imap_secure ? `connected with TLS (${sock.getProtocol ? sock.getProtocol() : 'TLS'})` : 'connected');
    try {
      // 3. the greeting
      const g = await read((b) => /\r?\n/.test(b), 6000);
      if (g.closed) { step(false, 'the server hung up straight away, without a greeting'); return conclude(`The mail server hangs up as soon as webmail connects, before saying anything. On hMailServer: the IP range for ${local(host) ? '127.0.0.1 (localhost)' : 'this address'} does not allow IMAP, the address is auto-banned, or the maximum number of IMAP connections is reached (Settings → Advanced → IP Ranges / Auto-ban / Performance).`); }
      if (g.timeout) {
        step(false, 'the server said nothing');
        return conclude(a.imap_secure ? `The mail server does not greet on ${host}:${port}.` : `Port ${port} says nothing without encryption: it probably expects TLS. Switch "TLS" on, or use port 143.`);
      }
      const hello = short(g.text);
      if (/^\* BYE/i.test(hello)) { step(false, `the server refused: "${hello}"`); return conclude(`The mail server refuses the connection: "${hello}".`); }
      if (!/^\* (OK|PREAUTH)/i.test(hello)) { step(false, `unexpected greeting: "${hello}"`); return conclude(`This is not an IMAP server (${host}:${port} answered "${hello}"). Check the port: IMAP is usually 143 or 993.`); }
      step(true, `greeting: "${hello}"`);
      // 4. what it offers, and STARTTLS (imapflow upgrades when it is offered)
      sock.write('h1 CAPABILITY\r\n');
      const cap = await read(tagged('h1'));
      if (cap.closed) { step(false, 'the server hung up after CAPABILITY'); return conclude('The mail server hangs up right after the greeting.'); }
      const caps = (/\* CAPABILITY ([^\r\n]*)/i.exec(cap.text) || [])[1] || '';
      if (!a.imap_secure && /\bSTARTTLS\b/i.test(caps)) {
        sock.write('h2 STARTTLS\r\n');
        const st = await read(tagged('h2'));
        if (!/h2 OK/i.test(st.text || '')) { step(false, `STARTTLS was refused (${short((st.text || '').split(/\r?\n/).find((l) => /^h2 /i.test(l)) || 'connection closed')})`); return conclude('The mail server offers STARTTLS but then refuses it: check the SSL certificate of the IMAP port in the mail server.'); }
        try {
          sock = await new Promise((resolve, reject) => {
            const s = tls.connect({ socket: sock, ...tlsOpts });
            const t = setTimeout(() => { s.destroy(); reject(new Error('timeout')); }, timeout);
            s.once('secureConnect', () => { clearTimeout(t); resolve(s); }); s.once('error', (e) => { clearTimeout(t); reject(e); });
          });
          sock.on('error', () => {}); closed = false; buf = '';
          step(true, `STARTTLS (${sock.getProtocol ? sock.getProtocol() : 'TLS'})`);
        } catch (e) { step(false, `STARTTLS failed (${short(e.message)})`); return conclude(`Encrypting the connection (STARTTLS) failed: ${short(e.message)}. Check the SSL certificate and TLS versions of the IMAP port in the mail server.`); }
      } else step(true, caps ? 'capabilities read' : 'capabilities: none listed');
      // 5. the sign-in
      if (!tryLogin) return { ok: false, conclusion: null, steps };
      if (!a.imap_user) { step(false, 'no user name set'); return conclude('This mailbox has no user name set.'); }
      sock.write(`h3 LOGIN ${quote(a.imap_user)} ${quote(decrypt(a.imap_pass))}\r\n`);
      const lg = await read(tagged('h3'));
      const ans = short((lg.text || '').split(/\r?\n/).find((l) => /^h3 /i.test(l)) || '');
      if (lg.closed) { step(false, 'the server hung up after the sign-in'); return conclude('The mail server hangs up when webmail signs in. On hMailServer this happens when the account is disabled, or when the address is auto-banned after earlier failed attempts.'); }
      if (/h3 OK/i.test(ans)) { step(true, 'signed in'); sock.write('h4 LOGOUT\r\n'); return { ok: true, conclusion: 'Step by step everything works now: try again.', steps }; }
      step(false, `the sign-in was refused (${ans.replace(/^h3 /i, '')})`);
      return conclude(`The mail server does not accept the user name or password for ${a.imap_user}: the password saved in webmail is not the mailbox's password.`);
    } finally { try { sock.destroy(); } catch { /* gone */ } }
  })().catch((e) => conclude(`Checking the connection failed: ${short(e.message)}`));
}
// the error webmail shows: where it connected to, the cause, and the steps (also in the server log)
async function failure(a, e) {
  if (e && e.authenticationFailed) return err(502, `Could not sign in to the mail server (${where(a)}): the mail server does not accept the user name or password.`);
  const d = await diagnose(a);
  const cause = d.conclusion || friendly(e);
  console.warn(`[webmail] sign-in to ${where(a)} failed: ${friendly(e)} | ${d.steps.join(' | ')}`);
  return Object.assign(err(502, `Could not sign in to the mail server (${where(a)}): ${cause}`), { steps: d.steps });
}

async function connection(p, a) {
  if (p.client && p.client.usable && p.key === keyOf(a)) return p.client;
  if (p.client) { const old = p.client; p.client = null; old.logout().catch(() => old.close()); }
  if (p.connecting) return p.connecting;
  p.connecting = (async () => {
    const c = newClient(a);
    c.on('close', () => { if (p.client === c) p.client = null; });
    try { await c.connect(); } catch (e) { c.close(); throw await failure(a, e); }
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
  } catch (e) { throw e.authenticationFailed || !c.usable ? await failure(a, e) : err(502, friendly(e)); } finally { c.logout().catch(() => c.close()); }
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

module.exports = { run, check, drop, watch, unwatch, stopAll, keyOf, friendly, diagnose, decrypt, local, watching: (id) => watchers.has(id) };
