'use strict';
/*
 * Updates of the site itself, when the site is a project of its own: a git checkout (HEMWEB_ROOT, or HEMWEB_SITE_DIR) next to the CMS,
 * with its own code and packages (System → Website updates, permission system.update). Like the CMS's updates:
 *
 *   check    the newest commit of its branch (the GitHub API with the access token, or git ls-remote)
 *   update   git fetch + fast-forward only (never over changes made on the server, never over commits that are not in
 *            the branch), npm install when the packages changed, the packages must load; then the server restarts.
 *            When the site does not start three times after an update, the previous commit is put back
 *            (applyPending at the very start, confirm once the server listens).
 *   restore  the commit from before the last update (and restart)
 * Repository, branch and access token (encrypted) are set in the CMS, or in .env: SITE_REPO_URL, SITE_REPO_BRANCH,
 * SITE_REPO_TOKEN. By default the checkout's own origin and branch. Daily check with a notification; installing at
 * night is optional.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { err, github, git, gh, isKey, normKey, publicKey, newKey, envKey, restoreNpmFiles, NPM_FILES } = require('./git');

const CMS_DIR = path.resolve(__dirname, '..', '..', '..');
const config = () => require('../../core/config');
const db = () => require('../../core/db');
const security = () => require('../../core/security');
// the site's repository: the site folder itself (HEMWEB_ROOT), or HEMWEB_SITE_DIR when whoever starts the CMS runs a
// build of the site made from a repository elsewhere (HemWeb's own site: the hemweb repository, exported for the CMS
// at every start, so a website update is a git pull there and a restart)
const ROOT = () => path.resolve(process.env.HEMWEB_SITE_DIR ? path.resolve(config().ROOT, process.env.HEMWEB_SITE_DIR) : config().ROOT);
const FILE = () => path.join(config().DATA_DIR, 'site-update', 'pending.json');
const HISTORY = () => path.join(config().DATA_DIR, 'site-update', 'history.json');
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const remember = (entry) => { const list = read(HISTORY()) || []; list.unshift({ ...entry, at: new Date().toISOString() }); write(HISTORY(), list.slice(0, 30)); };
const gitSync = (args, cwd = ROOT()) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }); return r.status === 0 ? String(r.stdout || '').trim() : null; };
const pkg = () => read(path.join(ROOT(), 'package.json')) || {};

/** Whether this site is a project of its own, in git, apart from the CMS. */
const applies = () => ROOT() !== CMS_DIR && fs.existsSync(path.join(ROOT(), 'package.json')) && fs.existsSync(path.join(ROOT(), '.git'));

// ---------- settings ----------
function settings() {
  const s = db().getSetting('site_update', {}) || {};
  const origin = (gitSync(['remote', 'get-url', 'origin']) || '').replace(/\/\/[^@/]+@/, '//');   // never a token from the URL
  const branch = gitSync(['rev-parse', '--abbrev-ref', 'HEAD']);
  return { repo: s.repo || process.env.SITE_REPO_URL || origin, branch: s.branch || process.env.SITE_REPO_BRANCH || (branch && branch !== 'HEAD' ? branch : 'main'),
    token: s.token ? security().decrypt(s.token) : (process.env.SITE_REPO_TOKEN || ''), token_from_env: !s.token && !!process.env.SITE_REPO_TOKEN,
    key: s.key ? security().decrypt(s.key) : envKey(process.env.SITE_REPO_DEPLOY_KEY), key_from_env: !s.key && !!process.env.SITE_REPO_DEPLOY_KEY,
    auto_check: s.auto_check !== false, auto_install: !!s.auto_install };
}
const publicSettings = () => { const s = settings(); const pk = s.key ? publicKey(s.key, 'hemweb-site') : null; return { repo: s.repo, branch: s.branch, has_token: !!s.token, token_from_env: s.token_from_env, has_key: !!s.key, key_from_env: s.key_from_env, key_public: pk && pk.line, key_fingerprint: pk && pk.fingerprint, auto_check: s.auto_check, auto_install: s.auto_install }; };
function saveSettings(b) {
  const cur = db().getSetting('site_update', {}) || {};
  const repo = String(b.repo ?? cur.repo ?? '').trim();
  if (repo && !/^(https:\/\/|git@|ssh:\/\/|file:\/\/)/.test(repo)) throw err(400, 'Enter the repository address, e.g. https://github.com/owner/repo');
  const next = { ...cur, repo, branch: String(b.branch ?? cur.branch ?? '').trim().replace(/[^\w./-]/g, '').slice(0, 100), auto_check: b.auto_check !== false, auto_install: !!b.auto_install };
  if (typeof b.token === 'string') next.token = b.token.trim() ? security().encrypt(b.token.trim()) : '';
  if (b.new_key === true) next.key = security().encrypt(newKey());
  else if (typeof b.deploy_key === 'string') {
    const k = normKey(b.deploy_key);
    if (k && !isKey(k)) throw err(400, 'That is not a private key (it starts with -----BEGIN … PRIVATE KEY-----)');
    next.key = k ? security().encrypt(k) : '';
  }
  db().setSetting('site_update', next);
  db().setSetting('site_update_check', null);
  return publicSettings();
}

