'use strict';
// Example website, installed once on an empty site. Everything here is editable in the admin. (Never link to the admin
// from a public page: visitors have no business there and it tells bots where to knock.)
const db = require('./core/db');
const blocks = require('./core/blocks');
const ui = require('./core/ui-i18n');

// Dutch example site: Dutch addresses too
const SLUG_NL = { about: 'over-ons', approach: 'werkwijze', services: 'diensten', 'web-applications': 'webapplicaties', shop: 'winkel' };

function run(log = console.log, lang = 'en') {
  const d = db.get();
  const nl = ui.norm(lang) === 'nl';
  const slug = (x) => (nl && SLUG_NL[x]) || x;
  const path = (u) => typeof u === 'string' && u.startsWith('/') && !u.startsWith('/product/') && !u.startsWith('/admin') ? u.split('/').map(slug).join('/') : u;
  const urls = (v) => Array.isArray(v) ? v.map(urls) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'url' ? path(x) : urls(x)])) : v;
  const L = (v) => urls(ui.deep(lang, v));
  const T = (x) => ui.tr(lang, x);
  const N = (list) => JSON.stringify(L(blocks.normalize(list)));   // defaults filled in first, then translated
  const tx = d.transaction(() => {
    const page = (parent, pslug, title, list, extra = {}) => {
      const content = N(list);
      const r = d.prepare(`INSERT INTO pages (parent_id, slug, title, status, sort, draft, published, published_at, meta_description, template)
        VALUES (?,?,?,?,?,?,?,datetime('now'),?,?)`).run(parent, slug(pslug), T(title), 'published', extra.sort || 0, content, content, T(extra.description || ''), extra.template || 'default');
      return r.lastInsertRowid;
    };
    const closing = { type: 'fixed', data: { key: 'closing' } };

    const home = page(null, 'home', 'Home', [
      { type: 'hero', data: { eyebrow: '20+ years of web development', title: 'Custom web applications that simply work', lead: 'We design, build and host websites, web shops and web applications. Fully tested, and the source code is yours.', button: { label: 'Request a quote', url: '/contact' }, secondary: { label: 'Our services', url: '/services' }, style: 'dark' } },
      { type: 'cards', data: { title: 'What we do', lead: 'From a single landing page to a complete client portal.', tone: 'light', items: [
        { title: 'Web applications', text: 'Portals, planners, dashboards and integrations, built to fit the way you work.', link: { label: 'Read more', url: '/services/web-applications' } },
        { title: 'Web shops', text: 'Fast shops with iDEAL and other payment methods through Mollie.', link: { label: 'Visit the demo shop', url: '/shop' } },
        { title: 'Hosting', text: 'Every project on its own server: high security and optimal performance.', link: { label: 'Hosting', url: '/services/hosting' } },
      ] } },
      { type: 'products', data: { title: 'From the shop', lead: 'This demo shop pays with Mollie in test mode.', limit: 3, mobile: 'carousel', more: { label: 'Visit the shop', url: '/shop' } } },
      { type: 'faq', data: { title: 'Questions', items: [
        { q: 'Who owns the source code?', a: 'You do. The code is delivered to your own repository.' },
        { q: 'Can I edit the website myself?', a: 'Yes. Every page can be edited by clicking on it in the CMS edit mode.' },
      ] } },
      closing,
    ], { description: 'Example website built with HemWeb CMS.' });

    const about = page(null, 'about', 'About', [
      { type: 'hero', data: { eyebrow: 'About', title: 'A small team with a lot of experience', lead: 'We listen first, then design, build, test and keep your site running.', style: 'light' } },
      { type: 'richtext', data: { html: '<h2>How we work</h2><p>Every project starts with a conversation about what you need. We write it down, plan the solution and build it in short steps that you can follow.</p><ul><li>Fully tested</li><li>You own the source code</li><li>One clear hourly rate</li></ul>' } },
      closing,
    ], { sort: 1 });
    page(about, 'team', 'Team', [
      { type: 'hero', data: { eyebrow: 'About', title: 'The team', lead: 'The people behind the code.', style: 'light' } },
      { type: 'cards', data: { title: '', items: [{ title: 'Development', text: 'Node.js, databases, integrations and security.' }, { title: 'Design', text: 'Clean interfaces that work on every screen.' }, { title: 'Support', text: 'Updates, monitoring and quick answers.' }] } },
    ]);
    page(about, 'approach', 'Our approach', [
      { type: 'hero', data: { eyebrow: 'About', title: 'Our approach', style: 'light', lead: 'Four phases, from first conversation to live site.' } },
      { type: 'cards', data: { tone: 'slab', title: 'Four phases', items: [
        { title: '1. Listen and document', text: 'Your wishes and needs, written down as the basis for the quote.' },
        { title: '2. Plan and design', text: 'Solution, system architecture and automation.' },
        { title: '3. Build, test and review', text: 'Developed in steps and tested end to end.' },
        { title: '4. Launch and maintain', text: 'Monitoring, updates and security after go-live.' },
      ] } },
    ], { sort: 1 });

    const services = page(null, 'services', 'Services', [
      { type: 'hero', data: { eyebrow: 'Services', title: 'Everything around web development', lead: 'Pick a service to read more.', style: 'light' } },
      { type: 'cards', data: { items: [
        { title: 'Web applications', text: 'Portals, planners and dashboards.', link: { label: 'Read more', url: '/services/web-applications' } },
        { title: 'Hosting', text: 'Your own server, monitored and maintained.', link: { label: 'Read more', url: '/services/hosting' } },
      ] } },
      closing,
    ], { sort: 2 });
    page(services, 'web-applications', 'Web applications', [
      { type: 'hero', data: { eyebrow: 'Services', title: 'Web applications', lead: 'Software that fits your process instead of the other way round.', style: 'light' } },
      { type: 'richtext', data: { html: '<p>Client portals, online planners, booking systems and links with your existing software. Built with Node.js and tested end to end.</p>' } },
      closing,
    ]);
    page(services, 'hosting', 'Hosting', [
      { type: 'hero', data: { eyebrow: 'Services', title: 'Hosting', lead: 'No shared hosting: every project runs on its own server.', style: 'light' } },
      { type: 'richtext', data: { html: '<p>We take care of monitoring, updates and security, so your site stays fast and safe.</p>' } },
      { type: 'packages', data: { title: 'Hosting packages', lead: 'All packages include SSL, monitoring and updates. Prices excluding VAT.', mobile: 'carousel', cols: 'auto', items: [
        { name: 'Start', price: '€ 29', period: '/ month', text: 'For a simple website.', features: 'Own server\nSSL certificate\nWeekly backups\n- Webshop', button: { label: 'Choose Start', url: '/contact' } },
        { name: 'Business', badge: 'Most chosen', price: '€ 59', period: '/ month', text: 'For growing companies.', features: 'Own server\nSSL certificate\nDaily backups\nWebshop', button: { label: 'Choose Business', url: '/contact' }, highlight: true },
        { name: 'Pro', price: '€ 119', period: '/ month', text: 'For web applications.', features: 'Own server\nSSL certificate\nHourly backups\nWebshop\nPriority support', button: { label: 'Choose Pro', url: '/contact' } },
      ] } },
    ], { sort: 1 });

    const shop = page(null, 'shop', 'Shop', [
      { type: 'hero', data: { eyebrow: 'Demo shop', title: 'Shop', lead: 'Payments run through Mollie. In test mode no real money is charged.', style: 'light' } },
      { type: 'products', data: { title: '', limit: 0, cols: '3', mobile: 'two', ratio: 'square' } },
    ], { sort: 3 });
    const contact = page(null, 'contact', 'Contact', [
      { type: 'hero', data: { eyebrow: 'Contact', title: 'Let’s talk', lead: 'Tell us what you need. You will hear from us within two working days.', style: 'light' } },
      { type: 'form', data: { form: 'contact', title: 'Send us a message', aside: 'contact', style: 'card' } },
      { type: 'map', data: { provider: 'google', zoom: '16', height: 'md', consent: 'click', details: true } },
    ], { sort: 4 });

    // Fixed blocks
    const fixed = (key, name, description, list) => d.prepare('INSERT INTO fixed_blocks (key, name, description, draft, published) VALUES (?,?,?,?,?)').run(key, T(name), T(description), N(list), N(list));
    fixed('announcement', 'Announcement bar', 'Thin bar above the header on every page. Leave the text empty to hide it.', [
      { type: 'richtext', data: { html: '<p>This is a demo of <strong>HemWeb CMS</strong>: every text and picture on this site can be changed in the CMS.</p>', width: 'wide' } }]);
    fixed('footer', 'Footer', 'Text in the footer of every page.', [
      { type: 'contact', data: { title: '', show: ['name', 'address', 'email', 'phone'], layout: 'compact' } }]);
    fixed('closing', 'Closing call to action', 'Dark band at the bottom of most pages.', [
      { type: 'cta', data: { title: 'Have an idea? Let’s build it.', text: 'Tell us what you need and get a quote within two working days.', button: { label: 'Request a quote', url: '/contact' } } }]);

    // Navigation
    const navIns = d.prepare('INSERT INTO nav_items (menu, parent_id, label, page_id, url, sort) VALUES (?,?,?,?,?,?)');
    const nav = { run: (m, p, label, id, url, sort) => navIns.run(m, p, T(label), id, url, sort) };
    nav.run('main', null, 'Home', home, '', 0);
    const a = nav.run('main', null, 'About', about, '', 1).lastInsertRowid;
    const kids = d.prepare("SELECT id, title FROM pages WHERE parent_id = ? ORDER BY sort");
    kids.all(about).forEach((p, i) => nav.run('main', a, p.title, p.id, '', i));
    const s = nav.run('main', null, 'Services', services, '', 2).lastInsertRowid;
    kids.all(services).forEach((p, i) => nav.run('main', s, p.title, p.id, '', i));
    nav.run('main', null, 'Shop', shop, '', 3);
    nav.run('main', null, 'Contact', contact, '', 4);
    nav.run('footer', null, 'Services', services, '', 0);
    nav.run('footer', null, 'Shop', shop, '', 1);
    nav.run('footer', null, 'Contact', contact, '', 2);

    // Products
    const prodIns = d.prepare('INSERT INTO products (slug, name, summary, description, price_cents, vat_rate, stock, sort) VALUES (?,?,?,?,?,?,?,?)');
    const prod = { run: (sl, name, sum, desc, ...rest) => prodIns.run(sl, T(name), T(sum), ui.html(lang, desc), ...rest) };
    const prod2 = d.prepare('UPDATE products SET category = ?, featured = ?, compare_cents = ? WHERE slug = ?');
    prod.run('network-h-mug', 'Network H mug', 'Ceramic mug with the red hub.', '<p>350 ml ceramic mug, dishwasher safe.</p>', 1495, 21, 25, 0);
    prod.run('hemweb-hoodie', 'HemWeb hoodie', 'Charcoal hoodie, soft organic cotton.', '<p>Organic cotton, charcoal with a small red logo.</p>', 5995, 21, 10, 1);
    prod.run('strippenkaart-10', 'Hours card, 10 hours', 'Ten development hours, valid for 12 months.', '<p>Use the hours for changes, new features or support.</p>', 29000, 21, null, 2);
    prod2.run(T('Merchandise'), 1, 1995, 'network-h-mug'); prod2.run(T('Merchandise'), 0, null, 'hemweb-hoodie'); prod2.run(T('Services'), 1, null, 'strippenkaart-10');

    db.setSetting('site', { name: 'HemWeb Demo', tagline: T('Custom web applications and hosting'), email: 'hello@example.com', phone: '+31 20 000 0000',
      address: T('Example street 1, 1234 AB Amsterdam'), theme: 'hemweb', home_page_id: home, language: nl ? 'nl' : 'en', public_url: '' });
  });
  tx();
  log('[seed] Example website installed (pages, subpages, navigation, fixed blocks and a demo shop).');
}

