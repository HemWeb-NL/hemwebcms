// Runs inside the edit-mode iframe (the real page). Makes blocks and fields clickable and reports
// edits to the editor in the parent window (window.parent.CMSEditor). Same origin only.
(function () {
  'use strict';
  var ed = window.parent !== window && window.parent.CMSEditor;
  if (!ed) return;
  var D = document;
  D.documentElement.classList.add('cms-frame');
  // the editor's interface language for the toolbar and labels in this frame
  var T = function (x) { var L = window.parent.HemwebLang; return L ? L.tr(x) : x; };
  var locked = {};           // owner -> true when the user may not edit it
  var selected = null, active = null, sendTimer = null;
  var TEXT_KINDS = { text: 1, textarea: 1, richtext: 1 };

  function css(s) { return window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/"/g, '\\"'); }
  function blockOf(el) { return el && el.closest('[data-cms-block]'); }
  function ref(field) {
    var b = blockOf(field);
    return { owner: b.getAttribute('data-cms-owner'), block: b.getAttribute('data-cms-block'), path: field.getAttribute('data-cms-field'), kind: field.getAttribute('data-cms-kind') || 'text' };
  }
  function fieldEl(owner, block, path) {
    var b = D.querySelector('[data-cms-owner="' + css(owner) + '"][data-cms-block="' + css(block) + '"]');
    if (!b) return null;
    var list = b.querySelectorAll('[data-cms-field="' + css(path) + '"]');
    for (var i = 0; i < list.length; i++) if (blockOf(list[i]) === b) return list[i];
    return null;
  }
  function valueOf(el, kind) {
    if (kind === 'richtext') return el.innerHTML;
    if (kind === 'textarea') return el.innerText.replace(/\n{3,}/g, '\n\n').replace(/\n$/, '');
    return el.textContent.replace(/\s*\n\s*/g, ' ');
  }

  // ---------- insert points visible ----------
  function showInserts() { D.querySelectorAll('[data-cms-insert]').forEach(function (i) { i.hidden = false; }); }
  showInserts();

  // ---------- hover ----------
  D.addEventListener('mouseover', function (e) {
    var b = blockOf(e.target);
    D.querySelectorAll('.cms-hover').forEach(function (x) { if (x !== b) x.classList.remove('cms-hover'); });
    if (b && !locked[b.getAttribute('data-cms-owner')]) b.classList.add('cms-hover');
  });

  // ---------- clicks ----------
  D.addEventListener('click', function (e) {
    if (e.target.closest('.cms-toolbar, .cms-rt')) return;
    var a = e.target.closest('a, button, [type=submit]');
    if (a && !e.target.closest('[data-cms-insert]')) e.preventDefault();
    var ins = e.target.closest('[data-cms-insert]');
    if (ins) {
      e.preventDefault();
      var o = ins.getAttribute('data-cms-insert');
      if (!locked[o]) ed.addBlock(o, +ins.getAttribute('data-cms-index'));
      return;
    }
    var field = e.target.closest('[data-cms-field]');
    var block = blockOf(field || e.target);
    if (!block) { select(null); ed.selectBlock(null); return; }
    var owner = block.getAttribute('data-cms-owner');
    if (locked[owner]) { ed.locked(owner); return; }
    select(block);
    ed.selectBlock(owner, block.getAttribute('data-cms-block'));
    if (!field) return;
    var r = ref(field);
    if (field.classList.contains('cms-peer-lock')) { ed.toast(field.getAttribute('data-cms-peer') + ' is editing this right now'); return; }
    if (TEXT_KINDS[r.kind]) activate(field, r);
    else if (r.kind === 'image') ed.pickImage(r);
    // a video or sound file can be played in the editor; its empty spot (or the panel) chooses one
    else if ((r.kind === 'video' || r.kind === 'audio') && !e.target.closest('video, audio')) ed.pickImage(r);
    else if (r.kind === 'link') ed.editLink(r);
  }, true);
  D.addEventListener('submit', function (e) { e.preventDefault(); }, true);

  // ---------- drag and drop images from the computer ----------
  // on an image: replaces it; on a block: a new image block above or below it (whichever half you are over)
  var dropMark = null, dropLabel = null, dropAt = null;
  function hasFiles(e) { var t = e.dataTransfer && e.dataTransfer.types; return !!t && Array.prototype.indexOf.call(t, 'Files') >= 0; }
  function editableBlock(el) {
    var b = blockOf(el);
    while (b && locked[b.getAttribute('data-cms-owner')]) b = blockOf(b.parentElement);
    return b && ed.canEdit(b.getAttribute('data-cms-owner')) ? b : null;
  }
  function blockIndex(b) {
    var owner = b.getAttribute('data-cms-owner'), i = 0, n = -1;
    D.querySelectorAll('[data-cms-owner="' + css(owner) + '"][data-cms-block]').forEach(function (x) { if (blockOf(x.parentElement) && blockOf(x.parentElement).getAttribute('data-cms-owner') === owner) return; if (x === b) n = i; i++; });
    return n;
  }
  function clearDrop() {
    if (dropMark) { dropMark.classList.remove('cms-drop-target'); dropMark = null; }
    if (dropLabel) dropLabel.hidden = true;
    var line = D.querySelector('.cms-drop-line'); if (line) line.hidden = true;
    dropAt = null;
  }
  function label(text, x, y) {
    if (!dropLabel) { dropLabel = D.createElement('div'); dropLabel.className = 'cms-drop-label'; D.body.appendChild(dropLabel); }
    dropLabel.textContent = T(text); dropLabel.hidden = false;
    dropLabel.style.left = (x + scrollX + 14) + 'px'; dropLabel.style.top = (y + scrollY + 14) + 'px';
  }
  function where(e) {
    var field = e.target.closest && e.target.closest('[data-cms-field][data-cms-kind="image"], [data-cms-field][data-cms-kind="video"], [data-cms-field][data-cms-kind="audio"]');
    if (field) {
      var fb = blockOf(field), owner = fb && fb.getAttribute('data-cms-owner');
      if (fb && !locked[owner] && ed.canEdit(owner) && !field.classList.contains('cms-peer-lock')) return { field: field, ref: ref(field) };
    }
    var ins = e.target.closest && e.target.closest('[data-cms-insert]');
    if (ins && !locked[ins.getAttribute('data-cms-insert')] && ed.canEdit(ins.getAttribute('data-cms-insert'))) return { owner: ins.getAttribute('data-cms-insert'), index: +ins.getAttribute('data-cms-index'), line: ins.getBoundingClientRect().top + ins.getBoundingClientRect().height / 2 };
    var b = editableBlock(e.target);
    if (!b) return null;
    var r = b.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2, i = blockIndex(b);
    if (i < 0) return null;
    return { owner: b.getAttribute('data-cms-owner'), index: i + (after ? 1 : 0), line: after ? r.bottom : r.top, left: r.left, width: r.width };
  }
  D.addEventListener('dragover', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    var w = where(e);
    if (!w) { clearDrop(); e.dataTransfer.dropEffect = 'none'; return; }
    e.dataTransfer.dropEffect = 'copy';
    if (w.field) {
      if (dropMark !== w.field) { clearDrop(); dropMark = w.field; dropMark.classList.add('cms-drop-target'); }
      var line0 = D.querySelector('.cms-drop-line'); if (line0) line0.hidden = true;
      var fk = w.field.getAttribute('data-cms-kind');
      label(fk === 'video' ? 'Drop to replace this video' : fk === 'audio' ? 'Drop to replace this sound file' : 'Drop to replace this image', e.clientX, e.clientY);
    } else {
      if (dropMark) { dropMark.classList.remove('cms-drop-target'); dropMark = null; }
      var line = D.querySelector('.cms-drop-line');
      if (!line) { line = D.createElement('div'); line.className = 'cms-drop-line'; D.body.appendChild(line); }
      line.hidden = false;
      line.style.top = (w.line + scrollY - 2) + 'px';
      line.style.left = ((w.left || 0) + scrollX) + 'px'; line.style.width = (w.width || D.documentElement.clientWidth) + 'px';
      label('Drop to add it here', e.clientX, e.clientY);
    }
    dropAt = w;
  });
  D.addEventListener('dragleave', function (e) { if (!e.relatedTarget || e.relatedTarget === D.documentElement) clearDrop(); });
  D.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    var w = where(e) || dropAt, files = e.dataTransfer.files;
    clearDrop();
    if (!w) return;
    if (w.field) {
      w.field.classList.add('cms-uploading');
      ed.dropImage(w.ref, files).then(function () { w.field.classList.remove('cms-uploading'); });
    } else ed.dropImages(w.owner, w.index, files);
  });

  function select(block) {
    if (selected) selected.classList.remove('cms-selected');
    selected = block;
    if (block) block.classList.add('cms-selected');
    toolbar();
  }

  // ---------- inline text editing ----------
  function activate(el, r) {
    if (active === el) return;
    deactivate();
    active = el;
    el.setAttribute('contenteditable', r.kind === 'richtext' ? 'true' : 'plaintext-only');
    if (el.contentEditable !== 'plaintext-only' && r.kind !== 'richtext') el.setAttribute('contenteditable', 'true'); // Firefox < 136
    el.classList.add('cms-active');
    el.focus();
    ed.fieldFocus(r);
    if (r.kind === 'richtext') rtToolbar(el);
    el._cmsRef = r;
    el._cmsStart = valueOf(el, r.kind);
  }
  function deactivate() {
    if (!active) return;
    var el = active; active = null;
    flush(el);
    el.removeAttribute('contenteditable');
    el.classList.remove('cms-active');
    var bar = D.querySelector('.cms-rt'); if (bar) bar.remove();
    ed.fieldBlur(el._cmsRef);
  }
  function flush(el) {
    clearTimeout(sendTimer);
    if (!el || !el._cmsRef) return;
    var v = valueOf(el, el._cmsRef.kind);
    if (v !== el._cmsLast) { el._cmsLast = v; ed.fieldInput(el._cmsRef, v); }
  }
  D.addEventListener('input', function (e) {
    if (!active || !active.contains(e.target)) return;
    var el = active;
    clearTimeout(sendTimer);
    sendTimer = setTimeout(function () { flush(el); }, 150); // live: others see typing within a fraction of a second
  });
  D.addEventListener('keydown', function (e) {
    if (!active) return;
    var k = active._cmsRef.kind;
    if (e.key === 'Escape' || (e.key === 'Enter' && k === 'text')) { e.preventDefault(); active.blur(); deactivate(); }
    if (k === 'richtext' && (e.ctrlKey || e.metaKey) && /^[bik]$/i.test(e.key)) { e.preventDefault(); cmd(e.key.toLowerCase() === 'b' ? 'bold' : e.key.toLowerCase() === 'i' ? 'italic' : 'link'); }
  });
  D.addEventListener('paste', function (e) {
    if (!active) return;
    e.preventDefault();
    var text = (e.clipboardData || window.clipboardData).getData('text/plain');
    D.execCommand('insertText', false, active._cmsRef.kind === 'text' ? text.replace(/\s+/g, ' ') : text);
  });
  D.addEventListener('focusout', function (e) {
    if (active && e.target === active && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.cms-rt'))) setTimeout(function () { if (active && D.activeElement !== active) deactivate(); }, 120);
  });

  // ---------- rich text toolbar ----------
  function cmd(c) {
    if (!active) return;
    if (c === 'link') { var url = prompt('Link address (https://…, /page, mailto:…)'); if (url) D.execCommand('createLink', false, url); }
    else if (c === 'h2' || c === 'h3' || c === 'p' || c === 'blockquote') D.execCommand('formatBlock', false, c);
    else D.execCommand(c, false, null);
    active.focus();
    flush(active);
  }
  function rtToolbar(el) {
    var bar = D.createElement('div');
    bar.className = 'cms-rt';
    bar.innerHTML = [['bold', '<b>B</b>', 'Bold'], ['italic', '<i>I</i>', 'Italic'], ['h2', 'H2', 'Heading'], ['h3', 'H3', 'Subheading'], ['p', '¶', 'Paragraph'],
      ['insertUnorderedList', '•', 'Bullet list'], ['insertOrderedList', '1.', 'Numbered list'], ['blockquote', '❝', 'Quote'], ['link', '🔗', 'Link'], ['unlink', '⛓', 'Remove link'], ['removeFormat', '⌫', 'Clear formatting']]
      .map(function (b) { return '<button type="button" data-c="' + b[0] + '" title="' + T(b[2]) + '">' + b[1] + '</button>'; }).join('');
    bar.addEventListener('mousedown', function (e) { e.preventDefault(); var b = e.target.closest('button'); if (b) cmd(b.getAttribute('data-c')); });
    D.body.appendChild(bar);
    var place = function () { var r = el.getBoundingClientRect(); bar.style.top = Math.max(4, r.top + scrollY - 44) + 'px'; bar.style.left = Math.max(4, r.left + scrollX) + 'px'; };
    place();
    addEventListener('scroll', place, { passive: true });
  }

  // ---------- block toolbar ----------
  var tb = D.createElement('div');
  tb.className = 'cms-toolbar';
  tb.hidden = true;
  D.body.appendChild(tb);
  function toolbar() {
    if (!selected) { tb.hidden = true; return; }
    var owner = selected.getAttribute('data-cms-owner');
    var isFixed = owner.indexOf('fixed:') === 0, isMail = owner.indexOf('mail:') === 0;
    tb.innerHTML = '<span class="cms-tb-label">' + (isFixed ? '📌 ' : '') + T(selected.getAttribute('data-cms-label')) + (isFixed ? T(' · fixed block') : '') + '</span>' +
      ['up:↑:Move up', 'down:↓:Move down', 'duplicate:⧉:Duplicate', isMail ? '' : 'hide:◐:Show/hide', 'settings:⚙:Settings', 'delete:✕:Delete'].filter(Boolean)
        .map(function (s) { var p = s.split(':'); return '<button type="button" data-a="' + p[0] + '" title="' + T(p[2]) + '">' + p[1] + '</button>'; }).join('');
    var r = selected.getBoundingClientRect();
    tb.style.top = Math.max(0, r.top + scrollY) + 'px';
    tb.style.left = Math.max(0, r.left + scrollX) + 'px';
    tb.hidden = false;
  }
  tb.addEventListener('mousedown', function (e) {
    e.preventDefault(); e.stopPropagation();
    var b = e.target.closest('button'); if (!b || !selected) return;
    ed.blockAction(selected.getAttribute('data-cms-owner'), selected.getAttribute('data-cms-block'), b.getAttribute('data-a'));
  });
  addEventListener('resize', toolbar);

  // ---------- fixed block areas ----------
  D.querySelectorAll('[data-cms-fixed]').forEach(function (f) {
    var tag = D.createElement('div');
    tag.className = 'cms-fixed-tag';
    tag.textContent = '📌 ' + f.getAttribute('data-cms-fixed-name') + T(' · shared on every page');
    f.insertBefore(tag, f.firstChild);
  });

  // ---------- structure helpers ----------
  function unitOf(el) { return el.closest('[data-cms-unit]') || el; }
  function renumber(owner) {
    D.querySelectorAll('[data-cms-insert="' + css(owner) + '"]').forEach(function (el, i) { el.setAttribute('data-cms-index', i); el.hidden = false; });
  }
  function parse(html) {
    var t = D.createElement(/^\s*<tr/i.test(html) ? 'tbody' : 'div');
    if (t.tagName === 'TBODY') { var tbl = D.createElement('table'); tbl.appendChild(t); }
    t.innerHTML = html;
    return t.firstElementChild;
  }
  function blockEl(owner, id) { return D.querySelector('[data-cms-owner="' + css(owner) + '"][data-cms-block="' + css(id) + '"]'); }
  function afterUnit(el) { var n = el.nextElementSibling; return n && (n.matches('[data-cms-insert], [data-cms-unit]')) ? n : null; }

  // ---------- API for the editor ----------
  window.CMSFrame = {
    owners: function () {
      var o = {}; D.querySelectorAll('[data-cms-owner], [data-cms-insert]').forEach(function (el) { o[el.getAttribute('data-cms-owner') || el.getAttribute('data-cms-insert')] = 1; });
      return Object.keys(o);
    },
    lock: function (owner, on) {
      locked[owner] = !!on;
      D.querySelectorAll('[data-cms-owner="' + css(owner) + '"], [data-cms-fixed="' + css(owner.replace(/^fixed:/, '')) + '"]').forEach(function (el) { el.classList.toggle('cms-locked', !!on); });
      D.querySelectorAll('[data-cms-insert="' + css(owner) + '"]').forEach(function (el) { el.hidden = !!on; });
    },
    isEditing: function (owner, block, path) { return !!(active && active._cmsRef && active._cmsRef.owner === owner && active._cmsRef.block === block && (!path || active._cmsRef.path === path)); },
    setField: function (owner, block, path, value, kind) {
      var el = fieldEl(owner, block, path);
      if (!el) return false;
      if (el === active) return true; // never overwrite what this user is typing
      kind = kind || el.getAttribute('data-cms-kind') || 'text';
      if (!TEXT_KINDS[kind]) return false;
      if (kind === 'richtext') el.innerHTML = value || ''; else el.textContent = value == null ? '' : value;
      el.classList.remove('cms-flash'); void el.offsetWidth; el.classList.add('cms-flash');
      return true;
    },
    replaceBlock: function (owner, id, html) {
      var old = blockEl(owner, id); if (!old) return;
      var keep = old === selected;
      var n = parse(html); if (!n) return;
      old.replaceWith(n);
      if (keep) select(n);
      if (active && !D.contains(active)) active = null;
    },
    removeBlock: function (owner, id) {
      var b = blockEl(owner, id); if (!b) return;
      var u = afterUnit(b); if (u) u.remove();
      if (b === selected) select(null);
      b.remove(); renumber(owner);
    },
    insertBlock: function (owner, index, html) {
      var anchor = D.querySelector('[data-cms-insert="' + css(owner) + '"][data-cms-index="' + index + '"]');
      if (!anchor) return false;
      var unit = unitOf(anchor), n = parse(html);
      if (!n) return false;
      unit.after(n);
      n.after(unit.cloneNode(true));
      renumber(owner);
      return true;
    },
    moveBlock: function (owner, id, index) {
      var b = blockEl(owner, id); if (!b) return;
      var u = afterUnit(b);
      b.remove(); if (u) u.remove();
      renumber(owner);
      var anchor = D.querySelector('[data-cms-insert="' + css(owner) + '"][data-cms-index="' + index + '"]');
      var unit = anchor ? unitOf(anchor) : null;
      if (!unit) return;
      unit.after(b); if (u) b.after(u);
      renumber(owner); toolbar();
    },
    select: function (owner, id) { var b = id ? blockEl(owner, id) : null; select(b); if (b) b.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); },
    hidden: function (owner, id, on) { var b = blockEl(owner, id); if (b) b.classList.toggle('cms-hidden', !!on); },
    // peers: [{ name, color, owner, block, path }]
    peers: function (list) {
      D.querySelectorAll('.cms-peer, .cms-peer-lock').forEach(function (el) { el.classList.remove('cms-peer', 'cms-peer-lock'); el.style.removeProperty('--peer'); el.removeAttribute('data-cms-peer'); });
      (list || []).forEach(function (p) {
        var el = p.path ? fieldEl(p.owner, p.block, p.path) : blockEl(p.owner, p.block);
        if (!el) return;
        el.classList.add('cms-peer'); if (p.path) el.classList.add('cms-peer-lock');
        el.style.setProperty('--peer', p.color); el.setAttribute('data-cms-peer', p.name);
      });
    },
    refreshToolbar: toolbar,
    deactivate: deactivate,
  };
  ed.frameReady(window.CMSFrame, window);
})();
