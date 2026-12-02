"""Before/after SIMULATION for the Fray Bray page: a plaster mannequin bust with particle hair.

The bust is Blender Studio's CC0 «Human Base Meshes» realistic head, painted as a matte mannequin so nobody can
mistake it for a client. «antes» thins the temples and the crown (a typical male pattern); «despues» is a full,
short natural cut. The page labels every one of these images as a simulation.

Run:
  blender -b --factory-startup --python mannequin.py -- --variant despues --view front --out ../out/front-despues.png
Options: --variant antes|despues  --view front|crown|side  --size 1000 (height = 1.25x)  --samples 96
         --density 2e6  --debug  (renders the hair-density mask instead, fast)
"""
import bpy, bmesh, math, sys, argparse, os
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument('--variant', default='despues')
ap.add_argument('--view', default='front')
ap.add_argument('--out', default='//mannequin.png')
ap.add_argument('--size', type=int, default=1000)
ap.add_argument('--samples', type=int, default=96)
ap.add_argument('--density', type=float, default=2.0e6)  # strands per square metre of full scalp
ap.add_argument('--debug', action='store_true')
args = ap.parse_args(argv)

BUNDLE = os.path.expanduser('~/Tools/Blender/assets/human-base-meshes-bundle-v1.4.1/human_base_meshes_bundle.blend')
HEAD = 'GEO-head_sculpting_realistic'

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
scene = bpy.context.scene


def srgb(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x / 12.92) if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4) for x in c) + (1.0,)


# ---------------------------------------------------------------- the bust
with bpy.data.libraries.load(BUNDLE, link=False) as (src, dst):
    dst.objects = [n for n in src.objects if n == HEAD or n.startswith(HEAD + '.')]
parts = [o for o in dst.objects if o is not None]
for o in parts:
    scene.collection.objects.link(o)
head = bpy.data.objects[HEAD]
OFFSET = Vector((-1.786, 0.0, -0.498))

# bake transforms and the multires level, so every part is plain geometry centred on x = 0
dg = bpy.context.evaluated_depsgraph_get()
for o in parts:
    if o.type != 'MESH':
        continue
    world = o.matrix_world.copy()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    me.transform(Matrix.Translation(OFFSET) @ world)
    o.parent = None
    o.modifiers.clear()
    o.data = me
    o.matrix_world.identity()
sub = head.modifiers.new('subd', 'SUBSURF')
sub.levels = 1
sub.render_levels = 2
head.data.shade_smooth()
for o in parts:
    if o.type == 'MESH':
        o.data.shade_smooth()

plaster = bpy.data.materials.new('plaster')
plaster.use_nodes = True
pb = plaster.node_tree.nodes['Principled BSDF']
pb.inputs['Base Color'].default_value = srgb('#d6d1c8')
pb.inputs['Roughness'].default_value = 0.62
pb.inputs['Subsurface Weight'].default_value = 0.08
pb.inputs['Subsurface Radius'].default_value = (0.004, 0.003, 0.002)
noise = plaster.node_tree.nodes.new('ShaderNodeTexNoise')
noise.inputs['Scale'].default_value = 900
bump = plaster.node_tree.nodes.new('ShaderNodeBump')
bump.inputs['Strength'].default_value = 0.025
plaster.node_tree.links.new(noise.outputs['Fac'], bump.inputs['Height'])
plaster.node_tree.links.new(bump.outputs['Normal'], pb.inputs['Normal'])
for o in parts:
    if o.type == 'MESH':
        o.data.materials.clear()
        o.data.materials.append(plaster)

# ---------------------------------------------------------------- scalp mask
C = Vector((0.0, -0.03, 0.27))  # rough skull centre, at eye height

AFTER = [(0, 33), (30, 31), (50, 25), (62, 15), (70, -8), (76, -20), (84, -20), (91, 8), (117, 8), (126, -30),
         (150, -44), (180, -48)]
