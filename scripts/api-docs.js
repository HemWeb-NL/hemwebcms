#!/usr/bin/env node
'use strict';
/*
 * Brings docs/api/endpoints.json up to date with the admin API: starts the CMS from its source in a temporary folder,
 * asks it for every route and the request fields the handlers read (GET /admin/api/developer/inventory), and merges
 * that into the file:
 *   - a new route gets an entry with empty summaries (write them: "en" and "nl"), a removed route is taken out;
 *   - fields found in the code are added to "query" / "body"; fields written by hand stay;
 *   - every module of the XMS gets an entry under "modules" (a name and a description in both languages).
 *
 *   node scripts/api-docs.js           update the file and list what still needs a description
 *   node scripts/api-docs.js --check   change nothing; exit 1 when the file is out of date or a summary is missing
 *                                      (test/api-docs.test.js does the same)
 */
const fs = require('fs');
const path = require('path');
const { startServer, client } = require('../test/helpers');

const FILE = path.join(__dirname, '..', 'docs', 'api', 'endpoints.json');

function merge(current, inventory) {
  const out = { modules: { ...(current.modules || {}) }, routes: {} };
  const builtIn = new Set(inventory.builtIn.concat('core'));
  const seen = new Set();
  for (const r of inventory.routes) {
    if (!builtIn.has(r.module)) continue;
    const key = `${r.method} ${r.path}`;
    seen.add(key);
    const was = (current.routes || {})[key] || {};
    const union = (a, b) => [...new Set([...(a || []), ...(b || [])])].sort();
    out.routes[key] = { module: r.module, en: was.en || '', nl: was.nl || '', ...(was.details ? { details: was.details } : {}),
      query: union(was.query, r.query), body: r.method === 'GET' ? [] : union(was.body, r.body), ...(was.fields ? { fields: was.fields } : {}) };
    if (!out.modules[r.module]) out.modules[r.module] = { name: { en: '', nl: '' }, en: '', nl: '' };
  }
  const removed = Object.keys(current.routes || {}).filter((k) => !seen.has(k));
  for (const m of Object.keys(out.modules)) if (!Object.values(out.routes).some((r) => r.module === m)) delete out.modules[m];
  // sorted by module, then path, then method: a stable file to compare
  const order = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
  out.routes = Object.fromEntries(Object.entries(out.routes).sort(([a, x], [b, y]) => x.module.localeCompare(y.module) || a.split(' ')[1].localeCompare(b.split(' ')[1]) || order.indexOf(a.split(' ')[0]) - order.indexOf(b.split(' ')[0])));
  out.modules = Object.fromEntries(Object.entries(out.modules).sort(([a], [b]) => a.localeCompare(b)));
  const missing = [
    ...Object.entries(out.routes).filter(([, r]) => !r.en || !r.nl).map(([k]) => k),
    ...Object.entries(out.modules).filter(([, m]) => !m.en || !m.nl || !m.name || !m.name.en || !m.name.nl).map(([k]) => `module ${k}`),
  ];
  return { out, removed, missing };
}

async function inventory() {
  const s = await startServer({ HEMWEB_TESTS_NIGHTLY: '0' });
  try {
    const c = client(s.base);
    await c.login();
    const r = await c.get('/admin/api/developer/inventory');
    if (r.status !== 200) throw new Error(`inventory: ${r.status} ${r.text}`);
    return r.json;
  } finally { await s.stop(); }
}

if (require.main === module) {
  (async () => {
    const check = process.argv.includes('--check');
    const current = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { modules: {}, routes: {} };
    const { out, removed, missing } = merge(current, await inventory());
    const text = JSON.stringify(out, null, 1) + '\n';
    const changed = text !== (fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : '');
    console.log(`${Object.keys(out.routes).length} routes in ${Object.keys(out.modules).length} modules${removed.length ? `; removed: ${removed.join(', ')}` : ''}`);
    if (missing.length) console.log(`Without a description (${missing.length}):\n  ${missing.join('\n  ')}`);
    if (check) { if (changed) console.log('docs/api/endpoints.json is out of date: run node scripts/api-docs.js'); process.exit(changed || missing.length ? 1 : 0); }
    if (changed) { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, text); console.log('Written: docs/api/endpoints.json'); }
  })().catch((e) => { console.error(e); process.exit(1); });
}
module.exports = { merge, inventory, FILE };
