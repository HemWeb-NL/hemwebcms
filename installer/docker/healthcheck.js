'use strict';
// Docker's health check of HemWeb XMS: the admin answers (any status below 500) on the port the site listens on.
// With HTTPS the plain HTTP listener (HTTP_PORT) serves a name without a certificate, such as 127.0.0.1, as it is.
const fs = require('fs');
const http = require('http');

const env = {};
try {
  for (const line of fs.readFileSync('/site/.env', 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch { /* no .env yet: the defaults */ }
const on = (v) => /^(1|on|yes|true)$/i.test(String(v || ''));
const port = on(env.HTTPS) ? Number(env.HTTP_PORT || 80) : Number(process.env.PORT || env.PORT || 3000);

const req = http.get({ host: '127.0.0.1', port, path: '/admin/', timeout: 8000 }, (res) => {
  res.resume();
  process.exit(res.statusCode < 500 ? 0 : 1);
});
req.on('timeout', () => { req.destroy(); process.exit(1); });
req.on('error', () => process.exit(1));
