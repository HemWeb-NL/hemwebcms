'use strict';
// Unit tests: the CMS's own building blocks, run inside the running CMS without changing anything.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const T = [];
const test = (group, name, fn) => T.push({ group, name, fn });
const warn = (message) => Object.assign(new Error(message), { warn: true });

// ---------- security ----------
test('Security', 'HTML is escaped', () => {
  const { esc } = require('../../core/security');
  assert.equal(esc(`<script>"x" & 'y'</script>`), '&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;');
});
test('Security', 'Rich text loses scripts, event handlers and javascript: links', () => {
  const { sanitizeHtml } = require('../../core/security');
  const out = sanitizeHtml('<p onclick="x()">Hi<script>alert(1)</script><a href="javascript:alert(1)">a</a><img src=x onerror=y><a href="https://ok.nl" target="_blank">ok</a></p>');
  assert.doesNotMatch(out, /script|onclick|onerror|javascript:|<img/i);
  assert.match(out, /<a href="https:\/\/ok\.nl" target="_blank" rel="noopener">ok<\/a>/);
});
test('Security', 'Links can only point to web, mail and phone addresses', () => {
  const { safeUrl } = require('../../core/security');
  assert.equal(safeUrl('javascript:alert(1)'), '/javascript:alert(1)');
  assert.equal(safeUrl('data:text/html,x').startsWith('/'), true);
  assert.equal(safeUrl('https://hemweb.nl'), 'https://hemweb.nl');
  assert.equal(safeUrl('mailto:a@b.nl'), 'mailto:a@b.nl');
});
test('Security', 'Uploaded SVG images lose scripts and event handlers', () => {
  const svg = require('../../core/svg');
  const r = svg.sanitize('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" onload="x()"><script>alert(1)</script><circle r="4"/></svg>');
  assert.ok(r && r.svg, r && r.error); const out = r.svg;
  assert.doesNotMatch(out, /script|onload/i); assert.match(out, /circle/);
});
test('Security', 'Passwords are stored with scrypt and a salt, and verified', async () => {
  const s = require('../../core/security');
  const h = s.clientHash('Correct horse battery 9');
  const stored = await s.hashPassword(h);
  assert.match(stored.pass_hash, /^scrypt\$/); assert.ok(!stored.pass_hash.includes(h));
  assert.equal(!!(await s.verifyPassword(h, stored)), true);
  assert.equal(!!(await s.verifyPassword(s.clientHash('wrong password 1'), stored)), false);
});
test('Security', 'Secrets are encrypted at rest', () => {
  const s = require('../../core/security');
  const enc = s.encrypt('api-key-123');
  assert.ok(enc && !enc.includes('api-key-123')); assert.equal(s.decrypt(enc), 'api-key-123');
});
test('Security', 'Permissions: everything, a whole group, or one permission', () => {
  const { can } = require('../../core/rbac');
  assert.equal(can({ permissions: ['*'] }, 'users.manage'), true);
  assert.equal(can({ permissions: ['pages.*'] }, 'pages.publish'), true);
  assert.equal(can({ permissions: ['pages.edit'] }, 'pages.publish'), false);
  assert.equal(can(null, 'pages.edit'), false);
});
test('Security', 'Requests from other sites are recognised', () => {
  const { sameOrigin } = require('../../core/security');
  const req = (origin) => ({ headers: { origin, host: 'site.nl' } });
  assert.equal(sameOrigin(req('https://site.nl')), true);
  assert.equal(sameOrigin(req('https://evil.example')), false);
  assert.equal(sameOrigin(req('null')), false);
});

