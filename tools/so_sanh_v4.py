"""Compare a run log with a base run log (both in the run_v4_list.sh format), file by file.

Usage: python tools/so_sanh_v4.py results/v4_holdout200.txt results/NEW.txt
"""
import sys


def load(path):
    rows = {}
    for line in open(path, encoding="utf-8"):
        p = line.split()
        if len(p) >= 6 and p[0] == "v4":
            rows[p[1]] = {"sets": int(p[2]), "valid": p[3] == "True", "util": float(p[4]), "sec": float(p[5])}
    return rows


base, new = load(sys.argv[1]), load(sys.argv[2])
common = [k for k in new if k in base]
n = len(common)
better = [k for k in common if new[k]["sets"] > base[k]["sets"]]
worse = [k for k in common if new[k]["sets"] < base[k]["sets"]]
mb = sum(base[k]["util"] for k in common) / n
mn = sum(new[k]["util"] for k in common) / n
secs = [new[k]["sec"] for k in common]
print(f"files {n} | valid {sum(new[k]['valid'] for k in common)}/{n}")
print(f"mean util new {mn:.4%} | base {mb:.4%} | delta {100 * (mn - mb):+.2f} pp")
print(f"sets: better {len(better)} | same {n - len(better) - len(worse)} | worse {len(worse)}"
      f" | total sets {sum(new[k]['sets'] for k in common)} vs {sum(base[k]['sets'] for k in common)}")
print(f"sec: mean {sum(secs) / n:.1f} | max {max(secs):.1f}")
print("better:", [(k, base[k]["sets"], new[k]["sets"]) for k in better])
print("worse:", [(k, base[k]["sets"], new[k]["sets"]) for k in worse])
