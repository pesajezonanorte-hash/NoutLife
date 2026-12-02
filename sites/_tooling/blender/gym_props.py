"""Studio renders of training gear for the Team Esquivel page (boxing glove, kettlebell, medicine ball).

Generic equipment, modelled from primitives, so the page never shows a gym or a person that is not theirs.
Transparent background with a shadow catcher, so each render floats on its card.

Run:
  blender -b --factory-startup --python gym_props.py -- --item glove --out ../out/glove.png [--size 1400] [--samples 160]
Items: glove | kettlebell | medball
"""
import bpy, bmesh, math, sys, argparse
from mathutils import Vector, Quaternion, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument('--item', default='glove')
ap.add_argument('--out', default='//render.png')
ap.add_argument('--size', type=int, default=1400)
ap.add_argument('--samples', type=int, default=160)
ap.add_argument('--blend', default='')
args = ap.parse_args(argv)

# ---------------------------------------------------------------- scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o, do_unlink=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = args.samples
scene.cycles.use_denoising = True
scene.cycles.use_adaptive_sampling = True
scene.render.film_transparent = True
scene.render.resolution_x = args.size
scene.render.resolution_y = args.size
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.image_settings.color_depth = '16'
scene.view_settings.view_transform = 'AgX'
try:
    scene.view_settings.look = 'AgX - Medium High Contrast'
except TypeError:
    pass

world = bpy.data.worlds.new('studio') if not scene.world else scene.world
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get('Background')
bg.inputs['Color'].default_value = (0.035, 0.04, 0.055, 1)
bg.inputs['Strength'].default_value = 1.0


def srgb(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x / 12.92) if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4) for x in c) + (1.0,)


def link_obj(obj):
    scene.collection.objects.link(obj)
    return obj


