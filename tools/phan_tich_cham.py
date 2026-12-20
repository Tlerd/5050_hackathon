"""Slow vs fast files: extra shape features. Usage: python tools/phan_tich_cham.py TRACE.jsonl [SLOW_S=45] [FAST_S=15]
Slow = time of the last gain > SLOW_S; fast = <= FAST_S. Compares medians of geometry features (no file names used)."""
import json, math, statistics as st, sys
from pathlib import Path
from shapely.geometry import Polygon
R = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
R = [r for r in R if r["valid"] and r["trace"]]
SL = float(sys.argv[2]) if len(sys.argv) > 2 else 45
FA = float(sys.argv[3]) if len(sys.argv) > 3 else 15


def feats(r):
    p = json.loads(Path(f"ITHackathon/train/{r['name']}.json").read_text(encoding="utf-8"))
    L, W = p["L"], p["W"]; ar = []; asp = []; conv = []; thin = []; q = []; circ = 0
    for pc in p["pieces"]:
        n = pc.get("quantity", 1)
        if "radius" in pc:
            a = math.pi * pc["radius"] ** 2; asp.append(1.0); conv.append(1.0); thin.append(1.0); circ += 1
        else:
            g = Polygon(pc["vertices"]); a = g.area; conv.append(a / g.convex_hull.area)
            x0, y0, x1, y1 = g.bounds; w, h = x1 - x0, y1 - y0
            asp.append(max(w, h) / max(1e-9, min(w, h)))
            rr = g.minimum_rotated_rectangle; xs = list(rr.exterior.coords)
            e1 = math.dist(xs[0], xs[1]); e2 = math.dist(xs[1], xs[2]); thin.append(min(e1, e2) / max(e1, e2))
        ar.append(a); q.append(n)
    tot = sum(a * n for a, n in zip(ar, q)); pieces = sum(q)
    big = max(ar)
    wa = lambda v: sum(x * a * n for x, a, n in zip(v, ar, q)) / tot  # area-weighted mean
    free_sets = (1 - r["sets"] * tot / (L * W)) * L * W / tot  # free area in units of one set
    return {"sets": r["sets"], "pieces_per_set": pieces, "types": len(ar), "set_area_share": tot / (L * W),
            "dens": r["sets"] * tot / (L * W), "free_in_sets": free_sets,
            "aspect_w": wa(asp), "thin_w": wa(thin), "convex_w": wa(conv), "min_convex": min(conv),
            "big_share": big * 1.0 / tot, "small_frac": sum(n for a, n in zip(ar, q) if a < 0.1 * big) / pieces,
            "area_cv": st.pstdev(ar) / st.mean(ar), "circle_types": circ, "t_last": r["trace"][-1][2], "t12": r["trace"][0][2],
            "n_gains": len(r["trace"]) - 1}


rows = [dict(feats(r), name=r["name"]) for r in R]
slow = [x for x in rows if x["t_last"] > SL]; fast = [x for x in rows if x["t_last"] <= FA]
print(f"files {len(rows)} slow(>{SL:.0f}s) {len(slow)} fast(<={FA:.0f}s) {len(fast)}")
print(f"{'feature':14s}{'slow med':>10}{'fast med':>10}{'all med':>10}  slow/fast")
for k in ("sets", "pieces_per_set", "types", "set_area_share", "dens", "free_in_sets", "aspect_w", "thin_w", "convex_w",
          "min_convex", "big_share", "small_frac", "area_cv", "n_gains"):
    a, b, c = (st.median(x[k] for x in g) for g in (slow, fast, rows))
    print(f"{k:14s}{a:10.3f}{b:10.3f}{c:10.3f}  {a / b if b else float('nan'):.2f}")
json.dump(rows, open("results/z3_features_slow.json", "w"))
