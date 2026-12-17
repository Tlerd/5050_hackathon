# Ghi mốc giờ ngay khi tiến trình bắt đầu, trước các import nặng (numpy, shapely), để hạn giờ tính từ đầu tiến trình
import time as _time_dau
T_PROC = _time_dau.time()
# json để đọc ghi file, sys để lấy tên file trên dòng lệnh, time để canh giới hạn 2 phút
import json, sys, time
# math để đổi độ sang radian khi xoay mảnh
import math
from bisect import insort
# Path để xử lý đường dẫn file đề và file test an toàn trên mọi hệ điều hành
from pathlib import Path
# numpy để xoay và dời cả danh sách đỉnh trong một phép tính
import numpy as np
# Polygon và Point là hình học của Shapely; STRtree tìm nhanh các mảnh ở gần một mảnh khác
from shapely.geometry import Polygon, Point
# STRtree dùng để truy vấn nhanh các mảnh lân cận theo khoảng cách
from shapely import STRtree
# translate dời mảnh tới tọa độ ứng viên mà không cần tính lại đa giác
from shapely.affinity import translate

# Khe dùng khi đặt mảnh: 1 mm của đề cộng 0,01 mm để sai số làm tròn không làm mất khe
GAP = 1.01
# Khe dùng khi kiểm tra va chạm: nhỏ hơn GAP một chút, để mảnh đặt đúng ở GAP không bị loại nhầm
GAP_KIEM = 1.005
# Mỗi file chỉ được chạy dưới 2 phút, nên dừng ở 100 giây để còn dư thời gian ghi file
HAN_GIO = 100.0
# Các góc xoay thử cho mỗi mảnh (độ). Đề cho xoay tự do nhưng không cho lật mặt
GOC = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330]

# Cấu hình mặc định: bộ tham số thắng sau khi dò 54 cấu hình, đánh giá trên 200 file giữ riêng (xem results/eval_heldout.json).
# Bản cũ (12 góc, 4 điểm neo, khe 1,01) nằm ở xep_hinh_truoc_khi_doi.py để quay lại khi cần
DEFAULT_CFG = {
    # 8 góc cách nhau 45 độ: ít góc hơn nên nhanh hơn mà kết quả vẫn tốt hơn
    "angles": [0.0, 45.0, 90.0, 135.0, 180.0, 225.0, 270.0, 315.0],
    # Mảnh to đặt trước
    "ordering": "area_desc",
    # 6 điểm neo cho nhiều chỗ thử hơn
    "anchors": "6pt",
    # Khe đặt mảnh 1,003 mm, vẫn trên mức 1 mm của đề
    "gap": 1.003,
    # Ngưỡng kiểm tra va chạm 1,001 mm
    "check_gap": 1.001,
    # Dừng ở 110 giây, dưới giới hạn 2 phút của đề
    "time_limit": 110.0,
    # Chừa 5 giây cuối cho bước ghi file và thoát tiến trình: bố cục dừng xếp ở time_limit - bien_an_toan
    "bien_an_toan": 5.0,
    # Khi còn dưới 25% thời gian thì chỉ thử nửa số góc xoay cho các mảnh còn lại, để vẫn xếp thêm được bộ
    "giam_cuoi": True,
    "giam_cuoi_ty_le": 0.25,
}


def tim_file(p):
    # Cho phép gõ tên file nằm trong thư mục tests, giống kiem_tra.py
    path = Path(p)
    if path.exists():
        return path
    thu_tests = Path(__file__).resolve().parent.parent / "tests" / p
    if thu_tests.exists():
        return thu_tests
    return path


