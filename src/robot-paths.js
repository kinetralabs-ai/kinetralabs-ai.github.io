/* The hero ending's cloth-lift paths, one per robot (no three.js here, so it can be checked in node).
   Every path has the same timing as the hand's (task time m, 0..LIFTEND): it reaches the pinch point on the bottle's
   top by 1.3 s and holds it while the fingers close, the cloth is pinched from PINCH0 to PINCH1 (set by the scene),
   and it lays the cloth down and lets go between 5.6 and 5.9 s, so the loop's timing is unchanged. Between those
   stops each robot moves the way its body moves:
   - 7-axis arm with a five-finger hand: one long curved sweep over the bottle down onto the pinch, a slow peel that
     curls up and back before it carries the cloth across, the wrist tilting with the peel, and the elbow swung in
     the arm's spare axis (null space): raised and out on the way in, lowered and forward as it carries.
   - 6-axis arm with a parallel gripper: industrial moves. Straight to a point above the grasp, straight down with
     the gripper pointing down, close, straight up, then an arc about the robot's base (the tool turning with it) to
     above the lay-down point, straight down, open, straight up. Short accelerations and constant-speed runs.
   - The humanoid: a person's reach, the hand rising from in front of its hip in an arc that comes over and down onto
     the cloth; the pinch is lifted up and back toward the chest (drawing the cloth off toward the body), then carried
     aside, across to its left, and laid down; the hand comes back to the body.
   Curves are Catmull-Rom splines (centripetal) through via points, walked at an eased speed along their length. */

const lerp3 = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const nz = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const clamp01 = (x) => Math.min(1, Math.max(0, x));
// quintic smoothstep: starts and stops with zero velocity and acceleration (the organic moves)
export const easeIO = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (10 - 15 * x + 6 * x * x));
// trapezoidal speed (the industrial moves): short ramps (a of the time each), constant speed between
const trap = (a) => (x) => {
  x = clamp01(x); const v = 1 / (1 - a);
  if (x < a) return 0.5 * v * x * x / a;
  if (x > 1 - a) { const y = 1 - x; return 1 - 0.5 * v * y * y / a; }
  return v * (x - a / 2);
};
// rotate v about the unit axis k by t (Rodrigues)
const rot = (v, k, t) => {
  const c = Math.cos(t), s = Math.sin(t), d = (k[0] * v[0] + k[1] * v[1] + k[2] * v[2]) * (1 - c), x = cross(k, v);
  return [v[0] * c + x[0] * s + k[0] * d, v[1] * c + x[1] * s + k[1] * d, v[2] * c + x[2] * s + k[2] * d];
};

// a centripetal Catmull-Rom curve through pts, sampled and parametrised by length: curve(u) for u 0..1
function spline(pts) {
  if (pts.length === 2) return (u) => lerp3(pts[0], pts[1], u);
  const P = [lerp3(pts[0], pts[1], -1), ...pts, lerp3(pts[pts.length - 1], pts[pts.length - 2], -1)];
  const seg = (i, u) => { // between P[i+1] and P[i+2]
    const p0 = P[i], p1 = P[i + 1], p2 = P[i + 2], p3 = P[i + 3];
    const t0 = 0, t1 = t0 + Math.sqrt(dist(p0, p1)) + 1e-6, t2 = t1 + Math.sqrt(dist(p1, p2)) + 1e-6, t3 = t2 + Math.sqrt(dist(p2, p3)) + 1e-6;
    const t = t1 + (t2 - t1) * u;
    const A1 = lerp3(p0, p1, (t - t0) / (t1 - t0)), A2 = lerp3(p1, p2, (t - t1) / (t2 - t1)), A3 = lerp3(p2, p3, (t - t2) / (t3 - t2));
    const B1 = lerp3(A1, A2, (t - t0) / (t2 - t0)), B2 = lerp3(A2, A3, (t - t1) / (t3 - t1));
    return lerp3(B1, B2, (t - t1) / (t2 - t1));
  };
  const n = pts.length - 1, K = 48 * n, S = [], L = [0];
  for (let k = 0; k <= K; k++) { const f = k / K * n, i = Math.min(n - 1, Math.floor(f)); S.push(seg(i, f - i)); if (k) L.push(L[k - 1] + dist(S[k - 1], S[k])); }
  const tot = L[K];
  return (u) => {
    const s = clamp01(u) * tot; let lo = 0, hi = K;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L[m] <= s) lo = m; else hi = m; }
    return lerp3(S[lo], S[hi], (s - L[lo]) / ((L[hi] - L[lo]) || 1));
  };
}
// a path from moves: { t0, t1, pts (via points; or curve: u -> point), ease }; it holds still between moves
function path(moves) {
  const ms = moves.map((m) => ({ ...m, c: m.curve || spline(m.pts), e: m.ease || easeIO }));
  return (t, out = [0, 0, 0]) => {
    let p;
    if (t <= ms[0].t0) p = ms[0].c(0);
    else {
      let i = 0; while (i < ms.length - 1 && t >= ms[i + 1].t0) i++;
      const m = ms[i]; p = m.c(m.e((t - m.t0) / (m.t1 - m.t0)));
    }
    out[0] = p[0]; out[1] = p[1]; out[2] = p[2]; return out;
  };
}

