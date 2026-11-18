// Visual editor for pages, fixed blocks and email templates.
// The real page renders in an iframe; clicking text edits it in place, the panel edits everything else.
// All changes are operations on live documents, so everyone editing sees them immediately.
(function () {
  'use strict';
  var App = window.App, $ = App.$, $$ = App.$$, esc = App.esc;
  var rid = function () { var a = new Uint8Array(6); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); };
  var clone = function (v) { return v == null ? v : JSON.parse(JSON.stringify(v)); };
  var segs = function (p) { return String(p).split('.').filter(Boolean).map(function (s) { return /^\d+$/.test(s) ? +s : s; }); };
  var eq = function (a, b) { return a.length === b.length && a.every(function (x, i) { return String(x) === String(b[i]); }); };
  var starts = function (a, pre) { return a.length >= pre.length && pre.every(function (x, i) { return String(x) === String(a[i]); }); };

  // =====================================================================================
  // Field builder for the inspector panel. Each input carries its full document path (data-p).
  // =====================================================================================
  var F = {};
  F.html = function (fields, base, state, ctx) {
    // a field with when: { field, is: [...] } is only shown while that other field has one of those values
    var ctl = {};
    fields.forEach(function (f) { if (f.when && f.when.field) ctl[f.when.field] = 1; });
    var cur = function (name) {
      var v = HemwebOps.get(state, base.concat([name]));
      if (v === undefined || v === null || v === '') { var d = fields.find(function (x) { return x.name === name; }); v = d && d.default !== undefined ? d.default : v; }
      return v;
    };
    return fields.map(function (f) {
      if (f.when && f.when.field && (f.when.is || []).map(String).indexOf(String(cur(f.when.field))) < 0) return '';
      var path = f.path || base.concat([f.name]);
      if (ctl[f.name]) f = Object.assign({}, f, { _ctl: true });
      return F.one(f, path, f.type === 'html' ? null : HemwebOps.get(state, path), ctx || {});
    }).join('');
  };
  F.ytStatus = {}; // the last YouTube look-up per field (kept when the panel is redrawn)
  F.AV = { video: ['video', 'No video: drop one here'], audio: ['music', 'No sound file: drop one here'], subtitles: ['text', 'No subtitles: drop a .vtt file here'] };
  F.one = function (f, path, v, ctx) {
    var p = esc(JSON.stringify(path)), label = '<span>' + esc(f.label || f.name) + '</span>';
    var hint = f.hint ? '<small>' + esc(f.hint) + '</small>' : '';
    switch (f.type) {
      case 'html': return f.html;
      case 'secret': return '<label class="field"><span>' + esc(f.label) + '</span><input type="password" autocomplete="new-password" data-secret="' + esc(f.name) + '" placeholder="' + esc(f.placeholder || '') + '">' + hint + '</label>';
      case 'checks': return '<div class="field" data-p="' + p + '" data-kind="checks"><span>' + esc(f.label) + '</span><div class="' + (f.columns ? 'grid' : 'stack') + '" style="--gap:.4rem;gap:.4rem">' + (f.options || []).map(function (o) { return '<label class="check"><input type="checkbox" value="' + esc(o[0]) + '"' + (Array.isArray(v) && v.indexOf(o[0]) >= 0 ? ' checked' : '') + '>' + esc(o[1]) + '</label>'; }).join('') + '</div>' + hint + '</div>';
      case 'textarea': return '<label class="field">' + label + '<textarea data-p="' + p + '" rows="' + (f.rows || 3) + '"' + (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : '') + '>' + esc(v) + '</textarea>' + hint + '</label>';
      case 'form': return '<label class="field">' + label + '<select data-p="' + p + '"><option value="">Choose a form…</option>' + (ctx.forms || App.formList || []).map(function (x) { return '<option translate="no" value="' + esc(x.key) + '"' + (x.key === v ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select><small>Build and change forms under <a href="#/forms">Forms</a>.</small></label>';
      case 'code': return '<label class="field">' + label + '<textarea class="mono" data-p="' + p + '" rows="8" spellcheck="false">' + esc(v) + '</textarea>' + (f.hint ? '<small>' + esc(f.hint) + '</small>' : '') + '</label>';
      case 'richtext': return '<div class="field">' + label + '<div class="rte"><div class="rte-bar">' + [['bold', 'B'], ['italic', 'I'], ['h2', 'H2'], ['h3', 'H3'], ['insertUnorderedList', '•'], ['createLink', '🔗']].map(function (b) { return '<button type="button" data-rte="' + b[0] + '">' + b[1] + '</button>'; }).join('') + '</div><div class="rte-area" contenteditable="true" data-p="' + p + '" data-kind="richtext">' + (v || '') + '</div></div></div>';
      case 'select': return '<label class="field">' + label + '<select data-p="' + p + '"' + (f._ctl ? ' data-rebuild' : '') + '>' + (f.options || []).map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(v) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select></label>';
      case 'number': return '<label class="field">' + label + '<input type="number" data-p="' + p + '" value="' + esc(v) + '"></label>';
      case 'checkbox': return '<label class="switch field"><input type="checkbox" data-p="' + p + '"' + (f._ctl ? ' data-rebuild' : '') + (v ? ' checked' : '') + '>' + esc(f.label) + '</label>';
      case 'color': return '<div class="field">' + label + '<div class="color-row"><input type="color" data-p="' + p + '" data-pair value="' + esc(/^#[0-9a-f]{6}$/i.test(v || '') ? v : (/^#[0-9a-f]{6}$/i.test(f.placeholder || '') ? f.placeholder : '#000000')) + '"' + (f.label ? ' aria-label="' + esc(f.label) + '"' : '') + '><input type="text" data-p="' + p + '" value="' + esc(v) + '"' + (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : '') + ' spellcheck="false">' + (f.clearable ? '<button type="button" class="icon-btn" data-clear-color title="Back to the theme colour">' + App.icon('x') + '</button>' : '') + '</div>' + hint + '</div>';
      case 'image': return '<div class="field">' + label + '<div class="img-field" data-p="' + p + '" data-kind="image">' + (v ? '<img src="' + esc(v) + '" alt="">' : '<span class="muted small">No image: drop one here</span>') + '<button type="button" class="btn btn-sm" data-pick>Choose</button>' + (v ? '<button type="button" class="btn btn-sm btn-ghost" data-clear>Remove</button>' : '') + '</div></div>';
      // a video, sound or subtitles file from the media library
      case 'video': case 'audio': case 'subtitles': {
        var av = F.AV[f.type];
        return '<div class="field">' + label + '<div class="av-field" data-p="' + p + '" data-kind="' + f.type + '"><span class="av-thumb"' + (v && f.type === 'video' ? ' data-av-thumb="' + esc(v) + '"' : '') + '>' + App.icon(av[0]) + '</span>' +
          '<span class="av-name">' + (v ? '<span translate="no">' + esc(String(v).replace(/^\/uploads\//, '')) + '</span>' : '<span class="muted">' + esc(av[1]) + '</span>') + '</span>' +
          '<button type="button" class="btn btn-sm" data-pick="' + f.type + '">Choose</button>' + (v ? '<button type="button" class="btn btn-sm btn-ghost" data-clear>Remove</button>' : '') + '</div>' + hint + '</div>';
      }
      // a YouTube address: the thumbnail and title are fetched and filled in when they are still empty
      case 'youtube': { var ys = F.ytStatus[JSON.stringify(path)] || null; return '<label class="field yt-field">' + label + '<input type="url" data-p="' + p + '" data-yt value="' + esc(v) + '" placeholder="' + esc(f.placeholder || 'https://www.youtube.com/watch?v=…') + '" spellcheck="false">' + hint + '<span class="yt-status' + (ys && ys.err ? ' err' : '') + '" data-yt-status>' + (ys && ys.url === v ? esc(ys.text) : '') + '</span></label>'; }
      case 'link': return '<fieldset class="field link-field" data-p="' + p + '" data-kind="link"><legend>' + esc(f.label) + '</legend><div class="form"><input placeholder="Button text" data-link="label" value="' + esc(v && v.label) + '">' + F.linkTarget(v && v.url, ctx.pages || App.pageList) + '</div></fieldset>';
      // an address only (a page of the site, or typed): stored as a string
      case 'url': return '<div class="field link-field" data-p="' + p + '" data-kind="url">' + label + '<div class="form">' + F.linkTarget(v || '', ctx.pages || App.pageList) + '</div>' + hint + '</div>';
      case 'page': return '<label class="field">' + label + '<select data-p="' + p + '"><option value="">–</option>' + (ctx.pages || []).map(function (pg) { return '<option translate="no" value="' + pg.id + '"' + (String(pg.id) === String(v) ? ' selected' : '') + '>' + esc(pg.label) + '</option>'; }).join('') + '</select></label>';
      case 'fixed': return '<label class="field">' + label + '<select data-p="' + p + '"><option value="">Choose a fixed block…</option>' + (ctx.fixed || []).map(function (x) { return '<option translate="no" value="' + esc(x.key) + '"' + (x.key === v ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select><small>Fixed blocks are shared: editing one changes it everywhere.</small></label>';
      case 'list': {
        var items = Array.isArray(v) ? v : [];
        return '<div class="field"><span>' + esc(f.label) + '</span><div class="stack">' + items.map(function (it, i) {
          return '<div class="list-item"><div class="list-item-head"><span translate="no">#' + (i + 1) + ' ' + esc((it && (it.title || it.label || it.name || it.q)) || '') + '</span>' +
            '<span class="right"></span><button type="button" class="icon-btn" data-list="up" data-lp="' + p + '" data-i="' + i + '" title="Move up">' + App.icon('up') + '</button><button type="button" class="icon-btn" data-list="down" data-lp="' + p + '" data-i="' + i + '" title="Move down">' + App.icon('down') + '</button><button type="button" class="icon-btn" data-list="del" data-lp="' + p + '" data-i="' + i + '" title="Remove">' + App.icon('trash') + '</button></div>' +
            F.html(f.fields, path.concat([i]), ctx.state, ctx) + '</div>';
        }).join('') + '</div><button type="button" class="btn btn-sm" data-list="add" data-lp="' + p + '" data-def="' + esc(JSON.stringify(f.fields)) + '">' + App.icon('plus') + 'Add</button></div>';
      }
      default: return '<label class="field' + (f.full ? ' full' : '') + '">' + label + '<input type="' + (f.input || 'text') + '" data-p="' + p + '" value="' + esc(v) + '"' + (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : '') + (f.readonly ? ' readonly' : '') + '>' + hint + '</label>';
    }
  };
  // "Goes to": a page from the site, or an own address (https://, mailto:, tel:, #anchor, {{variable}})
  F.linkTarget = function (url, pages) {
    pages = (pages || []).filter(function (pg) { return pg.path; });
    var match = pages.some(function (pg) { return pg.path === url; });
    return (pages.length ? '<label class="link-goes"><span class="small muted">Choose a page</span><select data-link="page"><option value=""' + (match ? '' : ' selected') + '>Own address (type it below)</option><optgroup label="Pages">' +
      pages.map(function (pg) { return '<option translate="no" value="' + esc(pg.path) + '"' + (pg.path === url ? ' selected' : '') + '>' + esc(pg.label) + ' (' + esc(pg.path) + ')</option>'; }).join('') + '</optgroup></select></label>' : '') +
      '<label class="link-goes"><span class="small muted">' + (pages.length ? 'Address (you can also type or change it yourself)' : 'Address') + '</span><input placeholder="/page, https://…, mailto:…, tel:… or #section" data-link="url" value="' + esc(url) + '" spellcheck="false"></label>';
  };
  // reads a link field; the page list and the address field follow each other
  F.linkValue = function (el, src) {
    var sel = $('[data-link=page]', el), u = $('[data-link=url]', el), lb = $('[data-link=label]', el);
    if (sel) {
      if (src === sel || (!src && document.activeElement === sel)) { if (sel.value) u.value = sel.value; }
      else { var has = Array.prototype.some.call(sel.options, function (o) { return o.value && o.value === u.value.trim(); }); sel.value = has ? u.value.trim() : ''; }
    }
    var l = lb ? lb.value : '', url = u.value.trim();
    return l || url ? { label: l, url: url } : null;
  };
  F.linkRefresh = function (el, v) {
    var sel = $('[data-link=page]', el), u = $('[data-link=url]', el), lb = $('[data-link=label]', el);
    if (lb) lb.value = (v && v.label) || '';
    u.value = (v && v.url) || '';
    if (sel) { var has = Array.prototype.some.call(sel.options, function (o) { return o.value && o.value === u.value; }); sel.value = has ? u.value : ''; }
  };
  // Wires a panel to a live document
  F.bind = function (root, live, opts) {
    opts = opts || {};
    var timers = {};
    var pathOf = function (el) { return JSON.parse(el.getAttribute('data-p')); };
    var valueOf = function (el) {
      if (el.getAttribute('data-kind') === 'richtext') return el.innerHTML;
      if (el.getAttribute('data-kind') === 'checks') return $$('input:checked', el).map(function (c) { return c.value; });
      if (el.getAttribute('data-kind') === 'link') { var src = el._src; el._src = null; return F.linkValue(el, src); }
      if (el.getAttribute('data-kind') === 'url') { var usrc = el._src; el._src = null; return ((F.linkValue(el, usrc) || {}).url) || ''; }
      if (el.type === 'checkbox') return el.checked;
      if (el.type === 'number') return el.value === '' ? 0 : +el.value;
      return el.value;
    };
    var send = function (el) {
      live.set(pathOf(el), valueOf(el)).then(opts.after || null).then(function () {
        if (el.hasAttribute('data-rebuild') && opts.rebuild) opts.rebuild();
        if (el.hasAttribute('data-yt')) ytLookup(el);
      }).catch(function () {});
    };
    // a pasted YouTube address: fetch its title and thumbnail (stored on this site) into the empty fields next to it
    var ytLookup = App.debounce(function (el) {
      var st = $('[data-yt-status]', el.parentNode), url = el.value.trim();
      if (!st) return;
      if (!url) { st.textContent = ''; return; }
      st.className = 'yt-status'; st.textContent = App.t('Looking up the video…');
      App.api('POST', '/media/youtube', { url: url }, { quiet: true }).then(function (r) {
        var base = pathOf(el).slice(0, -1), sets = [];
        if (r.poster && !HemwebOps.get(live.state, base.concat(['poster']))) sets.push(live.set(base.concat(['poster']), r.poster));
        if (r.title && !HemwebOps.get(live.state, base.concat(['title']))) sets.push(live.set(base.concat(['title']), r.title));
        return Promise.all(sets).then(opts.after || null).then(function () {
          st.textContent = r.title ? App.t('Found: {}', r.title) : App.t('Video found');
          F.ytStatus[el.getAttribute('data-p')] = { url: url, text: st.textContent };
          if (sets.length && opts.rebuild) opts.rebuild();
        });
      }).catch(function (e) { st.className = 'yt-status err'; st.textContent = e.status === 400 ? App.t('This is not a YouTube address') : (e.message || String(e)); F.ytStatus[el.getAttribute('data-p')] = { url: url, text: st.textContent, err: true }; });
    }, 500);
    // the thumbnail of a chosen video, from the library
    var thumbs = $$('[data-av-thumb]', root);
    if (thumbs.length) App.mediaIndex().then(function (idx) { thumbs.forEach(function (t) { var m = idx[t.getAttribute('data-av-thumb')]; if (m && m.poster) { t.style.backgroundImage = 'url("' + m.poster.replace(/"/g, '') + '")'; t.innerHTML = ''; } }); });
    var target = function (t) { return t.closest('[data-kind=link]') || t.closest('[data-kind=checks]') || t.closest('[data-p]'); };
    root.addEventListener('input', function (e) {
      var el = target(e.target); if (!el || MEDIA_KIND[el.getAttribute('data-kind')]) return;
      if (el.getAttribute('data-kind') === 'link' || el.getAttribute('data-kind') === 'url') { el._src = e.target; F.linkValue(el, e.target); }
      if (el.hasAttribute('data-pair')) { var tx = el.parentNode.querySelector('input[type=text]'); tx.value = el.value; el = tx; }
      var k = el.getAttribute('data-p');
      clearTimeout(timers[k]);
      timers[k] = setTimeout(function () { send(el); }, el.tagName === 'SELECT' || el.type === 'checkbox' ? 0 : 180);
    });
    // drop an image file on an image field: uploaded (WebP, sized) and set
    var imgHost = function (e) { var h = e.target.closest && e.target.closest('[data-kind=image], [data-kind=video], [data-kind=audio], [data-kind=subtitles]'); return h && root.contains(h) ? h : null; };
    root.addEventListener('dragover', function (e) {
      var h = imgHost(e); if (!h || !App.dragHasFiles(e)) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; h.classList.add('drop-over');
    });
    root.addEventListener('dragleave', function (e) { var h = imgHost(e); if (h && !h.contains(e.relatedTarget)) h.classList.remove('drop-over'); });
    root.addEventListener('drop', function (e) {
      var h = imgHost(e); if (!h || !App.dragHasFiles(e)) return;
      e.preventDefault(); h.classList.remove('drop-over');
      var kind = h.getAttribute('data-kind');
      if (kind !== 'image') {
        var avs = App.avFiles(e.dataTransfer.files, kind);
        if (!avs.length) { App.toast(kind === 'video' ? 'Drop a video (mp4, webm or mov)' : kind === 'audio' ? 'Drop a sound file (mp3, m4a, ogg, wav or flac)' : 'Drop a subtitles file (.vtt)', 'err'); return; }
        h.classList.add('uploading');
        App.uploadFiles(avs.slice(0, 1), { kinds: [kind] }).then(function (saved) {
          h.classList.remove('uploading'); App.mediaIndex.reset();
          if (saved[0]) live.set(pathOf(h), saved[0].url).then(opts.after).then(function () { if (opts.rebuild) opts.rebuild(); }).catch(function () {});
        });
        return;
      }
      var files = App.imageFiles(e.dataTransfer.files);
      if (!files.length) { App.toast('Drop an image (jpg, png, gif, webp or avif)', 'err'); return; }
      h.classList.add('uploading');
      App.uploadImages(files.slice(0, 1)).then(function (saved) {
        h.classList.remove('uploading');
        if (saved[0]) live.set(pathOf(h), saved[0].url).then(opts.after).then(function () { if (opts.rebuild) opts.rebuild(); }).catch(function () {});
      });
    });
    root.addEventListener('focusin', function (e) { var el = target(e.target); if (el) live.focus(pathOf(el)); });
    root.addEventListener('focusout', function (e) { var el = target(e.target); if (el && !(e.relatedTarget && el.contains(e.relatedTarget))) live.focus(null); });
    root.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var host = b.closest('[data-p]');
      if (b.hasAttribute('data-pick')) { App.pickMedia(b.getAttribute('data-pick') || 'image').then(function (url) { if (url) live.set(pathOf(host), url).then(opts.after).catch(function () {}); }); }
      else if (b.hasAttribute('data-clear')) { live.set(pathOf(host), '').then(opts.after).catch(function () {}); }
      else if (b.hasAttribute('data-clear-color')) { var tx = $('input[type=text]', b.parentNode); tx.value = ''; live.set(pathOf(tx), '').then(opts.after).catch(function () {}); }
      else if (b.hasAttribute('data-rte')) {
        var area = $('.rte-area', b.closest('.rte')); area.focus();
        var c = b.getAttribute('data-rte');
        if (c === 'createLink') {
          var range = window.getSelection().rangeCount ? window.getSelection().getRangeAt(0).cloneRange() : null;
          App.linkDialog(null, { noLabel: true }).then(function (r) {
            if (!r || !r.url) return;
            area.focus(); if (range) { var sl = window.getSelection(); sl.removeAllRanges(); sl.addRange(range); }
            document.execCommand('createLink', false, r.url); send(area);
          });
          return;
        }
        else if (c === 'h2' || c === 'h3') document.execCommand('formatBlock', false, c);
        else document.execCommand(c, false, null);
        send(area);
      } else if (b.hasAttribute('data-list')) {
        var lp = JSON.parse(b.getAttribute('data-lp')), i = +b.getAttribute('data-i'), act = b.getAttribute('data-list');
        var list = HemwebOps.get(live.state, lp) || [];
        var op = act === 'add' ? { t: 'ins', path: lp, index: list.length, v: JSON.parse(b.getAttribute('data-def')).reduce(function (o, f) { o[f.name] = f.type === 'link' ? null : ''; return o; }, {}) }
          : act === 'del' ? { t: 'del', path: lp, id: i }
          : { t: 'move', path: lp, id: i, index: act === 'up' ? Math.max(0, i - 1) : Math.min(list.length - 1, i + 1) };
        if (!Array.isArray(HemwebOps.get(live.state, lp))) op = { t: 'set', path: lp, v: act === 'add' ? [op.v] : [] };
        live.op(op).then(opts.after).then(function () { if (opts.rebuild) opts.rebuild(); }).catch(function () {});
      }
    });
    return {
      // update inputs after an operation (never the one this user is typing in)
      refresh: function (opPath) {
        $$('[data-p]', root).forEach(function (el) {
          var p = pathOf(el);
          if (opPath && !HemwebOps.overlaps(p, opPath)) return;
          if (el.contains(document.activeElement)) return;
          var v = HemwebOps.get(live.state, p);
          var kind = el.getAttribute('data-kind');
          if (kind === 'richtext') { if (el.innerHTML !== (v || '')) el.innerHTML = v || ''; }
          else if (kind === 'checks') { $$('input', el).forEach(function (c) { c.checked = Array.isArray(v) && v.indexOf(c.value) >= 0; }); }
          else if (kind === 'link') F.linkRefresh(el, v);
          else if (kind === 'url') F.linkRefresh(el, { url: v || '' });
          else if (MEDIA_KIND[kind]) { if (opts.rebuild) opts.rebuild(); }
          else if (el.hasAttribute('data-rebuild') && String(el.type === 'checkbox' ? el.checked : el.value) !== String(el.type === 'checkbox' ? !!v : (v == null ? '' : v))) { if (opts.rebuild) opts.rebuild(); }
          else if (el.type === 'checkbox') el.checked = !!v;
          else if (el.type === 'color') { if (/^#[0-9a-f]{6}$/i.test(v || '')) el.value = v; }
          else if (el.value !== String(v == null ? '' : v)) el.value = v == null ? '' : v;
        });
      },
      presence: function (peers) {
        $$('.peer-box', root).forEach(function (el) { el.classList.remove('peer-box'); el.style.removeProperty('--peer'); el.removeAttribute('title'); if (el.tagName !== 'DIV' && el.tagName !== 'FIELDSET') el.readOnly = false; });
        (peers || []).forEach(function (pr) {
          if (pr.sid === live.me || !pr.focus) return;
          $$('[data-p]', root).forEach(function (el) {
            if (!eq(pathOf(el), pr.focus)) return;
            el.classList.add('peer-box'); el.style.setProperty('--peer', pr.color); el.title = pr.name + ' is editing this';
            if ('readOnly' in el) el.readOnly = true;
          });
        });
      },
    };
  };
  var MEDIA_KIND = { image: 1, video: 1, audio: 1, subtitles: 1 };
  App.fields = F;
  // the library by address (for the thumbnails of chosen videos); kept for a short while
  var mediaCache = null, mediaAt = 0;
  App.mediaIndex = function () {
    if (mediaCache && Date.now() - mediaAt < 15000) return mediaCache;
    mediaAt = Date.now();
    mediaCache = App.api('GET', '/media', undefined, { quiet: true }).then(function (r) { var o = {}; r.media.forEach(function (m) { o[m.url] = m; }); return o; }).catch(function () { mediaCache = null; return {}; });
    return mediaCache;
  };
  App.mediaIndex.reset = function () { mediaCache = null; };
  // Dialog to choose where a button or link goes. Resolves { label, url }, null (remove) or undefined (cancelled).
  App.loadPageList = function () {
    if (App.pageList) return Promise.resolve(App.pageList);
    return App.api('GET', '/pages', undefined, { quiet: true }).then(function (r) {
      var flat = []; (function walk(n, d) { n.forEach(function (p) { flat.push({ id: p.id, label: new Array(d + 1).join('— ') + p.title, path: p.path }); walk(p.children, d + 1); }); })(r.tree, 0);
      return (App.pageList = flat);
    }).catch(function () { return []; });
  };
  App.linkDialog = function (cur, o) {
    o = o || {}; cur = cur || {};
    return (o.pages ? Promise.resolve(o.pages) : App.loadPageList()).then(function (pages) {
      return new Promise(function (resolve) {
        var body = '<form class="form link-dialog" data-kind="link">' + (o.noLabel ? '' : '<label class="field"><span>Text</span><input data-link="label" value="' + esc(cur.label || '') + '" placeholder="Button text"></label>') +
          '<div class="field">' + F.linkTarget(cur.url || '', pages) + '<small>' + (o.noLabel ? 'Choose a page, or type any address.' : 'Choose a page or type any address. Leave text and address empty to remove the button.') + '</small></div><button hidden></button></form>';
        var settled = false, done = function (v) { if (!settled) { settled = true; resolve(v); } };
        var m = App.modal(o.noLabel ? 'Link' : 'Button / link', body, { foot: '<button class="btn" data-close>Cancel</button><button class="btn btn-red" data-ok>Save</button>', onClose: function () { done(undefined); } });
        var form = $('form', m.el);
        form.addEventListener('change', function (e) { F.linkValue(form, e.target); });
        form.addEventListener('input', function (e) { F.linkValue(form, e.target); });
        var ok = function (e) { if (e) e.preventDefault(); var v = F.linkValue(form); m.el.remove(); done(v); };
        form.addEventListener('submit', ok); $('[data-ok]', m.el).addEventListener('click', ok);
        var first = $('input, select', form); if (first) first.focus();
      });
    });
  };

  // =====================================================================================
  // The editor
  // =====================================================================================
  App.views.edit = { full: true, render: function (root, kind, key) {
    var isMail = kind === 'mail', isPage = kind === 'page', isFixed = kind === 'fixed';
    var mainDoc = kind + ':' + key;
    var BASE = function (docId) { return docId.indexOf('mail:') === 0 ? ['design', 'blocks'] : ['blocks']; };
    var docs = {};            // docId -> { live, types }
    var frame = null, frameWin = null, selected = null, panelMode = 'doc', panelBinder = null, insertAt = null;
    var meta = {}, ctx = { pages: [], fixed: [] }, types = [], typeMap = {};
    var unpublished = false;

    root.innerHTML = '<div class="editor"><header class="ed-top">' +
      '<a class="btn btn-sm" href="#/' + (isMail ? 'mail-templates' : isFixed ? 'fixed' : 'pages') + '" title="Back">' + App.icon('back') + '</a>' +
      '<div class="ed-title"><b id="ed-name" translate="no">Loading…</b><small id="ed-sub"></small></div>' +
      '<div class="live-bar"><span class="dot" data-conn></span><span id="ed-status">Connecting…</span></div>' +
      '<div class="presence" id="ed-people"></div><span class="grow"></span>' +
      '<div class="seg" id="ed-device"><button class="on" data-d="" title="Desktop">' + App.icon('desktop') + '</button><button data-d="tablet" title="Tablet">' + App.icon('tablet') + '</button><button data-d="mobile" title="Mobile">' + App.icon('mobile') + '</button></div>' +
      (isMail ? '<button class="btn btn-sm" id="ed-sample">' + App.icon('eye') + 'Sample data</button><button class="btn btn-sm" id="ed-test">' + App.icon('send') + 'Send test</button>'
        : '<a class="btn btn-sm" id="ed-preview" target="_blank" rel="noopener">' + App.icon('eye') + 'Preview</a>' +
          (isPage ? '<button class="btn btn-sm" id="ed-settings">' + App.icon('sliders') + 'Page settings</button><button class="btn btn-sm" id="ed-history">' + App.icon('history') + '</button>' : '') +
          '<button class="btn btn-sm" id="ed-discard" hidden title="Go back to the published version">' + App.icon('history') + 'Discard changes</button><button class="btn btn-sm btn-red" id="ed-publish">Publish</button>') +
      '</header><div class="ed-body"><div class="ed-canvas" id="ed-canvas"><iframe id="ed-frame" title="Page being edited"></iframe></div><aside class="ed-panel" id="ed-panel"></aside></div></div><datalist id="cms-paths"></datalist>';
    frame = $('#ed-frame', root);

    var status = function (t) { var s = $('#ed-status'); if (s) s.textContent = t; };
    var people = function () {
      var all = [], seen = {};
      Object.keys(docs).forEach(function (d) { (docs[d].live.peers || []).forEach(function (p) { if (p.sid !== docs[d].live.me && !seen[p.sid]) { seen[p.sid] = 1; all.push(p); } }); });
      $('#ed-people').innerHTML = App.avatars(all);
      if (!frameWin || !frameWin.CMSFrame) return;
      var marks = [];
      Object.keys(docs).forEach(function (d) {
        var base = BASE(d);
        (docs[d].live.peers || []).forEach(function (p) {
          if (p.sid === docs[d].live.me || !p.focus || !starts(p.focus, base) || p.focus.length < base.length + 1) return;
          marks.push({ owner: d, block: p.focus[base.length], path: p.focus.slice(base.length + 2).join('.'), name: p.name, color: p.color });
        });
      });
      frameWin.CMSFrame.peers(marks);
      if (panelBinder && docs[selected ? selected.doc : mainDoc]) panelBinder.presence(docs[selected ? selected.doc : mainDoc].live.peers);
    };
    var markUnpublished = function () { if (isMail) return; unpublished = true; var b = $('#ed-publish'); if (b) { b.textContent = 'Publish changes'; b.disabled = !App.can(isFixed ? 'blocks.manage' : 'pages.publish'); } showDiscard(); };
    // "Discard changes": back to the published version (only when there is one)
    var showDiscard = function () { var b = $('#ed-discard'); if (b) b.hidden = !(unpublished && meta && meta.published != null && App.can(isFixed ? 'blocks.manage' : 'pages.edit')); };

    // ---------- frame ----------
    var frameSrc = function () {
      if (isMail) return '/admin/mail-preview/' + encodeURIComponent(key) + '?edit=1&t=' + Date.now();
      if (isFixed) return '/admin/fixed-preview/' + encodeURIComponent(key) + '?cms_edit=1&t=' + Date.now();
      return (meta.path || '/') + '?cms_edit=1&t=' + Date.now();
    };
    var reloadFrame = App.debounce(function () {
      var y = frameWin ? frameWin.scrollY : 0;
      frame.onload = function () { try { frame.contentWindow.scrollTo(0, y); } catch (e) {} };
      frame.src = frameSrc();
    }, 150);
    var rerenderTimers = {};
    var rerender = function (docId, blockId) {
      clearTimeout(rerenderTimers[docId + blockId]);
      rerenderTimers[docId + blockId] = setTimeout(function () {
        var d = docs[docId]; if (!d) return;
        d.live.render(blockId).then(function (r) { if (frameWin && frameWin.CMSFrame && r.html) { frameWin.CMSFrame.replaceBlock(docId, blockId, r.html); people(); } }).catch(function () { reloadFrame(); });
      }, 120);
    };

    window.CMSEditor = {
      frameReady: function (api, win) {
        frameWin = win;
        api.owners().forEach(function (owner) {
          if (docs[owner]) return;
          var can = owner.indexOf('fixed:') === 0 ? App.can('blocks.manage') : owner.indexOf('page:') === 0 ? App.can('pages.edit') : App.can('mail.templates');
          if (!can) { api.lock(owner, true); return; }
          openDoc(owner).catch(function () { api.lock(owner, true); });
        });
        if (selected) api.select(selected.doc, selected.id);
        people();
      },
      selectBlock: function (owner, id) { if (!owner) { selected = null; showDocPanel(); return; } if (!docs[owner]) return; selected = { doc: owner, id: id }; showBlockPanel(); },
      locked: function (owner) { App.toast(owner.indexOf('fixed:') === 0 ? 'This is a shared fixed block. You need the “Manage fixed blocks” permission to change it.' : 'You cannot edit this part.', 'err'); },
      toast: function (m) { App.toast(m, 'info'); },
      fieldFocus: function (r) { var d = docs[r.owner]; if (d) d.live.focus(BASE(r.owner).concat([r.block, 'data'], segs(r.path))); },
      fieldBlur: function (r) { var d = docs[r && r.owner]; if (d) d.live.focus(null); },
      fieldInput: function (r, value) { var d = docs[r.owner]; if (d) d.live.set(BASE(r.owner).concat([r.block, 'data'], segs(r.path)), value).catch(function () {}); },
      pickImage: function (r) { var d = docs[r.owner]; if (!d) return; App.pickMedia(r.kind === 'video' || r.kind === 'audio' ? r.kind : 'image').then(function (url) { if (url) d.live.set(BASE(r.owner).concat([r.block, 'data'], segs(r.path)), url).catch(function () {}); }); },
      // drag and drop from the computer into the page: on an image it replaces it, elsewhere new image blocks are added
      dropImage: function (r, files) {
        var d = docs[r.owner]; if (!d) return Promise.resolve();
        var kind = r.kind === 'video' || r.kind === 'audio' ? r.kind : 'image';
        var list = kind === 'image' ? App.imageFiles(files) : App.avFiles(files, kind);
        if (!list.length) { App.toast(kind === 'video' ? 'Drop a video (mp4, webm or mov)' : kind === 'audio' ? 'Drop a sound file (mp3, m4a, ogg, wav or flac)' : 'Drop an image (jpg, png, gif, webp or avif)', 'err'); return Promise.resolve(); }
        status('Uploading…');
        return App.uploadFiles(list.slice(0, 1), { kinds: [kind] }).then(function (saved) {
          App.mediaIndex.reset();
          status('All changes saved');
          if (saved[0]) return d.live.set(BASE(r.owner).concat([r.block, 'data'], segs(r.path)), saved[0].url).catch(function () {});
        });
      },
      // files dropped between blocks: an image block per image, a video block per video, one music block with all sound files
      dropImages: function (owner, index, files) {
        var d = docs[owner]; if (!d) return Promise.resolve();
        var all = Array.prototype.slice.call(files || []);
        var want = ['image', 'video', 'audio'].filter(function (k) { return typeMap[k === 'audio' ? 'audio' : k]; });
        var usable = all.filter(function (f) { return want.indexOf(App.fileKind(f)) >= 0; });
        if (!usable.length) { App.toast(want.length > 1 ? 'Drop images, videos or music' : 'Drop an image (jpg, png, gif, webp or avif)', 'err'); return Promise.resolve(); }
        status('Uploading…');
        return App.uploadFiles(usable, { kinds: want }).then(function (saved) {
          status('All changes saved'); App.mediaIndex.reset();
          if (!saved.length) return;
          var add = [];
          saved.filter(function (m) { return m.kind === 'image' || m.kind === 'video'; }).forEach(function (m) {
            var t = typeMap[m.kind], data = clone(t.defaults || {});
            if (m.kind === 'video') { data.source = 'upload'; data.src = m.url; } else data.src = m.url;
            add.push({ id: rid(), type: m.kind, data: data });
          });
          var tracks = saved.filter(function (m) { return m.kind === 'audio'; });
          if (tracks.length) {
            var ad = clone(typeMap.audio.defaults || {});
            ad.tracks = tracks.map(function (m) { return { src: m.url, title: String(m.original || '').replace(/\.[a-z0-9]+$/i, ''), artist: '' }; });
            add.push({ id: rid(), type: 'audio', data: ad });
          }
          return add.reduce(function (p, blk, i) {
            return p.then(function () { return d.live.op({ t: 'ins', path: BASE(owner), index: index + i, v: blk }); });
          }, Promise.resolve()).then(function () {
            var first = add[0] && add[0].id;
            App.toast(add.length > 1 ? App.t('{} blocks added', add.length) : add[0].type === 'image' ? 'Image added: add an alternative text in the panel' : add[0].type === 'video' ? 'Video added: a thumbnail was made automatically' : 'Music added', 'info');
            if (!first) return;
            selected = { doc: owner, id: first }; showBlockPanel();
            setTimeout(function () { if (frameWin) frameWin.CMSFrame.select(owner, first); }, 250);
          }).catch(function () {});
        });
      },
      canEdit: function (owner) { return !!docs[owner]; },
      editLink: function (r) {
        var d = docs[r.owner]; if (!d) return;
        var path = BASE(r.owner).concat([r.block, 'data'], segs(r.path));
        var cur = HemwebOps.get(d.live.state, path) || {};
        d.live.focus(path);
        App.linkDialog(cur, { pages: ctx.pages }).then(function (v) {
          d.live.focus(null);
          if (v !== undefined) d.live.set(path, v).catch(function () {});
        });
      },
      addBlock: function (owner, index) { if (!docs[owner]) return; insertAt = { doc: owner, index: index }; showLibrary(); },
      blockAction: function (owner, id, action) {
        var d = docs[owner]; if (!d) return;
        var base = BASE(owner), list = HemwebOps.get(d.live.state, base) || [];
        var i = list.findIndex(function (b) { return b.id === id; }); if (i < 0) return;
        if (action === 'up' && i > 0) d.live.op({ t: 'move', path: base, id: id, index: i - 1 }).catch(function () {});
        if (action === 'down' && i < list.length - 1) d.live.op({ t: 'move', path: base, id: id, index: i + 1 }).catch(function () {});
        if (action === 'duplicate') { var c = clone(list[i]); c.id = rid(); d.live.op({ t: 'ins', path: base, index: i + 1, v: c }).then(function () { CMSEditor.selectBlock(owner, c.id); if (frameWin) frameWin.CMSFrame.select(owner, c.id); }).catch(function () {}); }
        if (action === 'hide') d.live.set(base.concat([id, 'hidden']), !list[i].hidden).catch(function () {});
        if (action === 'settings') CMSEditor.selectBlock(owner, id);
        if (action === 'delete') App.confirm('Delete this ' + ((typeMap[list[i].type] || {}).label || 'block') + '?', 'Delete', true).then(function (ok) { if (ok) d.live.op({ t: 'del', path: base, id: id }).catch(function () {}); });
      },
    };
    App.onLeave(function () {
      delete window.CMSEditor;
      Object.keys(docs).forEach(function (d) { docs[d].live.leave(); });
      document.removeEventListener('keydown', onKey);
    });
    var onKey = function (e) { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); App.toast('Changes are saved automatically', 'info'); } };
    document.addEventListener('keydown', onKey);

    // ---------- live documents ----------
    function openDoc(docId) {
      var live = new App.Live(docId, {
        op: function (op, info) { applyOp(docId, op, info); },
        reset: function () { reloadFrame(); if (docId === mainDoc || (selected && selected.doc === docId)) rebuildPanel(); if (docId === mainDoc) refreshState(); },
        presence: function () { people(); },
        saving: function (on) { status(on ? 'Saving…' : 'All changes saved'); },
        stored: function () { status('All changes saved'); },
        closed: function (reason) { App.toast(reason, 'err'); if (docId === mainDoc) App.go('#/' + (isMail ? 'mail-templates' : isFixed ? 'fixed' : 'pages')); },
      });
      docs[docId] = { live: live };
      return live.join().then(function () { status('All changes saved'); people(); return live; })
        .catch(function (e) { delete docs[docId]; throw e; });
    }

    // after a reset (someone discarded or restored): read whether there are unpublished changes again
    function refreshState() {
      if (isMail) return;
      App.api('GET', isPage ? '/pages/' + key : '/fixed/' + encodeURIComponent(key), undefined, { quiet: true }).then(function (r) {
        var m = isPage ? r.page : r.fixed; meta.published = m.published; unpublished = m.has_changes;
        var pub = $('#ed-publish'); if (pub) pub.textContent = unpublished ? 'Publish changes' : isPage && meta.status !== 'published' ? 'Publish' : 'Published';
        showDiscard();
      }).catch(function () {});
    }

    function applyOp(docId, op, info) {
      var base = BASE(docId);
      markUnpublished();
      if (docId === mainDoc) refreshOutline();
      var api = frameWin && frameWin.CMSFrame;
      if (op.t === 'set') {
        var p = op.path;
        if (starts(p, base) && p.length >= base.length + 3 && p[base.length + 1] === 'data') {
          var block = p[base.length], field = p.slice(base.length + 2).join('.');
          var handled = api && p.length === base.length + 3 && api.setField(docId, block, field, op.v);
          if (!handled && api && !api.isEditing(docId, block, field)) rerender(docId, block);
        } else if (starts(p, base) && p.length === base.length + 2 && p[base.length + 1] === 'hidden') {
          if (api) api.hidden(docId, p[base.length], op.v);
        } else if (starts(p, base) && p.length <= base.length + 2) {
          if (p.length === base.length + 2) rerender(docId, p[base.length]); else reloadFrame();
        } else if (isMail && (p[0] === 'design' || p[0] === 'sample_text')) reloadFrame();
        if (panelBinder) panelBinder.refresh(p);
      } else if (eq(op.path, base)) {
        if (op.t === 'ins') {
          docs[docId].live.render(op.v.id).then(function (r) { if (!api || !api.insertBlock(docId, op.index, r.html)) reloadFrame(); people(); }).catch(reloadFrame);
        } else if (op.t === 'del') {
          if (api) api.removeBlock(docId, op.id);
          if (selected && selected.doc === docId && selected.id === op.id) { selected = null; showDocPanel(); }
        } else if (op.t === 'move') {
          if (api) api.moveBlock(docId, op.id, op.index);
        }
        if (panelMode === 'doc') showDocPanel();
      } else if (op.t === 'replace') reloadFrame();
      else if (selected && selected.doc === docId) {
        // list item added/removed/moved inside a block
        var bp = op.path;
        if (starts(bp, base) && String(bp[base.length]) === String(selected.id)) { rerender(docId, selected.id); if (!(info && info.self)) showBlockPanel(); }
        else if (starts(bp, base)) rerender(docId, bp[base.length]);
      } else if (starts(op.path, base)) rerender(docId, op.path[base.length]);
    }

    // ---------- panel ----------
    var panel = $('#ed-panel', root);
    function rebuildPanel() { if (panelMode === 'block' && selected) showBlockPanel(); else if (panelMode === 'lib') showLibrary(); else showDocPanel(); }

    function showBlockPanel() {
      panelMode = 'block';
      var d = docs[selected.doc]; if (!d) return;
      var base = BASE(selected.doc), list = HemwebOps.get(d.live.state, base) || [];
      var b = list.find(function (x) { return x.id === selected.id; });
      if (!b) { selected = null; return showDocPanel(); }
      var t = typeMap[b.type] || { label: b.type, fields: [] };
      var isFixedOwner = selected.doc.indexOf('fixed:') === 0 && !isFixed;
      ctx.state = d.live.state;
      panel.innerHTML = '<div class="ed-panel-head"><button class="icon-btn" id="pn-back" title="Back">' + App.icon('back') + '</button><h3>' + esc(t.label) + '</h3><span class="right"></span>' +
        '<button class="icon-btn" data-act="up" title="Move up">' + App.icon('up') + '</button><button class="icon-btn" data-act="down" title="Move down">' + App.icon('down') + '</button><button class="icon-btn" data-act="duplicate" title="Duplicate">' + App.icon('copy') + '</button><button class="icon-btn" data-act="delete" title="Delete">' + App.icon('trash') + '</button></div>' +
        '<div class="ed-panel-body" id="pn-fields">' + (isFixedOwner ? '<p class="unsaved-note">📌 This block belongs to a shared fixed block: changes appear on every page that uses it.</p>' : '') +
        (t.description ? '<p class="small muted" style="margin:0">' + esc(t.description) + '</p>' : '') +
        F.html(t.fields, base.concat([b.id, 'data']), d.live.state, ctx) + '</div>';
      $('#pn-back', panel).addEventListener('click', function () { selected = null; if (frameWin) frameWin.CMSFrame.select(null); showDocPanel(); });
      $$('[data-act]', panel).forEach(function (btn) { btn.addEventListener('click', function () { CMSEditor.blockAction(selected.doc, selected.id, btn.getAttribute('data-act')); }); });
      panelBinder = F.bind($('#pn-fields', panel), d.live, { rebuild: App.debounce(function () { if (panelMode === 'block') showBlockPanel(); }, 60) });
      panelBinder.presence(d.live.peers);
    }

    function showLibrary() {
      panelMode = 'lib';
      var forFixed = insertAt && insertAt.doc.indexOf('fixed:') === 0;
      var avail = types.filter(function (t) { return !(forFixed && t.type === 'fixed'); });
      var groups = {};
      avail.forEach(function (t) { (groups[t.group || 'Blocks'] = groups[t.group || 'Blocks'] || []).push(t); });
      panel.innerHTML = '<div class="ed-panel-head"><button class="icon-btn" id="pn-back">' + App.icon('back') + '</button><h3>Add a block</h3></div><div class="ed-panel-body">' +
        Object.keys(groups).map(function (g) { return '<div class="label">' + esc(g) + '</div><div class="block-lib">' + groups[g].map(function (t) { return '<button data-type="' + esc(t.type) + '"><b>' + esc(t.label) + '</b><small>' + esc(t.description || '') + '</small></button>'; }).join('') + '</div>'; }).join('') + '</div>';
      $('#pn-back', panel).addEventListener('click', function () { insertAt = null; showDocPanel(); });
      $$('[data-type]', panel).forEach(function (btn) {
        btn.addEventListener('click', function () {
          var t = typeMap[btn.getAttribute('data-type')], at = insertAt || { doc: mainDoc, index: (HemwebOps.get(docs[mainDoc].live.state, BASE(mainDoc)) || []).length };
          var blk = { id: rid(), type: t.type, data: clone(t.defaults || {}) };
          docs[at.doc].live.op({ t: 'ins', path: BASE(at.doc), index: at.index, v: blk }).then(function () {
            insertAt = null; selected = { doc: at.doc, id: blk.id }; showBlockPanel();
            setTimeout(function () { if (frameWin) frameWin.CMSFrame.select(at.doc, blk.id); }, 250);
          }).catch(function () {});
        });
      });
    }

    function outlineHtml(list) {
      return '<div class="label">Blocks</div><div class="stack" style="--gap:.3rem">' + list.map(function (b, i) {
        var t = typeMap[b.type] || { label: b.type };
        var title = (b.data && (b.data.title || b.data.text || b.data.key || b.data.caption)) || '';
        return '<div class="row list-item" style="padding:.45rem .6rem;cursor:pointer" data-sel="' + esc(b.id) + '"><b class="small">' + esc(t.label) + '</b><span class="small muted grow" style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis">' + esc(String(title).replace(/<[^>]+>/g, '').slice(0, 40)) + '</span>' + (b.hidden ? '<span class="chip">hidden</span>' : '') + '</div>';
      }).join('') + '</div><button class="btn btn-sm" id="pn-add" style="margin-top:.5rem">' + App.icon('plus') + 'Add block at the end</button>';
    }
    var refreshOutline = App.debounce(function () {
      var o = $('#pn-outline', panel), d = docs[mainDoc];
      if (panelMode !== 'doc' || !o || !d) return;
      o.innerHTML = outlineHtml(HemwebOps.get(d.live.state, BASE(mainDoc)) || []);
      wireOutline();
    }, 250);
    function wireOutline() {
      $$('[data-sel]', panel).forEach(function (el) { el.addEventListener('click', function () { selected = { doc: mainDoc, id: el.getAttribute('data-sel') }; if (frameWin) frameWin.CMSFrame.select(mainDoc, selected.id); showBlockPanel(); }); });
      var add = $('#pn-add', panel); if (add) add.addEventListener('click', function () { insertAt = { doc: mainDoc, index: (HemwebOps.get(docs[mainDoc].live.state, BASE(mainDoc)) || []).length }; showLibrary(); });
    }
    function showDocPanel() {
      panelMode = 'doc';
      var d = docs[mainDoc]; if (!d) return;
      var base = BASE(mainDoc), list = HemwebOps.get(d.live.state, base) || [];
      var outline = '<div id="pn-outline">' + outlineHtml(list) + '</div>';
      var head = '', fields = '';
      if (isMail) {
        head = '<h3>Email</h3>';
        fields = '<div class="ed-panel-body" id="pn-fields">' + F.html([
          { name: 'name', type: 'text', label: 'Template name' },
          { name: 'subject', type: 'text', label: 'Subject line' },
          { name: 'preheader', type: 'text', label: 'Preview text (shown after the subject in the inbox)' },
          { name: 'enabled', type: 'checkbox', label: 'Template is switched on' },
        ], [], d.live.state, ctx) +
          '<div><div class="label">Variables</div><p class="small muted" style="margin:.2rem 0 .4rem">Click to copy. Use them in any text, e.g. Hello {{customer.name}}.</p><div class="var-list">' + (meta.variables || []).concat(['site.name', 'site.url', 'site.email']).map(function (v) { return '<code data-var>{{' + esc(v) + '}}</code>'; }).join('') + '</div></div>' +
          '<details><summary class="label" style="cursor:pointer">Design (colours and width)</summary><div class="stack" style="margin-top:.6rem">' + F.html(meta.settingsFields.map(function (f) { return f.type === 'number' ? f : { name: f.name, type: 'color', label: f.label }; }), ['design', 'settings'], d.live.state, ctx) + '</div></details>' +
          '<details><summary class="label" style="cursor:pointer">Sample data for the preview</summary><div style="margin-top:.6rem">' + F.html([{ name: 'sample_text', type: 'code', label: 'JSON', hint: 'Used for “Sample data” and test mails. Invalid JSON is ignored.' }], [], d.live.state, ctx) + '</div></details>' +
          outline + '</div>';
      } else {
        head = '<h3>' + (isFixed ? 'Fixed block' : 'Page') + '</h3>';
        fields = '<div class="ed-panel-body" id="pn-fields"><p class="small muted" style="margin:0">Click any text on the ' + (isFixed ? 'preview' : 'page') + ' to edit it. Click a block to change its settings, or use + between blocks to add one. Changes are saved automatically and visible to everyone editing; visitors see them after you publish.</p>' + outline + '</div>';
      }
      panel.innerHTML = '<div class="ed-panel-head">' + head + '</div>' + fields;
      wireOutline();
      $$('[data-var]', panel).forEach(function (el) { el.addEventListener('click', function () { navigator.clipboard && navigator.clipboard.writeText(el.textContent); App.toast('Copied ' + el.textContent); }); });
      panelBinder = F.bind($('#pn-fields', panel), d.live, {});
      panelBinder.presence(d.live.peers);
    }

    // ---------- top bar ----------
    $('#ed-device', root).addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      $$('#ed-device button').forEach(function (x) { x.classList.toggle('on', x === b); });
      $('#ed-canvas').className = 'ed-canvas ' + b.getAttribute('data-d');
    });

    // ---------- load ----------
    var loads = [App.api('GET', isMail ? '/mail/block-types' : '/block-types')];
    if (isPage) loads.push(App.api('GET', '/pages/' + key)); else if (isFixed) loads.push(App.api('GET', '/fixed/' + encodeURIComponent(key))); else loads.push(App.api('GET', '/mail/templates/' + key));
    if (!isMail) { loads.push(App.api('GET', '/pages')); loads.push(App.api('GET', '/fixed')); }
    return Promise.all(loads).then(function (r) {
      types = r[0].types; types.forEach(function (t) { typeMap[t.type] = t; });
      if (isMail) {
        meta = r[1].template; meta.settingsFields = r[0].settings_fields; $('#ed-name').textContent = meta.name;
        var camp = /^campaign_(\d+)$/.exec(meta.key || '');
        $('#ed-sub').textContent = camp ? App.t('News campaign') : 'Email template · ' + meta.key;
        // a campaign's design: back to its campaign, not to the email templates
        if (camp) { var bk = $('a[href="#/mail-templates"]'); if (bk) bk.setAttribute('href', '#/campaigns/' + camp[1]); }
      }
      else if (isPage) { meta = r[1].page; unpublished = meta.has_changes; $('#ed-name').textContent = meta.title; $('#ed-sub').textContent = meta.path + ' · ' + (meta.status === 'published' ? 'published' : 'draft (not visible to visitors)'); }
      else { meta = r[1].fixed; unpublished = meta.has_changes; $('#ed-name').textContent = meta.name; $('#ed-sub').textContent = 'Fixed block · shared on every page that uses it'; }
      if (!isMail) {
        var flat = []; (function walk(n, d) { n.forEach(function (p) { flat.push({ id: p.id, label: new Array(d + 1).join('— ') + p.title, path: p.path }); walk(p.children, d + 1); }); })(r[2].tree, 0);
        ctx.pages = flat; ctx.fixed = r[3].fixed; App.pageList = flat;
        App.api('GET', '/forms', undefined, { quiet: true }).then(function (x) { ctx.forms = App.formList = x.forms; }).catch(function () {});
        $('#cms-paths', root).innerHTML = flat.map(function (p) { return '<option value="' + esc(p.path) + '">' + esc(p.label) + '</option>'; }).join('');
        var pv = $('#ed-preview'); if (pv) pv.href = isPage ? meta.path + '?cms_preview=1' : '/admin/fixed-preview/' + encodeURIComponent(key) + '?cms_preview=1';
        var pub = $('#ed-publish');
        pub.textContent = unpublished ? 'Publish changes' : isPage && meta.status !== 'published' ? 'Publish' : 'Published';
        if (!App.can(isFixed ? 'blocks.manage' : 'pages.publish')) { pub.disabled = true; pub.title = 'You do not have permission to publish'; }
        pub.addEventListener('click', publish);
        $('#ed-discard').addEventListener('click', discard);
        showDiscard();
      }
      return openDoc(mainDoc);
    }).then(function () {
      showDocPanel();
      frame.src = frameSrc();
      if (isPage) { $('#ed-settings').addEventListener('click', pageSettings); $('#ed-history').addEventListener('click', history); }
      if (isMail) {
        var sampleOn = false;
        $('#ed-sample').addEventListener('click', function (e) {
          sampleOn = !sampleOn; e.currentTarget.classList.toggle('btn-dark', sampleOn);
          frame.src = sampleOn ? '/admin/mail-preview/' + key + '?t=' + Date.now() : frameSrc();
        });
        $('#ed-test').addEventListener('click', function (e) {
          var btn = e.currentTarget;
          App.prompt('Send a test email', [{ name: 'to', label: 'Send to', type: 'email', value: App.user.email, required: true, hint: 'Uses the sample data.' }], 'Send').then(function (v) {
            if (v) App.busy(btn, App.api('POST', '/mail/templates/' + key + '/send-test', v).then(function (r) { App.toast(r.message); }).catch(App.fail));
          });
        });
      }
    }).catch(function (e) { App.toast(e.message, 'err'); });

    function publish(e) {
      var btn = e.currentTarget;
      var fixedDocs = Object.keys(docs).filter(function (d) { return d.indexOf('fixed:') === 0; });
      var jobs = [];
      if (isPage) jobs.push(App.api('POST', '/pages/' + key + '/publish'));
      var go = App.can('blocks.manage') ? App.api('GET', '/fixed').then(function (r) {
        r.fixed.filter(function (f) { return f.has_changes && fixedDocs.indexOf('fixed:' + f.key) >= 0; }).forEach(function (f) { jobs.push(App.api('POST', '/fixed/' + encodeURIComponent(f.key) + '/publish')); });
      }) : Promise.resolve();
      App.busy(btn, go.then(function () { return Promise.all(jobs); }).then(function () {
        unpublished = false; btn.textContent = 'Published'; meta.published = meta.published || []; showDiscard();
        if (isPage) { meta.status = 'published'; $('#ed-sub').textContent = meta.path + ' · published'; }
        App.toast('Published. Visitors now see the new version.');
      }).catch(App.fail));
    }

    // Throws away the unpublished changes of this page (or fixed block), and of the fixed blocks edited here.
    // Everyone who has it open gets the published version back (doc:reset).
    function discard(e) {
      var btn = e.currentTarget;
      App.confirm('Discard all unpublished changes? ' + (isPage ? 'The page' : 'The fixed block') + ' goes back to the version visitors see now. This cannot be undone, but earlier published versions stay under History.', 'Discard changes', true).then(function (ok) {
        if (!ok) return;
        var fixedDocs = Object.keys(docs).filter(function (d) { return d.indexOf('fixed:') === 0 && d !== mainDoc; });
        var jobs = [App.api('POST', isPage ? '/pages/' + key + '/discard' : '/fixed/' + encodeURIComponent(key) + '/discard')];
        var go = fixedDocs.length && App.can('blocks.manage') ? App.api('GET', '/fixed').then(function (r) {
          r.fixed.filter(function (f) { return f.has_changes && f.has_published && fixedDocs.indexOf('fixed:' + f.key) >= 0; }).forEach(function (f) { jobs.push(App.api('POST', '/fixed/' + encodeURIComponent(f.key) + '/discard')); });
        }) : Promise.resolve();
        App.busy(btn, go.then(function () { return Promise.all(jobs); }).then(function () {
          unpublished = false; showDiscard();
          var pub = $('#ed-publish'); pub.textContent = isPage && meta.status !== 'published' ? 'Publish' : 'Published';
          App.toast('Changes discarded. You see the published version again.');
        }).catch(App.fail));
      });
    }

    function pageSettings() {
      var form = document.createElement('form');
      form.className = 'form';
      App.api('GET', '/pages/' + key).then(function (r) {
        var p = r.page;
        var parents = ctx.pages.filter(function (x) { return x.id !== p.id; });
        var tpls = (App.boot.theme && App.boot.theme.templates) || { default: 'Default' };
        form.innerHTML = '<div class="row"><div class="presence" id="ps-people"></div></div>' +
          '<label class="field"><span>Title</span><input data-bind="title" required></label>' +
          '<label class="field"><span>URL part</span><input data-bind="slug"><small>Only letters, digits and dashes. Full address: ' + esc(p.path) + '</small></label>' +
          '<label class="field"><span>Parent page (makes this a subpage)</span><select data-bind="parent_id"><option value="">— Top level —</option>' + parents.map(function (x) { return '<option value="' + x.id + '">' + esc(x.label) + '</option>'; }).join('') + '</select></label>' +
          '<label class="field"><span>Template</span><select data-bind="template">' + Object.keys(tpls).map(function (k) { return '<option value="' + esc(k) + '">' + esc(tpls[k]) + '</option>'; }).join('') + '</select></label>' +
          '<label class="field"><span>SEO title</span><input data-bind="meta_title" placeholder="' + esc(p.title) + '"></label>' +
          '<label class="field"><span>SEO description</span><textarea data-bind="meta_description" rows="3"></textarea></label>';
        var m = App.modal('Page settings', form, { foot: '<button class="btn" data-close>Close</button><button class="btn btn-red" id="ps-save">Save settings</button>' });
        var values = { title: p.title, slug: p.slug, parent_id: p.parent_id ? String(p.parent_id) : '', template: p.template, meta_title: p.meta_title || '', meta_description: p.meta_description || '' };
        App.liveForm('form:page-settings:' + p.id, form, values, { avatars: '#ps-people' }).then(function (lf) {
          m.el.addEventListener('mousedown', function (e) { if (e.target === m.el || e.target.closest('[data-close]')) lf.live.leave(); });
          $('#ps-save', m.el).addEventListener('click', function (e) {
            App.busy(e.currentTarget, App.api('PUT', '/pages/' + p.id, lf.live.state).then(function (res) {
              var np = res.page; meta.path = np.path; meta.title = np.title;
              lf.saved({ title: np.title, slug: np.slug, parent_id: np.parent_id ? String(np.parent_id) : '', template: np.template, meta_title: np.meta_title || '', meta_description: np.meta_description || '' });
              $('#ed-name').textContent = np.title; $('#ed-sub').textContent = np.path + ' · ' + np.status;
              App.toast('Page settings saved'); lf.live.leave(); m.close(); reloadFrame();
            }).catch(App.fail));
          });
        });
      });
    }

    function history() {
      App.api('GET', '/pages/' + key + '/revisions').then(function (r) {
        var m = App.modal('Published versions', r.revisions.length ? '<table class="table"><thead><tr><th>When</th><th>By</th><th>Note</th><th></th></tr></thead><tbody>' + r.revisions.map(function (v) {
          return '<tr><td>' + esc(App.date(v.created_at)) + '</td><td>' + esc(v.name || v.email || '–') + '</td><td>' + esc(v.note) + '</td><td class="actions"><button class="btn btn-sm" data-rev="' + v.id + '">Restore as draft</button></td></tr>';
        }).join('') + '</tbody></table>' : '<p class="empty">No published versions yet.</p>', { wide: true });
        $$('[data-rev]', m.el).forEach(function (b) {
          b.addEventListener('click', function () {
            App.confirm('Replace the current draft with this version? Everyone editing will see it.', 'Restore').then(function (ok) {
              if (ok) App.api('POST', '/pages/' + key + '/revisions/' + b.getAttribute('data-rev') + '/restore').then(function () { m.close(); App.toast('Version restored as draft'); }).catch(App.fail);
            });
          });
        });
      });
    }
  } };
})();
