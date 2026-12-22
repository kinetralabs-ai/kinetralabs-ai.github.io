/* Kinetra Labs hero: a point cloud settles into a twin of a cloth lying on a bottle; then a hand pinches the cloth
   and lifts it off the bottle. Source file. The site loads the bundled build at js/hero.js (see README "Rebuild the 3D hero").

   - It plays on its own once the hero is in view (no scrolling needed): grey points (a rough scan) condense onto
     the surfaces of a cloth and a bottle, and the solid twin fades in. "Replay" runs it again.
   - Cloth physics throughout: mass-spring (structural, shear, bend), Verlet integration at 120 Hz, 8 constraint
     passes, collision with the bottle and the floor. The drape on the bottle is computed in the first seconds,
     hidden (fewer passes, more damping), while the points are still loose.
   - Then a hand (21 tracked points and the forearm, as motion capture gives them) comes in along a dotted path,
     pinches the cloth on the bottle's top, lifts it off and lays it down beside the bottle. The pinched nodes follow
     the hand; the cloth's strain is shown in colour from the pinch on.
   - The points ride on the live cloth (barycentric samples of its triangles), so they move with it.
   - Ending: the hand's tracked points turn into a robot arm with a five-finger hand (src/robot3d.js), the cloth goes
     back onto the bottle, and the robot repeats the task on its own path (src/robot-paths.js: each robot moves the way
     its body moves, on the hand's timing; the dotted path shows whose path is walked), its fingers retargeted from
     the tracked points; it pinches the same spot and lays the cloth down where the hand did.
     Then other robots take over one after another, each dissolving into points that build the next: a 6-axis arm with
     a parallel gripper, then a standing humanoid at a work table (src/g1-robot.js; its model is fetched only when the
     ending starts). Each repeats the task (played faster, physics included, so the result is the same) from the same
     cloth state. Then the humanoid and its table dissolve into points, the cloth settles back onto the bottle, and
     the run loops from the twin (the cloth lying on the bottle) with the hand again.
   - No pointer interaction. Phones get fewer points.
   prefers-reduced-motion: no playback; one still of the robot lifting the cloth is drawn.
   No WebGL: the static SVG drawing in the page stays.
*/
import {
  WebGLRenderer, Scene, PerspectiveCamera, BufferGeometry, BufferAttribute, Float32BufferAttribute, Mesh, Points,
  PointsMaterial, MeshStandardMaterial, LineSegments, LineBasicMaterial, DirectionalLight, HemisphereLight,
  DoubleSide, Vector2, Vector3, LatheGeometry, SRGBColorSpace, InstancedMesh, SphereGeometry, MeshBasicMaterial, Object3D,
  BoxGeometry, EdgesGeometry
} from 'three';
import { buildRobot, PED } from './robot3d.js';
import { makePaths, arcMove } from './robot-paths.js';
import { buildG1 } from './g1-robot.js';

