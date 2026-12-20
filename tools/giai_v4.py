"""v4 solver: run the Rust + Sparrow solver and the lattice solver side by side, keep the better valid layout.

Usage: python tools/giai_v4.py IN.json OUT.json
Env (all optional):
  XEP_BIN          Rust solver path (default rust/target/release/xep_rust[.exe], or ./xep_rust next to this file)
  XEP_CONFIG       Rust config (default results/v4_config.json, or ./config.json next to this file)
  XEP_TIME_LIMIT   total seconds the Rust solver may use (default 85); XEP_SAFETY margin (default 3)
  XEP_LATTICE      0 = never run the lattice solver, 1 = always, unset = by rule (estimated sets >= LATTICE_MIN_SETS)
  XEP_SEP_THREADS  threads of the Rust n+1 search (0 = auto)
  XEP_TWO_TIER     0 = off, 1 = on, unset = on only when the file has circles
  XEP_UPPER_BOUND  0 = do not pass the pigeonhole upper bound to Rust (default: pass it)
  XEP_PAIR         1 = pair concave pieces with their 180-degree copy before the Rust run (tools/ghep_cap.py)
  XEP_SWAP         1 = swap move in the Rust n+1 search (off: noise level)
  XEP_EXACT_CIRCLE 0/1 = true circles in Rust phase 1/2 (default: on when the file has circles)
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


def pigeonhole_ub(problem, g=1.0):
    """Proven upper bound on the set count (idea from Gemini Helium).

    Every piece i holds a disk of radius rho_i (circle radius, or the polylabel inscribed radius for a polygon).
    For a radius r0, the m(r0) pieces per set with rho >= r0 need disk centres in [r0, L-r0] x [r0, W-r0]
    that are >= d = 2 r0 + g apart. With H = W - 2 r0 and any k with k d > H, two of k+1 centres in one
    column band are at most H/k apart in y, so they are >= sqrt(d^2 - (H/k)^2) apart in x. That bounds
    the number of disks by k (1 + floor((L - 2 r0) / sqrt(d^2 - (H/k)^2))).
    """
    from shapely.geometry import Polygon
    from shapely.ops import polylabel
    L, W = problem.get("L", 6000), problem.get("W", 1500)
    rl = []
    for pc in problem["pieces"]:
        if pc.get("radius"):
            rho = float(pc["radius"])
        else:
            poly = Polygon(pc["vertices"])
            rho = 0.999 * poly.exterior.distance(polylabel(poly, tolerance=0.5))
        rl.append((rho, pc["quantity"]))
    best = None
    for r0, _ in rl:
        m = sum(q for r, q in rl if r >= r0 - 1e-9)
        d, h = 2 * r0 + g, W - 2 * r0
        if h < 0 or L - 2 * r0 < 0:
            return 0
        nmax = None
        k0 = max(1, int(h // d) + 1)
        for k in range(k0, k0 + 60):
            if h < k * d:
                dx2 = d * d - (h / k) ** 2
                if dx2 > 0:
                    v = k * (1 + math.floor((L - 2 * r0) / math.sqrt(dx2)))
                    nmax = v if nmax is None else min(nmax, v)
        if nmax is not None:
            b = nmax // m
            best = b if best is None else min(best, b)
    return best


def area_ub(problem, g=1.0):
    """Proven upper bound on the set count from areas.

    Offset every piece by g/2. Two pieces are >= g apart, so the offset pieces do not overlap. They lie in the sheet
    offset by g/2, area (L+g)(W+g). One set needs sum_i q_i * area(piece_i offset by g/2). Shapely draws the arc as an
    inscribed polygon, so its offset area is a little too small, and the bound stays valid (it can only grow).
    """
    from shapely.geometry import Polygon
    L, W = problem.get("L", 6000), problem.get("W", 1500)
    r = g / 2.0
    tot = 0.0
    for pc in problem["pieces"]:
        if pc.get("radius"):
            a = math.pi * (float(pc["radius"]) + r) ** 2
        else:
            a = Polygon(pc["vertices"]).buffer(r, quad_segs=16).area
        tot += pc["quantity"] * a
    return int(math.floor((L + g) * (W + g) / tot + 1e-9))


def portfolio_size():
    """Number of Rust searches that run at the same time (XEP_PORTFOLIO: unset or 1 = one search, as before; 0 = by cores)."""
    v = os.environ.get("XEP_PORTFOLIO", "1")
    k = int(v) if v.isdigit() else 1
    if k == 0:
        k = max(1, min(4, (os.cpu_count() or 1) // 4))
    return max(1, k)


def run_portfolio(binp, rinp, td, cfg, k, tl, safety, ub, check):
    """Run k Rust searches with different seeds at once. Stop all when one reaches the proven bound `ub`.

    Each search gets (sep threads) = cores // k, or XEP_SEP_THREADS when set. Returns the best valid layout (dict) or None.
    With k = 1 this is the plain single run.
    """
    base = json.loads(Path(cfg).read_text(encoding="utf-8"))
    cores = os.cpu_count() or 1
    env_t = int(os.environ.get("XEP_SEP_THREADS", "0") or 0)
    procs = []
    for i in range(k):
        c = json.loads(json.dumps(base))
        seed = int(c.get("seed", 42)) + 1000 * i
        if k > 1:
            c.setdefault("sparrow_sep", {})["sep_threads"] = env_t or max(1, cores // k)
        cpath = Path(td) / f"cfg_p{i}.json"
        cpath.write_text(json.dumps(c), encoding="utf-8")
        rpath = Path(td) / f"rust_p{i}.json"
        cmd = [binp, rinp, str(rpath), "--mode", "deep", "--config", str(cpath), "--seed", str(seed),
               "--time-limit", str(tl), "--safety-margin", str(safety)]
        procs.append((subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL), rpath))
    best, done = None, set()
    try:
        while len(done) < len(procs):
            time.sleep(0.2)
            for i, (p, rpath) in enumerate(procs):
                if i in done or p.poll() is None:
                    continue
                done.add(i)
                if rpath.exists():
                    out = json.loads(rpath.read_text(encoding="utf-8"))
                    res = check(out)
                    if res["valid"] and (best is None or res["sets"] > best[0]):
                        best = (res["sets"], out)
            if best is not None and ub and best[0] >= ub:
                break  # the bound is reached: nothing better exists
    finally:
        for p, _ in procs:
            if p.poll() is None:
                p.kill()
    return best[1] if best else None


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
    # Exact circle tests in Rust phase 1/2: +25 sets, 3 better / 0 worse on 21 circle files (results/y3_circle_*.txt).
    # The held-out files have no circles, so this changes nothing there. XEP_EXACT_CIRCLE=0 turns it off.
    if os.environ.get("XEP_EXACT_CIRCLE") is None and any(pc.get("radius") for pc in problem["pieces"]):
        os.environ["XEP_EXACT_CIRCLE"] = "1"

    # Rules (optional input fields): gap in mm and allowed rotation angles. Rust reads them from the input JSON.
    # XEP_GAP / XEP_ANGLES override the input. The lattice solver knows only the v4 rules, so it is skipped otherwise.
    if os.environ.get("XEP_GAP"):
        problem["gap"] = float(os.environ["XEP_GAP"])
    if os.environ.get("XEP_ANGLES"):
        problem["allowed_angles"] = [float(x) for x in os.environ["XEP_ANGLES"].split(",")]
    rule_gap = float(problem.get("gap", 1.0))
    custom_rules = rule_gap != 1.0 or bool(problem.get("allowed_angles"))
    flag = os.environ.get("XEP_LATTICE")
    if custom_rules:
        flag = "0"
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
        c = json.loads(Path(cfg).read_text(encoding="utf-8"))
        ub = None
        if os.environ.get("XEP_UPPER_BOUND") != "0":
            cands = [b for b in (pigeonhole_ub(problem, rule_gap), area_ub(problem, rule_gap)) if b]
            ub = min(cands) if cands else None  # both bounds are proven, so the smaller one is too
        if ub:
            c.setdefault("sparrow_sep", {})["max_sets"] = int(ub)
        tt_flag = os.environ.get("XEP_TWO_TIER")
        has_circle = any(pc.get("radius") for pc in problem["pieces"])
        if tt_flag == "1" or (tt_flag is None and has_circle):
            c.setdefault("sparrow_sep", {})["two_tier_every"] = 3
        cfg = str(Path(td) / "cfg_run.json")
        Path(cfg).write_text(json.dumps(c), encoding="utf-8")
        rinp, pair_info = inp, None
        if os.environ.get("XEP_GAP") or os.environ.get("XEP_ANGLES"):
            rinp = str(Path(td) / "rules.json")
            Path(rinp).write_text(json.dumps(problem), encoding="utf-8")
        if os.environ.get("XEP_PAIR") == "1" and not custom_rules:
            import ghep_cap
            paired, pair_info = ghep_cap.make_pairs(problem)
            if pair_info:
                rinp = str(Path(td) / "paired.json")
                Path(rinp).write_text(json.dumps(paired), encoding="utf-8")
        k = portfolio_size()
        rout = run_portfolio(binp, rinp, td, cfg, k, tl - (time.time() - t0), safety, ub, lambda o: validate_layout(problem, o))
        if rout is not None:
            out = rout
            if pair_info:
                out = ghep_cap.expand(out, pair_info)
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
