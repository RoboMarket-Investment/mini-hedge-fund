"""Mini Hedge Fund icon set: modelled, lit and animated in Blender, headless.

Style target: cook/refs/R09-icon-zoom.png. Measured on the reference and matched here:
  * one locked orthographic camera, 48 deg yaw, 35.26 deg elevation (R09's card edge drops at 32 deg);
  * every object turns its main face to -Y (the R09 card plane: face to the viewer's left, long axis
    dropping down-right, thickness slab showing on the right);
  * near-flat "toon" clay: a flat ambient term plus one key from the front-left, so large faces are one
    value (R09 face 142,162,165; top and right thickness 105-124) with little occlusion gradient;
  * thin crisp bevels plus a bright rim line on the light-facing convex edges (R09 rim 186,200,203),
    driven by an inside-AO edge mask in the shader, so silhouettes stay dark;
  * one neutral (slate) and one matte accent (teal #219b97) with white glyphs, no gloss, no emission glow;
  * a faint contact shadow only (the key light does not reach the ground: light linking).

Run (Blender 5.3):
  blender -b --factory-startup -P blender/make_icons.py -- --only trend --frames 48 --size 256
Options:
  --only a,b,c      icons to build (default: all)
  --frames N        loop length in frames (default 48, 24 fps)
  --size PX         square render size (default 256)
  --still-only      render just the still frame (reduced-motion PNG, or look-dev with --lookdev)
  --lookdev         write stills to blender/build/ instead of the shipped icon folder
  --device          CPU (default) or a Cycles GPU backend: ONEAPI, CUDA, OPTIX, HIP, METAL
  --samples N       Cycles samples (default 64)
  --out DIR         output dir for .webp/.png (default hedgefund/static/assets/icons)
  --no-encode       keep the PNG sequence, skip the WebP encode
  --theme light     R10 language (white clay, grey Freestyle outlines, deep teal, white base slab):
                    writes <name>-light.webp/.png
"""

import argparse
import math
import os
import shutil
import subprocess
import sys
import time

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
TAU = math.tau

# --------------------------------------------------------------------------- args


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--only", default="")
    p.add_argument("--frames", type=int, default=48)
    p.add_argument("--size", type=int, default=256)
    p.add_argument("--samples", type=int, default=64)
    p.add_argument("--engine", default="cycles", choices=["cycles"])
    p.add_argument("--device", default="CPU")
    p.add_argument("--quality", type=int, default=80)
    p.add_argument("--threads", type=int, default=0, help="CPU render threads (0 = all)")
    p.add_argument("--first", type=int, default=0, help="debug: render only the first N frames")
    p.add_argument("--still-only", action="store_true", help="render only the still frame (-> out/<name>.png)")
    p.add_argument("--lookdev", action="store_true", help="write the still to the work dir instead of out")
    p.add_argument("--no-encode", action="store_true")
    p.add_argument("--resume", action="store_true", help="keep frames already rendered in the work dir")
    p.add_argument("--theme", default="dark", choices=["dark", "light"],
                   help="light: R10 language (white clay, grey Freestyle outlines, deep teal, white base slab); "
                        "files get a -light suffix")
    p.add_argument("--out", default=os.path.join(ROOT, "hedgefund", "static", "assets", "icons"))
    p.add_argument("--work", default=os.path.join(HERE, "build"))
    return p.parse_args(argv)


# --------------------------------------------------------------------------- palette
# sRGB hex, sampled from R09. The light rig below is normalised so a -Y face (the card plane)
# renders at exactly its albedo, so these are also the on-screen values of the main faces.

PAL = {
    "clay": "#8ea2a5",        # R09 card face 142,162,165
    "clay_light": "#aec3c6",  # R09 avatar 174,195,198
    "clay_dark": "#71858a",   # R09 engraved panel and lines 113,133,138
    "strap": "#a9afb1",       # R09 lanyard 169,175,177
    "teal": "#219b97",        # the one accent, R09 disc 33-38,155-157,151-153 (matte)
    "white": "#f4f7f7",       # glyph on the accent (R09 check 255)
    "ochre": "#a38a5a",       # gold's stamp only: muted, same luminance as the teal
    "btc": "#c98431",         # BTC face field: a matte amber (r19, one colour per market)
    "eth": "#5a7bb0",         # ETH face field: a matte slate blue (r19)
    "glass": "#c4d2d4",       # warmup's frosted bulbs (faint slate tint)
}


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_lin(h):
    h = h.lstrip("#")
    return tuple(srgb_to_linear(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4)) + (1.0,)


# --------------------------------------------------------------------------- rig

CAM_YAW = 48.0     # degrees: R09's CR80 card shows 258 px of face width per 200 px of edge height
CAM_ELEV = 35.264  # true isometric elevation; with the 48 deg yaw the card's long edge drops at 32-33 deg
                   # (measured on R09: 32 deg) and its +X thickness slab shows on the right
ISO_ROT = Euler((math.radians(90.0 - CAM_ELEV), 0.0, math.radians(CAM_YAW)), "XYZ")
# Direction TOWARD the key light: front-left and a little above, so the -Y card face is the lit face,
# the top a step darker and the +X thickness darker still (R09: 142 / ~120 / ~112).
KEY_DIR = Vector((-0.30, -0.85, 0.43)).normalized()
# Radiance of a diffuse face = albedo * (FLAT + WORLD * visibility + SUN/pi * cos). Solved so the -Y
# face gives exactly 1.0 x albedo, the +X face 0.615 x (R09 ratio 0.80 in sRGB) and the top ~0.81 x.
FLAT = 0.45          # flat ambient carried by emission: no occlusion gradient (toon-like large faces)
WORLD = 0.165        # small real sky term: a little contact occlusion and the ground shadow
SUN = 1.42           # key irradiance (W/m2); SUN/pi * cos(-Y face) = 0.385
SUN_ANGLE = 8.0
CONTACT = 0.45       # overhead light on the ground only (contact shadow strength; r11: crisper under each icon)
CONTACT_ANGLE = 35.0
RIM_DIST = 0.026     # rim line width in world units (objects are ~2 units across)
RIM_EMIT = 1.15      # (r11: brighter, the R09 badge's pale edge) extra emission on the rim so it reads on faces turned from the key, as in R09

# ---- light theme (R10: cook/refs/R10*.png). White clay, thin grey outlines on every edge (Freestyle),
# deep teal solids for the focal part, each object on a thin white bevelled slab, soft grey contact shadow.
# Light comes mostly from above, so tops are the brightest face (R10: top ~#f7f8f8, front ~#eceeee,
# right ~#dfe3e3) and the outlines, not shading, carry the form.
THEME = "dark"
PAL_LIGHT = {
    "clay": "#f4f6f6",        # white clay (brief)
    "clay_light": "#dfe6e7",  # paper avatar parts: one step off the white card
    "clay_dark": "#d9e0e1",   # engraved recesses: a light grey tone, the outline carries the edge
    "strap": "#e6eaeb",
    "teal": "#1f5a5e",        # R10 deep teal solids
    "white": "#ffffff",
    "ochre": "#b48d45",       # gold's stamp
    "btc": "#b8732a",         # BTC field, R10 depth (r19)
    "eth": "#3f6296",         # ETH field, R10 depth (r19)
    "glass": "#e9f0f0",
}
KEY_DIR_LIGHT = Vector((-0.25, -0.50, 0.83)).normalized()
# small sky term (WORLD): the white faces are carried by the flat term, so the sky's noisy occlusion
# stays out of them; the drop shadow comes from the ground-only contact light
FLAT_LIGHT, WORLD_LIGHT, SUN_LIGHT, SUN_ANGLE_LIGHT = 0.86, 0.06, 0.36, 10.0
LINE_COLOR = "#7f9395"       # R10 outline grey, a step darker (r11: the light icons held their shape too faintly)
LINE_PX = 1.7                # outline width in pixels at the 256 px render (shown at 80-128 px: about 0.6-0.8 px)
LINE_CREASE = 162.0          # Freestyle crease angle: catches bevel steps (22 deg), not smooth curvature (<4 deg)
SLAB_H = 0.12                # light theme base slab thickness
LIGHT_CONTACT, LIGHT_CONTACT_ANGLE = 0.5, 50.0  # light theme: wider, offset soft shadow
SHADOW_GAIN_LIGHT = 0.32     # encode_webp shadow strength on light tiles
SHADOW_GAIN_DARK = 0.62      # and on dark cards (r11: was 0.5, a crisper contact shadow)
LIGHT_LIFT = 0.14            # slab height above the (invisible) ground: sets the drop shadow's spread


def apply_theme(theme):
    global THEME, PAL, KEY_DIR, FLAT, WORLD, SUN, SUN_ANGLE
    THEME = theme
    if theme == "light":
        PAL = dict(PAL_LIGHT)
        KEY_DIR, FLAT, WORLD, SUN, SUN_ANGLE = KEY_DIR_LIGHT, FLAT_LIGHT, WORLD_LIGHT, SUN_LIGHT, SUN_ANGLE_LIGHT


def light():
    return THEME == "light"


def nolines(*objs):
    """Light theme: no Freestyle outline on these (small white glyphs on teal: a grey outline at 256 px
    smudges them; R10's white marks on teal have none either). Occlusion still counts them."""
    for ob in objs:
        ob["nolines"] = 1


def clear_scene():
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.curves, bpy.data.materials, bpy.data.lights,
                 bpy.data.cameras, bpy.data.node_groups, bpy.data.collections):
        for block in list(coll):
            try:
                coll.remove(block)
            except Exception:
                pass


def setup_scene(size, frames, samples, device="CPU"):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    cy = sc.cycles
    cy.device = "CPU"
    if device != "CPU":
        prefs = bpy.context.preferences.addons["cycles"].preferences
        try:
            prefs.compute_device_type = device  # e.g. ONEAPI, CUDA, OPTIX, HIP, METAL
            prefs.get_devices()
            for d in prefs.devices:
                d.use = d.type == device
            print("[gpu]", [(d.name, d.type, d.use) for d in prefs.devices])
            cy.device = "GPU"
        except Exception as exc:  # fall back to CPU
            print("[gpu] unavailable:", exc)
    cy.samples = samples
    cy.use_adaptive_sampling = True
    cy.adaptive_threshold = 0.015
    cy.use_denoising = True
    try:
        cy.denoiser = "OPENIMAGEDENOISE"
    except Exception:
        pass
    cy.max_bounces = 4
    cy.diffuse_bounces = 1
    cy.glossy_bounces = 1
    cy.transmission_bounces = 2
    cy.transparent_max_bounces = 8
    cy.use_auto_tile = False
    cy.pixel_filter_type = "BLACKMAN_HARRIS"
    cy.filter_width = 1.3
    sc.render.resolution_x = size
    sc.render.resolution_y = size
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = True
    sc.render.fps = 24
    sc.frame_start = 1
    sc.frame_end = frames
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    sc.render.image_settings.color_depth = "8"
    sc.render.use_persistent_data = True
    # Standard view transform: the palette above lands on screen as authored.
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    sc.view_settings.exposure = 0.0
    sc.view_settings.gamma = 1.0

    world = bpy.data.worlds.new("World") if not bpy.data.worlds else bpy.data.worlds[0]
    sc.world = world
    try:
        world.use_nodes = True
    except Exception:
        pass
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (1, 1, 1, 1)
    bg.inputs["Strength"].default_value = WORLD

    cam_data = bpy.data.cameras.new("IsoCam")
    cam_data.type = "ORTHO"
    cam_data.clip_start = 0.01
    cam_data.clip_end = 100
    cam = bpy.data.objects.new("IsoCam", cam_data)
    sc.collection.objects.link(cam)
    cam.rotation_euler = ISO_ROT
    sc.camera = cam

    sun_data = bpy.data.lights.new("Key", "SUN")
    sun_data.energy = SUN
    sun_data.angle = math.radians(SUN_ANGLE)
    sun = bpy.data.objects.new("Key", sun_data)
    sc.collection.objects.link(sun)
    sun.rotation_euler = KEY_DIR.to_track_quat("Z", "Y").to_euler()
    # Light linking: only the icon receives the key, so the ground shows sky contact occlusion only,
    # no offset key-light shadow blob (R09 has a faint contact darkening, nothing more).
    recv = bpy.data.collections.new("KeyReceivers")
    sun.light_linking.receiver_collection = recv

    # Contact shadow: a soft overhead light that reaches only the ground, so every icon gets the same
    # faint shadow straight below it (no key-light offset, no halo wider than the object).
    top_data = bpy.data.lights.new("Contact", "SUN")
    top_data.energy = CONTACT
    top_data.angle = math.radians(CONTACT_ANGLE)
    top = bpy.data.objects.new("Contact", top_data)
    sc.collection.objects.link(top)
    ground = shadow_catcher()
    only_ground = bpy.data.collections.new("ContactReceivers")
    only_ground.objects.link(ground)
    top.light_linking.receiver_collection = only_ground
    if light():
        no_lines = bpy.data.collections.new("NoLines")
        no_lines.objects.link(ground)
        setup_lines(no_lines)
        # R10's shadow: soft and falling toward the viewer, below and right of the slab
        top.rotation_euler = Vector((-0.42, 0.42, 0.80)).normalized().to_track_quat("Z", "Y").to_euler()
        top_data.angle = math.radians(LIGHT_CONTACT_ANGLE)
        top_data.energy = LIGHT_CONTACT
    return cam, recv


