'use strict';
// A ZIP file written to disk, file by file (for the full backup, src/core/backup.js), without extra packages.
// Opens in Windows Explorer, macOS and every unzip tool. Files are deflated, except ones that are already compressed
// (images, video, archives) and very large ones, which are stored as they are. ZIP64 where sizes or offsets need it
// (more than 4 GB or 65,535 files). Names are UTF-8.
const fs = require('fs');
const zlib = require('zlib');

const TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = zlib.crc32 ? (buf, prev = 0) => zlib.crc32(buf, prev) : (buf, prev = 0) => { let c = ~prev; for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return ~c >>> 0; };
const STORED = /\.(jpe?g|png|gif|webp|avif|heic|mp4|m4v|mov|webm|mp3|m4a|ogg|zip|gz|tgz|7z|rar|xz|br|woff2?|pdf|docx|xlsx|pptx)$/i;
const DEFLATE_MAX = 64 * 1024 * 1024;   // larger files are stored (no big buffers in memory)
const MAX32 = 0xFFFFFFFF;

function dos(d) {
  const t = d instanceof Date && !isNaN(d) ? d : new Date();
  const y = Math.max(1980, t.getFullYear());
  return { time: (t.getHours() << 11) | (t.getMinutes() << 5) | Math.floor(t.getSeconds() / 2), date: ((y - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate() };
}
const u64 = (buf, v, at) => { buf.writeUInt32LE(v % 0x100000000, at); buf.writeUInt32LE(Math.floor(v / 0x100000000), at + 4); };
const tick = () => new Promise((r) => setImmediate(r));

class ZipWriter {
  constructor(file) { this.fd = fs.openSync(file, 'w'); this.pos = 0; this.entries = []; }
  write(buf) { let off = 0; while (off < buf.length) off += fs.writeSync(this.fd, buf, off, buf.length - off, this.pos + off); this.pos += buf.length; }

  /** Adds the file at src as name (forward slashes); onBytes(n) reports progress. */
  async addFile(name, src, { mtime, onBytes = () => {} } = {}) {
    const st = fs.statSync(src);
    const size = st.size, nameBuf = Buffer.from(String(name).replace(/\\/g, '/'), 'utf8');
    const method = STORED.test(name) || size > DEFLATE_MAX || size === 0 ? 0 : 8;
    const big = size >= 0xFFFF0000;   // may need ZIP64 sizes in the local header
    const { time, date } = dos(mtime || st.mtime);
    const offset = this.pos;
    const lh = Buffer.alloc(30 + nameBuf.length + (big ? 20 : 0));
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(big ? 45 : 20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(big ? 20 : 0, 28);
    nameBuf.copy(lh, 30);
    if (big) { lh.writeUInt16LE(0x0001, 30 + nameBuf.length); lh.writeUInt16LE(16, 32 + nameBuf.length); }
    this.write(lh);
    const start = this.pos;
    let crc = 0;
    if (method === 8) {
      const raw = fs.readFileSync(src);
      crc = crc32(raw);
      this.write(zlib.deflateRawSync(raw, { level: 6 }));
      onBytes(size);
      await tick();
    } else {
      const fd = fs.openSync(src, 'r'), chunk = Buffer.alloc(4 * 1024 * 1024);
      try {
        for (let read = 0, n; read < size; read += n) {
          n = fs.readSync(fd, chunk, 0, chunk.length, read);
          if (!n) break;
          const part = chunk.subarray(0, n);
          crc = crc32(part, crc); this.write(part); onBytes(n);
          await tick();
        }
      } finally { fs.closeSync(fd); }
    }
    const csize = this.pos - start;
    // the sizes and checksum in the local header, now that they are known
    const patch = Buffer.alloc(12);
    patch.writeUInt32LE(crc >>> 0, 0); patch.writeUInt32LE(big ? MAX32 : csize, 4); patch.writeUInt32LE(big ? MAX32 : size, 8);
    fs.writeSync(this.fd, patch, 0, 12, offset + 14);
    if (big) { const z = Buffer.alloc(16); u64(z, size, 0); u64(z, csize, 8); fs.writeSync(this.fd, z, 0, 16, offset + 34 + nameBuf.length); }
    this.entries.push({ nameBuf, crc: crc >>> 0, csize, size, offset, method, time, date });
  }

  /** Writes the central directory and closes the file; returns its size. */
  finish() {
    const cdStart = this.pos;
    for (const e of this.entries) {
      const z = [];
      if (e.size >= MAX32) z.push(e.size);
      if (e.csize >= MAX32) z.push(e.csize);
      if (e.offset >= MAX32) z.push(e.offset);
      const extra = z.length ? Buffer.alloc(4 + 8 * z.length) : Buffer.alloc(0);
      if (z.length) { extra.writeUInt16LE(0x0001, 0); extra.writeUInt16LE(8 * z.length, 2); z.forEach((v, i) => u64(extra, v, 4 + 8 * i)); }
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(45, 4); h.writeUInt16LE(z.length ? 45 : 20, 6); h.writeUInt16LE(0x0800, 8);
      h.writeUInt16LE(e.method, 10); h.writeUInt16LE(e.time, 12); h.writeUInt16LE(e.date, 14); h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(Math.min(e.csize, MAX32), 20); h.writeUInt32LE(Math.min(e.size, MAX32), 24);
      h.writeUInt16LE(e.nameBuf.length, 28); h.writeUInt16LE(extra.length, 30); h.writeUInt32LE(Math.min(e.offset, MAX32), 42);
      this.write(Buffer.concat([h, e.nameBuf, extra]));
    }
    const cdSize = this.pos - cdStart, n = this.entries.length;
    if (n >= 0xFFFF || cdStart >= MAX32 || cdSize >= MAX32) {
      const at = this.pos, r = Buffer.alloc(56), l = Buffer.alloc(20);
      r.writeUInt32LE(0x06064b50, 0); u64(r, 44, 4); r.writeUInt16LE(45, 12); r.writeUInt16LE(45, 14);
      u64(r, n, 24); u64(r, n, 32); u64(r, cdSize, 40); u64(r, cdStart, 48);
      l.writeUInt32LE(0x07064b50, 0); u64(l, at, 8); l.writeUInt32LE(1, 16);
      this.write(Buffer.concat([r, l]));
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Math.min(n, 0xFFFF), 8); end.writeUInt16LE(Math.min(n, 0xFFFF), 10);
    end.writeUInt32LE(Math.min(cdSize, MAX32), 12); end.writeUInt32LE(Math.min(cdStart, MAX32), 16);
    this.write(end);
    fs.closeSync(this.fd);
    return this.pos;
  }
  abort() { try { fs.closeSync(this.fd); } catch {} }
}

module.exports = { ZipWriter, crc32 };
