# Blender icon set

Every icon in `hedgefund/static/assets/icons/` is modelled, lit and animated in Blender by
`make_icons.py`. Nothing is hand drawn: all geometry is built in code (bevel modifiers, exact
booleans for engravings, 2D curves extruded into slabs, lathed profiles, glyphs made from
real meshes). The style target is the R09 reference (`cook/refs/R09-icon-zoom.png`).

## Requirements

- Blender 5.3.0 (tested with the 2026-11-10 build, `C:/Program Files/Blender Foundation/Blender 5.3/blender.exe`)
- Python 3 on PATH with Pillow built against libwebp (tested: Pillow on CPython 3.14, libwebp 1.6.0);
  `encode_webp.py` writes the animated WebP and `compose.py` / `strip.py` are look-dev helpers
- ffmpeg 8.1 (optional: frame strips and side-by-sides)

## Re-render

```bash
blender/render_all.sh                         # every icon: animation + still + checks
blender/render_all.sh trend,coin-btc          # just these
DEVICE=ONEAPI blender/render_all.sh           # Cycles on an Intel Arc GPU (CUDA/OPTIX/HIP/METAL work too)
```

One icon by hand:

```bash
"C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" -b --factory-startup \
  -P blender/make_icons.py -- --only trend --frames 48 --size 256 --samples 24
```

Flags: `--only a,b` `--frames 48` `--size 256` `--samples 24` `--still-only` (render the
reduced-motion still into the icon folder) `--lookdev` (put that still in `blender/build/`
instead) `--device CPU|ONEAPI|CUDA|OPTIX|HIP|METAL` `--quality 80`
`--no-encode` (keep the PNG frames only) `--first N` (debug: first N frames) `--threads N`
`--theme dark|light` (light writes `<name>-light.webp/.png`, see "Light theme" below).

Output per icon: `<name>.webp` (animated, alpha, loop forever, 48 rendered frames at 24 fps = 2.0 s;
libwebp merges identical consecutive frames, such as the holds in trend's draw-on, into one longer
frame, so the ANMF count can be below 48 while the loop length stays 2.0 s; lossy q80 RGB,
alpha_quality 60 to 90 chosen to fit 250 KB) and `<name>.png` (the still frame at
96 to 128 samples, used for `prefers-reduced-motion`). PNG frames land in `blender/build/<name>/`
(git-ignored scratch).

Why not `ffmpeg -c:v libwebp_anim`: ffmpeg's wrapper cannot set libwebp's `alpha_quality`, so the
soft shadow's alpha plane is always lossless. Measured on `trend`: 508 KB and 11 minutes per icon.
`encode_webp.py` drives the same libwebp through Pillow, softens and edge-fades the shadow-catcher
alpha (otherwise the faint sky-occlusion haze ends in a visible square on the card), and steps
`alpha_quality` down only until the file fits the budget. ffprobe cannot decode animated WebP
(it reports "image data not found"), so `cook/harness/check-icons.mjs` and the container parse
are the verification: VP8X animation + alpha flags, ANIM loop 0, 48 ANMF frames at 42 ms.

In a page, serve both so reduced motion gets the still:

```html
<picture>
  <source srcset="assets/icons/trend.webp" type="image/webp" media="(prefers-reduced-motion: no-preference)">
  <img src="assets/icons/trend.png" width="112" height="112" alt="">
</picture>
```

## Icons

