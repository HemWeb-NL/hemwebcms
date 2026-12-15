'use strict';
/*
 * The search index (10 Dec 2026): an inverted index in memory, no packages.
 *
 *   const idx = createIndex();
 *   idx.add({ key, url, title, text, kind, lang, description?, keywords?, image?, boost?, meta?, external? });
 *   idx.remove(key);
 *   idx.query('walet kor', { lang: 'en', kinds: ['page'], limit: 8, offset: 0, synonyms }) →
 *     { total, items: [{ doc, score }], counts: { kind: n }, terms: [...matched words] }
 *
 * Words are lowercased and folded (é → e, ß → ss), split on anything that is not a letter or a digit ("e-book" is also
 * "ebook"). Fields count differently: the title 10, the keywords (headings, tags, categories) 5, the description 3, the
 * text 1, times how rare the word is. Every word of the query must match (little words like "the" or "de" only when
 * they are all there is): exactly, as the start of a longer word (type-ahead: "wal" finds "wallet"), or, for a word
 * of 5 letters or more that matches nothing, with one typo (two from 8 letters).
 */

const FOLD = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ı: 'i', ŀ: 'l' };
const fold = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[ßæœøđðłþıŀ]/g, (c) => FOLD[c]);
const WORD = /[\p{L}\p{N}]+(?:['’\-.][\p{L}\p{N}]+)*/gu;
const PART = /[\p{L}\p{N}]+/gu;
const MAX_TERM = 40;

/** The words of a text, folded; a word with a hyphen also as one word ("e-book" → e, book, ebook). */
function tokenize(text, out = []) {
  const f = fold(text);
  WORD.lastIndex = 0;
  let m;
  while ((m = WORD.exec(f))) {
    const w = m[0];
    const parts = w.match(PART);
    for (const p of parts) if (p.length <= MAX_TERM) out.push(p);
    if (parts.length > 1 && /-/.test(w)) { const joined = parts.join(''); if (joined.length <= MAX_TERM) out.push(joined); }
  }
  return out;
}

/** The address of a result for a query: the one of its alts whose words are all in the query (the most words), else
 *  its own. → { url, image } */
function alt(doc, tokens) {
  const own = { url: doc.url, image: doc.image || '' };
  if (!doc.alts || !doc.alts.length || !tokens || !tokens.length) return own;
  const q = new Set(tokens);
  let best = null;
  for (const a of doc.alts) if (a.words.every((w) => q.has(w)) && (!best || a.words.length > best.words.length)) best = a;
  return best ? { url: best.url, image: best.image || own.image } : own;
}

/** The words of a query, folded, each once, at most 8. */
function queryTokens(q) {
  const out = [];
  for (const t of fold(String(q || '').slice(0, 200)).match(PART) || []) if (t.length <= MAX_TERM && !out.includes(t)) out.push(t);
  return out.slice(0, 8);
}

// little words: they only count when they are all you typed
const STOP = new Set(('a an and are as at be by for from how in is it of on or the to what with ' +
  'de het een en of in op aan te van voor met bij je ik mijn wat hoe is er om dat die naar ook als uit ' +
  'der die das und ein eine ist im mit zu von den dem für auf wie ' +
  'le la les un une des du et est en au aux pour par sur que qui dans ' +
  'el los las y del por con para es una').split(' '));

/** Damerau-Levenshtein (optimal string alignment) with a ceiling: max + 1 as soon as it is above max. */
function distance(a, b, max) {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  let prev2 = null, prev = new Array(lb + 1), cur = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= lb; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    const t = prev2 || new Array(lb + 1);
    prev2 = prev; prev = cur; cur = t;
  }
  return prev[lb];
}

const W = { title: 10, keywords: 5, description: 3, text: 1 };

function createIndex() {
  const docs = [];            // slot → doc (null when free)
  const free = [];
  const byKey = new Map();    // key → slot
  const post = new Map();     // term → Map(slot → weight)
  let vocab = null;           // the terms, sorted (for prefixes), rebuilt when needed
  let buckets = null;         // length → terms (for typos)
  let live = 0;

  function invalidate() { vocab = null; buckets = null; }

  function add(input) {
    if (!input || !input.key || !input.url || !input.title) return false;
    if (byKey.has(input.key)) remove(input.key);
    const doc = {
      key: String(input.key), url: String(input.url), title: String(input.title).slice(0, 300), kind: String(input.kind || 'page'),
      lang: String(input.lang || ''), description: String(input.description || '').slice(0, 600), text: String(input.text || '').slice(0, 200000),
      keywords: String(input.keywords || '').slice(0, 2000), image: String(input.image || ''), meta: String(input.meta || '').slice(0, 120),
      boost: Number.isFinite(+input.boost) && +input.boost > 0 ? Math.min(+input.boost, 10) : 1, external: Boolean(input.external),
      source: String(input.source || ''), titleFold: '', terms: null,
      // other addresses of the same result, each for its own words (a product's colours: "black" → ?colour=Black; its
      // models, 15 Dec 2026: "iphone 13" → ?model=iPhone%2013, so up to 200),
      // chosen when the query has all of an address's words (alt()); not searched themselves
      alts: Array.isArray(input.alts) ? input.alts.filter((a) => a && a.url && a.words).slice(0, 200).map((a) => ({ words: tokenize(a.words), url: String(a.url), image: String(a.image || '') })).filter((a) => a.words.length) : null,
    };
    doc.titleFold = fold(doc.title).replace(/\s+/g, ' ').trim();
    doc.titleTerms = new Set(tokenize(doc.title));
    const slot = free.length ? free.pop() : docs.length;
    docs[slot] = doc;
    byKey.set(doc.key, slot);
    // a word counts with its best field, and a little for the others (a name in the title, the keywords and the text
    // is not three times as good)
    const best = new Map(), rest = new Map();
    for (const [field, w] of Object.entries(W)) {
      const seen = new Map();
      for (const t of tokenize(doc[field])) seen.set(t, (seen.get(t) || 0) + 1);
      for (const [t, n] of seen) {
        const v = field === 'text' ? w * (1 + Math.min(2, (n - 1) * 0.25)) : w;
        const b = best.get(t) || 0;
        if (v > b) { best.set(t, v); rest.set(t, (rest.get(t) || 0) + b); } else rest.set(t, (rest.get(t) || 0) + v);
      }
    }
    const weights = new Map();
    for (const [t, b] of best) weights.set(t, b + 0.2 * (rest.get(t) || 0));
    for (const [t, w] of weights) {
      let p = post.get(t);
      if (!p) { p = new Map(); post.set(t, p); if (vocab) invalidate(); }
      p.set(slot, w);
    }
    doc.terms = [...weights.keys()];
    // every word of the text is in the index; for the snippet the first part is kept
    if (doc.text.length > 12000) doc.text = doc.text.slice(0, 12000);
    live++;
    return true;
  }

  function remove(key) {
    const slot = byKey.get(key);
    if (slot === undefined) return false;
    const doc = docs[slot];
    for (const t of doc.terms || []) {
      const p = post.get(t);
      if (!p) continue;
      p.delete(slot);
      if (!p.size) { post.delete(t); invalidate(); }
    }
    docs[slot] = null;
    free.push(slot);
    byKey.delete(key);
    live--;
    return true;
  }

  function clear() { docs.length = 0; free.length = 0; byKey.clear(); post.clear(); invalidate(); live = 0; }

  function ensureVocab() {
    if (vocab) return;
    vocab = [...post.keys()].sort();
    buckets = new Map();
    for (const t of vocab) { let b = buckets.get(t.length); if (!b) buckets.set(t.length, (b = [])); b.push(t); }
  }

  /** Terms that start with prefix (not the prefix itself), the most used first, at most cap. */
  function prefixed(prefix, cap) {
    ensureVocab();
    let lo = 0, hi = vocab.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (vocab[mid] < prefix) lo = mid + 1; else hi = mid; }
    const found = [];
    for (let i = lo; i < vocab.length && vocab[i].startsWith(prefix); i++) if (vocab[i] !== prefix) found.push(vocab[i]);
    if (found.length > cap) found.sort((a, b) => post.get(b).size - post.get(a).size || a.length - b.length);
    return found.slice(0, cap);
  }

  /** Terms one typo away (two from 8 letters). */
  function near(tok) {
    ensureVocab();
    const max = tok.length >= 8 ? 2 : 1;
    const out = [];
    for (let len = tok.length - max; len <= tok.length + max; len++) {
      for (const t of buckets.get(len) || []) {
        // most typos keep the first or the second letter (or swap the two)
        if (t[0] !== tok[0] && t[1] !== tok[1] && !(t[0] === tok[1] && t[1] === tok[0])) continue;
        const d = distance(tok, t, max);
        if (d <= max) out.push([t, d]);
      }
    }
    // the start of a longer word with a typo in it ("walet" → "wallets"): the longer words with the same first letter
    let lo = 0, hi = vocab.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (vocab[mid] < tok[0]) lo = mid + 1; else hi = mid; }
    const L = tok.length;
    for (let i = lo; i < vocab.length && vocab[i][0] === tok[0]; i++) {
      const t = vocab[i];
      if (t.length <= L + max) continue;
      const d = Math.min(distance(tok, t.slice(0, L), max), distance(tok, t.slice(0, L + 1), max), distance(tok, t.slice(0, L - 1), max));
      if (d <= max) out.push([t, d + 0.5]);
    }
    return out.sort((a, b) => a[1] - b[1] || post.get(b[0]).size - post.get(a[0]).size).slice(0, 16);
  }

  const idf = (p) => Math.log(1 + (live + 1) / (p.size + 0.5));

  /**
   * query(q, { lang, kinds, exclude, limit, offset, synonyms: Map(term → [terms]) })
   * lang: only documents of that language and those without one; kinds: only those kinds (counts are for every kind).
   */
  function query(q, opts = {}) {
    const toks = queryTokens(q);
    const empty = { total: 0, items: [], counts: {}, terms: [], tokens: toks };
    if (!toks.length) return empty;
    const syn = opts.synonyms || null;
    const content = toks.filter((t) => !STOP.has(t));
    const required = content.length ? content : toks;
    const lang = opts.lang || '';
    const kinds = opts.kinds && opts.kinds.length ? new Set(opts.kinds) : null;
    const exclude = opts.exclude && opts.exclude.length ? new Set(opts.exclude) : null;
    const matched = new Set();
    let acc = null;          // slot → score, for the documents that match every required word so far
    const optional = [];

    const perToken = (tok, isLast) => {
      const scores = new Map();
      // a longer word that starts with what was typed is never worth more for being rarer than the word itself ("4" → "46")
      const own = post.get(tok);
      const cap = own ? idf(own) : Infinity;
      const take = (term, quality, capped) => {
        const p = post.get(term);
        if (!p) return false;
        const f = (capped != null ? Math.min(idf(p), capped) : idf(p)) * quality;
        for (const [slot, w] of p) { const s = w * f; if (!(scores.get(slot) >= s)) scores.set(slot, s); }
        // the words to mark that do not start with what was typed: a typo's word, a synonym
        if (capped == null) matched.add(term);
        return true;
      };
      let hit = take(tok, 1);
      for (const alt of (syn && syn.get(tok)) || []) if (alt !== tok) {
        // a synonym of several words counts with its first, rare enough word
        const words = queryTokens(alt);
        if (words.length) hit = take(words.reduce((a, b) => (b.length > a.length ? b : a)), 0.9) || hit;
      }
      if (tok.length >= 2 || isLast) {
        // the words that start with it count as one word: as rare as the most used of them (so "ch" finds "Chang"
        // in a title before "chi" in another because the title matters, not because "chi" is rarer)
        const more = prefixed(tok, isLast ? 50 : 30);
        let group = cap;
        for (const t of more) group = Math.min(group, idf(post.get(t)));
        // the last word is still being typed: its completions count nearly as much as the word itself
        for (const t of more) { take(t, isLast ? 0.75 + 0.2 * (tok.length / t.length) : 0.5 + 0.35 * (tok.length / t.length), group); hit = true; }
      }
      if (!hit && tok.length >= 5 && !/^\d+$/.test(tok)) for (const [t, d] of near(tok)) take(t, d <= 1 ? 0.55 : d <= 1.5 ? 0.45 : 0.35);
      return scores;
    };

    for (let i = 0; i < toks.length; i++) {
      const tok = toks[i];
      const isLast = i === toks.length - 1;
      const scores = perToken(tok, isLast);
      if (!required.includes(tok)) { optional.push(scores); continue; }
      if (!scores.size) return empty;
      if (!acc) { acc = scores; continue; }
      const next = new Map();
      const [small, big] = acc.size <= scores.size ? [acc, scores] : [scores, acc];
      for (const [slot, s] of small) { const o = big.get(slot); if (o !== undefined) next.set(slot, s + o); }
      acc = next;
      if (!acc.size) return empty;
    }
    for (const o of optional) for (const [slot, s] of o) if (acc.has(slot)) acc.set(slot, acc.get(slot) + s * 0.3);

    const qf = toks.join(' ');
    const counts = {};
    const out = [];
    for (const [slot, s] of acc) {
      const doc = docs[slot];
      if (!doc) continue;
      if (lang && doc.lang && doc.lang !== lang) continue;
      if (exclude && exclude.has(doc.kind)) continue;
      counts[doc.kind] = (counts[doc.kind] || 0) + 1;
      if (kinds && !kinds.has(doc.kind)) continue;
      let score = s * doc.boost;
      const tf = doc.titleFold;
      if (tf === qf) score *= 1.8;
      else if (tf.startsWith(qf)) score *= 1.35;
      else if (toks.length > 1 && tf.includes(qf)) score *= 1.2;
      if (required.every((t) => doc.titleTerms.has(t))) score *= 1.25;   // every word whole in the title
      // how much of the title the query covers: "john ch" is more "John Chang" than a long title that mentions him
      if (doc.titleTerms.size) {
        let covered = 0;
        for (const t of doc.titleTerms) if (toks.some((q) => t.startsWith(q))) covered++;
        score *= 1 + 0.5 * (covered / doc.titleTerms.size);
      }
      out.push({ doc, score });
    }
    out.sort((a, b) => b.score - a.score || a.doc.title.length - b.doc.title.length || (a.doc.title < b.doc.title ? -1 : 1));
    const offset = Math.max(0, opts.offset | 0), limit = Math.max(1, Math.min(200, opts.limit || 10));
    return { total: out.length, items: out.slice(offset, offset + limit), counts, terms: [...matched], tokens: toks };
  }

  function stats() {
    return { docs: live, terms: post.size };
  }
  const get = (key) => { const s = byKey.get(key); return s === undefined ? null : docs[s]; };
  const keys = () => [...byKey.keys()];

  return { add, remove, clear, query, stats, get, keys, warm: ensureVocab };
}

