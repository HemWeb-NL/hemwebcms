'use strict';
// The full backup (System → Backups): the data folder as one ZIP: the database (a consistent copy), uploaded images
// and files; not the backups, work folders or caches. The ZIP is read back here with a small reader of its own.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { startServer, client, tmpDir, wait } = require('./helpers');

// a ZIP reader: { name: Buffer } from the central directory (also ZIP64 sizes)
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end > 0, 'end of central directory');
  let n = buf.readUInt16LE(end + 10), at = buf.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < n; i++) {
    assert.equal(buf.readUInt32LE(at), 0x02014b50);
    const method = buf.readUInt16LE(at + 10), crc = buf.readUInt32LE(at + 16), csize = buf.readUInt32LE(at + 20), nl = buf.readUInt16LE(at + 28), xl = buf.readUInt16LE(at + 30), cl = buf.readUInt16LE(at + 32), off = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nl).toString('utf8');
    const lnl = buf.readUInt16LE(off + 26), lxl = buf.readUInt16LE(off + 28);
    assert.equal(buf.readUInt32LE(off + 14), crc, name + ': the local header has the checksum');
    const data = buf.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
    out[name] = method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
    assert.equal(zlib.crc32 ? zlib.crc32(out[name]) : crc, crc, name + ': checksum');
    at += 46 + nl + xl + cl;
  }
  return out;
}

test('full backup: the data folder as a ZIP, with a consistent copy of the database', async () => {
  const dataDir = tmpDir('fb-data');
  const srv = await startServer({}, { dataDir });
  try {
    const admin = client(srv.base); await admin.login();
    // uploaded files, and folders that are left out
    fs.mkdirSync(path.join(dataDir, 'uploads', 'docs'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'uploads', 'docs', 'prijslijst €.txt'), 'tekst '.repeat(5000));
    const photo = Buffer.alloc(300000, 7); fs.writeFileSync(path.join(dataDir, 'uploads', 'foto.jpg'), photo);
    fs.mkdirSync(path.join(dataDir, 'ci', 'cms'), { recursive: true }); fs.writeFileSync(path.join(dataDir, 'ci', 'cms', 'x.js'), 'x');
    fs.mkdirSync(path.join(dataDir, 'npm-cache'), { recursive: true }); fs.writeFileSync(path.join(dataDir, 'npm-cache', 'y'), 'y');
    // something in the database just before the backup
    assert.equal((await admin.put('/admin/api/settings', { tagline: 'Gemaakt voor de back-up' })).status, 200);

    assert.equal((await admin.post('/admin/api/system/full-backup', {})).status, 202);
    assert.equal((await admin.post('/admin/api/system/full-backup', {})).status, 409, 'one at a time');
    let job, pcts = [];
    for (let i = 0; i < 300; i++) { job = (await admin.get('/admin/api/system/full-backup')).json.job; pcts.push(job.pct); if (job.finished) break; await wait(100); }
    assert.equal(job.state, 'done', job.error);
    assert.ok(pcts.every((x) => x >= 0 && x <= 1));
    const sys = (await admin.get('/admin/api/system')).json;
    assert.equal(sys.full.items[0].file, job.file);
    assert.match(job.file, /-full-\d{4}-\d\d-\d\dT[\d-]+\.zip$/);

    const dl = await fetch(srv.base + `/admin/api/system/full-backups/${encodeURIComponent(job.file)}`, { headers: { Cookie: admin.cookieHeader(), 'User-Agent': admin.ua } });
    assert.equal(dl.status, 200);
    const files = unzip(Buffer.from(await dl.arrayBuffer()));
    const names = Object.keys(files);
    const dataName = path.basename(dataDir);
    const find = (end) => names.find((n) => n.endsWith(end));
    assert.equal(files[find('uploads/docs/prijslijst €.txt')].toString(), 'tekst '.repeat(5000));
    assert.deepEqual(files[find('uploads/foto.jpg')], photo);
    assert.ok(!names.some((n) => /\/(ci|npm-cache|backups)\//.test(n)), names.join('\n'));
    assert.ok(!names.some((n) => /-(wal|shm)$/.test(n)), 'no database side files');
    assert.ok(names.every((n) => n.startsWith(dataName + '/') || n.startsWith('data/')), names.join('\n'));
    // the database: a working SQLite file with what was saved
    const dbName = find('cms.sqlite');
    assert.ok(dbName);
    const copy = path.join(tmpDir('fb-check'), 'cms.sqlite'); fs.mkdirSync(path.dirname(copy), { recursive: true }); fs.writeFileSync(copy, files[dbName]);
    const Database = require('../src/core/sqlite');
    const db = new Database(copy, { readonly: true });
    try { assert.match(db.prepare("SELECT value FROM settings WHERE key = 'site'").get().value, /Gemaakt voor de back-up/); } finally { db.close(); }

    // delete
    assert.equal((await admin.del(`/admin/api/system/full-backups/${encodeURIComponent(job.file)}`)).status, 200);
    assert.deepEqual((await admin.get('/admin/api/system/full-backup')).json.items, []);
  } finally { await srv.stop(); }
});
