'use strict';
// Newsletter: the sign-up block with double opt-in, subscribers and lists (import, export, permission), news
// campaigns (design = mail template, test, send in batches, unsubscribe headers and one-click unsubscribe, scheduled
// sending, pause and cancel), shop customers who tick "send me news", and mail templates in webmail.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, mockSmtp, wait } = require('./helpers');
const { mailServer } = require('./fixtures/mail-server');

let srv, admin, smtp, mbox;
const JAN = 'jan@bakkerij.test';
before(async () => {
  smtp = await mockSmtp();
  mbox = await mailServer({ users: { [JAN]: 'Geheim-123' } });
  srv = await startServer({ HEMWEB_NEWS_TICK_MS: '200' });
  admin = client(srv.base); await admin.login();
  assert.equal((await admin.put('/admin/api/mail/settings', { transport: 'smtp', host: 'localhost', port: smtp.port, security: 'none', from_email: 'news@example.com', from_name: 'Demo' })).status, 200);
});
after(async () => { await srv.stop(); smtp.close(); mbox.close(); });

const mails = (to) => smtp.messages.filter((m) => m.to.some((x) => x.includes(to)));
// the headers unfolded (a long header continues on the next line)
const unfold = (raw) => String(raw).split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' ');
const decoded = (raw) => String(raw).replace(/\r?\n[ \t]+/g, ' ').replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const linkIn = (raw, re) => { const m = re.exec(decoded(raw)); return m && m[0].replace(/&amp;/g, '&'); };
const subs = async (q = '') => (await admin.get('/admin/api/newsletter/subscribers' + q)).json;

// a page with the sign-up block, as a visitor sees it
async function signupPage(data = {}) {
  const r = await admin.post('/admin/api/pages', { title: 'Nieuwsbrief', slug: 'nieuwsbrief-' + Date.now().toString(36) });
  assert.equal(r.status, 201, r.text);
  const page = r.json.page;
  const blocks = [{ type: 'newsletter', data: { title: 'Stay up to date', show_name: true, consent: 'Yes, send me news', ...data } }];
  assert.equal((await admin.put('/admin/api/pages/' + page.id + '/draft', { blocks, force: true })).status, 200);
  assert.equal((await admin.post('/admin/api/pages/' + page.id + '/publish', {})).status, 200);
  return (await client(srv.base).get('/' + page.slug)).text;
}
const field = (html, name) => (new RegExp(`name="${name}" value="([^"]*)"`).exec(html) || [])[1];

