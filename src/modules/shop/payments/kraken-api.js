'use strict';
// Kraken's REST API (https://docs.kraken.com/api/) for the Kraken payment provider (./kraken.js).
// Public calls: is Kraken up (SystemStatus), is a market open (AssetPairs), is an asset enabled (Assets), its price (Ticker).
// Private calls, signed with the shop's API key: deposit methods and addresses, deposits, the balance, market orders,
// and SEPA withdrawals to the bank account saved in Kraken under a name (the withdrawal key).
// API-Sign = base64 HMAC-SHA512(path + SHA256(nonce + body)) with the base64-decoded private key.
// The key needs: Query Funds, Deposit Funds, Create & Modify Orders, Query Open & Closed Orders, Withdraw Funds.
const crypto = require('crypto');
const config = require('../../../core/config');

const API = () => (process.env.HEMWEB_KRAKEN_API || 'https://api.kraken.com').replace(/\/$/, '');

// a nonce that always goes up for the whole process (Kraken wants that per API key, whichever client sends it),
// also for calls within the same millisecond
let last = 0;
const nonce = () => { last = Math.max(Date.now() * 1000, last + 1); return String(last); };

class KrakenError extends Error {
  constructor(errors, method) {
    super(`Kraken ${method}: ${[].concat(errors).join(', ')}`);
    this.errors = [].concat(errors);
    this.method = method;
    this.status = 502;
  }
}

function createKraken({ key = '', secret = '', base = API(), timeout = 15000 } = {}) {
  const UA = { 'User-Agent': `HemwebCMS/${config.CMS_VERSION}` };

  async function call(url, init, method) {
    let res;
    try { res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) }); }
    catch (e) { throw new KrakenError(`could not be reached (${(e.cause && e.cause.code) || e.message})`, method); }
    let j;
    try { j = await res.json(); } catch { throw new KrakenError(`HTTP ${res.status}`, method); }
    if (j.error && j.error.length) throw new KrakenError(j.error, method);
    return j.result;
  }
  function pub(method, params = {}) {
    const q = new URLSearchParams(params).toString();
    return call(`${base}/0/public/${method}${q ? '?' + q : ''}`, { headers: UA }, method);
  }
  function sign(path, n, body) {
    const sha = crypto.createHash('sha256').update(n + body).digest();
    return crypto.createHmac('sha512', Buffer.from(secret, 'base64')).update(Buffer.concat([Buffer.from(path), sha])).digest('base64');
  }
  function priv(method, params = {}) {
    if (!key || !secret) return Promise.reject(new KrakenError('no API key', method));
    const path = `/0/private/${method}`, n = nonce();
    const body = new URLSearchParams({ nonce: n, ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null)) }).toString();
    return call(base + path, { method: 'POST', headers: { ...UA, 'API-Key': key, 'API-Sign': sign(path, n, body), 'Content-Type': 'application/x-www-form-urlencoded' }, body }, method);
  }
  const first = (o) => (o ? Object.values(o)[0] || null : null);
  return {
    configured: !!(key && secret), simulated: false,
    pub, priv, sign,
    systemStatus: () => pub('SystemStatus'),                                   // { status: online | maintenance | cancel_only | post_only }
    assetPair: async (pair) => first(await pub('AssetPairs', { pair })),
    asset: async (asset) => first(await pub('Assets', { asset })),
    ticker: async (pair) => first(await pub('Ticker', { pair })),
    depth: async (pair, count = 200) => first(await pub('Depth', { pair, count })),   // { asks, bids: [[price, volume, time]] }
    depositMethods: (asset) => priv('DepositMethods', { asset }),
    depositAddresses: (asset, method, fresh = false) => priv('DepositAddresses', { asset, method, ...(fresh ? { new: true } : {}) }),
    depositStatus: (asset, method) => priv('DepositStatus', { asset, method }),
    balanceEx: () => priv('BalanceEx'),
    tradeVolume: (pair) => priv('TradeVolume', { pair }),
    addOrder: (p) => priv('AddOrder', p),
    queryOrders: (txid) => priv('QueryOrders', { txid, trades: false }),
    withdrawMethods: (asset) => priv('WithdrawMethods', { asset }),
    withdrawInfo: (asset, keyName, amount) => priv('WithdrawInfo', { asset, key: keyName, amount }),
    withdraw: (asset, keyName, amount) => priv('Withdraw', { asset, key: keyName, amount }),
    withdrawStatus: (asset) => priv('WithdrawStatus', { asset }),
  };
}

// The deposit networks Kraken names for each coin, for test mode
const SIM_METHOD = { XBT: ['Bitcoin'], ETH: ['Ether (Hex)', 'Ethereum (Arbitrum One)'], LTC: ['Litecoin'], XDG: ['Dogecoin'], SOL: ['Solana'], USDC: ['USDC (SPL)', 'USDC (ERC20)'], USDT: ['Tether USD (TRC20)', 'Tether USD (ERC20)'], PEP: ['Pepecoin'] };

