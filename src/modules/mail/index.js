'use strict';
// Mail: SMTP settings, visually designed HTML templates, sending and a mail log.
const nodemailer = require('nodemailer');
const db = require('../../core/db');
const config = require('../../core/config');
const rbac = require('../../core/rbac');
const security = require('../../core/security');
const T = require('./templates');

const err = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const emailOk = (e) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(String(e || ''));

const DEFAULTS = { transport: 'log', host: '', port: 587, security: 'starttls', user: '', pass: '', from_name: '', from_email: '', reply_to: '', admin_email: '' };
function settings() { return { ...DEFAULTS, ...(db.getSetting('mail', {}) || {}) }; }

function transporter(s = settings()) {
  if (s.transport !== 'smtp') return null;
  if (!s.host) throw err(400, 'Enter the SMTP server first');
  return nodemailer.createTransport({
    host: s.host, port: +s.port || 587,
    secure: s.security === 'tls',              // implicit TLS (usually port 465)
    requireTLS: s.security === 'starttls',     // upgrade with STARTTLS (usually 587)
    ignoreTLS: s.security === 'none',
    auth: s.user ? { user: s.user, pass: security.decrypt(s.pass) } : undefined,
    connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 20000,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: !process.env.HEMWEB_SMTP_ALLOW_SELF_SIGNED },
  });
}

function siteVars() {
  const site = db.getSetting('site', {}) || {};
  return { name: site.name || 'HemWeb CMS', email: site.email || '', phone: site.phone || '', address: site.address || '', url: (site.public_url || config.SITE_URL || `http://localhost:${config.PORT}`).replace(/\/$/, '') };
}

function loadTemplate(where, v) {
  const t = db.get().prepare(`SELECT * FROM mail_templates WHERE ${where} = ?`).get(v);
  return t && { ...t, system: !!t.system, design: T.normalizeDesign(db.json.parse(t.design, {})), sample: db.json.parse(t.sample, {}), variables: db.json.parse(t.variables, []) };
}

function log(entry) {
  const d = db.get();
  d.prepare('INSERT INTO mail_log (template_key, to_email, subject, status, error, message_id, html) VALUES (?,?,?,?,?,?,?)')
    .run(entry.template || '', entry.to, String(entry.subject || '').slice(0, 300), entry.status, String(entry.error || '').slice(0, 1000), entry.messageId || '', String(entry.html || '').slice(0, 300000));
  d.prepare('DELETE FROM mail_log WHERE id NOT IN (SELECT id FROM mail_log ORDER BY id DESC LIMIT 1000)').run();
}

/**
 * Renders and sends a template. Never throws for delivery problems: they are logged.
 * @returns {Promise<{status:'sent'|'logged'|'failed'|'skipped', error?}>}
 */
async function send(key, to, vars = {}, opts = {}) {
  const t = opts.template || loadTemplate('key', key);
  if (!t) return { status: 'skipped', error: `No mail template "${key}"` };
  if (!t.enabled && !opts.force) return { status: 'skipped', error: 'Template is switched off' };
  if (!emailOk(to)) return { status: 'skipped', error: 'Invalid recipient' };
  const s = settings();
  const all = { site: siteVars(), ...vars };
  const subject = T.fill(t.subject, all, { raw: true });
  const html = T.render(t.design, all, { subject: t.subject, preheader: t.preheader });
  const entry = { template: t.key, to, subject, html };
  try {
    const tr = transporter(s);
    if (!tr) { log({ ...entry, status: 'logged', error: 'SMTP not configured: mail stored in the log only' }); return { status: 'logged' }; }
    const fromEmail = s.from_email || s.user;
    if (!emailOk(fromEmail)) throw new Error('Set a valid sender address under Mail → SMTP settings');
    const info = await tr.sendMail({
      from: { name: s.from_name || all.site.name, address: fromEmail }, to, subject, html, text: T.toText(html),
      replyTo: opts.replyTo || s.reply_to || undefined, headers: { 'X-Mailer': `HemWeb CMS ${config.CMS_VERSION}` },
      ...(opts.icalEvent ? { icalEvent: opts.icalEvent } : {}), ...(Array.isArray(opts.attachments) ? { attachments: opts.attachments } : {}),
    });
    log({ ...entry, status: 'sent', messageId: info.messageId });
    return { status: 'sent', messageId: info.messageId };
  } catch (e) {
    log({ ...entry, status: 'failed', error: e.message });
    return { status: 'failed', error: e.message };
  }
}

