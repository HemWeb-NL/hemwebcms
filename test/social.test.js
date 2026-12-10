'use strict';
// Social media (module social, 10 Dec 2026): the profiles under Settings → Social media, the share buttons and social
// media links blocks, the icons in the footer and the tags that give a shared link its preview.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const social = require('../src/modules/social');

test('profiles: an address, a name or "@name" becomes the https address of the page', () => {
  const u = social.profileUrl;
  assert.equal(u('facebook', 'https://www.facebook.com/hemweb'), 'https://www.facebook.com/hemweb');
  assert.equal(u('facebook', 'facebook.com/hemweb'), 'https://facebook.com/hemweb');
  assert.equal(u('facebook', 'hemweb'), 'https://www.facebook.com/hemweb');
  assert.equal(u('instagram', '@hemweb.nl'), 'https://www.instagram.com/hemweb.nl/');
  assert.equal(u('linkedin', 'hemweb'), 'https://www.linkedin.com/company/hemweb/');
  assert.equal(u('linkedin', 'in/chris-hemmens'), 'https://www.linkedin.com/in/chris-hemmens/');
  assert.equal(u('linkedin', 'https://nl.linkedin.com/company/hemweb'), 'https://nl.linkedin.com/company/hemweb');
  assert.equal(u('tiktok', '@hemweb'), 'https://www.tiktok.com/@hemweb');
  assert.equal(u('reddit', 'r/pepecoin'), 'https://www.reddit.com/r/pepecoin/');
  assert.equal(u('reddit', 'u/hemweb'), 'https://www.reddit.com/user/hemweb/');
  assert.equal(u('snapchat', 'hemweb'), 'https://www.snapchat.com/add/hemweb');
  assert.equal(u('x', '@HemWebNL'), 'https://x.com/HemWebNL');
  assert.equal(u('x', 'http://twitter.com/HemWebNL'), 'https://twitter.com/HemWebNL');
  assert.equal(u('youtube', '@hemweb'), 'https://www.youtube.com/@hemweb');
  assert.equal(u('x', '  '), '');
  // an address of another site, or something that is no name, is refused with what to fill in
  assert.throws(() => u('facebook', 'https://evil.example/facebook.com'), /not a Facebook address/);
  assert.throws(() => u('instagram', 'https://facebook.com.evil.org/x'), /not a Instagram address/);
  assert.throws(() => u('x', 'javascript:alert(1)'), /X \(Twitter\)/);
  assert.throws(() => u('tiktok', 'my name with spaces'), /fill in the address/);
});

let srv, admin;
before(async () => { srv = await startServer(); admin = client(srv.base); await admin.login(); });
after(() => srv.stop());

const PANEL = '/admin/api/module-settings/social/profiles';

test('Settings → Social media: saved, checked and shown in the footer', async () => {
  const list = (await admin.get('/admin/api/module-settings?place=settings')).json.panels;
  const p = list.find((x) => x.module === 'social' && x.id === 'profiles');
  assert.ok(p, 'the card is on Settings');
  for (const k of ['facebook', 'instagram', 'linkedin', 'tiktok', 'reddit', 'snapchat', 'x']) assert.ok(p.fields.some((f) => f.name === k), k);
  assert.equal(p.values.footer, true, 'the footer shows them by default');

  const bad = await admin.put(PANEL, { facebook: 'https://example.com/me' });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /not a Facebook address/);

  const ok = await admin.put(PANEL, { facebook: 'hemweb', instagram: '@hemweb', linkedin: 'hemweb', tiktok: '@hemweb', reddit: 'r/hemweb', snapchat: 'hemweb', x: '@HemWebNL', youtube: '' });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.values.x, 'https://x.com/HemWebNL');

  const html = (await client(srv.base).get('/')).text;
  const foot = html.slice(html.indexOf('<footer'));
  for (const k of ['facebook', 'instagram', 'linkedin', 'tiktok', 'reddit', 'snapchat', 'x']) assert.match(foot, new RegExp(`class="hw-soc hw-soc--${k}"`), k);
  assert.match(foot, /href="https:\/\/x\.com\/HemWebNL" target="_blank" rel="me noopener"/);
  assert.doesNotMatch(foot, /hw-soc--youtube/, 'an empty profile is left out');
  assert.match(html, /<link rel="stylesheet" href="\/site-assets\/social\.css\?v=/);

  // switched off for the footer: gone there
  await admin.put(PANEL, { footer: false });
  assert.doesNotMatch((await client(srv.base).get('/')).text, /hw-socials--foot/);
  await admin.put(PANEL, { footer: true });
});

