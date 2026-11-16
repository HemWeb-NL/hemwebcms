'use strict';
/*
 * Hemweb CMS migration tool.
 *   npm run migrate                      apply pending migrations (makes a backup first)
 *   npm run migrate -- --status          show the site version and pending migrations
 *   npm run migrate -- --dry-run         list what would run, change nothing
 *   npm run migrate -- --to 1.2.0        migrate up to a specific version
 *   npm run migrate -- --backup          only make a backup of the database
 *   npm run migrate -- --create-admin you@example.com   add an administrator (asks for a password)
 */
const path = require('path');
process.env.HEMWEB_ROOT = process.env.HEMWEB_ROOT || path.join(__dirname, '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };

const config = require('../src/core/config');
const db = require('../src/core/db');
const migrator = require('../src/core/migrator');
const modules = require('../src/core/modules');
const all = () => [...require('../src/migrations'), ...modules.migrations()];

function ask(question, hidden) {
  return new Promise((resolve) => {
    const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a); });
  });
}

(async () => {
  db.open();
  modules.registerStatic();
  const d = db.get();
  const st = migrator.status(d, all());
  console.log(`Hemweb CMS ${config.CMS_VERSION} · site database ${st.siteVersion || '(empty)'} · created with ${st.createdWith || '–'}`);
  console.log(`Data folder: ${config.DATA_DIR}`);
  if (flag('--status') || flag('--dry-run')) {
    console.log(st.pending.length ? `Pending (${st.pending.length}):\n` + st.pending.map(p => `  ${p.version.padEnd(7)} ${p.id}  ${p.description}`).join('\n') : 'Up to date.');
    return;
  }
  if (flag('--backup')) { console.log('Backup: ' + migrator.backup(d, st.siteVersion, st.siteVersion)); return; }
  const email = val('--create-admin');
  if (email) {
    const r = migrator.migrate(d, all(), { log: console.log });
    if (r.applied.length) console.log(`Migrated: ${r.applied.join(', ')}`);
    const pw = process.env.HEMWEB_ADMIN_PASSWORD || await ask('Password for ' + email + ': ', true);
    if (String(pw).length < 10) { console.error('Use at least 10 characters.'); process.exit(1); }
    const security = require('../src/core/security');
    const h = await security.hashPassword(security.clientHash(pw));
    const role = d.prepare(`SELECT id FROM roles WHERE permissions LIKE '%"*"%' ORDER BY system DESC, id LIMIT 1`).get();
    d.prepare(`INSERT INTO users (email, name, role_id, pass_hash, pass_salt) VALUES (?,?,?,?,?)
      ON CONFLICT(email) DO UPDATE SET role_id = excluded.role_id, pass_hash = excluded.pass_hash, pass_salt = excluded.pass_salt, active = 1`)
      .run(email.toLowerCase(), 'Administrator', role.id, h.pass_hash, h.pass_salt);
    db.setSetting('setup_complete', { at: new Date().toISOString(), version: config.CMS_VERSION, via: 'cli' });
    console.log(`Administrator ${email} is ready. Sign in at /admin.`);
    return;
  }
  const r = migrator.migrate(d, all(), { target: val('--to') || undefined, force: flag('--force'), log: console.log });
  console.log(r.applied.length ? `Done: ${r.applied.length} migration(s) applied${r.backup ? `, backup at ${r.backup}` : ''}.` : 'Nothing to do: the database is up to date.');
})().catch((e) => { console.error('\n' + e.message); process.exit(1); }).finally(() => db.close());
