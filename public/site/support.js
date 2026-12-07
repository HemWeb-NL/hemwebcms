/* Live chat widget (module: support). Vanilla, no dependencies.
   The AI answers from the site's own content in the background; the widget polls /support/thread and
   shows "typing" while it works. A visitor can ask for a person at any time; when no one is online
   it asks (inline) for an email address. Config: <script type="application/json" data-support-config>.
   A page can bring its own chat button: any element with data-hw-chat-open opens the chat (the round button then
   stays away); data-hw-chat-context (sent along to the server, for the site's own AI context) and
   data-hw-chat-message (sent as the visitor's first message) on it are optional. Scripts can use
   window.HemwebChat: open({ context, message }), close(), setContext(text). Links in answers are clickable. */
(function () {
  'use strict';
  // its stylesheet comes with this script (support.css next to it, same version), so it never holds up the page itself
  var me = document.currentScript;
  var cfgEl = document.querySelector('script[data-support-config]');
  if (!cfgEl || window.__hwChat) return;
  window.__hwChat = true;
  var CFG; try { CFG = JSON.parse(cfgEl.textContent); } catch (e) { return; }

  var NL = (CFG.lang || document.documentElement.lang || '').indexOf('nl') === 0;
  var TXT = NL ? {
    chat: 'Chat', open: 'Open de chat', close: 'Sluit de chat', sound: 'Geluid aan of uit',
    online: 'Online — we reageren meteen', ai: 'AI-assistent', away: 'Niemand online · we antwoorden per e-mail',
    placeholder: 'Typ je bericht…', send: 'Versturen', person: 'Praat met een medewerker', asked: 'Je hebt om een medewerker gevraagd',
    you: 'Jij', aiName: 'AI-assistent', agent: 'Medewerker', failed: 'Niet verstuurd — opnieuw proberen',
    mailAsk: 'Laat je e-mailadres achter, dan antwoorden we daar.', mailPh: 'jij@voorbeeld.nl', mailSend: 'Opslaan', mailBad: 'Dat e-mailadres klopt niet.',
    gone: 'Dit gesprek is verlopen. Stuur een nieuw bericht om opnieuw te beginnen.', slow: 'Je stuurt veel berichten achter elkaar. Wacht even.'
  } : {
    chat: 'Chat', open: 'Open the chat', close: 'Close the chat', sound: 'Sound on or off',
    online: 'Online — we reply right away', ai: 'AI assistant', away: 'No one online · we reply by email',
    placeholder: 'Type your message…', send: 'Send', person: 'Talk to a person', asked: 'You asked for a person',
    you: 'You', aiName: 'AI assistant', agent: 'Team', failed: 'Not sent — try again',
    mailAsk: 'Leave your email and we’ll reply there.', mailPh: 'you@example.com', mailSend: 'Save', mailBad: 'That email address doesn’t look right.',
    gone: 'This conversation has expired. Send a new message to start again.', slow: 'You’re sending a lot of messages. Please wait a moment.'
  };

  var LS = 'hemweb_support', LSM = 'hemweb_support_muted';
  var S = { thread: 0, token: '', lastId: 0, seen: 0, open: false, timer: null, status: 'ai', online: !!CFG.online, typing: false, hasEmail: false, sending: 0, unread: 0, context: '' };
  try { var sv = JSON.parse(localStorage.getItem(LS) || '{}'); if (sv.thread && sv.token) { S.thread = sv.thread; S.token = sv.token; S.seen = sv.seen || 0; } } catch (e) {}
  var muted = false; try { muted = localStorage.getItem(LSM) === '1'; } catch (e) {}
  function save() { try { localStorage.setItem(LS, JSON.stringify({ thread: S.thread, token: S.token, seen: S.seen })); } catch (e) {} }
  function forget() { S.thread = 0; S.token = ''; S.lastId = 0; S.seen = 0; S.status = 'ai'; S.hasEmail = false; try { localStorage.removeItem(LS); } catch (e) {} }

  function api(path, body) {
    return fetch('/support/' + path, { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j._status = r.status; return j; }); });
  }

  // ---- sound effects (Web Audio, synthesised; unlocked by the first click) ----
  var actx = null;
  function audio() { if (actx === null) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = false; } } if (actx && actx.state === 'suspended') actx.resume(); return actx; }
  function ping(kind) {
    if (muted) return; var a = audio(); if (!a) return; var now = a.currentTime;
    var notes = kind === 'out' ? [[660, 0, 0.05, 0.045]] : [[587.33, 0, 0.1, 0.1], [880, 0.08, 0.16, 0.1]];
    notes.forEach(function (n) {
      var o = a.createOscillator(), g = a.createGain();
      o.type = 'sine'; o.frequency.value = n[0];
      g.gain.setValueAtTime(0.0001, now + n[1]); g.gain.linearRampToValueAtTime(n[3], now + n[1] + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, now + n[1] + n[2]);
      o.connect(g); g.connect(a.destination); o.start(now + n[1]); o.stop(now + n[1] + n[2] + 0.03);
    });
  }

  // ---- building blocks ----
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  var SVG = 'http://www.w3.org/2000/svg';
  function icon(paths, size, cls) {
    var s = document.createElementNS(SVG, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('aria-hidden', 'true');
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2.2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    s.style.width = size + 'px'; s.style.height = size + 'px';   // inline, so a site's svg rules can't resize it
    if (cls) s.setAttribute('class', cls);
    paths.forEach(function (d) { var p = document.createElementNS(SVG, 'path'); p.setAttribute('d', d); s.appendChild(p); });
    return s;
  }
  var I = {
    chat: ['M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5z'],
    x: ['M6 6l12 12', 'M18 6L6 18'],
    send: ['M5 12h13', 'M13 6l6 6-6 6'],
    bell: ['M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z', 'M10 20.5a2 2 0 0 0 4 0'],
    bellOff: ['M6 16V11a6 6 0 0 1 9.5-4.9', 'M18 11v5l1.5 2H8', 'M10 20.5a2 2 0 0 0 4 0', 'M4 4l16 16']
  };
  function btn(cls, label, kids) { var b = h('button', cls); b.type = 'button'; b.setAttribute('aria-label', label); b.title = label; kids.forEach(function (k) { b.appendChild(k); }); return b; }

  var root = h('div', 'hw-chat');
  var panel = h('div', 'hw-chat__panel'); panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', CFG.name || TXT.chat);
  var head = h('div', 'hw-chat__head');
  var who = h('div', 'hw-chat__who');
  var title = h('strong', 'hw-chat__title', CFG.name || TXT.chat);
  var status = h('span', 'hw-chat__status'); var dot = h('span', 'hw-chat__dot'); var statusText = h('span', '', '');
  status.appendChild(dot); status.appendChild(statusText); who.appendChild(title); who.appendChild(status);
  var muteBtn = btn('hw-chat__icon', TXT.sound, [icon(I.bell, 18)]);
  var closeBtn = btn('hw-chat__icon hw-chat__close', TXT.close, [icon(I.x, 18)]);
  head.appendChild(who); head.appendChild(muteBtn); head.appendChild(closeBtn);

  var log = h('div', 'hw-chat__log'); log.setAttribute('aria-live', 'polite');

  var mailBox = h('div', 'hw-chat__mail'); mailBox.hidden = true;
  var mailP = h('p', '', TXT.mailAsk); var mailForm = h('form', ''); var mailIn = h('input', ''); mailIn.type = 'email'; mailIn.placeholder = TXT.mailPh; mailIn.autocomplete = 'email'; mailIn.setAttribute('aria-label', TXT.mailPh);
  var mailBtn = h('button', '', TXT.mailSend); mailBtn.type = 'submit'; var mailErr = h('p', 'hw-chat__mail-error'); mailErr.hidden = true;
  mailForm.appendChild(mailIn); mailForm.appendChild(mailBtn); mailBox.appendChild(mailP); mailBox.appendChild(mailForm); mailBox.appendChild(mailErr);

  var foot = h('div', 'hw-chat__foot');
  var form = h('form', 'hw-chat__form');
  var input = h('textarea', 'hw-chat__input'); input.rows = 1; input.placeholder = TXT.placeholder; input.setAttribute('aria-label', TXT.placeholder); input.maxLength = 4000;
  var sendBtn = btn('hw-chat__send', TXT.send, [icon(I.send, 20)]); sendBtn.type = 'submit'; sendBtn.disabled = true;
  form.appendChild(input); form.appendChild(sendBtn);
  var meta = h('div', 'hw-chat__meta'); var humanBtn = h('button', 'hw-chat__human', TXT.person); humanBtn.type = 'button'; var metaNote = h('span', '', '');
  meta.appendChild(humanBtn); meta.appendChild(metaNote);
  foot.appendChild(form); foot.appendChild(meta);
  panel.appendChild(head); panel.appendChild(log); panel.appendChild(mailBox); panel.appendChild(foot);

  var fab = btn('hw-chat__fab', TXT.open, [icon(I.chat, 26, 'hw-i-chat'), icon(I.x, 24, 'hw-i-close')]);
  fab.setAttribute('aria-expanded', 'false');
  var badge = h('span', 'hw-chat__badge'); badge.hidden = true; var live = h('span', 'hw-chat__live'); live.hidden = true;
  fab.appendChild(badge); fab.appendChild(live);
  root.appendChild(panel); root.appendChild(fab);
  // shown once its styles are in (never an unstyled button); also when they fail to load
  if (!document.querySelector('link[href*="/site-assets/support.css"]') && me && me.src) {
    root.style.visibility = 'hidden';
    var css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = me.src.replace(/support\.js(\?[^#]*)?$/, 'support.css$1');
    css.onload = css.onerror = function () { root.style.visibility = ''; };
    document.head.appendChild(css);
  }
  document.body.appendChild(root);

  // ---- rendering ----
  var rendered = {};   // server message id -> element
  // answers may hold links: [words](/page) or a bare address. Only this site's pages and http(s) addresses become links;
  // **words** is bold, *words* italic. Everything else stays text (textContent: nothing from the server is read as HTML).
  var LINK = /\[([^\]\n]{1,200})\]\(((?:https?:\/\/|\/)[^\s)]{0,500})\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|\*\*([^*\n]{1,200})\*\*|\*([^*\s](?:[^*\n]{0,198}[^*\s])?)\*/g;
  function richText(p, text) {
    var at = 0, m; LINK.lastIndex = 0;
    while ((m = LINK.exec(text))) {
      if (m.index > at) p.appendChild(document.createTextNode(text.slice(at, m.index)));
      if (m[4]) { var b = h('strong', 'hw-m__b', m[4]); p.appendChild(b); }
      else if (m[5]) p.appendChild(h('em', 'hw-m__i', m[5]));
      else {
        var href = m[2] || m[3], a = h('a', 'hw-m__link', m[1] || m[3]);
        var own = href.charAt(0) === '/' && href.charAt(1) !== '/';
        try { if (!own && new URL(href).host === location.host) own = true; } catch (e) {}
        a.href = href; if (!own) { a.target = '_blank'; a.rel = 'noopener nofollow'; }
        p.appendChild(a);
      }
      at = m.index + m[0].length;
    }
    if (at < text.length) p.appendChild(document.createTextNode(text.slice(at)));
  }
  function bubble(role, text, author) {
    var m = h('div', 'hw-m hw-m--' + role);
    var label = role === 'ai' ? TXT.aiName : role === 'agent' ? (author && author !== 'agent' ? author : TXT.agent) : '';
    if (label) m.appendChild(h('span', 'hw-m__who', label));
    var p = h('p', 'hw-m__text');
    if (role === 'ai' || role === 'agent') richText(p, String(text || '')); else p.textContent = String(text || '');
    m.appendChild(p);
    return m;
  }
  function scroll() { log.scrollTop = log.scrollHeight; }
  function add(msg) {
    if (msg.id && rendered[msg.id]) return false;
    var el = bubble(msg.role, msg.text, msg.author);
    if (msg.id) rendered[msg.id] = el;
    log.insertBefore(el, typingEl.parentNode === log ? typingEl : null); scroll();
    if (msg.id) S.lastId = Math.max(S.lastId, msg.id);
    return true;
  }
  var typingEl = h('div', 'hw-m hw-m--ai hw-typing'); (function () { typingEl.appendChild(h('span', 'hw-m__who', TXT.aiName)); var p = h('p', 'hw-m__text'); for (var i = 0; i < 3; i++) p.appendChild(h('i')); typingEl.appendChild(p); })();
  function setTyping(on) { S.typing = on; if (on && typingEl.parentNode !== log) { log.appendChild(typingEl); scroll(); } else if (!on && typingEl.parentNode === log) log.removeChild(typingEl); }

  function renderStatus() {
    var online = S.online;
    status.classList.toggle('is-online', online);
    statusText.textContent = online ? TXT.online : (CFG.ai ? TXT.ai : TXT.away);
    live.hidden = !online;
    var asked = S.status === 'escalated' || S.status === 'open';
    humanBtn.hidden = asked; metaNote.textContent = asked ? TXT.asked : '';
    mailBox.hidden = !(S.thread && asked && !online && CFG.collectEmail && !S.hasEmail);
    // the AI only (setting "handover" off): no person in this chat, so no button or e-mail question for one
    if (CFG.handover === false) { meta.hidden = true; mailBox.hidden = true; status.classList.remove('is-online'); statusText.textContent = TXT.ai; live.hidden = true; }
  }
  function renderMute() { muteBtn.replaceChild(icon(muted ? I.bellOff : I.bell, 18), muteBtn.firstChild); muteBtn.setAttribute('aria-pressed', muted ? 'false' : 'true'); }
  function renderBadge() { badge.hidden = !S.unread || S.open; badge.textContent = S.unread > 9 ? '9+' : String(S.unread); }
  function grow() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight + 2, 120) + 'px'; sendBtn.disabled = !input.value.trim(); }

  // ---- talking to the server ----
  function apply(r, quiet) {
    if (!r || r._status === 403) { if (r && r._status === 403) { forget(); add({ role: 'system', text: TXT.gone }); } return; }
    if (r.online != null) S.online = !!r.online;
    if (r.status) S.status = r.status;
    if (r.hasEmail != null) S.hasEmail = !!r.hasEmail;
    var got = 0;
    (r.messages || []).forEach(function (m) {
      if (m.role === 'visitor') { S.lastId = Math.max(S.lastId, m.id); if (!rendered[m.id] && !pendingText[m.text]) add(m); return; }
      if (add(m)) got++;
    });
    setTyping(!!r.typing);
    renderStatus();
    if (got) {
      if (!quiet) ping('in');
      if (!S.open) { S.unread += got; renderBadge(); } else { S.seen = S.lastId; save(); }
    }
  }
  var pendingText = {};
  function poll() {
    if (!S.thread) return;
    api('thread?thread=' + S.thread + '&token=' + encodeURIComponent(S.token) + '&after=' + S.lastId).then(function (r) { apply(r); schedule(); }, schedule);
  }
  function schedule() {
    clearTimeout(S.timer); if (!S.thread) return;
    S.timer = setTimeout(poll, S.typing || S.sending ? 1500 : S.open ? 4000 : 15000);
  }
  function ensureThread() {
    if (S.thread) return Promise.resolve();
    return api('start', { lang: CFG.lang || document.documentElement.lang || '', page: location.pathname, context: S.context }).then(function (r) {
      if (!r.thread) throw new Error('start');
      S.thread = r.thread; S.token = r.token; S.lastId = 0; save();
    });
  }

  function send(text, el) {
    text = (text || '').trim(); if (!text) return;
    if (!el) { el = bubble('visitor', text); el.classList.add('is-sending'); log.insertBefore(el, typingEl.parentNode === log ? typingEl : null); scroll(); ping('out'); }
    pendingText[text] = true; S.sending++;
    ensureThread().then(function () {
      return api('message', { thread: S.thread, token: S.token, text: text, lang: CFG.lang || document.documentElement.lang || '', page: location.pathname, context: S.context });
    }).then(function (r) {
      S.sending--; delete pendingText[text];
      if (r._status === 403) { forget(); return send(text, el); }
      if (r._status === 429) { failed(el, text, TXT.slow); return; }
      if (!r.ok) { failed(el, text, TXT.failed); return; }
      el.classList.remove('is-sending', 'is-failed'); var rt = el.querySelector('.hw-m__retry'); if (rt) rt.remove();
      rendered[r.id] = el; S.lastId = Math.max(S.lastId, r.id); S.seen = S.lastId; save();
      apply({ online: r.online, status: r.status, typing: r.typing }, true);
      schedule();
    }).catch(function () { S.sending = Math.max(0, S.sending - 1); delete pendingText[text]; failed(el, text, TXT.failed); });
  }
  function failed(el, text, why) {
    el.classList.remove('is-sending'); el.classList.add('is-failed');
    var old = el.querySelector('.hw-m__retry'); if (old) old.remove();
    var b = h('button', 'hw-m__retry', why); b.type = 'button';
    b.addEventListener('click', function () { b.remove(); el.classList.add('is-sending'); send(text, el); });
    el.appendChild(b);
  }

  // ---- open / close ----
  function openPanel() {
    S.open = true; panel.hidden = false; root.classList.add('is-open'); document.documentElement.classList.add('hw-chat-open');
    fab.setAttribute('aria-expanded', 'true'); fab.setAttribute('aria-label', TXT.close); fab.title = TXT.close;
    launchers.forEach(function (l) { l.setAttribute('aria-expanded', 'true'); });
    S.unread = 0; renderBadge(); audio();
    if (!log.childElementCount) {
      add({ role: 'ai', text: CFG.greeting || (NL ? 'Hoi! Waarmee kunnen we je helpen?' : 'Hi! How can we help?') });
      if (S.thread) api('thread?thread=' + S.thread + '&token=' + encodeURIComponent(S.token) + '&after=0').then(function (r) { apply(r, true); S.seen = S.lastId; save(); schedule(); });
    }
    S.seen = S.lastId; save();
    renderStatus(); schedule();
    if (window.matchMedia('(hover: hover)').matches) setTimeout(function () { input.focus(); }, 30);
  }
  function closePanel() {
    S.open = false; panel.hidden = true; root.classList.remove('is-open'); document.documentElement.classList.remove('hw-chat-open');
    fab.setAttribute('aria-expanded', 'false'); fab.setAttribute('aria-label', TXT.open); fab.title = TXT.open;
    launchers.forEach(function (l) { l.setAttribute('aria-expanded', 'false'); });
    schedule(); (opener && document.contains(opener) ? opener : launchers[0] || fab).focus();
  }

  fab.addEventListener('click', function () { if (S.open) closePanel(); else openPanel(); });

  // ---- the page's own chat buttons, and window.HemwebChat ----
  var launchers = [], opener = null;
  function openWith(opts, from) {
    opts = opts || {};
    if (typeof opts.context === 'string') S.context = opts.context.slice(0, 4000);
    opener = from || null;
    if (!S.open) openPanel();
    if (opts.message) send(String(opts.message).slice(0, 4000));
  }
  function bindLaunchers() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-hw-chat-open]'), function (el) {
      if (el.__hwChat) return; el.__hwChat = true; launchers.push(el);
      el.hidden = false; el.setAttribute('aria-expanded', 'false'); el.setAttribute('aria-haspopup', 'dialog');
      el.addEventListener('click', function (e) {
        e.preventDefault();
        var msg = el.getAttribute('data-hw-chat-message');
        if (S.open && !msg && opener === el) { closePanel(); return; }
        openWith({ context: el.hasAttribute('data-hw-chat-context') ? el.getAttribute('data-hw-chat-context') : undefined, message: msg }, el);
      });
    });
    // a page with a chat button of its own does not get the round one; the unread count goes on its button
    var main = launchers.filter(function (l) { return !l.hasAttribute('data-hw-chat-message'); })[0];
    root.classList.toggle('hw-chat--own-button', !!main);
    if (main && badge.parentNode !== main) { main.appendChild(badge); main.classList.add('hw-chat-launcher'); main.appendChild(live); }
  }
  bindLaunchers();
  window.HemwebChat = {
    open: function (opts) { openWith(opts); },
    close: function () { if (S.open) closePanel(); },
    toggle: function () { if (S.open) closePanel(); else openWith(); },
    setContext: function (c) { S.context = typeof c === 'string' ? c.slice(0, 4000) : ''; },
    refresh: bindLaunchers,
    isOpen: function () { return S.open; }
  };
  try { document.dispatchEvent(new CustomEvent('hemweb-chat:ready')); } catch (e) {}
  closeBtn.addEventListener('click', closePanel);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.open) closePanel(); });
  muteBtn.addEventListener('click', function () { muted = !muted; try { localStorage.setItem(LSM, muted ? '1' : '0'); } catch (e) {} renderMute(); if (!muted) ping('in'); });
  input.addEventListener('input', grow);
  input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit ? form.requestSubmit() : submit(e); } });
  function submit(e) { e.preventDefault(); var t = input.value; if (!t.trim()) return; input.value = ''; grow(); send(t); }
  form.addEventListener('submit', submit);
  humanBtn.addEventListener('click', function () {
    humanBtn.disabled = true;
    ensureThread().then(function () { return api('escalate', { thread: S.thread, token: S.token }); })
      .then(function (r) { humanBtn.disabled = false; apply({ online: r.online, status: r.status || 'escalated', hasEmail: r.hasEmail }, true); poll(); if (!mailBox.hidden) mailIn.focus(); })
      .catch(function () { humanBtn.disabled = false; });
  });
  mailForm.addEventListener('submit', function (e) {
    e.preventDefault(); var em = mailIn.value.trim(); mailErr.hidden = true;
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(em)) { mailErr.textContent = TXT.mailBad; mailErr.hidden = false; return; }
    mailBtn.disabled = true;
    api('escalate', { thread: S.thread, token: S.token, email: em }).then(function (r) {
      mailBtn.disabled = false;
      if (!r.ok) { mailErr.textContent = TXT.mailBad; mailErr.hidden = false; return; }
      apply({ online: r.online, status: r.status, hasEmail: true }, true); poll();
    }, function () { mailBtn.disabled = false; });
  });

  renderMute(); renderStatus();
  // a conversation from an earlier visit: check quietly for replies (the badge shows them)
  if (S.thread) api('thread?thread=' + S.thread + '&token=' + encodeURIComponent(S.token) + '&after=0').then(function (r) {
    if (r._status === 403) { forget(); return; }
    var unseen = (r.messages || []).filter(function (m) { return m.role !== 'visitor' && m.id > S.seen; }).length;
    (r.messages || []).forEach(function (m) { S.lastId = Math.max(S.lastId, m.id); });
    if (r.online != null) S.online = !!r.online; if (r.status) S.status = r.status; if (r.hasEmail != null) S.hasEmail = !!r.hasEmail;
    S.unread = unseen; renderBadge(); renderStatus();
    // only keep polling in the background while the conversation is still going on
    if (r.status && r.status !== 'closed') schedule();
  });
})();
