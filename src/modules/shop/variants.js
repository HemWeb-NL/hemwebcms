'use strict';
/*
 * Products with variants (10 Dec 2026): a T-shirt in black and white, each in S … 3XL, is one product to the
 * customer and several products in the shop (each with its own price, stock, photo and, for dropshipping, its own
 * supplier variant), so the cart, the checkout, the orders and the suppliers stay as they were.
 *
 *   products.group_key  the variants of one product share it ('' = a product on its own)
 *   products.options    JSON { "Colour": "Black", "Size": "M" }: what makes this variant different
 *   products.images     JSON [url, …]: more photos (the gallery), next to products.image
 *
 * This file: sizes in their natural order (XS S M L XL 2XL … kids, numbers), splitting variant names such as
 * "Black / M" into options (colour, size), and a product's family: its variants, their options and photos.
 */

// ------------------------------------------------------------------ option names
const SIZE_NAMES = /^(size|sizes|maat|maten|taille|tailles|gr(ö|oe|o)(ss|ß)e|talla|taglia|tamanho)$/i;
const COLOUR_NAMES = /^(colou?rs?|kleur(en)?|couleur(s)?|farbe(n)?|color(es)?|colore|cor)$/i;
// the name an option is stored under: Size and Colour for every way of writing them, else the name as it was given
function optionName(name) {
  const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (SIZE_NAMES.test(n)) return 'Size';
  if (COLOUR_NAMES.test(n)) return 'Colour';
  return n ? n[0].toUpperCase() + n.slice(1) : '';
}
const kindOf = (name) => (name === 'Size' ? 'size' : name === 'Colour' ? 'colour' : 'other');

// ------------------------------------------------------------------ sizes
const LETTERS = ['XXXS', 'XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', '4XL', '5XL', '6XL'];
const WORDS = { 'extra small': 'XS', 'x-small': 'XS', small: 'S', medium: 'M', large: 'L', 'x-large': 'XL', 'extra large': 'XL', 'xx-large': 'XXL', '2x-large': 'XXL', 'xxx-large': 'XXXL', '3x-large': 'XXXL', '4x-large': '4XL', '5x-large': '5XL' };
// 2XL = XXL, 3XL = XXXL, 1XL = XL
function letterIndex(v) {
  let s = String(v).trim().toUpperCase().replace(/\s+/g, '');
  if (WORDS[String(v).trim().toLowerCase()]) s = WORDS[String(v).trim().toLowerCase()];
  const m = /^([1-6])X(L|S)$/.exec(s);
  if (m) s = m[1] === '1' ? 'X' + m[2] : +m[1] <= 3 ? 'X'.repeat(+m[1]) + m[2] : m[1] + 'X' + m[2];
  if (s === 'XXXXL') s = '4XL';
  if (s === 'XXXXXL') s = '5XL';
  return LETTERS.indexOf(s);
}
// the place of a size in the natural order: [group, number]; group 9 = not a size
//   0 babies (months) · 1 toddlers (2T) · 2 kids (years, "Youth S") · 3 letters XS … 5XL · 4 numbers and measures
function sizeRank(v) {
  const s = String(v == null ? '' : v).trim(), low = s.toLowerCase();
  if (!s) return [9, 0];
  if (/^one[\s-]?size$|^os$|^onesize$|^one size fits (all|most)$|^universal$/i.test(s)) return [3, 50];
  let m;
  if ((m = /^(\d+)\s*(?:-\s*(\d+)\s*)?(m|mo|mos|months?)$/i.exec(s))) return [0, +m[1]];
  if ((m = /^(\d+)\s*t$/i.exec(s))) return [1, +m[1]];
  if ((m = /^(\d+)\s*(?:[-/]\s*(\d+)\s*)?(y|yr|yrs|years?|j|jaar|ans)$/i.exec(s))) return [2, +m[1]];
  if ((m = /^(youth|kids?|y)\s*(.+)$/i.exec(s)) && letterIndex(m[2]) >= 0) return [2, 100 + letterIndex(m[2])];
  const li = letterIndex(s);
  if (li >= 0) return [3, li];
  // EU/US numbers, waist/length (32/34), measures (11 oz, 15oz, 50 ml, 12″×18″, 30x40 cm, A4)
  if ((m = /^(\d+(?:[.,]\d+)?)\s*(?:[x×*/]\s*(\d+(?:[.,]\d+)?))?\s*(?:"|″|''|in|inch|inches|cm|mm|m|oz|fl\s?oz|ml|l|cl|g|kg)?\s*(?:[x×*]\s*(\d+(?:[.,]\d+)?)\s*(?:"|″|in|cm|mm)?)?$/i.exec(low))) {
    const a = parseFloat(m[1].replace(',', '.')), b = m[2] ? parseFloat(m[2].replace(',', '.')) : m[3] ? parseFloat(m[3].replace(',', '.')) : 0;
    return [4, b ? a * b : a];
  }
  if ((m = /^a([0-8])$/i.exec(s))) return [4, 1000 - +m[1]];
  return [9, 0];
}
const isSize = (v) => sizeRank(v)[0] < 9;
// values in order: sizes in their natural order, others as they came
function sortValues(kind, values) {
  const list = [...new Set(values.filter((v) => v !== '' && v != null).map(String))];
  if (kind !== 'size' && !(list.length && list.every(isSize))) return list;
  const pos = new Map(list.map((v, i) => [v, i]));
  return list.sort((a, b) => { const x = sizeRank(a), y = sizeRank(b); return x[0] - y[0] || x[1] - y[1] || pos.get(a) - pos.get(b); });
}

