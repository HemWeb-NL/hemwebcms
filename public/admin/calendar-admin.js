// HemWeb XMS: the calendar. Month, week, day and agenda views of everyone's calendars, the opening hours behind the
// agenda, events with repeats, guests and reminders (drag to plan, move and resize), sharing, and sync with calendar
// apps (subscription addresses, CalDAV app passwords, .ics import and export).
(function () {
  'use strict';
  var App = window.App, V = App.views, $ = App.$, $$ = App.$$, esc = App.esc, I = App.icon;
  var T = function () { return App.t.apply(null, arguments); };
  var HOUR = 48;            // pixels per hour in the week and day views
  var SNAP = 15;            // minutes
  var store = function (k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };
  var lang = function () { return (window.HemwebLang && window.HemwebLang.get()) === 'nl' ? 'nl-NL' : 'en-GB'; };
  var no = function (s) { return '<span translate="no">' + esc(s) + '</span>'; };   // user content is never translated

  // ------------------------------------------------------------------ dates in the calendar's time zone
  var fmts = {};
  function parts(ms, tz) {
    var f = fmts[tz] || (fmts[tz] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
    var p = {}; f.formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
    var date = p.year + '-' + p.month + '-' + p.day;
    return { date: date, min: (+p.hour % 24) * 60 + +p.minute, time: pad(+p.hour % 24) + ':' + p.minute };
  }
  function offset(ms, tz) { var p = parts(ms, tz), a = p.date.split('-'); return Math.round((Date.UTC(+a[0], a[1] - 1, +a[2], Math.floor(p.min / 60), p.min % 60) - Math.floor(ms / 60000) * 60000) / 60000); }
  function fromLocal(date, min, tz) {
    var a = date.split('-'), guess = Date.UTC(+a[0], a[1] - 1, +a[2], Math.floor(min / 60), min % 60);
    var o1 = offset(guess, tz), t = guess - o1 * 60000, o2 = offset(t, tz);
    if (o2 !== o1) { var t2 = guess - o2 * 60000; t = offset(t2, tz) === o2 ? t2 : Math.max(t, t2); }
    return t;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function addDays(iso, n) { var d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function dow(iso) { return (new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7; }   // 0 = Monday
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5); }
  function isoUtc(ms) { return new Date(Math.round(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z'); }
  var isDate = function (s) { return /^\d{4}-\d{2}-\d{2}$/.test(s); };
  function dayName(iso, style) { return new Intl.DateTimeFormat(lang(), { weekday: style || 'short', timeZone: 'UTC' }).format(new Date(iso + 'T12:00:00Z')); }
  function dayLabel(iso, opts) { return new Intl.DateTimeFormat(lang(), Object.assign({ timeZone: 'UTC' }, opts)).format(new Date(iso + 'T12:00:00Z')); }
  function toMin(t) { return +t.slice(0, 2) * 60 + +t.slice(3, 5); }
  function hhmm(min) { min = ((min % 1440) + 1440) % 1440; return pad(Math.floor(min / 60)) + ':' + pad(min % 60); }

  // ------------------------------------------------------------------ state
  var S = null;   // { boot, tz, view, date, events, hours, showHours, root }
  var startOfWeek = function (iso) { var ws = S.boot.settings.week_start; return addDays(iso, -((dow(iso) - (ws === 0 ? 6 : 0) + 7) % 7)); };
  function today() { return parts(Date.now(), S.tz).date; }
  function range() {
    var d = S.date;
    if (S.view === 'month') { var first = d.slice(0, 8) + '01', s = startOfWeek(first); return { from: s, to: addDays(s, 42) }; }
    if (S.view === 'week') { var w = startOfWeek(d); return { from: w, to: addDays(w, 7) }; }
    if (S.view === 'day') return { from: d, to: addDays(d, 1) };
    return { from: d, to: addDays(d, 42) };
  }
  // the local date and minutes of an occurrence (all-day events are dates already)
  function local(o) {
    if (o.all_day) return { sd: o.start, ed: addDays(o.end, -1), sm: 0, em: 1440 };
    var s = parts(Date.parse(o.start), S.tz), e = parts(Date.parse(o.end), S.tz);
    var ed = e.date, em = e.min;
    if (em === 0 && ed > s.date) { ed = addDays(ed, -1); em = 1440; }
    return { sd: s.date, ed: ed, sm: s.min, em: em };
  }
  var calOf = function (id) { for (var i = 0; i < S.boot.calendars.length; i++) if (S.boot.calendars[i].id === id) return S.boot.calendars[i]; return null; };
  var personOf = function (id) { for (var i = 0; i < S.boot.people.length; i++) if (S.boot.people[i].id === id) return S.boot.people[i]; return null; };

  // ------------------------------------------------------------------ loading
  var loadSeq = 0;
  function load() {
    var r = range(), seq = ++loadSeq;
    var from = isoUtc(fromLocal(r.from, 0, S.tz)), to = isoUtc(fromLocal(r.to, 0, S.tz));
    var hours = S.showHours && S.boot.hours ? App.api('GET', '/calendar/hours?from=' + r.from + '&to=' + addDays(r.to, -1)).catch(function () { return null; }) : Promise.resolve(null);
    return Promise.all([App.api('GET', '/calendar/events?from=' + from + '&to=' + to), hours]).then(function (res) {
      if (seq !== loadSeq) return;
      S.events = res[0].events; S.hours = res[1];
      draw();
    }).catch(App.fail);
  }
  var reloadTimer = null;
  function reloadSoon() { clearTimeout(reloadTimer); reloadTimer = setTimeout(function () { App.api('GET', '/calendar/boot').then(function (b) { if (!S.root.isConnected) return; S.boot = b; titleBar(); drawSide(); load(); }).catch(function () {}); }, 300); }
  function hoursOn(date) { if (!S.hours || !S.hours.days) return null; for (var i = 0; i < S.hours.days.length; i++) if (S.hours.days[i].date === date) return S.hours.days[i]; return null; }

  // ------------------------------------------------------------------ the screen
  V.calendar = { title: 'Calendar', render: function (c) {
    var q = arguments[arguments.length - 1] || {};
    if (typeof q !== 'object') q = {};
    App.setTitle('Calendar', '<button class="btn" id="cal-sync">' + I('refresh') + T('Sync with apps') + '</button><button class="btn btn-red" id="cal-new">' + I('plus') + T('New event') + '</button>');
    return App.api('GET', '/calendar/boot').then(function (boot) {
      S = { boot: boot, tz: boot.settings.tz, view: q.view || store('hw-cal-view') || 'week', date: isDate(q.date || '') ? q.date : null, events: [], hours: null, showHours: store('hw-cal-hours') !== '0', root: c };
      if (['month', 'week', 'day', 'agenda'].indexOf(S.view) < 0) S.view = 'week';
      if (!S.date) S.date = today();
      if (window.matchMedia && window.matchMedia('(max-width: 700px)').matches && !q.view && S.view === 'week') S.view = 'day';
      c.innerHTML = '<div class="cal">' +
        '<aside class="cal-side" id="cal-side"><div class="cal-mini" id="cal-mini"></div>' +
        '<label class="switch cal-hours-sw"' + (boot.hours ? '' : ' hidden') + '><input type="checkbox" id="cal-hours"' + (S.showHours ? ' checked' : '') + '> <span>' + T('Opening hours') + '</span></label>' +
        '<div id="cal-lists"></div>' +
        '<div class="cal-side-acts"><button class="btn btn-sm btn-ghost" data-act="add-cal">' + I('plus') + T('Calendar') + '</button><button class="btn btn-sm btn-ghost" data-act="subscribe">' + I('link') + T('Subscribe by address') + '</button>' +
        (boot.manage ? '<button class="btn btn-sm btn-ghost" data-act="settings">' + I('cog') + T('Calendar settings') + '</button>' : '') + '</div></aside>' +
        '<section class="cal-main"><div class="cal-bar">' +
        '<button class="btn btn-sm cal-side-toggle" data-act="side" aria-label="' + esc(T('Calendars')) + '">' + I('menu') + '</button>' +
        '<button class="btn btn-sm" data-act="today">' + T('Today') + '</button>' +
        '<button class="icon-btn" data-act="prev" aria-label="' + esc(T('Previous')) + '">' + I('back') + '</button><button class="icon-btn cal-next" data-act="next" aria-label="' + esc(T('Next')) + '">' + I('back') + '</button>' +
        '<h2 class="cal-title" id="cal-title"></h2>' +
        '<div class="cal-search"><input type="search" id="cal-q" placeholder="' + esc(T('Search events')) + '" autocomplete="off"><div class="cal-results" id="cal-results" hidden></div></div>' +
        '<div class="seg" role="tablist">' + ['month', 'week', 'day', 'agenda'].map(function (v) { return '<button data-view="' + v + '" role="tab">' + T({ month: 'Month', week: 'Week', day: 'Day', agenda: 'Agenda' }[v]) + '</button>'; }).join('') + '</div>' +
        '</div><div class="cal-body" id="cal-body"></div></section></div>';
      bind(c);
      titleBar();
      drawSide();
      var live = function () { reloadSoon(); };
      if (App.socket) { App.socket.on('calendar:changed', live); App.onLeave(function () { App.socket.off('calendar:changed', live); }); }
      App.onLeave(function () { document.removeEventListener('keydown', keys); });
      document.addEventListener('keydown', keys);
      return load().then(function () {
        if (q.event) openEvent(+q.event);
        else if (q['new']) newAt({});
      });
    });
  } };

  function keys(e) {
    if (!S || e.target.closest('input, textarea, select, [contenteditable]') || document.querySelector('.overlay') || e.ctrlKey || e.metaKey || e.altKey) return;
    var k = e.key.toLowerCase();
    if (k === 't') go('today'); else if (k === 'j' || k === 'arrowright') go('next'); else if (k === 'k' || k === 'arrowleft') go('prev');
    else if (k === 'm') setView('month'); else if (k === 'w') setView('week'); else if (k === 'd') setView('day'); else if (k === 'a') setView('agenda');
    else if (k === 'n' || k === 'c') newAt({});
    else return;
    e.preventDefault();
  }
  function setView(v) { S.view = v; store('hw-cal-view', v); load(); }
  function go(what) {
    var n = what === 'prev' ? -1 : 1;
    if (what === 'today') S.date = today();
    else if (S.view === 'month') { var a = S.date.split('-').map(Number), m = a[1] - 1 + n, y = a[0] + Math.floor(m / 12); m = ((m % 12) + 12) % 12; S.date = y + '-' + pad(m + 1) + '-01'; }
    else S.date = addDays(S.date, n * (S.view === 'week' ? 7 : S.view === 'day' ? 1 : 28));
    load();
  }

  function bind(c) {
    c.addEventListener('click', function (e) {
      var a = e.target.closest('[data-act]');
      if (a) {
        var act = a.getAttribute('data-act');
        if (act === 'today' || act === 'prev' || act === 'next') go(act);
        else if (act === 'side') $('#cal-side').classList.toggle('open');
        else if (act === 'add-cal') addCalendar();
        else if (act === 'subscribe') subscribe();
        else if (act === 'settings') settingsDialog();
        else if (act === 'cal-menu') calendarDialog(+a.getAttribute('data-id'));
        return;
      }
      var v = e.target.closest('[data-view]'); if (v) return setView(v.getAttribute('data-view'));
      var day = e.target.closest('[data-goto]'); if (day) { S.date = day.getAttribute('data-goto'); if (day.hasAttribute('data-to-day')) S.view = 'day'; store('hw-cal-view', S.view); return load(); }
      var mini = e.target.closest('[data-mini]'); if (mini) { var dir = +mini.getAttribute('data-mini'); S.miniMonth = shiftMonth(S.miniMonth || S.date.slice(0, 7), dir); drawMini(); return; }
    });
    c.addEventListener('change', function (e) {
      if (e.target.id === 'cal-hours') { S.showHours = e.target.checked; store('hw-cal-hours', S.showHours ? '1' : '0'); load(); return; }
      var vis = e.target.closest('[data-vis]');
      if (vis) {
        var id = +vis.getAttribute('data-vis'), cal = calOf(id);
        cal.hidden = !vis.checked;
        App.api('PUT', '/calendar/calendars/' + id, { hidden: cal.hidden }).then(load).catch(App.fail);
      }
    });
    // search
    var q = $('#cal-q'), box = $('#cal-results'), timer = null;
    q.addEventListener('input', function () {
      clearTimeout(timer);
      if (q.value.trim().length < 2) { box.hidden = true; return; }
      timer = setTimeout(function () {
        App.api('GET', '/calendar/search?q=' + encodeURIComponent(q.value.trim())).then(function (r) {
          box.hidden = false;
          box.innerHTML = r.events.length ? r.events.map(function (e) {
            var cal = calOf(e.calendar_id);
            return '<button class="cal-res" data-res="' + e.id + '" data-date="' + esc(e.all_day ? e.start : parts(Date.parse(e.start), S.tz).date) + '"><i style="background:' + esc(cal ? cal.color : '#999') + '"></i><span><b>' + no(e.title) + '</b><small>' + esc(whenShort(e)) + (e.location ? ' · ' : '') + no(e.location) + '</small></span></button>';
          }).join('') : '<p class="muted small">' + T('Nothing found') + '</p>';
        }).catch(function () {});
      }, 250);
    });
    q.addEventListener('keydown', function (e) { if (e.key === 'Escape') { q.value = ''; box.hidden = true; } });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-res]'); if (!b) return;
      box.hidden = true; S.date = b.getAttribute('data-date'); if (S.view === 'agenda') S.view = 'day';
      load().then(function () { openEvent(+b.getAttribute('data-res')); });
    });
    document.addEventListener('click', function (e) { if (!e.target.closest('.cal-search')) box.hidden = true; });
  }
  function shiftMonth(ym, n) { var a = ym.split('-').map(Number), m = a[1] - 1 + n, y = a[0] + Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + '-' + pad(m + 1); }
  function whenShort(e) {
    if (e.all_day) return dayLabel(e.start, { day: 'numeric', month: 'short', year: 'numeric' });
    var p = parts(Date.parse(e.start), S.tz);
    return dayLabel(p.date, { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + p.time;
  }

  // ------------------------------------------------------------------ the top bar: the modules' pages, sync, new
  function titleBar() {
    var acts = [], seen = {};
    S.boot.calendars.forEach(function (c) { (c.actions || []).forEach(function (a) { if (!seen[a.url]) { seen[a.url] = 1; acts.push({ a: a, cal: c }); } }); });
    App.setTitle('Calendar', acts.map(function (x, i) { return '<button class="btn" data-tool="' + i + '">' + (x.a.icon ? I(x.a.icon) : '') + no(x.a.label) + '</button>'; }).join('') +
      '<button class="btn" id="cal-sync">' + I('refresh') + T('Sync with apps') + '</button><button class="btn btn-red" id="cal-new">' + I('plus') + T(planners().length ? 'New' : 'New event') + '</button>');
    $('#cal-new').addEventListener('click', function () { newAt({}); });
    $('#cal-sync').addEventListener('click', syncDialog);
    $$('[data-tool]').forEach(function (b) { var x = acts[+b.getAttribute('data-tool')]; b.addEventListener('click', function () { panel(x.a.url, { title: x.a.label, cal: x.cal }); }); });
  }

  // ------------------------------------------------------------------ something new: an event, or what a module plans
  // what the site's modules plan from the calendar (linked calendars with plan, for who may write in them)
  function planners() { var out = []; S.boot.calendars.forEach(function (c) { (c.plan || []).forEach(function (p) { out.push({ cal: c, p: p }); }); }); return out; }
  // the time someone picked, in the calendar's time zone: { date, start, end, all_day }
  function slotOf(base) {
    if (!base.start) return { date: '', start: '', end: '', all_day: 0, none: true };   // New: the module's form asks the day
    if (base.all_day) return { date: base.start, start: '', end: '', all_day: 1 };
    var s = parts(Date.parse(base.start), S.tz), e = parts(Date.parse(base.end), S.tz);
    if (base.dayOnly) return { date: s.date, start: '', end: '', all_day: 0 };
    return { date: s.date, start: s.time, end: e.date === s.date ? e.time : '23:59', all_day: 0 };
  }
  function fill(url, slot) { return url.replace(/\{(date|start|end|all_day)\}/g, function (m, k) { return encodeURIComponent(String(slot[k])); }); }
  function newAt(base) {
    base = base || {};
    var list = planners();
    var plain = function () { var b = Object.assign({}, base); delete b.dayOnly; return editEvent(null, b); };
    if (!list.length) return plain();
    var slot = slotOf(base);
    var when = slot.none ? '' : dayLabel(slot.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + (slot.start ? ', ' + slot.start + ' – ' + slot.end : '');
    when = when.charAt(0).toUpperCase() + when.slice(1);
    var html = (when ? '<p class="cal-plan-when">' + I('calendar') + ' ' + esc(when) + '</p>' : '') + '<div class="cal-plan">' +
      list.map(function (x, i) { return '<button type="button" class="cal-plan-opt" data-plan="' + i + '" style="--c:' + esc(x.p.color || x.cal.color) + '"><i></i><span><b translate="no">' + esc(x.p.label) + '</b><small translate="no">' + esc(x.cal.name) + '</small></span>' + I('back') + '</button>'; }).join('') +
      '<button type="button" class="cal-plan-opt plain" data-plan="-1"><i>' + I('plus') + '</i><span><b>' + T('An event') + '</b><small>' + T('In one of your calendars, with guests and reminders') + '</small></span>' + I('back') + '</button></div>';
    var m = App.modal(T('What do you want to plan?'), html);
    m.el.querySelector('.modal').classList.add('cal-plan-modal');
    m.el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-plan]'); if (!b) return;
      var i = +b.getAttribute('data-plan'); m.close();
      if (i < 0) return plain();
      panel(fill(list[i].p.url, slot), { title: list[i].p.label, cal: list[i].cal, slot: slot });
    });
  }
  // a page of a module in a panel over the calendar; it says when something changed (postMessage 'hemweb:panel')
  function panel(path, opts) {
    opts = opts || {};
    var changed = false, goto = null, root = S.root;
    var m = App.modal(opts.title || '', '<iframe class="cal-panel-frame" data-hemweb-panel title="' + esc(opts.title || '') + '" src="' + esc(path) + '"></iframe>', { wide: true, onClose: function () {
      window.removeEventListener('message', onMsg);
      if (!root.isConnected) return;
      if (goto) { S.date = goto.date; if (goto.view) { S.view = goto.view; store('hw-cal-view', S.view); } }
      // what was planned in a calendar that was switched off: switched on, so it can be seen
      var c = opts.cal && calOf(opts.cal.id);
      if (changed && c && c.hidden) { c.hidden = false; App.api('PUT', '/calendar/calendars/' + c.id, { hidden: false }).then(function () { drawSide(); load(); }).catch(function () {}); }
      if (changed || goto) load();
    } });
    var box = m.el.querySelector('.modal'), head = m.el.querySelector('.modal-head'), frame = m.el.querySelector('iframe');
    box.classList.add('cal-panel');
    head.querySelector('h2').setAttribute('translate', 'no');
    var full = document.createElement('a');
    full.className = 'icon-btn'; full.href = '/admin#/f' + path; full.title = T('Open in full screen'); full.setAttribute('aria-label', full.title); full.innerHTML = I('external');
    full.addEventListener('click', function () { m.close(); });
    head.insertBefore(full, head.querySelector('[data-close]'));
    function onMsg(e) {
      if (e.origin !== location.origin || e.source !== frame.contentWindow || !e.data) return;
      if (e.data.type === 'hemweb:frame') {
        if (e.data.title) head.querySelector('h2').textContent = String(e.data.title).replace(/\s*\|.*$/, '');
        if (/^\/(?!\/)/.test(e.data.path || '')) full.href = '/admin#/f' + e.data.path;
        return;
      }
      if (e.data.type !== 'hemweb:panel') return;
      if (e.data.changed || e.data.close) changed = true;
      if (e.data.toast) App.toast(String(e.data.toast).slice(0, 200));
      if (/^\d{4}-\d{2}-\d{2}$/.test(e.data.goto || '')) goto = { date: e.data.goto, view: ['month', 'week', 'day', 'agenda'].indexOf(e.data.view) >= 0 ? e.data.view : null };
      if (e.data.close) m.close(); else if (e.data.changed) load();
    }
    window.addEventListener('message', onMsg);
    App.onLeave(function () { if (m.el.isConnected) m.close(); });
    return m;
  }

  // ------------------------------------------------------------------ side bar
  function drawSide() {
    drawMini();
    var groups = [['mine', 'My calendars'], ['team', 'Team calendars'], ['linked', 'From the site'], ['subscription', 'Subscriptions'], ['shared', 'Shared with me']];
    var by = {};
    S.boot.calendars.forEach(function (c) {
      var g = c.kind === 'personal' ? (c.mine ? 'mine' : 'shared') : c.kind === 'subscription' && c.owner_id && !c.mine ? 'shared' : c.kind;
      (by[g] = by[g] || []).push(c);
    });
    $('#cal-lists').innerHTML = groups.filter(function (g) { return by[g[0]]; }).map(function (g) {
      return '<div class="cal-group"><h4>' + T(g[1]) + '</h4>' + by[g[0]].map(function (c) {
        return '<div class="cal-item"><label class="cal-check" style="--c:' + esc(c.color) + '"><input type="checkbox" data-vis="' + c.id + '"' + (c.hidden ? '' : ' checked') + '><span translate="no">' + esc(c.name) + '</span>' +
          (c.refresh_error ? ' <span class="chip red" title="' + esc(c.refresh_error) + '">!</span>' : '') + '</label>' +
          '<button class="icon-btn" data-act="cal-menu" data-id="' + c.id + '" aria-label="' + esc(T('Calendar settings')) + '">' + I('sliders') + '</button></div>';
      }).join('') + '</div>';
    }).join('');
  }
  function drawMini() {
    var ym = S.miniMonth || S.date.slice(0, 7), first = ym + '-01', s = startOfWeek(first), td = today();
    var r = range();
    var h = '<div class="cal-mini-head"><button class="icon-btn" data-mini="-1" aria-label="' + esc(T('Previous')) + '">' + I('back') + '</button><b>' + esc(dayLabel(first, { month: 'long', year: 'numeric' })) + '</b><button class="icon-btn cal-next" data-mini="1" aria-label="' + esc(T('Next')) + '">' + I('back') + '</button></div><div class="cal-mini-grid">';
    for (var i = 0; i < 7; i++) h += '<span class="dn">' + esc(dayName(addDays(s, i), 'narrow')) + '</span>';
    for (var j = 0; j < 42; j++) {
      var dt = addDays(s, j);
      h += '<button data-goto="' + dt + '" class="' + [dt.slice(0, 7) !== ym ? 'out' : '', dt === td ? 'now' : '', dt >= r.from && dt < r.to && (S.view === 'week' || S.view === 'day') ? 'in' : '', dt === S.date ? 'sel' : ''].join(' ') + '">' + +dt.slice(8) + '</button>';
    }
    $('#cal-mini').innerHTML = h + '</div>';
  }

  // ------------------------------------------------------------------ drawing
  function draw() {
    var r = range();
    $$('[data-view]', S.root).forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-view') === S.view); b.setAttribute('aria-selected', b.getAttribute('data-view') === S.view); });
    var title;
    if (S.view === 'month') title = dayLabel(S.date.slice(0, 8) + '01', { month: 'long', year: 'numeric' });
    else if (S.view === 'day') title = dayLabel(S.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    else { var last = addDays(r.to, -1); title = r.from.slice(0, 7) === last.slice(0, 7) ? dayLabel(r.from, { day: 'numeric' }) + ' – ' + dayLabel(last, { day: 'numeric', month: 'long', year: 'numeric' }) : dayLabel(r.from, { day: 'numeric', month: 'short' }) + ' – ' + dayLabel(last, { day: 'numeric', month: 'short', year: 'numeric' }); }
    $('#cal-title').textContent = title;
    S.miniMonth = null; drawMini();
    var body = $('#cal-body');
    if (S.view === 'month') drawMonth(body, r);
    else if (S.view === 'agenda') drawAgenda(body, r);
    else drawWeek(body, r, S.view === 'day' ? 1 : 7);
  }
  function chipStyle(o) { return '--c:' + esc(o.color || '#888'); }
  function evClasses(o) { return ['cal-ev', o.all_day ? 'allday' : '', o.status === 'cancelled' ? 'cancelled' : '', o.status === 'tentative' || o.my_status === 'needs-action' || o.my_status === 'tentative' ? 'tentative' : '', o.my_status === 'declined' ? 'declined' : '', o.editable ? 'can-move' : '', o.busy ? '' : 'free'].join(' '); }
  var evKey = function (o) { return o.id + '|' + o.occ; };
  function evAttrs(o) { return ' data-ev="' + o.id + '" data-occ="' + esc(o.occ) + '"' + (o.child ? ' data-child="' + o.child + '"' : '') + ' style="' + chipStyle(o) + '"'; }
  function icons(o) { return (o.recurring ? '<i class="ci" title="' + esc(T('Repeats')) + '">↻</i>' : '') + (o.guests ? '<i class="ci" title="' + esc(T('Guests')) + '">' + I('users') + '</i>' : '') + (o.linked ? '<i class="ci" title="' + esc(T('From the site')) + '">' + I('link') + '</i>' : ''); }

  // ---- month
  function drawMonth(body, r) {
    var td = today(), month = S.date.slice(0, 7);
    var h = '<div class="cal-month"><div class="cm-head">';
    for (var i = 0; i < 7; i++) h += '<span>' + esc(dayName(addDays(r.from, i))) + '</span>';
    h += '</div><div class="cm-grid">';
    var byDay = {};
    S.events.forEach(function (o) {
      var l = local(o);
      for (var dt = l.sd < r.from ? r.from : l.sd; dt <= l.ed && dt < r.to; dt = addDays(dt, 1)) (byDay[dt] = byDay[dt] || []).push(o);
    });
    for (var j = 0; j < 42; j++) {
      var dt = addDays(r.from, j), list = (byDay[dt] || []).slice().sort(function (a, b) { return (b.all_day - a.all_day) || (a.start < b.start ? -1 : 1); });
      var hrs = S.showHours ? hoursOn(dt) : null;
      h += '<div class="cm-day' + (dt.slice(0, 7) !== month ? ' out' : '') + (dt === td ? ' now' : '') + (hrs && hrs.closed ? ' closed' : '') + '" data-day="' + dt + '">' +
        '<div class="cm-top"><button class="cm-n" data-goto="' + dt + '" data-to-day>' + +dt.slice(8) + '</button>' + (hrs ? '<span class="cm-hours" title="' + esc(T('Opening hours')) + (hrs.note ? ': ' + esc(hrs.note) : '') + '">' + (hrs.closed ? T('Closed') : hrs.ranges.map(function (x) { return x[0] + '–' + x[1]; }).join(', ')) + '</span>' : '') + '</div>';
      var max = 3;
      list.slice(0, list.length > max + 1 ? max : max + 1).forEach(function (o) {
        var l = local(o);
        h += '<button class="' + evClasses(o) + ' cm-ev"' + evAttrs(o) + '>' + (o.all_day || l.sd !== dt ? '' : '<b>' + hhmm(l.sm) + '</b> ') + no(o.title) + '</button>';
      });
      if (list.length > max + 1) h += '<button class="cm-more" data-goto="' + dt + '" data-to-day>' + esc(T('{} more', list.length - max)) + '</button>';
      h += '</div>';
    }
    body.innerHTML = h + '</div></div>';
    bindDrag(body);
  }

  // ---- week and day
  function drawWeek(body, r, n) {
    var td = today(), st = S.boot.settings;
    var days = []; for (var i = 0; i < n; i++) days.push(addDays(r.from, i));
    var allday = {}, timed = {};
    days.forEach(function (d) { allday[d] = []; timed[d] = []; });
    S.events.forEach(function (o) {
      var l = local(o);
      if (o.all_day || (l.ed > l.sd && l.sm === 0 && l.em === 1440)) { days.forEach(function (d) { if (d >= l.sd && d <= l.ed) allday[d].push(o); }); return; }
      days.forEach(function (d) {
        if (d < l.sd || d > l.ed) return;
        timed[d].push({ o: o, s: d === l.sd ? l.sm : 0, e: d === l.ed ? l.em : 1440, first: d === l.sd });
      });
    });
    var h = '<div class="cal-week" style="--days:' + n + '"><div class="cw-head"><span class="cw-tz" title="' + esc(T('Time zone')) + '">' + esc(S.tz.split('/').pop().replace(/_/g, ' ')) + '</span>';
    days.forEach(function (d) {
      var hrs = S.showHours ? hoursOn(d) : null;
      h += '<button class="cw-day' + (d === td ? ' now' : '') + '" data-goto="' + d + '" data-to-day><span>' + esc(dayName(d)) + '</span><b>' + +d.slice(8) + '</b>' + (hrs ? '<small class="cw-hours' + (hrs.closed ? ' closed' : '') + '">' + (hrs.closed ? T('Closed') : hrs.ranges.map(function (x) { return x[0] + '–' + x[1]; }).join(', ')) + (hrs.note ? ' · ' + no(hrs.note) : '') + '</small>' : '') + '</button>';
    });
    h += '</div><div class="cw-allday"><span class="cw-label">' + T('All day') + '</span>';
    days.forEach(function (d) {
      h += '<div class="cw-ad" data-day="' + d + '">' + allday[d].map(function (o) { return '<button class="' + evClasses(o) + '"' + evAttrs(o) + '>' + no(o.title) + '</button>'; }).join('') + '</div>';
    });
    h += '</div><div class="cw-scroll" id="cw-scroll"><div class="cw-grid" style="height:' + 24 * HOUR + 'px"><div class="cw-gutter">';
    for (var hr = 1; hr < 24; hr++) h += '<span style="top:' + hr * HOUR + 'px">' + pad(hr) + ':00</span>';
    h += '</div>';
    days.forEach(function (d) {
      h += '<div class="cw-col' + (d === td ? ' now' : '') + '" data-day="' + d + '">';
      var hrs = S.showHours ? hoursOn(d) : null;
      if (hrs) {
        // closed time shaded, open time light; ranges past midnight continue on the next day
        h += '<div class="cw-closed" style="top:0;height:100%"></div>';
        hrs.ranges.forEach(function (x) { var a = toMin(x[0]), b = toMin(x[1]); if (b <= a) b = 1440; h += '<div class="cw-open" style="top:' + a / 60 * HOUR + 'px;height:' + (b - a) / 60 * HOUR + 'px" title="' + esc(T('Open')) + ' ' + x[0] + '–' + x[1] + '"></div>'; });
        var prev = hoursOn(addDays(d, -1));
        if (prev) prev.ranges.forEach(function (x) { var a = toMin(x[0]), b = toMin(x[1]); if (b < a && b > 0) h += '<div class="cw-open" style="top:0;height:' + b / 60 * HOUR + 'px"></div>'; });
      }
      layout(timed[d]).forEach(function (x) {
        var o = x.o, top = x.s / 60 * HOUR, ht = Math.max(18, (x.e - x.s) / 60 * HOUR - 2);
        h += '<button class="' + evClasses(o) + ' cw-ev' + (ht < 40 ? ' short' : '') + '"' + evAttrs(o).replace('style="', 'style="top:' + top + 'px;height:' + ht + 'px;left:calc(' + (x.lane / x.lanes * 100) + '% + 2px);width:calc(' + (100 / x.lanes) + '% - 4px);') + '>' +
          (ht < 40 ? '<span class="n">' + no(o.title) + '</span><span class="t">' + hhmm(x.s) + '</span>' : '<span class="t">' + hhmm(x.s) + ' – ' + hhmm(x.e) + icons(o) + '</span><span class="n">' + no(o.title) + '</span>') + (o.location && ht >= 56 ? '<span class="l">' + no(o.location) + '</span>' : '') +
          (o.editable && x.first ? '<span class="cw-resize" data-resize></span>' : '') + '</button>';
      });
      if (d === td) { var nm = parts(Date.now(), S.tz).min; h += '<div class="cw-nowline" style="top:' + nm / 60 * HOUR + 'px"></div>'; }
      h += '</div>';
    });
    body.innerHTML = h + '</div></div></div>';
    var sc = $('#cw-scroll');
    var first = Math.min.apply(null, [st.day_start * 60].concat(days.reduce(function (a, d) { return a.concat(timed[d].map(function (x) { return x.s; })); }, [])));
    sc.scrollTop = Math.max(0, (Math.max(0, first - 30)) / 60 * HOUR);
    bindDrag(body);
  }
  // side by side when events overlap
  function layout(items) {
    items.sort(function (a, b) { return a.s - b.s || b.e - a.e; });
    var out = [], cluster = [], end = -1;
    var flush = function () {
      var lanes = [];
      cluster.forEach(function (x) { for (var i = 0; i <= lanes.length; i++) if (!lanes[i] || lanes[i] <= x.s) { lanes[i] = Math.max(x.e, x.s + 20); x.lane = i; break; } });
      cluster.forEach(function (x) { x.lanes = lanes.length; out.push(x); });
      cluster = [];
    };
    items.forEach(function (x) { if (x.s >= end) { flush(); end = -1; } cluster.push(x); end = Math.max(end, x.e, x.s + 20); });
    flush();
    return out;
  }

  // ---- agenda
  function drawAgenda(body, r) {
    var byDay = {}, td = today();
    S.events.forEach(function (o) { var l = local(o); for (var dt = l.sd < r.from ? r.from : l.sd; dt <= l.ed && dt < r.to; dt = addDays(dt, 1)) (byDay[dt] = byDay[dt] || []).push(o); });
    var keys = Object.keys(byDay).sort();
    if (!keys.length) { body.innerHTML = '<div class="card empty"><p>' + T('Nothing planned in the coming six weeks.') + '</p></div>'; return; }
    body.innerHTML = '<div class="cal-agenda">' + keys.map(function (dt) {
      var hrs = S.showHours ? hoursOn(dt) : null;
      return '<section class="ca-day' + (dt === td ? ' now' : '') + '"><h3><button data-goto="' + dt + '" data-to-day>' + esc(dayLabel(dt, { weekday: 'long', day: 'numeric', month: 'long' })) + '</button>' +
        (hrs ? '<small class="muted">' + (hrs.closed ? T('Closed') : T('Open') + ' ' + hrs.ranges.map(function (x) { return x[0] + '–' + x[1]; }).join(', ')) + (hrs.note ? ' · ' + no(hrs.note) : '') + '</small>' : '') + '</h3><div class="ca-list">' +
        byDay[dt].sort(function (a, b) { return (b.all_day - a.all_day) || (a.start < b.start ? -1 : 1); }).map(function (o) {
          var l = local(o);
          var time = o.all_day || (l.sd < dt && l.ed > dt) ? T('All day') : (l.sd === dt ? hhmm(l.sm) : '…') + ' – ' + (l.ed === dt ? hhmm(l.em) : '…');
          var cal = calOf(o.calendar_id);
          return '<button class="ca-ev ' + evClasses(o) + '"' + evAttrs(o) + '><span class="ca-t">' + esc(time) + '</span><i></i><span class="ca-n"><b>' + no(o.title) + '</b> ' + icons(o) + (o.location ? '<small>' + no(o.location) + '</small>' : '') + '</span><span class="ca-c small muted" translate="no">' + esc(cal ? cal.name : '') + '</span></button>';
        }).join('') + '</div></section>';
    }).join('') + '</div>';
    body.querySelector('.cal-agenda').addEventListener('click', function (e) { var b = e.target.closest('[data-ev]'); if (b) openEvent(+(b.getAttribute('data-child') || b.getAttribute('data-ev')), b.getAttribute('data-occ')); });
  }

  // ------------------------------------------------------------------ drag to plan, move and resize
  function occOf(el) { var id = +el.getAttribute('data-ev'), occ = el.getAttribute('data-occ'); for (var i = 0; i < S.events.length; i++) if (S.events[i].id === id && S.events[i].occ === occ) return S.events[i]; return null; }
  function minuteAt(col, y) { var r = col.getBoundingClientRect(); return Math.max(0, Math.min(1440, Math.round(((y - r.top) / HOUR * 60) / SNAP) * SNAP)); }
  function dayAt(x, y) { var el = document.elementFromPoint(x, y); el = el && el.closest('[data-day]'); return el ? { day: el.getAttribute('data-day'), el: el } : null; }
  function bindDrag(body) {
    var drag = null;
    body.onpointerdown = function (e) {
      if (e.button !== 0) return;
      var evEl = e.target.closest('[data-ev]');
      if (evEl) {
        var o = occOf(evEl);
        drag = { kind: e.target.closest('[data-resize]') ? 'resize' : 'move', el: evEl, o: o, x: e.clientX, y: e.clientY, moved: false, start: dayAt(e.clientX, e.clientY) };
        if (drag.start && drag.start.el.classList.contains('cw-col')) drag.m0 = minuteAt(drag.start.el, e.clientY);
        return;
      }
      var col = e.target.closest('.cw-col');
      if (col && !e.target.closest('button')) {
        var m = minuteAt(col, e.clientY);
        drag = { kind: 'new', col: col, day: col.getAttribute('data-day'), m0: Math.floor(m / 30) * 30, m1: Math.floor(m / 30) * 30 + 60, x: e.clientX, y: e.clientY, moved: false };
        drag.ghost = document.createElement('div'); drag.ghost.className = 'cw-ghost';
        col.appendChild(drag.ghost); paintGhost(drag);
        col.setPointerCapture && col.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      var cell = e.target.closest('.cm-day, .cw-ad');
      if (cell && !e.target.closest('button')) {
        var dt = cell.getAttribute('data-day');
        if (cell.classList.contains('cw-ad')) newAt({ all_day: true, start: dt, end: addDays(dt, 1) });
        else { var s = fromLocal(dt, 9 * 60, S.tz); newAt({ start: isoUtc(s), end: isoUtc(s + 3600e3), dayOnly: true }); }
      }
    };
    body.onpointermove = function (e) {
      if (!drag) return;
      if (!drag.moved && Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 5) return;
      drag.moved = true;
      if (drag.kind === 'new') { var m = minuteAt(drag.col, e.clientY); drag.m1 = Math.max(drag.m0 + SNAP, m); if (m < drag.m0) { drag.m1 = drag.m0 + SNAP; } paintGhost(drag); return; }
      if (!drag.o || !drag.o.editable) return;
      drag.el.classList.add('dragging');
      var at = dayAt(e.clientX, e.clientY);
      if (!at) return;
      drag.to = at;
      if (drag.kind === 'resize' && at.el.classList.contains('cw-col')) {
        var l = local(drag.o), mm = minuteAt(at.el, e.clientY);
        drag.newEnd = Math.max(l.sm + SNAP, mm);
        drag.el.style.height = Math.max(18, (drag.newEnd - l.sm) / 60 * HOUR - 2) + 'px';
      } else if (drag.kind === 'move') {
        if (at.el.classList.contains('cw-col') && drag.m0 != null) {
          var dm = minuteAt(at.el, e.clientY) - drag.m0;
          drag.dm = dm;
          if (at.el !== drag.el.parentNode) at.el.appendChild(drag.el);
          var l2 = local(drag.o);
          drag.el.style.top = Math.max(0, (l2.sm + dm) / 60 * HOUR) + 'px';
        } else if (!at.el.classList.contains('cw-col')) {
          $$('.drop-on', body).forEach(function (x) { x.classList.remove('drop-on'); }); at.el.classList.add('drop-on');
        }
      }
    };
    body.onpointerup = function (e) {
      var g = drag; drag = null;
      if (!g) return;
      $$('.drop-on', body).forEach(function (x) { x.classList.remove('drop-on'); });
      if (g.kind === 'new') {
        g.ghost.remove();
        var s = fromLocal(g.day, g.m0, S.tz), en = fromLocal(g.m1 >= 1440 ? addDays(g.day, 1) : g.day, g.m1 % 1440, S.tz);
        return newAt({ start: isoUtc(s), end: isoUtc(en) });
      }
      if (!g.moved) return openEvent(+(g.el.getAttribute('data-child') || g.el.getAttribute('data-ev')), g.el.getAttribute('data-occ'));
      if (!g.o || !g.o.editable || !g.to) return draw();
      var o = g.o, l = local(o), body2 = null;
      if (g.kind === 'resize' && g.newEnd != null) {
        body2 = { end: isoUtc(fromLocal(g.newEnd >= 1440 ? addDays(l.sd, 1) : l.sd, g.newEnd % 1440, S.tz)) };
      } else if (g.kind === 'move') {
        var dd = daysBetween(g.start ? g.start.day : l.sd, g.to.day);
        if (o.all_day) {
          if (g.to.el.classList.contains('cw-col')) { var sm = Math.max(0, Math.round(((g.m0 || 540) + (g.dm || 0)) / SNAP) * SNAP); var ns = fromLocal(g.to.day, minuteAt(g.to.el, e.clientY), S.tz); body2 = { all_day: false, start: isoUtc(ns), end: isoUtc(ns + 3600e3) }; void sm; }
          else if (dd) body2 = { start: addDays(o.start, dd), end: addDays(o.end, dd) };
        } else if (!g.to.el.classList.contains('cw-col') && g.to.el.classList.contains('cw-ad')) {
          var d0 = addDays(l.sd, dd); body2 = { all_day: true, start: d0, end: addDays(d0, 1) };
        } else {
          var dm = g.to.el.classList.contains('cw-col') ? (g.dm || 0) : 0;
          var shift = dd * 864e5 + dm * 60000;
          if (shift) {
            // keep the local time across a change between summer and winter time
            var ns2 = fromLocal(addDays(l.sd, dd), l.sm + dm, S.tz), len = Date.parse(o.end) - Date.parse(o.start);
            body2 = { start: isoUtc(ns2), end: isoUtc(ns2 + len) };
          }
        }
      }
      if (!body2) return draw();
      save(o, body2).then(load, function () { load(); });
    };
    body.onpointercancel = function () { if (drag && drag.ghost) drag.ghost.remove(); drag = null; draw(); };
  }
  function paintGhost(g) { g.ghost.style.top = g.m0 / 60 * HOUR + 'px'; g.ghost.style.height = Math.max(12, (g.m1 - g.m0) / 60 * HOUR) + 'px'; g.ghost.textContent = hhmm(g.m0) + ' – ' + hhmm(g.m1); }

  // a change to an occurrence of a repeating event: this one, this and the following, or all
  function askScope(o, verb) {
    if (!o.recurring || o.child) return Promise.resolve(o.child ? 'all' : 'all');
    return new Promise(function (resolve) {
      var m = App.modal(verb === 'delete' ? T('Delete a repeating event') : T('Change a repeating event'), '<div class="cal-scope">' +
        '<button class="btn" data-s="one">' + T('This event') + '</button><button class="btn" data-s="following">' + T('This and the following events') + '</button><button class="btn" data-s="all">' + T('All events') + '</button></div>', { onClose: function () { resolve(null); } });
      m.el.addEventListener('click', function (e) { var b = e.target.closest('[data-s]'); if (b) { var s = b.getAttribute('data-s'); m.el.remove(); resolve(s); } });
    });
  }
  function save(o, body) {
    return askScope(o, 'change').then(function (scope) {
      if (!scope) throw new Error('cancelled');
      var id = o.child || o.id;
      var url = '/calendar/events/' + id + (o.child ? '' : '?scope=' + scope + '&occ=' + encodeURIComponent(o.occ));
      if (scope === 'all' && o.recurring && !o.child) {
        // a whole series moved by dragging one occurrence: the first occurrence moves by the same amount
        return App.api('GET', '/calendar/events/' + o.id).then(function (r) {
          var ev = r.event, b2 = {};
          if (body.start !== undefined && !body.all_day === !o.all_day) {
            if (o.all_day) { var dd = daysBetween(o.start, body.start); b2.start = addDays(ev.start, dd); b2.end = addDays(ev.end, dd); }
            else { var sh = Date.parse(body.start) - Date.parse(o.start); b2.start = isoUtc(Date.parse(ev.start) + sh); b2.end = isoUtc(Date.parse(ev.end) + sh + (Date.parse(body.end) - Date.parse(body.start)) - (Date.parse(o.end) - Date.parse(o.start))); }
          } else if (body.end !== undefined && body.start === undefined) b2.end = isoUtc(Date.parse(ev.end) + (Date.parse(body.end) - Date.parse(o.end)));
          else b2 = body;
          return App.api('PUT', url, b2);
        });
      }
      return App.api('PUT', url, body);
    }).then(function (r) { App.toast(T('Saved')); return r; }, function (e) { if (e.message !== 'cancelled') App.toast(e.message, 'err'); throw e; });
  }

  // ------------------------------------------------------------------ an event
  function whenLong(ev) {
    if (ev.all_day) {
      var last = addDays(ev.end, -1);
      return last > ev.start ? dayLabel(ev.start, { weekday: 'short', day: 'numeric', month: 'long' }) + ' – ' + dayLabel(last, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) : dayLabel(ev.start, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    }
    var s = parts(Date.parse(ev.start), S.tz), e = parts(Date.parse(ev.end), S.tz);
    return dayLabel(s.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + ', ' + s.time + ' – ' + (e.date !== s.date ? dayLabel(e.date, { day: 'numeric', month: 'short' }) + ' ' : '') + e.time;
  }
  var RSVP = { accepted: ['Going', 'ok'], tentative: ['Maybe', 'warn'], declined: ['Not going', 'red'], 'needs-action': ['No answer yet', ''] };
  function openEvent(id, occ) {
    return App.api('GET', '/calendar/events/' + id).then(function (r) {
      var ev = r.event, cal = calOf(ev.calendar_id);
      var o = S.events.filter(function (x) { return (x.child || x.id) === id && (!occ || x.occ === occ); })[0] || null;
      var shown = o ? { start: o.start, end: o.end, all_day: o.all_day } : ev;
      var me = S.boot.me.id;
      var inPanel = ev.url && /^\/admin\/?#\/f(\/(?!\/)[^#\s]*)$/.exec(ev.url);
      var mine = ev.attendees.filter(function (a) { return a.user_id === me; })[0];
      var html = '<div class="cal-view">' +
        '<p class="cv-when"><i style="background:' + esc(ev.color || (cal && cal.color) || '#888') + '"></i>' + esc(whenLong(shown)) + '</p>' +
        (ev.rrule_text ? '<p class="small muted">↻ ' + no(ev.rrule_text) + '</p>' : '') +
        (ev.status !== 'confirmed' ? '<p><span class="chip ' + (ev.status === 'cancelled' ? 'red' : 'warn') + '">' + T(ev.status === 'cancelled' ? 'Cancelled' : 'Tentative') + '</span></p>' : '') +
        (ev.location ? '<p>' + I('pin') + ' ' + (/^https?:\/\//.test(ev.location) ? '<a href="' + esc(ev.location) + '" target="_blank" rel="noopener" translate="no">' + esc(ev.location) + '</a>' : '<a href="https://www.openstreetmap.org/search?query=' + encodeURIComponent(ev.location) + '" target="_blank" rel="noopener" translate="no">' + esc(ev.location) + '</a>') + '</p>' : '') +
        (cal ? '<p class="small muted">' + I('calendar') + ' ' + no(cal.name) + (ev.organizer ? ' · ' + T('Planned by {}', '<span translate="no">' + esc(ev.organizer.name) + '</span>') : '') + '</p>' : '') +
        (ev.description ? '<div class="cv-desc" translate="no">' + esc(ev.description).replace(/\n/g, '<br>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>') + '</div>' : '') +
        (inPanel ? '<p><button type="button" class="btn btn-sm btn-dark" data-panel>' + I('external') + (ev.linked && ev.linked.label ? no(ev.linked.label) : T('Open link')) + '</button></p>' : '') +
        (ev.url && !inPanel ? '<p><a class="btn btn-sm" href="' + esc(ev.url) + '"' + (/^https?:/.test(ev.url) && ev.url.indexOf(location.origin) !== 0 ? ' target="_blank" rel="noopener"' : '') + '>' + I('external') + (ev.linked && ev.linked.label ? no(ev.linked.label) : T('Open link')) + '</a></p>' : '') +
        (ev.attendees.length ? '<h4>' + T('Guests') + '</h4><ul class="cv-guests">' + ev.attendees.map(function (a) { var s = RSVP[a.status] || RSVP['needs-action']; return '<li><span translate="no">' + esc(a.name) + '</span>' + (a.user_id ? '' : ' <small class="muted" translate="no">' + esc(a.email) + '</small>') + ' <span class="chip ' + s[1] + '">' + T(s[0]) + '</span></li>'; }).join('') + '</ul>' : '') +
        (mine ? '<div class="cv-rsvp"><span>' + T('Are you going?') + '</span>' + ['accepted', 'tentative', 'declined'].map(function (s) { return '<button class="btn btn-sm' + (mine.status === s ? ' btn-dark' : '') + '" data-rsvp="' + s + '">' + T({ accepted: 'Yes', tentative: 'Maybe', declined: 'No' }[s]) + '</button>'; }).join('') + '</div>' : '') +
        '<div class="cv-rem"><h4>' + T('My reminders') + '</h4><div id="cv-rem"></div></div>' +
        '</div>';
      var foot = (ev.editable ? '<button class="btn btn-danger" data-del>' + I('trash') + T('Delete') + '</button>' + (ev.linked ? '' : '<button class="btn" data-copy>' + I('copy') + T('Duplicate') + '</button>') + '<button class="btn btn-red" data-edit>' + I('edit') + T(ev.linked ? 'Change the time' : 'Edit') + '</button>' : '<button class="btn" data-close>' + T('Close') + '</button>');
      var m = App.modal(ev.title, html, { foot: foot });
      $('.modal-head h2', m.el).setAttribute('translate', 'no');
      var rem = reminderEditor($('#cv-rem', m.el), ev.reminders, shown.all_day, function (list) { App.api('PUT', '/calendar/events/' + id + '/reminders', { reminders: list }).then(function () { App.toast(T('Saved')); }).catch(App.fail); });
      void rem;
      m.el.addEventListener('click', function (e) {
        var b = e.target.closest('[data-rsvp]');
        if (b) return App.api('POST', '/calendar/events/' + id + '/rsvp', { status: b.getAttribute('data-rsvp') }).then(function () { m.close(); load(); App.toast(T('Saved')); }).catch(App.fail);
        if (e.target.closest('[data-panel]')) { m.close(); return panel(inPanel[1], { title: ev.title, cal: cal }); }
        if (e.target.closest('[data-edit]')) { m.close(); return editEvent(ev, o || {}); }
        if (e.target.closest('[data-copy]')) { m.close(); var cp = JSON.parse(JSON.stringify(ev)); cp.id = null; cp.title = ev.title; cp.start = shown.start; cp.end = shown.end; cp.rrule = ''; return editEvent(null, cp); }
        if (e.target.closest('[data-del]')) {
          var oo = o || { id: ev.root_id, occ: ev.recurrence_id || ev.start, recurring: !!ev.rrule, child: ev.recurrence_id ? ev.id : null };
          askScope(oo, 'delete').then(function (scope) {
            if (!scope) return;
            var go2 = scope !== 'all' || !oo.recurring ? Promise.resolve(true) : App.confirm(T('Delete all events of “{}”?', ev.title), T('Delete'), true);
            return go2.then(function (yes) {
              if (!yes) return;
              return App.api('DELETE', '/calendar/events/' + (oo.child || oo.id) + (oo.child ? '' : '?scope=' + scope + '&occ=' + encodeURIComponent(oo.occ))).then(function () { m.close(); App.toast(T('Deleted')); load(); });
            });
          }).catch(App.fail);
        }
      });
    }).catch(App.fail);
  }

  // reminders as rows: when + how
  function reminderOptions(allDay) {
    return allDay ? [[-540, 'On the day at 09:00'], [900, 'The day before at 09:00'], [2340, 'Two days before at 09:00'], [9540, 'A week before at 09:00']]
      : [[0, 'When it starts'], [5, '5 minutes before'], [10, '10 minutes before'], [15, '15 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [120, '2 hours before'], [1440, '1 day before'], [2880, '2 days before'], [10080, '1 week before']];
  }
  function reminderEditor(el, list, allDay, onChange) {
    var items = (list || []).map(function (r) { return { minutes: r.minutes, method: r.method }; });
    var paint = function () {
      var opts = reminderOptions(allDay);
      el.innerHTML = items.map(function (r, i) {
        var known = opts.some(function (o) { return o[0] === r.minutes; });
        return '<div class="row cal-rem-row"><select data-rm="' + i + '">' + (known ? '' : '<option value="' + r.minutes + '" selected>' + esc(T('{} minutes before', r.minutes)) + '</option>') + opts.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === r.minutes ? ' selected' : '') + '>' + T(o[1]) + '</option>'; }).join('') + '</select>' +
          '<select data-rmm="' + i + '">' + [['notify', 'Notification'], ['email', 'Email'], ['both', 'Notification and email']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === r.method ? ' selected' : '') + '>' + T(o[1]) + '</option>'; }).join('') + '</select>' +
          '<button type="button" class="icon-btn" data-rmx="' + i + '" aria-label="' + esc(T('Remove')) + '">' + I('x') + '</button></div>';
      }).join('') + (items.length < 5 ? '<button type="button" class="btn btn-sm btn-ghost" data-rmadd>' + I('bell') + T('Add a reminder') + '</button>' : '');
    };
    el.addEventListener('change', function (e) {
      var a = e.target.getAttribute('data-rm'), b = e.target.getAttribute('data-rmm');
      if (a != null) items[+a].minutes = +e.target.value; if (b != null) items[+b].method = e.target.value;
      onChange && onChange(items);
    });
    el.addEventListener('click', function (e) {
      var x = e.target.closest('[data-rmx]'); if (x) { items.splice(+x.getAttribute('data-rmx'), 1); paint(); onChange && onChange(items); return; }
      if (e.target.closest('[data-rmadd]')) { items.push({ minutes: allDay ? -540 : 15, method: 'notify' }); paint(); onChange && onChange(items); }
    });
    paint();
    return { get: function () { return items; }, allDay: function (v) { if (v === allDay) return; allDay = v; items = items.map(function (r) { return { minutes: v ? -540 : 15, method: r.method }; }); paint(); } };
  }

  // the repeat choices for a start date
  var WD = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
  // which weekday of the month a date is (1–4, or -1 for the last)
  function nth(iso) { var dd = +iso.slice(8), last = addDays(addDays(iso.slice(0, 8) + '01', 32).slice(0, 8) + '01', -1); return dd + 7 > +last.slice(8) ? -1 : Math.ceil(dd / 7); }
  function presets(date) {
    var wd = WD[dow(date)], n = nth(date), name = dayName(date, 'long');
    var ord = n === -1 ? T('last') : T(['first', 'second', 'third', 'fourth', 'fifth'][n - 1]);
    return [
      ['', T('Doesn’t repeat')], ['FREQ=DAILY', T('Every day')], ['FREQ=WEEKLY;BYDAY=' + wd, T('Every week on {}', name)],
      ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', T('Every weekday (Monday to Friday)')], ['FREQ=MONTHLY', T('Every month on day {}', +date.slice(8))],
      ['FREQ=MONTHLY;BYDAY=' + n + wd, T('Every month on the {} {}', ord, name)], ['FREQ=YEARLY', T('Every year on {}', dayLabel(date, { day: 'numeric', month: 'long' }))], ['custom', T('Custom…')],
    ];
  }
  function parseRule(s) {
    var r = { freq: '', interval: 1, byday: [], count: '', until: '' };
    String(s || '').split(';').forEach(function (p) { var kv = p.split('='); var k = kv[0], v = kv[1] || ''; if (k === 'FREQ') r.freq = v; else if (k === 'INTERVAL') r.interval = +v || 1; else if (k === 'BYDAY') r.byday = v.split(','); else if (k === 'COUNT') r.count = v; else if (k === 'UNTIL') r.until = v.slice(0, 4) + '-' + v.slice(4, 6) + '-' + v.slice(6, 8); });
    return r;
  }

  // the event window: new or changed
  function editEvent(ev, base) {
    ev = ev || null; base = base || {};
    var st = S.boot.settings;
    var writable = S.boot.calendars.filter(function (c) { return c.editable && c.kind !== 'linked'; });
    if (ev && ev.linked) writable = S.boot.calendars.filter(function (c) { return c.id === ev.calendar_id; });
    var occ = ev && base.occ ? base : null;
    var src = ev ? (occ && occ.recurring && !occ.child ? Object.assign({}, ev, { start: occ.start, end: occ.end }) : ev) : base;
    var now = Date.now(), rounded = Math.ceil(now / 1800e3) * 1800e3;
    var allDay = !!src.all_day;
    var start = src.start || isoUtc(rounded), end = src.end || (allDay ? addDays(start, 1) : isoUtc(Date.parse(start) + 3600e3));
    var sl = allDay ? { date: start, time: '09:00' } : parts(Date.parse(start), S.tz), el = allDay ? { date: addDays(end, -1), time: '10:00' } : parts(Date.parse(end), S.tz);
    var rule = src.rrule || '';
    var cal = (ev && ev.calendar_id) || base.calendar_id || (writable.filter(function (c) { return c.mine && c.kind === 'personal'; })[0] || writable[0] || {}).id;
    var guests = (ev ? ev.attendees : base.attendees || []).map(function (a) { return a.user_id ? { user_id: a.user_id, name: a.name, status: a.status } : { email: a.email, name: a.name, status: a.status }; });
    var html = '<form class="form cal-form" autocomplete="off">' +
      '<input class="cal-title-in" name="title" placeholder="' + esc(T('Add a title')) + '" value="' + esc(src.title || '') + '" maxlength="300" required translate="no">' +
      '<div class="cal-when"><label class="switch"><input type="checkbox" name="all_day"' + (allDay ? ' checked' : '') + '> <span>' + T('All day') + '</span></label>' +
      '<div class="cal-dt"><input type="date" name="sd" value="' + sl.date + '" required><input type="time" name="st" value="' + (sl.time || '09:00') + '" step="300"><span>–</span><input type="time" name="et" value="' + (el.time || '10:00') + '" step="300"><input type="date" name="ed" value="' + el.date + '" required></div>' +
      '<select name="repeat" class="cal-repeat"' + (ev && ev.linked ? ' disabled' : '') + '></select>' +
      '<div class="cal-custom" hidden><div class="row"><span>' + T('Every') + '</span><input type="number" name="interval" min="1" max="99" value="1" style="width:5rem"><select name="freq"><option value="DAILY">' + T('days') + '</option><option value="WEEKLY">' + T('weeks') + '</option><option value="MONTHLY">' + T('months') + '</option><option value="YEARLY">' + T('years') + '</option></select></div>' +
      '<div class="row cal-wd">' + WD.map(function (w, i) { return '<label class="cal-wdb"><input type="checkbox" name="wd" value="' + w + '"><span>' + esc(dayName(addDays('2024-01-01', i), 'narrow')) + '</span></label>'; }).join('') + '</div>' +
      '<div class="row"><span>' + T('Ends') + '</span><select name="ends"><option value="never">' + T('Never') + '</option><option value="until">' + T('On a date') + '</option><option value="count">' + T('After a number of times') + '</option></select><input type="date" name="until" hidden><input type="number" name="count" min="1" max="999" value="10" style="width:5rem" hidden></div></div>' +
      '</div>' +
      '<div class="grid-2"><label class="field"><span>' + T('Calendar') + '</span><select name="calendar_id">' + writable.map(function (c) { return '<option value="' + c.id + '"' + (c.id === cal ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></label>' +
      '<label class="field"><span>' + T('Location') + '</span><input name="location" value="' + esc(src.location || '') + '" placeholder="' + esc(T('An address or a video call link')) + '" translate="no"></label></div>' +
      '<label class="field"><span>' + T('Description') + '</span><textarea name="description" rows="3" translate="no">' + esc(src.description || '') + '</textarea></label>' +
      '<fieldset><legend>' + T('Guests') + '</legend><div class="cal-guests" id="cal-guests"></div>' +
      '<div class="row"><select id="cal-add-person"><option value="">' + T('Invite a colleague…') + '</option>' + S.boot.people.filter(function (p) { return p.id !== S.boot.me.id; }).map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + '</option>'; }).join('') + '</select>' +
      '<input type="email" id="cal-add-email" placeholder="' + esc(T('or an email address')) + '" class="grow"><button type="button" class="btn btn-sm" id="cal-add-guest">' + I('plus') + T('Invite') + '</button></div>' +
      '<small class="hint">' + (st.invite_mail ? T('Guests get an invitation by email with the event attached; colleagues also see it in the CMS.') : T('Colleagues see the invitation in the CMS.')) + '</small></fieldset>' +
      '<fieldset><legend>' + T('Reminders') + '</legend><div id="cal-rems"></div></fieldset>' +
      '<details class="cal-more"><summary>' + T('More options') + '</summary><div class="grid-2">' +
      '<label class="field"><span>' + T('Colour') + '</span><div class="cal-colors">' + ['', ].concat(S.boot.colors).map(function (cl) { return '<label class="cal-color" style="--c:' + (cl || 'transparent') + '" title="' + esc(cl ? cl : T('The calendar’s colour')) + '"><input type="radio" name="color" value="' + cl + '"' + ((src.color || '') === cl ? ' checked' : '') + '>' + (cl ? '' : '<span>' + T('Auto') + '</span>') + '</label>'; }).join('') + '</div></label>' +
      '<label class="field"><span>' + T('Status') + '</span><select name="status">' + [['confirmed', 'Confirmed'], ['tentative', 'Tentative'], ['cancelled', 'Cancelled']].map(function (o) { return '<option value="' + o[0] + '"' + ((src.status || 'confirmed') === o[0] ? ' selected' : '') + '>' + T(o[1]) + '</option>'; }).join('') + '</select></label>' +
      '<label class="field"><span>' + T('Show me as') + '</span><select name="busy"><option value="1">' + T('Busy') + '</option><option value="0"' + (src.busy === false ? ' selected' : '') + '>' + T('Free') + '</option></select></label>' +
      '<label class="field"><span>' + T('Link') + '</span><input name="url" type="url" value="' + esc(src.url || '') + '" placeholder="https://" translate="no"' + (ev && ev.linked ? ' disabled' : '') + '></label>' +
      '<label class="check"><input type="checkbox" name="private"' + (src.private ? ' checked' : '') + '> ' + T('Private: colleagues who may only read this calendar see “Busy”') + '</label>' +
      '</div></details><button hidden></button></form>';
    var m = App.modal(ev ? T('Edit event') : T('New event'), html, { wide: true, foot: '<button class="btn" data-close>' + T('Cancel') + '</button><button class="btn btn-red" data-save>' + T('Save') + '</button>' });
    var f = $('form', m.el);
    var rem = reminderEditor($('#cal-rems', m.el), ev ? ev.reminders : (st.default_reminder >= 0 ? [{ minutes: allDay ? -540 : st.default_reminder, method: 'notify' }] : []), allDay);
    // repeat
    var rep = f.repeat;
    var paintRepeat = function () {
      var list = presets(f.sd.value || sl.date), found = list.some(function (p) { return p[0] === rule; });
      rep.innerHTML = list.map(function (p) { return '<option value="' + esc(p[0]) + '"' + ((found ? p[0] === rule : p[0] === 'custom') ? ' selected' : '') + '>' + esc(p[1]) + '</option>'; }).join('');
      $('.cal-custom', m.el).hidden = rep.value !== 'custom';
    };
    var fillCustom = function (r) {
      var p = parseRule(r || 'FREQ=WEEKLY;BYDAY=' + WD[dow(f.sd.value || sl.date)]);
      f.freq.value = p.freq || 'WEEKLY'; f.interval.value = p.interval;
      $$('[name="wd"]', f).forEach(function (c) { c.checked = p.byday.indexOf(c.value) >= 0; });
      f.ends.value = p.until ? 'until' : p.count ? 'count' : 'never'; f.until.value = p.until || addDays(f.sd.value || sl.date, 90); f.count.value = p.count || 10;
      f.until.hidden = f.ends.value !== 'until'; f.count.hidden = f.ends.value !== 'count';
      $('.cal-wd', m.el).hidden = f.freq.value !== 'WEEKLY';
    };
    paintRepeat(); fillCustom(rule);
    var paintAllDay = function () { var on = f.all_day.checked; f.st.hidden = f.et.hidden = on; rem.allDay(on); };
    paintAllDay();
    f.addEventListener('change', function (e) {
      if (e.target.name === 'all_day') paintAllDay();
      if (e.target.name === 'sd') {
        // the end moves along with the start
        var dd = daysBetween(sl.date, f.sd.value); if (!isNaN(dd)) { f.ed.value = addDays(f.ed.value, dd); sl.date = f.sd.value; }
        var keep = rep.value; paintRepeat(); if (keep !== 'custom' && keep) { rep.selectedIndex = Math.max(0, $$('option', rep).findIndex(function (o) { return o.value.split('=')[1] === keep.split('=')[1] && o.value.split(';')[0] === keep.split(';')[0]; })); }
      }
      if (e.target.name === 'st' && f.st.value) {
        var len = toMin(el.time || '10:00') - toMin(sl.time || '09:00');
        var en = toMin(f.st.value) + (len > 0 ? len : 60);
        if (f.sd.value === f.ed.value) f.et.value = hhmm(Math.min(en, 1439));
        sl.time = f.st.value; el.time = f.et.value;
      }
      if (e.target.name === 'et') el.time = f.et.value;
      if (e.target.name === 'repeat') { $('.cal-custom', m.el).hidden = rep.value !== 'custom'; if (rep.value === 'custom') fillCustom(rule && rule.indexOf('FREQ') === 0 ? rule : ''); }
      if (e.target.name === 'freq') $('.cal-wd', m.el).hidden = f.freq.value !== 'WEEKLY';
      if (e.target.name === 'ends') { f.until.hidden = f.ends.value !== 'until'; f.count.hidden = f.ends.value !== 'count'; }
    });
    // guests
    var paintGuests = function () {
      $('#cal-guests', m.el).innerHTML = guests.map(function (g, i) {
        var s = g.status ? RSVP[g.status] : null;
        return '<span class="cal-guest"><span translate="no">' + esc(g.user_id ? (personOf(g.user_id) || g).name : (g.name || g.email)) + '</span>' + (g.user_id ? '' : ' <small translate="no">' + esc(g.email) + '</small>') + (s && g.status !== 'needs-action' ? ' <span class="chip ' + s[1] + '">' + T(s[0]) + '</span>' : '') + '<button type="button" data-gx="' + i + '" aria-label="' + esc(T('Remove')) + '">×</button></span>';
      }).join('') || '<small class="muted">' + T('No guests') + '</small>';
    };
    paintGuests();
    var addGuest = function () {
      var p = $('#cal-add-person', m.el), em = $('#cal-add-email', m.el);
      if (p.value && !guests.some(function (g) { return g.user_id === +p.value; })) guests.push({ user_id: +p.value });
      var v = em.value.trim().toLowerCase();
      if (v) { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { App.toast(T('That is not an email address'), 'err'); return; } if (!guests.some(function (g) { return g.email === v; })) guests.push({ email: v }); }
      p.value = ''; em.value = ''; paintGuests();
    };
    $('#cal-add-guest', m.el).addEventListener('click', addGuest);
    $('#cal-add-person', m.el).addEventListener('change', addGuest);
    $('#cal-add-email', m.el).addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addGuest(); } });
    $('#cal-guests', m.el).addEventListener('click', function (e) { var x = e.target.closest('[data-gx]'); if (x) { guests.splice(+x.getAttribute('data-gx'), 1); paintGuests(); } });

    var submit = function (e) {
      if (e) e.preventDefault();
      if (!f.reportValidity()) return;
      var ad = f.all_day.checked, body = { title: f.title.value.trim(), calendar_id: +f.calendar_id.value, all_day: ad, location: f.location.value, description: f.description.value,
        attendees: guests.map(function (g) { return g.user_id ? { user_id: g.user_id } : { email: g.email, name: g.name || '' }; }), reminders: rem.get(),
        color: (f.querySelector('[name="color"]:checked') || {}).value || '', status: f.status.value, busy: f.busy.value === '1', private: f['private'].checked };
      if (!(ev && ev.linked)) body.url = f.url.value.trim();
      if (ad) { body.start = f.sd.value; body.end = addDays(f.ed.value < f.sd.value ? f.sd.value : f.ed.value, 1); }
      else {
        var s = fromLocal(f.sd.value, toMin(f.st.value || '09:00'), S.tz), en = fromLocal(f.ed.value, toMin(f.et.value || '10:00'), S.tz);
        if (en < s) { if (f.ed.value === f.sd.value) en = fromLocal(addDays(f.sd.value, 1), toMin(f.et.value), S.tz); else { App.toast(T('The event has to end after it starts'), 'err'); return; } }
        body.start = isoUtc(s); body.end = isoUtc(en);
      }
      if (!(ev && ev.linked)) {
        if (rep.value === 'custom') {
          var parts2 = ['FREQ=' + f.freq.value]; if (+f.interval.value > 1) parts2.push('INTERVAL=' + +f.interval.value);
          if (f.ends.value === 'until' && f.until.value) parts2.push('UNTIL=' + f.until.value.replace(/-/g, '')); else if (f.ends.value === 'count') parts2.push('COUNT=' + Math.max(1, +f.count.value || 1));
          var wds = $$('[name="wd"]:checked', f).map(function (c) { return c.value; }); if (f.freq.value === 'WEEKLY' && wds.length) parts2.push('BYDAY=' + wds.join(','));
          body.rrule = parts2.join(';');
        } else body.rrule = rep.value;
      }
      var btn = $('[data-save]', m.el);
      var req;
      if (!ev) req = App.api('POST', '/calendar/events', body);
      else if (occ && occ.recurring && !occ.child) {
        req = askScope(occ, 'change').then(function (scope) {
          if (!scope) throw new Error('cancelled');
          if (scope === 'all') {
            // the series keeps its first date; the times and everything else change
            var b2 = Object.assign({}, body);
            if (!ad && !ev.all_day) { var sh = Date.parse(body.start) - Date.parse(occ.start); b2.start = isoUtc(Date.parse(ev.start) + sh); b2.end = isoUtc(Date.parse(b2.start) + (Date.parse(body.end) - Date.parse(body.start))); }
            else if (ad && ev.all_day) { var dd = daysBetween(occ.start, body.start); b2.start = addDays(ev.start, dd); b2.end = addDays(b2.start, daysBetween(body.start, body.end)); }
            return App.api('PUT', '/calendar/events/' + ev.root_id + '?scope=all', b2);
          }
          if (scope === 'one') { delete body.rrule; delete body.attendees; }
          return App.api('PUT', '/calendar/events/' + ev.root_id + '?scope=' + scope + '&occ=' + encodeURIComponent(occ.occ), body);
        });
      } else req = App.api('PUT', '/calendar/events/' + ev.id, body);
      App.busy(btn, req.then(function () { m.close(); App.toast(T('Saved')); return load(); })).catch(function (e2) { if (e2.message !== 'cancelled') App.toast(e2.message, 'err'); });
    };
    f.addEventListener('submit', submit);
    $('[data-save]', m.el).addEventListener('click', submit);
    if (!writable.length) { App.toast(T('You have no calendar you can add events to'), 'err'); m.close(); }
  }

  // ------------------------------------------------------------------ calendars
  function colorPicker(name, value) {
    return '<div class="cal-colors">' + S.boot.colors.map(function (cl) { return '<label class="cal-color" style="--c:' + cl + '"><input type="radio" name="' + name + '" value="' + cl + '"' + (value === cl ? ' checked' : '') + '></label>'; }).join('') +
      '<label class="cal-color custom" title="' + esc(T('Your own colour')) + '"><input type="color" name="' + name + '_own" value="' + esc(/^#[0-9a-f]{6}$/i.test(value) ? value : '#E10600') + '"></label></div>';
  }
  var pickedColor = function (f, name) { var r = f.querySelector('[name="' + name + '"]:checked'); return r ? r.value : f.querySelector('[name="' + name + '_own"]').value; };
  function addCalendar() {
    var html = '<form class="form"><label class="field"><span>' + T('Name') + '</span><input name="name" required maxlength="100"></label>' +
      '<label class="field"><span>' + T('Colour') + '</span>' + colorPicker('color', S.boot.colors[S.boot.calendars.length % S.boot.colors.length]) + '</label>' +
      '<label class="field"><span>' + T('Description (optional)') + '</span><input name="description" maxlength="500"></label>' +
      (S.boot.manage ? '<label class="check"><input type="checkbox" name="team"> ' + T('A team calendar: everyone can see it; you choose who may change it') + '</label>' : '') + '<button hidden></button></form>';
    var m = App.modal(T('New calendar'), html, { foot: '<button class="btn" data-close>' + T('Cancel') + '</button><button class="btn btn-red" data-ok>' + T('Add') + '</button>' });
    var f = $('form', m.el);
    var ok = function (e) { if (e) e.preventDefault(); if (!f.reportValidity()) return; App.busy($('[data-ok]', m.el), App.api('POST', '/calendar/calendars', { name: f.name.value, color: pickedColor(f, 'color'), description: f.description.value, team: f.team && f.team.checked }).then(function () { m.close(); reloadSoon(); App.toast(T('Saved')); })).catch(App.fail); };
    f.addEventListener('submit', ok); $('[data-ok]', m.el).addEventListener('click', ok);
  }
  function subscribe() {
    var html = '<form class="form"><p class="small muted">' + T('Add a calendar from another app or website by its address (for example a holiday calendar, a Google Calendar “secret address in iCal format” or an Outlook “ICS link”). It is read-only here and refreshed every hour.') + '</p>' +
      '<label class="field"><span>' + T('Address (.ics or webcal://)') + '</span><input name="url" required placeholder="https://…/calendar.ics" translate="no"></label>' +
      '<label class="field"><span>' + T('Name (optional)') + '</span><input name="name" maxlength="100"></label>' +
      (S.boot.manage ? '<label class="check"><input type="checkbox" name="team"> ' + T('For the whole team') + '</label>' : '') + '<button hidden></button></form>';
    var m = App.modal(T('Subscribe by address'), html, { foot: '<button class="btn" data-close>' + T('Cancel') + '</button><button class="btn btn-red" data-ok>' + T('Subscribe') + '</button>' });
    var f = $('form', m.el);
    var ok = function (e) { if (e) e.preventDefault(); if (!f.reportValidity()) return; App.busy($('[data-ok]', m.el), App.api('POST', '/calendar/subscriptions', { url: f.url.value.trim(), name: f.name.value.trim(), team: f.team && f.team.checked }).then(function (r) { m.close(); reloadSoon(); App.toast(T('Subscribed: {} events', r.added)); })).catch(App.fail); };
    f.addEventListener('submit', ok); $('[data-ok]', m.el).addEventListener('click', ok);
  }
  function calendarDialog(id) {
    var c = calOf(id); if (!c) return;
    var manage = c.access === 'manage';
    var shares = (c.shares || []).slice();
    var kindText = { personal: c.mine ? 'Your own calendar' : 'Shared with you', team: 'Team calendar', linked: 'Kept by another part of the site; its events are changed here or there', subscription: 'A subscription, refreshed every hour; read-only' }[c.kind];
    var html = '<form class="form"><p class="small muted">' + T(kindText) + (c.kind === 'subscription' && c.refreshed_at ? ' · ' + esc(T('Last refreshed {}', App.date(c.refreshed_at))) : '') + '</p>' +
      (c.refresh_error ? '<p class="small red-text">' + esc(c.refresh_error) + '</p>' : '') +
      (manage && c.kind !== 'linked' ? '<label class="field"><span>' + T('Name') + '</span><input name="name" value="' + esc(c.name) + '" maxlength="100" required translate="no"></label>' : '') +
      '<label class="field"><span>' + (manage ? T('Colour') : T('Colour (only for you)')) + '</span>' + colorPicker('color', c.color) + '</label>' +
      (manage ? '<label class="field"><span>' + T('Description (optional)') + '</span><input name="description" value="' + esc(c.description || '') + '" maxlength="500" translate="no"></label>' : '') +
      (manage && c.kind !== 'subscription' ? '<fieldset><legend>' + T('Shared with') + '</legend><div id="cal-shares"></div><div class="row"><select id="cal-share-who"><option value="">' + T('Add a colleague or role…') + '</option><optgroup label="' + esc(T('Colleagues')) + '">' + S.boot.people.filter(function (p) { return p.id !== S.boot.me.id; }).map(function (p) { return '<option value="u' + p.id + '">' + esc(p.name) + '</option>'; }).join('') + '</optgroup><optgroup label="' + esc(T('Roles')) + '">' + S.boot.roles.map(function (r) { return '<option value="r' + r.id + '">' + esc(r.name) + '</option>'; }).join('') + '</optgroup></select></div>' +
        '<small class="hint">' + T(c.kind === 'team' || c.kind === 'linked' ? 'Everyone can see this calendar; add who may change its events.' : 'Who you add sees this calendar; choose whether they may change it.') + '</small></fieldset>' : '') +
      '<div class="row cal-dlg-acts"><a class="btn btn-sm" href="/admin/api/calendar/calendars/' + c.id + '/export.ics" download>' + I('download') + T('Export (.ics)') + '</a>' +
      (c.editable && c.kind !== 'linked' ? '<label class="btn btn-sm">' + I('inbox') + T('Import (.ics)') + '<input type="file" accept=".ics,text/calendar" hidden id="cal-import"></label>' : '') +
      (c.kind === 'subscription' && manage ? '<button type="button" class="btn btn-sm" id="cal-refresh">' + I('refresh') + T('Refresh now') + '</button>' : '') +
      (manage && c.kind !== 'linked' ? '<button type="button" class="btn btn-sm btn-danger right" id="cal-del">' + I('trash') + T('Delete calendar') + '</button>' : '') + '</div><button hidden></button></form>';
    var m = App.modal(c.name, html, { foot: '<button class="btn" data-close>' + T('Cancel') + '</button><button class="btn btn-red" data-ok>' + T('Save') + '</button>' });
    $('.modal-head h2', m.el).setAttribute('translate', 'no');
    var f = $('form', m.el);
    var paintShares = function () {
      var el = $('#cal-shares', m.el); if (!el) return;
      el.innerHTML = shares.map(function (s, i) {
        var who = s.user_id ? (personOf(s.user_id) || { name: '#' + s.user_id }).name : (S.boot.roles.filter(function (r) { return r.id === s.role_id; })[0] || { name: '#' + s.role_id }).name;
        return '<div class="row cal-share"><span class="grow">' + (s.user_id ? I('user') : I('users')) + ' <span translate="no">' + esc(who) + '</span></span><select data-sa="' + i + '"><option value="read">' + T('Can see') + '</option><option value="write"' + (s.access === 'write' ? ' selected' : '') + '>' + T('Can change events') + '</option></select><button type="button" class="icon-btn" data-sx="' + i + '" aria-label="' + esc(T('Remove')) + '">' + I('x') + '</button></div>';
      }).join('') || '<small class="muted">' + T('Not shared') + '</small>';
    };
    paintShares();
    m.el.addEventListener('change', function (e) {
      if (e.target.id === 'cal-share-who' && e.target.value) { var v = e.target.value, idn = +v.slice(1); var acc = c.kind === 'team' || c.kind === 'linked' ? 'write' : 'read';   // everyone already sees team calendars
        if (!shares.some(function (s) { return v[0] === 'u' ? s.user_id === idn : s.role_id === idn; })) shares.push(v[0] === 'u' ? { user_id: idn, access: acc } : { role_id: idn, access: acc }); e.target.value = ''; paintShares(); }
      var sa = e.target.getAttribute('data-sa'); if (sa != null) shares[+sa].access = e.target.value;
      if (e.target.name === 'color_own') $$('[name="color"]', f).forEach(function (r) { r.checked = false; });
      if (e.target.id === 'cal-import' && e.target.files[0]) {
        var file = e.target.files[0];
        if (file.size > 4e6) { App.toast(T('The file is too large (4 MB at most)'), 'err'); return; }
        file.text().then(function (text) { return App.api('POST', '/calendar/calendars/' + c.id + '/import', { ics: text }); }).then(function (r) { App.toast(T('Imported: {} new, {} changed', r.added, r.changed)); load(); }).catch(App.fail);
      }
    });
    m.el.addEventListener('click', function (e) {
      var sx = e.target.closest('[data-sx]'); if (sx) { shares.splice(+sx.getAttribute('data-sx'), 1); paintShares(); return; }
      if (e.target.closest('#cal-refresh')) App.busy(e.target.closest('button'), App.api('POST', '/calendar/calendars/' + c.id + '/refresh', {}).then(function (r) { App.toast(T('Refreshed: {} new, {} changed, {} removed', r.added, r.changed, r.removed)); reloadSoon(); })).catch(App.fail);
      if (e.target.closest('#cal-del')) App.confirm(T('Delete the calendar “{}” with all its events?', c.name), T('Delete'), true).then(function (yes) { if (yes) App.api('DELETE', '/calendar/calendars/' + c.id).then(function () { m.close(); reloadSoon(); App.toast(T('Deleted')); }).catch(App.fail); });
    });
    var ok = function (e) {
      if (e) e.preventDefault(); if (!f.reportValidity()) return;
      var body = { color: pickedColor(f, 'color') };
      if (f.name) body.name = f.name.value; if (f.description) body.description = f.description.value;
      if ($('#cal-shares', m.el)) body.shares = shares;
      App.busy($('[data-ok]', m.el), App.api('PUT', '/calendar/calendars/' + c.id, body).then(function () { m.close(); reloadSoon(); App.toast(T('Saved')); })).catch(App.fail);
    };
    f.addEventListener('submit', ok); $('[data-ok]', m.el).addEventListener('click', ok);
  }

  // ------------------------------------------------------------------ sync with calendar apps
  function syncDialog() {
    App.api('GET', '/calendar/sync').then(function (s) {
      var html = '<div class="cal-sync">' +
        '<section><h3>' + I('refresh') + ' ' + T('Two-way sync (CalDAV)') + '</h3><p class="small muted">' + T('Your calendars in the calendar app on your phone or computer, and changes there come back here. Make an app password for each device; your own password is never used.') + '</p>' +
        '<div class="cal-kv"><span>' + T('Server') + '</span><code translate="no">' + esc(s.dav) + '</code><button class="icon-btn" data-copy="' + esc(s.dav) + '" aria-label="' + esc(T('Copy')) + '">' + I('copy') + '</button>' +
        '<span>' + T('User name') + '</span><code translate="no">' + esc(s.username) + '</code><button class="icon-btn" data-copy="' + esc(s.username) + '" aria-label="' + esc(T('Copy')) + '">' + I('copy') + '</button></div>' +
        '<div id="cal-newpw"></div>' +
        '<div class="row"><input id="cal-pw-name" placeholder="' + esc(T('Device, e.g. “iPhone Sanne”')) + '" maxlength="80" class="grow"><button class="btn btn-sm btn-red" id="cal-pw-add">' + I('key') + T('Make an app password') + '</button></div>' +
        (s.passwords.length ? '<table class="table cal-tbl"><tbody>' + s.passwords.map(function (p) { return '<tr><td translate="no">' + esc(p.name) + ' <small class="muted">…' + esc(p.hint) + '</small></td><td class="small muted">' + esc(p.last_used_at ? T('Last used {}', App.date(p.last_used_at)) : T('Not used yet')) + '</td><td><button class="btn btn-sm btn-danger" data-pwx="' + p.id + '">' + T('Remove') + '</button></td></tr>'; }).join('') + '</tbody></table>' : '') +
        '<details class="cal-howto"><summary>' + T('How to add it to your app') + '</summary><ul>' +
        '<li><b>iPhone / iPad</b>: ' + T('Settings → Calendar → Accounts → Add Account → Other → Add CalDAV Account. Server: the address above, then your user name and the app password.') + '</li>' +
        '<li><b>Mac</b>: ' + T('Calendar → Settings → Accounts → + → Other CalDAV Account → Account type Manual.') + '</li>' +
        '<li><b>Android</b>: ' + T('Install DAVx⁵ (free in F-Droid, or from the Play Store), add an account with “Log in with URL and user name”.') + '</li>' +
        '<li><b>Thunderbird</b>: ' + T('Calendar → New Calendar → On the Network → your user name and the address above.') + '</li>' +
        '<li><b>Outlook</b>: ' + T('Outlook has no CalDAV of its own: subscribe to a subscription address below (read-only), or use an add-in such as CalDav Synchronizer.') + '</li>' +
        '<li><b>Google Calendar</b>: ' + T('Other calendars → + → From URL → paste a subscription address below (read-only; Google refreshes it every few hours).') + '</li></ul></details></section>' +
        '<section><h3>' + I('link') + ' ' + T('Subscription addresses (read-only)') + '</h3><p class="small muted">' + T('A private address of your calendars for apps that can only subscribe (Google Calendar, Outlook). Anyone with the address sees these events, so share it with no one.') + '</p>' +
        '<div id="cal-newfeed"></div>' +
        '<div class="cal-feed-pick">' + S.boot.calendars.map(function (c) { return '<label class="check"><input type="checkbox" name="fc" value="' + c.id + '"' + (c.hidden ? '' : ' checked') + '> <span translate="no">' + esc(c.name) + '</span></label>'; }).join('') +
        (S.boot.hours ? '<label class="check"><input type="checkbox" name="fh"> ' + T('Opening hours') + '</label>' : '') + '</div>' +
        '<div class="row"><input id="cal-feed-name" placeholder="' + esc(T('Name, e.g. “Work”')) + '" maxlength="80" class="grow"><button class="btn btn-sm btn-red" id="cal-feed-add">' + I('plus') + T('Make an address') + '</button></div>' +
        (s.feeds.length ? '<table class="table cal-tbl"><tbody>' + s.feeds.map(function (f) { return '<tr><td translate="no">' + esc(f.name) + '</td><td class="small muted">' + esc(f.calendars.map(function (id) { var c = calOf(id); return c ? c.name : ''; }).filter(Boolean).concat(f.hours ? [T('Opening hours')] : []).join(', ')) + '</td><td class="small muted">' + esc(f.last_used_at ? T('Last used {}', App.date(f.last_used_at)) : T('Not used yet')) + '</td><td><button class="btn btn-sm btn-danger" data-fx="' + f.id + '">' + T('Remove') + '</button></td></tr>'; }).join('') + '</tbody></table>' : '') +
        '</section></div>';
      var m = App.modal(T('Sync with apps'), html, { wide: true });
      var shown = function (el, title, value, extra) { $(el, m.el).innerHTML = '<div class="cal-secret"><b>' + esc(title) + '</b><div class="row"><code translate="no">' + esc(value) + '</code><button class="btn btn-sm" data-copy="' + esc(value) + '">' + I('copy') + T('Copy') + '</button></div>' + (extra || '') + '<small class="hint">' + T('This is shown only once. Remove it below when a device is lost.') + '</small></div>'; };
      m.el.addEventListener('click', function (e) {
        var cp = e.target.closest('[data-copy]');
        if (cp) { (navigator.clipboard ? navigator.clipboard.writeText(cp.getAttribute('data-copy')) : Promise.reject()).then(function () { App.toast(T('Copied')); }, function () { App.toast(T('Select it and copy it yourself'), 'err'); }); return; }
        if (e.target.closest('#cal-pw-add')) {
          App.busy(e.target.closest('button'), App.api('POST', '/calendar/app-passwords', { name: $('#cal-pw-name', m.el).value.trim() || 'Calendar app' }).then(function (r) { shown('#cal-newpw', T('App password'), r.password); })).catch(App.fail);
          return;
        }
        if (e.target.closest('#cal-feed-add')) {
          var cals = $$('[name="fc"]:checked', m.el).map(function (x) { return +x.value; }), hrs = !!($('[name="fh"]', m.el) || {}).checked;
          App.busy(e.target.closest('button'), App.api('POST', '/calendar/feeds', { name: $('#cal-feed-name', m.el).value.trim() || 'Calendar', calendars: cals, hours: hrs }).then(function (r) {
            shown('#cal-newfeed', T('Subscription address'), r.url, '<p class="small"><a href="' + esc(r.webcal) + '">' + T('Open in my calendar app') + '</a></p>');
          })).catch(App.fail);
          return;
        }
        var px = e.target.closest('[data-pwx]'); if (px) return App.api('DELETE', '/calendar/app-passwords/' + px.getAttribute('data-pwx')).then(function () { m.close(); syncDialog(); }).catch(App.fail);
        var fx = e.target.closest('[data-fx]'); if (fx) return App.api('DELETE', '/calendar/feeds/' + fx.getAttribute('data-fx')).then(function () { m.close(); syncDialog(); }).catch(App.fail);
      });
    }).catch(App.fail);
  }

  // ------------------------------------------------------------------ settings (calendar managers)
  function settingsDialog() {
    var st = S.boot.settings;
    var zones = (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [st.tz]);
    if (zones.indexOf(st.tz) < 0) zones.unshift(st.tz);
    var html = '<form class="form"><label class="field"><span>' + T('Time zone') + '</span><select name="tz">' + zones.map(function (z) { return '<option' + (z === st.tz ? ' selected' : '') + '>' + esc(z) + '</option>'; }).join('') + '</select><small>' + T('The agenda is shown in this time zone; repeating events keep their local time when the clocks change.') + '</small></label>' +
      '<div class="grid-3"><label class="field"><span>' + T('Week starts on') + '</span><select name="week_start"><option value="1">' + T('Monday') + '</option><option value="0"' + (st.week_start === 0 ? ' selected' : '') + '>' + T('Sunday') + '</option></select></label>' +
      '<label class="field"><span>' + T('Day view starts at') + '</span><input type="number" name="day_start" min="0" max="12" value="' + st.day_start + '"></label>' +
      '<label class="field"><span>' + T('Default reminder (minutes, empty for none)') + '</span><input type="number" name="default_reminder" min="0" max="40320" value="' + (st.default_reminder >= 0 ? st.default_reminder : '') + '"></label></div>' +
      '<label class="switch"><input type="checkbox" name="invite_mail"' + (st.invite_mail ? ' checked' : '') + '> <span>' + T('Send invitations and changes by email') + '</span></label>' +
      '<p class="small muted">' + T('The opening hours behind the agenda come from Settings → Opening hours.') + '</p><button hidden></button></form>';
    var m = App.modal(T('Calendar settings'), html, { foot: '<button class="btn" data-close>' + T('Cancel') + '</button><button class="btn btn-red" data-ok>' + T('Save') + '</button>' });
    var f = $('form', m.el);
    var ok = function (e) { if (e) e.preventDefault(); App.busy($('[data-ok]', m.el), App.api('PUT', '/calendar/settings', { tz: f.tz.value, week_start: +f.week_start.value, day_start: +f.day_start.value, default_reminder: f.default_reminder.value === '' ? '' : +f.default_reminder.value, invite_mail: f.invite_mail.checked }).then(function (r) { S.boot.settings = r.settings; S.tz = r.settings.tz; m.close(); load(); App.toast(T('Saved')); })).catch(App.fail); };
    f.addEventListener('submit', ok); $('[data-ok]', m.el).addEventListener('click', ok);
  }
})();
