'use strict';
// Browser JavaScript leaves the CMS minified and obfuscated, as in the dist/ build, for every site: the CMS's own
// admin and site scripts, themes, modules and the site's own files (/assets/js/… of the site repository). Every
// response with a JavaScript content type is caught here, obfuscated once per content (javascript-obfuscator in a
// worker thread, so requests keep flowing), kept in DATA_DIR/cache/js and served from there. At start-up the
// scripts on disk are done in the background, so visitors hardly ever wait.
//   HEMWEB_OBFUSCATE=off   turns it off (it is off under NODE_ENV=test or development unless HEMWEB_OBFUSCATE=on)
// Passed through untouched: third-party bundles (/admin/assets/vendor/, /site-assets/vendor/, /socket.io/), generated data (/admin/i18n.js), files
// that are obfuscated already (the dist/ build), and anything the obfuscator cannot parse (logged once).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Worker } = require('worker_threads');

const VERSION = '1';   // part of the cache key: change it when the options change
const OPTIONS = {
  compact: true, simplify: true, numbersToExpressions: true,
  controlFlowFlattening: true, controlFlowFlatteningThreshold: 0.3,
  deadCodeInjection: false, selfDefending: false, debugProtection: false, disableConsoleOutput: false,
  identifierNamesGenerator: 'hexadecimal', renameGlobals: false, renameProperties: false, transformObjectKeys: false,
  stringArray: true, stringArrayEncoding: ['base64'], stringArrayThreshold: 0.75, stringArrayRotate: true, stringArrayShuffle: true,
  stringArrayWrappersCount: 1, splitStrings: false, unicodeEscapeSequence: false, target: 'browser',
};
const SKIP = /^\/(admin\/assets\/vendor\/|site-assets\/vendor\/|admin\/i18n\.js$|socket\.io\/)/;
const MAX = 1.5 * 1024 * 1024;
// stylesheets are minified on the way out as well (src/core/cssmin.js; the same switch, no extra package needed)
const { minifyCss } = require('./cssmin');

function enabled() {
  const v = String(process.env.HEMWEB_OBFUSCATE || '').toLowerCase();
  if (['0', 'off', 'false', 'no'].includes(v)) return false;
  if (['1', 'on', 'true', 'yes'].includes(v)) return true;
  return !['test', 'development'].includes(String(process.env.NODE_ENV || '').toLowerCase());
}
// the obfuscator's names (_0x1a2b3c) all over: the dist/ build or a file obfuscated before
const isObfuscated = (code) => (code.slice(0, 20000).match(/_0x[0-9a-f]{4,}/g) || []).length > 15;

const WORKER = `
const { parentPort, workerData } = require('worker_threads');
const Obfuscator = require(workerData.obfuscator);
let esbuild = null; try { esbuild = workerData.esbuild && require(workerData.esbuild); } catch {}
parentPort.on('message', async ({ id, code, options }) => {
  try {
    let src = code;
    if (esbuild) { try { src = (await esbuild.transform(code, { minify: true, target: 'es2019', legalComments: 'none' })).code; } catch { src = code; } }
    parentPort.postMessage({ id, out: Obfuscator.obfuscate(src, options).getObfuscatedCode() });
  } catch (e) { parentPort.postMessage({ id, error: String(e && e.message || e).slice(0, 300) }); }
});`;

