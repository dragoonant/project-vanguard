r"""Build a machine from separate rigid parts on the rig of `rig_machine.py` (the "parts" test, 2026-12-23).

Called by `rig_machine.py` when the rig table entry has a `parts` list. The whole-body mesh is still loaded and weighted
first, only to measure where each bone's armour sits; then every part mesh (one Hunyuan job each, in
`~/Hunyuan3D-2/outputs/pv_part_<src>/textured.glb`) is turned, scaled and moved onto that region, and the whole-body
mesh is deleted. The parts are joined into one mesh in which every vertex has a weight of 1 on its part's bone (rigid:
no blending), and their textures are packed into one atlas, so the frame is one draw call with one texture. The clips
are keyed on the armature as before, so the same 31 clips play.

`atlas` in the rig entry (optional): {size: 2048, big: ['torso']}; the `big` parts get a cell of half the atlas side,
the rest a quarter.

Each entry of `parts`:
  src      the part job (`pv_part_<src>`)
  bone     the bone it rides on
  region   {bones: [...], box: [[lo], [hi]] (optional), not: [[[lo], [hi]], ...] (optional)}: the target region,
           in the body frame, as the vertices whose main bone is in `bones`, inside `box` and outside every `not` box
  target   [[lo], [hi]]: the target box given directly instead (a part whose live region is cut up by its neighbours)
  mirror   true to mirror the part across X (a left part made from a right-side concept); it also takes the target
           of its right-side twin (same src), mirrored across the middle, so both sides come out the same size
  align    a long part (a limb, a gun): stand its main axis upright (Hunyuan copies the concept's lean), lean it along
           its bone, then fit its length to the region; its thickness stays within 20% of its own proportions
  yaw      degrees about Z that turn the generated mesh to face -Y (default 0: Hunyuan squares most parts to the
           front even from a three-quarter concept); `span` searches +- that many degrees around it for the tightest box
  sym      centre part: find the yaw by left-right mirror symmetry instead
  flip     turn the part 180 degrees (it came out facing backwards)
  split    {bone, from, to}: vertices past joint `to` along `from`->`to` ride `bone` instead (a forearm-and-hand part
           split at the wrist)
  carve    [{bone, boxes: [[[lo], [hi]], ...]}, ...]: vertices inside a box (after fitting, in the body frame) ride that
           bone instead (each back cannon, which folds forward on its own bone)
  centre   'bone': centre the part across on its bone's joint line, not on the old mesh's region (limbs, the rifle)
  pad      overall oversize (default 1.04) so neighbouring parts overlap at the joints instead of leaving gaps
"""
import math
import os

import bpy
import numpy as np
from PIL import Image
from mathutils import Matrix, Vector


def _import(path):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.context.scene.objects if o not in before]
    meshes = [o for o in new if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    for o in new:
        if o is not ob and o.name in bpy.data.objects:
            bpy.data.objects.remove(o)
    ob.data.transform(ob.matrix_world)
    ob.matrix_world = Matrix.Identity(4)
    return ob


def _verts(ob):
    a = np.empty(len(ob.data.vertices) * 3)
    ob.data.vertices.foreach_get('co', a)
    return a.reshape(-1, 3)


def _box(v, lo=1.0, hi=99.0):
    return np.percentile(v, lo, axis=0), np.percentile(v, hi, axis=0)


def _best_yaw(v, guess, span=0):
    best, area = guess, 1e9
    for d in range(-span, span + 1):
        a = math.radians(guess + d)
        c, s = math.cos(a), math.sin(a)
        xy = v[:, :2] @ np.array([[c, s], [-s, c]])
        lo, hi = np.percentile(xy, 1, axis=0), np.percentile(xy, 99, axis=0)
        ar = float(np.prod(hi - lo))
        if ar < area:
            best, area = guess + d, ar
    return best


def _sym_yaw(v):
    """The yaw (0..178 degrees) that makes the part most mirror-symmetric across X = 0: centre parts face -Y or +Y."""
    from mathutils.kdtree import KDTree
    rng = np.random.default_rng(1)
    pts = v[rng.choice(len(v), min(3000, len(v)), replace=False)]
    best, score = 0, 1e9
    for d in range(0, 180, 2):
        a = math.radians(d)
        c, s = math.cos(a), math.sin(a)
        r = pts @ np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])
        r[:, 0] -= np.median(r[:, 0])
        kd = KDTree(len(r))
        for i, q in enumerate(r):
            kd.insert(q, i)
        kd.balance()
        m = r * np.array([-1, 1, 1])
        sc = float(np.mean([kd.find(q)[2] for q in m[::3]]))
        if sc < score:
            best, score = d, sc
    return best


def _align_long_axis(ob):
    """Stand a long part upright: turn its main axis onto Z."""
    pv = _verts(ob)
    c = pv - pv.mean(0)
    _, vec = np.linalg.eigh(c.T @ c)
    e = Vector(vec[:, 2]).normalized()
    if e.z < 0:
        e = -e
    ob.data.transform(e.rotation_difference(Vector((0, 0, 1))).to_matrix().to_4x4())


