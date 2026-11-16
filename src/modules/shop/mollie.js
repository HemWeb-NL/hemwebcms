'use strict';
// Minimal Mollie Payments API v2 client (https://docs.mollie.com). No SDK needed.
const config = require('../../core/config');

class MollieError extends Error {
  constructor(message, status, detail) { super(message); this.status = status >= 500 ? 502 : 400; this.mollieStatus = status; this.detail = detail; }
}

function client(apiKey) {
  if (!apiKey) throw new MollieError('No Mollie API key configured for the selected mode. Add one under Shop → Payment settings.', 400);
  async function call(method, path, body) {
    let res;
    try {
      res = await fetch(config.MOLLIE_API_BASE + path, {
        method,
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'User-Agent': `HemwebCMS/${config.CMS_VERSION}` },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000),
      });
    } catch (e) { throw new MollieError('Could not reach Mollie: ' + e.message, 502); }
    const text = await res.text();
    let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { detail: text }; }
    if (!res.ok) throw new MollieError(`Mollie: ${data.detail || data.title || res.statusText}`, res.status, data);
    return data;
  }
  return {
    createPayment: (p) => call('POST', '/payments', p),
    getPayment: (id) => call('GET', `/payments/${encodeURIComponent(id)}`),
    createRefund: (id, p) => call('POST', `/payments/${encodeURIComponent(id)}/refunds`, p),
    listMethods: () => call('GET', '/methods'),
  };
}

const amount = (cents, currency = 'EUR') => ({ currency, value: (Math.round(cents) / 100).toFixed(2) });
const keyMode = (k) => /^live_/.test(k || '') ? 'live' : /^test_/.test(k || '') ? 'test' : /^access_/.test(k || '') ? 'access' : null;

module.exports = { client, amount, keyMode, MollieError };
