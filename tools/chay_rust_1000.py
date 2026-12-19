# Chạy bộ xếp Rust (xep_rust) trên toàn bộ 1000 file train, tách riêng pha đo giờ và pha kiểm tra
import os

# Giới hạn thư viện số học mỗi tiến trình còn 1 luồng để tránh tranh lõi CPU khi chạy song song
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

# Gắn thư mục python vào sys.path để dùng lại đúng hàm kiểm tra chuẩn của dự án
ROOT = Path(__file__).resolve().parent.parent
PYTHON_DIR = ROOT / "python"
if str(PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(PYTHON_DIR))

from kiem_tra import validate_layout

# Máy có 8 lõi vật lý: giới hạn tối đa 7 tiến trình song song để chừa 1 lõi cho hệ điều hành
MAX_WORKERS = 7
DEFAULT_LOG = ROOT / "results" / "rust_1000_log.jsonl"
DEFAULT_SUMMARY = ROOT / "results" / "rust_1000_tong_hop.json"
DEFAULT_TMP_DIR = ROOT / "results" / "rust_1000_tmp"


def _tim_thu_muc_train(explicit: str | None) -> Path:
    # Ưu tiên đường dẫn chỉ định, sau đó tìm trong worktree hiện tại hoặc worktree chính hackathon2026
    if explicit:
        p = Path(explicit)
        if p.is_dir():
            return p
        raise FileNotFoundError(f"Khong tim thay thu muc train: {explicit}")
    candidates = [
        Path(r"D:\idea\hackathon2026\ITHackathon\train"),
        ROOT / "ITHackathon" / "train",
        ROOT.parent / "hackathon2026" / "ITHackathon" / "train",
    ]
    for c in candidates:
        if c.is_dir():
            return c
    raise FileNotFoundError("Khong tim thay ITHackathon/train")


def _tim_binary_rust(explicit: str | None) -> Path:
    # Tìm file thực thi release của xep_rust để đo đúng hiệu năng phát hành
    if explicit:
        p = Path(explicit)
        if p.is_file():
            return p
        raise FileNotFoundError(f"Khong tim thay binary Rust: {explicit}")
    exe_name = "xep_rust.exe" if os.name == "nt" else "xep_rust"
    candidate = ROOT / "rust" / "target" / "release" / exe_name
    if candidate.is_file():
        return candidate
    raise FileNotFoundError(
        f"Chua build release binary tai {candidate}; chay cargo build --release trong rust/"
    )


def _tim_duong_dan_python(explicit_dir: str | None) -> tuple[Path | None, Path | None, Path | None]:
    # Tìm log chạy Python chuẩn ở worktree chính (hoặc worktree hiện tại) để đối chiếu tự động
    bases = []
    if explicit_dir:
        bases.append(Path(explicit_dir))
    bases.extend([
        Path(r"D:\idea\hackathon2026\results"),
        ROOT.parent / "hackathon2026" / "results",
        ROOT / "results",
    ])
    for b in bases:
        log1 = b / "chay_1000_dung_log.jsonl"
        if log1.is_file():
            lai = b / "chay_1000_dung_lai.jsonl"
            tong = b / "chay_1000_dung_tong_hop.json"
            return log1, (lai if lai.is_file() else None), (tong if tong.is_file() else None)
    return None, None, None