def setup_lines(no_lines):
    """R10 outlines: Freestyle on every visible silhouette, border, crease (bevel steps included) and
    material boundary, one thin grey stroke; the shadow catcher is excluded."""
    sc = bpy.context.scene
    sc.render.use_freestyle = os.environ.get("ICON_NO_LINES") != "1"
    sc.render.line_thickness_mode = "ABSOLUTE"
    sc.render.line_thickness = 1.0
    fs = sc.view_layers[0].freestyle_settings
    fs.mode = "EDITOR"
    fs.crease_angle = math.radians(LINE_CREASE)
    fs.use_culling = False
    fs.use_smoothness = False
    ls = fs.linesets[0] if len(fs.linesets) else fs.linesets.new("Lines")
    ls.show_render = True
    ls.select_by_visibility = True
    ls.visibility = "VISIBLE"
    ls.select_by_edge_types = True
    ls.select_by_face_marks = False
    for attr in ("select_silhouette", "select_border", "select_crease", "select_external_contour",
                 "select_material_boundary"):
        setattr(ls, attr, True)
    for attr in ("select_contour", "select_suggestive_contour", "select_ridge_valley", "select_edge_mark"):
        if hasattr(ls, attr):
            setattr(ls, attr, False)
    ls.select_by_collection = True
    ls.collection = no_lines
    ls.collection_negation = "EXCLUSIVE"
    st = ls.linestyle
    st.color = tuple(hex_lin(LINE_COLOR)[:3])
    st.alpha = 1.0
    st.thickness = LINE_PX
    st.thickness_position = "CENTER"
    st.use_chaining = True
    st.chaining = "PLAIN"
    st.use_same_object = True
    st.caps = "ROUND"


def link_receivers(recv):
    for ob in bpy.context.scene.objects:
        if ob.type in ("MESH", "CURVE", "FONT") and ob.name != "Ground" and ob.name not in recv.objects:
            recv.objects.link(ob)


def cam_basis():
    m = ISO_ROT.to_matrix()
    return m @ Vector((1, 0, 0)), m @ Vector((0, 1, 0)), m @ Vector((0, 0, -1))


def project_bounds(objs):
    right, up, _ = cam_basis()
    xs, ys = [], []
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    for ob in objs:
        ev = ob.evaluated_get(dg)
        me = ev.to_mesh()
        mw = ev.matrix_world
        for v in me.vertices:
            p = mw @ v.co
            xs.append(p.dot(right))
            ys.append(p.dot(up))
        ev.to_mesh_clear()
    return min(xs), max(xs), min(ys), max(ys)


COVERAGE = 0.22  # share of the frame the still's silhouette covers: same optical mass for every icon
MAX_FILL = 0.86  # nothing in the loop may use more than this share of the frame (no clipping)


def silhouette_coverage(work):
    """Quick 96 px, 4-sample render of the current pose; share of pixels the object covers
    (shadow-catcher pixels are pure black and are not counted)."""
    sc = bpy.context.scene
    keep = (sc.render.resolution_x, sc.render.resolution_y, sc.cycles.samples, sc.cycles.use_denoising,
            sc.render.filepath)
    sc.render.resolution_x = sc.render.resolution_y = 96
    sc.cycles.samples = 4
    sc.cycles.use_denoising = False
    os.makedirs(work, exist_ok=True)
    path = os.path.join(work, "_coverage_%d.png" % os.getpid())  # parallel renders share the work dir
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    px = img.pixels[:]
    n = len(px) // 4
    hit = 0
    for i in range(n):
        r, g, b, a = px[4 * i:4 * i + 4]
        if a > 0.5 and max(r, g, b) > 0.02:
            hit += 1
    bpy.data.images.remove(img)
    try:
        os.remove(path)
    except OSError:
        pass
    (sc.render.resolution_x, sc.render.resolution_y, sc.cycles.samples, sc.cycles.use_denoising,
     sc.render.filepath) = keep
    return hit / n


def fit_camera(cam, objs, animate, still, work, samples=12, extra_down=0.05):
    """Same optical mass for every icon: frame the whole loop, measure the still's silhouette
    coverage, then zoom so it covers COVERAGE of the frame, but never let any frame of the loop
    use more than MAX_FILL of the width or height."""
    right, up, fwd = cam_basis()
    animate(still)
    ux0, ux1, uy0, uy1 = project_bounds(objs)
    for i in range(samples):
        animate(i / samples)
        a, b, c, d = project_bounds(objs)
        ux0, ux1, uy0, uy1 = min(ux0, a), max(ux1, b), min(uy0, c), max(uy1, d)
    uy0 -= extra_down
    span_min = max((ux1 - ux0) / MAX_FILL, (uy1 - uy0) / MAX_FILL)
    cx, cy = (ux0 + ux1) / 2, (uy0 + uy1) / 2
    cam.location = right * cx + up * cy - fwd * 30.0
    cam.data.ortho_scale = span_min
    animate(still)
    cov = silhouette_coverage(work)
    span = max(span_min, span_min * math.sqrt(cov / COVERAGE))
    cam.data.ortho_scale = span
    print("[fit] coverage %.3f at span %.3f -> span %.3f (%.3f)" % (cov, span_min, span,
                                                                    cov * (span_min / span) ** 2))


# --------------------------------------------------------------------------- materials

_MATS = {}


def _sock(node, name, kind=None, out=False):
    for s in (node.outputs if out else node.inputs):
        if s.name == name and (kind is None or s.type == kind):
            return s
    raise KeyError(name)


def mat(key, color=None, rough=0.85, spec=0.12, rim=1.0, alpha=1.0, flat=None, tag=""):
    """Matte clay with a flat ambient (emission) term and a rim line on convex, light-facing edges.

    rim mask = (1 - inside-AO over RIM_DIST): 1 near convex edges, 0 on faces and in concave corners;
    times a key-facing factor, so the rim sits on the lit side of an edge and silhouettes stay dark.
    Light theme: no rim (R10 draws its edges with grey outlines instead) and the light rig's flat term."""
    if light() and key != "ground":
        rim = 0.0
        flat = FLAT if (flat is None or flat < FLAT) else flat
    flat = FLAT if flat is None else flat
    name = "M_%s_%s_%s_%s_%s_%s_%s" % (THEME, key, color, rim, alpha, flat, tag)
    if name in _MATS:
        return _MATS[name]
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    base = hex_lin(color or PAL[key])
    rimc = tuple(base[i] + (1.0 - base[i]) * 0.5 for i in range(3)) + (1.0,)
    bsdf.inputs["Roughness"].default_value = rough
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = spec
    if "Sheen Weight" in bsdf.inputs:
        bsdf.inputs["Sheen Weight"].default_value = 0.0
    L = nt.links
    if rim > 0:
        ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
        ao.inside = True
        ao.only_local = True
        ao.samples = 6
        ao.inputs["Distance"].default_value = RIM_DIST
        edge = nt.nodes.new("ShaderNodeMapRange")
        edge.clamp = True
        edge.inputs["From Min"].default_value = 0.66
        edge.inputs["From Max"].default_value = 0.96
        edge.inputs["To Min"].default_value = 1.0
        edge.inputs["To Max"].default_value = 0.0
        L.new(_sock(ao, "AO", out=True), edge.inputs["Value"])
        geo = nt.nodes.new("ShaderNodeNewGeometry")
        dot = nt.nodes.new("ShaderNodeVectorMath")
        dot.operation = "DOT_PRODUCT"
        dot.inputs[1].default_value = KEY_DIR
        L.new(geo.outputs["Normal"], dot.inputs[0])
        face = nt.nodes.new("ShaderNodeMapRange")
        face.clamp = True
        face.inputs["From Min"].default_value = 0.05
        face.inputs["From Max"].default_value = 0.45
        L.new(_sock(dot, "Value", out=True), face.inputs["Value"])
        mul = nt.nodes.new("ShaderNodeMath")
        mul.operation = "MULTIPLY"
        L.new(edge.outputs["Result"], mul.inputs[0])
        L.new(face.outputs["Result"], mul.inputs[1])
        k = nt.nodes.new("ShaderNodeMath")
        k.operation = "MULTIPLY"
        k.use_clamp = True
        k.inputs[1].default_value = rim
        L.new(mul.outputs[0], k.inputs[0])
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        _sock(mix, "A", "RGBA").default_value = base
        _sock(mix, "B", "RGBA").default_value = rimc
        L.new(k.outputs[0], _sock(mix, "Factor", "VALUE"))
        col = _sock(mix, "Result", "RGBA", out=True)
        L.new(col, bsdf.inputs["Base Color"])
        L.new(col, bsdf.inputs["Emission Color"])
        es = nt.nodes.new("ShaderNodeMath")
        es.operation = "MULTIPLY_ADD"
        L.new(k.outputs[0], es.inputs[0])
        es.inputs[1].default_value = RIM_EMIT
        es.inputs[2].default_value = flat
        L.new(es.outputs[0], bsdf.inputs["Emission Strength"])
    else:
        bsdf.inputs["Base Color"].default_value = base
        bsdf.inputs["Emission Color"].default_value = base
        bsdf.inputs["Emission Strength"].default_value = flat
        if light() and key != "ground":
            # the flat term is for the camera only: a white emissive slab would otherwise light the
            # shadow catcher below it, which then catches light (a white haze) instead of the shadow
            lp = nt.nodes.new("ShaderNodeLightPath")
            em = nt.nodes.new("ShaderNodeMath")
            em.operation = "MULTIPLY"
            em.inputs[1].default_value = flat
            L.new(lp.outputs["Is Camera Ray"], em.inputs[0])
            L.new(em.outputs[0], bsdf.inputs["Emission Strength"])
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(m, "surface_render_method"):
            m.surface_render_method = "BLENDED"
    m.diffuse_color = base
    _MATS[name] = m
    return m


