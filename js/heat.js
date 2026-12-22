/* Kinetra Labs: chart A's six coupled-solver scenes in 3D (WebGL2, no dependencies).
   Smooth per-vertex heat colour on the site's shared scale (js/plasma.js), lambert + rim light, isolines,
   faint mesh lines and a soft contact shadow. On entering view each scene "converges" (a coarse, noisy
   field refines to the result in about 1.3 s), then the phenomenon runs; the camera barely moves.
   The marker on each card's colour scale follows the field's current peak. No pointer interaction.
   Only on-screen canvases render; prefers-reduced-motion draws one converged still frame.
   Without JS or WebGL2 the 2D SVG drawing in each card stays. */
(function () {
  'use strict';
  var H = window.KLHeat, reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var canvases = [].slice.call(document.querySelectorAll('canvas[data-heat]'));
  if (!H || !canvases.length || !window.requestAnimationFrame) return;
  var LUT = H.lut;
  function cmap(s) { var c = H.rgb(s); return [c[0] / 255, c[1] / 255, c[2] / 255]; }
  var probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) return;
  // until a card's scene is built (when the card comes near), its 2D drawing holds the scene's box, so building it
  // does not change the card's height and push the page while it scrolls (anchor jumps landed hundreds of px off)
  canvases.forEach(function (cv) { var f = cv.closest('.solver'); if (f) f.classList.add('gl-wait'); });

  /* ---------- math ---------- */
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function sstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function norm(a) { var l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  var TAU = Math.PI * 2;
  var SUPP = [0.5, 0.5, 0.49], INK = [0.11, 0.11, 0.11], STEEL = [0.30, 0.30, 0.30], PALE = [0.90, 0.90, 0.88], SIDE = [0.62, 0.62, 0.6];

  /* ---------- geometry builders: tri data = pos3 nrm3 s g2 col3 flag (13 floats) ---------- */
  function Out() { return { tri: [], sph: [], pts: [], lin: [], shadow: [], peak: 0 }; }
  /* grid surface P(u,v) with value S(u,v). o: col (solid), cull, deco(0 = no iso/mesh lines), gs */
  function grid(out, nu, nv, P, S, o) {
    o = o || {};
    var V = [], N = [], Sv = [], i, j, NU = nu + 1;
    for (j = 0; j <= nv; j++) for (i = 0; i <= nu; i++) { V.push(P(i / nu, j / nv)); Sv.push(S ? S(i / nu, j / nv) : 0); }
    for (j = 0; j <= nv; j++) for (i = 0; i <= nu; i++) {
      var du = sub(V[j * NU + Math.min(i + 1, nu)], V[j * NU + Math.max(i - 1, 0)]);
      var dv = sub(V[Math.min(j + 1, nv) * NU + i], V[Math.max(j - 1, 0) * NU + i]);
      var n = o.nrm || norm(cross(du, dv));
      N.push(o.flip ? [-n[0], -n[1], -n[2]] : n);
    }
    var gs = o.gs || [nu, nv], col = o.col || [-1, -1, -1];
    var flag = (o.cull ? 1 : 0) + (o.col || o.deco === 0 ? 2 : 0), T = out.tri;
    function vtx(i, j) {
      var q = j * NU + i, p = V[q], nn = N[q];
      T.push(p[0], p[1], p[2], nn[0], nn[1], nn[2], Sv[q], i / nu * gs[0], j / nv * gs[1], col[0], col[1], col[2], flag);
    }
    for (j = 0; j < nv; j++) for (i = 0; i < nu; i++) { vtx(i, j); vtx(i + 1, j); vtx(i + 1, j + 1); vtx(i, j); vtx(i + 1, j + 1); vtx(i, j + 1); }
  }
  function quad(out, a, b, c, d, col) {
    var qn = norm(cross(sub(c, a), sub(d, b)));
    grid(out, 1, 1, function (u, v) {
      var p = [], q = 0;
      for (q = 0; q < 3; q++) p.push((a[q] * (1 - u) + b[q] * u) * (1 - v) + (d[q] * (1 - u) + c[q] * u) * v);
      return p;
    }, null, { col: col, nrm: qn });
  }
  function box(out, x0, x1, y0, y1, z0, z1, col, xf) {
    var P = function (x, y, z) { var p = [x, y, z]; return xf ? xf(p) : p; };
    quad(out, P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1), col);
    quad(out, P(x1, y0, z0), P(x0, y0, z0), P(x0, y1, z0), P(x1, y1, z0), col);
    quad(out, P(x0, y1, z1), P(x1, y1, z1), P(x1, y1, z0), P(x0, y1, z0), col);
    quad(out, P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1), col);
    quad(out, P(x1, y0, z1), P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), col);
    quad(out, P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0), col);
  }
  /* a strip extruded along z between two 2D polylines; sFn(i, d) with d 0 (bot) .. 1 (top) */
  function strip(out, top, bot, sFn, z0, z1, nz, nt) {
    var n = top.length - 1;
    nz = nz || 6; nt = nt || 4;
    function at(i, d) { return [bot[i][0] + (top[i][0] - bot[i][0]) * d, bot[i][1] + (top[i][1] - bot[i][1]) * d]; }
    function I(u) { return Math.round(u * n); }
    grid(out, n, nz, function (u, v) { var p = top[I(u)]; return [p[0], p[1], z0 + (z1 - z0) * v]; }, function (u) { return sFn(I(u), 1); }, { gs: [n, nz] });
    grid(out, n, nz, function (u, v) { var p = bot[I(u)]; return [p[0], p[1], z1 - (z1 - z0) * v]; }, function (u) { return sFn(I(u), 0); }, { gs: [n, nz] });
    grid(out, n, nt, function (u, v) { var p = at(I(u), v); return [p[0], p[1], z1]; }, function (u, v) { return sFn(I(u), v); }, { gs: [n, nt] });
    grid(out, n, nt, function (u, v) { var p = at(I(u), 1 - v); return [p[0], p[1], z0]; }, function (u, v) { return sFn(I(u), 1 - v); }, { gs: [n, nt] });
    [0, n].forEach(function (e) {
      grid(out, nt, nz, function (u, v) { var p = at(e, u); return [p[0], p[1], z0 + (z1 - z0) * v]; }, function (u) { return sFn(e, u); }, { gs: [nt, nz] });
    });
  }
  /* a short cylinder along z (pin) and a cylinder between two points in the z = 0 plane (rod) */
  function rod(out, c, r, hz, col) {
    grid(out, 16, 1, function (u, v) { var th = TAU * u; return [c[0] + r * Math.cos(th), c[1] + r * Math.sin(th), -hz + 2 * hz * v]; }, null, { col: col });
    grid(out, 16, 1, function (u, v) { var th = TAU * u; return [c[0] + r * v * Math.cos(th), c[1] + r * v * Math.sin(th), hz]; }, null, { col: col });
  }
  function tube(out, A, B, r, col) {
    var d = norm(sub(B, A)), n1 = norm(cross(d, [0, 0, 1])), n2 = cross(d, n1);
    grid(out, 12, 1, function (u, v) { var th = TAU * u, cs = Math.cos(th) * r, sn = Math.sin(th) * r;
      return [A[0] + (B[0] - A[0]) * v + n1[0] * cs + n2[0] * sn, A[1] + (B[1] - A[1]) * v + n1[1] * cs + n2[1] * sn, A[2] + (B[2] - A[2]) * v + n1[2] * cs + n2[2] * sn]; }, null, { col: col });
  }
  function sph(out, p, r, s) { out.sph.push(p[0], p[1], p[2], r, s); if (s > out.peak) out.peak = s; }
  /* points: size < 0 = white dot with a dark ring */
  function pt(out, p, size, rgba) { out.pts.push(p[0], p[1], p[2], size, rgba[0], rgba[1], rgba[2], rgba[3]); }
  function polyline(out, P, rgba) {
    for (var i = 0; i < P.length - 1; i++) out.lin.push(P[i][0], P[i][1], P[i][2], rgba[0], rgba[1], rgba[2], rgba[3], 0, 0, P[i + 1][0], P[i + 1][1], P[i + 1][2], rgba[0], rgba[1], rgba[2], rgba[3], 0, 0);
  }

  /* ---------- scenes ---------- */
  var SCENES = {
    /* Grinding mill: the drum turns, the charge circulates (up the shell, down the surface) and
       a few balls cascade onto the toe. Balls by contact force, liner by wear. */
    mill: function () {
      var R = 1, Z0 = -0.7, Z1 = 0.7, toe = -2.3, sh = 0.25, rb = 0.068, v = 0.27, wr = 0.35;
      function wear(th) {
        var d = Math.atan2(Math.sin(th - toe), Math.cos(th - toe));
        var inC = 0.06 + 0.26 * sstep(toe - 0.35, toe - 0.05, th) * (1 - sstep(sh - 0.1, sh + 0.2, th));
        return clamp(inC + 0.72 * Math.exp(-d * d / 0.18), 0, 1);
      }
      var Rc = 0.9 - rb, T = [Rc * Math.cos(toe), Rc * Math.sin(toe)], S = [Rc * Math.cos(sh), Rc * Math.sin(sh)];
      var poly = [], k, nA = 48;
      for (k = 0; k <= nA; k++) { var th = toe + (sh - toe) * k / nA; poly.push([Rc * Math.cos(th), Rc * Math.sin(th), 1]); }
      for (k = 1; k < 12; k++) poly.push([S[0] + (T[0] - S[0]) * k / 12, S[1] + (T[1] - S[1]) * k / 12, 2]);
      var G = [0, 0]; poly.forEach(function (p) { G[0] += p[0] / poly.length; G[1] += p[1] / poly.length; });
      var loops = [1, 0.8, 0.6, 0.4, 0.2].map(function (q) {
        var P = poly.map(function (p) { return [G[0] + (p[0] - G[0]) * q, G[1] + (p[1] - G[1]) * q, p[2]]; });
        var tau = [0], tot = 0;
        for (var i = 0; i < P.length; i++) {
          var a = P[i], b = P[(i + 1) % P.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          tot += l / (v * (a[2] === 2 || b[2] === 2 ? 2.2 : 1)); tau.push(tot);
        }
        return { P: P, tau: tau, T: tot, n: Math.max(2, Math.floor(tot * v / (2.15 * rb))) };
      });
      function onLoop(L, tt) {
        tt = ((tt % L.T) + L.T) % L.T;
        var i = 0; while (L.tau[i + 1] < tt) i++;
        var f = (tt - L.tau[i]) / (L.tau[i + 1] - L.tau[i]), a = L.P[i], b = L.P[(i + 1) % L.P.length];
        return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      }
      function force(x, y) {
        var side = (S[0] - T[0]) * (y - T[1]) - (S[1] - T[1]) * (x - T[0]);
        var dt = Math.hypot(x - T[0], y - T[1]), depth = Math.max(0, -side / Math.hypot(S[0] - T[0], S[1] - T[1]));
        return clamp(0.1 + 0.72 * Math.exp(-dt * dt / 0.28) + 0.35 * depth, 0, 1);
      }
      return {
        cam: { t: [0, -0.05, 0], d: 4.2, pitch: 0.12, yaw: 0.2 }, still: 3, mirror: 1,
        stat: function (out) {
          grid(out, 72, 4, function (u, v) { var th = -Math.PI + TAU * u; return [R * Math.cos(th), R * Math.sin(th), Z0 + (Z1 - Z0) * v]; },
            function (u) { return wear(-Math.PI + TAU * u); }, { cull: 1, gs: [36, 4] });
          for (var ring = 0; ring < 8; ring++) { // far wall: lit at the centre, darker towards the shell, faint ring lines
            var ra = R * ring / 8, rb2 = R * (ring + 1) / 8, sh = 0.88 - 0.2 * Math.pow((ring + 0.5) / 8, 1.6);
            grid(out, 72, 1, function (u, v) { var th = -Math.PI + TAU * u, r = ra + (rb2 - ra) * v; return [r * Math.cos(th), r * Math.sin(th), Z0]; }, null, { col: [sh, sh, sh - 0.02], flip: 1 });
            if (ring) { var rl = []; for (var kk = 0; kk <= 72; kk++) rl.push([ra * Math.cos(TAU * kk / 72), ra * Math.sin(TAU * kk / 72), Z0 + 0.002]); polyline(out, rl, [0, 0, 0, 0.07]); }
          }
          var rim = []; for (var k = 0; k <= 96; k++) rim.push([R * Math.cos(TAU * k / 96), R * Math.sin(TAU * k / 96), Z1]);
          polyline(out, rim, [0, 0, 0, 0.6]);
          var arc = [], a0r = -0.55, a1r = 0.75, Ra = R * 1.1; // direction of rotation (anticlockwise), as in the 2D drawing
          for (k = 0; k <= 24; k++) { var aa = a0r + (a1r - a0r) * k / 24; arc.push([Ra * Math.cos(aa), Ra * Math.sin(aa), Z1]); }
          polyline(out, arc, [0, 0, 0, 0.55]);
          var tipA = [Ra * Math.cos(a1r), Ra * Math.sin(a1r)], tg = [-Math.sin(a1r), Math.cos(a1r)], nr = [Math.cos(a1r), Math.sin(a1r)];
          polyline(out, [[tipA[0] - 0.09 * tg[0] + 0.05 * nr[0], tipA[1] - 0.09 * tg[1] + 0.05 * nr[1], Z1], [tipA[0], tipA[1], Z1], [tipA[0] - 0.09 * tg[0] - 0.05 * nr[0], tipA[1] - 0.09 * tg[1] - 0.05 * nr[1], Z1]], [0, 0, 0, 0.55]);
          out.shadow.push({ c: [0, -1.07, 0], rx: 1.05, rz: 0.85, a: 0.1 });
        },
        build: function (t, ld, out, eye) {
          var rot = t * wr, q, L, gain = 0.78 + 0.14 * Math.sin(TAU * t / 6.5);
          for (q = 0; q < 10; q++) {
            var th = rot + TAU * q / 10, w = 0.045, c = Math.cos(th), s = Math.sin(th), r0 = 0.985, r1 = 0.915;
            var p = function (r, o, z) { return [r * c - o * s, r * s + o * c, z]; };
            if (eye && (c * (eye[0] - c) + s * (eye[1] - s)) > 0) continue; // near side: hidden like the drum wall
            quad(out, p(r1, -w, Z1), p(r1, w, Z1), p(r1, w, Z0), p(r1, -w, Z0), INK);
            quad(out, p(r0, -w, Z1), p(r1, -w, Z1), p(r1, -w, Z0), p(r0, -w, Z0), INK);
            quad(out, p(r1, w, Z1), p(r0, w, Z1), p(r0, w, Z0), p(r1, w, Z0), INK);
            quad(out, p(r0, -w, Z1), p(r0, w, Z1), p(r1, w, Z1), p(r1, -w, Z1), STEEL);
          }
          var zs = [-0.5, -0.25, 0, 0.25, 0.5];
          for (q = 0; q < loops.length; q++) {
            L = loops[q];
            for (var zl = 0; zl < zs.length; zl++) for (var b = 0; b < L.n; b++) {
              var xy = onLoop(L, (b + (zl % 2) * 0.5) / L.n * L.T + t);
              sph(out, [xy[0], xy[1], zs[zl]], rb, force(xy[0], xy[1]) * gain);
            }
          }
          for (b = 0; b < 10; b++) { // cascade from the shoulder onto the toe
            var u = (t * 0.3 + b / 10) % 1, x0 = S[0] - 0.1, y0 = S[1] + 0.02, x1 = T[0] + 0.2, y1 = T[1] + 0.22;
            var x = x0 + (x1 - x0) * u, y = y0 + (y1 - y0) * u + 0.42 * Math.sin(Math.PI * u) * (1 - u * 0.5);
            sph(out, [x, y, ((b * 7) % 5 - 2) * 0.22], rb, 0.1 + 0.6 * u * u);
          }
        }
      };
    },

    /* Excavator bucket: a slow cut and curl into the soil and back. Grains by contact force
       (highest at the cutting edge), shell by stress (towards the tooth), grains pushed aside. */
    bucket: function () {
      var r = 0.05, sp = 0.1, Zh = 0.42, C = [0.2, 0.8], RB = 0.56, a0 = -2.36, a1 = 0.1, n = 20;
      var tip0 = [C[0] + RB * Math.cos(a0), C[1] + RB * Math.sin(a0)], bed = [], heap = [], layer, x, z;
      for (layer = 0; layer < 7; layer++) {
        var y = r + layer * sp * 0.82;
        for (x = -1.7 + (layer % 2) * sp / 2; x < 1.7; x += sp) for (z = -0.5 + (layer % 2) * sp / 2; z <= 0.5; z += sp) {
          if (layer >= 2 && x > tip0[0] - 0.05) continue;
          if (layer >= 5 && x < tip0[0] - 0.5 + (layer - 5) * 0.2) continue; // heave piled up ahead of the teeth
          if (Math.hypot(x - C[0], y - C[1]) < RB + r && x > tip0[0] - 0.05) continue;
          var jh = Math.sin(x * 91.7 + z * 37.3 + layer * 5.1) * 43758.5; jh -= Math.floor(jh); // packing jitter
          var jz = Math.sin(x * 23.1 - z * 71.9 + layer * 2.7) * 9431.7; jz -= Math.floor(jz);
          if (z <= 0.03) bed.push([x + (jh - 0.5) * 0.04, y + (jh - 0.5) * 0.02 * layer, Math.min(0.03, z + (jz - 0.5) * 0.04), 0.82 + 0.3 * jz]); // section view: the near half of the bed is cut away
        }
      }
      var hx0 = tip0[0] + 0.08, hx1 = C[0] + 0.5, hrow = 0;
      for (var hy = C[1] - RB + r + 0.02; hy < C[1] + 0.3; hy += sp * 0.85, hrow++) for (var hx = hx0 + (hrow % 2) * sp / 2; hx < hx1; hx += sp) {
        if (Math.hypot(hx - C[0], hy - C[1]) > RB - r - 0.01) continue;
        var hu = (hx - hx0) / (hx1 - hx0), dome = tip0[1] + 0.3 + 0.2 * Math.sin(Math.PI * clamp(hu * 1.15, 0, 1)); // a rounded heap over the lip
        if (hy > dome) continue;
        for (var hz = -0.34 + (hrow % 2) * sp / 2; hz <= 0.03; hz += sp) {
          var hj = Math.sin(hx * 57.3 + hy * 19.1 + hz * 83.7) * 24634.6; hj -= Math.floor(hj);
          var hq = [hx + (hj - 0.5) * 0.035, hy + (hj - 0.5) * 0.02, Math.min(0.03, hz + (hj - 0.5) * 0.03)];
          heap.push([hq[0], hq[1], hq[2], Math.hypot(hq[0] - tip0[0], hq[1] - tip0[1]), 0.84 + 0.26 * ((hj * 7.3) % 1)]);
        }
      }
      var P = 9;
      return {
        cam: { t: [0, 0.35, 0], d: 4.2, pitch: 0.24, yaw: 0.26, zoom: 1.2 }, still: 2.25, mirror: 1, // still frame mid-cut, at full penetration
        stat: function (out) {
          grid(out, 1, 1, function (a, b) { return [-1.8 + 3.6 * a, -0.002, -0.6 + 0.66 * b]; }, null, { col: [1.02, 1.02, 1.0] }); // ground under the bed (section)
          polyline(out, [[-1.8, 0, 0.06], [1.8, 0, 0.06]], [0, 0, 0, 0.35]);
          out.shadow.push({ c: [0, 0, 0], rx: 1.95, rz: 0.78, a: 0.06 });
        },
        build: function (t, ld, out) {
          var p = 0.5 - 0.5 * Math.cos(TAU * t / P), dx = -0.13 * p, dy = -0.05 * Math.sin(Math.PI * p), ph = -0.28 * sstep(0.3, 1, p);
          var cph = Math.cos(ph), sph_ = Math.sin(ph);
          function xf(q) { var X = q[0] - C[0], Y = q[1] - C[1]; return [C[0] + X * cph - Y * sph_ + dx, C[1] + X * sph_ + Y * cph + dy, q[2]]; }
          var tip = xf([tip0[0], tip0[1], 0]), Cb = [C[0] + dx, C[1] + dy], pen = ld * (0.6 + 0.4 * Math.sin(Math.PI * p));
          bed.forEach(function (g) {
            var gx = g[0], gy = g[1], ddx = gx - Cb[0], ddy = gy - Cb[1], dist = Math.hypot(ddx, ddy), lim = RB + 0.045 + r;
            var ang = Math.atan2(ddy, ddx) - ph;
            if (dist < lim && ang < a1 + 0.1 && ang > a0 - 0.15) { gx = Cb[0] + ddx / dist * lim; gy = Cb[1] + ddy / dist * lim; }
            var d = Math.hypot(gx - tip[0], gy - tip[1]);
            sph(out, [gx, Math.max(r * g[3], gy), g[2]], r * g[3], clamp(0.08 + 0.84 * Math.pow(pen, 1.5) * Math.exp(-d * d / 0.16), 0, 1));
          });
          heap.forEach(function (g) { sph(out, xf(g), r * g[4], clamp(0.1 + 0.7 * pen * pen * Math.exp(-g[3] * g[3] / 0.12), 0, 1)); });
          var top = [], bot = [], ss = [];
          for (var i = 0; i <= n; i++) {
            var a = a0 + (a1 - a0) * i / n;
            var pt1 = xf([C[0] + RB * Math.cos(a), C[1] + RB * Math.sin(a), 0]), pt2 = xf([C[0] + (RB + 0.045) * Math.cos(a), C[1] + (RB + 0.045) * Math.sin(a), 0]);
            top.push(pt1); bot.push(pt2);
            ss.push(clamp(0.12 + 0.82 * Math.pow(1 - i / n, 0.8) * (0.35 + 0.65 * pen * pen), 0, 1)); // highest at the lip, falling off along the shell bottom toward the back wall
          }
          strip(out, top, bot, function (i, d) { return ss[i] * (0.9 + 0.1 * d); }, -Zh, 0.06, 4, 2);
          [0.062, -Zh - 0.002].forEach(function (zo) { polyline(out, bot.map(function (q) { return [q[0], q[1], zo]; }), [0, 0, 0, 0.7]); }); // outer edge of the shell, so it reads apart from the grains
          out.peak = Math.max(out.peak, Math.min(1, ss[0] + 0.04)); // the teeth (below) are the hottest point
          var tg = [Math.sin(a0), -Math.cos(a0)], nm = [Math.cos(a0), Math.sin(a0)];
          var toothC = cmap(Math.min(1, ss[0] + 0.04)); // the teeth carry the cutting load: the hottest point of the card
          [-0.32, -0.11].forEach(function (zt) { // teeth along the cutting edge
            box(out, -0.02, 0.15, 0, 0.045, zt - 0.04, zt + 0.04, toothC, function (q) {
              var w = 1 - 0.55 * clamp(q[0] / 0.15, 0, 1), y = q[1] * w;
              return xf([tip0[0] + q[0] * tg[0] + y * nm[0], tip0[1] + q[0] * tg[1] + y * nm[1], zt + (q[2] - zt) * w]);
            });
          });
          var e = [C[0] + RB * Math.cos(a1), C[1] + RB * Math.sin(a1)];
          box(out, e[0], e[0] + 0.05, e[1], e[1] + 0.42, -Zh, 0.06, INK, xf);
          box(out, e[0] - 0.05, e[0] + 0.65, e[1] + 0.36, e[1] + 0.48, -0.09, 0.09, SUPP, xf);
          rod(out, xf([e[0], e[1] + 0.42, 0]), 0.045, 0.14, INK); // pin
          var hA = xf([e[0] + 0.6, e[1] + 0.56, 0]), hB = xf([e[0] + 0.03, e[1] + 0.2, 0]);
          tube(out, hA, [hA[0] + (hB[0] - hA[0]) * 0.55, hA[1] + (hB[1] - hA[1]) * 0.55, 0], 0.035, SUPP); // hydraulic cylinder
          tube(out, [hA[0] + (hB[0] - hA[0]) * 0.5, hA[1] + (hB[1] - hA[1]) * 0.5, 0], hB, 0.018, [0.6, 0.6, 0.58]); // and its rod
          var side = [tip0]; for (i = 0; i <= n; i++) { var aa = a0 + (a1 - a0) * i / n; side.push([C[0] + RB * Math.cos(aa), C[1] + RB * Math.sin(aa)]); }
          side.push([e[0], e[1] + 0.42]);
          var cx = 0, cy = 0; side.forEach(function (q) { cx += q[0] / side.length; cy += q[1] / side.length; });
          grid(out, side.length - 1, 1, function (u, v) { var q = side[Math.round(u * (side.length - 1))]; return xf([cx + (q[0] - cx) * v, cy + (q[1] - cy) * v, -Zh]); }, null, { col: SIDE });
          polyline(out, side.concat([tip0]).map(function (q) { return xf([q[0], q[1], 0.061]); }), [0, 0, 0, 0.7]);
        }
      };
    },

    /* Grain pile on a plate held at both ends: the load cycles, the plate deflects and the
       bending stress is a parabola along the span (highest at mid-span, zero at the supports); zero on the neutral axis through the thickness. */
    plate: function () {
      var L = 1.45, h = 0.095, W = 0.5, n = 36, r = 0.075, sp = 0.16, K = 5, grains = [], P = 9;
      for (var k = 0; k < K; k++) {
        var half = 0.95 - k * 0.17, zh = Math.max(0, Math.min(W - r, 0.42 - k * 0.07));
        for (var gx = -half + (k % 2) * sp / 2; gx <= half + 1e-6; gx += sp) for (var gz = -zh + (k % 2) * sp / 2; gz <= zh + 1e-6; gz += sp)
          { // random packing: jittered positions, mixed radii, ragged flanks (angle of repose), flattened top
            var jh = Math.sin(gx * 61.3 + gz * 29.7 + k * 7.9) * 31871.3; jh -= Math.floor(jh);
            var j2 = (jh * 13.7) % 1, j3 = (jh * 41.3) % 1;
            if (Math.abs(gx) > half - sp * 0.6 && j3 < 0.35) continue;
            grains.push([gx + (jh - 0.5) * 0.05, k, gz + (j2 - 0.5) * 0.05, clamp((1 - k / K) * (1 - 0.65 * Math.abs(gx)) * 1.05, 0.05, 1), (j3 - 0.5) * 0.03, 0.8 + 0.32 * j2]);
          }
      }
      return {
        cam: { t: [0, 0.25, 0], d: 4.1, pitch: 0.27, yaw: 0.5, zoom: 1.22 }, still: 2.25,
        stat: function (out) { out.shadow.push({ c: [0, -0.25, 0], rx: 1.7, rz: 0.75, a: 0.08 }); },
        build: function (t, ld, out) {
          var q = ld * (0.8 + 0.2 * Math.sin(TAU * t / P)); // the pile stays on: the load swings 0.8-1.0 of its peak, never near unloaded
          function defl(x) { return -0.14 * q * Math.cos(Math.PI * x / (2 * L)); }
          function sig(x) { var u = x / L; return q * (1 - u * u); } // simply supported, spread load: the moment is a parabola, zero at the supports
          var top = [], bot = [], sg = [];
          for (var i = 0; i <= n; i++) { var x = -L + 2 * L * i / n, y = defl(x); top.push([x, y + h]); bot.push([x, y]); sg.push(sig(x)); }
          strip(out, top, bot, function (i, d) { return clamp(0.05 + 0.92 * sg[i] * Math.pow(Math.abs(2 * d - 1), 0.45), 0, 1); }, -W, W, 8, 6);
          out.peak = 0.05 + 0.92 * q;
          [-L + 0.08, L - 0.08].forEach(function (x) {
            var y = defl(x), A = [x, y - 0.005, W], Bp = [x - 0.11, -0.25, W], Cp = [x + 0.11, -0.25, W];
            var A2 = [x, y - 0.005, -W], B2 = [x - 0.11, -0.25, -W], C2 = [x + 0.11, -0.25, -W];
            if (x > 0) { // roller
              var rr = 0.065, cy0 = y - 0.005 - rr;
              grid(out, 20, 1, function (u, v) { var th = TAU * u; return [x + rr * Math.cos(th), cy0 + rr * Math.sin(th), W - 2 * W * v]; }, null, { col: SUPP });
              [W, -W].forEach(function (zc) { grid(out, 20, 1, function (u, v) { var th = TAU * u; return [x + rr * v * Math.cos(th), cy0 + rr * v * Math.sin(th), zc]; }, null, { col: SUPP }); });
              box(out, x - 0.11, x + 0.11, cy0 - rr - 0.035, cy0 - rr, -W, W, SUPP);
              return;
            }
            quad(out, A, A, Cp, Bp, SUPP); quad(out, A2, A2, B2, C2, SUPP);
            quad(out, A, A2, B2, Bp, SUPP); quad(out, Cp, C2, A2, A, SUPP);
          });
          grains.forEach(function (g) {
            var y = defl(g[0]) * (1 - g[1] * 0.06) + h + r * g[5] + g[1] * sp * 0.8 * (1 - 0.03 * q) + (g[1] ? g[4] : 0);
            sph(out, [g[0], y, g[2]], r * g[5], clamp(0.05 + g[3] * (0.35 + 0.65 * q), 0, 1));
          });
        }
      };
    },

    /* Laminar channel flow over a grain bed: flow speed on the back wall, tracers carried by the
       flow, grains rolling and hopping along the floor coloured by drag. */
    channel: function () {
      var X = 1.7, H = 1, Z = 0.45, i, j;
      function u(y) { var q = clamp(y / H, 0, 1); return 4 * q * (1 - q); }
      var seed = 7; function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
      var grains = [];
      for (i = 0; i < 26; i++) {
        var r = 0.05 + rnd() * 0.07, gx = rnd(), gz = -Z + 0.1 + rnd() * (2 * Z - 0.2), dr = clamp(Math.pow(u(r) / 0.45, 1.6), 0.05, 1);
        grains.push([r, gx, gz, dr, rnd()]);
      }
      var tr = [];
      for (j = 1; j < 8; j++) for (i = 0; i < 4; i++) tr.push([H * j / 8, -0.4 + i * 0.09 + (j % 2) * 0.04, (j * 0.37 + i * 0.29) % 1]);
      var Lx = 2 * X + 0.5;
      return {
        cam: { t: [0, 0.42, 0], d: 4.3, pitch: 0.26, yaw: 0.3, zoom: 1.28 }, still: 5, clipX: X, iso: 6,
        stat: function (out) {
          grid(out, 12, 4, function (a, b) { return [-X + 2 * X * a, 0, -Z + 2 * Z * b]; }, function () { return 0.03; }, { deco: 0 }); // the floor: no-slip, flow speed zero
          polyline(out, [[-X, 0, Z], [X, 0, Z]], [0, 0, 0, 0.45]);
          polyline(out, [[-X, H, -Z], [X, H, -Z]], [0, 0, 0, 0.35]);
          out.shadow.push({ c: [0, -0.002, 0], rx: 1.95, rz: 0.62, a: 0.05 });
        },
        build: function (t, ld, out) {
          var G = 0.8 + 0.14 * Math.sin(TAU * t / 7) * ld + 0.02; // pulsating inflow
          grains.forEach(function (g) {
            var vg = (0.05 + 0.2 * g[3]) * ld, x = -X - 0.25 + ((g[1] * Lx + vg * t) % Lx);
            var hop = g[3] > 0.55 ? 0.07 * g[3] * Math.pow(Math.max(0, Math.sin(TAU * (t * 0.25 + g[4]))), 2) : 0;
            var ends = sstep(X + 0.02, X - 0.3, Math.abs(x));
            if (ends > 0.02) out.shadow.push({ c: [x, 0.003, g[2]], rx: g[0] * 1.5 * ends, rz: g[0] * 1.2 * ends, a: 0.28 * ends });
            sph(out, [x, g[0] * ends + hop, g[2]], g[0] * ends, clamp(g[3] * (0.85 + 0.15 * ld) * G / 0.94 + hop * 1.2, 0, 1));
          });
          tr.forEach(function (q) {
            var s = u(q[0]), x = -X - 0.2 + ((q[2] * Lx + t * 0.28 * (0.2 + s)) % Lx);
            for (var k = 0; k < 4; k++) { // tracers fade in at the inlet and out at the outlet: never drawn outside the field
              var xk = x - k * 0.05 * (0.4 + s), fe = sstep(0.15, 0.5, X - Math.abs(xk));
              if (fe > 0.01) pt(out, [xk, q[0], q[1]], k ? 0.022 - k * 0.004 : -0.034, [1, 1, 1, (k ? 0.55 - k * 0.12 : 1) * fe]);
            }
          });
          grid(out, 34, 16, function (a, b) { return [-X + 2 * X * a, H * b, -Z]; }, function (a, b) { return u(H * b) * G; }, { gs: [34, 16] });
          out.peak = Math.max(out.peak, G);
        }
      };
    },

    /* Fluid–structure: elastic plate behind a cylinder. Flow speed on the back plane with the wake
       alternating, tracers advected along the streamlines, plate by stress (highest at its root). */
    fsi: function () {
      var X = 1.35, Y = 0.8, Z = 0.4, D = 0.18, a = 0.24, xc = -0.62, Pf = 2.6; // a shorter sheet (body, plate and near wake) so they read larger while the whole field still fits the card // D: depth of the body and plate in front of the flow sheet
      function vel(x, y) {
        var dx = x - xc, r2 = dx * dx + y * y, r4 = r2 * r2;
        if (r2 < a * a) { var sc = a / Math.max(1e-3, Math.sqrt(r2)); dx *= sc; y *= sc; r2 = a * a; r4 = r2 * r2; } // behind the body: no hole in the sheet
        var ux = 1 - a * a * (dx * dx - y * y) / r4, uy = -2 * a * a * dx * y / r4;
        if (dx > 0) { var w = 1 - 0.85 * Math.exp(-y * y / 0.05) * Math.exp(-(dx - a) / 1.6); ux *= w; uy *= w; }
        return [ux, uy];
      }
      function spd(x, y, t) {
        var v = vel(x, y), s = 0.25 * Math.pow(Math.hypot(v[0], v[1]), 1.6), dx = x - xc; // free stream low on the scale (a quarter) so the wake cells carry the colour; the 2U shoulders beside the body reach the warm end
        if (dx > a) { // the alternating vortex street: broad cells of fast and slow flow either side of the wake
          var env = sstep(0, 0.9, dx - a) * Math.exp(-(dx - a) * 0.22), ph = 4.2 * dx - TAU * t / Pf;
          s += 0.5 * env * (Math.exp(-(y - 0.18) * (y - 0.18) / 0.042) * Math.sin(ph) - Math.exp(-(y + 0.18) * (y + 0.18) / 0.042) * Math.sin(ph + Math.PI * 0.5));
        }
        return clamp(s, 0, 1);
      }
      var lines = [-0.68, -0.5, -0.33, 0.33, 0.5, 0.68].map(function (y0) {
        var p = [-X - 0.1, y0], pts = [];
        for (var k = 0; k < 2000 && p[0] < X + 0.1; k++) {
          pts.push([p[0], p[1]]);
          var v = vel(p[0], p[1]), m = Math.hypot(v[0], v[1]);
          if (m < 0.05) { v = [0.05, 0]; }
          p = [p[0] + 0.012 * v[0], clamp(p[1] + 0.012 * v[1], -Y, Y)];
        }
        return pts;
      });
      var L = 1.0, x0p = xc + a - 0.01, hh = 0.04;
      return {
        cam: { t: [0, 0, 0], d: 4.0, pitch: 0.14, yaw: 0.15, zoom: 1.3 }, still: 0.65, clipX: X, iso: 5, isoA: 0.6,
        stat: function (out) {
          var nc = 32;
          grid(out, nc, 1, function (u, v) { var th = TAU * u; return [xc + a * Math.cos(th), a * Math.sin(th), -Z + D - D * v]; }, null, { col: [0.42, 0.42, 0.41] });
          grid(out, nc, 1, function (u, v) { var th = TAU * u; return [xc + a * v * Math.cos(th), a * v * Math.sin(th), -Z + D]; }, null, { col: [0.5, 0.5, 0.49] });
          lines.forEach(function (pts) {
            var P = []; for (var k = 0; k < pts.length; k += 6) if (Math.abs(pts[k][0]) <= X) P.push([pts[k][0], pts[k][1], -Z + 0.004]);
            polyline(out, P, [1, 1, 1, 0.45]);
          });
          out.shadow.push({ c: [0, -0.86, 0], rx: 1.8, rz: 0.6, a: 0.06 });
        },
        build: function (t, ld, out) {
          var fmax = 0;
          grid(out, 96, 44, function (u, v) { return [-X + 2 * X * u, -Y + 2 * Y * v, -Z]; }, function (u, v) { var f = spd(-X + 2 * X * u, -Y + 2 * Y * v, t); if (f > fmax) fmax = f; return f; }, { gs: [44, 22] });
          var A = 0.27 * ld * Math.sin(TAU * t / Pf), top = [], bot = [], ss = [], n = 18;
          for (var q = 0; q <= n; q++) {
            var xi = q / n, x = x0p + L * xi, y = A * xi * xi + 0.05 * ld * Math.sin(TAU * t / Pf - 2.4 * xi) * xi * xi * xi;
            top.push([x, y + hh]); bot.push([x, y - hh]);
            ss.push(clamp(Math.pow(1 - xi, 1.1) * (0.5 + 0.5 * Math.abs(A) / 0.27), 0, 1)); // cantilever: bending stress falls off toward the tip
          }
          strip(out, top, bot, function (i) { return ss[i]; }, -Z + 0.02, -Z + D - 0.02, 3, 2); // stress varies along the plate only
          var zf = -Z + D - 0.017; polyline(out, top.map(function (q) { return [q[0], q[1], zf]; }).concat(bot.slice().reverse().map(function (q) { return [q[0], q[1], zf]; }), [[top[0][0], top[0][1], zf]]), [1, 1, 1, 0.85]); // plate outline, light so the plate stays separate from the dark wake
          out.peak = Math.max(ss[0], fmax); // the marker follows the hottest value on the card, field or plate
          lines.forEach(function (pts, li) {
            var N = pts.length;
            for (var k = 0; k < 3; k++) {
              var f = ((k / 3 + li * 0.13 + t * 2.2 / N * 60) % 1), idx = f * (N - 1), i0 = Math.floor(idx), w = idx - i0, i1 = Math.min(N - 1, i0 + 1);
              var x = pts[i0][0] + (pts[i1][0] - pts[i0][0]) * w, y = pts[i0][1] + (pts[i1][1] - pts[i0][1]) * w;
              pt(out, [x, y, -Z + 0.01], -0.03, [1, 1, 1, 1]);
              for (var tr = 1; tr < 4; tr++) { var j2 = Math.max(0, i0 - tr * 5); pt(out, [pts[j2][0], pts[j2][1], -Z + 0.01], 0.022 - tr * 0.004, [1, 1, 1, 0.6 - tr * 0.13]); }
            }
          });
        }
      };
    },

    /* Thermal–structural: a strip clamped at one end, heated from below. Heat diffuses up through
       the thickness, the hot side expands and the strip curls; heat rises from beneath. */
    thermal: function () {
      var W = 0.45, h = 0.2, Ls = 2.7, x0 = -1.3, n = 36, P = 10;
      return {
        cam: { t: [0, 0.05, 0], d: 4.2, pitch: 0.14, yaw: 0.55, zoom: 1.28 }, still: 2.5,
        stat: function (out) {
          box(out, -1.55, x0, -0.45, 0.55, -W - 0.06, W + 0.06, [0.24, 0.24, 0.24]);
          box(out, x0 + 0.15, x0 + 2.55, -0.44, -0.38, -W, W, [0.3, 0.3, 0.3]); // the heater plate below
          out.shadow.push({ c: [0, -0.46, 0], rx: 1.7, rz: 0.62, a: 0.06 });
        },
        build: function (t, ld, out) {
          var osc = Math.sin(TAU * t / P), Tb = 0.95 * (0.88 + 0.1 * osc), dl = 0.05 + ld * (0.52 + 0.1 * osc);
          var kap = 0.02 + 0.46 * Tb * Math.min(dl, 0.6) * 0.886, top = [], bot = [];
          for (var i = 0; i <= n; i++) {
            var s = Ls * i / n, th = kap * s, cx = x0 + Math.sin(th) / kap, cy = (1 - Math.cos(th)) / kap - h / 2;
            var nx = -Math.sin(th), ny = Math.cos(th);
            top.push([cx + nx * h / 2, cy + ny * h / 2]); bot.push([cx - nx * h / 2, cy - ny * h / 2]);
          }
          strip(out, top, bot, function (i, d) {
            var u = i / n, along = (1 - 0.15 * u) * (0.72 + 0.28 * sstep(0, 0.14, u));
            return clamp(0.04 + 0.94 * Tb * along * Math.exp(-(d / dl) * (d / dl)), 0, 1);
          }, -W, W, 6, 8);
          out.peak = 0.04 + 0.94 * Tb;
          var hc = cmap(0.72);
          for (var w = 0; w < 6; w++) { // heat rising from the plate: evenly spaced wavy strokes
            var hx = x0 + 0.45 + w * 0.4, wave = [];
            for (var j = 0; j <= 16; j++) {
              var yy = -0.36 + j * 0.014;
              wave.push([hx + 0.03 * Math.sin(yy * 26 - t * 2.4 + w), yy, W * 0.6]);
            }
            polyline(out, wave, [hc[0], hc[1], hc[2], 0.75 * ld]);
          }
        }
      };
    },
    /* The uncertainty figure (index.html, #platform): a cloth draped over a bottle, coloured by the local
       uncertainty computed with the run: low everywhere, higher at folds, at the bottle rim and where the cloth
       meets the floor. Same renderer as the solver cards, on the dark panel; the camera turns slowly. */
    unc: function () {
      var N = 48, E = 1.45, Hb = 1.0, rb = 0.3, i, j, hgt = [], U = [], umax = 0;
      for (j = 0; j <= N; j++) {
        hgt.push([]);
        for (i = 0; i <= N; i++) {
          var x = -E + 2 * E * i / N, z = -E + 2 * E * j / N, r = Math.hypot(x, z), th = Math.atan2(z, x), hv;
          if (r < rb) hv = Hb + 0.02;
          else {
            var q = clamp((r - rb) / 0.78, 0, 1);
            hv = (Hb + 0.02) * Math.pow(1 - q, 1.7);
            hv += 0.1 * Math.sin(Math.PI * clamp((r - rb) / 0.95, 0, 1)) * (0.6 * Math.cos(5 * th + 0.5) + 0.4 * Math.cos(9 * th - 1.1));
            if (r > 1.0) hv += 0.03 * Math.max(0, Math.cos(4 * th + r * 3));
          }
          hgt[j].push(Math.max(0.005, hv));
        }
      }
      for (j = 0; j <= N; j++) {
        U.push([]);
        for (i = 0; i <= N; i++) {
          var c = 0;
          if (i > 0 && i < N && j > 0 && j < N) c = Math.abs(hgt[j][i - 1] + hgt[j][i + 1] + hgt[j - 1][i] + hgt[j + 1][i] - 4 * hgt[j][i]);
          var rr = Math.hypot(-E + 2 * E * i / N, -E + 2 * E * j / N);
          U[j].push(c * 9 + 0.55 * Math.exp(-Math.pow((rr - 1.08) / 0.1, 2)));
        }
      }
      for (var pass = 0; pass < 5; pass++) {
        var V = U.map(function (row) { return row.slice(); });
        for (j = 1; j < N; j++) for (i = 1; i < N; i++) V[j][i] = (U[j][i] * 4 + U[j][i - 1] + U[j][i + 1] + U[j - 1][i] + U[j + 1][i]) / 8;
        U = V;
      }
      for (j = 0; j <= N; j++) for (i = 0; i <= N; i++) umax = Math.max(umax, U[j][i]);
      function at(u, v) { return [Math.round(u * N), Math.round(v * N)]; }
      return {
        cam: { t: [0, 0.32, 0], d: 4.6, pitch: 0.5, yaw: 0.6, top: 0.27 }, spin: 0.12, still: 0, iso: 5, isoA: 0.5,
        stat: function (out) {
          grid(out, N, N, function (u, v) { var k = at(u, v); return [-E + 2 * E * k[0] / N, hgt[k[1]][k[0]], -E + 2 * E * k[1] / N]; },
            function (u, v) { var k = at(u, v); return clamp(0.06 + 0.92 * Math.pow(U[k[1]][k[0]] / umax, 1.25), 0, 1); }, { gs: [N / 2, N / 2] });
          for (var g = -4; g <= 4; g++) {
            polyline(out, [[g * 0.45, 0, -1.9], [g * 0.45, 0, 1.9]], [1, 1, 1, 0.08]);
            polyline(out, [[-1.9, 0, g * 0.45], [1.9, 0, g * 0.45]], [1, 1, 1, 0.08]);
          }
        },
        build: function () {}
      };
    }
  };

  /* ---------- GL ---------- */
  var VS_SURF = '#version 300 es\nlayout(location=0) in vec3 aP;layout(location=1) in vec3 aN;layout(location=2) in float aS;layout(location=3) in vec2 aG;layout(location=4) in vec3 aC;layout(location=5) in float aF;' +
    'uniform mat4 uVP;out vec3 vN;out vec3 vW;out float vS;out vec2 vG;out vec3 vC;flat out float vF;' +
    'void main(){vN=aN;vW=aP;vS=aS;vG=aG;vC=aC;vF=aF;gl_Position=uVP*vec4(aP,1.);}';
  var VS_SPH = '#version 300 es\nlayout(location=0) in vec3 aP;layout(location=6) in vec4 aI;layout(location=7) in float aIS;' +
    'uniform mat4 uVP;out vec3 vN;out vec3 vW;out float vS;out vec2 vG;out vec3 vC;flat out float vF;' +
    'void main(){vN=aP;vW=aI.xyz+aP*aI.w;vS=aIS;vG=vec2(float(gl_InstanceID)*1.7,3.1);vC=vec3(-1.);vF=4.;gl_Position=uVP*vec4(vW,1.);}';
  var FS_SURF = '#version 300 es\nprecision highp float;in vec3 vN;in vec3 vW;in float vS;in vec2 vG;in vec3 vC;flat in float vF;' +
    'uniform sampler2D uMap;uniform vec3 uEye;uniform vec3 uL;uniform float uConv;uniform float uClipX;uniform float uIso;uniform float uIsoA;out vec4 o;' +
    'float hs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}' +
    'void main(){if(abs(vW.x)>uClipX)discard;vec3 N=normalize(vN);vec3 V=normalize(uEye-vW);float ndv=dot(N,V);' +
    'bool cull=mod(vF,2.)>.5;bool deco=vF<1.5;bool sph=vF>3.5;if(cull&&ndv>0.)discard;if(ndv<0.){N=-N;ndv=-ndv;}' +
    'float k=uConv;float s=vS;float res=1.;' +
    'if(k<1.&&vC.r<0.){float nz=sph?hs(vG)-.5:.5*sin(vW.x*6.1+vW.y*4.3+k*5.)*sin(vW.y*5.7-vW.z*6.9+vW.x*2.3);float r=1.-k;s=mix(.1,s,smoothstep(.08,.92,k))+nz*.3*r*r;}' +
    'vec3 hc=texture(uMap,vec2(clamp(s,0.,1.)*.996+.002,.5)).rgb;' +
    'vec3 base=vC.r>=0.?vC:mix(vec3(.86,.86,.84),hc,smoothstep(.02,.38,k));' +
    'float lam=max(dot(N,uL),0.);vec3 c=base*(vC.r>=0.?.5+.55*lam:.76+.3*lam);' +
    'float rim=pow(1.-ndv,3.);c+=rim*(sph?.04:.1)*(1.-c);vec3 H=normalize(uL+V);c+=pow(max(dot(N,H),0.),48.)*(sph?.05:.03);if(sph){float ow=fwidth(ndv);c=mix(c,c*.42,1.-smoothstep(.1,.1+2.*ow+.12,ndv));}' +
    'if(deco&&vC.r<0.){float lum=dot(base,vec3(.299,.587,.114));vec3 lc=lum>.68?vec3(0.):vec3(1.);' +
    'float f=s*uIso;float w=max(fwidth(f),1e-4);float d=abs(fract(f+.5)-.5);float l=(1.-smoothstep(.5*w,1.5*w,d))*smoothstep(.25,.5,f)*(1.-smoothstep(uIso-.5,uIso-.25,f));' +
    'c=mix(c,lc,l*(lum>.68?.28:.5)*uIsoA*smoothstep(.6,1.,k)*(1.-smoothstep(.12,.3,w)));' +
    'vec2 g=vG*res;vec2 gw=max(fwidth(g),vec2(1e-4));vec2 gd=abs(fract(g+.5)-.5);vec2 gl=1.-smoothstep(.5*gw,1.5*gw,gd);' +
    'float dense=1.-smoothstep(.16,.34,max(gw.x,gw.y));c=mix(c,vec3(0.),max(gl.x,gl.y)*mix(.4,.07,k)*dense);}' +
    'o=vec4(c,1.);}';
  var VS_FLAT = '#version 300 es\nlayout(location=0) in vec3 aP;layout(location=1) in vec4 aC;layout(location=2) in vec2 aL;uniform mat4 uVP;out vec4 vC;out vec2 vL;' +
    'void main(){vC=aC;vL=aL;gl_Position=uVP*vec4(aP,1.);}';
  var FS_FLAT = '#version 300 es\nprecision mediump float;in vec4 vC;in vec2 vL;uniform float uBlob;out vec4 o;' +
    'void main(){float a=vC.a;if(uBlob>.5){float r=length(vL);a*=pow(1.-smoothstep(0.,1.,r),1.6);}o=vec4(vC.rgb*a,a);}';
  var VS_PT = '#version 300 es\nlayout(location=0) in vec3 aP;layout(location=1) in float aZ;layout(location=2) in vec4 aC;uniform mat4 uVP;uniform float uF;out vec4 vC;out float vR;out float vX;' +
    'void main(){vC=aC;vR=aZ<0.?1.:0.;vX=aP.x;gl_Position=uVP*vec4(aP,1.);gl_PointSize=max(1.,abs(aZ)*uF/gl_Position.w);}';
  var FS_PT = '#version 300 es\nprecision mediump float;in vec4 vC;in float vR;in float vX;uniform float uClipX;out vec4 o;' +
    'void main(){if(abs(vX)>uClipX)discard;float d=length(gl_PointCoord-.5);float a=1.-smoothstep(.42,.5,d);vec3 c=vC.rgb;' +
    'if(vR>.5){c=mix(c,vec3(.05),smoothstep(.26,.34,d));}a*=vC.a;o=vec4(c*a,a);}';

  function prog(gl, vs, fs) {
    function sh(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
    var p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    var u = {}, nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < nu; i++) { var inf = gl.getActiveUniform(p, i); u[inf.name] = gl.getUniformLocation(p, inf.name); }
    return { p: p, u: u };
  }
  function icosphere(div) {
    var t = (1 + Math.sqrt(5)) / 2, V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
    var F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    for (var d = 0; d < div; d++) {
      var cache = {}, NF = [];
      var mid = function (a, b) { var key = a < b ? a + '_' + b : b + '_' + a; if (cache[key] === undefined) { cache[key] = V.length; V.push(norm([(V[a][0] + V[b][0]) / 2, (V[a][1] + V[b][1]) / 2, (V[a][2] + V[b][2]) / 2])); } return cache[key]; };
      F.forEach(function (f) { var a = mid(f[0], f[1]), b = mid(f[1], f[2]), c = mid(f[2], f[0]); NF.push([f[0], a, c], [f[1], b, a], [f[2], c, b], [a, b, c]); });
      F = NF;
    }
    return { v: new Float32Array([].concat.apply([], V)), i: new Uint16Array([].concat.apply([], F)) };
  }
  var ICO = icosphere(2);

  function mirrorX(o) {
    var i;
    for (i = 0; i < o.tri.length; i += 13) { o.tri[i] = -o.tri[i]; o.tri[i + 3] = -o.tri[i + 3]; }
    for (i = 0; i < o.sph.length; i += 5) o.sph[i] = -o.sph[i];
    for (i = 0; i < o.pts.length; i += 8) o.pts[i] = -o.pts[i];
    for (i = 0; i < o.lin.length; i += 9) o.lin[i] = -o.lin[i];
    o.shadow.forEach(function (sd) { sd.c = [-sd.c[0], sd.c[1], sd.c[2]]; });
  }
  function shadowQuads(list) {
    var sd = [];
    list.forEach(function (s) {
      var c = s.c, P = function (u, v) { return [c[0] + u * s.rx, c[1], c[2] + v * s.rz, 0, 0, 0, s.a, u, v]; };
      [P(-1, -1), P(1, -1), P(1, 1), P(-1, -1), P(1, 1), P(-1, 1)].forEach(function (q) { sd.push.apply(sd, q); });
    });
    return sd;
  }
  function Scene(cv) {
    var name = cv.getAttribute('data-heat');
    this.cv = cv; this.def = SCENES[name](); this.name = name;
    if (this.def.mirror) { // mirrored left-right, to read the same way as the 2D drawing
      var b0 = this.def.build, s0 = this.def.stat;
      this.def.build = function (t, ld, out, eye) { b0(t, ld, out, eye && [-eye[0], eye[1], eye[2]]); mirrorX(out); };
      this.def.stat = function (out) { s0(out); mirrorX(out); };
    }
    var gl = this.gl = cv.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true });
    this.pS = prog(gl, VS_SURF, FS_SURF); this.pB = prog(gl, VS_SPH, FS_SURF); this.pF = prog(gl, VS_FLAT, FS_FLAT); this.pP = prog(gl, VS_PT, FS_PT);
    var tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, LUT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    function triVAO() {
      var vao = gl.createVertexArray(), buf = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      var st = 13 * 4; [[0, 3, 0], [1, 3, 3], [2, 1, 6], [3, 2, 7], [4, 3, 9], [5, 1, 12]].forEach(function (a) { gl.enableVertexAttribArray(a[0]); gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, st, a[2] * 4); });
      return { vao: vao, buf: buf, n: 0 };
    }
    function flatVAO() {
      var vao = gl.createVertexArray(), buf = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      [[0, 3, 0], [1, 4, 3], [2, 2, 7]].forEach(function (a) { gl.enableVertexAttribArray(a[0]); gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, 36, a[2] * 4); });
      return { vao: vao, buf: buf, n: 0 };
    }
    this.tS = triVAO(); this.tD = triVAO(); this.fS = flatVAO(); this.fD = flatVAO(); this.sh = flatVAO(); this.shD = flatVAO();
    // spheres
    var vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    var vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, ICO.v, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    var ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ICO.i, gl.STATIC_DRAW);
    var inst = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, inst);
    gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 4, gl.FLOAT, false, 20, 0); gl.vertexAttribDivisor(6, 1);
    gl.enableVertexAttribArray(7); gl.vertexAttribPointer(7, 1, gl.FLOAT, false, 20, 16); gl.vertexAttribDivisor(7, 1);
    this.sp = { vao: vao, buf: inst, n: 0 };
    vao = gl.createVertexArray(); gl.bindVertexArray(vao); var pb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    [[0, 3, 0], [1, 1, 3], [2, 4, 4]].forEach(function (a) { gl.enableVertexAttribArray(a[0]); gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, 32, a[2] * 4); });
    this.pt = { vao: vao, buf: pb, n: 0 };
    gl.bindVertexArray(null);
    // static geometry
    var so = Out(); if (this.def.stat) this.def.stat(so);
    this.upTri(this.tS, so.tri, gl.STATIC_DRAW);
    this.upFlat(this.fS, so.lin, gl.STATIC_DRAW);
    var sd = [];
    so.shadow.forEach(function (s) {
      var c = s.c, P = function (u, v) { return [c[0] + u * s.rx, c[1], c[2] + v * s.rz, 0, 0, 0, s.a, u, v]; };
      [P(-1, -1), P(1, -1), P(1, 1), P(-1, -1), P(1, 1), P(-1, 1)].forEach(function (q) { sd.push.apply(sd, q); });
    });
    this.upFlat(this.sh, sd, gl.STATIC_DRAW);
    this.fit = this.fitScene();
    this.revealAt = -1;
  }
  Scene.prototype.upTri = function (o, arr, usage) { var gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, o.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), usage || gl.DYNAMIC_DRAW); o.n = arr.length / 13; };
  Scene.prototype.upFlat = function (o, arr, usage) { var gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, o.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), usage || gl.DYNAMIC_DRAW); o.n = arr.length / 9; };

  function view(cam, yaw) {
    var C = [cam.t[0] + cam.d * Math.sin(yaw) * Math.cos(cam.pitch), cam.t[1] + cam.d * Math.sin(cam.pitch), cam.t[2] + cam.d * Math.cos(yaw) * Math.cos(cam.pitch)];
    var W = norm(sub(C, cam.t)), U = norm(cross([0, 1, 0], W));
    return { C: C, W: W, U: U, V: cross(W, U) };
  }
  var SWAY = 0.035;
  Scene.prototype.fitScene = function () {
    var d = this.def, cam = d.cam, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, so = Out(), clip = d.clipX || 99;
    d.stat(so);
    var sets = [so];
    for (var k = 0; k < 4; k++) { var o = Out(); d.build((d.still || 0) + k * 2.3, 1, o); sets.push(o); }
    var yaws = [cam.yaw - SWAY, cam.yaw + SWAY];
    if (d.spin) { yaws = []; for (k = 0; k < 12; k++) yaws.push(k * Math.PI / 6); }
    yaws.forEach(function (yaw) {
      var V = view(cam, yaw);
      function add(p, r) {
        if (Math.abs(p[0]) > clip + 0.01) return;
        var q = sub(p, V.C), z = -dot(q, V.W), x = dot(q, V.U) / z, y = dot(q, V.V) / z, e = (r || 0) / z;
        x0 = Math.min(x0, x - e); x1 = Math.max(x1, x + e); y0 = Math.min(y0, y - e); y1 = Math.max(y1, y + e);
      }
      sets.forEach(function (s) {
        var i;
        for (i = 0; i < s.tri.length; i += 13) add([s.tri[i], s.tri[i + 1], s.tri[i + 2]]);
        for (i = 0; i < s.sph.length; i += 5) add([s.sph[i], s.sph[i + 1], s.sph[i + 2]], s.sph[i + 3]);
      });
    });
    return { w: x1 - x0, h: y1 - y0, mx: (x0 + x1) / 2, my: (y0 + y1) / 2 };
  };
  Scene.prototype.size = function () {
    var r = this.cv.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height); this.dpr = dpr;
    var W = Math.round(this.w * dpr), H = Math.round(this.h * dpr);
    if (this.cv.width !== W || this.cv.height !== H) { this.cv.width = W; this.cv.height = H; }
  };
  Scene.prototype.draw = function (t, conv, ld) {
    var gl = this.gl, d = this.def, cam = d.cam, w = this.w, top = cam.top || 0, h = this.h * (1 - top), F = this.fit; // top: room left free above the scene for labels
    var yaw = cam.yaw + (reduce ? 0 : d.spin ? t * d.spin : SWAY * Math.sin(t * 0.21)), V = view(cam, yaw), pad = 0.04;
    var f = Math.min(w * (1 - 2 * pad) / F.w, h * (1 - 2 * pad) / F.h);
    var n = 0.3, fa = 30, A = -(fa + n) / (fa - n), Bz = -2 * fa * n / (fa - n);
    // eye coords: xe = q.U, ye = q.V, ze = -q.W (q = p - C)
    var sx = 2 * f / w, sy = 2 * f / h, ox = 2 * F.mx * f / w, oy = 2 * F.my * f / h;
    var U = V.U, Vv = V.V, Wv = V.W, C = V.C;
    var te = [-dot(U, C), -dot(Vv, C), -dot(Wv, C)];
    // P * View, column-major
    var M = new Float32Array(16);
    function row(r0, r1, r2, r3) { return [r0, r1, r2, r3]; }
    var vrow = [row(U[0], U[1], U[2], te[0]), row(Vv[0], Vv[1], Vv[2], te[1]), row(Wv[0], Wv[1], Wv[2], te[2])];
    // P rows: [sx,0,-ox... ] act on eye (x, y, ze) with ze = -(W.q) ... build eye-space rows with ze = row2 (camera looks along -W)
    // clip.x = sx*xe + ox*ze ; clip.y = sy*ye + oy*ze ; clip.z = A*ze + B ; clip.w = -ze  where ze = vrow2 dot p (eye z, negative in front)
    var P = [
      [sx, 0, ox, 0],
      [0, sy, oy, 0],
      [0, 0, A, Bz],
      [0, 0, -1, 0]
    ];
    for (var r = 0; r < 4; r++) for (var c = 0; c < 4; c++) {
      var s = P[r][0] * vrow[0][c] + P[r][1] * vrow[1][c] + P[r][2] * vrow[2][c] + (c === 3 ? P[r][3] : 0);
      M[c * 4 + r] = s;
    }
    var out = Out(); d.build(t, ld, out, C); this.peak = out.peak;
    this.upTri(this.tD, out.tri); this.upFlat(this.fD, out.lin); this.upFlat(this.shD, shadowQuads(out.shadow));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sp.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out.sph), gl.DYNAMIC_DRAW); this.sp.n = out.sph.length / 5;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pt.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out.pts), gl.DYNAMIC_DRAW); this.pt.n = out.pts.length / 8;

    gl.viewport(0, 0, this.cv.width, Math.round(this.cv.height * (1 - top)));
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    var L = norm([-0.45, 0.85, 0.55]), clip = d.clipX || 99;
    // shadows
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.pF.p); gl.uniformMatrix4fv(this.pF.u.uVP, false, M); gl.uniform1f(this.pF.u.uBlob, 1);
    gl.bindVertexArray(this.sh.vao); gl.drawArrays(gl.TRIANGLES, 0, this.sh.n);
    if (this.shD.n) { gl.bindVertexArray(this.shD.vao); gl.drawArrays(gl.TRIANGLES, 0, this.shD.n); }
    // opaque
    gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
    [this.pS, this.pB].forEach(function (p) {
      gl.useProgram(p.p); gl.uniformMatrix4fv(p.u.uVP, false, M); gl.uniform3fv(p.u.uEye, C); gl.uniform3fv(p.u.uL, L);
      gl.uniform1f(p.u.uConv, conv); gl.uniform1f(p.u.uClipX, p === this.pB ? clip : 99); gl.uniform1i(p.u.uMap, 0); gl.uniform1f(p.u.uIso, d.iso || 10); gl.uniform1f(p.u.uIsoA, d.isoA || 1);
    }, this);
    gl.useProgram(this.pS.p);
    gl.bindVertexArray(this.tS.vao); gl.drawArrays(gl.TRIANGLES, 0, this.tS.n);
    gl.bindVertexArray(this.tD.vao); gl.drawArrays(gl.TRIANGLES, 0, this.tD.n);
    if (this.sp.n) { gl.useProgram(this.pB.p); gl.bindVertexArray(this.sp.vao); gl.drawElementsInstanced(gl.TRIANGLES, ICO.i.length, gl.UNSIGNED_SHORT, 0, this.sp.n); }
    // lines and points
    gl.enable(gl.BLEND); gl.depthMask(false);
    gl.useProgram(this.pF.p); gl.uniform1f(this.pF.u.uBlob, 0);
    gl.bindVertexArray(this.fS.vao); gl.drawArrays(gl.LINES, 0, this.fS.n);
    gl.bindVertexArray(this.fD.vao); gl.drawArrays(gl.LINES, 0, this.fD.n);
    if (this.pt.n) {
      gl.useProgram(this.pP.p); gl.uniformMatrix4fv(this.pP.u.uVP, false, M); gl.uniform1f(this.pP.u.uF, f * this.dpr); gl.uniform1f(this.pP.u.uClipX, clip);
      gl.bindVertexArray(this.pt.vao); gl.drawArrays(gl.POINTS, 0, this.pt.n);
    }
    gl.depthMask(true); gl.bindVertexArray(null);
    if (this.marker) {
      var tgt = this.peak * sstep(0.15, 0.85, conv); // the marker rises with the reveal, from 0
      this.mk = this.mk === undefined ? tgt : this.mk + (tgt - this.mk) * 0.15;
      this.marker.style.left = (clamp(this.mk, 0, 1) * 100).toFixed(2) + '%';
    }
  };

  /* ---------- run ---------- */
  // Each scene (WebGL context, shaders, framing) is built when its canvas comes within three quarters of a screen of
  // the viewport, one scene per task, so building them does not hold up loading the page. Until a scene is built its
  // card shows the 2D drawing.
  var scenes = [], visible = new Set(), raf = 0, last = 0, start = performance.now(), REVEAL = 1300, rowSeen = 0;
  var rowEl = document.querySelector('.solvers');
  function ease(x) { x = clamp(x, 0, 1); return 1 - Math.pow(1 - x, 3); }
  function loop(now) {
    raf = 0;
    if (!visible.size) return;
    if (now - last >= 30) {
      last = now;
      var t = (now - start) / 1000;
      visible.forEach(function (sc) {
        if (sc.revealAt < 0) sc.revealAt = now;
        var e = now - sc.revealAt;
        sc.draw(t, ease(e / REVEAL), ease(e / (REVEAL * 1.35)));
      });
    }
    raf = requestAnimationFrame(loop);
  }
  var io = null;
  if (!reduce && 'IntersectionObserver' in window) {
    io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        var sc = scenes.filter(function (s) { return s.cv === e.target; })[0];
        if (!sc || sc.lost) return;
        if (e.isIntersecting) visible.add(sc); else visible.delete(sc);
      });
      if (visible.size && !raf) raf = requestAnimationFrame(loop);
    }, { threshold: [0], rootMargin: '0px 0px 40% 0px' }); // start converging a little before a card scrolls in, so it is coloured when it arrives
    // phones: the cards sit in a swipe row, so the hidden ones count as converged once the row is in view (they are not drawn until swiped in)
    if (rowEl) new IntersectionObserver(function (es, o) {
      if (!es.some(function (e) { return e.isIntersecting; })) return;
      rowSeen = performance.now();
      scenes.forEach(function (s) { if (s.revealAt < 0 && rowEl.contains(s.cv)) s.revealAt = rowSeen; });
      o.disconnect();
    }, { threshold: [0], rootMargin: '0px 0px 40% 0px' }).observe(rowEl);
  }
  var built = new Set();
  function make(cv) {
    if (built.has(cv)) return; built.add(cv);
    var sc, fig = cv.closest('.solver'), host = cv.closest('[data-s3d]');
    try { sc = new Scene(cv); } catch (e) { if (fig) fig.classList.remove('gl-wait'); return; }
    if (host) host.classList.add('s3d-on');
    if (fig) {
      fig.classList.add('gl-on');
      sc.marker = fig.querySelector('.hk-peak');
      var svg = fig.querySelector('.heat-2d');
      if (svg) { cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', svg.getAttribute('aria-label')); cv.removeAttribute('aria-hidden'); }
    }
    cv.addEventListener('webglcontextlost', function () { sc.lost = 1; visible.delete(sc); if (fig) fig.classList.remove('gl-on', 'gl-wait'); });
    scenes.push(sc); sc.size();
    if (rowSeen && rowEl && rowEl.contains(cv)) sc.revealAt = rowSeen;
    if (reduce) sc.draw(sc.def.still || 0, 1, 1);
    else sc.draw(0, 0, 0);
    if (io) io.observe(cv);
  }
  if (!('IntersectionObserver' in window)) canvases.forEach(make);
  else {
    // watched through the card (the canvas itself is display: none until its scene is built)
    var boxOf = function (cv) { return cv.closest('.solver, [data-s3d]') || cv.parentElement; };
    var near = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        near.unobserve(e.target);
        canvases.forEach(function (cv) { if (boxOf(cv) === e.target) setTimeout(function () { make(cv); }, 0); }); // one scene per task
      });
    }, { rootMargin: '75% 0px' });
    canvases.forEach(function (cv) { near.observe(boxOf(cv)); });
  }
  var rt = 0;
  window.addEventListener('resize', function () {
    clearTimeout(rt);
    rt = setTimeout(function () {
      scenes.forEach(function (s) { if (s.lost) return; s.size(); if (reduce) s.draw(s.def.still || 0, 1, 1); });
    }, 120);
  });
  /* phone row pager */
  var row = document.querySelector('.solvers'), dots = [].slice.call(document.querySelectorAll('.pager i'));
  if (row && dots.length) {
    var sync = function () {
      var cs = row.querySelectorAll('.solver'), stepW = cs.length > 1 ? cs[1].offsetLeft - cs[0].offsetLeft : 1, k = Math.round(row.scrollLeft / stepW);
      dots.forEach(function (d, i) { d.classList.toggle('on', i === k); });
    };
    row.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    sync();
  }
})();
