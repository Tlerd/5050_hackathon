# Mô phỏng dòng lệnh của bản xep_hinh TRƯỚC khi sửa hạn giờ, để đo công bằng với bản mới (có thể đặt time_limit)
import sys, time, json
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "archive"))
import xep_hinh_truoc_gio as m
vao, ra, lim = sys.argv[1], sys.argv[2], float(sys.argv[3])
de = json.load(open(vao, encoding="utf-8"))
t0 = time.time()
kq = m.pack_data(de, {"time_limit": lim})
# Bản cũ không báo chạm hạn: coi là chạm hạn nếu thời gian xếp vượt giới hạn
if time.time() - t0 > lim:
    print("HET_GIO", file=sys.stderr)
json.dump(kq, open(ra, "w", encoding="utf-8"))
print("So bo xep duoc:", len({p["set_id"] for p in kq["placements"]}))
