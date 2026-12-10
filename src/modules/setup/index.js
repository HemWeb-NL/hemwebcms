'use strict';
/*
 * First-run setup wizard (API). Active only while the site has no users.
 * There is no setup code (removed 22 Nov 2026 at the owner's request: it was an inconvenience on every site and
 * demo): whoever opens /admin on a site that isn't set up yet runs the wizard and becomes its administrator.
 * Installs that set ADMIN_EMAIL / ADMIN_PASSWORD in .env skip the wizard.
 */
const fs = require('fs');
const path = require('path');
const db = require('../../core/db');
const config = require('../../core/config');
const security = require('../../core/security');
const themes = require('../../core/themes');
const hemweb = require('../hemweb');

const err = (status, message) => Object.assign(new Error(message), { status });
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || ''));
const codeFile = () => path.join(config.DATA_DIR, 'setup-code.txt');   // from before: removed when found

function needed() {
  return db.get().prepare('SELECT COUNT(*) c FROM users').get().c === 0 && !db.getSetting('setup_complete', false);
}
function begin(log = console.log) {
  try { fs.unlinkSync(codeFile()); } catch { /* none */ }
  if (!needed()) return;
  log('\n  HemWeb CMS is not set up yet: open /admin to set it up.\n');
}

// the payment and shipping connections the wizard offers (no secrets: a new site has none)
function shopInfo() {
  try {
    const pay = require('../shop/payments'), ship = require('../shop/shipping');
    const clean = (fields) => (fields || []).map(({ check, ...f }) => f);
    return {
      payments: pay.view({}).map((p) => ({ id: p.id, name: p.name, about: p.about, fields: p.id === 'mollie' ? [{ name: 'key', label: 'API key', secret: true, mode: true, placeholder: 'test_…' }] : clean(p.fields) })),
      shipping: ship.view({}).providers.map((p) => ({ id: p.id, name: p.name, about: p.about, fields: clean(p.fields) })),
    };
  } catch { return { payments: [], shipping: [] }; }
}

