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

ROOT = Path(__file__).resolve().parent.parent
PYTHON_DIR = ROOT / "python"
if str(PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(PYTHON_DIR))

from kiem_tra import validate_layout
from xep_hinh import pack_data


def _find_train_dir(explicit: str | None) -> Path:
    if explicit:
        p = Path(explicit)
        if p.is_dir():
            return p
        raise FileNotFoundError(f"Train directory not found: {explicit}")
    candidates = [
        ROOT / "ITHackathon" / "train",
        ROOT.parent / "hackathon2026" / "ITHackathon" / "train",
    ]
    for c in candidates:
        if c.is_dir():
            return c
    raise FileNotFoundError("Could not locate ITHackathon/train directory")


def _find_rust_bin(explicit: str | None) -> Path:
    if explicit:
        p = Path(explicit)
        if p.is_file():
            return p
        raise FileNotFoundError(f"Rust binary not found: {explicit}")
    exe_name = "xep_rust.exe" if os.name == "nt" else "xep_rust"
    candidates = [
        ROOT / "rust" / "target" / "release" / exe_name,
        ROOT / "rust" / "target" / "debug" / exe_name,
    ]
    for c in candidates:
        if c.is_file():
            return c
    raise FileNotFoundError(
        f"Rust binary not found; build it first with: cargo build --release --manifest-path {ROOT / 'rust' / 'Cargo.toml'}"
    )


def _run_one(file_path_str: str, rust_bin_str: str, time_limit: float | None) -> dict:
    file_path = Path(file_path_str)
    with open(file_path, encoding="utf-8") as f:
        data = json.load(f)

    py_cfg = {"time_limit": time_limit} if time_limit is not None else {}
    t0 = time.perf_counter()
    py_res = pack_data(data, {**py_cfg, "t_start": time.time()})
    py_sec = time.perf_counter() - t0
    py_val = validate_layout(data, py_res)

    with tempfile.TemporaryDirectory() as tmpdir:
        out_json = Path(tmpdir) / "out.json"
        cmd = [rust_bin_str, str(file_path), str(out_json)]
        if time_limit is not None:
            cmd.extend(["--time-limit", str(time_limit)])
        t1 = time.perf_counter()
        proc = subprocess.run(cmd, capture_output=True, text=True)
        rs_sec = time.perf_counter() - t1
        if proc.returncode != 0:
            raise RuntimeError(
                f"xep_rust failed on {file_path.name} (code {proc.returncode}): {proc.stderr.strip()}"
            )
        with open(out_json, encoding="utf-8") as f:
            rs_res = json.load(f)
    rs_val = validate_layout(data, rs_res)

    return {
        "file": file_path.name,
        "py_valid": bool(py_val["valid"]),
        "rs_valid": bool(rs_val["valid"]),
        "py_sets": int(py_val["sets"]),
        "rs_sets": int(rs_val["sets"]),
        "py_util": float(py_val["util"]),
        "rs_util": float(rs_val["util"]),
        "py_sec": float(py_sec),
        "rs_sec": float(rs_sec),
        "rs_errors": rs_val["errors"][:3],
    }


def main():
    parser = argparse.ArgumentParser(
        description="Compare Python (xep_hinh.py) and Rust (xep_rust) packers on train files."
    )
    parser.add_argument("--files", type=int, default=20, help="Number of train files (default: 20)")
    parser.add_argument("--extra", nargs="*", default=[], help="Additional train filenames or paths to include")
    parser.add_argument("--data-dir", type=str, default=None, help="Path to ITHackathon/train")
    parser.add_argument("--rust-bin", type=str, default=None, help="Path to xep_rust executable")
    parser.add_argument("--time-limit", type=float, default=None, help="Override time limit in seconds")
    parser.add_argument(
        "--workers",
        type=int,
        default=1,
        help="Parallel worker processes (1..7, default: 1)",
    )
    args = parser.parse_args()

    workers = max(1, min(args.workers, 7))
    train_dir = _find_train_dir(args.data_dir)
    rust_bin = _find_rust_bin(args.rust_bin)

    all_files = sorted(train_dir.glob("set_*.json"))[: args.files]
    seen = {p.resolve() for p in all_files}
    for extra in args.extra:
        p = Path(extra)
        if not p.exists():
            p = train_dir / extra
        if not p.exists():
            raise FileNotFoundError(f"Extra file not found: {extra}")
        if p.resolve() not in seen:
            all_files.append(p)
            seen.add(p.resolve())

    if not all_files:
        print("No input files selected.", file=sys.stderr)
        sys.exit(1)

    if workers == 1:
        rows = [_run_one(str(p), str(rust_bin), args.time_limit) for p in all_files]
    else:
        with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
            rows = list(
                pool.map(
                    _run_one,
                    [str(p) for p in all_files],
                    [str(rust_bin)] * len(all_files),
                    [args.time_limit] * len(all_files),
                )
            )

    header = f"{'file':<16} | {'valid(py/rs)':<12} | {'sets(py/rs)':<11} | {'util(py/rs)':<17} | {'seconds(py/rs)':<17}"
    print(header)
    print("-" * len(header))
    for r in rows:
        v_str = f"{'T' if r['py_valid'] else 'F'}/{'T' if r['rs_valid'] else 'F'}"
        s_str = f"{r['py_sets']}/{r['rs_sets']}"
        u_str = f"{r['py_util']*100:6.2f}%/{r['rs_util']*100:6.2f}%"
        t_str = f"{r['py_sec']:7.3f}s/{r['rs_sec']:6.3f}s"
        print(f"{r['file']:<16} | {v_str:<12} | {s_str:<11} | {u_str:<17} | {t_str:<17}")
        if r["rs_errors"]:
            print(f"  RS ERRORS: {r['rs_errors']}")

    n = len(rows)
    py_valid_cnt = sum(1 for r in rows if r["py_valid"])
    rs_valid_cnt = sum(1 for r in rows if r["rs_valid"])
    mean_py_util = sum(r["py_util"] for r in rows) / n * 100.0
    mean_rs_util = sum(r["rs_util"] for r in rows) / n * 100.0
    mean_py_sec = sum(r["py_sec"] for r in rows) / n
    mean_rs_sec = sum(r["rs_sec"] for r in rows) / n
    speedup = mean_py_sec / mean_rs_sec if mean_rs_sec > 0 else float("inf")

    print("-" * len(header))
    print(
        f"Summary ({n} files): valid py={py_valid_cnt}/{n}, rs={rs_valid_cnt}/{n} | "
        f"mean util py={mean_py_util:.2f}%, rs={mean_rs_util:.2f}% (delta={mean_rs_util - mean_py_util:+.2f} pp) | "
        f"mean sec py={mean_py_sec:.3f}s, rs={mean_rs_sec:.3f}s (speedup={speedup:.2f}x)"
    )


if __name__ == "__main__":
    main()