def teal():
    return mat("teal", rim=0.55)


def white():
    return mat("white", rim=0.0, flat=0.9 if light() else 0.62)


def add_glint(m, axis=(0.7071, 0.0, 0.7071), width=0.16, strength=0.42, toward=(1, 1, 1)):
    """A matte light sweep (no emission above the material's own white): a band across the object, in
    object space along `axis`, lifts the base colour toward `toward`. Returns the node whose value is the
    band position; animate() moves it (park it far away, e.g. 9, to switch the glint off)."""
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    L = nt.links
    base_in = bsdf.inputs["Base Color"]
    src = base_in.links[0].from_socket if base_in.is_linked else None
    col = tuple(base_in.default_value)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    d = nt.nodes.new("ShaderNodeVectorMath")
    d.operation = "DOT_PRODUCT"
    d.inputs[1].default_value = axis
    L.new(tc.outputs["Object"], d.inputs[0])
    pos = nt.nodes.new("ShaderNodeValue")
    pos.outputs[0].default_value = 9.0
    sub = nt.nodes.new("ShaderNodeMath")
    sub.operation = "SUBTRACT"
    L.new(_sock(d, "Value", out=True), sub.inputs[0])
    L.new(pos.outputs[0], sub.inputs[1])
    ab = nt.nodes.new("ShaderNodeMath")
    ab.operation = "ABSOLUTE"
    L.new(sub.outputs[0], ab.inputs[0])
    band = nt.nodes.new("ShaderNodeMapRange")
    band.clamp = True
    band.interpolation_type = "SMOOTHSTEP"
    band.inputs["From Min"].default_value = 0.0
    band.inputs["From Max"].default_value = width
    band.inputs["To Min"].default_value = strength
    band.inputs["To Max"].default_value = 0.0
    L.new(ab.outputs[0], band.inputs["Value"])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    if src is not None:
        L.new(src, _sock(mix, "A", "RGBA"))
    else:
        _sock(mix, "A", "RGBA").default_value = col
    lin = hex_lin("#ffffff") if toward == (1, 1, 1) else tuple(toward) + (1.0,)
    _sock(mix, "B", "RGBA").default_value = lin
    L.new(band.outputs["Result"], _sock(mix, "Factor", "VALUE"))
    out = _sock(mix, "Result", "RGBA", out=True)
    L.new(out, bsdf.inputs["Base Color"])
    L.new(out, bsdf.inputs["Emission Color"])
    return pos.outputs[0]


def sheen():
    """Glint colour on the slate/white clay: white on the dark set; on the light set's white clay a white
    band is invisible, so the sweep there is a cool pale-teal sheen (a reflection, not a glow)."""
    return hex_lin("#c3dcdb")[:3] if light() else (1, 1, 1)


def shadow_catcher():
    """Ground plane at z=0 that renders only the shadow (alpha)."""
    me = bpy.data.meshes.new("Ground")
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=6.0)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("Ground", me)
    bpy.context.scene.collection.objects.link(ob)
    ob.is_shadow_catcher = True
    ob.visible_glossy = False
    me.materials.append(mat("ground", color="#808080", rim=0.0, flat=0.0, spec=0.0, rough=1.0))
    return ob


# --------------------------------------------------------------------------- geometry helpers


def link(ob, parent=None):
    bpy.context.scene.collection.objects.link(ob)
    if parent is not None:
        ob.parent = parent
    return ob


def empty(name, loc=(0, 0, 0), parent=None):
    e = bpy.data.objects.new(name, None)
    e.location = loc
    return link(e, parent)


def finish_mesh(ob, sharp_deg=32.0, smooth=True):
    me = ob.data
    for p in me.polygons:
        p.use_smooth = smooth
    if smooth and hasattr(me, "set_sharp_from_angle"):
        me.set_sharp_from_angle(angle=math.radians(sharp_deg))
    return ob


def bake(ob):
    """Apply all modifiers (booleans, bevels) into the mesh."""
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
    ob.modifiers.clear()
    old = ob.data
    ob.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return finish_mesh(ob)


def curve_mesh(cu):
    tmp = bpy.data.objects.new("tmp_curve", cu)
    bpy.context.scene.collection.objects.link(tmp)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg), depsgraph=dg)
    bpy.data.objects.remove(tmp, do_unlink=True)
    bpy.data.curves.remove(cu)
    return me


def curve_to_obj(name, cu, material, parent=None):
    me = curve_mesh(cu)
    me.materials.clear()
    me.materials.append(material)
    ob = bpy.data.objects.new(name, me)
    link(ob, parent)
    return finish_mesh(ob)


def rrect_pts(w, h, r, seg=10):
    r = min(r, w / 2 - 1e-4, h / 2 - 1e-4)
    pts = []
    corners = [(w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90),
               (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)]
    for cx, cy, a0 in corners:
        for i in range(seg + 1):
            a = math.radians(a0 + 90 * i / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def circle_pts(r, n=64):
    return [(r * math.cos(TAU * i / n), r * math.sin(TAU * i / n)) for i in range(n)]


def slab_curve(name, outlines, thickness, bevel, bevel_res=2):
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "2D"
    cu.fill_mode = "BOTH"
    if light():
        bevel *= 0.45
    bevel = min(bevel, thickness / 2 - 1e-4)
    cu.extrude = max(thickness / 2 - bevel, 0.0)
    cu.bevel_depth = bevel
    cu.bevel_resolution = bevel_res
    cu.offset = -bevel if bevel > 0 else 0.0
    cu.use_fill_caps = True
    if isinstance(outlines[0][0], (int, float)):
        outlines = [outlines]
    for pts in outlines:
        sp = cu.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for i, (x, y) in enumerate(pts):
            sp.points[i].co = (x, y, 0, 1)
        sp.use_cyclic_u = True
    return cu


def slab(name, outlines, thickness, bevel, material, parent=None, bevel_res=2):
    """Extrude closed 2D outlines (inner ones become holes) along Z, centred on z=0, with a thin
    rounded edge bevel. Lies in the XY plane."""
    return curve_to_obj(name, slab_curve(name, outlines, thickness, bevel, bevel_res), material, parent)


def text_obj(name, body, font_path, size, thickness, bevel, material):
    """A glyph from a real font outline, extruded with a thin bevel, centred, facing +Z."""
    cu = bpy.data.curves.new(name, "FONT")
    cu.body = body
    cu.font = bpy.data.fonts.load(font_path, check_existing=True)
    cu.size = size
    cu.align_x = "CENTER"
    cu.align_y = "CENTER"
    bevel = min(bevel, thickness / 2 - 1e-4)
    cu.extrude = max(thickness / 2 - bevel, 0.0)
    cu.bevel_depth = bevel
    cu.bevel_resolution = 2
    cu.offset = -bevel
    cu.resolution_u = 6
    ob = curve_to_obj(name, cu, material)
    # optical centre: centre the mesh bounding box on the origin
    vs = [v.co for v in ob.data.vertices]
    cx = (max(v.x for v in vs) + min(v.x for v in vs)) / 2
    cy = (max(v.y for v in vs) + min(v.y for v in vs)) / 2
    ob.data.transform(Matrix.Translation((-cx, -cy, 0)))
    return ob


def stroke(name, pts3d, radius, material, parent=None, flatten=1.0, caps=True):
    """Round tube along an open polyline (glyph strokes: check marks, bars). caps=False leaves flat
    ends and no joint spheres (no overlapping inner surfaces, which the inside-AO rim would light)."""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = radius
    cu.bevel_resolution = 4
    cu.use_fill_caps = True
    sp = cu.splines.new("POLY")
    sp.points.add(len(pts3d) - 1)
    for i, p in enumerate(pts3d):
        sp.points[i].co = (p[0], p[1], p[2], 1)
    ob = curve_to_obj(name, cu, material, parent)
    if caps:
        ob = join([ob] + [sphere(name + "_cap", radius, material, loc=p, segs=16) for p in pts3d], name)
    if flatten != 1.0:
        ob.data.transform(Matrix.Diagonal((1, 1, flatten, 1)))
    if parent is not None:
        ob.parent = parent
    return ob


def join(objs, name, smooth=True):
    bm = bmesh.new()
    mats = []
    for ob in objs:
        me = ob.data.copy()
        me.transform(ob.matrix_basis)
        remap = []
        for m in me.materials:
            if m not in mats:
                mats.append(m)
            remap.append(mats.index(m))
        for p in me.polygons:
            p.material_index = remap[p.material_index] if remap else 0
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    for ob in objs:
        old = ob.data
        bpy.data.objects.remove(ob, do_unlink=True)
        if old.users == 0:
            bpy.data.meshes.remove(old)
    ob = bpy.data.objects.new(name, me)
    link(ob)
    # per-face smooth flags are kept as they came in (faceted glyphs stay faceted)
    if hasattr(me, "set_sharp_from_angle"):
        me.set_sharp_from_angle(angle=math.radians(32))
    return ob


def bm_obj(name, bm, material, parent=None, loc=(0, 0, 0)):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(material)
    ob = bpy.data.objects.new(name, me)
    ob.location = loc
    link(ob, parent)
    return ob


def add_bevel(ob, width, segments=3, angle=None):
    if light():  # tighter bevels: Freestyle draws every bevel step; kept within ~1 px they read as one line
        width *= 0.45
    md = ob.modifiers.new("Bevel", "BEVEL")
    md.width = width
    md.segments = segments
    md.profile = 0.5
    if angle is None:
        md.limit_method = "NONE"
    else:
        md.limit_method = "ANGLE"
        md.angle_limit = math.radians(angle)
    if hasattr(md, "harden_normals"):
        md.harden_normals = True
    return md


def rbox(name, size, bevel, material, loc=(0, 0, 0), parent=None, segments=3):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    ob = bm_obj(name, bm, material, parent, loc)
    add_bevel(ob, bevel, segments)
    return bake(ob)


def cyl(name, r, depth, material, loc=(0, 0, 0), parent=None, bevel=0.0, segs=72, r2=None,
        bevel_segments=3):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs,
                          radius1=r, radius2=r if r2 is None else r2, depth=depth)
    ob = bm_obj(name, bm, material, parent, loc)
    if bevel > 0:
        add_bevel(ob, bevel, bevel_segments, angle=40)
        bake(ob)
    return finish_mesh(ob)