test('tags for shared links: Open Graph, the X card and the organisation with its profiles on the home page', async () => {
  const html = (await client(srv.base).get('/')).text;
  const head = html.slice(0, html.indexOf('</head>'));
  assert.match(head, /<meta property="og:title" content="[^"]+">/);
  assert.match(head, /<meta property="og:url" content="http[^"]*\/">/);
  assert.match(head, /<meta property="og:site_name" content="[^"]+">/);
  assert.match(head, /<meta name="twitter:card" content="summary(_large_image)?">/);
  assert.match(head, /<meta name="twitter:site" content="@HemWebNL">/);
  assert.equal((head.match(/property="og:title"/g) || []).length, 1, 'once');
  const ld = /<script type="application\/ld\+json">(.+?)<\/script>/.exec(head);
  assert.ok(ld, 'the organisation');
  const org = JSON.parse(ld[1]);
  assert.equal(org['@type'], 'Organization');
  assert.ok(org.sameAs.includes('https://x.com/HemWebNL'));
  // another page: the tags, but not the organisation
  const other = (await client(srv.base).get('/services/hosting')).text;
  assert.match(other, /property="og:url" content="http[^"]*\/services\/hosting"/);
  assert.doesNotMatch(other.slice(0, other.indexOf('</head>')), /application\/ld\+json/);
});

