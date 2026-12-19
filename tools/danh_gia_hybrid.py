# Final held-out evaluation (200 files): rust-sparrow-hybrid vs Rust deep & Rust default.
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
DEFAULT_BEST_CFG = ROOT / "results" / "hybrid_best_config.json"
DEFAULT_RUST_LOG = ROOT / "results" / "rust_sau_eval_log.jsonl"
DEFAULT_LOG = ROOT / "results" / "hybrid_eval_log.jsonl"
DEFAULT_SUMMARY = ROOT / "results" / "hybrid_eval_summary.json"
DEFAULT_TMP = ROOT / "results" / "hybrid_eval_tmp"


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


def _load_log(log_path: Path) -> dict[str, dict]:
    done: dict[str, dict] = {}
    if not log_path.exists():
        return done
    with open(log_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            done[row["file"]] = row
    return done


def _load_rust_baselines(log_path: Path) -> dict[tuple[str, str], dict]:
    refs: dict[tuple[str, str], dict] = {}
    with open(log_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            refs[(row["arm"], row["file"])] = row
    return refs


def _run_one(args_tuple: tuple[str, str, str, str, str | None, float, float]) -> dict:
    rel_file, in_path_str, bin_str, tmp_dir_str, cfg_path_str, time_limit, safety_margin = args_tuple
    tmp_dir = Path(tmp_dir_str)
    stem = Path(in_path_str).stem
    out_json = tmp_dir / f"hybrid__{stem}.json"
    out_part = tmp_dir / f"hybrid__{stem}.json.part"
    meta_json = tmp_dir / f"hybrid__{stem}.timing.json"
    meta_part = tmp_dir / f"hybrid__{stem}.timing.json.part"

    if out_json.is_file() and meta_json.is_file():
        with open(meta_json, encoding="utf-8") as f:
            return json.load(f)

    for p in (out_part, meta_part):
        if p.exists():
            p.unlink()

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

    best_attempt = "unknown"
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
        "arm": "hybrid",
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
            "arm": "hybrid",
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
        "arm": "hybrid",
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


def _paired_bootstrap_ci(
    base_utils: np.ndarray,
    new_utils: np.ndarray,
    n_boot: int = 10000,
    seed: int = 42,
) -> dict:
    diffs_pp = (new_utils - base_utils) * 100.0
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


def _summarize_arm(recs: list[dict]) -> dict:
    utils = np.array([r["util"] for r in recs], dtype=float)
    secs = np.array([r["sec"] for r in recs], dtype=float)
    invalid_files = [r["file"] for r in recs if not r["valid"]]
    empty_files = [r["file"] for r in recs if r["sets"] == 0]
    min_idx = int(np.argmin(utils))
    max_idx = int(np.argmax(utils))
    return {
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


def _compare_pair(
    name: str,
    held_out: list[str],
    files_meta: dict,
    hybrid_done: dict[str, dict],
    rust_refs: dict[tuple[str, str], dict],
    ref_arm: str,
) -> dict:
    base_utils = np.array([rust_refs[(ref_arm, fp)]["util"] for fp in held_out], dtype=float)
    hyb_utils = np.array([hybrid_done[fp]["util"] for fp in held_out], dtype=float)
    boot = _paired_bootstrap_ci(base_utils, hyb_utils)

    improved = 0
    equal = 0
    worse = 0
    set_gain_hist: dict[str, int] = {}
    diffs = []
    for fp in held_out:
        rb = rust_refs[(ref_arm, fp)]
        rh = hybrid_done[fp]
        ds = rh["sets"] - rb["sets"]
        if ds > 0:
            improved += 1
            set_gain_hist[f"+{ds}"] = set_gain_hist.get(f"+{ds}", 0) + 1
        elif ds == 0:
            equal += 1
        else:
            worse += 1
            set_gain_hist[str(ds)] = set_gain_hist.get(str(ds), 0) + 1
        diffs.append(
            {
                "file": fp,
                "stratum": files_meta[fp]["stratum"],
                f"{ref_arm}_sets": rb["sets"],
                "hybrid_sets": rh["sets"],
                "delta_sets": ds,
                f"{ref_arm}_util": rb["util"],
                "hybrid_util": rh["util"],
                "delta_pp": round((rh["util"] - rb["util"]) * 100.0, 4),
                "hybrid_sec": rh["sec"],
                "best_attempt": rh["best_attempt"],
            }
        )

    diffs_desc = sorted(diffs, key=lambda x: (-x["delta_pp"], x["file"]))
    losses = [d for d in diffs_desc if d["delta_pp"] < -1e-9]
    losses.sort(key=lambda x: (x["delta_pp"], x["file"]))
    return {
        "baseline_arm": name,
        "improved_sets_count": improved,
        "equal_sets_count": equal,
        "worse_sets_count": worse,
        "set_gain_histogram": dict(sorted(set_gain_hist.items())),
        **boot,
        "top_10_gains": diffs_desc[:10],
        "losses": losses,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="200-file held-out evaluation for rust-sparrow-hybrid.")
    parser.add_argument("--config", type=str, default=str(DEFAULT_BEST_CFG))
    parser.add_argument("--rust-log", type=str, default=str(DEFAULT_RUST_LOG))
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

    split = json.loads((ROOT / "splits" / "split_seed42.json").read_text(encoding="utf-8"))
    held_out = list(split["held_out"])
    files_meta = split["files"]
    rust_refs = _load_rust_baselines(Path(args.rust_log))

    best_payload = json.loads(Path(args.config).read_text(encoding="utf-8"))
    raw_cfg = best_payload["config"] if "config" in best_payload else best_payload

    tmp_dir = Path(args.tmp_dir)
    tmp_dir.mkdir(parents=True, exist_ok=True)
    frozen_cfg_path = tmp_dir / "frozen_hybrid_config.json"
    frozen_cfg_path.write_text(json.dumps(raw_cfg, indent=2), encoding="utf-8")

    log_path = Path(args.log)
    summary_path = Path(args.summary)
    log_path.parent.mkdir(parents=True, exist_ok=True)
    summary_path.parent.mkdir(parents=True, exist_ok=True)

    done = _load_log(log_path)
    pending = [
        (
            fp,
            str(train_root / fp),
            str(rust_bin),
            str(tmp_dir),
            str(frozen_cfg_path),
            args.time_limit,
            args.safety_margin,
        )
        for fp in held_out
        if fp not in done
    ]

    print(
        f"HYBRID HELD-OUT EVAL | files={len(held_out)} | pending={len(pending)} | "
        f"workers={workers} | time_limit={args.time_limit}s | safety_margin={args.safety_margin}s",
        flush=True,
    )

    if pending:
        t_p1 = time.perf_counter()
        metas: list[dict] = []
        with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
            futs = [pool.submit(_run_one, t) for t in pending]
            for i, fut in enumerate(concurrent.futures.as_completed(futs), 1):
                metas.append(fut.result())
                if i % 20 == 0 or i == len(pending):
                    el = time.perf_counter() - t_p1
                    rate = i / max(el, 1e-6)
                    eta = (len(pending) - i) / max(rate, 1e-6)
                    print(f"[Phase 1 - Run] {i}/{len(pending)} elapsed={el:.1f}s eta={eta:.1f}s", flush=True)

        t_p2 = time.perf_counter()
        metas.sort(key=lambda m: m["file"])
        with open(log_path, "a", encoding="utf-8") as lg:
            with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
                for i, rec in enumerate(pool.map(_validate_one, metas), 1):
                    done[rec["file"]] = rec
                    lg.write(json.dumps(rec) + "\n")
                    lg.flush()
                    if i % 40 == 0 or i == len(metas):
                        print(f"[Phase 2 - Validate] {i}/{len(metas)} ({time.perf_counter()-t_p2:.1f}s)", flush=True)

    hyb_recs = [done[fp] for fp in held_out]
    arm_hybrid = _summarize_arm(hyb_recs)
    arm_hybrid["sparrow_sep_best_count"] = sum(
        1 for r in hyb_recs if r["best_attempt"].startswith("sparrow_sep_")
    )

    vs_deep = _compare_pair("rust_deep", held_out, files_meta, done, rust_refs, "deep")
    vs_default = _compare_pair("rust_default", held_out, files_meta, done, rust_refs, "default")

    per_stratum = {}
    for st in sorted({files_meta[fp]["stratum"] for fp in held_out}):
        st_files = [fp for fp in held_out if files_meta[fp]["stratum"] == st]
        bu_def = np.array([rust_refs[("default", fp)]["util"] for fp in st_files], dtype=float)
        bu_deep = np.array([rust_refs[("deep", fp)]["util"] for fp in st_files], dtype=float)
        hu = np.array([done[fp]["util"] for fp in st_files], dtype=float)
        per_stratum[st] = {
            "n": len(st_files),
            "default_mean": float(bu_def.mean()),
            "deep_mean": float(bu_deep.mean()),
            "hybrid_mean": float(hu.mean()),
            "delta_vs_deep_pp": round(float((hu.mean() - bu_deep.mean()) * 100.0), 4),
            "delta_vs_default_pp": round(float((hu.mean() - bu_def.mean()) * 100.0), 4),
        }

    summary = {
        "config_id": best_payload.get("config_id", "custom"),
        "time_limit": args.time_limit,
        "safety_margin": args.safety_margin,
        "threads": 1,
        "arm_hybrid": arm_hybrid,
        "arm_rust_deep": _summarize_arm([rust_refs[("deep", fp)] for fp in held_out]),
        "arm_rust_default": _summarize_arm([rust_refs[("default", fp)] for fp in held_out]),
        "vs_rust_deep": vs_deep,
        "vs_rust_default": vs_default,
        "per_stratum": per_stratum,
    }

    summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    if not args.keep_tmp and arm_hybrid["valid"] == len(held_out):
        shutil.rmtree(tmp_dir, ignore_errors=True)
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    main()