def _bien_the(p, angles, L, W):
    # Trả về các bản xoay của một loại mảnh để không phải xoay lại mỗi lần đặt
    # Hình tròn: xoay không đổi gì, nên chỉ cần một bản. Xấp xỉ bằng đa giác nhiều cạnh để Shapely tính khoảng cách
    if "radius" in p:
        r = float(p["radius"])
        # 128 cạnh: chia hết cho 4 nên có cạnh phẳng nằm ngang và dọc, hộp bao đúng 2r (r=749 vẫn vừa khổ 1500)
        n = 128
        # Đa giác NGOẠI tiếp: đỉnh nằm ở r / cos(pi/n), nên đa giác chứa trọn hình tròn thật.
        # Khoảng cách tính trên đa giác luôn nhỏ hơn hoặc bằng khoảng cách thật, nên khe thật không nhỏ hơn khe đã kiểm
        R = r / math.cos(math.pi / n)
        # Đỉnh đặt lệch nửa bước góc để cạnh (không phải đỉnh) hướng sang phải và lên trên
        th = math.pi / n + 2 * math.pi * np.arange(n) / n
        pts = np.column_stack([r + R * np.cos(th), r + R * np.sin(th)])
        g = Polygon(pts)
        return [(g, 2 * r, 2 * r, 0)]
    # Lấy các đỉnh của đa giác thành mảng numpy cỡ (số đỉnh, 2)
    goc_pts = np.array(p["vertices"], dtype=float)
    # Danh sách các bản xoay
    ra = []
    for do in angles:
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


def _khoa_sap_xep(p, bt, ordering):
    # Tính khóa sắp xếp cho từng mảnh theo chiến lược ordering được chọn
    if ordering == "area_desc":
        # Mảnh có diện tích lớn hơn xếp trước để dễ lấp chỗ trống bằng mảnh nhỏ
        return bt[0][0].area if bt else 0.0
    if "radius" in p:
        # Hình tròn có hộp bao là hình vuông cạnh 2*r bất kể góc xoay
        w0, h0 = (bt[0][1], bt[0][2]) if bt else (0.0, 0.0)
    else:
        # Tính kích thước hộp bao gốc của đa giác để không phụ thuộc vào tập góc xoay
        pts0 = np.array(p["vertices"], dtype=float)
        pts0 = pts0 - pts0.min(axis=0)
        w0, h0 = float(pts0[:, 0].max()), float(pts0[:, 1].max())
    if ordering == "max_dim_desc":
        # Ưu tiên mảnh có cạnh dài nhất để tránh kẹt khi tấm vải đã đầy dần
        return max(w0, h0)
    if ordering == "bbox_area_desc":
        # Ưu tiên mảnh chiếm diện tích hộp bao lớn để giảm phân mảnh không gian trống
        return w0 * h0
    # Báo lỗi rõ ràng nếu cấu hình truyền tên chiến lược sắp xếp không hợp lệ
    raise ValueError(f"Unknown ordering: {ordering}")


# Mảnh có cả hai cạnh hộp bao không vượt ngưỡng này (mm) thì coi là rất nhỏ.
# Ở dữ liệu train, bộ nào cũng có mảnh dài hơn 326 mm nên ngưỡng này không đổi kết quả của train
NHO_MAX = 50.0


# Trạng thái lần chạy gần nhất, để dòng lệnh báo có chạm hạn giờ hay không (không đưa vào file kết quả)
TRANG_THAI = {"het_gio": False}


class _HetGio(Exception):
    # Báo hết giờ từ sâu trong vòng đặt mảnh, để hàm gọi bỏ bộ dở dang và trả về các bộ đã xong
    pass


def _hop_bao_nho(bt):
    # Chọn bản xoay có hộp bao nhỏ nhất. Trả về (chỉ số bản xoay, rộng, cao) nếu mảnh rất nhỏ, ngược lại trả None
    if not bt:
        return None
    k = min(range(len(bt)), key=lambda i: bt[i][1] * bt[i][2])
    _, w, h, _ = bt[k]
    return (k, w, h) if max(w, h) <= NHO_MAX else None