const canvas = document.getElementById('hero-canvas');
const host = canvas && canvas.parentElement;
const readout = document.getElementById('sim-readout');
const meter = [...document.querySelectorAll('#sim-meter li')];
const heatKey = document.getElementById('sim-heat');
const heatMaxEl = document.getElementById('sim-heat-max');
const replayBtn = document.getElementById('sim-replay');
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
  // once the cloth lies on it, the bottle's grid is also drawn through the cloth as faint white hidden lines (as in a
  // solver's hidden-line view), so the object under the drape still reads
  // hidden lines: the rings and every second meridian only, so the strain colours stay the main read
  const hl = [];
  for (let i = 0; i < bl.length; i += 6) { const seg = i / 6, rings = 8 * 48; if (seg < rings || Math.floor((seg - rings) / 40) % 2 === 0) for (let q = 0; q < 6; q++) hl.push(bl[i + q]); }
  const hgeo = new BufferGeometry(); hgeo.setAttribute('position', new Float32BufferAttribute(hl, 3));
  const bottleHidden = new LineSegments(hgeo, new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
  bottleHidden.position.copy(bottle.position); bottleHidden.renderOrder = 2; bottleHidden.visible = false; scene.add(bottleHidden);

  /* ---------- cloth (the site's model, square and held flat above the bottle) ---------- */
  const CX = 40, CY = CX, N = CX * CY;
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
  // stiffness per spring: stretch and shear full, bending (two-node springs) soft so the hem folds instead of
  // hanging as a flat panel
  const KS = new Float32Array(SPRINGS);
  for (let s = 0; s < SPRINGS; s++) KS[s] = Math.abs(S[s * 3 + 2] - rest * 2) < 1e-6 ? 0.06 : 1;
  // FEM-style strain field shown on the cloth once it drops: per-node mean stretch of its structural springs
  const STRUCT = [];
  for (let s = 0; s < SPRINGS; s++) if (Math.abs(S[s * 3 + 2] - rest) < 1e-6) STRUCT.push(s);
  const nodeStrain = new Float32Array(N), nodeCount = new Float32Array(N);
  for (const s of STRUCT) { nodeCount[S[s * 3]]++; nodeCount[S[s * 3 + 1]]++; }
  const SMAX = 0.06; // top of the colour scale (6 % strain); same scale as the legend in index.html
  // the site's shared heat scale (js/plasma.js, loaded before this module), in linear colour for three.js
  const HEAT = (window.KLHeat ? window.KLHeat.stops : [[128, 128, 128], [128, 128, 128]]).map((c) => c.map((v) => Math.pow(v / 255, 2.2)));
  let strainMax = 0;
  let time = 0;
  let drapeN = 0, pinOn = false; const DRAPE_N = 560;
  // the ending: the cloth as the hand found it is kept, so the robot starts from the same state
  const snapPos = new Float32Array(N * 3), snapPrev = new Float32Array(N * 3), endPos = new Float32Array(N * 3);
  let snapped = false, frozen = false, clothRun = -1, taskRun = -1;
  function hold() { pos.set(flat); prev.set(flat); drapeN = 0; pinOn = false; snapped = frozen = false; clothRun = taskRun = -1; }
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
    if (frozen) return; // the cloth is being put back on the bottle for the robot (positions set directly)
    // the drape before the twin shows is computed fast (fewer passes, more damping); nobody sees it fall
    const fast = drapeN < DRAPE_N; if (fast) drapeN++;
    const g = -9.8 * dt * dt, damp = fast ? 0.975 : 0.991;
    for (let n = 0; n < N; n++) {
      const k = n * 3, x = pos[k], y = pos[k + 1], z = pos[k + 2];
      const vx = (x - prev[k]) * damp, vy = (y - prev[k + 1]) * damp, vz = (z - prev[k + 2]) * damp;
      prev[k] = x; prev[k + 1] = y; prev[k + 2] = z;
      pos[k] = x + vx; pos[k + 1] = y + vy + g; pos[k + 2] = z + vz;
    }
    for (let it = 0, IT = fast ? 4 : 8; it < IT; it++) {
      for (let s = 0; s < SPRINGS; s++) {
        const a = S[s * 3] * 3, b = S[s * 3 + 1] * 3, L = S[s * 3 + 2];
        const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, f = (d - L) / d * 0.5 * KS[s];
        pos[a] += dx * f; pos[a + 1] += dy * f; pos[a + 2] += dz * f;
        pos[b] -= dx * f; pos[b + 1] -= dy * f; pos[b + 2] -= dz * f;
      }
      collide(false);
      if (pinOn) pin();
    }
    collide(true);
    if (pinOn) pin();
  }

  // the cloth as drawn: the simulated positions, raised with the twin when the humanoid's table lifts it (drawTwin)
  const rpos = new Float32Array(N * 3);
  const posAttr = new BufferAttribute(rpos, 3);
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

  /* ---------- the hand: it pinches the cloth on the bottle top and lifts it off ---------- */
  // the hand's path (the pinch point over time): in from the right, down to the bottle's top, up, across to the right, down
  const HS = 4.2; // the hand's size against this scene (the bottle is about a hand and a half tall)
  const LP = [[0, BX + 1.05, BH + 0.85, BZ + 0.4], [1.3, BX, BH + 0.05, BZ], [1.65, BX, BH + 0.05, BZ], [2.9, BX + 0.2, BH + 0.95, BZ + 0.05],
    [4.5, BX + 1.45, BH + 0.9, BZ + 0.1], [5.6, BX + 1.6, 0.5, BZ + 0.1], [5.9, BX + 1.6, 0.5, BZ + 0.1], [6.9, BX + 1.85, 1.2, BZ + 0.3]];
  const PINCH0 = 1.45, PINCH1 = 5.75, LIFTEND = LP[LP.length - 1][0];
  const easeIO = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (10 - 15 * x + 6 * x * x));
  function liftAt(m, out) {
    let i = 0; while (i < LP.length - 2 && m > LP[i + 1][0]) i++;
    const a = LP[i], b = LP[i + 1], f = easeIO((m - a[0]) / (b[0] - a[0]));
    out[0] = a[1] + (b[1] - a[1]) * f; out[1] = a[2] + (b[2] - a[2]) * f; out[2] = a[3] + (b[3] - a[3]) * f; return out;
  }
  const hand = [BX + 1.5, BH + 1.25, BZ + 0.5], pinIdx = [], pinOff = [];
  function grab() {
    let best = 0, bd = 1e9;
    for (let n = 0; n < N; n++) { const k = n * 3, d = (pos[k] - BX) ** 2 + (pos[k + 1] - BH - 0.2) ** 2 + (pos[k + 2] - BZ) ** 2; if (d < bd) { bd = d; best = n; } }
    pinIdx.length = 0; pinOff.length = 0;
    const bk = best * 3;
    for (let n = 0; n < N; n++) { const k = n * 3, d = Math.hypot(pos[k] - pos[bk], pos[k + 1] - pos[bk + 1], pos[k + 2] - pos[bk + 2]); if (d < rest * 1.6) { pinIdx.push(n); pinOff.push(pos[k] - hand[0], pos[k + 1] - hand[1], pos[k + 2] - hand[2]); } }
    pinOn = true;
  }
  function pin() { for (let q = 0; q < pinIdx.length; q++) { const k = pinIdx[q] * 3; pos[k] = hand[0] + pinOff[q * 3]; pos[k + 1] = hand[1] + pinOff[q * 3 + 1]; pos[k + 2] = hand[2] + pinOff[q * 3 + 2]; } }
  // the hand as motion capture gives it: 21 tracked points and the forearm, a right hand pinching (thumb and index tips meet)
  const PK = [[-0.11, 0, 0.09], [-0.085, 0.022, 0.075], [-0.055, 0.04, 0.05], [-0.025, 0.03, 0.022], [0, 0.008, 0.002],
    [-0.03, 0.022, 0.085], [0.005, 0.02, 0.06], [0.012, 0.014, 0.03], [0.004, 0.006, 0.004],
    [-0.027, 0.003, 0.09], [0.012, 0, 0.07], [0.02, -0.002, 0.045], [0.012, -0.004, 0.025],
    [-0.03, -0.015, 0.088], [0.006, -0.02, 0.07], [0.012, -0.022, 0.048], [0.004, -0.022, 0.032],
    [-0.036, -0.03, 0.083], [-0.006, -0.036, 0.068], [0, -0.038, 0.052], [-0.006, -0.038, 0.04], [-0.3, 0, 0.22]];
  const PB = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20], [0, 21]];
  const hu = new Vector3(-1, 0, -0.35).normalize(), hn = new Vector3(0, 1, 0), hlv = new Vector3().crossVectors(hn, hu);
  const hpts = new Float32Array(PK.length * 3);
  const boneArr = new Float32Array(PB.length * 6), boneGeo = new BufferGeometry(); boneGeo.setAttribute('position', new BufferAttribute(boneArr, 3));
  const bones = new LineSegments(boneGeo, new LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0 })); bones.frustumCulled = false; bones.renderOrder = 3;
  const marks = new InstancedMesh(new SphereGeometry(0.019, 8, 6), new MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0 }), PK.length); marks.frustumCulled = false; marks.renderOrder = 3;
  const PN = 140, pathArr = new Float32Array(PN * 3), pathCol = new Float32Array(PN * 3);
  // the dotted path shows whose path is being walked: the hand's (-1) or robot k's (each robot has its own)
  let pathId = null;
  function pathShape(id) {
    if (id === pathId) return; pathId = id;
    const o = [0, 0, 0], at = id < 0 ? liftAt : PATHS[id].at;
    for (let i = 0; i < PN; i++) { at(i / (PN - 1) * (LIFTEND - 0.4), o); pathArr.set(o, i * 3); }
    pathGeo.attributes.position.needsUpdate = true;
  }
  const pathGeo = new BufferGeometry(); pathGeo.setAttribute('position', new BufferAttribute(pathArr, 3)); pathGeo.setAttribute('color', new BufferAttribute(pathCol, 3));
  const pathDots = new Points(pathGeo, new PointsMaterial({ size: small ? 3 : 3.4, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthTest: false })); pathDots.frustumCulled = false;
  const dmy = new Object3D();
  scene.add(bones); scene.add(marks); scene.add(pathDots);
  // pa, pm: the path's opacity and progress (default: the hand's); morph: lerp the points toward the robot's (k 0..1)
  function drawHand(a, m, pa = a, pm = m, morph = null, mk = 0) {
    bones.material.opacity = 0.85 * a; marks.material.opacity = a; bones.visible = marks.visible = a > 0.01;
    // the fingers open as the hand comes in and close on the cloth at the pinch; they open again to let go
    const open = 1 - Math.min(1, Math.max(0, (m - 1.0) / 0.45)) + Math.min(1, Math.max(0, (m - PINCH1) / 0.3));
    for (let q = 0; q < PK.length; q++) {
      let [u, l, n] = PK[q];
      if (q >= 1 && q <= 8) { const sp = Math.min(1, open) * 0.035 * (q === 4 || q === 8 ? 1 : q === 3 || q === 7 ? 0.6 : 0.25); l += q <= 4 ? sp : -sp * 0.4; n += q <= 4 ? 0 : sp * 0.6; }
      const k = q * 3;
      hpts[k] = hand[0] + (hu.x * u + hlv.x * l) * HS; hpts[k + 1] = hand[1] + n * HS; hpts[k + 2] = hand[2] + (hu.z * u + hlv.z * l) * HS;
      if (morph) for (let c = 0; c < 3; c++) hpts[k + c] += (morph[q][c] - hpts[k + c]) * mk;
      dmy.position.set(hpts[k], hpts[k + 1], hpts[k + 2]); dmy.scale.setScalar(q === PK.length - 1 ? 1e-4 : morph ? 1 + 0.7 * Math.min(1, mk * 4) - 0.35 * mk : 1); dmy.updateMatrix(); marks.setMatrixAt(q, dmy.matrix);
    }
    marks.instanceMatrix.needsUpdate = true;
    PB.forEach(([i, j], b) => { for (let c = 0; c < 3; c++) { boneArr[b * 6 + c] = hpts[i * 3 + c]; boneArr[b * 6 + 3 + c] = hpts[j * 3 + c]; } });
    boneGeo.attributes.position.needsUpdate = true;
    // the path: dots, black where the hand has been, grey ahead
    const done = pm / (LIFTEND - 0.4) * (PN - 1);
    for (let i = 0; i < PN; i++) { const g = i <= done ? 0.05 : 0.62; pathCol[i * 3] = pathCol[i * 3 + 1] = pathCol[i * 3 + 2] = g; }
    pathGeo.attributes.color.needsUpdate = true;
    pathDots.material.opacity = pa; pathDots.visible = pa > 0.01;
  }

  /* ---------- the ending: the hand turns into a robot, then other robots do the same task ---------- */
  // Ending time E runs from the end of the hand's task (in task time: the repeat runs play faster, physics included).
  // Robot 0: RM the morph from the tracked points, RR the cloth goes back on the bottle while the robot moves to the
  // path's start, then the task. Robots 1..: SW the swap (the last robot dissolves into points that build the next one,
  // the cloth goes back), then the task at RATE times the speed.
  const RM = 1.8, RR = 1.6, SW = 1.5, SWT = 2.6, RATE = 1.7; // SWT: the swap into the humanoid (its table comes up)
  // RET: the return after the last robot (it and its table dissolve into points, the cloth settles back on the bottle);
  // then the run loops from the twin, with the hand
  const RET = 3.0;
  // the hand's orientation, for the robot hand: fingers toward the pinch (z), across the palm toward the thumb (x)
  const nz = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
  const hw = (u, l, n) => [hu.x * u + hlv.x * l, n, hu.z * u + hlv.z * l];
  const AZ = nz(hw(-PK[0][0], -PK[0][1], -PK[0][2]));
  let AX = hw(0, 1, 0); { const d = AX[0] * AZ[0] + AX[1] * AZ[1] + AX[2] * AZ[2]; AX = nz([AX[0] - d * AZ[0], AX[1] - d * AZ[1], AX[2] - d * AZ[2]]); }
  const AY = [AZ[1] * AX[2] - AZ[2] * AX[1], AZ[2] * AX[0] - AZ[0] * AX[2], AZ[0] * AX[1] - AZ[1] * AX[0]];
  // each robot's own cloth-lift path (src/robot-paths.js), on the hand's timing (pinch, lay-down, release)
  const PATHS = makePaths({ BX, BH, BZ, PED, frame: [AX, AY, AZ] });
  const ROBOTS = [
    { arm: 7, tool: 'hand', say: 'Same task, its own path: a 7-axis arm with a five-finger hand.' },
    { arm: 6, tool: 'gripper', say: 'Same task, its own path: a 6-axis arm with a parallel gripper.' },
    { arm: 'humanoid', table: true, say: 'Same task, its own path: a humanoid with a three-finger hand.' }];
  const RS = rand(99); // its own random stream, so the scene's points stay as they were
  /* the humanoid works at a table: during its swap a work table comes up under the bottle and the cloth and lifts the
     twin to about its hip (TABLE_H). Only the drawing is raised (bottle, cloth, path); the cloth is simulated exactly as
     for the other robots, so it ends the same, on the table. Where the cloth lies beyond the table's edge it is drawn
     hanging over it. */
  const TABLE_H = 0.55 * 4.2, TT = 0.035 * 4.2, TX0 = -1.0, TX1 = 2.6, TZ0 = -0.9, TZ1 = 1.15; // top height, thickness, extent
  const robots = ROBOTS.map((spec) => (spec.arm === 'humanoid' ? buildG1(scene, RS, { lift: TABLE_H }) : buildRobot(scene, spec, [AX, AY, AZ], RS)));
  // robots whose model loads on demand (the humanoid): fetched when the ending starts, solved a little per frame
  const lazy = robots.filter((r) => r.load);
  // the table: a thin top on four legs, the pedestals' grey with their black edge lines
  const tableMat = new MeshStandardMaterial({ color: 0xc9c9c7, roughness: 0.5, metalness: 0.05, transparent: true, opacity: 0 });
  const tableEdge = new LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0 });
  const unitBox = new BoxGeometry(1, 1, 1), unitEdges = new EdgesGeometry(unitBox);
  const tableParts = [0, 1, 2, 3, 4].map(() => {
    const m = new Mesh(unitBox, tableMat), l = new LineSegments(unitEdges, tableEdge);
    m.visible = l.visible = false; m.frustumCulled = l.frustumCulled = false; scene.add(m); scene.add(l);
    return [m, l];
  });
  const LEG = 0.04 * 4.2, LIN = 0.12; // leg section, inset from the corners
  // h: height of the top surface (0: flush with the floor, the legs not yet out), o: opacity
  function drawTable(h, o) {
    const on = o > 0.004;
    tableMat.opacity = o; tableMat.transparent = o < 1; tableMat.depthWrite = o > 0.35; tableEdge.opacity = o * 0.5;
    const set = ([m, l], cx, cy, cz, sx, sy, sz) => { m.position.set(cx, cy, cz); m.scale.set(sx, sy, sz); l.position.copy(m.position); l.scale.copy(m.scale); m.visible = l.visible = on && sy > 1e-3; };
    set(tableParts[0], (TX0 + TX1) / 2, h - TT / 2, (TZ0 + TZ1) / 2, TX1 - TX0, TT, TZ1 - TZ0);
    const lh = Math.max(0, h - TT);
    [[TX0, TZ0], [TX1, TZ0], [TX0, TZ1], [TX1, TZ1]].forEach(([x, z], i) => set(tableParts[1 + i], x + Math.sign((TX0 + TX1) / 2 - x) * (LIN + LEG / 2), lh / 2, z + Math.sign((TZ0 + TZ1) / 2 - z) * (LIN + LEG / 2), LEG, lh, LEG));
  }
  // how high the twin is raised and how far the table is in (0..1): up during the humanoid's swap, then held
  function tableAt(g) {
    if (!g || !ROBOTS[g.k].table) return [0, 0];
    if (g.ph === 'return') { const x = g.t / RET; return [TABLE_H * (1 - easeIO((x - 0.08) / 0.5)), 1 - smooth(0.3, 0.6, x)]; }
    if (g.ph !== 'swap') return [TABLE_H, 1];
    const x = g.t / SEG[g.k].lead;
    return [TABLE_H * easeIO((x - 0.5) / 0.45), smooth(0.3, 0.55, x)];
  }
  // the cloth as drawn: raised by lift; nodes lying on the table plane beyond its edge hang down over the edge
  function drawTwin(lift, on) {
    for (let n = 0; n < N; n++) {
      const k = n * 3; let x = pos[k], y = pos[k + 1], z = pos[k + 2];
      if (on > 0 && y < 0.3) {
        const dx = Math.max(TX0 - x, 0, x - TX1), dz = Math.max(TZ0 - z, 0, z - TZ1);
        if (dx > 0 || dz > 0) {
          const d = Math.hypot(dx, dz), w = on * (1 - smooth(0.04, 0.3, y));
          const ex = Math.min(TX1 + 0.012, Math.max(TX0 - 0.012, x)), ez = Math.min(TZ1 + 0.012, Math.max(TZ0 - 0.012, z));
          x += (ex - x) * w; z += (ez - z) * w; y -= d * w;
        }
      }
      rpos[k] = x; rpos[k + 1] = y + lift; rpos[k + 2] = z;
    }
    bottle.position.y = bottleLines.position.y = bottleHidden.position.y = pathDots.position.y = lift;
  }
  const SEG = [];
  let E = 0, EEND = 0;
  robots.forEach((rb, k) => {
    const lead = k === 0 ? RM + RR : ROBOTS[k].table ? SWT : SW;
    SEG.push({ s: EEND, lead });
    // the first robot goes from where the hand finished to its own path's start in an arc; then each walks its path
    const P = PATHS[k], rew = k === 0 ? arcMove(liftAt(LIFTEND, [0, 0, 0]), P.at(0), 0.45) : null, tk = (t) => Math.max(0, t - lead);
    rb.solvePath((t) => {
      if (k === 0 && t < RM) return liftAt(LIFTEND, [0, 0, 0]);
      if (k === 0 && t < lead) return rew(easeIO((t - RM) / RR));
      return P.at(tk(t));
    }, lead + LIFTEND + 0.1, P.rot && ((t) => P.rot(tk(t))), P.elbow && ((t) => ({ elbow: { idx: 3, k: 1, target: () => P.elbow(tk(t)) } })));
    EEND += lead + LIFTEND;
  });
  // the arms' joint paths are solved while the page is idle, a few milliseconds at a time, so loading the page is not
  // held up by them (they are needed only when the hand's run ends; qAt() finishes a solve at once if it is not done)
  {
    const pend = robots.filter((r) => !r.load);
    const idle = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 1500 }) : (f) => setTimeout(() => f(null), 50);
    const tick = (dl) => {
      const budget = dl && !dl.didTimeout ? Math.max(1, Math.min(8, dl.timeRemaining() - 1)) : 4;
      while (pend.length && pend[0].work(budget)) pend.shift();
      if (pend.length) idle(tick);
      else queue(); // the arms' paths frame their part of the ending (framePts): lay out again now they are known
    };
    if (!reduce) idle(tick);
    else while (pend.length) { pend[0].work(1e9); pend.shift(); } // the still frame needs them before the first layout
  }
  // where the ending is: robot k, phase, time in the robot's segment t, task time mt (-1 outside the task);
  // after the last robot's task, phase 'return' (k: the last robot, t: time into the return)
  const seg = { k: 0, ph: 'morph', t: 0, mt: -1 };
  function segAt(e) {
    if (e >= EEND) { seg.k = SEG.length - 1; seg.t = e - EEND; seg.mt = -1; seg.ph = 'return'; return seg; }
    let k = 0; while (k < SEG.length - 1 && e >= SEG[k + 1].s) k++;
    const t = e - SEG[k].s, lead = SEG[k].lead;
    seg.k = k; seg.t = t; seg.mt = t >= lead ? t - lead : -1;
    seg.ph = t >= lead ? 'task' : k > 0 ? 'swap' : t < RM ? 'morph' : 'rewind';
    return seg;
  }
  // the ending runs on the physics clock: each step sets the robot's pinch point on its own path for that step's time,
  // so a robot's run plays the same at any frame rate (and at the faster rate of the repeats), from the same cloth state
  function robotStep() {
    const g = segAt(E);
    if (g.ph === 'task') {
      if (taskRun !== g.k) { pos.set(snapPos); prev.set(snapPrev); frozen = false; pinOn = false; taskRun = g.k; }
      PATHS[g.k].at(Math.min(g.mt, LIFTEND), hand);
      if (g.mt >= PINCH0 && g.mt < PINCH1 && !pinOn) grab();
      if (pinOn && g.mt >= PINCH1) pinOn = false;
    }
    if (robots[segAt(E + DT).k].ready === false) return; // the next robot is still loading: hold the last pose
    E += DT;
  }
  const rateAt = (e) => { const g = segAt(e); return g.k > 0 && g.ph === 'task' && g.mt < LIFTEND ? RATE : 1; };
  // the fingers' opening over the task, as for the hand (1 open, 0 pinching)
  const openAt = (m) => Math.min(1, 1 - Math.min(1, Math.max(0, (m - 1.0) / 0.45)) + Math.min(1, Math.max(0, (m - PINCH1) / 0.3)));
  // the dissolve: points from the last robot's surface to the next one's
  const ND = small ? 900 : 1800;
  const dA = new Float32Array(ND * 3), dB = new Float32Array(ND * 3), dOut = new Float32Array(ND * 3), dDir = new Float32Array(ND * 3), dCol = new Float32Array(ND * 3);
  for (let i = 0; i < ND; i++) {
    const t = RS() * Math.PI * 2, u = RS() * 2 - 1, r = Math.sqrt(1 - u * u), g = 0.16 + RS() * 0.42;
    dDir[i * 3] = Math.cos(t) * r; dDir[i * 3 + 1] = u; dDir[i * 3 + 2] = Math.sin(t) * r; dCol[i * 3] = dCol[i * 3 + 1] = dCol[i * 3 + 2] = g;
  }
  const dGeo = new BufferGeometry(); dGeo.setAttribute('position', new BufferAttribute(dOut, 3)); dGeo.setAttribute('color', new BufferAttribute(dCol, 3));
  const dPts = new Points(dGeo, new PointsMaterial({ size: small ? 2 : 2.2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false }));
  dPts.frustumCulled = false; dPts.visible = false; scene.add(dPts);
  let dissK = -1;
  const shown = robots.map(() => false);
  function show(k, x, all) { robots[k].fade(x, all); shown[k] = x > 0.001; }
  function drawRobots(g, still) {
    const { k, ph, t } = g, rb = robots[k];
    const keep = (j) => j === k || (ph === 'swap' && j === k - 1);
    robots.forEach((r, j) => { if (shown[j] && !keep(j)) show(j, 0); });
    dPts.visible = false;
    if (ph === 'return') {
      // the last robot and its table break up into points that fall onto the floor's scan points
      const x = t / RET, end = SEG[k].lead + LIFTEND;
      if (dissK !== -2) {
        rb.pose(rb.qAt(end), 1);
        const nr = ROBOTS[k].table ? Math.round(ND * 0.7) : ND;
        rb.surface(nr, dA);
        for (let i = nr; i < ND; i++) { dA[i * 3] = TX0 + RS() * (TX1 - TX0); dA[i * 3 + 1] = TABLE_H; dA[i * 3 + 2] = TZ0 + RS() * (TZ1 - TZ0); }
        for (let i = 0; i < ND; i++) { const q = Math.floor(RS() * NF) * 3; dB[i * 3] = ft[q]; dB[i * 3 + 1] = ft[q + 1] + 0.004; dB[i * 3 + 2] = ft[q + 2]; }
        dissK = -2;
      }
      show(k, 1 - smooth(0, 0.3, x), true);
      rb.pose(rb.qAt(end), 1);
      const f = smooth(0.1, 0.8, x), sp = Math.sin(Math.PI * f) * 0.22;
      for (let i = 0; i < ND * 3; i++) dOut[i] = dA[i] + (dB[i] - dA[i]) * f + dDir[i] * sp;
      dGeo.attributes.position.needsUpdate = true;
      dPts.material.opacity = smooth(0, 0.1, x) * (1 - smooth(0.72, 0.95, x)); dPts.visible = !still;
      return;
    }
    if (ph === 'morph') { show(0, Math.min(1, t / RM)); if (t > 0) rb.pose(rb.qAt(t), 1); return; }
    if (ph !== 'swap') { show(k, 1); rb.pose(rb.qAt(Math.min(t, SEG[k].lead + LIFTEND + 0.05)), ph === 'task' ? openAt(g.mt) : 1); return; }
    const x = t / SEG[k].lead, old = robots[k - 1];
    if (dissK !== k) {
      old.pose(old.qAt(SEG[k - 1].lead + LIFTEND), 1); old.surface(ND, dA);
      rb.pose(rb.qAt(0), 1); rb.surface(ND, dB); dissK = k;
    }
    show(k - 1, 1 - smooth(0, 0.3, x), true);
    show(k, smooth(0.4, 1, x));
    rb.pose(rb.qAt(t), 1);
    const f = smooth(0.15, 0.85, x), sp = Math.sin(Math.PI * f) * 0.22;
    for (let i = 0; i < ND * 3; i++) dOut[i] = dA[i] + (dB[i] - dA[i]) * f + dDir[i] * sp;
    dGeo.attributes.position.needsUpdate = true;
    dPts.material.opacity = smooth(0, 0.12, x) * (1 - smooth(0.78, 1, x)); dPts.visible = !still;
  }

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
    const r = 1.9 * Math.sqrt(R()) * (0.5 + 0.5 * R()), t = R() * Math.PI * 2;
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
  // phones: a tighter initial scatter, so the raw scan reads as an object inside the band, not as haze
  const SP = small ? 0.62 : 1;
  const cc = makeCloud(NC, 1.1 * SP), bc = makeCloud(NB, 0.9 * SP), fc = makeCloud(NF, 0.7 * SP);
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

  /* ---------- layout: fit the scene into the free part of the canvas ---------- */
  // The camera is fitted to the scene, not to the box: the twin (sheet held over the bottle) and the settled
  // drape are projected and the view is scaled and shifted so they fill the "safe" rect. Side by side, that is
  // the part of the canvas right of the text column and above the caption; stacked (phones, portrait
  // tablets), it is the canvas minus its faded edges. As the hand moves in, the camera eases out to take in its path.
  const DIR = new Vector3(0.42, 0.42, 0.8).normalize();
  const look0 = new Vector3(BX + 0.06, 0.62, 0.1);
  const ring = (cx, cy, cz, rx, rz, n, out) => { for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; out.push(new Vector3(cx + Math.cos(a) * rx, cy, cz + Math.sin(a) * rz)); } return out; };
  // settled drape (measured offline from this simulation): x -1.34..0.92, y 0..1.2, z -1.28..1.49
  const drapePts = ring(-0.21, 0.02, 0.1, 1.08, 1.32, 16, []);
  drapePts.push(new Vector3(BX, 1.22, BZ));
  ring(-0.21, 0.6, 0.1, 0.8, 0.95, 8, drapePts);
  const fits = [null, null];
  const v3 = new Vector3();
  let W = 1, H = 1, fitMix = 0, retMix = -1;
  function bbox(pts) {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const q of pts) {
      v3.copy(q).project(camera);
      const x = (v3.x + 1) / 2 * W, y = (1 - v3.y) / 2 * H;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return [x0, y0, x1, y1];
  }
  function aim(d, look) {
    camera.position.copy(look).addScaledVector(DIR, d); camera.lookAt(look);
    camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  }
  function fit(pts, safe, fill) {
    camera.clearViewOffset();
    let d = 8;
    for (let it = 0; it < 4; it++) {
      aim(d, look0);
      const [x0, y0, x1, y1] = bbox(pts);
      d *= Math.max((x1 - x0) / (safe.w * fill), (y1 - y0) / (safe.h * fill));
    }
    aim(d, look0);
    const [x0, y0, x1, y1] = bbox(pts);
    // side by side, a little of any spare height goes above the scene, so it sits nearer its caption
    const sink = safe.bottom ? Math.max(0, safe.h - (y1 - y0)) * 0.12 : 0;
    return { d, ox: (x0 + x1) / 2 - (safe.x + safe.w / 2), oy: (y0 + y1) / 2 - (safe.y + safe.h / 2) - sink };
  }
  const lerpFit = (a, b, k) => ({ d: a.d + (b.d - a.d) * k, ox: a.ox + (b.ox - a.ox) * k, oy: a.oy + (b.oy - a.oy) * k });
  const fitAt = (v) => { const i = Math.min(fits.length - 2, Math.floor(v)); return lerpFit(fits[i], fits[i + 1], v - i); };
  const FIT0 = smooth(-0.2, 1.6, 0); // the frame as the hand comes in (where the loop starts again)
  function applyFit() {
    const { d, ox, oy } = retMix >= 0 ? lerpFit(fits[fits.length - 1], fitAt(FIT0), retMix) : fitAt(fitMix);
    aim(d, look0);
    camera.setViewOffset(W, H, ox, oy, W, H);
    camera.updateProjectionMatrix();
  }
  function layout() {
    const cr = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(cr.width)); H = Math.max(1, Math.round(cr.height));
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, small ? 1.5 : 2));
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    // where the text column ends, if it runs beside the canvas
    let textR = -1;
    for (const el of document.querySelectorAll('.hero-content > *')) {
      const r = el.getBoundingClientRect();
      if (r.width && r.bottom > cr.top && r.top < cr.bottom && r.right > textR) textR = r.right;
    }
    const cap = document.querySelector('.sim-cap'), capR = cap ? cap.getBoundingClientRect() : null;
    const stacked = textR < cr.left + 8;
    let safe;
    if (stacked) {
      // clear of the faded edges (style.css masks 12 % top, 16 % bottom, 8 % at the sides)
      const ins = Math.max(16, W * 0.09);
      safe = { x: ins, y: H * 0.1, w: W - ins * 2, h: H * 0.72 };
    } else {
      // nothing drawn within 64 px of the text on wide canvases (32 px on small side-by-side screens): style.css masks the
      // canvas up to (left - 24 px) and fades it in over the next 24 px, and the scene is fitted from left on
      const gap = W >= 700 ? 72 : Math.max(32, W * 0.04); // 72: a little over 64, as the box can end a few px past the glyphs
      const left = Math.min(W * 0.62, Math.max(0, textR - cr.left + gap + 24));
      let bottom = H - 8;
      if (capR && capR.height && capR.top > cr.top && capR.top < cr.bottom) bottom = capR.top - cr.top - 12;
      const top = Math.max(12, H * 0.06);
      // the right edge of the scene is the grid's right edge (where the nav and the caption end), not the canvas edge
      const hc = document.querySelector('.hero-content');
      let right = W - 24;
      if (hc) { const hr = hc.getBoundingClientRect(); right = Math.min(right, hr.right - parseFloat(getComputedStyle(hc).paddingRight || 0) - cr.left); }
      safe = { x: left, y: top, w: Math.max(120, right - left), h: Math.max(120, bottom - top), bottom: Math.max(132, bottom) };
      // the caption sits under the scene, not under the text
      host.style.setProperty('--sim-safe-l', `${Math.max(0, Math.round(left - (cr.width - host.getBoundingClientRect().width)))}px`);
      host.style.setProperty('--sim-fade', `${Math.round(left)}px`);
      host.style.setProperty('--sim-cap-top', `${Math.round(bottom + 12)}px`);
    }
    if (stacked) { host.style.removeProperty('--sim-safe-l'); host.style.removeProperty('--sim-fade'); host.style.removeProperty('--sim-cap-top'); }
    // the twin is the cloth lying on the bottle; then the frame widens to take in the hand's path
    const pathPts = (at) => drapePts.concat([...Array(16)].map((_, i) => { const o = at(i / 15 * LIFTEND, [0, 0, 0]); return new Vector3(o[0], o[1] + 0.35, o[2]); }), [new Vector3(BX + 2.5, 0, BZ + 0.7), new Vector3(BX + 2.4, 0, BZ - 0.9)]);
    const liftPts = pathPts(liftAt);
    fits[0] = fit(drapePts, safe, 0.86);
    fits[1] = fit(liftPts, safe, 0.94);
    // the ending: the frame takes in each robot and its mount
    robots.forEach((rb, k) => {
      const own = pathPts(PATHS[k].at);
      const pts = ROBOTS[k].table ? own.map((v) => new Vector3(v.x, v.y + TABLE_H, v.z)).concat([[TX0, TZ0], [TX1, TZ0], [TX0, TZ1], [TX1, TZ1]].flatMap(([x, z]) => [new Vector3(x, 0, z), new Vector3(x, TABLE_H, z)])) : own;
      fits[2 + k] = fit(pts.concat(rb.framePts(Vector3)), safe, 0.92);
    });
    applyFit();
  }

  /* ---------- progress: timed playback ---------- */
  let p = 0;
  // Playback on a clock that only runs while the hero is on screen: a short look at the raw points, then the
  // points settle into the twin (the cloth lying on the bottle), and the hand comes in at p = 0.74 (about 4 s in).
  const WAIT = 0.9, RUN = 4.2;
  let played = 0;
  function progress() {
    if (reduce) return 1;
    return Math.min(1, Math.max(0, (played - WAIT) / RUN));
  }
  const fmt = (n) => n.toLocaleString('en-US');
  let lastState = -1;
  function setState(s) {
    if (s === lastState) return; lastState = s;
    meter.forEach((li, i) => li.classList.toggle('on', i === Math.min(s, 2)));
    if (meter[0]) meter[0].parentElement.dataset.stage = Math.min(s, 2);
    if (readout) readout.textContent = [
      `${fmt(TOTAL)} points, scattered the way a rough scan leaves them.`,
      `The points settle into surfaces: a cloth of ${fmt(N)} nodes lying on a bottle.`,
      'A hand pinches the cloth and lifts it off the bottle. The colour is the cloth\u2019s strain, where the motion pulls on it.',
      ...ROBOTS.map((r) => r.say)
    ][s].replace(/-/g, '-\u2060'); // a word joiner after each hyphen: '7-axis', 'five-finger' never break across lines
  }

  const LIFT0 = 0.74; // the hand comes in once the twin has settled (about 4 s in)
  function draw() {
    const c = smooth(0, 0.62, p);
    const mesh = smooth(0.5, 0.7, p);
    drawLift(c, mesh);
  }

  function drawLift(c, mesh) {
    const m = reduce ? LIFTEND : Math.max(0, played - (WAIT + LIFT0 * RUN));
    const going = p >= LIFT0;
    // the ending (time E); the still for reduced motion shows the first robot mid-lift
    const r = reduce ? RM + RR + 4.2 : going && m >= LIFTEND ? E : -1, robo = r >= 0;
    const g = robo ? segAt(r) : null;
    if (going && !snapped && !reduce) { snapPos.set(pos); snapPrev.set(prev); snapped = true; }
    let back = -1; // how far the cloth is on its way back onto the bottle (0..1), -1 when it is not
    const ret = robo && g.ph === 'return', rx = ret ? Math.min(1, g.t / RET) : 0;
    if (robo && !reduce && (g.ph === 'rewind' || g.ph === 'swap' || ret)) {
      const sx = g.t / SEG[g.k].lead, tb = ROBOTS[g.k].table;
      back = ret ? Math.min(1, Math.max(0, (rx - 0.08) / 0.6)) : g.ph === 'rewind' ? (g.t - RM) / RR : Math.min(1, Math.max(0, tb ? (sx - 0.05) / 0.45 : (sx - 0.08) / 0.8));
      // the cloth goes back onto the bottle, as the hand found it (lifted clear of the bottle on the way)
      const run = ret ? -2 : g.k;
      if (clothRun !== run) { endPos.set(pos); frozen = true; pinOn = false; clothRun = run; }
      const e = easeIO(back), up = Math.sin(Math.PI * e) * 0.75;
      for (let k = 0; k < N * 3; k++) pos[k] = endPos[k] + (snapPos[k] - endPos[k]) * e + (k % 3 === 1 ? up : 0);
      prev.set(pos);
    }
    const mt = robo ? g.mt : m; // task time: the hand's, then the robot's (the robots' pinch is driven per physics step, robotStep)
    if (robo) { if (reduce && mt >= 0) PATHS[g.k].at(Math.min(mt, LIFTEND), hand); } else liftAt(Math.min(m, LIFTEND), hand);
    if (!robo && going && mt >= PINCH0 && mt < PINCH1 && !pinOn && !frozen) grab();
    if (!robo && pinOn && mt >= PINCH1) pinOn = false;
    place(cc, null, c, clothTarget); place(bc, bt, c); place(fc, ft, c);
    cc.mat.opacity = 1 - mesh * (going ? 1 : 0.7);
    // the return: the bottle's and the floor's scan points and the hidden lines come back as they were when the hand came in
    const again = ret ? smooth(0.55, 1, rx) : 0;
    const gone = going ? smooth(0.2, 1.6, m) * (1 - again) : 0;
    bc.mat.opacity = (1 - mesh * 0.75) * (1 - gone);
    fc.mat.opacity = (1 - mesh * 0.45) * (1 - 0.9 * gone);
    cc.mat.visible = cc.mat.opacity > 0.01;
    clothMat.opacity = mesh; clothMat.transparent = mesh < 1; clothMat.depthWrite = mesh > 0.5;
    gridMat.opacity = mesh * 0.42;
    bottleMat.opacity = mesh * 0.32; bottleLines.material.opacity = mesh * 0.3;
    bottleHidden.material.opacity = 0.24 * mesh * (1 - (going ? smooth(2.0, 3.6, m) * (1 - again) : 0)); bottleHidden.visible = bottleHidden.material.opacity > 0.004;
    cloth.visible = grid.visible = mesh > 0.001;
    const [tl, ton] = tableAt(g); drawTable(tl, ton); drawTwin(tl, ton);
    posAttr.needsUpdate = true; geo.computeVertexNormals();
    // whose path is drawn: while the cloth goes back, the last path fades out and the next robot's fades in
    const swapping = back >= 0 && !ret, bk = swapping ? easeIO(back) : 0;
    pathShape(!robo || g.ph === 'morph' ? -1 : swapping && bk < 0.5 ? g.k - 1 : g.k);
    const pf = swapping ? Math.abs(1 - 2 * bk) : 1;
    if (!robo) { drawHand(going ? smooth(0, 0.5, m) * (1 - smooth(LIFTEND - 0.3, LIFTEND, m) * 0.7) : 0, m); if (shown.some(Boolean)) robots.forEach((_, j) => show(j, 0)); dPts.visible = false; } else {
      drawRobots(g, reduce);
      // the tracked points move onto the robot hand's joints, then give way to it; the path empties and is walked again
      const pm = g.ph === 'morph' ? LIFTEND : back >= 0 ? LIFTEND * (1 - easeIO(back)) : Math.max(0, Math.min(mt, LIFTEND));
      if (g.ph === 'morph' && !reduce) { const x = g.t / RM; drawHand((0.3 + 0.6 * smooth(0, 0.25, x)) * (1 - smooth(0.62, 1, x)), LIFTEND, 1, pm, robots[0].keyPts, smooth(0.08, 0.62, x)); }
      else drawHand(0, LIFTEND, (ret ? 1 - smooth(0.4, 0.8, rx) : 1) * pf, pm);
    }
    const want = going && (robo ? g.ph === 'morph' || (g.ph === 'task' && mt >= PINCH0 - 0.1) : m >= PINCH0 - 0.1) ? 1 : 0;
    if (want || heatMix) {
      heatMix = reduce ? want : heatMix + (want - heatMix) * 0.08;
      if (Math.abs(heatMix - want) < 0.01) heatMix = want;
      const mx = paintStrain(heatMix);
      heatT++;
      if ((heatT % 8 === 0 || reduce) && !frozen) { strainMax = mx; if (heatMaxEl) heatMaxEl.textContent = (mx * 100).toFixed(1); }
    }
    if (heatKey) heatKey.classList.toggle('on', heatMix > 0.15); // the scale shows whenever the cloth is coloured (also while the colour fades out)
    // during a swap the caption names the next robot only once it is mostly built (the last one is gone at 30 %)
    const named = robo && g.ph === 'swap' && g.t < SEG[g.k].lead * 0.7 ? g.k - 1 : robo ? g.k : 0;
    setState(ret ? 1 : robo ? 3 + named : going ? 2 : mesh > 0.5 ? 1 : 0);
    const fm = reduce ? 2 : robo ? (g.ph === 'morph' ? 1 + smooth(0, RM * 0.9, g.t) : g.ph === 'swap' ? 1 + g.k + smooth(0.1, 0.9, g.t / SEG[g.k].lead) : 2 + g.k) : going ? smooth(-0.2, 1.6, m) : 0;
    // the return: straight from the last robot's frame back to the twin's frame as the hand comes in
    const rk = ret ? easeIO(smooth(0.15, 0.95, rx)) : -1;
    if (fm !== fitMix || rk !== retMix) { fitMix = fm; retMix = rk; applyFit(); }
    renderer.render(scene, camera);
  }

  let raf = 0, last = performance.now(), acc = 0, visible = true;
  const DT = 1 / 120;
  function frame(now) {
    raf = 0;
    if (!visible || document.hidden) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    played += dt;
    p = progress();
    // the ending's clock (the repeat runs play faster: their cloth is simulated faster too)
    const ended = played - (WAIT + LIFT0 * RUN) > LIFTEND, rate = ended ? rateAt(E) : 1;
    const NMAX = rate > 1 ? 7 : 4;
    acc += dt * rate; let n = 0;
    if (ended) for (const r of lazy) { r.load(); r.work(); }
    while (acc >= DT && n < NMAX) { if (ended) robotStep(); step(DT); acc -= DT; n++; }
    if (n === NMAX) acc = 0;
    if (drapeN < DRAPE_N) for (let i = 0; i < 3; i++) step(DT);
    if (ended && E >= EEND + RET) loop();
    draw();
    raf = requestAnimationFrame(frame);
  }
  // the loop: back to the twin as the hand comes in (the cloth as the hand found it), and the hand's run again
  function loop() {
    played = WAIT + LIFT0 * RUN; E = 0; acc = 0; dissK = -1;
    pos.set(snapPos); prev.set(snapPrev); frozen = false; pinOn = false; clothRun = taskRun = -1;
  }
  function wake() { if (!raf && !reduce) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) wake(); }).observe(host);
  document.addEventListener('visibilitychange', wake);
  if (replayBtn) {
    if (reduce) replayBtn.hidden = true;
    else replayBtn.addEventListener('click', () => { played = 0; E = 0; dissK = -1; heatMix = 0; hold(); wake(); });
  }
  // redraw at the new size whenever the canvas box changes
  let pend = 0;
  const relayout = () => { pend = 0; layout(); draw(); };
  const queue = () => { if (!pend) pend = requestAnimationFrame(relayout); };
  if ('ResizeObserver' in window) new ResizeObserver(queue).observe(host);
  addEventListener('resize', queue);
  addEventListener('orientationchange', queue);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); document.documentElement.classList.remove('webgl'); document.documentElement.classList.add('no-webgl'); });

  layout();
  if (reduce) {
    // static fallback: the settled twin, drawn once
    p = 1;
    for (let s = 0; s < 1400; s++) step(DT);
    { played = 99; const o = hand; for (let mm = 0; mm < 4.2; mm += DT) { PATHS[0].at(mm, o); if (mm >= PINCH0 && !pinOn) grab(); step(DT); } }
    draw();
    cc.mat.visible = bc.mat.visible = fc.mat.visible = false;
    renderer.render(scene, camera);
  } else { p = progress(); wake(); } // the first frame is drawn by the frame loop, in its own task
}

if (renderer && host) init();
// without WebGL the static drawing stays and the page does not need the scroll run
else document.documentElement.classList.add('no-webgl');
