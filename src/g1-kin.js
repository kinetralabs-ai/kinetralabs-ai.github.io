/* Kinematics for the humanoid of the hero's ending (no three.js here, so it can be checked in node).
   The model is MuJoCo Menagerie's unitree_g1 (g1_with_hands.xml, Dex3 hands), packed by tools/g1/build-g1.mjs into
   assets/robots/unitree_g1/g1.json (+ g1.bin meshes). Joint axes and limits come from that MJCF tree.
   - The robot stands on the floor plane, at a work table. Its pelvis may sink a little and lean slightly forward about
     the hips; the legs are then solved so both feet stay flat where they stood.
   - Task chain: pelvis height, pelvis lean, waist yaw/roll/pitch, right shoulder pitch/roll/yaw, elbow, wrist
     roll/pitch/yaw (12), each kept to a human comfort range inside its hardware limit (COMFORT). IK keeps the elbow
     low and a little out from the body and the wrist near neutral (null space); the joint paths are smoothed so
     nothing jumps between frames.
   - Dex3 hand: index and middle take the tracked hand's flexion; the thumb is solved so its tip meets the index tip
     (the pinch); the tool point is that meeting point. */
import { M, ik, humanFlex } from './robot-kin.js';

const quatM = (w, x, y, z) => {
  const m = M.id();
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y - w * z); m[2] = 2 * (x * z + w * y);
  m[4] = 2 * (x * y + w * z); m[5] = 1 - 2 * (x * x + z * z); m[6] = 2 * (y * z - w * x);
  m[8] = 2 * (x * z - w * y); m[9] = 2 * (y * z + w * x); m[10] = 1 - 2 * (x * x + y * y);
  return m;
};
const axisRot = (a, t) => {
  const [x, y, z] = a, c = Math.cos(t), s = Math.sin(t), C = 1 - c, m = M.id();
  m[0] = c + x * x * C; m[1] = x * y * C - z * s; m[2] = x * z * C + y * s;
  m[4] = y * x * C + z * s; m[5] = c + y * y * C; m[6] = y * z * C - x * s;
  m[8] = z * x * C - y * s; m[9] = z * y * C + x * s; m[10] = c + z * z * C;
  return m;
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const nz = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
// a frame whose z is the given world axis, at the given origin (what ik() needs per axis)
const axisFrame = (z, o) => {
  const t = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const x = nz([t[1] * z[2] - t[2] * z[1], t[2] * z[0] - t[0] * z[2], t[0] * z[1] - t[1] * z[0]]);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  const m = M.id(); m[0] = x[0]; m[4] = x[1]; m[8] = x[2]; m[1] = y[0]; m[5] = y[1]; m[9] = y[2]; m[2] = z[0]; m[6] = z[1]; m[10] = z[2];
  m[3] = o[0]; m[7] = o[1]; m[11] = o[2]; return m;
};

// data: g1.json; s: metres to scene units; place: [x, z, yaw] of the robot on the floor (yaw 0: facing +z)
export function makeG1(data, s, place) {
  const B = data.bodies, nb = B.length;
  const by = {}; B.forEach((b, i) => { by[b.name] = i; });
  const L = B.map((b) => { const m = M.mul(M.tr(b.pos[0] * s, b.pos[1] * s, b.pos[2] * s), quatM(...b.quat)); return m; });
  const q = new Float64Array(nb); // joint value per body (0 where the body has no joint)
  const W = B.map(() => M.id());
  // robot frame on the floor: MJCF x forward, y left, z up -> scene (sin yaw, 0, cos yaw), left, up
  const [px, pz, yaw] = place, c = Math.cos(yaw), sn = Math.sin(yaw);
  const base = M.id();
  base[0] = sn; base[4] = 0; base[8] = c; // x (forward)
  base[1] = c; base[5] = 0; base[9] = -sn; // y (left)
  base[2] = 0; base[6] = 1; base[10] = 0; // z (up)
  base[3] = px; base[7] = 0; base[11] = pz;
  const hipC = (B[by.left_hip_pitch_link].pos[2]) * s; // hip axis height below the pelvis origin
  let drop = 0, lean = 0;
  function rootM() {
    // pelvis at its standing height minus the squat, turned forward about the hip axis by the lean
    return M.mul(base, M.mul(M.tr(0, 0, B[0].pos[2] * s - drop), M.mul(M.tr(0, 0, hipC), M.mul(M.ry(lean), M.tr(0, 0, -hipC)))));
  }
  function fkAll() {
    W[0] = rootM();
    for (let i = 1; i < nb; i++) {
      const b = B[i];
      let m = M.mul(W[b.parent], L[i]);
      if (b.joint) m = M.mul(m, axisRot(b.joint.axis, q[i]));
      W[i] = m;
    }
    return W;
  }
  const J = (name) => by[name.replace('_joint', '_link')];
  const ARM = ['waist_yaw', 'waist_roll', 'waist_pitch', 'right_shoulder_pitch', 'right_shoulder_roll', 'right_shoulder_yaw',
    'right_elbow', 'right_wrist_roll', 'right_wrist_pitch', 'right_wrist_yaw'].map((n) => (n.startsWith('waist_pitch') ? by.torso_link : n.startsWith('waist_roll') ? by.waist_roll_link : n.startsWith('waist_yaw') ? by.waist_yaw_link : by[n + '_link']));
  const WRIST = by.right_wrist_yaw_link;
  const range = (i) => B[i].joint.range;

  /* ---------- the hand: pinch retarget ---------- */
  const tipOf = (body, along) => { // the far end of a finger link's mesh along its length axis (body frame, metres)
    const g = B[body].geoms[0], m = data.meshes[g.mesh];
    const p = [0, 1, 2].map((k) => m.lo[k] + m.ext[k] / 2); p[along] = m.lo[along] + m.ext[along] * 0.92;
    return p.map((v) => v * s);
  };
  const IDX0 = by.right_hand_index_0_link, IDX1 = by.right_hand_index_1_link, MID0 = by.right_hand_middle_0_link, MID1 = by.right_hand_middle_1_link;
  const TH0 = by.right_hand_thumb_0_link, TH1 = by.right_hand_thumb_1_link, TH2 = by.right_hand_thumb_2_link;
  const tipI = tipOf(IDX1, 0), tipT = tipOf(TH2, 1);
  const clampJ = (i, v) => Math.min(range(i)[1], Math.max(range(i)[0], v));
  // hand bodies relative to the wrist (fingers only depend on their own joints)
  function handLocal(i, out) { // world-free chain from the wrist frame
    let m = M.id(); const chain = [];
    for (let k = i; k !== WRIST; k = B[k].parent) chain.unshift(k);
    for (const k of chain) { m = M.mul(m, L[k]); if (B[k].joint) m = M.mul(m, axisRot(B[k].joint.axis, out[k])); }
    return m;
  }
  const flexC = humanFlex(0), flexO = humanFlex(1);
  const fingerQ = (fl) => ({ i0: fl[1][0], i1: fl[1][1] + fl[1][2] * 0.5, m0: fl[2][0], m1: fl[2][1] + fl[2][2] * 0.5 });
  const hq = new Float64Array(nb);
  function setFingers(fq) {
    hq[IDX0] = clampJ(IDX0, fq.i0); hq[IDX1] = clampJ(IDX1, fq.i1); hq[MID0] = clampJ(MID0, fq.m0); hq[MID1] = clampJ(MID1, fq.m1);
  }
  // index (and middle) from the tracked hand, a little less curled than a human's so the pinch sits in front of the palm
  const fC = fingerQ(flexC); fC.i0 *= 0.75; fC.i1 *= 0.6; fC.m1 *= 1.1;
  // solve the pinch: thumb (3 joints) and the index's two joints (kept near the tracked flexion) so the tips meet
  let th = [0, -0.4, -0.9, fC.i0, fC.i1];
  const i0 = [fC.i0, fC.i1];
  const thCost = (t) => {
    hq[TH0] = clampJ(TH0, t[0]); hq[TH1] = clampJ(TH1, t[1]); hq[TH2] = clampJ(TH2, t[2]);
    setFingers({ ...fC, i0: t[3], i1: t[4] });
    const p = M.pt(handLocal(TH2, hq), ...tipT), pi = M.pt(handLocal(IDX1, hq), ...tipI);
    return Math.hypot(...sub(p, pi)) / s + 0.004 * (Math.abs(t[3] - i0[0]) + Math.abs(t[4] - i0[1]));
  };
  let step = 0.2, best = thCost(th);
  for (let it = 0; it < 4000 && step > 1e-5; it++) {
    let moved = false;
    for (let i = 0; i < 5; i++) for (const d of [step, -step]) { const v = th.slice(); v[i] += d; const cst = thCost(v); if (cst < best) { best = cst; th = v; moved = true; } }
    if (!moved) step *= 0.5;
  }
  fC.i0 = clampJ(IDX0, th[3]); fC.i1 = clampJ(IDX1, th[4]);
  setFingers(fC);
  const tipIndexC = M.pt(handLocal(IDX1, hq), ...tipI);
  const thumbC = [TH0, TH1, TH2].map((b, k) => clampJ(b, th[k]));
  hq[TH0] = thumbC[0]; hq[TH1] = thumbC[1]; hq[TH2] = thumbC[2];
  const tipThumbC = M.pt(handLocal(TH2, hq), ...tipT);
  const tcpW = tipIndexC.map((v, k) => (v + tipThumbC[k]) / 2); // the pinch point in the wrist frame
  // tool frame in the wrist frame: z along the hand (x), y the back of the hand (-y, the palm faces +y), x the index side (z)
  const tool = M.id();
  tool[0] = 0; tool[4] = 0; tool[8] = 1;
  tool[1] = 0; tool[5] = -1; tool[9] = 0;
  tool[2] = 1; tool[6] = 0; tool[10] = 0;
  tool[3] = tcpW[0]; tool[7] = tcpW[1]; tool[11] = tcpW[2];
  // finger values for an opening o (1 open, 0 pinching)
  function hand(o, out) {
    const k = Math.min(1, Math.max(0, o)), fO = fingerQ(flexO);
    out[IDX0] = clampJ(IDX0, fC.i0 + (fO.i0 * 0.2 - fC.i0) * k); out[IDX1] = clampJ(IDX1, fC.i1 + (0.15 - fC.i1) * k);
    out[MID0] = clampJ(MID0, fC.m0 + (0.25 - fC.m0) * k); out[MID1] = clampJ(MID1, fC.m1 + (0.3 - fC.m1) * k);
    out[TH0] = clampJ(TH0, thumbC[0] + (0 - thumbC[0]) * k * 0.5); out[TH1] = clampJ(TH1, thumbC[1] + (0.3) * k); out[TH2] = clampJ(TH2, thumbC[2] + (0 - thumbC[2]) * k * 0.7);
  }

  /* ---------- the task chain for ik() ---------- */
  const N = 2 + ARM.length;
  // Comfort ranges, inside the hardware limits: what a person working at a table uses. Waist: yaw, roll, pitch.
  // Right arm: shoulder pitch (negative: forward), roll (negative: out to the side), yaw; elbow (0: bent 90 degrees,
  // forearm forward; about 1.5: straight; more would bend it backwards); wrist roll, pitch, yaw near neutral.
  const COMFORT = [[-0.6, 0.6], [-0.15, 0.15], [-0.1, 0.35],
    [-1.0, 0.25], [-0.3, 0.2], [-0.5, 0.5], [-0.9, 1.3], [-0.8, 0.8], [-0.9, 0.9], [-0.6, 0.6]];
  const lo = [-0.06 * s, -0.05, ...ARM.map((i, k) => Math.max(range(i)[0], COMFORT[k][0]))];
  const hi = [0, 0.3, ...ARM.map((i, k) => Math.min(range(i)[1], COMFORT[k][1]))];
  // rest: standing upright, upper arm by the side and a little forward, forearm forward (working at the table)
  const rest = [0, 0, 0, 0, 0, -0.35, -0.1, 0, 0.2, 0, 0, 0];
  const axes = [...Array(N)].map(() => M.id()), slide = [true, ...Array(N - 1).fill(false)];
  function setTask(v) { drop = -v[0]; lean = v[1]; ARM.forEach((b, k) => { q[b] = v[2 + k]; }); }
  const chain = {
    dof: N, A: { lo, hi, rest },
    fk(v) {
      setTask(v); fkAll();
      const up = M.col(base, 2);
      axes[0] = axisFrame(up, M.pos(W[0]));
      const hipW = M.pt(W[0], 0, 0, hipC);
      axes[1] = axisFrame(M.col(base, 1), hipW);
      ARM.forEach((b, k) => { axes[2 + k] = axisFrame(nz(sub(M.pt(W[b], ...B[b].joint.axis), M.pos(W[b]))), M.pos(W[b])); });
      return { axes, slide, tcp: M.mul(W[WRIST], tool), flange: W[WRIST] };
    }
  };
  // where the elbow should be: below the shoulder, a little out to the side and forward (in the torso's frame)
  const SH = by.right_shoulder_pitch_link, EL = by.right_elbow_link;
  const upperLen = Math.hypot(...sub(M.pos(L[by.right_shoulder_yaw_link]), [0, 0, 0])) + Math.hypot(...sub(M.pos(L[EL]), [0, 0, 0])) + Math.hypot(...M.pos(L[by.right_shoulder_roll_link]));
  const elbowTarget = () => {
    const T = W[by.torso_link], sh = M.pos(W[SH]);
    const d = M.pt(T, 0.2, -0.1, -1); const o = M.pos(T); const dir = nz(sub(d, o));
    return sh.map((v, k) => v + dir[k] * upperLen);
  };
  const ELBOW_AXIS = 2 + ARM.indexOf(EL);
  const opt = { limits: true, elbow: { idx: ELBOW_AXIS, k: 1.2, target: elbowTarget }, wO: 0.15,
    // pull toward rest in the null space: pelvis and waist upright (the waist may turn freely, so the body turns
    // toward the work instead of the elbow swinging out), shoulder yaw and the wrist near neutral
    kRest: [0.15, 0.12, 0.05, 0.12, 0.12, 0.01, 0.01, 0.2, 0.0, 0.25, 0.25, 0.25] };

  const optExact = { ...opt, noNull: true };

  /* ---------- legs: feet stay flat where they stood ---------- */
  const LEGS = ['left', 'right'].map((side) => ['hip_pitch', 'hip_roll', 'hip_yaw', 'knee', 'ankle_pitch', 'ankle_roll'].map((n) => by[`${side}_${n}_link`]));
  // standing with the knees a little bent (a natural stance, and never at the straight-knee singularity); the
  // whole robot is lowered so the soles touch the floor
  const STANCE = [-0.28, 0, 0, 0.56, -0.28, 0];
  LEGS.forEach((lg) => lg.forEach((b, k) => { q[b] = STANCE[k]; }));
  setTask([0, 0, ...ARM.map(() => 0)]); fkAll();
  base[7] = -(M.pos(W[LEGS[0][5]])[1] - 0.03 * s);
  fkAll();
  const feet = LEGS.map((lg) => W[lg[5]].slice());
  const legAxes = [...Array(6)].map(() => M.id());
  const legChains = LEGS.map((lg) => ({
    dof: 6, A: { lo: lg.map((i) => range(i)[0]), hi: lg.map((i) => range(i)[1]), rest: STANCE },
    fk(v) {
      lg.forEach((b, k) => { q[b] = v[k]; }); fkAll();
      lg.forEach((b, k) => { legAxes[k] = axisFrame(nz(sub(M.pt(W[b], ...B[b].joint.axis), M.pos(W[b]))), M.pos(W[b])); });
      return { axes: legAxes, tcp: W[lg[5]] };
    }
  }));
  const legQ = LEGS.map(() => STANCE.slice());
  function solveLegs() {
    let err = 0;
    LEGS.forEach((lg, li) => {
      const F = feet[li];
      legQ[li] = ik(legChains[li], legQ[li], M.pos(F), M.col(F, 0), M.col(F, 1), M.col(F, 2), 20, s);
      lg.forEach((b, k) => { q[b] = legQ[li][k]; });
      fkAll(); err = Math.max(err, Math.hypot(...sub(M.pos(W[lg[5]]), M.pos(F))));
    });
    return err;
  }

  // the left arm, relaxed: hanging, elbow a little bent, hand by the hip (poseFrom keeps it hanging as the body bends)
  const TORSO = by.torso_link, LSP = by.left_shoulder_pitch_link, LSR = by.left_shoulder_roll_link, LEL = by.left_elbow_link, LWR = by.left_wrist_yaw_link;
  const LA = { left_shoulder_pitch_link: 0.25, left_shoulder_roll_link: 0.12, left_shoulder_yaw_link: 0, left_elbow_link: 1.15, left_wrist_roll_link: 0, left_wrist_pitch_link: 0, left_wrist_yaw_link: 0 };
  for (const [n, v] of Object.entries(LA)) q[by[n]] = v;
  // left hand: loosely closed
  for (const [n, v] of Object.entries({ left_hand_index_0_link: -0.5, left_hand_index_1_link: -0.6, left_hand_middle_0_link: -0.5, left_hand_middle_1_link: -0.6, left_hand_thumb_1_link: 0.3, left_hand_thumb_2_link: 0.4 })) q[by[n]] = Math.min(range(by[n])[1], Math.max(range(by[n])[0], v));

  // solve a whole path: tcpAt(t) -> [P, X, Y, Z]; per-sample full joint vectors (+ pelvis drop and lean).
  // A generator, one sample per step, so the caller can spread the work over frames.
  function* solvePathSteps(tcpAt, dur, HZ) {
    const n = Math.ceil(dur * HZ) + 2, out = [], V = [];
    let v = rest.slice();
    { const [P, X, Y, Z] = tcpAt(0); for (let k = 0; k < 30; k++) { v = ik(chain, v, P, X, Y, Z, 40, s, opt); if (k % 3 === 2) yield; } }
    // 1: the path, warm-started sample to sample
    for (let i = 0; i < n; i++) {
      const [P, X, Y, Z] = tcpAt(i / HZ);
      v = ik(chain, v, P, X, Y, Z, 12, s, opt);
      V.push(v);
      yield;
    }
    // 2: smooth every joint's trajectory (a Gaussian over about +-0.2 s), so nothing jumps between frames
    const SIG = 3, R = Math.ceil(SIG * 2.5), wts = [...Array(2 * R + 1)].map((_, k) => Math.exp(-0.5 * ((k - R) / SIG) ** 2));
    for (let pass = 0; pass < 2; pass++) {
      const src = V.map((x) => x.slice());
      for (let i = 0; i < n; i++) for (let j = 0; j < N; j++) {
        let a = 0, w = 0;
        for (let k = -R; k <= R; k++) { const ii = Math.min(n - 1, Math.max(0, i + k)); a += src[ii][j] * wts[k + R]; w += wts[k + R]; }
        V[i][j] = a / w;
      }
    }
    // 3: from the smoothed posture, a short exact pass onto the path (small corrections only), then the legs
    let maxErr = 0, legErr = 0;
    for (let i = 0; i < n; i++) {
      const [P, X, Y, Z] = tcpAt(i / HZ);
      v = ik(chain, V[i], P, X, Y, Z, 6, s, optExact);
      setTask(v); legErr = Math.max(legErr, solveLegs());
      hand(1, q); fkAll();
      maxErr = Math.max(maxErr, Math.hypot(...sub(M.pos(M.mul(W[WRIST], tool)), P)));
      out.push({ q: Float64Array.from(q), drop, lean });
      yield;
    }
    return { samples: out, maxErr, legErr };
  }
  function solvePath(tcpAt, dur, HZ) {
    const it = solvePathSteps(tcpAt, dur, HZ);
    for (;;) { const r = it.next(); if (r.done) return r.value; }
  }
  // pose for drawing: a sample, the fingers' opening -> world matrix per body
  function poseFrom(sample, open) {
    q.set(sample.q); drop = sample.drop; lean = sample.lean; hand(open, q);
    // the idle arm hangs: shoulder pitch and roll turn the upper arm toward straight down (a little out to the side),
    // however the body bends and turns
    fkAll();
    const T = W[TORSO], out = M.col(T, 1), want = nz([out[0] * 0.22, -1, out[2] * 0.22]);
    // ...and the hand stays by the thigh, not out in front of the body (where a table may be)
    const fw = M.col(base, 0), hip = M.pos(W[0]);
    const cost = () => {
      const d = nz(sub(M.pos(W[LEL]), M.pos(W[LSP]))), h = sub(M.pos(W[LWR]), hip);
      return -(d[0] * want[0] + d[1] * want[1] + d[2] * want[2]) + 4 * Math.max(0, (h[0] * fw[0] + h[1] * fw[1] + h[2] * fw[2]) / s - 0.06);
    };
    q[LSP] = LA.left_shoulder_pitch_link; q[LSR] = LA.left_shoulder_roll_link; fkAll();
    let best = cost();
    for (let st = 0.4; st > 0.01; st *= 0.5) for (let moved = true, n = 0; moved && n < 8; n++) {
      moved = false;
      for (const j of [LSP, LSR]) for (const d of [st, -st]) {
        const v0 = q[j]; q[j] = Math.min(range(j)[1], Math.max(range(j)[0], v0 + d)); fkAll();
        const c = cost(); if (c < best - 1e-6) { best = c; moved = true; } else { q[j] = v0; }
      }
    }
    return fkAll();
  }
  return { solveLegs, setTask, legQ, by, B, W, tool, tcpW, thumbGap: Math.hypot(...sub(tipIndexC, tipThumbC)) / s, solvePath, solvePathSteps, poseFrom, fkAll, feet, base, elbow: EL, shoulder: SH, wrist: WRIST,
    lerp(a, b, w) { const o = { q: new Float64Array(a.q.length), drop: a.drop + (b.drop - a.drop) * w, lean: a.lean + (b.lean - a.lean) * w }; for (let i = 0; i < a.q.length; i++) o.q[i] = a.q[i] + (b.q[i] - a.q[i]) * w; return o; } };
}
