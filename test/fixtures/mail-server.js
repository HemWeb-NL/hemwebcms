'use strict';
// A small in-memory mail server for the webmail tests (and HemWeb's local server simulation): IMAP4rev1 (with IDLE, MOVE, UIDPLUS, SPECIAL-USE) and SMTP
// (AUTH PLAIN/LOGIN). Mail sent over SMTP to a known user lands in that user's INBOX, so a test can follow a message
// from sending to reading. Plain connections only (no TLS): use it on 127.0.0.1.
//
//   const srv = await mailServer({ users: { 'jan@bakkerij.test': 'geheim' } });
//   srv.imapPort, srv.smtpPort, srv.deliver('jan@bakkerij.test', rawMessage), srv.box('jan@bakkerij.test', 'INBOX'), srv.close()
const net = require('net');

const SPECIAL = { Sent: '\\Sent', Drafts: '\\Drafts', Trash: '\\Trash', Junk: '\\Junk', Archive: '\\Archive' };
const CAPS = 'IMAP4rev1 IDLE MOVE UIDPLUS SPECIAL-USE UNSELECT';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const imapDate = (d) => `${pad(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} +0000`;
const quote = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

function mailServer({ users = {}, folders = ['Sent', 'Drafts', 'Trash', 'Junk', 'Archive'] } = {}) {
  const store = {};       // user -> { mailboxes: { name: { uidValidity, uidNext, messages: [{ uid, flags:Set, raw:Buffer, date }] } } }
  const sessions = new Set();
  const log = [];
  for (const u of Object.keys(users)) {
    store[u] = { mailboxes: {} };
    for (const n of ['INBOX', ...folders]) store[u].mailboxes[n] = { uidValidity: 1, uidNext: 1, messages: [] };
  }
  // a message left a mailbox: every other connection with it open hears about it (as on a real server)
  const expunged = (u, b, seq, except) => { for (const s of sessions) if (s !== except && s.user === u && s.selected === b) s.send(`* ${seq} EXPUNGE\r\n`); };
  const box = (u, name) => { const s = store[u]; if (!s) return null; const k = Object.keys(s.mailboxes).find((x) => x === name || (x.toUpperCase() === 'INBOX' && String(name).toUpperCase() === 'INBOX')); return k ? s.mailboxes[k] : null; };
  function add(u, name, raw, flags = [], date = new Date()) {
    const b = box(u, name);
    if (!b) return null;
    const m = { uid: b.uidNext++, flags: new Set(flags), raw: Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw).replace(/\r?\n/g, '\r\n')), date };
    b.messages.push(m);
    // tell the connections that have this mailbox open
    for (const s of sessions) if (s.user === u && s.selected === b) s.send(`* ${b.messages.length} EXISTS\r\n`);
    return m;
  }

  // ---------- IMAP ----------
  function header(raw) { const i = raw.indexOf('\r\n\r\n'); return i < 0 ? raw.toString('utf8') + '\r\n' : raw.slice(0, i + 2).toString('utf8'); }
  function fields(raw, names, not) {
    const lines = header(raw).split('\r\n'), out = [];
    let keep = false;
    for (const l of lines) {
      if (!l) continue;
      if (/^[ \t]/.test(l)) { if (keep) out.push(l); continue; }
      const n = l.split(':')[0].trim().toUpperCase();
      keep = not ? !names.includes(n) : names.includes(n);
      if (keep) out.push(l);
    }
    return Buffer.from(out.join('\r\n') + (out.length ? '\r\n' : '') + '\r\n');
  }
  const headerValue = (raw, name) => { const f = fields(raw, [name.toUpperCase()]).toString('utf8'); return f.replace(/^[^:]*:/, '').replace(/\r\n[ \t]+/g, ' ').trim(); };
  const bodyText = (raw) => { const i = raw.indexOf('\r\n\r\n'); return i < 0 ? '' : raw.slice(i + 4).toString('utf8'); };

  // tokens: atoms, strings, literals (Buffer), lists; BODY[...] sections stay one atom
  function tokenize(parts) {
    const toks = [];
    const stack = [toks];
    for (const part of parts) {
      if (Buffer.isBuffer(part)) { stack[stack.length - 1].push(part); continue; }
      let i = 0; const s = part;
      while (i < s.length) {
        const ch = s[i];
        if (ch === ' ') { i++; continue; }
        if (ch === '(') { const l = []; stack[stack.length - 1].push(l); stack.push(l); i++; continue; }
        if (ch === ')') { stack.pop(); i++; continue; }
        if (ch === '"') {
          let j = i + 1, v = '';
          while (j < s.length && s[j] !== '"') { if (s[j] === '\\') j++; v += s[j]; j++; }
          stack[stack.length - 1].push({ str: v }); i = j + 1; continue;
        }
        let j = i, depth = 0;
        while (j < s.length) {
          if (s[j] === '[') depth++;
          else if (s[j] === ']') depth--;
          else if (depth === 0 && (s[j] === ' ' || s[j] === ')' || s[j] === '(')) break;
          j++;
        }
        stack[stack.length - 1].push(s.slice(i, j)); i = j;
      }
    }
    return toks;
  }
  const val = (t) => (t == null ? '' : Buffer.isBuffer(t) ? t.toString('utf8') : typeof t === 'object' && !Array.isArray(t) ? t.str : String(t));
  function seqSet(spec, list, byUid) {
    const max = byUid ? (list.length ? list[list.length - 1].uid : 0) : list.length;
    const want = new Set();
    for (const part of String(spec).split(',')) {
      const [a, b] = part.split(':');
      const n = (x) => (x === '*' ? max : parseInt(x, 10));
      let lo = n(a), hi = b === undefined ? lo : n(b);
      if (lo > hi) [lo, hi] = [hi, lo];
      if (byUid) { for (const m of list) if (m.uid >= lo && m.uid <= hi) want.add(m); }
      else for (let i = lo; i <= hi && i <= list.length; i++) if (i >= 1) want.add(list[i - 1]);
    }
    return list.filter((m) => want.has(m));
  }
  function matches(m, keys, list) {
    let i = 0;
    const one = () => {
      const k = keys[i++];
      if (Array.isArray(k)) return matches(m, k, list);
      const K = val(k).toUpperCase();
      const has = (f) => m.flags.has(f);
      const text = (h) => { const v = val(keys[i++]).toLowerCase(); return h === 'BODY' ? bodyText(m.raw).toLowerCase().includes(v) : h === 'TEXT' ? m.raw.toString('utf8').toLowerCase().includes(v) : headerValue(m.raw, h).toLowerCase().includes(v); };
      switch (K) {
        case 'ALL': return true;
        case 'SEEN': return has('\\Seen'); case 'UNSEEN': return !has('\\Seen');
        case 'FLAGGED': return has('\\Flagged'); case 'UNFLAGGED': return !has('\\Flagged');
        case 'DELETED': return has('\\Deleted'); case 'UNDELETED': return !has('\\Deleted');
        case 'ANSWERED': return has('\\Answered'); case 'UNANSWERED': return !has('\\Answered');
        case 'DRAFT': return has('\\Draft');
        case 'SUBJECT': case 'FROM': case 'TO': case 'CC': case 'BODY': case 'TEXT': return text(K);
        case 'OR': { const a = one(), b = one(); return a || b; }
        case 'NOT': return !one();
        case 'UID': return seqSet(val(keys[i++]), list, true).includes(m);
        default: if (/^[\d*:,]+$/.test(K)) return seqSet(K, list, false).includes(m); return true;
      }
    };
    let ok = true;
    while (i < keys.length) ok = one() && ok;
    return ok;
  }
  const lit = (buf) => Buffer.concat([Buffer.from(`{${buf.length}}\r\n`), buf]);

  function imapSession(sock) {
    const s = { user: null, selected: null, readOnly: false, idleTag: null, send: (x) => { if (!sock.destroyed) sock.write(x); } };
    sessions.add(s);
    let buf = Buffer.alloc(0), parts = [], need = 0;
    s.send(`* OK [CAPABILITY ${CAPS}] Test IMAP ready\r\n`);
    sock.on('close', () => sessions.delete(s));
    sock.on('error', () => {});
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (need) {
          if (buf.length < need) return;
          parts.push(buf.slice(0, need)); buf = buf.slice(need); need = 0; continue;
        }
        const i = buf.indexOf('\r\n');
        if (i < 0) return;
        const line = buf.slice(0, i).toString('utf8'); buf = buf.slice(i + 2);
        const m = /\{(\d+)(\+?)\}$/.exec(line);
        if (m) { parts.push(line.slice(0, m.index)); need = +m[1]; if (!m[2]) s.send('+ Ready for literal\r\n'); if (need === 0) { parts.push(Buffer.alloc(0)); } continue; }
        parts.push(line);
        const cmd = parts; parts = [];
        try { handle(s, cmd); } catch (e) { s.send(`* BAD ${e.message}\r\n`); }
      }
    });
    return s;
  }

  function handle(s, cmdParts) {
    if (s.idleTag) { if (/^DONE$/i.test(String(cmdParts[0]).trim())) { s.send(`${s.idleTag} OK IDLE terminated\r\n`); s.idleTag = null; } return; }
    const toks = tokenize(cmdParts);
    const tag = val(toks[0]);
    let name = val(toks[1]).toUpperCase(), args = toks.slice(2), uid = false;
    if (name === 'UID') { uid = true; name = val(args[0]).toUpperCase(); args = args.slice(1); }
    log.push(name);
    const ok = (t = `${name} completed`) => s.send(`${tag} OK ${t}\r\n`);
    const no = (t) => s.send(`${tag} NO ${t}\r\n`);
    const userBox = (n) => box(s.user, n);
    if (!s.user && !['CAPABILITY', 'LOGIN', 'LOGOUT', 'NOOP', 'AUTHENTICATE'].includes(name)) return s.send(`${tag} NO Sign in first\r\n`);
    switch (name) {
      case 'CAPABILITY': s.send(`* CAPABILITY ${CAPS}\r\n`); return ok();
      case 'NOOP': case 'CHECK': return ok();
      case 'LOGOUT': s.send('* BYE logging out\r\n'); ok(); return setTimeout(() => s.send && sessions.delete(s), 0);
      case 'LOGIN': {
        const u = val(args[0]), p = val(args[1]);
        if (users[u] === undefined || users[u] !== p) return s.send(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
        s.user = u; return ok(`[CAPABILITY ${CAPS}] Logged in`);
      }
      case 'LIST': case 'LSUB': {
        const pattern = val(args[1]);
        if (pattern === '') { s.send(`* ${name} (\\Noselect) "/" ""\r\n`); return ok(); }
        for (const n of Object.keys(store[s.user].mailboxes)) {
          const flags = ['\\HasNoChildren'];
          if (name === 'LIST' && SPECIAL[n]) flags.push(SPECIAL[n]);
          s.send(`* ${name} (${flags.join(' ')}) "/" ${quote(n)}\r\n`);
        }
        return ok();
      }
      case 'STATUS': {
        const b = userBox(val(args[0]));
        if (!b) return no('[NONEXISTENT] Unknown Mailbox');
        const items = (args[1] || []).map((x) => val(x).toUpperCase());
        const map = { MESSAGES: b.messages.length, UNSEEN: b.messages.filter((m) => !m.flags.has('\\Seen')).length, UIDNEXT: b.uidNext, UIDVALIDITY: b.uidValidity, RECENT: 0 };
        s.send(`* STATUS ${quote(val(args[0]))} (${items.filter((k) => k in map).map((k) => `${k} ${map[k]}`).join(' ')})\r\n`);
        return ok();
      }
      case 'SELECT': case 'EXAMINE': {
        const b = userBox(val(args[0]));
        if (!b) { s.selected = null; return no('[NONEXISTENT] Unknown Mailbox'); }
        s.selected = b; s.readOnly = name === 'EXAMINE';
        s.send('* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*)] Flags permitted\r\n');
        s.send(`* ${b.messages.length} EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY ${b.uidValidity}] UIDs valid\r\n* OK [UIDNEXT ${b.uidNext}] Predicted next UID\r\n`);
        return ok(`[${s.readOnly ? 'READ-ONLY' : 'READ-WRITE'}] ${name} completed`);
      }
      case 'CLOSE': case 'UNSELECT':
        if (name === 'CLOSE' && s.selected && !s.readOnly) s.selected.messages = s.selected.messages.filter((m) => !m.flags.has('\\Deleted'));
        s.selected = null; return ok();
      case 'CREATE': {
        const n = val(args[0]);
        if (userBox(n)) return no('[ALREADYEXISTS] Mailbox exists');
        store[s.user].mailboxes[n] = { uidValidity: 1, uidNext: 1, messages: [] }; return ok();
      }
      case 'DELETE': { const n = val(args[0]); if (!userBox(n) || n.toUpperCase() === 'INBOX') return no('[NONEXISTENT] No such mailbox'); delete store[s.user].mailboxes[n]; return ok(); }
      case 'RENAME': {
        const a = val(args[0]), b = val(args[1]);
        if (!userBox(a)) return no('[NONEXISTENT] No such mailbox');
        store[s.user].mailboxes[b] = store[s.user].mailboxes[a]; delete store[s.user].mailboxes[a]; return ok();
      }
      case 'SUBSCRIBE': case 'UNSUBSCRIBE': case 'ENABLE': case 'ID': return ok();
      case 'APPEND': {
        const b = userBox(val(args[0]));
        let i = 1, flags = [], date = new Date();
        if (Array.isArray(args[i])) flags = args[i++].map(val);
        if (args[i] && !Buffer.isBuffer(args[i]) && typeof args[i] === 'object') date = new Date(val(args[i++]).replace(/-/g, ' '));
        const raw = args[i];
        if (!b) return no('[TRYCREATE] No such mailbox');
        if (!Buffer.isBuffer(raw)) return s.send(`${tag} BAD Missing message\r\n`);
        const m = add(s.user, Object.keys(store[s.user].mailboxes).find((x) => store[s.user].mailboxes[x] === b), raw, flags, isNaN(date) ? new Date() : date);
        return ok(`[APPENDUID ${b.uidValidity} ${m.uid}] APPEND completed`);
      }
      case 'IDLE': s.idleTag = tag; return s.send('+ idling\r\n');
    }
    // the rest needs an open mailbox
    const b = s.selected;
    if (!b) return no('No mailbox selected');
    const list = b.messages;
    const seqOf = (m) => list.indexOf(m) + 1;
    switch (name) {
      case 'SEARCH': {
        const keys = args.filter((t) => !(val(t).toUpperCase() === 'CHARSET')).filter((t, i, all) => !(i > 0 && val(all[i - 1]).toUpperCase() === 'CHARSET'));
        const hits = list.filter((m) => matches(m, keys, list));
        s.send(`* SEARCH${hits.map((m) => ' ' + (uid ? m.uid : seqOf(m))).join('')}\r\n`);
        return ok();
      }
      case 'FETCH': {
        const set = seqSet(val(args[0]), list, uid);
        let items = Array.isArray(args[1]) ? args[1] : [args[1]];
        items = items.map(val);
        const macro = { ALL: ['FLAGS', 'INTERNALDATE', 'RFC822.SIZE'], FAST: ['FLAGS', 'INTERNALDATE', 'RFC822.SIZE'], FULL: ['FLAGS', 'INTERNALDATE', 'RFC822.SIZE'] };
        items = items.flatMap((x) => macro[x.toUpperCase()] || [x]);
        if (uid && !items.some((x) => x.toUpperCase() === 'UID')) items.unshift('UID');
        for (const m of set) {
          const out = [];
          for (const it of items) {
            const U = it.toUpperCase();
            if (U === 'UID') out.push(Buffer.from(`UID ${m.uid}`));
            else if (U === 'FLAGS') out.push(Buffer.from(`FLAGS (${[...m.flags].join(' ')})`));
            else if (U === 'RFC822.SIZE') out.push(Buffer.from(`RFC822.SIZE ${m.raw.length}`));
            else if (U === 'INTERNALDATE') out.push(Buffer.from(`INTERNALDATE "${imapDate(m.date)}"`));
            else if (U === 'RFC822') { out.push(Buffer.concat([Buffer.from('RFC822 '), lit(m.raw)])); if (!s.readOnly) m.flags.add('\\Seen'); }
            else if (/^BODY(\.PEEK)?\[/.test(U)) {
              const sec = /\[([^\]]*)\]/.exec(it)[1];
              const S = sec.toUpperCase();
              const partial = /<(\d+)(?:\.(\d+))?>$/.exec(it);
              let data;
              if (S === '') data = m.raw;
              else if (S === 'HEADER') data = Buffer.from(header(m.raw) + '\r\n');
              else if (S === 'TEXT') data = Buffer.from(bodyText(m.raw));
              else if (S.startsWith('HEADER.FIELDS')) { const names = (/\(([^)]*)\)/.exec(S) || [, ''])[1].split(/\s+/).filter(Boolean).map((x) => x.replace(/"/g, '')); data = fields(m.raw, names, S.startsWith('HEADER.FIELDS.NOT')); }
              else data = Buffer.alloc(0);
              let key = `BODY[${sec}]`;
              if (partial) { const from = +partial[1], len = partial[2] ? +partial[2] : data.length; data = data.slice(from, from + len); key += `<${from}>`; }
              out.push(Buffer.concat([Buffer.from(key + ' '), lit(data)]));
              if (!/PEEK/.test(U) && !s.readOnly) m.flags.add('\\Seen');
            }
          }
          const joined = [];
          out.forEach((x, i) => { if (i) joined.push(Buffer.from(' ')); joined.push(x); });
          s.send(Buffer.concat([Buffer.from(`* ${seqOf(m)} FETCH (`), ...joined, Buffer.from(')\r\n')]));
        }
        return ok();
      }
      case 'STORE': {
        if (s.readOnly) return no('Read-only mailbox');
        const set = seqSet(val(args[0]), list, uid), op = val(args[1]).toUpperCase();
        const flags = (Array.isArray(args[2]) ? args[2] : [args[2]]).map(val);
        for (const m of set) {
          if (op.startsWith('+')) flags.forEach((f) => m.flags.add(f));
          else if (op.startsWith('-')) flags.forEach((f) => m.flags.delete(f));
          else m.flags = new Set(flags);
          if (!op.includes('SILENT')) s.send(`* ${seqOf(m)} FETCH (${uid ? `UID ${m.uid} ` : ''}FLAGS (${[...m.flags].join(' ')}))\r\n`);
        }
        return ok();
      }
      case 'COPY': case 'MOVE': {
        const set = seqSet(val(args[0]), list, uid), dest = userBox(val(args[1]));
        if (!dest) return no('[TRYCREATE] No such mailbox');
        const destName = Object.keys(store[s.user].mailboxes).find((x) => store[s.user].mailboxes[x] === dest);
        const from = [], to = [];
        for (const m of set) { const n = add(s.user, destName, m.raw, [...m.flags], m.date); from.push(m.uid); to.push(n.uid); }
        if (name === 'MOVE') {
          s.send(`* OK [COPYUID ${dest.uidValidity} ${from.join(',')} ${to.join(',')}] Moved\r\n`);
          for (const m of [...set].reverse()) { const sq = seqOf(m); list.splice(sq - 1, 1); s.send(`* ${sq} EXPUNGE\r\n`); expunged(s.user, b, sq, s); }
          return ok();
        }
        return ok(`[COPYUID ${dest.uidValidity} ${from.join(',')} ${to.join(',')}] COPY completed`);
      }
      case 'EXPUNGE': {
        const only = uid ? new Set(seqSet(val(args[0]), list, true)) : null;
        for (let i = list.length - 1; i >= 0; i--) {
          const m = list[i];
          if (m.flags.has('\\Deleted') && (!only || only.has(m))) { list.splice(i, 1); s.send(`* ${i + 1} EXPUNGE\r\n`); expunged(s.user, b, i + 1, s); }
        }
        return ok();
      }
    }
    return s.send(`${tag} BAD Unknown command ${name}\r\n`);
  }

  // ---------- SMTP ----------
  const sent = [];
  function smtpSession(sock) {
    let buf = '', data = false, msg = null, authed = false, authStep = null, authUser = '';
    const w = (x) => { if (!sock.destroyed) sock.write(x); };
    w('220 test ESMTP\r\n');
    sock.on('error', () => {});
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) {
          if (line === '.') {
            data = false;
            const raw = Buffer.from(msg.raw.join('\r\n') + '\r\n', 'latin1');
            sent.push({ from: msg.from, to: msg.to, raw, user: authUser });
            for (const r of msg.to) if (store[r]) add(r, 'INBOX', raw);
            w('250 OK queued\r\n');
          } else msg.raw.push(line.replace(/^\.\./, '.'));
          continue;
        }
        if (authStep === 'user') { authUser = Buffer.from(line, 'base64').toString(); authStep = 'pass'; w('334 UGFzc3dvcmQ6\r\n'); continue; }
        if (authStep === 'pass') { authStep = null; const p = Buffer.from(line, 'base64').toString(); if (users[authUser] === p) { authed = true; w('235 OK\r\n'); } else w('535 Authentication failed\r\n'); continue; }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') w('250-test\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n');
        else if (cmd === 'HELO') w('250 test\r\n');
        else if (/^AUTH PLAIN/i.test(line)) {
          const [, u, p] = Buffer.from(line.split(' ')[2] || '', 'base64').toString().split('\0');
          if (users[u] === p) { authed = true; authUser = u; w('235 OK\r\n'); } else w('535 Authentication failed\r\n');
        } else if (/^AUTH LOGIN/i.test(line)) { authStep = 'user'; w('334 VXNlcm5hbWU6\r\n'); }
        else if (cmd === 'MAIL') { if (!authed) { w('530 Authentication required\r\n'); continue; } msg = { from: (/<([^>]*)>/.exec(line) || [])[1] || '', to: [], raw: [] }; w('250 OK\r\n'); }
        else if (cmd === 'RCPT') { msg.to.push((/<([^>]*)>/.exec(line) || [])[1] || ''); w('250 OK\r\n'); }
        else if (cmd === 'DATA') { data = true; w('354 go\r\n'); }
        else if (cmd === 'QUIT') { w('221 bye\r\n'); sock.end(); }
        else if (cmd === 'RSET' || cmd === 'NOOP') w('250 OK\r\n');
        else w('502 not implemented\r\n');
      }
    });
  }

  const imapSrv = net.createServer(imapSession), smtpSrv = net.createServer(smtpSession);
  const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  return Promise.all([listen(imapSrv), listen(smtpSrv)]).then(([imapPort, smtpPort]) => ({
    imapPort, smtpPort, sent, log, store,
    deliver: (u, raw, flags) => add(u, 'INBOX', raw, flags),
    // a new mailbox (or a new password) while running: HemWeb's local server simulation adds the owner's addresses
    addUser: (u, p) => { users[u] = p; if (!store[u]) { store[u] = { mailboxes: {} }; for (const n of ['INBOX', ...folders]) store[u].mailboxes[n] = { uidValidity: 1, uidNext: 1, messages: [] }; } },
    add, box,
    close: () => { for (const s of sessions) s.send = () => {}; imapSrv.close(); smtpSrv.close(); for (const c of [imapSrv, smtpSrv]) c.unref(); },
  }));
}

module.exports = { mailServer };

// run on its own for trying webmail by hand: node test/fixtures/mail-server.js
if (require.main === module) {
  mailServer({ users: { 'demo@example.test': 'demo-pass' } }).then((s) => console.log(`IMAP 127.0.0.1:${s.imapPort}  SMTP 127.0.0.1:${s.smtpPort}  user demo@example.test / demo-pass`));
}
