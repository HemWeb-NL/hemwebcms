// HemWeb CMS: thumbnails for videos.
//  App.autoPoster(media, file?)  picks a good frame by itself (a tenth in; skips black, white and flat frames) and stores it
//  App.avDetails(media, onChange) the dialog of a video or sound file: play it, choose a frame (a strip of frames or the
//                                 frame shown in the player), upload an own picture or take one from the library.
// Frames are taken in this browser (video + canvas) and uploaded as JPEG; the server turns them into WebP.
(function () {
  'use strict';
  var App = window.App, $ = App.$, $$ = App.$$, esc = App.esc;

  function loadVideo(src) {
    return new Promise(function (resolve, reject) {
      var v = document.createElement('video');
      v.muted = true; v.preload = 'auto'; v.playsInline = true;
      var t = setTimeout(function () { reject(new Error('The video could not be read in this browser')); }, 20000);
      v.onloadeddata = function () { clearTimeout(t); resolve(v); };
      v.onerror = function () { clearTimeout(t); reject(new Error('The video could not be read in this browser')); };
      v.src = src;
    });
  }
  // move to a moment and wait until that frame is shown
  function seek(v, t) {
    return new Promise(function (resolve) {
      var done = false;
      var finish = function () {
        if (done) return; done = true; v.removeEventListener('seeked', finish);
        if (v.requestVideoFrameCallback) { var s = setTimeout(resolve, 250); v.requestVideoFrameCallback(function () { clearTimeout(s); resolve(); }); }
        else setTimeout(resolve, 80);
      };
      v.addEventListener('seeked', finish);
      setTimeout(finish, 5000);
      var end = isFinite(v.duration) && v.duration ? v.duration - 0.05 : 0;
      v.currentTime = Math.max(0, Math.min(t, end));
    });
  }
  function grab(v, max) {
    var w = v.videoWidth, h = v.videoHeight;
    if (!w || !h) return null;
    var sc = Math.min(1, (max || 1920) / w), c = document.createElement('canvas');
    c.width = Math.round(w * sc); c.height = Math.round(h * sc);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c;
  }
  // how bright the frame is and how much it varies (a black or one-colour frame makes a poor thumbnail)
  function look(c) {
    var s = document.createElement('canvas'); s.width = 32; s.height = 18;
    var g = s.getContext('2d'); g.drawImage(c, 0, 0, 32, 18);
    var d = g.getImageData(0, 0, 32, 18).data, n = d.length / 4, sum = 0, sq = 0;
    for (var i = 0; i < d.length; i += 4) { var l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; sum += l; sq += l * l; }
    var mean = sum / n;
    return { mean: mean, spread: Math.sqrt(Math.max(0, sq / n - mean * mean)) };
  }
  var good = function (l) { return l.mean > 20 && l.mean < 235 && l.spread > 14; };
  function save(m, c) {
    return new Promise(function (resolve) { c.toBlob(resolve, 'image/jpeg', 0.88); }).then(function (b) {
      if (!b) throw new Error('The frame could not be stored');
      var fd = new FormData(); fd.append('file', b, String(m.original || m.filename || 'video').replace(/\.[a-z0-9]+$/i, '') + '-thumbnail.jpg');
      return App.api('POST', '/media/' + m.id + '/poster', fd);
    }).then(function (r) { return r.media; });
  }

  App.autoPoster = function (m, file) {
    var url = file ? URL.createObjectURL(file) : m.url;
    return loadVideo(url).then(function (v) {
      var d = isFinite(v.duration) ? v.duration : 0;
      var times = d ? [0.1, 0.25, 0.5, 0.33, 0.05, 0.75].map(function (x) { return d * x; }) : [0];
      var best = null;
      return times.reduce(function (p, t) {
        return p.then(function () {
          if (best && best.good) return;
          return seek(v, t).then(function () {
            var c = grab(v); if (!c) return;
            var l = look(c), score = l.spread + (good(l) ? 100 : 0) - Math.abs(l.mean - 128) / 4;
            if (!best || score > best.score) best = { c: c, score: score, good: good(l) };
          });
        });
      }, Promise.resolve()).then(function () { v.removeAttribute('src'); v.load(); return best ? save(m, best.c) : null; });
    }).finally(function () { if (file) URL.revokeObjectURL(url); });
  };

  var size = function (b) { return b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; };

  App.avDetails = function (m, onChange, opts) {
    opts = opts || {};
    var isVideo = m.kind === 'video';
    var body = '<div class="av-details' + (isVideo ? '' : ' is-audio') + '">' +
      '<div class="av-player">' + (isVideo
        ? '<video controls preload="metadata" playsinline src="' + esc(m.url) + '"' + (m.poster ? ' poster="' + esc(m.poster) + '"' : '') + '></video>'
        : '<div class="av-audio-art">' + App.icon('music') + '</div><audio controls preload="metadata" src="' + esc(m.url) + '"></audio>') + '</div>' +
      '<div class="av-side">' +
      (isVideo ? '<h3>Thumbnail</h3><p class="small muted">Shown before the video plays, in the media library and when the page is shared.</p>' +
        '<div class="av-poster" id="av-poster"></div>' +
        '<div class="av-actions">' +
        '<button type="button" class="btn btn-sm btn-red" data-av="auto">' + App.icon('sparkle') + 'Generate automatically</button>' +
        '<button type="button" class="btn btn-sm" data-av="current">' + App.icon('image') + 'Use the frame in the player</button>' +
        '<button type="button" class="btn btn-sm" data-av="frames">' + App.icon('film') + 'Choose a frame</button>' +
        '<label class="btn btn-sm">' + App.icon('download') + 'Upload an image<input type="file" accept="image/*" hidden data-av-file></label>' +
        '<button type="button" class="btn btn-sm" data-av="library">' + App.icon('grid') + 'From the media library</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-av="remove">' + App.icon('trash') + 'Remove</button>' +
        '</div>' : '') +
      '<label class="field av-alt"><span>' + (m.kind === 'subtitles' ? 'Description' : 'Title / description (for screen readers and search)') + '</span><input id="av-alt" value="' + esc(m.alt || '') + '"></label>' +
      '<dl class="av-info">' +
      (m.duration ? '<dt>Length</dt><dd>' + App.clock(m.duration) + '</dd>' : '') +
      (m.width && m.height ? '<dt>Size</dt><dd>' + m.width + ' × ' + m.height + '</dd>' : '') +
      '<dt>File</dt><dd translate="no">' + esc(m.mime || '') + (m.size ? ' · ' + size(m.size) : '') + '</dd>' +
      '<dt>Address</dt><dd><code translate="no">' + esc(m.url) + '</code></dd></dl></div>' + (isVideo ? '<div class="av-frames" id="av-frames" hidden></div>' : '') + '</div>';
    var dlg = App.modal(m.original || m.filename, body, { wide: true, foot: (opts.onDelete ? '<button class="btn btn-danger" data-av-del>Delete</button>' : '') + '<span class="grow"></span><button class="btn" data-close>Close</button><button class="btn btn-red" data-av-save>Save</button>' });
    var root = dlg.el, player = $('.av-player video, .av-player audio', root);
    dlg.el.querySelector('.modal-head h2').setAttribute('translate', 'no');
    $('[data-av-save]', root).addEventListener('click', function () {
      App.api('PUT', '/media/' + m.id, { alt: $('#av-alt', root).value }).then(function () { m.alt = $('#av-alt', root).value; dlg.close(); App.toast('Saved'); if (onChange) onChange(m); }).catch(App.fail);
    });
    var del = $('[data-av-del]', root);
    if (del) del.addEventListener('click', function () {
      App.confirm(isVideo ? 'Delete this video and its thumbnail?' : 'Delete this file?', 'Delete', true).then(function (ok) {
        if (!ok) return;
        opts.onDelete(false).then(function () { dlg.close(); }, function (e) {
          if (e.status !== 409 && !(e.data && e.data.used)) return App.fail(e);
          App.confirm(App.t('This file is still used on the site ({}). Delete it anyway? Those places will show an empty spot.', ((e.data && e.data.used) || []).join(', ')), 'Delete anyway', true).then(function (again) { if (again) opts.onDelete(true).then(function () { dlg.close(); }).catch(App.fail); });
        });
      });
    });
    if (m.kind === 'subtitles') { $('.av-player', root).innerHTML = '<div class="av-audio-art">' + App.icon('text') + '</div>'; return dlg; }
    if (!isVideo) return dlg;

    var showPoster = function () {
      $('#av-poster', root).innerHTML = m.poster ? '<img src="' + esc(m.poster) + '" alt="">' : '<span class="muted small">No thumbnail yet</span>';
      if (m.poster) player.setAttribute('poster', m.poster); else player.removeAttribute('poster');
      $('[data-av=remove]', root).hidden = !m.poster;
    };
    var changed = function (row) { if (row) { m = Object.assign(m, row); showPoster(); if (onChange) onChange(m); App.toast('Thumbnail saved'); } };
    var busy = function (btn, p) { $$('.av-actions .btn', root).forEach(function (b) { b.disabled = true; }); if (btn) btn.classList.add('busy'); return p.catch(function (e) { App.toast(e.message || String(e), 'err'); }).finally(function () { $$('.av-actions .btn', root).forEach(function (b) { b.disabled = false; }); if (btn) btn.classList.remove('busy'); }); };
    showPoster();

    var strip = function () {
      var box = $('#av-frames', root);
      box.hidden = false; box.innerHTML = '<p class="small muted">Reading frames…</p>';
      return loadVideo(m.url).then(function (v) {
        var d = isFinite(v.duration) ? v.duration : 0, n = 12, times = [];
        for (var i = 0; i < n; i++) times.push(d ? d * (i + 0.5) / n : 0);
        box.innerHTML = '<p class="small muted">Click a frame to use it. To pick an exact moment: pause the player there and choose “Use the frame in the player”.</p><div class="av-frame-grid"></div>';
        var grid = $('.av-frame-grid', box);
        return times.reduce(function (p, t) {
          return p.then(function () {
            return seek(v, t).then(function () {
              var c = grab(v, 320); if (!c) return;
              var b = document.createElement('button'); b.type = 'button'; b.className = 'av-frame'; b.setAttribute('data-t', t);
              b.title = App.clock(t); b.appendChild(c);
              var s = document.createElement('span'); s.textContent = App.clock(t); b.appendChild(s);
              grid.appendChild(b);
            });
          });
        }, Promise.resolve()).then(function () {
          grid.addEventListener('click', function (e) {
            var b = e.target.closest('.av-frame'); if (!b) return;
            $$('.av-frame', grid).forEach(function (x) { x.classList.toggle('on', x === b); });
            var t = +b.getAttribute('data-t');
            player.currentTime = t;
            busy(null, seek(v, t).then(function () { return save(m, grab(v)); }).then(changed));
          });
        });
      });
    };

    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-av]'); if (!b) return;
      var a = b.getAttribute('data-av');
      if (a === 'auto') busy(b, App.autoPoster(m).then(changed));
      if (a === 'current') {
        if (!player.videoWidth) { App.toast('Play the video for a moment first, then pause it where you want', 'err'); return; }
        player.pause();
        busy(b, Promise.resolve().then(function () { return save(m, grab(player)); }).then(changed));
      }
      if (a === 'frames') busy(b, strip());
      if (a === 'library') App.pickMedia('image').then(function (url) { if (url) busy(b, App.api('POST', '/media/' + m.id + '/poster', { url: url }).then(function (r) { changed(r.media); })); });
      if (a === 'remove') busy(b, App.api('POST', '/media/' + m.id + '/poster', { url: '' }).then(function (r) { changed(r.media); }));
    });
    var fileInput = $('[data-av-file]', root);
    fileInput.addEventListener('change', function () {
      var f = fileInput.files[0]; fileInput.value = '';
      if (!f) return;
      var fd = new FormData(); fd.append('file', f);
      busy(fileInput.parentNode, App.api('POST', '/media/' + m.id + '/poster', fd).then(function (r) { changed(r.media); }));
    });
    // dropping an image on the thumbnail works too
    var pz = $('#av-poster', root);
    pz.addEventListener('dragover', function (e) { if (App.dragHasFiles(e)) { e.preventDefault(); pz.classList.add('drop-over'); } });
    pz.addEventListener('dragleave', function () { pz.classList.remove('drop-over'); });
    pz.addEventListener('drop', function (e) {
      e.preventDefault(); pz.classList.remove('drop-over');
      var f = App.imageFiles(e.dataTransfer.files)[0]; if (!f) { App.toast('Drop an image (jpg, png, gif, webp or avif)', 'err'); return; }
      var fd = new FormData(); fd.append('file', f);
      busy(null, App.api('POST', '/media/' + m.id + '/poster', fd).then(function (r) { changed(r.media); }));
    });
    return dlg;
  };
})();
