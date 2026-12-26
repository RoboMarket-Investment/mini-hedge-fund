"""The two robots of the Strategies section, modelled and lit in Blender (Cycles).

  blender -b --factory-startup -P blender/make_robots.py -- [--only trend,meanrev] [--theme dark,light] [--size 1000] [--samples 192] [--device CPU] [--out folder]

One body, two jobs. Both robots are the same satin teal and silver as the hero's pillars, stand on the same kind of
round plinth and are lit like the coins (make_coins.py): a wide key from the upper left, a thin warm strip behind the
right edge. What each one does is on its chest screen and in its hand:
  trend    a line that climbs, and the arrow it follows
  meanrev  a line that dips and turns, and the coin it picked up at the bottom
Output is a still with alpha, cropped to the object: hedgefund/static/assets/robots/<name>.webp for the dark theme and
<name>-light.webp for the light one (the same scene on a pale plinth in a brighter room).
"""
import math
import os
import shutil
import subprocess
import sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import make_icons as mi  # noqa: E402
import make_coins as mc  # noqa: E402

opt = mc.opt
TEAL, SILVER, WARM = "#14917f", "#c2cbce", "#d2a04a"


def metal(name, hexcol, rough=0.34, metallic=0.8, coat=0.0, brush=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt, b = m.node_tree, m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = mi.hex_lin(hexcol)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = rough
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = 0.08
    if brush:  # the pillars' fine vertical grain
        tc, mp = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeMapping")
        nz, bump = nt.nodes.new("ShaderNodeTexNoise"), nt.nodes.new("ShaderNodeBump")
        mp.inputs["Scale"].default_value = (60.0, 60.0, 1.0)
        nz.inputs["Scale"].default_value = 1.0
        nz.inputs["Detail"].default_value = 3.0
        bump.inputs["Strength"].default_value = brush
        bump.inputs["Distance"].default_value = 0.004
        nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
        nt.links.new(mp.outputs[0], nz.inputs["Vector"])
        nt.links.new(nz.outputs[0], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def lamp(name, hexcol, strength):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = mi.hex_lin(hexcol)
    b.inputs["Emission Color"].default_value = mi.hex_lin(hexcol)
    b.inputs["Emission Strength"].default_value = strength
    b.inputs["Roughness"].default_value = 0.4
    return m


def facing(ob, loc):
    """A part built flat in XY and facing +Z, turned to face the camera (-Y) and set at `loc`."""
    ob.data.transform(Matrix.Rotation(math.radians(90), 4, "X"))
    ob.location = loc
    return ob


def panel(name, w, h, r, depth, bevel, material, loc):
    return facing(mi.slab(name, [mi.rrect_pts(w, h, r, 12)], depth, bevel, material, bevel_res=5), loc)


def line(name, pts, radius, material, y):
    return mi.stroke(name, [(x, y, z) for x, z in pts], radius, material)


def curve(fn, a, b, n=28):
    return [(a + (b - a) * k / n, fn(a + (b - a) * k / n)) for k in range(n + 1)]


def arrow(pts, w, hl, hw, depth, bevel, material, loc):
    total = mi.poly_len(pts)
    return facing(mi.slab("arrow", [mi.arrow_outline(pts, 0.0, total, w, hl, hw)], depth, bevel, material, bevel_res=4), loc)


def limb(name, pts, r, material):
    return mi.stroke(name, pts, r, material)


def build(name, theme):
    mi.clear_scene()
    mi._MATS.clear()
    lit = theme == "light"
    body, silver = metal("body", "#1b8f80" if lit else TEAL, 0.36, 0.72, 0.25, 0.22), metal("silver", SILVER, 0.33, 0.8, 0.0, 0.16)
    dark, glass = metal("dark", "#2a3135", 0.42, 0.6), metal("glass", "#07100f", 0.12, 0.0, 1.0)
    glow, soft = lamp("glow", "#63ecd6", 2.2), lamp("soft", "#1f6f66", 0.5)
    base, lip = metal("base", "#c7d1d4" if lit else "#22282b", 0.42, 0.55, 0.2), metal("lip", "#dfe6e8" if lit else "#59646a", 0.3, 0.8)
    objs = []
    add = objs.append
    # the plinth: a low disc with a turned lip
    add(mi.lathe("disc", mi.round_profile([(0.0, 0.0), (1.24, 0.0), (1.24, 0.15), (1.16, 0.2), (0.0, 0.2)], 0.05, 6), base, segs=180))
    add(mi.lathe("ring", mi.round_profile([(1.11, 0.17), (1.215, 0.17), (1.215, 0.215), (1.11, 0.215)], 0.018, 4), lip, segs=180, caps=False))
    z0 = 0.2
    for s in (-1, 1):  # feet
        add(mi.rbox("foot", (0.42, 0.62, 0.24), 0.1, silver, (s * 0.31, -0.06, z0 + 0.12), segments=6))
        add(mi.cyl("leg", 0.12, 0.26, dark, (s * 0.31, 0.0, z0 + 0.32)))
    # body
    bz = z0 + 0.98
    add(mi.rbox("body", (1.3, 0.92, 1.16), 0.27, body, (0, 0, bz), segments=10))
    add(panel("bezel", 0.96, 0.72, 0.17, 0.08, 0.02, silver, (0, -0.455, bz)))
    add(panel("screen", 0.86, 0.62, 0.13, 0.05, 0.012, glass, (0, -0.49, bz)))
    y = -0.522
    if name == "trend":
        pts = [(-0.3, bz - 0.17), (-0.1, bz + 0.01), (0.04, bz - 0.07), (0.29, bz + 0.18)]
        add(line("glyph", pts, 0.034, glow, y))
        add(line("tip", [(0.12, bz + 0.18), (0.29, bz + 0.18), (0.29, bz + 0.01)], 0.034, glow, y))
    else:
        pts = curve(lambda x: bz + 0.17 - 0.36 * math.exp(-((x + 0.02) / 0.15) ** 2), -0.31, 0.31)
        add(line("glyph", pts, 0.03, glow, y))
        add(mi.sphere("low", 0.062, glow, (-0.02, y, bz - 0.175)))
    # neck, head, visor, eyes
    hz = bz + 1.14
    add(mi.cyl("neck", 0.2, 0.3, dark, (0, 0, bz + 0.64)))
    add(mi.rbox("head", (1.46, 1.02, 0.98), 0.32, silver, (0, 0, hz), segments=12))
    add(panel("brow", 1.18, 0.62, 0.25, 0.08, 0.02, dark, (0, -0.5, hz - 0.01)))
    add(panel("visor", 1.1, 0.54, 0.22, 0.07, 0.03, glass, (0, -0.53, hz - 0.01)))
    for s in (-1, 1):
        add(line("eye", [(s * 0.24, hz - 0.07), (s * 0.24, hz + 0.06)], 0.072, glow, -0.565))
        ear = mi.cyl("ear", 0.24, 0.16, body, bevel=0.05, bevel_segments=5)
        ear.data.transform(Matrix.Rotation(math.radians(90), 4, "Y"))
        ear.location = (s * 0.77, 0, hz)
        add(ear)
    add(mi.cyl("rod", 0.035, 0.3, dark, (0, 0, hz + 0.6)))
    add(mi.sphere("ball", 0.115, body, (0, 0, hz + 0.78)))
    # arms: the left one hangs, the right one (screen right) holds up the thing it works with
    sh = bz + 0.3
    add(mi.sphere("sl", 0.19, silver, (-0.72, 0, sh)))
    add(limb("al", [(-0.75, 0, sh), (-0.92, -0.06, sh - 0.34), (-0.86, -0.2, sh - 0.62)], 0.095, dark))
    add(mi.sphere("hl", 0.165, body, (-0.86, -0.22, sh - 0.68)))
    add(mi.sphere("sr", 0.19, silver, (0.72, 0, sh)))
    hand = Vector((1.16, -0.34, sh - 0.04))
    add(limb("ar", [(0.75, 0, sh), (1.0, -0.08, sh - 0.27), tuple(hand)], 0.095, dark))
    add(mi.sphere("hr", 0.165, body, tuple(hand)))
    if name == "trend":
        pts = [(-0.02, -0.1), (0.2, 0.3), (0.35, 0.19), (0.66, 0.78)]
        add(arrow(pts, 0.16, 0.28, 0.43, 0.15, 0.03, silver, (hand.x, hand.y - 0.05, hand.z + 0.02)))
    else:
        r = 0.44
        field, rim, mark = metal("field", WARM, 0.36, 0.85), metal("rim", "#dcc48e", 0.28, 0.9), metal("mark", "#f0e2bd", 0.3, 0.8)
        coin = [mi.lathe("coin", mi.round_profile([(0.0, -0.05), (r, -0.07), (r, 0.07), (r - 0.07, 0.07), (r - 0.08, 0.035), (0.0, 0.035)], 0.018, 4), rim, segs=128)]
        coin.append(mi.cyl("fld", r - 0.078, 0.02, field, (0, 0, 0.034)))
        g = mi.text_obj("usd", "$", mi.FONT_BLACK if os.path.exists(mi.FONT_BLACK) else mi._font(), 0.66, 0.05, 0.012, mark)
        g.location = (0, 0, 0.06)
        coin.append(g)
        c = mi.join(coin, "coin")
        c.data.transform(Matrix.Rotation(math.radians(90), 4, "X"))
        c.location = (hand.x + 0.17, hand.y - 0.05, hand.z + 0.55)
        add(c)
    root = bpy.data.objects.new("root", None)
    bpy.context.scene.collection.objects.link(root)
    for o in objs:
        o.parent = root
    root.rotation_euler = (0, 0, math.radians(-24))  # the lit front to the left, one side wall in shade, as the pillars stand
    mid = (0, 0, 1.5)
    mc.area((-4.6, -4.8, 5.2), mid, 3.2, 520 if lit else 430, (0.98, 0.99, 1.0))
    mc.area((4.6, 2.0, 2.6), mid, 0.8, 330 if lit else 420, (1.0, 0.8, 0.6), 5.0)
    mc.area((0.2, -1.4, 6.6), mid, 2.8, 190, (1, 1, 1), 1.6)
    mc.area((-6.2, -2.2, 1.8), mid, 1.8, 170, (0.9, 0.97, 1.0), 5.0)
    mc.area((3.6, -6.0, 2.4), mid, 3.0, 230 if lit else 120, (1.0, 0.98, 0.95))
    sc = bpy.context.scene
    w = bpy.data.worlds.new("w")
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    tc, sep, ramp = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeSeparateXYZ"), nt.nodes.new("ShaderNodeValToRGB")
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs["Z"], ramp.inputs[0])
    ramp.color_ramp.elements[0].color = (0.3, 0.33, 0.35, 1) if lit else (0.035, 0.04, 0.045, 1)
    ramp.color_ramp.elements[1].color = (0.85, 0.9, 0.93, 1) if lit else (0.55, 0.6, 0.65, 1)
    nt.links.new(ramp.outputs[0], nt.nodes["Background"].inputs[0])
    nt.nodes["Background"].inputs[1].default_value = 0.75 if lit else 0.5
    cd = bpy.data.cameras.new("c")
    cd.lens = 100
    cam = bpy.data.objects.new("c", cd)
    look = Vector((0.12, 0, 1.52))
    cam.location = look + Vector((0, -11.6, 2.5))
    cam.rotation_euler = (look - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.collection.objects.link(cam)
    sc.camera = cam


def main():
    out = os.path.abspath(opt("out", os.path.join(HERE, "..", "hedgefund", "static", "assets", "robots")))
    work = os.path.join(HERE, "build", "robots")
    os.makedirs(out, exist_ok=True)
    os.makedirs(work, exist_ok=True)
    size = int(opt("size", "1000"))
    for theme in opt("theme", "dark,light").split(","):
        for name in opt("only", "trend,meanrev").split(","):
            build(name, theme)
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
            file = name + ("-light" if theme == "light" else "")
            png = os.path.abspath(os.path.join(work, file + ".png"))
            sc.render.filepath = png
            bpy.ops.render.render(write_still=True)
            py = shutil.which("python") or shutil.which("python3")
            # one crop for the whole set, so both robots stand on the same line at the same scale
            subprocess.run([py, "-c", "import sys;from PIL import Image;im=Image.open(sys.argv[1]).convert('RGBA');W,H=im.size;b=im.getchannel('A').point(lambda v:255 if v>8 else 0).getbbox();"
                            "print('ROBOT',sys.argv[2],'visible',[round(v/W,3) for v in b]);im=im.crop((round(W*.15),round(H*.08),round(W*.885),round(H*.95)));im.save(sys.argv[2],'WEBP',quality=88,alpha_quality=95,method=6);print(im.size)",
                            png, os.path.abspath(os.path.join(out, file + ".webp"))], check=True)


if __name__ == "__main__":
    main()
