# Đo thời gian bằng MỘT tiến trình, tuần tự, để không bị tranh chấp CPU như khi chạy 14 tiến trình
import os
# Đặt 1 luồng BLAS để số đo công bằng
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
import json, sys, time
from pathlib import Path
import numpy as np

# Thêm thư mục scripts vào đường dẫn để nạp pack_data và validate_layout
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from xep_hinh import DEFAULT_CFG, pack_data
from kiem_tra import validate_layout

# Lấy cấu hình thắng từ file kết quả, chỉ giữ 6 tham số toàn cục
best_raw = json.load(open(ROOT / "results" / "best_config.json", encoding="utf-8"))
best = {k: best_raw[k] for k in ("angles", "ordering", "anchors", "gap", "check_gap", "time_limit")}
# Chọn 20 file giữ riêng cách đều nhau (mỗi file thứ 10) để phủ nhiều tầng
split = json.load(open(ROOT / "splits" / "split_seed42.json", encoding="utf-8"))
files = split["held_out"][::10][:20]

# Chạy lần lượt hai cấu hình trên từng file để máy nóng đều cho cả hai
ket_qua = {"mac_dinh": [], "thang": []}
for i, rel in enumerate(files):
    de = json.load(open(ROOT / rel, encoding="utf-8"))
    for nhan, cfg in (("mac_dinh", DEFAULT_CFG), ("thang", best)):
        t0 = time.perf_counter()
        kq = pack_data(de, cfg)
        sec = time.perf_counter() - t0
        v = validate_layout(de, kq)
        ket_qua[nhan].append({"file": rel, "valid": bool(v["valid"]), "util": float(v["util"]), "sec": sec})
        print(i, rel.split("/")[-1], nhan, f"{sec:.1f}s", f"util={v['util']:.4f}", "valid=", v["valid"], flush=True)

# Tóm tắt mỗi cấu hình
tom_tat = {}
for nhan, rs in ket_qua.items():
    s = np.array([r["sec"] for r in rs]); u = np.array([r["util"] for r in rs])
    tom_tat[nhan] = {"n": len(rs), "all_valid": all(r["valid"] for r in rs), "mean_util": float(u.mean()),
                     "median_sec": float(np.median(s)), "p95_sec": float(np.percentile(s, 95)), "max_sec": float(s.max())}
json.dump({"tom_tat": tom_tat, "chi_tiet": ket_qua}, open(ROOT / "results" / "do_thoi_gian_1tt.json", "w", encoding="utf-8"), indent=1)
print(json.dumps(tom_tat, indent=1))
