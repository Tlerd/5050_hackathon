# Tuning driver for xep_rust using successive halving on the 800 tuning_pool files ONLY.
import os

os.environ["OMP_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"

import argparse
import concurrent.futures
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
PYTHON_DIR = ROOT / "python"
if str(PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(PYTHON_DIR))

from kiem_tra import validate_layout

MAX_WORKERS = 7
DEFAULT_LOG = ROOT / "results" / "rust_sau_tuning_log.jsonl"
DEFAULT_SUMMARY = ROOT / "results" / "rust_sau_tuning_summary.json"
DEFAULT_BEST = ROOT / "results" / "rust_sau_best_config.json"
DEFAULT_TMP = ROOT / "results" / "chinh_rust_tmp"


def _find_train_root() -> Path:
    candidates = [
        Path(r"D:\idea\hackathon2026"),
        ROOT,
    ]
    for c in candidates:
        if (c / "ITHackathon" / "train").is_dir():
            return c
    raise FileNotFoundError("Could not find ITHackathon/train")


def _find_rust_bin() -> Path:
    exe_name = "xep_rust.exe" if os.name == "nt" else "xep_rust"
    candidate = ROOT / "rust" / "target" / "release" / exe_name
    if candidate.is_file():
        return candidate
    raise FileNotFoundError(f"Release binary not found at {candidate}")


def _make_portfolio(
    base_angles: int,
    hi_angles: int,
    anchors: str,
    gap: float,
    check_gap: float,
    slide_min: float,
    k_cand: int,
    use_le: bool = True,
    score_bias: str = "mixed",
) -> list[dict]:
    def pscore(default_mode: str, default_wy: float = 0.0) -> tuple[str, float]:
        if score_bias == "right_x":
            return "right_x", 0.0
        if score_bias == "gmax":
            return "global_max_x", 0.0
        return default_mode, default_wy

    s1, w1 = pscore("right_x")
    s2, w2 = pscore("global_max_x")
    s3, w3 = pscore("right_x_plus_y", 0.15)
    s4, w4 = pscore("left_x")
    s5, w5 = pscore("center_x")

    return [
        {
            "name": f"a{base_angles}_mbr_area",
            "angles_count": base_angles,
            "use_mbr": True,
            "use_le": use_le,
            "dedup_variants": True,
            "ordering": "area_desc",
            "anchors": anchors,
            "gap": gap,
            "check_gap": check_gap,
            "slide_min_step": slide_min,
            "k_cand": k_cand,
            "place_score": s1,
            "score_wy": w1,
            "slide_down_first": False,
            "late_reduce": False,
        },
        {
            "name": f"a{base_angles}_mbr_area_gmax",
            "angles_count": base_angles,
            "use_mbr": True,
            "use_le": False,
            "dedup_variants": True,
            "ordering": "area_desc",
            "anchors": anchors,
            "gap": gap,
            "check_gap": check_gap,
            "slide_min_step": slide_min,
            "k_cand": max(2, k_cand),
            "place_score": s2,
            "score_wy": w2,
            "slide_down_first": True,
            "late_reduce": False,
        },
        {
            "name": f"a{base_angles}_mbr_maxdim",
            "angles_count": base_angles,
            "use_mbr": True,
            "use_le": False,
            "dedup_variants": True,
            "ordering": "max_dim_desc",
            "anchors": anchors,
            "gap": gap,
            "check_gap": check_gap,
            "slide_min_step": slide_min,
            "k_cand": k_cand,
            "place_score": s1,
            "score_wy": w1,
            "slide_down_first": False,
            "late_reduce": False,
        },
        {
            "name": f"a{base_angles}_mbr_bbox",
            "angles_count": base_angles,
            "use_mbr": True,
            "use_le": False,
            "dedup_variants": True,
            "ordering": "bbox_area_desc",
            "anchors": anchors,
            "gap": gap,
            "check_gap": check_gap,
            "slide_min_step": slide_min,
            "k_cand": k_cand,
            "place_score": s1,
            "score_wy": w1,
            "slide_down_first": False,
            "late_reduce": False,
        },
        {
            "name": f"a{base_angles}_mbr_concav",
            "angles_count": base_angles,
            "use_mbr": True,
            "use_le": False,
            "dedup_variants": True,
            "ordering": "concavity_desc",
            "anchors": "pt8" if anchors == "pt6" else anchors,
            "gap": gap,
            "check_gap": check_gap,
            "slide_min_step": slide_min,
            "k_cand": k_cand,
            "place_score": s1,
            "score_wy": w1,
            "slide_down_first": True,
            "late_reduce": False,
        },
        {
            "name": f"a{hi_angles}_mbr_area_xy",
            "angles_count": hi_angles,
            "use_mbr": True,
            "use_le": False,
            "dedup_variants": True,
            "ordering": "area_desc",
            "anchors": anchors,
            "gap": gap,
            "check_gap": check_gap,
            "slide_min_step": min(slide_min, 0.03),
            "k_cand": k_cand,
            "place_score": s3,
            "score_wy": w3,
            "slide_down_first": False,
            "late_reduce": False,
        },
        {
            "name": f"a{base_angles}_mbr_batch2",
            "angles_count": base_angles,
            "use_mbr": True,
            "use_le": False,
            "dedup_variants": True,
            "ordering": "area_desc",
            "anchors": anchors,
            "gap": gap,
            "check_gap": check_gap,
            "slide_min_step": slide_min,
            "k_cand": k_cand,
            "place_score": s1,
            "score_wy": w1,
            "batch_sets": 2,
            "slide_down_first": False,
            "late_reduce": False,
        },
        {
            "name": f"a{base_angles}_mbr_perim_left",
            "angles_count": base_angles,
            "use_mbr": True,
            "use_le": use_le,
            "dedup_variants": True,
            "ordering": "perimeter_desc",
            "anchors": anchors,
            "gap": gap,
            "check_gap": check_gap,
            "slide_min_step": slide_min,
            "k_cand": max(2, k_cand),
            "place_score": s4,
            "score_wy": w4,
            "slide_down_first": False,
            "late_reduce": False,
        },
        {
            "name": f"a{base_angles}_mbr_solidity",
            "angles_count": base_angles,
            "use_mbr": True,
            "use_le": False,
            "dedup_variants": True,
            "ordering": "solidity_asc",
            "anchors": "pt8" if anchors == "pt6" else anchors,
            "gap": gap,
            "check_gap": check_gap,
            "slide_min_step": slide_min,
            "k_cand": k_cand,
            "place_score": s1,
            "score_wy": w1,
            "slide_down_first": True,
            "late_reduce": False,
        },
        {
            "name": f"a{hi_angles}_mbr_area",
            "angles_count": hi_angles,
            "use_mbr": True,
            "use_le": False,
            "dedup_variants": True,
            "ordering": "area_desc",
            "anchors": anchors,
            "gap": gap,
            "check_gap": check_gap,
            "slide_min_step": slide_min,
            "k_cand": k_cand,
            "place_score": s1,
            "score_wy": w1,
            "slide_down_first": False,
            "late_reduce": False,
        },
        {
            "name": f"a{base_angles}_mbr_height_cx",
            "angles_count": base_angles,
            "use_mbr": True,
            "use_le": use_le,
            "dedup_variants": True,
            "ordering": "height_desc",
            "anchors": anchors,
            "gap": gap,
            "check_gap": check_gap,
            "slide_min_step": slide_min,
            "k_cand": max(2, k_cand),
            "place_score": s5,
            "score_wy": w5,
            "slide_down_first": False,
            "late_reduce": False,
        },
    ]


def build_candidate_configs() -> list[tuple[str, dict]]:
    def make_cfg(
        cid: str,
        *,
        base_angles: int = 16,
        hi_angles: int = 24,
        anchors: str = "pt6",
        gap: float = 1.0015,
        check_gap: float = 1.0005,
        slide_min: float = 0.05,
        k_cand: int = 1,
        use_le: bool = True,
        score_bias: str = "mixed",
        enable_tail: bool = True,
        tail_ratio: float = 0.30,
        tail_angles: int = 24,
        tail_k: int = 3,
        tail_slide: float = 0.02,
        tail_gap: float = 1.0010,
        tail_check_gap: float = 1.0004,
        tail_depths: list[int] | None = None,
        restart_angles: int = 16,
        restart_k: int = 2,
        restart_jitter: float = 0.25,
        restart_batch2_every: int = 5,
    ) -> tuple[str, dict]:
        if tail_depths is None:
            tail_depths = [0, 1, 2]
        return (
            cid,
            {
                "mode": "deep",
                "seed": 42,
                "tail_budget_ratio": tail_ratio,
                "enable_tail_squeeze": enable_tail,
                "tail_angles": tail_angles,
                "tail_use_mbr": True,
                "tail_use_le": True,
                "tail_anchors": anchors,
                "tail_gap": tail_gap,
                "tail_check_gap": tail_check_gap,
                "tail_slide_min_step": tail_slide,
                "tail_k_cand": tail_k,
                "tail_repack_depths": tail_depths,
                "max_top_states": 3,
                "random_restart_angles": restart_angles,
                "random_restart_use_mbr": True,
                "random_restart_use_le": False,
                "random_restart_anchors": anchors,
                "random_restart_gap": gap,
                "random_restart_check_gap": check_gap,
                "random_restart_slide_min_step": slide_min,
                "random_restart_k_cand": restart_k,
                "random_restart_jitter": restart_jitter,
                "random_restart_batch2_every": restart_batch2_every,
                "portfolio": _make_portfolio(
                    base_angles=base_angles,
                    hi_angles=hi_angles,
                    anchors=anchors,
                    gap=gap,
                    check_gap=check_gap,
                    slide_min=slide_min,
                    k_cand=k_cand,
                    use_le=use_le,
                    score_bias=score_bias,
                ),
            },
        )

    return [
        # 1-4: Angle resolution + tail ratio sweep
        make_cfg("c01_a16_24_tight_tail25", base_angles=16, hi_angles=24, tail_ratio=0.25),
        make_cfg("c02_a16_24_tight_tail35", base_angles=16, hi_angles=24, tail_ratio=0.35),
        make_cfg("c03_a16_24_tight_tail50", base_angles=16, hi_angles=24, tail_ratio=0.50),
        make_cfg("c04_a16_24_tight_notail", base_angles=16, hi_angles=24, enable_tail=False, tail_ratio=0.0),
        # 5-8: Fast 8-angle vs 24-angle vs 36-angle portfolios
        make_cfg("c05_a8_16_fast_tail35", base_angles=8, hi_angles=16, restart_angles=8, tail_ratio=0.35, tail_angles=16, tail_k=2, tail_slide=0.04),
        make_cfg("c06_a8_16_fast_tail50", base_angles=8, hi_angles=16, restart_angles=8, tail_ratio=0.50, tail_angles=24, tail_k=3, tail_slide=0.02),
        make_cfg("c07_a24_36_deep_tail30", base_angles=24, hi_angles=36, restart_angles=24, restart_k=1, tail_ratio=0.30, tail_angles=24, tail_k=3),
        make_cfg("c08_a16_36_tail_fast50", base_angles=16, hi_angles=36, tail_ratio=0.50, tail_angles=16, tail_k=2, tail_slide=0.04),
        # 9-11: Gap/check_gap sweep (all >= 1.0001)
        make_cfg("c09_refgap_1003_1001", gap=1.003, check_gap=1.001, tail_gap=1.003, tail_check_gap=1.001, tail_ratio=0.35),
        make_cfg("c10_utight_10008_10003", gap=1.0008, check_gap=1.0003, tail_gap=1.0007, tail_check_gap=1.0003, tail_ratio=0.35),
        make_cfg("c11_utight_tailonly", gap=1.0015, check_gap=1.0005, tail_gap=1.0006, tail_check_gap=1.00025, tail_ratio=0.40),
        # 12-14: Anchor sets (4pt, 6pt, 8pt)
        make_cfg("c12_pt4_fast_tail35", anchors="pt4", tail_ratio=0.35, tail_angles=16, tail_k=2, tail_slide=0.04),
        make_cfg("c13_pt8_tail35", anchors="pt8", tail_ratio=0.35),
        make_cfg("c14_pt10_tail30", anchors="pt10", tail_ratio=0.30, tail_angles=16, tail_k=2),
        # 15-17: Candidate anchors per variant (k_cand) & slide step
        make_cfg("c15_kcand2_tail35", k_cand=2, restart_k=2, tail_ratio=0.35),
        make_cfg("c16_kcand3_fineslide", k_cand=3, slide_min=0.02, restart_k=2, tail_ratio=0.30, tail_k=4),
        make_cfg("c17_coarseslide_fast", k_cand=1, slide_min=0.10, restart_k=1, tail_ratio=0.35, tail_angles=16, tail_k=2, tail_slide=0.05),
        # 18-20: Tail repack depths
        make_cfg("c18_tail_d01_only", tail_ratio=0.35, tail_depths=[0, 1]),
        make_cfg("c19_tail_d0123", tail_ratio=0.40, tail_depths=[0, 1, 2, 3]),
        make_cfg("c20_tail_d1_focus", tail_ratio=0.40, tail_depths=[1, 0, 1, 2], tail_angles=16, tail_k=2, tail_slide=0.03),
        # 21-24: Placement scoring, jitter, batch2 frequency
        make_cfg("c21_gmax_bias_tail35", score_bias="gmax", tail_ratio=0.35),
        make_cfg("c22_jitter15_batch2_hi", restart_jitter=0.15, restart_batch2_every=2, tail_ratio=0.35),
        make_cfg("c23_jitter40_nobatch2", restart_jitter=0.40, restart_batch2_every=0, tail_ratio=0.35),
        make_cfg("c24_balanced_fast_tail40", base_angles=16, hi_angles=24, tail_ratio=0.40, tail_angles=16, tail_k=2, tail_slide=0.03, tail_depths=[1, 0, 1, 2], restart_k=1),
    ]


def _load_log(log_path: Path) -> dict[tuple[str, str], dict]:
    done: dict[tuple[str, str], dict] = {}
    if not log_path.exists():
        return done
    with open(log_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            done[(row["config_id"], row["file"])] = row
    return done


def _run_rust_task(args_tuple: tuple[str, str, str, str, str, float, float]) -> dict:
    cid, rel_file, in_path_str, cfg_path_str, bin_str, tmp_dir_str, time_limit, safety_margin = args_tuple
    tmp_dir = Path(tmp_dir_str)
    stem = Path(in_path_str).stem
    out_json = tmp_dir / f"{cid}__{stem}.json"
    out_part = tmp_dir / f"{cid}__{stem}.json.part"
    if out_part.exists():
        out_part.unlink()

    cmd = [
        bin_str,
        in_path_str,
        str(out_part),
        "--config",
        cfg_path_str,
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
    if proc.returncode == 0 and out_part.is_file():
        os.replace(out_part, out_json)
    elif out_part.exists():
        out_part.unlink()

    best_attempt = ""
    attempts = 0
    tail_attempts = 0
    for line in proc.stderr.splitlines():
        if line.startswith("STATS="):
            try:
                st = json.loads(line[6:])
                best_attempt = st.get("best_attempt", "")
                attempts = int(st.get("attempts", 0))
                tail_attempts = int(st.get("tail_attempts", 0))
            except Exception:
                pass

    return {
        "config_id": cid,
        "file": rel_file,
        "in_path": in_path_str,
        "out_path": str(out_json),
        "sec": round(sec, 4),
        "returncode": int(proc.returncode),
        "best_attempt": best_attempt,
        "attempts": attempts,
        "tail_attempts": tail_attempts,
        "stderr": proc.stderr.strip()[:300],
    }


def _validate_task(meta: dict) -> dict:
    out_path = Path(meta["out_path"])
    if meta["returncode"] != 0 or not out_path.is_file():
        return {
            "config_id": meta["config_id"],
            "file": meta["file"],
            "valid": False,
            "util": 0.0,
            "sets": 0,
            "sec": meta["sec"],
            "best_attempt": meta["best_attempt"],
            "attempts": meta["attempts"],
            "tail_attempts": meta["tail_attempts"],
            "errors": [meta["stderr"] or f"rc={meta['returncode']}"],
        }
    with open(meta["in_path"], encoding="utf-8") as f:
        de = json.load(f)
    with open(out_path, encoding="utf-8") as f:
        kq = json.load(f)
    val = validate_layout(de, kq)
    # Remove bulky layout JSON after validation to keep tmp small.
    try:
        out_path.unlink()
    except OSError:
        pass
    return {
        "config_id": meta["config_id"],
        "file": meta["file"],
        "valid": bool(val["valid"]),
        "util": float(val["util"]),
        "sets": int(val["sets"]),
        "sec": meta["sec"],
        "best_attempt": meta["best_attempt"],
        "attempts": meta["attempts"],
        "tail_attempts": meta["tail_attempts"],
        "errors": list(val["errors"][:3]),
    }


def _run_rung(
    rung_name: str,
    configs: list[tuple[str, dict]],
    files: list[str],
    cfg_paths: dict[str, Path],
    train_root: Path,
    rust_bin: Path,
    tmp_dir: Path,
    log_path: Path,
    done_map: dict[tuple[str, str], dict],
    workers: int,
    time_limit: float,
    safety_margin: float,
) -> list[dict]:
    pending = []
    for cid, _ in configs:
        for rel_file in files:
            if (cid, rel_file) not in done_map:
                pending.append(
                    (
                        cid,
                        rel_file,
                        str(train_root / rel_file),
                        str(cfg_paths[cid]),
                        str(rust_bin),
                        str(tmp_dir),
                        time_limit,
                        safety_margin,
                    )
                )

    print(
        f"[{rung_name}] configs={len(configs)} files={len(files)} total={len(configs)*len(files)} pending={len(pending)}",
        flush=True,
    )
    if pending:
        t0 = time.perf_counter()
        metas: list[dict] = []
        with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
            futs = [pool.submit(_run_rust_task, t) for t in pending]
            for i, fut in enumerate(concurrent.futures.as_completed(futs), 1):
                metas.append(fut.result())
                if i % 40 == 0 or i == len(pending):
                    el = time.perf_counter() - t0
                    rate = i / max(el, 1e-6)
                    eta = (len(pending) - i) / max(rate, 1e-6)
                    print(f"[{rung_name} - Run] {i}/{len(pending)} elapsed={el:.1f}s eta={eta:.1f}s", flush=True)

        metas.sort(key=lambda m: (m["config_id"], m["file"]))
        t1 = time.perf_counter()
        with open(log_path, "a", encoding="utf-8") as lg:
            with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
                for i, rec in enumerate(pool.map(_validate_task, metas), 1):
                    rec["rung"] = rung_name
                    done_map[(rec["config_id"], rec["file"])] = rec
                    lg.write(json.dumps(rec) + "\n")
                    lg.flush()
                    if i % 80 == 0 or i == len(metas):
                        print(f"[{rung_name} - Validate] {i}/{len(metas)} ({time.perf_counter()-t1:.1f}s)", flush=True)

    stats = []
    for cid, _ in configs:
        recs = [done_map[(cid, fp)] for fp in files]
        utils = np.array([r["util"] for r in recs], dtype=float)
        secs = np.array([r["sec"] for r in recs], dtype=float)
        valid_count = sum(1 for r in recs if r["valid"])
        empty_count = sum(1 for r in recs if r["sets"] == 0)
        stats.append(
            {
                "config_id": cid,
                "n_files": len(files),
                "valid_count": valid_count,
                "all_valid": valid_count == len(files) and empty_count == 0,
                "mean_util": float(utils.mean()),
                "median_util": float(np.median(utils)),
                "min_util": float(utils.min()),
                "max_util": float(utils.max()),
                "mean_sec": float(secs.mean()),
                "p95_sec": float(np.percentile(secs, 95)),
                "max_sec": float(secs.max()),
            }
        )
    stats.sort(key=lambda s: (not s["all_valid"], -s["mean_util"], s["max_sec"], s["config_id"]))
    for rank, s in enumerate(stats[:10], 1):
        print(
            f"  #{rank:02d} {s['config_id']:28s} valid={s['valid_count']}/{s['n_files']} "
            f"mean={s['mean_util']*100:.4f}% max_s={s['max_sec']:.2f}s",
            flush=True,
        )
    return stats


def main() -> None:
    parser = argparse.ArgumentParser(description="Tune xep_rust deep search on tuning_pool ONLY.")
    parser.add_argument("--workers", type=int, default=MAX_WORKERS)
    parser.add_argument("--time-limit", type=float, default=10.0)
    parser.add_argument("--safety-margin", type=float, default=2.0)
    parser.add_argument("--smoke", action="store_true")
    args = parser.parse_args()

    workers = max(1, min(args.workers, MAX_WORKERS))
    train_root = _find_train_root()
    rust_bin = _find_rust_bin()

    with open(ROOT / "splits" / "split_seed42.json", encoding="utf-8") as f:
        split = json.load(f)

    # Strictly enforce tuning_pool only (never touch held_out).
    tuning_pool = list(split["tuning_pool"])
    held_out_set = set(split["held_out"])
    assert set(tuning_pool).isdisjoint(held_out_set)

    all_configs = build_candidate_configs()
    cfg_map = {cid: cfg for cid, cfg in all_configs}

    if args.smoke:
        r1_files = split["rung1"][:4]
        r2_files = split["rung1"][:8]
        r3_files = split["rung1"][:12]
        r4_files = split["rung1"][:12]
        active_configs = all_configs[:4]
        keep1, keep2, keep3 = 2, 2, 1
        log_path = ROOT / "results" / "smoke_rust_tuning_log.jsonl"
        summary_path = ROOT / "results" / "smoke_rust_tuning_summary.json"
        best_path = ROOT / "results" / "smoke_rust_best_config.json"
        tmp_dir = ROOT / "results" / "chinh_rust_tmp_smoke"
    else:
        r1_files = list(split["rung1"])
        r2_files = list(split["rung2"])
        r3_files = list(split["rung3"])
        r4_files = tuning_pool  # all 800 tuning files!
        active_configs = all_configs
        keep1, keep2, keep3 = 8, 4, 2
        log_path = DEFAULT_LOG
        summary_path = DEFAULT_SUMMARY
        best_path = DEFAULT_BEST
        tmp_dir = DEFAULT_TMP

    tmp_dir.mkdir(parents=True, exist_ok=True)
    cfg_dir = tmp_dir / "configs"
    cfg_dir.mkdir(parents=True, exist_ok=True)
    cfg_paths: dict[str, Path] = {}
    for cid, cfg in active_configs:
        p = cfg_dir / f"{cid}.json"
        with open(p, "w", encoding="utf-8") as f:
            json.dump(cfg, f)
        cfg_paths[cid] = p

    eff_sec = max(1.0, args.time_limit - args.safety_margin)
    est_tasks = (
        len(active_configs) * len(r1_files)
        + keep1 * len(set(r2_files) - set(r1_files))
        + keep2 * len(set(r3_files) - set(r2_files))
        + keep3 * len(set(r4_files) - set(r3_files))
    )
    est_min = (est_tasks * eff_sec / workers) / 60.0
    print("=" * 72, flush=True)
    print("TUNING PLAN (tuning_pool ONLY; held_out untouched)", flush=True)
    print(f"  Binary      : {rust_bin}", flush=True)
    print(f"  Workers     : {workers} (max 7)", flush=True)
    print(f"  Budget/file : time_limit={args.time_limit}s, safety_margin={args.safety_margin}s (~{eff_sec}s active)", flush=True)
    print(f"  Schedule    : R1({len(active_configs)}x{len(r1_files)}) -> R2({keep1}x{len(r2_files)}) -> R3({keep2}x{len(r3_files)}) -> R4({keep3}x{len(r4_files)})", flush=True)
    print(f"  Est. tasks  : {est_tasks} | Est. wall time: ~{est_min:.1f} min", flush=True)
    print("=" * 72, flush=True)

    done_map = _load_log(log_path)
    t_start = time.perf_counter()

    r1_stats = _run_rung(
        "rung1", active_configs, r1_files, cfg_paths, train_root, rust_bin, tmp_dir, log_path, done_map,
        workers, args.time_limit, args.safety_margin,
    )
    top1 = [s for s in r1_stats if s["all_valid"]][:keep1]
    if not top1:
        raise RuntimeError("No valid configuration survived rung1")

    r2_configs = [(s["config_id"], cfg_map[s["config_id"]]) for s in top1]
    r2_stats = _run_rung(
        "rung2", r2_configs, r2_files, cfg_paths, train_root, rust_bin, tmp_dir, log_path, done_map,
        workers, args.time_limit, args.safety_margin,
    )
    top2 = [s for s in r2_stats if s["all_valid"]][:keep2]
    if not top2:
        raise RuntimeError("No valid configuration survived rung2")

    r3_configs = [(s["config_id"], cfg_map[s["config_id"]]) for s in top2]
    r3_stats = _run_rung(
        "rung3", r3_configs, r3_files, cfg_paths, train_root, rust_bin, tmp_dir, log_path, done_map,
        workers, args.time_limit, args.safety_margin,
    )
    top3 = [s for s in r3_stats if s["all_valid"]][:keep3]
    if not top3:
        raise RuntimeError("No valid configuration survived rung3")

    r4_configs = [(s["config_id"], cfg_map[s["config_id"]]) for s in top3]
    r4_stats = _run_rung(
        "rung4_pool800", r4_configs, r4_files, cfg_paths, train_root, rust_bin, tmp_dir, log_path, done_map,
        workers, args.time_limit, args.safety_margin,
    )
    valid_r4 = [s for s in r4_stats if s["all_valid"]]
    if not valid_r4:
        raise RuntimeError("No valid configuration survived rung4_pool800")

    winner_stat = valid_r4[0]
    winner_id = winner_stat["config_id"]
    winner_cfg = dict(cfg_map[winner_id])
    winner_cfg["time_limit"] = 85.0
    winner_cfg["safety_margin"] = 3.0
    winner_cfg["threads"] = 1

    best_payload = {
        "config_id": winner_id,
        "tuning_time_limit": args.time_limit,
        "tuning_safety_margin": args.safety_margin,
        "tuning_pool_metrics": winner_stat,
        "config": winner_cfg,
    }
    best_path.parent.mkdir(parents=True, exist_ok=True)
    with open(best_path, "w", encoding="utf-8") as f:
        json.dump(best_payload, f, indent=2)

    summary_payload = {
        "smoke": args.smoke,
        "wall_sec": round(time.perf_counter() - t_start, 2),
        "tuning_budget": {"time_limit": args.time_limit, "safety_margin": args.safety_margin},
        "rung1": r1_stats,
        "rung2": r2_stats,
        "rung3": r3_stats,
        "rung4_pool800": r4_stats,
        "winner": best_payload,
    }
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(summary_payload, f, indent=2)

    shutil.rmtree(tmp_dir, ignore_errors=True)
    print(
        f"TUNING COMPLETE ({summary_payload['wall_sec']}s) | Winner={winner_id} | "
        f"800-file mean={winner_stat['mean_util']*100:.4f}% | max_sec={winner_stat['max_sec']:.2f}s",
        flush=True,
    )


if __name__ == "__main__":
    main()
