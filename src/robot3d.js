/* The hero's ending: robots that repeat the hand's task in the twin. Drawing and the precomputed joint paths.
   Kinematics, retargeting and IK are in ./robot-kin.js.
   - Solid, neutral greys (light shell, dark joint caps), no marks.
   - spec.arm: 7 (Franka-like proportions), 6 (UR-like proportions) or 'hum' (a human-like arm on a humanoid upper
     body); spec.tool: 'hand' (five fingers, retargeted from the tracked hand) or 'gripper' (two parallel fingers).
     Arms stand on a pedestal at the back right; the humanoid's torso stands on a post behind the table.
   - Each robot's joint path is solved once, at start, warm-started sample to sample so the joints stay continuous.
   - surface(): points spread over the robot as posed, for the dissolve from one robot into the next. */
import {
  Mesh, MeshStandardMaterial, CylinderGeometry, SphereGeometry, BoxGeometry, EdgesGeometry, LineSegments, LineBasicMaterial,
  InstancedMesh, Matrix4, Vector3, Quaternion
} from 'three';
import { M, makeArm, ik, makeHand, retarget } from './robot-kin.js';

const HSR = 4.2; // the five-finger hand: the same scale as the tracked human hand
const ARM_SC = 3.0; // arms: metres to scene units (a little under life size next to the bottle)
const PED = [1.45, 0.6, -1.3]; // the arms' base, on a pedestal, back right of the bottle (clear of the laid-down cloth)
const SHOULDER = [1.0, 2.6, -1.4]; // the humanoid's working (right) shoulder; it faces the viewer from behind the table

const cyl = new CylinderGeometry(1, 1, 1, 24, 1), cylLo = new CylinderGeometry(1, 1, 1, 14, 1);
const sph = new SphereGeometry(1, 18, 12), sphLo = new SphereGeometry(1, 10, 8), box = new BoxGeometry(1, 1, 1);
const boxEdges = new EdgesGeometry(box);
const taper = new CylinderGeometry(1, 0.74, 1, 32, 1); // the humanoid's torso core

