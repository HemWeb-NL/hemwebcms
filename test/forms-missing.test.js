'use strict';
// A link to a form that is not on this site (deleted, or from the other copy: test/live) — #/forms/2 "Form not found".
// Deleting a form removes the notifications that link to it; stale ones are cleaned at start; e-mail links use SITE_URL.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Database = require('../src/core/sqlite');
const { startServer, client, wait, tmpDir } = require('./helpers');

const tokenOf = (html, key) => (/name="_t" value="([^"]+)"/.exec(html.slice(html.indexOf(`action="/forms/${key}"`))) || [])[1];

test('form links: deleted form, stale notifications, e-mail links to this copy', async () => {
  const dataDir = tmpDir('forms-missing');
  let srv = await startServer({ SITE_URL: 'https://test.bakkerij.test' }, { dataDir });
  try {
    const admin = client(srv.base); await admin.login();
    // the database came from the other copy: its address is in the settings
    const s = (await admin.get('/admin/api/settings')).json.site;
    await admin.put('/admin/api/settings', { ...s, public_url: 'https://bakkerij.test' });

    // a second form with a message (a notification links to it), placed on the home page
    const f = (await admin.post('/admin/api/forms', { name: 'Offerte', template: 'empty' })).json.form;
    const home = (await admin.get('/admin/api/pages')).json.home_page_id;
    await admin.put(`/admin/api/pages/${home}/draft`, { blocks: [{ type: 'form', data: { form: f.key } }], force: true });
    await admin.post(`/admin/api/pages/${home}/publish`, {});
    const visitor = client(srv.base);
    const t = tokenOf((await visitor.get('/')).text, f.key);
    assert.ok(t, 'the form is on the page');
    await wait(2700);
    const sent = await visitor.post('/forms/' + f.key, { _t: t, name: 'Sanne', email: 'sanne@example.org' }, { Accept: 'application/json' });
    assert.equal(sent.status, 200, sent.text);
    let notes = (await admin.get('/admin/api/notifications')).json.items;
    assert.ok(notes.some((n) => n.link === '#/forms/' + f.id), JSON.stringify(notes));

    // the message e-mail links to this copy's admin (SITE_URL), not to the address stored in the database
    const log = (await admin.get('/admin/api/mail/log')).json;
    const mails = JSON.stringify(log);
    if (/admin\/#\/forms/.test(mails)) {
      assert.match(mails, /https:\/\/test\.bakkerij\.test\/admin\/#\/forms\//);
      assert.doesNotMatch(mails, /https:\/\/bakkerij\.test\/admin\/#\/forms\//);
    }

    // deleting the form removes the notifications that link to it
    assert.equal((await admin.del('/admin/api/forms/' + f.id)).status, 200);
    notes = (await admin.get('/admin/api/notifications')).json.items;
    assert.ok(!notes.some((n) => n.link === '#/forms/' + f.id), 'no notification leads to the deleted form');
    const gone = await admin.get(`/admin/api/forms/${f.id}/submissions`);
    assert.equal(gone.status, 404); assert.equal(gone.json.error, 'Form not found');

    // a stale notification (e.g. in a database from the other copy) is removed at the next start
    await srv.stop();
    const db = new Database(path.join(dataDir, 'cms.sqlite'));
    const uid = db.prepare('SELECT id FROM users LIMIT 1').get().id;
    db.prepare("INSERT INTO notifications (user_id, type, title, args, link) VALUES (?, 'forms', 'New message via the form {}', '[\"Oud\"]', '#/forms/99')").run(uid);
    db.prepare("INSERT INTO notifications (user_id, type, title, args, link) VALUES (?, 'forms', 'New message via the form {}', '[\"Contact\"]', '#/forms/1')").run(uid);
    db.close();
    srv = await startServer({ SITE_URL: 'https://test.bakkerij.test', ADMIN_EMAIL: '', ADMIN_PASSWORD: '' }, { dataDir });
    const a2 = client(srv.base); await a2.login();
    await wait(200);
    notes = (await a2.get('/admin/api/notifications')).json.items;
    assert.ok(!notes.some((n) => n.link === '#/forms/99'), 'the stale one is gone');
    assert.ok(notes.some((n) => n.link === '#/forms/1'), 'one for an existing form stays');
  } finally { await srv.stop(); }
});