def _xep_luoi(mau, L, W, gap, time_limit, t_dau):
    # Xếp theo cột từ dưới lên, từ trái sang phải. Hai hộp bao cách nhau >= gap thì hai mảnh cũng cách nhau >= gap,
    # nên không cần kiểm va chạm bằng Shapely
    muc = []
    for pid, bt, _, r in mau:
        k, w, h = _hop_bao_nho(bt)
        g = bt[k][0]
        # Đỉnh đã dời về gốc (góc dưới trái của hộp bao ở (0, 0)) để chỉ cần cộng vị trí đặt
        dinh = None if r is not None else [list(pt) for pt in g.exterior.coords[:-1]]
        muc.append((pid, w, h, dinh, r))
    # Mảnh rộng đặt trước để chiều rộng cột được quyết định sớm, đỡ phí chỗ
    muc.sort(key=lambda m: m[1], reverse=True)

    ket_qua = []
    # x0: mép trái cột hiện tại, y: chỗ trống tiếp theo trong cột, cot: độ rộng cột hiện tại
    x0, y, cot = 0.0, 0.0, 0.0
    so_bo = 0
    while time.time() - t_dau <= time_limit:
        # Thử đặt cả bộ trên trạng thái tạm, chỉ nhận khi đủ chỗ cho mọi mảnh
        tx, ty, tc = x0, y, cot
        tam = []
        du_cho = True
        for pid, w, h, dinh, r in muc:
            # Cột hết chiều cao thì mở cột mới bên phải, cách gap
            if ty + h > W:
                tx, ty, tc = tx + tc + gap, 0.0, 0.0
            # Hết chiều dài vải hoặc mảnh cao hơn cả khổ vải thì bộ này không xếp được
            if tx + w > L or h > W:
                du_cho = False
                break
            if r is not None:
                # Hình tròn: tâm nằm giữa hộp bao
                tam.append({"set_id": so_bo + 1, "piece_id": pid, "center": [tx + r, ty + r]})
            else:
                tam.append({"set_id": so_bo + 1, "piece_id": pid,
                            "vertices": [[tx + px, ty + py] for px, py in dinh]})
            ty += h + gap
            tc = max(tc, w)
        if not du_cho:
            break
        x0, y, cot = tx, ty, tc
        so_bo += 1
        ket_qua.extend(tam)
    return {"placements": ket_qua}


