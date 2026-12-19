"""Mixed styles on one sheet (prototype, outside the contest solver; default solver behaviour unchanged).

Usage: python tools/tron_kieu.py OUT_DIR FILE1 FILE2 [FILE3 ...] [--ratio 1,1,1] [--time 40]

Pieces of every input file go on one 6000 x 1500 sheet. Style k gets the letter A, B, C...; piece ids become
"A:piece0". One mixed set = `ratio[k]` full sets of every style, so N mixed sets give N*ratio[k] full sets
of style k. Each style also gets its own set_id ("A-1", "B-1", ...) in the output.
Compare with packing each style alone: sheets needed for the same demand = sum_k N*ratio[k] / alone_sets[k].
Writes OUT_DIR/mix.json (layout), mix_problem.json, mix.svg, summary.json. Uses tools/giai_v4.py.
"""
import json, os, subprocess, sys, tempfile, threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
from kiem_tra import validate_layout  # noqa: E402

COLORS = ["#4e79a7", "#f28e2b", "#59a14f", "#e15759", "#76b7b2"]


def solve(problem, tl, tag):
    with tempfile.TemporaryDirectory() as td:
        pi, po = Path(td) / "in.json", Path(td) / "out.json"
        pi.write_text(json.dumps(problem), encoding="utf-8")
        env = dict(os.environ, XEP_TIME_LIMIT=str(tl), PYTHONUTF8="1")
        subprocess.run([sys.executable, str(ROOT / "tools" / "giai_v4.py"), str(pi), str(po)],
                       env=env, capture_output=True, text=True, cwd=ROOT)
        out = json.loads(po.read_text(encoding="utf-8")) if po.exists() else {"placements": []}
    res = validate_layout(problem, out)
    return out, res


def merge(problems, ratio):
    L, W = problems[0].get("L", 6000), problems[0].get("W", 1500)
    pieces, letters = [], "ABCDE"
    for k, p in enumerate(problems):
        for pc in p["pieces"]:
            q = dict(pc, id=f"{letters[k]}:{pc['id']}")
            q["quantity"] = pc.get("quantity", 1) * ratio[k]
            pieces.append(q)
    return {"L": L, "W": W, "pieces": pieces}


def area(pc):
    import math
    if "radius" in pc:
        return math.pi * pc["radius"] ** 2
    v, s = pc["vertices"], 0.0
    for i in range(len(v)):
        x1, y1 = v[i]; x2, y2 = v[(i + 1) % len(v)]
        s += x1 * y2 - x2 * y1
    return abs(s) / 2


def set_area(p):
    return sum(area(pc) * pc.get("quantity", 1) for pc in p["pieces"])


def svg(problem, out, path):
    L, W = problem["L"], problem["W"]
    r = {p["id"]: p.get("radius") for p in problem["pieces"]}
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {L} {W}" width="1500" height="375">',
             f'<rect width="{L}" height="{W}" fill="white" stroke="black" stroke-width="6"/>']
    for m in out["placements"]:
        col = COLORS["ABCDE".index(m["piece_id"][0])]
        if "vertices" in m:
            pts = " ".join(f"{x:.1f},{y:.1f}" for x, y in m["vertices"])
            parts.append(f'<polygon points="{pts}" fill="{col}" fill-opacity="0.8" stroke="#222" stroke-width="1.5"/>')
        else:
            (cx, cy) = m["center"]
            parts.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r[m["piece_id"]]}" fill="{col}" fill-opacity="0.8" stroke="#222" stroke-width="1.5"/>')
    parts.append("</svg>")
    Path(path).write_text("\n".join(parts), encoding="utf-8")


def main():
    a = sys.argv[1:]
    ratio, tl = None, 40.0
    if "--ratio" in a:
        i = a.index("--ratio"); ratio = [int(x) for x in a[i + 1].split(",")]; del a[i:i + 2]
    if "--time" in a:
        i = a.index("--time"); tl = float(a[i + 1]); del a[i:i + 2]
    outdir, files = Path(a[0]), a[1:]
    outdir.mkdir(parents=True, exist_ok=True)
    ratio = ratio or [1] * len(files)
    problems = [json.loads(Path(f).read_text(encoding="utf-8")) for f in files]
    mp = merge(problems, ratio)
    solo = {}

    def run_solo(k):
        out, res = solve(problems[k], tl, k)
        solo[k] = res["sets"] if res["valid"] else 0

    ths = [threading.Thread(target=run_solo, args=(k,)) for k in range(len(files))]
    for t in ths:
        t.start()
    out, res = solve(mp, tl, "mix")
    for t in ths:
        t.join()
    n = res["sets"] if res["valid"] else 0
    # per-style set ids: mixed set s holds ratio[k] full sets of style k
    for m in out["placements"]:
        m["style_set_id"] = f"{m['piece_id'][0]}-{m['set_id']}"
    (outdir / "mix_problem.json").write_text(json.dumps(mp), encoding="utf-8")
    (outdir / "mix.json").write_text(json.dumps(out), encoding="utf-8")
    svg(mp, out, outdir / "mix.svg")
    sheet = mp["L"] * mp["W"]
    areas = [set_area(p) for p in problems]
    demand = [n * r for r in ratio]
    sheets_sep = sum(d / s for d, s in zip(demand, solo.values())) if all(solo.values()) else float("inf")
    util_mix = sum(d * ar for d, ar in zip(demand, areas)) / sheet
    util_sep = sum(d * ar for d, ar in zip(demand, areas)) / (sheets_sep * sheet) if sheets_sep != float("inf") else 0
    summ = {"files": files, "ratio": ratio, "time_limit": tl, "valid": res["valid"], "mixed_sets": n,
            "full_sets_per_style_mixed": demand, "alone_sets": [solo[k] for k in range(len(files))],
            "sheets_needed_separate": round(sheets_sep, 3), "util_mixed_one_sheet": round(util_mix, 4),
            "util_separate": round(util_sep, 4)}
    (outdir / "summary.json").write_text(json.dumps(summ, indent=1), encoding="utf-8")
    print(json.dumps(summ))


if __name__ == "__main__":
    main()
