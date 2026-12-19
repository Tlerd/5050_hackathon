# Final held-out evaluation (200 files): Arm A (default) vs Arm B (deep search).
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
DEFAULT_BEST_CFG = ROOT / "results" / "rust_sau_best_config.json"
DEFAULT_LOG = ROOT / "results" / "rust_sau_eval_log.jsonl"
DEFAULT_SUMMARY = ROOT / "results" / "rust_sau_eval_summary.json"
DEFAULT_TMP = ROOT / "results" / "rust_sau_tmp"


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


def _load_eval_log(log_path: Path) -> dict[tuple[str, str], dict]:
    done: dict[tuple[str, str], dict] = {}
    if not log_path.exists():
        return done
    with open(log_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            done[(row["arm"], row["file"])] = row
    return done


def _run_one_arm(args_tuple: tuple[str, str, str, str, str, str | None, float, float]) -> dict:
    arm, rel_file, in_path_str, bin_str, tmp_dir_str, cfg_path_str, time_limit, safety_margin = args_tuple
    tmp_dir = Path(tmp_dir_str)
    stem = Path(in_path_str).stem
    out_json = tmp_dir / f"{arm}__{stem}.json"
    out_part = tmp_dir / f"{arm}__{stem}.json.part"
    meta_json = tmp_dir / f"{arm}__{stem}.timing.json"
    meta_part = tmp_dir / f"{arm}__{stem}.timing.json.part"

    if out_json.is_file() and meta_json.is_file():
        with open(meta_json, encoding="utf-8") as f:
            return json.load(f)

    for p in (out_part, meta_part):
        if p.exists():
            p.unlink()

    if arm == "default":
        cmd = [
            bin_str,
            in_path_str,
            str(out_part),
            "--mode",
            "default",
            "--time-limit",
            str(time_limit),
            "--safety-margin",
            str(safety_margin),
            "--threads",
            "1",
        ]
    else:
        cmd = [
            bin_str,
            in_path_str,
            str(out_part),
            "--time-limit",
            str(time_limit),
            "--safety-margin",
            str(safety_margin),
            "--threads",
            "1",
            "--stats",
        ]
        if cfg_path_str is not None:
            cmd.extend(["--config", cfg_path_str])

    t0 = time.perf_counter()
    proc = subprocess.run(cmd, capture_output=True, text=True)
    sec = time.perf_counter() - t0

    if proc.returncode == 0 and out_part.is_file():
        os.replace(out_part, out_json)
    elif out_part.exists():
        out_part.unlink()

    best_attempt = "default"
    attempts = 1
    tail_attempts = 0
    for line in proc.stderr.splitlines():
        if line.startswith("STATS="):
            try:
                st = json.loads(line[6:])
                best_attempt = st.get("best_attempt", best_attempt)
                attempts = int(st.get("attempts", 1))
                tail_attempts = int(st.get("tail_attempts", 0))
            except Exception:
                pass

    meta = {
        "arm": arm,
        "file": rel_file,
        "in_path": in_path_str,
        "out_path": str(out_json),
        "sec": round(sec, 4),
        "returncode": int(proc.returncode),
        "best_attempt": best_attempt,
        "attempts": attempts,
        "tail_attempts": tail_attempts,
        "stderr": proc.stderr.strip()[:400],
    }
    with open(meta_part, "w", encoding="utf-8") as f:
        json.dump(meta, f)
    os.replace(meta_part, meta_json)
    return meta


def _validate_one(meta: dict) -> dict:
    out_path = Path(meta["out_path"])
    if meta["returncode"] != 0 or not out_path.is_file():
        return {
            "arm": meta["arm"],
            "file": meta["file"],
            "valid": False,
            "util": 0.0,
            "sets": 0,
            "waste_mm2": 0,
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
    return {
        "arm": meta["arm"],
        "file": meta["file"],
        "valid": bool(val["valid"]),
        "util": float(val["util"]),
        "sets": int(val["sets"]),
        "waste_mm2": int(val["waste_mm2"]),
        "sec": meta["sec"],
        "best_attempt": meta["best_attempt"],
        "attempts": meta["attempts"],
        "tail_attempts": meta["tail_attempts"],
        "errors": list(val["errors"][:5]),
    }


def _arm_summary(arm: str, files: list[str], done: dict[tuple[str, str], dict]) -> dict:
    recs = [done[(arm, fp)] for fp in files]
    utils = np.array([r["util"] for r in recs], dtype=float)
    secs = np.array([r["sec"] for r in recs], dtype=float)
    invalid_files = [r["file"] for r in recs if not r["valid"]]
    empty_files = [r["file"] for r in recs if r["sets"] == 0]
    min_idx = int(np.argmin(utils))
    max_idx = int(np.argmax(utils))
    return {
        "arm": arm,
        "n": len(recs),
        "valid": len(recs) - len(invalid_files),
        "invalid": len(invalid_files),
        "invalid_files": invalid_files,
        "empty": len(empty_files),
        "empty_files": empty_files,
        "util_mean": float(utils.mean()),
        "util_median": float(np.median(utils)),
        "util_min": float(utils.min()),
        "util_min_file": recs[min_idx]["file"],
        "util_max": float(utils.max()),
        "util_max_file": recs[max_idx]["file"],
        "sec_mean": float(secs.mean()),
        "sec_median": float(np.median(secs)),
        "sec_p95": float(np.percentile(secs, 95)),
        "sec_max": float(secs.max()),
        "under_90s": sum(1 for s in secs if s < 90.0),
    }


def _paired_bootstrap_ci(
    base_utils: np.ndarray,
    deep_utils: np.ndarray,
    n_boot: int = 10000,
    seed: int = 42,
) -> dict:
    diffs_pp = (deep_utils - base_utils) * 100.0
    n = len(diffs_pp)
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, n, size=(n_boot, n))
    boot_means = diffs_pp[idx].mean(axis=1)
    ci_low, ci_high = np.percentile(boot_means, [2.5, 97.5]).tolist()
    return {
        "mean_delta_pp": float(diffs_pp.mean()),
        "ci95_low_pp": float(ci_low),
        "ci95_high_pp": float(ci_high),
        "n_boot": int(n_boot),
        "seed": int(seed),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Final held-out evaluation: default vs deep Rust search.")
    parser.add_argument("--config", type=str, default=str(DEFAULT_BEST_CFG))
    parser.add_argument("--time-limit", type=float, default=85.0)
    parser.add_argument("--safety-margin", type=float, default=3.0)
    parser.add_argument("--workers", type=int, default=MAX_WORKERS)
    parser.add_argument("--log", type=str, default=str(DEFAULT_LOG))
    parser.add_argument("--summary", type=str, default=str(DEFAULT_SUMMARY))
    parser.add_argument("--tmp-dir", type=str, default=str(DEFAULT_TMP))
    parser.add_argument("--keep-tmp", action="store_true")
    args = parser.parse_args()

    workers = max(1, min(args.workers, MAX_WORKERS))
    train_root = _find_train_root()
    rust_bin = _find_rust_bin()

    with open(ROOT / "splits" / "split_seed42.json", encoding="utf-8") as f:
        split = json.load(f)
    held_out = list(split["held_out"])
    files_meta = split["files"]

    with open(args.config, encoding="utf-8") as f:
        best_payload = json.load(f)
    raw_cfg = best_payload["config"] if "config" in best_payload else best_payload

    tmp_dir = Path(args.tmp_dir)
    tmp_dir.mkdir(parents=True, exist_ok=True)
    frozen_cfg_path = tmp_dir / "frozen_deep_config.json"
    with open(frozen_cfg_path, "w", encoding="utf-8") as f:
        json.dump(raw_cfg, f, indent=2)

    log_path = Path(args.log)
    summary_path = Path(args.summary)
    log_path.parent.mkdir(parents=True, exist_ok=True)
    summary_path.parent.mkdir(parents=True, exist_ok=True)

    done = _load_eval_log(log_path)
    pending_tasks = []
    for arm, cfg_str in [("default", None), ("deep", str(frozen_cfg_path))]:
        for rel_file in held_out:
            if (arm, rel_file) not in done:
                pending_tasks.append(
                    (
                        arm,
                        rel_file,
                        str(train_root / rel_file),
                        str(rust_bin),
                        str(tmp_dir),
                        cfg_str,
                        args.time_limit,
                        args.safety_margin,
                    )
                )

    print(
        f"HELD-OUT EVAL | files={len(held_out)} x 2 arms | pending={len(pending_tasks)} | "
        f"workers={workers} | time_limit={args.time_limit}s | safety_margin={args.safety_margin}s",
        flush=True,
    )

    if pending_tasks:
        # Phase 1: run arms and record wall time without running validation concurrently.
        # Run default arm first, then deep arm.
        t_p1 = time.perf_counter()
        metas: list[dict] = []
        with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
            futs = [pool.submit(_run_one_arm, t) for t in pending_tasks]
            for i, fut in enumerate(concurrent.futures.as_completed(futs), 1):
                metas.append(fut.result())
                if i % 20 == 0 or i == len(pending_tasks):
                    el = time.perf_counter() - t_p1
                    rate = i / max(el, 1e-6)
                    eta = (len(pending_tasks) - i) / max(rate, 1e-6)
                    print(f"[Phase 1 - Run] {i}/{len(pending_tasks)} elapsed={el:.1f}s eta={eta:.1f}s", flush=True)

        # Phase 2: validate all layouts after timing finishes.
        t_p2 = time.perf_counter()
        metas.sort(key=lambda m: (m["arm"], m["file"]))
        with open(log_path, "a", encoding="utf-8") as lg:
            with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
                for i, rec in enumerate(pool.map(_validate_one, metas), 1):
                    done[(rec["arm"], rec["file"])] = rec
                    lg.write(json.dumps(rec) + "\n")
                    lg.flush()
                    if i % 40 == 0 or i == len(metas):
                        print(f"[Phase 2 - Validate] {i}/{len(metas)} ({time.perf_counter()-t_p2:.1f}s)", flush=True)

    arm_default = _arm_summary("default", held_out, done)
    arm_deep = _arm_summary("deep", held_out, done)

    base_utils = np.array([done[("default", fp)]["util"] for fp in held_out], dtype=float)
    deep_utils = np.array([done[("deep", fp)]["util"] for fp in held_out], dtype=float)
    bootstrap = _paired_bootstrap_ci(base_utils, deep_utils, n_boot=10000, seed=42)

    improved = 0
    equal = 0
    worse = 0
    diffs = []
    per_stratum: dict[str, dict] = {}
    for fp in held_out:
        rb = done[("default", fp)]
        rd = done[("deep", fp)]
        diff_pp = (rd["util"] - rb["util"]) * 100.0
        if rd["sets"] > rb["sets"]:
            improved += 1
        elif rd["sets"] == rb["sets"]:
            equal += 1
        else:
            worse += 1
        st = files_meta[fp]["stratum"]
        per_stratum.setdefault(st, {"base": [], "deep": []})
        per_stratum[st]["base"].append(rb["util"])
        per_stratum[st]["deep"].append(rd["util"])
        diffs.append(
            {
                "file": fp,
                "stratum": st,
                "default_sets": rb["sets"],
                "deep_sets": rd["sets"],
                "default_util": rb["util"],
                "deep_util": rd["util"],
                "delta_pp": round(diff_pp, 4),
                "default_sec": rb["sec"],
                "deep_sec": rd["sec"],
                "best_attempt": rd["best_attempt"],
            }
        )

    stratum_summary = {}
    for st in sorted(per_stratum):
        bu = np.array(per_stratum[st]["base"], dtype=float)
        du = np.array(per_stratum[st]["deep"], dtype=float)
        stratum_summary[st] = {
            "n": len(bu),
            "default_mean": float(bu.mean()),
            "deep_mean": float(du.mean()),
            "delta_pp": round(float((du.mean() - bu.mean()) * 100.0), 4),
        }

    diffs_desc = sorted(diffs, key=lambda x: (-x["delta_pp"], x["file"]))
    losses = [d for d in diffs_desc if d["delta_pp"] < -1e-9]
    losses.sort(key=lambda x: (x["delta_pp"], x["file"]))

    train_1000_mean = None
    ref_1000_path = ROOT / "results" / "rust_1000_tong_hop.json"
    if ref_1000_path.is_file():
        with open(ref_1000_path, encoding="utf-8") as f:
            train_1000_mean = float(json.load(f)["util_mean"])

    summary = {
        "config_id": best_payload.get("config_id", "custom"),
        "time_limit": args.time_limit,
        "safety_margin": args.safety_margin,
        "threads": 1,
        "train_1000_default_mean": train_1000_mean,
        "arm_default": arm_default,
        "arm_deep": arm_deep,
        "paired_comparison": {
            "improved": improved,
            "equal": equal,
            "worse": worse,
            **bootstrap,
            "top_5_gains": diffs_desc[:5],
            "losses": losses,
        },
        "per_stratum": stratum_summary,
    }

    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    if not args.keep_tmp and arm_default["valid"] == len(held_out) and arm_deep["valid"] == len(held_out):
        shutil.rmtree(tmp_dir, ignore_errors=True)

    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    main()
