# json để đọc ghi file, sys để lấy tên file trên dòng lệnh, time để canh giới hạn 2 phút
import json, sys, time
# math để đổi độ sang radian khi xoay mảnh
import math
from pathlib import Path
# numpy để xoay và dời cả danh sách đỉnh trong một phép tính
import numpy as np
# Polygon và Point là hình học của Shapely; STRtree tìm nhanh các mảnh ở gần một mảnh khác
from shapely.geometry import Polygon, Point
from shapely import STRtree
from shapely.affinity import translate

# Khe dùng khi đặt mảnh: 1 mm của đề cộng 0,01 mm để sai số làm tròn không làm mất khe
GAP = 1.01
# Khe dùng khi kiểm tra va chạm: nhỏ hơn GAP một chút, để mảnh đặt đúng ở GAP không bị loại nhầm
GAP_KIEM = 1.005
# Mỗi file chỉ được chạy dưới 2 phút, nên dừng ở 100 giây để còn dư thời gian ghi file
HAN_GIO = 100.0
# Các góc xoay thử cho mỗi mảnh (độ). Đề cho xoay tự do nhưng không cho lật mặt
GOC = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330]


def tim_file(p):
    # Cho phép gõ tên file nằm trong thư mục tests, giống kiem_tra.py
    path = Path(p)
    if path.exists():
        return path
    thu_tests = Path(__file__).resolve().parent.parent / "tests" / p
    if thu_tests.exists():
        return thu_tests
    return path


# Ghi lại giờ bắt đầu để biết còn bao nhiêu thời gian
t_dau = time.time()
# Đọc file đề (tên thứ nhất trên dòng lệnh)
de = json.load(open(tim_file(sys.argv[1]), encoding="utf-8"))
# Lấy kích thước vải, file không ghi thì dùng 6000 x 1500
L, W = de.get("L", 6000), de.get("W", 1500)


def bien_the(p):
    # Trả về các bản xoay của một loại mảnh. Mỗi bản là (Polygon đã dời về gốc, rộng, cao)
    # Hình tròn: xoay không đổi gì, nên chỉ cần một bản. Xấp xỉ bằng đa giác nhiều cạnh để Shapely tính khoảng cách
    if "radius" in p:
        # Phóng to 0,2% để đa giác nằm ngoài hình tròn thật, khe thật sẽ không nhỏ hơn 1 mm
        r = p["radius"] * 1.002
        g = Point(r, r).buffer(r, quad_segs=32)
        return [(g, 2 * r, 2 * r, 0)]
    # Lấy các đỉnh của đa giác thành mảng numpy cỡ (số đỉnh, 2)
    goc_pts = np.array(p["vertices"], dtype=float)
    # Danh sách các bản xoay
    ra = []
    for do in GOC:
        # Đổi độ sang radian để dùng sin, cos
        a = math.radians(do)
        c, s = math.cos(a), math.sin(a)
        # Ma trận xoay ngược chiều kim đồng hồ. Xoay giữ nguyên chiều đỉnh, nên mảnh không bị lật
        pts = goc_pts @ np.array([[c, s], [-s, c]])
        # Dời góc dưới trái của hộp bao về (0, 0) để sau này chỉ cần cộng vị trí đặt
        pts = pts - pts.min(axis=0)
        # Rộng và cao của hộp bao sau khi xoay
        w, h = pts.max(axis=0)
        # Bản xoay to hơn cả tấm vải thì không bao giờ đặt được, bỏ đi
        if w > L or h > W:
            continue
        ra.append((Polygon(pts), float(w), float(h), do))
    return ra


# Danh sách mọi mảnh của MỘT bộ: (id, các bản xoay, diện tích, bán kính hoặc None)
mau = []
for p in de["pieces"]:
    # Chuẩn bị các bản xoay một lần cho mỗi loại, đỡ tính lại cho từng mảnh
    bt = bien_the(p)
    # Diện tích dùng để sắp xếp: mảnh to đặt trước thì dễ lấp chỗ trống bằng mảnh nhỏ sau
    dt = bt[0][0].area if bt else 0.0
    # Lặp theo số lượng vì một bộ cần nhiều mảnh cùng loại
    for _ in range(p["quantity"]):
        mau.append((p["id"], bt, dt, p.get("radius")))
# Mảnh to nhất đặt trước
mau.sort(key=lambda m: m[2], reverse=True)

# Các mảnh đã đặt (Polygon thật ở vị trí cuối cùng), và cây tìm kiếm của chúng
da_dat = []
cay = None


def hop_le(g):
    # Mảnh có hợp lệ không: nằm trong vải và cách mọi mảnh khác ít nhất GAP
    x0, y0, x1, y1 = g.bounds
    # Ra ngoài tấm vải thì loại ngay, việc này rẻ nhất nên làm trước
    if x0 < 0 or y0 < 0 or x1 > L or y1 > W:
        return False
    # Chưa có mảnh nào thì không thể va chạm
    if cay is None:
        return True
    # dwithin trả về các mảnh cách g không quá GAP_KIEM. Có một mảnh là đã vi phạm khe
    return len(cay.query(g, predicate="dwithin", distance=GAP_KIEM)) == 0


