'use strict';
/*
 * 50 themes for the HemWeb layout. Each theme is hand-composed from independent style
 * dimensions, so no two look alike:
 *   hero effect · hero tone · hero layout · section edges · cards · buttons · header ·
 *   scroll reveal · backdrop decoration · typography · palette mode · corner radius
 * Colours for text, buttons and hero bands are computed here until they pass WCAG AA (4.5:1);
 * test/themes.test.js verifies every theme.
 */
const hex2rgb = (h) => { h = h.replace('#', ''); if (h.length === 3) h = h.replace(/./g, c => c + c); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
const rgb2hex = (r) => '#' + r.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const lum = (h) => { const c = hex2rgb(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const mix = (a, b, t) => { const x = hex2rgb(a), y = hex2rgb(b); return rgb2hex(x.map((v, i) => v + (y[i] - v) * t)); };
function fit(color, bg, min = 4.5) {
  if (contrast(color, bg) >= min) return color;
  const towards = lum(bg) > 0.18 ? '#000000' : '#FFFFFF';
  for (let t = 0.04; t <= 1.001; t += 0.04) { const c = mix(color, towards, t); if (contrast(c, bg) >= min) return c; }
  return towards;
}
// darkens a background until white text reaches `min` on it
function darkFor(bg, min = 4.5) { let c = bg; for (let t = 0; t <= 1 && contrast('#FFFFFF', c) < min; t += 0.04) c = mix(bg, '#05060A', t); return c; }
const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const best = (bg) => contrast('#FFFFFF', bg) >= contrast('#14161A', bg) ? '#FFFFFF' : '#14161A';

const FONTS = {
  A: ['Bricolage Grotesque', 'Figtree', 800], B: ['Outfit', 'DM Sans', 800], C: ['Space Grotesk', 'Manrope', 700], D: ['Fraunces', 'Figtree', 700],
  E: ['Sora', 'Manrope', 800], F: ['JetBrains Mono', 'JetBrains Mono', 700], G: ['Syne', 'DM Sans', 800], H: ['Unbounded', 'Manrope', 700],
  I: ['Instrument Serif', 'DM Sans', 400], J: ['Manrope', 'Manrope', 700], K: ['Outfit', 'Figtree', 700], L: ['Fraunces', 'Manrope', 700],
};
const MODES = {
  light: { page: '#F5F6F8', surface: '#FFFFFF', card: '#FFFFFF', ink: '#1F2328', muted: '#5B616A', line: '#E1E4E8', slab: '#E8EBEF', slab2: '#EFF1F4', dark: '#17191E' },
  cool: { page: '#F1F5F9', surface: '#FFFFFF', card: '#FFFFFF', ink: '#0F172A', muted: '#526077', line: '#DCE3EC', slab: '#E2E8F0', slab2: '#EAF0F6', dark: '#0F172A' },
  warm: { page: '#FAF6F0', surface: '#FFFDF9', card: '#FFFFFF', ink: '#2A2420', muted: '#695F57', line: '#E9E1D6', slab: '#F1EADF', slab2: '#F5EFE7', dark: '#231C17' },
  dark: { page: '#0E1014', surface: '#14171C', card: '#191D23', ink: '#E8EAED', muted: '#A3A9B2', line: '#2A2F37', slab: '#1A1E24', slab2: '#15181D', dark: '#08090B' },
};

// name | accent | accent2 | mode | fonts | hero effect | layout | tone | edge | cards | buttons | header | reveal | backdrop | radius | upper
const TABLE = `
Signal|#E10600||light|A|network|left|dark|diagonal|wedge|rounded|light|up|planes|14|
Aurora|#7C3AED|#0891B2|cool|B|aurora|center|gradient|wave|glass|pill|glass|blur|blobs|20|
Brutal|#FF4F00||warm|G|shapes|left|accent|straight|brutal|brutal|line|none|grid|0|upper
Terminal|#22C55E||dark|F|rain|left|deep|steps|outline|square|dark|clip|grain|0|
Editorial|#9F1239||light|D|spotlight|center|light|straight|number|square|minimal|fade|none|2|
Blueprint|#3B82F6||dark|C|grid|left|deep|straight|outline|square|dark|left|grid|2|
Sunset|#EA580C|#DB2777|warm|B|waves|center|gradient|curve|soft|gradient|float|zoom|blobs|24|
Nordic|#0F766E||cool|J|mesh|left|light|curve|flat|pill|line|fade|none|16|
Neon|#22D3EE|#E879F9|dark|E|rings|center|deep|zigzag|glass|glow|glass|zoom|grain|14|
Paper|#B45309||warm|I|particles|left|light|straight|bar|outline|minimal|up|grain|4|
Graphite|#EAB308||light|C|network|tall|deep|diagonal|flat|square|minimal|fade|brackets|6|upper
Citrus|#65A30D|#CA8A04|light|K|particles|left|accent|zigzag|number|brutal|minimal|zoom|grid|6|
Lagoon|#0891B2|#0D9488|cool|B|waves|left|gradient|wave|wedge|rounded|glass|up|blobs|16|
Ember|#DC2626|#F97316|dark|A|particles|left|deep|diagonal|gradient|glow|dark|up|grain|12|
Midnight|#818CF8||dark|E|stars|left|dark|curve|number|pill|dark|blur|none|18|
Studio|#18181B||light|H|none|left|light|straight|outline|square|line|clip|brackets|0|
Bauhaus|#DC2626|#2563EB|light|G|shapes|left|accent|steps|brutal|square|light|left|grid|0|upper
Orbit|#A78BFA||dark|H|rings|center|deep|wave|tilt|pill|glass|zoom|dots|20|
Meadow|#16A34A|#65A30D|light|L|mesh|left|light|curve|soft|pill|float|fade|blobs|24|
Velvet|#BE185D||dark|D|aurora|center|gradient|curve|number|outline|minimal|blur|grain|8|
Arctic|#0284C7||cool|J|stars|center|light|zigzag|glass|rounded|glass|fade|dots|18|
Sahara|#C2410C||warm|I|waves|tall|gradient|zigzag|bar|square|float|up|grain|2|
Pulse|#E11D48||light|E|rings|left|dark|zigzag|tilt|glow|float|zoom|dots|14|
Monolith|#F5F5F4||dark|H|grid|tall|deep|straight|outline|square|minimal|clip|none|0|upper
Kinetic|#E11D48|#7C3AED|light|G|shapes|center|gradient|zigzag|gradient|shift|line|left|dots|10|
Pastel|#DB2777|#7C3AED|warm|B|mesh|center|light|wave|soft|glow|float|fade|blobs|28|
Carbon|#F97316||dark|C|shapes|center|accent|wave|tilt|pill|float|blur|dots|20|
Harbor|#1E40AF||cool|L|waves|center|dark|wave|outline|outline|line|left|brackets|6|
Prism|#A855F7|#06B6D4|light|E|aurora|left|deep|steps|gradient|gradient|dark|clip|grain|16|
Atelier|#78350F||warm|I|none|center|light|straight|number|outline|minimal|fade|brackets|0|
Circuit|#10B981||light|F|network|center|dark|zigzag|bar|brutal|float|zoom|grid|2|
Bloom|#DB2777||warm|K|rings|left|accent|curve|glass|glow|minimal|fade|blobs|26|
Tide|#0E7490||dark|B|waves|tall|deep|curve|flat|shift|minimal|left|dots|18|
Granite|#475569||light|C|grid|left|dark|diagonal|brutal|brutal|line|left|grid|0|upper
Zen|#4D7C0F||light|D|none|left|light|curve|flat|pill|glass|blur|dots|24|
Voltage|#FACC15||dark|G|spotlight|left|deep|zigzag|brutal|brutal|dark|zoom|grain|0|upper
Copper|#B45309|#D97706|dark|L|particles|left|gradient|diagonal|bar|gradient|dark|up|planes|8|
Glacier|#38BDF8||cool|J|stars|tall|deep|steps|soft|rounded|line|left|planes|10|
Retro|#EA580C|#0284C7|warm|H|grid|center|gradient|steps|brutal|brutal|float|left|dots|6|
Comet|#F59E0B||dark|E|particles|left|deep|curve|tilt|glow|float|zoom|none|14|
Forest|#15803D|#65A30D|warm|L|particles|tall|deep|curve|bar|pill|float|blur|dots|20|
Lumen|#CA8A04||warm|B|spotlight|tall|light|straight|tilt|square|dark|clip|grain|4|
Mosaic|#0D9488|#E11D48|warm|G|shapes|center|gradient|wave|number|pill|glass|fade|dots|20|
Noir|#EF4444||dark|D|spotlight|center|deep|straight|outline|outline|minimal|fade|grain|0|
Coral|#E11D48||warm|A|shapes|tall|accent|steps|wedge|shift|line|clip|dots|12|
Slate|#334155||cool|J|grid|center|accent|zigzag|bar|outline|glass|zoom|blobs|8|
Saffron|#D97706||dark|L|rings|center|gradient|steps|gradient|gradient|minimal|zoom|planes|12|
Spectrum|#6366F1|#DB2777|light|E|aurora|center|gradient|wave|tilt|gradient|glass|zoom|blobs|18|
Horizon|#0369A1|#EA580C|light|A|waves|tall|gradient|curve|wedge|rounded|float|up|planes|14|
Quartz|#A21CAF||cool|I|mesh|tall|accent|straight|glass|outline|light|clip|grain|16|`;

const LABELS = {
  fx: { network: 'Network', particles: 'Rising particles', waves: 'Waves', rings: 'Pulse rings', stars: 'Starfield', rain: 'Digital rain', shapes: 'Floating shapes', aurora: 'Aurora', mesh: 'Gradient mesh', grid: 'Synth grid', spotlight: 'Spotlight', none: 'Typographic' },
  cards: { wedge: 'Corner wedge', outline: 'Outline', flat: 'Flat', glass: 'Glass', brutal: 'Brutalist', soft: 'Soft', gradient: 'Gradient border', bar: 'Accent bar', number: 'Numbered', tilt: '3D tilt' },
  edge: { diagonal: 'Diagonal', straight: 'Straight', wave: 'Wave', curve: 'Curve', zigzag: 'Zigzag', steps: 'Steps' },
};

// a table row → the choices it is made of (the theme editor edits these)
function specOf(row) {
  const [name, accent, accent2, mode, fonts, fx, layout, tone, edge, cards, buttons, header, reveal, deco, radius, upper] = row.split('|').map(s => s.trim());
  return { name, accent, accent2, mode, fonts, fx, layout, tone, edge, cards, buttons, header, reveal, deco, radius: +radius || 0, upper: upper === 'upper' };
}
function build(row) { return compose(specOf(row)); }
function compose(spec) {
  const { name } = spec;
  const accentIn = spec.accent, accent2In = spec.accent2 || '', modeName = MODES[spec.mode] ? spec.mode : 'light', fontKey = FONTS[spec.fonts] ? spec.fonts : 'A';
  const { fx, layout, tone, edge, cards, buttons, header, reveal, deco } = spec;
  const radius = String(spec.radius ?? 14), upper = spec.upper ? 'upper' : '';
  // theme editor: own colours for the page palette (page, cards, text, …)
  const own = {};
  for (const [k, v] of Object.entries(spec.colors || {})) if (isHex(v)) own[k] = v.toUpperCase();
  const m = { ...MODES[modeName] };
  // an own page colour on the other side of light/dark: the panels, cards and text follow it
  if (own.page && (lum(own.page) < 0.2) !== (lum(m.page) < 0.2)) {
    const dk = lum(own.page) < 0.2, to = dk ? '#FFFFFF' : '#000000';
    Object.assign(m, dk
      ? { surface: mix(own.page, to, 0.04), card: mix(own.page, to, 0.07), slab: mix(own.page, to, 0.05), slab2: mix(own.page, to, 0.03), line: mix(own.page, to, 0.14), ink: '#E8EAED', muted: '#A3A9B2' }
      : { surface: '#FFFFFF', card: '#FFFFFF', slab: mix(own.page, to, 0.05), slab2: mix(own.page, to, 0.03), line: mix(own.page, to, 0.1), ink: '#1F2328', muted: '#5B616A' });
  }
  for (const k of Object.keys(m)) if (own[k]) m[k] = own[k];
  const isDark = lum(m.page) < 0.2;
  let accent = accentIn, accent2 = accent2In || accentIn;
  const btn_text = best(accent);
  // gradient buttons: keep the label readable on both ends
  if (contrast(btn_text, accent2) < 4.5) accent2 = fit(accent2, btn_text);
  if (contrast(btn_text, accent) < 4.5) accent = fit(accent, btn_text);
  const t = {
    accent, accent2, btn_text,
    accent_text: fit(accent, m.page), accent_card: fit(accent, m.card), accent_on_dark: fit(mix(accent, '#FFFFFF', 0.15), m.dark),
    ink: m.ink, muted: fit(m.muted, m.card), page: m.page, surface: m.surface, card: m.card, line: m.line, slab: m.slab, slab2: m.slab2, dark: m.dark,
    on_dark: '#FFFFFF', on_dark_muted: fit('#B9BEC7', m.dark),
  };
  // hero band (also used for the closing call-to-action band)
  let h;
  if (tone === 'dark') h = { bg: m.dark, bg2: m.dark };
  else if (tone === 'deep') { const d = darkFor(mix(accent, '#05060A', 0.86), 7); h = { bg: d, bg2: darkFor(mix(accent2, '#05060A', 0.78), 7) }; }
  else if (tone === 'gradient') h = { bg: darkFor(mix(accent, '#05060A', 0.35), 5), bg2: darkFor(mix(accent2, '#05060A', 0.2), 5) };
  else if (tone === 'accent') h = { bg: accent, bg2: accent2In ? accent2 : accent };
  else h = { bg: m.surface, bg2: m.slab2 };
  const lightBand = tone === 'light' || (tone === 'accent' && btn_text !== '#FFFFFF');
  const heroInk = tone === 'light' ? m.ink : tone === 'accent' ? btn_text : '#FFFFFF';
  t.hero_bg = h.bg; t.hero_bg2 = h.bg2; t.hero_ink = heroInk;
  const fit2 = (c) => fit(fit(c, h.bg), h.bg2);
  t.hero_muted = tone === 'light' ? fit2(m.muted) : fit2(mix(heroInk, h.bg, 0.22));
  t.hero_eyebrow = tone === 'accent' ? heroInk : tone === 'light' ? fit2(accent) : fit2(mix(accent, '#FFFFFF', 0.25));
  // primary button inside the hero band: accent normally; inverted when the band itself is the accent
  if (tone === 'accent') { t.hero_btn = heroInk; t.hero_btn_text = fit(accent, heroInk); }
  else if (tone === 'gradient') { t.hero_btn = '#FFFFFF'; t.hero_btn_text = fit(accent, '#FFFFFF'); }
  else { t.hero_btn = accent; t.hero_btn_text = btn_text; }
  // the closing band uses the hero tone, but never a light one
  t.band_bg = lightBand && tone === 'light' ? m.dark : h.bg; t.band_bg2 = lightBand && tone === 'light' ? m.dark : h.bg2;
  t.band_ink = tone === 'light' ? '#FFFFFF' : heroInk;
  t.band_muted = tone === 'light' ? t.on_dark_muted : t.hero_muted;
  t.band_btn = tone === 'light' ? accent : t.hero_btn; t.band_btn_text = tone === 'light' ? btn_text : t.hero_btn_text;
  // theme editor: own colours for the bands, buttons and links (text is kept readable unless switched off)
  const auto = spec.auto_contrast !== false;
  const keep = (c, bg) => auto ? fit(c, bg) : c;
  if (own.ink) t.ink = keep(keep(own.ink, m.page), m.card);
  else if (auto && contrast(t.ink, m.page) < 4.5) t.ink = best(m.page) === '#FFFFFF' ? '#E8EAED' : '#1F2328';
  if (!own.muted && auto && contrast(t.muted, m.card) < 4.5) t.muted = fit(mix(t.ink, m.card, 0.35), m.card);
  if (own.muted) t.muted = keep(own.muted, m.card);
  if (own.btn_text) t.btn_text = own.btn_text;
  if (own.link) t.accent_text = keep(own.link, m.page);
  if (own.hero_bg) { t.hero_bg = own.hero_bg; t.hero_bg2 = own.hero_bg2 || own.hero_bg; }
  else if (own.hero_bg2) t.hero_bg2 = own.hero_bg2;
  if (own.hero_bg || own.hero_bg2 || own.hero_ink) {
    const hi = own.hero_ink || best(t.hero_bg);
    t.hero_ink = auto ? fit(fit(hi, t.hero_bg), t.hero_bg2) : hi;
    t.hero_muted = auto ? fit(fit(mix(t.hero_ink, t.hero_bg, 0.22), t.hero_bg), t.hero_bg2) : mix(t.hero_ink, t.hero_bg, 0.22);
    t.hero_eyebrow = t.hero_muted;
  }
  if (own.band_bg) { t.band_bg = t.band_bg2 = own.band_bg; }
  if (own.band_bg || own.band_ink) {
    const bi = own.band_ink || best(t.band_bg);
    t.band_ink = keep(bi, t.band_bg); t.band_muted = keep(mix(t.band_ink, t.band_bg, 0.22), t.band_bg);
    if (contrast(t.band_btn_text, t.band_btn) < 4.5 && auto) t.band_btn_text = best(t.band_btn);
  }
  const extra = {};
  for (const k of ['head_bg', 'head_ink', 'foot_bg', 'foot_ink', 'announce_bg', 'announce_ink']) if (own[k]) extra[k] = own[k];
  if (extra.head_bg && !extra.head_ink) extra.head_ink = best(extra.head_bg);
  if (extra.head_ink && auto && extra.head_bg) extra.head_ink = fit(extra.head_ink, extra.head_bg);
  if (extra.foot_bg && !extra.foot_ink) extra.foot_ink = best(extra.foot_bg);
  if (extra.foot_ink && auto) extra.foot_ink = fit(extra.foot_ink, extra.foot_bg || m.dark);
  if (extra.announce_bg && !extra.announce_ink) extra.announce_ink = best(extra.announce_bg);
  const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  extra.font_size = num(spec.font_size, 14, 22); extra.heading_scale = num(spec.heading_scale, 0.7, 1.4);
  extra.width = num(spec.width, 880, 1600); extra.btn_radius = num(spec.btn_radius, 0, 40);
  extra.css = typeof spec.css === 'string' ? spec.css.replace(/</g, '').slice(0, 20000) : '';
  const [head, body, headWeight] = FONTS[fontKey];
  const id = spec.id || name.toLowerCase();
  return {
    id, name, spec: { ...spec, id: undefined, accent2: accent2In, mode: modeName, fonts: fontKey, radius: +radius || 0, upper: upper === 'upper' }, dark: isDark, lightHero: tone === 'light' || (tone === 'accent' && btn_text !== '#FFFFFF'),
    style: `${LABELS.fx[fx]} · ${LABELS.cards[cards]} cards · ${LABELS.edge[edge]} edges`,
    traits: { fx, layout, tone, edge, cards, buttons, header, reveal, deco, upper: upper === 'upper', mode: modeName },
    fonts: { head, body, headWeight },
    extra,
    shape: { radius: radius + 'px', btn: extra.btn_radius != null ? extra.btn_radius + 'px' : buttons === 'pill' ? '999px' : ['square', 'brutal'].includes(buttons) ? '0px' : Math.min(14, +radius || 4) + 'px', tilt: edge === 'diagonal' ? '4vw' : '0vw', wedge: cards === 'wedge' ? '22px' : '0px', cards },
    tokens: t,
  };
}

const PRESETS = TABLE.trim().split('\n').map(build);

function css(p) {
  const t = p.tokens, rgb = (h) => hex2rgb(h).join(',');
  return `:root{--red:${t.accent};--red-2:${t.accent2};--red-rgb:${rgb(t.accent)};--red2-rgb:${rgb(t.accent2)};--red-hot:${t.accent_on_dark};--red-text:${t.accent_text};--red-card:${t.accent_card};--btn-text:${t.btn_text};` +
    `--ink:${t.ink};--ink-rgb:${rgb(t.ink)};--muted:${t.muted};--line:${t.line};--page:${t.page};--surface:${t.surface};--card:${t.card};--slab:${t.slab};--slab-2:${t.slab2};--dark:${t.dark};--on-dark:${t.on_dark};--on-dark-muted:${t.on_dark_muted};` +
    `--hero-bg:${t.hero_bg};--hero-bg2:${t.hero_bg2};--hero-ink:${t.hero_ink};--hero-ink-rgb:${rgb(t.hero_ink)};--hero-muted:${t.hero_muted};--hero-eyebrow:${t.hero_eyebrow};--hero-btn:${t.hero_btn};--hero-btn-text:${t.hero_btn_text};` +
    `--band-bg:${t.band_bg};--band-bg2:${t.band_bg2};--band-ink:${t.band_ink};--band-muted:${t.band_muted};--band-btn:${t.band_btn};--band-btn-text:${t.band_btn_text};` +
    `--radius:${p.shape.radius};--btn-radius:${p.shape.btn};--tilt:${p.shape.tilt};--wedge:${p.shape.wedge};` +
    `--font:'${p.fonts.body}',system-ui,-apple-system,'Segoe UI',sans-serif;--font-head:'${p.fonts.head}','${p.fonts.body}',system-ui,sans-serif;--head-weight:${p.fonts.headWeight};` +
    `color-scheme:${p.dark ? 'dark' : 'light'}}` + extraCss(p.extra || {});
}
// theme editor: header, footer, announcement colours, type sizes, width and own CSS
function extraCss(x) {
  let o = '';
  if (x.width) o += `:root{--wrap:${x.width}px}`;
  if (x.font_size) o += `body{font-size:${x.font_size}px}`;
  if (x.heading_scale) o += `h1{font-size:calc(clamp(2.3rem,5vw,4rem)*${x.heading_scale})}h2{font-size:calc(clamp(1.7rem,3vw,2.5rem)*${x.heading_scale})}.b-hero h1{font-size:calc(clamp(2.5rem,5.6vw,4.6rem)*${x.heading_scale})}`;
  if (x.head_bg) o += `body .site-head{background:${x.head_bg};border-bottom-color:transparent}`;
  if (x.head_ink) o += `body .site-head .brand,body .site-head .site-nav>ul>li>a,body .site-head .cart-btn{color:${x.head_ink}}body .site-head .nav-toggle span:not(.sr){background:${x.head_ink}!important}`;
  if (x.foot_bg) o += `body .site-foot{background:${x.foot_bg}}`;
  if (x.foot_ink) o += `body .site-foot,body .site-foot a,body .site-foot h3,body .site-foot .prose a{color:${x.foot_ink}}body .site-foot .foot-base{color:${x.foot_ink};opacity:.8}`;
  if (x.announce_bg) o += `body .announce{background:${x.announce_bg}}`;
  if (x.announce_ink) o += `body .announce,body .announce a,body .announce .prose a{color:${x.announce_ink}}`;
  if (x.css) o += x.css;
  return o;
}

// ---------- theme editor ----------
const OPTIONS = {
  mode: [['light', 'Light'], ['cool', 'Cool'], ['warm', 'Warm'], ['dark', 'Dark']],
  fonts: Object.entries(FONTS).map(([k, f]) => [k, f[0] === f[1] ? f[0] : `${f[0]} + ${f[1]}`]),
  fx: Object.entries(LABELS.fx),
  layout: [['left', 'Text left'], ['center', 'Centred'], ['tall', 'Tall, full screen']],
  tone: [['dark', 'Dark'], ['deep', 'Deep accent'], ['gradient', 'Gradient'], ['accent', 'Accent colour'], ['light', 'Light']],
  edge: Object.entries(LABELS.edge),
  cards: Object.entries(LABELS.cards),
  buttons: [['rounded', 'Rounded'], ['pill', 'Pill'], ['square', 'Square'], ['brutal', 'Brutalist'], ['gradient', 'Gradient'], ['glow', 'Glow'], ['outline', 'Outline'], ['shift', 'Shifting shadow']],
  header: [['light', 'Light'], ['dark', 'Dark'], ['float', 'Floating'], ['glass', 'Glass'], ['line', 'Accent line'], ['minimal', 'Minimal']],
  reveal: [['up', 'Slide up'], ['left', 'Slide from the side'], ['zoom', 'Zoom'], ['blur', 'Blur in'], ['clip', 'Wipe'], ['fade', 'Fade'], ['none', 'None']],
  deco: [['planes', 'Diagonal planes'], ['grain', 'Grain'], ['grid', 'Grid'], ['dots', 'Dots'], ['blobs', 'Blobs'], ['brackets', 'Brackets'], ['none', 'None']],
};
const COLORS = [
  ['accent', 'Accent: buttons and highlights'], ['accent2', 'Second accent: gradients'], ['btn_text', 'Button text'], ['link', 'Links'],
  ['page', 'Page background'], ['surface', 'Panels and header'], ['card', 'Cards'], ['ink', 'Text'], ['muted', 'Secondary text'], ['line', 'Lines and borders'],
  ['slab', 'Grey sections'], ['dark', 'Dark areas'], ['hero_bg', 'Hero background'], ['hero_bg2', 'Hero background, second colour'], ['hero_ink', 'Hero text'],
  ['band_bg', 'Closing band background'], ['band_ink', 'Closing band text'], ['head_bg', 'Header background'], ['head_ink', 'Header text'],
  ['foot_bg', 'Footer background'], ['foot_ink', 'Footer text'], ['announce_bg', 'Announcement bar background'], ['announce_ink', 'Announcement bar text'],
];
const pick = (v, list, dflt) => list.some(o => o[0] === v) ? v : dflt;
// a saved custom theme ({ base, spec }) → a full preset with id "custom"
function custom(c) {
  c = c || {};
  const base = PRESETS.find(p => p.id === c.base) || PRESETS.find(p => p.id === 'signal');
  const s = { ...base.spec, ...(c.spec || {}) };
  const spec = { ...base.spec, id: 'custom', name: 'Custom' };
  for (const k of Object.keys(OPTIONS)) spec[k] = pick(s[k], OPTIONS[k], base.spec[k]);
  spec.accent = isHex(s.accent) ? s.accent : base.spec.accent;
  spec.accent2 = isHex(s.accent2) ? s.accent2 : (s.accent2 === '' ? '' : base.spec.accent2);
  spec.radius = Math.max(0, Math.min(40, Number(s.radius ?? base.spec.radius) || 0));
  spec.upper = !!s.upper; spec.auto_contrast = s.auto_contrast !== false;
  for (const k of ['font_size', 'heading_scale', 'width', 'btn_radius', 'css']) if (s[k] !== undefined && s[k] !== '' && s[k] !== null) spec[k] = s[k];
  spec.colors = {};
  for (const [k] of COLORS) if (isHex(s.colors && s.colors[k]) && k !== 'accent' && k !== 'accent2') spec.colors[k] = s.colors[k];
  const p = compose(spec);
  p.base = base.id;
  p.style = `Custom, based on ${base.name}`;
  return p;
}
// the preset to show: one of the 50, or "custom" from the site settings
function resolve(id, saved) {
  if (id === 'custom') return custom(saved);
  return PRESETS.find(p => p.id === id) || PRESETS.find(p => p.id === DEFAULT);
}
// readable text checks for the theme editor
function checks(p) {
  const t = p.tokens, x = p.extra || {};
  const pairs = [
    ['Text on the page', t.ink, t.page], ['Text on cards', t.ink, t.card], ['Secondary text on cards', t.muted, t.card], ['Links', t.accent_text, t.page],
    ['Button text', t.btn_text, t.accent], ['Hero text', t.hero_ink, t.hero_bg], ['Hero text (second colour)', t.hero_ink, t.hero_bg2], ['Closing band text', t.band_ink, t.band_bg],
  ];
  if (x.head_bg || x.head_ink) pairs.push(['Header text', x.head_ink || t.ink, x.head_bg || t.surface]);
  if (x.foot_bg || x.foot_ink) pairs.push(['Footer text', x.foot_ink || t.on_dark_muted, x.foot_bg || t.dark]);
  if (x.announce_bg) pairs.push(['Announcement bar text', x.announce_ink, x.announce_bg]);
  return pairs.map(([label, fg, bg]) => { const r = contrast(fg, bg); return { label, fg, bg, ratio: Math.round(r * 10) / 10, ok: r >= 4.5 }; });
}
const DEFAULT = 'signal';
function bodyClasses(p) {
  const x = p.traits;
  return [`preset-${p.id}`, `fx-${x.fx}`, `hero-${x.layout}`, `tone-${x.tone}`, `edge-${x.edge}`, `cards-${x.cards}`, `btns-${x.buttons}`, `head-${x.header}`, `reveal-${x.reveal}`, `deco-${x.deco}`,
    x.upper ? 'case-upper' : '', p.dark ? 'theme-dark' : '', p.lightHero ? 'hero-is-light' : ''].filter(Boolean).join(' ');
}

module.exports = { PRESETS, css, bodyClasses, contrast, DEFAULT, OPTIONS, COLORS, custom, resolve, checks };
