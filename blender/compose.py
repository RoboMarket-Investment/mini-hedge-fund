"""Look-dev helpers (plain Python + Pillow, not Blender).

  python blender/compose.py onbg  in.png out.png [--scale 2]
      composite a transparent render onto the R09 card colour (#1a1a1a)
  python blender/compose.py sheet out.png a.png b.png ...
      grid of renders on #1a1a1a cards with the R09 crop as the first cell
  python blender/compose.py loopcheck frames_dir
      mean abs difference between consecutive frames and between last->first
"""

import os
import sys

from PIL import Image, ImageChops, ImageDraw, ImageStat

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
REF = os.path.join(ROOT, "cook", "refs", "R09-icon-zoom.png")
CARD = (26, 26, 26, 255)


def onbg(src, scale=1):
    im = Image.open(src).convert("RGBA")
    bg = Image.new("RGBA", im.size, CARD)
    out = Image.alpha_composite(bg, im)
    if scale != 1:
        out = out.resize((im.width * scale, im.height * scale), Image.LANCZOS)
    return out


def sheet(out, paths, cell=300, cols=5):
    cells = [("R09", Image.open(REF).convert("RGBA").resize((cell, cell), Image.LANCZOS))]
    for p in paths:
        cells.append((os.path.splitext(os.path.basename(p))[0],
                      onbg(p).resize((cell, cell), Image.LANCZOS)))
    rows = (len(cells) + cols - 1) // cols
    W, H = cols * (cell + 12) + 12, rows * (cell + 34) + 12
    canvas = Image.new("RGBA", (W, H), (13, 13, 13, 255))
    d = ImageDraw.Draw(canvas)
    for i, (name, im) in enumerate(cells):
        x = 12 + (i % cols) * (cell + 12)
        y = 12 + (i // cols) * (cell + 34)
        canvas.paste(im, (x, y))
        d.text((x + 4, y + cell + 6), name, fill=(150, 150, 150, 255))
    canvas.convert("RGB").save(out, quality=92)


def loopcheck(frames_dir):
    fs = sorted(f for f in os.listdir(frames_dir) if f.endswith(".png"))
    ims = [Image.open(os.path.join(frames_dir, f)).convert("RGBA") for f in fs]

    def diff(a, b):
        return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 4

    steps = [diff(ims[i], ims[i + 1]) for i in range(len(ims) - 1)]
    wrap = diff(ims[-1], ims[0])
    print("frames=%d max_step=%.3f mean_step=%.3f wrap(last->first)=%.3f"
          % (len(ims), max(steps), sum(steps) / len(steps), wrap))
    return wrap, steps


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "onbg":
        scale = int(sys.argv[sys.argv.index("--scale") + 1]) if "--scale" in sys.argv else 1
        onbg(sys.argv[2], scale).convert("RGB").save(sys.argv[3])
    elif cmd == "sheet":
        sheet(sys.argv[2], sys.argv[3:])
    elif cmd == "loopcheck":
        loopcheck(sys.argv[2])