// ---------------------------------------------------------------- marking the matches

/**
 * Where the query's words are in a text: [[start, end], …] (a word that starts with a word of the query, or is one of
 * the matched words: a typo or a synonym), for <mark>.
 */
function marks(text, tokens, terms) {
  const s = String(text || '');
  if (!s) return [];
  const stems = (tokens || []).filter((t) => t.length >= 1);
  const exact = new Set(terms || []);
  const out = [];
  PART.lastIndex = 0;
  let m;
  while ((m = PART.exec(s))) {
    const w = m[0], fw = fold(w);
    let len = 0;
    for (const t of stems) if (fw.startsWith(t) && t.length > len) len = t.length;
    if (!len && exact.has(fw)) len = fw.length;   // a typo or a synonym: the whole word
    if (!len) continue;
    // the whole word when folding changed its length (ß → ss), else the part typed
    const end = fw.length === w.length ? m.index + len : m.index + w.length;
    out.push([m.index, end]);
    if (out.length > 40) break;
  }
  return out;
}

/** A piece of the text around the first match (about n characters), with its marks: { text, marks }. */
function snippet(doc, tokens, terms, n = 170) {
  const sources = [doc.description, doc.text].filter(Boolean);
  // in the running text a single letter being typed marks nothing (every "h…" word would be marked)
  const long = (tokens || []).filter((t) => t.length > 1);
  for (const src of sources) {
    const m = marks(src, long, terms);
    if (!m.length) continue;
    if (src.length <= n) return { text: src, marks: m };
    let from = Math.max(0, m[0][0] - 50);
    if (from > 0) { const sp = src.indexOf(' ', from); if (sp !== -1 && sp < m[0][0]) from = sp + 1; }
    let to = Math.min(src.length, from + n);
    if (to < src.length) { const sp = src.lastIndexOf(' ', to); if (sp > m[0][1]) to = sp; }
    const pre = from > 0 ? '…' : '', post = to < src.length ? '…' : '';
    const text = pre + src.slice(from, to).trim();
    const shift = pre.length - from - (src.slice(from, to).length - src.slice(from, to).trimStart().length);
    return { text: text + post, marks: m.filter(([a, b]) => a >= from && b <= to).map(([a, b]) => [a + shift, b + shift]) };
  }
  const first = doc.description || doc.text || '';
  const cut = first.length > n ? first.slice(0, first.lastIndexOf(' ', n) > 40 ? first.lastIndexOf(' ', n) : n) + '…' : first;
  return { text: cut, marks: [] };
}

module.exports = { createIndex, tokenize, queryTokens, fold, distance, marks, snippet, alt, STOP };
