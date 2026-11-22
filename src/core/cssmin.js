'use strict';
// A small, careful CSS minifier (src/core/obfuscate.js uses it for every stylesheet the CMS serves; the blog module for
// the styles it inlines). It reads left to right: comments go, strings and url(…) stay exactly as they are, runs of
// whitespace become one space, and spaces next to { } ; , > and after : go. The space before a ":" stays (".a :hover"
// is a descendant selector), and so do the spaces around + - * / (calc() needs them).
const TOKEN = /("(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\/\*[\s\S]*?\*\/|url\(\s*(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[^)]*)\s*\))/g;

function minifyCss(input) {
  const keep = [];
  let s = String(input).replace(TOKEN, (m) => {
    if (m.startsWith('/*')) return m.startsWith('/*!') ? (keep.push(m), `\u0000${keep.length - 1}\u0000`) : ' ';   // /*! … */: a licence
    keep.push(m);
    return `\u0000${keep.length - 1}\u0000`;
  });
  s = s.replace(/\s+/g, ' ')
    .replace(/\s*([{};,>])\s*/g, '$1')
    .replace(/:\s+/g, ':')
    .replace(/;}/g, '}')
    .trim();
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[Number(i)]);
}

module.exports = { minifyCss };
