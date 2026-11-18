'use strict';
// Automatic updates: a commit that failed is not tested again for nothing, but it is when what it was tested with
// changed. The website is tested on the CMS: when a website commit failed together with a CMS commit (the CMS's own
// test failed), it is tested again once a newer CMS was installed, or together with a new CMS commit.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir('ci-retest');
const db = require('../src/core/db');
db.get().exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)');

// the website and the CMS as git checkouts with a newer commit (no git, no network)
const latest = { site: 'a'.repeat(40), cms: 'b'.repeat(40) };
const stub = (file, exports) => { const f = require.resolve(file); require.cache[f] = { id: f, filename: f, loaded: true, exports }; };
stub('../src/modules/updates/site', { applies: () => true, check: async () => ({ available: true, latest: { sha: latest.site, message: 'Site' } }) });
stub('../src/modules/updates/index', { status: () => ({ mode: 'git' }), check: async () => ({ available: true, latest: { sha: latest.cms, message: 'CMS' } }) });
const ci = require('../src/modules/updates/ci');
const log = () => { const c = { text: '', log: (s) => { c.text += s; } }; return c; };
const set = (v) => db.setSetting('ci_state', v);

test('a failed website commit is tested again when the CMS changed, not otherwise', async () => {
  db.setSetting('ci', { enabled: true, deploy: true, runtime: false });
  const failedTogether = { tested_at: '2026-11-18T11:31:40.151Z', status: 'fail', run: 132 };

  // failed together with CMS 1, nothing changed since: neither is tested again
  set({ site: { tested: latest.site, ...failedTogether }, cms: { tested: latest.cms, ...failedTogether } });
  let c = log(), plan = await ci.look(c, false);
  assert.deepEqual(Object.keys(plan), []);
  assert.match(c.text, /Website: aaaaaaa was tested already \(failed\)/);

  // a new CMS commit (the cause was the CMS's test): the website commit is tested again along with it
  set({ site: { tested: latest.site, ...failedTogether }, cms: { tested: 'c'.repeat(40), ...failedTogether } });
  c = log(); plan = await ci.look(c, false);
  assert.deepEqual(Object.keys(plan).sort(), ['cms', 'site']);
  assert.equal(plan.site.sha, latest.site);
  assert.equal(plan.site.passed, false);
  assert.match(c.text, /Website: aaaaaaa failed before; tested again with the new CMS/);

  // the fixed CMS was tested on its own and installed after the failure: the website commit is tested again
  set({ site: { tested: latest.site, ...failedTogether }, cms: { tested: latest.cms, status: 'pass', run: 133, tested_at: '2026-11-18T11:58:08.964Z', deployed: latest.cms, deployed_at: '2026-11-18T11:58:09.980Z' } });
  c = log(); plan = await ci.look(c, false);
  assert.deepEqual(Object.keys(plan), ['site']);
  assert.match(c.text, /Website: aaaaaaa failed before; the CMS was installed since, so it is tested again/);

  // tested again after that and still failing: not again (until something new)
  set({ site: { tested: latest.site, status: 'fail', run: 134, tested_at: '2026-11-18T12:10:00.000Z' }, cms: { tested: latest.cms, status: 'pass', tested_at: '2026-11-18T11:58:08.964Z', deployed: latest.cms, deployed_at: '2026-11-18T11:58:09.980Z' } });
  c = log(); plan = await ci.look(c, false);
  assert.deepEqual(Object.keys(plan), []);

  // the CMS's own failure is retried only for Node.js, not for a new website commit
  set({ site: { tested: 'd'.repeat(40), status: 'pass', tested_at: '2026-11-18T10:00:00.000Z' }, cms: { tested: latest.cms, ...failedTogether } });
  c = log(); plan = await ci.look(c, false);
  assert.deepEqual(Object.keys(plan), ['site']);
  db.close();
});
