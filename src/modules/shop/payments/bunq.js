'use strict';
// bunq Business: a bunq.me payment link per order (iDEAL, cards, Bancontact, bunq, …) on the shop owner's bunq account.
// The bunq API needs a small handshake before the first call, which the CMS does once and remembers (encrypted):
//   1. POST /installation { client_public_key } → installation token + bunq's public key (an RSA key pair of the CMS)
//   2. POST /device-server { description, secret: API key, permitted_ips: ['*'] } (signed)
//   3. POST /session-server { secret: API key } → session token + user id (signed; again when the session ran out)
// Requests with a body carry X-Bunq-Client-Signature: base64 RSA-SHA256 over the body, with the CMS's private key.
//   - bunq.me tab: POST /user/{u}/monetary-account/{a}/bunqme-tab { bunqme_tab_entry: { amount_inquired, description,
//     redirect_url } } → its id; GET it for bunqme_tab_share_url, status and result_inquiries (the payments).
//   - callbacks (category BUNQME_TAB) need https; "Test the details" registers them when the site has a public address.
// Sandbox: public-api.sandbox.bunq.com with a sandbox API key (POST /v1/sandbox-user-company makes one). A refund is a
// payment back to the account the customer paid from (POST /payment, signed).
const crypto = require('crypto');
const db = require('../../../core/db');
const security = require('../../../core/security');
const config = require('../../../core/config');
const { call, PayError } = require('./http');

const API = (mode) => (process.env.HEMWEB_BUNQ_API || (mode === 'live' ? 'https://api.bunq.com/v1' : 'https://public-api.sandbox.bunq.com/v1')).replace(/\/$/, '');
const STORE = 'shop_bunq';
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);

function headers(token, body) {
  const h = { 'Cache-Control': 'no-cache', 'X-Bunq-Language': 'en_US', 'X-Bunq-Region': 'nl_NL', 'X-Bunq-Geolocation': '0 0 0 0 000', 'X-Bunq-Client-Request-Id': crypto.randomUUID() };
  if (token) h['X-Bunq-Client-Authentication'] = token;
  return h;
}
// the stored context of one mode: { key (hash of the API key), priv, install, server_key, session, user, account }
const load = (mode) => { try { return JSON.parse(security.decrypt((db.getSetting(STORE, {}) || {})[mode] || '') || 'null'); } catch { return null; } };
const keep = (mode, ctx) => { const all = { ...(db.getSetting(STORE, {}) || {}) }; all[mode] = ctx ? security.encrypt(JSON.stringify(ctx)) : ''; db.setSetting(STORE, all); };
const pick = (resp, type) => ((resp && resp.Response) || []).map((x) => x[type]).find(Boolean);

async function request(mode, ctx, method, path, body, { token } = {}) {
  const text = body === undefined ? undefined : JSON.stringify(body);
  const h = { ...headers(token === undefined ? ctx && ctx.session : token), 'Content-Type': 'application/json' };
  if (text !== undefined && ctx && ctx.priv) h['X-Bunq-Client-Signature'] = crypto.sign('sha256', Buffer.from(text), ctx.priv).toString('base64');
  return call('bunq', API(mode) + path, { method, headers: h, body: text });
}

