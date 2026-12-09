'use strict';
// The calendar's own logic, without a server: repeating events (also across summer and winter time), iCalendar
// written and read back, time zones of other apps, descriptions of repeats, and the XML that CalDAV apps send.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const RR = require('../src/modules/calendar/rrule');
const ICS = require('../src/modules/calendar/ics');
const T = require('../src/modules/calendar/time');
const { parseXml } = require('../src/modules/calendar/caldav');

const AMS = 'Europe/Amsterdam';
const keys = (list) => list.map((o) => o.key);

test('time: local times in a time zone, also around the change to summer time', () => {
  assert.equal(T.fromLocal('2026-12-09', 600, AMS).toISOString(), '2026-12-09T09:00:00.000Z');
  assert.equal(T.fromLocal('2026-07-01', 600, AMS).toISOString(), '2026-07-01T08:00:00.000Z');
  // 02:30 doesn't exist on 29 March 2026 in Amsterdam: it moves forward, as clocks do
  assert.equal(T.fromLocal('2026-03-29', 150, AMS).toISOString(), '2026-03-29T01:30:00.000Z');
  assert.equal(T.parts(new Date('2026-10-25T00:30:00Z'), AMS).min, 150);
  assert.equal(T.normalize('2026-12-09T10:00', false, AMS), '2026-12-09T09:00:00Z');
  assert.equal(T.normalize('2026-12-09T10:00:00+01:00', false, 'UTC'), '2026-12-09T09:00:00Z');
  assert.equal(T.normalize('2026-12-09T10:00:00Z', true, AMS), '2026-12-09');
  assert.equal(T.normalize('morgen', false, AMS), null);
});

