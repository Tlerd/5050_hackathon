# Tuning script for rust-sparrow-hybrid on tuning_pool subsets ONLY (never held_out).
import os

os.environ["OMP_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"

import argparse
import concurrent.futures
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
PYTHON_DIR = ROOT / "python"
if str(PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(PYTHON_DIR))

from kiem_tra import validate_layout

MAX_WORKERS = 7


def _find_train_root() -> Path:
    for c in (Path(r"D:\idea\hackathon2026"), ROOT):
        if (c / "ITHackathon" / "train").is_dir():
            return c
    raise FileNotFoundError("Could not find ITHackathon/train")


def _find_rust_bin() -> Path:
    exe_name = "xep_rust.exe" if os.name == "nt" else "xep_rust"
    candidate = ROOT / "rust" / "target" / "release" / exe_name
    if candidate.is_file():
        return candidate
    raise FileNotFoundError(f"Release binary not found at {candidate}")


def _stratified_100(split: dict) -> list[str]:
    rng = np.random.default_rng(42)
    pool = list(split["tuning_pool"])
    files_meta = split["files"]
    by_stratum: dict[str, list[str]] = {}
    for fp in pool:
        by_stratum.setdefault(files_meta[fp]["stratum"], []).append(fp)
    total = len(pool)
    selected: list[str] = []
    remainders: list[tuple[float, str]] = []
    for st in sorted(by_stratum):
        items = sorted(by_stratum[st])
        exact = 100.0 * len(items) / total
        k = int(exact)
        remainders.append((exact - k, st))
        if k > 0:
            idx = rng.choice(len(items), size=k, replace=False)
            selected.extend(items[i] for i in sorted(idx))
    remainders.sort(reverse=True)
    need = 100 - len(selected)
    sel_set = set(selected)
    for _, st in remainders[:need]:
        avail = [x for x in sorted(by_stratum[st]) if x not in sel_set]
        pick = avail[int(rng.integers(0, len(avail)))]
        selected.append(pick)
        sel_set.add(pick)
    assert len(selected) == 100
    assert all(f in pool for f in selected)
    return sorted(selected)


def _candidate_configs() -> list[dict]:
    def make_cfg(
        cid: str,
        rust_ratio: float,
        angles: int,
        samples: tuple[int, int, int],
        iter_lim: int,
        strike_lim: int,
        lbf_every: int,
    ) -> dict:
        return {
            "config_id": cid,
            "config": {
                "mode": "deep",
                "seed": 42,
                "rust_phase_budget_ratio": rust_ratio,
                "enable_sparrow_sep": True,
                "sparrow_sep": {
                    "sep_gap": 1.003,
                    "iter_no_imprv_limit": iter_lim,
                    "strike_limit": strike_lim,
                    "n_container_samples": samples[0],
                    "n_focussed_samples": samples[1],
                    "n_coord_descents": samples[2],
                    "sampler_angles": angles,
                    "lbf_restart_every": lbf_every,
                    "solution_pool_stddev": 0.25,
                    "large_item_ch_percentile": 0.75,
                },
            },
        }

    return [
        make_cfg("h01_base_r30_a16_i120", 0.30, 16, (40, 20, 2), 120, 3, 3),
        make_cfg("h02_fast_r20_a8_i80", 0.20, 8, (30, 15, 2), 80, 2, 2),
        make_cfg("h03_a4_mbr_r20_i100", 0.20, 4, (40, 20, 2), 100, 2, 3),
        make_cfg("h04_std_r20_a8_i150", 0.20, 8, (50, 25, 3), 150, 3, 3),
        make_cfg("h05_agile_r15_a8_i60", 0.15, 8, (25, 12, 2), 60, 2, 2),
        make_cfg("h06_rust40_a8_i100", 0.40, 8, (40, 20, 2), 100, 2, 3),
        make_cfg("h07_rust35_a4_i100", 0.35, 4, (40, 20, 2), 100, 2, 3),
        make_cfg("h08_rust35_a4_std", 0.35, 4, (50, 25, 3), 120, 3, 3),
        make_cfg("h09_rust25_a4_std", 0.25, 4, (50, 25, 3), 120, 3, 3),
    ]


def _run_one(args_tuple: tuple[str, str, str, str, float, float]) -> dict:
    rel, in_path, out_path, cfg_path, time_limit, safety_margin = args_tuple
    bin_path = str(_find_rust_bin())
    cmd = [
        bin_path,
        in_path,
        out_path,
        "--config",
        cfg_path,
        "--time-limit",
        str(time_limit),
        "--safety-margin",
        str(safety_margin),
        "--threads",
        "1",
        "--stats",
    ]
    t0 = time.perf_counter()
    proc = subprocess.run(cmd, capture_output=True, text=True)
    sec = time.perf_counter() - t0
    best_attempt = "unknown"
    for line in proc.stderr.splitlines():
        if line.startswith("STATS="):
            try:
                best_attempt = json.loads(line[6:]).get("best_attempt", best_attempt)
            except Exception:
                pass
    return {
        "file": rel,
        "in_path": in_path,
        "out_path": out_path,
        "sec": sec,
        "rc": proc.returncode,
        "best_attempt": best_attempt,
    }


def _validate_one(meta: dict) -> dict:
    if meta["rc"] != 0 or not Path(meta["out_path"]).is_file():
        return {"file": meta["file"], "valid": False, "sets": 0, "util": 0.0, "sec": meta["sec"], "best_attempt": meta["best_attempt"]}
    de = json.loads(Path(meta["in_path"]).read_text(encoding="utf-8"))
    kq = json.loads(Path(meta["out_path"]).read_text(encoding="utf-8"))
    val = validate_layout(de, kq)
    return {
        "file": meta["file"],
        "valid": bool(val["valid"]),
        "sets": int(val["sets"]),
        "util": float(val["util"]),
        "sec": meta["sec"],
        "best_attempt": meta["best_attempt"],
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--subset", choices=["rung1", "rung2", "tune100"], default="rung1")
    parser.add_argument("--configs", nargs="*", default=None)
    parser.add_argument("--time-limit", type=float, default=35.0)
    parser.add_argument("--safety-margin", type=float, default=2.0)
    parser.add_argument("--workers", type=int, default=MAX_WORKERS)
    parser.add_argument("--out-json", type=Path, default=ROOT / "results" / "hybrid_tuning_summary.json")
    args = parser.parse_args()

    train_root = _find_train_root()
    split = json.loads((ROOT / "splits" / "split_seed42.json").read_text(encoding="utf-8"))
    if args.subset == "rung1":
        files = list(split["rung1"])
    elif args.subset == "rung2":
        files = list(split["rung2"])
    else:
        files = _stratified_100(split)

    # Assert strictly inside tuning_pool (never held_out).
    tp_set = set(split["tuning_pool"])
    assert all(f in tp_set for f in files)

    cands = _candidate_configs()
    if args.configs:
        want = set(args.configs)
        cands = [c for c in cands if c["config_id"] in want]

    workers = max(1, min(args.workers, MAX_WORKERS))
    all_results = []

    with tempfile.TemporaryDirectory() as td:
        td_path = Path(td)
        for cand in cands:
            cid = cand["config_id"]
            cfg_path = td_path / f"{cid}.json"
            cfg_path.write_text(json.dumps(cand["config"], indent=2), encoding="utf-8")
            out_dir = td_path / cid
            out_dir.mkdir(parents=True, exist_ok=True)
            tasks = [
                (
                    f,
                    str(train_root / f),
                    str(out_dir / f"{Path(f).stem}.json"),
                    str(cfg_path),
                    args.time_limit,
                    args.safety_margin,
                )
                for f in files
            ]
            t0 = time.perf_counter()
            with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
                metas = list(pool.map(_run_one, tasks))
                recs = list(pool.map(_validate_one, metas))
            wall = time.perf_counter() - t0
            utils = np.array([r["util"] for r in recs], dtype=float)
            secs = np.array([r["sec"] for r in recs], dtype=float)
            valid_cnt = sum(1 for r in recs if r["valid"])
            sep_wins = sum(1 for r in recs if r["best_attempt"].startswith("sparrow_sep_"))
            row = {
                "config_id": cid,
                "subset": args.subset,
                "n_files": len(recs),
                "valid": valid_cnt,
                "mean_util": float(utils.mean()),
                "median_util": float(np.median(utils)),
                "sep_wins": sep_wins,
                "mean_sec": float(secs.mean()),
                "max_sec": float(secs.max()),
                "wall_sec": round(wall, 2),
                "config": cand["config"],
            }
            all_results.append(row)
            print(
                f"[{cid}] valid={valid_cnt}/{len(recs)} | mean={row['mean_util']*100:.2f}% | "
                f"sep_wins={sep_wins} | max_sec={row['max_sec']:.2f}s | wall={wall:.1f}s",
                flush=True,
            )

    all_results.sort(key=lambda r: -r["mean_util"])
    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(all_results, indent=2), encoding="utf-8")
    print(f"Saved tuning summary to {args.out_json}", flush=True)


if __name__ == "__main__":
    main()
