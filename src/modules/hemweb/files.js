'use strict';
// Files the customer gives Claude in the setup chat. Images go into the media library (usable on
// the site); documents (pdf, docx, xlsx, txt, md, csv, json, html) are kept privately in
// <data>/hemweb-files and only read by the setup tools. Text is pulled out without extra packages.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const config = require('../../core/config');
const db = require('../../core/db');
const svg = require('../../core/svg');

const DOC_DIR = path.join(config.DATA_DIR, 'hemweb-files');
const IMAGE = [
  { ext: 'png', mime: 'image/png', test: (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: 'jpg', mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'gif', mime: 'image/gif', test: (b) => b.slice(0, 4).toString('latin1') === 'GIF8' },
  { ext: 'webp', mime: 'image/webp', test: (b) => b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP' },
];
const DOCS_NOTE = 'Use an image (jpg, png, gif, webp, svg) or a document (pdf, docx, xlsx, txt, md, csv, json, html)';
const DOCS = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', html: 'text/html' };
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'file';

// an SVG (cleaned) into the media library, so it can be the site logo or used in blocks
function saveSvg(text, name, userId) {
  const clean = svg.sanitize(text);
  if (clean.error) return { rejected: true, name, reason: clean.error };
  const filename = `${slug(path.parse(String(name)).name)}-${crypto.randomBytes(4).toString('hex')}.svg`;
  const buf = Buffer.from(clean.svg, 'utf8');
  fs.writeFileSync(path.join(config.UPLOAD_DIR, filename), buf);
  const r = db.get().prepare('INSERT INTO media (filename, original, mime, size, alt, uploaded_by) VALUES (?,?,?,?,?,?)').run(filename, String(name).slice(0, 200), 'image/svg+xml', buf.length, '', userId || null);
  return { kind: 'image', id: Number(r.lastInsertRowid), name: String(name), url: '/uploads/' + filename, size: buf.length };
}

function save(file, userId) {
  const buf = file.buffer, name = String(file.originalname || 'file').slice(0, 200);
  if (/\.svg$/i.test(name) || svg.isSvg(buf)) return saveSvg(buf.toString('utf8'), /\.svg$/i.test(name) ? name : name + '.svg', userId);
  const img = IMAGE.find((x) => x.test(buf));
  if (img) {
    const filename = `${slug(path.parse(name).name)}-${crypto.randomBytes(4).toString('hex')}.${img.ext}`;
    fs.writeFileSync(path.join(config.UPLOAD_DIR, filename), buf);
    const r = db.get().prepare('INSERT INTO media (filename, original, mime, size, alt, uploaded_by) VALUES (?,?,?,?,?,?)').run(filename, name, img.mime, buf.length, '', userId || null);
    return { kind: 'image', id: Number(r.lastInsertRowid), name, url: '/uploads/' + filename, size: buf.length };
  }
  const ext = path.extname(name).slice(1).toLowerCase();
  if (!DOCS[ext]) return { rejected: true, name, reason: DOCS_NOTE };
  fs.mkdirSync(DOC_DIR, { recursive: true });
  const list = docs();
  const id = (list.reduce((a, d) => Math.max(a, d.id), 0) || 0) + 1;
  const stored = `${id}-${slug(path.parse(name).name)}.${ext}`;
  fs.writeFileSync(path.join(DOC_DIR, stored), buf);
  list.push({ id, name, stored, ext, size: buf.length, at: new Date().toISOString() });
  db.setSetting('hemweb_files', list);
  return { kind: 'document', id, name, size: buf.length };
}
const docs = () => db.getSetting('hemweb_files', []) || [];
const images = () => db.get().prepare('SELECT id, filename, original, mime, size FROM media ORDER BY id DESC LIMIT 200').all().map((m) => ({ id: m.id, name: m.original || m.filename, url: '/uploads/' + m.filename, mime: m.mime, size: m.size }));
function image(id) {
  const m = db.get().prepare('SELECT filename, mime, size, original FROM media WHERE id = ?').get(+id);
  if (!m) return null;
  return { name: m.original, url: '/uploads/' + m.filename, mime: m.mime, size: m.size, buffer: fs.readFileSync(path.join(config.UPLOAD_DIR, m.filename)) };
}

// ---- text out of documents ----
// a minimal zip reader (central directory, stored or deflated entries)
function unzip(buf) {
  const out = new Map();
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) return out;
  let p = buf.readUInt32LE(eocd + 16);
  const n = buf.readUInt16LE(eocd + 10);
  for (let i = 0; i < n && buf.readUInt32LE(p) === 0x02014b50; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    const lstart = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.slice(lstart, lstart + csize);
    try { out.set(name, method === 8 ? zlib.inflateRawSync(data) : data); } catch {}
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
const xmlText = (s) => s.replace(/<w:tab\/>/g, '\t').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
function docxText(buf) { const z = unzip(buf); const x = z.get('word/document.xml'); return x ? xmlText(x.toString('utf8')).replace(/\n{3,}/g, '\n\n').trim() : ''; }
function xlsxText(buf) {
  const z = unzip(buf);
  const shared = [...(z.get('xl/sharedStrings.xml')?.toString('utf8') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => xmlText(m[1]));
  const sheets = [...z.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort();
  return sheets.map((k, i) => {
    const rows = [...z.get(k).toString('utf8').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<c([^>]*)>(?:<f>[\s\S]*?<\/f>)?(?:<v>([\s\S]*?)<\/v>|<is>([\s\S]*?)<\/is>)?<\/c>/g)]
      .map((c) => (/t="s"/.test(c[1]) ? shared[+c[2]] ?? '' : c[3] ? xmlText(c[3]) : c[2] ?? '')).join('\t'));
    return `# Sheet ${i + 1}\n${rows.join('\n')}`;
  }).join('\n\n');
}
// PDF: inflate the content streams and read the text operators (works for most generated PDFs;
// scanned PDFs have no text)
function pdfText(buf) {
  const s = buf.toString('latin1'), out = [];
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  while ((m = re.exec(s))) {
    const head = s.slice(Math.max(0, m.index - 300), m.index);
    let data = Buffer.from(m[1], 'latin1');
    if (/FlateDecode/.test(head)) { try { data = zlib.inflateSync(data); } catch { continue; } } else if (/Filter/.test(head)) continue;
    const t = data.toString('latin1');
    if (!/T[Jj]/.test(t)) continue;
    const str = (x) => x.replace(/\\([nrtbf()\\]|\d{1,3})/g, (_, e) => ({ n: '\n', r: '', t: '\t', b: '', f: '', '(': '(', ')': ')', '\\': '\\' }[e] ?? String.fromCharCode(parseInt(e, 8))));
    for (const line of t.split(/\n/)) {
      if (/\b(T\*|Td|TD|ET)\b/.test(line)) out.push('\n');
      for (const tm of line.matchAll(/\((?:\\.|[^\\)])*\)\s*Tj|\[((?:\((?:\\.|[^\\)])*\)|[^\]])*)\]\s*TJ/g)) {
        const parts = tm[0].endsWith('Tj') ? [tm[0].replace(/\)\s*Tj$/, '').slice(1)] : [...tm[1].matchAll(/\(((?:\\.|[^\\)])*)\)/g)].map((x) => x[1]);
        out.push(parts.map(str).join(''));
      }
    }
  }
  return out.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function document(id) {
  const d = docs().find((x) => x.id === +id);
  if (!d) return null;
  const buf = fs.readFileSync(path.join(DOC_DIR, d.stored));
  let text = '';
  if (d.ext === 'docx') text = docxText(buf);
  else if (d.ext === 'xlsx') text = xlsxText(buf);
  else if (d.ext === 'pdf') text = pdfText(buf);
  else text = buf.toString('utf8');
  return { id: d.id, name: d.name, type: d.ext, size: d.size, text: text.slice(0, 120000), truncated: text.length > 120000,
    note: !text.trim() ? (d.ext === 'pdf' ? 'No text found: this PDF is probably a scan. Ask the customer for the text or a Word file.' : 'The file is empty.') : undefined };
}

module.exports = { save, saveSvg, docs, images, image, document, docxText, xlsxText, pdfText };
