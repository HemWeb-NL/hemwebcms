/* Live chat widget (module: support). Vanilla, no dependencies. Talks to /support/* over fetch and
   polls for new messages while open. The AI answers from the site's own content; a visitor can ask
   for a person. Config comes from <script type="application/json" data-support-config>. */
(function () {
  'use strict';
  var cfgEl = document.querySelector('script[data-support-config]');
  if (!cfgEl) return;
  var CFG; try { CFG = JSON.parse(cfgEl.textContent); } catch (e) { return; }
  var LS = 'hemweb_support';
  var state = { thread: 0, token: '', lastId: 0, open: false, poll: null, started: false, busy: false };
  try { var saved = JSON.parse(localStorage.getItem(LS) || '{}'); if (saved.thread) { state.thread = saved.thread; state.token = saved.token; } } catch (e) {}

  function el(tag, attrs, html) { var e = document.createElement(tag); if (attrs) for (var k in attrs) e.setAttribute(k, attrs[k]); if (html != null) e.innerHTML = html; return e; }
  function save() { try { localStorage.setItem(LS, JSON.stringify({ thread: state.thread, token: state.token })); } catch (e) {} }
  function api(path, body) {
    return fetch('/support/' + path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }); });
  }

  // ---- sound effects (Web Audio, synthesised; unlocked on the first gesture) ----
  var actx = null, muted = false;
  try { muted = localStorage.getItem('hemweb_support_muted') === '1'; } catch (e) {}
  function audio() { if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = false; } } if (actx && actx.state === 'suspended') actx.resume(); return actx; }
  function ping(kind) {
    if (muted) return; var a = audio(); if (!a) return; var now = a.currentTime;
    var notes = kind === 'out' ? [[620, 0, 0.045, 0.05]] : [[587.33, 0, 0.09, 0.11], [880, 0.08, 0.14, 0.11]];
    notes.forEach(function (n) {
      var o = a.createOscillator(), g = a.createGain();
      o.type = 'sine'; o.frequency.value = n[0];
      g.gain.setValueAtTime(0.0001, now + n[1]); g.gain.linearRampToValueAtTime(n[3], now + n[1] + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, now + n[1] + n[2]);
      o.connect(g); g.connect(a.destination); o.start(now + n[1]); o.stop(now + n[1] + n[2] + 0.03);
    });
  }

  // ---- UI ----
  var root = el('div', { class: 'hw-chat', 'aria-live': 'polite' });
  var btn = el('button', { class: 'hw-chat__btn', type: 'button', 'aria-label': 'Chat' },
    '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4V6a2 2 0 0 1 2-2Z"/></svg>');
  var panel = el('div', { class: 'hw-chat__panel', role: 'dialog', 'aria-label': 'Chat', hidden: 'hidden' });
  var head = el('div', { class: 'hw-chat__head' },
    '<span class="hw-chat__title">' + escapeHtml(CFG.name || 'Chat') + '</span>' +
    '<span class="hw-chat__status" data-status></span>' +
    '<button class="hw-chat__mute" type="button" data-mute aria-label="Sound">🔔</button>' +
    '<button class="hw-chat__x" type="button" aria-label="Close">×</button>');
  var log = el('div', { class: 'hw-chat__log', 'data-log': '' });
  var foot = el('form', { class: 'hw-chat__foot' });
  foot.innerHTML = '<textarea rows="1" placeholder="…" aria-label="Message" required></textarea><button type="submit" aria-label="Send">↑</button>';
  var tools = el('div', { class: 'hw-chat__tools' }, '<button type="button" class="hw-chat__human" data-human>' + t('Talk to a person') + '</button>');
  panel.appendChild(head); panel.appendChild(log); panel.appendChild(tools); panel.appendChild(foot);
  root.appendChild(panel); root.appendChild(btn);
  document.body.appendChild(root);

  function t(s) { var nl = (document.documentElement.lang || '').indexOf('nl') === 0; var m = { 'Talk to a person': 'Praat met een medewerker', 'Online': 'Online', 'We’ll reply by email': 'We antwoorden per e-mail', 'Your email': 'Je e-mailadres', 'Send': 'Sturen' }; return nl && m[s] ? m[s] : s; }
  function escapeHtml(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function setStatus(online) { head.querySelector('[data-status]').textContent = online ? '● ' + t('Online') : ''; }
  function addLine(role, text, author) {
    var who = role === 'visitor' ? '' : (author || (role === 'ai' ? 'AI' : role === 'agent' ? t('Talk to a person') : ''));
    var line = el('div', { class: 'hw-m hw-m--' + role }, (who ? '<span class="hw-m__who">' + escapeHtml(who) + '</span>' : '') + '<p>' + escapeHtml(text).replace(/\n/g, '<br>') + '</p>');
    log.appendChild(line); log.scrollTop = log.scrollHeight;
  }
  function typing(on) { var e = log.querySelector('.hw-typing'); if (on && !e) { log.appendChild(el('div', { class: 'hw-m hw-m--ai hw-typing' }, '<p>…</p>')); log.scrollTop = log.scrollHeight; } else if (!on && e) e.remove(); }

  setStatus(CFG.online);

  var muteBtn = head.querySelector('[data-mute]');
  function renderMute() { muteBtn.textContent = muted ? '🔕' : '🔔'; muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false'); }
  renderMute();
  muteBtn.addEventListener('click', function () { muted = !muted; try { localStorage.setItem('hemweb_support_muted', muted ? '1' : '0'); } catch (e) {} renderMute(); if (!muted) ping('in'); });

  btn.addEventListener('click', openPanel);
  head.querySelector('.hw-chat__x').addEventListener('click', closePanel);
  foot.addEventListener('submit', function (e) { e.preventDefault(); send(); });
  foot.querySelector('textarea').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  tools.querySelector('[data-human]').addEventListener('click', escalate);

  function openPanel() {
    state.open = true; panel.hidden = false; root.classList.add('is-open');
    audio();
    foot.querySelector('textarea').focus();
    if (!log.childElementCount) { if (state.thread) loadHistory(); else addLine('ai', CFG.greeting || 'Hi!'); }
    startPoll();
  }
  function closePanel() { state.open = false; panel.hidden = true; root.classList.remove('is-open'); stopPoll(); }

  function loadHistory() {
    api('thread?thread=' + state.thread + '&token=' + encodeURIComponent(state.token) + '&after=0').then(function (r) {
      if (r.error) { localStorage.removeItem(LS); state.thread = 0; addLine('ai', CFG.greeting || 'Hi!'); return; }
      (r.messages || []).forEach(function (m) { addLine(m.role, m.text, m.author); state.lastId = Math.max(state.lastId, m.id); });
      setStatus(r.online);
    });
  }
  function send() {
    var ta = foot.querySelector('textarea'); var text = ta.value.trim();
    if (!text || state.busy) return;
    ta.value = ''; addLine('visitor', text); state.busy = true; ping('out');
    var go = state.thread ? Promise.resolve() : api('start', { lang: document.documentElement.lang || '', page: location.pathname }).then(function (r) { state.thread = r.thread; state.token = r.token; save(); });
    go.then(function () {
      typing(true);
      return api('message', { thread: state.thread, token: state.token, text: text });
    }).then(function (r) {
      typing(false); state.busy = false;
      if (r && r.reply) { addLine(r.reply.role, r.reply.text, r.reply.author); state.lastId = Math.max(state.lastId, r.reply.id || 0); ping('in'); }
      if (r && r.online != null) setStatus(r.online);
    }).catch(function () { typing(false); state.busy = false; });
  }
  function escalate() {
    if (!state.thread) { addLine('ai', CFG.greeting || 'Hi!'); return; }
    api('escalate', { thread: state.thread, token: state.token }).then(function (r) {
      setStatus(r.online);
      if (!r.online && CFG.collectEmail) { var em = prompt(t('Your email')); if (em) api('escalate', { thread: state.thread, token: state.token, email: em }); }
      addLine('system', r.online ? '' : t('We’ll reply by email'));
    });
  }
  function startPoll() { if (state.poll || !state.thread) return; state.poll = setInterval(function () {
    api('thread?thread=' + state.thread + '&token=' + encodeURIComponent(state.token) + '&after=' + state.lastId).then(function (r) {
      if (!r || !r.messages) return; setStatus(r.online); var got = false;
      r.messages.forEach(function (m) { if (m.role === 'visitor') { state.lastId = Math.max(state.lastId, m.id); return; } addLine(m.role, m.text, m.author); state.lastId = Math.max(state.lastId, m.id); got = true; });
      if (got) ping('in');
    });
  }, 4000); }
  function stopPoll() { if (state.poll) { clearInterval(state.poll); state.poll = null; } }
})();