// the handshake, done once per API key and mode; a new session when the old one expired
async function context(cfg, mode, { fresh = false } = {}) {
  let ctx = load(mode);
  if (!ctx || ctx.key !== hash(cfg.api_key)) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const inst = await request(mode, null, 'POST', '/installation', { client_public_key: publicKey }, { token: null });
    const tok = pick(inst, 'Token'), sk = pick(inst, 'ServerPublicKey');
    if (!tok || !tok.token) throw new PayError('bunq', 'the installation returned no token', 502);
    ctx = { key: hash(cfg.api_key), priv: privateKey, install: tok.token, server_key: sk ? sk.server_public_key : '' };
    await request(mode, ctx, 'POST', '/device-server', { description: `HemWeb CMS ${config.CMS_VERSION}`, secret: cfg.api_key, permitted_ips: ['*'] }, { token: ctx.install });
    fresh = true;
  }
  if (fresh || !ctx.session) {
    const s = await request(mode, ctx, 'POST', '/session-server', { secret: cfg.api_key }, { token: ctx.install });
    const tok = pick(s, 'Token'), user = pick(s, 'UserCompany') || pick(s, 'UserPerson') || pick(s, 'UserApiKey');
    if (!tok || !user) throw new PayError('bunq', 'no session was returned', 502);
    ctx.session = tok.token; ctx.user = user.id; ctx.account = null;
  }
  const want = String(cfg.iban || '').replace(/\s+/g, '').toUpperCase();
  if (!ctx.account || ctx.want !== want) {
    const r = await request(mode, ctx, 'GET', `/user/${ctx.user}/monetary-account-bank`);
    const accounts = ((r && r.Response) || []).map((x) => x.MonetaryAccountBank).filter((a) => a && a.status === 'ACTIVE');
    const a = (want && accounts.find((x) => (x.alias || []).some((al) => al.type === 'IBAN' && String(al.value).replace(/\s+/g, '').toUpperCase() === want))) || accounts[0];
    if (!a) throw new PayError('bunq', want ? `no active account with IBAN ${want}` : 'no active bank account found', 400);
    ctx.account = a.id; ctx.want = want; ctx.iban = ((a.alias || []).find((al) => al.type === 'IBAN') || {}).value || '';
  }
  keep(mode, ctx);
  return ctx;
}
// a call with the session; once more with a new session when bunq says it ran out
async function withSession(cfg, mode, fn) {
  let ctx = await context(cfg, mode);
  try { return await fn(ctx); }
  catch (e) {
    if (e.providerStatus !== 401) throw e;
    ctx = await context(cfg, mode, { fresh: true });
    return fn(ctx);
  }
}

function normal(tab, total) {
  const paid = (tab.result_inquiries || []).reduce((a, r) => {
    const p = r && r.payment && (r.payment.Payment || r.payment);
    const v = p && p.amount ? Math.round(Math.abs(Number(p.amount.value)) * 100) : 0;
    return a + v;
  }, 0);
  const status = total && paid >= total ? 'paid' : tab.status === 'CANCELLED' ? 'canceled' : tab.status === 'EXPIRED' ? 'expired' : 'open';
  return { id: String(tab.id), status, method: 'bunq.me' };
}

