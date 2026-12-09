'use strict';
// Newsletter: subscribers and lists, a sign-up block for pages (double opt-in), and news campaigns designed with the
// email designer (a campaign's design is a mail template with the key campaign_<id>), sent in batches in the
// background with an unsubscribe link and the List-Unsubscribe headers mail programs show as a button.
const crypto = require('crypto');
const captcha = require('../../core/captcha');   // Integrations → Captcha (1.15.1)
const express = require('express');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const security = require('../../core/security');
const ui = require('../../core/ui-i18n');

const err = (status, message) => Object.assign(new Error(message), { status });
const d = () => db.get();
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]{2,}$/;
const tok = (n = 24) => crypto.randomBytes(n).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const STATUSES = ['pending', 'subscribed', 'unsubscribed'];
const CAMPAIGN_STATUSES = ['draft', 'scheduled', 'sending', 'paused', 'sent', 'canceled'];

const DEFAULTS = { rate_per_minute: 120, from_name: '', reply_to: '', double_opt_in: true };
const settings = () => ({ ...DEFAULTS, ...(db.getSetting('newsletter', {}) || {}) });
// the site's address for links in mails: the configured one, else the address the last visitor or admin used
// (campaigns are sent in the background, without a request of their own)
let seenBase = '';
function remember(req) { try { if (req && req.get && req.get('host')) seenBase = `${req.protocol}://${req.get('host')}`; } catch { /* no request */ } }
function baseUrl() {
  const site = db.getSetting('site', {}) || {};
  return (config.SITE_URL || site.public_url || seenBase || `http://localhost:${config.PORT}`).replace(/\/$/, '');
}
const siteLang = () => ((db.getSetting('site', {}) || {}).language || 'en');

// ---------- subscribers ----------
const subRow = (r) => r && { id: r.id, email: r.email, name: r.name, status: r.status, source: r.source, created_at: r.created_at, confirmed_at: r.confirmed_at, unsubscribed_at: r.unsubscribed_at,
  consent_text: r.consent_text, lists: d().prepare('SELECT list_id FROM news_memberships WHERE subscriber_id = ?').all(r.id).map((x) => x.list_id) };
const defaultList = () => d().prepare('SELECT * FROM news_lists ORDER BY is_default DESC, id LIMIT 1').get();
function setLists(id, lists) {
  const ids = [...new Set((lists || []).map(Number).filter((x) => d().prepare('SELECT 1 FROM news_lists WHERE id = ?').get(x)))];
  d().prepare('DELETE FROM news_memberships WHERE subscriber_id = ?').run(id);
  for (const l of ids) d().prepare('INSERT OR IGNORE INTO news_memberships (subscriber_id, list_id) VALUES (?,?)').run(id, l);
  return ids;
}
function addLists(id, lists) { for (const l of lists) d().prepare('INSERT OR IGNORE INTO news_memberships (subscriber_id, list_id) VALUES (?,?)').run(id, l); }

async function sendConfirm(sub, lang) {
  const mail = require('../mail');
  const t = tok();
  d().prepare("UPDATE news_subscribers SET confirm_hash = ?, confirm_expires = ? WHERE id = ?").run(sha(t), Date.now() + 7 * 24 * 3600e3, sub.id);
  return mail.send('newsletter_confirm', sub.email, { subscriber: { name: sub.name || '', email: sub.email }, confirm_url: `${baseUrl()}/newsletter/confirm?t=${t}` }, { force: true });
}

// subscribe (from the block, the shop or the admin). Double opt-in: pending until the link in the mail is used;
// an address that is already subscribed gets the extra lists without a new mail. Never tells whether an address
// was known (the same answer for every address).
async function subscribe({ email, name = '', lists = [], source = 'form', consent = '', ip = '', confirmed = false, lang }) {
  email = String(email || '').trim().toLowerCase().slice(0, 200);
  if (!EMAIL.test(email)) throw err(400, 'Enter a valid email address');
  name = String(name || '').trim().slice(0, 120);
  const listIds = lists.length ? lists : [(defaultList() || {}).id].filter(Boolean);
  let sub = d().prepare('SELECT * FROM news_subscribers WHERE email = ?').get(email);
  if (!sub) {
    const r = d().prepare(`INSERT INTO news_subscribers (email, name, status, token, source, ip, consent_text, consent_at, confirmed_at) VALUES (?,?,?,?,?,?,?, datetime('now'), ?)`)
      .run(email, name, confirmed ? 'subscribed' : 'pending', tok(), String(source).slice(0, 60), String(ip).slice(0, 60), String(consent).slice(0, 500), confirmed ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null);
    sub = d().prepare('SELECT * FROM news_subscribers WHERE id = ?').get(r.lastInsertRowid);
  } else {
    if (name && !sub.name) d().prepare('UPDATE news_subscribers SET name = ? WHERE id = ?').run(name, sub.id);
    if (sub.status !== 'subscribed') {
      d().prepare(`UPDATE news_subscribers SET status = ?, source = ?, consent_text = ?, consent_at = datetime('now'), ip = ?, unsubscribed_at = NULL, confirmed_at = ${confirmed ? "datetime('now')" : 'confirmed_at'} WHERE id = ?`)
        .run(confirmed ? 'subscribed' : 'pending', String(source).slice(0, 60), String(consent).slice(0, 500), String(ip).slice(0, 60), sub.id);
    }
    sub = d().prepare('SELECT * FROM news_subscribers WHERE id = ?').get(sub.id);
  }
  addLists(sub.id, listIds);
  if (sub.status === 'pending' && !confirmed) await sendConfirm(sub, lang).catch((e) => console.warn('[newsletter] confirm mail: ' + e.message));
  return subRow(sub);
}
function unsubscribe(sub, why = '') {
  if (!sub || sub.status === 'unsubscribed') return;
  d().prepare("UPDATE news_subscribers SET status = 'unsubscribed', unsubscribed_at = datetime('now'), unsub_reason = ? WHERE id = ?").run(String(why).slice(0, 100), sub.id);
}

