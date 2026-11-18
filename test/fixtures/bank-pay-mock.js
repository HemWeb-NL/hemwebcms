'use strict';
// A stand-in for Tikkie, Rabo Smart Pay, Pay. (ING Checkout), Revolut and bunq, for tests and for trying the checkout
// by hand. const m = await bankPayMock(); env: m.env (HEMWEB_TIKKIE_API, HEMWEB_RABO_API, HEMWEB_PAYNL_API,
// HEMWEB_PAYNL_REST, HEMWEB_REVOLUT_API, HEMWEB_BUNQ_API).
// Payment pages: GET /tikkie/pay/<token>, /rabo/pay/<id>?result=COMPLETED|CANCELLED, /paynl/pay/<id>?result=paid|cancel,
// /revolut/pay/<id>?result=paid|cancel, /bunq/pay/<id>. The mock posts no status messages itself (the shop under test
// has no public address); the helpers below make the messages the providers would send.
// Credentials it accepts: Tikkie API key "tikkie-key" (+ app token from /sandboxapps or "tikkie-app"), Rabo refresh
// token "rabo-refresh" with signing key RABO_KEY, Pay. AT-1234-5678 + PAYNL_TOKEN on SL-1234-5678, Revolut
// "sk_mock_revolut", bunq API key "bunq-key".
// node test/fixtures/bank-pay-mock.js [port] starts one by hand.
const http = require('http');
const crypto = require('crypto');

const RABO_KEY = Buffer.from('rabo-signing-key-for-tests-0123456789').toString('base64');
const PAYNL_TOKEN = 'a'.repeat(32) + '0123abcd';
const sha512 = (fields, key) => crypto.createHmac('sha512', Buffer.from(key, 'base64')).update(fields.join(',')).digest('hex');