module.exports = {
  id: 'bunq', name: 'bunq', checkoutName: 'iDEAL, card or bunq (bunq.me)',
  about: 'A bunq.me payment link on your bunq Business account: the customer pays with iDEAL, a card, Bancontact or bunq.',
  methods: 'iDEAL, credit card, Bancontact, bunq',
  methodList: [{ id: 'bunqme', name: 'bunq.me', desc: 'iDEAL, credit card, Bancontact, bunq' }],
  setup: 'bunq app → Profile → Settings → Developers → API keys → add a key. Sandbox: a sandbox API key (POST https://public-api.sandbox.bunq.com/v1/sandbox-user-company). Callbacks need a public https address.',
  fields: [
    { name: 'api_key', label: 'API key', secret: true, mode: true, placeholder: 'API key', hint: 'The key can move money: keep it only here.' },
    { name: 'iban', label: 'Receive on IBAN (optional)', placeholder: 'NL00BUNQ0123456789', hint: 'Empty: the first active account.', max: 34,
      check: (v) => (/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(v.replace(/\s+/g, '').toUpperCase()) ? null : 'that is not an IBAN') },
  ],
  webhookPath: true,
  ready: (cfg) => !!cfg.api_key,
  reset: () => db.setSetting(STORE, {}),
  async create({ order, cart, cfg, mode, urls, description }) {
    return withSession(cfg, mode, async (ctx) => {
      const r = await request(mode, ctx, 'POST', `/user/${ctx.user}/monetary-account/${ctx.account}/bunqme-tab`, { bunqme_tab_entry: {
        amount_inquired: { value: (Math.round(cart.total_cents) / 100).toFixed(2), currency: cart.currency || 'EUR' },
        description: String(description || order.number).slice(0, 140), redirect_url: urls.ret } });
      const id = (pick(r, 'Id') || {}).id;
      if (!id) throw new PayError('bunq', 'no payment link was made', 502);
      const tab = pick(await request(mode, ctx, 'GET', `/user/${ctx.user}/monetary-account/${ctx.account}/bunqme-tab/${id}`), 'BunqMeTab') || {};
      if (!tab.bunqme_tab_share_url) throw new PayError('bunq', 'the payment link has no address', 502);
      return { id: `${ctx.account}:${id}`, redirect: tab.bunqme_tab_share_url };
    });
  },
  async fetch(order, cfg) {
    const [account, id] = String(order.payment_id).split(':');
    if (!id) return null;
    return withSession(cfg, order.payment_mode, async (ctx) => {
      const tab = pick(await request(order.payment_mode, ctx, 'GET', `/user/${ctx.user}/monetary-account/${account}/bunqme-tab/${id}`), 'BunqMeTab');
      if (!tab) throw new PayError('bunq', 'payment link not found', 404);
      return { ...normal(tab, order.total_cents), id: order.payment_id };
    });
  },
  async refund(order, cfg, cents, { note } = {}) {
    const [account, id] = String(order.payment_id).split(':');
    return withSession(cfg, order.payment_mode, async (ctx) => {
      const tab = pick(await request(order.payment_mode, ctx, 'GET', `/user/${ctx.user}/monetary-account/${account}/bunqme-tab/${id}`), 'BunqMeTab') || {};
      const paid = (tab.result_inquiries || []).map((r) => r && r.payment && (r.payment.Payment || r.payment)).find((p) => p && p.counterparty_alias);
      const who = paid && paid.counterparty_alias;
      if (!who || !who.iban) throw new PayError('bunq', 'the account the customer paid from is not known; refund in the bunq app', 400);
      const r = await request(order.payment_mode, ctx, 'POST', `/user/${ctx.user}/monetary-account/${account}/payment`, {
        amount: { value: (Math.round(cents) / 100).toFixed(2), currency: order.currency || 'EUR' },
        counterparty_alias: { type: 'IBAN', value: who.iban, name: String(who.display_name || who.name || order.customer.name || 'Customer').slice(0, 64) },
        description: String(note || 'Refund ' + order.number).slice(0, 140) });
      return { id: String((pick(r, 'Id') || {}).id || ''), status: 'processed' };
    });
  },
  // { NotificationUrl: { category, event_type, object: { BunqMeTab: {…} } | { BunqMeTabResultInquiry: {…} } } }:
  // unsigned for the CMS's purposes, so it only names the tab and the CMS asks bunq
  webhook(raw) {
    let n; try { n = JSON.parse(raw.toString('utf8')); } catch { return null; }
    const o = (n && n.NotificationUrl && n.NotificationUrl.object) || {};
    const tab = o.BunqMeTab || (o.BunqMeTabResultInquiry && { id: o.BunqMeTabResultInquiry.bunq_me_tab_id, monetary_account_id: o.BunqMeTabResultInquiry.monetary_account_id });
    if (!tab || !tab.id) return null;
    const acc = tab.monetary_account_id;
    return acc ? { by: 'payment_id', value: `${acc}:${tab.id}` } : { by: 'payment_suffix', value: `:${tab.id}` };
  },
  async test(cfg, mode, ctx = {}) {
    const c = await context(cfg, mode, { fresh: true });
    let note = '';
    if (ctx.webhook) {
      await request(mode, c, 'POST', `/user/${c.user}/notification-filter-url`, { notification_filters: [{ category: 'BUNQME_TAB', notification_target: ctx.webhook }] });
      note = ' bunq now sends payment callbacks to this site.';
    }
    return { message: `Connected (${mode}). Payments arrive on ${c.iban || 'account ' + c.account}.${note}` };
  },
};
