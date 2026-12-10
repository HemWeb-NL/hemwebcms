'use strict';
/*
 * Builds and runs the site modules the AI writes when they need more than plain JavaScript:
 *   - npm packages (package.json): installed per module, without install scripts, and audited (0 vulnerabilities)
 *   - a build step (scripts.build: TypeScript, React, Next.js, Tailwind, esbuild …)
 *   - an app process (module.app = { path: '/trade', start: ['node_modules/next/dist/bin/next', 'start'] }):
 *     started with this Node.js, restarted when it crashes, and reached through the CMS under its path
 *     (HTTP and WebSockets), so it lives on the same address as the site.
 * Builds are jobs: they take minutes, longer than one tool call may last.
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const config = require('../../core/config');

const MOD_DIR = () => path.join(config.ROOT, 'modules');
const WORK = () => path.join(config.DATA_DIR, 'module-builds');
const BACKUPS = () => path.join(config.DATA_DIR, 'module-backups');
const LOGS = () => path.join(config.DATA_DIR, 'module-logs');
const err = (status, message) => Object.assign(new Error(message), { status });
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
// a version range from the npm registry (no git, file, link or url dependencies)
const SPEC_OK = /^(latest|next|canary|beta|rc|\*|[\^~><=]*\s*v?\d[\w.\-+]*(\s*(\|\||-|\s)\s*[\^~><=]*\s*v?\d[\w.\-+]*)*)$/;

// the server's own network and npm settings (proxy, certificates, registry) are kept for npm; nothing else is passed on
const NET_ENV = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(https?_proxy|no_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR|npm_config_\w+)$/i.test(k)));

// ---------- running a command (async, with a time limit and a log) ----------
function run(cmd, args, { cwd, env = {}, timeout = 15 * 60e3, log }) {
  return new Promise((resolve) => {
    const shell = process.platform === 'win32' && /\.cmd$/.test(cmd);
    const child = spawn(cmd, args, {
      cwd, shell, windowsHide: true,
      env: { ...NET_ENV(), PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, HOME: process.env.HOME || os.homedir(), USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA, TEMP: os.tmpdir(), TMP: os.tmpdir(),
        npm_config_cache: path.join(config.DATA_DIR, 'npm-cache'), npm_config_update_notifier: 'false', npm_config_fund: 'false', NEXT_TELEMETRY_DISABLED: '1', CI: '1', ...env },
    });
    let out = '';
    const add = (d) => { const s = d.toString(); out += s; if (out.length > 400e3) out = out.slice(-200e3); if (log) log(s); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const t = setTimeout(() => { add(`\n[timed out after ${Math.round(timeout / 60e3)} minutes]\n`); child.kill('SIGKILL'); }, timeout);
    child.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: out + '\n' + e.message }); });
    child.on('close', (code) => { clearTimeout(t); resolve({ code, out }); });
  });
}

// ---------- checks on the files the AI sends ----------
const EXT = /\.(js|cjs|mjs|ts|tsx|jsx|mts|cts|json|css|scss|html|svg|txt|md|yml|yaml|map)$/;
function checkFiles(files) {
  const list = Object.entries(files || {});
  if (!list.length || typeof files['index.js'] !== 'string') throw err(400, 'Give at least index.js');
  if (list.length > 400) throw err(400, 'At most 400 files');
  let total = 0;
  for (const [rel, content] of list) {
    if (typeof content !== 'string') throw err(400, `${rel}: content must be text`);
    if (!/^[a-zA-Z0-9_\-/.@[\]()]+$/.test(rel) || rel.includes('..') || rel.startsWith('/') || rel.split('/').some((p) => p.startsWith('.')) || !EXT.test(rel))
      throw err(400, `${rel}: use a relative path (no dot folders) ending in .js, .ts, .tsx, .jsx, .mjs, .json, .css, .html, .svg, .md …`);
    if (/^(node_modules|\.next|dist|build)\//.test(rel) && !rel.startsWith('build/')) throw err(400, `${rel}: generated folders are made by the build, don't send them`);
    total += Buffer.byteLength(content);
  }
  if (total > 4e6) throw err(400, 'The module is too big (over 4 MB of source)');
  let pkg = null;
  if (files['package.json']) {
    try { pkg = JSON.parse(files['package.json']); } catch { throw err(400, 'package.json is not valid JSON'); }
    for (const field of ['dependencies', 'devDependencies']) {
      for (const [name, spec] of Object.entries(pkg[field] || {})) {
        if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/.test(name)) throw err(400, `package.json: "${name}" is not a package name`);
        if (!SPEC_OK.test(String(spec).trim())) throw err(400, `package.json: use a registry version for ${name} (like ^1.2.0), not "${spec}"`);
      }
    }
    for (const bad of ['bundledDependencies', 'bundleDependencies', 'workspaces']) if (pkg[bad]) throw err(400, `package.json: "${bad}" is not supported`);
  }
  return { list, pkg };
}
const needsBuild = (pkg) => !!(pkg && (Object.keys(pkg.dependencies || {}).length || Object.keys(pkg.devDependencies || {}).length || (pkg.scripts && pkg.scripts.build)));

// rename, or copy when the folders are on different drives (Ubuntu 26.04 keeps /tmp in memory: a test copy of the CMS
// with its data there moved module folders across file systems; builder.js uses it too)
function move(from, to) {
  try { fs.renameSync(from, to); } catch (e) { if (e.code !== 'EXDEV' && e.code !== 'EPERM') throw e; fs.cpSync(from, to, { recursive: true }); fs.rmSync(from, { recursive: true, force: true }); }
}

// ---------- jobs ----------
const jobs = new Map();          // job id → { id, module, state, step, log, error, result, started, finished }
let chain = Promise.resolve();   // one build at a time
function newJob(module) {
  const j = { id: crypto.randomBytes(9).toString('base64url'), module, state: 'queued', step: 'waiting for another build', log: '', error: null, result: null, started: Date.now(), finished: null };
  j.add = (s) => { j.log += s; if (j.log.length > 300e3) j.log = j.log.slice(-150e3); };
  jobs.set(j.id, j);
  for (const [k, x] of jobs) if (x.finished && Date.now() - x.finished > 24 * 3600e3) jobs.delete(k);
  return j;
}
const view = (j) => j && ({ job: j.id, module: j.module, state: j.state, step: j.step, seconds: Math.round(((j.finished || Date.now()) - j.started) / 1000), error: j.error, result: j.result,
  log_tail: j.log.split('\n').slice(-40).join('\n').slice(-6000) });
// waits up to `ms` for the job to finish (so a tool call can follow it without hammering)
async function wait(id, ms = 45e3) {
  const j = jobs.get(id);
  if (!j) throw err(404, 'No build with that id (builds are kept for 24 hours)');
  const end = Date.now() + ms;
  while (!j.finished && Date.now() < end) await new Promise((r) => setTimeout(r, 500));
  return view(j);
}

/**
 * Installs a module with packages and a build step. Returns the job at once; install(job) runs in the background.
 * probe(dir) checks that index.js loads; load(id) switches the module on (both from builder.js).
 */
