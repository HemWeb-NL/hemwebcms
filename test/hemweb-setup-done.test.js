'use strict';
// A site that was set up before it was linked to HemWeb (HEMWEB_SETUP_DONE=1): no setup chat, the AI assistant straight away.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

const LINK = { HEMWEB_URL: 'http://127.0.0.1:9', HEMWEB_SITE_TOKEN: 'site-token-' + 'd'.repeat(24), SETUP_TOKEN: 'setup-token-' + 'e'.repeat(24), HEMWEB_REPORTS: 'off' };

test('HEMWEB_SETUP_DONE=1: the setup with HemWeb counts as finished', { timeout: 120000 }, async () => {
  const srv = await startServer({ ...LINK, HEMWEB_SETUP_DONE: '1' });
  try {
    const admin = client(srv.base); await admin.login();
    const st = await admin.get('/admin/api/hemweb/status');
    assert.equal(st.status, 200);
    assert.deepEqual(st.json, { managed: true, done: true });
    // the setup key no longer opens the tools
    const tools = await fetch(srv.base + '/api/setup/tools', { headers: { Authorization: 'Bearer ' + LINK.SETUP_TOKEN } });
    assert.notEqual(tools.status, 200);
  } finally { await srv.stop(); }
});

test('without it a linked site is still in its setup', { timeout: 120000 }, async () => {
  const srv = await startServer(LINK);
  try {
    const admin = client(srv.base); await admin.login();
    const st = await admin.get('/admin/api/hemweb/status');
    assert.deepEqual(st.json, { managed: true, done: false });
  } finally { await srv.stop(); }
});

test('a setup left open (the wizard closed before "Finish") becomes the AI assistant after a while', { timeout: 120000 }, async () => {
  const srv = await startServer({ ...LINK, HEMWEB_SETUP_LEFT_OPEN_MINUTES: '0' });
  try {
    const admin = client(srv.base); await admin.login();
    const st = await admin.get('/admin/api/hemweb/status');
    assert.deepEqual(st.json, { managed: true, done: true });
    // the assistant is in the menu, and the setup key no longer opens the tools
    const boot = (await admin.get('/admin/api/bootstrap')).json;
    assert.ok(JSON.stringify(boot).includes('"assistant"'), 'Assistant in the admin menu');
    const tools = await fetch(srv.base + '/api/setup/tools', { headers: { Authorization: 'Bearer ' + LINK.SETUP_TOKEN } });
    assert.notEqual(tools.status, 200);
  } finally { await srv.stop(); }
});
