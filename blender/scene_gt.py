"""Ground truth for the three.js hero diorama: the same plinth and towers as hedgefund/static/scene.js
at rest, built and lit with the icon rig of blender/make_icons.py (camera angle, key/flat/contact lights,
clay and teal materials, the R10 Freestyle outline pass in the light theme), so the web scene can be
tuned until it reads as the same artist as the icons.

Input is a state file written by cook/lab/capture.mjs (camera bounds, canvas size, tower heights, leader).
three.js is Y-up, Blender Z-up: three (x, y, z) -> Blender (x, -z, y), so the three.js +Z face (the lit
left face on screen) is the icons' -Y card face and the +X face is the shaded right face in both.

Run (Blender 5.3):
  blender -b --factory-startup -P blender/scene_gt.py -- --state cook/lab/state-dark.json --out cook/lab/gt-dark-raw.png
Options: --samples N (default 96), --device CPU|ONEAPI|CUDA|OPTIX|HIP, --mask (also write <out>-id.png, a flat
region-id render used by cook/lab/matdelta.mjs)
Compose on the page plate afterwards: python blender/scene_gt.py --compose raw.png bg.png out.png --theme dark
"""

import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))

# scene.js geometry (keep in step with hedgefund/static/scene.js)
TW, TR, CAP_H, CAP_BV, SLAB_T, SLAB_BV = 0.9, 0.12, 0.2, 0.06, 0.26, 0.07
YAW, ELEV = 48.0, 35.264

# region ids for the mask render (matdelta.mjs reads the red channel / 20)
# (9 = scene but in no region: bevels and rounded corners)
REGION_IDS = {"slab_top": 1, "slab_edge": 2, "tower_lit": 3, "tower_shade": 4, "tower_top": 5,
              "cap_top": 6, "cap_lit": 7, "cap_shade": 8}


def compose(raw, bg, out, theme):
    """The icon pipeline's shadow clean-up (encode_webp.clean, same gain), then over the page plate."""
    sys.path.insert(0, HERE)
    from PIL import Image
    import encode_webp
    gain = 0.24 if theme == "light" else 0.5
    im = encode_webp.clean(Image.open(raw).convert("RGBA"), gain)
    plate = Image.open(bg).convert("RGBA")
    if plate.size != im.size:
        plate = plate.resize(im.size)
    plate.alpha_composite(im)
    plate.convert("RGB").save(out)


def b(v):
    """three.js (x, y, z) -> Blender (x, -z, y)."""
    return (v[0], -v[2], v[1])