test('repeats: weekly at the same local time across the change of the clocks, with exceptions and an end', () => {
  const ev = { start_at: '2026-03-23T08:00:00Z', end_at: '2026-03-23T09:00:00Z', tz: AMS, rrule: 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6', exdates: ['2026-03-25T08:00:00Z'] };
  const all = RR.expand(ev, '2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z');
  // 09:00 in Amsterdam: 08:00 UTC in winter, 07:00 UTC in summer; the count includes the left-out one
  assert.deepEqual(keys(all), ['2026-03-23T08:00:00Z', '2026-03-30T07:00:00Z', '2026-04-01T07:00:00Z', '2026-04-06T07:00:00Z', '2026-04-08T07:00:00Z']);
  assert.equal(all[1].end, '2026-03-30T08:00:00Z');
  // only what falls in the range, with events that started before it but still run
  assert.deepEqual(keys(RR.expand(ev, '2026-04-01T07:30:00Z', '2026-04-06T07:00:00Z')), ['2026-04-01T07:00:00Z']);
  // UNTIL a date includes that day
  assert.equal(RR.expand({ ...ev, rrule: 'FREQ=DAILY;UNTIL=20260325', exdates: [] }, 0, Date.parse('2027-01-01')).length, 3);
});

test('repeats: months, years, last weekdays, BYSETPOS, intervals and days a month doesn\'t have', () => {
  const allDay = { start_at: '2026-01-30', end_at: '2026-01-31', all_day: 1, tz: AMS };
  assert.deepEqual(keys(RR.expand({ ...allDay, rrule: 'FREQ=MONTHLY;BYDAY=-1FR' }, '2026-01-01T00:00:00Z', '2026-06-01T00:00:00Z')), ['2026-01-30', '2026-02-27', '2026-03-27', '2026-04-24', '2026-05-29']);
  // the 31st: only months that have one
  assert.deepEqual(keys(RR.expand({ ...allDay, start_at: '2026-01-31', end_at: '2026-02-01', rrule: 'FREQ=MONTHLY' }, '2026-01-01T00:00:00Z', '2026-06-01T00:00:00Z')), ['2026-01-31', '2026-03-31', '2026-05-31']);
  // the last working day of the month
  const last = RR.expand({ start_at: '2026-01-30T09:00:00Z', end_at: '2026-01-30T10:00:00Z', tz: 'UTC', rrule: 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1' }, '2026-01-01T00:00:00Z', '2026-06-01T00:00:00Z');
  assert.deepEqual(keys(last), ['2026-01-30T09:00:00Z', '2026-02-27T09:00:00Z', '2026-03-31T09:00:00Z', '2026-04-30T09:00:00Z', '2026-05-29T09:00:00Z']);
  assert.deepEqual(keys(RR.expand({ ...allDay, start_at: '2024-02-29', end_at: '2024-03-01', rrule: 'FREQ=YEARLY' }, '2024-01-01T00:00:00Z', '2033-01-01T00:00:00Z')), ['2024-02-29', '2028-02-29', '2032-02-29']);
  assert.equal(RR.expand({ ...allDay, rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR' }, '2026-01-01T00:00:00Z', '2026-03-01T00:00:00Z').length, 3);
  // a rule that never matches ends quickly
  const t = Date.now();
  assert.equal(RR.expand({ ...allDay, rrule: 'FREQ=MONTHLY;BYMONTHDAY=31;BYMONTH=2' }, '2026-01-01T00:00:00Z', '2036-01-01T00:00:00Z').length, 0);
  assert.ok(Date.now() - t < 1000);
  // multi-day all-day events keep their length
  assert.deepEqual(RR.expand({ ...allDay, end_at: '2026-02-02', rrule: 'FREQ=WEEKLY;COUNT=2' }, 0, Date.parse('2027-01-01'))[1], { key: '2026-02-06', start: '2026-02-06', end: '2026-02-09' });
});

test('repeats: cleaned, described in English and Dutch, ended before an occurrence', () => {
  assert.equal(RR.clean('RRULE:FREQ=weekly;BYDAY=MO,XX;X-NAME=1;INTERVAL=1'), 'FREQ=WEEKLY;BYDAY=MO');
  assert.equal(RR.clean('FREQ=SECONDLY'), '');
  assert.equal(RR.describe('FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10', 'en'), 'Every week on Monday and Wednesday, 10 times');
  assert.equal(RR.describe('FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10', 'nl'), 'Elke week op maandag en woensdag, 10 keer');
  assert.equal(RR.describe('FREQ=MONTHLY;BYDAY=-1FR', 'nl'), 'Elke maand op de laatste vrijdag');
  assert.equal(RR.describe('FREQ=DAILY;INTERVAL=2;UNTIL=20270131', 'nl'), 'Om de 2 dagen, tot 31 januari 2027');
  assert.equal(RR.describe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'en'), 'Every weekday');
  const ev = { start_at: '2026-12-07T09:00:00Z', all_day: 0, tz: AMS };
  assert.equal(RR.untilBefore(ev, '2026-12-21T09:00:00Z').at, Date.parse('2026-12-21T08:59:59Z'));
  assert.deepEqual(RR.untilBefore({ all_day: 1 }, '2026-12-21'), { date: '2026-12-20' });
});

test('iCalendar: written with time zones, folded lines and escapes, and read back the same', () => {
  const ev = {
    uid: 'abc@hemweb', title: 'Overleg; planning, Q1', description: 'Regel 1\nRegel 2 met een héél lange tekst die over meer dan vijfenzeventig bytes gaat zodat hij gevouwen moet worden',
    location: 'Oude Delft 10, Delft', start_at: '2026-12-07T09:00:00Z', end_at: '2026-12-07T10:30:00Z', all_day: 0, tz: AMS,
    rrule: 'FREQ=WEEKLY;BYDAY=MO', exdates: ['2026-12-14T09:00:00Z'], status: 'tentative', busy: 0, seq: 2, alarms: [15],
    organizer: { name: 'Mark', email: 'mark@example.com' }, attendees: [{ name: 'Sanne, de Vries', email: 'sanne@example.com', status: 'accepted' }],
  };
  const text = ICS.calendar([{ ev, overrides: [{ ...ev, recurrence_id: '2026-12-21T09:00:00Z', start_at: '2026-12-21T13:00:00Z', end_at: '2026-12-21T14:00:00Z', title: 'Verplaatst' }] }], { name: 'Team', method: 'REQUEST' });
  assert.match(text, /^BEGIN:VCALENDAR\r\n/);
  assert.match(text, /BEGIN:VTIMEZONE\r\nTZID:Europe\/Amsterdam\r\n/);
  assert.match(text, /RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU/);
  assert.match(text, /DTSTART;TZID=Europe\/Amsterdam:20261207T100000\r\n/);
  assert.match(text, /SUMMARY:Overleg\\; planning\\, Q1\r\n/);
  assert.match(text.replace(/\r\n /g, ''), /ATTENDEE;CN="Sanne, de Vries";ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED:mailto:sanne@example.com/);
  for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
  const back = ICS.parse(text);
  assert.equal(back.name, 'Team');
  assert.equal(back.events.length, 2);
  const m = back.events[0];
  assert.deepEqual([m.uid, m.title, m.description, m.location, m.start_at, m.end_at, m.tz, m.rrule, m.status, m.busy, m.seq], [ev.uid, ev.title, ev.description, ev.location, ev.start_at, ev.end_at, AMS, ev.rrule, 'tentative', false, 2]);
  assert.deepEqual(m.exdates, ev.exdates);
  assert.deepEqual(m.alarms, [15]);
  assert.deepEqual(m.attendees, [{ email: 'sanne@example.com', name: 'Sanne, de Vries', status: 'accepted' }]);
  assert.equal(back.events[1].recurrence_id, '2026-12-21T09:00:00Z');
  assert.equal(back.events[1].title, 'Verplaatst');
});

test('iCalendar: what other apps send (Outlook time zone names, floating and all-day times, durations, no end)', () => {
  const text = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:Feestdagen', 'BEGIN:VEVENT', 'UID:1', 'SUMMARY:Outlook', 'DTSTART;TZID=W. Europe Standard Time:20260706T140000', 'DURATION:PT45M',
    'BEGIN:VALARM', 'TRIGGER:-P1D', 'ACTION:DISPLAY', 'END:VALARM', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:2', 'SUMMARY:Koningsdag', 'DTSTART;VALUE=DATE:20270427', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:3', 'SUMMARY:Thunderbird', 'DTSTART;TZID=/mozilla.org/20070129_1/Europe/Amsterdam:20261209T100000', 'DTEND;TZID=/mozilla.org/20070129_1/Europe/Amsterdam:20261209T110000', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:4', 'SUMMARY:Zwevend', 'DTSTART:20261209T100000', 'END:VEVENT',
    'BEGIN:VTODO', 'UID:5', 'SUMMARY:Taak', 'END:VTODO', 'END:VCALENDAR',
  ].join('\r\n');
  const p = ICS.parse(text, { tz: AMS });
  assert.equal(p.name, 'Feestdagen');
  assert.deepEqual(p.events.map((e) => [e.title, e.start_at, e.end_at, e.all_day, e.tz]), [
    ['Outlook', '2026-07-06T12:00:00Z', '2026-07-06T12:45:00Z', false, AMS],
    ['Koningsdag', '2027-04-27', '2027-04-28', true, AMS],
    ['Thunderbird', '2026-12-09T09:00:00Z', '2026-12-09T10:00:00Z', false, AMS],
    ['Zwevend', '2026-12-09T09:00:00Z', '2026-12-09T09:00:00Z', false, AMS],
  ]);
  assert.deepEqual(p.events[0].alarms, [1440]);
  assert.equal(ICS.minutesOf('-PT1H30M'), -90);
  assert.equal(ICS.durationOf(-540), '-PT9H');
});

test('CalDAV XML: namespaces by any prefix, entities, nothing from DTDs', () => {
  const x = parseXml('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e "boom">]><A:propfind xmlns:A="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><A:prop><A:displayname/><C:calendar-home-set/><x:color xmlns:x="http://apple.com/ns/ical/">&amp;&e;</x:color></A:prop></A:propfind>');
  assert.equal(x.ns, 'DAV:'); assert.equal(x.name, 'propfind');
  assert.deepEqual(x.children[0].children.map((c) => [c.ns, c.name]), [['DAV:', 'displayname'], ['urn:ietf:params:xml:ns:caldav', 'calendar-home-set'], ['http://apple.com/ns/ical/', 'color']]);
  assert.equal(x.children[0].children[2].text, '&&e;', 'entities of a DTD are not expanded');
});

test('subscriptions by address never reach the private network', () => {
  const { _isPrivate: priv } = require('../src/modules/calendar');
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.10', '172.20.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0']) assert.ok(priv(ip), ip);
  for (const ip of ['185.182.56.1', '8.8.8.8', '2a01:7c8::1']) assert.ok(!priv(ip), ip);
});