// ---------- content ----------
test('Content', 'Page addresses are made from titles', () => {
  const { slugify } = require('../pages');
  assert.equal(slugify('Über Café & Co'), 'uber-cafe-co');
});
test('Content', 'Blocks are checked against their fields', () => {
  const blocks = require('../../core/blocks');
  const [b] = blocks.normalize([{ type: 'richtext', data: { html: '<p>Hi</p><script>x</script>', bogus: 1 } }]);
  assert.ok(b.id); assert.equal(b.data.html, '<p>Hi</p>'); assert.equal(b.data.bogus, undefined);
});
test('Content', 'Every block type renders with its default content', () => {
  const blocks = require('../../core/blocks');
  const render = require('../../core/render');
  const req = { path: '/', query: {}, headers: {}, user: null, protocol: 'http', get: () => '' };
  const ctx = { ...render.context(req, { m: 'public' }), edit: true };
  const broken = [];
  for (const t of blocks.list()) {
    if (t.type === 'fixed') continue;
    const block = { id: 'unit', type: t.type, data: blocks.normData(t.fields || [], t.defaults || {}) };
    const html = blocks.renderBlock(block, ctx, 'unit');
    const m = /class="cms-error">([^<]*)/.exec(html);
    if (m) broken.push(`${t.type}: ${m[1]}`);
  }
  assert.deepEqual(broken, [], broken.join('; '));
  return `${blocks.list().length} block types`;
});
test('Content', 'Every published page renders', () => {
  const db = require('../../core/db');
  const pages = require('../pages');
  const render = require('../../core/render');
  const rows = db.get().prepare("SELECT id FROM pages WHERE status = 'published'").all();
  const broken = [];
  for (const r of rows) {
    const p = pages.load(r.id);
    try {
      const req = { path: p.path, query: {}, headers: {}, user: null, protocol: 'http', get: () => '' };
      const ctx = { ...render.context(req, { page: p, m: 'public' }), edit: true };
      const html = require('../../core/blocks').renderList(p.published || [], ctx, 'page:' + p.id);
      const m = /class="cms-error">([^<]*)/.exec(html);
      if (m) broken.push(`${p.path}: ${m[1]}`);
    } catch (e) { broken.push(`${p.path}: ${e.message}`); }
  }
  assert.deepEqual(broken, [], broken.join('; '));
  return `${rows.length} pages`;
});
test('Content', 'Interface texts are translated (English → Dutch)', () => {
  const ui = require('../../core/ui-i18n');
  assert.equal(ui.t('nl', 'Pages'), 'Pagina’s');
  assert.equal(ui.tr('nl', '3 failed sign-in(s) in the last 24 hours'), '3 mislukte inlogpoging(en) in de afgelopen 24 uur');
});

// ---------- theme, mail ----------
test('Theme', 'The active theme loads with its templates', () => {
  const t = require('../../core/themes').active();
  assert.ok(t && typeof t.layout === 'function'); assert.ok(t.templates && Object.keys(t.templates).length);
  return t.name || t.id;
});
test('Theme', 'Text is readable on the chosen colours (contrast 4.5:1)', () => {
  const db = require('../../core/db');
  const presets = require('../../core/themes').active().presetsLib;
  if (!presets) return 'not a preset theme';
  const site = db.getSetting('site', {}) || {};
  const p = presets.resolve(site.theme_preset || presets.DEFAULT, site.theme_custom);
  const bad = presets.checks(p).filter((c) => !c.ok);
  if (bad.length) throw warn(bad.map((c) => `${c.label} ${c.ratio}:1`).join(', '));
  return p.name || p.id;
});
test('Mail', 'Every email template renders', () => {
  const db = require('../../core/db');
  const mail = require('../mail');
  const rows = db.get().prepare('SELECT key FROM mail_templates').all();
  const broken = [];
  for (const r of rows) {
    const t = mail.loadTemplate('key', r.key);
    try { const html = mail.render(t.design, { site: { name: 'Test' }, ...t.sample }, { subject: t.subject }); assert.match(html, /<html/i); }
    catch (e) { broken.push(`${r.key}: ${e.message}`); }
  }
  assert.deepEqual(broken, [], broken.join('; '));
  return `${rows.length} templates`;
});

// ---------- database, modules ----------
test('Database', 'The database file is intact', () => {
  const db = require('../../core/db');
  const r = db.get().prepare('PRAGMA quick_check').all();
  assert.equal(r[0] && Object.values(r[0])[0], 'ok');
});
test('Database', 'No broken references between records', () => {
  const db = require('../../core/db');
  const r = db.get().prepare('PRAGMA foreign_key_check').all();
  assert.equal(r.length, 0, r.slice(0, 5).map((x) => `${x.table} row ${x.rowid}`).join(', '));
});
test('Database', 'All updates (migrations) are applied', () => {
  const db = require('../../core/db');
  const migrator = require('../../core/migrator');
  const modules = require('../../core/modules');
  const all = [...require('../../migrations'), ...modules.migrations()];
  const st = migrator.status(db.get(), all);
  assert.equal(st.pending.length, 0, st.pending.map((p) => p.id).join(', '));
  return st.siteVersion;
});
test('Modules', 'Custom modules load and their apps run', () => {
  const modules = require('../../core/modules');
  const apps = require('../hemweb/apps');
  const custom = modules.list().filter((m) => m.external);
  const problems = [];
  for (const m of custom) if (m.app && modules.isEnabled(m.id) && !(apps.appInfo(m.id) || {}).running) problems.push(`${m.id}: app at ${m.app.path} is not running`);
  const dir = path.join(require('../../core/config').ROOT, 'modules');
  try { for (const d of fs.readdirSync(dir)) if (fs.existsSync(path.join(dir, d, 'index.js')) && !custom.some((m) => m.id === d)) problems.push(`${d}: does not load`); } catch {}
  assert.deepEqual(problems, [], problems.join('; '));
  return `${custom.length} custom module(s)`;
});

module.exports = T;
