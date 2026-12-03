'use strict';
// Updating Node.js on Windows (System → Node.js): the one-time task must find the service that runs the site, also
// when the CMS is not the service's own process (node-windows: service exe → node wrapper.js → node hemweb.js), stop
// every Node.js process of the site, rebuild the packages of the site and the CMS, and start the service again in any
// case. After the restart the CMS reports whether the new Node.js runs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, tmpDir } = require('./helpers');
const { nodeScript, findService } = require('../src/modules/security/maintenance');

test('the task finds the service through the parent processes and always starts it again', () => {
  const ps = nodeScript({ pid: 4321, root: 'C:\\Sites\\theorie-delft', code: 'C:\\Sites\\hemwebcms', msi: 'C:\\x\\node.msi', version: 'v24.11.1', npmCmd: 'C:\\Program Files\\nodejs\\npm.cmd', modDir: 'C:\\Sites\\theorie-delft\\modules', log: 'C:\\x\\update.log' });
  // the chain of parents, not only the CMS's process and its parent
  assert.match(ps, /\$id = 4321/);
  assert.match(ps, /for \(\$i = 0; \$i -lt 12[^\n]*ParentProcessId/);
  assert.match(ps, /\$chain -contains \$_\.ProcessId/);
  // or the service whose program is in the site's folder (node-windows keeps it in data\windows-service)
  assert.match(ps, /PathName\.ToLower\(\)\.Contains\(\$root\.ToLower\(\)\)/);
  assert.match(ps, /\$root = 'C:\\Sites\\theorie-delft\\'/);
  // no service: nothing is stopped or installed (the site would stay down)
  const none = ps.indexOf("if (-not $svc) { Write-Output 'No Windows service");
  assert.ok(none > 0 && none < ps.indexOf('Stop-Service') && /exit 1 }/.test(ps.slice(none, none + 400)));
  // every Node.js process of the site and the CMS is stopped before the installer runs
  assert.ok(ps.indexOf("Name='node.exe'") < ps.indexOf('msiexec.exe'));
  assert.match(ps, /Contains\(\$code\.ToLower\(\)\)/);
  // the packages of the site and of the CMS are rebuilt for the new Node.js
  assert.match(ps, /Set-Location 'C:\\Sites\\theorie-delft'; & 'C:\\Program Files\\nodejs\\npm\.cmd' rebuild/);
  assert.match(ps, /Set-Location 'C:\\Sites\\hemwebcms'; & 'C:\\Program Files\\nodejs\\npm\.cmd' rebuild/);
  // started again in finally, checked, tried again
  const fin = ps.indexOf('} finally {');
  assert.ok(fin > ps.indexOf('msiexec.exe'));
  assert.match(ps.slice(fin), /for \(\$i = 1; \$i -le 5[\s\S]*Start-Service[\s\S]*WaitForStatus\('Running'[\s\S]*Status -eq 'Running'/);
  assert.match(ps.slice(fin), /schtasks \/Delete \/TN HemwebNodeUpdate/);
  // Windows Installer: switched back on when disabled, started, tried again when it could not be reached (1601) or
  // another installation runs (1618); its own log next to the task's; rebuilt only when Node.js was installed
  const mi = ps.slice(ps.indexOf("Get-Service -Name msiserver"), ps.indexOf('} finally {'));
  assert.match(mi, /StartType -eq 'Disabled'[^\n]*Set-Service -Name msiserver -StartupType Manual/);
  assert.match(mi, /for \(\$a = 1; \$a -le 5; \$a\+\+\) \{\s+try \{ Start-Service -Name msiserver/);
  assert.match(mi, /'\/l\*v', 'C:\\x\\msiexec\.log'/);
  assert.match(mi, /@\(0, 1641, 3010\) -contains \$p\.ExitCode\) \{ \$installed = \$true; break \}/);
  assert.match(mi, /@\(1601, 1618\) -notcontains \$p\.ExitCode\) \{ break \}/);
  assert.ok(mi.indexOf('if ($installed) {') < mi.indexOf('rebuild'), 'no rebuild when nothing was installed');
  assert.match(ps, /rebuild 2>&1 \| ForEach-Object \{ "\$_" \}/, 'npm warnings as plain lines');
  // the same CMS folder twice is rebuilt once
  const one = nodeScript({ pid: 1, root: 'C:\\s', code: 'C:\\s\\', msi: 'a', version: 'v1', npmCmd: 'npm.cmd', modDir: 'm', log: 'l' });
  assert.equal((one.match(/rebuild in /g) || []).length, 1);
  // a service named in the settings comes first; quotes are escaped
  const named = findService({ pid: 1, root: "C:\\it's", service: 'theoriedelft.exe' });
  assert.match(named, /\$svc = Get-Service -Name 'theoriedelft\.exe'/);
  assert.ok(named.indexOf("Get-Service -Name 'theoriedelft.exe'") < named.indexOf('$chain'));
  assert.match(named, /\$root = 'C:\\it''s\\'/);
});

test('after the restart the CMS says whether the new Node.js runs', async () => {
  const dataDir = tmpDir('node-upd');
  const logDir = path.join(dataDir, 'node-update');
  fs.mkdirSync(logDir, { recursive: true });
  fs.writeFileSync(path.join(logDir, 'update.log'), 'Service: theoriedelft.exe\r\nmsiexec exit code 1603\r\nService is running\r\n');
  const last = (node) => ({ kind: 'node', by: 'admin', state: 'done', step: 'Handing over', error: null, started: '2026-11-17T10:00:00Z', finished: '2026-11-17T10:01:00Z', log: 'SHA-256 ok\n', result: { node, restarting: true, log: path.join(logDir, 'update.log') } });
  const plant = async (value) => {
    const srv = await startServer({}, { dataDir }); await srv.stop();
    const Database = require('../src/core/sqlite');
    const db = new Database(path.join(dataDir, 'cms.sqlite'));
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('maintenance_last', JSON.stringify(value));
    db.close();
    return startServer({}, { dataDir });
  };

  // the installation did not work: still the old Node.js, with the task's log
  let srv = await plant(last('v99.0.0'));
  try {
    const admin = client(srv.base); await admin.login();
    const r = (await admin.get('/admin/api/security/maintenance')).json;
    assert.equal(r.last.state, 'failed');
    assert.match(r.last.error, /Node\.js v99\.0\.0 was not installed/);
    assert.match(r.last.log, /msiexec exit code 1603/);
    assert.equal(r.last.result.running, process.version);
    // reported once
    const again = (await admin.get('/admin/api/security/maintenance')).json;
    assert.equal(again.last.result.checked, r.last.result.checked);
  } finally { await srv.stop(); }

  // it worked: the CMS runs on the new version
  srv = await plant(last(process.version));
  try {
    const admin = client(srv.base); await admin.login();
    const r = (await admin.get('/admin/api/security/maintenance')).json;
    assert.equal(r.last.state, 'done');
    assert.equal(r.last.error, null);
    assert.match(r.last.step, new RegExp(`Node\\.js ${process.version.replace(/\./g, '\\.')} runs`));
  } finally { await srv.stop(); }
});

// Linux servers HemWeb set up (bootstrap.sh): the CMS runs as a service user that may not write /usr/local, so npm and
// Node.js updates go through the server's runtime tool (HEMWEB_RUNTIME_TOOL, root through sudo)
test('Linux: the global npm is installed through the runtime tool', { skip: process.platform === 'win32' }, async () => {
  const dir = tmpDir('runtime-tool');
  const args = path.join(dir, 'args.txt'), tool = path.join(dir, 'runtime-run');
  fs.writeFileSync(tool, `#!/bin/sh\necho "$@" >> '${args}'\necho installed\n`);
  fs.chmodSync(tool, 0o755);
  const before = process.env.HEMWEB_RUNTIME_TOOL;
  process.env.HEMWEB_RUNTIME_TOOL = tool;
  try {
    const { installNpm } = require('../src/modules/security/maintenance');
    let out = '';
    const r = await installNpm('10.9.4', (s) => { out += s; });
    assert.equal(r.code, 0);
    assert.equal(fs.readFileSync(args, 'utf8').trim(), 'npm 10.9.4');
    assert.match(out, /installed/);
    // a tool that isn't there: npm itself, as before
    process.env.HEMWEB_RUNTIME_TOOL = path.join(dir, 'missing');
    assert.equal(fs.readFileSync(args, 'utf8').trim().split('\n').length, 1);
  } finally { if (before === undefined) delete process.env.HEMWEB_RUNTIME_TOOL; else process.env.HEMWEB_RUNTIME_TOOL = before; }
});
