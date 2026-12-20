# json để đọc đề và kết quả, sys để nhận tham số dòng lệnh
import json, math, sys
# Counter dùng để kiểm đếm số lượng từng loại mảnh trong mỗi bộ
from collections import Counter
# Path giúp tìm file đề hoặc file kết quả linh hoạt trong thư mục hiện tại và tests
from pathlib import Path
# Polygon và Point biểu diễn hình học mảnh; STRtree tăng tốc tìm cặp mảnh gần nhau
from shapely.geometry import Polygon, Point
from shapely import STRtree

# Khoảng cách tối thiểu giữa hai mảnh là 1 mm, EPS là sai số cho phép của dấu phẩy động
GAP, EPS = 1.0, 1e-6


def tim_file(p):
    # Cho phép truyền đường dẫn trực tiếp hoặc tên file nằm sẵn trong thư mục tests
    path = Path(p)
    if path.exists():
        return path
    thu_tests = Path(__file__).resolve().parent.parent / "tests" / p
    if thu_tests.exists():
        return thu_tests
    return path


def _khoang_cach(a, b):
    # Tính khoảng cách chính xác giữa hai mảnh (hỗ trợ cả đa giác và hình tròn)
    _, _, ga, ra = a
    _, _, gb, rb = b
    if ra and rb:
        return ga.distance(gb) - ra - rb
    if ra:
        return gb.distance(ga) - ra
    if rb:
        return ga.distance(gb) - rb
    return ga.distance(gb)


def validate_layout(data, result, gap=None, allowed_angles=None):
    # Lấy kích thước tấm vải và bảng tra cứu loại mảnh theo id
    L, W = data.get("L", 6000), data.get("W", 1500)
    # Rules (optional): gap in mm and allowed rotation angles in degrees.
    # Priority: argument > input JSON field > default (1 mm, free rotation).
    GAP_R = gap if gap is not None else data.get("gap", GAP)
    angles = allowed_angles if allowed_angles is not None else data.get("allowed_angles")
    loai = {p["id"]: p for p in data["pieces"]}

    # Lưu danh sách lỗi và hình học từng mảnh đã đặt để kiểm tra va chạm
    loi = []
    manh = []
    for i, m in enumerate(result["placements"]):
        p = loai.get(m["piece_id"])
        # Kiểm tra mảnh có tồn tại trong đề không
        if p is None:
            loi.append(f"Manh {i}: loai {m['piece_id']} khong co trong de")
            continue
        if "radius" in p:
            # Hình tròn kiểm tra tâm cộng bán kính không vượt mép vải
            r = p["radius"]
            g = Point(m["center"])
            x, y = m["center"]
            if x - r < -EPS or y - r < -EPS or x + r > L + EPS or y + r > W + EPS:
                loi.append(f"Manh {i}: hinh tron nam ngoai vai")
        else:
            # Đa giác kiểm tra số đỉnh, diện tích, hướng đỉnh (không lật) và biên vải
            r = None
            g = Polygon(m["vertices"])
            if len(m["vertices"]) != len(p["vertices"]):
                loi.append(f"Manh {i}: sai so dinh")
            if abs(g.area - Polygon(p["vertices"]).area) > 1e-3 or not g.is_valid or not g.exterior.is_ccw:
                loi.append(f"Manh {i}: Bi bien dang hoac bi lat")
            if angles:
                a0, a1 = p["vertices"][0], p["vertices"][1]
                b0, b1 = m["vertices"][0], m["vertices"][1]
                rot = (math.degrees(math.atan2(b1[1] - b0[1], b1[0] - b0[0]))
                       - math.degrees(math.atan2(a1[1] - a0[1], a1[0] - a0[0]))) % 360.0
                if not any(min(abs(rot - a % 360.0), 360.0 - abs(rot - a % 360.0)) < 0.01 for a in angles):
                    loi.append(f"Manh {i}: goc xoay {rot:.3f} khong duoc phep")
            x0, y0, x1, y1 = g.bounds
            if x0 < -EPS or y0 < -EPS or x1 > L + EPS or y1 > W + EPS:
                loi.append(f"Manh {i}: nam ngoai vai")
        manh.append((m["set_id"], m["piece_id"], g, r))

    # Tạo chỉ mục không gian để chỉ kiểm tra các cặp mảnh có khoảng cách gần GAP
    phu = [g.buffer(r) if r else g for _, _, g, r in manh]
    tree = STRtree(phu)
    for i, g in enumerate(phu):
        for j in tree.query(g.buffer(GAP_R)):
            # Chỉ xét cặp j > i để tránh kiểm tra trùng hai lần
            if j <= i:
                continue
            d = _khoang_cach(manh[i], manh[j])
            if d < GAP_R - EPS:
                loi.append(f"Manh {i} va {j}: cach {d:.6f} mm, can >= {GAP_R}mm")

    # Kiểm tra mỗi bộ được xếp có đủ số lượng từng loại mảnh theo đúng đề bài không
    can = Counter({p["id"]: p["quantity"] for p in data["pieces"]})
    theo_bo = {}
    for s, pid, _, _ in manh:
        theo_bo.setdefault(s, Counter())[pid] += 1
    for s, c in theo_bo.items():
        if c != can:
            loi.append(f"Bo {s}: thieu hoac thua manh")

    # Tính tổng diện tích một bộ để suy ra phần vải thừa và tỉ lệ sử dụng vải
    A = sum(
        (3.141592653589793 * p["radius"] ** 2 if "radius" in p else Polygon(p["vertices"]).area) * p["quantity"]
        for p in data["pieces"]
    )
    # Nếu có bất kỳ lỗi nào thì số bộ hợp lệ bằng 0
    n = 0 if loi else len(theo_bo)
    # Trả về đầy đủ chỉ số để các script đánh giá sử dụng trực tiếp không cần parse stdout
    return {
        "valid": not loi,
        "sets": n,
        "waste_mm2": round(L * W - n * A),
        "util": n * A / (L * W),
        "set_area": A,
        "fabric_area": L * W,
        "errors": loi,
    }


if __name__ == "__main__":
    # Đọc file đề và file kết quả từ tham số dòng lệnh
    with open(tim_file(sys.argv[1]), encoding="utf-8") as f:
        de = json.load(f)
    with open(tim_file(sys.argv[2]), encoding="utf-8") as f:
        kq = json.load(f)
    # Chạy hàm kiểm tra dùng chung để đảm bảo CLI và module đồng nhất tuyệt đối
    # Optional: python kiem_tra.py de.json kq.json [gap_mm] [angle1,angle2,...]
    g_arg = float(sys.argv[3]) if len(sys.argv) > 3 else None
    a_arg = [float(x) for x in sys.argv[4].split(",")] if len(sys.argv) > 4 else None
    res = validate_layout(de, kq, g_arg, a_arg)
    # In đúng định dạng một dòng như phiên bản ban đầu
    print(
        "Hop le:", res["valid"],
        "| So bo:", res["sets"],
        "| Vai thua:", res["waste_mm2"], "mm2",
        "| Ti le dung vai:", f"{res['util']:.1%}",
    )
    # In tối đa 20 lỗi đầu tiên nếu có sai phạm
    for e in res["errors"][:20]:
        print("LOI:", e)
