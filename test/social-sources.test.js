'use strict';
// Post sources and automatic posting (src/modules/social/SOURCES.md): a site module offers quiz questions with images
// it draws (test/fixtures/social/sources/quiz.js). The composer starts from it (filters, search and pages, the text from
// its template, the images stored per format and per platform), schedules post it on their own (in words, the next time
// across summer and winter time, one claim per slot, a missed slot once, skip, post now, a preview), pick() hears what
// was posted, the api for modules that move here, and TikTok's two ways of posting (a draft to finish in the app, or
// directly) against a local mock.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { startServer, client } = require('./helpers');

process.env.TZ = process.env.TZ || 'Europe/Amsterdam';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hemweb-sources-'));
process.env.DATA_DIR = process.env.DATA_DIR || path.join(tmp, 'inproc');
const timing = require('../src/modules/social/schedule');

let srv, admin, mock, base, env, root;
const calls = [];
const seen = (re) => calls.filter((c) => re.test(c.url));
const json = (res, status, o) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const tiktok = { scope: 'user.info.basic,video.upload' };

function handle(req, res, body) {
  const url = req.url;
  let j = null;
  try { j = JSON.parse(body.toString('utf8')); } catch { /* not JSON */ }
  calls.push({ method: req.method, url, headers: req.headers, json: j, text: body.toString('utf8') });
  const n = calls.length;
  if (url === '/feedy/publish' || url === '/tally/publish') return json(res, 200, { id: 'p' + n, url: `https://${url.split('/')[1]}.example/p/${n}` });
  // TikTok
  if (url === '/tt/v2/oauth/token/') return json(res, 200, { access_token: 'tt-access-token', refresh_token: 'tt-refresh', open_id: 'open1', expires_in: 86400, scope: tiktok.scope });
  if (url.startsWith('/tt/v2/user/info/')) return json(res, 200, { data: { user: { open_id: 'open1', display_name: 'Quiz school' } }, error: { code: 'ok' } });
  if (url === '/tt/v2/post/publish/creator_info/query/') return json(res, 200, { data: { creator_username: 'quizschool', privacy_level_options: ['SELF_ONLY'] }, error: { code: 'ok' } });
  if (url === '/tt/v2/post/publish/content/init/') return json(res, 200, { data: { publish_id: 'p_pub_url~v2.' + n }, error: { code: 'ok', message: '' } });
  json(res, 404, { error: 'unknown ' + url });
}

const screen = (p, opts = {}) => admin.req(opts.method || 'GET', '/admin/screen/social' + p, opts.body, { 'X-Hemweb-Screen': '1', Accept: 'text/html', ...(opts.body !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) });
function form(o) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) q.append(k, x);
  return q.toString();
}
const post = (p, o) => screen(p, { method: 'POST', body: form(o) });
const loc = (r) => decodeURIComponent(String(r.headers.get('location') || '').replace(/\+/g, ' '));
const idOf = (r, what = 'posts') => +(new RegExp(`/${what}/(\\d+)`).exec(loc(r)) || [])[1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('Waited in vain for ' + what); await sleep(100); }
}
const api = async (fn, ...args) => { const r = await admin.post('/quiz-test/api', { fn, args }); return r.json; };
const quizCalls = async () => (await admin.get('/quiz-test/calls')).json;
const unesc = (s) => String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const images = (html, name) => [...html.matchAll(new RegExp(`name="${name}" value="([^"]+)"`, 'g'))].map((m) => m[1]);

