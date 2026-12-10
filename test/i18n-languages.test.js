'use strict';
// The languages a site can have: the 19 most spoken ones, each named in its own language; Arabic right to left.
const test = require('node:test');
const assert = require('node:assert/strict');
const i18n = require('../src/core/i18n');

test('a site can have 19 languages, each with a two-letter code and its own name', () => {
  assert.deepEqual(i18n.CODES.slice(0, 5), ['en', 'nl', 'de', 'fr', 'es']);
  for (const c of ['pt', 'it', 'pl', 'tr', 'ru', 'uk', 'ar', 'hi', 'id', 'vi', 'th', 'ja', 'ko', 'zh']) assert.ok(i18n.NAMES[c], c);
  assert.equal(i18n.CODES.length, 19);
  for (const c of i18n.CODES) assert.match(c, /^[a-z]{2}$/, 'language paths are /xx/');
  assert.equal(i18n.NAMES.ja, '日本語');
});

test('Arabic is written right to left, the others left to right', () => {
  assert.equal(i18n.dir('ar'), 'rtl');
  for (const c of i18n.CODES.filter((x) => x !== 'ar')) assert.equal(i18n.dir(c), 'ltr');
  assert.equal(i18n.dir(undefined), 'ltr');
});
