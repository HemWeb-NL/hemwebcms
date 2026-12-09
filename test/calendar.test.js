'use strict';
// The calendar on a running CMS: events with repeats changed once, from one on, or all; sharing with colleagues and
// roles, private events, invitations and answers; reminders; the opening hours; subscription addresses; subscribing
// to and importing other calendars; two-way sync with calendar apps (CalDAV); and a site module's own calendar.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { startServer, client, wait, tmpDir, TARGET } = require('./helpers');

let srv, admin, sanne, sanneId, icsServer, icsBody = '';
const api = (c, m, url, body) => c.req(m, '/admin/api/calendar' + url, body);
before(async () => {
  // a calendar on another website, for subscriptions
  icsServer = http.createServer((req, res) => { res.writeHead(icsBody ? 200 : 404, { 'Content-Type': 'text/calendar' }); res.end(icsBody); });
  await new Promise((r) => icsServer.listen(0, '127.0.0.1', r));
  srv = await startServer({ HEMWEB_CAL_TICK_MS: '400', HEMWEB_CAL_ALLOW_LOCAL: '1' });
  admin = client(srv.base); await admin.login();
  const roles = (await admin.get('/admin/api/roles')).json.roles;
  const editor = roles.find((x) => x.name === 'Editor');
  assert.ok(editor.permissions.includes('calendar.use'), 'every role gets the calendar');
  const made = await admin.post('/admin/api/users', { email: 'sanne@example.com', name: 'Sanne de Vries', role_id: editor.id, hash: await admin.hash('Sanne-pass-777') });
  assert.equal(made.status, 201, made.text);
  sanneId = made.json.id;
  sanne = client(srv.base); await sanne.login('sanne@example.com', 'Sanne-pass-777');
});
after(async () => { await srv.stop(); icsServer.close(); });

const occ = async (c, from = '2026-12-01T00:00:00Z', to = '2027-01-15T00:00:00Z') => (await api(c, 'GET', `/events?from=${from}&to=${to}`)).json.events;
const notes = async (c) => (await c.get('/admin/api/notifications')).json.items;

test('events: repeats changed once, from one on, or all; moved, deleted, searched', async () => {
  const boot = (await api(admin, 'GET', '/boot')).json;
  const mine = boot.calendars.find((c) => c.mine && c.kind === 'personal');
  assert.ok(mine && mine.access === 'manage');
  // 10:00 Amsterdam time every Monday
  const c = await api(admin, 'POST', '/events', { calendar_id: mine.id, title: 'Weekstart', start: '2026-12-07T10:00', end: '2026-12-07T11:00', rrule: 'FREQ=WEEKLY;BYDAY=MO', location: 'Delft' });
  assert.equal(c.status, 201, c.text);
  const id = c.json.event.id;
  assert.equal(c.json.event.start, '2026-12-07T09:00:00Z');
  assert.equal(c.json.event.rrule_text, 'Every week on Monday');
  let list = (await occ(admin)).filter((o) => o.id === id);
  assert.deepEqual(list.map((o) => o.start), ['2026-12-07T09:00:00Z', '2026-12-14T09:00:00Z', '2026-12-21T09:00:00Z', '2026-12-28T09:00:00Z', '2027-01-04T09:00:00Z', '2027-01-11T09:00:00Z']);
  assert.ok(list.every((o) => o.recurring && o.editable));
  // only the 14th moves to Tuesday afternoon
  let r = await api(admin, 'PUT', `/events/${id}?scope=one&occ=2026-12-14T09:00:00Z`, { start: '2026-12-15T14:00', end: '2026-12-15T15:00', title: 'Weekstart (dinsdag)' });
  assert.equal(r.status, 200, r.text);
  list = (await occ(admin)).filter((o) => o.id === id);
  assert.equal(list[1].start, '2026-12-15T13:00:00Z'); assert.equal(list[1].title, 'Weekstart (dinsdag)'); assert.equal(list[1].occ, '2026-12-14T09:00:00Z');
  // the 28th is left out
  r = await api(admin, 'DELETE', `/events/${id}?scope=one&occ=2026-12-28T09:00:00Z`);
  assert.equal(r.status, 200);
  // from 4 January on: an hour later and a new name; the old series ends before it
  r = await api(admin, 'PUT', `/events/${id}?scope=following&occ=2027-01-04T09:00:00Z`, { start: '2027-01-04T11:00', end: '2027-01-04T12:00', title: 'Weekstart 2027' });
  assert.equal(r.status, 200, r.text);
  const newId = r.json.event.id;
  assert.notEqual(newId, id);
  list = await occ(admin);
  assert.deepEqual(list.filter((o) => o.id === id).map((o) => o.start), ['2026-12-07T09:00:00Z', '2026-12-15T13:00:00Z', '2026-12-21T09:00:00Z']);
  assert.deepEqual(list.filter((o) => o.id === newId).map((o) => [o.start, o.title]), [['2027-01-04T10:00:00Z', 'Weekstart 2027'], ['2027-01-11T10:00:00Z', 'Weekstart 2027']]);
  // all of the old series: a new place
  r = await api(admin, 'PUT', `/events/${id}?scope=all`, { location: 'Den Haag' });
  assert.equal((await api(admin, 'GET', `/events/${id}`)).json.event.location, 'Den Haag');
  // a one-off event moved by dragging keeps its length; an all-day event
  const one = (await api(admin, 'POST', '/events', { calendar_id: mine.id, title: 'Lunch', start: '2026-12-10T12:30', end: '2026-12-10T13:30' })).json.event;
  r = await api(admin, 'PUT', `/events/${one.id}`, { start: '2026-12-11T13:00:00Z' });
  assert.deepEqual([r.json.event.start, r.json.event.end], ['2026-12-11T13:00:00Z', '2026-12-11T14:00:00Z']);
  const vac = (await api(admin, 'POST', '/events', { calendar_id: mine.id, title: 'Kerstvakantie', start: '2026-12-24', end: '2026-12-29', all_day: true })).json.event;
  assert.deepEqual([vac.start, vac.end, vac.all_day], ['2026-12-24', '2026-12-29', true]);
  assert.equal((await api(admin, 'POST', '/events', { calendar_id: mine.id, title: 'Mis', start: '2026-12-10T12:00', end: '2026-12-10T11:00' })).status, 400);
  // search
  const found = (await api(admin, 'GET', '/search?q=kerst')).json.events;
  assert.deepEqual(found.map((e) => e.title), ['Kerstvakantie']);
  // delete all
  assert.equal((await api(admin, 'DELETE', `/events/${newId}`)).status, 200);
  assert.ok(!(await occ(admin)).some((o) => o.id === newId));
  assert.equal((await api(admin, 'GET', `/events/${newId}`)).status, 404);
});