def sphere(name, r, material, loc=(0, 0, 0), parent=None, segs=32):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=max(8, segs // 2), radius=r)
    ob = bm_obj(name, bm, material, parent, loc)
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


def lathe(name, profile, material, segs=72, parent=None, loc=(0, 0, 0), caps=True, sharp=40):
    """Revolve (r, z) profile around Z."""
    bm = bmesh.new()
    rings = []
    for i in range(segs):
        a = TAU * i / segs
        rings.append([bm.verts.new((r * math.cos(a), r * math.sin(a), z)) for r, z in profile])
    for i in range(segs):
        a, b = rings[i], rings[(i + 1) % segs]
        for j in range(len(profile) - 1):
            bm.faces.new((a[j], b[j], b[j + 1], a[j + 1]))
    if caps and profile[0][0] > 1e-4:
        bm.faces.new([r[0] for r in reversed(rings)])
    if caps and profile[-1][0] > 1e-4:
        bm.faces.new([r[-1] for r in rings])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = bm_obj(name, bm, material, parent, loc)
    return finish_mesh(ob, sharp)


def round_profile(pts, r, n=3):
    """Fillet the corners of an open (radius, z) polyline with a small radius: crisp bevels on lathes."""
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        p0, p1, p2 = Vector(pts[i - 1]), Vector(pts[i]), Vector(pts[i + 1])
        d0, d1 = (p0 - p1), (p2 - p1)
        rr = min(r, d0.length * 0.45, d1.length * 0.45)
        if rr < 1e-5:
            out.append(pts[i])
            continue
        a, b = p1 + d0.normalized() * rr, p1 + d1.normalized() * rr
        for k in range(n + 1):  # quadratic Bezier a -> p1 -> b
            u = k / n
            q = a * (1 - u) ** 2 + p1 * 2 * u * (1 - u) + b * u * u
            out.append((q.x, q.y))
    out.append(pts[-1])
    return out


def engrave(target, cutter):
    """Boolean-subtract cutter from target; the recess takes the cutter's material."""
    md = target.modifiers.new("Engrave", "BOOLEAN")
    md.operation = "DIFFERENCE"
    md.solver = "EXACT"
    md.object = cutter
    if hasattr(md, "material_mode"):
        md.material_mode = "TRANSFER"
    cutter.hide_render = True
    bake(target)
    bpy.data.objects.remove(cutter, do_unlink=True)
    return target


def to_face(ob, normal="-Y"):
    """Objects are drawn in XY facing +Z; rotate so they face -Y (the R09 card plane):
    local +X stays world +X (receding down-right), local +Y becomes world +Z (up)."""
    if normal == "-Y":
        ob.data.transform(Matrix.Rotation(math.radians(90), 4, "X"))
    return ob


def check_glyph(name, size, material, parent=None):
    s = size
    pts = [(-0.42 * s, 0.02 * s, 0), (-0.12 * s, -0.27 * s, 0), (0.42 * s, 0.28 * s, 0)]
    return stroke(name, pts, 0.11 * s, material, parent, flatten=0.4)


def star_pts(r_out, r_in, n=5, rot=90.0):
    pts = []
    for i in range(2 * n):
        a = math.radians(rot) + math.pi * i / n
        r = r_out if i % 2 == 0 else r_in
        pts.append((r * math.cos(a), r * math.sin(a)))
    return pts


def medallion(name, r, depth, glyph="check"):
    """R09 badge: matte teal disc with a white glyph, built facing +Z, glyph on +Z."""
    disc = cyl(name, r, depth, teal(), bevel=depth * 0.22, bevel_segments=3)
    parts = [disc]
    if glyph == "check":
        g = check_glyph(name + "_g", r * 1.05, white())
        g.location.z = depth / 2
        parts.append(g)
    elif glyph in ("bar", "mean"):
        g = stroke(name + "_g", [(-0.42 * r, 0, 0), (0.42 * r, 0, 0)], 0.12 * r, white(), flatten=0.4)
        if glyph == "mean":  # upright line: at rest it lines up with the engraved centre mark
            g.data.transform(Matrix.Rotation(math.radians(90), 4, "Z"))
        g.location.z = depth / 2
        parts.append(g)
    elif glyph == "spoke":
        g = slab(name + "_g", rrect_pts(1.25 * r, 0.2 * r, 0.1 * r), 0.03, 0.008, white())
        g.location.z = depth / 2
        hub = cyl(name + "_hub", 0.2 * r, 0.04, white(), bevel=0.008)
        hub.location.z = depth / 2 + 0.006
        parts += [g, hub]
    return join(parts, name)


def smooth(x):
    x = min(max(x, 0.0), 1.0)
    return x * x * (3 - 2 * x)


def smoother(x):
    x = min(max(x, 0.0), 1.0)
    return x * x * x * (x * (x * 6 - 15) + 10)


def seg(t, a, b):
    return smoother((t - a) / (b - a))


def hull(points):
    pts = sorted(set(points))
    if len(pts) <= 2:
        return pts

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower, upper = [], []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def blob(circles, n=48):
    """Convex hull of circles [(cx, cy, r)]: capsules, teardrops, lanyard loops."""
    pts = []
    for cx, cy, r in circles:
        for i in range(n):
            a = TAU * i / n
            pts.append((round(cx + r * math.cos(a), 5), round(cy + r * math.sin(a), 5)))
    return hull(pts)


# ---- thick polyline arrows (trend / behind): a 2D outline rebuilt per frame, then a slab


def _point_at(pts, s):
    acc = 0.0
    for i in range(len(pts) - 1):
        a, b = Vector(pts[i]), Vector(pts[i + 1])
        seg_len = (b - a).length
        if s <= acc + seg_len or i == len(pts) - 2:
            u = min(max((s - acc) / seg_len, 0.0), 1.0)
            return a.lerp(b, u), (b - a).normalized()
        acc += seg_len
    raise ValueError


def poly_len(pts):
    return sum((Vector(b) - Vector(a)).length for a, b in zip(pts, pts[1:]))


def arrow_outline(pts, s0, s1, w, hl, hw):
    """Outline of the part of polyline pts between arc lengths s0 and s1, drawn as a shaft of
    width w ending in a head (length hl, width hw) whose tip sits at s1. Mitred joins."""
    vis = s1 - s0
    k = min(1.0, vis / hl)
    hl_k, hw_k = hl * k, max(hw * k, 1e-3)
    tip, tdir = _point_at(pts, s1)
    nrm = Vector((-tdir.y, tdir.x))
    base = tip - tdir * hl_k
    head = [tuple(base + nrm * hw_k / 2), tuple(tip), tuple(base - nrm * hw_k / 2)]
    shaft_end = s1 - hl_k
    if shaft_end - s0 < 0.02:
        return head
    sp = [_point_at(pts, s0)[0]]
    acc = 0.0
    for i in range(1, len(pts) - 1):
        acc += (Vector(pts[i]) - Vector(pts[i - 1])).length
        if s0 + 0.01 < acc < shaft_end - 0.01:
            sp.append(Vector(pts[i]))
    sp.append(base)
    left, right = [], []
    for i, p in enumerate(sp):
        if i == 0:
            d = (sp[1] - sp[0]).normalized()
            m = Vector((-d.y, d.x)) * w / 2
        elif i == len(sp) - 1:
            d = tdir
            m = Vector((-d.y, d.x)) * w / 2
        else:
            d1 = (sp[i] - sp[i - 1]).normalized()
            d2 = (sp[i + 1] - sp[i]).normalized()
            n1, n2 = Vector((-d1.y, d1.x)), Vector((-d2.y, d2.x))
            nm = (n1 + n2).normalized()
            m = nm * (w / 2) / max(nm.dot(n1), 0.3)
        left.append(tuple(p + m))
        right.append(tuple(p - m))
    return left + head + right[::-1]


def arrow_mesh(outline, thickness, y):
    cu = slab_curve("arrow", outline, thickness, 0.018, 2)
    me = curve_mesh(cu)
    me.transform(Matrix.Rotation(math.radians(90), 4, "X"))
    me.transform(Matrix.Translation((0, y, 0)))
    me.materials.clear()
    me.materials.append(teal())
    for p in me.polygons:
        p.use_smooth = True
    return me


# --------------------------------------------------------------------------- icons
# Every builder returns dict(objs=[...], animate=fn(t in [0,1)), still=t).
# Common language: plinths are one rounded slab (long axis along X, i.e. the R09 card plane),
# bevels 0.02-0.035 with 2-3 segments, accents are the shared matte teal.


def parts(objs, parent=None, face=None):
    """Keep touching parts as SEPARATE objects (the rim mask is an inside-AO with only_local: parts
    joined into one mesh that interpenetrate would light each other's buried surfaces)."""
    for ob in objs:
        if face:
            to_face(ob, face)
        if parent is not None:
            ob.parent = parent
    return list(objs)


def plinth(name, w=2.3, d=0.9, h=0.16, r=0.16):
    p = slab(name, rrect_pts(w, d, r), h, 0.03, mat("clay"), bevel_res=2)
    p.location.z = h / 2
    return p


def icon_paper():
    """Paper-money badge: R09's lanyard ID card (CR80 proportions), money edition."""
    root = empty("paper_root", (0, 0, 1.7))
    card_w, card_h, th = 1.9, 1.2, 0.09
    card = slab("card", rrect_pts(card_w, card_h, 0.13), th, 0.02, mat("clay"), bevel_res=2)
    d = 0.008  # very shallow: R09's lines read as flat printed tone, not trenches
    dark = mat("clay_dark", rim=0.0)
    cutters = []
    panel = slab("c_panel", rrect_pts(0.56, 0.72, 0.06), 0.2, 0.0, dark)
    panel.location = (-0.54, -0.03, th / 2 + 0.1 - d)
    cutters.append(panel)
    for i, w in enumerate((0.78, 0.64, 0.64, 0.48)):
        c = slab("c_line%d" % i, rrect_pts(w, 0.095, 0.047), 0.2, 0.0, dark)
        c.location = (0.1 + w / 2, 0.17 - i * 0.175, th / 2 + 0.1 - d)
        cutters.append(c)
    top = slab("c_top", rrect_pts(0.34, 0.07, 0.035), 0.2, 0.0, dark)
    top.location = (0.06, 0.43, th / 2 + 0.1 - d)
    cutters.append(top)
    engrave(card, join(cutters, "cutters"))
    light = mat("clay_light", rim=0.0)
    head = cyl("p_head", 0.115, 0.012, light, segs=48)
    head.location = (-0.54, 0.1, th / 2 - d + 0.006)
    bust = slab("p_bust", blob([(-0.11, 0.0, 0.09), (0.11, 0.0, 0.09)]), 0.012, 0.0, light)
    bust.location = (-0.54, -0.18, th / 2 - d + 0.006)
    med = medallion("p_med", 0.2, 0.045)
    med.location = (-0.27, -0.33, th / 2 + 0.022)
    med.data.transform(med.matrix_basis)
    med.matrix_basis = Matrix.Identity(4)
    swing = empty("swing", (0, 0, -0.02), parent=root)  # pivot where the clip hangs from the lanyard
    holder = empty("badge", (0, 0, -0.78), parent=swing)
    badge = parts([join([card, head, bust], "card_face"), med], holder, "-Y")
    # clip + long, narrow teardrop lanyard band (R09: nearly as tall as the card)
    strap = mat("strap", rim=0.7)
    clip = rbox("clip", (0.26, 0.12, 0.24), 0.022, strap, parent=swing, loc=(0, 0.0, -0.11))
    outer = blob([(0, 0.0, 0.09), (0, 0.84, 0.28)])
    inner = blob([(0, 0.3, 0.016), (0, 0.86, 0.15)])
    loop = slab("loop", [outer, inner], 0.04, 0.01, strap, bevel_res=2)
    loop.data.transform(Matrix.Rotation(math.radians(90), 4, "X"))
    loop.data.transform(Matrix.Rotation(math.radians(15), 4, "Y"))
    loop.data.transform(Matrix.Rotation(math.radians(28), 4, "Z"))
    loop.parent = root
    loop.location = (0, 0.0, -0.05)

    def animate(t):
        # the lanyard stays still; the badge (with its clip) swings from the pivot in its own plane:
        # nudged, a damped pendulum, at rest again before the loop ends
        swing.rotation_euler = (0, math.radians(badge_angle(t)), 0)

    return dict(objs=badge + [clip, loop], animate=animate, still=0.0)


def badge_angle(t):
    """Degrees. A nudged pendulum (period 1/3 of the loop, so the six critic frames alternate sides),
    damped, fully at rest by the end of the loop."""
    env = smooth(t / 0.12) * math.exp(-2.0 * t) * (1 - smoother((t - 0.55) / 0.43))
    return 12.0 * env * math.sin(3 * TAU * (t - 1.0 / 12.0))


def back_out(x, k=1.7):
    """Ease out with a small overshoot past 1 and a settle (the 'click' of a part landing)."""
    x = min(max(x, 0.0), 1.0) - 1.0
    return 1.0 + (k + 1.0) * x ** 3 + k * x ** 2


def _bars_and_arrow(name, heights, path, still, lit):
    """Bars stay put (a still staircase on its plinth). One mechanism: the teal arrow draws itself
    along the steps; when its head arrives, the step it lands on lights up (a teal tile springs open
    on that step's top); then the arrow wipes into its tip and the tile closes, seamless."""
    root = empty(name + "_root")
    base = plinth("base")
    base.parent = root
    bars = []
    for i, h in enumerate(heights):
        b = rbox("bar%d" % i, (0.44, 0.44, h), 0.03, mat("clay"), parent=root)
        b.location = ((i - 1) * 0.64, 0.14, 0.16 + h / 2)
        bars.append(b)
    tile = rbox("lit", (0.4, 0.4, 0.05), 0.02, teal(), parent=root)
    tile.location = ((lit - 1) * 0.64, 0.14, 0.16 + heights[lit] + 0.012)
    total = poly_len(path)
    W, HL, HW, TH, Y = 0.17, 0.36, 0.46, 0.1, -0.2
    arrow = bpy.data.objects.new("arrow", arrow_mesh(arrow_outline(path, 0, total, W, HL, HW), TH, Y))
    link(arrow, root)

    def animate(t):
        # draw on (0.02-0.46), hold, wipe from the tail into the tip (0.72-0.96): seamless
        s1 = total * seg(t, 0.02, 0.46)
        s0 = total * seg(t, 0.72, 0.96)
        if s1 - s0 < 0.01:
            s1 = min(total, s0 + 0.01)
        old = arrow.data
        arrow.data = arrow_mesh(arrow_outline(path, s0, s1, W, HL, HW), TH, Y)
        bpy.data.meshes.remove(old)
        arrow.hide_render = (s1 - s0) < 0.03
        # the landing step lights: the tile springs open as the head arrives, closes during the wipe
        k = back_out((t - 0.4) / 0.16) * (1.0 - seg(t, 0.74, 0.92)) if t > 0.4 else 0.0
        tile.scale = (max(k, 0.001), max(k, 0.001), 1.0)
        tile.hide_render = k < 0.02

    return dict(objs=[base] + bars + [tile, arrow], animate=animate, still=still, plinth=True)


def icon_trend():
    """Three rising bars on a plinth, a teal chart arrow that draws itself upward."""
    path = [(-1.0, 0.26), (-0.42, 0.86), (-0.04, 0.72), (0.52, 1.33)]  # tail on the plinth, tip on the top step
    return _bars_and_arrow("trend", (0.45, 0.8, 1.15), path, still=0.6, lit=2)


def icon_behind():
    """Behind the benchmark: the same plinth with bars stepping down and the teal arrow falling
    (direction carries the meaning; the set keeps a single accent)."""
    path = [(-1.0, 1.66), (-0.42, 1.08), (-0.04, 1.22), (0.52, 0.63)]  # tip lands on the lowest step
    return _bars_and_arrow("behind", (1.15, 0.8, 0.45), path, still=0.6, lit=2)


FONT_BOLD = "C:/Windows/Fonts/segoeuib.ttf"
FONT_FALLBACK = "C:/Windows/Fonts/arialbd.ttf"


def _font():
    for f in (FONT_BOLD, FONT_FALLBACK):
        if os.path.exists(f):
            return f
    return None


FONT_BLACK = "C:/Windows/Fonts/seguibl.ttf"


def coin_symbol(symbol, material, bold=False):
    """Glyphs from real outlines: the Bitcoin sign from a font, ETH and SOL from the official
    logo geometry. Built facing +Z, centred, raised 0.035 with a thin bevel. bold: the face variants'
    heavier glyph (Segoe UI Black, thicker SOL bars, 0.045 relief) for 40-56 px."""
    T = 0.045 if bold else 0.035
    if symbol == "btc":
        f = _font()
        ob = None
        if bold and os.path.exists(FONT_BLACK):
            try:
                ob = text_obj("btc", "\u20bf", FONT_BLACK, 1.75, T, 0.008, material)
            except ValueError:  # the font lacks U+20BF: empty outline
                ob = None
            if ob is not None and len(ob.data.vertices) < 20:
                bpy.data.objects.remove(ob, do_unlink=True)
                ob = None
        if ob is not None:
            pass
        elif f and f.endswith("segoeuib.ttf"):
            ob = text_obj("btc", "\u20bf", f, 1.75, T, 0.008, material)
        else:
            ob = text_obj("btc", "B", f, 1.3, T, 0.008, material)
        ob.data.transform(Matrix.Rotation(math.radians(-14), 4, "Z"))  # the logo's tilt
        return ob
    if symbol == "eth":
        # official mark (256 x 417 units): a kite over a chevron, each with a centre ridge
        H = 0.98
        s = H / 417.0

        def P(x, y):
            return ((x - 128) * s, (208.5 - y) * s)

        bm = bmesh.new()

        def faceted(outline, ridge_ids, h_ridge):
            bot = [bm.verts.new((x, y, 0.0)) for x, y in outline]
            top = [bm.verts.new((x, y, T + (h_ridge if i in ridge_ids else 0.0)))
                   for i, (x, y) in enumerate(outline)]
            n = len(outline)
            bm.faces.new(list(reversed(bot)))
            for i in range(n):
                j = (i + 1) % n
                bm.faces.new((bot[i], bot[j], top[j], top[i]))
            a, b = ridge_ids
            # two facets either side of the ridge a-b
            bm.faces.new([top[a], top[(a + 1) % n], top[b]])
            bm.faces.new([top[b], top[(b + 1) % n], top[a]])

        # kite: top, right, bottom, left (ridge top-bottom = ids 0, 2)
        faceted([P(128, 0), P(256, 212.3), P(128, 288), P(0, 212.3)], (0, 2), 0.035)
        # chevron: centre-top, right, bottom tip, left (ridge = ids 0, 2)
        faceted([P(128, 312.2), P(256, 236.6), P(128, 417), P(0, 236.6)], (0, 2), 0.035)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        ob = bm_obj("eth_sym", bm, material)
        ob.data.transform(Matrix.Translation((0, 0, -T / 2)))
        finish_mesh(ob, smooth=False)
        return ob
    if symbol == "sol":
        # official mark: three bars, ends cut at the logo's angle (offset 0.75 x bar height),
        # top and bottom lean one way, the middle the other
        W, h, gap = (1.0, 0.22, 0.09) if bold else (1.0, 0.19, 0.105)
        off = 0.75 * h
        bars = []
        for i, y in enumerate((h + gap, 0.0, -(h + gap))):
            k = off / 2 if i != 1 else -off / 2
            pts = [(-W / 2 - k, -h / 2), (W / 2 - k, -h / 2), (W / 2 + k, h / 2), (-W / 2 + k, h / 2)]
            b = slab("sol%d" % i, pts, T, 0.008, material)
            b.location.y = y
            bars.append(b)
        ob = join(bars, "sol_sym")
        ob.data.transform(Matrix.Scale(0.86, 4))
        return ob
    raise ValueError(symbol)


def _coin(symbol):
    """Slate coin on its edge facing -Y (R09 card plane), thin crisp rim bevel, a shallow engraved
    ring and the symbol as a raised teal inlay on both faces; an eased +-35 degree turn (never edge-on:
    a full spin passed through a hairline frame that read as a flicker)."""
    z0 = 0.92 if light() else 1.0
    root = empty("coin_root", (0, 0, z0))
    R, D = 0.86, 0.17
    body = cyl("coin", R, D, mat("clay", tag="glint"), bevel=0.028, segs=128, bevel_segments=3)
    cuts = []
    for sgn in (1, -1):
        a = slab("rc", [circle_pts(R * 0.86, 128), circle_pts(R * 0.815, 128)[::-1]], 0.1, 0.0,
                 mat("clay_dark", rim=0.0))
        a.location.z = sgn * (D / 2 + 0.05 - 0.01)
        cuts.append(a)
    engrave(body, join(cuts, "ringcut"))
    glyphs = []
    for sgn in (1, -1):
        sym = coin_symbol(symbol, teal())
        if sgn < 0:
            sym.data.transform(Matrix.Rotation(math.pi, 4, "Y"))
        sym.data.transform(Matrix.Translation((0, 0, sgn * (D / 2 + 0.035 / 2 - 0.012))))
        glyphs.append(sym)
    gj = join(glyphs, "glyphs")
    coin = parts([body, gj], root, "-Y")
    glints = [add_glint(body.data.materials[0], strength=0.5 if not light() else 0.9, width=0.24, toward=sheen()),
              add_glint(gj.data.materials[0], strength=0.42, width=0.24)]

    def animate(t):
        # one mechanism: the coin tilts 10 deg toward the viewer and back while a glint crosses its face
        root.rotation_euler = (0, 0, math.radians(10) * math.sin(math.pi * seg(t, 0.06, 0.94)))
        g = -1.05 + 2.1 * ((t - 0.08) / 0.84)
        for s in glints:
            s.default_value = g if 0.08 < t < 0.92 else 9.0

    return dict(objs=coin, animate=animate, still=0.0)


def icon_coin_btc():
    return _coin("btc")


def icon_coin_eth():
    return _coin("eth")


def icon_coin_sol():
    return _coin("sol")


def _fit_glyph(ob, target):
    """Scale a +Z-facing glyph (XY outline) so its larger side is `target`, keep it centred."""
    vs = [v.co for v in ob.data.vertices]
    w = max(v.x for v in vs) - min(v.x for v in vs)
    h = max(v.y for v in vs) - min(v.y for v in vs)
    k = target / max(w, h)
    ob.data.transform(Matrix.Diagonal((k, k, 1.0, 1.0)))
    return ob


# Face variants turn their face toward the camera so it reads at 40-56 px. The camera looks from the
# +X/-Y quadrant (toward-camera direction at -42 deg in the XY plane); a -Y card-plane face sits at -90
# deg. Turning the object +30 deg about Z leaves the face 18 deg off the camera (the rim still shows on
# the right, as R09's card thickness does) and tipping it back shows the face rounder.
FACE_YAW = math.radians(30.0)
FACE_TIP = math.radians(-14.0)


def _coin_face(symbol):
    """Legible coin for small sizes: the coin turned mostly toward the camera, a crisp raised slate rim
    around a matte teal field, and a bold white glyph at ~55% of the face diameter. Loop: a quick tilt
    with a matte glint sweeping across the face, then rest (the rest pose is the still)."""
    z0 = 0.93 if light() else 1.0  # light: the coin stands just above its slab
    root = empty("coin_root", (0, 0, z0))
    R, D = 0.86, 0.2
    body = cyl("coin", R, D, mat("clay", tag="glint"), bevel=0.03, segs=128, bevel_segments=3)
    # gold joins the coin family: the same disc and rim, its one accent a muted ochre field instead of teal
    # each market keeps its own field colour (r19: four teal discs read as one coin at a glance), all matte and
    # at about the teal's luminance so the set stays one family: BTC amber, ETH slate blue, SOL the teal, gold ochre
    field_key = {"gold": "ochre", "btc": "btc", "eth": "eth"}.get(symbol, "teal")
    field_m = mat(field_key, rim=0.55, tag="glint")
    body_m = body.data.materials[0]
    cuts = []
    for sgn in (1, -1):
        c = cyl("field", R * 0.8, 0.1, field_m, segs=128)
        c.location.z = sgn * (D / 2 + 0.05 - 0.022)
        cuts.append(c)
    engrave(body, join(cuts, "fieldcut"))
    target = 0.55 * 2 * R
    glyphs = []
    for sgn in (1, -1):
        if symbol == "gold":
            f = FONT_BLACK if os.path.exists(FONT_BLACK) else _font()
            sym = _fit_glyph(text_obj("au", "Au", f, 1.0, 0.045, 0.008, white()), target * 0.92)
        else:
            sym = _fit_glyph(coin_symbol(symbol, white(), bold=True), target)
        if sgn < 0:
            sym.data.transform(Matrix.Rotation(math.pi, 4, "Y"))
        sym.data.transform(Matrix.Translation((0, 0, sgn * (D / 2 - 0.022 + 0.045 / 2 - 0.004))))
        glyphs.append(sym)
    gj = join(glyphs, "glyphs")
    nolines(gj)
    coin = parts([body, gj], root, "-Y")
    glints = [add_glint(field_m, strength=0.36, width=0.22),
              add_glint(body_m, strength=0.5 if not light() else 0.9, width=0.22, toward=sheen())]

    def animate(t):
        # one mechanism, no spin: a 10 deg tilt out and back while a glint crosses the face at an even pace
        wob = math.sin(math.pi * seg(t, 0.06, 0.94))
        root.rotation_euler = (FACE_TIP, 0, FACE_YAW - math.radians(10) * wob)
        g = -1.05 + 2.1 * ((t - 0.08) / 0.84)
        for s in glints:
            s.default_value = g if 0.08 < t < 0.92 else 9.0

    return dict(objs=coin, animate=animate, still=0.0)


def icon_coin_btc_face():
    return _coin_face("btc")


def icon_coin_eth_face():
    return _coin_face("eth")


def icon_coin_sol_face():
    return _coin_face("sol")


def icon_gold_face():
    """Gold as a coin of the set: the face-variant disc and rim, a muted ochre field and a bold white 'Au'
    (the ingot read as a different object next to the BTC, ETH and SOL coins)."""
    return _coin_face("gold")


def icon_gold_ingot_face():
    """Legible gold for small sizes: the ingot turned toward the camera and tipped so its top stamp
    faces the viewer, a large ochre stamp with a raised 'Au'. Loop: a tilt with a glint over the stamp."""
    z0 = 0.44 if light() else 0.62  # light: the ingot sits low over its slab
    root = empty("gold_root", (0, 0, z0))
    bm = bmesh.new()
    bw, bd, tw, td, h = 1.9, 0.92, 1.5, 0.64, 0.52
    vs = [bm.verts.new(v) for v in [(-bw / 2, -bd / 2, 0), (bw / 2, -bd / 2, 0), (bw / 2, bd / 2, 0),
                                    (-bw / 2, bd / 2, 0), (-tw / 2, -td / 2, h), (tw / 2, -td / 2, h),
                                    (tw / 2, td / 2, h), (-tw / 2, td / 2, h)]]
    for f in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]:
        bm.faces.new([vs[i] for i in f])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bar = bm_obj("bar", bm, mat("clay"))
    add_bevel(bar, 0.03, 3)
    bake(bar)
    stamp_m = mat("ochre", rim=0.0, tag="glint")
    c = slab("stamp", rrect_pts(1.24, 0.5, 0.08), 0.2, 0.0, stamp_m)
    c.location = (0, 0, h + 0.1 - 0.02)
    engrave(bar, c)
    f = _font()
    au = text_obj("au", "Au", f, 0.42, 0.035, 0.006, white())
    au.location = (0, 0, h - 0.02 + 0.0175 - 0.004)
    au.data.transform(au.matrix_basis)
    au.matrix_basis = Matrix.Identity(4)
    nolines(au)
    ingot = parts([bar, au], root)
    for ob in ingot:
        ob.data.transform(Matrix.Translation((0, 0, -h / 2)))
    glint = add_glint(stamp_m, axis=(0.7071, 0.7071, 0.0), strength=0.4, width=0.2)
    tip = math.radians(16)

    def animate(t):
        u = seg(t, 0.12, 0.62)
        wob = math.sin(math.pi * u)
        root.rotation_euler = (tip + math.radians(7) * wob, 0, FACE_YAW - math.radians(14) * wob)
        root.location.z = z0 + 0.05 * wob
        glint.default_value = (-1.6 + 3.2 * seg(t, 0.2, 0.6)) if 0.2 < t < 0.6 else 9.0

    return dict(objs=ingot, animate=animate, still=0.0)


