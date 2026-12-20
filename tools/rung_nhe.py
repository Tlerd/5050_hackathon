"""Rotate every placed polygon by a tiny, different angle about its centroid (default 1e-5 .. 2e-5 degrees).
Why: the organizer page treats two edges with |cross product| <= 1e-12 (exactly parallel) as intersecting when their
bounding boxes overlap, so same-type pieces with the same rotation give false "khe dao" violations.
Each piece gets its own angle (golden-ratio spread), because pieces whose index differs by a multiple of 6 got
the same angle in the old k % 6 scheme and stayed parallel. Pieces near the sheet border are moved EDGE_MARGIN
inside: the page rebuilds polygons from rotation/x/y and can push a piece sitting on the border outside the frame.
Usage: python tools/rung_nhe.py de.json kq.json kq_rung.json [step_deg]   (check afterwards with kiem_tra.py)"""
import json, math, sys

EDGE_MARGIN = 1e-4  # mm

def centroid(p):
    t = n = i = 0.0
    for k in range(len(p)):
        r, o = p[k]; a, c = p[(k + 1) % len(p)]; m = r * c - a * o; t += m; n += (r + a) * m; i += (o + c) * m
    return (n / (3 * t), i / (3 * t)) if t else (p[0][0], p[0][1])

def main():
    de = json.load(open(sys.argv[1])); L, W = de.get("L", 6000), de.get("W", 1500)
    kq = json.load(open(sys.argv[2])); step = float(sys.argv[4]) if len(sys.argv) > 4 else 1e-5
    for k, m in enumerate(kq["placements"]):
        if "vertices" not in m: continue
        d = math.radians(step * (1 + (k * 0.6180339887498949) % 1)); c, s = math.cos(d), math.sin(d); cx, cy = centroid(m["vertices"])
        v = [[cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c] for x, y in m["vertices"]]
        # keep the piece inside the sheet (pieces that touch an edge would stick out by ~1e-6 after the turn)
        x0, x1 = min(a for a, _ in v), max(a for a, _ in v); y0, y1 = min(b for _, b in v), max(b for _, b in v)
        dx = max(0.0, EDGE_MARGIN - x0) - max(0.0, x1 - (L - EDGE_MARGIN)); dy = max(0.0, EDGE_MARGIN - y0) - max(0.0, y1 - (W - EDGE_MARGIN))
        m["vertices"] = [[a + dx, b + dy] for a, b in v]
    json.dump(kq, open(sys.argv[3], "w"))

main()