export function buildRobot(scene, spec, approach, rand) {
  const hum = spec.arm === 'hum', grip = spec.tool === 'gripper';
  const SC = hum ? HSR : ARM_SC;
  const hand = makeHand(HSR);
  const rt = retarget(hand);
  const [X, Y, Z] = approach; // target orientation of the tool (columns), the tracked hand's own
  const baseM = hum ? M.mul(M.tr(...SHOULDER), M.mul(M.ry(Math.PI / 2), M.rx(Math.PI / 2))) // arm hangs down from the shoulder
    : M.mul(M.tr(...PED), M.rx(-Math.PI / 2)); // robot z up -> scene y up
  const GTCP = 0.105; // gripper: tool point between the finger pads (metres from the flange)
  const tool = grip ? M.tr(0, 0, GTCP * SC) : M.tr(rt.tcp[0], rt.tcp[1], rt.tcp[2]);
  const arm = makeArm(spec.arm, SC, baseM, tool);
  const A = arm.A, dof = arm.dof;

  /* ---------- the joint path ---------- */
  const HZ = 30;
  let Q = [], T0 = 0;
  function solvePath(tcpAt, dur) {
    const n = Math.ceil(dur * HZ) + 2;
    Q = new Array(n);
    let q = A.rest.slice();
    const P0 = tcpAt(0);
    for (let k = 0; k < 20; k++) q = ik(arm, q, P0, X, Y, Z, 50);
    for (let i = 0; i < n; i++) { q = ik(arm, q, tcpAt(i / HZ), X, Y, Z, 12); Q[i] = q; }
    T0 = dur;
  }
  const qt = new Array(dof).fill(0);
  function qAt(t) {
    const f = Math.min(Q.length - 1, Math.max(0, t * HZ)), i = Math.min(Q.length - 2, Math.floor(f)), w = f - i;
    for (let j = 0; j < dof; j++) qt[j] = Q[i][j] + (Q[i + 1][j] - Q[i][j]) * w;
    return qt;
  }

  /* ---------- drawing ---------- */
  // materials per stage of the build: 0 = the tool, 1..dof = the joints from the wrist back, dof + 1 = the mount
  const G = dof + 2;
  const mk = (c, r) => new MeshStandardMaterial({ color: c, roughness: r, metalness: 0.05, transparent: true, opacity: 0 });
  const mats = [...Array(G)].map(() => ({ shell: mk(0xdedede, 0.42), dark: mk(0x353535, 0.5) }));
  const handMid = mk(0xb4b4b2, 0.45), mountMat = mk(0xc9c9c7, 0.5);
  const edgeMat = new LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0 });
  const group = (joint) => dof - joint;
  const meshes = [], lines = [];
  const add = (geo, mat) => { const m = new Mesh(geo, mat); m.matrixAutoUpdate = false; m.frustumCulled = false; scene.add(m); meshes.push(m); return m; };
  const mA = new Matrix4(), mB = new Matrix4(), vA = new Vector3(), vB = new Vector3(), qq = new Quaternion(), UP = new Vector3(0, 1, 0), sc = new Vector3();
  const toM4 = (m, out) => out.set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], m[12], m[13], m[14], m[15]);
  const ROTX90 = M.rx(Math.PI / 2);
  function onAxis(mesh, F, r, len, along) { // a cylinder whose axis is the frame's z, centred `along` up that axis
    toM4(M.mul(M.mul(F, M.tr(0, 0, along)), ROTX90), mesh.matrix); mesh.matrix.multiply(mB.makeScale(r, len, r));
  }
  function between(target, a, b, r, inst, k) {
    vA.set(a[0], a[1], a[2]); vB.set(b[0], b[1], b[2]);
    const len = vA.distanceTo(vB);
    vB.sub(vA); if (len > 1e-6) vB.divideScalar(len); else vB.set(0, 1, 0);
    qq.setFromUnitVectors(UP, vB);
    vA.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    sc.set(len > 1e-4 ? r : 1e-5, Math.max(len, 1e-5), len > 1e-4 ? r : 1e-5);
    mA.compose(vA, qq, sc);
    if (inst) inst.setMatrixAt(k, mA); else target.matrix.copy(mA);
  }
  function ball(target, p, r, inst, k) {
    mA.makeScale(r, r, r).setPosition(p[0], p[1], p[2]);
    if (inst) inst.setMatrixAt(k, mA); else target.matrix.copy(mA);
  }
  // a fixed box (centre, size, scene units), optionally with the scene's black edge lines
  function fixedBox(c, s, mat, edges, rotY = 0) {
    const m = add(box, mat); m.matrix.makeRotationY(rotY).setPosition(c[0], c[1], c[2]); m.matrix.multiply(mB.makeScale(s[0], s[1], s[2]));
    if (edges) { const l = new LineSegments(boxEdges, edgeMat); l.matrixAutoUpdate = false; l.matrix.copy(m.matrix); l.frustumCulled = false; scene.add(l); lines.push(l); }
    return m;
  }
  const fixedCyl = (a, b, r, mat) => { const m = add(cyl, mat); between(m, a, b, r); return m; };
  const fixedBall = (p, r, mat, s = [1, 1, 1]) => { const m = add(sph, mat); m.matrix.makeScale(r * s[0], r * s[1], r * s[2]).setPosition(p[0], p[1], p[2]); return m; };

  /* the mount */
  const mount = mats[G - 1];
  if (!hum) {
    const PW = 0.56, PH = PED[1];
    fixedBox([PED[0], PH / 2, PED[2]], [PW, PH, PW], mountMat, true);
    const disk = add(cyl, mount.dark); onAxis(disk, baseM, 0.1 * SC, 0.03 * SC, 0.015 * SC);
  } else {
    // a humanoid upper body facing the viewer (+z), its right shoulder (the working arm) toward the bottle (-x).
    // Built like current industrial humanoids: a tapered torso with chest and back shell panels, a visible waist
    // actuator, a pelvis on a mounting stand, a head with one dark face plate, shoulder/elbow/wrist actuator
    // housings drawn like the arms' (light shell, dark end caps). All in metres times s.
    const s = HSR, S0 = SHOULDER, cx = S0[0] + 0.2 * s, z = S0[2], y0 = S0[1];
    const P = (x, y, dz = 0) => [cx + x * s, y0 + y * s, z + dz * s];
    const ell = (c, r, mat) => fixedBall(c, s, mat, r); // an ellipsoid, radii in metres
    const shaped = (geo, c, sz, mat, rx = 0) => { const m = add(geo, mat); m.matrix.makeRotationX(rx).setPosition(c[0], c[1], c[2]); m.matrix.multiply(mB.makeScale(sz[0] * s, sz[1] * s, sz[2] * s)); return m; };
    // an actuator housing: a shell cylinder between a and b with dark end caps
    const housing = (a, b, r, mat = mount.shell) => {
      fixedCyl(a, b, r * s, mat);
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d), u = d.map((v) => v / L), t = 0.012 * s;
      fixedCyl(b, [b[0] + u[0] * t, b[1] + u[1] * t, b[2] + u[2] * t], r * s * 0.84, mount.dark);
      fixedCyl([a[0] - u[0] * t, a[1] - u[1] * t, a[2] - u[2] * t], a, r * s * 0.84, mount.dark);
    };
    // stand and pelvis
    add(cyl, mountMat).matrix.makeScale(0.42, 0.05, 0.42).setPosition(cx, 0.025, z); // floor plate
    fixedCyl([cx, 0.05, z], P(0, -0.5), 0.03 * s, mount.dark); // post
    fixedCyl(P(0, -0.53), P(0, -0.5), 0.045 * s, mountMat); // clamp
    ell(P(0, -0.445), [0.12, 0.065, 0.085], mount.shell); // pelvis shell
    for (const sx of [-1, 1]) housing(P(sx * 0.1, -0.47), P(sx * 0.15, -0.47), 0.045); // hip actuators
    // waist: a dark actuator with a light ring
    fixedCyl(P(0, -0.40), P(0, -0.31), 0.075 * s, mount.dark);
    fixedCyl(P(0, -0.37), P(0, -0.345), 0.08 * s, mountMat);
    // torso: a tapered core, chest plate in front, back pack behind, a dark seam between them
    shaped(taper, P(0, -0.15), [0.15, 0.32, 0.09], mountMat);
    ell(P(0, -0.07, 0.055), [0.13, 0.11, 0.04], mount.shell); // chest plate
    ell(P(0, -0.12, -0.05), [0.125, 0.15, 0.05], mount.shell); // back shell
    shaped(cyl, P(0, -0.265), [0.118, 0.01, 0.075], mount.dark); // lower seam
    // shoulder yoke and both shoulder actuators (axis across the body)
    fixedCyl(P(-0.13, -0.01), P(0.13, -0.01), 0.034 * s, mount.dark);
    for (const sx of [-1, 1]) housing(P(sx * 0.15, 0), P(sx * 0.215, 0), 0.062);
    // neck and head: a rounded shell with one dark face plate
    fixedCyl(P(0, 0.02), P(0, 0.1), 0.032 * s, mount.dark);
    ell(P(0, 0.185, 0.0), [0.074, 0.088, 0.086], mount.shell);
    ell(P(0, 0.2, 0.052), [0.064, 0.04, 0.036], mount.dark); // face plate: one dark sensor band
    fixedCyl(P(0, 0.112), P(0, 0.12), 0.05 * s, mount.dark); // chin seam
    // the idle arm, relaxed: upper arm down and a little out, elbow slightly bent, hand by the hip
    const nz3 = (v) => { const l = Math.hypot(...v); return v.map((q) => q / l); };
    const L0 = P(0.2, -0.01), du = nz3([0.1, -1, 0.1]), E = L0.map((v, i) => v + du[i] * 0.29 * s);
    const df = nz3([-0.12, -0.75, 0.62]), Wr = E.map((v, i) => v + df[i] * 0.24 * s);
    fixedCyl(L0, E, 0.048 * s, mount.shell); housing([E[0] - 0.05 * s, E[1], E[2]], [E[0] + 0.05 * s, E[1], E[2]], 0.05);
    fixedCyl(E, Wr, 0.042 * s, mount.shell); fixedBall(Wr, 0.033 * s, mount.dark);
    const H = Wr.map((v, i) => v + df[i] * 0.06 * s);
    ell(H, [0.022, 0.05, 0.04], handMid); // palm, edge-on to the body
    for (let f = 0; f < 4; f++) { // four fingers, loosely curled
      const B = [H[0], H[1] - 0.04 * s, H[2] + (0.027 - f * 0.018) * s], q = [B[0] - 0.01 * s, B[1] - 0.03 * s, B[2] + 0.006 * s];
      fixedCyl(B, q, 0.0085 * s, handMid); fixedBall(q, 0.009 * s, mount.dark);
    }
    fixedCyl([H[0] + 0.012 * s, H[1] - 0.01 * s, H[2] + 0.035 * s], [H[0] + 0.004 * s, H[1] - 0.045 * s, H[2] + 0.045 * s], 0.009 * s, handMid); // thumb
  }

  /* the arm: links between the points along the chain, joint housings, round joints */
  const f0 = arm.fk(A.rest, true);
  const linkMeshes = [], jointBalls = [];
  for (let s = 0; s < f0.pts.length - 1; s++) {
    linkMeshes.push(add(cyl, mats[group(f0.owner[s + 1])].shell));
    jointBalls.push(add(sph, mats[group(f0.owner[s + 1])].shell));
  }
  // housing shift along its axis (metres)
  const SHIFT = spec.arm === 7 ? [0.17, 0, 0.2, 0, 0.26, 0, 0.04] : spec.arm === 6 ? [0.0, 0.07, 0, 0, 0, 0] : [0, 0, 0.14, 0, 0.13, 0, 0];
  const housings = A.housing.map((_, j) => ({ body: add(cyl, mats[group(j)].shell), cap: add(cyl, mats[group(j)].dark), cap2: add(cyl, mats[group(j)].dark) }));

  /* the tool */
  const T = mats[0];
  const coupling = add(cyl, T.dark);
  let palm, thumbPad, phal, knuck, gBody, gF1, gF2, gP1, gP2;
  if (!grip) {
    palm = add(box, T.shell); thumbPad = add(sph, T.shell);
    phal = new InstancedMesh(cylLo, handMid, 15); phal.frustumCulled = false; scene.add(phal); meshes.push(phal);
    knuck = new InstancedMesh(sphLo, T.dark, 20); knuck.frustumCulled = false; scene.add(knuck); meshes.push(knuck);
  } else {
    gBody = add(box, T.shell); gF1 = add(box, T.dark); gF2 = add(box, T.dark); gP1 = add(box, handMid); gP2 = add(box, handMid);
  }
  const keyPts = [...Array(22)].map(() => [0, 0, 0]);
  const hp = (Fl, m) => M.pos(M.mul(Fl, m));
  const boxIn = (mesh, F, c, s) => { toM4(M.mul(F, M.tr(c[0], c[1], c[2])), mesh.matrix); mesh.matrix.multiply(mB.makeScale(s[0], s[1], s[2])); };

  function pose(q, open) {
    const f = arm.fk(q, true);
    const R = (rm) => rm * SC;
    for (let s = 0; s < f.pts.length - 1; s++) {
      const j = f.owner[s + 1], r = R(A.housing[j][0]) * 0.78;
      between(linkMeshes[s], f.pts[s], f.pts[s + 1], r);
      ball(jointBalls[s], f.pts[s + 1], r);
    }
    for (let j = 0; j < dof; j++) {
      const [r, L] = A.housing[j], h = housings[j];
      onAxis(h.body, f.axes[j], R(r), R(L), R(SHIFT[j]));
      onAxis(h.cap, f.axes[j], R(r) * 0.84, R(0.012), R(SHIFT[j] + L / 2 + 0.006));
      onAxis(h.cap2, f.axes[j], R(r) * 0.84, R(0.012), R(SHIFT[j] - L / 2 - 0.006));
    }
    const Fl = f.flange;
    if (grip) {
      // a parallel gripper: body across x, two fingers that slide apart along x (open 1: 8 cm apart, 0: closed on the cloth)
      const g = SC, w = 0.004 + 0.036 * Math.min(1, Math.max(0, open));
      onAxis(coupling, Fl, 0.04 * g, 0.02 * g, 0.01 * g);
      boxIn(gBody, Fl, [0, 0, 0.045 * g], [0.19 * g, 0.06 * g, 0.05 * g]);
      boxIn(gF1, Fl, [(w + 0.01) * g, 0, 0.09 * g], [0.02 * g, 0.022 * g, 0.045 * g]);
      boxIn(gF2, Fl, [-(w + 0.01) * g, 0, 0.09 * g], [0.02 * g, 0.022 * g, 0.045 * g]);
      boxIn(gP1, Fl, [(w + 0.0015) * g, 0, 0.1 * g], [0.003 * g, 0.02 * g, 0.022 * g]);
      boxIn(gP2, Fl, [-(w + 0.0015) * g, 0, 0.1 * g], [0.003 * g, 0.02 * g, 0.022 * g]);
      return f;
    }
    const hs = HSR;
    onAxis(coupling, Fl, 0.036 * hs, 0.03 * hs, 0.015 * hs);
    boxIn(palm, Fl, [0, -0.004 * hs, 0.088 * hs], [0.094 * hs, 0.032 * hs, 0.118 * hs]);
    const ang = rt.angles(open);
    let pi = 0, ki = 0;
    // keypoints in the tracked hand's order: wrist, thumb 1-4, index 5-8, middle, ring, little, forearm
    keyPts[0] = hp(Fl, M.tr(0, 0, 0.03 * hs));
    const th = hand.thumb(ang.thumb).map((m) => hp(Fl, m));
    for (let j = 0; j < 4; j++) keyPts[1 + j] = th[j];
    ball(thumbPad, hp(Fl, M.tr(0.03 * hs, -0.018 * hs, 0.06 * hs)), 0.024 * hs);
    for (let j = 0; j < 3; j++) { between(null, th[j], th[j + 1], 0.0115 * hs, phal, pi++); ball(null, th[j], 0.0125 * hs, knuck, ki++); }
    ball(null, th[3], 0.0112 * hs, knuck, ki++);
    for (let i = 0; i < 4; i++) {
      const ch = hand.finger(i, ang.fingers[i]).map((m) => hp(Fl, m));
      for (let j = 0; j < 4; j++) keyPts[5 + i * 4 + j] = ch[j];
      const r = (i === 3 ? 0.0088 : 0.0102) * hs;
      for (let j = 0; j < 3; j++) { between(null, ch[j], ch[j + 1], r, phal, pi++); ball(null, ch[j], r * 1.12, knuck, ki++); }
      ball(null, ch[3], r * 0.98, knuck, ki++);
    }
    phal.instanceMatrix.needsUpdate = true; knuck.instanceMatrix.needsUpdate = true;
    keyPts[21] = M.pos(f.axes[dof - 2]);
    return f;
  }

  // build-up by stage: the tool first, then the arm joint by joint back to the mount (x: 0..1).
  // all = true: the whole robot at one opacity (the dissolve out)
  function fade(x, all = false) {
    const set = (m, o) => { m.opacity = o; m.transparent = o < 1; m.depthWrite = o > 0.35; };
    for (let g = 0; g < G; g++) {
      const o = all ? x : Math.min(1, Math.max(0, (x - (0.15 + g * (0.55 / G))) / 0.28));
      set(mats[g].shell, o); set(mats[g].dark, o);
      if (g === 0) set(handMid, o);
      if (g === G - 1) { set(mountMat, o); edgeMat.opacity = o * 0.5; }
    }
    const on = x > 0.001;
    for (const m of meshes) m.visible = on;
    for (const l of lines) l.visible = on;
  }
  fade(0);

  /* points on the surface, as posed: fixed samples (part, point on the unit shape), weighted by area */
  let samp = null;
  const mI = new Matrix4(), pv = new Vector3();
  function surface(n, out) {
    if (!samp) {
      const parts = [];
      for (const m of meshes) {
        const cnt = m.isInstancedMesh ? m.count : 1;
        for (let k = 0; k < cnt; k++) {
          if (m.isInstancedMesh) m.getMatrixAt(k, mI); else mI.copy(m.matrix);
          const e = mI.elements, sx = Math.hypot(e[0], e[1], e[2]), sy = Math.hypot(e[4], e[5], e[6]), sz = Math.hypot(e[8], e[9], e[10]);
          const kind = m.geometry === box ? 2 : (m.geometry === sph || m.geometry === sphLo) ? 1 : 0;
          const area = kind === 2 ? 2 * (sx * sy + sy * sz + sz * sx) : kind === 1 ? 4 * Math.PI * sx * sx : 2 * Math.PI * sx * sy;
          parts.push({ m, k, kind, area });
        }
      }
      const tot = parts.reduce((a, p) => a + p.area, 0);
      samp = [];
      for (let i = 0; i < n; i++) {
        let u = rand() * tot, p = parts[0];
        for (const q of parts) { u -= q.area; if (u <= 0) { p = q; break; } }
        const t = rand() * Math.PI * 2, h = rand() - 0.5;
        let l;
        if (p.kind === 1) { const zz = rand() * 2 - 1, r = Math.sqrt(1 - zz * zz); l = [Math.cos(t) * r, zz, Math.sin(t) * r]; }
        else if (p.kind === 0) l = [Math.cos(t), h, Math.sin(t)];
        else { const f = Math.floor(rand() * 6), a = rand() - 0.5, b = rand() - 0.5, s = f % 2 ? 0.5 : -0.5; l = f < 2 ? [s, a, b] : f < 4 ? [a, s, b] : [a, b, s]; }
        samp.push({ p, l });
      }
    }
    for (let i = 0; i < n; i++) {
      const { p, l } = samp[i];
      if (p.m.isInstancedMesh) p.m.getMatrixAt(p.k, mI); else mI.copy(p.m.matrix);
      pv.set(l[0], l[1], l[2]).applyMatrix4(mI);
      out[i * 3] = pv.x; out[i * 3 + 1] = pv.y; out[i * 3 + 2] = pv.z;
    }
    return out;
  }

  // points that frame the robot (for the camera fit): the chain at a few poses along the path, and the mount
  function framePts(V) {
    const out = [];
    if (!hum) out.push(new V(PED[0] - 0.28, 0, PED[2] + 0.28), new V(PED[0] + 0.28, 0, PED[2] + 0.28), new V(PED[0] + 0.28, 0, PED[2] - 0.28));
    else { const cx = SHOULDER[0] + 0.2 * HSR; out.push(new V(cx, SHOULDER[1] + 0.3 * HSR, SHOULDER[2]), new V(cx + 0.45 * HSR, SHOULDER[1], SHOULDER[2]), new V(cx, 0, SHOULDER[2] + 0.5)); }
    for (let i = 0; i < Q.length; i += 10) { const f = arm.fk(Q[i], true); for (const p of f.pts) out.push(new V(p[0], p[1] + 0.12, p[2])); }
    return out;
  }
  return { solvePath, qAt, pose, fade, surface, framePts, keyPts, get dur() { return T0; } };
}