def icon_gold():
    """Gold: the ingot shape in the set's slate, long axis along the card plane, with a muted ochre
    stamp recessed in its top (the only warm note in the set, at the teal's value)."""
    root = empty("gold_root", (0, 0, 0.45))
    bm = bmesh.new()
    bw, bd, tw, td, h = 1.9, 0.86, 1.48, 0.54, 0.5
    vs = [bm.verts.new(v) for v in [(-bw / 2, -bd / 2, 0), (bw / 2, -bd / 2, 0), (bw / 2, bd / 2, 0),
                                    (-bw / 2, bd / 2, 0), (-tw / 2, -td / 2, h), (tw / 2, -td / 2, h),
                                    (tw / 2, td / 2, h), (-tw / 2, td / 2, h)]]
    for f in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]:
        bm.faces.new([vs[i] for i in f])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bar = bm_obj("bar", bm, mat("clay", tag="glint"))
    add_bevel(bar, 0.03, 3)
    bake(bar)
    c_m = mat("ochre", rim=0.0, tag="glint")
    c = slab("stamp", rrect_pts(0.86, 0.3, 0.07), 0.2, 0.0, c_m)
    c.location = (0, 0, h + 0.1 - 0.016)
    engrave(bar, c)
    # raised fine-gold mark inside the stamp: three short lines, like an assay stamp
    marks = []
    mk_m = mat("ochre", rim=0.6, tag="glint")
    for i, w in enumerate((0.5, 0.36)):
        mk = slab("mk%d" % i, rrect_pts(w, 0.05, 0.025), 0.012, 0.0, mk_m)
        mk.location = (-0.0, 0.05 - i * 0.1, h - 0.016 + 0.006)
        marks.append(mk)
    ingot = parts([bar, join(marks, "marks")], root)
    for ob in ingot:
        ob.data.transform(Matrix.Translation((0, 0, -h / 2)))

    root.location.z = 0.4
    glints = [add_glint(bar.data.materials[0], axis=(1.0, 0.0, 0.0), strength=0.42 if not light() else 0.9,
                        width=0.2, toward=sheen()),
              add_glint(c_m, axis=(1.0, 0.0, 0.0), strength=0.5, width=0.2),
              add_glint(mk_m, axis=(1.0, 0.0, 0.0), strength=0.5, width=0.2)]

    def animate(t):
        # the ingot stays put; one mechanism: a glint sweeps along it and over the stamp
        g = -1.25 + 2.5 * ((t - 0.08) / 0.84)
        for s in glints:
            s.default_value = g if 0.08 < t < 0.92 else 9.0

    return dict(objs=ingot, animate=animate, still=0.0)