test('sharing: team calendars, personal calendars shared with people or roles, private events, invitations and answers', async () => {
  const team = (await api(admin, 'POST', '/calendars', { name: 'Team', color: '#2DA44E', team: true })).json.calendar;
  assert.equal(team.kind, 'team');
  // a colleague may not make team calendars
  assert.equal((await api(sanne, 'POST', '/calendars', { name: 'Ook team', team: true })).status, 403);
  // everyone sees a team calendar; changing needs a share
  let sb = (await api(sanne, 'GET', '/boot')).json;
  assert.equal(sb.calendars.find((c) => c.id === team.id).access, 'read');
  assert.equal((await api(sanne, 'POST', '/events', { calendar_id: team.id, title: 'Mag niet', start: '2026-12-16T10:00' })).status, 403);
  const roles = (await admin.get('/admin/api/roles')).json.roles;
  let r = await api(admin, 'PUT', `/calendars/${team.id}`, { shares: [{ role_id: roles.find((x) => x.name === 'Editor').id, access: 'write' }] });
  assert.equal(r.status, 200, r.text);
  sb = (await api(sanne, 'GET', '/boot')).json;
  assert.equal(sb.calendars.find((c) => c.id === team.id).access, 'write', 'shared with her role');
  const teamEv = await api(sanne, 'POST', '/events', { calendar_id: team.id, title: 'Sprint review', start: '2026-12-16T15:00', end: '2026-12-16T16:00' });
  assert.equal(teamEv.status, 201, teamEv.text);

  // the admin's own calendar is theirs alone, until shared
  const mine = (await api(admin, 'GET', '/boot')).json.calendars.find((c) => c.mine && c.kind === 'personal');
  const secret = (await api(admin, 'POST', '/events', { calendar_id: mine.id, title: 'Tandarts', location: 'Kliniek', start: '2026-12-17T08:00', end: '2026-12-17T08:45', private: true })).json.event;
  assert.ok(!(await api(sanne, 'GET', '/boot')).json.calendars.some((c) => c.id === mine.id));
  assert.equal((await api(sanne, 'GET', `/events/${secret.id}`)).status, 404);
  r = await api(admin, 'PUT', `/calendars/${mine.id}`, { shares: [{ user_id: sanneId, access: 'read' }] });
  assert.equal(r.status, 200);
  assert.ok((await notes(sanne)).some((n) => n.title === '{} shared the calendar {} with you' && n.args[1] === mine.name));
  const seen = (await occ(sanne)).find((o) => o.id === secret.id);
  assert.deepEqual([seen.title, seen.location, seen.editable], ['Busy', '', false], 'a private event is only "Busy" for who may only read');
  assert.equal((await api(sanne, 'GET', `/events/${secret.id}`)).json.event.title, 'Busy');
  assert.equal((await api(sanne, 'PUT', `/events/${secret.id}`, { title: 'Weg' })).status, 403);
  // her own colour for it, and hidden for her only
  await api(sanne, 'PUT', `/calendars/${mine.id}`, { color: '#D4237A', hidden: true });
  sb = (await api(sanne, 'GET', '/boot')).json;
  assert.deepEqual([sb.calendars.find((c) => c.id === mine.id).color, sb.calendars.find((c) => c.id === mine.id).hidden], ['#D4237A', true]);
  assert.ok(!(await occ(sanne)).some((o) => o.id === secret.id), 'hidden calendars are left out');
  assert.equal((await api(admin, 'GET', '/boot')).json.calendars.find((c) => c.id === mine.id).color, mine.color, 'not for the owner');
  await api(admin, 'PUT', `/calendars/${mine.id}`, { shares: [] });

  // an invitation in a calendar she can't see: a notification, the event in her agenda, and an answer
  const inv = await api(admin, 'POST', '/events', { calendar_id: mine.id, title: 'Klantgesprek', start: '2026-12-18T10:00', end: '2026-12-18T11:00', attendees: [{ user_id: sanneId }, { email: 'klant@example.org', name: 'Klant' }] });
  assert.equal(inv.status, 201, inv.text);
  await wait(400);
  const n = (await notes(sanne)).find((x) => x.title === '{} invited you to {}');
  assert.ok(n, 'invited'); assert.deepEqual(n.args, ['Administrator', 'Klantgesprek']); assert.equal(n.link, `#/calendar?event=${inv.json.event.id}`);
  const mineNow = (await occ(sanne)).find((o) => o.id === inv.json.event.id);
  assert.deepEqual([mineNow.invited, mineNow.my_status, mineNow.editable], [true, 'needs-action', false]);
  r = await api(sanne, 'POST', `/events/${inv.json.event.id}/rsvp`, { status: 'accepted' });
  assert.equal(r.status, 200, r.text);
  assert.ok((await notes(admin)).some((x) => x.title === '{} accepted {}' && x.args[0] === 'Sanne de Vries'));
  assert.deepEqual(r.json.event.attendees.map((a) => [a.name, a.status]), [['Sanne de Vries', 'accepted'], ['Klant', 'needs-action']]);
  // the guest by email got an invitation with the event
  const log = (await admin.get('/admin/api/mail/log')).json;
  const mail = log.log.find((m) => m.to_email === 'klant@example.org');
  assert.ok(mail, 'invitation mailed'); assert.match(mail.subject, /Klantgesprek/);
  // moving it tells her
  await api(admin, 'PUT', `/events/${inv.json.event.id}`, { start: '2026-12-18T14:00', end: '2026-12-18T15:00' });
  await wait(400);
  assert.ok((await notes(sanne)).some((x) => x.title === '{} moved {}'));
  // she can't change it, nor answer for events she isn't invited to
  assert.equal((await api(sanne, 'PUT', `/events/${inv.json.event.id}`, { title: 'Weg' })).status, 403);
  assert.equal((await api(sanne, 'POST', `/events/${secret.id}/rsvp`, { status: 'accepted' })).status, 404);
});

