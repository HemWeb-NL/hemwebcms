'use strict';
// Signing in from a new device: addresses that can never receive the e-mail are never asked (devices.js NO_MAIL).
// 10 Dec 2026: an administrator with an address on a local network name (…@beheer.theoriedelft.local) was asked to
// confirm by e-mail and could not sign in at all.
const test = require('node:test');
const assert = require('node:assert/strict');
const { NO_MAIL } = require('../src/modules/users/devices');

test('new device: addresses that cannot receive mail are not asked', () => {
  for (const e of ['r.admin@beheer.theoriedelft.local', 'a@example.com', 'a@example.invalid', 'a@site.test', 'a@localhost', 'a@router.lan', 'a@box.home.arpa',
    'a@cms.internal', 'a@pc.localdomain', 'a@intranet', 'a@SERVER.LOCAL']) assert.ok(NO_MAIL.test(e), e);
  for (const e of ['info@theoriedelft.nl', 'chris@hemweb.nl', 'someone@gmail.com', 'x@local.nl', 'x@my-local.com', 'x@lan.com', 'x@internal.example.nl.org'.replace('.example', '')]) assert.ok(!NO_MAIL.test(e), e);
});