def icon_hold():
    """Buy and hold: a safe, door on the card plane, the teal dial turns, the door stays shut."""
    root = empty("hold_root")
    W, Dp, H = 1.5, 1.2, 1.4
    zc = 0.12 + H / 2
    body = rbox("safe", (W, Dp, H), 0.04, mat("clay"), loc=(0, 0, zc), parent=root)
    ring = slab("groove", [rrect_pts(1.2, 1.12, 0.08), rrect_pts(1.13, 1.05, 0.05)], 0.2, 0.0,
                mat("clay_dark", rim=0.0))
    to_face(ring, "-Y")
    ring.location = (0, -Dp / 2 - 0.1 + 0.016, zc)
    engrave(body, ring)
    hinges = [cyl("hinge", 0.055, 0.22, mat("strap", rim=0.7), loc=(-W / 2 + 0.03, -Dp / 2 + 0.08, zc + dz),
                  bevel=0.012) for dz in (0.33, -0.33)]
    feet = [rbox("foot", (0.2, 0.2, 0.12), 0.02, mat("clay_dark", rim=0.3), loc=(x, y, 0.06))
            for x in (-W / 2 + 0.22, W / 2 - 0.22) for y in (-Dp / 2 + 0.22, Dp / 2 - 0.22)]
    # door handle: a lever on a round boss, pivoting on the door (it clicks a quarter turn after the code)
    lever = empty("lever", (0.42, -Dp / 2 - 0.03, zc + 0.12), parent=root)
    boss = cyl("boss", 0.085, 0.06, mat("strap", rim=0.7), bevel=0.014)
    to_face(boss, "-Y")
    grip = rbox("grip", (0.1, 0.08, 0.42), 0.024, mat("strap", rim=0.7), loc=(0, -0.05, -0.17))
    lj = join([boss, grip], "lever_mesh")
    lj.parent = lever
    dial = empty("dial", (-0.1, -Dp / 2, zc), parent=root)
    disc = cyl("dial_disc", 0.28, 0.1, teal(), bevel=0.02)
    hub = cyl("hub", 0.08, 0.05, white(), bevel=0.012)
    hub.location.z = 0.06
    tick = rbox("tick", (0.06, 0.15, 0.04), 0.012, white(), loc=(0, 0.17, 0.055))
    dj = join([disc, hub, tick], "dial_mesh")
    to_face(dj, "-Y")
    dj.parent = dial
    dj.location = (0, -0.045, 0)
    marks = []
    for k in range(12):
        a = TAU * k / 12
        m = rbox("mark", (0.035, 0.04, 0.075 if k % 3 == 0 else 0.05), 0.01, mat("clay_dark", rim=0.0),
                 loc=(-0.1 + 0.39 * math.sin(a), -Dp / 2 - 0.004, zc + 0.39 * math.cos(a)))
        m.rotation_euler = (0, -a, 0)
        marks.append(m)
    static = parts([body, join(hinges + feet + marks, "fittings")], root)

    def animate(t):
        # the safe stays shut and still; the combination is dialled (right, left, right: net zero),
        # then the handle clicks a quarter turn with a small overshoot, holds, and returns
        ang = (math.radians(150) * seg(t, 0.02, 0.24)
               - math.radians(240) * seg(t, 0.27, 0.5)
               + math.radians(90) * seg(t, 0.52, 0.62))
        dial.rotation_euler = (0, ang, 0)
        k = back_out((t - 0.64) / 0.12) * (1.0 - seg(t, 0.86, 0.98)) if t > 0.64 else 0.0
        lever.rotation_euler = (0, math.radians(-70) * k, 0)

    return dict(objs=static + [dj, lj], animate=animate, still=0.0)


