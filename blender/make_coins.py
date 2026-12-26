"""The four market coins of the Markets panel: struck metal, modelled and lit in Blender (Cycles).

  blender -b --factory-startup -P blender/make_coins.py -- [--only btc,eth,sol,gold] [--size 720] [--samples 192] [--device CPU]

Each coin is one smooth revolved blank, a thick rounded rim around a sunken field, with the market's mark raised on it.
The rim and the mark are the page's own silver (the Buy & hold column), the field is a satin tint as deep as the robots'
teal, and the light falls from the upper left to a dim right side with a thin warm edge, as it does on the columns, so
the coins and the columns read as one set. It stands on its edge, turned so its thickness shows. Output is a still with
alpha, cropped to the coin itself: hedgefund/static/assets/coins/<name>.webp. The page draws the shadow and the
reflection, so one render serves both themes. The glyph outlines come from make_icons.py.
"""
import math
import os
import subprocess
import sys
import shutil

import bpy
import bmesh
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import make_icons as mi  # noqa: E402

ARGV = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def opt(name, default):
    return ARGV[ARGV.index("--" + name) + 1] if "--" + name in ARGV else default


SILVER = "#c2cbce"  # the hold column's clay
FIELD = {"btc": "#c0651f", "eth": "#4261a8", "sol": "#12897f", "gold": "#c08a24"}


