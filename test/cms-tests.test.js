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
    assert.notEqual(unit.status, 'fail', JSON.stringify(unit.results.results.filter((t) => t.status === 'fail')));
    assert.ok(unit.summary.total >= 70, 'a complete unit suite');
    assert.ok(unit.results.results.every((t) => t.status !== 'fail'));
    const fn = await runIt('functional');
    assert.notEqual(fn.status, 'fail', JSON.stringify(fn.results.results.filter((t) => t.status === 'fail')));
    assert.ok(fn.summary.total >= 45, 'a complete functional suite');
    // the functional tests clean up after themselves
    const pagesAfter = (await admin.get('/admin/api/pages')).json.tree.length;
    assert.ok(!JSON.stringify((await admin.get('/admin/api/pages')).json).includes('CMS self-test'), 'no test pages left');
    assert.ok(!JSON.stringify((await admin.get('/admin/api/users')).json).includes('cms-self-test'), 'no test users left');
    assert.ok(!JSON.stringify((await admin.get('/admin/api/forms')).json).includes('CMS self-test'), 'no test forms left');
    void pagesAfter;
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
    assert.deepEqual(list.suites.map((s) => [s.id, s.last.status]), [['unit', unit.status], ['functional', fn.status], ['crawler', 'fail']]);
    const dl = await admin.get(`/admin/api/tests/runs/${crawl.id}/download`);
    assert.match(dl.headers.get('content-disposition'), /attachment; filename="test-crawler-\d+\.json"/);
    assert.equal((await admin.post('/admin/api/tests/run', { suite: 'nope' })).status, 400);

    // the complete report: every suite with every test, the broken link among the problems, the packages and security
    const rep = await admin.get('/admin/api/tests/report?lang=en');
    assert.equal(rep.status, 200);
    assert.match(rep.headers.get('content-type'), /text\/html/);
    assert.match(rep.headers.get('content-disposition'), /attachment; filename="test-report-[a-z0-9-]+-\d{4}-\d\d-\d\d\.html"/);
    const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    for (const t of [...unit.results.results, ...fn.results.results]) assert.ok(rep.text.includes(esc(t.name)), t.name);
    assert.match(rep.text, /Broken link to \/does-not-exist-123 \(404\)/);
    assert.match(rep.text, /Packages and security/);
    assert.match(rep.text, /<h1>Test report/);
    assert.match((await admin.get('/admin/api/tests/report?lang=nl')).text, /<h1>Testrapport/);
    const data = (await admin.get('/admin/api/tests/report?format=json')).json;
    assert.deepEqual(data.suites.map((x) => [x.id, x.run.status]), [['unit', unit.status], ['functional', fn.status], ['crawler', 'fail']]);
    assert.equal(data.suites[0].run.results.results.length, unit.results.results.length);
    assert.equal(data.status, 'fail');
    assert.ok(data.problems.some((x) => x.level === 'fail' && x.name === p.path && x.message === 'Broken link to /does-not-exist-123 (404)'));
    assert.ok(Array.isArray(data.security.checks) && data.versions.cms.version);
    assert.ok(data.history.length >= 3);

    const roles = (await admin.get('/admin/api/roles')).json.roles;
    await admin.post('/admin/api/users', { email: 'tests-ed@example.com', role_id: roles.find((x) => x.name === 'Editor').id, hash: await admin.hash('Editor-pass-444') });
    const ed = client(srv.base); await ed.login('tests-ed@example.com', 'Editor-pass-444');
    assert.equal((await ed.post('/admin/api/tests/run', { suite: 'unit' })).status, 403);
    assert.equal((await ed.get('/admin/api/tests/report')).status, 403);
  } finally { await srv.stop(); }
});
