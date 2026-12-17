# json để đọc ghi file, sys để lấy tên file gõ trên dòng lệnh
import json, sys
from pathlib import Path

# Khe giữa hai hộp: 1 mm của đề cộng 0,01 mm dự phòng sai số làm tròn
GAP = 1.01


def tim_file(p):
    path = Path(p)
    if path.exists():
        return path
    thu_tests = Path(__file__).resolve().parent.parent / "tests" / p
    if thu_tests.exists():
        return thu_tests
    return path


# Đọc file đề (tên thứ nhất trên dòng lệnh)
de = json.load(open(tim_file(sys.argv[1]), encoding="utf-8"))
# Lấy kích thước vải, file không ghi thì dùng 6000 x 1500
L, W = de.get("L", 6000), de.get("W", 1500)


# Hàm chuẩn bị một loại mảnh: trả về rộng w, cao h của hộp bao, và các đỉnh đã dời về gốc (0, 0)
def chuan_bi(p):
    # Hình tròn: hộp bao là hình vuông cạnh bằng đường kính
    if "radius" in p:
        d = 2 * p["radius"]
        # Hình tròn không cần đỉnh, nên trả None
        return d, d, None
    # Lấy danh sách đỉnh của đa giác
    pts = p["vertices"]
    # Tách riêng các tọa độ x và y để tìm min, max
    xs = [x for x, y in pts]
    ys = [y for x, y in pts]
    # Rộng và cao của hộp bao
    w, h = max(xs) - min(xs), max(ys) - min(ys)
    # Mảnh nằm ngang thì xoay 90 độ cho đứng dọc, để mỗi cột hẹp lại (chỉ xoay khi chiều dài vẫn vừa 1500)
    if w > h and w <= W:
        # Xoay 90 độ ngược chiều kim đồng hồ: (x, y) thành (-y, x). Đây là xoay chứ không lật mặt
        pts = [[-y, x] for x, y in pts]
        # Sau khi xoay thì rộng và cao đổi chỗ cho nhau
        w, h = h, w
    # Tìm góc dưới trái mới của hộp
    mx = min(x for x, y in pts)
    my = min(y for x, y in pts)
    # Dời mảnh để góc dưới trái hộp nằm đúng (0, 0), sau này chỉ cần cộng vị trí đặt
    pts = [[x - mx, y - my] for x, y in pts]
    return w, h, pts


# Danh sách mọi mảnh trong MỘT bộ, mỗi phần tử là (id, rộng, cao, đỉnh, bán kính)
mau = []
# Duyệt từng loại mảnh trong đề
for p in de["pieces"]:
    # Chuẩn bị hộp bao một lần cho mỗi loại
    w, h, pts = chuan_bi(p)
    # Lặp theo số lượng vì một bộ có thể cần nhiều mảnh cùng loại
    for _ in range(p["quantity"]):
        # p.get("radius") ra None nếu là đa giác, ra bán kính nếu là hình tròn
        mau.append((p["id"], w, h, pts, p.get("radius")))
# Xếp mảnh rộng trước để chiều rộng cột được quyết định sớm, đỡ phí chỗ
mau.sort(key=lambda m: m[1], reverse=True)

# Danh sách mảnh đã đặt, sẽ ghi ra file kết quả
ket_qua = []
# x0: mép trái cột hiện tại, y: chỗ trống tiếp theo trong cột, cot: độ rộng cột hiện tại
x0, y, cot = 0.0, 0.0, 0.0
# Đếm số bộ đã xếp trọn
so_bo = 0

# Cứ xếp thêm bộ mới cho tới khi hết chỗ
while True:
    # Mảnh của bộ đang xếp để tạm ở đây, chỉ ghi thật khi đặt đủ cả bộ
    tam = []
    # Cờ báo bộ này còn đủ chỗ hay không
    du_cho = True
    # Đặt lần lượt từng mảnh của bộ
    for pid, w, h, pts, r in mau:
        # Cột hiện tại không còn đủ chiều cao thì mở cột mới bên phải, cách 1,01 mm
        if y + h > W:
            x0, y, cot = x0 + cot + GAP, 0.0, 0.0
        # Hết chiều dài vải, hoặc mảnh cao hơn cả khổ vải, thì bộ này không xếp được
        if x0 + w > L or h > W:
            du_cho = False
            break
        # Hình tròn: đề chỉ cần tâm, tâm nằm giữa hộp nên cộng thêm bán kính
        if r is not None:
            tam.append({"set_id": so_bo + 1, "piece_id": pid, "center": [x0 + r, y + r]})
        # Đa giác: cộng vị trí đặt (x0, y) vào từng đỉnh đã dời về gốc
        else:
            tam.append({"set_id": so_bo + 1, "piece_id": pid,
                        "vertices": [[x0 + px, y + py] for px, py in pts]})
        # Dời chỗ trống lên trên mảnh vừa đặt, chừa khe 1,01 mm
        y += h + GAP
        # Cột rộng bằng mảnh rộng nhất trong cột
        cot = max(cot, w)
    # Bộ cuối bị thiếu chỗ thì bỏ cả bộ rồi dừng
    if not du_cho:
        break
    # Đặt đủ cả bộ thì mới đếm và ghi vào kết quả
    so_bo += 1
    ket_qua.extend(tam)

# Ghi file kết quả (tên thứ hai trên dòng lệnh) đúng dạng mà kiem_tra.py đọc
json.dump({"placements": ket_qua}, open(sys.argv[2], "w", encoding="utf-8"))
# In số bộ để ghi vào bảng kết quả sơ bộ
print("So bo xep duoc:", so_bo)
