'use strict';
// Tests in the CMS (Admin → Tests): unit tests, functional tests and the crawler, run through the admin API.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, wait } = require('./helpers');

test('tests in the CMS: unit, functional and the crawler finds a broken link', async () => {
  const srv = await startServer({});
  try {
    const admin = client(srv.base); await admin.login();
    const runIt = async (suite) => {
      const r = await admin.post('/admin/api/tests/run', { suite });
      assert.equal(r.status, 202, r.text);
      for (let i = 0; i < 300; i++) { const x = (await admin.get('/admin/api/tests/runs/' + r.json.id)).json.run; if (x.status !== 'running') return x; await wait(200); }
      throw new Error('did not finish');
    };
    const unit = await runIt('unit');
    assert.equal(unit.status, 'pass', JSON.stringify(unit.results.results.filter((t) => t.status !== 'pass')));
    assert.ok(unit.summary.total >= 15);
    const fn = await runIt('functional');
    assert.notEqual(fn.status, 'fail', JSON.stringify(fn.results.results.filter((t) => t.status === 'fail')));
    assert.ok(fn.results.results.find((t) => t.name.startsWith('Forms') || t.group === 'Forms').status === 'pass');

    // a page with a broken link
    const p = (await admin.post('/admin/api/pages', { title: 'Broken links' })).json.page;
    await admin.put(`/admin/api/pages/${p.id}/draft`, { blocks: [{ type: 'richtext', data: { html: '<h2>x</h2><p><a href="/does-not-exist-123">dead</a></p>' } }], force: true });
    assert.equal((await admin.post(`/admin/api/pages/${p.id}/publish`, {})).status, 200);
    const crawl = await runIt('crawler');
    assert.equal(crawl.status, 'fail');
    const page = crawl.results.pages.find((x) => x.path === p.path);
    assert.ok(page, crawl.results.pages.map((x) => x.path).join());
    assert.ok(page.issues.some((i) => i.level === 'error' && i.text === 'Broken link to /does-not-exist-123 (404)'), JSON.stringify(page.issues));
    assert.ok(page.issues.some((i) => i.text === 'No link on the site points to this page'));
    assert.ok(crawl.summary.pages >= 5 && crawl.summary.errors >= 1);
    assert.ok(!crawl.results.pages.some((x) => x.path.startsWith('/admin')), 'the CMS is not crawled');

    const list = (await admin.get('/admin/api/tests')).json;
    assert.deepEqual(list.suites.map((s) => [s.id, s.last.status]), [['unit', 'pass'], ['functional', fn.status], ['crawler', 'fail']]);
    const dl = await admin.get(`/admin/api/tests/runs/${crawl.id}/download`);
    assert.match(dl.headers.get('content-disposition'), /attachment; filename="test-crawler-\d+\.json"/);
    assert.equal((await admin.post('/admin/api/tests/run', { suite: 'nope' })).status, 400);

    const roles = (await admin.get('/admin/api/roles')).json.roles;
    await admin.post('/admin/api/users', { email: 'tests-ed@example.com', role_id: roles.find((x) => x.name === 'Editor').id, hash: await admin.hash('Editor-pass-444') });
    const ed = client(srv.base); await ed.login('tests-ed@example.com', 'Editor-pass-444');
    assert.equal((await ed.post('/admin/api/tests/run', { suite: 'unit' })).status, 403);
  } finally { await srv.stop(); }
});
