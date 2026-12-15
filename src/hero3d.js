/* Kinetra Labs hero: a live cloth simulation in three.js. Source file.
   The site loads the bundled build at js/hero.js (see README "Rebuild the 3D hero").

   What runs here is real physics, not decoration:
   - mass-spring cloth (structural, shear and bend springs), Verlet integration, fixed substeps
   - gravity and a light, slowly varying air load
   - the pointer drives a sphere collider into the cloth (drag on touch)
   - a tap applies an impulse to nearby nodes
   - scrolling moves the pins together, so the cloth gathers and folds
   prefers-reduced-motion: the cloth settles once and one still frame is drawn.
   No WebGL: the static SVG drawing in the page stays.
*/
import {
  WebGLRenderer, Scene, PerspectiveCamera, BufferGeometry, BufferAttribute, Mesh,
  MeshStandardMaterial, LineSegments, LineBasicMaterial, DirectionalLight, HemisphereLight,
  DoubleSide, Vector2, Vector3, Raycaster, Plane, SphereGeometry, SRGBColorSpace
} from 'three';

const canvas = document.getElementById('hero-canvas');
const host = canvas && canvas.parentElement;
const hero = document.querySelector('.hero');
const readout = document.getElementById('sim-readout');
const reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
let reduce = reduceMQ.matches;
const small = window.matchMedia('(max-width: 800px), (pointer: coarse)').matches;

