import bpy, sys, os, glob
src, out, ratio = sys.argv[-3], sys.argv[-2], float(sys.argv[-1])
os.makedirs(out, exist_ok=True)
tot = 0
for f in sorted(glob.glob(src + '/*.STL')):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    try: bpy.ops.wm.stl_import(filepath=f)
    except Exception: bpy.ops.import_mesh.stl(filepath=f)
    ob = bpy.context.selected_objects[0]; bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-5); bpy.ops.object.mode_set(mode='OBJECT')
    n0 = len(ob.data.polygons)
    if ratio < 1 and n0 > 400:
        m = ob.modifiers.new('d', 'DECIMATE'); m.decimate_type = 'COLLAPSE'; m.ratio = ratio; m.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier='d')
    tot += len(ob.data.polygons)
    p = out + '/' + os.path.basename(f)
    try: bpy.ops.wm.stl_export(filepath=p)
    except Exception: bpy.ops.export_mesh.stl(filepath=p)
print('TOTAL_TRIS', tot)