// A message that is already rendered (newsletter campaigns, webmail): extra headers (List-Unsubscribe …). Without SMTP
// it is kept in the mail log when logAs is given, so it can still be checked.
async function deliver({ to, subject, html, text, headers = {}, replyTo, fromName, logAs } = {}) {
  if (!emailOk(to)) return { status: 'skipped', error: 'Invalid recipient' };
  const s = settings();
  const tr = transporter(s);
  if (!tr) { if (logAs) log({ template: logAs, to, subject, html, status: 'logged', error: 'SMTP not configured: mail stored in the log only' }); return { status: 'logged' }; }
  const fromEmail = s.from_email || s.user;
  if (!emailOk(fromEmail)) return { status: 'failed', error: 'Set a valid sender address under Mail → SMTP settings' };
  try {
    const info = await tr.sendMail({ from: { name: fromName || s.from_name || siteVars().name, address: fromEmail }, to, subject, html, text: text || T.toText(html),
      replyTo: replyTo || s.reply_to || undefined, headers: { 'X-Mailer': `HemWeb CMS ${config.CMS_VERSION}`, ...headers } });
    return { status: 'sent', messageId: info.messageId };
  } catch (e) { return { status: 'failed', error: e.message }; }
}

// ---- seeded system templates (installed by the migration) ----
const header = { type: 'header', data: { title: '{{site.name}}', bg: '#17191E' } };
const footer = { type: 'footer', data: { text: '{{site.name}} · {{site.address}}\n{{site.email}}' } };
const SAMPLE_ORDER = {
  customer: { name: 'Sanne de Vries', email: 'sanne@example.com' },
  order: { number: 'HW-2026-0042', url: 'https://example.com/order/abc', total: '€ 64,90', shipping: '€ 4,95', vat: '€ 11,26', status: 'paid',
    items: [{ qty: 2, name: 'Network H mug', total: '€ 29,90' }, { qty: 1, name: 'HemWeb hoodie', total: '€ 30,05' }] },
};
// a template added after 1.3.0: inserted once on sites that already have the template table, in the site's language
function addTemplate(d, key) {
  const t = typeof key === 'object' ? key : SEED.find((x) => x.key === key);
  if (!t || d.prepare('SELECT 1 FROM mail_templates WHERE key = ?').get(t.key)) return;
  const ui = require('../../core/ui-i18n');
  const row = d.prepare("SELECT value FROM settings WHERE key = 'site'").get();
  let lang = 'en';
  try { lang = (JSON.parse(row && row.value) || {}).language || 'en'; } catch { /* no site settings yet */ }
  d.prepare('INSERT INTO mail_templates (key, name, description, subject, preheader, design, variables, sample, system) VALUES (?,?,?,?,?,?,?,?,1)')
    .run(t.key, t.name, t.description, ui.tr(lang, t.subject), ui.tr(lang, t.preheader), JSON.stringify(ui.deep(lang, T.normalizeDesign({ settings: {}, blocks: t.blocks }))), JSON.stringify(t.variables), JSON.stringify(t.sample));
}
const SEED = [
  { key: 'order_paid', name: 'Order paid (customer)', description: 'Sent to the customer when the payment succeeds (or the order is marked as paid).',
    subject: 'Thank you for your order {{order.number}}', preheader: 'We have received your payment.',
    variables: ['customer.name', 'customer.email', 'order.number', 'order.url', 'order.total', 'order.shipping', 'order.vat', 'order.items', 'order.payment', 'order.payment_fee'],
    sample: SAMPLE_ORDER,
    blocks: [header, { type: 'heading', data: { text: 'Thank you, {{customer.name}}!' } },
      { type: 'text', data: { html: '<p>We have received your payment for order <strong>{{order.number}}</strong> and will start on it right away.</p>' } },
      { type: 'order', data: { title: 'Order {{order.number}}' } },
      { type: 'button', data: { button: { label: 'View your order', url: '{{order.url}}' } } }, footer] },
  { key: 'order_shipped', name: 'Order shipped (customer)', description: 'Sent to the customer when a shipping label is made for the order, with the track & trace link.',
    subject: 'Your order {{order.number}} is on its way', preheader: 'Follow your parcel with {{shipment.carrier}}.',
    variables: ['customer.name', 'order.number', 'order.url', 'order.items', 'shipment.carrier', 'shipment.tracking_number', 'shipment.tracking_url', 'point.name', 'point.address'],
    sample: { ...SAMPLE_ORDER, order: { ...SAMPLE_ORDER.order, status: 'shipped' }, shipment: { carrier: 'PostNL', tracking_number: '3SHEMW1234567', tracking_url: 'https://jouw.postnl.nl/track-and-trace/3SHEMW1234567-NL-2611AB' }, point: null },
    blocks: [header, { type: 'heading', data: { text: 'Your order is on its way' } },
      { type: 'text', data: { html: '<p>Good news, {{customer.name}}: order <strong>{{order.number}}</strong> has been handed to {{shipment.carrier}}.</p><p>Track &amp; trace code: <strong>{{shipment.tracking_number}}</strong></p>' } },
      { type: 'button', data: { button: { label: 'Track your parcel', url: '{{shipment.tracking_url}}' } } },
      { type: 'order', data: { title: 'Order {{order.number}}' } },
      { type: 'button', data: { button: { label: 'View your order', url: '{{order.url}}' } } }, footer] },
  { key: 'order_refunded', name: 'Order refunded (customer)', description: 'Sent to the customer when (part of) an order is refunded, through the payment provider or by hand.',
    subject: 'Refund for your order {{order.number}}', preheader: 'We have refunded {{refund.amount}}.',
    variables: ['customer.name', 'order.number', 'order.url', 'order.total', 'order.items', 'refund.amount', 'refund.total_refunded', 'refund.method', 'refund.note'],
    sample: { ...SAMPLE_ORDER, order: { ...SAMPLE_ORDER.order, status: 'refunded' }, refund: { amount: '€ 19,95', total_refunded: '€ 19,95', method: 'iDEAL · Mollie', note: 'The mug arrived broken, sorry!', full: 'yes' } },
    blocks: [header, { type: 'heading', data: { text: 'We have refunded {{refund.amount}}' } },
      { type: 'text', data: { html: '<p>Hello {{customer.name}}, we have refunded <strong>{{refund.amount}}</strong> for order <strong>{{order.number}}</strong> (in total {{refund.total_refunded}} of {{order.total}}).</p><p>{{refund.note}}</p><p>The money goes back the way you paid ({{refund.method}}). Depending on your bank it can take a few working days before you see it.</p>' } },
      { type: 'order', data: { title: 'Order {{order.number}}' } },
      { type: 'button', data: { button: { label: 'View your order', url: '{{order.url}}' } } }, footer] },
  { key: 'order_admin', name: 'New order (shop owner)', description: 'Sent to the notification address when an order is paid.',
    subject: 'New paid order {{order.number}} – {{order.total}}', preheader: '{{customer.name}} placed an order.',
    variables: ['customer.name', 'customer.email', 'order.number', 'order.total', 'order.items', 'admin_url'],
    sample: { ...SAMPLE_ORDER, admin_url: 'https://example.com/admin/#/orders' },
    blocks: [header, { type: 'heading', data: { text: 'New order {{order.number}}' } },
      { type: 'text', data: { html: '<p>{{customer.name}} ({{customer.email}}) paid {{order.total}}.</p>' } },
      { type: 'order', data: { title: 'Order lines' } },
      { type: 'button', data: { button: { label: 'Open in the CMS', url: '{{admin_url}}' } } }] },
  { key: 'user_welcome', name: 'Welcome new CMS user', description: 'Sent when an administrator creates a user and ticks "send welcome email".',
    subject: 'Your account for {{site.name}}', preheader: 'You can now sign in to the CMS.',
    variables: ['user.name', 'user.email', 'user.role', 'login_url'],
    sample: { user: { name: 'Mark', email: 'mark@example.com', role: 'Editor' }, login_url: 'https://example.com/admin/' },
    blocks: [header, { type: 'heading', data: { text: 'Welcome, {{user.name}}' } },
      { type: 'text', data: { html: '<p>An account was created for you on <strong>{{site.name}}</strong> with the role {{user.role}}. Your administrator will give you your password, or you can sign in with a linked Google, Microsoft or Apple account.</p>' } },
      { type: 'button', data: { button: { label: 'Sign in', url: '{{login_url}}' } } }, footer] },
  { key: 'user_password_reset', name: 'Forgotten password', description: 'Sent when someone asks for a new password on the sign-in screen. The link works once, for an hour.',
    subject: 'A new password for {{site.name}}', preheader: 'Choose a new password for the CMS.',
    variables: ['user.name', 'user.email', 'reset_url'],
    sample: { user: { name: 'Mark', email: 'mark@example.com' }, reset_url: 'https://example.com/admin/#/reset?token=…' },
    blocks: [header, { type: 'heading', data: { text: 'A new password' } },
      { type: 'text', data: { html: '<p>Someone asked for a new password for {{user.email}} on <strong>{{site.name}}</strong>. Choose one with the button below; the link works once, for an hour.</p><p>Did you not ask for this? Then you can ignore this e-mail; your password stays as it is.</p>' } },
      { type: 'button', data: { button: { label: 'Choose a new password', url: '{{reset_url}}' } } }, footer] },
  // signing in to the CMS from a browser the account has not used before (users/devices.js, 10 Dec 2026)
  { key: 'user_new_device', name: 'Sign-in from a new device', description: 'Sent when someone signs in to the CMS with a password from a device that was not used for this account before. The sign-in only completes with the button; the link works once, for 15 minutes. Switching this template off switches the check off.',
    subject: 'Sign-in to {{site.name}} from a new device', preheader: 'Was this you? Confirm the sign-in with the button.',
    variables: ['user.name', 'user.email', 'device.name', 'device.ip', 'device.place', 'device.time', 'continue_url', 'deny_url', 'minutes'],
    sample: { user: { name: 'Mark', email: 'mark@example.com' }, device: { name: 'Chrome on Windows', ip: '203.0.113.7', place: 'Netherlands', time: '10 December 2026 at 14:05 CET' }, continue_url: 'https://example.com/admin/#/device?token=…', deny_url: 'https://example.com/admin/#/device?token=…&deny=1', minutes: 15 },
    blocks: [header, { type: 'heading', data: { text: 'Sign-in from a new device' } },
      { type: 'text', data: { html: '<p>Someone is signing in to <strong>{{site.name}}</strong> as {{user.email}} from a device that was not used for this account before.</p><p><strong>Device:</strong> {{device.name}}<br><strong>Where:</strong> {{device.place}} (IP address {{device.ip}})<br><strong>When:</strong> {{device.time}}</p><p>Was this you? Then continue with the button. You can open this e-mail on any device: the device that is signing in continues by itself. The link works once, for {{minutes}} minutes.</p>' } },
      { type: 'button', data: { button: { label: 'Continue signing in', url: '{{continue_url}}' } } },
      { type: 'text', data: { html: '<p><strong>This wasn’t me.</strong> Then someone knows your password. <a href="#{{deny_url}}">Block this sign-in</a> and choose a new password.</p>' } }, footer] },
  { key: 'order_bank_transfer', name: 'Order: pay by bank transfer (customer)', description: 'Sent to the customer who chose bank transfer: the amount, the account and the order number to mention.',
    subject: 'Your order {{order.number}}: how to pay', preheader: 'Transfer {{bank.amount}} to complete your order.',
    variables: ['customer.name', 'order.number', 'order.url', 'order.total', 'order.items', 'bank.amount', 'bank.name', 'bank.iban', 'bank.bic', 'bank.reference', 'bank.days'],
    sample: { ...SAMPLE_ORDER, order: { ...SAMPLE_ORDER.order, status: 'pending_payment' }, bank: { amount: '€ 64,90', name: 'HemWeb B.V.', iban: 'NL91 ABNA 0417 1643 00', bic: 'ABNANL2A', reference: 'HW-2026-0042', days: 7 } },
    blocks: [header, { type: 'heading', data: { text: 'Thank you for your order, {{customer.name}}' } },
      { type: 'text', data: { html: '<p>Please transfer <strong>{{bank.amount}}</strong> within {{bank.days}} days to:</p><p>{{bank.name}}<br>IBAN <strong>{{bank.iban}}</strong><br>BIC {{bank.bic}}<br>Mention: <strong>{{bank.reference}}</strong></p><p>We send your order as soon as the payment is in.</p>' } },
      { type: 'order', data: { title: 'Order {{order.number}}' } },
      { type: 'button', data: { button: { label: 'View your order', url: '{{order.url}}' } } }, footer] },
  { key: 'customer_welcome', name: 'Shop account: welcome', description: 'Sent when a customer creates an account in the webshop, with a link to confirm the email address.',
    subject: 'Welcome to {{site.name}}', preheader: 'Confirm your email address.',
    variables: ['customer.name', 'customer.email', 'verify_url', 'account_url'],
    sample: { customer: { name: 'Sanne de Vries', email: 'sanne@example.com' }, verify_url: 'https://example.com/account/verify?token=…', account_url: 'https://example.com/account' },
    blocks: [header, { type: 'heading', data: { text: 'Welcome, {{customer.name}}' } },
      { type: 'text', data: { html: '<p>Your account at <strong>{{site.name}}</strong> is ready. Please confirm your email address with the button below; then your earlier orders with this address appear in your account too.</p>' } },
      { type: 'button', data: { button: { label: 'Confirm my email address', url: '{{verify_url}}' } } },
      { type: 'text', data: { html: '<p>Did you not create this account? Then you can ignore this e-mail.</p>' } }, footer] },
  { key: 'customer_password_reset', name: 'Shop account: new password', description: 'Sent when a customer asks for a new password in the webshop. The link works once.',
    subject: 'A new password for {{site.name}}', preheader: 'Choose a new password for your account.',
    variables: ['customer.name', 'customer.email', 'reset_url'],
    sample: { customer: { name: 'Sanne de Vries', email: 'sanne@example.com' }, reset_url: 'https://example.com/account/reset?token=…' },
    blocks: [header, { type: 'heading', data: { text: 'A new password' } },
      { type: 'text', data: { html: '<p>Someone asked for a new password for {{customer.email}} at <strong>{{site.name}}</strong>. Choose one with the button below; the link works once.</p><p>Did you not ask for this? Then you can ignore this e-mail; your password stays as it is.</p>' } },
      { type: 'button', data: { button: { label: 'Choose a new password', url: '{{reset_url}}' } } }, footer] },
  { key: 'test', name: 'Test message', description: 'Used by "Send test mail" in the SMTP settings.',
    subject: 'Test mail from {{site.name}}', preheader: 'Your mail settings work.', variables: [], sample: {},
    blocks: [header, { type: 'heading', data: { text: 'It works!' } },
      { type: 'text', data: { html: '<p>This test message was sent by HemWeb CMS. Your SMTP settings are correct.</p>' } }, footer] },
];

