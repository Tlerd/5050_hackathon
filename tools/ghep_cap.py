"""Pair clustering (Elkeran 2013, EJOR 231(3)): join a concave piece with a copy of itself rotated 180 degrees.

make_pairs(problem) -> (paired_problem, info). Each pairable type with quantity q >= 2 becomes q // 2 pair pieces
(one polygon that contains both copies, at least GAP apart) plus q % 2 single pieces. expand(out, info) turns
every placed pair back into its two original pieces. The pair polygon is the morphological closing of the two
copies, so a gap >= GAP to the pair polygon means a gap >= GAP to each copy.
"""
import math
import time

from shapely import affinity
from shapely.geometry import LineString, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import nearest_points, unary_union

GAP = 1.0
GAP_IN = 1.002      # gap kept between the two copies inside a pair
MIN_GAIN = 0.05     # pair rectangle density must beat the single piece's by this much
MAX_SOLIDITY = 0.9  # only concave pieces


def _area(v):
    k = len(v)
    return sum(v[i][0] * v[(i + 1) % k][1] - v[(i + 1) % k][0] * v[i][1] for i in range(k)) / 2


def best_pair(verts, time_budget=1.5):
    """Return (rectangle density, B polygon) for the best 180-degree partner of A, or None."""
    a = Polygon(verts)
    c = a.centroid
    b0 = affinity.rotate(a, 180, origin=c)
    minx, miny, maxx, maxy = a.bounds
    diam = math.hypot(maxx - minx, maxy - miny)
    far = diam + 2 * GAP_IN + 1
    best = None
    t0 = time.time()
    n_dir = 72
    for i in range(n_dir):
        if time.time() - t0 > time_budget:
            break
        th = 2 * math.pi * i / n_dir
        ux, uy = math.cos(th), math.sin(th)
        for lat in (-0.25, 0.0, 0.25):
            ox, oy = -uy * lat * diam, ux * lat * diam

            def at(s):
                return affinity.translate(b0, ox + ux * s, oy + uy * s)

            def ok(s):
                return a.distance(at(s)) >= GAP_IN

            # Walk in from far until the first collision, then bisect between the last free and first blocked step.
            step = diam / 40
            s = far
            last_ok = None
            while s >= -far:
                if ok(s):
                    last_ok = s
                    s -= step
                else:
                    break
            if last_ok is None:
                continue
            lo, hi = last_ok, s
            if hi >= -far:
                for _ in range(12):
                    mid = 0.5 * (lo + hi)
                    if ok(mid):
                        lo = mid
                    else:
                        hi = mid
            b = at(lo)
            # Objective: area / minimum rotated rectangle, which suits a bottom-left sheet packer better than
            # the convex hull (measured: hull gain ~0, rectangle gain 4-12% on held-out concave pieces).
            dens = 2 * a.area / unary_union([a, b]).minimum_rotated_rectangle.area
            if best is None or dens > best[0]:
                best = (dens, b)
    return best


def _pair_polygon(a, b):
    r = 0.6 * GAP_IN
    p = unary_union([a, b]).buffer(r, join_style=2, mitre_limit=10).buffer(-r, join_style=2, mitre_limit=10)
    # A corner-to-corner contact is not bridged by the closing, so join the nearest points with a thin strip.
    bridge = LineString(nearest_points(a, b)).buffer(0.3)
    p = unary_union([p, a, b, bridge])
    if p.geom_type != "Polygon":
        return None
    p = orient(Polygon(p.exterior), 1.0).simplify(0.0)
    if not p.is_valid or not p.contains(a.buffer(-1e-6)) or not p.contains(b.buffer(-1e-6)):
        return None
    return p


def make_pairs(problem, time_budget=6.0):
    t0 = time.time()
    pieces, info = [], {}
    for pc in problem["pieces"]:
        q = pc["quantity"]
        if pc.get("radius") or q < 2 or time.time() - t0 > time_budget:
            pieces.append(pc)
            continue
        a = orient(Polygon(pc["vertices"]), 1.0)
        solidity = a.area / a.convex_hull.area
        rect_dens = a.area / a.minimum_rotated_rectangle.area
        if solidity > MAX_SOLIDITY:
            pieces.append(pc)
            continue
        bp = best_pair(pc["vertices"], time_budget=min(1.5, time_budget - (time.time() - t0)))
        if bp is None or bp[0] < rect_dens + MIN_GAIN:
            pieces.append(pc)
            continue
        b = bp[1]
        p = _pair_polygon(a, b)
        if p is None:
            pieces.append(pc)
            continue
        pv = [list(xy) for xy in p.exterior.coords[:-1]]
        pid = f"__pair__{pc['id']}"
        # B is A rotated 180 degrees and shifted; shapely keeps the vertex order of A.
        bv = [list(xy) for xy in b.exterior.coords[:-1]]
        info[pid] = {"id": pc["id"], "pair": pv, "a": [list(v) for v in pc["vertices"]], "b": bv}
        pieces.append({"id": pid, "quantity": q // 2, "vertices": pv})
        if q % 2:
            pieces.append({**pc, "quantity": q % 2})
    out = dict(problem)
    out["pieces"] = pieces
    return out, info


def _transform(src, dst):
    """Rigid transform (angle, tx, ty) that maps src vertex list onto dst vertex list (same order)."""
    n = len(src)
    sx = sum(p[0] for p in src) / n
    sy = sum(p[1] for p in src) / n
    dx = sum(p[0] for p in dst) / n
    dy = sum(p[1] for p in dst) / n
    num = den = 0.0
    for (ax, ay), (bx, by) in zip(src, dst):
        ax, ay, bx, by = ax - sx, ay - sy, bx - dx, by - dy
        num += ax * by - ay * bx
        den += ax * bx + ay * by
    ang = math.atan2(num, den)
    c, s = math.cos(ang), math.sin(ang)
    return c, s, dx - (c * sx - s * sy), dy - (s * sx + c * sy)


def expand(out, info):
    res = []
    for m in out["placements"]:
        d = info.get(str(m["piece_id"]))
        if d is None:
            res.append(m)
            continue
        c, s, tx, ty = _transform(d["pair"], m["vertices"])
        for key in ("a", "b"):
            v = [[c * x - s * y + tx, s * x + c * y + ty] for x, y in d[key]]
            res.append({"set_id": m["set_id"], "piece_id": d["id"], "vertices": v})
    return {**out, "placements": res}
