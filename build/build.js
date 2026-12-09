'use strict';
/*
 * Production build: writes a minified and obfuscated copy of HemWeb CMS to dist/.
 *   server   → one bundled file (esbuild), then javascript-obfuscator (Node target)
 *   themes   → theme.js / presets.js / assets: minified + obfuscated, CSS minified
 *   browser  → admin, editor, frame, setup, shop and analytics scripts: minified + obfuscated
 * Third-party bundles (Firebase SDK) are minified only. dist/ runs on its own:
 *   cd dist && npm install --omit=dev --ignore-scripts && node server.js
 */
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const Obfuscator = require('javascript-obfuscator');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const pkg = require(path.join(ROOT, 'package.json'));
const t0 = Date.now();

const OBF = {
  compact: true, simplify: true, numbersToExpressions: true,
  controlFlowFlattening: true, controlFlowFlatteningThreshold: 0.3,
  deadCodeInjection: false, selfDefending: false, debugProtection: false, disableConsoleOutput: false,
  identifierNamesGenerator: 'hexadecimal', renameGlobals: false, renameProperties: false, transformObjectKeys: false,
  stringArray: true, stringArrayEncoding: ['base64'], stringArrayThreshold: 0.75, stringArrayRotate: true, stringArrayShuffle: true,
  stringArrayWrappersCount: 1, splitStrings: false, unicodeEscapeSequence: false,
};
// Browser scripts share one global scope: each file gets its own identifier prefix and is wrapped
// in a function, so the obfuscator's helper functions of different files can never collide.
let fileNo = 0;
const obfuscate = (code, target) => {
  const opts = target === 'node' ? { ...OBF, target } : { ...OBF, target, identifiersPrefix: 'h' + (++fileNo).toString(36) };
  const out = Obfuscator.obfuscate(code, opts).getObfuscatedCode();
  return target === 'node' ? out : `(function(){${out}\n}).call(typeof self!=='undefined'?self:this);`;
};
const write = (rel, data) => { const f = path.join(DIST, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); return f; };
const copy = (from, rel) => { const f = path.join(DIST, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(from, f); };
const kb = (n) => (n / 1024).toFixed(0) + ' KB';
let stats = { js: 0, css: 0, copied: 0 };

async function minifyJs(file, target = 'browser') {
  const src = fs.readFileSync(file, 'utf8');
  const out = await esbuild.transform(src, { minify: true, target: target === 'node' ? 'node20' : 'es2019', format: target === 'node' ? 'cjs' : undefined, legalComments: 'none' });
  return obfuscate(out.code, target);
}
async function minifyCss(file) {
  const out = await esbuild.transform(fs.readFileSync(file, 'utf8'), { loader: 'css', minify: true, legalComments: 'none' });
  return out.code;
}
function walk(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]); }

(async () => {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });

  // ---- server: one bundle, dependencies stay in node_modules ----
  const bundle = await esbuild.build({
    entryPoints: [path.join(ROOT, 'server.js')], bundle: true, platform: 'node', target: 'node20', format: 'cjs',
    packages: 'external', minify: true, write: false, legalComments: 'none', logLevel: 'error',
    define: { 'process.env.HEMWEB_BUILD_VERSION': JSON.stringify(pkg.version) },
  });
  const server = obfuscate(bundle.outputFiles[0].text, 'node');
  write('server.js', '#!/usr/bin/env node\n' + server);
  stats.js++;
  console.log(`server.js            ${kb(server.length)} (bundled, minified, obfuscated)`);

  // ---- migration CLI ----
  const cli = await esbuild.build({ entryPoints: [path.join(ROOT, 'scripts', 'migrate.js')], bundle: true, platform: 'node', target: 'node20', format: 'cjs', packages: 'external', minify: true, write: false, logLevel: 'error',
    define: { 'process.env.HEMWEB_BUILD_VERSION': JSON.stringify(pkg.version) } });
  write('scripts/migrate.js', obfuscate(cli.outputFiles[0].text, 'node')); stats.js++;

  // ---- Firebase SDK (third party: minified, not obfuscated) ----
  await esbuild.build({ entryPoints: [path.join(__dirname, 'firebase-entry.js')], bundle: true, minify: true, format: 'iife', target: 'es2020', legalComments: 'none', logLevel: 'error',
    outfile: path.join(ROOT, 'public', 'admin', 'vendor', 'firebase-auth.js') });

  // ---- public assets ----
  const pub = path.join(ROOT, 'public');
  for (const f of walk(pub)) {
    const rel = path.relative(ROOT, f);
    if (rel.startsWith(path.join('public', 'uploads'))) continue;
    if (f.endsWith('.js') && !rel.includes('vendor')) { write(rel, await minifyJs(f)); stats.js++; }
    else if (f.endsWith('.css')) { write(rel, await minifyCss(f)); stats.css++; }
    else { copy(f, rel); stats.copied++; }
  }
  // shared operation logic (served at /admin/assets/ops.js in the build)
  write('public/admin/ops.js', await minifyJs(path.join(ROOT, 'src', 'core', 'ops.js'))); stats.js++;
  write('public/admin/highlight.js', await minifyJs(path.join(ROOT, 'src', 'core', 'highlight.js'))); stats.js++;

  // ---- themes ----
  for (const f of walk(path.join(ROOT, 'themes'))) {
    const rel = path.relative(ROOT, f);
    if (f.endsWith('.js')) { write(rel, await minifyJs(f, rel.includes(`${path.sep}assets${path.sep}`) ? 'browser' : 'node')); stats.js++; }
    else if (f.endsWith('.css')) { write(rel, await minifyCss(f)); stats.css++; }
    else { copy(f, rel); stats.copied++; }
  }

  // ---- package, docs ----
  write('package.json', JSON.stringify({
    name: pkg.name, version: pkg.version, private: true, description: pkg.description, main: 'server.js', engines: pkg.engines,
    scripts: { start: 'node server.js', migrate: 'node scripts/migrate.js' }, dependencies: pkg.dependencies, ...(pkg.overrides ? { overrides: pkg.overrides } : {}),
  }, null, 2) + '\n');
  for (const f of ['.env.example', 'README.md']) if (fs.existsSync(path.join(ROOT, f))) copy(path.join(ROOT, f), f);
  // the manual and the API reference (Help in the admin, hemweb.nl/docs): docs/manual/<lang>/*.md, docs/api/*
  if (fs.existsSync(path.join(ROOT, 'docs'))) for (const f of walk(path.join(ROOT, 'docs'))) { copy(f, path.relative(ROOT, f)); stats.copied++; }
  // the test reporter the CMS starts for its own test runs and CI (src/modules/tests: path.join(__dirname, …), which is dist/ in the bundle)
  copy(path.join(ROOT, 'src', 'modules', 'tests', 'node-reporter.mjs'), 'node-reporter.mjs');
  fs.mkdirSync(path.join(DIST, 'modules'), { recursive: true });
  write('modules/README.txt', 'Site modules: put each extra module in its own folder here (modules/<name>/index.js). They are kept when you update the CMS.\n');

  console.log(`${stats.js} scripts minified + obfuscated, ${stats.css} stylesheets minified, ${stats.copied} files copied`);
  console.log(`dist/ ready in ${((Date.now() - t0) / 1000).toFixed(1)} s  →  cd dist && npm install --omit=dev --ignore-scripts && node server.js`);
})().catch((e) => { console.error(e); process.exit(1); });