function startBuild(id, files, { probe, load, unload }) {
  const { list, pkg } = checkFiles(files);
  const job = newJob(id);
  chain = chain.then(() => install(job, id, list, pkg, { probe, load, unload })).catch(() => {});
  return view(job);
}
async function install(job, id, list, pkg, { probe, load, unload }) {
  job.state = 'running';
  const stage = path.join(WORK(), `${id}-${Date.now()}`);
  const fail = (step, message) => { job.state = 'failed'; job.step = step; job.error = message; job.finished = Date.now(); fs.rmSync(stage, { recursive: true, force: true }); notifyBuild(job); };
  try {
    job.step = 'writing files';
    for (const [rel, content] of list) { const f = path.join(stage, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); }
    fs.mkdirSync(path.join(config.DATA_DIR, 'npm-cache'), { recursive: true });
    if (pkg && (Object.keys(pkg.dependencies || {}).length || Object.keys(pkg.devDependencies || {}).length)) {
      job.step = 'installing packages'; job.add('$ npm install\n');
      const r = await run(NPM, ['install', '--no-audit', '--no-fund', '--ignore-scripts', '--loglevel=error', '--include=dev'], { cwd: stage, log: job.add, timeout: 20 * 60e3 });
      if (r.code !== 0) return fail('installing packages', 'npm install failed:\n' + r.out.slice(-3000));
      // packages that the site runs with must have no known vulnerabilities
      job.step = 'checking packages for vulnerabilities'; job.add('\n$ npm audit --omit=dev\n');
      const a = await run(NPM, ['audit', '--omit=dev', '--json'], { cwd: stage, timeout: 3 * 60e3 });
      let report = null; try { report = JSON.parse(a.out.slice(a.out.indexOf('{'))); } catch {}
      const v = report && report.metadata && report.metadata.vulnerabilities;
      if (v && v.total > 0) {
        const names = Object.entries(report.vulnerabilities || {}).map(([n, x]) => `${n} (${x.severity}${x.fixAvailable ? ', fix: ' + (x.fixAvailable.name ? x.fixAvailable.name + '@' + x.fixAvailable.version : 'newer version') : ''})`).slice(0, 20);
        return fail('checking packages for vulnerabilities', `npm audit found ${v.total} vulnerabilities in the packages the site would run: ${names.join(', ')}. Choose other versions (or packages) and write the module again.`);
      }
      job.add(v ? '0 vulnerabilities\n' : '(audit not available, continuing)\n');
    }
    if (pkg && pkg.scripts && pkg.scripts.build) {
      job.step = 'building'; job.add('\n$ npm run build\n');
      const b = await run(NPM, ['run', 'build'], { cwd: stage, log: job.add, timeout: 25 * 60e3, env: { NODE_ENV: 'production' } });
      if (b.code !== 0) return fail('building', 'The build failed:\n' + b.out.slice(-4000));
    }
    job.step = 'checking index.js';
    const p = probe(stage);
    if (p) return fail('checking index.js', p);
    // put it in place: the previous version is kept, and comes back if the new one does not start
    job.step = 'switching on';
    const dir = path.join(MOD_DIR(), id);
    let backup = null;
    fs.mkdirSync(MOD_DIR(), { recursive: true });
    await stopApp(id);
    if (fs.existsSync(dir)) { fs.mkdirSync(BACKUPS(), { recursive: true }); backup = path.join(BACKUPS(), `${id}-${Date.now()}`); move(dir, backup); }
    move(stage, dir);
    let loaded;
    try {
      loaded = load(id);
      const mod = loaded.module || {};
      if (mod.app) { job.step = 'starting the app'; job.add(`\n$ node ${(mod.app.start || []).join(' ')}\n`); await startApp(id, mod.app, { wait: true, log: job.add }); }
    } catch (e) {
      await stopApp(id);
      fs.rmSync(dir, { recursive: true, force: true });
      if (backup) { move(backup, dir); try { const back = load(id); if (back.module && back.module.app) startApp(id, back.module.app).catch(() => {}); } catch {} } else unload(id);
      return fail(job.step, `The module failed while ${job.step} (the previous version is back): ${e.message}`);
    }
    // keep the last three backups of this module
    try { const old = fs.readdirSync(BACKUPS()).filter((f) => f.startsWith(id + '-')).sort().slice(0, -3); for (const f of old) fs.rmSync(path.join(BACKUPS(), f), { recursive: true, force: true }); } catch {}
    delete loaded.module;
    job.state = 'done'; job.step = 'done'; job.finished = Date.now();
    notifyBuild(job);
    job.result = { ok: true, installed: loaded, files: list.length, previous_version_kept: Boolean(backup), app: apps.has(id) ? { path: apps.get(id).path, running: true } : null };
  } catch (e) { fail(job.step, e.message); }
}

