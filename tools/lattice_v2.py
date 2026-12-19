"""Lattice solver: pack k sets tightly into a "tile", then repeat the tile on a staggered 2D lattice.

The lattice steps (dx, dy) and the row shift sx are found by bisection on the true geometric distance between
tile copies (not their bounding boxes), so neighbouring tiles may interlock. The leftover strips on the right and
on the top are then filled by the normal Rust solver. The best valid layout is written.

Usage: python tools/lattice_v2.py IN.json OUT.json [--budget 80] [--fill-seconds 10]
Env: XEP_BIN = path of the Rust solver (default rust/target/release/xep_rust[.exe]).
Pure local computation, no network.
"""
import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from shapely.geometry import Point, Polygon
from shapely import STRtree

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
from kiem_tra import validate_layout  # noqa: E402

BIN = os.environ.get("XEP_BIN") or str(ROOT / "rust" / "target" / "release" / ("xep_rust.exe" if os.name == "nt" else "xep_rust"))
G_CHECK = 1.002   # distance that tile copies must keep (judge needs >= 1.0)
G_SHEET = 1.003   # gap used by the Rust solver


def run_rust(problem, mode="default", time_limit=None, safety=1.0, extra_env=None):
    with tempfile.TemporaryDirectory() as td:
        a, b = Path(td) / "in.json", Path(td) / "out.json"
        a.write_text(json.dumps(problem), encoding="utf-8")
        cmd = [BIN, str(a), str(b), "--mode", mode, "--threads", "1"]
        if time_limit:
            cmd += ["--time-limit", f"{time_limit:.2f}", "--safety-margin", f"{safety:.2f}"]
        env = dict(os.environ, XEP_NO_GRID="1", **(extra_env or {}))
        subprocess.run(cmd, capture_output=True, text=True, env=env)
        return json.loads(b.read_text(encoding="utf-8")) if b.exists() else {"placements": []}


def sheet(problem, L, W):
    return {"L": L, "W": W, "pieces": problem["pieces"]}


def sets_of(out):
    d = {}
    for p in out["placements"]:
        d.setdefault(p["set_id"], []).append(p)
    return d


def radius_map(problem):
    return {pc["id"]: pc.get("radius") for pc in problem["pieces"]}


def geom(p, rad):
    if "center" in p:
        return Point(p["center"]), rad[p["piece_id"]]
    return Polygon(p["vertices"]), None


def bbox_of(pls, rad):
    xs, ys = [], []
    for p in pls:
        if "center" in p:
            r = rad[p["piece_id"]]
            xs += [p["center"][0] - r, p["center"][0] + r]
            ys += [p["center"][1] - r, p["center"][1] + r]
        else:
            xs += [v[0] for v in p["vertices"]]
            ys += [v[1] for v in p["vertices"]]
    return min(xs), min(ys), max(xs), max(ys)


def moved(p, dx, dy, sid):
    q = {"set_id": sid, "piece_id": p["piece_id"]}
    if "center" in p:
        q["center"] = [p["center"][0] + dx, p["center"][1] + dy]
    else:
        q["vertices"] = [[x + dx, y + dy] for x, y in p["vertices"]]
    return q


class Tile:
    """k sets normalised so that their bounding box starts at (0, 0)."""

    def __init__(self, pls, rad, k):
        x0, y0, x1, y1 = bbox_of(pls, rad)
        local = {s: i for i, s in enumerate(sorted({p["set_id"] for p in pls}))}
        self.pls = [moved(p, -x0, -y0, local[p["set_id"]]) for p in pls]
        self.w, self.h, self.k = x1 - x0, y1 - y0, k
        self.g = [geom(p, rad) for p in self.pls]
        self.tree = STRtree([g.buffer(r) if r else g for g, r in self.g])

    def min_dist(self, dx, dy):
        # smallest gap between the tile and a copy of it moved by (dx, dy)
        best = math.inf
        for g, r in self.g:
            gm = translate(g, dx, dy)
            q = gm.buffer(r) if r else gm
            for j in self.tree.query(q.buffer(G_CHECK + 1.0)):
                h, rh = self.g[j]
                d = gm.distance(h) - (r or 0.0) - (rh or 0.0)
                if d < best:
                    best = d
                    if best < G_CHECK:
                        return best
        return best


