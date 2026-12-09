'use strict';
// Webmail against a real (test) IMAP + SMTP server: mailboxes, folders, list, search, reading safely, attachments,
// flags, move/delete, sending with attachments, replies, drafts, forwarding, sharing, new-mail notifications.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Database = require('../src/core/sqlite');
const { startServer, client, wait, UA } = require('./helpers');
const { mailServer } = require('./fixtures/mail-server');

const JAN = 'jan@bakkerij.test', PIET = 'piet@bakkerij.test';
let srv, admin, mail, acc;

before(async () => {
  mail = await mailServer({ users: { [JAN]: 'Geheim-123', [PIET]: 'piet-pw' } });
  srv = await startServer({ HEMWEB_WEBMAIL_WATCH: '1' });
  admin = client(srv.base); await admin.login();
});
after(async () => { await srv.stop(); mail.close(); });

const settings = (extra = {}) => ({
  name: 'Bakkerij', email: JAN, from_name: 'Jan de Bakker', imap_host: '127.0.0.1', imap_port: mail.imapPort, imap_secure: false, imap_user: JAN, imap_pass: 'Geheim-123',
  smtp_mode: 'own', smtp_host: '127.0.0.1', smtp_port: mail.smtpPort, smtp_security: 'none', signature: '<p>Groet, <b>Jan</b><script>x()</script></p>', ...extra,
});
const form = async (c, url, fields, files = []) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  for (const [name, content, type] of files) fd.append('files', new Blob([content], { type }), name);
  const r = await fetch(srv.base + url, { method: 'POST', body: fd, headers: { Cookie: c.cookieHeader(), 'X-CSRF-Token': c.csrf, Origin: srv.base, 'User-Agent': c.ua } });
  return { status: r.status, json: await r.json() };
};
const list = async (folder = 'INBOX', q = '') => (await admin.get(`/admin/api/webmail/${acc.id}/messages?folder=${encodeURIComponent(folder)}${q}`)).json;

test('mailbox: check the settings, add it, passwords encrypted', async () => {
  const wrong = await admin.post('/admin/api/webmail/accounts/test', settings({ imap_pass: 'fout' }));
  assert.equal(wrong.status, 502); assert.match(wrong.json.error, /user name or password/);
  const nohost = await admin.post('/admin/api/webmail/accounts/test', settings({ imap_host: 'mail example' }));
  assert.equal(nohost.status, 400);
  const ok = await admin.post('/admin/api/webmail/accounts/test', settings());
  assert.equal(ok.status, 200, ok.text); assert.equal(ok.json.imap.folders >= 6, true); assert.equal(ok.json.smtp.ok, true, JSON.stringify(ok.json.smtp));

  const r = await admin.post('/admin/api/webmail/accounts', settings());
  assert.equal(r.status, 201, r.text);
  acc = r.json.account;
  assert.equal(acc.has_imap_pass, true); assert.equal(acc.imap_pass, undefined, 'the password never goes back to the browser');
  assert.doesNotMatch(acc.signature, /script/);
  const row = new Database(path.join(srv.dataDir, 'cms.sqlite'), { readonly: true }).prepare('SELECT imap_pass FROM webmail_accounts WHERE id = ?').get(acc.id);
  assert.ok(row.imap_pass && !row.imap_pass.includes('Geheim-123'), 'encrypted at rest');
  const mine = (await admin.get('/admin/api/webmail/accounts')).json;
  assert.equal(mine.accounts.length, 1); assert.equal(mine.manage, true);
});

