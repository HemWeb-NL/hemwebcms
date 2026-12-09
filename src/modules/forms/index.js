'use strict';
// Forms: build forms in the CMS (with a ready-made contact form), place them with the Form block,
// store submissions and send a notification (and optionally a confirmation) by email.
const crypto = require('crypto');
const express = require('express');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const security = require('../../core/security');
const ui = require('../../core/ui-i18n');
const captcha = require('../../core/captcha');   // Integrations → Captcha (1.15.1)

const err = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const d = () => db.get();
const esc = security.esc;
const emailOk = (e) => /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(String(e || ''));

const TYPES = [
  ['text', 'Short text'], ['email', 'Email address'], ['tel', 'Phone number'], ['textarea', 'Long text'], ['number', 'Number'], ['date', 'Date'],
  ['select', 'Dropdown'], ['radio', 'Choose one'], ['checkboxes', 'Choose several'], ['consent', 'Tick box (e.g. privacy consent)'],
];
const TYPE_IDS = TYPES.map(t => t[0]);
const DEFAULT_SETTINGS = {
  submit_label: 'Send', success_message: 'Thank you! We received your message and will get back to you soon.',
  notify: true, notify_to: '', subject: 'New message via {{form.name}}', confirm: false, store: true, redirect: '',
};

const CONTACT_FORM = {
  key: 'contact', name: 'Contact form',
  fields: [
    { name: 'name', label: 'Name', type: 'text', required: true, width: 'half', placeholder: '', options: '', help: '' },
    { name: 'email', label: 'Email', type: 'email', required: true, width: 'half', placeholder: '', options: '', help: '' },
    { name: 'phone', label: 'Phone', type: 'tel', required: false, width: 'half', placeholder: '', options: '', help: '' },
    { name: 'subject', label: 'Subject', type: 'select', required: false, width: 'half', placeholder: '', options: 'A question\nA quote\nSomething else', help: '' },
    { name: 'message', label: 'Message', type: 'textarea', required: true, width: 'full', placeholder: 'How can we help?', options: '', help: '' },
    { name: 'privacy', label: 'I agree that my details are used to answer my message.', type: 'consent', required: true, width: 'full', placeholder: '', options: '', help: '' },
  ],
  settings: { ...DEFAULT_SETTINGS, confirm: true },
};

// ---------- normalising ----------
const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
function normFields(list) {
  const seen = new Set(), out = [];
  for (const raw of (Array.isArray(list) ? list : []).slice(0, 40)) {
    if (!raw || typeof raw !== 'object') continue;
    const label = String(raw.label || '').trim().slice(0, 300);
    let name = slug(raw.name || label) || 'field';
    while (seen.has(name) || ['_t', 'website_url'].includes(name)) name += '_2';
    seen.add(name);
    out.push({
      name, label: label || name, type: TYPE_IDS.includes(raw.type) ? raw.type : 'text', required: !!raw.required,
      width: raw.width === 'half' ? 'half' : 'full', placeholder: String(raw.placeholder || '').slice(0, 200),
      options: String(raw.options || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 50).join('\n'), help: String(raw.help || '').slice(0, 300),
    });
  }
  return out;
}
function normSettings(s) {
  s = { ...DEFAULT_SETTINGS, ...(s || {}) };
  return {
    submit_label: String(s.submit_label || 'Send').slice(0, 60), success_message: String(s.success_message || '').slice(0, 600),
    notify: !!s.notify, notify_to: String(s.notify_to || '').split(/[\s,;]+/).filter(emailOk).slice(0, 5).join(', '),
    subject: String(s.subject || '').slice(0, 200), confirm: !!s.confirm, store: s.store !== false,
    redirect: /^\/[^\s]*$/.test(String(s.redirect || '')) && !String(s.redirect).startsWith('//') ? String(s.redirect).slice(0, 300) : '',
  };
}
const opts = (f) => String(f.options || '').split('\n').filter(Boolean);
function load(where, v) {
  const r = d().prepare(`SELECT * FROM forms WHERE ${where} = ?`).get(v);
  return r && { ...r, fields: db.json.parse(r.fields, []), settings: normSettings(db.json.parse(r.settings, {})) };
}
const list = () => d().prepare(`SELECT f.id, f.key, f.name, f.updated_at, (SELECT COUNT(*) FROM form_submissions s WHERE s.form_id = f.id) total,
  (SELECT COUNT(*) FROM form_submissions s WHERE s.form_id = f.id AND s.status = 'new') unread, (SELECT MAX(created_at) FROM form_submissions s WHERE s.form_id = f.id) last_at
  FROM forms f ORDER BY f.name`).all();

