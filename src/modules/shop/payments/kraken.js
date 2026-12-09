'use strict';
// Kraken: customers pay in crypto, the shop gets euros in its bank account. Per payment the CMS
//   1. checks that Kraken is online, the coin's deposits are enabled and its EUR market takes market orders;
//   2. quotes: the order amount + the crypto surcharge (10% by default) + Kraken's deposit fee, trading fee and SEPA
//      withdrawal fee, at Kraken's best bid, and at least Kraken's minimum deposit, minimum order (volume and value)
//      and minimum withdrawal;
//   3. asks Kraken for a deposit address and shows the customer the coin, the network, the amount and the address
//      (the price holds 30 minutes), with a button for a browser wallet (MetaMask and the like) on Ethereum, and
//      payment links for wallet apps (bitcoin:, litecoin:, dogecoin:, ethereum:, solana:);
//   4. waits until Kraken has credited the deposit (DepositStatus: Success, not on hold);
//   5. sells it for euros with a market order, only while Kraken and the market are open (otherwise it waits);
//   6. waits until the euros are available and withdrawable (BalanceEx, WithdrawInfo);
//   7. withdraws them by SEPA to the bank account saved in Kraken under a name (the withdrawal key);
//   8. only when that withdrawal went out without error (Settled / Success) is the payment 'paid', and with it the
//      order: then the shop sends it, and hemweb.nl orders domains and hosting.
// A withdrawal that fails is retried up to three times, an hour apart, and the shop owner gets a notification; nothing
// is sent or ordered meanwhile.
// Test mode (the shop's test mode): real prices and market status from Kraken's public API, but deposits, sales and
// withdrawals are simulated, with a button on the order page that "pays"; no API key is needed and nothing is traded.
// The state of each payment is kept in the setting 'shop_kraken_pay' and moved along every minute (index.js) and
// whenever the order page asks. The engine (createCryptoPay) is used by hemweb.nl too, with its own store.
const crypto = require('crypto');
const db = require('../../../core/db');
const { createKraken, createFakeKraken } = require('./kraken-api');
const { PayError } = require('./http');

