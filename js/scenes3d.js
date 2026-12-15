/* Kinetra Labs: the uncertainty figure, a cloth over a bottle in 3D with a heatmap (no dependencies).
   (Chart A's solver scenes are drawn by js/heat.js.)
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

  /* the site's shared heat scale (js/plasma.js) */
  function plasma(s) { return window.KLHeat ? window.KLHeat.rgb(s) : [128, 128, 128]; }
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

  /* ---------- scenes: each is a concrete simulation problem ---------- */
  var SCENES = {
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
