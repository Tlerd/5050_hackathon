# Evaluate the TypeScript packer on held-out files from splits/split_seed42.json
# and validate every output layout with python/kiem_tra.py.
import argparse
import concurrent.futures
import json
import math
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PYTHON_DIR = ROOT / "python"
if str(PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(PYTHON_DIR))

from kiem_tra import validate_layout


def _find_dataset_root() -> Path:
    candidates = [
        ROOT,
        ROOT.parent / "hackathon2026",
    ]
    for c in candidates:
        if (c / "ITHackathon" / "train").is_dir():
            return c
    raise FileNotFoundError("Could not find ITHackathon/train")


def _load_python_heldout() -> dict[str, dict]:
    log_path = ROOT / "results" / "eval_heldout_log.jsonl"
    refs: dict[str, dict] = {}
    if not log_path.is_file():
        return refs
    with open(log_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            if rec.get("label") == "best":
                refs[rec["file"]] = rec
    return refs


def _eval_one(task: tuple[str, str, str]) -> dict:
    rel_path, data_root_str, ts_cli_str = task
    in_path = Path(data_root_str) / rel_path
    with open(in_path, encoding="utf-8") as f:
        problem = json.load(f)

    with tempfile.TemporaryDirectory() as tmpdir:
        out_path = Path(tmpdir) / "out.json"
        t0 = time.perf_counter()
        proc = subprocess.run(
            ["node", ts_cli_str, str(in_path), str(out_path)],
            capture_output=True,
            text=True,
        )
        sec = time.perf_counter() - t0
        if proc.returncode != 0 or not out_path.is_file():
            return {
                "file": rel_path,
                "valid": False,
                "util": 0.0,
                "sets": 0,
                "sec": round(sec, 4),
                "het_gio": "HET_GIO" in proc.stderr,
                "errors": [f"CLI exit {proc.returncode}: {proc.stderr.strip()[:200]}"],
            }

        # Validate using python/kiem_tra.py CLI as well as validate_layout for full metrics.
        judge = subprocess.run(
            [sys.executable, str(ROOT / "python" / "kiem_tra.py"), str(in_path), str(out_path)],
            capture_output=True,
            text=True,
        )
        with open(out_path, encoding="utf-8") as f:
            layout = json.load(f)

    val = validate_layout(problem, layout)
    cli_ok = judge.returncode == 0 and "Hop le: True" in judge.stdout
    return {
        "file": rel_path,
        "valid": bool(val["valid"]) and cli_ok,
        "util": float(val["util"]),
        "sets": int(val["sets"]),
        "sec": round(sec, 4),
        "het_gio": "HET_GIO" in proc.stderr,
        "errors": list(val["errors"][:5]),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Benchmark TypeScript packer on held-out files")
    parser.add_argument("--count", type=int, default=20, help="Number of held-out files (default: 20)")
    parser.add_argument("--step", type=int, default=10, help="Stride over held_out list when count < 200")
    parser.add_argument("--workers", type=int, default=6, help="Max parallel processes (1..7)")
    parser.add_argument(
        "--out",
        type=Path,
        default=ROOT / "results" / "ts_eval_heldout.json",
        help="Summary JSON path",
    )
    parser.add_argument("--cli", type=str, default="typescript/dist/cli.js", help="Built CLI path relative to repo root")
    args = parser.parse_args()

    workers = max(1, min(args.workers, 7))
    data_root = _find_dataset_root()
    ts_cli = ROOT / args.cli
    if not ts_cli.is_file():
        raise FileNotFoundError(f"Missing built CLI: {ts_cli}. Run npm run build in typescript/.")

    split = json.loads((ROOT / "splits" / "split_seed42.json").read_text(encoding="utf-8"))
    held_out = split["held_out"]
    if args.count >= len(held_out):
        files = list(held_out)
    else:
        files = held_out[:: max(1, args.step)][: args.count]
        if len(files) < args.count:
            files = held_out[: args.count]

    py_refs = _load_python_heldout()
    tasks = [(fp, str(data_root), str(ts_cli)) for fp in files]
    t_wall0 = time.perf_counter()

    records = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        for idx, rec in enumerate(pool.map(_eval_one, tasks), 1):
            py_rec = py_refs.get(rec["file"], {})
            rec["py_util"] = float(py_rec["util"]) if "util" in py_rec else None
            rec["py_sets"] = int(py_rec["sets"]) if "sets" in py_rec else None
            rec["py_sec"] = float(py_rec["sec"]) if "sec" in py_rec else None
            records.append(rec)
            print(
                f"[{idx}/{len(files)}] {Path(rec['file']).name} | valid={rec['valid']} "
                f"| ts={rec['util']:.4%} ({rec['sets']} sets, {rec['sec']:.2f}s) "
                f"| py={rec['py_util']:.4%} ({rec['py_sets']} sets, {rec['py_sec']:.2f}s)",
                flush=True,
            )

    wall_total = time.perf_counter() - t_wall0
    ts_utils = [r["util"] for r in records]
    ts_secs = [r["sec"] for r in records]
    py_utils = [r["py_util"] for r in records if r["py_util"] is not None]
    py_secs = [r["py_sec"] for r in records if r["py_sec"] is not None]

    ts_secs_sorted = sorted(ts_secs)
    n = len(records)
    summary = {
        "n_files": n,
        "workers": workers,
        "wall_total_sec": round(wall_total, 3),
        "ts": {
            "valid_count": sum(1 for r in records if r["valid"]),
            "all_valid": all(r["valid"] for r in records),
            "mean_util": sum(ts_utils) / n,
            "median_sec": ts_secs_sorted[n // 2] if n % 2 else 0.5 * (ts_secs_sorted[n // 2 - 1] + ts_secs_sorted[n // 2]),
            "max_sec": max(ts_secs),
            "p95_sec": ts_secs_sorted[min(n - 1, math.ceil(0.95 * n) - 1)],
            "min_util": min(ts_utils),
            "max_util": max(ts_utils),
            "min_util_file": min(records, key=lambda r: r["util"])["file"],
            "max_util_file": max(records, key=lambda r: r["util"])["file"],
            "all_under_110s": all(s < 110.0 for s in ts_secs),
        },
        "python_ref": {
            "n_matched": len(py_utils),
            "mean_util": sum(py_utils) / len(py_utils) if py_utils else None,
            "mean_sec": sum(py_secs) / len(py_secs) if py_secs else None,
        },
        "files": records,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(
        f"DONE | valid={summary['ts']['valid_count']}/{n} "
        f"| ts_mean={summary['ts']['mean_util']:.4%} | py_mean={summary['python_ref']['mean_util']:.4%} "
        f"| ts_max_sec={summary['ts']['max_sec']:.2f}s | wall={wall_total:.2f}s",
        flush=True,
    )


if __name__ == "__main__":
    main()