| name | subject | loop |
|------|---------|------|
| trend | three rising bars (a still staircase) on a plinth, teal chart arrow whose tail rests on the plinth | the arrow draws itself up the steps; as its tip lands, the top step lights (a teal tile springs open on it); the arrow wipes into its tip and the tile closes |
| behind | the same plinth with bars stepping down, the same teal arrow falling | same loop, downward: the arrow steps down and the lowest step lights (direction carries the meaning, one accent) |
| meanrev | half-pipe block on a plinth with an engraved centre mark, teal wheel with an upright white mean line | rests on the mark, rolls up the right wall (off the mean), is released with zero speed at the top, rolls back through the centre with a damped swing and settles on the mark |
| hold | safe, door on the card plane, engraved door groove, hinges, lever handle on a round boss | the safe never moves: the teal dial is turned right, left, right (net zero), then the handle clicks a quarter turn with a small overshoot, holds, returns |
| coin-btc / coin-eth / coin-sol | slate coin on edge (card plane), thin crisp rim, shallow engraved ring, raised teal glyph | no spin: the coin tilts 10 deg toward the viewer and back while a matte glint crosses its face at an even pace (light theme: a pale-teal sheen, white on white would not show) |
| gold | trapezoid ingot in the set's slate, long axis on the card plane, muted ochre assay stamp in the top recess | the ingot stays put; a glint sweeps along it and over the stamp |
| live | small monitor on a plinth, turned 24 deg toward the viewer, matte teal screen with a white heartbeat trace | patient-monitor sweep: a round head redraws the trace left to right, the oldest part wipes ahead of it (seamless by construction), no glow |
| coin-btc-face / coin-eth-face / coin-sol-face | legible coin for 40-56 px: face turned to 18 deg off the camera and tipped back 14 deg, crisp raised slate rim, matte teal field, bold white glyph at 55% of the face diameter (Segoe UI Black for U+20BF, heavier SOL bars) | rest, then a 10 deg tilt out and back (no spin) while a matte glint band crosses the face at an even pace (light theme: a pale-teal sheen on the white rim) |
| gold-face | the face-coin disc and rim with a muted ochre field and a bold white "Au" | same 10 deg tilt + glint as the face coins |
| warmup | hourglass with square caps and thick posts, frosted slate-tint bulbs, opaque matte teal sand, hung on axle pins in a still stand (base + two uprights) | sand drains into the lower bulb at an even pace, then the glass turns over on its axle inside the stand (the stand never moves) |
| win | chunky trophy on a square plinth, raised teal star wrapped onto the cup (its own accent, no check) | trophy and plinth still: the star pops off the cup (springs out, 1.45x), turns one point (72 deg, same outline) and settles back |
| paper | lanyard ID card (R09 composition, CR80 proportions) with engraved note lines and the teal check | the lanyard loop stays still; the badge and its clip swing from the clip pivot in the card plane, a nudged damped pendulum at rest before the loop ends |
| empty | cabinet with one drawer, plain teal pull on the drawer front | the cabinet never moves: the drawer slides open, holds so its empty inside reads, slides shut |

Glyphs come from real outlines: the Bitcoin sign is U+20BF from Segoe UI Bold (fallback: Arial Bold
"B") extruded as a text object and tilted 14 deg like the logo; ETH is the official mark's kite and
chevron (SVG coordinates, 256 x 417) with a raised centre ridge so the two facets shade apart; SOL is
the official three bars with the logo's end cut (offset 0.75 x bar height) and alternating lean.

Motion rule (r10): every loop is ONE readable mechanism (a part turns, slides, lifts, fills or a glint
sweeps) on a still body or slab; nothing floats, bobs or wobbles as a whole, and no full spins. Each loop
is timed so the six critic frames (0, 1/6 ... 5/6 of the loop) show six different states of that mechanism,
eased (smoother-step, or a small back-out overshoot for a click), seamless at the wrap.

## Shared rig (why it looks like R09)

One `setup_scene()` is used for every icon, so angle, light, material and shadow match. Numbers were
measured on `cook/refs/R09-icon-zoom.png`.

- Camera: one locked orthographic camera, 48 deg yaw, 35.26 deg elevation. R09's CR80 card shows 258 px
  of face width per 200 px of edge height and its long edge drops at 32 deg; this rig reproduces both,
  and shows the card's +X thickness as a dark slab on the right.
