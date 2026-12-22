/* Robot kinematics for the hero's ending (no three.js here, so it can be checked in node).
   - Two generic arms: a 7-axis arm with Franka-like proportions (modified DH) and a 6-axis arm with UR-like
     proportions (standard DH). Link lengths in metres, scaled to the scene by `scale`.
   - A five-finger hand on the flange. Its fingers are retargeted from the 21 tracked hand points: the flexion at each
     finger joint is the bend between consecutive bones of the tracked hand; the thumb is then corrected so its tip
     meets the index tip at the pinch (the contact the human made), and the tool point (TCP) is that meeting point.
   - IK: damped least squares on position and orientation, warm-started from the previous sample, so the joints
     move continuously (no flips); the 7-axis arm uses its spare axis to pull the elbow toward a rest posture.
   Matrices are 4x4, row-major, in a Float64Array(16). */

export const M = {
  id() { const m = new Float64Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; },
  mul(a, b, o = new Float64Array(16)) {
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
      o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + a[r * 4 + 3] * b[12 + c];
    }
    return o;
  },
  rx(t) { const m = M.id(), c = Math.cos(t), s = Math.sin(t); m[5] = c; m[6] = -s; m[9] = s; m[10] = c; return m; },
  ry(t) { const m = M.id(), c = Math.cos(t), s = Math.sin(t); m[0] = c; m[2] = s; m[8] = -s; m[10] = c; return m; },
  rz(t) { const m = M.id(), c = Math.cos(t), s = Math.sin(t); m[0] = c; m[1] = -s; m[4] = s; m[5] = c; return m; },
  tr(x, y, z) { const m = M.id(); m[3] = x; m[7] = y; m[11] = z; return m; },
  pt(m, x, y, z) { return [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]]; },
  col(m, c) { return [m[c], m[4 + c], m[8 + c]]; },
  pos(m) { return [m[3], m[7], m[11]]; }
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/* ---------- arms ---------- */
// each joint: fixed transform before the joint axis (pre), rotation about z, fixed transform after (post)
const P2 = Math.PI / 2;
// (post is a list, so the bends of the link, e.g. a standard-DH link's d then a, can be drawn)
function mdh(a, d, al) { return { pre: M.mul(M.rx(al), M.tr(a, 0, 0)), post: [M.tr(0, 0, d)] }; }
function sdh(d, a, al) { return { pre: M.id(), post: [M.tr(0, 0, d), M.mul(M.tr(a, 0, 0), M.rx(al))] }; }
export const ARMS = {
  7: {
    dof: 7,
    joints: [mdh(0, 0.333, 0), mdh(0, 0, -P2), mdh(0, 0.316, P2), mdh(0.0825, 0, P2), mdh(-0.0825, 0.384, -P2), mdh(0, 0, P2), mdh(0.088, 0, P2)],
    flange: M.tr(0, 0, 0.107),
    lo: [-2.8, -1.7, -2.8, -3.0, -2.8, 0.0, -2.8], hi: [2.8, 1.7, 2.8, -0.1, 2.8, 3.7, 2.8],
    rest: [0, -0.3, 0, -2.2, 0, 2.0, 0.8],
    // joint housings: [radius, length] in metres
    housing: [[0.062, 0.14], [0.062, 0.13], [0.058, 0.12], [0.058, 0.12], [0.052, 0.12], [0.05, 0.11], [0.045, 0.08]]
  },
  6: {
    dof: 6,
    joints: [sdh(0.1625, 0, P2), sdh(0, -0.425, 0), sdh(0, -0.3922, 0), sdh(0.1333, 0, P2), sdh(0.0997, 0, -P2), sdh(0.0996, 0, 0)],
    flange: M.id(),
    lo: [-6.2, -3.1, -3.1, -6.2, -6.2, -6.2], hi: [6.2, 0.0, 3.1, 6.2, 6.2, 6.2],
    rest: [0, -1.4, 1.6, -1.8, -1.57, 0],
    housing: [[0.06, 0.13], [0.06, 0.14], [0.05, 0.12], [0.042, 0.1], [0.042, 0.1], [0.042, 0.09]]
  }
};

