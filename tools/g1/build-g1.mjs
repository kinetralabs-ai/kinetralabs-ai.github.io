/* Build the compact humanoid model used by the hero's ending from MuJoCo Menagerie's unitree_g1/g1_with_hands.xml.
   Reads the MJCF kinematic tree (bodies, joints, visual mesh geoms) and the STL meshes, welds and simplifies each
   mesh (meshoptimizer) and writes:
     assets/robots/unitree_g1/g1.json  the tree: bodies (parent, pos, quat, joint axis/range), geoms, mesh table
     assets/robots/unitree_g1/g1.bin   per mesh: int16 positions (quantized to the mesh's box), uint16 indices
   The logo mesh is left out. Colours are not kept (the site draws it in its own greys; MJCF "black" parts are marked dark).

   usage: node tools/g1/build-g1.mjs <menagerie>/unitree_g1 <dir with node_modules: fast-xml-parser, meshoptimizer>
*/
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const [src, mods] = process.argv.slice(2);
const require = createRequire(path.join(path.resolve(mods), 'node_modules', 'x.js'));
const { XMLParser } = require('fast-xml-parser');
const { MeshoptSimplifier } = require('meshoptimizer');
await MeshoptSimplifier.ready;

const xml = fs.readFileSync(path.join(src, 'g1_with_hands.xml'), 'utf8');
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', preserveOrder: true });
const doc = parser.parse(xml);
const find = (nodes, tag) => nodes.find((n) => n[tag]);
const mj = find(doc, 'mujoco').mujoco;
const meshFile = {};
for (const n of find(mj, 'asset').asset) if (n.mesh !== undefined) {
  const a = n[':@']; const name = a.name || a.file.replace(/\.STL$/i, ''); meshFile[name] = a.file;
}
const nums = (s, d) => (s ? s.trim().split(/\s+/).map(Number) : d);
const SKIP = new Set(['logo_link']);
const bodies = [], meshes = [], meshIndex = {};
function walk(node, parent) {
  const a = node[':@'] || {};
  const b = { name: a.name, parent, pos: nums(a.pos, [0, 0, 0]), quat: nums(a.quat, [1, 0, 0, 0]), joint: null, geoms: [] };
  const id = bodies.length; bodies.push(b);
  for (const c of node.body) {
    if (c.joint !== undefined) { const j = c[':@']; b.joint = { name: j.name, axis: nums(j.axis, [0, 0, 1]), range: nums(j.range, [-3.14, 3.14]), pos: nums(j.pos, [0, 0, 0]) }; }
    if (c.geom !== undefined) {
      const g = c[':@'];
      if (g.class !== 'visual' || !g.mesh || SKIP.has(g.mesh)) continue;
      if (meshIndex[g.mesh] === undefined) { meshIndex[g.mesh] = meshes.length; meshes.push({ name: g.mesh }); }
      b.geoms.push({ mesh: meshIndex[g.mesh], pos: nums(g.pos, [0, 0, 0]), quat: nums(g.quat, [1, 0, 0, 0]), dark: g.material === 'black' });
    }
    if (c.body !== undefined) walk(c, id);
  }
}
walk(find(find(mj, 'worldbody').worldbody, 'body'), -1);

function readSTL(file) {
  const buf = fs.readFileSync(file);
  const n = buf.readUInt32LE(80);
  if (84 + n * 50 !== buf.length) throw new Error('ascii STL not handled: ' + file);
  const p = new Float32Array(n * 9);
  for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) p[t * 9 + k] = buf.readFloatLE(84 + t * 50 + 12 + k * 4);
  return p;
}
// tris kept per mesh, by its size (big shells keep more)
const budget = (ext) => Math.round(Math.min(1400, Math.max(90, 9000 * Math.max(...ext) ** 1.4)));
const chunks = []; let off = 0, totalTris = 0;
for (const m of meshes) {
  const raw = readSTL(path.join(src, 'assets', meshFile[m.name]));
  // weld
  const map = new Map(), pos = [], idx = new Uint32Array(raw.length / 3);
  for (let v = 0; v < raw.length / 3; v++) {
    const k = `${Math.round(raw[v * 3] * 1e5)},${Math.round(raw[v * 3 + 1] * 1e5)},${Math.round(raw[v * 3 + 2] * 1e5)}`;
    let i = map.get(k); if (i === undefined) { i = pos.length / 3; map.set(k, i); pos.push(raw[v * 3], raw[v * 3 + 1], raw[v * 3 + 2]); }
    idx[v] = i;
  }
  const P = new Float32Array(pos);
  let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let v = 0; v < P.length; v += 3) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], P[v + c]); hi[c] = Math.max(hi[c], P[v + c]); }
  const ext = hi.map((h, c) => h - lo[c]);
  const target = budget(ext) * 3;
  let [I] = idx.length > target ? MeshoptSimplifier.simplify(idx, P, 3, target, 0.02, []) : [idx];
  if (I.length > target * 1.6) [I] = [MeshoptSimplifier.simplifySloppy ? MeshoptSimplifier.simplifySloppy(I, P, 3, null, target, 0.05)[0] : I];
  // compact the vertices that are still used
  const remap = new Int32Array(P.length / 3).fill(-1), Q = []; const J = new Uint16Array(I.length);
  for (let i = 0; i < I.length; i++) { let r = remap[I[i]]; if (r < 0) { r = remap[I[i]] = Q.length / 3; Q.push(P[I[i] * 3], P[I[i] * 3 + 1], P[I[i] * 3 + 2]); } J[i] = r; }
  const q16 = new Int16Array(Q.length);
  for (let v = 0; v < Q.length; v++) { const c = v % 3, e = ext[c] || 1e-6; q16[v] = Math.round(((Q[v] - lo[c]) / e) * 65534 - 32767); }
  m.lo = lo.map((v) => +v.toFixed(6)); m.ext = ext.map((v) => +v.toFixed(6));
  m.vOff = off; m.vCount = Q.length / 3; off += q16.byteLength; chunks.push(Buffer.from(q16.buffer));
  m.iOff = off; m.iCount = J.length; off += J.byteLength; chunks.push(Buffer.from(J.buffer));
  if (off % 4) { const pad = 4 - (off % 4); chunks.push(Buffer.alloc(pad)); off += pad; }
  totalTris += J.length / 3;
  console.log(m.name.padEnd(28), String(idx.length / 3).padStart(7), '->', String(J.length / 3).padStart(5), 'tris');
}
const out = path.resolve('assets/robots/unitree_g1');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'g1.bin'), Buffer.concat(chunks));
fs.writeFileSync(path.join(out, 'g1.json'), JSON.stringify({ source: 'mujoco_menagerie/unitree_g1/g1_with_hands.xml', bodies, meshes }));
console.log('bodies', bodies.length, 'meshes', meshes.length, 'tris', totalTris, 'bin', off, 'bytes');
