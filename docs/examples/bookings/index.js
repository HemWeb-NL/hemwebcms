'use strict';
// Bookings: table reservations for a restaurant.
//   Website   the "Reservation form" block, and /book as a page of its own; a reservation is stored as "new"
//   Admin     Bookings: the reservations, confirm or cancel them (a server-rendered screen)
//   API       GET /admin/api/bookings, POST /admin/api/bookings/:id/status (for other programs, with an API key)
//   Calendar  every reservation is an event in the calendar "Reservations"; moving it there moves the reservation
//   Also      a notification for new reservations, settings on Settings, a tile on the dashboard, tests
const { check } = require('./lib/validate');

const PERM = 'bookings.manage';
const DEFAULTS = { max_people: 8, minutes: 120, thanks: 'Thank you! We will confirm your table by email.' };
const STATUSES = ['new', 'confirmed', 'cancelled'];

module.exports = {
  id: 'bookings',
  name: 'Bookings',
  version: '1.0.0',
  description: 'Table reservations for the restaurant.',
  permissions: { [PERM]: 'Manage table reservations' },

  // ---------- the database: run once, in order, after a backup ----------
  migrations: [{
    id: 'bookings_001', version: '1.16.0', description: 'The reservations table',
    up(db) {
      db.exec(`CREATE TABLE bookings (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, people INTEGER NOT NULL,
        at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new',
        created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
    },
  }],

  // ---------- a section in the admin's menu: a server-rendered screen ----------
  admin: [{ id: 'bookings', label: 'Bookings', icon: 'calendar', perm: PERM, screen: '/', order: 9 }],

  // ---------- a block for the editor ----------
  blocks: {
    'booking-form': {
      label: 'Reservation form', icon: 'calendar', description: 'Visitors book a table',
      fields: [
        { name: 'title', type: 'text', label: 'Heading' },
        { name: 'intro', type: 'textarea', label: 'Intro' },
      ],
      defaults: { title: 'Book a table', intro: 'We confirm your reservation by email.' },
      // f(field) makes a text editable on the page in the editor; h.esc escapes
      render(d, { f, h }) {
        return `<section class="sec b-booking"><div class="wrap wrap-narrow">
  <h2${f('title')}>${h.esc(d.title)}</h2>
  <p${f('intro', 'textarea')}>${h.esc(d.intro)}</p>
  ${formHtml(h.esc)}
</div></section>`;
      },
    },
  },

  // ---------- settings: a card on Settings, saved as a shared live form ----------
  settingsPanels: [{
    id: 'bookings', title: 'Reservations', icon: 'calendar', place: 'settings', perm: PERM,
    fields: [
      { name: 'max_people', type: 'number', label: 'Most people per table' },
      { name: 'minutes', type: 'number', label: 'How long a reservation lasts (minutes)' },
      { name: 'thanks', type: 'textarea', label: 'Text after booking' },
    ],
    get: () => settings(),
    save(v) {
      const next = { ...settings() };
      if (v.max_people !== undefined) next.max_people = Math.max(1, Math.min(50, Math.round(+v.max_people) || DEFAULTS.max_people));
      if (v.minutes !== undefined) next.minutes = Math.max(15, Math.min(600, Math.round(+v.minutes) || DEFAULTS.minutes));
      if (v.thanks !== undefined) next.thanks = String(v.thanks).slice(0, 500);
      ctx.db.setSetting('bookings', next);
      return next;
    },
  }],

  // ---------- a tile on the dashboard ----------
  dashboard(req) {
    if (!ctx.rbac.can(req.user, PERM)) return null;
    const n = ctx.db.get().prepare("SELECT COUNT(*) AS n FROM bookings WHERE status = 'new'").get().n;
    return { tiles: [{ label: 'New reservations', value: n, href: '#/s/bookings', alert: n > 0 }] };
  },

  // ---------- the API reference: descriptions of this module's routes ----------
  apiDocs: {
    _module: { name: { en: 'Bookings', nl: 'Reserveringen' }, en: 'Table reservations.', nl: 'Tafelreserveringen.' },
    'GET /bookings': { en: 'The reservations, the next first (`status`: new, confirmed or cancelled).', nl: 'De reserveringen, de eerstvolgende eerst (`status`: new, confirmed of cancelled).', query: ['status'] },
    'POST /bookings/:id/status': { en: 'Confirm or cancel a reservation (`status`).', nl: 'Een reservering bevestigen of annuleren (`status`).', body: ['status'] },
  },

  // ---------- the module's own tests, as a suite under Tests ----------
  tests: { name: 'Bookings: tests', description: 'The checks of a reservation', dir: __dirname, files: ['test'] },

  setup(c) {
    ctx = c;
    const { app, api, screens, rbac, render, modules, express } = c;
    const db = () => c.db.get();

    // a notification kind of our own, for whoever may manage reservations
    const notifications = modules.list().find((m) => m.id === 'notifications');
    if (notifications) notifications.TYPES.bookings = { label: 'New table reservations', perm: PERM };

    // the calendar "Reservations": every reservation is an event; moving it there moves the reservation
    const calendar = modules.isEnabled('calendar') ? modules.list().find((m) => m.id === 'calendar').linked : null;
    const toCalendar = (b) => {
      if (!calendar) return;
      if (b.status === 'cancelled') return calendar.remove('bookings', String(b.id));
      const end = new Date(new Date(b.at + ':00Z').getTime() + settings().minutes * 60000).toISOString().slice(0, 16);
      calendar.upsert({
        source: 'bookings', key: 'tables', calendar_name: 'Reservations', perm_read: PERM, perm_write: PERM,
        ref: String(b.id), title: `${b.name} (${b.people})`, start: b.at, end, tz: 'Europe/Amsterdam',
        description: b.note, url: '/admin#/s/bookings', link_label: 'Open the reservation',
        color: b.status === 'confirmed' ? '#16A34A' : '#E10600',
      });
    };
    if (calendar) {
      calendar.onChange('bookings', ({ action, ref, after }) => {
        if (action === 'delete') return db().prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(+ref);
        if (after && after.all_day) throw Object.assign(new Error('A reservation has a time, not a whole day'), { status: 400 });
        // the calendar gives UTC; we keep the local time
        const local = new Date(after.start).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).slice(0, 16).replace(' ', 'T');
        db().prepare('UPDATE bookings SET at = ? WHERE id = ?').run(local, +ref);
      });
    }

    // ----- the website: /book, and the form's answer -----
    app.get('/book', (req, res) => render.custom(req, res, {
      title: 'Book a table',
      html: `<section class="sec"><div class="wrap wrap-narrow"><h1>Book a table</h1>${formHtml(c.security.esc)}</div></section>`,
    }));
    app.post('/book', express.urlencoded({ extended: false, limit: '8kb' }), (req, res) => {
      const esc = c.security.esc;
      const gate = c.security.throttle('bookings:' + req.ip, 5, 10 * 60 * 1000);   // 5 an IP address per 10 minutes
      if (gate.blocked || req.body.website) return res.status(429).type('text').send('Too many reservations. Try again later.');
      const r = check(req.body, { maxPeople: settings().max_people });
      if (r.errors) {
        return render.custom(req, res, { title: 'Book a table', status: 400, html: `<section class="sec"><div class="wrap wrap-narrow">
          <h1>Book a table</h1><ul class="form-errors">${Object.values(r.errors).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>${formHtml(esc, req.body)}</div></section>` });
      }
      gate.hit();
      const v = r.value;
      const id = db().prepare('INSERT INTO bookings (name, email, people, at, note) VALUES (?,?,?,?,?)').run(v.name, v.email, v.people, v.at, v.note).lastInsertRowid;
      toCalendar({ id, ...v, status: 'new' });
      if (notifications) notifications.send({ type: 'bookings', title: 'New reservation: {} for {}', args: [v.name, String(v.people)], body: v.at.replace('T', ' '), link: '#/s/bookings' });
      render.custom(req, res, { title: 'Thank you', html: `<section class="sec"><div class="wrap wrap-narrow"><h1>Thank you, ${esc(v.name)}</h1><p>${esc(settings().thanks)}</p></div></section>` });
    });

    // ----- the admin screen: #/s/bookings -----
    screens.use((req, res, next) => (rbac.can(req.user, PERM) ? next() : res.screen('<div class="card"><p>No access</p></div>', { status: 403 })));
    screens.get('/', (req, res) => {
      const esc = c.security.esc;
      const rows = db().prepare("SELECT * FROM bookings WHERE status <> 'cancelled' AND at >= date('now', '-1 day') ORDER BY at").all();
      res.screen(`<div class="card"><h2>Reservations</h2>${rows.length ? `<table class="table"><thead><tr><th>When</th><th>Name</th><th>People</th><th>Status</th><th></th></tr></thead><tbody>
        ${rows.map((b) => `<tr><td>${esc(b.at.replace('T', ' '))}</td><td translate="no">${esc(b.name)}<br><small class="muted">${esc(b.email)}</small></td><td>${b.people}</td><td><span class="chip">${esc(b.status)}</span></td>
          <td><form method="post" action="/admin/screen/bookings/${b.id}/status">${b.status === 'new' ? '<button class="btn btn-sm" name="status" value="confirmed">Confirm</button>' : ''}
          <button class="btn btn-sm btn-ghost" name="status" value="cancelled">Cancel</button></form></td></tr>`).join('')}</tbody></table>` : '<p class="muted">No reservations coming up.</p>'}</div>`, { title: 'Bookings' });
    });
    screens.post('/:id/status', express.urlencoded({ extended: false }), (req, res) => {
      setStatus(+req.params.id, req.body.status);
      res.redirect('/admin/screen/bookings/');
    });

    // ----- the API: /admin/api/bookings (a signed-in user, or a program with an API key) -----
    api.get('/bookings', rbac.requirePerm(PERM), (req, res) => {
      const status = STATUSES.includes(req.query.status) ? req.query.status : null;
      res.json({ bookings: db().prepare(`SELECT * FROM bookings ${status ? 'WHERE status = ?' : ''} ORDER BY at`).all(...(status ? [status] : [])) });
    });
    api.post('/bookings/:id/status', rbac.requirePerm(PERM), (req, res) => {
      const b = setStatus(+req.params.id, req.body && req.body.status);
      if (!b) return res.status(400).json({ error: 'Unknown reservation, or status is not confirmed or cancelled' });
      res.json({ booking: b });
    });

    function setStatus(id, status) {
      if (!['confirmed', 'cancelled'].includes(status)) return null;
      const r = db().prepare('UPDATE bookings SET status = ? WHERE id = ?').run(status, id);
      if (!r.changes) return null;
      const b = db().prepare('SELECT * FROM bookings WHERE id = ?').get(id);
      toCalendar(b);
      return b;
    }
  },
};

let ctx = null;   // the CMS's context, from setup
const settings = () => ({ ...DEFAULTS, ...((ctx && ctx.db.getSetting('bookings', {})) || {}) });

// the form, shared by the block and /book (escaped values when the form comes back with errors)
function formHtml(esc, v = {}) {
  return `<form class="b-booking__form" method="post" action="/book">
  <label>Name <input name="name" required maxlength="100" value="${esc(v.name || '')}"></label>
  <label>Email <input name="email" type="email" required value="${esc(v.email || '')}"></label>
  <label>People <input name="people" type="number" min="1" max="${settings().max_people}" required value="${esc(v.people || '2')}"></label>
  <label>Date and time <input name="at" type="datetime-local" required value="${esc(v.at || '')}"></label>
  <label>Note <textarea name="note" maxlength="500">${esc(v.note || '')}</textarea></label>
  <input name="website" tabindex="-1" autocomplete="off" hidden>
  <button class="btn btn-red" type="submit">Book</button>
</form>`;
}
