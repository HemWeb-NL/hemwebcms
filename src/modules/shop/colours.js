'use strict';
/*
 * Colour swatches on product cards (15 Dec 2026): a colour option's value ("Black", "Navy Heather", "Zwart") → a hex
 * colour to draw the swatch with. A supplier's own code wins (Printful's color_code, stored as products.colour_hex by the
 * dropshipping import); else this list of names as suppliers write them (Gildan, Bella + Canvas, Printful, Printify …)
 * in English and a few other languages; else a name that contains a known colour ("Dark Forest Green" → forest green);
 * else '' (the card shows the swatch with the colour's first letter).
 */
const HEX = {
  // neutrals
  black: '#111111', 'jet black': '#0a0a0a', 'vintage black': '#2b2b2b', 'black heather': '#2f2f33', 'heather black': '#2f2f33', charcoal: '#3c3f44', 'charcoal heather': '#55585e',
  'dark heather': '#3f4347', 'dark grey': '#4a4d52', 'dark gray': '#4a4d52', 'dark grey heather': '#4b4e54', asphalt: '#47484c', graphite: '#4b4f55', 'graphite heather': '#5a5d62',
  carbon: '#3b3d40', 'carbon grey': '#3b3d40', smoke: '#6e6f73', slate: '#5d6873', steel: '#7b8691', 'steel blue': '#4682b4', grey: '#8d9096', gray: '#8d9096',
  'heather grey': '#a3a6ab', 'heather gray': '#a3a6ab', 'athletic heather': '#b4b6b9', 'sport grey': '#a9abaf', 'sport gray': '#a9abaf', 'light grey': '#c9cbce', 'light gray': '#c9cbce',
  ash: '#d7d8d5', 'ash grey': '#cfd0cc', silver: '#c0c2c5', 'heather prism ice blue': '#c6dbe8', white: '#ffffff', 'off white': '#f4f1ea', 'vintage white': '#f2efe6', ivory: '#fffbf0',
  cream: '#f3ecd8', natural: '#efe7d4', bone: '#e7dfcf', oatmeal: '#d9cdb5', 'heather oatmeal': '#d8ccb6', sand: '#d8c3a0', beige: '#d6c3a3', khaki: '#bfae86', tan: '#c8a77c',
  stone: '#b5ab9b', pebble: '#b2a998', 'pebble brown': '#8d7c68', camel: '#b58a58',
  // reds, pinks
  red: '#c8102e', 'true red': '#c8102e', 'heather red': '#c9474f', cardinal: '#8c1d2f', 'cardinal red': '#8c1d2f', maroon: '#5c1a24', burgundy: '#6d1f2f', wine: '#6b1e32',
  cranberry: '#8e1b3a', raspberry: '#b3245a', berry: '#8b2252', 'heather raspberry': '#c0587d', coral: '#f2716b', 'heather coral': '#f08a80', salmon: '#f49a85', peach: '#f6c2a2',
  pink: '#f4a7c0', 'light pink': '#f8cdd8', 'soft pink': '#f6c9d4', 'pale pink': '#f8d6dd', 'baby pink': '#f6c6d0', 'hot pink': '#e93f8b', azalea: '#f07fb0', heliconia: '#e0407e',
  fuchsia: '#d0347b', magenta: '#c4237a', rose: '#e8a0ac', 'dusty rose': '#c8909a', mauve: '#b88a9e',
  // oranges, yellows, browns
  orange: '#f26b21', 'burnt orange': '#c35420', rust: '#a6492a', 'texas orange': '#bf5a26', 'safety orange': '#ff6a13', gold: '#f2b632', 'old gold': '#c79a3b', mustard: '#d4a42b',
  yellow: '#f6d736', 'daisy': '#f5d64a', lemon: '#f7ea6b', 'banana': '#f8e58c', cornsilk: '#f3e5a3', 'butter': '#f5e3a0', brown: '#5a3a26', 'dark chocolate': '#3a271d', chocolate: '#4a2f22',
  coffee: '#4b3428', mocha: '#6b4f3d', espresso: '#3b2a22', 'heather brown': '#7a5f4d', 'military brown': '#5e4b3a', toast: '#a4693f', caramel: '#b3763a', copper: '#b06a3b',
  // greens
  green: '#2e8b57', 'kelly green': '#1c9a4b', kelly: '#1c9a4b', 'irish green': '#14a05a', 'forest green': '#1f4d2e', forest: '#1f4d2e', 'dark green': '#1f4d2e', 'bottle green': '#1b4d3e',
  'military green': '#4b5a3a', army: '#4b5320', 'army green': '#4b5320', olive: '#6b6b2e', 'heather olive': '#7d7a55', 'heather forest': '#4e6b56', sage: '#a3b49a', 'heather sage': '#a8b5a0',
  mint: '#bfe8d0', 'mint green': '#bfe8d0', 'heather mint': '#b7dfc9', lime: '#a7d13f', 'lime green': '#a7d13f', 'electric green': '#5fd34b', 'safety green': '#c3e93b', emerald: '#1e8a5a',
  teal: '#1f7f86', 'heather teal': '#4f8f93', 'deep teal': '#11545a', jade: '#2fa37f', 'heather green': '#5e9c74', camo: '#5f6b4b', 'camouflage': '#5f6b4b',
  // blues, purples
  blue: '#1f5fbf', 'true royal': '#2149a0', royal: '#2149a0', 'royal blue': '#2149a0', 'heather royal': '#3d5ea8', sapphire: '#1d63a8', 'heather true royal': '#3f62ad',
  navy: '#1c2541', 'navy blue': '#1c2541', 'dark navy': '#141b31', 'heather navy': '#3b4460', 'navy heather': '#3b4460', 'midnight navy': '#1b2033', 'oxford navy': '#24273a', indigo: '#33367a',
  'indigo blue': '#3a4d7a', denim: '#4a6a8f', 'heather denim': '#64799a', 'light blue': '#a8cde8', 'baby blue': '#b9d7ef', 'sky blue': '#88c1e6', sky: '#88c1e6', 'carolina blue': '#7bafd4',
  'heather blue': '#7d9cc6', 'columbia blue': '#9bc4e2', aqua: '#48c4cf', turquoise: '#2fbfc0', cyan: '#2ab3d6', 'heather columbia blue': '#9ab8d4', 'ice blue': '#cfe3ef', 'ocean blue': '#2a6f97',
  purple: '#5b2c83', 'heather purple': '#7a5c96', 'team purple': '#4b2e83', violet: '#7f4fc2', lavender: '#c3b2e0', 'heather lavender': '#b9a8cf', lilac: '#c8a2c8', plum: '#5e2a4f', 'orchid': '#b26fbf',
  // other languages
  zwart: '#111111', wit: '#ffffff', grijs: '#8d9096', rood: '#c8102e', blauw: '#1f5fbf', groen: '#2e8b57', geel: '#f6d736', roze: '#f4a7c0', bruin: '#5a3a26', oranje: '#f26b21', paars: '#5b2c83',
  marineblauw: '#1c2541', noir: '#111111', blanc: '#ffffff', gris: '#8d9096', rouge: '#c8102e', bleu: '#1f5fbf', vert: '#2e8b57', jaune: '#f6d736', rose_fr: '#f4a7c0',
  schwarz: '#111111', weiss: '#ffffff', 'weiß': '#ffffff', grau: '#8d9096', rot: '#c8102e', blau: '#1f5fbf', 'grün': '#2e8b57', gelb: '#f6d736', braun: '#5a3a26',
  negro: '#111111', blanco: '#ffffff', rojo: '#c8102e', azul: '#1f5fbf', verde: '#2e8b57', amarillo: '#f6d736',
};
delete HEX.rose_fr;
const NAMES = Object.keys(HEX).sort((a, b) => b.length - a.length);   // the longest name first ("heather navy" before "navy")

