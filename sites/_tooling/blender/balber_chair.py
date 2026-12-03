# Sillón de barbero rojo y herramientas (tijeras, peine, máquina) para el 3D de BALBER VIP. Modelos propios.
#   blender -b --factory-startup --python-exit-code 1 -P balber_chair.py -- --out <carpeta>
# Escribe <carpeta>/balber-raw.glb; build-balber-3d.mjs lo comprime con meshopt para la web.
# Ejes de Blender (Z arriba); el exportador glTF los pasa a Y arriba.
import argparse
import math
import sys

import bpy

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
parser = argparse.ArgumentParser()
parser.add_argument('--out', required=True)
args = parser.parse_args(argv)

bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, color, metallic=0.0, rough=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = rough
    return m


VINILO = material('VinyloRojo', (0.36, 0.012, 0.018), 0.0, 0.42)
COSTURA = material('Costura', (0.16, 0.006, 0.01), 0.0, 0.6)
CROMO = material('Cromo', (0.92, 0.92, 0.94), 1.0, 0.14)
NEGRO = material('PlasticoNegro', (0.018, 0.016, 0.015), 0.0, 0.48)
ORO = material('Oro', (0.83, 0.62, 0.28), 1.0, 0.28)
MADERA = material('MesaNegra', (0.035, 0.03, 0.027), 0.2, 0.42)


def finish(obj, mat, smooth=True, bevel=None, segments=3):
    obj.data.materials.append(mat)
    if bevel:
        mod = obj.modifiers.new('bisel', 'BEVEL')
        mod.width = bevel
        mod.segments = segments
        mod.limit_method = 'ANGLE'
    if smooth:
        for poly in obj.data.polygons:
            poly.use_smooth = True
        mod = obj.modifiers.new('normales', 'WEIGHTED_NORMAL')
        mod.keep_sharp = True
    return obj


def box(name, size, loc, mat, rot=(0, 0, 0), bevel=0.02, segments=4):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=[math.radians(a) for a in rot])
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    return finish(o, mat, bevel=bevel, segments=segments)


def cyl(name, r, h, loc, mat, rot=(0, 0, 0), verts=40, bevel=0.004):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=h, location=loc, rotation=[math.radians(a) for a in rot])
    o = bpy.context.active_object
    o.name = name
    return finish(o, mat, bevel=bevel, segments=2)


def torus(name, R, r, loc, mat, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=32, minor_segments=10, location=loc, rotation=[math.radians(a) for a in rot])
    o = bpy.context.active_object
    o.name = name
    return finish(o, mat)


