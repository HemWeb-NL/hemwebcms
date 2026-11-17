'use strict';
// The admin's files: their addresses carry a version that changes with the files (also within one CMS version, after a
// git pull), so browsers never keep an old copy of the admin.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, tmpDir, TARGET } = require('./helpers');

test('admin files: a new version address when a file changes', async () => {
  const pub = tmpDir('pub');
  fs.cpSync(path.join(TARGET, 'public'), pub, { recursive: true });
  const dataDir = tmpDir('data');
  const versionOf = async () => {
    const srv = await startServer({ PUBLIC_DIR: pub }, { dataDir });
    try {
      const html = await (await fetch(srv.base + '/admin')).text();
      const vs = [...html.matchAll(/\/admin\/assets\/[\w.-]+\?v=([^"]+)"/g)].map((m) => m[1]);
      assert.ok(vs.length >= 5);
      assert.equal(new Set(vs).size, 1, 'one version for all');
      assert.match(vs[0], /^\d+\.\d+\.\d+.*-[0-9a-f]{10}$/);
      assert.equal((await fetch(srv.base + '/admin/assets/screens.js?v=' + vs[0])).status, 200);
      return vs[0];
    } finally { await srv.stop(); }
  };
  const v1 = await versionOf();
  assert.equal(await versionOf(), v1, 'the same files: the same version');
  fs.appendFileSync(path.join(pub, 'admin', 'screens.js'), '\n// changed\n');
  assert.notEqual(await versionOf(), v1, 'a changed file: a new version');
});
