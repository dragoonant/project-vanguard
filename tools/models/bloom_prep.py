r"""Prepare one generated Bloom model for the game (Blender's Python module, bpy 4.x). Static mesh, no rig (KB rule 15).

  %USERPROFILE%\Hunyuan3D-2.1\.venv\Scripts\python.exe tools\models\bloom_prep.py <kind> [--inspect]

Reads `~/Hunyuan3D-2/outputs/pv_<kind>/textured.glb` and its entry in `src/data/bloom-models.json`
({ yaw: degrees about the up axis, size: metres, fit: 'height' | 'length' }).

  --inspect  render the model as it came (top, front and side) with a ring of compass marks to
             `~/Hunyuan3D-2/outputs/pv_<kind>/prep_*.png`, to read the yaw by eye: the yaw turns the head onto -Y.
  default    turn by yaw, stand it on z = 0, centre it, scale it, and write `public/models/bloom_<kind>.glb`
             (Blender -Y forward becomes +Z in the glTF, the engine's facing 0).
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
kind = sys.argv[1]
inspect = '--inspect' in sys.argv
work = os.path.join(os.path.expanduser('~'), 'Hunyuan3D-2', 'outputs', 'pv_' + kind)
spec = json.load(open(os.path.join(REPO, 'src', 'data', 'bloom-models.json'), encoding='utf-8'))['models'].get(kind, {})

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(work, 'textured.glb'))
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
for o in bpy.context.scene.objects:
    o.select_set(o in meshes)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1:
    bpy.ops.object.join()
body = bpy.context.view_layer.objects.active
for o in list(bpy.context.scene.objects):
    if o is not body:
        bpy.data.objects.remove(o)
body.data.transform(body.matrix_world)
body.matrix_world = Matrix.Identity(4)
body.name = 'bloom_' + kind


def verts():
    a = np.empty(len(body.data.vertices) * 3)
    body.data.vertices.foreach_get('co', a)
    return a.reshape(-1, 3)


def normalise(yaw_deg):
    body.data.transform(Matrix.Rotation(math.radians(yaw_deg), 4, 'Z'))
    v = verts()
    lo, hi = v.min(0), v.max(0)
    c = (lo + hi) / 2
    body.data.transform(Matrix.Translation((-c[0], -c[1], -lo[2])))
    return hi - lo


def render(tag, eye, up):
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'TEXTURE'
    scene.render.resolution_x = scene.render.resolution_y = 600
    cam = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if cam.name not in scene.collection.objects:
        scene.collection.objects.link(cam)
    cam.data.type = 'ORTHO'
    v = verts()
    ext = np.ptp(v, 0).max()
    cam.data.ortho_scale = ext * 1.5
    centre = (v.min(0) + v.max(0)) / 2
    from mathutils import Vector
    cam.location = Vector(centre) + Vector(eye) * ext * 3
    d = Vector(centre) - cam.location
    cam.rotation_euler = d.to_track_quat('-Z', up).to_euler()
    cam.data.clip_end = ext * 10
    scene.camera = cam
    scene.render.filepath = os.path.join(work, f'prep_{tag}.png')
    bpy.ops.render.render(write_still=True)


if inspect:
    size = normalise(0)
    # compass marks on the ground: a long bar toward -Y ("front" once turned), short bars every 45 degrees
    r = float(max(size[0], size[1])) * 0.62
    for i in range(8):
        a = i * math.pi / 4
        bpy.ops.mesh.primitive_cube_add(size=1, location=(math.sin(a) * r, -math.cos(a) * r, 0))
        m = bpy.context.active_object
        m.scale = (r * 0.04, r * (0.25 if i == 0 else 0.1), r * 0.04)
        m.rotation_euler = (0, 0, -a)
        bpy.context.view_layer.objects.active = body
    print(f'{kind}: as generated {size.round(3)} (x, y, z); long bar = -Y; marks every 45 deg clockwise seen from above')
    render('top', (0, 0, 1), 'Y')
    render('front', (0, -1, 0.15), 'Z')
    render('side', (1, 0, 0.15), 'Z')
else:
    size = normalise(spec.get('yaw', 0))
    k = spec['size'] / (size[2] if spec.get('fit') == 'height' else max(size[0], size[1]))
    body.data.transform(Matrix.Scale(k, 4))
    if spec.get('faces') and len(body.data.polygons) > spec['faces']:
        mod = body.modifiers.new('decimate', 'DECIMATE')
        mod.ratio = spec['faces'] / len(body.data.polygons)
        bpy.context.view_layer.objects.active = body
        bpy.ops.object.modifier_apply(modifier=mod.name)
    for poly in body.data.polygons:
        poly.use_smooth = True
    for mat in body.data.materials:
        if mat and mat.use_nodes:
            for n in mat.node_tree.nodes:
                if n.type == 'BSDF_PRINCIPLED':
                    n.inputs['Roughness'].default_value = 0.45
                    n.inputs['Metallic'].default_value = 0.15
    out = os.path.join(REPO, 'public', 'models', f'bloom_{kind}.glb')
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=False, export_yup=True, export_extras=False)
    v = verts()
    print(f'{kind}: wrote {out}, {len(body.data.polygons)} faces, size {np.ptp(v, 0).round(2)} m')