test('reminders: a notification and an email before the event, once', async () => {
  const mine = (await api(admin, 'GET', '/boot')).json.calendars.find((c) => c.mine && c.kind === 'personal');
  const start = new Date(Date.now() + 15 * 60e3 - 20e3).toISOString();
  const ev = await api(admin, 'POST', '/events', { calendar_id: mine.id, title: 'Belafspraak', start, end: new Date(Date.parse(start) + 1800e3).toISOString(), reminders: [{ minutes: 15, method: 'both' }, { minutes: 60, method: 'notify' }] });
  assert.equal(ev.status, 201, ev.text);
  assert.deepEqual(ev.json.event.reminders.map((x) => [x.minutes, x.method]), [[15, 'both'], [60, 'notify']]);
  await wait(1500);
  const n = (await notes(admin)).filter((x) => x.title === 'Reminder: {}' && x.args[0] === 'Belafspraak');
  assert.equal(n.length, 1, 'the 15-minute reminder, once (the hour one has passed long ago)');
  assert.equal(n[0].link, `#/calendar?event=${ev.json.event.id}`);
  const log = (await admin.get('/admin/api/mail/log')).json;
  assert.ok(log.log.some((m) => m.to_email === 'admin@example.com' && /Belafspraak/.test(m.subject)));
  await wait(900);
  assert.equal((await notes(admin)).filter((x) => x.title === 'Reminder: {}' && x.args[0] === 'Belafspraak').length, 1);
  // my reminders are mine: a colleague's change doesn't touch them
  assert.equal((await api(admin, 'PUT', `/events/${ev.json.event.id}/reminders`, { reminders: [{ minutes: 5 }] })).json.reminders[0].minutes, 5);
});