module.exports = {
  id: 'mail', name: 'Mail', version: '1.3.0',
  description: 'SMTP settings, visually designed HTML email templates and a mail log.',
  permissions: { 'mail.settings': 'Change SMTP settings', 'mail.templates': 'Design email templates', 'mail.log': 'View the mail log' },
  admin: [
    { id: 'mail-templates', label: 'Email templates', icon: 'mail', perm: 'mail.templates', order: 60 },
    { id: 'mail-log', label: 'Mail log', icon: 'list', perm: 'mail.log', order: 61 },
    { id: 'mail-settings', label: 'SMTP settings', icon: 'send', perm: 'mail.settings', order: 62 },
  ],
  migrations: [{
    id: 'mail_001_initial', version: '1.3.0', order: 10, description: 'Mail: templates and log',
    up(d) {
      d.exec(`
        CREATE TABLE mail_templates (
          id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, description TEXT DEFAULT '',
          subject TEXT NOT NULL DEFAULT '', preheader TEXT DEFAULT '', design TEXT NOT NULL DEFAULT '{}',
          variables TEXT NOT NULL DEFAULT '[]', sample TEXT NOT NULL DEFAULT '{}',
          system INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1, rev INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE mail_log (
          id INTEGER PRIMARY KEY, template_key TEXT, to_email TEXT NOT NULL, subject TEXT, status TEXT NOT NULL,
          error TEXT DEFAULT '', message_id TEXT DEFAULT '', html TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
      `);
      const ins = d.prepare('INSERT INTO mail_templates (key, name, description, subject, preheader, design, variables, sample, system) VALUES (?,?,?,?,?,?,?,?,1)');
      for (const t of SEED) ins.run(t.key, t.name, t.description, t.subject, t.preheader,
        JSON.stringify(T.normalizeDesign({ settings: {}, blocks: t.blocks })), JSON.stringify(t.variables), JSON.stringify(t.sample));
      // Existing Administrator / Shop manager roles get access to the new screens
      for (const r of d.prepare('SELECT id, permissions FROM roles').all()) {
        const p = JSON.parse(r.permissions || '[]');
        if (p.includes('shop.orders') && !p.includes('mail.log')) { p.push('mail.log'); d.prepare('UPDATE roles SET permissions = ? WHERE id = ?').run(JSON.stringify(p), r.id); }
      }
    },
  }, {
    // templates added after 1.3.0: inserted once on sites that already have the template table, in the site's language
    id: 'mail_002_password_reset', version: '1.6.0', order: 20, description: 'Mail: template for the forgotten-password link',
    up(d) { addTemplate(d, 'user_password_reset'); },
  }, {
    id: 'mail_003_shop_accounts', version: '1.11.0', order: 20, description: 'Mail: bank transfer instructions and the webshop’s account e-mails',
    up(d) { for (const k of ['order_bank_transfer', 'customer_welcome', 'customer_password_reset']) addTemplate(d, k); },
  }, {
    id: 'mail_004_order_shipped', version: '1.11.0', order: 21, description: 'Mail: shipping notice with the track & trace link',
    up(d) { addTemplate(d, 'order_shipped'); },
  }, {
    id: 'mail_005_order_refunded', version: '1.12.0', order: 22, description: 'Mail: refund notice for the customer',
    up(d) { addTemplate(d, 'order_refunded'); },
  }, {
    id: 'mail_006_new_device', version: '1.16.0', order: 23, description: 'Mail: confirm a sign-in from a new device',
    up(d) { addTemplate(d, 'user_new_device'); },
  }],
  send, deliver, addTemplate, siteVars: () => siteVars(), settings, loadTemplate, render: T.render, transporter, log, normalizeDesign: T.normalizeDesign, toText: T.toText, fill: T.fill,

  setup({ app, api, gate, live }) {
    const d = () => db.get();
    const tplView = (t) => ({ ...t, design: t.design });

    // Live document per template: everything editable in the designer, autosaved.
    const liveState = (t) => ({ name: t.name, subject: t.subject, preheader: t.preheader || '', enabled: !!t.enabled, design: t.design, sample_text: JSON.stringify(t.sample, null, 2) });
    live.register('mail', {
      perm: 'mail.templates',
      load: (key) => { const t = loadTemplate('id', +key); return t ? liveState(t) : null; },
      normalize: (st) => ({
        name: String(st.name || '').slice(0, 100), subject: String(st.subject || '').slice(0, 250), preheader: String(st.preheader || '').slice(0, 250),
        enabled: !!st.enabled, design: T.normalizeDesign(st.design), sample_text: String(st.sample_text || '{}').slice(0, 50000),
      }),
      save: (key, st) => {
        const t = loadTemplate('id', +key);
        if (!t) throw new Error('template no longer exists');
        let sample = t.sample; try { sample = JSON.parse(st.sample_text || '{}'); } catch {}
        d().prepare(`UPDATE mail_templates SET name = ?, subject = ?, preheader = ?, design = ?, sample = ?, enabled = ?, rev = rev + 1, updated_at = datetime('now') WHERE id = ?`)
          .run(st.name || t.name, st.subject, st.preheader, JSON.stringify(st.design), JSON.stringify(sample), st.enabled ? 1 : 0, t.id);
      },
      renderBlock: (key, st, blockId) => {
        const t = loadTemplate('id', +key);
        let sample = {}; try { sample = JSON.parse(st.sample_text || '{}'); } catch {}
        return T.renderRow(st.design, blockId, { site: siteVars(), ...sample }, 'mail:' + key);
      },
    });
    live.registerForm('mail-settings', 'mail.settings');

    // ---------- SMTP settings ----------
    const view = () => { const s = settings(); const p = security.decrypt(s.pass); return { ...s, pass: '', pass_set: !!p }; };
    api.get('/mail/settings', gate, rbac.requirePerm('mail.settings'), (_req, res) => res.json({ settings: view() }));
    api.put('/mail/settings', gate, rbac.requirePerm('mail.settings'), (req, res, next) => {
      try {
        const b = req.body || {}, s = settings();
        if (b.transport !== undefined) s.transport = b.transport === 'smtp' ? 'smtp' : 'log';
        for (const k of ['host', 'user', 'from_name', 'from_email', 'reply_to', 'admin_email']) if (b[k] !== undefined) s[k] = String(b[k]).trim().slice(0, 200);
        if (b.port !== undefined) s.port = Math.max(1, Math.min(65535, parseInt(b.port, 10) || 587));
        if (b.security !== undefined) s.security = ['tls', 'starttls', 'none'].includes(b.security) ? b.security : 'starttls';
        if (typeof b.pass === 'string' && b.pass) s.pass = b.pass === '-' ? '' : security.encrypt(b.pass);
        for (const k of ['from_email', 'reply_to', 'admin_email']) if (s[k] && !emailOk(s[k])) throw err(400, `"${s[k]}" is not a valid email address`);
        if (s.host && !/^[a-z0-9.-]+$/i.test(s.host)) throw err(400, 'Enter the SMTP host name only, e.g. smtp.example.com');
        if (s.transport === 'smtp' && !s.host) throw err(400, 'Enter the SMTP server');
        db.setSetting('mail', s);
        res.json({ settings: view() });
      } catch (e) { next(e); }
    });
    api.post('/mail/settings/verify', gate, rbac.requirePerm('mail.settings'), async (_req, res, next) => {
      try {
        const tr = transporter();
        if (!tr) throw err(400, 'Mail is set to "log only". Choose SMTP and save first.');
        await tr.verify();
        res.json({ ok: true, message: 'Connected and signed in to the SMTP server.' });
      } catch (e) { next(e.status ? e : err(400, 'SMTP: ' + e.message)); }
    });
    api.post('/mail/settings/test', gate, rbac.requirePerm('mail.settings'), async (req, res, next) => {
      try {
        const to = String(req.body.to || req.user.email);
        if (!emailOk(to)) throw err(400, 'Enter a valid address');
        const r = await send('test', to, {}, { force: true });
        if (r.status === 'failed') throw err(400, 'Sending failed: ' + r.error);
        res.json({ ok: true, ...r, message: r.status === 'sent' ? `Test mail sent to ${to}` : 'SMTP is not configured: the test mail was stored in the mail log.' });
      } catch (e) { next(e); }
    });

    // ---------- templates ----------
    api.get('/mail/block-types', gate, rbac.requirePerm('mail.templates'), (_req, res) => res.json({ types: T.list(), settings_fields: T.SETTINGS_FIELDS }));

    api.get('/mail/templates', gate, rbac.requirePerm('mail.templates'), (_req, res) => {
      res.json({ templates: d().prepare("SELECT id, key, name, description, subject, system, enabled, updated_at FROM mail_templates WHERE key NOT LIKE 'campaign\\_%' ESCAPE '\\' ORDER BY system DESC, name").all().map(t => ({ ...t, system: !!t.system, enabled: !!t.enabled })) });
    });
    api.get('/mail/templates/:id', gate, rbac.requirePerm('mail.templates'), (req, res) => {
      const t = loadTemplate('id', +req.params.id);
      if (!t) return res.status(404).json({ error: 'Template not found' });
      res.json({ template: tplView(t) });
    });
    api.post('/mail/templates', gate, rbac.requirePerm('mail.templates'), (req, res, next) => {
      try {
        const name = String(req.body.name || '').trim().slice(0, 100);
        if (!name) throw err(400, 'Give the template a name');
        const key = String(req.body.key || name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 50) || 'template';
        if (d().prepare('SELECT 1 FROM mail_templates WHERE key = ?').get(key)) throw err(409, 'A template with this key already exists');
        let design = { settings: {}, blocks: [{ type: 'header', data: { title: '{{site.name}}' } }, { type: 'heading', data: { text: name } }, { type: 'text', data: { html: '<p>Your message.</p>' } }, { type: 'footer', data: {} }] };
        if (req.body.copy_from) { const src = loadTemplate('id', +req.body.copy_from); if (src) design = { settings: src.design.settings, blocks: src.design.blocks.map(b => ({ ...b, id: null })) }; }
        const r = d().prepare('INSERT INTO mail_templates (key, name, subject, design) VALUES (?,?,?,?)').run(key, name, req.body.subject || name, JSON.stringify(T.normalizeDesign(design)));
        res.status(201).json({ template: tplView(loadTemplate('id', r.lastInsertRowid)) });
      } catch (e) { next(e); }
    });
    api.put('/mail/templates/:id', gate, rbac.requirePerm('mail.templates'), (req, res, next) => {
      try {
        const t = loadTemplate('id', +req.params.id);
        if (!t) throw err(404, 'Template not found');
        const b = req.body || {};
        if (b.rev !== undefined && +b.rev !== t.rev && !b.force) throw err(409, 'This template was changed by someone else in the meantime', { current: tplView(t) });
        let sample = t.sample;
        if (b.sample !== undefined) { try { sample = typeof b.sample === 'string' ? JSON.parse(b.sample || '{}') : b.sample; } catch { throw err(400, 'Sample data must be valid JSON'); } }
        const design = b.design ? T.normalizeDesign(b.design) : t.design;
        d().prepare(`UPDATE mail_templates SET name = ?, subject = ?, preheader = ?, design = ?, sample = ?, enabled = ?, rev = rev + 1, updated_at = datetime('now') WHERE id = ?`)
          .run(String(b.name ?? t.name).slice(0, 100), String(b.subject ?? t.subject).slice(0, 250), String(b.preheader ?? t.preheader ?? '').slice(0, 250),
            JSON.stringify(design), JSON.stringify(sample), (b.enabled ?? t.enabled) ? 1 : 0, t.id);
        live.invalidate('mail:' + t.id, req.user.name || req.user.email);
        res.json({ template: tplView(loadTemplate('id', t.id)) });
      } catch (e) { next(e); }
    });
    api.post('/mail/templates/:id/blocks', gate, rbac.requirePerm('mail.templates'), (req, res, next) => {
      try { res.json({ block: T.createBlock(req.body.type) }); } catch (e) { next(e); }
    });
    api.delete('/mail/templates/:id', gate, rbac.requirePerm('mail.templates'), (req, res, next) => {
      try {
        const t = loadTemplate('id', +req.params.id);
        if (!t) throw err(404, 'Template not found');
        if (t.system) throw err(400, 'System templates are used by the CMS and cannot be deleted. You can switch them off.');
        d().prepare('DELETE FROM mail_templates WHERE id = ?').run(t.id);
        live.drop('mail:' + t.id, 'This template was deleted');
        res.json({ ok: true });
      } catch (e) { next(e); }
    });

    // Preview document. ?edit=1 shows editor markers and raw {{variables}}; otherwise the sample data is filled in.
    // A posted design (unsaved changes) can be previewed with POST.
    const preview = (req, res) => {
      const t = loadTemplate('id', +req.params.id);
      if (!t) return res.status(404).end();
      const edit = req.query.edit === '1';
      const st = live.state('mail:' + t.id); // includes edits not yet autosaved
      let sample = t.sample; if (st) { try { sample = JSON.parse(st.sample_text || '{}'); } catch {} }
      res.set('Cache-Control', 'no-store');
      res.type('html').send(T.render(st ? st.design : t.design, { site: siteVars(), ...sample }, { edit, subject: st ? st.subject : t.subject, preheader: st ? st.preheader : t.preheader, owner: 'mail:' + t.id }));
    };
    app.get('/admin/mail-preview/:id', gate, rbac.requirePerm('mail.templates'), preview);

    api.post('/mail/templates/:id/send-test', gate, rbac.requirePerm('mail.templates'), async (req, res, next) => {
      try {
        await live.flush('mail:' + req.params.id);
        const t = loadTemplate('id', +req.params.id);
        if (!t) throw err(404, 'Template not found');
        const to = String(req.body.to || req.user.email);
        const r = await send(t.key, to, t.sample, { force: true, template: t });
        if (r.status === 'failed') throw err(400, 'Sending failed: ' + r.error);
        res.json({ ok: true, ...r, message: r.status === 'sent' ? `Sent to ${to} with the sample data` : 'SMTP is not configured: stored in the mail log.' });
      } catch (e) { next(e); }
    });

    // ---------- log ----------
    api.get('/mail/log', gate, rbac.requirePerm('mail.log'), (_req, res) => {
      res.json({ log: d().prepare('SELECT id, template_key, to_email, subject, status, error, created_at FROM mail_log ORDER BY id DESC LIMIT 300').all() });
    });
    app.get('/admin/mail-log/:id', gate, rbac.requirePerm('mail.log'), (req, res) => {
      const m = d().prepare('SELECT html FROM mail_log WHERE id = ?').get(+req.params.id);
      if (!m) return res.status(404).end();
      res.set('Content-Security-Policy', "default-src 'none'; img-src * data:; style-src 'unsafe-inline'").type('html').send(m.html || '');
    });
  },
};
