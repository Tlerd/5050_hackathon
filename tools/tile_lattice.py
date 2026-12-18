"""Tile-lattice experiment: pack ONE set tightly, replicate it on a lattice, fill the border.

Run from the repository root:
    python tools/tile_lattice.py ITHackathon/train/set_000000.json [--fill-seconds 8] [--rows 1 2 3 4]

Steps
  1. For each row count k, the sheet height is split into k rows (gap 1 mm). The Rust packer finds the
     shortest box (width w, height h) that still holds one full set (bisection on w, default mode).
  2. Tiles are replicated on a grid with a 1.01 mm gap: cols = floor((L + g) / (w + g)), sets = cols * k.
  3. The leftover strip on the right is filled by the Rust deep packer (hybrid) as a separate sheet.
  4. The merged layout is judged by python/kiem_tra.py. The area ceiling n_max is printed.
Only the Rust binary and the judge are used. Nothing is written into ITHackathon/.
"""
import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
from kiem_tra import validate_layout  # noqa: E402

RUST = ROOT / "rust" / "target" / "release" / ("xep_rust.exe" if os.name == "nt" else "xep_rust")
GAP = 1.01  # a hair above the 1 mm rule so rounding never breaks it


def run_rust(problem, mode, time_limit=None, safety=3.0):
    with tempfile.TemporaryDirectory() as td:
        a, b = Path(td) / "in.json", Path(td) / "out.json"
        a.write_text(json.dumps(problem), encoding="utf-8")
        cmd = [str(RUST), str(a), str(b), "--mode", mode]
        if time_limit:
            cmd += ["--time-limit", str(time_limit), "--safety-margin", str(safety)]
        subprocess.run(cmd, capture_output=True, text=True)
        return json.loads(b.read_text(encoding="utf-8")) if b.exists() else {"placements": []}


def n_sets(out):
    return len({p["set_id"] for p in out["placements"]})


def with_sheet(problem, L, W, qty=None):
    p = {"L": L, "W": W, "pieces": []}
    for pc in problem["pieces"]:
        c = dict(pc)
        if qty is not None:
            c["quantity"] = qty
        p["pieces"].append(c)
    return p


def shifted(placement, dx, dy, set_id):
    q = {"set_id": set_id, "piece_id": placement["piece_id"]}
    if "vertices" in placement:
        q["vertices"] = [[x + dx, y + dy] for x, y in placement["vertices"]]
    if "center" in placement:
        q["center"] = [placement["center"][0] + dx, placement["center"][1] + dy]
    return q


def bbox(placements):
    xs, ys = [], []
    for p in placements:
        if "vertices" in p:
            xs += [v[0] for v in p["vertices"]]
            ys += [v[1] for v in p["vertices"]]
        else:
            r = p["_r"]
            xs += [p["center"][0] - r, p["center"][0] + r]
            ys += [p["center"][1] - r, p["center"][1] + r]
    return min(xs), min(ys), max(xs), max(ys)


def attach_radius(problem, placements):
    rad = {pc["id"]: pc.get("radius") for pc in problem["pieces"]}
    for p in placements:
        if "center" in p:
            p["_r"] = rad[p["piece_id"]]


def area_ceiling(problem, g=1.0):
    total = 0.0
    for pc in problem["pieces"]:
        if "radius" in pc and pc["radius"]:
            r = pc["radius"]
            a, per = math.pi * r * r, 2 * math.pi * r
        else:
            v = pc["vertices"]
            a = abs(sum(v[i][0] * v[(i + 1) % len(v)][1] - v[(i + 1) % len(v)][0] * v[i][1] for i in range(len(v)))) / 2
            per = sum(math.dist(v[i], v[(i + 1) % len(v)]) for i in range(len(v)))
        total += pc["quantity"] * (a + per * g / 2 + math.pi * g * g / 16)
    return math.floor(problem.get("L", 6000) * problem.get("W", 1500) / total)