// ---------- spam protection: a signed time stamp (too fast = a bot) and a hidden field ----------
// the whole HMAC-SHA-256 (256 bits, also safe against quantum computers); a token from a page rendered before this change (7 Dec 2026)
// carries the first 22 characters and is still accepted until it is too old
const sign = (ts) => crypto.createHmac('sha256', config.APP_SECRET).update('form|' + ts).digest('base64url');
const token = () => { const ts = Date.now(); return `${ts}.${sign(ts)}`; };
function tokenAge(t) {
  const [ts, sig] = String(t || '').split('.');
  if (!/^\d{12,14}$/.test(ts || '') || !sig || (sig.length !== 22 && sig.length !== 43)) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(ts).slice(0, sig.length));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return Date.now() - +ts;
}

// ---------- validation ----------
function validate(form, body, lang = 'en') {
  const T = (x) => ui.t(lang, x);
  const values = {}, errors = {};
  for (const f of form.fields) {
    let v = body[f.name] ?? (f.type === 'checkboxes' ? body[f.name + '[]'] : undefined);
    if (f.type === 'checkboxes') {
      v = (Array.isArray(v) ? v : v ? [v] : []).map(String).filter(x => opts(f).includes(x));
      if (f.required && !v.length) errors[f.name] = T('Choose at least one option');
      values[f.name] = v; continue;
    }
    if (f.type === 'consent') { v = !!v && v !== 'false'; if (f.required && !v) errors[f.name] = T('Please tick this box'); values[f.name] = v; continue; }
    v = String(Array.isArray(v) ? v[0] : v ?? '').trim().slice(0, f.type === 'textarea' ? 10000 : 500);
    if (!v) { if (f.required) errors[f.name] = T('This field is required'); values[f.name] = ''; continue; }
    if (f.type === 'email' && !emailOk(v)) errors[f.name] = T('Enter a valid email address');
    if (f.type === 'tel' && !/^[+()\d\s./-]{6,30}$/.test(v)) errors[f.name] = T('Enter a valid phone number');
    if (f.type === 'number' && !Number.isFinite(Number(v.replace(',', '.')))) errors[f.name] = T('Enter a number');
    if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) errors[f.name] = T('Enter a date');
    if ((f.type === 'select' || f.type === 'radio') && !opts(f).includes(v)) errors[f.name] = T('Choose one of the options');
    values[f.name] = v;
  }
  return { values, errors };
}
const shown = (f, v) => f.type === 'consent' ? (v ? 'Yes' : 'No') : Array.isArray(v) ? v.join(', ') : String(v ?? '');

