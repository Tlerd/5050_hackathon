"""Python copy of the organizer page's float clearance test (functions un/et/cn/ln of its JS bundle).
Lists the pairs that the page reports as "khe dao < g mm" and the exact (shapely) distance of each pair.
Usage: python tools/btc_clone.py de.json kq.json [g]"""
import json, math, sys
from shapely.geometry import Polygon
from shapely import STRtree

def seg_d2(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay; c = dx * dx + dy * dy
    if c == 0: return (px - ax) ** 2 + (py - ay) ** 2
    m = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / c))
    return (px - (ax + m * dx)) ** 2 + (py - (ay + m * dy)) ** 2

def et(p, a, b, c, d):
    e = 1e-9
    return (min(a[0], b[0]) - e <= p[0] <= max(a[0], b[0]) + e and min(a[1], b[1]) - e <= p[1] <= max(a[1], b[1]) + e
            and min(c[0], d[0]) - e <= p[0] <= max(c[0], d[0]) + e and min(c[1], d[1]) - e <= p[1] <= max(c[1], d[1]) + e)

def un(e, t, n, i):  # segments e-t and n-i "intersect" (float version used for non-integer polygons)
    k = 1e-5
    if (max(e[0], t[0]) < min(n[0], i[0]) - k or max(n[0], i[0]) < min(e[0], t[0]) - k or
            max(e[1], t[1]) < min(n[1], i[1]) - k or max(n[1], i[1]) < min(e[1], t[1]) - k):
        return False
    r, o = t[0] - e[0], t[1] - e[1]; a, c = i[0] - n[0], i[1] - n[1]; m = r * c - o * a
    if abs(m) > 1e-12:
        h = ((n[0] - e[0]) * o - (n[1] - e[1]) * r) / m
        f = ((n[0] - e[0]) * c - (n[1] - e[1]) * a) / m
        return -1e-9 <= f <= 1 + 1e-9 and -1e-9 <= h <= 1 + 1e-9
    return et(e, e, t, n, i) or et(t, e, t, n, i) or et(n, e, t, n, i) or et(i, e, t, n, i)  # parallel: bbox test only!

def centroid(p):
    t = n = i = 0.0
    for k in range(len(p)):
        r, o = p[k]; a, c = p[(k + 1) % len(p)]; m = r * c - a * o; t += m; n += (r + a) * m; i += (o + c) * m
    return (n / (3 * t), i / (3 * t))

def place(P, rot, x, y):
    g = centroid(P); R = max(math.hypot(a - g[0], b - g[1]) for a, b in P)
    ar = rot * math.pi / 180; co, si = math.cos(ar), math.sin(ar)
    return [(x + R + (a - g[0]) * co - (b - g[1]) * si, y + R + (a - g[0]) * si + (b - g[1]) * co) for a, b in P]

def page_polys(inp, kq):
    pc = {p["id"]: p["vertices"] for p in inp["pieces"] if "vertices" in p}
    sys.path.insert(0, __file__.rsplit("tools", 1)[0] + "tools")
    from kiem_btc import convert
    return [(m["piece_id"], m["set_id"], place(pc[m["piece_id"]], m["rotation"], m["x"], m["y"]))
            for m in convert(inp, kq)["placements"] if m["piece_id"] in pc]

def page_violation(e, t, g):
    n = max(0, g - 1e-6)
    ne, nt = len(e), len(t)
    for s in range(ne):
        for a in range(nt):
            if un(e[s], e[(s + 1) % ne], t[a], t[(a + 1) % nt]): return "segments 'intersect'"
    for s in range(ne):
        for a in range(nt):
            if math.sqrt(seg_d2(*e[s], *t[a], *t[(a + 1) % nt])) + 1e-10 < n or math.sqrt(seg_d2(*t[a], *e[s], *e[(s + 1) % ne])) + 1e-10 < n:
                return "distance < g"
    return None

if __name__ == "__main__":
    inp = json.load(open(sys.argv[1])); kq = json.load(open(sys.argv[2])); g = float(sys.argv[3]) if len(sys.argv) > 3 else 1.0
    pp = page_polys(inp, kq); sh = [Polygon(p) for _, _, p in pp]; tree = STRtree(sh); bad = []
    for i, q in enumerate(sh):
        for j in tree.query(q.buffer(g + 1)):
            if j > i:
                why = page_violation(pp[i][2], pp[j][2], g)
                if why: bad.append((pp[i][0], pp[i][1], pp[j][0], pp[j][1], why, round(q.distance(sh[j]), 4)))
    print(len(bad), "pairs flagged by the page logic:")
    for b in bad: print("  ", b)
