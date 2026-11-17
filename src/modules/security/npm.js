'use strict';
// Runs npm (or, in tests, the script in HEMWEB_NPM that stands in for it) with the server's own network and
// npm settings (proxy, certificates, registry) and a time limit. Resolves { code, out }; log(text) gets the output live.
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const config = require('../../core/config');

const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const NET_ENV = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(https?_proxy|no_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR|npm_config_\w+)$/i.test(k)));
const env = () => ({ ...NET_ENV(), PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, HOME: process.env.HOME || os.homedir(), USERPROFILE: process.env.USERPROFILE, APPDATA: process.env.APPDATA,
  LOCALAPPDATA: process.env.LOCALAPPDATA, ProgramFiles: process.env.ProgramFiles, TEMP: os.tmpdir(), TMP: os.tmpdir(),
  npm_config_cache: path.join(config.DATA_DIR, 'npm-cache'), npm_config_update_notifier: 'false', npm_config_fund: 'false' });

function npm(args, cwd, timeout = 4 * 60e3, log) {
  const fake = process.env.HEMWEB_NPM;
  // the npm that belongs to this Node.js, so a newer Node.js uses its own npm
  const cmd = fake ? process.execPath : NPM, all = fake ? [fake, ...args] : args;
  return new Promise((resolve) => {
    const child = spawn(cmd, all, { cwd, windowsHide: true, shell: !fake && process.platform === 'win32', env: fake ? { ...env(), HEMWEB_FAKE_NPM_STATE: process.env.HEMWEB_FAKE_NPM_STATE || '', HEMWEB_TEST_NPM_LATEST: process.env.HEMWEB_TEST_NPM_LATEST || '' } : env() });
    let out = '';
    const add = (x) => { const t = x.toString(); out += t; if (out.length > 8e6) child.kill(); if (log) log(t); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const t = setTimeout(() => { add(`\n[stopped after ${Math.round(timeout / 60e3)} minutes]\n`); child.kill('SIGKILL'); }, timeout);
    child.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: e.message }); });
    child.on('close', (code) => { clearTimeout(t); resolve({ code, out }); });
  });
}
module.exports = { npm, env };
