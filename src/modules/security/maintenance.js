'use strict';
/*
 * Maintenance from the CMS (Security → Maintenance, permission system.update). Every task is a job with a live log.
 *
 *  fix      Updates packages until npm audit finds no vulnerabilities (at most 4 rounds): npm audit fix, and with
 *           "major" also npm audit fix --force. For the CMS and for every custom module. Before a change the package
 *           files are backed up; when the packages no longer load afterwards, the backup is put back. Custom modules
 *           are built again (npm run build) and reloaded. The CMS itself needs a restart to use the new packages.
 *  npm      npm install -g npm@latest (the newest npm that supports this Node.js).
 *  node     Windows: downloads the newest Node.js LTS installer from nodejs.org, checks its SHA-256, and hands over to
 *           a one-time scheduled task (as SYSTEM) that stops the service, installs Node.js, rebuilds the packages of
 *           the site and the CMS for it (npm rebuild) and starts the service again, also when a step failed (see
 *           nodeScript). Linux (a server HemWeb set up, HEMWEB_RUNTIME_TOOL): the server's runtime tool (root, through
 *           sudo) downloads the official build, checks its SHA-256, installs it, rebuilds and restarts the services
 *           (systemd). After the restart the CMS reports whether the new Node.js runs. Elsewhere: shows what to run.
 *           npm likewise: Linux installs the global npm through the runtime tool (the service user may not).
 *  rebuild  npm rebuild (native packages such as the database driver) and the build step of every custom module.
 *  restart  Saves open documents and stops; the Windows service (or systemd, pm2, NSSM …) starts the CMS again.
 *           Without a service manager the CMS starts a new copy of itself first (HEMWEB_SELF_RESTART=1 or when
 *           not on Windows and not supervised).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const config = require('../../core/config');
const db = require('../../core/db');
const { npm } = require('./npm');
const packaged = require('../../core/packaged');

const MOD_DIR = () => path.join(config.ROOT, 'modules');
const CODE_DIR = path.resolve(__dirname, '..', '..', '..');   // the CMS's own folder (next to the site's, or the same)
const BACKUPS = () => path.join(config.DATA_DIR, 'package-backups');
const WIN = process.platform === 'win32';
// Linux, on a server HemWeb set up (bootstrap.sh): the runtime tool, a small wrapper that starts the root tool
// /opt/hemweb/tools/runtime through sudo ("node <version>", "npm <version|latest>"); the CMS runs as a service user
// that may not write /usr/local itself
const runtimeTool = () => { const t = String(process.env.HEMWEB_RUNTIME_TOOL || '').trim(); return !WIN && t && fs.existsSync(t) ? t : null; };
function runTool(args, log = () => {}, timeout = 15 * 60e3) {
  return new Promise((resolve) => {
    const child = spawn(runtimeTool(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const on = (b) => { out += b; log(String(b)); };
    child.stdout.on('data', on); child.stderr.on('data', on);
    const timer = setTimeout(() => child.kill(), timeout);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: 1, out: out + e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}
// the global npm of this version (or latest): Linux through the runtime tool, otherwise npm itself
async function installNpm(version, log = () => {}) {
  if (runtimeTool()) return runTool(['npm', String(version)], log, 10 * 60e3);
  return npm(['install', '-g', `npm@${version}`, '--no-audit', '--no-fund'], config.ROOT, 10 * 60e3, log);
}
let job = null;

function newJob(kind, by) {
  if (job && !job.finished) throw Object.assign(new Error('Another maintenance task is running'), { status: 409 });
  job = { id: crypto.randomBytes(6).toString('hex'), kind, by, state: 'running', step: 'starting', log: '', started: new Date().toISOString(), finished: null, error: null, result: null, restart: false };
  return job;
}
const add = (s) => { if (!job) return; job.log += s; if (job.log.length > 400e3) job.log = job.log.slice(-200e3); };
// pct: how far the task is (0…1) for the progress bar; tasks that cannot tell show a moving bar
const step = (s, pct) => { if (job) { job.step = s; if (pct !== undefined) job.pct = pct; add(`\n▸ ${s}\n`); } };
function finish(state, result, error) {
  job.state = state; job.result = result || null; job.error = error || null; job.finished = new Date().toISOString();
  db.setSetting('maintenance_last', { kind: job.kind, by: job.by, state, step: job.step, error: job.error, result: job.result, started: job.started, finished: job.finished, log: job.log.slice(-30000) });
}
const view = () => job && { id: job.id, kind: job.kind, by: job.by, state: job.state, step: job.step, pct: job.finished ? (job.state === 'failed' ? job.pct ?? null : 1) : job.pct ?? null, started: job.started, finished: job.finished, error: job.error, result: job.result, log: job.log.slice(-20000), restart: job.restart };

// ---------- versions ----------
let latestCache = null;
async function versions() {
  const npmVersion = ((await npm(['-v'], config.ROOT, 20e3)).out || '').trim().split('\n').pop();
  if (!latestCache || Date.now() - latestCache.at > 6 * 3600e3) {
    // tests: the newest versions as the test says (HEMWEB_TEST_NODE_LATEST, HEMWEB_TEST_NPM_LATEST), never the network
    if (process.env.NODE_ENV === 'test') latestCache = { at: 0, node: process.env.HEMWEB_TEST_NODE_LATEST ? { version: process.env.HEMWEB_TEST_NODE_LATEST, lts: 'Test' } : null, npm: process.env.HEMWEB_TEST_NPM_LATEST || null }; else {
    const out = { at: Date.now(), node: null, npm: null };
    try {
      const list = await (await fetch('https://nodejs.org/dist/index.json', { signal: AbortSignal.timeout(10e3) })).json();
      const lts = list.find((r) => r.lts);
      const sameLine = list.find((r) => r.lts && r.version.split('.')[0] === process.version.split('.')[0]);
      out.node = { version: lts.version, lts: lts.lts, same_line: sameLine ? sameLine.version : null };
    } catch {}
    try { out.npm = ((await npm(['view', 'npm', 'version'], config.ROOT, 30e3)).out || '').trim().split('\n').pop() || null; } catch {}
    latestCache = out;
    }
  }
  const newer = (a, b) => { const x = String(a || '').replace(/^v/, '').split('.').map(Number), y = String(b || '').replace(/^v/, '').split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) > (y[i] || 0)) return true; if ((x[i] || 0) < (y[i] || 0)) return false; } return false; };
  return {
    node: { current: process.version, latest: latestCache.node && latestCache.node.version, latest_name: latestCache.node && latestCache.node.lts, update: !!(latestCache.node && newer(latestCache.node.version, process.version)) },
    npm: { current: npmVersion || null, latest: latestCache.npm, update: !!(latestCache.npm && npmVersion && newer(latestCache.npm, npmVersion)) },
    platform: process.platform, can_update_node: !packaged.kind() && (WIN || Boolean(runtimeTool())), service: supervised(),
    packaged: packaged.kind() || null, packaged_how: packaged.how() || null,
    last: checkNodeUpdate(), job: view(),
  };
}
// after the restart of a Node.js update: did the new Node.js start? (the task's log is added to the last task)
function checkNodeUpdate() {
  const last = db.getSetting('maintenance_last', null);
  if (!last || last.kind !== 'node' || !last.result || !last.result.restarting || last.result.checked) return last;
  if (job && job.kind === 'node') return last;   // still the process that started it: the task has not run yet
  let log = '';
  try { log = fs.readFileSync(last.result.log || path.join(config.DATA_DIR, 'node-update', 'update.log'), 'utf8').replace(/\r/g, '').slice(-8000); } catch {}
  const ok = process.version === last.result.node;
  const out = { ...last, state: ok ? 'done' : 'failed', step: ok ? `Node.js ${process.version} runs` : 'Node.js was not updated',
    error: ok ? null : `Node.js ${last.result.node} was not installed: the CMS runs on ${process.version}. The log of the installation is below.`,
    result: { ...last.result, checked: new Date().toISOString(), running: process.version }, log: (last.log || '') + (log ? `\n▸ The installation (data/node-update/update.log)\n${log}` : '') };
  db.setSetting('maintenance_last', out);
  return out;
}
function supervised() {
  if (process.env.HEMWEB_SELF_RESTART === '1') return null;
  // (said by whoever starts the CMS: also on Windows, e.g. a test that stands in for the service)
  if (process.env.HEMWEB_SUPERVISED === '1') return 'service';
  if (WIN) return 'Windows service';
  if (process.env.INVOCATION_ID) return 'systemd';
  if (process.env.pm_id !== undefined) return 'pm2';
  if (process.env.HEMWEB_SUPERVISED === '1') return 'service';
  return null;
}

// ---------- packages ----------
function scopes() {
  // a site that is a project of its own next to the CMS (modules/updates/site.js): the CMS's own folder, and the site's
  const own = (() => { try { return require('../updates/site').applies(); } catch { return false; } })();
  const siteDir = own ? require('../updates/site').dir() : null;
  const siteName = () => { try { return JSON.parse(fs.readFileSync(path.join(siteDir, 'package.json'), 'utf8')).name || 'Website'; } catch { return 'Website'; } };
  const out = own ? [{ id: 'cms', name: 'HemWeb CMS', dir: path.resolve(__dirname, '..', '..', '..') }, { id: 'site', name: siteName(), dir: siteDir }]
    : [{ id: 'cms', name: 'HemWeb CMS', dir: config.ROOT }];
  try { for (const m of fs.readdirSync(MOD_DIR())) if (fs.existsSync(path.join(MOD_DIR(), m, 'package.json'))) out.push({ id: 'module:' + m, module: m, name: m, dir: path.join(MOD_DIR(), m) }); } catch {}
  return out.filter((s) => fs.existsSync(path.join(s.dir, 'package.json')));
}
function backup(s) {
  const dir = path.join(BACKUPS(), `${s.id.replace(/[^a-z0-9-]/gi, '_')}-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['package.json', 'package-lock.json']) if (fs.existsSync(path.join(s.dir, f))) fs.copyFileSync(path.join(s.dir, f), path.join(dir, f));
  // keep the last five per part
  try { const prefix = s.id.replace(/[^a-z0-9-]/gi, '_') + '-'; const old = fs.readdirSync(BACKUPS()).filter((f) => f.startsWith(prefix)).sort().slice(0, -5); for (const f of old) fs.rmSync(path.join(BACKUPS(), f), { recursive: true, force: true }); } catch {}
  return dir;
}
async function restore(s, dir) {
  add(`Putting the previous package files back for ${s.name}\n`);
  for (const f of ['package.json', 'package-lock.json']) if (fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(dir, f), path.join(s.dir, f));
  await npm(s.id === 'site' ? ['install', '--ignore-scripts', '--no-audit', '--no-fund'] : s.id === 'cms' ? ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'] : ['install', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'], s.dir, 15 * 60e3, add);
}
async function auditCount(s) {
  const r = await npm(['audit', '--omit=dev', '--json'], s.dir, 4 * 60e3);
  let rep = null; try { rep = JSON.parse(r.out.slice(r.out.indexOf('{'))); } catch {}
  if (!rep || (rep.error && !rep.vulnerabilities)) return { error: (rep && rep.error && (rep.error.summary || rep.error.code)) || 'npm audit did not answer' };
  const names = Object.keys(rep.vulnerabilities || {});
  return { total: names.length, names, report: rep };
}
// the CMS's packages must still load (and the database driver must work) with this Node.js
function verifyCms(dir) {
  const code = `const r=require('module').createRequire(${JSON.stringify(path.join(dir, 'package.json'))});
const pkg=r('./package.json');for(const n of Object.keys(pkg.dependencies||{})){try{r(n)}catch(e){const msg=String(e&&e.message||e);if(!(e&&e.code==='ERR_PACKAGE_PATH_NOT_EXPORTED')&&!/Cannot find module '(@fontsource|@vercel)/.test(msg)&&!(e instanceof ReferenceError&&/\\b(window|document|self|navigator|location)\\b is not defined/.test(msg))&&!/only supported on|not supported on this platform/i.test(msg)){console.error(n+': '+msg);process.exit(2)}}}
try{const D=r('./src/core/sqlite.js');const d=new D(':memory:');d.prepare('select 1').get();d.close()}catch(e){if(!(e&&e.code==='MODULE_NOT_FOUND')){console.error('SQLite: '+e.message);process.exit(3)}}
try{if(pkg.dependencies&&pkg.dependencies['better-sqlite3']){const D=r('better-sqlite3');const d=new D(':memory:');d.prepare('select 1').get();d.close()}}catch(e){console.error('better-sqlite3: '+e.message);process.exit(3)}`;
  const r = spawnSync(process.execPath, ['-e', code], { cwd: dir, encoding: 'utf8', timeout: 60e3 });
  return r.status === 0 ? null : (r.stderr || r.error?.message || 'the packages do not load').trim().split('\n').slice(0, 4).join('\n');
}
async function rebuildModule(s) {
  const pkg = JSON.parse(fs.readFileSync(path.join(s.dir, 'package.json'), 'utf8'));
  if (pkg.scripts && pkg.scripts.build) {
    add(`$ npm run build (${s.name})\n`);
    const b = await npm(['run', 'build'], s.dir, 25 * 60e3, add);
    if (b.code !== 0) throw new Error(`The build of ${s.name} failed`);
  }
  const mods = require('../../core/modules');
  const loaded = mods.loadRuntime(s.module);
  const app = loaded.module && loaded.module.app;
  if (app) { add(`Starting the app of ${s.name} again\n`); await require('../hemweb/apps').startApp(s.module, app, { wait: true, log: add }); }
}

async function fixPackages({ major = false, restart = false, by } = {}) {
  newJob('fix', by);
  (async () => {
    const summary = [];
    let cmsChanged = false;
    for (const s of scopes()) {
      step(`Checking ${s.name}`);
      let a = await auditCount(s);
      if (a.error) { summary.push({ name: s.name, status: 'error', error: a.error }); add(a.error + '\n'); continue; }
      if (!a.total) { summary.push({ name: s.name, status: 'ok', before: 0, after: 0 }); add('No known vulnerabilities\n'); continue; }
      const before = a.total, saved = backup(s);
      let rounds = 0, changed = false;
      while (a.total && rounds < 4) {
        rounds++;
        const force = major && rounds >= 2;   // first the safe updates, then (if allowed) major versions
        step(`${s.name}: updating packages (round ${rounds}${force ? ', also major versions' : ''})`);
        const args = ['audit', 'fix', '--omit=dev', '--no-fund', ...(s.id === 'cms' || s.id === 'site' ? [] : ['--ignore-scripts']), ...(force ? ['--force'] : [])];
        add(`$ npm ${args.join(' ')}\n`);
        await npm(args, s.dir, 15 * 60e3, add);
        const next = await auditCount(s);
        if (next.error) { add(next.error + '\n'); break; }
        changed = true;
        const progress = next.total < a.total;
        a = next;
        add(`${a.total} vulnerable package(s) left\n`);
        if (!progress && (!major || force)) break;
      }
      // check that it still works; otherwise back to the backup
      try {
        if (s.id === 'cms' || s.id === 'site') {
          step(`Checking that the packages of ${s.name} still load`);
          const bad = verifyCms(s.dir);
          if (bad) { add(bad + '\n'); await restore(s, saved); summary.push({ name: s.name, status: 'restored', before, after: before, error: 'The updated packages did not load, so the previous ones are back: ' + bad }); continue; }
          cmsChanged = cmsChanged || changed;
        } else if (changed) {
          step(`${s.name}: building and reloading`);
          await rebuildModule(s);
        }
      } catch (e) {
        add(e.message + '\n');
        await restore(s, saved);
        try { if (s.module) await rebuildModule(s); } catch {}
        summary.push({ name: s.name, status: 'restored', before, after: before, error: e.message + ' — the previous packages are back' });
        continue;
      }
      const left = a.total ? Object.entries(a.report.vulnerabilities || {}).map(([n, v]) => `${n} (${v.severity}${v.fixAvailable ? (v.fixAvailable.isSemVerMajor ? ', needs a major update' : '') : ', no fix published yet'})`) : [];
      summary.push({ name: s.name, status: a.total ? 'partly' : 'fixed', before, after: a.total || 0, remaining: left });
    }
    // the security report shows the new state
    try { await require('./index').audit({ by: by || 'maintenance' }); } catch {}
    const result = { scopes: summary, restart_needed: cmsChanged };
    const bad = summary.some((x) => x.status === 'partly' || x.status === 'restored' || x.status === 'error');
    step(bad ? 'Done, but not everything could be fixed' : 'Done');
    finish(bad ? 'warn' : 'done', result);
    if (cmsChanged && restart) setTimeout(() => restartServer(by), 1500);
  })().catch((e) => finish('failed', null, e.message));
  return view();
}

async function rebuild({ restart = true, by } = {}) {
  newJob('rebuild', by);
  (async () => {
    const out = [];
    for (const s of scopes()) {
      if (s.id === 'cms' || s.id === 'site') {
        step('Rebuilding the native packages of the CMS (npm rebuild)');
        const r = await npm(['rebuild'], s.dir, 20 * 60e3, add);
        if (r.code !== 0) throw new Error('npm rebuild failed');
        const bad = verifyCms(s.dir);
        if (bad) throw new Error('The CMS packages do not load after the rebuild: ' + bad);
        out.push({ name: s.name, status: 'rebuilt' });
      } else {
        step(`${s.name}: building and reloading`);
        try { await rebuildModule(s); out.push({ name: s.name, status: 'rebuilt' }); } catch (e) { add(e.message + '\n'); out.push({ name: s.name, status: 'error', error: e.message }); }
      }
    }
    step('Done');
    finish(out.some((x) => x.status === 'error') ? 'warn' : 'done', { scopes: out, restart_needed: true });
    if (restart) setTimeout(() => restartServer(by), 1500);
  })().catch((e) => finish('failed', null, e.message));
  return view();
}

async function updateNpm({ by } = {}) {
  newJob('npm', by);
  (async () => {
    step('Installing the newest npm for this Node.js', 0.2);
    const r = await installNpm('latest', add);
    if (r.code !== 0) {
      const why = /EBADENGINE|engine/i.test(r.out) ? 'The newest npm needs a newer Node.js: update Node.js first.' : /EACCES|EPERM/i.test(r.out) ? 'The service account may not change the global npm (no permission).' : 'npm could not be updated.';
      return finish('failed', null, why);
    }
    latestCache = null;
    step('Done', 1); finish('done', { npm: ((await npm(['-v'], config.ROOT, 20e3)).out || '').trim() });
  })().catch((e) => finish('failed', null, e.message));
  return view();
}

/*
 * The script of the one-time task that installs Node.js. The CMS often does not run as the service's own process:
 * node-windows runs  service exe (WinSW) → node wrapper.js → node hemweb.js,  so the service is found by walking up
 * from the CMS's process to every parent (or by HEMWEB_SERVICE_NAME, or a service whose command names the site's
 * folder). The service is stopped with every Node.js process of the site (the installer cannot replace node.exe while
 * one runs), and started again whatever happens (finally), checked, and started once more when it does not run.
 */
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
// PowerShell that sets $root (the site's folder, ending in \) and $svc (the service that runs this site, or $null)
function findService({ pid, root, service }) {
  return `$root = ${q(String(root).replace(/[\\/]+$/, '') + '\\')}
$svc = $null
${service ? `$svc = Get-Service -Name ${q(service)} -ErrorAction SilentlyContinue` : ''}
if (-not $svc) {
  # the CMS's process and all its parents
  $chain = @(); $id = ${Number(pid)}
  for ($i = 0; $i -lt 12 -and $id; $i++) { $chain += $id; $pr = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue; if (-not $pr) { break }; $id = $pr.ParentProcessId }
  $w = Get-CimInstance Win32_Service | Where-Object { $_.ProcessId -and ($chain -contains $_.ProcessId) } | Select-Object -First 1
  if (-not $w) { $w = Get-CimInstance Win32_Service | Where-Object { $_.PathName -and $_.PathName.ToLower().Contains($root.ToLower()) } | Select-Object -First 1 }
  if ($w) { $svc = Get-Service -Name $w.Name }
}`;
}
function nodeScript({ pid, root, code = root, msi, version, npmCmd, modDir, log, service, msiLog = String(log).replace(/[^\\/]*$/, 'msiexec.log') }) {
  return `$ErrorActionPreference = 'Continue'
Start-Transcript -Path ${q(log)} -Force
${findService({ pid, root, service })}
if (-not $svc) { Write-Output 'No Windows service runs this site: Node.js is not installed now (the site would stay stopped). Install the site as a service, or update Node.js by hand.'; schtasks /Delete /TN HemwebNodeUpdate /F | Out-Null; Stop-Transcript; exit 1 }
Write-Output "Service: $($svc.Name)"
try {
  Write-Output "Stopping service $($svc.Name)"
  Stop-Service -Name $svc.Name -Force -ErrorAction Continue
  try { $svc.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(60)) } catch { Write-Output 'The service did not stop within a minute' }
  $code = ${q(String(code).replace(/[\\/]+$/, '') + '\\')}
  # Node.js processes of the site and the CMS that are still there (the wrapper, the CMS, tests)
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ProcessId -eq ${Number(pid)} -or ($_.CommandLine -and ($_.CommandLine.ToLower().Contains($root.ToLower()) -or $_.CommandLine.ToLower().Contains($code.ToLower()))) } | ForEach-Object { Write-Output "Stopping node.exe $($_.ProcessId)"; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 3
  Write-Output 'Installing Node.js ${version}'
  # (npm's warnings on stderr as plain lines: PowerShell 5 would show them as errors)
  # the Windows Installer service must run (msiexec 1601: it could not be reached): switched back on when it was
  # disabled, started, and restarted when msiexec could not reach it; 1618 (another installation runs): wait
  $mi = Get-Service -Name msiserver -ErrorAction SilentlyContinue
  if ($mi -and $mi.StartType -eq 'Disabled') { Write-Output 'Windows Installer was disabled: set to start manually'; Set-Service -Name msiserver -StartupType Manual }
  $installed = $false
  for ($a = 1; $a -le 5; $a++) {
    try { Start-Service -Name msiserver -ErrorAction Stop; (Get-Service -Name msiserver).WaitForStatus('Running', [TimeSpan]::FromSeconds(30)) } catch { Write-Output "Windows Installer did not start: $($_.Exception.Message)" }
    $p = Start-Process msiexec.exe -ArgumentList '/i', ${q(msi)}, '/qn', '/norestart', '/l*v', ${q(msiLog)} -Wait -PassThru
    Write-Output "msiexec exit code $($p.ExitCode) (attempt $a)"
    if (@(0, 1641, 3010) -contains $p.ExitCode) { $installed = $true; break }
    if (@(1601, 1618) -notcontains $p.ExitCode) { break }
    if ($p.ExitCode -eq 1601) { Write-Output 'Restarting Windows Installer'; Stop-Service -Name msiserver -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 20
  }
  if ($installed) {
    # native packages for the new Node.js: the site's, the CMS's (when it is a folder of its own) and the modules'
${[...new Set([root, code].map((d) => String(d).replace(/[\\/]+$/, '')))].map((d) => `    Write-Output ${q('npm rebuild in ' + d)}; Set-Location ${q(d)}; & ${q(npmCmd)} rebuild 2>&1 | ForEach-Object { "$_" }`).join('\n')}
    Get-ChildItem -Path ${q(modDir)} -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path (Join-Path $_.FullName 'package.json') } | ForEach-Object { Set-Location $_.FullName; & ${q(npmCmd)} rebuild 2>&1 | ForEach-Object { "$_" } }
  } else { Write-Output ${q("Node.js was not installed; the installer's own log: " + msiLog)} }
} finally {
  # the site is started again, also when something above failed
  for ($i = 1; $i -le 5; $i++) {
    Write-Output "Starting service $($svc.Name) (attempt $i)"
    Start-Service -Name $svc.Name -ErrorAction Continue
    try { $svc.WaitForStatus('Running', [TimeSpan]::FromSeconds(30)) } catch {}
    $svc.Refresh()
    if ($svc.Status -eq 'Running') { Write-Output 'Service is running'; break }
    Start-Sleep -Seconds 5
  }
  schtasks /Delete /TN HemwebNodeUpdate /F | Out-Null
  Stop-Transcript
}
`;
}