// A simulated Kraken for test mode and the tests. Public calls go to the real Kraken (prices, market status) when
// `real` is given; deposits only happen through deposit(), market orders fill at the bid, withdrawals succeed.
// Nothing is traded or withdrawn. Its state (deposits, orders, withdrawals, the EUR balance) is kept through
// load()/save() so it survives a restart.
function createFakeKraken(real, { prices = null, load = null, save = null, withdrawResult = 'Success' } = {}) {
  let mem = null; // without load/save: kept in memory
  if (!load) { load = () => mem; save = (s) => { mem = JSON.parse(JSON.stringify(s)); }; }
  const st = () => { const s = load() || {}; return { deposits: s.deposits || [], orders: s.orders || {}, withdrawals: s.withdrawals || [], eur: +s.eur || 0, n: +s.n || 0 }; };
  const keep = (s) => { s.deposits = s.deposits.slice(-300); s.withdrawals = s.withdrawals.slice(-300); const ids = Object.keys(s.orders); for (const k of ids.slice(0, Math.max(0, ids.length - 300))) delete s.orders[k]; save(s); };
  const num = (v) => (v == null || v === '' ? 0 : Number(v));
  const fake = {
    configured: true, simulated: true,
    pub: async (method, params) => (real ? real.pub(method, params) : {}),
    priv: async () => [],
    systemStatus: async () => (real ? real.systemStatus() : { status: 'online' }),
    assetPair: async (pair) => (real ? real.assetPair(pair) : { altname: pair, status: 'online', ordermin: '0.0001', costmin: '0.45', lot_decimals: 8, base: pair.replace(/Z?EUR$/, ''), fees: [[0, 0.4]] }),
    asset: async (a) => (real ? real.asset(a) : { altname: a, status: 'enabled', decimals: 8 }),
    ticker: async (pair) => (prices && prices[pair] ? { b: [String(prices[pair])], a: [String(prices[pair])] } : real ? real.ticker(pair) : { b: ['1'], a: ['1'] }),
    // the real order book when there is one; otherwise a deep book at the price
    depth: async (pair) => { const d = real && real.depth ? await real.depth(pair).catch(() => null) : null; if (d && d.bids && d.bids.length) return d; const t = await fake.ticker(pair); return { bids: [[t.b[0], '1000000000', 0]], asks: [[t.a[0], '1000000000', 0]] }; },
    depositMethods: async (asset) => (SIM_METHOD[asset] || [asset]).map((method) => ({ method, limit: false, fee: '0', minimum: '0', 'gen-address': true })),
    depositAddresses: async (asset) => [{ address: `TEST-${asset}-${crypto.randomBytes(8).toString('hex')}`, expiretm: '0', new: true }],
    depositStatus: async (asset) => st().deposits.filter((d) => d.asset === asset),
    balanceEx: async () => ({ ZEUR: { balance: String(st().eur), hold_trade: '0' } }),
    tradeVolume: async (pair) => ({ fees: { [pair]: { fee: '0.4000' } } }),
    addOrder: async (p) => {
      const t = await fake.ticker(p.pair), price = num(t.b[0]), cost = num(p.volume) * price, fee = cost * 0.004;
      const s = st(), txid = `OTEST-${++s.n}`;
      s.orders[txid] = { status: 'closed', vol: String(p.volume), vol_exec: String(p.volume), cost: String(cost), fee: String(fee), price: String(price), descr: { pair: p.pair, type: 'sell', ordertype: 'market' } };
      s.eur += cost - fee;
      keep(s);
      return { txid: [txid], descr: { order: `sell ${p.volume} ${p.pair} @ market` } };
    },
    queryOrders: async (txid) => ({ [txid]: st().orders[txid] }),
    withdrawMethods: async () => [{ asset: 'ZEUR', method: 'SEPA', network: 'SEPA', minimum: '1' }],
    withdrawInfo: async (asset, key, amount) => ({ method: 'SEPA', limit: String(st().eur), amount: String(amount), fee: '0.09' }),
    withdraw: async (asset, key, amount) => {
      const s = st(), refid = `WTEST-${++s.n}`;
      s.eur -= num(amount);
      s.withdrawals.push({ refid, asset: 'ZEUR', method: 'SEPA', amount: String(amount), fee: '0.09', status: withdrawResult, time: Math.floor(Date.now() / 1000) });
      keep(s);
      return { refid };
    },
    withdrawStatus: async () => st().withdrawals,
    // test mode: a deposit of `amount` (in the coin) to `address`
    deposit(asset, address, amount, status = 'Success') {
      const s = st();
      const d = { method: (SIM_METHOD[asset] || [asset])[0], aclass: 'currency', asset, refid: `DTEST-${++s.n}`, txid: crypto.randomBytes(16).toString('hex'), info: address, amount: String(amount), fee: '0', time: Math.floor(Date.now() / 1000), status };
      s.deposits.push(d);
      keep(s);
      return d;
    },
  };
  return fake;
}

module.exports = { createKraken, createFakeKraken, KrakenError };
