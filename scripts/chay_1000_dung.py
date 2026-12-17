# Chạy lại 1000 file train để số đo đúng hơn: ít tiến trình (số lõi vật lý trừ 1), ghi cả wall và CPU,
# rồi chạy riêng từng file bị chậm vì tranh CPU bằng một tiến trình duy nhất
import os
# Mỗi tiến trình chỉ một luồng BLAS để không tranh lõi
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
import json, sys, time, glob, multiprocessing
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from xep_hinh import pack_data
from kiem_tra import validate_layout

RES = ROOT / "results"
LOG1 = RES / "chay_1000_dung_log.jsonl"      # lượt song song
LOG2 = RES / "chay_1000_dung_lai.jsonl"      # lượt chạy riêng từng file
TONG = RES / "chay_1000_dung_tong_hop.json"
# Máy có 8 lõi vật lý (16 luồng ảo): dùng 7 tiến trình, chừa 1 lõi cho hệ điều hành và ứng dụng của người dùng
WORKERS = 7
# Ngưỡng chạy lại: gần chạm giới hạn giờ 110 giây, hoặc wall chậm hơn CPU quá 30%
NGUONG_WALL, NGUONG_TL = 105.0, 1.3


def lam(rel):
    # Xếp một file và đo cả thời gian thực (wall) lẫn thời gian CPU của tiến trình
    de = json.load(open(ROOT / rel, encoding="utf-8"))
    w0, c0 = time.perf_counter(), time.process_time()
    kq = pack_data(de)
    wall, cpu = time.perf_counter() - w0, time.process_time() - c0
    v = validate_layout(de, kq)
    return {"file": rel, "valid": bool(v["valid"]), "util": float(v["util"]), "sets": int(v["sets"]),
            "wall": round(wall, 3), "cpu": round(cpu, 3), "errors": v["errors"][:3]}


def doc(log):
    d = {}
    if log.exists():
        for l in open(log, encoding="utf-8"):
            if l.strip():
                r = json.loads(l); d[r["file"]] = r
    return d


if __name__ == "__main__":
    files = sorted(Path(p).relative_to(ROOT).as_posix() for p in glob.glob(str(ROOT / "ITHackathon/train/set_*.json")))
    # Lượt 1: song song, chạy tiếp được từ log
    d1 = doc(LOG1)
    con = [f for f in files if f not in d1]
    print(f"Luot 1: {WORKERS} tien trinh, con {len(con)}/{len(files)} file", flush=True)
    t0 = time.time()
    if con:
        with multiprocessing.Pool(WORKERS) as pool, open(LOG1, "a", encoding="utf-8") as lg:
            for i, r in enumerate(pool.imap_unordered(lam, con), 1):
                d1[r["file"]] = r
                lg.write(json.dumps(r) + "\n"); lg.flush()
                if i % 20 == 0:
                    print(f"L1 {i}/{len(con)} elapsed={time.time()-t0:.0f}s", flush=True)
    # Chọn file bị ảnh hưởng bởi tranh CPU
    lai = [f for f in files if d1[f]["wall"] >= NGUONG_WALL or d1[f]["wall"] / max(d1[f]["cpu"], 1e-9) > NGUONG_TL]
    print(f"Luot 2: chay rieng {len(lai)} file bang 1 tien trinh", flush=True)
    d2 = doc(LOG2)
    with open(LOG2, "a", encoding="utf-8") as lg:
        for i, f in enumerate([f for f in lai if f not in d2], 1):
            r = lam(f)
            d2[f] = r
            lg.write(json.dumps(r) + "\n"); lg.flush()
            print(f"L2 {i} {f.split('/')[-1]} wall={r['wall']} util={r['util']:.3f}", flush=True)
    # Kết quả cuối: file bị chạy lại lấy kết quả lần chạy riêng
    cuoi = [d2.get(f, d1[f]) for f in files]
    u = np.array([r["util"] for r in cuoi])
    w = np.array([r["wall"] for r in cuoi]); c = np.array([r["cpu"] for r in cuoi])
    nhom = [{"file": f, "truoc": {k: d1[f][k] for k in ("sets", "util", "wall", "cpu")},
             "sau": {k: d2[f][k] for k in ("sets", "util", "wall", "cpu")}} for f in lai if f in d2]
    tong = {"workers_luot1": WORKERS, "n": len(cuoi), "valid": sum(r["valid"] for r in cuoi),
            "invalid_files": [r["file"] for r in cuoi if not r["valid"]],
            "empty_files": [r["file"] for r in cuoi if r["sets"] == 0],
            "util_mean": float(u.mean()), "util_min": float(u.min()), "util_max": float(u.max()),
            "util_min_file": cuoi[int(u.argmin())]["file"], "util_max_file": cuoi[int(u.argmax())]["file"],
            "wall_median": float(np.median(w)), "wall_p95": float(np.percentile(w, 95)), "wall_max": float(w.max()),
            "cpu_median": float(np.median(c)), "cpu_p95": float(np.percentile(c, 95)), "cpu_max": float(c.max()),
            "so_file_chay_lai": len(lai),
            "nhom_chay_lai_util_truoc": float(np.mean([n["truoc"]["util"] for n in nhom])) if nhom else None,
            "nhom_chay_lai_util_sau": float(np.mean([n["sau"]["util"] for n in nhom])) if nhom else None,
            "util_mean_luot1_thuan": float(np.mean([d1[f]["util"] for f in files])), "chi_tiet_nhom_chay_lai": nhom}
    json.dump(tong, open(TONG, "w", encoding="utf-8"), indent=1)
    print(json.dumps({k: v for k, v in tong.items() if k != "chi_tiet_nhom_chay_lai"}, indent=1))
