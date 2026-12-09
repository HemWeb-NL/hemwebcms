/*
 * Syntax highlighting for code in the manual and the API reference. Used by the server (core/markdown.js) and served
 * to the browser at /admin/assets/highlight.js (window.HemwebHighlight), so both sides colour code the same way.
 *
 *   highlight(lang, code) → HTML: the code escaped, with <span class="hl-…"> around its parts.
 *
 * Languages: js (javascript, mjs, cjs, ts, node), json, bash (sh, shell, console), css, html (xml, svg). Anything else
 * comes back escaped and uncoloured. The classes: hl-k keyword, hl-s string, hl-c comment, hl-n number or colour,
 * hl-f function or command, hl-p property, hl-v variable, hl-o option, hl-t tag or selector, hl-a attribute,
 * hl-i the ${ } of a template literal. The text stays exactly the same (copying a block copies the code).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HemwebHighlight = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
  function span(c, t) { return t ? '<span class="hl-' + c + '">' + esc(t) + '</span>' : ''; }

  var JS_KEYWORDS = {};
  ('const let var function return if else for of in async await new throw try catch finally module exports require ' +
    'true false null undefined typeof instanceof class extends this import from export default while do switch case ' +
    'break continue delete void yield static get set super').split(' ').forEach(function (k) { JS_KEYWORDS[k] = 1; });

  // the last character that is not a space, before position i
  function before(s, i) { while (i > 0 && /\s/.test(s[i - 1])) i--; return i > 0 ? s[i - 1] : ''; }
  // the first character that is not a space, from position i
  function after(s, i) { while (i < s.length && /[ \t]/.test(s[i])) i++; return s[i] || ''; }
  // the end of a quoted string that starts at i (one line)
  function quoted(s, i) {
    var q = s[i], e = i + 1;
    while (e < s.length && s[e] !== q && s[e] !== '\n') { if (s[e] === '\\') e++; e++; }
    return Math.min(s.length, e + 1);
  }

  function js(s, json) {
    var i = 0, n = s.length, out = '';
    function code(inTemplate) {
      var depth = 0, m;
      while (i < n) {
        var ch = s[i], e;
        if (inTemplate) {
          if (ch === '{') depth++;
          else if (ch === '}') { if (depth === 0) return; depth--; }
        }
        if (!json && ch === '/' && s[i + 1] === '/') { e = s.indexOf('\n', i); if (e < 0) e = n; out += span('c', s.slice(i, e)); i = e; continue; }
        if (!json && ch === '/' && s[i + 1] === '*') { e = s.indexOf('*/', i + 2); e = e < 0 ? n : e + 2; out += span('c', s.slice(i, e)); i = e; continue; }
        // a regular expression: a / where a value can start
        if (!json && ch === '/' && /^$|[(,=:[!&|?{};+\-*%<>~^]/.test(before(s, i))) {
          e = i + 1; var cls = false;
          while (e < n && s[e] !== '\n' && (s[e] !== '/' || cls)) { if (s[e] === '\\') e++; else if (s[e] === '[') cls = true; else if (s[e] === ']') cls = false; e++; }
          if (s[e] === '/') { e++; while (e < n && /[a-z]/.test(s[e])) e++; out += span('s', s.slice(i, e)); i = e; continue; }
        }
        if (ch === "'" || ch === '"') {
          e = quoted(s, i);
          out += span(after(s, e) === ':' && (json || /^$|[{,]/.test(before(s, i))) ? 'p' : 's', s.slice(i, e)); i = e; continue;
        }
        if (ch === '`' && !json) { template(); continue; }
        if ((m = /^(?:0x[\da-f]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?n?)/i.exec(s.slice(i, i + 40)))) { out += span('n', m[0]); i += m[0].length; continue; }
        if ((m = /^[A-Za-z_$][\w$]*/.exec(s.slice(i, i + 200)))) {
          var w = m[0], next = after(s, i + w.length), prev = before(s, i);
          if (json) out += /^(true|false|null)$/.test(w) ? span('k', w) : esc(w);
          else if (JS_KEYWORDS[w] && prev !== '.') out += span('k', w);
          else if (next === '(') out += span('f', w);
          else if (next === ':' && /^$|[{,]/.test(prev)) out += span('p', w);
          else out += esc(w);
          i += w.length; continue;
        }
        out += esc(ch); i++;
      }
    }
    function template() {
      var text = '`'; i++;
      while (i < n && s[i] !== '`') {
        if (s[i] === '\\') { text += s.slice(i, i + 2); i += 2; continue; }
        if (s[i] === '$' && s[i + 1] === '{') {
          out += span('s', text); text = '';
          out += span('i', '${'); i += 2;
          code(true);
          if (i < n) { out += span('i', '}'); i++; }
          continue;
        }
        text += s[i]; i++;
      }
      if (i < n) { text += '`'; i++; }
      out += span('s', text);
    }
    code(false);
    return out;
  }

  function bash(s) {
    var out = '', i = 0, n = s.length, command = true, assign = false, m;
    while (i < n) {
      var ch = s[i], e;
      if (ch === '\n') { command = s[i - 1] !== '\\'; assign = false; out += ch; i++; continue; }
      if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) { e = s.indexOf('\n', i); if (e < 0) e = n; out += span('c', s.slice(i, e)); i = e; continue; }
      if (ch === "'" || ch === '"') { e = quoted(s, i); out += span('s', s.slice(i, e)); i = e; if (!assign) command = false; continue; }
      if ((m = /^\$(?:\{[^}\n]*\}|[A-Za-z_]\w*|[0-9@*#?$!])/.exec(s.slice(i, i + 80)))) { out += span('v', m[0]); i += m[0].length; if (!assign) command = false; continue; }
      if (/[ \t]/.test(ch)) { assign = false; out += ch; i++; continue; }
      if (ch === '&' || ch === '|' || ch === ';' || ch === '(') { out += esc(ch); i++; command = true; continue; }
      if ((m = /^[^\s'"$&|;()]+/.exec(s.slice(i, i + 300)))) {
        var w = m[0];
        if (assign) { out += esc(w); i += w.length; continue; }
        if (command && /^[A-Za-z_]\w*=/.test(w)) { var eq = w.indexOf('='); out += span('v', w.slice(0, eq)) + '='; i += eq + 1; assign = true; continue; }
        if (command) { out += span('f', w); command = false; }
        else if (/^--?[A-Za-z]/.test(w) && /\s/.test(s[i - 1] || ' ')) out += span('o', w);
        else out += esc(w);
        i += w.length; continue;
      }
      out += esc(ch); i++;
    }
    return out;
  }

  function css(s) {
    var out = '', i = 0, n = s.length, m;
    while (i < n) {
      var ch = s[i], e, rest = s.slice(i, i + 200);
      if (ch === '/' && s[i + 1] === '*') { e = s.indexOf('*/', i + 2); e = e < 0 ? n : e + 2; out += span('c', s.slice(i, e)); i = e; continue; }
      if (ch === "'" || ch === '"') { e = quoted(s, i); out += span('s', s.slice(i, e)); i = e; continue; }
      if (ch === '{' || ch === '}' || /\s/.test(ch)) { out += ch; i++; continue; }
      if ((m = /^@[\w-]+/.exec(rest))) { out += span('k', m[0]); i += m[0].length; continue; }
      // a selector: at the start of a rule, when a { comes before the next ; or }
      if (/^$|[{;}]/.test(before(s, i))) {
        e = i; while (e < n && !/[;{}]/.test(s[e])) e++;
        if (s[e] === '{') { var sel = s.slice(i, e).replace(/\s+$/, ''); out += span('t', sel); i += sel.length; continue; }
      }
      if ((m = /^--[\w-]+/.exec(rest))) { out += span('v', m[0]); i += m[0].length; continue; }
      if ((m = /^[\w-]+(?=\s*:)/.exec(rest)) && /^$|[{;]/.test(before(s, i))) { out += span('p', m[0]); i += m[0].length; continue; }
      if ((m = /^#[\da-f]{3,8}\b/i.exec(rest))) { out += span('n', m[0]); i += m[0].length; continue; }
      if ((m = /^-?(?:\d+\.?\d*|\.\d+)(?:%|[a-z]+)?/i.exec(rest)) && !/[\w-]/.test(s[i - 1] || '')) { out += span('n', m[0]); i += m[0].length; continue; }
      if ((m = /^[\w-]+(?=\()/.exec(rest))) { out += span('f', m[0]); i += m[0].length; continue; }
      if ((m = /^[\w-]+/.exec(rest))) { out += esc(m[0]); i += m[0].length; continue; }
      out += esc(ch); i++;
    }
    return out;
  }

  function html(s) {
    var out = '', i = 0, n = s.length, m;
    while (i < n) {
      var e;
      if (s.startsWith('<!--', i)) { e = s.indexOf('-->', i); e = e < 0 ? n : e + 3; out += span('c', s.slice(i, e)); i = e; continue; }
      if ((m = /^<\/?[A-Za-z][\w:-]*/.exec(s.slice(i, i + 100)))) {
        out += span('t', m[0]); i += m[0].length;
        while (i < n && s[i] !== '>') {
          var a;
          if (s[i] === '"' || s[i] === "'") { e = s.indexOf(s[i], i + 1); e = e < 0 ? n : e + 1; out += span('s', s.slice(i, e)); i = e; }
          else if ((a = /^[^\s=>"'/]+/.exec(s.slice(i, i + 100)))) { out += span('a', a[0]); i += a[0].length; }
          else { out += esc(s[i]); i++; }
        }
        if (i < n) { out += span('t', '>'); i++; }
        continue;
      }
      out += esc(s[i]); i++;
    }
    return out;
  }

  var LANGS = {
    js: js, javascript: js, mjs: js, cjs: js, ts: js, typescript: js, node: js,
    json: function (s) { return js(s, true); },
    bash: bash, sh: bash, shell: bash, console: bash, zsh: bash,
    css: css, html: html, xml: html, svg: html,
  };

  function highlight(lang, code) {
    var f = LANGS[String(lang || '').toLowerCase()];
    var s = String(code == null ? '' : code);
    if (!f) return esc(s);
    try { return f(s); } catch (e) { return esc(s); }
  }

  return { highlight: highlight, languages: Object.keys(LANGS), esc: esc };
});
