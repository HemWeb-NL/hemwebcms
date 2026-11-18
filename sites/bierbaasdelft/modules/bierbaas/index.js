'use strict';
/*
 * Bier Baas Delft on HemWeb CMS: the site module.
 *
 * The webshop itself (products, cart, checkout, Mollie, accounts with Google and Apple, saved addresses, orders,
 * opening hours, delivery areas, age check, address lookup, deposit) is the CMS's own shop. This module adds what is
 * particular to Bier Baas Delft:
 *   - the move from the old shop: catalog, photos, delivery areas, pages, menus, theme and shop settings, imported
 *     once from ./import (made by tools/export-bierbaas.js), so an empty site starts as the complete shop;
 *   - blocks: the photo header with the postal code check, the category tiles and the "beer delivered in …" links;
 *   - a page per place ("Bier bezorgen in Delft") from the delivery areas, a sitemap, and the old addresses (/bier/…,
 *     /winkelmand, /afrekenen, …) moved permanently (301) to the new ones;
 *   - the Delft blue look (fonts, tiles) on top of the CMS theme: ./assets/bierbaas.css.
 * Everything imported stays editable in /admin.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// the CMS's own code (this module runs inside it)
const CMS = process.env.HEMWEB_CODE_DIR || (require.main && require.main.filename ? path.dirname(require.main.filename) : path.resolve(__dirname, '..', '..', '..', '..'));
const cms = (p) => require(path.join(CMS, 'src', p));
const IMPORT = path.join(__dirname, 'import');
const VERSION = '1.0.0';

const slugify = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nl = (cents) => (cents / 100).toFixed(2).replace('.', ',');
const pct = (n) => String(Math.round(n * 10) / 10).replace('.', ',');

// ---------------------------------------------------------------- the opening hours Bier Baas starts with
// (change them under Webshop → Bezorging & openingstijden)
const HOURS = {
  tz: 'Europe/Amsterdam',
  week: { mon: [['16:00', '23:00']], tue: [['16:00', '23:00']], wed: [['16:00', '23:00']], thu: [['16:00', '23:00']], fri: [['14:00', '01:00']], sat: [['12:00', '01:00']], sun: [['12:00', '22:00']] },
  exceptions: [{ date: '2026-12-25', ranges: [], note: 'Eerste kerstdag' }, { date: '2026-12-31', ranges: [['12:00', '18:00']], note: 'Oudejaarsdag' }, { date: '2027-01-01', ranges: [['16:00', '22:00']], note: 'Nieuwjaarsdag' }],
};

// ---------------------------------------------------------------- import
// the privacy statement (its tables need HemWeb CMS 1.12.0 or newer: older versions dropped tables from text)
const PRIVACY_HTML = '<p><em>Dit is een voorbeeldtekst die past bij hoe de webshop technisch werkt. Vul je bedrijfsgegevens in en laat de tekst nakijken voordat de winkel live gaat.</em></p>'
  + '<h2>Wie zijn wij</h2><p>Bier Baas Delft is verantwoordelijk voor de verwerking van je persoonsgegevens via deze webshop. E-mail: <a href="mailto:info@bierbaasdelft.nl">info@bierbaasdelft.nl</a>. [Vul hier je adres en KvK-nummer in.]</p>'
  + '<h2>Welke gegevens we gebruiken en waarom</h2><table><thead><tr><th>Gegevens</th><th>Waarvoor</th><th>Grondslag</th></tr></thead><tbody>'
  + '<tr><td>Naam, adres, postcode, woonplaats</td><td>Je bestelling bezorgen en controleren of we op je adres bezorgen</td><td>Uitvoering van de overeenkomst</td></tr>'
  + '<tr><td>E-mailadres</td><td>Orderbevestiging en berichten over je bezorging sturen</td><td>Uitvoering van de overeenkomst</td></tr>'
  + '<tr><td>Telefoonnummer</td><td>Contact opnemen bij de bezorging</td><td>Uitvoering van de overeenkomst</td></tr>'
  + '<tr><td>Geboortedatum</td><td>Controleren dat je 18 jaar of ouder bent</td><td>Wettelijke verplichting (Alcoholwet)</td></tr>'
  + '<tr><td>Account (als je er een maakt): e-mailadres, naam, telefoon, bewaarde adressen en een versleutelde vorm van je wachtwoord</td><td>Sneller bestellen en je bestellingen terugzien</td><td>Uitvoering van de overeenkomst (je kiest zelf voor een account)</td></tr>'
  + '<tr><td>Bestelling en betaalstatus</td><td>Je bestelling afhandelen, terugbetalen en onze administratie</td><td>Uitvoering van de overeenkomst en wettelijke verplichting (fiscale bewaarplicht)</td></tr>'
  + '</tbody></table><p>Bij de bezorging controleren we je identiteitsbewijs. Daarvan maken of bewaren we geen kopie. Je betaalgegevens voer je in bij Mollie; die zien wij niet.</p>'
  + '<h2>Met wie we gegevens delen</h2><ul><li><strong>Mollie</strong> verwerkt je betaling: het bedrag, het bestelnummer en wat je zelf bij Mollie invult.</li><li><strong>PDOK (Kadaster)</strong>: om je adres aan te vullen sturen we je postcode en huisnummer vanaf onze server naar de adresdienst van de overheid. De kaart op de bezorgpagina haalt de achtergrondkaart rechtstreeks bij PDOK op; daarbij ziet PDOK je IP-adres, net als bij elke website die je bezoekt.</li><li><strong>Google en Apple</strong>: kies je voor inloggen met Google of Apple, dan krijgen wij van hen je naam, e-mailadres en een vaste code voor je account. Wij sturen hen niets over je bestellingen.</li><li><strong>Onze e-maildienst</strong> verstuurt de bevestigingsmails, <strong>onze hostingpartij</strong> beheert de server.</li></ul><p>We verkopen je gegevens nooit en gebruiken ze niet voor reclame van anderen.</p>'
  + '<h2>Hoe lang we gegevens bewaren</h2><p>Bestellingen en de bijbehorende gegevens bewaren we 7 jaar, omdat de fiscale bewaarplicht dat vereist. Je account bewaren we tot je het verwijdert; dat kan zelf onder Mijn account.</p>'
  + '<h2 id="cookies">Cookies</h2><p>We gebruiken alleen <strong>functionele cookies</strong>. Daarvoor is geen toestemming nodig, maar we vertellen je graag wat ze doen.</p><table><thead><tr><th>Naam</th><th>Waarvoor</th><th>Bewaartermijn</th></tr></thead><tbody>'
  + '<tr><td><code>hw_age</code></td><td>Onthoudt dat je hebt bevestigd 18 jaar of ouder te zijn</td><td>1 jaar</td></tr>'
  + '<tr><td><code>hw_customer</code></td><td>Houdt je ingelogd in Mijn account (alleen als je inlogt)</td><td>Tot je uitlogt, of 30 dagen</td></tr>'
  + '</tbody></table><p>Je winkelwagen bewaren we in je eigen browser (lokale opslag), niet op onze server. We gebruiken <strong>geen</strong> tracking- of advertentiecookies. Onze bezoekersstatistieken zijn anoniem en zonder cookies. Lettertypes laden we vanaf onze eigen server.</p>'
  + '<h2>Je rechten</h2><p>Je mag je gegevens inzien, laten verbeteren of laten verwijderen (voor zover we ze niet wettelijk moeten bewaren), en bezwaar maken tegen het gebruik ervan. Mail daarvoor naar <a href="mailto:info@bierbaasdelft.nl">info@bierbaasdelft.nl</a>. We reageren binnen een maand. Ben je het niet eens met hoe we met je gegevens omgaan? Dan kun je een klacht indienen bij de <a href="https://www.autoriteitpersoonsgegevens.nl" rel="noopener">Autoriteit Persoonsgegevens</a>.</p>';

function summaryOf(p) {
  const cl = p.volume_ml ? `${Math.round(p.volume_ml / 10)} cl` : '';
  const abv = p.abv || p.abv === 0 ? `${pct(p.abv)}%` : '';
  if (p.category === 'wijn' || p.category === 'champagne') return [`Fles van ${cl || '75 cl'}`, abv, p.style].filter(Boolean).join(' · ');
  const can = /blik/i.test(p.name) || p.category === 'blikken';
  const what = p.pack_size > 1 ? `${p.pack_size} ${can ? 'blikjes' : 'flesjes'} van ${cl}` : can ? `Blikje van ${cl}` : `Fles van ${cl}`;
  return [what, abv, p.style].filter(Boolean).join(' · ');
}

function importAll(d, log = () => {}) {
  const config = cms('core/config');
  const blocks = cms('core/blocks');
  const cat = JSON.parse(fs.readFileSync(path.join(IMPORT, 'catalog.json'), 'utf8'));
  const sizes = (() => { try { return JSON.parse(fs.readFileSync(path.join(IMPORT, 'media.json'), 'utf8')); } catch { return {}; } })();
  const getSetting = (k, f) => { const r = d.prepare('SELECT value FROM settings WHERE key = ?').get(k); try { return r ? JSON.parse(r.value) : f; } catch { return f; } };
  const setSetting = (k, v) => d.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v));
  const N = (list) => JSON.stringify(blocks.normalize(list));

  // photos into the media library (/uploads/<name>), the originals kept as they are
  const media = path.join(IMPORT, 'media');
  let photos = 0;
  for (const f of fs.existsSync(media) ? fs.readdirSync(media).sort() : []) {
    const to = path.join(config.UPLOAD_DIR, f);
    if (!fs.existsSync(to)) fs.copyFileSync(path.join(media, f), to);
    if (d.prepare('SELECT 1 FROM media WHERE filename = ?').get(f)) continue;
    const s = sizes[f] || {};
    const mime = /\.png$/i.test(f) ? 'image/png' : /\.jpe?g$/i.test(f) ? 'image/jpeg' : 'image/webp';
    const alt = f.startsWith('bbd-hero') ? 'Flesjes bier, wijn en champagne in gemalen ijs voor Delfts blauwe tegels' : f === 'bbd-logo.png' ? 'Bier Baas Delft' : (cat.products.find((p) => p.image === f) || {}).name || '';
    d.prepare('INSERT INTO media (filename, original, mime, size, alt, width, height, processed) VALUES (?,?,?,?,?,?,?,?)')
      .run(f, f, mime, s.size || fs.statSync(to).size, alt, s.width || null, s.height || null, 'bierbaas-import');
    photos++;
  }

  // the postal code areas of the map (CBS / PDOK), so the map shows without fetching them again
  try {
    const pc4 = JSON.parse(fs.readFileSync(path.join(IMPORT, 'pc4.json'), 'utf8'));
    const file = path.join(config.DATA_DIR, 'cache', `pc4-${pc4.bbox.replace(/,/g, '_')}.json`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ at: Date.now(), bbox: pc4.bbox, shapes: pc4.shapes }));
  } catch { /* no map shapes in the import: the CMS fetches them */ }

  // products
  const catName = Object.fromEntries(cat.categories.map((c) => [c.slug, c.name]));
  const catSort = Object.fromEntries(cat.categories.map((c) => [c.slug, c.sort]));
  const ins = d.prepare(`INSERT INTO products (slug, name, summary, description, price_cents, vat_rate, stock, image, active, sort, category, featured, compare_cents, deposit_cents, units, unit_label, brand)
    VALUES (@slug, @name, @summary, @description, @price_cents, @vat_rate, @stock, @image, @active, @sort, @category, @featured, @compare_cents, @deposit_cents, @units, @unit_label, @brand)`);
  let products = 0;
  cat.products.forEach((p, i) => {
    if (d.prepare('SELECT 1 FROM products WHERE slug = ?').get(p.slug)) return;
    const can = /blik/i.test(p.name) || p.category === 'blikken';
    ins.run({
      slug: p.slug, name: p.name, summary: summaryOf(p), description: p.description ? `<p>${esc(p.description)}</p>` : '',
      price_cents: p.price_cents, compare_cents: p.regular_cents && p.regular_cents > p.price_cents ? p.regular_cents : null,
      // drinks with at most 0.5% alcohol have the low VAT rate (9%), alcohol the high one (21%)
      vat_rate: p.abv !== null && p.abv !== undefined && p.abv <= 0.5 ? 9 : 21,
      stock: p.stock ?? null, image: p.image ? '/uploads/' + p.image : '', active: p.active ? 1 : 0, featured: p.featured ? 1 : 0,
      sort: (catSort[p.category] ?? 9) * 100 + i, category: catName[p.category] || '',
      deposit_cents: p.deposit_cents || null, units: p.pack_size > 1 ? p.pack_size : null, unit_label: can ? 'blik' : 'fles', brand: p.brand || '',
    });
    products++;
  });

  // pages (only on a site without pages: an existing site keeps its own)
  const hasPages = d.prepare('SELECT COUNT(*) c FROM pages').get().c > 0;
  let home = null;
  if (!hasPages) {
    const page = (parent, slug, title, list, extra = {}) => {
      const content = N(list);
      return d.prepare(`INSERT INTO pages (parent_id, slug, title, status, sort, draft, published, published_at, meta_title, meta_description, template, lang)
        VALUES (?,?,?,?,?,?,?,datetime('now'),?,?,?,?)`).run(parent, slug, title, 'published', extra.sort || 0, content, content, extra.meta_title || '', extra.description || '', extra.template || 'default', 'nl').lastInsertRowid;
    };
    const head = (eyebrow, title, lead) => ({ type: 'hero', data: { eyebrow, title, lead, style: 'light' } });
    home = page(null, 'home', 'Home', [
      { type: 'bbd_hero', data: { ...SITE_BLOCKS.bbd_hero.defaults } },
      { type: 'products', data: { title: 'In de aanbieding', source: 'sale', limit: 8, cols: '4', mobile: 'two', ratio: 'square', show: ['image', 'price', 'button', 'badge'], button_text: 'In winkelwagen', more: { label: 'Alle aanbiedingen', url: '/assortiment?sort=sale#products' } } },
      { type: 'products', data: { title: 'Nu ijskoud in de koeling', source: 'featured', limit: 4, cols: '4', mobile: 'two', ratio: 'square', show: ['image', 'price', 'button', 'badge'], button_text: 'In winkelwagen', more: { label: 'Hele assortiment', url: '/assortiment' } } },
      { type: 'bbd_categories', data: { title: 'Kratten, blikken, wijn en champagne' } },
      { type: 'cards', data: { title: '', tone: 'light', cols: '3', items: [
        { title: 'IJskoud aan de deur', text: 'Je kratten en blikken komen rechtstreeks uit de koeling. Meteen openen dus.' },
        { title: 'Altijd gratis bezorgd', text: 'Geen bezorgkosten, geen minimumbedrag. Je betaalt alleen je drankjes en het statiegeld.' },
        { title: 'Betalen met iDEAL', text: 'Je betaalt veilig via Mollie: iDEAL, creditcard, Bancontact of Apple Pay.' },
      ] } },
      { type: 'opening_hours', data: { title: 'Wanneer bezorgen we?', lead: 'Bestellen kan als we open zijn. Daarbuiten kun je gewoon rondkijken en je winkelwagen vullen.', status: true } },
    ], { meta_title: 'Bier Baas Delft: krat ijskoud bier, snel en gratis bezorgd', description: 'Een krat ijskoud bier, snel en gratis bezorgd in Delft, Den Haag, Rotterdam en omgeving. Kratten en blikken van Heineken, Hertog Jan, Grolsch en meer, plus wijn en champagne. Alleen voor 18+.' });
    const shop = page(null, 'assortiment', 'Assortiment', [
      head('Assortiment', 'Ons assortiment', 'Kratten en blikken bier, alcoholvrij, wijn en champagne. Altijd gratis bezorgd, statiegeld staat er apart bij.'),
      { type: 'products', data: { title: '', filters: true, cols: '4', mobile: 'two', ratio: 'square', show: ['image', 'price', 'button', 'badge', 'category'], button_text: 'In winkelwagen' } },
    ], { sort: 1, meta_title: 'Assortiment: kratten, blikken, wijn en champagne', description: 'Bekijk het hele assortiment van Bier Baas Delft: kratten en blikken bier van bekende merken, alcoholvrij bier, wijn en champagne. Gratis bezorgd.' });
    cat.categories.forEach((c, i) => page(shop, c.slug, c.name, [
      head('Assortiment', c.name, c.description),
      { type: 'products', data: { title: '', source: 'category', category: c.name, filters: false, cols: '4', mobile: 'two', ratio: 'square', show: ['image', 'price', 'button', 'badge'], button_text: 'In winkelwagen', more: { label: 'Hele assortiment', url: '/assortiment' } } },
    ], { sort: i, meta_title: `${c.name} bestellen en laten bezorgen`, description: `${c.description} Gratis bezorgd door Bier Baas Delft.`.slice(0, 160) }));
    page(null, 'bezorgen', 'Bezorggebied', [
      head('Bezorgen', 'Bier bezorgen in de regio Delft, Den Haag en Rotterdam', 'We bezorgen je kratten en blikken ijskoud en altijd gratis. Check hieronder je postcode.'),
      { type: 'delivery_check', data: { title: 'Bezorgen we bij jou?', lead: 'Vul je postcode in en zie het meteen.', list: false, map: true } },
      { type: 'bbd_places', data: { title: 'Hier bezorgen we' } },
      { type: 'opening_hours', data: { title: 'Bezorgtijden', status: true } },
      { type: 'richtext', data: { html: '<p>Bezorgen is altijd gratis, zonder minimumbedrag. Na je betaling laten we per e-mail weten wanneer we langskomen.</p>'
        + '<h2>Statiegeld</h2><p>Op een krat met 24 flesjes zit € 3,90 statiegeld (€ 1,50 voor de krat en € 0,10 per flesje). Op blikjes zit € 0,15 per blikje. Je ziet het statiegeld bij elk product en in je winkelwagen apart staan.</p>'
        + '<h2>Alleen voor 18+</h2><p>Volgens de Alcoholwet mogen we alleen alcohol verkopen aan mensen van 18 jaar en ouder. Daarom:</p><ul><li>vragen we bij je eerste bezoek of je 18 jaar of ouder bent;</li><li>vul je bij het afrekenen je geboortedatum in;</li><li>controleren we bij de bezorging altijd je identiteitsbewijs.</li></ul><p>Kun je niet aantonen dat je 18 bent, of neemt iemand jonger dan 18 de bestelling aan? Dan nemen we de bestelling weer mee.</p>'
        + '<h2>Betalen</h2><p>Je betaalt veilig via Mollie, met iDEAL, creditcard, Bancontact of Apple Pay.</p>'
        + '<h2>Contact</h2><p>Vragen over je bestelling? Mail naar <a href="mailto:info@bierbaasdelft.nl">info@bierbaasdelft.nl</a> en vermeld je bestelnummer.</p>' } },
    ], { sort: 2, meta_title: 'Bier bezorgen in Delft, Den Haag, Rotterdam en omgeving', description: 'Bezorgen we bij jou? Check je postcode. We bezorgen kratten en blikken bier ijskoud en gratis in Delft, Den Haag, Rotterdam en omgeving.' });
    page(null, 'contact', 'Contact', [
      head('Contact', 'Vragen? We helpen je graag', 'Mail ons over je bestelling, het assortiment of een feestje. Vermeld bij een bestelling je bestelnummer.'),
      { type: 'form', data: { form: 'contact', title: 'Stuur ons een bericht', aside: 'contact', style: 'card' } },
      { type: 'opening_hours', data: { title: 'Openingstijden', status: true } },
    ], { sort: 3 });
    page(null, 'voorwaarden', 'Voorwaarden', [
      head('Voorwaarden', 'Algemene voorwaarden', ''),
      { type: 'richtext', data: { html: '<p><em>Dit is een voorbeeldtekst. Vervang deze door je eigen algemene voorwaarden (bijvoorbeeld via een jurist of een branchevereniging) voordat de winkel live gaat.</em></p>'
        + '<h2>Leeftijd</h2><p>Je moet 18 jaar of ouder zijn om alcoholhoudende dranken te bestellen. Bij aflevering wordt je leeftijd gecontroleerd aan de hand van een geldig identiteitsbewijs.</p>'
        + '<h2>Bestellen en betalen</h2><p>Bestellen kan tijdens onze openingstijden. Je bestelling is definitief zodra de betaling via Mollie is gelukt. Prijzen zijn in euro en inclusief btw; statiegeld komt er apart bij.</p>'
        + '<h2>Herroepingsrecht</h2><p>Je hebt het recht om je bestelling binnen 14 dagen zonder opgave van redenen te herroepen, behalve voor producten die snel bederven of waarvan de verzegeling is verbroken.</p>'
        + '<h2>Contact</h2><p>Bier Baas Delft, Delft. E-mail: <a href="mailto:info@bierbaasdelft.nl">info@bierbaasdelft.nl</a>.</p>' } },
    ], { sort: 4, description: 'Algemene voorwaarden van Bier Baas Delft: bestellen, betalen, leeftijdscontrole en herroepingsrecht.' });
    page(null, 'privacy', 'Privacy en cookies', [
      head('Privacy', 'Privacy- en cookiebeleid', ''),
      { type: 'richtext', data: { width: 'wide', html: PRIVACY_HTML } },
    ], { sort: 5, description: 'Welke gegevens Bier Baas Delft gebruikt, waarom, met wie we ze delen en welke cookies we gebruiken. Geen tracking.' });

    // fixed blocks: the 18+ bar above the header and the footer text
    const fixed = (key, name, description, list) => {
      const v = N(list);
      if (d.prepare('SELECT 1 FROM fixed_blocks WHERE key = ?').get(key)) d.prepare('UPDATE fixed_blocks SET draft = ?, published = ? WHERE key = ?').run(v, v, key);
      else d.prepare('INSERT INTO fixed_blocks (key, name, description, draft, published) VALUES (?,?,?,?,?)').run(key, name, description, v, v);
    };
    fixed('announcement', 'Aankondigingsbalk', 'Smalle balk boven de kop van elke pagina.', [
      { type: 'richtext', data: { width: 'wide', html: '<p><strong class="bbd-18">18+</strong> Alleen voor 18 jaar en ouder. Bij de bezorging vragen we om je ID.</p>' } }]);
    fixed('footer', 'Footer', 'Tekst in de footer van elke pagina.', [
      { type: 'richtext', data: { width: 'wide', html: '<p class="bbd-foot18"><strong class="bbd-18">18+</strong> <strong>Geen 18, geen alcohol.</strong> Geniet, maar drink met mate.</p><p>We verkopen alleen aan klanten van 18 jaar en ouder. Bij het afrekenen vragen we je geboortedatum en bij de bezorging controleren we je identiteitsbewijs.</p>' } },
      { type: 'contact', data: { title: '', show: ['email', 'address'], layout: 'compact' } }]);

    // menus
    const pid = (p) => d.prepare('SELECT id FROM pages WHERE slug = ? AND parent_id IS ?').get(...p).id;
    const nav = d.prepare('INSERT INTO nav_items (menu, parent_id, label, page_id, url, sort) VALUES (?,?,?,?,?,?)');
    d.prepare("DELETE FROM nav_items WHERE menu IN ('main', 'footer')").run();
    const a = nav.run('main', null, 'Assortiment', shop, '', 0).lastInsertRowid;
    cat.categories.forEach((c, i) => nav.run('main', a, c.name, pid([c.slug, shop]), '', i));
    nav.run('main', null, 'Aanbiedingen', null, '/assortiment?sort=sale#products', 1);
    nav.run('main', null, 'Bezorggebied', pid(['bezorgen', null]), '', 2);
    nav.run('main', null, 'Contact', pid(['contact', null]), '', 3);
    nav.run('main', null, 'Mijn account', null, '/account', 4);
    nav.run('footer', null, 'Assortiment', shop, '', 0);
    nav.run('footer', null, 'Bezorggebied', pid(['bezorgen', null]), '', 1);
    nav.run('footer', null, 'Voorwaarden', pid(['voorwaarden', null]), '', 2);
    nav.run('footer', null, 'Privacy en cookies', pid(['privacy', null]), '', 3);
    nav.run('footer', null, 'Mijn account', null, '/account', 4);
  }

  // site: name, contact details, language, logo and the Delft blue theme
  const site = getSetting('site', {}) || {};
  setSetting('site', {
    ...site, name: 'Bier Baas Delft', tagline: 'Een krat ijskoud bier, snel bezorgd.', email: site.email && site.email !== 'hello@example.com' ? site.email : 'info@bierbaasdelft.nl',
    address: site.address && !/Example|Voorbeeld/.test(site.address) ? site.address : 'Delft', hours: '', language: 'nl', theme: 'hemweb', logo: '/uploads/bbd-logo.png', logo_has_name: false,
    ...(home ? { home_page_id: home } : {}),
    theme_preset: 'custom',
    theme_custom: { base: 'studio', spec: {
      mode: 'light', fonts: 'D', fx: 'none', layout: 'left', tone: 'deep', edge: 'straight', cards: 'outline', buttons: 'square', header: 'light', reveal: 'fade', deco: 'none', radius: 4, upper: false,
      accent: '#1B3A8C', accent2: '#142C6B',
      colors: { btn_text: '#FFFFFF', link: '#1B3A8C', page: '#F5F8FD', surface: '#FFFFFF', card: '#FFFFFF', ink: '#0F1F4D', muted: '#4A5B85', line: '#D6DFF0', slab: '#E9EEF8', dark: '#142C6B',
        hero_bg: '#142C6B', hero_bg2: '#1B3A8C', hero_ink: '#FFFFFF', band_bg: '#142C6B', band_ink: '#FFFFFF', head_bg: '#FFFFFF', head_ink: '#0F1F4D', foot_bg: '#142C6B', foot_ink: '#FFFFFF', announce_bg: '#1B3A8C', announce_ink: '#FFFFFF' },
    } },
  });

  // the shop: delivery only, always free, within the delivery areas, 18+, opening hours, Mollie (keys under Webshop → Instellingen)
  const shopSet = getSetting('shop', {}) || {};
  setSetting('shop', {
    ...shopSet, checkout_enabled: true, mode: shopSet.mode || 'test', currency: 'EUR', locale: 'nl_NL', countries: 'NL',
    shipping_cents: 0, free_shipping_from_cents: 0, pickup: false, order_prefix: 'BBD', description: 'Bestelling {number} bij Bier Baas Delft', terms_url: '/voorwaarden',
    accounts: true, guest_checkout: true,
    hours: shopSet.hours || HOURS, order_hours_only: true,
    areas: cat.areas, areas_only: true, map_box: (() => { try { return JSON.parse(fs.readFileSync(path.join(IMPORT, 'pc4.json'), 'utf8')).bbox; } catch { return ''; } })(),
    min_age: 18, age_gate: true, age_text: 'Bier Baas Delft verkoopt alcohol. Om de winkel te bekijken moet je 18 jaar of ouder zijn. Bij de bezorging vragen we altijd om je identiteitsbewijs.',
    address_lookup: true, phone_required: true,
  });
  log(`[bierbaas] Imported ${products} products, ${photos} photos and ${cat.areas.length} delivery areas${hasPages ? '' : ', with pages, menus and the theme'}.`);
}

