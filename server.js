'use strict';
// HemWeb CMS entry point. The folder containing this file is the site root (data/, themes/, modules/, .env).
process.env.HEMWEB_ROOT = process.env.HEMWEB_ROOT || __dirname;
// "publish to live" (a site with test and live): the test site's snapshot becomes this site, before anything is loaded
require('./src/modules/hemweb/publish').applyPending();
// a CMS update prepared in the CMS (System → CMS updates) is put in place first, before anything is loaded
require('./src/core/updater').applyPending();
// packages an update changed are installed now, before anything loads them (src/core/preflight.js)
require('./src/core/preflight').run(undefined, { root: __dirname });
// HTTPS of its own when the site's .env says HTTPS=on (src/core/https.js): Let's Encrypt and own certificates, plain
// HTTP beside it for the challenges and the redirect. Off: plain HTTP on PORT, for a proxy or tunnel in front.
require('./src/app').start({ serve: (app) => require('./src/core/https').serve(app) }).catch((e) => {
  console.error('\n[hemweb] Could not start:', e.message, '\n');
  process.exit(1);
});