before(async () => {
  mock = http.createServer((req, res) => { const ch = []; req.on('data', (c) => ch.push(c)); req.on('end', () => handle(req, res, Buffer.concat(ch))); });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${mock.address().port}`;
  // the site: its own folder with the quiz module in modules/
  root = path.join(tmp, 'site');
  fs.mkdirSync(path.join(root, 'modules', 'quiz'), { recursive: true });
  fs.writeFileSync(path.join(root, 'modules', 'quiz', 'index.js'), `module.exports = require(${JSON.stringify(path.join(__dirname, 'fixtures', 'social', 'sources', 'quiz.js'))});\n`);
  env = {
    HEMWEB_ROOT: root, TZ: 'Europe/Amsterdam',
    HEMWEB_SOCIAL_CONNECTORS: path.join(__dirname, 'fixtures', 'social', 'sources', 'connectors.js'), HEMWEB_SOCIAL_FEEDY_API: base,
    HEMWEB_SOCIAL_TIKTOK_API: base + '/tt', HEMWEB_SOCIAL_POSTS_TICK_MS: '150',
  };
  srv = await startServer(env, { dataDir: path.join(root, 'data') });
  admin = client(srv.base); await admin.login();
  for (const id of ['feedy', 'tally']) assert.equal((await post(`/connections/${id}`, { key: 'k' })).status, 302);
});
after(async () => { if (srv) await srv.stop(); mock.close(); });

test('the time of a schedule: weeks, days, hours and months in the site’s time zone, across summer and winter time', () => {
  const iso = (ms) => new Date(ms).toISOString();
  const weekly = { every: 'weeks', interval: 1, at_time: '10:00', weekday: 1 };
  // Monday 19 October 2026 10:00 is summer time (08:00 UTC); a week later winter time (09:00 UTC), still 10:00 there
  const first = timing.next(weekly, Date.parse('2026-10-14T12:00:00Z'));
  assert.equal(iso(first), '2026-10-19T08:00:00.000Z');
  assert.equal(iso(timing.next(weekly, first, first)), '2026-10-26T09:00:00.000Z');
  // and into summer time again (29 March 2027)
  assert.equal(iso(timing.next(weekly, Date.parse('2027-03-23T12:00:00Z'))), '2027-03-29T08:00:00.000Z');
  // every 2 weeks keeps its own weeks; a slot that passed while the server was off: the first one after now, once
  const twoWeeks = { ...weekly, interval: 2 };
  assert.equal(iso(timing.next(twoWeeks, Date.parse('2026-11-20T12:00:00Z'), Date.parse('2026-10-26T09:00:00Z'))), '2026-11-23T09:00:00.000Z');
  // every day at 8:00 across the change in October
  assert.equal(iso(timing.next({ every: 'days', at_time: '08:00' }, Date.parse('2026-10-24T07:00:00Z'), Date.parse('2026-10-24T06:00:00Z'))), '2026-10-25T07:00:00.000Z');
  // every 6 hours counts real hours, starting at 9:00
  assert.equal(iso(timing.next({ every: 'hours', interval: 6, at_time: '09:00' }, Date.parse('2026-12-10T12:00:00Z'))), '2026-12-10T14:00:00.000Z');
  // the 31st of every month: the last day of a short month
  assert.equal(iso(timing.next({ every: 'months', monthday: 31, at_time: '09:30' }, Date.parse('2027-02-01T00:00:00Z'))), '2027-02-28T08:30:00.000Z');
  assert.equal(iso(timing.next({ every: 'months', monthday: 31, at_time: '09:30' }, Date.parse('2027-02-28T09:00:00Z'), Date.parse('2027-02-28T08:30:00Z'))), '2027-03-31T07:30:00.000Z');
  // weekdays from 0 (Sunday) or 1-7 from Monday, and by name; nonsense is refused
  assert.equal(timing.spec({ every: 'weeks', weekday: 7 }).weekday, 0);
  assert.equal(timing.spec({ every: 'week', weekday: 'maandag' }).weekday, 1);
  assert.throws(() => timing.spec({ every: 'fortnights' }), /every how many/);
  assert.throws(() => timing.spec({ every: 'days', at_time: '25:00' }), /hours:minutes/);
});

test('a due slot is claimed once: the second process finds it gone', () => {
  const Database = require('../src/core/sqlite');
  const automatic = require('../src/modules/social/features/automatic');
  const x = new Database(':memory:');
  for (const m of automatic.migrations) m.up(x);
  x.prepare("INSERT INTO social_schedules (name, next_run_at) VALUES ('A', '2026-12-10 09:00:00')").run();
  const s = x.prepare('SELECT * FROM social_schedules').get();
  assert.equal(automatic._test.claim(x, s, '2026-12-17 09:00:00'), true);
  assert.equal(automatic._test.claim(x, s, '2026-12-17 09:00:00'), false, 'the other process read the same row; its UPDATE changes nothing');
  assert.equal(x.prepare('SELECT next_run_at FROM social_schedules').get().next_run_at, '2026-12-17 09:00:00');
  x.close();
});

test('the composer starts from a source: filters, search and pages, the text from its template, images per format', async () => {
  let r = await screen('/posts/new');
  assert.equal(r.status, 200, r.text);
  assert.match(r.text, /Start from/);
  assert.match(r.text, /href="\/admin\/screen\/social\/posts\/new"[^>]*class="on"[^>]*>Write it yourself/);
  assert.match(r.text, />Quiz questions</);
  assert.doesNotMatch(r.text, /Broken/, 'a source with a wrong id is left out');

  // the picker: Dutch questions (the default), 12 a page
  r = await screen('/posts/new?from=quiz-questions');
  assert.match(r.text, /A question as pictures/);
  assert.match(r.text, /name="f_lang"[\s\S]*<option value="nl" selected>Dutch/);
  assert.match(r.text, /<strong>Question 2\?<\/strong>/);
  assert.doesNotMatch(r.text, /<strong>Question 1\?<\/strong>/, 'question 1 is English');
  assert.match(r.text, /1–12 of 20/);
  assert.match(unesc(r.text), /href="\/admin\/screen\/social\/posts\/new\?from=quiz-questions&q=&page=2&f_lang=nl&f_cat=&f_image=1"/);
  assert.doesNotMatch(r.text, /name="text"/, 'no composer before an item is chosen');
  r = await screen('/posts/new?from=quiz-questions&page=2');
  assert.match(r.text, /13–20 of 20/);
  r = await screen('/posts/new?from=quiz-questions&f__sent=1&f_lang=en&f_cat=signs&q=question%2010');
  assert.match(r.text, /<strong>Question 10\?<\/strong>/);
  assert.match(r.text, /1–1 of 1/);
  assert.doesNotMatch(r.text, /name="f_image" value="1" checked/, 'a box left unticked in the filter form is “no”');
  const listed = (await quizCalls()).list.at(-1);
  assert.deepEqual(listed, { query: 'question 10', filters: { lang: 'en', cat: 'signs', image: false }, limit: 12, offset: 0 });

  // an item: the text from the template, the link, the images it drew for both formats (Feedy 4:5, Tally 9:16)
  r = await screen('/posts/new?from=quiz-questions&item=q2&f_lang=nl');
  assert.equal(r.status, 200, r.text);
  assert.match(r.text, /Chosen: <strong>Question 2\?<\/strong>/);
  assert.match(r.text, /<textarea name="text"[^>]*>Question 2\?\n\nWeet jij het antwoord\? #signs\nhttps:\/\/quiz\.example\/q\/q2<\/textarea>/);
  assert.match(r.text, /name="link" value="https:\/\/quiz\.example\/q\/q2"/);
  assert.match(r.text, /<input type="hidden" name="from" value="quiz-questions"><input type="hidden" name="item" value="q2">/);
  assert.match(r.text, /Make the images again/);
  const feed = images(r.text, 'images'), tall = images(r.text, 'images_tall');
  assert.equal(feed.length, 2); assert.equal(tall.length, 2);
  for (const u of [...feed, ...tall]) assert.match(u, /^\/uploads\/social\/quiz-questions-q2-[0-9a-f]{8}-[12]\.jpg$/);
  assert.deepEqual((await quizCalls()).render.at(-1), { id: 'q2', filters: { lang: 'nl', cat: '', image: true }, formats: ['feed', 'tall'] });
  // stored as JPEG in the media library's folder, at the site's address
  const got = await fetch(srv.base + feed[0]);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'image/jpeg');
  const meta = await sharp(Buffer.from(await got.arrayBuffer())).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ['jpeg', 1080, 1350]);
  assert.equal((await sharp(fs.readFileSync(path.join(root, 'data', 'uploads', tall[0].replace('/uploads/', '')))).metadata()).height, 1920);
  // reloading the page draws nothing new
  const renders = (await quizCalls()).render.length;
  const again = await screen('/posts/new?from=quiz-questions&item=q2&f_lang=nl');
  assert.deepEqual(images(again.text, 'images'), feed);
  assert.equal((await quizCalls()).render.length, renders);

  // "Make the images again": new images, the edited text stays
  const fields = { from: 'quiz-questions', item: 'q2', item_title: 'Question 2?', f_lang: 'nl', f_cat: '', f_image: '1', text: 'My own words', link: 'https://quiz.example/q/q2', images: feed, images_tall: tall, platforms: ['feedy', 'tally'], when: 'now' };
  r = await post('/posts/new', { ...fields, do: 'rerender' });
  assert.equal(r.status, 200, r.text);
  assert.match(r.text, /New images made\./);
  assert.match(r.text, />My own words<\/textarea>/);
  const feed2 = images(r.text, 'images'), tall2 = images(r.text, 'images_tall');
  assert.equal(feed2.length, 2);
  assert.notDeepEqual(feed2, feed);

  // posted: Feedy gets the 4:5 images, Tally the 9:16 ones; the post remembers where it came from
  r = await post('/posts/new', { ...fields, text: 'Question 2?\n\nWeet jij het antwoord?', images: feed2, images_tall: tall2, do: 'save' });
  assert.equal(r.status, 302, r.text);
  assert.match(loc(r), /ok=Posted\./);
  const id = idOf(r);
  const toFeedy = seen(/^\/feedy\/publish$/).at(-1).json, toTally = seen(/^\/tally\/publish$/).at(-1).json;
  assert.deepEqual(toFeedy.images, feed2.map((u) => srv.base + u));
  assert.deepEqual(toTally.images, tall2.map((u) => srv.base + u));
  assert.equal(toFeedy.link, 'https://quiz.example/q/q2');
  const view = await screen(`/posts/${id}`);
  assert.match(view.text, /Made from: <small class="muted sp-src">Quiz questions: Question 2\?<\/small>/);
  assert.match((await screen('/posts')).text, /Quiz questions: Question 2\?/);
  // edit keeps the source (a copy as a draft)
  r = await post(`/posts/${id}/duplicate`, {});
  const copy = idOf(r);
  const ed = await screen(`/posts/${copy}/edit`);
  assert.match(ed.text, /<input type="hidden" name="from" value="quiz-questions"><input type="hidden" name="item" value="q2">/);
  assert.deepEqual(images(ed.text, 'images_tall'), tall2);

  // a source that is gone, and an image that is not one of ours
  r = await screen('/posts/new?from=nope');
  assert.equal(r.status, 404);
  assert.match(r.text, /This source is not available/);
  r = await post('/posts/new', { ...fields, images_tall: ['/uploads/social/../../secrets.json'], do: 'check' });
  assert.equal(images(r.text, 'images_tall').length, 0);
});

let weekly;
test('automatic posting: a schedule in words, its next post as a preview, post one now, skip, on and off', async () => {
  let r = await screen('/automatic');
  assert.equal(r.status, 200);
  assert.match(r.text, /No schedules yet/);
  r = await screen('/automatic/new');
  assert.match(r.text, /name="source" value="quiz-questions"/);
  assert.doesNotMatch(r.text, /value="quiz-nopick"/, 'a source without pick() cannot post on its own');
  assert.match(r.text, /<pre class="sa-tpl" data-sa-default>\{vraag\}/);
  assert.match(r.text, /name="f_quiz-questions__image" value="1" checked/, 'the defaults of the source');

  // something is missing: the form comes back with the message
  r = await post('/automatic/new', { name: 'Nothing', active: '1', source: '', caption: '', platforms: ['feedy'], every: 'days', interval: '1', at_time: '09:00' });
  assert.equal(r.status, 400);
  assert.match(r.text, /Write the text to post, or choose a source/);

  r = await post('/automatic/new', { name: 'Question of the week', active: '1', source: 'quiz-questions', 'f_quiz-questions___sent': '1', 'f_quiz-questions__lang': 'en', 'f_quiz-questions__cat': '',
    'f_quiz-questions__image': '1', caption: '', platforms: ['feedy', 'tally'], every: 'weeks', interval: '1', weekday: '1', monthday: '1', at_time: '10:00' });
  assert.equal(r.status, 302, r.text);
  weekly = idOf(r, 'automatic');
  assert.match(loc(r), /Saved\. Every Monday at 10:00 an item of “Quiz questions” goes to Feedy and Tally\./);
  const list = await screen('/automatic');
  assert.match(list.text, /Question of the week/);
  // in another year the date has its year too ("Next: Monday, 4 January 2027, 10:00")
  assert.match(list.text, /Next: Monday,? \d{1,2} \w+(?: \d{4})?, 10:00/);

  // the preview: picked and drawn, nothing posted
  const before = calls.length;
  let v = await screen(`/automatic/${weekly}`);
  assert.equal(v.status, 200, v.text);
  assert.match(v.text, /The next post/);
  assert.match(v.text, /Quiz questions: <strong>Question 1\?<\/strong>/);
  assert.match(v.text, /Question 1\?\n\nDo you know the answer\? https:\/\/quiz\.example\/q\/q1/);
  const pv = /src="(\/admin\/screen\/social\/automatic\/\d+\/preview\/tall\/0\?v=\d+)"/.exec(v.text)[1];
  const img = await admin.get(pv.replace(/&amp;/g, '&'), { Accept: 'image/*' });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.equal(calls.length, before, 'a preview posts nothing');
  assert.deepEqual((await quizCalls()).pick.at(-1).filters, { lang: 'en', cat: '', image: true });

  // post one now: the item of the preview, a normal post with its history
  const nextBefore = /Next: ([^<]+)</.exec(v.text)[1];
  r = await post(`/automatic/${weekly}/run`, {});
  assert.match(loc(r), /\/posts\/\d+\?ok=Posted\./);
  const pid = idOf(r);
  const p = await screen(`/posts/${pid}`);
  assert.match(p.text, /Posted automatically by a schedule/);
  assert.match(p.text, /Quiz questions: Question 1\?/);
  assert.match(seen(/^\/feedy\/publish$/).at(-1).json.text, /^Question 1\?/);
  v = await screen(`/automatic/${weekly}`);
  assert.equal(/Next: ([^<]+)</.exec(v.text)[1], nextBefore, 'posting one now does not move the next one');
  assert.match(v.text, /Posted by this schedule[\s\S]*Question 1\?/);
  // the next preview knows question 1 was posted, so it is another one
  assert.match(v.text, /Quiz questions: <strong>Question 4\?<\/strong>/);
  assert.ok((await quizCalls()).pick.at(-1).posted.q1 > Date.now() - 60e3, 'pick() hears when q1 was posted');

  // skip the next one: a week later
  r = await post(`/automatic/${weekly}/skip`, {});
  assert.match(loc(r), /Skipped\. Next: Monday/);
  const skipped = /Skipped\. Next: ([^&]+)$/.exec(loc(r))[1];
  assert.notEqual(skipped, nextBefore);
  // off and on
  r = await post(`/automatic/${weekly}/off`, {});
  assert.match(loc(r), /Turned off/);
  assert.match((await screen(`/automatic/${weekly}`)).text, /chip">Off</);
  r = await post(`/automatic/${weekly}/on`, {});
  assert.match(loc(r), /Turned on\. Next: Monday/);
  // edit: Dutch questions on Fridays every two weeks
  r = await post(`/automatic/${weekly}`, { name: 'Question of the week', active: '1', source: 'quiz-questions', 'f_quiz-questions___sent': '1', 'f_quiz-questions__lang': 'nl',
    caption: '{vraag} ({categorie})', platforms: ['feedy'], every: 'weeks', interval: '2', weekday: '5', at_time: '18:30' });
  assert.match(loc(r), /Every 2 weeks on Friday at 18:30 an item of “Quiz questions” goes to Feedy\./);
  v = await screen(`/automatic/${weekly}`);
  assert.match(v.text, /Question 3\? \(rules\)/, 'the Dutch question posted longest ago (never)');
});

test('automatic posting: the job posts a due schedule once, a missed slot once, then follows the rhythm', async () => {
  const count = () => seen(/^\/feedy\/publish$/).filter((c) => /^Open today/.test(c.json.text)).length;
  // a fixed text, due three days ago (the server was off): posted once, then tomorrow at 8:00
  const r = await api('schedule', { name: 'Opening hours', platforms: ['feedy', 'unknown-platform'], every: 'day', interval: 1, at_time: '08:00', caption: 'Open today 9–17', link: '/contact',
    next_run_at: new Date(Date.now() - 3 * 86400e3).toISOString() });
  assert.ok(r.result > 0, JSON.stringify(r));
  await until(() => count() === 1, 'the missed slot');
  await sleep(700);
  assert.equal(count(), 1, 'posted once, not once per missed day');
  assert.equal(seen(/^\/feedy\/publish$/).at(-1).json.link, srv.base + '/contact');
  const v = await screen(`/automatic/${r.result}`);
  assert.match(v.text, /Every day at 08:00 the same text goes to Feedy\./);
  const next = /Next: ([^<]+)</.exec(v.text)[1];
  // tomorrow at 08:00; in another year the date has its year too ("Friday, 1 January 2027, 08:00")
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', weekday: 'long', day: 'numeric', month: 'long' })
    .formatToParts(timing.next({ every: 'days', at_time: '08:00' }, Date.now())).map((x) => [x.type, x.value]));
  assert.match(next, new RegExp(`^${parts.weekday},? ${parts.day} ${parts.month}(?: \\d{4})?, 08:00$`));
  assert.match(v.text, /Posted by this schedule[\s\S]*Open today/);
  // the schedule's posts are normal posts, listed under Posts
  assert.match((await screen('/posts')).text, /Open today 9–17[\s\S]{0,300}>Automatic</);
  // an item that is due: picked by the job
  const due = await api('schedule', { name: 'Due now', platforms: ['tally'], every: 'weeks', weekday: 7, at_time: '07:00', source: 'quiz-questions', filters: { lang: 'nl', cat: 'rules' }, caption: 'Due: {vraag}', next_run_at: Date.now() - 1000 });
  await until(() => seen(/^\/tally\/publish$/).some((c) => /^Due: Question/.test(c.json.text)), 'the due schedule');
  assert.match((await screen(`/automatic/${due.result}`)).text, /Every Sunday at 07:00 an item of “Quiz questions” goes to Tally\./);
});

test('api: connections.import never overwrites, schedules.create checks, history.record feeds pick(), composeUrl', async () => {
  // a platform that has nothing yet: imported, encrypted like the Connections screen does; then never again
  let r = await api('import', 'telegram', { creds: { bot_token: '123456789:AAimportedimportedimportedimported', chat: '@quizchannel' } });
  assert.equal(r.result, true);
  r = await api('import', 'telegram', { creds: { bot_token: '987654321:AAotherotherotherotherotherother', chat: '@other' } });
  assert.equal(r.result, false, 'set up already');
  r = await api('import', 'feedy', { creds: { key: 'other' } });
  assert.equal(r.result, false, 'set up here already');
  const page = await screen('/connections/telegram');
  assert.match(page.text, /value="@quizchannel"/);
  assert.ok(!page.text.includes('AAimported'), 'the secret is never shown');
  assert.match(page.text, /•••••••• \(stored/);
  assert.equal((await api('import', 'nope', { creds: {} })).result, false);
  // Instagram as a module moving here sends it: a Page token and the account with its own (encrypted) extra
  r = await api('import', 'instagram', { creds: { app_id: '1234', app_secret: 'ig-app-secret' }, tokens: { access_token: 'EAApagetokenpagetoken', token_type: 'page' },
    account: { id: '1784', name: '@quizschool', extra: { token: 'EAApagetokenpagetoken', page_id: '99', username: 'quizschool' } } });
  assert.equal(r.result, true);
  const ig = await screen('/connections/instagram');
  assert.match(ig.text, /class="chip ok">Connected</);
  assert.match(ig.text, /Using <strong>@quizschool<\/strong>/);
  assert.ok(!ig.text.includes('EAApagetoken') && !ig.text.includes('ig-app-secret'));
  assert.match((await screen('/posts/new')).text, /name="platforms" value="instagram"/, 'ready to post');
  const stored = ['cms.sqlite', 'cms.sqlite-wal'].map((f) => { try { return fs.readFileSync(path.join(root, 'data', f)).toString('latin1'); } catch { return ''; } }).join('');
  for (const secret of ['AAimportedimported', 'EAApagetoken', 'ig-app-secret']) assert.ok(!stored.includes(secret), `stored encrypted: ${secret}`);

  // schedules.create: what is wrong is said
  r = await api('schedule', { name: 'Bad', every: 'fortnight', caption: 'x' });
  assert.match(r.error, /every how many hours, days, weeks or months/);
  r = await api('schedule', { name: 'Bad source', source: 'nope', every: 'days' });
  assert.match(r.error, /The source “nope” is not available/);

  // history from the module's own social media: one post per item and time, one row per platform, never twice
  const old = { source: 'quiz-questions', item: 'q7', platform: 'facebook', url: 'https://www.facebook.com/1/posts/2', externalId: 'fb-1', at: '2026-11-01T10:00:00Z', text: 'Question 7? (old)' };
  const a = (await api('record', old)).result;
  assert.ok(a > 0);
  assert.equal((await api('record', old)).result, a, 'the same post is recorded once');
  assert.equal((await api('record', { ...old, platform: 'instagram', externalId: 'ig-1', url: 'https://www.instagram.com/p/x/' })).result, a, 'another platform of the same post');
  const view = await screen(`/posts/${a}`);
  assert.equal((view.text.match(/class="chip ok">Posted</g) || []).length, 3, 'the post and its two platforms');
  assert.match(view.text, /href="https:\/\/www\.instagram\.com\/p\/x\/"/);
  assert.match((await screen('/posts')).text, /<h2>Published<\/h2>[\s\S]*Question 7\? \(old\)/);
  assert.match((await api('record', { ...old, platform: '' })).error, /platform is missing/);
  // pick() hears it: an English schedule sees q7 as posted on 1 November
  const s = (await api('schedule', { name: 'English', source: 'quiz-questions', filters: { lang: 'en' }, platforms: ['feedy'], every: 'days', at_time: '12:00' })).result;
  await screen(`/automatic/${s}?again=1`);
  assert.equal((await quizCalls()).pick.at(-1).posted.q7, Date.parse('2026-11-01T10:00:00Z'));

  // the shapes a module sends: weekday 1-7 from Monday, "every" singular, times in ms
  r = await api('schedule', { name: 'Sundays', active: false, platforms: ['feedy'], every: 'week', interval: 1, weekday: 7, monthday: 1, at_time: '10:00', source: 'quiz-questions',
    filters: { lang: 'nl', cat: 'signs', image: false }, caption: '{vraag}', next_run_at: Date.parse('2027-01-03T09:00:00Z') });
  const sun = await screen(`/automatic/${r.result}`);
  assert.match(sun.text, /Every Sunday at 10:00 an item of “Quiz questions” goes to Feedy\./);
  assert.match(sun.text, /chip">Off</);
  assert.equal((await api('record', { ...old, item: 'q10', platform: 'tiktok', externalId: 'tt-9', at: Date.parse('2026-11-02T10:00:00Z') })).result > a, true);

  // composeUrl: the composer with the source chosen, or with this item chosen
  assert.equal((await api('composeUrl', { source: 'quiz-questions' })).result, '/admin#/s/social/posts/new?from=quiz-questions');
  const url = (await api('composeUrl', { source: 'quiz-questions', item: 'q4', filters: { lang: 'en' } })).result;
  assert.equal(url, '/admin#/s/social/posts/new?from=quiz-questions&item=q4&f_lang=en&f_cat=&f_image=1');
  const c = await screen(url.replace('/admin#/s/social', ''));
  assert.match(c.text, /<textarea name="text"[^>]*>Question 4\?\n\nDo you know the answer\? https:\/\/quiz\.example\/q\/q4<\/textarea>/);
});

test('TikTok: a draft to finish in the app (the default), or posting directly; the sign-in must allow the way chosen', async () => {
  // a draft: the sign-in asks for video.upload
  let r = await post('/connections/tiktok', { client_key: 'ttkey', client_secret: 'tt-client-secret' });
  assert.equal(r.status, 302);
  let page = await screen('/connections/tiktok');
  assert.match(page.text, /<select name="mode"><option value="draft" selected>Send to TikTok as a draft \(you finish it in the app\)<\/option><option value="direct">Post directly<\/option>/);
  assert.match(page.text, /Apps that TikTok has not audited can only send drafts or post privately/);
  r = await admin.get('/admin/screen/social/connect/tiktok');
  let to = new URL(r.headers.get('location'));
  assert.equal(to.searchParams.get('scope'), 'user.info.basic,video.upload');
  r = await screen(`/callback/tiktok?code=tc&state=${to.searchParams.get('state')}`);
  assert.match(loc(r), /Connected with TikTok/);
  assert.match(loc(await post('/connections/tiktok/test', {})), /signed in as Quiz school; posts arrive in your TikTok inbox as drafts/);
  // TikTok gets the tall images, to its inbox
  const n0 = seen(/content\/init/).length;
  r = await screen('/posts/new?from=quiz-questions&item=q5');
  const tall = images(r.text, 'images_tall');
  r = await post('/posts/new', { from: 'quiz-questions', item: 'q5', f_lang: 'nl', text: 'Question 5?', images: images(r.text, 'images'), images_tall: tall, platforms: ['tiktok'], when: 'now', do: 'save' });
  assert.match(loc(r), /ok=Posted\./, loc(r));
  const init = seen(/content\/init/).at(-1);
  assert.equal(seen(/content\/init/).length, n0 + 1);
  assert.equal(init.headers.authorization, 'Bearer tt-access-token');
  assert.equal(init.json.post_mode, 'MEDIA_UPLOAD');
  assert.equal(init.json.media_type, 'PHOTO');
  assert.deepEqual(init.json.source_info, { source: 'PULL_FROM_URL', photo_cover_index: 0, photo_images: tall.map((u) => srv.base + u) });
  assert.equal(init.json.post_info.privacy_level, undefined);
  assert.equal(init.json.post_info.description, 'Question 5?');
  assert.equal(seen(/creator_info/).length, 0, 'a draft needs no creator info');
  const view = await screen(`/posts/${idOf(r)}`);
  assert.match(view.text, /Sent to TikTok as a draft: open the notification in the TikTok app to finish the post\./);

  // "Post directly" with a sign-in that only allows drafts (most connections moved here): still a draft, and the
  // connection page says why
  r = await post('/connections/tiktok', { client_key: 'ttkey', mode: 'direct' });
  page = await screen('/connections/tiktok');
  assert.match(page.text, /<option value="direct" selected>/);
  assert.match(page.text, /This sign-in only allows drafts \(video\.upload\), so posts go to your TikTok inbox/);
  assert.match(loc(await post('/connections/tiktok/test', {})), /as drafts to finish in the app \(this sign-in only allows drafts\)/);
  r = await post('/posts/new', { text: 'Directly', images_tall: tall, platforms: ['tiktok'], when: 'now', do: 'save' });
  assert.match(loc(r), /ok=Posted\./);
  assert.equal(seen(/content\/init/).at(-1).json.post_mode, 'MEDIA_UPLOAD');
  // connect again: video.publish, and posts go out directly (privately until TikTok's audit)
  r = await admin.get('/admin/screen/social/connect/tiktok');
  to = new URL(r.headers.get('location'));
  assert.equal(to.searchParams.get('scope'), 'user.info.basic,video.publish');
  tiktok.scope = 'user.info.basic,video.publish';
  await screen(`/callback/tiktok?code=tc2&state=${to.searchParams.get('state')}`);
  assert.doesNotMatch((await screen('/connections/tiktok')).text, /This sign-in only allows/);
  r = await post('/posts/new', { text: 'Directly', images_tall: tall, platforms: ['tiktok'], when: 'now', do: 'save' });
  assert.match(loc(r), /ok=Posted\./);
  const direct = seen(/content\/init/).at(-1).json;
  assert.equal(direct.post_mode, 'DIRECT_POST');
  assert.equal(direct.post_info.privacy_level, 'SELF_ONLY');
  // and an import never takes over what is set up here
  assert.equal((await api('import', 'tiktok', { creds: { client_key: 'other' }, tokens: { access_token: 'x' } })).result, false);
});

test('a Dutch admin sees the source in Dutch: its own words (i18n.nl), then the CMS’s', async () => {
  assert.equal((await admin.put('/admin/api/auth/language', { lang: 'nl' })).status, 200);
  try {
    let r = await screen('/posts/new?from=quiz-questions');
    assert.match(r.text, />Quizvragen</);
    assert.match(r.text, /Een vraag als plaatjes/);
    assert.match(r.text, /<span>Rubriek<\/span><select name="f_cat"><option value="" selected>Alle<\/option><option value="signs">Borden<\/option>/);
    assert.match(r.text, /Toon het plaatje/);
    assert.match(r.text, /Beginnen met/);
    r = await screen(`/automatic/${weekly}`);
    assert.match(r.text, /Om de 2 weken op vrijdag om 18:30 gaat een item uit ‘Quizvragen’ naar Feedy\./);
    assert.match(r.text, /Volgende: vrijdag,? \d{1,2} \w+(?: \d{4})?, 18:30/);
    r = await screen('/automatic/new');
    assert.match(r.text, /Keuzes voor Quizvragen/);
    assert.match(r.text, /<code>\{vraag\}<\/code> De vraag/);
  } finally { await admin.put('/admin/api/auth/language', { lang: 'en' }); }
});

test('images made for posts are tidied after 30 days, unless a post that waits or failed still needs them', async () => {
  const dir = path.join(root, 'data', 'uploads', 'social');
  const keep = images((await screen('/posts/new?from=quiz-questions&item=q8')).text, 'images')[0];
  // a draft that needs one image
  const r = await post('/posts/new', { text: 'Later', images: [keep], platforms: ['feedy'], when: 'draft', do: 'save' });
  assert.equal(r.status, 302, r.text);
  const orphan = path.join(dir, 'quiz-questions-old-00000000-1.jpg');
  fs.copyFileSync(path.join(dir, path.basename(keep)), orphan);
  const old = new Date(Date.now() - 40 * 864e5);
  for (const f of [orphan, path.join(dir, path.basename(keep))]) fs.utimesSync(f, old, old);
  await srv.stop();
  srv = await startServer(env, { dataDir: path.join(root, 'data') });
  admin = client(srv.base); await admin.login();
  assert.equal(fs.existsSync(orphan), false, 'nobody needs it');
  assert.equal(fs.existsSync(path.join(dir, path.basename(keep))), true, 'the draft needs it');
});

test('Dutch for every text of sources and automatic posting (src/modules/social/i18n-sources.nl.json)', () => {
  const extra = require('../src/modules/social/i18n-sources.nl.json');
  const nl = (() => { const j = require('../src/i18n/nl.json'); return { ...j.content, ...j.ui, ...extra }; })();
  const dir = path.join(__dirname, '..', 'src', 'modules', 'social');
  const src = ['features/automatic.js', 'features/posts.js'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const used = [...src.matchAll(/\bt2?\('((?:[^'\\]|\\.)+)'/g)].map((m) => m[1].replace(/\\'/g, "'"));
  assert.ok(used.length > 80, 'texts found');
  for (const s of used) assert.ok(nl[s], `Dutch for “${s}”`);
  const tiktok = require('../src/modules/social/connectors/tiktok');
  for (const s of [tiktok.fields.find((f) => f.name === 'mode').label, ...tiktok.fields.find((f) => f.name === 'mode').options.map((o) => o[1]), tiktok.fields.find((f) => f.name === 'mode').hint,
    'Sent to TikTok as a draft: open the notification in the TikTok app to finish the post.', 'Automatic', 'Automatic posting']) assert.ok(nl[s], `Dutch for “${s}”`);
  for (const [en, v] of Object.entries(extra)) {
    assert.equal(typeof v, 'string'); assert.ok(v.trim(), en);
    assert.equal((v.match(/\{\}/g) || []).length, (en.match(/\{\}/g) || []).length, en);
    assert.doesNotMatch(v, /\bu\b|\buw\b/i, `informal Dutch (je): ${en}`);
    assert.doesNotMatch(v, /Koppeling/, `“Koppelingen” is Integrations: ${en}`);
  }
});
