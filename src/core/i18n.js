'use strict';
/*
 * Languages. A site has one default language (settings.site.language) and optional extra
 * languages (settings.site.languages). With one language nothing changes: pages live at /slug.
 * With more, every page has a language and lives under it: /nl/…, /en/…; "/" sends visitors
 * to their language. Translations of a page share a group (pages.translation_of → the first
 * page of the group). Menus and fixed blocks are translated by key: "main--en", "footer--en".
 * The languages a site can have (10 Dec 2026: 19, the most spoken ones; Arabic is written right to left, dir()).
 */
const db = require('./db');

const NAMES = { en: 'English', nl: 'Nederlands', de: 'Deutsch', fr: 'Français', es: 'Español', pt: 'Português', it: 'Italiano', pl: 'Polski',
  tr: 'Türkçe', ru: 'Русский', uk: 'Українська', ar: 'العربية', hi: 'हिन्दी', id: 'Bahasa Indonesia', vi: 'Tiếng Việt', th: 'ไทย', ja: '日本語', ko: '한국어', zh: '中文' };
const RTL = new Set(['ar']);
const dir = (lang) => (RTL.has(lang) ? 'rtl' : 'ltr');
const CODES = Object.keys(NAMES);
const site = () => db.getSetting('site', {}) || {};

function languages() {
  const s = site();
  const def = CODES.includes(s.language) ? s.language : 'en';
  const extra = (Array.isArray(s.languages) ? s.languages : []).filter((l) => CODES.includes(l) && l !== def);
  return [def, ...new Set(extra)];
}
const defaultLang = () => languages()[0];
const multi = () => languages().length > 1;
const langOf = (p) => (p && p.lang) || defaultLang();
// home page per language: the default language uses site.home_page_id
function homeId(lang) {
  const s = site(), l = lang || defaultLang();
  return l === defaultLang() ? s.home_page_id || null : (s.home_pages || {})[l] || null;
}
const homeIds = () => new Set(languages().map(homeId).filter(Boolean));
// translated key for menus and fixed blocks
const keyFor = (key, lang) => (!lang || lang === defaultLang() ? key : `${key}--${lang}`);
// the language a URL belongs to (null: not a language path)
function fromPath(p) {
  if (!multi()) return defaultLang();
  const m = /^\/([a-z]{2})(?:\/|$)/.exec(p || '');
  return m && languages().includes(m[1]) ? m[1] : null;
}
const homeHref = (lang) => (multi() ? '/' + (lang || defaultLang()) : '/');
// best language for a visitor (Accept-Language), for "/"
function preferred(header) {
  const langs = languages();
  for (const part of String(header || '').split(',')) {
    const code = part.trim().slice(0, 2).toLowerCase();
    if (langs.includes(code)) return code;
  }
  return defaultLang();
}

module.exports = { NAMES, CODES, dir, languages, defaultLang, multi, langOf, homeId, homeIds, keyFor, fromPath, homeHref, preferred };