def one_set_tile(problem, rows):
    """Shortest box w x h (h = sheet height split into `rows`) that holds one set. Returns (w, h, placements) or None."""
    L, W = problem.get("L", 6000), problem.get("W", 1500)
    h = (W - (rows - 1) * GAP) / rows
    one = with_sheet(problem, L, h, qty=None)
    lo, hi = 1.0, L
    best = None
    out = run_rust(with_sheet(problem, hi, h), "default")
    if n_sets(out) < 1:
        return None
    best = out
    for _ in range(14):  # bisection on the width
        mid = (lo + hi) / 2
        out = run_rust(with_sheet(problem, mid, h), "default")
        if n_sets(out) >= 1:
            hi, best = mid, out
        else:
            lo = mid
    pls = [p for p in best["placements"] if p["set_id"] == min(q["set_id"] for q in best["placements"])]
    attach_radius(problem, pls)
    x0, y0, x1, y1 = bbox(pls)
    return x1 - x0, y1 - y0, x0, y0, pls, h


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input")
    ap.add_argument("--rows", type=int, nargs="*", default=[1, 2, 3, 4])
    ap.add_argument("--fill-seconds", type=float, default=8.0)
    ap.add_argument("--save", default="")
    a = ap.parse_args()
    problem = json.loads(Path(a.input).read_text(encoding="utf-8"))
    L, W = problem.get("L", 6000), problem.get("W", 1500)
    print(f"file={a.input}  n_max (area ceiling) = {area_ceiling(problem)}")

    t0 = time.time()
    best = None
    for k in a.rows:
        tile = one_set_tile(problem, k)
        if tile is None:
            print(f"  rows={k}: one set does not fit in height {(W-(k-1)*GAP)/k:.0f}")
            continue
        w, hh, x0, y0, pls, h = tile
        cols = int((L + GAP) // (w + GAP))
        count = cols * k
        print(f"  rows={k}: tile {w:.1f} x {hh:.1f} mm -> {cols} cols x {k} rows = {count} sets")
        if best is None or count > best[0]:
            best = (count, k, cols, w, hh, x0, y0, pls)
    if best is None:
        print("no tile found")
        return
    count, k, cols, w, hh, x0, y0, pls = best
    t_tile = time.time() - t0
    placements = []
    sid = 0
    row_h = (W - (k - 1) * GAP) / k
    for r in range(k):
        for c in range(cols):
            dx = c * (w + GAP) - x0
            dy = r * (row_h + GAP) - y0
            for p in pls:
                placements.append(shifted(p, dx, dy, sid))
            sid += 1
    res = validate_layout(problem, {"placements": placements})
    print(f"TILING ONLY: sets={res['sets']} valid={res['valid']} util={res['util']:.4f} time={t_tile:.1f}s (best rows={k})")

    # border fill: leftover strip at the right edge
    used = cols * (w + GAP)
    strip = L - used
    t1 = time.time()
    extra = 0
    if strip > 50:
        fill_prob = with_sheet(problem, strip - 0.5, W)
        out = run_rust(fill_prob, "deep", a.fill_seconds, 0.5)
        extra = n_sets(out)
        base_x = used + 0.2
        ids = sorted({p["set_id"] for p in out["placements"]})
        remap = {s: sid + i for i, s in enumerate(ids)}
        for p in out["placements"]:
            placements.append(shifted(p, base_x, 0.0, remap[p["set_id"]]))
    res2 = validate_layout(problem, {"placements": placements})
    t_fill = time.time() - t1
    print(f"AFTER BORDER FILL (strip {strip:.0f} mm, +{extra} sets): sets={res2['sets']} valid={res2['valid']} "
          f"util={res2['util']:.4f} time={t_tile + t_fill:.1f}s")
    if res2["errors"]:
        print("errors:", res2["errors"][:3])
    if a.save:
        Path(a.save).write_text(json.dumps({"placements": placements}), encoding="utf-8")


if __name__ == "__main__":
    main()
