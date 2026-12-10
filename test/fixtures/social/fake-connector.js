'use strict';
// A made-up platform for the social module's tests: signs in with OAuth against a local mock (HEMWEB_SOCIAL_FAKE_API).
const API = () => process.env.HEMWEB_SOCIAL_FAKE_API || 'http://127.0.0.1:9';
module.exports = {
  id: 'fakebook', name: 'Fakebook', brand: 'facebook', docs: 'https://example.org/apps',
  help: 'Make an app on Fakebook.',
  fields: [{ name: 'client_id', label: 'Client ID' }, { name: 'client_secret', label: 'Client secret', secret: true }],
  oauth: {
    pkce: true,
    authorizeUrl: ({ creds, redirectUri, state, codeChallenge }) => `${API()}/authorize?${new URLSearchParams({ client_id: creds.client_id, redirect_uri: redirectUri, state, code_challenge: codeChallenge })}`,
    exchange: async ({ creds, code, redirectUri, codeVerifier, http }) => {
      const r = await http(`${API()}/token`, { method: 'POST', form: { code, client_id: creds.client_id, client_secret: creds.client_secret, redirect_uri: redirectUri, code_verifier: codeVerifier } });
      return { access_token: r.access_token, refresh_token: r.refresh_token, expires_at: Date.now() + r.expires_in * 1000 };
    },
    refresh: async ({ tokens, http }) => { const r = await http(`${API()}/token`, { method: 'POST', form: { refresh_token: tokens.refresh_token } }); return { access_token: r.access_token, expires_at: Date.now() + r.expires_in * 1000 }; },
  },
  accounts: async (conn) => (await conn.http(`${API()}/pages`, { headers: { Authorization: 'Bearer ' + conn.tokens.access_token } })).pages,
  test: async (conn) => { await conn.http(`${API()}/me`, { headers: { Authorization: 'Bearer ' + conn.tokens.access_token } }); return { message: 'Fakebook answers.' }; },
  feed: async (conn) => (await conn.http(`${API()}/feed`, { headers: { Authorization: 'Bearer ' + conn.account.extra.token } })).items,
};
