/* The hero's ending: the robot that repeats the hand's task in the twin. Drawing and the precomputed joint path.
   Kinematics, retargeting and IK are in ./robot-kin.js.
   - Solid, neutral greys (light shell, dark joint caps), no marks. The base stands on a pedestal at the back right.
   - `kind` 7: Franka-like proportions; 6: UR-like proportions (URL ?arm=6).
   - The joint path is solved once, at start, for the whole ending (morph pose, the return to the path's start,
     then the task along the same dotted path), warm-started sample to sample so the joints stay continuous. */
import {
  Mesh, MeshStandardMaterial, CylinderGeometry, SphereGeometry, BoxGeometry, EdgesGeometry, LineSegments, LineBasicMaterial,
  InstancedMesh, Matrix4, Vector3, Quaternion
} from 'three';
import { M, makeArm, ik, makeHand, retarget } from './robot-kin.js';

const SC = 3.0; // arm: metres to scene units (the arm is drawn a little under life size next to the bottle)
const HSR = 4.2; // hand: the same scale as the tracked human hand
const BASE = [1.5, 0.55, -1.1]; // the arm's base, on a pedestal, back right of the bottle

export function buildRobot(scene, kind, approach) {
  const hand = makeHand(HSR);
  const rt = retarget(hand);
  const [X, Y, Z] = approach; // target orientation of the hand (columns), the tracked hand's own
  const baseM = M.mul(M.tr(BASE[0], BASE[1], BASE[2]), M.rx(-Math.PI / 2)); // robot z up -> scene y up
  const arm = makeArm(kind, SC, baseM, M.tr(rt.tcp[0], rt.tcp[1], rt.tcp[2]));
  const A = arm.A, dof = arm.dof;

  /* ---------- the joint path ---------- */
  const HZ = 60;
  let Q = [], T0 = 0;
  function solvePath(tcpAt, dur) {
    const n = Math.ceil(dur * HZ) + 1;
    Q = new Array(n);
    let q = A.rest.slice();
    const P0 = tcpAt(0);
    for (let k = 0; k < 20; k++) q = ik(arm, q, P0, X, Y, Z, 50);
    for (let i = 0; i < n; i++) { q = ik(arm, q, tcpAt(i / HZ), X, Y, Z, 10); Q[i] = q; }
    T0 = dur;
  }
  const qt = new Array(dof).fill(0);
  function qAt(t) {
    const f = Math.min(Q.length - 1, Math.max(0, t * HZ)), i = Math.min(Q.length - 2, Math.floor(f)), w = f - i;
    for (let j = 0; j < dof; j++) qt[j] = Q[i][j] + (Q[i + 1][j] - Q[i][j]) * w;
    return qt;
  }

  /* ---------- drawing ---------- */
  // materials per stage of the morph: 0 = the hand, 1..dof = the joints from the wrist back, dof + 1 = the base
  const G = dof + 2;
  const mk = (c, r) => new MeshStandardMaterial({ color: c, roughness: r, metalness: 0.05, transparent: true, opacity: 0 });
  const mats = [...Array(G)].map(() => ({ shell: mk(0xdedede, 0.42), dark: mk(0x353535, 0.5) }));
  const handMid = mk(0xb4b4b2, 0.45);
  const all = mats.flatMap((m) => [m.shell, m.dark]).concat([handMid]);
  const group = (joint) => dof - joint; // joint 0 (base axis) .. dof-1 (last axis) -> stage
  const cyl = new CylinderGeometry(1, 1, 1, 24, 1);
  const cylLo = new CylinderGeometry(1, 1, 1, 14, 1);
  const sph = new SphereGeometry(1, 18, 12);
  const sphLo = new SphereGeometry(1, 10, 8);
  const meshes = [];
  const add = (geo, mat) => { const m = new Mesh(geo, mat); m.matrixAutoUpdate = false; m.frustumCulled = false; scene.add(m); meshes.push(m); return m; };

  // pedestal: a grey block drawn with the scene's black edge lines
  const PW = 0.56, PH = BASE[1];
  const ped = new Mesh(new BoxGeometry(PW, PH, PW), mats[G - 1].shell.clone());
  ped.material.color.set(0xc9c9c7); ped.position.set(BASE[0], PH / 2, BASE[2]); scene.add(ped); meshes.push(ped);
  const pedLineMat = new LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0 });
  const pedLines = new LineSegments(new EdgesGeometry(ped.geometry), pedLineMat); pedLines.position.copy(ped.position); scene.add(pedLines);
  const baseDisk = add(cyl, mats[G - 1].dark);

  // links between the points along the chain, joint housings, round joints
  const f0 = arm.fk(A.rest, true);
  const linkMeshes = [], jointBalls = [];
  for (let s = 0; s < f0.pts.length - 1; s++) {
    linkMeshes.push(add(cyl, mats[group(f0.owner[s + 1])].shell));
    jointBalls.push(add(sph, mats[group(f0.owner[s + 1])].shell));
  }
  // housing [radius, length] (metres), shift along the axis (metres)
  const SHIFT = kind === 7 ? [0.17, 0, 0.2, 0, 0.26, 0, 0.04] : [0.0, 0.07, 0, 0, 0, 0];
  const housings = A.housing.map((_, j) => ({ body: add(cyl, mats[group(j)].shell), cap: add(cyl, mats[group(j)].dark), cap2: add(cyl, mats[group(j)].dark) }));
  // the hand: coupling, palm, phalanges (instanced), knuckles (instanced)
  const coupling = add(cyl, mats[0].dark);
  const palm = add(new BoxGeometry(1, 1, 1), mats[0].shell);
  const thumbPad = add(sph, mats[0].shell);
  const NPH = 15;
  const phal = new InstancedMesh(cylLo, handMid, NPH); phal.frustumCulled = false; scene.add(phal); meshes.push(phal);
  const knuck = new InstancedMesh(sphLo, mats[0].dark, NPH + 5); knuck.frustumCulled = false; scene.add(knuck); meshes.push(knuck);

  const mA = new Matrix4(), mB = new Matrix4(), vA = new Vector3(), vB = new Vector3(), qq = new Quaternion(), UP = new Vector3(0, 1, 0), sc = new Vector3();
  const toM4 = (m, out) => out.set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], m[12], m[13], m[14], m[15]);
  const ROTX90 = M.rx(Math.PI / 2);
  // a cylinder (three's along y) whose axis is the frame's z, centred `along` up that axis
  function onAxis(mesh, F, r, len, along) {
    const m = M.mul(M.mul(F, M.tr(0, 0, along)), ROTX90);
    toM4(m, mesh.matrix); mesh.matrix.multiply(mB.makeScale(r, len, r));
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
  const keyPts = [...Array(22)].map(() => [0, 0, 0]);
  const hp = (Fl, m) => { const p = M.pos(M.mul(Fl, m)); return p; };

  function pose(q, open) {
    const f = arm.fk(q, true);
    const R = (rm) => rm * SC;
    // base
    onAxis(baseDisk, baseM, R(0.1), R(0.03), R(0.015));
    // links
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
    // hand
    const Fl = f.flange, hs = HSR;
    onAxis(coupling, Fl, 0.036 * hs, 0.03 * hs, 0.015 * hs);
    toM4(M.mul(Fl, M.tr(0, -0.004 * hs, 0.088 * hs)), palm.matrix); palm.matrix.multiply(mB.makeScale(0.094 * hs, 0.032 * hs, 0.118 * hs));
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

  // morph-in by stage: the hand first, then the arm joint by joint back to the base (x: 0..1)
  function fade(x) {
    for (let g = 0; g < G; g++) {
      const a0 = 0.15 + g * (0.55 / G);
      const o = Math.min(1, Math.max(0, (x - a0) / 0.28));
      for (const m of [mats[g].shell, mats[g].dark]) { m.opacity = o; m.transparent = o < 1; m.depthWrite = o > 0.35; }
      if (g === 0) { handMid.opacity = o; handMid.transparent = o < 1; handMid.depthWrite = o > 0.35; }
      if (g === G - 1) { ped.material.opacity = o; ped.material.transparent = o < 1; ped.material.depthWrite = o > 0.35; pedLineMat.opacity = o * 0.5; }
    }
    const on = x > 0.001;
    for (const m of meshes) m.visible = on;
    pedLines.visible = on;
  }
  fade(0);

  // points that frame the robot (for the camera fit): the chain at a few poses along the path, and the pedestal
  function framePts(V) {
    const out = [new V(BASE[0] - PW / 2, 0, BASE[2] + PW / 2), new V(BASE[0] + PW / 2, 0, BASE[2] + PW / 2), new V(BASE[0] + PW / 2, 0, BASE[2] - PW / 2)];
    for (let i = 0; i < Q.length; i += 20) { const f = arm.fk(Q[i], true); for (const p of f.pts) out.push(new V(p[0], p[1] + 0.12, p[2])); }
    return out;
  }
  return { solvePath, qAt, pose, fade, framePts, keyPts, tcpGap: rt.gap, get dur() { return T0; } };
}
