# Chạy xep_hinh.pack_data trên toàn bộ file train, song song, kiểm bằng validate_layout (cùng luật với kiem_tra.py)
import os
# Một luồng BLAS cho mỗi tiến trình để 14 tiến trình không tranh nhau lõi
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
import json, sys, time, glob, multiprocessing
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from xep_hinh import pack_data
from kiem_tra import validate_layout

LOG = ROOT / "results" / "chay_1000_log.jsonl"
TONG = ROOT / "results" / "chay_1000_tong_hop.json"
WORKERS = 14


def lam(rel):
    # Xếp một file, kiểm lại, chỉ giữ số liệu (không lưu bố cục theo từng file)
    de = json.load(open(ROOT / rel, encoding="utf-8"))
    t0 = time.perf_counter()
    kq = pack_data(de)
    sec = time.perf_counter() - t0
    v = validate_layout(de, kq)
    return {"file": rel, "valid": bool(v["valid"]), "util": float(v["util"]), "sets": int(v["sets"]),
            "sec": round(sec, 3), "errors": v["errors"][:3]}


if __name__ == "__main__":
    files = sorted(Path(p).relative_to(ROOT).as_posix() for p in glob.glob(str(ROOT / "ITHackathon/train/set_*.json")))
    # Đọc log cũ để chạy tiếp mà không làm lại file đã xong
    xong = {}
    if LOG.exists():
        for l in open(LOG, encoding="utf-8"):
            if l.strip():
                r = json.loads(l); xong[r["file"]] = r
    con = [f for f in files if f not in xong]
    print(f"Tong {len(files)} file, da xong {len(xong)}, con {len(con)}, {WORKERS} tien trinh", flush=True)
    t0 = time.time()
    with multiprocessing.Pool(WORKERS) as pool, open(LOG, "a", encoding="utf-8") as lg:
        for i, r in enumerate(pool.imap_unordered(lam, con), 1):
            xong[r["file"]] = r
            lg.write(json.dumps(r) + "\n"); lg.flush()
            if i % 20 == 0:
                print(f"{i}/{len(con)} elapsed={time.time()-t0:.0f}s last util={r['util']:.3f} sec={r['sec']}", flush=True)
    rs = [xong[f] for f in files]
    u = np.array([r["util"] for r in rs]); s = np.array([r["sec"] for r in rs])
    loi = [r["file"] for r in rs if not r["valid"]]
    rong = [r["file"] for r in rs if r["sets"] == 0]
    tong = {"workers": WORKERS, "n": len(rs), "valid": len(rs) - len(loi), "invalid_files": loi, "empty_files": rong,
            "util_mean": float(u.mean()), "util_min": float(u.min()), "util_max": float(u.max()),
            "util_min_file": rs[int(u.argmin())]["file"], "util_max_file": rs[int(u.argmax())]["file"],
            "sec_median": float(np.median(s)), "sec_p95": float(np.percentile(s, 95)), "sec_max": float(s.max())}
    json.dump(tong, open(TONG, "w", encoding="utf-8"), indent=1)
    print(json.dumps(tong, indent=1))