// ---------------------------------------------------------------- blocks
const shop = () => cms('modules/shop');
const local = () => cms('modules/shop/local');
function places() {
  const seen = new Set();
  return (shop().settings().areas || []).filter((a) => a.active !== false).map((a) => ({ ...a, slug: slugify(a.name) })).filter((a) => !seen.has(a.slug) && seen.add(a.slug));
}

const SITE_BLOCKS = {
  bbd_hero: {
    label: 'Bier Baas: header met foto', icon: 'image', group: 'Bier Baas', description: 'De foto met flessen in ijs, de kop en de postcodecheck',
    fields: [
      { name: 'title', type: 'text', label: 'Kop' },
      { name: 'lead', type: 'textarea', label: 'Intro' },
      { name: 'image', type: 'image', label: 'Foto (breed)' },
      { name: 'image_mobile', type: 'image', label: 'Foto (telefoon)' },
      { name: 'alt', type: 'text', label: 'Omschrijving van de foto' },
      { name: 'check', type: 'checkbox', label: 'Postcodecheck tonen', default: true },
      { name: 'link', type: 'link', label: 'Link onder de check' },
    ],
    defaults: {
      title: 'Een krat ijskoud bier, snel bezorgd.',
      lead: 'Kratten en blikken van Heineken, Hertog Jan, Grolsch en meer, plus wijn en champagne. Koud uit de koeling aan je deur, altijd gratis bezorgd in Delft, Den Haag, Rotterdam en omgeving.',
      image: '/uploads/bbd-hero-1800.webp', image_mobile: '/uploads/bbd-hero-mobiel-1200.webp',
      alt: 'Flesjes Heineken en Hertog Jan, wijn en champagne in gemalen ijs, voor een wand van Delfts blauwe tegels',
      check: true, link: { label: 'Of bekijk meteen het hele assortiment', url: '/assortiment' },
    },
    render(d, { f, h }) {
      // the same photo in several widths, when the files follow the import's names (bbd-hero-1200/1800/2400.webp)
      const set = (src, sizes) => { const m = /^(.*-)(\d{3,4})(\.webp)$/.exec(src || ''); return m ? sizes.map((w) => `${h.esc(m[1] + w + m[3])} ${w}w`).join(', ') : ''; };
      const wide = set(d.image, [1200, 1800, 2400]), mob = set(d.image_mobile, [800, 1200]);
      return `<section class="bbd-hero">
  <picture class="bbd-hero__bg"${f('image', 'image')}>
    ${d.image_mobile ? `<source media="(max-width: 760px)" ${mob ? `srcset="${mob}" sizes="100vw"` : `srcset="${h.esc(d.image_mobile)}"`} type="image/webp">` : ''}
    ${wide ? `<source srcset="${wide}" sizes="100vw" type="image/webp">` : ''}
    ${d.image ? `<img src="${h.esc(d.image)}" alt="${h.esc(d.alt)}" width="2400" height="1000" fetchpriority="high" decoding="async">` : ''}
  </picture>
  <div class="wrap bbd-hero__in"><div class="bbd-hero__text">
    <h1${f('title')}>${h.esc(d.title)}</h1>
    ${d.lead || f('lead') ? `<p class="lead"${f('lead', 'textarea')}>${h.esc(d.lead)}</p>` : ''}
    ${d.check !== false ? `<form class="bbd-check" method="get" action="/bezorgen#delivery-check" role="search" aria-label="Bezorgen we bij jou?">
      <label for="bbd-pc">Bezorgen we bij jou?</label>
      <div class="bbd-check__row"><input id="bbd-pc" name="postcode" placeholder="Je postcode, bijv. 2611 AB" autocomplete="postal-code" maxlength="7" required><button class="btn btn-red">Check</button></div>
    </form>` : ''}
    ${d.link && d.link.url ? `<p class="bbd-hero__more"><a href="${h.esc(d.link.url)}"${f('link', 'link')}>${h.esc(d.link.label || 'Assortiment')}</a></p>` : ''}
  </div></div>
</section>`;
    },
  },
  bbd_categories: {
    label: 'Bier Baas: categorieën', icon: 'grid', group: 'Bier Baas', description: 'Tegeltjes per categorie met het aantal producten',
    fields: [{ name: 'title', type: 'text', label: 'Kop' }],
    defaults: { title: 'Kratten, blikken, wijn en champagne' },
    render(d, { f, h }) {
      const db = cms('core/db').get();
      const motif = { Kratten: 'krat', Blikken: 'blik', Alcoholvrij: 'hop', Wijn: 'wijn', 'Champagne & bubbels': 'bubbels' };
      const pageOf = new Map(cms('modules/pages').all().filter((p) => p.status === 'published').map((p) => [p.title.toLowerCase(), cms('modules/pages').pathOf(p.id)]));
      const cats = db.prepare("SELECT category, COUNT(*) n FROM products WHERE active = 1 AND category != '' GROUP BY category ORDER BY MIN(sort)").all();
      if (!cats.length) return '';
      return `<section class="sec bbd-cats"><div class="wrap">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  <div class="bbd-cats__row">${cats.map((c) => `<a class="bbd-cat" href="${h.esc(pageOf.get(c.category.toLowerCase()) || '/assortiment?cat=' + encodeURIComponent(c.category) + '#products')}">
    <img src="/module-assets/bierbaas/tiles/${motif[c.category] || 'glas'}.svg" alt="" width="64" height="64" loading="lazy">
    <span><strong>${h.esc(c.category)}</strong><small>${c.n} ${c.n === 1 ? 'product' : 'producten'}</small></span></a>`).join('')}</div>
</div></section>`;
    },
  },
  bbd_places: {
    label: 'Bier Baas: plaatsen', icon: 'pin', group: 'Bier Baas', description: 'Links naar de pagina “Bier bezorgen in …” van elke plaats in het bezorggebied',
    fields: [{ name: 'title', type: 'text', label: 'Kop' }],
    defaults: { title: 'Hier bezorgen we' },
    render(d, { f, h }) {
      const list = places();
      if (!list.length) return '';
      return `<section class="sec bbd-places"><div class="wrap">
  ${d.title || f('title') ? `<h2 class="sec-title"${f('title')}>${h.esc(d.title)}</h2>` : ''}
  <ul class="bbd-places__list">${list.map((a) => `<li><a href="/bezorgen/${h.esc(a.slug)}">Bier bezorgen in ${h.esc(a.name)}</a></li>`).join('')}</ul>
</div></section>`;
    },
  },
};