// the people who edit the site hear when a build (minutes) is done
function notifyBuild(job) {
  try {
    require('../notifications').send(job.state === 'done'
      ? { type: 'ai', title: 'The AI finished building {}', args: [job.module], body: job.result && job.result.app ? job.result.app.path : '' }
      : { type: 'ai', title: 'The AI could not build {}', args: [job.module], body: String(job.error || '').split('\n')[0].slice(0, 200) });
  } catch {}
}

// ---------- app processes ----------
const apps = new Map();   // id → { path, port, child, restarts, log, stopped }
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.unref(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const portOpen = (port) => new Promise((resolve) => { const c = net.connect(port, '127.0.0.1'); c.on('connect', () => { c.destroy(); resolve(true); }); c.on('error', () => resolve(false)); });
function appSpec(id, app) {
  const p = '/' + String(app.path || '').replace(/^\/+|\/+$/g, '');
  if (!/^\/[a-z0-9][a-z0-9\-/]{0,60}$/.test(p) || /^\/(admin|api|forms|fonts|theme|site-assets|shop-assets|shop-api|uploads|socket\.io|m)(\/|$)/.test(p)) throw new Error(`app.path "${app.path}" is not allowed: use something like /trade`);
  const start = Array.isArray(app.start) ? app.start.map(String) : null;
  if (!start || !start.length || start.some((a) => /[\0\n]/.test(a))) throw new Error('app.start must be a list of arguments for node, e.g. ["node_modules/next/dist/bin/next", "start"] or ["server.js"]');
  if (path.isAbsolute(start[0]) || start[0].includes('..')) throw new Error('app.start must point to a file inside the module');
  for (const other of apps.values()) if (other.id !== id && (other.path === p || p.startsWith(other.path + '/') || other.path.startsWith(p + '/'))) throw new Error(`${p} overlaps the app of module ${other.id}`);
  return { path: p, start, env: Object.fromEntries(Object.entries(app.env || {}).filter(([k]) => /^[A-Z][A-Z0-9_]{0,40}$/.test(k) && !/^(PATH|NODE_OPTIONS|HOME|PORT)$/.test(k)).map(([k, v]) => [k, String(v)])) };
}
async function startApp(id, app, { wait: waitUp = false, log } = {}) {
  const spec = appSpec(id, app);
  await stopApp(id);
  const dir = path.join(MOD_DIR(), id);
  fs.mkdirSync(LOGS(), { recursive: true });
  const a = { id, ...spec, port: await freePort(), child: null, restarts: [], log: '', stopped: false, started: Date.now() };
  apps.set(id, a);
  const logFile = path.join(LOGS(), `${id}.log`);
  const write = (s) => { a.log += s; if (a.log.length > 200e3) a.log = a.log.slice(-100e3); if (log) log(s); try { fs.appendFileSync(logFile, s); } catch {} };
  const launch = () => {
    if (a.stopped) return;
    write(`\n[${new Date().toISOString()}] starting on 127.0.0.1:${a.port}\n`);
    const child = spawn(process.execPath, spec.start, {
      cwd: dir, windowsHide: true,
      env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: os.tmpdir(), TMP: os.tmpdir(), NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1',
        PORT: String(a.port), HOSTNAME: '127.0.0.1', HOST: '127.0.0.1', BASE_PATH: spec.path, SITE_URL: (process.env.SITE_URL || ''), DATA_DIR: path.join(config.DATA_DIR, 'app-data', id), ...spec.env },
    });
    fs.mkdirSync(path.join(config.DATA_DIR, 'app-data', id), { recursive: true });
    a.child = child;
    child.stdout.on('data', (d) => write(d.toString())); child.stderr.on('data', (d) => write(d.toString()));
    child.on('exit', (code, sig) => {
      write(`[${new Date().toISOString()}] stopped (${sig || 'exit ' + code})\n`);
      if (a.child === child) a.child = null;
      if (a.stopped) return;
      // restart, but give up after 5 crashes in 10 minutes
      a.restarts = a.restarts.filter((t) => Date.now() - t < 10 * 60e3).concat(Date.now());
      if (a.restarts.length > 5) { write('[gave up after 5 crashes in 10 minutes: fix the module and write it again]\n'); return; }
      setTimeout(launch, 1000 * a.restarts.length).unref();
    });
  };
  launch();
  if (!waitUp) return a;
  const end = Date.now() + 90e3;
  while (Date.now() < end) {
    if (await portOpen(a.port)) return a;
    if (!a.child && a.restarts.length) throw new Error('the app exits right after starting:\n' + a.log.slice(-2500));
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('the app did not start listening on its PORT within 90 seconds:\n' + a.log.slice(-2500));
}
// resolves once the process has exited (Windows keeps its files locked until then)
function stopApp(id) {
  const a = apps.get(id);
  if (!a) return Promise.resolve();
  a.stopped = true;
  apps.delete(id);
  const c = a.child;
  if (!c || c.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const kill = setTimeout(() => { try { c.kill('SIGKILL'); } catch {} }, 5000);
    const give = setTimeout(resolve, 8000);
    c.once('exit', () => { clearTimeout(kill); clearTimeout(give); resolve(); });
    c.kill('SIGTERM');
  });
}
const appFor = (url) => { const p = String(url || '').split('?')[0]; for (const a of apps.values()) if (p === a.path || p.startsWith(a.path + '/')) return a; return null; };

