'use strict';
/*
 * The mailbox tool of HemWeb XMS in Docker (MAILBOX_TOOL; the contract is in src/modules/hemweb/mailboxes.js):
 * one JSON request on stdin, one JSON line on stdout.
 *   { "action": "add", "address": "info@example.com", "password": "…" }   → { "ok": true, "created": true }
 *   { "action": "list" }                                                    → { "ok": true, "list": ["info@…"] }
 * The XMS never talks to the mail container's programs: it writes the accounts into the shared folder /mailconf
 * (users: Dovecot's passwd-file with SHA512-CRYPT hashes; vmailbox: Postfix's list of mailboxes), and the mail
 * container picks up every change (mail/watch.sh). The domain is the one the mail server was set up for
 * (/mailconf/domain), else SITE_DOMAIN. Passwords only travel over stdin and are stored as hashes.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DIR = process.env.HEMWEB_MAILCONF || '/mailconf';
const USERS = path.join(DIR, 'users'), BOXES = path.join(DIR, 'vmailbox'), LOCK = path.join(DIR, '.lock');
const answer = (o) => { process.stdout.write(JSON.stringify(o) + '\n'); process.exit(0); };
const read = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()); } catch { return []; } };
function write(f, lines) {
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, lines.join('\n') + (lines.length ? '\n' : ''), { mode: 0o600 });
  fs.renameSync(tmp, f);
}
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function lock() {
  for (let i = 0; i < 100; i++) {
    try { return fs.openSync(LOCK, 'wx'); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(LOCK).mtimeMs > 30e3) fs.rmSync(LOCK, { force: true }); } catch {}
      sleep(100);
    }
  }
  throw new Error('the mailbox list is locked');
}
function domain() {
  try { const d = fs.readFileSync(path.join(DIR, 'domain'), 'utf8').trim().toLowerCase(); if (d) return d; } catch {}
  return String(process.env.SITE_DOMAIN || '').trim().toLowerCase();
}
function hashed(pw) {
  const r = spawnSync('openssl', ['passwd', '-6', '-stdin'], { input: pw, encoding: 'utf8' });
  if (r.status !== 0 || !/^\$6\$/.test(String(r.stdout).trim())) throw new Error('openssl could not hash the password');
  return '{SHA512-CRYPT}' + String(r.stdout).trim();
}

function handle(req) {
  if (!fs.existsSync(DIR)) return { ok: false, error: 'no mail server here (' + DIR + ' is missing)' };
  if (req.action === 'list') return { ok: true, list: read(USERS).map((l) => l.split(':')[0]) };
  if (req.action !== 'add') return { ok: false, error: 'unknown action' };
  const D = domain();
  const address = String(req.address || '').toLowerCase().trim();
  if (!D || !/^[a-z0-9._-]+@/.test(address) || !address.endsWith('@' + D)) return { ok: false, error: 'not an address on ' + (D || 'the mail server\'s domain') };
  const password = String(req.password || '');
  if (password.length < 10) return { ok: false, error: 'the password is too short' };
  if (/[\r\n]/.test(password) || address.includes(':')) return { ok: false, error: 'invalid input' };
  const line = `${address}:${hashed(password)}::::::`;
  const fd = lock();
  try {
    const users = read(USERS);
    const created = !users.some((l) => l.split(':')[0] === address);
    write(USERS, [...users.filter((l) => l.split(':')[0] !== address), line]);
    write(BOXES, [...read(BOXES).filter((l) => l.split(/\s+/)[0] !== address), `${address} OK`]);
    return { ok: true, created };
  } finally {
    try { fs.closeSync(fd); fs.rmSync(LOCK, { force: true }); } catch {}
  }
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  let out;
  try { out = handle(JSON.parse(input || '{}')); } catch (e) { out = { ok: false, error: e.message }; }
  answer(out);
});
