'use strict';
// The captcha's page script (public/site/captcha.js, 10 Dec 2026): the widget goes in the form's [data-captcha-slot]
// when it has one (a form whose first send button is a hidden one, a form in steps), else just before the send button.
// Run against a small stand-in for the DOM: node --test test/captcha-slot.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class El {
  constructor(tag, attrs = {}) { this.tagName = tag.toUpperCase(); this.attrs = { ...attrs }; this.children = []; this.parentNode = null; this.nodeType = 1; this.className = attrs.class || ''; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  hasAttribute(k) { return k in this.attrs; }
  set type(v) { this.attrs.type = v; } get type() { return this.attrs.type; }
  set name(v) { this.attrs.name = v; } get name() { return this.attrs.name; }
  appendChild(c) { if (c.parentNode) c.parentNode.children.splice(c.parentNode.children.indexOf(c), 1); c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c, ref) { c.parentNode = this; this.children.splice(this.children.indexOf(ref), 0, c); return c; }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  matches(sel) { return sel.split(',').some((s) => one(this, s.trim())); }
  querySelectorAll(sel) { return this.all().filter((e) => e.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
// the selectors the script uses: tag[attr], tag[attr="v"], [attr=v]
function one(el, s) {
  const m = /^([a-z]*)((?:\[[^\]]+\])*)$/i.exec(s);
  if (!m) throw new Error(`selector ${s}`);
  if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
  for (const [, k, v] of m[2].matchAll(/\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]/g)) {
    if (!el.hasAttribute(k)) return false;
    if (v !== undefined && el.getAttribute(k) !== v) return false;
  }
  return true;
}

test('captcha script: the widget in the form\'s slot, or before its send button; the token in the hidden input', () => {
  const root = new El('html', { lang: 'nl' });
  const head = root.appendChild(new El('head'));
  const body = root.appendChild(new El('body'));
  // a form in steps: a hidden send button at the top (for Enter), the slot in its last step
  const steps = body.appendChild(new El('form', { 'data-captcha': 'checkout' }));
  steps.appendChild(new El('button', { type: 'submit', class: 'visually-hidden' }));
  const step = steps.appendChild(new El('fieldset'));
  const slot = step.appendChild(new El('div', { 'data-captcha-slot': '' }));
  // a plain form: before its send button
  const plain = body.appendChild(new El('form', { 'data-hw-form': '' }));
  const actions = plain.appendChild(new El('div', { class: 'actions' }));
  const send = actions.appendChild(new El('button', { type: 'submit' }));
  // an area that is not asked: nothing
  const other = body.appendChild(new El('form', { 'data-captcha': 'login' }));

  const script = new El('script', { 'data-config': JSON.stringify({ provider: 'turnstile', siteKey: '1x00000000000000000000AA', areas: ['forms', 'checkout'] }) });
  const document = {
    currentScript: script, documentElement: root, head, readyState: 'complete',
    createElement: (t) => new El(t), addEventListener() {}, querySelectorAll: (s) => root.querySelectorAll(s),
  };
  const window = {};
  const sandbox = { window, document, MutationObserver: class { observe() {} }, setTimeout, setInterval, clearInterval };
  window.document = document;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'site', 'captcha.js'), 'utf8'), sandbox);

  assert.equal(slot.children.length, 1, 'the widget is in the slot');
  assert.equal(slot.children[0].className, 'hw-captcha');
  assert.equal(steps.children[0].type, 'submit', 'not at the top, before the hidden button');
  assert.equal(actions.children[0].className, 'hw-captcha', 'without a slot: just before the send button');
  assert.equal(actions.children[1], send);
  assert.equal(other.children.length, 0, 'an area that is not asked gets nothing');
  assert.equal(head.children.length, 1, 'the provider\'s script is loaded once');
  assert.match(head.children[0].src, /challenges\.cloudflare\.com\/turnstile/);

  // the provider is there: each widget renders, its token goes in the form's hidden input
  let n = 0;
  window.turnstile = { render: (box, opts) => { opts.callback(`token-${++n}`); return n; }, reset() {} };
  window.hwCaptchaReady();
  assert.equal(window.HemwebCaptcha.token(steps), 'token-1');
  assert.equal(window.HemwebCaptcha.token(plain), 'token-2');
  assert.equal(steps.querySelector('input[name="captcha"]').type, 'hidden');
});
