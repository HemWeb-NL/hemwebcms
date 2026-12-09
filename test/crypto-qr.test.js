'use strict';
// The QR code of the crypto pay box (payments/qr.js) and the network fee estimate (payments/network-fee.js).
// The encoder was checked module by module against the Python "qrcode" package (all 8 masks, versions 1–10).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const qr = require('../src/modules/shop/payments/qr');
const net = require('../src/modules/shop/payments/network-fee');

test('QR: the smallest version that fits, finder patterns in three corners, an SVG', () => {
  const a = qr.matrix('hi');
  assert.equal(a.ver, 1); assert.equal(a.size, 21);
  const finder = (x0, y0) => [0, 6].every((d) => a.modules[y0][x0 + d] && a.modules[y0 + d][x0]) && !a.modules[y0 + 1][x0 + 1] && a.modules[y0 + 3][x0 + 3];
  assert.ok(finder(0, 0) && finder(14, 0) && finder(0, 14));
  const b = qr.matrix('bitcoin:bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh?amount=0.00123456');
  assert.equal(b.ver, 5);
  // the same text, the same code; the dark module next to the bottom-left finder is always dark
  assert.deepEqual(qr.matrix('hi').modules, a.modules);
  assert.ok(b.modules[b.size - 8][8]);
  const svg = qr.svg('pepecoin:PbvihBLgz6cFJnhYscevB4n3o85faXPG7D?amount=70000', { label: 'Pay <now>' });
  assert.match(svg, /^<svg [^>]*viewBox="0 0 41 41"/); assert.match(svg, /aria-label="Pay &lt;now&gt;"/);
  assert.throws(() => qr.matrix('x'.repeat(3000)));
});

test('network fee: the network a coin is sent on', () => {
  assert.deepEqual(net.chainOf({ symbol: 'BTC', network: 'Bitcoin' }), { gas: 'BTC' });
  assert.deepEqual(net.chainOf({ symbol: 'ETH', wallet: 'evm', network: 'Ethereum' }), { gas: 'ETH', token: false });
  assert.deepEqual(net.chainOf({ symbol: 'USDC', wallet: 'evm', token: '0xa0b8', network: 'Ethereum (ERC-20)' }), { gas: 'ETH', token: true });
  assert.deepEqual(net.chainOf({ symbol: 'USDC', network: 'Solana (SPL)' }), { gas: 'SOL' });
  assert.deepEqual(net.chainOf({ symbol: 'USDT', network: 'Tron (TRC-20)' }), { gas: 'TRX' });
  assert.equal(net.chainOf({ symbol: 'ZZZ', network: 'Something' }), null);
});