// forward kinematics, scaled, placed by `base` (a frame in the scene). Returns the axis frames (where each joint
// turns, z = axis), the points along the links (for drawing: from the base to the flange), the flange and tool frames.
export function makeArm(kind, scale, base, toolOff) {
  const A = ARMS[kind];
  const S = (m) => { const o = m.slice(); o[3] *= scale; o[7] *= scale; o[11] *= scale; return o; };
  const J = A.joints.map((j) => ({ pre: S(j.pre), post: j.post.map(S) }));
  const flange = S(A.flange);
  const tool = toolOff; // in the flange frame, already in scene units
  const axes = A.joints.map(() => new Float64Array(16));
  const t1 = new Float64Array(16), t2 = new Float64Array(16);
  let fl = new Float64Array(16), tcp = new Float64Array(16);
  function fk(q, wantPts) {
    let cur = base.slice();
    const pts = wantPts ? [M.pos(cur)] : null, owner = wantPts ? [0] : null;
    for (let i = 0; i < J.length; i++) {
      M.mul(cur, J[i].pre, t1); axes[i].set(t1);
      if (pts) { pts.push(M.pos(t1)); owner.push(i); }
      M.mul(t1, M.rz(q[i]), t2); cur = t2.slice();
      for (const m of J[i].post) { cur = M.mul(cur, m); if (pts) { pts.push(M.pos(cur)); owner.push(i); } }
    }
    fl = M.mul(cur, flange); tcp = M.mul(fl, tool);
    if (pts) { pts.push(M.pos(fl)); owner.push(J.length - 1); }
    return { axes, flange: fl, tcp, pts, owner };
  }
  return { A, dof: A.dof, fk };
}

// small dense solve (Gauss-Jordan with partial pivoting) for n <= 7
function solve(Am, b, n) {
  const a = Am.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c] || 1e-12;
    for (let r = 0; r < n; r++) if (r !== c) { const f = a[r][c] / d; for (let k = c; k <= n; k++) a[r][k] -= f * a[c][k]; }
  }
  return a.map((r, i) => r[n] / (a[i][i] || 1e-12));
}

