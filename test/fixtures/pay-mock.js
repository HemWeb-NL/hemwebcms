'use strict';
// A stand-in for Stripe, PayPal and Skrill (and their payment pages) for tests and trying the checkout by hand.
//   const m = await payMock({ skrillSecret: 'word' }); env: HEMWEB_STRIPE_API=m.base, HEMWEB_PAYPAL_API=m.base,
//   HEMWEB_SKRILL_PAY=m.base + '/skrill', HEMWEB_SKRILL_MQI=m.base + '/skrill/query.pl'
// Payment pages: GET /stripe/pay/<session>?result=paid|cancel, /paypal/approve/<order>?result=approve|cancel,
// /skrill/pay/<sid>?result=paid|cancel (posts the signed status message when the order has a status address).
// node test/fixtures/pay-mock.js [port] starts one by hand.
const http = require('http');
const crypto = require('crypto');

const md5 = (s) => crypto.createHash('md5').update(String(s)).digest('hex');

function payMock({ port = 0, skrillSecret = 'mock-secret-word' } = {}) {
  const calls = [], stripe = new Map(), paypal = new Map(), skrill = new Map(), refunds = new Map();
  let n = 0;
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    const url = new URL(req.url, 'http://x');
    const auth = req.headers.authorization || '';
    calls.push({ method: req.method, path: url.pathname, auth, body, headers: req.headers });
    const json = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    const redirect = (to) => { res.writeHead(302, { Location: to }); res.end(); };
    const form = () => Object.fromEntries(new URLSearchParams(body));
    const base = `http://localhost:${server.address().port}`;

    // ---------------- Stripe ----------------
    if (url.pathname.startsWith('/v1/') && !url.pathname.startsWith('/v1/oauth2')) {
      if (!/^Bearer (sk|rk)_(test|live)_/.test(auth)) return json(401, { error: { message: 'Invalid API Key provided' } });
      if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
        const f = form();
        let total = 0;
        for (let i = 0; f[`line_items[${i}][quantity]`]; i++) total += +f[`line_items[${i}][quantity]`] * +f[`line_items[${i}][price_data][unit_amount]`];
        const s = { id: 'cs_test_' + (++n) + crypto.randomBytes(4).toString('hex'), object: 'checkout.session', status: 'open', payment_status: 'unpaid', amount_total: total,
          currency: f['line_items[0][price_data][currency]'], success_url: f.success_url, cancel_url: f.cancel_url, metadata: { order_id: f['metadata[order_id]'], number: f['metadata[number]'] },
          customer_email: f.customer_email, locale: f.locale, payment_intent: null, url: `${base}/stripe/pay/` };
        s.url += s.id; stripe.set(s.id, s);
        return json(200, s);
      }
      if (req.method === 'GET' && url.pathname === '/v1/checkout/sessions') return json(200, { object: 'list', data: [] });
      let m = /^\/v1\/checkout\/sessions\/([\w]+)$/.exec(url.pathname);
      if (req.method === 'GET' && m) { const s = stripe.get(m[1]); return s ? json(200, s) : json(404, { error: { message: 'No such checkout.session' } }); }
      if (req.method === 'POST' && url.pathname === '/v1/refunds') {
        const f = form(); const s = [...stripe.values()].find((x) => x.payment_intent && x.payment_intent.id === f.payment_intent);
        if (!s) return json(404, { error: { message: 'No such payment_intent' } });
        if (+f.amount >= s.amount_total) s.payment_intent.latest_charge.refunded = true;
        return json(200, { id: 're_' + (++n), object: 'refund', status: 'succeeded', amount: +f.amount });
      }
      return json(404, { error: { message: 'Unrecognized request URL' } });
    }
    let m = /^\/stripe\/pay\/(\w+)$/.exec(url.pathname);
    if (m) {
      const s = stripe.get(m[1]); if (!s) return json(404, {});
      if (url.searchParams.get('result') === 'cancel') return redirect(s.cancel_url);
      s.status = 'complete'; s.payment_status = 'paid';
      s.payment_intent = { id: 'pi_' + (++n), status: 'succeeded', latest_charge: { id: 'ch_' + n, refunded: false, payment_method_details: { type: 'ideal' } } };
      return redirect(s.success_url);
    }

    // ---------------- PayPal ----------------
    if (url.pathname === '/v1/oauth2/token') {
      const [id, secret] = Buffer.from(auth.replace(/^Basic /, ''), 'base64').toString().split(':');
      if (!id || secret !== 'paypal-secret') return json(401, { error: 'invalid_client', error_description: 'Client Authentication failed' });
      return json(200, { access_token: 'A21-' + id, token_type: 'Bearer', expires_in: 32400 });
    }
    if (url.pathname.startsWith('/v2/')) {
      if (!/^Bearer A21-/.test(auth)) return json(401, { name: 'AUTHENTICATION_FAILURE', message: 'Authentication failed' });
      if (req.method === 'POST' && url.pathname === '/v2/checkout/orders') {
        const b = JSON.parse(body); const id = 'PP' + String(++n).padStart(6, '0') + 'X' + crypto.randomBytes(3).toString('hex').toUpperCase();
        const reqId = req.headers['paypal-request-id'];
        const dup = [...paypal.values()].find((o) => o.reqId === reqId); if (dup) return json(200, dup.view());
        const o = { id, reqId, status: 'PAYER_ACTION_REQUIRED', unit: b.purchase_units[0], ctx: b.payment_source.paypal.experience_context, captures: [],
          view() { return { id: this.id, status: this.status, purchase_units: [{ ...this.unit, payments: { captures: this.captures } }], links: [{ rel: 'payer-action', href: `${base}/paypal/approve/${this.id}` }] }; } };
        const items = o.unit.items.reduce((a, i) => a + Math.round(+i.unit_amount.value * 100) * +i.quantity, 0);
        if (items !== Math.round(+o.unit.amount.breakdown.item_total.value * 100) || items + Math.round(+o.unit.amount.breakdown.shipping.value * 100) !== Math.round(+o.unit.amount.value * 100)) {
          return json(422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'AMOUNT_MISMATCH' }], message: 'The requested action could not be performed.' });
        }
        paypal.set(id, o);
        return json(201, o.view());
      }
      m = /^\/v2\/checkout\/orders\/(\w+)(\/capture)?$/.exec(url.pathname);
      if (m) {
        const o = paypal.get(m[1]); if (!o) return json(404, { name: 'RESOURCE_NOT_FOUND' });
        if (!m[2]) return json(200, o.view());
        if (o.status === 'COMPLETED') return json(200, o.view()); // idempotent
        if (o.status !== 'APPROVED') return json(422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'ORDER_NOT_APPROVED' }] });
        o.status = 'COMPLETED'; o.captures = [{ id: 'CAP' + (++n), status: 'COMPLETED', amount: o.unit.amount }];
        return json(201, o.view());
      }
      m = /^\/v2\/payments\/captures\/(\w+)\/refund$/.exec(url.pathname);
      if (m) {
        const o = [...paypal.values()].find((x) => x.captures.some((c) => c.id === m[1])); if (!o) return json(404, {});
        const b = JSON.parse(body); const c = o.captures[0];
        c.status = Math.round(+b.amount.value * 100) >= Math.round(+o.unit.amount.value * 100) ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
        return json(201, { id: 'RF' + (++n), status: 'COMPLETED' });
      }
      return json(404, { name: 'NOT_FOUND' });
    }
    m = /^\/paypal\/approve\/(\w+)$/.exec(url.pathname);
    if (m) {
      const o = paypal.get(m[1]); if (!o) return json(404, {});
      if (url.searchParams.get('result') === 'cancel') return redirect(o.ctx.cancel_url + '?token=' + o.id);
      o.status = 'APPROVED';
      return redirect(o.ctx.return_url + '?token=' + o.id + '&PayerID=PAYER1');
    }

    // ---------------- Skrill ----------------
    if (req.method === 'POST' && (url.pathname === '/skrill' || url.pathname === '/skrill/')) {
      const f = form();
      if (!/@/.test(f.pay_to_email || '') || f.pay_to_email === 'unknown@example.com') { res.writeHead(400); return res.end('Invalid merchant'); }
      if (f.prepare_only !== '1') { res.writeHead(400); return res.end('prepare_only required'); }
      const sid = crypto.randomBytes(16).toString('hex');
      skrill.set(sid, { ...f, status: null, mb_transaction_id: String(4000000 + (++n)) });
      res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end(sid);
    }
    m = /^\/skrill\/pay\/(\w+)$/.exec(url.pathname);
    if (m) {
      const t = skrill.get(m[1]); if (!t) return json(404, {});
      if (url.searchParams.get('result') === 'cancel') return redirect(t.cancel_url);
      t.status = '2';
      if (t.status_url) await postStatus(t, skrillSecret).catch(() => {});
      return redirect(t.return_url);
    }
    if (url.pathname === '/skrill/query.pl') {
      const f = form();
      const t = [...skrill.values()].find((x) => x.transaction_id === f.trn_id && x.status);
      if (!t || f.password !== md5('mqi-password')) { res.writeHead(200); return res.end('403\t\tTransaction not found: ' + f.trn_id); }
      res.writeHead(200); return res.end(`200\t\tOK\nstatus=${t.status}&mb_transaction_id=${t.mb_transaction_id}&mb_amount=${t.amount}&mb_currency=${t.currency}&payment_type=WLT`);
    }
    // Skrill refunds: refund.pl prepare → <sid>, refund → <status>2</status>
    if (url.pathname === '/skrill/refund.pl') {
      const f = form();
      res.writeHead(200, { 'Content-Type': 'text/xml' });
      if (f.action === 'prepare') {
        const t = [...skrill.values()].find((x) => x.transaction_id === f.transaction_id);
        if (!t || f.password !== md5('mqi-password')) return res.end('<?xml version="1.0"?><response><error><error_msg>CANNOT_LOGIN</error_msg></error></response>');
        const sid = 'rf' + (++n) + crypto.randomBytes(8).toString('hex');
        refunds.set(sid, { t, amount: f.amount, note: f.refund_note });
        return res.end(`<?xml version="1.0"?><response><sid>${sid}</sid></response>`);
      }
      const r = refunds.get(f.sid);
      if (!r) return res.end('<?xml version="1.0"?><response><error>SESSION_EXPIRED</error></response>');
      r.done = true;
      return res.end(`<?xml version="1.0"?><response><mb_amount>${r.amount}</mb_amount><mb_currency>EUR</mb_currency><mb_transaction_id>${++n}</mb_transaction_id><status>2</status></response>`);
    }
    json(404, { error: 'unknown endpoint ' + req.method + ' ' + url.pathname });
  });
  return new Promise((resolve) => server.listen(port, () => {
    const base = `http://localhost:${server.address().port}`;
    resolve({ base, calls, stripe, paypal, skrill, refunds, server, close: () => server.close(),
      // what Skrill would post to the status address
      statusMessage(t, status = '2', secret = skrillSecret) { return statusFields(t, status, secret); } });
  }));
}

function statusFields(t, status, secret) {
  const f = { pay_to_email: t.pay_to_email, pay_from_email: t.pay_from_email || 'buyer@example.com', merchant_id: '12345678', transaction_id: t.transaction_id, mb_transaction_id: t.mb_transaction_id,
    mb_amount: t.amount, mb_currency: t.currency, status, amount: t.amount, currency: t.currency, payment_type: 'WLT' };
  f.md5sig = md5(`${f.merchant_id}${f.transaction_id}${md5(secret).toUpperCase()}${f.mb_amount}${f.mb_currency}${f.status}`).toUpperCase();
  return f;
}
function postStatus(t, secret) {
  return fetch(t.status_url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(statusFields(t, t.status, secret)).toString() });
}

module.exports = { payMock, statusFields };
if (require.main === module) payMock({ port: +process.argv[2] || 4591 }).then((m) => console.log('pay mock on', m.base));
