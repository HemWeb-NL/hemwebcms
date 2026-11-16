'use strict';
// SVG sanitiser for logos and icons (AI-made or uploaded). Rebuilds the file from an allowlist of
// drawing elements and attributes: no scripts, event handlers, foreignObject, external references,
// entities or style sheets, so the file is safe to serve from /uploads and to show in <img>.
const ELEMENTS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'textPath',
  'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'pattern', 'symbol', 'use', 'title', 'desc', 'filter',
  'feGaussianBlur', 'feOffset', 'feBlend', 'feColorMatrix', 'feComposite', 'feFlood', 'feMerge', 'feMergeNode', 'feDropShadow']);
const ATTRS = new Set(['id', 'class', 'viewBox', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'd', 'points',
  'fill', 'fill-opacity', 'fill-rule', 'clip-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray',
  'stroke-dashoffset', 'stroke-opacity', 'opacity', 'transform', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'offset', 'stop-color', 'stop-opacity',
  'clip-path', 'mask', 'clipPathUnits', 'maskUnits', 'maskContentUnits', 'patternUnits', 'patternContentUnits', 'patternTransform', 'preserveAspectRatio',
  'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'word-spacing', 'text-anchor', 'dominant-baseline', 'alignment-baseline',
  'baseline-shift', 'text-decoration', 'dx', 'dy', 'rotate', 'textLength', 'lengthAdjust', 'startOffset', 'href', 'xlink:href', 'filter', 'in', 'in2',
  'stdDeviation', 'result', 'mode', 'type', 'values', 'operator', 'k1', 'k2', 'k3', 'k4', 'flood-color', 'flood-opacity', 'filterUnits', 'primitiveUnits',
  'xmlns', 'xmlns:xlink', 'version', 'role', 'aria-label', 'aria-hidden', 'focusable', 'shape-rendering', 'vector-effect', 'paint-order', 'display', 'visibility']);
const escAttr = (s) => String(s).replace(/&(?!(?:#\d+|#x[\da-f]+|amp|lt|gt|quot|apos);)/gi, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const escText = (s) => String(s).replace(/&(?!(?:#\d+|#x[\da-f]+|amp|lt|gt|quot|apos);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// references may only point inside the file: url(#id) and href="#id"
function safeValue(name, value) {
  const v = String(value).replace(/[\u0000-\u001f]/g, '').trim();
  if (/javascript:|data:|vbscript:|expression\s*\(|@import/i.test(v)) return null;
  if (name === 'href' || name === 'xlink:href') return /^#[\w-]+$/.test(v) ? v : null;
  if (/url\s*\(\s*(?!#)/i.test(v)) return null;
  return v.slice(0, 20000);
}

/** Returns { svg } with the clean file, or { error } when it isn't a usable SVG. */
function sanitize(input) {
  let src = String(input || '');
  if (src.length > 300000) return { error: 'The SVG is too large (max 300 KB)' };
  src = src.replace(/<\?xml[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  if (/<!DOCTYPE|<!ENTITY|<!\[CDATA\[/i.test(src)) return { error: 'DOCTYPE, entities and CDATA are not allowed in the SVG' };
  const out = [], stack = [];
  let skip = 0, root = false;
  const re = /<\/?([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
  let m, last = 0;
  while ((m = re.exec(src))) {
    if (m.index !== last && src.slice(last, m.index).trim()) return { error: 'The SVG could not be read (broken markup)' };
    last = re.lastIndex;
    if (m[4] !== undefined) { if (!skip && stack.length && /^(text|tspan|textPath|title|desc)$/.test(stack[stack.length - 1])) out.push(escText(m[4].replace(/&(?!(?:#\d+|#x[\da-f]+|amp|lt|gt|quot|apos);)\w+;/gi, ''))); continue; }
    const tag = m[1], closing = m[0][1] === '/', selfClose = m[3] === '/';
    const ok = ELEMENTS.has(tag);
    if (closing) {
      const top = stack.pop();
      if (top === '#skip') { skip--; continue; }
      if (top !== tag) return { error: `The SVG could not be read (</${tag}> does not match <${top}>)` };
      out.push(`</${tag}>`);
      continue;
    }
    if (skip || !ok) { if (!selfClose) { stack.push('#skip'); skip++; } continue; }
    if (!root) { if (tag !== 'svg') return { error: 'The file must start with <svg>' }; root = true; }
    const attrs = [];
    for (const a of m[2].matchAll(/([\w:.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      const name = a[1], value = a[2] ?? a[3] ?? a[4] ?? '';
      if (/^on/i.test(name) || !ATTRS.has(name)) continue;
      if (name === 'xmlns' && value !== 'http://www.w3.org/2000/svg') continue;
      if (name === 'xmlns:xlink' && value !== 'http://www.w3.org/1999/xlink') continue;
      const v = safeValue(name, value);
      if (v !== null) attrs.push(`${name}="${escAttr(v)}"`);
    }
    if (tag === 'svg' && stack.length === 0 && !attrs.some((a) => a.startsWith('xmlns='))) attrs.unshift('xmlns="http://www.w3.org/2000/svg"');
    if (selfClose) { out.push(`<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}/>`); continue; }
    out.push(`<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>`); stack.push(tag);
  }
  if (last !== src.length && src.slice(last).trim()) return { error: 'The SVG could not be read (broken markup)' };
  if (!root) return { error: 'No <svg> element found' };
  if (stack.length) return { error: 'The SVG could not be read (unclosed elements)' };
  const svg = out.join('').trim();
  if (!/^<svg[^>]*\bviewBox=/.test(svg)) return { error: 'Give the <svg> a viewBox, e.g. viewBox="0 0 64 64"' };
  return { svg };
}

const isSvg = (buf) => /^\s*(<\?xml[\s\S]*?\?>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(buf.slice(0, 2000).toString('utf8'));

module.exports = { sanitize, isSvg };
