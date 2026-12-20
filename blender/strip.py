"""Motion strips of the animated WebP icons, so critics can judge motion from one still.

  python blender/strip.py in.webp out.png [n=8]
      n frames of one WebP, evenly spaced in TIME, side by side on its card colour
  python blender/strip.py --all [--n 6] [--dir hedgefund/static/assets/icons] [--out cook/compare/icons]
      every animated icon -> <out>/motion_<name>.png (dark icons on the R09 card #1a1a1a,
      <name>-light icons on the R10 tile #eef3f3), each cell labelled with its time in the loop

Frames are picked by time, not by index: libwebp merges identical consecutive frames into one longer
frame, so frame k is not at k/48 of the loop.
"""
import argparse
import glob
import os

from PIL import Image, ImageDraw, ImageSequence

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DARK = (26, 26, 26, 255)      # R09 card
LIGHT = (238, 243, 243, 255)  # R10 tile (#e8eeee to #f3f6f6)


def anmf_durations(src):
    """Frame durations (ms) straight from the WebP container's ANMF chunks (Pillow does not always
    report them per frame)."""
    b = open(src, "rb").read()
    out, o = [], 12
    while o + 8 <= len(b):
        cid, size = b[o:o + 4], int.from_bytes(b[o + 4:o + 8], "little")
        if cid == b"ANMF":
            out.append(int.from_bytes(b[o + 8 + 12:o + 8 + 15], "little"))
        o += 8 + size + (size & 1)
    return out


def timeline(src):
    """[(start_ms, duration_ms, RGBA frame)] and the loop length in ms."""
    im = Image.open(src)
    durs = anmf_durations(src)
    out, t = [], 0
    for k, fr in enumerate(ImageSequence.Iterator(im)):
        d = durs[k] if k < len(durs) else (fr.info.get("duration") or 42)
        out.append((t, d, fr.convert("RGBA")))
        t += d
    return out, t


def frame_at(frames, ms):
    for start, d, fr in frames:
        if start <= ms < start + d:
            return fr
    return frames[-1][2]


def strip(src, out, n=6, bg=None, label=True):
    frames, total = timeline(src)
    bg = bg or (LIGHT if src.endswith("-light.webp") else DARK)
    w, h = frames[0][2].size
    pad, lab = 6, (18 if label else 0)
    sheet = Image.new("RGBA", (n * w + (n + 1) * pad, h + 2 * pad + lab), bg)
    d = ImageDraw.Draw(sheet)
    ink = (120, 130, 132, 255) if bg == LIGHT else (150, 150, 150, 255)
    for i in range(n):
        ms = total * i / n
        cell = Image.new("RGBA", (w, h), bg)
        cell.alpha_composite(frame_at(frames, ms))
        x = pad + i * (w + pad)
        sheet.paste(cell, (x, pad))
        if label:
            d.text((x + 4, pad + h + 3), "%.2f s" % (ms / 1000.0), fill=ink)
    sheet.convert("RGB").save(out)
    return len(frames), total


def main():
    p = argparse.ArgumentParser()
    p.add_argument("src", nargs="?")
    p.add_argument("out", nargs="?")
    p.add_argument("n_pos", nargs="?", type=int)
    p.add_argument("--all", action="store_true")
    p.add_argument("--n", type=int, default=6)
    p.add_argument("--dir", default=os.path.join(ROOT, "hedgefund", "static", "assets", "icons"))
    p.add_argument("--out", dest="out_dir", default=os.path.join(ROOT, "cook", "compare", "icons"))
    a = p.parse_args()
    if a.all:
        os.makedirs(a.out_dir, exist_ok=True)
        for src in sorted(glob.glob(os.path.join(a.dir, "*.webp"))):
            name = os.path.splitext(os.path.basename(src))[0]
            dst = os.path.join(a.out_dir, "motion_%s.png" % name)
            k, total = strip(src, dst, a.n)
            print("%-22s frames=%d loop=%dms -> %s" % (name, k, total, dst.replace(os.sep, "/")))
        return
    if not (a.src and a.out):
        p.error("give in.webp out.png [n], or --all")
    k, total = strip(a.src, a.out, a.n_pos or 8, label=False)
    print(k, "frames; loop", total, "ms")


if __name__ == "__main__":
    main()