test('opening hours behind the agenda, and a private subscription address with them', async () => {
  const s = (await admin.get('/admin/api/settings')).json;
  const r0 = await admin.put('/admin/api/settings', { ...(s.site || s), opening: { tz: 'Europe/Amsterdam', week: { mon: [['09:00', '17:30']], tue: [['09:00', '17:30']], wed: [['09:00', '17:30']], thu: [['09:00', '21:00']], fri: [['09:00', '17:30']], sat: [['10:00', '16:00']], sun: [] }, exceptions: [{ date: '2026-12-25', ranges: [], note: 'Kerst' }] } });
  assert.equal(r0.status, 200, r0.text);
  assert.equal((await api(admin, 'GET', '/boot')).json.hours, true);
  const h = (await api(admin, 'GET', '/hours?from=2026-12-24&to=2026-12-27')).json;
  assert.deepEqual(h.days.map((d) => [d.date, d.closed, d.ranges.map((x) => x.join('-')).join(), d.note]), [
    ['2026-12-24', false, '09:00-21:00', ''], ['2026-12-25', true, '', 'Kerst'], ['2026-12-26', false, '10:00-16:00', ''], ['2026-12-27', true, '', ''],
  ]);
  // a subscription address with Sanne's calendars and the opening hours
  const cals = (await api(sanne, 'GET', '/boot')).json.calendars;
  const f = await api(sanne, 'POST', '/feeds', { name: 'Werk', calendars: cals.map((c) => c.id), hours: true });
  assert.equal(f.status, 201, f.text);
  assert.match(f.json.url, /\/calendar\/feed\/[A-Za-z0-9_-]{30,}\.ics$/); assert.match(f.json.webcal, /^webcal:/);
  const feedPath = new URL(f.json.url).pathname;
  const ics = await client(srv.base).get(feedPath);
  assert.equal(ics.status, 200);
  assert.match(ics.headers.get('content-type'), /text\/calendar/);
  assert.match(ics.text, /X-WR-CALNAME:Werk/);
  assert.match(ics.text, /SUMMARY:Sprint review/);
  assert.match(ics.text, /SUMMARY:Klantgesprek/, 'events she is invited to, from a calendar she can\'t see');
  assert.match(ics.text, /SUMMARY:Gesloten: Kerst|SUMMARY:Closed: Kerst/);
  assert.match(ics.text, /SUMMARY:Open\r\n/);
  assert.doesNotMatch(ics.text, /Tandarts/, 'not shared with her (any more)');
  // the address stops working when removed; a wrong one says nothing
  const list = (await api(sanne, 'GET', '/sync')).json;
  assert.equal(list.feeds.length, 1); assert.equal(list.feeds[0].hours, true); assert.ok(!('token_hash' in list.feeds[0]));
  assert.equal((await api(sanne, 'DELETE', `/feeds/${list.feeds[0].id}`)).status, 200);
  assert.equal((await client(srv.base).get(feedPath)).status, 404);
  assert.equal((await client(srv.base).get('/calendar/feed/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.ics')).status, 404);
});

test('other calendars: subscribe by address (refreshed, read-only) and import a file', async () => {
  const cal = (body) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:Feestdagen', ...body, 'END:VCALENDAR'].join('\r\n');
  icsBody = cal(['BEGIN:VEVENT', 'UID:kerst', 'SUMMARY:Eerste Kerstdag', 'DTSTART;VALUE=DATE:20261225', 'END:VEVENT', 'BEGIN:VEVENT', 'UID:nj', 'SUMMARY:Nieuwjaarsdag', 'DTSTART;VALUE=DATE:20270101', 'END:VEVENT']);
  const url = `http://127.0.0.1:${icsServer.address().port}/feestdagen.ics`;
  const s = await api(admin, 'POST', '/subscriptions', { url, team: true });
  assert.equal(s.status, 201, s.text);
  assert.deepEqual([s.json.calendar.name, s.json.calendar.kind, s.json.added], ['Feestdagen', 'subscription', 2]);
  const id = s.json.calendar.id;
  // the whole team sees it, nobody changes its events
  const seen = (await occ(sanne)).filter((o) => o.calendar_id === id);
  assert.deepEqual(seen.map((o) => [o.title, o.editable]), [['Eerste Kerstdag', false], ['Nieuwjaarsdag', false]]);
  assert.equal((await api(admin, 'PUT', `/events/${seen[0].id}`, { title: 'x' })).status, 403);
  // the other website changes: refreshed
  icsBody = cal(['BEGIN:VEVENT', 'UID:kerst', 'SUMMARY:1e Kerstdag', 'DTSTART;VALUE=DATE:20261225', 'END:VEVENT']);
  const r = await api(admin, 'POST', `/calendars/${id}/refresh`, {});
  assert.deepEqual([r.json.added, r.json.changed, r.json.removed], [0, 1, 1]);
  assert.deepEqual((await occ(admin)).filter((o) => o.calendar_id === id).map((o) => o.title), ['1e Kerstdag']);
  icsBody = '';
  assert.equal((await api(admin, 'POST', `/calendars/${id}/refresh`, {})).status, 502);
  assert.match((await api(admin, 'GET', '/boot')).json.calendars.find((c) => c.id === id).refresh_error, /HTTP 404/);
  assert.equal((await api(admin, 'POST', '/subscriptions', { url: 'ftp://example.com/x.ics' })).status, 400);

  // import into Sanne's own calendar; the same file again changes nothing
  const own = (await api(sanne, 'GET', '/boot')).json.calendars.find((c) => c.mine);
  const file = cal(['BEGIN:VEVENT', 'UID:imp-1', 'SUMMARY:Geïmporteerd', 'DTSTART:20261222T090000Z', 'DTEND:20261222T100000Z', 'RRULE:FREQ=DAILY;COUNT=3', 'END:VEVENT']);
  let imp = await api(sanne, 'POST', `/calendars/${own.id}/import`, { ics: file });
  assert.deepEqual([imp.json.added, imp.json.changed], [1, 0]);
  imp = await api(sanne, 'POST', `/calendars/${own.id}/import`, { ics: file });
  assert.deepEqual([imp.json.added, imp.json.changed], [0, 0]);
  assert.equal((await occ(sanne)).filter((o) => o.title === 'Geïmporteerd').length, 3);
  assert.equal((await api(sanne, 'POST', `/calendars/${id}/import`, { ics: file })).status, 403);
  // and out again
  const out = await sanne.get(`/admin/api/calendar/calendars/${own.id}/export.ics`);
  assert.equal(out.status, 200); assert.match(out.text, /UID:imp-1/); assert.match(out.text, /RRULE:FREQ=DAILY;COUNT=3/);
});

