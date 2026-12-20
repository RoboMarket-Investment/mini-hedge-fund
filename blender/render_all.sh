#!/usr/bin/env bash
# Rebuild every icon in both themes: 48-frame animated WebP (alpha, loop 0) + a high-sample still PNG.
# Dark = R09 language (<name>.webp/.png); light = R10 language (<name>-light.webp/.png).
# Usage: blender/render_all.sh [icon,icon,...]
#   BLENDER=/path/to/blender  DEVICE=ONEAPI|CUDA|OPTIX|HIP|METAL|CPU  SAMPLES=24  STILL_SAMPLES=128
#   THEMES="dark light"  (light frames use LIGHT_SAMPLES=16: flat white clay denoises cleanly)
set -euo pipefail
cd "$(dirname "$0")/.."

BLENDER="${BLENDER:-C:/Program Files/Blender Foundation/Blender 5.3/blender.exe}"
DEVICE="${DEVICE:-CPU}"
SAMPLES="${SAMPLES:-24}"
LIGHT_SAMPLES="${LIGHT_SAMPLES:-16}"
STILL_SAMPLES="${STILL_SAMPLES:-128}"
THEMES="${THEMES:-dark light}"
ONLY="${1:-}"
args=(--frames 48 --size 256 --device "$DEVICE")
[ -n "$ONLY" ] && args+=(--only "$ONLY")

for theme in $THEMES; do
  s="$SAMPLES"; [ "$theme" = light ] && s="$LIGHT_SAMPLES"
  # 1) animation: PNG sequence -> animated WebP (encode_webp.py: libwebp q80 + alpha, <= 250 KB)
  "$BLENDER" -b --factory-startup -P blender/make_icons.py -- "${args[@]}" --theme "$theme" --samples "$s"
  # 2) reduced-motion still: the chosen frame again at higher samples -> <name>.png / <name>-light.png
  "$BLENDER" -b --factory-startup -P blender/make_icons.py -- "${args[@]}" --theme "$theme" --samples "$STILL_SAMPLES" --still-only
done
# 3) checks: seamless loop per icon, then the shipped files, then motion strips for critics
for d in blender/build/*/; do
  case "$d" in *_still/) continue ;; esac
  printf '%-22s ' "$(basename "$d")"; python blender/compose.py loopcheck "$d"
done
node cook/harness/check-icons.mjs || true
python blender/strip.py --all
node cook/harness/iconsheet.mjs --animated
