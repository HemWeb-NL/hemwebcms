'use strict';
// A stand-in for the server's mailbox tool (C:\hemweb\tools\mailbox.ps1 on a HemWeb server): one JSON request on
// stdin, one JSON line on stdout. Mailboxes are kept in MAILBOX_STORE (a JSON file) so the test can check them.
const fs = require('fs');
let input = '';
process.stdin.on('data', (b) => { input += b; });
process.stdin.on('end', () => {
  const file = process.env.MAILBOX_STORE;
  let store = {}; try { store = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new */ }
  const r = JSON.parse(input || '{}');
  if (r.action === 'list') return console.log(JSON.stringify({ ok: true, list: Object.keys(store) }));
  if (r.action !== 'add') return console.log(JSON.stringify({ ok: false, error: 'unknown action' }));
  if (/^refuse/.test(r.address)) return console.log(JSON.stringify({ ok: false, error: 'the mail server refused this address' }));
  const created = !store[r.address];
  store[r.address] = { password: r.password, at: new Date().toISOString() };
  fs.writeFileSync(file, JSON.stringify(store));
  console.log(JSON.stringify({ ok: true, created }));
});