def translate(g, dx, dy):
    from shapely.affinity import translate as tr
    return tr(g, dx, dy)


def bisect_min(ok, lo, hi, iters=15):
    # smallest value in [lo, hi] with ok(value) true; assumes ok(hi) is true
    for _ in range(iters):
        mid = 0.5 * (lo + hi)
        if ok(mid):
            hi = mid
        else:
            lo = mid
    return hi


def lattice_for(tile, L, W):
    """Best staggered lattice for one tile: returns (count, dx, dy, sx)."""
    w, h = tile.w, tile.h
    dx = bisect_min(lambda d: tile.min_dist(d, 0) >= G_CHECK and tile.min_dist(2 * d, 0) >= G_CHECK, 0.0, w + G_CHECK + 0.01)
    best = (0, dx, h + G_CHECK + 0.01, 0.0)
    ks = (-1, 0, 1) if dx > 0.5 * w else (-2, -1, 0, 1, 2)
    for frac in (0.0, 0.5, 0.25, 0.75, 1 / 3, 2 / 3):
        sx = frac * dx

        def ok(dy):
            for row, shift in ((1, sx), (1, -sx), (2, 0.0)):
                for k in ks:
                    if tile.min_dist(shift + k * dx, row * dy) < G_CHECK:
                        return False
            return True

        top = h + G_CHECK + 0.01
        if 2 * h + G_CHECK > W:
            dy = top  # only one row fits: the row step does not matter
        elif not ok(top):
            continue
        else:
            dy = bisect_min(ok, 0.0, top)
        count = 0
        j = 0
        while j * dy + h <= W + 1e-9:
            off = sx if j % 2 else 0.0
            if off + w <= L:
                count += int((L - off - w) // dx) + 1
            j += 1
        count *= tile.k
        if count > best[0]:
            best = (count, dx, dy, sx)
    return best


def build_tiles(problem, budget_end):
    """Tiles of k = 1 and 2 sets for several strip heights (Rust default mode, bisection on length)."""
    L, W = problem.get("L", 6000), problem.get("W", 1500)
    rad = radius_map(problem)
    area = sum((math.pi * pc["radius"] ** 2 if pc.get("radius") else Polygon(pc["vertices"]).area) * pc["quantity"]
               for pc in problem["pieces"])
    s = math.sqrt(area / 0.75)
    dmax = 0.0
    for pc in problem["pieces"]:
        if pc.get("radius"):
            dmax = max(dmax, 2 * pc["radius"])
        else:
            xs = [v[0] for v in pc["vertices"]]; ys = [v[1] for v in pc["vertices"]]
            dmax = max(dmax, math.hypot(max(xs) - min(xs), max(ys) - min(ys)))
    heights = sorted({min(W, max(1.0, round(f * s, 1))) for f in (0.5, 0.7, 1.0, 1.4, 2.0)}
                     | {round(W / r, 1) for r in (1, 2, 3, 4, 6, 8)})

    def one(job):
        h0, k = job
        if time.time() > budget_end:
            return None
        hi = min(float(L), 3.0 * k * area / h0 + dmax + 10.0)
        if len(sets_of(run_rust(sheet(problem, hi, h0), time_limit=3.0))) < k:
            if hi >= L or len(sets_of(run_rust(sheet(problem, L, h0), time_limit=3.0))) < k:
                return None
            hi = float(L)
        lo = 1.0
        best = None
        for _ in range(12):
            if time.time() > budget_end:
                break
            mid = 0.5 * (lo + hi)
            out = run_rust(sheet(problem, mid, h0), time_limit=3.0)
            if len(sets_of(out)) >= k:
                hi, best = mid, out
            else:
                lo = mid
        if best is None:
            best = run_rust(sheet(problem, hi, h0), time_limit=3.0)
        ss = sets_of(best)
        if len(ss) < k:
            return None
        keys = sorted(ss)[:k]
        return Tile([p for key in keys for p in ss[key]], rad, k)

    jobs = [(h0, k) for h0 in heights for k in (1, 2)]
    with ThreadPoolExecutor(max_workers=max(1, (os.cpu_count() or 2) // 2)) as ex:
        tiles = [t for t in ex.map(one, jobs) if t is not None]
    return tiles


def layout_from(tile, dx, dy, sx, L, W):
    pls, sid, j = [], 0, 0
    used_x = used_y = 0.0
    while j * dy + tile.h <= W + 1e-9:
        off = sx if j % 2 else 0.0
        i = 0
        while off + i * dx + tile.w <= L + 1e-9:
            x, y = off + i * dx, j * dy
            for p in tile.pls:
                pls.append(moved(p, x, y, sid + p["set_id"]))
            sid += tile.k
            used_x, used_y = max(used_x, x + tile.w), max(used_y, y + tile.h)
            i += 1
        j += 1
    return pls, sid, used_x, used_y


def fill(problem, pls, sid, x0, y0, x1, y1, seconds):
    # fill the empty rectangle [x0, x1] x [y0, y1] with the Rust deep solver
    if x1 - x0 < 5 or y1 - y0 < 5 or seconds < 0.5:
        return pls, sid
    out = run_rust(sheet(problem, x1 - x0, y1 - y0), "deep", seconds, 0.5)
    for k, key in enumerate(sorted(sets_of(out))):
        for p in sets_of(out)[key]:
            pls.append(moved(p, x0, y0, sid + k))
    return pls, sid + len(sets_of(out))


def solve(problem, budget=80.0, fill_seconds=10.0):
    t0 = time.time()
    L, W = problem.get("L", 6000), problem.get("W", 1500)
    tiles = build_tiles(problem, t0 + budget * 0.5)
    # rank tiles by their bounding-box density and keep the best few (the lattice search is the slow part)
    tiles.sort(key=lambda t: -t.k / ((t.w + G_CHECK) * (t.h + G_CHECK)))
    cands = []
    for t in tiles[:6]:
        c, dx, dy, sx = lattice_for(t, L, W)
        if c:
            cands.append((c, t, dx, dy, sx))
    cands.sort(key=lambda c: -c[0])
    for c, t, dx, dy, sx in cands[:3]:
        pls, sid, ux, uy = layout_from(t, dx, dy, sx, L, W)
        if not validate_layout(problem, {"placements": pls})["valid"]:
            continue
        left = budget - (time.time() - t0)
        pls, sid = fill(problem, pls, sid, ux + G_SHEET, 0.0, L, W, min(fill_seconds, left / 2))
        left = budget - (time.time() - t0)
        pls, sid = fill(problem, pls, sid, 0.0, uy + G_SHEET, ux, W, min(fill_seconds, left / 2))
        res = validate_layout(problem, {"placements": pls})
        if res["valid"]:
            return {"placements": pls}, res, (t.w, t.h, t.k, dx, dy, sx, c)
    return {"placements": []}, None, None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("inp")
    ap.add_argument("out")
    ap.add_argument("--budget", type=float, default=80.0)
    ap.add_argument("--fill-seconds", type=float, default=10.0)
    a = ap.parse_args()
    problem = json.loads(Path(a.inp).read_text(encoding="utf-8"))
    t0 = time.time()
    out, res, info = solve(problem, a.budget, a.fill_seconds)
    Path(a.out).write_text(json.dumps(out), encoding="utf-8")
    if res:
        print(f"lattice sets={res['sets']} util={res['util']:.4f} sec={time.time() - t0:.1f} tile={info}")
    else:
        print(f"lattice none sec={time.time() - t0:.1f}")


if __name__ == "__main__":
    main()
