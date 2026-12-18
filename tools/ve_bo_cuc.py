# Render a layout to a PNG at an exact, uniform scale (px per mm). No crop, no stretch.
# Usage: python tools/ve_bo_cuc.py <input.json> <layout.json> <out.png> [px_per_mm=0.5]
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

SS = 4  # supersampling factor, then downscale to the exact size
PALETTE = ["#4e79a7", "#f28e2b", "#59a14f", "#e15759", "#76b7b2", "#edc948",
           "#b07aa1", "#ff9da7", "#9c755f", "#86bcb6", "#d37295", "#8cd17d"]


def render(problem, layout, px_per_mm=0.5):
    L, W = problem.get("L", 6000), problem.get("W", 1500)
    width, height = round(L * px_per_mm), round(W * px_per_mm)
    s = px_per_mm * SS
    im = Image.new("RGB", (width * SS, height * SS), "white")
    d = ImageDraw.Draw(im)
    types = {p["id"]: i for i, p in enumerate(problem["pieces"])}
    for m in layout["placements"]:
        col = PALETTE[types.get(m["piece_id"], 0) % len(PALETTE)]
        if "vertices" in m:
            pts = [(x * s, y * s) for x, y in m["vertices"]]
            d.polygon(pts, fill=col, outline="#222222")
        else:
            (cx, cy), r = m["center"], next(p["radius"] for p in problem["pieces"] if p["id"] == m["piece_id"])
            d.ellipse([(cx - r) * s, (cy - r) * s, (cx + r) * s, (cy + r) * s], fill=col, outline="#222222")
    d.rectangle([0, 0, width * SS - 1, height * SS - 1], outline="#000000", width=SS)
    return im.resize((width, height), Image.LANCZOS)


if __name__ == "__main__":
    problem = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    layout = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
    scale = float(sys.argv[4]) if len(sys.argv) > 4 else 0.5
    img = render(problem, layout, scale)
    img.save(sys.argv[3])
    print(f"{sys.argv[3]}: {img.size[0]}x{img.size[1]} px, {scale} px/mm")