def _doc_log_jsonl(log_path: Path) -> dict[str, dict]:
    # Đọc log theo từng dòng để có thể chạy tiếp nếu bị ngắt giữa chừng
    records: dict[str, dict] = {}
    if not log_path.exists():
        return records
    with open(log_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            records[row["file"]] = row
    return records


def _chay_rust_mot_file(args_tuple: tuple[str, str, str, str]) -> dict:
    # Chạy xep_rust như một tiến trình mới và đo toàn bộ thời gian wall từ lúc gọi đến khi thoát
    rel_key, in_path_str, rust_bin_str, tmp_dir_str = args_tuple
    in_path = Path(in_path_str)
    tmp_dir = Path(tmp_dir_str)
    stem = in_path.stem
    out_json = tmp_dir / f"{stem}.json"
    out_part = tmp_dir / f"{stem}.json.part"
    meta_json = tmp_dir / f"{stem}.timing.json"
    meta_part = tmp_dir / f"{stem}.timing.json.part"

    # Nếu lần chạy trước đã xếp xong file này trong thư mục tạm thì dùng lại để không tốn thời gian chạy lại
    if out_json.is_file() and meta_json.is_file():
        with open(meta_json, encoding="utf-8") as f:
            return json.load(f)

    # Xóa file dở dang nếu trước đó tiến trình bị ngắt ngang
    for p in (out_part, meta_part):
        if p.exists():
            p.unlink()

    cmd = [rust_bin_str, str(in_path), str(out_part)]
    t0 = time.perf_counter()
    proc = subprocess.run(cmd, capture_output=True, text=True)
    sec = time.perf_counter() - t0

    # Đổi tên nguyên tử sau khi ghi xong để bảo đảm file tạm không bị hỏng một nửa
    if proc.returncode == 0 and out_part.is_file():
        os.replace(out_part, out_json)
    elif out_part.exists():
        out_part.unlink()

    meta = {
        "file": rel_key,
        "in_path": str(in_path),
        "out_path": str(out_json),
        "sec": round(sec, 4),
        "returncode": int(proc.returncode),
        "stderr": proc.stderr.strip()[:500],
    }
    with open(meta_part, "w", encoding="utf-8") as f:
        json.dump(meta, f)
    os.replace(meta_part, meta_json)
    return meta


def _kiem_tra_mot_file(meta: dict) -> dict:
    # Kiểm tra hình học đầu ra bằng đúng hàm validate_layout của Python sau khi pha đo giờ kết thúc
    rel_key = meta["file"]
    sec = float(meta["sec"])
    out_path = Path(meta["out_path"])

    if meta["returncode"] != 0 or not out_path.is_file():
        err_msg = meta["stderr"] or f"xep_rust thoat voi ma {meta['returncode']}"
        return {
            "file": rel_key,
            "valid": False,
            "util": 0.0,
            "sets": 0,
            "sec": sec,
            "errors": [err_msg],
        }

    with open(meta["in_path"], encoding="utf-8") as f:
        data = json.load(f)
    with open(out_path, encoding="utf-8") as f:
        layout = json.load(f)

    v = validate_layout(data, layout)
    return {
        "file": rel_key,
        "valid": bool(v["valid"]),
        "util": float(v["util"]),
        "sets": int(v["sets"]),
        "sec": sec,
        "errors": list(v["errors"][:3]),
    }


def _tinh_tong_hop(
    rs_records: list[dict],
    py_log1: Path | None,
    py_lai: Path | None,
    py_tong: Path | None,
) -> dict:
    # Gom các chỉ số thống kê của Rust và đối chiếu với kết quả Python đã lưu sẵn
    u = np.array([r["util"] for r in rs_records], dtype=float)
    s = np.array([r["sec"] for r in rs_records], dtype=float)

    invalid_files = [r["file"] for r in rs_records if not r["valid"]]
    empty_files = [r["file"] for r in rs_records if r["sets"] == 0]
    min_idx = int(np.argmin(u))
    max_idx = int(np.argmax(u))

    summary: dict = {
        "n": len(rs_records),
        "valid": sum(1 for r in rs_records if r["valid"]),
        "invalid": len(invalid_files),
        "invalid_files": invalid_files,
        "empty": len(empty_files),
        "empty_files": empty_files,
        "util_mean": float(u.mean()),
        "util_min": float(u.min()),
        "util_min_file": rs_records[min_idx]["file"],
        "util_max": float(u.max()),
        "util_max_file": rs_records[max_idx]["file"],
        "sec_median": float(np.median(s)),
        "sec_p95": float(np.percentile(s, 95)),
        "sec_max": float(s.max()),
        "sec_mean": float(s.mean()),
        "sec_total": float(s.sum()),
    }

    if py_log1 is None:
        return summary

    # Nạp log Python theo đúng thứ tự kết hợp lượt 1 và lượt chạy lại (nếu có) như chay_1000_dung.py
    py_map = _doc_log_jsonl(py_log1)
    if py_lai is not None:
        py_map.update(_doc_log_jsonl(py_lai))

    rs_by_name = {Path(r["file"]).name: r for r in rs_records}
    py_by_name = {Path(k).name: v for k, v in py_map.items()}
    common_names = sorted(set(rs_by_name) & set(py_by_name))

    if not common_names:
        return summary

    py_walls = np.array([py_by_name[n]["wall"] for n in common_names], dtype=float)
    py_utils = np.array([py_by_name[n]["util"] for n in common_names], dtype=float)

    lower = 0
    equal = 0
    higher = 0
    diffs = []
    for name in common_names:
        rs_r = rs_by_name[name]
        py_r = py_by_name[name]
        diff = rs_r["util"] - py_r["util"]
        if abs(diff) <= 1e-12:
            equal += 1
        elif diff < 0:
            lower += 1
        else:
            higher += 1
        diffs.append(
            {
                "file": name,
                "py_util": float(py_r["util"]),
                "rs_util": float(rs_r["util"]),
                "diff_pp": round(diff * 100.0, 4),
                "py_sets": int(py_r["sets"]),
                "rs_sets": int(rs_r["sets"]),
                "py_wall": float(py_r["wall"]),
                "rs_sec": float(rs_r["sec"]),
            }
        )

    # Sắp xếp tăng dần theo diff_pp để lấy 15 file Rust kém nhất và 5 file Rust tốt nhất
    diffs_sorted = sorted(diffs, key=lambda x: (x["rs_util"] - x["py_util"], x["file"]))
    py_tong_data = None
    if py_tong is not None:
        with open(py_tong, encoding="utf-8") as f:
            py_tong_data = json.load(f)

    summary["so_sanh_python"] = {
        "n_common": len(common_names),
        "py_util_mean": float(py_utils.mean()),
        "py_util_mean_tong_hop": float(py_tong_data["util_mean"]) if py_tong_data else None,
        "py_wall_median": float(np.median(py_walls)),
        "py_wall_p95": float(np.percentile(py_walls, 95)),
        "py_wall_max": float(py_walls.max()),
        "rust_lower": lower,
        "rust_equal": equal,
        "rust_higher": higher,
        "worst_15": diffs_sorted[:15],
        "best_5": list(reversed(diffs_sorted[-5:])),
    }
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Chay xep_rust tren 1000 file train va doi chieu Python.")
    parser.add_argument("--data-dir", type=str, default=None, help="Duong dan toi ITHackathon/train")
    parser.add_argument("--rust-bin", type=str, default=None, help="Duong dan toi xep_rust.exe")
    parser.add_argument("--py-results-dir", type=str, default=None, help="Thu muc chua log Python")
    parser.add_argument("--log", type=str, default=str(DEFAULT_LOG), help="File log JSONL dau ra")
    parser.add_argument("--summary", type=str, default=str(DEFAULT_SUMMARY), help="File JSON tong hop")
    parser.add_argument("--tmp-dir", type=str, default=str(DEFAULT_TMP_DIR), help="Thu muc tam chua layout")
    parser.add_argument("--workers", type=int, default=MAX_WORKERS, help="So tien trinh song song (toi da 7)")
    parser.add_argument("--keep-tmp", action="store_true", help="Giu lai thu muc tam sau khi chay xong")
    args = parser.parse_args()

    # Kẹp số worker trong khoảng 1..7 để không quá tải máy 8 lõi vật lý
    workers = max(1, min(args.workers, MAX_WORKERS))
    train_dir = _tim_thu_muc_train(args.data_dir)
    rust_bin = _tim_binary_rust(args.rust_bin)
    log_path = Path(args.log)
    summary_path = Path(args.summary)
    tmp_dir = Path(args.tmp_dir)
    log_path.parent.mkdir(parents=True, exist_ok=True)
    summary_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_dir.mkdir(parents=True, exist_ok=True)

    train_files = sorted(train_dir.glob("set_*.json"))
    if not train_files:
        raise RuntimeError(f"Khong tim thay file set_*.json trong {train_dir}")

    # Chuẩn hóa khóa file giống chay_1000_dung_log.jsonl để đối chiếu trực tiếp
    logged = _doc_log_jsonl(log_path)
    pending = []
    for p in train_files:
        rel_key = f"ITHackathon/train/{p.name}"
        if rel_key not in logged:
            pending.append((rel_key, p))

    print(
        f"Tong so file: {len(train_files)} | Da co trong log: {len(logged)} | Con lai: {len(pending)} | Workers: {workers}",
        flush=True,
    )

    if pending:
        # Pha 1: chỉ chạy xep_rust và đo thời gian wall để không bị pha kiểm tra làm nhiễu CPU
        t_phase1 = time.perf_counter()
        tasks = [(rel_key, str(p), str(rust_bin), str(tmp_dir)) for rel_key, p in pending]
        metas: list[dict] = []
        if workers == 1:
            for i, t in enumerate(tasks, 1):
                metas.append(_chay_rust_mot_file(t))
                if i % 25 == 0 or i == len(tasks):
                    print(f"[Pha 1 - Rust] {i}/{len(tasks)} ({time.perf_counter() - t_phase1:.1f}s)", flush=True)
        else:
            with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
                futures = [pool.submit(_chay_rust_mot_file, t) for t in tasks]
                for i, fut in enumerate(concurrent.futures.as_completed(futures), 1):
                    metas.append(fut.result())
                    if i % 25 == 0 or i == len(tasks):
                        print(f"[Pha 1 - Rust] {i}/{len(tasks)} ({time.perf_counter() - t_phase1:.1f}s)", flush=True)

        # Pha 2: dùng pool riêng để chạy validate_layout và ghi từng dòng vào log JSONL
        t_phase2 = time.perf_counter()
        metas.sort(key=lambda m: m["file"])
        with open(log_path, "a", encoding="utf-8") as lg:
            if workers == 1:
                for i, meta in enumerate(metas, 1):
                    rec = _kiem_tra_mot_file(meta)
                    logged[rec["file"]] = rec
                    lg.write(json.dumps(rec) + "\n")
                    lg.flush()
                    if i % 50 == 0 or i == len(metas):
                        print(f"[Pha 2 - Kiem tra] {i}/{len(metas)} ({time.perf_counter() - t_phase2:.1f}s)", flush=True)
            else:
                with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
                    for i, rec in enumerate(pool.map(_kiem_tra_mot_file, metas), 1):
                        logged[rec["file"]] = rec
                        lg.write(json.dumps(rec) + "\n")
                        lg.flush()
                        if i % 50 == 0 or i == len(metas):
                            print(f"[Pha 2 - Kiem tra] {i}/{len(metas)} ({time.perf_counter() - t_phase2:.1f}s)", flush=True)

    # Sắp xếp toàn bộ bản ghi theo tên file để tổng hợp và giữ thứ tự ổn định
    all_records = [logged[f"ITHackathon/train/{p.name}"] for p in train_files if f"ITHackathon/train/{p.name}" in logged]
    py_log1, py_lai, py_tong = _tim_duong_dan_python(args.py_results_dir)
    summary = _tinh_tong_hop(all_records, py_log1, py_lai, py_tong)
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    # Xóa thư mục tạm sau khi toàn bộ 1000 file đã được kiểm tra và lưu log đầy đủ
    if not args.keep_tmp and len(all_records) == len(train_files) and tmp_dir.exists():
        shutil.rmtree(tmp_dir, ignore_errors=True)

    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    main()
