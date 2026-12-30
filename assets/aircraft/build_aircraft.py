"""Build the editable aircraft library and export the game's glTF asset.

Run Blender with --background --python assets/aircraft/build_aircraft.py.
Measurements below use game space: +X right, +Y up, nose toward -Z.
"""
from math import cos, pi, sin
from pathlib import Path
import sys

import bmesh
import bpy
from mathutils import Vector


OUT = Path(__file__).resolve().parent
CHORD = (0, .04, .12, .28, .46, .63, .78, .92, 1)


def blender_point(point):
    x, y, z = point
    return (x, -z, y)


def material(name, hex_color, metallic=.18, roughness=.57):
    def linear(value):
        channel = int(value, 16) / 255
        return channel / 12.92 if channel <= .04045 else ((channel + .055) / 1.055) ** 2.4

    color = tuple(linear(hex_color[i:i + 2]) for i in (0, 2, 4)) + (1,)
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = color
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = color
    shader.inputs['Metallic'].default_value = metallic
    shader.inputs['Roughness'].default_value = roughness
    return mat


def empty(name, parent=None, position=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.empty_display_size = .25
    obj.parent = parent
    obj.location = blender_point(position)
    return obj


def mesh(name, parent, vertices, faces, materials, slots, smooth=True, closed=True):
    data = bpy.data.meshes.new(name)
    data.from_pydata([blender_point(v) for v in vertices], [], faces)
    for mat in materials:
        data.materials.append(mat)
    for polygon, slot in zip(data.polygons, slots):
        polygon.material_index = slot
        polygon.use_smooth = smooth
    if closed:
        bm = bmesh.new()
        bm.from_mesh(data)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(data)
        bm.free()
    data.update()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent
    return obj


def ring_shell(name, parent, rings, materials, paint, cap=True):
    points = [point for ring in rings for point in ring]
    count = len(rings[0])
    faces, slots = [], []
    for i in range(len(rings) - 1):
        for j in range(count):
            a = i * count + j
            b = i * count + (j + 1) % count
            faces.append((a, b, b + count, a + count))
            slots.append(paint(i, j, count))
    if cap:
        faces.extend([tuple(reversed(range(count))), tuple(range(len(points) - count, len(points)))])
        slots.extend([paint(0, 0, count), paint(len(rings) - 2, 0, count)])
    else:
        start = len(points) - count
        for j in range(count):
            k = (j + 1) % count
            faces.append((start + j, start + k, k, j))
            slots.append(paint(len(rings) - 2, j, count))
    obj = mesh(name, parent, points, faces, materials, slots)
    if cap:
        for poly in list(obj.data.polygons)[-2:]:
            poly.use_smooth = False
    return obj


def loft(name, parent, sections, materials, paint=lambda i, j, count: 0, *,
         x=0, sides=28, shape=1, cap=True):
    def flatten(value):
        return value if shape == 1 else (1 if value >= 0 else -1) * abs(value) ** shape

    rings = []
    for z, y, width, height in sections:
        rings.append([
            (x + width * flatten(cos(2 * pi * j / sides)),
             y + height * flatten(sin(2 * pi * j / sides)), z)
            for j in range(sides)
        ])
    return ring_shell(name, parent, rings, materials, paint, cap)


def skin(i, j, count):
    angle = 2 * pi * (j + .5) / count
    return 1 if sin(angle) < -.24 else 0


def canopy(parent, z, length, deck, width, rise, glass, trim, tandem=False):
    sections = [
        (z - length * .50, deck - .02, width * .09, rise * .10),
        (z - length * .41, deck, width * .48, rise * .50),
        (z - length * .27, deck + rise * .06, width * .84, rise * .83),
        (z - length * .24, deck + rise * .07, width * .89, rise * .89),
        (z, deck + rise * .10, width, rise),
        (z + length * .05, deck + rise * .10, width * .99, rise * .98),
        (z + length * .079, deck + rise * .10, width * .98, rise * .96),
        (z + length * .28, deck + rise * .06, width * .77, rise * .74),
        (z + length * .46, deck, width * .35, rise * .37),
        (z + length * .52, deck - .03, width * .05, rise * .08),
    ]
    loft('Canopy and frames', parent, sections, [glass, trim],
         lambda i, j, n: int(i in ((2, 5) if tandem else (2,)) or j >= n // 2), sides=24)


def airfoil_y(chord_fraction, height):
    # Broad maximum thickness forward of mid-chord, with a thin trailing edge.
    u = chord_fraction
    return height * (.025 + (sin(pi * u) ** .66) * (1.3 - .68 * u))


def airfoil(name, parent, sections, materials, *, sign=1, vertical=False, cant=0, panels=True):
    def point(section, chord, surface):
        span, level, z, depth, thickness = section
        height = airfoil_y(chord, thickness) * surface
        if vertical:
            return (sign * (level + span * cant + height), span, z + depth * chord)
        return (sign * span, level + height, z + depth * chord)

    profile = [(u, 1) for u in CHORD] + [(u, -1) for u in reversed(CHORD)]
    rings = [[point(section, u, side) for u, side in profile] for section in sections]
    def paint(i, j, count):
        if panels and (j == 0 or j == 7 or (j == 6 and i % 2 == 1)):
            return 2
        return int(j >= len(CHORD))

    ring_shell(name, parent, rings, materials, paint)


def sample_wing(sections, span, chord, offset=.0):
    for a, b in zip(sections, sections[1:]):
        if span <= b[0]:
            t = (span - a[0]) / (b[0] - a[0])
            _, y, z, depth, thickness = (v + (w - v) * t for v, w in zip(a, b))
            return (span, y + airfoil_y(chord, thickness) + offset, z + depth * chord)
    raise ValueError('Marking extends off the wing')


def wing_mark(parent, sections, sign, team, trim, scale):
    center_x = sections[0][0] + (sections[-1][0] - sections[0][0]) * .65
    # Each ring is tessellated onto the airfoil so the paint stays flush.
    points = [sample_wing(sections, center_x, .45, .014)]
    sizes = (.46, .74, 1)
    for size in sizes:
        for i in range(16):
            angle = i * 2 * pi / 16
            points.append(sample_wing(sections, center_x + cos(angle) * scale * size,
                                      .45 + sin(angle) * .14 * size, .014))
    points = [(x * sign, y, z) for x, y, z in points]
    faces, slots = [], []
    for i in range(16):
        a, b = 1 + i, 1 + (i + 1) % 16
        faces.extend([(0, b, a), (a, b, b + 16, a + 16), (a + 16, b + 16, b + 32, a + 32)])
        slots.extend([0, 1, 0])
    if sign < 0:
        faces = [tuple(reversed(face)) for face in faces]
    mesh('Painted wing insignia', parent, points, faces, [team, trim], slots, closed=False)


def exhaust(parent, x, y, z, width, height, paint, steel, shadow, *, square=False):
    factor = .48 if square else 1
    loft('Recessed exhaust and heat shields', parent, [
        (z - 1.12, y, width * 1.12, height * 1.08),
        (z - .76, y, width * 1.10, height * 1.05),
        (z - .64, y, width * 1.06, height * 1.02),
        (z - .15, y, width, height),
        (z, y, width * .96, height * .98),
        (z - .045, y, width * .79, height * .80),
        (z - .50, y, width * .70, height * .70),
        (z - .62, y, width * .22, height * .22),
    ], [paint, steel, shadow], lambda i, j, n: (0, 1, 1 if square or j % 3 else 0, 1, 1, 2, 2)[i],
        x=x, sides=24, shape=factor)


def intake(parent, x, y, z, width, height, depth, paint, edge, shadow, *, square=False):
    loft('Intake lip and recessed duct', parent, [
        (z + depth, y, width * .66, height * .70),
        (z + depth * .60, y, width * 1.03, height * 1.04),
        (z + .13, y, width, height),
        (z, y, width * .97, height * .97),
        (z + .035, y, width * .78, height * .77),
        (z + depth * .39, y, width * .72, height * .72),
        (z + depth * .48, y, width * .20, height * .20),
    ], [paint, edge, shadow], lambda i, j, n: (0, 0, 0, 1, 2, 2)[i],
        x=x, sides=24, shape=.43 if square else 1)


# Fuselage sections: (z, center_y, half_width, half_height).
# Wing sections: (span, center_y, leading_z, chord, half_thickness).
# Tails: (x, y, z, height, root_chord, tip_chord, sweep, cant).
JETS = {
    'F14': dict(
        colors=('a8b3ba', '697984', '51616a', '253843'),
        hull=[(-8.65, -.08, .035, .03), (-8, -.07, .28, .22), (-7, -.01, .60, .43),
              (-5.8, .05, .83, .61), (-4.2, .08, .94, .72), (-2.5, .01, 1.10, .72),
              (-1.1, -.14, 1.35, .67), (.2, -.21, 1.96, .66), (2.3, -.28, 2.25, .65),
              (4.8, -.30, 2.16, .61), (6.6, -.29, 2.02, .46), (8.25, -.30, 1.73, .30)],
        glass=(-4.45, 3.5, .57, .66, .67),
        wing=[(1.55, .0, -.8, 5.8, .26), (2.65, .03, -.32, 4.65, .22),
              (5.1, .01, 1.17, 3.22, .14), (8.1, -.05, 3.10, 1.98, .071),
              (9.35, -.10, 4.0, 1.22, .038)],
        stab=(1.55, -.20, 4.55, 5.60, 3.48, 1.15, 2.31),
        tail=(1.52, .21, 4.05, 3.33, 3.48, 1.20, 2.53, .12),
        engine=(1.45, -.35, 9.10, .75, .71), duct=(1.45, -.27, -2.22, .77, .59, 5.2),
        muzzle=(-.8, .3, -5.4), length=16.8),
    'F22': dict(
        colors=('8d9ca7', '526573', '607887', '614931'),
        hull=[(-8.8, -.11, .04, .026), (-8.2, -.09, .40, .18), (-7.2, -.03, .71, .34),
              (-5.8, .02, 1.01, .53), (-4.3, .03, 1.19, .64), (-2.6, -.09, 1.35, .74),
              (-1.35, -.14, 1.80, .71), (.3, -.18, 2.18, .68), (3.1, -.16, 2.14, .64),
              (5.8, -.13, 1.83, .53), (7.25, -.13, 1.57, .39), (8.22, -.12, 1.31, .30)],
        glass=(-4.0, 3.55, .47, .63, .69),
        wing=[(1.35, -.02, -1.60, 7.0, .24), (2.28, .0, -.69, 6.35, .21),
              (4.62, .03, 1.48, 4.13, .135), (6.74, .03, 3.56, 1.79, .055)],
        stab=(1.25, -.1, 5.37, 4.45, 3.25, .96, 1.63),
        tail=(1.43, .24, 4.0, 2.93, 3.25, 1.11, 2.23, .42),
        engine=(.70, -.1, 8.90, .68, .43), duct=(1.48, -.22, -2.65, .54, .52, 4.4),
        muzzle=(-.8, .3, -5.85), length=18.2),
    'MIG21': dict(
        colors=('adb3af', '6b7673', '697159', '28434a'),
        hull=[(-8.45, -.02, .62, .59), (-8.0, -.01, .72, .68), (-6.7, .03, .76, .74),
              (-4.1, .05, .81, .78), (-2.2, .03, .87, .85), (.30, .03, .88, .83),
              (2.9, .03, .81, .75), (5.65, .02, .68, .67), (6.8, .0, .67, .66)],
        glass=(-2.70, 2.3, .61, .49, .49),
        wing=[(.60, -.13, -1, 6.13, .21), (1.42, -.13, .35, 4.84, .17),
              (3.32, -.18, 3.59, 1.75, .079), (4.18, -.21, 4.75, .63, .036)],
        stab=(.53, -.04, 4.43, 2.58, 2.07, .67, 1.58),
        tail=(0, .48, 1.67, 2.96, 4.86, 1.00, 3.18, 0),
        engine=(0, 0, 7.40, .65, .64),
        muzzle=(-.8, .3, -6.08), length=18.9),
    'SU27': dict(
        colors=('8ba6ba', '5e788d', '56829d', '273e47'),
        hull=[(-9.35, -.20, .045, .04), (-8.8, -.18, .37, .30), (-7.4, -.06, .71, .52),
              (-5.85, .05, .90, .68), (-4.25, .10, 1.00, .74), (-2.55, .01, 1.18, .73),
              (-1.18, -.16, 1.55, .72), (.70, -.27, 2.04, .71), (3.75, -.31, 2.08, .73),
              (6.33, -.36, 1.95, .58), (8.6, -.41, 1.53, .40), (9.05, -.36, 1.15, .30)],
        glass=(-4.75, 3.37, .62, .63, .60),
        wing=[(1.25, .03, -2.38, 7.05, .24), (2.09, .03, -1.20, 6.32, .21),
              (3.92, .04, .58, 4.82, .15), (6.54, .025, 2.73, 2.68, .092),
              (7.53, 0, 3.67, 1.72, .045)],
        stab=(1.78, -.2, 5.91, 5.33, 3.60, 1.10, 2.2),
        tail=(2.0, .22, 4.1, 3.51, 3.58, 1.12, 2.55, .08),
        engine=(1.15, -.45, 9.50, .75, .73), duct=(1.28, -.61, -1.77, .75, .66, 4.5),
        muzzle=(-.8, .3, -6.30), length=19.6),
    'SU57': dict(
        colors=('616970', '3b474f', '414a52', '47362e'),
        hull=[(-9.38, -.12, .04, .032), (-8.79, -.1, .42, .23), (-7.47, .0, .76, .42),
              (-5.96, .08, 1.00, .58), (-4.15, .05, 1.19, .64), (-2.61, -.11, 1.64, .68),
              (-1.30, -.24, 2.17, .71), (.62, -.26, 2.35, .76), (3.11, -.23, 2.19, .71),
              (5.87, -.24, 2.03, .61), (8.2, -.28, 1.80, .50), (8.73, -.32, 1.45, .32)],
        glass=(-4.50, 3.22, .52, .65, .60),
        wing=[(1.43, .03, -1.84, 7.15, .24), (2.40, .03, -.94, 6.50, .22),
              (4.80, .02, 1.08, 4.44, .14), (6.83, -.04, 3.46, 1.94, .05),
              (7.24, -.04, 3.86, 1.24, .031)],
        stab=(1.68, -.14, 5.58, 5.28, 3.74, .95, 1.93),
        tail=(1.85, .23, 4.64, 2.71, 3.34, .88, 2.1, .53),
        engine=(1.1, -.35, 9.30, .70, .67), duct=(1.37, -.62, -2.13, .74, .60, 4.5),
        muzzle=(-.8, .3, -6.30), length=19.6),
    'SU25': dict(
        colors=('7e8060', '646650', '5b6650', '2b4442'),
        hull=[(-8.2, -.17, .074, .10), (-7.7, -.15, .40, .32), (-6.65, -.03, .66, .56),
              (-5.26, .05, .81, .72), (-3.12, .10, .88, .83), (-1.3, .0, .94, .92),
              (.88, -.09, .97, .88), (3.20, -.09, .85, .71), (5.64, .01, .55, .48),
              (7.5, .08, .29, .29), (8.1, .13, .07, .12)],
        glass=(-3.71, 2.41, .61, .54, .58),
        wing=[(.79, .10, -.69, 4.33, .27), (1.81, .13, -.42, 3.79, .23),
              (4.62, .08, .30, 2.80, .16), (7.60, -.03, .89, 1.89, .085),
              (8.01, -.03, 1.03, 1.50, .053)],
        stab=(.35, .47, 5.29, 3.35, 2.57, 1.04, 1.07),
        tail=(0, .40, 3.95, 3.22, 3.42, 1.29, 1.77, 0),
        engine=(1.1, -.10, 5.10, .59, .55), duct=(1.16, -.10, -.95, .67, .64, 4.3),
        muzzle=(-.8, .3, -5.85), length=18.2),
    'TU22': dict(
        colors=('bfc6c4', '879597', '687b85', '2a3b44'),
        hull=[(-27, -.15, .04, .04), (-25.8, -.11, .43, .25), (-24.2, .0, .84, .56),
              (-22.1, .04, 1.21, .89), (-19, .15, 1.60, 1.35), (-16.3, .05, 1.78, 1.63),
              (-11.9, -.08, 1.86, 1.64), (-5.3, -.10, 1.95, 1.55), (-.38, -.11, 2.15, 1.60),
              (4.2, -.13, 2.57, 1.56), (9.2, -.19, 2.62, 1.44), (15.5, -.28, 2.36, 1.31),
              (18.8, -.34, 2.22, 1.13), (20.8, -.39, 2.00, .96)],
        glass=(-17.35, 4.56, 1.37, 1.20, .69),
        wing=[(1.78, .06, -5.33, 11.86, .52), (3.50, .09, -4.48, 10.44, .44),
              (6.42, .06, -2.26, 8.72, .36), (12.82, -.03, 2.02, 5.02, .22),
              (17.17, -.15, 6.01, 2.46, .104)],
        stab=(1.33, .26, 13.70, 7.25, 5.58, 1.98, 4.40),
        tail=(0, .85, 9.12, 8.06, 9.86, 2.55, 6.68, 0),
        engine=(1.30, -.40, 21.10, 1.12, 1.10), duct=(2.13, -.03, -3.64, 1.16, 1.09, 11.1),
        muzzle=(-.8, .3, -18.0), length=56.0),
}


def airframe(name, colors):
    root = empty(name)
    body = empty('Airframe', root)
    body['part'] = 'airframe'
    paint = material(f'{name} upper paint', colors[0])
    under = material(f'{name} lower paint', colors[1])
    panel = material(f'{name} control surfaces', colors[2])
    glass = material(f'{name} canopy', colors[3], .31, .19)
    return root, body, [paint, under, panel], glass


def surface_pair(body, name, sections, colors, insignia=0):
    for sign in (1, -1):
        airfoil(name, body, sections, colors, sign=sign)
        if insignia:
            wing_mark(body, sections, sign, TEAM, MARK_EDGE, insignia)


def stabilizers(body, stab, tail, colors):
    x, y, z, tip, root, chord, sweep = stab
    surface_pair(body, 'Horizontal stabilizer', [
        (x, y, z, root, .14), (x + (tip - x) * .60, y, z + sweep * .60, root * .66, .08),
        (tip, y + .03, z + sweep, chord, .037),
    ], colors)
    x, y, z, height, root, chord, sweep, cant = tail
    levels = [
        (y, x, z, root, .16),
        (y + height * .38, x, z + sweep * .39, root * .71, .10),
        (y + height * .86, x, z + sweep * .86, chord * 1.31, .052),
        (y + height, x, z + sweep, chord, .032),
    ]
    # The leading edge and rudder taper in both plan and thickness.
    for sign in ((1, -1) if x else (1,)):
        airfoil('Vertical stabilizer', body, levels, colors, vertical=True, cant=cant, sign=sign)


def attachment_data(root, length, muzzle, wing, nozzles=()):
    x, y, z, chord, thickness = wing[-1]
    root['length'] = length
    root['muzzle'] = muzzle
    root['wingtips'] = (x, y, z + chord * .55, -x, y, z + chord * .55)
    if nozzles:
        root['nozzles'] = tuple(value for nozzle in nozzles for value in nozzle)
    for sign in (1, -1):
        tip_mat = PORT if sign < 0 else STARBOARD
        loft('Wingtip navigation lamp', root.children[0], [
            (z + chord * .13, y, .033, .024), (z + chord * .21, y, .086, .052),
            (z + chord * .41, y, .079, .046), (z + chord * .51, y, .026, .022),
        ], [tip_mat], x=x * sign, sides=12)


def jet(name, spec):
    root, body, colors, glass = airframe(name, spec['colors'])
    paint, under, trim = colors
    nose_color = {'F14': 2, 'F22': 2, 'SU27': 2, 'SU57': 2, 'TU22': 2, 'MIG21': 0}.get(name, 0)
    hull = spec['hull']
    if name == 'MIG21':
        # The nose duct folds inward around the characteristic central shock cone.
        z, y, w, h = hull[0]
        hull = [(z + 1.5, y, .42, .41), (z + .10, y, w * .82, h * .82)] + hull
    loft('Contoured fuselage', body, hull, colors + [SHADOW],
         lambda i, j, n: 3 if name == 'MIG21' and i == 0 else nose_color if i < 3 else skin(i, j, n),
         shape=.70 if name in ('F22', 'SU57') else .92)
    if name == 'MIG21':
        loft('Nose shock cone', body, [
            (-9.02, 0, .019, .019), (-8.73, 0, .16, .16), (-8.37, 0, .27, .27),
            (-7.95, 0, .35, .35), (-7.32, 0, .41, .41),
        ], [trim], sides=24)
    canopy(body, *spec['glass'], glass, trim, tandem=name in ('F14', 'TU22'))
    surface_pair(body, 'Main wing', spec['wing'], colors, .62 if name != 'TU22' else 1.02)
    stabilizers(body, spec['stab'], spec['tail'], colors)
    x, y, z, w, h = spec['engine']
    engines = (x, -x) if x else (0,)
    for side in engines:
        exhaust(body, side, y, z, w, h, trim, STEEL, SHADOW, square=name == 'F22')
    if 'duct' in spec:
        x, y, z, w, h, depth = spec['duct']
        for sign in (1, -1):
            intake(body, sign * x, y, z, w, h, depth, under, trim, SHADOW,
                   square=name in ('F14', 'F22', 'SU27', 'SU57', 'TU22'))
            if name == 'SU25':
                loft('Engine fairing', body, [
                    (1.45, y, .63, .63), (2.8, y, .68, .67),
                    (3.75, y, .65, .61), (4.28, y, .61, .56),
                ], colors, skin, x=sign * x)
    if name == 'SU27':
        loft('Aft stinger', body, [(7.4, -.22, .55, .28), (8.95, -.16, .39, .24),
                                 (10.1, -.13, .20, .14), (10.42, -.11, .05, .07)], colors)
    radii = {'F14': .578, 'F22': .527, 'MIG21': .527, 'SU27': .595, 'SU57': .561, 'SU25': .4675, 'TU22': .8925}
    ex, ey, ez, _, _ = spec['engine']
    attachment_data(root, spec['length'], spec['muzzle'], spec['wing'],
                    [(side, ey, ez, radii[name]) for side in ((ex, -ex) if ex else (0,))])


def thunderbolt():
    root, body, colors, glass = airframe('A10', ('9ba8a6', '677575', '768989', '314e57'))
    paint, under, trim = colors
    hull = [(-8.47, -.19, .24, .19), (-8.19, -.10, .44, .34), (-7.65, -.02, .64, .51),
            (-6.67, .08, .78, .68), (-5.11, .10, .89, .78), (-3.20, .03, .97, .90),
            (-.92, -.02, 1.01, .92), (1.40, -.06, .99, .88), (3.53, -.02, .80, .74),
            (5.30, .03, .54, .49), (7.53, .11, .30, .30), (8.05, .16, .08, .09)]
    loft('Armored fuselage', body, hull, colors, skin, shape=.85)
    loft('Nose fairing', body, [(-8.88, -.30, .16, .15), (-8.72, -.30, .20, .19),
                               (-8.02, -.30, .21, .19)], [STEEL])
    canopy(body, -4.35, 2.88, .59, .61, .78, glass, trim)
    wing = [(.62, -.38, -1.43, 4.16, .29), (2.67, -.35, -1.25, 3.70, .254),
            (4.04, -.30, -.94, 3.12, .195), (8.64, -.02, -.55, 2.19, .109),
            (9.40, .05, -.18, 1.54, .068)]
    surface_pair(body, 'Straight wing', wing, colors, .64)
    stabilizers(body, (.20, .32, 5.55, 3.71, 2.72, 1.52, .26),
                (3.36, -.39, 5.46, 2.84, 2.88, 1.42, .42, .015), colors)
    for sign in (1, -1):
        x = sign * 1.30
        loft('Nacelle support', body, [(1.0, .49, .15, .28), (2.21, .60, .31, .54),
                                     (3.71, .57, .37, .57), (4.77, .53, .18, .33)], [paint], x=sign * .88)
        loft('Turbofan nacelle and inlet', body, [
            (4.99, 1.25, .61, .61), (3.75, 1.25, .77, .77), (2.6, 1.25, .83, .83),
            (1.35, 1.25, .81, .81), (.72, 1.25, .79, .79), (.56, 1.25, .75, .75),
            (.60, 1.25, .65, .65), (1.10, 1.25, .59, .59), (1.22, 1.25, .10, .10),
        ], colors + [SHADOW], lambda i, j, n: 3 if i >= 6 else 2 if i == 5 else skin(i, j, n), x=x)
        exhaust(body, x, 1.25, 5.7, .60, .59, trim, STEEL, SHADOW)
    attachment_data(root, 18, (0, -.3, -9), wing, [(1.3, 1.25, 5.7, .45), (-1.3, 1.25, 5.7, .45)])


def spitfire():
    root, body, colors, glass = airframe('SPITFIRE', ('737a56', 'adb3a9', '515f50', '304b4b'))
    paint, under, trim = colors
    loft('Merlin cowling and tapered fuselage', body, [
        (-3.96, .01, .33, .39), (-3.73, .07, .46, .50), (-3.22, .11, .51, .59),
        (-2.48, .095, .54, .60), (-1.45, .06, .60, .63), (-.54, .06, .64, .65),
        (.60, .04, .62, .67), (1.52, .05, .50, .57), (2.67, .075, .37, .43),
        (3.72, .11, .23, .31), (4.57, .15, .15, .24), (4.82, .14, .06, .13),
    ], colors, skin)
    canopy(body, .16, 2.02, .47, .43, .61, glass, trim, tandem=True)
    wing = [(.39, -.28, -1.92, 2.95, .16), (1.29, -.22, -1.96, 3.04, .15),
            (2.35, -.13, -1.81, 2.74, .123), (3.44, -.03, -1.59, 2.29, .096),
            (4.41, .07, -1.27, 1.68, .065), (5.18, .14, -.92, 1.02, .045),
            (5.58, .18, -.61, .50, .025), (5.74, .19, -.36, .09, .018)]
    surface_pair(body, 'Elliptical wing', wing, colors, .48)
    stabilizers(body, (.12, .19, 3.74, 1.83, 1.22, .32, .47),
                (0, .24, 3.64, 1.69, 1.40, .46, .46, 0), colors)
    for sign in (1, -1):
        intake(body, sign * 1.54, -.49, -.02, .35, .19, .98, under, trim, SHADOW, square=True)
        for i in range(6):
            z = -2.86 + i * .17
            loft('Individual exhaust stub', body, [(z, .32, .048, .041),
                                                  (z + .12, .33, .094, .058),
                                                  (z + .22, .33, .073, .049)],
                 [STEEL], x=sign * (.48 + i * .012), sides=10)
    prop = empty('Propeller', root, (0, 0, -4.15))
    prop['part'] = 'propeller'
    loft('Spinner', prop, [(-.67, .0, .027, .03), (-.55, .0, .16, .16),
                           (-.31, .0, .28, .29), (-.10, .0, .35, .35),
                           (.21, .0, .34, .34)], [trim, STEEL], lambda i, j, n: int(i == 3))
    blade = [(.24, 0, -.06, .13, .04), (.60, 0, -.13, .29, .045),
             (1.06, 0, -.15, .32, .043), (1.56, 0, -.03, .22, .03),
             (1.70, 0, .01, .13, .02), (1.76, 0, .07, .035, .012)]
    for i in range(4):
        obj = airfoil_blade(prop, blade)
        obj.rotation_euler.y = i * pi / 2
    attachment_data(root, 10, (1.8, -.3, -2.6), wing)


def airfoil_blade(parent, sections):
    # Blade span is in the propeller's XY disc, with chord running around the hub.
    colors = [SHADOW, TIP_YELLOW]
    rings = []
    for i, (x, y, leading, chord, thickness) in enumerate(sections):
        section = [(u, 1) for u in CHORD] + [(u, -1) for u in reversed(CHORD)]
        rings.append([(x, leading + u * chord, -.05 - (y + airfoil_y(u, thickness) * side) - .014 * i)
                      for u, side in section])
    return ring_shell('Tapered propeller blade', parent, rings, colors, lambda i, j, n: int(i >= 3))


def join_for_export(parent):
    # Preserve the individually named/editable parts in the .blend source.
    # The game export batches parts that share the same material.
    parts = [obj for obj in parent.children if obj.type == 'MESH']
    if not parts:
        return
    bpy.ops.object.select_all(action='DESELECT')
    for obj in parts:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    merged = bpy.context.object
    merged.name = f'{parent.parent.name} {parent.name} mesh'


def aircraft_roots():
    names = JETS.keys() | {'A10', 'SPITFIRE'}
    return sorted((obj for obj in bpy.context.scene.objects if obj.name in names), key=lambda obj: obj.name)


def export_aircraft():
    for obj in aircraft_roots():
        obj.location = (0, 0, 0)
        for part in obj.children:
            join_for_export(part)
    bpy.ops.export_scene.gltf(filepath=str(OUT / 'aircraft.glb'), export_format='GLB',
                              export_extras=True, export_yup=True, export_texcoords=False)


if __name__ == '__main__' and '--export-only' not in sys.argv:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    TEAM = material('Team insignia', '337ab1', .08, .66)
    MARK_EDGE = material('Insignia border', 'c3cdcd', .10, .65)
    STEEL = material('Heat-stained steel', '67615a', .53, .48)
    SHADOW = material('Recess and duct lining', '191e23', .08, .86)
    PORT = material('Port navigation light', 'e0403b', .15, .24)
    STARBOARD = material('Starboard navigation light', '41ca87', .15, .24)
    TIP_YELLOW = material('Propeller warning yellow', 'debd66', .10, .60)
    for key, definition in JETS.items():
        jet(key, definition)
    thunderbolt()
    spitfire()

    # Space aircraft apart for editing and hide the empties in the viewport overlay.
    for i, obj in enumerate(aircraft_roots()):
        obj.location = Vector(((i % 3 - 1) * 52, (i // 3 - 1) * 53, 0))
        obj.select_set(False)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == 'VIEW_3D':
                space = area.spaces.active
                space.overlay.show_extras = False
                space.shading.color_type = 'MATERIAL'
                space.region_3d.view_distance = 142
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'aircraft.blend'), compress=True)

if __name__ == '__main__':
    export_aircraft()