// ---------- rendering (the Form block) ----------
function renderForm(form, { edit, h, req, idSuffix = '', lang = 'en' }) {
  const T = (x) => ui.t(lang, x);
  const fid = `hwf-${esc(form.key)}${idSuffix}`;
  const sent = req && req.query && req.query.form_sent === form.key;
  if (sent && !edit) return `<div class="hw-form__done" role="status"><p>${esc(form.settings.success_message)}</p></div>`;
  const field = (f, i) => {
    const id = `${fid}-${i}`, req1 = f.required ? ' required' : '', star = f.required ? '<span class="hw-req" aria-hidden="true">*</span>' : '';
    const help = f.help ? `<small class="hw-field__help" id="${id}-h">${esc(f.help)}</small>` : '';
    const desc = f.help ? ` aria-describedby="${id}-h"` : '';
    const ph = f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : '';
    const wrap = (inner, cls = '') => `<div class="hw-field hw-field--${f.width}${cls}" data-field="${esc(f.name)}">${inner}${help}</div>`;
    const auto = { email: 'email', tel: 'tel', name: 'name' }[f.type === 'text' && /name/.test(f.name) ? 'name' : f.type] || '';
    switch (f.type) {
      case 'textarea': return wrap(`<label for="${id}">${esc(f.label)}${star}</label><textarea id="${id}" name="${esc(f.name)}" rows="5"${ph}${req1}${desc}></textarea>`);
      case 'select': return wrap(`<label for="${id}">${esc(f.label)}${star}</label><select id="${id}" name="${esc(f.name)}"${req1}${desc}><option value="">${esc(f.placeholder || T('Choose…'))}</option>${opts(f).map(o => `<option>${esc(o)}</option>`).join('')}</select>`);
      case 'radio': case 'checkboxes': return wrap(`<fieldset${desc}><legend>${esc(f.label)}${star}</legend>${opts(f).map((o, j) => `<label class="hw-check"><input type="${f.type === 'radio' ? 'radio' : 'checkbox'}" name="${esc(f.name)}${f.type === 'checkboxes' ? '[]' : ''}" value="${esc(o)}"${f.type === 'radio' && f.required && j === 0 ? ' required' : ''}><span>${esc(o)}</span></label>`).join('')}</fieldset>`, ' hw-field--choices');
      case 'consent': return wrap(`<label class="hw-check"><input type="checkbox" id="${id}" name="${esc(f.name)}" value="yes"${req1}${desc}><span>${esc(f.label)}${star}</span></label>`, ' hw-field--consent');
      default: return wrap(`<label for="${id}">${esc(f.label)}${star}</label><input id="${id}" type="${f.type}" name="${esc(f.name)}"${auto ? ` autocomplete="${auto}"` : ''}${ph}${req1}${desc}>`);
    }
  };
  return `<form class="hw-form" id="${fid}" action="/forms/${esc(form.key)}" method="post" data-hw-form novalidate>
  <div class="hw-form__grid">${form.fields.map(field).join('')}</div>
  <div class="hw-hp" aria-hidden="true"><label>${T('Leave this field empty')} <input type="text" name="website_url" tabindex="-1" autocomplete="off"></label></div>
  <input type="hidden" name="_t" value="${edit ? '' : token()}"><input type="hidden" name="_lang" value="${esc(ui.norm(lang))}">
  <div class="hw-form__foot"><button type="submit" class="btn btn-red">${esc(form.settings.submit_label)}</button><p class="hw-form__status" data-form-status role="alert"></p></div>
</form>`;
}

