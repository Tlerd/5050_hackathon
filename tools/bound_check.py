"""Compare upper bounds on the set count with the sets a run reached (offline, light CPU).

Usage: python tools/bound_check.py TRACE.jsonl [--dir ITHackathon/train] [--limit N]
TRACE.jsonl: one JSON per line with "name" and "sets" (tools output of a batch run, e.g. results/z2_v4_trace_tune800.jsonl).
Bounds (n = number of sets, g = gap):
  pigeonhole : tools/giai_v4.py pigeonhole_ub (disk packing argument).
  area       : tools/giai_v4.py area_ub (every piece offset by g/2 stays disjoint and inside the sheet offset by g/2).
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "python"))
import giai_v4  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("trace")
    ap.add_argument("--dir", default=str(ROOT / "ITHackathon" / "train"))
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    rows = [json.loads(l) for l in Path(a.trace).read_text(encoding="utf-8").splitlines() if l.strip()]
    if a.limit:
        rows = rows[: a.limit]
    n = hit_p = hit_a = hit_m = 0
    gap_p = gap_a = gap_m = 0
    bad = []
    for r in rows:
        prob = json.loads((Path(a.dir) / f"{r['name']}.json").read_text(encoding="utf-8"))
        p = giai_v4.pigeonhole_ub(prob)
        ar = giai_v4.area_ub(prob)
        m = min(x for x in (p, ar) if x is not None)
        s = r["sets"]
        n += 1
        for name, b in (("p", p), ("a", ar), ("m", m)):
            if b is not None and s > b:
                bad.append((r["name"], name, s, b))
        hit_p += p is not None and s >= p
        hit_a += s >= ar
        hit_m += s >= m
        gap_p += (p - s) if p is not None else 0
        gap_a += ar - s
        gap_m += m - s
    print(f"files={n}")
    print(f"pigeonhole: reached on {hit_p}, mean gap {gap_p / n:.2f} sets")
    print(f"area      : reached on {hit_a}, mean gap {gap_a / n:.2f} sets")
    print(f"min(both) : reached on {hit_m}, mean gap {gap_m / n:.2f} sets")
    print("VIOLATIONS (achieved > bound):", bad if bad else "none")


if __name__ == "__main__":
    main()
