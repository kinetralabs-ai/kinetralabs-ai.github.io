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
  var LABELS = ['Real', 'Reconstruct', 'Simulate', 'Train'];
  var HINTS = [
    'Handheld video of one tabletop: a cloth over a crate, a sponge, loose beads',
    'SLAM camera path, then Gaussian splats of the same tabletop',
    'The same objects, now physical. Drag to lift the cloth, press the sponge, scatter the beads',
    'A two-arm robot learns to move the cloth, in parallel copies of the same scene'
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

  function hudBottom() { // lowest edge of the caption when it is drawn over the canvas (it can wrap to two lines)
    return hintEl.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top;
  }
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
    var pad = 18, top = Math.max(hudAbove() ? 16 : 52, hudBottom() + 10), bot = 44;
    var pw = (W - pad * (cols + 1)) / cols, ph = (H - top - bot - pad * (rows - 1)) / rows;
    return { cols: cols, rows: rows, pad: pad, top: top, pw: pw, ph: ph };
  }
  function panelRect(k, P) {
    var c = k % P.cols, r = (k / P.cols) | 0;
    return { x: P.pad + c * (P.pw + P.pad), y: P.top + r * (P.ph + P.pad), w: P.pw, h: P.ph };
  }
  /* --- simulate: the same tabletop as a physical scene (cloth, sponge, beads) --- */
  // SIM maps the u,v coordinates of the video still to pixels, zoomed to the part of the frame with the objects
  var SIM = { x: 0, y: 0, w: 1 };
  function SX(u) { return SIM.x + u * SIM.w; }
  function SY(v) { return SIM.y + v * SIM.w / 1.5; }
  function railedNow() { return matchMedia('(max-width: 860px), (max-width: 1100px) and (max-aspect-ratio: 1/1)').matches; }
  function simGeom() {
    var top = Math.max(hudAbove() ? 10 : 50, hudBottom() + 8), bot = (railedNow() ? 30 : 0) + (W < 520 ? 62 : 72);
    var avail = Math.max(60, H - top - bot);
    SIM.w = Math.min(W * 1.2, avail / 0.4267); // v 0.2 .. 0.84 of the still
    var used = 0.4267 * SIM.w;
    SIM.x = W / 2 - 0.5 * SIM.w;
    SIM.y = top + (avail - used) / 2 - 0.2 * SIM.w / 1.5;
  }
  var clothSpacing = 0, pinX = new Float32Array(COLS), pinY = 0;
  // sponge: a soft block of nodes and springs; its bottom row rests on the table
  var SC = 8, SR = 4, SN = SC * SR;
  var sx = new Float32Array(SN), sy = new Float32Array(SN), sox = new Float32Array(SN), soy = new Float32Array(SN);
  var srx = new Float32Array(SN), sry = new Float32Array(SN), sSpr = [];
  // beads: loose particles on the table
  var NB = 9, bpx = new Float32Array(NB), bpy = new Float32Array(NB), bpox = new Float32Array(NB), bpoy = new Float32Array(NB), bfl = new Float32Array(NB), brad = 3;
  function clothGeom() {
    simGeom();
    pinY = SY(0.25);
    clothSpacing = (SX(0.77) - SX(0.49)) / (COLS - 1);
    for (var c = 0; c < COLS; c++) pinX[c] = SX(0.49) + c * clothSpacing;
    ball.r = Math.max(9, SIM.w * 0.034);
    brad = Math.max(2.6, SIM.w * 0.0085);
    for (var r = 0; r < SR; r++) for (c = 0; c < SC; c++) {
      var k = r * SC + c;
      srx[k] = SX(0.17 + 0.2 * c / (SC - 1)); sry[k] = SY(0.5 + 0.11 * r / (SR - 1));
    }
    sSpr = [];
    for (r = 0; r < SR; r++) for (c = 0; c < SC; c++) {
      k = r * SC + c;
      if (c < SC - 1) sSpr.push(k, k + 1);
      if (r < SR - 1) { sSpr.push(k, k + SC); if (c < SC - 1) { sSpr.push(k, k + SC + 1); sSpr.push(k + 1, k + SC); } }
    }
  }
  function resetProps() {
    for (var k = 0; k < SN; k++) { sx[k] = sox[k] = srx[k]; sy[k] = soy[k] = sry[k]; }
    for (k = 0; k < NB; k++) {
      bpx[k] = bpox[k] = SX(BEADS[k][0]); bfl[k] = SY(BEADS[k][1]); bpy[k] = bpoy[k] = bfl[k];
    }
  }
  function initCloth(hard) {
    clothGeom();
    for (var i = 0; i < N; i++) {
      if (hard) { var c = i % COLS, r = (i / COLS) | 0; px[i] = pinX[c]; py[i] = pinY + r * clothSpacing; }
      ox[i] = px[i]; oy[i] = py[i];
    }
    resetProps();
    if (!pointer.active) { idlePos(t, out); ball.x = out[0]; ball.y = out[1]; }
  }
  function isPinned(i) { return i < COLS; } // the top edge lies on the crate
  // when nobody is touching, the probe goes round the scene: presses the sponge, lifts the cloth, sweeps the beads
  var IDLE = [[0.27, 0.40], [0.27, 0.515], [0.27, 0.40], [0.43, 0.40], [0.43, 0.625], [0.63, 0.625], [0.63, 0.43], [0.63, 0.625], [0.86, 0.625], [0.86, 0.75], [0.12, 0.75], [0.12, 0.40]];
  var idleLen = [], idleTot = 0;
  (function () { for (var q = 0; q < IDLE.length; q++) { var a1 = IDLE[q], b1 = IDLE[(q + 1) % IDLE.length]; var d = Math.hypot(b1[0] - a1[0], b1[1] - a1[1]); idleLen.push(d); idleTot += d; } })();
  function idlePos(tt, o) {
    var dist = tt * 0.16, cyc = Math.floor(dist / idleTot), s = dist - cyc * idleTot, q = 0;
    if (cyc % 2) s = idleTot - s; // every other round runs backwards, so the beads are swept back again
    while (q < idleLen.length - 1 && s > idleLen[q]) { s -= idleLen[q]; q++; }
    var e = s / idleLen[q]; e = e * e * (3 - 2 * e);
    var a1 = IDLE[q], b1 = IDLE[(q + 1) % IDLE.length];
    var u = a1[0] + (b1[0] - a1[0]) * e, v = a1[1] + (b1[1] - a1[1]) * e;
    o[0] = SX(u); o[1] = SY(v);
  }
  function pushOut(xa, ya, i, R) {
    var dx = xa[i] - ball.x, dy = ya[i] - ball.y, d2 = dx * dx + dy * dy;
    if (d2 < R * R && d2 > 1e-6) { var d = Math.sqrt(d2); xa[i] = ball.x + dx / d * R; ya[i] = ball.y + dy / d * R; }
  }
  function stepCloth(dt) {
    var g = clothSpacing * 45, gb = SIM.w * 1.3, damp = 0.985, i, k; // cloth gravity per spacing, as before
    for (i = 0; i < N; i++) {
      if (isPinned(i)) continue;
      var vx = (px[i] - ox[i]) * damp, vy = (py[i] - oy[i]) * damp;
      ox[i] = px[i]; oy[i] = py[i];
      px[i] += vx; py[i] += vy + g * dt * dt;
    }
    for (k = 0; k < SN; k++) {
      if (k >= SN - SC) continue;
      var svx = (sx[k] - sox[k]) * 0.9, svy = (sy[k] - soy[k]) * 0.9;
      sox[k] = sx[k]; soy[k] = sy[k]; sx[k] += svx; sy[k] += svy;
    }
    for (k = 0; k < NB; k++) {
      var bvx = (bpx[k] - bpox[k]) * 0.995, bvy = (bpy[k] - bpoy[k]) * 0.995;
      if (bpy[k] >= bfl[k] - 0.5) bvx *= 0.97; // rolling friction on the table
      bpox[k] = bpx[k]; bpoy[k] = bpy[k]; bpx[k] += bvx; bpy[k] += bvy + gb * dt * dt;
    }
    // the probe follows the pointer (spring) or its idle round, and acts as a collider
    if (pointer.active) { ball.x += (pointer.x - ball.x) * 0.25; ball.y += (pointer.y - ball.y) * 0.25; }
    else { idlePos(t, out); ball.x += (out[0] - ball.x) * 0.08; ball.y += (out[1] - ball.y) * 0.08; }
    var floorC = SY(0.64);
    for (var it = 0; it < 4; it++) {
      for (i = 0; i < N; i++) {
        var c = i % COLS;
        if (c < COLS - 1) constrain(i, i + 1);
        if (i + COLS < N) constrain(i, i + COLS);
      }
      for (i = 0; i < COLS; i++) { px[i] += (pinX[i] - px[i]) * 0.5; py[i] += (pinY - py[i]) * 0.5; }
      for (k = 0; k < sSpr.length; k += 2) springS(sSpr[k], sSpr[k + 1]);
      for (i = 0; i < N; i++) pushOut(px, py, i, ball.r + 4);
      for (k = 0; k < SN - SC; k++) pushOut(sx, sy, k, ball.r + 2);
      for (k = 0; k < NB; k++) pushOut(bpx, bpy, k, ball.r + brad);
      for (k = 0; k < NB; k++) {
        for (var m = k + 1; m < NB; m++) {
          var dx = bpx[m] - bpx[k], dy = bpy[m] - bpy[k], d2 = dx * dx + dy * dy, R2 = 2 * brad;
          if (d2 < R2 * R2 && d2 > 1e-6) { var d = Math.sqrt(d2), f = (R2 - d) / d * 0.5; bpx[k] -= dx * f; bpy[k] -= dy * f; bpx[m] += dx * f; bpy[m] += dy * f; }
        }
        if (bpy[k] > bfl[k]) bpy[k] = bfl[k];
        if (bpx[k] < SX(0.1)) bpx[k] = SX(0.1); else if (bpx[k] > SX(0.9)) bpx[k] = SX(0.9);
      }
      for (i = COLS; i < N; i++) {
        if (py[i] > floorC) py[i] = floorC;
        if (px[i] < 6) px[i] = 6; else if (px[i] > W - 6) px[i] = W - 6;
      }
    }
  }
  function springS(a, b) {
    var rx = srx[b] - srx[a], ry = sry[b] - sry[a], L0 = Math.sqrt(rx * rx + ry * ry);
    var dx = sx[b] - sx[a], dy = sy[b] - sy[a], d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
    var diff = (d - L0) / d * 0.3;
    var fa = a < SN - SC, fb = b < SN - SC;
    if (fa && fb) { sx[a] += dx * diff; sy[a] += dy * diff; sx[b] -= dx * diff; sy[b] -= dy * diff; }
    else if (fa) { sx[a] += dx * diff * 2; sy[a] += dy * diff * 2; }
    else if (fb) { sx[b] -= dx * diff * 2; sy[b] -= dy * diff * 2; }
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

  /* --- train: a two-arm robot in parallel copies of the same tabletop ---
     Each copy runs its own small cloth (Verlet) in units of the panel width. The arms take the two top corners of
     the cloth, lift it off the crate and lay it on the table beside it. The carry distance is randomized per
     episode and its spread narrows as episodes go on, as a picture of a policy improving; whether the cloth ended
     up clear of the crate is read from the simulated cloth, not scripted. */
  var TC = 8, TR = 6, TN = TC * TR, EP = 6.5, NENV = 6;
  var envs = [];
  for (var ek = 0; ek < NENV; ek++) envs.push({ x: new Float32Array(TN), y: new Float32Array(TN), ox: new Float32Array(TN), oy: new Float32Array(TN), t: 0, ep: 0, held: false, res: '', judged: false, cx: 0, lift: 0.15, dx: 0.28, gl: [0, 0], gr: [0, 0] });
  function hash1(n) { var h = Math.sin(n * 127.1 + 311.7) * 43758.5453; return h - Math.floor(h); }
  function envLayout(e, asp) {
    var top = asp * 0.4, tableY = asp * 0.8, x0 = 0.34 + e.cx; // asp is TASP
    return { asp: asp, top: top, tableY: tableY, x0: x0, x1: x0 + 0.2, cl: x0 - 0.02, sp: 0.24 / (TC - 1) };
  }
  function envReset(e, k, asp) {
    e.ep++; e.held = false; e.judged = false; e.res = ''; // the result belongs to the episode that produced it
    var r1 = hash1(k * 31 + e.ep * 7), r2 = hash1(k * 17 + e.ep * 3 + 5), r3 = hash1(k * 11 + e.ep * 13 + 9);
    e.cx = (r1 - 0.5) * 0.06; e.lift = 0.1 + 0.08 * r2;
    var spread = Math.max(0.05, 0.26 / (1 + e.ep * 0.35));
    e.dx = 0.31 + (r3 - 0.5) * spread;
    var Lo = envLayout(e, asp);
    for (var i = 0; i < TN; i++) { var c = i % TC, r = (i / TC) | 0; e.x[i] = e.ox[i] = Lo.cl + c * Lo.sp; e.y[i] = e.oy[i] = Lo.top + r * Lo.sp; }
  }
  function sm(e) { e = Math.max(0, Math.min(1, e)); return e * e * (3 - 2 * e); }
  function armHome(side, Lo) { return [side ? 0.76 : 0.24, 0.3]; }
  function envGrips(e, s, Lo) {
    var cL = [Lo.cl, Lo.top], cR = [Lo.cl + 0.24, Lo.top], hL = armHome(0, Lo), hR = armHome(1, Lo);
    var low = Lo.tableY - 0.035, oy = 0, ox = 0, w;
    if (s < 0.18) { w = sm(s / 0.18); e.gl = [hL[0] + (cL[0] - hL[0]) * w, hL[1] + (cL[1] - hL[1]) * w]; e.gr = [hR[0] + (cR[0] - hR[0]) * w, hR[1] + (cR[1] - hR[1]) * w]; return; }
    if (s < 0.22) oy = 0;
    else if (s < 0.42) oy = -e.lift * sm((s - 0.22) / 0.2);
    else if (s < 0.62) { oy = -e.lift; ox = e.dx * sm((s - 0.42) / 0.2); }
    else { ox = e.dx; oy = -e.lift + (low - Lo.top + e.lift) * sm((s - 0.62) / 0.16); }
    if (s < 0.8) { e.gl = [cL[0] + ox, cL[1] + oy]; e.gr = [cR[0] + ox, cR[1] + oy]; return; }
    w = sm((s - 0.8) / 0.18);
    var pl = [cL[0] + e.dx, low], pr = [cR[0] + e.dx, low];
    e.gl = [pl[0] + (hL[0] - pl[0]) * w, pl[1] + (hL[1] - pl[1]) * w]; e.gr = [pr[0] + (hR[0] - pr[0]) * w, pr[1] + (hR[1] - pr[1]) * w];
  }
  function envStep(e, k, dt, asp) {
    // first step: each copy is run ahead to its own point in the episode, so the six differ from the start
    if (!e.ep) { envReset(e, k, asp); for (var q = 0, n = Math.round(k / NENV * EP * 60); q < n; q++) envStep(e, k, 1 / 60, asp); }
    e.t += dt;
    if (e.t >= EP) { e.t -= EP; envReset(e, k, asp); }
    var s = Math.max(0, e.t) / EP, Lo = envLayout(e, asp), i;
    envGrips(e, s, Lo);
    e.held = s >= 0.2 && s < 0.79;
    var g = 2.2, h = 1 / 60;
    for (i = 0; i < TN; i++) {
      var vx = (e.x[i] - e.ox[i]) * 0.985, vy = (e.y[i] - e.oy[i]) * 0.985;
      e.ox[i] = e.x[i]; e.oy[i] = e.y[i]; e.x[i] += vx; e.y[i] += vy + g * h * h;
    }
    for (var it = 0; it < 6; it++) {
      for (i = 0; i < TN; i++) {
        var c = i % TC;
        if (c < TC - 1) tCon(e, i, i + 1, Lo.sp);
        if (i + TC < TN) tCon(e, i, i + TC, Lo.sp);
      }
      if (s < 0.2) { for (i = 0; i < TC; i++) { e.x[i] = Lo.cl + i * Lo.sp; e.y[i] = Lo.top; } }
      else if (e.held) { e.x[0] = e.gl[0]; e.y[0] = e.gl[1]; e.x[TC - 1] = e.gr[0]; e.y[TC - 1] = e.gr[1]; }
      for (i = 0; i < TN; i++) {
        if (e.y[i] > Lo.tableY - 0.006) { e.y[i] = Lo.tableY - 0.006; e.ox[i] = e.x[i] - (e.x[i] - e.ox[i]) * 0.6; }
        if (e.x[i] < 0.01) e.x[i] = 0.01; else if (e.x[i] > 0.99) e.x[i] = 0.99;
      }
    }
    if (s > 0.8 && !e.judged) { // judged once the cloth is down, so the result shows while the arms go home
      var minX = 9; for (i = 0; i < TN; i++) if (e.x[i] < minX) minX = e.x[i];
      e.res = minX >= Lo.x1 ? 'placed' : 'missed'; e.judged = true;
    }
  }
  function tCon(e, a, b, L0) {
    var dx = e.x[b] - e.x[a], dy = e.y[b] - e.y[a], d = Math.sqrt(dx * dx + dy * dy) || 1e-6, f = (d - L0) / d * 0.5;
    e.x[a] += dx * f; e.y[a] += dy * f; e.x[b] -= dx * f; e.y[b] -= dy * f;
  }
  var SHL = 0.38, SHR = 0.62, SHY = 0.07; // shoulders, in scene units
  var TASP = 0.75; // every copy of the scene is a box 1 wide and 0.75 high, fitted into its panel
  function sceneBox(L) {
    var m = L.w < 170 ? 26 : 30, U = Math.min(L.w, (L.h - m - 4) / TASP);
    return { U: U, x: L.x + (L.w - U) / 2, y: L.y + L.h - TASP * U - 4 };
  }
  function trainStep(dt) {
    for (var k = 0; k < NENV; k++) envStep(envs[k], k, dt, TASP);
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
    if (stage === 3) { trainStep(dt); return; }
    var k = 1 - Math.pow(0.0015, dt); // frame-rate independent easing
    for (var i = 0; i < N; i++) {
      target(i, out);
      px[i] += (out[0] - px[i]) * k; py[i] += (out[1] - py[i]) * k;
    }
  }
  function target(i, o) {
    if (stage === 0) targetReal(i, o);
    else if (stage === 1) targetScene(i, o);
    else { o[0] = px[i]; o[1] = py[i]; }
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
    else drawTrain(a);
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
    // timecode: this is a clip, not a single photo
    var sec = Math.floor(t % 12), tc = 'REC 0:' + (sec < 10 ? '0' : '') + sec;
    ctx.font = '500 11px "Instrument Sans", system-ui, sans-serif'; ctx.fillStyle = white(0.8 * a); ctx.textAlign = 'right';
    ctx.fillText(tc, f.x + f.w - 22, f.y + 18); ctx.textAlign = 'left';
  }

  var splatCv = null;
  function splatSprite() {
    if (splatCv) return splatCv;
    splatCv = document.createElement('canvas'); splatCv.width = splatCv.height = 64;
    var g = splatCv.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return splatCv;
  }
  function splatScale() { return Math.min(W, H * 1.4) * 0.62 * 1.6; } // same scale as project()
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
    // Gaussian splats: once the SLAM points are in, each grows into a soft oriented ellipse, so the sparse
    // points fill in to a surface that looks like the video
    var sa = reduce ? 1 : Math.max(0, Math.min(1, (stageT - 0.6) / 1.6));
    if (sa > 0) {
      var spr = splatSprite(), kk = splatScale();
      for (i = 0; i < N; i++) {
        var sp3 = scenePoint(i), row = (i / COLS) | 0;
        project(sp3[0], sp3[1], sp3[2], rot, out);
        var kp = kk / (4.2 + out[2]);
        var rad = (row >= 10 ? 0.19 : row >= 9 ? 0.045 : row >= 7 ? 0.085 : 0.1) * kp * (0.6 + 0.4 * sa);
        var hs = Math.sin(i * 91.7) * 4375.5; hs -= Math.floor(hs);
        var an = hs * 3.14 + rot * 0.5, ec = row >= 10 ? 0.45 : row >= 9 ? 1 : 0.55 + 0.35 * hs;
        var cs = Math.cos(an), sn = Math.sin(an);
        ctx.globalAlpha = sa * a * (row >= 10 ? 0.22 : row >= 9 ? 0.7 : row >= 7 ? 0.5 : 0.42);
        ctx.setTransform(dpr * cs * rad, dpr * sn * rad, -dpr * sn * rad * ec, dpr * cs * rad * ec, dpr * px[i], dpr * py[i]);
        ctx.drawImage(spr, -1, -1, 2, 2);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1;
    }
    // points with depth shading
    for (i = 0; i < N; i++) {
      var p = scenePoint(i); project(p[0], p[1], p[2], rot, out);
      var depth = Math.max(0, Math.min(1, (out[2] + 2) / 4));
      ctx.fillStyle = white((0.95 - depth * 0.6) * (1 - 0.55 * sa));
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
    drawSimProps(a);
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
    drawHeatLegend(a);
    drawClothStats(a);
  }
  // the tabletop behind the cloth: table, crate (under the cloth), the sponge as a soft block and the beads
  function drawSimProps(a) {
    var k, r, c;
    ctx.fillStyle = white(0.045 * a); ctx.fillRect(0, SY(0.6), W, H - SY(0.6));
    ctx.strokeStyle = white(0.5 * a); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(0, SY(0.6)); ctx.lineTo(W, SY(0.6)); ctx.stroke();
    ctx.fillStyle = '#121212'; ctx.fillRect(SX(0.5), SY(0.25), SX(0.76) - SX(0.5), SY(0.64) - SY(0.25));
    ctx.strokeStyle = white(0.35 * a); ctx.strokeRect(SX(0.5), SY(0.25), SX(0.76) - SX(0.5), SY(0.64) - SY(0.25));
    // sponge: each cell shaded by how far it is squashed (darker = more compressed)
    for (r = 0; r < SR - 1; r++) for (c = 0; c < SC - 1; c++) {
      k = r * SC + c;
      var area = Math.abs((sx[k + 1] - sx[k]) * (sy[k + SC] - sy[k]) - (sy[k + 1] - sy[k]) * (sx[k + SC] - sx[k]));
      var rest = (srx[k + 1] - srx[k]) * (sry[k + SC] - sry[k]);
      var q = Math.max(0, Math.min(1, area / rest));
      ctx.fillStyle = white((0.35 + 0.5 * q) * a); ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 0.6;
      ctx.beginPath(); ctx.moveTo(sx[k], sy[k]); ctx.lineTo(sx[k + 1], sy[k + 1]); ctx.lineTo(sx[k + SC + 1], sy[k + SC + 1]); ctx.lineTo(sx[k + SC], sy[k + SC]); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    for (k = 0; k < NB; k++) {
      ctx.fillStyle = white(0.92 * a); ctx.beginPath(); ctx.arc(bpx[k], bpy[k], brad, 0, 6.283); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1; ctx.stroke();
    }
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
    ctx.fillText('cloth ' + N + ' nodes · ' + springs + ' springs · sponge ' + SN + ' nodes · ' + NB + ' beads', x, y);
    ctx.fillText('Verlet · Δt = 1/60 s · 4 constraint passes', x, y + lh);
    ctx.fillStyle = '#fff';
    ctx.fillText(strainMax ? 'ε max ' + (strainMax * 100).toFixed(1) + ' %   ·   ε mean ' + (strainMean * 100).toFixed(2) + ' %' : 'ε max —   ·   ε mean —', x, y + lh * 2);
    if (narrow) return;
    ctx.fillStyle = white(0.6 * a); ctx.textAlign = 'right';
    ctx.fillText('x(t+Δt) = 2x(t) − x(t−Δt) + gΔt²', W - 20, H - 14);
    ctx.textAlign = 'left';
  }

  function drawTrain(a) {
    var P = panelLayout(), k, i;
    for (k = 0; k < NENV; k++) {
      var L = panelRect(k, P), e = envs[k], asp = TASP, B = sceneBox(L);
      if (!e.ep) envReset(e, k, asp);
      var Lo = envLayout(e, asp), U = B.U;
      var X = function (x) { return B.x + x * U; }, Y = function (y) { return B.y + y * U; };
      ctx.strokeStyle = white(0.22 * a); ctx.lineWidth = 1;
      ctx.strokeRect(L.x, L.y, L.w, L.h);
      ctx.save(); ctx.beginPath(); ctx.rect(L.x, L.y, L.w, L.h); ctx.clip();
      // the tabletop from the video: table, crate, sponge, beads
      ctx.fillStyle = white(0.05 * a); ctx.fillRect(L.x, Y(Lo.tableY), L.w, L.y + L.h - Y(Lo.tableY));
      ctx.strokeStyle = white(0.5 * a); ctx.beginPath(); ctx.moveTo(L.x, Y(Lo.tableY)); ctx.lineTo(L.x + L.w, Y(Lo.tableY)); ctx.stroke();
      // place zone: the free table beside the crate
      ctx.setLineDash([3, 4]); ctx.strokeStyle = white(0.35 * a);
      ctx.beginPath(); ctx.moveTo(X(Lo.x1 + 0.01), Y(Lo.tableY) + 4); ctx.lineTo(X(0.97), Y(Lo.tableY) + 4); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#0b0b0b'; ctx.fillRect(X(Lo.x0), Y(Lo.top), 0.2 * U, (Lo.tableY - Lo.top) * U);
      ctx.strokeStyle = white(0.45 * a); ctx.strokeRect(X(Lo.x0), Y(Lo.top), 0.2 * U, (Lo.tableY - Lo.top) * U);
      ctx.fillStyle = white(0.55 * a); ctx.fillRect(X(0.06), Y(Lo.tableY - 0.07), 0.14 * U, 0.07 * U);
      ctx.fillStyle = white(0.8 * a);
      for (i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(X(0.25 + i * 0.045 + (i % 2) * 0.01), Y(Lo.tableY + 0.035 + (i % 3) * 0.02), Math.max(1.4, U * 0.008), 0, 6.283); ctx.fill(); }
      // cloth
      ctx.fillStyle = white(0.78 * a); ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 0.6;
      for (var r = 0; r < TR - 1; r++) for (var c = 0; c < TC - 1; c++) {
        var j = r * TC + c;
        ctx.beginPath(); ctx.moveTo(X(e.x[j]), Y(e.y[j])); ctx.lineTo(X(e.x[j + 1]), Y(e.y[j + 1]));
        ctx.lineTo(X(e.x[j + TC + 1]), Y(e.y[j + TC + 1])); ctx.lineTo(X(e.x[j + TC]), Y(e.y[j + TC])); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      // the cloth's first and last rows as light lines, so a cloth lying flat on the table (zero-height cells) still shows
      ctx.strokeStyle = white(0.9 * a); ctx.lineWidth = 2; ctx.beginPath();
      [0, TN - TC].forEach(function (r0) { ctx.moveTo(X(e.x[r0]), Y(e.y[r0])); for (var c2 = 1; c2 < TC; c2++) ctx.lineTo(X(e.x[r0 + c2]), Y(e.y[r0 + c2])); });
      ctx.stroke();
      // a two-arm robot standing behind the table: torso, shoulders, two arms
      var s = Math.max(0, e.t) / EP, closed = s >= 0.18 && s < 0.8;
      ctx.fillStyle = '#0b0b0b'; ctx.strokeStyle = white(0.9 * a); ctx.lineWidth = 1.2;
      ctx.fillRect(X(0.43), Y(0.035), 0.14 * U, 0.12 * U); ctx.strokeRect(X(0.43), Y(0.035), 0.14 * U, 0.12 * U);
      if (U > 130) { ctx.beginPath(); ctx.arc(X(0.5), Y(0.0), 0.03 * U, 0, 6.283); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(X(SHL), Y(SHY)); ctx.lineTo(X(SHR), Y(SHY)); ctx.lineWidth = Math.max(2, U * 0.02); ctx.stroke();
      drawArm(X(SHL), Y(SHY), X(e.gl[0]), Y(e.gl[1]), U * 0.6, -1, closed, a, U);
      drawArm(X(SHR), Y(SHY), X(e.gr[0]), Y(e.gr[1]), U * 0.6, 1, closed, a, U);
      ctx.restore();
      ctx.fillStyle = white(0.85); ctx.textAlign = 'left'; // labels at full strength from the first frame (AA on the dark panel)
      var fs = L.w < 170 ? 10.5 : 12;
      ctx.font = '500 ' + fs + 'px "Instrument Sans", system-ui, sans-serif';
      var tag = 'env ' + (k + 1) + ' · episode ' + e.ep;
      if (ctx.measureText(tag + ' · placed').width > L.w - 16) tag = 'env ' + (k + 1) + ' · ep ' + e.ep;
      ctx.fillText(tag, L.x + 8, L.y + fs + 5);
      if (e.res) {
        var w0 = ctx.measureText(tag).width;
        ctx.font = (e.res === 'placed' ? '500 ' : '700 ') + fs + 'px "Instrument Sans", system-ui, sans-serif';
        ctx.fillStyle = white(e.res === 'placed' ? 0.7 : 1);
        ctx.fillText(' · ' + e.res, L.x + 8 + w0, L.y + fs + 5);
      }
    }
  }
  // two-link arm by inverse kinematics; the elbow points away from the body
  function drawArm(bx, by, tx, ty, len, side, closed, a, U) {
    var l = len / 2, dx = tx - bx, dy = ty - by, d = Math.min(Math.sqrt(dx * dx + dy * dy), 2 * l - 0.01);
    var base = Math.atan2(dy, dx), off = Math.acos(Math.max(-1, Math.min(1, d / (2 * l))));
    var e1 = base + off, e2 = base - off;
    var ex1 = bx + Math.cos(e1) * l, ey1 = by + Math.sin(e1) * l, ex2 = bx + Math.cos(e2) * l, ey2 = by + Math.sin(e2) * l;
    var pick1 = side < 0 ? ex1 < ex2 : ex1 > ex2;
    var ex = pick1 ? ex1 : ex2, ey = pick1 ? ey1 : ey2;
    var gx = bx + Math.cos(base) * d, gy = by + Math.sin(base) * d;
    ctx.strokeStyle = white(0.92 * a); ctx.lineCap = 'round'; ctx.lineWidth = Math.max(2, U * 0.018);
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(ex, ey); ctx.lineTo(gx, gy); ctx.stroke();
    ctx.lineWidth = 1.4;
    // gripper: two fingers pointing down, open while reaching, closed on the cloth
    var o = (closed ? 0.006 : 0.018) * U, fh = 0.03 * U;
    ctx.beginPath(); ctx.moveTo(gx - o, gy - fh); ctx.lineTo(gx - o, gy + 1); ctx.moveTo(gx + o, gy - fh); ctx.lineTo(gx + o, gy + 1); ctx.moveTo(gx - o, gy - fh); ctx.lineTo(gx + o, gy - fh); ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.fillStyle = '#0b0b0b'; ctx.beginPath(); ctx.arc(ex, ey, Math.max(2, U * 0.014), 0, 6.283); ctx.fill();
    ctx.strokeStyle = white(0.92 * a); ctx.lineWidth = 1.2; ctx.stroke();
  }
  function drawStatic() {
    if (!W) return;
    if (stage === 2) {
      // still frame: cloth hangs freely, sphere rests just below it
      var saved = { x: pointer.x, y: pointer.y, active: pointer.active };
      initCloth(true);
      pointer.active = true; pointer.x = SX(0.63); pointer.y = SY(0.45);
      ball.x = pointer.x; ball.y = pointer.y;
      for (var s = 0; s < 240; s++) stepCloth(1 / 60);
      pointer.x = saved.x; pointer.y = saved.y; pointer.active = saved.active;
    }
    else if (stage === 3) {
      // still frame: each copy part-way through an episode
      for (var k = 0; k < NENV; k++) {
        var e = envs[k]; e.ep = 0; e.t = 0; e.res = '';
        envReset(e, k, TASP);
        for (var q = 0, n = Math.round((0.3 + 0.1 * k) * EP * 60); q < n; q++) envStep(e, k, 1 / 60, TASP);
      }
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
