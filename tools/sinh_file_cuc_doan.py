"""Generate synthetic extreme test files (same JSON format as ITHackathon/train) for robustness checks.

Usage: python tools/sinh_file_cuc_doan.py [out_dir] [--seed 7]
Writes 36 files: circles, rectangles, huge pieces near the sheet height, tiny pieces, many-vertex shapes,
concave L / T shapes, thin strips and mixed sets. Every piece fits on the 6000 x 1500 sheet. Deterministic.
"""
import argparse
import json
import math
import random
from pathlib import Path

L, W = 6000, 1500


def ccw(pts):
    a = sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))
    return pts if a > 0 else pts[::-1]


def rect(w, h):
    return [[0, 0], [w, 0], [w, h], [0, h]]


def blob(r, n, rng, rough=0.25):
    # star-shaped polygon with n vertices around radius r (concave when rough > 0)
    pts = []
    for k in range(n):
        t = 2 * math.pi * k / n
        rr = r * (1 - rough * rng.random())
        pts.append([round(r + rr * math.cos(t), 3), round(r + rr * math.sin(t), 3)])
    return ccw(pts)


def lshape(a, b, t):
    return [[0, 0], [a, 0], [a, t], [t, t], [t, b], [0, b]]


def tshape(a, b, t):
    m = (a - t) / 2
    return [[m, 0], [m + t, 0], [m + t, b - t], [a, b - t], [a, b], [0, b], [0, b - t], [m, b - t]]


def tri(a, h, skew):
    return [[0, 0], [a, 0], [skew, h]]


def piece(pid, qty, **kw):
    d = {"id": f"piece{pid}", "quantity": qty}
    d.update(kw)
    return d


def make(rng):
    files = {}
    # 1. circles
    for i, r in enumerate([40, 75, 150, 300, 500, 740]):
        files[f"cd_tron_deu_{i}"] = [piece(0, rng.randint(1, 4), radius=r)]
    for i in range(4):
        files[f"cd_tron_tron_{i}"] = [piece(k, rng.randint(1, 3), radius=rng.choice([20, 35, 60, 90, 140, 220, 350]))
                                       for k in range(rng.randint(3, 7))]
    # 2. rectangles (dense tilings exist)
    for i in range(4):
        files[f"cd_chu_nhat_{i}"] = [piece(k, rng.randint(1, 4), vertices=rect(rng.randint(80, 700), rng.randint(60, 500)))
                                      for k in range(rng.randint(3, 8))]
    # 3. huge pieces near sheet height + small ones
    for i in range(4):
        big = [piece(0, 1, vertices=rect(rng.randint(200, 900), rng.choice([1450, 1480, 1495, 1499])))]
        small = [piece(k, rng.randint(2, 6), vertices=blob(rng.randint(20, 60), 12, rng)) for k in range(1, 4)]
        files[f"cd_rat_lon_{i}"] = big + small
    files["cd_rat_lon_cheo"] = [piece(0, 1, vertices=ccw([[0, 0], [1400, 0], [1500, 1400], [100, 1490]]))]
    # 4. tiny pieces only (many per set)
    for i in range(3):
        files[f"cd_rat_nho_{i}"] = [piece(k, rng.randint(5, 15), vertices=blob(rng.randint(5, 22), rng.randint(5, 10), rng))
                                     for k in range(rng.randint(3, 6))]
    # 5. many vertices
    for i in range(4):
        files[f"cd_nhieu_dinh_{i}"] = [piece(k, rng.randint(1, 3), vertices=blob(rng.randint(80, 350), 96, rng, 0.35))
                                        for k in range(rng.randint(4, 9))]
    # 6. concave L / T and triangles
    for i in range(4):
        ps = []
        for k in range(rng.randint(4, 8)):
            kind = rng.choice(["L", "T", "tri"])
            a, b = rng.randint(150, 700), rng.randint(150, 700)
            t = rng.randint(30, min(a, b) // 3)
            v = lshape(a, b, t) if kind == "L" else tshape(a, b, t) if kind == "T" else tri(a, b, rng.randint(0, a))
            ps.append(piece(k, rng.randint(1, 4), vertices=ccw(v)))
        files[f"cd_lom_{i}"] = ps
    # 7. thin strips
    for i in range(2):
        files[f"cd_dai_mong_{i}"] = [piece(k, rng.randint(1, 4), vertices=rect(rng.randint(1200, 5900), rng.randint(8, 40)))
                                      for k in range(rng.randint(2, 5))]
    # 8. mixed: circles + polygons + big
    for i in range(4):
        ps = [piece(0, rng.randint(1, 3), radius=rng.randint(30, 250))]
        ps += [piece(k, rng.randint(1, 4), vertices=blob(rng.randint(60, 400), rng.randint(6, 60), rng))
               for k in range(1, rng.randint(4, 9))]
        files[f"cd_tron_hon_{i}"] = ps
    return files


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out_dir", nargs="?", default="tests/cuc_doan")
    ap.add_argument("--seed", type=int, default=7)
    a = ap.parse_args()
    out = Path(a.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    files = make(random.Random(a.seed))
    for name, pieces in files.items():
        (out / f"{name}.json").write_text(json.dumps({"L": L, "W": W, "pieces": pieces}), encoding="utf-8")
    print(len(files), "files ->", out)


if __name__ == "__main__":
    main()
