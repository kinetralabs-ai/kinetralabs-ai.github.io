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

  /* ---------- Pipeline canvas ----------
     One tabletop, kept the same through all four stages: a cloth draped over a crate, a soft sponge and a few loose
     beads on a table, seen by one camera with one framing. Real draws it as a greyscale video frame, Reconstruct as
     the camera path and a point cloud that fills in, Simulate runs it as physics (a two-arm robot lifts the cloth off
     the crate, then picks up the sponge and wipes the beads off the table), Train runs six copies of it.
     World units: y up, the table top at y = 0, z going into the scene; drawn in an oblique view (depth goes up and
     to the right). Every number drawn is computed live from this browser simulation; nothing is a benchmark. */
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
    'Handheld video of one tabletop: a person wipes the beads off with the sponge, hand and objects filmed together',
    'Camera path from the video, then a point cloud of the same tabletop that fills in, each object separated',
    'The same tabletop, simulated: the robot lifts the cloth off the crate, then picks up the sponge and wipes the beads off',
    'A two-arm robot learns to move the cloth, in parallel copies of the same scene'
  ];
  var W = 0, H = 0, dpr = 1;
  var stage = -1, stageT = 0, t = 0;
  var running = false, visible = false;
  var FONT = '"Instrument Sans", system-ui, sans-serif';
  function white(a) { return 'rgba(255,255,255,' + a + ')'; } // monochrome: white on black canvases
  function grey(v) { var q = Math.round(11 + 244 * Math.max(0, Math.min(1, v))); return 'rgb(' + q + ',' + q + ',' + q + ')'; } // opaque
  function hudBottom() { // lowest edge of the caption when it is drawn over the canvas (it can wrap to two lines)
    return hintEl.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top;
  }
  function hudAbove() { return canvas.offsetTop > 10; } // phones: the caption strip sits above the canvas
  function railedNow() { return matchMedia('(max-width: 860px), (max-width: 1100px) and (max-aspect-ratio: 1/1)').matches; }
  function resize() {
    var r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (reduce || !running) drawStatic();
  }

  /* --- the scene --- */
  var KX = 0.42, KY = 0.3;                                          // oblique view: screen offset per unit of depth
  var SCN = window.KLTable.scaled(1.4);                             // the shared tabletop (js/tabletop.js, metres) in this canvas's units
  var TL = SCN.TL, TE = SCN.TE, TD = SCN.TD, TT = SCN.TT, FL = SCN.TH; // table: left end, right edge, depth, top thickness; floor (the table is 0.75 m high)
  var CX0 = SCN.CX0, CX1 = SCN.CX1, CH = SCN.CH, CZ0 = SCN.CZ0, CZ1 = SCN.CZ1;  // crate (rigid)
  var COLS = 22, ROWS = 14, N = COLS * ROWS, CLX = SCN.CLX, CLZ = SCN.CLZ; // cloth
  var CDX = CLX / (COLS - 1), CDZ = CLZ / (ROWS - 1), CDG = Math.sqrt(CDX * CDX + CDZ * CDZ), TH = 0.008;
  var SC = 9, SR = 4, SN = SC * SR, TOP = (SR - 1) * SC;            // sponge: a soft block, its front face simulated
  var SPW = SCN.SPW, SPH = SCN.SPH, SX0 = SCN.SX0, SZ0 = SCN.SZ0, SZD = SCN.SZD;     // and extruded into the depth
  var BR = SCN.BR, BEADS = SCN.BEADS;
  var NB = BEADS.length;
  var GRAV = 5.5, ITER = 2, HSTEP = 1 / 120;                        // two substeps of 1/120 s per frame
  // the robot: a two-arm humanoid on a base that drives along the back of the table; shoulders relative to the base
  var BZ = 0.86, SHY = 0.58, SHO = 0.16, ARM = 0.5, BASE0 = -0.45, BASE1 = 0.08, BASE2 = 0.55, BASEP = -1.05; // BASE1: the sponge in front of the right-hand side; BASE2: where the wipe ends
  function shoulder(w, side) { return [w.base + side * SHO, SHY, BZ]; }
  var HOMEA = [BASE0 - 0.22, 0.03, 0.71], HOMEB = [BASE0 + 0.22, 0.03, 0.71];
  var HRA = [-0.22, 0.03, 0.71], HRB = [0.22, 0.03, 0.71];             // the same two resting poses relative to the robot, for when it has stepped to another place
  var PLX = -1.35;                                                  // where the cloth's left edge is laid, clear of the crate
  var CMAX = 0.3, SMAXS = 0.3;                                     // tops of the two colour scales (cloth, sponge)
  // sponge rest shape, springs and triangles (shared by every copy)
  var srx = new Float32Array(SN), sry = new Float32Array(SN), sSpr = [], sRest = [], sTri = [], sTriA = [], OL = [];
  (function () {
    var r, c, k;
    for (r = 0; r < SR; r++) for (c = 0; c < SC; c++) { k = r * SC + c; srx[k] = SX0 + SPW * c / (SC - 1); sry[k] = SPH * r / (SR - 1); }
    function spr(a, b) { sSpr.push(a, b); sRest.push(Math.hypot(srx[b] - srx[a], sry[b] - sry[a])); }
    for (r = 0; r < SR; r++) for (c = 0; c < SC; c++) {
      k = r * SC + c;
      if (c < SC - 1) spr(k, k + 1);
      if (r < SR - 1) spr(k, k + SC);
      if (c < SC - 1 && r < SR - 1) { spr(k, k + SC + 1); spr(k + 1, k + SC); sTri.push(k, k + 1, k + SC + 1, k, k + SC + 1, k + SC); sTriA.push(triA(srx, sry, k, k + 1, k + SC + 1), triA(srx, sry, k, k + SC + 1, k + SC)); }
    }
    for (r = 0; r < SR; r++) OL.push(r * SC);                // the outline: up the left side, along the top, down the right
    for (c = 1; c < SC; c++) OL.push(TOP + c);
    for (r = SR - 2; r >= 0; r--) OL.push(r * SC + SC - 1);
  })();
  function triA(X, Y, a, b, d) { return 0.5 * ((X[b] - X[a]) * (Y[d] - Y[a]) - (X[d] - X[a]) * (Y[b] - Y[a])); }
  var CRX = [CX0, CX0, CX1, CX1], CRY = [0, CH, CH, 0], CRI = [0, 1, 2, 3];

  function makeWorld() {
    var F = function (n) { return new Float32Array(n); };
    return { cx: F(N), cy: F(N), cz: F(N), cox: F(N), coy: F(N), coz: F(N), sx: F(SN), sy: F(SN), sox: F(SN), soy: F(SN),
      bx: F(NB), by: F(NB), bz: F(NB), box: F(NB), boy: F(NB), boz: F(NB), held: [-1, -1],
      gA: [0, 0, 0], gB: [0, 0, 0], closedA: false, closedB: false, spHeld: false, sq: 1, t: 0,
      cMax: 0, sMax: 0, off: 0, sz: SZ0, ep: 0, base: BASE0, bt: [0, 0, 0], res: '', judged: false, placeX: PLX, lift: 0.55, props: true };
  }
  // the cloth as it lies draped over the crate: settled once, then copied into every world
  var CL0 = null;
  function settledCloth() {
    if (CL0) return CL0;
    var w = makeWorld(), i, c, r;
    w.props = false;
    for (i = 0; i < N; i++) {
      c = i % COLS; r = (i / COLS) | 0;
      w.cx[i] = w.cox[i] = (CX0 + CX1) / 2 - CLX / 2 + c * CDX;
      w.cz[i] = w.coz[i] = CZ0 + 0.015 + r * CDZ;
      w.cy[i] = w.coy[i] = CH + 0.03;
    }
    for (i = 0; i < 900; i++) physics(w, HSTEP, 0.93);
    CL0 = { x: w.cx.slice(), y: w.cy.slice(), z: w.cz.slice() };
    return CL0;
  }
  function resetWorld(w) {
    var L = settledCloth(), i, k;
    w.cx.set(L.x); w.cox.set(L.x); w.cy.set(L.y); w.coy.set(L.y); w.cz.set(L.z); w.coz.set(L.z);
    w.sx.set(srx); w.sox.set(srx); w.sy.set(sry); w.soy.set(sry);
    for (k = 0; k < NB; k++) { w.bx[k] = w.box[k] = BEADS[k][0]; w.by[k] = w.boy[k] = BR; w.bz[k] = w.boz[k] = BEADS[k][1]; }
    w.held[0] = w.held[1] = -1; w.spHeld = false; w.sq = 1; w.sz = SZ0; w.t = 0; w.closedA = w.closedB = false; w.base = BASE0;
  }

  /* --- physics: Verlet with position constraints --- */
  var OPx = 0, OPy = 0;
  // push a point (radius R) out of a closed outline; the outline is X/Y at the indices in idx, closed along the bottom
  function outlinePush(x, y, R, X, Y, idx) {
    var best = 1e9, inside = false, qx0 = 0, qy0 = 0, bj = 0, j, n = idx.length;
    for (j = 0; j < n; j++) {
      var a = idx[j], b = idx[(j + 1) % n], ax = X[a], ay = Y[a], ex = X[b] - ax, ey = Y[b] - ay;
      if ((ay > y) !== (Y[b] > y) && x < ax + (y - ay) / (Y[b] - ay) * ex) inside = !inside;
      if (j === n - 1) break; // the closing edge lies on the table: not a surface to be pushed out through
      var l2 = ex * ex + ey * ey || 1e-12, f = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / l2));
      var qx = ax + ex * f, qy = ay + ey * f, d2 = (x - qx) * (x - qx) + (y - qy) * (y - qy);
      if (d2 < best) { best = d2; qx0 = qx; qy0 = qy; bj = j; }
    }
    var d = Math.sqrt(best);
    if (!inside && d >= R) return false;
    var dx, dy;
    if (d > 1e-9) { dx = (x - qx0) / d; dy = (y - qy0) / d; if (inside) { dx = -dx; dy = -dy; } }
    else { var sa = idx[bj], sb = idx[bj + 1]; dx = Y[sb] - Y[sa]; dy = X[sa] - X[sb]; var dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl; }
    var pen = inside ? d + R : R - d;
    OPx = dx * pen; OPy = dy * pen;
    return true;
  }
  function link(w, a, b, L) {
    var dx = w.cx[b] - w.cx[a], dy = w.cy[b] - w.cy[a], dz = w.cz[b] - w.cz[a], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
    var f = (d - L) / d * 0.5;
    w.cx[a] += dx * f; w.cy[a] += dy * f; w.cz[a] += dz * f; w.cx[b] -= dx * f; w.cy[b] -= dy * f; w.cz[b] -= dz * f;
  }
  var LIMIT_PASSES = 6;
  function limit(w, a, b, L) { // pull a link back to 1.5 % stretch if it is beyond that; returns the stretch it saw
    var dx = w.cx[b] - w.cx[a], dy = w.cy[b] - w.cy[a], dz = w.cz[b] - w.cz[a], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9, e = d / L - 1;
    if (e > 0.015) { var f = (d - L * 1.015) / d * 0.5; w.cx[a] += dx * f; w.cy[a] += dy * f; w.cz[a] += dz * f; w.cx[b] -= dx * f; w.cy[b] -= dy * f; w.cz[b] -= dz * f; }
    return e;
  }
  function pinCloth(w) { // a held corner follows the robot's real finger tip (w.tA / w.tB), eased in when the fingers close and out when they open
    var T = [w.tA || w.gA, w.tB || w.gB], P = [w.pwA === undefined ? 1 : w.pwA, w.pwB === undefined ? 1 : w.pwB];
    for (var h = 0; h < 2; h++) { var i = w.held[h], t = T[h], g = h ? w.gB : w.gA, e = P[h]; if (i < 0 || e <= 0) continue;
      if (Math.abs(t[0] - g[0]) + Math.abs(t[1] - g[1]) + Math.abs(t[2] - g[2]) > 0.25) t = g; // a stale pose (scene off screen): fall back to the target
      w.cx[i] += (t[0] - w.cx[i]) * e; w.cy[i] += (t[1] - w.cy[i]) * e; w.cz[i] += (t[2] - w.cz[i]) * e;
      if (!h && w.patch) for (var k = 0; k < 3; k++) { // the fingers take a small patch, not a point: the held node's three neighbours go with it
        var j = i + PATCH[k][0]; w.cx[j] += (t[0] + PATCH[k][1] - w.cx[j]) * e; w.cy[j] += (t[1] - w.cy[j]) * e; w.cz[j] += (t[2] + PATCH[k][2] - w.cz[j]) * e; } }
  }
  var PATCH = [[1, CDX, 0], [COLS, 0, CDZ], [COLS + 1, CDX, CDZ]];
  function capsCloth(w) { // the cloth cannot pass through the robot's chest and arms
    var C = w.caps; if (!C) return;
    for (var i = 0; i < N; i++) {
      if (i === w.held[0] || i === w.held[1]) continue;
      for (var c = 0; c < C.length; c++) {
        var a = C[c][0], b = C[c][1], r = C[c][2], abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2], L2 = abx * abx + aby * aby + abz * abz || 1e-9;
        var u = ((w.cx[i] - a[0]) * abx + (w.cy[i] - a[1]) * aby + (w.cz[i] - a[2]) * abz) / L2; u = u < 0 ? 0 : u > 1 ? 1 : u;
        var dx = w.cx[i] - (a[0] + abx * u), dy = w.cy[i] - (a[1] + aby * u), dz = w.cz[i] - (a[2] + abz * u), d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < r && d > 1e-6) { var f = (r - d) / d; w.cx[i] += dx * f; w.cy[i] += dy * f; w.cz[i] += dz * f; w.cox[i] += (w.cx[i] - w.cox[i]) * 0.5; w.coy[i] += (w.cy[i] - w.coy[i]) * 0.5; w.coz[i] += (w.cz[i] - w.coz[i]) * 0.5; }
      }
    }
  }
  function robotContact(w, key) { var c = window.KLG1 && KLG1.contact(key); w.tA = c ? c.A : null; w.tB = c ? c.B : null; w.caps = c ? c.caps : null; w.grip = c ? c.grip : null;
    if (!c && w.props) { var g = w.gB; w.grip = [[w.gA, w.gA, w.gA], [[g[0], g[1], g[2] + 0.14], [g[0], g[1], g[2]], [g[0], g[1] + 0.1, g[2] + 0.3]]]; } // no robot model (line drawing): the support hand as its target, pointing forward
  }
  var GRA = 0.016 * 1.4, GRB = 0.034 * 1.4, GWB = 0.05 * 1.4; // the grippers as capsules: the pinching hand's (A) thin, the supporting hand's (B) its flat fingers; GWB half the width of B's flat top
  function gripCloth(w) { // Simulate only: the cloth cannot pass through either gripper; it rests on the supporting hand (B)
    var G = w.grip; if (!G || !w.props) return;
    for (var h = 0; h < 2; h++) {
      var a = G[h][0], b = G[h][1], r = h ? GRB : GRA, abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2], L2 = abx * abx + aby * aby + abz * abz || 1e-9;
      if (!h) { abx *= 0.75; aby *= 0.75; abz *= 0.75; L2 *= 0.5625; } // A: stop short of the finger tip, where the held corner is
      for (var i = 0; i < N; i++) {
        if (i === w.held[0] || i === w.held[1]) continue;
        var u = ((w.cx[i] - a[0]) * abx + (w.cy[i] - a[1]) * aby + (w.cz[i] - a[2]) * abz) / L2; u = u < 0 ? 0 : u > 1 ? 1 : u;
        var dx = w.cx[i] - (a[0] + abx * u), dy = w.cy[i] - (a[1] + aby * u), dz = w.cz[i] - (a[2] + abz * u), d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (h && dx * dx + dz * dz < GWB * GWB && dy > -r * 0.6 && dy < r) { // over the flat hand: lifted onto its top, never pushed through it from below
          w.cy[i] += r - dy; w.coy[i] += r - dy; continue; // moved without gaining speed: the hand lifts it, it is not flung
        }
        if (d < r && d > 1e-6) { var f = (r - d) / d; w.cx[i] += dx * f; w.cy[i] += dy * f; w.cz[i] += dz * f; w.cox[i] += (w.cx[i] - w.cox[i]) * 0.5; w.coy[i] += (w.cy[i] - w.coy[i]) * 0.5; w.coz[i] += (w.cz[i] - w.coz[i]) * 0.5; }
      }
    }
  }
  function carryCloth(w, k) { // friction on the supporting hand: cloth lying on it moves with it (fraction k of this frame's hand motion)
    var G = w.grip, P0 = w.gp0; if (!G || !P0 || !(w.sup > 0)) return;
    var a = G[1][0], b = G[1][1], mx = (b[0] - P0[0]) * k * w.sup, my = (b[1] - P0[1]) * k * w.sup, mz = (b[2] - P0[2]) * k * w.sup;
    if (Math.abs(mx) + Math.abs(my) + Math.abs(mz) > 0.1) return; // a jump (scene off screen): no carry
    var abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2], L2 = abx * abx + aby * aby + abz * abz || 1e-9, R = GRB * 1.6;
    for (var i = 0; i < N; i++) {
      var u = ((w.cx[i] - a[0]) * abx + (w.cy[i] - a[1]) * aby + (w.cz[i] - a[2]) * abz) / L2; u = u < 0 ? 0 : u > 1 ? 1 : u;
      var dx = w.cx[i] - (a[0] + abx * u), dy = w.cy[i] - (a[1] + aby * u), dz = w.cz[i] - (a[2] + abz * u);
      if (dy > 0 && dx * dx + dy * dy + dz * dz < R * R) { w.cx[i] += mx; w.cy[i] += my; w.cz[i] += mz; w.cox[i] += mx; w.coy[i] += my; w.coz[i] += mz; }
    }
  }
  function pinSponge(w) {
    if (!w.spHeld) return;
    var mid = SX0 + SPW / 2;
    for (var c = 0; c < SC; c++) { var k = TOP + c; w.sx[k] = w.gB[0] + (srx[k] - mid) * w.sq; w.sy[k] = w.gB[1]; }
    var lo = 1; for (k = 0; k < SC; k++) lo = Math.min(lo, w.sy[k]);
    if (lo > 0.004) for (k = 0; k < TOP; k++) { // lifted clear of the table: the gripped sponge is carried as a body and does not swing about under the hand
      w.sx[k] += (w.gB[0] + (srx[k] - mid) * w.sq - w.sx[k]) * 0.12; w.sy[k] += (w.gB[1] - SPH + sry[k] - w.sy[k]) * 0.12;
    }
  }
  function physics(w, h, damp) {
    var g = GRAV * h * h, i, k, it, r, c;
    for (i = 0; i < N; i++) {
      var vx = (w.cx[i] - w.cox[i]) * damp, vy = (w.cy[i] - w.coy[i]) * damp, vz = (w.cz[i] - w.coz[i]) * damp;
      w.cox[i] = w.cx[i]; w.coy[i] = w.cy[i]; w.coz[i] = w.cz[i];
      w.cx[i] += vx; w.cy[i] += vy - g; w.cz[i] += vz;
    }
    if (w.props) {
      for (k = 0; k < SN; k++) {
        var svx = (w.sx[k] - w.sox[k]) * 0.94, svy = (w.sy[k] - w.soy[k]) * 0.94;
        if (w.sy[k] < 0.001) svx *= 0.3; // friction on the table: the sponge's underside drags when it is wiped
        w.sox[k] = w.sx[k]; w.soy[k] = w.sy[k]; w.sx[k] += svx; w.sy[k] += svy - g * 0.5;
      }
      for (k = 0; k < NB; k++) {
        var onT = (w.bx[k] <= TE && w.by[k] <= BR + 1e-4) || w.by[k] <= -FL + BR + 1e-4, fr = onT ? 0.985 : 0.999;
        var bvx = (w.bx[k] - w.box[k]) * fr, bvy = (w.by[k] - w.boy[k]) * 0.999, bvz = (w.bz[k] - w.boz[k]) * (onT && w.props ? 0.8 : fr); // on the table a pushed bead keeps rolling the way it is pushed; a knock from the side dies out quickly
        w.box[k] = w.bx[k]; w.boy[k] = w.by[k]; w.boz[k] = w.bz[k];
        w.bx[k] += bvx; w.by[k] += bvy - g; w.bz[k] += bvz;
      }
    }
    for (it = 0; it < ITER; it++) {
      for (r = 0; r < ROWS; r++) for (c = 0; c < COLS; c++) {
        i = r * COLS + c;
        if (c < COLS - 1) link(w, i, i + 1, CDX);
        if (r < ROWS - 1) link(w, i, i + COLS, CDZ);
      }
      if (it === 0) for (r = 0; r < ROWS - 1; r++) for (c = 0; c < COLS - 1; c++) { i = r * COLS + c; link(w, i, i + COLS + 1, CDG); link(w, i + 1, i + COLS, CDG); }
      pinCloth(w); capsCloth(w); gripCloth(w);
      for (i = 0; i < N; i++) {
        if (w.cz[i] >= CZ0 - TH && w.cz[i] <= CZ1 + TH && w.cy[i] < CH + TH && w.cx[i] > CX0 - 0.1 && w.cx[i] < CX1 + 0.1 && outlinePush(w.cx[i], w.cy[i], TH, CRX, CRY, CRI)) {
          w.cx[i] += OPx; w.cy[i] += OPy; w.cox[i] += (w.cx[i] - w.cox[i]) * 0.5; w.coz[i] += (w.cz[i] - w.coz[i]) * 0.5;
        }
        var fl = w.cx[i] >= TL && w.cx[i] <= TE && w.cz[i] >= 0 && w.cz[i] <= TD ? TH : -FL + TH;
        if (w.cy[i] < fl) { w.cy[i] = fl; w.cox[i] += (w.cx[i] - w.cox[i]) * 0.5; w.coz[i] += (w.cz[i] - w.coz[i]) * 0.5; }
      }
      if (!w.props) continue;
      for (k = 0; k < sSpr.length; k += 2) {
        var a = sSpr[k], b = sSpr[k + 1], ddx = w.sx[b] - w.sx[a], ddy = w.sy[b] - w.sy[a], d = Math.sqrt(ddx * ddx + ddy * ddy) || 1e-9;
        var f = (d - sRest[k / 2]) / d * 0.5 * 0.25;
        w.sx[a] += ddx * f; w.sy[a] += ddy * f; w.sx[b] -= ddx * f; w.sy[b] -= ddy * f;
      }
      for (k = 0; k < sTri.length; k += 3) { // each triangle keeps its area: a squashed sponge bulges sideways
        var p0 = sTri[k], p1 = sTri[k + 1], p2 = sTri[k + 2], C = triA(w.sx, w.sy, p0, p1, p2) - sTriA[k / 3];
        var X = w.sx, Y = w.sy;
        var g0x = 0.5 * (Y[p1] - Y[p2]), g0y = 0.5 * (X[p2] - X[p1]), g1x = 0.5 * (Y[p2] - Y[p0]), g1y = 0.5 * (X[p0] - X[p2]), g2x = 0.5 * (Y[p0] - Y[p1]), g2y = 0.5 * (X[p1] - X[p0]);
        var den = g0x * g0x + g0y * g0y + g1x * g1x + g1y * g1y + g2x * g2x + g2y * g2y;
        if (den < 1e-12) continue;
        var lam = -C / den * 0.6;
        X[p0] += g0x * lam; Y[p0] += g0y * lam; X[p1] += g1x * lam; Y[p1] += g1y * lam; X[p2] += g2x * lam; Y[p2] += g2y * lam;
      }
      pinSponge(w);
      for (k = 0; k < SN; k++) if (w.sy[k] < 0) w.sy[k] = 0;
      for (k = 0; k < NB; k++) {
        var onTable = w.bx[k] <= TE && w.bz[k] >= -BR && w.bz[k] <= TD + BR;
        if (onTable && w.by[k] < BR && w.by[k] > -BR) w.by[k] = BR;
        if (!onTable && w.by[k] < 0 && w.bx[k] < TE + BR && w.bx[k] > TE - 0.05) w.bx[k] = TE + BR; // slides down past the table's edge
        if (w.by[k] < -FL + BR) w.by[k] = -FL + BR;
        var z0s = w.sz, z1s = w.sz + SZD, inB = w.bz[k] > z0s - BR && w.bz[k] < z1s + BR;
        if (inB && w.by[k] < SPH + 0.2 && outlinePush(w.bx[k], w.by[k], BR, w.sx, w.sy, OL)) {
          if (w.by[k] < BR + 0.004 && OPy > 0) { var ph_ = Math.hypot(OPx, OPy); OPx = OPx < 0 ? -ph_ : ph_; OPy = 0; } // a bead on the table rolls ahead of the sponge; it is not lifted over it
          w.bx[k] += OPx; w.by[k] += OPy;
          w.bz[k] += (Math.sin(k * 12.9898 + w.t * 7.3) * 0.5) * 0.0015; // a pushed bead is nudged a little in depth: some scatter
        }
        for (var m = k + 1; m < NB; m++) {
          var nx = w.bx[m] - w.bx[k], ny = w.by[m] - w.by[k], nz = w.bz[m] - w.bz[k], n2 = nx * nx + ny * ny + nz * nz;
          if (n2 < 4 * BR * BR && n2 > 1e-12) { var nd = Math.sqrt(n2), nf = (2 * BR - nd) / nd * 0.5; w.bx[k] -= nx * nf; w.by[k] -= ny * nf; w.bz[k] -= nz * nf; w.bx[m] += nx * nf; w.by[m] += ny * nf; w.bz[m] += nz * nf; }
        }
        w.bx[k] = Math.min(1.32, w.bx[k]); w.bz[k] = Math.max(0.02, Math.min(TD - 0.02, w.bz[k]));
      }
    }
    // strain limit while the hands hold the cloth: a fast pull outruns the solver, so links stretched beyond 1.5 % are pulled back
    // in a few extra passes
    if (w.props && (w.held[0] >= 0 || w.held[1] >= 0)) { // Simulate only: that is where the strain is shown
      for (it = 0; it < LIMIT_PASSES; it++) {
        var worst = 0;
        for (r = 0; r < ROWS; r++) for (c = 0; c < COLS; c++) {
          i = r * COLS + c;
          if (c < COLS - 1) worst = Math.max(worst, limit(w, i, i + 1, CDX));
          if (r < ROWS - 1) worst = Math.max(worst, limit(w, i, i + COLS, CDZ));
        }
        pinCloth(w); gripCloth(w);
        if (worst < 0.016) break;
      }
    }
  }
  function strains(w) { // the largest cell strain of the cloth and of the sponge
    var r, c, i, e, cm = 0, sm2 = 0;
    for (r = 0; r < ROWS - 1; r++) for (c = 0; c < COLS - 1; c++) {
      i = r * COLS + c; e = clothCellE(w, i); if (e > cm) cm = e;
    }
    for (r = 0; r < SR - 1; r++) for (c = 0; c < SC - 1; c++) { e = spongeCellE(w, r * SC + c); if (e > sm2) sm2 = e; }
    w.cMax = cm; w.sMax = sm2;
  }
  function cEdge(w, i, j, L) { var dx = w.cx[j] - w.cx[i], dy = w.cy[j] - w.cy[i], dz = w.cz[j] - w.cz[i]; return Math.abs(Math.sqrt(dx * dx + dy * dy + dz * dz) / L - 1); }
  function clothCellE(w, i) { return (cEdge(w, i, i + 1, CDX) + cEdge(w, i + COLS, i + COLS + 1, CDX) + cEdge(w, i, i + COLS, CDZ) + cEdge(w, i + 1, i + COLS + 1, CDZ)) / 4; }
  function sEdge(w, a, b) { var L = Math.hypot(srx[b] - srx[a], sry[b] - sry[a]); return Math.abs(Math.hypot(w.sx[b] - w.sx[a], w.sy[b] - w.sy[a]) / L - 1); }
  function spongeCellE(w, k) { return (sEdge(w, k, k + 1) + sEdge(w, k + SC, k + SC + 1) + sEdge(w, k, k + SC) + sEdge(w, k + 1, k + SC + 1) + sEdge(w, k, k + SC + 1) + sEdge(w, k + 1, k + SC)) / 6; }

  /* --- the robot's script --- */
  function sm(e) { e = Math.max(0, Math.min(1, e)); return e * e * (3 - 2 * e); }
  function track(K, tt, o, bx) { // keyframes [t, x, y, z, rel], eased between; rel = 1: x is relative to the robot's position bx
    var q = 0;
    while (q < K.length - 2 && tt > K[q + 1][0]) q++;
    var a = K[q], b = K[q + 1], u = (tt - a[0]) / Math.max(1e-6, b[0] - a[0]), e = b[5] ? glide(u) : sm(u), ax = a[1] + (a[4] ? bx : 0), bxx = b[1] + (b[4] ? bx : 0);
    o[0] = ax + (bxx - ax) * e; o[1] = a[2] + (b[2] - a[2]) * e; o[2] = a[3] + (b[3] - a[3]) * e;
    o[3] = a[4] + (b[4] - a[4]) * e; // 1: the hand is resting (a pose relative to the robot), 0: working
  }
  function glide(u) { // a stroke: speeds up over the first fifth, sweeps at an even speed, slows over the last fifth
    u = Math.max(0, Math.min(1, u)); var A = 0.2, D = 0.2, V = 1 / (1 - A / 2 - D / 2);
    return u < A ? V * u * u / (2 * A) : u < 1 - D ? V * (A / 2 + u - A) : 1 - V * (1 - u) * (1 - u) / (2 * D);
  }
  var CORA = 7 * COLS + 6, CORB = 7 * COLS + 10, GOFF = 6 * CDX; // where the hands take the cloth: on the crate top, the left hand at the fold over the left edge and the right hand a hand's width along; side by side, in view, each on its own side of the body (Train; Simulate pinches at CORA only). GOFF: the left grip is this far in from the cloth's left edge
  function tw(t) { return t <= 2.4 ? t : t <= 4.6 ? 2.4 + (t - 2.4) * 2 : t <= 6.6 ? t + 2.2 : t + 5.6; } // the carry (cloth off the crate) runs at half speed so the cloth can follow; the robot gets a second more to step to the sponge
  // the wipe, in seconds of the run: three strokes, each in its own lane across the table's depth (back, front, middle), every one
  // from left of the beads to the table's right edge, so what is ahead of the sponge is swept off that edge; between strokes the
  // sponge is lifted clear of the beads and brought back to the start of the next lane
  var BW = 0.42, WLZ = [0.4, 0.31, 0.08], WT0 = 15.6, WSTROKE = 1.3, WBACK = 0.95, WXS = 0.27, WSQ = 0.94;
  var WXE = TE - SPW / 2 * WSQ - 0.014; // the sponge's leading face stops just short of the edge; the beads ahead of it go over
  function wStart(n) { return WT0 + 0.3 + n * (WSTROKE + WBACK); } // stroke n: pressed down at wStart - 0.3, sweeps until wStart + WSTROKE
  var WEND = wStart(2) + WSTROKE, SIMLEN = WEND + 3.0, SIMK = null;
  function simKeys() {
    if (SIMK) return SIMK;
    var L = settledCloth(), ga = [L.x[CORA], L.y[CORA] + 0.005, L.z[CORA]];
    var spx = SX0 + SPW / 2, spz = SZ0 + SZD / 2, press = SPH - 0.028;
    function K(tt, p, rel) { return [tw(tt), p[0], p[1], p[2], rel ? 1 : 0]; }
    function up(p, d) { return [p[0], p[1] + d, p[2]]; } // the grasp: approach from above, descend, close, then lift a few centimetres
    var SUP = [ga[0] + 0.06, 0.54, 0.3], LAYB = 0.12;
    function KA(tt, p, rel, gl) { return [tt, p[0], p[1], p[2], rel ? 1 : 0, gl ? 1 : 0]; } // a key in seconds of the run; gl: a sweeping stroke into it
    var PR = SPH - 0.027, UPW = SPH + 0.075, WB = [], n, hz;
    WB.push(KA(WT0, [WXS, UPW, WLZ[0] + SZD / 2]));
    for (n = 0; n < 3; n++) {
      hz = WLZ[n] + SZD / 2;
      WB.push(KA(wStart(n), [WXS, PR, hz]), KA(wStart(n) + WSTROKE, [WXE, PR, hz], 0, 1), KA(wStart(n) + WSTROKE + 0.25, [WXE - 0.04, UPW, hz]));
      if (n < 2) WB.push(KA(wStart(n + 1) - 0.3, [WXS, UPW, WLZ[n + 1] + SZD / 2]));
    }
    var SPD = [0.56, SPH + 0.004, SZ0 + SZD / 2]; // where the sponge is put down when the table is clear
    WB.push(KA(WEND + 0.85, SPD), KA(WEND + 1.15, SPD), KA(WEND + 1.4, up(SPD, 0.1)), KA(WEND + 2.1, HRB, 1), KA(SIMLEN, HRB, 1));
    var BRC = [BW - 0.36, 0.024, 0.66]; // the free hand braced on the table, behind and to the left of the sponge's path // the support hand's finger tip: under the middle of the lifted cloth; just above the table when the cloth is laid, so it can slide out
    
    SIMK = {
      // the cloth by one corner and one open hand: the right hand (A, on the viewer's left) pinches the cloth where it folds over the
      // crate's left edge and lifts; about half way up the left hand (B) comes in from behind, flat and palm up, under the middle of
      // the lifted cloth and raises it off the crate; both carry it left (the robot side-steps with it) and lay it on the table, the
      // pinch opens, and the left hand slides out from under the cloth back toward the robot before it goes on to the sponge
      base: [[0, BASE0, 0, 0], [tw(3.7), BASE0, 0, 0], [tw(4.6), BASEP, 0, 0], [tw(6.0), BASEP, 0, 0], [tw(6.0) + 4.6, BASE1, 0, 0], [tw(8.9), BASE1, 0, 0], [WT0 - 0.1, BW, 0, 0], [SIMLEN, BW, 0, 0]],
      A: [K(0, HRA, 1), K(0.9, HRA, 1), K(1.6, up(ga, 0.08)), K(2.0, ga), K(2.3, ga), K(2.6, up(ga, 0.1)), K(3.0, [ga[0] - 0.1, 0.52, ga[2] - 0.02]), K(3.45, [ga[0] - 0.12, 0.54, ga[2] - 0.02]), K(3.9, [ga[0] - 0.16, 0.7, ga[2] - 0.03]),
        K(4.85, [PLX + GOFF, 0.62, ga[2] - 0.03]), K(5.45, [PLX + GOFF, 0.03, ga[2]]), K(5.75, [PLX + GOFF, 0.03, ga[2]]), K(5.95, [PLX + GOFF, 0.1, ga[2]]), K(6.6, HRA, 1), K(7.6, HRA, 1), K(8.9, HRA, 1), KA(WT0 - 0.4, up(BRC, 0.08)), KA(WT0, BRC), KA(WEND + 0.3, BRC), KA(WEND + 0.7, up(BRC, 0.08)), KA(WEND + 1.6, HRA, 1), KA(SIMLEN, HRA, 1)],
      B: [K(0, HRB, 1), K(2.4, HRB, 1), K(2.6, [ga[0] + 0.12, 0.2, 0.8]), K(3.0, [SUP[0] + 0.01, 0.335, 0.8]), K(3.45, [SUP[0], 0.335, SUP[2]]), K(3.9, SUP),
        K(4.85, [PLX + GOFF + SUP[0] - ga[0] + 0.16, 0.54, SUP[2]]), K(5.45, [PLX + GOFF + 0.24, LAYB, SUP[2]]), K(5.8, [PLX + GOFF + 0.24, LAYB, SUP[2]]), K(6.2, [PLX + GOFF + 0.25, LAYB + 0.02, 0.82]), K(6.6, HRB, 1), K(7.0, HRB, 1),
        K(7.6, [spx, 0.3, spz]), K(8.0, [spx, SPH, spz]), K(8.4, [spx, SPH, spz]), K(8.9, [spx, SPH + 0.09, spz])].concat(WB)
    };
    return SIMK;
  }
  // which part of the story is running, for the caption on the canvas
  function simPhase(tt) { return tt < 1 ? -1 : tt < tw(6.6) ? 0 : tt < WT0 ? 1 : tt < WEND + 0.25 ? 2 : 3; }
  function scriptSim(w) {
    var K = simKeys(), tt = w.t;
    track(K.base, tt, w.bt); w.base = w.bt[0]; var bx = window.KLG1 ? KLG1.px('sim', w.base) : w.base; track(K.A, tt, w.gA, bx); track(K.B, tt, w.gB, bx); // resting hands stay with where the robot actually is
    // cloth grasp: fingers close at 2.1 (the hand is down on the corner), the corner is taken up over 2.15-2.3; on placing the fingers open at 5.55 and let go over 5.55-5.7
    var cl = tt >= tw(2.1) && tt < tw(5.55), hold = tt >= tw(2.15) && tt < tw(5.7);
    var pw = hold ? Math.min(sm((tt - tw(2.15)) / (tw(2.3) - tw(2.15))), 1 - sm((tt - tw(5.55)) / (tw(5.7) - tw(5.55)))) : 0;
    w.held[0] = hold ? CORA : -1; w.patch = true; w.held[1] = -1; w.pwA = pw; // one pinch: the other hand only supports
    w.upB = sm((tt - tw(2.4)) / (tw(2.9) - tw(2.4))) * (1 - sm((tt - tw(6.2)) / (tw(6.6) - tw(6.2)))); // left hand turned flat, palm up
    w.sup = tt >= tw(3.45) && tt < tw(5.6) ? 1 : 0; // cloth resting on it moves with it, until the cloth is down
    var dn = Math.max(sm((tt - tw(1.2)) / (tw(1.6) - tw(1.2))) * (1 - sm((tt - tw(2.5)) / (tw(3.0) - tw(2.5)))), sm((tt - tw(5.1)) / (tw(5.4) - tw(5.1))) * (1 - sm((tt - tw(5.95)) / (tw(6.3) - tw(5.95)))));
    var brace = sm((tt - (WT0 - 0.6)) / 0.5) * (1 - sm((tt - (WEND + 0.3)) / 0.5)); // the free hand: turned down onto the table, closed, bracing
    w.downA = Math.max(dn, brace);
    // the sponge hand: turned down over the sponge to take it, and kept turned down onto it, the wrist trailing the stroke
    w.downB = tt < tw(7.2) ? 0 : tt < tw(8.6) ? 1 : (1 - 0.35 * sm((tt - tw(8.6)) / 0.6)) * (1 - sm((tt - (WEND + 1.4)) / 0.5));
    var sp = tt >= tw(8.1) && tt < WEND + 1.0;
    w.closedA = cl || brace > 0.5; w.closedB = sp;
    w.spHeld = sp;
    if (sp) w.sz = w.gB[2] - SZD / 2; // the sponge goes where the hand takes it, across the depth too
    w.sq = tt < tw(8.1) ? 1 : tt < tw(8.1) + 0.3 ? 1 - (1 - WSQ) * sm((tt - tw(8.1)) / 0.3) : sp ? WSQ : 1;
    // the torso leans in a little over the table while wiping, a little more as each stroke reaches for the edge
    var lw = sm((tt - (WT0 - 0.8)) / 0.8) * (1 - sm((tt - (WEND + 0.4)) / 1.0)), ls = 0;
    for (var n = 0; n < 3; n++) { var u = (tt - wStart(n)) / WSTROKE; if (u > 0 && u < 1.4) ls = Math.max(ls, u < 1 ? glide(u) : 1 - sm((u - 1) / 0.4)); }
    w.lean = lw * (0.08 + 0.07 * ls + 0.16 * sm((0.42 - w.gB[2]) / 0.2)); // and further for the lane at the front of the table
  }
  function stepSim(w) {
    robotContact(w, 'sim'); // finger tips and arm capsules from the pose drawn last frame
    for (var s = 0; s < 2; s++) {
      w.t += HSTEP;
      if (w.t > SIMLEN) resetWorld(w);
      scriptSim(w);
      carryCloth(w, 0.5);
      physics(w, HSTEP, 0.97);
    }
    w.gp0 = w.grip ? w.grip[1][1].slice() : null;
    strains(w);
    var off = 0; for (var k = 0; k < NB; k++) if (w.by[k] < -0.05) off++;
    w.off = off;
  }

  /* --- train: six copies of the same scene. The two arms take the cloth's two left corners, lift it off the crate
     and lay it on the table beside it. The carry distance is randomized per episode and its spread narrows as
     episodes go on, as a picture of a policy improving; whether the cloth ended up clear of the crate is read from
     the simulated cloth, not scripted. --- */
  var EP = 7, NENV = 6, envs = [];
  for (var ek = 0; ek < NENV; ek++) { var ew = makeWorld(); ew.props = false; envs.push(ew); }
  function hash1(n) { var h = Math.sin(n * 127.1 + 311.7) * 43758.5453; return h - Math.floor(h); }
  function envReset(w, k) {
    resetWorld(w); w.k = k;
    w.ep++; w.judged = false; w.res = ''; // the result belongs to the episode that produced it
    var r2 = hash1(k * 17 + w.ep * 3 + 5), r3 = hash1(k * 11 + w.ep * 13 + 9);
    var spread = Math.max(0.1, 0.9 / (1 + w.ep * 0.35));
    w.placeX = Math.max(-1.47, PLX + (r3 - 0.45) * spread); w.lift = 0.3 + 0.08 * r2; // a low carry: the cloth slides off the crate top rather than being hoisted above it
  }
  function envScript(w) {
    var s = w.t / EP, L = settledCloth(), i;
    var bx = window.KLG1 ? KLG1.px('env' + w.k, w.base) : w.base; // resting hands go with where the robot actually stands
    var cor = [CORA, CORB], home = [[bx + HRA[0], HRA[1], HRA[2]], [bx + HRB[0], HRB[1], HRB[2]]], g = [w.gA, w.gB], dB = L.x[CORB] - L.x[CORA];
    for (i = 0; i < 2; i++) { // grasp: over the corner with the fingers open, down onto it, close, take it up, lift a few cm; the reverse when laying it down
      var c = cor[i], p = [L.x[c], L.y[c] + 0.005, L.z[c]], o = g[i], hm = home[i], dx = i ? dB : 0;
      var above = [p[0], p[1] + 0.07, p[2]], up = [p[0], p[1] + 0.05, p[2]];
      var lifted = [-0.8 + dx, w.lift, p[2]], over = [w.placeX + GOFF + dx, w.lift, p[2]], down = [w.placeX + GOFF + dx, 0.03, p[2]], clear = [w.placeX + GOFF + dx, 0.1, p[2]];
      if (s < 0.14) lerpP(hm, above, sm(s / 0.14), o);
      else if (s < 0.19) lerpP(above, p, sm((s - 0.14) / 0.05), o);
      else if (s < 0.23) lerpP(p, p, 0, o);
      else if (s < 0.27) lerpP(p, up, sm((s - 0.23) / 0.04), o);
      else if (s < 0.44) lerpP(up, lifted, sm((s - 0.27) / 0.17), o);
      else if (s < 0.62) lerpP(lifted, over, sm((s - 0.44) / 0.18), o);
      else if (s < 0.77) lerpP(over, down, sm((s - 0.62) / 0.15), o);
      else if (s < 0.8) lerpP(down, down, 0, o);
      else if (s < 0.84) lerpP(down, clear, sm((s - 0.8) / 0.04), o);
      else lerpP(clear, hm, sm((s - 0.84) / 0.14), o);
    }
    if (s < 0.19 || s >= 0.8) { w.gA[0] = Math.min(w.gA[0], bx + 0.06); w.gB[0] = Math.max(w.gB[0], bx - 0.06); } // a free hand stays on its own side of the body while the robot is still stepping into place
    w.restA = w.restB = s < 0.14 ? 1 - sm(s / 0.14) : s >= 0.84 ? sm((s - 0.84) / 0.14) : 0; // hands at rest on the table edge
    var cl = s >= 0.2 && s < 0.775, held = s >= 0.205 && s < 0.8;
    w.held[0] = held ? CORA : -1; w.held[1] = held ? CORB : -1; w.closedA = w.closedB = cl;
    w.pwA = w.pwB = held ? Math.min(sm((s - 0.205) / 0.035), 1 - sm((s - 0.775) / 0.025)) : 0; // the corner is taken up only once the fingers have closed, and let go as they open
    w.down = Math.max(sm((s - 0.06) / 0.08) * (1 - sm((s - 0.27) / 0.06)), sm((s - 0.6) / 0.06) * (1 - sm((s - 0.84) / 0.06))); // gripper turned down at the cloth
    var dest = s >= 0.82 || s < 0.27 ? BASE0 : w.placeX + GOFF + 0.07; // once the cloth is up the robot heads for where it will be laid (it walks with its hands, not after them), then back
    w.base = Math.max(BASEP - 0.12, Math.min(BASE0, dest));
  }
  function lerpP(a, b, e, o) { o[0] = a[0] + (b[0] - a[0]) * e; o[1] = a[1] + (b[1] - a[1]) * e; o[2] = a[2] + (b[2] - a[2]) * e; }
  function envStep(w, k) {
    // first step: each copy is run ahead to its own point in the episode, so the six differ from the start
    if (!w.ep) { envReset(w, k); w.warm = true; for (var q = 0, n = Math.round(k / NENV * EP * 60); q < n; q++) envStep(w, k); w.warm = false; }
    if (w.warm) w.tA = w.tB = w.caps = null; else robotContact(w, 'env' + k);
    for (var s = 0; s < 2; s++) {
      w.t += HSTEP;
      if (w.t >= EP) { envReset(w, k); }
      envScript(w);
      physics(w, HSTEP, 0.97);
    }
    if (w.t / EP > 0.8 && !w.judged) { // judged once the cloth is down, so the result shows while the arms go home
      var maxX = -9; for (var i = 0; i < N; i++) if (w.cx[i] > maxX) maxX = w.cx[i];
      w.res = maxX < CX0 - 0.005 ? 'placed' : 'missed'; w.judged = true;
    }
  }

  /* --- the camera: one oblique view, fitted to a rectangle. The same framing in Real, Reconstruct and Simulate --- */
  var VB = { x0: -1.56, x1: 1.5, y0: -0.43, y1: 1.2 }; // projected extent of the scene, in world units
  var PXv = 0, PYv = 0;
  var VBN = { x0: VB.x0, x1: VB.x1, y0: -1.08, y1: VB.y1 }; // phones: framed down to the floor, so the robot's legs end above the text under the scene, and up to the same top as wide screens so its head is never cut
  function vb() { return W < 520 && !VB.train ? VBN : VB; }
  function fitView(R) {
    var B = vb(), S = Math.min(R.w / (B.x1 - B.x0), R.h / (B.y1 - B.y0));
    return { S: S, ox: R.x + (R.w - (B.x1 - B.x0) * S) / 2 - B.x0 * S, oy: R.y + (R.h - (B.y1 - B.y0) * S) / 2 + B.y1 * S };
  }
  function P(v, x, y, z) { PXv = v.ox + (x + z * KX) * v.S; PYv = v.oy - (y + z * KY) * v.S; }
  function statsTop() { return H - (W < 520 ? 60 : 66) - (railedNow() ? 30 : 0) - (W < 520 ? 14 : 16) - 12; }
  function legendH() { return W < 520 ? 48 : 0; } // phones: a strip above the scene for the step line and the heat scales, so nothing in the scene runs into them
  function sceneRect() {
    var top = Math.max(hudAbove() ? 10 : 50, hudBottom() + 8) + legendH();
    return { x: 12, y: top, w: W - 24, h: Math.max(60, statsTop() - 8 - top) };
  }
  // the robot's forearms and grippers are drawn after the scene; anything of them behind the crate is hidden by its front and right faces
  // (the robot always stands behind the crate; a hand working on the crate top projects above these faces, so it stays in view)
  function frontPassBehindCrate(views) {
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H);
    views.forEach(function (v) {
      var C = [[CX0, 0, CZ0], [CX1, 0, CZ0], [CX1, 0, CZ1], [CX1, CH, CZ1], [CX1, CH, CZ0], [CX0, CH, CZ0]];
      C.forEach(function (c, i) { P(v, c[0], c[1], c[2]); if (i) ctx.lineTo(PXv, PYv); else ctx.moveTo(PXv, PYv); }); ctx.closePath();
    });
    ctx.clip('evenodd');
    KLG1.draw(ctx, W, H, dpr, 'front');
    ctx.restore();
  }
  // the support hand is drawn with the forearms, after the objects; where the cloth lies over it (nearer the viewer than the hand
  // along the line of sight), those cloth cells are drawn again over it, inside a band around the forearm and hand
  var OVL = [];
  function clothOverHand(w, v, a) {
    var G = w.grip && w.grip[1]; if (!G) return;
    var e = G[2], b = G[1], R = 0.07 * v.S, r, c, i, q;
    P(v, e[0], e[1], e[2]); var ex = PXv, ey = PYv; P(v, b[0], b[1], b[2]); var bx = PXv, by = PYv;
    var dx = bx - ex, dy = by - ey, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, nx = -uy * R, ny = ux * R;
    OVL.length = 0;
    for (r = 0; r < ROWS - 1; r++) for (c = 0; c < COLS - 1; c++) {
      i = r * COLS + c;
      var sx = (DRAW.qx[i] + DRAW.qx[i + COLS + 1]) / 2, sy = (DRAW.qy[i] + DRAW.qy[i + COLS + 1]) / 2, u = ((sx - ex) * ux + (sy - ey) * uy) / L;
      if (u < -0.3 || u > 1.3) continue;
      var uc = Math.max(0, Math.min(1, u)), k = depthKey((w.cx[i] + w.cx[i + COLS + 1]) / 2, (w.cy[i] + w.cy[i + COLS + 1]) / 2, (w.cz[i] + w.cz[i + COLS + 1]) / 2);
      if (k < depthKey(e[0] + (b[0] - e[0]) * uc, e[1] + (b[1] - e[1]) * uc, e[2] + (b[2] - e[2]) * uc) - 0.004) OVL.push({ k: k, t: 2, i: i, j: 0 });
    }
    if (!OVL.length) return;
    OVL.sort(function (p, s) { return s.k - p.k; });
    ctx.save(); ctx.beginPath();
    ctx.moveTo(ex - ux * R + nx, ey - uy * R + ny); ctx.lineTo(bx + ux * R + nx, by + uy * R + ny); ctx.lineTo(bx + ux * R - nx, by + uy * R - ny); ctx.lineTo(ex - ux * R - nx, ey - uy * R - ny);
    ctx.closePath(); ctx.clip();
    for (q = 0; q < OVL.length; q++) drawItem(w, v, 'sim', a, OVL[q], 3);
    ctx.restore();
  }
  function depthKey(x, y, z) { return z - KX * x - KY * y; } // larger is farther from the viewer
  var V = { S: 1, ox: 0, oy: 0 };

  /* --- the heat scale: the only colour on the canvas, on the cloth and the sponge in Simulate --- */
  var heatCache = {};
  function heat(v, al) { // the site's shared heat scale (js/plasma.js)
    var c = window.KLHeat ? window.KLHeat.rgb(v) : [128, 128, 128];
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + al + ')';
  }
  function heatQ(v, al) { // heat() quantised to 128 levels, cached per alpha
    var q = Math.round(Math.max(0, Math.min(1, v)) * 127), key = q + '|' + al.toFixed(2);
    return heatCache[key] || (heatCache[key] = heat(q / 127, +al.toFixed(2)));
  }

  /* --- drawing the world. mode: 'real' (greyscale video still), 'sim' (strain colour), 'train' (monochrome) --- */
  var items = [];
  var LX = -0.45, LY = 0.8, LZ = -0.4; (function () { var l = Math.hypot(LX, LY, LZ); LX /= l; LY /= l; LZ /= l; })();
  function quad(pts, fill, stroke, lw) {
    ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (var q = 2; q < pts.length; q += 2) ctx.lineTo(pts[q], pts[q + 1]); ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 0.6; ctx.stroke(); }
  }
  function pq(v, x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3) {
    P(v, x0, y0, z0); var a = PXv, b = PYv; P(v, x1, y1, z1); var c = PXv, d = PYv; P(v, x2, y2, z2); var e = PXv, f = PYv; P(v, x3, y3, z3);
    return [a, b, c, d, e, f, PXv, PYv];
  }
  function drawFloor(v, mode, a) { // behind the robot, so the model is composited over it
    var real = mode === 'real';
    P(v, 0, -FL, 1.6); var fy = PYv;
    ctx.fillStyle = real ? grey(0.07) : white(0.035 * a); ctx.fillRect(0, fy, W, H - fy);
    ctx.strokeStyle = white((real ? 0.15 : 0.25) * a); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, fy); ctx.lineTo(W, fy); ctx.stroke();
  }
  function drawTable(v, mode, a, floorDone) {
    var real = mode === 'real', R = sceneRect();
    // floor and the table: top, front edge, right end, two front legs (opaque, so the robot behind it is hidden)
    if (!floorDone) drawFloor(v, mode, a);
    var tq = Math.round(11 + 15 * a), topFill = 'rgb(' + tq + ',' + tq + ',' + tq + ')';
    var lw = 0.035;
    [[TL + 0.05, 0.04], [TE - 0.05, 0.04], [TE - 0.05, TD - 0.06]].forEach(function (L) {
      quad(pq(v, L[0] - lw / 2, -TT, L[1], L[0] + lw / 2, -TT, L[1], L[0] + lw / 2, -FL, L[1], L[0] - lw / 2, -FL, L[1]), real ? grey(0.2) : '#0b0b0b', white(0.45 * a), 1);
    });
    quad(pq(v, TL, 0, 0, TE, 0, 0, TE, 0, TD, TL, 0, TD), real ? grey(0.38) : topFill, white((real ? 0.2 : 0.5) * a), 1.2);
    quad(pq(v, TL, 0, 0, TE, 0, 0, TE, -TT, 0, TL, -TT, 0), real ? grey(0.22) : '#151515', white((real ? 0.15 : 0.45) * a), 1);
    quad(pq(v, TE, 0, 0, TE, 0, TD, TE, -TT, TD, TE, -TT, 0), real ? grey(0.16) : '#121212', white((real ? 0.15 : 0.45) * a), 1);
    if (real) { // wood grain along the top
      ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = 1; ctx.beginPath();
      for (var gz = 0.04; gz < TD; gz += 0.055) { P(v, TL, 0, gz + 0.01 * Math.sin(gz * 40)); ctx.moveTo(PXv, PYv); P(v, TE, 0, gz); ctx.lineTo(PXv, PYv); }
      ctx.stroke();
    }
  }
  function addItem(key, type, i, j) { items.push({ k: key, t: type, i: i, j: j }); }
  function drawWorld(w, v, mode, a) {
    var r, c, i, k, q, sub = mode === 'train' ? 1 : 3;
    items.length = 0;
    // crate: front, top and right faces, cut into tiles so they sort with the cloth around them
    // painter's order: cloth left of the crate and below its top (behind its front face), then the crate, then
    // everything else sorted by depth along the line of sight
    var back = DRAW.back; back.length = 0;
    for (r = 0; r < ROWS - 1; r++) for (c = 0; c < COLS - 1; c++) {
      i = r * COLS + c;
      var mx = (w.cx[i] + w.cx[i + COLS + 1]) / 2, my = (w.cy[i] + w.cy[i + COLS + 1]) / 2, mz = (w.cz[i] + w.cz[i + COLS + 1]) / 2;
      var it0 = { k: depthKey(mx, my, mz), t: 2, i: i, j: 0 };
      if (mx < CX0 + 0.002 && my < CH + TH * 0.5 && mz > CZ0 - 0.02) back.push(it0); else items.push(it0);
    }
    for (q = 0; q < 16; q++) back.push({ k: -1e9, t: 1, i: q, j: 2 }); // crate: right face, top, front
    for (q = 0; q < 16; q++) back.push({ k: -1e9, t: 1, i: q, j: 1 });
    for (q = 0; q < 16; q++) back.push({ k: -1e9, t: 1, i: q, j: 0 });
    var Z0 = w.sz, zs = [Z0, Z0 + SZD / 3, Z0 + 2 * SZD / 3, Z0 + SZD];
    for (r = 0; r < SR - 1; r++) for (c = 0; c < SC - 1; c++) { k = r * SC + c; addItem(depthKey((w.sx[k] + w.sx[k + SC + 1]) / 2, (w.sy[k] + w.sy[k + SC + 1]) / 2, Z0), 3, k, 0); }
    for (c = 0; c < SC - 1; c++) for (q = 0; q < 3; q++) { k = TOP + c; addItem(depthKey((w.sx[k] + w.sx[k + 1]) / 2, (w.sy[k] + w.sy[k + 1]) / 2, (zs[q] + zs[q + 1]) / 2), 4, k, q); }
    for (r = 0; r < SR - 1; r++) for (q = 0; q < 3; q++) { k = r * SC + SC - 1; addItem(depthKey((w.sx[k] + w.sx[k + SC]) / 2, (w.sy[k] + w.sy[k + SC]) / 2, (zs[q] + zs[q + 1]) / 2), 5, k, q); }
    for (k = 0; k < NB; k++) addItem(depthKey(w.bx[k], w.by[k], w.bz[k]), 6, k, 0);
    items.sort(function (p, s) { return s.k - p.k; });
    back.sort(function (p, s) { return p.t === 1 || s.t === 1 ? (p.t === 1) - (s.t === 1) : s.k - p.k; });
    // per-cell strain, for the colour (sim) or the shading (real)
    var nodeE = DRAW.nodeE, nodeK = DRAW.nodeK;
    if (mode === 'sim') {
      for (i = 0; i < N; i++) { nodeE[i] = 0; nodeK[i] = 0; }
      for (r = 0; r < ROWS - 1; r++) for (c = 0; c < COLS - 1; c++) {
        i = r * COLS + c; var e = clothCellE(w, i) / CMAX;
        nodeE[i] += e; nodeK[i]++; nodeE[i + 1] += e; nodeK[i + 1]++; nodeE[i + COLS] += e; nodeK[i + COLS]++; nodeE[i + COLS + 1] += e; nodeK[i + COLS + 1]++;
      }
      for (i = 0; i < N; i++) nodeE[i] = nodeK[i] ? nodeE[i] / nodeK[i] : 0;
    }
    for (i = 0; i < N; i++) { P(v, w.cx[i], w.cy[i], w.cz[i]); DRAW.qx[i] = PXv; DRAW.qy[i] = PYv; }
    for (q = 0; q < back.length; q++) drawItem(w, v, mode, a, back[q], sub);
    for (q = 0; q < items.length; q++) drawItem(w, v, mode, a, items[q], sub);
    if (mode === 'train') { // the cloth's first and last rows as light lines, so a cloth lying flat still shows
      ctx.strokeStyle = white(0.9 * a); ctx.lineWidth = 1.5; ctx.beginPath();
      [0, N - COLS].forEach(function (r0) { ctx.moveTo(DRAW.qx[r0], DRAW.qy[r0]); for (var c2 = 1; c2 < COLS; c2++) ctx.lineTo(DRAW.qx[r0 + c2], DRAW.qy[r0 + c2]); });
      ctx.stroke();
    }
  }
  var DRAW = { back: [], nodeE: new Float32Array(N), nodeK: new Uint8Array(N), qx: new Float32Array(N), qy: new Float32Array(N) };
  function bilP(i, i1, i2, i3, u, v2) {
    var X = DRAW.qx, Y = DRAW.qy;
    PXv = (X[i] * (1 - u) + X[i1] * u) * (1 - v2) + (X[i2] * (1 - u) + X[i3] * u) * v2;
    PYv = (Y[i] * (1 - u) + Y[i1] * u) * (1 - v2) + (Y[i2] * (1 - u) + Y[i3] * u) * v2;
  }
  function drawItem(w, v, mode, a, it, sub) {
    var real = mode === 'real', sim = mode === 'sim', i = it.i, k, q;
    if (it.t === 1) { // crate tile
      var u0 = (i % 4) / 4, u1 = u0 + 0.25, v0 = (i / 4 | 0) / 4, v1 = v0 + 0.25, pts, sh;
      if (it.j === 0) { pts = pq(v, CX0 + u0 * (CX1 - CX0), v0 * CH, CZ0, CX0 + u1 * (CX1 - CX0), v0 * CH, CZ0, CX0 + u1 * (CX1 - CX0), v1 * CH, CZ0, CX0 + u0 * (CX1 - CX0), v1 * CH, CZ0); sh = 0.3; }
      else if (it.j === 1) { pts = pq(v, CX0 + u0 * (CX1 - CX0), CH, CZ0 + v0 * (CZ1 - CZ0), CX0 + u1 * (CX1 - CX0), CH, CZ0 + v0 * (CZ1 - CZ0), CX0 + u1 * (CX1 - CX0), CH, CZ0 + v1 * (CZ1 - CZ0), CX0 + u0 * (CX1 - CX0), CH, CZ0 + v1 * (CZ1 - CZ0)); sh = 0.42; }
      else { pts = pq(v, CX1, v0 * CH, CZ0 + u0 * (CZ1 - CZ0), CX1, v0 * CH, CZ0 + u1 * (CZ1 - CZ0), CX1, v1 * CH, CZ0 + u1 * (CZ1 - CZ0), CX1, v1 * CH, CZ0 + u0 * (CZ1 - CZ0)); sh = 0.2; }
      quad(pts, real ? grey(sh * 0.62) : (it.j === 1 ? '#161616' : it.j === 2 ? '#0f0f0f' : '#121212'), real ? 'rgba(0,0,0,0.25)' : null);
      if (!real) { // the crate's outline only (rigid, uncoloured)
        ctx.strokeStyle = white(0.45 * a); ctx.lineWidth = 1; ctx.beginPath();
        var e0 = it.j === 0 ? [v0 === 0, u1 === 1, v1 === 1, u0 === 0] : it.j === 1 ? [v0 === 0, u1 === 1, v1 === 1, u0 === 0] : [v0 === 0, u1 === 1, v1 === 1, u0 === 0];
        for (q = 0; q < 4; q++) if (e0[q]) { ctx.moveTo(pts[q * 2], pts[q * 2 + 1]); ctx.lineTo(pts[(q * 2 + 2) % 8], pts[(q * 2 + 3) % 8]); }
        ctx.stroke();
      }
      return;
    }
    if (it.t === 2) { // cloth cell
      var i1 = i + 1, i2 = i + COLS, i3 = i + COLS + 1, X = DRAW.qx, Y = DRAW.qy;
      if (sim) {
        var E = DRAW.nodeE;
        ctx.lineWidth = 0.7; ctx.lineJoin = 'round';
        for (var sv = 0; sv < sub; sv++) for (var su = 0; su < sub; su++) {
          var a0 = su / sub, a1 = (su + 1) / sub, b0 = sv / sub, b1 = (sv + 1) / sub, uc = (su + 0.5) / sub, vc = (sv + 0.5) / sub;
          var col = heatQ((E[i] * (1 - uc) + E[i1] * uc) * (1 - vc) + (E[i2] * (1 - uc) + E[i3] * uc) * vc, 0.97 * a);
          ctx.fillStyle = col; ctx.strokeStyle = col; ctx.beginPath();
          bilP(i, i1, i2, i3, a0, b0); ctx.moveTo(PXv, PYv); bilP(i, i1, i2, i3, a1, b0); ctx.lineTo(PXv, PYv);
          bilP(i, i1, i2, i3, a1, b1); ctx.lineTo(PXv, PYv); bilP(i, i1, i2, i3, a0, b1); ctx.lineTo(PXv, PYv);
          ctx.closePath(); ctx.fill(); ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(0,0,0,0.2)'; ctx.lineWidth = 0.5;
        ctx.beginPath(); ctx.moveTo(X[i2], Y[i2]); ctx.lineTo(X[i], Y[i]); ctx.lineTo(X[i1], Y[i1]); ctx.stroke();
        return;
      }
      var fill;
      if (real) { // lit like a photo: brightness from the cell's facing
        var ax = w.cx[i3] - w.cx[i], ay = w.cy[i3] - w.cy[i], az = w.cz[i3] - w.cz[i], bx = w.cx[i2] - w.cx[i1], by = w.cy[i2] - w.cy[i1], bz = w.cz[i2] - w.cz[i1];
        var nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        var cr0 = (i / COLS) | 0, cc0 = i % COLS, fold = 0.07 * Math.sin(cr0 * 1.9 + cc0 * 0.35) + 0.04 * Math.sin(cc0 * 2.6 - cr0 * 0.8); // soft folds
        fill = grey(0.5 + 0.42 * Math.abs((nx * LX + ny * LY + nz * LZ) / nl) + fold); // a light cloth over the darker crate
      } else fill = white(0.78 * a);
      quad([X[i], Y[i], X[i1], Y[i1], X[i3], Y[i3], X[i2], Y[i2]], fill, real ? fill : 'rgba(0,0,0,0.4)', real ? 0.6 : 0.5);
      if (real) { // its hem, a darker line along the cloth's four edges
        var cr = (i / COLS) | 0, cc = i % COLS;
        ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.lineWidth = 2; ctx.beginPath();
        if (cr === 0) { ctx.moveTo(X[i], Y[i]); ctx.lineTo(X[i1], Y[i1]); }
        if (cr === ROWS - 2) { ctx.moveTo(X[i2], Y[i2]); ctx.lineTo(X[i3], Y[i3]); }
        if (cc === 0) { ctx.moveTo(X[i], Y[i]); ctx.lineTo(X[i2], Y[i2]); }
        if (cc === COLS - 2) { ctx.moveTo(X[i1], Y[i1]); ctx.lineTo(X[i3], Y[i3]); }
        ctx.stroke();
      }
      return;
    }
    if (it.t === 3 || it.t === 4 || it.t === 5) { // sponge: front cell, top strip, right strip
      var sx = w.sx, sy = w.sy, Z0 = w.sz, zs = [Z0, Z0 + SZD / 3, Z0 + 2 * SZD / 3, Z0 + SZD], cell = i, shade, pts2;
      if (it.t === 3) { pts2 = pq(v, sx[i], sy[i], Z0, sx[i + 1], sy[i + 1], Z0, sx[i + SC + 1], sy[i + SC + 1], Z0, sx[i + SC], sy[i + SC], Z0); shade = 0.62; }
      else if (it.t === 4) { q = it.j; pts2 = pq(v, sx[i], sy[i], zs[q], sx[i + 1], sy[i + 1], zs[q], sx[i + 1], sy[i + 1], zs[q + 1], sx[i], sy[i], zs[q + 1]); shade = 0.78; cell = i - SC; }
      else { q = it.j; pts2 = pq(v, sx[i], sy[i], zs[q], sx[i + SC], sy[i + SC], zs[q], sx[i + SC], sy[i + SC], zs[q + 1], sx[i], sy[i], zs[q + 1]); shade = 0.45; cell = i - 1; }
      var f2 = sim ? heatQ(spongeCellE(w, cell) / SMAXS, a) : real ? grey(shade * 0.85) : grey(shade * 0.8 * a);
      quad(pts2, f2, sim ? 'rgba(0,0,0,' + (it.t === 3 ? 0.3 : 0.45) + ')' : 'rgba(0,0,0,0.3)', 0.6);
      if (sim && it.t !== 3) { quad(pts2, 'rgba(0,0,0,' + (it.t === 4 ? 0.12 : 0.3) + ')'); }
      if (real && it.t === 3) { // pores
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        for (q = 0; q < 2; q++) { var pu = (Math.sin(i * 7.1 + q * 3.3) + 1) / 2, pv = (Math.sin(i * 3.7 + q * 5.9) + 1) / 2; P(v, sx[i] + (sx[i + 1] - sx[i]) * pu, sy[i] + (sy[i + SC] - sy[i]) * pv, Z0); ctx.fillRect(PXv - 1, PYv - 1, 2, 2); }
      }
      return;
    }
    if (it.t === 6) { // bead
      var rr = Math.max(1.6, BR * v.S); P(v, w.bx[i], w.by[i], w.bz[i]); var x = PXv, y = PYv;
      var fl = w.bx[i] <= TE ? 0 : -FL; P(v, w.bx[i], fl, w.bz[i]);
      ctx.fillStyle = 'rgba(0,0,0,' + (0.45 * a) + ')'; ctx.beginPath(); ctx.ellipse(x + rr * 0.3, PYv + 0.5, rr * 1.1, rr * 0.35, 0, 0, 6.283); ctx.fill();
      ctx.fillStyle = real ? grey(0.88) : white(0.92 * a); ctx.beginPath(); ctx.arc(x, y, rr, 0, 6.283); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1; ctx.stroke();
      if (real && rr > 2.5) { ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.arc(x - rr * 0.35, y - rr * 0.35, rr * 0.3, 0, 6.283); ctx.fill(); }
    }
  }

  /* --- the robot: a two-arm humanoid drawn as a technical line drawing. Every part is a solid shape with one outline
     weight, links have thickness, joints are circles, and the faces turned away from the light are hatched. --- */
  function lwOf(v) { return Math.max(1, Math.min(1.8, v.S * 0.0042)); }
  function hatch(pts, v, gap) { // diagonal hatching clipped to a polygon
    ctx.save(); ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (var q = 2; q < pts.length; q += 2) ctx.lineTo(pts[q], pts[q + 1]); ctx.closePath(); ctx.clip();
    var x0 = Math.min(pts[0], pts[2], pts[4], pts[6]), x1 = Math.max(pts[0], pts[2], pts[4], pts[6]), y0 = Math.min(pts[1], pts[3], pts[5], pts[7]), y1 = Math.max(pts[1], pts[3], pts[5], pts[7]);
    ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 0.7; ctx.beginPath();
    for (var x = x0 - (y1 - y0); x < x1; x += gap) { ctx.moveTo(x, y1); ctx.lineTo(x + (y1 - y0), y0); }
    ctx.stroke(); ctx.restore();
  }
  function box3(v, x0, x1, y0, y1, z0, z1, a, hatchSide) { // a solid box: front, top and right faces
    var lw = lwOf(v), F = pq(v, x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0), T = pq(v, x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1), R = pq(v, x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0);
    quad(R, '#0d0d0d', white(0.9 * a), lw); if (hatchSide) hatch(R, v, Math.max(3, v.S * 0.012));
    quad(T, '#1c1c1c', white(0.9 * a), lw);
    quad(F, '#141414', white(0.9 * a), lw);
  }
  function joint(v, x, y, z, r, a) {
    P(v, x, y, z); var lw = lwOf(v), R = Math.max(1.5, r * v.S);
    ctx.fillStyle = '#161616'; ctx.beginPath(); ctx.arc(PXv, PYv, R, 0, 6.283); ctx.fill();
    ctx.strokeStyle = white(0.9 * a); ctx.lineWidth = lw; ctx.stroke();
    if (R > 4) { ctx.beginPath(); ctx.arc(PXv, PYv, R * 0.38, 0, 6.283); ctx.lineWidth = lw * 0.7; ctx.stroke(); }
  }
  function link3(v, x0, y0, z0, x1, y1, z1, r, a) { // a capsule: outline, then the fill, then a centre line for depth
    P(v, x0, y0, z0); var p0 = PXv, p1 = PYv; P(v, x1, y1, z1);
    var lw = lwOf(v), R = Math.max(1.2, r * v.S);
    ctx.lineCap = 'round';
    ctx.strokeStyle = white(0.9 * a); ctx.lineWidth = 2 * R + 2 * lw; ctx.beginPath(); ctx.moveTo(p0, p1); ctx.lineTo(PXv, PYv); ctx.stroke();
    ctx.strokeStyle = '#151515'; ctx.lineWidth = 2 * R; ctx.stroke();
    if (R > 2.5) { // an edge line along the lit side, so the link reads as a round bar
      var dx = PXv - p0, dy = PYv - p1, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L; if (ny > 0) { nx = -nx; ny = -ny; }
      ctx.strokeStyle = white(0.45 * a); ctx.lineWidth = Math.max(0.6, lw * 0.6); ctx.lineCap = 'butt'; ctx.beginPath();
      ctx.moveTo(p0 + nx * R * 0.5 + dx * 0.08, p1 + ny * R * 0.5 + dy * 0.08); ctx.lineTo(PXv + nx * R * 0.5 - dx * 0.08, PYv + ny * R * 0.5 - dy * 0.08); ctx.stroke();
    }
    ctx.lineCap = 'butt';
  }
  function drawRobotBody(v, a, bx) {
    var lw = lwOf(v), z0 = BZ - 0.06, z1 = BZ + 0.06;
    // a rail on the floor behind the table, the drive base on it, a column, hips, tapered torso, neck, sensor head
    ctx.strokeStyle = white(0.35 * a); ctx.lineWidth = lw; ctx.beginPath();
    P(v, TL, -FL, BZ - 0.05); ctx.moveTo(PXv, PYv); P(v, TE, -FL, BZ - 0.05); ctx.lineTo(PXv, PYv);
    P(v, TL, -FL, BZ + 0.05); ctx.moveTo(PXv, PYv); P(v, TE, -FL, BZ + 0.05); ctx.lineTo(PXv, PYv); ctx.stroke();
    box3(v, bx - 0.13, bx + 0.13, -FL, -FL + 0.06, z0 - 0.02, z1 + 0.02, a, true);
    box3(v, bx - 0.04, bx + 0.04, -FL + 0.06, 0.04, BZ - 0.035, BZ + 0.035, a, true);
    box3(v, bx - 0.1, bx + 0.1, 0.04, 0.13, z0, z1, a, true);
    var T = pq(v, bx - 0.1, 0.13, z0, bx + 0.1, 0.13, z0, bx + 0.13, SHY + 0.02, z0, bx - 0.13, SHY + 0.02, z0);
    var Tr = pq(v, bx + 0.1, 0.13, z0, bx + 0.1, 0.13, z1, bx + 0.13, SHY + 0.02, z1, bx + 0.13, SHY + 0.02, z0);
    var Tt = pq(v, bx - 0.13, SHY + 0.02, z0, bx + 0.13, SHY + 0.02, z0, bx + 0.13, SHY + 0.02, z1, bx - 0.13, SHY + 0.02, z1);
    quad(Tr, '#0d0d0d', white(0.9 * a), lw); hatch(Tr, v, Math.max(3, v.S * 0.012));
    quad(Tt, '#1c1c1c', white(0.9 * a), lw);
    quad(T, '#141414', white(0.9 * a), lw);
    quad(pq(v, bx - 0.07, 0.36, z0 - 0.001, bx + 0.07, 0.36, z0 - 0.001, bx + 0.075, 0.54, z0 - 0.001, bx - 0.075, 0.54, z0 - 0.001), null, white(0.55 * a), lw * 0.7); // chest plate
    link3(v, bx, SHY + 0.02, BZ, bx, SHY + 0.07, BZ, 0.025, a);
    box3(v, bx - 0.07, bx + 0.07, SHY + 0.07, SHY + 0.18, BZ - 0.05, BZ + 0.05, a, true);
    quad(pq(v, bx - 0.06, SHY + 0.11, BZ - 0.051, bx + 0.06, SHY + 0.11, BZ - 0.051, bx + 0.06, SHY + 0.15, BZ - 0.051, bx - 0.06, SHY + 0.15, BZ - 0.051), '#050505', white(0.7 * a), lw * 0.8); // visor
    var r0 = Math.max(1, 0.011 * v.S);
    ctx.strokeStyle = white(0.85 * a); ctx.lineWidth = lw * 0.8; ctx.beginPath();
    P(v, bx - 0.025, SHY + 0.13, BZ - 0.052); ctx.moveTo(PXv + r0, PYv); ctx.arc(PXv, PYv, r0, 0, 6.283);
    P(v, bx + 0.025, SHY + 0.13, BZ - 0.052); ctx.moveTo(PXv + r0, PYv); ctx.arc(PXv, PYv, r0, 0, 6.283); ctx.stroke();
    // shoulder bar and shoulder housings
    link3(v, bx - SHO, SHY, BZ, bx + SHO, SHY, BZ, 0.028, a);
    joint(v, bx - SHO, SHY, BZ, 0.048, a); joint(v, bx + SHO, SHY, BZ, 0.048, a);
  }
  // one arm: shoulder → elbow → wrist by inverse kinematics in 3D (elbow up and out), then a two-finger gripper
  function drawArm(v, sh, g, closed, spread, a, side) {
    var FH = 0.05, PALM = 0.03, wx = g[0], wy = g[1] + FH + PALM, wz = g[2];
    var dx = wx - sh[0], dy = wy - sh[1], dz = wz - sh[2], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    var dd = Math.min(d, 2 * ARM - 0.005), h = Math.sqrt(Math.max(0, ARM * ARM - dd * dd / 4));
    var ux = dx / d, uy = dy / d, uz = dz / d;
    // elbow like a person's: down, a little out to its own side and back toward the body (not up like a crane)
    var hx = side * 0.45, hy = -1, hz = 0.6, hd = hx * ux + hy * uy + hz * uz;
    var nx = hx - hd * ux, ny = hy - hd * uy, nz = hz - hd * uz, nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    var ex = sh[0] + ux * dd / 2 + nx / nl * h, ey = sh[1] + uy * dd / 2 + ny / nl * h, ez = sh[2] + uz * dd / 2 + nz / nl * h;
    var tx = sh[0] + ux * dd, ty = sh[1] + uy * dd, tz = sh[2] + uz * dd;
    link3(v, sh[0], sh[1], sh[2], ex, ey, ez, 0.03, a);
    joint(v, ex, ey, ez, 0.038, a);
    link3(v, ex, ey, ez, tx, ty, tz, 0.024, a);
    joint(v, tx, ty, tz, 0.028, a);
    // gripper: a palm block under the wrist and two parallel fingers, open, closed, or around the sponge
    var o = spread || (closed ? 0.012 : 0.03), lw = lwOf(v);
    box3(v, tx - Math.max(0.035, o + 0.01), tx + Math.max(0.035, o + 0.01), ty - PALM, ty - 0.004, tz - 0.025, tz + 0.025, a, false);
    var fw = 0.01;
    [-1, 1].forEach(function (sg) {
      var fx = tx + sg * o;
      box3(v, fx - fw / 2, fx + fw / 2, ty - PALM - FH, ty - PALM, tz - 0.018, tz + 0.018, a, false);
    });
  }

  /* --- Real: the tabletop as a greyscale video frame --- */
  var grainCv = null;
  function grain() {
    if (grainCv) return grainCv;
    grainCv = document.createElement('canvas'); grainCv.width = grainCv.height = 128;
    var g = grainCv.getContext('2d'), im = g.createImageData(128, 128);
    for (var i = 0; i < im.data.length; i += 4) { var n = hash1(i * 0.37) * 255; im.data[i] = im.data[i + 1] = im.data[i + 2] = n; im.data[i + 3] = 22; }
    g.putImageData(im, 0, 0); return grainCv;
  }
  var restW = null;
  function rest() { if (!restW) { restW = makeWorld(); resetWorld(restW); } return restW; }
  function frameOf(v) { var B = vb(); return { x: v.ox + B.x0 * v.S, y: v.oy - B.y1 * v.S, w: (B.x1 - B.x0) * v.S, h: (B.y1 - B.y0) * v.S }; }
  /* --- Real: a person demonstrates the task on the same tabletop. One hand takes the sponge and wipes the beads off
     in three strokes, in the same lanes the robot later uses; the sponge, the beads and the cloth respond through the
     same physics as the other stages, so the video shows the hand's motion and what it does to the objects together. --- */
  var realW = makeWorld(), RT0 = 2.0, RSTROKE = 1.3, RBACK = 0.95, REAL_K = null, REALLEN = 0;
  function rStart(n) { return RT0 + 0.3 + n * (RSTROKE + RBACK); }
  function realKeys() {
    if (REAL_K) return REAL_K;
    var spx = SX0 + SPW / 2, spz = SZ0 + SZD / 2, PR = SPH - 0.027, UPW = SPH + 0.075, IN = HANDV ? [1.62, 0.3, -0.32] : [0.95, 0.42, -0.1], K = [], n, hz;
    function KA(tt, p, gl) { return [tt, p[0], p[1], p[2], 0, gl ? 1 : 0]; }
    K.push(KA(0, IN), KA(0.4, IN), KA(1.0, [spx, SPH + 0.06, spz]), KA(1.3, [spx, SPH, spz]), KA(1.55, [spx, SPH, spz]), KA(RT0, [WXS, UPW, WLZ[0] + SZD / 2]));
    for (n = 0; n < 3; n++) {
      hz = WLZ[n] + SZD / 2;
      K.push(KA(rStart(n), [WXS, PR, hz]), KA(rStart(n) + RSTROKE, [WXE, PR, hz], 1), KA(rStart(n) + RSTROKE + 0.25, [WXE - 0.04, UPW, hz]));
      if (n < 2) K.push(KA(rStart(n + 1) - 0.3, [WXS, UPW, WLZ[n + 1] + SZD / 2]));
    }
    var E = rStart(2) + RSTROKE, SPD = [0.56, SPH + 0.004, SZ0 + SZD / 2];
    K.push(KA(E + 0.85, SPD), KA(E + 1.15, SPD), KA(E + 1.5, [SPD[0], SPH + 0.1, SPD[2]]), KA(E + 2.3, IN), KA(E + 3.2, IN));
    REAL_K = { K: K, grab: 1.3, drop: E + 1.0, end: E + 3.2 }; REALLEN = E + 3.2;
    return REAL_K;
  }
  function stepReal(w) {
    var R = realKeys();
    for (var s = 0; s < 2; s++) {
      w.t += HSTEP;
      if (w.t > REALLEN) { resetWorld(w); w.t = 0; }
      var tt = w.t;
      track(R.K, tt, w.gB, 0);
      var sp = tt >= R.grab && tt < R.drop;
      w.spHeld = sp; w.closedB = sp;
      if (sp) w.sz = w.gB[2] - SZD / 2;
      w.sq = tt < R.grab ? 1 : tt < R.grab + 0.3 ? 1 - (1 - WSQ) * sm((tt - R.grab) / 0.3) : sp ? WSQ : 1;
      physics(w, HSTEP, 0.97);
    }
  }
  function realStill(w) { resetWorld(w); realKeys(); while (w.t < rStart(1) + 0.7) stepReal(w); }
  // a person's right hand and forearm, reaching in from the front right: the palm flat on the sponge, the fingers over its top
  // and curled down its back edge, the thumb down its front face; shaded across each part (light from the upper left) and
  // left in the same grey as the rest of the footage
  function limbPoly(ax, ay, bx, by, wa, wb, lo, hi, edge) { // a tapered limb in screen space, rounded at both ends, shaded across
    var dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-6, nx = -dy / L, ny = dx / L;
    if (ny > 0) { nx = -nx; ny = -ny; } // n points up the screen: the lit side
    var ang = Math.atan2(ny, nx);
    ctx.beginPath();
    ctx.moveTo(ax + nx * wa / 2, ay + ny * wa / 2); ctx.lineTo(bx + nx * wb / 2, by + ny * wb / 2);
    ctx.arc(bx, by, wb / 2, ang, ang + Math.PI, dx * ny - dy * nx > 0);
    ctx.lineTo(ax - nx * wa / 2, ay - ny * wa / 2);
    ctx.arc(ax, ay, wa / 2, ang + Math.PI, ang, dx * ny - dy * nx > 0);
    ctx.closePath();
    var mx = (ax + bx) / 2, my = (ay + by) / 2, wm = Math.max(wa, wb) / 2;
    var gr = ctx.createLinearGradient(mx + nx * wm, my + ny * wm, mx - nx * wm, my - ny * wm);
    gr.addColorStop(0, grey(lo + (hi - lo) * 0.55)); gr.addColorStop(0.3, grey(hi)); gr.addColorStop(0.7, grey(lo + (hi - lo) * 0.45)); gr.addColorStop(1, grey(lo));
    ctx.fillStyle = gr; ctx.fill();
    ctx.strokeStyle = edge || grey(0.06); ctx.lineWidth = 1.1; ctx.stroke();
  }
  function drawHand(w, v) {
    var HS = 1.15, g = w.gB, S = v.S * HS, top = g[1];      // HS: an adult hand, about as long as the sponge is wide
    var ux = -0.86, uz = 0.51, lx = -uz, lz = ux;            // u: wrist to finger tips (back and to the left); l: the hand's left, toward the viewer
    function H(du, dl, dy) { du *= HS; dl *= HS; dy *= HS; P(v, g[0] + ux * du + lx * dl, top + dy, g[2] + uz * du + lz * dl); return [PXv, PYv]; }
    // contact shadow on the sponge and the table
    var c0 = H(-0.01, 0, 0); ctx.fillStyle = 'rgba(0,0,0,0.32)'; ctx.beginPath(); ctx.ellipse(c0[0] + 0.012 * S, c0[1] + 0.006 * S, 0.11 * S, 0.035 * S, -0.12, 0, 6.283); ctx.fill();
    var wr = H(-0.085, 0.005, 0.04);                          // wrist
    P(v, g[0] + 0.33 - ux * 0.085, top + 0.14, g[2] - 0.2 - uz * 0.085); var el = [PXv, PYv];   // elbow, to the right and toward the viewer
    P(v, g[0] + 0.8, top + 0.55, g[2] - 0.55); var sh = [PXv, PYv];                            // upper arm, out of the frame
    limbPoly(sh[0], sh[1], el[0], el[1], 0.19 * S, 0.16 * S, 0.07, 0.28);                   // sleeve
    limbPoly(el[0] + (sh[0] - el[0]) * 0.1, el[1] + (sh[1] - el[1]) * 0.1, el[0], el[1], 0.168 * S, 0.168 * S, 0.05, 0.22); // its cuff
    limbPoly(el[0], el[1], wr[0], wr[1], 0.13 * S, 0.095 * S, 0.3, 0.7);                    // forearm
    // the back of the hand: from this low camera mostly seen side on, so a rounded mound from the wrist to the knuckles
    var hb0 = H(-0.085, 0.0, 0.045), hb1 = H(0.045, 0.0, 0.04), hs0 = H(-0.085, 0.02, 0.012), hs1 = H(0.045, 0.02, 0.008);
    limbPoly(hs0[0], hs0[1], hs1[0], hs1[1], 0.085 * S, 0.075 * S, 0.26, 0.5);             // palm side, in shadow on the sponge
    limbPoly(hb0[0], hb0[1], hb1[0], hb1[1], 0.095 * S, 0.085 * S, 0.36, 0.76);            // back of the hand, lit
    ctx.strokeStyle = 'rgba(0,0,0,0.22)'; ctx.lineWidth = Math.max(1, 0.005 * S); ctx.beginPath(); // tendons toward the knuckles
    for (var q = 0; q < 3; q++) { var t0 = H(-0.06, -0.02 + q * 0.02, 0.07), t1 = H(0.03, -0.03 + q * 0.03, 0.062); ctx.moveTo(t0[0], t0[1]); ctx.lineTo(t1[0], t1[1]); }
    ctx.stroke();
    // four fingers, back (the hand's right) to front: over the sponge's top and curled down past its back edge
    for (var f = 0; f < 4; f++) {
      var dl = -0.052 + f * 0.034, len = f === 0 ? 0.08 : f === 3 ? 0.088 : 0.1;
      var k0 = H(0.04 + (f === 1 || f === 2 ? 0.006 : 0), dl, 0.03), k1 = H(0.04 + len * 0.55, dl * 1.08, 0.022), k2 = H(0.04 + len, dl * 1.12, -0.02);
      limbPoly(k1[0], k1[1], k2[0], k2[1], 0.034 * S, 0.03 * S, 0.3, 0.62);
      limbPoly(k0[0], k0[1], k1[0], k1[1], 0.04 * S, 0.035 * S, 0.34, 0.7);
    }
    // the thumb: along the hand's left side and down the sponge's front face
    var t0b = H(-0.045, 0.05, 0.035), t1b = H(0.0, 0.1, 0.012), t2b = H(0.03, 0.13, -0.035);
    limbPoly(t0b[0], t0b[1], t1b[0], t1b[1], 0.046 * S, 0.038 * S, 0.34, 0.7);
    limbPoly(t1b[0], t1b[1], t2b[0], t2b[1], 0.037 * S, 0.032 * S, 0.3, 0.64);
  }
  /* --- review drafts of the person's hand (?hand=a|b|c); without the query the hand above is drawn ---
     a: a drawn hand, the palm on the sponge and the fingers over its far edge; b: the hand as tracked points and a thin
     skeleton (motion capture); c: a soft, out-of-focus dark silhouette of the hand and forearm. All three share one pose. */
  var HANDV = (location.search.match(/[?&]hand=([abc])\b/) || [])[1] || '';
  var HK = 1.4 * 1.3;                                          // hand units: metres in this canvas, an adult hand
  // fingers: index, middle, ring, little; knuckle (along the hand, toward the thumb) in metres from the palm's centre,
  // bone lengths (proximal, middle, distal), width at the root, and splay (radians toward the thumb)
  var FING = [
    { du: 0.046, dl: 0.026, L: [0.039, 0.023, 0.019], wd: 0.0185, a: 0.1 },
    { du: 0.05, dl: 0.004, L: [0.044, 0.027, 0.02], wd: 0.019, a: 0.02 },
    { du: 0.047, dl: -0.016, L: [0.041, 0.026, 0.02], wd: 0.0178, a: -0.07 },
    { du: 0.039, dl: -0.033, L: [0.032, 0.019, 0.017], wd: 0.0158, a: -0.17 }
  ];
  var HPOSE = { f: [[], [], [], []], cut: [-1, -1, -1, -1], th: [], wr: null, el: null, sh: null, gp: 0 };
  function handPose(w) {
    var g = w.gB, top = g[1], ux = -0.96, uz = 0.28, lx = -uz, lz = ux, k = HK, f, s, j, DU0 = -0.034;
    var ex = w.sx[TOP], sTop = w.sy[TOP + 4], scx = (w.sx[TOP] + w.sx[TOP + SC - 1]) / 2, scz = w.sz + SZD / 2;
    var d = Math.hypot(g[0] - scx, g[1] - sTop, g[2] - scz), gp = 1 - sm((d - 0.012) / 0.1); // 1: on the sponge, 0: in the air
    HPOSE.gp = gp;
    function L(du, dl, dy) { du += DU0; return [g[0] + (ux * du + lx * dl) * k, top + dy * k, g[2] + (uz * du + lz * dl) * k]; } // the palm a little behind the sponge's centre, so the fingers reach its left edge
    function mix(p, q, e) { return [p[0] + (q[0] - p[0]) * e, p[1] + (q[1] - p[1]) * e, p[2] + (q[2] - p[2]) * e]; }
    for (f = 0; f < 4; f++) {
      var F = FING[f], r = F.wd / 2 * k, ca = Math.cos(F.a), sa = Math.sin(F.a), dx = (ux * ca + lx * sa), dz = (uz * ca + lz * sa);
      var m = L(F.du, F.dl, 0.013), on = [m], air = [m], p = m, py = m[1], down = false;
      for (s = 0; s < 3; s++) { // on the sponge: along its top, then over the left edge and down its far face
        var len = F.L[s] * k, de = (p[0] - ex) / -dx; // how far along the finger the edge still is
        if (!down && de >= len) { py = Math.max(top + r, p[1] - len * 0.35); p = [p[0] + dx * len, py, p[2] + dz * len]; }
        else if (!down) { var h = Math.max(0, de) + r * 0.9, dd = Math.sqrt(Math.max(0, len * len - h * h)); p = [p[0] + dx * h, Math.min(top + r * 0.6, p[1]) - dd, p[2] + dz * h]; down = true; }
        else p = [p[0] - dx * len * 0.12, p[1] - len * 0.99, p[2] - dz * len * 0.12];
        on.push(p);
      }
      var th = 0, q = m;
      for (s = 0; s < 3; s++) { th += [0.22, 0.32, 0.26][s]; /* relaxed, a little curled */ var l2 = F.L[s] * k; q = [q[0] + dx * l2 * Math.cos(th), q[1] - l2 * Math.sin(th), q[2] + dz * l2 * Math.cos(th)]; air.push(q); }
      var out = HPOSE.f[f]; out.length = 0;
      for (j = 0; j < 4; j++) out.push(mix(air[j], on[j], gp));
      HPOSE.cut[f] = -1; // where the finger goes over the edge: the part after it is behind the sponge
      if (gp > 0.5) for (j = 0; j < 3; j++) if (out[j][0] > ex && out[j + 1][0] <= ex) {
        var e2 = (out[j][0] - ex) / (out[j][0] - out[j + 1][0]), K = mix(out[j], out[j + 1], e2); K[1] = Math.max(K[1], top + r * 0.6);
        out.splice(j + 1, 0, K); HPOSE.cut[f] = j + 1; break;
      }
    }
    var tOn = [L(-0.034, 0.024, 0.017), L(-0.01, 0.044, 0.0125), L(0.012, 0.055, 0.0105), L(0.029, 0.059, 0.0095)];
    var tAir = [tOn[0], L(-0.006, 0.044, 0.004), L(0.014, 0.054, -0.012), L(0.03, 0.056, -0.028)];
    HPOSE.th.length = 0; for (j = 0; j < 4; j++) HPOSE.th.push(mix(tAir[j], tOn[j], gp));
    HPOSE.wr = L(-0.05, -0.004, 0.02);
    var fa = 0.25 * k, ce = Math.cos(0.3), se = Math.sin(0.3);   // the forearm rises toward the person, out to the front right
    HPOSE.el = [HPOSE.wr[0] - ux * fa * ce, HPOSE.wr[1] + fa * se, HPOSE.wr[2] - uz * fa * ce];
    HPOSE.sh = [HPOSE.el[0] + 0.3, HPOSE.el[1] + 0.5, HPOSE.el[2] - 0.4];
    HPOSE.palm = [L(-0.06, 0.024, 0.036), L(-0.02, 0.04, 0.03), L(0.02, 0.038, 0.0221), L(0.046, 0.035, 0.0182), L(0.052, 0.026, 0.026),
      L(0.056, 0.004, 0.0273), L(0.052, -0.016, 0.026), L(0.044, -0.033, 0.0234), L(0.036, -0.042, 0.0156), L(0.0, -0.043, 0.0156),
      L(-0.035, -0.036, 0.026), L(-0.06, -0.027, 0.036)];
    HPOSE.L = L;
    return HPOSE;
  }
  function scr(v, p) { P(v, p[0], p[1], p[2]); return [PXv, PYv]; }
  function chaikin(pts, wd, closed, it) { // smooth a polyline (and its widths) by corner cutting
    for (var n = 0; n < it; n++) {
      var np = [], nw = [], m = pts.length, i;
      if (!closed) { np.push(pts[0]); nw.push(wd ? wd[0] : 0); }
      for (i = 0; i < (closed ? m : m - 1); i++) {
        var a = pts[i], b = pts[(i + 1) % m], wa = wd ? wd[i] : 0, wb = wd ? wd[(i + 1) % m] : 0;
        np.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
        nw.push(wa * 0.75 + wb * 0.25, wa * 0.25 + wb * 0.75);
      }
      if (!closed) { np.push(pts[m - 1]); nw.push(wd ? wd[m - 1] : 0); }
      pts = np; if (wd) wd = nw;
    }
    return { p: pts, w: wd };
  }
  function tubePath(c, pts, wd, capA, capB) { // a smooth tube along screen points with diameters wd, rounded at the ends
    var s = chaikin(pts, wd, false, 2), P2 = s.p, D = s.w, n = P2.length, Lf = [], Rt = [], i;
    for (i = 0; i < n; i++) {
      var a = P2[Math.max(0, i - 1)], b = P2[Math.min(n - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      var nx = -dy / l, ny = dx / l; Lf.push([P2[i][0] + nx * D[i] / 2, P2[i][1] + ny * D[i] / 2]); Rt.push([P2[i][0] - nx * D[i] / 2, P2[i][1] - ny * D[i] / 2]);
    }
    var e = P2[n - 1], ea = Math.atan2(Lf[n - 1][1] - e[1], Lf[n - 1][0] - e[0]), s0 = P2[0], sa0 = Math.atan2(Rt[0][1] - s0[1], Rt[0][0] - s0[0]);
    c.beginPath(); c.moveTo(Lf[0][0], Lf[0][1]);
    for (i = 1; i < n; i++) c.lineTo(Lf[i][0], Lf[i][1]);
    if (capB) c.arc(e[0], e[1], D[n - 1] / 2, ea, ea + Math.PI, true); else c.lineTo(Rt[n - 1][0], Rt[n - 1][1]);
    for (i = n - 2; i >= 0; i--) c.lineTo(Rt[i][0], Rt[i][1]);
    if (capA) c.arc(s0[0], s0[1], D[0] / 2, sa0, sa0 + Math.PI, true);
    c.closePath();
    return { L: Lf, R: Rt, n: n };
  }
  function shadeAcross(c, a, b, wdt, lo, hi) { // a gradient across a limb from a to b (screen): lit on its upper side
    var dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
    if (ny > 0) { nx = -nx; ny = -ny; }
    var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, gr = c.createLinearGradient(mx + nx * wdt / 2, my + ny * wdt / 2, mx - nx * wdt / 2, my - ny * wdt / 2);
    gr.addColorStop(0, grey(lo + (hi - lo) * 0.7)); gr.addColorStop(0.28, grey(hi)); gr.addColorStop(0.75, grey(lo + (hi - lo) * 0.4)); gr.addColorStop(1, grey(lo));
    return gr;
  }
  function fingerPts(v, f, part) { // part 0: behind the sponge (after the edge), 1: in view, 2: the whole finger
    var J = HPOSE.f[f], c = HPOSE.cut[f], a = part === 0 ? c : 0, b = part === 1 && c >= 0 ? c : J.length - 1, out = [], wds = [], F = FING[f], i;
    if (part === 0 && c < 0) return null;
    var wf = [1, 0.96, 0.86, 0.74], S = v.S * HK;
    for (i = a; i <= b; i++) {
      out.push(scr(v, J[i]));
      var jj = c >= 0 && i >= c ? i - 1 + (i === c ? 0.5 : 0) : i; // joint index along the bones, with the edge point between two
      var u = Math.min(3, jj), lo = Math.floor(u), fr = u - lo, wv = wf[lo] + (wf[Math.min(3, lo + 1)] - wf[lo]) * fr;
      wds.push(F.wd * wv * S);
    }
    return { p: out, w: wds };
  }
  function armPts(v) { return { wr: scr(v, HPOSE.wr), el: scr(v, HPOSE.el), sh: scr(v, HPOSE.sh) }; }
  function tableShadow(v, a) { // the arm's soft shadow on the table, to the front right of the hand
    var A = armPts(v), g = realW.gB, ground = scr(v, [g[0] + 0.12, 0, g[2] - 0.12]), el = scr(v, [HPOSE.el[0] + 0.25, 0, HPOSE.el[2] - 0.2]);
    var cx = (ground[0] + el[0]) / 2, cy = (ground[1] + el[1]) / 2, rr = Math.hypot(el[0] - ground[0], el[1] - ground[1]) / 2 + 10;
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.atan2(el[1] - ground[1], el[0] - ground[0])); ctx.scale(1, 0.18);
    var gr = ctx.createRadialGradient(0, 0, 0, 0, 0, rr); gr.addColorStop(0, 'rgba(0,0,0,' + 0.3 * a + ')'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, rr, 0, 6.283); ctx.fill(); ctx.restore();
    void A;
  }
  function contactShadow(v, a) { // under the palm, on the sponge's top
    var c = scr(v, HPOSE.L(0.0, -0.004, 0)), S = v.S * HK, rx = 0.07 * S, k2 = 0.35 + 0.65 * HPOSE.gp;
    ctx.save(); ctx.translate(c[0] + 0.01 * S, c[1] + 0.004 * S); ctx.scale(1, 0.42);
    var gr = ctx.createRadialGradient(0, 0, rx * 0.2, 0, 0, rx * 1.15); gr.addColorStop(0, 'rgba(0,0,0,' + 0.42 * k2 * a + ')'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, rx * 1.15, 0, 6.283); ctx.fill(); ctx.restore();
  }
  var SKIN = { lo: 0.3, hi: 0.74 }, OUTL = 'rgba(0,0,0,0.55)';
  function drawArmA(c, v, sil) {
    var A = armPts(v), S = v.S * HK, cuff = [A.wr[0] + (A.el[0] - A.wr[0]) * 0.62, A.wr[1] + (A.el[1] - A.wr[1]) * 0.62];
    tubePath(c, [A.wr, cuff], [0.04 * S, 0.056 * S], true, false);              // forearm, bare
    c.fillStyle = sil ? '#000' : shadeAcross(c, A.wr, cuff, 0.064 * S, SKIN.lo - 0.04, SKIN.hi - 0.06); c.fill();
    if (!sil) { c.strokeStyle = OUTL; c.lineWidth = 0.9; c.beginPath(); var t = tubePath(c, [A.wr, cuff], [0.04 * S, 0.056 * S], true, false); c.beginPath();
      c.moveTo(t.L[0][0], t.L[0][1]); for (var i = 1; i < t.n; i++) c.lineTo(t.L[i][0], t.L[i][1]); c.moveTo(t.R[0][0], t.R[0][1]); for (i = 1; i < t.n; i++) c.lineTo(t.R[i][0], t.R[i][1]); c.stroke(); }
    var el2 = [A.el[0] + (A.sh[0] - A.el[0]) * 0.02, A.el[1] + (A.sh[1] - A.el[1]) * 0.02];
    tubePath(c, [cuff, el2, A.sh], [0.084 * S, 0.092 * S, 0.1 * S], false, false);   // the sleeve, pushed up to mid forearm
    c.fillStyle = sil ? '#000' : shadeAcross(c, cuff, el2, 0.092 * S, 0.09, 0.3); c.fill();
    var ang = Math.atan2(el2[1] - cuff[1], el2[0] - cuff[0]);
    c.save(); c.translate(cuff[0], cuff[1]); c.rotate(ang); c.beginPath(); c.ellipse(0, 0, 0.022 * S, 0.042 * S, 0, 0, 6.283); c.restore(); // its hem, an open end round the arm
    c.fillStyle = sil ? '#000' : grey(0.2); c.fill();
    if (!sil) { c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 1; c.stroke(); }
  }
  function palmPath(c, v) {
    var pts = HPOSE.palm.map(function (p) { return scr(v, p); }), s = chaikin(pts, null, true, 3).p;
    c.beginPath(); c.moveTo(s[0][0], s[0][1]); for (var i = 1; i < s.length; i++) c.lineTo(s[i][0], s[i][1]); c.closePath();
    return pts;
  }
  function drawFingerA(c, v, f, part, sil) {
    var fp = fingerPts(v, f, part); if (!fp || fp.p.length < 2) return;
    var t = tubePath(c, fp.p, fp.w, true, true); // rounded where it goes over the edge: the knuckle
    if (sil) { c.fillStyle = '#000'; c.fill(); return; }
    var hid = part === 0, a = fp.p[0], b = fp.p[fp.p.length - 1];
    c.fillStyle = shadeAcross(c, a, b, fp.w[0], hid ? 0.18 : SKIN.lo, hid ? 0.4 : SKIN.hi - (f === 3 ? 0.05 : 0)); c.fill();
    c.strokeStyle = OUTL; c.lineWidth = 0.9; c.beginPath(); // sides and tip; the root runs into the back of the hand
    var i, n = t.n; c.moveTo(t.L[0][0], t.L[0][1]); for (i = 1; i < n; i++) c.lineTo(t.L[i][0], t.L[i][1]);
    { var e = fp.p[fp.p.length - 1]; c.arc(e[0], e[1], fp.w[fp.w.length - 1] / 2, Math.atan2(t.L[n - 1][1] - e[1], t.L[n - 1][0] - e[0]), Math.atan2(t.R[n - 1][1] - e[1], t.R[n - 1][0] - e[0]), true); }
    for (i = n - 2; i >= 0; i--) c.lineTo(t.R[i][0], t.R[i][1]); c.stroke();
    if (hid) return;
    // joints: a soft light on each knuckle, a crease across each finger joint
    var J = HPOSE.f[f], S = v.S * HK, jn = HPOSE.cut[f] >= 0 ? HPOSE.cut[f] : J.length - 1;
    for (i = 1; i < Math.min(3, jn + 1); i++) {
      var p = scr(v, J[i]), pr = scr(v, J[i - 1]), dx = p[0] - pr[0], dy = p[1] - pr[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l, hw = FING[f].wd * S * 0.32;
      c.strokeStyle = 'rgba(0,0,0,0.18)'; c.lineWidth = Math.max(0.6, 0.002 * S); c.beginPath();
      c.moveTo(p[0] + nx * hw - dx / l * 1.2, p[1] + ny * hw - dy / l * 1.2); c.quadraticCurveTo(p[0] + dx / l * 1.5, p[1] + dy / l * 1.5, p[0] - nx * hw - dx / l * 1.2, p[1] - ny * hw - dy / l * 1.2); c.stroke();
    }
    if (HPOSE.cut[f] < 0) { // the tip in view: its nail
      var tp = scr(v, J[J.length - 1]), tq = scr(v, J[J.length - 2]), ang = Math.atan2(tp[1] - tq[1], tp[0] - tq[0]), nw = FING[f].wd * S * 0.5;
      c.save(); c.translate(tp[0] - Math.cos(ang) * nw * 0.55, tp[1] - Math.sin(ang) * nw * 0.55 - nw * 0.12); c.rotate(ang);
      c.fillStyle = 'rgba(255,255,255,0.18)'; c.strokeStyle = 'rgba(0,0,0,0.25)'; c.lineWidth = 0.6; c.beginPath(); c.ellipse(0, 0, nw * 0.62, nw * 0.42, 0, 0, 6.283); c.fill(); c.stroke(); c.restore();
    }
  }
  function drawThumbA(c, v, sil) {
    var T = HPOSE.th, S = v.S * HK, pts = T.map(function (p) { return scr(v, p); }), wds = [0.026 * S, 0.02 * S, 0.0175 * S, 0.015 * S];
    var t = tubePath(c, pts, wds, false, true);
    if (sil) { c.fillStyle = '#000'; c.fill(); return; }
    c.fillStyle = shadeAcross(c, pts[0], pts[3], wds[1], SKIN.lo + 0.02, SKIN.hi + 0.04); c.fill();
    c.strokeStyle = OUTL; c.lineWidth = 0.9; c.beginPath(); var i, n = t.n; c.moveTo(t.L[2][0], t.L[2][1]); for (i = 3; i < n; i++) c.lineTo(t.L[i][0], t.L[i][1]);
    var e = pts[3]; c.arc(e[0], e[1], wds[3] / 2, Math.atan2(t.L[n - 1][1] - e[1], t.L[n - 1][0] - e[0]), Math.atan2(t.R[n - 1][1] - e[1], t.R[n - 1][0] - e[0]), true);
    for (i = n - 2; i >= 2; i--) c.lineTo(t.R[i][0], t.R[i][1]); c.stroke();
    var ang = Math.atan2(pts[3][1] - pts[2][1], pts[3][0] - pts[2][0]), nw = wds[3] * 0.55; // its nail
    c.save(); c.translate(e[0] - Math.cos(ang) * nw * 0.6, e[1] - Math.sin(ang) * nw * 0.6 - nw * 0.15); c.rotate(ang);
    c.fillStyle = 'rgba(255,255,255,0.18)'; c.strokeStyle = 'rgba(0,0,0,0.25)'; c.lineWidth = 0.6; c.beginPath(); c.ellipse(0, 0, nw * 0.6, nw * 0.42, 0, 0, 6.283); c.fill(); c.stroke(); c.restore();
  }
  function hull(P2) { // convex hull (monotone chain) of screen points
    P2 = P2.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    function cr(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
    var lo = [], up = [], i;
    for (i = 0; i < P2.length; i++) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], P2[i]) <= 0) lo.pop(); lo.push(P2[i]); }
    for (i = P2.length - 1; i >= 0; i--) { while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], P2[i]) <= 0) up.pop(); up.push(P2[i]); }
    lo.pop(); up.pop(); return lo.concat(up);
  }
  function drawPalmA(c, v, sil) { // the hand's body seen from the front, low: the back of the hand over its thumb-side edge, one rounded mass
    var S = v.S * HK, i, top = HPOSE.palm.map(function (p) { return scr(v, p); }), all = chaikin(top, null, true, 2).p.slice();
    HPOSE.palm.forEach(function (p) { all.push(scr(v, [p[0], Math.max(realW.gB[1] + 0.003, p[1] - 0.026 * HK), p[2]])); });
    var wr = scr(v, HPOSE.wr), rw = 0.02 * S;
    for (i = 0; i < 12; i++) all.push([wr[0] + Math.cos(i * 0.5236) * rw, wr[1] + Math.sin(i * 0.5236) * rw]); // the wrist, as wide as the forearm there
    var h = chaikin(hull(all), null, true, 2).p, n = h.length, y0 = 1e9, y1 = -1e9;
    c.beginPath(); c.moveTo(h[0][0], h[0][1]); for (i = 1; i < n; i++) c.lineTo(h[i][0], h[i][1]); c.closePath();
    if (sil) { c.fillStyle = '#000'; c.fill(); return; }
    for (i = 0; i < n; i++) { y0 = Math.min(y0, h[i][1]); y1 = Math.max(y1, h[i][1]); }
    var gr = c.createLinearGradient(0, y0, 0, y1); var lo = SKIN.lo - 0.04, hi = SKIN.hi - 0.06; gr.addColorStop(0, grey(lo + (hi - lo) * 0.7)); gr.addColorStop(0.28, grey(hi)); gr.addColorStop(0.75, grey(lo + (hi - lo) * 0.4)); gr.addColorStop(1, grey(lo)); // as across the forearm
    c.fillStyle = gr; c.fill();
    var ctr = scr(v, HPOSE.L(0.01, 0.0, 0.034)), rg = c.createRadialGradient(ctr[0], ctr[1], 0, ctr[0], ctr[1], 0.05 * S); // the lit back of the hand
    rg.addColorStop(0, 'rgba(255,255,255,0.14)'); rg.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = rg; c.fill();
    c.strokeStyle = OUTL; c.lineWidth = 0.9; c.beginPath(); var pen = false; // outline, but not where it runs on into the forearm
    for (i = 0; i <= n; i++) { var q = h[i % n], far = Math.hypot(q[0] - wr[0], q[1] - wr[1]) > rw * 1.25; if (far) { if (pen) c.lineTo(q[0], q[1]); else c.moveTo(q[0], q[1]); } pen = far; }
    c.stroke();
  }

  function drawHandA(v, pass) {
    if (pass === 0) { tableShadow(v, 1); for (var f = 0; f < 4; f++) drawFingerA(ctx, v, f, 0); return; }
    contactShadow(v, 1);
    for (f = 3; f >= 0; f--) drawFingerA(ctx, v, f, 1); // the fingers, then the back of the hand over their roots (the knuckles)
    drawArmA(ctx, v);
    drawPalmA(ctx, v);                                  // the back of the hand runs on into the forearm at the wrist
    drawThumbA(ctx, v);
  }
  // b: motion capture. The tracked points of the hand (21, as hand trackers give them) and the arm, joined by a thin skeleton
  var TRAIL = [];
  function drawHandB(v, pass) {
    if (pass === 0) return;
    contactShadow(v, 0.8);
    drawSil(v, 0.4);                                    // the filmed hand, faint, under what the tracker finds on it
    var S = v.S * HK, lw = Math.max(1.1, 0.003 * S), rr = Math.max(2, 0.005 * S), i, f;
    var R = realKeys(), tmp = [0, 0, 0], tr = []; // the wrist's path over the last half second
    for (i = 1; i <= 14; i++) { var tt = realW.t - i * 0.04; if (tt < 0) break; track(R.K, tt, tmp, 0); tr.push(scr(v, [tmp[0] + (HPOSE.wr[0] - realW.gB[0]), tmp[1] + (HPOSE.wr[1] - realW.gB[1]), tmp[2] + (HPOSE.wr[2] - realW.gB[2])])); }
    for (i = 0; i < tr.length; i++) { ctx.fillStyle = white(0.5 * (1 - i / tr.length)); ctx.beginPath(); ctx.arc(tr[i][0], tr[i][1], rr * 0.45, 0, 6.283); ctx.fill(); }
    var wr = scr(v, HPOSE.wr), el = scr(v, HPOSE.el), sh = scr(v, HPOSE.sh), th = HPOSE.th.map(function (p) { return scr(v, p); });
    var fj = [0, 1, 2, 3].map(function (f) { var J = HPOSE.f[f], c = HPOSE.cut[f]; return J.filter(function (_, j) { return j !== c || c < 0; }).map(function (p) { return scr(v, p); }); });
    var hidF = [0, 1, 2, 3].map(function (f) { return HPOSE.cut[f]; }); // joints after this index are behind the sponge
    ctx.lineCap = 'round';
    function bone(a, b, al) { ctx.strokeStyle = white(al); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
    ctx.lineWidth = lw * 0.9; ctx.setLineDash([4, 4]); bone(sh, el, 0.45); bone(el, wr, 0.6); ctx.setLineDash([]);
    ctx.lineWidth = lw;
    bone(wr, th[0], 0.85); for (i = 0; i < 3; i++) bone(th[i], th[i + 1], 0.85);
    for (f = 0; f < 4; f++) { if (f === 0 || f === 3) bone(wr, fj[f][0], 0.85); for (i = 0; i < 3; i++) bone(fj[f][i], fj[f][i + 1], hidF[f] >= 0 && i + 1 >= hidF[f] ? 0.45 : 0.85); }
    for (f = 0; f < 3; f++) bone(fj[f][0], fj[f + 1][0], 0.85);
    bone(th[0], fj[0][0], 0.5);
    function pt(p, r, hid) { ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 6.283); if (hid) { ctx.strokeStyle = white(0.65); ctx.lineWidth = 1; ctx.stroke(); } else { ctx.fillStyle = white(0.95); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.lineWidth = 1; ctx.stroke(); } }
    pt(el, rr * 1.2); pt(wr, rr * 1.35);
    for (i = 0; i < 4; i++) pt(th[i], rr);
    for (f = 0; f < 4; f++) for (i = 0; i < 4; i++) pt(fj[f][i], rr, hidF[f] >= 0 && i >= hidF[f]);
    ctx.fillStyle = white(0.8); ctx.font = '500 ' + Math.max(9, Math.min(11, 0.03 * S)) + 'px ' + FONT; ctx.textAlign = 'right';
    ctx.fillText('right hand · 21 points tracked', wr[0], wr[1] - 0.07 * S); // above the hand, in view the whole time
  }
  // c: a soft silhouette, as if out of focus: the hand and forearm in one dark shape, blurred
  var silCv = null;
  function drawHandC(v, pass) {
    if (pass === 0) { tableShadow(v, 0.8); return; }
    contactShadow(v, 0.9);
    drawSil(v, 1);
  }
  function drawSil(v, al) {
    if (!silCv) silCv = document.createElement('canvas');
    if (silCv.width !== canvas.width || silCv.height !== canvas.height) { silCv.width = canvas.width; silCv.height = canvas.height; }
    var c = silCv.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, silCv.width, silCv.height); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawPalmA(c, v, true); drawArmA(c, v, true); for (var f = 3; f >= 0; f--) drawFingerA(c, v, f, 1, true); drawThumbA(c, v, true);
    var bl = Math.max(1.5, 0.0055 * v.S * HK) * dpr, OFF = silCv.width + 200, sh = Math.max(1, 0.004 * v.S * HK) * dpr;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.shadowBlur = bl * 1.2; ctx.shadowColor = 'rgba(150,150,150,' + 0.75 * al + ')'; ctx.shadowOffsetX = OFF - sh * 0.6; ctx.shadowOffsetY = -sh; ctx.drawImage(silCv, -OFF, 0); // light on its upper side
    ctx.shadowBlur = bl; ctx.shadowColor = 'rgba(20,20,20,' + 0.93 * al + ')'; ctx.shadowOffsetX = OFF; ctx.shadowOffsetY = sh * 0.3; ctx.drawImage(silCv, -OFF, 0);
    ctx.restore();
  }
  function drawHandV(w, v, pass) {
    if (pass === 0) handPose(w);
    if (HANDV === 'a') drawHandA(v, pass); else if (HANDV === 'b') drawHandB(v, pass); else drawHandC(v, pass);
  }
  var RVB = { x0: -0.74, x1: 1.24, y0: -0.32, y1: 0.6 };      // Real: framed close on the part of the table where the task happens
  function drawReal(a) {
    var R0 = sceneRect(), RS = Math.min(R0.w / (RVB.x1 - RVB.x0), R0.h / (RVB.y1 - RVB.y0));
    var v0 = { S: RS, ox: R0.x + (R0.w - (RVB.x1 - RVB.x0) * RS) / 2 - RVB.x0 * RS, oy: R0.y + (R0.h - (RVB.y1 - RVB.y0) * RS) / 2 + RVB.y1 * RS };
    var f = { x: v0.ox + RVB.x0 * RS, y: v0.oy - RVB.y1 * RS, w: (RVB.x1 - RVB.x0) * RS, h: (RVB.y1 - RVB.y0) * RS };
    var v = { S: v0.S, ox: v0.ox + Math.sin(t * 1.3) * 1.5, oy: v0.oy + Math.sin(t * 0.9 + 1) * 1.2 }; // handheld
    ctx.save(); ctx.beginPath(); ctx.rect(f.x, f.y, f.w, f.h); ctx.clip();
    var gr = ctx.createLinearGradient(0, f.y, 0, f.y + f.h); gr.addColorStop(0, grey(0.2)); gr.addColorStop(1, grey(0.1));
    ctx.fillStyle = gr; ctx.fillRect(f.x, f.y, f.w, f.h);
    drawTable(v, 'real', 1);
    if (HANDV) drawHandV(realW, v, 0); // review drafts: what of the hand is behind the sponge, and its shadow on the table
    drawWorld(realW, v, 'real', 1);
    if (HANDV) drawHandV(realW, v, 1); else drawHand(realW, v);
    ctx.fillStyle = ctx.createPattern(grain(), 'repeat'); ctx.fillRect(f.x, f.y, f.w, f.h);
    var vg = ctx.createRadialGradient(f.x + f.w / 2, f.y + f.h / 2, f.h * 0.3, f.x + f.w / 2, f.y + f.h / 2, f.w * 0.65);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.55)'); ctx.fillStyle = vg; ctx.fillRect(f.x, f.y, f.w, f.h);
    ctx.restore();
    ctx.strokeStyle = white(0.4 * a); ctx.lineWidth = 1; ctx.strokeRect(f.x + 0.5, f.y + 0.5, f.w - 1, f.h - 1);
    // scrub bar: camera position along the clip
    var prog = (Math.sin(t * 0.6) + 1) / 2, by = Math.min(f.y + f.h + 10, H - 30);
    ctx.fillStyle = white(0.25 * a); ctx.fillRect(f.x, by, f.w, 2);
    ctx.fillStyle = white(0.9 * a); ctx.fillRect(f.x, by, f.w * prog, 2);
    ctx.fillStyle = white(0.75 * a); ctx.font = '500 11px ' + FONT; ctx.textAlign = 'left';
    ctx.fillText('video frame', f.x, by + 16);
    var sec = Math.floor(prog * 12), tc = '0:' + (sec < 10 ? '0' : '') + sec;
    ctx.fillText(tc, f.x + f.w - ctx.measureText(tc).width, by + 16);
  }

  /* --- Reconstruct: the camera path, then points on every surface of the same tabletop that fill in --- */
  var PT = null;
  function points() {
    if (PT) return PT;
    var w = rest(), L = [], i, j, k, r, c;
    function add(x, y, z, o) { L.push(x, y, z, o); }
    for (i = 0; i < 46; i++) for (j = 0; j < 12; j++) add(TL + (i + hash1(i * 7 + j)) / 46 * (TE - TL), 0, (j + hash1(i + j * 13)) / 12 * TD, 0);
    for (i = 0; i < 46; i++) add(TL + (i + 0.5) / 46 * (TE - TL), -TT * hash1(i), 0, 0);
    [[TL + 0.05, 0.04], [TE - 0.05, 0.04], [TL + 0.05, TD - 0.05], [TE - 0.05, TD - 0.05]].forEach(function (lg, n) { for (i = 0; i < 16; i++) add(lg[0] + (hash1(n * 31 + i) - 0.5) * 0.03, -TT - (i + hash1(i * 5 + n)) / 16 * (FL - TT), lg[1] + (hash1(n * 17 + i * 3) - 0.5) * 0.03, 4); }); // table legs
    for (i = 0; i < 9; i++) for (j = 0; j < 8; j++) {
      add(CX0 + (i + 0.5) / 9 * (CX1 - CX0), (j + 0.5) / 8 * CH, CZ0, 1);
      add(CX1, (j + 0.5) / 8 * CH, CZ0 + (i + 0.5) / 9 * (CZ1 - CZ0), 1);
    }
    for (i = 0; i < N; i++) add(w.cx[i], w.cy[i], w.cz[i], 2);
    for (r = 0; r < ROWS - 1; r++) for (c = 0; c < COLS - 1; c++) { i = r * COLS + c; add((w.cx[i] + w.cx[i + COLS + 1]) / 2, (w.cy[i] + w.cy[i + COLS + 1]) / 2, (w.cz[i] + w.cz[i + COLS + 1]) / 2, 2); }
    for (i = 0; i < 12; i++) for (j = 0; j < 5; j++) { add(SX0 + (i + 0.5) / 12 * SPW, (j + 0.5) / 5 * SPH, SZ0, 3); add(SX0 + (i + 0.5) / 12 * SPW, SPH, SZ0 + (j + 0.5) / 5 * SZD, 3); }
    for (j = 0; j < 5; j++) for (i = 0; i < 4; i++) add(SX0 + SPW, (i + 0.5) / 4 * SPH, SZ0 + (j + 0.5) / 5 * SZD, 3);
    for (k = 0; k < NB; k++) for (j = 0; j < 7; j++) { var th = j / 7 * 6.283; add(w.bx[k] + Math.cos(th) * BR * 0.8, BR + Math.sin(th) * BR * 0.8, w.bz[k] - BR * 0.5, 5); }
    var n = L.length / 4;
    PT = { n: n, d: L, rev: new Float32Array(n), nx: new Float32Array(n), ny: new Float32Array(n) };
    for (i = 0; i < n; i++) { // revealed as the camera passes over them (left to right), with a little noise
      PT.rev[i] = Math.max(0, Math.min(3, (L[i * 4] - TL) / (1.4 - TL) * 2.8 + (hash1(i * 1.7) - 0.5) * 0.6));
      PT.nx[i] = hash1(i * 2.3) - 0.5; PT.ny[i] = hash1(i * 3.1) - 0.5;
    }
    return PT;
  }
  var CAMS = 9;
  function camPos(q, o) { var u = q / (CAMS - 1); o[0] = -1.3 + 2.4 * u; o[1] = 0.98 + 0.06 * Math.sin(u * 3.1); o[2] = -0.05; }
  var OBJ_GREY = [0.55, 0.45, 0.95, 0.75, 0.3, 1];
  function drawRecon(a) {
    var v = fitView(sceneRect()), T = reduce ? 10 : stageT, pt = points(), i, q, cp = [0, 0, 0];
    var prog = Math.min(1, T / 3), fill = sm((T - 3.4) / 1.6), lab = sm((T - 5.2) / 0.8);
    // camera path (dashed) and the cameras seen so far, each a small frustum looking at the table
    ctx.setLineDash([3, 4]); ctx.strokeStyle = white(0.35 * a); ctx.lineWidth = 1; ctx.beginPath();
    for (q = 0; q <= 40; q++) { camPos(q / 40 * (CAMS - 1), cp); P(v, cp[0], cp[1], cp[2]); if (q) ctx.lineTo(PXv, PYv); else ctx.moveTo(PXv, PYv); }
    ctx.stroke(); ctx.setLineDash([]);
    for (q = 0; q < CAMS; q++) {
      if (q / (CAMS - 1) > prog + 1e-6) break;
      camPos(q, cp); var tx = 0.0 + (cp[0] - 0) * 0.3 - cp[0], ty = 0.1 - cp[1], tz = 0.35 - cp[2], tl = Math.hypot(tx, ty, tz), s = 0.1;
      var bx = cp[0] + tx / tl * s, by = cp[1] + ty / tl * s, bz = cp[2] + tz / tl * s;
      P(v, cp[0], cp[1], cp[2]); var ax = PXv, ay = PYv;
      ctx.strokeStyle = white((q === Math.round(prog * (CAMS - 1)) && prog < 1 ? 1 : 0.55) * a); ctx.lineWidth = 1; ctx.beginPath();
      var cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]], first = null;
      for (var m = 0; m < 4; m++) { P(v, bx + cs[m][0] * 0.03, by + cs[m][1] * 0.02, bz); ctx.moveTo(ax, ay); ctx.lineTo(PXv, PYv); }
      for (m = 0; m <= 4; m++) { P(v, bx + cs[m % 4][0] * 0.03, by + cs[m % 4][1] * 0.02, bz); if (m) ctx.lineTo(PXv, PYv); else ctx.moveTo(PXv, PYv); }
      ctx.stroke();
    }
    // the points: noisy as they first appear, then settling; then grown into overlapping splats so the scene fills in
    var shown = 0, d = pt.d, rad = 1.2 + (0.02 * v.S - 1.2) * fill;
    for (i = 0; i < pt.n; i++) {
      var age = T - pt.rev[i]; if (age < 0) continue; shown++;
      var nz = 0.05 * (1 - sm(age / 1.4)), x = d[i * 4] + pt.nx[i] * nz, y = d[i * 4 + 1] + pt.ny[i] * nz, z = d[i * 4 + 2];
      P(v, x, y, z);
      var depth = Math.max(0, Math.min(1, z / 1.4)), g = OBJ_GREY[d[i * 4 + 3]] * (1 - 0.35 * depth);
      ctx.fillStyle = white((0.9 - 0.45 * fill) * g * a * Math.min(1, age * 3));
      if (rad < 2.5) ctx.fillRect(PXv - rad / 2, PYv - rad / 2, rad, rad);
      else { ctx.beginPath(); ctx.arc(PXv, PYv, rad, 0, 6.283); ctx.fill(); }
    }
    // each object separated with its own physical model
    if (lab > 0) {
      var w = rest(), narrow = W < 520;
      var tags = [[CX0 + 0.08, CH + 0.03, CZ0, narrow ? 'cloth' : 'cloth · cloth model', -0.1, 0.26], [CX1, CH * 0.35, CZ0 + 0.1, narrow ? 'crate' : 'crate · rigid', 0.18, -0.2],
        [SX0 + SPW * 0.5, SPH, SZ0 + 0.1, narrow ? 'sponge' : 'sponge · soft body', 0.05, 0.3], [w.bx[6], BR * 2, w.bz[6], narrow ? 'beads' : 'beads · particles', 0.22, 0.24], [TL + 0.3, 0, 0.02, narrow ? 'table' : 'table · static', 0.0, -0.2]];
      ctx.font = '500 ' + (narrow ? 10.5 : 12) + 'px ' + FONT; ctx.textAlign = 'left';
      tags.forEach(function (tg) {
        P(v, tg[0], tg[1], tg[2]); var x0 = PXv, y0 = PYv, x1 = x0 + tg[4] * v.S, y1 = y0 - tg[5] * v.S;
        ctx.strokeStyle = white(0.7 * a * lab); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        ctx.fillStyle = white(a * lab); ctx.beginPath(); ctx.arc(x0, y0, 2.2, 0, 6.283); ctx.fill();
        ctx.fillText(tg[3], x1 + 4, y1 + (tg[5] > 0 ? -3 : 12));
      });
    }
    var narrow2 = W < 520, x = 16, y = statsTop() + 12, lh = narrow2 ? 14 : 16;
    ctx.font = '500 ' + (narrow2 ? 10.5 : 12) + 'px ' + FONT; ctx.fillStyle = white(0.85 * a); ctx.textAlign = 'left';
    ctx.fillText('camera path · ' + Math.min(CAMS, 1 + Math.floor(prog * (CAMS - 1) + 1e-6)) + ' of ' + CAMS + ' views', x, y);
    ctx.fillText(shown + ' points' + (fill > 0.5 ? ', grown into splats' : ''), x, y + lh);
    if (lab > 0.5) ctx.fillText('5 objects, each with a physical model', x, y + lh * 2);
  }

  /* --- Simulate --- */
  var simW = makeWorld(), simStat = { c: 0, s: 0, cm: 0, sm: 0, off: 0, tt: 1 };
  var PHASES = ['lift the cloth off the crate', 'pick up the sponge', 'wipe the beads off the table'];
  var simPrevT = 0;
  function drawSim(a) {
    var v = fitView(sceneRect()), w = simW;
    a *= Math.min(1, w.t / 0.35, Math.max(0, SIMLEN - w.t) / 0.35);
    var rs = w.t < simPrevT; simPrevT = w.t; // the run restarted since the last frame: the robot starts again from its start pose
    var g1 = window.KLG1 && KLG1.ensure(), fb = !g1 && !(window.KLG1 && !KLG1.failed()); // fb: no model (no WebGL2 or the files failed): the line-drawn robot
    drawFloor(v, 'sim', a);
    if (g1) { KLG1.pose([{ key: 'sim', reset: rs, walk: true, iters: 4, bx: w.base, bz: BZ, floor: -FL, A: w.gA, B: w.gB, closedA: w.closedA, closedB: w.closedB, restA: w.gA[3] || 0, restB: w.gB[3] || 0, downA: w.downA || 0, downB: w.downB || 0, upB: w.upB || 0, lean: w.lean || 0, v: v, clip: sceneRect(), alpha: a, lod: false }]); KLG1.draw(ctx, W, H, dpr, 'back'); }
    else if (fb) drawRobotBody(v, a, w.base);
    drawTable(v, 'sim', a, true);
    drawWorld(w, v, 'sim', a);
    var spread = w.spHeld ? SPW / 2 * w.sq + 0.006 : 0;
    if (g1) { frontPassBehindCrate([v]); if (w.upB > 0.05) clothOverHand(w, v, a); }
    else if (fb) { drawArm(v, shoulder(w, -1), w.gA, w.closedA, 0, a, -1); drawArm(v, shoulder(w, 1), w.gB, w.closedB, spread, a, 1); }
    // readouts refresh a few times a second so they can be read
    simStat.tt += 1 / 60;
    if (simStat.tt > 0.25) { simStat.tt = 0; simStat.c = w.cMax; simStat.s = w.sMax; simStat.off = w.off; }
    drawLegend(v, a);
    drawSimText(a);
  }
  function drawLegend(v, a) {
    var R = sceneRect(), narrow = W < 520, half = (R.w - 8) / 2, bw = narrow ? Math.min(90, half - 62) : 110, x1 = R.x + R.w - 4, x0 = x1 - bw, y = R.y + 8, k;
    ctx.font = '500 ' + (narrow ? 10 : 11) + 'px ' + FONT;
    [['cloth ε', simStat.c, CMAX], ['sponge ε', simStat.s, SMAXS]].forEach(function (row, n) {
      var yy = y + n * 34;
      if (narrow) { yy = R.y - legendH() + 26; x1 = R.x + (n + 1) * half + n * 8 - 4; x0 = x1 - bw; } // phones: side by side in the strip above the scene
      for (k = 0; k < bw; k++) { ctx.fillStyle = heat(k / bw, a); ctx.fillRect(x0 + k, yy, 1.2, 8); }
      ctx.strokeStyle = white(0.5 * a); ctx.lineWidth = 1; ctx.strokeRect(x0 - 0.5, yy - 0.5, bw + 1, 9);
      ctx.fillStyle = white(0.85 * a); ctx.textAlign = 'right'; ctx.fillText(row[0], x0 - 8, yy + 8);
      ctx.textAlign = 'left'; ctx.fillStyle = white(0.7 * a); ctx.fillText('0', x0, yy + 21);
      ctx.textAlign = 'right'; ctx.fillText(Math.round(row[2] * 100) + ' %', x1, yy + 21);
      var mx = x0 + Math.min(1, row[1] / row[2]) * bw; // live maximum, marked on the scale
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(mx, yy - 1); ctx.lineTo(mx - 4, yy - 6); ctx.lineTo(mx + 4, yy - 6); ctx.closePath(); ctx.fill();
    });
    ctx.textAlign = 'left';
  }
  function drawSimText(a) {
    var R = sceneRect(), narrow = W < 520, ph = simPhase(simW.t), x = 16, y = statsTop() + 12, lh = narrow ? 14 : 16, k;
    // the story, with the running step in white
    ctx.font = '500 ' + (narrow ? 10.5 : 12) + 'px ' + FONT; ctx.textAlign = 'left';
    var cx = R.x + 4, cy = narrow ? R.y - legendH() + 12 : R.y + 12;
    if (narrow) { ctx.fillStyle = white(0.95 * a); ctx.fillText(ph < 0 ? 'the scene at rest' : ph > 2 ? 'done: beads off the table' : (ph + 1) + '/3 · ' + PHASES[ph], cx, cy); }
    else for (k = 0; k < 3; k++) {
      var s = (k + 1) + '  ' + PHASES[k];
      ctx.fillStyle = k === ph ? '#fff' : white(0.45 * a); ctx.fillText(s, cx, cy + k * 16);
    }
    ctx.fillStyle = white(0.85 * a);
    ctx.fillText('cloth ' + N + ' nodes · sponge ' + SN + ' nodes · ' + NB + ' beads · crate and table rigid', x, y);
    ctx.fillText('Verlet · Δt = 1/120 s · ' + ITER + ' constraint passes', x, y + lh);
    ctx.fillStyle = '#fff';
    ctx.fillText('cloth ε max ' + (simStat.c * 100).toFixed(2) + ' %  ·  sponge ε max ' + (simStat.s * 100).toFixed(1) + ' %  ·  beads off ' + simStat.off + '/' + NB, x, y + lh * 2);
    if (narrow) return;
    ctx.fillStyle = white(0.6 * a); ctx.textAlign = 'right';
    ctx.fillText('x(t+Δt) = 2x(t) − x(t−Δt) + gΔt²', W - 20, H - 14);
    ctx.textAlign = 'left';
  }

  /* --- Train: six copies of the same scene, same camera, framed on the robot and the crate --- */
  function panelLayout() {
    var cols = W > 520 ? 3 : 2, rows = cols === 3 ? 2 : 3;
    var pad = W > 520 ? 18 : 10, top = Math.max(hudAbove() ? 16 : 52, hudBottom() + 10), bot = (railedNow() ? 30 : 0) + 30;
    var pw = (W - pad * (cols + 1)) / cols, ph = (H - top - bot - pad * (rows - 1)) / rows;
    return { cols: cols, rows: rows, pad: pad, top: top, pw: pw, ph: ph };
  }
  function panelRect(k, P2) {
    var c = k % P2.cols, r = (k / P2.cols) | 0;
    return { x: P2.pad + c * (P2.pw + P2.pad), y: P2.top + r * (P2.ph + P2.pad), w: P2.pw, h: P2.ph };
  }
  var VBT = { x0: -1.56, x1: 0.3, y0: -0.16, y1: 1.12 };
  function drawTrain(a) {
    var P2 = panelLayout(), k, save = { x0: VB.x0, x1: VB.x1, y0: VB.y0, y1: VB.y1 };
    VB.x0 = VBT.x0; VB.x1 = VBT.x1; VB.y0 = VBT.y0; VB.y1 = VBT.y1; VB.train = true;
    var g1 = window.KLG1 && KLG1.ensure(), fb = !g1 && !(window.KLG1 && !KLG1.failed()), rb = [], vs = [];
    for (k = 0; k < NENV; k++) {
      var L0 = panelRect(k, P2), e0 = envs[k], fs0 = L0.w < 170 ? 10.5 : 12, top0 = fs0 + 12;
      if (!e0.ep) envReset(e0, k);
      vs.push(fitView({ x: L0.x + 2, y: L0.y + top0, w: L0.w - 4, h: L0.h - top0 - 2 }));
      rb.push({ key: 'env' + k, walk: true, iters: 5, bx: e0.base, bz: BZ, floor: -FL, A: e0.gA, B: e0.gB, closedA: e0.closedA, closedB: e0.closedB, restA: e0.restA || 0, restB: e0.restB || 0, downA: e0.down || 0, downB: e0.down || 0, v: vs[k], clip: { x: L0.x, y: L0.y + top0 - 2, w: L0.w, h: L0.h - top0 + 2 }, alpha: a, lod: true });
    }
    for (k = 0; k < NENV; k++) { var Lf = panelRect(k, P2); ctx.save(); ctx.beginPath(); ctx.rect(Lf.x, Lf.y, Lf.w, Lf.h); ctx.clip(); drawFloor(vs[k], 'train', a); ctx.restore(); }
    if (g1) { KLG1.pose(rb); KLG1.draw(ctx, W, H, dpr, 'back'); }
    for (k = 0; k < NENV; k++) {
      var L = panelRect(k, P2), e = envs[k], fs = L.w < 170 ? 10.5 : 12, top = fs + 12, v = vs[k];
      ctx.strokeStyle = white(0.22 * a); ctx.lineWidth = 1; ctx.strokeRect(L.x, L.y, L.w, L.h);
      ctx.save(); ctx.beginPath(); ctx.rect(L.x, L.y, L.w, L.h); ctx.clip();
      if (fb) drawRobotBody(v, a, e.base);
      drawTable(v, 'train', a, true);
      // place zone: the free table beside the crate
      ctx.setLineDash([3, 4]); ctx.strokeStyle = white(0.35 * a); ctx.lineWidth = 1; ctx.beginPath();
      P(v, TL + 0.04, 0, 0.02); ctx.moveTo(PXv, PYv); P(v, CX0 - 0.03, 0, 0.02); ctx.lineTo(PXv, PYv); ctx.stroke(); ctx.setLineDash([]);
      drawWorld(e, v, 'train', a);
      if (fb) { drawArm(v, shoulder(e, -1), e.gA, e.closedA, 0, a, -1); drawArm(v, shoulder(e, 1), e.gB, e.closedB, 0, a, 1); }
      ctx.restore();
      ctx.fillStyle = white(0.85); ctx.textAlign = 'left'; // labels at full strength from the first frame (AA on the dark panel)
      ctx.font = '500 ' + fs + 'px ' + FONT;
      var tag = 'env ' + (k + 1) + ' · episode ' + e.ep;
      if (ctx.measureText(tag + ' · placed').width > L.w - 16) tag = 'env ' + (k + 1) + ' · ep ' + e.ep;
      ctx.fillText(tag, L.x + 8, L.y + fs + 5);
      if (e.res) {
        var w0 = ctx.measureText(tag).width;
        ctx.font = (e.res === 'placed' ? '500 ' : '700 ') + fs + 'px ' + FONT;
        ctx.fillStyle = white(e.res === 'placed' ? 0.7 : 1);
        ctx.fillText(' · ' + e.res, L.x + 8 + w0, L.y + fs + 5);
      }
    }
    if (g1) frontPassBehindCrate(vs);
    VB.x0 = save.x0; VB.x1 = save.x1; VB.y0 = save.y0; VB.y1 = save.y1; VB.train = false;
  }

  /* --- loop --- */
  function update(dt) {
    t += dt; stageT += dt;
    if (stage === 0) stepReal(realW);
    else if (stage === 2) stepSim(simW);
    else if (stage === 3) for (var k = 0; k < NENV; k++) envStep(envs[k], k);
  }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    var a = reduce ? 1 : Math.min(1, stageT / 0.6); // fade-in on a stage change
    if (stage === 0) drawReal(a);
    else if (stage === 1) drawRecon(a);
    else if (stage === 2) drawSim(a);
    else if (stage === 3) drawTrain(a);
  }
  function drawStatic() {
    if (!W) return;
    if (stage === 0) { if (CAPT >= 0) capReal(CAPT); else realStill(realW); } // still frame: the hand part-way through the second stroke
    else if (stage === 2) { // still frame: part-way through the wipe
      resetWorld(simW);
      for (var s = 0; s < 640; s++) stepSim(simW);
      simStat.tt = 1;
    } else if (stage === 3) { // still frame: each copy part-way through an episode
      for (var k = 0; k < NENV; k++) { var e = envs[k]; e.ep = 0; e.t = 0; e.res = ''; envStep(e, k); }
    }
    stageT = 10; draw();
  }
  function setStage(s) {
    if (s === stage) return;
    var prev = stage;
    stage = s; stageT = 0;
    if (s >= 1 && window.KLG1) KLG1.ensure(); // start fetching the robot model while Reconstruct is on screen
    labelEl.textContent = LABELS[s];
    hintEl.textContent = HINTS[s];
    railEls.forEach(function (el, i) { el.classList.toggle('on', i === s); });
    steps.forEach(function (el) { el.classList.toggle('active', +el.getAttribute('data-stage') === s); });
    idxEls.forEach(function (el) { var on = +el.getAttribute('data-go') === s; el.classList.toggle('on', on); el.setAttribute('aria-current', on ? 'step' : 'false'); });
    if (s === 0 && prev !== 0) resetWorld(realW);
    if (s === 2 && prev !== 2) { resetWorld(simW); simStat.tt = 1; }
    if (reduce || !running) drawStatic();
  }
  if (window.KLG1) KLG1.onReady(function () { if (reduce || !running) drawStatic(); }); // still frames redraw once the robot model has loaded
  var last = 0, raf = 0;
  var CAP = /[?&]cap\b/.test(location.search), CAPT = -1; // review capture: window.__klReal(time) renders the Real stage at that moment
  function capReal(time) { resetWorld(realW); realKeys(); while (realW.t + 1 / 60 <= time) stepReal(realW); t = time; }
  if (CAP) window.__klReal = function (time) { CAPT = time; setStage(0); capReal(time); stageT = 10; draw(); return realKeys().end; };
  function frame(now) {
    raf = 0;
    if (CAP || !visible || document.hidden) { running = false; return; }
    last = now;
    update(1 / 60); draw();
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (reduce || raf) return;
    running = true; last = performance.now();
    raf = requestAnimationFrame(frame);
  }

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
