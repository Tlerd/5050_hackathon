"""Geometry features per input file (no file names, hashes or sizes of files). Usage: python tools/dac_trung.py OUT.jsonl FILE...
Features: set_area, n_pieces (per set), n_types, est_sets (area bound), convexity (area-weighted area / hull area),
big_ratio (largest piece bbox area / sheet), max_dim_ratio, circle_frac, mean_vertices, perim_ratio (perimeter^2/area mean)."""
import json, math, sys
from pathlib import Path
from shapely.geometry import Polygon


def feats(p):
    L, W = p.get("L", 6000), p.get("W", 1500)
    tot_a = tot_h = tot_q = 0.0
    big = 0.0; maxdim = 0.0; circ_a = 0.0; verts = 0; per = 0.0
    for pc in p["pieces"]:
        q = pc.get("quantity", 1)
        if "radius" in pc:
            r = pc["radius"]; a = h = math.pi * r * r; bb = (2 * r) ** 2; md = 2 * r; circ_a += a * q; pr = 2 * math.pi * r; vc = 0
        else:
            g = Polygon(pc["vertices"]); a = g.area; h = g.convex_hull.area
            x0, y0, x1, y1 = g.bounds; bb = (x1 - x0) * (y1 - y0); md = max(x1 - x0, y1 - y0); pr = g.length; vc = len(pc["vertices"])
        tot_a += a * q; tot_h += h * q; tot_q += q; verts += vc * q; per += pr * pr / a * q
        big = max(big, bb); maxdim = max(maxdim, md)
    return {"set_area": tot_a, "n_pieces": tot_q, "n_types": len(p["pieces"]), "est_sets": L * W / tot_a,
            "convexity": tot_a / tot_h, "big_ratio": big / (L * W), "max_dim_ratio": maxdim / min(L, W),
            "circle_frac": circ_a / tot_a, "mean_vertices": verts / tot_q, "compact": per / tot_q}


def main():
    with open(sys.argv[1], "w", encoding="utf-8") as fo:
        for f in sys.argv[2:]:
            d = feats(json.loads(Path(f).read_text(encoding="utf-8")))
            d["name"] = Path(f).stem
            fo.write(json.dumps(d) + "\n")


if __name__ == "__main__":
    main()
