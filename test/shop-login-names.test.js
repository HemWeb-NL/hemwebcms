'use strict';
// Signing in to a customer account with a name: a site module registers names (customers.addLoginName), the sign-in
// form then asks for an email address or a name, and the name signs in to the account it belongs to.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, tmpDir } = require('./helpers');

test('a site module lets customers sign in with a name', async () => {
  const site = tmpDir('site-login-names');
  fs.mkdirSync(path.join(site, 'modules', 'names'), { recursive: true });
  fs.mkdirSync(path.join(site, 'themes'), { recursive: true });
  fs.writeFileSync(path.join(site, 'package.json'), JSON.stringify({ name: 'names', private: true, version: '1.0.0' }));
  fs.writeFileSync(path.join(site, 'modules', 'names', 'index.js'), `
const path = require('path');
module.exports = { id: 'names', name: 'Names', description: 'sign-in names', setup() {
  const customers = require(path.join(process.env.HEMWEB_CODE_DIR_FOR_TEST, 'src', 'modules', 'shop', 'customers'));
  customers.addLoginName((name) => name.toLowerCase() === 'alice' ? { email: 'alice@example.com' }
    : name.toLowerCase() === 'oldie' ? { error: 'Sign in with this old name on the community page first.', status: 403 } : null);
} };
`);
  const srv = await startServer({ HEMWEB_ROOT: site, DATA_DIR: path.join(site, 'data'), HEMWEB_CODE_DIR_FOR_TEST: path.join(__dirname, '..') }, { dataDir: path.join(site, 'data') });
  try {
    const admin = client(srv.base); await admin.login();
    await admin.put('/admin/api/shop/settings', { accounts: true });
    const anon = client(srv.base);
    const reg = await anon.post('/shop-api/account/register', { name: 'Alice', email: 'alice@example.com', password: 'alice her password' });
    assert.equal(reg.status, 201, reg.text);
    const page = (await client(srv.base).get('/account', { Accept: 'text/html' })).text;
    assert.match(page, /data-account-form="login" novalidate data-names/);
    assert.match(page, /Email or name/);
    const c = client(srv.base);
    assert.equal((await c.post('/shop-api/account/login', { email: 'Alice', password: 'alice her password' })).status, 200, 'by name');
    assert.equal((await c.get('/shop-api/account')).json.customer.email, 'alice@example.com');
    assert.equal((await client(srv.base).post('/shop-api/account/login', { email: 'ALICE@example.com', password: 'alice her password' })).status, 200, 'by address');
    assert.equal((await client(srv.base).post('/shop-api/account/login', { email: 'alice', password: 'wrong' })).status, 401);
    assert.equal((await client(srv.base).post('/shop-api/account/login', { email: 'nobody', password: 'alice her password' })).status, 401);
    const old = await client(srv.base).post('/shop-api/account/login', { email: 'oldie', password: 'x' });
    assert.equal(old.status, 403); assert.match(old.json.error, /community page/);
  } finally { await srv.stop(); }
});

test('without sign-in names the form asks for an email address', async () => {
  const srv = await startServer();
  try {
    const admin = client(srv.base); await admin.login();
    await admin.put('/admin/api/shop/settings', { accounts: true });
    const page = (await client(srv.base).get('/account', { Accept: 'text/html' })).text;
    assert.match(page, /data-account-form="login" novalidate>/);
    assert.doesNotMatch(page, /Email or name/);
  } finally { await srv.stop(); }
});
