/* Kinetra Labs hero: a point cloud settles into a twin of a cloth and a bottle, then the cloth drops. Source file.
   The site loads the bundled build at js/hero.js (see README "Rebuild the 3D hero").

   - Scrolling drives the first part: grey points (a rough scan) condense onto the surfaces of a cloth and a bottle,
     and the solid twin fades in. The hero and the strip under it stay pinned for a short run of scroll meanwhile.
   - Then the cloth is released and falls onto the bottle under real cloth physics: mass-spring (structural, shear,
     bend), Verlet integration at 120 Hz, 8 constraint passes, collision with the bottle and the floor.
   - The points ride on the live cloth (barycentric samples of its triangles), so they fall with it.
   - No pointer interaction. Phones get fewer nodes and points.
   prefers-reduced-motion: no pinned run; the settled twin is drawn once as a still.
   No WebGL: the static SVG drawing in the page stays.
*/
import {
  WebGLRenderer, Scene, PerspectiveCamera, BufferGeometry, BufferAttribute, Float32BufferAttribute, Mesh, Points,
  PointsMaterial, MeshStandardMaterial, LineSegments, LineBasicMaterial, DirectionalLight, HemisphereLight,
  DoubleSide, Vector2, Vector3, LatheGeometry, SRGBColorSpace
} from 'three';

const canvas = document.getElementById('hero-canvas');
const host = canvas && canvas.parentElement;
const track = document.querySelector('.hero-track');
const pin = document.querySelector('.hero-pin');
const runway = document.querySelector('.hero-runway');
const readout = document.getElementById('sim-readout');
const meter = [...document.querySelectorAll('#sim-meter li')];
const heatKey = document.getElementById('sim-heat');
const heatMaxEl = document.getElementById('sim-heat-max');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const small = matchMedia('(max-width: 800px), (pointer: coarse)').matches;