BEFORE = [(0, 41), (22, 47), (42, 44), (58, 26), (68, 4), (76, -16), (84, -18), (91, 9), (117, 9), (126, -28),
          (150, -42), (180, -46)]


def interp(table, a):
    for (a0, e0), (a1, e1) in zip(table, table[1:]):
        if a0 <= a <= a1:
            t = (a - a0) / (a1 - a0)
            return e0 + (e1 - e0) * t
    return table[-1][1]


def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def ang_between(az1, el1, az2, el2):
    a1, b1, a2, b2 = map(math.radians, (az1, el1, az2, el2))
    v1 = Vector((math.cos(b1) * math.sin(a1), math.cos(b1) * math.cos(a1), math.sin(b1)))
    v2 = Vector((math.cos(b2) * math.sin(a2), math.cos(b2) * math.cos(a2), math.sin(b2)))
    return math.degrees(v1.angle(v2))


dens = head.vertex_groups.new(name='density')
length = head.vertex_groups.new(name='length')
table = BEFORE if args.variant == 'antes' else AFTER
scalp_w = [0.0] * len(head.data.vertices)
for v in head.data.vertices:
    d = v.co - C
    horiz = math.hypot(d.x, d.y)
    el = math.degrees(math.atan2(d.z, horiz))
    az = abs(math.degrees(math.atan2(d.x, -d.y)))  # 0 = face, 180 = back
    w = smooth(interp(table, az) - 1.5, interp(table, az) + 3.5, el)
    if args.variant == 'antes' and w > 0:
        crown = math.exp(-(ang_between(az, el, 180, 64) ** 2) / (2 * 17 ** 2))
        top = smooth(48, 70, el) * smooth(150, 40, az)  # diffuse thinning on the top, front half
        w *= (1 - 0.9 * crown) * (1 - 0.55 * top)
    dens.add([v.index], w, 'REPLACE')
    scalp_w[v.index] = w
    # short sides and back, longer on top: a classic short cut
    ln = 0.32 + 0.68 * smooth(8, 42, el)
    length.add([v.index], ln, 'REPLACE')

# dark scalp where the hair is dense, so the hair reads as hair and the thin patches show the plaster
sc = head.data.color_attributes.new('scalp', 'FLOAT_COLOR', 'POINT')
for i, w in enumerate(scalp_w):
    sc.data[i].color = (w, w, w, 1.0)
nt_p = plaster.node_tree
attr = nt_p.nodes.new('ShaderNodeAttribute')
attr.attribute_name = 'scalp'
pow_n = nt_p.nodes.new('ShaderNodeMath')
pow_n.operation = 'POWER'
pow_n.inputs[1].default_value = 1.6
nt_p.links.new(attr.outputs['Fac'], pow_n.inputs[0])
mixc = nt_p.nodes.new('ShaderNodeMix')
mixc.data_type = 'RGBA'
mixc.inputs['A'].default_value = srgb('#d6d1c8')
mixc.inputs['B'].default_value = srgb('#2b211b')
nt_p.links.new(pow_n.outputs['Value'], mixc.inputs['Factor'])
nt_p.links.new(mixc.outputs['Result'], pb.inputs['Base Color'])

# ---------------------------------------------------------------- hair
# Strands are generated here (numpy) as a Curves object instead of a particle system: each one leaves the scalp,
# rises a little and then lies along a combed-back flow field, so the cut has volume without looking like a helmet.
import numpy as np

CROWN_DIR = np.array([0.0, 0.438, 0.899])  # azimuth 180 (back), elevation 64 deg


def sstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def mask_np(P):
    """Hair density (0..1), elevation and azimuth for points P (N, 3); same rules as the per-vertex mask."""
    d = P - np.array(C)
    el = np.degrees(np.arctan2(d[:, 2], np.hypot(d[:, 0], d[:, 1])))
    az = np.abs(np.degrees(np.arctan2(d[:, 0], -d[:, 1])))
    ta = np.array([a for a, _ in table], float)
    te = np.array([e for _, e in table], float)
    eth = np.interp(az, ta, te)
    w = sstep(eth - 1.5, eth + 3.5, el)
    if args.variant == 'antes':
        u = d / np.linalg.norm(d, axis=1, keepdims=True)
        ang = np.degrees(np.arccos(np.clip(u @ CROWN_DIR, -1, 1)))
        crown = np.exp(-(ang ** 2) / (2 * 17 ** 2))
        top = sstep(48, 70, el) * sstep(150, 40, az)
        w = w * (1 - 0.9 * crown) * (1 - 0.55 * top)
    return w, el, az


if not args.debug:
    hair_mat = bpy.data.materials.new('hair')
    hair_mat.use_nodes = True
    nt = hair_mat.node_tree
    for n in list(nt.nodes):
        if n.type != 'OUTPUT_MATERIAL':
            nt.nodes.remove(n)
    hb = nt.nodes.new('ShaderNodeBsdfHairPrincipled')
    hb.parametrization = 'MELANIN'
    hb.inputs['Melanin'].default_value = 0.88
    hb.inputs['Melanin Redness'].default_value = 0.24
    hb.inputs['Roughness'].default_value = 0.34
    hb.inputs['Radial Roughness'].default_value = 0.45
    hb.inputs['Coat'].default_value = 0.1
    hb.inputs['Random Roughness'].default_value = 0.25
    hb.inputs['Random Color'].default_value = 0.15
    nt.links.new(hb.outputs[0], nt.nodes['Material Output'].inputs['Surface'])

    rng = np.random.default_rng(11)
    dg = bpy.context.evaluated_depsgraph_get()
    ev = head.evaluated_get(dg)
    me = ev.to_mesh()
    me.calc_loop_triangles()
    nv = len(me.vertices)
    V = np.empty(nv * 3, np.float32)
    me.vertices.foreach_get('co', V)
    V = V.reshape(-1, 3).astype(np.float64)
    Nrm = np.empty(nv * 3, np.float32)
    me.vertex_normals.foreach_get('vector', Nrm)
    Nrm = Nrm.reshape(-1, 3).astype(np.float64)
    ntri = len(me.loop_triangles)
    T = np.empty(ntri * 3, np.int32)
    me.loop_triangles.foreach_get('vertices', T)
    T = T.reshape(-1, 3)
    ev.to_mesh_clear()

    v0, v1, v2 = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    area_t = 0.5 * np.linalg.norm(np.cross(v1 - v0, v2 - v0), axis=1)
    w_t, _, _ = mask_np((v0 + v1 + v2) / 3)
    prob = area_t * w_t
    M = int(prob.sum() * args.density)
    pick = rng.choice(ntri, size=M, p=prob / prob.sum())
    r1, r2 = rng.random(M), rng.random(M)
    flip = r1 + r2 > 1
    r1[flip], r2[flip] = 1 - r1[flip], 1 - r2[flip]
    b0 = 1 - r1 - r2
    tri = T[pick]
    root = V[tri[:, 0]] * b0[:, None] + V[tri[:, 1]] * r1[:, None] + V[tri[:, 2]] * r2[:, None]
    n = Nrm[tri[:, 0]] * b0[:, None] + Nrm[tri[:, 1]] * r1[:, None] + Nrm[tri[:, 2]] * r2[:, None]
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    w, el, az = mask_np(root)

    # length: short sides and back, longer on top; thin patches grow shorter, finer hair (miniaturisation)
    L = (0.0085 + 0.027 * sstep(14, 52, el)) * rng.uniform(0.72, 1.12, M)
    # kept short right above and behind the ears, like a fresh cut
    ear_zone = sstep(70, 88, az) * sstep(140, 120, az) * sstep(32, 12, el)
    L *= 1 - 0.62 * ear_zone
    thick = np.ones(M)
    if args.variant == 'antes':
        L *= 0.45 + 0.55 * w
        thick = 0.55 + 0.45 * w

    # comb direction: back and a little down on top, straight down at the back and below the temples
    s = np.maximum(sstep(0.2, 0.75, n[:, 1]), sstep(22, -8, el))
    D = (1 - s)[:, None] * np.array([0.0, 1.0, -0.25]) + s[:, None] * np.array([0.0, 0.25, -1.0])
    # a slow wobble so the flow is not ruler-straight
    k1, k2, k3 = rng.normal(size=(3, 3)) * 55
    wob = np.stack([np.sin(root @ k1 + 1.3), np.sin(root @ k2 + 0.4), np.sin(root @ k3 + 2.1)], axis=1) * 0.28
    D = D + wob
    c = D - (np.sum(D * n, axis=1, keepdims=True)) * n
    c /= np.maximum(np.linalg.norm(c, axis=1, keepdims=True), 1e-6)

    H = L * (0.09 + 0.22 * sstep(26, 60, el)) * rng.uniform(0.65, 1.3, M)
    ts = np.array([0.0, 0.1, 0.26, 0.46, 0.7, 1.0])
    K = len(ts)
    R_HEAD = 0.088
    pts = np.empty((M, K, 3))
    for i, t in enumerate(ts):
        rise = 1 - (1 - min(1.0, t / 0.42)) ** 2
        along = L * t
        drop = (along ** 2) / (2 * R_HEAD) * 0.85  # follow the curve of the skull
        pts[:, i] = root + n * (H * rise - drop + 0.0004)[:, None] + c * along[:, None]

    # clumps: tips of neighbouring strands pull together, like real cut hair
    cell = np.floor(root / 0.0055).astype(np.int64)
    key = (cell[:, 0] * 73856093) ^ (cell[:, 1] * 19349663) ^ (cell[:, 2] * 83492791)
    _, inv = np.unique(key, return_inverse=True)
    cnt = np.bincount(inv).astype(float)
    for i, t in enumerate(ts):
        if t == 0:
            continue
        mean = np.stack([np.bincount(inv, weights=pts[:, i, j]) / cnt for j in range(3)], axis=1)[inv]
        pull = 0.32 * t ** 1.4
        pts[:, i] += (mean - pts[:, i]) * pull
        pts[:, i] += rng.normal(scale=0.00045 * t, size=(M, 3))  # frizz

    rad = (0.000042 - 0.00003 * ts)[None, :] * thick[:, None]

    hc = bpy.data.hair_curves.new('hair')
    hc.add_curves([K] * M)
    hc.position_data.foreach_set('vector', pts.astype(np.float32).ravel())
    ra = hc.attributes.get('radius') or hc.attributes.new('radius', 'FLOAT', 'POINT')
    ra.data.foreach_set('value', rad.astype(np.float32).ravel())
    hc.materials.append(hair_mat)
    hobj = bpy.data.objects.new('hair', hc)
    scene.collection.objects.link(hobj)
    print('STRANDS', M)
    scene.cycles_curves.shape = 'THICK'
    scene.cycles_curves.subdivisions = 2