def pack_data(data, cfg=None):
    # Gộp cấu hình truyền vào với mặc định để hàm luôn đủ tham số khi gọi trực tiếp
    c = {**DEFAULT_CFG, **(cfg or {})}
    # Đọc các tham số toàn cục từ cấu hình
    angles = c["angles"]
    ordering = c["ordering"]
    anchors = c["anchors"]
    gap = float(c["gap"])
    check_gap = float(c["check_gap"])
    time_limit = float(c["time_limit"])

    # Mốc giờ bắt đầu: nếu hàm gọi truyền t_start (giờ bắt đầu tiến trình) thì tính từ đó, gồm cả bước đọc file
    t_dau = c.get("t_start") or time.time()
    # Hạn dừng xếp = giới hạn trừ biên an toàn cho bước ghi file
    han = time_limit - float(c["bien_an_toan"])
    giam_cuoi = bool(c["giam_cuoi"])
    # Điểm bắt đầu giảm góc xoay: khi thời gian đã dùng vượt (1 - tỉ lệ) của hạn
    moc_giam = han * (1.0 - float(c["giam_cuoi_ty_le"]))
    TRANG_THAI["het_gio"] = False
    # Lấy kích thước vải, file không ghi thì dùng 6000 x 1500
    L, W = data.get("L", 6000), data.get("W", 1500)

    # Danh sách mọi mảnh của MỘT bộ: (id, các bản xoay, khóa sắp xếp, bán kính hoặc None)
    mau = []
    for p in data["pieces"]:
        # Chuẩn bị các bản xoay một lần cho mỗi loại, đỡ tính lại cho từng mảnh
        bt = _bien_the(p, angles, L, W)
        # Tính khóa sắp xếp theo tiêu chí được cấu hình
        khoa = _khoa_sap_xep(p, bt, ordering)
        # Lặp theo số lượng vì một bộ cần nhiều mảnh cùng loại
        for _ in range(p["quantity"]):
            mau.append((p["id"], bt, khoa, p.get("radius")))
    # Mảnh có khóa lớn nhất đặt trước
    mau.sort(key=lambda m: m[2], reverse=True)

    # Bộ chỉ gồm mảnh rất nhỏ (mọi mảnh có cạnh hộp bao <= NHO_MAX mm): xếp theo lưới, không dùng Shapely.
    # Cách xếp chung theo hình thật có chi phí tăng theo số mảnh đã đặt, nên chậm khi một bộ có hàng chục mảnh bé
    # và vải chứa hàng nghìn bộ. Lưới chỉ tốn thời gian hằng số cho mỗi mảnh
    if mau and all(_hop_bao_nho(bt) is not None for _, bt, _, _ in mau):
        return _xep_luoi(mau, L, W, gap, han, t_dau)

    # Các mảnh đã đặt (Polygon thật ở vị trí cuối cùng), và cây tìm kiếm của chúng
    da_dat = []
    cay = None

    def hop_le(g):
        # Mảnh có hợp lệ không: nằm trong vải và cách mọi mảnh khác ít nhất check_gap
        x0, y0, x1, y1 = g.bounds
        # Ra ngoài tấm vải thì loại ngay, việc này rẻ nhất nên làm trước
        if x0 < 0 or y0 < 0 or x1 > L or y1 > W:
            return False
        # Chưa có mảnh nào thì không thể va chạm
        if cay is None:
            return True
        # dwithin trả về các mảnh cách g không quá check_gap. Có một mảnh là đã vi phạm khe
        return len(cay.query(g, predicate="dwithin", distance=check_gap)) == 0

    def truot(goc, x, y):
        # Đẩy mảnh sang trái rồi xuống dưới cho tới khi chạm: đây là phần "bottom-left"
        di = True
        while di:
            # Hết giờ thì bỏ ngay, không ép sát tiếp
            if time.time() - t_dau > han:
                raise _HetGio()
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

    # Điểm neo giữ sẵn theo thứ tự (trái sang phải, dưới lên) và cập nhật tăng dần.
    # Dựng lại và sắp xếp toàn bộ sau mỗi mảnh tốn thời gian bình phương khi có hàng nghìn mảnh nhỏ
    neo_sorted = [(0.0, 0.0)]
    # Tập các điểm đã từng thêm, để không thêm trùng và không hồi sinh điểm đã vướng
    neo_set = {(0.0, 0.0)}
    # Với mỗi (loại mảnh, góc xoay): danh sách điểm neo CHƯA vướng, theo thứ tự
    vivos = {}

    def them_neo(g):
        # Chỉ thêm các điểm neo sinh ra từ mảnh vừa đặt, không tính lại các mảnh cũ
        a, b, c_x, d = g.bounds
        moi = [(c_x + gap, b), (a, d + gap)]
        if anchors in ("4pt", "6pt"):
            # Điểm chiếu xuống sát đáy và sát mép trái vải
            moi += [(c_x + gap, 0.0), (0.0, d + gap)]
        if anchors == "6pt":
            # Góc chéo và trung điểm cạnh phải, cạnh trên để lấp khe tốt hơn
            moi += [(c_x + gap, d + gap), (c_x + gap, (b + d) * 0.5), ((a + c_x) * 0.5, d + gap)]
        for pt in moi:
            if pt in neo_set:
                continue
            neo_set.add(pt)
            # insort giữ danh sách đã sắp xếp mà không phải sắp lại từ đầu
            insort(neo_sorted, pt)
            for lst in vivos.values():
                insort(lst, pt)

    def dat_manh(pid, bt):
        # Tìm vị trí tốt nhất của một mảnh trong mọi góc xoay, trả về (Polygon đã đặt, x, y) hoặc None
        tot = None
        # Gần hết giờ (và có nhiều hơn một góc xoay) thì bỏ qua các góc xoay lẻ
        giam = giam_cuoi and len(bt) > 1 and (time.time() - t_dau) > moc_giam
        for k, (goc, w, h, _) in enumerate(bt):
            if giam and k % 2:
                continue
            # Danh sách điểm neo còn sống của cặp (loại, góc). Lần đầu thì lấy mọi điểm neo hiện có
            lst = vivos.get((pid, k))
            if lst is None:
                lst = vivos[(pid, k)] = list(neo_sorted)
            i, n = 0, len(lst)
            while i < n:
                x, y = lst[i]
                # Hết giờ giữa chừng thì ném lỗi để bỏ bộ dở
                if time.time() - t_dau > han:
                    raise _HetGio()
                # Hộp bao vượt vải hoặc vướng mảnh khác thì điểm này hỏng mãi mãi (mảnh chỉ được thêm, không gỡ)
                if x + w > L or y + h > W or not hop_le(translate(goc, x, y)):
                    i += 1
                    continue
                # Đặt được thì ép sát trái và dưới cho gọn
                x, y = truot(goc, x, y)
                # Điểm số: mép phải của mảnh càng nhỏ càng tốt, cùng mép thì thấp hơn thắng
                diem_so = (x + w, y)
                if tot is None or diem_so < tot[0]:
                    tot = (diem_so, goc, x, y)
                break
            # Mọi điểm đứng trước điểm thành công đều đã hỏng: xóa khỏi danh sách để lần sau khỏi duyệt lại
            del lst[:i]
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
            # Quá giới hạn thời gian thì dừng, bộ này coi như không xong
            if time.time() - t_dau > han:
                het_gio = True
                du_cho = False
                break
            try:
                kq = dat_manh(pid, bt)
            except _HetGio:
                # Hết giờ giữa lúc đặt một mảnh: bỏ cả bộ dở, các bộ đã xong vẫn nguyên
                het_gio = True
                du_cho = False
                break
            if kq is None:
                # Không còn chỗ cho mảnh này: cả bộ hỏng
                du_cho = False
                break
            g, x, y = kq
            # Thêm mảnh vào danh sách và dựng lại cây để mảnh sau thấy mảnh này
            da_dat.append(g)
            cay = STRtree(da_dat)
            # Thêm điểm neo mới sinh ra từ mảnh này
            them_neo(g)
            if r is not None:
                # Hình tròn: đề chỉ cần tâm. Đa giác ngoại tiếp có hộp bao đúng 2r nên tâm tại (x + r, y + r)
                tam.append({"set_id": so_bo + 1, "piece_id": pid, "center": [x + r, y + r]})
            else:
                # Đa giác: bỏ điểm đóng vòng cuối của Shapely, giữ đúng số đỉnh và thứ tự gốc
                tam.append({"set_id": so_bo + 1, "piece_id": pid,
                            "vertices": [list(pt) for pt in g.exterior.coords[:-1]]})
        if not du_cho:
            # Hoàn lại các mảnh của bộ dở dang rồi dừng
            del da_dat[n_truoc:]
            break
        so_bo += 1
        ket_qua.extend(tam)

    # Ghi nhận có bị cắt giờ không
    TRANG_THAI["het_gio"] = het_gio
    # Trả về đúng cấu trúc JSON mà kiem_tra.py mong đợi
    return {"placements": ket_qua}


