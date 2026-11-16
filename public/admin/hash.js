// Client-side password hashing: PBKDF2-HMAC-SHA256 → 64 hex chars. The plaintext password never leaves the browser.
// Uses WebCrypto when available (HTTPS / localhost) and a pure-JS implementation otherwise.
(function (root) {
  'use strict';
  var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  var IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var W = new Int32Array(64);
  function compress(H, b, o) { // b: Int32Array words, o: offset
    var i, a = H[0], c1 = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (i = 0; i < 16; i++) W[i] = b[o + i];
    for (i = 16; i < 64; i++) {
      var x = W[i - 15], y = W[i - 2];
      W[i] = (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + W[i - 7] + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)) + W[i - 16] | 0;
    }
    for (i = 0; i < 64; i++) {
      var t1 = h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i] + W[i] | 0;
      var t2 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & c1) ^ (a & c) ^ (c1 & c)) | 0;
      h = g; g = f; f = e; e = d + t1 | 0; d = c; c = c1; c1 = a; a = t1 + t2 | 0;
    }
    H[0] = H[0] + a | 0; H[1] = H[1] + c1 | 0; H[2] = H[2] + c | 0; H[3] = H[3] + d | 0; H[4] = H[4] + e | 0; H[5] = H[5] + f | 0; H[6] = H[6] + g | 0; H[7] = H[7] + h | 0;
  }
  function sha256(bytes) { // Uint8Array -> Int32Array(8)
    var len = bytes.length, n = ((len + 9 + 63) >> 6) << 4, w = new Int32Array(n), H = new Int32Array(IV), i;
    for (i = 0; i < len; i++) w[i >> 2] |= bytes[i] << (24 - (i & 3) * 8);
    w[len >> 2] |= 0x80 << (24 - (len & 3) * 8);
    w[n - 1] = len * 8;
    for (i = 0; i < n; i += 16) compress(H, w, i);
    return H;
  }
  function wordsToBytes(H) { var o = new Uint8Array(H.length * 4); for (var i = 0; i < o.length; i++) o[i] = H[i >> 2] >>> (24 - (i & 3) * 8) & 255; return o; }
  function hmacStates(key) {
    if (key.length > 64) key = wordsToBytes(sha256(key));
    var ip = new Int32Array(16), op = new Int32Array(16), k = new Uint8Array(64); k.set(key);
    for (var i = 0; i < 64; i++) { ip[i >> 2] |= (k[i] ^ 0x36) << (24 - (i & 3) * 8); op[i >> 2] |= (k[i] ^ 0x5c) << (24 - (i & 3) * 8); }
    var I = new Int32Array(IV), O = new Int32Array(IV); compress(I, ip, 0); compress(O, op, 0);
    return { I: I, O: O };
  }
  function hmacWords(st, msg32) { // msg is 32 bytes (8 words): inner = H(ipad || msg), outer = H(opad || inner)
    var b = new Int32Array(16), H = new Int32Array(st.I);
    b.set(msg32); b[8] = 0x80000000; b[15] = (64 + 32) * 8; compress(H, b, 0);
    var O = new Int32Array(st.O); b.fill(0); b.set(H); b[8] = 0x80000000; b[15] = (64 + 32) * 8; compress(O, b, 0);
    return O;
  }
  function pbkdf2js(pw, salt, iterations) { // one 32-byte block
    var st = hmacStates(pw);
    var m = new Uint8Array(salt.length + 4); m.set(salt); m[m.length - 1] = 1;
    // first iteration with the arbitrary-length message
    var inner = new Int32Array(st.I), len = 64 + m.length, n = ((m.length + 9 + 63) >> 6) << 4, w = new Int32Array(n), i;
    for (i = 0; i < m.length; i++) w[i >> 2] |= m[i] << (24 - (i & 3) * 8);
    w[m.length >> 2] |= 0x80 << (24 - (m.length & 3) * 8); w[n - 1] = len * 8;
    for (i = 0; i < n; i += 16) compress(inner, w, i);
    var b = new Int32Array(16), U = new Int32Array(st.O); b.set(inner); b[8] = 0x80000000; b[15] = 96 * 8; compress(U, b, 0);
    var T = new Int32Array(U);
    for (var it = 1; it < iterations; it++) { U = hmacWords(st, U); for (i = 0; i < 8; i++) T[i] ^= U[i]; }
    return wordsToBytes(T);
  }
  var hex = function (b) { return Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); };
  var enc = function (s) { return new TextEncoder().encode(s); };

  root.HemwebHash = function (password, params) {
    var pw = enc(params.normalize === 'NFC' && String.prototype.normalize ? String(password).normalize('NFC') : String(password)), salt = enc(params.salt), iter = params.iterations;
    if (root.crypto && root.crypto.subtle) {
      return root.crypto.subtle.importKey('raw', pw, 'PBKDF2', false, ['deriveBits'])
        .then(function (k) { return root.crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: iter }, k, 256); })
        .then(function (bits) { return hex(new Uint8Array(bits)); });
    }
    return Promise.resolve(hex(pbkdf2js(pw, salt, iter)));
  };
  root.HemwebHash._js = function (p, s, i) { return hex(pbkdf2js(enc(p), enc(s), i)); };
})(typeof self !== 'undefined' ? self : this);
