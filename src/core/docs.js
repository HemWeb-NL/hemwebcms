'use strict';
/*
 * The manual of HemWeb XMS (docs/manual), in English and Dutch, for Help in the admin and for hemweb.nl/docs.
 *
 *   docs/manual/index.json        { groups: [{ id, title: { en, nl }, chapters: [slug, …] }] }
 *   docs/manual/<lang>/<slug>.md  a chapter: "# Title", then the text (core/markdown.js)
 *   docs/manual/img/<file>        pictures, linked from a chapter as ![…](img/<file>)
 *
 * toc(lang)                         the groups with their chapters' titles
 * chapter(lang, slug, { base, img }) { slug, title, html, toc, prev, next } with links to other chapters made into
 *                                   base + slug (+ #anchor), and pictures into img + file
 * search(lang, q)                   [{ slug, title, section, id, snippet }] (the best first)
 */
const fs = require('fs');
const path = require('path');
const md = require('./markdown');
const apidocs = require('./apidocs');

const LANGS = ['en', 'nl'];
const dir = () => path.join(apidocs.docsDir(), 'manual');
const langOf = (l) => (LANGS.includes(l) ? l : 'en');
const cache = new Map();   // file → { mtime, parsed }
function read(file) {
  try {
    const st = fs.statSync(file);
    const c = cache.get(file);
    if (c && c.mtime === st.mtimeMs) return c.value;
    const value = fs.readFileSync(file, 'utf8');
    cache.set(file, { mtime: st.mtimeMs, value });
    return value;
  } catch { return null; }
}
function index() {
  try { return JSON.parse(read(path.join(dir(), 'index.json')) || '{"groups":[]}'); } catch { return { groups: [] }; }
}
const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;
function source(lang, slug) {
  if (!SLUG.test(String(slug))) return null;
  const text = read(path.join(dir(), langOf(lang), `${slug}.md`)) ?? (lang !== 'en' ? read(path.join(dir(), 'en', `${slug}.md`)) : null);
  // {{include api/intro}}: a text of docs/ in the chapter's language (the API introduction is also the API reference's)
  return text && text.replace(/^\{\{include ([\w/-]+)\}\}\s*$/gm, (_, f) => read(path.join(apidocs.docsDir(), `${f}.${langOf(lang)}.md`)) ?? read(path.join(apidocs.docsDir(), `${f}.en.md`)) ?? '');
}
function titleOf(lang, slug) { const s = source(lang, slug); const m = s && /^#\s+(.+)$/m.exec(s); return m ? m[1].trim() : slug; }

function order() { return index().groups.flatMap((g) => g.chapters); }
function toc(lang) {
  lang = langOf(lang);
  return index().groups.map((g) => ({ id: g.id, title: (g.title && (g.title[lang] || g.title.en)) || g.id,
    chapters: g.chapters.filter((s) => source(lang, s) !== null).map((slug) => ({ slug, title: titleOf(lang, slug) })) }));
}

function chapter(lang, slug, { base = '#/help/', img = '/docs-assets/' } = {}) {
  lang = langOf(lang);
  const src = source(lang, slug);
  if (src === null) return null;
  const link = (href, kind) => {
    if (kind === 'image') return /^img\//.test(href) ? img + href.slice(4) : href;
    const m = /^(?:\.\/)?([a-z0-9-]+)\.md(#[\w-]+)?$/.exec(href);
    if (m) return base + m[1] + (m[2] || '');
    if (/^#/.test(href)) return base + slug + href;
    return href;
  };
  const r = md.render(src, { link });
  const all = order(), i = all.indexOf(slug);
  const near = (s) => (s && source(lang, s) !== null ? { slug: s, title: titleOf(lang, s) } : null);
  return { slug, lang, title: r.title || slug, html: r.html, toc: r.toc, text: r.text, prev: near(all[i - 1]), next: near(all[i + 1]) };
}

function search(lang, q, { limit = 20 } = {}) {
  lang = langOf(lang);
  const words = String(q || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9.-]+/).filter((w) => w.length > 1).slice(0, 8);
  if (!words.length) return [];
  const hits = [];
  for (const slug of order()) {
    const src = source(lang, slug);
    if (!src) continue;
    const title = titleOf(lang, slug);
    // a chapter in sections (## headings): a hit says where it is
    const parts = src.split(/^(?=##\s)/m);
    for (const part of parts) {
      const head = /^##\s+(.+)$/m.exec(part);
      const section = head ? head[1].trim() : title;
      const plain = part.replace(/^#+\s.*$/gm, ' ').replace(/\]\([^)]*\)/g, ']').replace(/[`*>#|[\]()_]+|-{2,}/g, ' ').replace(/\s+/g, ' ');
      const hay = (title + ' ' + section + ' ' + plain).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
      if (!words.every((w) => hay.includes(w))) continue;
      let score = 0;
      for (const w of words) { if (title.toLowerCase().includes(w)) score += 5; if (section.toLowerCase().includes(w)) score += 3; score += Math.min(5, hay.split(w).length - 1); }
      const low = plain.toLowerCase(), at = Math.max(0, low.indexOf(words[0]) - 60);
      hits.push({ slug, title, section, id: head ? md.slug(section) : '', snippet: (at ? '…' : '') + plain.slice(at, at + 180).trim() + (plain.length > at + 180 ? '…' : ''), score });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit).map(({ score, ...h }) => h);
}

// a picture of the manual (docs/manual/img), or null
function image(file) {
  if (!/^[\w-]+\.(webp|png|jpe?g|svg|gif)$/i.test(String(file))) return null;
  const f = path.join(dir(), 'img', file);
  return fs.existsSync(f) ? f : null;
}

module.exports = { LANGS, toc, chapter, search, image, order, index };
