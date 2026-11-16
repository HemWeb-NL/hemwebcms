'use strict';
// Hemweb CMS entry point. The folder containing this file is the site root (data/, themes/, modules/, .env).
process.env.HEMWEB_ROOT = process.env.HEMWEB_ROOT || __dirname;
require('./src/app').start().catch((e) => {
  console.error('\n[hemweb] Could not start:', e.message, '\n');
  process.exit(1);
});
