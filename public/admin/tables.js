// Every table in the CMS can be sorted by clicking its column headers (click again to reverse).
// Works for the CMS's own tables and those of module screens, also when a screen redraws its table: the chosen
// order is remembered per screen and applied again. Numbers, sizes (KB/MB), amounts (€), dates and text are each
// compared as what they are. A header is left alone when it is empty, has class "actions" or data-nosort.
// Also in a module's own screens inside the admin's frame (they load this file too, see frame-screen.js): there a
// long list shown a page at a time sorts on the server instead: <table data-sort-server data-sort="key"
// data-dir="asc|desc"> with <th data-sort-key="key">: a click asks for the page again with ?sort=key&dir=… (the
// other headers of such a table do not sort, they would only sort the one page).
(function () {
  'use strict';
  if (window.HemwebTables) return;
  var KEY = 'hw_table_sort';
  // the admin app itself (#app), or a module's screen (its own page, in the frame)
  var inApp = function () { return !!document.getElementById('app'); };
  var load = function () { try { return JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } };
  var save = function (v) { try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* private mode */ } };
  var screen = function () { return inApp() ? location.hash.split('?')[0] || '#/' : location.pathname; };
  var MONTHS = { jan: 0, feb: 1, mar: 2, mrt: 2, apr: 3, may: 4, mei: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11 };
  var UNITS = { b: 1, kb: 1024, mb: 1048576, gb: 1073741824 };

  // what a cell is worth for sorting: [kind, value]; kinds: 0 number, 1 date, 2 text (empty cells last)
  function value(cell) {
    if (!cell) return [3, ''];
    var raw = cell.getAttribute('data-sort');
    if (raw != null) return isNaN(+raw) || raw === '' ? [2, raw.toLowerCase()] : [0, +raw];
    var input = cell.querySelector('input[type=checkbox]');
    var t = (input && !cell.textContent.trim() ? (input.checked ? '1' : '0') : cell.textContent).replace(/\s+/g, ' ').trim();
    if (!t || t === '–' || t === '-') return [3, ''];
    // 17 Nov 2026, 14:05 · 17-11-2026 · 2026-11-17 14:05 · 17 nov. 2026
    var m = /^(\d{1,2}) ([a-z]{3})[a-z.]* (\d{4})(?:,? (\d{1,2}):(\d{2}))?/i.exec(t);
    if (m && MONTHS[m[2].toLowerCase()] != null) return [1, new Date(+m[3], MONTHS[m[2].toLowerCase()], +m[1], +(m[4] || 0), +(m[5] || 0)).getTime()];
    m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(t);
    if (m) return [1, new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)).getTime()];
    m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:,? (\d{1,2}):(\d{2}))?/.exec(t);
    if (m) return [1, new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)).getTime()];
    // € 1.234,50 · 1,234.50 · 12 KB · 45% · 3 new
    m = /^(?:[€$£]\s?)?(-?\d[\d.,\s]*)(?:\s?(kb|mb|gb|b)\b)?/i.exec(t);
    if (m && /^[€$£]?\s?-?\d/.test(t)) {
      var n = m[1].replace(/\s/g, '');
      if (/,\d{1,2}$/.test(n)) n = n.replace(/\./g, '').replace(',', '.'); // 1.234,50
      else n = n.replace(/,/g, '');                                       // 1,234.50
      var v = parseFloat(n);
      if (!isNaN(v)) return [0, v * (m[2] ? UNITS[m[2].toLowerCase()] : 1)];
    }
    return [2, t.toLowerCase()];
  }
  var collator = window.Intl && Intl.Collator ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }) : null;
  function compare(a, b) {
    if (a[0] !== b[0]) return a[0] - b[0];
    if (a[0] === 2) return collator ? collator.compare(a[1], b[1]) : (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
    return a[1] - b[1];
  }
  var server = function (table) { return table && table.hasAttribute('data-sort-server'); };
  var sortable = function (th) {
    if (!th || !th.textContent.trim() || th.classList.contains('actions') || th.hasAttribute('data-nosort') || th.querySelector('input, button, select')) return false;
    if (/^(acties|actions|actie|action)$/i.test(th.textContent.trim())) return false;   // a column of buttons
    var t = th.closest('table');
    return !server(t) || th.hasAttribute('data-sort-key');
  };
  var headCells = function (table) { var row = table.tHead && table.tHead.rows[0]; return row ? Array.prototype.slice.call(row.cells) : []; };

  function sort(table, col, dir) {
    var body = table.tBodies[0]; if (!body) return;
    var width = headCells(table).length;
    // a row with fewer cells (e.g. a detail row with colspan) stays with the row above it
    var groups = [];
    Array.prototype.forEach.call(body.rows, function (r) {
      if (r.cells.length >= width - 1 || !groups.length) groups.push({ rows: [r], v: null, i: groups.length });
      else groups[groups.length - 1].rows.push(r);
    });
    var cellAt = function (row, c) { var x = 0; for (var i = 0; i < row.cells.length; i++) { if (x === c) return row.cells[i]; x += row.cells[i].colSpan || 1; } return null; };
    groups.forEach(function (g) { g.v = value(cellAt(g.rows[0], col)); });
    groups.sort(function (a, b) {
      var empty = (a.v[0] === 3) - (b.v[0] === 3);
      if (empty) return empty; // empty cells always last
      return (compare(a.v, b.v) || a.i - b.i) * (dir === 'desc' ? -1 : 1);
    });
    table._hwSorting = true;
    groups.forEach(function (g) { g.rows.forEach(function (r) { body.appendChild(r); }); });
    table._hwSorting = false;
    headCells(table).forEach(function (th, i) {
      if (!sortable(th)) return;
      th.setAttribute('aria-sort', i === col ? (dir === 'desc' ? 'descending' : 'ascending') : 'none');
    });
  }

  function indexOf(table) { return Array.prototype.indexOf.call(document.querySelectorAll(inApp() ? '#content table, .modal table' : 'table'), table); }
  var sortWord = function () { return window.HemwebLang ? window.HemwebLang.t('Sort') : /^nl/i.test(document.documentElement.lang || '') ? 'Sorteren' : 'Sort'; };
  function prepare(table) {
    if (table.hasAttribute('data-nosort') || table.classList.contains('no-sort')) return;
    var ths = headCells(table);
    if (!ths.length || !table.tBodies[0]) return;
    table.classList.add('hw-sortable');
    ths.forEach(function (th) {
      if (!sortable(th) || th.hasAttribute('tabindex')) return;
      th.tabIndex = 0; th.setAttribute('aria-sort', 'none'); th.title = th.title || sortWord();
    });
    // sorted on the server: the order the page was made in
    if (server(table)) {
      var k = table.getAttribute('data-sort'), d = table.getAttribute('data-dir') === 'desc' ? 'descending' : 'ascending';
      ths.forEach(function (th) { if (sortable(th)) th.setAttribute('aria-sort', th.getAttribute('data-sort-key') === k ? d : 'none'); });
      return;
    }
    // the order chosen earlier on this screen
    var mem = load()[screen() + '|' + indexOf(table)];
    if (mem && mem.col < ths.length && sortable(ths[mem.col])) sort(table, mem.col, mem.dir);
  }
  function choose(th) {
    var table = th.closest('table'); if (!table || !sortable(th)) return;
    if (server(table)) {
      // the same page again, sorted by the server (from the first page)
      var u = new URL(location.href), key = th.getAttribute('data-sort-key');
      u.searchParams.set('sort', key);
      u.searchParams.set('dir', th.getAttribute('aria-sort') === 'ascending' ? 'desc' : 'asc');
      ['pagina', 'page', 'p'].forEach(function (x) { u.searchParams.delete(x); });
      location.href = u.toString();
      return;
    }
    var col = headCells(table).indexOf(th);
    var dir = th.getAttribute('aria-sort') === 'ascending' ? 'desc' : 'asc';
    sort(table, col, dir);
    var all = load(); all[screen() + '|' + indexOf(table)] = { col: col, dir: dir }; save(all);
  }
  document.addEventListener('click', function (e) {
    var th = e.target.closest && e.target.closest('table.hw-sortable thead th');
    if (th && !e.target.closest('a, button, input, select, label')) choose(th);
  });
  document.addEventListener('keydown', function (e) {
    var th = e.target.closest && e.target.closest('table.hw-sortable thead th');
    if (th && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(th); }
  });
  // tables appear (and are redrawn) all the time: prepare every new one
  var pending = false;
  function scan() { pending = false; Array.prototype.forEach.call(document.querySelectorAll(inApp() ? '#app table' : 'table'), function (t) { if (!t._hwPrepared || t._hwRows !== (t.tBodies[0] && t.tBodies[0].rows.length)) { t._hwPrepared = true; t._hwRows = t.tBodies[0] && t.tBodies[0].rows.length; prepare(t); } }); }
  new MutationObserver(function (list) {
    if (pending) return;
    if (list.every(function (m) { var t = m.target.closest && m.target.closest('table'); return t && t._hwSorting; })) return;
    pending = true; (window.requestAnimationFrame || setTimeout)(scan);
  }).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('hashchange', function () { setTimeout(scan, 0); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan); else scan();
  window.HemwebTables = { sort: sort, value: value, scan: scan };
})();