function createObfuscator({ cacheDir, log = (m) => console.warn(m) } = {}) {
  const on = enabled();
  let obfuscatorPath = null, esbuildPath = null;
  try { obfuscatorPath = require.resolve('javascript-obfuscator'); } catch { /* not installed */ }
  try { esbuildPath = require.resolve('esbuild'); } catch { /* minify skipped */ }
  const active = on && Boolean(obfuscatorPath);
  if (on && !obfuscatorPath) log('[cms] JavaScript is served as is: the "javascript-obfuscator" package is missing (run npm install).');
  if (active) fs.mkdirSync(cacheDir, { recursive: true });

  const memory = new Map(), pending = new Map(), failed = new Set();
  let worker = null, seq = 0;
  const jobs = new Map();
  const getWorker = () => {
    if (worker) return worker;
    worker = new Worker(WORKER, { eval: true, workerData: { obfuscator: obfuscatorPath, esbuild: esbuildPath } });
    worker.unref();
    worker.on('message', ({ id, out, error }) => { const j = jobs.get(id); if (!j) return; jobs.delete(id); error ? j.reject(new Error(error)) : j.resolve(out); });
    worker.on('error', (e) => { for (const j of jobs.values()) j.reject(e); jobs.clear(); worker = null; });
    worker.on('exit', () => { for (const j of jobs.values()) j.reject(new Error('worker stopped')); jobs.clear(); worker = null; });
    return worker;
  };
  const run = (code, options) => new Promise((resolve, reject) => { const id = ++seq; jobs.set(id, { resolve, reject }); getWorker().postMessage({ id, code, options }); });

  // the minified form of a stylesheet (a Buffer), kept per content
  const cssMemory = new Map();
  function minified(buf) {
    if (buf.length > MAX) return buf;
    const hash = crypto.createHash('sha1').update(buf).digest('hex');
    if (!cssMemory.has(hash)) {
      let out = buf;
      try { out = Buffer.from(minifyCss(buf.toString('utf8'))); } catch { /* served as it is */ }
      if (cssMemory.size > 500) cssMemory.clear();
      cssMemory.set(hash, out);
    }
    return cssMemory.get(hash);
  }
  // the obfuscated form of this code (a Buffer); the code itself when it should or cannot be obfuscated
  async function protect(buf) {
    if (!active || buf.length > MAX) return buf;
    const hash = crypto.createHash('sha1').update(VERSION).update(buf).digest('hex');
    if (memory.has(hash)) return memory.get(hash);
    if (failed.has(hash)) return buf;
    if (pending.has(hash)) return pending.get(hash);
    const file = path.join(cacheDir, hash + '.js');
    const p = (async () => {
      try { const b = await fs.promises.readFile(file); memory.set(hash, b); return b; } catch { /* not cached yet */ }
      const code = buf.toString('utf8');
      if (isObfuscated(code)) { memory.set(hash, buf); return buf; }
      try {
        const out = Buffer.from(await run(code, { ...OPTIONS, seed: parseInt(hash.slice(0, 8), 16), identifiersPrefix: 'h' + hash.slice(0, 5) }));
        await fs.promises.writeFile(file, out).catch(() => {});
        memory.set(hash, out);
        return out;
      } catch (e) {
        failed.add(hash);
        log(`[cms] A script could not be obfuscated and is served as is (${e.message})`);
        return buf;
      } finally { pending.delete(hash); }
    })();
    pending.set(hash, p);
    return p;
  }

  // Express middleware: catches JavaScript responses (static files, sendFile, send) and sends them obfuscated
  function middleware() {
    return (req, res, next) => {
      if (!on || req.method !== 'GET' || SKIP.test(req.path)) return next();
      if (/\.(m?js|css)$/i.test(req.path)) delete req.headers.range;   // no partial (original) bytes
      const write = res.write, end = res.end, chunks = [];
      let kind = null;   // 'js' (obfuscated), 'css' (minified) or '' (passed through)
      const decide = () => {
        if (kind === null) {
          const ct = String(res.getHeader('content-type') || '');
          kind = res.headersSent || res.statusCode !== 200 ? '' : active && /javascript/i.test(ct) ? 'js' : /text\/css/i.test(ct) ? 'css' : '';
        }
        return kind;
      };
      res.write = function (chunk, enc, cb) {
        if (!decide()) return write.apply(this, arguments);
        if (chunk != null) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof enc === 'string' ? enc : 'utf8'));
        const done = typeof enc === 'function' ? enc : cb;
        if (done) process.nextTick(done);
        return true;
      };
      res.end = function (chunk, enc, cb) {
        if (!decide()) return end.apply(this, arguments);
        if (chunk != null && typeof chunk !== 'function') chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof enc === 'string' ? enc : 'utf8'));
        res.write = write; res.end = end;
        const src = Buffer.concat(chunks);
        (kind === 'css' ? Promise.resolve(minified(src)) : protect(src)).catch(() => src).then((out) => {
          if (res.destroyed) return;
          res.setHeader('Content-Length', out.length);
          end.call(res, out);
        });
        return this;
      };
      next();
    };
  }

  // obfuscate the scripts in these folders now (one at a time, in the worker), so the first visitor needn't wait
  async function warm(dirs) {
    if (!active) return 0;
    const files = [];
    const walk = (d, depth) => {
      let list = [];
      try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of list) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) { if (depth < 6 && !/^(node_modules|vendor|uploads|\.git|data)$/.test(e.name)) walk(f, depth + 1); }
        else if (/\.m?js$/i.test(e.name)) files.push(f);
      }
    };
    for (const d of new Set(dirs.filter(Boolean).map((x) => path.resolve(x)))) walk(d, 0);
    let n = 0;
    for (const f of [...new Set(files)]) {
      try { const b = fs.readFileSync(f); if (b.length <= MAX) { await protect(b); n++; } } catch { /* skipped */ }
    }
    return n;
  }

  const stop = () => { if (worker) worker.terminate().catch(() => {}); worker = null; };
  return { active, protect, middleware, warm, stop };
}

module.exports = { createObfuscator, enabled, isObfuscated };
