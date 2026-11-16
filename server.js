'use strict';
// Hemweb CMS entry point. The folder containing this file is the site root (data/, themes/, modules/, .env).
process.env.HEMWEB_ROOT = process.env.HEMWEB_ROOT || __dirname;
// a CMS update prepared in the CMS (System → CMS updates) is put in place first, before anything is loaded
require('./src/core/updater').applyPending();
require('./src/app').start().catch((e) => {
  console.error('\n[hemweb] Could not start:', e.message, '\n');
  process.exit(1);
});