// scene: the bottle (BX, BH, BZ), the arms' base (PED), the tracked hand's tool frame [AX, AY, AZ]
export function makePaths({ BX, BH, BZ, PED, frame }) {
  const P = [BX, BH + 0.05, BZ]; // the pinch, on the bottle's top
  const L = [BX + 1.6, 0.5, BZ + 0.1]; // where the cloth is laid down (as the hand does)
  const [AX, AY, AZ] = frame;

  /* 7-axis arm, five-finger hand */
  const a7 = path([
    { t0: 0, t1: 1.3, pts: [[BX + 1.0, BH + 0.8, BZ + 0.15], [BX + 0.55, BH + 0.98, BZ + 0.22], [BX + 0.1, BH + 0.66, BZ + 0.14], [BX + 0.02, BH + 0.3, BZ + 0.04], P] },
    { t0: 1.65, t1: 5.6, pts: [P, [BX - 0.07, BH + 0.32, BZ + 0.0], [BX + 0.04, BH + 0.88, BZ + 0.18], [BX + 0.7, BH + 1.0, BZ + 0.3], [BX + 1.45, BH + 0.7, BZ + 0.28], [BX + 1.66, 0.95, BZ + 0.16], L] },
    { t0: 5.9, t1: 6.9, pts: [L, [BX + 1.78, 0.9, BZ + 0.32], [BX + 1.78, 1.35, BZ + 0.5]] }]);
  // the wrist rolls the fingers under with the peel (about the palm's across axis) and settles as the cloth is carried
  const tilt7 = (m) => -0.25 * Math.sin(Math.PI * clamp01((m - 1.65) / 3.2)) * (1 - 0.4 * clamp01((m - 3.5) / 2));
  const rot7 = (m) => { const t = tilt7(m); return t ? [AX, rot(AY, AX, t), rot(AZ, AX, t)] : [AX, AY, AZ]; };
  // the elbow, in the null space: up and out on the way in, down and forward while carrying
  const sh = [PED[0], PED[1] + 0.333 * 3, PED[2]];
  const ELB_IN = [sh[0] + 0.55, sh[1] + 1.05, sh[2] + 0.2], ELB_CARRY = [sh[0] - 0.1, sh[1] + 0.55, sh[2] + 0.75];
  const elbow7 = (m) => lerp3(ELB_IN, ELB_CARRY, easeIO((m - 1.2) / 2.6) * (1 - 0.5 * easeIO((m - 5.6) / 1.3)));

  /* 6-axis arm, parallel gripper */
  const T6 = trap(0.22);
  const up = BH + 0.85, A = [L[0], 1.75, L[2]], G = [BX, BH + 0.62, BZ];
  // the arc about the base's vertical axis, from above the grasp to above the lay-down point (radius and height blend)
  const pol = (p) => [Math.atan2(p[2] - PED[2], p[0] - PED[0]), Math.hypot(p[0] - PED[0], p[2] - PED[2])];
  const [a0, r0] = pol([BX, 0, BZ]), [a1, r1] = pol(A);
  const arc = (u) => { const a = a0 + (a1 - a0) * u, r = r0 + (r1 - r0) * u; return [PED[0] + Math.cos(a) * r, up + (A[1] - up) * u + Math.sin(Math.PI * u) * 0.12, PED[2] + Math.sin(a) * r]; };
  const a6 = path([
    { t0: 0, t1: 0.6, pts: [[BX + 0.9, BH + 1.2, BZ + 0.05], G], ease: T6 },
    { t0: 0.6, t1: 1.1, pts: [G, P], ease: T6 },
    { t0: 1.65, t1: 2.45, pts: [P, [BX, up, BZ]], ease: T6 },
    { t0: 2.6, t1: 4.45, curve: arc, ease: T6 },
    { t0: 4.6, t1: 5.6, pts: [A, L], ease: T6 },
    { t0: 5.95, t1: 6.75, pts: [L, [L[0], 1.6, L[2]]], ease: T6 }]);
  // pointing down, the fingers closing across the hand's own across axis; the tool turns with the base on the arc
  const DX = nz([AX[0], 0, AX[2]]), DZ = [0, -1, 0], DY = cross(DZ, DX);
  const yaw6 = (m) => (m < 2.6 ? 0 : m >= 4.45 ? a1 - a0 : (a1 - a0) * T6((m - 2.6) / 1.85));
  const rot6 = (m) => { const y = -yaw6(m), V = [0, 1, 0]; return [rot(DX, V, y), rot(DY, V, y), DZ]; };

  /* the humanoid (it stands behind the bottle, its right hand to the bottle's right, facing the viewer) */
  const H0 = [BX + 0.55, BH + 0.2, BZ - 0.95]; // the hand by its body, in front of the hip
  const hum = path([
    { t0: 0, t1: 1.3, pts: [H0, [BX + 0.32, BH + 0.72, BZ - 0.62], [BX + 0.06, BH + 0.62, BZ - 0.16], [BX + 0.01, BH + 0.25, BZ - 0.03], P] },
    { t0: 1.65, t1: 5.6, pts: [P, [BX + 0.02, BH + 0.42, BZ - 0.08], [BX + 0.16, BH + 0.95, BZ - 0.42], [BX + 0.62, BH + 1.05, BZ - 0.62], [BX + 1.25, BH + 0.62, BZ - 0.42], [BX + 1.55, 0.9, BZ - 0.08], L] },
    { t0: 5.9, t1: 6.9, pts: [L, [BX + 1.3, 0.95, BZ - 0.3], [BX + 1.0, BH + 0.25, BZ - 0.8]] }]);

  return [
    { at: a7, rot: rot7, elbow: elbow7 },
    { at: a6, rot: rot6 },
    { at: hum }];
}
// a curved move from a to b, lifted at its middle (the first robot going from the hand's end to its own start)
export function arcMove(a, b, lift) {
  const m = lerp3(a, b, 0.5); m[1] += lift;
  return spline([a, m, b]);
}
