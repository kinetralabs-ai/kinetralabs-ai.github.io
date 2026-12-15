/* Kinetra Labs: simulation scenes in 3D with a heatmap (no dependencies).
   A small hand-written renderer on a 2D canvas: meshes and grains are projected with a
   perspective camera, depth-sorted (painter's algorithm) and filled with the plasma colormap,
   lightly shaded. Each <canvas data-scene="..."> gets one scene. Scenes run only while in view;
   with prefers-reduced-motion a single still frame is drawn. Without JS the 2D SVG stays. */
(function () {
  'use strict';
  var canvases = document.querySelectorAll('canvas[data-scene]');
  if (!canvases.length || !window.requestAnimationFrame) return;
  var probe = canvases[0].getContext && canvases[0].getContext('2d');
  if (!probe) return;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- plasma colormap (matplotlib), 9 stops, 256-entry table ---------- */
  var STOPS = ['0d0887', '4c02a1', '7e03a8', 'a92395', 'cc4778', 'e56b5d', 'f89540', 'fdc527', 'f0f921'].map(function (h) {
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  });
  var LUT = [];
  for (var i = 0; i < 256; i++) {
    var t = i / 255 * 8, k = Math.min(7, Math.floor(t)), f = t - k, a = STOPS[k], b = STOPS[k + 1];
    LUT.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
  }
  function plasma(s) { return LUT[Math.max(0, Math.min(255, Math.round(s * 255)))]; }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }

  /* ---------- tiny vector helpers ---------- */
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function norm(a) { var l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  var LIGHT = norm([-0.45, 0.85, 0.55]);

  /* primitives: faces {v,s|col,cull}, spheres {c,r,s}, lines {v,col,w} */
  function face(v, s, opt) {
    var n = [0, 0, 0];
    for (var i = 0; i < v.length; i++) { // Newell normal
      var p = v[i], q = v[(i + 1) % v.length];
      n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1]);
    }
    var c = [0, 0, 0];
    v.forEach(function (p) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; });
    c = [c[0] / v.length, c[1] / v.length, c[2] / v.length];
    return { k: 0, v: v, s: s, n: norm(n), c: c, col: opt && opt.col, cull: (opt && opt.cull) || 0, a: opt && opt.a };
  }
  function sphere(c, r, s) { return { k: 1, c: c, r: r, s: s }; }
  function line(v, col, w) {
    var c = [0, 0, 0];
    v.forEach(function (p) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; });
    return { k: 2, v: v, c: [c[0] / v.length, c[1] / v.length, c[2] / v.length], col: col, w: w || 1 };
  }
  function box(out, x0, x1, y0, y1, z0, z1, col) {
    var P = function (x, y, z) { return [x, y, z]; };
    out.push(face([P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)], 0, { col: col }));
    out.push(face([P(x1, y0, z0), P(x0, y0, z0), P(x0, y1, z0), P(x1, y1, z0)], 0, { col: col }));
    out.push(face([P(x0, y1, z1), P(x1, y1, z1), P(x1, y1, z0), P(x0, y1, z0)], 0, { col: col }));
    out.push(face([P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1)], 0, { col: col }));
    out.push(face([P(x1, y0, z1), P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1)], 0, { col: col }));
    out.push(face([P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0)], 0, { col: col }));
  }
  /* a strip extruded along z from a 2D outline given as two polylines (upper, lower) with values */
  function extrude(out, top, bot, sTop, sBot, z0, z1, nz) {
    var i, j, n = top.length;
    for (i = 0; i < n - 1; i++) {
      for (j = 0; j < nz; j++) {
        var za = z0 + (z1 - z0) * j / nz, zb = z0 + (z1 - z0) * (j + 1) / nz;
        out.push(face([[top[i][0], top[i][1], zb], [top[i + 1][0], top[i + 1][1], zb], [top[i + 1][0], top[i + 1][1], za], [top[i][0], top[i][1], za]], (sTop[i] + sTop[i + 1]) / 2));
        out.push(face([[bot[i][0], bot[i][1], za], [bot[i + 1][0], bot[i + 1][1], za], [bot[i + 1][0], bot[i + 1][1], zb], [bot[i][0], bot[i][1], zb]], (sBot[i] + sBot[i + 1]) / 2));
      }
    }
    // front and back sides, split through the thickness so the gradient shows
    var L = 3;
    for (i = 0; i < n - 1; i++) {
      for (j = 0; j < L; j++) {
        var u0 = j / L, u1 = (j + 1) / L;
        var lerp = function (p, q, u) { return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]; };
        var a0 = lerp(bot[i], top[i], u0), a1 = lerp(bot[i + 1], top[i + 1], u0), b0 = lerp(bot[i], top[i], u1), b1 = lerp(bot[i + 1], top[i + 1], u1);
        var s = ((sBot[i] + sBot[i + 1]) / 2) * (1 - (u0 + u1) / 2) + ((sTop[i] + sTop[i + 1]) / 2) * ((u0 + u1) / 2);
        out.push(face([[a0[0], a0[1], z1], [a1[0], a1[1], z1], [b1[0], b1[1], z1], [b0[0], b0[1], z1]], s));
        out.push(face([[a1[0], a1[1], z0], [a0[0], a0[1], z0], [b0[0], b0[1], z0], [b1[0], b1[1], z0]], s));
      }
    }
    // end caps
    [0, n - 1].forEach(function (e, idx) {
      var v = [[bot[e][0], bot[e][1], z0], [bot[e][0], bot[e][1], z1], [top[e][0], top[e][1], z1], [top[e][0], top[e][1], z0]];
      if (idx === 1) v.reverse();
      out.push(face(v, (sTop[e] + sBot[e]) / 2));
    });
  }

  var INK = [24, 24, 24], STEEL = [70, 70, 70], PALE = [226, 226, 222];

  /* ---------- scenes: each is a concrete simulation problem ---------- */
  var SCENES = {
    /* Grinding mill: drum turning, ball charge lifted and cascading onto the toe.
       Balls coloured by contact force, liner by wear, both highest at the toe. */
    mill: function () {
      var R = 1, Z0 = -0.7, Z1 = 0.7, N = 56, st = [], i, j;
      var toe = -2.3, shoulder = 0.25;
      function wear(th) {
        var d = Math.atan2(Math.sin(th - toe), Math.cos(th - toe));
        var inCharge = (th > toe - 0.2 && th < shoulder) ? 0.32 : 0.06;
        return clamp(inCharge + 0.72 * Math.exp(-d * d / 0.18), 0, 1);
      }
      for (i = 0; i < N; i++) {
        var a0 = -Math.PI + 2 * Math.PI * i / N, a1 = -Math.PI + 2 * Math.PI * (i + 1) / N;
        var s = wear((a0 + a1) / 2);
        for (j = 0; j < 3; j++) {
          var za = Z0 + (Z1 - Z0) * j / 3, zb = Z0 + (Z1 - Z0) * (j + 1) / 3;
          st.push(face([[R * Math.cos(a0), R * Math.sin(a0), za], [R * Math.cos(a1), R * Math.sin(a1), za], [R * Math.cos(a1), R * Math.sin(a1), zb], [R * Math.cos(a0), R * Math.sin(a0), zb]], s, { cull: -1 }));
        }
        // back wall ring
        st.push(face([[R * Math.cos(a0), R * Math.sin(a0), Z0], [R * Math.cos(a1), R * Math.sin(a1), Z0], [0, 0, Z0]], 0, { col: PALE, cull: 0 }));
      }
      // charge: balls below the chord from toe to shoulder
      var T = [0.92 * Math.cos(toe), 0.92 * Math.sin(toe)], S = [0.92 * Math.cos(shoulder), 0.92 * Math.sin(shoulder)];
      var rb = 0.085, sp = 0.175;
      [-0.3, 0, 0.3].forEach(function (z, layer) {
        for (var y = -0.9; y < 0.4; y += sp * 0.866) {
          var row = Math.round((y + 0.9) / (sp * 0.866));
          for (var x = -1 + (row % 2) * sp / 2 + (layer % 2) * sp / 4; x < 1; x += sp) {
            if (Math.hypot(x, y) > 0.9) continue;
            var side = (S[0] - T[0]) * (y - T[1]) - (S[1] - T[1]) * (x - T[0]);
            if (side > 0) continue;
            var dt = Math.hypot(x - T[0], y - T[1]);
            var depth = -side / Math.hypot(S[0] - T[0], S[1] - T[1]);
            st.push(sphere([x, y, z], rb, clamp(0.12 + 0.75 * Math.exp(-dt * dt / 0.3) + 0.25 * depth, 0, 1)));
          }
        }
      });
      var lifters = 10;
      return {
        cam: { t: [0, -0.05, 0], d: 4.2, pitch: 0.18, yaw: 0.5, sway: 0.22 },
        frame: function (time) {
          var out = [], rot = time * 0.35;
          for (var k = 0; k < lifters; k++) {
            var th = rot + 2 * Math.PI * k / lifters, w = 0.07, c = Math.cos(th), s = Math.sin(th), tc = -s, ts = c;
            var r0 = 0.985, r1 = 0.86;
            var p = function (r, o, z) { return [r * c + o * tc, r * s + o * ts, z]; };
            out.push(face([p(r1, -w, Z1), p(r1, w, Z1), p(r1, w, Z0), p(r1, -w, Z0)], 0, { col: INK }));
            out.push(face([p(r0, -w, Z1), p(r1, -w, Z1), p(r1, -w, Z0), p(r0, -w, Z0)], 0, { col: INK }));
            out.push(face([p(r1, w, Z1), p(r0, w, Z1), p(r0, w, Z0), p(r1, w, Z0)], 0, { col: INK }));
            out.push(face([p(r0, -w, Z1), p(r0, w, Z1), p(r1, w, Z1), p(r1, -w, Z1)], 0, { col: STEEL }));
          }
          // balls thrown from the shoulder, cascading onto the toe
          for (var b = 0; b < 7; b++) {
            var u = (time * 0.28 + b / 7) % 1, x0 = S[0] - 0.12, y0 = S[1] - 0.05, x1 = T[0] + 0.25, y1 = T[1] + 0.2;
            var x = x0 + (x1 - x0) * u, y = y0 + (y1 - y0) * u + 0.55 * Math.sin(Math.PI * u) * (1 - u * 0.4);
            out.push(sphere([x, y, (b % 3 - 1) * 0.3], rb, 0.08 + 0.1 * u));
          }
          return out;
        },
        stat: st
      };
    },

    /* Excavator bucket cutting into soil: grains by contact force (highest at the edge),
       bucket shell by stress (highest towards the tooth). */
    bucket: function () {
      var st = [], r = 0.085, sp = 0.17, Zh = 0.42;
      var C = [0.2, 0.62], RB = 0.56, a0 = -2.36, a1 = 0.1, tip = [C[0] + RB * Math.cos(a0), C[1] + RB * Math.sin(a0)];
      for (var layer = 0; layer < 3; layer++) {
        var y = r + layer * sp * 0.82;
        for (var x = -1.7 + (layer % 2) * sp / 2; x < 1.7; x += sp) {
          for (var z = -0.5 + (layer % 2) * sp / 2; z <= 0.5; z += sp) {
            if (layer === 2 && x > tip[0] - 0.05) continue; // cut already made behind the edge
            if (Math.hypot(x - C[0], y - C[1]) < RB + r && x > tip[0] - 0.05) continue;
            var d = Math.hypot(x - tip[0], y - tip[1]);
            st.push(sphere([x, y, z], r, clamp(0.08 + 0.92 * Math.exp(-d * d / 0.09), 0, 1)));
          }
        }
      }
      // soil heaped inside the bucket
      for (var hx = tip[0] + 0.12; hx < C[0] + 0.45; hx += sp) {
        for (var hy = C[1] - RB + r + 0.02; hy < C[1] - 0.02; hy += sp * 0.85) {
          if (Math.hypot(hx - C[0], hy - C[1]) > RB - r - 0.01) continue;
          if (hy > tip[1] + 0.32 + (hx - tip[0]) * 0.1) continue;
          for (var hz = -0.34; hz <= 0.35; hz += sp) {
            var dd = Math.hypot(hx - tip[0], hy - tip[1]);
            st.push(sphere([hx, hy, hz], r, clamp(0.1 + 0.7 * Math.exp(-dd * dd / 0.12), 0, 1)));
          }
        }
      }
      // shell: arc from tooth to back, extruded; thickness 0.04
      var top = [], bot = [], sT = [], sB = [], n = 20;
      for (var i = 0; i <= n; i++) {
        var a = a0 + (a1 - a0) * i / n, s = clamp(0.1 + 0.9 * Math.pow(1 - i / n, 1.8), 0, 1);
        top.push([C[0] + RB * Math.cos(a), C[1] + RB * Math.sin(a)]);
        bot.push([C[0] + (RB + 0.045) * Math.cos(a), C[1] + (RB + 0.045) * Math.sin(a)]);
        sT.push(s); sB.push(s * 0.9);
      }
      extrude(st, bot, top, sB, sT, -Zh, Zh, 4);
      // back plate up to the arm, and the arm
      var e = top[n];
      box(st, e[0], e[0] + 0.05, e[1], e[1] + 0.42, -Zh, Zh, INK);
      box(st, e[0] - 0.05, e[0] + 0.65, e[1] + 0.36, e[1] + 0.48, -0.09, 0.09, STEEL);
      // side plates (far one solid, near one only outlined so the soil inside stays visible)
      var side = [tip].concat(top).concat([[e[0], e[1] + 0.42]]);
      var sp3 = face(side.map(function (p) { return [p[0], p[1], -Zh]; }), 0, { col: [190, 190, 186] }); sp3.back = 1; st.push(sp3);
      st.push(line(side.map(function (p) { return [p[0], p[1], Zh]; }).concat([[tip[0], tip[1], Zh]]), 'rgba(0,0,0,.55)', 1));
      return { cam: { t: [0, 0.35, 0], d: 4.2, pitch: 0.42, yaw: 0.5, sway: 0.28, zoom: 1.25 }, stat: st };
    },

    /* Grain pile on a plate supported at both ends: grains by contact force (largest at the
       bottom centre), plate by bending stress (largest at mid-span). */
    plate: function () {
      var st = [], L = 1.45, h = 0.07, W = 0.5, n = 28, i;
      function defl(x) { return -0.1 * Math.cos(Math.PI * x / (2 * L)); }
      function stress(x) { return clamp(1 - (x / L) * (x / L), 0, 1); }
      var top = [], bot = [], sT = [], sB = [];
      for (i = 0; i <= n; i++) {
        var x = -L + 2 * L * i / n, y = defl(x);
        top.push([x, y + h]); bot.push([x, y]); sT.push(stress(x) * 0.95); sB.push(stress(x));
      }
      extrude(st, top, bot, sT, sB, -W, W, 6);
      // supports
      [-L + 0.08, L - 0.08].forEach(function (x) {
        var y = defl(x), p = function (a, b, z) { return [a, b, z]; };
        st.push(face([p(x, y - 0.01, W), p(x - 0.11, y - 0.24, W), p(x + 0.11, y - 0.24, W)], 0, { col: INK }));
        st.push(face([p(x, y - 0.01, -W), p(x + 0.11, y - 0.24, -W), p(x - 0.11, y - 0.24, -W)], 0, { col: INK }));
        st.push(face([p(x, y - 0.01, W), p(x, y - 0.01, -W), p(x - 0.11, y - 0.24, -W), p(x - 0.11, y - 0.24, W)], 0, { col: INK }));
        st.push(face([p(x + 0.11, y - 0.24, W), p(x + 0.11, y - 0.24, -W), p(x, y - 0.01, -W), p(x, y - 0.01, W)], 0, { col: INK }));
      });
      // pile: layers of grains, shrinking upward
      var r = 0.075, sp = 0.16, K = 6;
      for (var k = 0; k < K; k++) {
        var half = 0.95 - k * 0.16, zh = Math.min(W - r, 0.42 - k * 0.07);
        if (zh < 0) zh = 0;
        for (var gx = -half + (k % 2) * sp / 2; gx <= half + 1e-6; gx += sp) {
          for (var gz = -zh + (k % 2) * sp / 2; gz <= zh + 1e-6; gz += sp) {
            var gy = defl(gx) + h + r + k * sp * 0.8;
            var s = clamp((1 - k / K) * (1 - 0.65 * Math.abs(gx) / 1.0) * 1.05, 0.05, 1);
            st.push(sphere([gx, gy, gz], r, s));
          }
        }
      }
      return { cam: { t: [0, 0.25, 0], d: 4.1, pitch: 0.45, yaw: 0.5, sway: 0.3, zoom: 1.25 }, stat: st };
    },

    /* Laminar channel flow over a grain bed: flow speed on the back wall (fastest at mid-height),
       grains by drag (highest for those that stick up into faster flow). */
    channel: function () {
      var st = [], X = 1.7, H = 1, Z = 0.45, nx = 30, ny = 14, i, j;
      function u(y) { var q = clamp(y / H, 0, 1); return 4 * q * (1 - q); }
      for (i = 0; i < nx; i++) {
        for (j = 0; j < ny; j++) {
          var x0 = -X + 2 * X * i / nx, x1 = -X + 2 * X * (i + 1) / nx, y0 = H * j / ny, y1 = H * (j + 1) / ny;
          st.push(face([[x0, y0, -Z], [x1, y0, -Z], [x1, y1, -Z], [x0, y1, -Z]], u((y0 + y1) / 2) * 0.96, { cull: 0 }));
        }
      }
      var fl = face([[-X, 0, Z], [X, 0, Z], [X, 0, -Z], [-X, 0, -Z]], 0, { col: PALE }); fl.back = 1; st.push(fl);
      // channel edges
      st.push(line([[-X, H, Z], [X, H, Z]], 'rgba(0,0,0,.35)', 1));
      st.push(line([[-X, 0, Z], [X, 0, Z]], 'rgba(0,0,0,.6)', 1));
      st.push(line([[-X, H, -Z], [-X, H, Z], [-X, 0, Z]], 'rgba(0,0,0,.35)', 1));
      st.push(line([[X, H, -Z], [X, H, Z], [X, 0, Z]], 'rgba(0,0,0,.35)', 1));
      // grains on the floor (deterministic scatter)
      var seed = 7;
      function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
      for (i = 0; i < 26; i++) {
        var r = 0.05 + rnd() * 0.07, gx = -X + 0.15 + rnd() * (2 * X - 0.3), gz = -Z + 0.1 + rnd() * (2 * Z - 0.2);
        st.push(sphere([gx, r, gz], r, clamp(u(2 * r) / u(0.24) * 0.95, 0.05, 1)));
      }
      var tracers = [];
      for (j = 1; j < 8; j++) for (i = 0; i < 3; i++) tracers.push({ y: H * j / 8, z: -0.05 + (i - 1) * 0.28, o: (j * 0.37 + i * 0.29) % 1 });
      return {
        cam: { t: [0, 0.42, 0], d: 4.3, pitch: 0.28, yaw: 0.42, sway: 0.25, zoom: 1.3 },
        stat: st,
        frame: function (time) {
          var out = [];
          tracers.forEach(function (tr) {
            var sp = u(tr.y), x = -X + ((tr.o + time * 0.18 * (0.3 + sp)) % 1) * 2 * X, len = 0.12 + 0.3 * sp;
            var xa = Math.max(-X, x - len);
            out.push(line([[xa, tr.y, tr.z], [x, tr.y, tr.z]], 'rgba(20,20,20,.55)', 1.2));
          });
          return out;
        }
      };
    },

    /* Fluid–structure: an elastic plate behind a cylinder in cross-flow. Flow speed on the
       back plane, streamlines, plate by stress (highest at its root). */
    fsi: function () {
      var st = [], X = 1.7, Y = 0.8, Z = 0.4, a = 0.24, xc = -0.75, nx = 44, ny = 22, i, j;
      function vel(x, y) {
        var dx = x - xc, r2 = dx * dx + y * y, r4 = r2 * r2;
        if (r2 < a * a) return [0, 0];
        var ux = 1 - a * a * (dx * dx - y * y) / r4, uy = -2 * a * a * dx * y / r4;
        if (dx > 0) { var w = 1 - 0.85 * Math.exp(-y * y / 0.05) * Math.exp(-(dx - a) / 1.6); ux *= w; uy *= w; }
        return [ux, uy];
      }
      function spd(x, y) { var v = vel(x, y); return clamp(Math.hypot(v[0], v[1]) / 1.9, 0, 1); }
      for (i = 0; i < nx; i++) {
        for (j = 0; j < ny; j++) {
          var x0 = -X + 2 * X * i / nx, x1 = -X + 2 * X * (i + 1) / nx, y0 = -Y + 2 * Y * j / ny, y1 = -Y + 2 * Y * (j + 1) / ny;
          st.push(face([[x0, y0, -Z], [x1, y0, -Z], [x1, y1, -Z], [x0, y1, -Z]], spd((x0 + x1) / 2, (y0 + y1) / 2), { cull: 0 }));
        }
      }
      // streamlines traced through the potential flow, drawn just in front of the plane
      [-0.62, -0.4, -0.18, 0.18, 0.4, 0.62].forEach(function (y0) {
        var p = [-X, y0], pts = [];
        for (var k = 0; k < 400 && p[0] < X; k++) {
          pts.push([p[0], p[1], -Z + 0.01]);
          var v = vel(p[0], p[1]), m = Math.hypot(v[0], v[1]) || 1;
          p = [p[0] + 0.03 * v[0] / m, clamp(p[1] + 0.03 * v[1] / m, -Y, Y)];
        }
        var l = line(pts, 'rgba(255,255,255,.7)', 0.9);
        l.c = [0, 0, -Z + 0.01];
        st.push(l);
      });
      // cylinder
      var nc = 24;
      for (i = 0; i < nc; i++) {
        var t0 = 2 * Math.PI * i / nc, t1 = 2 * Math.PI * (i + 1) / nc;
        st.push(face([[xc + a * Math.cos(t0), a * Math.sin(t0), Z], [xc + a * Math.cos(t0), a * Math.sin(t0), -Z], [xc + a * Math.cos(t1), a * Math.sin(t1), -Z], [xc + a * Math.cos(t1), a * Math.sin(t1), Z]].reverse(), 0, { col: [40, 40, 40] }));
      }
      var cap = [];
      for (i = 0; i < nc; i++) cap.push([xc + a * Math.cos(2 * Math.PI * i / nc), a * Math.sin(2 * Math.PI * i / nc), Z]);
      st.push(face(cap, 0, { col: [58, 58, 58] }));
      var L = 1.0, x0p = xc + a - 0.01, hh = 0.025;
      return {
        cam: { t: [0, 0, 0], d: 4.0, pitch: 0.3, yaw: 0.45, sway: 0.25, zoom: 1.32 },
        stat: st,
        frame: function (time) {
          var out = [], A = 0.16 * Math.sin(time * 1.6), top = [], bot = [], sT = [], sB = [], n = 14;
          for (var q = 0; q <= n; q++) {
            var xi = q / n, x = x0p + L * xi, y = A * xi * xi, s = clamp(Math.pow(1 - xi, 1.6) * (0.55 + 0.45 * Math.abs(A) / 0.16), 0, 1);
            top.push([x, y + hh]); bot.push([x, y - hh]); sT.push(s); sB.push(s);
          }
          extrude(out, top, bot, sT, sB, -Z + 0.02, Z - 0.02, 3);
          return out;
        }
      };
    },

    /* Thermal–structural: a strip clamped at one end, hot below and cool on top, curls upward. */
    thermal: function () {
      var st = [], W = 0.45, h = 0.16, L = 2.7, x0 = -1.3, n = 30;
      box(st, -1.55, x0, -0.45, 0.55, -W - 0.06, W + 0.06, [60, 60, 60]);
      // heat coming in from below
      for (var k = 0; k < 6; k++) {
        var hx = x0 + 0.35 + k * 0.42, pts = [];
        for (var q = 0; q <= 10; q++) pts.push([hx + 0.05 * Math.sin(q / 10 * Math.PI * 2), -0.55 + q * 0.03, 0]);
        st.push(line(pts, 'rgb(' + plasma(0.82).map(Math.round).join(',') + ')', 1.6));
      }
      return {
        cam: { t: [0, 0.1, 0], d: 4.2, pitch: 0.25, yaw: 0.5, sway: 0.25, zoom: 1.3 },
        stat: st,
        frame: function (time) {
          var out = [], kap = 0.3 + (reduce ? 0 : 0.05 * Math.sin(time * 0.9)), top = [], bot = [], sT = [], sB = [];
          for (var i = 0; i <= n; i++) {
            var s = L * i / n, th = kap * s, cx = x0 + Math.sin(th) / kap, cy = (1 - Math.cos(th)) / kap - h / 2;
            var nxv = -Math.sin(th), nyv = Math.cos(th);
            top.push([cx + nxv * h / 2, cy + nyv * h / 2]); bot.push([cx - nxv * h / 2, cy - nyv * h / 2]);
            var along = 1 - 0.18 * i / n;
            sT.push(0.08 * along); sB.push(0.97 * along);
          }
          extrude(out, top, bot, sT, sB, -W, W, 4);
          return out;
        }
      };
    },

    /* Cloth draped over a bottle; the heatmap is the local uncertainty computed with the run:
       low everywhere, higher at folds, where the cloth meets the floor and at the bottle rim. */
    cloth: function () {
      var st = [], N = 44, E = 1.45, Hb = 1.0, rb = 0.3, i, j;
      var hgt = [], X = [], Zs = [];
      for (j = 0; j <= N; j++) {
        hgt.push([]);
        for (i = 0; i <= N; i++) {
          var x = -E + 2 * E * i / N, z = -E + 2 * E * j / N, r = Math.hypot(x, z), th = Math.atan2(z, x), hgtv;
          if (r < rb) hgtv = Hb + 0.02;
          else {
            var q = clamp((r - rb) / 0.78, 0, 1);
            hgtv = (Hb + 0.02) * Math.pow(1 - q, 1.7);
            var amp = 0.1 * Math.sin(Math.PI * clamp((r - rb) / 0.95, 0, 1));
            hgtv += amp * (0.6 * Math.cos(5 * th + 0.5) + 0.4 * Math.cos(9 * th - 1.1));
            if (r > 1.0) hgtv += 0.03 * Math.max(0, Math.cos(4 * th + r * 3));
          }
          hgt[j].push(Math.max(0.005, hgtv));
        }
      }
      // uncertainty: base everywhere + curvature (folds, rim) + floor contact ring
      var U = [], umax = 0;
      for (j = 0; j <= N; j++) {
        U.push([]);
        for (i = 0; i <= N; i++) {
          var c = 0;
          if (i > 0 && i < N && j > 0 && j < N) c = Math.abs(hgt[j][i - 1] + hgt[j][i + 1] + hgt[j - 1][i] + hgt[j + 1][i] - 4 * hgt[j][i]);
          var xx = -E + 2 * E * i / N, zz = -E + 2 * E * j / N, rr = Math.hypot(xx, zz);
          var contact = Math.exp(-Math.pow((rr - 1.08) / 0.1, 2));
          U[j].push(c * 9 + contact * 0.55);
        }
      }
      for (var pass = 0; pass < 2; pass++) { // smooth
        var V = U.map(function (row) { return row.slice(); });
        for (j = 1; j < N; j++) for (i = 1; i < N; i++) V[j][i] = (U[j][i] * 4 + U[j][i - 1] + U[j][i + 1] + U[j - 1][i] + U[j + 1][i]) / 8;
        U = V;
      }
      for (j = 0; j <= N; j++) for (i = 0; i <= N; i++) umax = Math.max(umax, U[j][i]);
      for (j = 0; j < N; j++) {
        for (i = 0; i < N; i++) {
          var P = function (a, b) { return [-E + 2 * E * a / N, hgt[b][a], -E + 2 * E * b / N]; };
          var s = (U[j][i] + U[j][i + 1] + U[j + 1][i] + U[j + 1][i + 1]) / 4 / umax;
          st.push(face([P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j)], clamp(0.1 + 0.9 * Math.pow(s, 0.8), 0, 1), { cull: 0 }));
        }
      }
      // floor grid
      for (var g = -4; g <= 4; g++) {
        var gl = line([[g * 0.45, 0, -1.9], [g * 0.45, 0, 1.9]], 'rgba(255,255,255,.07)', 1); gl.c[1] = -1; gl.back = 1; st.push(gl);
        var gm = line([[-1.9, 0, g * 0.45], [1.9, 0, g * 0.45]], 'rgba(255,255,255,.07)', 1); gm.back = 1; st.push(gm);
      }
      return { cam: { t: [0, 0.32, 0], d: 4.6, pitch: 0.5, yaw: 0.6, sway: 0, spin: 0.12, top: 0.27, pad: 0.03 }, stat: st, dark: true };
    }
  };

  /* ---------- renderer ---------- */
  function Scene(cv) {
    this.cv = cv;
    this.ctx = cv.getContext('2d');
    this.def = SCENES[cv.getAttribute('data-scene')]();
    this.t0 = 0;
    this.time = 0;
  }
  Scene.prototype.size = function () {
    var r = this.cv.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, r.width < 500 ? 2 : 1.75);
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
    var W = Math.round(this.w * dpr), H = Math.round(this.h * dpr);
    if (this.cv.width !== W || this.cv.height !== H) { this.cv.width = W; this.cv.height = H; }
    this.dpr = dpr;
  };
  Scene.prototype.draw = function (time) {
    var d = this.def, cam = d.cam, ctx = this.ctx, w = this.w, h = this.h;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var yaw = cam.yaw + (cam.spin ? time * cam.spin : cam.sway * Math.sin(time * 0.35));
    var V = view(cam, yaw), C = V.C, W3 = V.W, U3 = V.U, V3 = V.V;
    if (!this.fit) this.fit = fitScene(d);
    var top = (cam.top || 0) * h, hh = h - top;
    var F = this.fit, f = Math.min(w * (1 - 2 * F.pad) / F.w, hh * (1 - 2 * F.pad) / F.h);
    var cx = w / 2 - F.mx * f, cy = top + hh / 2 + F.my * f;
    function proj(p) {
      var q = sub(p, C), z = -dot(q, W3);
      return [cx + dot(q, U3) * f / z, cy - dot(q, V3) * f / z, z];
    }
    var prims = d.stat.concat(d.frame ? d.frame(time) : []), list = [];
    for (var i = 0; i < prims.length; i++) {
      var p = prims[i];
      if (p.k === 0 && p.cull) {
        var facing = dot(p.n, sub(C, p.c));
        if (p.cull === 1 && facing <= 0) continue;
        if (p.cull === -1 && facing >= 0) continue;
      }
      var depth = -dot(sub(p.c, C), W3);
      if (p.back) depth += 100;
      list.push([depth, p]);
    }
    list.sort(function (a, b) { return b[0] - a[0]; });
    ctx.lineJoin = 'round';
    for (i = 0; i < list.length; i++) {
      p = list[i][1];
      if (p.k === 0) {
        var base = p.col || plasma(p.s), lam = Math.abs(dot(p.n, LIGHT)), sh = p.col ? 0.55 + 0.45 * lam : 0.7 + 0.3 * lam;
        var col = 'rgb(' + Math.round(base[0] * sh) + ',' + Math.round(base[1] * sh) + ',' + Math.round(base[2] * sh) + ')';
        ctx.beginPath();
        for (var j = 0; j < p.v.length; j++) { var s = proj(p.v[j]); if (j) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); }
        ctx.closePath();
        ctx.fillStyle = col; ctx.fill();
        ctx.strokeStyle = col; ctx.lineWidth = 0.6; ctx.stroke();
      } else if (p.k === 1) {
        var c = proj(p.c), rr = p.r * f / c[2], bc = plasma(p.s);
        ctx.beginPath(); ctx.arc(c[0], c[1], rr, 0, 6.2832);
        ctx.fillStyle = 'rgb(' + Math.round(bc[0] * 0.9) + ',' + Math.round(bc[1] * 0.9) + ',' + Math.round(bc[2] * 0.9) + ')'; ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 0.6; ctx.stroke();
        ctx.beginPath(); ctx.arc(c[0] - rr * 0.3, c[1] - rr * 0.32, rr * 0.42, 0, 6.2832);
        ctx.fillStyle = 'rgba(255,255,255,.2)'; ctx.fill();
      } else {
        ctx.beginPath();
        for (j = 0; j < p.v.length; j++) { s = proj(p.v[j]); if (j) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); }
        ctx.strokeStyle = p.col; ctx.lineWidth = p.w; ctx.stroke();
      }
    }
  };

  function view(cam, yaw) {
    var C = [cam.t[0] + cam.d * Math.sin(yaw) * Math.cos(cam.pitch), cam.t[1] + cam.d * Math.sin(cam.pitch), cam.t[2] + cam.d * Math.cos(yaw) * Math.cos(cam.pitch)];
    var W = norm(sub(C, cam.t)), U = norm(cross([0, 1, 0], W));
    return { C: C, W: W, U: U, V: cross(W, U) };
  }
  /* frame each scene: projected extents (focal length 1) over the camera's whole sway */
  function fitScene(d) {
    var cam = d.cam, yaws = [], prims = d.stat.concat(d.frame ? d.frame(0) : []), x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, i, k;
    if (cam.spin) for (k = 0; k < 12; k++) yaws.push(k * Math.PI / 6);
    else yaws = [cam.yaw - cam.sway, cam.yaw, cam.yaw + cam.sway];
    yaws.forEach(function (yaw) {
      var V = view(cam, yaw);
      function add(p, r) {
        var q = sub(p, V.C), z = -dot(q, V.W), x = dot(q, V.U) / z, y = dot(q, V.V) / z, e = (r || 0) / z;
        x0 = Math.min(x0, x - e); x1 = Math.max(x1, x + e); y0 = Math.min(y0, y - e); y1 = Math.max(y1, y + e);
      }
      for (i = 0; i < prims.length; i++) {
        var p = prims[i];
        if (p.back) continue;
        if (p.k === 1) add(p.c, p.r); else for (k = 0; k < p.v.length; k++) add(p.v[k]);
      }
    });
    return { w: x1 - x0, h: y1 - y0, mx: (x0 + x1) / 2, my: (y0 + y1) / 2, pad: cam.pad || 0.04 };
  }

  var scenes = [], visible = new Set(), raf = 0, last = 0, start = performance.now();
  canvases.forEach(function (cv) {
    var sc;
    try { sc = new Scene(cv); } catch (e) { return; }
    scenes.push(sc);
    var fig = cv.closest('[data-s3d]');
    if (fig) fig.classList.add('s3d-on');
    var svg = fig && fig.querySelector('svg[data-vb3d]');
    if (svg) svg.setAttribute('viewBox', svg.getAttribute('data-vb3d'));
    sc.size(); sc.draw(reduce ? 0 : 0);
  });

  function loop(now) {
    raf = 0;
    if (!visible.size) return;
    if (now - last >= 33) { // ~30 fps is plenty for slow motion
      last = now;
      var t = (now - start) / 1000;
      visible.forEach(function (sc) { sc.draw(t); });
    }
    raf = requestAnimationFrame(loop);
  }
  if (!reduce && 'IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        var sc = scenes.filter(function (s) { return s.cv === e.target; })[0];
        if (!sc) return;
        if (e.isIntersecting) visible.add(sc); else visible.delete(sc);
      });
      if (visible.size && !raf) raf = requestAnimationFrame(loop);
    }, { rootMargin: '80px 0px' });
    scenes.forEach(function (s) { io.observe(s.cv); });
  }
  var rt = 0;
  window.addEventListener('resize', function () {
    clearTimeout(rt);
    rt = setTimeout(function () {
      var t = reduce ? 0 : (performance.now() - start) / 1000;
      scenes.forEach(function (s) { s.size(); s.draw(t); });
    }, 120);
  });
})();
