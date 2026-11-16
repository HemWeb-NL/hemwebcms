'use strict';
// git and the GitHub API for the updates of the CMS (index.js) and of the site (site.js)
const { spawn } = require('child_process');

const err = (status, message) => Object.assign(new Error(message), { status });
const github = (repo) => { const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(repo || ''); return m && { owner: m[1], name: m[2] }; };

// git with the token in its environment (never on the command line or in a URL)
function gitEnv(token) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GCM_INTERACTIVE: 'never' };
  if (token) Object.assign(env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: 'Authorization: Basic ' + Buffer.from('x-access-token:' + token).toString('base64') });
  return env;
}
function git(args, { cwd, token, log, timeout = 10 * 60e3 } = {}) {
  return new Promise((resolve) => {
    const child = spawn('git', args, { cwd, env: gitEnv(token), windowsHide: true });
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

module.exports = { err, github, gitEnv, git, gh };
