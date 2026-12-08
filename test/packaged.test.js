'use strict';
// A CMS installed with an installer (HEMWEB_PACKAGED=deb | msi | docker): the installer brings the program files and
// Node.js and replaces them with its next version, so the CMS never updates itself, never installs Node.js or npm and
// never changes its packages; it says how this install is updated instead.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

test('core/packaged: only the known installers count', () => {
  const P = require('../src/core/packaged');
  const was = process.env.HEMWEB_PACKAGED;
  try {
    for (const k of ['deb', 'msi', 'docker', ' Docker ']) { process.env.HEMWEB_PACKAGED = k; assert.equal(P.kind(), k.trim().toLowerCase()); assert.ok(P.how().length > 20); }
    for (const k of ['', 'yes', 'snap']) { process.env.HEMWEB_PACKAGED = k; assert.equal(P.kind(), ''); assert.equal(P.how(), ''); }
  } finally { if (was === undefined) delete process.env.HEMWEB_PACKAGED; else process.env.HEMWEB_PACKAGED = was; }
});

let srv, admin;
before(async () => {
  srv = await startServer({ HEMWEB_PACKAGED: 'docker', HEMWEB_SUPERVISED: '1' });
  admin = client(srv.base); await admin.login();
});
after(() => srv.stop());

test('CMS updates: says how the install is updated, and does not install or restore', async () => {
  const u = (await admin.get('/admin/api/updates')).json;
  assert.equal(u.mode, 'packaged');
  assert.equal(u.packaged, 'docker');
  assert.match(u.packaged_how, /install\.sh --update/);
  assert.equal(u.can_restore, false);
  const r = await admin.post('/admin/api/updates/install', {});
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Docker/);
  assert.equal((await admin.post('/admin/api/updates/restore', {})).status, 400);
});

test('maintenance: no Node.js, npm or package changes; restarting still works through the supervisor', async () => {
  const m = (await admin.get('/admin/api/security/maintenance')).json;
  assert.equal(m.packaged, 'docker');
  assert.equal(m.can_update_node, false);
  assert.equal(m.service, 'service');
  for (const k of ['fix', 'rebuild', 'npm', 'node']) {
    const r = await admin.post('/admin/api/security/maintenance/' + k, {});
    assert.equal(r.status, 400, k);
    assert.match(r.json.error, /Docker/, k);
  }
});

test('automatic updates leave the CMS and Node.js to the installer', async () => {
  const c = (await admin.get('/admin/api/updates/ci')).json;
  assert.ok(Array.isArray(c.targets), JSON.stringify(c));
  assert.ok(!c.targets.includes('cms') && !c.targets.includes('runtime'), JSON.stringify(c.targets));
});
