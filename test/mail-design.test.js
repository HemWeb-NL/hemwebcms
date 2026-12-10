'use strict';
// E-mail designs: a dark design (a site's house style, e.g. pepecoin.be) with its own line and panel colours, marked dark
// so mail apps leave it as it is; the CMS's own light design as before.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/modules/mail/templates');

const blocks = [{ type: 'header', data: { title: 'Shop' } }, { type: 'order', data: {} }, { type: 'details', data: { source: 'details' } }, { type: 'divider', data: {} }, { type: 'footer', data: { text: 'x' } }];
const vars = { site: { name: 'Shop', url: 'https://shop.example' }, order: { number: 'A1', total: '€ 1', items: [{ qty: 1, name: 'Mug', total: '€ 1' }] }, details: [['Paid with', 'PEP'], ['Total', '€ 1', true]] };

test('a light design is as before', () => {
  const html = T.render({ settings: {}, blocks }, vars);
  assert.match(html, /content="light only"/);
  assert.match(html, /border-bottom:1px solid #E0E3E8/); assert.match(html, /background:#EEF1F5;border-radius:12px/); assert.match(html, /border-top:1px solid #DDE3EC/);
});

test('a dark design: its own lines and panels, marked dark; a wrong colour is ignored', () => {
  const html = T.render({ settings: { background: '#07150e', content_bg: '#10291c', text_color: '#eef3e6', line: '#24452f', panel: '#183827' }, blocks }, vars);
  assert.match(html, /content="dark only"/);
  assert.match(html, /border-bottom:1px solid #24452f/); assert.match(html, /background:#183827;border-radius:12px/); assert.match(html, /border-top:1px solid #24452f/);
  assert.match(html, /height:1px;line-height:1px;background:#24452f/);
  assert.doesNotMatch(html, /#E0E3E8|#EEF1F5|#DDE3EC/);
  const bad = T.normalizeDesign({ settings: { line: 'red;x:y', panel: 'url(x)' }, blocks: [] }).settings;
  assert.equal(bad.line, ''); assert.equal(bad.panel, '');
});