const BLOCKS = {
  form: {
    label: 'Form', icon: 'mail', group: 'Content', description: 'A form from Forms, such as the contact form',
    fields: [
      { name: 'form', type: 'form', label: 'Form', default: 'contact' },
      { name: 'title', type: 'text', label: 'Heading' },
      { name: 'lead', type: 'textarea', label: 'Intro' },
      { name: 'aside', type: 'select', label: 'Next to the form', options: [['none', 'Nothing'], ['contact', 'Contact details from the settings']], default: 'none' },
      { name: 'style', type: 'select', label: 'Style', options: [['card', 'In a card'], ['plain', 'Plain']], default: 'card' },
      { name: 'tone', type: 'select', label: 'Background', options: [['light', 'Light'], ['slab', 'Grey slab (diagonal)']], default: 'light' },
    ],
    defaults: { form: 'contact', title: 'Send us a message', lead: '', aside: 'none', style: 'card', tone: 'light' },
    render(d, ctx) {
      const { f, h, edit, site = {} } = ctx;
      const form = d.form ? load('key', d.form) : null;
      const body = form ? renderForm(form, { edit, h, req: ctx.req, lang: ctx.lang }) : (edit ? `<p class="cms-ph">${ctx.t('Choose a form in the panel, or make one under Forms.')}</p>` : '');
      const aside = d.aside === 'contact' ? require('../blocks').contactDetails(site, { show: ['email', 'phone', 'address', 'hours'] }, h, edit, ctx.t) : '';
      return `<section class="sec b-form${d.tone === 'slab' ? ' sec-slab' : ''}${aside ? ' b-form--aside' : ''}"><div class="wrap${aside ? '' : ' wrap-narrow'}">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  ${d.lead || f('lead') ? `<p class="sec-lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
  <div class="b-form__grid">
    <div class="b-form__main${d.style === 'plain' ? '' : ' card'}">${body}</div>
    ${aside ? `<aside class="b-form__aside b-contact b-contact--list">${aside}</aside>` : ''}
  </div>
</div></section>`;
    },
  },
};

// ---------- mail ----------
function baseUrl() {
  const site = db.getSetting('site', {}) || {};
  // this copy's own address (.env) first: the database (with site.public_url) moves between the test and the live copy
  return (config.SITE_URL || site.public_url || `http://localhost:${config.PORT}`).replace(/\/$/, '');
}
async function sendMails(form, values, sub) {
  let mail; try { mail = require('../mail'); } catch { return; }
  const fields = form.fields.map(f => ({ label: f.label, value: shown(f, values[f.name]) }));
  const emailField = form.fields.find(f => f.type === 'email' && values[f.name]);
  const nameField = form.fields.find(f => f.type === 'text' && /name|naam/.test(f.name));
  const vars = {
    form: { name: form.name, key: form.key },
    submission: { fields, page: sub.page || '', date: new Date().toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam' }), name: nameField ? values[nameField.name] : '', email: emailField ? values[emailField.name] : '' },
    admin_url: `${baseUrl()}/admin/#/forms/${form.id}`,
  };
  const s = form.settings;
  if (s.notify) {
    const to = s.notify_to || mail.settings().admin_email || (db.getSetting('site', {}) || {}).email;
    const t = mail.loadTemplate('key', 'form_notification');
    if (t && to) {
      const tt = s.subject ? { ...t, subject: s.subject } : t;
      for (const addr of to.split(/[\s,;]+/).filter(emailOk)) await mail.send('form_notification', addr, vars, { template: tt, replyTo: vars.submission.email || undefined });
    }
  }
  if (s.confirm && vars.submission.email) await mail.send('form_confirmation', vars.submission.email, vars);
}

// ---------- seed data for the migration ----------
const header = { type: 'header', data: { title: '{{site.name}}', bg: '#17191E' } };
const MAIL_SEED = [
  { key: 'form_notification', name: 'New form message (to you)', description: 'Sent to you (or the address set on the form) when someone fills in a form.',
    subject: 'New message via {{form.name}}', preheader: '{{submission.name}} filled in {{form.name}}.',
    variables: ['form.name', 'submission.name', 'submission.email', 'submission.page', 'submission.date', 'submission.fields', 'admin_url'],
    sample: { form: { name: 'Contact form' }, submission: { name: 'Sanne de Vries', email: 'sanne@example.com', page: '/contact', date: '16-11-2026 14:05', fields: [{ label: 'Name', value: 'Sanne de Vries' }, { label: 'Email', value: 'sanne@example.com' }, { label: 'Message', value: 'Can you make a webshop for us?' }] }, admin_url: 'https://example.com/admin/#/forms/1' },
    blocks: [header, { type: 'heading', data: { text: 'New message via {{form.name}}' } },
      { type: 'text', data: { html: '<p>Sent on {{submission.date}} from the page {{submission.page}}. Reply to this email to answer {{submission.name}} directly.</p>' } },
      { type: 'fields', data: { title: 'The answers' } },
      { type: 'button', data: { button: { label: 'Open in the CMS', url: '{{admin_url}}' } } }] },
  { key: 'form_confirmation', name: 'Form received (to the visitor)', description: 'Confirmation to the visitor, when “Send a confirmation” is on for the form.',
    subject: 'We received your message', preheader: 'Thank you for getting in touch with {{site.name}}.',
    variables: ['form.name', 'submission.name', 'submission.fields'],
    sample: { form: { name: 'Contact form' }, submission: { name: 'Sanne', fields: [{ label: 'Message', value: 'Can you make a webshop for us?' }] } },
    blocks: [header, { type: 'heading', data: { text: 'Thank you, {{submission.name}}' } },
      { type: 'text', data: { html: '<p>We received your message and will get back to you as soon as possible. This is a copy of what you sent.</p>' } },
      { type: 'fields', data: { title: 'Your message' } },
      { type: 'footer', data: { text: '{{site.name}} · {{site.address}}\n{{site.email}} · {{site.phone}}' } }] },
];

module.exports = {
  id: 'forms', name: 'Forms', version: '1.5.0',
  description: 'Form builder with a ready-made contact form, submissions and email notifications.',
  permissions: { 'forms.manage': 'Build and change forms', 'forms.submissions': 'Read and delete form submissions' },
  admin: [{ id: 'forms', label: 'Forms', icon: 'inbox', perm: 'forms.submissions', order: 30 }],
  migrations: [{
    id: 'forms_001_initial', version: '1.5.0', order: 20, description: 'Forms: form builder, submissions and the contact form',
    up(db1) {
      db1.exec(`
        CREATE TABLE forms (id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, fields TEXT NOT NULL DEFAULT '[]', settings TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE form_submissions (id INTEGER PRIMARY KEY, form_id INTEGER NOT NULL REFERENCES forms(id) ON DELETE CASCADE, data TEXT NOT NULL,
          page TEXT DEFAULT '', ua TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'new', created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE INDEX form_submissions_form ON form_submissions(form_id, id);
      `);
      db1.prepare('INSERT INTO forms (key, name, fields, settings) VALUES (?,?,?,?)').run(CONTACT_FORM.key, CONTACT_FORM.name, JSON.stringify(normFields(CONTACT_FORM.fields)), JSON.stringify(normSettings(CONTACT_FORM.settings)));
      if (db1.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_templates'").get()) {
        const T = require('../mail/templates');
        const ins = db1.prepare('INSERT OR IGNORE INTO mail_templates (key, name, description, subject, preheader, design, variables, sample, system) VALUES (?,?,?,?,?,?,?,?,1)');
        for (const t of MAIL_SEED) ins.run(t.key, t.name, t.description, t.subject, t.preheader, JSON.stringify(T.normalizeDesign({ settings: {}, blocks: t.blocks })), JSON.stringify(t.variables), JSON.stringify(t.sample));
      }
      // roles that edit and publish pages may read submissions and build forms
      for (const r of db1.prepare('SELECT id, permissions FROM roles').all()) {
        const p = JSON.parse(r.permissions || '[]');
        if (p.includes('*')) continue;
        const add = [];
        if (p.some(x => ['pages.publish', 'content.publish', 'mail.log'].includes(x))) add.push('forms.submissions');
        if (p.some(x => ['pages.publish', 'content.publish'].includes(x))) add.push('forms.manage');
        if (add.length) db1.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify([...new Set([...p, ...add])]), r.id);
      }
    },
  }],
  blocks: BLOCKS,
  load, list, renderForm, normFields, normSettings, validate, token, tokenAge, CONTACT_FORM, TYPES,

  setup({ app, api, io, gate, live }) {
    live.registerForm('form-builder', 'forms.manage');
    // notifications that link to a form that is gone (deleted, or a database that came from the other copy of the site)
    const dropNotifications = () => {
      try { d().prepare("DELETE FROM notifications WHERE link GLOB '#/forms/[0-9]*' AND CAST(substr(link, 9) AS INTEGER) NOT IN (SELECT id FROM forms)").run(); } catch { /* no notifications table yet */ }
    };
    setImmediate(dropNotifications);
    const notify = (id, kind, user) => io.to('admins').emit('forms:changed', { id, kind, by: user && (user.name || user.email) });

    // ---------------- public: submit ----------------
    const pub = express.Router();
    pub.use(express.json({ limit: '200kb' }), express.urlencoded({ extended: false, limit: '200kb' }));
    pub.post('/:key', gate, async (req, res, next) => {
      try {
        const json = (req.get('accept') || '').includes('application/json');
        const lang = ui.fromReq(req), T = (x) => ui.t(lang, x);
        const back = (q) => {
          let path = '/';
          try { const r = new URL(req.get('referer') || '', 'http://x'); if (r.pathname.startsWith('/') && !r.pathname.startsWith('//')) path = r.pathname; } catch {}
          return res.redirect(303, path + q);
        };
        const form = load('key', String(req.params.key));
        if (!form) throw err(404, T('This form does not exist'));
        const b = req.body || {};
        // bots: filled the hidden field, or no / a forged time stamp → act as if it worked, store nothing
        const age = tokenAge(b._t);
        if (b.website_url || age === null) { security.audit('form_spam', { form: form.key, ip: req.ip, reason: b.website_url ? 'honeypot' : 'token' }); return json ? res.json({ ok: true, message: form.settings.success_message }) : back(`?form_sent=${form.key}`); }
        if (age < 2500) throw err(400, T('That was quick! Please wait a moment and send the form again.'));
        if (age > 24 * 3600 * 1000) throw err(400, T('This page was open for a long time. Reload the page and send the form again.'));
        { const c = await captcha.check(req, 'forms'); if (!c.ok) throw err(c.status, c.error); }
        const t = security.throttle('form:' + req.ip, 8, 15 * 60 * 1000);
        if (t.blocked) throw err(429, T('You sent several forms in a short time. Please try again in 15 minutes.'));
        const { values, errors } = validate(form, b, lang);
        if (Object.keys(errors).length) {
          if (json) return res.status(400).json({ error: T('Please check the marked fields.'), fields: errors });
          return back(`?form_error=${form.key}#hwf-${form.key}`);
        }
        t.hit();
        let page = '';
        try { page = new URL(req.get('referer') || '').pathname.slice(0, 300); } catch {}
        let id = null;
        if (form.settings.store) {
          id = d().prepare('INSERT INTO form_submissions (form_id, data, page, ua) VALUES (?,?,?,?)').run(form.id, JSON.stringify(values), page, String(req.get('user-agent') || '').slice(0, 300)).lastInsertRowid;
          io.to('admins').emit('forms:submission', { form: form.id, id, name: form.name });
        }
        sendMails(form, values, { page }).catch(e => console.error('[forms] mail:', e.message));
        {
          const who = [values.name, values.email].filter((v) => typeof v === 'string' && v.trim()).join(' · ') || Object.values(values).find((v) => typeof v === 'string' && v.trim()) || '';
          require('../notifications').send({ type: 'forms', title: 'New message via the form {}', args: [form.name], body: String(who).slice(0, 160), link: id ? '#/forms/' + form.id : '' });
        }
        if (json) return res.json({ ok: true, message: form.settings.success_message, redirect: form.settings.redirect || undefined });
        return form.settings.redirect ? res.redirect(303, form.settings.redirect) : back(`?form_sent=${form.key}#hwf-${form.key}`);
      } catch (e) {
        if (!e.status) return next(e);
        if ((req.get('accept') || '').includes('application/json')) return res.status(e.status).json({ error: e.message });
        return res.status(e.status).type('text').send(e.message);
      }
    });
    app.use('/forms', pub);

    // ---------------- admin ----------------
    api.get('/forms', gate, rbac.requirePerm('forms.submissions', 'forms.manage', 'pages.edit'), (_req, res) => res.json({ forms: list(), types: TYPES }));
    api.get('/forms/:id', gate, rbac.requirePerm('forms.submissions', 'forms.manage'), (req, res) => {
      const f = load('id', +req.params.id);
      if (!f) return res.status(404).json({ error: 'Form not found' });
      res.json({ form: f, types: TYPES });
    });
    api.post('/forms', gate, rbac.requirePerm('forms.manage'), (req, res, next) => {
      try {
        const name = String(req.body.name || '').trim().slice(0, 100);
        if (!name) throw err(400, 'Give the form a name');
        let key = slug(req.body.key || name).replace(/_/g, '-') || 'form';
        while (load('key', key)) key += '-2';
        const tpl = req.body.template === 'contact' ? CONTACT_FORM : { fields: [{ label: 'Name', type: 'text', required: true }, { label: 'Email', type: 'email', required: true }], settings: DEFAULT_SETTINGS };
        const id = d().prepare('INSERT INTO forms (key, name, fields, settings) VALUES (?,?,?,?)').run(key, name, JSON.stringify(normFields(tpl.fields)), JSON.stringify(normSettings(tpl.settings))).lastInsertRowid;
        notify(id, 'created', req.user);
        res.status(201).json({ form: load('id', id) });
      } catch (e) { next(e); }
    });
    api.put('/forms/:id', gate, rbac.requirePerm('forms.manage'), (req, res, next) => {
      try {
        const f = load('id', +req.params.id);
        if (!f) throw err(404, 'Form not found');
        const fields = normFields(req.body.fields ?? f.fields);
        if (!fields.length) throw err(400, 'A form needs at least one field');
        d().prepare("UPDATE forms SET name = ?, fields = ?, settings = ?, updated_at = datetime('now') WHERE id = ?")
          .run(String(req.body.name ?? f.name).trim().slice(0, 100) || f.name, JSON.stringify(fields), JSON.stringify(normSettings(req.body.settings ?? f.settings)), f.id);
        notify(f.id, 'saved', req.user);
        res.json({ form: load('id', f.id) });
      } catch (e) { next(e); }
    });
    api.delete('/forms/:id', gate, rbac.requirePerm('forms.manage'), (req, res, next) => {
      try {
        const f = load('id', +req.params.id);
        if (!f) throw err(404, 'Form not found');
        d().prepare('DELETE FROM form_submissions WHERE form_id = ?').run(f.id);
        d().prepare('DELETE FROM forms WHERE id = ?').run(f.id);
        dropNotifications();
        notify(f.id, 'deleted', req.user);
        res.json({ ok: true });
      } catch (e) { next(e); }
    });
    // a fresh, signed form for the live preview in the builder
    api.post('/forms/preview', gate, rbac.requirePerm('forms.manage'), (req, res) => {
      const form = { id: 0, key: 'preview', name: 'Preview', fields: normFields(req.body.fields), settings: normSettings(req.body.settings) };
      res.json({ html: renderForm(form, { edit: true, h: require('../../core/blocks').helpers }) });
    });

    // submissions
    const subs = (formId, status) => d().prepare(`SELECT * FROM form_submissions WHERE form_id = ? ${status ? 'AND status = ?' : ''} ORDER BY id DESC LIMIT 2000`).all(...[formId, status].filter(Boolean))
      .map(s => ({ ...s, data: db.json.parse(s.data, {}) }));
    api.get('/forms/:id/submissions', gate, rbac.requirePerm('forms.submissions'), (req, res) => {
      const f = load('id', +req.params.id);
      if (!f) return res.status(404).json({ error: 'Form not found' });
      res.json({ form: f, submissions: subs(f.id, ['new', 'read', 'spam'].includes(req.query.status) ? req.query.status : null) });
    });
    api.put('/forms/:id/submissions/:sid', gate, rbac.requirePerm('forms.submissions'), (req, res) => {
      const st = ['new', 'read', 'spam'].includes(req.body.status) ? req.body.status : 'read';
      const r = d().prepare('UPDATE form_submissions SET status = ? WHERE id = ? AND form_id = ?').run(st, +req.params.sid, +req.params.id);
      if (!r.changes) return res.status(404).json({ error: 'Submission not found' });
      io.to('admins').emit('forms:submission', { form: +req.params.id, id: +req.params.sid, status: st });
      res.json({ ok: true });
    });
    api.delete('/forms/:id/submissions/:sid', gate, rbac.requirePerm('forms.submissions'), (req, res) => {
      d().prepare('DELETE FROM form_submissions WHERE id = ? AND form_id = ?').run(+req.params.sid, +req.params.id);
      io.to('admins').emit('forms:submission', { form: +req.params.id, id: +req.params.sid, deleted: true });
      res.json({ ok: true });
    });
    api.get('/forms/:id/export.csv', gate, rbac.requirePerm('forms.submissions'), (req, res) => {
      const f = load('id', +req.params.id);
      if (!f) return res.status(404).json({ error: 'Form not found' });
      // a leading = + - @ makes spreadsheets run a formula: prefix it with a quote
      const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
      const rows = [['Date', 'Page', 'Status', ...f.fields.map(x => x.label)].map(cell).join(';')];
      for (const s of subs(f.id)) rows.push([s.created_at, s.page, s.status, ...f.fields.map(x => shown(x, s.data[x.name]))].map(cell).join(';'));
      res.set('Content-Disposition', `attachment; filename="${f.key}-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.type('text/csv; charset=utf-8').send('﻿' + rows.join('\r\n'));
    });
  },
};
