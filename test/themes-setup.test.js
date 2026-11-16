'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client, TARGET } = require('./helpers');
const presets = require(path.join(TARGET, 'themes', 'hemweb', 'presets.js'));

test('50 themes, all distinct (≥5 of 11 style dimensions differ between any two)', () => {
  const P = presets.PRESETS;
  assert.equal(P.length, 50);
  assert.equal(new Set(P.map(p => p.id)).size, 50);
  const keys = ['fx', 'layout', 'tone', 'edge', 'cards', 'buttons', 'header', 'reveal', 'deco', 'mode'];
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
    const d = keys.filter(k => P[i].traits[k] !== P[j].traits[k]).length + (P[i].fonts.head !== P[j].fonts.head ? 1 : 0);
    assert.ok(d >= 5, `${P[i].id} and ${P[j].id} differ in only ${d} dimensions`);
  }
});

test('every theme meets WCAG AA (4.5:1) for all text, button and band colours', () => {
  const c = presets.contrast;
  for (const p of presets.PRESETS) {
    const k = p.tokens;
    const pairs = { button: [k.btn_text, k.accent], gradientButton: [k.btn_text, k.accent2], link: [k.accent_text, k.page], cardLink: [k.accent_card, k.card], text: [k.ink, k.page],
      muted: [k.muted, k.card], heroText: [k.hero_ink, k.hero_bg], heroText2: [k.hero_ink, k.hero_bg2], heroMuted: [k.hero_muted, k.hero_bg], heroMuted2: [k.hero_muted, k.hero_bg2],
      eyebrow: [k.hero_eyebrow, k.hero_bg], heroButton: [k.hero_btn_text, k.hero_btn], band: [k.band_ink, k.band_bg], band2: [k.band_ink, k.band_bg2], bandButton: [k.band_btn_text, k.band_btn], footer: [k.on_dark_muted, k.dark] };
    for (const [name, [fg, bg]] of Object.entries(pairs)) assert.ok(c(fg, bg) >= 4.5, `${p.id} ${name}: ${fg} on ${bg} = ${c(fg, bg).toFixed(2)}`);
  }
});

test('setup wizard: code required, installs, signs in, then locks itself', async () => {
  const srv = await startServer({ ADMIN_EMAIL: '', ADMIN_PASSWORD: '' });
  try {
    const anon = client(srv.base);
    const st = (await anon.get('/admin/api/setup/status')).json;
    assert.equal(st.needed, true); assert.equal(st.presets.length, 50);
    assert.equal((await anon.get('/')).status, 404, 'nothing is installed before the wizard');
    const code = fs.readFileSync(path.join(srv.dataDir, 'setup-code.txt'), 'utf8').trim();
    assert.match(srv.log(), new RegExp(code));
    assert.equal((await anon.post('/admin/api/setup/verify', { code: 'AAAAA-BBBBB' })).status, 403);
    assert.equal((await anon.post('/admin/api/setup/verify', { code })).status, 200);
    const hash = await anon.hash('Owner-password-77');
    const body = { code, admin: { name: 'Owner', email: 'owner@example.com', hash }, site: { name: 'Bakkerij', tagline: 'Vers brood', language: 'nl' }, theme_preset: 'terminal',
      content: 'example', modules: { shop: true, analytics: false }, mail: { transport: 'log' }, shop: { test_key: 'test_abcdefghijklmnop' }, analytics: {} };
    assert.equal((await anon.post('/admin/api/setup/finish', { ...body, code: 'WRONG-CODE0' })).status, 403);
    const done = await anon.post('/admin/api/setup/finish', body);
    assert.equal(done.status, 200, done.text);
    anon.csrf = done.json.csrf;
    assert.equal((await anon.get('/admin/api/auth/me')).json.user.email, 'owner@example.com', 'signed in straight away');
    const html = (await client(srv.base).get('/')).text;
    assert.match(html, /preset-terminal/); assert.match(html, /<html lang="nl">/); assert.match(html, /Bakkerij/);
    assert.ok(!fs.existsSync(path.join(srv.dataDir, 'setup-code.txt')), 'setup code removed');
    assert.equal((await client(srv.base).get('/admin/api/setup/status')).json.needed, false);
    assert.equal((await client(srv.base).post('/admin/api/setup/finish', body)).status, 410, 'cannot run twice');
    // analytics module switched off in the wizard
    assert.equal((await anon.get('/admin/api/analytics/summary')).status, 404);
    // theme switching + admin-only preview parameter
    assert.equal((await anon.put('/admin/api/themes/preset', { preset: 'aurora' })).status, 200);
    assert.match((await client(srv.base).get('/')).text, /preset-aurora/);
    assert.doesNotMatch((await client(srv.base).get('/?cms_theme=neon')).text, /preset-neon/, 'visitors cannot switch themes');
    assert.match((await anon.get('/?cms_theme=neon')).text, /preset-neon/);
  } finally { await srv.stop(); }
});

test('every theme renders the example site without errors', async () => {
  const srv = await startServer();
  try {
    const c = client(srv.base); await c.login();
    for (const p of presets.PRESETS) {
      const r = await c.get('/?cms_theme=' + p.id);
      assert.equal(r.status, 200, p.id);
      assert.match(r.text, new RegExp(`preset-${p.id}\\b`));
      assert.match(r.text, /<style id="theme-preset">:root\{--red:#/);
    }
  } finally { await srv.stop(); }
});
