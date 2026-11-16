// Animated hero backgrounds for the HemWeb themes (Canvas 2D). The theme's body class picks the effect:
// fx-network · fx-particles · fx-waves · fx-rings · fx-stars · fx-rain · fx-shapes  (CSS handles the others).
// Colours come from the theme tokens. Paused when off-screen; a still frame with reduced motion.
(function () {
  'use strict';
  var fx = (document.body.className.match(/\bfx-(\w+)/) || [])[1];
  if (!fx || ['network', 'particles', 'waves', 'rings', 'stars', 'rain', 'shapes'].indexOf(fx) < 0) return;
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var cs = getComputedStyle(document.documentElement);
  var v = function (n, d) { return (cs.getPropertyValue(n) || d).trim(); };
  var INK = v('--hero-ink-rgb', '255,255,255'), A = v('--red-rgb', '225,6,0'), B = v('--red2-rgb', A);
  var rgba = function (rgb, a) { return 'rgba(' + rgb + ',' + a + ')'; };
  var R = Math.random;

  var effects = {
    network: function (W, H) {
      var n = Math.round(Math.min(70, Math.max(24, W * H / 16000))), hub = { x: W * (W > 900 ? .78 : .7), y: H * .45 }, ns = [];
      for (var i = 0; i < n; i++) ns.push({ x: R() * W, y: R() * H, vx: (R() - .5) * .25, vy: (R() - .5) * .25, r: 1.2 + R() * 1.8, red: R() < .06 });
      return function (c, t) {
        var link = Math.min(150, W / 7);
        for (var i = 0; i < ns.length; i++) {
          var a = ns[i]; a.x += a.vx; a.y += a.vy; if (a.x < 0 || a.x > W) a.vx *= -1; if (a.y < 0 || a.y > H) a.vy *= -1;
          for (var j = i + 1; j < ns.length; j++) { var b = ns[j], d = Math.hypot(a.x - b.x, a.y - b.y); if (d < link) { c.strokeStyle = rgba(INK, .14 * (1 - d / link)); c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); } }
          var hd = Math.hypot(a.x - hub.x, a.y - hub.y);
          if (hd < link * 1.7) { c.strokeStyle = rgba(A, .45 * (1 - hd / (link * 1.7))); c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(hub.x, hub.y); c.stroke(); }
          c.fillStyle = a.red ? rgba(A, 1) : rgba(INK, .85); c.beginPath(); c.arc(a.x, a.y, a.r, 0, 6.283); c.fill();
        }
        var p = (Math.sin(t / 700) + 1) / 2;
        c.fillStyle = rgba(A, .14 + p * .1); c.beginPath(); c.arc(hub.x, hub.y, 18 + p * 8, 0, 6.283); c.fill();
        c.fillStyle = rgba(A, 1); c.beginPath(); c.arc(hub.x, hub.y, 7, 0, 6.283); c.fill();
      };
    },
    particles: function (W, H) { // embers rising and fading
      var ps = [], n = Math.round(W * H / 9000);
      var spawn = function (p, init) { p.x = R() * W; p.y = init ? R() * H : H + 10; p.r = .8 + R() * 2.6; p.s = .25 + R() * .9; p.w = R() * 6.28; p.c = R() < .5 ? A : B; p.l = .3 + R() * .6; return p; };
      for (var i = 0; i < n; i++) ps.push(spawn({}, true));
      return function (c) {
        for (var i = 0; i < ps.length; i++) {
          var p = ps[i]; p.y -= p.s; p.w += .02; p.x += Math.sin(p.w) * .35;
          if (p.y < -10) spawn(p);
          var a = p.l * Math.min(1, p.y / H + .2);
          c.fillStyle = rgba(p.c, a); c.beginPath(); c.arc(p.x, p.y, p.r, 0, 6.283); c.fill();
          c.fillStyle = rgba(p.c, a * .18); c.beginPath(); c.arc(p.x, p.y, p.r * 4, 0, 6.283); c.fill();
        }
      };
    },
    waves: function (W, H) {
      var layers = [{ a: .22, amp: 26, k: .006, sp: .0006, y: .62, col: A }, { a: .16, amp: 36, k: .004, sp: -.0004, y: .7, col: B }, { a: .12, amp: 18, k: .009, sp: .0009, y: .78, col: INK }, { a: .1, amp: 44, k: .003, sp: .0003, y: .86, col: A }];
      return function (c, t) {
        layers.forEach(function (l) {
          c.beginPath(); c.moveTo(0, H);
          for (var x = 0; x <= W; x += 8) c.lineTo(x, H * l.y + Math.sin(x * l.k + t * l.sp) * l.amp + Math.sin(x * l.k * 2.3 + t * l.sp * 1.7) * l.amp * .35);
          c.lineTo(W, H); c.closePath(); c.fillStyle = rgba(l.col, l.a); c.fill();
        });
      };
    },
    rings: function (W, H) {
      var cx = W * (W > 900 ? .75 : .5), cy = H * .45, max = Math.hypot(W, H) * .6;
      return function (c, t) {
        for (var i = 0; i < 7; i++) {
          var r = ((t / 40 + i * max / 7) % max);
          c.strokeStyle = rgba(i % 2 ? B : A, .55 * (1 - r / max)); c.lineWidth = 1.5;
          c.beginPath(); c.arc(cx, cy, r, 0, 6.283); c.stroke();
        }
        c.fillStyle = rgba(A, 1); c.beginPath(); c.arc(cx, cy, 6, 0, 6.283); c.fill();
        c.fillStyle = rgba(A, .2); c.beginPath(); c.arc(cx, cy, 16 + Math.sin(t / 500) * 4, 0, 6.283); c.fill();
      };
    },
    stars: function (W, H) {
      var st = []; for (var i = 0; i < W * H / 2600; i++) st.push({ x: R() * W, y: R() * H, z: .2 + R() * .8, tw: R() * 6.28 });
      var shoot = null;
      return function (c, t) {
        st.forEach(function (s) { s.x -= s.z * .15; if (s.x < 0) s.x = W; var a = .35 + .55 * s.z * (.6 + .4 * Math.sin(t / 600 + s.tw)); c.fillStyle = rgba(INK, a); c.fillRect(s.x, s.y, s.z * 1.8, s.z * 1.8); });
        if (!shoot && R() < .006) shoot = { x: R() * W * .8 + W * .2, y: R() * H * .4, l: 0 };
        if (shoot) { shoot.l += 14; var g = c.createLinearGradient(shoot.x, shoot.y, shoot.x - shoot.l, shoot.y + shoot.l * .4); g.addColorStop(0, rgba(A, .9)); g.addColorStop(1, rgba(A, 0)); c.strokeStyle = g; c.lineWidth = 2; c.beginPath(); c.moveTo(shoot.x, shoot.y); c.lineTo(shoot.x - Math.min(shoot.l, 160), shoot.y + Math.min(shoot.l, 160) * .4); c.stroke(); shoot.x -= 9; shoot.y += 3.6; if (shoot.l > 400) shoot = null; }
      };
    },
    rain: function (W, H) { // digital rain: falling streaks with bright heads
      var cols = Math.floor(W / 18), drops = [];
      for (var i = 0; i < cols; i++) drops.push({ y: R() * H, s: 1.5 + R() * 3.5, l: 40 + R() * 140 });
      return function (c) {
        for (var i = 0; i < cols; i++) {
          var d = drops[i], x = i * 18 + 6;
          var g = c.createLinearGradient(x, d.y - d.l, x, d.y); g.addColorStop(0, rgba(A, 0)); g.addColorStop(1, rgba(A, .55));
          c.fillStyle = g; c.fillRect(x, d.y - d.l, 2, d.l);
          c.fillStyle = rgba(INK, .85); c.fillRect(x - .5, d.y - 3, 3, 3);
          d.y += d.s; if (d.y - d.l > H) { d.y = -R() * 100; d.s = 1.5 + R() * 3.5; }
        }
      };
    },
    shapes: function (W, H) { // outlined geometry drifting and turning
      var sh = []; for (var i = 0; i < Math.max(10, W / 90); i++) sh.push({ x: R() * W, y: R() * H, s: 14 + R() * 46, r: R() * 6.28, vr: (R() - .5) * .01, vx: (R() - .5) * .3, vy: (R() - .5) * .3, k: Math.floor(R() * 3), c: R() < .5 ? A : B, f: R() < .25 });
      return function (c) {
        sh.forEach(function (o) {
          o.x += o.vx; o.y += o.vy; o.r += o.vr; if (o.x < -60) o.x = W + 60; if (o.x > W + 60) o.x = -60; if (o.y < -60) o.y = H + 60; if (o.y > H + 60) o.y = -60;
          c.save(); c.translate(o.x, o.y); c.rotate(o.r); c.beginPath();
          if (o.k === 0) { c.moveTo(0, -o.s / 2); c.lineTo(o.s / 2, o.s / 2); c.lineTo(-o.s / 2, o.s / 2); c.closePath(); }
          else if (o.k === 1) c.rect(-o.s / 2, -o.s / 2, o.s, o.s);
          else c.arc(0, 0, o.s / 2, 0, 6.283);
          if (o.f) { c.fillStyle = rgba(o.c, .28); c.fill(); } else { c.strokeStyle = rgba(o.c, .6); c.lineWidth = 2; c.stroke(); }
          c.restore();
        });
      };
    },
  };

  function start(canvas) {
    if (canvas.__fx) return; canvas.__fx = true;
    var c = canvas.getContext('2d'), dpr = Math.min(2, devicePixelRatio || 1), W = 0, H = 0, draw = null, visible = true, raf = 0;
    function size() {
      var r = canvas.getBoundingClientRect(); W = r.width; H = r.height; if (!W || !H) return;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); c.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw = effects[fx](W, H); frame(performance.now());
    }
    function frame(t) { if (!draw) return; c.clearRect(0, 0, W, H); draw(c, t); }
    function loop(t) { if (!visible) return; frame(t); raf = requestAnimationFrame(loop); }
    size();
    new ResizeObserver(size).observe(canvas);
    if (reduce) return;
    new IntersectionObserver(function (e) { visible = e[0].isIntersecting; cancelAnimationFrame(raf); if (visible) raf = requestAnimationFrame(loop); }).observe(canvas);
  }
  function scan(root) { (root || document).querySelectorAll('canvas.net').forEach(start); }
  scan();
  new MutationObserver(function (ms) { ms.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType === 1) { if (n.matches('canvas.net')) start(n); else scan(n); } }); }); })
    .observe(document.body, { childList: true, subtree: true });
})();