test('the sign-up block: double opt-in, spam traps, the same answer for every address', async () => {
  const html = await signupPage();
  assert.match(html, /action="\/newsletter\/subscribe"/); assert.match(html, /data-hw-form/); assert.match(html, /name="consent"/); assert.match(html, /name="name"/);
  const t = field(html, '_t');
  const visitor = client(srv.base);
  const send = (b) => visitor.post('/newsletter/subscribe', { _t: t, _lang: 'en', ...b });
  await wait(2100); // the form refuses answers that come too fast
  let r = await send({ email: 'not-an-address', consent: '' });
  assert.equal(r.status, 400); assert.ok(r.json.fields.email); assert.ok(r.json.fields.consent);
  // a bot fills the hidden field: looks fine, nothing stored
  r = await send({ email: 'bot@example.com', consent: 'yes', website_url: 'http://spam' });
  assert.equal(r.status, 200);
  r = await send({ email: 'Sanne@Example.com', name: 'Sanne de Vries', consent: 'yes', consent_text: 'Yes, send me news' });
  assert.equal(r.status, 200); assert.match(r.json.message, /check your inbox/);
  let list = await subs();
  assert.deepEqual(list.subscribers.map((s) => [s.email, s.status]), [['sanne@example.com', 'pending']]);
  assert.match(list.subscribers[0].consent_text, /Yes, send me news/);
  // the confirmation mail and its link
  const m = mails('sanne@example.com').at(-1);
  assert.ok(m, 'a confirmation mail');
  const link = linkIn(m.raw, /https?:\/\/[^"\s<>]+\/newsletter\/confirm\?t=[\w-]+/);
  assert.ok(link);
  const page = await client(srv.base).get(new URL(link).pathname + new URL(link).search);
  assert.equal(page.status, 200); assert.match(page.text, /You are subscribed/);
  assert.equal((await client(srv.base).get(new URL(link).pathname + new URL(link).search)).status, 400, 'the link works once');
  list = await subs();
  assert.equal(list.subscribers[0].status, 'subscribed'); assert.equal(list.counts.subscribed, 1);
  // subscribing again: the same answer, no second mail
  const before_ = smtp.messages.length;
  r = await send({ email: 'sanne@example.com', consent: 'yes' });
  assert.equal(r.status, 200); assert.equal(smtp.messages.length, before_);
  assert.ok(!(await subs()).subscribers.some((s) => s.email === 'bot@example.com'));
});

test('lists, adding by hand (with or without permission), import and export', async () => {
  const product = (await admin.post('/admin/api/newsletter/lists', { name: 'Product news', description: 'New things in the shop' })).json.list;
  const lists = (await admin.get('/admin/api/newsletter/lists')).json.lists;
  assert.equal(lists.length, 2); assert.equal(lists[0].is_default, true);
  // by hand without permission: a confirmation mail; with permission: subscribed right away
  let r = await admin.post('/admin/api/newsletter/subscribers', { email: 'kees@example.com', name: 'Kees', lists: [product.id] });
  assert.equal(r.status, 201); assert.equal(r.json.subscriber.status, 'pending'); assert.ok(mails('kees@example.com').length);
  r = await admin.post('/admin/api/newsletter/subscribers', { email: 'lisa@example.com', name: 'Lisa', lists: [product.id, lists[0].id], confirmed: true });
  assert.equal(r.json.subscriber.status, 'subscribed'); assert.deepEqual(r.json.subscriber.lists.sort(), [lists[0].id, product.id].sort());
  assert.match(r.json.subscriber.consent_text || (await subs()).subscribers.find((s) => s.email === 'lisa@example.com').consent_text, /permission given/);
  // import: people who unsubscribed before are skipped, wrong lines reported
  const piet = (await admin.post('/admin/api/newsletter/subscribers', { email: 'piet@example.com', confirmed: true })).json.subscriber;
  await admin.put('/admin/api/newsletter/subscribers/' + piet.id, { status: 'unsubscribed' });
  r = await admin.post('/admin/api/newsletter/import', { csv: 'email;name\nanna@example.com;Anna Bakker\npiet@example.com;Piet\nnot valid\n"bas@example.com","Bas"', lists: [product.id], confirmed: true });
  assert.deepEqual([r.json.added, r.json.skipped, r.json.invalid_count], [2, 1, 1]);
  assert.equal((await subs('?status=unsubscribed')).subscribers[0].email, 'piet@example.com', 'still unsubscribed');
  // putting someone back needs their permission
  assert.equal((await admin.put('/admin/api/newsletter/subscribers/' + piet.id, { status: 'subscribed' })).status, 400);
  assert.equal((await admin.put('/admin/api/newsletter/subscribers/' + piet.id, { status: 'subscribed', confirmed: true })).json.subscriber.status, 'subscribed');
  await admin.put('/admin/api/newsletter/subscribers/' + piet.id, { status: 'unsubscribed' });
  // filters and export
  assert.equal((await subs('?list=' + product.id + '&status=subscribed')).subscribers.length, 3);
  assert.equal((await subs('?q=bakker')).subscribers[0].email, 'anna@example.com');
  const csv = await admin.get('/admin/api/newsletter/export.csv');
  assert.match(csv.headers.get('content-type'), /text\/csv/); assert.match(csv.text, /"anna@example.com","Anna Bakker","subscribed","Product news"/);
  assert.equal((await client(srv.base).get('/admin/api/newsletter/export.csv')).status, 401);
});

test('a campaign: designed as a mail template, tested, sent to its lists with unsubscribe headers', async () => {
  const lists = (await admin.get('/admin/api/newsletter/lists')).json.lists;
  const product = lists.find((l) => l.name === 'Product news');
  let r = await admin.post('/admin/api/newsletter/campaigns', { name: 'Spring news', subject: 'News for you, {{subscriber.first_name}}', list_ids: [product.id] });
  assert.equal(r.status, 201, r.text);
  const c = r.json.campaign;
  assert.ok(c.template_id); assert.equal(c.status, 'draft');
  // the design is an ordinary mail template (the email designer edits it), but not listed among the templates
  const tpl = (await admin.get('/admin/api/mail/templates/' + c.template_id)).json.template;
  assert.equal(tpl.key, 'campaign_' + c.id);
  assert.ok(!(await admin.get('/admin/api/mail/templates')).json.templates.some((t) => t.key === tpl.key));
  assert.equal((await admin.get('/admin/api/newsletter/campaigns/' + c.id)).json.audience, 3);
  // a test to yourself
  r = await admin.post(`/admin/api/newsletter/campaigns/${c.id}/test`, { to: 'me@example.com' });
  assert.equal(r.status, 200); assert.match(mails('me@example.com').at(-1).raw, /Subject: \[Test\]/);
  // send: everyone subscribed on the list gets their own copy
  const n0 = smtp.messages.length;
  r = await admin.post(`/admin/api/newsletter/campaigns/${c.id}/send`, {});
  assert.equal(r.status, 200, r.text); assert.equal(r.json.campaign.status, 'sending');
  for (let i = 0; i < 50 && (await admin.get('/admin/api/newsletter/campaigns/' + c.id)).json.campaign.status !== 'sent'; i++) await wait(150);
  const done = (await admin.get('/admin/api/newsletter/campaigns/' + c.id)).json.campaign;
  assert.equal(done.status, 'sent'); assert.deepEqual([done.stats.total, done.stats.sent, done.stats.failed], [3, 3, 0]);
  const sent = smtp.messages.slice(n0);
  assert.deepEqual(sent.map((m) => m.to.join()).sort().map((x) => /<(.+)>/.exec(x)[1]), ['anna@example.com', 'bas@example.com', 'lisa@example.com']);
  const anna = sent.find((m) => /anna@/.test(m.to.join())).raw;
  assert.match(anna, /Subject: News for you, Anna/);
  const head = unfold(anna);
  assert.match(head, /List-Unsubscribe: <https?:\/\/[^>]+\/newsletter\/unsubscribe\?t=[\w-]+&c=\d+>/);
  assert.match(head, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
  assert.doesNotMatch(head, /localhost:0/, 'links use the site’s real address');
  assert.match(decoded(anna), /Unsubscribe<\/a>/, 'an unsubscribe link in the mail');
  assert.equal((await admin.post(`/admin/api/newsletter/campaigns/${c.id}/send`, {})).status, 400, 'only once');
  // the web view, and one-click unsubscribe from a mail program (no Origin, no CSRF)
  const unsub = /List-Unsubscribe: <([^>]+)>/.exec(head)[1];
  const u = new URL(unsub);
  const view = await client(srv.base).get(`/newsletter/view/${c.id}?t=${u.searchParams.get('t')}`);
  assert.equal(view.status, 200); assert.match(view.text, /Anna/);
  const one = await fetch(srv.base + u.pathname + u.search, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  assert.equal(one.status, 200);
  assert.equal((await subs('?q=anna')).subscribers[0].status, 'unsubscribed');
  assert.equal((await admin.get('/admin/api/newsletter/campaigns/' + c.id)).json.campaign.stats.unsubscribed, 1);
  // the link in the mail shows a button first (link scanners must not unsubscribe anyone)
  const lisa = sent.find((m) => /lisa@/.test(m.to.join())).raw;
  const link = new URL(/List-Unsubscribe: <([^>]+)>/.exec(unfold(lisa))[1]);
  const v = client(srv.base);
  assert.match((await v.get(link.pathname + link.search)).text, /Yes, unsubscribe me/);
  assert.equal((await subs('?q=lisa')).subscribers[0].status, 'subscribed');
  assert.match((await v.post(link.pathname + link.search, {})).text, /You are unsubscribed/);
  assert.equal((await subs('?q=lisa')).subscribers[0].status, 'unsubscribed');
});

test('campaigns: scheduled, paused and resumed, copied, cancelled, deleted', async () => {
  const lists = (await admin.get('/admin/api/newsletter/lists')).json.lists;
  const main = lists.find((l) => l.is_default);
  for (let i = 0; i < 6; i++) await admin.post('/admin/api/newsletter/subscribers', { email: `reader${i}@example.com`, lists: [main.id], confirmed: true });
  let c = (await admin.post('/admin/api/newsletter/campaigns', { name: 'Later', subject: 'Later', list_ids: [main.id] })).json.campaign;
  // nobody on an empty list
  const empty = (await admin.post('/admin/api/newsletter/lists', { name: 'Empty' })).json.list;
  const e = (await admin.post('/admin/api/newsletter/campaigns', { name: 'Nobody', subject: 'x', list_ids: [empty.id] })).json.campaign;
  assert.match((await admin.post(`/admin/api/newsletter/campaigns/${e.id}/send`, {})).json.error, /Nobody/);
  // scheduled for later, then back to draft
  let r = await admin.post(`/admin/api/newsletter/campaigns/${c.id}/send`, { at: new Date(Date.now() + 3600e3).toISOString() });
  assert.equal(r.json.campaign.status, 'scheduled');
  assert.equal((await admin.post(`/admin/api/newsletter/campaigns/${c.id}/unschedule`, {})).json.campaign.status, 'draft');
  // pause right away, nothing more goes out; resume finishes it
  await admin.put('/admin/api/newsletter/settings', { rate_per_minute: 60 }); // with 200 ms ticks: one mail a tick
  r = await admin.post(`/admin/api/newsletter/campaigns/${c.id}/send`, {});
  await admin.post(`/admin/api/newsletter/campaigns/${c.id}/pause`, {});
  await wait(300); // a batch that was already on its way finishes
  const paused = (await admin.get('/admin/api/newsletter/campaigns/' + c.id)).json.campaign;
  assert.equal(paused.status, 'paused'); assert.ok(paused.stats.queued > 0);
  await wait(600);
  assert.equal((await admin.get('/admin/api/newsletter/campaigns/' + c.id)).json.campaign.stats.queued, paused.stats.queued);
  await admin.post(`/admin/api/newsletter/campaigns/${c.id}/resume`, {});
  await admin.put('/admin/api/newsletter/settings', { rate_per_minute: 600 });
  for (let i = 0; i < 60 && (await admin.get('/admin/api/newsletter/campaigns/' + c.id)).json.campaign.status !== 'sent'; i++) await wait(150);
  c = (await admin.get('/admin/api/newsletter/campaigns/' + c.id)).json.campaign;
  assert.equal(c.status, 'sent'); assert.equal(c.stats.sent, c.stats.total);
  // a copy is a new draft with the same design
  const copy = (await admin.post(`/admin/api/newsletter/campaigns/${c.id}/duplicate`, {})).json.campaign;
  assert.equal(copy.status, 'draft'); assert.equal(copy.subject, 'Later'); assert.notEqual(copy.template_id, c.template_id);
  // cancelled while sending: what was not sent yet is skipped
  await admin.put('/admin/api/newsletter/settings', { rate_per_minute: 1 });
  await admin.post(`/admin/api/newsletter/campaigns/${copy.id}/send`, {});
  r = await admin.post(`/admin/api/newsletter/campaigns/${copy.id}/cancel`, {});
  assert.equal(r.json.campaign.status, 'canceled');
  assert.equal(r.json.campaign.stats.queued, 0);
  await admin.put('/admin/api/newsletter/settings', { rate_per_minute: 120 });
  assert.match((await admin.put('/admin/api/newsletter/settings', { rate_per_minute: 0 })).json.error, /1 to 2000/);
  // deleting removes its design too
  assert.equal((await admin.req('DELETE', '/admin/api/newsletter/campaigns/' + copy.id)).status, 200);
  assert.equal((await admin.get('/admin/api/mail/templates/' + copy.template_id)).status, 404);
});

test('shop customers who tick “send me news” get the confirmation mail; unticking unsubscribes', async () => {
  const c = client(srv.base);
  const r = await c.post('/shop-api/account/register', { name: 'Mila', email: 'mila@example.com', password: 'Mila-pass-1234', marketing: true });
  assert.equal(r.status, 201, r.text);
  await wait(200);
  let s = (await subs('?q=mila')).subscribers[0];
  assert.equal(s.status, 'pending'); assert.equal(s.source, 'shop');
  assert.ok(mails('mila@example.com').some((m) => /newsletter\/confirm/.test(decoded(m.raw))));
  await admin.put('/admin/api/newsletter/subscribers/' + s.id, { status: 'subscribed', confirmed: true });
  await c.req('PUT', '/shop-api/account', { marketing: false });
  await wait(100);
  s = (await subs('?q=mila')).subscribers[0];
  assert.equal(s.status, 'unsubscribed');
});

test('webmail: a message sent inside a mail template', async () => {
  const acc = (await admin.post('/admin/api/webmail/accounts', { name: 'Bakkerij', email: JAN, from_name: 'Jan de Bakker', imap_host: '127.0.0.1', imap_port: mbox.imapPort, imap_secure: false, imap_user: JAN, imap_pass: 'Geheim-123',
    smtp_mode: 'own', smtp_host: '127.0.0.1', smtp_port: mbox.smtpPort, smtp_security: 'none' })).json.account;
  assert.ok(acc, 'mailbox added');
  const tpls = (await admin.get('/admin/api/webmail/templates')).json.templates;
  const letter = tpls.find((t) => t.key === 'webmail_letter');
  assert.ok(letter && letter.has_message);
  assert.ok(!tpls.some((t) => /^campaign_/.test(t.key)), 'campaign designs are not offered');
  const form = async (url, fields) => {
    const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
    const r = await fetch(srv.base + url, { method: 'POST', body: fd, headers: { Cookie: admin.cookieHeader(), 'X-CSRF-Token': admin.csrf, Origin: srv.base, 'User-Agent': admin.ua } });
    return { status: r.status, json: await r.json() };
  };
  const msg = { to: 'Sanne de Vries <sanne@klant.test>', subject: 'Uw offerte', html: '<p>Beste Sanne,</p><p>Hierbij de offerte.<script>x()</script></p>', template_id: letter.id };
  const pre = await form(`/admin/api/webmail/${acc.id}/template-preview`, msg);
  assert.equal(pre.status, 200, JSON.stringify(pre.json));
  assert.match(pre.json.html, /Hierbij de offerte/); assert.doesNotMatch(pre.json.html, /<script>x/); assert.match(pre.json.html, /<table/);
  const r = await form(`/admin/api/webmail/${acc.id}/send`, msg);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const out = mbox.sent.at(-1);
  assert.match(String(out.raw), /Subject: Uw offerte/);
  const body = decoded(out.raw);
  assert.match(body, /Beste Sanne/); assert.match(body, /role="presentation"|<table/i, 'the template’s layout');
  // a template without {{message}}: the text goes above its footer
  const other = (await admin.post('/admin/api/mail/templates', { name: 'Plain notice', subject: 'Notice' })).json.template;
  const p2 = await form(`/admin/api/webmail/${acc.id}/template-preview`, { ...msg, subject: '', template_id: other.id });
  assert.equal(p2.json.subject, 'Notice'); assert.match(p2.json.html, /Hierbij de offerte/);
  assert.equal((await form(`/admin/api/webmail/${acc.id}/template-preview`, { ...msg, template_id: 99999 })).status, 400);
});