// ---------------------------------------------------------------- the module
module.exports = {
  id: 'bierbaas', name: 'Bier Baas Delft', version: VERSION,
  description: 'Bier Baas Delft: import van de oude webshop, header met foto, categorieën, plaatspagina’s, sitemap, oude adressen en de Delfts blauwe stijl.',
  migrations: [{
    id: 'bierbaas_001_import', version: '1.12.0', order: 100, description: 'Bier Baas Delft: catalog, photos, delivery areas, pages, menus, theme and shop settings',
    up(d, { log } = {}) { importAll(d, log || console.log); },
  }, {
    id: 'bierbaas_002_privacy_tables', version: '1.12.0', order: 101, description: 'Bier Baas Delft: the tables of the privacy statement back (they had been flattened into one line of text)',
    up(d) {
      const p = d.prepare("SELECT id, draft, published FROM pages WHERE slug = 'privacy' AND parent_id IS NULL").get();
      if (!p) return;
      // only the imported text whose tables were lost; a privacy statement the owner wrote stays as it is
      const fix = (json) => { const list = JSON.parse(json || '[]'); let hit = false; for (const b of list) if (b.type === 'richtext' && /GegevensWaarvoorGrondslag/.test(b.data && b.data.html || '')) { b.data.html = PRIVACY_HTML; hit = true; } return hit ? JSON.stringify(list) : json; };
      d.prepare('UPDATE pages SET draft = ?, published = ? WHERE id = ?').run(fix(p.draft), p.published == null ? null : fix(p.published), p.id);
    },
  }, {
    id: 'bierbaas_003_privacy_map', version: '1.12.0', order: 102, description: 'Bier Baas Delft: the privacy statement mentions that the delivery map loads its background map from PDOK',
    up(d) {
      const p = d.prepare("SELECT id, draft, published FROM pages WHERE slug = 'privacy' AND parent_id IS NULL").get();
      if (!p) return;
      const from = 'vanaf onze server naar de adresdienst van de overheid.', add = ' De kaart op de bezorgpagina haalt de achtergrondkaart rechtstreeks bij PDOK op; daarbij ziet PDOK je IP-adres, net als bij elke website die je bezoekt.';
      // only the imported sentence, once; a privacy statement the owner rewrote stays as it is
      const fix = (json) => { const list = JSON.parse(json || '[]'); let hit = false; for (const b of list) { const html = b.type === 'richtext' && b.data && b.data.html || ''; if (html.includes(from) && !html.includes('achtergrondkaart')) { b.data.html = html.replace(from, from + add); hit = true; } } return hit ? JSON.stringify(list) : json; };
      d.prepare('UPDATE pages SET draft = ?, published = ? WHERE id = ?').run(fix(p.draft), p.published == null ? null : fix(p.published), p.id);
    },
  }],
  blocks: SITE_BLOCKS,
  assetsDir: path.join(__dirname, 'assets'),
  importAll, places, summaryOf, HOURS,

  pageHead(ctx) {
    let head = `<link rel="preload" href="/module-assets/bierbaas/fonts/instrument-sans-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/module-assets/bierbaas/bierbaas.css?v=${VERSION}">`;
    // Open Graph for sharing (the header photo, or a product's photo)
    const base = baseUrl();
    const og = (ctx.extra && ctx.extra.og) || {};
    const img = og.image || base + '/uploads/bbd-og.jpg';
    head += `<meta property="og:type" content="${esc(og.type || 'website')}"><meta property="og:site_name" content="Bier Baas Delft"><meta property="og:title" content="${esc(ctx.title)}">`
      + (ctx.description ? `<meta property="og:description" content="${esc(ctx.description)}">` : '') + `<meta property="og:image" content="${esc(img)}"><meta name="twitter:card" content="summary_large_image">`;
    if (base && !ctx.noindex) head += `<link rel="canonical" href="${esc(base + (ctx.path === '/' ? '/' : String(ctx.path || '/').replace(/\/+$/, '')))}">`;
    // who we are, on the home page (search engines)
    if (ctx.page && ctx.page.slug === 'home' && !ctx.page.parent_id) {
      const ld = { '@context': 'https://schema.org', '@type': 'LiquorStore', name: 'Bier Baas Delft', url: base + '/', email: 'info@bierbaasdelft.nl', image: base + '/uploads/bbd-og.jpg',
        areaServed: places().map((a) => a.name), address: { '@type': 'PostalAddress', addressLocality: 'Delft', addressCountry: 'NL' } };
      head += `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`;
    }
    return head;
  },

  robots() { const b = baseUrl(); return ['Disallow: /account', 'Disallow: /shop-api/', ...(b ? [`Sitemap: ${b}/sitemap.xml`] : [])]; },

  setup({ app, render, db }) {
    const pages = cms('modules/pages');
    const blocksCore = cms('core/blocks');

    // ---- the old shop's addresses → the new ones (301: search engines move their links along) ----
    const to = (url) => (req, res) => res.redirect(301, typeof url === 'function' ? url(req) : url);
    const qs = (req) => { const i = req.originalUrl.indexOf('?'); return i >= 0 ? req.originalUrl.slice(i) : ''; };
    app.get(['/bier/:slug', '/wijn/:slug'], to((req) => '/product/' + encodeURIComponent(req.params.slug)));
    app.get(['/winkelmand', '/winkelwagen'], to('/cart'));
    app.get('/afrekenen', to('/cart#details'));
    app.get('/info', to((req) => '/bezorgen' + qs(req)));
    app.get('/leeftijd', to('/'));
    app.get(['/account/inloggen', '/account/registreren', '/account/login', '/account/register'], to('/account'));
    app.get('/account/adressen', to('/account#addresses'));
    app.get('/account/bestellingen', to('/account#orders'));
    app.get('/tegel/motief/:m.svg', to((req) => `/module-assets/bierbaas/tiles/${encodeURIComponent(req.params.m)}.svg`));
    app.get('/tegel/strook.svg', to('/module-assets/bierbaas/tiles/strook.svg'));
    app.get(['/static/img/hero/:f', '/static/img/:f'], to((req) => '/uploads/bbd-' + encodeURIComponent(req.params.f)));
    // the old sorting "korting" (offers) is "sale" now; the old category filter ?soort= is ?cat=
    app.get('/assortiment', (req, res, next) => {
      if (req.query.sort === 'korting') return res.redirect(301, '/assortiment?sort=sale#products');
      next();
    });

    // ---- a page per place: "Bier bezorgen in Delft" ----
    app.get('/bezorgen/:plaats', (req, res, next) => {
      const a = places().find((x) => x.slug === req.params.plaats);
      if (!a) return next();
      const L = local();
      const pcs = a.from === a.to ? `${a.from}` : `${a.from} tot en met ${a.to}`;
      const others = places().filter((x) => x.slug !== a.slug);
      const list = blocksCore.normalize([
        { type: 'hero', data: { eyebrow: 'Bezorgen', title: `Bier bezorgen in ${a.name}`, lead: `Zin in een krat ijskoud bier? We bezorgen kratten en blikken van Heineken, Hertog Jan, Grolsch, Amstel en meer gratis in ${a.name}, op postcodes ${pcs}.`, style: 'light' } },
        { type: 'delivery_check', data: { title: 'Check je postcode', lead: '', list: false, map: false } },
        { type: 'products', data: { title: `Populair in ${a.name}`, source: 'featured', limit: 8, cols: '4', mobile: 'two', ratio: 'square', show: ['image', 'price', 'button', 'badge'], button_text: 'In winkelwagen', more: { label: 'Hele assortiment', url: '/assortiment' } } },
        { type: 'opening_hours', data: { title: `Bezorgtijden in ${a.name}`, status: true } },
        { type: 'richtext', data: { width: 'wide', html: `<h2>Ons bezorggebied in ${esc(a.name)}</h2><p>We bezorgen in heel ${esc(a.name)} (postcodes ${esc(pcs)}). Bezorgen is altijd gratis, zonder minimumbedrag. Bij de bezorging vragen we om je ID: alleen voor 18+.</p>`
          + (others.length ? `<h2>Ook in de buurt</h2><p>${others.map((o) => `<a href="/bezorgen/${esc(o.slug)}">${esc(o.name)}</a>`).join(' · ')}</p>` : '') } },
      ]);
      const ctx = render.context(req, { title: `Bier bezorgen in ${a.name}: krat ijskoud bier aan de deur`, description: `Krat bier of blikken laten bezorgen in ${a.name}? Bier Baas Delft bezorgt ijskoud en gratis op postcodes ${pcs}. Heineken, Hertog Jan, Grolsch en meer.`.slice(0, 160) });
      ctx.template = 'default';
      ctx.content = blocksCore.renderList(list, ctx, 'bierbaas:place');
      void L;
      res.set('Cache-Control', 'no-cache').type('html').send(ctx.theme.layout(ctx));
    });

    // ---- sitemap ----
    app.get('/sitemap.xml', (req, res) => {
      const base = baseUrl() || `${req.protocol}://${req.get('host')}`;
      const d = db.get();
      const urls = [];
      for (const [id, p] of pages.paths()) {
        const pg = d.prepare("SELECT status, updated_at, published_at FROM pages WHERE id = ?").get(id);
        if (pg && pg.status === 'published') urls.push({ loc: p, lastmod: pg.published_at || pg.updated_at });
      }
      for (const p of d.prepare('SELECT slug, name, image, updated_at FROM products WHERE active = 1 ORDER BY sort, id').all()) urls.push({ loc: '/product/' + p.slug, lastmod: p.updated_at, image: p.image, title: p.name });
      for (const a of places()) urls.push({ loc: '/bezorgen/' + a.slug });
      const day = (v) => (v ? String(v).slice(0, 10) : '');
      const abs = (u) => (/^https?:/.test(u) ? u : base + u);
      res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.map((u) =>
        `  <url><loc>${esc(abs(u.loc))}</loc>${u.lastmod ? `<lastmod>${day(u.lastmod)}</lastmod>` : ''}${u.image ? `<image:image><image:loc>${esc(abs(u.image))}</image:loc><image:title>${esc(u.title)}</image:title></image:image>` : ''}</url>`).join('\n')}\n</urlset>\n`);
    });
  },
};

function baseUrl() {
  const config = cms('core/config');
  const db = cms('core/db');
  return String((db.getSetting('shop', {}) || {}).public_url || (db.getSetting('site', {}) || {}).public_url || config.SITE_URL || '').replace(/\/+$/, '');
}
void crypto; void nl;
