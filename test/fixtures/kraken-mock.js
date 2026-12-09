'use strict';
// A stand-in for Kraken's REST API for the tests of the Kraken payment provider (payments/kraken.js):
// the public calls (SystemStatus, AssetPairs, Assets, Ticker) and, with signed requests checked like Kraken does
// (API-Key, API-Sign = HMAC-SHA512(path + SHA256(nonce + body)) with the base64 private key, nonces going up), the
// private ones the provider uses. Deposits are made with m.deposit(asset, address, amount, status).
//   const m = await krakenMock({ key, secret }); env: HEMWEB_KRAKEN_API=m.base
const http = require('http');
const crypto = require('crypto');

const PAIRS = {
  XXBTZEUR: { altname: 'XBTEUR', base: 'XXBT', price: 80000, ordermin: '0.00005', lot_decimals: 8 },
  XETHZEUR: { altname: 'ETHEUR', base: 'XETH', price: 3000, ordermin: '0.001', lot_decimals: 8 },
  XLTCZEUR: { altname: 'LTCEUR', base: 'XLTC', price: 80, ordermin: '0.05', lot_decimals: 8 },
  XDGEUR: { altname: 'XDGEUR', base: 'XXDG', price: 0.2, ordermin: '13', lot_decimals: 8 },
  SOLEUR: { altname: 'SOLEUR', base: 'SOL', price: 150, ordermin: '0.02', lot_decimals: 8 },
  USDCEUR: { altname: 'USDCEUR', base: 'USDC', price: 0.86, ordermin: '5', lot_decimals: 8 },
  USDTEUR: { altname: 'USDTEUR', base: 'USDT', price: 0.86, ordermin: '5', lot_decimals: 8 },
  PEPEUR: { altname: 'PEPEUR', base: 'PEP', price: 0.00012, ordermin: '70000', lot_decimals: 5 },
  // a coin without a euro market: sold for USDT, then USDT for euros
  ATOMUSDT: { altname: 'ATOMUSDT', base: 'ATOM', quote: 'USDT', price: 4, ordermin: '0.5', lot_decimals: 8 },
};
const METHODS = { ATOM: ['Cosmos'], XBT: ['Bitcoin', 'Bitcoin Lightning'], ETH: ['Ether (Hex)', 'Ethereum (Arbitrum One)'], LTC: ['Litecoin'], XDG: ['Dogecoin'], SOL: ['Solana'], USDC: ['USDC (SPL)', 'USDC (ERC20)'], USDT: ['Tether USD (TRC20)', 'Tether USD (ERC20)'], PEP: ['Pepecoin'] };
const BASE_OF = { ATOM: 'ATOM', XBT: 'XXBT', ETH: 'XETH', LTC: 'XLTC', XDG: 'XXDG', SOL: 'SOL', USDC: 'USDC', USDT: 'USDT', PEP: 'PEP' };

