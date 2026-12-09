'use strict';
/*
 * A small Markdown renderer for the manual (docs/manual): the subset the manual uses, everything escaped.
 *
 *   # Title (the chapter's title; not rendered)     ## and ### headings (with an id, and in the contents)
 *   paragraphs, - and 1. lists (nested by two spaces), > quotes ("> **Tip:**" → a tip box, "> **Note:**", "> **Warning:**")
 *   ```lang fenced code```, `code`, **bold**, *italic*, [text](link), ![alt](image), tables (| a | b | with |---|)
 *   <kbd>Ctrl</kbd> is the one tag that is kept.
 *
 * render(md, { link }) → { title, html, toc: [{ level, id, text }], text }
 *   link(href) rewrites a link (e.g. "editing.md#blocks" → "/admin#/help/editing#blocks"); images go through it too.
 */
const { highlight } = require('./highlight');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'section';
const safeHref = (u) => (/^(https?:|mailto:|\/|#|\.\/|[\w-]+\.md|[\w./-]+$)/i.test(u.trim()) && !/^\s*javascript:/i.test(u) ? u.trim() : '#');

function inline(text, opt) {
  // code spans first: their contents are not formatted
  const codes = [];
  let s = String(text).replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  const kbds = [];
  s = s.replace(/<kbd>([^<]{1,30})<\/kbd>/g, (_, c) => { kbds.push(c); return `\u0001${kbds.length - 1}\u0001`; });
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img src="${esc(opt.link ? opt.link(safeHref(src), 'image') : safeHref(src))}" alt="${alt}" loading="lazy">`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, href) => {
    const h = safeHref(href.replace(/&amp;/g, '&'));
    const out = opt.link ? opt.link(h, 'link') : h;
    const ext = /^https?:/i.test(out);
    return `<a href="${esc(out)}"${ext ? ' target="_blank" rel="noopener"' : ''}>${t}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?=[^*\w]|$)/g, '$1<em>$2</em>');
  s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => `<kbd>${esc(kbds[+i])}</kbd>`);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[+i])}</code>`);
}

function render(md, opt = {}) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [], toc = [], ids = new Set();
  let title = '', i = 0;
  const uniq = (id) => { let x = id, n = 2; while (ids.has(x)) x = `${id}-${n++}`; ids.add(x); return x; };
  const para = [];
  const flush = () => { if (para.length) { out.push(`<p>${inline(para.join(' '), opt)}</p>`); para.length = 0; } };
  while (i < lines.length) {
    const line = lines[i];
    // fenced code
    const fence = /^```\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      const body = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push(`<pre class="md-code"${fence[1] ? ` data-lang="${esc(fence[1])}"` : ''}><code>${highlight(fence[1], body.join('\n'))}</code></pre>`);
      continue;
    }
    // headings
    const h = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      flush();
      const level = h[1].length, text = h[2];
      if (level === 1 && !title) { title = text; i++; continue; }
      const id = uniq(slug(text));
      if (level <= 3) toc.push({ level, id, text: text.replace(/[`*]/g, '') });
      out.push(`<h${level} id="${id}">${inline(text, opt)}</h${level}>`);
      i++; continue;
    }
    // table
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] || '')) {
      flush();
      // a | inside `code` or written as \| stays in its cell
      const cells = (l) => l.trim().replace(/^\||\|$/g, '').replace(/`[^`]*`/g, (c) => c.replace(/\|/g, '\u0002')).replace(/\\\|/g, '\u0002')
        .split('|').map((c) => c.trim().replace(/\u0002/g, '|'));
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<div class="md-table"><table><thead><tr>${head.map((c) => `<th>${inline(c, opt)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c, opt)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    // quote / tip box
    if (/^>\s?/.test(line)) {
      flush();
      const body = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) body.push(lines[i++].replace(/^>\s?/, ''));
      const kind = /^\*\*(Tip|Note|Warning|Let op|Opmerking|Waarschuwing):?\*\*:?/i.exec(body[0] || '');
      const cls = kind ? ({ tip: 'tip', note: 'note', opmerking: 'note', warning: 'warning', waarschuwing: 'warning', 'let op': 'warning' })[kind[1].toLowerCase()] : '';
      const inner = render(body.join('\n'), { ...opt, nested: true }).html;
      out.push(`<blockquote${cls ? ` class="md-${cls}"` : ''}>${inner}</blockquote>`);
      continue;
    }
    // lists
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      flush();
      const items = [];
      while (i < lines.length && (/^\s*([-*]|\d+\.)\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) items.push(lines[i++]);
      out.push(list(items, opt));
      continue;
    }
    if (/^\s*(---|\*\*\*)\s*$/.test(line)) { flush(); out.push('<hr>'); i++; continue; }
    if (!line.trim()) { flush(); i++; continue; }
    para.push(line.trim());
    i++;
  }
  flush();
  const html = out.join('\n');
  return { title, html, toc, text: html.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').trim() };
}

// a list block (lines with their indentation) → <ul>/<ol>, nested by indentation
function list(lines, opt) {
  const indent = (l) => /^\s*/.exec(l)[0].length;
  const base = indent(lines[0]);
  const ordered = /^\s*\d+\./.test(lines[0]);
  const items = [];
  for (const l of lines) {
    if (indent(l) <= base && /^\s*([-*]|\d+\.)\s+/.test(l)) items.push({ text: l.replace(/^\s*([-*]|\d+\.)\s+/, ''), sub: [] });
    else if (items.length) {
      if (/^\s*([-*]|\d+\.)\s+/.test(l)) items[items.length - 1].sub.push(l);
      else items[items.length - 1].text += ' ' + l.trim();
    }
  }
  return `<${ordered ? 'ol' : 'ul'}>${items.map((it) => `<li>${inline(it.text, opt)}${it.sub.length ? list(it.sub, opt) : ''}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`;
}

module.exports = { render, slug, esc };
