'use strict';
// HemWeb CMS entry point. The folder containing this file is the site root (data/, themes/, modules/, .env).
process.env.HEMWEB_ROOT = process.env.HEMWEB_ROOT || __dirname;
// "publish to live" (a site with test and live): the test site's snapshot becomes this site, before anything is loaded
require('./src/modules/hemweb/publish').applyPending();
// a CMS update prepared in the CMS (System → CMS updates) is put in place first, before anything is loaded
require('./src/core/updater').applyPending();
// packages an update changed are installed now, before anything loads them (src/core/preflight.js)
require('./src/core/preflight').run(undefined, { root: __dirname });
require('./src/app').start().catch((e) => {
  console.error('\n[hemweb] Could not start:', e.message, '\n');
  process.exit(1);
});
