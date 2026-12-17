# Thiết lập số luồng BLAS/OMP bằng 1 trước khi nạp numpy/shapely để tránh tranh chấp CPU khi chạy đa tiến trình
import os

os.environ["OMP_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"

# argparse cho chế độ chạy thử, json/sys/time cho đọc ghi log và đo thời gian, multiprocessing cho Pool(14)
import argparse, json, multiprocessing, sys, time
# Path giúp quản lý đường dẫn gốc dự án độc lập với thư mục làm việc hiện tại
from pathlib import Path
# numpy tính nhanh phân vị và trung bình hiệu năng các cấu hình
import numpy as np

# Thêm thư mục python vào sys.path để import trực tiếp pack_data và validate_layout trong cùng tiến trình
ROOT = Path(__file__).resolve().parent.parent
PYTHON_DIR = ROOT / "python"
if str(PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(PYTHON_DIR))

from xep_hinh import pack_data
from kiem_tra import validate_layout

# Tập giá trị lưới tham số toàn cục theo đúng Section 2 của kế hoạch
ANGLE_SETS = {
    8: [i * 45.0 for i in range(8)],
    12: [i * 30 for i in range(12)],
    16: [i * 22.5 for i in range(16)],
}
ORDERINGS = ["area_desc", "max_dim_desc", "bbox_area_desc"]
ANCHORS = ["2pt", "4pt", "6pt"]
GAP_PAIRS = [(1.003, 1.001), (1.01, 1.005)]
TIME_LIMITS_SWEEP = [90.0, 100.0, 110.0]


def _init_worker():
    # Bảo đảm mỗi worker spawn trên Windows giữ giới hạn 1 luồng BLAS/OMP
    os.environ["OMP_NUM_THREADS"] = "1"
    os.environ["OPENBLAS_NUM_THREADS"] = "1"
    os.environ["MKL_NUM_THREADS"] = "1"


def tao_luoi_cau_hinh():
    # Sinh đủ 54 cấu hình toàn cục (3 góc x 3 thứ tự x 3 điểm neo x 2 khe) với time_limit cố định 100s
    configs = []
    for n_ang, angles in ANGLE_SETS.items():
        for ordering in ORDERINGS:
            for anchors in ANCHORS:
                for gap, check_gap in GAP_PAIRS:
                    cfg_id = f"a{n_ang}_{ordering}_{anchors}_g{gap:.3f}_{check_gap:.3f}"
                    cfg = {
                        "angles": angles,
                        "ordering": ordering,
                        "anchors": anchors,
                        "gap": gap,
                        "check_gap": check_gap,
                        "time_limit": 100.0,
                    }
                    configs.append((cfg_id, cfg))
    return configs


def _chay_mot_tac_vu(task):
    # Chạy xếp hình và kiểm tra tính hợp lệ cho đúng một cặp (cấu hình, file đề) trong tiến trình worker
    cfg_id, cfg, rel_path = task
    with open(ROOT / rel_path, encoding="utf-8") as f:
        de = json.load(f)
    t0 = time.perf_counter()
    kq = pack_data(de, cfg)
    sec = time.perf_counter() - t0
    val = validate_layout(de, kq)
    # Chỉ trả về các chỉ số tổng hợp, tuyệt đối không lưu hay truyền lại layout
    return {
        "config_id": cfg_id,
        "time_limit": float(cfg["time_limit"]),
        "file": rel_path,
        "valid": bool(val["valid"]),
        "util": float(val["util"]),
        "sets": int(val["sets"]),
        "sec": round(float(sec), 4),
        "errors": val["errors"][:5],
    }


def _tai_log(log_path):
    # Đọc lại file log JSONL hiện có để hỗ trợ chạy tiếp (resume) mà không mất kết quả đã xong
    done = {}
    if not log_path.exists():
        return done
    with open(log_path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            key = (rec["config_id"], float(rec.get("time_limit", 100.0)), rec["file"])
            done[key] = rec
    return done


def _chay_lo(pool, tasks, files_meta, log_path, done_map, rung_name):
    # Lọc bỏ các tác vụ đã hoàn tất từ lần chạy trước để tiết kiệm thời gian khi resume
    pending = [t for t in tasks if (t[0], float(t[1]["time_limit"]), t[2]) not in done_map]
    # Sắp xếp giảm dần theo số mảnh để các file nặng chạy trước, tránh nghẽn cuối vòng
    pending.sort(key=lambda t: (-files_meta[t[2]]["piece_count"], t[0], t[2]))
    total = len(pending)
    if total == 0:
        print(f"[{rung_name}] Tat ca {len(tasks)} tac vu da co trong log, bo qua.")
        return

    print(f"[{rung_name}] Bat dau {total} tac vu moi (da co {len(tasks) - total}/{len(tasks)}).", flush=True)
    t_start = time.perf_counter()
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with open(log_path, "a", encoding="utf-8") as log_f:
        # Dùng imap_unordered với chunksize=1 để giữ 14 worker luôn bận đồng đều
        for idx, rec in enumerate(pool.imap_unordered(_chay_mot_tac_vu, pending, chunksize=1), 1):
            rec["rung"] = rung_name
            key = (rec["config_id"], float(rec["time_limit"]), rec["file"])
            done_map[key] = rec
            log_f.write(json.dumps(rec) + "\n")
            log_f.flush()
            if idx % 20 == 0 or idx == total:
                elapsed = time.perf_counter() - t_start
                rate = idx / max(elapsed, 1e-6)
                eta = (total - idx) / max(rate, 1e-6)
                print(
                    f"[{rung_name}] {idx}/{total} | elapsed={elapsed:.1f}s | eta={eta:.1f}s | last={rec['config_id']} {rec['file'].split('/')[-1]} valid={rec['valid']} util={rec['util']:.4f} sec={rec['sec']:.1f}s",
                    flush=True,
                )


def _tong_hop_cau_hinh(cfg_id, time_limit, file_list, done_map):
    # Tổng hợp chỉ số hợp lệ, tỉ lệ dùng vải và phân vị thời gian cho một cấu hình trên danh sách file
    recs = [done_map[(cfg_id, float(time_limit), f)] for f in file_list]
    valid_count = sum(1 for r in recs if r["valid"])
    utils = [r["util"] for r in recs]
    secs = [r["sec"] for r in recs]
    return {
        "config_id": cfg_id,
        "time_limit": float(time_limit),
        "n_files": len(file_list),
        "valid_count": valid_count,
        "all_valid": valid_count == len(file_list),
        "mean_util": float(np.mean(utils)),
        "median_util": float(np.median(utils)),
        "mean_sec": float(np.mean(secs)),
        "median_sec": float(np.median(secs)),
        "p95_sec": float(np.percentile(secs, 95)),
        "max_sec": float(np.max(secs)),
    }


def main():
    # Hỗ trợ cờ --smoke để kiểm thử nhanh 3 file trước khi chạy toàn bộ lưới tham số
    parser = argparse.ArgumentParser()
    parser.add_argument("--smoke", action="store_true", help="Chay kiem thu nhanh tren 3 file")
    parser.add_argument("--workers", type=int, default=14, help="So worker song song")
    args = parser.parse_args()

    # Đọc file chia mẫu cố định seed 42 để dùng đúng các tập Rung 1, Rung 2, Rung 3
    with open(ROOT / "splits" / "split_seed42.json", encoding="utf-8") as f:
        split_data = json.load(f)
    files_meta = split_data["files"]
    all_configs = tao_luoi_cau_hinh()
    cfg_map = {cid: cfg for cid, cfg in all_configs}

    if args.smoke:
        # Chế độ smoke test: 3 cấu hình tiêu biểu (baseline, 8/2pt/1.003, 16/6pt/1.003) trên 3 file đầu của Rung 1
        rung1_files = split_data["rung1"][:3]
        rung2_files = split_data["rung1"][:3]
        rung3_files = split_data["rung1"][:3]
        active_configs = [
            ("a12_area_desc_4pt_g1.010_1.005", cfg_map["a12_area_desc_4pt_g1.010_1.005"]),
            ("a8_max_dim_desc_2pt_g1.003_1.001", cfg_map["a8_max_dim_desc_2pt_g1.003_1.001"]),
            ("a16_bbox_area_desc_6pt_g1.003_1.001", cfg_map["a16_bbox_area_desc_6pt_g1.003_1.001"]),
        ]
        k1, k2 = 2, 2
        log_path = ROOT / "results" / "smoke_tuning_log.jsonl"
        summary_path = ROOT / "results" / "smoke_tuning_summary.json"
        best_path = ROOT / "results" / "smoke_best_config.json"
    else:
        # Chế độ chạy chính thức: 54 cấu hình qua 3 vòng loại dần (20 -> 60 -> 180)
        rung1_files = split_data["rung1"]
        rung2_files = split_data["rung2"]
        rung3_files = split_data["rung3"]
        active_configs = all_configs
        k1, k2 = 18, 6
        log_path = ROOT / "results" / "tuning_log.jsonl"
        summary_path = ROOT / "results" / "tuning_summary.json"
        best_path = ROOT / "results" / "best_config.json"

    # Nạp kết quả đã có từ log để cho phép resume ngay từ bước đang dở
    done_map = _tai_log(log_path)
    t_total_start = time.perf_counter()

    with multiprocessing.Pool(processes=args.workers, initializer=_init_worker) as pool:
        # Vòng 1: chạy toàn bộ cấu hình ứng viên trên tập Rung 1 (20 file)
        r1_tasks = [(cid, cfg, fp) for cid, cfg in active_configs for fp in rung1_files]
        _chay_lo(pool, r1_tasks, files_meta, log_path, done_map, "rung1")

        # Đánh giá Rung 1 và loại mọi cấu hình có lỗi hợp lệ hoặc p95 > 105s
        r1_stats = [_tong_hop_cau_hinh(cid, 100.0, rung1_files, done_map) for cid, _ in active_configs]
        r1_qualified = [s for s in r1_stats if s["all_valid"] and s["p95_sec"] <= 105.0]
        r1_qualified.sort(key=lambda s: (-s["mean_util"], s["mean_sec"], s["config_id"]))
        top_r1 = r1_qualified[:k1]
        print(f"[rung1] Qualified={len(r1_qualified)}/{len(r1_stats)} | Giu top {len(top_r1)}", flush=True)
        if not top_r1:
            raise RuntimeError("Khong co cau hinh nao dat chuan sau Rung 1")

        # Vòng 2: chạy top 18 trên 40 file mới (tổng 60 file)
        r2_new = [fp for fp in rung2_files if fp not in set(rung1_files)]
        r2_tasks = [(s["config_id"], cfg_map[s["config_id"]], fp) for s in top_r1 for fp in r2_new]
        _chay_lo(pool, r2_tasks, files_meta, log_path, done_map, "rung2")

        # Đánh giá trên đủ 60 file của Rung 2 và giữ lại top 6 hợp lệ
        r2_stats = [_tong_hop_cau_hinh(s["config_id"], 100.0, rung2_files, done_map) for s in top_r1]
        r2_qualified = [s for s in r2_stats if s["all_valid"]]
        r2_qualified.sort(key=lambda s: (-s["mean_util"], s["mean_sec"], s["config_id"]))
        top_r2 = r2_qualified[:k2]
        print(f"[rung2] Qualified={len(r2_qualified)}/{len(r2_stats)} | Giu top {len(top_r2)}", flush=True)
        if not top_r2:
            raise RuntimeError("Khong co cau hinh nao dat chuan sau Rung 2")

        # Vòng 3: chạy top 6 trên 120 file mới (tổng 180 file)
        r3_new = [fp for fp in rung3_files if fp not in set(rung2_files)]
        r3_tasks = [(s["config_id"], cfg_map[s["config_id"]], fp) for s in top_r2 for fp in r3_new]
        _chay_lo(pool, r3_tasks, files_meta, log_path, done_map, "rung3")

        # Đánh giá trên đủ 180 file của Rung 3 và chọn 2 ứng viên chung kết
        r3_stats = [_tong_hop_cau_hinh(s["config_id"], 100.0, rung3_files, done_map) for s in top_r2]
        r3_qualified = [s for s in r3_stats if s["all_valid"]]
        r3_qualified.sort(key=lambda s: (-s["mean_util"], s["mean_sec"], s["config_id"]))
        finalists = r3_qualified[:2]
        print(f"[rung3] Qualified={len(r3_qualified)}/{len(r3_stats)} | Top2={[s['config_id'] for s in finalists]}", flush=True)
        if not finalists:
            raise RuntimeError("Khong co cau hinh nao dat chuan sau Rung 3")

        # Quét giới hạn thời gian {90, 100, 110}s trên 2 ứng viên dẫn đầu (chỉ chạy lại file > 85s)
        sweep_tasks = []
        for s in finalists:
            cid = s["config_id"]
            slow_files = [
                fp for fp in rung3_files
                if done_map[(cid, 100.0, fp)]["sec"] > 85.0
            ]
            for tl in TIME_LIMITS_SWEEP:
                if tl == 100.0:
                    continue
                cfg_tl = {**cfg_map[cid], "time_limit": float(tl)}
                for fp in slow_files:
                    sweep_tasks.append((cid, cfg_tl, fp))
                # Dùng lại kết quả của các file nhanh (<= 85s) từ lần chạy 100s để không tốn công chạy lại
                for fp in rung3_files:
                    if fp not in set(slow_files):
                        base_rec = done_map[(cid, 100.0, fp)]
                        key = (cid, float(tl), fp)
                        if key not in done_map:
                            done_map[key] = {**base_rec, "time_limit": float(tl), "rung": "sweep_reused"}

        _chay_lo(pool, sweep_tasks, files_meta, log_path, done_map, "sweep")

    # Tổng hợp kết quả quét thời gian trên đủ 180 file và chọn cấu hình vô địch
    sweep_stats = []
    for s in finalists:
        cid = s["config_id"]
        for tl in TIME_LIMITS_SWEEP:
            sweep_stats.append(_tong_hop_cau_hinh(cid, tl, rung3_files, done_map))
    sweep_qualified = [s for s in sweep_stats if s["all_valid"]]
    sweep_qualified.sort(key=lambda s: (-s["mean_util"], s["p95_sec"], s["time_limit"], s["mean_sec"]))
    if not sweep_qualified:
        raise RuntimeError("Khong co cau hinh nao dat chuan sau khi quet time_limit")
    winner = sweep_qualified[0]
    winner_cfg = {**cfg_map[winner["config_id"]], "time_limit": float(winner["time_limit"])}

    # Ghi cấu hình thắng cuộc ra JSON toàn cục để đánh giá trên tập held-out
    best_payload = {
        "config_id": winner["config_id"],
        **winner_cfg,
        "rung3_metrics": winner,
    }
    best_path.parent.mkdir(parents=True, exist_ok=True)
    with open(best_path, "w", encoding="utf-8") as f:
        json.dump(best_payload, f, indent=2)

    # Ghi toàn bộ bảng xếp hạng các vòng ra tuning_summary.json để đối chiếu minh bạch
    summary_payload = {
        "smoke": args.smoke,
        "wall_sec": round(time.perf_counter() - t_total_start, 2),
        "rung1": sorted(r1_stats, key=lambda s: (not s["all_valid"], s["p95_sec"] > 105.0, -s["mean_util"])),
        "rung2": sorted(r2_stats, key=lambda s: (not s["all_valid"], -s["mean_util"])),
        "rung3": sorted(r3_stats, key=lambda s: (not s["all_valid"], -s["mean_util"])),
        "sweep": sweep_qualified,
        "winner": best_payload,
    }
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(summary_payload, f, indent=2)

    print(
        f"HOAN TAT TUNING ({summary_payload['wall_sec']}s) | Winner={winner['config_id']} t={winner['time_limit']}s | mean_util={winner['mean_util']:.4%} | p95={winner['p95_sec']:.2f}s",
        flush=True,
    )


if __name__ == "__main__":
    main()
