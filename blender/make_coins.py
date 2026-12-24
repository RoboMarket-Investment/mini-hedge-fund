"""The four market coins of the Markets panel: struck metal, modelled and lit in Blender (Cycles).

  blender -b --factory-startup -P blender/make_coins.py -- [--only btc,eth,sol,gold] [--size 720] [--samples 192] [--device CPU]

Each coin is one revolved blank (a raised polished lip, a beaded ring, a sandblasted field, a reeded edge) with the
market's mark struck on it in relief. It stands on its edge, turned so the reeded edge shows. Output is a still with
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


# field (sandblasted), lip / glyph (polished), edge
COINS = {
    "btc": ("#d9741a", "#ffc58a", "#e39a52"),
    "eth": ("#3f5fae", "#c9d6f5", "#94a6d4"),
    "sol": ("#0c8f84", "#b4f1e6", "#6cc4b8"),
    "gold": ("#d79a2b", "#ffe3a0", "#f0c060"),
}


def metal(name, hexcol, rough, grain=0.0, scale=260.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt, b = m.node_tree, m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = mi.hex_lin(hexcol)[:3] + (1.0,)
    b.inputs["Metallic"].default_value = 1.0
    b.inputs["Roughness"].default_value = rough
    if grain:
        tc, nz, bump = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeTexNoise"), nt.nodes.new("ShaderNodeBump")
        nz.inputs["Scale"].default_value = scale
        nz.inputs["Detail"].default_value = 2.0
        bump.inputs["Strength"].default_value = grain
        bump.inputs["Distance"].default_value = 0.004
        nt.links.new(tc.outputs["Object"], nz.inputs["Vector"])
        nt.links.new(nz.outputs[0], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m


def blank(field, lip, edge):
    """The revolved blank facing +Z: (radius, z, material of the band that starts here, reeded)."""
    T = 0.105
    front = [(0.0, T - 0.05, 0, 0), (0.775, T - 0.05, 1, 0), (0.785, T - 0.022, 1, 0), (0.80, T - 0.018, 1, 0), (0.812, T - 0.045, 0, 0),
             (0.865, T - 0.045, 1, 0), (0.88, T - 0.006, 1, 0), (0.892, T, 1, 0), (0.955, T, 1, 0), (0.978, T - 0.008, 1, 0), (0.992, T - 0.024, 2, 0), (1.0, T - 0.034, 2, 1)]
    prof = front + [(r, -z, max(0, m), e) for r, z, m, e in reversed(front[1:])]
    prof.append((0.0, -(T - 0.05), 0, 0))
    N, REEDS = 1536, 128
    bm = bmesh.new()
    rings = []
    for r, z, _, e in prof:
        if r == 0:
            rings.append([bm.verts.new((0, 0, z))])
            continue
        ring = []
        for i in range(N):
            a = 2 * math.pi * i / N
            rr = r
            if e:
                w = math.cos(a * REEDS)
                rr = r - 0.016 * (0.5 - 0.5 * max(-1.0, min(1.0, w * 2.2)))
            ring.append(bm.verts.new((rr * math.cos(a), rr * math.sin(a), z)))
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
    for m in (field, lip, edge):
        me.materials.append(m)
    ob = bpy.data.objects.new("blank", me)
    bpy.context.scene.collection.objects.link(ob)
    mi.finish_mesh(ob, sharp_deg=28)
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
    fieldc, lipc, edgec = COINS[name]
    field, lip, edge = metal("field", fieldc, 0.36, 0.55), metal("lip", lipc, 0.17, 0.05), metal("edge", edgec, 0.2)
    glyph_m = metal("glyph", lipc, 0.22, 0.12)
    parts = [blank(field, lip, edge)]
    top = 0.105 - 0.05
    if name == "gold":
        g = mi._fit_glyph(mi.text_obj("au", "Au", mi.FONT_BLACK if os.path.exists(mi.FONT_BLACK) else mi._font(), 1.0, 0.075, 0.016, glyph_m), 0.98)
    else:
        g = mi._fit_glyph(mi.coin_symbol(name, glyph_m, bold=True), 1.0 if name != "sol" else 0.94)
        g.data.transform(Matrix.Diagonal((1, 1, 1.5, 1)))
    lo = min(v.co.z for v in g.data.vertices)
    g.data.transform(Matrix.Translation((0, 0, top - lo - 0.006)))
    parts.append(g)
    # a ring of struck beads in the groove inside the lip
    bead = bmesh.new()
    n = 96
    for i in range(n):
        a = 2 * math.pi * i / n
        bmesh.ops.create_uvsphere(bead, u_segments=10, v_segments=6, radius=0.0125, matrix=Matrix.Translation((0.838 * math.cos(a), 0.838 * math.sin(a), 0.105 - 0.043)))
    me = bpy.data.meshes.new("beads")
    bead.to_mesh(me)
    bead.free()
    me.materials.append(lip)
    for p in me.polygons:
        p.use_smooth = True
    bo = bpy.data.objects.new("beads", me)
    bpy.context.scene.collection.objects.link(bo)
    parts.append(bo)
    root = bpy.data.objects.new("root", None)
    bpy.context.scene.collection.objects.link(root)
    for p in parts:
        p.data.transform(Matrix.Rotation(math.radians(90), 4, "X"))  # face -Y, up is +Z
        p.parent = root
    root.rotation_euler = (math.radians(-5), 0, math.radians(-27))  # leans back a little, its reeded edge to the right
    # light: a big warm softbox up left, a tall cool strip on the right for the edge, a low bounce, a dim room to reflect
    area((-3.4, -4.2, 3.6), (0, 0, 0.1), 3.0, 400, (1.0, 0.95, 0.88))
    area((3.6, -1.6, 1.4), (0.4, 0, 0), 0.8, 330, (0.86, 0.93, 1.0), 4.0)
    area((0.6, -5.0, -2.8), (0, 0, -0.2), 2.6, 90, (1.0, 0.9, 0.8), 1.0)
    area((0.4, -1.2, 4.6), (0, 0, 0.6), 1.6, 160, (1, 1, 1), 0.5)
    # what the polished mark and the lip mirror: a card where the face looks back at the camera, off centre so its light falls away across the face
    area((-4.0, -2.3, 1.7), (0, 0, 0.15), 2.0, 80, (1.0, 0.97, 0.92), 2.0)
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
    nt.nodes["Background"].inputs[1].default_value = 0.8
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
