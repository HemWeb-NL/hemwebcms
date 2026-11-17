'use strict';
// One button for the full test suite (Tests → Run the full test suite): every suite after the other on the server,
// with the progress of the whole run and of the running suite for the progress bars.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, wait } = require('./helpers');

test('the full test suite: one request runs every suite, with progress', async () => {
  const srv = await startServer({});
  try {
    const admin = client(srv.base); await admin.login();
    const start = await admin.post('/admin/api/tests/run-all', {});
    assert.equal(start.status, 202, start.text);
    assert.equal((await admin.post('/admin/api/tests/run-all', {})).status, 409, 'not twice at the same time');
    const seen = [];
    let r;
    for (let i = 0; i < 900; i++) {
      r = (await admin.get('/admin/api/tests')).json;
      if (!r.all && !r.running) break;
      if (r.all) {
        assert.deepEqual(r.all.suites, r.suites.map((s) => s.id));
        assert.equal(r.all.names.length, r.all.suites.length);
        seen.push(r.all.pct);
      }
      if (r.running) assert.ok(r.running.pct >= 0 && r.running.pct < 1, String(r.running.pct));
      await wait(150);
    }
    assert.ok(seen.length >= 2, 'the progress was seen while it ran');
    assert.ok(seen.every((p) => p >= 0 && p < 1));
    assert.ok(seen.some((p, i) => i && p > seen[0]), 'the progress grows');
    assert.ok(seen.every((p, i) => !i || p >= seen[i - 1] - 0.001), 'and never goes back: ' + seen.join());
    for (const s of r.suites) assert.ok(s.last && s.last.by === 'Administrator' && s.last.status !== 'running', s.id);
  } finally { await srv.stop(); }
});

test('progress of a suite: tests, the crawler and suites that do not know their total', () => {
  const { fraction } = require('../src/modules/tests');
  assert.equal(fraction({ done: 5, total: 10 }), 0.5);
  assert.equal(fraction({ done: 10, total: 10 }), 0.99, 'never 100% while it runs');
  assert.equal(fraction({ done: 30, files: 10, file: 4 }, 120), 0.25, 'node tests: against how many there were last time');
  assert.equal(fraction({ done: 30, files: 10, file: 4 }, 0), 0.35, 'or the test files started');
  assert.equal(fraction({ step: 'pages', done: 50 }, 100), 0.375);
  assert.equal(fraction({ step: 'files', done: 5, total: 10 }), 0.825);
  assert.equal(fraction({ step: 'external links', done: 10, total: 10 }), 0.99);
  assert.equal(fraction(null), 0);
});