// ------------------------------------------------------------------ colours (to recognise a colour in a variant name)
const COLOURS = ['black', 'white', 'grey', 'gray', 'red', 'blue', 'navy', 'green', 'yellow', 'orange', 'purple', 'pink', 'brown', 'beige', 'cream', 'ivory',
  'heather', 'charcoal', 'maroon', 'burgundy', 'olive', 'khaki', 'natural', 'sand', 'gold', 'silver', 'teal', 'mint', 'aqua', 'turquoise', 'indigo', 'royal',
  'forest', 'asphalt', 'ash', 'oatmeal', 'bone', 'army', 'camo', 'coral', 'lavender', 'lilac', 'mustard', 'rust', 'slate', 'stone', 'tan', 'cardinal', 'kelly',
  'berry', 'violet', 'peach', 'lemon', 'sky', 'denim', 'military', 'carbon', 'graphite', 'smoke', 'steel', 'chocolate', 'coffee', 'mocha', 'espresso', 'wine',
  'cranberry', 'raspberry', 'fuchsia', 'magenta', 'cyan', 'lime', 'sage', 'pebble', 'heliconia', 'azalea', 'daisy', 'cornsilk', 'sapphire', 'emerald',
  'zwart', 'wit', 'grijs', 'rood', 'blauw', 'groen', 'geel', 'roze', 'bruin', 'noir', 'blanc', 'gris', 'rouge', 'bleu', 'vert', 'schwarz', 'weiß', 'weiss', 'rot', 'blau', 'grün'];
const COLOUR_RE = new RegExp('(^|[^a-zà-ÿ])(' + COLOURS.join('|') + ')($|[^a-zà-ÿ])', 'i');
const looksColour = (v) => COLOUR_RE.test(String(v || ''));

// ------------------------------------------------------------------ variant names → options
// The names of the variants of one product ("Black / M", "Black / L", "White / M") → one options object per name
// ({ Colour: 'Black', Size: 'M' }), or null when they cannot be split the same way (then each name is one option).
// A column is the size when all of its values are sizes, the colour when most of them look like colours.
function splitNames(names) {
  const list = (Array.isArray(names) ? names : []).map((n) => String(n || '').trim());
  if (!list.length || list.every((n) => !n)) return null;
  const parts = list.map((n) => n.split(/\s+\/\s+|\s*\|\s*/).map((x) => x.trim()).filter(Boolean));
  const width = parts[0].length;
  const even = width >= 1 && width <= 3 && parts.every((p) => p.length === width);
  const cols = even ? Array.from({ length: width }, (_, i) => parts.map((p) => p[i])) : [list];
  const kinds = cols.map((vals) => (vals.every(isSize) ? 'Size' : vals.filter(looksColour).length * 2 >= vals.length ? 'Colour' : ''));
  // one size column and one colour column at most; the rest: Variant (one) or Option 1, Option 2 …
  const taken = new Set();
  const first = kinds.map((k) => (k && !taken.has(k) && taken.add(k) ? k : null));
  const unknown = first.filter((k) => !k).length;
  let n = 0;
  const label = first.map((k) => k || (unknown > 1 ? `Option ${++n}` : 'Variant'));
  return list.map((_, r) => Object.fromEntries(cols.map((vals, c) => [label[c], vals[r]]).filter(([, v]) => v)));
}

