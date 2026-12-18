"""v4 solver: run the Rust + Sparrow solver and the lattice solver side by side, keep the better valid layout.

Usage: python tools/giai_v4.py IN.json OUT.json
Env (all optional):
  XEP_BIN          Rust solver path (default rust/target/release/xep_rust[.exe], or ./xep_rust next to this file)
  XEP_CONFIG       Rust config (default results/v4_config.json, or ./config.json next to this file)
  XEP_TIME_LIMIT   total seconds the Rust solver may use (default 85); XEP_SAFETY margin (default 3)
  XEP_LATTICE      0 = never run the lattice solver, 1 = always, unset = by rule (estimated sets >= LATTICE_MIN_SETS)
  XEP_SEP_THREADS  threads of the Rust n+1 search (0 = auto)
  XEP_TWO_TIER     0 = off, 1 = on, unset = on only when the file has circles
No network is used.
"""
import json
import math
import os
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "python"))
sys.path.insert(0, str(HERE / "python"))
from kiem_tra import validate_layout  # noqa: E402
import lattice_v2  # noqa: E402

LATTICE_MIN_SETS = 150  # measured: the lattice won only at >= 251 estimated sets and lost at 105 and 124


def first_existing(*paths):
    for p in paths:
        if p and Path(p).exists():
            return str(p)
    return str(paths[-1])


def est_sets(problem):
    area = 0.0
    for pc in problem["pieces"]:
        if pc.get("radius"):
            r = pc["radius"]
            a, per = math.pi * r * r, 2 * math.pi * r
        else:
            v = pc["vertices"]
            k = len(v)
            a = abs(sum(v[i][0] * v[(i + 1) % k][1] - v[(i + 1) % k][0] * v[i][1] for i in range(k))) / 2
            per = sum(math.dist(v[i], v[(i + 1) % k]) for i in range(k))
        area += pc["quantity"] * (a + per / 2 + math.pi / 4)
    return problem.get("L", 6000) * problem.get("W", 1500) / area


def main():
    inp, outp = sys.argv[1], sys.argv[2]
    t0 = time.time()
    problem = json.loads(Path(inp).read_text(encoding="utf-8"))
    exe = "xep_rust.exe" if os.name == "nt" else "xep_rust"
    binp = os.environ.get("XEP_BIN") or first_existing(HERE / exe, ROOT / "rust" / "target" / "release" / exe)
    cfg = os.environ.get("XEP_CONFIG") or first_existing(HERE / "config.json", ROOT / "results" / "v4_config.json")
    tl = float(os.environ.get("XEP_TIME_LIMIT", "85"))
    safety = float(os.environ.get("XEP_SAFETY", "3"))
    lattice_v2.BIN = binp

    flag = os.environ.get("XEP_LATTICE")
    use_lattice = flag == "1" or (flag is None and est_sets(problem) >= LATTICE_MIN_SETS)

    results = {}

    def lattice_job():
        budget = max(5.0, min(45.0, tl - safety - 10.0))
        out, res, _ = lattice_v2.solve(problem, budget=budget, fill_seconds=min(10.0, budget / 4))
        if res and res["valid"]:
            results["lattice"] = (res["sets"], out)

    th = threading.Thread(target=lattice_job) if use_lattice else None
    if th:
        th.start()
    with tempfile.TemporaryDirectory() as td:
        rout = Path(td) / "rust.json"
        # Two-tier starts (separate large items first) helped only on files with circles (+2 sets on 3/3 seeds
        # for mixed circles, noise elsewhere), so they are switched on only there. XEP_TWO_TIER=0/1 overrides.
        tt_flag = os.environ.get("XEP_TWO_TIER")
        has_circle = any(pc.get("radius") for pc in problem["pieces"])
        if tt_flag == "1" or (tt_flag is None and has_circle):
            c = json.loads(Path(cfg).read_text(encoding="utf-8"))
            c.setdefault("sparrow_sep", {})["two_tier_every"] = 3
            cfg = str(Path(td) / "cfg_tt.json")
            Path(cfg).write_text(json.dumps(c), encoding="utf-8")
        subprocess.run([binp, inp, str(rout), "--mode", "deep", "--config", cfg,
                        "--time-limit", str(tl - (time.time() - t0)), "--safety-margin", str(safety)],
                       capture_output=True, text=True)
        if rout.exists():
            out = json.loads(rout.read_text(encoding="utf-8"))
            res = validate_layout(problem, out)
            if res["valid"]:
                results["rust"] = (res["sets"], out)
    if th:
        th.join()
    if not results:
        best_name, best = "none", {"placements": []}
    else:
        best_name = max(results, key=lambda k: (results[k][0], k == "rust"))
        best = results[best_name][1]
    Path(outp).write_text(json.dumps(best), encoding="utf-8")
    print("So bo xep duoc:", len({p["set_id"] for p in best["placements"]}),
          "| nguon:", best_name, "|", {k: v[0] for k, v in results.items()}, f"| {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
