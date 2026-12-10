'use strict';
/*
 * What the Facebook and Instagram connectors share (both talk to Meta's Graph API with the same kind of app).
 *
 *   VERSION, graphBase(), dialogBase()    the Graph API version and addresses (from the environment, read when used)
 *   graph(conn, path, { token, method, query, form })   a Graph call with appsecret_proof and Meta's errors made readable
 *   oauth(scopes)                         Facebook Login: the sign-in page, code → short-lived → long-lived user token
 *   pages(conn, fields)                   the Pages the signed-in person manages (/me/accounts, every page of results)
 *   checkApp(conn) / checkPermissions(conn, wanted)     the "Test the connection" parts both connectors use
 *   waitFor(conn, containerId, token)     an Instagram media container until it is FINISHED (bounded)
 *
 * Tokens travel in the Authorization header (never in an address that could end up in a log or a page) and every call
 * made with a token carries appsecret_proof, so a stolen token is useless without the app secret.
 * Environment: HEMWEB_SOCIAL_META_VERSION (default below), HEMWEB_SOCIAL_META_GRAPH (base incl. version),
 * HEMWEB_SOCIAL_META_DIALOG (the sign-in dialog), HEMWEB_SOCIAL_META_POLL_MS (Instagram's container wait, tests).
 */
const crypto = require('crypto');

// the current Graph API version (v27.0, 4 Nov 2026); Meta keeps a version for about two years
const VERSION = 'v27.0';
const version = () => process.env.HEMWEB_SOCIAL_META_VERSION || VERSION;
const graphBase = () => String(process.env.HEMWEB_SOCIAL_META_GRAPH || `https://graph.facebook.com/${version()}`).replace(/\/+$/, '');
const dialogBase = () => process.env.HEMWEB_SOCIAL_META_DIALOG || `https://www.facebook.com/${version()}/dialog/oauth`;

const err = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const proof = (token, secret) => crypto.createHmac('sha256', String(secret)).update(String(token)).digest('hex');
const code = (e) => e && e.data && e.data.error && +e.data.error.code;

// Meta's error codes a site owner can act on
function readable(e, name) {
  const c = code(e), sub = e && e.data && e.data.error && +e.data.error.error_subcode;
  if (c === 190 || sub === 463 || sub === 460) return err(409, `${name}: the sign-in is no longer valid (expired, password changed or the app was removed). Connect again under Social media → Connections.`, { data: e.data });
  if (c === 10 || (c >= 200 && c < 300)) return err(403, `${name}: the app may not do this. Sign in again and allow every permission asked; outside development mode the permission needs Meta's App Review. (${String(e.data.error.message || '').slice(0, 200)})`, { data: e.data });
  if (c === 4 || c === 17 || c === 32 || c === 613 || c === 80001) return err(429, `${name}: too many requests to Meta for now. Try again later.`, { data: e.data });
  return e;
}

/**
 * graph(conn, '/me/accounts', { token, method, query, form, name }) → Meta's answer (JSON)
 * token: the user or Page token to use (default: the signed-in user's).
 */
async function graph(conn, p, { token, method = 'GET', query = {}, form, name = 'Facebook', timeout } = {}) {
  const t = token || (conn.tokens && conn.tokens.access_token);
  if (!t) throw err(409, `${name} is not signed in. Connect it under Social media → Connections.`);
  const url = /^https?:\/\//.test(p) ? p : graphBase() + (p.startsWith('/') ? p : '/' + p);
  const q = { ...query };
  if (conn.creds && conn.creds.app_secret) q.appsecret_proof = proof(t, conn.creds.app_secret);
  try { return await conn.http(url, { method, query: q, form, headers: { Authorization: 'Bearer ' + t }, ...(timeout ? { timeout } : {}) }); }
  catch (e) { throw readable(e, name); }
}

// every page of a list (Graph's cursors), at most `max` items
async function all(conn, p, { max = 500, ...opts } = {}) {
  const out = [];
  let after;
  for (let i = 0; i < 20 && out.length < max; i++) {
    const r = await graph(conn, p, { ...opts, query: { ...(opts.query || {}), ...(after ? { after } : {}) } });
    out.push(...((r && r.data) || []));
    after = r && r.paging && r.paging.next && r.paging.cursors && r.paging.cursors.after;
    if (!after) break;
  }
  return out.slice(0, max);
}

// ---------------------------------------------------------------- signing in (Facebook Login / Facebook Login for Business)
/**
 * The scopes are asked by name, unless the site owner made a configuration under Facebook Login for Business and
 * pasted its ID (config_id replaces scope there; the configuration holds the permissions).
 */