def truot(goc, x, y):
    # Đẩy mảnh sang trái rồi xuống dưới cho tới khi chạm: đây là phần "bottom-left"
    di = True
    while di:
        di = False
        for dx, dy in ((-1, 0), (0, -1)):
            # Bước lớn trước cho nhanh, rồi chia đôi bước để tiến sát mảnh bên cạnh
            buoc = 128.0
            while buoc >= 0.05:
                nx, ny = x + dx * buoc, y + dy * buoc
                if hop_le(translate(goc, nx, ny)):
                    # Đi được thì giữ bước này và thử đi tiếp
                    x, y, di = nx, ny, True
                else:
                    # Vướng thì thử bước nhỏ hơn
                    buoc /= 2
    return x, y


def ung_vien():
    # Các điểm neo để thử đặt: góc vải, và các góc hộp bao của mảnh đã đặt
    pts = {(0.0, 0.0)}
    for g in da_dat:
        a, b, c, d = g.bounds
        # Bên phải mảnh (sát đáy và sát đáy vải) và phía trên mảnh (sát trái và sát trái vải)
        pts.add((c + GAP, b))
        pts.add((c + GAP, 0.0))
        pts.add((a, d + GAP))
        pts.add((0.0, d + GAP))
    # Thử từ trái sang phải trước, cùng x thì từ dưới lên: mảnh được ưu tiên lấp chỗ trống bên trái
    return sorted(pts)


# Nhớ các điểm neo đã thất bại cho từng (loại mảnh, góc xoay).
# Vì mảnh chỉ được thêm vào vải chứ không bao giờ bị gỡ, điểm đã vướng thì vướng mãi, không cần thử lại
that_bai = {}


def dat_manh(pid, bt):
    # Tìm vị trí tốt nhất của một mảnh trong mọi góc xoay, trả về (Polygon đã đặt, x, y) hoặc None
    tot = None
    diem = ung_vien()
    for k, (goc, w, h, _) in enumerate(bt):
        # Tập điểm neo đã thất bại của cặp (loại, góc) này
        hong = that_bai.setdefault((pid, k), set())
        # Với mỗi góc xoay, lấy điểm neo đầu tiên đặt được
        for x, y in diem:
            # Điểm đã từng vướng thì bỏ qua ngay, đây là chỗ tiết kiệm nhiều thời gian nhất
            if (x, y) in hong:
                continue
            # Hộp bao vượt vải thì khỏi tốn công tính hình thật
            if x + w > L or y + h > W:
                hong.add((x, y))
                continue
            if not hop_le(translate(goc, x, y)):
                # Ghi nhớ để lần sau khỏi thử lại
                hong.add((x, y))
                continue
            # Đặt được thì ép sát trái và dưới cho gọn
            x, y = truot(goc, x, y)
            # Điểm số: mép phải của mảnh càng nhỏ càng tốt, cùng mép thì thấp hơn thắng
            diem_so = (x + w, y)
            if tot is None or diem_so < tot[0]:
                tot = (diem_so, goc, x, y)
            break
    if tot is None:
        return None
    _, goc, x, y = tot
    return translate(goc, x, y), x, y


# Kết quả ghi ra file, và số bộ xếp trọn
ket_qua = []
so_bo = 0
# Hết giờ giữa chừng thì bỏ cả bộ đang xếp dở
het_gio = False

while not het_gio:
    # Các mảnh của bộ đang xếp: chỉ ghi thật khi đặt đủ cả bộ
    tam = []
    # Độ dài danh sách mảnh đã đặt trước bộ này, để hoàn lại nếu bộ không đủ chỗ
    n_truoc = len(da_dat)
    du_cho = True
    for pid, bt, _, r in mau:
        # Quá 100 giây thì dừng, bộ này coi như không xong
        if time.time() - t_dau > HAN_GIO:
            het_gio = True
            du_cho = False
            break
        kq = dat_manh(pid, bt)
        if kq is None:
            # Không còn chỗ cho mảnh này: cả bộ hỏng
            du_cho = False
            break
        g, x, y = kq
        # Thêm mảnh vào danh sách và dựng lại cây để mảnh sau thấy mảnh này
        da_dat.append(g)
        cay = STRtree(da_dat)
        if r is not None:
            # Hình tròn: đề chỉ cần tâm. Đa giác xấp xỉ có tâm tại (x + r', y + r')
            r2 = r * 1.002
            tam.append({"set_id": so_bo + 1, "piece_id": pid, "center": [x + r2, y + r2]})
        else:
            # Đa giác: bỏ điểm đóng vòng cuối của Shapely, giữ đúng số đỉnh và thứ tự gốc
            tam.append({"set_id": so_bo + 1, "piece_id": pid,
                        "vertices": [list(c) for c in g.exterior.coords[:-1]]})
    if not du_cho:
        # Hoàn lại các mảnh của bộ dở dang rồi dừng
        del da_dat[n_truoc:]
        break
    so_bo += 1
    ket_qua.extend(tam)

# Ghi file kết quả (tên thứ hai trên dòng lệnh) đúng dạng kiem_tra.py đọc
json.dump({"placements": ket_qua}, open(sys.argv[2], "w", encoding="utf-8"))
# In số bộ
print("So bo xep duoc:", so_bo)