// one IK solve: target position P (scene units) and target rotation columns X, Y, Z
// opt (the humanoid, ./g1-kin.js): wO orientation weight; kRest per-joint pull toward rest in the null space;
// elbow { idx: axis index at the elbow, target: (frame) => [x, y, z], k } pulls the elbow toward a point inside the
// null space (the swivel angle): low and a little out from the body, the way a person holds it; noNull: no null-space
// terms (a last exact pass onto the target)
export function ik(arm, q0, P, X, Y, Z, iters = 30, lenScale = 1, opt = null) {
  const q = q0.slice(), n = arm.dof, A = arm.A;
  const wO = (opt && opt.wO ? opt.wO : 0.9) * lenScale; // orientation weight against position (scene units)
  for (let it = 0; it < iters; it++) {
    const f = arm.fk(q), T = f.tcp, p = M.pos(T);
    const ep = sub(P, p);
    const cx = M.col(T, 0), cy = M.col(T, 1), cz = M.col(T, 2);
    const eo = [0, 0, 0];
    for (const [a, b] of [[cx, X], [cy, Y], [cz, Z]]) { const c = cross(a, b); eo[0] += c[0] * 0.5; eo[1] += c[1] * 0.5; eo[2] += c[2] * 0.5; }
    const e = [...ep, eo[0] * wO, eo[1] * wO, eo[2] * wO];
    const err = Math.hypot(...e);
    // geometric Jacobian, 6 x n
    const Jm = [[], [], [], [], [], []];
    for (let i = 0; i < n; i++) {
      const z = M.col(f.axes[i], 2), o = M.pos(f.axes[i]), sl = f.slide && f.slide[i];
      const v = sl ? z : cross(z, sub(p, o)); // a sliding axis (the humanoid's pelvis height) moves without turning
      Jm[0][i] = v[0]; Jm[1][i] = v[1]; Jm[2][i] = v[2];
      Jm[3][i] = sl ? 0 : z[0] * wO; Jm[4][i] = sl ? 0 : z[1] * wO; Jm[5][i] = sl ? 0 : z[2] * wO;
    }
    const lam2 = 0.0025 * lenScale * lenScale;
    // opt.limits: a joint held at a limit (and pushed past it) drops out of the step, which is solved again with
    // the others, so the rest of the chain makes up for it instead of the step stalling
    const off = new Uint8Array(n);
    let dq;
    for (let pass = 0; pass < (opt && opt.limits ? 4 : 1); pass++) {
      for (let i = 0; i < n; i++) if (off[i]) for (let r = 0; r < 6; r++) Jm[r][i] = 0;
      const JJt = [...Array(6)].map((_, r) => [...Array(6)].map((_, c) => { let s = 0; for (let i = 0; i < n; i++) s += Jm[r][i] * Jm[c][i]; return s + (r === c ? lam2 : 0); }));
      const y = solve(JJt, e, 6);
      dq = [...Array(n)].map((_, i) => { let s = 0; for (let r = 0; r < 6; r++) s += Jm[r][i] * y[r]; return s; });
      // redundancy (7 axes): pull toward the rest posture inside the null space (smooth, elbow stays up)
      if (n > 6 && !(opt && opt.noNull)) {
        const k = 0.08;
        const z0 = [...Array(n)].map((_, i) => (off[i] ? 0 : (A.rest[i] - q[i]) * (opt && opt.kRest !== undefined ? opt.kRest[i] : k)));
        if (opt && opt.elbow) {
          const { idx, k: ke } = opt.elbow, target = opt.elbow.target(f), eo = M.pos(f.axes[idx]), de = sub(target, eo);
          for (let i = 0; i < idx; i++) { if (off[i]) continue; const z = M.col(f.axes[i], 2), v = f.slide && f.slide[i] ? z : cross(z, sub(eo, M.pos(f.axes[i]))); z0[i] += ke * dot(v, de); }
        }
        const Jz = [0, 1, 2, 3, 4, 5].map((r) => { let s = 0; for (let i = 0; i < n; i++) s += Jm[r][i] * z0[i]; return s; });
        const y2 = solve(JJt, Jz, 6);
        for (let i = 0; i < n; i++) { let s = 0; for (let r = 0; r < 6; r++) s += Jm[r][i] * y2[r]; dq[i] += z0[i] - s; }
      }
      let more = false;
      for (let i = 0; i < n; i++) {
        if (off[i]) { dq[i] = 0; continue; }
        if ((q[i] >= A.hi[i] - 1e-6 && dq[i] > 0) || (q[i] <= A.lo[i] + 1e-6 && dq[i] < 0)) { off[i] = 1; more = true; }
      }
      if (!more) break;
    }
    let mx = 0; for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs(dq[i]));
    const cap = mx > 0.2 ? 0.2 / mx : 1;
    for (let i = 0; i < n; i++) q[i] = Math.min(A.hi[i], Math.max(A.lo[i], q[i] + dq[i] * cap));
    if (err < 1e-5 * lenScale && n === 6) break;
  }
  return q;
}
export function tcpError(arm, q, P, Z) {
  const f = arm.fk(q), p = M.pos(f.tcp);
  return { pos: Math.hypot(...sub(P, p)), ang: Math.acos(Math.min(1, dot(M.col(f.tcp, 2), Z))) };
}