# ---------------------------------------------------------------- studio
bpy.ops.mesh.primitive_plane_add(size=6, location=(0, 1.2, 0.3), rotation=(math.radians(90), 0, 0))
backdrop = bpy.context.active_object
bd = bpy.data.materials.new('backdrop')
bd.use_nodes = True
bnt = bd.node_tree
for n in list(bnt.nodes):
    if n.type != 'OUTPUT_MATERIAL':
        bnt.nodes.remove(n)
tc = bnt.nodes.new('ShaderNodeTexCoord')
grad = bnt.nodes.new('ShaderNodeTexGradient')
grad.gradient_type = 'SPHERICAL'
mapping = bnt.nodes.new('ShaderNodeMapping')
mapping.inputs['Scale'].default_value = (0.42, 0.42, 0.42)
ramp = bnt.nodes.new('ShaderNodeValToRGB')
ramp.color_ramp.elements[0].color = srgb('#120f0d')
ramp.color_ramp.elements[1].color = srgb('#3b332d')
em = bnt.nodes.new('ShaderNodeEmission')
em.inputs['Strength'].default_value = 1.0
bnt.links.new(tc.outputs['Object'], mapping.inputs['Vector'])
bnt.links.new(mapping.outputs['Vector'], grad.inputs['Vector'])
bnt.links.new(grad.outputs['Fac'], ramp.inputs['Fac'])
bnt.links.new(ramp.outputs['Color'], em.inputs['Color'])
bnt.links.new(em.outputs['Emission'], bnt.nodes['Material Output'].inputs['Surface'])
backdrop.data.materials.append(bd)
backdrop.visible_shadow = False
backdrop.visible_diffuse = False
backdrop.visible_glossy = False