// A Dutch site: the system emails and the ready-made contact form in Dutch (they stay editable)
function localize(lang) {
  if (ui.norm(lang) !== 'nl') return;
  const d = db.get();
  if (d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_templates'").get())
    for (const t of d.prepare('SELECT id, subject, preheader, design FROM mail_templates WHERE system = 1').all())
      d.prepare('UPDATE mail_templates SET subject = ?, preheader = ?, design = ? WHERE id = ?').run(ui.tr(lang, t.subject), ui.tr(lang, t.preheader || ''), JSON.stringify(ui.deep(lang, JSON.parse(t.design || '{}'))), t.id);
  if (d.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='forms'").get())
    for (const f of d.prepare('SELECT id, name, fields, settings FROM forms').all()) {
      const fields = JSON.parse(f.fields || '[]').map(x => ({ ...x, label: ui.tr(lang, x.label), placeholder: ui.tr(lang, x.placeholder), help: ui.tr(lang, x.help), options: String(x.options || '').split('\n').map(o => ui.tr(lang, o)).join('\n') }));
      d.prepare('UPDATE forms SET name = ?, fields = ?, settings = ? WHERE id = ?').run(ui.tr(lang, f.name), JSON.stringify(fields), JSON.stringify(ui.deep(lang, JSON.parse(f.settings || '{}'))), f.id);
    }
}

module.exports = { run, localize };