function oauth(scopes) {
  return {
    authorizeUrl({ creds, redirectUri, state }) {
      if (!creds.app_id) throw err(400, 'Fill in the App ID first');
      const q = { client_id: creds.app_id, redirect_uri: redirectUri, state, response_type: 'code' };
      if (creds.config_id) Object.assign(q, { config_id: creds.config_id, override_default_response_type: 'true' });
      else q.scope = scopes.join(',');
      return `${dialogBase()}?${new URLSearchParams(q)}`;
    },
    // code → a short-lived user token (about an hour) → a long-lived one (about 60 days); the Page tokens read with the
    // long-lived one do not expire, so nothing has to be refreshed once a Page is chosen
    async exchange({ creds, code: c, redirectUri, http }) {
      if (!c) throw err(400, 'Meta sent no code back. Connect again.');
      const base = graphBase();
      const short = await http(`${base}/oauth/access_token`, { query: { client_id: creds.app_id, client_secret: creds.app_secret, redirect_uri: redirectUri, code: c } }).catch((e) => { throw readable(e, 'Facebook'); });
      if (!short || !short.access_token) throw err(502, 'Facebook gave no access token');
      const long = await http(`${base}/oauth/access_token`, { query: { grant_type: 'fb_exchange_token', client_id: creds.app_id, client_secret: creds.app_secret, fb_exchange_token: short.access_token } }).catch((e) => { throw readable(e, 'Facebook'); });
      if (!long || !long.access_token) throw err(502, 'Facebook gave no long-lived access token');
      // no expires_at: the connection runs on the Page's own token, which does not expire; the user token is only
      // needed to list the Pages again (after ~60 days that asks for a new sign-in)
      return { access_token: long.access_token, token_type: 'user', user_expires_at: long.expires_in ? Date.now() + long.expires_in * 1000 : undefined };
    },
  };
}

// the Pages the signed-in person may use, each with its own Page token
async function pages(conn, fields = 'id,name,access_token,picture{url},tasks', name = 'Facebook') {
  return all(conn, '/me/accounts', { query: { fields, limit: 100 }, name, max: 300 });
}

// before signing in: are the App ID and secret right? (an app access token from them)
async function checkApp(conn, name = 'Facebook') {
  const { app_id, app_secret } = conn.creds || {};
  if (!app_id || !app_secret) throw err(400, 'Fill in the App ID and the App secret');
  let t;
  try { t = await conn.http(`${graphBase()}/oauth/access_token`, { query: { client_id: app_id, client_secret: app_secret, grant_type: 'client_credentials' } }); }
  catch (e) { if (!e.upstream) throw e; throw err(400, `${name}: the App ID or App secret is not right (${String(e.message).replace(/^\S+?:\s/, '').slice(0, 200)})`); }
  const app = await graph(conn, '/app', { token: t.access_token, query: { fields: 'id,name' }, name });
  return app || {};
}

// which of the wanted permissions the signed-in person did not grant
async function missingPermissions(conn, wanted, name) {
  const r = await graph(conn, '/me/permissions', { name });
  const granted = new Set(((r && r.data) || []).filter((p) => p.status === 'granted').map((p) => p.permission));
  return wanted.filter((p) => !granted.has(p));
}

// ---------------------------------------------------------------- Instagram media containers
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Meta fetches the picture itself; a container is usable once its status_code is FINISHED (at most ~1 minute here)
async function waitFor(conn, id, token, name = 'Instagram') {
  const step = Math.max(1, +process.env.HEMWEB_SOCIAL_META_POLL_MS || 2000);
  const tries = Math.max(1, Math.round(60000 / step));
  for (let i = 0; i < Math.min(tries, 60); i++) {
    const r = await graph(conn, `/${encodeURIComponent(id)}`, { token, query: { fields: 'status_code,status' }, name });
    const s = r && r.status_code;
    if (!s || s === 'FINISHED' || s === 'PUBLISHED') return r;
    if (s === 'ERROR' || s === 'EXPIRED') throw err(502, `${name} could not use the picture (${String(r.status || s).slice(0, 200)}). Use a JPEG picture on a public https address.`);
    await sleep(step);
  }
  throw err(504, `${name} is still processing the picture. Try again in a few minutes.`);
}

// Meta's times ("2026-12-10T09:30:00+0000") as ISO
function iso(t) {
  if (!t) return '';
  const d = new Date(String(t).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return isNaN(d) ? '' : d.toISOString();
}
// an absolute https address of a picture, or an error a site owner understands
function httpsUrl(u, what = 'The picture') {
  let x;
  try { x = new URL(String(u || '')); } catch { x = null; }
  if (!x || x.protocol !== 'https:') throw err(400, `${what} needs a full https address that Meta can fetch`);
  return x.toString();
}
// the page or account chosen and its own token (stored encrypted in account.extra)
function pageOf(conn, name) {
  const a = conn.account;
  if (!a || !a.extra || !a.extra.token) throw err(409, `${name}: choose a page again under Social media → Connections.`);
  return { id: String(a.id), token: a.extra.token, extra: a.extra };
}

module.exports = { VERSION, version, graphBase, dialogBase, proof, graph, all, oauth, pages, checkApp, missingPermissions, waitFor, iso, httpsUrl, pageOf, readable, code, err };