// the app's pages, files and API calls, passed through by the CMS
// the CMS sign-in cookie stays with the CMS: an app has its own accounts
const noSession = (c) => String(c || '').split(';').map((x) => x.trim()).filter((x) => x && !/^(__Host-)?hw_sid=/.test(x)).join('; ');
const SECURITY = ['content-security-policy', 'x-frame-options', 'cross-origin-opener-policy', 'permissions-policy'];
const APP_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data: https:; connect-src 'self' https: wss:; worker-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'";
function proxy(req, res, next) {
  const a = appFor(req.originalUrl);
  if (!a) return next();
  if (!require('../../core/modules').isEnabled(a.id)) return next();
  if (!a.child) return res.status(503).type('text').send('This part of the site is starting or has stopped. Try again in a moment.');
  const headers = { ...req.headers, cookie: noSession(req.headers.cookie), 'x-forwarded-for': req.ip, 'x-forwarded-proto': req.protocol, 'x-forwarded-host': req.get('host') };
  if (!headers.cookie) delete headers.cookie;
  const up = http.request({ host: '127.0.0.1', port: a.port, method: req.method, path: req.originalUrl, headers }, (r) => {
    for (const h of SECURITY) res.removeHeader(h);
    for (const [k, v] of Object.entries(r.headers)) if (v !== undefined) res.setHeader(k, v);
    if (!r.headers['content-security-policy']) res.setHeader('Content-Security-Policy', APP_CSP);
    res.status(r.statusCode);
    r.pipe(res);
  });
  up.on('error', () => { if (!res.headersSent) res.status(502).type('text').send('This part of the site is not answering right now.'); else res.end(); });
  req.pipe(up);
}
// WebSockets to an app (live prices, order updates …)
function attachServer(server) {
  server.on('upgrade', (req, socket, head) => {
    const a = appFor(req.url);
    if (!a || !a.child) return;   // socket.io and others handle their own paths
    const up = net.connect(a.port, '127.0.0.1', () => {
      let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i], v = k.toLowerCase() === 'cookie' ? noSession(req.rawHeaders[i + 1]) : req.rawHeaders[i + 1];
        if (v) raw += `${k}: ${v}\r\n`;
      }
      up.write(raw + '\r\n'); if (head && head.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    up.on('error', () => socket.destroy()); socket.on('error', () => up.destroy());
  });
}
// after a restart of the CMS: start the apps of the installed modules again
function startAll(modules) {
  for (const m of modules) if (m.external && m.app && !apps.has(m.id)) startApp(m.id, m.app).catch((e) => console.error(`[apps] ${m.id}: ${e.message}`));
}
process.on('exit', () => { for (const a of apps.values()) { a.stopped = true; try { a.child && a.child.kill('SIGKILL'); } catch {} } });

const appInfo = (id) => { const a = apps.get(id); return a && { path: a.path, running: !!a.child, port: a.port, restarts: a.restarts.length, since: new Date(a.started).toISOString(), log_tail: a.log.split('\n').slice(-60).join('\n').slice(-8000) }; };

module.exports = { checkFiles, needsBuild, startBuild, wait, move, view: (id) => view(jobs.get(id)), jobs, startApp, stopApp, proxy, attachServer, startAll, appInfo, apps, run };
