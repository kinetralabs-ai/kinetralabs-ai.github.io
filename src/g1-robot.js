/* The hero ending's humanoid: drawing for ./g1-kin.js (the model and its licence: assets/robots/unitree_g1/).
   Same interface as robot3d.js's buildRobot (solvePath, qAt, pose, fade, surface, framePts), plus load() and ready:
   the meshes (g1.json + g1.bin, about 230 KB) are fetched only when the ending starts, and the joint path is solved
   a few samples per frame after that, so nothing of it costs anything before then.
   - Matte neutral greys like the other robots (light shell, dark parts where the model has dark parts), no marks.
   - Stands on the floor at the back edge of the work table that lifts the twin for it (opt.lift: how far the twin is
     raised), turned a little toward the bottle, at real size relative to the scene (the tracked hand's scale). */
import { Mesh, MeshStandardMaterial, BufferGeometry, BufferAttribute, Matrix4, Vector3 } from 'three';
import { M } from './robot-kin.js';
import { makeG1 } from './g1-kin.js';

const S = 4.2; // metres to scene units: the tracked hand's scale
const PLACE = [0.95, -1.6, -0.1]; // x, z, yaw (0: facing +z, toward the viewer)
const HZ = 30;
const BASE = new URL('../assets/robots/unitree_g1/', import.meta.url);

