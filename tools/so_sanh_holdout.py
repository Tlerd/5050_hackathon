"""Compare a v4 run on the 200 held-out files with the hybrid baseline (results/hybrid_eval_log.jsonl).

Usage: python tools/so_sanh_holdout.py results/v4_holdout200.txt
"""
import json
import sys
from pathlib import Path

base = {}
for line in open("results/hybrid_eval_log.jsonl", encoding="utf-8"):
    r = json.loads(line)
    base[Path(r["file"]).stem] = r
rows = {}
for line in open(sys.argv[1], encoding="utf-8"):
    p = line.split()
    if len(p) < 6 or p[0] != "v4":
        continue
    rows[p[1]] = {"sets": int(p[2]), "valid": p[3] == "True", "util": float(p[4]), "sec": float(p[5]),
                  "src": "lattice" if "nguon: lattice" in line else "rust"}
common = [k for k in rows if k in base]
n = len(common)
better = [k for k in common if rows[k]["sets"] > base[k]["sets"]]
worse = [k for k in common if rows[k]["sets"] < base[k]["sets"]]
secs = sorted(rows[k]["sec"] for k in common)
mean_new = sum(rows[k]["util"] for k in common) / n
mean_old = sum(base[k]["util"] for k in common) / n
print(f"files {n} | valid {sum(rows[k]['valid'] for k in common)}/{n}")
print(f"mean util v4 {mean_new:.4%} | hybrid {mean_old:.4%} | delta {100 * (mean_new - mean_old):+.2f} pp")
print(f"sets: better {len(better)} | same {n - len(better) - len(worse)} | worse {len(worse)}")
print(f"sec: mean {sum(secs) / n:.1f} | median {secs[n // 2]:.1f} | p95 {secs[int(0.95 * n) - 1]:.1f} | max {secs[-1]:.1f}")
print(f"hybrid sec mean {sum(base[k]['sec'] for k in common) / n:.1f}")
print("lattice used:", sum(rows[k]["src"] == "lattice" for k in common))
print("better:", [(k, base[k]["sets"], rows[k]["sets"]) for k in better][:20])
print("worse:", [(k, base[k]["sets"], rows[k]["sets"]) for k in worse][:40])
