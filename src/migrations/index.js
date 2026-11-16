'use strict';
/*
 * Core migration history. NEVER edit a released migration: add a new one.
 * Each migration: { id, version, description, up(db) }.
 *
 * 1.0.0  initial schema. Page content stored as a flat block list in pages.content.
 * 1.1.0  draft/publish workflow + revisions. Blocks get stable ids and a {type,data}
 *        envelope; block type "text" renamed to "richtext"; hero fields restructured.
 * 1.2.0  SEO fields, templates, granular permissions (old role names converted).
 */
const crypto = require('crypto');
const newId = () => crypto.randomBytes(6).toString('hex');

// ---- content converters (kept here so old sites can always be upgraded) ----
function convertBlockV10toV11(b) {
  if (!b || typeof b !== 'object') return null;
  const { type, ...f } = b;
  switch (type) {
    case 'text': return { id: newId(), type: 'richtext', data: { html: f.html || '' } };
    case 'hero': return { id: newId(), type: 'hero', data: {
      title: f.title || '', lead: f.subtitle || '',
      button: f.button_text ? { label: f.button_text, url: f.button_url || '/' } : null } };
    case 'image': return { id: newId(), type: 'image', data: { src: f.src || '', alt: f.alt || '', caption: '' } };
    case 'cards': return { id: newId(), type: 'cards', data: { title: f.title || '',
      items: (f.items || []).map(i => ({ title: i.title || '', text: i.text || '', link: '' })) } };
    default: return { id: newId(), type, data: f };
  }
}
const convertList = (json) => {
  let list; try { list = JSON.parse(json || '[]'); } catch { list = []; }
  return JSON.stringify((Array.isArray(list) ? list : []).map(convertBlockV10toV11).filter(Boolean));
};

const PERMISSION_MAP_V12 = {
  'content.edit': ['pages.view', 'pages.edit', 'nav.manage', 'blocks.manage', 'media.manage'],
  'content.publish': ['pages.view', 'pages.publish', 'pages.delete'],
  'users': ['users.manage', 'roles.manage'],
  'settings': ['settings.manage', 'system.update'],
  '*': ['*'],
};

