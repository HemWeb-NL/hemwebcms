'use strict';
// Stands in for npm in test/security-report.test.js:
//   install --package-lock-only   writes a lock file
//   audit --json                  one vulnerability in the module "shopx" until "audit fix" ran there
//   audit fix                     marks the folder as fixed
//   -v, view npm version, rebuild, run build, install, ls   answer like npm
//   install name@1.2.3 …          puts those packages in ./node_modules (each exports { name, version })
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2), [cmd] = args;
const here = process.cwd();
// npm's own version: 10.9.0, or what "install -g npm@x" put in HEMWEB_FAKE_NPM_STATE (continuous integration's npm update)
const state = process.env.HEMWEB_FAKE_NPM_STATE;
if (cmd === '-v') { console.log((state && fs.existsSync(state) && fs.readFileSync(state, 'utf8')) || '10.9.0'); process.exit(0); }
if (cmd === 'install' && args.includes('-g') && state) { const v = (args.find((a) => a.startsWith('npm@')) || 'npm@latest').slice(4); fs.writeFileSync(state, v === 'latest' ? (process.env.HEMWEB_TEST_NPM_LATEST || '11.6.2') : v); process.exit(0); }
if (cmd === 'ls') process.exit(0);
if (cmd === 'view') { console.log('11.6.2'); process.exit(0); }
if (cmd === 'run' && args[1] === 'build' && fs.existsSync(path.join(here, 'build', 'build.js'))) {
  const r = require('child_process').spawnSync(process.execPath, [path.join(here, 'build', 'build.js')], { cwd: here, stdio: 'inherit' });
  process.exit(r.status);
}
if (cmd === 'rebuild' || cmd === 'run' || cmd === 'ci') { console.log(`${cmd} ok`); process.exit(0); }
// install name@version …: a package of that name and version, which exports { name, version }
if (cmd === 'install' && args.slice(1).some((a) => !a.startsWith('-'))) {
  for (const spec of args.slice(1).filter((a) => !a.startsWith('-'))) {
    const at = spec.lastIndexOf('@'), name = at > 0 ? spec.slice(0, at) : spec, version = at > 0 ? spec.slice(at + 1) : '1.0.0';
    const d = path.join(here, 'node_modules', name);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name, version, main: 'index.js' }));
    fs.writeFileSync(path.join(d, 'index.js'), `module.exports = ${JSON.stringify({ name, version })};\n`);
  }
  process.exit(0);
}
if (cmd === 'install') { if (args.includes('--package-lock-only')) fs.writeFileSync(path.join(here, 'package-lock.json'), '{"lockfileVersion":3}'); process.exit(0); }
if (cmd === 'audit' && args[1] === 'fix') { fs.writeFileSync(path.join(here, '.fixed'), '1'); console.log('fixed 1 package'); process.exit(0); }
if (cmd === 'audit') {
  const vulnerable = path.basename(here) === 'shopx' && !fs.existsSync(path.join(here, '.fixed'));
  const vulnerabilities = vulnerable ? {
    'left-pad': { name: 'left-pad', severity: 'high', isDirect: true, range: '<1.3.1', fixAvailable: { name: 'left-pad', version: '1.3.1', isSemVerMajor: false },
      via: [{ source: 1, name: 'left-pad', title: 'Prototype pollution in left-pad', url: 'https://github.com/advisories/GHSA-test-0001', severity: 'high', range: '<1.3.1' }] },
  } : {};
  const n = Object.keys(vulnerabilities).length;
  process.stdout.write(JSON.stringify({ auditReportVersion: 2, vulnerabilities, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: n, critical: 0, total: n } } }));
  process.exit(n ? 1 : 0);
}
process.exit(2);