def icon_meanrev():
    """Mean reversion: a teal wheel in a half-pipe. Kicked off-centre, it rolls back and forth with a
    decaying swing and settles at the engraved centre mark (the mean)."""
    root = empty("mr_root")
    base = plinth("base", w=2.3, d=0.9, h=0.14)
    # valley block: slab in XZ (drawn in XY then turned to the card plane), extruded along Y
    Wv, z_lo, z_hi, Rv = 2.0, 0.42, 1.0, 1.05

    def top_z(x):  # circular half-pipe
        return z_lo + Rv - math.sqrt(max(Rv * Rv - x * x, 0.0))

    xe = Wv / 2
    pts = [(-xe, 0.14), (xe, 0.14)]
    n = 48
    for i in range(n + 1):
        x = xe - 2 * xe * i / n
        pts.append((x, min(top_z(x), z_hi)))
    pts = [(-xe, 0.14), (xe, 0.14)] + pts[2:]
    # round the two top lips a little
    block = slab("valley", pts[::-1], 0.62, 0.03, mat("clay"), bevel_res=2)
    to_face(block, "-Y")
    block.location.y = 0.0
    mark = rbox("mark", (0.05, 0.2, 0.2), 0.012, mat("clay_dark", rim=0.0), loc=(0, -0.31 - 0.1 + 0.01, 0.27))
    engrave(block, mark)
    frame = parts([base, block], root)
    r = 0.22
    wheel_root = empty("wheel", parent=root)
    wheel = medallion("bob", r, 0.2, glyph="mean")
    to_face(wheel, "-Y")
    # medallion's glyph faces -Y after to_face; put it on the front, centred in the pipe's width
    wheel.parent = wheel_root
    wheel.location = (0, -0.06, 0)

    def place(x):
        # wheel centre on the offset curve of the pipe (radius Rv - r around the pipe centre)
        cz = z_lo + Rv
        ang = math.asin(max(min(x / (Rv - r), 1.0), -1.0))
        px = (Rv - r) * math.sin(ang)
        pz = cz - (Rv - r) * math.cos(ang)
        return px, pz, ang

    def wheel_x(t):
        # rest on the mean, rolled up the right wall (off the mean), released: a damped roll back
        # through the centre that settles on the mark. Velocity is zero at the top (no kick).
        A = 0.6
        if t < 0.3:
            return A * smoother((t - 0.04) / 0.26) if t > 0.04 else 0.0
        tau = (t - 0.3) / 0.68
        if tau >= 1.0:
            return 0.0
        w, g = TAU * 1.6, 2.4
        return A * math.exp(-g * tau) * (math.cos(w * tau) + g / w * math.sin(w * tau)) * (1 - smoother(tau))

    def animate(t):
        x = wheel_x(t)
        px, pz, ang = place(x)
        wheel_root.location = (px, 0, pz)
        # rolling without slipping on the inner pipe: spin = path angle * (Rv - r) / r
        wheel_root.rotation_euler = (0, ang * (Rv - r) / r, 0)

    return dict(objs=frame + [wheel], animate=animate, still=0.0, plinth=True)


def tube_mesh(name, pieces, radius, material, depth=0.03, y=0.0):
    """One mesh of round-capped strokes along open polylines (pieces of (x, z) points in the XZ
    plane): every segment is a capsule slab (round caps make round joins), all facing -Y, raised
    `depth` and placed at depth y. Robust at the trace's sharp spikes, where an offset outline folds."""
    bm = bmesh.new()
    for pc in pieces:
        for (x0, z0), (x1, z1) in zip(pc, pc[1:]):
            if abs(x1 - x0) + abs(z1 - z0) < 1e-5:
                continue
            cu = slab_curve(name, blob([(x0, z0, radius), (x1, z1, radius)], n=24), depth, 0.0, 1)
            me = curve_mesh(cu)
            bm.from_mesh(me)
            bpy.data.meshes.remove(me)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.transform(Matrix.Translation((0, y, 0)) @ Matrix.Rotation(math.radians(90), 4, "X"))
    me.materials.append(material)
    for p in me.polygons:
        p.use_smooth = True
    return me


def _sub_path(pts, s0, s1):
    """Points of polyline pts between arc lengths s0 < s1 (2D)."""
    out = [tuple(_point_at(pts, s0)[0])]
    acc = 0.0
    for i in range(1, len(pts)):
        acc += (Vector(pts[i]) - Vector(pts[i - 1])).length
        if s0 + 1e-4 < acc < s1 - 1e-4:
            out.append(tuple(pts[i]))
    out.append(tuple(_point_at(pts, s1)[0]))
    return out


def icon_live():
    """Live: a small monitor on a plinth, its matte teal screen turned toward the viewer, a white
    heartbeat trace sweeping across like a patient monitor (the trace is redrawn ahead of a round head,
    the oldest part wiped). Reads as "live" at 32-48 px; no glow, no rings."""
    root = empty("live_root")
    clay = mat("clay")
    base = plinth("base", w=1.9, d=0.98, h=0.14)
    foot = rbox("foot", (0.74, 0.46, 0.07), 0.025, clay, loc=(0, 0.08, 0.14 + 0.035))
    neck = rbox("neck", (0.2, 0.12, 0.42), 0.03, clay, loc=(0, 0.1, 0.14 + 0.07 + 0.19))
    W, Dm, H, zc = 1.72, 0.16, 1.12, 1.05
    body = rbox("monitor", (W, Dm, H), 0.045, clay, loc=(0, 0, zc))
    SW, SH, depth = 1.48, 0.88, 0.026
    scr = slab("screen", rrect_pts(SW, SH, 0.06), 0.2, 0.0, teal())
    to_face(scr, "-Y")
    scr.location = (0, -Dm / 2 - 0.1 + depth, zc + 0.03)
    engrave(body, scr)
    # one heartbeat across the screen (screen-local x, z): wide enough that the spike reads at 32 px
    path = [(-0.62, -0.02), (-0.36, -0.02), (-0.29, 0.06), (-0.22, -0.02), (-0.13, -0.02), (-0.08, -0.12),
            (0.0, 0.3), (0.09, -0.27), (0.15, -0.02), (0.25, -0.02), (0.33, 0.08), (0.41, -0.02), (0.62, -0.02)]
    total = poly_len(path)
    face_y = -Dm / 2 + depth
    r = 0.048
    trace = bpy.data.objects.new("trace", bpy.data.meshes.new("trace0"))
    link(trace)
    head = sphere("head", r * 1.55, white(), segs=24)
    head.data.transform(Matrix.Diagonal((1, 0.55, 1, 1)))
    zoff = zc + 0.03 - 0.02
    WIN = 0.8 * total

    def to2(p):
        return (p[0], zoff + p[1])

    objs = parts([base, foot, neck, body], root) + [trace, head]
    trace.parent = root
    head.parent = root
    root.rotation_euler = (0, 0, math.radians(24))

    def animate(t):
        hpos = total * (t % 1.0)
        a = hpos - WIN
        if a >= 0:
            pieces = [_sub_path(path, max(a, 0.0), max(hpos, 1e-3))]
        else:
            pieces = [_sub_path(path, total + a, total)]
            if hpos > 0.01:
                pieces.append(_sub_path(path, 0.0, hpos))
        pieces = [[to2(p) for p in pc] for pc in pieces]
        old = trace.data
        trace.data = tube_mesh("trace", pieces, r, white(), depth=0.024, y=face_y - 0.01)
        if old.users == 0:
            bpy.data.meshes.remove(old)
        hp = _point_at(path, max(hpos, 1e-4))[0]
        head.location = (hp.x, face_y - 0.016, zoff + hp.y)

    nolines(trace, head)
    return dict(objs=objs, animate=animate, still=0.96, plinth=True)


def icon_warmup():
    """Warming up: opaque teal sand drains through a frosted hourglass with square caps, then it flips.

    Sand is a band of the bulb volume rebuilt every frame. During the flip the full bottom band slides
    from the cap side to the neck side, so the state after the 180 degree flip equals frame one."""
    H = 1.6
    clay = mat("clay")
    AX = 1.22  # axle height: the turning glass (cap corners reach ~1.0 from the axle) clears the base
    # the stand never moves: a base and two uprights carrying the axle pins
    base = plinth("base", w=1.56, d=0.96, h=0.14, r=0.14)
    uh = AX + 0.12 - 0.14
    ups = [rbox("upright", (0.1, 0.16, uh), 0.025, clay, loc=(sx * 0.66, 0, 0.14 + uh / 2))
           for sx in (-1, 1)]
    pins = []
    for sx in (-1, 1):
        pn = cyl("pin", 0.06, 0.22, mat("strap", rim=0.7), bevel=0.01, segs=32)
        pn.data.transform(Matrix.Rotation(math.radians(90), 4, "Y"))
        pn.location = (sx * 0.56, 0, AX)
        pins.append(pn)
    stand = [base] + ups + [join(pins, "pins")]
    root = empty("hg_root", (0, 0, AX))
    body = empty("hg_body", parent=root)
    caps = [rbox("cap", (1.0, 1.0, 0.16), 0.03, clay, loc=(0, 0, z)) for z in (H / 2, -H / 2)]
    posts = [rbox("post", (0.12, 0.12, H - 0.1), 0.025, clay, loc=(px, py, 0))
             for px, py in ((0.4, 0.0), (-0.4, 0.0), (0.0, 0.4), (0.0, -0.4))]
    zc = H / 2 - 0.08

    def bulb_r(z):
        u = min(abs(z) / zc, 1.0)
        return 0.05 + 0.27 * math.sin(min(u * 1.15, 1.0) * math.pi / 2) ** 1.4

    prof = [(bulb_r(-zc + 2 * zc * i / 40), -zc + 2 * zc * i / 40) for i in range(41)]
    glass = lathe("glass", prof, mat("glass", rim=0.0, alpha=0.13 if light() else 0.2, rough=0.9, spec=0.0,
                                     flat=0.7))
    frame = parts([join(caps, "caps"), join(posts, "posts")], body)
    glass.parent = body
    sand = mat("teal", rim=0.0)

    def band_mesh(z0, z1, name):
        z0, z1 = min(z0, z1), max(z0, z1)
        if z1 - z0 < 0.004:
            z1 = z0 + 0.004
        n = 16
        pr = [(0.0, z0)]
        for i in range(n + 1):
            z = z0 + (z1 - z0) * i / n
            pr.append((max(bulb_r(z) - 0.03, 0.012), z))
        pr.append((0.0, z1))
        bm = bmesh.new()
        segs = 48
        rings = []
        for i in range(segs):
            a = TAU * i / segs
            rings.append([bm.verts.new((r * math.cos(a), r * math.sin(a), z)) for r, z in pr])
        for i in range(segs):
            r0, r1 = rings[i], rings[(i + 1) % segs]
            for j in range(len(pr) - 1):
                bm.faces.new((r0[j], r1[j], r1[j + 1], r0[j + 1]))
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        me.materials.append(sand)
        for p in me.polygons:
            p.use_smooth = True
        if hasattr(me, "set_sharp_from_angle"):
            me.set_sharp_from_angle(angle=math.radians(40))
        return me

    neck, capz, L = 0.03, zc - 0.03, 0.5
    sand_a = bpy.data.objects.new("sand_a", band_mesh(neck, neck + L, "sand_a"))
    sand_b = bpy.data.objects.new("sand_b", band_mesh(-capz, -capz + 0.004, "sand_b"))
    for ob in (sand_a, sand_b):
        link(ob, body)
    stream = cyl("stream", 0.025, 1.0, sand, segs=12)
    stream.parent = body

    def set_band(ob, z0, z1):
        old = ob.data
        ob.data = band_mesh(z0, z1, ob.name)
        bpy.data.meshes.remove(old)

    def animate(t):
        # sand fills the lower bulb at an even pace; then the glass turns over on its axle (the stand
        # stays still). After the half turn the full lower band is the full upper band: seamless.
        flow = (t - 0.02) / 0.72 if 0.02 < t < 0.74 else (0.0 if t <= 0.02 else 1.0)
        f = seg(t, 0.78, 0.98)
        set_band(sand_a, neck, neck + L * (1 - flow))
        sand_a.hide_render = flow > 0.995
        if t < 0.78:
            b0, b1 = -capz, -capz + L * flow
        else:
            b0 = (-capz) * (1 - f) + (-(neck + L)) * f
            b1 = b0 + L
        set_band(sand_b, b0, b1)
        sand_b.hide_render = flow < 0.005 and t < 0.78
        k = 1.0 if 0.03 < t < 0.735 else 0.001
        stream.scale = (k, k, max(-b1, 0.001))
        stream.location = (0, 0, b1 / 2)
        root.rotation_euler = (math.pi * f, 0, 0)

    return dict(objs=stand + frame + [glass, sand_a, sand_b], animate=animate, still=0.36, samples=96, plinth=True)