def chay_cli(vao, ra, cfg=None):
    # Đọc, xếp, ghi. Hạn giờ tính từ đầu tiến trình (T_PROC), nên gồm cả import, đọc JSON; còn ghi file nằm trong biên an toàn
    with open(tim_file(vao), encoding="utf-8") as f:
        de = json.load(f)
    ket_qua = pack_data(de, {**(cfg or {}), "t_start": T_PROC})
    with open(ra, "w", encoding="utf-8") as f:
        json.dump(ket_qua, f)
    # Đếm số bộ xếp trọn để giữ nguyên dòng in trên CLI
    so_bo = len({m["set_id"] for m in ket_qua["placements"]})
    print("So bo xep duoc:", so_bo)
    # Báo qua stderr khi bị cắt giờ, không đụng tới dòng in chuẩn
    if TRANG_THAI["het_gio"]:
        print("HET_GIO", file=sys.stderr)


if __name__ == "__main__":
    import os
    # XEP_HAN_GIO chỉ để giả lập máy chậm khi đo thử; không đặt thì dùng 110 giây mặc định
    cfg = {"time_limit": float(os.environ["XEP_HAN_GIO"])} if os.environ.get("XEP_HAN_GIO") else None
    if os.environ.get("XEP_GIAM_CUOI") == "0":
        cfg = {**(cfg or {}), "giam_cuoi": False}
    chay_cli(sys.argv[1], sys.argv[2], cfg)