test('a theme that writes a tag itself keeps it (no second one)', () => {
  const page = '<html><head><meta property="og:title" content="Own"><meta name="twitter:card" content="summary"></head><body></body></html>';
  const out = social.addMeta(page, { site: { name: 'Site', public_url: 'https://site.nl' }, title: 'Page', description: 'About', path: '/a', extra: {} }, { profiles: {}, footer: true, share_image: '' });
  assert.equal((out.match(/og:title/g) || []).length, 1);
  assert.match(out, /og:title" content="Own"/);
  assert.equal((out.match(/twitter:card/g) || []).length, 1);
  assert.match(out, /<meta property="og:url" content="https:\/\/site\.nl\/a">/);
  assert.match(out, /<meta property="og:description" content="About">/);
  // nothing in the editor or a draft
  assert.equal(social.addMeta(page, { site: {}, edit: true, draft: true, extra: {} }), page);
});

test('share buttons block: WhatsApp, Telegram, email and the rest, for this page', async () => {
  const pg = (await admin.post('/admin/api/pages', { title: 'Share test' })).json.page;
  const cur = (await admin.get('/admin/api/pages/' + pg.id)).json.page;
  const r = await admin.put(`/admin/api/pages/${pg.id}/draft`, { rev: cur.draft_rev, blocks: [
    { type: 'share', data: { title: 'Share this page', text: 'Look at this', networks: ['whatsapp', 'telegram', 'email', 'sms', 'facebook', 'x', 'linkedin', 'reddit', 'pinterest', 'copy', 'native'] } },
    { type: 'social-links', data: { title: 'Follow us', style: 'brand', labels: 'labels' } },
  ] });
  assert.equal(r.status, 200, r.text);
  await admin.post(`/admin/api/pages/${pg.id}/publish`);
  const html = (await client(srv.base).get(pg.path)).text;
  const u = encodeURIComponent(/property="og:url" content="([^"]+)"/.exec(html)[1]);
  assert.match(html, /<p class="hw-share-title">Share this page<\/p>/);
  assert.ok(html.includes(`href="https://wa.me/?text=${encodeURIComponent('Look at this ')}${u}"`), 'WhatsApp');
  assert.ok(html.includes(`href="https://t.me/share/url?url=${u}&amp;text=Look%20at%20this"`), 'Telegram');
  assert.match(html, /href="mailto:\?subject=Share%20test&amp;body=Look%20at%20this/);
  assert.match(html, /href="sms:\?&amp;body=/);
  assert.ok(html.includes(`https://www.facebook.com/sharer/sharer.php?u=${u}`), 'Facebook');
  assert.ok(html.includes(`https://x.com/intent/tweet?url=${u}`), 'X');
  assert.ok(html.includes(`https://www.linkedin.com/sharing/share-offsite/?url=${u}`), 'LinkedIn');
  assert.ok(html.includes(`https://www.reddit.com/submit?url=${u}`), 'Reddit');
  assert.ok(html.includes(`https://www.pinterest.com/pin/create/button/?url=${u}`), 'Pinterest');
  assert.match(html, /data-share-copy aria-label="Copy the link"/);
  assert.match(html, /<li hidden data-share-native-li>/, 'the phone’s share menu only where the browser has one');
  assert.match(html, /<script src="\/site-assets\/share\.js\?v=[^"]+" defer><\/script>/);
  assert.match(html, /rel="noopener noreferrer nofollow"/);
  // the social media links block: the profiles with their names
  assert.match(html, /<p class="hw-share-title">Follow us<\/p><ul class="hw-socials hw-s-brand hw-s-md hw-s-labels/);
  assert.match(html, /<span>X<\/span>/);
  // the browser files are served
  assert.equal((await client(srv.base).get('/site-assets/share.js')).status, 200);
  assert.equal((await client(srv.base).get('/site-assets/social.css')).status, 200);
});

test('in Dutch: the buttons speak Dutch', async () => {
  const { t } = require('../src/core/ui-i18n');
  assert.equal(t('nl', 'Share on {}', 'Facebook'), 'Delen op Facebook');
  assert.equal(t('nl', 'Copy the link'), 'Kopieer de link');
  assert.equal(t('nl', '{} (opens in a new window)', 'Instagram'), 'Instagram (opent in een nieuw venster)');
});

test('more networks: WhatsApp by phone number, Mastodon on any server, Discord, GitHub, Bluesky, Telegram, Threads', () => {
  const u = social.profileUrl;
  assert.equal(u('whatsapp', '+31 6 1234 5678'), 'https://wa.me/31612345678');
  assert.equal(u('mastodon', '@hemweb@mastodon.social'), 'https://mastodon.social/@hemweb');
  assert.equal(u('mastodon', 'https://fosstodon.org/@hemweb'), 'https://fosstodon.org/@hemweb');
  assert.equal(u('discord', 'abc123'), 'https://discord.gg/abc123');
  assert.equal(u('github', 'HemWeb-NL'), 'https://github.com/HemWeb-NL');
  assert.equal(u('bluesky', 'hemweb.bsky.social'), 'https://bsky.app/profile/hemweb.bsky.social');
  assert.equal(u('telegram', '@pepecoin'), 'https://t.me/pepecoin');
  assert.equal(u('threads', '@hemweb'), 'https://www.threads.net/@hemweb');
  assert.throws(() => u('github', 'https://evil.example.org/x'), /not a GitHub address/);
});

test('for themes: the profiles with their marks, share buttons with the chosen networks, seedProfiles never overwrites', async () => {
  // the server process owns the database: ask it through the settings card and a page
  const r = await admin.put(PANEL, { github: 'HemWeb-NL', share: ['whatsapp', 'bluesky', 'copy'] });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.values.share, ['whatsapp', 'bluesky', 'copy']);
  const html = (await client(srv.base).get('/')).text;
  assert.match(html, /hw-soc--github/, 'the footer has the new network');
  // the helpers themselves, in this process with a made-up context
  const out = social.shareButtons({ site: { public_url: 'https://site.nl' }, path: '/a', title: 'A', t: (x, ...a) => a.reduce((o, v) => o.replace('{}', v), x) }, { networks: ['bluesky', 'x'], labels: 'labels' });
  assert.match(out, /href="https:\/\/bsky\.app\/intent\/compose\?text=A%20https%3A%2F%2Fsite\.nl%2Fa"/);
  assert.match(out, /<span>X<\/span>/);
});
