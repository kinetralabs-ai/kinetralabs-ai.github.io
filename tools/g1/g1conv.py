# Convert the Unitree G1 URDF + binary STL meshes into a compact web asset:
#   g1.json  (kinematic tree: links with visual origin + mesh index, joints with origin/axis)
#   g1.bin   (per mesh: Int16 quantized positions in its bbox, Uint16/Uint32 triangle indices)
# Input STLs are expected to be already simplified (tools/g1/g1lod.py, Blender decimate); cell=0 keeps them as they are (welded, Float32).
import sys, struct, json, math, xml.etree.ElementTree as ET
src, out_dir, cell = sys.argv[1], sys.argv[2], float(sys.argv[3])
urdf = ET.parse(src + '/g1.urdf').getroot()
def vec(s, n=3): return [float(x) for x in (s or ' '.join(['0'] * n)).split()]
def read_stl(path):
    b = open(path, 'rb').read()
    n = struct.unpack_from('<I', b, 80)[0]
    if 84 + n * 50 != len(b): raise ValueError('not binary STL: ' + path)
    tris = []
    for i in range(n):
        o = 84 + i * 50 + 12
        tris.append(struct.unpack_from('<9f', b, o))
    return tris
def weld(tris):
    key = {}; verts = []; idx = []
    for t in tris:
        tri = []
        for k in range(3):
            p = tuple(round(c, 6) for c in t[k * 3:k * 3 + 3])
            if p not in key: key[p] = len(verts); verts.append(p)
            tri.append(key[p])
        if tri[0] != tri[1] and tri[1] != tri[2] and tri[0] != tri[2]: idx.append(tri)
    return verts, idx
def simplify(tris, cell):
    if cell == 0: return weld(tris)
    key = {}; verts = []; acc = []; idx = []
    for t in tris:
        tri = []
        for k in range(3):
            x, y, z = t[k * 3:k * 3 + 3]
            c = (math.floor(x / cell), math.floor(y / cell), math.floor(z / cell))
            if c not in key:
                key[c] = len(acc); acc.append([0.0, 0.0, 0.0, 0])
            a = acc[key[c]]; a[0] += x; a[1] += y; a[2] += z; a[3] += 1
            tri.append(key[c])
        if tri[0] != tri[1] and tri[1] != tri[2] and tri[0] != tri[2]: idx.append(tri)
    seen = set(); out = []
    for t in idx:
        s = tuple(sorted(t))
        if s in seen: continue
        seen.add(s); out.append(t)
    verts = [(a[0] / a[3], a[1] / a[3], a[2] / a[3]) for a in acc]
    return verts, out
meshes = {}; blobs = []; man = {'links': {}, 'joints': [], 'meshes': [], 'format': 'f32'}
off = 0; tot_in = tot_out = 0
for link in urdf.findall('link'):
    name = link.get('name'); vis = link.find('visual')
    if vis is None or name == 'logo_link': continue
    m = vis.find('geometry/mesh')
    if m is None: continue
    fn = m.get('filename').split('/')[-1]
    org = vis.find('origin'); mat = vis.find('material/color')
    if fn not in meshes:
        tris = read_stl(src + '/meshes/' + fn)
        c = cell
        v, ix = simplify(tris, c)
        tot_in += len(tris); tot_out += len(ix)
        mn = [0, 0, 0]; sc = [1, 1, 1]
        pb = b''.join(struct.pack('<3f', *p) for p in v)
        big = len(v) > 65535
        ib = b''.join(struct.pack('<3I' if big else '<3H', *t) for t in ix)
        pad = (4 - (len(pb) % 4)) % 4
        meshes[fn] = len(man['meshes'])
        man['meshes'].append({'file': fn, 'nv': len(v), 'nt': len(ix), 'min': mn, 'scale': sc, 'pos': off, 'idx': off + len(pb) + pad, 'u32': big})
        blobs.append(pb + b'\0' * pad + ib + b'\0' * ((4 - len(ib) % 4) % 4)); off += len(blobs[-1])
    man['links'][name] = {'mesh': meshes[fn], 'xyz': vec(org.get('xyz') if org is not None else None), 'rpy': vec(org.get('rpy') if org is not None else None), 'rgba': vec(mat.get('rgba'), 4) if mat is not None else [0.7, 0.7, 0.7, 1]}
for j in urdf.findall('joint'):
    o = j.find('origin'); ax = j.find('axis'); lim = j.find('limit')
    man['joints'].append({'name': j.get('name'), 'type': j.get('type'), 'parent': j.find('parent').get('link'), 'child': j.find('child').get('link'),
        'xyz': vec(o.get('xyz') if o is not None else None), 'rpy': vec(o.get('rpy') if o is not None else None), 'axis': vec(ax.get('xyz')) if ax is not None else [1, 0, 0],
        'lo': float(lim.get('lower')) if lim is not None and lim.get('lower') else 0, 'hi': float(lim.get('upper')) if lim is not None and lim.get('upper') else 0})
open(out_dir + '/g1.bin', 'wb').write(b''.join(blobs))
json.dump(man, open(out_dir + '/g1.json', 'w'), separators=(',', ':'))
print('triangles', tot_in, '->', tot_out, 'bytes', off, 'meshes', len(man['meshes']), 'links', len(man['links']), 'joints', len(man['joints']))