def _region_box(p, main, names, v):
    sel = np.isin(main, [names.index(b) for b in p['region']['bones']])
    if 'box' in p['region']:
        lo, hi = np.array(p['region']['box'][0]), np.array(p['region']['box'][1])
        sel &= np.all((v >= lo) & (v <= hi), axis=1)
    for nb in p['region'].get('not', []):
        lo, hi = np.array(nb[0]), np.array(nb[1])
        sel &= ~np.all((v >= lo) & (v <= hi), axis=1)
    tv = v[sel]
    if len(tv) < 50:
        raise SystemExit(f'part {p["src"]} on {p["bone"]}: only {len(tv)} target vertices')
    return _box(tv)


def build(body, arm, names, weights, v, spec, hy, joints):
    main = weights.argmax(1)
    parts = spec['parts']
    boxes = [(np.array(p['target'][0]), np.array(p['target'][1])) if 'target' in p else _region_box(p, main, names, v)
             for p in parts]
    # a mirrored left part takes its right twin's target mirrored across the machine's middle, so both sides match
    mid = (joints['shoulder_L'][0] + joints['shoulder_R'][0]) / 2
    for i, p in enumerate(parts):
        if not p.get('mirror'):
            continue
        twin = [j for j, q in enumerate(parts) if q['src'] == p['src'] and not q.get('mirror')
                and q['bone'].replace('_R', '_L') == p['bone']]
        if twin:
            lo, hi = boxes[twin[0]]
            boxes[i] = (np.array([2 * mid - hi[0], lo[1], lo[2]]), np.array([2 * mid - lo[0], hi[1], hi[2]]))

    report = []
    for p, (tlo, thi) in zip(parts, boxes):
        src = os.path.join(hy, 'pv_part_' + p['src'], 'textured.glb')
        if not os.path.exists(src):
            print(f'part {p["src"]} -> {p["bone"]}: no {src}, skipped', flush=True)
            continue
        ob = _import(src)
        ob.name = f'part_{p["src"]}_{p["bone"]}'
        if p.get('align'):
            _align_long_axis(ob)
        pv = _verts(ob)
        if p.get('align'):
            # lean it along its bone (the rest pose is not quite upright), about the part's own middle
            b = arm.data.bones[p['bone']]
            up = (b.tail_local - b.head_local).normalized()
            up = up if up.z > 0 else -up
            mid = Vector(pv.mean(0))
            tilt = Vector((0, 0, 1)).rotation_difference(up).to_matrix().to_4x4()
            ob.data.transform(Matrix.Translation(mid) @ tilt @ Matrix.Translation(-mid))
            pv = _verts(ob)
        yaw = _sym_yaw(pv) if p.get('sym') else _best_yaw(pv, p.get('yaw', 0), p.get('span', 0))
        yaw += 180 if p.get('flip') else 0
        ob.data.transform(Matrix.Rotation(math.radians(yaw), 4, 'Z'))
        if p.get('mirror'):
            ob.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
            ob.data.flip_normals()
        pv = _verts(ob)
        plo, phi = _box(pv)
        size_t, size_p = thi - tlo, np.maximum(phi - plo, 1e-6)
        s = size_t / size_p
        g = float(np.prod(s)) ** (1 / 3)
        if p.get('align'):
            # a long part fits its length to the region and keeps near its own thickness (within 20% of it)
            s = np.array([np.clip(s[0], s[2] * 0.8, s[2] * 1.2), np.clip(s[1], s[2] * 0.8, s[2] * 1.2), s[2]])
        else:
            s = np.clip(s, g * 0.75, g * 1.33)   # keep the part's own proportions within +-30%
        s = s * p.get('pad', 1.04)
        c_t, c_p = (tlo + thi) / 2, (plo + phi) / 2
        if p.get('centre') == 'bone':
            # a limb sits on its joint line: the old mesh's armour leaks toward the body, so its box centre is off
            bn = arm.data.bones[p['bone']]
            h, t = np.array(bn.head_local), np.array(bn.tail_local)
            u = np.clip((c_t[2] - h[2]) / (t[2] - h[2]), 0, 1) if abs(t[2] - h[2]) > 1e-6 else 0.5
            c_t = np.array([*(h + (t - h) * u)[:2], c_t[2]])
        ob.data.transform(Matrix.Translation(Vector(c_t)) @ Matrix.Diagonal((*s, 1)) @ Matrix.Translation(Vector(-c_p)))

        # every vertex rides one bone with a weight of 1; a split part's far end rides the next bone (a hand)
        n = len(ob.data.vertices)
        far = np.zeros(n, bool)
        if 'split' in p:
            a, b = np.array(joints[p['split']['from']]), np.array(joints[p['split']['to']])
            far = ((_verts(ob) - a) @ (b - a) / ((b - a) @ (b - a))) > 1.0
        carves = []
        pv = _verts(ob)
        for c in p.get('carve', []):
            m = np.zeros(n, bool)
            for lo, hi in c['boxes']:
                m |= np.all((pv >= np.array(lo)) & (pv <= np.array(hi)), axis=1)
            carves.append((c['bone'], m))
        carved = np.zeros(n, bool)
        for _, m in carves:
            carved |= m
        far &= ~carved
        for bone, mask in ((p['bone'], ~far & ~carved), (p.get('split', {}).get('bone'), far), *carves):
            if bone and mask.any():
                ob.vertex_groups.new(name=bone).add([int(i) for i in np.nonzero(mask)[0]], 1.0, 'REPLACE')
        ob['src'] = p['src']
        report.append((ob, p['bone'], len(ob.data.polygons)))
        print(f'part {p["src"]} -> {p["bone"]}: yaw {yaw}, scale {np.round(s, 3).tolist()}, '
              f'target {np.round(size_t, 3).tolist()}', flush=True)

    bpy.data.objects.remove(body)
    out = _atlas_and_join([r[0] for r in report], arm, spec.get('atlas', {}))
    print(f'parts: {len(report)} parts, {len(out.data.polygons)} faces, one mesh, one atlas', flush=True)
    return out