// a shop customer ticked "send me news" (or unticked it on the account page)
async function fromShop({ email, name, on, verified }) {
  try {
    if (on) return await subscribe({ email, name, source: 'shop', consent: 'Shop: “Send me news and offers now and then”', confirmed: false });
    unsubscribe(d().prepare('SELECT * FROM news_subscribers WHERE email = ?').get(String(email || '').toLowerCase()), 'shop account');
  } catch (e) { console.warn('[newsletter] shop: ' + e.message); }
  return null;
}

// ---------- campaigns ----------
const campRow = (c) => {
  if (!c) return c;
  const t = d().prepare('SELECT id, subject, preheader FROM mail_templates WHERE key = ?').get('campaign_' + c.id);
  const counts = d().prepare("SELECT COUNT(*) total, SUM(status = 'sent' OR status = 'logged') sent, SUM(status = 'failed') failed, SUM(status = 'queued') queued FROM news_sends WHERE campaign_id = ?").get(c.id);
  return { ...c, list_ids: db.json.parse(c.list_ids, []), template_id: t ? t.id : null, subject: t ? t.subject : '', preheader: t ? t.preheader : '',
    stats: { total: counts.total || 0, sent: counts.sent || 0, failed: counts.failed || 0, queued: counts.queued || 0,
      unsubscribed: d().prepare('SELECT COUNT(*) n FROM news_subscribers WHERE unsub_campaign_id = ?').get(c.id).n } };
};
const audienceSql = (lists) => `SELECT DISTINCT s.* FROM news_subscribers s JOIN news_memberships m ON m.subscriber_id = s.id
  WHERE s.status = 'subscribed' AND m.list_id IN (${lists.map(() => '?').join(',') || 'NULL'})`;
const audience = (lists) => (lists.length ? d().prepare(audienceSql(lists)).all(...lists) : []);

// one message for one subscriber
function personal(c, t, sub) {
  const mail = require('../mail');
  const unsub = `${baseUrl()}/newsletter/unsubscribe?t=${sub.token}&c=${c.id}`;
  const web = `${baseUrl()}/newsletter/view/${c.id}?t=${sub.token}`;
  const vars = { site: mail.siteVars(), subscriber: { name: sub.name || '', first_name: String(sub.name || '').split(/\s+/)[0] || '', email: sub.email }, unsubscribe_url: unsub, webview_url: web };
  let html = mail.render(t.design, vars, { subject: t.subject, preheader: t.preheader });
  const lang = siteLang();
  if (!/\{\{\s*unsubscribe_url\s*\}\}/.test(JSON.stringify(t.design))) {
    const T = (x) => ui.t(lang, x);
    const foot = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:18px 24px 28px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:#6b7280">${security.esc(T('You receive this email because you subscribed to our newsletter.'))}<br><a href="${security.esc(unsub)}" style="color:#6b7280;text-decoration:underline">${security.esc(T('Unsubscribe'))}</a> · <a href="${security.esc(web)}" style="color:#6b7280;text-decoration:underline">${security.esc(T('View in your browser'))}</a></td></tr></table>`;
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, foot + '</body>') : html + foot;
  }
  return { subject: mail.fill(t.subject, vars, { raw: true }), html, unsub };
}

