'use strict';
/*
 * Mailboxes on the server's own mail server (hMailServer, installed by HemWeb), made in the setup wizard: the owner
 * chooses the addresses and their passwords, the CMS creates them on the mail server and connects them to the
 * owner's webmail right away.
 *
 * The CMS does not talk to the mail server itself: HemWeb puts a small tool on the server (MAILBOX_TOOL,
 * C:\hemweb\tools\mailbox.ps1) that takes one JSON request on stdin and answers with one JSON line on stdout:
 *   { "action": "add", "address": "info@example.nl", "password": "…" }      → { "ok": true, "created": true }
 *   { "action": "list" }                                                       → { "ok": true, "list": ["info@…"] }
 * "add" sets the password when the address already exists, so the wizard can be repeated safely.
 * Passwords only travel over stdin, never on a command line. SITE_DOMAIN is the domain the addresses belong to.
 */
const { spawn } = require('child_process');
const path = require('path');

const err = (status, message) => Object.assign(new Error(message), { status });
const tool = () => String(process.env.MAILBOX_TOOL || '').trim();
const domain = () => String(process.env.SITE_DOMAIN || '').trim().toLowerCase();
const available = () => Boolean(tool() && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain()));
const LOCAL = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/i;
const MAX = 20;
// addresses the server uses itself (HemWeb made them for sending and for bounces)
const RESERVED = ['noreply', 'postmaster', 'abuse'];

function run(request, { timeout = 60000 } = {}) {
  const file = tool();
  if (!file) return Promise.reject(err(503, 'This server has no mailbox tool'));
  const ext = path.extname(file).toLowerCase();
  const [cmd, args] = ext === '.ps1' ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file]]
    : ['.js', '.cjs', '.mjs'].includes(ext) ? [process.execPath, [file]] : [file, []];
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', errText = '';
    const timer = setTimeout(() => { child.kill(); reject(err(504, 'The mail server did not answer in time')); }, timeout);
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { errText += b; });
    child.on('error', (e) => { clearTimeout(timer); reject(err(503, 'The mailbox tool could not start: ' + e.message)); });
    child.on('close', () => {
      clearTimeout(timer);
      const line = out.trim().split(/\r?\n/).filter(Boolean).pop() || '';
      try { resolve(JSON.parse(line)); } catch { reject(err(502, 'The mail server gave no answer' + (errText.trim() ? ': ' + errText.trim().slice(0, 300) : ''))); }
    });
    child.stdin.end(JSON.stringify(request));
  });
}

// the wizard's list → [{ address, password }], or an error that names the problem
function check(list) {
  if (!Array.isArray(list)) throw err(400, 'No email addresses given');
  const d = domain(), seen = new Set(), out = [];
  for (const raw of list.slice(0, MAX + 1)) {
    const local = String(raw?.local ?? String(raw?.address || '').split('@')[0]).trim().toLowerCase();
    const password = String(raw?.password ?? '');
    if (!local && !password) continue;
    if (!LOCAL.test(local)) throw err(400, `“${local || '…'}@${d}” is not a valid email address`);
    if (RESERVED.includes(local)) throw err(400, `${local}@${d} is used by the server itself; choose another address`);
    const address = `${local}@${d}`;
    if (seen.has(address)) throw err(400, `${address} appears twice`);
    if (password.length < 10) throw err(400, `Choose a password of at least 10 characters for ${address}`);
    if (password.length > 200) throw err(400, `The password for ${address} is too long`);
    if (password.toLowerCase().includes(local)) throw err(400, `Do not use the address in the password of ${address}`);
    seen.add(address);
    out.push({ address, password });
  }
  if (out.length > MAX) throw err(400, `At most ${MAX} email addresses`);
  return out;
}

// create (or update) the mailboxes on the mail server
async function create(boxes) {
  const made = [];
  for (const b of boxes) {
    const r = await run({ action: 'add', address: b.address, password: b.password });
    if (!r || !r.ok) throw err(502, `${b.address}: ${(r && r.error) || 'the mail server refused it'}`);
    made.push(b.address);
  }
  return made;
}

async function list() {
  const r = await run({ action: 'list' });
  if (!r || !r.ok) throw err(502, (r && r.error) || 'The mail server gave no list');
  return (Array.isArray(r.list) ? r.list : []).map(String);
}

// the webmail settings for a mailbox on this server (IMAP and SMTP on the server itself)
const webmailFields = (address, password, fromName) => ({
  name: address, email: address, from_name: fromName || '',
  imap_host: process.env.IMAP_HOST || '127.0.0.1', imap_port: +process.env.IMAP_PORT || 143, imap_secure: 0, imap_user: address, imap_pass: password,
  smtp_mode: 'own', smtp_host: process.env.SMTP_HOST || '127.0.0.1', smtp_port: +process.env.SMTP_PORT || 587, smtp_security: 'none', smtp_user: address, smtp_pass: password,
  notify: 1, save_sent: 1,
});

module.exports = { available, domain, check, create, list, run, webmailFields, RESERVED };