world = scene.world or bpy.data.worlds.new('w')
scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = srgb('#17130f')
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.6

TARGET = Vector((0.0, -0.03, 0.29))


def area(name, loc, energy, size, color):
    light = bpy.data.lights.new(name, 'AREA')
    light.energy = energy
    light.size = size
    light.color = color
    o = bpy.data.objects.new(name, light)
    scene.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = (TARGET - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    return o


area('key', (-0.75, -0.9, 0.95), 46, 0.9, (1.0, 0.95, 0.88))
area('rim', (0.55, 0.75, 0.75), 26, 0.4, (1.0, 0.97, 0.93))
area('rim2', (-0.6, 0.6, 0.6), 22, 0.4, (0.92, 0.95, 1.0))
area('fill', (0.9, -0.7, 0.25), 9, 1.2, (1.0, 0.98, 0.95))
area('top', (0.0, -0.1, 1.2), 12, 0.6, (1.0, 1.0, 1.0))

cam_data = bpy.data.cameras.new('cam')
cam_data.lens = 85
cam = bpy.data.objects.new('cam', cam_data)
scene.collection.objects.link(cam)
scene.camera = cam
views = {
    # azimuth from the face (deg, + = subject's left), elevation (deg), distance (m), aim
    'front': (-32, 10, 0.72, Vector((0.0, -0.035, 0.27))),
    'crown': (158, 50, 0.74, Vector((0.0, -0.01, 0.31))),
    'side': (-90, 4, 0.78, Vector((0.0, -0.03, 0.27))),
}
az, el, dist, aim = views[args.view]
a, e = math.radians(az), math.radians(el)
direction = Vector((math.cos(e) * math.sin(a), -math.cos(e) * math.cos(a), math.sin(e)))
cam.location = aim + direction * dist
cam.rotation_euler = (aim - cam.location).to_track_quat('-Z', 'Y').to_euler()

scene.render.resolution_x = args.size
scene.render.resolution_y = int(args.size * 1.25)
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_depth = '16'
scene.view_settings.view_transform = 'AgX'
try:
    scene.view_settings.look = 'AgX - Medium High Contrast'
except TypeError:
    pass

if args.debug:
    # paint the density mask as vertex colour and render it flat with Workbench
    col = head.data.color_attributes.new('mask', 'FLOAT_COLOR', 'POINT')
    for v in head.data.vertices:
        w = 0.0
        for g in v.groups:
            if g.group == dens.index:
                w = g.weight
        col.data[v.index].color = (w, 0.15 + 0.5 * (1 - w), 0.2 * (1 - w), 1)
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    head.data.color_attributes.active_color = col
    scene.display.shading.color_type = 'VERTEX'
else:
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = args.samples
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = True

scene.render.filepath = args.out
bpy.ops.render.render(write_still=True)
print('WROTE', args.out)