// options from the admin's text: "Size: M, Colour: Black" (or JSON) → { Size: 'M', Colour: 'Black' }
function parseOptions(v) {
  if (!v) return {};
  let obj = v;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return {};
    if (s[0] === '{') { try { obj = JSON.parse(s); } catch { return {}; } }
    else obj = Object.fromEntries(s.split(/[,;\n]+/).map((x) => x.split(/[:=]/)).filter((x) => x.length >= 2).map(([k, ...r]) => [k, r.join(':')]));
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const out = {};
  for (const [k, val] of Object.entries(obj).slice(0, 4)) {
    const name = optionName(k), value = String(val == null ? '' : val).trim().replace(/\s+/g, ' ').slice(0, 60);
    if (name && value && !(name in out)) out[name] = value;
  }
  return out;
}
const readOptions = (p) => { try { const o = typeof p.options === 'string' ? JSON.parse(p.options || '{}') : p.options; return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; } };
const readImages = (p) => { try { const a = typeof p.images === 'string' ? JSON.parse(p.images || '[]') : p.images; return Array.isArray(a) ? a.filter((u) => typeof u === 'string' && u) : []; } catch { return []; } };
// "Black / M"
const variantText = (o) => Object.values(o || {}).filter(Boolean).join(' / ');
// the product's name without its variant ("Pepe hoodie – Black / M" → "Pepe hoodie")
function baseName(p) {
  const name = String(p.name || ''), vt = variantText(readOptions(p));
  if (!vt) return name;
  for (const sep of [' – ', ' - ', ' — ', ' / ', ', ', ' ']) if (name.toLowerCase().endsWith((sep + vt).toLowerCase())) return name.slice(0, name.length - sep.length - vt.length).trim() || name;
  return name;
}
// the name of a cart line: the product's name with its variant when the name does not say it already
function lineName(p) {
  const vt = variantText(readOptions(p));
  return vt && !String(p.name || '').toLowerCase().includes(vt.toLowerCase()) ? `${p.name} – ${vt}` : p.name;
}

// ------------------------------------------------------------------ a product's family
// p: a products row → { base, product, variants: [rows], options: [{ name, kind, values }], images: [urls], min, max }
// Only the variants for sale (active) count; p itself always does.
function family(d, p) {
  const rows = p.group_key ? d.prepare('SELECT * FROM products WHERE group_key = ? AND (active = 1 OR id = ?) ORDER BY sort, id').all(p.group_key, p.id) : [p];
  const variants = rows.length ? rows : [p];
  const names = [];
  for (const v of variants) for (const k of Object.keys(readOptions(v))) if (!names.includes(k)) names.push(k);
  const options = names.map((name) => {
    const kind = kindOf(name);
    const values = sortValues(kind, variants.map((v) => readOptions(v)[name]).filter((x) => x != null && x !== ''));
    return { name, kind: kind === 'other' && values.length && values.every(isSize) ? 'size' : kind, values };
  });
  const images = [];
  const add = (u) => { if (u && !images.includes(u)) images.push(u); };
  add(p.image); readImages(p).forEach(add);
  for (const v of variants) { add(v.image); readImages(v).forEach(add); }
  const prices = variants.map((v) => v.price_cents);
  return { base: baseName(p), product: p, variants, options, images: images.slice(0, 24), min: Math.min(...prices), max: Math.max(...prices) };
}
// which options must be chosen before adding to the cart: a size with more than one value (never preselected), and
// any other option with more than one value (preselected from the product shown)
const needsChoice = (fam) => fam.options.filter((o) => o.values.length > 1);

module.exports = { optionName, kindOf, sizeRank, isSize, sortValues, looksColour, splitNames, parseOptions, readOptions, readImages, variantText, baseName, lineName, family, needsChoice };
