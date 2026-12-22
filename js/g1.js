/* The humanoid for the Simulate and Train stages: the manufacturer's official humanoid model (BSD-3-Clause; the licence notice is
   in assets/g1/, the converter in tools/g1/; meshes decimated and welded there), drawn in WebGL2 on an off-screen canvas with the
   SAME oblique camera as the 2D pipeline canvas, then composited onto it. Forward kinematics from the URDF; each arm
   reaches its target hand position by cyclic coordinate descent within the URDF joint limits.
   Two passes so the 2D scene can sit between them: 'back' (body, legs, upper arms) is composited before the tabletop
   and objects, 'front' (forearms, wrists, grippers) after them.
   API (window.KLG1): ensure() -> true when assets are loaded; pose(robots); draw(ctx2d, W, H, dpr, pass). */
(function () {
  'use strict';
  var ASSETS = 'assets/g1/', S = 1.4; // S: canvas world units per metre
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function mul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function norm(a) { var l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function mmul(a, b) { var o = new Float32Array(16); for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) { var s = 0; for (var k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; }
  function m4() { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); }
  function rpyM(r, p, y, x) {
    var cr = Math.cos(r), sr = Math.sin(r), cp = Math.cos(p), sp = Math.sin(p), cy = Math.cos(y), sy = Math.sin(y);
    return new Float32Array([cy * cp, sy * cp, -sp, 0, cy * sp * sr - sy * cr, sy * sp * sr + cy * cr, cp * sr, 0, cy * sp * cr + sy * sr, sy * sp * cr - cy * sr, cp * cr, 0, x[0], x[1], x[2], 1]);
  }
  function axisM(a, q) { var c = Math.cos(q), s = Math.sin(q), t = 1 - c, x = a[0], y = a[1], z = a[2];
    return new Float32Array([t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0, t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0, t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0, 0, 0, 0, 1]); }
  function xf(M, p) { return [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]]; }
  function xv(M, v) { return [M[0] * v[0] + M[4] * v[1] + M[8] * v[2], M[1] * v[0] + M[5] * v[1] + M[9] * v[2], M[2] * v[0] + M[6] * v[1] + M[10] * v[2]]; }

  var gl = null, cv = null, prog = null, U = {}, G = null, loading = false, failed = false, waiting = [];
  var VS = '#version 300 es\nlayout(location=0) in vec3 aP;layout(location=1) in vec3 aN;uniform mat4 uVP;uniform mat4 uM;out vec3 vN;' +
    'void main(){vec4 w=uM*vec4(aP,1.);vN=mat3(uM)*aN;gl_Position=uVP*w;}';
  var FS = '#version 300 es\nprecision highp float;in vec3 vN;uniform vec3 uC;uniform vec3 uL;uniform vec3 uV;uniform float uA;out vec4 o;' +
    'void main(){vec3 N=normalize(vN);float ndv=max(dot(N,uV),0.);float lam=max(dot(N,uL),0.);float hemi=.5+.5*N.y;vec3 c=uC*(.32+.18*hemi+.62*lam);' +
    'c+=pow(1.-ndv,3.)*.12*(1.-c);vec3 H=normalize(uL+uV);c+=pow(max(dot(N,H),0.),40.)*.06;c*=mix(.7,1.,smoothstep(0.,.4,ndv));o=vec4(c*uA,uA);}';
  function init() {
    cv = document.createElement('canvas');
    gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl) { failed = true; return false; }
    function sh(t, s) { var x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; }
    prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
    ['uVP', 'uM', 'uC', 'uL', 'uV', 'uA'].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
    return true;
  }
  var CREASE = Math.cos(35 * Math.PI / 180);
  function buildVao(m, buf) { // crease-angle vertex normals: panels stay crisp, rounded parts smooth
    var P = new Float32Array(buf, m.pos, m.nv * 3), I = m.u32 ? new Uint32Array(buf, m.idx, m.nt * 3) : new Uint16Array(buf, m.idx, m.nt * 3);
    var fnA = new Float32Array(m.nt * 3), fa = new Float32Array(m.nt), i, k, around = new Array(m.nv);
    for (i = 0; i < m.nv; i++) around[i] = [];
    for (i = 0; i < m.nt; i++) {
      var a = I[i * 3], b = I[i * 3 + 1], c = I[i * 3 + 2];
      var n = cross(sub([P[b * 3], P[b * 3 + 1], P[b * 3 + 2]], [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]]), sub([P[c * 3], P[c * 3 + 1], P[c * 3 + 2]], [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]]));
      var l = Math.hypot(n[0], n[1], n[2]) || 1; fa[i] = l; fnA[i * 3] = n[0] / l; fnA[i * 3 + 1] = n[1] / l; fnA[i * 3 + 2] = n[2] / l;
      around[a].push(i); around[b].push(i); around[c].push(i);
    }
    var out = new Float32Array(m.nt * 18);
    for (i = 0; i < m.nt; i++) for (k = 0; k < 3; k++) {
      var q = I[i * 3 + k], o = (i * 3 + k) * 6, nx = 0, ny = 0, nz = 0, A = around[q];
      for (var j = 0; j < A.length; j++) {
        var f = A[j];
        if (fnA[f * 3] * fnA[i * 3] + fnA[f * 3 + 1] * fnA[i * 3 + 1] + fnA[f * 3 + 2] * fnA[i * 3 + 2] >= CREASE) { nx += fnA[f * 3] * fa[f]; ny += fnA[f * 3 + 1] * fa[f]; nz += fnA[f * 3 + 2] * fa[f]; }
      }
      var nl = Math.hypot(nx, ny, nz) || 1;
      out[o] = P[q * 3]; out[o + 1] = P[q * 3 + 1]; out[o + 2] = P[q * 3 + 2]; out[o + 3] = nx / nl; out[o + 4] = ny / nl; out[o + 5] = nz / nl;
    }
    var va = gl.createVertexArray(), bf = gl.createBuffer(); gl.bindVertexArray(va); gl.bindBuffer(gl.ARRAY_BUFFER, bf); gl.bufferData(gl.ARRAY_BUFFER, out, gl.STATIC_DRAW);
    for (i = 0; i < 2; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, i * 12); }
    return { a: va, n: out.length / 6 };
  }
  function load() {
    loading = true;
    function get(n) { return Promise.all([fetch(ASSETS + n + '.json').then(function (r) { return r.json(); }), fetch(ASSETS + n + '.bin').then(function (r) { return r.arrayBuffer(); })]); }
    // phones (the canvas is under about 520 px wide): only the light model (about a quarter of the triangles, 0.36 MB
    // instead of 1.8 MB) is fetched and drawn for every stage; it has the same joint tree and links
    var loOnly = window.matchMedia && matchMedia('(max-width: 600px)').matches;
    Promise.all(loOnly ? [get('g1lo')] : [get('g1'), get('g1lo')]).then(function (rs) {
      var lo = rs[rs.length - 1];
      var man = rs[0][0], vaosLo = lo[0].meshes.map(function (m) { return buildVao(m, lo[1]); });
      var vaos = loOnly ? vaosLo : man.meshes.map(function (m) { return buildVao(m, rs[0][1]); });
      var J = {}, kids = {};
      man.joints.forEach(function (j) { J[j.name] = j; (kids[j.parent] = kids[j.parent] || []).push(j); j.T0 = rpyM(j.rpy[0], j.rpy[1], j.rpy[2], j.xyz); });
      Object.keys(man.links).forEach(function (n) {
        var l = man.links[n]; l.V = rpyM(l.rpy[0], l.rpy[1], l.rpy[2], l.xyz);
        var g = 0.3 * l.rgba[0] + 0.59 * l.rgba[1] + 0.11 * l.rgba[2]; l.col = g > 0.45 ? [0.82, 0.82, 0.8] : [0.24, 0.24, 0.24];
        l.front = /elbow_link|wrist|dex1|rubber/.test(n); // forearm, wrist and gripper go in front of the objects
      });
      G = { man: man, vaos: vaos, vaosLo: vaosLo, J: J, kids: kids };
      prepare();
      waiting.forEach(function (f) { f(); });
    }).catch(function (e) { failed = true; console.error('G1 assets', e); });
  }
  function ensure() { if (G) return true; if (failed) return false; if (!gl && !init()) return false; if (!loading) load(); return false; }

  function fk(q) {
    var L = {}, st = [['pelvis', m4()]];
    while (st.length) {
      var e = st.pop(); L[e[0]] = e[1];
      (G.kids[e[0]] || []).forEach(function (j) {
        var v = q[j.name] || 0, T = mmul(e[1], j.T0);
        if (j.type === 'revolute') T = mmul(T, axisM(j.axis, v));
        else if (j.type === 'prismatic') { var Tp = m4(); Tp[12] = j.axis[0] * v; Tp[13] = j.axis[1] * v; Tp[14] = j.axis[2] * v; T = mmul(T, Tp); }
        st.push([j.child, T]);
      });
    }
    return L;
  }
  /* ---- fast kinematic chains (preallocated 4x4s, no per-step allocation): waist, the two arms from the torso, the two legs ---- */
  function mm(o, a, b) { for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; }
  var SC1 = new Float64Array(16);
  function rotAx(o, ax, q) { var c = Math.cos(q), s = Math.sin(q), t = 1 - c, x = ax[0], y = ax[1], z = ax[2];
    o[0] = t * x * x + c; o[1] = t * x * y + s * z; o[2] = t * x * z - s * y; o[3] = 0; o[4] = t * x * y - s * z; o[5] = t * y * y + c; o[6] = t * y * z + s * x; o[7] = 0;
    o[8] = t * x * z + s * y; o[9] = t * y * z - s * x; o[10] = t * z * z + c; o[11] = 0; o[12] = o[13] = o[14] = 0; o[15] = 1; }
  function mkChain(from, to) {
    var js = [], n = to;
    while (n !== from) { var j = G.into[n]; js.unshift(j); n = j.parent; }
    var F = [], A = [], i; for (i = 0; i <= js.length; i++) F.push(new Float64Array(16)); for (i = 0; i < js.length; i++) A.push(new Float64Array(16));
    return { joints: js, T0: js.map(function (j) { return Float64Array.from(j.T0); }), F: F, A: A };
  }
  function frames(ch, q, from) {
    for (var i = from; i < ch.joints.length; i++) {
      var j = ch.joints[i]; mm(ch.A[i], ch.F[i], ch.T0[i]);
      if (j.type === 'revolute') { rotAx(SC1, j.axis, q[j.name] || 0); mm(ch.F[i + 1], ch.A[i], SC1); } else ch.F[i + 1].set(ch.A[i]);
    }
  }
  function ident(F) { F.fill(0); F[0] = F[5] = F[10] = F[15] = 1; }
  function prepare() {
    G.into = {}; G.man.joints.forEach(function (j) { G.into[j.child] = j; });
    G.waist = mkChain('pelvis', 'torso_link');
    G.arm = { left: mkChain('torso_link', 'left_dex1_base_link'), right: mkChain('torso_link', 'right_dex1_base_link') };
    G.leg = { left: mkChain('pelvis', 'left_ankle_roll_link'), right: mkChain('pelvis', 'right_ankle_roll_link') };
  }
  // working ranges that keep the arms human: elbow 0 is a right angle, 1.55 straight, upper arms away from the torso, little shoulder twist
  // the G1's own joint ranges (URDF) with a margin, narrowed where a person's arm would not go: the elbow never past straight
  // (1.57 is straight, 0 a right angle), little shoulder twist, the upper arm out from the body at most ~70 degrees, no wrist flips
  var LIM = { left_shoulder_pitch_joint: [-2.9, 0.9], right_shoulder_pitch_joint: [-2.9, 0.9],
    left_shoulder_roll_joint: [-0.2, 1.2], right_shoulder_roll_joint: [-1.2, 0.2],
    left_shoulder_yaw_joint: [-1.2, 1.2], right_shoulder_yaw_joint: [-1.2, 1.2],
    left_elbow_joint: [-0.95, 1.5], right_elbow_joint: [-0.95, 1.5],
    left_wrist_roll_joint: [-1.0, 1.0], right_wrist_roll_joint: [-1.0, 1.0],
    left_wrist_pitch_joint: [-1.0, 1.0], right_wrist_pitch_joint: [-1.0, 1.0],
    left_wrist_yaw_joint: [-0.5, 0.5], right_wrist_yaw_joint: [-0.5, 0.5] }; // pitch: the elbow stays about level with the shoulder at most
  var TIP = [0.07, 0, 0], SOLE = [0, 0, -0.035];
  function pt(M, p) { return [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]]; }
  // cyclic coordinate descent over the first n joints of a chain, the point `off` of the last link going to `target` (root frame)
  function ccd(ch, q, idx, off, target, iters) {
    var last = ch.F[ch.joints.length];
    for (var it = 0; it < iters; it++) for (var m = idx.length - 1; m >= 0; m--) {
      var k = idx[m], j = ch.joints[k], A = ch.A[k], p = [A[12], A[13], A[14]];
      var ax = norm([A[0] * j.axis[0] + A[4] * j.axis[1] + A[8] * j.axis[2], A[1] * j.axis[0] + A[5] * j.axis[1] + A[9] * j.axis[2], A[2] * j.axis[0] + A[6] * j.axis[1] + A[10] * j.axis[2]]);
      var e = pt(last, off), u = sub(e, p), v = sub(target, p); u = sub(u, mul(ax, dot(u, ax))); v = sub(v, mul(ax, dot(v, ax)));
      if (Math.hypot(u[0], u[1], u[2]) < 1e-5 || Math.hypot(v[0], v[1], v[2]) < 1e-5) continue;
      var ang = Math.atan2(dot(ax, cross(u, v)), dot(u, v));
      var lm = LIM[j.name] || [j.lo, j.hi]; q[j.name] = Math.max(lm[0], Math.min(lm[1], (q[j.name] || 0) + ang * 0.8));
      frames(ch, q, k);
    }
  }
  // turn one joint k so the chain's last-link x axis (the gripper's pointing direction) moves toward dir (root frame)
  function aim(ch, q, k, dir) {
    var last = ch.F[ch.joints.length], j = ch.joints[k], A = ch.A[k];
    var ax = norm([A[0] * j.axis[0] + A[4] * j.axis[1] + A[8] * j.axis[2], A[1] * j.axis[0] + A[5] * j.axis[1] + A[9] * j.axis[2], A[2] * j.axis[0] + A[6] * j.axis[1] + A[10] * j.axis[2]]);
    var u = [last[0], last[1], last[2]], v = dir; u = sub(u, mul(ax, dot(u, ax))); v = sub(v, mul(ax, dot(v, ax)));
    if (Math.hypot(u[0], u[1], u[2]) < 1e-5 || Math.hypot(v[0], v[1], v[2]) < 1e-5) return;
    var ang = Math.atan2(dot(ax, cross(u, v)), dot(u, v)), lm = LIM[j.name] || [j.lo, j.hi];
    q[j.name] = Math.max(lm[0], Math.min(lm[1], (q[j.name] || 0) + ang)); frames(ch, q, k);
  }
  // like ccd, but the moving point is read back by getP after every joint change
  function reachP(ch, q, idx, getP, target) {
    for (var m = idx.length - 1; m >= 0; m--) {
      var k = idx[m], j = ch.joints[k], A = ch.A[k], p = [A[12], A[13], A[14]];
      var ax = norm([A[0] * j.axis[0] + A[4] * j.axis[1] + A[8] * j.axis[2], A[1] * j.axis[0] + A[5] * j.axis[1] + A[9] * j.axis[2], A[2] * j.axis[0] + A[6] * j.axis[1] + A[10] * j.axis[2]]);
      var u = sub(getP(), p), v = sub(target, p); u = sub(u, mul(ax, dot(u, ax))); v = sub(v, mul(ax, dot(v, ax)));
      if (Math.hypot(u[0], u[1], u[2]) < 1e-6 || Math.hypot(v[0], v[1], v[2]) < 1e-6) continue;
      var lm = LIM[j.name] || [j.lo, j.hi]; q[j.name] = Math.max(lm[0], Math.min(lm[1], (q[j.name] || 0) + Math.atan2(dot(ax, cross(u, v)), dot(u, v))));
      frames(ch, q, k);
    }
  }
  function org(M) { return [M[12], M[13], M[14]]; }
  function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }
  // the arm as a person holds it at a table: two-bone IK with the elbow put on its swivel circle as near as it can be to a point
  // below, a little outside and a little behind the shoulder (so the elbow hangs down and slightly out, the upper arm near the
  // body); shoulder pitch and roll aim the upper arm at that elbow, shoulder yaw and the elbow bend put the wrist on its mark,
  // and the wrist lines the gripper up with the forearm, or with the cloth while grasping (dw)
  // turn one joint k so the last link's axis column c (0 x, 1 y, 2 z) moves toward dir (root frame)
  function aimCol(ch, q, k, c, dir) {
    var last = ch.F[ch.joints.length], j = ch.joints[k], A = ch.A[k];
    var ax = norm([A[0] * j.axis[0] + A[4] * j.axis[1] + A[8] * j.axis[2], A[1] * j.axis[0] + A[5] * j.axis[1] + A[9] * j.axis[2], A[2] * j.axis[0] + A[6] * j.axis[1] + A[10] * j.axis[2]]);
    var u = [last[c * 4], last[c * 4 + 1], last[c * 4 + 2]], v = dir; u = sub(u, mul(ax, dot(u, ax))); v = sub(v, mul(ax, dot(v, ax)));
    if (Math.hypot(u[0], u[1], u[2]) < 1e-5 || Math.hypot(v[0], v[1], v[2]) < 1e-5) return;
    var ang = Math.atan2(dot(ax, cross(u, v)), dot(u, v)), lm = LIM[j.name] || [j.lo, j.hi];
    q[j.name] = Math.max(lm[0], Math.min(lm[1], (q[j.name] || 0) + ang)); frames(ch, q, k);
  }
  function armIK(ch, q, sd, sg, tg, dw, pu) {
    if (ch.wp === undefined) ch.joints.forEach(function (jj, ii) { if (/wrist_pitch/.test(jj.name)) ch.wp = ii; if (/wrist_roll/.test(jj.name)) ch.wr = ii; if (/wrist_yaw/.test(jj.name)) ch.wy = ii; });
    var J = ch.joints.length, wq = ['_wrist_roll_joint', '_wrist_pitch_joint', '_wrist_yaw_joint'], k;
    for (k = 0; k < 3; k++) q[sd + wq[k]] = (q[sd + wq[k]] || 0) * (pu > 0 || (dw > 0 && k === 1) ? 1 : 0.85); // wrist back toward straight unless it is lining up a grasp or held level under the cloth
    q[sd + '_shoulder_yaw_joint'] = (q[sd + '_shoulder_yaw_joint'] || 0) * 0.8; // comfort: twist eased back toward neutral every frame, so the solve starts untwisted
    frames(ch, q, 0);
    var elb = function () { return org(ch.A[3]); }, wri = function () { return org(ch.A[ch.wp]); }, tip = function () { return pt(ch.F[J], TIP); };
    var Sh = org(ch.A[0]), pu_ = pu > 0 ? pu : 0, pole = norm([-0.35 - 0.15 * pu_, (0.4 + 0.6 * pu_) * sg, -1 + 0.6 * pu_]); // supporting: the elbow out to the side, so the forearm runs level under the cloth
    function twoBone(endP, T, iters) { // elbow on the swivel circle nearest the pole, then the end point onto T
      var L1 = dist(Sh, elb()), L2 = dist(elb(), endP()), u = sub(T, Sh), d = Math.hypot(u[0], u[1], u[2]) || 1e-6, un = mul(u, 1 / d);
      d = Math.max(Math.abs(L1 - L2) + 1e-3, Math.min(L1 + L2 - 1e-3, d));
      var a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), rr = Math.sqrt(Math.max(0, L1 * L1 - a * a));
      var pp = sub(pole, mul(un, dot(pole, un))); pp = Math.hypot(pp[0], pp[1], pp[2]) > 1e-6 ? norm(pp) : [0, 0, -1];
      var E = add(add(Sh, mul(un, a)), mul(pp, rr));
      for (var it = 0; it < iters; it++) { reachP(ch, q, [0, 1], elb, E); reachP(ch, q, [2, 3], endP, T); }
    }
    if (!(dw > 0) && !(pu > 0)) frames(ch, q, 4);
    twoBone(tip, tg, 6); // the hand in line with the forearm: elbow to finger tip is one bone
    if (dw > 0) { // lining up a grasp: the gripper tilted from the forearm line toward forward-and-down, the wrist placed behind the tip along it
      var LT = dist(wri(), tip()), sd0 = norm(sub(tip(), elb())), gd = norm(add(mul(sd0, 1 - dw), mul(norm([1, 0, -0.5]), dw)));
      twoBone(wri, sub(tg, mul(gd, LT)), 6); aim(ch, q, ch.wp, gd); // pitch only: no wrist roll, the gripper stays square to the forearm
    }
    if (pu > 0) { // supporting: the gripper held level, pointing forward and a little in across the body, fingers side by side and their flat
      // side up, like an open hand turned palm up under the cloth; the wrist placed behind the tip along that line
      var LS = dist(wri(), tip()), f0 = norm(sub(tip(), elb())), gp = norm(add(mul(f0, 1 - pu), mul(norm([1, -0.25 * sg, 0]), pu)));
      twoBone(wri, sub(tg, mul(gp, LS)), 6);
      var lev = function () { for (var rp = 0; rp < 2; rp++) { aimCol(ch, q, ch.wp, 0, gp); aimCol(ch, q, ch.wy, 0, gp); aimCol(ch, q, ch.wr, 2, [0, 0, 1]); } };
      lev(); twoBone(tip, tg, 3); lev(); twoBone(tip, tg, 2); lev(); // the arm's final reach turns the forearm: level the hand again after it
    }
    if (dw > 0) twoBone(tip, tg, 4); // the tip back on its mark with the wrist as set
  }
  function fk(q) { // all links, for drawing
    var L = {}, st = [['pelvis', m4()]];
    while (st.length) {
      var e = st.pop(); L[e[0]] = e[1];
      (G.kids[e[0]] || []).forEach(function (j) {
        var v = q[j.name] || 0, T = mmul(e[1], j.T0);
        if (j.type === 'revolute') T = mmul(T, axisM(j.axis, v));
        else if (j.type === 'prismatic') { var Tp = m4(); Tp[12] = j.axis[0] * v; Tp[13] = j.axis[1] * v; Tp[14] = j.axis[2] * v; T = mmul(T, Tp); }
        st.push([j.child, T]);
      });
    }
    return L;
  }
  // URDF (x forward, y left, z up) -> canvas world (x right, y up, z into the scene); the robot faces the viewer (-z)
  function rootM(bx, by, bz) { return new Float32Array([0, 0, -S, 0, S, 0, 0, 0, 0, S, 0, 0, bx, by, bz, 1]); }
  function toRoot(R, w) { return [-(w[2] - R[14]) / S, (w[0] - R[12]) / S, (w[1] - R[13]) / S]; }
  var POSE = { left_hip_pitch_joint: -0.22, right_hip_pitch_joint: -0.22, left_knee_joint: 0.44, right_knee_joint: 0.44, left_ankle_pitch_joint: -0.22, right_ankle_pitch_joint: -0.22,
    left_shoulder_roll_joint: 0.2, right_shoulder_roll_joint: -0.2, left_elbow_joint: 0.9, right_elbow_joint: 0.9 };
  var state = {}, list = [], STEP_T = 0.4, STEP_LEN = 0.24, STEP_LIFT = 0.06, TRIG = 0.09;
  function sm(e) { e = Math.max(0, Math.min(1, e)); return e * e * (3 - 2 * e); }
  /* robots: [{ key, bx, bz, floor (y of the floor, canvas units), walk (take steps to follow bx; else the feet stay planted),
     iters, A, B (hand targets, viewer's left / right), closed, v:{ox,oy,S}, clip:{x,y,w,h}, alpha, lod }] */
  function pose(robots) {
    list = [];
    robots.forEach(function (r) {
      if (r.reset) delete state[r.key]; // a new run starts at its start pose (the scene is faded out when this happens)
      var st = state[r.key], k;
      if (!st) { // standing pose, pelvis height so the soles touch the floor
        st = state[r.key] = { q: Object.assign({}, POSE), px: r.bx, lean: 0, a0: {} };
        ident(G.waist.F[0]); frames(G.waist, st.q, 0);
        var L0 = fk(st.q); st.dy = -xf(L0.left_ankle_roll_link, SOLE)[2] * S;
        ['left', 'right'].forEach(function (sd) { st.a0[sd] = xf(L0[sd + '_ankle_roll_link'], SOLE); });
        st.fx = { left: r.bx + st.a0.left[1] * S, right: r.bx + st.a0.right[1] * S }; st.sw = null;
      }
      var q = st.q, dt = 1 / 60;
      // feet: planted, or stepping so that the pelvis can follow the desired base position
      if (r.walk) {
        if (!st.sw) {
          var cen = (st.fx.left + st.fx.right) / 2, d = r.bx - cen;
          if (st.pend) { st.sw = st.pend; st.pend = null; }
          else if (Math.abs(d) > TRIG) { // a stride of two steps that ends with the feet side by side, centred a little ahead of where the base is going
            var dir = d > 0 ? 1 : -1, w0 = st.a0.left[1] * S - st.a0.right[1] * S, tgt = cen + dir * Math.min(Math.abs(d), STEP_LEN); // ends where the base is going, so the robot does not stop short of it
            var lead = (st.fx.left - st.fx.right) * dir > 0 ? 'left' : 'right', trail = lead === 'left' ? 'right' : 'left', fin = { left: tgt + w0 / 2, right: tgt - w0 / 2 };
            var fast = Math.abs(d) > 0.35; /* quicker steps while far behind */ st.sw = { f: lead, x0: st.fx[lead], x1: fin[lead], s: 0, fast: fast }; st.pend = { f: trail, x0: st.fx[trail], x1: fin[trail], s: 0, fast: fast };
          }
        } else {
          st.sw.s += dt / (STEP_T * (st.sw.fast ? 0.7 : 1)); var e = sm(sm(st.sw.s)); st.fx[st.sw.f] = st.sw.x0 + (st.sw.x1 - st.sw.x0) * e;
          if (st.sw.s >= 1) st.sw = null;
        }
        var cx = (st.fx.left + st.fx.right) / 2 - (st.a0.left[1] + st.a0.right[1]) * S / 2, sh = 0;
        if (st.sw) { var stf = st.sw.f === 'left' ? st.fx.right : st.fx.left; sh = (stf - (st.fx.left + st.fx.right) / 2) * 0.5 * Math.sin(Math.PI * Math.min(1, st.sw.s)); } // weight over the planted foot while the other swings
        st.sh = (st.sh || 0) + (sh - (st.sh || 0)) * 0.12;
        st.px += (cx + st.sh - st.px) * 0.07; st.bob = (st.bob || 0) + ((st.sw ? -0.012 * Math.sin(Math.PI * Math.min(1, st.sw.s)) : 0) - (st.bob || 0)) * 0.15;
      } else st.px = r.bx;
      st.lb = (st.lb || 0) + ((r.lean || 0) - (st.lb || 0)) * 0.08; // a lean asked for by the script (Simulate's wipe), eased in and out
      var R = rootM(st.px, r.floor + st.dy + (st.bob || 0), r.bz), mc = !st.warm ? 40 : 1;
      st.warm = true;
      for (var tr = 0; tr < mc; tr++) {
        q.waist_pitch_joint = st.lean + (st.lb || 0); q.waist_roll_joint = r.walk ? -(st.sh || 0) * 0.9 : 0; ident(G.waist.F[0]); frames(G.waist, q, 0);
        var TM = G.waist.F[G.waist.joints.length], err = 0;
        [['left', r.B, r.restB], ['right', r.A, r.restA]].forEach(function (sa) {
          var ch = G.arm[sa[0]], tg = toRoot(R, sa[1]), rw = sa[2] || 0, sd = sa[0], sg = sd === 'left' ? 1 : -1, dw = (sd === 'left' ? r.downB : r.downA) || 0, pu = (sd === 'left' ? r.upB : r.upA) || 0;
          ch.F[0].set(TM); armIK(ch, q, sd, sg, tg, dw, pu);
          var tp = pt(ch.F[ch.joints.length], TIP), ee = Math.hypot(tp[0] - tg[0], tp[1] - tg[1], tp[2] - tg[2]) * S; err = Math.max(err, ee * (1 - rw)); (st.eraw || (st.eraw = {}))[sd] = ee; // a resting hand never makes the robot bend
        });
        st.lean = Math.max(0, Math.min(0.14, st.lean + (err > 0.045 ? 0.012 : err < 0.025 ? -0.02 : 0))); // a small bend only when a working hand truly cannot reach; upright otherwise
        if (r.walk) ['left', 'right'].forEach(function (sd) {
          var ch = G.leg[sd], lift = st.sw && st.sw.f === sd ? STEP_LIFT * Math.sin(Math.PI * Math.min(1, st.sw.s)) : 0;
          var a = st.a0[sd], tg = [a[0], (st.fx[sd] - st.px) / S, a[2] + lift / S];
          ident(ch.F[0]); frames(ch, q, 0);
          ccd(ch, q, [0, 1, 3], SOLE, tg, 6);
          q[sd + '_ankle_pitch_joint'] = -(q[sd + '_hip_pitch_joint'] + q[sd + '_knee_joint']); q[sd + '_ankle_roll_joint'] = -q[sd + '_hip_roll_joint'];
        });
      }
      // grippers: closed while holding and while the hand rests; open only on the way to a grasp
      var gl_ = r.closedB || (r.restB || 0) > 0.5 ? 0.004 : 0.02, gr_ = r.closedA || (r.restA || 0) > 0.5 ? 0.004 : 0.02;
      q.left_dex1_finger_joint_1 = q.left_dex1_finger_joint_2 = gl_; q.right_dex1_finger_joint_1 = q.right_dex1_finger_joint_2 = gr_;
      var qs = st.qs || (st.qs = Object.assign({}, q)), KS = st.warm2 ? 0.4 : 1; st.warm2 = true; // what is drawn follows the solved pose through a low-pass, so nothing snaps
      for (var qn in q) {
        if (qs[qn] === undefined || /hip|knee|ankle/.test(qn) || KS === 1) { qs[qn] = q[qn]; continue; } // legs unfiltered: a planted foot stays put under the moving pelvis
        var dq = (q[qn] - qs[qn]) * KS; if (/shoulder|elbow|wrist/.test(qn)) dq = Math.max(-0.05, Math.min(0.05, dq)); qs[qn] += dq; // arm joints eased and held to 3 rad/s, so the arm never pops between solutions
      }
      var L = fk(qs), parts = [];
      var W_ = function (n, p) { return xf(R, xf(L[n], p)); };
      st.tipA = W_('right_dex1_base_link', TIP); st.tipB = W_('left_dex1_base_link', TIP); // where the finger tips really are (the held cloth corner follows these)
      st.caps = [[W_('torso_link', [0.02, 0, 0.1]), W_('torso_link', [0.02, 0, 0.36]), 0.12 * S]]; // capsules the cloth cannot pass through: chest, upper arms, forearms
      st.grip = ['right', 'left'].map(function (sd) { return [W_(sd + '_wrist_yaw_link', [0, 0, 0]), W_(sd + '_dex1_base_link', TIP), W_(sd + '_elbow_link', [0, 0, 0])]; }); // each hand: wrist, finger tip, elbow (A, B)
      ['left', 'right'].forEach(function (sd) { st.caps.push([W_(sd + '_shoulder_roll_link', [0, 0, 0]), W_(sd + '_elbow_link', [0, 0, 0]), 0.05 * S], [W_(sd + '_elbow_link', [0, 0, 0]), W_(sd + '_wrist_yaw_link', [0, 0, 0]), 0.042 * S]); });
      Object.keys(G.man.links).forEach(function (n) { if (L[n] && n !== 'logo_link') parts.push({ n: n, l: G.man.links[n], M: mmul(R, mmul(L[n], G.man.links[n].V)) }); });
      list.push({ r: r, parts: parts, err: err });
    });
  }
  var KX = 0.42, KY = 0.3, DD = 6, LIGHT = norm([-0.4, 0.9, -0.5]);
  function vp(v, W, H) { // the 2D canvas's oblique projection as a GL matrix over the whole W x H (CSS px) canvas
    var sx = 2 * v.S / W, sy = 2 * v.S / H;
    return new Float32Array([sx, 0, -KX / DD, 0, 0, sy, -KY / DD, 0, sx * KX, sy * KY, 1 / DD, 0, 2 * v.ox / W - 1, 1 - 2 * v.oy / H, 0, 1]);
  }
  var VIEW = norm([KX, KY, -1]);
  function draw(ctx, W, H, dpr, pass) {
    if (!G || !list.length) return;
    var pw = Math.round(W * dpr), ph = Math.round(H * dpr);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    gl.viewport(0, 0, pw, ph); gl.disable(gl.SCISSOR_TEST); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(prog); gl.enable(gl.SCISSOR_TEST); gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CW);
    gl.uniform3fv(U.uL, LIGHT); gl.uniform3fv(U.uV, VIEW);
    var any = false;
    list.forEach(function (e) {
      var r = e.r, c = r.clip;
      gl.scissor(Math.floor(c.x * dpr), Math.floor((H - c.y - c.h) * dpr), Math.ceil(c.w * dpr), Math.ceil(c.h * dpr));
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(U.uVP, false, vp(r.v, W, H)); gl.uniform1f(U.uA, r.alpha);
      var set = r.lod ? G.vaosLo : G.vaos;
      e.parts.forEach(function (p) {
        if (p.l.front !== (pass === 'front')) return;
        any = true;
        gl.uniform3fv(U.uC, p.l.col); gl.uniformMatrix4fv(U.uM, false, p.M);
        var m = set[p.l.mesh]; gl.bindVertexArray(m.a); gl.drawArrays(gl.TRIANGLES, 0, m.n);
      });
    });
    if (any) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(cv, 0, 0); ctx.restore(); }
  }
  function probe() { // world positions (canvas units) of a few links per robot, for checking poses
    return list.map(function (e) { var o = { key: e.r.key, err: e.err, A: e.r.A, B: e.r.B, closed: e.r.closed };
      e.parts.forEach(function (p) { if (/^(head_link|torso_link|pelvis|left_dex1_base_link|right_dex1_base_link|left_ankle_roll_link|right_ankle_roll_link|left_elbow_link|right_elbow_link|left_wrist_yaw_link|right_wrist_yaw_link|left_shoulder_roll_link|right_shoulder_roll_link)$/.test(p.n)) o[p.n] = [p.M[12], p.M[13], p.M[14]]; });
      var st = state[e.r.key]; if (st) { o.lean = st.lean; o.eraw = st.eraw; o.sw = st.sw ? st.sw.f : null; o.q = st.qs; } return o; });
  }
  function contact(k) { var st = state[k]; return st && st.tipA ? { A: st.tipA, B: st.tipB, caps: st.caps, grip: st.grip } : null; }
  window.KLG1 = { contact: contact, probe: probe, px: function (k, d) { return state[k] ? state[k].px : d; }, failed: function () { return failed; }, onReady: function (f) { waiting.push(f); }, ensure: ensure, pose: pose, draw: draw, state: state, errors: function () { return list.map(function (e) { return e.err; }); }, S: S };
})();