test('CalDAV: calendar apps find, read, add, change and delete events, and hear what changed', async () => {
  const pw = await api(sanne, 'POST', '/app-passwords', { name: 'iPhone' });
  assert.equal(pw.status, 201, pw.text);
  const auth = 'Basic ' + Buffer.from(`sanne@example.com:${pw.json.password}`).toString('base64');
  const dav = async (method, url, body, headers = {}) => {
    const res = await fetch(srv.base + url, { method, headers: { Authorization: auth, 'Content-Type': 'application/xml; charset=utf-8', ...headers }, body, redirect: 'manual' });
    return { status: res.status, text: await res.text(), headers: res.headers };
  };
  // no password, a wrong one, or her own password: no
  assert.equal((await fetch(srv.base + '/dav/', { method: 'PROPFIND' })).status, 401);
  assert.equal((await fetch(srv.base + '/dav/', { method: 'PROPFIND', headers: { Authorization: 'Basic ' + Buffer.from('sanne@example.com:Sanne-pass-777').toString('base64') } })).status, 401);
  assert.equal((await fetch(srv.base + '/.well-known/caldav', { redirect: 'manual' })).headers.get('location'), '/dav/');
  // discovery: principal → calendar home → calendars
  let r = await dav('PROPFIND', '/dav/', '<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>', { Depth: '0' });
  assert.equal(r.status, 207);
  const principal = /<d:current-user-principal><d:href>([^<]+)</.exec(r.text)[1];
  assert.equal(principal, `/dav/principals/${sanneId}/`);
  r = await dav('PROPFIND', principal, '<propfind xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><prop><C:calendar-home-set/><C:calendar-user-address-set/></prop></propfind>', { Depth: '0' });
  const home = /calendar-home-set><d:href>([^<]+)</.exec(r.text)[1];
  assert.match(r.text, /mailto:sanne@example.com/);
  r = await dav('PROPFIND', home, '<propfind xmlns="DAV:" xmlns:CS="http://calendarserver.org/ns/" xmlns:A="http://apple.com/ns/ical/"><prop><displayname/><resourcetype/><CS:getctag/><A:calendar-color/><current-user-privilege-set/></prop></propfind>', { Depth: '1' });
  assert.equal(r.status, 207);
  const hrefs = [...r.text.matchAll(/<d:response><d:href>([^<]+)<\/d:href>.*?<d:displayname>([^<]*)</g)].map((m) => [m[1], m[2]]);
  const own = hrefs.find(([href, name]) => name === 'Sanne de Vries' && href !== home);
  const team = hrefs.find(([, name]) => name === 'Team');
  assert.ok(own && team, r.text.slice(0, 500));
  assert.match(r.text, /<cal:calendar\/>/);
  // someone else's space is not hers
  assert.equal((await dav('PROPFIND', '/dav/calendars/1/', '', { Depth: '1' })).status, 403);

  // a new event from her phone, with a repeat, an alarm and one changed occurrence
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apple Inc.//iOS 18//EN',
    'BEGIN:VEVENT', 'UID:PHONE-1', 'DTSTAMP:20261201T000000Z', 'SUMMARY:Yoga', 'DTSTART;TZID=Europe/Amsterdam:20261202T190000', 'DTEND;TZID=Europe/Amsterdam:20261202T200000', 'RRULE:FREQ=WEEKLY;COUNT=4',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT30M', 'END:VALARM', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:PHONE-1', 'DTSTAMP:20261201T000000Z', 'RECURRENCE-ID;TZID=Europe/Amsterdam:20261209T190000', 'SUMMARY:Yoga (later)', 'DTSTART;TZID=Europe/Amsterdam:20261209T203000', 'DTEND;TZID=Europe/Amsterdam:20261209T213000', 'END:VEVENT',
    'END:VCALENDAR'].join('\r\n');
  const evUrl = own[0] + 'PHONE-1.ics';
  r = await dav('PUT', evUrl, ics, { 'Content-Type': 'text/calendar', 'If-None-Match': '*' });
  assert.equal(r.status, 201, r.text);
  const etag = r.headers.get('etag');
  assert.match(etag, /^"[0-9a-f]+"$/);
  assert.equal((await dav('PUT', evUrl, ics, { 'Content-Type': 'text/calendar', 'If-None-Match': '*' })).status, 412, 'already there');
  // in the CMS: four times, the second one later, her reminder kept
  const yoga = (await occ(sanne)).filter((o) => o.title.startsWith('Yoga'));
  assert.deepEqual(yoga.map((o) => [o.start, o.title]), [['2026-12-02T18:00:00Z', 'Yoga'], ['2026-12-09T19:30:00Z', 'Yoga (later)'], ['2026-12-16T18:00:00Z', 'Yoga'], ['2026-12-23T18:00:00Z', 'Yoga']]);
  const detail = (await api(sanne, 'GET', `/events/${yoga[0].id}`)).json.event;
  assert.deepEqual(detail.reminders.map((x) => x.minutes), [30]);
  // read back: the same event, with its changed occurrence
  r = await dav('GET', evUrl);
  assert.equal(r.status, 200); assert.equal(r.headers.get('etag'), etag);
  assert.match(r.text, /RRULE:FREQ=WEEKLY;COUNT=4/); assert.match(r.text, /RECURRENCE-ID;TZID=Europe\/Amsterdam:20261209T190000/); assert.match(r.text, /TRIGGER:-PT30M/);

  // sync: remember where we are
  r = await dav('REPORT', own[0], '<d:sync-collection xmlns:d="DAV:"><d:sync-token/><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>');
  assert.equal(r.status, 207);
  const token = /<d:sync-token>([^<]+)</.exec(r.text)[1];
  assert.ok(r.text.includes('PHONE-1.ics'));
  // changed in the CMS → a new etag, and the phone hears about it
  await api(sanne, 'PUT', `/events/${yoga[0].id}?scope=all`, { location: 'Studio' });
  r = await dav('REPORT', own[0], `<d:sync-collection xmlns:d="DAV:"><d:sync-token>${token}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`);
  assert.ok(r.text.includes('PHONE-1.ics')); assert.ok(!r.text.includes(etag), 'a new etag');
  const token2 = /<d:sync-token>([^<]+)</.exec(r.text)[1];
  assert.equal((await dav('REPORT', own[0], '<d:sync-collection xmlns:d="DAV:"><d:sync-token>https://hemweb.nl/ns/sync/999999</d:sync-token><d:prop><d:getetag/></d:prop></d:sync-collection>')).status, 403);
  // a change from the phone with an old etag is refused, with the current one it goes through
  assert.equal((await dav('PUT', evUrl, ics, { 'Content-Type': 'text/calendar', 'If-Match': etag })).status, 412);
  const cur = (await dav('GET', evUrl)).headers.get('etag');
  r = await dav('PUT', evUrl, ics.replace('SUMMARY:Yoga\r\n', 'SUMMARY:Yoga flow\r\n'), { 'Content-Type': 'text/calendar', 'If-Match': cur });
  assert.equal(r.status, 204, r.text);
  assert.equal((await api(sanne, 'GET', `/events/${yoga[0].id}`)).json.event.title, 'Yoga flow');
  // the time range apps ask for, and several at once
  r = await dav('REPORT', own[0], '<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:prop><D:getetag/></D:prop><C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT"><C:time-range start="20261215T000000Z" end="20261217T000000Z"/></C:comp-filter></C:comp-filter></C:filter></C:calendar-query>', { Depth: '1' });
  assert.ok(r.text.includes('PHONE-1.ics'));
  r = await dav('REPORT', own[0], '<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:prop><D:getetag/></D:prop><C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT"><C:time-range start="20270201T000000Z" end="20270301T000000Z"/></C:comp-filter></C:comp-filter></C:filter></C:calendar-query>', { Depth: '1' });
  assert.ok(!r.text.includes('PHONE-1.ics'), 'four times only');
  r = await dav('REPORT', own[0], `<C:calendar-multiget xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:prop><D:getetag/><C:calendar-data/></D:prop><D:href>${evUrl}</D:href><D:href>${own[0]}missing.ics</D:href></C:calendar-multiget>`);
  assert.match(r.text, /SUMMARY:Yoga flow/); assert.match(r.text, /missing\.ics<\/d:href><d:status>HTTP\/1\.1 404/);
  // events made in the CMS can be read in the app too
  r = await dav('PROPFIND', team[0], '<propfind xmlns="DAV:"><prop><getetag/></prop></propfind>', { Depth: '1' });
  const teamEvent = [...r.text.matchAll(/<d:href>([^<]+\.ics)<\/d:href>/g)].map((m) => m[1])[0];
  assert.match((await dav('GET', teamEvent)).text, /SUMMARY:Sprint review/);
  // deleted on the phone: gone in the CMS, and the next sync says so
  assert.equal((await dav('DELETE', evUrl)).status, 204);
  assert.ok(!(await occ(sanne)).some((o) => o.title.startsWith('Yoga')));
  r = await dav('REPORT', own[0], `<d:sync-collection xmlns:d="DAV:"><d:sync-token>${token2}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`);
  assert.match(r.text, /PHONE-1\.ics<\/d:href><d:status>HTTP\/1\.1 404/);
  // a new calendar from the app, renamed and recoloured there
  assert.equal((await dav('MKCALENDAR', home + 'sport/', '<C:mkcalendar xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:set><D:prop><D:displayname>Sport</D:displayname></D:prop></D:set></C:mkcalendar>')).status, 201);
  r = await dav('PROPPATCH', home + 'sport/', '<D:propertyupdate xmlns:D="DAV:" xmlns:A="http://apple.com/ns/ical/"><D:set><D:prop><D:displayname>Sporten</D:displayname><A:calendar-color>#2DA44E</A:calendar-color></D:prop></D:set></D:propertyupdate>');
  assert.equal(r.status, 207); assert.match(r.text, /200 OK/);
  assert.ok((await api(sanne, 'GET', '/boot')).json.calendars.some((c) => c.name === 'Sporten' && c.color === '#2DA44E'));
  // a calendar she may only read can't be written from the app
  const sub = hrefs.find(([, name]) => name === 'Feestdagen');
  assert.equal((await dav('PUT', sub[0] + 'x.ics', ics, { 'Content-Type': 'text/calendar' })).status, 403);
  // the app password is listed with when it was used, and stops working when removed
  const s = (await api(sanne, 'GET', '/sync')).json;
  assert.equal(s.passwords.length, 1); assert.ok(s.passwords[0].last_used_at); assert.equal(s.passwords[0].hint.length, 4);
  await api(sanne, 'DELETE', `/app-passwords/${s.passwords[0].id}`);
  assert.equal((await dav('PROPFIND', '/dav/', '')).status, 401);
});