def _image_of(ob):
    for n in ob.active_material.node_tree.nodes:
        if n.type == 'TEX_IMAGE' and n.image:
            return n.image
    raise SystemExit(f'{ob.name}: no texture')


def _atlas_and_join(pieces, arm, opts):
    """Pack the parts' textures into one atlas (mirrored twins share theirs), move each piece's UVs into its cell, give
    every vertex a weight of 1 on its own bone and join the pieces into one skinned mesh: one draw call, one texture."""
    A = opts.get('size', 2048)
    big = set(opts.get('big', ['torso']))            # these get a cell of A/2; the rest A/4
    margin = 4                                        # edge pixels repeated around each cell, against mip bleed
    srcs = list(dict.fromkeys(o['src'] for o in pieces))
    srcs.sort(key=lambda k: k not in big)
    used = [[False] * 4 for _ in range(4)]           # the atlas as a 4 x 4 grid of small cells
    cells = {}
    for k in srcs:
        n = 2 if k in big else 1
        spot = next(((r, c) for r in range(0, 5 - n) for c in range(0, 5 - n)
                     if all(not used[r + i][c + j] for i in range(n) for j in range(n))), None)
        if spot is None:
            raise SystemExit(f'atlas: no room for {k}')
        for i in range(n):
            for j in range(n):
                used[spot[0] + i][spot[1] + j] = True
        cells[k] = (spot[1] * A // 4, spot[0] * A // 4, n * A // 4)   # x, y from the top-left, size, in pixels
    atlas = Image.new('RGBA', (A, A), (128, 128, 128, 255))
    for k, (x, y, S) in cells.items():
        img = _image_of(next(o for o in pieces if o['src'] == k))
        w, h = img.size
        px = np.empty(w * h * 4, np.float32)
        img.pixels.foreach_get(px)
        im = Image.fromarray((np.flipud(px.reshape(h, w, 4)) * 255).clip(0, 255).astype(np.uint8), 'RGBA')
        atlas.paste(im.resize((S, S), Image.LANCZOS), (x, y))                                  # the edges, stretched
        atlas.paste(im.resize((S - 2 * margin, S - 2 * margin), Image.LANCZOS), (x + margin, y + margin))
    for o in pieces:
        x, y, S = cells[o['src']]
        uv = o.data.uv_layers.active.data
        a = np.empty(len(uv) * 2)
        uv.foreach_get('uv', a)
        a = a.reshape(-1, 2)
        a[:, 0] = (x + margin + a[:, 0] * (S - 2 * margin)) / A
        a[:, 1] = 1 - (y + margin + (1 - a[:, 1]) * (S - 2 * margin)) / A
        uv.foreach_set('uv', a.ravel())

    img = bpy.data.images.new('vanguard_atlas', A, A, alpha=False)
    img.pixels.foreach_set((np.flipud(np.asarray(atlas, np.float32) / 255)).ravel())
    img.pack()
    mat = bpy.data.materials.new('vanguard_parts')
    mat.use_nodes = True
    tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
    tex.image = img
    bsdf = mat.node_tree.nodes['Principled BSDF']
    mat.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])

    bpy.ops.object.select_all(action='DESELECT')
    for o in pieces:
        o.select_set(True)
    bpy.context.view_layer.objects.active = pieces[0]
    bpy.ops.object.join()
    out = bpy.context.view_layer.objects.active
    out.name = 'vanguard_parts'
    out.data.materials.clear()
    out.data.materials.append(mat)
    for poly in out.data.polygons:
        poly.material_index = 0
    for m in [m for m in bpy.data.materials if m is not mat]:
        bpy.data.materials.remove(m)
    out.parent = arm
    mod = out.modifiers.new('rig', 'ARMATURE')
    mod.object = arm
    return out
