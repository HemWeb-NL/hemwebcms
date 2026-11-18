'use strict';
// The AI chats of a site installed by HemWeb, kept in the site's own database so they stay visible: the setup chat
// (in the wizard) and the AI assistant's chats in the CMS afterwards. Every message is stored as it is sent; a reply
// that takes a while (Claude building a feature) is stored as a pending row with HemWeb's job id and filled in when
// the job is done, also when nobody had the page open. Each chat keeps HemWeb's session id, so a chat that is
// opened again continues the same conversation with the AI.
//   ai_chats     id, kind (setup | assistant), title, session_id, started_by, created_at, updated_at
//   ai_messages  id, chat_id, role (user | ai | pending | error), text, user_id, user_name, job, created_at
const db = require('../../core/db');

const d = () => db.get();
const title = (t) => String(t || '').replace(/\[[^\]]*\]$/, '').replace(/\s+/g, ' ').trim().slice(0, 80);

const migration = {
  id: 'hemweb_001_ai_chats', version: '1.12.0', order: 30, description: 'AI assistant: every chat and message kept, the setup chat included',
  up(x) {
    x.exec(`
      CREATE TABLE ai_chats (
        id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'assistant', title TEXT NOT NULL DEFAULT '', session_id TEXT,
        started_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE TABLE ai_messages (
        id INTEGER PRIMARY KEY, chat_id INTEGER NOT NULL REFERENCES ai_chats(id) ON DELETE CASCADE, role TEXT NOT NULL,
        text TEXT NOT NULL DEFAULT '', user_id INTEGER, user_name TEXT NOT NULL DEFAULT '', job TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE INDEX ai_messages_chat ON ai_messages(chat_id, id);
      CREATE INDEX ai_messages_job ON ai_messages(job);
    `);
    // conversations from before 1.12: only HemWeb's session was kept, so they continue there without their messages
    for (const [key, kind, name] of [['hemweb_chat', 'setup', 'Setup chat'], ['hemweb_assistant', 'assistant', 'AI assistant']]) {
      const row = x.prepare('SELECT value FROM settings WHERE key = ?').get(key);
      let st = null; try { st = row && JSON.parse(row.value); } catch { st = null; }
      if (st && st.sessionId) {
        const r = x.prepare('INSERT INTO ai_chats (kind, title, session_id) VALUES (?,?,?)').run(kind, name, st.sessionId);
        x.prepare("INSERT INTO ai_messages (chat_id, role, text) VALUES (?, 'error', ?)").run(r.lastInsertRowid, `Messages from before HemWeb CMS 1.12 were not kept (${st.messages || 0} messages). The AI still knows this conversation.`);
      }
    }
  },
};

const chatRow = (c) => c && { ...c, count: d().prepare("SELECT COUNT(*) n FROM ai_messages WHERE chat_id = ? AND role IN ('user','ai')").get(c.id).n };
function list() {
  return d().prepare(`SELECT c.*, (SELECT COUNT(*) FROM ai_messages m WHERE m.chat_id = c.id AND m.role IN ('user','ai')) count,
      (SELECT COUNT(*) FROM ai_messages m WHERE m.chat_id = c.id AND m.role = 'pending') pending FROM ai_chats c ORDER BY c.updated_at DESC, c.id DESC LIMIT 500`).all();
}
const get = (id) => chatRow(d().prepare('SELECT * FROM ai_chats WHERE id = ?').get(+id));
const messages = (id) => d().prepare('SELECT id, role, text, user_id, user_name, job, created_at FROM ai_messages WHERE chat_id = ? ORDER BY id').all(+id);
// the chat a new message goes to when none is picked: the newest of its kind
const latest = (kind) => chatRow(d().prepare('SELECT * FROM ai_chats WHERE kind = ? ORDER BY updated_at DESC, id DESC LIMIT 1').get(kind));
function create(kind, user) {
  const r = d().prepare('INSERT INTO ai_chats (kind, started_by) VALUES (?,?)').run(kind === 'setup' ? 'setup' : 'assistant', user ? user.id : null);
  return get(r.lastInsertRowid);
}
const touch = (id) => d().prepare("UPDATE ai_chats SET updated_at = datetime('now') WHERE id = ?").run(id);
function add(chatId, role, text, user, job = null) {
  const r = d().prepare('INSERT INTO ai_messages (chat_id, role, text, user_id, user_name, job) VALUES (?,?,?,?,?,?)')
    .run(chatId, role, String(text || '').slice(0, 100000), user ? user.id : null, user ? String(user.name || user.email || '') : '', job);
  if (role === 'user') d().prepare("UPDATE ai_chats SET title = CASE WHEN title = '' THEN ? ELSE title END WHERE id = ?").run(title(text), chatId);
  touch(chatId);
  return r.lastInsertRowid;
}
const setSession = (chatId, sessionId) => { if (sessionId) d().prepare('UPDATE ai_chats SET session_id = ? WHERE id = ?').run(String(sessionId).slice(0, 200), chatId); };
// a job finished: its pending row becomes the reply (once, also when two pages ask at the same time)
function settle(job, role, text, sessionId) {
  const row = d().prepare("SELECT id, chat_id FROM ai_messages WHERE job = ? AND role = 'pending'").get(job);
  if (!row) return null;
  d().prepare("UPDATE ai_messages SET role = ?, text = ?, created_at = datetime('now') WHERE id = ? AND role = 'pending'").run(role, String(text || '').slice(0, 100000), row.id);
  setSession(row.chat_id, sessionId);
  touch(row.chat_id);
  return row.chat_id;
}
const pendingJobs = () => d().prepare("SELECT job, chat_id FROM ai_messages WHERE role = 'pending' AND job IS NOT NULL").all();
const rename = (id, t) => d().prepare('UPDATE ai_chats SET title = ? WHERE id = ?').run(title(t), +id);

module.exports = { migration, list, get, messages, latest, create, add, setSession, settle, pendingJobs, rename };