let renderer = null;
try {
  renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch (e) { renderer = null; }
if (renderer && host && hero) init();

function init() {
  document.documentElement.classList.add('webgl');
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = SRGBColorSpace;

  const scene = new Scene();
  const camera = new PerspectiveCamera(34, 1, 0.1, 50);
  const look = new Vector3(0, -0.35, 0);

  scene.add(new HemisphereLight(0xffffff, 0x6f6f6f, 1.25));
  const sun = new DirectionalLight(0xffffff, 2.1);
  sun.position.set(-4, 2.5, 2.5);
  scene.add(sun);

  /* ---------- cloth model ---------- */
  const CX = small ? 34 : 48, CY = small ? 23 : 32, N = CX * CY;
  const WID = 4.2, TOP = 1.45;
  const rest = WID / (CX - 1);
  const pos = new Float32Array(N * 3), prev = new Float32Array(N * 3);
  const idx = (i, j) => j * CX + i;
  for (let j = 0; j < CY; j++) for (let i = 0; i < CX; i++) {
    const k = idx(i, j) * 3;
    // starts lying flat and falls from its pins, so the first thing you see is it dropping into folds
    pos[k] = -WID / 2 + i * rest; pos[k + 1] = TOP + Math.sin(i * 0.9) * 0.01; pos[k + 2] = -j * rest * 0.98;
    prev[k] = pos[k]; prev[k + 1] = pos[k + 1]; prev[k + 2] = pos[k + 2];
  }
  // springs: [a, b, restLength]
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
  const S = new Float32Array(springs);
  const SPRINGS = S.length / 3;
  const pins = [0, (CX - 1) >> 1, CX - 1];
  const pinBase = pins.map((i) => -WID / 2 + i * rest);
  const pinned = new Uint8Array(N); pins.forEach((i) => { pinned[idx(i, 0)] = 1; });

  const sphere = { c: new Vector3(0, -0.2, -3), goal: new Vector3(0, -0.2, -3), r: 0.5, on: false };
  let fold = 0, time = 0;

  function step(dt) {
    time += dt;
    const g = -9.8 * dt * dt, damp = 0.992;
    const air = 0.35 * dt * dt;
    for (let n = 0; n < N; n++) {
      if (pinned[n]) continue;
      const k = n * 3;
      const x = pos[k], y = pos[k + 1], z = pos[k + 2];
      const vx = (x - prev[k]) * damp, vy = (y - prev[k + 1]) * damp, vz = (z - prev[k + 2]) * damp;
      prev[k] = x; prev[k + 1] = y; prev[k + 2] = z;
      // slowly varying air load, stronger lower down where the cloth is free
      const wind = Math.sin(time * 0.9 + x * 1.3) * Math.cos(time * 0.37 + y * 0.8) * air * (TOP - y);
      pos[k] = x + vx; pos[k + 1] = y + vy + g; pos[k + 2] = z + vz + wind;
    }
    // pins: gathered towards the centre as the page scrolls (fold), corners come forward
    for (let p = 0; p < pins.length; p++) {
      const k = idx(pins[p], 0) * 3;
      const tx = pinBase[p] * (0.74 - 0.46 * fold), tz = (p === 1 ? -0.25 : 0.5) * fold;
      pos[k] += (tx - pos[k]) * 0.2; pos[k + 1] += (TOP - pos[k + 1]) * 0.2; pos[k + 2] += (tz - pos[k + 2]) * 0.2;
      prev[k] = pos[k]; prev[k + 1] = pos[k + 1]; prev[k + 2] = pos[k + 2];
    }
    sphere.c.lerp(sphere.goal, 0.25);
    for (let it = 0; it < 4; it++) {
      for (let s = 0; s < SPRINGS; s++) {
        const ia = S[s * 3], ib = S[s * 3 + 1], L = S[s * 3 + 2];
        const wa = pinned[ia] ? 0 : 1, wb = pinned[ib] ? 0 : 1;
        if (!wa && !wb) continue;
        const a = ia * 3, b = ib * 3;
        const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        const f = (d - L) / d;
        const ka = wa / (wa + wb) * f, kb = wb / (wa + wb) * f;
        pos[a] += dx * ka; pos[a + 1] += dy * ka; pos[a + 2] += dz * ka;
        pos[b] -= dx * kb; pos[b + 1] -= dy * kb; pos[b + 2] -= dz * kb;
      }
      if (sphere.c.z > -2) {
        const R = sphere.r + 0.03, cx = sphere.c.x, cy = sphere.c.y, cz = sphere.c.z;
        for (let n = 0; n < N; n++) {
          if (pinned[n]) continue;
          const k = n * 3, dx = pos[k] - cx, dy = pos[k + 1] - cy, dz = pos[k + 2] - cz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < R * R) { const d = Math.sqrt(d2) || 1e-6; pos[k] = cx + dx / d * R; pos[k + 1] = cy + dy / d * R; pos[k + 2] = cz + dz / d * R; }
        }
      }
    }
  }

  /* ---------- rendering ---------- */
  const posAttr = new BufferAttribute(pos, 3);
  const geo = new BufferGeometry();
  geo.setAttribute('position', posAttr);
  const tri = [];
  for (let j = 0; j < CY - 1; j++) for (let i = 0; i < CX - 1; i++) {
    const a = idx(i, j), b = idx(i + 1, j), c = idx(i, j + 1), d = idx(i + 1, j + 1);
    tri.push(a, c, b, b, c, d);
  }
  geo.setIndex(tri);
  geo.computeVertexNormals();
  const cloth = new Mesh(geo, new MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.9, metalness: 0, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  cloth.frustumCulled = false;
  scene.add(cloth);

  const lgeo = new BufferGeometry();
  lgeo.setAttribute('position', posAttr);
  const lines = [];
  const stride = 2;
  for (let j = 0; j < CY; j++) for (let i = 0; i < CX - 1; i++) if (j % stride === 0 || j === CY - 1) lines.push(idx(i, j), idx(i + 1, j));
  for (let i = 0; i < CX; i++) for (let j = 0; j < CY - 1; j++) if (i % stride === 0 || i === CX - 1) lines.push(idx(i, j), idx(i, j + 1));
  lgeo.setIndex(lines);
  const grid = new LineSegments(lgeo, new LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.42 }));
  grid.frustumCulled = false;
  scene.add(grid);

  const ball = new Mesh(new SphereGeometry(1, 40, 20), new MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.55 }));
  ball.visible = false;
  scene.add(ball);

  /* ---------- input ---------- */
  const ray = new Raycaster(), ndc = new Vector2(), plane = new Plane(new Vector3(0, 0, 1), -0.25), hit = new Vector3();
  function toWorld(e) {
    const r = canvas.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return false;
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return !!ray.ray.intersectPlane(plane, hit);
  }
  let pointerDown = false;
  const retract = () => { sphere.on = false; sphere.goal.z = -3; };
  function aim(e) {
    if (reduce) return;
    const inside = toWorld(e);
    const touch = e.pointerType !== 'mouse';
    if (inside && (!touch || pointerDown)) { sphere.on = true; sphere.goal.set(hit.x, hit.y, 0.12); }
    else retract();
  }
  window.addEventListener('pointermove', aim, { passive: true });
  canvas.addEventListener('pointerdown', (e) => {
    pointerDown = true;
    if (reduce || !toWorld(e)) return;
    // impulse: push nearby nodes away from the viewer, falling off with distance
    for (let n = 0; n < N; n++) {
      const k = n * 3, dx = pos[k] - hit.x, dy = pos[k + 1] - hit.y, d2 = dx * dx + dy * dy;
      if (d2 < 0.5 && !pinned[n]) prev[k + 2] += 0.07 * (1 - d2 / 0.5);
    }
    aim(e);
  });
  window.addEventListener('pointerup', (e) => { pointerDown = false; if (e.pointerType !== 'mouse') retract(); });
  // a vertical touch drag becomes a page scroll (touch-action: pan-y); the browser then cancels the pointer
  window.addEventListener('pointercancel', () => { pointerDown = false; retract(); });
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') retract(); });

  /* ---------- layout ---------- */
  function layout() {
    const r = host.getBoundingClientRect();
    const w = Math.max(1, r.width), h = Math.max(1, r.height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // fit the cloth (about 4.6 wide, 3.4 tall once it hangs) at any aspect
    const t = Math.tan((camera.fov * Math.PI / 180) / 2);
    // narrow, tall boxes (side by side on unfolded foldables) get tighter side margins
    const zH = 2.05 / t, zW = (camera.aspect < 0.8 ? 2.45 : 2.75) / (t * camera.aspect);
    const dist = Math.max(zH, zW);
    // a slight three-quarter view so the folds read in depth
    camera.position.set(dist * 0.28, dist * 0.12 - 0.2, dist * 0.96);
    camera.lookAt(look);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    if (reduce) still();
    placeReadout(h);
  }
  // keep the readout caption just under the cloth instead of at the bottom of a tall box.
  // Placed from the fully hanging cloth (not the current frame) so it never jumps or overlaps.
  const pv = new Vector3();
  function placeReadout(h) {
    if (!readout || getComputedStyle(readout).display === 'none') return;
    const hang = TOP - (CY - 1) * rest * 0.97;
    let low = -1;
    for (const x of [-WID * 0.4, 0, WID * 0.4]) for (const z of [-0.3, 0.6]) {
      pv.set(x, hang, z).project(camera);
      low = Math.max(low, (1 - pv.y) / 2);
    }
    const y = Math.min(h - 40, low * h + 24);
    readout.style.top = Math.round(y) + 'px';
    readout.style.bottom = 'auto';
  }

  /* ---------- loop ---------- */
  let raf = 0, visible = true, last = performance.now(), acc = 0, frames = 0, fpsT = 0;
  const DT = 1 / 120;
  const info = (tail) => `Cloth: ${N.toLocaleString('en-US')} nodes, ${SPRINGS.toLocaleString('en-US')} springs, ${tail}`;
  function draw() {
    posAttr.needsUpdate = true;
    geo.computeVertexNormals();
    ball.visible = sphere.c.z > -1.5;
    ball.position.copy(sphere.c); ball.scale.setScalar(sphere.r * 0.96);
    renderer.render(scene, camera);
  }
  function frame(now) {
    raf = 0;
    if (!visible || document.hidden || reduce) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    fold = Math.min(1, Math.max(0, window.scrollY / (hero.offsetHeight * 0.7)));
    acc += dt;
    let n = 0;
    while (acc >= DT && n < 4) { step(DT); acc -= DT; n++; }
    if (n === 4) acc = 0;
    draw();
    frames++; fpsT += dt;
    if (fpsT > 1 && readout) {
      readout.textContent = info(`Verlet integration at 120 Hz, drawing ${Math.round(frames / fpsT)} fps`);
      frames = 0; fpsT = 0;
    }
    raf = requestAnimationFrame(frame);
  }
  function start() { if (!raf && !reduce && visible && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function still() {
    for (let s = 0; s < 900; s++) step(DT);
    draw();
    if (readout) readout.textContent = info('settled under gravity (still frame, reduced motion)');
  }

  new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) start(); }).observe(host);
  document.addEventListener('visibilitychange', start);
  reduceMQ.addEventListener?.('change', (e) => { reduce = e.matches; if (reduce) still(); else start(); });
  // redraw at the new size whenever the cloth's box changes: rotation, folding or unfolding, window resize
  let lw = 0, lh = 0, pend = 0;
  const relayout = () => {
    pend = 0;
    const r = host.getBoundingClientRect();
    if (Math.round(r.width) === lw && Math.round(r.height) === lh) return;
    lw = Math.round(r.width); lh = Math.round(r.height);
    layout();
    if (!reduce) draw();
  };
  const queue = () => { if (!pend) pend = requestAnimationFrame(relayout); };
  if ('ResizeObserver' in window) new ResizeObserver(queue).observe(host);
  window.addEventListener('resize', queue);
  window.addEventListener('orientationchange', queue);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); document.documentElement.classList.remove('webgl'); });

  if (readout) readout.textContent = info('Verlet integration at 120 Hz');
  // let the cloth settle before the first frame so it never appears as a flat sheet
  for (let s = 0; s < 40; s++) step(DT);
  layout();
  if (reduce) still(); else { draw(); start(); }
}