def mesh_obj(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return link_obj(bpy.data.objects.new(name, me))


def material(name, color, rough=0.5, coat=0.0, coat_rough=0.2, bump_scale=300.0, bump=0.03, sheen=0.0, chalk=None):
    """Principled material with a fine procedural grain. `chalk` = (z_from, amount) dusts the top white."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    p = nt.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = srgb(color)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Coat Weight'].default_value = coat
    p.inputs['Coat Roughness'].default_value = coat_rough
    p.inputs['Sheen Weight'].default_value = sheen
    tex = nt.nodes.new('ShaderNodeTexNoise')
    tex.inputs['Scale'].default_value = bump_scale
    tex.inputs['Detail'].default_value = 6.0
    bmp = nt.nodes.new('ShaderNodeBump')
    bmp.inputs['Strength'].default_value = bump
    bmp.inputs['Distance'].default_value = 0.002
    nt.links.new(tex.outputs['Fac'], bmp.inputs['Height'])
    nt.links.new(bmp.outputs['Normal'], p.inputs['Normal'])
    if chalk:
        z_from, amount = chalk
        geo = nt.nodes.new('ShaderNodeNewGeometry')
        sep = nt.nodes.new('ShaderNodeSeparateXYZ')
        nt.links.new(geo.outputs['Position'], sep.inputs['Vector'])
        ramp = nt.nodes.new('ShaderNodeMapRange')
        ramp.inputs['From Min'].default_value = z_from
        ramp.inputs['From Max'].default_value = z_from + 0.05
        nt.links.new(sep.outputs['Z'], ramp.inputs['Value'])
        dust = nt.nodes.new('ShaderNodeTexNoise')
        dust.inputs['Scale'].default_value = 60.0
        dust.inputs['Detail'].default_value = 8.0
        mult = nt.nodes.new('ShaderNodeMath')
        mult.operation = 'MULTIPLY'
        nt.links.new(ramp.outputs['Result'], mult.inputs[0])
        nt.links.new(dust.outputs['Fac'], mult.inputs[1])
        amt = nt.nodes.new('ShaderNodeMath')
        amt.operation = 'MULTIPLY'
        amt.inputs[1].default_value = amount
        nt.links.new(mult.outputs['Value'], amt.inputs[0])
        mix = nt.nodes.new('ShaderNodeMix')
        mix.data_type = 'RGBA'
        mix.inputs['A'].default_value = srgb(color)
        mix.inputs['B'].default_value = srgb('#e9e7e0')
        nt.links.new(amt.outputs['Value'], mix.inputs['Factor'])
        nt.links.new(mix.outputs['Result'], p.inputs['Base Color'])
        rmix = nt.nodes.new('ShaderNodeMapRange')
        rmix.inputs['To Min'].default_value = rough
        rmix.inputs['To Max'].default_value = 0.95
        nt.links.new(amt.outputs['Value'], rmix.inputs['Value'])
        nt.links.new(rmix.outputs['Result'], p.inputs['Roughness'])
    return m


def remesh_smooth(obj, voxel=0.0035, smooth=0.6, repeat=12):
    r = obj.modifiers.new('remesh', 'REMESH')
    r.mode = 'VOXEL'
    r.voxel_size = voxel
    s = obj.modifiers.new('smooth', 'SMOOTH')
    s.factor = smooth
    s.iterations = repeat
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(obj.evaluated_get(dg))
    obj.modifiers.clear()
    old = obj.data
    obj.data = me
    bpy.data.meshes.remove(old)
    me.shade_smooth()
    return obj


def metaball_mesh(name, elements, resolution=0.004):
    """elements: list of dicts {type, co, radius, size(x,y,z) or length, rot(Quaternion)}"""
    mb = bpy.data.metaballs.new(name)
    mb.resolution = resolution
    mb.render_resolution = resolution
    mb.threshold = 0.6
    for e in elements:
        el = mb.elements.new()
        el.type = e['type']
        el.co = e['co']
        el.radius = e['radius']
        el.stiffness = e.get('stiff', 2.0)
        if 'size' in e:
            el.size_x, el.size_y, el.size_z = e['size']
        if 'rot' in e:
            el.rotation = e['rot']
    ob = link_obj(bpy.data.objects.new(name + '_mb', mb))
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bpy.data.objects.remove(ob, do_unlink=True)
    return link_obj(bpy.data.objects.new(name, me))


def join(objs, name):
    bm = bmesh.new()
    for o in objs:
        tmp = bmesh.new()
        tmp.from_mesh(o.data)
        tmp.transform(o.matrix_world)
        me = bpy.data.meshes.new('tmp')
        tmp.to_mesh(me)
        tmp.free()
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
        bpy.data.objects.remove(o, do_unlink=True)
    return mesh_obj(name, bm)


def cylinder(r, z0, z1, segs=96):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r, depth=z1 - z0)
    bmesh.ops.translate(bm, verts=bm.verts, vec=(0, 0, (z0 + z1) / 2))
    return bm


def align_x(direction):
    return Vector((1, 0, 0)).rotation_difference(Vector(direction).normalized())


def ellipsoid(name, center, radii, rot=None):
    """A UV sphere scaled to `radii` (x, y, z), optionally rotated, then moved to `center`."""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=64, v_segments=40, radius=1.0)
    bmesh.ops.scale(bm, vec=radii, verts=bm.verts)
    if rot is not None:
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=rot.to_matrix())
    bmesh.ops.translate(bm, verts=bm.verts, vec=center)
    return mesh_obj(name, bm)


# ---------------------------------------------------------------- items
def build_glove():
    red = material('leather', '#b8161f', rough=0.34, coat=0.35, coat_rough=0.12, bump_scale=420, bump=0.035)
    white = material('strap', '#ecebe5', rough=0.7, bump_scale=900, bump=0.08, sheen=0.3)
    navy = material('label', '#10265a', rough=0.45, bump_scale=600, bump=0.02)

    thumb_a, thumb_b = Vector((0.064, -0.03, 0.142)), Vector((0.055, -0.066, 0.236))
    thumb_len = (thumb_b - thumb_a).length
    parts = [
        # back of the hand and the rounded top of the fist
        ellipsoid('fist', (0.0, 0.004, 0.222), (0.075, 0.08, 0.093)),
        # curled fingers bulge on the palm side, near the top
        ellipsoid('fingers', (0.0, -0.036, 0.246), (0.069, 0.058, 0.066)),
        # knuckle padding across the top
        ellipsoid('knuckles', (0.0, -0.01, 0.274), (0.069, 0.066, 0.048)),
        # palm and wrist transition into the cuff
        ellipsoid('palm', (0.0, 0.0, 0.148), (0.063, 0.063, 0.058)),
        # thumb, fused along the side of the fist
        ellipsoid('thumb', tuple((thumb_a + thumb_b) / 2), (thumb_len / 2 + 0.024, 0.027, 0.027), align_x(thumb_b - thumb_a)),
        mesh_obj('cuff', cylinder(0.057, 0.0, 0.14)),
    ]
    glove = remesh_smooth(join(parts, 'glove'), voxel=0.0022, smooth=0.75, repeat=18)
    glove.data.materials.append(red)

    ring = cylinder(0.0592, 0.026, 0.092, segs=128)
    me = bpy.data.meshes.new('strap')
    ring.to_mesh(me)
    ring.free()
    strap = link_obj(bpy.data.objects.new('strap', me))
    bev = strap.modifiers.new('bevel', 'BEVEL')
    bev.width = 0.004
    bev.segments = 4
    strap.data.shade_smooth()
    strap.data.materials.append(white)

    # a small label on the strap, facing the camera
    lb = bmesh.new()
    bmesh.ops.create_cube(lb, size=1)
    bmesh.ops.scale(lb, vec=(0.034, 0.004, 0.024), verts=lb.verts)
    bmesh.ops.translate(lb, vec=(0, -0.0605, 0.059), verts=lb.verts)
    label = mesh_obj('label', lb)
    lbv = label.modifiers.new('bevel', 'BEVEL')
    lbv.width = 0.0016
    lbv.segments = 3
    label.rotation_euler = (0, 0, math.radians(-52))
    label.data.materials.append(navy)
    strap.rotation_euler = (0, 0, 0)

    # stand the glove up, turned three-quarters to the camera
    parent = bpy.data.objects.new('glove_root', None)
    link_obj(parent)
    for o in (glove, strap, label):
        o.parent = parent
    label.parent = parent
    parent.rotation_euler = (0, 0, math.radians(52))
    return parent, Vector((0, 0, 0.16)), 0.165


def build_kettlebell():
    blue = material('powder', '#163a8a', rough=0.5, bump_scale=700, bump=0.05, chalk=(0.245, 0.4))
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=96, v_segments=64, radius=0.105)
    bmesh.ops.translate(bm, verts=bm.verts, vec=(0, 0, 0.105))
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0.014), plane_no=(0, 0, -1),
                           clear_outer=True)
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary])
    body = mesh_obj('body', bm)
    bpy.ops.mesh.primitive_torus_add(major_radius=0.074, minor_radius=0.0175, major_segments=128, minor_segments=32,
                                     location=(0, 0, 0.214), rotation=(math.radians(90), 0, 0))
    handle = bpy.context.active_object
    handle.scale = (1.12, 1.0, 1.0)
    bpy.context.view_layer.update()
    kb = remesh_smooth(join([body, handle], 'kettlebell'), voxel=0.0022, smooth=0.6, repeat=10)
    kb.data.materials.append(blue)
    kb.rotation_euler = (0, 0, math.radians(-24))
    return kb, Vector((0, 0, 0.145)), 0.17


def build_medball():
    rubber = material('rubber', '#23262d', rough=0.62, bump_scale=520, bump=0.12)
    seam = material('seam', '#e8352b', rough=0.45, bump_scale=900, bump=0.03)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=128, v_segments=96, radius=0.12)
    ball = mesh_obj('ball', bm)
    ball.data.shade_smooth()
    ball.data.materials.append(rubber)
    ball.location = (0, 0, 0.12)
    rings = []
    for rot in ((math.radians(90), 0, 0), (0, math.radians(90), math.radians(35))):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.1196, minor_radius=0.0042, major_segments=192, minor_segments=16,
                                         location=(0, 0, 0.12), rotation=rot)
        r = bpy.context.active_object
        r.data.shade_smooth()
        r.data.materials.append(seam)
        rings.append(r)
    root = bpy.data.objects.new('medball_root', None)
    link_obj(root)
    for o in [ball] + rings:
        o.parent = root
    root.rotation_euler = (math.radians(8), math.radians(-12), math.radians(20))
    root.location = (0, 0, 0.0)
    return root, Vector((0, 0, 0.12)), 0.13


builders = {'glove': build_glove, 'kettlebell': build_kettlebell, 'medball': build_medball}
obj, center, radius = builders[args.item]()

# ---------------------------------------------------------------- floor, lights, camera
bpy.ops.mesh.primitive_plane_add(size=4, location=(0, 0, 0))
floor = bpy.context.active_object
floor.is_shadow_catcher = True


def area(name, loc, energy, size, color, target=center):
    light = bpy.data.lights.new(name, 'AREA')
    light.use_shadow = name in ('key', 'top')  # only a soft contact shadow under the object
    light.energy = energy
    light.size = size
    light.color = color
    o = link_obj(bpy.data.objects.new(name, light))
    o.location = loc
    d = Vector(target) - Vector(loc)
    o.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    return o


area('key', (-0.9, -1.0, 1.25), 62, 1.1, (1.0, 0.96, 0.9))
area('rim', (0.9, 0.85, 0.75), 80, 0.5, (0.78, 0.86, 1.0))
area('fill', (1.1, -0.9, 0.3), 9, 1.4, (1.0, 0.98, 0.96))
area('top', (0.0, 0.0, 1.4), 14, 0.8, (1.0, 1.0, 1.0))

cam_data = bpy.data.cameras.new('cam')
cam_data.lens = 70
cam = link_obj(bpy.data.objects.new('cam', cam_data))
scene.camera = cam
dist = radius / (0.62 * math.tan(math.atan(18 / cam_data.lens)))
direction = Vector((0.25, -1.0, 0.42)).normalized()
cam.location = center + direction * dist
cam.rotation_euler = (center - cam.location).to_track_quat('-Z', 'Y').to_euler()

scene.render.filepath = args.out
if args.blend:
    bpy.ops.wm.save_as_mainfile(filepath=args.blend)
bpy.ops.render.render(write_still=True)
print('WROTE', args.out)