let working = false;
async function tick() {
  if (working) return;
  working = true;
  try {
    // scheduled campaigns whose time has come
    for (const c of d().prepare("SELECT * FROM news_campaigns WHERE status = 'scheduled' AND scheduled_at <= datetime('now')").all()) start(c);
    const c = d().prepare("SELECT * FROM news_campaigns WHERE status = 'sending' ORDER BY id LIMIT 1").get();
    if (!c) return;
    const t = require('../mail').loadTemplate('key', 'campaign_' + c.id);
    if (!t) { d().prepare("UPDATE news_campaigns SET status = 'canceled' WHERE id = ?").run(c.id); return; }
    const every = +process.env.HEMWEB_NEWS_TICK_MS || 5000;
    const batch = Math.max(1, Math.round((settings().rate_per_minute || 120) * every / 60000));
    const rows = d().prepare("SELECT ns.id, ns.subscriber_id FROM news_sends ns WHERE ns.campaign_id = ? AND ns.status = 'queued' ORDER BY ns.id LIMIT ?").all(c.id, batch);
    const s = settings();
    for (const r of rows) {
      const sub = d().prepare('SELECT * FROM news_subscribers WHERE id = ?').get(r.subscriber_id);
      if (!sub || sub.status !== 'subscribed') { d().prepare("UPDATE news_sends SET status = 'skipped' WHERE id = ?").run(r.id); continue; }
      const m = personal(c, t, sub);
      const out = await require('../mail').deliver({ to: sub.email, subject: m.subject, html: m.html, fromName: s.from_name || undefined, replyTo: s.reply_to || undefined, logAs: 'campaign:' + c.id,
        headers: { 'List-Unsubscribe': `<${m.unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', 'List-Id': `<newsletter.${new URL(baseUrl()).hostname}>`, Precedence: 'bulk' } });
      d().prepare("UPDATE news_sends SET status = ?, error = ?, sent_at = datetime('now') WHERE id = ?").run(out.status === 'skipped' ? 'failed' : out.status, String(out.error || '').slice(0, 300), r.id);
    }
    if (!d().prepare("SELECT 1 FROM news_sends WHERE campaign_id = ? AND status = 'queued'").get(c.id)) {
      d().prepare("UPDATE news_campaigns SET status = 'sent', finished_at = datetime('now') WHERE id = ? AND status = 'sending'").run(c.id);
    }
  } catch (e) { console.error('[newsletter] ' + e.message); }
  finally { working = false; }
}
// queues the audience and starts sending
function start(c) {
  const lists = db.json.parse(c.list_ids, []);
  const subs = audience(lists);
  const ins = d().prepare("INSERT OR IGNORE INTO news_sends (campaign_id, subscriber_id, email, status) VALUES (?,?,?,'queued')");
  d().transaction(() => { for (const s of subs) ins.run(c.id, s.id, s.email); })();
  d().prepare("UPDATE news_campaigns SET status = 'sending', started_at = COALESCE(started_at, datetime('now')) WHERE id = ?").run(c.id);
}

// ---------- the sign-up block ----------
function listOptions() { return d().prepare('SELECT id, name, description FROM news_lists WHERE public = 1 ORDER BY id').all(); }
const forms = () => require('../forms');

const BLOCKS = {
  newsletter: {
    label: 'Newsletter sign-up', icon: 'mail', group: 'Content', description: 'A form for visitors to subscribe to your newsletter (with a confirmation email)',
    fields: [
      { name: 'title', type: 'text', label: 'Heading' },
      { name: 'lead', type: 'textarea', label: 'Intro' },
      { name: 'show_name', type: 'checkbox', label: 'Ask for a name' },
      { name: 'choose', type: 'checkbox', label: 'Visitors choose which lists (otherwise the default list)' },
      { name: 'button_text', type: 'text', label: 'Button text' },
      { name: 'consent', type: 'textarea', label: 'Consent text next to the checkbox' },
      { name: 'privacy_url', type: 'text', label: 'Privacy statement page (optional)' },
      { name: 'layout', type: 'select', label: 'Layout', options: [['band', 'Band (form next to the text)'], ['card', 'Card'], ['inline', 'One line (email and button)']], default: 'band' },
      { name: 'tone', type: 'select', label: 'Background', options: [['light', 'Light'], ['slab', 'Grey slab (diagonal)'], ['dark', 'Dark']], default: 'light' },
    ],
    defaults: { title: 'Stay up to date', lead: 'News, tips and offers in your inbox now and then. Unsubscribe whenever you like.', show_name: false, choose: false, button_text: 'Subscribe',
      consent: 'Yes, send me the newsletter. I can unsubscribe at any time.', privacy_url: '', layout: 'band', tone: 'light' },
    render(dd, ctx) {
      const { f, h, edit } = ctx;
      const T = (x) => ctx.t(x);
      const lists = dd.choose ? listOptions() : [];
      const id = 'hwn-' + crypto.randomBytes(3).toString('hex');
      const field = (name, label, input) => `<div class="hw-field hw-field--full" data-field="${name}"><label for="${id}-${name}">${label}</label>${input}</div>`;
      const formHtml = `<form class="hw-form b-news__form" id="${id}" action="/newsletter/subscribe" method="post" data-hw-form data-captcha="newsletter" novalidate>
    <div class="hw-form__grid">
      ${dd.show_name ? field('name', T('Name'), `<input id="${id}-name" name="name" autocomplete="name">`) : ''}
      ${field('email', T('Email address') + '<span class="hw-req" aria-hidden="true">*</span>', `<input id="${id}-email" type="email" name="email" autocomplete="email" required${dd.layout === 'inline' ? ` placeholder="${h.esc(T('Your email address'))}"` : ''}>`)}
      ${lists.length > 1 ? `<div class="hw-field hw-field--full" data-field="lists"><fieldset><legend>${T('What would you like to receive?')}</legend>${lists.map((l, i) => `<label class="hw-check"><input type="checkbox" name="lists[]" value="${l.id}"${i === 0 ? ' checked' : ''}><span>${h.esc(l.name)}${l.description ? ` <small>${h.esc(l.description)}</small>` : ''}</span></label>`).join('')}</fieldset></div>` : ''}
      <div class="hw-field hw-field--full hw-field--consent" data-field="consent"><label class="hw-check"><input type="checkbox" name="consent" value="yes" required><span${f('consent', 'textarea')}>${h.esc(dd.consent || T('Yes, send me the newsletter. I can unsubscribe at any time.'))}${dd.privacy_url ? ` <a href="${h.esc(dd.privacy_url)}">${T('Privacy statement')}</a>` : ''}</span></label></div>
    </div>
    <div class="hw-hp" aria-hidden="true"><label>${T('Leave this field empty')} <input type="text" name="website_url" tabindex="-1" autocomplete="off"></label></div>
    <input type="hidden" name="_t" value="${edit ? '' : forms().token()}"><input type="hidden" name="_lang" value="${h.esc(ui.norm(ctx.lang))}"><input type="hidden" name="consent_text" value="${h.esc(dd.consent || '')}">
    <div class="hw-form__foot"><button type="submit" class="btn btn-red"${f('button_text')}>${h.esc(dd.button_text || T('Subscribe'))}</button><p class="hw-form__status" data-form-status role="alert"></p></div>
  </form>`;
      const tone = dd.tone === 'slab' ? ' sec-slab' : dd.tone === 'dark' ? ' sec-dark' : '';
      return `<section class="sec b-news b-news--${['card', 'inline'].includes(dd.layout) ? dd.layout : 'band'}${tone}"><div class="wrap${dd.layout === 'card' ? ' wrap-narrow' : ''}">
  <div class="b-news__grid${dd.layout === 'card' ? ' card' : ''}">
    <div class="b-news__text">
      ${dd.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(dd.title)}</h2>` : ''}
      ${dd.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${h.esc(dd.lead)}</p>` : ''}
    </div>
    <div class="b-news__main">${formHtml}</div>
  </div>
</div></section>`;
    },
  },
};

// ---------- mail templates of the module ----------
const header = { type: 'header', data: { title: '{{site.name}}', bg: '#17191E' } };
const footer = { type: 'footer', data: { text: '{{site.name}} · {{site.address}}\n{{site.email}}' } };
const MAIL_SEED = [
  { key: 'newsletter_confirm', name: 'Newsletter: confirm subscription', description: 'Sent when someone subscribes, with the link that confirms the subscription (double opt-in).',
    subject: 'Please confirm your subscription', preheader: 'One click and you are subscribed to the {{site.name}} newsletter.',
    variables: ['subscriber.name', 'subscriber.email', 'confirm_url'],
    sample: { subscriber: { name: 'Sanne de Vries', email: 'sanne@example.com' }, confirm_url: 'https://example.com/newsletter/confirm?t=…' },
    blocks: [header, { type: 'heading', data: { text: 'Confirm your subscription' } },
      { type: 'text', data: { html: '<p>Thank you for subscribing to the newsletter of <strong>{{site.name}}</strong>. Please confirm your email address with the button below.</p>' } },
      { type: 'button', data: { button: { label: 'Yes, subscribe me', url: '{{confirm_url}}' } } },
      { type: 'text', data: { html: '<p>Did you not subscribe? Then you can ignore this e-mail; you will not receive anything.</p>' } }, footer] },
  { key: 'webmail_letter', name: 'Webmail: letter in the house style', description: 'A template for messages from Webmail: your text goes where {{message}} is.',
    subject: '', preheader: '', variables: ['message', 'recipient.name', 'recipient.email', 'sender.name', 'sender.email'],
    sample: { message: '<p>Hello Sanne,</p><p>Thank you for your call this morning. Here is the quote we discussed.</p><p>Kind regards,<br>Mark</p>', recipient: { name: 'Sanne de Vries', email: 'sanne@example.com' }, sender: { name: 'Mark', email: 'mark@example.com' } },
    blocks: [header, { type: 'text', data: { html: '{{message}}' } }, footer] },
];

module.exports = {
  id: 'newsletter', name: 'Newsletter', version: '1.0.0',
  description: 'Subscribers and lists, a sign-up block with confirmation by email, and news campaigns designed in the email designer.',
  permissions: { 'newsletter.manage': 'Manage subscribers and send news campaigns' },
  admin: [
    { id: 'campaigns', label: 'Campaigns', icon: 'send', perm: 'newsletter.manage', group: 'Mail', order: 59.4 },
    { id: 'subscribers', label: 'Subscribers', icon: 'users', perm: 'newsletter.manage', group: 'Mail', order: 59.5 },
  ],
  crossSiteAllowed: [/^\/newsletter\/unsubscribe$/],
  migrations: [{
    id: 'newsletter_001_initial', version: '1.11.0', order: 30, description: 'Newsletter: subscribers, lists, sign-up block and news campaigns',
    up(d1) {
      d1.exec(`
        CREATE TABLE news_lists (id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', public INTEGER NOT NULL DEFAULT 1, is_default INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE news_subscribers (
          id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', token TEXT NOT NULL UNIQUE,
          confirm_hash TEXT, confirm_expires INTEGER, source TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', consent_text TEXT NOT NULL DEFAULT '', consent_at TEXT,
          confirmed_at TEXT, unsubscribed_at TEXT, unsub_reason TEXT, unsub_campaign_id INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE INDEX news_subscribers_status ON news_subscribers(status);
        CREATE TABLE news_memberships (subscriber_id INTEGER NOT NULL REFERENCES news_subscribers(id) ON DELETE CASCADE, list_id INTEGER NOT NULL REFERENCES news_lists(id) ON DELETE CASCADE,
          PRIMARY KEY (subscriber_id, list_id));
        CREATE TABLE news_campaigns (id INTEGER PRIMARY KEY, name TEXT NOT NULL, list_ids TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft',
          scheduled_at TEXT, started_at TEXT, finished_at TEXT, created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE news_sends (id INTEGER PRIMARY KEY, campaign_id INTEGER NOT NULL REFERENCES news_campaigns(id) ON DELETE CASCADE, subscriber_id INTEGER NOT NULL,
          email TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', error TEXT NOT NULL DEFAULT '', sent_at TEXT, UNIQUE (campaign_id, subscriber_id));
        CREATE INDEX news_sends_queue ON news_sends(campaign_id, status);
      `);
      const lang = (() => { try { return (JSON.parse((d1.prepare("SELECT value FROM settings WHERE key = 'site'").get() || {}).value) || {}).language || 'en'; } catch { return 'en'; } })();
      d1.prepare('INSERT INTO news_lists (name, description, public, is_default) VALUES (?,?,1,1)').run(ui.t(lang, 'Newsletter'), '');
      const mail = require('../mail');
      for (const t of MAIL_SEED) mail.addTemplate(d1, t);
      // whoever may change email templates also manages the newsletter
      for (const r of d1.prepare('SELECT id, permissions FROM roles').all()) {
        const p = JSON.parse(r.permissions || '[]');
        if (p.includes('mail.templates') && !p.includes('newsletter.manage')) { p.push('newsletter.manage'); d1.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(p), r.id); }
      }
    },
  }],
  blocks: BLOCKS,
  subscribe, unsubscribe, fromShop, tick, personal, settings,

  setup({ app, api, gate, render, live }) {
    const flush = (key) => Promise.resolve(live && live.flush ? live.flush(key) : null).catch(() => {});
    const perm0 = rbac.requirePerm('newsletter.manage');
    const perm = (req, res, next) => { remember(req); perm0(req, res, next); };
    perm.perms = perm0.perms;   // the API reference shows the permission (core/apidocs.js)
    const mail = require('../mail');

    // ================= admin: lists =================
    api.get('/newsletter/lists', gate, perm, (_req, res) => res.json({ lists: d().prepare(`SELECT l.*, (SELECT COUNT(*) FROM news_memberships m JOIN news_subscribers s ON s.id = m.subscriber_id WHERE m.list_id = l.id AND s.status = 'subscribed') subscribers FROM news_lists l ORDER BY l.id`).all().map((l) => ({ ...l, public: !!l.public, is_default: !!l.is_default })) }));
    const listInput = (b) => {
      const name = String(b.name || '').trim().slice(0, 80);
      if (!name) throw err(400, 'Give the list a name');
      return { name, description: String(b.description || '').trim().slice(0, 200), public: b.public === false ? 0 : 1 };
    };
    api.post('/newsletter/lists', gate, perm, (req, res, next) => {
      try { const l = listInput(req.body || {}); const r = d().prepare('INSERT INTO news_lists (name, description, public) VALUES (@name, @description, @public)').run(l); res.status(201).json({ list: d().prepare('SELECT * FROM news_lists WHERE id = ?').get(r.lastInsertRowid) }); } catch (e) { next(e); }
    });
    api.put('/newsletter/lists/:id', gate, perm, (req, res, next) => {
      try {
        const l = listInput(req.body || {});
        d().prepare('UPDATE news_lists SET name = @name, description = @description, public = @public WHERE id = @id').run({ ...l, id: +req.params.id });
        if (req.body.is_default) { d().prepare('UPDATE news_lists SET is_default = 0').run(); d().prepare('UPDATE news_lists SET is_default = 1 WHERE id = ?').run(+req.params.id); }
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
    api.delete('/newsletter/lists/:id', gate, perm, (req, res, next) => {
      try {
        if (d().prepare('SELECT COUNT(*) n FROM news_lists').get().n <= 1) throw err(400, 'Keep at least one list');
        d().prepare('DELETE FROM news_lists WHERE id = ?').run(+req.params.id);
        if (!d().prepare('SELECT 1 FROM news_lists WHERE is_default = 1').get()) d().prepare('UPDATE news_lists SET is_default = 1 WHERE id = (SELECT MIN(id) FROM news_lists)').run();
        res.json({ ok: true });
      } catch (e) { next(e); }
    });

    // ================= admin: subscribers =================
    api.get('/newsletter/subscribers', gate, perm, (req, res) => {
      const where = [], args = [];
      if (STATUSES.includes(req.query.status)) { where.push('s.status = ?'); args.push(req.query.status); }
      if (req.query.list) { where.push('EXISTS (SELECT 1 FROM news_memberships m WHERE m.subscriber_id = s.id AND m.list_id = ?)'); args.push(+req.query.list); }
      if (req.query.q) { where.push('(s.email LIKE ? OR s.name LIKE ?)'); const q = `%${String(req.query.q).slice(0, 80)}%`; args.push(q, q); }
      const rows = d().prepare(`SELECT s.* FROM news_subscribers s ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.id DESC LIMIT 2000`).all(...args);
      const counts = Object.fromEntries(d().prepare('SELECT status, COUNT(*) n FROM news_subscribers GROUP BY status').all().map((r) => [r.status, r.n]));
      res.json({ subscribers: rows.map(subRow), counts });
    });
    api.post('/newsletter/subscribers', gate, perm, async (req, res, next) => {
      try {
        const b = req.body || {};
        // added by hand: either the person already agreed (and the owner says so), or they get the confirmation mail
        const sub = await subscribe({ email: b.email, name: b.name, lists: (b.lists || []).map(Number), source: 'admin:' + (req.user.email || req.user.id), consent: b.confirmed ? `Added by ${req.user.name || req.user.email}: permission given` : '', confirmed: !!b.confirmed });
        res.status(201).json({ subscriber: sub });
      } catch (e) { next(e); }
    });
    api.put('/newsletter/subscribers/:id', gate, perm, (req, res, next) => {
      try {
        const s = d().prepare('SELECT * FROM news_subscribers WHERE id = ?').get(+req.params.id);
        if (!s) throw err(404, 'Subscriber not found');
        const b = req.body || {};
        if (b.name !== undefined) d().prepare('UPDATE news_subscribers SET name = ? WHERE id = ?').run(String(b.name).trim().slice(0, 120), s.id);
        if (Array.isArray(b.lists)) setLists(s.id, b.lists);
        if (b.status === 'unsubscribed') unsubscribe(s, 'admin');
        if (b.status === 'subscribed' && s.status !== 'subscribed') {
          if (!b.confirmed) throw err(400, 'Only subscribe someone who gave permission: tick that they did, or let them subscribe themselves');
          d().prepare("UPDATE news_subscribers SET status = 'subscribed', confirmed_at = datetime('now'), unsubscribed_at = NULL, consent_text = ?, consent_at = datetime('now') WHERE id = ?").run(`Re-subscribed by ${req.user.name || req.user.email}: permission given`, s.id);
        }
        res.json({ subscriber: subRow(d().prepare('SELECT * FROM news_subscribers WHERE id = ?').get(s.id)) });
      } catch (e) { next(e); }
    });
    api.post('/newsletter/subscribers/:id/confirm-again', gate, perm, async (req, res, next) => {
      try {
        const s = d().prepare('SELECT * FROM news_subscribers WHERE id = ?').get(+req.params.id);
        if (!s || s.status !== 'pending') throw err(400, 'Only waiting subscribers get the confirmation mail again');
        const r = await sendConfirm(s);
        res.json({ ok: true, status: r.status });
      } catch (e) { next(e); }
    });
    api.delete('/newsletter/subscribers/:id', gate, perm, (req, res) => {
      const s = d().prepare('SELECT email FROM news_subscribers WHERE id = ?').get(+req.params.id);
      d().prepare('DELETE FROM news_subscribers WHERE id = ?').run(+req.params.id);
      if (s) security.audit('newsletter_subscriber_deleted', { userId: req.user.id, email: req.user.email, ip: req.ip, detail: s.email });
      res.json({ ok: true });
    });
    // CSV import: email[,name] per line. Without "permission given" everyone gets the confirmation mail.
    api.post('/newsletter/import', gate, perm, async (req, res, next) => {
      try {
        const b = req.body || {};
        const lines = String(b.csv || '').split(/\r?\n/).slice(0, 10000);
        const lists = (b.lists || []).map(Number);
        let added = 0, skipped = 0;
        const bad = [];
        for (const line of lines) {
          const cells = line.split(/[;,\t]/).map((x) => x.trim().replace(/^"|"$/g, ''));
          if (!cells[0] || /^e-?mail/i.test(cells[0])) continue;
          if (!EMAIL.test(cells[0])) { bad.push(cells[0]); continue; }
          const known = d().prepare('SELECT status FROM news_subscribers WHERE email = ?').get(cells[0].toLowerCase());
          if (known && known.status === 'unsubscribed') { skipped++; continue; } // someone who left is never put back by an import
          await subscribe({ email: cells[0], name: cells[1] || '', lists, source: 'import', consent: b.confirmed ? `Imported by ${req.user.name || req.user.email}: permission given` : '', confirmed: !!b.confirmed });
          added++;
        }
        res.json({ added, skipped, invalid: bad.slice(0, 20), invalid_count: bad.length });
      } catch (e) { next(e); }
    });
    api.get('/newsletter/export.csv', gate, perm, (req, res) => {
      const rows = d().prepare('SELECT * FROM news_subscribers ORDER BY id').all();
      const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="subscribers.csv"');
      res.send('﻿' + ['email,name,status,lists,source,created_at,confirmed_at,unsubscribed_at,consent'].concat(rows.map((r) => {
        const lists = d().prepare('SELECT l.name FROM news_memberships m JOIN news_lists l ON l.id = m.list_id WHERE m.subscriber_id = ?').all(r.id).map((x) => x.name).join('|');
        return [r.email, r.name, r.status, lists, r.source, r.created_at, r.confirmed_at, r.unsubscribed_at, r.consent_text].map(q).join(',');
      })).join('\n'));
    });

    // ================= admin: campaigns =================
    api.get('/newsletter/campaigns', gate, perm, (_req, res) => res.json({ campaigns: d().prepare('SELECT * FROM news_campaigns ORDER BY id DESC').all().map(campRow), settings: settings() }));
    api.get('/newsletter/campaigns/:id', gate, perm, (req, res, next) => {
      try {
        const c = campRow(d().prepare('SELECT * FROM news_campaigns WHERE id = ?').get(+req.params.id));
        if (!c) throw err(404, 'Campaign not found');
        res.json({ campaign: c, audience: audience(c.list_ids).length, failures: d().prepare("SELECT email, error FROM news_sends WHERE campaign_id = ? AND status = 'failed' LIMIT 50").all(c.id) });
      } catch (e) { next(e); }
    });
    api.post('/newsletter/campaigns', gate, perm, (req, res, next) => {
      try {
        const b = req.body || {};
        const name = String(b.name || '').trim().slice(0, 120);
        if (!name) throw err(400, 'Give the campaign a name');
        const lists = (b.list_ids || [(defaultList() || {}).id]).map(Number).filter(Boolean);
        const r = d().prepare('INSERT INTO news_campaigns (name, list_ids, created_by) VALUES (?,?,?)').run(name, JSON.stringify(lists), req.user.id);
        const id = r.lastInsertRowid;
        const src = b.copy_from ? mail.loadTemplate('id', +b.copy_from) : null;
        const lang = siteLang();
        const design = src ? { settings: src.design.settings, blocks: src.design.blocks.map((x) => ({ ...x, id: null })) } : ui.deep(lang, { settings: {}, blocks: [
          { type: 'header', data: { title: '{{site.name}}' } }, { type: 'heading', data: { text: name } },
          { type: 'text', data: { html: '<p>Hello {{subscriber.first_name}},</p><p>Write your news here.</p>' } },
          { type: 'button', data: { button: { label: 'Read more', url: baseUrl() } } }, { type: 'footer', data: {} }] });
        d().prepare('INSERT INTO mail_templates (key, name, description, subject, preheader, design, variables, sample, system) VALUES (?,?,?,?,?,?,?,?,0)')
          .run('campaign_' + id, name, 'News campaign', String(b.subject || name).slice(0, 200), '', JSON.stringify(mail.normalizeDesign(design)),
            JSON.stringify(['subscriber.name', 'subscriber.first_name', 'subscriber.email', 'unsubscribe_url', 'webview_url']), JSON.stringify({ subscriber: { name: 'Sanne de Vries', first_name: 'Sanne', email: 'sanne@example.com' }, unsubscribe_url: '#', webview_url: '#' }));
        res.status(201).json({ campaign: campRow(d().prepare('SELECT * FROM news_campaigns WHERE id = ?').get(id)) });
      } catch (e) { next(e); }
    });
    const editable = (id) => {
      const c = d().prepare('SELECT * FROM news_campaigns WHERE id = ?').get(+id);
      if (!c) throw err(404, 'Campaign not found');
      return c;
    };
    api.put('/newsletter/campaigns/:id', gate, perm, (req, res, next) => {
      try {
        const c = editable(req.params.id), b = req.body || {};
        if (!['draft', 'scheduled', 'paused'].includes(c.status) && (b.list_ids || b.subject !== undefined)) throw err(400, 'This campaign has been sent; make a copy to change it');
        if (b.name !== undefined) { const n = String(b.name).trim().slice(0, 120); if (!n) throw err(400, 'Give the campaign a name'); d().prepare("UPDATE news_campaigns SET name = ?, updated_at = datetime('now') WHERE id = ?").run(n, c.id); d().prepare('UPDATE mail_templates SET name = ? WHERE key = ?').run(n, 'campaign_' + c.id); }
        if (Array.isArray(b.list_ids)) d().prepare('UPDATE news_campaigns SET list_ids = ? WHERE id = ?').run(JSON.stringify(b.list_ids.map(Number).filter(Boolean)), c.id);
        if (b.subject !== undefined) d().prepare('UPDATE mail_templates SET subject = ? WHERE key = ?').run(String(b.subject).slice(0, 200), 'campaign_' + c.id);
        if (b.preheader !== undefined) d().prepare('UPDATE mail_templates SET preheader = ? WHERE key = ?').run(String(b.preheader).slice(0, 200), 'campaign_' + c.id);
        res.json({ campaign: campRow(d().prepare('SELECT * FROM news_campaigns WHERE id = ?').get(c.id)) });
      } catch (e) { next(e); }
    });
    api.post('/newsletter/campaigns/:id/test', gate, perm, async (req, res, next) => {
      try {
        const c = editable(req.params.id);
        await flush('mail:' + campRow(c).template_id);
        const t = mail.loadTemplate('key', 'campaign_' + c.id);
        const to = String((req.body && req.body.to) || req.user.email).trim();
        if (!EMAIL.test(to)) throw err(400, 'Enter a valid email address');
        const fake = { id: 0, email: to, name: req.user.name || '', token: 'test' };
        const m = personal(c, t, fake);
        const out = await mail.deliver({ to, subject: '[Test] ' + m.subject, html: m.html, logAs: 'campaign:' + c.id + ':test' });
        if (out.status === 'failed') throw err(400, 'Sending failed: ' + out.error);
        res.json({ ok: true, status: out.status });
      } catch (e) { next(e); }
    });
    api.post('/newsletter/campaigns/:id/send', gate, perm, async (req, res, next) => {
      try {
        const c = campRow(editable(req.params.id));
        if (!['draft', 'scheduled'].includes(c.status)) throw err(400, 'This campaign has already been sent');
        if (!c.subject.trim()) throw err(400, 'Give the campaign a subject');
        if (!c.list_ids.length) throw err(400, 'Choose who receives it');
        if (!audience(c.list_ids).length) throw err(400, 'Nobody is subscribed to these lists yet');
        await flush('mail:' + c.template_id);
        const at = req.body && req.body.at ? new Date(req.body.at) : null;
        if (at && !Number.isNaN(+at) && +at > Date.now() + 60e3) {
          d().prepare("UPDATE news_campaigns SET status = 'scheduled', scheduled_at = ? WHERE id = ?").run(at.toISOString().slice(0, 19).replace('T', ' '), c.id);
        } else start(d().prepare('SELECT * FROM news_campaigns WHERE id = ?').get(c.id));
        security.audit('newsletter_campaign_send', { userId: req.user.id, email: req.user.email, ip: req.ip, detail: `${c.name} (${c.id})` });
        setImmediate(() => tick());
        res.json({ campaign: campRow(d().prepare('SELECT * FROM news_campaigns WHERE id = ?').get(c.id)) });
      } catch (e) { next(e); }
    });
    for (const [action, from, to] of [['pause', ['sending'], 'paused'], ['resume', ['paused'], 'sending'], ['cancel', ['scheduled', 'sending', 'paused'], 'canceled'], ['unschedule', ['scheduled'], 'draft']]) {
      api.post(`/newsletter/campaigns/:id/${action}`, gate, perm, (req, res, next) => {
        try {
          const c = editable(req.params.id);
          if (!from.includes(c.status)) throw err(400, 'Not possible in this state');
          d().prepare(`UPDATE news_campaigns SET status = ?${to === 'draft' ? ', scheduled_at = NULL' : ''} WHERE id = ?`).run(to, c.id);
          if (to === 'canceled') d().prepare("UPDATE news_sends SET status = 'skipped' WHERE campaign_id = ? AND status = 'queued'").run(c.id);
          res.json({ campaign: campRow(d().prepare('SELECT * FROM news_campaigns WHERE id = ?').get(c.id)) });
        } catch (e) { next(e); }
      });
    }
    api.post('/newsletter/campaigns/:id/duplicate', gate, perm, (req, res, next) => {
      try {
        const c = campRow(editable(req.params.id));
        const r = d().prepare('INSERT INTO news_campaigns (name, list_ids, created_by) VALUES (?,?,?)').run(`${c.name} (copy)`.slice(0, 120), JSON.stringify(c.list_ids), req.user.id);
        const t = mail.loadTemplate('key', 'campaign_' + c.id);
        d().prepare('INSERT INTO mail_templates (key, name, description, subject, preheader, design, variables, sample, system) SELECT ?, ?, description, subject, preheader, design, variables, sample, 0 FROM mail_templates WHERE id = ?')
          .run('campaign_' + r.lastInsertRowid, `${c.name} (copy)`.slice(0, 120), t.id);
        res.status(201).json({ campaign: campRow(d().prepare('SELECT * FROM news_campaigns WHERE id = ?').get(r.lastInsertRowid)) });
      } catch (e) { next(e); }
    });
    api.delete('/newsletter/campaigns/:id', gate, perm, (req, res, next) => {
      try {
        const c = editable(req.params.id);
        if (['sending', 'scheduled'].includes(c.status)) throw err(400, 'Cancel the campaign first');
        d().prepare('DELETE FROM news_campaigns WHERE id = ?').run(c.id);
        const tid = campRow(c).template_id;
        d().prepare('DELETE FROM mail_templates WHERE key = ?').run('campaign_' + c.id);
        if (live && live.drop && tid) live.drop('mail:' + tid, 'This campaign was deleted');
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
    api.get('/newsletter/settings', gate, perm, (_req, res) => res.json({ settings: settings() }));
    api.put('/newsletter/settings', gate, perm, (req, res, next) => {
      try {
        const b = req.body || {}, cur = settings();
        const next_ = { ...cur };
        if (b.rate_per_minute !== undefined) { const n = Math.round(+b.rate_per_minute); if (!(n >= 1 && n <= 2000)) throw err(400, 'Sending speed: 1 to 2000 emails a minute'); next_.rate_per_minute = n; }
        if (b.from_name !== undefined) next_.from_name = String(b.from_name).trim().slice(0, 80);
        if (b.reply_to !== undefined) { const v = String(b.reply_to).trim(); if (v && !EMAIL.test(v)) throw err(400, 'Reply-to: enter a valid email address'); next_.reply_to = v; }
        db.setSetting('newsletter', next_);
        res.json({ settings: next_ });
      } catch (e) { next(e); }
    });

    // ================= public =================
    const pub = express.Router();
    pub.use(gate);
    pub.use((req, _res, next) => { remember(req); next(); });
    pub.use(express.json({ limit: '20kb' }));
    pub.use(express.urlencoded({ extended: false, limit: '20kb' }));
    const page = (req, res, title, body, status = 200) => { render.custom(req, res, { title, noindex: true, status, html: `<section class="sec"><div class="wrap wrap-narrow news-page"><h1>${security.esc(title)}</h1>${body}</div></section>` }); };

    pub.post('/subscribe', async (req, res, next) => {
      const lang = ui.fromReq(req), T = (x) => ui.t(lang, x);
      const json = (req.get('accept') || '').includes('application/json');
      try {
        const b = req.body || {};
        const ok = { ok: true, message: T('Almost done: check your inbox and confirm your subscription with the link we sent you.') };
        const age = forms().tokenAge(b._t);
        if (b.website_url || age === null) { security.audit('newsletter_spam', { ip: req.ip, reason: b.website_url ? 'honeypot' : 'token' }); return json ? res.json(ok) : page(req, res, T('Thank you'), `<p>${security.esc(ok.message)}</p>`); }
        if (age < 2000) throw err(400, T('That was quick! Please wait a moment and send the form again.'));
        { const c = await captcha.check(req, 'newsletter'); if (!c.ok) throw err(c.status, c.error); }
        const t = security.throttle('newsletter:' + req.ip, 6, 15 * 60 * 1000);
        if (t.blocked) throw err(429, T('Too many requests. Please try again later.'));
        const fields = {};
        const email = String(b.email || '').trim();
        if (!EMAIL.test(email)) fields.email = T('Enter a valid email address');
        if (b.consent !== 'yes' && b.consent !== true && b.consent !== 'on') fields.consent = T('Tick the box to subscribe');
        let lists = [].concat(b['lists[]'] || b.lists || []).map(Number).filter((x) => d().prepare('SELECT 1 FROM news_lists WHERE id = ? AND public = 1').get(x));
        if (Array.isArray(b.lists) && !lists.length) fields.lists = T('Choose at least one');
        if (Object.keys(fields).length) return res.status(400).json({ error: T('Please check the marked fields.'), fields });
        t.hit();
        const site = db.getSetting('site', {}) || {};
        await subscribe({ email, name: b.name, lists, source: 'form', ip: req.ip, consent: `${String(b.consent_text || '').slice(0, 300) || 'Newsletter sign-up form'} · ${req.get('referer') || site.name || ''}`.slice(0, 500), lang });
        return json ? res.json(ok) : page(req, res, T('Thank you'), `<p>${security.esc(ok.message)}</p>`);
      } catch (e) {
        if (json) return res.status(e.status || 500).json({ error: e.status ? e.message : T('Something went wrong. Please try again.') });
        next(e);
      }
    });
    pub.get('/confirm', (req, res) => {
      const lang = ui.fromReq(req), T = (x) => ui.t(lang, x);
      const t = String(req.query.t || '');
      const s = t && d().prepare('SELECT * FROM news_subscribers WHERE confirm_hash = ?').get(sha(t));
      if (!s || s.confirm_expires < Date.now()) return page(req, res, T('This link has expired'), `<p>${T('Subscribe again with the form on our website; you will get a new link.')}</p>`, 400);
      d().prepare("UPDATE news_subscribers SET status = 'subscribed', confirmed_at = datetime('now'), confirm_hash = NULL, confirm_expires = NULL, unsubscribed_at = NULL WHERE id = ?").run(s.id);
      page(req, res, T('You are subscribed'), `<p>${T('Thank you for confirming. You will receive our newsletter at {}.').replace('{}', security.esc(s.email))}</p><p><a class="btn btn-red" href="/">${T('Back to the website')}</a></p>`);
    });
    const bySubToken = (t) => (t && /^[\w-]{20,64}$/.test(t) ? d().prepare('SELECT * FROM news_subscribers WHERE token = ?').get(t) : null);
    pub.get('/unsubscribe', (req, res) => {
      const lang = ui.fromReq(req), T = (x) => ui.t(lang, x);
      const s = bySubToken(String(req.query.t || ''));
      if (!s) return page(req, res, T('Unsubscribe'), `<p>${T('This link is not valid (any more).')}</p>`, 404);
      if (s.status === 'unsubscribed') return page(req, res, T('You are unsubscribed'), `<p>${T('{} no longer receives our newsletter.').replace('{}', security.esc(s.email))}</p>`);
      // a button, not the link itself: mail scanners that open links must not unsubscribe anyone
      page(req, res, T('Unsubscribe'), `<p>${T('Do you no longer want to receive our newsletter at {}?').replace('{}', security.esc(s.email))}</p>
<form method="post" action="/newsletter/unsubscribe?t=${encodeURIComponent(s.token)}${req.query.c ? '&c=' + (+req.query.c) : ''}"><button class="btn btn-red">${T('Yes, unsubscribe me')}</button></form>`);
    });
    // the button above, and one-click unsubscribe from mail programs (RFC 8058: POST with List-Unsubscribe=One-Click)
    pub.post('/unsubscribe', (req, res) => {
      const lang = ui.fromReq(req), T = (x) => ui.t(lang, x);
      const s = bySubToken(String(req.query.t || ''));
      if (!s) return res.status(404).end();
      if (s.status !== 'unsubscribed') {
        unsubscribe(s, (req.body && req.body['List-Unsubscribe']) === 'One-Click' ? 'one-click' : 'link');
        if (req.query.c) d().prepare('UPDATE news_subscribers SET unsub_campaign_id = ? WHERE id = ?').run(+req.query.c, s.id);
      }
      if ((req.body && req.body['List-Unsubscribe']) === 'One-Click') return res.status(200).end();
      page(req, res, T('You are unsubscribed'), `<p>${T('{} no longer receives our newsletter.').replace('{}', security.esc(s.email))}</p>`);
    });
    pub.get('/view/:id', (req, res) => {
      const s = bySubToken(String(req.query.t || ''));
      const c = d().prepare("SELECT * FROM news_campaigns WHERE id = ? AND status IN ('sending','sent','paused')").get(+req.params.id);
      const t = c && mail.loadTemplate('key', 'campaign_' + c.id);
      if (!s || !c || !t) return res.status(404).type('text').send('Not found');
      res.set('Cache-Control', 'private, no-store').set('Content-Security-Policy', "default-src 'none'; img-src * data:; style-src 'unsafe-inline'; font-src * data:").type('html').send(personal(c, t, s).html);
    });
    app.use('/newsletter', pub);

    const every = +process.env.HEMWEB_NEWS_TICK_MS || 5000;
    setInterval(() => tick(), every).unref();
  },
};
