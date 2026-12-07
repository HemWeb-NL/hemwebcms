'use strict';
// git and the GitHub API for the updates of the CMS (index.js) and of the site (site.js)
//
// Access to a private repository, either:
//   a deploy key   (preferred) an SSH key that GitHub ties to exactly one repository, read-only, without an expiry date.
//                  HemWeb makes one per site and repository and hands it to the site (report.js, command "deploy-key");
//                  it can also be pasted or made under System → CMS updates → Settings. git then uses SSH
//                  (git@github.com:owner/repo.git) with only that key; the key is kept encrypted in the database
//                  and written to <DATA_DIR>/ssh/ (readable by the CMS only) while git runs.
//   an access token (fine-grained, Contents: read), over HTTPS.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const err = (status, message) => Object.assign(new Error(message), { status });
const github = (repo) => { const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(repo || ''); return m && { owner: m[1], name: m[2] }; };

// ---------- deploy keys ----------
// https://github.com/owner/repo(.git) → git@github.com:owner/repo.git (a deploy key only works over SSH)
const sshUrl = (repo) => { const g = github(repo); return g ? `git@github.com:${g.owner}/${g.name}.git` : repo; };
// a key pasted into a one-line field loses its line breaks: put them back
function normKey(k) {
  const m = /-----BEGIN ([A-Z ]*PRIVATE KEY)-----([\s\S]*?)-----END \1-----/.exec(String(k || ''));
  if (!m) return String(k || '').trim();
  const body = m[2].replace(/\s+/g, '');
  return `-----BEGIN ${m[1]}-----\n${body.match(/.{1,64}/g).join('\n')}\n-----END ${m[1]}-----\n`;
}
const isKey = (k) => /^-----BEGIN ([A-Z]+ )?PRIVATE KEY-----[\s\S]+-----END ([A-Z]+ )?PRIVATE KEY-----\s*$/.test(String(k || '').trim());
// the key as a file for ssh (only while the CMS runs; the database has it encrypted)
function keyFile(key) {
  const dir = path.join(require('../../core/config').DATA_DIR, 'ssh');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, crypto.createHash('sha256').update(key).digest('hex').slice(0, 16) + '.key');
  if (!fs.existsSync(file)) fs.writeFileSync(file, String(key).trim().replace(/\r\n/g, '\n') + '\n', { mode: 0o600 });
  return { file, known: path.join(dir, 'known_hosts') };
}
// the public half in OpenSSH form ("ssh-rsa AAAA… comment") and its SHA256 fingerprint, to add to GitHub; null for
// a key Node cannot read (an OpenSSH-format key still works for git)
function publicKey(key, comment = 'hemweb-cms') {
  try {
    const jwk = crypto.createPublicKey(crypto.createPrivateKey(String(key).trim())).export({ format: 'jwk' });
    const str = (b) => { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); return Buffer.concat([l, b]); };
    const mpint = (b64) => { let b = Buffer.from(b64, 'base64url'); if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]); return str(b); };
    let type, blob;
    if (jwk.kty === 'RSA') { type = 'ssh-rsa'; blob = Buffer.concat([str(Buffer.from(type)), mpint(jwk.e), mpint(jwk.n)]); }
    else if (jwk.kty === 'OKP' && jwk.crv === 'Ed25519') { type = 'ssh-ed25519'; blob = Buffer.concat([str(Buffer.from(type)), str(Buffer.from(jwk.x, 'base64url'))]); }
    else return null;
    return { line: `${type} ${blob.toString('base64')} ${comment}`, fingerprint: 'SHA256:' + crypto.createHash('sha256').update(blob).digest('base64').replace(/=+$/, '') };
  } catch { return null; }
}
// a new deploy key (RSA 3072, PEM: every OpenSSH reads it)
function newKey() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
  return privateKey.export({ type: 'pkcs1', format: 'pem' });
}
// a deploy key from .env: the key itself, or the path of a key file
const envKey = (v) => { if (!v) return ''; if (isKey(v)) return String(v).replace(/\\n/g, '\n'); try { return fs.readFileSync(v, 'utf8'); } catch { return ''; } };

// git with the token or the deploy key in its environment (never on the command line or in a URL)
function gitEnv(token, key) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GCM_INTERACTIVE: 'never' };
  if (key) {
    const k = keyFile(key), q = (p) => `'${p.replace(/\\/g, '/').replace(/'/g, '')}'`;
    // a post-quantum key exchange first when this server's ssh has one (GitHub offers them): what git fetches can't be
    // decrypted later with a quantum computer (core/pqc.js)
    const kex = require('../../core/pqc').sshKexOption();
    env.GIT_SSH_COMMAND = `ssh -i ${q(k.file)} -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=${q(k.known)}${kex ? ' ' + kex : ''}`;
  } else if (token) Object.assign(env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: 'Authorization: Basic ' + Buffer.from('x-access-token:' + token).toString('base64') });
  return env;
}
// with a deploy key, GitHub addresses in the arguments are used over SSH
function git(args, { cwd, token, key, log, timeout = 10 * 60e3 } = {}) {
  if (key) args = args.map((a) => (github(a) ? sshUrl(a) : a));
  return new Promise((resolve) => {
    const child = spawn('git', args, { cwd, env: gitEnv(token, key), windowsHide: true });
    let out = '';
    const add = (x) => { const t = x.toString(); out += t; if (log) log(t.replace(/(Authorization: )\S+ \S+/gi, '$1***')); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const t = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: e.message, missing: e.code === 'ENOENT' }); });
    child.on('close', (code) => { clearTimeout(t); resolve({ code, out }); });
  });
}
async function gh(pathname, token) {
  const r = await fetch('https://api.github.com' + pathname, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'HemwebCMS-updater', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, signal: AbortSignal.timeout(20e3) });
  if (r.status === 404 || r.status === 401) throw err(400, 'The repository could not be read: check the address and the access token');
  if (!r.ok) throw err(502, `GitHub answered ${r.status}`);
  return r;
}

// npm writes package-lock.json on the server (the install after an update, "Fix vulnerabilities", another npm
// version), and git then refuses to pull over it. Before an update that copy is set aside (backupDir) and git's
// version is put back; the packages are installed again afterwards. Returns the files that were put back.
const NPM_FILES = /^(package-lock\.json|npm-shrinkwrap\.json)$/;
async function restoreNpmFiles(cwd, { backupDir, log } = {}) {
  const st = await git(['status', '--porcelain', '--untracked-files=no'], { cwd });
  if (st.code !== 0) return [];
  const files = st.out.split('\n').filter((l) => /^.M|^M./.test(l)).map((l) => l.slice(3).trim()).filter((f) => NPM_FILES.test(f));
  const done = [];
  for (const f of files) {
    if (backupDir) {
      try { fs.mkdirSync(backupDir, { recursive: true }); fs.copyFileSync(path.join(cwd, f), path.join(backupDir, `${f.replace(/\.json$/, '')}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)); } catch { /* the copy is a courtesy */ }
    }
    if ((await git(['checkout', '--', f], { cwd })).code === 0) {
      done.push(f);
      if (log) log(`${f} was changed on this server by npm: ${backupDir ? 'a copy is kept in ' + backupDir + ', ' : ''}the version from git is used and the packages are installed again.\n`);
    }
  }
  return done;
}

module.exports = { err, github, gitEnv, git, gh, sshUrl, isKey, normKey, publicKey, newKey, envKey, keyFile, restoreNpmFiles, NPM_FILES };
