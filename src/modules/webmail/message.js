'use strict';
// Messages for webmail: list rows from headers, a parsed-message cache, the readable body as a locked-down page,
// and writing messages (MIME) for sending and drafts.
const security = require('../../core/security');

const esc = security.esc;
const addrs = (a) => [].concat(a || []).flatMap((x) => (x && x.value) || []).map((x) => ({ name: x.name || '', address: x.address || '' })).filter((x) => x.address || x.name);

// ---------- one row in the list ----------
async function summary(m) {
  const { simpleParser } = require('mailparser');
  const p = await simpleParser(m.headers || Buffer.from(''), { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
  const ct = p.headers.get('content-type');
  const type = String((ct && ct.value) || '');
  const flags = m.flags || new Set();
  return {
    uid: m.uid, seen: flags.has('\\Seen'), flagged: flags.has('\\Flagged'), answered: flags.has('\\Answered'), draft: flags.has('\\Draft'),
    from: addrs(p.from)[0] || null, to: addrs(p.to), subject: p.subject || '', date: (p.date || m.internalDate || new Date()).toISOString(),
    size: m.size || 0, attachments: /^multipart\/(mixed|report)/i.test(type),
  };
}

// ---------- parsed messages: a small cache (the reader asks for the body and attachments right after the message) ----------
const cache = new Map(); // key -> { at, p }
const CACHE_MAX = 30, CACHE_MS = 10 * 60 * 1000;
function cached(key) { const c = cache.get(key); if (c && Date.now() - c.at < CACHE_MS) return c.p; cache.delete(key); return null; }
function remember(key, p) {
  cache.set(key, { at: Date.now(), p });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}
function forget(prefix) { for (const k of [...cache.keys()]) if (k.startsWith(prefix)) cache.delete(k); }
async function parse(source) {
  const { simpleParser } = require('mailparser');
  return simpleParser(source, { skipImageLinks: true, maxHtmlLengthToParse: 5 * 1024 * 1024 });
}

// ---------- the readable body ----------
// The message HTML is shown in a sandboxed frame (no scripts, no forms, no same origin) with a strict CSP: remote
// images only when asked. It is also cleaned here, as a second guard.
function cleanForDisplay(html) {
  let h = String(html || '');
  const styles = [];
  h = h.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, css) => { styles.push(css.replace(/<\/?[a-z][^>]*>/gi, '').replace(/@import[^;]+;?/gi, '').replace(/expression\s*\(/gi, '(')); return ''; });
  h = h.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|iframe|frame|frameset|object|embed|applet|noscript|template|title|svg|math)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(script|iframe|frame|frameset|object|embed|applet|base|meta|link|form|input|button|select|textarea|html|head|body|!doctype)\b[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(href|src|action|formaction|background|poster|xlink:href)\s*=\s*("|')?\s*(javascript|vbscript|data:text\/html)[^"'\s>]*\2?/gi, ' $1="#"');
  return { html: h, css: styles.join('\n') };
}
const linkify = (t) => esc(t).replace(/\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g, (u) => `<a href="${u}">${u}</a>`);

function bodyPage(p, { images = false } = {}) {
  let html, css = '';
  if (p.html) ({ html, css } = cleanForDisplay(p.html));
  else html = `<div class="plain">${linkify(p.text || '').replace(/\n/g, '<br>')}</div>`;
  // inline images of the message itself (cid:) as data addresses
  for (const a of p.attachments || []) {
    if (a.cid && a.content && /^image\/(png|jpe?g|gif|webp)$/i.test(a.contentType || '') && a.content.length < 3 * 1024 * 1024)
      html = html.split('cid:' + a.cid).join(`data:${a.contentType};base64,${a.content.toString('base64')}`);
  }
  const remote = /<img\b[^>]+\bsrc\s*=\s*["']?\s*(https?:)?\/\//i.test(html) || /url\(\s*["']?\s*(https?:)?\/\//i.test(html + css) || /\bbackground\s*=\s*["']?https?:/i.test(html);
  return {
    remote,
    html: `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><meta name="referrer" content="no-referrer">` +
      `<style>html,body{margin:0}body{padding:18px 20px;font:15px/1.55 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#1F2328;background:#fff;overflow-wrap:anywhere}` +
      `img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}.plain{white-space:normal}blockquote{margin:0 0 0 .4em;padding-left:.8em;border-left:3px solid #E1E4E8;color:#5B616A}a{color:#C70500}</style>` +
      (css ? `<style>${css}</style>` : '') + `</head><body>${html}</body></html>`,
  };
}
const bodyCsp = (images) => `default-src 'none'; img-src data:${images ? ' https: http:' : ''}; style-src 'unsafe-inline'; font-src data:${images ? ' https:' : ''}; ` +
  `sandbox allow-popups allow-popups-to-escape-sandbox; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`;

// the message as JSON for the reader (no HTML: that is the body page)
function view(p, { uid, folder, flags }) {
  const atts = (p.attachments || []).map((a, i) => ({ index: i, filename: a.filename || `attachment-${i + 1}`, size: a.size || (a.content ? a.content.length : 0), type: a.contentType || 'application/octet-stream', inline: !!(a.cid && a.related) }));
  return {
    uid, folder, subject: p.subject || '', date: (p.date || new Date()).toISOString(),
    from: addrs(p.from)[0] || null, to: addrs(p.to), cc: addrs(p.cc), bcc: addrs(p.bcc), reply_to: addrs(p.replyTo),
    message_id: p.messageId || '', references: [].concat(p.references || []),
    seen: flags.has('\\Seen'), flagged: flags.has('\\Flagged'), answered: flags.has('\\Answered'), draft: flags.has('\\Draft'),
    text: String(p.text || '').slice(0, 300000), has_html: !!p.html,
    attachments: atts.filter((a) => !a.inline),
  };
}

// the message as rich text the compose editor accepts (for drafts and quoting)
function editable(p) {
  if (p.html) {
    // the editor keeps simple formatting: table rows and blocks become lines, cells are spaced apart
    const h = cleanForDisplay(p.html).html
      .replace(/<(td|th)\b[^>]*>/gi, ' ').replace(/<\/(td|th)>/gi, ' &nbsp; ')
      .replace(/<\/(tr|div|table|section|article|header|footer)>/gi, '<br>').replace(/<(div|tr|table|tbody|thead|section|article|header|footer|center)\b[^>]*>/gi, '')
      .replace(/<h1\b[^>]*>/gi, '<h2>').replace(/<\/h1>/gi, '</h2>').replace(/<h[56]\b[^>]*>/gi, '<h4>').replace(/<\/h[56]>/gi, '</h4>')
      // pictures stay, those that came with the message as data: images; remote ones (tracking pixels) go
      .replace(/<img\b[^>]*\bsrc=["']?(?:https?:)[^>]*>/gi, (m) => { const alt = /\balt="([^"]+)"/i.exec(m); return alt ? `[${alt[1]}]` : ''; });
    return sanitizeMail(withPictures(h, p)).replace(/(<br>\s*){3,}/g, '<br><br>');
  }
  return esc(p.text || '').split(/\n{2,}/).map((x) => `<p>${x.replace(/\n/g, '<br>')}</p>`).join('');
}

// ---------- writing ----------
// What the editor sends, made safe for an email: simple formatting, links, tables, and pictures (pasted or dropped in:
// data: images, https: images and cid: images of a message being forwarded or a draft). Everything else goes.
const MAIL_TAGS = { p: [], br: [], div: [], hr: [], strong: [], b: [], em: [], i: [], u: [], s: [], h2: [], h3: [], h4: [], ul: [], ol: [], li: [], blockquote: [], a: ['href', 'target'], span: [], code: [],
  table: [], thead: [], tbody: [], tr: [], th: [], td: [], img: ['src', 'alt', 'width', 'height'] };
const IMG_SRC = /^(data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+|https:\/\/\S+|cid:[^\s"'<>]+)$/i;
function sanitizeMail(html) {
  return String(html || '')
    .replace(/<(script|style|iframe|object|embed|template|svg|math)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?([a-z0-9]+)([^>]*)>/gi, (m, tag, attrs) => {
      tag = tag.toLowerCase();
      if (!MAIL_TAGS[tag]) return '';
      if (m.startsWith('</')) return tag === 'img' || tag === 'br' || tag === 'hr' ? '' : `</${tag}>`;
      const keep = [];
      attrs.replace(/([a-z-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi, (_, n, __, a, b, c) => {
        n = n.toLowerCase(); const v = String(a ?? b ?? c ?? '').trim();
        if (!MAIL_TAGS[tag].includes(n)) return;
        if (n === 'href' && !/^(https?:|mailto:|tel:|#)/i.test(v)) return;
        if (n === 'target' && v !== '_blank') return;
        if (n === 'src' && !IMG_SRC.test(v)) return;
        if ((n === 'width' || n === 'height') && !/^\d{1,4}$/.test(v)) return;
        keep.push(`${n}="${esc(n === 'src' ? v.replace(/\s+/g, '') : v)}"`);
      });
      if (tag === 'img' && !keep.some((k) => k.startsWith('src='))) return '';
      if (tag === 'a' && keep.some((k) => k.startsWith('target'))) keep.push('rel="noopener"');
      return `<${tag}${keep.length ? ' ' + keep.join(' ') : ''}>`;
    });
}
// pictures in the text go along as inline attachments (cid:): mail programs block data: images
function inlineImages(html) {
  const attachments = [], seen = new Map();
  const out = String(html || '').replace(/(<img\b[^>]*\bsrc=")data:image\/(png|jpe?g|gif|webp);base64,([a-z0-9+/=]+)(")/gi, (m, pre, type, b64, post) => {
    let cid = seen.get(b64);
    if (!cid) {
      const ext = type.toLowerCase() === 'jpeg' ? 'jpg' : type.toLowerCase();
      cid = `img${attachments.length + 1}.${require('crypto').randomBytes(6).toString('hex')}@hemweb`;
      seen.set(b64, cid);
      attachments.push({ filename: `image-${attachments.length + 1}.${ext}`, content: Buffer.from(b64, 'base64'), contentType: `image/${ext === 'jpg' ? 'jpeg' : ext}`, cid, contentDisposition: 'inline' });
    }
    return `${pre}cid:${cid}${post}`;
  });
  return { html: out, attachments };
}
// the pictures of a message (cid:) back into its text as data: images, to edit it again (a draft, a forward)
function withPictures(html, p) {
  const byCid = new Map((p.attachments || []).filter((a) => a.cid && /^image\//i.test(a.contentType || '') && a.content && a.content.length < 8 * 1024 * 1024).map((a) => [String(a.cid).replace(/^<|>$/g, ''), a]));
  return String(html || '').replace(/(<img\b[^>]*\bsrc=["']?)cid:([^"'\s>]+)/gi, (m, pre, cid) => { const a = byCid.get(cid); return a ? `${pre}data:${a.contentType.toLowerCase()};base64,${a.content.toString('base64')}` : m; });
}

const ADDRESS = /^[^\s@<>,;"]{1,64}@[^\s@<>,;"]{1,255}\.[^\s@<>,;"]{2,}$/;
const emailOk = (e) => ADDRESS.test(String(e || '').trim());
// "Name <a@b.nl>, c@d.nl; ..." -> [{ name, address }]
function parseList(v) {
  const out = [];
  for (const part of String(v || '').split(/[,;\n]+(?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
    const x = part.trim(); if (!x) continue;
    const m = /^(.*)<([^>]+)>$/.exec(x);
    out.push(m ? { name: m[1].trim().replace(/^"|"$/g, '').slice(0, 120), address: m[2].trim() } : { name: '', address: x });
  }
  return out;
}
function toText(html) {
  try { return require('html-to-text').convert(html, { wordwrap: 78, selectors: [{ selector: 'a', options: { hideLinkHrefIfSameAsText: true } }, { selector: 'img', format: 'skip' }] }); }
  catch { return String(html).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d|blockquote)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim(); }
}
// keepBcc: for the copies in Sent and Drafts (the message that is sent never carries Bcc)
async function build(msg, { keepBcc = false } = {}) {
  const MailComposer = require('nodemailer/lib/mail-composer');
  const node = new MailComposer(msg).compile();
  node.keepBcc = keepBcc;
  return node.build();
}

module.exports = { summary, parse, cached, remember, forget, bodyPage, bodyCsp, view, editable, cleanForDisplay, parseList, emailOk, toText, build, addrs, sanitizeMail, inlineImages, withPictures };
