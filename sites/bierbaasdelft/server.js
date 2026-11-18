'use strict';
// Bier Baas Delft: start the site on HemWeb CMS. This folder is the site (its data/, modules/ and .env); the CMS is
// the checkout two folders up. Run: node sites/bierbaasdelft/server.js  (or: npm run start:bierbaas)
const path = require('path');
process.env.HEMWEB_ROOT = process.env.HEMWEB_ROOT || __dirname;
process.env.HEMWEB_CODE_DIR = process.env.HEMWEB_CODE_DIR || path.join(__dirname, '..', '..');
require(path.join(process.env.HEMWEB_CODE_DIR, 'server.js'));