// Windows: installer from nodejs.org, checked, installed by a one-time SYSTEM task outside the service
async function updateNode({ by } = {}) {
  newJob('node', by);
  (async () => {
    // tests never install Node.js on the machine that runs them (continuous integration runs them on the server)
    if (process.env.NODE_ENV === 'test') {
      step('Not installed in a test');
      return finish('failed', null, 'Node.js is not installed during tests (the Windows installer is skipped).');
    }
    if (!WIN && !runtimeTool()) {
      step('Node.js is updated outside the CMS on this server');
      return finish('failed', null, 'Automatic Node.js updates are available on Windows servers and on Linux servers HemWeb set up. Here, update Node.js with the system\'s package manager (for example nvm install --lts, or apt), then use "Rebuild" in the CMS.');
    }
    step('Looking up the newest Node.js LTS', 0.03);
    const list = await (await fetch('https://nodejs.org/dist/index.json', { signal: AbortSignal.timeout(15e3) })).json();
    const lts = list.find((r) => r.lts);
    if (!lts) throw new Error('nodejs.org did not answer');
    if (lts.version === process.version) { step('Node.js is up to date'); return finish('done', { node: process.version, unchanged: true }); }
    if (!WIN) {
      // Linux: the runtime tool checks the version, then a one-time systemd unit (outside this service) downloads the
      // official build, checks its SHA-256, installs it, rebuilds the packages and restarts the site's services
      step(`Handing Node.js ${lts.version} to the server (download → check → install → npm rebuild → restart)`, 0.5);
      const r = await runTool(['node', lts.version], add, 60e3);
      if (r.code !== 0) throw new Error('The server could not start the Node.js update: ' + r.out.trim().split('\n').pop());
      finish('done', { node: lts.version, restarting: true, log: '/var/log/hemweb-runtime.log' });
      job.restart = true;
      return;
    }
    const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'ia32' ? 'x86' : 'x64';
    const file = `node-${lts.version}-${arch}.msi`, base = `https://nodejs.org/dist/${lts.version}/`;
    step(`Downloading ${file}`, 0.1);
    const sums = await (await fetch(base + 'SHASUMS256.txt', { signal: AbortSignal.timeout(30e3) })).text();
    const want = (sums.split('\n').find((l) => l.trim().endsWith(' ' + file)) || '').split(/\s+/)[0];
    if (!/^[0-9a-f]{64}$/.test(want)) throw new Error('No checksum for ' + file);
    const buf = Buffer.from(await (await fetch(base + file, { signal: AbortSignal.timeout(10 * 60e3) })).arrayBuffer());
    const got = crypto.createHash('sha256').update(buf).digest('hex');
    if (got !== want) throw new Error('The download does not match its SHA-256 checksum; nothing was installed');
    add(`SHA-256 ok (${got})\n`);
    const work = path.join(config.DATA_DIR, 'node-update'); fs.mkdirSync(work, { recursive: true });
    const msi = path.join(work, file); fs.writeFileSync(msi, buf);
    step('Finding the Windows service of this site', 0.7);
    const found = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `${findService({ pid: process.pid, root: config.ROOT, service: process.env.HEMWEB_SERVICE_NAME })}\nif ($svc) { $svc.Name }`], { encoding: 'utf8', windowsHide: true, timeout: 60e3 });
    const name = String(found.stdout || '').trim().split(/\r?\n/).pop();
    if (!name) throw new Error('No Windows service runs this site, so nothing would start it again after the installation. Install the site as a Windows service (or set HEMWEB_SERVICE_NAME), or update Node.js by hand.');
    add(`Service: ${name}\n`);
    const npmCmd = path.join(path.dirname(process.execPath), 'npm.cmd');
    const log = path.join(work, 'update.log');
    const ps = nodeScript({ pid: process.pid, root: config.ROOT, code: CODE_DIR, msi, version: lts.version, npmCmd, modDir: MOD_DIR(), log, service: name });
    const script = path.join(work, 'update-node.ps1'); fs.writeFileSync(script, ps);
    step('Handing over to a one-time Windows task (stop service → install → npm rebuild → start service)', 0.8);
    const tr = `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${script}"`;
    const c = spawnSync('schtasks', ['/Create', '/TN', 'HemwebNodeUpdate', '/TR', tr, '/SC', 'ONCE', '/ST', '23:59', '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/F'], { encoding: 'utf8', windowsHide: true });
    add((c.stdout || '') + (c.stderr || ''));
    if (c.status !== 0) throw new Error('Could not create the Windows task (the service needs administrator rights)');
    finish('done', { node: lts.version, restarting: true, log });
    job.restart = true;
    const r = spawnSync('schtasks', ['/Run', '/TN', 'HemwebNodeUpdate'], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) { job.restart = false; finish('failed', null, 'Could not start the Windows task: ' + (r.stderr || r.stdout)); }
  })().catch((e) => finish('failed', null, e.message));
  return view();
}

// ---------- restart ----------
function restartServer(by) {
  try { require('../../core/security').audit('server_restart', { detail: `by ${by || 'maintenance'}` }); } catch {}
  if (job) job.restart = true;
  if (!supervised()) {
    // no service manager: start a new copy that waits for the port, then stop
    const out = fs.openSync(path.join(config.DATA_DIR, 'restart.log'), 'a');
    const child = spawn(process.execPath, process.argv.slice(1), { cwd: process.cwd(), env: { ...process.env, HEMWEB_WAIT_FOR_PORT: '1' }, detached: true, stdio: ['ignore', out, out], windowsHide: true });
    child.unref();
    setTimeout(() => process.emit('hemweb:restart', 0), 300);
  } else {
    // the service starts the CMS again: a non-zero exit code also restarts services that only restart after a failure
    setTimeout(() => process.emit('hemweb:restart', Number(process.env.HEMWEB_RESTART_EXIT_CODE || 1)), 300);
  }
  return { restarting: true, by: supervised() || 'a new copy of the CMS' };
}

module.exports = { versions, fixPackages, rebuild, updateNpm, updateNode, restartServer, view, verifyCms, nodeScript, findService, installNpm };