// the webshop the owner chose in the wizard ({ kind: 'shop', payments: { id: fields }, shipping: { id, fields }, pickup,
// own_delivery, tracking, suppliers: { id: fields } }) as settings. Throws (400) on a key a provider refuses, before
// anything is stored.
function shopPlan(plan) {
  if (!plan || plan.kind !== 'shop') return null;
  const pay = require('../shop/payments'), ship = require('../shop/shipping');
  let s = { ...(db.getSetting('shop', {}) || {}) };
  const chosen = plan.payments && typeof plan.payments === 'object' ? plan.payments : {};
  for (const p of pay.PROVIDERS) {
    if (!chosen[p.id]) { if (p.id === 'mollie') s = pay.save(s, 'mollie', { enabled: false }); continue; }
    const f = chosen[p.id] || {};
    const input = { enabled: true };
    for (const [k, v] of Object.entries(f)) if (typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number') input[k] = String(v);
    s = pay.save(s, p.id, input);
  }
  if (plan.shipping && ship.get(String(plan.shipping.id))) {
    const f = plan.shipping.fields && typeof plan.shipping.fields === 'object' ? plan.shipping.fields : {};
    s = ship.save(s, { provider: { ...Object.fromEntries(Object.entries(f).filter(([, v]) => ['string', 'boolean', 'number'].includes(typeof v))), id: String(plan.shipping.id), enabled: true } });
  }
  if (plan.pickup) s.pickup = true;
  // the countries the shop sends to, and the places the owner delivers to themselves (postal code ranges)
  if (Array.isArray(plan.countries)) {
    const cc = [...new Set(plan.countries.map((c) => String(c).toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))].slice(0, 60);
    if (cc.length) s.countries = cc.join(',');
  }
  if (plan.own_delivery && Array.isArray(plan.areas)) {
    s.areas = require('../shop/local').normalizeAreas(plan.areas);
    s.areas_only = !!plan.areas_only && s.areas.length > 0;
  }
  return s;
}

// the end of the wizard for a site that set itself up: the account is made already; the details the owner filled in
// go into the site's own settings (nothing else there changes), and the mail
function finishOwn(s, name, publicUrl, email, mailIn) {
  const cur = db.getSetting('site', {}) || {};
  const text = (v, n) => String(v || '').slice(0, n);
  db.setSetting('site', { ...cur, name: name || cur.name, tagline: s.tagline !== undefined ? text(s.tagline, 300) : cur.tagline,
    email: s.email !== undefined ? text(s.email, 200) : cur.email, phone: s.phone !== undefined ? text(s.phone, 60) : cur.phone,
    address: s.address !== undefined ? text(s.address, 300) : cur.address, public_url: publicUrl || cur.public_url || '' });
  const local = hemweb.managed() && !(mailIn && mailIn.transport === 'smtp' && mailIn.host) ? hemweb.smtpFromEnv() : null;
  const m = local ? { transport: 'smtp', ...local, from_name: name, admin_email: email } : (mailIn || {});
  const curMail = db.getSetting('mail', {}) || {};
  if (m.transport === 'smtp' && m.host) {
    db.setSetting('mail', { ...curMail, transport: 'smtp', host: String(m.host).slice(0, 200), port: parseInt(m.port, 10) || 587, security: ['tls', 'starttls', 'none'].includes(m.security) ? m.security : 'starttls',
      user: String(m.user || '').slice(0, 200), pass: m.pass ? security.encrypt(String(m.pass)) : '', from_name: String(m.from_name || name).slice(0, 200),
      from_email: emailOk(m.from_email) ? m.from_email : '', admin_email: emailOk(m.admin_email) ? m.admin_email : email });
  } else db.setSetting('mail', { ...curMail, transport: curMail.transport || 'log', admin_email: curMail.admin_email || email, from_name: curMail.from_name || name });
  db.setSetting('setup_complete', { at: new Date().toISOString(), version: config.CMS_VERSION, own_site: true });
}

// A site that set itself up before anyone signed in: a site project whose own module chose its theme (the Mo Pai
// Archive's module sets theme "mopai", its menus, pages and modules on the first start). The wizard then only makes
// the administrator (and the mail settings): the look, the modules, the pages and the shop stay as the site made them.
function ownSite() {
  const s = db.getSetting('site', null);
  if (!s || !s.theme || s.theme === 'hemweb') return null;
  if (!themes.list().some((t) => t.id === s.theme)) return null;
  return { theme: s.theme, name: s.name || '', tagline: s.tagline || '', language: s.language || 'en', public_url: s.public_url || '', email: s.email || '', phone: s.phone || '', address: s.address || '' };
}

module.exports = {
  id: 'setup', name: 'Setup wizard', core: true,
  description: 'Guides the first administrator through the installation.',
  permissions: {},
  needed, begin,

  setup({ api, modules }) {
    const guard = (req, res, next) => needed() ? next() : res.status(410).json({ error: 'This site has already been set up' });

    api.get('/setup/status', (_req, res) => {
      if (!needed()) return res.json({ needed: false });
      const t = themes.load('hemweb') || themes.active();
      res.json({
        needed: true, version: config.CMS_VERSION,
        presets: (t.presets || []).map(p => ({ id: p.id, name: p.name, style: p.style, traits: p.traits, dark: p.dark, fonts: p.fonts, shape: p.shape, tokens: p.tokens })),
        default_preset: t.defaultPreset,
        modules: modules.info().filter(m => !m.core).map(m => ({ id: m.id, name: m.name, description: m.description })),
        hemweb: hemweb.wizardInfo(),
        // the site set itself up already (its own theme): the wizard asks only for the account and the mail
        site: ownSite(),
        // a webshop: how customers pay, how orders get to them, and dropshipping suppliers
        shop: shopInfo(),
        dropship: (() => { try { return require('../dropship').providerInfo(); } catch { return []; } })(),
      });
    });

    // no setup code any more; kept so an admin page from before (still in a browser) gets on
    api.post('/setup/verify', guard, (req, res) => res.json({ ok: true }));

    api.post('/setup/finish', guard, async (req, res, next) => {
      try {
        const b = req.body || {};
        const a = b.admin || {};
        const email = String(a.email || '').trim().toLowerCase();
        if (!emailOk(email)) throw err(400, 'Enter a valid email address for your account');
        if (!security.isClientHash(a.hash)) throw err(400, 'Choose a password');
        const s = b.site || {};
        const name = String(s.name || '').trim().slice(0, 120);
        if (!name) throw err(400, 'Give your website a name');
        const publicUrl = String(s.public_url || '').trim().replace(/\/$/, '');
        if (publicUrl && !/^https?:\/\/[^\s/]+$/.test(publicUrl)) throw err(400, 'The website address must look like https://www.example.com');
        const t2 = themes.load('hemweb');
        const preset = (t2?.presets || []).some(p => p.id === b.theme_preset) ? b.theme_preset : t2?.defaultPreset;
        const plan = b.plan && typeof b.plan === 'object' ? b.plan : {};
        const openingHours = s.opening && typeof s.opening === 'object' ? require('../shop/local').normalizeHours(s.opening) : null;   // a wrong time stops here
        const shopNext = shopPlan(plan);   // a key a provider refuses stops here, before anything is stored
        const h = await security.hashPassword(a.hash);
        // a HemWeb server: the email addresses the owner chose are made on the server's own mail server first
        // (an error stops the installation before anything is stored, so the owner can correct it)
        const mailboxes = require('../hemweb/mailboxes');
        const boxes = hemweb.managed() && mailboxes.available() && Array.isArray(b.mailboxes) ? mailboxes.check(b.mailboxes) : [];
        if (boxes.length) await mailboxes.create(boxes);

        const d = db.get();
        const own = ownSite();
        d.transaction(() => {
          const role = d.prepare(`SELECT id FROM roles WHERE permissions LIKE '%"*"%' ORDER BY system DESC, id LIMIT 1`).get();
          d.prepare('INSERT INTO users (email, name, role_id, pass_hash, pass_salt) VALUES (?,?,?,?,?)').run(email, String(a.name || '').slice(0, 100), role.id, h.pass_hash, h.pass_salt);
          if (own) { finishOwn(s, name, publicUrl, email, b.mail); return; }
          const siteLang = ['en', 'nl', 'de'].includes(s.language) ? s.language : 'en';
          if (b.content === 'example' && d.prepare('SELECT COUNT(*) c FROM pages').get().c === 0) require('../../seed').run(() => {}, siteLang);
          require('../../seed').localize(siteLang);
          let homeId = (db.getSetting('site', {}) || {}).home_page_id;
          if (!d.prepare('SELECT COUNT(*) c FROM pages').get().c) {
            const blocks = require('../../core/blocks');
            const ui = require('../../core/ui-i18n');
            const content = JSON.stringify(blocks.normalize([{ type: 'hero', data: { title: name, lead: String(s.tagline || ''), style: 'dark' } }, { type: 'richtext', data: { html: ui.html(siteLang, '<p>Welcome to your new website. Change this text and add pages in the CMS.</p>') } }]));
            homeId = d.prepare("INSERT INTO pages (slug, title, status, draft, published, published_at) VALUES ('home','Home','published',?,?,datetime('now'))").run(content, content).lastInsertRowid;
            d.prepare("INSERT INTO nav_items (menu, label, page_id, sort) VALUES ('main','Home',?,0)").run(homeId);
            // a contact page with the contact form, the details from this wizard and a map
            const contact = JSON.stringify(blocks.normalize(ui.deep(siteLang, [
              { type: 'hero', data: { eyebrow: 'Contact', title: 'Get in touch', lead: 'Send us a message, we will get back to you soon.', style: 'light' } },
              { type: 'form', data: { form: 'contact', title: 'Send us a message', aside: 'contact', style: 'card' } },
              ...(String(s.address || '').trim() ? [{ type: 'map', data: { provider: 'google', zoom: '16', height: 'md', consent: 'click', details: false } }] : []),
            ])));
            const contactId = d.prepare("INSERT INTO pages (slug, title, status, sort, draft, published, published_at) VALUES ('contact','Contact','published',1,?,?,datetime('now'))").run(contact, contact).lastInsertRowid;
            d.prepare("INSERT INTO nav_items (menu, label, page_id, sort) VALUES ('main','Contact',?,1)").run(contactId);
            // the footer shows the contact details from the settings, so they stay the same everywhere
            const foot = JSON.stringify(blocks.normalize([{ type: 'contact', data: { title: '', show: ['name', 'address', 'email', 'phone'], layout: 'compact' } }]));
            for (const [key, label] of [['announcement', ui.t(siteLang, 'Announcement bar')], ['footer', ui.t(siteLang, 'Footer')]])
              d.prepare('INSERT OR IGNORE INTO fixed_blocks (key, name, draft, published) VALUES (?,?,?,?)').run(key, label, key === 'footer' ? foot : '[]', key === 'footer' ? foot : '[]');
          }
          db.setSetting('site', { name, tagline: String(s.tagline || '').slice(0, 300), email: String(s.email || '').slice(0, 200), phone: String(s.phone || '').slice(0, 60),
            address: String(s.address || '').slice(0, 300), hours: String(s.hours || '').slice(0, 600), opening: openingHours, language: ['en', 'nl', 'de'].includes(s.language) ? s.language : 'en', public_url: publicUrl,
            theme: 'hemweb', theme_preset: preset, home_page_id: homeId });
          // modules
          const off = [];
          for (const m of modules.info().filter(x => !x.core)) if (b.modules && b.modules[m.id] === false) off.push(m.id);
          // the kind of site decides the webshop features
          if (plan.kind === 'blog' || plan.kind === 'info') for (const id of ['shop', 'dropship', 'tracking']) if (!off.includes(id)) off.push(id);
          if (plan.kind === 'shop') {
            for (const id of ['shop', ...(plan.shop_kind && plan.shop_kind !== 'stock' ? ['dropship'] : []), ...(plan.tracking ? ['tracking'] : [])]) { const i = off.indexOf(id); if (i >= 0) off.splice(i, 1); }
            if (plan.shop_kind === 'stock' && !off.includes('dropship')) off.push('dropship');
            if (!plan.tracking && !off.includes('tracking')) off.push('tracking');
          }
          db.setSetting('modules_disabled', off);
          // mail (on a HemWeb server: the mail server it installed, unless the owner entered another)
          const local = hemweb.managed() && !(b.mail && b.mail.transport === 'smtp' && b.mail.host) ? hemweb.smtpFromEnv() : null;
          const m = local ? { transport: 'smtp', ...local, from_name: name, admin_email: email } : (b.mail || {});
          if (m.transport === 'smtp' && m.host) {
            db.setSetting('mail', { transport: 'smtp', host: String(m.host).slice(0, 200), port: parseInt(m.port, 10) || 587, security: ['tls', 'starttls', 'none'].includes(m.security) ? m.security : 'starttls',
              user: String(m.user || '').slice(0, 200), pass: m.pass ? security.encrypt(String(m.pass)) : '', from_name: String(m.from_name || name).slice(0, 200),
              from_email: emailOk(m.from_email) ? m.from_email : '', reply_to: '', admin_email: emailOk(m.admin_email) ? m.admin_email : email });
          } else db.setSetting('mail', { transport: 'log', admin_email: email, from_name: name });
          // the webshop from the wizard: payments, delivery, suppliers
          if (shopNext) db.setSetting('shop', shopNext);
          if (plan.kind === 'shop' && plan.suppliers && typeof plan.suppliers === 'object' && Object.keys(plan.suppliers).length) {
            const providers = {};
            for (const [id, f] of Object.entries(plan.suppliers)) providers[id] = { ...(f && typeof f === 'object' ? f : {}), enabled: true };
            try { require('../dropship').saveSettings({ providers }); } catch (e) { console.warn('[setup] dropshipping:', e.message); }
          }
          if (plan.kind === 'shop' && plan.tracking) db.setSetting('tracking', { ...(db.getSetting('tracking', {}) || {}), enabled: true });
          // payments (older wizards: Mollie keys only)
          const p = b.shop || {};
          if (p.test_key || p.live_key) {
            const shop = db.getSetting('shop', {}) || {};
            if (/^test_\w+/.test(p.test_key || '')) shop.test_key = security.encrypt(p.test_key.trim());
            if (/^live_\w+/.test(p.live_key || '')) shop.live_key = security.encrypt(p.live_key.trim());
            shop.mode = shop.live_key && p.mode === 'live' ? 'live' : 'test';
            db.setSetting('shop', shop);
          }
          // analytics
          const an = b.analytics || {};
          const gaId = String(an.ga_id || '').trim().toUpperCase();
          db.setSetting('analytics', { ...(db.getSetting('analytics', {}) || {}), builtin: an.builtin !== false, ga_enabled: /^G-[A-Z0-9]{4,15}$/.test(gaId), ga_id: gaId, ga_require_consent: true });
          db.setSetting('setup_complete', { at: new Date().toISOString(), version: config.CMS_VERSION });
        })();
        const user = d.prepare('SELECT id FROM users WHERE email = ?').get(email);
        // ... and connected to the owner's webmail, so the mail is there when the CMS opens
        for (const x of boxes) {
          try { require('../webmail').addAccount(user.id, mailboxes.webmailFields(x.address, x.password, String(a.name || '').slice(0, 100))); }
          catch (e) { console.warn(`[setup] webmail for ${x.address}: ${e.message}`); }
        }
        security.audit('setup_completed', { userId: user.id, email, ip: req.ip, ua: req.get('user-agent'), ...(boxes.length ? { detail: boxes.map((x) => x.address).join(', ') } : {}) });
        const { token, csrf } = security.createSession(user.id, req, 'password');
        // the owner's browser is a known device from the start: no e-mail to confirm it later (10 Dec 2026)
        const dev = require('../users/devices').remember(req, user.id, email);
        res.setHeader('Set-Cookie', dev ? [security.cookieHeader(token, security.TTL / 1000), dev] : security.cookieHeader(token, security.TTL / 1000));
        res.json({ ok: true, csrf });
      } catch (e) { next(e); }
    });
  },
};