const norm = (v) => String(v || '').toLowerCase().normalize('NFKC').replace(/[_/-]+/g, ' ').replace(/\s+/g, ' ').replace(/[^a-z0-9àâäçéèêëîïôöùûüßñ ]/g, '').trim();
const isHex = (v) => /^#[0-9a-f]{6}$/i.test(String(v || ''));
// '#ABC', 'abcdef', '#aabbcc' → '#aabbcc'; anything else → ''
function cleanHex(v) {
  let s = String(v || '').trim().toLowerCase();
  if (!s) return '';
  if (s[0] !== '#') s = '#' + s;
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + s.slice(1).split('').map((c) => c + c).join('');
  return isHex(s) ? s : '';
}
// the colour of a value: the supplier's hex, else the list, else a known colour in the name, else ''
function hexOf(value, own = '') {
  const o = cleanHex(own);
  if (o) return o;
  const n = norm(value);
  if (!n) return '';
  if (HEX[n]) return HEX[n];
  const words = ' ' + n + ' ';
  for (const k of NAMES) if (words.includes(' ' + k + ' ')) return HEX[k];
  return '';
}
// a light colour gets a darker ring (white, cream, ash …)
function isLight(hex) {
  if (!isHex(hex)) return false;
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) > 200;
}

module.exports = { HEX, hexOf, cleanHex, isLight, norm };