function bankPayMock({ port = 0 } = {}) {
  const calls = [], tikkie = new Map(), rabo = new Map(), paynl = new Map(), revolut = new Map(), bunq = { tabs: new Map(), keys: [], sessions: new Set(), filters: [], payments: [] };
  const raboResults = [], hooks = { tikkie: [], revolut: [] };
  let n = 0, sessionNo = 0;
  const id = (p) => p + (++n) + crypto.randomBytes(4).toString('hex');
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    const url = new URL(req.url, 'http://x');
    const p = url.pathname, h = req.headers;
    calls.push({ method: req.method, path: p, query: Object.fromEntries(url.searchParams), headers: h, body });
    const json = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    const redirect = (to) => { res.writeHead(302, { Location: to }); res.end(); };
    const base = `http://localhost:${server.address().port}`;
    let b = {}; try { b = body ? JSON.parse(body) : {}; } catch { b = {}; }
    let m;

    // ---------------- Tikkie ----------------
    if (p.startsWith('/tikkie/')) {
      m = /^\/tikkie\/pay\/([\w-]+)$/.exec(p);
      if (m) {
        const r = tikkie.get(m[1]); if (!r) return json(404, {});
        r.numberOfPayments = 1; r.totalAmountPaidInCents = r.amountInCents; r.status = 'OPEN';
        r.payments = [{ paymentToken: 'pt-' + (++n), amountInCents: r.amountInCents, refunds: [] }];
        res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<p>Paid with Tikkie</p>');
      }
      if (h['api-key'] !== 'tikkie-key') return json(401, { errors: [{ code: 'INVALID_API_KEY', message: 'API key invalid' }] });
      if (p === '/tikkie/sandboxapps' && req.method === 'POST') return json(201, { appToken: 'sandbox-app-' + (++n) });
      if (!/^(sandbox-app-\d+|tikkie-app)$/.test(h['x-app-token'] || '')) return json(401, { errors: [{ code: 'INVALID_APP_TOKEN', message: 'App token invalid' }] });
      if (p === '/tikkie/paymentrequestssubscription' && req.method === 'POST') { hooks.tikkie.push(b.url); return json(201, { subscriptionId: 'sub-' + (++n) }); }
      if (p === '/tikkie/paymentrequests' && req.method === 'POST') {
        if (!b.description || !(b.amountInCents > 0)) return json(400, { errors: [{ code: 'DESCRIPTION_MISSING', message: 'Description or amount missing' }] });
        if (String(b.description).length > 35 || String(b.referenceId || '').length > 35) return json(400, { errors: [{ code: 'TOO_LONG', message: 'Description or reference too long' }] });
        const t = id('prt');
        const r = { paymentRequestToken: t, url: `${base}/tikkie/pay/${t}`, amountInCents: b.amountInCents, description: b.description, referenceId: b.referenceId, expiryDate: b.expiryDate,
          createdDateTime: new Date().toISOString(), status: 'OPEN', numberOfPayments: 0, totalAmountPaidInCents: 0, payments: [] };
        tikkie.set(t, r);
        const { payments, ...out } = r; return json(201, out);
      }
      if (p === '/tikkie/paymentrequests' && req.method === 'GET') return json(200, { paymentRequests: [], totalElementCount: tikkie.size });
      m = /^\/tikkie\/paymentrequests\/([\w-]+)$/.exec(p);
      if (m && req.method === 'GET') { const r = tikkie.get(m[1]); if (!r) return json(404, { errors: [{ code: 'NOT_FOUND', message: 'Payment request not found' }] }); const { payments, ...out } = r; return json(200, out); }
      m = /^\/tikkie\/paymentrequests\/([\w-]+)\/payments$/.exec(p);
      if (m && req.method === 'GET') { const r = tikkie.get(m[1]); return r ? json(200, { payments: r.payments, totalElementCount: r.payments.length }) : json(404, {}); }
      m = /^\/tikkie\/paymentrequests\/([\w-]+)\/payments\/([\w-]+)\/refunds$/.exec(p);
      if (m && req.method === 'POST') {
        const r = tikkie.get(m[1]), pm = r && r.payments.find((x) => x.paymentToken === m[2]);
        if (!pm) return json(404, {});
        if (b.amountInCents > pm.amountInCents) return json(400, { errors: [{ code: 'REFUND_TOO_HIGH', message: 'Refund amount too high' }] });
        pm.refunds.push(b.amountInCents);
        return json(201, { refundToken: 'rf-' + (++n), amountInCents: b.amountInCents, status: 'PENDING' });
      }
      return json(404, { errors: [{ code: 'NOT_FOUND', message: req.method + ' ' + p }] });
    }

    // ---------------- Rabo Smart Pay ----------------
    if (p.startsWith('/rabo/')) {
      if (p === '/rabo/gatekeeper/refresh') {
        if (h.authorization !== 'Bearer rabo-refresh') return json(401, { errorCode: 5001, consumerMessage: 'Invalid refresh token' });
        return json(200, { token: 'rabo-access', validUntil: new Date(Date.now() + 3600000).toISOString(), durationInMillis: 3600000 });
      }
      m = /^\/rabo\/pay\/([\w-]+)$/.exec(p);
      if (m) {
        const o = rabo.get(m[1]); if (!o) return json(404, {});
        const st = url.searchParams.get('result') || 'COMPLETED';
        o.status = st;
        raboResults.push({ merchantOrderId: o.merchantOrderId, omnikassaOrderId: o.omnikassaOrderId, poiId: 1000, orderStatus: st, orderStatusDateTime: new Date().toISOString(), errorCode: '',
          paidAmount: { currency: o.amount.currency, amount: st === 'COMPLETED' ? o.amount.amount : 0 }, totalAmount: o.amount,
          transactions: [{ id: 'tx-' + (++n), paymentBrand: o.paymentBrand || 'IDEAL', type: 'PAYMENT', status: st === 'COMPLETED' ? 'SUCCESS' : 'CANCELLED', amount: o.amount, confirmedAmount: o.amount }] });
        const q = new URLSearchParams({ order_id: o.merchantOrderId, status: st, signature: sha512([o.merchantOrderId, st], RABO_KEY) });
        return redirect(o.merchantReturnURL + (o.merchantReturnURL.includes('?') ? '&' : '?') + q);
      }
      if (p === '/rabo/order/server/api/v2/events/results/merchant.order.status.changed') {
        if (h.authorization !== 'Bearer rabo-notification') return json(401, { errorCode: 5001, consumerMessage: 'Invalid token' });
        const out = raboResults.splice(0, 2);
        return json(200, { moreOrderResultsAvailable: raboResults.length > 0, orderResults: out, signature: 'not-checked' });
      }
      if (h.authorization !== 'Bearer rabo-access') return json(401, { errorCode: 5001, consumerMessage: 'Invalid access token' });
      if (p === '/rabo/order/server/api/payment-brands') return json(200, { paymentBrands: [{ name: 'IDEAL', status: 'Active' }, { name: 'CARDS', status: 'Active' }, { name: 'PAYPAL', status: 'Inactive' }] });
      if (p === '/rabo/order/server/api/v2/order' && req.method === 'POST') {
        if (!/^[A-Za-z0-9]{1,24}$/.test(b.merchantOrderId || '')) return json(422, { errorCode: 5017, consumerMessage: 'merchantOrderId is invalid' });
        if (!b.merchantReturnURL) return json(422, { errorCode: 5017, consumerMessage: 'merchantReturnURL is required' });
        if (!b.amount || !(b.amount.amount > 0)) return json(422, { errorCode: 5017, consumerMessage: 'amount is required' });
        if (b.paymentBrandForce && !b.paymentBrand) return json(422, { errorCode: 5017, consumerMessage: 'paymentBrandForce needs paymentBrand' });
        const o = { ...b, omnikassaOrderId: crypto.randomUUID(), status: 'IN_PROGRESS' };
        rabo.set(o.omnikassaOrderId, o);
        return json(201, { redirectUrl: `${base}/rabo/pay/${o.omnikassaOrderId}`, omnikassaOrderId: o.omnikassaOrderId });
      }
      return json(404, { errorCode: 404, consumerMessage: req.method + ' ' + p });
    }

    // ---------------- Pay. (ING Checkout) ----------------
    if (p.startsWith('/paynl/') || p.startsWith('/paynl-rest/')) {
      m = /^\/paynl\/pay\/([\w-]+)$/.exec(p);
      if (m) {
        const o = paynl.get(m[1]); if (!o) return json(404, {});
        const ok = url.searchParams.get('result') !== 'cancel';
        o.status = ok ? { code: 100, action: 'PAID' } : { code: -90, action: 'CANCEL' };
        o.payments = [{ id: 'pay-' + (++n), paymentMethod: { id: (o.paymentMethod && o.paymentMethod.id) || 10 }, status: o.status }];
        return redirect(`${o.returnUrl}${o.returnUrl.includes('?') ? '&' : '?'}id=${o.id}&statusAction=${o.status.action}&statusCode=${o.status.code}&reference=${o.reference}`);
      }
      if (h.authorization !== 'Basic ' + Buffer.from('AT-1234-5678:' + PAYNL_TOKEN).toString('base64')) return json(401, { type: 'https://developer.pay.nl/docs/error-codes', title: 'Unauthorized', detail: 'Invalid credentials' });
      if (p === '/paynl-rest/v2/services/config') {
        if (url.searchParams.get('serviceId') !== 'SL-1234-5678') return json(404, { title: 'Not found', detail: 'Unknown service' });
        return json(200, { checkoutOptions: [{ tag: 'PM_10', name: 'iDEAL', paymentMethods: [{ id: 10, name: 'iDEAL' }] }, { tag: 'CNP', name: 'Cards', paymentMethods: [{ id: 706, name: 'Visa Mastercard' }] }] });
      }
      m = /^\/paynl-rest\/v2\/transactions\/([\w-]+)\/refund$/.exec(p);
      if (m && req.method === 'PATCH') {
        const o = [...paynl.values()].find((x) => x.orderId === m[1]);
        if (!o) return json(404, { title: 'Not found', detail: 'Transaction not found' });
        o.refunds = o.refunds || [];
        const left = o.amount.value - o.refunds.reduce((a, x) => a + x, 0);
        if (!b.amount || b.amount.value > left) return json(422, { title: 'Validation error', detail: 'Refund amount too high' });
        o.refunds.push(b.amount.value);
        return json(200, { orderId: o.orderId, transactionId: 'EX-1234-' + (++n), description: b.description, amount: o.amount, amountRefunded: { value: b.amount.value, currency: 'EUR' }, refundedTransactions: [{ amountRefunded: b.amount, refund: { id: 'RF-' + n } }] });
      }
      if (p === '/paynl/v1/orders' && req.method === 'POST') {
        if (b.serviceId !== 'SL-1234-5678') return json(422, { title: 'Validation error', detail: 'serviceId is invalid' });
        if (!b.amount || !(b.amount.value > 0)) return json(422, { title: 'Validation error', detail: 'amount.value is required' });
        if (b.reference && !/^[A-Za-z0-9-]+$/.test(b.reference)) return json(422, { title: 'Validation error', detail: 'reference may only hold letters, digits and hyphens' });
        const o = { id: crypto.randomUUID(), orderId: 'O' + (++n), type: 'sale', serviceId: b.serviceId, description: b.description, reference: b.reference, amount: b.amount, status: { code: 20, action: 'PENDING' },
          integration: { test: !!(b.integration && b.integration.test) }, returnUrl: b.returnUrl, exchangeUrl: b.exchangeUrl, paymentMethod: b.paymentMethod, payments: [] };
        paynl.set(o.id, o);
        return json(201, { ...o, links: { status: `${base}/paynl/v1/orders/${o.id}/status`, redirect: `${base}/paynl/pay/${o.id}`, checkout: `${base}/paynl/pay/${o.id}` } });
      }
      m = /^\/paynl\/v1\/orders\/([\w-]+)\/status$/.exec(p);
      if (m) { const o = paynl.get(m[1]); return o ? json(200, o) : json(404, { title: 'Not found', detail: 'Order not found' }); }
      return json(404, { title: 'Not found', detail: req.method + ' ' + p });
    }

    // ---------------- Revolut ----------------
    if (p.startsWith('/revolut/')) {
      m = /^\/revolut\/pay\/([\w-]+)$/.exec(p);
      if (m) {
        const o = revolut.get(m[1]); if (!o) return json(404, {});
        const ok = url.searchParams.get('result') !== 'cancel';
        o.state = ok ? 'completed' : 'cancelled';
        if (ok) o.payments = [{ id: 'rp-' + (++n), state: 'captured', payment_method: { type: 'CARD' } }];
        return redirect(o.redirect_url);
      }
      if (!/^Bearer sk_mock_revolut/.test(h.authorization || '')) return json(401, { code: 'unauthenticated', message: 'Authentication failed' });
      if (!h['revolut-api-version']) return json(400, { code: 'missing_api_version', message: 'Revolut-Api-Version header is required' });
      if (p === '/revolut/api/1.0/webhooks' && req.method === 'GET') return json(200, hooks.revolut.map(({ signing_secret, ...w }) => w));
      if (p === '/revolut/api/1.0/webhooks' && req.method === 'POST') { const w = { id: crypto.randomUUID(), url: b.url, events: b.events, signing_secret: 'wsk_' + crypto.randomBytes(12).toString('hex') }; hooks.revolut.push(w); return json(201, w); }
      m = /^\/revolut\/api\/1\.0\/webhooks\/([\w-]+)$/.exec(p);
      if (m) { const w = hooks.revolut.find((x) => x.id === m[1]); return w ? json(200, w) : json(404, {}); }
      if (p === '/revolut/api/orders' && req.method === 'POST') {
        if (!(b.amount > 0) || !b.currency) return json(422, { code: 'validation', message: 'amount and currency are required' });
        const o = { id: crypto.randomUUID(), token: crypto.randomUUID(), type: 'payment', state: 'pending', created_at: new Date().toISOString(), amount: b.amount, currency: b.currency,
          description: b.description, merchant_order_data: b.merchant_order_data, redirect_url: b.redirect_url, customer: b.customer, refunded_amount: 0, payments: [] };
        o.checkout_url = `${base}/revolut/pay/${o.id}`;
        revolut.set(o.id, o);
        return json(201, o);
      }
      m = /^\/revolut\/api\/orders\/([\w-]+)(\/refund)?$/.exec(p);
      if (m) {
        const o = revolut.get(m[1]); if (!o) return json(404, { code: 'not_found', message: 'Order not found' });
        if (!m[2]) return json(200, o);
        if (o.state !== 'completed') return json(422, { code: 'invalid_state', message: 'Only completed orders can be refunded' });
        if (o.refunded_amount + b.amount > o.amount) return json(422, { code: 'too_much', message: 'Refund exceeds the order amount' });
        o.refunded_amount += b.amount;
        return json(201, { id: crypto.randomUUID(), type: 'refund', state: 'processing', amount: b.amount, currency: b.currency, related_order_id: o.id });
      }
      return json(404, { code: 'not_found', message: req.method + ' ' + p });
    }

    // ---------------- bunq ----------------
    if (p.startsWith('/bunq/')) {
      const fail = (s, d) => json(s, { Error: [{ error_description: d, error_description_translated: d }] });
      const signed = () => {
        if (!body) return true;
        const sig = h['x-bunq-client-signature'];
        return !!sig && bunq.keys.some((k) => crypto.verify('sha256', Buffer.from(body), k, Buffer.from(sig, 'base64')));
      };
      m = /^\/bunq\/pay\/(\d+)$/.exec(p);
      if (m) {
        const t = bunq.tabs.get(+m[1]); if (!t) return json(404, {});
        t.result_inquiries.push({ payment: { Payment: { id: ++n, amount: { value: '-' + t.amount, currency: 'EUR' }, counterparty_alias: { iban: 'NL91ABNA0417164300', display_name: 'S. de Vries' } } } });
        return redirect(t.redirect_url);
      }
      if (!h['user-agent'] || !h['x-bunq-client-request-id']) return fail(400, 'Missing headers');
      if (p === '/bunq/installation' && req.method === 'POST') {
        if (!/BEGIN PUBLIC KEY/.test(b.client_public_key || '')) return fail(400, 'client_public_key missing');
        bunq.keys.push(b.client_public_key);
        return json(200, { Response: [{ Id: { id: ++n } }, { Token: { id: n, token: 'install-token' } }, { ServerPublicKey: { server_public_key: '-----BEGIN PUBLIC KEY-----\nMOCK\n-----END PUBLIC KEY-----' } }] });
      }
      if (!signed()) return fail(466, 'Request signature is invalid');
      const auth = h['x-bunq-client-authentication'];
      if (p === '/bunq/device-server' && req.method === 'POST') {
        if (auth !== 'install-token') return fail(401, 'Insufficient authentication');
        if (b.secret !== 'bunq-key') return fail(400, 'API key invalid');
        return json(200, { Response: [{ Id: { id: ++n } }] });
      }
      if (p === '/bunq/session-server' && req.method === 'POST') {
        if (auth !== 'install-token') return fail(401, 'Insufficient authentication');
        if (b.secret !== 'bunq-key') return fail(400, 'API key invalid');
        const tok = 'session-' + (++sessionNo); bunq.sessions.add(tok);
        return json(200, { Response: [{ Id: { id: ++n } }, { Token: { id: n, token: tok } }, { UserCompany: { id: 42, display_name: 'HemWeb B.V.' } }] });
      }
      if (!bunq.sessions.has(auth)) return fail(401, 'Insufficient authentication');
      if (p === '/bunq/user/42/monetary-account-bank') return json(200, { Response: [{ MonetaryAccountBank: { id: 7, status: 'ACTIVE', alias: [{ type: 'IBAN', value: 'NL11BUNQ2025000007' }] } }, { MonetaryAccountBank: { id: 8, status: 'ACTIVE', alias: [{ type: 'IBAN', value: 'NL22BUNQ2025000008' }] } }] });
      if (p === '/bunq/user/42/notification-filter-url' && req.method === 'POST') { bunq.filters = b.notification_filters; return json(200, { Response: [{ Id: { id: ++n } }] }); }
      m = /^\/bunq\/user\/42\/monetary-account\/(\d+)\/payment$/.exec(p);
      if (m && req.method === 'POST') {
        if (!b.counterparty_alias || b.counterparty_alias.type !== 'IBAN' || !/^\d+\.\d{2}$/.test((b.amount || {}).value || '')) return fail(400, 'Payment is invalid');
        bunq.payments.push({ account: +m[1], ...b });
        return json(200, { Response: [{ Id: { id: ++n } }] });
      }
      m = /^\/bunq\/user\/42\/monetary-account\/(\d+)\/bunqme-tab(?:\/(\d+))?$/.exec(p);
      if (m && req.method === 'POST' && !m[2]) {
        const e = b.bunqme_tab_entry || {};
        if (!e.amount_inquired || !/^\d+\.\d{2}$/.test(e.amount_inquired.value || '')) return fail(400, 'amount_inquired is invalid');
        const t = { id: ++n, monetary_account_id: +m[1], status: 'WAITING_FOR_PAYMENT', amount: e.amount_inquired.value, description: e.description, redirect_url: e.redirect_url, result_inquiries: [] };
        t.bunqme_tab_share_url = `${base}/bunq/pay/${t.id}`;
        bunq.tabs.set(t.id, t);
        return json(200, { Response: [{ Id: { id: t.id } }] });
      }
      if (m && m[2] && req.method === 'GET') {
        const t = bunq.tabs.get(+m[2]);
        if (!t || t.monetary_account_id !== +m[1]) return fail(404, 'BunqMeTab not found');
        return json(200, { Response: [{ BunqMeTab: { ...t, bunqme_tab_entry: { amount_inquired: { value: t.amount, currency: 'EUR' }, redirect_url: t.redirect_url } } }] });
      }
      return fail(404, req.method + ' ' + p);
    }
    json(404, { error: 'unknown endpoint ' + req.method + ' ' + p });
  });
  return new Promise((resolve) => server.listen(port, () => {
    const base = `http://localhost:${server.address().port}`;
    resolve({
      base, calls, tikkie, rabo, paynl, revolut, bunq, hooks, raboResults, server, close: () => server.close(),
      env: { HEMWEB_TIKKIE_API: base + '/tikkie', HEMWEB_RABO_API: base + '/rabo', HEMWEB_PAYNL_API: base + '/paynl', HEMWEB_PAYNL_REST: base + '/paynl-rest', HEMWEB_REVOLUT_API: base + '/revolut', HEMWEB_BUNQ_API: base + '/bunq' },
      // what Rabobank posts to the webhook: a token to pull the results with, signed with the signing key
      raboNotification(key = RABO_KEY) {
        const n0 = { authentication: 'rabo-notification', expiry: new Date(Date.now() + 600000).toISOString(), eventName: 'merchant.order.status.changed', poiId: 1000 };
        return { ...n0, signature: sha512([n0.authentication, n0.expiry, n0.eventName, n0.poiId], key) };
      },
      // what Revolut posts: { event, order_id, merchant_order_ext_ref } with Revolut-Signature / Revolut-Request-Timestamp
      revolutEvent(orderId, secret, { event = 'ORDER_COMPLETED', at = Date.now() } = {}) {
        const raw = JSON.stringify({ event, order_id: orderId, merchant_order_ext_ref: 'ref' });
        return { raw, headers: { 'Content-Type': 'application/json', 'Revolut-Request-Timestamp': String(at), 'Revolut-Signature': 'v1=' + crypto.createHmac('sha256', secret).update(`v1.${at}.${raw}`).digest('hex') } };
      },
      // the session runs out: bunq answers 401 until a new session is made
      expireBunqSessions() { bunq.sessions.clear(); },
    });
  }));
}

module.exports = { bankPayMock, RABO_KEY, PAYNL_TOKEN };
if (require.main === module) bankPayMock({ port: +process.argv[2] || 4592 }).then((m) => console.log('bank payment mock on', m.base, m.env));
