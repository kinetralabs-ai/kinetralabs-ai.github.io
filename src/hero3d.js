/* Kinetra Labs hero: the brand ribbon + orbiting orb in three.js.
   Source file. The site loads the bundled build at js/hero.js (see README "Rebuild the 3D hero").
   - Ribbon follows the logo curve, twists in 3D, draws itself in once on load.
   - Pointer tilts the ribbon through a damped spring; fast moves send a wave along it.
   - Tap / click kicks the orb; a spring pulls it back to its orbit (simple physics).
   - Scrolling turns the ribbon and moves the camera back.
   - prefers-reduced-motion: one still frame. No WebGL: the static SVG logo stays.
*/
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, BufferGeometry, BufferAttribute,
  Mesh, ShaderMaterial, Points, Line, Vector3, Color, AdditiveBlending, DoubleSide,
  SphereGeometry, Sprite, SpriteMaterial, CanvasTexture, SRGBColorSpace
} from 'three';

const canvas = document.getElementById('hero-canvas');
const hero = document.querySelector('.hero');
const reduceMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
let reduce = reduceMQ.matches;
const small = window.matchMedia('(max-width: 800px), (pointer: coarse)').matches;

let renderer;
try {
  renderer = new WebGLRenderer({ canvas, antialias: !small, alpha: true, powerPreference: 'high-performance' });
} catch (e) {
  renderer = null;
}

if (renderer && canvas && hero) init();