def join(name, objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.convert(target='MESH')
    bpy.ops.object.join()
    o = bpy.context.active_object
    o.name = name
    return o


# ─── Sillón (frente hacia +Y) ───────────────────────────────────────────────
parts = [
    cyl('base', 0.31, 0.045, (0, 0, 0.0225), CROMO, verts=64, bevel=0.012),
    cyl('columna', 0.055, 0.40, (0, 0, 0.245), CROMO),
    cyl('collar', 0.085, 0.06, (0, 0, 0.44), CROMO, verts=48, bevel=0.01),
    box('pedal', (0.05, 0.14, 0.02), (0.13, 0.17, 0.06), CROMO, rot=(-12, 0, 18), bevel=0.006),
    box('bastidor', (0.50, 0.46, 0.04), (0, 0.02, 0.48), CROMO, bevel=0.012),
    box('cojin', (0.58, 0.54, 0.13), (0, 0.03, 0.565), VINILO, bevel=0.05, segments=6),
    box('respaldo', (0.56, 0.11, 0.64), (0, -0.25, 0.92), VINILO, rot=(-11, 0, 0), bevel=0.05, segments=6),
    cyl('varilla', 0.012, 0.16, (0, -0.32, 1.27), CROMO, rot=(-11, 0, 0), verts=16, bevel=0.002),
    box('cabecero', (0.32, 0.10, 0.15), (0, -0.345, 1.38), VINILO, rot=(-11, 0, 0), bevel=0.045, segments=5),
    box('reposapies', (0.42, 0.17, 0.022), (0, 0.47, 0.235), CROMO, rot=(-12, 0, 0), bevel=0.008),
    cyl('soporte_pies', 0.013, 0.32, (0, 0.335, 0.355), CROMO, rot=(40, 0, 0), verts=16, bevel=0.002),
    box('union_pies', (0.10, 0.05, 0.03), (0, 0.235, 0.47), CROMO, bevel=0.008),
]
# Costuras del respaldo (capitoné horizontal), siguiendo su inclinación.
for i, h in enumerate((0.70, 0.84, 0.98, 1.12)):
    parts.append(box(f'costura_{i}', (0.50, 0.012, 0.008), (0, -0.25 + 0.055 + (h - 0.92) * 0.19, h), COSTURA, rot=(-11, 0, 0), bevel=0.003, segments=1))
for side in (-1, 1):
    parts.append(box(f'brazo_{side}', (0.085, 0.50, 0.075), (side * 0.335, 0.02, 0.72), VINILO, bevel=0.032, segments=5))
    parts.append(cyl(f'apoyo_a_{side}', 0.013, 0.13, (side * 0.335, 0.17, 0.62), CROMO, verts=16, bevel=0.002))
    parts.append(cyl(f'apoyo_b_{side}', 0.013, 0.13, (side * 0.335, -0.12, 0.62), CROMO, verts=16, bevel=0.002))
    parts.append(box(f'remate_{side}', (0.09, 0.05, 0.08), (side * 0.335, 0.28, 0.72), CROMO, bevel=0.02))
chair = join('Sillon', parts)

# ─── Herramientas sobre una mesa auxiliar (a la derecha del sillón) ────────
mesa = join('Mesa', [
    cyl('pata', 0.016, 0.82, (0.78, -0.05, 0.41), CROMO, verts=20),
    cyl('pie', 0.16, 0.02, (0.78, -0.05, 0.01), CROMO, verts=48, bevel=0.006),
    cyl('bandeja', 0.20, 0.025, (0.78, -0.05, 0.835), MADERA, verts=64, bevel=0.008),
])

z = 0.85
tijeras = join('Tijeras', [
    box('hoja_a', (0.014, 0.17, 0.004), (0.78, -0.02, z + 0.004), CROMO, rot=(0, 0, 9), bevel=0.0015, segments=2),
    box('hoja_b', (0.014, 0.17, 0.004), (0.78, -0.02, z + 0.009), CROMO, rot=(0, 0, -9), bevel=0.0015, segments=2),
    torus('ojo_a', 0.022, 0.005, (0.758, -0.135, z + 0.006), CROMO),
    torus('ojo_b', 0.022, 0.005, (0.805, -0.135, z + 0.006), CROMO),
    cyl('eje', 0.006, 0.014, (0.78, -0.06, z + 0.007), ORO, verts=12, bevel=0.001),
])
dientes = [box(f'diente_{i}', (0.0022, 0.022, 0.003), (0.66 + i * 0.0052, 0.06, z + 0.0015), NEGRO, bevel=0.0006, segments=1) for i in range(26)]
peine = join('Peine', [box('lomo', (0.15, 0.018, 0.004), (0.725, 0.08, z + 0.002), NEGRO, bevel=0.002, segments=2), *dientes])
maquina = join('Maquina', [
    box('cuerpo', (0.045, 0.15, 0.04), (0.87, -0.06, z + 0.022), NEGRO, rot=(0, 0, -28), bevel=0.018, segments=5),
    box('cuchilla', (0.044, 0.012, 0.012), (0.905, 0.005, z + 0.024), CROMO, rot=(0, 0, -28), bevel=0.002, segments=2),
    cyl('aro', 0.024, 0.01, (0.85, -0.10, z + 0.022), ORO, rot=(90, 0, -28), verts=32, bevel=0.002),
])
herramientas = join('Herramientas', [mesa, tijeras, peine, maquina])

bpy.ops.object.select_all(action='DESELECT')
out = f"{args.out.rstrip('/')}/balber-raw.glb"
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_apply=True, export_yup=True, export_materials='EXPORT', export_texcoords=False, export_normals=True)
tris = sum(len(p.vertices) - 2 for o in (chair, herramientas) for p in o.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.polygons)
print(f'balber-raw.glb escrito: {out} (~{tris} triángulos)')
