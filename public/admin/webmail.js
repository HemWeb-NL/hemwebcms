// Admin screen: Webmail (#/webmail/<mailbox>/<folder>, #/webmail/settings).
// Three panes on a wide screen (folders, list, message), one at a time on a phone. Messages are shown in a sandboxed
// frame the server locks down; everything from a message is user content (translate="no").
(function () {
  'use strict';
  var App = window.App, $ = App.$, $$ = App.$$, esc = App.esc, V = App.views;

  // Pictures pasted or dropped into the message or the signature: in the text as data: images (made smaller when they
  // are large; the server sends them along inline). Pictures pasted from other apps as blob: addresses are read in too.
  function shrink(file) {
    return new Promise(function (resolve) {
      var read = function () { var fr = new FileReader(); fr.onload = function () { resolve(fr.result); }; fr.onerror = function () { resolve(null); }; fr.readAsDataURL(file); };
      if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) return read();   // a GIF keeps its animation
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var max = 1600, w = img.naturalWidth, h = img.naturalHeight;
        if (w <= max && file.size < 600 * 1024) { URL.revokeObjectURL(url); return read(); }
        var k = Math.min(1, max / w), c = document.createElement('canvas');
        c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL(/png/i.test(file.type) && c.width * c.height < 1200 * 900 ? 'image/png' : 'image/jpeg', 0.86));
      };
      img.onerror = function () { URL.revokeObjectURL(url); read(); };
      img.src = url;
    });
  }
  function readBlobs(ed) {
    $$('img[src^="blob:"]', ed).forEach(function (im) {
      fetch(im.src).then(function (r) { return r.blob(); }).then(function (b) { return shrink(b); }).then(function (d) { if (d) im.src = d; else im.remove(); }).catch(function () { im.remove(); });
    });
  }
  App.pictureEditor = function (ed, onChange) {
    var add = function (files) {
      return Promise.all(files.map(shrink)).then(function (list) {
        ed.focus();
        list.filter(Boolean).forEach(function (d) { document.execCommand('insertHTML', false, '<img src="' + d + '" alt="">'); });
        if (onChange) onChange();
      });
    };
    var images = function (dt) { return Array.prototype.filter.call((dt && dt.files) || [], function (x) { return /^image\//.test(x.type); }); };
    ed.addEventListener('paste', function (e) {
      var items = (e.clipboardData && e.clipboardData.items) || [], files = [];
      for (var i = 0; i < items.length; i++) if (items[i].kind === 'file' && /^image\//.test(items[i].type)) { var fl = items[i].getAsFile(); if (fl) files.push(fl); }
      var html = e.clipboardData && e.clipboardData.getData('text/html');
      if (files.length && !html) { e.preventDefault(); add(files); return; }
      setTimeout(function () { readBlobs(ed); if (onChange) onChange(); }, 0);
    });
    ed.addEventListener('dragover', function (e) { if (images(e.dataTransfer).length || (e.dataTransfer && [].indexOf.call(e.dataTransfer.types || [], 'Files') >= 0)) e.preventDefault(); });
    ed.addEventListener('drop', function (e) {
      var files = images(e.dataTransfer);
      if (!files.length || files.length !== ((e.dataTransfer && e.dataTransfer.files.length) || 0)) return;   // other files: attachments
      e.preventDefault(); e.stopPropagation();
      var r = document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null;
      if (r) { var sl = window.getSelection(); sl.removeAllRanges(); sl.addRange(r); }
      add(files);
    });
  };
  var T = function () { return window.HemwebLang ? window.HemwebLang.t.apply(null, arguments) : arguments[0]; };
  var EXTRA = {
    reply: 'M9 17l-5-5 5-5M4 12h11a5 5 0 0 1 5 5v2', replyAll: 'M7 17l-5-5 5-5M12 17l-5-5 5-5M7 12h9a5 5 0 0 1 5 5v2', forward: 'M15 17l5-5-5-5M20 12H9a5 5 0 0 0-5 5v2',
    clip: 'M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5', folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4', flag: 'M5 21V4M5 4h11l-2 4 2 4H5', drafts: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z', junk: 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
    write: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z', more: 'M12 6h.01M12 12h.01M12 18h.01', unread: 'M4 4h16v16H4zM4 4l8 8 8-8',
  };
  var icon = function (n) { return EXTRA[n] ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + EXTRA[n] + '"/></svg>' : App.icon(n); };
  var ROLE_ICON = { inbox: 'inbox', sent: 'send', drafts: 'drafts', trash: 'trash', junk: 'junk', archive: 'archive' };
  var ROLE_NAME = { inbox: 'Inbox', sent: 'Sent mail', drafts: 'Drafts', trash: 'Trash', junk: 'Junk', archive: 'Archive' };
  var kb = function (n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; };
  var who = function (a) { return a ? (a.name || a.address) : ''; };
  var full = function (a) { return a ? (a.name ? a.name + ' <' + a.address + '>' : a.address) : ''; };
  var api = function (acc, p) { return '/webmail/' + acc + p; };
  // dates in the language of the CMS (Dutch: 14:05, di 14:05, 3 nov.)
  var loc = function () { return window.HemwebLang && window.HemwebLang.get() === 'nl' ? 'nl-NL' : 'en-GB'; };
  function when(iso) {
    var d = new Date(iso), now = new Date();
    if (isNaN(d)) return '';
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' });
    if (now - d < 6 * 864e5) return d.toLocaleDateString(loc(), { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString(loc(), { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  }
  var long = function (iso) { return new Date(iso).toLocaleString(loc(), { dateStyle: 'full', timeStyle: 'short' }); };

  // ---------- the unread count next to "Webmail" in the menu ----------
  App.webmailBadge = function () {
    if (!App.user || !App.can('webmail.use')) return;
    App.api('GET', '/webmail/unread', undefined, { quiet: true }).then(function (r) {
      var link = document.querySelector('#side a.nav[href="#/webmail"]'); if (!link) return;
      var b = $('.badge-n', link);
      if (!r.total) { if (b) b.remove(); return; }
      if (!b) { b = document.createElement('span'); b.className = 'badge-n'; link.appendChild(b); }
      b.textContent = r.total > 999 ? '999+' : String(r.total);
    }).catch(function () {});
  };
  var badgeSoon = App.debounce(function () { App.webmailBadge(); }, 800);
  var hooked = false;
  function hookSocket() {
    if (hooked || !App.socket) return;
    hooked = true;
    App.socket.on('webmail:new', badgeSoon); App.socket.on('webmail:changed', badgeSoon);
  }
  setInterval(function () { if (App.user && document.querySelector('#side a.nav[href="#/webmail"]')) { hookSocket(); App.webmailBadge(); } }, 120000);
  setTimeout(function () { if (App.user) { hookSocket(); App.webmailBadge(); } }, 2500);

  // =========================== the mail screen ===========================
  V.webmail = { title: 'Webmail', render: function (c, accArg, folderArg, query) {
    if (accArg === 'settings') return settingsView(c);
    var S = { accounts: [], acc: null, folders: [], folder: folderArg || 'INBOX', page: 1, q: '', filter: '', list: null, sel: {}, open: null, msg: null, images: false };
    c.classList.add('wm-full');
    App.onLeave(function () { c.classList.remove('wm-full'); document.removeEventListener('keydown', keys); });
    return App.api('GET', '/webmail/accounts').then(function (r) {
      S.accounts = r.accounts; S.data = r;
      if (!S.accounts.length) { c.classList.remove('wm-full'); return firstMailbox(c, r); }
      S.acc = S.accounts.find(function (a) { return String(a.id) === String(accArg); }) || S.accounts[0];
      App.setTitle('Webmail', '<button class="btn btn-red" id="wm-write">' + icon('write') + 'Write</button>');
      $('#wm-write').addEventListener('click', function () { compose(S, {}); });
      c.innerHTML = '<div class="wm" data-pane="list">' +
        '<aside class="wm-side">' + (S.accounts.length > 1 ? '<select class="wm-acc" aria-label="Mailbox">' + S.accounts.map(function (a) { return '<option value="' + a.id + '"' + (a.id === S.acc.id ? ' selected' : '') + ' translate="no">' + esc(a.name) + '</option>'; }).join('') + '</select>' : '<div class="wm-acc-one" translate="no"><b>' + esc(S.acc.name) + '</b><small>' + esc(S.acc.email) + '</small></div>') +
        '<nav class="wm-folders" aria-label="Folders"></nav><div class="wm-side-foot"><button class="btn btn-ghost btn-sm" id="wm-newf">' + App.icon('plus') + 'New folder</button><a class="btn btn-ghost btn-sm" href="#/webmail/settings">' + App.icon('sliders') + 'Mailboxes</a></div></aside>' +
        '<section class="wm-list"><div class="wm-bar"><button class="icon-btn wm-only-phone" id="wm-show-folders" title="Folders">' + icon('folder') + '</button><div class="wm-search">' + App.icon('search') + '<input type="search" id="wm-q" placeholder="Search mail" aria-label="Search mail"></div>' +
        '<div class="seg light" id="wm-filter"><button data-f="" class="on">All</button><button data-f="unseen">Unread</button><button data-f="flagged">Flagged</button></div></div>' +
        '<div class="wm-bulk" id="wm-bulk" hidden></div><div class="wm-rows" id="wm-rows" role="list"></div><div class="wm-pager" id="wm-pager"></div></section>' +
        '<section class="wm-read" id="wm-read"><div class="wm-none">' + App.icon('mail') + '<p>Choose a message to read it</p></div></section></div>';
      // the panes fill the screen below the top bar (one or two rows high, depending on the screen)
      var fit = function () { var w = $('.wm', c); if (w) w.style.setProperty('--wm-top', Math.max(0, Math.round(w.getBoundingClientRect().top + window.scrollY)) + 'px'); };
      fit(); window.addEventListener('resize', fit); setTimeout(fit, 300);
      App.onLeave(function () { window.removeEventListener('resize', fit); });
      var acSel = $('.wm-acc', c); if (acSel) acSel.addEventListener('change', function () { App.go('#/webmail/' + acSel.value); });
      $('#wm-newf', c).addEventListener('click', function () { newFolder(S); });
      $('#wm-show-folders', c).addEventListener('click', function () { pane('folders'); });
      var search = App.debounce(function () { S.q = $('#wm-q').value.trim(); S.page = 1; loadList(S); }, 350);
      $('#wm-q').addEventListener('input', search);
      $('#wm-filter').addEventListener('click', function (e) { var b = e.target.closest('[data-f]'); if (!b) return; $$('#wm-filter button').forEach(function (x) { x.classList.toggle('on', x === b); }); S.filter = b.getAttribute('data-f'); S.page = 1; loadList(S); });
      $('#wm-rows').addEventListener('click', function (e) {
        var cb = e.target.closest('input[type=checkbox]'), row = e.target.closest('[data-uid]');
        if (!row) return;
        var uid = +row.getAttribute('data-uid');
        if (cb) { if (cb.checked) S.sel[uid] = true; else delete S.sel[uid]; bulk(S); return; }
        openMessage(S, uid);
      });
      // drag messages onto a folder
      $('#wm-rows').addEventListener('dragstart', function (e) {
        var row = e.target.closest('[data-uid]'); if (!row) return;
        var uids = S.sel[row.getAttribute('data-uid')] ? Object.keys(S.sel) : [row.getAttribute('data-uid')];
        e.dataTransfer.setData('application/x-hw-mail', JSON.stringify(uids)); e.dataTransfer.effectAllowed = 'move';
      });
      document.addEventListener('keydown', keys);
      if (App.socket) {
        var onNew = function (m) { if (m.account !== S.acc.id) return; loadFolders(S); if (S.folder.toUpperCase() === 'INBOX' && S.page === 1) loadList(S, true); };
        var onChanged = App.debounce(function (m) { if (m.account !== S.acc.id) return; loadFolders(S); if (!m.folder || m.folder === S.folder || m.to === S.folder) loadList(S, true); }, 400);
        App.socket.on('webmail:new', onNew); App.socket.on('webmail:changed', onChanged);
        App.onLeave(function () { App.socket && App.socket.off('webmail:new', onNew); App.socket && App.socket.off('webmail:changed', onChanged); });
      }
      function keys(e) {
        if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable], .overlay')) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        var k = e.key;
        if (k === 'c') { e.preventDefault(); compose(S, {}); }
        else if (k === '/') { e.preventDefault(); $('#wm-q').focus(); }
        else if (k === 'j' || k === 'k') { e.preventDefault(); step(S, k === 'j' ? 1 : -1); }
        else if (S.msg && k === 'r') { e.preventDefault(); compose(S, { mode: 'reply', msg: S.msg }); }
        else if (S.msg && k === 'a') { e.preventDefault(); compose(S, { mode: 'all', msg: S.msg }); }
        else if (S.msg && k === 'f') { e.preventDefault(); compose(S, { mode: 'forward', msg: S.msg }); }
        else if (S.msg && (k === 'Delete' || k === '#')) { e.preventDefault(); remove(S, [S.msg.uid]); }
        else if (S.msg && k === 's') { e.preventDefault(); flag(S, [S.msg.uid], { flagged: !S.msg.flagged }); }
        else if (S.msg && k === 'u') { e.preventDefault(); flag(S, [S.msg.uid], { seen: false }); }
      }
      return loadFolders(S).then(function () { return loadList(S); });
    });
  } };

  function pane(p) { var w = $('.wm'); if (w) w.setAttribute('data-pane', p); }

  // ----- folders -----
  function loadFolders(S) {
    return App.api('GET', api(S.acc.id, '/folders')).then(function (r) {
      S.folders = r.folders;
      if (!S.folders.some(function (f) { return f.path === S.folder; })) S.folder = (S.folders[0] || { path: 'INBOX' }).path;
      drawFolders(S);
    }).catch(function (e) { $('#wm-rows').innerHTML = '<div class="wm-error"><b>' + esc(T('Could not open the mailbox')) + '</b><p>' + esc(e.message) + '</p><a class="btn btn-sm" href="#/webmail/settings">' + App.icon('sliders') + esc(T('Check the settings')) + '</a></div>'; throw e; });
  }
  function drawFolders(S) {
    var nav = $('.wm-folders'); if (!nav) return;
    nav.innerHTML = S.folders.map(function (f) {
      var name = f.role && ROLE_NAME[f.role] ? '<span>' + esc(ROLE_NAME[f.role]) + '</span>' : '<span translate="no">' + esc(f.name) + '</span>';
      return '<a class="wm-folder' + (f.path === S.folder ? ' on' : '') + '" href="#/webmail/' + S.acc.id + '/' + encodeURIComponent(f.path) + '" data-path="' + esc(f.path) + '" style="--depth:' + (f.depth || 0) + '">' + icon(ROLE_ICON[f.role] || 'folder') + name +
        (f.unseen && f.role !== 'sent' && f.role !== 'trash' ? '<b class="wm-count">' + f.unseen + '</b>' : (f.role === 'drafts' && f.messages ? '<small class="wm-count light">' + f.messages + '</small>' : '')) +
        (!f.role ? '<button class="icon-btn wm-fmenu" data-fmenu="' + esc(f.path) + '" title="Folder options">' + icon('more') + '</button>' : '') + '</a>';
    }).join('');
    nav.onclick = function (e) {
      var m = e.target.closest('[data-fmenu]');
      if (m) { e.preventDefault(); folderMenu(S, m.getAttribute('data-fmenu')); return; }
      var a = e.target.closest('[data-path]'); if (!a) return;
      e.preventDefault();
      S.folder = a.getAttribute('data-path'); S.page = 1; S.sel = {}; S.q = ''; var q = $('#wm-q'); if (q) q.value = '';
      history.replaceState(null, '', '#/webmail/' + S.acc.id + '/' + encodeURIComponent(S.folder));
      drawFolders(S); loadList(S); pane('list');
    };
    nav.ondragover = function (e) { var a = e.target.closest('[data-path]'); if (a && Array.prototype.indexOf.call(e.dataTransfer.types, 'application/x-hw-mail') >= 0) { e.preventDefault(); $$('.wm-folder.drop', nav).forEach(function (x) { x.classList.remove('drop'); }); a.classList.add('drop'); } };
    nav.ondragleave = function (e) { var a = e.target.closest('[data-path]'); if (a) a.classList.remove('drop'); };
    nav.ondrop = function (e) {
      var a = e.target.closest('[data-path]'); if (!a) return;
      e.preventDefault(); a.classList.remove('drop');
      var uids; try { uids = JSON.parse(e.dataTransfer.getData('application/x-hw-mail')); } catch (x) { return; }
      move(S, uids, a.getAttribute('data-path'));
    };
    var cur = S.folders.find(function (f) { return f.path === S.folder; });
    App.setTitle(cur ? (cur.role && ROLE_NAME[cur.role] ? T(ROLE_NAME[cur.role]) : cur.name) : 'Webmail');
    $('#title').setAttribute('translate', cur && !cur.role ? 'no' : 'yes');
  }
  function role(S, r) { var f = S.folders.find(function (x) { return x.role === r; }); return f ? f.path : null; }
  function curRole(S) { var f = S.folders.find(function (x) { return x.path === S.folder; }); return f ? f.role : ''; }
  function newFolder(S) {
    App.prompt('New folder', [{ name: 'name', label: 'Name', required: true }], 'Create').then(function (v) {
      if (v) App.api('POST', api(S.acc.id, '/folders'), { name: v.name }).then(function (r) { S.folder = r.path; loadFolders(S).then(function () { loadList(S); }); App.toast(T('Folder created')); }).catch(App.fail);
    });
  }
  function folderMenu(S, path) {
    var f = S.folders.find(function (x) { return x.path === path; }); if (!f) return;
    var m = App.modal(f.name, '<p class="small muted" translate="no">' + esc(path) + '</p>', { foot: '<button class="btn btn-danger" data-act="del">' + App.icon('trash') + 'Delete folder</button><span class="grow"></span><button class="btn" data-act="ren">' + App.icon('edit') + 'Rename</button>' });
    m.el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      m.close();
      if (b.getAttribute('data-act') === 'ren') App.prompt('Rename folder', [{ name: 'name', label: 'Name', value: f.name, required: true }], 'Rename').then(function (v) {
        if (v) App.api('PUT', api(S.acc.id, '/folders'), { path: path, name: v.name }).then(function (r) { if (S.folder === path) S.folder = r.path; loadFolders(S); }).catch(App.fail);
      });
      else App.confirm(T('Delete the folder “{}” and all messages in it?', f.name), 'Delete', true).then(function (ok) {
        if (ok) App.api('DELETE', api(S.acc.id, '/folders?path=' + encodeURIComponent(path))).then(function () { if (S.folder === path) S.folder = 'INBOX'; loadFolders(S).then(function () { loadList(S); }); }).catch(App.fail);
      });
    });
  }

  // ----- the list -----
  function loadList(S, quiet) {
    var rows = $('#wm-rows'); if (!rows) return Promise.resolve();
    if (!quiet) rows.innerHTML = '<div class="wm-loading"><span class="spin"></span></div>';
    var qs = '?folder=' + encodeURIComponent(S.folder) + '&page=' + S.page + (S.q ? '&q=' + encodeURIComponent(S.q) : '') + (S.filter ? '&filter=' + S.filter : '');
    var my = S.listReq = {};
    return App.api('GET', api(S.acc.id, '/messages' + qs)).then(function (r) {
      if (S.listReq !== my) return;
      S.list = r;
      Object.keys(S.sel).forEach(function (u) { if (!r.messages.some(function (m) { return String(m.uid) === u; })) delete S.sel[u]; });
      drawList(S); bulk(S);
    }).catch(function (e) { rows.innerHTML = '<div class="wm-error"><p>' + esc(e.message) + '</p></div>'; });
  }
  function drawList(S) {
    var r = S.list, rows = $('#wm-rows'), sent = curRole(S) === 'sent' || curRole(S) === 'drafts';
    if (!r.messages.length) rows.innerHTML = '<div class="wm-empty-list">' + icon(S.q ? 'search' : 'inbox') + '<p>' + esc(S.q ? T('No messages found') : S.filter ? T('No messages with this filter') : T('This folder is empty')) + '</p></div>';
    else rows.innerHTML = r.messages.map(function (m) {
      var person = sent ? (m.to.map(who).join(', ') || T('(no recipient)')) : (who(m.from) || T('(unknown sender)'));
      return '<div class="wm-row' + (m.seen ? '' : ' unread') + (S.open === m.uid ? ' on' : '') + (S.sel[m.uid] ? ' sel' : '') + '" data-uid="' + m.uid + '" role="listitem" draggable="true" tabindex="0">' +
        '<input type="checkbox" aria-label="Select"' + (S.sel[m.uid] ? ' checked' : '') + '>' +
        '<div class="wm-row-main"><div class="wm-row-top"><span class="wm-from" translate="no">' + (sent ? '<small>' + esc(T('To')) + ':</small> ' : '') + esc(person) + '</span><span class="wm-date">' + esc(when(m.date)) + '</span></div>' +
        '<div class="wm-row-sub"><span class="wm-subj" translate="no">' + esc(m.subject || T('(no subject)')) + '</span>' +
        (m.attachments ? '<span class="wm-ic" title="Attachments">' + icon('clip') + '</span>' : '') + (m.answered ? '<span class="wm-ic" title="Answered">' + icon('reply') + '</span>' : '') +
        (m.flagged ? '<span class="wm-ic flag" title="Flagged">' + icon('flag') + '</span>' : '') + '</div></div></div>';
    }).join('');
    var pager = $('#wm-pager');
    pager.innerHTML = r.total ? '<span class="small muted">' + esc(T('{}–{} of {}', (r.page - 1) * 50 + 1, Math.min(r.total, r.page * 50), r.total)) + '</span>' +
      '<span class="grow"></span><button class="icon-btn" data-pg="-1"' + (r.page <= 1 ? ' disabled' : '') + ' title="Newer">' + App.icon('back') + '</button><button class="icon-btn flip" data-pg="1"' + (r.page >= r.pages ? ' disabled' : '') + ' title="Older">' + App.icon('back') + '</button>' : '';
    pager.onclick = function (e) { var b = e.target.closest('[data-pg]'); if (!b || b.disabled) return; S.page += +b.getAttribute('data-pg'); loadList(S); };
  }
  function bulk(S) {
    var bar = $('#wm-bulk'); if (!bar) return;
    var uids = Object.keys(S.sel).map(Number), role_ = curRole(S);
    bar.hidden = !uids.length && !(S.list && S.list.messages.length);
    var all = S.list && S.list.messages.length && uids.length === S.list.messages.length;
    bar.innerHTML = '<label class="wm-all"><input type="checkbox" id="wm-all"' + (all ? ' checked' : '') + ' aria-label="Select all"></label>' +
      (uids.length ? '<b class="small">' + esc(T('{} selected', uids.length)) + '</b><button class="icon-btn" data-b="read" title="Mark as read">' + App.icon('check') + '</button><button class="icon-btn" data-b="unread" title="Mark as unread">' + icon('unread') + '</button>' +
        '<button class="icon-btn" data-b="flag" title="Flag">' + icon('flag') + '</button><button class="icon-btn" data-b="move" title="Move to…">' + icon('folder') + '</button>' +
        (role_ !== 'junk' && role(S, 'junk') ? '<button class="icon-btn" data-b="junk" title="Junk">' + icon('junk') + '</button>' : '') + '<button class="icon-btn" data-b="del" title="Delete">' + App.icon('trash') + '</button>'
        : '<button class="btn btn-ghost btn-sm" data-b="readall">' + App.icon('check') + 'Mark all as read</button>' + (role_ === 'trash' || role_ === 'junk' ? '<button class="btn btn-ghost btn-sm" data-b="empty">' + App.icon('trash') + (role_ === 'trash' ? 'Empty trash' : 'Empty junk') + '</button>' : '')) +
      '<span class="grow"></span><button class="icon-btn" data-b="refresh" title="Refresh">' + App.icon('refresh') + '</button>';
    bar.onclick = function (e) {
      if (e.target.id === 'wm-all') { S.sel = {}; if (e.target.checked) S.list.messages.forEach(function (m) { S.sel[m.uid] = true; }); drawList(S); bulk(S); return; }
      var b = e.target.closest('[data-b]'); if (!b) return;
      var a = b.getAttribute('data-b');
      if (a === 'refresh') { loadFolders(S); return loadList(S); }
      if (a === 'readall') return App.api('POST', api(S.acc.id, '/read-all'), { folder: S.folder }).then(function () { loadFolders(S); loadList(S, true); }).catch(App.fail);
      if (a === 'empty') return App.confirm(T('Delete all messages in this folder for good?'), 'Delete', true).then(function (ok) { if (ok) App.api('POST', api(S.acc.id, '/empty'), { folder: S.folder }).then(function () { closeReader(S); loadFolders(S); loadList(S); }).catch(App.fail); });
      if (a === 'read' || a === 'unread') return flag(S, uids, { seen: a === 'read' });
      if (a === 'flag') return flag(S, uids, { flagged: !uids.every(function (u) { var m = S.list.messages.find(function (x) { return x.uid === u; }); return m && m.flagged; }) });
      if (a === 'move') return pickFolder(S).then(function (to) { if (to) move(S, uids, to); });
      if (a === 'junk') return move(S, uids, role(S, 'junk'));
      if (a === 'del') return remove(S, uids);
    };
  }
  function step(S, d) {
    if (!S.list || !S.list.messages.length) return;
    var i = S.list.messages.findIndex(function (m) { return m.uid === S.open; });
    var n = S.list.messages[Math.max(0, Math.min(S.list.messages.length - 1, i < 0 ? 0 : i + d))];
    if (n) openMessage(S, n.uid);
  }
  function pickFolder(S) {
    return App.prompt('Move to…', [{ name: 'to', label: 'Folder', options: S.folders.filter(function (f) { return f.path !== S.folder; }).map(function (f) { return [f.path, f.role && ROLE_NAME[f.role] ? T(ROLE_NAME[f.role]) : f.name]; }) }], 'Move').then(function (v) { return v && v.to; });
  }

  // ----- actions -----
  function flag(S, uids, what) {
    return App.api('PUT', api(S.acc.id, '/flags'), Object.assign({ folder: S.folder, uids: uids }, what)).then(function () {
      (S.list ? S.list.messages : []).forEach(function (m) { if (uids.indexOf(m.uid) >= 0) { if ('seen' in what) m.seen = what.seen; if ('flagged' in what) m.flagged = what.flagged; } });
      if (S.msg && uids.indexOf(S.msg.uid) >= 0) { if ('flagged' in what) S.msg.flagged = what.flagged; if ('seen' in what) S.msg.seen = what.seen; drawReader(S); }
      drawList(S); loadFolders(S);
    }).catch(App.fail);
  }
  function move(S, uids, to) {
    return App.api('POST', api(S.acc.id, '/move'), { folder: S.folder, uids: uids, to: to }).then(function () {
      if (S.msg && uids.indexOf(S.msg.uid) >= 0) closeReader(S);
      S.sel = {}; App.toast(T('{} message(s) moved', uids.length)); loadFolders(S); loadList(S, true);
    }).catch(App.fail);
  }
  function remove(S, uids) {
    var r = curRole(S), forGood = r === 'trash' || r === 'junk' || !role(S, 'trash');
    var go = function () {
      return App.api('POST', api(S.acc.id, '/delete'), { folder: S.folder, uids: uids }).then(function (res) {
        var next = null;
        if (S.msg && uids.indexOf(S.msg.uid) >= 0) { var i = S.list.messages.findIndex(function (m) { return m.uid === S.msg.uid; }); next = S.list.messages.filter(function (m) { return uids.indexOf(m.uid) < 0; })[i] || null; closeReader(S); }
        S.sel = {}; App.toast(res.permanent ? T('{} message(s) deleted', uids.length) : T('{} message(s) moved to the trash', uids.length));
        loadFolders(S); loadList(S, true).then(function () { if (next && window.innerWidth > 900) openMessage(S, next.uid); });
      }).catch(App.fail);
    };
    if (forGood) return App.confirm(T('Delete {} message(s) for good? This cannot be undone.', uids.length), 'Delete', true).then(function (ok) { if (ok) go(); });
    return go();
  }

  // ----- reading -----
  function closeReader(S) { S.open = null; S.msg = null; var r = $('#wm-read'); if (r) r.innerHTML = '<div class="wm-none">' + App.icon('mail') + '<p>Choose a message to read it</p></div>'; pane('list'); $$('.wm-row.on').forEach(function (x) { x.classList.remove('on'); }); }
  function openMessage(S, uid) {
    if (curRole(S) === 'drafts') return App.api('GET', api(S.acc.id, '/messages/' + uid + '?folder=' + encodeURIComponent(S.folder) + '&edit=1&peek=1')).then(function (r) { compose(S, { mode: 'draft', msg: r.message }); }).catch(App.fail);
    S.open = uid; S.images = false;
    $$('.wm-row').forEach(function (x) { x.classList.toggle('on', +x.getAttribute('data-uid') === uid); });
    var row = document.querySelector('.wm-row[data-uid="' + uid + '"]'); if (row) { row.classList.remove('unread'); row.scrollIntoView({ block: 'nearest' }); }
    var read = $('#wm-read');
    read.innerHTML = '<div class="wm-loading"><span class="spin"></span></div>';
    pane('read');
    return App.api('GET', api(S.acc.id, '/messages/' + uid + '?folder=' + encodeURIComponent(S.folder))).then(function (r) {
      if (S.open !== uid) return;
      S.msg = r.message;
      var lm = S.list && S.list.messages.find(function (m) { return m.uid === uid; }); if (lm && !lm.seen) { lm.seen = true; loadFolders(S); badgeSoon(); }
      drawReader(S);
    }).catch(function (e) { read.innerHTML = '<div class="wm-error"><p>' + esc(e.message) + '</p></div>'; });
  }
  function drawReader(S) {
    var m = S.msg, read = $('#wm-read'); if (!m || !read) return;
    var src = '/admin/api' + api(S.acc.id, '/messages/' + m.uid + '/body?folder=' + encodeURIComponent(S.folder) + (S.images ? '&images=1' : ''));
    var line = function (label, list) { return list && list.length ? '<div class="wm-meta-line"><span>' + esc(T(label)) + '</span><span translate="no">' + list.map(function (a) { return '<span class="wm-addr" title="' + esc(a.address) + '">' + esc(full(a)) + '</span>'; }).join(', ') + '</span></div>' : ''; };
    read.innerHTML = '<div class="wm-read-bar"><button class="icon-btn wm-only-phone" data-r="back" title="Back">' + App.icon('back') + '</button>' +
      '<button class="btn btn-sm" data-r="reply" title="Reply">' + icon('reply') + '<span class="wm-lbl">Reply</span></button><button class="btn btn-sm" data-r="all" title="Reply all">' + icon('replyAll') + '<span class="wm-lbl">Reply all</span></button><button class="btn btn-sm" data-r="forward" title="Forward">' + icon('forward') + '<span class="wm-lbl">Forward</span></button>' +
      '<span class="grow"></span><button class="icon-btn' + (m.flagged ? ' on' : '') + '" data-r="flag" title="' + (m.flagged ? 'Remove flag' : 'Flag') + '">' + icon('flag') + '</button><button class="icon-btn" data-r="unread" title="Mark as unread">' + icon('unread') + '</button>' +
      '<button class="icon-btn" data-r="move" title="Move to…">' + icon('folder') + '</button>' + (curRole(S) !== 'junk' && role(S, 'junk') ? '<button class="icon-btn" data-r="junk" title="Junk">' + icon('junk') + '</button>' : '') +
      '<button class="icon-btn" data-r="del" title="Delete">' + App.icon('trash') + '</button><a class="icon-btn" href="/admin/api' + api(S.acc.id, '/messages/' + m.uid + '/source?folder=' + encodeURIComponent(S.folder)) + '" title="Download the original (.eml)" download>' + App.icon('download') + '</a></div>' +
      '<div class="wm-head"><h2 translate="no">' + esc(m.subject || T('(no subject)')) + '</h2>' +
      '<div class="wm-from-line"><span class="avatar" translate="no">' + esc((who(m.from) || '?').trim().charAt(0).toUpperCase()) + '</span><div><b translate="no">' + esc(who(m.from)) + '</b> <span class="muted small" translate="no">' + esc(m.from && m.from.name ? '<' + m.from.address + '>' : '') + '</span>' +
      '<div class="small muted">' + esc(long(m.date)) + '</div></div></div>' + line('To', m.to) + line('Cc', m.cc) + line('Reply to', m.reply_to.length && (!m.from || m.reply_to[0].address !== m.from.address) ? m.reply_to : []) + '</div>' +
      (m.remote_images && !S.images ? '<div class="wm-images">' + App.icon('shield') + '<span>Images from the internet are hidden, so the sender cannot see that you opened this message.</span><button class="btn btn-sm" data-r="images">Show images</button></div>' : '') +
      (m.attachments.length ? '<div class="wm-atts">' + m.attachments.map(function (a) { return '<a class="wm-att" href="/admin/api' + api(S.acc.id, '/messages/' + m.uid + '/attachments/' + a.index + '?folder=' + encodeURIComponent(S.folder)) + '" download>' + icon('clip') + '<span translate="no">' + esc(a.filename) + '</span><small>' + kb(a.size) + '</small></a>'; }).join('') + '</div>' : '') +
      '<iframe class="wm-body" title="Message" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" src="' + esc(src) + '"></iframe>';
    read.onclick = function (e) {
      var b = e.target.closest('[data-r]'); if (!b) return;
      var a = b.getAttribute('data-r');
      if (a === 'back') return closeReader(S);
      if (a === 'reply' || a === 'all' || a === 'forward') return compose(S, { mode: a === 'all' ? 'all' : a, msg: m });
      if (a === 'flag') return flag(S, [m.uid], { flagged: !m.flagged });
      if (a === 'unread') return flag(S, [m.uid], { seen: false }).then(function () { closeReader(S); });
      if (a === 'move') return pickFolder(S).then(function (to) { if (to) move(S, [m.uid], to); });
      if (a === 'junk') return move(S, [m.uid], role(S, 'junk'));
      if (a === 'del') return remove(S, [m.uid]);
      if (a === 'images') { S.images = true; drawReader(S); }
    };
  }

  // =========================== writing ===========================
  function compose(S, o) {
    var m = o.msg, mode = o.mode || 'new', acc = S.acc;
    var subj = m ? (m.subject || '') : '';
    var to = '', cc = '', bcc = '', html = '', keep = [], source = null, reply = null, draftUid = null;
    var sig = acc.signature ? '<p>--&nbsp;</p>' + acc.signature : '';
    var me = acc.email.toLowerCase();
    var quote = function () {
      var head = T('On {}, {} wrote:', long(m.date), who(m.from));
      return '<p><br></p>' + sig + (sig ? '<p><br></p>' : '') + '<p>' + esc(head) + '</p><blockquote>' + (m.html_quote || esc(m.text || '').replace(/\n/g, '<br>')) + '</blockquote>';
    };
    if (mode === 'reply' || mode === 'all') {
      to = (m.reply_to.length ? m.reply_to : [m.from]).filter(Boolean).map(full).join(', ');
      if (mode === 'all') cc = m.to.concat(m.cc).filter(function (a) { return a.address.toLowerCase() !== me; }).map(full).join(', ');
      subj = /^re:/i.test(subj) ? subj : 'Re: ' + subj;
      reply = { uid: m.uid, folder: S.folder };
    } else if (mode === 'forward') {
      subj = /^(fwd?|doorgestuurd):/i.test(subj) ? subj : 'Fwd: ' + subj;
      keep = m.attachments.map(function (a) { return a.index; });
      source = { uid: m.uid, folder: S.folder, atts: m.attachments };
      reply = { uid: m.uid, folder: S.folder };
    } else if (mode === 'draft') {
      to = m.to.map(full).join(', '); cc = m.cc.map(full).join(', '); bcc = (m.bcc || []).map(full).join(', ');
      html = m.html || ''; draftUid = m.uid;
      keep = m.attachments.map(function (a) { return a.index; });
      source = { uid: m.uid, folder: S.folder, atts: m.attachments };
    } else html = '<p><br></p>' + sig;
    var files = [];
    var title = { reply: 'Reply', all: 'Reply all', forward: 'Forward', draft: 'Draft', new: 'New message' }[mode];
    var body = '<form class="wm-compose" autocomplete="off">' +
      (S.accounts.length > 1 ? '<label class="wm-c-row"><span>From</span><select name="from" translate="no">' + S.accounts.map(function (a) { return '<option value="' + a.id + '"' + (a.id === acc.id ? ' selected' : '') + '>' + esc(a.from_name ? a.from_name + ' <' + a.email + '>' : a.email) + '</option>'; }).join('') + '</select></label>'
        : '<div class="wm-c-row"><span>From</span><b translate="no">' + esc(acc.from_name ? acc.from_name + ' <' + acc.email + '>' : acc.email) + '</b></div>') +
      '<label class="wm-c-row"><span>To</span><input name="to" data-addr value="' + esc(to) + '" translate="no"><button type="button" class="btn btn-ghost btn-sm" data-ccbcc' + (cc || bcc ? ' hidden' : '') + '>Cc/Bcc</button></label>' +
      '<label class="wm-c-row" data-row="cc"' + (cc || bcc ? '' : ' hidden') + '><span>Cc</span><input name="cc" data-addr value="' + esc(cc) + '" translate="no"></label>' +
      '<label class="wm-c-row" data-row="bcc"' + (cc || bcc ? '' : ' hidden') + '><span>Bcc</span><input name="bcc" data-addr value="' + esc(bcc) + '" translate="no"></label>' +
      '<label class="wm-c-row"><span>Subject</span><input name="subject" value="' + esc(subj) + '" translate="no"></label>' +
      '<label class="wm-c-row wm-c-tpl" hidden><span>Template</span><select name="template"><option value="">' + esc(T('No template')) + '</option></select><button type="button" class="btn btn-ghost btn-sm" data-c-preview hidden>' + App.icon('eye') + '<span class="wm-lbl">' + esc(T('Preview')) + '</span></button></label>' +
      '<div class="wm-rte"><div class="rte-bar">' + [['bold', '<b>B</b>', 'Bold'], ['italic', '<i>I</i>', 'Italic'], ['underline', '<u>U</u>', 'Underline'], ['insertUnorderedList', '•', 'List'], ['insertOrderedList', '1.', 'Numbered list'], ['formatBlock:blockquote', '❝', 'Quote'], ['createLink', '🔗', 'Link'], ['removeFormat', '⌫', 'Clear formatting']]
        .map(function (b) { return '<button type="button" data-cmd="' + b[0] + '" title="' + b[2] + '">' + b[1] + '</button>'; }).join('') + '</div><div class="wm-editor" contenteditable="true" translate="no" role="textbox" aria-multiline="true" aria-label="Message"></div></div>' +
      '<div class="wm-c-atts"><div class="wm-c-list"></div><label class="btn btn-sm">' + icon('clip') + 'Attach files<input type="file" multiple hidden></label><small class="muted">Up to 20 MB per file, 25 MB in total. You can also drop files here.</small></div></form>';
    var md = App.modal(title, body, { wide: true, foot: '<button class="btn btn-ghost" data-c="discard" title="Discard">' + App.icon('trash') + '<span class="wm-lbl">Discard</span></button><span class="grow"></span><span class="small muted" data-c-status></span><button class="btn" data-c="draft">' + icon('drafts') + 'Save draft</button><button class="btn btn-red" data-c="send">' + App.icon('send') + 'Send</button>', onClose: function () { document.removeEventListener('keydown', keyC, true); } });
    md.el.querySelector('.modal').classList.add('wm-compose-modal');
    var f = $('form', md.el), ed = $('.wm-editor', md.el);
    App.pictureEditor(ed, function () { dirty = true; });
    // mail templates: the message is sent inside the chosen design (where it has {{message}}, else above its footer)
    var tplSel = $('[name=template]', f), tplRow = $('.wm-c-tpl', f), tplList = [];
    (S.templates ? Promise.resolve(S.templates) : App.api('GET', '/webmail/templates', undefined, { quiet: true }).then(function (r) { return (S.templates = r.templates); })).then(function (list) {
      tplList = list || [];
      if (!tplList.length) return;
      tplSel.innerHTML += tplList.map(function (t) { return '<option value="' + t.id + '">' + esc(t.name) + '</option>'; }).join('');
      tplRow.hidden = false;
    }).catch(function () {});
    tplSel.addEventListener('change', function () {
      var t = tplList.find(function (x) { return String(x.id) === tplSel.value; });
      $('[data-c-preview]', f).hidden = !t;
      var sj = $('[name=subject]', f);
      if (t && t.subject && !sj.value.trim() && t.subject.indexOf('{{') < 0) sj.value = t.subject;
      dirty = true;
    });
    $('[data-c-preview]', f).addEventListener('click', function (e) {
      var fd = new FormData(); fd.append('template_id', tplSel.value); fd.append('html', ed.innerHTML); fd.append('to', $('[name=to]', f).value); fd.append('subject', $('[name=subject]', f).value);
      App.busy(e.currentTarget, App.api('POST', api(fromAcc().id, '/template-preview'), fd).then(function (r) {
        var pm = App.modal(r.subject || T('Preview'), '<iframe class="wm-tpl-preview" sandbox title="Preview"></iframe>', { wide: true, foot: '<button class="btn" data-close>Close</button>' });
        $('iframe', pm.el).srcdoc = r.html;
      }).catch(App.fail));
    });
    var setHtml = function (h) { ed.innerHTML = h; };
    if (mode === 'reply' || mode === 'all' || mode === 'forward') {
      // the original as quoted rich text (the server makes it safe)
      App.api('GET', api(S.acc.id, '/messages/' + m.uid + '?folder=' + encodeURIComponent(S.folder) + '&edit=1&peek=1'), undefined, { quiet: true }).then(function (r) { m.html_quote = r.message.html; build(); }).catch(build);
    } else setHtml(html);
    function build() {
      if (mode === 'forward') {
        var hdr = '<p>---------- ' + esc(T('Forwarded message')) + ' ----------<br>' + esc(T('From')) + ': ' + esc(full(m.from)) + '<br>' + esc(T('Date')) + ': ' + esc(long(m.date)) + '<br>' + esc(T('Subject')) + ': ' + esc(m.subject) + '<br>' + esc(T('To')) + ': ' + esc(m.to.map(full).join(', ')) + '</p>';
        setHtml('<p><br></p>' + sig + (sig ? '<p><br></p>' : '') + hdr + (m.html_quote || '<p>' + esc(m.text || '').replace(/\n/g, '<br>') + '</p>'));
      } else setHtml(quote());
    }
    var dirty = false;
    f.addEventListener('input', function () { dirty = true; });
    $('[data-ccbcc]', f).addEventListener('click', function () { this.hidden = true; $$('[data-row]', f).forEach(function (x) { x.hidden = false; }); $('[name=cc]', f).focus(); });
    $('.rte-bar', f).addEventListener('mousedown', function (e) {
      var b = e.target.closest('[data-cmd]'); if (!b) return;
      e.preventDefault(); ed.focus();
      var c = b.getAttribute('data-cmd');
      if (c === 'createLink') { var range = window.getSelection().rangeCount ? window.getSelection().getRangeAt(0).cloneRange() : null; return App.linkDialog(null, { noLabel: true }).then(function (r) { if (!r || !r.url) return; ed.focus(); if (range) { var sl = window.getSelection(); sl.removeAllRanges(); sl.addRange(range); } document.execCommand('createLink', false, r.url); dirty = true; }); }
      if (c.indexOf('formatBlock:') === 0) document.execCommand('formatBlock', false, c.split(':')[1]); else document.execCommand(c, false, null);
      dirty = true;
    });
    // attachments
    var list = $('.wm-c-list', f);
    function drawAtts() {
      list.innerHTML = (source ? source.atts.filter(function (a) { return keep.indexOf(a.index) >= 0; }).map(function (a) { return '<span class="wm-chip">' + icon('clip') + '<span translate="no">' + esc(a.filename) + '</span><small>' + kb(a.size) + '</small><button type="button" class="icon-btn" data-keep="' + a.index + '" title="Remove">' + App.icon('x') + '</button></span>'; }).join('') : '') +
        files.map(function (x, i) { return '<span class="wm-chip">' + icon('clip') + '<span translate="no">' + esc(x.name) + '</span><small>' + kb(x.size) + '</small><button type="button" class="icon-btn" data-file="' + i + '" title="Remove">' + App.icon('x') + '</button></span>'; }).join('');
    }
    list.addEventListener('click', function (e) {
      var k = e.target.closest('[data-keep]'), x = e.target.closest('[data-file]');
      if (k) { keep = keep.filter(function (i) { return i !== +k.getAttribute('data-keep'); }); drawAtts(); dirty = true; }
      if (x) { files.splice(+x.getAttribute('data-file'), 1); drawAtts(); dirty = true; }
    });
    var addFiles = function (fl) {
      Array.prototype.forEach.call(fl || [], function (x) { if (x.size > 20 * 1048576) App.toast(T('{} is larger than 20 MB', x.name), 'err'); else files.push(x); });
      drawAtts(); dirty = true;
    };
    $('input[type=file]', f).addEventListener('change', function () { addFiles(this.files); this.value = ''; });
    md.el.addEventListener('dragover', function (e) { if (App.dragHasFiles && App.dragHasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; md.el.classList.add('wm-drop'); } });
    md.el.addEventListener('dragleave', function (e) { if (e.target === md.el) md.el.classList.remove('wm-drop'); });
    md.el.addEventListener('drop', function (e) { if (App.dragHasFiles && App.dragHasFiles(e)) { e.preventDefault(); md.el.classList.remove('wm-drop'); addFiles(e.dataTransfer.files); } });
    drawAtts();
    addressSuggest(f);
    // send and save
    function payload() {
      var fd = new FormData();
      ['to', 'cc', 'bcc', 'subject'].forEach(function (k) { fd.append(k, $('[name=' + k + ']', f).value); });
      fd.append('html', ed.innerHTML);
      if (tplSel.value) fd.append('template_id', tplSel.value);
      if (reply) { fd.append('reply_uid', reply.uid); fd.append('reply_folder', reply.folder); }
      fd.append('mode', mode);
      if (source && keep.length) { fd.append('source_uid', source.uid); fd.append('source_folder', source.folder); fd.append('source_attachments', keep.join(',')); }
      if (draftUid) fd.append('draft_uid', draftUid);
      files.forEach(function (x) { fd.append('files', x, x.name); });
      return fd;
    }
    var fromAcc = function () { var s = $('[name=from]', f); return s ? S.accounts.find(function (a) { return String(a.id) === s.value; }) : acc; };
    var busy = false;
    function act(kind) {
      if (busy) return;
      if (kind === 'send' && !$('[name=to]', f).value.trim() && !$('[name=cc]', f).value.trim() && !$('[name=bcc]', f).value.trim()) { App.toast(T('Add at least one recipient'), 'err'); $('[name=to]', f).focus(); return; }
      if (kind === 'send' && !$('[name=subject]', f).value.trim() && !window.confirm(T('Send this message without a subject?'))) return;
      busy = true;
      var st = $('[data-c-status]', md.el); st.textContent = T(kind === 'send' ? 'Sending…' : 'Saving…');
      $$('[data-c]', md.el).forEach(function (b) { b.disabled = true; });
      var a = fromAcc();
      App.api('POST', api(a.id, kind === 'send' ? '/send' : '/drafts'), payload()).then(function () {
        dirty = false; md.close();
        App.toast(T(kind === 'send' ? 'Message sent' : 'Draft saved'));
        if (a.id === S.acc.id) { loadFolders(S); if (['sent', 'drafts'].indexOf(curRole(S)) >= 0 || mode === 'draft') loadList(S, true); }
      }).catch(function (e) { App.toast(e.message, 'err'); }).finally(function () { busy = false; st.textContent = ''; $$('[data-c]', md.el).forEach(function (b) { b.disabled = false; }); });
    }
    md.el.querySelector('.modal-foot').addEventListener('click', function (e) {
      var b = e.target.closest('[data-c]'); if (!b) return;
      var c = b.getAttribute('data-c');
      if (c === 'discard') { if (!dirty) return md.close(); return App.confirm(T('Discard this message?'), 'Discard', true).then(function (ok) { if (ok) { dirty = false; md.close(); } }); }
      act(c);
    });
    function keyC(e) { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && document.body.contains(md.el)) { e.preventDefault(); act('send'); } }
    document.addEventListener('keydown', keyC, true);
    setTimeout(function () { var t = $('[name=to]', f); if (!t.value) t.focus(); else { ed.focus(); var r = document.createRange(); r.setStart(ed, 0); r.collapse(true); var sl = window.getSelection(); sl.removeAllRanges(); sl.addRange(r); } }, 60);
  }

  // suggestions from addresses used before, for the last address in a field
  function addressSuggest(f) {
    var box = document.createElement('div'); box.className = 'wm-suggest'; box.hidden = true; box.setAttribute('translate', 'no'); f.appendChild(box);
    var cur = null, items = [], idx = -1;
    var last = function (v) { var p = v.split(/[,;]/); return p[p.length - 1].trim(); };
    var put = function (c) {
      var v = cur.value, i = Math.max(v.lastIndexOf(','), v.lastIndexOf(';'));
      cur.value = (i >= 0 ? v.slice(0, i + 1) + ' ' : '') + (c.name ? c.name + ' <' + c.address + '>' : c.address) + ', ';
      box.hidden = true; cur.focus();
    };
    var find = App.debounce(function (input) {
      var q = last(input.value);
      if (q.length < 1) { box.hidden = true; return; }
      App.api('GET', '/webmail/contacts?q=' + encodeURIComponent(q), undefined, { quiet: true }).then(function (r) {
        items = r.contacts; idx = -1;
        if (!items.length || cur !== input) { box.hidden = true; return; }
        var rr = input.getBoundingClientRect(), fr = f.getBoundingClientRect();
        box.style.left = (rr.left - fr.left) + 'px'; box.style.top = (rr.bottom - fr.top + 2) + 'px'; box.style.width = rr.width + 'px';
        box.innerHTML = items.map(function (c, i) { return '<button type="button" data-i="' + i + '"><b>' + esc(c.name || c.address) + '</b>' + (c.name ? '<small>' + esc(c.address) + '</small>' : '') + '</button>'; }).join('');
        box.hidden = false;
      }).catch(function () {});
    }, 150);
    $$('[data-addr]', f).forEach(function (input) {
      input.addEventListener('input', function () { cur = input; find(input); });
      input.addEventListener('keydown', function (e) {
        if (box.hidden) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); idx = (idx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; $$('button', box).forEach(function (b, i) { b.classList.toggle('on', i === idx); }); }
        else if (e.key === 'Enter' && idx >= 0) { e.preventDefault(); put(items[idx]); }
        else if (e.key === 'Escape') { e.stopPropagation(); box.hidden = true; }
      });
      input.addEventListener('blur', function () { setTimeout(function () { box.hidden = true; }, 150); });
    });
    box.addEventListener('mousedown', function (e) { var b = e.target.closest('[data-i]'); if (b) { e.preventDefault(); put(items[+b.getAttribute('data-i')]); } });
  }

  // =========================== mailboxes ===========================
  function firstMailbox(c, r) {
    App.setTitle('Webmail');
    c.innerHTML = '<div class="card wm-first"><div class="wm-first-icon">' + App.icon('inbox') + '</div><h2>Read and send your email here</h2>' +
      '<p class="muted">Add your mailbox: the email address, the password and the mail server. Your mail stays on your mail server; the CMS shows it and sends with it. The password is stored encrypted.</p>' +
      '<button class="btn btn-red" id="wm-add">' + App.icon('plus') + 'Add a mailbox</button></div>';
    $('#wm-add', c).addEventListener('click', function () { accountForm(r, null, function (a) { App.go('#/webmail/' + a.id); }); });
  }
  function settingsView(c) {
    App.setTitle('Mailboxes', '<a class="btn" href="#/webmail">' + App.icon('back') + 'Webmail</a><button class="btn btn-red" id="wm-add">' + App.icon('plus') + 'Add a mailbox</button>');
    function load() {
      return App.api('GET', '/webmail/accounts').then(function (r) {
        var users = {}; (r.users || []).forEach(function (u) { users[u.id] = u.name; });
        var row = function (a, showOwner) {
          return '<tr><td><b translate="no">' + esc(a.name) + '</b><div class="small muted" translate="no">' + esc(a.email) + '</div></td><td class="small" translate="no">' + esc(a.imap_host + ':' + a.imap_port) + '<div class="muted">' + esc(a.smtp_mode === 'site' ? T('Sends with the site’s SMTP server') : (a.smtp_host || a.imap_host) + ':' + a.smtp_port) + '</div></td>' +
            (showOwner ? '<td class="small" translate="no">' + esc(users[a.owner_id] || '–') + (a.shared_with.length ? '<div class="muted">+ ' + esc(a.shared_with.map(function (id) { return users[id] || '?'; }).join(', ')) + '</div>' : '') + '</td>' : '<td class="small">' + (a.owner_id === r.me ? esc(T('Yours')) : esc(T('Shared with you'))) + (a.shared_with.length && a.owner_id === r.me ? '<div class="muted">' + esc(T('Shared with {} other(s)', a.shared_with.length)) + '</div>' : '') + '</td>') +
            '<td class="actions"><a class="btn btn-sm" href="#/webmail/' + a.id + '">' + App.icon('inbox') + 'Open</a>' + (a.can_edit ? '<button class="btn btn-sm" data-edit="' + a.id + '">' + App.icon('edit') + 'Settings</button>' : '') + '</td></tr>';
        };
        c.innerHTML = '<div class="card"><h3 style="margin-top:0">Your mailboxes</h3>' + (r.accounts.length ? '<table class="table"><thead><tr><th>Mailbox</th><th>Server</th><th>Access</th><th></th></tr></thead><tbody>' + r.accounts.map(function (a) { return row(a, false); }).join('') + '</tbody></table>' : '<p class="muted">You have no mailboxes yet.</p>') + '</div>' +
          (r.manage ? '<div class="card" style="margin-top:1rem"><h3 style="margin-top:0">All mailboxes</h3><p class="small muted">As a manager you set up and share mailboxes for others. You only read the ones that are yours or shared with you.</p>' +
            (r.all.length ? '<table class="table"><thead><tr><th>Mailbox</th><th>Server</th><th>User</th><th></th></tr></thead><tbody>' + r.all.map(function (a) { return row(a, true).replace(/<a class="btn btn-sm" href="#\/webmail\/\d+">[\s\S]*?<\/a>/, a.can_open ? '$&' : ''); }).join('') + '</tbody></table>' : '<p class="muted">No mailboxes yet.</p>') + '</div>' : '') +
          '<p class="small muted wm-keys" style="margin-top:1rem"><span>Keyboard in Webmail:</span> ' + [['c', 'write'], ['r', 'reply'], ['a', 'reply all'], ['f', 'forward'], ['j / k', 'next/previous'], ['s', 'flag'], ['u', 'unread'], ['Delete', 'delete'], ['/', 'search'], ['Ctrl + Enter', 'send']]
            .map(function (k) { return '<kbd translate="no">' + k[0] + '</kbd> <span>' + k[1] + '</span>'; }).join(' · ') + '</p>';
        c.onclick = function (e) { var b = e.target.closest('[data-edit]'); if (!b) return; var a = (r.all || r.accounts).find(function (x) { return String(x.id) === b.getAttribute('data-edit'); }); accountForm(r, a, load); };
        $('#wm-add').onclick = function () { accountForm(r, null, load); };
      });
    }
    return load();
  }

  function accountForm(r, a, done) {
    var d = r.defaults || {}, edit = !!a;
    a = a || { name: '', email: '', from_name: d.from_name || App.user.name || '', imap_host: d.imap_host || '', imap_port: d.imap_port || 993, imap_secure: d.imap_secure !== false, imap_user: '', smtp_mode: d.smtp_mode || 'own', smtp_host: d.smtp_host || '', smtp_port: d.smtp_port || 587, smtp_security: d.smtp_security || 'starttls', smtp_user: '', signature: '', notify: true, save_sent: true, allow_self_signed: false, owner_id: r.me, shared_with: [] };
    var sec = a.imap_secure ? 'tls' : (+a.imap_port === 143 ? 'starttls' : 'none');
    var opt = function (list, v) { return list.map(function (o) { return '<option value="' + o[0] + '"' + (String(o[0]) === String(v) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join(''); };
    var html = '<form class="form wm-acc-form" autocomplete="off">' +
      '<fieldset><legend>Mailbox</legend><div class="grid2"><label class="field"><span>Email address</span><input name="email" type="email" required value="' + esc(a.email) + '" translate="no"></label><label class="field"><span>Name in the CMS</span><input name="name" value="' + esc(a.name) + '" placeholder="e.g. Info or Personal" translate="no"></label></div>' +
      '<label class="field"><span>Your name (shown to the people you write to)</span><input name="from_name" value="' + esc(a.from_name) + '" translate="no"></label></fieldset>' +
      '<fieldset><legend>Incoming mail (IMAP)</legend><div class="grid3"><label class="field"><span>Server</span><input name="imap_host" required value="' + esc(a.imap_host) + '" placeholder="mail.example.com" translate="no"></label><label class="field"><span>Security</span><select name="imap_sec">' + opt([['tls', 'SSL/TLS'], ['starttls', 'STARTTLS'], ['none', 'None (only on this server)']], sec) + '</select></label><label class="field"><span>Port</span><input name="imap_port" type="number" min="1" max="65535" value="' + esc(a.imap_port) + '"></label></div>' +
      '<div class="grid2"><label class="field"><span>User name</span><input name="imap_user" value="' + esc(a.imap_user) + '" placeholder="Usually the email address" translate="no"></label><label class="field"><span>Password</span><input name="imap_pass" type="password" autocomplete="new-password"' + (edit ? ' placeholder="•••••• (stored; leave empty to keep)"' : ' required') + '></label></div></fieldset>' +
      '<fieldset><legend>Outgoing mail (SMTP)</legend><label class="field"><span>Send with</span><select name="smtp_mode">' + opt([['own', 'This mailbox’s own SMTP server'], ['site', 'The site’s SMTP server (Mail → SMTP settings)' + (d.site_smtp ? ': ' + d.site_smtp : '')]], a.smtp_mode) + '</select></label>' +
      '<div data-own><div class="grid3"><label class="field"><span>Server</span><input name="smtp_host" value="' + esc(a.smtp_host) + '" placeholder="The same as incoming" translate="no"></label><label class="field"><span>Security</span><select name="smtp_security">' + opt([['starttls', 'STARTTLS'], ['tls', 'SSL/TLS'], ['none', 'None (only on this server)']], a.smtp_security) + '</select></label><label class="field"><span>Port</span><input name="smtp_port" type="number" min="1" max="65535" value="' + esc(a.smtp_port) + '"></label></div>' +
      '<div class="grid2"><label class="field"><span>User name</span><input name="smtp_user" value="' + esc(a.smtp_user) + '" placeholder="The same as incoming" translate="no"></label><label class="field"><span>Password</span><input name="smtp_pass" type="password" autocomplete="new-password" placeholder="' + (a.has_smtp_pass ? '•••••• (stored; leave empty to keep)' : 'The same as incoming') + '"></label></div></div></fieldset>' +
      '<fieldset><legend>Writing and notifications</legend><label class="field"><span>Signature</span><div class="wm-sig" contenteditable="true" translate="no">' + (a.signature || '') + '</div><small>Added under new messages and replies.</small></label>' +
      '<label class="check"><input type="checkbox" name="notify"' + (a.notify ? ' checked' : '') + '><span>Notify me of new email (the bell at the top)</span></label>' +
      '<label class="check"><input type="checkbox" name="save_sent"' + (a.save_sent ? ' checked' : '') + '><span>Keep a copy of sent messages in the Sent folder</span></label>' +
      '<label class="check"><input type="checkbox" name="allow_self_signed"' + (a.allow_self_signed ? ' checked' : '') + '><span>Accept a self-signed certificate (only for your own mail server)</span></label></fieldset>' +
      (r.manage ? '<fieldset><legend>Access</legend><label class="field"><span>Belongs to</span><select name="owner_id" translate="no">' + opt((r.users || []).map(function (u) { return [u.id, u.name + ' (' + u.email + ')']; }), a.owner_id) + '</select></label>' +
        '<div class="field"><span>Shared with</span><div class="wm-share" translate="no">' + (r.users || []).map(function (u) { return '<label class="check"><input type="checkbox" name="share" value="' + u.id + '"' + (a.shared_with.indexOf(u.id) >= 0 ? ' checked' : '') + '><span>' + esc(u.name) + ' <small class="muted">' + esc(u.email) + '</small></span></label>'; }).join('') + '</div><small>People it is shared with can read and send with it, but not change these settings.</small></div></fieldset>' : '') +
      '<div class="wm-test" data-test hidden></div></form>';
    var md = App.modal(edit ? T('Mailbox: {}', a.name) : 'Add a mailbox', html, { wide: true, foot: (edit ? '<button class="btn btn-danger" data-a="del" title="Remove">' + App.icon('trash') + '<span class="wm-lbl">Remove</span></button>' : '') + '<span class="grow"></span><button class="btn" data-a="test">' + App.icon('check') + 'Test the connection</button><button class="btn btn-red" data-a="save">Save</button>' });
    md.el.querySelector('.modal').classList.add('wm-acc-modal');
    var f = $('form', md.el);
    App.pictureEditor($('.wm-sig', f));   // a logo in the signature
    var own = function () { $('[data-own]', f).hidden = f.smtp_mode.value !== 'own'; };
    f.smtp_mode.addEventListener('change', own); own();
    f.imap_sec.addEventListener('change', function () { var p = { tls: 993, starttls: 143, none: 143 }[f.imap_sec.value]; if ([993, 143].indexOf(+f.imap_port.value) >= 0 || !f.imap_port.value) f.imap_port.value = p; });
    f.smtp_security.addEventListener('change', function () { var p = { tls: 465, starttls: 587, none: 25 }[f.smtp_security.value]; if ([465, 587, 25].indexOf(+f.smtp_port.value) >= 0 || !f.smtp_port.value) f.smtp_port.value = p; });
    f.email.addEventListener('change', function () {
      var e = f.email.value.trim(), dom = e.split('@')[1];
      if (!f.name.value) f.name.value = e;
      if (!f.imap_host.value && dom) f.imap_host.value = 'mail.' + dom;
    });
    var values = function () {
      var v = { email: f.email.value.trim(), name: f.name.value.trim(), from_name: f.from_name.value.trim(), imap_host: f.imap_host.value.trim(), imap_port: +f.imap_port.value, imap_secure: f.imap_sec.value === 'tls',
        imap_user: f.imap_user.value.trim() || f.email.value.trim(), smtp_mode: f.smtp_mode.value, smtp_host: f.smtp_host.value.trim(), smtp_port: +f.smtp_port.value, smtp_security: f.smtp_security.value, smtp_user: f.smtp_user.value.trim(),
        signature: $('.wm-sig', f).innerHTML, notify: f.notify.checked, save_sent: f.save_sent.checked, allow_self_signed: f.allow_self_signed.checked };
      if (f.imap_pass.value) v.imap_pass = f.imap_pass.value;
      if (f.smtp_pass.value) v.smtp_pass = f.smtp_pass.value;
      if (r.manage) { v.owner_id = +f.owner_id.value; v.shared_with = $$('[name=share]:checked', f).map(function (x) { return +x.value; }); }
      if (edit) v.id = a.id;
      return v;
    };
    md.el.querySelector('.modal-foot').addEventListener('click', function (e) {
      var b = e.target.closest('[data-a]'); if (!b) return;
      var act = b.getAttribute('data-a');
      if (act === 'del') return App.confirm(T('Remove the mailbox “{}” from the CMS? Your mail stays on the mail server.', a.name), 'Remove', true).then(function (ok) { if (ok) App.api('DELETE', '/webmail/accounts/' + a.id).then(function () { md.close(); App.toast(T('Mailbox removed')); done(); }).catch(App.fail); });
      if (!f.reportValidity()) return;
      var out = $('[data-test]', f);
      b.disabled = true;
      if (act === 'test') {
        out.hidden = false; out.className = 'wm-test'; out.innerHTML = '<span class="spin"></span> <span>' + esc(T('Connecting…')) + '</span>';
        return App.api('POST', '/webmail/accounts/test', values()).then(function (t) {
          out.className = 'wm-test ' + (t.smtp && !t.smtp.ok ? 'warn' : 'ok');
          out.innerHTML = '<div>' + App.icon('check') + ' <span>' + esc(T('Incoming mail works: {} folders, {} messages in the inbox ({} unread).', t.imap.folders, t.imap.messages == null ? '?' : t.imap.messages, t.imap.unseen == null ? '?' : t.imap.unseen)) + '</span></div>' +
            (t.smtp ? '<div>' + (t.smtp.ok ? App.icon('check') + ' <span>' + esc(T('Outgoing mail works.')) + '</span>' : App.icon('alert') + ' <span>' + esc(T('Outgoing mail does not work yet:')) + '</span> <span>' + esc(t.smtp.error) + '</span>') + '</div>' : '');
        }).catch(function (e2) { out.className = 'wm-test err'; out.innerHTML = App.icon('alert') + ' <span>' + esc(e2.message) + '</span>'; }).finally(function () { b.disabled = false; });
      }
      App.api(edit ? 'PUT' : 'POST', edit ? '/webmail/accounts/' + a.id : '/webmail/accounts', values()).then(function (res) { md.close(); App.toast(T('Saved')); done(res.account); })
        .catch(function (e2) { out.hidden = false; out.className = 'wm-test err'; out.innerHTML = App.icon('alert') + ' <span>' + esc(e2.message) + '</span>'; }).finally(function () { b.disabled = false; });
    });
  }
})();