let renderer = null;
try { renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' }); } catch (e) { renderer = null; }
function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function init() {
  document.documentElement.classList.add('webgl');
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = SRGBColorSpace;
  const scene = new Scene();
  const camera = new PerspectiveCamera(32, 1, 0.1, 60);
  const look = new Vector3(0.05, 0.55, 0);
  scene.add(new HemisphereLight(0xffffff, 0x6f6f6f, 1.25));
  const sun = new DirectionalLight(0xffffff, 2.1); sun.position.set(-4, 5, 3); scene.add(sun);
  const R = rand(7);

  /* ---------- bottle: a lathe profile used for drawing, sampling and collision ---------- */
  const BX = -0.32, BZ = 0.05, BH = 1.16;
  const prof = (y) => {
    if (y < 0.06) return 0.27 + y * 0.5;
    if (y < 0.70) return 0.30;
    if (y < 0.95) { const t = (y - 0.70) / 0.25; return 0.30 - 0.19 * (0.5 - 0.5 * Math.cos(Math.PI * t)); }
    return 0.11;
  };
  const lathePts = [];
  for (let i = 0; i <= 40; i++) { const y = (i / 40) * BH; lathePts.push(new Vector2(prof(y), y)); }
  lathePts.unshift(new Vector2(0, 0)); lathePts.push(new Vector2(0, BH));
  const bottleGeo = new LatheGeometry(lathePts, 48);
  const bottleMat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.15, transparent: true, opacity: 0, depthWrite: false });
  const bottle = new Mesh(bottleGeo, bottleMat); bottle.position.set(BX, 0, BZ); scene.add(bottle);
  // grid lines on the bottle: rings and meridians, the same drawing language as the cloth grid
  const bl = [];
  for (const y of [0.02, 0.24, 0.47, 0.70, 0.84, 0.95, 1.05, BH]) {
    const r = prof(Math.min(y, BH - 0.001));
    for (let a = 0; a < 48; a++) { const t0 = a / 48 * Math.PI * 2, t1 = (a + 1) / 48 * Math.PI * 2; bl.push(Math.cos(t0) * r, y, Math.sin(t0) * r, Math.cos(t1) * r, y, Math.sin(t1) * r); }
  }
  for (let m = 0; m < 12; m++) {
    const t = m / 12 * Math.PI * 2;
    for (let i = 0; i < 40; i++) { const y0 = i / 40 * BH, y1 = (i + 1) / 40 * BH; bl.push(Math.cos(t) * prof(y0), y0, Math.sin(t) * prof(y0), Math.cos(t) * prof(y1), y1, Math.sin(t) * prof(y1)); }
  }
  const bgeo = new BufferGeometry(); bgeo.setAttribute('position', new Float32BufferAttribute(bl, 3));
  const bottleLines = new LineSegments(bgeo, new LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0 }));
  bottleLines.position.copy(bottle.position); scene.add(bottleLines);

  /* ---------- cloth (the site's model, square and held flat above the bottle) ---------- */
  const CX = small ? 28 : 40, CY = CX, N = CX * CY;
  const WID = 2.7, HOLD = 1.78, CZ0 = 0.1;
  const rest = WID / (CX - 1);
  const pos = new Float32Array(N * 3), prev = new Float32Array(N * 3), flat = new Float32Array(N * 3);
  const idx = (i, j) => j * CX + i;
  for (let j = 0; j < CY; j++) for (let i = 0; i < CX; i++) {
    const k = idx(i, j) * 3;
    flat[k] = BX + 0.18 - WID / 2 + i * rest; flat[k + 1] = HOLD; flat[k + 2] = CZ0 - WID / 2 + j * rest;
  }
  const springs = [];
  const add = (a, b, L) => springs.push(a, b, L);
  for (let j = 0; j < CY; j++) for (let i = 0; i < CX; i++) {
    const a = idx(i, j);
    if (i < CX - 1) add(a, idx(i + 1, j), rest);
    if (j < CY - 1) add(a, idx(i, j + 1), rest);
    if (i < CX - 1 && j < CY - 1) { add(a, idx(i + 1, j + 1), rest * Math.SQRT2); add(idx(i + 1, j), idx(i, j + 1), rest * Math.SQRT2); }
    if (i < CX - 2) add(a, idx(i + 2, j), rest * 2);
    if (j < CY - 2) add(a, idx(i, j + 2), rest * 2);
  }
  const S = new Float32Array(springs), SPRINGS = S.length / 3;
  // FEM-style strain field shown on the cloth once it drops: per-node mean stretch of its structural springs
  const STRUCT = [];
  for (let s = 0; s < SPRINGS; s++) if (Math.abs(S[s * 3 + 2] - rest) < 1e-6) STRUCT.push(s);
  const nodeStrain = new Float32Array(N), nodeCount = new Float32Array(N);
  for (const s of STRUCT) { nodeCount[S[s * 3]]++; nodeCount[S[s * 3 + 1]]++; }
  const SMAX = 0.06; // top of the colour scale (6 % strain); same scale as the legend in index.html
  const HEAT = [[43, 58, 143], [47, 143, 196], [95, 192, 160], [232, 197, 71], [214, 69, 47]].map((c) => c.map((v) => Math.pow(v / 255, 2.2)));
  let strainMax = 0;
  let released = false, time = 0;
  function hold() { pos.set(flat); prev.set(flat); released = false; }
  hold();

  // Collision by projection. During the constraint passes only positions move; at the end of the step the
  // normal part of each contact's velocity is removed and the tangential part is damped (friction).
  function project(n, nx, ny, nz, px, py, pz, fric, fix) {
    const k = n * 3;
    if (fix) {
      const vx = pos[k] - prev[k], vy = pos[k + 1] - prev[k + 1], vz = pos[k + 2] - prev[k + 2];
      const vn = vx * nx + vy * ny + vz * nz;
      const tx = (vx - vn * nx) * fric, ty = (vy - vn * ny) * fric, tz = (vz - vn * nz) * fric;
      prev[k] = px - tx; prev[k + 1] = py - ty; prev[k + 2] = pz - tz;
    }
    pos[k] = px; pos[k + 1] = py; pos[k + 2] = pz;
  }
  function collide(fix) {
    const eps = 0.018, be = 0.04;
    for (let n = 0; n < N; n++) {
      const k = n * 3;
      if (pos[k + 1] < eps) project(n, 0, 1, 0, pos[k], eps, pos[k + 2], 0.55, fix);
      const y = pos[k + 1];
      if (y < BH + be) {
        const dx = pos[k] - BX, dz = pos[k + 2] - BZ, d = Math.sqrt(dx * dx + dz * dz) || 1e-6;
        const r = prof(Math.max(0, y)) + be;
        if (d < r) {
          const up = BH + be - y, out = r - d;
          if (up < out) project(n, 0, 1, 0, pos[k], BH + be, pos[k + 2], 0, fix);
          else project(n, dx / d, 0, dz / d, BX + dx / d * r, y, BZ + dz / d * r, 0.45, fix);
        }
      }
    }
  }
  function step(dt) {
    time += dt;
    if (!released) return;
    const g = -9.8 * dt * dt, damp = 0.991;
    for (let n = 0; n < N; n++) {
      const k = n * 3, x = pos[k], y = pos[k + 1], z = pos[k + 2];
      const vx = (x - prev[k]) * damp, vy = (y - prev[k + 1]) * damp, vz = (z - prev[k + 2]) * damp;
      prev[k] = x; prev[k + 1] = y; prev[k + 2] = z;
      pos[k] = x + vx; pos[k + 1] = y + vy + g; pos[k + 2] = z + vz;
    }
    for (let it = 0; it < 8; it++) {
      for (let s = 0; s < SPRINGS; s++) {
        const a = S[s * 3] * 3, b = S[s * 3 + 1] * 3, L = S[s * 3 + 2];
        const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, f = (d - L) / d * 0.5;
        pos[a] += dx * f; pos[a + 1] += dy * f; pos[a + 2] += dz * f;
        pos[b] -= dx * f; pos[b + 1] -= dy * f; pos[b + 2] -= dz * f;
      }
      collide(false);
    }
    collide(true);
  }

  const posAttr = new BufferAttribute(pos, 3);
  const geo = new BufferGeometry(); geo.setAttribute('position', posAttr);
  const tri = [];
  for (let j = 0; j < CY - 1; j++) for (let i = 0; i < CX - 1; i++) { const a = idx(i, j), b = idx(i + 1, j), c = idx(i, j + 1), d = idx(i + 1, j + 1); tri.push(a, c, b, b, c, d); }
  geo.setIndex(tri); geo.computeVertexNormals();
  const clothMat = new MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.9, side: DoubleSide, transparent: true, opacity: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const colors = new Float32Array(N * 3).fill(1);
  const colAttr = new BufferAttribute(colors, 3); geo.setAttribute('color', colAttr);
  clothMat.vertexColors = true;
  let heatMix = 0, heatT = 0;
  function paintStrain(mix) {
    nodeStrain.fill(0);
    let mx = 0;
    for (const s of STRUCT) {
      const a = S[s * 3], b = S[s * 3 + 1], L = S[s * 3 + 2], ka = a * 3, kb = b * 3;
      const dx = pos[kb] - pos[ka], dy = pos[kb + 1] - pos[ka + 1], dz = pos[kb + 2] - pos[ka + 2];
      const e = Math.abs(Math.sqrt(dx * dx + dy * dy + dz * dz) / L - 1);
      nodeStrain[a] += e; nodeStrain[b] += e;
    }
    for (let n = 0; n < N; n++) {
      const e = nodeStrain[n] / nodeCount[n]; if (e > mx) mx = e;
      let v = Math.min(1, e / SMAX) * (HEAT.length - 1);
      const i = Math.min(HEAT.length - 2, v | 0), f = v - i, A = HEAT[i], B = HEAT[i + 1], k = n * 3;
      for (let c = 0; c < 3; c++) colors[k + c] = 1 + ((A[c] + (B[c] - A[c]) * f) - 1) * mix;
    }
    colAttr.needsUpdate = true;
    return mx;
  }
  const cloth = new Mesh(geo, clothMat); cloth.frustumCulled = false; scene.add(cloth);
  const lgeo = new BufferGeometry(); lgeo.setAttribute('position', posAttr);
  const lines = [];
  for (let j = 0; j < CY; j += 2) for (let i = 0; i < CX - 1; i++) lines.push(idx(i, j), idx(i + 1, j));
  for (let i = 0; i < CX; i += 2) for (let j = 0; j < CY - 1; j++) lines.push(idx(i, j), idx(i, j + 1));
  lgeo.setIndex(lines);
  const gridMat = new LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0 });
  const grid = new LineSegments(lgeo, gridMat); grid.frustumCulled = false; scene.add(grid);

  /* ---------- points ---------- */
  const NC = small ? 8000 : 25000, NB = small ? 3200 : 9500, NF = small ? 3000 : 7000;
  // cloth samples: cell, triangle half, barycentrics
  const cs = new Uint32Array(NC * 3), cw = new Float32Array(NC * 3);
  for (let p = 0; p < NC; p++) {
    const i = Math.floor(R() * (CX - 1)), j = Math.floor(R() * (CY - 1));
    let u = R(), v = R(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const lo = R() < 0.5;
    const a = lo ? idx(i, j) : idx(i + 1, j + 1), b = idx(i + 1, j), c = idx(i, j + 1);
    cs[p * 3] = a; cs[p * 3 + 1] = b; cs[p * 3 + 2] = c; cw[p * 3] = 1 - u - v; cw[p * 3 + 1] = u; cw[p * 3 + 2] = v;
  }
  const bt = new Float32Array(NB * 3);
  for (let p = 0; p < NB; p++) {
    const y = R() * BH, t = R() * Math.PI * 2, r = prof(y) + (R() - 0.5) * 0.012;
    bt[p * 3] = BX + Math.cos(t) * r; bt[p * 3 + 1] = y; bt[p * 3 + 2] = BZ + Math.sin(t) * r;
  }
  const ft = new Float32Array(NF * 3);
  for (let p = 0; p < NF; p++) {
    const r = 2.5 * Math.sqrt(R()) * (0.5 + 0.5 * R()), t = R() * Math.PI * 2;
    ft[p * 3] = Math.cos(t) * r; ft[p * 3 + 1] = 0; ft[p * 3 + 2] = Math.sin(t) * r * 0.9;
  }
  // scatter offsets and per-point delays: points start loose, like a noisy scan, and settle in waves
  function makeCloud(n, spread) {
    const off = new Float32Array(n * 3), delay = new Float32Array(n), col = new Float32Array(n * 3);
    for (let p = 0; p < n; p++) {
      const t = R() * Math.PI * 2, u = R() * 2 - 1, s = Math.sqrt(1 - u * u), m = spread * (0.25 + Math.pow(R(), 0.6));
      off[p * 3] = Math.cos(t) * s * m; off[p * 3 + 1] = u * m * 0.8; off[p * 3 + 2] = Math.sin(t) * s * m;
      delay[p] = R() * 0.4;
      const g = 0.16 + R() * 0.42; col[p * 3] = g; col[p * 3 + 1] = g; col[p * 3 + 2] = g;
    }
    const out = new Float32Array(n * 3);
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(out, 3)); g.setAttribute('color', new BufferAttribute(col, 3));
    const mat = new PointsMaterial({ size: small ? 1.8 : 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 1, depthWrite: false });
    const pts = new Points(g, mat); pts.frustumCulled = false; scene.add(pts);
    return { n, off, delay, out, g, mat };
  }
  const cc = makeCloud(NC, 1.1), bc = makeCloud(NB, 0.9), fc = makeCloud(NF, 0.7);
  const TOTAL = NC + NB + NF;

  function place(cloud, target, c, getTarget) {
    const { n, off, delay, out } = cloud;
    for (let p = 0; p < n; p++) {
      const k = Math.min(1, Math.max(0, (c - delay[p]) / 0.6));
      const e = Math.pow(1 - k * k * (3 - 2 * k), 1.4);
      const q = p * 3;
      let tx, ty, tz;
      if (getTarget) { [tx, ty, tz] = getTarget(p); } else { tx = target[q]; ty = target[q + 1]; tz = target[q + 2]; }
      const w = e * 0.03;
      out[q] = tx + off[q] * e + Math.sin(time * 0.7 + p) * w;
      out[q + 1] = ty + off[q + 1] * e + Math.cos(time * 0.5 + p * 1.3) * w;
      out[q + 2] = tz + off[q + 2] * e;
    }
    cloud.g.attributes.position.needsUpdate = true;
  }
  const tmp = [0, 0, 0];
  const clothTarget = (p) => {
    const a = cs[p * 3] * 3, b = cs[p * 3 + 1] * 3, c = cs[p * 3 + 2] * 3, wa = cw[p * 3], wb = cw[p * 3 + 1], wc = cw[p * 3 + 2];
    tmp[0] = pos[a] * wa + pos[b] * wb + pos[c] * wc;
    tmp[1] = pos[a + 1] * wa + pos[b + 1] * wb + pos[c + 1] * wc + 0.006;
    tmp[2] = pos[a + 2] * wa + pos[b + 2] * wb + pos[c + 2] * wc;
    return tmp;
  };

  /* ---------- layout ---------- */
  function layout() {
    const r = host.getBoundingClientRect(), w = Math.max(1, r.width), h = Math.max(1, r.height);
    // side by side, the canvas reaches --sim-bleed-left px past the left edge of the box (style.css);
    // the camera keeps framing the box and the extra strip just shows more of the scene to the left
    const bleed = Math.max(0, Math.round(canvas.getBoundingClientRect().width - w));
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, small ? 1.5 : 2));
    renderer.setSize(w + bleed, h, false);
    camera.aspect = w / h;
    if (bleed) camera.setViewOffset(w, h, -bleed, 0, w + bleed, h); else camera.clearViewOffset();
    const t = Math.tan((camera.fov * Math.PI / 180) / 2);
    const dist = Math.max(1.55 / t, 2.0 / (t * camera.aspect)) * (small ? 1.02 : 1.1);
    // side by side with the text: aim a little left of the scene so it sits towards the right, clear of the headline
    look.x = camera.aspect > 0.9 && !small ? -0.22 : 0.05;
    camera.position.set(look.x + dist * 0.42, look.y + dist * 0.42, dist * 0.8);
    camera.lookAt(look); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  }

  /* ---------- progress: the scroll run under the pinned hero ---------- */
  let p = 0;
  // A pin taller than the screen sticks as low as it can (its bottom edge at the bottom of the screen), but never
  // so high that the canvas slides under the header: the canvas must stay in view while the points settle.
  let pinTop = 0;
  function placePin() {
    if (!pin) return;
    const simTop = host.getBoundingClientRect().top - pin.getBoundingClientRect().top;
    const nav = 60;
    pinTop = Math.round(Math.min(0, Math.max(innerHeight - pin.offsetHeight, nav - simTop)));
    pin.style.top = pinTop + 'px';
  }
  function progress() {
    if (reduce || !track || !runway) return 1;
    const run = runway.offsetHeight;
    if (run < 1) return 1;
    const scrolled = -track.getBoundingClientRect().top + pinTop;
    return Math.min(1, Math.max(0, scrolled / (run * 0.85)));
  }
  const fmt = (n) => n.toLocaleString('en-US');
  let lastState = -1;
  function setState(s) {
    if (s === lastState) return; lastState = s;
    meter.forEach((li, i) => li.classList.toggle('on', i === s));
    if (readout) readout.textContent = [
      `${fmt(TOTAL)} points, scattered the way a rough scan leaves them.`,
      `The points settle into surfaces: a cloth of ${fmt(N)} nodes and a bottle.`,
      `Cloth: ${fmt(N)} nodes, ${fmt(SPRINGS)} springs, Verlet integration at 120 Hz, 8 constraint passes.`
    ][s];
  }

  function draw() {
    const c = smooth(0, 0.62, p);
    const mesh = smooth(0.5, 0.7, p);
    if (!released && p >= 0.74) released = true;
    if (released && p < 0.5 && !reduce) hold();
    place(cc, null, c, clothTarget); place(bc, bt, c); place(fc, ft, c);
    cc.mat.opacity = 1 - mesh * (released ? 1 : 0.7);
    bc.mat.opacity = 1 - mesh * 0.75;
    fc.mat.opacity = 1 - mesh * 0.45;
    cc.mat.visible = cc.mat.opacity > 0.01;
    clothMat.opacity = mesh; clothMat.transparent = mesh < 1; clothMat.depthWrite = mesh > 0.5;
    gridMat.opacity = mesh * 0.42;
    bottleMat.opacity = mesh * 0.32; bottleLines.material.opacity = mesh * 0.3;
    cloth.visible = grid.visible = mesh > 0.001;
    posAttr.needsUpdate = true; geo.computeVertexNormals();
    const want = released ? 1 : 0;
    if (want || heatMix) {
      heatMix = reduce ? want : heatMix + (want - heatMix) * 0.06;
      if (Math.abs(heatMix - want) < 0.01) heatMix = want;
      const mx = paintStrain(heatMix);
      heatT++;
      if (heatT % 8 === 0 || reduce) { strainMax = mx; if (heatMaxEl) heatMaxEl.textContent = (mx * 100).toFixed(1); }
    }
    if (heatKey) heatKey.classList.toggle('on', released);
    setState(released ? 2 : mesh > 0.5 ? 1 : 0);
    renderer.render(scene, camera);
  }

  let raf = 0, last = performance.now(), acc = 0, visible = true;
  const DT = 1 / 120;
  function frame(now) {
    raf = 0;
    if (!visible || document.hidden) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    p = progress();
    acc += dt; let n = 0;
    while (acc >= DT && n < 4) { step(DT); acc -= DT; n++; }
    if (n === 4) acc = 0;
    draw();
    raf = requestAnimationFrame(frame);
  }
  function wake() { if (!raf && !reduce) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) wake(); }).observe(host);
  document.addEventListener('visibilitychange', wake);
  // redraw at the new size whenever the canvas box or the pinned block changes
  let pend = 0;
  const relayout = () => { pend = 0; placePin(); layout(); draw(); };
  const queue = () => { if (!pend) pend = requestAnimationFrame(relayout); };
  if ('ResizeObserver' in window) { new ResizeObserver(queue).observe(host); if (pin) new ResizeObserver(queue).observe(pin); }
  addEventListener('resize', queue);
  addEventListener('orientationchange', queue);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); document.documentElement.classList.remove('webgl'); });

  placePin();
  layout();
  if (reduce) {
    // static fallback: the settled twin, drawn once
    p = 1; released = true;
    for (let s = 0; s < 1400; s++) step(DT);
    draw();
  } else { p = progress(); draw(); wake(); }
}

if (renderer && host) init();
// without WebGL the static drawing stays and the page does not need the scroll run
else document.documentElement.classList.add('no-webgl');
