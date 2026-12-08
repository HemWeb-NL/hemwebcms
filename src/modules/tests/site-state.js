'use strict';
// Where the site stands, for the tests: a fresh CMS before its setup wizard ran (src/modules/setup: no users yet) has no
// administrator and no home page, and a live site that shows HemWeb's landing page ("coming soon", hemweb/publish.js)
// answers every address with it. Tests that need what isn't there yet are skipped with the reason, not failed: on
// zoekly.com and zoekly.nl (built on their test sites, not set up yet) the monitor showed dozens of failures (8 Dec 2026).
const db = () => require('../../core/db');

function notSetUp() {
  try { return db().get().prepare('SELECT COUNT(*) c FROM users').get().c === 0 && !db().getSetting('setup_complete', false); } catch { return false; }
}
function landingOn() {
  try { return Boolean(require('../hemweb/publish').landingOn()); } catch { return false; }
}
const NOT_SET_UP = 'The site is not set up yet (open /admin to run the setup wizard): there is no administrator and no home page to test yet';
const LANDING = 'The landing page ("coming soon") answers every address until the site is published';
const skip = (message) => Object.assign(new Error(message), { skip: true });

module.exports = { notSetUp, landingOn, NOT_SET_UP, LANDING, skip };
