// HemWeb CMS: newsletter admin screens. Campaigns (design in the email designer, test, send now or later, progress)
// and Subscribers (lists, add with or without the confirmation mail, import and export).
(function () {
  'use strict';
  var App = window.App, V = App.views, $ = App.$, $$ = App.$$, esc = App.esc, I = App.icon;
  var chip = function (t, k) { return '<span class="chip ' + (k || '') + '">' + esc(App.t(t)) + '</span>'; };
  var TONE = { draft: '', scheduled: 'info', sending: 'warn', paused: 'warn', sent: 'ok', canceled: 'red', subscribed: 'ok', pending: 'warn', unsubscribed: '' };
  var LABEL = { draft: 'Draft', scheduled: 'Scheduled', sending: 'Sending', paused: 'Paused', sent: 'Sent', canceled: 'Cancelled', subscribed: 'Subscribed', pending: 'Waiting for confirmation', unsubscribed: 'Unsubscribed' };
  var lists = function () { return App.api('GET', '/newsletter/lists').then(function (r) { return r.lists; }); };
  var checks = function (all, on, name) {
    return '<div class="nl-checks">' + all.map(function (l) { return '<label class="check"><input type="checkbox" name="' + (name || 'lists') + '" value="' + l.id + '"' + (on.indexOf(l.id) >= 0 ? ' checked' : '') + '> <span>' + esc(l.name) + '</span>' + (l.subscribers != null ? ' <small class="muted">' + l.subscribers + '</small>' : '') + '</label>'; }).join('') + '</div>';
  };
  var picked = function (root, name) { return $$('input[name="' + (name || 'lists') + '"]:checked', root).map(function (i) { return +i.value; }); };

  // =========================== Campaigns ===========================
  V.campaigns = { title: 'Campaigns', render: function (c, id) {
    if (id && typeof id !== 'object') return detail(c, +id);
    App.setTitle('Campaigns', '<button class="btn btn-red" id="nl-new">' + I('plus') + 'New campaign</button>');
    var load = function () {
      return App.api('GET', '/newsletter/campaigns').then(function (r) {
        var cs = r.campaigns, s = r.settings;
        c.innerHTML = (cs.length ? '<table class="table"><thead><tr><th>Campaign</th><th>Status</th><th>Sent</th><th>Unsubscribed</th><th>Date</th></tr></thead><tbody>' + cs.map(function (x) {
          var when = x.finished_at || x.started_at || x.scheduled_at || x.created_at;
          return '<tr data-id="' + x.id + '" style="cursor:pointer"><td><b>' + esc(x.name) + '</b><div class="small muted" translate="no">' + esc(x.subject) + '</div></td><td>' + chip(LABEL[x.status] || x.status, TONE[x.status]) + '</td>' +
            '<td>' + (x.stats.total ? x.stats.sent + ' / ' + x.stats.total + (x.stats.failed ? ' <span class="small red-text">' + esc(App.t('{} failed', x.stats.failed)) + '</span>' : '') : '–') + '</td><td>' + (x.stats.unsubscribed || '–') + '</td><td class="small">' + esc(App.date(when)) + '</td></tr>';
        }).join('') + '</tbody></table>' : '<div class="card empty"><p>' + esc(App.t('No campaigns yet. A campaign is a newsletter you design in the email designer and send to one or more lists.')) + '</p></div>') +
          '<div class="card form nl-settings"><h3>' + esc(App.t('Sending')) + '</h3><div class="grid-3">' +
          '<label class="field"><span>' + esc(App.t('Sender name (optional)')) + '</span><input data-s="from_name" value="' + esc(s.from_name) + '"></label>' +
          '<label class="field"><span>' + esc(App.t('Replies go to (optional)')) + '</span><input data-s="reply_to" type="email" value="' + esc(s.reply_to) + '"></label>' +
          '<label class="field"><span>' + esc(App.t('Emails per minute')) + '</span><input data-s="rate_per_minute" inputmode="numeric" value="' + esc(s.rate_per_minute) + '"><small>' + esc(App.t('Ask your mail provider how many it allows.')) + '</small></label></div>' +
          '<p class="small muted">' + esc(App.t('Campaigns are sent through the SMTP settings under Mail, with an unsubscribe link and the unsubscribe button mail programs show.')) + '</p><div class="row"><button class="btn btn-sm btn-red" data-s-save>Save</button></div></div>';
      });
    };
    c.addEventListener('click', function (e) {
      var tr = e.target.closest('tr[data-id]'); if (tr) return App.go('#/campaigns/' + tr.getAttribute('data-id'));
      var b = e.target.closest('[data-s-save]');
      if (b) { var body = {}; $$('[data-s]', c).forEach(function (i) { body[i.getAttribute('data-s')] = i.value; }); App.busy(b, App.api('PUT', '/newsletter/settings', body).then(function () { App.toast('Saved'); }).catch(App.fail)); }
    });
    $('#nl-new').addEventListener('click', function () {
      Promise.all([lists(), App.api('GET', '/mail/templates').catch(function () { return { templates: [] }; })]).then(function (r) {
        var all = r[0], tpls = r[1].templates.filter(function (t) { return !t.system; });
        var m = App.modal(App.t('New campaign'), '<form class="form"><label class="field"><span>' + esc(App.t('Name (only for you)')) + '</span><input name="name" required placeholder="' + esc(App.t('News March')) + '"></label>' +
          '<label class="field"><span>' + esc(App.t('Subject')) + '</span><input name="subject" required></label>' +
          '<div class="field"><span>' + esc(App.t('Send to')) + '</span>' + checks(all, all.filter(function (l) { return l.is_default; }).map(function (l) { return l.id; })) + '</div>' +
          (tpls.length ? '<label class="field"><span>' + esc(App.t('Start from')) + '</span><select name="copy_from"><option value="">' + esc(App.t('A simple newsletter')) + '</option>' + tpls.map(function (t) { return '<option value="' + t.id + '">' + esc(t.name) + '</option>'; }).join('') + '</select></label>' : '') + '</form>',
          { foot: '<button class="btn" data-close>Cancel</button><button class="btn btn-red" data-ok>' + esc(App.t('Create and design')) + '</button>' });
        $('[data-ok]', m.el).addEventListener('click', function (e) {
          var f = $('form', m.el); if (!f.reportValidity()) return;
          var cf = $('[name=copy_from]', f);
          App.busy(e.currentTarget, App.api('POST', '/newsletter/campaigns', { name: $('[name=name]', f).value, subject: $('[name=subject]', f).value, list_ids: picked(f), copy_from: cf && cf.value ? +cf.value : undefined })
            .then(function (x) { m.close(); App.go('#/edit/mail/' + x.campaign.template_id); }).catch(App.fail));
        });
      });
    });
    return load();
  } };

  function detail(c, id) {
    var timer = null;
    App.onLeave && App.onLeave(function () { clearTimeout(timer); });
    function load() {
      clearTimeout(timer);
      return Promise.all([App.api('GET', '/newsletter/campaigns/' + id), lists()]).then(function (r) {
        var x = r[0].campaign, n = r[0].audience, all = r[1], st = x.stats;
        var open = ['draft', 'scheduled'].indexOf(x.status) >= 0, pct = st.total ? Math.round(100 * (st.sent + st.failed) / st.total) : 0;
        App.setTitle(x.name, '<a class="btn" href="#/campaigns">' + I('back') + 'Campaigns</a>');
        c.innerHTML = '<div class="nl-camp"><div class="stack">' +
          '<div class="card form"><div class="row nl-head">' + chip(LABEL[x.status] || x.status, TONE[x.status]) + (x.scheduled_at && x.status === 'scheduled' ? ' <span class="small">' + esc(App.t('Goes out on {}', App.date(x.scheduled_at.replace(' ', 'T') + 'Z'))) + '</span>' : '') + '</div>' +
          '<label class="field"><span>' + esc(App.t('Name (only for you)')) + '</span><input data-f="name" value="' + esc(x.name) + '"></label>' +
          '<label class="field"><span>' + esc(App.t('Subject')) + '</span><input data-f="subject" value="' + esc(x.subject) + '"' + (open ? '' : ' disabled') + ' translate="no"><small>' + esc(App.t('You can use {{subscriber.first_name}} in the subject.')) + '</small></label>' +
          '<label class="field"><span>' + esc(App.t('Preview text (optional)')) + '</span><input data-f="preheader" value="' + esc(x.preheader) + '"' + (open ? '' : ' disabled') + ' translate="no"><small>' + esc(App.t('Shown after the subject in most inboxes.')) + '</small></label>' +
          '<div class="field"><span>' + esc(App.t('Send to')) + '</span>' + checks(all, x.list_ids) + '<small>' + esc(App.t('{} subscribers will receive it.', n)) + '</small></div>' +
          '<div class="row"><button class="btn btn-red btn-sm" data-a="save">Save</button><a class="btn btn-sm" href="#/edit/mail/' + x.template_id + '">' + I('edit') + esc(App.t('Design the email')) + '</a></div></div>' +
          (st.total ? '<div class="card"><h3>' + esc(App.t('Progress')) + '</h3><div class="nl-bar"><span style="width:' + pct + '%"></span></div><p class="small">' + esc(App.t('{} of {} sent', st.sent, st.total)) + (st.failed ? ' · <span class="red-text">' + esc(App.t('{} failed', st.failed)) + '</span>' : '') + (st.unsubscribed ? ' · ' + esc(App.t('{} unsubscribed', st.unsubscribed)) : '') + '</p>' +
            (r[0].failures.length ? '<details><summary class="small">' + esc(App.t('Show what failed')) + '</summary><table class="table"><tbody>' + r[0].failures.map(function (f) { return '<tr><td translate="no">' + esc(f.email) + '</td><td class="small" translate="no">' + esc(f.error) + '</td></tr>'; }).join('') + '</tbody></table></details>' : '') + '</div>' : '') +
          '<div class="card form"><h3>' + esc(App.t('Send')) + '</h3>' +
          '<div class="row nl-test"><input data-test type="email" value="' + esc(App.user.email || '') + '" translate="no"><button class="btn btn-sm" data-a="test">' + I('send') + esc(App.t('Send a test')) + '</button></div>' +
          (open ? '<div class="row nl-send"><button class="btn btn-red" data-a="send">' + I('send') + esc(App.t('Send now')) + '</button><span class="muted small">' + esc(App.t('or')) + '</span><input type="datetime-local" data-at><button class="btn" data-a="schedule">' + esc(App.t('Schedule')) + '</button>' + (x.status === 'scheduled' ? '<button class="btn btn-ghost" data-a="unschedule">' + esc(App.t('Back to draft')) + '</button>' : '') + '</div>' : '') +
          (x.status === 'sending' ? '<div class="row"><button class="btn" data-a="pause">' + esc(App.t('Pause')) + '</button><button class="btn btn-ghost" data-a="cancel">' + esc(App.t('Stop sending')) + '</button></div>' : '') +
          (x.status === 'paused' ? '<div class="row"><button class="btn btn-red" data-a="resume">' + esc(App.t('Continue sending')) + '</button><button class="btn btn-ghost" data-a="cancel">' + esc(App.t('Stop sending')) + '</button></div>' : '') +
          '<div class="row nl-more"><button class="btn btn-sm btn-ghost" data-a="duplicate">' + I('copy') + esc(App.t('Make a copy')) + '</button>' + (['sending', 'scheduled'].indexOf(x.status) < 0 ? '<button class="btn btn-sm btn-ghost" data-a="delete">' + I('trash') + esc(App.t('Delete')) + '</button>' : '') + '</div></div>' +
          '</div><div class="card nl-preview"><div class="row"><h3>' + esc(App.t('Preview')) + '</h3><span class="grow"></span><a class="btn btn-sm" href="#/edit/mail/' + x.template_id + '">' + I('edit') + esc(App.t('Design')) + '</a></div><iframe title="Preview" src="/admin/mail-preview/' + x.template_id + '?t=' + Date.now() + '" sandbox="allow-same-origin"></iframe></div></div>';
        if (x.status === 'sending' || x.status === 'scheduled') timer = setTimeout(function () { if (document.body.contains(c) && App.route && App.route.name === 'campaigns') load(); }, 3000);
      });
    }
    c.addEventListener('click', function (e) {
      var b = e.target.closest('[data-a]'); if (!b) return;
      var a = b.getAttribute('data-a'), again = function () { return load(); };
      var post = function (p, body) { return App.api('POST', '/newsletter/campaigns/' + id + p, body); };
      if (a === 'save') {
        var body = { list_ids: picked(c) }; $$('[data-f]', c).forEach(function (i) { if (!i.disabled) body[i.getAttribute('data-f')] = i.value; });
        return App.busy(b, App.api('PUT', '/newsletter/campaigns/' + id, body).then(function () { App.toast('Saved'); return again(); }).catch(App.fail));
      }
      if (a === 'test') return App.busy(b, post('/test', { to: $('[data-test]', c).value }).then(function (r) { App.toast(r.status === 'sent' ? App.t('Test sent') : App.t('SMTP is not set up: the test is in the mail log')); }).catch(App.fail));
      if (a === 'send') return App.confirm(App.t('Send this campaign now? This cannot be undone.'), App.t('Send now')).then(function (ok) { if (ok) App.busy(b, post('/send', {}).then(again).catch(App.fail)); });
      if (a === 'schedule') {
        var at = $('[data-at]', c).value; if (!at) { App.toast(App.t('Choose a date and time'), 'err'); return; }
        return App.busy(b, post('/send', { at: new Date(at).toISOString() }).then(again).catch(App.fail));
      }
      if (['pause', 'resume', 'cancel', 'unschedule'].indexOf(a) >= 0) return App.busy(b, post('/' + a, {}).then(again).catch(App.fail));
      if (a === 'duplicate') return App.busy(b, post('/duplicate', {}).then(function (r) { App.go('#/campaigns/' + r.campaign.id); }).catch(App.fail));
      if (a === 'delete') return App.confirm(App.t('Delete this campaign?'), App.t('Delete'), true).then(function (ok) { if (ok) App.api('DELETE', '/newsletter/campaigns/' + id).then(function () { App.go('#/campaigns'); }).catch(App.fail); });
    });
    return load();
  }

  // =========================== Subscribers ===========================
  V.subscribers = { title: 'Subscribers', render: function (c) {
    var q = '', status = '', list = '', all = [];
    App.setTitle('Subscribers', '<button class="btn btn-red" id="nl-add">' + I('plus') + 'Add</button>');
    c.innerHTML = '<div class="row nl-filter"><input type="search" id="nl-q" placeholder="' + esc(App.t('Search by name or email')) + '"><select id="nl-status"><option value="">' + esc(App.t('Everyone')) + '</option>' + ['subscribed', 'pending', 'unsubscribed'].map(function (s) { return '<option value="' + s + '">' + esc(App.t(LABEL[s])) + '</option>'; }).join('') + '</select><select id="nl-list"></select><span class="grow"></span>' +
      '<button class="btn btn-sm" id="nl-lists">' + I('list') + esc(App.t('Lists')) + '</button><button class="btn btn-sm" id="nl-import">' + I('upload') + esc(App.t('Import')) + '</button><a class="btn btn-sm" href="/admin/api/newsletter/export.csv" download>' + I('download') + esc(App.t('Export')) + '</a></div>' +
      '<p class="small muted nl-counts" id="nl-counts"></p><div id="nl-table"></div>';
    function load() {
      return Promise.all([App.api('GET', '/newsletter/subscribers?q=' + encodeURIComponent(q) + '&status=' + status + '&list=' + list), lists()]).then(function (r) {
        all = r[1];
        var sel = $('#nl-list', c); sel.innerHTML = '<option value="">' + esc(App.t('All lists')) + '</option>' + all.map(function (l) { return '<option value="' + l.id + '"' + (String(l.id) === list ? ' selected' : '') + '>' + esc(l.name) + '</option>'; }).join('');
        var ct = r[0].counts;
        $('#nl-counts', c).textContent = App.t('{} subscribed · {} waiting · {} unsubscribed', ct.subscribed || 0, ct.pending || 0, ct.unsubscribed || 0);
        var name = function (id) { var l = all.find(function (x) { return x.id === id; }); return l ? l.name : ''; };
        var subs = r[0].subscribers;
        $('#nl-table', c).innerHTML = subs.length ? '<table class="table"><thead><tr><th>Subscriber</th><th>Status</th><th>Lists</th><th>Since</th><th class="actions"></th></tr></thead><tbody>' + subs.map(function (s) {
          return '<tr data-id="' + s.id + '"><td translate="no"><b>' + esc(s.email) + '</b>' + (s.name ? '<div class="small muted">' + esc(s.name) + '</div>' : '') + '</td><td>' + chip(LABEL[s.status], TONE[s.status]) + '<div class="small muted">' + esc(s.source) + '</div></td>' +
            '<td class="small">' + esc(s.lists.map(name).filter(Boolean).join(', ')) + '</td><td class="small">' + esc(App.date(s.created_at)) + '</td>' +
            '<td class="actions"><button class="icon-btn" data-edit="' + s.id + '" title="Edit">' + I('edit') + '</button>' + (s.status === 'pending' ? '<button class="icon-btn" data-again="' + s.id + '" title="' + esc(App.t('Send the confirmation mail again')) + '">' + I('send') + '</button>' : '') + '<button class="icon-btn" data-del="' + s.id + '" title="Delete">' + I('trash') + '</button></td></tr>';
        }).join('') + '</tbody></table>' : '<div class="card empty"><p>' + esc(App.t(q || status || list ? 'No subscribers match.' : 'No subscribers yet. Add the Newsletter sign-up block to a page, or import a list of people who gave permission.')) + '</p></div>';
        c._subs = subs;
      });
    }
    var tmo;
    $('#nl-q', c).addEventListener('input', function (e) { clearTimeout(tmo); tmo = setTimeout(function () { q = e.target.value; load(); }, 250); });
    $('#nl-status', c).addEventListener('change', function (e) { status = e.target.value; load(); });
    $('#nl-list', c).addEventListener('change', function (e) { list = e.target.value; load(); });
    $('#nl-add').addEventListener('click', function () {
      var m = App.modal(App.t('Add a subscriber'), '<form class="form"><label class="field"><span>Email</span><input name="email" type="email" required translate="no"></label><label class="field"><span>Name (optional)</span><input name="name" translate="no"></label>' +
        '<div class="field"><span>' + esc(App.t('Lists')) + '</span>' + checks(all, all.filter(function (l) { return l.is_default; }).map(function (l) { return l.id; })) + '</div>' +
        '<label class="switch field"><input type="checkbox" name="confirmed">' + esc(App.t('This person gave permission (otherwise they get a mail to confirm)')) + '</label></form>',
        { foot: '<button class="btn" data-close>Cancel</button><button class="btn btn-red" data-ok>Add</button>' });
      $('[data-ok]', m.el).addEventListener('click', function (e) {
        var f = $('form', m.el); if (!f.reportValidity()) return;
        App.busy(e.currentTarget, App.api('POST', '/newsletter/subscribers', { email: $('[name=email]', f).value, name: $('[name=name]', f).value, lists: picked(f), confirmed: $('[name=confirmed]', f).checked }).then(function () { m.close(); App.toast('Added'); load(); }).catch(App.fail));
      });
    });
    $('#nl-import').addEventListener('click', function () {
      var m = App.modal(App.t('Import subscribers'), '<form class="form"><label class="field"><span>' + esc(App.t('One per line: email, name')) + '</span><textarea name="csv" rows="8" translate="no" placeholder="sanne@example.com, Sanne de Vries"></textarea><small>' + esc(App.t('Or choose a CSV file:')) + ' <input type="file" accept=".csv,text/csv,text/plain" data-file></small></label>' +
        '<div class="field"><span>' + esc(App.t('Add to')) + '</span>' + checks(all, all.filter(function (l) { return l.is_default; }).map(function (l) { return l.id; })) + '</div>' +
        '<label class="switch field"><input type="checkbox" name="confirmed">' + esc(App.t('Everyone on this list gave permission (otherwise each gets a mail to confirm)')) + '</label><p class="small muted">' + esc(App.t('People who unsubscribed before are never added again.')) + '</p></form>',
        { foot: '<button class="btn" data-close>Cancel</button><button class="btn btn-red" data-ok>Import</button>' });
      $('[data-file]', m.el).addEventListener('change', function (e) { var fl = e.target.files[0]; if (fl) fl.text().then(function (t) { $('[name=csv]', m.el).value = t; }); });
      $('[data-ok]', m.el).addEventListener('click', function (e) {
        var f = $('form', m.el);
        App.busy(e.currentTarget, App.api('POST', '/newsletter/import', { csv: $('[name=csv]', f).value, lists: picked(f), confirmed: $('[name=confirmed]', f).checked }).then(function (r) {
          m.close(); App.toast(App.t('{} added, {} skipped, {} not valid', r.added, r.skipped, r.invalid_count)); load();
        }).catch(App.fail));
      });
    });
    $('#nl-lists').addEventListener('click', function () { manageLists().then(load); });
    c.addEventListener('click', function (e) {
      var ed = e.target.closest('[data-edit]'), ag = e.target.closest('[data-again]'), dl = e.target.closest('[data-del]');
      var s = (ed || ag || dl) && c._subs.find(function (x) { return x.id === +((ed || ag || dl).getAttribute(ed ? 'data-edit' : ag ? 'data-again' : 'data-del')); });
      if (!s) return;
      if (ag) return App.api('POST', '/newsletter/subscribers/' + s.id + '/confirm-again', {}).then(function () { App.toast(App.t('Sent')); }).catch(App.fail);
      if (dl) return App.confirm(App.t('Delete {} for good? To keep a record that they unsubscribed, set them to Unsubscribed instead.', s.email), App.t('Delete'), true).then(function (ok) { if (ok) App.api('DELETE', '/newsletter/subscribers/' + s.id).then(load).catch(App.fail); });
      var m = App.modal(s.email, '<form class="form"><label class="field"><span>Name</span><input name="name" value="' + esc(s.name) + '" translate="no"></label><div class="field"><span>' + esc(App.t('Lists')) + '</span>' + checks(all, s.lists) + '</div>' +
        '<label class="field"><span>Status</span><select name="status">' + ['subscribed', 'pending', 'unsubscribed'].map(function (k) { return '<option value="' + k + '"' + (k === s.status ? ' selected' : '') + (k === 'pending' && s.status !== 'pending' ? ' disabled' : '') + '>' + esc(App.t(LABEL[k])) + '</option>'; }).join('') + '</select></label>' +
        '<label class="switch field" data-perm hidden><input type="checkbox" name="confirmed">' + esc(App.t('This person gave permission again')) + '</label>' +
        '<p class="small muted">' + esc(App.t('Consent')) + ': <span translate="no">' + esc(s.consent_text || '–') + '</span>' + (s.confirmed_at ? ' · ' + esc(App.t('confirmed {}', App.date(s.confirmed_at))) : '') + '</p></form>',
        { foot: '<button class="btn" data-close>Cancel</button><button class="btn btn-red" data-ok>Save</button>' });
      var f = $('form', m.el);
      $('[name=status]', f).addEventListener('change', function (ev) { $('[data-perm]', f).hidden = !(ev.target.value === 'subscribed' && s.status !== 'subscribed'); });
      $('[data-ok]', m.el).addEventListener('click', function (ev) {
        App.busy(ev.currentTarget, App.api('PUT', '/newsletter/subscribers/' + s.id, { name: $('[name=name]', f).value, lists: picked(f), status: $('[name=status]', f).value, confirmed: $('[name=confirmed]', f).checked }).then(function () { m.close(); load(); }).catch(App.fail));
      });
    });
    return load();
  } };

  function manageLists() {
    return new Promise(function (resolve) {
      var m = App.modal(App.t('Lists'), '<div id="nl-lists-body"></div>', { wide: true, foot: '<button class="btn" data-close>Close</button>', onClose: resolve });
      var box = $('#nl-lists-body', m.el);
      function draw() {
        lists().then(function (all) {
          box.innerHTML = '<p class="small muted">' + esc(App.t('A list is a group of subscribers, such as “Newsletter” or “Product news”. Public lists can be chosen in the sign-up block; new subscribers join the default list.')) + '</p>' +
            all.map(function (l) {
              return '<div class="nl-list-row" data-l="' + l.id + '"><input data-k="name" value="' + esc(l.name) + '" translate="no"><input data-k="description" value="' + esc(l.description) + '" placeholder="' + esc(App.t('Description (optional)')) + '" translate="no">' +
                '<label class="check"><input type="checkbox" data-k="public"' + (l.public ? ' checked' : '') + '> ' + esc(App.t('Public')) + '</label><label class="check"><input type="radio" name="nl-def" data-k="is_default"' + (l.is_default ? ' checked' : '') + '> ' + esc(App.t('Default')) + '</label>' +
                '<span class="small muted">' + esc(App.t('{} subscribed', l.subscribers)) + '</span><button class="btn btn-sm" data-save>Save</button><button class="icon-btn" data-delete title="Delete">' + I('trash') + '</button></div>';
            }).join('') + '<div class="row"><button class="btn btn-sm" data-new>' + I('plus') + esc(App.t('New list')) + '</button></div>';
        });
      }
      box.addEventListener('click', function (e) {
        var row = e.target.closest('[data-l]');
        if (e.target.closest('[data-new]')) return App.prompt(App.t('New list'), [{ name: 'name', label: 'Name', required: true }, { name: 'description', label: 'Description (optional)' }], 'Create').then(function (v) { if (v) App.api('POST', '/newsletter/lists', v).then(draw).catch(App.fail); });
        if (!row) return;
        var lid = row.getAttribute('data-l'), g = function (k) { var i = $('[data-k=' + k + ']', row); return i.type === 'checkbox' || i.type === 'radio' ? i.checked : i.value; };
        if (e.target.closest('[data-save]')) App.busy(e.target.closest('[data-save]'), App.api('PUT', '/newsletter/lists/' + lid, { name: g('name'), description: g('description'), public: g('public'), is_default: g('is_default') }).then(function () { App.toast('Saved'); draw(); }).catch(App.fail));
        if (e.target.closest('[data-delete]')) App.confirm(App.t('Delete this list? Subscribers stay, only their membership of this list goes.'), App.t('Delete'), true).then(function (ok) { if (ok) App.api('DELETE', '/newsletter/lists/' + lid).then(draw).catch(App.fail); });
      });
      draw();
    });
  }
})();