// int16 positions (quantized to the mesh's box) + uint16 indices -> geometry with creased normals (smooth within
// 40 degrees, hard edges kept)
function geometry(m, bin) {
  const q = new Int16Array(bin, m.vOff, m.vCount * 3), ix = new Uint16Array(bin, m.iOff, m.iCount);
  const nT = m.iCount / 3, P = new Float32Array(m.iCount * 3), N = new Float32Array(m.iCount * 3), FN = new Float32Array(nT * 3);
  const V = new Float32Array(m.vCount * 3);
  for (let v = 0; v < m.vCount * 3; v++) { const c = v % 3; V[v] = m.lo[c] + ((q[v] + 32767) / 65534) * m.ext[c]; }
  const vf = [...Array(m.vCount)].map(() => []);
  for (let t = 0; t < nT; t++) {
    const a = ix[t * 3] * 3, b = ix[t * 3 + 1] * 3, c = ix[t * 3 + 2] * 3;
    const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], wx = V[c] - V[a], wy = V[c + 1] - V[a + 1], wz = V[c + 2] - V[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, l = Math.hypot(nx, ny, nz) || 1;
    FN[t * 3] = nx / l; FN[t * 3 + 1] = ny / l; FN[t * 3 + 2] = nz / l;
    for (let k = 0; k < 3; k++) vf[ix[t * 3 + k]].push(t);
  }
  const cos = Math.cos((40 * Math.PI) / 180);
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
    const v = ix[t * 3 + k], o = (t * 3 + k) * 3;
    P[o] = V[v * 3]; P[o + 1] = V[v * 3 + 1]; P[o + 2] = V[v * 3 + 2];
    let x = 0, y = 0, z = 0;
    for (const f of vf[v]) {
      if (FN[f * 3] * FN[t * 3] + FN[f * 3 + 1] * FN[t * 3 + 1] + FN[f * 3 + 2] * FN[t * 3 + 2] < cos) continue;
      x += FN[f * 3]; y += FN[f * 3 + 1]; z += FN[f * 3 + 2];
    }
    const l = Math.hypot(x, y, z) || 1; N[o] = x / l; N[o + 1] = y / l; N[o + 2] = z / l;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(P, 3)); g.setAttribute('normal', new BufferAttribute(N, 3));
  return g;
}
const quatM = (w, x, y, z) => {
  const m = M.id();
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y - w * z); m[2] = 2 * (x * z + w * y);
  m[4] = 2 * (x * y + w * z); m[5] = 1 - 2 * (x * x + z * z); m[6] = 2 * (y * z - w * x);
  m[8] = 2 * (x * z - w * y); m[9] = 2 * (y * z + w * x); m[10] = 1 - 2 * (x * x + y * y);
  return m;
};
const nrm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function buildG1(scene, rand, opt = {}) {
  const LIFT = opt.lift || 0;
  let g = null, samples = null, path = null, solving = null, loading = null;
  const meshes = []; // { mesh, body, local (geom in body frame, scaled) }
  /* build-up stages: 0 the right hand, 1 the wrist, 2 forearm, 3 upper arm, 4 torso, head and left arm, 5 waist and
     pelvis, 6 the legs */
  const G = 7;
  const mk = (c, r) => new MeshStandardMaterial({ color: c, roughness: r, metalness: 0.05, transparent: true, opacity: 0 });
  const mats = [...Array(G)].map(() => ({ shell: mk(0xdedede, 0.42), dark: mk(0x353535, 0.5) }));
  const stageOf = (name) => (/right_hand/.test(name) ? 0 : /right_wrist/.test(name) ? 1 : /right_elbow/.test(name) ? 2
    : /right_shoulder/.test(name) ? 3 : /torso|left_(shoulder|elbow|wrist|hand)/.test(name) ? 4 : /waist|pelvis/.test(name) ? 5 : 6);
  let fadeX = 0, fadeAll = false;

  function load() {
    if (!loading) {
      loading = Promise.all([fetch(new URL('g1.json', BASE)).then((r) => r.json()), fetch(new URL('g1.bin', BASE)).then((r) => r.arrayBuffer())])
        .then(([data, bin]) => {
          g = makeG1(data, S, PLACE);
          const geos = data.meshes.map((m) => geometry(m, bin));
          data.bodies.forEach((b, i) => b.geoms.forEach((gm) => {
            const st = stageOf(b.name), mesh = new Mesh(geos[gm.mesh], gm.dark ? mats[st].dark : mats[st].shell);
            mesh.matrixAutoUpdate = false; mesh.frustumCulled = false; mesh.visible = false; scene.add(mesh);
            const local = M.mul(M.mul(M.tr(gm.pos[0] * S, gm.pos[1] * S, gm.pos[2] * S), quatM(...gm.quat)), scaleM(S));
            meshes.push({ mesh, body: i, local, area: areaOf(geos[gm.mesh]) * S * S });
          }));
          fade(fadeX, fadeAll);
          if (path) startSolve();
        })
        .catch(() => { loading = null; }); // try again next time
    }
    return loading;
  }
  const scaleM = (k) => { const m = M.id(); m[0] = m[5] = m[10] = k; return m; };
  function areaOf(geo) {
    const p = geo.attributes.position.array; let a = 0;
    for (let i = 0; i < p.length; i += 9) {
      const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2], wx = p[i + 6] - p[i], wy = p[i + 7] - p[i + 1], wz = p[i + 8] - p[i + 2];
      a += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
    }
    return a;
  }

  /* ---------- the joint path: the pinch point from the scene (raised with the table), the fingers pointing away from
     a point just behind the shoulder, the hand half turned (palm toward the cloth and the body, thumb under: a
     forearm near its neutral roll rather than fully palm down) ---------- */
  function solvePath(tcpFn, dur) { path = { tcpFn, dur }; if (g) startSolve(); }
  function startSolve() {
    g.fkAll();
    const sh = M.pos(g.W[g.shoulder]), V = [sh[0], sh[1], sh[2] - 0.15 * S];
    const left = [Math.cos(PLACE[2]), 0, -Math.sin(PLACE[2])], TURN = 1.35, ct = Math.cos(TURN), st = Math.sin(TURN);
    const tcpAt = (t) => {
      const P0 = path.tcpFn(t), P = [P0[0], P0[1] + LIFT, P0[2]], Z = nrm([P[0] - V[0], P[1] - V[1], P[2] - V[2]]);
      const d = left[0] * Z[0] + left[1] * Z[1] + left[2] * Z[2], X0 = nrm([left[0] - d * Z[0], left[1] - d * Z[1], left[2] - d * Z[2]]);
      const Y0 = cross(Z, X0), X = [X0[0] * ct + Y0[0] * st, X0[1] * ct + Y0[1] * st, X0[2] * ct + Y0[2] * st];
      return [P, X, cross(Z, X), Z];
    };
    solving = g.solvePathSteps(tcpAt, path.dur, HZ);
  }
  // a few samples per frame (about 0.7 ms each), so the solve never shows as a stall
  function work(budgetMs = 6) {
    if (!solving) return;
    const t0 = performance.now();
    while (performance.now() - t0 < budgetMs) { const r = solving.next(); if (r.done) { samples = r.value.samples; solving = null; return; } }
  }
  const finish = () => { while (solving) work(1e9); };

  function qAt(t) {
    if (!samples) finish();
    const f = Math.min(samples.length - 1, Math.max(0, t * HZ)), i = Math.min(samples.length - 2, Math.floor(f));
    return g.lerp(samples[i], samples[i + 1], f - i);
  }
  const m4 = new Matrix4();
  function pose(smp, open) {
    const W = g.poseFrom(smp, open);
    for (const m of meshes) {
      const T = M.mul(W[m.body], m.local);
      m.mesh.matrix.set(T[0], T[1], T[2], T[3], T[4], T[5], T[6], T[7], T[8], T[9], T[10], T[11], 0, 0, 0, 1);
    }
  }

  function fade(x, all = false) {
    fadeX = x; fadeAll = all;
    const set = (m, o) => { m.opacity = o; m.transparent = o < 1; m.depthWrite = o > 0.35; };
    for (let k = 0; k < G; k++) {
      const o = all ? x : Math.min(1, Math.max(0, (x - (0.15 + k * (0.55 / G))) / 0.28));
      set(mats[k].shell, o); set(mats[k].dark, o);
    }
    const on = x > 0.001;
    for (const m of meshes) m.mesh.visible = on;
  }

  /* points on the surface, as posed: fixed samples (mesh, triangle, barycentric), weighted by area */
  let samp = null;
  const pv = new Vector3();
  function surface(n, out) {
    if (!samp) {
      const tot = meshes.reduce((a, m) => a + m.area, 0);
      samp = [];
      for (let i = 0; i < n; i++) {
        let u = rand() * tot, m = meshes[0];
        for (const q of meshes) { u -= q.area; if (u <= 0) { m = q; break; } }
        const nt = m.mesh.geometry.attributes.position.count / 3, t = Math.min(nt - 1, Math.floor(rand() * nt));
        let a = rand(), b = rand(); if (a + b > 1) { a = 1 - a; b = 1 - b; }
        samp.push({ m, t, a, b });
      }
    }
    for (let i = 0; i < n; i++) {
      const { m, t, a, b } = samp[i], p = m.mesh.geometry.attributes.position.array, o = t * 9;
      pv.set(p[o] + (p[o + 3] - p[o]) * a + (p[o + 6] - p[o]) * b, p[o + 1] + (p[o + 4] - p[o + 1]) * a + (p[o + 7] - p[o + 1]) * b,
        p[o + 2] + (p[o + 5] - p[o + 2]) * a + (p[o + 8] - p[o + 2]) * b).applyMatrix4(m4.copy(m.mesh.matrix));
      out[i * 3] = pv.x; out[i * 3 + 1] = pv.y; out[i * 3 + 2] = pv.z;
    }
    return out;
  }

  // points that frame the robot (for the camera fit), known before the model loads: its feet, its head standing,
  // and its reach toward the path
  function framePts(V) {
    const [x, z, yaw] = PLACE, f = [Math.sin(yaw), 0, Math.cos(yaw)], l = [Math.cos(yaw), 0, -Math.sin(yaw)];
    const at = (fw, lf, h) => new V(x + (f[0] * fw + l[0] * lf) * S, h * S, z + (f[2] * fw + l[2] * lf) * S);
    return [at(0.2, 0.25, 0), at(0.2, -0.25, 0), at(-0.15, 0, 0), at(0, 0.3, 0.9), at(0, -0.3, 0.9), at(0, 0, 1.3)];
  }
  return { load, work, solvePath, qAt, pose, fade, surface, framePts, keyPts: null, get ready() { return !!g && !solving && !!samples; } };
}