function init() {
  document.documentElement.classList.add('webgl');
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = SRGBColorSpace;

  const scene = new Scene();
  const camera = new PerspectiveCamera(38, 1, 0.1, 50);
  camera.position.set(0, 0, 7);

  const rig = new Group();       // layout (position/scale per viewport)
  const spin = new Group();      // pointer + scroll rotation
  rig.add(spin);
  scene.add(rig);

  /* ---------- ribbon centre line from the logo path ---------- */
  // centre line of the brand mark (traced from the brand board), 64 x 40 units, starting at the orb end
  const segs = [
    [[56, 5], [44, 6], [36, 12], [30, 17]],
    [[30, 17], [22, 24], [12, 36], [5, 33]],
    [[5, 33], [0, 30], [4, 20], [12, 15]],
    [[12, 15], [20, 10], [28, 13], [34, 18]],
    [[34, 18], [42, 25], [52, 34], [61, 33]]
  ];
  const raw = [];
  for (const s of segs) {
    for (let i = 0; i < 160; i++) {
      const t = i / 160, u = 1 - t;
      const x = u * u * u * s[0][0] + 3 * u * u * t * s[1][0] + 3 * u * t * t * s[2][0] + t * t * t * s[3][0];
      const y = u * u * u * s[0][1] + 3 * u * u * t * s[1][1] + 3 * u * t * t * s[2][1] + t * t * t * s[3][1];
      raw.push([(x - 32) / 14, -(y - 20) / 14]);
    }
  }
  raw.push([(61 - 32) / 14, -(33 - 20) / 14]);
  // resample by arc length
  const cum = [0];
  for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
  const total = cum[cum.length - 1];
  const M = small ? 320 : 520;
  const C = [];
  for (let i = 0, j = 0; i < M; i++) {
    const target = (i / (M - 1)) * total;
    while (j < cum.length - 2 && cum[j + 1] < target) j++;
    const f = (target - cum[j]) / (cum[j + 1] - cum[j] || 1);
    const s = i / (M - 1);
    const x = raw[j][0] + (raw[j + 1][0] - raw[j][0]) * f;
    const y = raw[j][1] + (raw[j + 1][1] - raw[j][1]) * f;
    const z = 0.42 * (1 - 2 * s) + 0.16 * Math.sin(Math.PI * 2 * s);
    C.push(new Vector3(x, y, z));
  }

  /* ---------- ribbon geometry: two rows, twisting frame ---------- */
  const pos = new Float32Array(M * 2 * 3), nor = new Float32Array(M * 2 * 3);
  const aS = new Float32Array(M * 2), aV = new Float32Array(M * 2);
  const Z = new Vector3(0, 0, 1), T = new Vector3(), N0 = new Vector3(), B = new Vector3(), Wd = new Vector3(), Nn = new Vector3();
  for (let i = 0; i < M; i++) {
    const s = i / (M - 1);
    const a = C[Math.max(0, i - 1)], b = C[Math.min(M - 1, i + 1)];
    T.subVectors(b, a).normalize();
    N0.crossVectors(Z, T).normalize();
    B.crossVectors(T, N0).normalize();
    const twist = 0.35 + 1.25 * Math.sin(Math.PI * s * 1.6 + 0.3);
    Wd.copy(N0).multiplyScalar(Math.cos(twist)).addScaledVector(B, Math.sin(twist));
    Nn.crossVectors(T, Wd).normalize();
    const w = 0.5 * Math.pow(Math.min(1, s / 0.3), 1.2) * Math.pow(Math.min(1, (1 - s) / 0.12), 0.7) * (0.45 + 0.55 * Math.abs(Math.sin(Math.atan2(T.y, T.x) + 0.85))) + 0.035;
    for (let k = 0; k < 2; k++) {
      const sign = k ? 1 : -1, o = (i * 2 + k);
      pos[o * 3] = C[i].x + Wd.x * w * 0.5 * sign;
      pos[o * 3 + 1] = C[i].y + Wd.y * w * 0.5 * sign;
      pos[o * 3 + 2] = C[i].z + Wd.z * w * 0.5 * sign;
      nor[o * 3] = Nn.x; nor[o * 3 + 1] = Nn.y; nor[o * 3 + 2] = Nn.z;
      aS[o] = s; aV[o] = sign;
    }
  }
  const idx = new Uint16Array((M - 1) * 6);
  for (let i = 0; i < M - 1; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3, o = i * 6;
    idx[o] = a; idx[o + 1] = c; idx[o + 2] = b; idx[o + 3] = b; idx[o + 4] = c; idx[o + 5] = d;
  }
  const rg = new BufferGeometry();
  rg.setAttribute('position', new BufferAttribute(pos, 3));
  rg.setAttribute('normal', new BufferAttribute(nor, 3));
  rg.setAttribute('aS', new BufferAttribute(aS, 1));
  rg.setAttribute('aV', new BufferAttribute(aV, 1));
  rg.setIndex(new BufferAttribute(idx, 1));

  const ribbonMat = new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uPulse: { value: 0 }, uDraw: { value: reduce ? 1 : 0 },
      uA: { value: new Color('#b1abf6') }, uB: { value: new Color('#f2f0ff') }
    },
    vertexShader: /* glsl */`
      uniform float uTime; uniform float uPulse;
      attribute float aS; attribute float aV;
      varying float vS; varying float vV; varying vec3 vN; varying vec3 vView;
      void main() {
        vec3 p = position;
        float wave = sin(aS * 26.0 - uTime * 6.0) * uPulse;
        p += normal * wave * 0.09 * smoothstep(0.0, 0.15, aS) * smoothstep(1.0, 0.85, aS);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vView = -mv.xyz; vN = normalMatrix * normal; vS = aS; vV = aV;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uDraw; uniform vec3 uA; uniform vec3 uB;
      varying float vS; varying float vV; varying vec3 vN; varying vec3 vView;
      void main() {
        if (vS > uDraw) discard;
        vec3 n = normalize(vN); vec3 v = normalize(vView);
        if (!gl_FrontFacing) n = -n;
        float ndv = abs(dot(n, v));
        float fres = pow(1.0 - ndv, 2.2);
        vec3 col = mix(uA, uB, smoothstep(0.05, 0.95, vS));
        float edge = pow(abs(vV), 8.0);
        vec3 L = normalize(vec3(-0.4, 0.7, 0.6));
        float spec = pow(max(0.0, dot(reflect(-v, n), L)), 18.0);
        float sheen = smoothstep(0.94, 1.0, 0.5 + 0.5 * sin(vS * 9.0 - uTime * 1.1));
        float head = smoothstep(uDraw - 0.04, uDraw, vS) * step(uDraw, 0.999);
        float satin = 0.5 + 0.5 * sin(vV * 2.5 + vS * 10.0 + ndv * 3.0);
        vec3 base = mix(col, vec3(1.0), 0.25 + 0.35 * fres);
        vec3 c = base * (0.8 + 0.2 * satin) + vec3(1.0) * (edge * 0.25 + sheen * 0.18 + spec * 0.45 + head);
        float alpha = 0.88 * smoothstep(0.0, 0.02, vS) * smoothstep(1.0, 0.98, vS);
        gl_FragColor = vec4(min(c, vec3(1.0)), alpha);
      }`,
    transparent: true, depthWrite: false, side: DoubleSide
  });
  const ribbon = new Mesh(rg, ribbonMat);
  spin.add(ribbon);

  /* ---------- orbit + orb ---------- */
  const orbit = new Group();
  orbit.rotation.set(1.15, 0.15, 0.42);
  orbit.position.set(0.15, 0.25, 0);
  spin.add(orbit);
  const OR_A = 2.05, OR_B = 0.85;
  const ellipse = (phi, out) => out.set(Math.cos(phi) * OR_A, Math.sin(phi) * OR_B, 0);
  {
    const n = 160, p = new Float32Array((n + 1) * 3), v = new Vector3();
    for (let i = 0; i <= n; i++) { ellipse(i / n * Math.PI * 2, v); p[i * 3] = v.x; p[i * 3 + 1] = v.y; p[i * 3 + 2] = 0; }
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(p, 3));
    orbit.add(new Line(g, new ShaderMaterial({
      vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: 'void main(){gl_FragColor=vec4(0.55,0.53,0.9,0.28);}',
      transparent: true, depthWrite: false, blending: AdditiveBlending
    })));
  }
  const orb = new Mesh(new SphereGeometry(0.085, 32, 16), new ShaderMaterial({
    vertexShader: `varying vec3 vN; varying vec3 vV;
      void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalMatrix*normal; vV = -mv.xyz; gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `varying vec3 vN; varying vec3 vV;
      void main(){ vec3 n = normalize(vN); float f = pow(1.0-abs(dot(n,normalize(vV))),1.5);
        float hl = pow(max(0.0, dot(n, normalize(vec3(-0.5,0.6,0.7)))), 6.0);
        gl_FragColor = vec4(mix(vec3(0.95,0.94,1.0), vec3(0.6,0.56,1.0), f) + hl*0.6, 1.0); }`
  }));
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(230,228,255,1)'); gr.addColorStop(0.2, 'rgba(180,172,255,.55)');
    gr.addColorStop(0.5, 'rgba(120,110,255,.14)'); gr.addColorStop(1, 'rgba(120,110,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; return t;
  })();
  const halo = new Sprite(new SpriteMaterial({ map: glowTex, blending: AdditiveBlending, depthWrite: false, transparent: true }));
  halo.scale.set(0.32, 0.32, 1);
  halo.material.opacity = 0.55;
  orb.add(halo);
  orbit.add(orb);

  // orb trail
  const TRAIL = 70;
  const trailPos = new Float32Array(TRAIL * 3), trailCol = new Float32Array(TRAIL * 3);
  const trailGeo = new BufferGeometry();
  trailGeo.setAttribute('position', new BufferAttribute(trailPos, 3));
  trailGeo.setAttribute('color', new BufferAttribute(trailCol, 3));
  for (let i = 0; i < TRAIL; i++) { const a = Math.pow(1 - i / TRAIL, 1.6); trailCol[i * 3] = 0.85 * a; trailCol[i * 3 + 1] = 0.82 * a; trailCol[i * 3 + 2] = 1.0 * a; }
  const trail = new Line(trailGeo, new ShaderMaterial({
    vertexShader: 'attribute vec3 color; varying vec3 vC; void main(){ vC = color; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: 'varying vec3 vC; void main(){ gl_FragColor = vec4(vC, 1.0); }',
    transparent: true, depthWrite: false, blending: AdditiveBlending
  }));
  trail.frustumCulled = false;
  orbit.add(trail);

  /* ---------- dust ---------- */
  const DUST = small ? 350 : 900;
  const dp = new Float32Array(DUST * 3), ds = new Float32Array(DUST);
  for (let i = 0; i < DUST; i++) {
    dp[i * 3] = (Math.random() - 0.5) * 16; dp[i * 3 + 1] = (Math.random() - 0.5) * 9; dp[i * 3 + 2] = -Math.random() * 6 + 1.5;
    ds[i] = Math.random();
  }
  const dg = new BufferGeometry();
  dg.setAttribute('position', new BufferAttribute(dp, 3));
  dg.setAttribute('aSeed', new BufferAttribute(ds, 1));
  const dustMat = new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPx: { value: 1 } },
    vertexShader: `uniform float uTime; uniform float uPx; attribute float aSeed; varying float vA;
      void main(){ vec3 p = position; p.y += sin(uTime*0.15 + aSeed*40.0)*0.15; p.x += cos(uTime*0.1 + aSeed*30.0)*0.15;
        vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv;
        gl_PointSize = uPx * (1.2 + aSeed*2.2) * (6.0 / -mv.z);
        vA = (0.25 + 0.75*aSeed) * (0.6 + 0.4*sin(uTime*1.3 + aSeed*60.0)); }`,
    fragmentShader: `varying float vA; void main(){ vec2 c = gl_PointCoord-0.5; float d = length(c); if(d>0.5) discard;
        gl_FragColor = vec4(vec3(0.78,0.76,1.0)*vA*smoothstep(0.5,0.0,d), 1.0); }`,
    transparent: true, depthWrite: false, blending: AdditiveBlending
  });
  const dust = new Points(dg, dustMat);
  // dust field removed: it read as generic 'space' decoration

  /* ---------- layout ---------- */
  let W = 1, H = 1;
  function layout() {
    const r = hero.getBoundingClientRect();
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    const dpr = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    dustMat.uniforms.uPx.value = dpr;
    camera.aspect = W / H; camera.updateProjectionMatrix();
    const aspect = W / H;
    const halfH = Math.tan((camera.fov * Math.PI / 180) / 2) * camera.position.z;
    const halfW = halfH * aspect;
    if (aspect >= 1.05) {
      // keep the ribbon in the right half so it never sits on the wordmark
      const left = halfW * 0.1, right = halfW * 0.82;
      const sc = Math.min(1.1, (right - left) / 4.1);
      rig.scale.setScalar(sc);
      rig.position.set(left + 1.9 * sc, 0.35, 0);
    } else {
      const sc = Math.min(0.85, (halfW * 0.84) / 2.2);
      rig.scale.setScalar(sc);
      rig.position.set(0.08, halfH * 0.5, 0);
    }
    if (reduce) render();
  }

  /* ---------- input ---------- */
  const ptr = { x: 0, y: 0, lx: 0, ly: 0, has: false };
  let pulse = 0;
  window.addEventListener('pointermove', (e) => {
    const nx = (e.clientX / window.innerWidth) * 2 - 1, ny = (e.clientY / window.innerHeight) * 2 - 1;
    if (ptr.has) pulse = Math.min(1, pulse + Math.hypot(nx - ptr.x, ny - ptr.y) * 1.8);
    ptr.x = nx; ptr.y = ny; ptr.has = true;
  }, { passive: true });

  // orb physics: spring to the orbit point, damping, kicks
  const orbP = new Vector3(), orbV = new Vector3(), goal = new Vector3();
  let phi = -0.4;
  ellipse(phi, orbP);
  for (let i = 0; i < TRAIL; i++) { trailPos[i * 3] = orbP.x; trailPos[i * 3 + 1] = orbP.y; trailPos[i * 3 + 2] = orbP.z; }
  hero.addEventListener('pointerdown', (e) => {
    if (reduce || e.target.closest('a, button')) return;
    const a = Math.random() * Math.PI * 2;
    orbV.x += Math.cos(a) * 9; orbV.y += Math.sin(a) * 9; orbV.z += (Math.random() - 0.5) * 9;
    pulse = 1;
  });

  /* ---------- loop ---------- */
  const rot = { x: 0, y: 0, vx: 0, vy: 0 };
  let time = 0, drawT = 0, last = performance.now(), raf = 0, visible = true;

  function step(dt) {
    time += dt;
    drawT = Math.min(1, drawT + dt / 2.2);
    const ease = 1 - Math.pow(1 - drawT, 3);
    ribbonMat.uniforms.uDraw.value = ease;
    ribbonMat.uniforms.uTime.value = time;
    dustMat.uniforms.uTime.value = time;
    pulse *= Math.exp(-dt * 1.6);
    ribbonMat.uniforms.uPulse.value = pulse;

    const scroll = Math.min(1, Math.max(0, window.scrollY / H));
    const tx = (ptr.has ? ptr.y * 0.22 : Math.sin(time * 0.3) * 0.06) + scroll * 0.35;
    const ty = (ptr.has ? ptr.x * 0.45 : Math.sin(time * 0.21) * 0.18) + scroll * 1.6;
    // damped springs (k=18, c=6)
    rot.vx += (18 * (tx - rot.x) - 6 * rot.vx) * dt; rot.x += rot.vx * dt;
    rot.vy += (18 * (ty - rot.y) - 6 * rot.vy) * dt; rot.y += rot.vy * dt;
    spin.rotation.set(rot.x, rot.y, 0);
    camera.position.z = 7 + scroll * 2.5;
    camera.position.x += ((ptr.has ? ptr.x * 0.25 : 0) - camera.position.x) * Math.min(1, dt * 3);
    camera.lookAt(0, 0, 0);

    // orb: orbit goal advances; spring + damping integrate (semi-implicit Euler)
    if (drawT > 0.75) {
      phi += dt * 0.55;
      ellipse(phi, goal);
      const k = 14, c = 3.2;
      orbV.x += (k * (goal.x - orbP.x) - c * orbV.x) * dt;
      orbV.y += (k * (goal.y - orbP.y) - c * orbV.y) * dt;
      orbV.z += (k * (goal.z - orbP.z) - c * orbV.z) * dt;
      orbP.addScaledVector(orbV, dt);
    }
    const appear = Math.min(1, Math.max(0, (drawT - 0.7) / 0.3));
    orb.position.copy(orbP);
    orb.scale.setScalar(Math.max(0.001, appear));
    for (let i = TRAIL - 1; i > 0; i--) { trailPos[i * 3] = trailPos[(i - 1) * 3]; trailPos[i * 3 + 1] = trailPos[(i - 1) * 3 + 1]; trailPos[i * 3 + 2] = trailPos[(i - 1) * 3 + 2]; }
    trailPos[0] = orbP.x; trailPos[1] = orbP.y; trailPos[2] = orbP.z;
    trailGeo.attributes.position.needsUpdate = true;
    trail.visible = appear > 0.5;
  }
  function render() {
    if (reduce) {
      ribbonMat.uniforms.uDraw.value = 1;
      ellipse(phi, orbP); orb.position.copy(orbP); orb.scale.setScalar(1); trail.visible = false;
      spin.rotation.set(0.05, 0.15, 0);
    }
    renderer.render(scene, camera);
  }
  function frame(now) {
    raf = 0;
    if (!visible || document.hidden || reduce) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    step(dt); render();
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (raf || reduce || !visible || document.hidden) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }

  new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) start(); }).observe(hero);
  document.addEventListener('visibilitychange', start);
  reduceMQ.addEventListener?.('change', (e) => { reduce = e.matches; if (reduce) render(); else start(); });
  window.addEventListener('resize', layout);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); document.documentElement.classList.remove('webgl'); });

  layout();
  if (reduce) render(); else start();
}
