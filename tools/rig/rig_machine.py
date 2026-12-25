r"""Rig and animate one generated machine (Blender's Python module, bpy 4.x).

Copied 2026-12-22 from assembly-forge `tools/rig/` (same owner), the donor the design brief names for rigging;
Project Vanguard changes: work folders are `pv_<id>`, output goes to `public/models/<id>.glb`.

Run with the Hunyuan 2.1 venv, which has bpy:

  %USERPROFILE%\Hunyuan3D-2.1\.venv\Scripts\python.exe tools\rig\rig_machine.py <id> [--inspect] [--out <glb>]

Reads `~/Hunyuan3D-2/outputs/pv_<id>/textured.glb` and the joint table in `tools/rig/rigs.json`.

  --inspect  only normalise and render front and side views with a grid (and the joints, if the table has them) to
             `~/Hunyuan3D-2/outputs/pv_<id>/rig_*.png`, for placing joints by eye.
  default    build the skeleton, weight the mesh, key the clips and write `public/models/<id>.glb`.

Frame used for joints ("body frame"): Blender axes, the machine facing -Y, its left on +X, up +Z, the soles on z = 0,
centred between the shins, and scaled so the whole mesh (crest and weapons included) is 1.0 tall. The exported model is
rescaled so the top of the helmet (`head_top`) stands at HEAD_TOP game units.

Weighting is deliberately stiff, because these are armoured machines: each vertex follows its nearest bone, and blends
only with that bone's parent or child, and only inside a narrow band at the joint. Boxes in the table ("claims") hand a
region to a named bone first (a held weapon, a shield, a back unit).
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
HY = os.path.join(os.path.expanduser('~'), 'Hunyuan3D-2', 'outputs')
HEAD_TOP = 1.0          # game units from the soles to the top of the helmet
BLEND = 0.012           # width of the blend band at a joint, in body-frame units
FPS = 24   # the glTF export times keys at the scene's rate (Blender's 24); src/client/vanguard.ts reads them at the same rate

args = [a for a in sys.argv[1:]]
uid = args[0]
inspect = '--inspect' in args
out_glb = args[args.index('--out') + 1] if '--out' in args else os.path.join(REPO, 'public', 'models', uid + '.glb')
table = json.load(open(os.path.join(HERE, 'rigs.json')))
spec = table.get(uid, {})
work = os.path.join(HY, 'pv_' + spec.get('body', uid))   # `body`: measure on another machine's mesh


# ---------------------------------------------------------------- load and normalise
bpy.ops.wm.read_factory_settings(use_empty=True)
src = os.path.join(work, 'textured.glb')
if inspect and not os.path.exists(src):
    src = os.path.join(work, 'shape.glb')   # joints can be placed before the paint stage has run
bpy.ops.import_scene.gltf(filepath=src)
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
body.name = uid


def verts():
    a = np.empty(len(body.data.vertices) * 3)
    body.data.vertices.foreach_get('co', a)
    return a.reshape(-1, 3)


def auto_yaw(v):
    """Turn so the machine faces -Y: the shins lie side by side along X, and the toes point to -Y."""
    z0, h = v[:, 2].min(), np.ptp(v[:, 2])
    shin = v[(v[:, 2] > z0 + 0.12 * h) & (v[:, 2] < z0 + 0.22 * h)][:, :2]
    c = shin - shin.mean(0)
    w, vec = np.linalg.eigh(c.T @ c)
    lateral = vec[:, 1]
    fwd = np.array([-lateral[1], lateral[0]])
    feet = v[v[:, 2] < z0 + 0.04 * h][:, :2]
    if (feet.mean(0) - shin.mean(0)) @ fwd < 0:
        fwd = -fwd
    # rotate fwd onto -Y
    return math.atan2(fwd[0], -fwd[1])


v = verts()
yaw = math.radians(spec['yaw']) if 'yaw' in spec else auto_yaw(v)
body.data.transform(Matrix.Rotation(yaw, 4, 'Z'))
v = verts()
z0, h = v[:, 2].min(), np.ptp(v[:, 2])
shin = v[(v[:, 2] > z0 + 0.12 * h) & (v[:, 2] < z0 + 0.22 * h)]
cx, cy = np.median(shin[:, 0]), np.median(shin[:, 1])
body.data.transform(Matrix.Scale(1 / h, 4) @ Matrix.Translation((-cx, -cy, -z0)))
v = verts()
print(f'{uid}: yaw {math.degrees(yaw):.0f} deg, {len(v)} vertices, x {v[:, 0].min():.2f}..{v[:, 0].max():.2f}, '
      f'y {v[:, 1].min():.2f}..{v[:, 1].max():.2f}', flush=True)


# ---------------------------------------------------------------- joints and bones
def J(name):
    p = spec['joints'][name]
    return Vector(p)


BONES = [
    # name, head joint, tail joint, parent
    ('pelvis', 'hips', 'waist', 'root'),
    ('chest', 'waist', 'neck', 'pelvis'),
    ('head', 'neck', 'head_top', 'chest'),
]
for s in 'LR':
    BONES += [
        (f'upperarm_{s}', f'shoulder_{s}', f'elbow_{s}', 'chest'),
        (f'forearm_{s}', f'elbow_{s}', f'wrist_{s}', f'upperarm_{s}'),
        (f'hand_{s}', f'wrist_{s}', f'hand_end_{s}', f'forearm_{s}'),
        (f'thigh_{s}', f'hip_{s}', f'knee_{s}', 'pelvis'),
        (f'shin_{s}', f'knee_{s}', f'ankle_{s}', f'thigh_{s}'),
        (f'foot_{s}', f'ankle_{s}', f'toe_{s}', f'shin_{s}'),
    ]


def render_views(tag, overlay=None, colours=False):
    """Orthographic front and side renders with a 0.05 grid; joints drawn on top when given."""
    from PIL import Image, ImageDraw
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'VERTEX' if colours else 'TEXTURE'
    scene.render.resolution_x = scene.render.resolution_y = 800
    cam = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if cam.name not in scene.collection.objects:
        scene.collection.objects.link(cam)
    scene.camera = cam
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 1.3
    outs = []
    views = [('front', (0, -5, 0.5), (math.pi / 2, 0, 0)), ('side', (5, 0, 0.5), (math.pi / 2, 0, math.pi / 2))]
    if tag == 'grid':
        views.append(('top', (0, 0, 5), (0, 0, 0)))   # looking down: image right = +x, image up = +y (the back)
    for name, loc, rot in views:
        cam.location = loc
        cam.rotation_euler = rot
        path = os.path.join(work, f'rig_{tag}_{name}.png')
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        im = Image.open(path).convert('RGB')
        d = ImageDraw.Draw(im)

        def px(a, z):
            return ((a + 0.65) / 1.3 * 800, (1.15 - z) / 1.3 * 800)
        for i in range(-13, 14):
            x, _ = px(i * 0.05, 0)
            d.line([(x, 0), (x, 800)], fill=(200, 200, 255) if i % 2 else (120, 120, 255), width=1)
        for i in range(-3, 24):
            _, y = px(0, i * 0.05)
            d.line([(0, y), (800, y)], fill=(200, 200, 255) if i % 2 else (120, 120, 255), width=1)
        for i in range(-12, 13, 2):
            d.text(px(i * 0.05, 1.12), f'{i * 0.05:+.1f}', fill=(0, 0, 160))
        for i in range(0, 23, 2):
            d.text((4, px(0, i * 0.05)[1] - 6), f'{i * 0.05:.1f}', fill=(0, 0, 160))
        if overlay and name != 'top':
            ax = 0 if name == 'front' else 1
            for (_, a, b, _) in overlay:
                pa, pb = J(a), J(b)
                d.line([px(pa[ax], pa[2]), px(pb[ax], pb[2])], fill=(255, 0, 0), width=3)
            for k, p in spec['joints'].items():
                x, y = px(p[ax], p[2])
                d.ellipse([x - 4, y - 4, x + 4, y + 4], fill=(255, 255, 0), outline=(0, 0, 0))
        label = {'front': 'x (machine left +)', 'side': 'y (back +, front -)', 'top': 'x across, y up the image (back +); grid 0.0 row = y -0.5'}[name]
        d.text((200, 780), f'{uid} {name}: horizontal = {label}', fill=(0, 0, 0))
        im.save(path)
        outs.append(path)
    print('renders:', *outs, flush=True)


if inspect and 'joints' not in spec:
    render_views('grid')
    sys.exit(0)

weapons = spec.get('bones', [])  # extra bones: {name, head, tail, parent}
for w in weapons:
    spec['joints'][w['name'] + '.h'] = w['head']
    spec['joints'][w['name'] + '.t'] = w['tail']
    BONES.append((w['name'], w['name'] + '.h', w['name'] + '.t', w['parent']))

if inspect:
    render_views('joints', overlay=BONES)

arm_data = bpy.data.armatures.new('rig')
arm = bpy.data.objects.new('rig', arm_data)
bpy.context.scene.collection.objects.link(arm)
bpy.context.scene.render.fps = FPS
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
eb = arm_data.edit_bones
root = eb.new('root')
root.head, root.tail = (0, 0, 0), (0, 0.15, 0)
for name, a, b, parent in BONES:
    bone = eb.new(name)
    bone.head, bone.tail = J(a), J(b)
    bone.parent = eb[parent]
    bone.use_connect = False
    bone.align_roll(Vector((0, -1, 0)) if abs((J(b) - J(a)).normalized().y) < 0.9 else Vector((0, 0, 1)))
bpy.ops.object.mode_set(mode='OBJECT')

# ---------------------------------------------------------------- stiff weights
v = verts()
names = [b[0] for b in BONES]
heads = np.array([list(J(b[1])) for b in BONES])
tails = np.array([list(J(b[2])) for b in BONES])
seg = tails - heads
t = np.clip(np.einsum('vbk,bk->vb', v[:, None, :] - heads[None], seg) / np.maximum((seg * seg).sum(1), 1e-9), 0, 1)
closest = heads[None] + t[..., None] * seg[None]
dist = np.linalg.norm(v[:, None, :] - closest, axis=2)
weights = np.zeros_like(dist)
parent_of = {b[0]: b[3] for b in BONES}
nearest = dist.argmin(1)
claimed = np.full(len(v), -1)
for c in spec.get('claims', []):
    lo, hi = np.array(c['box'][0]), np.array(c['box'][1])
    inside = np.all((v >= lo) & (v <= hi), axis=1) & (claimed < 0)
    claimed[inside] = names.index(c['bone'])
for i in range(len(v)):
    if claimed[i] >= 0:
        weights[i, claimed[i]] = 1
        continue
    n = nearest[i]
    weights[i, n] = 1
    for j, other in enumerate(names):
        if j == n or not (parent_of[names[n]] == other or parent_of[other] == names[n]):
            continue
        gap = dist[i, j] - dist[i, n]
        if gap < 3 * BLEND:
            weights[i, j] = math.exp(-gap / BLEND)
weights /= weights.sum(1, keepdims=True)
for j, name in enumerate(names):
    vg = body.vertex_groups.new(name=name)
    for i in np.nonzero(weights[:, j] > 0.01)[0]:
        vg.add([int(i)], float(weights[i, j]), 'REPLACE')
body.parent = arm
mod = body.modifiers.new('rig', 'ARMATURE')
mod.object = arm

if inspect:
    # colour each vertex by its main bone, for checking the split
    fixed = {'pelvis': (1, .55, 0), 'chest': (.9, .1, .1), 'head': (1, 1, .2),
             'upperarm_L': (.2, .8, .2), 'forearm_L': (.1, .3, .9), 'hand_L': (.2, .9, .9),
             'upperarm_R': (.1, .45, .1), 'forearm_R': (.05, .1, .45), 'hand_R': (.1, .5, .5),
             'thigh_L': (.7, .3, .9), 'shin_L': (1, .5, .7), 'foot_L': (1, 1, 1),
             'thigh_R': (.35, .1, .5), 'shin_R': (.55, .25, .35), 'foot_R': (.5, .5, .5)}
    pal = np.array([fixed.get(n, (.05, .05, .05)) for n in names])   # extra bones (weapons) are black
    ca = body.data.color_attributes.new('bone', 'FLOAT_COLOR', 'POINT')
    main = weights.argmax(1)
    cols = np.concatenate([pal[main], np.ones((len(v), 1))], axis=1)
    ca.data.foreach_set('color', cols.ravel())
    body.data.color_attributes.active_color = ca
    render_views('weights', colours=True)
    body.data.color_attributes.remove(ca)

if spec.get('parts'):
    # rigid part meshes replace the weighted body (tools/rig/parts_fit.py)
    sys.path.insert(0, HERE)
    import parts_fit  # noqa: E402
    body = parts_fit.build(body, arm, names, weights, v, spec, HY, spec['joints'])


# ---------------------------------------------------------------- clips
pose = arm.pose.bones
REST = {b.name: b.matrix_local.to_3x3() for b in arm_data.bones}
for pb in pose:
    pb.rotation_mode = 'QUATERNION'

X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
SIDE = {'L': 1, 'R': -1}


def rot(bone, pitch=0.0, roll=0.0, yaw=0.0):
    """A local rotation from armature-space angles in degrees: pitch about +X (positive leans an upward bone forward
    and swings a downward bone back), roll about -Y (positive tips the top to the machine's left), yaw about +Z."""
    inv = REST[bone].inverted()
    q = Quaternion()
    for axis, deg in ((X, pitch), (-Y, roll), (Z, yaw)):
        if deg:
            q = Quaternion((inv @ axis).normalized(), math.radians(deg)) @ q
    return q


def key(frame, pose_map, root_z=0.0, root_y=0.0):
    for pb in pose:
        q = pose_map.get(pb.name, Quaternion())
        pb.rotation_quaternion = q
        pb.keyframe_insert('rotation_quaternion', frame=frame)
    pose['root'].location = (0, 0, 0)
    pose['pelvis'].location = Vector((0, 0, 0))
    # pelvis location is in its own local frame; express a world drop/shift through its rest matrix
    pose['pelvis'].location = REST['pelvis'].inverted() @ Vector((0, root_y, root_z))
    pose['pelvis'].keyframe_insert('location', frame=frame)


def clip(name, frames, loop):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    arm.animation_data_create()
    arm.animation_data.action = act
    for f, pm, *rest in frames:
        key(f, pm, *rest)
    for fc in act.fcurves:
        for kp in fc.keyframe_points:
            kp.interpolation = 'BEZIER'
    track = arm.animation_data.nla_tracks.new()
    track.name = name
    track.strips.new(name, int(frames[0][0]), act)
    arm.animation_data.action = None
    return act


if '--probe' in args:
    # sign check: where the left foot goes for each test rotation of the left thigh (armature space)
    def foot_at(pm):
        for pb in pose:
            pb.rotation_quaternion = pm.get(pb.name, Quaternion())
        bpy.context.view_layer.update()
        return pose['foot_L'].head.copy(), pose['toe_L'].head.copy() if 'toe_L' in pose else None
    base = foot_at({})[0]
    for label, pm in (('thigh pitch+30', {'thigh_L': rot('thigh_L', pitch=30)}), ('thigh roll+30', {'thigh_L': rot('thigh_L', roll=30)}),
                      ('pelvis roll+20', {'pelvis': rot('pelvis', roll=20)}), ('pelvis yaw+20', {'pelvis': rot('pelvis', yaw=20)})):
        d = foot_at(pm)[0] - base
        print(f'PROBE {label}: left foot moves x {d.x:+.3f} y {d.y:+.3f} z {d.z:+.3f}', flush=True)
    print('PROBE joints', {k: [round(c, 3) for c in spec['joints'][k]] for k in ('hips', 'hip_L', 'knee_L', 'ankle_L', 'toe_L', 'hip_R') if k in spec['joints']}, flush=True)
    sys.exit(0)

main = spec.get('main_hand', 'R')
off = 'L' if main == 'R' else 'R'
shot_hand = spec.get('shot_hand', main)   # the arm that aims a ranged weapon
shot = spec.get('shot', 'arm')     # 'arm': raise the weapon arm to aim; 'mount': a shoulder or hip weapon, brace and recoil

# idle: a slow breath and a small look around (2 s loop)
clip('idle', [
    (1, {'chest': rot('chest', pitch=0), 'head': rot('head', yaw=0)}),
    (30, {'chest': rot('chest', pitch=2), 'head': rot('head', yaw=6),
          'upperarm_L': rot('upperarm_L', roll=1.5), 'upperarm_R': rot('upperarm_R', roll=-1.5)}, -0.004),
    (60, {'chest': rot('chest', pitch=0), 'head': rot('head', yaw=0)}),
], True)


def stride(s_fwd):
    """One walking key: s_fwd = +1 with the left leg forward."""
    m = {}
    for s in 'LR':
        a = s_fwd if s == 'L' else -s_fwd
        m[f'thigh_{s}'] = rot(f'thigh_{s}', pitch=-24 * a)
        m[f'shin_{s}'] = rot(f'shin_{s}', pitch=6 if a > 0 else 22)
        m[f'foot_{s}'] = rot(f'foot_{s}', pitch=8 * a)
        m[f'upperarm_{s}'] = rot(f'upperarm_{s}', pitch=(14 if s == off else 6) * a)
    m['pelvis'] = rot('pelvis', yaw=6 * s_fwd)
    m['chest'] = rot('chest', yaw=-8 * s_fwd, pitch=4)
    return m


def passing(s_up):
    m = {}
    for s in 'LR':
        lift = s == s_up
        m[f'thigh_{s}'] = rot(f'thigh_{s}', pitch=-10 if lift else 4)
        m[f'shin_{s}'] = rot(f'shin_{s}', pitch=40 if lift else 4)
    m['chest'] = rot('chest', pitch=4)
    return m


# walk: one stride cycle (0.8 s loop)
clip('walk', [
    (1, stride(1), -0.022), (7, passing('R'), 0.002), (13, stride(-1), -0.022), (19, passing('L'), 0.002), (25, stride(1), -0.022),
], True)


def crouch(depth):
    m = {}
    for s in 'LR':
        m[f'thigh_{s}'] = rot(f'thigh_{s}', pitch=-30 * depth)
        m[f'shin_{s}'] = rot(f'shin_{s}', pitch=55 * depth)
        m[f'foot_{s}'] = rot(f'foot_{s}', pitch=-25 * depth)
        m[f'upperarm_{s}'] = rot(f'upperarm_{s}', pitch=12 * depth)
    m['chest'] = rot('chest', pitch=12 * depth)
    return m


def tuck():
    m = {}
    for s in 'LR':
        m[f'thigh_{s}'] = rot(f'thigh_{s}', pitch=-40)
        m[f'shin_{s}'] = rot(f'shin_{s}', pitch=60)
        m[f'foot_{s}'] = rot(f'foot_{s}', pitch=15)
        m[f'upperarm_{s}'] = rot(f'upperarm_{s}', pitch=-20, roll=18 * SIDE[s])
    m['chest'] = rot('chest', pitch=-4)
    return m


# jump: crouch, spring, tuck, land (1 s, once). The game moves the machine through the air; the clip only poses it.
clip('jump', [
    (1, {}), (6, crouch(1), -0.09), (10, {k: rot(k, pitch=-8) if k.startswith('thigh') else Quaternion() for k in names}, 0.0),
    (16, tuck()), (24, tuck()), (27, crouch(0.8), -0.07), (31, {}),
], False)

# fly: lean into a boost with the legs trailing (0.6 s loop)
fly = {}
for s in 'LR':
    fly[f'thigh_{s}'] = rot(f'thigh_{s}', pitch=14)
    fly[f'shin_{s}'] = rot(f'shin_{s}', pitch=32)
    fly[f'foot_{s}'] = rot(f'foot_{s}', pitch=30)
    fly[f'upperarm_{s}'] = rot(f'upperarm_{s}', pitch=28, roll=10 * SIDE[s])
    fly[f'forearm_{s}'] = rot(f'forearm_{s}', pitch=-10)
fly['pelvis'] = rot('pelvis', pitch=18)
fly['chest'] = rot('chest', pitch=8)
fly['head'] = rot('head', pitch=-20)
fly2 = dict(fly)
fly2['chest'] = rot('chest', pitch=11)
fly2['thigh_L'] = rot('thigh_L', pitch=20)
fly2['thigh_R'] = rot('thigh_R', pitch=10)
clip('fly', [(1, fly, 0.02), (10, fly2, 0.035), (19, fly, 0.02)], True)

# melee: wind up, strike, recover (0.9 s, once)
up = {f'upperarm_{main}': rot(f'upperarm_{main}', pitch=115, roll=-10 * SIDE[main]),
      f'forearm_{main}': rot(f'forearm_{main}', pitch=50),
      'chest': rot('chest', yaw=25 * SIDE[main], pitch=-6),
      f'thigh_{off}': rot(f'thigh_{off}', pitch=-18), f'shin_{off}': rot(f'shin_{off}', pitch=10)}
hitm = {f'upperarm_{main}': rot(f'upperarm_{main}', pitch=-60),
        f'forearm_{main}': rot(f'forearm_{main}', pitch=-15),
        'chest': rot('chest', yaw=-25 * SIDE[main], pitch=14),
        f'thigh_{off}': rot(f'thigh_{off}', pitch=-30), f'shin_{off}': rot(f'shin_{off}', pitch=20),
        f'thigh_{main}': rot(f'thigh_{main}', pitch=12)}
clip('melee', [(1, {}), (9, up, -0.01), (14, hitm, -0.04), (20, hitm, -0.04), (27, {})], False)

# shoot: aim, fire with recoil, lower (0.7 s, once)
if shot == 'arm':
    aim = {f'upperarm_{shot_hand}': rot(f'upperarm_{shot_hand}', pitch=-80, roll=-12 * SIDE[shot_hand]),
           f'forearm_{shot_hand}': rot(f'forearm_{shot_hand}', pitch=-5),
           'chest': rot('chest', yaw=12 * SIDE[shot_hand])}
    kick = dict(aim)
    kick[f'upperarm_{shot_hand}'] = rot(f'upperarm_{shot_hand}', pitch=-92, roll=-12 * SIDE[shot_hand])
    kick['chest'] = rot('chest', yaw=12 * SIDE[shot_hand], pitch=-5)
else:
    aim = {'chest': rot('chest', pitch=-4), 'thigh_L': rot('thigh_L', pitch=-10), 'thigh_R': rot('thigh_R', pitch=6),
           'shin_L': rot('shin_L', pitch=10)}
    kick = dict(aim)
    kick['chest'] = rot('chest', pitch=-12)
clip('shoot', [(1, {}), (7, aim), (10, kick, 0, 0.02), (14, aim), (21, {})], False)

# hit: knocked back and recover (0.45 s, once)
clip('hit', [(1, {}), (4, {'chest': rot('chest', pitch=-16, roll=6), 'head': rot('head', pitch=-14),
                           'upperarm_L': rot('upperarm_L', pitch=20), 'upperarm_R': rot('upperarm_R', pitch=20)}, 0, 0.03),
             (14, {})], False)

# destroyed: the knees go, the body slumps forward (1.2 s, once; the game topples the whole machine)
slump = {'chest': rot('chest', pitch=30, roll=10), 'head': rot('head', pitch=25, roll=12)}
for s in 'LR':
    slump[f'thigh_{s}'] = rot(f'thigh_{s}', pitch=-45)
    slump[f'shin_{s}'] = rot(f'shin_{s}', pitch=80)
    slump[f'foot_{s}'] = rot(f'foot_{s}', pitch=-30)
    slump[f'upperarm_{s}'] = rot(f'upperarm_{s}', pitch=-15, roll=-8 * SIDE[s])
    slump[f'forearm_{s}'] = rot(f'forearm_{s}', pitch=-20)
clip('destroyed', [(1, {}), (12, crouch(0.6), -0.06), (30, slump, -0.2), (36, slump, -0.2)], False)

# Project Vanguard clips (2026-12-22): dash, guard and overdrive.
# dash: a hard forward lean, legs trailing, arms swept back (held while the dash lasts)
dash = {'pelvis': rot('pelvis', pitch=24), 'chest': rot('chest', pitch=10), 'head': rot('head', pitch=-22)}
for s in 'LR':
    dash[f'thigh_{s}'] = rot(f'thigh_{s}', pitch=22 if s == 'L' else 8)
    dash[f'shin_{s}'] = rot(f'shin_{s}', pitch=30 if s == 'L' else 12)
    dash[f'upperarm_{s}'] = rot(f'upperarm_{s}', pitch=35, roll=-10 * SIDE[s])
    dash[f'forearm_{s}'] = rot(f'forearm_{s}', pitch=-20)
clip('dash', [(1, dash, -0.02), (8, dash, -0.025)], True)   # unused in play since M2b (the quick boosts are qb_*); kept for the gallery

# guard: crouched, both forearms raised across the front (held)
guard = dict(crouch(0.35))
for s in 'LR':
    guard[f'upperarm_{s}'] = rot(f'upperarm_{s}', pitch=-55, roll=14 * SIDE[s])
    guard[f'forearm_{s}'] = rot(f'forearm_{s}', pitch=-75)
guard['chest'] = rot('chest', pitch=8)
clip('guard', [(1, guard, -0.03), (20, guard, -0.035)], True)

# overdrive: the reactor surges; chest thrown back, arms flung out, then back to ready (0.8 s, once)
surge = {'chest': rot('chest', pitch=-12), 'head': rot('head', pitch=-16)}
for s in 'LR':
    surge[f'upperarm_{s}'] = rot(f'upperarm_{s}', roll=-38 * SIDE[s], pitch=-10)
    surge[f'forearm_{s}'] = rot(f'forearm_{s}', pitch=-25)
    surge[f'thigh_{s}'] = rot(f'thigh_{s}', roll=-6 * SIDE[s])
clip('overdrive', [(1, {}), (6, dict(crouch(0.4)), -0.04), (12, surge, 0.01), (20, surge, 0.01), (24, {})], False)

# Project Vanguard M2b clips (2026-12-22): the heavy, fast movement set (docs/spec MOVE-5..9). The game drives
# skate, brake, takeoff, pivot and the four quick-boost leans from the engine's gait; land and brace by hand.
def merge(*maps):
    out = {}
    for m in maps:
        out.update(m)
    return out


# skate: low glide on the leg boosters, the left leg leading, the right trailing, arms out a little (0.8 s loop)
def skate_pose(bob):
    m = {'pelvis': rot('pelvis', pitch=10), 'chest': rot('chest', pitch=9 + bob, yaw=2 * bob), 'head': rot('head', pitch=-12)}
    m['thigh_L'] = rot('thigh_L', pitch=-26)
    m['shin_L'] = rot('shin_L', pitch=42)
    m['foot_L'] = rot('foot_L', pitch=-14)
    m['thigh_R'] = rot('thigh_R', pitch=10)
    m['shin_R'] = rot('shin_R', pitch=48)
    m['foot_R'] = rot('foot_R', pitch=10)
    for s_ in 'LR':
        m[f'upperarm_{s_}'] = rot(f'upperarm_{s_}', pitch=18, roll=-9 * SIDE[s_])
        m[f'forearm_{s_}'] = rot(f'forearm_{s_}', pitch=-22)
    return m


clip('skate', [(1, skate_pose(0), -0.07), (12, skate_pose(1.5), -0.078), (24, skate_pose(0), -0.07)], True)

# brake: the skid; thrown back over braced legs, arms forward for balance (held)
brake = {'pelvis': rot('pelvis', pitch=-14), 'chest': rot('chest', pitch=-9), 'head': rot('head', pitch=14)}
brake['thigh_L'] = rot('thigh_L', pitch=-42)
brake['shin_L'] = rot('shin_L', pitch=28)
brake['foot_L'] = rot('foot_L', pitch=8)
brake['thigh_R'] = rot('thigh_R', pitch=-12)
brake['shin_R'] = rot('shin_R', pitch=46)
brake['foot_R'] = rot('foot_R', pitch=-18)
for s in 'LR':
    brake[f'upperarm_{s}'] = rot(f'upperarm_{s}', pitch=-34, roll=-14 * SIDE[s])
    brake[f'forearm_{s}'] = rot(f'forearm_{s}', pitch=-30)
clip('brake', [(1, brake, -0.08), (10, brake, -0.085)], True)

# land: the stomp; a deep crouch that soaks the fall, then up (0.5 s, once, timed by the game)
land_deep = merge(crouch(1.15), {'chest': rot('chest', pitch=20), 'head': rot('head', pitch=-16)})
for s in 'LR':
    land_deep[f'upperarm_{s}'] = rot(f'upperarm_{s}', pitch=20, roll=-22 * SIDE[s])
clip('land', [(1, crouch(0.5), -0.05), (3, land_deep, -0.13), (7, land_deep, -0.12), (15, {}, 0)], False)

# takeoff: the squat before the climb (held while the engine's takeoff timer runs)
squat = merge(crouch(0.85), {'chest': rot('chest', pitch=14)})
clip('takeoff', [(1, squat, -0.08), (6, squat, -0.085)], True)

# brace: heavy fire; dropped into a wide stance, the right leg back (once, timed by the game)
brace = merge(crouch(0.5), {'chest': rot('chest', pitch=-8), 'thigh_R': rot('thigh_R', pitch=18), 'shin_R': rot('shin_R', pitch=34)})
clip('brace', [(1, {}), (3, brace, -0.05), (10, brace, -0.05), (18, {}, 0)], False)

# pivot: standing, the legs step round under the torso (0.5 s loop)
step_l = {'thigh_L': rot('thigh_L', pitch=-18), 'shin_L': rot('shin_L', pitch=40), 'foot_L': rot('foot_L', pitch=-8)}
step_r = {'thigh_R': rot('thigh_R', pitch=-18), 'shin_R': rot('shin_R', pitch=40), 'foot_R': rot('foot_R', pitch=-8)}
clip('pivot', [(1, {}, -0.01), (4, step_l, 0.005), (8, {}, -0.015), (11, step_r, 0.005), (15, {}, -0.01)], True)

# quick boosts and the held glide (owner 2026-12-25: "where did my dash animation go"; the D28 boost reference). Each
# boost is a move in eight directions: a knee dip (key 3), the snap (5: legs pulled together, knees bent, both feet off
# the ground side by side and swept opposite the travel), the hold (8), the touchdown dip (10), a short skid (12) and
# the settle (14). The whole-frame tilt into the boost, the hip whip of a chained boost and the upper body's aim on the
# target are laid on in the game (src/client/vanguard.ts), so the clips keep the torso square and the arms at the ready.
# Every key is fitted to the ground on the real mesh: grounded keys stand on it, airborne ones clear it by `lift`.
_masks = {}


def _mesh_z(pm):
    """Pose `pm` with the pelvis at rest height; the deformed mesh's vertices (body frame)."""
    if arm.animation_data:   # the clips' tracks would override the pose (the export unmutes them again)
        arm.animation_data.action = None
        for tr in arm.animation_data.nla_tracks:
            tr.mute = True
    for pb in pose:
        pb.rotation_quaternion = pm.get(pb.name, Quaternion())
    pose['pelvis'].location = Vector((0, 0, 0))
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    ev = body.evaluated_get(dg)
    me = ev.to_mesh()
    a = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', a)
    ev.to_mesh_clear()
    return a.reshape(-1, 3)


def _mask(bone):
    if bone not in _masks:
        vg = body.vertex_groups.get(bone)
        m = np.zeros(len(body.data.vertices), bool)
        if vg is not None:
            gi = vg.index
            for vtx in body.data.vertices:
                for g in vtx.groups:
                    if g.group == gi and g.weight > 0.5:
                        m[vtx.index] = True
        _masks[bone] = m
    return _masks[bone]


BOOST_LOG = []


def fit(pm, lift=0.0, label=None, travel=None):
    """The pelvis drop that puts the lowest point of the mesh `lift` above the ground; logs the leg checks."""
    v = _mesh_z(pm)
    z = lift - v[:, 2].min()
    if label:
        fl, fr = v[_mask('foot_L')], v[_mask('foot_R')]
        legL = np.concatenate([v[_mask(b)] for b in ('thigh_L', 'shin_L', 'foot_L')])
        legR = np.concatenate([v[_mask(b)] for b in ('thigh_R', 'shin_R', 'foot_R')])
        from mathutils.kdtree import KDTree
        sub = legR[:: max(1, len(legR) // 1500)]
        kd = KDTree(len(sub))
        for n, q in enumerate(sub):
            kd.insert(Vector(q), n)
        kd.balance()
        gap = min(kd.find(Vector(q))[2] for q in legL[:: max(1, len(legL) // 1500)])
        hips = J('hips')
        trail = ''
        if travel is not None:   # feet centre against the hips, in machine terms (x left, y forward = body -Y)
            c = (fl.mean(0) + fr.mean(0)) / 2
            d = Vector((c[0] - hips.x, -(c[1] - hips.y)))
            t = Vector(travel)
            trail = f'  feet {"behind" if d.dot(t) < 0 else "AHEAD OF"} the travel ({d.dot(t) / max(t.length, 1e-6):+.3f})'
        BOOST_LOG.append(f'{label}: soles L {fl[:, 2].min() + z:+.3f} R {fr[:, 2].min() + z:+.3f}  '
                         f'level diff {abs(fl[:, 2].min() - fr[:, 2].min()):.3f}  leg gap {gap:.3f}{trail}')
    return z


def ready_arms(m, sweep=0.0):
    """Arms at the ready for the upper body's aim: elbows bent, hands forward, swept back a little by the burst."""
    for s_ in 'LR':
        m[f'upperarm_{s_}'] = rot(f'upperarm_{s_}', pitch=-10 + sweep, roll=-8 * SIDE[s_])
        m[f'forearm_{s_}'] = rot(f'forearm_{s_}', pitch=-42)
    return m


def boost_pose(dx, dy, deep=0.0):
    """The snap for travel (dx, dy) in machine terms (x the machine's left, y forward): both legs pulled together,
    knees bent, swept the opposite way; the hips turned a little toward a sideways travel."""
    hy = 20 * dx * (1 if dy >= -0.2 else -1)   # the hips turn toward a sideways travel; the chest turns back, square to the aim
    m = {'pelvis': rot('pelvis', yaw=hy, roll=5 * dx), 'chest': rot('chest', pitch=4 * dy, yaw=-hy),
         'head': rot('head', pitch=-4 * dy)}
    back = dy < -0.2
    th_pitch = (4 + 16 * dy + 4 * deep) if not back else (6 + 44 * dy - 4 * deep)   # forward: feet swept back; back: thrown forward
    knee = (42 + 8 * deep) if not back else (22 + 4 * deep)
    for s_ in 'LR':
        inward = -4 * SIDE[s_]                    # pull the knees together
        m[f'thigh_{s_}'] = rot(f'thigh_{s_}', pitch=th_pitch, roll=-26 * dx + inward)
        m[f'shin_{s_}'] = rot(f'shin_{s_}', pitch=knee)
        m[f'foot_{s_}'] = rot(f'foot_{s_}', pitch=(22 if not back else -6) + 8 * abs(dx))
    return ready_arms(m, sweep=12 * dy)


def dip(depth, dy=0.0, dx=0.0):
    """A knee dip on the ground; `dy`, `dx` tip the hips back from a travel (the skid)."""
    m = merge(crouch(depth), {'pelvis': rot('pelvis', pitch=-8 * dy, roll=2 * dx)})
    return ready_arms(m)


QB_DIRS = {'f': (0, 1), 'fl': (0.707, 0.707), 'l': (1, 0), 'bl': (0.707, -0.707),
           'b': (0, -1), 'br': (-0.707, -0.707), 'r': (-1, 0), 'fr': (-0.707, 0.707)}
for tag, (dx, dy) in QB_DIRS.items():
    name = f'qb_{tag}'
    k1, k3 = dip(0.1), dip(0.42)
    k5, k8 = boost_pose(dx, dy), boost_pose(dx, dy, deep=1)
    k10, k12, k14 = dip(0.62, dy, dx), dip(0.3, dy * 0.6, dx * 0.6), dip(0.12)
    clip(name, [(1, k1, fit(k1)), (3, k3, fit(k3)), (5, k5, fit(k5, 0.04, f'{name} snap', (dx, dy))),
                (8, k8, fit(k8, 0.045, f'{name} hold', (dx, dy))), (10, k10, fit(k10, 0, f'{name} touchdown')),
                (12, k12, fit(k12)), (14, k14, fit(k14))], False)

# glide: the held boost (DASH-6). A low hover on the leg boosters, both feet a little off the ground side by side,
# knees bent about 30 degrees; a slow bob. The lean, the bank into turns and the leg sway are laid on in the game.
def glide_pose(bob):
    m = {'pelvis': rot('pelvis', pitch=2 * bob)}
    for s_ in 'LR':
        m[f'thigh_{s_}'] = rot(f'thigh_{s_}', pitch=-14 + 3 * bob, roll=-3 * SIDE[s_])
        m[f'shin_{s_}'] = rot(f'shin_{s_}', pitch=30 + 2 * bob)
        m[f'foot_{s_}'] = rot(f'foot_{s_}', pitch=16)
    return ready_arms(m, sweep=6)


g0, g1 = glide_pose(0), glide_pose(1)
clip('glide', [(1, g0, fit(g0, 0.03, 'glide', (0, 1))), (15, g1, fit(g1, 0.036)), (30, g0, fit(g0, 0.03))], True)
for line in BOOST_LOG:
    print('BOOST', line, flush=True)

# blade moves (M2b, owner 2026-12-22: "accentuated slashes, with different attack patterns"). The blade rides the
# left arm (main hand). Each move is keyed 1 ready, 4 wind-up, 7 strike, 10 follow-through, 14 recovered; the game
# times key 7 to the engine's strike moment. Combos are chosen in the game from these six.
def armL(pitch=0.0, roll=0.0, fore=0.0):
    return {f'upperarm_{main}': rot(f'upperarm_{main}', pitch=pitch, roll=roll * SIDE[main]), f'forearm_{main}': rot(f'forearm_{main}', pitch=fore)}


def guard_off(p=18):
    """The rifle arm held out of the way for balance."""
    return {f'upperarm_{off}': rot(f'upperarm_{off}', pitch=p, roll=-22 * SIDE[off]), f'forearm_{off}': rot(f'forearm_{off}', pitch=-30)}


def torso_pose(cy=0.0, cp=0.0, py=0.0, hy=0.0, hp=0.0):
    return {'chest': rot('chest', yaw=cy * SIDE[main], pitch=cp), 'pelvis': rot('pelvis', yaw=py * SIDE[main]), 'head': rot('head', yaw=hy * SIDE[main], pitch=hp)}


def legs(lead=0.0, lead_knee=0.0, rear=0.0, rear_knee=0.0):
    return {f'thigh_{main}': rot(f'thigh_{main}', pitch=lead), f'shin_{main}': rot(f'shin_{main}', pitch=lead_knee),
            f'foot_{main}': rot(f'foot_{main}', pitch=-lead * 0.4),
            f'thigh_{off}': rot(f'thigh_{off}', pitch=rear), f'shin_{off}': rot(f'shin_{off}', pitch=rear_knee)}


def slash(name, wind, strike, follow, zw=-0.02, zs=-0.05, zf=-0.05):
    clip(name, [(1, {}), (4, wind, zw), (7, strike, zs), (10, follow, zf), (14, {}, 0)], False)


# diagonal down: from high behind the blade shoulder down across the body
slash('slash_dd',
      merge(armL(115, -45, 40), torso_pose(32, -10, 12, -14), legs(-8, 10, 12, 14), guard_off(10)),
      merge(armL(-55, 22, -5), torso_pose(-16, 16, -8, 8, 6), legs(-34, 40, 18, 20), guard_off(24)),
      merge(armL(-22, 58, -10), torso_pose(-38, 24, -14, 18, 12), crouch(0.35), legs(-36, 48, 20, 30), guard_off(28)), -0.02, -0.06, -0.08)
# rising cut: from low across the body up and out over the blade shoulder
slash('slash_ru',
      merge(armL(-22, 62, -20), torso_pose(-42, 20, -12, 18, 8), crouch(0.5), guard_off(20)),
      merge(armL(-102, -24, -5), torso_pose(12, -6, 6, -6, -6), legs(-22, 26, 10, 18), guard_off(28)),
      merge(armL(-160, -46, 0), torso_pose(36, -16, 12, -16, -14), legs(-6, 8, 4, 8), guard_off(34)), -0.07, -0.03, 0.01)
# forehand sweep: from out to the blade side flat across the front
slash('slash_fh',
      merge(armL(15, -88, -15), torso_pose(46, 0, 16, -22), legs(-10, 16, 14, 18), guard_off(12)),
      merge(armL(-88, -4, 0), torso_pose(0, 6, 0, 0), legs(-26, 32, 16, 20), guard_off(24)),
      merge(armL(-64, 66, -10), torso_pose(-52, 8, -16, 26), legs(-20, 30, 20, 26), guard_off(30)), -0.03, -0.05, -0.05)
# backhand sweep: from across the body flat out to the blade side
slash('slash_bh',
      merge(armL(-55, 72, -60), torso_pose(-52, 8, -16, 26), legs(-14, 18, 10, 16), guard_off(26)),
      merge(armL(-90, -10, -4), torso_pose(6, 4, 2, 0), legs(-24, 30, 16, 20), guard_off(20)),
      merge(armL(8, -92, -8), torso_pose(48, 2, 16, -24), legs(-18, 26, 22, 28), guard_off(12)), -0.03, -0.05, -0.05)
# overhead slam: blade raised high behind, brought straight down into a deep crouch
slash('slash_oh',
      merge(armL(160, -10, 30), torso_pose(8, -18, 0, 0, -12), legs(-22, 12, 8, 10), guard_off(-20)),
      merge(armL(-48, 0, -5), torso_pose(0, 30, 0, 0, 14), crouch(0.8), guard_off(30)),
      merge(armL(-26, 4, -5), torso_pose(0, 34, 0, 0, 16), crouch(0.95), guard_off(34)), 0.02, -0.1, -0.11)
# thrust: blade drawn back along the forearm, driven straight out in a long lunge
slash('slash_th',
      merge(armL(48, -15, -95), torso_pose(36, -4, 12, -18), legs(-6, 14, 16, 16), guard_off(8)),
      merge(armL(-92, 0, 0), torso_pose(-22, 12, -10, 10, 6), legs(-48, 58, 36, 26), guard_off(34)),
      merge(armL(-88, 2, 0), torso_pose(-24, 14, -12, 12, 8), legs(-50, 62, 38, 28), guard_off(36)), -0.03, -0.07, -0.08)

if inspect:
    # pose tests: render the key poses
    for name, frame in (('walk', 1), ('jump', 16), ('fly', 1), ('melee', 9), ('melee', 14), ('shoot', 10), ('destroyed', 36),
                        ('dash', 1), ('guard', 1), ('overdrive', 14), ('skate', 1), ('brake', 1), ('land', 3), ('takeoff', 1),
                        ('brace', 5), ('pivot', 4), ('qb_f', 3), ('qb_f', 5), ('qb_fl', 5), ('qb_l', 5), ('qb_bl', 5), ('qb_b', 5),
                        ('qb_br', 5), ('qb_r', 5), ('qb_fr', 5), ('qb_f', 10), ('qb_l', 12), ('glide', 1),
                        ('slash_dd', 4), ('slash_dd', 7), ('slash_ru', 4), ('slash_ru', 10), ('slash_fh', 4), ('slash_fh', 10),
                        ('slash_bh', 4), ('slash_bh', 10), ('slash_oh', 4), ('slash_oh', 7), ('slash_th', 4), ('slash_th', 7)):
        arm.animation_data.action = bpy.data.actions[name]
        for tr in arm.animation_data.nla_tracks:
            tr.mute = True
        bpy.context.scene.frame_set(frame)
        render_views(f'pose_{name}{frame}')
    sys.exit(0)

# ---------------------------------------------------------------- export at game scale
k = HEAD_TOP / spec['joints']['head_top'][2]
arm.scale = (k, k, k)
for m in bpy.data.materials:
    if m and m.use_nodes:
        bsdf = m.node_tree.nodes.get('Principled BSDF')
        if bsdf:
            bsdf.inputs['Metallic'].default_value = 0.0
            bsdf.inputs['Roughness'].default_value = 0.5
for tr in arm.animation_data.nla_tracks:
    tr.mute = False
bpy.context.scene.frame_set(1)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(
    filepath=out_glb, export_format='GLB', use_selection=True, export_animations=True,
    export_animation_mode='NLA_TRACKS', export_skins=True, export_def_bones=False, export_extras=False,  # extras carried a local temp path
    export_apply=False, export_image_format='JPEG', export_jpeg_quality=88, export_optimize_animation_size=True)
sys.path.insert(0, HERE)
import pack_glb  # noqa: E402
pack_glb.pack(out_glb)
arm.scale = (1, 1, 1)
print(f'{uid}: wrote {out_glb} ({os.path.getsize(out_glb) / 1e6:.2f} MB)', flush=True)
