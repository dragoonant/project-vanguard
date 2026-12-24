r"""Render a GLB from the front, the front-left three-quarter and the side, as one contact sheet (Blender workbench).

  %USERPROFILE%\Hunyuan3D-2.1\.venv\Scripts\python.exe tools\rig\render_glb.py <in.glb> <out.png> [--clay] [--frame N]
      [--px 700] [--ortho W] [--centre x,y,z] [--clip name]

--clay renders untextured grey with cavity shading, for judging edges; otherwise the texture is shown.
--frame poses the animation at that frame (default: the rest pose); --clip picks which animation (default: the first).
--centre fixes the view centre (default: the middle of the model), for overlays of two models.
--px is each view's size; --ortho fixes the view width in metres (the same framing for every model compared).
"""
import math
import os
import sys

import bpy
from mathutils import Vector

src, out = sys.argv[1], sys.argv[2]
clay = '--clay' in sys.argv
PX = int(sys.argv[sys.argv.index('--px') + 1]) if '--px' in sys.argv else 700
ORTHO = float(sys.argv[sys.argv.index('--ortho') + 1]) if '--ortho' in sys.argv else None
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
if '--clip' in sys.argv:
    want = sys.argv[sys.argv.index('--clip') + 1]
    act = bpy.data.actions.get(want) or next(a for a in bpy.data.actions if a.name.startswith(want))
    for o in bpy.context.scene.objects:
        if o.type == 'ARMATURE':
            o.animation_data_create()
            for tr in list(o.animation_data.nla_tracks):
                o.animation_data.nla_tracks.remove(tr)
            o.animation_data.action = act
if '--frame' in sys.argv:
    bpy.context.scene.frame_set(int(sys.argv[sys.argv.index('--frame') + 1]))
for o in list(bpy.context.scene.objects):
    if o.type == 'MESH' and o.parent is None and o.name.startswith('Icosphere'):
        bpy.data.objects.remove(o)   # the importer's bone-display helper
bpy.context.view_layer.update()
pts = []
for o in bpy.context.scene.objects:
    if o.type == 'MESH':
        dg = bpy.context.evaluated_depsgraph_get()
        m = o.evaluated_get(dg).to_mesh()
        pts += [o.matrix_world @ v.co for v in m.vertices]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
c, size = (lo + hi) / 2, max(hi - lo)
if '--centre' in sys.argv:   # a fixed view centre, so two models line up for an overlay
    c = Vector([float(x) for x in sys.argv[sys.argv.index('--centre') + 1].split(',')])

sc = bpy.context.scene
sc.render.engine = 'BLENDER_WORKBENCH'
sh = sc.display.shading
sh.light = 'STUDIO'
sh.color_type = 'SINGLE' if clay else 'TEXTURE'
sh.single_color = (0.62, 0.62, 0.64)
sh.show_cavity = True
sh.cavity_type = 'BOTH'
sh.show_shadows = False
sc.render.resolution_x = sc.render.resolution_y = PX
sc.render.film_transparent = False
sc.world = bpy.data.worlds.new('w')
sc.world.color = (0.9, 0.9, 0.9)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
sc.collection.objects.link(cam)
sc.camera = cam
cam.data.type = 'ORTHO'
cam.data.ortho_scale = ORTHO or size * 1.1

from PIL import Image  # noqa: E402
tiles = []
for i, az in enumerate((0, -40, -90)):     # glTF import: the machine faces -Y in Blender
    a = math.radians(az)
    d = Vector((math.sin(a), -math.cos(a), 0.15)).normalized()
    cam.location = c + d * size * 3
    cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    p = out + f'.{i}.png'
    sc.render.filepath = p
    bpy.ops.render.render(write_still=True)
    tiles.append(Image.open(p).convert('RGB'))
    os.remove(p)
sheet = Image.new('RGB', (PX * len(tiles), PX), 'white')
for i, t in enumerate(tiles):
    sheet.paste(t, (PX * i, 0))
sheet.save(out)
print('wrote', out)