def main(argv):
    import argparse
    p = argparse.ArgumentParser()
    p.add_argument("--state", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--samples", type=int, default=96)
    p.add_argument("--device", default="CPU")
    p.add_argument("--mask", action="store_true")
    p.add_argument("--mask-only", action="store_true", help="skip the Cycles render, write only the id mask")
    a = p.parse_args(argv)

    import bpy
    from mathutils import Vector
    sys.path.insert(0, HERE)
    import make_icons as mi

    st = json.load(open(a.state))
    theme = st["theme"]
    mi.apply_theme(theme)
    mi.clear_scene()
    mi._MATS.clear()
    cam, recv = mi.setup_scene(256, 1, a.samples, a.device)
    sc = bpy.context.scene
    sc.render.resolution_x, sc.render.resolution_y = st["w"], st["h"]

    # ---- the diorama
    R = st["layout"]["R"]
    clay = mi.mat("clay")
    # dark: the plinth one step down the R09 ramp (engraved-panel slate) so the towers stay the subject;
    # light: R10's white base slab, the same clay as everything else
    pm = mi.mat("clay_dark") if theme == "dark" else clay
    plinth = mi.slab("Plinth", mi.circle_pts(R, 160), SLAB_T, SLAB_BV, pm, bevel_res=3)
    plinth.location = (0, 0, SLAB_T / 2)
    parts = {"plinth": plinth}
    for tid in ("fund", "hold"):
        t = st["towers"][tid]
        x, y = b((t["x"], 0, t["z"]))[:2]
        top = t["top"]
        # dark: the body runs into the plinth and up into the cap, so its own square edges never show (the
        # rim shader would light them as convex edges: a white seam at the foot and under the cap). Light:
        # it stands on the plinth so Freestyle draws its foot and the cap seam, as R10 outlines every part.
        sink = 0.06 if theme == "dark" else 0.0
        body_h = max(0.05, top - SLAB_T - CAP_H + 2 * sink)
        body = mi.slab("Body_" + tid, mi.rrect_pts(TW - 0.004, TW - 0.004, TR, 12), body_h, 0.0, clay)
        body.location = (x, y, SLAB_T - sink + body_h / 2)
        capm = mi.teal() if st["leader"] == tid else clay
        cap = mi.slab("Cap_" + tid, mi.rrect_pts(TW, TW, TR, 12), CAP_H, CAP_BV, capm, bevel_res=3)
        cap.location = (x, y, top - CAP_H / 2)
        parts["body_" + tid], parts["cap_" + tid] = body, cap

    if theme == "light":  # the plinth hovers over the shadow catcher: R10's soft drop shadow
        bpy.data.objects["Ground"].location.z = -mi.LIGHT_LIFT
        nl = bpy.data.collections["NoLines"]
        for ob in sc.objects:
            if ob.get("nolines") and ob.name not in nl.objects:
                nl.objects.link(ob)
    mi.link_receivers(recv)

    # ---- the camera: same direction as the icons, bounds from the three.js camera
    c = st["cam"]
    y_, e_ = math.radians(YAW), math.radians(ELEV)
    d = Vector((math.sin(y_) * math.cos(e_), math.sin(e_), math.cos(y_) * math.cos(e_)))
    right = Vector((math.cos(y_), 0, -math.sin(y_)))
    up = Vector((-math.sin(e_) * math.sin(y_), math.cos(e_), -math.sin(e_) * math.cos(y_)))
    cx, cy = (c["left"] + c["right"]) / 2, (c["top"] + c["bottom"]) / 2
    pos = d * 30 + right * cx + up * cy
    cam.location = b(pos)
    cam.rotation_euler = mi.ISO_ROT
    cam.data.ortho_scale = max(c["right"] - c["left"], c["top"] - c["bottom"])
    cam.data.sensor_fit = "AUTO"
    cam.data.clip_end = 200

    if not a.mask_only:
        sc.render.filepath = os.path.abspath(a.out)
        bpy.ops.render.render(write_still=True)
        print("GT written", a.out)

    if a.mask or a.mask_only:
        # flat region ids: each face classified by its normal, no AA, no lines, no shadows
        sc.render.engine = "BLENDER_WORKBENCH"
        sc.render.use_freestyle = False
        sc.display.render_aa = "OFF"
        sh = sc.display.shading
        sh.light = "FLAT"
        sh.color_type = "MATERIAL"
        sh.show_shadows = False
        sh.show_cavity = False
        sh.show_object_outline = False
        sc.view_settings.view_transform = "Standard"
        bpy.data.objects["Ground"].hide_render = True
        ids = {}
        for name, rid in REGION_IDS.items():
            m = bpy.data.materials.new("ID_" + name)
            v = rid * 20 / 255.0
            m.diffuse_color = (mi.srgb_to_linear(v), 0, 0, 1)
            ids[name] = m
        # faces in no region (bevels, rounded corners) still count as scene, so they stay out of the ground bands
        off = bpy.data.materials.new("ID_none")
        off.diffuse_color = (mi.srgb_to_linear(9 * 20 / 255.0), 0, 0, 1)

        def assign(ob, pick):
            me = ob.data
            me.materials.clear()
            order = list(ids) + ["none"]
            for k in order:
                me.materials.append(ids.get(k, off))
            for poly in me.polygons:
                k = pick(poly.normal)
                poly.material_index = order.index(k) if k else len(order) - 1

        def plinth_pick(n):
            if n.z > 0.98:
                return "slab_top"
            if abs(n.z) < 0.15:
                return "slab_edge"
            return None

        def tower_pick(prefix, top_name):
            def f(n):
                if n.z > 0.98:
                    return top_name
                if n.y < -0.98:
                    return prefix + "_lit"
                if n.x > 0.98:
                    return prefix + "_shade"
                return None
            return f

        assign(parts["plinth"], plinth_pick)
        for tid in ("fund", "hold"):
            assign(parts["body_" + tid], tower_pick("tower", None))
            lead = st["leader"] == tid
            assign(parts["cap_" + tid], tower_pick("cap" if lead else "tower", "cap_top" if lead else "tower_top"))
        root, ext = os.path.splitext(a.out)
        sc.render.filepath = os.path.abspath(root + "-id" + ext)
        bpy.ops.render.render(write_still=True)
        print("ID written", sc.render.filepath)


if __name__ == "__main__":
    if "--compose" in sys.argv:
        i = sys.argv.index("--compose")
        theme = sys.argv[sys.argv.index("--theme") + 1] if "--theme" in sys.argv else "dark"
        compose(sys.argv[i + 1], sys.argv[i + 2], sys.argv[i + 3], theme)
    else:
        main(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