def icon_win():
    """Winning: a chunky trophy on a square plinth with its own accent, a raised teal star."""
    root = empty("win_root")
    clay = mat("clay")
    base = rbox("plinth", (1.3, 1.3, 0.3), 0.03, clay, loc=(0, 0, 0.15))
    step = rbox("step", (0.86, 0.86, 0.16), 0.025, clay, loc=(0, 0, 0.3 + 0.08))
    slot = rbox("slot", (0.7, 0.2, 0.1), 0.015, mat("clay_dark", rim=0.0), loc=(0, -0.65 - 0.1 + 0.012, 0.15))
    engrave(base, slot)
    ped = parts([base, step], root)
    trophy = empty("trophy", parent=root)
    prof = round_profile([(0.0, 0.0), (0.32, 0.0), (0.32, 0.08), (0.13, 0.13), (0.1, 0.3),
                          (0.13, 0.38), (0.34, 0.5), (0.5, 0.75), (0.56, 1.06), (0.47, 1.06),
                          (0.42, 0.8), (0.0, 0.64)], 0.03)
    cup = lathe("cup", prof, clay, segs=96)
    hands = []
    for sx in (-1, 1):
        pts = []
        for i in range(13):  # a "C" arc from the rim down to the bowl
            a = math.radians(100 - 200 * i / 12)
            pts.append((sx * (0.5 + 0.2 * math.cos(a)), 0, 0.8 + 0.19 * math.sin(a)))
        hands.append(stroke("handle", pts, 0.065, clay, caps=False))
    star = slab("star", star_pts(0.24, 0.115), 0.07, 0.012, teal())
    to_face(star, "-Y")
    flat = [v.co.copy() for v in star.data.vertices]  # flat star in XZ, thickness along Y
    rc = 0.52        # wrapped onto the cup wall (radius ~0.49 at its height) so its tips sit on the surface
    front = math.radians(28)  # the trophy's front (star) turned toward the viewer's left like R09's card
    place = Matrix.Rotation(front, 4, "Z")

    def set_star(spin, s, out):
        # rotate the flat star about its normal, scale it, wrap it onto the cup, push it out along the normal
        ca, sa = math.cos(spin), math.sin(spin)
        for v, c in zip(star.data.vertices, flat):
            x = (c.x * ca - c.z * sa) * s
            z = (c.x * sa + c.z * ca) * s
            y = c.y + rc - math.sqrt(max(rc * rc - x * x, 0.0)) - rc - 0.01 - out
            v.co = place @ Vector((x, y, z + 0.8))
        star.data.update()

    set_star(0.0, 1.0, 0.0)
    for h in hands:
        h.data.transform(place)
    tj = parts([cup, join(hands, "handles"), star], trophy)
    trophy.location.z = 0.46

    def animate(t):
        # trophy and plinth stay still; the star medallion pops off the cup (spring out, larger),
        # turns one point (72 deg, same outline) and settles back into place
        out = back_out((t - 0.06) / 0.24) * (1.0 - seg(t, 0.6, 0.92)) if t > 0.06 else 0.0
        set_star(math.radians(72) * seg(t, 0.08, 0.86), 1.0 + 0.45 * out, 0.2 * out)

    return dict(objs=ped + tj, animate=animate, still=0.0, plinth=True)


def icon_empty():
    """No trades yet: a cabinet whose drawer slides open to show it is empty, then closes. The cabinet
    never moves; the drawer front carries the plain teal pull."""
    root = empty("em_root")
    W, D, H = 2.0, 1.2, 0.66
    clay = mat("clay")
    dark = mat("clay_dark", rim=0.0)
    case = rbox("case", (W, D, H), 0.035, clay, loc=(0, 0, H / 2))
    hole = rbox("hole", (W - 0.2, D + 0.08, H - 0.16), 0.0, dark, loc=(0, -0.16, H / 2))
    engrave(case, hole)
    drawer = empty("drawer", parent=root)
    tw, td, th = W - 0.28, D - 0.2, H - 0.24
    tray = rbox("tray", (tw, td, th), 0.02, clay, loc=(0, -D / 2 + td / 2 + 0.02, 0.1 + th / 2))
    well = rbox("well", (tw - 0.14, td - 0.14, th), 0.0, dark, loc=(0, -D / 2 + td / 2 + 0.02, 0.1 + th / 2 + 0.06))
    engrave(tray, well)
    face = rbox("front", (W - 0.24, 0.07, H - 0.2), 0.022, clay, loc=(0, -D / 2 - 0.02, H / 2))
    pull = medallion("em_med", 0.11, 0.06, glyph=None)
    to_face(pull, "-Y")
    pull.location = (0.0, -D / 2 - 0.08, H / 2)
    moving = parts([tray, face, pull], drawer)
    allm = parts([case], root) + moving

    def animate(t):
        # slides open (eased), holds so the empty inside reads, slides shut with a soft settle
        drawer.location.y = -0.78 * (seg(t, 0.04, 0.4) - seg(t, 0.56, 0.94))

    return dict(objs=allm, animate=animate, still=0.45)


ICONS = {
    "trend": icon_trend,
    "meanrev": icon_meanrev,
    "hold": icon_hold,
    "coin-btc": icon_coin_btc,
    "coin-eth": icon_coin_eth,
    "coin-sol": icon_coin_sol,
    "gold": icon_gold,
    "coin-btc-face": icon_coin_btc_face,
    "coin-eth-face": icon_coin_eth_face,
    "coin-sol-face": icon_coin_sol_face,
    "gold-face": icon_gold_face,
    "live": icon_live,
    "warmup": icon_warmup,
    "win": icon_win,
    "behind": icon_behind,
    "paper": icon_paper,
    "empty": icon_empty,
}


# --------------------------------------------------------------------------- render


def world_xy_bounds(objs, animate, poses):
    xs, ys, zs = [], [], []
    for t in poses:
        animate(t)
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        for ob in objs:
            ev = ob.evaluated_get(dg)
            me = ev.to_mesh()
            mw = ev.matrix_world
            for v in me.vertices:
                p = mw @ v.co
                xs.append(p.x)
                ys.append(p.y)
                zs.append(p.z)
            ev.to_mesh_clear()
    return min(xs), max(xs), min(ys), max(ys), min(zs)


def base_slab(objs, animate, still):
    """Light theme (R10): every object stands on a thin white bevelled slab, aligned to the iso grid
    (long side along X), a margin wider than the object's footprint over the whole loop."""
    x0, x1, y0, y1, _ = world_xy_bounds(objs, animate, [still] + [i / 8 for i in range(8)])
    m = 0.42
    w, d = (x1 - x0) + 2 * m, (y1 - y0) + 2 * m
    w, d = max(w, 1.9), max(d, 1.35)
    if d > w:  # R10 slabs run long along the card plane
        w, d = d, w
    s = slab("BaseSlab", rrect_pts(w, d, 0.18), SLAB_H, 0.03, mat("clay"), bevel_res=2)
    s.location = ((x0 + x1) / 2, (y0 + y1) / 2, -SLAB_H / 2)
    animate(still)
    return s


def render_icon(name, args):
    clear_scene()
    _MATS.clear()
    t0 = time.time()
    cam, recv = setup_scene(args.size, args.frames, args.samples, args.device)
    if args.threads:
        bpy.context.scene.render.threads_mode = "FIXED"
        bpy.context.scene.render.threads = args.threads
    if not args.still_only:  # animation frames: faster denoise (stills keep HIGH)
        bpy.context.scene.cycles.denoising_quality = "BALANCED"
    spec = ICONS[name]()
    animate = spec["animate"]
    objs = list(spec["objs"])
    if light() and not spec.get("plinth"):
        objs.append(base_slab(objs, animate, spec.get("still", 0.0)))
    if light():  # the slab (or plinth) hovers over the shadow catcher: R10's soft drop shadow below it
        bpy.data.objects["Ground"].location.z = -(0.0 if spec.get("plinth") else SLAB_H) - LIGHT_LIFT
    if light():
        nl = bpy.data.collections["NoLines"]
        for ob in bpy.context.scene.objects:
            if ob.get("nolines") and ob.name not in nl.objects:
                nl.objects.link(ob)
    link_receivers(recv)
    print("[time] build %.1fs" % (time.time() - t0))
    if spec.get("samples", 0) > args.samples:
        bpy.context.scene.cycles.samples = spec["samples"]
    fit_camera(cam, objs, animate, spec.get("still", 0.0), args.work)
    if light():
        name = name + "-light"
    frames_dir = os.path.join(args.work, name + ("_still" if args.still_only else ""))
    os.makedirs(frames_dir, exist_ok=True)
    if not args.resume:
        for f in os.listdir(frames_dir):
            os.remove(os.path.join(frames_dir, f))
    else:  # drop frames from a different loop length
        for f in os.listdir(frames_dir):
            if f.startswith("f_") and int(f[2:6]) > args.frames:
                os.remove(os.path.join(frames_dir, f))
    sc = bpy.context.scene
    n = args.frames
    still_idx = int(round(spec.get("still", 0.0) * n)) % n
    todo = [still_idx] if args.still_only else list(range(n))
    if args.first:
        todo = list(range(min(args.first, n)))
    for i in todo:
        if args.resume and not args.still_only and os.path.exists(os.path.join(frames_dir, "f_%04d.png" % (i + 1))):
            continue
        animate(i / n)
        sc.frame_set(i + 1)
        bpy.context.view_layer.update()
        sc.render.filepath = os.path.join(frames_dir, "f_%04d.png" % (i + 1))
        t1 = time.time()
        bpy.ops.render.render(write_still=True)
        print("[time] frame %d %.1fs" % (i + 1, time.time() - t1))
    os.makedirs(args.out, exist_ok=True)
    still_src = os.path.join(frames_dir, "f_%04d.png" % (still_idx + 1))
    if not os.path.exists(still_src):
        return
    still_dst = os.path.join(args.work if args.lookdev else args.out, name + ".png")
    shutil.copyfile(still_src, still_dst)
    py = shutil.which("python") or shutil.which("python3")
    if py:  # same shadow clean-up and defringe as the WebP frames (encode_webp.clean)
        subprocess.run([py, os.path.join(HERE, "encode_webp.py"), still_dst, still_dst, "--png",
                        "--shadow-gain", str(SHADOW_GAIN_LIGHT if light() else SHADOW_GAIN_DARK)], check=False)
    if args.still_only or args.no_encode:
        return
    if not py:
        print("python not found; frames left in", frames_dir)
        return
    out = os.path.join(args.out, name + ".webp")
    fps = max(1, round(24 * n / 48))  # the loop is always 2.0 s: fewer frames play at a lower rate
    ENCODERS.append(subprocess.Popen([py, os.path.join(HERE, "encode_webp.py"), frames_dir, out,
                                      "--quality", str(args.quality), "--fps", str(fps),
                                      "--shadow-gain", str(SHADOW_GAIN_LIGHT if light() else SHADOW_GAIN_DARK)]))


ENCODERS = []


def main():
    args = parse_args()
    apply_theme(args.theme)
    names = [n for n in args.only.split(",") if n] or list(ICONS)
    for n in names:
        if n not in ICONS:
            raise SystemExit("unknown icon %s (have %s)" % (n, ", ".join(ICONS)))
    for n in names:
        print("=== building", n, flush=True)
        render_icon(n, args)
    for proc in ENCODERS:
        proc.wait()


if __name__ == "__main__":
    main()
