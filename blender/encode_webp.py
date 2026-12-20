"""Encode a rendered PNG sequence into the shipped animated WebP (alpha, loop forever).

  python blender/encode_webp.py <frames_dir> <out.webp> [--fps 24] [--quality 80] [--budget-kb 250]
  python blender/encode_webp.py <in.png> <out.png> --png      (same shadow clean-up for the still)

Why not plain `ffmpeg -c:v libwebp_anim`: ffmpeg's wrapper cannot set libwebp's alpha_quality, so
the alpha plane (the soft contact shadow) is always stored lossless. Measured on `trend`: 508 KB and
11 minutes for 48 frames, twice the budget. This script uses the same libwebp (through Pillow's
WebPAnimEncoder binding) with:

1. shadow clean-up: the shadow-catcher pixels (pure black RGB, partial alpha) are blurred a little,
   alpha below 5/255 is dropped (invisible on a #1a1a1a card), the shadow fades out toward the frame
   edge (otherwise the faint sky-occlusion haze ends in a visible square on the card) and the rest is
   quantised in steps of 3, so the soft shadow compresses without banding;
2. lossy RGB at --quality, alpha_quality stepped down from 90 only until the file fits --budget-kb.

ffmpeg/ffprobe remain the verification tools (frame count, alpha pixel format).
"""

import argparse
import glob
import os
import sys

from PIL import Image, ImageChops, ImageFilter


_FADE = {}


def edge_fade(size, frac=0.2):
    """L mask: 255 in the middle, smoothly 0 at the image border (keeps the shadow off the frame edge)."""
    if size not in _FADE:
        w, h = size
        m = Image.new("L", size)
        px = m.load()
        rw, rh = frac * w, frac * h
        for y in range(h):
            fy = min(1.0, min(y + 0.5, h - y - 0.5) / rh)
            for x in range(w):
                fx = min(1.0, min(x + 0.5, w - x - 0.5) / rw)
                f = fx * fy
                px[x, y] = int(255 * f * f * (3 - 2 * f) + 0.5)
        _FADE[size] = m
    return _FADE[size]


SHADOW_GAIN = 0.5  # R09 has only a faint contact darkening: the rendered contact shadow at half strength


def clean(im, gain=SHADOW_GAIN):
    """Shadow-catcher pixels (black RGB, partial alpha): soften, halve (SHADOW_GAIN), drop the
    invisible haze, fade toward the frame edge so no hard rectangle shows on the card, quantise lightly."""
    r, g, b, a = im.split()
    lum = Image.merge("RGB", (r, g, b)).convert("L")
    shadow = lum.point(lambda v: 255 if v < 3 else 0)
    soft = a.filter(ImageFilter.GaussianBlur(1.2)).point(lambda v: int(v * gain + 0.5))
    soft = ImageChops.multiply(soft, edge_fade(im.size))
    soft = soft.point(lambda v: 0 if v < 5 else min(255, (v // 3) * 3))
    return Image.merge("RGBA", (r, g, b, Image.composite(soft, a, shadow)))


def encode(frames, out, fps, quality, alpha_quality, method=6):
    frames[0].save(out, "WEBP", save_all=True, append_images=frames[1:], duration=round(1000 / fps),
                   loop=0, quality=quality, alpha_quality=alpha_quality, method=method,
                   lossless=False, allow_mixed=False, kmax=24)
    return os.path.getsize(out)


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("frames_dir")
    p.add_argument("out")
    p.add_argument("--fps", type=int, default=24)
    p.add_argument("--quality", type=int, default=80)
    p.add_argument("--budget-kb", type=int, default=250)
    p.add_argument("--png", action="store_true", help="clean a still PNG in place (frames_dir = the png)")
    p.add_argument("--shadow-gain", type=float, default=SHADOW_GAIN,
                   help="contact shadow strength (light theme icons use a stronger, R10-like shadow)")
    a = p.parse_args(argv)
    if a.png:
        clean(Image.open(a.frames_dir).convert("RGBA"), a.shadow_gain).save(a.out, optimize=True)
        print("cleaned", a.out)
        return
    files = sorted(glob.glob(os.path.join(a.frames_dir, "f_*.png")))
    if not files:
        sys.exit("no frames in %s" % a.frames_dir)
    frames = [clean(Image.open(f).convert("RGBA"), a.shadow_gain) for f in files]
    for aq in (90, 80, 70, 60, 50, 40):
        size = encode(frames, a.out, a.fps, a.quality, aq)
        if size <= a.budget_kb * 1000:
            break
    print("%s frames=%d q=%d alpha_q=%d size=%.1fKB" % (os.path.basename(a.out), len(frames), a.quality, aq,
                                                       size / 1000))


if __name__ == "__main__":
    main()
