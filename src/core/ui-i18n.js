'use strict';
/*
 * Interface languages of the CMS: English (the source text) and Dutch.
 * One dictionary (src/i18n/nl.json, English → Dutch) serves the admin, the website texts the CMS writes
 * (forms, shop, map, cookie banner, 404) and the emails and example site of a Dutch install.
 * Keys with {} are patterns: t('nl', 'Go to {}', 3) → "Ga naar 3".
 */
const NL = require('../i18n/nl.json');
const LANGS = { en: 'English', nl: 'Nederlands' };
const dict = { nl: { ...NL.ui, ...NL.content } };
const toPattern = (k, v) => [new RegExp('^' + k.split('{}').map(s => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&')).join('(.+?)') + '$', 's'), v];
const patterns = { nl: Object.keys(dict.nl).filter(k => k.includes('{}')).map(k => toPattern(k, dict.nl[k])) };
const norm = (l) => (String(l || '').toLowerCase().startsWith('nl') ? 'nl' : 'en');

// texts of modules (10 Dec 2026): a module's `strings` ({ nl: { English: Dutch }, fr: {…}, de: {…} }, core/modules.js)
// add Dutch where src/i18n/nl.json has none (nl.json goes first; the admin gets them too), and the website texts in a
// site's other languages (pepecoin.be: French and German for the shop), used for a page in exactly that language
const added = { nl: {} }, extra = {};
function add(lang, map) {
  const l = String(lang || '').toLowerCase().slice(0, 2);
  if (!/^[a-z]{2}$/.test(l) || l === 'en' || !map || typeof map !== 'object') return;
  for (const [k, v] of Object.entries(map)) {
    if (typeof k !== 'string' || typeof v !== 'string' || !k || !v) continue;
    if (l === 'nl') {
      if (dict.nl[k] !== undefined) continue;
      dict.nl[k] = v; added.nl[k] = v;
      if (k.includes('{}')) patterns.nl.push(toPattern(k, v));
    } else (extra[l] ||= {})[k] = v;
  }
}
const own = (lang) => extra[String(lang || '').toLowerCase().slice(0, 2)];

// translate a whole text; args fill {} in order
function t(lang, s, ...args) {
  const l = norm(lang), x = own(lang);
  let out = x && x[s] !== undefined ? x[s] : l === 'en' ? s : (dict[l][s] ?? s);
  for (const a of args) out = out.replace('{}', a);
  return out;
}
// translate a finished sentence that may hold values ("Delete “X”?")
function tr(lang, s) {
  const l = norm(lang), x = own(lang);
  if (x && s && x[String(s).trim()] !== undefined) return String(s).replace(String(s).trim(), x[String(s).trim()]);
  if (l === 'en' || !s) return s;
  const key = String(s).trim();
  if (dict[l][key] !== undefined) return String(s).replace(key, dict[l][key]);
  for (const [re, to] of patterns[l]) { const m = re.exec(key); if (m) { let o = to; m.slice(1).forEach(v => { o = o.replace('{}', v); }); return String(s).replace(key, o); } }
  return s;
}
// HTML: translate the text between tags (email templates, example content)
function html(lang, h) {
  if (norm(lang) === 'en' || !h) return h;
  return String(h).replace(/>([^<>]+)</g, (m, txt) => '>' + txt.replace(/\S[\s\S]*\S|\S/, (x) => tr(lang, x)) + '<').replace(/^([^<>]+)(?=<|$)/, (x) => tr(lang, x));
}
// any JSON-like value: every string translated (block data, email designs)
function deep(lang, v) {
  if (norm(lang) === 'en') return v;
  if (typeof v === 'string') return /<[a-z]/i.test(v) ? html(lang, v) : v.split('\n').map(x => tr(lang, x)).join('\n');
  if (Array.isArray(v)) return v.map(x => deep(lang, x));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = /^(id|type|aside|url|src|image|key|form|style|tone|layout|mobile|provider|zoom|height|consent|width|ratio|source|sort|cols|bg|show|query|lat|lng|category)$/.test(k) ? x : deep(lang, x); return o; }
  return v;
}
// the request's language for public JSON answers: the page's <html lang>, sent by the site scripts
const fromReq = (req) => norm(req.get('x-hemweb-lang') || (req.body && req.body._lang) || (require('./db').getSetting('site', {}) || {}).language || 'en');

module.exports = { t, tr, html, deep, norm, fromReq, LANGS, add, ui: () => ({ ...NL.ui, ...added.nl }) };