- Card plane: every object turns its main face to -Y (the viewer's left) with its long axis along X
  (receding down-right), as R09's card does. Round objects put their accent on that side.
- Framing by optical mass: a 96 px, 4-sample pre-render measures the still's silhouette coverage and
  the camera zooms until it covers 22% of the frame (R09 crop: 20%), capped so no frame of the loop
  uses more than 86% of the width or height.
- Light ("toon" clay): radiance = albedo x (0.45 flat emission + 0.165 sky x visibility + key/pi x cos).
  The key (1.42) comes from the front-left, so the -Y face renders at exactly its albedo, the top at
  about 0.81 and the +X thickness at 0.615 (R09: face 142, top and right thickness 105-124). The flat
  term keeps large faces one value with little occlusion gradient.
- Rim line: each material lightens toward white and adds emission where an inside-AO edge mask
  (0.026 units, only_local) meets a key-facing factor, so convex edges facing the light get R09's
  thin bright line while silhouettes stay dark. Parts that touch are kept as separate objects so
  buried surfaces do not light each other.
- Bevels: 0.02 to 0.035 units with 2 to 3 segments (about 1 to 2% of the object), harden normals.
- Palette (sampled from R09): clay #8ea2a5, light clay #aec3c6, engraved #71858a, strap #a9afb1,
  one matte accent teal #219b97 (roughness 0.85, no emission glow, no gloss), white glyph #f4f7f7;
  gold's stamp is a muted ochre #a38a5a at the teal's luminance. No coral, no saturated body colour.
- Engravings are booleans 0.008 to 0.016 deep, so they read as flat printed tone like R09's lines.
- Shadow: the ground is a Cycles shadow catcher. The key light does not reach it (light linking); a
  soft overhead light that reaches only the ground gives a contact shadow straight below each icon,
  and `encode_webp.py` halves it, so there is no offset blob and no halo on dark cards.
- Engine: Cycles, `Standard` view transform (hex values land on screen as authored), adaptive
  sampling and OpenImageDenoise. Animations at 24 samples, stills at 128.

## Look-dev helpers

```bash
"$BLENDER" -b --factory-startup -P blender/make_icons.py -- --still-only --lookdev --samples 32
python blender/compose.py sheet cook/compare/icons/sheet.jpg blender/build/*.png   # R09 + every still
python blender/compose.py onbg blender/build/paper.png out.png --scale 2          # on the #1a1a1a card
python blender/compose.py loopcheck blender/build/trend                            # seam check
python blender/strip.py hedgefund/static/assets/icons/trend.webp strip.png 8        # 8 frames of the WebP (by time)
node cook/harness/iconsheet.mjs --animated                                         # cook/harness/iconsheet.html
```

## Light theme (R10)

`--theme light` renders every icon again in the R10 language (`cook/refs/R10*.png`), same camera rig:

- white clay #f4f6f6, deep teal #1f5a5e for the focal parts, white glyphs, no rim light;
- thin grey (#97a2a4, 1.15 px) Freestyle outlines on silhouettes, borders, creases (crease angle 162 deg, so
  bevel steps draw; bevels are 0.45x as wide in light so the steps merge into one line) and material
  boundaries; small white glyphs on teal (coin-face glyphs, the Au, the heartbeat) are left unoutlined;
- light from above (tops brightest): flat term 0.86 for camera rays only, small sky 0.06, key 0.36 at 10 deg.
  The flat term is camera-only because a white emissive slab otherwise lights the shadow catcher, which then
  catches light (a white haze) instead of the shadow;
- every object without its own plinth stands on a thin (0.12) white bevelled slab sized to its footprint over
  the whole loop; slab or plinth hovers 0.14 over the shadow catcher, and a ground-only contact light gives
  R10's soft drop shadow (encoded at gain 0.24, dark icons 0.5).

Motion strips for critics: `python blender/strip.py --all` writes `cook/compare/icons/motion_<name>.png`
(6 frames evenly spaced in time, dark icons on #1a1a1a, light on #eef3f3).

Render cost note: Cycles' OpenImageDenoise at HIGH quality is most of a 256 px frame here (profiled: 16 samples
HIGH 8 s vs 1 s undenoised); animation frames use BALANCED denoise, stills keep HIGH.

## Market coins

`make_coins.py` renders the four coins of the Markets section: a silver mark like the Buy & hold column, a
rim that leans toward the coin's own colour, a tinted field and a reeded edge. Each coin has its own turn, lean and
roll (`POSE`). It writes `hedgefund/static/assets/coins/<name>.webp` (one still each, both themes use it) and prints
where the coin's axis sits in its crop; `COIN_AXIS` in app.js uses that to centre each coin over its figures:

```bash
blender -b --factory-startup -P blender/make_coins.py -- --size 720 --samples 128 --device OPTIX   # or CPU
```

## Robots

`make_robots.py` renders the two robots of the Strategies section, one body with two jobs: the trend follower
holds a rising arrow, the dip buyer a coin, and each shows its rule as a line on its chest screen. Both share
the hero pillars' teal and silver and the coins' lighting. It writes a still per theme to
`hedgefund/static/assets/robots/` (`trend.webp`, `trend-light.webp`, `meanrev.webp`, `meanrev-light.webp`), all
cropped to one frame so the robots stand on the same line at the same scale.

```bash
blender -b --factory-startup -P blender/make_robots.py -- --size 1000 --samples 192   # CPU, or --device OPTIX
```