/* ---------- the hand ---------- */
// the tracked human hand (21 points + forearm), in the hand's own (u, l, n) coordinates, with the opening the
// scene applies (open = 1: fingers open, 0: pinching). Same numbers as src/hero3d.js.
export const PK = [[-0.11, 0, 0.09], [-0.085, 0.022, 0.075], [-0.055, 0.04, 0.05], [-0.025, 0.03, 0.022], [0, 0.008, 0.002],
  [-0.03, 0.022, 0.085], [0.005, 0.02, 0.06], [0.012, 0.014, 0.03], [0.004, 0.006, 0.004],
  [-0.027, 0.003, 0.09], [0.012, 0, 0.07], [0.02, -0.002, 0.045], [0.012, -0.004, 0.025],
  [-0.03, -0.015, 0.088], [0.006, -0.02, 0.07], [0.012, -0.022, 0.048], [0.004, -0.022, 0.032],
  [-0.036, -0.03, 0.083], [-0.006, -0.036, 0.068], [0, -0.038, 0.052], [-0.006, -0.038, 0.04], [-0.3, 0, 0.22]];
export function humanLocal(open) {
  return PK.map(([u, l, n], q) => {
    if (q >= 1 && q <= 8) { const sp = Math.min(1, open) * 0.035 * (q === 4 || q === 8 ? 1 : q === 3 || q === 7 ? 0.6 : 0.25); l += q <= 4 ? sp : -sp * 0.4; n += q <= 4 ? 0 : sp * 0.6; }
    return [u, l, n];
  });
}
// flexion of a tracked finger: the bend at each of its three joints (angle between consecutive bones)
const CH = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [0, 9, 10, 11, 12], [0, 13, 14, 15, 16], [0, 17, 18, 19, 20]];
export function humanFlex(open) {
  const h = humanLocal(open);
  return CH.map((c) => [1, 2, 3].map((j) => { const a = norm(sub(h[c[j]], h[c[j - 1]])), b = norm(sub(h[c[j + 1]], h[c[j]])); return Math.acos(Math.max(-1, Math.min(1, dot(a, b)))); }));
}

// the robot hand, in the flange frame (z: out of the flange toward the fingers, x: across the palm toward the
// index and thumb, y: back of the hand); metres times `hs`
export function makeHand(hs) {
  const F = [ // index, middle, ring, little: knuckle x, splay, phalanx lengths
    { x: 0.034, sp: 0.07, L: [0.05, 0.031, 0.025] },
    { x: 0.011, sp: 0.0, L: [0.054, 0.034, 0.026] },
    { x: -0.012, sp: -0.06, L: [0.05, 0.031, 0.024] },
    { x: -0.034, sp: -0.13, L: [0.04, 0.025, 0.02] }];
  const KZ = 0.145, KY = -0.004;
  const TB = [0.038, -0.03, 0.08], TL = [0.05, 0.04, 0.033];
  // finger joint frames for flex angles f = [a1, a2, a3]
  function finger(i, f) {
    const d = F[i];
    let m = M.mul(M.tr(d.x * hs, KY * hs, KZ * hs), M.ry(d.sp));
    const out = [m];
    for (let j = 0; j < 3; j++) { m = M.mul(m, M.rx(f[j])); m = M.mul(m, M.tr(0, 0, d.L[j] * hs)); out.push(m); }
    // out[0]: knuckle (before flex), out[1..3]: end of each phalanx; rotation about +x bends toward -y (palm)
    return out;
  }
  // thumb: roll about the palm's axis, abduction, then three flex joints
  function thumb(t) {
    let m = M.mul(M.tr(TB[0] * hs, TB[1] * hs, TB[2] * hs), M.mul(M.rz(t[0]), M.ry(t[1])));
    const out = [m];
    for (let j = 0; j < 3; j++) { m = M.mul(m, M.rx(t[2 + j])); m = M.mul(m, M.tr(0, 0, TL[j] * hs)); out.push(m); }
    return out;
  }
  return { F, TL, finger, thumb, hs };
}

