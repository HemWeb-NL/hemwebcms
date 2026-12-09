'use strict';
// The network fee a customer's wallet adds when sending a crypto payment (the miners' or validators' fee): an estimate
// in euros for the pay box. It is not part of the amount to send: the wallet pays it on top, to the network.
// Bitcoin and Litecoin: the "half hour" fee rate of mempool.space / litecoinspace.org × a usual transaction (141 vB);
// Ethereum and its tokens: the current gas price × 21 000 (ether) or 65 000 (a token transfer); other networks: a
// usual fee. Priced with Kraken's public euro price of the network's own coin. Everything is cached for 10 minutes;
// an unknown network has no estimate.
const { createKraken } = require('./kraken-api');

const TEST = () => process.env.NODE_ENV === 'test';
const SCALE = () => (process.env.HEMWEB_KRAKEN_CACHE_SCALE !== undefined ? Number(process.env.HEMWEB_KRAKEN_CACHE_SCALE) : 1);
// the network's own coin: its Kraken euro market and a usual fee in that coin
const GAS = {
  BTC: { pair: 'XXBTZEUR', fee: 0.00002 }, LTC: { pair: 'XLTCZEUR', fee: 0.0001 }, ETH: { pair: 'XETHZEUR', fee: null },
  SOL: { pair: 'SOLEUR', fee: 0.00001 }, TRX: { pair: 'TRXEUR', fee: 14 }, DOGE: { pair: 'XDGEUR', fee: 0.05 }, PEP: { pair: 'PEPEUR', fee: 1 },
  BCH: { pair: 'BCHEUR', fee: 0.00001 }, XMR: { pair: 'XXMRZEUR', fee: 0.0001 }, ZEC: { pair: 'XZECZEUR', fee: 0.0001 }, DASH: { pair: 'DASHEUR', fee: 0.0001 },
  ADA: { pair: 'ADAEUR', fee: 0.2 }, DOT: { pair: 'DOTEUR', fee: 0.02 }, AVAX: { pair: 'AVAXEUR', fee: 0.001 }, NEAR: { pair: 'NEAREUR', fee: 0.001 },
};
// which network a coin is sent on
function chainOf(c) {
  const n = `${c.network || ''} ${c.method || ''}`.toLowerCase(), sym = String(c.symbol || '').toUpperCase();
  if (c.wallet === 'evm' || c.token || /erc-?20|ethereum/.test(n)) return { gas: 'ETH', token: !!c.token || sym !== 'ETH' };
  if (/solana|\bspl\b/.test(n) || sym === 'SOL') return { gas: 'SOL' };
  if (/tron|trc-?20/.test(n) || sym === 'TRX') return { gas: 'TRX' };
  if (GAS[sym]) return { gas: sym };   // a coin on its own network
  return null;
}

const cache = new Map();
function cached(key, ttl, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl * Math.max(SCALE(), 0)) return hit.v;
  if (!hit || !hit.busy) {
    const entry = hit || { at: 0, v: null };
    entry.busy = true;
    cache.set(key, entry);
    load().then((v) => { if (v !== null && v !== undefined) { entry.v = v; entry.at = Date.now(); } }).catch(() => {}).finally(() => { entry.busy = false; });
  }
  return hit ? hit.v : null;
}
const getJson = async (url, init) => { const r = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };

const price = (gas) => cached('price:' + gas, 600e3, async () => {
  const t = await createKraken().ticker(GAS[gas].pair);
  const b = Number(t && t.b && t.b[0]), a = Number(t && t.a && t.a[0]);
  return b > 0 && a > 0 ? (a + b) / 2 : null;
});
// the fee in the network's own coin
function feeIn(chain) {
  const g = chain.gas;
  if (g === 'BTC' || g === 'LTC') {
    if (TEST()) return GAS[g].fee;
    const rate = cached('rate:' + g, 600e3, async () => Number((await getJson(g === 'BTC' ? 'https://mempool.space/api/v1/fees/recommended' : 'https://litecoinspace.org/api/v1/fees/recommended')).halfHourFee) || null);
    return rate ? (rate * 141) / 1e8 : GAS[g].fee;
  }
  if (g === 'ETH') {
    const gwei = TEST() ? 2 : cached('gas:ETH', 600e3, async () => {
      const j = await getJson('https://ethereum-rpc.publicnode.com', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_gasPrice', params: [] }) });
      const wei = parseInt(j && j.result, 16);
      return wei > 0 ? wei / 1e9 : null;
    }) || 2;
    return (gwei * (chain.token ? 65000 : 21000)) / 1e9;
  }
  return GAS[g] ? GAS[g].fee : null;
}

// { coin: fee in the network's coin, symbol, eur } or null; synchronous (cached), so it may be null on the first call
function estimate(c) {
  const chain = c && chainOf(c);
  if (!chain || !GAS[chain.gas]) return null;
  const amount = feeIn(chain), eur = price(chain.gas);
  if (!(amount > 0) || !(eur > 0)) return null;
  return { amount, symbol: chain.gas, eur: Math.max(0.01, Math.round(amount * eur * 100) / 100) };
}

module.exports = { estimate, chainOf, _cache: cache };
