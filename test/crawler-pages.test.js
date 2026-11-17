'use strict';
// The crawler: a link that leads to another site (signing in with Google) is not a page of this site, and one page
// under several addresses (a redirect, a canonical address with the public host name) has no duplicate title.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { tmpDir } = require('./helpers');

test('crawler: redirects to other sites, redirects and canonical addresses', async () => {
  process.env.DATA_DIR = tmpDir('crawl');
  const page = (title, extra = '') => `<!doctype html><html lang="nl"><head><title>${title}</title><meta name="viewport" content="width=device-width"><meta name="description" content="x">${extra}</head><body><h1>${title}</h1>`;
  const srv = http.createServer((req, res) => {
    const html = (s) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(s); };
    const u = req.url;
    if (u === '/') return html(page('Home') + '<a href="/login/google?lang=nl">Google</a><a href="/aanmelden/auto">a</a><a href="/aanmelden/motor">m</a><a href="/agenda/auto">ag</a><a href="/agenda">ag</a><a href="/quiz/start" rel="nofollow">start</a></body></html>');
    if (u === '/quiz/start') { res.writeHead(303, { Location: '/quiz/start' }); return res.end(); }
    if (u.startsWith('/login/google')) { res.writeHead(302, { Location: 'https://accounts.example.com/o/oauth2?client=1', 'Content-Type': 'text/html' }); return res.end('<p>Found. Redirecting</p>'); }
    if (u.startsWith('/aanmelden')) return html(page('Aanmelden', '<link rel="canonical" href="https://www.example.nl/aanmelden">') + '</body></html>');
    if (u === '/agenda/auto') { res.writeHead(301, { Location: '/agenda' }); return res.end(); }
    if (u === '/agenda') return html(page('Agenda') + '</body></html>');
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const { crawl } = require('../src/modules/tests/crawler');
    const out = await crawl({ base: `http://127.0.0.1:${srv.address().port}` });
    const at = (p) => out.pages.find((x) => x.path === p);
    const g = at('/login/google?lang=nl');
    assert.ok(g, out.pages.map((x) => x.path).join());
    assert.deepEqual(g.issues, [], 'another site’s page is not checked');
    assert.equal(g.redirect, 'https://accounts.example.com/o/oauth2');
    for (const p of ['/aanmelden/auto', '/aanmelden/motor', '/agenda', '/agenda/auto']) assert.ok(!at(p).issues.some((i) => /Same title/.test(i.text)), p + ': ' + JSON.stringify(at(p).issues));
    assert.ok(!at('/quiz/start'), 'a rel="nofollow" link is not followed');
    assert.equal(out.summary.warnings, 0, JSON.stringify(out.pages.map((x) => [x.path, x.issues])));
  } finally { srv.close(); }
});