// Retarget: the four fingers take the tracked flexion directly; the thumb starts from its tracked flexion and is
// solved so its tip meets the index tip when the hand is closed (the pinch). Returns a function open -> angles and
// the tool point (the pinch point) in the flange frame.
export function retarget(hand) {
  const flexC = humanFlex(0), flexO = humanFlex(1);
  const idxC = flexC[1];
  const tipI = M.pos(hand.finger(0, idxC)[3]);
  // thumb parameters: roll, abduction, flex x3; start from the tracked flexion
  let t = [-0.5, 0.75, ...flexC[0].map((a) => a * 0.8)];
  const t0 = t.slice();
  const cost = (v) => {
    const tip = M.pos(hand.thumb(v)[3]);
    let c = Math.hypot(...sub(tip, tipI)) ** 2 / (hand.hs * hand.hs);
    for (let i = 0; i < 5; i++) c += 2e-4 * (v[i] - t0[i]) ** 2; // stay close to the tracked pose
    for (let i = 2; i < 5; i++) if (v[i] < 0) c += v[i] * v[i]; // flex only one way
    return c;
  };
  let step = 0.2;
  for (let it = 0; it < 4000 && step > 1e-5; it++) {
    let best = cost(t), moved = false;
    for (let i = 0; i < 5; i++) for (const s of [step, -step]) { const v = t.slice(); v[i] += s; const c = cost(v); if (c < best) { best = c; t = v; moved = true; } }
    if (!moved) step *= 0.5;
  }
  const thumbC = t;
  const tipT = M.pos(hand.thumb(thumbC)[3]);
  const tcp = [(tipI[0] + tipT[0]) / 2, (tipI[1] + tipT[1]) / 2, (tipI[2] + tipT[2]) / 2];
  function angles(open) {
    const fl = humanFlex(open);
    const o = Math.min(1, Math.max(0, open));
    return {
      fingers: [0, 1, 2, 3].map((i) => fl[i + 1]),
      // thumb: the solved pinch pose plus the tracked hand's opening (difference to its closed pose)
      thumb: [thumbC[0], thumbC[1] - 0.25 * o, ...thumbC.slice(2).map((a, j) => a + (fl[0][j] - flexC[0][j]) - 0.35 * o)]
    };
  }
  return { angles, tcp, gap: Math.hypot(...sub(tipI, tipT)), flexO };
}

// a whole joint path for an arm: tcpAt(t) -> [P, X, Y, Z], optAt(t) -> ik options (or null). Solved sample to sample
// (warm-started), then every joint's trajectory is smoothed (a Gaussian over about +-0.2 s) so a reconfiguration in
// the spare axis spreads out instead of snapping, and a short exact pass puts the tool back on the path.
export function* solveArmPathSteps(arm, tcpAt, n, HZ, optAt = () => null) { // the same solve, one sample per step (yield)
  let q = arm.A.rest.slice();
  { const [P, X, Y, Z] = tcpAt(0); for (let k = 0; k < 20; k++) { q = ik(arm, q, P, X, Y, Z, 50, 1, optAt(0)); yield; } }
  const V = [];
  for (let i = 0; i < n; i++) { const [P, X, Y, Z] = tcpAt(i / HZ); q = ik(arm, q, P, X, Y, Z, 12, 1, optAt(i / HZ)); V.push(q); yield; }
  const SIG = 4, R = Math.ceil(SIG * 2.5), w = [...Array(2 * R + 1)].map((_, k) => Math.exp(-0.5 * ((k - R) / SIG) ** 2));
  const S = V.map((v, i) => v.map((_, j) => {
    let a = 0, ws = 0;
    for (let k = -R; k <= R; k++) { const ii = Math.min(n - 1, Math.max(0, i + k)); a += V[ii][j] * w[k + R]; ws += w[k + R]; }
    return a / ws;
  }));
  const out = [];
  for (let i = 0; i < n; i++) { const [P, X, Y, Z] = tcpAt(i / HZ); out.push(ik(arm, S[i], P, X, Y, Z, 8, 1, { noNull: true })); yield; }
  return out;
}
export function solveArmPath(arm, tcpAt, n, HZ, optAt = () => null) {
  const it = solveArmPathSteps(arm, tcpAt, n, HZ, optAt); let r;
  while (!(r = it.next()).done);
  return r.value;
}