test('a site module keeps its own calendar: linked events, changed in the agenda, the module asked first', async () => {
  const root = tmpDir('calsite');
  fs.symlinkSync(path.join(TARGET, 'themes'), path.join(root, 'themes'), 'junction');
  fs.mkdirSync(path.join(root, 'modules', 'school'), { recursive: true });
  fs.writeFileSync(path.join(root, 'modules', 'school', 'index.js'), `'use strict';
const express = require('express');
const lessons = { 1: { start: '2026-12-14T19:00', end: '2026-12-14T21:00' }, 2: { start: '2026-12-15T19:00', end: '2026-12-15T21:00' } };
const heard = [];
module.exports = {
  id: 'school', name: 'School', version: '1.0.0', permissions: { 'school.agenda': 'Plan lessons' },
  setup({ app, modules }) {
    const cal = modules.list().find((m) => m.id === 'calendar');
    const sync = () => cal.linked.sync('school', 'lessons', Object.entries(lessons).map(([id, l]) => ({ ref: 'lesson:' + id, title: 'Theorieles ' + id, start: l.start, end: l.end, tz: 'Europe/Amsterdam', location: 'Delft', url: '/admin/#/lessen/' + id, link_label: 'Open the lesson', calendar_name: 'Lessen', calendar_color: '#E10600', perm_write: 'school.agenda' })));
    cal.linked.onChange('school', async ({ action, ref, after, user }) => {
      heard.push({ action, ref, user: user && user.name });
      const id = ref.split(':')[1];
      if (action === 'delete') { if (lessons[id] && id === '1') throw Object.assign(new Error('Lesson 1 has students; cancel it in the school first'), { status: 400 }); delete lessons[id]; return; }
      if (new Date(after.start).getUTCDay() === 0) throw Object.assign(new Error('No lessons on Sundays'), { status: 400 });
      lessons[id] = { start: after.start, end: after.end };
    });
    // what the school plans from the calendar, and its own page next to it (only paths of this site)
    cal.linked.calendar({ source: 'school', key: 'lessons', name: 'Lessen', perm_write: 'school.agenda',
      plan: [{ label: 'Plan a lesson', url: '/admin/lessons/new?date={date}&from={start}&to={end}', color: '#1F6FEB' }, { label: 'Elsewhere', url: '//evil.example/x' }, { label: 'API', url: '/admin/api/users' }],
      actions: [{ label: 'Plan a term', url: '/admin/lessons/term', icon: 'calendar', write: true }, { label: 'Secret', url: '/admin/lessons/secret', perm: 'nobody.has.this' }] });
    app.post('/school/sync', express.json(), (req, res) => { if (req.body.add) lessons[req.body.add] = { start: '2026-12-16T19:00', end: '2026-12-16T21:00' }; res.json(sync()); });
    app.get('/school/state', (req, res) => res.json({ lessons, heard }));
  },
};`);
  const s2 = await startServer({ HEMWEB_ROOT: root, PUBLIC_DIR: path.join(TARGET, 'public'), NODE_PATH: path.join(TARGET, 'node_modules') });
  try {
    const a = client(s2.base); await a.login();
    const anon = client(s2.base);
    let r = await anon.post('/school/sync', {});
    assert.deepEqual(r.json, { added: 2, changed: 0, removed: 0, same: 0 });
    assert.deepEqual((await anon.post('/school/sync', {})).json, { added: 0, changed: 0, removed: 0, same: 2 }, 'nothing changes when nothing changed');
    const boot = (await a.get('/admin/api/calendar/boot')).json;
    const lessen = boot.calendars.find((c) => c.kind === 'linked');
    assert.deepEqual([lessen.name, lessen.color, lessen.access, lessen.source], ['Lessen', '#E10600', 'manage', 'school']);
    assert.deepEqual(lessen.plan, [{ label: 'Plan a lesson', url: '/admin/lessons/new?date={date}&from={start}&to={end}', color: '#1F6FEB' }], 'only paths of the site are planned from');
    assert.deepEqual(lessen.actions.map((a) => [a.label, a.url, a.icon]), [['Plan a term', '/admin/lessons/term', 'calendar'], ['Secret', '/admin/lessons/secret', '']], 'the administrator may do everything');
    assert.equal((boot.calendars.find((c) => c.kind === 'personal') || {}).plan, undefined, 'own calendars plan nothing of a module');
    let list = (await a.get('/admin/api/calendar/events?from=2026-12-01T00:00:00Z&to=2027-01-01T00:00:00Z')).json.events.filter((o) => o.calendar_id === lessen.id);
    assert.deepEqual(list.map((o) => [o.title, o.start, o.linked.source, o.linked.url]), [['Theorieles 1', '2026-12-14T18:00:00Z', 'school', '/admin/#/lessen/1'], ['Theorieles 2', '2026-12-15T18:00:00Z', 'school', '/admin/#/lessen/2']]);
    // moved in the agenda: the school hears it and keeps it
    r = await a.put(`/admin/api/calendar/events/${list[1].id}`, { start: '2026-12-17T18:00:00Z', end: '2026-12-17T20:00:00Z' });
    assert.equal(r.status, 200, r.text);
    let st = (await anon.get('/school/state')).json;
    assert.deepEqual(st.lessons['2'], { start: '2026-12-17T18:00:00Z', end: '2026-12-17T20:00:00Z' });
    assert.deepEqual(st.heard[0], { action: 'update', ref: 'lesson:2', user: 'Administrator' });
    // the school says no: nothing changes
    r = await a.put(`/admin/api/calendar/events/${list[1].id}`, { start: '2026-12-20T18:00:00Z', end: '2026-12-20T20:00:00Z' });
    assert.equal(r.status, 400); assert.equal(r.json.error, 'No lessons on Sundays');
    assert.equal((await a.get(`/admin/api/calendar/events/${list[1].id}`)).json.event.start, '2026-12-17T18:00:00Z');
    r = await a.del(`/admin/api/calendar/events/${list[0].id}`);
    assert.equal(r.status, 400); assert.match(r.json.error, /students/);
    // its events don't repeat, can't be added here, and stay in their calendar
    assert.equal((await a.put(`/admin/api/calendar/events/${list[0].id}`, { rrule: 'FREQ=DAILY' })).status, 400);
    assert.equal((await a.post('/admin/api/calendar/events', { calendar_id: lessen.id, title: 'x', start: '2026-12-18T10:00' })).status, 400);
    assert.equal((await a.del(`/admin/api/calendar/calendars/${lessen.id}`)).status, 400);
    // the school adds a lesson and drops one: the agenda follows
    r = await anon.post('/school/sync', { add: '3' });
    assert.deepEqual([r.json.added, r.json.same], [1, 2]);
    list = (await a.get('/admin/api/calendar/events?from=2026-12-01T00:00:00Z&to=2027-01-01T00:00:00Z')).json.events.filter((o) => o.calendar_id === lessen.id);
    assert.deepEqual(list.map((o) => o.title), ['Theorieles 1', 'Theorieles 3', 'Theorieles 2']);
    r = await a.del(`/admin/api/calendar/events/${list[1].id}`);
    assert.equal(r.status, 200);
    st = (await anon.get('/school/state')).json;
    assert.ok(!st.lessons['3'], 'deleted in the school too');
  } finally { await s2.stop(); }
});
