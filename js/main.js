/* Kinetra Labs: page interactions (no dependencies).
   - Name section: Kinetic + -tra toggles, construction drawing
   - Pipeline: scroll-driven 2D canvas (Real → Reconstruct → Simulate → Train/Validate/Predict)
*/
(function () {
  'use strict';
  var reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
  var reduce = reduceMQ.matches;

  /* ---------- Name: Kinetic + -tra ---------- */
  var etym = document.querySelector('.etym');
  if (etym) {
    var parts = etym.querySelectorAll('.etym-part');
    var pinned = '';
    var show = function (p) {
      etym.setAttribute('data-active', p);
    };
    parts.forEach(function (b) {
      var p = b.getAttribute('data-part');
      b.addEventListener('mouseenter', function () { show(p); });
      b.addEventListener('mouseleave', function () { show(pinned); });
      b.addEventListener('focus', function () { show(p); });
      b.addEventListener('blur', function () { show(pinned); });
      b.addEventListener('click', function () {
        pinned = pinned === p ? '' : p;
        parts.forEach(function (o) { o.setAttribute('aria-pressed', String(o.getAttribute('data-part') === pinned)); });
        show(pinned);
      });
    });
  }

  /* ---------- Compact menu (below 1000px) ---------- */
  var header = document.querySelector('.nav'), toggle = document.querySelector('.nav-toggle');
  if (header && toggle) {
    var setOpen = function (o) { header.classList.toggle('open', o); toggle.setAttribute('aria-expanded', String(o)); toggle.textContent = o ? 'Close' : 'Menu'; };
    toggle.addEventListener('click', function () { setOpen(!header.classList.contains('open')); });
    header.querySelectorAll('nav a').forEach(function (a) { a.addEventListener('click', function () { setOpen(false); }); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && header.classList.contains('open')) { setOpen(false); toggle.focus(); } });
    window.matchMedia('(min-width: 1001px)').addEventListener('change', function (e) { if (e.matches) setOpen(false); });
  }

  /* ---------- Header turns black while the black pipeline band is under it ---------- */
  var nav = document.querySelector('.nav'), dark = document.getElementById('platform');
  if (nav && dark) {
    var navTick = false;
    var navCheck = function () {
      navTick = false;
      // dark header only while the black band fills the strip right under the header
      var r = dark.getBoundingClientRect(), edge = nav.offsetHeight;
      nav.classList.toggle('inv', r.top <= edge && r.bottom > edge + 1);
    };
    window.addEventListener('scroll', function () { if (!navTick) { navTick = true; requestAnimationFrame(navCheck); } }, { passive: true });
    window.addEventListener('resize', navCheck);
    navCheck();
  }

  /* ---------- Construction drawing: draws once when seen ---------- */
  var construct = document.querySelector('.construct');
  if (construct) {
    if (reduce || !('IntersectionObserver' in window)) construct.classList.add('in');
    else {
      var cio = new IntersectionObserver(function (es) {
        es.forEach(function (e) { if (e.isIntersecting) { construct.classList.add('in'); cio.disconnect(); } });
      }, { threshold: 0.35 });
      cio.observe(construct);
    }
  }

  /* ---------- Pipeline canvas ---------- */
  var canvas = document.getElementById('pipe-canvas');
  if (!canvas) return;
  var ctx = canvas.getContext('2d');
  var labelEl = document.getElementById('pipe-label');
  var hintEl = document.getElementById('pipe-hint');
  var railEls = document.querySelectorAll('.pipe-rail li');
  var steps = document.querySelectorAll('.step');
  var idxEls = document.querySelectorAll('.pipe-index button');
  var LABELS = ['Real', 'Reconstruct', 'Simulate', 'Train, validate, predict'];
  var HINTS = [
    'Video frames are the input',
    'Point cloud and camera path from SLAM',
    'Strain field on a deformable cloth. Drag across it to push the sphere',
    'Parallel randomized rollouts'
  ];

  var COLS = 22, ROWS = 14, N = COLS * ROWS;
  var px = new Float32Array(N), py = new Float32Array(N);
  var ox = new Float32Array(N), oy = new Float32Array(N); // previous (Verlet)
  var W = 0, H = 0, dpr = 1;
  var stage = -1, stageT = 0; // time since stage change
  var t = 0;
  var running = false, visible = false;
  var pointer = { x: -1e4, y: -1e4, px: -1e4, py: -1e4, active: false };
  var ball = { x: 0, y: 0, r: 0 };

  function hudAbove() { return canvas.offsetTop > 10; } // phones: the caption strip sits above the canvas
  function resize() {
    var r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (stage === 2) initCloth(true);
    if (reduce || !running) drawStatic();
  }

  /* --- stage target layouts --- */
  function frameRect() {
    var fw = Math.min(W * 0.86, H * 0.8 * 1.5);
    var fh = fw / 1.5;
    return { x: (W - fw) / 2, y: (H - fh) / 2 + H * 0.03, w: fw, h: fh };
  }
  function targetReal(i, out) {
    var f = frameRect();
    var c = i % COLS, r = (i / COLS) | 0;
    out[0] = f.x + (c + 0.5) * f.w / COLS;
    out[1] = f.y + (r + 0.5) * f.h / ROWS;
  }
  // 3D scene: floor + box, rotating, perspective projection
  var tmp3 = [0, 0, 0];
  function scenePoint(i) {
    // the scene mixes deformable and particle objects: a cloth draped over a crate,
    // a soft sponge on the table, a small pile of beads, and the table itself
    var c = i % COLS, r = (i / COLS) | 0;
    var u = c / (COLS - 1), v, k;
    if (r < 5) { // cloth draped over the crate: sides with a wavy, flared hem
      v = r / 4;
      var per = u * 4, side = Math.min(3, per | 0), f = per - side, s = 0.45;
      var x, z;
      if (side === 0) { x = -s + 2 * s * f; z = -s; }
      else if (side === 1) { x = s; z = -s + 2 * s * f; }
      else if (side === 2) { x = s - 2 * s * f; z = s; }
      else { x = -s; z = s - 2 * s * f; }
      var hem = 0.24 + 0.07 * Math.sin(u * 28);
      var fl = 1 + (1 - v) * (0.1 + 0.06 * Math.sin(u * 37));
      tmp3[0] = x * fl + 0.35; tmp3[1] = hem + (0.86 - hem) * v; tmp3[2] = z * fl;
    } else if (r < 7) { // cloth over the top, sagging a little
      v = (r - 5) / 1;
      tmp3[0] = 0.35 - 0.45 + 0.9 * u; tmp3[1] = 0.86 - 0.025 * Math.sin(u * 3.14) * Math.sin(v * 3.14 + 0.6); tmp3[2] = -0.45 + 0.9 * v;
    } else if (r < 9) { // sponge: top face, slightly squashed in the middle
      k = (r - 7) * 2 + (c >= 11 ? 1 : 0);
      var q = (c % 11) / 10;
      tmp3[0] = -1.15 + 0.6 * q; tmp3[1] = 0.22 - 0.025 * Math.sin(q * 3.14); tmp3[2] = -0.15 + 0.5 * k / 3;
    } else if (r < 10) { // beads: a small pile in front
      var rad = 0.055 * Math.sqrt(c), an = c * 2.4;
      tmp3[0] = 0.0 + rad * Math.cos(an) * 1.5; tmp3[1] = 0.03 + (c < 6 ? 0.05 : 0) + (c < 2 ? 0.04 : 0); tmp3[2] = 0.8 + rad * Math.sin(an);
    } else { // table
      v = (r - 10) / (ROWS - 11);
      tmp3[0] = -1.7 + 3.4 * u; tmp3[1] = 0; tmp3[2] = -1.3 + 2.6 * v;
    }
    // jitter like real SLAM noise (deterministic)
    var j = Math.sin(i * 12.9898) * 43758.5453; j = j - Math.floor(j);
    var j2 = Math.sin(i * 78.233) * 12543.31; j2 = j2 - Math.floor(j2);
    tmp3[1] += (j - 0.5) * (r >= 7 && r < 10 ? 0.01 : 0.03);
    if (r >= 10) { tmp3[0] += (j2 - 0.5) * 0.14; tmp3[2] += (j - 0.5) * 0.14; }
    return tmp3;
  }
  function project(x, y, z, rot, out) {
    var cs = Math.cos(rot), sn = Math.sin(rot);
    var X = x * cs - z * sn, Z = x * sn + z * cs;
    var pitch = 0.5, cp = Math.cos(pitch), sp = Math.sin(pitch);
    var Y = y - 0.3;
    var Y2 = Y * cp - Z * sp, Z2 = Y * sp + Z * cp;
    var d = 4.2, s = Math.min(W, H * 1.4) * 0.62;
    var k = s / (d + Z2);
    out[0] = W / 2 + X * k * 1.6;
    out[1] = H * 0.56 - Y2 * k * 1.6;
    out[2] = Z2;
  }
  function targetScene(i, out) {
    var p = scenePoint(i);
    project(p[0], p[1], p[2], t * 0.25 + 0.6, out);
  }
  function panelLayout() {
    var cols = W > 520 ? 3 : 2, rows = cols === 3 ? 2 : 3;
    var pad = 18, top = hudAbove() ? 16 : 52, bot = 44;
    var pw = (W - pad * (cols + 1)) / cols, ph = (H - top - bot - pad * (rows - 1)) / rows;
    return { cols: cols, rows: rows, pad: pad, top: top, pw: pw, ph: ph };
  }
  function trajParams(k) {
    // deterministic per-environment variation (domain randomization)
    var a = 0.9 + 0.12 * Math.sin(k * 2.3 + 1), v = 0.82 + 0.16 * Math.cos(k * 1.7);
    return { a: a, v: v };
  }
  function trajPoint(k, s, L, out) {
    var p = trajParams(k);
    var x0 = L.x + L.w * 0.24, y0 = L.y + L.h * 0.62;
    var vx = Math.cos(p.a) * p.v, vy = Math.sin(p.a) * p.v;
    var g = 1.0;
    var T = (vy + Math.sqrt(vy * vy + 2 * g * 0.23 / 1.1)) / g; // time of flight down to the floor
    var tt = s * T;
    out[0] = x0 + vx * tt * L.w * 0.6;
    out[1] = Math.min(L.y + L.h * 0.85, y0 - (vy * tt - 0.5 * g * tt * tt) * L.h * 1.1);
  }
  function panelRect(k, P) {
    var c = k % P.cols, r = (k / P.cols) | 0;
    return { x: P.pad + c * (P.pw + P.pad), y: P.top + r * (P.ph + P.pad), w: P.pw, h: P.ph };
  }
  function targetRollout(i, out) {
    var P = panelLayout();
    var per = Math.ceil(N / 6);
    var k = (i / per) | 0, j = i - k * per;
    trajPoint(k, j / (per - 1), panelRect(k, P), out);
  }

  /* --- cloth --- */
  var clothSpacing = 0, pinX = new Float32Array(COLS), pinY = 0;
  function clothGeom() {
    // clear of the caption, which wraps to two lines on narrow frames; on phones the caption sits above the canvas
    pinY = hudAbove() ? Math.max(H * 0.1, 18) : Math.max(H * 0.2, W < 520 ? 94 : 56);
    clothSpacing = Math.min(W * 0.7 / (COLS - 1), (H - pinY - 30) / (ROWS - 1) / (hudAbove() ? 1.32 : 1.12));
    var cw = clothSpacing * (COLS - 1);
    var x0 = (W - cw) / 2;
    for (var c = 0; c < COLS; c++) pinX[c] = x0 + c * clothSpacing;
    ball.r = Math.min(W, H) * 0.1;
    if (!pointer.active) { ball.x = W / 2; ball.y = pinY + clothSpacing * (ROWS - 1) + ball.r * 0.7; }
  }
  function initCloth(hard) {
    clothGeom();
    for (var i = 0; i < N; i++) {
      if (hard) { var c = i % COLS, r = (i / COLS) | 0; px[i] = pinX[c]; py[i] = pinY + r * clothSpacing; }
      ox[i] = px[i]; oy[i] = py[i];
    }
  }
  function isPinned(i) { return i < COLS && (i % 3 === 0 || i === COLS - 1); }
  function stepCloth(dt) {
    var g = 900, damp = 0.985, i;
    for (i = 0; i < N; i++) {
      if (isPinned(i)) continue;
      var vx = (px[i] - ox[i]) * damp, vy = (py[i] - oy[i]) * damp;
      ox[i] = px[i]; oy[i] = py[i];
      px[i] += vx; py[i] += vy + g * dt * dt;
    }
    // ball follows the pointer (spring), acts as collider
    if (pointer.active) { ball.x += (pointer.x - ball.x) * 0.25; ball.y += (pointer.y - ball.y) * 0.25; }
    else { ball.x += (W / 2 + Math.sin(t * 0.7) * W * 0.12 - ball.x) * 0.03; ball.y += (pinY + clothSpacing * (ROWS - 1) + ball.r * 0.9 - ball.y) * 0.03; }
    for (var it = 0; it < 4; it++) {
      for (i = 0; i < N; i++) {
        var c = i % COLS;
        if (c < COLS - 1) constrain(i, i + 1);
        if (i + COLS < N) constrain(i, i + COLS);
      }
      for (i = 0; i < COLS; i++) if (isPinned(i)) {
        px[i] += (pinX[i] - px[i]) * 0.5; py[i] += (pinY - py[i]) * 0.5;
      }
      for (i = 0; i < N; i++) {
        var dx = px[i] - ball.x, dy = py[i] - ball.y, d2 = dx * dx + dy * dy, R = ball.r + 6;
        if (d2 < R * R && d2 > 1e-6) { var d = Math.sqrt(d2); px[i] = ball.x + dx / d * R; py[i] = ball.y + dy / d * R; }
      }
      // keep the cloth inside the frame and below the caption row
      var top = Math.min(pinY, 44);
      for (i = COLS; i < N; i++) {
        if (py[i] < top) py[i] = top; else if (py[i] > H - 6) py[i] = H - 6;
        if (px[i] < 6) px[i] = 6; else if (px[i] > W - 6) px[i] = W - 6;
      }
    }
  }
  function constrain(a, b) {
    var dx = px[b] - px[a], dy = py[b] - py[a];
    var d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
    var diff = (d - clothSpacing) / d * 0.5;
    var pa = isPinned(a), pb = isPinned(b);
    if (pa && pb) return;
    if (pa) { px[b] -= dx * diff * 2; py[b] -= dy * diff * 2; return; }
    if (pb) { px[a] += dx * diff * 2; py[a] += dy * diff * 2; return; }
    px[a] += dx * diff; py[a] += dy * diff; px[b] -= dx * diff; py[b] -= dy * diff;
  }

  /* --- drawing --- */
  var out = [0, 0, 0];
  function white(a) { return 'rgba(255,255,255,' + a + ')'; } // monochrome: white on black canvases

  function update(dt) {
    t += dt; stageT += dt;
    if (stage === 2) {
      if (stageT < 0.6) { // morph the points into the hanging cloth first, so it never starts tangled
        var e = 1 - Math.pow(0.0008, dt);
        for (var m = 0; m < N; m++) {
          var gx = pinX[m % COLS], gy = pinY + ((m / COLS) | 0) * clothSpacing;
          px[m] += (gx - px[m]) * e; py[m] += (gy - py[m]) * e; ox[m] = px[m]; oy[m] = py[m];
        }
        return;
      }
      stepCloth(1 / 60); return;
    }
    var k = 1 - Math.pow(0.0015, dt); // frame-rate independent easing
    for (var i = 0; i < N; i++) {
      target(i, out);
      px[i] += (out[0] - px[i]) * k; py[i] += (out[1] - py[i]) * k;
    }
  }
  function target(i, o) {
    if (stage === 0) targetReal(i, o);
    else if (stage === 1) targetScene(i, o);
    else targetRollout(i, o);
  }
  function snap() {
    for (var i = 0; i < N; i++) { target(i, out); px[i] = out[0]; py[i] = out[1]; }
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    var a = reduce ? 1 : Math.min(1, stageT / 0.8); // decoration fade-in
    if (stage === 0) drawReal(a);
    else if (stage === 1) drawScene(a);
    else if (stage === 2) drawCloth(a);
    else drawRollout(a);
  }

  var BEADS = [[0.40, 0.70], [0.425, 0.705], [0.412, 0.684], [0.45, 0.715], [0.62, 0.745], [0.655, 0.725], [0.30, 0.78], [0.47, 0.765], [0.56, 0.80]];
  function imgVal(u, v) {
    // a synthetic video still: wall, table top with grain, a cloth draped over a crate,
    // a soft sponge and a few loose beads
    var val = 0.22 + 0.12 * (1 - v);                                  // wall, lit from the top
    if (v > 0.6) val = 0.42 + 0.06 * Math.sin(u * 40 + v * 6) - (v - 0.6) * 0.35; // table
    if (v > 0.6 && v < 0.63) val = 0.75;                              // table edge highlight
    if (u > 0.5 && u < 0.84 && v > 0.62 && v < 0.7 && u - 0.5 > (v - 0.62) * 1.5) val *= 0.45; // crate shadow
    var hem = 0.5 + 0.035 * Math.sin(u * 70);
    if (u > 0.5 && u < 0.76 && v > 0.3 && v < 0.64) {
      if (v < hem) val = u < 0.53 ? 0.55 : 0.86 - (v - 0.3) * 0.45 + 0.1 * Math.sin(u * 55); // cloth: folds catch the light
      else val = u < 0.53 ? 0.2 : 0.32;                               // crate below the hem
    }
    if (u > 0.49 && u < 0.77 && v > 0.25 && v <= 0.3) val = 0.95;      // cloth over the top
    if (u > 0.17 && u < 0.37 && v > 0.5 && v < 0.61) {               // sponge, with pores
      val = v < 0.525 ? 0.9 : 0.74 - (v - 0.525) * 1.6;
      val *= 0.84 + 0.16 * Math.sin(u * 190 + 1.3 * Math.sin(v * 90)) * Math.sin(v * 230 + 1.1 * Math.sin(u * 70)); // soft pores
    }
    if (v > 0.61 && v < 0.635 && u > 0.17 && u < 0.39) val *= 0.5;    // sponge contact shadow
    for (var bi = 0; bi < BEADS.length; bi++) {                       // beads
      var bx = (u - BEADS[bi][0]) * 1.5, by = v - BEADS[bi][1], d2 = bx * bx + by * by;
      if (d2 < 0.00022) val = 0.95 - Math.sqrt(d2) * 20;
    }
    return Math.max(0, Math.min(1, val));
  }
  var stillCv = null, stillKey = '';
  function stillFrame(x, y, w, h, a) {
    // the video still as a clean, soft grey frame (rendered once per size at low resolution, scaled up smoothly)
    var cw = 288, ch = Math.max(1, Math.round(cw * h / w)), key = cw + 'x' + ch;
    if (key !== stillKey) {
      stillCv = document.createElement('canvas'); stillCv.width = cw; stillCv.height = ch;
      var sc = stillCv.getContext('2d'), im = sc.createImageData(cw, ch);
      for (var r = 0; r < ch; r++) for (var c = 0; c < cw; c++) {
        var v = Math.round(255 * imgVal((c + 0.5) / cw, (r + 0.5) / ch)), k = (r * cw + c) * 4;
        im.data[k] = im.data[k + 1] = im.data[k + 2] = v; im.data[k + 3] = 255;
      }
      sc.putImageData(im, 0, 0); stillKey = key;
    }
    ctx.save(); ctx.globalAlpha = a; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(stillCv, x, y, w, h); ctx.restore();
  }
  function drawReal(a) {
    var f = frameRect(), i;
    var scan = (t * 0.35) % 1;
    stillFrame(f.x, f.y, f.w, f.h, 0.5 * a);
    // the objects in thin outline over the still, so the scene reads: table edge, cloth over a crate,
    // sponge, beads
    var X = function (u) { return f.x + u * f.w; }, Y = function (v) { return f.y + v * f.h; };
    ctx.strokeStyle = white(0.8 * a); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(X(0), Y(0.6)); ctx.lineTo(X(1), Y(0.6)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(X(0.49), Y(0.25)); ctx.lineTo(X(0.77), Y(0.25)); ctx.lineTo(X(0.77), Y(0.5));
    for (var k = 0; k <= 40; k++) { var uu = 0.77 - k / 40 * 0.27; ctx.lineTo(X(uu), Y(0.5 + 0.035 * Math.sin(uu * 70))); }
    ctx.lineTo(X(0.49), Y(0.25)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(X(0.53), Y(0.5)); ctx.lineTo(X(0.53), Y(0.64)); ctx.lineTo(X(0.76), Y(0.64)); ctx.lineTo(X(0.76), Y(0.5)); ctx.stroke();
    ctx.strokeRect(X(0.17), Y(0.5), X(0.37) - X(0.17), Y(0.61) - Y(0.5));
    for (i = 0; i < BEADS.length; i++) { ctx.beginPath(); ctx.arc(X(BEADS[i][0]), Y(BEADS[i][1]), Math.max(2, f.w * 0.008), 0, 6.283); ctx.stroke(); }
    for (i = 0; i < N; i++) {
      var c = i % COLS, r = (i / COLS) | 0;
      var u = (c + 0.5) / COLS, v = (r + 0.5) / ROWS;
      var b = imgVal(u, v);
      var near = Math.max(0, 1 - Math.abs(v - scan) * 8);
      // sampled feature points: only where the still is bright, and brighter as the scan line passes
      if (b < 0.6 && near < 0.2) continue;
      ctx.fillStyle = white(Math.min(1, 0.2 + b * 0.4 + near * 0.4));
      ctx.beginPath(); ctx.arc(px[i], py[i], 1.2 + near * 1.4, 0, 6.283); ctx.fill();
    }
    // frame + corner brackets
    ctx.strokeStyle = white(0.5 * a); ctx.lineWidth = 1.5;
    var L = 18;
    [[f.x, f.y, 1, 1], [f.x + f.w, f.y, -1, 1], [f.x, f.y + f.h, 1, -1], [f.x + f.w, f.y + f.h, -1, -1]].forEach(function (q) {
      ctx.beginPath(); ctx.moveTo(q[0] + L * q[2], q[1]); ctx.lineTo(q[0], q[1]); ctx.lineTo(q[0], q[1] + L * q[3]); ctx.stroke();
    });
    // scan line
    ctx.fillStyle = white(0.25 * a);
    ctx.fillRect(f.x, f.y + scan * f.h, f.w, 1.5);
    // rec dot
    ctx.fillStyle = 'rgba(255,255,255,' + (0.4 + 0.6 * Math.sin(t * 4)) * a + ')';
    ctx.beginPath(); ctx.arc(f.x + f.w - 12, f.y + 14, 4, 0, 6.283); ctx.fill();
  }

  function drawScene(a) {
    var i;
    // camera path (SLAM trajectory)
    ctx.strokeStyle = white(0.35 * a); ctx.lineWidth = 1.2; ctx.setLineDash([4, 5]);
    ctx.beginPath();
    var rot = t * 0.25 + 0.6;
    for (i = 0; i <= 40; i++) {
      var th = -0.9 + i / 40 * 1.8;
      project(Math.sin(th) * 1.75, 1.25 + 0.15 * Math.sin(th * 3), -Math.cos(th) * 1.75, rot, out);
      if (i === 0) ctx.moveTo(out[0], out[1]); else ctx.lineTo(out[0], out[1]);
    }
    ctx.stroke(); ctx.setLineDash([]);
    // moving camera frustum
    var thc = Math.sin(t * 0.6) * 0.9;
    project(Math.sin(thc) * 1.75, 1.25 + 0.15 * Math.sin(thc * 3), -Math.cos(thc) * 1.75, rot, out);
    var cx = out[0], cy = out[1];
    project(0.2, 0.3, 0, rot, out);
    var ang = Math.atan2(out[1] - cy, out[0] - cx);
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
    ctx.strokeStyle = white(0.9 * a); ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(22, -12); ctx.lineTo(22, 12); ctx.closePath(); ctx.stroke();
    ctx.restore();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cx, cy, 3, 0, 6.283); ctx.fill();
    // reconstructed sponge outline (a soft body: its top bows in under load)
    var bx = [[-1.15, 0, -0.15], [-0.55, 0, -0.15], [-0.55, 0, 0.35], [-1.15, 0, 0.35]], H = 0.22;
    ctx.strokeStyle = white(0.55 * a); ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (var e = 0; e < 4; e++) {
      var p0 = bx[e], p1 = bx[(e + 1) % 4];
      project(p0[0], 0, p0[2], rot, out); var ax = out[0], ay = out[1];
      project(p1[0], 0, p1[2], rot, out); ctx.moveTo(ax, ay); ctx.lineTo(out[0], out[1]);
      project(p0[0], H, p0[2], rot, out); ctx.moveTo(out[0], out[1]);
      for (var q = 1; q <= 8; q++) { var m = q / 8; project(p0[0] + (p1[0] - p0[0]) * m, H - (p0[0] !== p1[0] ? 0.025 * Math.sin(m * 3.14) : 0), p0[2] + (p1[2] - p0[2]) * m, rot, out); ctx.lineTo(out[0], out[1]); }
      project(p0[0], 0, p0[2], rot, out); ax = out[0]; ay = out[1];
      project(p0[0], H, p0[2], rot, out); ctx.moveTo(ax, ay); ctx.lineTo(out[0], out[1]);
    }
    ctx.stroke();
    // points with depth shading
    for (i = 0; i < N; i++) {
      var p = scenePoint(i); project(p[0], p[1], p[2], rot, out);
      var depth = Math.max(0, Math.min(1, (out[2] + 2) / 4));
      ctx.fillStyle = white(0.95 - depth * 0.6);
      var s = 2.6 - depth * 1.2;
      ctx.beginPath(); ctx.arc(px[i], py[i], s, 0, 6.283); ctx.fill();
    }
    // the draped cloth as a mesh (deformable), the beads as rings (particles)
    ctx.strokeStyle = white(0.38 * a); ctx.lineWidth = 0.9;
    ctx.beginPath();
    for (i = 0; i < 7 * COLS; i++) {
      var cc = i % COLS, rr = (i / COLS) | 0;
      if (rr < 5) {
        var nx = cc === COLS - 1 ? i - cc : i + 1;
        ctx.moveTo(px[i], py[i]); ctx.lineTo(px[nx], py[nx]);
        if (rr < 4) { ctx.moveTo(px[i], py[i]); ctx.lineTo(px[i + COLS], py[i + COLS]); }
      } else {
        if (cc < COLS - 1) { ctx.moveTo(px[i], py[i]); ctx.lineTo(px[i + 1], py[i + 1]); }
        if (rr === 5) { ctx.moveTo(px[i], py[i]); ctx.lineTo(px[i + COLS], py[i + COLS]); }
      }
    }
    ctx.stroke();
    ctx.strokeStyle = white(0.8 * a); ctx.lineWidth = 1.1;
    for (i = 9 * COLS; i < 10 * COLS; i++) { ctx.beginPath(); ctx.arc(px[i], py[i], 4, 0, 6.283); ctx.stroke(); }
    // input frame inset (the video frame this scene came from)
    var iw = Math.min(W * 0.36, 230), ih = iw / 1.5, ix = W - iw - 18, iy = hudAbove() ? 14 : 44;
    ctx.fillStyle = '#0b0b0b'; ctx.fillRect(ix - 6, iy - 6, iw + 12, ih + 32); // drawn over the points, on its own plate
    // greyscale still of the clip this scene came from
    stillFrame(ix, iy, iw, ih, 0.95 * a);
    ctx.strokeStyle = white(0.4 * a); ctx.strokeRect(ix, iy, iw, ih);
    // scrub bar: camera position along the clip
    var prog = (Math.sin(t * 0.6) + 1) / 2;
    ctx.fillStyle = white(0.25 * a); ctx.fillRect(ix, iy + ih + 5, iw, 2);
    ctx.fillStyle = white(0.9 * a); ctx.fillRect(ix, iy + ih + 5, iw * prog, 2);
    ctx.fillStyle = white(0.7 * a); ctx.font = '500 11px "Instrument Sans", system-ui, sans-serif';
    ctx.fillText('video frame', ix, iy + ih + 21);
    var sec = Math.floor(prog * 12), tc = '0:' + (sec < 10 ? '0' : '') + sec;
    ctx.fillText(tc, ix + iw - ctx.measureText(tc).width, iy + ih + 21);
  }

  /* FEM-style strain field: each cloth cell is filled by the mean stretch of its four springs, read on the colour
     scale drawn at the right. Every number shown is computed live from this browser simulation; nothing is a
     benchmark. The heatmap is the only place colour is used on the canvas. */
  var SMAX = 0.06; // top of the colour scale: 6 % engineering strain
  function heat(v, al) { // the site's shared heat scale (js/plasma.js)
    var c = window.KLHeat ? window.KLHeat.rgb(v) : [128, 128, 128];
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + al + ')';
  }
  function edgeStrain(i, j) {
    var dx = px[j] - px[i], dy = py[j] - py[i];
    return Math.abs(Math.sqrt(dx * dx + dy * dy) / clothSpacing - 1);
  }
  var strainMax = 0, strainMean = 0, statT = 0;
  var nodeE = new Float32Array(N), nodeK = new Uint8Array(N), bx_ = 0, by_ = 0, heatCache = {};
  function bil(i, i1, i2, i3, u, v) {
    bx_ = (px[i] * (1 - u) + px[i1] * u) * (1 - v) + (px[i2] * (1 - u) + px[i3] * u) * v;
    by_ = (py[i] * (1 - u) + py[i1] * u) * (1 - v) + (py[i2] * (1 - u) + py[i3] * u) * v;
  }
  function heatQ(v, al) { // heat() quantised to 128 levels, cached per alpha
    var q = Math.round(Math.max(0, Math.min(1, v)) * 127), key = q + '|' + al.toFixed(2);
    return heatCache[key] || (heatCache[key] = heat(q / 127, +al.toFixed(2)));
  }
  function drawCloth(a) {
    // while the points morph into the hanging cloth (first 0.6 s) the edges are far from rest length: draw the
    // mesh neutral and hold the readouts until the cloth is actually simulating
    var settle = reduce ? 1 : stageT >= 0.6 ? 1 : 0;
    var i, c, r, sMax = 0, sSum = 0, cells = 0;
    // filled cells (the field), then a faint mesh on top, then the sphere in front. The field is smooth like the
    // hero and chart A: strain per node (mean of its edges), each cell drawn as S x S bilinear sub-cells.
    for (i = 0; i < N; i++) { nodeE[i] = 0; nodeK[i] = 0; }
    for (r = 0; r < ROWS - 1; r++) for (c = 0; c < COLS - 1; c++) {
      i = r * COLS + c;
      var e1 = edgeStrain(i, i + 1), e2 = edgeStrain(i + COLS, i + COLS + 1), e3 = edgeStrain(i, i + COLS), e4 = edgeStrain(i + 1, i + COLS + 1);
      var e = (e1 + e2 + e3 + e4) / 4;
      if (e > sMax) sMax = e; sSum += e; cells++;
      nodeE[i] += e; nodeK[i]++; nodeE[i + 1] += e; nodeK[i + 1]++; nodeE[i + COLS] += e; nodeK[i + COLS]++; nodeE[i + COLS + 1] += e; nodeK[i + COLS + 1]++;
    }
    for (i = 0; i < N; i++) nodeE[i] = nodeK[i] ? nodeE[i] / nodeK[i] / SMAX : 0;
    var S = 3, al = 0.92 * a;
    ctx.lineWidth = 0.7; ctx.lineJoin = 'round';
    for (r = 0; r < ROWS - 1; r++) for (c = 0; c < COLS - 1; c++) {
      i = r * COLS + c;
      var i1 = i + 1, i2 = i + COLS, i3 = i + COLS + 1;
      if (settle < 1) {
        ctx.fillStyle = white(0.12 * a);
        ctx.beginPath(); ctx.moveTo(px[i], py[i]); ctx.lineTo(px[i1], py[i1]); ctx.lineTo(px[i3], py[i3]); ctx.lineTo(px[i2], py[i2]); ctx.closePath(); ctx.fill();
        continue;
      }
      for (var sv = 0; sv < S; sv++) for (var su = 0; su < S; su++) {
        var u0 = su / S, u1 = (su + 1) / S, v0 = sv / S, v1 = (sv + 1) / S, uc = (su + 0.5) / S, vc = (sv + 0.5) / S;
        var val = (nodeE[i] * (1 - uc) + nodeE[i1] * uc) * (1 - vc) + (nodeE[i2] * (1 - uc) + nodeE[i3] * uc) * vc;
        var col = heatQ(val, al);
        ctx.fillStyle = col; ctx.strokeStyle = col;
        ctx.beginPath();
        bil(i, i1, i2, i3, u0, v0); ctx.moveTo(bx_, by_); bil(i, i1, i2, i3, u1, v0); ctx.lineTo(bx_, by_);
        bil(i, i1, i2, i3, u1, v1); ctx.lineTo(bx_, by_); bil(i, i1, i2, i3, u0, v1); ctx.lineTo(bx_, by_);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }
    ctx.lineWidth = 0.5; ctx.strokeStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath();
    for (i = 0; i < N; i++) {
      c = i % COLS;
      if (c < COLS - 1) { ctx.moveTo(px[i], py[i]); ctx.lineTo(px[i + 1], py[i + 1]); }
      if (i + COLS < N) { ctx.moveTo(px[i], py[i]); ctx.lineTo(px[i + COLS], py[i + COLS]); }
    }
    ctx.stroke();
    // readouts refresh a few times a second so they can be read
    statT += 1 / 60;
    if (!settle) { strainMax = 0; strainMean = 0; statT = 1; }
    else if (statT > 0.25) { statT = 0; strainMax = sMax; strainMean = cells ? sSum / cells : 0; }
    // ball (collider)
    var gr = ctx.createLinearGradient(ball.x - ball.r, ball.y - ball.r, ball.x + ball.r, ball.y + ball.r);
    gr.addColorStop(0, '#d6d6d6');
    gr.addColorStop(1, '#8a8a8a');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(ball.x, ball.y, ball.r, 0, 6.283); ctx.fill();
    // pins
    ctx.fillStyle = '#fff';
    for (i = 0; i < COLS; i++) if (isPinned(i)) { ctx.beginPath(); ctx.arc(px[i], py[i], 2.6, 0, 6.283); ctx.fill(); }
    drawHeatLegend(a);
    drawClothStats(a);
  }
  function drawHeatLegend(a) {
    var narrow = W < 520, bw = 10, bh = Math.min(H * 0.46, 180), bx = W - (narrow ? 34 : 54), by = (H - bh) / 2 + (narrow ? 10 : 0);
    for (var y = 0; y < bh; y++) { ctx.fillStyle = heat(1 - y / bh, a); ctx.fillRect(bx, by + y, bw, 1.2); }
    ctx.strokeStyle = white(0.5 * a); ctx.lineWidth = 1; ctx.strokeRect(bx - 0.5, by - 0.5, bw + 1, bh + 1);
    ctx.font = '500 11px "Instrument Sans", system-ui, sans-serif'; ctx.fillStyle = white(0.8 * a); ctx.textAlign = 'left';
    var ticks = [0, 0.02, 0.04, 0.06];
    for (var k = 0; k < ticks.length; k++) {
      var ty = by + bh - ticks[k] / SMAX * bh;
      ctx.fillRect(bx + bw + 1, ty - 0.5, 4, 1);
      ctx.fillText(Math.round(ticks[k] * 100) + (narrow ? '' : ' %'), bx + bw + 7, ty + 4);
    }
    // live maximum, marked on the scale
    var my = by + bh - Math.min(1, strainMax / SMAX) * bh;
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(bx - 2, my); ctx.lineTo(bx - 8, my - 4); ctx.lineTo(bx - 8, my + 4); ctx.closePath(); ctx.fill();
    ctx.textAlign = 'center'; ctx.fillStyle = white(0.8 * a);
    ctx.fillText(narrow ? 'ε %' : 'strain ε', bx + bw / 2 + (narrow ? 4 : 6), by - 10);
    ctx.textAlign = 'left';
  }
  function drawClothStats(a) {
    // stacked layouts name the four stages along the bottom of the frame (style.css): keep the stats above them
    var railed = matchMedia('(max-width: 860px), (max-width: 1100px) and (max-aspect-ratio: 1/1)').matches;
    var narrow = W < 520, x = 16, y = H - (narrow ? 60 : 66) - (railed ? 30 : 0), lh = narrow ? 14 : 16;
    ctx.font = '500 ' + (narrow ? 10.5 : 12) + 'px "Instrument Sans", system-ui, sans-serif';
    ctx.fillStyle = white(0.85 * a); ctx.textAlign = 'left';
    var springs = (COLS - 1) * ROWS + COLS * (ROWS - 1);
    ctx.fillText(N + ' nodes · ' + springs + ' springs · ' + (COLS - 1) * (ROWS - 1) + ' cells', x, y);
    ctx.fillText('Verlet · Δt = 1/60 s · 4 constraint passes · g = 900 px/s²', x, y + lh);
    ctx.fillStyle = '#fff';
    ctx.fillText(strainMax ? 'ε max ' + (strainMax * 100).toFixed(1) + ' %   ·   ε mean ' + (strainMean * 100).toFixed(2) + ' %' : 'ε max —   ·   ε mean —', x, y + lh * 2);
    if (narrow) return;
    ctx.fillStyle = white(0.6 * a); ctx.textAlign = 'right';
    ctx.fillText('x(t+Δt) = 2x(t) − x(t−Δt) + gΔt²', W - 20, H - 14);
    ctx.textAlign = 'left';
  }

  function drawRollout(a) {
    var P = panelLayout(), per = Math.ceil(N / 6), k, i;
    ctx.font = '500 12px "Instrument Sans", system-ui, sans-serif';
    for (k = 0; k < 6; k++) {
      var L = panelRect(k, P);
      // hazard zone: a wall on the right of each panel at a varied height
      var hz = { x: L.x + L.w * (0.6 + 0.1 * ((k * 0.53) % 1)), y: L.y + L.h * (0.45 + 0.25 * ((k * 0.37) % 1)), w: L.w * 0.07 };
      hz.h = L.y + L.h * 0.85 - hz.y;
      // does the predicted path enter the hazard?
      var hit = false, hx = 0, hy = 0;
      for (var s = 0; s <= 1; s += 0.02) {
        trajPoint(k, s, L, out);
        if (out[0] > hz.x && out[0] < hz.x + hz.w && out[1] > hz.y) { hit = true; hx = out[0]; hy = out[1]; break; }
      }
      ctx.strokeStyle = white(0.22 * a); ctx.lineWidth = 1;
      roundRect(L.x, L.y, L.w, L.h, 0); ctx.stroke();
      ctx.fillStyle = white((hit ? 0.55 : 0.12) * a);
      ctx.fillRect(hz.x, hz.y, hz.w, hz.h);
      ctx.strokeStyle = white(0.25 * a);
      ctx.beginPath(); ctx.moveTo(L.x + 8, L.y + L.h * 0.85); ctx.lineTo(L.x + L.w - 8, L.y + L.h * 0.85); ctx.stroke();
      ctx.fillStyle = white((hit ? 1 : 0.72) * a);
      ctx.font = (hit ? '700' : '500') + ' 12px "Instrument Sans", system-ui, sans-serif';
      var tag = 'env ' + (k + 1) + (hit ? '  unsafe: hits the wall' : '  ok: misses the wall');
      if (ctx.measureText(tag).width > L.w - 20) tag = 'env ' + (k + 1) + (hit ? '  unsafe' : '  ok'); // narrow panels: short label, no overflow
      ctx.fillText(tag, L.x + 10, L.y + 18);
      if (hit) { // mark the predicted impact
        ctx.strokeStyle = white(a); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(hx - 6, hy - 6); ctx.lineTo(hx + 6, hy + 6); ctx.moveTo(hx + 6, hy - 6); ctx.lineTo(hx - 6, hy + 6); ctx.stroke();
      }
      // a simple two-link arm releasing the object
      trajPoint(k, 0, L, out);
      var ax0 = out[0], ay0 = out[1] + 5;
      var bx0 = L.x + L.w * 0.1, by0 = L.y + L.h * 0.85;
      var ex = L.x + L.w * 0.08, ey = L.y + L.h * 0.5;
      ctx.strokeStyle = white(0.85 * a); ctx.lineWidth = 2.4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(bx0, by0); ctx.lineTo(ex, ey); ctx.lineTo(ax0, ay0); ctx.stroke();
      ctx.lineWidth = 1; ctx.lineCap = 'butt';
      ctx.fillStyle = white(0.9 * a);
      ctx.beginPath(); ctx.arc(ex, ey, 2.6, 0, 6.283); ctx.fill();
      ctx.fillRect(bx0 - 7, by0 - 3, 14, 3);
      // moving object along predicted path
      var phase = ((t * 0.45 + k * 0.17) % 1.25);
      trajPoint(k, Math.min(1, phase), L, out);
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(out[0], out[1], 4.5, 0, 6.283); ctx.fill();
    }
    // prediction dots (the morphing points)
    for (i = 0; i < N; i++) {
      ctx.fillStyle = white(0.55);
      ctx.beginPath(); ctx.arc(px[i], py[i], 1.4, 0, 6.283); ctx.fill();
    }
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function drawStatic() {
    if (!W) return;
    if (stage === 2) {
      // still frame: cloth hangs freely, sphere rests just below it
      var saved = { x: pointer.x, y: pointer.y, active: pointer.active };
      initCloth(true);
      pointer.active = true; pointer.x = W * 0.58; pointer.y = pinY + clothSpacing * (ROWS - 1) + ball.r * 1.15;
      ball.x = pointer.x; ball.y = pointer.y;
      for (var s = 0; s < 240; s++) stepCloth(1 / 60);
      pointer.x = saved.x; pointer.y = saved.y; pointer.active = saved.active;
    }
    else snap();
    stageT = 10; draw();
  }

  function setStage(s) {
    if (s === stage) return;
    var prev = stage;
    stage = s; stageT = 0;
    labelEl.textContent = LABELS[s];
    hintEl.textContent = HINTS[s];
    railEls.forEach(function (el, i) { el.classList.toggle('on', i === s); });
    steps.forEach(function (el) { el.classList.toggle('active', +el.getAttribute('data-stage') === s); });
    idxEls.forEach(function (el) { var on = +el.getAttribute('data-go') === s; el.classList.toggle('on', on); el.setAttribute('aria-current', on ? 'step' : 'false'); });
    if (s === 2) initCloth(prev === 2);
    if (reduce || !running) drawStatic();
  }

  /* --- loop --- */
  var last = 0, raf = 0;
  function frame(now) {
    raf = 0;
    if (!visible || document.hidden) { running = false; return; }
    var dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
    update(dt); draw();
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (reduce || raf) return;
    running = true; last = performance.now();
    raf = requestAnimationFrame(frame);
  }

  /* --- pointer --- */
  function setPointer(e) {
    var r = canvas.getBoundingClientRect();
    pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top;
    pointer.active = pointer.x >= 0 && pointer.y >= 0 && pointer.x <= r.width && pointer.y <= r.height;
  }
  canvas.addEventListener('pointermove', setPointer);
  canvas.addEventListener('pointerdown', setPointer);
  canvas.addEventListener('pointerleave', function () { pointer.active = false; });
  canvas.addEventListener('pointerup', function (e) { if (e.pointerType !== 'mouse') pointer.active = false; });

  /* --- stage selection by scroll / click --- */
  idxEls.forEach(function (b) {
    b.addEventListener('click', function () { steps[+b.getAttribute('data-go')].querySelector('.step-head').click(); });
  });
  steps.forEach(function (el) {
    el.querySelector('.step-head').addEventListener('click', function () {
      setStage(+el.getAttribute('data-stage'));
      // bring the step to the line where its text is pinned (see pickStep)
      var line = parseFloat(getComputedStyle(el.firstElementChild).top) || window.innerHeight * 0.5;
      window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - line + 4, behavior: reduce ? 'auto' : 'smooth' });
    });
  });
  if ('IntersectionObserver' in window) {
    // The active step is the last one whose top has reached the line where its text is pinned
    // (the sticky top of .step-in). Steps overlap (CSS), so the incoming text starts out already
    // pinned and the outgoing one is still pinned when it fades: the text never drifts.
    var pickTick = false;
    var pickStep = function () {
      pickTick = false;
      var best = 0;
      steps.forEach(function (el, i) {
        var line = parseFloat(getComputedStyle(el.firstElementChild).top);
        if (isNaN(line)) line = window.innerHeight * 0.5;
        if (el.getBoundingClientRect().top <= line + 2) best = i;
      });
      setStage(+steps[best].getAttribute('data-stage'));
    };
    window.addEventListener('scroll', function () { if (!pickTick) { pickTick = true; requestAnimationFrame(pickStep); } }, { passive: true });
    window.addEventListener('resize', pickStep);
    pickStep();
    var vio = new IntersectionObserver(function (es) {
      visible = es[0].isIntersecting;
      if (visible) start();
    });
    vio.observe(canvas);
  } else { visible = true; }

  document.addEventListener('visibilitychange', function () { if (!document.hidden) start(); });
  reduceMQ.addEventListener && reduceMQ.addEventListener('change', function (e) { reduce = e.matches; if (!reduce) start(); else drawStatic(); });

  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas);
  window.addEventListener('resize', resize);
  resize();
  setStage(0);
  snap();
  start();
})();

/* Chart B is an SVG scaled to its panel; keep its labels at the caption size of charts A and C (13 px on
   screen) instead of growing with the panel. --svgk is viewBox units per CSS pixel. */
(function () {
  var svgs = [].slice.call(document.querySelectorAll('.chart-svg[viewBox]'));
  if (!svgs.length) return;
  function fit() {
    svgs.forEach(function (s) {
      var w = s.getBoundingClientRect().width;
      if (w > 0) s.style.setProperty('--svgk', (s.viewBox.baseVal.width / w).toFixed(4));
    });
  }
  fit();
  if ('ResizeObserver' in window) svgs.forEach(function (s) { new ResizeObserver(fit).observe(s); });
  else window.addEventListener('resize', fit);
})();