function krakenMock({ port = 0, key = 'mock-key', secret = crypto.randomBytes(64).toString('base64') } = {}) {
  const st = { status: 'online', pairStatus: {}, depth: {}, spread: {}, deposits: [], orders: {}, withdrawals: [], bal: { ZEUR: 0 }, calls: [], n: 0, lastNonce: 0, withdrawResult: 'Success', addresses: {} };
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    const url = new URL(req.url, 'http://x');
    const json = (result, error = []) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error, result })); };
    const q = Object.fromEntries(url.searchParams);
    const m = /^\/0\/(public|private)\/(\w+)$/.exec(url.pathname);
    if (!m) { res.writeHead(404); return res.end(); }
    const [, kind, method] = m;
    if (kind === 'public') {
      st.calls.push({ method });
      if (method === 'SystemStatus') return json({ status: st.status, timestamp: new Date().toISOString() });
      const pairOf = (name, p) => ({ altname: p.altname, base: p.base, quote: p.quote || 'ZEUR', lot_decimals: p.lot_decimals, ordermin: p.ordermin, costmin: '0.45', fees: [[0, 0.4]], status: st.pairStatus[name] || 'online' });
      if (method === 'AssetPairs' && !q.pair) return json(Object.fromEntries(Object.entries(PAIRS).map(([n, p]) => [n, pairOf(n, p)])));
      if (method === 'AssetPairs') { const p = PAIRS[q.pair]; if (!p) return json(null, ['EQuery:Unknown asset pair']); return json({ [q.pair]: pairOf(q.pair, p) }); }
      if (method === 'Assets' && !q.asset) return json(Object.fromEntries(Object.entries(BASE_OF).map(([alt, k]) => [k, { altname: alt, decimals: 10, display_decimals: 5, status: 'enabled' }])));
      if (method === 'Depth') { const p = PAIRS[q.pair]; return json({ [q.pair]: { bids: st.depth[q.pair] || [[String(p.price), '1000000000', 0]], asks: [[String(p.price * 1.001), '1000000000', 0]] } }); }
      if (method === 'Assets') { const k = BASE_OF[q.asset]; if (!k) return json(null, ['EQuery:Unknown asset']); return json({ [k]: { altname: q.asset, decimals: 10, display_decimals: 5, status: 'enabled' } }); }
      if (method === 'Ticker') {
        const out = {};
        for (const n of String(q.pair || '').split(',')) { const p = PAIRS[n]; if (p) out[n] = { a: [String(p.price * (1 + (st.spread[n] ?? 0.001))), '1', '1'], b: [String(p.price), '1', '1'], c: [String(p.price), '1'], v: ['5000', String(p.volume ?? 5000)] }; }
        return json(out);
      }
      return json(null, ['EGeneral:Unknown method']);
    }
    // private: checked like Kraken
    const f = Object.fromEntries(new URLSearchParams(body));
    const path = url.pathname;
    const want = crypto.createHmac('sha512', Buffer.from(secret, 'base64')).update(Buffer.concat([Buffer.from(path), crypto.createHash('sha256').update(f.nonce + body).digest()])).digest('base64');
    if (req.headers['api-key'] !== key || req.headers['api-sign'] !== want) return json(null, ['EAPI:Invalid key']);
    if (!(Number(f.nonce) > st.lastNonce)) return json(null, ['EAPI:Invalid nonce']);
    st.lastNonce = Number(f.nonce);
    st.calls.push({ method, params: f });
    if (method === 'BalanceEx') return json(Object.fromEntries(Object.entries(st.bal).map(([k, v]) => [k, { balance: String(v), hold_trade: '0' }])));
    if (method === 'DepositMethods') return json((METHODS[f.asset] || []).map((x) => ({ method: x, limit: false, fee: x === 'Bitcoin' ? '0.00001' : '0', minimum: x === 'Bitcoin' ? '0.0001' : '0', 'gen-address': true })));
    if (method === 'DepositAddresses') {
      const evm = /ether|erc20/i.test(f.method);
      const a = evm ? '0x' + crypto.randomBytes(20).toString('hex') : `${f.asset.toLowerCase()}1${crypto.randomBytes(12).toString('hex')}`;
      (st.addresses[f.method] = st.addresses[f.method] || []).push(a);
      return json([{ address: a, expiretm: '0', new: true }]);
    }
    if (method === 'DepositStatus') return json(st.deposits.filter((d) => d.asset === f.asset));
    if (method === 'TradeVolume') return json({ currency: 'ZUSD', volume: '0', fees: { [f.pair]: { fee: '0.4000' } } });
    if (method === 'AddOrder') {
      const p = PAIRS[f.pair];
      if (f.ordertype !== 'market' || f.type !== 'sell') return json(null, ['EOrder:test mock only sells at market']);
      if ((st.pairStatus[f.pair] || 'online') !== 'online') return json(null, ['EOrder:Market in cancel_only mode']);
      if (Number(f.volume) < Number(p.ordermin)) return json(null, ['EOrder:Order minimum not met']);
      if ((st.bal[p.base] || 0) + 1e-9 < Number(f.volume)) return json(null, ['EOrder:Insufficient funds']);
      st.bal[p.base] -= Number(f.volume);
      const cost = Number(f.volume) * p.price, fee = cost * 0.004, txid = `O${++st.n}-MOCK`;
      st.orders[txid] = { status: 'closed', vol: f.volume, vol_exec: f.volume, cost: cost.toFixed(5), fee: fee.toFixed(5), price: String(p.price), oflags: f.oflags, descr: { pair: f.pair, type: 'sell', ordertype: 'market' } };
      const quote = p.quote || 'ZEUR';
      st.bal[quote] = (st.bal[quote] || 0) + cost - fee;
      return json({ txid: [txid], descr: { order: `sell ${f.volume} ${f.pair} @ market` } });
    }
    if (method === 'QueryOrders') return json({ [f.txid]: st.orders[f.txid] });
    if (method === 'WithdrawMethods') return json([{ asset: 'ZEUR', method: 'SEPA', network: 'SEPA', minimum: '1.00' }]);
    const balKey = (asset) => (asset === 'EUR' ? 'ZEUR' : BASE_OF[asset] || asset);
    const okKey = (asset, key) => (asset === 'EUR' ? key === 'My bank' : key === `My ${asset} wallet`);
    if (method === 'WithdrawAddresses') return json(f.asset === 'EUR' ? [{ address: 'NL91ABNA0417164300', asset: 'ZEUR', method: 'SEPA', key: 'My bank', verified: true }] : [{ address: 'addr', asset: f.asset, method: f.asset, key: `My ${f.asset} wallet`, verified: true }]);
    if (method === 'WithdrawInfo') { if (!okKey(f.asset, f.key)) return json(null, ['EFunding:Unknown withdraw key']); return json({ method: f.asset === 'EUR' ? 'SEPA' : f.asset, limit: String(st.bal[balKey(f.asset)] || 0), amount: f.amount, fee: f.asset === 'EUR' ? '0.09' : '0.0001' }); }
    if (method === 'Withdraw') {
      if (!okKey(f.asset, f.key)) return json(null, ['EFunding:Unknown withdraw key']);
      const bk = balKey(f.asset);
      if (Number(f.amount) > (st.bal[bk] || 0) + 1e-9) return json(null, ['EFunding:Insufficient funds']);
      st.bal[bk] -= Number(f.amount);
      const refid = `W${++st.n}-MOCK`;
      st.withdrawals.push({ refid, method: f.asset === 'EUR' ? 'SEPA' : f.asset, asset: bk, aclass: f.asset, amount: f.amount, fee: '0.09', time: Math.floor(Date.now() / 1000), status: st.withdrawResult });
      return json({ refid });
    }
    if (method === 'WithdrawStatus') return json(st.withdrawals.filter((w) => w.aclass === f.asset));
    return json(null, ['EGeneral:Unknown method']);
  });
  return new Promise((resolve) => server.listen(port, () => {
    const base = `http://localhost:${server.address().port}`;
    resolve({
      base, key, secret, st, close: () => server.close(),
      // a deposit of `amount` to `address`, credited to the balance when it succeeds
      deposit(asset, address, amount, status = 'Success') {
        const d = { method: (METHODS[asset] || [asset])[0], aclass: 'currency', asset, refid: `D${++st.n}-MOCK`, txid: crypto.randomBytes(16).toString('hex'), info: address, amount: String(amount), fee: '0', time: Math.floor(Date.now() / 1000), status };
        st.deposits.push(d);
        if (status === 'Success') st.bal[BASE_OF[asset]] = (st.bal[BASE_OF[asset]] || 0) + Number(amount);
        return d;
      },
      confirm(d) { d.status = 'Success'; st.bal[BASE_OF[d.asset]] = (st.bal[BASE_OF[d.asset]] || 0) + Number(d.amount); },
    });
  }));
}

module.exports = { krakenMock };