module.exports = [
  {
    id: 'core_001_initial', version: '1.0.0', description: 'Initial schema',
    up(db) {
      db.exec(`
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE roles (
          id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT DEFAULT '',
          permissions TEXT NOT NULL DEFAULT '[]', system INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE users (
          id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT DEFAULT '',
          role_id INTEGER NOT NULL REFERENCES roles(id),
          pass_hash TEXT NOT NULL, pass_salt TEXT NOT NULL,
          active INTEGER NOT NULL DEFAULT 1, last_login TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE sessions (
          id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          csrf TEXT NOT NULL, ip TEXT, ua TEXT, expires_at INTEGER NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE pages (
          id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES pages(id),
          slug TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
          sort INTEGER NOT NULL DEFAULT 0, content TEXT NOT NULL DEFAULT '[]', meta_title TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE nav_items (
          id INTEGER PRIMARY KEY, menu TEXT NOT NULL DEFAULT 'main',
          parent_id INTEGER REFERENCES nav_items(id) ON DELETE CASCADE,
          label TEXT NOT NULL, page_id INTEGER REFERENCES pages(id) ON DELETE CASCADE,
          url TEXT DEFAULT '', sort INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE fixed_blocks (
          id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
          content TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE media (
          id INTEGER PRIMARY KEY, filename TEXT NOT NULL UNIQUE, original TEXT, mime TEXT,
          size INTEGER, alt TEXT DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')));
      `);
      const ins = db.prepare('INSERT INTO roles (name, description, permissions, system) VALUES (?,?,?,?)');
      ins.run('Administrator', 'Full access', '["*"]', 1);
      ins.run('Editor', 'Edits content', '["content.edit","content.publish"]', 0);
    },
  },
  {
    id: 'core_002_publish_workflow', version: '1.1.0', description: 'Draft/publish workflow, revisions, block ids',
    up(db) {
      db.exec(`
        ALTER TABLE pages ADD COLUMN draft TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE pages ADD COLUMN published TEXT;
        ALTER TABLE pages ADD COLUMN published_at TEXT;
        ALTER TABLE pages ADD COLUMN updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
        ALTER TABLE fixed_blocks ADD COLUMN draft TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE fixed_blocks ADD COLUMN published TEXT;
        CREATE TABLE revisions (
          id INTEGER PRIMARY KEY, entity TEXT NOT NULL, entity_id INTEGER NOT NULL,
          content TEXT NOT NULL, note TEXT DEFAULT '', user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE INDEX revisions_entity ON revisions(entity, entity_id);
      `);
      for (const p of db.prepare('SELECT id, content, status FROM pages').all()) {
        const c = convertList(p.content);
        db.prepare(`UPDATE pages SET draft = ?, published = ?, published_at = CASE WHEN ? = 'published' THEN datetime('now') END WHERE id = ?`)
          .run(c, p.status === 'published' ? c : null, p.status, p.id);
      }
      for (const f of db.prepare('SELECT id, content FROM fixed_blocks').all()) {
        const c = convertList(f.content);
        db.prepare('UPDATE fixed_blocks SET draft = ?, published = ? WHERE id = ?').run(c, c, f.id);
      }
      db.exec('ALTER TABLE pages DROP COLUMN content; ALTER TABLE fixed_blocks DROP COLUMN content;');
    },
  },
  {
    id: 'core_003_seo_permissions', version: '1.2.0', description: 'SEO fields, templates, nav options, granular permissions',
    up(db) {
      db.exec(`
        ALTER TABLE pages ADD COLUMN meta_description TEXT DEFAULT '';
        ALTER TABLE pages ADD COLUMN template TEXT NOT NULL DEFAULT 'default';
        ALTER TABLE nav_items ADD COLUMN new_tab INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE fixed_blocks ADD COLUMN description TEXT DEFAULT '';
        ALTER TABLE media ADD COLUMN uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
        ALTER TABLE pages ADD COLUMN draft_rev INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE fixed_blocks ADD COLUMN draft_rev INTEGER NOT NULL DEFAULT 0;
        CREATE UNIQUE INDEX IF NOT EXISTS pages_path ON pages(IFNULL(parent_id, 0), slug);
        CREATE INDEX IF NOT EXISTS nav_menu ON nav_items(menu, parent_id, sort);
      `);
      for (const r of db.prepare('SELECT id, permissions FROM roles').all()) {
        let perms; try { perms = JSON.parse(r.permissions); } catch { perms = []; }
        const next = new Set();
        for (const p of perms) (PERMISSION_MAP_V12[p] || [p]).forEach(x => next.add(x));
        db.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify([...next]), r.id);
      }
    },
  },
  {
    id: 'core_004_login_providers', version: '1.3.0', description: 'Sign in with Google, Microsoft, Apple and Firebase',
    up(db) {
      db.exec(`
        CREATE TABLE user_identities (
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          provider TEXT NOT NULL, subject TEXT NOT NULL, email TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')), last_used TEXT,
          UNIQUE(provider, subject));
        CREATE INDEX user_identities_user ON user_identities(user_id);
      `);
    },
  },
  {
    id: 'core_005_session_hardening', version: '1.3.0', description: 'Session binding, rotation, idle timeout and security log',
    up(db) {
      db.exec(`
        DELETE FROM sessions;  -- everyone signs in again with the hardened sessions
        ALTER TABLE sessions ADD COLUMN ua_hash TEXT NOT NULL DEFAULT '';
        ALTER TABLE sessions ADD COLUMN ip_prefix TEXT NOT NULL DEFAULT '';
        ALTER TABLE sessions ADD COLUMN created_ms INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE sessions ADD COLUMN last_seen INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE sessions ADD COLUMN rotated_ms INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE sessions ADD COLUMN prev_id TEXT;
        ALTER TABLE sessions ADD COLUMN prev_until INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE sessions ADD COLUMN method TEXT NOT NULL DEFAULT 'password';
        CREATE INDEX sessions_prev ON sessions(prev_id);
        CREATE INDEX sessions_user ON sessions(user_id);
        CREATE TABLE security_log (
          id INTEGER PRIMARY KEY, user_id INTEGER, email TEXT DEFAULT '', event TEXT NOT NULL,
          ip TEXT DEFAULT '', ua TEXT DEFAULT '', detail TEXT DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE INDEX security_log_user ON security_log(user_id, id);
      `);
    },
  },
  {
    id: 'core_006_languages', version: '1.4.0', description: 'Multilingual sites: a language per page and linked translations',
    up(db) {
      const site = (() => { try { return JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'site'").get()?.value || '{}'); } catch { return {}; } })();
      db.exec(`
        ALTER TABLE pages ADD COLUMN lang TEXT NOT NULL DEFAULT '';
        ALTER TABLE pages ADD COLUMN translation_of INTEGER REFERENCES pages(id) ON DELETE SET NULL;
        DROP INDEX IF EXISTS pages_path;
        CREATE UNIQUE INDEX pages_path ON pages(lang, IFNULL(parent_id, 0), slug);
        CREATE INDEX IF NOT EXISTS pages_translation ON pages(translation_of);
      `);
      // every existing page gets the site's language explicitly
      db.prepare('UPDATE pages SET lang = ?').run(['en', 'nl', 'de', 'fr', 'es'].includes(site.language) ? site.language : 'en');
    },
  },

  {
    id: 'core_008_ui_language', version: '1.5.0', order: 40, description: 'Every CMS user chooses the language of the CMS (English or Dutch)',
    up(db) { db.exec("ALTER TABLE users ADD COLUMN ui_lang TEXT NOT NULL DEFAULT ''"); },
  },
  {
    id: 'core_007_contact_details', version: '1.5.0', order: 30,
    description: 'Footer and contact page show the contact details from the settings; the contact page gets the contact form and a map',
    up(db) {
      const rid = () => require('crypto').randomBytes(6).toString('hex');
      const demo = (b) => b && b.type === 'richtext' && /hello@example\.com|Example street 1/.test(String(b.data && b.data.html));
      const swap = (json, make) => {
        let list; try { list = JSON.parse(json || 'null'); } catch { return json; }
        if (!Array.isArray(list) || !list.some(demo)) return json;
        return JSON.stringify(list.flatMap(b => demo(b) ? make(b) : [b]));
      };
      // footer: the demo address → the contact details block (compact)
      const footer = () => [{ id: rid(), type: 'contact', data: { title: '', text: '', show: ['name', 'address', 'email', 'phone'], layout: 'compact', buttons: false } }];
      for (const f of db.prepare("SELECT id, draft, published FROM fixed_blocks WHERE key = 'footer' OR key LIKE 'footer--%'").all())
        db.prepare('UPDATE fixed_blocks SET draft = ?, published = ? WHERE id = ?').run(swap(f.draft, footer), f.published == null ? null : swap(f.published, footer), f.id);
      // contact page: the demo text → the contact form with the details next to it, and a map
      const contact = () => [
        { id: rid(), type: 'form', data: { form: 'contact', title: 'Send us a message', lead: '', aside: 'contact', style: 'card', tone: 'light' } },
        { id: rid(), type: 'map', data: { title: '', query: '', provider: 'google', lat: '', lng: '', zoom: '16', height: 'md', consent: 'click', details: true, wide: false } },
      ];
      for (const pg of db.prepare('SELECT id, draft, published FROM pages').all()) {
        const dft = swap(pg.draft, contact), pub = pg.published == null ? null : swap(pg.published, contact);
        if (dft !== pg.draft || pub !== pg.published) db.prepare('UPDATE pages SET draft = ?, published = ? WHERE id = ?').run(dft, pub, pg.id);
      }
    },
  },

];

module.exports.convertBlockV10toV11 = convertBlockV10toV11;