test('folders, the list, search, reading safely, attachments, flags', async () => {
  mail.deliver(JAN, 'From: Sanne de Vries <sanne@klant.test>\nTo: jan@bakkerij.test\nSubject: Vraag over taarten\nMessage-ID: <vraag-1@klant.test>\nDate: Tue, 17 Nov 2026 09:00:00 +0100\nContent-Type: text/plain; charset=utf-8\n\nHebben jullie glutenvrije taart? Zie https://klant.test/info\n');
  const pdf = Buffer.from('%PDF-1.4 offerte').toString('base64');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  mail.deliver(JAN, ['From: Piet <piet@bakkerij.test>', 'To: jan@bakkerij.test', 'Subject: Offerte bruiloft', 'Message-ID: <offerte-2@bakkerij.test>', 'Content-Type: multipart/mixed; boundary=XX', '',
    '--XX', 'Content-Type: multipart/related; boundary=YY', '', '--YY', 'Content-Type: text/html; charset=utf-8', '',
    '<html><head><style>p{color:red}</style><script>alert(1)</script></head><body><p onclick="steal()">Hierbij de offerte <img src="https://tracker.example/pixel.gif"> <img src="cid:logo1"></p><a href="javascript:alert(2)">klik</a><form action="https://evil.example"><input name=x></form><iframe src="https://evil.example"></iframe></body></html>',
    '--YY', 'Content-Type: image/png', 'Content-ID: <logo1>', 'Content-Transfer-Encoding: base64', '', png, '--YY--',
    '--XX', 'Content-Type: application/pdf; name="offerte.pdf"', 'Content-Disposition: attachment; filename="offerte.pdf"', 'Content-Transfer-Encoding: base64', '', pdf, '--XX--', ''].join('\n'));

  const f = (await admin.get(`/admin/api/webmail/${acc.id}/folders`)).json.folders;
  assert.deepEqual(f.map((x) => x.role).slice(0, 6), ['inbox', 'drafts', 'sent', 'archive', 'junk', 'trash']);
  assert.equal(f[0].name, 'Inbox'); assert.equal(f[0].unseen, 2);

  let l = await list();
  assert.equal(l.total, 2);
  const [offer, question] = l.messages;
  assert.equal(offer.subject, 'Offerte bruiloft'); assert.equal(offer.attachments, true); assert.equal(offer.seen, false);
  assert.deepEqual(question.from, { name: 'Sanne de Vries', address: 'sanne@klant.test' });
  assert.equal((await list('INBOX', '&q=glutenvrije')).total, 1, 'search in the text');
  assert.equal((await list('INBOX', '&q=Piet')).total, 1, 'search on the sender');
  assert.equal((await list('INBOX', '&filter=unseen')).total, 2);

  // reading marks it read; the body is a locked-down page
  const m = (await admin.get(`/admin/api/webmail/${acc.id}/messages/${offer.uid}?folder=INBOX`)).json.message;
  assert.equal(m.seen, true); assert.equal(m.remote_images, true);
  assert.deepEqual(m.attachments.map((a) => a.filename), ['offerte.pdf'], 'inline images are not listed as attachments');
  assert.equal((await list('INBOX', '&filter=unseen')).total, 1);
  const body = await admin.get(`/admin/api/webmail/${acc.id}/messages/${offer.uid}/body?folder=INBOX`);
  const csp = body.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/); assert.match(csp, /sandbox allow-popups/); assert.match(csp, /img-src data:;/, 'no remote images');
  assert.doesNotMatch(csp, /script-src/);
  assert.doesNotMatch(body.text, /<script|onclick|javascript:|<form|<iframe/i);
  assert.match(body.text, /src="data:image\/png;base64,/, 'the inline image is shown');
  assert.match(body.text, /<base target="_blank">/); assert.match(body.text, /p\{color:red\}/, 'the message keeps its own styles');
  const withImages = await admin.get(`/admin/api/webmail/${acc.id}/messages/${offer.uid}/body?folder=INBOX&images=1`);
  assert.match(withImages.headers.get('content-security-policy'), /img-src data: https: http:/);
  // attachments are always a download
  const att = await admin.get(`/admin/api/webmail/${acc.id}/messages/${offer.uid}/attachments/${m.attachments[0].index}?folder=INBOX`);
  assert.equal(att.status, 200); assert.match(att.headers.get('content-disposition'), /^attachment; filename="offerte\.pdf"/);
  assert.equal(att.headers.get('content-type'), 'application/octet-stream'); assert.equal(att.text, '%PDF-1.4 offerte');
  const src = await admin.get(`/admin/api/webmail/${acc.id}/messages/${offer.uid}/source?folder=INBOX`);
  assert.match(src.headers.get('content-disposition'), /Offerte bruiloft\.eml/); assert.match(src.text, /Message-ID: <offerte-2@bakkerij\.test>/);

  // flags
  assert.equal((await admin.put(`/admin/api/webmail/${acc.id}/flags`, { folder: 'INBOX', uids: [question.uid], flagged: true, seen: true })).status, 200);
  l = await list();
  assert.equal(l.messages.find((x) => x.uid === question.uid).flagged, true);
  assert.equal((await list('INBOX', '&filter=flagged')).total, 1);
  await admin.put(`/admin/api/webmail/${acc.id}/flags`, { folder: 'INBOX', uids: [offer.uid], seen: false });
  assert.equal((await admin.get('/admin/api/webmail/unread')).json.total, 1);
  assert.equal((await admin.post(`/admin/api/webmail/${acc.id}/read-all`, { folder: 'INBOX' })).status, 200);
  assert.equal((await admin.get('/admin/api/webmail/unread')).json.total, 0);
});

