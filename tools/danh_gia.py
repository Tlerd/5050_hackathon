# Thiết lập số luồng BLAS/OMP bằng 1 trước khi nạp numpy/shapely để tránh tranh chấp CPU
import os

os.environ["OMP_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"

# argparse cho chạy thử, json/sys/time cho đọc ghi kết quả và đo thời gian, multiprocessing cho Pool(14)
import argparse, json, multiprocessing, sys, time
# Path để giải quyết đường dẫn tương đối từ gốc dự án
from pathlib import Path
# numpy dùng cho tính phân vị và bootstrap ghép cặp
import numpy as np

# Thêm thư mục python vào sys.path để gọi trực tiếp pack_data và validate_layout
ROOT = Path(__file__).resolve().parent.parent
PYTHON_DIR = ROOT / "python"
if str(PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(PYTHON_DIR))

from xep_hinh import DEFAULT_CFG, pack_data
from kiem_tra import validate_layout

# Tập khóa hợp lệ của một cấu hình toàn cục nhằm bảo đảm không có cache hay lookup theo từng file
ALLOWED_CFG_KEYS = {"angles", "ordering", "anchors", "gap", "check_gap", "time_limit"}


def _init_worker():
    # Bảo đảm mọi worker trên Windows giữ giới hạn 1 luồng BLAS/OMP
    os.environ["OMP_NUM_THREADS"] = "1"
    os.environ["OPENBLAS_NUM_THREADS"] = "1"
    os.environ["MKL_NUM_THREADS"] = "1"


def _trich_cau_hinh_toan_cuc(raw):
    # Trích đúng 6 tham số toàn cục từ best_config.json để tránh rò rỉ metadata vào bộ xếp
    cfg = {k: raw[k] for k in ALLOWED_CFG_KEYS if k in raw}
    if set(cfg.keys()) != ALLOWED_CFG_KEYS:
        thieu = ALLOWED_CFG_KEYS - set(cfg.keys())
        raise ValueError(f"Thieu khoa cau hinh toan cuc: {thieu}")
    return cfg


def _danh_gia_mot_file(task):
    # Chạy một cấu hình (baseline hoặc best) trên một file held-out và kiểm chứng bằng validate_layout
    label, cfg, rel_path = task
    with open(ROOT / rel_path, encoding="utf-8") as f:
        de = json.load(f)
    t0 = time.perf_counter()
    kq = pack_data(de, cfg)
    sec = time.perf_counter() - t0
    val = validate_layout(de, kq)
    return {
        "label": label,
        "file": rel_path,
        "valid": bool(val["valid"]),
        "util": float(val["util"]),
        "sets": int(val["sets"]),
        "waste_mm2": int(val["waste_mm2"]),
        "sec": round(float(sec), 4),
        "errors": val["errors"][:5],
    }


def _tai_log_eval(log_path):
    # Đọc log JSONL hiện có để có thể chạy tiếp nếu bị gián đoạn giữa chừng
    done = {}
    if not log_path.exists():
        return done
    with open(log_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            done[(rec["label"], rec["file"])] = rec
    return done


def _tong_hop_ket_qua(label, file_list, done_map):
    # Tính trung bình, trung vị, p95 tỉ lệ dùng vải và phân vị thời gian cho một cấu hình
    recs = [done_map[(label, fp)] for fp in file_list]
    utils = np.array([r["util"] for r in recs], dtype=float)
    secs = np.array([r["sec"] for r in recs], dtype=float)
    valid_count = sum(1 for r in recs if r["valid"])
    under_115 = sum(1 for r in recs if r["sec"] < 115.0)
    return {
        "n_files": len(file_list),
        "valid_count": valid_count,
        "all_valid": valid_count == len(file_list),
        "mean_util": float(np.mean(utils)),
        "median_util": float(np.median(utils)),
        "p95_util": float(np.percentile(utils, 95)),
        "min_util": float(np.min(utils)),
        "max_util": float(np.max(utils)),
        "mean_sec": float(np.mean(secs)),
        "median_sec": float(np.median(secs)),
        "p95_sec": float(np.percentile(secs, 95)),
        "max_sec": float(np.max(secs)),
        "under_115s_count": under_115,
        "all_under_115s": under_115 == len(file_list),
    }


def _paired_bootstrap_ci(base_utils, best_utils, n_boot=10000, seed=42):
    # Tính khoảng tin cậy bootstrap ghép cặp 95% cho hiệu số (best - baseline) theo điểm phần trăm
    diffs = (np.asarray(best_utils, dtype=float) - np.asarray(base_utils, dtype=float)) * 100.0
    n = len(diffs)
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, n, size=(n_boot, n))
    boot_means = diffs[idx].mean(axis=1)
    ci_low, ci_high = np.percentile(boot_means, [2.5, 97.5]).tolist()
    return {
        "mean_delta_pp": float(np.mean(diffs)),
        "ci95_low_pp": float(ci_low),
        "ci95_high_pp": float(ci_high),
        "n_boot": int(n_boot),
        "seed": int(seed),
    }


def main():
    # Hỗ trợ --smoke để kiểm thử trên 3 file và các cờ chọn đường dẫn đầu vào/đầu ra
    parser = argparse.ArgumentParser()
    parser.add_argument("--smoke", action="store_true", help="Chay thu nghiem tren 3 file held-out")
    parser.add_argument("--workers", type=int, default=14, help="So worker song song")
    parser.add_argument("--best-config", default="results/best_config.json", help="Duong dan file best_config.json")
    args = parser.parse_args()

    # Đọc danh sách file held-out và metadata phân tầng
    with open(ROOT / "splits" / "split_seed42.json", encoding="utf-8") as f:
        split_data = json.load(f)
    files_meta = split_data["files"]

    best_path = Path(args.best_config)
    if not best_path.is_absolute():
        best_path = ROOT / best_path
    with open(best_path, encoding="utf-8") as f:
        best_raw = json.load(f)
    best_cfg = _trich_cau_hinh_toan_cuc(best_raw)
    base_cfg = _trich_cau_hinh_toan_cuc(DEFAULT_CFG)

    if args.smoke:
        # Chế độ smoke test: chạy đúng 3 file held-out đầu tiên và ghi ra file smoke riêng
        eval_files = split_data["held_out"][:3]
        log_path = ROOT / "results" / "smoke_eval_log.jsonl"
        out_path = ROOT / "results" / "smoke_eval_heldout.json"
    else:
        # Chế độ chính thức: chạy toàn bộ 200 file held-out đã khóa
        eval_files = split_data["held_out"]
        log_path = ROOT / "results" / "eval_heldout_log.jsonl"
        out_path = ROOT / "results" / "eval_heldout.json"

    # Nạp log đã chạy để hỗ trợ resume
    done_map = _tai_log_eval(log_path)
    tasks = []
    for label, cfg in (("baseline", base_cfg), ("best", best_cfg)):
        for fp in eval_files:
            if (label, fp) not in done_map:
                tasks.append((label, cfg, fp))
    # Xếp file có nhiều mảnh hơn chạy trước để cân bằng tải giữa 14 worker
    tasks.sort(key=lambda t: (-files_meta[t[2]]["piece_count"], t[0], t[2]))

    t_start = time.perf_counter()
    if tasks:
        print(f"[eval] Bat dau {len(tasks)} tac vu moi (da co {2 * len(eval_files) - len(tasks)}).", flush=True)
        log_path.parent.mkdir(parents=True, exist_ok=True)
        with multiprocessing.Pool(processes=args.workers, initializer=_init_worker) as pool:
            with open(log_path, "a", encoding="utf-8") as log_f:
                for idx, rec in enumerate(pool.imap_unordered(_danh_gia_mot_file, tasks, chunksize=1), 1):
                    done_map[(rec["label"], rec["file"])] = rec
                    log_f.write(json.dumps(rec) + "\n")
                    log_f.flush()
                    if idx % 20 == 0 or idx == len(tasks):
                        elapsed = time.perf_counter() - t_start
                        rate = idx / max(elapsed, 1e-6)
                        eta = (len(tasks) - idx) / max(rate, 1e-6)
                        print(
                            f"[eval] {idx}/{len(tasks)} | elapsed={elapsed:.1f}s | eta={eta:.1f}s | {rec['label']} {rec['file'].split('/')[-1]} valid={rec['valid']} util={rec['util']:.4f} sec={rec['sec']:.1f}s",
                            flush=True,
                        )
    else:
        print("[eval] Tat ca tac vu da co trong log, tien hanh tong hop.", flush=True)

    # Tổng hợp số liệu baseline và best trên tập held-out
    base_summary = _tong_hop_ket_qua("baseline", eval_files, done_map)
    best_summary = _tong_hop_ket_qua("best", eval_files, done_map)

    # Tính chênh lệch theo từng tầng (3x3) để phát hiện suy giảm cục bộ
    per_stratum = {}
    strata_names = sorted({files_meta[fp]["stratum"] for fp in eval_files})
    for st in strata_names:
        st_files = [fp for fp in eval_files if files_meta[fp]["stratum"] == st]
        b_u = float(np.mean([done_map[("baseline", fp)]["util"] for fp in st_files]))
        w_u = float(np.mean([done_map[("best", fp)]["util"] for fp in st_files]))
        per_stratum[st] = {
            "count": len(st_files),
            "baseline_mean_util": b_u,
            "best_mean_util": w_u,
            "delta_pp": (w_u - b_u) * 100.0,
        }

    # Tính paired bootstrap 95% CI cho mức tăng tỉ lệ dùng vải
    base_utils = [done_map[("baseline", fp)]["util"] for fp in eval_files]
    best_utils = [done_map[("best", fp)]["util"] for fp in eval_files]
    boot = _paired_bootstrap_ci(base_utils, best_utils)

    # Kiểm tra từng tiêu chí nghiệm thu của Section 4
    min_stratum_delta_pp = min(v["delta_pp"] for v in per_stratum.values())
    criteria = {
        "validity_all_pass": bool(best_summary["all_valid"]),
        "fabric_delta_ge_1_5pp": bool(boot["mean_delta_pp"] >= 1.5),
        "fabric_mean_ge_70pct": bool(best_summary["mean_util"] >= 0.70),
        "paired_bootstrap_ci_gt_0": bool(boot["ci95_low_pp"] > 0.0),
        "no_stratum_regresses_gt_0_5pp": bool(min_stratum_delta_pp >= -0.5),
        "runtime_all_under_115s": bool(best_summary["all_under_115s"]),
        "runtime_median_le_30s": bool(best_summary["median_sec"] <= 30.0),
        "runtime_p95_le_90s": bool(best_summary["p95_sec"] <= 90.0),
        "generalization_global_cfg_only": bool(set(best_cfg.keys()) == ALLOWED_CFG_KEYS),
    }
    all_passed = all(criteria.values())

    # Lưu báo cáo đánh giá cuối cùng ra JSON
    report = {
        "smoke": args.smoke,
        "n_files": len(eval_files),
        "wall_sec": round(time.perf_counter() - t_start, 2),
        "best_config_id": best_raw.get("config_id", "unknown"),
        "best_config": best_cfg,
        "baseline_config": base_cfg,
        "baseline": base_summary,
        "best": best_summary,
        "paired_bootstrap": boot,
        "min_stratum_delta_pp": float(min_stratum_delta_pp),
        "per_stratum": per_stratum,
        "criteria": criteria,
        "all_passed": all_passed,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(
        f"EVAL DONE | all_passed={all_passed} | base={base_summary['mean_util']:.2%} | best={best_summary['mean_util']:.2%} | delta={boot['mean_delta_pp']:+.2f}pp (CI95 [{boot['ci95_low_pp']:+.2f}, {boot['ci95_high_pp']:+.2f}]) | p95_sec={best_summary['p95_sec']:.2f}s | max_sec={best_summary['max_sec']:.2f}s",
        flush=True,
    )


if __name__ == "__main__":
    main()
