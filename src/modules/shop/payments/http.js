'use strict';
// A small HTTP helper for the payment providers: a timeout, JSON or form bodies, and errors with the provider's
// own message (status 400 for a refused request, 502 when the provider cannot be reached or fails).
const config = require('../../../core/config');

class PayError extends Error {
  constructor(provider, message, status, detail) { super(`${provider}: ${message}`); this.status = status >= 500 || !status ? 502 : 400; this.providerStatus = status; this.detail = detail; }
}

async function call(provider, url, { method = 'GET', headers = {}, json, form, raw, binary, body: rawBody, timeout = 15000 } = {}) {
  const h = { 'User-Agent': `HemwebCMS/${config.CMS_VERSION}`, Accept: 'application/json', ...headers };
  let body = rawBody;
  if (json !== undefined) { h['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  else if (form !== undefined) { h['Content-Type'] = 'application/x-www-form-urlencoded'; body = (form instanceof URLSearchParams ? form : new URLSearchParams(form)).toString(); }
  let res;
  try { res = await fetch(url, { method, headers: h, body, signal: AbortSignal.timeout(timeout) }); }
  catch (e) { throw new PayError(provider, 'could not be reached (' + (e.cause && e.cause.code || e.message) + ')', 502); }
  if (binary && res.ok) return Buffer.from(await res.arrayBuffer());
  const text = await res.text();
  if (raw || binary) { if (!res.ok) throw new PayError(provider, text.slice(0, 200) || res.statusText, res.status); return text; }
  let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 300) }; }
  if (!res.ok) {
    const msg = (data.error && (data.error.message || data.error_description || data.error)) || data.detail || (Array.isArray(data.errors) && data.errors[0] && (data.errors[0].detail || data.errors[0].message || data.errors[0].Description || data.errors[0].title)) || (Array.isArray(data.Errors) && data.Errors[0] && (data.Errors[0].Description || data.Errors[0].Error)) || (Array.isArray(data.Error) && data.Error[0] && data.Error[0].error_description) || data.message || data.title || data.error_description || res.statusText;
    throw new PayError(provider, typeof msg === 'string' ? msg : JSON.stringify(msg).slice(0, 200), res.status, data);
  }
  return data;
}

const decimal = (cents) => (Math.round(cents) / 100).toFixed(2);

module.exports = { call, PayError, decimal };
