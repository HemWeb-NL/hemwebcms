'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { check } = require('../lib/validate');

const now = new Date('2027-01-01T12:00');

test('a good reservation passes', () => {
  const r = check({ name: 'Anna', email: 'Anna@Example.com', people: '4', at: '2027-01-15T19:30' }, { now });
  assert.deepEqual(r.value, { name: 'Anna', email: 'anna@example.com', people: 4, at: '2027-01-15T19:30', note: '' });
});

test('too many people, a time in the past and no name are refused', () => {
  const r = check({ email: 'anna@example.com', people: 12, at: '2026-12-01T19:30' }, { now, maxPeople: 8 });
  assert.deepEqual(Object.keys(r.errors).sort(), ['at', 'name', 'people']);
});