def satin(name, hexcol, rough, brush=0.0, falls=(1.0, 0.72)):
    """Brushed satin metal: the grain runs up and down the coin, as it does on the columns, and the tint falls
    from `falls[0]` at the lit left side to `falls[1]` at the right, the columns' own soft gradient."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt, b = m.node_tree, m.node_tree.nodes["Principled BSDF"]
    rgb = mi.hex_lin(hexcol)[:3]
    co, sx, tint = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeSeparateXYZ"), nt.nodes.new("ShaderNodeValToRGB")
    span = nt.nodes.new("ShaderNodeMapRange")
    span.inputs["From Min"].default_value, span.inputs["From Max"].default_value = -1.0, 1.0
    for i, k in enumerate(falls):
        tint.color_ramp.elements[i].color = tuple(min(1.0, c * k) for c in rgb) + (1.0,)
    tint.color_ramp.interpolation = "EASE"
    nt.links.new(co.outputs["Object"], sx.inputs[0])
    nt.links.new(sx.outputs["X"], span.inputs["Value"])
    nt.links.new(span.outputs["Result"], tint.inputs[0])
    nt.links.new(tint.outputs[0], b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = 0.82
    b.inputs["Roughness"].default_value = rough
    if brush:
        tc, mp = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeMapping")
        nz, bump = nt.nodes.new("ShaderNodeTexNoise"), nt.nodes.new("ShaderNodeBump")
        mp.inputs["Scale"].default_value = (70.0, 70.0, 1.2)
        nz.inputs["Scale"].default_value = 1.0
        nz.inputs["Detail"].default_value = 3.0
        bump.inputs["Strength"].default_value = brush
        bump.inputs["Distance"].default_value = 0.004
        nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
        nt.links.new(mp.outputs[0], nz.inputs["Vector"])
        nt.links.new(nz.outputs[0], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def blank(field, rim):
    """The revolved blank facing +Z: (radius, z, material of the band that starts here), its rim one round shoulder."""
    T, W, R = 0.15, 0.055, 0.05
    front = [(0.0, T - W, 0), (0.80, T - W, 0), (0.815, T - W + 0.006, 1), (0.825, T - 0.02, 1)]
    front += [(0.845 - 0.02 * math.cos(a), T - 0.02 + 0.02 * math.sin(a), 1) for a in (math.pi / 8 * k for k in range(1, 5))]
    front += [(1.0 - R + R * math.sin(a), T - R + R * math.cos(a), 1) for a in (math.pi / 16 * k for k in range(0, 9))]
    prof = front + [(r, -z, max(0, m)) for r, z, m in reversed(front[1:])]
    prof.append((0.0, -(T - W), 0))
    N = 512
    bm = bmesh.new()
    rings = []
    for r, z, _ in prof:
        if r == 0:
            rings.append([bm.verts.new((0, 0, z))])
            continue
        ring = []
        for i in range(N):
            a = 2 * math.pi * i / N
            ring.append(bm.verts.new((r * math.cos(a), r * math.sin(a), z)))
        rings.append(ring)
    for k in range(len(rings) - 1):
        a, b, mat = rings[k], rings[k + 1], prof[k][2]
        for i in range(N):
            j = (i + 1) % N
            if len(a) == 1:
                f = bm.faces.new((a[0], b[i], b[j]))
            elif len(b) == 1:
                f = bm.faces.new((a[i], b[0], a[j]))
            else:
                f = bm.faces.new((a[i], b[i], b[j], a[j]))
            f.material_index = mat
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("blank")
    bm.to_mesh(me)
    bm.free()
    for m in (field, rim):
        me.materials.append(m)
    ob = bpy.data.objects.new("blank", me)
    bpy.context.scene.collection.objects.link(ob)
    mi.finish_mesh(ob, sharp_deg=40)
    return ob


def area(loc, target, size, power, color=(1, 1, 1), size_y=None):
    ld = bpy.data.lights.new("a", "AREA")
    ld.energy, ld.color, ld.size = power, color, size
    if size_y:
        ld.shape, ld.size_y = "RECTANGLE", size_y
    ob = bpy.data.objects.new("a", ld)
    ob.location = loc
    ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.collection.objects.link(ob)


def build(name):
    mi.clear_scene()
    mi._MATS.clear()
    field, rim, mark = satin("field", FIELD[name], 0.42, 0.4, (1.75, 0.42)), satin("rim", SILVER, 0.34, 0.16), satin("mark", SILVER, 0.36, 0.3)
    parts = [blank(field, rim)]
    top = 0.15 - 0.055
    if name == "gold":
        g = mi._fit_glyph(mi.text_obj("au", "Au", mi.FONT_BLACK if os.path.exists(mi.FONT_BLACK) else mi._font(), 1.0, 0.075, 0.02, mark), 0.98)
    else:
        g = mi._fit_glyph(mi.coin_symbol(name, mark, bold=True), 1.0 if name != "sol" else 0.94)
        g.data.transform(Matrix.Diagonal((1, 1, 1.5, 1)))
    lo = min(v.co.z for v in g.data.vertices)
    g.data.transform(Matrix.Translation((0, 0, top - lo - 0.006)))
    parts.append(g)
    root = bpy.data.objects.new("root", None)
    bpy.context.scene.collection.objects.link(root)
    for p in parts:
        p.data.transform(Matrix.Rotation(math.radians(90), 4, "X"))  # face -Y, up is +Z
        p.parent = root
    root.rotation_euler = (math.radians(-5), 0, math.radians(-27))  # leans back a little, its thickness to the right
    # light: a wide key up left that dies away across the face, a thin warm strip behind right for the edge, a soft top
    area((-3.6, -3.6, 2.6), (0, 0, 0.1), 2.6, 120, (0.97, 0.99, 1.0))
    area((3.4, 0.9, 0.6), (0.6, 0, 0), 0.5, 70, (1.0, 0.8, 0.6), 4.0)
    area((0.4, -1.6, 4.6), (0, 0, 0.6), 2.2, 40, (1, 1, 1), 1.0)
    # what the satin mirrors: a tall card where the face looks back at the camera, left of centre so the right side stays dim
    area((-4.6, -3.0, 0.9), (0, 0, 0.0), 1.5, 42, (1.0, 1.0, 1.0), 3.6)
    sc = bpy.context.scene
    w = bpy.data.worlds.new("w")
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    tc, sep, ramp = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeSeparateXYZ"), nt.nodes.new("ShaderNodeValToRGB")
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs["Z"], ramp.inputs[0])
    ramp.color_ramp.elements[0].color = (0.035, 0.04, 0.045, 1)
    ramp.color_ramp.elements[1].color = (0.62, 0.66, 0.7, 1)
    nt.links.new(ramp.outputs[0], nt.nodes["Background"].inputs[0])
    nt.nodes["Background"].inputs[1].default_value = 0.5
    cd = bpy.data.cameras.new("c")
    cd.lens = 125
    cam = bpy.data.objects.new("c", cd)
    cam.location = (0, -7.4, 0.9)
    cam.rotation_euler = (Vector((0, 0, 0)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.collection.objects.link(cam)
    sc.camera = cam


def main():
    size, out = int(opt("size", "720")), os.path.join(HERE, "..", "hedgefund", "static", "assets", "coins")
    work = os.path.join(HERE, "build", "coins")
    os.makedirs(out, exist_ok=True)
    os.makedirs(work, exist_ok=True)
    for name in opt("only", "btc,eth,sol,gold").split(","):
        build(name)
        sc = bpy.context.scene
        sc.render.engine = "CYCLES"
        device = opt("device", "CPU")
        if device != "CPU":
            prefs = bpy.context.preferences.addons["cycles"].preferences
            prefs.compute_device_type = device
            prefs.get_devices()
            for d in prefs.devices:
                d.use = True
            sc.cycles.device = "GPU"
        sc.cycles.samples = int(opt("samples", "192"))
        sc.cycles.use_denoising = True
        sc.render.film_transparent = True
        sc.render.resolution_x = sc.render.resolution_y = size
        sc.render.resolution_percentage = 100
        sc.view_settings.view_transform = "Standard"
        sc.render.image_settings.file_format = "PNG"
        sc.render.image_settings.color_mode = "RGBA"
        png = os.path.abspath(os.path.join(work, name + ".png"))
        sc.render.filepath = png
        bpy.ops.render.render(write_still=True)
        py = shutil.which("python") or shutil.which("python3")
        subprocess.run([py, "-c", "import sys;from PIL import Image;im=Image.open(sys.argv[1]).convert('RGBA');b=im.getchannel('A').point(lambda v:255 if v>8 else 0).getbbox();"
                        "im=im.crop(b);im.save(sys.argv[2],'WEBP',quality=88,alpha_quality=95,method=6);print(sys.argv[2],im.size)",
                        png, os.path.abspath(os.path.join(out, name + ".webp"))], check=True)


if __name__ == "__main__":
    main()