// Reputable coins with an EUR market on Kraken, plus Pepecoin. No coins that need a tag or memo with a deposit (XRP
// and the like): a deposit without it is lost, and that is too easy to get wrong. Coins on two networks are offered
// per network, and only on Kraken's deposit method for exactly that network (strict): sending on another network is
// lost too. evm: paid from a browser wallet on Ethereum (chain 1; token: the ERC-20 contract). dp: the most decimals
// the network takes.
const ETH_L2 = /arbitrum|optimism|\bop\b|base|polygon|matic|bsc|bep|zksync|linea|unichain|scroll|avax|\bink\b|blast|mantle|celo|gnosis/i;
const COINS = {
  BTC: { name: 'Bitcoin', symbol: 'BTC', asset: 'XBT', pair: 'XXBTZEUR', methods: [/^bitcoin$/i], network: 'Bitcoin', uri: 'bitcoin' },
  ETH: { name: 'Ether', symbol: 'ETH', asset: 'ETH', pair: 'XETHZEUR', methods: [/^ether \(hex\)$/i, /^ethereum( \(erc-?20\))?$/i, /^ether$/i], strict: true, network: 'Ethereum', evm: { chain: 1, decimals: 18 } },
  LTC: { name: 'Litecoin', symbol: 'LTC', asset: 'LTC', pair: 'XLTCZEUR', methods: [/^litecoin$/i], network: 'Litecoin', uri: 'litecoin' },
  DOGE: { name: 'Dogecoin', symbol: 'DOGE', asset: 'XDG', pair: 'XDGEUR', methods: [/^dogecoin$/i, /dogecoin/i], network: 'Dogecoin', uri: 'dogecoin' },
  SOL: { name: 'Solana', symbol: 'SOL', asset: 'SOL', pair: 'SOLEUR', methods: [/^solana$/i], strict: true, network: 'Solana', solana: {} },
  USDC: { name: 'USDC (Solana)', symbol: 'USDC', asset: 'USDC', pair: 'USDCEUR', methods: [/\(spl\)/i, /solana/i], strict: true, network: 'Solana (SPL)', dp: 6, solana: { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' } },
  USDC_ETH: { name: 'USDC (Ethereum)', symbol: 'USDC', asset: 'USDC', pair: 'USDCEUR', methods: [/erc-?20/i, /^usdc$/i, /ethereum/i], strict: true, network: 'Ethereum (ERC-20)', dp: 6, evm: { chain: 1, token: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 } },
  USDT: { name: 'Tether (Tron)', symbol: 'USDT', asset: 'USDT', pair: 'USDTEUR', methods: [/trc-?20|tron/i], strict: true, network: 'Tron (TRC-20)', dp: 6 },
  USDT_ETH: { name: 'Tether (Ethereum)', symbol: 'USDT', asset: 'USDT', pair: 'USDTEUR', methods: [/erc-?20/i, /ethereum/i], strict: true, network: 'Ethereum (ERC-20)', dp: 6, evm: { chain: 1, token: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 } },
  PEP: { name: 'Pepecoin', symbol: 'PEP', asset: 'PEP', pair: 'PEPEUR', methods: [/pepecoin/i, /^pep$/i], network: 'Pepecoin', uri: 'pepecoin' },
};
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

// still waiting for something (the rest is done: paid, expired)
const OPEN = ['choose', 'awaiting', 'confirming', 'underpaid', 'credited', 'selling', 'sold', 'withdrawing', 'attention'];
const DONE_DEPOSIT = (d) => d.status === 'Success' && !/hold/i.test(d['status-prop'] || '');
const r2 = (n) => Math.round(n * 100) / 100;
const ceilTo = (x, d) => { const f = 10 ** d; return Math.ceil(x * f - 1e-9) / f; };
const floorTo = (x, d) => { const f = 10 ** d; return Math.floor(x * f + 1e-9) / f; };
const num = (v) => (v == null || v === '' ? 0 : Number(v));
const trim = (s) => String(s).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const fixed = (n, d) => trim(Number(n).toFixed(d));

// ======================================================================= the engine (also used by hemweb.nl)
// kraken: createKraken() or createFakeKraken(); store: { get(id), put(id, patch) → record, open() → records };
// conf(): { coins: [ids], surcharge (%), minutes (a quote holds), tolerance (% short that still counts), withdrawKey,
// watchDays (how long an address is watched for a late payment) }; onChange(rec, prev): a status changed;
// onAdmin(rec, kind, text): something the owner should know (underpaid, overpaid, withdrawal failed).
// scale: how long things are cached (1 = as below; tests use 0)
function createCryptoPay({ kraken, store, conf, live = false, log = () => {}, onChange = () => {}, onAdmin = () => {}, scale = 1 }) {
  const cfg = () => {
    const c = conf() || {};
    return {
      coins: (Array.isArray(c.coins) && c.coins.length ? c.coins : Object.keys(COINS)).map((x) => String(x).toUpperCase()).filter((x) => COINS[x]),
      surcharge: Math.min(50, Math.max(0, Number(c.surcharge ?? 10))),
      minutes: Math.min(180, Math.max(10, Number(c.minutes) || 30)),
      tolerance: Math.min(5, Math.max(0, Number(c.tolerance ?? 0.5))),
      withdrawKey: String(c.withdrawKey || ''),
      watchDays: Math.max(1, Number(c.watchDays) || 7),
    };
  };
  const cache = new Map();
  const cached = async (k, ms, fn) => { const c = cache.get(k); if (c && Date.now() - c.at < ms * scale) return c.v; const v = await fn(); cache.set(k, { at: Date.now(), v }); return v; };

  // Kraken's deposit method for a coin: for coins on more networks only the one for exactly that network
  async function depositMethod(coin) {
    const c = COINS[coin];
    return cached('dm:' + coin, 600e3, async () => {
      const list = ((await kraken.depositMethods(c.asset)) || []).filter((m) => m && m.method && m['gen-address'] !== false && !(c.evm && ETH_L2.test(m.method)));
      for (const re of c.methods) { const m = list.find((x) => re.test(x.method)); if (m) return m; }
      return c.strict ? null : list[0] || null;
    });
  }
  // Kraken online, the asset enabled, its EUR market online (market orders), and a deposit method for the network
  async function ready(coin) {
    const c = COINS[coin];
    if (!c || !cfg().coins.includes(coin)) return { ok: false, why: 'not offered' };
    try {
      const sys = await cached('sys', 30e3, () => kraken.systemStatus());
      if (!sys || sys.status !== 'online') return { ok: false, why: `Kraken is ${(sys && sys.status) || 'unreachable'}` };
      const pair = await cached('pair:' + c.pair, 60e3, () => kraken.assetPair(c.pair));
      if (!pair || (pair.status && pair.status !== 'online')) return { ok: false, why: `the ${c.symbol}/EUR market is ${(pair && pair.status) || 'missing'}` };
      const asset = await cached('asset:' + c.asset, 300e3, () => kraken.asset(c.asset));
      if (asset && asset.status && asset.status !== 'enabled') return { ok: false, why: `${c.symbol} is ${asset.status} at Kraken` };
      const method = await depositMethod(coin);
      if (!method) return { ok: false, why: `no ${c.network} deposits at Kraken` };
      return { ok: true, pair, method };
    } catch (e) { return { ok: false, why: e.message }; }
  }
  // Kraken itself (for "is crypto on at all")
  async function online() {
    try { const s = await cached('sys', 30e3, () => kraken.systemStatus()); return s && s.status === 'online' ? { ok: true } : { ok: false, why: `Kraken is ${(s && s.status) || 'unreachable'}` }; }
    catch (e) { return { ok: false, why: e.message }; }
  }
  // the coins customers can pay with right now
  async function available() {
    const out = [];
    for (const coin of cfg().coins) { const r = await ready(coin); if (r.ok) out.push({ id: coin, name: COINS[coin].name, symbol: COINS[coin].symbol, network: COINS[coin].network }); }
    return out;
  }

  // ---------------------------------------------------------------- the quote
  const tradeFeePct = (pair) => cached('fee:' + pair, 3600e3, async () => {
    try { const v = await kraken.tradeVolume(pair); const f = num(v && v.fees && v.fees[pair] && v.fees[pair].fee); if (f > 0) return f; } catch { /* the pair's own list */ }
    const p = await kraken.assetPair(pair);
    return num(p && p.fees && p.fees[0] && p.fees[0][1]) || 0.4;
  });
  const withdrawTerms = (eur) => cached('wd:' + Math.ceil(eur / 50), 600e3, async () => {
    const key = cfg().withdrawKey;
    let fee = 1, minimum = 1;
    try { const m = (await kraken.withdrawMethods('EUR')) || []; const sepa = m.find((x) => /sepa/i.test(`${x.method} ${x.network}`)) || m[0]; if (sepa && sepa.minimum) minimum = num(sepa.minimum); } catch { /* defaults */ }
    if (key) { try { const i = await kraken.withdrawInfo('EUR', key, Math.max(eur, minimum).toFixed(2)); if (i && i.fee != null) fee = num(i.fee); } catch { /* defaults */ } }
    return { fee, minimum };
  });
  // what the customer sends for an order amount (EUR): the amount + the surcharge + every fee, at least every minimum
  async function quote(coin, eur) {
    const r = await ready(coin);
    if (!r.ok) throw Object.assign(new Error(`${(COINS[coin] && COINS[coin].name) || coin}: ${r.why}`), { code: 'unavailable', status: 400 });
    const c = COINS[coin], { pair, method } = r, conf = cfg();
    const t = await kraken.ticker(c.pair);
    const bid = num(t && t.b && t.b[0]);
    if (!(bid > 0)) throw Object.assign(new Error(`no price for ${c.symbol}/EUR`), { code: 'unavailable', status: 400 });
    const feePct = await tradeFeePct(c.pair), wd = await withdrawTerms(eur);
    const depositFee = num(method.fee), depositMin = num(method.minimum), ordermin = num(pair.ordermin), costmin = num(pair.costmin);
    const lot = Number.isFinite(Number(pair.lot_decimals)) ? Number(pair.lot_decimals) : 8;
    const decimals = Math.min(lot, c.dp || 8);
    const surcharge = r2(eur * conf.surcharge / 100);
    // the euros the sale must bring in so that after the trading fee and the SEPA fee the amount + surcharge are left
    const needed = (eur + surcharge + wd.fee) / (1 - feePct / 100);
    let sellEur = needed;
    const raised = [];
    const forWithdraw = (wd.minimum + wd.fee) / (1 - feePct / 100);
    if (sellEur < forWithdraw) { sellEur = forWithdraw; raised.push('withdrawal'); }
    if (sellEur < costmin) { sellEur = costmin; raised.push('order value'); }
    let sellCoin = sellEur / bid;
    if (sellCoin < ordermin) { sellCoin = ordermin; raised.push('order size'); }
    let send = ceilTo(sellCoin + depositFee, decimals);
    if (send < depositMin) { send = ceilTo(depositMin, decimals); raised.push('deposit'); }
    const worth = (send - depositFee) * bid;
    return {
      coin, name: c.name, symbol: c.symbol, network: c.network, method: method.method, pair: c.pair, price: bid, decimals,
      eur: r2(eur), total: r2(worth), amount: fixed(send, decimals), amountNum: send, depositFee,
      fees: { surcharge, surchargePct: conf.surcharge, exchange: r2(worth * feePct / 100), exchangePct: feePct, withdrawal: r2(wd.fee), deposit: r2(depositFee * bid), minimum: r2(Math.max(0, worth - needed)) },
      raised, quotedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + conf.minutes * 60e3).toISOString(),
    };
  }

  // ---------------------------------------------------------------- a payment
  async function address(coin, method) {
    const c = COINS[coin];
    let list;
    try { list = await kraken.depositAddresses(c.asset, method, true); }
    catch (e) { log(`[kraken] a new ${c.symbol} address was refused (${e.message}): using an existing one`); list = await kraken.depositAddresses(c.asset, method, false); }
    const usable = (list || []).filter((a) => a && a.address && !a.tag && !a.memo && (!c.evm || !live || EVM_ADDRESS.test(a.address)));
    // an address no open payment uses yet; else a shared one, told apart by its exact amount (createPayment)
    const busy = new Set(store.open().filter((p) => p.coin === coin && p.address).map((p) => p.address));
    const free = usable.find((a) => !busy.has(a.address));
    if (free) return { address: free.address, shared: false };
    if (!usable[0]) throw Object.assign(new Error(`Kraken gave no ${c.name} deposit address`), { status: 502 });
    return { address: usable[0].address, shared: true };
  }
  async function fill(id, coin, eur) {
    const q = await quote(coin, eur);
    const a = await address(coin, q.method);
    if (a.shared) {
      // a shared address: this payment gets an amount no other open payment on it has (a few of the smallest units more)
      const taken = new Set(store.open().filter((p) => p.id !== id && p.address === a.address && p.quote).map((p) => p.quote.amount));
      let k = 1, amt;
      do { amt = fixed(q.amountNum + k / 10 ** q.decimals, q.decimals); k++; } while (taken.has(amt) && k < 1000);
      q.amountNum = Number(amt); q.amount = amt;
    }
    return { coin, method: q.method, network: q.network, address: a.address, shared: a.shared, quote: q };
  }
  // a payment of `eur` (a number, euros); coin null: the customer chooses on the order page
  async function createPayment({ eur, coin = null, ref = null, lang = 'en', description = '' }) {
    const id = `kr_${crypto.randomBytes(9).toString('base64url')}`;
    const at = new Date().toISOString();
    const base = { id, ref, lang, description: String(description).slice(0, 200), eur: r2(eur), status: 'choose', deposits: [], received: 0, mode: live ? 'live' : 'test', createdAt: at, log: [] };
    if (!coin) {
      const o = await online();
      if (!o.ok) throw Object.assign(new Error(o.why), { code: 'unavailable', status: 400 });
      return store.put(id, { ...base, log: [`${at} waiting for the customer to choose a coin (order € ${r2(eur).toFixed(2)})`] });
    }
    coin = String(coin).toUpperCase();
    const f = await fill(id, coin, eur);
    return store.put(id, { ...base, ...f, status: 'awaiting', log: [`${at} quote ${f.quote.amount} ${f.quote.symbol} on ${f.network} for € ${f.quote.total.toFixed(2)} (order € ${r2(eur).toFixed(2)})`] });
  }
  // a coin chosen or changed, or a new price after the old one ran out (only while nothing was received)
  async function requote(id, coin) {
    const p = store.get(id);
    if (!p || !['choose', 'awaiting'].includes(p.status) || p.received > 0 || (p.deposits || []).length) return null;
    coin = String(coin || p.coin || '').toUpperCase();
    if (!COINS[coin]) return null;
    const f = await fill(id, coin, p.eur);
    if (coin === p.coin && !p.shared && !f.shared) f.address = p.address; // the same address stays theirs
    // an address given out before stays on record (the owner sees it in the log)
    const previous = p.address && p.address !== f.address ? [...(p.previous || []), { coin: p.coin, address: p.address, until: new Date().toISOString() }].slice(-10) : p.previous;
    const next = store.put(id, { ...f, previous, status: 'awaiting', log: note(p, `${p.coin ? 'new quote' : 'coin chosen'}: ${f.quote.amount} ${f.quote.symbol} on ${f.network} for € ${f.quote.total.toFixed(2)}`) });
    if (p.status !== 'awaiting') onChange(next, p.status);
    return next;
  }
  // the payment for the shop: 'paid' only after the SEPA withdrawal went out without error
  function status(p) { return p.status === 'paid' ? 'paid' : p.status === 'expired' ? 'expired' : 'open'; }

  // what the customer sees
  function publicView(p) {
    if (!p) return null;
    const q = p.quote || null, c = COINS[p.coin] || null;
    const left = q && p.status === 'underpaid' ? fixed(Math.max(0, q.amountNum - num(p.received)), q.decimals) : null;
    return {
      id: p.id, status: p.status, test: p.mode !== 'live', eur: p.eur,
      coin: p.coin || null, name: c ? c.name : null, symbol: c ? c.symbol : null, network: p.network || null, address: p.address || null,
      amount: q ? q.amount : null, total: q ? q.total : null, price: q ? q.price : null, fees: q ? q.fees : null, raised: q ? q.raised : [],
      expiresAt: q ? q.expiresAt : null, expired: !!(q && p.status === 'awaiting' && !p.received && Date.now() > Date.parse(q.expiresAt)),
      received: p.received ? String(p.received) : null, left, wallet: q && c ? walletInfo(p, c, q) : null, txid: p.walletTx || null,
      processing: ['credited', 'selling', 'sold', 'withdrawing', 'attention'].includes(p.status),
    };
  }
  // how a wallet pays it: a browser wallet on Ethereum (evm), and a link for wallet apps
  function walletInfo(p, c, q) {
    const out = {};
    const okAddress = !c.evm || EVM_ADDRESS.test(p.address || '');
    if (c.evm && okAddress) {
      out.evm = { chain: c.evm.chain, token: c.evm.token || null, decimals: c.evm.decimals, to: p.address, amount: q.amount };
      out.link = c.evm.token
        ? `ethereum:${c.evm.token}@${c.evm.chain}/transfer?address=${p.address}&uint256=${units(q.amount, c.evm.decimals)}`
        : `ethereum:${p.address}@${c.evm.chain}?value=${units(q.amount, c.evm.decimals)}`;
    } else if (c.solana) {
      out.link = `solana:${p.address}?amount=${q.amount}${c.solana.mint ? '&spl-token=' + c.solana.mint : ''}`;
    } else if (c.uri) {
      out.link = `${c.uri}:${p.address}?amount=${q.amount}`;
    }
    if (p.mode !== 'live') { delete out.evm; delete out.link; }
    return Object.keys(out).length ? out : null;
  }
  const units = (amount, d) => { const [i, f = ''] = String(amount).split('.'); return (BigInt(i || '0') * 10n ** BigInt(d) + BigInt((f + '0'.repeat(d)).slice(0, d) || '0')).toString(); };

  // ---------------------------------------------------------------- moving a payment along
  const note = (p, text) => [...(p.log || []), `${new Date().toISOString()} ${text}`].slice(-80);
  const set = (p, patch, text) => {
    const n = store.put(p.id, { ...patch, ...(text ? { log: note(p, text) } : {}) });
    if (patch.status && patch.status !== p.status) onChange(n, p.status);
    return n;
  };

  async function step(p) {
    const c = COINS[p.coin];
    // nothing chosen: only time passes
    if (p.status === 'choose') {
      if (Date.now() > Date.parse(p.createdAt) + cfg().watchDays * 864e5) return set(p, { status: 'expired' }, 'no coin chosen: expired');
      return p;
    }
    if (!c) return p;
    // 4. the deposit
    if (['awaiting', 'confirming', 'underpaid'].includes(p.status)) {
      const since = Date.parse(p.createdAt) - 120e3;
      const list = ((await kraken.depositStatus(c.asset, p.method)) || []).filter((d) => d.info === p.address && num(d.time) * 1000 >= since);
      const mine = p.shared ? list.filter((d) => fixed(num(d.amount), p.quote.decimals) === p.quote.amount) : list;
      const failed = mine.filter((d) => d.status === 'Failure');
      const credited = mine.filter(DONE_DEPOSIT), pending = mine.filter((d) => !DONE_DEPOSIT(d) && d.status !== 'Failure');
      const gross = credited.reduce((s, d) => s + num(d.amount), 0), fee = credited.reduce((s, d) => s + num(d.fee), 0);
      const deposits = mine.map((d) => ({ refid: d.refid, txid: d.txid, amount: d.amount, fee: d.fee, status: d.status, prop: d['status-prop'] || null, time: d.time }));
      if (failed.length && !credited.length && !pending.length && (p.deposits || []).length !== deposits.length) {
        onAdmin(p, 'deposit', `A ${c.name} deposit for this order failed at Kraken.`);
        return set(p, { deposits }, 'a deposit failed at Kraken');
      }
      if (!credited.length) {
        if (pending.length && p.status === 'awaiting') return set(p, { status: 'confirming', deposits }, 'deposit seen: waiting for the confirmations');
        if (!pending.length && p.status === 'awaiting' && Date.now() > Date.parse(p.quote.expiresAt) + cfg().watchDays * 864e5) return set(p, { status: 'expired' }, `no deposit in ${cfg().watchDays} days: expired`);
        return deposits.length !== (p.deposits || []).length ? set(p, { deposits }) : p;
      }
      let need = p.quote.amountNum * (1 - cfg().tolerance / 100);
      // paid after the price ran out: it counts when, at today's price, it still brings in what the order needs
      const paidAt = Math.max(...credited.map((d) => num(d.time) * 1000));
      if (gross >= need && !p.lateChecked && paidAt > Date.parse(p.quote.expiresAt) + 5 * 60e3) {
        try {
          const fresh = await quote(p.coin, p.eur);
          if (gross < fresh.amountNum * (1 - cfg().tolerance / 100)) { need = fresh.amountNum * (1 - cfg().tolerance / 100); p = set(p, { lateChecked: true, quote: { ...p.quote, amount: fresh.amount, amountNum: fresh.amountNum, total: fresh.total, price: fresh.price } }, `paid after the price ran out: ${fresh.amount} ${c.symbol} needed at today's price`); }
          else p = set(p, { lateChecked: true });
        } catch { /* keep the old price */ }
      }
      if (gross < need) {
        if (p.status !== 'underpaid') onAdmin(p, 'underpaid', `${fixed(gross, 8)} ${c.symbol} received, ${p.quote.amount} ${c.symbol} needed. The customer was asked to send the rest.`);
        return set(p, { status: 'underpaid', received: gross, deposits }, p.status === 'underpaid' && p.received === gross ? '' : `underpaid: ${fixed(gross, 8)} of ${p.quote.amount} ${c.symbol}`);
      }
      if (pending.length) return set(p, { received: gross, deposits });  // more on its way: wait for it too
      if (gross > p.quote.amountNum * 1.005) onAdmin(p, 'overpaid', `${fixed(gross, 8)} ${c.symbol} received, ${p.quote.amount} ${c.symbol} asked: the rest is sold and paid out too.`);
      p = set(p, { status: 'credited', received: gross, depositFee: fee, deposits, creditedAt: new Date().toISOString() }, `credited: ${fixed(gross, 8)} ${c.symbol} (deposit fee ${fixed(fee, 8)})`);
    }
    // 5. selling for euros, only while Kraken and the market are open
    if (p.status === 'credited') {
      const r = await ready(p.coin);
      if (!r.ok) return p.waiting === r.why ? p : set(p, { waiting: r.why }, `waiting to sell: ${r.why}`);
      const pair = r.pair, decimals = Number.isFinite(Number(pair.lot_decimals)) ? Number(pair.lot_decimals) : 8;
      const bal = await kraken.balanceEx();
      const key = pair.base || c.asset;
      const avail = bal && bal[key] ? num(bal[key].balance) - num(bal[key].hold_trade) : null;
      let volume = floorTo(num(p.received) - num(p.depositFee), decimals);
      if (avail != null) volume = Math.min(volume, floorTo(avail, decimals));
      if (volume < num(pair.ordermin)) return p.waiting === 'balance' ? p : set(p, { waiting: 'balance' }, `waiting: ${volume} ${c.symbol} available at Kraken, the minimum order is ${pair.ordermin}`);
      const res = await kraken.addOrder({ pair: c.pair, type: 'sell', ordertype: 'market', volume: volume.toFixed(decimals), oflags: 'fciq', userref: (parseInt(crypto.createHash('sha1').update(p.id).digest('hex').slice(0, 7), 16)) });
      const txid = [].concat((res && res.txid) || [])[0];
      if (!txid) throw new Error('Kraken gave no order id');
      p = set(p, { status: 'selling', sell: { txid, volume, at: new Date().toISOString() }, waiting: null }, `market sell order for ${volume} ${c.symbol} (${txid})`);
    }
    if (p.status === 'selling') {
      const o = ((await kraken.queryOrders(p.sell.txid)) || {})[p.sell.txid];
      if (!o) return p;
      if (o.status === 'closed') {
        const cost = num(o.cost), fee = num(o.fee), eurNet = floorTo(cost - fee, 2);
        p = set(p, { status: 'sold', sell: { ...p.sell, cost, fee, price: num(o.price), eurNet, doneAt: new Date().toISOString() } }, `sold for € ${cost.toFixed(2)} (trading fee € ${fee.toFixed(2)}): € ${eurNet.toFixed(2)} to withdraw`);
      } else if (['canceled', 'expired'].includes(o.status)) {
        return set(p, { status: 'credited', sell: null }, `the sell order was ${o.status}: trying again`);
      } else return p;
    }
    // 6. + 7. withdrawable? then by SEPA to the bank
    if (p.status === 'attention' && p.withdrawal && (p.withdrawal.attempts || 1) < 3 && Date.now() > Date.parse(p.withdrawal.failedAt || 0) + 3600e3) p = set(p, { status: 'sold' }, 'trying the withdrawal again');
    if (p.status === 'sold') {
      const key = cfg().withdrawKey;
      if (!key) return p.waiting === 'key' ? p : set(p, { waiting: 'key' }, 'waiting: no withdrawal key set (Shop → Payments → Kraken)');
      const bal = await kraken.balanceEx();
      const eurAvail = bal && bal.ZEUR ? num(bal.ZEUR.balance) - num(bal.ZEUR.hold_trade) : 0;
      if (eurAvail + 1e-9 < p.sell.eurNet) return p.waiting === 'eur' ? p : set(p, { waiting: 'eur' }, `waiting: € ${eurAvail.toFixed(2)} available of € ${p.sell.eurNet.toFixed(2)}`);
      const info = await kraken.withdrawInfo('EUR', key, p.sell.eurNet.toFixed(2));
      if (num(info && info.limit) + 1e-9 < p.sell.eurNet) return p.waiting === 'limit' ? p : set(p, { waiting: 'limit' }, `waiting: € ${num(info && info.limit).toFixed(2)} withdrawable of € ${p.sell.eurNet.toFixed(2)}`);
      const w = await kraken.withdraw('EUR', key, p.sell.eurNet.toFixed(2));
      if (!w || !w.refid) throw new Error('Kraken gave no withdrawal reference');
      const attempts = ((p.withdrawal && p.withdrawal.attempts) || 0) + 1;
      p = set(p, { status: 'withdrawing', waiting: null, withdrawal: { refid: w.refid, amount: p.sell.eurNet, fee: num(info && info.fee), status: 'Initial', attempts, at: new Date().toISOString() } }, `SEPA withdrawal of € ${p.sell.eurNet.toFixed(2)} to "${key}" requested (${w.refid})`);
    }
    if (p.status === 'withdrawing') {
      const w = ((await kraken.withdrawStatus('EUR')) || []).find((x) => x.refid === p.withdrawal.refid);
      if (!w) return p;
      const prop = String(w['status-prop'] || '');
      if (w.status === 'Failure' || /cancel|return|fail/i.test(prop)) {
        const left = 3 - (p.withdrawal.attempts || 1);
        onAdmin(p, 'withdrawal', `The SEPA withdrawal ${p.withdrawal.refid} of € ${p.withdrawal.amount.toFixed(2)} failed at Kraken (${w.status}${prop ? ', ' + prop : ''}). Nothing was sent or ordered; the money is still at Kraken. ${left > 0 ? `Tried again in an hour (${left} more ${left === 1 ? 'time' : 'times'}).` : 'Check the withdrawal key and your bank account in Kraken, then withdraw it yourself and mark the order as paid.'}`);
        return set(p, { status: 'attention', withdrawal: { ...p.withdrawal, status: w.status, prop, failedAt: new Date().toISOString() } }, `the withdrawal failed: ${w.status} ${prop}`.trim());
      }
      if (['Settled', 'Success'].includes(w.status)) return set(p, { status: 'paid', paidAt: new Date().toISOString(), withdrawal: { ...p.withdrawal, status: w.status } }, `withdrawal ${w.status}: paid`);
      if (w.status !== p.withdrawal.status) return set(p, { withdrawal: { ...p.withdrawal, status: w.status } }, `withdrawal ${w.status}`);
    }
    return p;
  }

  // one payment, never twice at the same time and at most every `gap` ms (the order page asks every few seconds)
  const running = new Set(), lastRun = new Map();
  async function advance(id, { gap = 0 } = {}) {
    let p = store.get(id);
    if (!p || !OPEN.includes(p.status) || running.has(id)) return p;
    if (gap && Date.now() - (lastRun.get(id) || 0) < gap * scale) return p;
    running.add(id); lastRun.set(id, Date.now());
    try { p = await step(p); }
    catch (e) { p = store.put(id, { lastError: e.message, log: note(p, 'error: ' + e.message) }); log(`[kraken] ${id}: ${e.message}`); }
    finally { running.delete(id); }
    return p;
  }
  async function tick() { const out = []; for (const p of store.open()) out.push(await advance(p.id)); return out; }

  // test mode only: the customer "sends" the quoted amount (or `amount`)
  function simulateDeposit(id, amount = null, depositStatus = 'Success') {
    const p = store.get(id);
    if (live || !p || !p.address || !kraken.deposit) return false;
    kraken.deposit(COINS[p.coin].asset, p.address, amount ?? p.quote.amount, depositStatus);
    lastRun.delete(id);
    return true;
  }
  // a transaction hash the customer's browser wallet reported (shown to the customer; the deposit still decides)
  function walletSent(id, tx) {
    const p = store.get(id);
    if (!p || !['awaiting', 'underpaid'].includes(p.status) || !/^0x[0-9a-fA-F]{64}$/.test(String(tx || ''))) return null;
    return store.put(id, { walletTx: String(tx), log: note(p, `the customer's wallet sent ${tx}`) });
  }

  return { live, COINS, ready, online, available, quote, createPayment, requote, status, publicView, advance, tick, simulateDeposit, walletSent, step, cfg };
}

// ======================================================================= the CMS provider
const PAY = 'shop_kraken_pay', SIM = 'shop_kraken_sim';
const settingStore = (key) => {
  const all = () => db.getSetting(key, {}) || {};
  return {
    get: (id) => all()[id] || null,
    put(id, patch) {
      const a = { ...all() };
      a[id] = { ...(a[id] || {}), ...patch, updatedAt: new Date().toISOString() };
      // done payments are kept half a year
      const old = Date.now() - 183 * 864e5;
      for (const [k, v] of Object.entries(a)) if (!OPEN.includes(v.status) && Date.parse(v.updatedAt || v.createdAt || 0) < old) delete a[k];
      db.setSetting(key, a);
      return a[id];
    },
    open: () => Object.values(all()).filter((p) => OPEN.includes(p.status)),
    all: () => Object.values(all()),
  };
};
const store = settingStore(PAY);

// order events and notifications for the shop owner (the order's id is the payment's ref)
function orderEvent(rec, text) { try { if (rec.ref) db.get().prepare('INSERT INTO order_events (order_id, type, message) VALUES (?,?,?)').run(rec.ref, 'payment', String(text).slice(0, 500)); } catch { /* no shop tables */ } }
function notifyOwner(rec, kind, text) {
  orderEvent(rec, `Kraken: ${text}`);
  try {
    const o = rec.ref && db.get().prepare('SELECT number FROM orders WHERE id = ?').get(rec.ref);
    require('../../notifications').send({ type: 'orders', title: 'Crypto payment of order {} needs you', args: [o ? o.number : rec.id], body: text, link: rec.ref ? '#/orders/' + rec.ref : '' });
  } catch { /* notifications off */ }
}
const STEP_TEXT = { awaiting: 'waiting for the crypto payment', confirming: 'the crypto payment was seen, waiting for the network', underpaid: 'not enough crypto received yet', credited: 'the crypto is in at Kraken', selling: 'selling the crypto for euros', sold: 'sold, waiting until the euros can be withdrawn', withdrawing: 'the euros are on their way to the bank account', attention: 'the withdrawal failed: see the notifications', paid: 'the withdrawal went out: paid', expired: 'no crypto payment arrived: expired' };

// the Kraken client of a mode: live the real one with the keys; test a simulated one with Kraken's real public data
// (its deposits, orders and withdrawals kept in the setting 'shop_kraken_sim'). hemweb.nl makes its own engine on it.
function clientFor(cfg, mode) {
  const live = mode === 'live';
  const real = createKraken({ key: live ? cfg.api_key : '', secret: live ? cfg.api_secret : '' });
  return live ? real : createFakeKraken(real, { load: () => db.getSetting(SIM, null), save: (s) => db.setSetting(SIM, s) });
}
// one engine per mode and set of keys
const engines = new Map();
const SCALE = () => (process.env.HEMWEB_KRAKEN_CACHE_SCALE !== undefined ? Number(process.env.HEMWEB_KRAKEN_CACHE_SCALE) : 1);
function engineFor(cfg, mode) {
  const live = mode === 'live';
  const sig = live ? crypto.createHash('sha256').update(`${cfg.api_key}|${cfg.api_secret}`).digest('hex').slice(0, 12) : 'test';
  const k = `${mode}:${sig}`;
  if (engines.has(k)) { const e = engines.get(k); e.cfgRef.cfg = cfg; return e; }
  const cfgRef = { cfg };
  const kraken = clientFor(cfg, mode);
  const e = createCryptoPay({
    kraken, store, live, log: (m) => console.warn(m), scale: SCALE(),
    conf: () => ({ coins: coinsOf(cfgRef.cfg), surcharge: num(cfgRef.cfg.surcharge === '' ? 10 : cfgRef.cfg.surcharge), minutes: cfgRef.cfg.minutes, withdrawKey: cfgRef.cfg.withdraw_key || (live ? '' : 'Test bank account') }),
    onChange: (rec) => orderEvent(rec, `Kraken: ${STEP_TEXT[rec.status] || rec.status}`),
    onAdmin: notifyOwner,
  });
  e.cfgRef = cfgRef;
  engines.set(k, e);
  return e;
}
// the coins this shop offers: all of them (each can be switched off as a payment method)
const coinsOf = () => Object.keys(COINS);

// is Kraken ready per coin, kept up to date in the background (checkout's method list is synchronous)
const health = { test: { at: 0, coins: {} }, live: { at: 0, coins: {} } };
let checking = { test: null, live: null };
function warm(cfg, mode) {
  const h = health[mode];
  if (checking[mode] || Date.now() - h.at < 60e3 * SCALE()) return checking[mode];
  checking[mode] = (async () => {
    try {
      const e = engineFor(cfg, mode), coins = {};
      for (const id of Object.keys(COINS)) coins[id] = await e.ready(id);
      health[mode] = { at: Date.now(), coins };
    } catch { health[mode] = { at: Date.now(), coins: {} }; }
    finally { checking[mode] = null; }
  })();
  return checking[mode];
}
const modeOf = (cfg) => (cfg && cfg.mode === 'live' ? 'live' : 'test');
const liveReady = (cfg) => !!(cfg.api_key && cfg.api_secret && cfg.withdraw_key);

const methodList = [{ id: 'crypto', name: 'Crypto', desc: 'Bitcoin, Ether, Litecoin, Dogecoin, Solana, USDC, Tether, Pepecoin' },
  ...Object.entries(COINS).map(([id, c]) => ({ id: id.toLowerCase().replace('_', '-'), name: c.name, desc: `${c.symbol} on ${c.network}`, param: id }))];

module.exports = {
  id: 'kraken', name: 'Kraken (crypto)', checkoutName: 'Crypto',
  about: 'Customers pay in crypto from any wallet, also a browser wallet like MetaMask; Kraken sells it for euros right away and pays them out to your bank account. The order counts as paid once the euros are on their way. A surcharge (10% by default) and every Kraken fee are added to the amount the customer sends.',
  methods: 'Bitcoin, Ether, Litecoin, Dogecoin, Solana, USDC, Tether, Pepecoin',
  methodList,
  refundNote: 'send the crypto back from Kraken yourself, or transfer euros to the customer',
  setup: 'Kraken → Settings → API → Create API key with: Query Funds, Deposit Funds, Create & Modify Orders, Query Open Orders & Trades, Query Closed Orders & Trades, Withdraw Funds. Save your bank account in Kraken (Funding → Withdraw → EUR → SEPA) under a name: that name is the withdrawal key. In test mode nothing is needed: payments are simulated.',
  fields: [
    { name: 'api_key', label: 'API key', secret: true, placeholder: 'API key', hint: 'Needed for live payments. The key can trade and withdraw: keep it only here.' },
    { name: 'api_secret', label: 'Private key', secret: true, placeholder: 'Private key', check: (v) => (/^[A-Za-z0-9+/=]{40,200}$/.test(v) ? null : 'the private key is the long base64 text Kraken shows once') },
    { name: 'withdraw_key', label: 'Withdrawal key', placeholder: 'My bank account', hint: 'The name of your bank account in Kraken (Funding → Withdraw → EUR). The euros go there.', max: 64 },
    { name: 'surcharge', label: 'Surcharge (%)', default: '10', hint: 'On top of the order amount, besides Kraken’s fees.', check: (v) => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) && n >= 0 && n <= 50 ? null : 'the surcharge is between 0 and 50%'; } },
    { name: 'minutes', label: 'Price holds (minutes)', default: '30', check: (v) => { const n = Number(v); return Number.isInteger(n) && n >= 10 && n <= 180 ? null : 'between 10 and 180 minutes'; } },
  ],
  COINS, createCryptoPay, engineFor, clientFor, liveReady, store,

  // test mode: always (simulated); live: the API key, the private key and the withdrawal key, and Kraken not known to be down
  ready(cfg) {
    const mode = modeOf(cfg);
    if (mode === 'live' && !liveReady(cfg)) return false;
    const h = health[mode];
    return !h.at || Object.values(h.coins).some((r) => r.ok);
  },
  // checkout: a coin only while its network, market and Kraken are open (unknown yet: offered; create() checks again)
  offers(cfg, method) {
    const mode = modeOf(cfg), h = health[mode];
    warm(cfg, mode);
    if (!h.at) return true;
    if (!method || !method.param) return Object.values(h.coins).some((r) => r.ok);
    return !!(h.coins[method.param] && h.coins[method.param].ok);
  },
  warm: (cfg) => warm(cfg, modeOf(cfg)),

  async create({ order, cart, cfg, mode, method, lang, description }) {
    const e = engineFor(cfg, mode);
    const coin = method && method.param ? method.param : null;
    try {
      const rec = await e.createPayment({ eur: cart.total_cents / 100, coin, ref: order.id, lang, description });
      return { id: rec.id, redirect: null };
    } catch (err) {
      throw new PayError('Kraken', `paying in crypto is not possible right now (${err.message}). Choose another way to pay.`, 400);
    }
  },
  async fetch(order, cfg) {
    const rec0 = store.get(order.payment_id);
    if (!rec0) return null;
    const e = engineFor(cfg, rec0.mode === 'live' ? 'live' : 'test');
    const rec = await e.advance(rec0.id, { gap: 15e3 });
    return { id: rec.id, status: e.status(rec), method: rec.coin ? `${COINS[rec.coin].name} · Kraken` : 'Crypto · Kraken' };
  },
  // the order page: what to send where, or which coin
  view(order, cfg) {
    const rec = store.get(order.payment_id);
    if (!rec) return null;
    const e = engineFor(cfg, rec.mode === 'live' ? 'live' : 'test');
    const v = e.publicView(rec);
    if (['choose', 'awaiting'].includes(rec.status) && !rec.received) {
      const h = health[rec.mode === 'live' ? 'live' : 'test'];
      const s = db.getSetting('shop', {}) || {};
      const offered = require('./index').available(s, order.total_cents).filter((m) => m.provider === 'kraken').map((m) => m.method);
      v.coins = Object.entries(COINS).filter(([id]) => (!h.at || (h.coins[id] && h.coins[id].ok)) && (offered.includes('crypto') || offered.includes(id.toLowerCase().replace('_', '-'))))
        .map(([id, c]) => ({ id, name: c.name, symbol: c.symbol, network: c.network }));
    }
    return v;
  },
  // the box of the order page for another page (hemweb.nl's order status), in the page's language; payUrl and
  // statusUrl: that site's own addresses for the actions and the status ({ status, payment })
  renderBox(v, { lang = 'en', token = '', payUrl = '', statusUrl = '', currency = 'EUR' } = {}) {
    const ui = require('../../../core/ui-i18n'), h = require('../../../core/blocks').helpers;
    const T = (x, ...a) => ui.t(lang, x, ...a);
    const html = require('../pages').cryptoBox(v, { T, h, o: { token, currency } });
    return payUrl ? html.replace('<div class="card bank-box crypto-box"', `<div class="card bank-box crypto-box" data-pay-url="${h.esc(payUrl)}" data-status-url="${h.esc(statusUrl)}"`) : html;
  },
  // the customer on the order page: { action: 'coin', coin } | { action: 'requote' } | { action: 'wallet', tx } | { action: 'simulate' } (test mode)
  async action(order, cfg, body) {
    const rec = store.get(order.payment_id);
    if (!rec) throw new PayError('Kraken', 'payment not found', 404);
    const e = engineFor(cfg, rec.mode === 'live' ? 'live' : 'test');
    const a = String((body && body.action) || '');
    if (a === 'coin' || a === 'requote') {
      const coin = a === 'coin' ? String(body.coin || '').toUpperCase() : rec.coin;
      if (!COINS[coin]) throw new PayError('Kraken', 'choose a coin', 400);
      const v = module.exports.view(order, cfg);
      if (a === 'coin' && v.coins && !v.coins.some((c) => c.id === coin)) throw new PayError('Kraken', `${COINS[coin].name} is not available right now`, 400);
      let next;
      try { next = await e.requote(rec.id, coin); } catch (err) { throw new PayError('Kraken', err.message, 400); }
      if (!next) throw new PayError('Kraken', 'this payment can no longer be changed', 400);
      return { ok: true };
    }
    if (a === 'wallet') { if (!e.walletSent(rec.id, body.tx)) throw new PayError('Kraken', 'not a transaction hash', 400); return { ok: true }; }
    if (a === 'simulate') {
      if (rec.mode === 'live') throw new PayError('Kraken', 'only in test mode', 400);
      if (!e.simulateDeposit(rec.id, body.amount || null)) throw new PayError('Kraken', 'choose a coin first', 400);
      await e.advance(rec.id);
      return { ok: true };
    }
    throw new PayError('Kraken', 'unknown action', 400);
  },
  // the money is at Kraken or on its way to the bank: refund it from Kraken or the bank yourself
  async test(cfg, mode) {
    const e = engineFor(cfg, mode);
    const o = await e.online();
    if (!o.ok) throw new PayError('Kraken', o.why, 400);
    const coins = await e.available();
    if (mode !== 'live') return { message: `Test mode: prices and market status are Kraken’s real ones, payments are simulated. Open now: ${coins.map((c) => c.name).join(', ') || 'none'}.` };
    if (!liveReady(cfg)) throw new PayError('Kraken', 'fill in the API key, the private key and the withdrawal key', 400);
    const k = createKraken({ key: cfg.api_key, secret: cfg.api_secret });
    let fee = '';
    try { await k.balanceEx(); } catch (err) { throw new PayError('Kraken', `the API key does not work (${err.message})`, 400); }
    try { const i = await k.withdrawInfo('EUR', cfg.withdraw_key, '10.00'); fee = i && i.fee != null ? ` (fee € ${num(i.fee).toFixed(2)})` : ''; }
    catch (err) { throw new PayError('Kraken', `the withdrawal key "${cfg.withdraw_key}" does not work (${err.message}): check its name in Kraken and that the API key may withdraw`, 400); }
    health.live.at = 0; warm(cfg, 'live');
    return { message: `Connected. Kraken is online; customers can pay with ${coins.map((c) => c.name).join(', ') || 'no coin right now'}. The euros go to "${cfg.withdraw_key}"${fee}.` };
  },
};
