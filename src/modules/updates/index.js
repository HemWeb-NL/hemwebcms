'use strict';
/*
 * CMS updates (System → CMS updates, permission system.update): updates the base CMS to the newest version in its
 * repository.
 *
 *   check    the newest commit of the branch (git ls-remote; on GitHub also its version, date and message)
 *   update   a job: download the source (git clone --depth 1, or the GitHub tarball when git is missing),
 *            npm ci, npm run build (minified + obfuscated dist), npm install of the runtime packages next to it,
 *            check that the packages load, and a trial start of the new version on a copy of the database
 *            (migrations run on the copy, the home page and the CMS must open). Only then it is staged and the
 *            CMS restarts: core/updater.js puts the new files in place before anything loads, keeps the old ones
 *            in data/cms-backups/, and puts them back if the new version does not start three times.
 *   restore  puts the previous version back (and restarts)
 * A site that runs from a git checkout (source) is updated with git pull + npm ci instead.
 * The repository and an access token (encrypted) are set in the CMS or in .env (CMS_REPO_URL, CMS_REPO_BRANCH,
 * CMS_REPO_TOKEN). Daily check with a notification; installing at night is optional.
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const config = require('../../core/config');
const db = require('../../core/db');
const rbac = require('../../core/rbac');
const security = require('../../core/security');
const updater = require('../../core/updater');
const migrator = require('../../core/migrator');
const { npm } = require('../security/npm');

const PERM = 'system.update';
const DEFAULT_REPO = 'https://github.com/HemWeb-NL/hemwebcms';
const WORK = () => path.join(config.DATA_DIR, 'cms-update');
const err = (status, message) => Object.assign(new Error(message), { status });
let job = null, io = null;

// ---------- settings ----------
function settings() {
  const s = db.getSetting('cms_update', {}) || {};
  return { repo: s.repo || process.env.CMS_REPO_URL || DEFAULT_REPO, branch: s.branch || process.env.CMS_REPO_BRANCH || 'main', token: s.token ? security.decrypt(s.token) : (process.env.CMS_REPO_TOKEN || ''),
    token_from_env: !s.token && !!process.env.CMS_REPO_TOKEN, key: s.key ? security.decrypt(s.key) : envKey(process.env.CMS_REPO_DEPLOY_KEY), key_from_env: !s.key && !!process.env.CMS_REPO_DEPLOY_KEY,
    auto_check: s.auto_check !== false, auto_install: !!s.auto_install };
}
const publicSettings = () => { const s = settings(); const pk = s.key ? publicKey(s.key) : null; return { repo: s.repo, branch: s.branch, has_token: !!s.token, token_from_env: s.token_from_env, has_key: !!s.key, key_from_env: s.key_from_env, key_public: pk && pk.line, key_fingerprint: pk && pk.fingerprint, auto_check: s.auto_check, auto_install: s.auto_install }; };
const { github, gitEnv, git, gh, sshUrl, isKey, normKey, publicKey, newKey, envKey, restoreNpmFiles } = require('./git');
// the folder this CMS's code runs from (known for the source files: src/modules/updates)
const CODE_DIR = path.basename(path.dirname(__dirname)) === 'modules' && path.basename(path.resolve(__dirname, '..', '..')) === 'src' ? path.resolve(__dirname, '..', '..', '..') : null;
// 'external' (HEMWEB_CMS_EXTERNAL=1): whoever starts the CMS runs its code from another folder than the site
// (HEMWEB_ROOT), as HemWeb's own site does: an update installed in the site folder would never run, so the
// code is updated where it lives instead
// a site that is a project of its own next to the CMS (modules/updates/site.js updates that one) is external too
// 'packaged' (HEMWEB_PACKAGED, core/packaged.js): installed by HemWeb's .deb, MSI or Docker image, which also update it
const packaged = require('../../core/packaged');
const mode = () => packaged.kind() ? 'packaged' : process.env.HEMWEB_CMS_EXTERNAL === '1' || require('./site').applies() ? 'external'
  : fs.existsSync(path.join(config.ROOT, 'src')) ? (fs.existsSync(path.join(config.ROOT, '.git')) ? 'git' : 'source') : 'built';
// external, but the CMS's folder is a git checkout: updated there with git pull (and npm ci), then a restart
const codeGit = () => !!CODE_DIR && fs.existsSync(path.join(CODE_DIR, '.git'));
const externalError = () => `This CMS runs from the files in ${CODE_DIR || 'its own folder'}, not from the site folder: update those files there (for example with git pull) and restart the site`;

const installed = () => {
  // a CMS that runs from a git checkout: the commit it runs
  const gitDir = mode() === 'git' ? config.ROOT : mode() === 'external' && codeGit() ? CODE_DIR : null;
  if (gitDir) { const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: gitDir, encoding: 'utf8', windowsHide: true }); if (r.status === 0) return { version: config.CMS_VERSION, sha: r.stdout.trim() }; }
  const h = (updater.read(updater.paths().history) || []).find((x) => x.state === 'done');
  return { version: config.CMS_VERSION, sha: h && h.to === config.CMS_VERSION ? h.sha : (db.getSetting('cms_installed_sha', '') || '') };
};

// a deploy key from the settings form: pasted ({ deploy_key }), made here ({ new_key: true }) or removed ({ deploy_key: '' })
function deployKeyChange(b, cur) {
  if (b.new_key === true) return { key: security.encrypt(newKey()) };
  if (typeof b.deploy_key !== 'string') return {};
  const k = normKey(b.deploy_key);
  if (!k) return { key: '' };
  if (!isKey(k)) throw err(400, 'That is not a private key (it starts with -----BEGIN … PRIVATE KEY-----)');
  void cur;
  return { key: security.encrypt(k) };
}

// ---------- check ----------
async function check() {
  const s = settings(), g = github(s.repo);
  const out = { repo: s.repo, branch: s.branch, checked_at: new Date().toISOString(), installed: installed(), mode: mode() };
  // with a deploy key there is no API access: git over SSH (the newest commit, without its version)
  if (g && !s.key) {
    const c = await (await gh(`/repos/${g.owner}/${g.name}/commits/${encodeURIComponent(s.branch)}`, s.token)).json();
    out.latest = { sha: c.sha, date: c.commit && c.commit.committer && c.commit.committer.date, message: String(c.commit && c.commit.message || '').split('\n')[0].slice(0, 200), author: c.commit && c.commit.author && c.commit.author.name };
    try {
      const f = await (await gh(`/repos/${g.owner}/${g.name}/contents/package.json?ref=${c.sha}`, s.token)).json();
      out.latest.version = JSON.parse(Buffer.from(f.content, 'base64').toString('utf8')).version;
    } catch {}
  } else {
    const r = await git(['ls-remote', s.repo, 'refs/heads/' + s.branch], { token: s.token, key: s.key, timeout: 60e3 });
    if (r.code !== 0) throw err(400, r.missing ? 'git is not installed on this server' : 'The repository could not be read: ' + r.out.trim().split('\n').pop());
    out.latest = { sha: (r.out.split(/\s/)[0] || '').trim() || null };
  }
  const cmp = out.latest.version ? migrator.cmpVersion(out.latest.version, out.installed.version) : 0;
  out.available = cmp > 0 || (cmp === 0 && !!out.installed.sha && !!out.latest.sha && out.installed.sha !== out.latest.sha);
  out.newer_commits_same_version = cmp === 0 && !out.installed.sha;   // unknown which commit is installed
  db.setSetting('cms_update_check', out);
  return out;
}

// ---------- the update job ----------
const view = () => job && { id: job.id, state: job.state, step: job.step, started: job.started, finished: job.finished, error: job.error, result: job.result, log: job.log.slice(-25000), restarting: job.restarting, pct: job.finished ? (job.state === 'done' ? 1 : job.pct) : job.pct };
function newJob(by) {
  if (job && !job.finished) throw err(409, 'An update is already running');
  job = { id: crypto.randomBytes(6).toString('hex'), by, state: 'running', step: 'starting', log: '', started: new Date().toISOString(), finished: null, error: null, result: null, restarting: false, pct: 0 };
  return job;
}
const add = (s) => { job.log += s; if (job.log.length > 400e3) job.log = job.log.slice(-200e3); };
// pct: how far the update is (0…1), for the progress bar
const step = (s, pct) => { job.step = s; if (pct !== undefined) job.pct = pct; add(`\n▸ ${s}\n`); };
const finish = (state, result, error) => {
  Object.assign(job, { state, result: result || null, error: error || null, finished: new Date().toISOString() });
  db.setSetting('cms_update_last', { state, by: job.by, step: job.step, error: job.error, result: job.result, started: job.started, finished: job.finished, log: job.log.slice(-30000) });
  if (io) io.to('admins').emit('update:done', { state });
};
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

async function download(s, dir) {
  const g = github(s.repo);
  const r = await git(['clone', '--depth', '1', '--branch', s.branch, s.repo, dir], { token: s.token, key: s.key, log: add });
  if (r.code === 0) return (await git(['rev-parse', 'HEAD'], { cwd: dir })).out.trim();
  if (!r.missing || !g) throw new Error('Downloading failed: ' + r.out.trim().split('\n').slice(-2).join(' '));
  // no git on this server: the GitHub tarball, unpacked with tar (built into Windows 10 / Server 2019 and later)
  add('git is not installed: downloading the archive from GitHub\n');
  const c = await (await gh(`/repos/${g.owner}/${g.name}/commits/${encodeURIComponent(s.branch)}`, s.token)).json();
  const buf = Buffer.from(await (await gh(`/repos/${g.owner}/${g.name}/tarball/${c.sha}`, s.token)).arrayBuffer());
  const tgz = dir + '.tar.gz'; fs.writeFileSync(tgz, buf); fs.mkdirSync(dir, { recursive: true });
  const t = spawnSync('tar', ['-xzf', tgz, '-C', dir, '--strip-components=1'], { encoding: 'utf8', windowsHide: true });
  fs.rmSync(tgz, { force: true });
  if (t.status !== 0) throw new Error('Unpacking failed: ' + (t.stderr || t.error?.message));
  return c.sha;
}

// a trial start of the new version on a copy of the database: migrations, home page and CMS must work
async function trial(dist) {
  const tmp = path.join(WORK(), 'trial');
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
  await db.get().backup(path.join(tmp, 'data', 'cms.sqlite'));
  for (const f of ['secrets.json']) if (fs.existsSync(path.join(config.DATA_DIR, f))) fs.copyFileSync(path.join(config.DATA_DIR, f), path.join(tmp, 'data', f));
  if (fs.existsSync(path.join(config.ROOT, 'themes'))) fs.cpSync(path.join(config.ROOT, 'themes'), path.join(tmp, 'themes'), { recursive: true });
  if (fs.existsSync(path.join(dist, 'themes'))) fs.cpSync(path.join(dist, 'themes'), path.join(tmp, 'themes'), { recursive: true, force: true });
  const port = await freePort();
  const env = { ...process.env, HEMWEB_ROOT: tmp, DATA_DIR: path.join(tmp, 'data'), PORT: String(port), HOST: '127.0.0.1', PUBLIC_DIR: path.join(dist, 'public'), HEMWEB_AUDIT: 'off', HEMWEB_TESTS_NIGHTLY: 'off', HEMWEB_WAIT_FOR_PORT: '' };
  const child = spawn(process.execPath, [path.join(dist, 'server.js')], { cwd: tmp, env, windowsHide: true });
  let out = '';
  child.stdout.on('data', (x) => { out += x; add(String(x)); }); child.stderr.on('data', (x) => { out += x; add(String(x)); });
  try {
    const up = await new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), 90e3);
      const tick = setInterval(() => { if (/running on http/.test(out)) { clearInterval(tick); clearTimeout(t); resolve(true); } }, 200);
      child.on('exit', () => { clearInterval(tick); clearTimeout(t); resolve(false); });
    });
    if (!up) throw new Error('The new version did not start on a copy of the site:\n' + out.slice(-1500));
    for (const p of ['/', '/admin/']) {
      const r = await fetch(`http://127.0.0.1:${port}${p}`, { redirect: 'manual', signal: AbortSignal.timeout(20e3) });
      add(`GET ${p} → ${r.status}\n`);
      if (r.status >= 400) throw new Error(`The new version answers ${r.status} on ${p}`);
    }
  } finally { child.kill(); setTimeout(() => fs.rmSync(tmp, { recursive: true, force: true }), 2000).unref(); }
}

// sha (from git only): exactly this commit of the branch (the one continuous integration tested), else the newest
function update({ by, restart = true, allowOlder = false, sha = null } = {}) {
  if (mode() === 'packaged') throw err(400, packaged.how());
  if (mode() === 'external' && !codeGit()) throw err(400, externalError());
  newJob(by);
  (async () => {
    const s = settings();
    const m = mode();
    if (m === 'git' || (m === 'external' && codeGit())) {
      const cwd = m === 'git' ? config.ROOT : CODE_DIR;
      step('Updating the source (git pull)', 0.2);
      const before = (await git(['rev-parse', 'HEAD'], { cwd })).out.trim();
      // a package-lock.json that npm rewrote here would stop the pull
      const restored = await restoreNpmFiles(cwd, { backupDir: path.join(config.DATA_DIR, 'package-backups'), log: add });
      const exact = sha && /^[0-9a-f]{7,40}$/.test(sha);
      // with a deploy key from the repository's address over SSH (the checkout's origin may be HTTPS)
      const from = s.key ? s.repo : 'origin';
      const p = exact ? await git(['fetch', from, s.branch], { cwd, token: s.token, key: s.key, log: add }) : await git(['pull', '--ff-only', from, s.branch], { cwd, token: s.token, key: s.key, log: add });
      if (p.code !== 0) throw new Error('git pull failed');
      if (exact && (await git(['merge', '--ff-only', sha], { cwd, log: add })).code !== 0) throw new Error('git could not move to ' + sha.slice(0, 10));
      const after = (await git(['rev-parse', 'HEAD'], { cwd })).out.trim();
      // the packages: only when they changed, and at the next start (a running server keeps them open on Windows)
      const changed = restored.length > 0 || (before !== after && /(^|\n)(package\.json|package-lock\.json)\s*(\n|$)/.test((await git(['diff', '--name-only', before, after], { cwd })).out));
      if (changed) {
        require('../../core/preflight').queue({ dir: cwd, args: ['install', '--ignore-scripts', '--no-audit', '--no-fund'], by, reason: 'CMS update' });
        step('The packages changed: they are installed when the server starts again', 0.9);
      } else add('The packages did not change.\n');
      finish('done', { mode: m, restart: true, packages: changed });
      // the tests run once the new code has started (src/app.js)
      if (before !== after) { fs.mkdirSync(WORK(), { recursive: true }); fs.writeFileSync(path.join(WORK(), 'run-tests'), JSON.stringify({ from: before, to: after, by })); }
      if (restart) { job.restarting = true; setTimeout(() => require('../security/maintenance').restartServer(by), 1200); }
      return;
    }
    if (m === 'source') throw new Error('This CMS runs from source files without git: update it by hand or install the built version');
    if (m === 'external') throw new Error(externalError());
    const id = Date.now().toString(36), dir = path.join(WORK(), 'src-' + id);
    fs.rmSync(WORK() + '/staged-old', { recursive: true, force: true });
    for (const f of fs.existsSync(WORK()) ? fs.readdirSync(WORK()) : []) if (f.startsWith('src-')) fs.rmSync(path.join(WORK(), f), { recursive: true, force: true });
    step(`Downloading ${s.repo} (${s.branch})`, 0.03);
    const built = await download(s, dir);   // (not `sha`: that is the commit asked for, above)
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    add(`Version ${pkg.version} · ${built.slice(0, 10)}\n`);
    if (migrator.cmpVersion(pkg.version, config.CMS_VERSION) < 0 && !allowOlder) throw new Error(`The repository has version ${pkg.version}, older than the installed ${config.CMS_VERSION}: not installed`);
    if (!fs.existsSync(path.join(dir, 'build', 'build.js'))) throw new Error('This is not a HemWeb CMS repository (build/build.js is missing)');
    step('Installing the build tools (npm ci)', 0.12);
    let r = await npm([fs.existsSync(path.join(dir, 'package-lock.json')) ? 'ci' : 'install', '--ignore-scripts', '--no-audit', '--no-fund'], dir, 20 * 60e3, add);
    if (r.code !== 0) throw new Error('Installing the build tools failed');
    step('Building the new version (minified and obfuscated)', 0.4);
    r = await npm(['run', 'build'], dir, 20 * 60e3, add);
    const dist = path.join(dir, 'dist');
    if (r.code !== 0 || !fs.existsSync(path.join(dist, 'server.js'))) throw new Error('The build failed');
    step('Installing the packages of the new version', 0.6);
    r = await npm(['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], dist, 20 * 60e3, add);
    if (r.code !== 0) throw new Error('Installing the packages failed');
    const bad = require('../security/maintenance').verifyCms(dist);
    if (bad) throw new Error('The packages of the new version do not load: ' + bad);
    step('Trial start of the new version on a copy of the site', 0.8);
    await trial(dist);
    step('Ready: the new version is installed when the CMS restarts', 0.97);
    const staged = { state: 'staged', staged: dist, from: config.CMS_VERSION, to: pkg.version, sha: built, by, prepared_at: new Date().toISOString() };
    fs.writeFileSync(updater.paths().file, JSON.stringify(staged, null, 2));
    // remove the build tools; keep only what is installed
    for (const f of fs.readdirSync(dir)) if (f !== 'dist') fs.rmSync(path.join(dir, f), { recursive: true, force: true });
    try { security.audit('cms_update_staged', { detail: `${config.CMS_VERSION} → ${pkg.version} (${built.slice(0, 10)}) by ${by}` }); } catch {}
    finish('done', { from: config.CMS_VERSION, to: pkg.version, sha: built, restart });
    if (restart) { job.restarting = true; setTimeout(() => require('../security/maintenance').restartServer(by), 1200); }
  })().catch((e) => { add('\n' + e.message + '\n'); finish('failed', null, e.message); });
  return view();
}

module.exports = {
  id: 'updates', name: 'CMS updates', core: true,
  description: 'Updates the base CMS to the newest version of its repository: build, trial start on a copy, install on restart, automatic way back.',
  permissions: {},
  check, update, settings: publicSettings, fullSettings: settings, deployKeyChange, saveDeployKey: (repo, key, branch) => { const cur = db.getSetting('cms_update', {}) || {}; db.setSetting('cms_update', { ...cur, ...(repo ? { repo } : {}), ...(branch ? { branch } : {}), key: security.encrypt(key) }); db.setSetting('cms_update_check', null); return publicSettings(); },
  status: () => ({ mode: mode(), code_git: mode() === 'external' && codeGit() }),
  job: () => view(),   // the update that runs now (continuous integration waits for it)

  setup(ctx) {
    io = ctx.io;
    const { api } = ctx;
    const site = require('./site');
    site.attach(ctx.io);
    // continuous integration: watch the branches, test new commits, deploy the ones that pass (ci.js)
    const ci = require('./ci');
    ci.start();
    api.get('/updates/ci', rbac.requirePerm(PERM), (_req, res) => res.json(ci.status()));
    api.put('/updates/ci', rbac.requirePerm(PERM), (req, res) => res.json({ settings: ci.saveSettings(req.body || {}) }));
    api.post('/updates/ci/run', rbac.requirePerm(PERM), (req, res) => { ci.poll({ by: req.user.name || req.user.email, force: !!req.body?.force }).catch(() => {}); res.status(202).json(ci.status()); });
    // daily check (and, when switched on, install at night between 04:00 and 05:00)
    if (process.env.NODE_ENV !== 'test' && process.env.HEMWEB_UPDATE_CHECK !== 'off') {
      setInterval(async () => {
        const s = settings();
        if (!s.auto_check) return;
        const last = db.getSetting('cms_update_check', null);
        if (!(last && Date.now() - new Date(last.checked_at).getTime() < 23 * 3600e3)) {
          try {
            const r = await check();
            const told = db.getSetting('cms_update_notified', '');
            if (r.available && told !== (r.latest.sha || r.latest.version)) {
              db.setSetting('cms_update_notified', r.latest.sha || r.latest.version);
              require('../notifications').send({ type: 'updates', title: 'A new version of HemWeb CMS is available: {}', args: [r.latest.version || (r.latest.sha || '').slice(0, 7)], body: r.latest.message || '', link: '#/system' });
            }
          } catch (e) { console.error('[updates] check:', e.message); }
        }
        const c = db.getSetting('cms_update_check', null);
        if (s.auto_install && mode() !== 'packaged' && (mode() !== 'external' || codeGit()) && c && c.available && new Date().getHours() === 4 && !(job && !job.finished)) {
          try { update({ by: 'automatic update' }); } catch {}
        }
        // the website itself, when it is a project of its own
        if (site.applies()) {
          const ss = site.settings(), last2 = db.getSetting('site_update_check', null);
          if (ss.auto_check && !(last2 && Date.now() - new Date(last2.checked_at).getTime() < 23 * 3600e3)) {
            try {
              const r = await site.check();
              if (r.available && db.getSetting('site_update_notified', '') !== r.latest.sha) {
                db.setSetting('site_update_notified', r.latest.sha);
                require('../notifications').send({ type: 'updates', title: 'A new version of the website is available: {}', args: [(r.latest.sha || '').slice(0, 7)], body: r.latest.message || '', link: '#/system' });
              }
            } catch (e) { console.error('[updates] website check:', e.message); }
          }
          const c2 = db.getSetting('site_update_check', null);
          // at 04:00 the CMS's own update goes first; the website at 05:00
          if (ss.auto_install && c2 && c2.available && new Date().getHours() === 5) { try { site.update({ by: 'automatic update' }); } catch {} }
        }
      }, 10 * 60e3).unref();
    }

    api.get('/updates', rbac.requirePerm(PERM), (_req, res) => {
      const pending = updater.read(updater.paths().file);
      const inst = installed(), ck = db.getSetting('cms_update_check', null);
      // a check made before the last update: compare with what is installed now
      if (ck && ck.latest) {
        const cmp = ck.latest.version ? migrator.cmpVersion(ck.latest.version, inst.version) : 0;
        ck.installed = inst;
        ck.available = cmp > 0 || (cmp === 0 && !!inst.sha && !!ck.latest.sha && inst.sha !== ck.latest.sha);
        ck.newer_commits_same_version = cmp === 0 && !inst.sha;
        if (inst.sha && ck.latest.sha === inst.sha) { ck.available = false; ck.newer_commits_same_version = false; }
      }
      res.json({ installed: inst, mode: mode(), settings: publicSettings(), check: ck, job: view(), last: db.getSetting('cms_update_last', null),
        pending: pending && { state: pending.state, from: pending.from, to: pending.to }, history: (updater.read(updater.paths().history) || []).slice(0, 10).map((h) => ({ state: h.state, from: h.from, to: h.to, sha: h.sha, at: h.at, error: h.error, by: h.by })),
        code_dir: mode() === 'external' ? CODE_DIR : null, code_git: mode() === 'external' && codeGit(), packaged: packaged.kind() || null, packaged_how: packaged.how() || null,
        packages: { pending: require('../../core/preflight').pending(), last: require('../../core/preflight').last() },
        can_restore: mode() !== 'external' && mode() !== 'packaged' && (updater.read(updater.paths().history) || []).some((h) => h.state === 'done' && h.backup && fs.existsSync(h.backup)) });
    });
    api.post('/updates/check', rbac.requirePerm(PERM), async (_req, res, next) => { try { res.json(await check()); } catch (e) { next(e); } });
    api.post('/updates/install', rbac.requirePerm(PERM), (req, res, next) => {
      try { res.status(202).json({ job: update({ by: req.user.name || req.user.email, restart: req.body?.restart !== false }) }); } catch (e) { next(e); }
    });
    api.get('/updates/job', rbac.requirePerm(PERM), (_req, res) => res.json({ job: view() }));
    api.post('/updates/restore', rbac.requirePerm(PERM), (req, res) => {
      if (mode() === 'packaged') return res.status(400).json({ error: packaged.how() });
      if (mode() === 'external') return res.status(400).json({ error: externalError() });
      fs.mkdirSync(WORK(), { recursive: true });
      fs.writeFileSync(updater.paths().file, JSON.stringify({ state: 'rollback', by: req.user.email }));
      res.status(202).json(require('../security/maintenance').restartServer(req.user.name || req.user.email));
    });
    // the website itself (site.js)
    api.get('/updates/site', rbac.requirePerm(PERM), (_req, res) => res.json(site.applies() ? site.status() : site.canAdopt() ? site.linkStatus() : { applies: false }));
    // a website folder that is not in git yet: linked to its repository (the settings stored first)
    api.post('/updates/site/link', rbac.requirePerm(PERM), (req, res, next) => { try { res.status(202).json({ job: site.adopt({ by: req.user.name || req.user.email, restart: req.body?.restart !== false }) }); } catch (e) { next(e); } });
    api.post('/updates/site/check', rbac.requirePerm(PERM), async (_req, res, next) => { try { res.json(await site.check()); } catch (e) { next(e); } });
    api.post('/updates/site/install', rbac.requirePerm(PERM), (req, res, next) => {
      try { res.status(202).json({ job: site.update({ by: req.user.name || req.user.email, restart: req.body?.restart !== false }) }); } catch (e) { next(e); }
    });
    api.post('/updates/site/restore', rbac.requirePerm(PERM), (req, res, next) => { try { res.status(202).json({ job: site.restore({ by: req.user.name || req.user.email }) }); } catch (e) { next(e); } });
    api.put('/updates/site/settings', rbac.requirePerm(PERM), (req, res, next) => { try { res.json({ settings: site.saveSettings(req.body || {}) }); } catch (e) { next(e); } });
    api.put('/updates/settings', rbac.requirePerm(PERM), (req, res, next) => {
      try {
        const b = req.body || {}, cur = db.getSetting('cms_update', {}) || {};
        const repo = String(b.repo ?? cur.repo ?? '').trim();
        if (repo && !/^(https:\/\/|git@|ssh:\/\/|file:\/\/)/.test(repo)) throw err(400, 'Enter the repository address, e.g. https://github.com/owner/repo');
        const next = { ...cur, repo, branch: String(b.branch ?? cur.branch ?? '').trim().replace(/[^\w./-]/g, '').slice(0, 100), auto_check: b.auto_check !== false, auto_install: !!b.auto_install };
        if (typeof b.token === 'string') next.token = b.token.trim() ? security.encrypt(b.token.trim()) : '';
        Object.assign(next, deployKeyChange(b, cur));
        db.setSetting('cms_update', next);
        db.setSetting('cms_update_check', null);
        res.json({ settings: publicSettings() });
      } catch (e) { next(e); }
    });
  },
};