/** What runs now: the commit, the version, and files changed on the server that are not in git. */
function installed() {
  const dirty = (gitSync(['diff', '--name-only', 'HEAD']) || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return { name: pkg().name || path.basename(ROOT()), version: pkg().version || '', sha: gitSync(['rev-parse', 'HEAD']) || '', dirty };
}

// ---------- check ----------
async function check() {
  const s = settings(), g = github(s.repo);
  const out = { repo: s.repo, branch: s.branch, checked_at: new Date().toISOString(), installed: installed() };
  if (!s.repo) throw err(400, 'No repository is set for the website');
  if (g && !s.key) {
    const c = await (await gh(`/repos/${g.owner}/${g.name}/commits/${encodeURIComponent(s.branch)}`, s.token)).json();
    out.latest = { sha: c.sha, date: c.commit && c.commit.committer && c.commit.committer.date, message: String(c.commit && c.commit.message || '').split('\n')[0].slice(0, 200), author: c.commit && c.commit.author && c.commit.author.name };
    try {
      const f = await (await gh(`/repos/${g.owner}/${g.name}/contents/package.json?ref=${c.sha}`, s.token)).json();
      out.latest.version = JSON.parse(Buffer.from(f.content, 'base64').toString('utf8')).version;
    } catch {}
  } else {
    const r = await git(['ls-remote', s.repo, 'refs/heads/' + s.branch], { cwd: ROOT(), token: s.token, key: s.key, timeout: 60e3 });
    if (r.code !== 0) throw err(400, r.missing ? 'git is not installed on this server' : 'The repository could not be read: ' + r.out.trim().split('\n').pop());
    out.latest = { sha: (r.out.split(/\s/)[0] || '').trim() || null };
  }
  out.available = !!out.latest.sha && out.latest.sha !== out.installed.sha;
  db().setSetting('site_update_check', out);
  return out;
}

// ---------- the update job ----------
let job = null, io = null;
const view = () => job && { id: job.id, state: job.state, step: job.step, started: job.started, finished: job.finished, error: job.error, result: job.result, log: job.log.slice(-25000), restarting: job.restarting, pct: job.finished ? (job.state === 'done' ? 1 : job.pct) : job.pct };
function newJob(by) {
  if (job && !job.finished) throw err(409, 'An update is already running');
  job = { id: crypto.randomBytes(6).toString('hex'), by, state: 'running', step: 'starting', log: '', started: new Date().toISOString(), finished: null, error: null, result: null, restarting: false, pct: 0 };
}
const add = (s) => { job.log += s; if (job.log.length > 400e3) job.log = job.log.slice(-200e3); };
// pct: how far the update is (0…1), for the progress bar
const step = (s, pct) => { job.step = s; if (pct !== undefined) job.pct = pct; add(`\n▸ ${s}\n`); };
const finish = (state, result, error) => {
  Object.assign(job, { state, result: result || null, error: error || null, finished: new Date().toISOString() });
  db().setSetting('site_update_last', { state, by: job.by, step: job.step, error: job.error, result: job.result, started: job.started, finished: job.finished, log: job.log.slice(-30000) });
  if (io) io.to('admins').emit('update:done', { state, site: true });
};
const depsChanged = (a, b) => (gitSync(['diff', '--name-only', a, b]) || '').split('\n').some((f) => /^(package\.json|package-lock\.json|npm-shrinkwrap\.json)$/.test(f.trim()));
const queueInstall = (by, reason) => require('../../core/preflight').queue({ dir: ROOT(), args: ['install', '--ignore-scripts', '--no-audit', '--no-fund'], by, reason });
const restartLater = (by) => { job.restarting = true; setTimeout(() => require('../security/maintenance').restartServer(by), 1200); };

// sha: exactly this commit of the branch (the one continuous integration tested), else the newest
function update({ by, restart = true, sha = null } = {}) {
  if (!applies()) throw err(400, 'This website is not a git checkout of its own');
  newJob(by);
  (async () => {
    const s = settings();
    // a package-lock.json that npm rewrote here is not a change of the website: git's version is used
    const restored = await restoreNpmFiles(ROOT(), { backupDir: path.join(config().DATA_DIR, 'package-backups'), log: add });
    const now = installed();
    if (now.dirty.length) throw new Error(`Files on the server have changes that are not in git (${now.dirty.slice(0, 8).join(', ')}${now.dirty.length > 8 ? ', …' : ''}): commit and push them, or undo them, and update again`);
    const prev = now.sha;
    step(`Downloading ${s.repo} (${s.branch})`, 0.1);
    const f = await git(['fetch', '--no-tags', s.repo, s.branch], { cwd: ROOT(), token: s.token, key: s.key, log: add });
    if (f.code !== 0) throw new Error(f.missing ? 'git is not installed on this server' : 'Downloading failed: ' + f.out.trim().split('\n').slice(-2).join(' '));
    step('Updating the files (fast-forward only)', 0.5);
    const m = await git(['merge', '--ff-only', sha && /^[0-9a-f]{7,40}$/.test(sha) ? sha : 'FETCH_HEAD'], { cwd: ROOT(), log: add });
    if (m.code !== 0) throw new Error(`The server has commits that are not in ${s.branch}: not updated (push them first)`);
    const next = gitSync(['rev-parse', 'HEAD']);
    if (next === prev) {
      if (restored.length) queueInstall(by, 'website update');
      step('Already up to date'); finish('done', { from: prev, to: next, nothing: true }); return;
    }
    add(`${prev.slice(0, 10)} → ${next.slice(0, 10)}\n`);
    const deps = restored.length > 0 || depsChanged(prev, next);
    // the packages: at the next start, before anything loads them (a running server keeps them open on Windows)
    if (deps) { queueInstall(by, 'website update'); step('The packages changed: they are installed when the server starts again', 0.85); }
    else add('The packages did not change.\n');
    write(FILE(), { state: 'applied', from: prev, to: next, deps, by, attempts: 0, applied_at: new Date().toISOString() });
    try { security().audit('site_update', { detail: `${prev.slice(0, 10)} → ${next.slice(0, 10)} by ${by}` }); } catch {}
    step(restart ? 'Done: the server restarts with the new version' : 'Done: the new version runs after the next restart');
    finish('done', { from: prev, to: next, restart });
    if (restart) restartLater(by);
  })().catch((e) => { add('\n' + e.message + '\n'); finish('failed', null, e.message); });
  return view();
}

// ---------- linking a site folder to its repository ----------
// A site folder next to the CMS that is not in git yet (the server was installed while the repository or its deploy
// key could not be made): it becomes a checkout of its repository. The repository's files are written into the
// folder; a file that was there already and differs is kept in <DATA_DIR>/site-link/<time>/ first. Files git does
// not know (.env, data/, uploads) stay as they are. Then the packages (when the site has any) and a restart.
const canAdopt = () => ROOT() !== CMS_DIR && !applies() && !process.env.HEMWEB_SITE_DIR && fs.existsSync(ROOT());
// (.env.example and the like are fine: an example without secrets)
const NEVER = (f) => f === '.env' || (/^\.env\./.test(f) && !/\.(example|sample|template|dist)$/.test(f)) || /^data\//.test(f) || /^\.git\//.test(f) || /^node_modules\//.test(f);
function adopt({ by, repo, branch, key, token, restart = true } = {}) {
  if (!canAdopt()) throw err(400, applies() ? 'This website is already linked to its repository' : 'This website runs from the CMS folder; it has no folder of its own to link');
  // what is given is stored first, so a key HemWeb sent is kept also when the download fails (and can be tried again)
  if (repo || branch || key || token) { const cur = settings(); saveSettings({ repo: repo || undefined, branch: branch || undefined, auto_check: cur.auto_check, auto_install: cur.auto_install, ...(key ? { deploy_key: key } : {}), ...(token ? { token } : {}) }); }
  const s = settings();
  if (!s.repo) throw err(400, 'No repository is set for the website');
  newJob(by);
  (async () => {
    const root = ROOT(), stamp = new Date().toISOString().replace(/[:.]/g, '-');
    step(`Downloading ${s.repo} (${s.branch})`, 0.1);
    if (!fs.existsSync(path.join(root, '.git'))) {
      const i = await git(['init', '-q'], { cwd: root, log: add });
      if (i.code !== 0) throw new Error(i.missing ? 'git is not installed on this server' : 'git init failed: ' + i.out.trim());
    }
    const f = await git(['fetch', '--no-tags', s.repo, s.branch], { cwd: root, token: s.token, key: s.key, log: add });
    if (f.code !== 0) throw new Error(f.missing ? 'git is not installed on this server' : 'Downloading failed: ' + f.out.trim().split('\n').slice(-2).join(' '));
    const sha = gitSync(['rev-parse', 'FETCH_HEAD']);
    const tree = (gitSync(['ls-tree', '-r', 'FETCH_HEAD']) || '').split('\n').map((l) => { const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(l); return m && { sha: m[1], file: m[2] }; }).filter(Boolean);
    if (!tree.some((t) => t.file === 'package.json')) throw new Error('The repository has no package.json: it is not a HemWeb CMS website project');
    const bad = tree.filter((t) => NEVER(t.file));
    if (bad.length) throw new Error(`The repository holds files that belong to this server only (${bad.slice(0, 5).map((t) => t.file).join(', ')}): remove them from the repository first`);
    step('Keeping the files that differ', 0.4);
    const keep = path.join(config().DATA_DIR, 'site-link', stamp);
    let kept = 0;
    for (const t of tree) {
      const local = path.join(root, t.file);
      if (!fs.existsSync(local) || !fs.statSync(local).isFile()) continue;
      if (gitSync(['hash-object', '--', t.file]) === t.sha) continue;
      fs.mkdirSync(path.dirname(path.join(keep, t.file)), { recursive: true });
      fs.copyFileSync(local, path.join(keep, t.file));
      kept++;
    }
    add(kept ? `${kept} file(s) that differ from the repository are kept in ${keep}\n` : 'No local files differ from the repository.\n');
    step('Writing the files of the repository', 0.6);
    const c = await git(['checkout', '-f', '-B', s.branch, 'FETCH_HEAD'], { cwd: root, log: add });
    if (c.code !== 0) throw new Error('The files could not be written: ' + c.out.trim().split('\n').slice(-2).join(' '));
    const plain = s.repo.replace(/\/\/[^@/]+@/, '//');
    if (gitSync(['remote', 'get-url', 'origin']) === null) gitSync(['remote', 'add', 'origin', plain]); else gitSync(['remote', 'set-url', 'origin', plain]);
    const deps = Object.keys({ ...(pkg().dependencies || {}), ...(pkg().optionalDependencies || {}) }).length > 0;
    if (deps) { queueInstall(by, 'website linked to its repository'); add('Its packages are installed when the server starts again.\n'); }
    remember({ from: null, to: sha, state: 'linked', by });
    try { security().audit('site_update', { detail: `linked to ${plain} (${s.branch}) at ${String(sha).slice(0, 10)} by ${by}` }); } catch {}
    step(restart ? 'Done: the server restarts with the website from its repository' : 'Done: the website from its repository runs after the next restart', 1);
    finish('done', { to: sha, kept, linked: true, restart });
    if (restart) restartLater(by);
  })().catch((e) => { add('\n' + e.message + '\n'); finish('failed', null, e.message); });
  return view();
}
// what the System page shows for a website that is not linked yet
const linkStatus = () => ({ applies: false, adoptable: canAdopt(), dir: ROOT(), settings: publicSettings(), job: view(), last: db().getSetting('site_update_last', null) });

/** The commit from before the last update (Restore previous version). */
function restore({ by } = {}) {
  if (!applies()) throw err(400, 'This website is not a git checkout of its own');
  const last = (read(HISTORY()) || []).find((h) => h.state === 'done' && h.from);
  if (!last) throw err(400, 'There is no earlier version to go back to');
  const now = installed();
  if (now.dirty.length) throw err(409, `Files on the server have changes that are not in git (${now.dirty.slice(0, 8).join(', ')}): not restored`);
  newJob(by);
  (async () => {
    step(`Putting ${last.from.slice(0, 10)} back`, 0.3);
    const deps = depsChanged(last.from, now.sha);
    if (gitSync(['reset', '--hard', last.from]) === null) throw new Error('git could not put the previous version back');
    if (deps) { queueInstall(by, 'previous website version'); step('The packages are installed when the server starts again'); }
    remember({ from: now.sha, to: last.from, state: 'restored', by });
    finish('done', { from: now.sha, to: last.from, restart: true });
    restartLater(by);
  })().catch((e) => { add('\n' + e.message + '\n'); finish('failed', null, e.message); });
  return view();
}

// ---------- at the start of the server ----------
/** Before anything of the site loads: an update that did not start three times is undone. */
function applyPending(log = console.log) {
  try {
    const p = read(FILE());
    if (!p || p.state !== 'applied') return;
    p.attempts = (p.attempts || 0) + 1;
    if (p.attempts <= 3) { write(FILE(), p); return; }
    log(`[update] the website did not start 3 times after the update: putting ${String(p.from).slice(0, 10)} back`);
    gitSync(['reset', '--hard', p.from]);
    if (p.deps) queueInstall(p.by || 'automatic', 'previous website version');
    remember({ ...p, state: 'rolled-back', error: 'The new version did not start; the previous version is back' });
    fs.rmSync(FILE(), { force: true });
    require('../../core/updater').restart(log);
  } catch (e) { log('[update] ' + e.message); }
}
/** The server listens: the update is done. */
function confirm() {
  const p = read(FILE());
  if (!p || p.state !== 'applied') return null;
  remember({ ...p, state: 'done' });
  fs.rmSync(FILE(), { force: true });
  return p;
}

function status() {
  const ck = db().getSetting('site_update_check', null), inst = installed();
  if (ck && ck.latest) { ck.installed = inst; ck.available = !!ck.latest.sha && ck.latest.sha !== inst.sha; }
  const history = read(HISTORY()) || [];
  const pf = require('../../core/preflight');
  return { applies: true, installed: inst, mode: 'git', packages: { pending: pf.pending(), last: pf.last() }, settings: publicSettings(), check: ck, job: view(), last: db().getSetting('site_update_last', null),
    pending: null, history: history.slice(0, 10).map((h) => ({ state: h.state, from: h.from && h.from.slice(0, 7), to: h.to && h.to.slice(0, 7), at: h.at, error: h.error, by: h.by })),
    can_restore: history.some((h) => h.state === 'done' && h.from) };
}

module.exports = { applies, canAdopt, adopt, linkStatus, dir: ROOT, settings: publicSettings, fullSettings: settings, saveSettings, check, update, restore, applyPending, confirm, status, installed, attach: (x) => { io = x; } };