test('sending: attachments, a copy in Sent, replies, drafts, forwarding, addresses', async () => {
  const before = mail.sent.length;
  const r = await form(admin, `/admin/api/webmail/${acc.id}/send`, { to: 'Piet <piet@bakkerij.test>', cc: '', bcc: 'boekhouding@bakkerij.test', subject: 'Prijslijst 2027', html: '<p>Hoi Piet,</p><p>Zie <b>bijlage</b>.<script>x()</script></p>' }, [['prijzen.csv', 'product;prijs\ntaart;12,50\n', 'text/csv']]);
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.saved_to, 'Sent');
  const out = mail.sent[before];
  assert.equal(out.user, JAN, 'signed in to SMTP as the mailbox'); assert.deepEqual(out.to.sort(), ['boekhouding@bakkerij.test', PIET]);
  const raw = out.raw.toString();
  assert.match(raw, /From: Jan de Bakker <jan@bakkerij\.test>/); assert.doesNotMatch(raw, /^Bcc:/m, 'Bcc is not in the sent message');
  assert.doesNotMatch(raw, /<script/); assert.match(raw, /filename=prijzen\.csv/); assert.match(raw, /Content-Type: text\/plain/, 'a plain-text version too');
  assert.equal(mail.box(PIET, 'INBOX').messages.length, 1, 'delivered');
  const sent = await list('Sent');
  assert.equal(sent.total, 1); assert.equal(sent.messages[0].seen, true);
  assert.match(mail.box(JAN, 'Sent').messages[0].raw.toString(), /^Bcc: boekhouding@bakkerij\.test/m, 'the copy in Sent keeps Bcc');
  // bad input
  assert.equal((await form(admin, `/admin/api/webmail/${acc.id}/send`, { to: 'geen-adres', subject: 'x', html: 'x' })).status, 400);
  assert.equal((await form(admin, `/admin/api/webmail/${acc.id}/send`, { to: '', subject: 'x', html: 'x' })).status, 400);

  // a reply: thread headers and the original marked as answered
  const q = (await list('INBOX', '&q=glutenvrije')).messages[0];
  const re = await form(admin, `/admin/api/webmail/${acc.id}/send`, { to: 'sanne@klant.test', subject: 'Re: Vraag over taarten', html: '<p>Ja zeker!</p>', reply_uid: q.uid, reply_folder: 'INBOX', mode: 'reply' });
  assert.equal(re.status, 200, JSON.stringify(re.json));
  const reRaw = mail.sent[mail.sent.length - 1].raw.toString();
  assert.match(reRaw, /In-Reply-To: <vraag-1@klant\.test>/); assert.match(reRaw, /References: <vraag-1@klant\.test>/);
  assert.equal((await list()).messages.find((x) => x.uid === q.uid).answered, true);

  // drafts: saved, saved again (replaces), then sent (removed)
  const d1 = await form(admin, `/admin/api/webmail/${acc.id}/drafts`, { to: PIET, subject: 'Concept', html: '<p>Eerste versie</p>' }, [['notitie.txt', 'aantekening', 'text/plain']]);
  assert.equal(d1.status, 200, JSON.stringify(d1.json)); assert.equal(d1.json.folder, 'Drafts'); assert.ok(d1.json.uid);
  const d2 = await form(admin, `/admin/api/webmail/${acc.id}/drafts`, { to: PIET, subject: 'Concept', html: '<p>Tweede versie</p>', draft_uid: d1.json.uid, source_uid: d1.json.uid, source_folder: 'Drafts', source_attachments: '0' });
  assert.equal(d2.status, 200);
  let drafts = await list('Drafts');
  assert.equal(drafts.total, 1, 'the old version is gone'); assert.equal(drafts.messages[0].draft, true); assert.equal(drafts.messages[0].attachments, true, 'the attachment stays with the draft');
  const open = (await admin.get(`/admin/api/webmail/${acc.id}/messages/${d2.json.uid}?folder=Drafts&edit=1`)).json.message;
  assert.match(open.html, /Tweede versie/); assert.deepEqual(open.attachments.map((a) => a.filename), ['notitie.txt']);
  const sendDraft = await form(admin, `/admin/api/webmail/${acc.id}/send`, { to: PIET, subject: 'Concept', html: open.html, draft_uid: d2.json.uid, source_uid: d2.json.uid, source_folder: 'Drafts', source_attachments: '0' });
  assert.equal(sendDraft.status, 200);
  assert.equal((await list('Drafts')).total, 0, 'sent drafts are removed');
  assert.match(mail.sent[mail.sent.length - 1].raw.toString(), /filename=notitie\.txt/);

  // pasted pictures: in the text, sent along inline (cid:), and kept when a draft is opened again
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const pic = await form(admin, `/admin/api/webmail/${acc.id}/send`, { to: PIET, subject: 'Foto van de taart', html: `<p>Kijk:</p><p><img src="data:image/png;base64,${png}" alt="taart" width="120"></p><p><img src="javascript:alert(1)"><img src="data:text/html;base64,PHNjcmlwdD4="></p>` });
  assert.equal(pic.status, 200, JSON.stringify(pic.json));
  const picRaw = mail.sent[mail.sent.length - 1].raw.toString();
  const cid = /src=3D"cid:([^"]+)"|src="cid:([^"]+)"/.exec(picRaw);
  assert.ok(cid, 'the picture points at an inline attachment');
  assert.match(picRaw, /Content-Type: multipart\/related/); assert.match(picRaw, /Content-Disposition: inline/); assert.match(picRaw, /Content-ID: <img1\./);
  assert.doesNotMatch(picRaw, /data:image|javascript:|data:text/, 'no data: or script addresses go out');
  const dp = await form(admin, `/admin/api/webmail/${acc.id}/drafts`, { to: PIET, subject: 'Concept met foto', html: `<p><img src="data:image/png;base64,${png}"></p>` });
  const reopened = (await admin.get(`/admin/api/webmail/${acc.id}/messages/${dp.json.uid}?folder=Drafts&edit=1`)).json.message;
  assert.match(reopened.html, /<img src="data:image\/png;base64,iVBOR/, 'the picture is back in the text to edit');
  assert.deepEqual(reopened.attachments, [], 'and not listed as an attachment');
  // a logo in the signature stays
  const withLogo = await admin.put(`/admin/api/webmail/accounts/${acc.id}`, { signature: `<p>Groet, Jan</p><p><img src="data:image/png;base64,${png}" alt="Bakkerij"></p>` });
  assert.equal(withLogo.status, 200, withLogo.text);
  const accNow = (await admin.get('/admin/api/webmail/accounts')).json.accounts.find((x) => x.id === acc.id);
  assert.match(accNow.signature, /<img src="data:image\/png;base64,iVBOR[^"]+" alt="Bakkerij">/);

  // forwarding with the original attachment
  const offer = (await list('INBOX', '&q=Offerte')).messages[0];
  const fw = await form(admin, `/admin/api/webmail/${acc.id}/send`, { to: 'boekhouding@bakkerij.test', subject: 'Fwd: Offerte bruiloft', html: '<p>Ter info</p>', source_uid: offer.uid, source_folder: 'INBOX', source_attachments: '1', mode: 'forward', reply_uid: offer.uid, reply_folder: 'INBOX' });
  assert.equal(fw.status, 200, JSON.stringify(fw.json));
  assert.match(mail.sent[mail.sent.length - 1].raw.toString(), /filename=offerte\.pdf/);
  assert.equal((await list()).messages.find((x) => x.uid === offer.uid).answered, false, 'forwarding is not answering');

  // suggestions from what was sent and read
  const sug = (await admin.get('/admin/api/webmail/contacts?q=pie')).json.contacts;
  assert.equal(sug[0].address, PIET); assert.equal(sug[0].name, 'Piet');
});

test('move, delete to the trash, delete for good, empty the trash, folders', async () => {
  const [first] = (await list()).messages;
  assert.equal((await admin.post(`/admin/api/webmail/${acc.id}/move`, { folder: 'INBOX', uids: [first.uid], to: 'Archive' })).status, 200);
  assert.equal((await list('Archive')).total, 1);
  const del = await admin.post(`/admin/api/webmail/${acc.id}/delete`, { folder: 'Archive', uids: (await list('Archive')).messages.map((x) => x.uid) });
  assert.equal(del.json.permanent, false); assert.equal(del.json.trash, 'Trash');
  assert.equal((await list('Trash')).total, 1);
  const forGood = await admin.post(`/admin/api/webmail/${acc.id}/delete`, { folder: 'Trash', uids: (await list('Trash')).messages.map((x) => x.uid) });
  assert.equal(forGood.json.permanent, true); assert.equal((await list('Trash')).total, 0);
  mail.add(JAN, 'Trash', 'Subject: oud\n\nweg\n'); mail.add(JAN, 'Trash', 'Subject: ouder\n\nweg\n');
  assert.equal((await admin.post(`/admin/api/webmail/${acc.id}/empty`, { folder: 'Trash' })).status, 200);
  assert.equal((await list('Trash')).total, 0);
  assert.equal((await admin.post(`/admin/api/webmail/${acc.id}/empty`, { folder: 'INBOX' })).status, 400, 'only trash and junk');

  // folders
  assert.equal((await admin.post(`/admin/api/webmail/${acc.id}/folders`, { name: 'Klanten' })).status, 201);
  assert.equal((await admin.put(`/admin/api/webmail/${acc.id}/folders`, { path: 'Klanten', name: 'Klanten 2026' })).status, 200);
  let names = (await admin.get(`/admin/api/webmail/${acc.id}/folders`)).json.folders.map((x) => x.path);
  assert.ok(names.includes('Klanten 2026') && !names.includes('Klanten'));
  assert.equal((await admin.del(`/admin/api/webmail/${acc.id}/folders?path=${encodeURIComponent('Klanten 2026')}`)).status, 200);
  assert.equal((await admin.del(`/admin/api/webmail/${acc.id}/folders?path=Sent`)).status, 400, 'special folders stay');
  assert.equal((await admin.put(`/admin/api/webmail/${acc.id}/folders`, { path: 'INBOX', name: 'x' })).status, 400);
  assert.equal((await admin.get(`/admin/api/webmail/${acc.id}/messages?folder=Bestaat-niet`)).status, 404);
  assert.equal((await admin.post(`/admin/api/webmail/${acc.id}/folders`, { name: 'a*b' })).status, 400);
});

test('new mail: a live signal and a notification for the people of the mailbox', async () => {
  await wait(1500); // the watcher connects
  mail.deliver(JAN, 'From: Klaas <klaas@klant.test>\nTo: jan@bakkerij.test\nSubject: Bestelling 40 croissants\n\nGraag morgen.\n');
  let n = null;
  for (let i = 0; i < 40 && !n; i++) { await wait(150); n = (await admin.get('/admin/api/notifications')).json.items.find((x) => x.type === 'webmail'); }
  assert.ok(n, 'a notification arrived');
  assert.equal(n.title, 'New email from {}'); assert.deepEqual(n.args, ['Klaas']); assert.equal(n.body, 'Bestelling 40 croissants'); assert.equal(n.link, '#/webmail/' + acc.id);
  assert.equal((await admin.get('/admin/api/webmail/unread')).json.total, 1);
});

test('access: only the owner and the people it is shared with; webmail.use needed', async () => {
  const roles = (await admin.get('/admin/api/roles')).json.roles;
  const editor = roles.find((x) => x.name === 'Editor');
  await admin.post('/admin/api/users', { email: 'eva@bakkerij.test', name: 'Eva', role_id: editor.id, hash: await admin.hash('Eva-pass-12345') });
  const eva = client(srv.base); await eva.login('eva@bakkerij.test', 'Eva-pass-12345');
  assert.equal((await eva.get('/admin/api/webmail/accounts')).status, 403, 'no webmail for editors by default');

  const role = await admin.post('/admin/api/roles', { name: 'Mail', permissions: ['webmail.use'] });
  assert.equal(role.status, 201, role.text);
  await admin.post('/admin/api/users', { email: 'mila@bakkerij.test', name: 'Mila', role_id: role.json.role ? role.json.role.id : role.json.id, hash: await admin.hash('Mila-pass-12345') });
  const mila = client(srv.base); await mila.login('mila@bakkerij.test', 'Mila-pass-12345');
  const milaId = (await mila.get('/admin/api/auth/me')).json.user.id;
  assert.equal((await mila.get('/admin/api/webmail/accounts')).json.accounts.length, 0);
  assert.equal((await mila.get(`/admin/api/webmail/${acc.id}/folders`)).status, 404, 'not hers');
  assert.equal((await mila.put(`/admin/api/webmail/accounts/${acc.id}`, { name: 'x' })).status, 404);
  assert.equal((await mila.post('/admin/api/webmail/accounts', { ...settings(), owner_id: 1 })).status, 403, 'only for herself');

  // shared by an administrator: she can read it, not change its settings
  const share = await admin.put(`/admin/api/webmail/accounts/${acc.id}`, { shared_with: [milaId] });
  assert.equal(share.status, 200, share.text); assert.deepEqual(share.json.account.shared_with, [milaId]);
  const hers = (await mila.get('/admin/api/webmail/accounts')).json.accounts;
  assert.equal(hers.length, 1); assert.equal(hers[0].can_edit, false);
  assert.equal((await mila.get(`/admin/api/webmail/${acc.id}/messages?folder=INBOX`)).status, 200);
  assert.equal((await mila.put(`/admin/api/webmail/accounts/${acc.id}`, { name: 'x' })).status, 404);
  // the CSRF token and the origin check apply as everywhere
  const noCsrf = await fetch(srv.base + `/admin/api/webmail/${acc.id}/read-all`, { method: 'POST', headers: { Cookie: mila.cookieHeader(), 'Content-Type': 'application/json', Origin: srv.base, 'User-Agent': UA }, body: '{"folder":"INBOX"}' });
  assert.equal(noCsrf.status, 403);

  // removing the mailbox
  assert.equal((await admin.del(`/admin/api/webmail/accounts/${acc.id}`)).status, 200);
  assert.equal((await mila.get('/admin/api/webmail/accounts')).json.accounts.length, 0);
});
